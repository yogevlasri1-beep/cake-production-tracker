/**
 * Continuous multi-device sync: IndexedDB ↔ Supabase sync_* tables.
 * Last-write-wins by updated_at. Soft-delete via deleted_at.
 */
import { db, getSetting, setSetting, idsEqual, idKey, mapGetById } from './db.js?v=821';
import {
  getSupabaseBackupConfig,
  saveSupabaseBackupConfig,
  buildSupabaseRestUrl,
  buildSupabaseHeaders,
  resolveSupabaseUserAccessToken,
  getOrCreateDeviceId,
  BACKUP_SCOPE_ID,
} from './supabase-backup.js?v=821';
import {
  COLLECTION_TABLE,
  COLLECTION_FKS,
  ARRAY_FKS,
  POLYMORPHIC_FKS,
  KITCHEN_ID,
  isSyncCollection,
  orderedCollections,
  shouldApplyRemote,
  rowFingerprint,
  rowDedupeFingerprint,
  catalogMatchKey,
  buildCatalogNameMaps,
  isSharedFlowName,
  supplierCategoryRoleKey,
  supplierCategoryCanonicalName,
  OWNED_CHILD_COLLECTIONS,
  FLOW_TEMPLATE_PURGE_COLLECTIONS,
  shouldRetargetChildOnParentDedupe,
  FINANCE_COLLECTIONS,
} from './sync/collections.js?v=821';
import { canAccessWorkspace } from './permissions.js?v=821';
import {
  applyCloudFirstToCloudRow,
  canUploadLocalDatabase,
  CLOUD_CUTOVER_KEY,
  CLOUD_RESTORE_KEY,
  CLOUD_RESTORE_PULL_VERSION,
  cloudCutoverMarkerPresent,
  cloudRestoreMarkerPresent,
  cutoverRowUpdatedAt,
  isCloudFirstEnabled,
  isCutoverDevice,
  planLiveSyncAlwaysOn,
  planLiveSyncTick,
  planRestoreBackupReplaceCloud,
  FLUSH_DEBOUNCE_MS,
  FULL_PULL_INTERVAL_MS,
  planCatchUpPull,
  HIDDEN_PULL_INTERVAL_MS,
  PRODUCTION_PULL_INTERVAL_MS,
  RECENT_PRODUCTION_MIN_GAP_MS,
  planManualLiveSync,
  planPullToRefresh,
  formatManualLiveSyncToast,
  planReaderSync,
  planReaderQueueSend,
  planReaderCloudWrite,
  formatReaderSyncStatus,
  planReaderBlockedDanger,
  planReleaseStaleHoldPulls,
  planProductionLabelPush,
  toCloudUpdatedAt,
  localDatabaseHasRecords,
  entriesWithLocalProducts,
  pickProductionProductId,
  planAdoptCloudFirst,
  planAppendOnlyPush,
  planCloudJoin,
  planRestoreJoin,
  planCutoverSnapshot,
  planDemoteForeignCutover,
  planProductionHistoryPull,
  planProductionHistoryUpload,
  planRecentProductionRepush,
  PRODUCTION_HISTORY_COLLECTIONS,
  PRODUCTION_HISTORY_REV_KEY,
  PRODUCTION_LABEL_VERSION,
  PRODUCTION_PULL_VERSION,
  PRODUCTION_REPUSH_VERSION,
  productionHistoryMarkerAt,
  recentProductionDateFloor,
  recentProductionPullSince,
  localISODate,
  shouldRepushRecentProductionRow,
  cloudUpdatedAtForSentHistory,
  mergeCatalogRecord,
  APPEND_ONLY_COLLECTIONS,
} from './sync/cloud-first.js?v=821';
import {
  STABLE_CATALOG_COLLECTIONS,
  buildStableIdIndexFromCloud,
  lookupStableCloudId,
  claimStableCloudId,
} from './sync/catalog-identity.js?v=821';
import {
  planMissingCategoryGroupRestore,
  planKnownCategoryGroupRenames,
  localCategoriesForGroupChildren,
  shouldReplaceGroupName,
} from './sync/category-groups-repair.js?v=821';
import {
  RESTORED_RECIPE_CATEGORIES,
  planMissingRecipeCategoryRestore,
  planMissingRecipeGroupRestore,
  planRecipeCategoryTwinRetarget,
  planEnsureLiveRestoredRecipeCatalog,
  planRecipeLocalCategoryRemap,
  planAssignLocalRecipesToRestoredCategories,
  planRecipeCategoryHomeRemap,
  planExtraLocalRecipeCatalogRows,
} from './sync/recipe-catalog-repair.js?v=821';
import {
  RESTORE_LOCK_KEY,
  RESTORE_LOCK_GRACE_MS,
  HEARTBEAT_INTERVAL_MS,
  deviceHeartbeatKey,
  planRestoreLockAcquire,
  planRestoreLockRelease,
  planLiveSyncDuringRestoreLock,
  otherDeviceWroteAfterLock,
  latestOtherDeviceAt,
  cloudTableWipePath,
} from './sync/restore-lock.js?v=821';
import {
  ensureSyncId,
  getMetaByLocal,
  getMetaBySyncId,
  localKeyOf,
  markMetaDeleted,
  remapFksToLocalIds,
  remapFksToSyncIds,
  relinkLocalRefs,
  createCloudRowRelinker,
  upsertMeta,
} from './sync/id-map.js?v=821';
import { mergeConcurrentRow, sameValue } from './sync/merge-concurrent.js?v=821';
import { shouldRescueDeferredUpsert, shouldDeferRemoteRaceOp, shouldRepushUnsyncedLogRow, UNSYNCED_LOG_REPUSH_VERSION, uniqueDeferredOps, shouldRunProductionSelfCheck } from './sync/remote-race.js?v=821';
import { reportClientError } from './error-reporter.js?v=821';
import { createRealtimeDoorbell } from './sync/realtime.js?v=821';
import { repairRecipeProductLinksFromComposition, ensureRoleSupplierCategories, inferRawMaterialSupplierRole, coerceSupplierNumericFks, reconcileRawMaterialPricesFromHistory } from './kitchen-db.js?v=821';
import {
  AUTH_RECONNECT_MESSAGE,
  AUTH_OFFLINE_MESSAGE,
  isTransientAuthError,
  forceRefreshSession,
  getCurrentUserRole,
  getCurrentWorkspaceAccess,
  isCurrentUserReadOnly,
} from './auth.js?v=821';
import { shouldBlockViewerWrite, VIEWER_WRITE_MESSAGE } from './sync/viewer-mode.js?v=821';
import { diffLocalToCloud, classifyLeftover, leftoverRowLabel, leftoverCollectionLabel, LEFTOVER_KIND_TEXT } from './sync/leftovers.js?v=821';
import { fetchWithTimeout, SYNC_FETCH_TIMEOUT_MS } from './fetch-timeout.js?v=821';

const LIVE_SYNC_SETTINGS = 'liveSync';
const DEFAULT_LIVE = {
  enabled: true,
  /** כבוי עד יום המעבר. כשדולק — הענן מנצח, ומכשיר ריק לא מעלה. */
  cloudFirst: false,
  cutoverDevice: false,
  lastPullAt: null,
  lastPushAt: null,
  lastError: null,
  lastErrorKind: null,
  seedDone: false,
  dedupeDone: false,
  dedupeVersion: 0,
  repairVersion: 0,
  pendingCount: 0,
  /** After a JSON restore: do not pull until the restored copy is uploaded. */
  holdPulls: false,
};

/**
 * ממיין הודעת שגיאת סנכרון להודעה ידידותית בעברית.
 * kind: pending | rejected | rls | auth | network | other
 */
export function classifyLiveSyncError(err) {
  const raw = String(err?.message || err || '').trim();
  const lower = raw.toLowerCase();
  if (!raw) return { kind: null, message: null, technical: null };

  if (/pending|ממתין לאישור/.test(lower) || /status['":\s]*pending/.test(lower)) {
    return {
      kind: 'pending',
      message: 'החשבון ממתין לאישור מנהל — עד אז הסנכרון לענן חסום. בקש ממנהל לאשר בעמדת חשבונות.',
      technical: raw,
    };
  }
  if (/rejected|נדחה/.test(lower)) {
    return {
      kind: 'rejected',
      message: 'החשבון נדחה — אין הרשאת סנכרון. פנה למנהל המערכת.',
      technical: raw,
    };
  }
  if (
    /jwt expired|invalid jwt|pgrst301|token.*expired/i.test(raw)
    || /\b401\b/.test(raw)
    || raw === AUTH_RECONNECT_MESSAGE
  ) {
    return {
      kind: 'auth',
      message: AUTH_RECONNECT_MESSAGE,
      technical: raw,
    };
  }
  if (
    /row-level security|rls|permission denied|not authorized|42501/i.test(raw)
    || (/\b403\b/.test(raw) && /supabase/i.test(raw))
  ) {
    return {
      kind: 'rls',
      message: 'אין הרשאת כתיבה לענן (משתמש לא מאושר או הרשאה חסרה). אם החשבון חדש — המתן לאישור מנהל בעמדת חשבונות.',
      technical: raw,
    };
  }
  if (/failed to fetch|networkerror|net::|offline|timeout|econnrefused|load failed|אין חיבור/i.test(raw)
      || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
    return {
      kind: 'network',
      message: `${AUTH_OFFLINE_MESSAGE} — הסנכרון ינסה שוב כשהרשת תחזור.`,
      technical: raw,
    };
  }
  return {
    kind: 'other',
    message: raw.replace(/^Supabase:\s*/i, '') || 'שגיאת סנכרון',
    technical: raw,
  };
}

export function formatLiveSyncErrorForUi(live) {
  if (!live?.lastError && !live?.lastErrorKind) return '';
  if (live.lastErrorKind === 'auth') return AUTH_RECONNECT_MESSAGE;
  const classified = classifyLiveSyncError(live.lastError || live.lastErrorKind);
  if (classified.kind && classified.kind !== 'other') return classified.message;
  if (live.lastErrorKind === 'pending') {
    return classifyLiveSyncError('pending').message;
  }
  return classified.message || String(live.lastError || '');
}

/**
 * Bump when rowFingerprint / rowDedupeFingerprint rules change so devices re-run local dedupe.
 * v17: rebalance materials/suppliers wrongly dumped into אריזות back to חומ״ג/ניקיון.
 * v18: coerce string FKs + unassigned-material fingerprint includes category.
 * v19: after Nov 11 duplicate re-seed — drop extra local copies of products/runs.
 * v20: do not merge a duplicate flow's steps/links onto the survivor (that doubled flow contents).
 * v21: collapse production entries that only differ by a duplicate product id / leftover name.
 * v22: match restored flows by category name.
 * v23: named flows (not «ברירת מחדל») merge by name even if the category was remapped to אחר.
 * v24: supplier/material fingerprints keep UUID FKs (Number(uuid) was NaN and collapsed categories).
 */
const DEDUPE_VERSION = 24;

/**
 * Bump to force one full re-pull on every device. Needed after a bug wrote bad
 * foreign keys locally: the cloud rows are correct, so a full pull repairs them.
 * v3 also re-pushes polymorphic FKs that were uploaded as raw local numerics.
 * v7: new devices seeded empty supplier-category defaults that diverged from cloud names.
 * v8: after cloud SQL cleanup of seed categories — full re-pull + material cross-category dedupe.
 * v9: merge «חומרי גלם»/«חומרי גלם יבשים» + re-pull after unique packaging/cleaning indexes.
 * v10: coerce string FKs + reconcile unitPrice from price history after pull.
 * v11: paginate pulls — PostgREST silently capped each table at 1000 rows, so a
 * new computer could keep lastPullAt and never receive the rest of the catalog.
 * v12: timestamps and the pull cursor now follow the server clock. Rows that an
 * earlier device-clock mismatch made other devices skip are recovered by one full pull.
 * v13: pull tombstones from the Nov 11 duplicate re-upload of the yitzur backup.
 * v14: restore product↔flow links and portion lists from the Nov 9 backup; drop local extras.
 * v15: remap productionRuns.categoryIds / categoryGroupId so תיעוד ייצור stops listing each product twice.
 * v16: restore tombstoned supplier categories (חומ״ג / אריזות / ניקיון) and stop Number(uuid) dumps.
 */
const REPAIR_VERSION = 16;

/**
 * כמה פעולות «כתיבה מהענן» רצות עכשיו. מונה ולא true/false: קודם היה דגל אחד, ו-cacheLocalRestoreLock
 * שמר «מה היה» והחזיר אותו בסוף. כשמשיכה רצה במקביל: היא כיבתה, והוא החזיר «דלוק» — והדגל
 * נתקע דלוק עד הפעלה מחדש / משיכה ידנית. כל שמירה של המשתמש נחשבה «מהענן» ולא נשלחה (18.12).
 */
let applyingRemoteDepth = 0;
function beginRemoteApply() { applyingRemoteDepth += 1; }
function endRemoteApply() { applyingRemoteDepth = Math.max(0, applyingRemoteDepth - 1); }
/** תקלת סנכרון — נרשמת גם במסך המנהל («תקלות אחרונות»), לא רק בקונסול. */
function reportSyncError(context, err) {
  console.warn(context, err);
  try { reportClientError(err, { kind: 'sync', context }); } catch { /* לעולם לא מפריע לסנכרון */ }
}
/** שחזור גיבוי — שם באמת לא שולחים כלום לענן (בניגוד למשיכה רגילה). */
let pausedForRestore = false;
let flushTimer = null;
let pullTimer = null;
let started = false;
let tickInFlight = false;
let authHalted = false;
/** חשבון משני: לא שולחים כלום עד שמשיכה מלאה הצליחה. המנהל נשאר כבוי. */
let readerGuard = { active: false, pullOk: false };

export function armReaderSync(role) {
  const plan = planReaderSync({ role });
  readerGuard = { active: plan.reader === true, pullOk: false };
}
let liveSyncOnlineHandler = null;
let liveSyncVisibilityHandler = null;
let statusListeners = new Set();
let restoreLockCache = { at: 0, value: null };
let lastHeartbeatAt = 0;

export function onLiveSyncStatus(fn) {
  statusListeners.add(fn);
  return () => statusListeners.delete(fn);
}

function emitStatus(patch) {
  for (const fn of statusListeners) {
    try { fn(patch); } catch { /* ignore */ }
  }
}

/**
 * אצווה שנשמרה במכשיר אבל לא נכנסה לתור השליחה (נמצאה 11.12.2026: אצווה 129 רק באייפון).
 * הסנכרון שולח רק מה שבתור — אז היא לא הייתה עולה לעולם. פעם אחת, אחרי משיכה:
 * אצווה מקומית שלא קיימת בענן (לא במזהה שלה, ולא אצווה עם אותו מספר ותאריך — גם לא מחוקה)
 * נשלחת, יחד עם השלבים / רישומי הייצור / בדיקות ההכנה והניקיון שלה שחסרים בענן.
 * לא דורס כלום ולא מחזיר מחיקות. רק אחרי השחזור האחרון (מה ששחזור הסיר — נשאר בחוץ).
 */
const MISSING_RUNS_REPAIR_VERSION = 1;
const MISSING_RUN_CHILD_COLLECTIONS = ['runStepStates', 'productionEntries', 'runPreparationChecks', 'runCleaningChecks'];
let missingRunsRepairStarted = false;

async function fetchAllCloudIds(cfg, collection) {
  const ids = new Set();
  let after = null;
  for (let page = 0; page < 200; page++) {
    let path = `/${tableOf(collection)}?kitchen_id=eq.${encodeURIComponent(KITCHEN_ID)}&select=id&order=id.asc&limit=1000`;
    if (after) path += `&id=gt.${after}`;
    const rows = await supabaseFetch(cfg, path);
    if (!Array.isArray(rows) || !rows.length) break;
    for (const row of rows) ids.add(row.id);
    after = rows[rows.length - 1].id;
    if (rows.length < 1000) break;
  }
  return ids;
}

export async function repairMissingCloudRuns({ force = false, sinceDate = null } = {}) {
  const live = await getLiveSyncSettings();
  if (!force && (live.missingRunsRepairVersion || 0) >= MISSING_RUNS_REPAIR_VERSION) return { skipped: true };
  if (!live.enabled || live.holdPulls === true || authHalted) return { skipped: true };
  if (readerGuard.active && !readerGuard.pullOk) return { skipped: true };
  if (await restoreFrozenForThisDevice()) return { skipped: true };
  const cfg = await getSupabaseBackupConfig();
  if (!cfg.supabaseUrl || !cfg.anonKey) return { skipped: true };
  const restore = await getSetting(CLOUD_RESTORE_KEY);
  const floorDate = String(restore?.at || '').slice(0, 10) || null;

  const cloudRunIds = await fetchAllCloudIds(cfg, 'productionRuns');
  const missing = [];
  let noBatch = 0;
  for (const run of await db.productionRuns.toArray()) {
    if (floorDate && String(run.date || '') < floorDate) continue;
    if (sinceDate && String(run.date || '') < sinceDate) continue;
    const meta = await getMetaByLocal('productionRuns', String(run.id));
    if (meta?.deletedAt) continue;
    if (meta?.syncId && cloudRunIds.has(meta.syncId)) continue;
    const batch = String(run.batchNumber || '').trim();
    // בלי מספר אצווה אי אפשר לוודא שהיא לא כבר בענן במזהה אחר — לא שולחים (לא משכפלים)
    if (!batch || !run.date) { noBatch++; continue; }
    const same = await supabaseFetch(cfg, `/${tableOf('productionRuns')}?kitchen_id=eq.${encodeURIComponent(KITCHEN_ID)}`
      + `&payload->>batchNumber=eq.${encodeURIComponent(batch)}&payload->>date=eq.${encodeURIComponent(run.date)}&select=id&limit=1`);
    if (Array.isArray(same) && same.length) continue;
    missing.push(run);
  }

  let queued = 0;
  if (missing.length) {
    const childCloudIds = {};
    for (const c of MISSING_RUN_CHILD_COLLECTIONS) childCloudIds[c] = await fetchAllCloudIds(cfg, c);
    for (const run of missing) {
      await enqueueUpsert('productionRuns', String(run.id));
      queued++;
      for (const c of MISSING_RUN_CHILD_COLLECTIONS) {
        if (!db[c]) continue;
        const rows = (await db[c].toArray()).filter((row) => Number(row.runId) === Number(run.id));
        for (const row of rows) {
          const meta = await getMetaByLocal(c, String(row.id));
          if (meta?.deletedAt) continue;
          if (meta?.syncId && childCloudIds[c].has(meta.syncId)) continue;
          await enqueueUpsert(c, String(row.id));
          queued++;
        }
      }
    }
    await flushSyncQueue();
  }
  const result = {
    at: new Date().toISOString(),
    runs: missing.map((r) => String(r.batchNumber)),
    queued,
    noBatch,
  };
  if (!sinceDate) {
    await saveLiveSyncSettings({ missingRunsRepairVersion: MISSING_RUNS_REPAIR_VERSION, missingRunsRepair: result });
  }
  if (missing.length) console.info('repair missing cloud runs', result);
  return result;
}

/* ---------- רישומי ייצור שלא הגיעו לענן ---------- */

const CLOUD_ENTRY_REASON_TEXT = {
  'never-queued': 'לא נשלח מעולם',
  'missing-in-cloud': 'נשלח כביכול — אבל לא בענן',
  'same-in-cloud': 'רישום זהה כבר בענן',
  'deleted-in-cloud': 'נמחק בענן',
  'before-restore': 'מלפני השחזור האחרון',
};

/** טביעת אצבע לרישום ייצור: תאריך + מוצר + כמות + פסול + זמן עדכון */
export function productionEntryCloudKey(p = {}) {
  return [
    String(p.date || ''),
    String(p.productName || '').trim(),
    Number(p.quantity) || 0,
    p.isWaste ? 1 : 0,
    String(p.updatedAt || ''),
  ].join('|');
}

/**
 * החלטה לרישום אחד (טהור — לבדיקות).
 * @returns {null|{reason:string, sendable:boolean}} null = תקין, בענן
 */
export function classifyLocalProductionEntry({ entry, meta, cloudById, cloudKeys, floorDate = null }) {
  if (!entry) return null;
  if (meta?.deletedAt) return null; // נמחק במכשיר — לא בעיה
  const own = meta?.syncId ? cloudById.get(meta.syncId) : null;
  if (own) {
    if (own.deleted_at) return { reason: 'deleted-in-cloud', sendable: false };
    return null;
  }
  if (cloudKeys.has(productionEntryCloudKey(entry))) return { reason: 'same-in-cloud', sendable: false };
  if (floorDate && String(entry.date || '') < floorDate) return { reason: 'before-restore', sendable: false };
  return { reason: meta?.syncId ? 'missing-in-cloud' : 'never-queued', sendable: true };
}

async function fetchCloudProductionEntries(cfg, sinceDate = null) {
  const byId = new Map();
  const keys = new Set();
  let after = null;
  for (let page = 0; page < 100; page++) {
    let path = `/${tableOf('productionEntries')}?kitchen_id=eq.${encodeURIComponent(KITCHEN_ID)}`
      + '&select=id,deleted_at,date:payload->>date,productName:payload->>productName,quantity:payload->>quantity,'
      + 'isWaste:payload->>isWaste,updatedAt:payload->>updatedAt&order=id.asc&limit=1000';
    if (sinceDate) path += `&payload->>date=gte.${encodeURIComponent(sinceDate)}`;
    if (after) path += `&id=gt.${after}`;
    const rows = await supabaseFetch(cfg, path);
    if (!Array.isArray(rows) || !rows.length) break;
    for (const row of rows) {
      byId.set(row.id, { id: row.id, deleted_at: row.deleted_at || null });
      if (!row.deleted_at) {
        keys.add(productionEntryCloudKey({ ...row, isWaste: row.isWaste === 'true' || row.isWaste === true }));
      }
    }
    after = rows[rows.length - 1].id;
    if (rows.length < 1000) break;
  }
  return { byId, keys };
}

/**
 * בדיקה (קריאה בלבד): רישומי ייצור במכשיר הזה שאין להם עותק בענן, ולמה.
 * sinceDate — רק מתאריך זה (YYYY-MM-DD). בלי — הכול.
 */
export async function diagnoseCloudEntries({ sinceDate = null } = {}) {
  const cfg = await getSupabaseBackupConfig();
  if (!cfg.supabaseUrl || !cfg.anonKey) throw new Error('Supabase לא מוגדר');
  const restore = await getSetting(CLOUD_RESTORE_KEY);
  const floorDate = String(restore?.at || '').slice(0, 10) || null;
  const { byId, keys } = await fetchCloudProductionEntries(cfg, sinceDate);
  const products = new Map((await db.products.toArray()).map((p) => [p.id, p.name]));
  const runs = new Map((await db.productionRuns.toArray()).map((r) => [r.id, r]));
  const problems = [];
  let checked = 0;
  for (const entry of await db.productionEntries.toArray()) {
    if (sinceDate && String(entry.date || '') < sinceDate) continue;
    checked++;
    const meta = await getMetaByLocal('productionEntries', String(entry.id));
    // רישום עם מזהה ענן מלפני sinceDate לא נמשך — לא מסיקים שהוא חסר
    const verdict = classifyLocalProductionEntry({ entry, meta, cloudById: byId, cloudKeys: keys, floorDate });
    if (!verdict) continue;
    const run = entry.runId ? runs.get(Number(entry.runId)) : null;
    problems.push({
      id: entry.id,
      date: entry.date || '',
      productName: entry.productName || products.get(Number(entry.productId)) || '',
      quantity: Number(entry.quantity) || 0,
      isWaste: !!entry.isWaste,
      batch: run?.batchNumber || '',
      reason: verdict.reason,
      reasonText: CLOUD_ENTRY_REASON_TEXT[verdict.reason] || verdict.reason,
      sendable: verdict.sendable,
      hadSyncId: !!meta?.syncId,
    });
  }
  problems.sort((a, b) => String(b.date).localeCompare(String(a.date)) || b.id - a.id);
  return { floorDate, checked, cloudEntries: byId.size, problems };
}

/**
 * שולח לענן את הרישומים החסרים (רק sendable). אם האצווה של הרישום חסרה בענן — גם אותה.
 * מזהה ענן «יתום» (לא קיים בענן) נשמר — השורה תיווצר בענן עם אותו מזהה.
 */
export async function sendMissingEntriesToCloud({ sinceDate = null, ids = null } = {}) {
  const diag = await diagnoseCloudEntries({ sinceDate });
  const wanted = ids ? new Set(ids.map(Number)) : null;
  const toSend = diag.problems.filter((p) => p.sendable && (!wanted || wanted.has(Number(p.id))));
  if (!toSend.length) return { queued: 0, runsQueued: 0, problems: diag.problems.length };
  const cfg = await getSupabaseBackupConfig();
  const cloudRunIds = await fetchAllCloudIds(cfg, 'productionRuns');
  const runsQueued = new Set();
  for (const p of toSend) {
    const entry = await db.productionEntries.get(Number(p.id));
    const runId = Number(entry?.runId);
    if (runId && !runsQueued.has(runId)) {
      const runMeta = await getMetaByLocal('productionRuns', String(runId));
      if (!runMeta?.deletedAt && !(runMeta?.syncId && cloudRunIds.has(runMeta.syncId)) && await db.productionRuns.get(runId)) {
        await enqueueUpsert('productionRuns', String(runId));
        runsQueued.add(runId);
      }
    }
    await enqueueUpsert('productionEntries', String(p.id));
  }
  await flushSyncQueue();
  return { queued: toSend.length, runsQueued: runsQueued.size, problems: diag.problems.length };
}

async function fetchAllCloudRows(cfg, collection) {
  const byId = new Map();
  let after = null;
  for (let page = 0; page < 200; page++) {
    let path = `/${tableOf(collection)}?kitchen_id=eq.${encodeURIComponent(KITCHEN_ID)}&select=id,payload,updated_at,deleted_at&order=id.asc&limit=1000`;
    if (after) path += `&id=gt.${after}`;
    const rows = await supabaseFetch(cfg, path);
    if (!Array.isArray(rows) || !rows.length) break;
    for (const row of rows) byId.set(row.id, row);
    after = rows[rows.length - 1].id;
    if (rows.length < 1000) break;
  }
  return byId;
}

/**
 * «שינויים שנשארו רק במכשיר» — משווה כל שורה מקומית מול הענן. קריאה בלבד: לא כותב כלום.
 * @returns {{ items: Array<{collection,label,localKey,kind,kindText,name,fields}>, byCollection, checked, cloudNewer, skipped }}
 */
export async function diagnoseLocalLeftovers({ onProgress = null } = {}) {
  const cfg = await getSupabaseBackupConfig();
  if (!cfg.supabaseUrl || !cfg.anonKey) throw new Error('Supabase לא מוגדר');
  const items = [];
  const skipped = [];
  let checked = 0;
  let cloudNewer = 0;
  const relinkCloud = createCloudRowRelinker();
  for (const collection of orderedCollections()) {
    if (collection === 'settings' || !db[collection]) continue;
    if (FINANCE_COLLECTIONS.has(collection) && !canPushFinance()) continue;
    const rows = await db[collection].toArray();
    if (!rows.length) continue;
    onProgress?.(leftoverCollectionLabel(collection));
    let cloud;
    try {
      cloud = await fetchAllCloudRows(cfg, collection);
    } catch (err) {
      skipped.push({ collection, error: err?.message || String(err) });
      continue;
    }
    for (const row of rows) {
      const localKey = String(localKeyOf(collection, row));
      if (!localKey) continue;
      checked++;
      const meta = await getMetaByLocal(collection, localKey);
      const cloudRow = meta?.syncId ? cloud.get(meta.syncId) || null : null;
      let fields = [];
      if (cloudRow && !cloudRow.deleted_at) {
        const { payload: remoteLocal, unresolved } = await remapFksToLocalIds(collection, cloudRow.payload || {});
        fields = diffLocalToCloud(row, await relinkCloud(collection, remoteLocal), unresolved);
      }
      const kind = classifyLeftover({ meta, cloud: cloudRow, diffFields: fields });
      if (kind === 'cloud-newer') { cloudNewer++; continue; }
      if (!kind) continue;
      items.push({
        collection,
        label: leftoverCollectionLabel(collection),
        localKey,
        kind,
        kindText: LEFTOVER_KIND_TEXT[kind] || kind,
        name: leftoverRowLabel(row),
        fields,
      });
    }
  }
  const byCollection = new Map();
  for (const it of items) {
    const g = byCollection.get(it.collection) || { collection: it.collection, label: it.label, count: 0 };
    g.count++;
    byCollection.set(it.collection, g);
  }
  return { items, byCollection: [...byCollection.values()], checked, cloudNewer, skipped };
}

/** שולח לענן את מה שנמצא ב-diagnoseLocalLeftovers (רק השורות שנבחרו). */
export async function pushLocalLeftovers(items = []) {
  if (isCurrentUserReadOnly()) throw new Error(VIEWER_WRITE_MESSAGE);
  if (authHalted) throw new Error(AUTH_RECONNECT_MESSAGE);
  if (await restoreFrozenForThisDevice()) throw new Error('יש שחזור פעיל — אי אפשר לשלוח עכשיו');
  let queued = 0;
  for (const it of items) {
    if (!it?.collection || it.localKey == null) continue;
    forceFreshPush.add(`${it.collection}\u0000${it.localKey}`);
    await enqueueOp('upsert', it.collection, String(it.localKey));
    queued++;
  }
  const res = queued ? await flushSyncQueue() : { flushed: 0 };
  return { queued, flushed: res?.flushed || 0 };
}

/** אוספים שנוספו לסנכרון אחרי שהמכשיר כבר עשה seed — שורות ישנות שמעולם לא עלו נשלחות פעם אחת. */
const LATE_SYNC_COLLECTIONS = ['invoiceScans', 'invoiceScanLines'];

export async function backfillLateSyncCollections() {
  let queued = 0;
  for (const collection of LATE_SYNC_COLLECTIONS) {
    const table = db[collection];
    if (!table || !COLLECTION_TABLE[collection]) continue;
    const rows = await table.toArray();
    for (const row of rows) {
      const key = String(row.id ?? '');
      if (!key) continue;
      const meta = await getMetaByLocal(collection, key);
      if (meta?.syncId || meta?.deletedAt) continue;
      await enqueueUpsert(collection, key);
      queued += 1;
    }
  }
  if (queued) await flushSyncQueue();
  return { queued };
}

const ENTRY_SELF_CHECK_DAYS = 14;
let productionSelfCheckRunning = false;
let productionSelfCheckLastAt = 0;

/** פעם אחת בכל הפעלה: אצוות ורישומים מ-14 הימים האחרונים שלא בענן — נשלחים. */
async function runProductionSelfCheck() {
  const live = await getLiveSyncSettings();
  if (!live.enabled || live.holdPulls === true || authHalted) return { skipped: true };
  if (readerGuard.active && !readerGuard.pullOk) return { skipped: true };
  if (await restoreFrozenForThisDevice()) return { skipped: true };
  const since = new Date(Date.now() - ENTRY_SELF_CHECK_DAYS * 86400000);
  const sinceDate = `${since.getFullYear()}-${String(since.getMonth() + 1).padStart(2, '0')}-${String(since.getDate()).padStart(2, '0')}`;
  const runs = await repairMissingCloudRuns({ force: true, sinceDate });
  const entries = await sendMissingEntriesToCloud({ sinceDate });
  let lateQueued = 0;
  try {
    lateQueued = (await backfillLateSyncCollections()).queued;
  } catch (err) {
    console.warn('late collections backfill', err);
  }
  const result = { at: new Date().toISOString(), sinceDate, runs: runs?.runs || [], entriesQueued: entries.queued, runsQueued: entries.runsQueued, lateQueued };
  await saveLiveSyncSettings({ productionSelfCheck: result });
  if ((runs?.runs || []).length || entries.queued) {
    console.info('production self-check', result);
    try {
      reportClientError(new Error(`בדיקה עצמית: נשלחו לענן ${entries.queued} רישומי ייצור ו-${(runs?.runs || []).length + entries.runsQueued} אצוות שלא הגיעו (תוקן אוטומטית)`),
        { kind: 'sync-self-check' });
    } catch { /* לא מפריע */ }
  }
  return result;
}

/** בפתיחה, ואחר כך בכל חזרה לאפליקציה — לא יותר מפעם ב-10 דקות (ראו shouldRunProductionSelfCheck). */
function startProductionSelfCheckOnce() {
  if (!shouldRunProductionSelfCheck({ running: productionSelfCheckRunning, lastAt: productionSelfCheckLastAt })) return;
  productionSelfCheckRunning = true;
  runProductionSelfCheck()
    .then((result) => {
      // דילוג (סנכרון כבוי / שחזור) — לא נחשב ריצה, ננסה בחזרה הבאה
      if (!result?.skipped) productionSelfCheckLastAt = Date.now();
    })
    .catch((err) => {
      console.warn('production self-check', err); // ננסה שוב בבדיקה הבאה
    })
    .finally(() => { productionSelfCheckRunning = false; });
}

const CLOUD_RUN_REASON_TEXT = {
  missing: 'לא בענן',
  'before-restore': 'לא בענן · מלפני השחזור האחרון',
  'no-batch': 'לא בענן · בלי מספר אצווה',
  'id-used-by-other': 'המזהה שלה בענן שייך לאצווה אחרת',
  'same-batch-in-cloud': 'אצווה עם אותו מספר ותאריך כבר בענן',
  'deleted-in-cloud': 'נמחקה בענן',
  'local-deleted': 'מסומנת כמחוקה במכשיר',
};

/**
 * בדיקה (קריאה בלבד): אצוות במכשיר הזה שאין להן עותק תקין בענן, ולמה.
 * sendable = אפשר לשלוח בלי לדרוס אצווה אחרת ובלי לשכפל.
 */
export async function diagnoseCloudRuns() {
  const cfg = await getSupabaseBackupConfig();
  if (!cfg.supabaseUrl || !cfg.anonKey) throw new Error('Supabase לא מוגדר');
  const cloud = new Map();
  let after = null;
  for (let page = 0; page < 50; page++) {
    let path = `/${tableOf('productionRuns')}?kitchen_id=eq.${encodeURIComponent(KITCHEN_ID)}`
      + '&select=id,deleted_at,batch:payload->>batchNumber,date:payload->>date&order=id.asc&limit=1000';
    if (after) path += `&id=gt.${after}`;
    const rows = await supabaseFetch(cfg, path);
    if (!Array.isArray(rows) || !rows.length) break;
    for (const row of rows) {
      cloud.set(row.id, {
        id: row.id,
        deleted_at: row.deleted_at || null,
        batch: row.batch ?? row.payload?.batchNumber ?? '',
        date: row.date ?? row.payload?.date ?? '',
      });
    }
    after = rows[rows.length - 1].id;
    if (rows.length < 1000) break;
  }
  const byBatchDate = new Map();
  for (const row of cloud.values()) byBatchDate.set(`${String(row.batch || '').trim()}|${row.date || ''}`, row);
  const restore = await getSetting(CLOUD_RESTORE_KEY);
  const floorDate = String(restore?.at || '').slice(0, 10) || null;
  const out = [];
  for (const run of await db.productionRuns.toArray()) {
    const meta = await getMetaByLocal('productionRuns', String(run.id));
    const batch = String(run.batchNumber || '').trim();
    const own = meta?.syncId ? cloud.get(meta.syncId) : null;
    let reason = null;
    if (own) {
      const sameRun = String(own.batch || '').trim() === batch && (own.date || '') === (run.date || '');
      if (!sameRun) reason = 'id-used-by-other';
      else if (own.deleted_at && !meta?.deletedAt) reason = 'deleted-in-cloud';
      else continue; // תקין
    } else if (meta?.deletedAt) {
      reason = 'local-deleted';
    } else if (batch && byBatchDate.has(`${batch}|${run.date || ''}`)) {
      reason = 'same-batch-in-cloud';
    } else if (!batch) {
      reason = 'no-batch';
    } else if (floorDate && String(run.date || '') < floorDate) {
      reason = 'before-restore';
    } else {
      reason = 'missing';
    }
    out.push({
      id: run.id,
      batch,
      date: run.date || '',
      flowName: run.flowName || '',
      status: run.status || '',
      reason,
      reasonText: CLOUD_RUN_REASON_TEXT[reason] || reason,
      syncId: meta?.syncId || null,
      sendable: ['missing', 'before-restore', 'no-batch', 'id-used-by-other'].includes(reason),
    });
  }
  return { floorDate, cloudRuns: cloud.size, localRuns: await db.productionRuns.count(), problems: out };
}

/**
 * שליחה ידנית של אצווה אחת (מהבדיקה למעלה) + השלבים / רישומי הייצור / בדיקות שלה.
 * מזהה שתפוס בענן ע״י אצווה אחרת — מקבלת מזהה חדש (לא דורסים את האחרת).
 */
export async function sendRunToCloud(runId) {
  const diag = await diagnoseCloudRuns();
  const item = diag.problems.find((p) => Number(p.id) === Number(runId));
  if (!item) return { sent: false, reason: 'ok' };
  if (!item.sendable) return { sent: false, reason: item.reason };
  if (item.reason === 'id-used-by-other') {
    await db.syncMeta.where('[collection+localKey]').equals(['productionRuns', String(runId)]).delete();
  }
  const cfg = await getSupabaseBackupConfig();
  await enqueueUpsert('productionRuns', String(runId));
  let queued = 1;
  for (const c of MISSING_RUN_CHILD_COLLECTIONS) {
    if (!db[c]) continue;
    const cloudIds = await fetchAllCloudIds(cfg, c);
    const rows = (await db[c].toArray()).filter((row) => Number(row.runId) === Number(runId));
    for (const row of rows) {
      const meta = await getMetaByLocal(c, String(row.id));
      if (meta?.deletedAt) continue;
      if (meta?.syncId && cloudIds.has(meta.syncId) && item.reason !== 'id-used-by-other') continue;
      if (item.reason === 'id-used-by-other' && meta?.syncId && cloudIds.has(meta.syncId)) {
        // הרשומה בענן שייכת לאצווה האחרת — לרשומה שלנו מזהה חדש
        await db.syncMeta.where('[collection+localKey]').equals([c, String(row.id)]).delete();
      }
      await enqueueUpsert(c, String(row.id));
      queued++;
    }
  }
  await flushSyncQueue();
  return { sent: true, queued };
}

function startMissingRunsRepairOnce() {
  if (missingRunsRepairStarted) return;
  missingRunsRepairStarted = true;
  repairMissingCloudRuns().catch((err) => {
    missingRunsRepairStarted = false; // ננסה שוב בבדיקה הבאה
    console.warn('repair missing cloud runs', err);
  });
}

/** פעמון realtime (js/sync/realtime.js). null = כבוי — הבדיקה הרגילה כל 5 שניות. */
let doorbell = null;
let lastProductionPullAt = 0;

function doorbellHealthy() {
  return !!doorbell && doorbell.isHealthy() === true;
}

async function startDoorbell() {
  if (doorbell || typeof WebSocket === 'undefined') return;
  const cfg = await getSupabaseBackupConfig();
  if (!cfg.supabaseUrl || !cfg.anonKey || doorbell) return;
  const deviceId = await getOrCreateDeviceId();
  let pending = null;
  const ring = () => {
    if (pending) return;
    pending = setTimeout(async () => {
      pending = null;
      try {
        if (authHalted) return;
        const live = await getLiveSyncSettings();
        if (!live.enabled || live.holdPulls === true) return;
        if (await restoreFrozenForThisDevice()) return;
        lastProductionPullAt = Date.now();
        const res = await pullRecentProductionHistory({ notify: true });
        // משיכה קרובה מדי לקודמת דולגה — מצלצלים שוב אחרי רגע, כדי לא לפספס
        if (res?.skipped) setTimeout(ring, 1000);
      } catch (err) {
        console.warn('realtime pull', err);
      }
    }, 300);
  };
  doorbell = createRealtimeDoorbell({
    supabaseUrl: cfg.supabaseUrl,
    apiKey: cfg.anonKey,
    getToken: resolveSupabaseUserAccessToken,
    tables: PRODUCTION_HISTORY_COLLECTIONS.map(tableOf),
    kitchenId: KITCHEN_ID,
    deviceId,
    onChange: ring,
    onReconnect: ring,
  });
  doorbell.start();
}

function stopLiveSyncTimers() {
  if (doorbell) {
    doorbell.stop();
    doorbell = null;
  }
  if (pullTimer) {
    clearInterval(pullTimer);
    pullTimer = null;
  }
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  if (liveSyncOnlineHandler) {
    window.removeEventListener('online', liveSyncOnlineHandler);
    liveSyncOnlineHandler = null;
  }
  if (liveSyncVisibilityHandler) {
    document.removeEventListener('visibilitychange', liveSyncVisibilityHandler);
    liveSyncVisibilityHandler = null;
  }
}

export function isLiveSyncAuthHalted() {
  return authHalted;
}

export async function haltLiveSyncForAuth() {
  authHalted = true;
  stopLiveSyncTimers();
  started = false;
  await saveLiveSyncSettings({
    lastError: AUTH_RECONNECT_MESSAGE,
    lastErrorKind: 'auth',
  });
  try {
    const { showToast } = await import('./utils.js?v=821');
    showToast(AUTH_RECONNECT_MESSAGE);
  } catch { /* ignore */ }
}

function isAuthExpiredResponse(status, detail) {
  const text = String(detail || '');
  return Number(status) === 401 || /jwt expired|invalid jwt|pgrst301/i.test(text);
}

export async function getLiveSyncSettings() {
  const saved = await getSetting(LIVE_SYNC_SETTINGS);
  return { ...DEFAULT_LIVE, ...(saved || {}) };
}

export async function saveLiveSyncSettings(patch) {
  const cur = await getLiveSyncSettings();
  const next = { ...cur, ...patch };
  await setSetting(LIVE_SYNC_SETTINGS, next);
  emitStatus(next);
  return next;
}

export function isApplyingRemoteSync() {
  return (applyingRemoteDepth > 0);
}

/** לבדיקות בלבד: מדמה משיכה מהענן שרצה (applyingRemote דלוק), לא שחזור. */
export async function withRemoteApplyForTest(fn) {
  beginRemoteApply();
  try {
    return await fn();
  } finally {
    endRemoteApply();
  }
}

/** Skip live-sync enqueue (same as applying a remote pull) while restoring a backup. */
export async function withSyncEnqueuePaused(fn) {
  beginRemoteApply();
  pausedForRestore = true;
  try {
    return await fn();
  } finally {
    endRemoteApply();
    pausedForRestore = false;
  }
}

/**
 * Server clock minus device clock, measured from the Date header of every Supabase
 * response. updated_at and the pull cursor used to come from each device's own
 * clock: a computer running a few minutes fast asked the cloud only for rows
 * "newer than its future", and one running slow wrote rows that other devices had
 * already skipped past — either way changes silently never arrived.
 */
let serverClockOffsetMs = 0;
let serverClockMeasured = false;
/** Date has 1-second resolution plus request latency; smaller drift is noise. */
const CLOCK_SKEW_IGNORE_MS = 3000;

export function noteServerClock(serverDateHeader, localNowMs = Date.now()) {
  const serverMs = serverDateHeader ? Date.parse(serverDateHeader) : NaN;
  if (!Number.isFinite(serverMs)) return serverClockOffsetMs;
  const offset = serverMs - localNowMs;
  serverClockOffsetMs = Math.abs(offset) < CLOCK_SKEW_IGNORE_MS ? 0 : offset;
  serverClockMeasured = true;
  return serverClockOffsetMs;
}

export function getServerClockOffsetMs() {
  return serverClockOffsetMs;
}

/** "Now" on the server's clock — every timestamp written to the cloud uses this. */
export function syncNowISO() {
  return new Date(Date.now() + serverClockOffsetMs).toISOString();
}

async function supabaseFetch(cfg, path, { method = 'GET', body, headers = {}, allowAuthRetry = true } = {}) {
  if (authHalted) {
    throw new Error(AUTH_RECONNECT_MESSAGE);
  }
  const url = buildSupabaseRestUrl(cfg.supabaseUrl, path);
  const accessToken = await resolveSupabaseUserAccessToken();
  const res = await fetchWithTimeout(url, {
    method,
    headers: buildSupabaseHeaders(cfg.anonKey, {
      ...headers,
      ...(accessToken ? { accessToken } : {}),
    }),
    body: body != null ? JSON.stringify(body) : undefined,
  }, SYNC_FETCH_TIMEOUT_MS);
  try { noteServerClock(res.headers?.get?.('Date')); } catch { /* ignore */ }
  if (!res.ok) {
    let detail = res.statusText;
    try {
      const errJson = await res.json();
      detail = errJson.message || errJson.error || errJson.hint || detail;
    } catch { /* ignore */ }
    const expired = isAuthExpiredResponse(res.status, detail);
    if (expired && allowAuthRetry) {
      try {
        await forceRefreshSession();
      } catch (err) {
        if (isTransientAuthError(err)) {
          throw new Error('Failed to fetch');
        }
        await haltLiveSyncForAuth();
        throw new Error(AUTH_RECONNECT_MESSAGE);
      }
      return supabaseFetch(cfg, path, { method, body, headers, allowAuthRetry: false });
    }
    if (expired && !allowAuthRetry) {
      await haltLiveSyncForAuth();
      throw new Error(AUTH_RECONNECT_MESSAGE);
    }
    throw new Error(`Supabase sync: ${detail || res.status}`);
  }
  if (res.status === 204) return null;
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

function tableOf(collection) {
  return COLLECTION_TABLE[collection];
}

/** 'error' items are retried on every flush (see flushSyncQueue), so they still count as backlog. */
async function countQueueBacklog() {
  return db.syncQueue.where('status').anyOf('pending', 'error').count();
}

async function enqueue(op) {
  await db.syncQueue.add({
    ...op,
    createdAt: new Date().toISOString(),
    status: 'pending',
  });
  await saveLiveSyncSettings({ pendingCount: await countQueueBacklog() });
  scheduleFlush();
}

const LOCAL_ONLY_SETTINGS = new Set([
  'liveSync', 'supabaseBackup', 'deviceId', 'backupSettings',
  'recipePortionPresetsSynced',
]);

export function isLocalOnlySetting(key) {
  return LOCAL_ONLY_SETTINGS.has(String(key || ''));
}

/** מפתח הגדרה מסונכרן — אות בדיקה בין מכשירים/משתמשים */
export const SYNC_PROBE_KEY = 'syncProbe';

/**
 * שולח אות בדיקה לענן דרך settings (מסונכרן לכל המכשירים באותו kitchen).
 * אחרי שליחה: במכשיר השני לחץ «סנכרן עכשיו» / «בדוק אות» ווודא שהזמן/הערה מופיעים.
 */
export async function sendSyncProbe({ note = '', email = '' } = {}) {
  const deviceId = await getOrCreateDeviceId();
  const value = {
    at: new Date().toISOString(),
    note: String(note || 'בדיקת סנכרון').trim().slice(0, 80) || 'בדיקת סנכרון',
    deviceId: String(deviceId || '').slice(0, 64),
    email: String(email || '').trim().slice(0, 120),
  };
  await setSetting(SYNC_PROBE_KEY, value);
  const pushed = await flushSyncQueue();
  return { value, pushed };
}

/** מושך מהענן ומחזיר את אות הבדיקה האחרון (אם יש) */
export async function refreshAndReadSyncProbe() {
  const pulled = await pullAllCollections({ full: false });
  const value = await getSetting(SYNC_PROBE_KEY);
  return { value, pulled };
}

/** כספים נשלחים רק ממשתמש שמורשה לעמדת הכספים — אחרת הענן דוחה (RLS) ועוצר את כל התור. */
function canPushFinance() {
  try {
    return canAccessWorkspace(getCurrentUserRole(), 'finance', getCurrentWorkspaceAccess());
  } catch {
    return false;
  }
}

function isSyncableOp(collection, localKey) {
  if (!isSyncCollection(collection)) return false;
  if (FINANCE_COLLECTIONS.has(collection) && !canPushFinance()) return false;
  if (collection === 'settings' && LOCAL_ONLY_SETTINGS.has(String(localKey))) return false;
  return true;
}

async function enqueueOp(type, collection, localKey) {
  if (isCurrentUserReadOnly()) return;
  if (!isSyncableOp(collection, localKey)) return;
  const live = await getLiveSyncSettings();
  if (!live.enabled) return;
  await enqueue({ type, collection, localKey: String(localKey) });
}

export async function enqueueUpsert(collection, localKey) {
  if ((applyingRemoteDepth > 0)) return;
  await enqueueOp('upsert', collection, localKey);
}

export async function enqueueDelete(collection, localKey) {
  if ((applyingRemoteDepth > 0)) return;
  await enqueueOp('delete', collection, localKey);
}

function scheduleFlush() {
  if (flushTimer) clearTimeout(flushTimer);
  flushTimer = setTimeout(() => {
    flushSyncQueue().catch((err) => reportSyncError('sync flush', err));
  }, FLUSH_DEBOUNCE_MS);
}

async function readLocalRecord(collection, localKey) {
  const table = db[collection];
  if (!table) return null;
  if (collection === 'settings') return table.get(localKey);
  const id = Number(localKey);
  if (!Number.isFinite(id)) return null;
  return table.get(id);
}

/**
 * אצווה ושלב: שני מכשירים עורכים יחד — ממזגים לפני שליחה (merge-concurrent.js).
 * מוצרים / קטגוריות / תזרימים: אחרי משיכה השורה המקומית נושאת את הזמן הישן של הענן, ועריכה
 * לא מרעננת אותו — הענן ראה «שורה ישנה» והשאיר את הערך הקודם (מחיר שחוזר אחורה). אותו מיזוג פותר.
 */
const CONCURRENT_MERGE_COLLECTIONS = new Set([
  'productionRuns', 'runStepStates', 'categoryGroups', 'categories', 'products', 'flows',
]);
/** השורה (מקומית) שנשלחה — נשמרת כ-base אחרי שהענן אישר. */
const pushBaseOf = new WeakMap();

function baseSnapshot(row) {
  if (!row) return row;
  const { id: _id, ...rest } = row;
  return rest;
}

async function syncBaseFor(collection, localKey) {
  if (!CONCURRENT_MERGE_COLLECTIONS.has(collection)) return undefined;
  const row = await readLocalRecord(collection, localKey);
  return row ? baseSnapshot(row) : undefined;
}

/**
 * לפני שליחת אצווה/שלב: אם מישהו אחר שינה אותם בענן מאז הסנכרון האחרון שלנו —
 * ממזגים (מה שהוא הוסיף + מה שאנחנו הוספנו) ושומרים את התוצאה גם כאן.
 * בלי base (שורה שעוד לא סונכרנה מאז העדכון) — כמו פעם, בלי מיזוג.
 */
async function mergeWithCloudIfChanged(collection, localKey, row) {
  const meta = await getMetaByLocal(collection, String(localKey));
  if (!meta?.syncId || meta.deletedAt) return { row };
  const catalog = CATALOG_MATCH_COLLECTIONS.has(collection);
  if (!meta.base && !catalog) return { row };
  const cfg = await getSupabaseBackupConfig();
  const remote = await fetchRemoteCloudRow(cfg, collection, meta.syncId);
  if (!remote || remote.deleted_at) return { row };
  if (Date.parse(remote.updated_at) === Date.parse(meta.updatedAt)) {
    return { row, remoteUpdatedAt: remote.updated_at };
  }
  if (!meta.base) return { row }; // קטלוג בלי base, והענן השתנה — ההגנה הקיימת מחליטה
  const { payload: remoteLocal, unresolved } = await remapFksToLocalIds(collection, remote.payload || {});
  // קישור שלא מתורגם כאן (אצווה שעוד לא הגיעה) — לא ממזגים, כדי לא לכתוב מזהה ענן לשדה מקומי
  if (unresolved.length) return { row, remoteUpdatedAt: remote.updated_at };
  const local = baseSnapshot(row);
  const merged = mergeConcurrentRow(local, baseSnapshot(remoteLocal), meta.base);
  if (sameValue(merged, local)) return { row, remoteUpdatedAt: remote.updated_at };
  const next = { ...merged, id: row.id };
  beginRemoteApply();
  try {
    await db[collection].put(next);
  } finally {
    endRemoteApply();
  }
  emitStatus({ applied: 1 });
  return { row: next, remoteUpdatedAt: remote.updated_at };
}

/** Cloud row for the current local state, or null when the local row is gone. */
/** מפתחות שנשלחים עם זמן «עכשיו» (ראו pushLocalLeftovers). */
const forceFreshPush = new Set();

async function buildUpsertCloudRow(collection, localKey, deviceId) {
  let row = await readLocalRecord(collection, localKey);
  if (!row) return null;
  let remoteUpdatedAt = null;
  if (CONCURRENT_MERGE_COLLECTIONS.has(collection)) {
    const merged = await mergeWithCloudIfChanged(collection, localKey, row);
    row = merged.row;
    remoteUpdatedAt = merged.remoteUpdatedAt || null;
  }
  const source = await labelSyncRow(collection, row);
  let updatedAt = toCloudUpdatedAt(source.updatedAt || source.updated_at, syncNowISO());
  // «שינויים שנשארו רק במכשיר»: זמן השינוי המקומי ישן מהענן — בלי זה הענן דוחה (כתיבה ישנה)
  const freshKey = `${collection}\u0000${localKey}`;
  if (forceFreshPush.has(freshKey)) {
    forceFreshPush.delete(freshKey);
    const now = syncNowISO();
    if (!(Date.parse(updatedAt) > Date.parse(now))) updatedAt = now;
  }
  // חייב להיות חדש מהענן — אחרת ההגנה בענן (כתיבה ישנה) דוחה את השליחה הממוזגת
  if (remoteUpdatedAt && !(Date.parse(updatedAt) > Date.parse(remoteUpdatedAt))) {
    // בקטלוג — זמן «עכשיו», אחרת מכשירים אחרים (סמן משיכה מתקדם) לא יראו את השינוי
    const now = CATALOG_MATCH_COLLECTIONS.has(collection) ? Date.parse(syncNowISO()) : 0;
    updatedAt = new Date(Math.max(now, Date.parse(remoteUpdatedAt) + 1)).toISOString();
  }
  const syncId = await ensureSyncId(collection, localKey, { updatedAt });
  if (!syncId) return null;
  const payload = await remapFksToSyncIds(collection, source);
  if (collection === 'settings') payload.key = row.key;
  const cloudRow = {
    id: syncId,
    kitchen_id: KITCHEN_ID || BACKUP_SCOPE_ID,
    payload,
    updated_at: updatedAt,
    deleted_at: null,
    device_id: deviceId,
  };
  if (CONCURRENT_MERGE_COLLECTIONS.has(collection)) pushBaseOf.set(cloudRow, baseSnapshot(row));
  return cloudRow;
}

async function buildDeleteCloudRow(collection, localKey, deviceId) {
  const updatedAt = syncNowISO();
  let syncId = await markMetaDeleted(collection, localKey, updatedAt);
  if (!syncId) syncId = await ensureSyncId(collection, localKey, { updatedAt });
  if (!syncId) return null;
  return {
    id: syncId,
    kitchen_id: KITCHEN_ID || BACKUP_SCOPE_ID,
    payload: {},
    updated_at: updatedAt,
    deleted_at: updatedAt,
    device_id: deviceId,
  };
}

async function cloudFirstFlags() {
  try {
    const live = await getLiveSyncSettings();
    return { on: isCloudFirstEnabled(live), cutover: live?.cutoverDevice === true };
  } catch {
    return { on: false, cutover: false };
  }
}

async function fetchRemoteCloudRow(cfg, collection, id) {
  const safeId = String(id || '').replace(/[^0-9a-fA-F-]/g, '');
  if (!safeId) return null;
  const rows = await supabaseFetch(
    cfg,
    `/${tableOf(collection)}?id=eq.${safeId}&select=id,payload,updated_at,deleted_at&limit=1`,
  );
  return Array.isArray(rows) ? (rows[0] || null) : null;
}

async function postReaderCloudRows(cfg, collection, body, skippedIds) {
  const rows = Array.isArray(body) ? body : (body ? [body] : []);
  const sending = [];
  for (const row of rows) {
    if (!row) continue;
    const remote = row.id ? await fetchRemoteCloudRow(cfg, collection, row.id) : null;
    const decision = planReaderCloudWrite({
      collection,
      type: row.deleted_at ? 'delete' : 'upsert',
      remoteExists: !!(remote && !remote.deleted_at),
      remoteUpdatedAt: remote?.updated_at || null,
      incomingUpdatedAt: row.updated_at || null,
    });
    if (!decision.send) {
      if (row.id && skippedIds) skippedIds.add(row.id);
      continue;
    }
    sending.push(row);
  }
  if (!sending.length) return 0;
  const payload = Array.isArray(body) ? sending : sending[0];
  await supabaseFetch(cfg, `/${tableOf(collection)}?on_conflict=id`, {
    method: 'POST',
    headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: payload,
  });
  return sending.length;
}

async function postCloudRows(cfg, collection, body, { replace = false, skippedIds = null } = {}) {
  const rowsIn = Array.isArray(body) ? body : (body ? [body] : []);
  if (readerGuard.active) {
    if (replace || !readerGuard.pullOk) {
      for (const row of rowsIn) {
        if (row?.id && skippedIds) skippedIds.add(row.id);
      }
      return 0;
    }
    return postReaderCloudRows(cfg, collection, body, skippedIds);
  }
  if (replace) {
    if (!rowsIn.length) return 0;
    await supabaseFetch(cfg, `/${tableOf(collection)}?on_conflict=id`, {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: rowsIn,
    });
    return rowsIn.length;
  }
  let payload = body;
  const flags = await cloudFirstFlags();
  if (flags.on) {
    const rows = rowsIn;
    const sending = [];
    for (const row of rows) {
      if (!row) continue;
      if (row.deleted_at) {
        const gate = planAppendOnlyPush({
          collection,
          cutoverDevice: flags.cutover,
          remoteExists: true,
        });
        if (gate.send) sending.push(row);
        else if (skippedIds) skippedIds.add(row.id);
        continue;
      }
      const remote = await fetchRemoteCloudRow(cfg, collection, row.id);
      const gate = planAppendOnlyPush({
        collection,
        cutoverDevice: flags.cutover,
        remoteExists: !!(remote && !remote.deleted_at),
      });
      if (!gate.send) {
        if (skippedIds) skippedIds.add(row.id);
        continue;
      }
      // שורה בלי חותמת נשלחת רק כשאין מולה שורה חיה בענן.
      const localRow = (!row.updated_at && (flags.cutover || !remote || remote.deleted_at))
        ? { ...row, updated_at: syncNowISO() }
        : row;
      const decided = applyCloudFirstToCloudRow(collection, localRow, remote);
      if (decided.send && decided.cloudRow) {
        const stamped = cloudUpdatedAtForSentHistory(
          collection,
          syncNowISO(),
          decided.cloudRow.updated_at,
        );
        const cloudRow = { ...decided.cloudRow, updated_at: stamped || decided.cloudRow.updated_at };
        if (row && row.id === cloudRow.id) row.updated_at = cloudRow.updated_at;
        sending.push(cloudRow);
      } else if (row?.id && skippedIds) {
        skippedIds.add(row.id);
      }
    }
    if (!sending.length) return 0;
    payload = Array.isArray(body) ? sending : sending[0];
    await supabaseFetch(cfg, `/${tableOf(collection)}?on_conflict=id`, {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: payload,
    });
    return sending.length;
  }
  await supabaseFetch(cfg, `/${tableOf(collection)}?on_conflict=id`, {
    method: 'POST',
    headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: payload,
  });
  return Array.isArray(body) ? body.length : (body ? 1 : 0);
}

async function pushUpsert(cfg, collection, localKey, deviceId) {
  const cloudRow = await buildUpsertCloudRow(collection, localKey, deviceId);
  if (!cloudRow) return;
  const sent = await postCloudRows(cfg, collection, cloudRow);
  if (!sent) return;
  await upsertMeta({
    collection, localKey, syncId: cloudRow.id, updatedAt: cloudRow.updated_at, deletedAt: null, base: pushBaseOf.get(cloudRow),
  });
}

async function pushDelete(cfg, collection, localKey, deviceId) {
  const cloudRow = await buildDeleteCloudRow(collection, localKey, deviceId);
  if (!cloudRow) return;
  await postCloudRows(cfg, collection, cloudRow);
}

/** Rows per batched POST when flushing the queue. */
const PUSH_BATCH_SIZE = 200;

/**
 * Only the newest queued op per row matters: the push always sends the row's
 * current local state. Returns the ops to send (oldest first) and the stale ones.
 */
export function collapseQueueItems(items) {
  const latestByRow = new Map();
  for (const item of items) latestByRow.set(`${item.collection}\u0000${item.localKey}`, item);
  const keep = new Set(latestByRow.values());
  return {
    latest: items.filter((item) => keep.has(item)),
    superseded: items.filter((item) => !keep.has(item)),
  };
}

function isWholeFlushError(err) {
  if (authHalted) return true;
  const kind = classifyLiveSyncError(err).kind;
  return kind === 'network' || kind === 'auth';
}

let flushInFlight = null;
let flushAgain = false;

export function flushSyncQueue() {
  if (flushInFlight) {
    // A write landed while a flush was running: run once more right after it.
    flushAgain = true;
    return flushInFlight;
  }
  flushInFlight = runFlush().finally(() => {
    flushInFlight = null;
    if (flushAgain) {
      flushAgain = false;
      scheduleFlush();
    }
  });
  return flushInFlight;
}

async function runFlush() {
  if (authHalted) return { flushed: 0 };
  // «צפייה בלבד»: המכשיר לא שולח כלום לענן (הענן גם מסרב)
  if (isCurrentUserReadOnly()) return { flushed: 0, readOnly: true };
  if (readerGuard.active && !readerGuard.pullOk) return { flushed: 0, held: true };
  if (await restoreFrozenForThisDevice()) return { flushed: 0, frozen: true };
  const live = await getLiveSyncSettings();
  if (!live.enabled) return { flushed: 0 };
  const cfg = await getSupabaseBackupConfig();
  if (!cfg.supabaseUrl || !cfg.anonKey) return { flushed: 0 };

  const deviceId = await getOrCreateDeviceId();
  // 'error' items are retried too: a transient failure (network blip, a not-yet-
  // approved account rejected by RLS) must not permanently strand that one write —
  // it used to be marked 'error' and never picked up again, silently dropping it
  // while the rest of the queue kept flushing normally.
  const queued = await db.syncQueue.where('status').anyOf('pending', 'error').sortBy('createdAt');
  const { latest, superseded } = collapseQueueItems(queued);
  if (superseded.length) {
    await db.syncQueue.bulkUpdate(superseded.map((item) => ({ key: item.id, changes: { status: 'done' } })));
  }

  // Group by collection: one POST carries up to PUSH_BATCH_SIZE rows instead of
  // one request per change.
  const byCollection = new Map();
  for (const item of latest) {
    if (!byCollection.has(item.collection)) byCollection.set(item.collection, []);
    byCollection.get(item.collection).push(item);
  }

  let flushed = 0;
  let lastErr = null;
  let halted = false;
  const markError = async (items, message) => {
    if (!items.length) return;
    await db.syncQueue.bulkUpdate(items.map((item) => ({ key: item.id, changes: { status: 'error', error: message } })));
  };

  for (const [collection, items] of byCollection) {
    for (let i = 0; i < items.length; i += PUSH_BATCH_SIZE) {
      const chunk = items.slice(i, i + PUSH_BATCH_SIZE);
      if (halted) {
        await markError(chunk, lastErr);
        continue;
      }
      const prepared = [];
      const nothingToSend = [];
      for (const item of chunk) {
        if (readerGuard.active) {
          const gate = planReaderQueueSend({
            reader: true,
            pullOk: readerGuard.pullOk,
            collection,
            type: item.type,
          });
          if (!gate.send) {
            nothingToSend.push(item);
            continue;
          }
        }
        try {
          const cloudRow = item.type === 'delete'
            ? await buildDeleteCloudRow(collection, item.localKey, deviceId)
            : await buildUpsertCloudRow(collection, item.localKey, deviceId);
          if (cloudRow) prepared.push({ item, cloudRow });
          else nothingToSend.push(item);
        } catch (err) {
          lastErr = String(err.message || err);
          await markError([item], lastErr);
        }
      }
      if (nothingToSend.length) {
        await db.syncQueue.bulkUpdate(nothingToSend.map((item) => ({ key: item.id, changes: { status: 'done' } })));
      }
      if (!prepared.length) continue;

      const confirm = async (entries) => {
        for (const { item, cloudRow } of entries) {
          if (item.type !== 'delete') {
            await upsertMeta({
              collection, localKey: item.localKey, syncId: cloudRow.id, updatedAt: cloudRow.updated_at, deletedAt: null,
              base: pushBaseOf.get(cloudRow),
            });
          }
        }
        await db.syncQueue.bulkUpdate(entries.map(({ item }) => ({ key: item.id, changes: { status: 'done' } })));
        flushed += entries.length;
      };

      try {
        const skippedIds = new Set();
        await postCloudRows(cfg, collection, prepared.map((p) => p.cloudRow), { skippedIds });
        const skipped = prepared.filter((entry) => skippedIds.has(entry.cloudRow.id));
        const sentEntries = prepared.filter((entry) => !skippedIds.has(entry.cloudRow.id));
        if (skipped.length) {
          await db.syncQueue.bulkUpdate(skipped.map(({ item }) => ({ key: item.id, changes: { status: 'done' } })));
        }
        if (sentEntries.length) await confirm(sentEntries);
      } catch (err) {
        lastErr = String(err.message || err);
        if (isWholeFlushError(err) || prepared.length === 1) {
          await markError(prepared.map((p) => p.item), lastErr);
          if (isWholeFlushError(err)) halted = true;
          continue;
        }
        // One bad/rejected row must not block unrelated writes in the same batch:
        // retry one by one so only the failing row stays in the queue.
        for (let j = 0; j < prepared.length; j++) {
          const entry = prepared[j];
          try {
            const sent = await postCloudRows(cfg, collection, entry.cloudRow);
            if (sent) await confirm([entry]);
            else await db.syncQueue.update(entry.item.id, { status: 'done' });
          } catch (rowErr) {
            lastErr = String(rowErr.message || rowErr);
            if (isWholeFlushError(rowErr)) {
              halted = true;
              await markError(prepared.slice(j).map((p) => p.item), lastErr);
              break;
            }
            await markError([entry.item], lastErr);
          }
        }
      }
    }
  }

  await db.syncQueue.where('status').equals('done').delete();
  const pendingCount = await countQueueBacklog();
  const classified = lastErr ? classifyLiveSyncError(lastErr) : { kind: null, message: null };
  await saveLiveSyncSettings({
    pendingCount,
    lastPushAt: flushed ? new Date().toISOString() : live.lastPushAt,
    lastError: classified.message || lastErr,
    lastErrorKind: classified.kind,
  });
  if (lastErr) emitStatus({ lastError: classified.message || lastErr, lastErrorKind: classified.kind });
  return { flushed };
}

/**
 * Collections where a same-named/-role row created independently on two devices
 * (before either had synced) must converge into one row in real time, not just at
 * the next periodic dedupe pass — otherwise every such race leaves a permanent
 * duplicate (e.g. two "supplierCategories" cleaning categories, or the same raw
 * material added under two different categories on two devices).
 */
const LOOSE_MATCH_COLLECTIONS = new Set(['supplierCategories', 'suppliers', 'rawMaterials']);
const CATALOG_MATCH_COLLECTIONS = new Set(['categoryGroups', 'categories', 'products', 'flows']);

/**
 * Master-data collections where a fingerprint already claimed by another syncId
 * is treated as a cloud duplicate (tombstone incoming) instead of creating a
 * second local row. Intentionally excludes transactional rows (productionEntries,
 * inventoryMovements, processLogs, manager tasks, …) whose fingerprints can
 * legitimately collide for distinct events.
 */
const TOMBSTONE_CLAIMED_COLLECTIONS = new Set([
  'supplierCategories',
  'suppliers',
  'rawMaterials',
  'categories',
  'categoryGroups',
  'products',
  'recipes',
  'recipeCategories',
  'recipeGroups',
  'checklistTasks',
  'bakingProfiles',
  'productionMachines',
  'flows',
  'activityPresets',
  'purchaseCategories',
  'managerResponsibilityAreas',
  'managerDepartments',
  'departmentCleaningLists',
  'haccpTeamMembers',
  'haccpPlans',
]);

/**
 * Soft-delete a cloud sync row that is a logical duplicate of a local survivor.
 * Used when pull would otherwise create a second local row for the same category/material.
 */
async function tombstoneCloudDuplicate(collection, syncId, deviceId) {
  if (!syncId) return;
  const cfg = await getSupabaseBackupConfig();
  if (!cfg.supabaseUrl || !cfg.anonKey) return;
  const updatedAt = syncNowISO();
  const table = tableOf(collection);
  try {
    await supabaseFetch(cfg, `/${table}?on_conflict=id`, {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: {
        id: syncId,
        kitchen_id: KITCHEN_ID || BACKUP_SCOPE_ID,
        payload: {},
        updated_at: updatedAt,
        deleted_at: updatedAt,
        device_id: deviceId,
      },
    });
  } catch (err) {
    console.warn('live sync tombstone duplicate', collection, syncId, err);
  }
}

/**
 * Fingerprint index per collection, alive only for the duration of one pull.
 * Without it every new cloud row re-read and re-fingerprinted the whole local
 * table — quadratic, so the first pull on a new computer could take many minutes.
 * Any local write the index cannot follow drops that collection's entry.
 */
let fpCache = null;
/** במהלך משיכת תיעוד: מזהי הענן שנראו, כדי למחוק במחשב שורות שלא קיימות באייפון. */
let collectProductionEntryIds = null;
let collectAliveByCollection = null;
let productionProductCache = null;

function clearProductionProductCache() {
  productionProductCache = null;
}

async function productionProductsForRelink() {
  if (productionProductCache) return productionProductCache;
  const [products, categories] = await Promise.all([
    db.products.toArray(),
    db.categories.toArray(),
  ]);
  const catName = new Map(categories.map((category) => [Number(category.id), category.name || '']));
  productionProductCache = products.map((product) => ({
    id: product.id,
    name: product.name || '',
    categoryName: catName.get(Number(product.categoryId)) || '',
  }));
  return productionProductCache;
}

/** שם המוצר מהאייפון גובר על מספר מקומי שלא תואם. */
async function productionEntryNeedsCloudAgain(existingMeta) {
  const local = await readLocalRecord('productionEntries', existingMeta.localKey);
  if (!local) return true;
  const products = await productionProductsForRelink();
  const linked = products.find((product) => (
    String(product.id) === String(local.productId) || Number(product.id) === Number(local.productId)
  ));
  if (!linked) return true;
  if (!local.productName) return false;
  const picked = pickProductionProductId(products, {
    productId: local.productId,
    productName: local.productName,
    categoryName: local.categoryName,
  });
  return String(picked) !== String(local.productId);
}

async function relinkProductionEntryProduct(payload) {
  if (!payload || typeof payload !== 'object') return false;
  const products = await productionProductsForRelink();
  const nextId = pickProductionProductId(products, {
    productId: payload.productId,
    productName: payload.productName,
    categoryName: payload.categoryName,
  });
  if (nextId == null || nextId === '') return false;
  const product = products.find((item) => String(item.id) === String(nextId) || Number(item.id) === Number(nextId));
  if (!product) return false;
  payload.productId = product.id;
  return true;
}

function invalidateFingerprintCache(collection) {
  if (fpCache) fpCache.delete(collection);
}

function fpIndexAdd(index, collection, row) {
  const strict = rowFingerprint(collection, row);
  if (strict) {
    if (!index.strict.has(strict)) index.strict.set(strict, []);
    index.strict.get(strict).push(row);
  }
  if (LOOSE_MATCH_COLLECTIONS.has(collection)) {
    const loose = rowDedupeFingerprint(collection, row);
    if (loose) {
      if (!index.loose.has(loose)) index.loose.set(loose, []);
      index.loose.get(loose).push(row);
    }
  }
}

async function fingerprintIndexFor(collection) {
  if (!fpCache) return null;
  let index = fpCache.get(collection);
  if (!index) {
    index = { strict: new Map(), loose: new Map() };
    for (const row of await db[collection].toArray()) fpIndexAdd(index, collection, row);
    fpCache.set(collection, index);
  }
  return index;
}

function fingerprintCacheAdd(collection, row) {
  const index = fpCache?.get(collection);
  if (index) fpIndexAdd(index, collection, row);
}

export async function findLocalByFingerprint(collection, row, { syncId = null } = {}) {
  if (!row || !db[collection]) return null;
  const strictFp = rowFingerprint(collection, row);
  const looseFp = LOOSE_MATCH_COLLECTIONS.has(collection) ? rowDedupeFingerprint(collection, row) : '';
  if (!strictFp && !looseFp) return null;
  let strictMatches = [];
  let looseMatches = [];
  const index = await fingerprintIndexFor(collection);
  if (index) {
    strictMatches = strictFp ? [...(index.strict.get(strictFp) || [])] : [];
    if (looseFp && looseFp !== strictFp) {
      const strictIds = new Set(strictMatches.map((r) => r.id));
      looseMatches = (index.loose.get(looseFp) || []).filter((r) => !strictIds.has(r.id));
    }
  } else {
    const rows = await db[collection].toArray();
    for (const r of rows) {
      if (strictFp && rowFingerprint(collection, r) === strictFp) strictMatches.push(r);
      else if (looseFp && looseFp !== strictFp && rowDedupeFingerprint(collection, r) === looseFp) looseMatches.push(r);
    }
  }
  for (const candidate of [...strictMatches, ...looseMatches]) {
    const meta = await getMetaByLocal(collection, candidate.id);
    if (!meta?.syncId || meta.syncId === syncId) return candidate;
  }
  // Master-data race: two devices created the same logical entity before either
  // synced. Return the local survivor so the caller can tombstone the incoming
  // cloud UUID instead of creating a second local row. Transactional collections
  // stay on the old behaviour (return null → create) to avoid deleting real events.
  if (TOMBSTONE_CLAIMED_COLLECTIONS.has(collection)) {
    const claimed = [...strictMatches, ...looseMatches][0];
    if (claimed) return { ...claimed, __cloudDuplicateOf: true };
  }
  if (CATALOG_MATCH_COLLECTIONS.has(collection)) {
    const catalogMatch = await findLocalByCatalogName(collection, row, syncId);
    if (catalogMatch) return catalogMatch;
  }
  return null;
}

async function findLocalByCatalogName(collection, row, syncId) {
  if (!row || !db[collection]) return null;
  const [categories, groups] = await Promise.all([
    db.categories ? db.categories.toArray() : [],
    db.categoryGroups ? db.categoryGroups.toArray() : [],
  ]);
  const maps = buildCatalogNameMaps(categories, groups);
  const wanted = catalogMatchKey(collection, row, maps);
  const matches = [];
  const candidates = await db[collection].toArray();
  if (wanted) {
    for (const candidate of candidates) {
      if (catalogMatchKey(collection, candidate, maps) === wanted) matches.push(candidate);
    }
  }
  if (!matches.length && collection === 'flows' && !isSharedFlowName(row?.name)) {
    const n = String(row?.name || '').trim().toLocaleLowerCase('he');
    if (n) {
      for (const candidate of candidates) {
        if (String(candidate?.name || '').trim().toLocaleLowerCase('he') !== n) continue;
        const incomingKind = row.flowKind === 'process' ? 'process' : 'product';
        const localKind = candidate.flowKind === 'process' ? 'process' : 'product';
        if (incomingKind !== localKind) continue;
        matches.push(candidate);
      }
    }
  }
  if (!matches.length) return null;
  if (collection === 'flows' && matches.length > 1 && db.flowSteps) {
    const counts = new Map();
    for (const step of await db.flowSteps.toArray()) {
      const id = Number(step.flowId);
      if (!id) continue;
      counts.set(id, (counts.get(id) || 0) + 1);
    }
    matches.sort((a, b) => (counts.get(Number(b.id)) || 0) - (counts.get(Number(a.id)) || 0));
  }
  for (const candidate of matches) {
    const meta = await getMetaByLocal(collection, candidate.id);
    if (!meta?.syncId || meta.syncId === syncId) return candidate;
  }
  if (TOMBSTONE_CLAIMED_COLLECTIONS.has(collection)) {
    return { ...matches[0], __cloudDuplicateOf: true };
  }
  return null;
}

/** Retarget FK fields that point at fromLocalId → toLocalId within one device. */
async function retargetLocalForeignKeys(targetCollection, fromLocalId, toLocalId) {
  if (fromLocalId == null || fromLocalId === '' || toLocalId == null || toLocalId === '') return;
  if (idsEqual(fromLocalId, toLocalId)) return;
  for (const [collection, fks] of Object.entries(COLLECTION_FKS)) {
    if (!shouldRetargetChildOnParentDedupe(targetCollection, collection)) continue;
    const fields = Object.entries(fks).filter(([, dep]) => dep === targetCollection).map(([f]) => f);
    const arrayFields = Object.entries(ARRAY_FKS[collection] || {})
      .filter(([, dep]) => dep === targetCollection).map(([f]) => f);
    const poly = POLYMORPHIC_FKS[collection];
    if ((!fields.length && !arrayFields.length && !poly) || !db[collection]) continue;
    const rows = await db[collection].toArray();
    for (const row of rows) {
      const patch = {};
      for (const field of fields) {
        if (idsEqual(row[field], fromLocalId)) patch[field] = toLocalId;
      }
      for (const field of arrayFields) {
        const vals = row[field];
        if (Array.isArray(vals) && vals.some((v) => idsEqual(v, fromLocalId))) {
          patch[field] = [...new Set(vals.map((v) => (idsEqual(v, fromLocalId) ? toLocalId : v)))];
        }
      }
      if (poly && poly.targets[row[poly.typeField]] === targetCollection
          && idsEqual(row[poly.idField], fromLocalId)) {
        patch[poly.idField] = toLocalId;
      }
      if (Object.keys(patch).length) {
        // Not wrapped in applyingRemote: the retarget is a real local change
        // that must reach the cloud, otherwise cloud children keep pointing at
        // the tombstoned duplicate parent.
        await db[collection].update(row.id, patch);
      }
    }
  }
}

/** Drop a duplicate parent's own content instead of merging it onto the survivor. */
async function deleteOwnedChildrenOf(parentCollection, parentLocalId) {
  const owned = OWNED_CHILD_COLLECTIONS[parentCollection];
  if (!owned?.length) return;
  if (parentLocalId == null || parentLocalId === '') return;
  for (const collection of owned) {
    const fks = COLLECTION_FKS[collection] || {};
    const fields = Object.entries(fks)
      .filter(([, dep]) => dep === parentCollection)
      .map(([field]) => field);
    if (!fields.length || !db[collection]) continue;
    const rows = await db[collection].toArray();
    for (const row of rows) {
      if (fields.some((field) => idsEqual(row[field], parentLocalId))) {
        await deleteLocalDuplicateRow(collection, row);
      }
    }
  }
}

/** Dedupe one collection by rowDedupeFingerprint; returns number removed. */
async function dedupeCollectionByFingerprint(collection) {
  if (collection === 'settings' || !db[collection]) return 0;
  let removed = 0;
  const rows = await db[collection].toArray();
  const groups = new Map();
  for (const row of rows) {
    const fp = rowDedupeFingerprint(collection, row);
    if (!fp) continue;
    if (!groups.has(fp)) groups.set(fp, []);
    groups.get(fp).push(row);
  }
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    list.sort((a, b) => compareDedupeSurvivors(collection, a, b));
    const keep = list[0];
    for (const drop of list.slice(1)) {
      if (collection === 'checklistTasks') {
        await mergeChecklistTaskInto(keep.id, drop.id);
      } else {
        if (collection === 'rawMaterials') {
          await mergeRawMaterialPriceInto(keep, drop);
        }
        await deleteOwnedChildrenOf(collection, drop.id);
        await retargetLocalForeignKeys(collection, drop.id, keep.id);
      }
      await deleteLocalDuplicateRow(collection, drop);
      removed++;
    }
  }
  return removed;
}

/** מעתיק מחיר/שדות חסרים מכפילות ל-survivor לפני מחיקה */
async function mergeRawMaterialPriceInto(keep, drop) {
  if (!keep || !drop) return;
  const patch = {};
  if (!(Number(keep.unitPrice) > 0) && Number(drop.unitPrice) > 0) {
    patch.unitPrice = drop.unitPrice;
    if (drop.unit) patch.unit = drop.unit;
    if (drop.priceUpdatedAt) patch.priceUpdatedAt = drop.priceUpdatedAt;
  }
  if (!(Number(keep.packageWeightGrams) > 0) && Number(drop.packageWeightGrams) > 0) {
    patch.packageWeightGrams = drop.packageWeightGrams;
  }
  if (!(Number(keep.processedPricePerKg) > 0) && Number(drop.processedPricePerKg) > 0) {
    patch.processedPricePerKg = drop.processedPricePerKg;
  }
  if (!sanitizeBarcodeLike(keep.barcode) && sanitizeBarcodeLike(drop.barcode)) {
    patch.barcode = drop.barcode;
  }
  if (!keep.supplierId && drop.supplierId) {
    patch.supplierId = drop.supplierId;
  }
  if (!String(keep.sku || '').trim() && String(drop.sku || '').trim()) {
    patch.sku = String(drop.sku).trim();
  }
  if (!String(keep.notes || '').trim() && String(drop.notes || '').trim()) {
    patch.notes = String(drop.notes).trim();
  }
  if (!(Number(keep.minOrderQty) > 0) && Number(drop.minOrderQty) > 0) {
    patch.minOrderQty = drop.minOrderQty;
  }
  if (!Object.keys(patch).length) return;
  await db.rawMaterials.update(keep.id, patch);
  await enqueueUpsert('rawMaterials', keep.id);
}

function sanitizeBarcodeLike(v) {
  return String(v || '').trim();
}

/** תזרימים כפולים אחרי שחזור: אותו שם. שומרים את העותק עם יותר שלבים. */
async function dedupeFlowsByCatalogName({ localOnly = false } = {}) {
  if (!db.flows) return 0;
  const [flows, steps, categories, groups] = await Promise.all([
    db.flows.toArray(),
    db.flowSteps ? db.flowSteps.toArray() : [],
    db.categories ? db.categories.toArray() : [],
    db.categoryGroups ? db.categoryGroups.toArray() : [],
  ]);
  const maps = buildCatalogNameMaps(categories, groups);
  const stepCounts = new Map();
  for (const step of steps) {
    if (step?.flowId == null || step.flowId === '') continue;
    const id = Number(step.flowId);
    if (!id) continue;
    stepCounts.set(id, (stepCounts.get(id) || 0) + 1);
  }
  const grouped = new Map();
  for (const flow of flows) {
    const key = catalogMatchKey('flows', flow, maps);
    if (!key) continue;
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push({ ...flow, stepCount: stepCounts.get(Number(flow.id)) || 0 });
  }
  let removed = 0;
  for (const list of grouped.values()) {
    if (list.length < 2) continue;
    list.sort((a, b) => compareDedupeSurvivors('flows', a, b));
    const keep = list[0];
    for (const drop of list.slice(1)) {
      await deleteOwnedChildrenOf('flows', drop.id);
      await retargetLocalForeignKeys('flows', drop.id, keep.id);
      await deleteLocalDuplicateRow('flows', drop, { localOnly });
      removed++;
    }
  }
  return removed;
}

let lastFlowFoldAt = 0;

/** מאחד תזרימים כפולים במכשיר בלי למחוק שורות בענן. רץ בפתיחת מסך התזרימים. */
export async function foldRestoreFlowTwins() {
  const now = Date.now();
  if (now - lastFlowFoldAt < 1500) return 0;
  lastFlowFoldAt = now;
  return dedupeFlowsByCatalogName({ localOnly: true });
}

/**
 * One-time local dedupe: same dedupe-fingerprint → keep preferred row, delete rest, retarget FKs.
 */
export async function dedupeLocalSyncCollections() {
  let removed = 0;
  for (const collection of orderedCollections()) {
    removed += await dedupeCollectionByFingerprint(collection);
  }
  removed += await dedupeFlowsByCatalogName();
  // מעבר נוסף: קישורי תזרים עם שמות משימה זהים (אחרי מיזוג ids)
  removed += await dedupeFlowChecklistLinksByName();
  // קטגוריות ספקים לפי תפקיד (אריזות / ניקיון) — גם כשהשמות שונים («אריזה» מול «אריזות»)
  removed += await dedupeSupplierCategoriesByRole();
  // אחרי מיזוג קטגוריות — ספקים/חומרים יכולים לחלוק fingerprint רק עכשיו
  removed += await dedupeCollectionByFingerprint('suppliers');
  removed += await dedupeCollectionByFingerprint('rawMaterials');
  const repaired = await repairOrphanSupplierCategoryLinks();
  return { removed, repaired };
}

/** שמות ברירת-מחדל / seed ישנים — ריקים נמחקים אחרי pull */
const FRESH_SEED_SUPPLIER_CATEGORY_NAMES = new Set([
  'חומרי גלם יבשים',
  'חלב ומוצריו',
  'ירקות ופירות',
  'אריזה',
  'אחר',
]);

// supplierCategoryRoleKey moved to ./sync/collections.js (also used by rowDedupeFingerprint
// there); re-exported below so existing imports from this module keep working.
export {
  supplierCategoryRoleKey,
  supplierCategoryCanonicalName,
  toCloudUpdatedAt,
  planManualLiveSync,
  planPullToRefresh,
  formatManualLiveSyncToast,
  planProductionLabelPush,
};

/**
 * מוחק קטגוריות ברירת-מחדל ריקות (גם אם כבר סונכרנו לענן) —
 * מונע דחיפת/שמירת «אריזה»/«חומרי גלם יבשים» ככפילות מול הקטגוריות האמיתיות.
 * עם syncId — soft-delete לענן דרך deleteLocalDuplicateRow.
 */
export async function pruneUnsyncedEmptySeedSupplierCategories() {
  if (!db.supplierCategories) return 0;
  const rows = await db.supplierCategories.toArray();
  let removed = 0;
  for (const cat of rows) {
    const name = String(cat.name || '').trim();
    if (!FRESH_SEED_SUPPLIER_CATEGORY_NAMES.has(name)) continue;
    const mats = await db.rawMaterials.where('supplierCategoryId').equals(cat.id).count();
    const sups = await db.suppliers.where('categoryId').equals(cat.id).count();
    if (mats > 0 || sups > 0) continue;
    await deleteLocalDuplicateRow('supplierCategories', cat);
    removed += 1;
  }
  return removed;
}

/** ציון העדפה ל-survivor של קטגוריה — יותר נתונים / שם קנוני / דגלים */
async function scoreSupplierCategorySurvivor(cat, role) {
  const mats = await db.rawMaterials.where('supplierCategoryId').equals(cat.id).count();
  const sups = await db.suppliers.where('categoryId').equals(cat.id).count();
  const canonical = supplierCategoryCanonicalName(role);
  const name = String(cat.name || '').trim();
  let score = mats * 100 + sups * 10;
  if (canonical && name === canonical) score += 50;
  if (role === 'raw' && name === 'חומרי גלם יבשים') score -= 20; // seed ישן
  if (role === 'packaging' && name === 'אריזה') score -= 10;
  if (role === 'packaging' && cat.isPackaging) score += 5;
  if (role === 'cleaning' && cat.isCleaning) score += 5;
  // id נמוך יותר = ישן יותר (טיי-ברייקר שלילי קטן) — רק למזהים מספריים
  const nid = Number(cat.id);
  if (Number.isFinite(nid) && nid > 0) score -= Math.min(nid, 1000) * 0.001;
  return score;
}

/** מאחד כפילויות אריזות/ניקיון/חומ״ג גם כשהשם לא זהה בדיוק */
async function dedupeSupplierCategoriesByRole() {
  if (!db.supplierCategories) return 0;
  const rows = await db.supplierCategories.toArray();
  const byRole = new Map();
  for (const row of rows) {
    const role = supplierCategoryRoleKey(row);
    if (!role) continue;
    if (!byRole.has(role)) byRole.set(role, []);
    byRole.get(role).push(row);
  }
  let removed = 0;
  for (const [role, list] of byRole.entries()) {
    if (list.length < 2) {
      // גם בודד — נרמל שם/דגלים אם צריך
      if (list.length === 1) {
        const keep = list[0];
        const patch = {};
        const canonical = supplierCategoryCanonicalName(role);
        if (role === 'cleaning' && !keep.isCleaning) {
          patch.isCleaning = true;
          patch.isPackaging = false;
        }
        if (role === 'packaging' && !keep.isPackaging) {
          patch.isPackaging = true;
          patch.isCleaning = false;
        }
        if (canonical && String(keep.name || '').trim() !== canonical
            && (FRESH_SEED_SUPPLIER_CATEGORY_NAMES.has(String(keep.name || '').trim())
              || (role === 'raw' && /יבשים/.test(String(keep.name || '')))
              || (role === 'import' && /יי?בוא/.test(String(keep.name || ''))))) {
          patch.name = canonical;
        }
        if (Object.keys(patch).length) {
          await db.supplierCategories.update(keep.id, patch);
          await enqueueUpsert('supplierCategories', keep.id);
        }
      }
      continue;
    }
    const scored = [];
    for (const row of list) {
      scored.push({ row, score: await scoreSupplierCategorySurvivor(row, role) });
    }
    scored.sort((a, b) => b.score - a.score);
    const keep = scored[0].row;
    const patch = {};
    const canonical = supplierCategoryCanonicalName(role);
    if (role === 'cleaning' && !keep.isCleaning) {
      patch.isCleaning = true;
      patch.isPackaging = false;
    }
    if (role === 'packaging' && !keep.isPackaging) {
      patch.isPackaging = true;
      patch.isCleaning = false;
    }
    if (canonical && String(keep.name || '').trim() !== canonical) {
      // רק אם השם הוא seed/וריאציה של אותו תפקיד — לא לדרוס שם מותאם אישית
      const keepName = String(keep.name || '').trim();
      if (FRESH_SEED_SUPPLIER_CATEGORY_NAMES.has(keepName)
          || /^אריז/.test(keepName)
          || /^חומרי\s*גלם/.test(keepName)
          || /ניקיון/.test(keepName)
          || (/יי?בוא/.test(keepName) && /מתכו/.test(keepName))) {
        patch.name = canonical;
      }
    }
    if (Object.keys(patch).length) {
      await db.supplierCategories.update(keep.id, patch);
      await enqueueUpsert('supplierCategories', keep.id);
    }
    for (const { row: drop } of scored.slice(1)) {
      await retargetLocalForeignKeys('supplierCategories', drop.id, keep.id);
      await deleteLocalDuplicateRow('supplierCategories', drop);
      removed += 1;
    }
  }
  return removed;
}

/**
 * מתקן שיוך קטגוריות:
 * 1) ספקים/חומרים יתומים (categoryId חסר/נמחק)
 * 2) חומרים ששויכו בטעות ל«אריזות» בלי packagingKind → חוזרים לחומ״ג
 * 3) ספקים לפי רוב תפקיד החומרים שלהם
 * ברירת מחדל תמיד חומ״ג — לעולם לא אריזות.
 */
export async function repairOrphanSupplierCategoryLinks() {
  if (!db.supplierCategories || !db.suppliers || !db.rawMaterials) return 0;

  const catsQuick = await db.supplierCategories.toArray();
  const byIdQuick = new Map(catsQuick.map((c) => [idKey(c.id), c]));
  const materials = await db.rawMaterials.toArray();
  const suppliers = await db.suppliers.toArray();

  // סריקה מהירה — אם הכל כבר משויך נכון, לא נוגעים ב-DB
  let likelyNeedsWork = !catsQuick.length;
  if (!likelyNeedsWork) {
    for (const m of materials) {
      const role = inferRawMaterialSupplierRole(m, byIdQuick);
      const cat = mapGetById(byIdQuick, m.supplierCategoryId);
      const curRole = supplierCategoryRoleKey(cat);
      const fakePack = role !== 'packaging' && !!m.packagingKind;
      if (!cat || curRole !== role || fakePack) {
        // import vs raw: שמר על import אם זה התפקיד
        if (role === 'raw' && curRole === 'import') continue;
        if (role === 'import' && curRole === 'import') continue;
        if (role === 'raw' && !curRole && cat && !cat.isPackaging && !cat.isCleaning) continue;
        likelyNeedsWork = true;
        break;
      }
    }
  }
  if (!likelyNeedsWork) {
    for (const s of suppliers) {
      if (!mapGetById(byIdQuick, s.categoryId)) {
        likelyNeedsWork = true;
        break;
      }
    }
  }
  if (!likelyNeedsWork) return 0;

  const byRole = await ensureRoleSupplierCategories();
  const rawCat = byRole.get('raw');
  const packCat = byRole.get('packaging');
  const cleanCat = byRole.get('cleaning');
  if (!rawCat) return 0;

  const cats = await db.supplierCategories.toArray();
  const byId = new Map(cats.map((c) => [idKey(c.id), c]));
  const roleCat = (role) => {
    if (role === 'packaging') return packCat || rawCat;
    if (role === 'cleaning') return cleanCat || rawCat;
    if (role === 'import') {
      const imp = cats.find((c) => supplierCategoryRoleKey(c) === 'import');
      return imp || rawCat;
    }
    return rawCat;
  };

  let fixed = 0;
  const matRoleById = new Map();
  const packNameRe = /קרטון|קופס|מגש|שקית|ניילון|מדבק|סרט|לוגו|מכסה|אלומינ|כפפ|מנשא|מיכל|תבנית|אריז|פלסטיק|פואל|פויל|רדיד/;

  for (const m of materials) {
    const role = inferRawMaterialSupplierRole(m, byId);
    matRoleById.set(idKey(m.id), role);
    const target = roleCat(role);
    if (!target) continue;
    const cat = mapGetById(byId, m.supplierCategoryId);
    const alreadyOk = !!cat && idsEqual(m.supplierCategoryId, target.id);
    const clearFakePackaging = role !== 'packaging' && !!m.packagingKind
      && !packNameRe.test(String(m.name || ''));
    if (alreadyOk && !clearFakePackaging) continue;
    const patch = { supplierCategoryId: target.id };
    if (clearFakePackaging || (role === 'cleaning' && m.packagingKind)) {
      patch.packagingKind = null;
      patch.packUnitsCount = null;
      patch.packProductsPerUnit = null;
      patch.packLinkedProductId = null;
      patch.packLinkedCategoryId = null;
    }
    await db.rawMaterials.update(m.id, patch);
    await enqueueUpsert('rawMaterials', m.id);
    fixed += 1;
  }

  for (const s of suppliers) {
    const mats = materials.filter((m) => idsEqual(m.supplierId, s.id));
    const counts = { raw: 0, packaging: 0, cleaning: 0, import: 0 };
    for (const m of mats) {
      const role = matRoleById.get(idKey(m.id)) || 'raw';
      counts[role] = (counts[role] || 0) + 1;
    }
    let bestRole = 'raw';
    let bestCount = -1;
    for (const role of ['raw', 'cleaning', 'packaging', 'import']) {
      const n = counts[role] || 0;
      if (n > bestCount) {
        bestCount = n;
        bestRole = role;
      }
    }
    let target;
    if (!mats.length) {
      const cur = mapGetById(byId, s.categoryId);
      const curRole = supplierCategoryRoleKey(cur);
      target = curRole ? roleCat(curRole) : rawCat;
    } else {
      target = roleCat(bestRole);
    }
    if (!target) continue;
    if (idsEqual(s.categoryId, target.id) && mapGetById(byId, s.categoryId)) continue;
    await db.suppliers.update(s.id, { categoryId: target.id });
    await enqueueUpsert('suppliers', s.id);
    fixed += 1;
  }

  return fixed;
}

/** Prefer the survivor that matches cloud cleanup (richest material link, then oldest id). */
function compareDedupeSurvivors(collection, a, b) {
  if (collection === 'recipeIngredients') {
    const aMat = a.rawMaterialId != null && a.rawMaterialId !== '' ? 1 : 0;
    const bMat = b.rawMaterialId != null && b.rawMaterialId !== '' ? 1 : 0;
    if (bMat !== aMat) return bMat - aMat;
  }
  if (collection === 'productionEntries') {
    const aRun = a.runId != null && a.runId !== '' ? 1 : 0;
    const bRun = b.runId != null && b.runId !== '' ? 1 : 0;
    if (bRun !== aRun) return bRun - aRun;
  }
  if (collection === 'runPreparationChecks' || collection === 'runCleaningChecks') {
    const aChecked = a.checked ? 1 : 0;
    const bChecked = b.checked ? 1 : 0;
    if (bChecked !== aChecked) return bChecked - aChecked;
  }
  if (collection === 'managerPlanItems') {
    const aDone = a.done ? 1 : 0;
    const bDone = b.done ? 1 : 0;
    if (bDone !== aDone) return bDone - aDone;
  }
  if (collection === 'checklistTasks') {
    // עדיפות למשימה עם categoryId (אחרי מיגרציה) על פני עותק ישן בלי קטגוריה
    const aCat = a.categoryId != null && a.categoryId !== '' ? 1 : 0;
    const bCat = b.categoryId != null && b.categoryId !== '' ? 1 : 0;
    if (bCat !== aCat) return bCat - aCat;
  }
  if (collection === 'rawMaterials') {
    // אחרי הזנת מחירים במכשיר אחר — לשמור את השורה עם מחיר
    const aPrice = Number(a.unitPrice) > 0 ? 1 : 0;
    const bPrice = Number(b.unitPrice) > 0 ? 1 : 0;
    if (bPrice !== aPrice) return bPrice - aPrice;
  }
  if (collection === 'supplierCategories') {
    const aFlag = (a.isPackaging || a.isCleaning) ? 1 : 0;
    const bFlag = (b.isPackaging || b.isCleaning) ? 1 : 0;
    if (bFlag !== aFlag) return bFlag - aFlag;
  }
  if (collection === 'flows') {
    const aSteps = Number(a.stepCount) || 0;
    const bSteps = Number(b.stepCount) || 0;
    if (bSteps !== aSteps) return bSteps - aSteps;
    if (!!b.isDefault !== !!a.isDefault) return (b.isDefault ? 1 : 0) - (a.isDefault ? 1 : 0);
    return (Number(b.id) || 0) - (Number(a.id) || 0);
  }
  return (a.id - b.id);
}

/**
 * מיזוג משימת צ׳קליסט כפולה: מעביר קישורים/צ׳קים ל-keep, מוחק כפילויות
 * שאי אפשר לעדכן בגלל אינדקס ייחודי [flowId+checklistTaskId] / [runId+flowPreparationId].
 */
async function mergeChecklistTaskInto(keepId, dropId) {
  const keep = Number(keepId);
  const drop = Number(dropId);
  if (!keep || !drop || keep === drop) return;

  const dropLinks = await db.flowChecklistItems.where('checklistTaskId').equals(drop).toArray();
  for (const link of dropLinks) {
    const existing = await db.flowChecklistItems
      .where('[flowId+checklistTaskId]')
      .equals([link.flowId, keep])
      .first();
    if (existing) {
      await deleteLocalDuplicateRow('flowChecklistItems', link);
    } else {
      await db.flowChecklistItems.update(link.id, { checklistTaskId: keep });
      await enqueueUpsert('flowChecklistItems', link.id);
    }
  }

  const dropChecks = await db.runPreparationChecks.where('flowPreparationId').equals(drop).toArray();
  for (const check of dropChecks) {
    const existing = await db.runPreparationChecks
      .where('[runId+flowPreparationId]')
      .equals([check.runId, keep])
      .first();
    if (existing) {
      if (check.checked && !existing.checked) {
        await db.runPreparationChecks.update(existing.id, {
          checked: true,
          checkedAt: check.checkedAt || new Date().toISOString(),
        });
        await enqueueUpsert('runPreparationChecks', existing.id);
      }
      await deleteLocalDuplicateRow('runPreparationChecks', check);
    } else {
      await db.runPreparationChecks.update(check.id, { flowPreparationId: keep });
      await enqueueUpsert('runPreparationChecks', check.id);
    }
  }

  if (db.managerPlanItems) {
    const planItems = await db.managerPlanItems
      .filter((i) => Number(i.flowPreparationId) === drop)
      .toArray();
    for (const item of planItems) {
      await db.managerPlanItems.update(item.id, { flowPreparationId: keep });
      await enqueueUpsert('managerPlanItems', item.id);
    }
  }
}

async function deleteLocalDuplicateRow(collection, row, { localOnly = false } = {}) {
  const dropKey = localKeyOf(collection, row);
  const dropMeta = await getMetaByLocal(collection, dropKey);
  invalidateFingerprintCache(collection);
  beginRemoteApply();
  try {
    await db[collection].delete(row.id);
  } finally {
    endRemoteApply();
  }
  if (localOnly || !dropMeta?.syncId) {
    await db.syncMeta.where('[collection+localKey]').equals([collection, dropKey]).delete();
    return;
  }
  await markMetaDeleted(collection, dropKey, syncNowISO());
  await enqueue({ type: 'delete', collection, localKey: dropKey });
}

/**
 * אחרי מיזוג משימות: מסיר קישורי תזרים כפולים לאותו שם משימה באותו תזרים.
 */
export async function dedupeFlowChecklistLinksByName() {
  let removed = 0;
  if (!db.flowChecklistItems || !db.checklistTasks) return removed;
  const links = await db.flowChecklistItems.toArray();
  const byFlow = new Map();
  for (const link of links) {
    if (!byFlow.has(link.flowId)) byFlow.set(link.flowId, []);
    byFlow.get(link.flowId).push(link);
  }
  for (const flowLinks of byFlow.values()) {
    const seen = new Map(); // normName → keep link
    const sorted = [...flowLinks].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.id - b.id);
    for (const link of sorted) {
      // המשימה לא במכשיר: אולי עוד לא ירדה מהענן. זו לא כפילות, ומחיקה כאן הייתה עולה לענן ולכל המכשירים.
      const tid = Number(link.checklistTaskId);
      const task = tid ? await db.checklistTasks.get(tid) : null;
      if (!task) continue;
      const key = String(task.name || '').trim().toLocaleLowerCase('he');
      if (!key) continue;
      if (!seen.has(key)) {
        seen.set(key, link);
        continue;
      }
      await deleteLocalDuplicateRow('flowChecklistItems', link);
      removed++;
    }
  }
  return removed;
}

/** כמה זמן רישום חדש בלי קישור לענן נחשב «עוד לא נשלח» גם אם עדיין לא נכנס לתור. */
const FRESH_ENTRY_MS = 10 * 60 * 1000;

/**
 * רישום ייצור שנרשם כאן ועוד לא נשלח, ומגיע מהענן רישום אחר לאותו יום, מוצר ואצווה.
 * כמות שונה (או אחד ידני ואחד מעגלות) = שני רישומים נפרדים — אסור שאחד ידרוס את השני.
 * עותק ישן שאין לו שליחה ממתינה (אחרי שחזור) — לא נחשב, והענן מעדכן אותו כמו תמיד.
 */
async function isSeparateUnsentEntry(local, incoming) {
  const sameQuantity = Number(local.quantity) === Number(incoming.quantity);
  const sameSource = !!local.trolleyIds?.length === !!incoming.trolleyIds?.length;
  if (sameQuantity && sameSource) return false;
  const age = Date.now() - Date.parse(local.updatedAt || '');
  if (age >= 0 && age < FRESH_ENTRY_MS) return true;
  const waiting = await db.syncQueue
    .where('status')
    .anyOf('pending', 'error')
    .filter((op) => op.collection === 'productionEntries' && op.type !== 'delete'
      && String(op.localKey) === String(local.id))
    .first();
  return !!waiting;
}

async function applyRemoteRow(collection, cloudRow, deviceId, {
  allowUnresolvedFks = false,
  skipUnchanged = false,
  preferRemote = false,
  protectCloud = false,
} = {}) {
  if (!cloudRow?.id) return false;

  const syncId = cloudRow.id;
  if (collectProductionEntryIds && collection === 'productionEntries' && !cloudRow.deleted_at) {
    collectProductionEntryIds.add(syncId);
  }
  if (collectAliveByCollection && !cloudRow.deleted_at) {
    collectAliveByCollection.get(collection)?.add(syncId);
  }
  const remoteUpdated = cloudRow.updated_at;
  let existingMeta = await getMetaBySyncId(syncId);

  if (collection === 'settings') {
    const settingKey = String(cloudRow.payload?.key || existingMeta?.localKey || '');
    if (isLocalOnlySetting(settingKey)) return true;
  }

  if (cloudRow.deleted_at) {
    if (existingMeta) {
      const local = await readLocalRecord(collection, existingMeta.localKey);
      if (local) {
        // לפני מחיקת קטגוריית ספק — העבר ספקים/חומרים ל-survivor לפי תפקיד
        // (אחרת הם נעלמים מטאב «ספקים» כיתומים).
        if (collection === 'supplierCategories') {
          const dropId = Number(existingMeta.localKey);
          const role = supplierCategoryRoleKey(local);
          const cats = await db.supplierCategories.toArray();
          let survivor = null;
          if (role) {
            survivor = cats.find((c) => Number(c.id) !== dropId && supplierCategoryRoleKey(c) === role);
          }
          // אל תבחר אריזות כברירת מחדל לכל מחיקה — העדף חומ״ג
          if (!survivor) {
            survivor = cats.find((c) => Number(c.id) !== dropId && supplierCategoryRoleKey(c) === 'raw')
              || cats.find((c) => Number(c.id) !== dropId && !c.isPackaging && !c.isCleaning)
              || cats.find((c) => Number(c.id) !== dropId);
          }
          if (survivor) {
            await retargetLocalForeignKeys('supplierCategories', dropId, survivor.id);
          }
        }
        invalidateFingerprintCache(collection);
        beginRemoteApply();
        try {
          if (collection === 'settings') await db.settings.delete(existingMeta.localKey);
          else await db[collection].delete(Number(existingMeta.localKey));
        } finally {
          endRemoteApply();
        }
      }
      await upsertMeta({
        collection,
        localKey: existingMeta.localKey,
        syncId,
        updatedAt: remoteUpdated,
        deletedAt: cloudRow.deleted_at,
      });
    }
    return true;
  }

  // שורה שנשמרה בלי מוצר לא נספרת במסך החודש. מושכים אותה שוב גם אם החותמת זהה.
  const relinkAgain = collection === 'productionEntries'
    && existingMeta
    && !cloudRow.deleted_at
    && await productionEntryNeedsCloudAgain(existingMeta);

  if (!relinkAgain && !preferRemote && existingMeta?.deletedAt) {
    // Tombstone local — never resurrect from cloud until a newer non-deleted remote wins.
    if (!shouldApplyRemote(existingMeta.updatedAt, remoteUpdated)) return false;
  }

  if (!relinkAgain && !preferRemote && existingMeta && !shouldApplyRemote(existingMeta.updatedAt, remoteUpdated)) {
    // Local mapping is newer (or equal). If the row is still here, keep it.
    // If the row is missing, it was deleted locally — do NOT recreate from older cloud data
    // (this used to revive materials right after merge/absorb).
    return false;
  }

  // Incremental pulls overlap the previous window, and every push comes back as
  // an echo: a row this device already holds at exactly this version is a no-op.
  // (Full pulls still re-apply, that is how repair passes restore bad local FKs.)
  if (!relinkAgain && skipUnchanged && existingMeta && !existingMeta.deletedAt
      && existingMeta.syncId === syncId
      && Date.parse(existingMeta.updatedAt) === Date.parse(remoteUpdated)) {
    return false;
  }

  // Local change not yet flushed (delete or edit) — it is newer than this cloud
  // row and will win once pushed. Applying the cloud row first used to overwrite
  // the unsent edit, and the queued push then re-uploaded the old values.
  if (!relinkAgain && !preferRemote && existingMeta) {
    // רק פעולה שעוד לא נשלחה. 'error' כבר נכשלה — אל תחסום מחיר/מנה שהגיעו מהענן.
    const pendingLocal = await db.syncQueue
      .where('status')
      .equals('pending')
      .filter((op) => (
        op.collection === collection
        && String(op.localKey) === String(existingMeta.localKey)
      ))
      .first();
    if (pendingLocal) return false;
  }

  /** זמן הסנכרון האחרון של השורה כאן (null = השורה עוד לא קושרה לענן) */
  const metaUpdatedBefore = existingMeta?.updatedAt || null;

  const { payload, unresolved } = await remapFksToLocalIds(collection, cloudRow.payload || {});

  if (collection === 'productionEntries') {
    const linked = await relinkProductionEntryProduct(payload);
    if (linked) {
      const idx = unresolved.indexOf('productId');
      if (idx >= 0) unresolved.splice(idx, 1);
    }
  }

  if (unresolved.length && !allowUnresolvedFks) return 'defer';

  if (unresolved.length) {
    // Last resort: keep whatever the local row already has instead of writing a
    // UUID (or null) into a numeric FK, which would orphan the row.
    const local = existingMeta ? await readLocalRecord(collection, existingMeta.localKey) : null;
    for (const field of unresolved) {
      if (local && local[field] != null && local[field] !== '') {
        payload[field] = local[field];
      } else {
        delete payload[field];
      }
    }
  }

  if (collection === 'settings') {
    const key = payload.key || existingMeta?.localKey;
    if (!key) return false;
    beginRemoteApply();
    try {
      await db.settings.put({ key, value: payload.value });
      await upsertMeta({ collection, localKey: key, syncId, updatedAt: remoteUpdated });
    } finally {
      endRemoteApply();
    }
    return true;
  }

  // Match existing local row by fingerprint to avoid duplicates from multi-device seed
  if (!existingMeta) {
    let match = await findLocalByFingerprint(collection, payload, { syncId });
    if (match && collection === 'productionEntries' && !preferRemote
        && await isSeparateUnsentEntry(match, payload)) match = null;
    if (match) {
      if (match.__cloudDuplicateOf) {
        // מכשיר קורא לא מוחק שורה בענן. במשיכה הראשונה הענן מעדכן את העותק המקומי.
        // תזרימים/קטלוג אחרי שחזור: משייכים את ה-UUID החדש לשורה הקיימת במקום ליצור כפילות.
        if (protectCloud && !preferRemote && !CATALOG_MATCH_COLLECTIONS.has(collection)) return true;
        if ((protectCloud && preferRemote) || CATALOG_MATCH_COLLECTIONS.has(collection)) {
          existingMeta = {
            collection,
            localKey: String(match.id),
            syncId,
            updatedAt: remoteUpdated,
          };
        } else {
          // Same logical category/material already linked to another cloud UUID.
          // Soft-delete the incoming cloud row so pull stops recreating local chips.
          await tombstoneCloudDuplicate(collection, syncId, deviceId);
          if (collection === 'rawMaterials') {
            await mergeRawMaterialPriceInto(match, payload);
          }
          return true;
        }
      }
      existingMeta = {
        collection,
        localKey: String(match.id),
        syncId,
        updatedAt: remoteUpdated,
      };
    }
  }

  if (existingMeta) invalidateFingerprintCache(collection);
  beginRemoteApply();
  try {
    if (existingMeta) {
      const localId = Number(existingMeta.localKey);
      const { id: _drop, ...rest } = payload;
      let patch = rest;
      if (CATALOG_MATCH_COLLECTIONS.has(collection) && !preferRemote) {
        const local = await readLocalRecord(collection, existingMeta.localKey);
        if (local) {
          const { id: _localId, ...localRest } = local;
          patch = mergeCatalogRecord(localRest, rest, {
            remoteUpdatedAt: local.updatedAt,
            incomingUpdatedAt: payload.updatedAt || remoteUpdated,
            // הענן השתנה אחרי הסנכרון האחרון שלנו ואין כאן שינוי ממתין — הענן מנצח.
            // בלי זה שורה מקומית בלי updatedAt התעלמה מהשינוי הראשון שהגיע ממכשיר אחר.
            incomingWins: !!existingMeta.syncId && metaUpdatedBefore != null
              && Date.parse(remoteUpdated) > Date.parse(metaUpdatedBefore),
          });
        }
      }
      let localKey = existingMeta.localKey;
      const updated = Number.isFinite(localId) ? await db[collection].update(localId, patch) : 0;
      if (!updated) {
        // Re-create under the same local id where possible, so numeric FKs on rows
        // that survived keep resolving to it.
        const addedId = Number.isFinite(localId)
          ? await db[collection].add({ ...patch, id: localId })
          : await db[collection].add(patch);
        localKey = String(addedId);
      }
      await upsertMeta({
        collection,
        localKey,
        syncId,
        updatedAt: remoteUpdated,
        base: await syncBaseFor(collection, localKey),
      });
    } else {
      const { id: _drop, ...rest } = payload;
      const newId = await db[collection].add(rest);
      fingerprintCacheAdd(collection, { ...rest, id: newId });
      await upsertMeta({
        collection,
        localKey: String(newId),
        syncId,
        updatedAt: remoteUpdated,
        base: await syncBaseFor(collection, String(newId)),
      });
    }
  } finally {
    endRemoteApply();
  }
  return true;
}

/** PostgREST default max-rows is 1000; without paging a new device never sees the rest. */
export const PULL_PAGE_SIZE = 1000;

/**
 * Incremental pulls re-read this much before the last cursor. A row is stamped
 * just before its POST commits, so a pull running at that moment can miss it
 * while already moving the cursor past it; the overlap picks such rows up on the
 * next tick (rows already held are skipped cheaply, see skipUnchanged).
 */
export const PULL_OVERLAP_MS = 2 * 60 * 1000;
/** בלי כותרת Date (CORS) אי אפשר למדוד את שעוון השרת — חלון רחב יותר לא מפספס כתיבה. */
export const PULL_UNMEASURED_OVERLAP_MS = 15 * 60 * 1000;

/**
 * `after` = last row of the previous page (keyset paging). Offset paging skipped
 * a row whenever another device edited an earlier row mid-pull — the edited row
 * moves to the end and everything behind it shifts one place back.
 */
export function buildCollectionPullPath(collection, {
  since = null, after = null, offset = 0, limit = PULL_PAGE_SIZE,
} = {}) {
  const table = tableOf(collection);
  const safeLimit = Math.max(1, Number(limit) || PULL_PAGE_SIZE);
  let path = `/${table}?kitchen_id=eq.${encodeURIComponent(KITCHEN_ID)}&select=*&order=updated_at.asc,id.asc&limit=${safeLimit}`;
  if (after?.updatedAt && after?.id) {
    const ts = String(after.updatedAt).replace(/"/g, '');
    const id = String(after.id).replace(/[^0-9a-fA-F-]/g, '');
    path += `&or=${encodeURIComponent(`(updated_at.gt."${ts}",and(updated_at.eq."${ts}",id.gt.${id}))`)}`;
  } else {
    path += `&offset=${Math.max(0, Number(offset) || 0)}`;
  }
  if (since) path += `&updated_at=gt.${encodeURIComponent(since)}`;
  return path;
}

/** Cursor for an incremental pull: last pull minus the overlap window. */
export function incrementalPullSince(
  lastPullAt,
  serverNowMs = Date.now() + serverClockOffsetMs,
  clockMeasured = true,
) {
  const last = lastPullAt ? Date.parse(lastPullAt) : NaN;
  if (!Number.isFinite(last)) return null;
  // A cursor in the future (saved while this device's clock ran fast) would hide
  // every new row — fall back to a full pull once.
  if (last > serverNowMs + 60 * 1000) return null;
  const overlap = clockMeasured ? PULL_OVERLAP_MS : PULL_UNMEASURED_OVERLAP_MS;
  return new Date(last - overlap).toISOString();
}

const PULL_MAX_PAGES = 500;

export async function pullCollection(collection, {
  since, deferred, skipUnchanged = false, preferRemote = false, protectCloud = false,
} = {}) {
  const cfg = await getSupabaseBackupConfig();
  if (!cfg.supabaseUrl || !cfg.anonKey) return 0;
  const deviceId = await getOrCreateDeviceId();
  let applied = 0;
  let after = null;
  for (let page = 0; page < PULL_MAX_PAGES; page++) {
    let rows;
    try {
      rows = await supabaseFetch(cfg, buildCollectionPullPath(collection, { since, after }));
    } catch (err) {
      if (!after) throw err;
      // עמוד המשך לפי מזהה נכשל — ממשיכים לפי מיקום כדי לא לאבד את שורות הייצור החדשות.
      rows = await supabaseFetch(cfg, buildCollectionPullPath(collection, {
        since,
        offset: page * PULL_PAGE_SIZE,
      }));
    }
    if (!Array.isArray(rows) || !rows.length) break;
    for (const row of rows) {
      const ok = await applyRemoteRow(collection, row, deviceId, { skipUnchanged, preferRemote, protectCloud });
      if (ok === 'defer') {
        if (deferred) deferred.push({ collection, row });
        continue;
      }
      if (ok) applied++;
    }
    if (rows.length < PULL_PAGE_SIZE) break;
    const last = rows[rows.length - 1];
    after = { updatedAt: last.updated_at, id: last.id };
  }
  return applied;
}

async function ensureServerClock(cfg) {
  if (serverClockMeasured) return;
  try {
    await supabaseFetch(cfg, '/sync_app_settings?select=id&limit=1');
  } catch { /* the pull itself will surface real errors */ }
}

let pullInFlight = null;
let pullInFlightFull = false;

/** משיכות שכותבות ל-IndexedDB רצות אחת אחרי השנייה, כדי לא ליצור כפילות. */
let applyTail = Promise.resolve();

function afterApplies(task) {
  const run = applyTail.then(task, task);
  applyTail = run.then(() => undefined, () => undefined);
  return run;
}

/**
 * Serialised: the 15s timer, tab focus, «סנכרן עכשיו» and startup could run two
 * pulls at once, and two pulls applying the same new cloud row both found no
 * local match and both inserted it — a duplicate on the new computer.
 */
export async function pullAllCollections({
  full = false, preferRemote = false, forceProtectCloud = false,
} = {}) {
  if (pullInFlight) {
    if (!full || pullInFlightFull) return pullInFlight;
    try { await pullInFlight; } catch { /* run the full pull anyway */ }
    return pullAllCollections({ full, preferRemote, forceProtectCloud });
  }
  pullInFlightFull = full;
  pullInFlight = runPull({ full, preferRemote, forceProtectCloud }).finally(() => { pullInFlight = null; });
  return pullInFlight;
}

let relinkedThisSession = false;

/**
 * אחרי משיכה: קישור שהגיע לפני הפריט שלו, או ממכשיר עם מספרים אחרים, מתוקן כאן.
 * כתיבה מקומית בלבד — לא נשלחת לענן. תקלה כאן לא מפילה את המשיכה.
 */
async function relinkAfterPull(applied) {
  if (!(applied > 0) && relinkedThisSession) return;
  try {
    await relinkLocalRefs({
      write: async (fn) => {
        beginRemoteApply();
        try { return await fn(); } finally { endRemoteApply(); }
      },
    });
    relinkedThisSession = true;
  } catch (err) {
    reportSyncError('relink local refs', err);
  }
}

/** בדיקת השלמה לשינויי קטלוג שנשלחו באיחור (ראו planCatchUpPull). */
export async function pullCatchUp(since) {
  if (!since || pullInFlight) return { applied: 0, skipped: true };
  pullInFlightFull = false;
  pullInFlight = runPull({ catchUpSince: since }).finally(() => { pullInFlight = null; });
  return pullInFlight;
}

async function runPull({
  full = false, preferRemote = false, exclusive = false, forceProtectCloud = false, catchUpSince = null,
} = {}) {
  if (!exclusive) {
    return afterApplies(() => runPull({
      full, preferRemote, exclusive: true, forceProtectCloud, catchUpSince,
    }));
  }
  if (authHalted) return { applied: 0 };
  const live = await getLiveSyncSettings();
  if (!live.enabled) return { applied: 0 };
  const cfg = await getSupabaseBackupConfig();
  if (!cfg.supabaseUrl || !cfg.anonKey) return { applied: 0 };
  await ensureServerClock(cfg);
  const catchUp = !full && !!catchUpSince;
  const since = catchUp ? catchUpSince : full ? null : incrementalPullSince(
    live.lastPullAt,
    Date.now() + serverClockOffsetMs,
    serverClockMeasured,
  );
  const skipUnchanged = !!since;
  const protectCloud = forceProtectCloud === true
    || (isCloudFirstEnabled(live) && !isCutoverDevice(live));
  const deferred = [];
  const pullOpts = { since, deferred, skipUnchanged, preferRemote, protectCloud };
  let applied = 0;
  // Cursor = pull start on the server clock. Converted at the end, with the
  // offset measured by this pull's own responses.
  const pullStartedLocalMs = Date.now();
  fpCache = new Map();
  clearProductionProductCache();
  try {
    let pullError = null;
    for (const collection of orderedCollections()) {
      // השלמה — רק קטלוג. רישומי ייצור נחתמים בזמן השרת ולא מתאחרים.
      if (catchUp && PRODUCTION_HISTORY_COLLECTIONS.includes(collection)) continue;
      try {
        applied += await pullCollection(collection, pullOpts);
      } catch (err) {
        pullError = err;
        console.warn('live sync pull', collection, err);
      }
    }
    // Second pass: rows whose parents were only created during this pull.
    if (deferred.length) {
      const deviceId = await getOrCreateDeviceId();
      const stillDeferred = [];
      for (const { collection, row } of deferred) {
        const ok = await applyRemoteRow(collection, row, deviceId, { preferRemote, protectCloud });
        if (ok === 'defer') stillDeferred.push({ collection, row });
        else if (ok) applied++;
      }
      // Anything still unresolved is applied without touching its dangling FKs.
      for (const { collection, row } of stillDeferred) {
        const ok = await applyRemoteRow(collection, row, deviceId, { allowUnresolvedFks: true, preferRemote, protectCloud });
        if (ok && ok !== 'defer') applied++;
      }
    }
    fpCache = null;
    clearProductionProductCache();
    if (pullError) {
      const classified = classifyLiveSyncError(pullError);
      await saveLiveSyncSettings({
        lastError: classified.message || String(pullError.message || pullError),
        lastErrorKind: classified.kind,
      });
    } else if (catchUp) {
      // השלמה לא מזיזה את סמן המשיכה הרגיל
      await saveLiveSyncSettings({ lastCatchUpAt: new Date().toISOString() });
    } else {
      await saveLiveSyncSettings({
        lastPullAt: new Date(pullStartedLocalMs + serverClockOffsetMs).toISOString(),
        lastError: null,
        lastErrorKind: null,
        clockSkewMs: serverClockOffsetMs,
      });
    }
    await relinkAfterPull(applied);
    if (applied > 0) {
      try { await coerceSupplierNumericFks(); } catch { /* ignore */ }
      try { await reconcileRawMaterialPricesFromHistory(); } catch { /* ignore */ }
      if (!collectProductionEntryIds) emitStatus({ applied });
    }
  } catch (err) {
    const classified = classifyLiveSyncError(err);
    await saveLiveSyncSettings({
      lastError: classified.message || String(err.message || err),
      lastErrorKind: classified.kind,
    });
    throw err;
  } finally {
    fpCache = null;
    clearProductionProductCache();
  }
  return { applied };
}

let lastRecentProductionPullMs = 0;

/**
 * מושך את רישום הייצור מהיום, בלי קשר לסמן המשיכה הכללי.
 * סמן שעבר את זמן השמירה בטלפון דילג על הרישום ולא חזר אליו.
 */
export function pullRecentProductionHistory({ notify = true, force = false } = {}) {
  if (!force && Date.now() - lastRecentProductionPullMs < RECENT_PRODUCTION_MIN_GAP_MS) {
    return Promise.resolve({ applied: 0, skipped: true });
  }
  lastRecentProductionPullMs = Date.now();
  return afterApplies(() => pullRecentProductionHistoryNow(notify));
}

async function pullRecentProductionHistoryNow(notify) {
  if (authHalted) return { applied: 0 };
  const live = await getLiveSyncSettings();
  if (!live.enabled) return { applied: 0 };
  const cfg = await getSupabaseBackupConfig();
  if (!cfg.supabaseUrl || !cfg.anonKey) return { applied: 0 };
  const since = recentProductionPullSince(new Date());
  const reader = readerGuard.active || (isCloudFirstEnabled(live) && !isCutoverDevice(live));
  const deferred = [];
  const opts = {
    since,
    deferred,
    skipUnchanged: true,
    preferRemote: reader,
    protectCloud: reader,
  };
  let applied = 0;
  fpCache = new Map();
  clearProductionProductCache();
  try {
    for (const collection of PRODUCTION_HISTORY_COLLECTIONS) {
      try {
        applied += await pullCollection(collection, opts);
      } catch (err) {
        console.warn('recent production pull', collection, err);
      }
    }
    const deviceId = await getOrCreateDeviceId();
    const stillDeferred = [];
    for (const item of deferred) {
      const ok = await applyRemoteRow(item.collection, item.row, deviceId, {
        preferRemote: reader,
        protectCloud: reader,
      });
      if (ok === 'defer') stillDeferred.push(item);
      else if (ok) applied++;
    }
    for (const item of stillDeferred) {
      const ok = await applyRemoteRow(item.collection, item.row, deviceId, {
        allowUnresolvedFks: true,
        preferRemote: reader,
        protectCloud: reader,
      });
      if (ok && ok !== 'defer') applied++;
    }
    if (applied > 0) {
      try { await relinkStoredProductionEntries(); } catch { /* ignore */ }
      await relinkAfterPull(applied);
    }
  } finally {
    fpCache = null;
    clearProductionProductCache();
  }
  if (notify && applied > 0) queueMicrotask(() => emitStatus({ applied }));
  return { applied };
}

/**
 * חד-פעמי בכל מכשיר: שורות יומן (היסטוריית מחיר, תנועות מלאי…) שנשמרו בזמן משיכה
 * ולא נכנסו לתור — אין להן מזהה ענן. נכנסות עכשיו לתור ונשלחות.
 */
async function ensureUnsyncedLogRowsPushed() {
  const live = await getLiveSyncSettings();
  if ((Number(live.unsyncedLogRepushVersion) || 0) >= UNSYNCED_LOG_REPUSH_VERSION) return { queued: 0, skipped: true };
  if (await restoreFrozenForThisDevice()) return { queued: 0, skipped: true };
  let queued = 0;
  for (const collection of APPEND_ONLY_COLLECTIONS) {
    const table = db[collection];
    if (!table) continue;
    const rows = await table.toArray();
    for (const row of rows) {
      const localKey = localKeyOf(collection, row);
      if (!localKey) continue;
      const meta = await getMetaByLocal(collection, localKey);
      if (!shouldRepushUnsyncedLogRow({ row, meta })) continue;
      await enqueueUpsert(collection, localKey);
      queued++;
    }
  }
  if (queued) {
    console.info(`sync: ${queued} שורות יומן שלא עלו לענן נכנסו לתור`);
    try { reportClientError(new Error(`${queued} שורות יומן שלא עלו לענן נשלחו עכשיו (תוקן אוטומטית)`), { kind: 'sync-rescue' }); } catch { /* */ }
    try { await flushSyncQueue(); } catch (err) { console.warn('unsynced log repush', err); }
  }
  await saveLiveSyncSettings({ unsyncedLogRepushVersion: UNSYNCED_LOG_REPUSH_VERSION });
  return { queued };
}

/** מעלה שוב רישום מהיום ואתמול, גם אם התור כבר סימן אותו כנשלח. */
async function ensureRecentProductionRepush() {
  const live = await getLiveSyncSettings();
  const plan = planRecentProductionRepush({ version: live.productionRepushVersion || 0 });
  if (!plan.push) return { pushed: false };
  const now = new Date();
  const floor = recentProductionDateFloor(now);
  const today = localISODate(now);
  for (const collection of ['productionEntries', 'processLogs']) {
    const table = db[collection];
    if (!table) continue;
    const rows = await table.toArray();
    for (const row of rows) {
      const localKey = row?.id ?? row?.key;
      if (localKey == null) continue;
      const meta = await getMetaByLocal(collection, localKey);
      if (!shouldRepushRecentProductionRow({
        date: row?.date,
        today,
        floor,
        hasSyncId: !!(meta?.syncId && !meta.deletedAt),
      })) continue;
      await enqueueUpsert(collection, localKey);
    }
  }
  try {
    await flushSyncQueue();
  } catch (err) {
    console.warn('recent production repush', err);
  }
  await saveLiveSyncSettings({ productionRepushVersion: PRODUCTION_REPUSH_VERSION });
  return { pushed: true };
}

/**
 * One-time / on-demand: push all local rows to cloud (seed).
 * Serialised: the manual button and the automatic seed on startup can fire at
 * the same time, and two loops racing would mint two cloud ids per local row.
 */
let seedInFlight = null;

export function seedLocalDataToSupabase(options = {}) {
  if (planReaderBlockedDanger({ reader: readerGuard.active }).blocked) {
    return Promise.resolve({ seeded: 0, skipped: true, reason: 'reader' });
  }
  if (seedInFlight) return seedInFlight;
  seedInFlight = runSeed(options).finally(() => { seedInFlight = null; });
  return seedInFlight;
}

/** Rows per POST. One request per row made a full seed take ~30 minutes. */
const SEED_CHUNK_SIZE = 200;

async function fetchCloudCollectionRows(cfg, collection) {
  const all = [];
  let after = null;
  for (let page = 0; page < 30; page++) {
    const path = buildCollectionPullPath(collection, { after, limit: PULL_PAGE_SIZE });
    const rows = await supabaseFetch(cfg, path);
    if (!Array.isArray(rows) || !rows.length) break;
    all.push(...rows);
    if (rows.length < PULL_PAGE_SIZE) break;
    const last = rows[rows.length - 1];
    after = { updatedAt: last.updated_at, id: last.id };
  }
  return all;
}

async function snapshotStableCatalogIds(cfg) {
  const [groups, categories, products, flows] = await Promise.all([
    fetchCloudCollectionRows(cfg, 'categoryGroups'),
    fetchCloudCollectionRows(cfg, 'categories'),
    fetchCloudCollectionRows(cfg, 'products'),
    fetchCloudCollectionRows(cfg, 'flows'),
  ]);
  return buildStableIdIndexFromCloud({ groups, categories, products, flows });
}

/**
 * מחזיר קטגוריות כלליות שנמחקו בענן בזמן שתת-הקטגוריות עדיין מצביעות עליהן.
 * משתמש באותו UUID — לא מייצר קבוצה חדשה.
 */
let lastGroupRepairAt = 0;
let groupRepairInFlight = null;

function isRunningAppTests() {
  try {
    return typeof location !== 'undefined' && /\/tests\//.test(location.pathname);
  } catch {
    return false;
  }
}

export async function repairMissingCategoryGroups() {
  if (isRunningAppTests()) return { restored: 0, renamed: 0, reason: 'tests' };
  if (groupRepairInFlight) return groupRepairInFlight;
  const now = Date.now();
  if (now - lastGroupRepairAt < 8000) return { restored: 0, reason: 'debounced' };
  groupRepairInFlight = runRepairMissingCategoryGroups()
    .finally(() => {
      groupRepairInFlight = null;
      lastGroupRepairAt = Date.now();
    });
  return groupRepairInFlight;
}

async function runRepairMissingCategoryGroups() {
  const cfg = await getSupabaseBackupConfig();
  if (!cfg?.supabaseUrl || !cfg?.anonKey) return { restored: 0, reason: 'no-supabase' };
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { restored: 0, reason: 'offline' };
  }
  const [cloudGroups, cloudCategories] = await Promise.all([
    fetchCloudCollectionRows(cfg, 'categoryGroups'),
    fetchCloudCollectionRows(cfg, 'categories'),
  ]);
  const plan = planMissingCategoryGroupRestore({ cloudGroups, cloudCategories });
  const renames = planKnownCategoryGroupRenames(cloudGroups);
  if (!plan.length && !renames.length) return { restored: 0, renamed: 0, reason: 'none' };

  const localCategories = await db.categories.toArray();
  const updatedCategoryIds = [];
  const touchedGroupIds = new Set();
  let restored = 0;
  let renamed = 0;
  beginRemoteApply();
  try {
    for (const item of plan) {
      const name = String(item.inferredName || '').trim() || 'קטגוריה כללית';
      let localId = null;
      const meta = await getMetaBySyncId(item.groupId);
      if (meta?.collection === 'categoryGroups') {
        const existing = await db.categoryGroups.get(Number(meta.localKey));
        if (existing) {
          localId = existing.id;
          if (shouldReplaceGroupName(existing.name, name)) {
            await db.categoryGroups.update(localId, { name });
          }
        } else {
          localId = await db.categoryGroups.add({
            name,
            sortOrder: Number(item.cloudGroup?.payload?.sortOrder) || restored + 1,
          });
          if (String(meta.localKey) !== String(localId)) {
            await db.syncMeta.delete([meta.collection, meta.localKey]);
          }
          await upsertMeta({
            collection: 'categoryGroups',
            localKey: localId,
            syncId: item.groupId,
            deletedAt: null,
          });
        }
      }
      if (localId == null) {
        localId = await db.categoryGroups.add({
          name,
          sortOrder: Number(item.cloudGroup?.payload?.sortOrder) || restored + 1,
        });
        await ensureSyncId('categoryGroups', localId, { reuseSyncId: item.groupId });
      }

      const children = localCategoriesForGroupChildren(localCategories, item.childNames);
      for (const cat of children) {
        if (String(cat.groupId || '') === String(localId)) continue;
        await db.categories.update(cat.id, { groupId: localId });
        cat.groupId = localId;
        updatedCategoryIds.push(cat.id);
      }
      touchedGroupIds.add(item.groupId);
      restored += 1;
    }
    for (const item of renames) {
      const meta = await getMetaBySyncId(item.groupId);
      if (meta?.collection !== 'categoryGroups') continue;
      const existing = await db.categoryGroups.get(Number(meta.localKey));
      if (!existing) continue;
      if (!shouldReplaceGroupName(existing.name, item.inferredName)) continue;
      await db.categoryGroups.update(existing.id, { name: item.inferredName });
      touchedGroupIds.add(item.groupId);
      renamed += 1;
    }
  } finally {
    endRemoteApply();
  }
  for (const groupId of touchedGroupIds) {
    const meta = await getMetaBySyncId(groupId);
    if (meta?.collection === 'categoryGroups') {
      await enqueueUpsert('categoryGroups', Number(meta.localKey));
    }
  }
  for (const id of updatedCategoryIds) {
    await enqueueUpsert('categories', id);
  }
  if (restored || renamed) {
    try { await flushSyncQueue(); } catch (err) {
      console.warn('category group restore flush', err);
    }
  }
  return { restored, renamed, groupIds: [...touchedGroupIds] };
}

let lastRecipeCatalogRepairAt = 0;
let recipeCatalogRepairInFlight = null;

export async function repairMissingRecipeCatalog() {
  if (isRunningAppTests()) return { restored: 0, reason: 'tests' };
  if (recipeCatalogRepairInFlight) return recipeCatalogRepairInFlight;
  const now = Date.now();
  if (now - lastRecipeCatalogRepairAt < 8000) return { restored: 0, reason: 'debounced' };
  recipeCatalogRepairInFlight = runRepairMissingRecipeCatalog()
    .finally(() => {
      recipeCatalogRepairInFlight = null;
      lastRecipeCatalogRepairAt = Date.now();
    });
  return recipeCatalogRepairInFlight;
}

async function discardPendingRecipeCatalogDeletes() {
  if (!db.syncQueue) return 0;
  const names = new Set(['recipeGroups', 'recipeCategories']);
  const queued = await db.syncQueue.where('status').anyOf('pending', 'error').toArray();
  const drop = queued.filter((item) => names.has(item.collection) && item.type === 'delete');
  if (!drop.length) return 0;
  await db.syncQueue.bulkUpdate(drop.map((item) => ({ key: item.id, changes: { status: 'done' } })));
  return drop.length;
}

/** מיישר שורה קיימת לפי הענן — רק כשאין במכשיר שינוי חדש יותר או כזה שעוד לא עלה */
async function alignCatalogRowToCloud(existing, collection, meta, payload, cloudUpdatedAt) {
  if (!cloudUpdatedAt || Date.parse(meta.updatedAt || 0) > Date.parse(cloudUpdatedAt)) return;
  if ((await pendingLocalKeys(collection)).has(String(existing.id))) return;
  const patch = {};
  if (payload.name && existing.name !== payload.name) patch.name = payload.name;
  if (payload.sortOrder && existing.sortOrder !== payload.sortOrder) patch.sortOrder = payload.sortOrder;
  if (payload.groupId) {
    const groupMeta = await getMetaBySyncId(payload.groupId);
    const groupId = groupMeta?.collection === 'recipeGroups' ? Number(groupMeta.localKey) : null;
    if (groupId && existing.groupId !== groupId) patch.groupId = groupId;
  }
  if (Object.keys(patch).length) await db[collection].update(existing.id, patch);
}

async function buildLocalCatalogInsert(collection, payload) {
  const row = { name: payload.name, sortOrder: payload.sortOrder || 1 };
  if (collection === 'recipeCategories' && payload.groupId) {
    const groupMeta = await getMetaBySyncId(payload.groupId);
    if (groupMeta?.collection === 'recipeGroups') row.groupId = Number(groupMeta.localKey);
  }
  if (collection === 'recipeGroups' && payload.linkedCategoryGroupId) {
    row.linkedCategoryGroupId = payload.linkedCategoryGroupId;
  }
  return row;
}

async function ensureLocalCatalogRow(collection, syncId, payload, cloudUpdatedAt = null) {
  const meta = await getMetaBySyncId(syncId);
  if (meta?.collection === collection) {
    const localId = Number(meta.localKey);
    const existing = Number.isFinite(localId) ? await db[collection].get(localId) : null;
    if (existing) {
      await alignCatalogRowToCloud(existing, collection, meta, payload, cloudUpdatedAt);
      if (meta.deletedAt) {
        await upsertMeta({
          collection,
          localKey: meta.localKey,
          syncId,
          updatedAt: meta.updatedAt,
          deletedAt: null,
        });
      }
      return existing.id;
    }
    if (Number.isFinite(localId) && localId > 0) {
      const row = await buildLocalCatalogInsert(collection, payload);
      row.id = localId;
      await db[collection].put(row);
      await upsertMeta({
        collection,
        localKey: String(localId),
        syncId,
        updatedAt: meta.updatedAt || syncNowISO(),
        deletedAt: null,
      });
      return localId;
    }
  }
  const row = await buildLocalCatalogInsert(collection, payload);
  const localId = await db[collection].add(row);
  await ensureSyncId(collection, localId, { reuseSyncId: syncId });
  return localId;
}

/** מזהים מקומיים שמחכות להם שמירות בתור — לא נוגעים בהם עד שיעלו */
async function pendingLocalKeys(collection) {
  const rows = await db.syncQueue.where('status').anyOf('pending', 'error').toArray();
  return new Set(rows.filter((q) => q.collection === collection).map((q) => String(q.localKey)));
}

/** שורות מקומיות שחיות בענן או מחכות להישלח — לא «ברירת מחדל מיותרת» */
async function keepCatalogIds(collection, cloudRows) {
  const keep = await pendingLocalKeys(collection);
  for (const row of cloudRows || []) {
    if (row?.deleted_at) continue;
    const meta = await getMetaBySyncId(row.id);
    if (meta?.collection === collection) keep.add(String(meta.localKey));
  }
  return keep;
}

async function runRepairMissingRecipeCatalog() {
  const cfg = await getSupabaseBackupConfig();
  if (!cfg?.supabaseUrl || !cfg?.anonKey) return { restored: 0, reason: 'no-supabase' };
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { restored: 0, reason: 'offline' };
  }
  await discardPendingRecipeCatalogDeletes();
  const [cloudGroups, cloudCategories, cloudRecipes] = await Promise.all([
    fetchCloudCollectionRows(cfg, 'recipeGroups'),
    fetchCloudCollectionRows(cfg, 'recipeCategories'),
    fetchCloudCollectionRows(cfg, 'recipes'),
  ]);
  const result = await applyRecipeCatalogRepair({ cloudGroups, cloudCategories, cloudRecipes });
  if (result.groups || result.categories || result.twins) {
    try { await flushSyncQueue(); } catch (err) {
      console.warn('recipe catalog restore flush', err);
    }
  }
  return result;
}

/** משלים במכשיר קבוצות וקטגוריות חסרות לפי הענן. לא משנה שום דבר שהמשתמש סידר. */
export async function applyRecipeCatalogRepair({ cloudGroups = [], cloudCategories = [], cloudRecipes = [] } = {}) {
  const cats = planMissingRecipeCategoryRestore({ cloudCategories, cloudRecipes });
  const groups = planMissingRecipeGroupRestore({ cloudGroups, restoredCategories: cats });
  const twins = planRecipeCategoryTwinRetarget(cloudRecipes);
  const live = planEnsureLiveRestoredRecipeCatalog({ cloudGroups, cloudCategories });
  const remaps = planRecipeLocalCategoryRemap(cloudRecipes);
  const pendingRecipes = await pendingLocalKeys('recipes');
  const keepCategoryIds = await keepCatalogIds('recipeCategories', cloudCategories);
  const keepGroupIds = await keepCatalogIds('recipeGroups', cloudGroups);

  beginRemoteApply();
  let restored = 0;
  const twinLocalIds = [];
  try {
    const localGroups = [...groups, ...live.groups];
    const seenGroups = new Set();
    for (const item of localGroups) {
      if (seenGroups.has(item.groupId)) continue;
      seenGroups.add(item.groupId);
      await ensureLocalCatalogRow('recipeGroups', item.groupId, {
        name: item.inferredName,
        sortOrder: item.sortOrder,
        linkedCategoryGroupId: item.linkedCategoryGroupId,
      }, item.cloudUpdatedAt);
      restored += 1;
    }
    const localCats = [...cats, ...live.cats];
    const seenCats = new Set();
    for (const item of localCats) {
      if (seenCats.has(item.categoryId)) continue;
      seenCats.add(item.categoryId);
      const known = RESTORED_RECIPE_CATEGORIES[item.categoryId] || {};
      await ensureLocalCatalogRow('recipeCategories', item.categoryId, {
        name: item.inferredName,
        sortOrder: item.sortOrder,
        groupId: item.groupId || known.groupId,
      }, item.cloudUpdatedAt);
      restored += 1;
    }
    for (const item of twins) {
      const meta = await getMetaBySyncId(item.recipeId);
      if (meta?.collection !== 'recipes') continue;
      const recipe = await db.recipes.get(Number(meta.localKey));
      if (!recipe) continue;
      const catMeta = await getMetaBySyncId(item.toCategoryId);
      const localCatId = catMeta?.collection === 'recipeCategories' ? Number(catMeta.localKey) : null;
      if (localCatId && recipe.categoryId !== localCatId) {
        await db.recipes.update(recipe.id, { categoryId: localCatId });
        twinLocalIds.push(recipe.id);
      }
    }
    for (const item of remaps) {
      const recipeMeta = await getMetaBySyncId(item.recipeId);
      const catMeta = await getMetaBySyncId(item.categoryId);
      if (recipeMeta?.collection !== 'recipes' || catMeta?.collection !== 'recipeCategories') continue;
      const recipe = await db.recipes.get(Number(recipeMeta.localKey));
      const want = Number(catMeta.localKey);
      if (!recipe || !want || Number(recipe.categoryId) === want) continue;
      if (pendingRecipes.has(String(recipe.id))) continue; // הועבר עכשיו במכשיר הזה ועוד לא עלה
      await db.recipes.update(recipe.id, { categoryId: want });
    }
    const liveCatIds = new Set((await db.recipeCategories.toCollection().primaryKeys()).map(Number));
    const assignments = planAssignLocalRecipesToRestoredCategories({
      localRecipes: (await db.recipes.toArray()).filter((r) => !liveCatIds.has(Number(r.categoryId))),
      cloudRecipes,
    });
    for (const item of assignments) {
      const catMeta = await getMetaBySyncId(item.categoryId);
      if (catMeta?.collection !== 'recipeCategories') continue;
      const want = Number(catMeta.localKey);
      const recipe = await db.recipes.get(item.localRecipeId);
      if (!recipe || !want || Number(recipe.categoryId) === want) continue;
      await db.recipes.update(recipe.id, { categoryId: want });
      restored += 1;
    }
    const homes = planRecipeCategoryHomeRemap({
      localGroups: db.recipeGroups ? await db.recipeGroups.toArray() : [],
      localCategories: db.recipeCategories ? await db.recipeCategories.toArray() : [],
    });
    for (const item of homes) {
      await db.recipeCategories.update(item.categoryId, { groupId: item.groupId });
      restored += 1;
    }
    const extra = planExtraLocalRecipeCatalogRows({
      keepCategoryIds,
      keepGroupIds,
      localGroups: db.recipeGroups ? await db.recipeGroups.toArray() : [],
      localCategories: db.recipeCategories ? await db.recipeCategories.toArray() : [],
      recipes: db.recipes ? await db.recipes.toArray() : [],
    });
    for (const cat of extra.extraCats) {
      const extraCatId = Number(cat.id);
      if (!Number.isFinite(extraCatId) || extraCatId <= 0) continue;
      await db.recipeCategories.delete(extraCatId);
      restored += 1;
    }
    for (const group of extra.extraGroups) {
      const extraGroupId = Number(group.id);
      if (!Number.isFinite(extraGroupId) || extraGroupId <= 0) continue;
      await db.recipeGroups.delete(extraGroupId);
      restored += 1;
    }
  } finally {
    endRemoteApply();
  }
  for (const item of groups) {
    const meta = await getMetaBySyncId(item.groupId);
    if (meta?.collection === 'recipeGroups') await enqueueUpsert('recipeGroups', Number(meta.localKey));
  }
  for (const item of cats) {
    const meta = await getMetaBySyncId(item.categoryId);
    if (meta?.collection === 'recipeCategories') await enqueueUpsert('recipeCategories', Number(meta.localKey));
  }
  for (const recipeId of twinLocalIds) {
    await enqueueUpsert('recipes', recipeId);
  }
  return {
    restored,
    categories: cats.length,
    groups: groups.length,
    twins: twins.length,
    liveGroups: live.groups.length,
    liveCats: live.cats.length,
  };
}

async function runSeed({ force = false, stableIdIndex = null } = {}) {
  const live = await getLiveSyncSettings();
  if (live.seedDone && !force) return { seeded: 0, skipped: true };
  const cfg = await getSupabaseBackupConfig();
  if (!cfg.supabaseUrl || !cfg.anonKey) throw new Error('Supabase לא מוגדר');

  const cloudFirst = isCloudFirstEnabled(live);
  if (cloudFirst) {
    const sample = await supabaseFetch(cfg, '/sync_products?select=id&limit=1');
    const cloudHasData = Array.isArray(sample) && sample.length > 0;
    if (!canUploadLocalDatabase({ cloudHasData, isCutoverDevice: live.cutoverDevice === true })) {
      return { seeded: 0, skipped: true, reason: 'cloud-first' };
    }
  }

  const deviceId = await getOrCreateDeviceId();
  const kitchenId = KITCHEN_ID || BACKUP_SCOPE_ID;
  let seeded = 0;
  const usedStableIds = new Set();
  let localMaps = { categoryNameOf: () => '', groupNameOf: () => '' };
  if (stableIdIndex) {
    const [localCategories, localGroups] = await Promise.all([
      db.categories ? db.categories.toArray() : [],
      db.categoryGroups ? db.categoryGroups.toArray() : [],
    ]);
    localMaps = buildCatalogNameMaps(localCategories, localGroups);
  }

  for (const collection of orderedCollections()) {
    const table = db[collection];
    if (!table) continue;
    const rows = await table.toArray();
    if (!rows.length) continue;

    const cloudRows = [];
    for (const row of rows) {
      const localKey = localKeyOf(collection, row);
      if (!localKey) continue;
      const localStamp = toCloudUpdatedAt(row.updatedAt || row.updated_at, null);
      const updatedAt = cloudFirst
        ? cutoverRowUpdatedAt(collection, localStamp, syncNowISO())
        : (localStamp || syncNowISO());
      let reuseSyncId = null;
      if (stableIdIndex && STABLE_CATALOG_COLLECTIONS.includes(collection)) {
        reuseSyncId = claimStableCloudId(
          usedStableIds,
          lookupStableCloudId(stableIdIndex, collection, row, localMaps),
        );
      }
      // Writes the local↔cloud mapping, so a failed chunk keeps the same id on retry.
      // לא מוחקים את המפה: מזהה חדש על שורה שכבר בענן היה משכפל אותה.
      const syncId = await ensureSyncId(collection, localKey, {
        ...(updatedAt ? { updatedAt } : {}),
        reuseSyncId,
      });
      if (!syncId) continue;
      const source = await labelSyncRow(collection, row);
      const payload = await remapFksToSyncIds(collection, source);
      if (collection === 'settings') payload.key = row.key;
      cloudRows.push({
        id: syncId,
        kitchen_id: kitchenId,
        payload,
        updated_at: updatedAt,
        deleted_at: null,
        device_id: deviceId,
      });
    }
    if (!cloudRows.length) continue;

    const tableName = tableOf(collection);
    for (let i = 0; i < cloudRows.length; i += SEED_CHUNK_SIZE) {
      const chunk = cloudRows.slice(i, i + SEED_CHUNK_SIZE);
      if (cloudFirst) {
        // מיזוג מול מה שכבר בענן: שדה ריק לא מוחק, ואירוע ישן לא דורס מנה חדשה.
        seeded += await postCloudRows(cfg, collection, chunk);
      } else {
        await supabaseFetch(cfg, `/${tableName}?on_conflict=id`, {
          method: 'POST',
          headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
          body: chunk,
        });
        seeded += chunk.length;
      }
    }
  }

  await saveLiveSyncSettings({
    lastPushAt: new Date().toISOString(),
    lastError: null,
    lastErrorKind: null,
  });
  return { seeded };
}

const CUTOVER_COUNT_TABLES = ['products', 'rawMaterials', 'recipes', 'productionRuns'];

/**
 * העלאה חד-פעמית. רצה רק מכפתור, עם confirm.
 * בלי confirm לא משנה הגדרות ולא שולחת כלום.
 * לא מוחקת את מפת המזהים — מזהה חדש היה משכפל שורות שכבר בענן.
 * הדגל המקומי נשאר על המכשיר הזה. הסימן cloudCutover כן עולה לענן,
 * כדי שמכשיר אחר יעבור למשיכה בלבד.
 */
export async function pushCutoverSnapshot({ confirm = false } = {}) {
  if (planReaderBlockedDanger({ reader: readerGuard.active }).blocked) {
    return { pushed: false, seeded: 0, blockers: ['המחשב הזה רק מקבל נתונים מהענן'] };
  }
  const counts = {};
  for (const name of CUTOVER_COUNT_TABLES) {
    const table = db[name];
    counts[name] = table && typeof table.count === 'function' ? await table.count() : 0;
  }
  const online = typeof navigator === 'undefined' || navigator.onLine !== false;
  const plan = planCutoverSnapshot({
    confirm: confirm === true,
    online,
    hasLocalData: localDatabaseHasRecords(counts),
  });
  if (!plan.push) {
    return { pushed: false, seeded: 0, blockers: plan.blockers };
  }
  await saveLiveSyncSettings({ cloudFirst: true, cutoverDevice: true });
  const result = await seedLocalDataToSupabase({ force: true });
  if (result?.skipped) {
    return {
      pushed: false,
      seeded: 0,
      blockers: [result.reason === 'cloud-first' ? 'המכשיר הזה לא הוגדר כמכשיר הגיבוי' : 'ההעלאה דולגה'],
    };
  }
  await saveLiveSyncSettings({ seedDone: true });
  let markerSynced = false;
  try {
    const deviceId = await getOrCreateDeviceId();
    await setSetting(CLOUD_CUTOVER_KEY, { at: new Date().toISOString(), deviceId });
    await enqueueUpsert('settings', CLOUD_CUTOVER_KEY);
    await flushSyncQueue();
    markerSynced = true;
  } catch (err) {
    console.warn('cutover marker', err);
  }
  return { pushed: true, seeded: result?.seeded || 0, blockers: [], markerSynced };
}

/**
 * מעלה רק תיעוד ייצור ממכשיר הגיבוי.
 * הפעם השורה מהאייפון מחליפה את מה שבענן, גם אם לענן יש חותמת חדשה יותר.
 * לא מוחק את מפת המזהים ולא רץ על מחשב אחר.
 */
export async function pushProductionHistoryFromCutover({ confirm = false } = {}) {
  if (planReaderBlockedDanger({ reader: readerGuard.active }).blocked) {
    return { pushed: false, seeded: 0, entries: 0, blockers: ['המחשב הזה רק מקבל נתונים מהענן'] };
  }
  const live = await getLiveSyncSettings();
  const online = typeof navigator === 'undefined' || navigator.onLine !== false;
  const plan = planProductionHistoryUpload({
    confirm: confirm === true,
    cutoverDevice: live.cutoverDevice === true,
    online,
  });
  if (!plan.ready) return { pushed: false, seeded: 0, entries: 0, blockers: plan.blockers };
  if (!isCloudFirstEnabled(live)) await saveLiveSyncSettings({ cloudFirst: true });
  const result = await seedNamedCollections(PRODUCTION_HISTORY_COLLECTIONS, { stampNow: true, replace: true });
  const entries = result.counts?.productionEntries || 0;
  try {
    await setSetting(PRODUCTION_HISTORY_REV_KEY, { at: new Date().toISOString(), entries });
    await enqueueUpsert('settings', PRODUCTION_HISTORY_REV_KEY);
    await flushSyncQueue();
  } catch (err) {
    console.warn('production history marker', err);
  }
  return { pushed: true, seeded: result.seeded || 0, entries, blockers: [] };
}

/** מכשיר הגיבוי מעלה שוב מנות אחרונות עם שם מוצר, כדי שהמחשב יוכל לקשר אותן. */
async function ensureProductionLabelPush() {
  const live = await getLiveSyncSettings();
  const plan = planProductionLabelPush({
    cutoverDevice: live.cutoverDevice === true,
    labelVersion: live.productionLabelVersion || 0,
  });
  if (!plan.push) return { pushed: false };
  const sinceDate = new Date(Date.now() - 21 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const result = await seedNamedCollections(['productionEntries'], {
    stampNow: true,
    replace: true,
    sinceDate,
  });
  const entries = result.counts?.productionEntries || 0;
  try {
    await setSetting(PRODUCTION_HISTORY_REV_KEY, { at: syncNowISO(), entries });
    await enqueueUpsert('settings', PRODUCTION_HISTORY_REV_KEY);
    await flushSyncQueue();
  } catch (err) {
    console.warn('production label marker', err);
  }
  await saveLiveSyncSettings({ productionLabelVersion: PRODUCTION_LABEL_VERSION });
  return { pushed: true, entries };
}

async function productionEntryLabels(row) {
  const product = row?.productId != null ? await db.products.get(Number(row.productId)) : null;
  if (!product) return row;
  const category = product.categoryId != null ? await db.categories.get(Number(product.categoryId)) : null;
  return {
    ...row,
    productName: row.productName || product.name || '',
    categoryName: row.categoryName || category?.name || '',
  };
}

async function labelSyncRow(collection, row) {
  if (!row) return row;
  if (collection !== 'productionEntries' && collection !== 'productionRuns') return row;
  return productionEntryLabels(row);
}

async function seedNamedCollections(names, { stampNow = false, replace = false, sinceDate = null } = {}) {
  const live = await getLiveSyncSettings();
  const cloudFirst = isCloudFirstEnabled(live);
  const cfg = await getSupabaseBackupConfig();
  if (!cfg.supabaseUrl || !cfg.anonKey) throw new Error('Supabase לא מוגדר');
  const wanted = new Set(names);
  const deviceId = await getOrCreateDeviceId();
  const kitchenId = KITCHEN_ID || BACKUP_SCOPE_ID;
  let seeded = 0;
  const counts = {};

  for (const collection of orderedCollections()) {
    if (!wanted.has(collection)) continue;
    const table = db[collection];
    if (!table) continue;
    const rows = await table.toArray();
    if (!rows.length) continue;
    const cloudRows = [];
    for (const row of rows) {
      if (sinceDate && row.date && String(row.date) < sinceDate) continue;
      const localKey = localKeyOf(collection, row);
      if (!localKey) continue;
      const localStamp = toCloudUpdatedAt(row.updatedAt || row.updated_at, null);
      const updatedAt = stampNow
        ? syncNowISO()
        : (cloudFirst
          ? cutoverRowUpdatedAt(collection, localStamp, syncNowISO())
          : (localStamp || syncNowISO()));
      const syncId = await ensureSyncId(collection, localKey, updatedAt ? { updatedAt } : {});
      if (!syncId) continue;
      const source = await labelSyncRow(collection, row);
      const payload = await remapFksToSyncIds(collection, source);
      cloudRows.push({
        id: syncId,
        kitchen_id: kitchenId,
        payload,
        updated_at: updatedAt,
        deleted_at: null,
        device_id: deviceId,
      });
    }
    if (!cloudRows.length) continue;
    const tableName = tableOf(collection);
    for (let i = 0; i < cloudRows.length; i += SEED_CHUNK_SIZE) {
      const chunk = cloudRows.slice(i, i + SEED_CHUNK_SIZE);
      const sent = (replace || cloudFirst)
        ? await postCloudRows(cfg, collection, chunk, { replace })
        : null;
      if (sent == null) {
        await supabaseFetch(cfg, `/${tableName}?on_conflict=id`, {
          method: 'POST',
          headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
          body: chunk,
        });
      }
      const n = sent == null ? chunk.length : sent;
      seeded += n;
      counts[collection] = (counts[collection] || 0) + n;
    }
  }
  await saveLiveSyncSettings({
    lastPushAt: new Date().toISOString(),
    lastError: null,
    lastErrorKind: null,
  });
  return { seeded, counts };
}

async function readCloudCutoverMarker() {
  const local = await getSetting(CLOUD_CUTOVER_KEY);
  if (cloudCutoverMarkerPresent(local)) return local;
  const cfg = await getSupabaseBackupConfig();
  if (!cfg?.supabaseUrl || !cfg?.anonKey) return null;
  const rows = await supabaseFetch(
    cfg,
    `/sync_app_settings?select=payload,deleted_at&payload->>key=eq.${encodeURIComponent(CLOUD_CUTOVER_KEY)}&limit=5`,
  );
  if (!Array.isArray(rows)) return null;
  const hit = rows.find((row) => !row.deleted_at && cloudCutoverMarkerPresent(row?.payload?.value));
  return hit ? hit.payload.value : null;
}

/** לפני כל דחיפה: אם המעבר כבר בוצע במכשיר אחר, המכשיר הזה רק מושך. */
async function adoptCloudFirstFromMarker() {
  const live = await getLiveSyncSettings();
  const planPreview = planAdoptCloudFirst({
    cutoverDevice: isCutoverDevice(live),
    cloudFirst: isCloudFirstEnabled(live),
    markerPresent: false,
  });
  if (planPreview.reason === 'cutover-device' || planPreview.reason === 'already-on') return;
  let marker = null;
  try {
    marker = await readCloudCutoverMarker();
  } catch (err) {
    console.warn('cloud cutover marker', err);
    return;
  }
  const plan = planAdoptCloudFirst({
    cutoverDevice: isCutoverDevice(live),
    cloudFirst: isCloudFirstEnabled(live),
    markerPresent: cloudCutoverMarkerPresent(marker),
  });
  if (!plan.adopt) return;
  await saveLiveSyncSettings({ cloudFirst: true, cutoverDevice: false });
}

async function readCloudRestoreMarker() {
  const local = await getSetting(CLOUD_RESTORE_KEY);
  if (cloudRestoreMarkerPresent(local)) return local;
  const cfg = await getSupabaseBackupConfig();
  if (!cfg?.supabaseUrl || !cfg?.anonKey) return null;
  const rows = await supabaseFetch(
    cfg,
    `/sync_app_settings?select=payload,deleted_at&payload->>key=eq.${encodeURIComponent(CLOUD_RESTORE_KEY)}&limit=5`,
  );
  if (!Array.isArray(rows)) return null;
  const hit = rows.find((row) => !row.deleted_at && cloudRestoreMarkerPresent(row?.payload?.value));
  return hit ? hit.payload.value : null;
}

async function cacheLocalRestoreLock(value) {
  beginRemoteApply();
  try {
    await setSetting(RESTORE_LOCK_KEY, value);
  } catch (err) {
    console.warn('cache restore lock', err);
  } finally {
    endRemoteApply();
  }
}

export async function peekRestoreLock({ maxAgeMs = 3000 } = {}) {
  const now = Date.now();
  if (restoreLockCache.at && now - restoreLockCache.at < maxAgeMs) {
    return restoreLockCache.value;
  }
  let value = null;
  let fromCloud = false;
  try {
    const cfg = await getSupabaseBackupConfig();
    if (cfg?.supabaseUrl && cfg?.anonKey) {
      const rows = await supabaseFetch(
        cfg,
        `/sync_app_settings?select=payload,updated_at,device_id,deleted_at&payload->>key=eq.${encodeURIComponent(RESTORE_LOCK_KEY)}&limit=5`,
      );
      const hit = Array.isArray(rows)
        ? rows.find((row) => !row.deleted_at && row?.payload?.value)
        : null;
      value = hit?.payload?.value || null;
      fromCloud = true;
    }
  } catch (err) {
    console.warn('peek restore lock', err);
  }
  if (!fromCloud) {
    value = await getSetting(RESTORE_LOCK_KEY);
  }
  restoreLockCache = { at: now, value };
  await cacheLocalRestoreLock(value);
  return value;
}

export async function pushSettingToCloud(key, value) {
  await setSetting(key, value);
  const cfg = await getSupabaseBackupConfig();
  if (!cfg?.supabaseUrl || !cfg?.anonKey) return { pushed: false, reason: 'no-supabase' };
  const deviceId = await getOrCreateDeviceId();
  const cloudRow = await buildUpsertCloudRow('settings', key, deviceId);
  if (!cloudRow) return { pushed: false, reason: 'no-row' };
  await supabaseFetch(cfg, `/${tableOf('settings')}?on_conflict=id`, {
    method: 'POST',
    headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: [cloudRow],
  });
  return { pushed: true };
}

async function readOtherDeviceHeartbeats(cfg, deviceId) {
  const rows = await supabaseFetch(
    cfg,
    `/sync_app_settings?select=payload,updated_at,device_id,deleted_at&payload->>key=like.${encodeURIComponent('deviceHeartbeat:*')}&deleted_at=is.null&limit=20`,
  );
  if (!Array.isArray(rows)) return [];
  return rows
    .filter((row) => row?.payload?.value)
    .map((row) => ({
      deviceId: row.payload.value.deviceId || row.device_id,
      at: row.payload.value.at || row.updated_at,
      updatedAt: row.updated_at,
    }))
    .filter((row) => row.deviceId && String(row.deviceId) !== String(deviceId));
}

async function otherDeviceWroteCatalogAfter(cfg, deviceId, lockAt) {
  const since = encodeURIComponent(lockAt);
  const me = encodeURIComponent(deviceId);
  for (const table of ['sync_flows', 'sync_products']) {
    const rows = await supabaseFetch(
      cfg,
      `/${table}?device_id=neq.${me}&updated_at=gte.${since}&select=id&limit=1`,
    );
    if (Array.isArray(rows) && rows.length) return true;
  }
  return false;
}

export async function acquireRestoreLock({
  onProgress,
  now = Date.now(),
  waitMs = RESTORE_LOCK_GRACE_MS,
  wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
} = {}) {
  const cfg = await getSupabaseBackupConfig();
  if (!cfg?.supabaseUrl || !cfg?.anonKey) {
    return { ok: true, skipped: true, reason: 'no-supabase' };
  }
  const online = typeof navigator === 'undefined' || navigator.onLine !== false;
  if (!online) {
    return { ok: false, reason: 'offline', message: 'אין חיבור. אי אפשר לנעול שחזור.' };
  }
  const deviceId = await getOrCreateDeviceId();
  const existing = await peekRestoreLock({ maxAgeMs: 0 });
  let heartbeats = [];
  try {
    heartbeats = await readOtherDeviceHeartbeats(cfg, deviceId);
  } catch (err) {
    console.warn('restore lock heartbeats', err);
    return { ok: false, reason: 'check-failed', message: 'לא הצלחתי לבדוק אם האייפון פתוח. נסו שוב.' };
  }
  const otherAt = latestOtherDeviceAt(heartbeats, deviceId);
  const plan = planRestoreLockAcquire({
    existingLock: existing,
    deviceId,
    otherDeviceSeenAt: otherAt ? new Date(otherAt).toISOString() : '',
    now,
  });
  if (!plan.ok) return plan;
  onProgress?.('נועל שחזור — מכשירים אחרים עוצרים...');
  const pushed = await pushSettingToCloud(RESTORE_LOCK_KEY, plan.lock);
  if (!pushed.pushed) {
    return { ok: false, reason: 'lock-write-failed', message: 'הנעילה לא נשמרה בענן. השחזור בוטל.' };
  }
  restoreLockCache = { at: Date.now(), value: plan.lock };
  if (waitMs > 0) {
    onProgress?.('בודק שהאייפון באמת סגור...');
    await wait(waitMs);
  }
  try {
    const afterBeats = await readOtherDeviceHeartbeats(cfg, deviceId);
    const stillWritingRows = await otherDeviceWroteCatalogAfter(cfg, deviceId, plan.lock.at);
    const stillWriting = otherDeviceWroteAfterLock({
      heartbeats: afterBeats,
      writeHits: stillWritingRows ? [{}] : [],
      lockAt: plan.lock.at,
      deviceId,
    });
    if (stillWriting) {
      await releaseRestoreLock().catch(() => {});
      return {
        ok: false,
        reason: 'still-writing',
        message: 'האייפון עדיין דוחף נתונים. סגרו אותו לגמרי (החלקה למעלה) ונסו שוב.',
      };
    }
  } catch (err) {
    console.warn('restore lock grace check', err);
    await releaseRestoreLock().catch(() => {});
    return { ok: false, reason: 'check-failed', message: 'לא הצלחתי לוודא שהאייפון סגור. נסו שוב.' };
  }
  return { ok: true, lock: plan.lock };
}

export async function releaseRestoreLock() {
  const deviceId = await getOrCreateDeviceId();
  const existing = await peekRestoreLock({ maxAgeMs: 0 });
  const plan = planRestoreLockRelease(existing, deviceId);
  if (!plan.ok) return plan;
  restoreLockCache = { at: Date.now(), value: plan.lock };
  try {
    await pushSettingToCloud(RESTORE_LOCK_KEY, plan.lock);
  } catch (err) {
    console.warn('release restore lock', err);
    return { ok: false, reason: 'release-failed' };
  }
  return { ok: true, lock: plan.lock };
}

async function maybeWriteHeartbeat() {
  const now = Date.now();
  if (now - lastHeartbeatAt < HEARTBEAT_INTERVAL_MS) return;
  lastHeartbeatAt = now;
  try {
    const deviceId = await getOrCreateDeviceId();
    await setSetting(deviceHeartbeatKey(deviceId), {
      at: new Date(now).toISOString(),
      deviceId,
    });
  } catch (err) {
    console.warn('device heartbeat', err);
  }
}

async function restoreFrozenForThisDevice() {
  const deviceId = await getOrCreateDeviceId();
  const lock = await peekRestoreLock();
  return planLiveSyncDuringRestoreLock({ lock, deviceId }).frozen === true;
}

export async function flushIfNotRestoreFrozen() {
  if (await restoreFrozenForThisDevice()) return { flushed: 0, frozen: true };
  return flushSyncQueue();
}

export async function releaseStaleHoldPulls() {
  const live = await getLiveSyncSettings();
  const deviceId = await getOrCreateDeviceId();
  let lock = null;
  try { lock = await peekRestoreLock(); } catch { /* ignore */ }
  const lockPlan = planLiveSyncDuringRestoreLock({ lock, deviceId });
  const plan = planReleaseStaleHoldPulls({
    holdPulls: live.holdPulls === true,
    isLockHolder: lockPlan.holder === true,
  });
  if (!plan.release) return { released: false, reason: plan.reason };
  await saveLiveSyncSettings({ holdPulls: false });
  return { released: true, reason: plan.reason };
}

/**
 * «סנכרן עכשיו» / משיכה למטה: דחיפת תור ואז משיכה מלאה.
 * לא מעלה את כל הדאטה המקומית.
 */
export async function runManualLiveSync() {
  if (readerGuard.active) return runReaderManualSync();
  await releaseStaleHoldPulls();
  const cfg = await getSupabaseBackupConfig();
  const live = await getLiveSyncSettings();
  const plan = planPullToRefresh({
    online: typeof navigator === 'undefined' || navigator.onLine !== false,
    restoreFrozen: await restoreFrozenForThisDevice(),
    holdPulls: live.holdPulls === true,
    supabaseConfigured: !!(cfg.supabaseUrl && cfg.anonKey),
  });
  if (!plan.run) {
    const err = new Error(plan.message || 'הסנכרון לא רץ');
    err.code = plan.reason;
    throw err;
  }
  const syncPlan = planManualLiveSync(live);
  if (syncPlan.reader) await ensureCloudJoinPull();
  const pushed = plan.flushFirst && syncPlan.flushFirst
    ? await flushSyncQueue()
    : { flushed: 0 };
  const pulled = plan.pullFull && syncPlan.pullFull
    ? await pullAllCollections({ full: true })
    : { applied: 0 };
  if (syncPlan.pullHistory) await ensureProductionHistoryPull();
  await flushSyncQueue();
  return {
    pushed: pushed.flushed || 0,
    pulled: pulled.applied || 0,
    reseed: false,
  };
}

async function stampRestoreJoin(live, marker) {
  await saveLiveSyncSettings({
    restorePullVersion: CLOUD_RESTORE_PULL_VERSION,
    appliedRestoreAt: marker?.at || live.appliedRestoreAt || new Date().toISOString(),
  });
}

/**
 * אחרי שחזור בענן: מכשיר אחר מושך את השחזור ומנקה את העותק הישן, בלי לדחוף קודם.
 */
export async function ensureRestoreJoinPull() {
  const live = await getLiveSyncSettings();
  if (live.holdPulls === true) return { joined: false, reason: 'hold' };
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { joined: false, reason: 'offline' };
  }
  let marker = null;
  try {
    marker = await readCloudRestoreMarker();
  } catch (err) {
    console.warn('cloud restore marker', err);
  }
  const deviceId = await getOrCreateDeviceId();
  const plan = planRestoreJoin({
    restorePullVersion: live.restorePullVersion || 0,
    neededVersion: CLOUD_RESTORE_PULL_VERSION,
    restoreMarkerAt: marker?.at || '',
    appliedRestoreAt: live.appliedRestoreAt || '',
    localDeviceId: deviceId,
    restoreDeviceId: marker?.deviceId || '',
  });
  if (!plan.join) {
    if (plan.stamp) await stampRestoreJoin(live, marker);
    return { joined: false, reason: plan.reason };
  }
  if (plan.dropQueue && db.syncQueue) {
    await db.syncQueue.clear();
    await saveLiveSyncSettings({ pendingCount: 0 });
  }
  collectAliveByCollection = new Map(
    orderedCollections().filter((name) => name !== 'settings').map((name) => [name, new Set()]),
  );
  try {
    await pullAllCollections({ full: true, preferRemote: true });
    await purgeLocalRowsNotInCloud(collectAliveByCollection, { skipCollections: ['settings'] });
  } finally {
    collectAliveByCollection = null;
  }
  await stampRestoreJoin(live, marker);
  await saveLiveSyncSettings({ seedDone: true, lastPullAt: new Date().toISOString() });
  return { joined: true, reason: plan.reason };
}

/** מחשב או טלפון אחר: מושך את כל הענן פעם אחת, בלי לשלוח את מה שכבר היה עליו. */
export async function ensureCloudJoinPull() {
  const live = await getLiveSyncSettings();
  const plan = planCloudJoin({
    cloudFirst: isCloudFirstEnabled(live),
    cutoverDevice: isCutoverDevice(live),
    joinPullDone: live.cloudJoinPullDone === true,
  });
  if (!plan.pullFull) return { joined: false };
  if (plan.dropQueue) {
    await db.syncQueue.clear();
    await saveLiveSyncSettings({ pendingCount: 0 });
  }
  await pullAllCollections({ full: true, preferRemote: true });
  await saveLiveSyncSettings({ cloudJoinPullDone: true, seedDone: true });
  return { joined: true };
}

async function readProductionHistoryMarker() {
  const local = await getSetting(PRODUCTION_HISTORY_REV_KEY);
  if (productionHistoryMarkerAt(local)) return local;
  const cfg = await getSupabaseBackupConfig();
  if (!cfg?.supabaseUrl || !cfg?.anonKey) return null;
  const rows = await supabaseFetch(
    cfg,
    `/sync_app_settings?select=payload,deleted_at&payload->>key=eq.${encodeURIComponent(PRODUCTION_HISTORY_REV_KEY)}&limit=5`,
  );
  if (!Array.isArray(rows)) return null;
  const hit = rows.find((row) => !row.deleted_at && productionHistoryMarkerAt(row?.payload?.value));
  if (!hit) return null;
  beginRemoteApply();
  try {
    await setSetting(PRODUCTION_HISTORY_REV_KEY, hit.payload.value);
  } finally {
    endRemoteApply();
  }
  return hit.payload.value;
}

/** מחשב שסומן בטעות כמכשיר הגיבוי עובר למשיכה, בלי לגעת באייפון עצמו. */
async function demoteForeignCutoverDevice() {
  const live = await getLiveSyncSettings();
  if (live.cutoverDevice !== true) return;
  let marker = null;
  try {
    marker = await readCloudCutoverMarker();
  } catch (err) {
    console.warn('cloud cutover marker', err);
    return;
  }
  const plan = planDemoteForeignCutover({
    cutoverDevice: true,
    localDeviceId: await getOrCreateDeviceId(),
    markerDeviceId: marker?.deviceId || '',
  });
  if (!plan.demote) return;
  await saveLiveSyncSettings({ cloudFirst: true, cutoverDevice: false });
}

/** שומר מזהה מוצר מקומי על שורות שכבר ירדו עם שם, בלי להעלות אותן בחזרה. */
async function relinkStoredProductionEntries() {
  const products = await productionProductsForRelink();
  const entries = await db.productionEntries.toArray();
  const linked = entriesWithLocalProducts(entries, products);
  let changed = 0;
  beginRemoteApply();
  try {
    for (let i = 0; i < entries.length; i++) {
      const before = entries[i];
      const after = linked[i];
      if (!before || !after || String(before.productId) === String(after.productId)) continue;
      await db.productionEntries.update(before.id, { productId: after.productId });
      changed++;
    }
  } finally {
    endRemoteApply();
    clearProductionProductCache();
  }
  return changed;
}

let historyPullInFlight = null;

/**
 * אחרי שהאייפון החליף את תיעוד הייצור, המחשב מושך את שורות הייצור
 * ומוחק שורות מקומיות שלא קיימות בענן — כדי שלא ייספרו פעמיים.
 * משיכה שכבר סומנה כגמורה בגרסה ישנה רצה שוב פעם אחת.
 */
export function ensureProductionHistoryPull() {
  if (historyPullInFlight) return historyPullInFlight;
  historyPullInFlight = runEnsureProductionHistoryPull().finally(() => {
    historyPullInFlight = null;
  });
  return historyPullInFlight;
}

async function runEnsureProductionHistoryPull() {
  try {
    await adoptCloudFirstFromMarker();
  } catch (err) {
    console.warn('adopt cloud first', err);
  }
  try {
    await demoteForeignCutoverDevice();
  } catch (err) {
    console.warn('demote cutover', err);
  }
  const live = await getLiveSyncSettings();
  let marker = null;
  try {
    marker = await readProductionHistoryMarker();
  } catch (err) {
    console.warn('production history marker', err);
    return { pulled: false };
  }
  const markerAt = productionHistoryMarkerAt(marker);
  const plan = planProductionHistoryPull({
    cloudFirst: isCloudFirstEnabled(live),
    cutoverDevice: isCutoverDevice(live),
    markerAt,
    pulledAt: live.productionHistoryPulledAt || '',
    entries: marker?.entries,
    pullVersion: live.productionPullVersion || 0,
    neededVersion: PRODUCTION_PULL_VERSION,
  });
  if (!plan.pullFull) return { pulled: false };
  collectProductionEntryIds = new Set();
  try {
    // רק קטגוריות, מוצרים ושורות ייצור. משיכה של כל הטבלאות נעצרת
    // אם טבלה אחרת נכשלת, ושורות הייצור (בסוף הרשימה) לא מגיעות למחשב.
    const pullResult = await pullProductionEntriesForMonth({ preferRemote: true, protectCloud: true });
    const seen = collectProductionEntryIds ? collectProductionEntryIds.size : 0;
    // משיכה ריקה לא נספרת כהצלחה — אחרת המחשב לא מנסה שוב.
    if (seen === 0) return { pulled: false, empty: true };
    await purgeProductionEntriesNotInCloud(collectProductionEntryIds);
    await relinkStoredProductionEntries();
    await saveLiveSyncSettings({
      productionHistoryPulledAt: markerAt || 'local-repair',
      productionPullVersion: PRODUCTION_PULL_VERSION,
    });
    const applied = pullResult?.applied || seen;
    queueMicrotask(() => emitStatus({ applied }));
    return { pulled: true, pullResult };
  } finally {
    collectProductionEntryIds = null;
  }
}

async function pullProductionEntriesForMonth({ preferRemote = true, protectCloud = true } = {}) {
  const deferred = [];
  const opts = { since: null, deferred, skipUnchanged: false, preferRemote, protectCloud };
  let applied = 0;
  fpCache = new Map();
  clearProductionProductCache();
  try {
    for (const collection of ['categories', 'products', ...PRODUCTION_HISTORY_COLLECTIONS]) {
      try {
        applied += await pullCollection(collection, opts);
      } catch (err) {
        console.warn('live sync pull', collection, err);
      }
    }
    const deviceId = await getOrCreateDeviceId();
    const stillDeferred = [];
    for (const item of deferred) {
      const ok = await applyRemoteRow(item.collection, item.row, deviceId, { preferRemote, protectCloud });
      if (ok === 'defer') stillDeferred.push(item);
      else if (ok) applied++;
    }
    for (const item of stillDeferred) {
      const ok = await applyRemoteRow(item.collection, item.row, deviceId, {
        allowUnresolvedFks: true, preferRemote, protectCloud,
      });
      if (ok && ok !== 'defer') applied++;
    }
  } finally {
    fpCache = null;
    clearProductionProductCache();
  }
  return { applied };
}

async function purgeProductionEntriesNotInCloud(seen) {
  if (!seen || seen.size === 0) return 0;
  const entries = await db.productionEntries.toArray();
  const drop = [];
  for (const entry of entries) {
    const meta = await getMetaByLocal('productionEntries', entry.id);
    if (meta?.syncId && seen.has(meta.syncId)) continue;
    drop.push(entry);
  }
  if (!drop.length) return 0;
  beginRemoteApply();
  try {
    for (const entry of drop) {
      await db.productionEntries.delete(entry.id);
      await db.syncMeta.where('[collection+localKey]').equals(['productionEntries', String(entry.id)]).delete();
    }
  } finally {
    endRemoteApply();
  }
  return drop.length;
}

/** Don't push local flow-template mutations that would re-duplicate restored cloud rows. */
async function discardPendingOpsForCollections(collections) {
  const names = new Set(collections || []);
  if (!names.size || !db.syncQueue) return 0;
  const queued = await db.syncQueue.where('status').anyOf('pending', 'error').toArray();
  const drop = queued.filter((item) => names.has(item.collection));
  if (!drop.length) return 0;
  await db.syncQueue.bulkUpdate(drop.map((item) => ({ key: item.id, changes: { status: 'done' } })));
  return drop.length;
}

async function purgeLocalRowsNotInCloud(seenByCollection, { skipCollections = [] } = {}) {
  if (!seenByCollection) return 0;
  const skip = new Set(skipCollections);
  let removed = 0;
  for (const [collection, seen] of seenByCollection) {
    if (!collection || !db[collection] || !seen) continue;
    if (skip.has(collection)) continue;
    const rows = await db[collection].toArray();
    const drop = [];
    for (const row of rows) {
      const localKey = localKeyOf(collection, row);
      const meta = await getMetaByLocal(collection, localKey);
      if (meta?.syncId && seen.has(meta.syncId)) continue;
      drop.push({ row, localKey });
    }
    if (!drop.length) continue;
    beginRemoteApply();
    try {
      for (const { row, localKey } of drop) {
        await db[collection].delete(row.id);
        await db.syncMeta.where('[collection+localKey]').equals([collection, String(localKey)]).delete();
        removed++;
      }
    } finally {
      endRemoteApply();
    }
  }
  return removed;
}

/**
 * Drop every local↔cloud id mapping and pending op, so the next seed uploads
 * the local database as brand new rows. Required after restoring a JSON backup
 * or wiping the cloud tables: the old mappings point at rows that no longer
 * exist, and pushing to them would resurrect stale records.
 */
export async function resetLocalSyncState() {
  await db.syncQueue.clear();
  await db.syncMeta.clear();
  // Mark the repair passes as already done: a restored backup is known-good, and
  // re-running dedupe over it is what corrupted the data in the first place.
  // seedDone stays true on purpose. A reset means "re-link this device to the
  // cloud", never "upload what is here": with the id map cleared, every local row
  // looks unlinked, and rows the fingerprint cannot identify (anything keyed by a
  // pair of ids rather than a name) would be pushed as new and duplicate the cloud.
  // lastPullAt is cleared instead, so the next tick re-pulls everything and rebuilds
  // the map from the cloud side.
  await saveLiveSyncSettings({
    seedDone: true,
    dedupeDone: true,
    dedupeVersion: DEDUPE_VERSION,
    repairVersion: REPAIR_VERSION,
    lastPullAt: null,
    lastPushAt: null,
    lastError: null,
    pendingCount: 0,
  });
  return { cleared: true };
}

/**
 * Mutations observed by the middleware wait here until the surrounding Dexie
 * transaction commits. Writing to syncQueue/syncMeta from inside the mutate
 * hook would touch tables outside the transaction scope and break callers that
 * open an explicit multi-table transaction (e.g. starting a production run).
 */
const pendingOps = [];
const txPendingOps = new WeakMap();
let pendingOpsTimer = null;

function flushPendingOpsSoon() {
  if (pendingOpsTimer) return;
  pendingOpsTimer = setTimeout(async () => {
    pendingOpsTimer = null;
    const ops = pendingOps.splice(0, pendingOps.length);
    for (const op of ops) {
      try {
        await enqueueOp(op.type, op.collection, op.localKey);
      } catch (err) {
        reportSyncError('live sync enqueue', err);
      }
    }
  }, 0);
}

function queueSyncOp(op) {
  if (isCurrentUserReadOnly()) return;
  const tx = (typeof Dexie !== 'undefined' && Dexie.currentTransaction) || null;
  if (!tx || typeof tx.on !== 'function') {
    pendingOps.push(op);
    flushPendingOpsSoon();
    return;
  }
  let buffered = txPendingOps.get(tx);
  if (!buffered) {
    buffered = [];
    txPendingOps.set(tx, buffered);
    tx.on('complete', () => {
      txPendingOps.delete(tx);
      pendingOps.push(...buffered);
      flushPendingOpsSoon();
    });
    // On abort the writes never happened, so the buffered ops are dropped.
    tx.on('abort', () => txPendingOps.delete(tx));
  }
  buffered.push(op);
}

/**
 * שמירות בטבלאות הייצור שקרו בזמן משיכה מהענן (applyingRemote דלוק).
 * נבדקות אחרי שהמשיכה נגמרת — ראו js/sync/remote-race.js.
 */
const RACE_RESCUE_COLLECTIONS = new Set(PRODUCTION_HISTORY_COLLECTIONS);
const deferredDuringRemote = [];
let deferredRescueTimer = null;
let deferredRescueRunning = false;

function deferWhileApplyingRemote(tableName, req, res) {
  if (!shouldDeferRemoteRaceOp({
    collection: tableName,
    type: req?.type,
    productionCollections: [...RACE_RESCUE_COLLECTIONS],
    paused: pausedForRestore,
  })) return;
  let keys = [];
  if (req.type === 'add') keys = (res.results || []).map((k) => localKeyOf(tableName, { id: k, key: k }));
  else if (req.type === 'put') keys = (req.values || []).map((v) => localKeyOf(tableName, v));
  else if (req.type === 'update') keys = (req.keys || []).map((k) => localKeyOf(tableName, k));
  else return; // מחיקות — כמו קודם (משיכה מוחקת שורות שנמחקו בענן)
  const ops = keys.map((localKey) => ({ collection: tableName, localKey }));
  const push = () => { deferredDuringRemote.push(...ops); scheduleDeferredRescue(); };
  // בתוך טרנזקציה — בודקים רק אחרי שהיא נשמרה (אחרת השורה עוד לא קיימת לקריאה)
  const tx = (typeof Dexie !== 'undefined' && Dexie.currentTransaction) || null;
  if (tx && typeof tx.on === 'function') tx.on('complete', push);
  else push();
}

/** יציאה מהאפליקציה: קודם מכניסים לתור שמירות שנדחו בזמן משיכה, ואז שולחים. */
async function flushOnHide() {
  if (deferredDuringRemote.length && !(applyingRemoteDepth > 0)) {
    try { await rescueDeferredOps(); } catch (err) { reportSyncError('sync race rescue', err); }
  }
  await flushIfNotRestoreFrozen();
}

function scheduleDeferredRescue(delay = 250) {
  if (deferredRescueTimer) return;
  deferredRescueTimer = setTimeout(() => {
    deferredRescueTimer = null;
    rescueDeferredOps().catch((err) => reportSyncError('sync race rescue', err));
  }, delay);
}

async function rescueDeferredOps() {
  if (deferredRescueRunning) return;
  if ((applyingRemoteDepth > 0)) { scheduleDeferredRescue(500); return; }
  deferredRescueRunning = true;
  try {
    const ops = uniqueDeferredOps(deferredDuringRemote.splice(0, deferredDuringRemote.length));
    let rescued = 0;
    for (const op of ops) {
      if ((applyingRemoteDepth > 0)) { deferredDuringRemote.push(op); continue; }
      const [row, meta] = await Promise.all([
        readLocalRecord(op.collection, op.localKey),
        getMetaByLocal(op.collection, op.localKey),
      ]);
      if (!shouldRescueDeferredUpsert({ row, meta })) continue;
      await enqueueOp('upsert', op.collection, op.localKey);
      rescued++;
    }
    if (rescued) {
      console.info(`sync: ${rescued} שמירות שקרו בזמן משיכה נכנסו לתור`);
      // לא תקלה — סימן שהתיקון עבד. נרשם כדי לראות במסך המנהל כמה פעמים זה קורה.
      try { reportClientError(new Error('שמירה בזמן משיכה מהענן נכנסה לתור (תוקן אוטומטית)'), { kind: 'sync-rescue' }); } catch { /* */ }
    }
    if (deferredDuringRemote.length) scheduleDeferredRescue(500);
  } finally {
    deferredRescueRunning = false;
  }
}

/** זמן הלחיצה / ההקלדה האחרונה — לחסימת שמירות של «צפייה בלבד» (ראו sync/viewer-mode.js). */
let lastViewerUserInputAt = 0;
function trackViewerUserInput() {
  if (typeof window === 'undefined' || !window.addEventListener) return;
  const mark = () => { lastViewerUserInputAt = Date.now(); };
  for (const type of ['pointerdown', 'keydown', 'submit', 'change']) {
    window.addEventListener(type, mark, { capture: true, passive: true });
  }
}

/**
 * Dexie מחבר middleware רק בפתיחת המסד. אם המסד כבר נפתח קודם (למשל רענון session ברקע
 * שקרא הגדרות לפני startApp) — השמירות לא עוברות דרכו ולא נכנסות לתור הסנכרון בכלל.
 * 18.12: כך באייפון רוב השמירות לא עלו לענן עד «דחיפה» ידנית או הבדיקה העצמית.
 * כאן: מתקינים, ואם המסד פתוח בלי ה-middleware — סוגרים ופותחים מחדש.
 */
export async function ensureLiveSyncMiddlewareActive() {
  installLiveSyncMiddleware();
  if (db._liveSyncActive || !db.isOpen()) return { reopened: false };
  db.close();
  await db.open();
  if (!db._liveSyncActive) {
    try { reportClientError(new Error('סנכרון: ה-middleware לא פעיל גם אחרי פתיחה מחדש'), { kind: 'sync-middleware' }); } catch { /* */ }
  }
  return { reopened: true, active: !!db._liveSyncActive };
}

/** Install Dexie middleware to enqueue local mutations. */
export function installLiveSyncMiddleware() {
  if (db._liveSyncInstalled) return;
  db._liveSyncInstalled = true;
  trackViewerUserInput();

  db.use({
    stack: 'dbcore',
    name: 'LiveSyncMiddleware',
    create(downlevelDatabase) {
      db._liveSyncActive = true; // נבנה רק כש-Dexie פותח את המסד אחרי db.use
      return {
        ...downlevelDatabase,
        table(tableName) {
          const table = downlevelDatabase.table(tableName);
          if (!isSyncCollection(tableName)) return table;
          return {
            ...table,
            mutate(req) {
              if (shouldBlockViewerWrite({
                readOnly: isCurrentUserReadOnly(),
                applyingRemote: applyingRemoteDepth > 0,
                collection: tableName,
                lastUserInputAt: lastViewerUserInputAt,
              })) {
                return Promise.reject(new Error(VIEWER_WRITE_MESSAGE));
              }
              return table.mutate(req).then((res) => {
                if ((applyingRemoteDepth > 0)) {
                  try { deferWhileApplyingRemote(tableName, req, res); } catch (err) { reportSyncError('sync race defer', err); }
                  return res;
                }
                invalidateFingerprintCache(tableName);
                try {
                  if (req.type === 'add') {
                    for (const k of res.results || []) {
                      queueSyncOp({
                        type: 'upsert',
                        collection: tableName,
                        localKey: localKeyOf(tableName, { id: k, key: k }),
                      });
                    }
                  } else if (req.type === 'put') {
                    for (const v of req.values || []) {
                      queueSyncOp({
                        type: 'upsert',
                        collection: tableName,
                        localKey: localKeyOf(tableName, v),
                      });
                    }
                  } else if (req.type === 'update') {
                    // table.update() / Collection.modify() — used by updateRawMaterial
                    // and most in-place edits. add/put alone miss these, so price/supplier
                    // saves stayed local and lastPushAt never moved.
                    for (const k of req.keys || []) {
                      queueSyncOp({
                        type: 'upsert',
                        collection: tableName,
                        localKey: localKeyOf(tableName, k),
                      });
                    }
                  } else if (req.type === 'delete') {
                    for (const k of req.keys || []) {
                      queueSyncOp({ type: 'delete', collection: tableName, localKey: String(k) });
                    }
                  } else if (req.type === 'deleteRange') {
                    // Full re-seed on next pull/push cycle is safer; skip
                  }
                } catch (err) {
                  reportSyncError('live sync enqueue', err);
                }
                return res;
              });
            },
          };
        },
      };
    },
  });
}

/**
 * Re-push rows whose polymorphic FK (targetId/scopeId) was uploaded as a raw
 * local numeric id before the poly-remap fix, so the cloud gets real UUIDs.
 * Only rows whose target actually exists locally are pushed.
 */
async function repushPolymorphicCollections() {
  const cfg = await getSupabaseBackupConfig();
  if (!cfg.supabaseUrl || !cfg.anonKey) return;
  const deviceId = await getOrCreateDeviceId();
  for (const collection of Object.keys(POLYMORPHIC_FKS)) {
    if (!db[collection]) continue;
    const poly = POLYMORPHIC_FKS[collection];
    const rows = await db[collection].toArray();
    for (const row of rows) {
      const targetCollection = poly.targets[row[poly.typeField]];
      const val = row[poly.idField];
      if (!targetCollection || val == null || !/^\d+$/.test(String(val))) continue;
      const target = db[targetCollection] ? await db[targetCollection].get(Number(val)) : null;
      if (!target) continue;
      const localKey = localKeyOf(collection, row);
      const meta = await getMetaByLocal(collection, localKey);
      if (!meta?.syncId) continue; // rows without syncId are covered by seeding
      try {
        await pushUpsert(cfg, collection, localKey, deviceId);
      } catch (err) {
        console.warn('live sync poly repush', collection, localKey, err);
      }
    }
  }
}

/**
 * ניקוי קל אחרי pull — מונע חזרת כפילויות.
 * מוגבל בתדירות (ברירת מחדל כל 3 דקות) כדי לא להאט טעינה/רינדור.
 */
let lastLightDedupeAt = 0;
let lightDedupeInFlight = null;
const LIGHT_DEDUPE_MIN_MS = 3 * 60 * 1000;

export async function dedupeSupplierWorkspaceLight({ force = false } = {}) {
  const live = await getLiveSyncSettings().catch(() => null);
  if (isCloudFirstEnabled(live)) return { removed: 0, repaired: 0, skipped: true };
  const now = Date.now();
  if (!force && now - lastLightDedupeAt < LIGHT_DEDUPE_MIN_MS) {
    return { removed: 0, repaired: 0, skipped: true };
  }
  if (lightDedupeInFlight) return lightDedupeInFlight;

  lightDedupeInFlight = (async () => {
    try {
      let removed = 0;
      removed += await pruneUnsyncedEmptySeedSupplierCategories();
      removed += await dedupeSupplierCategoriesByRole();
      removed += await coerceSupplierNumericFks();
      // ספקים מעטים — תמיד; חומרים רק ב-force / פעם ראשונה (יקר)
      removed += await dedupeCollectionByFingerprint('suppliers');
      if (force || !lastLightDedupeAt) {
        removed += await dedupeCollectionByFingerprint('supplierCategories');
        removed += await dedupeCollectionByFingerprint('rawMaterials');
      }
      const priceFixed = await reconcileRawMaterialPricesFromHistory();
      const repaired = (await repairOrphanSupplierCategoryLinks()) + (priceFixed || 0);
      lastLightDedupeAt = Date.now();
      if (removed || repaired) {
        console.info('live sync light supplier dedupe', { removed, repaired });
        try { await flushSyncQueue(); } catch { /* ignore */ }
      }
      return { removed, repaired, skipped: false };
    } finally {
      lightDedupeInFlight = null;
    }
  })();

  return lightDedupeInFlight;
}

function emitReaderStatus(phase) {
  emitStatus({ readerPhase: phase, message: formatReaderSyncStatus(phase) });
}

async function discardPendingReaderQueue() {
  if (!db.syncQueue) return;
  const queued = await db.syncQueue.where('status').anyOf('pending', 'error').toArray();
  if (!queued.length) return;
  await db.syncQueue.bulkUpdate(queued.map((item) => ({
    key: item.id,
    changes: { status: 'done' },
  })));
  await db.syncQueue.where('status').equals('done').delete();
  await saveLiveSyncSettings({ pendingCount: 0 });
}

/** משיכה מלאה לפני כל שליחה. תור ישן נזרק רק אחרי שהמשיכה הצליחה. */
async function runReaderCatchUp() {
  await pullAllCollections({ full: true, preferRemote: true, forceProtectCloud: true });
  await discardPendingReaderQueue();
  readerGuard = { active: true, pullOk: true };
  await saveLiveSyncSettings({
    seedDone: true,
    cloudJoinPullDone: true,
    lastError: null,
    lastErrorKind: null,
  });
  return true;
}

async function runReaderManualSync() {
  emitReaderStatus('pulling');
  try {
    if (!readerGuard.pullOk) {
      await runReaderCatchUp();
    } else {
      await pullAllCollections({ full: true, preferRemote: true, forceProtectCloud: true });
    }
  } catch (err) {
    const classified = classifyLiveSyncError(err);
    await saveLiveSyncSettings({
      lastError: classified.message || String(err?.message || err),
      lastErrorKind: classified.kind || 'other',
    });
    emitReaderStatus('failed');
    const wrapped = new Error(formatReaderSyncStatus('failed'));
    wrapped.code = 'reader-pull';
    throw wrapped;
  }
  const pushed = await flushSyncQueue();
  emitReaderStatus('ready');
  return { pushed: pushed.flushed || 0, pulled: 0, reseed: false };
}

function startReaderLoops() {
  let lastFullPullAt = Date.now();
  let lastCatchUpAt = 0;
  let lastHiddenPullAt = 0;
  const tick = async () => {
    if (authHalted || tickInFlight) return;
    tickInFlight = true;
    try {
      if (!readerGuard.pullOk) {
        try {
          await runReaderCatchUp();
          emitReaderStatus('ready');
        } catch (err) {
          const classified = classifyLiveSyncError(err);
          await saveLiveSyncSettings({
            lastError: classified.message || String(err?.message || err),
            lastErrorKind: classified.kind || 'other',
          });
          emitReaderStatus('failed');
        }
        return;
      }
      const hidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
      const now = Date.now();
      const liveNow = await getLiveSyncSettings();
      const deviceId = await getOrCreateDeviceId();
      const lock = await peekRestoreLock();
      const lockPlan = planLiveSyncDuringRestoreLock({ lock, deviceId });
      const plan = planLiveSyncTick({
        now,
        lastFullPullAt,
        hidden,
        lastHiddenPullAt,
        hiddenInterval: HIDDEN_PULL_INTERVAL_MS,
        fullInterval: FULL_PULL_INTERVAL_MS,
        holdPulls: liveNow.holdPulls === true,
        online: typeof navigator === 'undefined' || navigator.onLine !== false,
        restoreFrozen: lockPlan.frozen === true,
        realtimeHealthy: doorbellHealthy(),
        lastProductionPullAt,
      });
      if (hidden && plan.flush) lastHiddenPullAt = now;
      if (!plan.flush && !plan.pullProduction && !plan.pullCatalog) return;
      if (plan.flush) await flushSyncQueue();
      if (!plan.pullProduction && !plan.pullCatalog) return;
      if (hidden) lastHiddenPullAt = Date.now();
      if (plan.pullProduction) {
        lastProductionPullAt = Date.now();
        await pullRecentProductionHistory({ notify: true });
        startMissingRunsRepairOnce();
        startProductionSelfCheckOnce();
      }
      if (plan.pullCatalog) {
        lastFullPullAt = Date.now();
        await pullAllCollections({ full: false, preferRemote: true, forceProtectCloud: true });
      }
      // בדיקת השלמה גם בטאבלט/טלפון של המטבח (קטלוג שנשלח באיחור)
      const catchUp = planCatchUpPull({
        now: Date.now(),
        serverNowMs: Date.now() + serverClockOffsetMs,
        lastCatchUpAt,
        hidden,
        online: typeof navigator === 'undefined' || navigator.onLine !== false,
        frozen: lockPlan.frozen === true || liveNow.holdPulls === true,
      });
      if (catchUp) {
        const res = await pullCatchUp(catchUp.since);
        if (!res?.skipped) lastCatchUpAt = Date.now();
      }
    } catch (err) {
      console.warn('reader sync tick', err);
    } finally {
      tickInFlight = false;
    }
  };

  pullTimer = setInterval(tick, PRODUCTION_PULL_INTERVAL_MS);
  startDoorbell().catch((err) => console.warn('realtime start', err));
  liveSyncOnlineHandler = () => { if (!authHalted) tick(); };
  liveSyncVisibilityHandler = () => {
    if (authHalted) return;
    if (document.visibilityState === 'hidden') return;
    doorbell?.wake();
    tick();
  };
  window.addEventListener('online', liveSyncOnlineHandler);
  document.addEventListener('visibilitychange', liveSyncVisibilityHandler);
  return tick;
}

async function startReaderLiveSync() {
  emitReaderStatus('pulling');
  await releaseStaleHoldPulls();
  const live = await getLiveSyncSettings();
  if (live.holdPulls === true) {
    emitReaderStatus('failed');
    const tick = startReaderLoops();
    return tick();
  }
  let caughtUp = false;
  try {
    await runReaderCatchUp();
    caughtUp = true;
  } catch (err) {
    const classified = classifyLiveSyncError(err);
    await saveLiveSyncSettings({
      lastError: classified.message || String(err?.message || err),
      lastErrorKind: classified.kind || 'other',
    });
    emitReaderStatus('failed');
  }
  const tick = startReaderLoops();
  if (caughtUp) emitReaderStatus('ready');
  return tick();
}

export async function startLiveSync() {
  if (started) return;
  const token = await resolveSupabaseUserAccessToken();
  if (authHalted && !token) return;
  const resumeAfterAuthHalt = authHalted;
  authHalted = false;
  started = true;
  if (resumeAfterAuthHalt) {
    await saveLiveSyncSettings({ lastError: null, lastErrorKind: null });
  }
  installLiveSyncMiddleware();

  let live = await getLiveSyncSettings();
  if (!live.enabled) return;
  if (!readerGuard.active) armReaderSync(getCurrentUserRole());
  if (readerGuard.active) {
    await startReaderLiveSync();
    return;
  }
  await releaseStaleHoldPulls();
  live = await getLiveSyncSettings();
  if (live.holdPulls === true) return;
  await adoptCloudFirstFromMarker();
  live = await getLiveSyncSettings();
  try {
    if (!(await restoreFrozenForThisDevice())) await ensureRestoreJoinPull();
  } catch (err) {
    console.warn('restore join pull', err);
  }
  live = await getLiveSyncSettings();
  await ensureCloudJoinPull();
  live = await getLiveSyncSettings();
  try {
    await ensureProductionLabelPush();
  } catch (err) {
    console.warn('production label push', err);
  }
  try {
    await ensureProductionHistoryPull();
  } catch (err) {
    console.warn('production history pull', err);
  }
  live = await getLiveSyncSettings();
  try {
    await discardPendingRecipeCatalogDeletes();
  } catch (err) {
    console.warn('drop pending recipe catalog deletes', err);
  }

  let pulledOk = false;
  let fullPulledOk = false;
  let lastHiddenPullAt = 0;
  let lastFullPullAt = 0;
  let lastCatchUpAt = 0;
  const tick = async () => {
    if (authHalted || tickInFlight) return;
    tickInFlight = true;
    try {
      const hidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
      const liveNow = await getLiveSyncSettings();
      const deviceId = await getOrCreateDeviceId();
      const lock = await peekRestoreLock();
      const lockPlan = planLiveSyncDuringRestoreLock({ lock, deviceId });
      if (!lockPlan.frozen) {
        await maybeWriteHeartbeat();
        try { await ensureRestoreJoinPull(); } catch (err) {
          console.warn('restore join pull', err);
        }
      }
      const plan = planLiveSyncTick({
        now: Date.now(),
        lastFullPullAt,
        hidden,
        lastHiddenPullAt,
        hiddenInterval: HIDDEN_PULL_INTERVAL_MS,
        fullInterval: FULL_PULL_INTERVAL_MS,
        holdPulls: liveNow.holdPulls === true,
        online: typeof navigator === 'undefined' || navigator.onLine !== false,
        restoreFrozen: lockPlan.frozen === true,
        realtimeHealthy: doorbellHealthy(),
        lastProductionPullAt,
      });
      if (plan.flush) await flushSyncQueue();
      // ברקע לא שואלים את כל הטבלאות כל כמה שניות. חוזרים לחלון — בודקים מיד.
      if (!plan.pullProduction && !plan.pullCatalog) return;
      if (hidden) lastHiddenPullAt = Date.now();
      if (plan.pullProduction) {
        lastProductionPullAt = Date.now();
        await pullRecentProductionHistory({ notify: true });
        startMissingRunsRepairOnce();
        startProductionSelfCheckOnce();
      }
      if (plan.pullCatalog) {
        lastFullPullAt = Date.now();
        const pulled = await pullAllCollections({ full: false });
        pulledOk = true;
        const liveAfter = await getLiveSyncSettings();
        const cloudFirst = isCloudFirstEnabled(liveAfter);
        await dedupeFlowsByCatalogName({ localOnly: cloudFirst });
        if ((pulled?.applied || 0) > 0 && !cloudFirst) {
          await dedupeSupplierWorkspaceLight();
        }
        try { await repairMissingCategoryGroups(); } catch (err) {
          console.warn('restore missing category groups', err);
        }
        try { await repairMissingRecipeCatalog(); } catch (err) {
          console.warn('restore missing recipe catalog', err);
        }
      }
      const catchUp = planCatchUpPull({
        now: Date.now(),
        serverNowMs: Date.now() + serverClockOffsetMs,
        lastCatchUpAt,
        hidden,
        online: typeof navigator === 'undefined' || navigator.onLine !== false,
        frozen: lockPlan.frozen === true || liveNow.holdPulls === true,
      });
      if (catchUp) {
        const res = await pullCatchUp(catchUp.since);
        if (!res?.skipped) lastCatchUpAt = Date.now();
      }
    } catch (err) {
      console.warn('live sync tick', err);
    } finally {
      tickInFlight = false;
    }
  };

  // One-time per repair version: re-pull everything so foreign keys that an
  // earlier bug nulled out locally are restored from the (correct) cloud rows.
  // v3 also re-pushes polymorphic FKs that were uploaded as raw local numerics.
  if (!isCloudFirstEnabled(live) && (live.repairVersion || 0) < REPAIR_VERSION) {
    try {
      await discardPendingOpsForCollections([...FLOW_TEMPLATE_PURGE_COLLECTIONS, 'productionRuns']);
      await flushSyncQueue();
      collectAliveByCollection = new Map(FLOW_TEMPLATE_PURGE_COLLECTIONS.map((c) => [c, new Set()]));
      await pullAllCollections({ full: true, preferRemote: true });
      await purgeLocalRowsNotInCloud(collectAliveByCollection);
      fullPulledOk = true;
      await repushPolymorphicCollections();
      await dedupeSupplierWorkspaceLight({ force: true });
      await saveLiveSyncSettings({ repairVersion: REPAIR_VERSION });
      pulledOk = true;
    } catch (err) {
      console.warn('live sync repair pull', err);
    } finally {
      collectAliveByCollection = null;
    }
  }

  await tick();

  // One-time per fingerprint version: remove local duplicates created by the
  // old pull-before-seed bug (v2 also covers production runs / step states).
  // Runs only AFTER a successful pull so cloud-side dedupe deletions land
  // first; otherwise this device could tombstone the copy the cloud kept.
  if (pulledOk && (!live.dedupeDone || (live.dedupeVersion || 0) < DEDUPE_VERSION)) {
    try {
      if (isCloudFirstEnabled(live)) {
        const removed = await dedupeFlowsByCatalogName({ localOnly: true });
        await saveLiveSyncSettings({ dedupeVersion: DEDUPE_VERSION });
        if (removed) console.info('live sync flow restore dedupe removed', removed);
      } else {
        const pruned = await pruneUnsyncedEmptySeedSupplierCategories();
        if (pruned) console.info('live sync pruned empty seed supplier categories', pruned);
        const result = await dedupeLocalSyncCollections();
        const bridge = await repairRecipeProductLinksFromComposition();
        await flushSyncQueue();
        await saveLiveSyncSettings({ dedupeDone: true, dedupeVersion: DEDUPE_VERSION });
        if (result.removed) console.info('live sync local dedupe removed', result.removed);
        if (bridge.added) console.info('live sync bridged recipe-product links', bridge.added);
      }
    } catch (err) {
      console.warn('live sync local dedupe', err);
    }
  }

  // לא קוראים כאן ל-pushCutoverSnapshot. המעבר רץ רק בקריאה מפורשת עם confirm.
  if (!live.seedDone) {
    try {
      const cfg = await getSupabaseBackupConfig();
      const sample = await supabaseFetch(cfg, `/sync_products?select=id&limit=1`);
      const cloudHasData = Array.isArray(sample) && sample.length > 0;
      if (cloudHasData) {
        // Cloud already has data: pull+match by fingerprint. Do NOT re-seed everything
        // (that created duplicate UUID rows across devices).
        // A new computer has just done the full repair pull above; once is enough.
        if (!fullPulledOk) await pullAllCollections({ full: true });
        // מחק ברירות-מחדל ריקות מקומיות לפני seedOrphan — אחרת הן נדחפות לענן ככפילות
        const pruned = await pruneUnsyncedEmptySeedSupplierCategories();
        if (pruned) console.info('live sync pruned empty seed supplier categories', pruned);
        await seedOrphanLocalRows();
      } else {
        await seedLocalDataToSupabase({ force: true });
        await pullAllCollections({ full: true });
      }
      // Only mark seedDone here. dedupeDone is set exclusively by the dedupe
      // block above (or when it actually runs); never claim dedupe ran if it
      // was skipped because pulledOk was false.
      await saveLiveSyncSettings({ seedDone: true });
    } catch (err) {
      console.warn('live sync seed', err);
      const classified = classifyLiveSyncError(err);
      await saveLiveSyncSettings({
        lastError: classified.message || String(err.message || err),
        lastErrorKind: classified.kind,
      });
    }
  }

  pullTimer = setInterval(tick, PRODUCTION_PULL_INTERVAL_MS);
  startDoorbell().catch((err) => console.warn('realtime start', err));
  liveSyncOnlineHandler = () => { if (!authHalted) tick(); };
  liveSyncVisibilityHandler = () => {
    if (authHalted) return;
    if (document.visibilityState === 'hidden') {
      // לפני שהאייפון מקפיא: שמירות שקרו בזמן משיכה (בזיכרון בלבד) → לתור, ואז שליחה
      flushOnHide().catch((err) => reportSyncError('sync flush', err));
      return;
    }
    doorbell?.wake();
    tick();
  };
  window.addEventListener('online', liveSyncOnlineHandler);
  document.addEventListener('visibilitychange', liveSyncVisibilityHandler);
  window.addEventListener('pagehide', () => {
    if (!authHalted) flushOnHide().catch((err) => reportSyncError('sync flush', err));
  });
  ensureRecentProductionRepush().catch((err) => console.warn('recent production repush', err));
  ensureUnsyncedLogRowsPushed().catch((err) => console.warn('unsynced log repush', err));
  repairMissingCategoryGroups().catch((err) => console.warn('restore missing category groups', err));
  repairMissingRecipeCatalog().catch((err) => console.warn('restore missing recipe catalog', err));
}

/** Push only local rows that are not yet linked to a cloud syncId. */
async function seedOrphanLocalRows() {
  const live = await getLiveSyncSettings();
  if (isCloudFirstEnabled(live) && live.cutoverDevice !== true) {
    return { seeded: 0, skipped: true, reason: 'cloud-first' };
  }
  const cfg = await getSupabaseBackupConfig();
  if (!cfg.supabaseUrl || !cfg.anonKey) return { seeded: 0 };
  const deviceId = await getOrCreateDeviceId();
  let seeded = 0;
  for (const collection of orderedCollections()) {
    const table = db[collection];
    if (!table) continue;
    const rows = await table.toArray();
    for (const row of rows) {
      const localKey = localKeyOf(collection, row);
      if (!localKey) continue;
      const meta = await getMetaByLocal(collection, localKey);
      if (meta?.syncId && !meta.deletedAt) continue;
      await pushUpsert(cfg, collection, localKey, deviceId);
      seeded++;
    }
  }
  return { seeded };
}

export function isCloudWipeAllowed(live, { replaceCloudRestore = false } = {}) {
  if (replaceCloudRestore === true) return true;
  return live?.enabled === false;
}

/** מוחק את כל שורות הסנכרון של המטבח בענן. לא נוגע ב-Dexie המקומי. */
export async function wipeKitchenCloudTables({ replaceCloudRestore = false } = {}) {
  if (planReaderBlockedDanger({ reader: readerGuard.active }).blocked) {
    return { ok: false, reason: 'reader', deletedTables: 0 };
  }
  const live = await getLiveSyncSettings();
  if (!isCloudWipeAllowed(live, { replaceCloudRestore })) {
    return { ok: false, reason: 'live-sync-on', deletedTables: 0 };
  }
  const cfg = await getSupabaseBackupConfig();
  if (!cfg.supabaseUrl || !cfg.anonKey) throw new Error('Supabase לא מוגדר');
  const kitchenId = KITCHEN_ID;
  const tables = [...new Set(Object.values(COLLECTION_TABLE))];
  let deletedTables = 0;
  const errors = [];
  for (const table of tables) {
    try {
      await supabaseFetch(cfg, cloudTableWipePath(table, kitchenId, {
        preserveRestoreLock: replaceCloudRestore === true,
      }), {
        method: 'DELETE',
        headers: { Prefer: 'return=minimal' },
      });
      deletedTables += 1;
    } catch (err) {
      const msg = String(err.message || err);
      if (/does not exist|schema cache|PGRST205|404/i.test(msg)) continue;
      errors.push(`${table}: ${msg}`);
    }
  }
  let remaining = 0;
  for (const table of ['sync_products', 'sync_raw_materials', 'sync_suppliers']) {
    try {
      const rows = await supabaseFetch(
        cfg,
        `/${table}?kitchen_id=eq.${encodeURIComponent(kitchenId)}&select=id&limit=1`,
      );
      if (Array.isArray(rows) && rows.length) remaining += 1;
    } catch { /* ignore missing tables */ }
  }
  return {
    ok: errors.length === 0 && remaining === 0,
    deletedTables,
    errors,
    remaining,
  };
}

/**
 * After a local JSON restore: stop pulls, wipe kitchen sync tables, remap ids,
 * upload the restored copy, then resume live sync.
 */
export async function replaceCloudFromLocalBackup({ onProgress } = {}) {
  if (planReaderBlockedDanger({ reader: readerGuard.active }).blocked) {
    return { replacedCloud: false, reason: 'reader' };
  }
  const cfg = await getSupabaseBackupConfig();
  const online = typeof navigator === 'undefined' || navigator.onLine !== false;
  const plan = planRestoreBackupReplaceCloud({
    supabaseConfigured: !!(cfg.supabaseUrl && cfg.anonKey),
    online,
  });
  if (!plan.replaceCloud) {
    return { replacedCloud: false, reason: plan.reason };
  }

  onProgress?.('עוצר סנכרון...');
  await stopLiveSync();
  await saveLiveSyncSettings({ holdPulls: true });

  onProgress?.('שומר מזהי קטלוג לפי שם...');
  let stableIdIndex = null;
  try {
    stableIdIndex = await snapshotStableCatalogIds(cfg);
  } catch (err) {
    console.warn('stable catalog id snapshot', err);
  }

  onProgress?.('מרוקן את הענן...');
  const wipe = await wipeKitchenCloudTables({ replaceCloudRestore: true });
  if (!wipe.ok) {
    try { await releaseRestoreLock(); } catch (err) {
      console.warn('release restore lock after wipe fail', err);
    }
    await saveLiveSyncSettings({ holdPulls: false });
    started = false;
    await startLiveSync();
    return {
      replacedCloud: false,
      reason: wipe.reason || 'wipe-failed',
      wipe,
    };
  }

  onProgress?.('מאפס קישורי סנכרון...');
  await resetLocalSyncState();
  await saveLiveSyncSettings({ holdPulls: true });

  onProgress?.('מעלה את הגיבוי לענן... זה לוקח כמה דקות');
  try {
    const seed = await seedLocalDataToSupabase({ force: true, stableIdIndex });
    const now = new Date().toISOString();
    const deviceId = await getOrCreateDeviceId();
    const restoreMarker = { at: now, deviceId };
    await setSetting(CLOUD_RESTORE_KEY, restoreMarker);
    await enqueueUpsert('settings', CLOUD_RESTORE_KEY);
    try { await flushSyncQueue(); } catch (err) {
      console.warn('restore marker push', err);
    }
    await saveLiveSyncSettings({
      seedDone: true,
      holdPulls: false,
      restorePullVersion: CLOUD_RESTORE_PULL_VERSION,
      appliedRestoreAt: now,
      lastPushAt: now,
      lastPullAt: now,
      lastError: null,
      lastErrorKind: null,
    });
    try { await releaseRestoreLock(); } catch (err) {
      console.warn('release restore lock after restore', err);
    }
    started = false;
    await startLiveSync();
    return { replacedCloud: true, seeded: seed.seeded || 0 };
  } catch (err) {
    await saveLiveSyncSettings({
      holdPulls: true,
      seedDone: false,
      lastError: String(err?.message || err),
      lastErrorKind: 'other',
    });
    return {
      replacedCloud: false,
      reason: 'seed-failed',
      error: String(err?.message || err),
    };
  }
}

export async function stopLiveSync() {
  if (pullTimer) clearInterval(pullTimer);
  pullTimer = null;
  started = false;
  if (typeof window !== 'undefined' && liveSyncOnlineHandler) {
    window.removeEventListener('online', liveSyncOnlineHandler);
    liveSyncOnlineHandler = null;
  }
  if (typeof document !== 'undefined' && liveSyncVisibilityHandler) {
    document.removeEventListener('visibilitychange', liveSyncVisibilityHandler);
    liveSyncVisibilityHandler = null;
  }
  const waitStarted = Date.now();
  while (tickInFlight && Date.now() - waitStarted < 120000) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

export async function setLiveSyncEnabled(enabled) {
  const plan = planLiveSyncAlwaysOn(enabled);
  await saveLiveSyncSettings({ enabled: plan.enabled });
  started = false;
  await startLiveSync();
}

export async function getLiveSyncStatus() {
  const [live, cfg, deviceId, pending] = await Promise.all([
    getLiveSyncSettings(),
    getSupabaseBackupConfig(),
    getOrCreateDeviceId(),
    db.syncQueue ? countQueueBacklog() : 0,
  ]);
  let restoreFrozen = false;
  try {
    const lock = await getSetting(RESTORE_LOCK_KEY);
    restoreFrozen = planLiveSyncDuringRestoreLock({ lock, deviceId }).frozen === true;
  } catch { /* ignore */ }
  return {
    ...live,
    pendingCount: pending || live.pendingCount || 0,
    deviceId,
    kitchenId: KITCHEN_ID,
    supabaseConfigured: !!(cfg.supabaseUrl && cfg.anonKey),
    online: typeof navigator !== 'undefined' ? navigator.onLine !== false : true,
    restoreFrozen,
  };
}

/** Keep snapshot backups optional; live sync does not require primary-only. */
export async function ensureLiveSyncDefaults() {
  const cfg = await getSupabaseBackupConfig();
  if (cfg.liveSyncEnabled == null) {
    await saveSupabaseBackupConfig({ liveSyncEnabled: true });
  }
  const live = await getLiveSyncSettings();
  const plan = planLiveSyncAlwaysOn(live.enabled);
  if (plan.restore) {
    await saveLiveSyncSettings({ enabled: true });
  }
  return getLiveSyncStatus();
}
