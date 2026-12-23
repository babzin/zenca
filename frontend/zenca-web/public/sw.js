const CACHE_NAME = 'zenca-v2';
const STATIC_ASSETS = [
  '/',
  '/index.html',
  '/manifest.json',
  '/icon-192.png',
  '/icon-512.png',
  '/splash.png',
  '/favicon.png',
];

// Cache only known static shell assets; missing optional artwork must not
// prevent the service worker from installing.
self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await Promise.all(STATIC_ASSETS.map((asset) => cache.add(asset).catch(() => null)));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

// Do not cache Supabase/API responses. Only serve previously cached app-shell assets.
self.addEventListener('fetch', (event) => {
  const requestUrl = new URL(event.request.url);
  if (requestUrl.origin !== self.location.origin || event.request.method !== 'GET') return;
  if (requestUrl.pathname.startsWith('/rest/') || requestUrl.pathname.startsWith('/functions/')) return;

  event.respondWith((async () => {
    const cached = await caches.match(event.request);
    if (cached) return cached;
    return fetch(event.request);
  })());
});

self.addEventListener('push', (event) => {
  if (!event.data) return;
  event.waitUntil((async () => {
    let payload = {};
    try {
      payload = event.data.json();
    } catch {
      payload = { body: event.data.text() };
    }

    const data = payload.data && typeof payload.data === 'object' ? payload.data : payload;
    const title = typeof data.title === 'string' ? data.title : 'Zenca Notification';
    const body = typeof data.body === 'string' ? data.body : 'Open Zenca to view the update.';
    const notificationId = typeof data.notification_id === 'string'
      ? data.notification_id
      : typeof data.alert_id === 'string' ? data.alert_id : 'zenca-notification';

    await self.registration.showNotification(title, {
      body,
      icon: '/icon-192.png',
      badge: '/favicon.png',
      tag: notificationId,
      renotify: false,
      data: {
        url: typeof data.url === 'string' ? data.url : '/',
        alert_id: typeof data.alert_id === 'string' ? data.alert_id : null,
        notification_id: notificationId,
      },
    });
  })());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const rawUrl = event.notification.data?.url || '/';
    let target;
    try {
      target = new URL(rawUrl, self.location.origin);
    } catch {
      target = new URL('/', self.location.origin);
    }
    if (target.origin !== self.location.origin) target = new URL('/', self.location.origin);

    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of windows) {
      if ('focus' in client) {
        await client.focus();
        if ('navigate' in client) await client.navigate(target.href);
        return;
      }
    }
    await self.clients.openWindow(target.href);
  })());
});
