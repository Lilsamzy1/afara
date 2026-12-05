import assert from 'node:assert/strict';
import { test } from 'node:test';

import { languageFromName, parseUtterance, startsWithWake } from '../../web/commands.js';

const steps = (t) => parseUtterance(t).filter((s) => s.type !== 'wake');

test('the main example: dictate in English, send in Japanese, then the message', () => {
  assert.deepEqual(steps("Hey Afara, I'm gonna dictate in English. Send it in Japanese. I will see you tomorrow at 6."), [
    { type: 'source', lang: 'en' },
    { type: 'target', lang: 'ja' },
    { type: 'text', text: 'I will see you tomorrow at 6.' },
  ]);
});

test('works without punctuation, as speech recognizers often give it', () => {
  assert.deepEqual(steps('hey afara im dictating in english send it in japanese i want to meet you'), [
    { type: 'source', lang: 'en' },
    { type: 'target', lang: 'ja' },
    { type: 'text', text: 'i want to meet you' },
  ]);
});

test('many ways of setting the languages', () => {
  const cases = [
    ['Hey Afara, English to Yoruba.', [['source', 'en'], ['target', 'yo']]],
    ['Hey Afara, translate to French.', [['target', 'fr']]],
    ['Hey Afara, switch to Spanish.', [['target', 'es']]],
    ['Hey Afara, change the language to Japanese', [['target', 'ja']]],
    ['Hey Afara, Japanese.', [['target', 'ja']]],
    ['Hey Afara, from French into English', [['source', 'fr'], ['target', 'en']]],
    ["Hey Afara, I'll speak Yoruba and write it in French", [['source', 'yo'], ['target', 'fr']]],
    ["Hey Afara, I'm writing in Spanish, put it in English", [['source', 'es'], ['target', 'en']]],
    ['Hey Afara, write it in Yoruba', [['target', 'yo']]],
    ['Hey Afara, send this message in Chinese', [['target', 'zh']]],
    ['Hey Afara, Brazilian? no, Portuguese', []],
    ['Hey Afara, send it in japonais', [['target', 'ja']]],
    ['Hey Afara, dictate in Yorùbá, send in Français', [['source', 'yo'], ['target', 'fr']]],
    ['Hey Afara, send it in 日本語', [['target', 'ja']]],
    ['Hey Afara, speak in Bahasa Indonesia', [['source', 'id']]],
    ['Ok Afara, in German please', [['target', 'de']]],
  ];
  for (const [said, expected] of cases) {
    const got = steps(said).filter((s) => s.type === 'source' || s.type === 'target').map((s) => [s.type, s.lang]);
    assert.deepEqual(got, expected, said);
  }
});

test('setting a language never sends; "send" alone does', () => {
  assert.ok(!steps('Hey Afara, send it in Japanese').some((s) => s.type === 'send'));
  for (const said of ['Hey Afara, send.', 'Hey Afara send it', 'hey afara send it now', 'Hey Afara, send please']) {
    assert.deepEqual(steps(said), [{ type: 'send' }], said);
  }
});

test('message, then a command at the end', () => {
  assert.deepEqual(steps("See you tomorrow, don't be late. Hey Afara, send."), [
    { type: 'text', text: "See you tomorrow, don't be late." },
    { type: 'send' },
  ]);
  assert.deepEqual(steps('first part hey afara new line second part'), [
    { type: 'text', text: 'first part' },
    { type: 'newline' },
    { type: 'text', text: 'second part' },
  ]);
  assert.deepEqual(steps('Hey Afara, switch to French. Bonjour à tous. Hey Afara, send'), [
    { type: 'target', lang: 'fr' },
    { type: 'text', text: 'Bonjour à tous.' },
    { type: 'send' },
  ]);
});

test('editing and stopping commands', () => {
  assert.deepEqual(steps('Hey Afara, delete that'), [{ type: 'delete' }]);
  assert.deepEqual(steps('Hey Afara scratch that'), [{ type: 'delete' }]);
  assert.deepEqual(steps('Hey Afara, stop listening'), [{ type: 'stop' }]);
  assert.deepEqual(steps("Hey Afara, that's all"), [{ type: 'stop' }]);
  assert.deepEqual(steps('Hey Afara, cancel'), [{ type: 'cancel' }]);
  assert.deepEqual(steps('Hey Afara, new paragraph'), [{ type: 'newline' }]);
});

test('speech-recognizer spellings of "Afara" and its greeting', () => {
  for (const said of ['hey a fara switch to french', 'Hey Afar a, switch to French', 'Hi aphara switch to French', 'okay afra switch to french', 'Afara, switch to French']) {
    assert.deepEqual(steps(said), [{ type: 'target', lang: 'fr' }], said);
  }
});

test('ordinary speech is left alone', () => {
  assert.deepEqual(steps('I love speaking English and Japanese at work'), [{ type: 'text', text: 'I love speaking English and Japanese at work' }]);
  // "Afara" in the middle of a sentence without "hey" is just a word.
  assert.deepEqual(steps('We are building Afara, switch to French later'), [{ type: 'text', text: 'We are building Afara, switch to French later' }]);
  assert.deepEqual(steps(''), []);
  // After the commands, a sentence that starts with a language name stays in the message.
  assert.deepEqual(steps('Hey Afara, send it in Japanese. English food is great.'), [
    { type: 'target', lang: 'ja' },
    { type: 'text', text: 'English food is great.' },
  ]);
});

test('helpers', () => {
  assert.equal(startsWithWake('Hey Afara, send'), true);
  assert.equal(startsWithWake('hello there'), false);
  assert.equal(languageFromName('Japanese'), 'ja');
  assert.equal(languageFromName('Yorùbá'), 'yo');
  assert.equal(languageFromName('bahasa indonesia'), 'id');
  assert.equal(languageFromName('Klingon'), null);
});

test('commands in French, Spanish, Yoruba and Japanese', () => {
  assert.deepEqual(steps('Afara, envoie-le en japonais. On se voit demain.'), [
    { type: 'target', lang: 'ja' },
    { type: 'text', text: 'On se voit demain.' },
  ]);
  assert.deepEqual(steps('Hey Afara, je parle français, envoie-le en anglais. Bonjour à tous'), [
    { type: 'source', lang: 'fr' },
    { type: 'target', lang: 'en' },
    { type: 'text', text: 'Bonjour à tous' },
  ]);
  assert.deepEqual(steps('Afara, envíalo en francés. Nos vemos mañana'), [
    { type: 'target', lang: 'fr' },
    { type: 'text', text: 'Nos vemos mañana' },
  ]);
  assert.deepEqual(steps('Afara, hablo español, envíalo en japonés'), [
    { type: 'source', lang: 'es' },
    { type: 'target', lang: 'ja' },
  ]);
  assert.deepEqual(steps('Afara, fi ránṣẹ́ ní Faransé. Ẹ káàárọ̀'), [
    { type: 'target', lang: 'fr' },
    { type: 'text', text: 'Ẹ káàárọ̀' },
  ]);
  assert.deepEqual(steps('Afara, mo ń sọ Yorùbá, fi ránṣẹ́ ní Gẹ̀ẹ́sì'), [
    { type: 'source', lang: 'yo' },
    { type: 'target', lang: 'en' },
  ]);
  assert.deepEqual(steps('アファラ、日本語で送って。こんにちは'), [
    { type: 'target', lang: 'ja' },
    { type: 'text', text: 'こんにちは' },
  ]);
  assert.deepEqual(steps('アファラ、英語で話します。フランス語で送って。'), [
    { type: 'source', lang: 'en' },
    { type: 'target', lang: 'fr' },
  ]);
  for (const [said, type] of [
    ['afara envoie', 'send'], ['Afara, nouvelle ligne', 'newline'], ['Afara, efface ça', 'delete'], ['Afara, annule', 'cancel'],
    ['Afara, envía', 'send'], ['Afara, nueva línea', 'newline'], ['Afara, borra eso', 'delete'], ['Afara, cancela', 'cancel'],
    ['Afara, ránṣẹ́', 'send'], ['Afara, ìlà tuntun', 'newline'], ['Afara, dúró', 'stop'], ['Afara, fagilé', 'cancel'],
    ['アファラ、送って', 'send'], ['アファラ、改行', 'newline'], ['アファラ、消して', 'delete'], ['ヘイ、アファラ、キャンセル', 'cancel'],
  ]) assert.deepEqual(steps(said), [{ type }], said);
});

test('foreign command words do not change messages or English commands', () => {
  assert.deepEqual(steps('Hey Afara, send it in Japanese. Je vais envoyer le dossier en mai.'), [
    { type: 'target', lang: 'ja' },
    { type: 'text', text: 'Je vais envoyer le dossier en mai.' },
  ]);
  assert.deepEqual(steps('Afara, Japanese'), [{ type: 'target', lang: 'ja' }]);
});

test('the Android copy of the command phrases is up to date', async () => {
  const { execFileSync } = await import('node:child_process');
  execFileSync(process.execPath, [new URL('../../scripts/gen-command-phrases.mjs', import.meta.url).pathname, '--check']);
});
