// Alter Service Worker: eigenen Cache leeren und abmelden
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(caches.keys()
  .then((k) => Promise.all(k.filter((n) => n.startsWith('bonner-agenda-')).map((n) => caches.delete(n)))).then(() => self.registration.unregister())));
