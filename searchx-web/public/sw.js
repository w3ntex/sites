// SearchX service worker: network-first for the app shell (always fresh after a deploy),
// cache fallback when offline. The search API and media are never cached here.
// 2.8: notifications for the subscriptions (neutral text: it shows on the locked screen).
const CACHE = 'searchx-shell-v25';

self.addEventListener('install', event => {
  self.skipWaiting();
  event.waitUntil(caches.open(CACHE).then(c => c.addAll(['./', './index.html', './css/app.css', './js/main.js'])).catch(() => {}));
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key !== CACHE) await caches.delete(key);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const res = await fetch(req, { signal: AbortSignal.timeout ? AbortSignal.timeout(6000) : undefined });
      if (res.ok) cache.put(req, res.clone()).catch(() => {});
      return res;
    } catch {
      const hit = await cache.match(req, { ignoreSearch: req.mode === 'navigate' });
      if (hit) return hit;
      if (req.mode === 'navigate') {
        const shell = (await cache.match('./index.html')) || (await cache.match('./'));
        if (shell) return shell;
      }
      return Response.error();
    }
  })());
});

self.addEventListener('push', event => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { data = {}; }
  const title = data.title || 'Nouveautés';
  const options = {
    body: data.body || 'De nouvelles publications.',
    tag: data.tag || 'sx-feed',
    renotify: true,
    icon: data.icon || undefined,
    data: { url: data.url || './?feed=1' }
  };
  // iOS requires a notification for every push received.
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const url = new URL(event.notification.data?.url || './?feed=1', self.registration.scope).href;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of windows) {
      if (!c.url.startsWith(self.registration.scope)) continue;
      c.postMessage({ type: 'sx-open-feed' });
      if ('focus' in c) return c.focus();
    }
    return self.clients.openWindow(url);
  })());
});
