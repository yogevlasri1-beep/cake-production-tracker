/**
 * מעקב שגיאות — רושם שגיאות JavaScript מהמכשיר לטבלת client_errors ב-Supabase,
 * כדי שהמנהל יראה במסך המנהל מה נשבר באייפון במטבח.
 *
 * עקרונות:
 * - לעולם לא זורק שגיאה בעצמו ולא מפריע לאפליקציה.
 * - לא נוגע בדאטה, בסנכרון או בגיבויים. טבלה נפרדת, הוספה בלבד.
 * - שגיאה זהה נשלחת פעם אחת לכל הפעלה (עם מונה חזרות), ועד MAX_PER_SESSION שגיאות שונות.
 * - בלי רשת / בלי התחברות → נשמר בתור קטן ב-localStorage ונשלח אחר כך.
 */
import { APP_VERSION } from './version.js?v=606';

const QUEUE_KEY = 'yitzurClientErrorQueue';
const MAX_QUEUE = 30;
const MAX_PER_SESSION = 15;
const FLUSH_DELAY_MS = 3000;
const TABLE = 'client_errors';

const IGNORE_PATTERNS = [
  /ResizeObserver loop/i,
  /^Script error\.?$/i,
  /AbortError/i,
  /The operation was aborted/i,
  /Failed to fetch/i,
  /NetworkError when attempting to fetch/i,
  /Load failed$/i,
  /The network connection was lost/i,
  /cancelled$/i,
];

let installed = false;
let flushTimer = null;
let flushing = false;
let tableMissing = false;
const sessionSeen = new Map();

function clip(value, max) {
  if (value == null) return null;
  const s = String(value);
  return s.length > max ? s.slice(0, max) : s;
}

/** טקסט ההודעה מתוך כל סוג של שגיאה / סיבה */
export function errorMessageOf(err) {
  if (err == null) return '';
  if (typeof err === 'string') return err;
  if (err instanceof Error || typeof err.message === 'string') {
    const name = err.name && err.name !== 'Error' ? `${err.name}: ` : '';
    return `${name}${err.message || ''}`.trim();
  }
  try {
    return JSON.stringify(err);
  } catch {
    return String(err);
  }
}

/** שגיאות רעש (רשת, ביטול, דפדפן) שלא מעידות על באג באפליקציה */
export function shouldIgnoreClientError(message) {
  const m = String(message || '').trim();
  if (!m) return true;
  return IGNORE_PATTERNS.some((re) => re.test(m));
}

/** מפתח לזיהוי שגיאה זהה: הודעה + השורה הראשונה של ה-stack */
export function clientErrorFingerprint(message, stack) {
  const firstFrame = String(stack || '')
    .split('\n')
    .map((l) => l.trim())
    .find((l) => l && /(\bat\s|@)/.test(l) && !l.includes(String(message || '').slice(0, 30) || '\u0000')) || '';
  return `${String(message || '').slice(0, 300)}|${firstFrame.replace(/\?v=\d+/g, '').slice(0, 200)}`;
}

/** בונה שורה לטבלה (בלי user_id — נקבע בשרת לפי ההתחברות) */
export function buildClientErrorRow({ message, stack, kind, screen, url, userAgent, deviceId, userEmail, occurredAt, repeatCount }) {
  return {
    message: clip(message || 'שגיאה לא ידועה', 2000),
    stack: clip(stack, 8000),
    kind: clip(kind || 'error', 40),
    app_version: clip(APP_VERSION, 40),
    screen: clip(screen, 200),
    url: clip(url, 1000),
    user_agent: clip(userAgent, 500),
    device_id: clip(deviceId, 100),
    user_email: clip(userEmail, 200),
    occurred_at: occurredAt || new Date().toISOString(),
    repeat_count: Math.max(1, Math.min(10000, Number(repeatCount) || 1)),
  };
}

function readQueue() {
  try {
    const q = JSON.parse(localStorage.getItem(QUEUE_KEY) || '[]');
    return Array.isArray(q) ? q : [];
  } catch {
    return [];
  }
}

function writeQueue(q) {
  try {
    localStorage.setItem(QUEUE_KEY, JSON.stringify(q.slice(-MAX_QUEUE)));
  } catch {
    /* אחסון מלא — מוותרים בשקט */
  }
}

function currentScreen() {
  try {
    const active = document.querySelector('.nav-item.active, .tab-btn.active, [aria-current="page"]');
    const label = active?.textContent?.trim();
    return [location.hash || '', label || ''].filter(Boolean).join(' ') || null;
  } catch {
    return null;
  }
}

function scheduleFlush(delay = FLUSH_DELAY_MS) {
  if (flushTimer) clearTimeout(flushTimer);
  flushTimer = setTimeout(() => {
    flushTimer = null;
    flushClientErrors().catch(() => {});
  }, delay);
}

/**
 * רישום שגיאה ידני או אוטומטי. בטוח לקריאה מכל מקום.
 * @param {unknown} err
 * @param {{ kind?: string, context?: string }} [opts]
 */
export function reportClientError(err, opts = {}) {
  try {
    const message = errorMessageOf(err) + (opts.context ? ` [${opts.context}]` : '');
    if (shouldIgnoreClientError(errorMessageOf(err))) return false;
    const stack = err && typeof err === 'object' ? err.stack : null;
    const fp = clientErrorFingerprint(message, stack);

    const queue = readQueue();
    if (sessionSeen.has(fp)) {
      sessionSeen.set(fp, sessionSeen.get(fp) + 1);
      const queued = queue.find((r) => r.fp === fp);
      if (queued) {
        queued.row.repeat_count = Math.min(10000, (queued.row.repeat_count || 1) + 1);
        writeQueue(queue);
      }
      return false;
    }
    if (sessionSeen.size >= MAX_PER_SESSION) return false;
    sessionSeen.set(fp, 1);

    const row = buildClientErrorRow({
      message,
      stack,
      kind: opts.kind,
      screen: currentScreen(),
      url: typeof location !== 'undefined' ? location.href.split('#')[0] : null,
      userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : null,
    });
    queue.push({ fp, row });
    writeQueue(queue);
    scheduleFlush();
    return true;
  } catch {
    return false;
  }
}

async function getRestContext() {
  const [{ getSupabaseBackupConfig, buildSupabaseRestUrl, buildSupabaseHeaders, resolveSupabaseUserAccessToken, getOrCreateDeviceId }, auth] =
    await Promise.all([import('./supabase-backup.js?v=606'), import('./auth.js?v=606')]);
  const cfg = await getSupabaseBackupConfig();
  const accessToken = await resolveSupabaseUserAccessToken();
  if (!cfg?.supabaseUrl || !cfg?.anonKey || !accessToken) return null;
  let deviceId = null;
  try { deviceId = await getOrCreateDeviceId(); } catch { /* לא קריטי */ }
  return {
    url: buildSupabaseRestUrl(cfg.supabaseUrl, `/${TABLE}`),
    headers: (extra = {}) => buildSupabaseHeaders(cfg.anonKey, { accessToken, ...extra }),
    deviceId,
    email: auth.getCurrentUserEmail?.() || null,
  };
}

/** שולח את התור לענן. מחזיר כמה נשלחו. */
export async function flushClientErrors() {
  if (flushing || tableMissing) return 0;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return 0;
  const queue = readQueue();
  if (!queue.length) return 0;
  flushing = true;
  try {
    const ctx = await getRestContext();
    if (!ctx) return 0;
    const rows = queue.map(({ row }) => ({
      ...row,
      device_id: row.device_id || clip(ctx.deviceId, 100),
      user_email: row.user_email || clip(ctx.email, 200),
    }));
    const res = await fetch(ctx.url, {
      method: 'POST',
      headers: ctx.headers({ Prefer: 'return=minimal' }),
      body: JSON.stringify(rows),
    });
    if (res.status === 404) {
      tableMissing = true; // המיגרציה עוד לא הוחלה — נשאר בתור, לא מנסים שוב בהפעלה הזו
      return 0;
    }
    if (!res.ok) return 0;
    const sent = new Set(queue.map((q) => q.fp));
    writeQueue(readQueue().filter((q) => !sent.has(q.fp)));
    return rows.length;
  } catch {
    return 0;
  } finally {
    flushing = false;
  }
}

/** שגיאות אחרונות לתצוגה במסך המנהל */
export async function listRecentClientErrors({ days = 14, limit = 300 } = {}) {
  const ctx = await getRestContext();
  if (!ctx) return { ok: false, reason: 'not-signed-in', rows: [] };
  const since = new Date(Date.now() - days * 86400000).toISOString();
  const qs = `?select=id,created_at,occurred_at,user_email,app_version,screen,kind,message,stack,user_agent,device_id,repeat_count`
    + `&created_at=gte.${encodeURIComponent(since)}&order=created_at.desc&limit=${limit}`;
  const res = await fetch(ctx.url + qs, { headers: ctx.headers() });
  if (res.status === 404) return { ok: false, reason: 'table-missing', rows: [] };
  if (!res.ok) return { ok: false, reason: `http-${res.status}`, rows: [] };
  return { ok: true, rows: await res.json() };
}

/** מקבץ שגיאות זהות לשורה אחת: כמה פעמים, מתי לאחרונה, באילו גרסאות ומכשירים */
export function groupClientErrors(rows) {
  const groups = new Map();
  for (const r of rows || []) {
    const key = clientErrorFingerprint(r.message, r.stack);
    let g = groups.get(key);
    if (!g) {
      g = { message: r.message, stack: r.stack, kind: r.kind, count: 0, lastAt: r.created_at, firstAt: r.created_at,
        versions: new Set(), users: new Set(), devices: new Set(), screens: new Set(), userAgents: new Set() };
      groups.set(key, g);
    }
    g.count += Number(r.repeat_count) || 1;
    if (r.created_at > g.lastAt) g.lastAt = r.created_at;
    if (r.created_at < g.firstAt) g.firstAt = r.created_at;
    if (r.app_version) g.versions.add(r.app_version);
    if (r.user_email) g.users.add(r.user_email);
    if (r.device_id) g.devices.add(r.device_id);
    if (r.screen) g.screens.add(r.screen);
    if (r.user_agent) g.userAgents.add(r.user_agent);
  }
  return [...groups.values()].sort((a, b) => String(b.lastAt).localeCompare(String(a.lastAt)));
}

/** מתקין את ההאזנה לשגיאות. קורא פעם אחת בעליית האפליקציה. */
export function installErrorReporter() {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  window.addEventListener('error', (event) => {
    reportClientError(event?.error || event?.message, { kind: 'error' });
  });
  window.addEventListener('unhandledrejection', (event) => {
    reportClientError(event?.reason, { kind: 'promise' });
  });
  window.addEventListener('online', () => scheduleFlush(1000));
  scheduleFlush(15000); // שליחת מה שנשאר בתור מהפעלה קודמת
}
