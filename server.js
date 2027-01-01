// Paplooed server: serves the game page and holds the deck, so no player can see another's cards.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { randomBytes, randomInt } from 'node:crypto';
import { WebSocketServer } from 'ws';
import { Room } from './public/room.js';
import { pack, unpack, VOICE_MAX } from './public/voice.js';

const PORT = Number(process.env.PORT) || 3000;
const TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8' };
const FILES = new Set(['index.html', 'style.css', 'app.js', 'rules.js', 'preview.html', 'preview.js', 'room.js', 'game.js', 'voice.js', 'help.js', 'bot.js']);
const rooms = new Map();
const sockets = new Map(); // "CODE:playerId" -> socket

const server = http.createServer(async (req, res) => {
  // not new URL(): an address such as "//" makes it throw, which would stop the server
  const path = req.url.split('?')[0];
  if (path === '/health') { res.end('ok'); return; }
  const file = path === '/' ? 'index.html' : path.slice(1);
  if (!FILES.has(file)) { res.writeHead(404); res.end('Not found'); return; }
  try {
    const body = await readFile(new URL(`./public/${file}`, import.meta.url));
    res.writeHead(200, { 'content-type': TYPES[file.split('.').pop()], 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff' });
    res.end(body);
  } catch {
    res.writeHead(500);
    res.end('Could not read the file');
  }
});

const rnd = () => randomInt(0, 2 ** 32) / 2 ** 32;
const newId = () => randomBytes(9).toString('base64url');
function newCode() {
  const abc = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  let code;
  do code = Array.from({ length: 6 }, () => abc[randomInt(abc.length)]).join('');
  while (rooms.has(code));
  return code;
}

const MAX_TEXT = 8192;           // the largest ordinary message
const MAX_HELD = 40 * 1024 * 1024; // voice notes kept across all tables
const wss = new WebSocketServer({ server, maxPayload: VOICE_MAX + 4096 }); // only voice notes are bigger than MAX_TEXT
function makeRoomForVoice() {
  let held = 0;
  for (const r of rooms.values()) held += r.clipBytes();
  if (held > MAX_HELD) for (const r of rooms.values()) r.dropClips();
}
wss.on('connection', (ws) => {
  let room = null;
  let me = null;
  let allowance = 30; // simple flood guard, refilled below
  let spoke = 0;      // when this connection last sent a voice note
  ws.alive = true;
  // a broken or oversized message closes that one connection; unhandled, it would stop the server
  ws.on('error', () => {});
  ws.on('pong', () => { ws.alive = true; });
  ws.refill = () => { allowance = Math.min(30, allowance + 10); };
  const say = (msg) => ws.readyState === 1 && ws.send(JSON.stringify(msg));

  const voice = (data) => {
    const m = room && unpack(data);
    if (m?.t !== 'voice') return;
    if (Date.now() - spoke < 3000) { say({ t: 'error', msg: 'Wait a few seconds before the next voice note.', voice: true }); return; }
    spoke = Date.now();
    try {
      makeRoomForVoice();
      room.handle(me, { t: 'voice', to: m.to, audio: m.audio });
    } catch (err) {
      console.error(err);
      say({ t: 'error', msg: 'Something went wrong. Try again.', voice: true });
    }
  };

  ws.on('message', (data, isBinary) => {
    ws.alive = true;
    if (--allowance < 0) return;
    if (isBinary) { voice(data); return; }
    if (data.length > MAX_TEXT) { ws.close(1009, 'too big'); return; }
    let m;
    try { m = JSON.parse(data.toString()); } catch { return; }
    if (!m || typeof m !== 'object') return;
    if (m.t === 'ping') { say({ t: 'pong' }); return; } // how a screen checks its connection still works
    if (m.t === 'voice') return; // sound only comes as bytes
    try {
      if (m.t === 'create' || m.t === 'join') {
        if (room) return;
        let target;
        if (m.t === 'create') {
          if (rooms.size >= 500) { say({ t: 'error', msg: 'The server is busy. Try again later.' }); return; }
          const code = newCode();
          target = new Room({ code, rnd, newId, send: (id, msg) => {
            const s = sockets.get(`${code}:${id}`);
            if (s && s.readyState === 1) s.send(msg.t === 'clip' ? pack({ t: 'clip', n: msg.n }, msg.audio) : JSON.stringify(msg));
          } });
        } else {
          target = rooms.get(String(m.room || '').toUpperCase());
          if (!target) { say({ t: 'notable', msg: 'No table with that code. It may have closed.' }); return; }
        }
        const out = target.join({ name: m.name, token: typeof m.token === 'string' ? m.token : undefined });
        if (out.error) { say({ t: 'error', msg: out.error }); return; }
        room = target;
        me = out.player.id;
        rooms.set(room.code, room);
        const key = `${room.code}:${me}`;
        const old = sockets.get(key);
        // a join held up on a connection that this screen has since replaced must not take the seat back
        if (old && old !== ws && old.screen && old.screen === m.screen && old.line > m.line) {
          room = null;
          me = null;
          ws.close();
          return;
        }
        Object.assign(ws, { screen: typeof m.screen === 'string' ? m.screen : null, line: Number(m.line) });
        sockets.set(key, ws);
        if (old && old !== ws) old.close(4000, 'opened elsewhere');
        say({ t: 'joined', room: room.code, id: me, token: out.player.token });
        if (m.t === 'create' && m.computer === true) room.addBot(me); // "Play with computer"
        room.broadcast();
      } else if (room) {
        room.handle(me, m);
        if (m.t === 'leave') {
          sockets.delete(`${room.code}:${me}`);
          room = null;
          me = null;
        }
      }
    } catch (err) {
      console.error(err);
      say({ t: 'error', msg: 'Something went wrong. Try again.' });
    }
  });

  ws.on('close', () => {
    if (!room || sockets.get(`${room.code}:${me}`) !== ws) return;
    sockets.delete(`${room.code}:${me}`);
    room.setOnline(me, false);
    room.broadcast();
  });
});

setInterval(() => {
  for (const [code, room] of rooms) {
    try { room.tick(500); } catch (err) { console.error(err); }
    // computer players are always there, so only people keep a table open
    room.idleMs = room.players.some((p) => p.online && !p.bot) ? 0 : (room.idleMs || 0) + 500;
    if (room.idleMs > 6 * 3600 * 1000) rooms.delete(code);
  }
}, 500);
setInterval(() => { for (const ws of wss.clients) ws.refill?.(); }, 2000);
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.alive) { ws.terminate(); continue; }
    ws.alive = false;
    ws.ping();
  }
}, 20000);

server.listen(PORT, () => console.log(`Paplooed is running on port ${PORT}`));
