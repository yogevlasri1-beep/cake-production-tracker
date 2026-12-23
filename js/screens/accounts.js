import { escapeAttr, escapeHtml, showToast, formatDateHebrew } from '../utils.js?v=775';
import {
  getStoredSession,
  userRoleLabel,
  userStatusLabel,
} from '../auth.js?v=775';
import {
  listAccountProfiles,
  updateAccountProfile,
  createAccountUser,
  approveAccountUser,
  confirmAccountEmail,
  roleOptionsHtml,
  effectiveWorkspaceAccess,
} from '../accounts-api.js?v=775';
import {
  MANAGEABLE_WORKSPACES,
  workspaceLabel,
  defaultWorkspacesForRole,
  sanitizeWorkspaceAccess,
} from '../permissions.js?v=775';
import {
  fetchAuditEvents,
  auditActionLabel,
  auditEntityLabel,
  auditKnownEntityTables,
} from '../audit.js?v=775';
import { auditSummary, groupAuditEvents } from '../audit-view.js?v=775';
import { openModal, closeModal } from '../modal.js?v=775';
import {
  getAppShareUrl,
  createAppQrDataUrl,
  downloadAppQrImage,
  copyTextToClipboard,
} from '../app-qr.js?v=775';
import { describeDownloadMethod } from '../download.js?v=775';

const TAB_KEY = 'yitzurAccountsTab';
const TAB_SUBTITLES = {
  users: 'מי משתמש באפליקציה ומה הוא רואה',
  audit: 'מי שינה מה, ומתי',
};

export function accountsMeta() {
  const tab = sessionStorage.getItem(TAB_KEY) || 'users';
  return {
    title: 'חשבונות',
    subtitle: TAB_SUBTITLES[tab] || TAB_SUBTITLES.users,
  };
}

function tabsHtml(active) {
  return `
    <div class="inventory-tabs" role="tablist">
      <button type="button" class="login-gate-tab ${active === 'users' ? 'active' : ''}" data-accounts-tab="users">משתמשים</button>
      <button type="button" class="login-gate-tab ${active === 'audit' ? 'active' : ''}" data-accounts-tab="audit">יומן ביקורת</button>
    </div>`;
}

function statusBadge(status) {
  const label = userStatusLabel(status);
  const cls = status === 'active' ? 'ok' : status === 'rejected' ? 'danger' : 'warn';
  return `<span class="accounts-status accounts-status--${cls}">${escapeHtml(label)}</span>`;
}

function actionBadge(action) {
  const cls = action === 'delete' ? 'danger' : action === 'create' ? 'ok' : 'warn';
  return `<span class="accounts-status accounts-status--${cls}">${escapeHtml(auditActionLabel(action))}</span>`;
}

function workspaceChecksHtml(selectedIds, { disabled = false, name = 'accounts-ws' } = {}) {
  const selected = new Set(selectedIds || []);
  return `
    <div class="accounts-ws-grid" role="group" aria-label="הרשאות עמדות">
      ${MANAGEABLE_WORKSPACES.map((id) => `
        <label class="accounts-ws-item">
          <input type="checkbox" class="${name}" value="${id}"
            ${selected.has(id) ? 'checked' : ''} ${disabled ? 'disabled' : ''}>
          <span>${escapeHtml(workspaceLabel(id))}</span>
        </label>`).join('')}
    </div>`;
}

function readWorkspaceChecks(root, selector = '.accounts-ws') {
  return [...(root?.querySelectorAll(`${selector}:checked`) || [])].map((cb) => cb.value);
}

function setWorkspaceChecks(root, ids, selector = '.accounts-ws') {
  const set = new Set(ids || []);
  root?.querySelectorAll(selector).forEach((cb) => {
    cb.checked = set.has(cb.value);
  });
}

/** שורת המשתמש ברשימה: שם (או אימייל), תפקיד והרשאות */
function userLineHtml(p, isSelf) {
  const email = p.email || '—';
  const name = p.display_name || '';
  const role = p.role || 'production';
  const selectedWs = effectiveWorkspaceAccess(p);
  const custom = sanitizeWorkspaceAccess(p.workspace_access);
  const status = p.status || 'pending';
  const title = name || email;
  const seen = custom ? (selectedWs.length === 1 ? 'עמדה אחת' : `${selectedWs.length} עמדות`) : 'עמדות לפי התפקיד';
  return `<span class="acc-who"><b>${escapeHtml(title)}${isSelf ? ' (אתה)' : ''}</b>
      <small>${name ? `<bdi>${escapeHtml(email)}</bdi> · ` : ''}${escapeHtml(userRoleLabel(role))}${status === 'active' ? ` · ${seen}` : ''}</small></span>
    ${p.read_only === true ? '<span class="acc-tag">👁 צפייה</span>' : ''}${status === 'active' ? '' : statusBadge(status)}`;
}

const CHEVRON = '<span class="flow-run-collapse-chevron" aria-hidden="true"></span>';

function profileCard(p, selfId) {
  const isSelf = p.id === selfId;
  const role = p.role || 'production';
  const status = p.status || 'pending';
  const name = p.display_name || '';
  const selectedWs = effectiveWorkspaceAccess(p);
  const custom = sanitizeWorkspaceAccess(p.workspace_access);
  const nameHtml = `<div class="acc-name"><input type="text" class="accounts-name" value="${escapeAttr(name)}" data-was="${escapeAttr(name)}" maxlength="80" placeholder="שם המשתמש" aria-label="שם המשתמש" autocomplete="off" enterkeyhint="done">
        <button type="button" class="btn btn-secondary btn-sm accounts-save-name" disabled>שמור שם</button></div>`;
  // בחשבון של עצמך אפשר לשנות מכאן רק את השם
  if (isSelf) {
    return `<details class="acc-row accounts-card" data-user-id="${escapeHtml(p.id)}" data-self="1">
      <summary class="acc-line">${userLineHtml(p, true)}${CHEVRON}</summary>${nameHtml}</details>`;
  }
  return `
    <details class="acc-row accounts-card" data-user-id="${escapeHtml(p.id)}"${status === 'pending' ? ' open' : ''}>
      <summary class="acc-line">${userLineHtml(p, false)}${CHEVRON}</summary>
      ${nameHtml}
      <label class="accounts-readonly">
        <input type="checkbox" class="accounts-readonly-check" ${p.read_only === true ? 'checked' : ''}>
        <span><strong>👁 צפייה בלבד</strong> · רואה, לא משנה ולא מוחק</span>
      </label>
      <div class="form-group" style="margin-top:12px">
        <label>תפקיד <small>(החלפה מסמנת מחדש את העמדות)</small></label>
        <select class="accounts-role" aria-label="תפקיד">
          ${roleOptionsHtml(role)}
        </select>
      </div>
      <div class="form-group">
        <label>עמדות <small>(${custom ? 'מותאם אישית' : 'לפי התפקיד'})</small></label>
        ${workspaceChecksHtml(selectedWs, { name: 'accounts-ws' })}
      </div>
      <div class="accounts-actions">
        ${p.status !== 'active' ? `<button type="button" class="btn btn-primary accounts-approve">אשר כניסה</button>` : ''}
        ${p.status === 'active' && !isSelf ? `<button type="button" class="btn btn-secondary accounts-unlock-login" title="אם המשתמש פעיל אבל לא מצליח להתחבר — מאשר את האימייל ב-Auth">פתח כניסה</button>` : ''}
        ${p.status !== 'rejected' && !isSelf ? `<button type="button" class="btn btn-secondary accounts-reject">דחה</button>` : ''}
        ${!isSelf ? `<button type="button" class="btn btn-secondary accounts-save-perms">שמור הרשאות</button>` : ''}
        ${!isSelf && custom ? `<button type="button" class="btn btn-secondary accounts-reset-perms">אפס לתפקיד</button>` : ''}
      </div>
    </details>`;
}

function createAccountCardHtml() {
  const defaults = defaultWorkspacesForRole('production');
  return `
    <details class="card accounts-create-card" id="accounts-create-card">
      <summary class="acc-line"><b>+ חשבון חדש</b><span class="flow-run-collapse-chevron" aria-hidden="true"></span></summary>
      <p class="form-hint">החשבון פעיל מיד. להשתמש באימייל רגיל, בלי +. אם המשתמש לא מצליח להיכנס: לפתוח את השורה שלו וללחוץ «פתח כניסה».</p>
      <div class="haccp-form-row" style="display:flex;flex-wrap:wrap;gap:12px">
        <div class="form-group" style="flex:1;min-width:180px">
          <label for="accounts-create-email">אימייל</label>
          <input type="email" id="accounts-create-email" autocomplete="off" placeholder="name@example.com">
        </div>
        <div class="form-group" style="flex:1;min-width:160px">
          <label for="accounts-create-password">סיסמה (לפחות 6)</label>
          <input type="text" id="accounts-create-password" autocomplete="new-password" placeholder="סיסמה זמנית">
        </div>
        <div class="form-group" style="flex:1;min-width:140px">
          <label for="accounts-create-name">שם לתצוגה</label>
          <input type="text" id="accounts-create-name" maxlength="80" placeholder="אופציונלי">
        </div>
      </div>
      <div class="form-group">
        <label for="accounts-create-role">תפקיד</label>
        <select id="accounts-create-role">${roleOptionsHtml('production')}</select>
      </div>
      <div class="form-group">
        <label>הרשאות עמדות</label>
        ${workspaceChecksHtml(defaults, { name: 'accounts-create-ws' })}
      </div>
      <div class="accounts-actions">
        <button type="button" class="btn btn-primary" id="accounts-create-submit">+ צור חשבון</button>
      </div>
    </details>`;
}

const clock = (d) => new Date(d).toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' });

export function auditDaysHtml(events) {
  const users = new Set(events.map((e) => e.user_email || ''));
  const eventHtml = (ev) => {
    const summary = auditSummary(ev.snapshot);
    return `<li><b>${escapeHtml(auditEntityLabel(ev.entity_table))}</b> · ${escapeHtml(auditActionLabel(ev.action))} · ${clock(ev.at)}${summary ? `<br><small>${escapeHtml(summary)}</small>` : ''}</li>`;
  };
  const groupHtml = (g) => {
    const time = clock(g.from) === clock(g.to) ? clock(g.to) : `${clock(g.from)}–${clock(g.to)}`;
    // שורה אחת: מציגים מיד מה קרה, בלי לפתוח
    const what = g.events.length === 1 ? auditSummary(g.events[0].snapshot) : '';
    return `<details class="acc-row"><summary class="acc-line"><span class="acc-who"><b>${escapeHtml(g.area)} · ${escapeHtml(g.text)}</b>
      <small><bdi>${time}</bdi>${users.size > 1 ? ` · <bdi>${escapeHtml(g.user || 'לא ידוע')}</bdi>` : ''}${what ? ` · ${escapeHtml(what)}` : ''}</small></span>
      ${g.hasDelete ? actionBadge('delete') : ''}<span class="flow-run-collapse-chevron" aria-hidden="true"></span></summary>
      <ul class="acc-events">${g.events.map(eventHtml).join('')}</ul></details>`;
  };
  return groupAuditEvents(events).map((d) => `<h3 class="accounts-section-title">${escapeHtml(formatDateHebrew(d.day))}</h3>
    <div class="card acc-list">${d.groups.map(groupHtml).join('')}</div>`).join('');
}

async function renderUsersTab(container) {
  const selfId = getStoredSession()?.user?.id || null;

  let profiles = [];
  try {
    profiles = await listAccountProfiles();
  } catch (err) {
    return `
      <div class="card" style="border:2px solid var(--danger)">
        <div class="card-title">לא ניתן לטעון חשבונות</div>
        <p style="font-size:0.9rem;line-height:1.5">${escapeHtml(err.message || err)}</p>
        <p class="form-hint">הרץ ב-Supabase SQL את המיגרציה <code>20260805200000_accounts_approval.sql</code> ואז רענן.</p>
      </div>`;
  }

  import('../pending-accounts.js?v=775')
    .then((mod) => mod.applyPendingAccountsBadge(profiles.filter((p) => p.status === 'pending').length))
    .catch(() => {});
  return usersTabHtml(profiles, selfId);
}

export function usersTabHtml(profiles, selfId) {
  const pending = profiles.filter((p) => p.status === 'pending');
  const active = profiles.filter((p) => p.status === 'active');
  const rejected = profiles.filter((p) => p.status === 'rejected');

  // החשבון שלך ראשון, ואחריו לפי שם
  const sorted = (rows) => [...rows].sort((a, b) => Number(b.id === selfId) - Number(a.id === selfId)
    || String(a.display_name || a.email).localeCompare(String(b.display_name || b.email), 'he'));
  const list = (rows) => `<div class="card acc-list">${sorted(rows).map((p) => profileCard(p, selfId)).join('')}</div>`;
  return `
    ${pending.length ? `<h3 class="accounts-section-title">ממתינים לאישור (${pending.length})</h3>${list(pending)}` : ''}
    <h3 class="accounts-section-title">משתמשים פעילים (${active.length})</h3>
    ${active.length ? list(active) : '<div class="card"><p class="form-hint">אין חשבונות פעילים</p></div>'}
    ${createAccountCardHtml()}
    ${rejected.length ? `<details class="acc-rejected"><summary class="accounts-section-title">נדחו (${rejected.length})</summary>${list(rejected)}</details>` : ''}
    <div class="acc-foot">
      <button type="button" class="btn btn-secondary btn-sm" id="accounts-app-qr">QR לאפליקציה</button>
      <button type="button" class="btn btn-secondary btn-sm" id="accounts-refresh">רענון</button>
    </div>
  `;
}

async function renderAuditTab(container) {
  const action = container.dataset.auditAction || '';
  const entityTable = container.dataset.auditEntity || '';
  const search = container.dataset.auditSearch || '';

  const entityOpts = [
    '<option value="">כל הנושאים</option>',
    ...auditKnownEntityTables().map((t) =>
      `<option value="${escapeHtml(t)}" ${entityTable === t ? 'selected' : ''}>${escapeHtml(auditEntityLabel(t))}</option>`),
  ].join('');

  let eventsHtml = '<div class="card"><p class="form-hint">טוען יומן...</p></div>';
  let events = [];
  let loadError = null;
  try {
    events = await fetchAuditEvents({ action, entityTable, search, limit: 120 });
  } catch (err) {
    loadError = err;
  }

  if (loadError) {
    eventsHtml = `
      <div class="card" style="border:2px solid var(--danger)">
        <div class="card-title">לא ניתן לטעון יומן ביקורת</div>
        <p style="font-size:0.9rem;line-height:1.5">${escapeHtml(loadError.message || loadError)}</p>
        <p class="form-hint">ודא שהמיגרציות <code>20260805120000_audit_log.sql</code>
          ו-<code>20260806180000_audit_log_manager_select.sql</code> רצו ב-Supabase.</p>
      </div>`;
  } else if (!events.length) {
    eventsHtml = `
      <div class="card">
        <p class="form-hint" style="margin:0">${action || entityTable || search ? 'אין פעולות שמתאימות לסינון.' : 'אין פעולות עדיין. שינויים ב-HACCP, במלאי, במתכונים ובחשבונות נרשמים כאן לבד.'}</p>
      </div>`;
  } else {
    eventsHtml = auditDaysHtml(events);
  }

  return `
    <div class="card acc-filter">
      <input type="search" id="audit-search" value="${escapeHtml(search)}" placeholder="חיפוש: אימייל / מזהה" aria-label="חיפוש ביומן" enterkeyhint="search">
      <select id="audit-action" aria-label="פעולה">
        <option value="" ${!action ? 'selected' : ''}>כל הפעולות</option>
        <option value="create" ${action === 'create' ? 'selected' : ''}>יצירה</option>
        <option value="update" ${action === 'update' ? 'selected' : ''}>עדכון</option>
        <option value="delete" ${action === 'delete' ? 'selected' : ''}>מחיקה</option>
      </select>
      <select id="audit-entity" aria-label="נושא">${entityOpts}</select>
      ${!loadError && events.length ? `<p class="form-hint">${events.length} הפעולות האחרונות${new Set(events.map((e) => e.user_email || '')).size === 1 ? ` · כולן של <bdi>${escapeHtml(events[0].user_email || 'משתמש לא ידוע')}</bdi>` : ''}</p>` : ''}
    </div>
    ${eventsHtml}
  `;
}

async function openAppQrModal() {
  const appUrl = getAppShareUrl();
  openModal({
    title: 'QR לאפליקציה',
    modalClass: 'modal-accounts-app-qr',
    bodyHTML: `
      <div class="accounts-qr-modal">
        <p class="form-hint" style="margin:0 0 12px">סריקה פותחת את האפליקציה במכשיר.</p>
        <div class="accounts-qr-frame" id="accounts-qr-frame" aria-busy="true">
          <p class="form-hint" style="margin:0">טוען QR...</p>
        </div>
        <div class="accounts-qr-url-row">
          <input type="text" id="accounts-qr-url" class="accounts-qr-url" value="${escapeHtml(appUrl)}" readonly dir="ltr" aria-label="כתובת האפליקציה">
          <button type="button" class="btn btn-secondary btn-sm" id="accounts-qr-copy">העתק</button>
        </div>
      </div>`,
    footerHTML: `
      <button type="button" class="btn btn-secondary modal-cancel">סגור</button>
      <button type="button" class="btn btn-primary" id="accounts-qr-download">הורדה לגלריה</button>`,
  });

  document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);

  const copyBtn = document.getElementById('accounts-qr-copy');
  copyBtn?.addEventListener('click', async () => {
    const url = document.getElementById('accounts-qr-url')?.value || appUrl;
    try {
      await copyTextToClipboard(url);
      showToast('הכתובת הועתקה');
    } catch {
      showToast('לא ניתן להעתיק — העתק ידנית');
    }
  });

  const frame = document.getElementById('accounts-qr-frame');
  let qrDataUrl = '';
  try {
    const { url, dataUrl } = await createAppQrDataUrl(appUrl);
    qrDataUrl = dataUrl;
    const urlInput = document.getElementById('accounts-qr-url');
    if (urlInput) urlInput.value = url;
    if (frame) {
      frame.removeAttribute('aria-busy');
      frame.innerHTML = `<img src="${dataUrl}" alt="QR לאפליקציה" class="accounts-qr-img" width="220" height="220">`;
    }
  } catch (err) {
    if (frame) {
      frame.removeAttribute('aria-busy');
      frame.innerHTML = `<p class="form-hint" style="margin:0;color:var(--danger)">${escapeHtml(err.message || 'שגיאה ביצירת QR')}</p>`;
    }
  }

  document.getElementById('accounts-qr-download')?.addEventListener('click', async () => {
    if (!qrDataUrl) return showToast('אין QR להורדה');
    try {
      const method = await downloadAppQrImage(qrDataUrl);
      const tip = describeDownloadMethod(method);
      if (method === 'share') showToast('נפתח Share — בחר «שמור תמונה» / גלריה');
      else if (method === 'cancelled') showToast('בוטל');
      else showToast(tip || 'ה-QR הורד');
    } catch (err) {
      showToast(err.message || 'ההורדה נכשלה');
    }
  });
}

/** שם שהוקלד ועוד לא נשמר — נכנס גם ל«שמור הרשאות» ול«אשר כניסה», כדי שלא ילך לאיבוד */
function namePatch(card) {
  const input = card.querySelector('.accounts-name');
  return input && input.value.trim() !== input.dataset.was ? { display_name: input.value.trim() } : {};
}

export function wireUsersHandlers(container) {
  container.querySelector('#accounts-refresh')?.addEventListener('click', () => renderAccounts(container));
  container.querySelector('#accounts-app-qr')?.addEventListener('click', () => {
    openAppQrModal().catch((err) => showToast(err.message || 'שגיאה ב-QR'));
  });

  const createRole = container.querySelector('#accounts-create-role');
  createRole?.addEventListener('change', () => {
    const card = container.querySelector('#accounts-create-card');
    setWorkspaceChecks(card, defaultWorkspacesForRole(createRole.value), '.accounts-create-ws');
  });

  container.querySelector('#accounts-create-submit')?.addEventListener('click', async () => {
    const card = container.querySelector('#accounts-create-card');
    const email = container.querySelector('#accounts-create-email')?.value || '';
    const password = container.querySelector('#accounts-create-password')?.value || '';
    const display_name = container.querySelector('#accounts-create-name')?.value || '';
    const role = container.querySelector('#accounts-create-role')?.value || 'production';
    const workspace_access = readWorkspaceChecks(card, '.accounts-create-ws');
    const btn = container.querySelector('#accounts-create-submit');
    if (btn) btn.disabled = true;
    try {
      if (!workspace_access.length) {
        showToast('יש לבחור לפחות עמדה אחת');
        return;
      }
      await createAccountUser({
        email,
        password,
        role,
        display_name,
        workspace_access,
        status: 'active',
      });
      showToast('החשבון נוצר ופעיל ✓');
      await renderAccounts(container);
    } catch (err) {
      showToast(err.message || 'שגיאה ביצירת חשבון');
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  container.querySelectorAll('.accounts-card[data-user-id]').forEach((card) => {
    const userId = card.dataset.userId;
    if (!userId) return;
    const roleSelect = card.querySelector('.accounts-role');

    const nameInput = card.querySelector('.accounts-name');
    const nameBtn = card.querySelector('.accounts-save-name');
    const paintName = () => { nameBtn.disabled = !('display_name' in namePatch(card)); };
    const saveName = async () => {
      if (nameBtn.disabled) return;
      nameBtn.disabled = true;
      try {
        const updated = await updateAccountProfile(userId, namePatch(card));
        nameInput.dataset.was = updated.display_name || '';
        // רק השורה מתעדכנת: סימוני הרשאות שעוד לא נשמרו נשארים
        card.querySelector('summary').innerHTML = `${userLineHtml(updated, card.dataset.self === '1')}${CHEVRON}`;
        showToast(updated.display_name ? '✓ השם נשמר' : '✓ השם הוסר');
      } catch (err) { showToast(err.message || 'השם לא נשמר'); }
      paintName();
    };
    nameInput?.addEventListener('input', paintName);
    nameInput?.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); nameInput.blur(); saveName(); } });
    nameBtn?.addEventListener('click', saveName);

    roleSelect?.addEventListener('change', () => {
      setWorkspaceChecks(card, defaultWorkspacesForRole(roleSelect.value), '.accounts-ws');
    });

    card.querySelector('.accounts-approve')?.addEventListener('click', async () => {
      try {
        const workspace_access = readWorkspaceChecks(card, '.accounts-ws');
        if (!workspace_access.length) return showToast('יש לבחור לפחות עמדה אחת');
        const readOnly = !!card.querySelector('.accounts-readonly-check')?.checked;
        // קודם «צפייה בלבד», ורק אז אישור — שלא יהיה רגע שבו הוא פעיל ויכול לכתוב
        const before = { ...(readOnly ? { read_only: true } : {}), ...namePatch(card) };
        if (Object.keys(before).length) await updateAccountProfile(userId, before);
        await approveAccountUser(userId, {
          role: roleSelect.value,
          workspace_access,
        });
        showToast(readOnly ? 'החשבון אושר — צפייה בלבד' : 'החשבון אושר — אפשר להתחבר');
        await renderAccounts(container);
      } catch (err) {
        showToast(err.message || 'שגיאה באישור');
      }
    });

    card.querySelector('.accounts-unlock-login')?.addEventListener('click', async () => {
      try {
        await confirmAccountEmail(userId);
        showToast('האימייל אושר ב-Auth — המשתמש יכול להתחבר עכשיו');
      } catch (err) {
        showToast(err.message || 'לא ניתן לפתוח כניסה');
      }
    });

    card.querySelector('.accounts-reject')?.addEventListener('click', async () => {
      if (!confirm('לדחות את החשבון? המשתמש לא יוכל להיכנס.')) return;
      try {
        await updateAccountProfile(userId, { status: 'rejected' });
        showToast('החשבון נדחה');
        await renderAccounts(container);
      } catch (err) {
        showToast(err.message || 'שגיאה בדחייה');
      }
    });

    card.querySelector('.accounts-save-perms')?.addEventListener('click', async () => {
      try {
        const workspace_access = readWorkspaceChecks(card, '.accounts-ws');
        if (!workspace_access.length) return showToast('יש לבחור לפחות עמדה אחת');
        const readOnly = !!card.querySelector('.accounts-readonly-check')?.checked;
        await updateAccountProfile(userId, {
          role: roleSelect.value,
          workspace_access,
          read_only: readOnly,
          ...namePatch(card),
        });
        showToast(`הרשאות עודכנו · ${userRoleLabel(roleSelect.value)}${readOnly ? ' · צפייה בלבד' : ''}`);
        await renderAccounts(container);
      } catch (err) {
        showToast(err.message || 'שגיאה בעדכון');
      }
    });

    card.querySelector('.accounts-reset-perms')?.addEventListener('click', async () => {
      try {
        await updateAccountProfile(userId, {
          role: roleSelect.value,
          workspace_access: null,
          ...namePatch(card),
        });
        showToast('חזרה להרשאות לפי תפקיד');
        await renderAccounts(container);
      } catch (err) {
        showToast(err.message || 'שגיאה באיפוס');
      }
    });
  });
}

function wireAuditHandlers(container) {
  const apply = () => {
    container.dataset.auditAction = container.querySelector('#audit-action')?.value || '';
    container.dataset.auditEntity = container.querySelector('#audit-entity')?.value || '';
    container.dataset.auditSearch = container.querySelector('#audit-search')?.value || '';
    renderAccounts(container);
  };
  // הסינון מיידי; בחיפוש — ב-Enter או ביציאה מהשדה
  container.querySelectorAll('#audit-action, #audit-entity, #audit-search').forEach((el) => el.addEventListener('change', apply));
}

export async function renderAccounts(container) {
  const tab = container.dataset.accountsTab || sessionStorage.getItem(TAB_KEY) || 'users';
  container.dataset.accountsTab = tab;
  sessionStorage.setItem(TAB_KEY, tab);

  container.innerHTML = `
    ${tabsHtml(tab)}
    <div class="card"><p class="form-hint">טוען...</p></div>
  `;

  const body = tab === 'audit'
    ? await renderAuditTab(container)
    : await renderUsersTab(container);

  container.innerHTML = `
    ${tabsHtml(tab)}
    ${body}
  `;

  container.querySelectorAll('[data-accounts-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      container.dataset.accountsTab = btn.dataset.accountsTab;
      sessionStorage.setItem(TAB_KEY, btn.dataset.accountsTab);
      renderAccounts(container);
    });
  });

  if (tab === 'audit') wireAuditHandlers(container);
  else wireUsersHandlers(container);
}
