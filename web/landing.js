import { PhraseCutter, toPcm16 } from './lib.js';
import { injectAnalytics } from './analytics.js';

// Home page: the language chips in the headline, the bridge demo, the word reveal and the copy buttons.

// Six pairs, twelve languages: no language appears twice.
const EXAMPLES = [
  { from: 'Yoruba', fromNative: 'Yorùbá', fromCode: 'yo', to: 'French', toNative: 'Français', toCode: 'fr',
    said: 'Ẹ káàárọ̀, ṣé dáadáa ni?', heard: 'Bonjour, vous allez bien ?' },
  { from: 'Spanish', fromNative: 'Español', fromCode: 'es', to: 'Japanese', toNative: '日本語', toCode: 'ja',
    said: '¿Nos vemos mañana a las seis?', heard: '明日の6時に会いましょうか？' },
  { from: 'English', fromNative: 'English', fromCode: 'en', to: 'Swahili', toNative: 'Kiswahili', toCode: 'sw',
    said: 'Thank you for coming.', heard: 'Asante kwa kuja.' },
  { from: 'Portuguese', fromNative: 'Português', fromCode: 'pt', to: 'German', toNative: 'Deutsch', toCode: 'de',
    said: 'Você já comeu?', heard: 'Hast du schon gegessen?' },
  { from: 'Hausa', fromNative: 'Hausa', fromCode: 'ha', to: 'Korean', toNative: '한국어', toCode: 'ko',
    said: 'Sannu da zuwa.', heard: '환영합니다.' },
  { from: 'Italian', fromNative: 'Italiano', fromCode: 'it', to: 'Turkish', toNative: 'Türkçe', toCode: 'tr',
    said: 'Ci vediamo domani.', heard: 'Yarın görüşürüz.' },
];

const $ = (id) => document.getElementById(id);
const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
const span = document.querySelector('.span');
const pairs = document.querySelector('.pairs');

const buttons = EXAMPLES.map((ex, i) => {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = `${ex.from} to ${ex.to}`;
  b.setAttribute('aria-pressed', String(i === 0));
  pairs.append(b);
  return b;
});

// Size a chip to its text so the headline reflows smoothly.
function fitChip(chip, text) {
  const probe = text.cloneNode(true);
  probe.style.cssText = 'position:absolute;visibility:hidden;transition:none;transform:none';
  chip.append(probe);
  const pad = parseFloat(getComputedStyle(chip).paddingLeft) * 2;
  chip.style.width = `${probe.getBoundingClientRect().width + pad}px`;
  probe.remove();
}

function setChip(id, value, lang, animate) {
  const text = $(id);
  const chip = text.parentElement;
  if (!animate) {
    text.textContent = value;
    text.lang = lang;
    fitChip(chip, text);
    return;
  }
  text.classList.add('is-out');
  setTimeout(() => {
    text.textContent = value;
    text.lang = lang;
    fitChip(chip, text);
    text.classList.replace('is-out', 'is-in');
    void text.offsetWidth;
    text.classList.remove('is-in');
  }, 280);
}

let index = 0;
function show(i, animate = !still) {
  index = i;
  const ex = EXAMPLES[i];
  buttons.forEach((b, n) => b.setAttribute('aria-pressed', String(n === i)));
  setChip('chip-from', ex.fromNative, ex.fromCode, animate);
  setChip('chip-to', ex.toNative, ex.toCode, animate);
  $('demo-command').textContent =
    ex.from === 'English' ? `“Hey Afara, send it in ${ex.to}.”` : `“Hey Afara, I’m speaking ${ex.from}. Send it in ${ex.to}.”`;
  $('demo-from-lang').textContent = `You say, in ${ex.from}`;
  $('demo-to-lang').textContent = `They read, in ${ex.to}`;
  $('demo-said').textContent = ex.said;
  $('demo-said').lang = ex.fromCode;
  $('demo-heard').textContent = ex.heard;
  $('demo-heard').lang = ex.toCode;
  if (!animate) return;
  span.classList.remove('is-crossed');
  span.classList.add('is-crossing');
  void span.offsetWidth;
  span.classList.replace('is-crossing', 'is-crossed');
}

let timer = null;
let paused = false;
function schedule() {
  clearTimeout(timer);
  if (still || paused) return;
  timer = setTimeout(() => {
    if (!document.hidden) show((index + 1) % EXAMPLES.length);
    schedule();
  }, 4800);
}
buttons.forEach((b, n) =>
  b.addEventListener('click', () => {
    paused = true; // once someone picks an example, stop changing it under them
    clearTimeout(timer);
    show(n);
  }),
);
const demo = document.querySelector('.demo');
demo.addEventListener('mouseenter', () => clearTimeout(timer));
demo.addEventListener('mouseleave', schedule);
demo.addEventListener('focusin', () => clearTimeout(timer));

document.fonts.ready.then(() => {
  show(0, false);
  schedule();
});
addEventListener('resize', () => {
  fitChip($('chip-from').parentElement, $('chip-from'));
  fitChip($('chip-to').parentElement, $('chip-to'));
});

// The "hello" paragraph darkens word by word as it scrolls into view.
const reveal = document.querySelector('.reveal');
if (reveal) {
  const words = reveal.textContent.trim().split(/\s+/);
  reveal.innerHTML = words.map((w) => `<span class="w">${w}</span>`).join(' ');
  const spans = [...reveal.querySelectorAll('.w')];
  if (still) {
    spans.forEach((s) => s.classList.add('on'));
  } else {
    const update = () => {
      const r = reveal.getBoundingClientRect();
      const vh = innerHeight;
      const progress = Math.min(1, Math.max(0, (vh * 0.85 - r.top) / (r.height + vh * 0.35)));
      const n = Math.round(progress * spans.length);
      spans.forEach((s, i) => s.classList.toggle('on', i < n));
    };
    addEventListener('scroll', update, { passive: true });
    update();
  }
}

// Copy buttons for the connector address and the curl example.
for (const btn of document.querySelectorAll('.copy')) {
  btn.addEventListener('click', async () => {
    const el = $(btn.dataset.copy);
    try {
      await navigator.clipboard.writeText(el.textContent);
      btn.textContent = 'Copied';
    } catch {
      const range = document.createRange();
      range.selectNodeContents(el);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
      btn.textContent = 'Selected';
    }
    setTimeout(() => { btn.textContent = 'Copy'; }, 1800);
  });
}

// ---------- try it: translates as you type, from the live server ----------
const LAUNCH = ['ja', 'fr', 'es', 'yo', 'en'];
const tryText = $('try-text');
if (tryText) {
  const select = $('try-to');
  let names = { en: 'English', fr: 'French', ja: 'Japanese', es: 'Spanish', yo: 'Yoruba' };
  const fill = (langs) => {
    const keep = select.value || 'ja';
    const first = LAUNCH.map((c) => langs.find((l) => l.code === c)).filter(Boolean);
    const rest = langs.filter((l) => !LAUNCH.includes(l.code)).sort((a, b) => a.name.localeCompare(b.name));
    select.innerHTML = '';
    for (const l of [...first, ...rest]) {
      const o = document.createElement('option');
      o.value = l.code;
      o.textContent = l.native && l.native !== l.name ? `${l.name} (${l.native})` : l.name;
      select.append(o);
    }
    select.value = keep;
  };
  fill(Object.entries(names).map(([code, name]) => ({ code, name })));
  fetch('/v1/languages')
    .then((r) => r.json())
    .then((d) => {
      names = Object.fromEntries(d.languages.map((l) => [l.code, l.name]));
      fill(d.languages);
    })
    .catch(() => {});

  const status = (msg, error = false) => {
    $('try-status').textContent = msg;
    $('try-status').classList.toggle('is-error', error);
  };
  const result = $('try-result');

  // Wake the models when someone starts, so the first translation is quicker.
  let warmed = false;
  tryText.addEventListener('focus', () => {
    if (!warmed) fetch('/v1/warm').catch(() => {});
    warmed = true;
  });

  let timer = null;
  let asked = 0; // only the newest request may write the result
  async function translateNow() {
    const text = tryText.value.trim();
    const to = select.value;
    const id = ++asked;
    if (!text) {
      result.textContent = '';
      $('try-detected').textContent = '';
      $('try-copy').hidden = true;
      status('');
      return;
    }
    status('Translating…');
    const slow = setTimeout(() => id === asked && status('Waking Afara up, this first one can take up to a minute.'), 4000);
    try {
      const res = await fetch('/v1/translate', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text, source: 'auto', targets: [to] }),
      });
      const data = await res.json().catch(() => null);
      if (id !== asked) return;
      if (!res.ok) throw new Error(data?.error?.message ?? 'Afara could not translate that. Try again in a moment.');
      const out = data.out?.[to];
      if (typeof out !== 'string') throw new Error(`There is no model for ${names[to] ?? to} yet.`);
      result.textContent = out;
      result.lang = to;
      $('try-detected').textContent = data.source === to ? 'That is already in this language.' : `From ${names[data.source] ?? data.source}`;
      $('try-copy').hidden = false;
      status('');
    } catch (err) {
      if (id === asked) status(err.message, true);
    } finally {
      clearTimeout(slow);
    }
  }
  tryText.addEventListener('input', () => {
    stopDemo();
    clearTimeout(timer);
    timer = setTimeout(translateNow, 650); // wait for a short pause in typing
  });
  select.addEventListener('change', () => {
    stopDemo();
    clearTimeout(timer);
    translateNow();
  });

  // ----- the box types its own examples until someone uses it -----
  // These are written-out examples, so visitors who only watch do not wake the models.
  const DEMO = [
    { from: 'yo', to: 'ja', text: 'Ṣé o ti jẹun?', out: 'もうご飯を食べましたか？' },
    { from: 'fr', to: 'es', text: 'On se voit demain à six heures ?', out: '¿Nos vemos mañana a las seis?' },
    { from: 'en', to: 'sw', text: 'Thank you for coming.', out: 'Asante kwa kuja.' },
    { from: 'de', to: 'pt', text: 'Wo ist der Bahnhof?', out: 'Onde fica a estação de trem?' },
    { from: 'it', to: 'ko', text: 'Grazie mille!', out: '정말 감사합니다!' },
  ];
  const card = $('try');
  let demoOn = true;
  let demoTimer = null;
  const wait = (ms) => new Promise((r) => { demoTimer = setTimeout(r, ms); });
  function stopDemo() {
    if (!demoOn) return;
    demoOn = false;
    clearTimeout(demoTimer);
    card.classList.remove('is-demo');
  }
  function showDemoResult(ex) {
    result.textContent = ex.out;
    result.lang = ex.to;
    result.classList.remove('is-landing');
    void result.offsetWidth;
    result.classList.add('is-landing');
    $('try-detected').textContent = `Example, from ${names[ex.from] ?? ex.from}`;
    $('try-copy').hidden = true;
  }
  async function runDemo() {
    card.classList.add('is-demo');
    if (still) {
      const ex = DEMO[0];
      tryText.value = ex.text;
      select.value = ex.to;
      showDemoResult(ex);
      return;
    }
    for (let n = 0; demoOn; n = (n + 1) % DEMO.length) {
      const ex = DEMO[n];
      select.value = ex.to;
      tryText.value = '';
      result.textContent = '';
      $('try-detected').textContent = '';
      await wait(500);
      for (const ch of ex.text) {
        if (!demoOn) return;
        tryText.value += ch;
        await wait(55 + Math.random() * 60);
      }
      if (!demoOn) return;
      await wait(450);
      if (!demoOn) return;
      showDemoResult(ex);
      await wait(2600);
    }
  }
  // Start when the box is on screen; stop for good once someone taps, types or talks.
  const onScreen = new IntersectionObserver((entries) => {
    if (entries.some((e) => e.isIntersecting)) {
      onScreen.disconnect();
      if (demoOn) runDemo();
    }
  });
  onScreen.observe(card);
  tryText.addEventListener('pointerdown', () => {
    if (!demoOn) return;
    stopDemo();
    tryText.value = '';
    result.textContent = '';
    $('try-detected').textContent = '';
  });
  tryText.addEventListener('focus', () => {
    if (!demoOn) return;
    stopDemo();
    tryText.value = '';
    result.textContent = '';
    $('try-detected').textContent = '';
  });

  // ----- microphone: say something, see it written and translated -----
  const mic = $('try-mic');
  let listening = null;
  function setMic(on) {
    mic.setAttribute('aria-pressed', String(on));
    $('try-mic-label').textContent = on ? 'Stop' : 'Speak';
  }
  async function startMic() {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('This browser cannot use the microphone.');
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
    const ctx = new AudioContext();
    await ctx.audioWorklet.addModule('/pcm-worklet.js');
    const node = new AudioWorkletNode(ctx, 'pcm-capture');
    ctx.createMediaStreamSource(stream).connect(node);
    let queue = Promise.resolve();
    const cutter = new PhraseCutter({
      onPhrase: (pcm) => {
        queue = queue.then(async () => {
          status('Listening… writing that down');
          try {
            const res = await fetch('/v1/transcribe?source=auto&sampleRate=16000', {
              method: 'POST',
              headers: { 'content-type': 'application/octet-stream' },
              body: pcm.buffer,
            });
            const data = await res.json().catch(() => null);
            if (!res.ok) throw new Error(data?.error?.message ?? 'Afara could not hear that. Try again.');
            if (data.text) {
              tryText.value = (tryText.value.trim() + ' ' + data.text).trim();
              await translateNow();
            }
            if (listening) status('Listening… speak, then pause');
          } catch (err) {
            status(err.message, true);
          }
        });
      },
    });
    let pending = [];
    node.port.onmessage = (e) => {
      pending.push(e.data);
      if (pending.length >= 8) {
        const len = pending.reduce((n, a) => n + a.length, 0);
        const all = new Float32Array(len);
        let o = 0;
        for (const a of pending) { all.set(a, o); o += a.length; }
        pending = [];
        cutter.push(toPcm16(all, ctx.sampleRate));
      }
    };
    const stopAt = setTimeout(() => stopMic(), 60000); // a demo, not a dictation session
    return {
      stop() {
        clearTimeout(stopAt);
        cutter.flush();
        node.port.onmessage = null;
        stream.getTracks().forEach((t) => t.stop());
        ctx.close().catch(() => {});
      },
    };
  }
  function stopMic() {
    if (!listening) return;
    listening.stop();
    listening = null;
    setMic(false);
    if (!$('try-status').classList.contains('is-error')) status('');
  }
  mic.addEventListener('click', async () => {
    if (listening) return stopMic();
    if (demoOn) {
      stopDemo();
      tryText.value = '';
      result.textContent = '';
      $('try-detected').textContent = '';
    }
    if (!warmed) fetch('/v1/warm').catch(() => {});
    warmed = true;
    try {
      setMic(true);
      status('Listening… speak, then pause');
      listening = await startMic();
    } catch (err) {
      setMic(false);
      listening = null;
      status(err.name === 'NotAllowedError' ? 'Allow the microphone to talk to Afara.' : err.message, true);
    }
  });

  $('try-copy').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(result.textContent);
      $('try-copy').textContent = 'Copied';
      setTimeout(() => { $('try-copy').textContent = 'Copy'; }, 1600);
    } catch {}
  });
}

if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});

// Initialize Vercel Web Analytics
injectAnalytics();

// Wake the translation server as soon as someone heads for the app, so it is ready when they arrive.
let woke = false;
const wake = () => { if (!woke) { woke = true; fetch('/v1/warm').catch(() => {}); } };
for (const a of document.querySelectorAll('a[href="/app"]')) {
  a.addEventListener('pointerenter', wake);
  a.addEventListener('pointerdown', wake);
  a.addEventListener('focus', wake);
}
