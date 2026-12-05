import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';

import { createEngine } from '../src/engine.js';
import { post, startServer } from '../test-support/helpers.js';

describe('HTTP API', () => {
  let s;
  before(async () => {
    s = await startServer();
  });
  after(() => s.close());

  test('health reports providers', async () => {
    const res = await fetch(`${s.url}/health`);
    const body = await res.json();
    assert.equal(res.status, 200);
    assert.equal(body.ok, true);
    assert.deepEqual(body.providers, ['mock', 'mock-compose']);
  });

  test('languages lists the five launch languages', async () => {
    const body = await (await fetch(`${s.url}/v1/languages`)).json();
    const launch = body.languages.filter((l) => l.launch).map((l) => l.code).sort();
    assert.deepEqual(launch, ['en', 'es', 'fr', 'ja', 'yo']);
    assert.equal(body.maxTargets, 5);
  });

  test('translate detects the source and fans out to every target', async () => {
    const r = await post(s.url, '/v1/translate', { text: 'Je veux aider le monde', targets: ['en', 'es', 'ja', 'yo', 'de'] });
    assert.equal(r.status, 200);
    assert.equal(r.body.source, 'fr');
    assert.equal(r.body.detected.language, 'fr');
    assert.equal(r.body.out.yo, '[yo] Je veux aider le monde');
    assert.equal(Object.keys(r.body.out).length, 5);
  });

  test('a target equal to the source is passed through unchanged', async () => {
    const r = await post(s.url, '/v1/translate', { text: 'Hello', source: 'en', targets: ['en', 'fr'] });
    assert.equal(r.body.out.en, 'Hello');
    assert.equal(r.body.out.fr, '[fr] Hello');
    assert.equal(r.body.detected, undefined);
  });

  test('rejects more than 5 targets, repeats and unknown languages', async () => {
    const six = await post(s.url, '/v1/translate', { text: 'Hi', targets: ['fr', 'es', 'ja', 'yo', 'de', 'it'] });
    assert.equal(six.status, 400);
    assert.equal(six.body.error.code, 'bad_targets');
    const dup = await post(s.url, '/v1/translate', { text: 'Hi', targets: ['fr', 'fr'] });
    assert.equal(dup.status, 400);
    const unknown = await post(s.url, '/v1/translate', { text: 'Hi', targets: ['xx'] });
    assert.equal(unknown.status, 400);
    const none = await post(s.url, '/v1/translate', { text: 'Hi', targets: [] });
    assert.equal(none.status, 400);
    const badSource = await post(s.url, '/v1/translate', { text: 'Hi', source: 'klingon', targets: ['fr'] });
    assert.equal(badSource.body.error.code, 'bad_source');
  });

  test('rejects empty, too long, bad JSON and wrong content type', async () => {
    assert.equal((await post(s.url, '/v1/translate', { text: '  ', targets: ['fr'] })).status, 400);
    const long = await post(s.url, '/v1/translate', { text: 'a'.repeat(5001), targets: ['fr'] });
    assert.equal(long.body.error.code, 'text_too_long');
    const bad = await post(s.url, '/v1/translate', '{nope');
    assert.equal(bad.body.error.code, 'bad_json');
    const arr = await post(s.url, '/v1/translate', '[1,2]');
    assert.equal(arr.body.error.code, 'bad_json');
    const res = await fetch(`${s.url}/v1/translate`, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: 'x' });
    assert.equal(res.status, 415);
    const huge = await post(s.url, '/v1/translate', JSON.stringify({ text: 'a'.repeat(70000), targets: ['fr'] }));
    assert.equal(huge.status, 413);
  });

  test('keys: create, use, and reject a bad key', async () => {
    const created = await post(s.url, '/v1/keys', { label: 'test app' });
    assert.equal(created.status, 200);
    assert.match(created.body.key, /^afk_[0-9a-f]{56}$/);
    const ok = await post(s.url, '/v1/translate', { text: 'Hi', source: 'en', targets: ['fr'] }, { authorization: `Bearer ${created.body.key}` });
    assert.equal(ok.status, 200);
    assert.equal(ok.headers.get('x-ratelimit-limit'), '60');
    const bad = await post(s.url, '/v1/translate', { text: 'Hi', targets: ['fr'] }, { authorization: 'Bearer afk_wrong' });
    assert.equal(bad.status, 401);
    assert.equal(bad.body.error.code, 'bad_key');
  });

  test('detect, backtranslate and compose', async () => {
    const d = await post(s.url, '/v1/detect', { text: 'こんにちは' });
    assert.equal(d.body.language, 'ja');
    const b = await post(s.url, '/v1/backtranslate', { text: 'Bonjour', source: 'fr', target: 'en' });
    assert.deepEqual(b.body, { source: 'fr', target: 'en', text: '[en] Bonjour' });
    const badB = await post(s.url, '/v1/backtranslate', { text: 'Bonjour', source: 'fr', target: 'zz' });
    assert.equal(badB.status, 400);
    const c = await post(s.url, '/v1/compose', { instruction: 'Write an email about the world I want to help create', targets: ['es', 'yo'] });
    assert.equal(c.status, 200);
    assert.equal(c.body.source, 'en');
    assert.equal(c.body.draft, 'Draft (en): Write an email about the world I want to help create');
    assert.equal(c.body.out.es, `[es] ${c.body.draft}`);
  });

  test('CORS preflight, 404, static files and path traversal', async () => {
    const pre = await fetch(`${s.url}/v1/translate`, { method: 'OPTIONS' });
    assert.equal(pre.status, 204);
    assert.equal(pre.headers.get('access-control-allow-origin'), '*');
    assert.equal((await fetch(`${s.url}/v1/nope`)).status, 404);
    const home = await fetch(`${s.url}/`);
    assert.equal(home.status, 200);
    assert.match(home.headers.get('content-type'), /text\/html/);
    const escape = await fetch(`${s.url}/%2e%2e/secret.txt`);
    assert.equal(escape.status, 404);
    const escape2 = await fetch(`${s.url}/..%2fsecret.txt`);
    assert.equal(escape2.status, 404);
  });
});

describe('rate limits and key requirements', () => {
  test('anonymous callers are limited per minute', async () => {
    const s = await startServer({ env: { AFARA_ANON_PER_MINUTE: '3' } });
    try {
      const codes = [];
      for (let i = 0; i < 4; i++) codes.push((await post(s.url, '/v1/translate', { text: 'Hi', source: 'en', targets: ['fr'] })).status);
      assert.deepEqual(codes, [200, 200, 200, 429]);
      const r = await post(s.url, '/v1/translate', { text: 'Hi', source: 'en', targets: ['fr'] });
      assert.equal(r.body.error.code, 'rate_limited');
      assert.ok(Number(r.headers.get('retry-after')) >= 1);
    } finally {
      await s.close();
    }
  });

  test('key creation is limited per IP per hour', async () => {
    const s = await startServer({ env: { AFARA_KEYS_PER_HOUR_PER_IP: '2' } });
    try {
      const codes = [];
      for (let i = 0; i < 3; i++) codes.push((await post(s.url, '/v1/keys', {})).status);
      assert.deepEqual(codes, [200, 200, 429]);
    } finally {
      await s.close();
    }
  });

  test('anonymous access can be switched off', async () => {
    const s = await startServer({ env: { AFARA_ALLOW_ANONYMOUS: 'false' } });
    try {
      const r = await post(s.url, '/v1/translate', { text: 'Hi', targets: ['fr'] });
      assert.equal(r.status, 401);
      assert.equal(r.body.error.code, 'key_required');
    } finally {
      await s.close();
    }
  });

  test('signed keys survive a restart with the same secret, fail with another, and can be revoked', async () => {
    const a = await startServer({ env: { AFARA_SECRET: 'secret-one' } });
    const { key } = (await post(a.url, '/v1/keys', {})).body;
    await a.close();
    const call = (s) => post(s.url, '/v1/translate', { text: 'Hi', source: 'en', targets: ['fr'] }, { authorization: `Bearer ${key}` });
    const same = await startServer({ env: { AFARA_SECRET: 'secret-one', AFARA_ALLOW_ANONYMOUS: 'false' } });
    const other = await startServer({ env: { AFARA_SECRET: 'secret-two' } });
    const revoked = await startServer({ env: { AFARA_SECRET: 'secret-one', AFARA_REVOKED_KEYS: key.slice(4, 20) } });
    try {
      assert.equal((await call(same)).status, 200);
      assert.equal((await call(other)).status, 401);
      assert.equal((await call(revoked)).status, 401);
      const tampered = key.slice(0, -1) + (key.endsWith('0') ? '1' : '0');
      const t = await post(same.url, '/v1/translate', { text: 'Hi', targets: ['fr'] }, { authorization: `Bearer ${tampered}` });
      assert.equal(t.status, 401);
    } finally {
      await Promise.all([same.close(), other.close(), revoked.close()]);
    }
  });
});

describe('phrase transcription over HTTP', () => {
  const audio = (ms) => Buffer.alloc(Math.round(ms * 16) * 2);
  const send = (s, query, body, type = 'application/octet-stream') =>
    fetch(`${s.url}/v1/transcribe?${query}`, { method: 'POST', headers: { 'content-type': type }, body }).then(async (r) => ({ status: r.status, body: await r.json() }));

  test('transcribes one phrase and translates it into every target', async () => {
    const s = await startServer();
    try {
      const r = await send(s, 'source=yo&targets=en,fr,yo', audio(1000));
      assert.equal(r.status, 200);
      assert.deepEqual(r.body, {
        lang: 'yo',
        text: 'I want to help build a fairer world.',
        out: { en: '[en] I want to help build a fairer world.', fr: '[fr] I want to help build a fairer world.', yo: 'I want to help build a fairer world.' },
      });
      const only = await send(s, 'source=fr', audio(500));
      assert.deepEqual(only.body, { lang: 'fr', text: 'I want to help build a fairer world.' });
    } finally {
      await s.close();
    }
  });

  test('spoken commands, validation, size and voice limits', async () => {
    const { createMockProvider } = await import('../src/providers/mock.js');
    const mock = createMockProvider({ transcripts: ['Delete that.'] });
    const s = await startServer({ env: { AFARA_VOICE_SECONDS_PER_DAY: '2' }, providers: { translators: [mock], detectors: [mock], transcriber: mock } });
    try {
      const cmd = await send(s, 'source=en&targets=es', audio(1500));
      assert.equal(cmd.body.command, 'delete_that');
      assert.equal((await send(s, 'source=en&targets=es', audio(100), 'application/json')).status, 415);
      assert.equal((await send(s, 'targets=es,fr,ja,yo,de,it', audio(100))).body.error.code, 'bad_targets');
      assert.equal((await send(s, 'sampleRate=5', audio(100))).body.error.code, 'bad_sample_rate');
      assert.equal((await send(s, 'source=en', Buffer.alloc(1024 * 1024 + 2))).status, 413);
      await send(s, 'source=en', audio(1500)); // uses up the 2 s allowance
      const limited = await send(s, 'source=en', audio(100));
      assert.equal(limited.status, 429);
      assert.equal(limited.body.error.code, 'voice_limit');
    } finally {
      await s.close();
    }
  });

  test('a failing speech model gives a clear 502, not a generic 500', async () => {
    const broken = { name: 'b', supports: async () => true, translate: async ({ text }) => ({ text }), transcribe: async () => { throw new Error('worker /transcribe returned 500'); } };
    const s = await startServer({ providers: { translators: [broken], detectors: [], transcriber: broken } });
    try {
      const r = await send(s, 'source=auto', audio(500));
      assert.equal(r.status, 502);
      assert.equal(r.body.error.code, 'speech_failed');
    } finally {
      await s.close();
    }
  });

  test('warm wakes providers without waiting', async () => {
    let woke = 0;
    const p = { name: 'p', supports: async () => true, translate: async ({ text }) => ({ text }), warm: async () => { woke++; } };
    const s = await startServer({ providers: { translators: [p], detectors: [] } });
    try {
      const r = await fetch(`${s.url}/v1/warm`);
      assert.equal(r.status, 200);
      assert.equal(woke, 1);
    } finally {
      await s.close();
    }
  });
});

describe('engine routing', () => {
  const failing = { name: 'broken', supports: async () => true, translate: async () => { throw new Error('down'); } };
  const noYoruba = { name: 'libre', supports: async (s, t) => t !== 'yo', translate: async ({ text, target }) => ({ text: `libre:${target}:${text}` }) };
  const yoruba = { name: 'worker', supports: async () => true, translate: async ({ text, target }) => ({ text: `worker:${target}:${text}` }) };
  const detector = { name: 'd', detect: async () => ({ language: 'en-US', confidence: 0.9 }) };

  test('falls through a failing provider and routes Yoruba to the provider that has it', async () => {
    const engine = createEngine({ translators: [failing, noYoruba, yoruba], detectors: [detector] });
    const r = await engine.translateMany({ text: 'Hi', targets: ['fr', 'yo'] });
    assert.equal(r.source, 'en');
    assert.deepEqual(r.out, { fr: 'libre:fr:Hi', yo: 'worker:yo:Hi' });
    assert.equal(r.errors, undefined);
  });

  test('reports a target no provider can serve, without failing the others', async () => {
    const engine = createEngine({ translators: [noYoruba], detectors: [detector] });
    const r = await engine.translateMany({ text: 'Hi', source: 'en', targets: ['fr', 'yo'] });
    assert.deepEqual(r.out, { fr: 'libre:fr:Hi' });
    assert.deepEqual(r.errors, { yo: 'no_provider' });
  });

  test('unsupported detected language and detection failure are clear errors', async () => {
    const klingon = { name: 'k', detect: async () => ({ language: 'tlh' }) };
    await assert.rejects(createEngine({ translators: [yoruba], detectors: [klingon] }).translateMany({ text: 'x', targets: ['fr'] }), { code: 'unsupported_source' });
    const broken = { name: 'b', detect: async () => { throw new Error('down'); } };
    await assert.rejects(createEngine({ translators: [yoruba], detectors: [broken] }).translateMany({ text: 'x', targets: ['fr'] }), { code: 'detect_failed' });
  });

  test('compose and speech report when they are not configured', async () => {
    const s = await startServer({ providers: { translators: [yoruba], detectors: [detector] } });
    try {
      const c = await post(s.url, '/v1/compose', { instruction: 'Write a note', targets: ['fr'] });
      assert.equal(c.status, 501);
      assert.equal(c.body.error.code, 'no_compose');
      const t = await post(s.url, '/v1/stream-token', {});
      assert.equal(t.status, 501);
    } finally {
      await s.close();
    }
  });
});
