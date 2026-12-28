/* Service Worker — offline: מטמון קודם ל-shell, רשת ברקע לעדכונים */
const VERSION = '821';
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
  v('./css/theme-night.css'),
  v('./css/theme-line.css'),
  v('./js/vendor/dexie.min.js'),
  v('./js/vendor/chart.umd.min.js'),
  v('./js/app.js'),
  v('./js/version.js'),
  v('./js/db.js'),
  v('./js/utils.js'),
  v('./js/look.js'),
  v('./js/print-ink.js'),
  v('./js/calc.js'),
  v('./js/product-price-history.js'),
  v('./js/catalog-order.js'),
  v('./js/validators.js'),
  v('./js/manager-attention.js'),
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
  v('./js/chart-data.js'),
  v('./js/screens/home-charts.js'),
  v('./js/modal.js'),
  v('./js/undo-delete.js'),
  v('./js/ios-install.js'),
  v('./js/sw-register.js'),
  v('./js/update-quiet.js'),
  v('./js/workspaces.js'),
  v('./js/kitchen-db.js'),
  v('./js/screens/home.js'),
  v('./js/screens/home-cards.js'),
  v('./js/screens/home-plant.js'),
  v('./js/screens/login.js'),
  v('./js/print-frame.js'),
  v('./js/process-materials-math.js'),
  v('./js/process-materials.js'),
  v('./js/process-stock.js'),
  v('./js/auto-lots.js'),
  v('./js/planned-materials.js'),
  v('./js/day-materials.js'),
  v('./js/screens/day-materials-ui.js'),
  v('./js/finish-materials.js'),
  v('./js/screens/finish-materials-ui.js'),
  v('./js/late-materials.js'),
  v('./js/screens/late-materials-ui.js'),
  v('./js/screens/planned-materials-ui.js'),
  v('./js/ready-materials.js'),
  v('./js/screens/ready-materials-ui.js'),
  v('./js/trolleys.js'),
  v('./js/trace-chain.js'),
  v('./js/portion-resolve.js'),
  v('./js/recent-lots.js'),
  v('./js/screens/process-materials-ui.js'),
  v('./js/screens/supplier-sheet.js'),
  './icons/myfactory-192.png',
  './icons/myfactory-512.png',
  './icons/myfactory-maskable-512.png',
  './icons/myfactory-180.png',
];

/** שאר המסכים — יורדים ברקע אחרי שהאפליקציה עלתה */
const SCREENS = [
  v('./js/accounts-api.js'),
  v('./js/app-qr.js'),
  v('./js/audit.js'),
  v('./js/backup-folder-bridge.js'),
  v('./js/backup-folder-web.js'),
  v('./js/backup.js'),
  v('./js/baking-a4.js'),
  v('./js/baking-print.js'),
  v('./js/barcode-scan.js'),
  v('./js/batch-label.js'),
  v('./js/daily-plan-export.js'),
  v('./js/daily-work-plan.js'),
  v('./js/week-fill.js'),
  v('./js/screens/week-fill-ui.js'),
  v('./js/data-tables-export.js'),
  v('./js/docx-loader.js'),
  v('./js/download.js'),
  v('./js/export.js'),
  v('./js/finance-db.js'),
  v('./js/finance-import.js'),
  v('./js/finance-profit.js'),
  v('./js/google-sheets.js'),
  v('./js/haccp-db.js'),
  v('./js/haccp-print.js'),
  v('./js/import-flow.js'),
  v('./js/import.js'),
  v('./js/integrity.js'),
  v('./js/inventory-db.js'),
  v('./js/invoice-ai.js'),
  v('./js/invoice-match.js'),
  v('./js/invoice-scan-audit.js'),
  v('./js/invoice-scan-db.js'),
  v('./js/label-scan.js'),
  v('./js/lot-picker.js'),
  v('./js/material-label.js'),
  v('./js/lot-link.js'),
  v('./js/product-spec.js'),
  v('./js/pack-weight.js'),
  v('./js/lot-trace.js'),
  v('./js/material-groups.js'),
  v('./js/mock-recall.js'),
  v('./js/payroll-import.js'),
  v('./js/spec-scan.js'),
  v('./js/recipe-scan.js'),
  v('./js/pending-accounts.js'),
  v('./js/plant-db.js'),
  v('./js/plant-import.js'),
  v('./js/portion-ingredients.js'),
  v('./js/product-catalog-export.js'),
  v('./js/product-catalog.js'),
  v('./js/product-drag.js'),
  v('./js/product-packaging.js'),
  v('./js/pull-to-refresh.js'),
  v('./js/purchasing-db.js'),
  v('./js/ratio-print.js'),
  v('./js/product-sheet.js'),
  v('./js/binder.js'),
  v('./js/data-gaps.js'),
  v('./js/quick-fill.js'),
  v('./js/screens/quick-fill-ui.js'),
  v('./js/screens/photo-run.js'),
  v('./js/backup-reminder.js'),
  v('./js/product-copy.js'),
  v('./js/prep-guides.js'),
  v('./js/run-plan.js'),
  v('./js/screens/run-plan-ui.js'),
  v('./js/screens/prep-guides-ui.js'),
  v('./js/screens/product-copy-ui.js'),
  v('./js/audit-view.js'),
  v('./js/screens/data-entry.js'),
  v('./js/binder-print.js'),
  v('./js/screens/binder.js'),
  v('./js/recipe-book-a4.js'),
  v('./js/recipe-book-share.js'),
  v('./js/screens/recipe-book-share-ui.js'),
  v('./js/recipe-import.js'),
  v('./js/recipes-machines.js'),
  v('./js/recipes-portions.js'),
  v('./js/repair-supplier-links.js'),
  v('./js/report-overview.js'),
  v('./js/insights.js'),
  v('./js/true-cost.js'),
  v('./js/screens/true-cost-ui.js'),
  v('./js/screens/flow-work-ui.js'),
  v('./js/ai-insights.js'),
  v('./js/exec-report.js'),
  v('./js/exec-report-page.js'),
  v('./js/report-page-export.js'),
  v('./js/screens/accounts.js'),
  v('./js/screens/backup.js'),
  v('./js/screens/finance.js'),
  v('./js/screens/flow-checklists.js'),
  v('./js/screens/flow-setup.js'),
  v('./js/screens/haccp-measure.js'),
  v('./js/screens/haccp.js'),
  v('./js/screens/inventory.js'),
  v('./js/screens/invoice-scan.js'),
  v('./js/screens/label-burst.js'),
  v('./js/screens/spec-ui.js'),
  v('./js/screens/spec-batch.js'),
  v('./js/screens/recipe-scan-ui.js'),
  v('./js/screens/lots.js'),
  v('./js/screens/manager.js'),
  v('./js/screens/material-allergens-ui.js'),
  v('./js/screens/mock-recall-ui.js'),
  v('./js/screens/payroll-ui.js'),
  v('./js/screens/plant.js'),
  v('./js/stock-count.js'),
  v('./js/stock-count-export.js'),
  v('./js/screens/stock-count.js'),
  v('./js/screens/recipe-order.js'),
  v('./js/screens/split-material-ui.js'),
  v('./js/screens/process-flow-workspace.js'),
  v('./js/screens/process.js'),
  v('./js/screens/product-catalog.js'),
  v('./js/screens/production-log.js'),
  v('./js/screens/products.js'),
  v('./js/screens/recipe-kitchen.js'),
  v('./js/screens/recipes.js'),
  v('./js/screens/run-rows.js'),
  v('./js/screens/reports-overview.js'),
  v('./js/screens/insights-ui.js'),
  v('./js/screens/exec-report-ui.js'),
  v('./js/screens/reports.js'),
  v('./js/screens/stale-days-ui.js'),
  v('./js/portion-product-picker.js'),
  v('./js/screens/suppliers.js'),
  v('./js/screens/targets.js'),
  v('./js/screens/trace-report.js'),
  v('./js/screens/trial-balance-ui.js'),
  v('./js/screens/trolleys-ui.js'),
  v('./js/screens/work-procedures-ui.js'),
  v('./js/sheets-flow.js'),
  v('./js/supplier-import.js'),
  v('./js/sync/cloud-first.js'),
  v('./js/sync/leftovers.js'),
  v('./js/sync/viewer-mode.js'),
  v('./js/trial-balance-import.js'),
  v('./js/work-procedures.js'),
  v('./js/xlsx-loader.js'),
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(PRECACHE))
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
  if (event.data?.type === 'SAVE_SCREENS') event.waitUntil(saveScreens());
});

async function saveScreens() {
  const cache = await caches.open(CACHE);
  for (const path of SCREENS) {
    if (await cache.match(path)) continue;
    try {
      const request = new Request(path);
      await putInCache(request, await fetch(request));
    } catch {
      return; // אין רשת — בפעם הבאה
    }
  }
}

/** אחרי פרסום השרת מחזיר קובץ חדש גם לכתובת הישנה. לא שומרים אותו בשם הגרסה הישנה. */
async function isOtherVersion(url, response) {
  const asked = url.searchParams.get('v');
  if (!asked || !url.pathname.endsWith('.js') || url.pathname.includes('/vendor/')) return false;
  const inside = (await response.clone().text()).match(/\.js\?v=(\d+)/);
  return !!inside && inside[1] !== asked;
}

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
  if (await isOtherVersion(url, response)) return;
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
