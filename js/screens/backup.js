import {
  getBackupStatus,
  runBackup,
  saveBackupSettings,
  chooseDefaultBackupFolder,
  keepOnlyLatestBackup,
  clearBackupLocation,
  listLocalSnapshots,
  listExternalBackupFiles,
  testSupabaseBackupConnection,
  saveSupabaseBackupConfig,
  uploadBackupToSupabase,
  getBackupHistory,
  formatBackupSummary,
  supportsBackupLocationPicker,
  confirmAndRestoreBackupFile,
  downloadLatestBackupFile,
  readLocalSnapshotForRestore,
  runRestoreToComputerAndCloud,
  toastAfterRestore,
  saveGoodRestorePoint,
  saveSafetySnapshot,
  readRestorePointData,
  backupKindLabel,
  formatCatalogHealth,
} from '../backup-service.js?v=762';
import { describeBackupRestorePreview, countBackupRuns, parseBackupFile } from '../backup.js?v=762';
import { describeDownloadMethod } from '../download.js?v=762';
import { showToast, escapeHtml } from '../utils.js?v=762';
import { openModal, closeModal } from '../modal.js?v=762';
import { APP_VERSION } from '../version.js?v=762';
import { forceAppUpdate, checkForAppUpdate, detectRemoteVersion, isStandaloneApp } from '../sw-register.js?v=762';
import { getCurrentUserEmail, getCurrentUserRole, userRoleLabel, signOut } from '../auth.js?v=762';
import { canAccessBackupFull } from '../permissions.js?v=762';
import { formatLiveSyncErrorForUi } from '../supabase-sync.js?v=762';
import { getSetting } from '../db.js?v=762';
import { CLOUD_CUTOVER_KEY, cloudCutoverMarkerPresent } from '../sync/cloud-first.js?v=762';
import { planSupplierLinkRepair, applySupplierLinkRepair } from '../repair-supplier-links.js?v=762';

function formatWhen(iso) {
  if (!iso) return '—';
  return new Date(iso).toLocaleString('he-IL');
}

function kindLabel(kind) {
  return backupKindLabel(kind);
}

function restorePointRowsHTML(points, btnClass) {
  if (!points?.length) return '';
  return `<div class="backup-snapshot-list">${points.map((p) => `
    <div class="backup-snapshot-item">
      <div class="backup-snapshot-info">
        <strong>${formatWhen(p.exportedAt)}</strong>
        <span class="backup-snapshot-meta">${escapeHtml(kindLabel(p.kind))} · ${escapeHtml(p.summary || '')} · ${p.source === 'supabase' ? 'ענן' : 'מכשיר'}</span>
      </div>
      <button type="button" class="btn btn-secondary btn-sm ${btnClass}"
        data-source="${escapeHtml(p.source || '')}"
        data-id="${escapeHtml(String(p.id || ''))}"
        data-local-id="${escapeHtml(String(p.localId || ''))}"
        data-kind="${escapeHtml(p.kind || '')}">שחזר</button>
    </div>`).join('')}
  </div>`;
}

const BACKUP_SECTIONS_KEY = 'backup-sections-open';

function getBackupOpenSections() {
  try {
    const raw = sessionStorage.getItem(BACKUP_SECTIONS_KEY);
    if (raw == null) return new Set();
    const parsed = JSON.parse(raw);
    return new Set(Array.isArray(parsed) ? parsed : []);
  } catch {
    return new Set();
  }
}

function setBackupSectionOpen(id, open) {
  const set = getBackupOpenSections();
  if (open) set.add(id);
  else set.delete(id);
  sessionStorage.setItem(BACKUP_SECTIONS_KEY, JSON.stringify([...set]));
}

function backupSectionHTML(id, title, bodyHTML, { extraClass = '' } = {}) {
  const open = getBackupOpenSections().has(id);
  return `
    <section class="card backup-section${open ? '' : ' is-collapsed'}${extraClass ? ` ${extraClass}` : ''}" data-backup-section="${id}">
      <button type="button" class="backup-section-header" aria-expanded="${open}">
        <span class="backup-section-title">${title}</span>
      </button>
      <div class="backup-section-body">
        ${bodyHTML}
      </div>
    </section>`;
}

function bindBackupSectionToggles(container) {
  container.querySelectorAll('.backup-section-header').forEach((btn) => {
    btn.addEventListener('click', () => {
      const section = btn.closest('.backup-section');
      const id = section?.dataset.backupSection;
      if (!id) return;
      const opening = section.classList.contains('is-collapsed');
      section.classList.toggle('is-collapsed', !opening);
      btn.setAttribute('aria-expanded', String(opening));
      setBackupSectionOpen(id, opening);
    });
  });
}

function unsupportedFolderMessage(status) {
  if (status.isNativeApp) return 'לא ניתן לפתוח תיקייה — נסה שוב';
  if (status.isIOS) {
    return 'באייפון: התקן את האפליקציה המקורית (npm run ios:setup) כדי לבחור תיקייה ב«קבצים». דפדפן Safari לא תומך בבחירת תיקייה.';
  }
  return 'פתח ב-Chrome על Mac/Windows לבחירת תיקייה, או התקן את האפליקציה המקורית.';
}

export async function renderBackup(container, { navigate, openFinance } = {}) {
  const status = await getBackupStatus();
  const {
    settings, snapshots, hasDefaultFolder, canWriteToFolder,
    supportsLocationPicker, isNativeApp, isIOS,
    supabaseConfig, supabaseConfigured, supabaseBackups, deviceId,
    backupScopeId, isPrimaryDevice, liveSync,
    restorePoints, catalogHealth, driftWarning, duplicateWarning, restoreModeWarning,
  } = status;
  const goodPoints = restorePoints?.goods || [];
  const safetyPoints = restorePoints?.safeties || [];
  const iosPwa = isIOS && !isNativeApp;

  const role = getCurrentUserRole();
  const accountBody = `
      <p class="form-hint">מחובר כ: <strong>${escapeHtml(getCurrentUserEmail() || '—')}</strong> · תפקיד: <strong>${escapeHtml(userRoleLabel(role))}</strong></p>
      <button type="button" class="btn btn-secondary btn-sm" id="account-sign-out" style="margin-top:8px">התנתק</button>`;

  if (!canAccessBackupFull(role)) {
    container.innerHTML = `
      <button type="button" class="btn btn-secondary btn-sm backup-back-btn" id="backup-back">← חזרה</button>
      ${backupSectionHTML('account', '👤 חשבון', accountBody)}
      <div class="card">
        <p class="form-hint">ניהול גיבוי ושחזור זמין למנהלים בלבד. אין הרשאה למסך זה.</p>
      </div>`;
    bindBackupSectionToggles(container);
    document.getElementById('backup-back')?.addEventListener('click', () => navigate?.('home'));
    document.getElementById('account-sign-out')?.addEventListener('click', async () => {
      if (!confirm('להתנתק מהחשבון?')) return;
      await signOut();
      location.reload();
    });
    return;
  }

  const ls = liveSync || {};
  const off = supabaseConfigured ? '' : 'disabled';
  const syncError = formatLiveSyncErrorForUi(ls);
  const syncTip = {
    pending: 'מנהל מאשר משתמשים בעמדת «חשבונות».', rls: 'מנהל מאשר משתמשים בעמדת «חשבונות».', auth: 'רענן את הדף והתחבר מחדש.',
  }[ls.lastErrorKind] || '';
  const lastBackup = [settings.lastManualAt, settings.lastAutoAt, supabaseConfig.lastSyncAt].filter(Boolean).sort().pop();
  const alerts = [
    syncError && `<strong>סנכרון:</strong> ${escapeHtml(syncError)} ${escapeHtml(syncTip)}`,
    supabaseConfig.lastSyncError && `<strong>גיבוי לענן:</strong> ${escapeHtml(supabaseConfig.lastSyncError)}`,
    restoreModeWarning && `<strong>מצב שחזור.</strong> ${escapeHtml(restoreModeWarning)}`,
    duplicateWarning && `<strong>התראת תקלה.</strong> ${escapeHtml(duplicateWarning)}`,
    driftWarning && escapeHtml(driftWarning),
    Math.abs(Number(ls.clockSkewMs) || 0) >= 60000
      && `⚠️ שעון המכשיר ${Number(ls.clockSkewMs) > 0 ? 'מאחר' : 'מקדים'} בכ-${Math.round(Math.abs(Number(ls.clockSkewMs)) / 60000)} דקות. כוון אותו בהגדרות המכשיר.`,
  ].filter(Boolean);
  const syncState = !supabaseConfigured ? 'לא מחובר לענן'
    : ls.online === false ? 'אין אינטרנט. עובדים מהמכשיר'
      : ls.pendingCount ? `${ls.pendingCount} שינויים מחכים לעלות`
        : syncError ? 'יש שגיאה' : ls.lastPushAt || ls.lastPullAt ? '✓ הכל בענן' : 'עוד לא סונכרן';

  const statusHTML = `
    <div class="card bk-status">
      <div><span>☁️ סנכרון</span><b class="${syncError || ls.pendingCount || ls.online === false ? 'is-warn' : ''}">${escapeHtml(syncState)}</b><small>עלה: ${formatWhen(ls.lastPushAt)}</small></div>
      <div><span>💾 גיבוי אחרון</span><b>${formatWhen(lastBackup)}</b><small>${escapeHtml(formatCatalogHealth(catalogHealth))}</small></div>
      <div><span>📱 גרסה</span><b>${APP_VERSION}</b><small id="backup-remote-version"></small></div>
    </div>
    ${alerts.length ? `<div class="card bk-alerts">${alerts.map((x) => `<p>${x}</p>`).join('')}</div>` : ''}`;

  // באייפון «גיבוי עכשיו» לא פותח חלון שיתוף; הקובץ בכפתור נפרד
  const tilesHTML = `
    <div class="bk-tiles">
      <button type="button" class="btn btn-primary" id="live-sync-now" ${off}>🔄 סנכרן עם הענן</button>
      <button type="button" class="btn btn-primary" id="${iosPwa ? 'supabase-sync-now' : 'backup-now-btn'}">💾 גיבוי עכשיו</button>
      <button type="button" class="btn btn-secondary" id="save-good-point-btn">⭐ שמור נקודה טובה</button>
      <button type="button" class="btn btn-secondary" id="${iosPwa ? 'backup-now-btn' : 'backup-share-btn'}">📤 גיבוי לקובץ</button>
      <button type="button" class="btn btn-secondary" id="backup-history-btn">📜 שחזור מגיבוי</button>
      <button type="button" class="btn btn-secondary" id="backup-export-tables">📊 הורד Excel</button>
    </div>
    <p class="form-hint bk-tiles-hint" id="save-good-point-status">«סנכרן» מעלה ומוריד שינויים. «נקודה טובה» היא גיבוי שלא נמחק, לשמור כשהכל נראה נכון.</p>`;

  const pointsBody = `
      <h4 class="bk-sub">⭐ נקודות טובות</h4>
      ${goodPoints.length ? restorePointRowsHTML(goodPoints, 'restore-good-point') : '<p class="report-empty">אין עדיין נקודה טובה</p>'}
      ${safetyPoints.length ? `<h4 class="bk-sub">צילום אוטומטי לפני פעולה מסוכנת</h4>${restorePointRowsHTML(safetyPoints.slice(0, 5), 'restore-good-point')}` : ''}
      <h4 class="bk-sub">📱 גיבוי שעל המכשיר</h4>
      ${snapshots.length ? `<div class="backup-snapshot-list">${snapshots.map((s) => `
            <div class="backup-snapshot-item">
              <div class="backup-snapshot-info">
                <strong>${formatWhen(s.createdAt)}</strong>
                <span class="backup-snapshot-meta">${kindLabel(s.kind)} · ${escapeHtml(s.summary)}</span>
              </div>
              <button type="button" class="btn btn-secondary btn-sm restore-local-backup" data-id="${s.id}">שחזר</button>
            </div>`).join('')}</div>` : '<p class="report-empty">אין עדיין גיבוי מקומי</p>'}
      <h4 class="bk-sub">📂 קובץ</h4>
      <div class="bk-row">
        <label class="btn btn-secondary btn-sm backup-file-label" for="backup-restore-file">שחזר מקובץ
          <input type="file" id="backup-restore-file" accept=".json,application/json">
        </label>
        ${snapshots.length ? '<button type="button" class="btn btn-secondary btn-sm" id="backup-redownload-btn">הורד שוב את האחרון</button>' : ''}
        <button type="button" class="btn btn-secondary btn-sm" id="prune-old-backups">🗑 מחק ישנים</button>
      </div>
      <details class="card" style="margin:10px 0 0;padding:10px 12px">
        <summary style="cursor:pointer;font-weight:600">כללי זהב — כדי שהנתונים לא יישברו</summary>
        <ol class="form-hint" style="margin:8px 0 0;padding-inline-start:1.2rem;line-height:1.55">
          <li>שחזור מקובץ JSON רק במחשב אחד. האייפון חייב להיות סגור לגמרי.</li>
          <li>אחרי שחזור: קודם «סנכרן עכשיו» במכשיר הישן. בלי «העלה שוב» ובלי «שחזר» שוב.</li>
          <li>אם מופיעה התראת כפילות — לא מתחילים תהליך חדש. סנכרון בלבד.</li>
          <li>האפליקציה חוסמת שחזור אם האייפון היה פעיל בדקה האחרונה, ועוצרת דחיפה ממנו בזמן השחזור.</li>
        </ol>
      </details>`;

  const checksBody = `
      <p class="form-hint">אם משהו שהזנת לא מופיע במכשיר אחר: הבדיקה מראה מה לא עלה, ומציעה לשלוח.</p>
      <div class="bk-row">
        <button type="button" class="btn btn-secondary btn-sm" id="live-sync-runs-check" ${off}>🔎 אצוות</button>
        <button type="button" class="btn btn-secondary btn-sm" id="live-sync-entries-check" ${off}>🔎 רישומי ייצור</button>
        <button type="button" class="btn btn-secondary btn-sm" id="live-sync-leftovers-check" ${off}>🔎 כל השאר</button>
      </div>
      <div id="live-sync-runs-result" class="form-hint"></div>
      <div id="live-sync-entries-result" class="form-hint"></div>
      <div id="live-sync-leftovers-result" class="form-hint"></div>
      ${ls.productionSelfCheck?.at ? `<p class="form-hint" style="margin:6px 0 0">בדיקה עצמית אחרונה: ${formatWhen(ls.productionSelfCheck.at)}${ls.productionSelfCheck.entriesQueued ? ` · נשלחו ${ls.productionSelfCheck.entriesQueued} רישומים שחסרו` : ' · הכול בענן ✓'}</p>` : ''}
`;

  const folderBody = `
      <p class="form-hint" style="margin-bottom:10px">
        ${hasDefaultFolder
          ? `תיקייה: <strong>${escapeHtml(settings.externalLocationLabel || 'נבחרה')}</strong>`
          : 'לחץ למטה — ייפתח «קבצים» לבחירת תיקייה. כל הגיבויים (ידני + אוטומטי) יישמרו שם.'}
      </p>
      ${hasDefaultFolder && canWriteToFolder ? `
        <p class="form-hint backup-folder-status">✓ גיבויים נשמרים אוטומטית לתיקייה זו</p>
      ` : ''}
      <button type="button" class="btn btn-primary btn-sm" id="choose-default-folder" style="width:100%;margin-bottom:8px">
        📁 ${hasDefaultFolder ? 'שנה תיקיית ברירת מחדל' : 'בחר תיקיית גיבוי לברירת מחדל'}
      </button>
      ${hasDefaultFolder ? `
        <button type="button" class="btn btn-secondary btn-sm" id="browse-backup-files" style="width:100%;margin-bottom:8px">
          📂 עיין בקבצי גיבוי בתיקייה
        </button>
        <button type="button" class="btn btn-secondary btn-sm" id="clear-backup-dir" style="width:100%">הסר תיקיית ברירת מחדל</button>
      ` : ''}
      ${!supportsLocationPicker ? `
        <p class="form-hint" style="margin-top:8px">${escapeHtml(unsupportedFolderMessage(status))}</p>
      ` : ''}
      ${isNativeApp ? `<p class="form-hint" style="margin-top:8px">אפליקציה מותקנת — בחירת תיקייה דרך «קבצים»</p>` : ''}`;

  const settingsBody = `
      <label class="backup-toggle-row">
        <span>גיבוי אוטומטי</span>
        <input type="checkbox" id="backup-auto-enabled" ${settings.autoEnabled ? 'checked' : ''}>
      </label>
      <div class="form-group">
        <label for="backup-auto-hours">תדירות</label>
        <select id="backup-auto-hours">
          ${[24, 12, 6, 3, 1].map((h) =>
            `<option value="${h}" ${Number(settings.autoIntervalHours) === h ? 'selected' : ''}>${h === 24 ? 'פעם ביום (24 שעות)' : `כל ${h} שעות`}</option>`
          ).join('')}
        </select>
      </div>
      <label class="backup-toggle-row">
        <span>המכשיר הזה מעלה גיבויים לענן (מכשיר ראשי)</span>
        <input type="checkbox" id="supabase-primary-device" ${isPrimaryDevice ? 'checked' : ''}>
      </label>
      <h4 class="bk-sub">📁 תיקייה לגיבויים</h4>
      ${folderBody}
      <h4 class="bk-sub">🔄 עדכון אפליקציה</h4>
      <div class="bk-row">
        <button type="button" class="btn btn-secondary btn-sm" id="check-app-update">בדוק עדכון</button>
        <button type="button" class="btn btn-secondary btn-sm" id="force-app-update">נקה מטמון ועדכן</button>
      </div>
      <h4 class="bk-sub">👤 חשבון</h4>
      ${accountBody}`;

  const cutoverMarker = await getSetting(CLOUD_CUTOVER_KEY);
  const cutoverDoneHere = liveSync?.cutoverDevice === true;
  const cutoverDoneElsewhere = cloudCutoverMarkerPresent(cutoverMarker) && !cutoverDoneHere;
  const cutoverStatus = cutoverDoneHere
    ? 'הספקים והמתכונים כבר עלו. אם באוקטובר במחשב חסרים מוצרים, לחץ שוב על «העלה שוב את תיעוד הייצור». רק באייפון הזה.'
    : cutoverDoneElsewhere
      ? 'הענן כבר עודכן מהאייפון. המחשב רק מקבל נתונים.'
      : '';
  const cloudCutoverBody = `
      <p class="form-hint" style="margin-bottom:10px;line-height:1.5">
        זה הצעד החד-פעמי. רק במכשיר שעליו שמרת את הגיבוי.
        לפני הלחיצה סגור את האפליקציה בכל שאר המכשירים, ואל תפתח אותם עד שההעלאה נגמרת.
        ההעלאה יכולה לקחת כמה דקות. אל תסגור את האפליקציה באמצע.
      </p>
      <button type="button" class="btn btn-primary" id="cloud-cutover-btn" style="width:100%" ${supabaseConfigured && !cutoverDoneHere && !cutoverDoneElsewhere ? '' : 'disabled'}>
        העלה את הנתונים של המכשיר הזה לענן
      </button>
      ${cutoverDoneHere ? `
        <button type="button" class="btn btn-primary" id="cloud-production-btn" style="width:100%;margin-top:8px" ${supabaseConfigured ? '' : 'disabled'}>
          העלה שוב את תיעוד הייצור
        </button>
        <p class="form-hint" style="margin-top:6px;line-height:1.5">רק מנות, ריצות ותיעוד תהליכים. לא נוגע בספקים ובמתכונים.</p>
      ` : ''}
      <p class="form-hint" id="cloud-cutover-status" style="margin-top:8px;line-height:1.5">${escapeHtml(cutoverStatus)}</p>`;

  const dangerOpsBody = `
      <p class="form-hint" style="line-height:1.5;margin-bottom:10px">
        הפעולות האלה יכולות לשבור נתונים. לפני כל אחת נשמר צילום ביטחון.
        אל תלחצו עליהן ביום רגיל.
      </p>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button type="button" class="btn btn-secondary btn-sm" id="live-sync-reseed" ${supabaseConfigured ? '' : 'disabled'}>
          העלה את כל הדאטה המקומית
        </button>
        <button type="button" class="btn btn-secondary btn-sm" id="live-sync-dedupe" ${supabaseConfigured ? '' : 'disabled'}>
          נקה כפילויות מקומיות
        </button>
        <button type="button" class="btn btn-danger btn-sm" id="live-sync-reset" ${supabaseConfigured ? '' : 'disabled'}>
          אפס מצב סנכרון
        </button>
        <button type="button" class="btn btn-danger btn-sm" id="wipe-cloud-btn" ${supabaseConfigured ? '' : 'disabled'}>
          רוקן את הענן
        </button>
      </div>
      <p class="form-hint" id="wipe-cloud-status" style="margin-top:8px;line-height:1.5"></p>`;

  // דברים שכמעט לא בשימוש. מחכים להחלטה של יוגב מה להסיר
  const advancedBody = `
      <h4 class="bk-sub">חיבור לענן</h4>
      <p class="form-hint">מכשיר: <code>${escapeHtml(deviceId || '—')}</code> · מטבח: <code>${escapeHtml(ls.kitchenId || backupScopeId || 'yitzur')}</code> · ירד: ${formatWhen(ls.lastPullAt)}</p>
      <div class="form-group">
        <label for="supabase-url">כתובת Supabase</label>
        <input type="url" id="supabase-url" placeholder="https://xxxx.supabase.co" value="${escapeHtml(supabaseConfig.supabaseUrl || '')}">
      </div>
      <div class="form-group">
        <label for="supabase-anon-key">מפתח anon / publishable</label>
        <input type="password" id="supabase-anon-key" value="${escapeHtml(supabaseConfig.anonKey || '')}" autocomplete="off">
      </div>
      <label class="backup-toggle-row">
        <span>שמירה אוטומטית של גיבויים בענן</span>
        <input type="checkbox" id="supabase-enabled" ${supabaseConfig.enabled !== false ? 'checked' : ''}>
      </label>
      <div class="bk-row">
        <button type="button" class="btn btn-secondary btn-sm" id="supabase-save-config">שמור הגדרות</button>
        <button type="button" class="btn btn-secondary btn-sm" id="supabase-test">בדוק חיבור</button>
      </div>
      <h4 class="bk-sub">אות בדיקה בין שני מכשירים</h4>
      <div class="bk-row">
        <button type="button" class="btn btn-secondary btn-sm" id="live-sync-probe-send" ${off}>שלח אות בדיקה</button>
        <button type="button" class="btn btn-secondary btn-sm" id="live-sync-probe-check" ${off}>בדוק אות מהענן</button>
      </div>
      <div id="live-sync-probe-status" class="form-hint"></div>
      <h4 class="bk-sub">העברת הנתונים לענן (חד-פעמי)</h4>
      ${cloudCutoverBody}
      <h4 class="bk-sub">תיקון קישורי ספקים</h4>
      <p class="form-hint">מחזיר ספק לחומרי גלם שנשארו בלי ספק, לפי שם. לא משנה מחירים ולא מוחק.</p>
      <button type="button" class="btn btn-secondary btn-sm" id="repair-supplier-links-btn">קשר ספקים לחומרים בלי ספק</button>
      <p class="form-hint" id="repair-supplier-links-status"></p>
      <h4 class="bk-sub">כספים</h4>
      <button type="button" class="btn btn-secondary btn-sm" id="open-finance-import">₪ ייבוא דוחות כספים</button>
      <h4 class="bk-sub">פעולות מסוכנות</h4>
      ${dangerOpsBody}`;

  container.innerHTML = `
    <div class="bk-screen">
      ${statusHTML}
      ${tilesHTML}
      ${backupSectionHTML('points', '⭐ נקודות טובות, גיבוי מקומי וקבצים', pointsBody)}
      ${backupSectionHTML('checks', '🔎 משהו לא מסתנכרן?', checksBody)}
      ${backupSectionHTML('settings', '⚙️ הגדרות', settingsBody)}
      ${backupSectionHTML('advanced', '🧰 מתקדם (לא לשימוש יומי)', advancedBody)}
    </div>`;

  bindBackupSectionToggles(container);

  document.getElementById('repair-supplier-links-btn')?.addEventListener('click', async () => {
    const btn = document.getElementById('repair-supplier-links-btn');
    const statusEl = document.getElementById('repair-supplier-links-status');
    const label = btn?.textContent;
    try {
      const { db } = await import('../db.js?v=762');
      const { getLiveSyncSettings } = await import('../supabase-sync.js?v=762');
      const live = await getLiveSyncSettings();
      if (live.enabled !== false) {
        showToast('כבה סנכרון חי ונסה שוב');
        if (statusEl) statusEl.textContent = 'סנכרון חי דלוק — לא נכתב כלום.';
        return;
      }
      const [materials, suppliers] = await Promise.all([
        db.rawMaterials.toArray(),
        db.suppliers.toArray(),
      ]);
      const plan = planSupplierLinkRepair(materials, suppliers);
      if (!plan.linkCount) {
        showToast('אין שורות לקשר');
        if (statusEl) statusEl.textContent = 'אין חומרים בלי ספק שתואמים לרשימה.';
        return;
      }
      if (!confirm(`לקשר ספק ל-${plan.linkCount} חומרי גלם לפי שם?\n\nלא ישנה מחירים ולא ימחק כלום.\nסנכרון חי חייב להישאר כבוי.`)) return;
      if (btn) { btn.disabled = true; btn.textContent = 'מקשר...'; }
      await saveSafetySnapshot('repair');
      const result = await applySupplierLinkRepair({ db, getLiveSyncSettings });
      if (!result.ok) {
        showToast(result.reason === 'live-sync-on' ? 'כבה סנכרון חי ונסה שוב' : 'התיקון לא רץ');
        return;
      }
      const msg = `קושרו ${result.linked} · עם ספק ${result.withSupplier} · בלי ספק ${result.noSupplier}`;
      showToast(msg);
      if (statusEl) statusEl.textContent = `${msg}. השאר סנכרון כבוי.`;
    } catch (err) {
      showToast(err.message || 'שגיאה בתיקון');
      if (statusEl) statusEl.textContent = err.message || 'שגיאה';
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = label; }
    }
  });

  document.getElementById('wipe-cloud-btn')?.addEventListener('click', async () => {
    const btn = document.getElementById('wipe-cloud-btn');
    const statusEl = document.getElementById('wipe-cloud-status');
    const label = btn?.textContent;
    try {
      const { getLiveSyncSettings, wipeKitchenCloudTables } = await import('../supabase-sync.js?v=762');
      const live = await getLiveSyncSettings();
      if (live.enabled !== false) {
        showToast('כבה סנכרון חי ונסה שוב');
        if (statusEl) statusEl.textContent = 'סנכרון חי דלוק — לא נמחק כלום.';
        return;
      }
      if (!confirm('לרוקן את כל נתוני הסנכרון בענן?\n\nהנתונים באייפון לא יימחקו.\nסנכרון חי חייב להישאר כבוי.')) return;
      if (!confirm('אישור שני: למחוק את הענן עכשיו?\n\nאחר כך: אפס מצב סנכרון, ואז העלה את כל הדאטה המקומית.')) return;
      if (btn) { btn.disabled = true; btn.textContent = 'שומר נקודת ביטחון...'; }
      await saveSafetySnapshot('wipe');
      if (btn) btn.textContent = 'מוחק ענן...';
      const result = await wipeKitchenCloudTables();
      if (!result.ok) {
        const extra = result.errors?.length ? ` ${result.errors.slice(0, 2).join(' · ')}` : '';
        showToast(result.reason === 'live-sync-on' ? 'כבה סנכרון חי ונסה שוב' : 'הענן לא התרוקן לגמרי');
        if (statusEl) {
          statusEl.textContent = (result.reason === 'live-sync-on' ? 'סנכרון חי דלוק.' : 'הענן לא התרוקן.') + extra;
        }
        return;
      }
      showToast('הענן רוקן ✓');
      if (statusEl) statusEl.textContent = 'הענן ריק. עכשיו: אפס מצב סנכרון → העלה את כל הדאטה המקומית. סנכרון נשאר כבוי.';
    } catch (err) {
      showToast(err.message || 'שגיאה בריקון הענן');
      if (statusEl) statusEl.textContent = err.message || 'שגיאה';
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = label; }
    }
  });

  document.getElementById('backup-back')?.addEventListener('click', () => navigate?.('home'));

  document.getElementById('account-sign-out')?.addEventListener('click', async () => {
    if (!confirm('להתנתק מהחשבון?')) return;
    await signOut();
    location.reload();
  });

  (async () => {
    const remote = await detectRemoteVersion();
    const el = document.getElementById('backup-remote-version');
    if (el && remote) {
      el.textContent = remote !== APP_VERSION
        ? `יש גרסה חדשה: ${remote}`
        : `מעודכן ✓`;
      el.style.color = remote !== APP_VERSION ? 'var(--danger)' : 'var(--success, #16a34a)';
    }
  })();

  document.getElementById('check-app-update')?.addEventListener('click', async () => {
    const btn = document.getElementById('check-app-update');
    if (btn) btn.disabled = true;
    try {
      const remote = await detectRemoteVersion();
      const found = await checkForAppUpdate();
      if (remote && remote !== APP_VERSION) {
        showToast(`גרסה ${remote} זמינה — לחץ «נקה מטמון ועדכן»`);
      } else if (found) {
        showToast('עדכון מוכן — לחץ «נקה מטמון ועדכן»');
      } else {
        showToast('אין עדכון — אתה על הגרסה האחרונה');
      }
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  document.getElementById('force-app-update')?.addEventListener('click', async () => {
    if (!confirm('ינקה מטמון ויטען מחדש. הנתונים שלך לא יימחקו. להמשיך?')) return;
    showToast('מעדכן...');
    await forceAppUpdate();
  });

  document.getElementById('backup-auto-enabled')?.addEventListener('change', async (e) => {
    await saveBackupSettings({ autoEnabled: e.target.checked });
    showToast(e.target.checked ? 'גיבוי אוטומטי הופעל ✓' : 'גיבוי אוטומטי כובה');
  });

  document.getElementById('backup-auto-hours')?.addEventListener('change', async (e) => {
    await saveBackupSettings({ autoIntervalHours: Number(e.target.value) });
    showToast('תדירות גיבוי עודכנה ✓');
  });

  const readSupabaseForm = () => ({
    supabaseUrl: document.getElementById('supabase-url')?.value?.trim() || '',
    anonKey: document.getElementById('supabase-anon-key')?.value?.trim() || '',
    enabled: document.getElementById('supabase-enabled')?.checked !== false,
  });

  document.getElementById('supabase-save-config')?.addEventListener('click', async () => {
    await saveSupabaseBackupConfig(readSupabaseForm());
    showToast('הגדרות Supabase נשמרו ✓');
    renderBackup(container, { navigate, openFinance });
  });

  document.getElementById('supabase-enabled')?.addEventListener('change', async (e) => {
    await saveSupabaseBackupConfig({ enabled: e.target.checked });
    showToast(e.target.checked ? 'גיבוי ענן הופעל ✓' : 'גיבוי ענן כובה');
  });

  document.getElementById('supabase-primary-device')?.addEventListener('change', async (e) => {
    await saveSupabaseBackupConfig({ primaryDevice: e.target.checked });
    showToast(e.target.checked
      ? 'מכשיר ראשי — גיבויים יועלו לענן ✓'
      : 'מכשיר משני — רק קבלה ושחזור מענן');
    renderBackup(container, { navigate, openFinance });
  });

  document.getElementById('live-sync-now')?.addEventListener('click', async () => {
    const btn = document.getElementById('live-sync-now');
    const label = btn?.textContent;
    if (btn) { btn.disabled = true; btn.textContent = 'מסנכרן...'; }
    try {
      const { runManualLiveSync, formatManualLiveSyncToast } = await import('../supabase-sync.js?v=762');
      const result = await runManualLiveSync();
      showToast(formatManualLiveSyncToast(result));
      renderBackup(container, { navigate, openFinance });
    } catch (err) {
      showToast(err.message || 'שגיאת סנכרון');
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = label; }
    }
  });

  const renderRunsCheck = async () => {
    const box = document.getElementById('live-sync-runs-result');
    if (!box) return;
    box.textContent = 'בודק מול הענן...';
    try {
      const { diagnoseCloudRuns } = await import('../supabase-sync.js?v=762');
      const d = await diagnoseCloudRuns();
      if (!d.problems.length) {
        box.innerHTML = `✓ כל ${d.localRuns} האצוות במכשיר נמצאות בענן.`;
        return;
      }
      box.innerHTML = `<strong>${d.problems.length} אצוות במכשיר בלי עותק תקין בענן</strong> (בענן ${d.cloudRuns}, במכשיר ${d.localRuns}):`
        + d.problems.map((p) => `<div style="display:flex;gap:8px;align-items:center;justify-content:space-between;margin-top:6px;padding:6px 8px;border:1px solid var(--border,#e5e7eb);border-radius:8px">
          <span><strong>${escapeHtml(p.batch || '—')}</strong> · ${escapeHtml(p.flowName)} · ${escapeHtml(p.date)}<br><span style="color:var(--warning,#b45309)">${escapeHtml(p.reasonText)}</span></span>
          ${p.sendable ? `<button type="button" class="btn btn-primary btn-sm" data-send-run="${p.id}">שלח לענן</button>` : ''}
        </div>`).join('');
      box.querySelectorAll('[data-send-run]').forEach((btn) => btn.addEventListener('click', async () => {
        btn.disabled = true;
        btn.textContent = 'שולח...';
        try {
          const { sendRunToCloud } = await import('../supabase-sync.js?v=762');
          const res = await sendRunToCloud(Number(btn.dataset.sendRun));
          showToast(res.sent ? `נשלח לענן (${res.queued} רשומות)` : 'לא נשלח');
          await renderRunsCheck();
        } catch (err) {
          showToast(err.message || 'שגיאה בשליחה');
          btn.disabled = false;
          btn.textContent = 'שלח לענן';
        }
      }));
    } catch (err) {
      box.textContent = `שגיאה: ${err.message || err}`;
    }
  };
  document.getElementById('live-sync-runs-check')?.addEventListener('click', () => { renderRunsCheck(); });

  const renderEntriesCheck = async () => {
    const box = document.getElementById('live-sync-entries-result');
    if (!box) return;
    box.textContent = 'בודק רישומי ייצור מול הענן...';
    try {
      const { diagnoseCloudEntries } = await import('../supabase-sync.js?v=762');
      const d = await diagnoseCloudEntries();
      if (!d.problems.length) {
        box.innerHTML = `✓ כל ${d.checked} רישומי הייצור במכשיר נמצאים בענן.`;
        return;
      }
      const sendable = d.problems.filter((p) => p.sendable);
      const units = sendable.reduce((sum, p) => sum + (p.isWaste ? 0 : p.quantity), 0);
      const shown = d.problems.slice(0, 60);
      box.innerHTML = `<strong>${d.problems.length} רישומי ייצור במכשיר בלי עותק בענן</strong>`
        + (sendable.length ? `<div style="margin:6px 0"><button type="button" class="btn btn-primary btn-sm" id="live-sync-entries-send">☁️ שלח לענן ${sendable.length} רישומים (${units.toLocaleString('he-IL')} יח׳)</button></div>` : '')
        + shown.map((p) => `<div style="margin-top:4px;padding:5px 8px;border:1px solid var(--border,#e5e7eb);border-radius:8px">
          ${escapeHtml(p.date)} · <strong>${escapeHtml(p.productName || '—')}</strong> · ${p.quantity}${p.isWaste ? ' (פסול)' : ''}${p.batch ? ` · אצווה ${escapeHtml(String(p.batch))}` : ''}
          <br><span style="color:var(--warning,#b45309)">${escapeHtml(p.reasonText)}</span></div>`).join('')
        + (d.problems.length > shown.length ? `<div style="margin-top:4px">ועוד ${d.problems.length - shown.length}…</div>` : '');
      document.getElementById('live-sync-entries-send')?.addEventListener('click', async (e) => {
        const btn = e.currentTarget;
        btn.disabled = true;
        btn.textContent = 'שולח...';
        try {
          const { sendMissingEntriesToCloud } = await import('../supabase-sync.js?v=762');
          const res = await sendMissingEntriesToCloud();
          showToast(`נשלחו לענן ${res.queued} רישומים${res.runsQueued ? ` + ${res.runsQueued} אצוות` : ''}`);
          await renderEntriesCheck();
        } catch (err) {
          showToast(err.message || 'שגיאה בשליחה');
          btn.disabled = false;
        }
      });
    } catch (err) {
      box.textContent = `שגיאה: ${err.message || err}`;
    }
  };
  document.getElementById('live-sync-entries-check')?.addEventListener('click', () => { renderEntriesCheck(); });

  const renderLeftoversCheck = async () => {
    const box = document.getElementById('live-sync-leftovers-result');
    if (!box) return;
    box.textContent = 'משווה את המכשיר מול הענן... (עד דקה)';
    try {
      const { diagnoseLocalLeftovers } = await import('../supabase-sync.js?v=762');
      const d = await diagnoseLocalLeftovers({ onProgress: (label) => { box.textContent = `משווה מול הענן: ${label}...`; } });
      const skippedNote = d.skipped.length ? `<br><span style="color:var(--warning,#b45309)">לא נבדקו: ${d.skipped.map((x) => escapeHtml(x.collection)).join(', ')}</span>` : '';
      const newerNote = d.cloudNewer ? `<br>${d.cloudNewer} פריטים עודכנו בענן מאוחר יותר — לא נוגעים בהם.` : '';
      if (!d.items.length) {
        box.innerHTML = `✓ כל ${d.checked.toLocaleString('he-IL')} הפריטים במכשיר זהים לענן.${newerNote}${skippedNote}`;
        return;
      }
      const groups = d.byCollection.map((g) => `<label style="display:flex;gap:8px;align-items:center;margin-top:4px">
          <input type="checkbox" class="leftover-group" value="${escapeHtml(g.collection)}" checked>
          <span><strong>${escapeHtml(g.label)}</strong> · ${g.count}</span></label>`).join('');
      const shown = d.items.slice(0, 40);
      box.innerHTML = `<strong>${d.items.length} שינויים נמצאים רק במכשיר הזה</strong> (מתוך ${d.checked.toLocaleString('he-IL')} שנבדקו)${newerNote}${skippedNote}
        <div style="margin:6px 0">${groups}</div>
        <div style="margin:6px 0"><button type="button" class="btn btn-primary btn-sm" id="live-sync-leftovers-send">☁️ העלה לענן את המסומנים</button></div>
        <details><summary>הצג פריטים</summary>`
        + shown.map((it) => `<div style="margin-top:4px;padding:5px 8px;border:1px solid var(--border,#e5e7eb);border-radius:8px">
          ${escapeHtml(it.label)} · <strong>${escapeHtml(it.name)}</strong>
          <br><span style="color:var(--warning,#b45309)">${escapeHtml(it.kindText)}${it.fields.length ? ` (${escapeHtml(it.fields.slice(0, 4).join(', '))})` : ''}</span></div>`).join('')
        + (d.items.length > shown.length ? `<div style="margin-top:4px">ועוד ${d.items.length - shown.length}…</div>` : '')
        + '</details>';
      document.getElementById('live-sync-leftovers-send')?.addEventListener('click', async (e) => {
        const btn = e.currentTarget;
        const wanted = new Set([...box.querySelectorAll('.leftover-group:checked')].map((el) => el.value));
        const chosen = d.items.filter((it) => wanted.has(it.collection));
        if (!chosen.length) return showToast('לא סומן כלום');
        if (!confirm(`להעלות לענן ${chosen.length} שינויים מהמכשיר הזה?\nהם יחליפו את מה שבענן באותם פריטים.`)) return;
        btn.disabled = true;
        btn.textContent = 'שולח...';
        try {
          const { pushLocalLeftovers } = await import('../supabase-sync.js?v=762');
          const res = await pushLocalLeftovers(chosen);
          showToast(`נשלחו לענן ${res.flushed || res.queued} שינויים`);
          await renderLeftoversCheck();
        } catch (err) {
          showToast(err.message || 'שגיאה בשליחה');
          btn.disabled = false;
          btn.textContent = '☁️ העלה לענן את המסומנים';
        }
      });
    } catch (err) {
      box.textContent = `שגיאה: ${err.message || err}`;
    }
  };
  document.getElementById('live-sync-leftovers-check')?.addEventListener('click', () => { renderLeftoversCheck(); });

  document.getElementById('live-sync-probe-send')?.addEventListener('click', async () => {
    const btn = document.getElementById('live-sync-probe-send');
    const status = document.getElementById('live-sync-probe-status');
    const label = btn?.textContent;
    if (btn) { btn.disabled = true; btn.textContent = 'שולח...'; }
    try {
      const { sendSyncProbe } = await import('../supabase-sync.js?v=762');
      const email = getCurrentUserEmail() || '';
      const note = `בדיקה מ-${email || 'משתמש'} · ${new Date().toLocaleTimeString('he-IL')}`;
      const { value, pushed } = await sendSyncProbe({ note, email });
      const when = value?.at ? new Date(value.at).toLocaleString('he-IL') : '—';
      if (status) {
        status.innerHTML = `✓ נשלח אות בשעה <strong>${escapeHtml(when)}</strong>`
          + (value?.note ? ` · ${escapeHtml(value.note)}` : '')
          + `<br>נדחפו לתור/ענן: ${pushed?.flushed ?? 0}. עכשיו במכשיר/משתמש השני: «בדוק אות מהענן».`;
      }
      showToast('אות בדיקה נשלח לענן ✓');
    } catch (err) {
      showToast(err.message || 'שגיאה בשליחת אות');
      if (status) status.textContent = `שגיאה: ${err.message || err}`;
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = label; }
    }
  });

  document.getElementById('live-sync-probe-check')?.addEventListener('click', async () => {
    const btn = document.getElementById('live-sync-probe-check');
    const status = document.getElementById('live-sync-probe-status');
    const label = btn?.textContent;
    if (btn) { btn.disabled = true; btn.textContent = 'בודק...'; }
    try {
      const { refreshAndReadSyncProbe } = await import('../supabase-sync.js?v=762');
      const { value, pulled } = await refreshAndReadSyncProbe();
      if (!value?.at) {
        if (status) {
          status.innerHTML = 'לא נמצא אות בענן עדיין. במשתמש המשני לחץ «שלח אות בדיקה», חכה כמה שניות, ונסה שוב.';
        }
        showToast('אין אות בענן עדיין');
      } else {
        const when = new Date(value.at).toLocaleString('he-IL');
        const ageSec = Math.max(0, Math.round((Date.now() - Date.parse(value.at)) / 1000));
        if (status) {
          status.innerHTML = `✓ התקבל אות: <strong>${escapeHtml(when)}</strong>`
            + ` (לפני ${ageSec} שנ׳)`
            + (value.email ? `<br>מאת: ${escapeHtml(value.email)}` : '')
            + (value.note ? `<br>${escapeHtml(value.note)}` : '')
            + `<br>משיכה אחרונה החילה ${pulled?.applied ?? 0} עדכונים.`;
        }
        showToast(ageSec < 120 ? 'סנכרון עובד ✓ (אות טרי)' : 'התקבל אות — בדוק שהזמן תואם לשליחה');
      }
    } catch (err) {
      showToast(err.message || 'שגיאה בבדיקת אות');
      if (status) status.textContent = `שגיאה: ${err.message || err}`;
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = label; }
    }
  });

  document.getElementById('cloud-cutover-btn')?.addEventListener('click', async () => {
    if (!confirm('זה המכשיר שעליו שמרת את הגיבוי?\n\nסגור את האפליקציה בכל שאר המכשירים לפני שממשיכים.')) return;
    if (!confirm('להעלות עכשיו את הנתונים של המכשיר הזה לענן?\n\nפעם אחת. שדה ריק לא מוחק מחיר או ספק.\nאל תסגור את האפליקציה עד שמופיע שההעלאה נגמרה.')) return;
    const btn = document.getElementById('cloud-cutover-btn');
    const status = document.getElementById('cloud-cutover-status');
    const label = btn?.textContent;
    if (btn) { btn.disabled = true; btn.textContent = 'מעלה... אל תסגור'; }
    try {
      const { pushCutoverSnapshot } = await import('../supabase-sync.js?v=762');
      const result = await pushCutoverSnapshot({ confirm: true });
      if (!result?.pushed) {
        const why = (result?.blockers || []).join(' · ') || 'ההעלאה לא רצה';
        if (status) status.textContent = why;
        showToast(why);
        if (btn) { btn.disabled = false; btn.textContent = label; }
        return;
      }
      const done = `הועלו ${result.seeded || 0} רשומות. בדוק ספקים, מתכון אחד, וייצור של היום. אל תפתח מכשיר אחר בינתיים.`;
      if (status) status.textContent = done;
      showToast('הנתונים עלו לענן');
      renderBackup(container, { navigate, openFinance });
    } catch (err) {
      const why = err?.message || 'ההעלאה נעצרה. אפשר ללחוץ שוב, בלי לסגור את האפליקציה.';
      if (status) status.textContent = why;
      showToast(why);
      if (btn) { btn.disabled = false; btn.textContent = label; }
    }
  });

  document.getElementById('cloud-production-btn')?.addEventListener('click', async () => {
    if (!confirm('להעלות מהאייפון הזה את תיעוד הייצור לענן?\n\nספקים ומתכונים לא משתנים.\nאל תסגור את האפליקציה עד שמופיע שההעלאה נגמרה.')) return;
    const btn = document.getElementById('cloud-production-btn');
    const status = document.getElementById('cloud-cutover-status');
    const label = btn?.textContent;
    if (btn) { btn.disabled = true; btn.textContent = 'מעלה תיעוד... אל תסגור'; }
    try {
      const { pushProductionHistoryFromCutover } = await import('../supabase-sync.js?v=762');
      const result = await pushProductionHistoryFromCutover({ confirm: true });
      if (!result?.pushed) {
        const why = (result?.blockers || []).join(' · ') || 'ההעלאה לא רצה';
        if (status) status.textContent = why;
        showToast(why);
        if (btn) { btn.disabled = false; btn.textContent = label; }
        return;
      }
      const done = `עלו ${result.entries || 0} שורות ייצור. במחשב רענן את הדף, הישאר עליו כדקה, ופתח «חודש».`;
      if (status) status.textContent = done;
      showToast('תיעוד הייצור עלה');
      if (btn) { btn.disabled = false; btn.textContent = 'העלה שוב את תיעוד הייצור'; }
    } catch (err) {
      const why = err?.message || 'ההעלאה נעצרה. אפשר ללחוץ שוב.';
      if (status) status.textContent = why;
      showToast(why);
      if (btn) { btn.disabled = false; btn.textContent = label; }
    }
  });

  document.getElementById('live-sync-reseed')?.addEventListener('click', async () => {
    if (!confirm('להעלות את כל הנתונים המקומיים לענן? (לא מוחק נתונים קיימים בענן — last-write-wins)')) return;
    const btn = document.getElementById('live-sync-reseed');
    const label = btn?.textContent;
    if (btn) { btn.disabled = true; btn.textContent = 'שומר נקודת ביטחון...'; }
    try {
      await saveSafetySnapshot('reseed');
      if (btn) btn.textContent = 'מעלה...';
      const {
        seedLocalDataToSupabase,
        saveLiveSyncSettings,
        stopLiveSync,
        startLiveSync,
      } = await import('../supabase-sync.js?v=762');
      const result = await seedLocalDataToSupabase({ force: true });
      await saveLiveSyncSettings({ seedDone: true, holdPulls: false });
      await stopLiveSync();
      await startLiveSync();
      showToast(`הועלו ${result.seeded || 0} רשומות ✓`);
      renderBackup(container, { navigate, openFinance });
    } catch (err) {
      showToast(err.message || 'שגיאה');
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = label; }
    }
  });

  document.getElementById('live-sync-reset')?.addEventListener('click', async () => {
    if (!confirm('לאפס את הקישור בין הנתונים המקומיים לענן?\n\nהנתונים על המכשיר לא נמחקים. בסנכרון הבא הכל יועלה לענן מחדש כרשומות חדשות.\n\nלהשתמש רק אחרי שחזור גיבוי או ניקוי הענן.')) return;
    const btn = document.getElementById('live-sync-reset');
    const label = btn?.textContent;
    if (btn) { btn.disabled = true; btn.textContent = 'שומר נקודת ביטחון...'; }
    try {
      await saveSafetySnapshot('reset');
      if (btn) btn.textContent = 'מאפס...';
      const { resetLocalSyncState } = await import('../supabase-sync.js?v=762');
      await resetLocalSyncState();
      showToast('מצב הסנכרון אופס ✓ — לחץ «העלה את כל הדאטה המקומית»');
      renderBackup(container, { navigate, openFinance });
    } catch (err) {
      showToast(err.message || 'שגיאה');
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = label; }
    }
  });

  document.getElementById('live-sync-dedupe')?.addEventListener('click', async () => {
    if (!confirm('לאחד כפילויות מקומיות (אותו שם + אותו ספק/קטגוריה) ולסמן כפולים בענן למחיקה?')) return;
    const btn = document.getElementById('live-sync-dedupe');
    const label = btn?.textContent;
    if (btn) { btn.disabled = true; btn.textContent = 'שומר נקודת ביטחון...'; }
    try {
      await saveSafetySnapshot('dedupe');
      if (btn) btn.textContent = 'מנקה...';
      const { dedupeLocalSyncCollections, flushSyncQueue, pullAllCollections, saveLiveSyncSettings } = await import('../supabase-sync.js?v=762');
      const result = await dedupeLocalSyncCollections();
      await flushSyncQueue();
      await pullAllCollections({ full: true });
      await saveLiveSyncSettings({ dedupeDone: true });
      showToast(result.removed ? `אוחדו ${result.removed} כפילויות ✓` : 'לא נמצאו כפילויות מקומיות');
      renderBackup(container, { navigate, openFinance });
    } catch (err) {
      showToast(err.message || 'שגיאה');
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = label; }
    }
  });

  document.getElementById('supabase-test')?.addEventListener('click', async () => {
    const btn = document.getElementById('supabase-test');
    const label = btn?.textContent;
    if (btn) { btn.disabled = true; btn.textContent = 'בודק...'; }
    try {
      await testSupabaseBackupConnection(readSupabaseForm());
      showToast('חיבור Supabase תקין ✓');
      renderBackup(container, { navigate, openFinance });
    } catch (err) {
      showToast(err.message || 'שגיאת חיבור');
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = label; }
    }
  });

  document.getElementById('supabase-sync-now')?.addEventListener('click', async () => {
    const btn = document.getElementById('supabase-sync-now');
    const label = btn?.textContent;
    if (btn) { btn.disabled = true; btn.textContent = 'מגבה...'; }
    try {
      const result = await runBackup({ kind: 'manual', shareToFiles: false });
      if (result.supabase) {
        showToast(`גיבוי בענן הושלם ✓ · ${formatBackupSummary(result.payload.counts)}`);
      } else if (result.supabaseError) {
        showToast(result.supabaseError || 'לא נשמר בענן — בדוק הגדרות');
      } else {
        showToast('נשמר במכשיר ✓ · לענן מגבה רק המכשיר הראשי');
      }
      renderBackup(container, { navigate, openFinance });
    } catch (err) {
      showToast(err.message || 'שגיאה');
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = label; }
    }
  });

  const openHistory = () => openBackupHistoryModal(navigate);
  document.getElementById('backup-history-btn')?.addEventListener('click', openHistory);
  document.getElementById('open-finance-import')?.addEventListener('click', () => {
    if (typeof openFinance === 'function') openFinance();
    else navigate?.('finance');
  });
  document.getElementById('supabase-open-history')?.addEventListener('click', openHistory);

  const runManual = async (shareToFiles) => {
    const btn = document.getElementById(shareToFiles && !iosPwa ? 'backup-share-btn' : 'backup-now-btn');
    const label = btn?.textContent;
    if (btn) { btn.disabled = true; btn.textContent = 'מגבה...'; }
    try {
      const result = await runBackup({ kind: 'manual', shareToFiles: shareToFiles || iosPwa });
      const parts = ['נשמר באפליקציה'];
      if (result.external) parts.push('נשמר בתיקייה');
      if (result.supabase) parts.push('נשמר בענן');
      else if (result.supabaseError) parts.push('ענן — שגיאה');
      else if (!isPrimaryDevice) parts.push('ענן — מכשיר משני (ללא העלאה)');
      if (result.shared) parts.push('קובץ — Share');
      else if (result.downloaded) parts.push('קובץ הורד');
      else if (result.fileExport === false && iosPwa) {
        parts.push('לא נשמר קובץ — נסה שוב ובחר שמירה לקבצים');
      }
      let msg = `גיבוי הושלם ✓ · ${formatBackupSummary(result.payload.counts)} · ${parts.join(' · ')}`;
      if (result.shared) msg += ` · ${describeDownloadMethod('share')}`;
      showToast(msg);
      renderBackup(container, { navigate, openFinance });
    } catch (err) {
      showToast(err.message || 'שגיאה בגיבוי');
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = label; }
    }
  };

  document.getElementById('backup-now-btn')?.addEventListener('click', () => runManual(iosPwa));
  document.getElementById('backup-share-btn')?.addEventListener('click', () => runManual(true));

  document.getElementById('backup-export-tables')?.addEventListener('click', async () => {
    const btn = document.getElementById('backup-export-tables');
    if (btn) btn.disabled = true;
    try {
      showToast('מכין קובץ Excel...');
      const { exportAllDataTablesExcel } = await import('../data-tables-export.js?v=762');
      const msg = await exportAllDataTablesExcel();
      showToast(msg);
    } catch (err) {
      showToast(err.message || 'ייצוא הטבלאות נכשל');
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  document.getElementById('backup-redownload-btn')?.addEventListener('click', async () => {
    const btn = document.getElementById('backup-redownload-btn');
    const label = btn?.textContent;
    if (btn) { btn.disabled = true; btn.textContent = 'מכין קובץ...'; }
    try {
      const { method, filename } = await downloadLatestBackupFile();
      if (method === 'cancelled') {
        showToast('בוטל — בחר «שמירה לקבצים»');
      } else {
        showToast(`קובץ ${filename} · ${describeDownloadMethod(method)}`);
      }
    } catch (err) {
      showToast(err.message || 'שגיאה');
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = label; }
    }
  });

  document.getElementById('choose-default-folder')?.addEventListener('click', async () => {
    try {
      const result = await chooseDefaultBackupFolder();
      showToast(`תיקיית ברירת מחדל: ${result.name} ✓`);
      renderBackup(container, { navigate, openFinance });
    } catch (err) {
      if (err?.name === 'AbortError') return;
      if (err?.message === 'UNSUPPORTED') {
        openModal({
          title: 'בחירת תיקייה לא נתמכת',
          bodyHTML: `<p style="line-height:1.6">${escapeHtml(unsupportedFolderMessage(status))}</p>`,
          footerHTML: '<button type="button" class="btn btn-primary modal-cancel">הבנתי</button>',
        });
        document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);
        return;
      }
      showToast(err.message || 'לא ניתן לבחור תיקייה');
    }
  });

  document.getElementById('browse-backup-files')?.addEventListener('click', () => {
    openBrowseExternalModal(navigate);
  });

  document.getElementById('clear-backup-dir')?.addEventListener('click', async () => {
    await clearBackupLocation();
    showToast('תיקיית ברירת המחדל הוסרה');
    renderBackup(container, { navigate, openFinance });
  });

  document.getElementById('prune-old-backups')?.addEventListener('click', () => {
    openModal({
      title: 'מחיקת גיבויים ישנים',
      bodyHTML: `
        <p style="line-height:1.6">
          יימחקו גיבויים רגילים ישנים. <strong>נקודות טובות וצילומי ביטחון נשארים</strong>.
        </p>`,
      footerHTML: `
        <button type="button" class="btn btn-secondary modal-cancel">ביטול</button>
        <button type="button" class="btn btn-danger" id="confirm-prune-backups">מחק ישנים</button>`,
    });
    document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);
    document.getElementById('confirm-prune-backups')?.addEventListener('click', async () => {
      const btn = document.getElementById('confirm-prune-backups');
      btn.disabled = true;
      btn.textContent = 'מוחק...';
      try {
        const result = await keepOnlyLatestBackup();
        closeModal();
        const parts = [];
        if (result.localDeleted) parts.push(`${result.localDeleted} מקומיים`);
        if (result.externalDeleted) parts.push(`${result.externalDeleted} בתיקייה`);
        showToast(parts.length
          ? `נוקה ✓ · נמחקו ${parts.join(' · ')}`
          : 'כבר נשאר רק גיבוי אחד ✓');
        renderBackup(container, { navigate, openFinance });
      } catch (err) {
        showToast(err.message || 'שגיאה');
        btn.disabled = false;
        btn.textContent = 'מחק ישנים';
      }
    });
  });

  container.querySelectorAll('.restore-local-backup').forEach((btn) => {
    btn.addEventListener('click', () => confirmRestoreLocal(Number(btn.dataset.id), navigate));
  });

  document.getElementById('save-good-point-btn')?.addEventListener('click', async () => {
    const btn = document.getElementById('save-good-point-btn');
    const statusEl = document.getElementById('save-good-point-status');
    const label = btn?.textContent;
    if (btn) { btn.disabled = true; btn.textContent = 'שומר...'; }
    try {
      const result = await saveGoodRestorePoint();
      const where = result.supabase ? 'נשמר במכשיר ובענן' : 'נשמר במכשיר';
      const msg = `נקודה טובה ✓ · ${result.summary} · ${where}`;
      showToast(msg);
      if (statusEl) statusEl.textContent = msg;
      renderBackup(container, { navigate, openFinance });
    } catch (err) {
      showToast(err.message || 'לא נשמרה נקודה טובה');
      if (statusEl) statusEl.textContent = err.message || 'שגיאה';
      if (btn) { btn.disabled = false; btn.textContent = label; }
    }
  });

  container.querySelectorAll('.restore-good-point').forEach((btn) => {
    btn.addEventListener('click', () => confirmRestoreNamedPoint({
      source: btn.dataset.source,
      id: btn.dataset.id,
      localId: btn.dataset.localId,
      kind: btn.dataset.kind,
    }, navigate));
  });

  document.getElementById('backup-restore-file')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    confirmAndRestoreBackupFile(file, navigate);
  });
}

function formatFileSize(bytes) {
  if (!bytes) return '—';
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

async function openBackupHistoryModal(navigate) {
  const history = await getBackupHistory();
  const { local, external, supabase } = history;
  const hasAny = local.length || external.length || supabase.length;

  const section = (title, itemsHtml) => {
    if (!itemsHtml) return '';
    return `
      <div class="backup-history-section">
        <h4 class="backup-history-title">${escapeHtml(title)}</h4>
        <div class="backup-snapshot-list">${itemsHtml}</div>
      </div>`;
  };

  const localHtml = local.map((s) => `
    <div class="backup-snapshot-item">
      <div class="backup-snapshot-info">
        <strong>${formatWhen(s.createdAt)}</strong>
        <span class="backup-snapshot-meta">${kindLabel(s.kind)} · ${escapeHtml(s.summary)} · מקומי</span>
      </div>
      <button type="button" class="btn btn-secondary btn-sm restore-local-backup" data-id="${s.id}">שחזר</button>
    </div>`).join('');

  const supabaseHtml = supabase.map((s) => `
    <div class="backup-snapshot-item">
      <div class="backup-snapshot-info">
        <strong>${formatWhen(s.exportedAt)}</strong>
        <span class="backup-snapshot-meta">${kindLabel(s.kind)} · ${escapeHtml(s.summary || '')} · Supabase</span>
      </div>
      <button type="button" class="btn btn-secondary btn-sm restore-supabase-backup" data-id="${escapeHtml(s.id)}">שחזר</button>
    </div>`).join('');

  const externalHtml = external.map((f, i) => `
    <div class="backup-snapshot-item">
      <div class="backup-snapshot-info">
        <strong>${escapeHtml(f.name)}</strong>
        <span class="backup-snapshot-meta">
          ${f.modified ? new Date(f.modified).toLocaleString('he-IL') : '—'} · ${formatFileSize(f.size)} · תיקייה
        </span>
      </div>
      <button type="button" class="btn btn-secondary btn-sm restore-external-file" data-idx="${i}">שחזר</button>
    </div>`).join('');

  openModal({
    title: 'היסטוריית גיבויים',
    bodyHTML: hasAny
      ? [
        section('☁️ Supabase', supabaseHtml),
        section('📱 על המכשיר', localHtml),
        section('📁 בתיקייה', externalHtml),
      ].join('')
      : '<p class="report-empty">אין גיבויים שמורים — בצע גיבוי ידני או הגדר Supabase</p>',
    footerHTML: '<button type="button" class="btn btn-primary modal-cancel">סגור</button>',
  });

  document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);

  document.querySelectorAll('.restore-local-backup').forEach((btn) => {
    btn.addEventListener('click', () => {
      closeModal();
      confirmRestoreLocal(Number(btn.dataset.id), navigate);
    });
  });

  document.querySelectorAll('.restore-supabase-backup').forEach((btn) => {
    btn.addEventListener('click', () => {
      closeModal();
      confirmRestoreSupabase(btn.dataset.id, navigate);
    });
  });

  document.querySelectorAll('.restore-external-file').forEach((btn) => {
    btn.addEventListener('click', () => {
      const file = external[Number(btn.dataset.idx)];
      if (!file?.nativePath && !file?.name) return;
      closeModal();
      confirmRestoreExternal(file.nativePath || file.name, file.name, navigate);
    });
  });
}

async function openBrowseExternalModal(navigate) {
  let files = [];
  try {
    files = await listExternalBackupFiles();
  } catch (err) {
    showToast(err.message || 'לא ניתן לקרוא קבצים');
    return;
  }

  if (!files.length) {
    showToast('לא נמצאו קבצי גיבוי בתיקייה');
    return;
  }

  openModal({
    title: 'קבצי גיבוי בתיקייה',
    bodyHTML: `
      <p class="form-hint" style="margin-bottom:10px">בחר קובץ לשחזור</p>
      <div class="backup-snapshot-list">
        ${files.map((f, i) => `
          <div class="backup-snapshot-item">
            <div class="backup-snapshot-info">
              <strong>${escapeHtml(f.name)}</strong>
              <span class="backup-snapshot-meta">
                ${f.modified ? new Date(f.modified).toLocaleString('he-IL') : '—'} · ${formatFileSize(f.size)}
              </span>
            </div>
            <button type="button" class="btn btn-secondary btn-sm restore-external-file" data-idx="${i}">שחזר</button>
          </div>`).join('')}
      </div>`,
    footerHTML: '<button type="button" class="btn btn-primary modal-cancel">סגור</button>',
  });

  document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);

  document.querySelectorAll('.restore-external-file').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const file = files[Number(btn.dataset.idx)];
      if (!file?.nativePath && !file?.name) return;
      closeModal();
      confirmRestoreExternal(file.nativePath || file.name, file.name, navigate);
    });
  });
}

function confirmRestoreExternal(path, name, navigate) {
  (async () => {
    let parsed;
    try {
      showToast('קורא את קובץ הגיבוי...');
      const json = await (await import('../backup-folder-bridge.js?v=762')).readBackupJsonFromFolder(path);
      const file = new File([json], name || path, { type: 'application/json' });
      parsed = await parseBackupFile(file);
    } catch (err) {
      showToast(err.message || 'לא ניתן לקרוא את הקובץ');
      return;
    }
    const preview = describeBackupRestorePreview({
      exportedAt: parsed.meta.exportedAt,
      appVersion: parsed.meta.appVersion,
      counts: parsed.meta.counts,
      runs: countBackupRuns(parsed.data),
    });
    openModal({
      title: 'שחזור מקובץ',
      bodyHTML: `
        <p style="line-height:1.6;margin-bottom:10px"><strong>${escapeHtml(name)}</strong></p>
        <p style="line-height:1.7;white-space:pre-line;margin-bottom:12px">${escapeHtml(preview)}</p>
        <p style="line-height:1.6">זה מחליף את הנתונים במחשב <strong>וגם בענן</strong>. האייפון חייב להיות סגור לגמרי. אם הוא פתוח — השחזור ייחסם.</p>`,
      footerHTML: `
        <button type="button" class="btn btn-secondary modal-cancel">ביטול</button>
        <button type="button" class="btn btn-primary" id="confirm-restore-external">שחזר למחשב ולענן</button>`,
    });
    document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);
    document.getElementById('confirm-restore-external')?.addEventListener('click', async () => {
      const btn = document.getElementById('confirm-restore-external');
      btn.disabled = true;
      btn.textContent = 'משחזר...';
      try {
        const cloud = await runRestoreToComputerAndCloud(parsed.data, {
          onProgress: (msg) => { btn.textContent = msg; },
        });
        closeModal();
        toastAfterRestore(cloud);
        navigate?.('home');
      } catch (err) {
        btn.disabled = false;
        btn.textContent = 'שחזר למחשב ולענן';
        showToast(err.message || 'שגיאה');
      }
    });
  })().catch((err) => showToast(err.message || 'שגיאה'));
}

function confirmRestoreNamedPoint(point, navigate) {
  (async () => {
    let snapshot;
    try {
      showToast('קורא את הנקודה השמורה...');
      snapshot = await readRestorePointData(point);
    } catch (err) {
      showToast(err.message || 'נקודה לא נמצאה');
      return;
    }
    const preview = describeBackupRestorePreview({
      exportedAt: snapshot.meta.exportedAt,
      appVersion: snapshot.meta.appVersion,
      counts: snapshot.meta.counts,
      runs: countBackupRuns(snapshot.data),
    });
    openModal({
      title: 'שחזור מנקודה שמורה',
      bodyHTML: restoreConfirmBodyFromPreview(snapshot.name, preview),
      footerHTML: `
        <button type="button" class="btn btn-secondary modal-cancel">ביטול</button>
        <button type="button" class="btn btn-primary" id="confirm-restore-point">שחזר למחשב ולענן</button>`,
    });
    document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);
    document.getElementById('confirm-restore-point')?.addEventListener('click', async () => {
      const btn = document.getElementById('confirm-restore-point');
      btn.disabled = true;
      btn.textContent = 'משחזר...';
      try {
        const cloud = await runRestoreToComputerAndCloud(snapshot.data, {
          onProgress: (msg) => { btn.textContent = msg; },
        });
        closeModal();
        toastAfterRestore(cloud);
        navigate?.('home');
      } catch (err) {
        btn.disabled = false;
        btn.textContent = 'שחזר למחשב ולענן';
        showToast(err.message || 'שגיאה');
      }
    });
  })().catch((err) => showToast(err.message || 'שגיאה'));
}

function restoreConfirmBodyFromPreview(titleName, preview) {
  return `
    <p style="line-height:1.6;margin-bottom:10px"><strong>${escapeHtml(titleName)}</strong></p>
    <p style="line-height:1.7;white-space:pre-line;margin-bottom:12px">${escapeHtml(preview)}</p>
    <p style="line-height:1.6">זה מחליף את הנתונים במחשב <strong>וגם בענן</strong>. האייפון חייב להיות סגור לגמרי. אם הוא פתוח — השחזור ייחסם.</p>`;
}

function confirmRestoreSupabase(id, navigate) {
  confirmRestoreNamedPoint({ source: 'supabase', id }, navigate);
}

function confirmRestoreLocal(id, navigate) {
  (async () => {
    let snapshot;
    try {
      snapshot = await readLocalSnapshotForRestore(id);
    } catch (err) {
      showToast(err.message || 'גיבוי מקומי לא נמצא');
      return;
    }
    const preview = describeBackupRestorePreview({
      exportedAt: snapshot.meta.exportedAt,
      appVersion: snapshot.meta.appVersion,
      counts: snapshot.meta.counts,
      runs: countBackupRuns(snapshot.data),
    });
    openModal({
      title: 'שחזור גיבוי מקומי',
      bodyHTML: `
        <p style="line-height:1.6;margin-bottom:10px"><strong>${escapeHtml(snapshot.name)}</strong></p>
        <p style="line-height:1.7;white-space:pre-line;margin-bottom:12px">${escapeHtml(preview)}</p>
        <p style="line-height:1.6">זה מחליף את הנתונים במחשב <strong>וגם בענן</strong>. האייפון חייב להיות סגור לגמרי. אם הוא פתוח — השחזור ייחסם.</p>`,
      footerHTML: `
        <button type="button" class="btn btn-secondary modal-cancel">ביטול</button>
        <button type="button" class="btn btn-primary" id="confirm-restore-local">שחזר למחשב ולענן</button>`,
    });
    document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);
    document.getElementById('confirm-restore-local')?.addEventListener('click', async () => {
      const btn = document.getElementById('confirm-restore-local');
      btn.disabled = true;
      btn.textContent = 'משחזר...';
      try {
        const cloud = await runRestoreToComputerAndCloud(snapshot.data, {
          onProgress: (msg) => { btn.textContent = msg; },
        });
        closeModal();
        toastAfterRestore(cloud);
        navigate?.('home');
      } catch (err) {
        btn.disabled = false;
        btn.textContent = 'שחזר למחשב ולענן';
        showToast(err.message || 'שגיאה');
      }
    });
  })().catch((err) => showToast(err.message || 'שגיאה'));
}

export function backupMeta() {
  return { title: 'גיבוי ושחזור', subtitle: 'מכשיר, ענן ושחזור' };
}
