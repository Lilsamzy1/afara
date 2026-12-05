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

// ---------- try it: a real translation from the live server ----------
const LAUNCH = ['ja', 'fr', 'es', 'yo', 'en'];
const tryForm = $('try-form');
if (tryForm) {
  const select = $('try-to');
  let names = { en: 'English', fr: 'French', ja: 'Japanese', es: 'Spanish', yo: 'Yoruba' };
  const fill = (langs) => {
    const first = LAUNCH.map((c) => langs.find((l) => l.code === c)).filter(Boolean);
    const rest = langs.filter((l) => !LAUNCH.includes(l.code)).sort((a, b) => a.name.localeCompare(b.name));
    select.innerHTML = '';
    for (const l of [...first, ...rest]) {
      const o = document.createElement('option');
      o.value = l.code;
      o.textContent = l.native && l.native !== l.name ? `${l.name} (${l.native})` : l.name;
      select.append(o);
    }
  };
  fill(Object.entries(names).map(([code, name]) => ({ code, name })));
  fetch('/v1/languages')
    .then((r) => r.json())
    .then((d) => {
      names = Object.fromEntries(d.languages.map((l) => [l.code, l.name]));
      fill(d.languages);
    })
    .catch(() => {});

  // Wake the models when someone starts typing, so the first translation is quicker.
  let warmed = false;
  $('try-text').addEventListener('focus', () => {
    if (!warmed) fetch('/v1/warm').catch(() => {});
    warmed = true;
  });

  const status = (msg, error = false) => {
    $('try-status').textContent = msg;
    $('try-status').classList.toggle('is-error', error);
  };
  tryForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const text = $('try-text').value.trim();
    const to = select.value;
    if (!text) return status('Type something first.');
    $('try-go').disabled = true;
    status('Translating...');
    const slow = setTimeout(() => status('Waking Afara up. The first translation after a quiet spell can take up to a minute.'), 4000);
    try {
      const res = await fetch('/v1/translate', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text, source: 'auto', targets: [to] }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error?.message ?? 'Afara could not translate that. Try again in a moment.');
      const out = data.out?.[to];
      if (typeof out !== 'string') throw new Error(`There is no model for ${names[to] ?? to} yet.`);
      $('try-out-lang').textContent = `They read, in ${names[to] ?? to}`;
      $('try-result').textContent = out;
      $('try-result').lang = to;
      $('try-detected').textContent = data.source === to ? 'That is already in this language.' : `You wrote in ${names[data.source] ?? data.source}`;
      $('try-out').hidden = false;
      status('');
    } catch (err) {
      status(err.message, true);
    } finally {
      clearTimeout(slow);
      $('try-go').disabled = false;
    }
  });
  $('try-copy').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText($('try-result').textContent);
      $('try-copy').textContent = 'Copied';
      setTimeout(() => { $('try-copy').textContent = 'Copy'; }, 1600);
    } catch {}
  });
}

if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
