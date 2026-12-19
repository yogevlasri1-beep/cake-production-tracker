import { getSupabaseBackupConfig, normalizeSupabaseUrl, buildSupabaseRestUrl } from './supabase-backup.js?v=692';
import { ValidationError } from './validators.js?v=692';
import { fetchWithTimeout, AUTH_FETCH_TIMEOUT_MS } from './fetch-timeout.js?v=692';

const SESSION_KEY = 'authSession';
const REFRESH_SKEW_MS = 60_000;

export const AUTH_RECONNECT_MESSAGE = 'הסנכרון מושבת, יש להתחבר מחדש';
export const AUTH_OFFLINE_MESSAGE = 'אין חיבור';

export const USER_ROLES = ['production', 'quality', 'manager', 'admin'];

const USER_ROLE_LABELS = {
  production: 'ייצור',
  quality: 'איכות',
  manager: 'מנהל',
  admin: 'מנהל מערכת',
};

const USER_STATUS_LABELS = {
  pending: 'ממתין לאישור',
  active: 'פעיל',
  rejected: 'נדחה',
};

function buildAuthUrl(baseUrl, path) {
  const base = normalizeSupabaseUrl(baseUrl);
  if (!base) return '';
  const suffix = path.startsWith('/') ? path : `/${path}`;
  return `${base}/auth/v1${suffix}`;
}

function getStoredSession() {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function saveSession(session) {
  localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  return session;
}

function clearSession() {
  localStorage.removeItem(SESSION_KEY);
}

function toSession(tokenResponse) {
  const expiresInSec = tokenResponse.expires_in ?? 3600;
  return {
    access_token: tokenResponse.access_token,
    refresh_token: tokenResponse.refresh_token,
    expires_at: Date.now() + expiresInSec * 1000,
    user: tokenResponse.user ? { id: tokenResponse.user.id, email: tokenResponse.user.email } : null,
  };
}

async function fetchProfile(cfg, session) {
  if (!cfg.supabaseUrl || !cfg.anonKey || !session?.access_token || !session?.user?.id) return null;
  const base = `${buildSupabaseRestUrl(cfg.supabaseUrl, '/profiles')}?id=eq.${session.user.id}&select=role,display_name,status,email,workspace_access`;
  const get = (url) => fetchWithTimeout(url, {
    headers: {
      apikey: cfg.anonKey,
      Authorization: `Bearer ${session.access_token}`,
    },
  }, AUTH_FETCH_TIMEOUT_MS);
  try {
    let res = await get(`${base},read_only`);
    // לפני מיגרציית read_only — העמודה עוד לא קיימת
    if (res.status === 400) res = await get(base);
    if (!res.ok) return null;
    const rows = await res.json().catch(() => null);
    return Array.isArray(rows) && rows[0] ? rows[0] : null;
  } catch {
    return null;
  }
}

function statusDeniedMessage(status) {
  if (status === 'pending') {
    return 'החשבון ממתין לאישור מנהל. נסה שוב אחרי שיאשרו אותך בעמדת חשבונות.';
  }
  if (status === 'rejected') {
    return 'החשבון נדחה. פנה למנהל המערכת.';
  }
  return 'אין הרשאת כניסה לחשבון זה.';
}

async function attachProfile(cfg, session, { requireActive = false } = {}) {
  if (!session) return session;
  const profile = await fetchProfile(cfg, session);
  // בלי שורת profile / מיגרציה ישנה — מנהל פעיל, כדי לא לנעול את הבעלים
  const role = profile?.role || 'manager';
  const status = profile?.status || 'active';
  const next = saveSession({
    ...session,
    role,
    status,
    display_name: profile?.display_name || null,
    workspace_access: Array.isArray(profile?.workspace_access) ? profile.workspace_access : null,
    // בלי תשובה מהשרת — שומרים את הערך הקודם (לא הופכים צופה לכותב בגלל רשת)
    read_only: profile ? profile.read_only === true : session.read_only === true,
  });
  if (requireActive && status !== 'active') {
    clearSession();
    throw new ValidationError(statusDeniedMessage(status));
  }
  return next;
}

async function authFetch(cfg, path, body) {
  const url = buildAuthUrl(cfg.supabaseUrl, path);
  let res;
  try {
    res = await fetchWithTimeout(url, {
      method: 'POST',
      headers: {
        apikey: cfg.anonKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    }, AUTH_FETCH_TIMEOUT_MS);
  } catch (err) {
    if (isTransientAuthError(err)) {
      throw new ValidationError(AUTH_OFFLINE_MESSAGE);
    }
    throw err;
  }
  const json = await res.json().catch(() => null);
  if (!res.ok) {
    const detail = json?.error_description || json?.msg || json?.error || res.statusText;
    const mapped = detail === 'Invalid login credentials'
      ? 'אימייל או סיסמה שגויים'
      : detail === 'User already registered'
        ? 'האימייל כבר רשום במערכת'
        : /email not confirmed/i.test(String(detail || ''))
          ? 'האימייל עדיין לא אושר ב-Auth. מנהל: בעמדת חשבונות לחץ «פתח כניסה» (אחרי הרצת מיגרציית האישור), או אשר ב-Authentication → Users.'
          : detail || 'שגיאת התחברות';
    throw new ValidationError(mapped);
  }
  return json;
}

export async function signIn(email, password) {
  const cfg = await getSupabaseBackupConfig();
  if (!cfg.supabaseUrl || !cfg.anonKey) {
    throw new ValidationError('Supabase לא מוגדר');
  }
  const json = await authFetch(cfg, '/token?grant_type=password', {
    email: String(email || '').trim(),
    password: String(password || ''),
  });
  const session = saveSession(toSession(json));
  return attachProfile(cfg, session, { requireActive: true });
}

// ── התחברות עם Google (OAuth + PKCE) ─────────────────────────
// משתמש חדש נרשם כ«ממתין לאישור» (טריגר במסד) ולא רואה דאטה עד אישור בעמדת «חשבונות».

const PKCE_KEY = 'authPkceVerifier';
const PKCE_MAX_AGE_MS = 15 * 60_000;

function base64UrlEncode(bytes) {
  let bin = '';
  bytes.forEach((b) => { bin += String.fromCharCode(b); });
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function randomVerifier() {
  const bytes = new Uint8Array(48);
  crypto.getRandomValues(bytes);
  return base64UrlEncode(bytes);
}

async function pkceChallenge(verifier) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return base64UrlEncode(new Uint8Array(digest));
}

/** כתובת החזרה: אותו דף בלי פרמטרים (למשל https://yogevcakee.vercel.app/) */
export function oauthRedirectUrl(loc = location) {
  return `${loc.origin}${loc.pathname}`;
}

export function buildGoogleAuthorizeUrl(supabaseUrl, redirectTo, challenge) {
  const base = buildAuthUrl(supabaseUrl, '/authorize');
  if (!base) return '';
  const params = new URLSearchParams({
    provider: 'google',
    redirect_to: redirectTo,
    code_challenge: challenge,
    code_challenge_method: 's256',
  });
  return `${base}?${params.toString()}`;
}

/**
 * קורא תשובת OAuth מהכתובת. מחזיר null אם אין כאן חזרה מגוגל.
 * { code } או { error } — ו-cleanSearch: הפרמטרים שנשארים אחרי ניקוי.
 */
export function parseOAuthRedirect(search, hash, { hasVerifier = false } = {}) {
  const query = new URLSearchParams(String(search || '').replace(/^\?/, ''));
  const frag = new URLSearchParams(String(hash || '').replace(/^#/, ''));
  const errorRaw = query.get('error_description') || query.get('error')
    || frag.get('error_description') || frag.get('error');
  const code = query.get('code');
  if (!errorRaw && !(code && hasVerifier)) return null;
  ['code', 'error', 'error_code', 'error_description', 'state'].forEach((k) => query.delete(k));
  const cleanSearch = query.toString();
  const hashHadError = !!(frag.get('error') || frag.get('error_description'));
  if (errorRaw) {
    return { error: oauthErrorMessage(errorRaw), cleanSearch, clearHash: hashHadError };
  }
  return { code, cleanSearch, clearHash: false };
}

function oauthErrorMessage(raw) {
  const text = String(raw || '').replace(/\+/g, ' ');
  if (/signups? not allowed|signup.*disabled/i.test(text)) {
    return 'הרשמה חדשה סגורה כרגע. פנה למנהל.';
  }
  if (/access_denied|denied/i.test(text)) {
    return 'הכניסה עם Google בוטלה.';
  }
  return `הכניסה עם Google נכשלה: ${text}`;
}

/** מעביר את הדפדפן לגוגל. לא חוזר (הדף עוזב). */
export async function startGoogleSignIn() {
  const cfg = await getSupabaseBackupConfig();
  if (!cfg.supabaseUrl || !cfg.anonKey) {
    throw new ValidationError('Supabase לא מוגדר');
  }
  if (!globalThis.crypto?.subtle) {
    throw new ValidationError('הדפדפן לא תומך בכניסה עם Google — היכנס עם אימייל וסיסמה');
  }
  const verifier = randomVerifier();
  const challenge = await pkceChallenge(verifier);
  localStorage.setItem(PKCE_KEY, JSON.stringify({ verifier, at: Date.now() }));
  location.assign(buildGoogleAuthorizeUrl(cfg.supabaseUrl, oauthRedirectUrl(), challenge));
}

function takeStoredVerifier() {
  let stored = null;
  try {
    stored = JSON.parse(localStorage.getItem(PKCE_KEY) || 'null');
  } catch {
    stored = null;
  }
  return stored;
}

/**
 * בחזרה מגוגל: מחליף את הקוד ל-session ובודק שהחשבון פעיל.
 * מחזיר null (אין חזרה), { session } או { error }.
 */
export async function completeOAuthRedirect() {
  const stored = takeStoredVerifier();
  const fresh = stored?.verifier && Date.now() - Number(stored.at || 0) < PKCE_MAX_AGE_MS;
  const parsed = parseOAuthRedirect(location.search, location.hash, { hasVerifier: !!fresh });
  if (!parsed) return null;

  localStorage.removeItem(PKCE_KEY);
  history.replaceState(
    null,
    '',
    `${location.pathname}${parsed.cleanSearch ? `?${parsed.cleanSearch}` : ''}${parsed.clearHash ? '' : location.hash}`,
  );
  if (parsed.error) return { error: parsed.error };

  const cfg = await getSupabaseBackupConfig();
  if (!cfg.supabaseUrl || !cfg.anonKey) return { error: 'Supabase לא מוגדר' };
  try {
    const json = await authFetch(cfg, '/token?grant_type=pkce', {
      auth_code: parsed.code,
      code_verifier: stored.verifier,
    });
    const session = saveSession(toSession(json));
    return { session: await attachProfile(cfg, session, { requireActive: true }) };
  } catch (err) {
    return { error: err?.message || 'הכניסה עם Google נכשלה' };
  }
}

export async function signUp(email, password) {
  const cfg = await getSupabaseBackupConfig();
  if (!cfg.supabaseUrl || !cfg.anonKey) {
    throw new ValidationError('Supabase לא מוגדר');
  }
  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanPassword = String(password || '');
  if (!cleanEmail || !cleanPassword) {
    throw new ValidationError('יש למלא אימייל וסיסמה');
  }
  if (cleanEmail.includes('+')) {
    throw new ValidationError('אימייל עם + לא נתמך — השתמש בכתובת רגילה');
  }
  if (cleanPassword.length < 6) {
    throw new ValidationError('הסיסמה חייבת להכיל לפחות 6 תווים');
  }

  const json = await authFetch(cfg, '/signup', {
    email: cleanEmail,
    password: cleanPassword,
  });

  const tokenPayload = json?.access_token ? json : json?.session;
  // אם הפרויקט מחזיר session מיד — בודקים סטטוס ומוודאים שלא נכנסים לפני אישור
  if (tokenPayload?.access_token) {
    const session = saveSession(toSession(tokenPayload));
    try {
      await attachProfile(cfg, session, { requireActive: true });
      return { pending: false, session: getStoredSession() };
    } catch (err) {
      clearSession();
      if (err instanceof ValidationError) {
        return { pending: true, message: err.message };
      }
      throw err;
    }
  }

  return {
    pending: true,
    message: 'ההרשמה התקבלה. החשבון ממתין לאישור מנהל בעמדת חשבונות.',
  };
}

/**
 * יצירת משתמש Auth בלי להחליף את ה-session הנוכחי (למנהל שיוצר חשבון).
 * מחזיר { userId, email }.
 */
export async function registerAuthUser(email, password) {
  const cfg = await getSupabaseBackupConfig();
  if (!cfg.supabaseUrl || !cfg.anonKey) {
    throw new ValidationError('Supabase לא מוגדר');
  }
  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanPassword = String(password || '');
  if (!cleanEmail || !cleanPassword) {
    throw new ValidationError('יש למלא אימייל וסיסמה');
  }
  if (cleanEmail.includes('+')) {
    throw new ValidationError('אימייל עם + לא נתמך — השתמש בכתובת רגילה (למשל name@gmail.com)');
  }
  if (cleanPassword.length < 6) {
    throw new ValidationError('הסיסמה חייבת להכיל לפחות 6 תווים');
  }

  const json = await authFetch(cfg, '/signup', {
    email: cleanEmail,
    password: cleanPassword,
  });

  const user = json?.user || (json?.id ? json : null);
  const userId = user?.id || json?.id;
  if (!userId) {
    throw new ValidationError('יצירת המשתמש נכשלה — אין מזהה מהשרת');
  }
  return {
    userId,
    email: user?.email || cleanEmail,
  };
}

export async function signOut() {
  const session = getStoredSession();
  clearSession();
  if (!session?.access_token) return;
  try {
    const cfg = await getSupabaseBackupConfig();
    const url = buildAuthUrl(cfg.supabaseUrl, '/logout');
    if (url) {
      await fetchWithTimeout(url, {
        method: 'POST',
        headers: {
          apikey: cfg.anonKey,
          Authorization: `Bearer ${session.access_token}`,
        },
      }, AUTH_FETCH_TIMEOUT_MS);
    }
  } catch {
    /* best-effort — local session already cleared */
  }
}

export { getStoredSession };

export function isTransientAuthError(err) {
  if (err?.kind === 'network' || err?.name === 'AbortError') return true;
  const raw = String(err?.message || err || '');
  return /failed to fetch|networkerror|net::|offline|timeout|econnrefused|load failed|abort/i.test(raw)
    || (typeof navigator !== 'undefined' && navigator.onLine === false && /fetch|network/i.test(raw));
}

/** פענוח exp מגוף ה-JWT בלי אימות חתימה. מחזיר ms או null. */
export function jwtExpiryMs(accessToken) {
  try {
    const parts = String(accessToken || '').split('.');
    if (parts.length < 2) return null;
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
    const payload = JSON.parse(atob(padded));
    const exp = Number(payload?.exp);
    return Number.isFinite(exp) && exp > 0 ? exp * 1000 : null;
  } catch {
    return null;
  }
}

export function sessionNeedsRefresh(session, now = Date.now()) {
  if (!session?.access_token) return true;
  const localExp = Number(session.expires_at);
  const jwtExp = jwtExpiryMs(session.access_token);
  const candidates = [localExp, jwtExp].filter((n) => Number.isFinite(n) && n > 0);
  if (!candidates.length) return true;
  return Math.min(...candidates) - REFRESH_SKEW_MS <= now;
}

let refreshInFlight = null;

async function postRefreshToken(session) {
  const cfg = await getSupabaseBackupConfig();
  if (!cfg.supabaseUrl || !cfg.anonKey || !session?.refresh_token) {
    clearSession();
    const err = new ValidationError(AUTH_RECONNECT_MESSAGE);
    err.kind = 'revoked';
    throw err;
  }
  const url = buildAuthUrl(cfg.supabaseUrl, '/token?grant_type=refresh_token');
  let res;
  try {
    res = await fetchWithTimeout(url, {
      method: 'POST',
      headers: {
        apikey: cfg.anonKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ refresh_token: session.refresh_token }),
    }, AUTH_FETCH_TIMEOUT_MS);
  } catch (err) {
    const wrapped = new Error(err?.message || 'Failed to fetch');
    wrapped.kind = 'network';
    throw wrapped;
  }
  const json = await res.json().catch(() => null);
  if (!res.ok) {
    if (res.status >= 500 || res.status === 408 || res.status === 429) {
      const err = new Error(json?.error_description || json?.msg || 'Failed to fetch');
      err.kind = 'network';
      throw err;
    }
    clearSession();
    const err = new ValidationError(AUTH_RECONNECT_MESSAGE);
    err.kind = 'revoked';
    throw err;
  }
  // 200 בלי JSON (למשל דף פורטל של Wi‑Fi) — זו רשת, לא ביטול טוקן
  if (!json) {
    const err = new Error('Failed to fetch');
    err.kind = 'network';
    throw err;
  }
  if (!json.access_token) {
    clearSession();
    const err = new ValidationError(AUTH_RECONNECT_MESSAGE);
    err.kind = 'revoked';
    throw err;
  }
  const refreshed = saveSession(toSession(json));
  try {
    return await attachProfile(cfg, refreshed, { requireActive: true });
  } catch (err) {
    if (isTransientAuthError(err)) return getStoredSession() || refreshed;
    throw err;
  }
}

/** רענון כפוי — גם אם expires_at המקומי עדיין בעתיד. בקשות מקבילות מתכנסות לניסיון אחד. */
export function forceRefreshSession() {
  if (!refreshInFlight) {
    refreshInFlight = (async () => {
      const session = getStoredSession();
      if (!session?.refresh_token) {
        clearSession();
        const err = new ValidationError(AUTH_RECONNECT_MESSAGE);
        err.kind = 'revoked';
        throw err;
      }
      return postRefreshToken(session);
    })().finally(() => {
      refreshInFlight = null;
    });
  }
  return refreshInFlight;
}

/** אפשר לפתוח מקומית גם כשה-JWT פג — בלי לחכות לסופהבייס. */
export function canOpenAppWithStoredSession(session, { allowStale = false, now = Date.now() } = {}) {
  if (!session?.access_token) return false;
  if (session.status !== undefined && session.status !== 'active') return false;
  if (!sessionNeedsRefresh(session, now)) return true;
  return allowStale === true;
}

export async function getValidSession({ allowStale = false } = {}) {
  const session = getStoredSession();
  if (!session?.access_token) return null;
  if (session.status !== undefined && session.status !== 'active') {
    clearSession();
    return null;
  }

  if (allowStale && sessionNeedsRefresh(session)) {
    forceRefreshSession().catch(() => {});
    return session;
  }

  if (!sessionNeedsRefresh(session)) {
    if (session.role !== undefined && session.status !== undefined) {
      return session;
    }
    const cfg = await getSupabaseBackupConfig();
    try {
      return await attachProfile(cfg, session, { requireActive: true });
    } catch (err) {
      if (isTransientAuthError(err)) return session;
      return null;
    }
  }

  try {
    return await forceRefreshSession();
  } catch (err) {
    if (isTransientAuthError(err)) {
      return session;
    }
    clearSession();
    return null;
  }
}

export function getCurrentUserEmail() {
  return getStoredSession()?.user?.email || null;
}

export function getCurrentUserRole() {
  return getStoredSession()?.role || 'manager';
}

export function getCurrentUserStatus() {
  return getStoredSession()?.status || 'active';
}

export function getCurrentUserDisplayName() {
  return getStoredSession()?.display_name || null;
}

/** «צפייה בלבד» — רואה הכל לפי העמדות שלו, לא שומר ולא שולח לענן */
export function isCurrentUserReadOnly() {
  return getStoredSession()?.read_only === true;
}

/** הרשאות עמדות מותאמות מהפרופיל (null = לפי תפקיד) */
export function getCurrentWorkspaceAccess() {
  const raw = getStoredSession()?.workspace_access;
  return Array.isArray(raw) ? raw : null;
}

export function userRoleLabel(role) {
  return USER_ROLE_LABELS[role] || USER_ROLE_LABELS.production;
}

export function userStatusLabel(status) {
  return USER_STATUS_LABELS[status] || status || '—';
}
