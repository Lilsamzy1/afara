// "Hey Afara" voice commands.
//
//   "Hey Afara, I'm dictating in English, send it in Japanese. See you at 6."
//     -> source en, target ja, then the message "See you at 6."
//   "Hey Afara, switch to French."      -> target fr
//   "Hey Afara, English to Yoruba."     -> source en, target yo
//   "...see you then. Hey Afara, send." -> message, then send
//   "Hey Afara, new line" / "delete that" / "stop" / "cancel"
//
// Setting a language never sends anything; only "send" (with no language after it) does.
// Commands also work in French, Spanish, Yoruba and Japanese (see command-phrases.js); the web app
// translates commands in other languages to English before parsing them.
// Pure functions, no DOM: shared by the web app and tests, and mirrored in the Android keyboard.

import { EXTRA_NAMES, PHRASES } from './command-phrases.js';

// Language names people may say, in English, the language itself and a few others.
// Matching ignores case and accents. Add more only after checking with native speakers.
const NAMES = {
  en: ['english', 'anglais', 'ingles', 'englisch', 'inglese', 'geesi', 'eigo', '英語'],
  fr: ['french', 'francais', 'frances', 'franzosisch', 'francese', 'faranse', 'furansugo', 'フランス語'],
  ja: ['japanese', 'japonais', 'japones', 'japanisch', 'giapponese', 'nihongo', '日本語'],
  es: ['spanish', 'espanol', 'espagnol', 'spanisch', 'spagnolo', 'castellano', 'supeingo', 'スペイン語'],
  yo: ['yoruba', 'yorouba', 'ヨルバ語'],
  af: ['afrikaans'],
  am: ['amharic', 'amharique'],
  ar: ['arabic', 'arabe', 'arabisch'],
  bn: ['bengali', 'bangla'],
  cs: ['czech', 'tcheque'],
  da: ['danish', 'danois'],
  de: ['german', 'allemand', 'aleman', 'deutsch', 'tedesco', 'doitsugo', 'ドイツ語'],
  el: ['greek', 'grec', 'griego'],
  fa: ['persian', 'farsi', 'persan'],
  fi: ['finnish', 'finnois'],
  ha: ['hausa', 'haoussa'],
  he: ['hebrew', 'hebreu'],
  hi: ['hindi'],
  hu: ['hungarian', 'hongrois'],
  id: ['indonesian', 'bahasa indonesia', 'indonesien'],
  ig: ['igbo', 'ibo'],
  it: ['italian', 'italien', 'italiano', 'italienisch', 'itariago', 'イタリア語'],
  ko: ['korean', 'coreen', 'coreano', 'kankokugo', '韓国語'],
  ms: ['malay', 'bahasa melayu', 'malais'],
  nl: ['dutch', 'neerlandais', 'nederlands', 'hollandais'],
  no: ['norwegian', 'norvegien', 'norsk'],
  pl: ['polish', 'polonais', 'polski'],
  pt: ['portuguese', 'portugais', 'portugues', 'portugiesisch', 'porutogarugo', 'ポルトガル語'],
  ro: ['romanian', 'roumain'],
  ru: ['russian', 'russe', 'ruso', 'russisch', 'roshiago', 'ロシア語'],
  so: ['somali'],
  sv: ['swedish', 'suedois', 'svenska'],
  sw: ['swahili', 'kiswahili'],
  ta: ['tamil', 'tamoul'],
  te: ['telugu', 'telougou'],
  th: ['thai', 'thailandais'],
  tl: ['tagalog', 'filipino'],
  tr: ['turkish', 'turc', 'turco', 'turkce'],
  uk: ['ukrainian', 'ukrainien'],
  ur: ['urdu', 'ourdou'],
  vi: ['vietnamese', 'vietnamien', 'tieng viet'],
  xh: ['xhosa', 'isixhosa'],
  zh: ['chinese', 'mandarin', 'chinois', 'chino', 'chinesisch', 'chugokugo', '中国語', '中文'],
  zu: ['zulu', 'isizulu', 'zoulou'],
};

for (const [code, names] of Object.entries(EXTRA_NAMES)) NAMES[code].push(...names);

// Words and phrases, written as normalized tokens.
const GREETINGS = new Set(['hey', 'hi', 'ok', 'okay', 'hello', 'oi', 'ey', 'he']);
const WAKE_ONE = new Set(['afara', 'aphara', 'afarah', 'afra', 'afaraa', 'afaro']);
const WAKE_TWO = [['a', 'fara'], ['afar', 'a'], ['a', 'farah'], ['of', 'ara'], ['a', 'para']];
const SUBJECT = new Set(['i', 'im', 'ill', 'am', 'will', 'going', 'gonna', 'gon', 'na', 'to', 'let', 'me', 'be', 'want', 'wanna', 'shall', 'can']);
const SOURCE_VERBS = new Set(['dictate', 'dictating', 'speak', 'speaking', 'talk', 'talking', 'type', 'typing', 'say', 'saying']);
const WRITE_VERBS = new Set(['write', 'writing']);
const TARGET_VERBS = new Set(['send', 'translate', 'put', 'give', 'make', 'turn', 'output', 'reply', 'respond', 'answer', 'convert', 'write', 'type', 'say', 'deliver', 'post']);
const OBJECTS = new Set(['it', 'this', 'that', 'them', 'me', 'my', 'message', 'messages', 'everything', 'the', 'text', 'words', 'all', 'out', 'back']);
const PREPS = new Set(['in', 'into', 'to', 'as']);
const SWITCH_VERBS = new Set(['switch', 'change', 'set', 'go', 'move']);
const SWITCH_OBJECTS = new Set(['it', 'the', 'language', 'output', 'target', 'over', 'back']);
const FILLERS = new Set(['please', 'and', 'then', 'also', 'so', 'now', 'um', 'uh', 'okay', 'ok', 'right', 'just', 'kindly']);

function normalizeWord(w) {
  return w.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/['’]/g, '').toLowerCase();
}

// Japanese is written without spaces, so runs of kana and kanji are split on the command words
// and language names Afara knows (longest first); anything else stays together.
const CJK = /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u;
const JA_WORDS = [
  ...PHRASES.ja.map(([from]) => from),
  ...Object.values(NAMES).flat().filter((n) => CJK.test(n)),
].sort((a, b) => b.length - a.length);

function splitJapanese(word, offset, out) {
  let p = 0;
  let pending = -1;
  const flush = (to) => {
    if (pending >= 0) out.push({ w: normalizeWord(word.slice(pending, to)), start: offset + pending, end: offset + to });
    pending = -1;
  };
  while (p < word.length) {
    const hit = JA_WORDS.find((j) => word.startsWith(j, p));
    if (hit) {
      flush(p);
      out.push({ w: normalizeWord(hit), start: offset + p, end: offset + p + hit.length });
      p += hit.length;
    } else {
      if (pending < 0) pending = p;
      p++;
    }
  }
  flush(word.length);
}

// Words with their position in the original text, so the message keeps its own punctuation.
function tokenize(text) {
  const tokens = [];
  const re = /[\p{L}\p{M}\p{N}'’]+/gu;
  let m;
  while ((m = re.exec(text))) {
    if (CJK.test(m[0])) splitJapanese(m[0], m.index, tokens);
    else tokens.push({ w: normalizeWord(m[0]), start: m.index, end: m.index + m[0].length });
  }
  return tokens;
}

// Command phrases in other languages, rewritten to English words (longest first).
const REWRITES = Object.values(PHRASES)
  .flat()
  .map(([from, to]) => ({ from: from.split(' ').map(normalizeWord), to: to.split(' ') }))
  .sort((a, b) => b.from.length - a.from.length);

function toEnglish(tokens) {
  const out = [];
  let i = 0;
  while (i < tokens.length) {
    const r = REWRITES.find((x) => x.from.every((w, k) => tokens[i + k]?.w === w));
    if (!r) {
      out.push(tokens[i++]);
      continue;
    }
    const start = tokens[i].start;
    const end = tokens[i + r.from.length - 1].end;
    for (const w of r.to) out.push({ w, start, end });
    i += r.from.length;
  }
  return out;
}

// alias -> code, with multi-word aliases split into tokens
const ALIASES = [];
for (const [code, names] of Object.entries(NAMES)) {
  for (const name of names) ALIASES.push({ code, words: name.split(' ').map(normalizeWord) });
}
ALIASES.sort((a, b) => b.words.length - a.words.length);

/** Language code for the words at tokens[i], with how many tokens it used. */
function matchLanguage(tokens, i) {
  for (const a of ALIASES) {
    if (a.words.every((w, k) => tokens[i + k]?.w === w)) return { code: a.code, used: a.words.length };
  }
  return null;
}

/** Language code for a name like "Japanese", "japonais" or "日本語", or null. */
export function languageFromName(name) {
  const t = tokenize(name);
  const m = t.length ? matchLanguage(t, 0) : null;
  return m && m.used === t.length ? m.code : null;
}

function matchWake(tokens, i) {
  let j = i;
  const greeted = GREETINGS.has(tokens[j]?.w);
  if (greeted) j++;
  if (WAKE_ONE.has(tokens[j]?.w)) return j + 1;
  for (const [a, b] of WAKE_TWO) if (tokens[j]?.w === a && tokens[j + 1]?.w === b) return j + 2;
  return -1;
}

function isWakeAt(tokens, i, atStart) {
  const end = matchWake(tokens, i);
  if (end < 0) return -1;
  // Without a greeting, "Afara" only counts at the very start of what was heard.
  if (!GREETINGS.has(tokens[i].w) && !atStart) return -1;
  return end;
}

// Reads command clauses starting at i. Returns { actions, next }.
function readCommands(tokens, i) {
  const actions = [];
  let progress = true;
  while (progress && i < tokens.length) {
    progress = false;
    while (FILLERS.has(tokens[i]?.w)) i++;
    const start = i;
    const w = tokens[i]?.w;
    const next = tokens[i + 1]?.w;

    // "send" on its own (no language after it) sends.
    if (w === 'send') {
      let j = i + 1;
      while (OBJECTS.has(tokens[j]?.w) || tokens[j]?.w === 'now' || tokens[j]?.w === 'please') j++;
      const hasLang = (PREPS.has(tokens[j]?.w) && matchLanguage(tokens, j + 1)) || matchLanguage(tokens, j);
      if (!hasLang) {
        actions.push({ type: 'send' });
        i = j;
        progress = true;
        continue;
      }
    }
    if (w === 'new' && (next === 'line' || next === 'paragraph')) {
      actions.push({ type: 'newline' });
      i += 2;
      progress = true;
      continue;
    }
    if ((w === 'delete' || w === 'scratch' || w === 'remove' || w === 'undo') && (next === 'that' || next === 'it' || next === 'this' || w === 'undo')) {
      actions.push({ type: 'delete' });
      i += w === 'undo' && !['that', 'it', 'this'].includes(next) ? 1 : 2;
      progress = true;
      continue;
    }
    if (w === 'stop' || w === 'done' || w === 'finish' || w === 'finished' || (w === 'thats' && next === 'all')) {
      actions.push({ type: 'stop' });
      i += w === 'thats' ? 2 : 1;
      if (tokens[i]?.w === 'listening') i++;
      progress = true;
      continue;
    }
    if (w === 'cancel' || w === 'discard' || (w === 'start' && next === 'over') || (w === 'clear' && (next === 'it' || next === 'that' || next === 'all'))) {
      actions.push({ type: 'cancel' });
      i += w === 'cancel' || w === 'discard' ? 1 : 2;
      progress = true;
      continue;
    }

    // "English to Japanese"
    const pairFrom = matchLanguage(tokens, i);
    if (pairFrom && PREPS.has(tokens[i + pairFrom.used]?.w)) {
      const pairTo = matchLanguage(tokens, i + pairFrom.used + 1);
      if (pairTo) {
        actions.push({ type: 'source', lang: pairFrom.code }, { type: 'target', lang: pairTo.code });
        i += pairFrom.used + 1 + pairTo.used;
        progress = true;
        continue;
      }
    }

    // "日本語で送って" (Japanese in send), "フランス語にして": language, then preposition, then verb
    if (pairFrom && PREPS.has(tokens[i + pairFrom.used]?.w)) {
      const verb = tokens[i + pairFrom.used + 1]?.w;
      if (TARGET_VERBS.has(verb) || SOURCE_VERBS.has(verb)) {
        actions.push({ type: SOURCE_VERBS.has(verb) && verb !== 'type' && verb !== 'say' ? 'source' : 'target', lang: pairFrom.code });
        i += pairFrom.used + 2;
        progress = true;
        continue;
      }
    }

    // "from English"
    if (w === 'from') {
      const l = matchLanguage(tokens, i + 1);
      if (l) {
        actions.push({ type: 'source', lang: l.code });
        i += 1 + l.used;
        progress = true;
        continue;
      }
    }

    // "switch to French", "change the language to Yoruba"
    if (SWITCH_VERBS.has(w)) {
      let j = i + 1;
      while (SWITCH_OBJECTS.has(tokens[j]?.w)) j++;
      if (PREPS.has(tokens[j]?.w)) j++;
      const l = matchLanguage(tokens, j);
      if (l) {
        actions.push({ type: 'target', lang: l.code });
        i = j + l.used;
        progress = true;
        continue;
      }
    }

    // "I'm dictating in English", "speak Yoruba", "I'll be writing in French"
    {
      let j = i;
      let subject = false;
      while (SUBJECT.has(tokens[j]?.w)) {
        j++;
        subject = true;
      }
      const verb = tokens[j]?.w;
      const isSource = SOURCE_VERBS.has(verb) || (WRITE_VERBS.has(verb) && subject);
      if (isSource && !OBJECTS.has(tokens[j + 1]?.w)) {
        let k = j + 1;
        if (tokens[k]?.w === 'in') k++;
        const l = matchLanguage(tokens, k);
        if (l) {
          actions.push({ type: 'source', lang: l.code });
          i = k + l.used;
          progress = true;
          continue;
        }
      }
    }

    // "send it in Japanese", "translate to French", "write it in Yoruba", "in Spanish"
    {
      let j = i;
      if (TARGET_VERBS.has(tokens[j]?.w)) {
        j++;
        while (OBJECTS.has(tokens[j]?.w)) j++;
      }
      if (PREPS.has(tokens[j]?.w)) j++;
      const l = j > i ? matchLanguage(tokens, j) : null;
      if (l) {
        actions.push({ type: 'target', lang: l.code });
        i = j + l.used;
        progress = true;
        continue;
      }
    }

    // A language name on its own: "Hey Afara, Japanese."
    const bare = matchLanguage(tokens, i);
    if (bare && actions.length === 0) {
      actions.push({ type: 'target', lang: bare.code });
      i += bare.used;
      progress = true;
      continue;
    }

    i = start;
  }
  return { actions, next: i };
}

/**
 * Splits what was heard into steps, in order:
 *   { type: 'text', text }  words to translate
 *   { type: 'source' | 'target', lang }
 *   { type: 'send' | 'newline' | 'delete' | 'stop' | 'cancel' }
 *   { type: 'wake' }        "Hey Afara" was heard (useful for hands-free mode)
 */
export function parseUtterance(text) {
  const steps = [];
  if (typeof text !== 'string' || !text.trim()) return steps;
  const tokens = toEnglish(tokenize(text));
  let contentStart = 0; // index into text where the current message text begins
  let i = 0;
  const pushText = (from, to) => {
    const piece = text.slice(from, to).replace(/^[\s,.;:!?、。，]+/, '').trim();
    if (piece) steps.push({ type: 'text', text: piece });
  };
  while (i < tokens.length) {
    const wakeEnd = isWakeAt(tokens, i, i === 0);
    if (wakeEnd < 0) {
      i++;
      continue;
    }
    pushText(contentStart, tokens[i].start);
    steps.push({ type: 'wake' });
    const { actions, next } = readCommands(tokens, wakeEnd);
    steps.push(...actions);
    contentStart = next < tokens.length ? tokens[next].start : text.length;
    // Skip punctuation right after the command, e.g. "Hey Afara, send it in Japanese. Hello"
    i = next;
  }
  pushText(contentStart, text.length);
  return steps;
}

/** True when the words start with "Hey Afara" (used to wake hands-free mode). */
export function startsWithWake(text) {
  const tokens = toEnglish(tokenize(text || ''));
  return tokens.length > 0 && isWakeAt(tokens, 0, true) > 0;
}
