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
