/** כספים → «👥 שכר — דוח מעסיק» (מגרסה 672): צילום / PDF → בדיקה → שמירה, וכרטיס חודשי */
import {
  parsePayrollFile, validatePayroll, savePayrollImport, loadPayrollByMonth, computePayrollSummary,
  employeeDisplayName,
} from '../payroll-import.js?v=792';
import { escapeHtml, showToast } from '../utils.js?v=792';

const MONTHS = ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני', 'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר'];
const monthLabel = (m) => {
  const [y, mm] = String(m || '').split('-').map(Number);
  return y && mm ? `${MONTHS[mm - 1]} ${y}` : String(m || '');
};
const money = (n) => (n == null ? '—' : `₪${Math.round(Number(n) || 0).toLocaleString('he-IL')}`);
const hrs = (n) => (Number(n) || 0).toLocaleString('he-IL', { maximumFractionDigits: 1 });

const state = { draft: null, fileName: '', busy: false, selectedMonth: '' };

function lastMonthISO() {
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() - 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function summaryTableHTML(summary) {
  return `
    <div class="fin-table-wrap">
      <table class="fin-table payroll-table">
        <thead><tr><th>עובד</th><th>עלות מעסיק</th><th>שעות</th><th>לשעה</th><th>ברוטו</th><th>נטו</th></tr></thead>
        <tbody>${summary.employees.map((e) => `
          <tr class="${e.flag ? 'payroll-flag' : ''}">
            <th>${escapeHtml(employeeDisplayName(e))}${e.flag ? `<small>${escapeHtml(e.flag)}</small>` : ''}</th>
            <td>${money(e.employerCost)}</td>
            <td>${hrs(e.hours)}</td>
            <td><strong>${e.costPerHour == null ? '—' : money(e.costPerHour)}</strong></td>
            <td>${money(e.gross)}</td>
            <td>${money(e.netPay)}</td>
          </tr>`).join('')}
        </tbody>
        <tfoot><tr><th>סה״כ ${summary.employeeCount} עובדים</th><td>${money(summary.employerCost)}</td><td>${hrs(summary.hours)}</td>
          <td><strong>${money(summary.costPerHour)}</strong></td><td>${money(summary.gross)}</td><td>${money(summary.netPay)}</td></tr></tfoot>
      </table>
    </div>`;
}

function kpisHTML(summary) {
  return `
    <div class="fin-kpis">
      <div class="fin-kpi"><span>עלות מעסיק</span><strong>${money(summary.employerCost)}</strong></div>
      <div class="fin-kpi"><span>שעות בפועל</span><strong>${hrs(summary.hours)}</strong></div>
      <div class="fin-kpi"><span>עלות לשעת עבודה</span><strong>${money(summary.costPerHour)}</strong><em>ממוצע</em></div>
      <div class="fin-kpi"><span>עובדים</span><strong>${summary.employeeCount}</strong></div>
    </div>`;
}

function draftHTML() {
  const d = state.draft;
  const check = validatePayroll(d);
  const summary = computePayrollSummary(d.employees);
  return `
    <div class="payroll-draft">
      <p class="form-hint">נקראו ${d.employees.length} עובדים${d.companyName ? ` · ${escapeHtml(d.companyName)}` : ''}. אפשר לתקן מספר ישירות בטבלה לפני השמירה.</p>
      ${check.ok
        ? `<p class="payroll-ok">✅ הסכומים תואמים לשורת הסה״כ בדוח (${money(check.sums.employerCost)}, ${hrs(check.sums.hoursActual)} שעות).</p>`
        : `<div class="fin-alert">⚠️ לבדוק לפני שמירה:<ul>${check.warnings.map((w) => `<li>${escapeHtml(w)}</li>`).join('')}</ul></div>`}
      ${d.notes ? `<p class="form-hint">הערת הקריאה: ${escapeHtml(d.notes)}</p>` : ''}
      <label class="form-label payroll-month">חודש הדוח
        <input type="month" id="payroll-month" value="${escapeHtml(d.month || lastMonthISO())}">
      </label>
      <div class="fin-table-wrap">
        <table class="fin-table payroll-edit">
          <thead><tr><th>עובד</th><th>עלות מעסיק</th><th>שעות בפועל</th><th>ברוטו</th><th>נטו</th></tr></thead>
          <tbody>${d.employees.map((e, i) => `
            <tr>
              <th>${escapeHtml(employeeDisplayName(e))}</th>
              ${['employerCost', 'hoursActual', 'gross', 'netPay'].map((f) => `
                <td><input type="number" inputmode="decimal" step="any" class="payroll-cell" data-i="${i}" data-f="${f}" value="${e[f]}"></td>`).join('')}
            </tr>`).join('')}
          </tbody>
          <tfoot><tr><th>סה״כ שורות</th><td>${money(check.sums.employerCost)}</td><td>${hrs(check.sums.hoursActual)}</td><td>${money(check.sums.gross)}</td><td>${money(check.sums.netPay)}</td></tr>
            ${d.totals?.employerCost ? `<tr class="payroll-doc-total"><th>סה״כ בדוח</th><td>${money(d.totals.employerCost)}</td><td>${hrs(d.totals.hoursActual)}</td><td>${money(d.totals.gross)}</td><td>${money(d.totals.netPay)}</td></tr>` : ''}
          </tfoot>
        </table>
      </div>
      <p class="form-hint">עלות לשעה ממוצעת: <strong>${money(summary.costPerHour)}</strong>.</p>
      <div class="payroll-actions">
        <button type="button" class="btn btn-primary btn-sm" id="payroll-save">💾 שמור דוח</button>
        <button type="button" class="btn btn-secondary btn-sm" id="payroll-cancel">ביטול</button>
      </div>
    </div>`;
}

export async function renderPayrollCard(host, { onSaved, month: shownMonth = '' } = {}) {
  const byMonth = await loadPayrollByMonth();
  const months = Object.keys(byMonth).sort().reverse();
  // מסך הכספים בוחר את החודש לכל הדוחות יחד; בלי בחירה — החודש האחרון שיש לו דוח
  if (shownMonth) state.selectedMonth = shownMonth;
  else if (!state.selectedMonth || !byMonth[state.selectedMonth]) state.selectedMonth = months[0] || '';
  const current = state.selectedMonth ? byMonth[state.selectedMonth] : null;

  host.innerHTML = `
    <div class="payroll-card">
      ${!shownMonth && months.length > 1 ? `
        <div class="payroll-months">${months.map((m) => `
          <button type="button" class="chip${m === state.selectedMonth ? ' is-active' : ''}" data-month="${m}">${escapeHtml(monthLabel(m))}</button>`).join('')}
        </div>` : ''}
      ${current ? `${kpisHTML(current.summary)}${summaryTableHTML(current.summary)}
        <p class="form-hint">עלות לשעה = עלות מעסיק ÷ שעות בפועל. מסומן: מעט שעות, או עלות לשעה גבוהה פי 1.5 / נמוכה מ-60% מהממוצע.</p>`
        : `<p class="form-hint">${shownMonth ? `אין דוח מעסיק ל${escapeHtml(monthLabel(shownMonth))}` : 'עוד לא יובא דוח מעסיק'}. צלם את המסך בשיקלולית או דף מודפס, או העלה PDF.</p>`}
      <div class="payroll-upload">
        <label class="btn btn-primary btn-sm payroll-file-btn">
          📷 ${current ? 'ייבוא דוח נוסף' : 'ייבוא דוח מעסיק'}
          <input type="file" id="payroll-file" accept="image/*,application/pdf,.pdf" hidden>
        </label>
        <span class="form-hint" id="payroll-status">${state.busy ? 'קורא את הדוח…' : ''}</span>
      </div>
      <div id="payroll-draft-host">${state.draft ? draftHTML() : ''}</div>
    </div>`;

  const rerender = () => renderPayrollCard(host, { onSaved, month: shownMonth });

  host.querySelectorAll('[data-month]').forEach((b) => b.addEventListener('click', () => {
    state.selectedMonth = b.dataset.month;
    rerender();
  }));

  host.querySelector('#payroll-file')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file || state.busy) return;
    state.busy = true;
    state.fileName = file.name || '';
    const status = host.querySelector('#payroll-status');
    if (status) status.textContent = 'קורא את הדוח… (עד חצי דקה)';
    try {
      state.draft = await parsePayrollFile(file, { onStatus: (t) => { if (status) status.textContent = t; } });
      if (!state.draft.employees.length) throw new Error('לא נמצאו עובדים בתמונה — נסה צילום חד יותר, ישר ומלא');
    } catch (err) {
      state.draft = null;
      showToast(err.message || 'קריאת הדוח נכשלה');
    } finally {
      state.busy = false;
      rerender();
    }
  });

  host.querySelectorAll('.payroll-cell').forEach((inp) => inp.addEventListener('change', () => {
    const e = state.draft?.employees?.[Number(inp.dataset.i)];
    if (!e) return;
    e[inp.dataset.f] = Number(inp.value) || 0;
    const monthVal = host.querySelector('#payroll-month')?.value;
    if (monthVal) state.draft.month = monthVal;
    rerender();
  }));
  host.querySelector('#payroll-month')?.addEventListener('change', (e) => {
    if (state.draft) state.draft.month = e.target.value;
  });
  host.querySelector('#payroll-cancel')?.addEventListener('click', () => {
    state.draft = null;
    rerender();
  });
  host.querySelector('#payroll-save')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    const month = host.querySelector('#payroll-month')?.value || state.draft?.month;
    if (!month) return showToast('בחר חודש');
    const check = validatePayroll(state.draft);
    if (!check.ok && !confirm(`יש ${check.warnings.length} דברים לבדוק:\n• ${check.warnings.join('\n• ')}\n\nלשמור בכל זאת?`)) return;
    const already = (await loadPayrollByMonth())[month];
    if (already && !confirm(`כבר יש דוח מעסיק ל${monthLabel(month)}. להחליף אותו?`)) return;
    btn.disabled = true;
    try {
      await savePayrollImport(state.draft, { month, fileName: state.fileName });
      showToast(`דוח מעסיק ל${monthLabel(month)} נשמר ✓`);
      state.draft = null;
      state.selectedMonth = month;
      await rerender();
      if (typeof onSaved === 'function') await onSaved(month);
    } catch (err) {
      btn.disabled = false;
      showToast(err.message || 'שגיאה בשמירה');
    }
  });
}
