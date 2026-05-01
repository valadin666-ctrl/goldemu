/* GBC Emulator service worker.
   Strategy:
   - HTML: network-first. Once the new SW activates, index.html updates flow
     through automatically, instead of being held in cache forever. Falls
     back to cache only when offline.
   - Everything else (ROM, manifest, wasmboy ESM): cache-first. These rarely
     change, and offline play is the headline feature.
*/
const CACHE = 'gbc-emu-v7';
const PRECACHE = [
  './',
  './index.html',
  './manifest.webmanifest',
  './rom.gbc',  // best-effort; will skip if 404
  'https://cdn.jsdelivr.net/npm/wasmboy@0.7.1/dist/wasmboy.wasm.esm.js',
  'https://unpkg.com/wasmboy@0.7.1/dist/wasmboy.wasm.esm.js',
];

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await Promise.all(PRECACHE.map(async (url) => {
      try { await cache.add(url); } catch (err) { /* ignore individual failures */ }
    }));
    self.skipWaiting();
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)));
    await self.clients.claim();
    const clients = await self.clients.matchAll({ includeUncontrolled: true });
    for (const c of clients) c.postMessage({ type: 'sw-activated', version: CACHE });
  })());
});

function isHTMLRequest(req) {
  if (req.mode === 'navigate') return true;
  const accept = req.headers.get('accept') || '';
  return accept.includes('text/html');
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;

  // Network-first for HTML so deploys propagate without manual cache clear.
  if (isHTMLRequest(req)) {
    e.respondWith((async () => {
      try {
        const res = await fetch(req, { cache: 'no-cache' });
        if (res && res.status === 200) {
          const clone = res.clone();
          caches.open(CACHE).then(c => c.put(req, clone)).catch(() => {});
        }
        return res;
      } catch {
        const cached = await caches.match(req);
        if (cached) return cached;
        const fallback = await caches.match('./index.html');
        if (fallback) return fallback;
        throw new Error('offline and no cached HTML');
      }
    })());
    return;
  }

  // Cache-first for everything else.
  e.respondWith((async () => {
    const cached = await caches.match(req);
    if (cached) return cached;
    try {
      const res = await fetch(req);
      const url = new URL(req.url);
      const isCacheBusted = url.searchParams.has('_cb');
      if (!isCacheBusted && res && res.status === 200 && (res.type === 'basic' || res.type === 'cors')) {
        const clone = res.clone();
        caches.open(CACHE).then(c => c.put(req, clone)).catch(() => {});
      }
      return res;
    } catch (err) {
      throw err;
    }
  })());
});
