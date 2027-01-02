// Apex Coaching offline shell: the app opens without a connection. /api is never cached (it is private and live).
const CACHE = 'apex-coaching-v63';
const SHELL = ['./', 'index.html', 'app.js', 'plan.js', 'packages.js', 'messages.js', 'styles.css', 'manifest.webmanifest', 'icons/apex-logo.jpg', 'icons/icon-192.png', 'icons/favicon-48.png'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  // the newest version when online, the saved one when offline
  e.respondWith(fetch(e.request).then((r) => {
    if (r.ok) { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
    return r;
  }).catch(() => caches.match(e.request).then((r) => r || (e.request.mode === 'navigate' ? caches.match('index.html') : Response.error()))));
});
