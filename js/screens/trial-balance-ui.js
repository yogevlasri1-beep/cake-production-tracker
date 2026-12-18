/** כספים → «📄 מאזן בוחן מחשבשבת» מ-PDF / צילום (מגרסה 673) */
import {
  parseTrialBalanceFile, validateTrialBalance, classifyTrialBalanceAccounts, saveTrialBalanceImport,
} from '../trial-balance-import.js?v=682';
import { FINANCE_CATEGORY_LABELS } from '../finance-db.js?v=682';
import { escapeHtml, showToast } from '../utils.js?v=682';

const MONTHS = ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני', 'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר'];
const monthLabel = (iso) => {
  const [y, m] = String(iso || '').split('-').map(Number);
  return y && m ? `${MONTHS[m - 1]} ${y}` : '';
};
const money = (n) => `₪${(Math.round((Number(n) || 0) * 100) / 100).toLocaleString('he-IL', { maximumFractionDigits: 2 })}`;

const state = { draft: null, cls: {}, fileName: '', busy: false, periodStart: '', periodEnd: '', saved: null };

function lastMonthBounds() {
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() - 1);
  const y = d.getFullYear();
  const m = d.getMonth() + 1;
  const last = new Date(y, m, 0).getDate();
  const mm = String(m).padStart(2, '0');
  return { periodStart: `${y}-${mm}-01`, periodEnd: `${y}-${mm}-${String(last).padStart(2, '0')}` };
}

function categoryOptions(selected) {
  return Object.entries(FINANCE_CATEGORY_LABELS)
    .map(([id, label]) => `<option value="${id}" ${id === selected ? 'selected' : ''}>${escapeHtml(label)}</option>`).join('');
}

function totalsByCategory() {
  const out = {};
  for (const a of state.draft.accounts) {
    const cat = state.cls[a.accountCode]?.category || '';
    out[cat] = (out[cat] || 0) + (a.debit - a.credit);
  }
  return out;
}

function draftHTML() {
  const d = state.draft;
  const check = validateTrialBalance(d);
  const newCount = d.accounts.filter((a) => !state.cls[a.accountCode]?.saved).length;
  const byCat = totalsByCategory();
  const income = -(byCat.income || 0);
  const expenses = Object.entries(byCat).filter(([c]) => c !== 'income' && c !== 'ignore').reduce((s, [, v]) => s + v, 0);
  return `
    <div class="tb-draft">
      <p class="form-hint">נקראו ${d.accounts.length} חשבונות הכנסות והוצאות${d.companyName ? ` · ${escapeHtml(d.companyName)}` : ''}. חשבונות מאזן (בנקים, לקוחות, ספקים) לא נקראו.</p>
      ${check.ok
        ? `<p class="payroll-ok">✅ כל הקבוצות תואמות ל«סה״כ לקבוצה» בדוח.</p>`
        : `<div class="fin-alert">⚠️ לבדוק לפני שמירה:<ul>${check.warnings.map((w) => `<li>${escapeHtml(w)}</li>`).join('')}</ul></div>`}
      ${d.notes ? `<p class="form-hint">הערת הקריאה: ${escapeHtml(d.notes)}</p>` : ''}
      <div class="finance-period-row">
        <label class="form-label">מתאריך <input type="date" id="tb-start" value="${escapeHtml(state.periodStart)}"></label>
        <label class="form-label">עד תאריך <input type="date" id="tb-end" value="${escapeHtml(state.periodEnd)}"></label>
      </div>
      ${newCount ? `<p class="form-hint">🆕 ${newCount} חשבונות חדשים — בדוק את הסיווג המוצע. מהחודש הבא הסיווג יהיה אוטומטי.</p>` : '<p class="form-hint">כל החשבונות כבר מסווגים מהפעם הקודמת.</p>'}
      <div class="fin-table-wrap">
        <table class="fin-table tb-edit">
          <thead><tr><th>חשבון · סיווג</th><th>חובה</th><th>זכות</th></tr></thead>
          <tbody>${d.accounts.map((a, i) => {
            const c = state.cls[a.accountCode] || {};
            return `
            <tr class="${c.saved ? '' : 'tb-new'}">
              <th>${escapeHtml(a.accountName || a.accountCode)}<small dir="ltr">${escapeHtml(a.accountCode)}${a.sortCode ? ` · ${escapeHtml(a.sortCode)}` : ''}</small>
                <select class="tb-cat" data-code="${escapeHtml(a.accountCode)}">${categoryOptions(c.category)}</select></th>
              <td><input type="number" step="any" inputmode="decimal" class="tb-cell" data-i="${i}" data-f="debit" value="${a.debit || ''}"></td>
              <td><input type="number" step="any" inputmode="decimal" class="tb-cell" data-i="${i}" data-f="credit" value="${a.credit || ''}"></td>
            </tr>`;
          }).join('')}
          </tbody>
          <tfoot>
            <tr><th>סה״כ שורות</th><td>${money(check.sums.debit)}</td><td>${money(check.sums.credit)}</td></tr>
            ${d.plTotal.debit || d.plTotal.credit ? `<tr class="payroll-doc-total"><th>סה״כ בדוח</th><td>${money(d.plTotal.debit)}</td><td>${money(d.plTotal.credit)}</td></tr>` : ''}
          </tfoot>
        </table>
      </div>
      <p class="form-hint">הכנסות: <strong>${money(income)}</strong> · הוצאות (בלי שכר): <strong>${money(expenses)}</strong>. שכר נלקח מדוח המעסיק אם אין שכר במאזן.</p>
      <div class="payroll-actions">
        <button type="button" class="btn btn-primary btn-sm" id="tb-save">💾 שמור מאזן בוחן</button>
        <button type="button" class="btn btn-secondary btn-sm" id="tb-cancel">ביטול</button>
      </div>
    </div>`;
}

export function renderTrialBalanceCard(host, { onSaved } = {}) {
  host.innerHTML = `
    <div class="card tb-card">
      <div class="card-title">📄 מאזן בוחן מחשבשבת</div>
      <p class="form-hint">מעלים את מאזן הבוחן החודשי כ-PDF או צילום. נקרא רק חלק ההכנסות וההוצאות, ונבדק מול שורות «סה״כ לקבוצה».</p>
      ${state.saved ? `<p class="payroll-ok">✅ ${escapeHtml(state.saved)}</p>` : ''}
      <div class="payroll-upload">
        <label class="btn btn-primary btn-sm payroll-file-btn">
          📷 ייבוא מאזן בוחן
          <input type="file" id="tb-file" accept="application/pdf,.pdf,image/*" hidden>
        </label>
        <span class="form-hint" id="tb-status">${state.busy ? 'קורא את הדוח…' : ''}</span>
      </div>
      <div id="tb-draft-host">${state.draft ? draftHTML() : ''}</div>
    </div>`;

  const rerender = () => renderTrialBalanceCard(host, { onSaved });

  host.querySelector('#tb-file')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file || state.busy) return;
    state.busy = true;
    state.saved = null;
    state.fileName = file.name || '';
    const status = host.querySelector('#tb-status');
    if (status) status.textContent = 'קורא את הדוח… (עד חצי דקה)';
    try {
      const tb = await parseTrialBalanceFile(file, { onStatus: (t) => { if (status) status.textContent = t; } });
      if (!tb.accounts.length) throw new Error('לא נמצאו חשבונות הכנסות והוצאות בקובץ');
      state.draft = tb;
      state.cls = await classifyTrialBalanceAccounts(tb.accounts);
      const fallback = lastMonthBounds();
      state.periodStart = tb.periodStart || fallback.periodStart;
      state.periodEnd = tb.periodEnd || fallback.periodEnd;
    } catch (err) {
      state.draft = null;
      showToast(err.message || 'קריאת הדוח נכשלה');
    } finally {
      state.busy = false;
      rerender();
    }
  });

  const keepPeriod = () => {
    state.periodStart = host.querySelector('#tb-start')?.value || state.periodStart;
    state.periodEnd = host.querySelector('#tb-end')?.value || state.periodEnd;
  };
  host.querySelector('#tb-start')?.addEventListener('change', keepPeriod);
  host.querySelector('#tb-end')?.addEventListener('change', keepPeriod);
  host.querySelectorAll('.tb-cell').forEach((inp) => inp.addEventListener('change', () => {
    const a = state.draft?.accounts?.[Number(inp.dataset.i)];
    if (!a) return;
    a[inp.dataset.f] = Number(inp.value) || 0;
    keepPeriod();
    rerender();
  }));
  host.querySelectorAll('.tb-cat').forEach((sel) => sel.addEventListener('change', () => {
    const c = state.cls[sel.dataset.code] || {};
    state.cls[sel.dataset.code] = { ...c, category: sel.value, behavior: '' };
    keepPeriod();
    rerender();
  }));
  host.querySelector('#tb-cancel')?.addEventListener('click', () => {
    state.draft = null;
    rerender();
  });
  host.querySelector('#tb-save')?.addEventListener('click', async (e) => {
    keepPeriod();
    const check = validateTrialBalance(state.draft);
    if (!check.ok && !confirm(`יש ${check.warnings.length} דברים לבדוק:\n• ${check.warnings.join('\n• ')}\n\nלשמור בכל זאת?`)) return;
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      const res = await saveTrialBalanceImport(state.draft, {
        periodStart: state.periodStart,
        periodEnd: state.periodEnd,
        classifications: state.cls,
        fileName: state.fileName,
      });
      state.saved = `מאזן בוחן ל${monthLabel(state.periodStart)} נשמר (${res.rowCount} חשבונות${res.replaced ? ', הוחלף ייבוא קודם' : ''}).`;
      showToast('מאזן הבוחן נשמר ✓');
      state.draft = null;
      rerender();
      if (typeof onSaved === 'function') await onSaved();
    } catch (err) {
      btn.disabled = false;
      showToast(err.message || 'שגיאה בשמירה');
    }
  });
}
