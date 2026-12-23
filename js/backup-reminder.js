/** תזכורת בבית כשאין גיבוי בענן כבר יומיים. קוראת בלבד; הגיבוי עצמו נשאר ב-backup-service.js. */
import { getSupabaseBackupConfig, isPrimaryBackupDevice } from './supabase-backup.js?v=770';
import { getCurrentUserRole, isCurrentUserReadOnly } from './auth.js?v=770';
import { canAccessBackupFull } from './permissions.js?v=770';
import { showToast } from './utils.js?v=770';

const DAY = 86400000;
export const BACKUP_REMINDER_DAYS = 2;

/** null = אין מה להזכיר. מכשיר שאינו «ראשי» לא מעלה גיבויים, ולכן לא מזכירים בו */
export function backupReminder(cfg, now = Date.now()) {
  if (!cfg || !isPrimaryBackupDevice(cfg)) return null;
  const last = Date.parse(cfg.lastSyncAt || '');
  // מכשיר חדש: מחכים לגיבוי הראשון, אלא אם הוא כבר נכשל
  if (!Number.isFinite(last)) return cfg.lastSyncError ? { days: null } : null;
  const days = Math.floor((now - last) / DAY);
  return days >= BACKUP_REMINDER_DAYS ? { days } : null;
}

export function backupReminderHTML(info) {
  return `<div class="card home-backup-alert" role="status">
    <span><b>${info.days == null ? 'הגיבוי לענן לא הצליח' : `אין גיבוי בענן כבר ${info.days} ימים`}</b><small>צריך אינטרנט. לוקח כמה שניות</small></span>
    <button type="button" class="btn btn-primary btn-sm" data-backup-now>גבה עכשיו</button>
  </div>`;
}

let waited = false;

/**
 * אחרי כמה ימים שהאפליקציה סגורה, הגיבוי האוטומטי רץ לבד בפתיחה.
 * לכן נותנים לו זמן, ומזכירים רק אם עדיין אין גיבוי.
 */
export async function showBackupReminder(slot, { waitMs = 20000 } = {}) {
  if (!slot || !canAccessBackupFull(getCurrentUserRole()) || isCurrentUserReadOnly()) return;
  let info = backupReminder(await getSupabaseBackupConfig());
  if (!info) return;
  if (!waited) {
    await new Promise((r) => { setTimeout(r, waitMs); });
    waited = true;
    info = backupReminder(await getSupabaseBackupConfig());
  }
  if (!info || !slot.isConnected) return;
  slot.innerHTML = backupReminderHTML(info);
  slot.querySelector('[data-backup-now]').addEventListener('click', async (e) => {
    e.target.disabled = true;
    e.target.textContent = 'מגבה…';
    try {
      const { runBackup } = await import('./backup-service.js?v=770');
      const result = await runBackup({ kind: 'auto' });
      if (!result.supabase) throw new Error(result.supabaseError || 'השמירה בענן כבויה. לבדוק במסך «גיבוי ושחזור»');
      slot.innerHTML = '';
      showToast('✓ הגיבוי עלה לענן');
    } catch (err) {
      e.target.disabled = false;
      e.target.textContent = 'נסה שוב';
      showToast(`לא הצליח: ${err.message || 'שגיאה'}`);
    }
  });
}
