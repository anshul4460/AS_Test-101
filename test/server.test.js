import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';

const root = fileURLToPath(new URL('..', import.meta.url));

test('a stranger cannot stop the server with a bad address or an oversized message', async (t) => {
  const port = 20000 + Math.floor(Math.random() * 20000);
  const server = spawn(process.execPath, ['server.js'], { cwd: root, env: { ...process.env, PORT: String(port) }, stdio: ['ignore', 'pipe', 'ignore'] });
  t.after(() => server.kill());
  await new Promise((done, fail) => {
    server.stdout.once('data', done);
    server.once('exit', fail);
  });

  const status = await new Promise((done, fail) => {
    const socket = net.connect(port, '127.0.0.1', () => socket.write('GET // HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n'));
    let reply = '';
    socket.on('data', (d) => { reply += d; });
    socket.on('close', () => done(reply.split('\r\n')[0]));
    socket.on('error', fail);
  });
  assert.equal(status, 'HTTP/1.1 404 Not Found');

  const code = await new Promise((done, fail) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}`);
    ws.on('open', () => ws.send('x'.repeat(20000)));
    ws.on('close', done);
    ws.on('error', fail);
  });
  assert.equal(code, 1009);

  const health = await fetch(`http://127.0.0.1:${port}/health`);
  assert.equal(await health.text(), 'ok');
});

test('a ping is answered, so a screen can tell that its connection still works', async (t) => {
  const port = 20000 + Math.floor(Math.random() * 20000);
  const server = spawn(process.execPath, ['server.js'], { cwd: root, env: { ...process.env, PORT: String(port) }, stdio: ['ignore', 'pipe', 'ignore'] });
  t.after(() => server.kill());
  await new Promise((done, fail) => {
    server.stdout.once('data', done);
    server.once('exit', fail);
  });
  const ws = new WebSocket(`ws://127.0.0.1:${port}`);
  t.after(() => ws.close());
  const reply = await new Promise((done, fail) => {
    ws.on('open', () => ws.send(JSON.stringify({ t: 'ping' })));
    ws.on('message', (d) => done(JSON.parse(d.toString())));
    ws.on('error', fail);
  });
  assert.deepEqual(reply, { t: 'pong' });
});

test('a late join from a connection the screen has given up on does not take the seat back', async (t) => {
  const port = 20000 + Math.floor(Math.random() * 20000);
  const server = spawn(process.execPath, ['server.js'], { cwd: root, env: { ...process.env, PORT: String(port) }, stdio: ['ignore', 'pipe', 'ignore'] });
  t.after(() => server.kill());
  await new Promise((done, fail) => {
    server.stdout.once('data', done);
    server.once('exit', fail);
  });
  const open = () => new Promise((done, fail) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}`);
    ws.seen = [];
    ws.on('message', (d) => ws.seen.push(JSON.parse(d.toString())));
    ws.on('close', (code) => { ws.code = code; });
    ws.on('open', () => done(ws));
    ws.on('error', fail);
    t.after(() => ws.close());
  });
  const pause = () => new Promise((done) => setTimeout(done, 150));
  const [first, newer, late] = [await open(), await open(), await open()];
  first.send(JSON.stringify({ t: 'create', name: 'Anshul' }));
  await pause();
  const { room, token } = first.seen.find((m) => m.t === 'joined');
  const join = (line) => JSON.stringify({ t: 'join', room, token, name: 'Anshul', screen: 'phone', line });
  newer.send(join(3));
  await pause();
  late.send(join(2));
  await pause();
  assert.equal(first.code, 4000);
  assert.equal(newer.code, undefined, 'the newer connection keeps the seat');
  assert.notEqual(late.code, undefined, 'the late one is closed');
  newer.send(JSON.stringify({ t: 'say', text: 'still here' }));
  await pause();
  assert.equal(newer.seen.at(-1).chat.at(-1).text, 'still here');
});

test('"Play with computer" opens a table that already has a computer player', async (t) => {
  const port = 20000 + Math.floor(Math.random() * 20000);
  const server = spawn(process.execPath, ['server.js'], { cwd: root, env: { ...process.env, PORT: String(port) }, stdio: ['ignore', 'pipe', 'ignore'] });
  t.after(() => server.kill());
  await new Promise((done, fail) => {
    server.stdout.once('data', done);
    server.once('exit', fail);
  });
  const ws = new WebSocket(`ws://127.0.0.1:${port}`);
  t.after(() => ws.close());
  const state = await new Promise((done, fail) => {
    ws.on('open', () => ws.send(JSON.stringify({ t: 'create', name: 'Anshul', computer: true })));
    ws.on('message', (d) => { const m = JSON.parse(d.toString()); if (m.t === 'state') done(m); });
    ws.on('error', fail);
  });
  assert.deepEqual(state.players.map((p) => [p.name, !!p.bot]), [['Anshul', false], ['Bot 1', true]]);
  assert.equal((await fetch(`http://127.0.0.1:${port}/bot.js`)).status, 200);
});
