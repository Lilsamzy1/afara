import assert from 'node:assert/strict';
import { connect } from 'node:net';
import { after, before, describe, test } from 'node:test';

import { createEngine } from '../src/engine.js';
import { createMockComposer, createMockProvider } from '../src/providers/mock.js';
import { acceptKey } from '../src/ws.js';
import { pcm, post, startServer } from '../test-support/helpers.js';

function open(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    ws.binaryType = 'arraybuffer';
    const messages = [];
    const waiters = [];
    ws.onmessage = (e) => {
      const msg = JSON.parse(e.data);
      messages.push(msg);
      for (const w of [...waiters]) if (w.match(msg)) {
        waiters.splice(waiters.indexOf(w), 1);
        w.resolve(msg);
      }
    };
    ws.onopen = () =>
      resolve({
        ws,
        messages,
        next: (type, timeout = 3000) =>
          new Promise((res, rej) => {
            const found = messages.find((m) => m.type === type && !m._seen);
            if (found) {
              found._seen = true;
              return res(found);
            }
            const t = setTimeout(() => rej(new Error(`timed out waiting for ${type}; got ${JSON.stringify(messages)}`)), timeout);
            waiters.push({ match: (m) => m.type === type, resolve: (m) => { clearTimeout(t); m._seen = true; res(m); } });
          }),
        closed: new Promise((r) => { ws.onclose = (e) => r(e.code); }),
      });
    ws.onerror = () => reject(new Error('websocket error'));
  });
}

async function token(s) {
  return (await post(s.url, '/v1/stream-token', {})).body.token;
}

describe('live stream', () => {
  let s;
  before(async () => {
    s = await startServer({ env: { AFARA_DRAFT_INTERVAL_MS: '100' } });
  });
  after(() => s.close());

  test('rejects a missing or forged token', async () => {
    await assert.rejects(open(`${s.ws}/v1/stream`));
    await assert.rejects(open(`${s.ws}/v1/stream?token=abc.def`));
  });

  test('speech then silence gives drafts and one final in every target language', async () => {
    const c = await open(`${s.ws}/v1/stream?token=${await token(s)}`);
    c.ws.send(JSON.stringify({ type: 'start', source: 'auto', targets: ['es', 'fr', 'yo'], sampleRate: 16000 }));
    await c.next('ready');
    for (let i = 0; i < 10; i++) {
      c.ws.send(pcm(100, true));
      await new Promise((r) => setTimeout(r, 20));
    }
    c.ws.send(pcm(800, false)); // pause ends the phrase
    const final = await c.next('final');
    assert.equal(final.seg, 1);
    assert.equal(final.lang, 'en');
    assert.equal(final.source, 'I want to help build a fairer world.');
    assert.deepEqual(Object.keys(final.out).sort(), ['es', 'fr', 'yo']);
    assert.equal(final.out.yo, '[yo] I want to help build a fairer world.');
    const drafts = c.messages.filter((m) => m.type === 'draft');
    assert.ok(drafts.length >= 1, 'expected at least one draft');
    assert.deepEqual(Object.keys(drafts[0].out), ['es']);
    c.ws.send(JSON.stringify({ type: 'stop' }));
    await c.next('done');
    c.ws.close();
  });

  test('silence alone produces nothing', async () => {
    const c = await open(`${s.ws}/v1/stream?token=${await token(s)}`);
    c.ws.send(JSON.stringify({ type: 'start', targets: ['es'] }));
    await c.next('ready');
    c.ws.send(pcm(2000, false));
    c.ws.send(JSON.stringify({ type: 'stop' }));
    await c.next('done');
    assert.equal(c.messages.filter((m) => m.type === 'final' || m.type === 'draft').length, 0);
    c.ws.close();
  });

  test('validates the start message and audio before start', async () => {
    const c = await open(`${s.ws}/v1/stream?token=${await token(s)}`);
    c.ws.send(pcm(100, true));
    assert.equal((await c.next('error')).code, 'not_started');
    c.ws.send(JSON.stringify({ type: 'start', targets: ['es', 'fr', 'ja', 'yo', 'de', 'it'] }));
    assert.equal((await c.next('error')).code, 'bad_targets');
    c.ws.send(JSON.stringify({ type: 'start', targets: ['es'], sampleRate: 100 }));
    assert.equal((await c.next('error')).code, 'bad_sample_rate');
    c.ws.send('not json');
    assert.equal((await c.next('error')).code, 'bad_message');
    c.ws.close();
  });
});

describe('stream commands, compose and limits', () => {
  test('a spoken command is sent as a command, not translated', async () => {
    const mock = createMockProvider({ transcripts: ['New line.'] });
    const s = await startServer({ providers: { translators: [mock], detectors: [mock], transcriber: mock } });
    try {
      const c = await open(`${s.ws}/v1/stream?token=${await token(s)}`);
      c.ws.send(JSON.stringify({ type: 'start', source: 'en', targets: ['es'] }));
      await c.next('ready');
      c.ws.send(pcm(500, true));
      c.ws.send(JSON.stringify({ type: 'stop' }));
      const cmd = await c.next('command');
      assert.equal(cmd.name, 'new_line');
      await c.next('done');
      c.ws.close();
    } finally {
      await s.close();
    }
  });

  test('compose mode drafts from the instruction after stop', async () => {
    const mock = createMockProvider({ transcripts: ['Write an email about the world I want to help create'] });
    const s = await startServer({ providers: { translators: [mock], detectors: [mock], transcriber: mock, composer: createMockComposer() } });
    try {
      const c = await open(`${s.ws}/v1/stream?token=${await token(s)}`);
      c.ws.send(JSON.stringify({ type: 'start', mode: 'compose', targets: ['es', 'ja'] }));
      await c.next('ready');
      c.ws.send(pcm(500, true));
      c.ws.send(JSON.stringify({ type: 'stop' }));
      const heard = await c.next('heard');
      assert.equal(heard.text, 'Write an email about the world I want to help create');
      const composed = await c.next('compose');
      assert.equal(composed.source, 'Draft (en): Write an email about the world I want to help create');
      assert.equal(composed.out.ja, `[ja] ${composed.source}`);
      await c.next('done');
      c.ws.close();
    } finally {
      await s.close();
    }
  });

  test('the daily voice limit stops server dictation', async () => {
    const s = await startServer({ env: { AFARA_VOICE_SECONDS_PER_DAY: '1' } });
    try {
      const c = await open(`${s.ws}/v1/stream?token=${await token(s)}`);
      c.ws.send(JSON.stringify({ type: 'start', targets: ['es'] }));
      await c.next('ready');
      c.ws.send(pcm(1500, true));
      c.ws.send(pcm(100, true));
      assert.equal((await c.next('error')).code, 'voice_limit');
      await c.next('done');
      c.ws.close();
      const again = await open(`${s.ws}/v1/stream?token=${await token(s)}`);
      again.ws.send(JSON.stringify({ type: 'start', targets: ['es'] }));
      assert.equal((await again.next('error')).code, 'voice_limit');
      assert.equal(await again.closed, 1008);
    } finally {
      await s.close();
    }
  });
});

describe('websocket protocol', () => {
  let s;
  before(async () => {
    s = await startServer();
  });
  after(() => s.close());

  function rawHandshake(path) {
    return new Promise((resolve, reject) => {
      const { port } = new URL(s.url);
      const sock = connect(Number(port), '127.0.0.1');
      const key = Buffer.from('0123456789abcdef').toString('base64');
      let data = Buffer.alloc(0);
      sock.on('data', (d) => {
        data = Buffer.concat([data, d]);
        const end = data.indexOf('\r\n\r\n');
        if (end !== -1 && !sock._done) {
          sock._done = true;
          const head = data.subarray(0, end).toString();
          sock.removeAllListeners('data');
          resolve({ sock, head, key, rest: data.subarray(end + 4) });
        }
      });
      sock.on('error', reject);
      sock.write(`GET ${path} HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n\r\n`);
    });
  }

  function frame(opcode, payload, { masked = true, fin = true } = {}) {
    const mask = Buffer.from([1, 2, 3, 4]);
    const len = payload.length;
    const head = len < 126 ? Buffer.from([(fin ? 0x80 : 0) | opcode, (masked ? 0x80 : 0) | len]) : (() => {
      const h = Buffer.alloc(4);
      h[0] = (fin ? 0x80 : 0) | opcode;
      h[1] = (masked ? 0x80 : 0) | 126;
      h.writeUInt16BE(len, 2);
      return h;
    })();
    if (!masked) return Buffer.concat([head, payload]);
    const body = Buffer.from(payload);
    for (let i = 0; i < body.length; i++) body[i] ^= mask[i & 3];
    return Buffer.concat([head, mask, body]);
  }

  function readFrames(sock, initial, count) {
    return new Promise((resolve) => {
      let buf = initial;
      const frames = [];
      const parse = () => {
        while (buf.length >= 2) {
          let len = buf[1] & 0x7f;
          let off = 2;
          if (len === 126) {
            if (buf.length < 4) return;
            len = buf.readUInt16BE(2);
            off = 4;
          }
          if (buf.length < off + len) return;
          frames.push({ opcode: buf[0] & 0x0f, payload: buf.subarray(off, off + len) });
          buf = buf.subarray(off + len);
          if (frames.length >= count) return resolve(frames);
        }
      };
      sock.on('data', (d) => {
        buf = Buffer.concat([buf, d]);
        parse();
      });
      sock.on('close', () => resolve(frames));
      parse();
    });
  }

  test('handshake returns the RFC 6455 accept value', async () => {
    assert.equal(acceptKey('dGhlIHNhbXBsZSBub25jZQ=='), 's3pPLMBiTxaQ9kYGzzhZRbK+xOo=');
    const { sock, head, key } = await rawHandshake(`/v1/stream?token=${await token(s)}`);
    assert.match(head, /^HTTP\/1\.1 101/);
    assert.ok(head.includes(`Sec-WebSocket-Accept: ${acceptKey(key)}`));
    sock.destroy();
  });

  test('fragmented text message, ping/pong and close', async () => {
    const { sock, rest } = await rawHandshake(`/v1/stream?token=${await token(s)}`);
    const reading = readFrames(sock, rest, 3);
    const msg = Buffer.from(JSON.stringify({ type: 'start', targets: ['es'] }));
    sock.write(frame(0x1, msg.subarray(0, 10), { fin: false }));
    sock.write(frame(0x0, msg.subarray(10)));
    sock.write(frame(0x9, Buffer.from('hi')));
    sock.write(frame(0x8, Buffer.from([0x03, 0xe8])));
    const frames = await reading;
    assert.equal(frames[0].opcode, 0x1);
    assert.deepEqual(JSON.parse(frames[0].payload), { type: 'ready' });
    assert.equal(frames[1].opcode, 0xa);
    assert.equal(frames[1].payload.toString(), 'hi');
    assert.equal(frames[2].opcode, 0x8);
    assert.equal(frames[2].payload.readUInt16BE(0), 1000);
    sock.destroy();
  });

  test('unmasked client frames are rejected with 1002', async () => {
    const { sock, rest } = await rawHandshake(`/v1/stream?token=${await token(s)}`);
    const reading = readFrames(sock, rest, 1);
    sock.write(frame(0x1, Buffer.from('{}'), { masked: false }));
    const [close] = await reading;
    assert.equal(close.opcode, 0x8);
    assert.equal(close.payload.readUInt16BE(0), 1002);
    sock.destroy();
  });

  test('upgrades to other paths are refused', async () => {
    const { sock, head } = await rawHandshake('/elsewhere');
    assert.match(head, /^HTTP\/1\.1 404/);
    sock.destroy();
  });
});

describe('engine without speech', () => {
  test('stream start reports no_speech when the server has no speech model', async () => {
    const text = { name: 't', supports: async () => true, translate: async ({ text: t }) => ({ text: t }) };
    const s = await startServer({ providers: { translators: [text], detectors: [] } });
    try {
      // No speech: token endpoint refuses, so the client falls back to on-device dictation.
      const r = await post(s.url, '/v1/stream-token', {});
      assert.equal(r.body.error.code, 'no_speech');
      assert.equal(createEngine({ translators: [text] }).hasSpeech, false);
    } finally {
      await s.close();
    }
  });
});
