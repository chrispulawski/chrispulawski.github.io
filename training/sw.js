// Keeps the app shell available offline. Training data is handled by store.js.
const CACHE = 'training-shell-1';
const SHELL = ['./', 'index.html', 'css/app.css', 'js/app.js', 'js/views.js', 'js/engine.js', 'js/store.js', 'manifest.webmanifest',
  'fonts/archivo-latin-wdth-normal.woff2', 'fonts/archivo-latin-ext-wdth-normal.woff2', 'icons/icon.svg', 'icons/icon-180.png', 'icons/icon-192.png'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('training-shell-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
// Network first, so updates arrive at once. The saved copy steps in when offline or slow.
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const net = fetch(e.request, { cache: 'no-cache' }).then((r) => { if (r.ok) cache.put(e.request, r.clone()); return r; });
    const saved = await cache.match(e.request, { ignoreSearch: true });
    if (!saved) return net;
    return Promise.race([net.catch(() => saved), new Promise((ok) => setTimeout(ok, 2500, saved))]);
  })());
});
