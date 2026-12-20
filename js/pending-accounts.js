// התראה למנהל: כמה חשבונות ממתינים לאישור — מספר אדום על ☰ ושורה ב«חשבונות» בתפריט.
// קריאה בלבד (GET ל-profiles). מופיע רק למי שמנהל חשבונות.

import { getSupabaseBackupConfig, buildSupabaseRestUrl } from './supabase-backup.js?v=717';
import { getValidSession, getCurrentUserRole } from './auth.js?v=717';
import { canManageAccounts } from './permissions.js?v=717';

const DEFAULT_HINT = 'יצירת חשבונות והרשאות עמדות';
const MIN_REFRESH_MS = 60 * 1000;
let lastFetchAt = 0;
let inFlight = null;

/** טקסט השורה ב«חשבונות» לפי מספר הממתינים. */
export function pendingAccountsHint(count) {
  const n = Number(count) || 0;
  if (n <= 0) return DEFAULT_HINT;
  return n === 1 ? 'עובד 1 ממתין לאישור' : `${n} עובדים ממתינים לאישור`;
}

/** מציג / מסתיר את המספר האדום. count=0 → הכל חוזר לרגיל. */
export function applyPendingAccountsBadge(count, root = document) {
  const n = Math.max(0, Number(count) || 0);
  const btn = root.getElementById?.('workspace-menu-btn');
  if (btn) {
    let badge = btn.querySelector('.menu-pending-badge');
    if (n > 0) {
      if (!badge) {
        badge = root.createElement('span');
        badge.className = 'menu-pending-badge';
        btn.appendChild(badge);
      }
      badge.textContent = n > 9 ? '9+' : String(n);
      btn.setAttribute('aria-label', `תפריט עמדות — ${pendingAccountsHint(n)}`);
    } else {
      badge?.remove();
      btn.setAttribute('aria-label', 'תפריט עמדות');
    }
  }
  const hint = root.querySelector?.('.workspace-menu-item[data-workspace="accounts"] .workspace-menu-hint');
  if (hint) {
    hint.textContent = pendingAccountsHint(n);
    hint.classList.toggle('workspace-menu-hint--alert', n > 0);
  }
}

async function fetchPendingAccountsCount() {
  const cfg = await getSupabaseBackupConfig();
  const session = await getValidSession();
  if (!cfg.supabaseUrl || !cfg.anonKey || !session?.access_token) return 0;
  const url = `${buildSupabaseRestUrl(cfg.supabaseUrl, '/profiles')}?status=eq.pending&select=id`;
  const res = await fetch(url, {
    headers: { apikey: cfg.anonKey, Authorization: `Bearer ${session.access_token}` },
  });
  if (!res.ok) return 0;
  const rows = await res.json().catch(() => []);
  return Array.isArray(rows) ? rows.length : 0;
}

/** בודק בענן ומעדכן את המספר. force=false → לא יותר מפעם בדקה. */
export async function refreshPendingAccountsBadge({ force = false } = {}) {
  if (!canManageAccounts(getCurrentUserRole())) {
    applyPendingAccountsBadge(0);
    return 0;
  }
  if (!force && Date.now() - lastFetchAt < MIN_REFRESH_MS) return null;
  if (inFlight) return inFlight;
  lastFetchAt = Date.now();
  inFlight = fetchPendingAccountsCount()
    .then((n) => {
      applyPendingAccountsBadge(n);
      return n;
    })
    .catch(() => null)
    .finally(() => { inFlight = null; });
  return inFlight;
}
