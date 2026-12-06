/* Çevrimdışı önbellek: uygulama dosyalarını saklar. Sürüm değişince eski önbellek silinir. */
const CACHE = 'bcg-takip-v4';
const FILES = ['./', './index.html', './css/styles.css', './js/dates.js', './js/protocols.js', './js/eau.js', './js/ics.js', './js/storage.js', './js/roles.js', './js/app.js', './manifest.webmanifest', './icons/icon.svg'];
self.addEventListener('install', (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  e.respondWith(fetch(e.request).then((r) => { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); return r; }).catch(() => caches.match(e.request)));
});
