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
