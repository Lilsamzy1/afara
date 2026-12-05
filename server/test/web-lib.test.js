import assert from 'node:assert/strict';
import { test } from 'node:test';

import { baseLang, copyAllText, dictationRoute, endsSentence, toPcm16, toggleTarget, typingDelay } from '../../web/lib.js';

test('toggleTarget adds, removes and stops at 5', () => {
  let t = [];
  for (const c of ['es', 'fr', 'ja', 'yo', 'de']) t = toggleTarget(t, c).targets;
  assert.deepEqual(t, ['es', 'fr', 'ja', 'yo', 'de']);
  const sixth = toggleTarget(t, 'it');
  assert.deepEqual(sixth.targets, t);
  assert.match(sixth.error, /up to 5/);
  assert.deepEqual(toggleTarget(t, 'ja').targets, ['es', 'fr', 'yo', 'de']);
});

test('typing waits for a pause unless a sentence just ended', () => {
  assert.equal(typingDelay('Hello there'), 600);
  assert.equal(typingDelay('Hello there.'), 0);
  assert.equal(typingDelay('元気ですか？'), 0);
  assert.equal(endsSentence('Wait! '), true);
});

test('toPcm16 downsamples 48 kHz to 16 kHz and clamps', () => {
  const input = new Float32Array(4800).fill(0.5);
  const out = toPcm16(input, 48000);
  assert.equal(out.length, 1600);
  assert.equal(out[0], Math.round(0.5 * 32767));
  assert.equal(toPcm16(new Float32Array([2, 2, 2]), 48000)[0], 32767);
  assert.equal(toPcm16(new Float32Array([-2, -2, -2]), 48000)[0], -32768);
  assert.throws(() => toPcm16(new Float32Array(10), 8000));
});

test('dictation uses the browser only when it has a recognizer for a known language', () => {
  assert.equal(dictationRoute('fr', true), 'browser');
  assert.equal(dictationRoute('yo', true), 'server');
  assert.equal(dictationRoute('auto', true), 'server');
  assert.equal(dictationRoute('fr', false), 'server');
});

test('helpers', () => {
  assert.equal(baseLang('en-US'), 'en');
  assert.equal(copyAllText({ es: 'Hola', fr: '', yo: 'Báwo' }, { es: 'Spanish', yo: 'Yoruba' }), 'Spanish:\nHola\n\nYoruba:\nBáwo');
});

test('PhraseCutter splits speech at pauses and drops leading silence', async () => {
  const { PhraseCutter } = await import('../../web/lib.js');
  const phrases = [];
  const cut = new PhraseCutter({ onPhrase: (p) => phrases.push(p.length) });
  const tone = (ms) => Int16Array.from({ length: ms * 16 }, (_, i) => Math.round(8000 * Math.sin(i / 3)));
  const quiet = (ms) => new Int16Array(ms * 16);
  for (let i = 0; i < 20; i++) cut.push(quiet(100)); // 2 s of silence first
  for (let i = 0; i < 10; i++) cut.push(tone(100)); // 1 s of speech
  for (let i = 0; i < 8; i++) cut.push(quiet(100)); // pause ends phrase 1
  assert.equal(phrases.length, 1);
  assert.ok(phrases[0] <= (300 + 1000 + 800) * 16 && phrases[0] >= 1000 * 16, `phrase 1 length ${phrases[0]}`);
  for (let i = 0; i < 5; i++) cut.push(tone(100));
  cut.flush(); // user tapped stop mid-phrase
  assert.equal(phrases.length, 2);
  cut.flush(); // nothing left
  assert.equal(phrases.length, 2);
  const long = new PhraseCutter({ maxMs: 2000, onPhrase: (p) => phrases.push(p.length) });
  for (let i = 0; i < 25; i++) long.push(tone(100)); // talking without a pause
  assert.equal(phrases.length, 3);
});

test('PhraseCutter hears quiet speech in a quiet room (phones with noise suppression)', async () => {
  const { PhraseCutter } = await import('../../web/lib.js');
  const phrases = [];
  const cut = new PhraseCutter({ onPhrase: (p) => phrases.push(p.length) });
  const tone = (ms, amp) => Int16Array.from({ length: (16000 * ms) / 1000 }, (_, i) => Math.round(amp * Math.sin(i / 3)));
  cut.push(tone(500, 30)); // background hiss
  cut.push(tone(800, 300)); // quiet voice, under the old fixed threshold of 600
  cut.push(tone(900, 30));
  assert.equal(phrases.length, 1);
  assert.equal(cut.heardSpeech, true);
});
