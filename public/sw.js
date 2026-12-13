const VERSION = 'camera-v2';
const CORE = [
  '/', '/manifest.webmanifest?v=2', '/icons/icon-180.png?v=2', '/icons/icon-192.png?v=2', '/icons/icon-512.png?v=2',
  '/models/face_landmarker.task', '/wigs/curly.png', '/wigs/blue.png',
  '/vision/vision_wasm_internal.js', '/vision/vision_wasm_internal.wasm',
  '/vision/vision_wasm_nosimd_internal.js', '/vision/vision_wasm_nosimd_internal.wasm'
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(VERSION);
    const index = await fetch('/');
    if (!index.ok) throw new Error('App shell unavailable');
    const html = await index.text();
    const assets = [...html.matchAll(/(?:src|href)="(\/assets\/[^\"]+)"/g)].map((match) => match[1]);
    await cache.addAll([...CORE, ...assets]);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(Promise.all([
    caches.keys().then((keys) => Promise.all(keys.filter((key) => key !== VERSION).map((key) => caches.delete(key)))),
    self.clients.claim()
  ]));
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;
  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).then((response) => {
      if (response.ok) {
        const copy = response.clone();
        caches.open(VERSION).then((cache) => cache.put(request, copy)).catch(() => {});
      }
      return response;
    }).catch(() => caches.match('/')));
    return;
  }
  event.respondWith(caches.match(request).then((cached) => cached || fetch(request).then((response) => {
    if (response.ok) {
      const copy = response.clone();
      caches.open(VERSION).then((cache) => cache.put(request, copy)).catch(() => {});
    }
    return response;
  })));
});
