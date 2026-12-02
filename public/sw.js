/*
 * TradeDesk service worker: lets the installed app open quickly and offline.
 *  - Pages (navigations): network first, cached copy when offline.
 *  - Hashed build files (/_next/static/): cache first (they never change).
 *  - Other files of the site (icons, demo documents, pdf.js worker): cached, refreshed in the background.
 * Only same-origin GET requests inside the app's scope are handled; Google, Anthropic and
 * VesselFinder requests always go straight to the network and are never cached.
 * Business data lives in browser storage (and in the user's Google Drive when connected), not here.
 */
const CACHE = 'tradedesk-v5';
const SCOPE = self.registration.scope; // e.g. https://victor-alk.github.io/Gaetan_App/
const SHELL = ['', 'deals/', 'deal/', 'tasks/', 'calendar/', 'briefing/', 'inbox/', 'review/', 'documents/', 'tracking/', 'companies/', 'company/', 'reports/', 'settings/', 'contracts/', 'bookings/', 'shipments/', 'payments/', 'manifest.webmanifest', 'icons/icon-192.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => Promise.all(SHELL.map((p) => cache.add(new URL(p, SCOPE).toString()).catch(() => undefined)))).then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('tradedesk-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

function inScope(url) {
  return url.origin === self.location.origin && url.href.startsWith(SCOPE);
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (!inScope(url)) return;

  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(new URL(url.pathname, SCOPE).toString(), copy));
          }
          return res;
        })
        .catch(async () => {
          const cache = await caches.open(CACHE);
          return (await cache.match(url.pathname, { ignoreSearch: true })) || (await cache.match(new URL('', SCOPE).toString())) || Response.error();
        }),
    );
    return;
  }

  if (url.pathname.includes('/_next/static/')) {
    event.respondWith(
      caches.match(req).then(
        (hit) =>
          hit ||
          fetch(req).then((res) => {
            if (res.ok) {
              const copy = res.clone();
              caches.open(CACHE).then((c) => c.put(req, copy));
            }
            return res;
          }),
      ),
    );
    return;
  }

  event.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const hit = await cache.match(req);
      const network = fetch(req)
        .then((res) => {
          if (res.ok) cache.put(req, res.clone());
          return res;
        })
        .catch(() => hit || Response.error());
      return hit || network;
    }),
  );
});
