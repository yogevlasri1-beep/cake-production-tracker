/* Service Worker — offline: מטמון קודם ל-shell, רשת ברקע לעדכונים */
const VERSION = '697';
const CACHE = `yitzur-v${VERSION}`;

function v(path) {
  return /\.(js|css)$/i.test(path) ? `${path}?v=${VERSION}` : path;
}

const PRECACHE = [
  './',
  './index.html',
  './manifest.json',
  v('./css/styles.css'),
  v('./css/theme-sky.css'),
  v('./js/vendor/dexie.min.js'),
  v('./js/vendor/chart.umd.min.js'),
  v('./js/app.js'),
  v('./js/version.js'),
  v('./js/db.js'),
  v('./js/utils.js'),
  v('./js/calc.js'),
  v('./js/catalog-order.js'),
  v('./js/validators.js'),
  v('./js/network.js'),
  v('./js/backup-service.js'),
  v('./js/backup-guard.js'),
  v('./js/supabase-backup.js'),
  v('./js/supabase-sync.js'),
  v('./js/order-reminder.js'),
  v('./js/auth.js'),
  v('./js/fetch-timeout.js'),
  v('./js/permissions.js'),
  v('./js/sync/collections.js'),
  v('./js/sync/restore-lock.js'),
  v('./js/sync/catalog-identity.js'),
  v('./js/sync/category-groups-repair.js'),
  v('./js/sync/recipe-catalog-repair.js'),
  v('./js/data-health.js'),
  v('./js/error-reporter.js'),
  v('./js/sync/id-map.js'),
  v('./js/sync/nested-refs.js'),
  v('./js/sync/merge-concurrent.js'),
  v('./js/sync/remote-race.js'),
  v('./js/sync/realtime.js'),
  v('./js/chart.js'),
  v('./js/modal.js'),
  v('./js/ios-install.js'),
  v('./js/sw-register.js'),
  v('./js/workspaces.js'),
  v('./js/kitchen-db.js'),
  v('./js/screens/home.js'),
  v('./js/screens/home-cards.js'),
  v('./js/screens/login.js'),
  v('./js/process-materials-math.js'),
  v('./js/process-materials.js'),
  v('./js/trolleys.js'),
  v('./js/trace-chain.js'),
  v('./js/portion-resolve.js'),
  v('./js/recent-lots.js'),
  v('./js/screens/process-materials-ui.js'),
  v('./js/screens/supplier-sheet.js'),
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(PRECACHE))
      .then(() => self.skipWaiting())
      .catch((err) => console.warn('SW precache partial fail', err))
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') self.skipWaiting();
});

function cacheKey(url) {
  const u = new URL(url);
  if (/\.(js|css)$/i.test(u.pathname)) {
    const ver = u.searchParams.get('v');
    u.search = ver ? `?v=${ver}` : '';
  } else {
    u.search = '';
  }
  return u.toString();
}

async function matchCached(request) {
  let hit = await caches.match(request);
  if (hit) return hit;
  return caches.match(cacheKey(request.url));
}

async function putInCache(request, response) {
  if (!response.ok || response.type !== 'basic') return;
  const url = new URL(request.url);
  const path = url.pathname;
  if (request.mode === 'navigate') return;
  if (path.endsWith('index.html') || path.endsWith('version.js') || path.endsWith('sw.js')) return;
  const cache = await caches.open(CACHE);
  await cache.put(cacheKey(request.url), response.clone());
}

function isAppShellRequest(request, url) {
  if (request.mode === 'navigate') return true;
  const path = url.pathname;
  return /\.(js|css|json|png|webp|svg|woff2?)$/i.test(path)
    || path.endsWith('/')
    || path.endsWith('/index.html');
}

async function refreshInBackground(request) {
  try {
    const response = await fetch(request);
    await putInCache(request, response);
  } catch {
    /* offline — ignore */
  }
}

function mustNetworkFirst(request, url) {
  if (request.mode === 'navigate') return true;
  const path = url.pathname;
  if (path.endsWith('index.html') || path.endsWith('/') || path.endsWith('sw.js')) return true;
  if (path.endsWith('version.js')) return true;
  if (isVersionedAsset(url)) return false;
  if (/\.(js|css)$/i.test(path)) return true;
  if (url.searchParams.has('_') || url.searchParams.has('check') || url.searchParams.has('gate')
    || url.searchParams.has('bust') || url.searchParams.has('t')) return true;
  return false;
}

function isVersionedAsset(url) {
  return url.searchParams.has('v') && /\.(js|css)$/i.test(url.pathname);
}

async function cacheFirst(request) {
  const cached = await matchCached(request);
  if (cached) {
    refreshInBackground(request);
    return cached;
  }
  const response = await fetch(request);
  await putInCache(request, response);
  return response;
}

async function networkFirst(request) {
  try {
    const response = await fetch(request);
    await putInCache(request, response);
    return response;
  } catch {
    const cached = await matchCached(request);
    if (cached) return cached;
    throw new Error('offline');
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith(
    (async () => {
      try {
        if (mustNetworkFirst(request, url)) {
          return await networkFirst(request);
        }
        if (isVersionedAsset(url) || isAppShellRequest(request, url)) {
          return await cacheFirst(request);
        }
        return await networkFirst(request);
      } catch {
        if (request.mode === 'navigate') {
          const page = await caches.match('./index.html') || await caches.match('./');
          if (page) return page;
        }
        const path = url.pathname;
        if (/\.(js|css|json|png|webp|svg)$/i.test(path)) {
          const bare = await caches.match(`${url.origin}${path}`);
          if (bare) return bare;
        }
        return new Response('Offline', {
          status: 503,
          statusText: 'Offline',
          headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        });
      }
    })()
  );
});
