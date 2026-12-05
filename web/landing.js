// Home page: the bridge demo and the copy buttons. No dependencies.

const EXAMPLES = [
  { command: '“Hey Afara, send it in Japanese.”', from: 'English', fromCode: 'en', said: 'I’ll be there at six.', to: 'Japanese', toCode: 'ja', heard: '6時に行きます。' },
  { command: '“Hey Afara, I’m speaking French. Send it in English.”', from: 'French', fromCode: 'fr', said: 'On se voit demain matin ?', to: 'English', toCode: 'en', heard: 'See you tomorrow morning?' },
  { command: '“Hey Afara, send it in Yoruba.”', from: 'English', fromCode: 'en', said: 'Good morning, Mama. Did you sleep well?', to: 'Yoruba', toCode: 'yo', heard: 'Ẹ káàárọ̀ Màmá. Ṣé ẹ sùn dáadáa?' },
  { command: '“Hey Afara, send it in Spanish.”', from: 'English', fromCode: 'en', said: 'Where is the train station?', to: 'Spanish', toCode: 'es', heard: '¿Dónde está la estación de tren?' },
];

const $ = (id) => document.getElementById(id);
const span = document.querySelector('.span');
const buttons = [...document.querySelectorAll('.pairs button')];
const still = matchMedia('(prefers-reduced-motion: reduce)').matches;

let index = 0;
let timer = null;
let paused = false;

function show(i, animate = !still) {
  index = i;
  const ex = EXAMPLES[i];
  buttons.forEach((b, n) => b.setAttribute('aria-pressed', String(n === i)));
  $('demo-command').textContent = ex.command;
  $('demo-from-lang').textContent = `You say, in ${ex.from}`;
  $('demo-to-lang').textContent = `They read, in ${ex.to}`;
  $('demo-said').textContent = ex.said;
  $('demo-said').lang = ex.fromCode;
  $('demo-heard').textContent = ex.heard;
  $('demo-heard').lang = ex.toCode;
  if (!animate) return;
  // Draw the bridge across, then let the translation land on the far bank.
  span.classList.remove('is-crossed');
  span.classList.add('is-crossing');
  void span.offsetWidth;
  span.classList.replace('is-crossing', 'is-crossed');
}

function schedule() {
  clearTimeout(timer);
  if (still || paused) return;
  timer = setTimeout(() => {
    if (!document.hidden) show((index + 1) % EXAMPLES.length);
    schedule();
  }, 5200);
}

buttons.forEach((b, n) =>
  b.addEventListener('click', () => {
    paused = true; // once someone picks an example, stop moving it under them
    clearTimeout(timer);
    show(n);
  }),
);
const demo = document.querySelector('.demo');
demo.addEventListener('mouseenter', () => { clearTimeout(timer); });
demo.addEventListener('mouseleave', () => schedule());
demo.addEventListener('focusin', () => { clearTimeout(timer); });

show(0);
schedule();

// Copy buttons for the connector address and the curl example.
for (const btn of document.querySelectorAll('.copy')) {
  btn.addEventListener('click', async () => {
    const text = $(btn.dataset.copy).textContent;
    try {
      await navigator.clipboard.writeText(text);
      btn.textContent = 'Copied';
    } catch {
      const range = document.createRange();
      range.selectNodeContents($(btn.dataset.copy));
      getSelection().removeAllRanges();
      getSelection().addRange(range);
      btn.textContent = 'Selected';
    }
    setTimeout(() => { btn.textContent = 'Copy'; }, 1800);
  });
}
