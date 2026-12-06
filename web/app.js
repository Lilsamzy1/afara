import { PhraseCutter, SPEECH_LOCALES, dictationRoute, toPcm16, typingDelay } from './lib.js';
import { parseUtterance } from './commands.js';
import { injectSpeedInsights } from '@vercel/speed-insights';
import { injectAnalytics } from '@vercel/analytics';

const $ = (id) => document.getElementById(id);
const API = '';
const IS_IOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const IOS_HOME_SCREEN = IS_IOS && (navigator.standalone === true || matchMedia('(display-mode: standalone)').matches);
const NO_SPACE = new Set(['ja', 'zh', 'th']);
const SESSION_IDLE_MS = 15000; // hands-free: go back to waiting after this much quiet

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
  source: 'auto', // language you speak or type, or 'auto'
  target: 'ja', // language to send it in
  detected: null, // detected source when source is 'auto'
  result: null, // { text, via, source }
  check: null,
  request: 0,
  segments: [], // dictated pieces, for "delete that"
  listener: null, // active microphone controller
  handsFree: false,
  awake: false, // hands-free: "Hey Afara" heard, taking dictation
  idleTimer: null,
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

// ---------- on-device translation (Chrome desktop built-in AI), with time limits ----------
const translators = new Map();
let detectorPromise = null;

function withTimeout(promise, ms) {
  return Promise.race([promise, new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), ms))]);
}

function localTranslator(source, target) {
  if (!('Translator' in self)) return Promise.resolve(null);
  const key = `${source}>${target}`;
  if (!translators.has(key)) {
    translators.set(key, (async () => {
      try {
        const availability = await withTimeout(self.Translator.availability({ sourceLanguage: source, targetLanguage: target }), 2000);
        if (availability !== 'available') {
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
    })());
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

async function translateText(text, source, target) {
  // With "any language", one server call both detects and translates (no separate detect round trip).
  const src = source === 'auto' ? (await detectLocal(text)) ?? 'auto' : source;
  if (src === target) return { text, via: 'same', source: src };
  const tr = src === 'auto' ? null : await localTranslator(src, target);
  if (tr) {
    try {
      return { text: await withTimeout(tr.translate(text), 5000), via: 'device', source: src };
    } catch {}
  }
  const r = await api('/v1/translate', { text, source: src, targets: [target] });
  if (r.source === target) return { text, via: 'same', source: r.source };
  if (typeof r.out[target] !== 'string') {
    const err = new Error(`There is no model for ${state.names[target] ?? target} yet.`);
    err.code = 'no_provider';
    throw err;
  }
  return { text: r.out[target], via: 'server', source: r.source };
}

// ---------- UI ----------
function setStatus(message, isError = false) {
  const el = $('status');
  el.textContent = message || '';
  el.classList.toggle('error', Boolean(isError));
}

function renderPickers() {
  for (const [id, withAuto] of [['source', true], ['target', false]]) {
    const sel = $(id);
    sel.replaceChildren();
    if (withAuto) sel.append(new Option('Detect it for me', 'auto'));
    const launch = state.languages.filter((l) => l.launch);
    const rest = state.languages.filter((l) => !l.launch).sort((a, b) => a.name.localeCompare(b.name));
    for (const group of [launch, rest]) {
      const og = document.createElement('optgroup');
      og.label = group === launch ? 'Most used' : 'All languages';
      for (const l of group) og.append(new Option(l.native && l.native !== l.name ? `${l.name} (${l.native})` : l.name, l.code));
      sel.append(og);
    }
  }
  $('source').value = state.source;
  $('target').value = state.target;
  $('yo-keys').hidden = state.source !== 'yo';
}

function renderResult() {
  const r = state.result;
  const box = $('result');
  box.classList.toggle('is-empty', !r);
  $('result-lang').textContent = state.names[state.target] ?? state.target;
  $('result-lang').lang = state.target;
  $('result-text').lang = state.target;
  if (!r) {
    $('result-text').classList.remove('is-pending');
    $('result-text').textContent = 'Your message will appear here in ' + (state.names[state.target] ?? state.target) + '.';
    $('result-source').textContent = '';
    $('result-via').textContent = '';
  } else {
    $('result-text').classList.remove('is-pending');
    $('result-text').textContent = r.text;
    const from = state.names[r.source] ?? r.source;
    $('result-source').textContent = r.via === 'same' ? '' : `${from}: ${$('text').value.trim()}`;
    $('result-via').textContent = r.via === 'device' ? 'Translated on this device' : r.via === 'server' ? 'Translated by Afara' : '';
  }
  $('result-check').hidden = !state.check;
  $('result-check').textContent = state.check ? `Back in ${state.names[r?.source] ?? ''}: ${state.check}` : '';
  for (const id of ['send', 'copy']) $(id).disabled = !r;
  $('check').disabled = !r || r.via === 'same';
}

function setRoute({ source, target }, announce = true) {
  let changed = false;
  if (source && source !== state.source) {
    state.source = source;
    store.set('source', source);
    changed = true;
  }
  if (target && target !== state.target) {
    state.target = target;
    store.set('target', target);
    changed = true;
    // The old translation is in the wrong language now; show nothing until the new one arrives.
    state.result = null;
    state.check = null;
  }
  $('source').value = state.source;
  $('target').value = state.target;
  $('yo-keys').hidden = state.source !== 'yo';
  renderResult();
  if (changed && announce) {
    const from = state.source === 'auto' ? 'any language' : state.names[state.source];
    setStatus(`Now: ${from} to ${state.names[state.target]}.`);
  }
  return changed;
}

// ---------- translating what is in the box ----------
let timer = null;

function scheduleTranslate(delay) {
  clearTimeout(timer);
  timer = setTimeout(translateBox, delay);
}

async function translateBox() {
  const text = $('text').value.trim();
  const id = ++state.request;
  state.check = null;
  if (!text) {
    state.result = null;
    renderResult();
    return;
  }
  showDraft(text);
  // The model server sleeps when nobody is using it; say so if the first message is slow.
  const slow = setTimeout(() => {
    if (id === state.request) setStatus('Waking Afara up. The first message can take about half a minute, then it’s quick.');
  }, 3000);
  try {
    const r = await translateText(text, state.source, state.target);
    lastTranslated = Date.now();
    if (id !== state.request) return; // a newer request has started
    state.result = r;
    if (state.source === 'auto') state.detected = r.source;
    renderResult();
    if (!state.listener) setStatus('');
  } catch (e) {
    if (id === state.request) setStatus(e.message, true);
  } finally {
    clearTimeout(slow);
    if (id === state.request) $('result').classList.remove('is-working');
  }
}

// Shows what is being translated straight away, before the translation comes back.
function showDraft(text) {
  $('result').classList.add('is-working');
  $('result').classList.remove('is-empty');
  if (!state.result) {
    $('result-text').textContent = 'Translating';
    $('result-text').classList.add('is-pending');
  }
  const from = state.source === 'auto' ? state.names[state.detected] : state.names[state.source];
  $('result-source').textContent = `${from ? from + ': ' : ''}${text}`;
}

// Keeps the model server awake while someone is using Afara (it sleeps after a few idle minutes).
let lastWarm = 0;
let lastTranslated = 0;
function warm() {
  if (Date.now() - lastWarm < 60000) return;
  lastWarm = Date.now();
  fetch(`${API}/v1/warm`).catch(() => {});
}

function updateCount() {
  $('count').textContent = `${$('text').value.length} / 5000`;
}

function joinerFor(code) {
  return NO_SPACE.has(code) ? '' : ' ';
}

function appendText(piece, lang) {
  const ta = $('text');
  const sep = ta.value && !/\s$/.test(ta.value) ? joinerFor(lang ?? state.source) : '';
  ta.value += sep + piece;
  state.segments.push(sep + piece);
  updateCount();
  scheduleTranslate(0);
}

// ---------- sending ----------
async function sendMessage() {
  const text = state.result?.text;
  if (!text) {
    setStatus('Nothing to send yet. Say or type your message first.', true);
    return;
  }
  if (navigator.share) {
    try {
      await navigator.share({ text });
      setStatus('Sent to the app you chose.');
      return;
    } catch (e) {
      if (e?.name === 'AbortError') {
        setStatus('Not sent.');
        return;
      }
    }
  }
  await copyText(text);
  setStatus('Copied. Paste it into your chat or email to send it.');
}

async function copyText(text) {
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
}

async function runCheck() {
  const r = state.result;
  if (!r || r.via === 'same') return;
  setStatus('Checking...');
  try {
    let back = null;
    const tr = await localTranslator(state.target, r.source);
    if (tr) back = await withTimeout(tr.translate(r.text), 5000).catch(() => null);
    back ??= (await api('/v1/backtranslate', { text: r.text, source: state.target, target: r.source })).text;
    state.check = back;
    renderResult();
    setStatus('');
  } catch (e) {
    setStatus(e.message, true);
  }
}

// ---------- what was heard: commands and message ----------
// Commands are built in for these languages; anything else said right after "Afara" is
// translated to English and parsed again, so commands work in every language Afara knows.
const BUILT_IN_COMMANDS = new Set(['en', 'fr', 'es', 'yo', 'ja']);
const COMMAND_STEPS = new Set(['source', 'target', 'send', 'newline', 'delete', 'stop', 'cancel']);
let heardQueue = Promise.resolve();

function handleHeard(said, lang) {
  if (!said) return;
  // One phrase at a time, so a command that needs translating cannot overtake the next phrase.
  heardQueue = heardQueue.then(() => readHeard(said, lang)).catch(() => {});
}

async function readHeard(said, lang) {
  let steps = parseUtterance(said);
  const k = steps.findIndex((s) => s.type === 'wake');
  const after = steps[k + 1];
  const spoken = lang && lang !== 'auto' ? lang : null;
  if (k >= 0 && after?.type === 'text' && !BUILT_IN_COMMANDS.has(spoken) && after.text.split(/\s+/).length <= 8) {
    try {
      const r = await api('/v1/translate', { text: after.text, source: spoken ?? 'auto', targets: ['en'] });
      if (!BUILT_IN_COMMANDS.has(r.source)) {
        const english = parseUtterance(`Afara, ${r.out.en ?? ''}`).filter((s) => s.type !== 'wake');
        if (english.length && english.every((s) => COMMAND_STEPS.has(s.type))) {
          steps = [...steps.slice(0, k + 1), ...english, ...steps.slice(k + 2)];
        }
      }
    } catch {
      // Could not check: treat the words as part of the message, as before.
    }
  }
  applyHeard(steps, lang);
}

function applyHeard(steps, lang) {
  const woke = steps.some((s) => s.type === 'wake');

  // Hands-free and not yet woken: ignore everything until "Hey Afara".
  if (state.handsFree && !state.awake && !woke) return;
  let routeChanged = false;

  for (const step of steps) {
    switch (step.type) {
      case 'wake':
        if (state.handsFree && !state.awake) {
          state.awake = true;
          updateListenState();
        }
        break;
      case 'text':
        appendText(step.text, lang);
        break;
      case 'source':
        routeChanged = setRoute({ source: step.lang }) || routeChanged;
        break;
      case 'target':
        setRoute({ target: step.lang });
        scheduleTranslate(0);
        break;
      case 'newline':
        $('text').value += '\n';
        state.segments.push('\n');
        updateCount();
        break;
      case 'delete': {
        const last = state.segments.pop();
        const ta = $('text');
        if (last && ta.value.endsWith(last)) ta.value = ta.value.slice(0, ta.value.length - last.length);
        updateCount();
        scheduleTranslate(0);
        break;
      }
      case 'cancel':
        clearAll();
        setStatus('Cleared.');
        break;
      case 'send':
        // Wait for the last words to be translated, then send.
        translateBox().then(sendMessage);
        if (state.handsFree) sleep();
        break;
      case 'stop':
        if (state.handsFree) sleep();
        else stopListening();
        break;
    }
  }
  if (state.handsFree && state.awake) bumpIdle();
  // A new source language may need a different recognizer: restart the microphone.
  if (routeChanged && state.listener) restartListening();
}

// ---------- listening ----------
function updateListenState() {
  const mic = $('mic');
  const on = Boolean(state.listener);
  mic.setAttribute('aria-pressed', String(on));
  mic.classList.toggle('waiting', on && state.handsFree && !state.awake);
  mic.setAttribute('aria-label', on ? 'Stop listening' : 'Start dictation');
  $('mic-label').textContent = !on ? 'Speak' : state.handsFree && !state.awake ? 'Waiting for “Hey Afara”' : 'Listening… tap to stop';
}

function bumpIdle() {
  clearTimeout(state.idleTimer);
  state.idleTimer = setTimeout(sleep, SESSION_IDLE_MS);
}

// Hands-free needs the screen on: phones cut off a page's microphone when the screen sleeps.
let wakeLock = null;
async function keepScreenOn(on) {
  try {
    if (on && !wakeLock && 'wakeLock' in navigator) {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    } else if (!on && wakeLock) {
      await wakeLock.release();
      wakeLock = null;
    }
  } catch {
    wakeLock = null; // not allowed right now (for example battery saver); listening still works while the screen is on
  }
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && state.handsFree && state.listener) keepScreenOn(true);
});

// Hands-free: finish this message and go back to waiting for "Hey Afara".
function sleep() {
  clearTimeout(state.idleTimer);
  state.awake = false;
  updateListenState();
}

async function startListening() {
  if (state.listener) return;
  // On iPhone, Safari's own speech recognizer is unreliable (and missing in home-screen apps): use Afara's server.
  const SR = IS_IOS ? null : self.SpeechRecognition || self.webkitSpeechRecognition;
  const route = dictationRoute(state.source, Boolean(SR));
  try {
    state.listener = route === 'browser' ? startBrowserRecognizer(SR) : await startServerRecognizer();
    updateListenState();
    if (state.handsFree) keepScreenOn(true);
    setStatus(state.handsFree && !state.awake ? 'Say “Hey Afara” to start a message.' : 'Listening. Speak normally; pause between sentences.');
  } catch (e) {
    state.listener = null;
    updateListenState();
    setStatus(e.message, true);
  }
}

function stopListening() {
  const l = state.listener;
  state.listener = null;
  state.awake = false;
  clearTimeout(state.idleTimer);
  l?.stop();
  updateListenState();
  $('heard').textContent = '';
  keepScreenOn(false);
}

async function restartListening() {
  const l = state.listener;
  state.listener = null;
  l?.stop();
  await startListening();
}

// The browser's own recognizer: free and fast, for languages it supports.
function startBrowserRecognizer(SR) {
  const rec = new SR();
  rec.lang = SPEECH_LOCALES[state.source];
  rec.continuous = true;
  rec.interimResults = true;
  let stopped = false;

  rec.onresult = (event) => {
    let interim = '';
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const res = event.results[i];
      const said = res[0].transcript.trim();
      if (!said) continue;
      if (res.isFinal) handleHeard(said, state.source);
      else interim += (interim ? ' ' : '') + said;
    }
    $('heard').textContent = interim && (!state.handsFree || state.awake) ? interim : '';
  };
  rec.onerror = (e) => {
    if (e.error === 'no-speech' || e.error === 'aborted') return;
    stopped = true;
    setStatus(e.error === 'not-allowed' ? 'Microphone access is blocked. Allow it in your browser settings.' : `Listening stopped: ${e.error}.`, true);
    if (state.listener === controller) stopListening();
  };
  rec.onend = () => {
    // Browsers stop after a silence; keep listening until told to stop.
    if (!stopped && state.listener === controller) {
      try {
        rec.start();
      } catch {}
    }
  };
  const controller = {
    stop() {
      stopped = true;
      try {
        rec.stop();
      } catch {}
    },
  };
  rec.start();
  return controller;
}

// The Afara server: for languages the browser cannot recognise (for example Yoruba)
// and for "Detect it for me". Speech is cut into phrases at pauses; each phrase is sent on its own.
async function postPhrase(pcm) {
  const q = new URLSearchParams({ source: state.source, sampleRate: '16000' });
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

async function startServerRecognizer() {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('This browser cannot use the microphone.');
  // Safari: make the audio context while still inside the tap, or it starts paused.
  const ctx = new AudioContext();
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
  } catch (e) {
    ctx.close().catch(() => {});
    throw e.name === 'NotAllowedError' ? new Error('Allow the microphone to talk to Afara (Settings › Safari › Microphone on iPhone).') : e;
  }
  if (ctx.state !== 'running') await ctx.resume().catch(() => {});
  if (ctx.sampleRate < 16000) {
    stream.getTracks().forEach((t) => t.stop());
    await ctx.close();
    throw new Error('Your microphone sample rate is too low for dictation.');
  }
  await ctx.audioWorklet.addModule('pcm-worklet.js');
  const node = new AudioWorkletNode(ctx, 'pcm-capture');
  ctx.createMediaStreamSource(stream).connect(node);
  // Safari only runs audio nodes that lead to the speakers: connect through a silent gain.
  const mute = ctx.createGain();
  mute.gain.value = 0;
  node.connect(mute).connect(ctx.destination);

  let queue = Promise.resolve();
  let stopped = false;
  const controller = {
    stop() {
      if (stopped) return;
      stopped = true;
      cutter.flush();
      node.port.onmessage = null;
      stream.getTracks().forEach((t) => t.stop());
      ctx.close().catch(() => {});
    },
  };

  const cutter = new PhraseCutter({
    onStart: () => {
      if (!state.handsFree || state.awake) $('heard').innerHTML = '<span class="is-pending">Listening</span>';
    },
    onPhrase: (pcm) => {
      if (!state.handsFree || state.awake) $('heard').innerHTML = '<span class="is-pending">Writing it down</span>';
      queue = queue.then(async () => {
        try {
          const r = await postPhrase(pcm);
          if (r.lang && state.source === 'auto') state.detected = r.lang;
          handleHeard(r.text, r.lang);
        } catch (e) {
          // A phrase that could not be heard (noise, a cough) is skipped quietly; keep listening.
          if (e.code !== 'speech_failed') setStatus(e.message, true);
          if ((e.code === 'voice_limit' || e.code === 'no_speech') && state.listener === controller) stopListening();
        } finally {
          $('heard').textContent = '';
        }
      });
    },
  });

  let pending = [];
  let pendingLen = 0;
  let gotAudio = false;
  // If nothing that sounds like speech arrives, say so instead of sitting there silently.
  const quietCheck = setTimeout(() => {
    if (state.listener !== controller || cutter.heardSpeech) return;
    setStatus(gotAudio
      ? 'Afara can’t hear you yet. Check the microphone isn’t muted, then speak a little closer.'
      : 'No sound is reaching Afara. Close other apps using the microphone, then tap Speak again.', true);
  }, 8000);
  const stopQuiet = controller.stop;
  controller.stop = () => { clearTimeout(quietCheck); stopQuiet(); };
  node.port.onmessage = (e) => {
    gotAudio = true;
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
  return controller;
}

function clearAll() {
  $('text').value = '';
  state.result = null;
  state.check = null;
  state.segments = [];
  updateCount();
  renderResult();
}

// ---------- start ----------
async function init() {
  // Initialize Vercel Speed Insights and Web Analytics
  injectSpeedInsights();
  injectAnalytics();
  
  state.source = store.get('source', 'auto');
  state.target = store.get('target', 'ja');
  try {
    const [health, langs] = await Promise.all([api('/health'), api('/v1/languages')]);
    $('demo-banner').hidden = !health.demo;
    state.languages = langs.languages;
  } catch {
    setStatus('Could not reach the Afara server. On-device translation may still work in Chrome on desktop.', true);
  }
  state.names = Object.fromEntries(state.languages.map((l) => [l.code, l.name]));
  state.natives = Object.fromEntries(state.languages.map((l) => [l.code, l.native ?? l.name]));
  if (state.source !== 'auto' && !state.names[state.source]) state.source = 'auto';
  if (!state.names[state.target]) state.target = 'en';
  warm(); // wake the model server while the user gets started
  // Stay warm while the page is open and in use; let it sleep once Afara has sat idle for 10 minutes.
  setInterval(() => {
    if (document.visibilityState === 'visible' && Date.now() - Math.max(lastTranslated, lastWarm - 240000) < 600000) {
      lastWarm = 0;
      warm();
    }
  }, 240000);
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && warm());
  $('text').addEventListener('focus', warm);

  renderPickers();
  renderResult();

  $('source').addEventListener('change', (e) => {
    setRoute({ source: e.target.value });
    scheduleTranslate(0);
    if (state.listener) restartListening();
  });
  $('target').addEventListener('change', (e) => {
    setRoute({ target: e.target.value });
    scheduleTranslate(0);
  });
  $('swap').addEventListener('click', () => {
    const from = state.source === 'auto' ? state.detected : state.source;
    if (!from) return setStatus('Pick the language you speak first, then swap.', true);
    const text = state.result?.text;
    setRoute({ source: state.target, target: from });
    if (text) {
      $('text').value = text;
      updateCount();
    }
    scheduleTranslate(0);
    if (state.listener) restartListening();
  });
  $('text').addEventListener('input', () => {
    updateCount();
    state.segments = [];
    scheduleTranslate(typingDelay($('text').value));
  });
  $('mic').addEventListener('click', () => {
    warm();
    return state.listener ? stopListening() : startListening();
  });
  $('handsfree').checked = store.get('handsFree', false);
  state.handsFree = $('handsfree').checked;
  $('handsfree').addEventListener('change', (e) => {
    state.handsFree = e.target.checked;
    store.set('handsFree', state.handsFree);
    state.awake = false;
    if (state.handsFree && !state.listener) startListening();
    else updateListenState();
    keepScreenOn(state.handsFree && Boolean(state.listener));
    if (state.handsFree) setStatus('Hands-free is on while this page is open; the screen stays on. Say “Hey Afara” to start a message.');
  });
  $('clear').addEventListener('click', () => {
    clearAll();
    setStatus('');
  });
  $('send').addEventListener('click', sendMessage);
  $('copy').addEventListener('click', async () => {
    await copyText(state.result.text);
    setStatus('Copied.');
  });
  $('check').addEventListener('click', runCheck);
  $('yo-keys').addEventListener('click', (e) => {
    if (e.target.tagName !== 'BUTTON') return;
    const ta = $('text');
    ta.setRangeText(e.target.textContent, ta.selectionStart, ta.selectionEnd, 'end');
    ta.focus();
    ta.dispatchEvent(new Event('input'));
  });
  if (state.handsFree) setStatus('Hands-free is on. Tap Speak once to allow the microphone, then say “Hey Afara”.');
}

init();

// ---------- iPhone: offer "Add to Home Screen" once ----------
function offerHomeScreen() {
  let dismissed = false;
  try { dismissed = localStorage.getItem('afara-a2hs') === 'no'; } catch {}
  if (!IS_IOS || IOS_HOME_SCREEN || dismissed) return;
  const bar = document.createElement('div');
  bar.className = 'a2hs';
  bar.setAttribute('role', 'note');
  bar.innerHTML = '<p>Use Afara like an app: tap <strong>Share</strong>, then <strong>Add to Home Screen</strong>.</p><button type="button" aria-label="Close">Close</button>';
  bar.querySelector('button').addEventListener('click', () => {
    bar.remove();
    try { localStorage.setItem('afara-a2hs', 'no'); } catch {}
  });
  document.body.append(bar);
}
offerHomeScreen();

if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
