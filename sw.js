// Offline support. Network first (so edits show up right away while developing),
// falling back to the cache when there is no signal, e.g. in the supermarket.

const CACHE = 'grocery-v3';
const SHELL = ['./', 'index.html', 'styles.css', 'motion.css', 'app.js', 'motion.js', 'data.js', 'manifest.webmanifest', 'icon.svg'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  const own = url.origin === location.origin;
  e.respondWith(
    // Our own files always check with the server (no stale copy from the browser's HTTP cache);
    // the cache below is only the offline fallback.
    fetch(e.request, own ? { cache: 'no-cache' } : undefined)
      .then((res) => {
        // Cache our own files and the Rubik font so they work offline.
        const cacheable = own || url.host.includes('fonts.g');
        if (res.ok && cacheable) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(e.request, copy));
        }
        return res;
      })
      .catch(() => caches.match(e.request).then((hit) => hit || caches.match('index.html')))
  );
});
