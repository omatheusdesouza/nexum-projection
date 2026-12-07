// NEXUM PROJECTION como app: guarda as telas do site para abrir rápido e mostrar algo mesmo sem internet.
// Sempre tenta a versão nova na internet primeiro; a cópia guardada só é usada se a rede falhar.
// O Supabase (dados, arquivos e tempo real) nunca passa por aqui.
const CACHE = 'nexum-v2';
const SHELL = ['./', './index.html', './gestor.html', './painel.html', './sala.html', './projecao.html', './retorno.html', './remoto.html',
  './css/app.css', './manifest.webmanifest', './img/nexum-logo.webp', './img/nexum-icone.svg', './img/app-192.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).catch(() => {}).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  e.respondWith((async () => {
    try {
      const res = await fetch(req);
      if (res.ok && res.type === 'basic' && !(res.headers.get('content-type') || '').includes('event-stream')) {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
      }
      return res;
    } catch (err) {
      const hit = await caches.match(req, { ignoreSearch: req.mode === 'navigate' });
      if (hit) return hit;
      if (req.mode === 'navigate') return (await caches.match('./index.html')) || Response.error();
      return Response.error();
    }
  })());
});
