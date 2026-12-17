// Service worker do app shell: permite instalar como app e funcionar offline
// (cache local dos arquivos estáticos como fallback). Nunca cacheia /api/* —
// sincronização e login sempre vão direto pra rede.
const CACHE = 'financas-shell-v55';
// nunca incluir '/index.html' aqui: o Cloudflare Pages redireciona (308) pra
// '/', e uma resposta redirecionada servida do cache quebra a navegação do
// app instalado (net::ERR_FAILED) — foi a causa do bug anterior.
const ARQUIVOS = [
  '/', '/manifest.json',
  '/css/style.css',
  '/js/app.js', '/js/db.js', '/js/sync.js', '/js/rateio.js', '/js/caixas.js', '/js/analise.js', '/js/milhao.js', '/js/ciclo.js',
  '/icons/icon-192.png', '/icons/icon-512.png',
];

self.addEventListener('install', (evt) => {
  evt.waitUntil(caches.open(CACHE).then((c) => c.addAll(ARQUIVOS)));
  self.skipWaiting();
});

self.addEventListener('activate', (evt) => {
  evt.waitUntil(
    caches.keys().then((chaves) => Promise.all(
      chaves.filter((c) => c !== CACHE).map((c) => caches.delete(c))
    )).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (evt) => {
  const url = new URL(evt.request.url);
  if (evt.request.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname.startsWith('/api/')) return; // nunca cacheia sync/login
  if (url.pathname === '/index.html') return; // deixa o navegador seguir o redirect (308) dele mesmo

  // Network-first: sempre busca a versão mais nova quando há rede (o app mexe
  // com números financeiros — melhor um pouco mais lento do que mostrar uma
  // versão desatualizada da lógica de cálculo). O cache só entra como
  // fallback offline, não pra acelerar quando a rede está disponível.
  evt.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const resp = await fetch(evt.request);
      if (resp && resp.ok && !resp.redirected) cache.put(evt.request, resp.clone());
      return resp;
    } catch {
      const cacheado = await cache.match(evt.request);
      return cacheado || Response.error();
    }
  })());
});

// ---------- notificação nativa ----------
// O push chega sem conteúdo (só acorda o aparelho); a mensagem vem do servidor.
self.addEventListener('push', (evt) => {
  evt.waitUntil((async () => {
    let msg = { titulo: 'Finanças', corpo: 'Abra o app para ver.', url: '/' };
    try {
      const sub = await self.registration.pushManager.getSubscription();
      const r = await fetch('/api/push/pendente', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ endpoint: sub && sub.endpoint }),
      });
      if (r.ok) msg = await r.json();
    } catch { /* mostra a genérica */ }
    await self.registration.showNotification(msg.titulo, {
      body: msg.corpo,
      icon: '/icons/icon-192.png',
      badge: '/icons/icon-192.png',
      tag: 'financas',
      renotify: true,
      data: { url: msg.url || '/' },
    });
  })());
});

self.addEventListener('notificationclick', (evt) => {
  evt.notification.close();
  const url = (evt.notification.data && evt.notification.data.url) || '/';
  evt.waitUntil((async () => {
    const abertas = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of abertas) { if ('focus' in c) { c.navigate(url); return c.focus(); } }
    return self.clients.openWindow(url);
  })());
});
