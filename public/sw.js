// Mizu Affiliate app: keeps the app shell so it opens fast and shows a page offline.
// Live data (/api, links, login, webhooks) always comes from the server and is never cached.
const CACHE = 'mizu-shell-v1';
const SHELL = ['/', '/app.css', '/app.js', '/logo.png', '/manifest.webmanifest', '/icons/icon-192.png', '/icons/icon-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;
  if (/^\/(api|r|t|auth|webhooks)\//.test(url.pathname) || url.pathname === '/tracker.js') return;

  const key = req.mode === 'navigate' ? '/' : url.pathname;
  if (req.mode !== 'navigate' && !SHELL.includes(key) && !key.startsWith('/icons/')) return;

  // Network first, so the app is always the newest version; the saved copy is only for offline
  e.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok && (req.mode !== 'navigate' || url.pathname === '/')) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(key, copy));
        }
        return res;
      })
      .catch(() => caches.match(key)),
  );
});
