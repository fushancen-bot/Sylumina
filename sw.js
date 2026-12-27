const CACHE = 'sylumina-journal-v30';

const PRECACHE = [
  './index.html',
  './journal.html',
  './tree.html',
  './habits.html',
  './tracker.html',
  './%E6%B1%87%E6%96%87%E6%98%8E%E6%9C%9D%E4%BD%93.woff2',
  './manifest.json',
  './manifest-tree.json',
  './manifest-habits.json',
  './manifest-tracker.json',
  './icon.png',
  './icon-journal-192.png',
  './icon-journal-512.png',
  './icon-journal-maskable-512.png',
  './icon-tree-192.png',
  './icon-tree-512.png',
  './icon-tree-maskable-512.png',
  './icon%E6%89%93%E5%8D%A1.png',
  './tracker%20icon.png',
  './assets/tracker-stickers/drink.png',
  './assets/tracker-stickers/bedding.png',
  './assets/tracker-stickers/laundry.png',
  './assets/tracker-stickers/toilet.png',
  './assets/tracker-stickers/toothbrush.png',
  './assets/tracker-stickers/skincare.png',
  './assets/tracker-stickers/shower.png',
  './assets/tracker-stickers/hairwash.png',
  './assets/tracker-stickers/sprout.png',
  './assets/tracker-stickers/watercolor-wash.png',
  './assets/icons/star-four.svg',
  './assets/icons/caret-right.svg',
  './assets/icons/x.svg',
];

// Install: cache static assets (not HTML — HTML is always fetched fresh)
self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE).then(cache =>
      Promise.allSettled(PRECACHE.map(url => cache.add(url)))
    )
  );
  self.skipWaiting();
});

// Activate: remove old caches
self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k.startsWith('sylumina-journal-') && k !== CACHE).map(k => caches.delete(k)))
    )
  );
  self.clients.claim();
});

// Fetch strategy
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);

  // Google Fonts: cache then update in background
  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
    event.respondWith(
      caches.open(CACHE).then(async cache => {
        const cached = await cache.match(event.request);
        const fetchPromise = fetch(event.request).then(res => {
          if (res.ok) cache.put(event.request, res.clone());
          return res;
        }).catch(() => null);
        return cached ?? await fetchPromise;
      })
    );
    return;
  }

  if (url.origin !== self.location.origin) return;

  // HTML: network-first so updates always show immediately;
  // fall back to cache only when truly offline
  if (event.request.destination === 'document' || url.pathname.endsWith('.html')) {
    event.respondWith(
      fetch(event.request).then(res => {
        if (res.ok) {
          caches.open(CACHE).then(cache => cache.put(event.request, res.clone()));
        }
        return res;
      }).catch(() => caches.match(event.request))
    );
    return;
  }

  // Other assets (fonts, icons): cache-first
  event.respondWith(
    caches.match(event.request).then(cached => {
      if (cached) return cached;
      return fetch(event.request).then(res => {
        if (res.ok) {
          caches.open(CACHE).then(cache => cache.put(event.request, res.clone()));
        }
        return res;
      });
    })
  );
});
