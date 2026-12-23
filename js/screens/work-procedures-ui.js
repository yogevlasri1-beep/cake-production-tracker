/** עמדת מנהל → «📋 נהלי עבודה» (מגרסה 671) */
import {
  loadWorkProcedures, saveWorkProcedure, loadCleaningTasksByFlow, buildWorkProceduresPrintHtml,
} from '../work-procedures.js?v=746';
import { HACCP_TEAM_ROLES, HACCP_PRP_STATUSES, haccpPrpStatusLabel } from '../haccp-db.js?v=746';
import { printRecipeBookDocument } from '../recipe-book-a4.js?v=746';
import { escapeHtml, showToast, formatDateHebrew, todayISO } from '../utils.js?v=746';

async function buildPrintHtml() {
  const [{ procedures }, cleaningByFlow] = await Promise.all([loadWorkProcedures(), loadCleaningTasksByFlow()]);
  return buildWorkProceduresPrintHtml(procedures, { cleaningByFlow });
}

async function shareHtmlFile(html) {
  const filename = `נהלי-עבודה-${todayISO()}.html`;
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const file = new File([blob], filename, { type: blob.type });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: 'נהלי עבודה' });
      return;
    } catch (err) {
      if (err?.name === 'AbortError') return;
    }
  }
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: filename, rel: 'noopener' });
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 2000);
}

function procedureCardHTML(p, cleaningByFlow) {
  const badge = p.saved
    ? `<span class="proc-badge proc-badge-ok">${escapeHtml(haccpPrpStatusLabel(p.status))}${p.lastReviewedAt ? ` · ${escapeHtml(formatDateHebrew(p.lastReviewedAt))}` : ''}</span>`
    : '<span class="proc-badge proc-badge-draft">טקסט מוצע — לא נשמר</span>';
  const roleOpts = HACCP_TEAM_ROLES.map((r) =>
    `<option value="${r.id}" ${r.id === p.fields.responsibleRole ? 'selected' : ''}>${escapeHtml(r.label)}</option>`).join('');
  const statusOpts = HACCP_PRP_STATUSES.filter((s) => s.id !== 'not_started').map((s) =>
    `<option value="${s.id}" ${s.id === (p.saved ? p.status : 'implemented') ? 'selected' : ''}>${escapeHtml(s.label)}</option>`).join('');
  const cleaning = p.topicId === 'cleaning'
    ? `<p class="form-hint proc-extra">🧹 בדוח יצורפו ${cleaningByFlow.reduce((n, c) => n + c.tasks.length, 0)} משימות ניקוי מ-${cleaningByFlow.length} תזרימי ייצור (עורכים אותן בתזרים עצמו).</p>`
    : '';
  return `
    <details class="card proc-card" data-topic="${p.topicId}">
      <summary class="proc-summary">
        <span class="proc-title">${p.icon} ${escapeHtml(p.title)}</span>
        ${badge}
      </summary>
      <div class="proc-body">
        <div class="proc-row">
          <div class="form-group">
            <label>אחראי</label>
            <input type="text" data-f="responsibleText" maxlength="200" value="${escapeHtml(p.fields.responsibleText || '')}">
          </div>
          <div class="form-group">
            <label>תחום</label>
            <select data-f="responsibleRole">${roleOpts}</select>
          </div>
          <div class="form-group">
            <label>סטטוס</label>
            <select data-f="status">${statusOpts}</select>
          </div>
        </div>
        <div class="form-group">
          <label>הנוהל — מטרה ושלבים</label>
          <textarea data-f="procedureSummary" rows="12" maxlength="4000">${escapeHtml(p.fields.procedureSummary || '')}</textarea>
        </div>
        <div class="form-group">
          <label>בדיקה ופעולה בחריגה</label>
          <textarea data-f="monitoringMethod" rows="5" maxlength="2000">${escapeHtml(p.fields.monitoringMethod || '')}</textarea>
        </div>
        <div class="form-group">
          <label>איפה רושמים</label>
          <textarea data-f="records" rows="2" maxlength="1000">${escapeHtml(p.fields.records || '')}</textarea>
        </div>
        ${cleaning}
        <button type="button" class="btn btn-primary btn-sm proc-save">💾 שמור נוהל</button>
      </div>
    </details>`;
}

export async function renderWorkProceduresInManager(host, { refresh } = {}) {
  const [{ planId, procedures }, cleaningByFlow] = await Promise.all([loadWorkProcedures(), loadCleaningTasksByFlow()]);
  const savedCount = procedures.filter((p) => p.saved).length;
  host.innerHTML = `
    <div class="card proc-head-card">
      <div class="card-title">📋 נהלי עבודה</div>
      <p class="form-hint">${savedCount}/${procedures.length} נהלים נשמרו. נוהל שלא נשמר מוצג עם טקסט מוצע — עורכים ולוחצים «שמור נוהל».
        הנהלים נשמרים באותו מקום כמו «תכניות קדם» בעמדת HACCP${planId ? '' : ' (נהלים כלליים — יצטרפו לתכנית HACCP כשתיווצר)'}.</p>
      <div class="proc-actions">
        <button type="button" class="btn btn-primary btn-sm" id="proc-print">🖨️ הדפס / PDF</button>
        <button type="button" class="btn btn-secondary btn-sm" id="proc-share">📤 שתף קובץ</button>
      </div>
    </div>
    ${procedures.map((p) => procedureCardHTML(p, cleaningByFlow)).join('')}`;

  host.querySelector('#proc-print')?.addEventListener('click', async () => {
    printRecipeBookDocument(await buildPrintHtml());
  });
  host.querySelector('#proc-share')?.addEventListener('click', async () => {
    await shareHtmlFile(await buildPrintHtml());
  });

  host.querySelectorAll('.proc-card').forEach((card) => {
    card.querySelector('.proc-save')?.addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      const val = (f) => card.querySelector(`[data-f="${f}"]`)?.value ?? '';
      btn.disabled = true;
      try {
        await saveWorkProcedure(card.dataset.topic, {
          procedureSummary: val('procedureSummary'),
          monitoringMethod: val('monitoringMethod'),
          records: val('records'),
          responsibleText: val('responsibleText'),
          responsibleRole: val('responsibleRole'),
        }, { status: val('status') });
        showToast('הנוהל נשמר ✓');
        if (typeof refresh === 'function') await refresh();
        else await renderWorkProceduresInManager(host, { refresh });
      } catch (err) {
        btn.disabled = false;
        showToast(err.message || 'שגיאה בשמירה');
      }
    });
  });
}
