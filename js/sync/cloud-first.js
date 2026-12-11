/**
 * כללי סנכרון כשהענן הוא המקור היחיד.
 * מחובר לסנכרון החי, אבל כבוי עד ש-cloudFirst=true (רק ביום המעבר, במכשיר אחד).
 */

/** אירועים שרק נוספים. מכשיר ישן לא מחליף רשומה שכבר בענן. */
export const APPEND_ONLY_COLLECTIONS = new Set([
  'productionEntries',
  'processLogs',
  'inventoryMovements',
  'rawMaterialPriceHistory',
  'haccpMonitoringLogs',
]);

const META_KEYS = new Set(['id', 'syncId', 'updatedAt', 'deletedAt', 'deviceId']);

export function isAppendOnlyCollection(collection) {
  return APPEND_ONLY_COLLECTIONS.has(collection);
}

/** דולק רק כשההגדרה נשמרה במפורש. ברירת מחדל: כבוי. */
export function isCloudFirstEnabled(live) {
  return live?.cloudFirst === true;
}

/**
 * הסנכרון החי דלוק בכל המכשירים. כיבוי שנשמר במחשב לא נשאר.
 * חסימת משתמש נעשית בעמדת חשבונות, לא מכאן.
 */
export function planLiveSyncAlwaysOn(enabled) {
  return { enabled: true, restore: enabled !== true };
}

/** בדיקת רישום היום. קצר מספיק כדי שהמכשיר השני יתעדכן מהר, בלי לשאול בלי הפסקה. */
export const PRODUCTION_PULL_INTERVAL_MS = 5000;
/** שאר הטבלאות (מוצרים, ספקים, מתכונים) נשארות בבדיקה איטית יותר. */
export const FULL_PULL_INTERVAL_MS = 45000;
/**
 * בדיקת השלמה: שינוי בקטלוג נחתם בזמן העריכה, לא בזמן השליחה. טלפון שהיה בלי
 * רשת ושלח באיחור — השורה «ישנה» מדי לבדיקה הרגילה (2 דקות אחורה) ומכשיר אחר
 * לא רואה אותה. לכן מדי פעם בודקים חלון רחב, ובפתיחת האפליקציה — רחב עוד יותר.
 * רק קורא מהענן; שורה שכבר קיימת אצלנו באותה גרסה מדולגת.
 */
export const CATCH_UP_INTERVAL_MS = 10 * 60 * 1000;
export const CATCH_UP_WINDOW_MS = 24 * 60 * 60 * 1000;
export const CATCH_UP_STARTUP_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

/** מתי לבדוק השלמה, ומאיזה זמן. null = לא עכשיו. */
export function planCatchUpPull({
  now, serverNowMs = now, lastCatchUpAt = 0, hidden = false, online = true, frozen = false,
} = {}) {
  if (hidden || online === false || frozen) return null;
  if (lastCatchUpAt && now - lastCatchUpAt < CATCH_UP_INTERVAL_MS) return null;
  const windowMs = lastCatchUpAt ? CATCH_UP_WINDOW_MS : CATCH_UP_STARTUP_WINDOW_MS;
  return { since: new Date(serverNowMs - windowMs).toISOString() };
}

/** כשהפעמון מהענן (realtime) חי — הבדיקה הרגילה של רישום היום רק כגיבוי. */
export const REALTIME_FALLBACK_PULL_MS = 30000;

/** ברקע שואלים את הענן רק כל כמה דקות. */
export const HIDDEN_PULL_INTERVAL_MS = 180000;
/** כמה לחכות לפני שליחה, כדי ששמירה אחת עם כמה כתיבות תצא ביחד. */
export const FLUSH_DEBOUNCE_MS = 200;
/** לא מתחילים שתי משיכות של אותו רישום כמעט באותו רגע. */
export const RECENT_PRODUCTION_MIN_GAP_MS = 2500;

/**
 * מה לעשות בכל בדיקה.
 * המכשיר שומר עותק אחרון ונפתח ממנו. הענן הוא המחברת המשותפת.
 * דחיפה רק אחרי שינוי אמיתי (תור + המתנה קצרה). בלי אינטרנט — לא מושכים ולא דוחפים.
 * אפליקציה פתוחה: רישום היום בכל בדיקה, שאר הנתונים רק כשעבר החלון האיטי.
 * אפליקציה ברקע: שולחים מה שיש, ושואלים את הענן רק כל כמה דקות.
 */
export function planLiveSyncTick({
  now = 0,
  lastFullPullAt = 0,
  hidden = false,
  lastHiddenPullAt = 0,
  hiddenInterval = HIDDEN_PULL_INTERVAL_MS,
  fullInterval = FULL_PULL_INTERVAL_MS,
  holdPulls = false,
  online = true,
  restoreFrozen = false,
  realtimeHealthy = false,
  lastProductionPullAt = 0,
  realtimeFallbackInterval = REALTIME_FALLBACK_PULL_MS,
} = {}) {
  if (holdPulls === true || online === false) {
    return { flush: false, pullProduction: false, pullCatalog: false };
  }
  if (restoreFrozen === true) {
    return { flush: false, pullProduction: false, pullCatalog: false, frozen: true };
  }
  if (hidden && now - lastHiddenPullAt < hiddenInterval) {
    return { flush: true, pullProduction: false, pullCatalog: false };
  }
  const pullCatalog = !lastFullPullAt || (now - lastFullPullAt) >= fullInterval;
  // הפעמון מצלצל על כל רישום ממכשיר אחר — אין צורך לשאול כל 5 שניות
  const pullProduction = !(realtimeHealthy === true && lastProductionPullAt
    && now - lastProductionPullAt < realtimeFallbackInterval);
  return { flush: true, pullProduction, pullCatalog };
}

/**
 * After a JSON restore the local DB is the source of truth.
 * Replace the cloud only when this computer can actually upload.
 */
export function planRestoreBackupReplaceCloud({
  supabaseConfigured = false,
  online = true,
} = {}) {
  if (supabaseConfigured !== true) {
    return { replaceCloud: false, reason: 'no-supabase' };
  }
  if (online === false) {
    return { replaceCloud: false, reason: 'offline' };
  }
  return { replaceCloud: true, reason: 'ok' };
}

/**
 * «סנכרן עכשיו» במחשב קורא חייב לדחוף שינויים חיים (מחיר, מנה חדשה),
 * לא רק למשוך. דילוג על הדחיפה השאיר את העריכה במחשב בלבד.
 */
export function planManualLiveSync({ cloudFirst, cutoverDevice } = {}) {
  const reader = cloudFirst === true && cutoverDevice !== true;
  return { reader, flushFirst: true, pullFull: true, pullHistory: reader };
}

/**
 * חשבון משני במחשב אחר. מנהל ומנהל מערכת (האייפון) לא נכנסים לכאן.
 * בלי תפקיד — נשארים במסלול הרגיל, כדי לא לחסום את האייפון בטעות.
 */
export function planReaderSync({ role } = {}) {
  const reader = role === 'quality' || role === 'production';
  return {
    reader,
    pullBeforePush: reader,
    blockCatalogWrites: reader,
    blockDeletes: reader,
  };
}

/** רישום ייצור חדש מהמחשב המשני כן עולה. קטלוג ומחיקות לא. */
export const READER_PUSH_COLLECTIONS = new Set([
  'productionEntries',
  'processLogs',
]);

export function planReaderQueueSend({ reader, pullOk, collection, type } = {}) {
  if (reader !== true) return { send: true, reason: 'primary' };
  if (pullOk !== true) return { send: false, reason: 'pull-first' };
  if (type === 'delete') return { send: false, reason: 'no-delete' };
  if (READER_PUSH_COLLECTIONS.has(collection)) return { send: true, reason: 'production' };
  return { send: false, reason: 'catalog-blocked' };
}

/**
 * אחרי משיכה: רישום שאין לו שורה בענן נשלח.
 * שורה שכבר בענן נשלחת רק אם העריכה חדשה ממנה. בלי חותמת — הענן נשאר.
 */
export function planReaderCloudWrite({
  collection,
  type,
  remoteExists = false,
  remoteUpdatedAt = null,
  incomingUpdatedAt = null,
} = {}) {
  const queued = planReaderQueueSend({
    reader: true,
    pullOk: true,
    collection,
    type,
  });
  if (!queued.send) return queued;
  if (remoteExists !== true) return { send: true, reason: 'new-record' };
  const incoming = Date.parse(incomingUpdatedAt);
  const remote = Date.parse(remoteUpdatedAt);
  if (Number.isFinite(incoming) && Number.isFinite(remote) && incoming > remote) {
    return { send: true, reason: 'newer-edit' };
  }
  return { send: false, reason: 'keep-cloud' };
}

export function formatReaderSyncStatus(phase) {
  if (phase === 'pulling') return 'מושך את הנתונים מהענן…';
  if (phase === 'ready') return 'הנתונים מהענן. רישום חדש נשלח אחרי השמירה.';
  if (phase === 'failed') return 'המשיכה מהענן נכשלה. לא נשלח כלום עד שהמשיכה תצליח.';
  return '';
}

/** העלאה מלאה, ריקון ענן ושחזור שמחליף את הענן — חסומים בחשבון המשני. */
export function planReaderBlockedDanger({ reader } = {}) {
  if (reader === true) return { blocked: true, reason: 'reader' };
  return { blocked: false };
}

/** כמה למשוך למטה לפני שחרור לדחיפה. */
export const PULL_TO_REFRESH_THRESHOLD_PX = 64;

export function pullToRefreshRubberPx(dy, { maxPx = 112 } = {}) {
  const raw = Math.max(0, Number(dy) || 0);
  return Math.min(maxPx, Math.round(raw * 0.62));
}

/**
 * גלילה לרענון = אותו מסלול כמו «סנכרן עכשיו».
 * אף פעם לא «העלה את כל הדאטה המקומית».
 */
export function planPullToRefresh({
  online = true,
  restoreFrozen = false,
  holdPulls = false,
  busy = false,
  supabaseConfigured = true,
} = {}) {
  if (busy === true) return { run: false, reason: 'busy', reseed: false, flushFirst: false, pullFull: false };
  if (online !== true) {
    return {
      run: false, reason: 'offline', reseed: false, flushFirst: false, pullFull: false,
      message: 'אין חיבור',
    };
  }
  if (supabaseConfigured !== true) {
    return {
      run: false, reason: 'no-supabase', reseed: false, flushFirst: false, pullFull: false,
      message: 'אין חיבור לענן',
    };
  }
  if (restoreFrozen === true) {
    return {
      run: false, reason: 'restore', reseed: false, flushFirst: false, pullFull: false,
      message: 'שחזור פעיל — הסנכרון עצור',
    };
  }
  if (holdPulls === true) {
    return {
      run: false, reason: 'hold', reseed: false, flushFirst: false, pullFull: false,
      message: 'הסנכרון מושהה',
    };
  }
  return {
    run: true,
    reason: 'ok',
    reseed: false,
    flushFirst: true,
    pullFull: true,
    message: 'דוחף לענן…',
  };
}

export function planPullToRefreshGesture({
  scrollTop = 0,
  nestedScrollTop = 0,
  dy = 0,
  tracking = false,
  thresholdPx = PULL_TO_REFRESH_THRESHOLD_PX,
  modalOpen = false,
  drawerOpen = false,
  inputFocused = false,
} = {}) {
  if (modalOpen || drawerOpen || inputFocused) {
    return { armed: false, release: false, pullPx: 0 };
  }
  const atTop = (Number(scrollTop) || 0) <= 1 && (Number(nestedScrollTop) || 0) <= 1;
  if (!atTop) return { armed: false, release: false, pullPx: 0 };
  if (!tracking) return { armed: true, release: false, pullPx: 0 };
  const pullPx = pullToRefreshRubberPx(dy);
  return {
    armed: true,
    release: (Number(dy) || 0) >= thresholdPx,
    pullPx,
  };
}

export function formatManualLiveSyncToast({ pushed = 0, pulled = 0 } = {}) {
  return `סונכרן ✓ · נדחפו ${Number(pushed) || 0} · התקבלו ${Number(pulled) || 0}`;
}

/**
 * holdPulls שייך רק למכשיר שמשחזר עכשיו (מחזיק את נעילת השחזור).
 * דגל שנתקע אחרי שחזור, או שנמשך בטעות מהענן, חייב להשתחרר.
 */
export function planReleaseStaleHoldPulls({
  holdPulls = false,
  isLockHolder = false,
} = {}) {
  if (holdPulls !== true) return { release: false, reason: 'not-held' };
  if (isLockHolder === true) return { release: false, reason: 'restoring' };
  return { release: true, reason: 'stale' };
}

/**
 * חותמת לענן: זמן העריכה המקומית, לא רגע הדחיפה.
 * דחיפה שתמיד שמה «עכשיו» הפכה תור ישן לכתיבה חדשה ודרסה מחיר שעודכן במכשיר אחר.
 * updatedAt בלי Z הוא שעון מקומי (חומרי גלם); עם Z — UTC (מנות).
 */
export function toCloudUpdatedAt(value, nowIso) {
  const text = String(value || '').trim();
  if (!text) return nowIso || null;
  if (/[zZ]$/.test(text) || /[+-]\d{2}:\d{2}$/.test(text)) {
    const ms = Date.parse(text);
    return Number.isFinite(ms) ? new Date(ms).toISOString() : (nowIso || null);
  }
  const match = text.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?/);
  if (!match) {
    const ms = Date.parse(text);
    return Number.isFinite(ms) ? new Date(ms).toISOString() : (nowIso || null);
  }
  const ms = new Date(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3]),
    Number(match[4]),
    Number(match[5]),
    Number(match[6] || 0),
  ).getTime();
  return Number.isFinite(ms) ? new Date(ms).toISOString() : (nowIso || null);
}

export function isCutoverDevice(live) {
  return live?.cutoverDevice === true;
}

/**
 * רק מכשיר הגיבוי מעלה את המסד, גם אם בענן כבר יש נתונים.
 * כל מכשיר אחר לא מעלה — גם כשהענן ריק.
 */
export function canUploadLocalDatabase({ isCutoverDevice } = {}) {
  return isCutoverDevice === true;
}

/**
 * מעבר לא רץ לבד. צריך אישור שזה מכשיר הגיבוי, חיבור, ונתונים עליו.
 */
export function planCloudFirstCutover({ confirmed, online, hasLocalData } = {}) {
  const blockers = [];
  if (confirmed !== true) blockers.push('לא אושר שזה מכשיר הגיבוי');
  if (online !== true) blockers.push('אין חיבור');
  if (hasLocalData !== true) blockers.push('אין נתונים על המכשיר');
  return { ready: blockers.length === 0, blockers };
}

const LOCAL_DATA_COLLECTIONS = ['products', 'rawMaterials', 'recipes', 'productionRuns'];

/** יש על המכשיר משהו שאפשר להעלות: מוצרים, חומרים, מתכונים או ריצות ייצור. */
export function localDatabaseHasRecords(counts = {}) {
  return LOCAL_DATA_COLLECTIONS.some((name) => Number(counts?.[name]) > 0);
}

/**
 * תוכנית ההעלאה החד-פעמית. לא מדליקה כלום ולא שולחת כלום.
 * setFlags ו-push נדלקים רק כשכל התנאים מתקיימים.
 */
export function planCutoverSnapshot({ confirm, online, hasLocalData } = {}) {
  const plan = planCloudFirstCutover({
    confirmed: confirm === true,
    online: online === true,
    hasLocalData: hasLocalData === true,
  });
  if (!plan.ready) {
    return { action: 'stop', setFlags: false, push: false, blockers: plan.blockers };
  }
  return { action: 'push', setFlags: true, push: true, blockers: [] };
}

/**
 * חותמת להעלאה החד-פעמית.
 * קטלוג: עכשיו, כדי שהמכשיר ימלא את הענן, ושדה ריק עדיין לא מוחק ערך.
 * אירוע (מנה, תנועת מלאי): רק חותמת שכבר על הרשומה. בלי חותמת — לא מעמידים פנים שהיא חדשה.
 */
export function cutoverRowUpdatedAt(collection, rowUpdatedAt, now) {
  if (isAppendOnlyCollection(collection)) return rowUpdatedAt || null;
  return now || null;
}

/** תיעוד הייצור שהעלאה הראשונה דילגה עליו כי לא הייתה לו חותמת. */
export const PRODUCTION_HISTORY_COLLECTIONS = [
  'productionRuns',
  'runStepStates',
  'runPreparationChecks',
  'runCleaningChecks',
  'productionEntries',
  'processLogs',
];

/** רק מכשיר הגיבוי, ורק אחרי אישור. לא רץ לבד. */
export function planProductionHistoryUpload({ confirm, cutoverDevice, online } = {}) {
  const blockers = [];
  if (confirm !== true) blockers.push('לא אושר');
  if (cutoverDevice !== true) blockers.push('זה לא מכשיר הגיבוי');
  if (online !== true) blockers.push('אין חיבור');
  return { ready: blockers.length === 0, blockers };
}

/** סימן שהאייפון החליף את תיעוד הייצור בענן. המחשב מושך מחדש כשהזמן משתנה. */
export const PRODUCTION_HISTORY_REV_KEY = 'productionHistoryRev';

/**
 * דור של משיכת התיעוד. מחשב שמשך בגרסה ישנה שמר את זמן הסימן
 * ודילג על המשיכה החדשה — לכן מעלים את המספר כדי למשוך פעם נוספת.
 */
export const PRODUCTION_PULL_VERSION = 3;

/** דור להעלאה מחדש של מנות עם שם מוצר — בלי זה המחשב מסנן אותן מהמסך. */
export const PRODUCTION_LABEL_VERSION = 1;

export function planProductionLabelPush({
  cutoverDevice,
  labelVersion = 0,
  neededVersion = PRODUCTION_LABEL_VERSION,
} = {}) {
  if (cutoverDevice !== true) return { push: false };
  if ((Number(labelVersion) || 0) >= Number(neededVersion)) return { push: false };
  return { push: true };
}

export function productionHistoryMarkerAt(value) {
  const at = value && typeof value === 'object' ? value.at : '';
  return typeof at === 'string' && at ? at : '';
}

/**
 * מחשב שכבר סיים את המשיכה הראשונה לא רואה תיעוד שעודכן אחר כך
 * אם הסמן שלו כבר עבר את זמן ההעלאה. לכן מושכים שוב כשיש סימן חדש,
 * או כשדור המשיכה על המכשיר ישן מהדור שבקוד.
 * מכשיר הגיבוי לא מושך כאן — אצלו הנתונים כבר מקומיים.
 */
export function planProductionHistoryPull({
  cloudFirst,
  cutoverDevice,
  markerAt,
  pulledAt,
  entries,
  pullVersion = 0,
  neededVersion = 0,
} = {}) {
  if (cloudFirst !== true || cutoverDevice === true) return { pullFull: false };
  if (Number(neededVersion) > 0 && (Number(pullVersion) || 0) < Number(neededVersion)) {
    return { pullFull: true };
  }
  // פעם ראשונה במחשב: למשוך את שורות הייצור גם אם הסימן עוד לא נקרא.
  if (!pulledAt) return { pullFull: true };
  if (markerAt && markerAt !== pulledAt && Number(entries) > 0) return { pullFull: true };
  return { pullFull: false };
}

/**
 * מחשב שסומן בטעות כמכשיר הגיבוי לא מושך תיעוד.
 * אם סימן המעבר בענן שייך למכשיר אחר — מכבים כאן את דגל הגיבוי.
 * בלי מזהה בסימן לא מנחשים.
 */
export function planDemoteForeignCutover({ cutoverDevice, localDeviceId, markerDeviceId } = {}) {
  if (cutoverDevice !== true) return { demote: false, reason: 'not-cutover' };
  if (!markerDeviceId || !localDeviceId) return { demote: false, reason: 'no-device' };
  if (String(localDeviceId) === String(markerDeviceId)) return { demote: false, reason: 'this-device' };
  return { demote: true, reason: 'other-device' };
}

/**
 * כל מכשיר שולח רישום, תיקון ומחיקה.
 * אם בענן יש שמירה חדשה יותר, היא נשארת. עותק ישן לא דורס אותה.
 * ההעלאה המפורשת (replace) מחליפה את השורה כמו שהיא.
 */
export function planAppendOnlyPush({ collection, replace } = {}) {
  if (replace === true) return { send: true, reason: 'replace' };
  if (!PRODUCTION_HISTORY_COLLECTIONS.includes(collection)) return { send: true, reason: 'catalog' };
  return { send: true, reason: 'any-device' };
}

/** העלאה חוזרת של רישום מהיומיים האחרונים, פעם אחת בכל מכשיר. */
export const PRODUCTION_REPUSH_VERSION = 1;

export function planRecentProductionRepush({
  version = 0,
  neededVersion = PRODUCTION_REPUSH_VERSION,
} = {}) {
  if ((Number(version) || 0) >= Number(neededVersion)) return { push: false };
  return { push: true };
}

/**
 * חלון משיכה לרישום של היום.
 * מתחיל 3 שעות לפני חצות המקומית, כדי לתפוס אפייה מוקדמת
 * בלי למשוך שוב את כל ההיסטוריה שהועלתה אתמול.
 */
export function recentProductionPullSince(now = new Date()) {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), -3, 0, 0, 0);
  return start.toISOString();
}

/** תאריך מקומי בפורמט YYYY-MM-DD. */
export function localISODate(now = new Date()) {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * רישום של היום עולה שוב גם אם כבר סומן כנשלח.
 * רישום של אתמול עולה רק אם מעולם לא קושר לענן — כדי שמחשב עם עותק ישן לא ידרוס.
 */
export function shouldRepushRecentProductionRow({ date, today, floor, hasSyncId } = {}) {
  const day = String(date || '');
  if (day && floor && day < floor) return false;
  if (day && today && day < today && hasSyncId) return false;
  return true;
}

/** אתמול בתאריך מקומי — רישום מהיום ומהלילה הקודם עולה שוב. */
export function recentProductionDateFloor(now = new Date()) {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  const y = start.getFullYear();
  const m = String(start.getMonth() + 1).padStart(2, '0');
  const d = String(start.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * חותמת שנכתבת לענן רק אחרי שהוחלט לשלוח.
 * שעון איטי בטלפון משאיר את השורה מאחורי סמן המשיכה של המחשב,
 * והמחשב לא שואל עליה שוב.
 */
export function cloudUpdatedAtForSentHistory(collection, serverNowIso, rowUpdatedAt) {
  if (!PRODUCTION_HISTORY_COLLECTIONS.includes(collection)) return rowUpdatedAt || serverNowIso || null;
  return serverNowIso || rowUpdatedAt || null;
}

function normLabel(value) {
  return String(value || '')
    .replace(/["'״׳“”‘’]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLocaleLowerCase('he');
}

function sameRecordId(a, b) {
  if (a == null || b == null || a === '' || b === '') return false;
  if (String(a) === String(b)) return true;
  const na = Number(a);
  const nb = Number(b);
  return Number.isFinite(na) && Number.isFinite(nb) && na === nb;
}

/**
 * מקשר שורת ייצור למוצר המקומי לפי שם, כשמזהה המספר מהאייפון
 * לא תואם את המספר במחשב.
 * שם אחד ברור מנצח. שני מוצרים באותו שם בלי קטגוריה מתאימה — לא מנחשים.
 */
export function pickProductionProductId(products, { productId, productName, categoryName } = {}) {
  const list = Array.isArray(products) ? products : [];
  const byId = list.find((product) => sameRecordId(product?.id, productId)) || null;
  const name = normLabel(productName);
  if (!name) return byId ? byId.id : (productId ?? null);
  if (byId && normLabel(byId.name) === name) return byId.id;
  const named = list.filter((product) => normLabel(product?.name) === name);
  const cat = normLabel(categoryName);
  const inCat = cat ? named.filter((product) => normLabel(product?.categoryName) === cat) : [];
  if (inCat.length === 1) return inCat[0].id;
  if (named.length === 1) return named[0].id;
  return byId ? byId.id : (productId ?? null);
}

/**
 * שורת ייצור עם שם מוצר נספרת גם אם המזהה שעליה הוא מספר ממכשיר אחר.
 * בלי שם, או בלי מוצר מקומי אחד ברור — השורה נשארת כמו שהיא.
 */
export function entriesWithLocalProducts(entries, products) {
  return (Array.isArray(entries) ? entries : []).map((entry) => {
    if (!entry || typeof entry !== 'object') return entry;
    const nextId = pickProductionProductId(products, {
      productId: entry.productId,
      productName: entry.productName,
      categoryName: entry.categoryName,
    });
    if (nextId == null || nextId === '' || sameRecordId(nextId, entry.productId)) return entry;
    const known = (Array.isArray(products) ? products : []).some((product) => sameRecordId(product?.id, nextId));
    if (!known) return entry;
    return { ...entry, productId: nextId };
  });
}

/** סימן בענן שההעלאה החד-פעמית הסתיימה. מסונכרן, בניגוד לדגל המקומי. */
export const CLOUD_CUTOVER_KEY = 'cloudCutover';

export function cloudCutoverMarkerPresent(value) {
  return !!(value && typeof value === 'object' && value.at);
}

/**
 * מכשיר שאינו מכשיר הגיבוי עובר למשיכה בלבד אחרי שהסימן הופיע.
 * מכשיר הגיבוי לא משנה את הדגלים מכאן.
 */
export function planAdoptCloudFirst({ cutoverDevice, cloudFirst, markerPresent } = {}) {
  if (cutoverDevice === true) return { adopt: false, reason: 'cutover-device' };
  if (markerPresent === true && cloudFirst !== true) return { adopt: true, reason: 'marker' };
  return { adopt: false, reason: cloudFirst === true ? 'already-on' : 'waiting' };
}

/**
 * מכשיר שנפתח אחרי המעבר מוריד את כל הענן פעם אחת, ולא שולח את העותק הישן שלו.
 * מכשיר הגיבוי לא נכנס לכאן.
 */
export function planCloudJoin({ cloudFirst, cutoverDevice, joinPullDone } = {}) {
  if (cloudFirst !== true || cutoverDevice === true || joinPullDone === true) {
    return { pullFull: false, dropQueue: false };
  }
  return { pullFull: true, dropQueue: true };
}

/** סימן בענן אחרי שחזור JSON — מכשירים אחרים מחליפים את העותק הישן מהענן. */
export const CLOUD_RESTORE_KEY = 'cloudRestore';
export const CLOUD_RESTORE_PULL_VERSION = 5;

export function cloudRestoreMarkerPresent(value) {
  return !!(value && typeof value === 'object' && value.at);
}

/**
 * אחרי שחזור: מכשיר אחר לא שולח את העותק הישן. הוא מושך את הענן ומנקה עודפים.
 * מכשיר השחזור עצמו רק מסמן שכבר עודכן.
 * בלי סימן בענן — גרסת משיכה חדשה מריצה את אותו צעד פעם אחת (השחזור מגיבוי 9.11).
 */
export function planRestoreJoin({
  restorePullVersion = 0,
  neededVersion = CLOUD_RESTORE_PULL_VERSION,
  restoreMarkerAt = '',
  appliedRestoreAt = '',
  localDeviceId = '',
  restoreDeviceId = '',
} = {}) {
  const source = restoreDeviceId && localDeviceId
    && String(restoreDeviceId) === String(localDeviceId);
  if (source) {
    return {
      join: false,
      stamp: Number(restorePullVersion || 0) < Number(neededVersion || 0),
      dropQueue: false,
      reason: 'source-device',
    };
  }
  if (Number(restorePullVersion || 0) < Number(neededVersion || 0)) {
    return { join: true, stamp: false, dropQueue: true, reason: 'version' };
  }
  if (restoreMarkerAt && (!appliedRestoreAt || Date.parse(restoreMarkerAt) > Date.parse(appliedRestoreAt))) {
    return { join: true, stamp: false, dropQueue: true, reason: 'marker' };
  }
  return { join: false, stamp: false, dropQueue: false, reason: 'done' };
}

function isEmptyValue(value) {
  return value == null || value === '';
}

/**
 * שדה ריק מהמכשיר לא מוחק ערך שכבר שמור בענן.
 * בשאר השדות, החותמת החדשה יותר מנצחת.
 */
export function mergeCatalogRecord(remote, incoming, { remoteUpdatedAt, incomingUpdatedAt, incomingWins = false } = {}) {
  const base = remote && typeof remote === 'object' ? { ...remote } : {};
  const next = incoming && typeof incoming === 'object' ? incoming : {};
  const incomingNewer = incomingWins || Date.parse(incomingUpdatedAt) > Date.parse(remoteUpdatedAt);
  const merged = { ...base };

  for (const [key, value] of Object.entries(next)) {
    if (META_KEYS.has(key)) continue;
    if (isEmptyValue(value) && !isEmptyValue(base[key])) continue;
    if (!incomingNewer && key in base && !isEmptyValue(base[key])) continue;
    merged[key] = value;
  }
  merged.updatedAt = incomingNewer ? incomingUpdatedAt : (remoteUpdatedAt || incomingUpdatedAt);
  return merged;
}

/**
 * מה לעשות עם שמירה מקומית.
 * online: שולחים לענן (או דוחים דריסה).
 * offline: נכנס לתור, והענן נשאר המקור עד שהשליחה מצליחה.
 */
export function planCloudFirstWrite({
  online,
  collection,
  remoteExists = false,
  remoteUpdatedAt = null,
  incomingUpdatedAt = null,
  remote = null,
  incoming = null,
} = {}) {
  if (!online) {
    return { action: 'queue', reason: 'offline' };
  }

  if (isAppendOnlyCollection(collection) && remoteExists) {
    const incomingMs = Date.parse(incomingUpdatedAt);
    const remoteMs = Date.parse(remoteUpdatedAt);
    // בלי חותמת זו לא "שורה ישנה". רישום ייצור נשמר בלי updatedAt, ואסור לדלג עליו.
    if (!Number.isFinite(incomingMs)) {
      return {
        action: 'merge',
        reason: 'append-only-unstamped',
        row: mergeCatalogRecord(remote, incoming, {
          remoteUpdatedAt,
          incomingUpdatedAt: remoteUpdatedAt,
          incomingWins: true,
        }),
      };
    }
    if (Number.isFinite(remoteMs) && incomingMs <= remoteMs) {
      return { action: 'keep-remote', reason: 'append-only-older' };
    }
  }

  if (remoteExists) {
    return {
      action: 'merge',
      reason: 'catalog-field-merge',
      row: mergeCatalogRecord(remote, incoming, { remoteUpdatedAt, incomingUpdatedAt }),
    };
  }

  return { action: 'push', reason: 'new-row', row: incoming };
}

/**
 * לפני שליחה לענן: לא לדרוס רשומה חדשה יותר, ולא למחוק שדה מלא עם ערך ריק.
 * בלי רשומה בענן — שולחים כמו שהיא.
 */
export function applyCloudFirstToCloudRow(collection, localCloudRow, remoteCloudRow) {
  if (!localCloudRow) return { send: false, cloudRow: null };
  if (localCloudRow.deleted_at) return { send: true, cloudRow: localCloudRow };
  if (!remoteCloudRow || remoteCloudRow.deleted_at) {
    return { send: true, cloudRow: localCloudRow };
  }
  const plan = planCloudFirstWrite({
    online: true,
    collection,
    remoteExists: true,
    remoteUpdatedAt: remoteCloudRow.updated_at,
    incomingUpdatedAt: localCloudRow.updated_at,
    remote: remoteCloudRow.payload || {},
    incoming: localCloudRow.payload || {},
  });
  if (plan.action === 'keep-remote') return { send: false, cloudRow: null };
  if (plan.action === 'merge' && plan.row) {
    const { updatedAt, ...payload } = plan.row;
    return {
      send: true,
      cloudRow: {
        ...localCloudRow,
        payload,
        updated_at: updatedAt || localCloudRow.updated_at,
      },
    };
  }
  return { send: true, cloudRow: localCloudRow };
}
