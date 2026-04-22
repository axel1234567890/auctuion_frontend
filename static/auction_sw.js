/**
 * Auction-specific Service Worker
 *
 * Strategies:
 * - Static assets (CSS/JS/fonts): Cache-first
 * - Auction list API: Network-first, cache fallback for offline
 * - Auction detail API: Network-first, cache fallback
 * - Discord CDN images: Cache-first (24h TTL)
 * - HTML page: Network-first, offline shell fallback
 */

const VERSION = 'auc-sw-v3';
const STATIC_CACHE = `${VERSION}-static`;
const API_CACHE = `${VERSION}-api`;
const IMAGE_CACHE = `${VERSION}-img`;

const API_TTL = 5 * 60 * 1000;        // 5 min
const IMAGE_TTL = 24 * 60 * 60 * 1000; // 24h
const AUCTION_LIST_TTL = 60 * 1000;    // 1 min (auctions change fast)

const PRECACHE = [
  '/auctions',
  '/static/css/auctions.css',
  '/static/js/auctions_page.js',
];

// ─── Install ───
self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(STATIC_CACHE)
      .then(c => c.addAll(PRECACHE).catch(() => {}))
      .then(() => self.skipWaiting())
  );
});

// ─── Activate ───
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then(names =>
      Promise.all(names.map(n => {
        if (n.startsWith('auc-sw-') && n !== STATIC_CACHE && n !== API_CACHE && n !== IMAGE_CACHE) {
          return caches.delete(n);
        }
      }))
    ).then(() => self.clients.claim())
  );
});

// ─── Fetch ───
self.addEventListener('fetch', (e) => {
  const { request } = e;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // Skip WebSocket
  if (url.pathname.startsWith('/ws/')) return;

  // Auction API endpoints (including flash)
  if (url.pathname.startsWith('/api/auctions') || url.pathname.startsWith('/api/flash')) {
    // Suggestions: network-only (fast, no need to cache)
    if (url.pathname.includes('/suggest')) return;

    // Auction list & detail: network-first with offline fallback
    const ttl = url.pathname === '/api/auctions' ? AUCTION_LIST_TTL : API_TTL;
    e.respondWith(networkFirst(request, API_CACHE, ttl));
    return;
  }

  // Static JS/CSS: network-first (ensures updates propagate immediately)
  if (url.pathname.endsWith('.js') || url.pathname.endsWith('.css')) {
    e.respondWith(networkFirst(request, STATIC_CACHE, 0));
    return;
  }
  // Other static assets (images, fonts): cache-first
  if (url.pathname.startsWith('/static/')) {
    e.respondWith(cacheFirst(request, STATIC_CACHE));
    return;
  }

  // Discord CDN images: cache-first with TTL
  if (url.hostname.includes('cdn.discordapp.com') || url.pathname.match(/\.(png|jpg|webp|gif)$/i)) {
    e.respondWith(cacheFirst(request, IMAGE_CACHE, IMAGE_TTL));
    return;
  }

  // Auction page HTML: network-first
  if (url.pathname === '/auctions' || url.pathname === '/auctions/') {
    e.respondWith(networkFirst(request, STATIC_CACHE));
    return;
  }
});

// ─── Strategies ───

async function networkFirst(request, cacheName, maxAge) {
  try {
    const resp = await fetch(request);
    if (resp && resp.status === 200) {
      const cache = await caches.open(cacheName);
      const clone = resp.clone();
      if (maxAge) {
        const h = new Headers(clone.headers);
        h.set('sw-ts', Date.now().toString());
        cache.put(request, new Response(clone.body, { status: 200, statusText: 'OK', headers: h }));
      } else {
        cache.put(request, clone);
      }
    }
    return resp;
  } catch (_) {
    const cached = await caches.match(request);
    if (cached) {
      if (maxAge) {
        const ts = parseInt(cached.headers.get('sw-ts') || '0');
        // For offline, serve even expired cache (better than nothing)
        if (Date.now() - ts < maxAge * 10) return cached;
      } else {
        return cached;
      }
    }
    // Offline fallback for API
    if (new URL(request.url).pathname.startsWith('/api/')) {
      return new Response(JSON.stringify({ error: 'Hors ligne', offline: true, auctions: [], total: 0 }), {
        status: 503, headers: { 'Content-Type': 'application/json' },
      });
    }
    // Offline fallback for HTML
    return offlinePage();
  }
}

async function cacheFirst(request, cacheName, maxAge) {
  const cached = await caches.match(request);
  if (cached) {
    if (maxAge) {
      const ts = parseInt(cached.headers.get('sw-ts') || '0');
      if (ts && Date.now() - ts <= maxAge) return cached;
    } else {
      return cached;
    }
  }
  try {
    const resp = await fetch(request);
    if (resp && resp.status === 200) {
      const cache = await caches.open(cacheName);
      const clone = resp.clone();
      if (maxAge) {
        const h = new Headers(clone.headers);
        h.set('sw-ts', Date.now().toString());
        cache.put(request, new Response(clone.body, { status: 200, statusText: 'OK', headers: h }));
      } else {
        cache.put(request, clone);
      }
    }
    return resp;
  } catch (_) {
    if (cached) return cached; // serve stale
    return new Response('', { status: 504 });
  }
}

function offlinePage() {
  return new Response(`<!DOCTYPE html><html lang="fr"><head><meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Enchères — Hors ligne</title>
<style>
*{margin:0;padding:0;box-sizing:border-box}
body{background:#0b1120;color:#e2e8f0;font-family:'Outfit',system-ui,sans-serif;
  display:flex;align-items:center;justify-content:center;min-height:100vh;text-align:center;padding:2rem}
.wrap{max-width:400px}
h1{font-size:2.5rem;margin-bottom:.5rem}
p{color:#94a3b8;font-size:1rem;line-height:1.6;margin-bottom:1.5rem}
button{background:#3dd9b3;color:#0b1120;border:none;padding:.75rem 2rem;border-radius:8px;
  font-size:.9rem;font-weight:600;cursor:pointer;transition:transform .2s}
button:hover{transform:scale(1.05)}
</style></head><body>
<div class="wrap">
<h1>Hors ligne</h1>
<p>La salle des enchères n'est pas disponible sans connexion internet. Reconnectez-vous pour voir les enchères en direct.</p>
<button onclick="location.reload()">Réessayer</button>
</div></body></html>`, {
    status: 503,
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  });
}

// ─── Messages ───
self.addEventListener('message', (e) => {
  if (e.data?.type === 'SKIP_WAITING') self.skipWaiting();
});
