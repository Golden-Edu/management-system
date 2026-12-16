/**
 * ==============================================================================
 * GOLDEN ERP SYSTEM - CANTEEN POS DEDICATED SERVICE WORKER (V2.3 HARDENED)
 * File: frontend/sw.js (Strictly Scoped to Canteen POS Offline Mode Only)
 * ==============================================================================
 */

const CACHE_NAME = 'golden-canteen-pos-v2.3.2';

// 💡 Canteen POS အော့ဖ်လိုင်းအသုံးပြုရန် မဖြစ်မနေ လိုအပ်သော တည်ငြိမ်ဖိုင်များ
const PRECACHE_ASSETS = [
  './canteen-pos.html',
  './css/tailwind.min.css',
  './css/fontawesome.min.css',
  './css/theme.css',
  './webfonts/fa-solid-900.woff2',
  './webfonts/fa-regular-400.woff2',
  './webfonts/fa-brands-400.woff2',
  './webfonts/fa-v4compatibility.woff2',
  './js/core/config.js',
  './js/core/utils.js',
  './js/core/api.js',
  './components/canteen-dashboard.html',
  './components/canteen-purchases.html',
  './components/canteen-modals.html',
  './js/modules/canteen/canteen-db.js',
  './js/modules/canteen/canteen-state.js',
  './js/modules/canteen/canteen-pos.js',
  './js/modules/canteen/canteen-inventory.js',
  './js/modules/canteen/canteen-waste.js',
  './js/modules/canteen/canteen-closing.js'
];

async function cleanRedirectResponse(response) {
  if (!response || !response.redirected) return response;
  const body = await response.blob();
  return new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers: new Headers(response.headers)
  });
}

// ------------------------------------------------------------------------------
// 1. INSTALL LIFECYCLE (PRE-CACHE ESSENTIAL ASSETS)
// ------------------------------------------------------------------------------
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return Promise.all(
        PRECACHE_ASSETS.map(async (asset) => {
          try {
            const res = await fetch(asset, { redirect: 'follow', cache: 'no-cache' });
            if (res && res.status === 200) {
              const cleanRes = await cleanRedirectResponse(res);
              await cache.put(asset, cleanRes);
            } else {
              console.warn('[SW] Precache skipped (non-200):', asset, res ? res.status : 'no-response');
            }
          } catch (err) {
            console.warn('[SW] Precache fetch error:', asset, err && err.message ? err.message : err);
          }
        })
      );
    }).then(() => self.skipWaiting())
  );
});

// ------------------------------------------------------------------------------
// 2. ACTIVATE LIFECYCLE (AUTO-PURGE STALE CACHES)
// ------------------------------------------------------------------------------
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((cacheNames) => {
      return Promise.all(
        cacheNames.map((name) => {
          if (name !== CACHE_NAME && name.startsWith('golden-canteen-pos-')) {
            console.log('[SW] Purging outdated cache:', name);
            return caches.delete(name);
          }
        })
      );
    }).then(() => self.clients.claim())
  );
});

// ------------------------------------------------------------------------------
// 3. FETCH INTERCEPTOR (OFFLINE FALLBACK & BYPASS FOR MAIN ERP/APIS)
// ------------------------------------------------------------------------------
self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (!request.url.startsWith('http')) return;

  const url = new URL(request.url);

  // 🛡️ DO NOT INTERCEPT API Calls (Supabase Edge Functions / Cloud APIs)
  if (
    request.method !== 'GET' ||
    url.pathname.includes('/functions/v1/api') ||
    url.hostname.includes('supabase.co') ||
    url.hostname.includes('workers.dev') ||
    url.searchParams.has('action')
  ) {
    return;
  }

  const pathname = url.pathname.toLowerCase();

  // 🎯 Navigation Requests: Strictly fallback for canteen-pos.html only
  if (request.mode === 'navigate') {
    if (!pathname.includes('canteen-pos')) {
      return; // Main ERP and PM Cashier pass through directly
    }

    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE_NAME);
        try {
          const networkResponse = await fetch(request.url, { redirect: 'follow' });
          if (networkResponse && networkResponse.status === 200) {
            const cleanRes = await cleanRedirectResponse(networkResponse);
            cache.put('./canteen-pos.html', cleanRes.clone()).catch(() => { });
            return cleanRes;
          }
        } catch (netErr) { }

        const posMatch = (await cache.match('./canteen-pos.html', { ignoreSearch: true })) ||
          (await cache.match('/canteen-pos.html', { ignoreSearch: true })) ||
          (await cache.match(request, { ignoreSearch: true }));

        if (posMatch) return await cleanRedirectResponse(posMatch);
        return new Response('Offline - Canteen POS shell not cached yet', { status: 503 });
      })()
    );
    return;
  }

  // 🎯 Static POS Assets: Stale-While-Revalidate with Pre-cache
  const isPosAsset = pathname.includes('/canteen') ||
    pathname.includes('/modules/canteen/') ||
    pathname.includes('/components/') ||
    pathname.includes('/css/') ||
    pathname.includes('/webfonts/') ||
    pathname.endsWith('/config.js') ||
    pathname.endsWith('/utils.js') ||
    pathname.endsWith('/api.js');

  if (!isPosAsset) return;

  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      const cachedResponse = await cache.match(request, { ignoreSearch: true });

      const fetchPromise = fetch(request, { redirect: 'follow' })
        .then(async (networkResponse) => {
          if (networkResponse && networkResponse.status === 200) {
            const cleanRes = await cleanRedirectResponse(networkResponse);
            cache.put(request, cleanRes.clone()).catch(() => { });
            return cleanRes;
          }
          return networkResponse;
        })
        .catch(() => null);

      if (cachedResponse) {
        event.waitUntil(fetchPromise);
        return await cleanRedirectResponse(cachedResponse);
      }

      return (await fetchPromise) || new Response('', { status: 503 });
    })()
  );
});

// Support instant update message from client
self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});
