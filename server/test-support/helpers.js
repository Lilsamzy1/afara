import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { createEngine } from '../src/engine.js';
import { createMockComposer, createMockProvider } from '../src/providers/mock.js';

export async function startServer({ env = {}, providers } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'afara-test-'));
  const web = join(dir, 'web');
  mkdirSync(web);
  writeFileSync(join(web, 'index.html'), '<!doctype html><title>Afara</title>');
  writeFileSync(join(dir, 'secret.txt'), 'do not serve');

  const config = loadConfig({ AFARA_WEB_DIR: web, AFARA_SECRET: 'test-secret', ...env });
  const mock = createMockProvider({ transcripts: ['I want to help build a fairer world.'] });
  const engine = createEngine(
    providers ?? { translators: [mock], detectors: [mock], transcriber: mock, composer: createMockComposer() },
  );
  const app = createApp(config, engine);
  const sockets = new Set();
  app.server.on('connection', (sock) => {
    sockets.add(sock);
    sock.on('close', () => sockets.delete(sock));
  });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const { port } = app.server.address();
  return {
    ...app,
    url: `http://127.0.0.1:${port}`,
    ws: `ws://127.0.0.1:${port}`,
    close: () => new Promise((r) => {
      app.server.close(() => r());
      for (const sock of sockets) sock.destroy();
    }),
  };
}

export async function post(base, path, body, headers = {}) {
  const res = await fetch(base + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  return { status: res.status, headers: res.headers, body: await res.json() };
}

// 16 kHz mono PCM16: `ms` of a loud tone (speech) or silence.
export function pcm(ms, loud, sampleRate = 16000) {
  const n = Math.round((ms / 1000) * sampleRate);
  const buf = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) {
    const v = loud ? Math.round(8000 * Math.sin((2 * Math.PI * 220 * i) / sampleRate)) : 0;
    buf.writeInt16LE(v, i * 2);
  }
  return buf;
}
