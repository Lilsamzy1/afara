import { MAX_TARGETS, PhraseCutter, SPEECH_LOCALES, copyAllText, dictationRoute, toPcm16, toggleTarget, typingDelay } from './lib.js';

const $ = (id) => document.getElementById(id);
const API = '';
const NO_SPACE = new Set(['ja', 'zh', 'th']);

const FALLBACK_LANGUAGES = [
  { code: 'en', name: 'English', native: 'English', launch: true },
  { code: 'fr', name: 'French', native: 'Français', launch: true },
  { code: 'ja', name: 'Japanese', native: '日本語', launch: true },
  { code: 'es', name: 'Spanish', native: 'Español', launch: true },
  { code: 'yo', name: 'Yoruba', native: 'Yorùbá', launch: true },
];

const state = {
  languages: FALLBACK_LANGUAGES,
  names: {},
  natives: {},
  source: 'auto',
  targets: ['en', 'fr', 'es', 'ja', 'yo'],
  style: 'natural',
  mode: 'type', // 'type' | 'compose'
  results: {}, // code -> committed text
  drafts: {}, // code -> grey draft text
  via: {}, // code -> 'device' | 'server' | 'same'
  checks: {}, // code -> back-translation text
  lastSource: null,
  request: 0,
  segments: [], // dictated phrases, for "delete that"
  listening: null, // active dictation controller
};

// ---------- storage (best effort) ----------
const store = {
  get(key, fallback) {
    try {
      const v = localStorage.getItem(`afara.${key}`);
      return v === null ? fallback : JSON.parse(v);
    } catch {
      return fallback;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(`afara.${key}`, JSON.stringify(value));
    } catch {}
  },
};

// ---------- API ----------
async function api(path, body) {
  const res = await fetch(API + path, body
    ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }
    : undefined);
  let data = null;
  try {
    data = await res.json();
  } catch {}
  if (!res.ok) {
    const err = new Error(data?.error?.message ?? `The server returned ${res.status}.`);
    err.code = data?.error?.code;
    throw err;
  }
  return data;
}

// ---------- on-device translation (Chrome desktop built-in AI) ----------
// The built-in APIs can stall (model downloads, unsupported hardware), so every
// call has a time limit and falls back to the server.
const translators = new Map(); // "fr>es" -> Promise<translator|null>
let detectorPromise = null;

function withTimeout(promise, ms) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), ms)),
  ]);
}

function hasTranslator() {
  return typeof self !== 'undefined' && 'Translator' in self;
}

function localTranslator(source, target) {
  const key = `${source}>${target}`;
  if (!translators.has(key)) {
    const attempt = (async () => {
      try {
        const availability = await withTimeout(
          self.Translator.availability({ sourceLanguage: source, targetLanguage: target }), 2000);
        if (availability !== 'available') {
          // Not downloaded yet: start the download in the background and use the
          // server this time. The next attempt can use the device.
          if (availability === 'downloadable' || availability === 'downloading') {
            self.Translator.create({ sourceLanguage: source, targetLanguage: target }).catch(() => {});
            setTimeout(() => translators.delete(key), 30000);
          }
          return null;
        }
        return await withTimeout(self.Translator.create({ sourceLanguage: source, targetLanguage: target }), 3000);
      } catch {
        return null;
      }
    })();
    translators.set(key, attempt);
  }
  return translators.get(key);
}

async function detectLocal(text) {
  if (!('LanguageDetector' in self)) return null;
  try {
    detectorPromise ??= withTimeout(self.LanguageDetector.availability(), 1500)
      .then((a) => (a === 'available' ? withTimeout(self.LanguageDetector.create(), 2000) : null));
    const detector = await detectorPromise;
    if (!detector) return null;
    const [top] = await withTimeout(detector.detect(text), 1500);
    if (top && top.confidence >= 0.7 && state.names[top.detectedLanguage]) return top.detectedLanguage;
  } catch {
    detectorPromise = Promise.resolve(null);
  }
  return null;
}

async function detect(text) {
  return (await detectLocal(text)) ?? (await api('/v1/detect', { text })).language;
}

// Translate `text` into `targets`: on the device first, the server for the rest.
async function translate(text, targets, source = state.source) {
  const src = source === 'auto' ? await detect(text) : source;
  const out = {};
  const via = {};
  const remaining = [];
  await Promise.all(targets.map(async (t) => {
    if (t === src) {
      out[t] = text;
      via[t] = 'same';
      return;
    }
    if (hasTranslator()) {
      const tr = await localTranslator(src, t);
      if (tr) {
        try {
          out[t] = await withTimeout(tr.translate(text), 5000);
          via[t] = 'device';
          return;
        } catch {}
      }
    }
    remaining.push(t);
  }));
  let errors = {};
  if (remaining.length) {
    const r = await api('/v1/translate', { text, source: src, targets: remaining, style: state.style });
    for (const t of remaining) {
      if (typeof r.out[t] === 'string') {
        out[t] = r.out[t];
        via[t] = 'server';
      }
    }
    errors = r.errors ?? {};
  }
  return { source: src, out, via, errors };
}

// ---------- UI: status ----------
function setStatus(message, isError = false) {
  const el = $('status');
  el.textContent = message || '';
  el.classList.toggle('error', Boolean(isError));
}

// ---------- UI: language pickers ----------
function renderSource() {
  const sel = $('source');
  sel.replaceChildren();
  const auto = new Option('Detect language', 'auto');
  sel.append(auto);
  const launch = state.languages.filter((l) => l.launch);
  const rest = state.languages.filter((l) => !l.launch).sort((a, b) => a.name.localeCompare(b.name));
  for (const group of [launch, rest]) {
    const og = document.createElement('optgroup');
    og.label = group === launch ? 'Launch languages' : 'More languages';
    for (const l of group) og.append(new Option(l.native && l.native !== l.name ? `${l.name} (${l.native})` : l.name, l.code));
    sel.append(og);
  }
  sel.value = state.source;
  updateToneKeys();
}

function renderTargets() {
  const box = $('target-chips');
  box.replaceChildren();
  const ordered = [...state.languages].sort((a, b) => (b.launch === true) - (a.launch === true) || a.name.localeCompare(b.name));
  for (const l of ordered) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip';
    b.textContent = l.name;
    b.title = l.native;
    b.setAttribute('aria-pressed', String(state.targets.includes(l.code)));
    b.addEventListener('click', () => {
      const r = toggleTarget(state.targets, l.code, MAX_TARGETS);
      if (r.error) return setStatus(r.error, true);
      state.targets = r.targets;
      store.set('targets', state.targets);
      renderTargets();
      scheduleTranslate(0);
    });
    box.append(b);
  }
  $('target-count').textContent = `${state.targets.length} of ${MAX_TARGETS} chosen`;
}

function updateToneKeys() {
  $('yo-keys').hidden = state.source !== 'yo';
}

// ---------- UI: results ----------
function renderResults() {
  const box = $('results');
  box.replaceChildren();
  const any = state.targets.some((t) => state.results[t] || state.drafts[t]);
  $('copy-all').disabled = !any;
  if (!state.targets.length) {
    box.innerHTML = '<p class="empty">Pick at least one language to translate into.</p>';
    return;
  }
  if (!any) {
    box.innerHTML = '<p class="empty">Each language you pick gets its own strip here, filled in as you type or speak.</p>';
    return;
  }
  for (const t of state.targets) {
    const card = document.createElement('article');
    card.className = 'card';
    card.lang = t;
    const head = document.createElement('div');
    head.className = 'card-head';
    const name = document.createElement('div');
    name.className = 'lang';
    const native = document.createElement('strong');
    native.lang = t;
    native.textContent = state.natives[t] ?? state.names[t] ?? t;
    name.append(native);
    if (state.natives[t] && state.natives[t] !== state.names[t]) {
      const en = document.createElement('span');
      en.textContent = state.names[t];
      name.append(en);
    }
    head.append(name);
    if (state.via[t] && state.via[t] !== 'same') {
      const badge = document.createElement('span');
      badge.className = 'badge';
      badge.textContent = state.via[t] === 'device' ? 'On this device' : 'Afara server';
      head.append(badge);
    }
    const actions = document.createElement('div');
    actions.className = 'card-actions';
    const copy = document.createElement('button');
    copy.type = 'button';
    copy.textContent = 'Copy';
    copy.disabled = !state.results[t];
    copy.addEventListener('click', () => copyText(state.results[t], `${state.names[t]} copied.`));
    const check = document.createElement('button');
    check.type = 'button';
    check.textContent = 'Check';
    check.title = 'Translate it back to see what it says';
    check.disabled = !state.results[t] || !state.lastSource || state.lastSource === t;
    check.addEventListener('click', () => runCheck(t));
    actions.append(copy, check);
    head.append(actions);

    const p = document.createElement('p');
    p.className = 'out';
    p.lang = t;
    p.append(document.createTextNode(state.results[t] ?? ''));
    if (state.drafts[t]) {
      const d = document.createElement('span');
      d.className = 'draft';
      d.textContent = (state.results[t] ? joiner(t) : '') + state.drafts[t];
      p.append(d);
    }
    card.append(head, p);
    if (state.checks[t]) {
      const c = document.createElement('div');
      c.className = 'check';
      c.textContent = `Back in ${state.names[state.lastSource] ?? state.lastSource}: ${state.checks[t]}`;
      card.append(c);
    }
    box.append(card);
  }
}

function joiner(code) {
  return NO_SPACE.has(code) ? '' : ' ';
}

async function copyText(text, done) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.append(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
  }
  setStatus(done);
}

async function runCheck(t) {
  const text = state.results[t];
  const back = state.lastSource;
  if (!text || !back) return;
  setStatus('Checking...');
  try {
    let result = null;
    if (hasTranslator()) {
      const tr = await localTranslator(t, back);
      if (tr) result = await withTimeout(tr.translate(text), 5000).catch(() => null);
    }
    result ??= (await api('/v1/backtranslate', { text, source: t, target: back })).text;
    state.checks[t] = result;
    renderResults();
    setStatus('');
  } catch (e) {
    setStatus(e.message, true);
  }
}

// ---------- typing mode ----------
let timer = null;

function scheduleTranslate(delay) {
  clearTimeout(timer);
  if (state.mode !== 'type' || state.listening) return;
  timer = setTimeout(translateAll, delay);
}

async function translateAll() {
  const text = $('text').value.trim();
  const id = ++state.request;
  state.drafts = {};
  state.checks = {};
  if (!text || !state.targets.length) {
    state.results = {};
    state.via = {};
    setStatus('');
    renderResults();
    return;
  }
  setStatus('Translating...');
  try {
    const r = await translate(text, state.targets);
    if (id !== state.request) return; // a newer request has started
    state.results = r.out;
    state.via = r.via;
    state.lastSource = r.source;
    const missing = Object.keys(r.errors ?? {});
    setStatus(
      missing.length
        ? `No model is available yet for ${missing.map((m) => state.names[m] ?? m).join(', ')}.`
        : `From ${state.names[r.source] ?? r.source}.`,
      missing.length > 0,
    );
    renderResults();
  } catch (e) {
    if (id === state.request) setStatus(e.message, true);
  }
}

// ---------- compose mode ----------
async function writeIt() {
  const instruction = $('text').value.trim();
  if (!instruction) return setStatus('Say or type what you want written first.', true);
  if (!state.targets.length) return setStatus('Choose at least one language.', true);
  setStatus('Writing...');
  $('write').disabled = true;
  try {
    const r = await api('/v1/compose', { instruction, source: state.source, targets: state.targets, style: state.style });
    showComposed(r.source, r.draft, r.out, r.errors);
  } catch (e) {
    setStatus(e.message, true);
  } finally {
    $('write').disabled = false;
  }
}

function showComposed(source, draft, out, errors) {
  setMode('type', { keepText: true });
  $('text').value = draft;
  updateCount();
  state.results = out;
  state.via = Object.fromEntries(Object.keys(out).map((k) => [k, k === source ? 'same' : 'server']));
  state.lastSource = source;
  state.drafts = {};
  state.checks = {};
  const missing = Object.keys(errors ?? {});
  setStatus(missing.length ? `Draft written. No model yet for ${missing.join(', ')}.` : 'Draft written. Edit it and the translations update.');
  renderResults();
}

// ---------- dictation ----------
function appendPhrase(sourceText, out, via, source) {
  const ta = $('text');
  const sep = ta.value && !/\s$/.test(ta.value) ? joiner(source) : '';
  ta.value += sep + sourceText;
  updateCount();
  state.segments.push({ sourceText: sep + sourceText, out: {} });
  const seg = state.segments.at(-1);
  for (const t of state.targets) {
    if (typeof out[t] !== 'string') continue;
    const add = (state.results[t] ? joiner(t) : '') + out[t];
    state.results[t] = (state.results[t] ?? '') + add;
    seg.out[t] = add;
    state.via[t] = via[t] ?? state.via[t];
  }
  state.lastSource = source;
  state.drafts = {};
  renderResults();
}

function applyCommand(name) {
  if (name === 'new_line') {
    $('text').value += '\n';
    for (const t of state.targets) if (state.results[t]) state.results[t] += '\n';
    state.segments.push({ sourceText: '\n', out: Object.fromEntries(state.targets.map((t) => [t, '\n'])) });
  } else if (name === 'full_stop') {
    $('text').value += '.';
  } else if (name === 'delete_that') {
    const seg = state.segments.pop();
    if (seg) {
      const ta = $('text');
      if (ta.value.endsWith(seg.sourceText)) ta.value = ta.value.slice(0, ta.value.length - seg.sourceText.length);
      for (const [t, add] of Object.entries(seg.out)) {
        if (state.results[t]?.endsWith(add)) state.results[t] = state.results[t].slice(0, state.results[t].length - add.length);
      }
    }
  }
  updateCount();
  renderResults();
}

function setListening(on) {
  const mic = $('mic');
  mic.setAttribute('aria-pressed', String(on));
  mic.setAttribute('aria-label', on ? 'Stop dictation' : 'Start dictation');
  $('mic-label').textContent = on ? 'Stop' : 'Speak';
}

async function toggleMic() {
  if (state.listening) {
    state.listening.stop();
    return;
  }
  if (!state.targets.length && state.mode === 'type') return setStatus('Choose at least one language.', true);
  const SR = self.SpeechRecognition || self.webkitSpeechRecognition;
  const route = dictationRoute(state.source, Boolean(SR));
  try {
    state.listening = route === 'browser' ? startBrowserDictation(SR) : await startServerDictation();
    setListening(true);
  } catch (e) {
    state.listening = null;
    setListening(false);
    setStatus(e.message, true);
  }
}

function finishListening() {
  state.listening = null;
  state.drafts = {};
  setListening(false);
  const status = $('status');
  if (!status.classList.contains('error')) setStatus('');
  renderResults();
}

// Browser recognizer: free and on the device. Each final phrase is translated and appended.
function startBrowserDictation(SR) {
  const rec = new SR();
  rec.lang = SPEECH_LOCALES[state.source];
  rec.continuous = true;
  rec.interimResults = true;
  let stopped = false;
  let lastDraft = 0;
  let queue = Promise.resolve();

  rec.onresult = (event) => {
    let interim = '';
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const res = event.results[i];
      const said = res[0].transcript.trim();
      if (!said) continue;
      if (res.isFinal) {
        queue = queue.then(() => handleFinal(said));
      } else {
        interim += (interim ? ' ' : '') + said;
      }
    }
    const now = Date.now();
    if (interim && state.mode === 'type' && now - lastDraft > 700 && state.targets[0]) {
      lastDraft = now;
      translate(interim, [state.targets[0]], state.source)
        .then((r) => {
          if (!state.listening) return;
          state.drafts = { [state.targets[0]]: r.out[state.targets[0]] };
          renderResults();
        })
        .catch(() => {});
    }
  };

  async function handleFinal(said) {
    if (state.mode === 'compose') {
      const ta = $('text');
      ta.value += (ta.value ? ' ' : '') + said;
      updateCount();
      return;
    }
    try {
      const r = await translate(said, state.targets, state.source);
      appendPhrase(said, r.out, r.via, r.source);
      setStatus('Listening...');
    } catch (e) {
      setStatus(e.message, true);
    }
  }

  rec.onerror = (e) => {
    if (e.error === 'no-speech' || e.error === 'aborted') return;
    stopped = true;
    setStatus(e.error === 'not-allowed' ? 'Microphone access was blocked. Allow it in your browser settings.' : `Dictation stopped: ${e.error}.`, true);
  };
  rec.onend = () => {
    // Browsers end recognition after a silence; keep going until the user taps Stop.
    if (!stopped) {
      try {
        rec.start();
        return;
      } catch {}
    }
    queue.then(finishListening);
  };
  rec.start();
  setStatus('Listening... speak now.');
  return {
    stop() {
      stopped = true;
      rec.stop();
      setStatus('');
    },
  };
}

// Afara server: for languages the browser cannot recognise (for example Yoruba)
// or "Detect language". Audio is cut into phrases on the device and each phrase
// is sent on its own, so this works on any host, including serverless ones.
async function postPhrase(pcm) {
  const q = new URLSearchParams({ source: state.source, sampleRate: '16000' });
  if (state.mode !== 'compose' && state.targets.length) q.set('targets', state.targets.join(','));
  const res = await fetch(`${API}/v1/transcribe?${q}`, {
    method: 'POST',
    headers: { 'content-type': 'application/octet-stream' },
    body: pcm.buffer,
  });
  let data = null;
  try {
    data = await res.json();
  } catch {}
  if (!res.ok) {
    const err = new Error(data?.error?.message ?? `The server returned ${res.status}.`);
    err.code = data?.error?.code;
    throw err;
  }
  return data;
}

async function startServerDictation() {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('This browser cannot use the microphone.');
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
  const ctx = new AudioContext();
  if (ctx.sampleRate < 16000) {
    stream.getTracks().forEach((t) => t.stop());
    await ctx.close();
    throw new Error('Your microphone sample rate is too low for dictation.');
  }
  await ctx.audioWorklet.addModule('pcm-worklet.js');
  const node = new AudioWorkletNode(ctx, 'pcm-capture');
  ctx.createMediaStreamSource(stream).connect(node);

  let queue = Promise.resolve();
  let pendingPhrases = 0;
  let stopped = false;
  let closed = false;

  const showPending = () => {
    const first = state.targets[0];
    state.drafts = pendingPhrases && first && state.mode !== 'compose' ? { [first]: '…' } : {};
    renderResults();
  };

  const cutter = new PhraseCutter({
    onPhrase: (pcm) => {
      pendingPhrases++;
      showPending();
      queue = queue.then(async () => {
        try {
          const r = await postPhrase(pcm);
          if (state.mode === 'compose') {
            if (r.text) {
              const ta = $('text');
              ta.value += (ta.value ? ' ' : '') + r.text;
              updateCount();
            }
          } else if (r.command) {
            applyCommand(r.command);
          } else if (r.text && r.out) {
            const lang = r.lang ?? state.lastSource ?? 'en';
            appendPhrase(r.text, r.out, Object.fromEntries(Object.keys(r.out).map((k) => [k, k === lang ? 'same' : 'server'])), lang);
            const missing = Object.keys(r.errors ?? {});
            if (missing.length) setStatus(`No model yet for ${missing.map((m) => state.names[m] ?? m).join(', ')}.`, true);
          }
        } catch (e) {
          setStatus(e.message, true);
          if (e.code === 'voice_limit' || e.code === 'no_speech') controller.stop();
        } finally {
          pendingPhrases--;
          showPending();
        }
      });
    },
  });

  let pending = [];
  let pendingLen = 0;
  node.port.onmessage = (e) => {
    if (stopped) return;
    pending.push(e.data);
    pendingLen += e.data.length;
    if (pendingLen >= ctx.sampleRate / 10) { // about 100 ms
      const joined = new Float32Array(pendingLen);
      let o = 0;
      for (const p of pending) {
        joined.set(p, o);
        o += p.length;
      }
      pending = [];
      pendingLen = 0;
      cutter.push(toPcm16(joined, ctx.sampleRate));
    }
  };

  function release() {
    if (closed) return;
    closed = true;
    node.port.onmessage = null;
    stream.getTracks().forEach((t) => t.stop());
    ctx.close().catch(() => {});
  }

  const controller = {
    stop() {
      if (stopped) return;
      stopped = true;
      cutter.flush();
      release();
      setStatus(pendingPhrases ? 'Finishing...' : '');
      queue.then(finishListening);
    },
  };
  setStatus('Listening... speak now. Each phrase is translated when you pause.');
  return controller;
}

// ---------- modes ----------
function setMode(mode, { keepText = false } = {}) {
  state.mode = mode;
  $('mode-type').classList.toggle('on', mode === 'type');
  $('mode-type').setAttribute('aria-pressed', String(mode === 'type'));
  $('mode-compose').classList.toggle('on', mode === 'compose');
  $('mode-compose').setAttribute('aria-pressed', String(mode === 'compose'));
  $('write').hidden = mode !== 'compose';
  $('text').placeholder = mode === 'compose'
    ? 'Say or type what you want written, e.g. "Write an email about the world I want to help create"'
    : 'Type or tap the mic and speak, in any language';
  if (!keepText && mode === 'type') scheduleTranslate(0);
}

function setStyle(style) {
  state.style = style;
  store.set('style', style);
  $('style-natural').classList.toggle('on', style === 'natural');
  $('style-natural').setAttribute('aria-pressed', String(style === 'natural'));
  $('style-literal').classList.toggle('on', style === 'literal');
  $('style-literal').setAttribute('aria-pressed', String(style === 'literal'));
  scheduleTranslate(0);
}

function updateCount() {
  $('count').textContent = `${$('text').value.length} / 5000`;
}

// ---------- start ----------
async function init() {
  state.targets = store.get('targets', state.targets);
  state.source = store.get('source', 'auto');
  try {
    const [health, langs] = await Promise.all([api('/health'), api('/v1/languages')]);
    $('demo-banner').hidden = !health.demo;
    state.languages = langs.languages;
  } catch {
    setStatus('Could not reach the Afara server. On-device translation may still work in Chrome on desktop.', true);
  }
  state.names = Object.fromEntries(state.languages.map((l) => [l.code, l.name]));
  state.natives = Object.fromEntries(state.languages.map((l) => [l.code, l.native ?? l.name]));
  state.targets = state.targets.filter((t) => state.names[t]).slice(0, MAX_TARGETS);
  if (state.source !== 'auto' && !state.names[state.source]) state.source = 'auto';
  setStyle(store.get('style', 'natural'));
  fetch(`${API}/v1/warm`).catch(() => {}); // wake the model server while the user starts typing

  renderSource();
  renderTargets();
  renderResults();

  $('source').addEventListener('change', (e) => {
    state.source = e.target.value;
    store.set('source', state.source);
    updateToneKeys();
    scheduleTranslate(0);
  });
  $('text').addEventListener('input', () => {
    updateCount();
    state.segments = [];
    scheduleTranslate(typingDelay($('text').value));
  });
  $('mic').addEventListener('click', toggleMic);
  $('write').addEventListener('click', writeIt);
  $('clear').addEventListener('click', () => {
    $('text').value = '';
    state.results = {};
    state.drafts = {};
    state.checks = {};
    state.segments = [];
    updateCount();
    setStatus('');
    renderResults();
  });
  $('copy-all').addEventListener('click', () => copyText(copyAllText(
    Object.fromEntries(state.targets.map((t) => [t, state.results[t]])), state.names), 'All translations copied.'));
  $('mode-type').addEventListener('click', () => setMode('type'));
  $('mode-compose').addEventListener('click', () => setMode('compose'));
  $('style-natural').addEventListener('click', () => setStyle('natural'));
  $('style-literal').addEventListener('click', () => setStyle('literal'));
  $('yo-keys').addEventListener('click', (e) => {
    if (e.target.tagName !== 'BUTTON') return;
    const ta = $('text');
    const { selectionStart: s, selectionEnd: en } = ta;
    ta.setRangeText(e.target.textContent, s, en, 'end');
    ta.focus();
    ta.dispatchEvent(new Event('input'));
  });
}

init();
