const BUILD_ID = '__BUILD_ID__';
const CACHE_NAME = 'fm-workspace-shell-' + BUILD_ID;
const MAX_CACHE_ENTRIES = 100;
const APP_SHELL_URLS = [
  '/',
  '/index.html',
  '/site.webmanifest',
  '/favicon.svg',
  '/favicon.png',
  '/apple-touch-icon.png',
  '/icon-192.png',
  '/icon-512.png',
  '/logo.png',
  '/theme-init.js',
];
const PROTECTED_SHELL_PATHS = new Set(APP_SHELL_URLS);

function isCacheableStaticPath(pathname) {
  return (
    PROTECTED_SHELL_PATHS.has(pathname) ||
    pathname.startsWith('/assets/') ||
    pathname.startsWith('/fonts/') ||
    pathname.startsWith('/icons/') ||
    pathname.startsWith('/ocr/')
  );
}

async function trimCache(cacheName, maxEntries) {
  try {
    const cache = await caches.open(cacheName);
    const keys = await cache.keys();
    if (keys.length <= maxEntries) return;
    // Never evict core App Shell assets so offline launch always succeeds
    const evictable = keys.filter((req) => {
      try {
        return !PROTECTED_SHELL_PATHS.has(new URL(req.url).pathname);
      } catch (_) {
        return true;
      }
    });
    const excess = keys.length - maxEntries;
    for (let i = 0; i < Math.min(excess, evictable.length); i++) {
      await cache.delete(evictable[i]);
    }
  } catch (_) {}
}

self.addEventListener('install', (event) => {
  // Resilient per-URL pre-caching so a single flaky asset never aborts SW install
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => Promise.allSettled(APP_SHELL_URLS.map((url) => cache.add(url))))
      .catch(() => {})
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
      .catch(() => {})
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;
  if (url.pathname === '/sw.js') return;

  // Navigation requests: network-first with offline fallback to cached shell
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches
              .open(CACHE_NAME)
              .then((cache) => cache.put('/index.html', copy))
              .catch(() => {});
          }
          return res;
        })
        .catch(() => caches.match('/index.html'))
    );
    return;
  }

  if (!isCacheableStaticPath(url.pathname)) return;

  // Versioned hashed assets (/assets/*): cache-first; shell files: stale-while-revalidate
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.match(req).then((cached) => {
        if (cached) return cached;
        return fetch(req).then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches
              .open(CACHE_NAME)
              .then((cache) => cache.put(req, copy).then(() => trimCache(CACHE_NAME, MAX_CACHE_ENTRIES)))
              .catch(() => {});
          }
          return res;
        });
      })
    );
    return;
  }

  event.respondWith(
    caches.match(req).then((cached) => {
      const fetchPromise = fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches
              .open(CACHE_NAME)
              .then((cache) => cache.put(req, copy).then(() => trimCache(CACHE_NAME, MAX_CACHE_ENTRIES)))
              .catch(() => {});
          }
          return res;
        })
        .catch(() => cached);
      return cached || fetchPromise;
    })
  );
});
