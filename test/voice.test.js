import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';
import { VOICE_RATE, VOICE_MAX, toByte, fromByte, encodeVoice, toWav, pack, unpack } from '../public/voice.js';
import { Room, CLIPS_KEPT } from '../public/room.js';

test('a note survives being packed, and sounds like what was said', () => {
  for (const x of [-1, -0.5, -0.01, 0, 0.001, 0.2, 0.7, 1]) assert.ok(Math.abs(fromByte(toByte(x)) - x) <= 0.002 + Math.abs(x) * 0.04, `${x}`);
  for (const rate of [48000, 44100, 8000]) {
    const tone = Float32Array.from({ length: rate * 2 }, (_, i) => 0.5 * Math.sin((2 * Math.PI * 440 * i) / rate));
    const note = encodeVoice(tone, rate);
    assert.ok(Math.abs(note.length - 2 * VOICE_RATE) <= 1, `${rate}: ${note.length}`);
    assert.ok(Math.max(...[...note].map(fromByte)) > 0.4);
  }
  assert.equal(encodeVoice(new Float32Array(48000 * 60), 48000).length, VOICE_MAX);
  const wav = toWav(new Uint8Array([toByte(0.5), toByte(-0.5)]));
  assert.equal(new TextDecoder().decode(wav.slice(0, 4)), 'RIFF');
  assert.equal(wav.length, 48);
  const back = unpack(pack({ t: 'voice', to: ['a'] }, new Uint8Array([1, 2, 3])));
  assert.deepEqual([back.t, back.to, [...back.audio]], ['voice', ['a'], [1, 2, 3]]);
  assert.equal(unpack(new Uint8Array([0, 200, 1])), null);
});

function table() {
  const got = {};
  let id = 0;
  const room = new Room({ code: 'T', newId: () => `p${++id}`, send: (to, msg) => (got[to] ||= []).push(msg) });
  const [a, b, c] = ['Anshul', 'Meera', 'Kabir'].map((name) => room.join({ name }).player.id);
  const last = (p) => got[p].findLast((m) => m.t === 'state').chat;
  const clear = () => { for (const k of Object.keys(got)) delete got[k]; };
  return { room, a, b, c, got, last, clear };
}
const sound = (n = VOICE_RATE) => new Uint8Array(n).fill(9);

test('a message for chosen players reaches only them', () => {
  const { room, a, b, c, got, last, clear } = table();
  room.handle(a, { t: 'say', text: 'just you', to: [b] });
  assert.equal(last(a).at(-1).text, 'just you');
  assert.equal(last(b).at(-1).text, 'just you');
  assert.deepEqual(last(c), []);
  clear();
  room.handle(a, { t: 'voice', audio: sound(), to: [b] });
  assert.deepEqual(got[b].map((m) => m.t), ['clip', 'state']);
  assert.deepEqual(got[a].map((m) => m.t), ['sent', 'state']);
  assert.deepEqual(got[c].map((m) => m.t), ['state']);
  const n = last(b).at(-1).n;
  assert.equal(last(b).at(-1).voice, 1);
  assert.ok(!last(c).some((x) => x.n === n));
  clear();
  room.handle(c, { t: 'clip', n });
  assert.deepEqual(got[c].map((m) => m.t), ['error'], 'someone it was not for cannot fetch it');
  room.handle(b, { t: 'clip', n });
  assert.equal(got[b].at(-1).audio.length, VOICE_RATE);
});

test('if the chosen player has gone, nothing is sent to the others', () => {
  const { room, a, b, c, got, clear } = table();
  room.handle(c, { t: 'leave' });
  clear();
  for (const to of [[c], ['nobody'], [], 'p2', [a]]) {
    room.handle(a, { t: 'say', text: 'secret', to });
    room.handle(a, { t: 'voice', audio: sound(), to });
  }
  assert.ok(got[a].every((m) => m.t === 'error'));
  assert.equal(got[b], undefined);
  assert.equal(room.chat.length, 0);
});

test('only the last few voice notes are kept, and long ones are refused', () => {
  const { room, a, got, last, clear } = table();
  for (let i = 0; i < CLIPS_KEPT + 2; i++) room.handle(a, { t: 'voice', audio: sound(100) });
  assert.equal(room.clips.size, CLIPS_KEPT);
  assert.equal(room.clipBytes(), CLIPS_KEPT * 100);
  assert.deepEqual(last(a).map((x) => !!x.gone), [true, true, false, false, false, false, false]);
  clear();
  room.handle(a, { t: 'voice', audio: sound(VOICE_MAX + 1) });
  room.handle(a, { t: 'voice', audio: new Uint8Array(0) });
  assert.deepEqual(got[a].map((m) => [m.t, m.voice]), [['error', true], ['error', true]]);
});

test('the server passes a voice note on as bytes, and limits how fast they come', async (t) => {
  const port = 20000 + Math.floor(Math.random() * 20000);
  const server = spawn(process.execPath, ['server.js'], { cwd: fileURLToPath(new URL('..', import.meta.url)), env: { ...process.env, PORT: String(port) }, stdio: ['ignore', 'pipe', 'ignore'] });
  t.after(() => server.kill());
  await new Promise((done, fail) => { server.stdout.once('data', done); server.once('exit', fail); });
  const open = () => new Promise((done, fail) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}`);
    ws.seen = [];
    ws.on('message', (d, isBinary) => ws.seen.push(isBinary ? unpack(d) : JSON.parse(d.toString())));
    ws.on('open', () => done(ws));
    ws.on('error', fail);
    t.after(() => ws.close());
  });
  const until = async (ws, type) => {
    for (let i = 0; i < 100; i++) {
      const found = ws.seen.find((m) => m.t === type);
      if (found) return found;
      await new Promise((done) => setTimeout(done, 20));
    }
    throw new Error(`no ${type}`);
  };
  const [first, second] = [await open(), await open()];
  first.send(JSON.stringify({ t: 'create', name: 'Anshul' }));
  const { room } = await until(first, 'joined');
  second.send(JSON.stringify({ t: 'join', room, name: 'Meera' }));
  await until(second, 'joined');
  const note = new Uint8Array(VOICE_MAX).fill(7); // the longest allowed
  first.send(pack({ t: 'voice' }, note));
  await until(first, 'sent');
  const clip = await until(second, 'clip');
  assert.equal(clip.audio.length, VOICE_MAX);
  first.seen.length = 0;
  first.send(pack({ t: 'voice' }, note.slice(0, 100)));
  const refused = await until(first, 'error');
  assert.match(refused.msg, /Wait/);
  assert.equal(first.readyState, 1);
});
