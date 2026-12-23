import { initDB, runDeferredDbMaintenance } from './db.js?v=761';
import { renderHome, homeMeta } from './screens/home.js?v=761';
import { getSavedWorkspace, saveWorkspace, WORKSPACES, MANAGER_TAB_KEY } from './workspaces.js?v=761';
import { initIOSInstallPrompt } from './ios-install.js?v=761';
import { initNetworkCheck } from './network.js?v=761';
import { registerServiceWorker } from './sw-register.js?v=761';
import { APP_VERSION } from './version.js?v=761';
import { showToast } from './utils.js?v=761';
import { finishDeleteNow } from './undo-delete.js?v=761';
import { loadCatalogOrder } from './catalog-order.js?v=761';
import { getCurrentUserRole, getCurrentWorkspaceAccess, isCurrentUserReadOnly, signOut } from './auth.js?v=761';
import { allowedWorkspaces, canAccessWorkspace, PERMISSION_DENIED_MESSAGE } from './permissions.js?v=761';
import './modal.js?v=761';
import { applyLook, bindLookSwitch, decorateNavIcons } from './look.js?v=761';
import { installErrorReporter } from './error-reporter.js?v=761';

installErrorReporter();

function lazyScreen(loader) {
  let resolved = null;
  let inflight = null;
  return {
    async resolve() {
      if (resolved) return resolved;
      if (!inflight) {
        inflight = loader().then((mod) => {
          resolved = mod;
          return mod;
        });
      }
      return inflight;
    },
  };
}

async function resolveScreen(entry) {
  if (!entry) return null;
  if (typeof entry.resolve === 'function') return entry.resolve();
  return entry;
}

const PRODUCTION_SCREENS = {
  home: { render: renderHome, meta: homeMeta },
  process: lazyScreen(async () => {
    const m = await import('./screens/process.js?v=761');
    return { render: m.renderProductFlowsScreen, meta: m.processMeta };
  }),
  materials: lazyScreen(async () => {
    const m = await import('./screens/process.js?v=761');
    return { render: m.renderMaterialFlowsScreen, meta: m.materialsMeta };
  }),
  products: lazyScreen(async () => {
    const m = await import('./screens/products.js?v=761');
    return { render: m.renderProducts, meta: m.productsMeta };
  }),
  reports: lazyScreen(async () => {
    const m = await import('./screens/reports.js?v=761');
    return { render: m.renderReports, meta: m.reportsMeta };
  }),
  dataEntry: lazyScreen(async () => {
    const m = await import('./screens/data-entry.js?v=761');
    return { render: m.renderDataEntry, meta: m.dataEntryMeta };
  }),
  backup: lazyScreen(async () => {
    const m = await import('./screens/backup.js?v=761');
    return {
      render: (container) => m.renderBackup(container, { navigate, openFinance: openFinanceScreen }),
      meta: m.backupMeta,
    };
  }),
};

const WORKSPACE_SCREENS = {
  production: PRODUCTION_SCREENS,
  suppliers: {
    suppliers: lazyScreen(async () => {
      const m = await import('./screens/suppliers.js?v=761');
      return { render: m.renderSuppliers, meta: m.suppliersMeta };
    }),
  },
  recipes: {
    recipes: lazyScreen(async () => {
      const m = await import('./screens/recipes.js?v=761');
      return { render: m.renderRecipes, meta: m.recipesMeta };
    }),
  },
  manager: {
    manager: lazyScreen(async () => {
      const m = await import('./screens/manager.js?v=761');
      return { render: m.renderManager, meta: m.managerMeta };
    }),
  },
  haccp: {
    haccp: lazyScreen(async () => {
      const m = await import('./screens/haccp.js?v=761');
      return { render: m.renderHaccp, meta: m.haccpMeta };
    }),
  },
  accounts: {
    accounts: lazyScreen(async () => {
      const m = await import('./screens/accounts.js?v=761');
      return { render: m.renderAccounts, meta: m.accountsMeta };
    }),
  },
  lots: {
    lots: lazyScreen(async () => {
      const m = await import('./screens/lots.js?v=761');
      return { render: m.renderLots, meta: m.lotsMeta };
    }),
  },
  inventory: {
    inventory: lazyScreen(async () => {
      const m = await import('./screens/inventory.js?v=761');
      return { render: m.renderInventory, meta: m.inventoryMeta };
    }),
  },
  productCatalog: {
    productCatalog: lazyScreen(async () => {
      const m = await import('./screens/product-catalog.js?v=761');
      return { render: m.renderProductCatalog, meta: m.productCatalogMeta };
    }),
  },
  binder: {
    binder: lazyScreen(async () => {
      const m = await import('./screens/binder.js?v=761');
      return { render: m.renderBinder, meta: m.binderMeta };
    }),
  },
  finance: {
    finance: lazyScreen(async () => {
      const m = await import('./screens/finance.js?v=761');
      return {
        render: (container) => m.renderFinance(container, { navigate, openBackup: openBackupScreen }),
        meta: m.financeMeta,
      };
    }),
  },
  plant: {
    plant: lazyScreen(async () => {
      const m = await import('./screens/plant.js?v=761');
      return { render: m.renderPlant, meta: m.plantMeta };
    }),
  },
};

let recipesNavReady = false;
let suppliersNavReady = false;

async function ensureWorkspaceNav(workspaceId) {
  if (workspaceId === 'recipes' && !recipesNavReady) {
    const { initRecipesSubNav } = await import('./screens/recipes.js?v=761');
    initRecipesSubNav();
    recipesNavReady = true;
  }
  if (workspaceId === 'suppliers' && !suppliersNavReady) {
    const { initSuppliersSubNav } = await import('./screens/suppliers.js?v=761');
    initSuppliersSubNav();
    suppliersNavReady = true;
  }
}

function prefetchCommonScreens() {
  const run = () => {
    import('./screens/process.js?v=761').catch(() => {});
    import('./screens/products.js?v=761').catch(() => {});
  };
  if (typeof requestIdleCallback === 'function') {
    requestIdleCallback(run, { timeout: 2500 });
  } else {
    setTimeout(run, 1200);
  }
}

let currentWorkspace = getSavedWorkspace();
let currentScreen = 'home';

function getActiveScreens() {
  return WORKSPACE_SCREENS[currentWorkspace] || PRODUCTION_SCREENS;
}

function updateWorkspaceChrome() {
  const bottomNav = document.querySelector('.bottom-nav');
  bottomNav?.classList.toggle('bottom-nav--hidden', currentWorkspace !== 'production');

  const recipesNav = document.getElementById('recipes-sub-nav');
  recipesNav?.classList.toggle('hidden', currentWorkspace !== 'recipes');
  document.getElementById('app')?.classList.toggle('has-recipes-sub-nav', currentWorkspace === 'recipes');

  const suppliersNav = document.getElementById('suppliers-sub-nav');
  suppliersNav?.classList.toggle('hidden', currentWorkspace !== 'suppliers');
  document.getElementById('app')?.classList.toggle('has-suppliers-sub-nav', currentWorkspace === 'suppliers');

  document.querySelectorAll('.workspace-menu-item').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.workspace === currentWorkspace);
  });
}

/** «צפייה בלבד»: פס קטן למעלה, והודעה ברורה כשמנסים לשמור. */
let viewerModeInstalled = false;
function applyViewerMode() {
  const readOnly = isCurrentUserReadOnly();
  document.body.classList.toggle('viewer-mode', readOnly);
  let banner = document.getElementById('viewer-banner');
  if (!readOnly) { banner?.remove(); return; }
  if (!banner) {
    banner = document.createElement('div');
    banner.id = 'viewer-banner';
    banner.className = 'viewer-banner';
    banner.textContent = '👁 צפייה בלבד — אפשר לראות הכל, אי אפשר לשנות';
    document.body.prepend(banner);
  }
  if (viewerModeInstalled) return;
  viewerModeInstalled = true;
  window.addEventListener('unhandledrejection', (event) => {
    const msg = String(event?.reason?.message || '');
    if (msg.startsWith('👁')) showToast(msg);
  });
}

function applyRolePermissionsToMenu() {
  const role = getCurrentUserRole();
  const access = getCurrentWorkspaceAccess();
  const allowed = new Set(allowedWorkspaces(role, access));
  document.querySelectorAll('.workspace-menu-item[data-workspace]').forEach((btn) => {
    btn.classList.toggle('hidden', !allowed.has(btn.dataset.workspace));
  });
}

let workspaceDrawerIgnoreCloseUntil = 0;
let workspaceMenuInitialized = false;

function syncWorkspaceDrawerChrome(isOpen) {
  const header = document.querySelector('.app-header');
  header?.classList.toggle('workspace-drawer-open', !!isOpen);
}

function closeWorkspaceDrawer() {
  const drawer = document.getElementById('workspace-drawer');
  const btn = document.getElementById('workspace-menu-btn');
  drawer?.classList.add('hidden');
  drawer?.setAttribute('aria-hidden', 'true');
  btn?.setAttribute('aria-expanded', 'false');
  syncWorkspaceDrawerChrome(false);
}

function openWorkspaceDrawer() {
  const drawer = document.getElementById('workspace-drawer');
  const btn = document.getElementById('workspace-menu-btn');
  if (!drawer) return;
  drawer.classList.remove('hidden');
  drawer.setAttribute('aria-hidden', 'false');
  btn?.setAttribute('aria-expanded', 'true');
  syncWorkspaceDrawerChrome(true);
  import('./plant-db.js?v=761')
    .then((mod) => mod.refreshPlantMenuHint())
    .catch(() => {});
  import('./pending-accounts.js?v=761')
    .then((mod) => mod.refreshPendingAccountsBadge())
    .catch(() => {});
  // מונע סגירה מיידית מאותו קליק/טאץ' (בעיקר במובייל)
  workspaceDrawerIgnoreCloseUntil = Date.now() + 400;
}

function toggleWorkspaceDrawer() {
  const drawer = document.getElementById('workspace-drawer');
  if (!drawer) return;
  if (drawer.classList.contains('hidden')) openWorkspaceDrawer();
  else closeWorkspaceDrawer();
}

function openBackupScreen() {
  return openSideScreen('backup');
}

/** מסך מהתפריט הצדדי שיושב בתוך «תיעוד יצור» */
export async function openSideScreen(screen) {
  closeWorkspaceDrawer();
  if (currentWorkspace !== 'production') {
    currentWorkspace = 'production';
    saveWorkspace('production');
    updateWorkspaceChrome();
  }
  await navigate(screen);
}

function openFinanceScreen() {
  closeWorkspaceDrawer();
  if (!canAccessWorkspace(getCurrentUserRole(), 'finance', getCurrentWorkspaceAccess())) {
    showToast(PERMISSION_DENIED_MESSAGE);
    return;
  }
  currentWorkspace = 'finance';
  saveWorkspace('finance');
  updateWorkspaceChrome();
  navigate('finance');
}

function initWorkspaceMenu() {
  if (workspaceMenuInitialized) return;
  workspaceMenuInitialized = true;

  document.getElementById('workspace-menu-btn')?.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    toggleWorkspaceDrawer();
  });

  document.getElementById('workspace-menu-data')?.addEventListener('click', (e) => {
    e.stopPropagation();
    openSideScreen('dataEntry');
  });
  document.getElementById('workspace-menu-backup')?.addEventListener('click', (e) => {
    e.stopPropagation();
    openBackupScreen();
  });

  bindLookSwitch(document.getElementById('look-switch'), () => {
    // הצבעים מתחלפים מיד בכל מסך; ציור מחדש רק בבית, בשביל הגרפים (במסך עריכה הוא היה מוחק מה שהוקלד)
    if (currentScreen === 'home') refreshCurrentScreen();
  });

  document.getElementById('workspace-menu-sign-out')?.addEventListener('click', async (e) => {
    e.stopPropagation();
    if (!confirm('להתנתק מהחשבון?')) return;
    await signOut();
    location.reload();
  });

  document.addEventListener('click', (e) => {
    if (Date.now() < workspaceDrawerIgnoreCloseUntil) return;
    const drawer = document.getElementById('workspace-drawer');
    const btn = document.getElementById('workspace-menu-btn');
    if (!drawer || drawer.classList.contains('hidden')) return;
    if (drawer.contains(e.target) || btn?.contains(e.target)) return;
    closeWorkspaceDrawer();
  });

  document.querySelectorAll('.workspace-menu-item[data-workspace]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const ws = btn.dataset.workspace;
      if (!WORKSPACES[ws]) return;
      if (!canAccessWorkspace(getCurrentUserRole(), ws, getCurrentWorkspaceAccess())) {
        showToast(PERMISSION_DENIED_MESSAGE);
        closeWorkspaceDrawer();
        return;
      }
      currentWorkspace = ws;
      saveWorkspace(ws);
      const managerTab = btn.dataset.managerTab;
      const main = document.getElementById('main-content');
      if (ws === 'manager') {
        if (managerTab) {
          try { sessionStorage.setItem(MANAGER_TAB_KEY, managerTab); } catch { /* ignore */ }
          if (main) main.dataset.managerTab = managerTab;
        } else if (main) {
          delete main.dataset.managerTab;
          try { sessionStorage.removeItem(MANAGER_TAB_KEY); } catch { /* ignore */ }
        }
      }
      updateWorkspaceChrome();
      closeWorkspaceDrawer();
      navigate(WORKSPACES[ws].defaultScreen);
    });
  });
}

async function navigate(screen) {
  if (!canAccessWorkspace(getCurrentUserRole(), currentWorkspace, getCurrentWorkspaceAccess())) {
    showToast(PERMISSION_DENIED_MESSAGE);
    currentWorkspace = 'production';
    saveWorkspace('production');
    updateWorkspaceChrome();
    return navigate(WORKSPACES.production.defaultScreen);
  }

  const SCREENS = getActiveScreens();
  if (!SCREENS[screen]) {
    const fallback = WORKSPACES[currentWorkspace]?.defaultScreen || 'home';
    if (SCREENS[fallback]) return navigate(fallback);
    return;
  }
  await finishDeleteNow();
  currentScreen = screen;
  await ensureWorkspaceNav(currentWorkspace);
  await loadCatalogOrder();

  const main = document.getElementById('main-content');
  const header = document.querySelector('.app-header');
  main.dataset.screen = screen; // לעיצוב לפי מסך (למשל תצוגה צפופה במוצרים)
  main.classList.toggle('home-screen', screen === 'home' && currentWorkspace === 'production');
  header?.classList.toggle('app-header--centered', screen === 'home' && currentWorkspace === 'production');
  // התנועה הקצרה בכניסה — פעם אחת, לא בכל רענון מהענן
  main.classList.toggle('home-enter', main.classList.contains('home-screen'));
  setTimeout(() => main.classList.remove('home-enter'), 2500);

  if (screen === 'home') {
    delete main.dataset.homeLogCategory;
    delete main.dataset.homeProductionList;
    delete main.dataset.view;
    delete main.dataset.runId;
    delete main.dataset.runProdDate;
    delete main.dataset.runProdDateRunId;
  } else {
    delete main.dataset.homeProductionList;
  }

  if (currentWorkspace === 'production') {
    document.querySelectorAll('.nav-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.screen === screen);
    });
  }

  main.innerHTML = '<p style="text-align:center;padding:40px;color:var(--text-muted)">טוען...</p>';
  const entry = await resolveScreen(SCREENS[screen]);
  if (!entry) return;
  const metaFn = entry.meta;
  const { title, subtitle } = typeof metaFn === 'function' ? metaFn() : (metaFn || {});
  document.getElementById('page-title').textContent = title;
  document.getElementById('page-subtitle').textContent = subtitle || '';

  await entry.render(main);
}

async function refreshCurrentScreen() {
  const SCREENS = getActiveScreens();
  const entry = await resolveScreen(SCREENS[currentScreen]);
  if (!entry) return;
  const main = document.getElementById('main-content');
  if (!main) return;
  await loadCatalogOrder();
  await entry.render(main);
}

document.querySelectorAll('.nav-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    if (currentWorkspace !== 'production') {
      currentWorkspace = 'production';
      saveWorkspace('production');
      updateWorkspaceChrome();
    }
    const main = document.getElementById('main-content');
    if (btn.dataset.screen === 'process' || btn.dataset.screen === 'materials') {
      delete main.dataset.view;
      delete main.dataset.runId;
      delete main.dataset.runProdDate;
      delete main.dataset.runProdDateRunId;
    }
    navigate(btn.dataset.screen);
  });
});

async function boot() {
  applyLook();
  decorateNavIcons();
  // לפני כל דבר שקורא מהמסד (רענון session קורא הגדרות) — אחרת Dexie נפתח בלי middleware הסנכרון
  try {
    const { installLiveSyncMiddleware } = await import('./supabase-sync.js?v=761');
    installLiveSyncMiddleware();
  } catch (err) {
    console.warn('live sync middleware early install', err);
  }
  const { getValidSession, completeOAuthRedirect } = await import('./auth.js?v=761');
  // חזרה מכניסה עם Google — מחליפים את הקוד ל-session לפני הבדיקה הרגילה
  const oauth = await completeOAuthRedirect().catch((err) => ({ error: err?.message || 'הכניסה עם Google נכשלה' }));
  const session = oauth?.error ? null : await getValidSession({ allowStale: true });
  if (!session) {
    const { renderLoginGate } = await import('./screens/login.js?v=761');
    renderLoginGate(() => startApp(), oauth?.error ? { notice: oauth.error } : {});
    return;
  }
  await startApp();
}

/** קישור מ-QR בספר המתכונים: ?recipe=<מזהה ענן> → פותח את המתכון בגרסה העדכנית */
async function openRecipeFromUrl() {
  const params = new URLSearchParams(location.search);
  const syncId = params.get('recipe');
  if (!syncId) return;
  params.delete('recipe');
  const rest = params.toString();
  history.replaceState(null, '', `${location.pathname}${rest ? `?${rest}` : ''}${location.hash}`);
  const { getMetaBySyncId } = await import('./sync/id-map.js?v=761');
  const meta = await getMetaBySyncId(syncId);
  if (!meta || meta.collection !== 'recipes' || meta.deletedAt) {
    showToast('המתכון לא נמצא במכשיר הזה — אולי עוד לא סונכרן');
    return;
  }
  const { requestOpenRecipe } = await import('./screens/recipes.js?v=761');
  requestOpenRecipe(Number(meta.localKey));
  await navigateToWorkspace('recipes', 'recipes');
}

/** קישור קבוע לטבלת הספקים: ?sheet=suppliers (למועדפים במחשב של המשרד) */
async function openSupplierSheetFromUrl() {
  if (new URLSearchParams(location.search).get('sheet') !== 'suppliers') return;
  if (!canAccessWorkspace(getCurrentUserRole(), 'suppliers', getCurrentWorkspaceAccess())) {
    showToast(PERMISSION_DENIED_MESSAGE);
    return;
  }
  const { openSupplierSheet } = await import('./screens/supplier-sheet.js?v=761');
  await openSupplierSheet();
}

async function startApp() {
  try {
    const versionEl = document.getElementById('app-version');
    if (versionEl) {
      versionEl.textContent = `גרסה ${APP_VERSION}`;
      versionEl.title = 'לחץ לבדיקת עדכון';
      versionEl.style.cursor = 'pointer';
      versionEl.addEventListener('click', async () => {
        const { forceAppUpdate } = await import('./sw-register.js?v=761');
        showToast('מעדכן...');
        await forceAppUpdate();
      });
      import('./sw-register.js?v=761').then(async ({ detectRemoteVersion }) => {
        const remote = await detectRemoteVersion();
        if (remote && remote !== APP_VERSION) {
          versionEl.textContent = `גרסה ${APP_VERSION} ← ${remote} זמין`;
          versionEl.style.color = '#dc2626';
          versionEl.style.fontWeight = '700';
        }
      }).catch(() => {});
    }

    initWorkspaceMenu();
    applyRolePermissionsToMenu();
    applyViewerMode();
    import('./pending-accounts.js?v=761')
      .then((mod) => {
        mod.refreshPendingAccountsBadge({ force: true });
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') mod.refreshPendingAccountsBadge();
        });
      })
      .catch(() => {});
    if (!canAccessWorkspace(getCurrentUserRole(), currentWorkspace, getCurrentWorkspaceAccess())) {
      currentWorkspace = 'production';
      saveWorkspace('production');
    }
    updateWorkspaceChrome();

    const {
      installLiveSyncMiddleware,
      ensureLiveSyncMiddlewareActive,
      startLiveSync,
      ensureLiveSyncDefaults,
      onLiveSyncStatus,
      armReaderSync,
    } = await import('./supabase-sync.js?v=761');
    armReaderSync(getCurrentUserRole());
    onLiveSyncStatus((patch) => {
      const statusEl = document.getElementById('sync-status');
      if (statusEl && patch?.readerPhase) {
        statusEl.hidden = !patch.message;
        statusEl.textContent = patch.message || '';
        statusEl.dataset.phase = patch.readerPhase;
      }
      if (!patch?.applied || currentScreen !== 'home' || currentWorkspace !== 'production') return;
      const main = document.getElementById('main-content');
      if (!main || main.dataset.syncRefresh === '1') return;
      main.dataset.syncRefresh = '1';
      renderHome(main).finally(() => { delete main.dataset.syncRefresh; });
    });
    // Dexie middleware must be registered before db.open() — ואם המסד כבר נפתח (רענון session
    // ברקע קרא הגדרות), פותחים מחדש כדי שהשמירות ייכנסו לתור הסנכרון
    installLiveSyncMiddleware();
    await ensureLiveSyncMiddlewareActive();

    await initDB();
    await ensureLiveSyncDefaults();

    const { initAutoBackupSystem, promptRestoreIfNeeded } = await import('./backup-service.js?v=761');
    initAutoBackupSystem();
    await promptRestoreIfNeeded(navigate);

    const main = document.getElementById('main-content');
    const savedManagerTab = sessionStorage.getItem(MANAGER_TAB_KEY);
    if (savedManagerTab) {
      main.dataset.managerTab = savedManagerTab;
      sessionStorage.removeItem(MANAGER_TAB_KEY);
    }

    const ws = WORKSPACES[currentWorkspace] || WORKSPACES.production;
    await navigate(ws.defaultScreen);
    openRecipeFromUrl().catch((err) => console.warn('recipe link', err));
    openSupplierSheetFromUrl().catch((err) => console.warn('supplier sheet link', err));
    startLiveSync().catch((err) => console.warn('live sync start', err));
    const { installPullToRefresh } = await import('./pull-to-refresh.js?v=761');
    installPullToRefresh({
      scroller: document.getElementById('main-content'),
      surface: document.getElementById('app'),
      onRefresh: async () => {
        const { runManualLiveSync, formatManualLiveSyncToast } = await import('./supabase-sync.js?v=761');
        try {
          const result = await runManualLiveSync();
          showToast(formatManualLiveSyncToast(result));
          await refreshCurrentScreen();
          return { message: 'עודכן' };
        } catch (err) {
          showToast(err.message || 'הסנכרון נכשל');
          throw err;
        }
      },
    });
    initIOSInstallPrompt();
    initNetworkCheck();
    prefetchCommonScreens();
    runDeferredDbMaintenance().catch((err) => console.warn('db maintenance', err));
    registerServiceWorker().catch((err) => console.warn('sw register', err));
  } catch (err) {
    console.error(err);
    const standalone = window.matchMedia('(display-mode: standalone)').matches
      || window.navigator.standalone;
    const offlineHint = standalone
      ? '<p style="font-size:0.85rem;color:var(--text-muted);margin-top:8px">הנתונים על המכשיר — נסה לרענן. אם לא עוזר, פתח פעם אחת עם אינטרנט ואז שוב מהאייקון.</p>'
      : (navigator.onLine === false
        ? '<p style="font-size:0.85rem;color:var(--text-muted);margin-top:8px">אין אינטרנט — התקן מהאייקון במסך הבית לעבודה בלי Mac.</p>'
        : '');
    document.getElementById('main-content').innerHTML = `
      <div class="card" style="border:2px solid var(--danger)">
        <div class="card-title">שגיאה בטעינה</div>
        <p style="font-size:0.9rem;line-height:1.5;margin-bottom:12px">${err.message || err}</p>
        ${offlineHint}
        <button class="btn btn-primary" onclick="location.reload()">רענן דף</button>
      </div>`;
  }
}

boot();

export { navigate, navigateToWorkspace };

async function navigateToWorkspace(workspaceId, screen) {
  if (!WORKSPACES[workspaceId]) return;
  if (!canAccessWorkspace(getCurrentUserRole(), workspaceId, getCurrentWorkspaceAccess())) {
    showToast(PERMISSION_DENIED_MESSAGE);
    return;
  }
  currentWorkspace = workspaceId;
  saveWorkspace(workspaceId);
  updateWorkspaceChrome();
  closeWorkspaceDrawer();
  await navigate(screen || WORKSPACES[workspaceId].defaultScreen);
}
