// Afara's app shell, so the home-screen app opens fast and still shows its screen on a weak
// connection. Translation and voice always go to the network; nothing you type is stored here.
const CACHE = 'afara-shell-v1';
const SHELL = [
  '/app',
  '/style.css',
  '/app.js',
  '/lib.js',
  '/commands.js',
  '/command-phrases.js',
  '/pcm-worklet.js',
  '/speed-insights.js',
  '/icon.svg',
  '/icon-192.png',
  '/apple-touch-icon.png',
  '/fonts/BricolageGrotesque.woff',
  '/fonts/Literata.woff',
];
const LIVE = ['/v1/', '/mcp', '/health', '/api', '/_vercel/'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin || LIVE.some((p) => url.pathname.startsWith(p))) return;
  // Network first, so updates show up straight away; the cached copy is only for when offline.
  e.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req, { ignoreSearch: true }).then((hit) => hit || caches.match('/app'))),
  );
});
