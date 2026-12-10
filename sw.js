/* Çevrimdışı önbellek: uygulama dosyalarını saklar. Sürüm değişince eski önbellek silinir.
   Hasta verisi önbelleğe girmez (veri localStorage'dadır). Yalnız aynı kökenden gelen başarılı yanıtlar saklanır (G-16). */
const CACHE = 'bcg-takip-v5';
const FILES = ['./', './index.html', './css/styles.css', './js/dates.js', './js/protocols.js', './js/eau.js', './js/ics.js', './js/storage.js', './js/roles.js', './js/app.js', './manifest.webmanifest', './icons/icon.svg'];
self.addEventListener('install', (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== self.location.origin) return;
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).then((r) => {
    if (r.ok && r.type === 'basic') {
      const copy = r.clone();
      const u = new URL(e.request.url); u.search = ''; // ?x=1 gibi sorgular ayrı kopya oluşturmasın
      caches.open(CACHE).then((c) => c.put(u.href, copy));
    }
    return r;
  }).catch(() => caches.match(e.request, { ignoreSearch: true })));
});
