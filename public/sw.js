// Cache du jeu : une visite suivante ne retélécharge rien, et le jeu marche hors ligne.
// Les fichiers hachés (assets/) ne changent jamais : le cache suffit. La page, le manifeste et l'icône
// viennent aussi du cache, rafraîchis en arrière-plan : une mise en ligne s'applique à la visite suivante.
const CACHE = 'meije';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (e) => {
  const { request } = e;
  if (request.method !== 'GET' || !request.url.startsWith(self.registration.scope)) return;
  e.respondWith(caches.open(CACHE).then(async (cache) => {
    const cached = await cache.match(request, { ignoreSearch: true });
    if (cached && request.url.includes('/assets/')) return cached;
    const fresh = fetch(request).then((res) => {
      if (res.ok) cache.put(request, res.clone());
      return res;
    });
    if (!cached) return fresh;
    e.waitUntil(fresh.catch(() => {}));
    return cached;
  }));
});

// la page envoie la liste des fichiers qu'elle utilise : ceux des versions précédentes quittent le cache
self.addEventListener('message', (e) => {
  if (!Array.isArray(e.data)) return;
  const used = new Set(e.data);
  e.waitUntil(caches.open(CACHE).then(async (cache) => {
    for (const req of await cache.keys()) if (req.url.includes('/assets/') && !used.has(req.url)) await cache.delete(req);
  }));
});
