import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { after, before, describe, test } from 'node:test';

import { createComposeProvider } from '../src/providers/compose.js';
import { createLibreTranslateProvider } from '../src/providers/libretranslate.js';
import { createWorkerProvider } from '../src/providers/worker.js';

// A tiny fake HTTP service that records requests and answers from a handler map.
async function fakeService(handlers) {
  const calls = [];
  const server = createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(chunks);
      const url = new URL(req.url, 'http://x');
      const call = { method: req.method, path: url.pathname, query: Object.fromEntries(url.searchParams), headers: req.headers, raw };
      try {
        call.json = raw.length && req.headers['content-type']?.includes('json') ? JSON.parse(raw) : undefined;
      } catch {}
      calls.push(call);
      const h = handlers[`${req.method} ${url.pathname}`];
      if (!h) {
        res.writeHead(404).end();
        return;
      }
      const [status, body] = h(call);
      res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${server.address().port}`, calls, close: () => new Promise((r) => server.close(r)) };
}

describe('LibreTranslate provider', () => {
  let svc;
  before(async () => {
    svc = await fakeService({
      'GET /languages': () => [200, [{ code: 'en' }, { code: 'fr' }, { code: 'es' }, { code: 'ja' }]],
      'POST /translate': (c) => [200, { translatedText: `T(${c.json.target}):${c.json.q}` }],
      'POST /detect': () => [200, [{ confidence: 90, language: 'fr' }]],
    });
  });
  after(() => svc.close());

  test('sends the LibreTranslate request shape and reads the reply', async () => {
    const p = createLibreTranslateProvider({ url: `${svc.url}/`, apiKey: 'k1' });
    assert.equal(await p.supports('en', 'fr'), true);
    assert.equal(await p.supports('en', 'yo'), false);
    assert.equal(await p.supports('auto', 'ja'), true);
    assert.deepEqual(await p.translate({ text: 'Hello', source: 'en', target: 'fr' }), { text: 'T(fr):Hello' });
    const call = svc.calls.find((c) => c.path === '/translate');
    assert.deepEqual(call.json, { q: 'Hello', source: 'en', target: 'fr', format: 'text', api_key: 'k1' });
    assert.deepEqual(await p.detect('Bonjour'), { language: 'fr', confidence: 0.9 });
  });

  test('a server error becomes a thrown error', async () => {
    const bad = await fakeService({ 'POST /translate': () => [500, {}] });
    try {
      const p = createLibreTranslateProvider({ url: bad.url });
      await assert.rejects(p.translate({ text: 'x', source: 'en', target: 'fr' }), /returned 500/);
    } finally {
      await bad.close();
    }
  });
});

describe('model worker provider', () => {
  let svc;
  before(async () => {
    svc = await fakeService({
      'GET /languages': () => [200, { languages: ['en', 'fr', 'es', 'ja', 'yo'] }],
      'POST /translate': (c) => [200, { text: `W(${c.json.source}>${c.json.target}):${c.json.text}` }],
      'POST /detect': () => [200, { language: 'yo', confidence: 0.8 }],
      'POST /transcribe': (c) => [200, { text: ` heard ${c.raw.length} bytes at ${c.query.sample_rate} `, language: c.query.language ?? 'en' }],
    });
  });
  after(() => svc.close());

  test('translate, detect and transcribe use the worker contract with the bearer token', async () => {
    const p = createWorkerProvider({ url: svc.url, token: 'secret' });
    assert.equal(await p.supports('auto', 'yo'), true);
    assert.equal(await p.supports('en', 'de'), false);
    assert.deepEqual(await p.translate({ text: 'Hi', source: 'en', target: 'yo' }), { text: 'W(en>yo):Hi' });
    assert.deepEqual(await p.detect('Ẹ kú'), { language: 'yo', confidence: 0.8 });
    const audio = Buffer.alloc(3200);
    assert.deepEqual(await p.transcribe({ pcm: audio, sampleRate: 16000, language: 'auto' }), { text: 'heard 3200 bytes at 16000', language: 'en' });
    const t = svc.calls.find((c) => c.path === '/transcribe');
    assert.equal(t.headers.authorization, 'Bearer secret');
    assert.equal(t.headers['content-type'], 'application/octet-stream');
    assert.equal(t.query.language, undefined);
    await p.transcribe({ pcm: audio, sampleRate: 16000, language: 'fr' });
    assert.equal(svc.calls.at(-1).query.language, 'fr');
  });
});

describe('compose provider', () => {
  test('calls an OpenAI-compatible chat endpoint and returns the text', async () => {
    const svc = await fakeService({
      'POST /v1/chat/completions': (c) => [200, { choices: [{ message: { content: `  Dear team, (${c.json.model})  ` } }] }],
    });
    try {
      const p = createComposeProvider({ url: `${svc.url}/v1`, model: 'llama3.1', apiKey: 'k' });
      const r = await p.compose({ instruction: 'Write an email', language: 'yo', style: 'natural' });
      assert.equal(r.text, 'Dear team, (llama3.1)');
      const call = svc.calls[0];
      assert.equal(call.headers.authorization, 'Bearer k');
      assert.match(call.json.messages[0].content, /written in Yoruba/);
      assert.equal(call.json.messages[1].content, 'Write an email');
    } finally {
      await svc.close();
    }
  });
});
