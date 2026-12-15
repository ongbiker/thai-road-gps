// Service worker: app shell + map tile cache (works offline once visited/downloaded)
const SHELL = 'shell-v10';
const TILES = 'tiles-v1';
const SHELL_FILES = ['./', 'index.html', 'style.css', 'app.js', 'manifest.json', 'lib/maplibre-gl.js', 'lib/maplibre-gl.css'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(SHELL).then(c => c.addAll(SHELL_FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== SHELL && k !== TILES).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  if (url.hostname === 'tiles.openfreemap.org') {
    const binary = /\.(pbf|png|webp|jpg)$/.test(url.pathname);
    e.respondWith((async () => {
      const cache = await caches.open(TILES);
      if (binary) { // cache-first for tiles, glyphs, sprites images
        const hit = await cache.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (res.ok) cache.put(req, res.clone());
        return res;
      }
      try { // network-first for style / tilejson / sprite json
        const res = await fetch(req);
        if (res.ok) cache.put(req, res.clone());
        return res;
      } catch (err) {
        const hit = await cache.match(req);
        if (hit) return hit;
        throw err;
      }
    })());
    return;
  }

  if (url.origin === location.origin) { // app shell: network-first (always the newest version when online), cache when offline
    e.respondWith((async () => {
      const cache = await caches.open(SHELL);
      try {
        const r = await fetch(req, { cache: 'no-cache' });
        if (r.ok) cache.put(req, r.clone());
        return r;
      } catch (err) {
        return (await cache.match(req, { ignoreSearch: true })) || Response.error();
      }
    })());
  }
});
