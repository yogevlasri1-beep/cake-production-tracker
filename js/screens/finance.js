import { escapeHtml, showToast, todayISO } from '../utils.js?v=735';
import {
  FINANCE_CATEGORIES,
  FINANCE_CATEGORY_LABELS,
  FINANCE_BEHAVIORS,
  FINANCE_REPORT_TYPES,
  FINANCE_SOURCES,
  listFinanceAccountMap,
  requireManualPeriod,
} from '../finance-db.js?v=735';
import {
  FINANCE_COLUMN_ROLES,
  FINANCE_COLUMN_ROLE_LABELS,
  FINANCE_ENCODINGS,
  parseFinanceSpreadsheet,
  previewRows,
  guessColumnMapping,
  getSavedFinanceColumnMapping,
  saveFinanceColumnMapping,
  extractMappedLines,
  uniqueAccountsFromLines,
  mappingHasRequiredRoles,
  commitFinanceImport,
} from '../finance-import.js?v=735';
import {
  loadMonthlyProfitability, PROFIT_EXPENSE_ORDER, expenseCategoryLabel, MATERIALS_GAP_ALERT_PCT,
} from '../finance-profit.js?v=735';
import { openActionsMenu } from '../modal.js?v=735';
import { bindSetupParts, setPartOpen, setupPartHTML } from './flow-setup.js?v=735';

export function financeMeta() {
  return { title: 'כספים', subtitle: 'רווח חודשי' };
}

function monthBounds(iso) {
  const [y, m] = String(iso || todayISO()).split('-').map(Number);
  const last = new Date(y, m, 0).getDate();
  return {
    periodStart: `${y}-${String(m).padStart(2, '0')}-01`,
    periodEnd: `${y}-${String(m).padStart(2, '0')}-${String(last).padStart(2, '0')}`,
  };
}

function defaultWizard() {
  const period = monthBounds(todayISO());
  return {
    step: 1,
    file: null,
    fileName: '',
    encoding: FINANCE_ENCODINGS.utf8,
    encodingManual: false,
    detectedEncoding: FINANCE_ENCODINGS.utf8,
    reportType: FINANCE_REPORT_TYPES.trial_balance,
    source: FINANCE_SOURCES.hashavshevet,
    periodStart: period.periodStart,
    periodEnd: period.periodEnd,
    sheets: [],
    sheetName: '',
    bySheet: null,
    rows: [],
    startRow: 1,
    columnMapping: {},
    classifications: {},
    result: null,
  };
}

let wizard = defaultWizard();

function defaultBehaviorFor(category) {
  if (category === FINANCE_CATEGORIES.rent
    || category === FINANCE_CATEGORIES.admin
    || category === FINANCE_CATEGORIES.depreciation) {
    return FINANCE_BEHAVIORS.fixed;
  }
  return FINANCE_BEHAVIORS.variable;
}

function stepTitle(step) {
  return ['העלאה', 'תצוגה מקדימה', 'מיפוי עמודות', 'סיווג חשבונות'][step - 1] || '';
}

function categoryOptions(selected) {
  return Object.keys(FINANCE_CATEGORIES).map((key) => (
    `<option value="${key}" ${selected === key ? 'selected' : ''}>${escapeHtml(FINANCE_CATEGORY_LABELS[key])}</option>`
  )).join('');
}

function roleOptions(selected) {
  return Object.keys(FINANCE_COLUMN_ROLES).map((key) => (
    `<option value="${key}" ${selected === key ? 'selected' : ''}>${escapeHtml(FINANCE_COLUMN_ROLE_LABELS[key])}</option>`
  )).join('');
}

function renderPreviewTable(rows) {
  const preview = previewRows(rows, 20);
  if (!preview.length) return '<p class="form-hint">אין שורות בקובץ</p>';
  const width = preview.reduce((max, row) => Math.max(max, row.length), 0);
  const head = Array.from({ length: width }, (_, i) => `<th>עמודה ${i + 1}</th>`).join('');
  const body = preview.map((row, idx) => {
    const cells = Array.from({ length: width }, (_, i) => `<td>${escapeHtml(row[i] ?? '')}</td>`).join('');
    return `<tr><th>${idx + 1}</th>${cells}</tr>`;
  }).join('');
  return `
    <div class="finance-preview-wrap">
      <table class="finance-preview-table">
        <thead><tr><th>#</th>${head}</tr></thead>
        <tbody>${body}</tbody>
      </table>
    </div>`;
}

function currentLines() {
  return extractMappedLines(wizard.rows, wizard.startRow, wizard.columnMapping);
}

function renderStep(container) {
  const steps = [1, 2, 3, 4].map((n) => (
    `<span class="finance-step-dot${wizard.step === n ? ' is-active' : ''}${wizard.step > n ? ' is-done' : ''}">${n}</span>`
  )).join('<span class="finance-step-line"></span>');

  let body = '';
  if (wizard.step === 1) {
    body = `
      <label class="form-label">קובץ (xlsx או csv)
        <input type="file" id="finance-file" accept=".xlsx,.xls,.csv,text/csv,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet">
      </label>
      <p class="form-hint" id="finance-file-name">${wizard.fileName ? escapeHtml(wizard.fileName) : 'לא נבחר קובץ'}</p>
      <label class="form-label">סוג דוח
        <select id="finance-report-type">
          <option value="trial_balance" ${wizard.reportType === 'trial_balance' ? 'selected' : ''}>מאזן בוחן</option>
          <option value="payroll" ${wizard.reportType === 'payroll' ? 'selected' : ''}>שכר</option>
        </select>
      </label>
      <label class="form-label">מקור
        <select id="finance-source">
          <option value="hashavshevet" ${wizard.source === 'hashavshevet' ? 'selected' : ''}>חשבשבת</option>
          <option value="payroll" ${wizard.source === 'payroll' ? 'selected' : ''}>תוכנת שכר</option>
          <option value="other" ${wizard.source === 'other' ? 'selected' : ''}>אחר</option>
        </select>
      </label>
      <label class="form-label">קידוד (csv)
        <select id="finance-encoding">
          <option value="utf-8" ${wizard.encoding === 'utf-8' ? 'selected' : ''}>UTF-8</option>
          <option value="windows-1255" ${wizard.encoding === 'windows-1255' ? 'selected' : ''}>Windows-1255</option>
        </select>
      </label>
      <p class="form-hint">זוהה אוטומטית: ${escapeHtml(wizard.detectedEncoding)}. אפשר להחליף ידנית אם העברית משובשת.</p>
      ${wizard.sheets.length > 1 ? `
        <label class="form-label">גיליון
          <select id="finance-sheet">
            ${wizard.sheets.map((name) => `<option value="${escapeHtml(name)}" ${name === wizard.sheetName ? 'selected' : ''}>${escapeHtml(name)}</option>`).join('')}
          </select>
        </label>` : ''}
      <div class="finance-period-row">
        <label class="form-label">מתאריך
          <input type="date" id="finance-period-start" value="${escapeHtml(wizard.periodStart)}">
        </label>
        <label class="form-label">עד תאריך
          <input type="date" id="finance-period-end" value="${escapeHtml(wizard.periodEnd)}">
        </label>
      </div>
      <p class="form-hint">התקופה נבחרת כאן ידנית. תאריך מהקובץ לא קובע אותה.</p>`;
  } else if (wizard.step === 2) {
    body = `
      <label class="form-label">שורת נתונים ראשונה (1 = השורה הראשונה בקובץ)
        <input type="number" id="finance-start-row" min="1" step="1" value="${wizard.startRow + 1}">
      </label>
      <p class="form-hint">20 השורות הראשונות כפי שנקראו — כולל כותרות.</p>
      ${renderPreviewTable(wizard.rows)}`;
  } else if (wizard.step === 3) {
    const header = wizard.startRow > 0 ? (wizard.rows[wizard.startRow - 1] || []) : [];
    const sample = wizard.rows[wizard.startRow] || [];
    const width = Math.max(header.length, sample.length, ...wizard.rows.slice(0, 5).map((r) => r.length));
    const rowsHtml = Array.from({ length: width }, (_, idx) => `
      <tr>
        <td>${idx + 1}</td>
        <td>${escapeHtml(header[idx] ?? '')}</td>
        <td>${escapeHtml(sample[idx] ?? '')}</td>
        <td>
          <select class="finance-col-role" data-col="${idx}">
            ${roleOptions(wizard.columnMapping[idx] || FINANCE_COLUMN_ROLES.ignore)}
          </select>
        </td>
      </tr>`).join('');
    body = `
      <p class="form-hint">לכל עמודה בוחרים מה היא. המיפוי נשמר לסוג הדוח הזה.</p>
      <div class="finance-preview-wrap">
        <table class="finance-preview-table">
          <thead><tr><th>#</th><th>כותרת</th><th>דוגמה</th><th>תפקיד</th></tr></thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>`;
  } else {
    const lines = currentLines();
    const accounts = uniqueAccountsFromLines(lines);
    const rowsHtml = accounts.map((acc) => {
      const cls = wizard.classifications[acc.accountCode] || {};
      return `
        <tr>
          <td dir="ltr">${escapeHtml(acc.accountCode)}</td>
          <td>${escapeHtml(cls.accountName || acc.accountName || '')}</td>
          <td>
            <select class="finance-acc-cat" data-code="${escapeHtml(acc.accountCode)}">
              <option value="">— בחר —</option>
              ${categoryOptions(cls.category)}
            </select>
          </td>
          <td>
            <select class="finance-acc-beh" data-code="${escapeHtml(acc.accountCode)}">
              <option value="variable" ${cls.behavior === 'variable' || !cls.behavior ? 'selected' : ''}>משתנה</option>
              <option value="fixed" ${cls.behavior === 'fixed' ? 'selected' : ''}>קבוע</option>
            </select>
          </td>
        </tr>`;
    }).join('');
    body = `
      <p class="form-hint">${accounts.length} חשבונות מתוך ${lines.length} שורות. סיווג שנשמר ימולא אוטומטית בפעם הבאה.</p>
      <div class="finance-preview-wrap">
        <table class="finance-preview-table">
          <thead><tr><th>קוד</th><th>שם</th><th>קטגוריה</th><th>התנהגות</th></tr></thead>
          <tbody>${rowsHtml || '<tr><td colspan="4">אין שורות אחרי המיפוי</td></tr>'}</tbody>
        </table>
      </div>
      ${wizard.result ? `<p class="form-hint" style="color:var(--success,#16a34a)">יובאו ${wizard.result.rowCount} שורות${wizard.result.replaced ? ' (הוחלף ייבוא קודם לאותה תקופה)' : ''}.</p>` : ''}`;
  }

  container.innerHTML = `
    <div class="finance-wizard">
      <button type="button" class="btn btn-secondary btn-sm" id="finance-back-backup">← חזרה לגיבוי</button>
      <div class="card" style="margin-top:12px">
        <div class="finance-steps">${steps}</div>
        <div class="card-title">${escapeHtml(stepTitle(wizard.step))}</div>
        ${body}
        <div class="finance-wizard-nav">
          <button type="button" class="btn btn-secondary" id="finance-prev" ${wizard.step === 1 ? 'disabled' : ''}>חזרה</button>
          ${wizard.step < 4
            ? `<button type="button" class="btn btn-primary" id="finance-next">הבא</button>`
            : `<button type="button" class="btn btn-primary" id="finance-commit">ייבא</button>`}
        </div>
      </div>
    </div>`;
}

async function loadFileIntoWizard(file, encoding) {
  const parsed = await parseFinanceSpreadsheet(file, { encoding });
  wizard.file = file;
  wizard.fileName = parsed.fileName;
  wizard.detectedEncoding = parsed.detectedEncoding;
  if (!wizard.encodingManual) wizard.encoding = parsed.encoding;
  wizard.sheets = parsed.sheets;
  wizard.sheetName = parsed.sheetName;
  wizard.bySheet = parsed.bySheet || null;
  wizard.rows = parsed.rows;
  if (!Object.keys(wizard.columnMapping).length) {
    const saved = await getSavedFinanceColumnMapping(wizard.reportType);
    wizard.columnMapping = saved || guessColumnMapping(parsed.rows[0] || []);
    wizard.startRow = saved ? wizard.startRow : (parsed.rows.length > 1 ? 1 : 0);
  }
}

async function applySavedMapForType() {
  const saved = await getSavedFinanceColumnMapping(wizard.reportType);
  if (saved) wizard.columnMapping = saved;
  else if (wizard.rows[0]) wizard.columnMapping = guessColumnMapping(wizard.rows[0]);
}

async function hydrateClassifications() {
  const lines = currentLines();
  const accounts = uniqueAccountsFromLines(lines);
  const existing = await listFinanceAccountMap();
  const byCode = new Map(existing.map((row) => [row.accountCode, row]));
  const next = { ...wizard.classifications };
  for (const acc of accounts) {
    if (next[acc.accountCode]?.category) continue;
    const prev = byCode.get(acc.accountCode);
    next[acc.accountCode] = {
      accountCode: acc.accountCode,
      accountName: acc.accountName || prev?.accountName || '',
      category: prev?.category || '',
      behavior: prev?.behavior || defaultBehaviorFor(prev?.category),
    };
  }
  wizard.classifications = next;
}

function bind(container, opts) {
  const { navigate, openBackup } = opts || {};
  document.getElementById('finance-back-backup')?.addEventListener('click', () => {
    if (typeof openBackup === 'function') openBackup();
    else navigate?.('backup');
  });

  document.getElementById('finance-file')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      wizard.encodingManual = false;
      wizard.columnMapping = {};
      await loadFileIntoWizard(file);
      renderFinance(container, opts);
    } catch (err) {
      showToast(err.message || 'לא ניתן לקרוא את הקובץ');
    }
  });

  document.getElementById('finance-report-type')?.addEventListener('change', async (e) => {
    wizard.reportType = e.target.value;
    await applySavedMapForType();
  });
  document.getElementById('finance-source')?.addEventListener('change', (e) => {
    wizard.source = e.target.value;
  });
  document.getElementById('finance-encoding')?.addEventListener('change', async (e) => {
    wizard.encoding = e.target.value;
    wizard.encodingManual = true;
    if (wizard.file) {
      try {
        await loadFileIntoWizard(wizard.file, wizard.encoding);
        renderFinance(container, opts);
      } catch (err) {
        showToast(err.message || 'שגיאת קידוד');
      }
    }
  });
  document.getElementById('finance-sheet')?.addEventListener('change', (e) => {
    wizard.sheetName = e.target.value;
    wizard.rows = wizard.bySheet?.[wizard.sheetName] || wizard.rows;
    wizard.columnMapping = guessColumnMapping(wizard.rows[0] || []);
    renderFinance(container, opts);
  });
  document.getElementById('finance-period-start')?.addEventListener('change', (e) => {
    wizard.periodStart = e.target.value;
  });
  document.getElementById('finance-period-end')?.addEventListener('change', (e) => {
    wizard.periodEnd = e.target.value;
  });
  document.getElementById('finance-start-row')?.addEventListener('change', (e) => {
    wizard.startRow = Math.max(0, Number(e.target.value) - 1);
  });
  container.querySelectorAll('.finance-col-role').forEach((sel) => {
    sel.addEventListener('change', () => {
      wizard.columnMapping[Number(sel.dataset.col)] = sel.value;
    });
  });
  container.querySelectorAll('.finance-acc-cat').forEach((sel) => {
    sel.addEventListener('change', () => {
      const code = sel.dataset.code;
      const prev = wizard.classifications[code] || { accountCode: code };
      wizard.classifications[code] = {
        ...prev,
        category: sel.value,
        behavior: prev.behavior || defaultBehaviorFor(sel.value),
      };
    });
  });
  container.querySelectorAll('.finance-acc-beh').forEach((sel) => {
    sel.addEventListener('change', () => {
      const code = sel.dataset.code;
      const prev = wizard.classifications[code] || { accountCode: code };
      wizard.classifications[code] = { ...prev, behavior: sel.value };
    });
  });

  document.getElementById('finance-prev')?.addEventListener('click', () => {
    wizard.step = Math.max(1, wizard.step - 1);
    wizard.result = null;
    renderFinance(container, opts);
  });

  document.getElementById('finance-next')?.addEventListener('click', async () => {
    try {
      if (wizard.step === 1) {
        if (!wizard.rows.length) throw new Error('יש לבחור קובץ');
        requireManualPeriod(wizard.periodStart, wizard.periodEnd);
        wizard.step = 2;
      } else if (wizard.step === 2) {
        const start = Number(document.getElementById('finance-start-row')?.value);
        wizard.startRow = Number.isFinite(start) ? Math.max(0, start - 1) : 1;
        if (!Object.keys(wizard.columnMapping).length) {
          wizard.columnMapping = guessColumnMapping(wizard.rows[Math.max(0, wizard.startRow - 1)] || wizard.rows[0] || []);
        }
        wizard.step = 3;
      } else if (wizard.step === 3) {
        if (!mappingHasRequiredRoles(wizard.columnMapping)) {
          throw new Error('יש למפות עמודת קוד חשבון ועמודת סכום');
        }
        await saveFinanceColumnMapping(wizard.reportType, wizard.columnMapping);
        await hydrateClassifications();
        wizard.step = 4;
      }
      renderFinance(container, opts);
    } catch (err) {
      showToast(err.message || 'יש להשלים את השלב');
    }
  });

  document.getElementById('finance-commit')?.addEventListener('click', async () => {
    const btn = document.getElementById('finance-commit');
    if (btn) { btn.disabled = true; btn.textContent = 'מייבא...'; }
    try {
      requireManualPeriod(wizard.periodStart, wizard.periodEnd);
      const lines = currentLines();
      const result = await commitFinanceImport({
        source: wizard.source,
        reportType: wizard.reportType,
        periodStart: wizard.periodStart,
        periodEnd: wizard.periodEnd,
        fileName: wizard.fileName,
        columnMapping: wizard.columnMapping,
        lines,
        classifications: wizard.classifications,
      });
      wizard.result = result;
      showToast(`יובאו ${result.rowCount} שורות ✓`);
      renderFinance(container, opts);
    } catch (err) {
      showToast(err.message || 'הייבוא נכשל');
      if (btn) { btn.disabled = false; btn.textContent = 'ייבא'; }
    }
  });
}

const MONTH_NAMES = ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני', 'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר'];

export function formatFinanceMonth(month) {
  const [y, m] = String(month || '').split('-').map(Number);
  return y && m ? `${MONTH_NAMES[m - 1]} ${y}` : String(month || '');
}

const money = (n) => (n == null ? '—' : `₪${Math.round(Number(n) || 0).toLocaleString('he-IL')}`);
const pctText = (n) => (n == null ? '—' : `${n}%`);
const signCls = (n) => (n == null ? '' : n < 0 ? ' fin-neg' : ' fin-pos');

/** החודש שמוצג בכניסה: האחרון שיש לו דוח, ואם אין — החודש המלא האחרון */
export function defaultFinanceMonth(rows, today = todayISO()) {
  const withReport = rows.find((r) => r.hasFinance || r.hasPayroll);
  return (withReport || rows.find((r) => r.month < today.slice(0, 7)) || rows[0])?.month || today.slice(0, 7);
}

/** חודש אחד: מה שהאפליקציה חישבה מול מה שהיה בפועל */
export function renderFinanceMonthHTML(row) {
  if (!row) return '<p class="form-hint">עוד אין ייצור או דוחות.</p>';
  const missing = '<span class="fin-miss">חסר</span>';
  const none = '<span class="fin-missing">—</span>';
  const line = (label, app, actual, cls = '') => `<tr class="${cls}"><th>${label}</th><td>${app}</td><td>${actual}</td></tr>`;
  const profit = (value, pct) => `<strong class="${signCls(value)}">${money(value)}</strong> <small>${pctText(pct)}</small>`;
  const f = row.hasFinance;
  const payroll = f ? (row.expenses?.payroll || 0) : (row.hasPayroll ? row.laborCost : null);
  const others = f ? PROFIT_EXPENSE_ORDER.filter((c) => !['materials', 'packaging', 'payroll'].includes(c) && row.expenses?.[c]) : [];
  const notes = [];
  if (row.materialsGapAlert) notes.push(`חומרים בפועל ${row.materialsGap > 0 ? 'גבוהים' : 'נמוכים'} ב-${Math.abs(row.materialsGapPct)}% ממה שהמתכונים אומרים (${money(Math.abs(row.materialsGap))})`);
  if (row.unclassified?.length) notes.push(`${row.unclassified.length} חשבונות בלי סיווג לא נספרו`);
  if (row.missingCost?.length) notes.push(`${row.missingCost.length} מוצרים בלי עלות. ${money(row.uncountedValue)} לא נכנסו לרווח`);
  const info = [
    'הרווח באפליקציה הוא על חומרים בלבד',
    !f && row.hasPayroll ? `אחרי שכר: ${money(row.profitAfterLabor)} (${pctText(row.profitAfterLaborPct)})` : '',
    row.hasPayroll && row.laborCostPerHour ? `שעת עבודה ${money(row.laborCostPerHour)}` : '',
    f && row.costPerUnit != null ? `עלות אמיתית ליחידה ${money(row.costPerUnit)}` : '',
  ].filter(Boolean);
  return `
    <table class="fin-month">
      <colgroup><col><col class="fin-col"><col class="fin-col"></colgroup>
      <thead><tr><th></th><th>לפי האפליקציה</th><th>בפועל</th></tr></thead>
      <tbody>
        ${line('הכנסות', money(row.productionValue), f ? money(row.revenue) : missing)}
        ${line('חומרים ואריזה', money(row.theoreticalCost), f ? money(row.materialsActual) : missing)}
        ${line('שכר', none, payroll ? money(payroll) : missing)}
        ${f ? others.map((c) => line(escapeHtml(expenseCategoryLabel(c)), none, money(row.expenses[c]))).join('') : line('חשמל, שכירות ועוד', none, missing)}
        ${line('רווח', profit(row.theoreticalProfit, row.theoreticalMarginPct), f ? profit(row.operatingProfit, row.operatingMarginPct) : '<span class="fin-missing">אחרי העלאה</span>', 'fin-total')}
      </tbody>
    </table>
    ${notes.map((n) => `<p class="fin-alert">${n}</p>`).join('')}
    <p class="form-hint fin-info">${info.join(' · ')}</p>`;
}

/** 12 חודשים בטבלה אחת */
export function renderProfitDashboardHTML(rows = []) {
  const recent = rows.slice(0, 12);
  if (!recent.length) return '<p class="form-hint">עוד אין ייצור או דוחות.</p>';
  const expenseCols = PROFIT_EXPENSE_ORDER.filter((c) => recent.some((r) => r.expenses?.[c]));
  const head = `<tr>
      <th>חודש</th><th>יחידות</th><th>ערך ייצור</th><th>חומרים לפי מתכון</th><th>רווח על חומרים</th>
      <th class="fin-sep">שכר (דוח מעסיק)</th><th>שכר % מערך</th><th>לשעה</th>
      <th class="fin-sep">דוח</th><th>הכנסות</th><th>חומרים בפועל</th><th>פער חומרים</th>
      ${expenseCols.filter((c) => c !== 'materials' && c !== 'packaging').map((c) => `<th>${escapeHtml(expenseCategoryLabel(c))}</th>`).join('')}
      <th>רווח תפעולי</th><th>%</th><th>עלות ליחידה</th></tr>`;
  const body = recent.map((r) => `<tr>
      <th>${escapeHtml(formatFinanceMonth(r.month))}</th>
      <td>${Math.round(r.units).toLocaleString('he-IL')}</td>
      <td>${money(r.productionValue)}</td>
      <td>${money(r.theoreticalCost)}</td>
      <td class="${signCls(r.theoreticalProfit)}">${money(r.theoreticalProfit)} <small>${pctText(r.theoreticalMarginPct)}</small></td>
      <td class="fin-sep">${r.hasPayroll ? money(r.laborCost) : '<span class="fin-missing">חסר</span>'}</td>
      <td>${r.hasPayroll ? pctText(r.laborPctOfValue) : ''}</td>
      <td>${r.hasPayroll ? money(r.laborCostPerHour) : ''}</td>
      <td class="fin-sep">${r.hasFinance ? '✅' : '<span class="fin-missing">חסר</span>'}</td>
      <td>${r.hasFinance ? money(r.revenue) : ''}</td>
      <td>${r.hasFinance ? money(r.materialsActual) : ''}</td>
      <td class="${r.materialsGapAlert ? 'fin-neg' : ''}">${r.hasFinance ? `${money(r.materialsGap)} <small>${pctText(r.materialsGapPct)}</small>` : ''}</td>
      ${expenseCols.filter((c) => c !== 'materials' && c !== 'packaging').map((c) => `<td>${r.hasFinance ? money(r.expenses?.[c] || 0) : ''}</td>`).join('')}
      <td class="${r.hasFinance ? signCls(r.operatingProfit) : ''}">${r.hasFinance ? money(r.operatingProfit) : ''}</td>
      <td>${r.hasFinance ? pctText(r.operatingMarginPct) : ''}</td>
      <td>${r.hasFinance ? money(r.costPerUnit) : ''}</td>
    </tr>`).join('');
  return `
    <div class="fin-table-wrap">
      <table class="fin-table">
        <thead>${head}</thead>
        <tbody>${body}</tbody>
      </table>
    </div>
    <p class="form-hint">גוללים הצידה לשאר העמודות. «חומרים לפי מתכון» כולל אריזה ועלויות נוספות. «פער חומרים» = מה שנקנה בפועל פחות מה שהייצור היה אמור לצרוך. מעל ${MATERIALS_GAP_ALERT_PCT}% מסומן באדום.</p>`;
}

let selectedMonth = '';

const UPLOADS = [
  ['fin-tb', '📄 מאזן בוחן מחשבשבת: צילום או PDF', '#tb-file'],
  ['fin-payroll', '👥 דוח מעסיק (שכר): צילום או PDF', '#payroll-file'],
  ['fin-excel', '📊 קובץ Excel או CSV', '#finance-file'],
];

export async function renderFinance(container, opts = {}) {
  let rows;
  try {
    rows = await loadMonthlyProfitability();
  } catch (err) {
    container.innerHTML = `<div class="card"><p class="form-hint">שגיאה בחישוב: ${escapeHtml(err.message || String(err))}</p></div>`;
    return;
  }
  if (!selectedMonth) selectedMonth = defaultFinanceMonth(rows);
  const months = [...new Set([selectedMonth, ...rows.map((r) => r.month)])].sort().reverse();
  const row = rows.find((r) => r.month === selectedMonth);
  const monthName = formatFinanceMonth(selectedMonth);
  const wizardOpen = wizard.step > 1 || !!wizard.fileName || !!wizard.result;
  const status = (has) => (has ? `✓ ${monthName}` : `חסר ל${monthName}`);
  const reported = rows.slice(0, 12).filter((r) => r.hasFinance).length;

  container.innerHTML = `
    <div class="fin-screen">
      <div class="rov-top">
        <select id="fin-month" aria-label="חודש">${months.map((m) => `<option value="${m}"${m === selectedMonth ? ' selected' : ''}>${escapeHtml(formatFinanceMonth(m))}</option>`).join('')}</select>
        <button type="button" class="btn btn-primary btn-sm" id="fin-upload">העלאת דוח</button>
      </div>
      <div id="finance-dashboard">${renderFinanceMonthHTML(row)}</div>
      <div class="run-secs fin-secs">
        ${setupPartHTML('fin-tb', 'מאזן בוחן מחשבשבת', status(row?.hasFinance), '<div id="finance-trial-balance"></div>', { warn: !row?.hasFinance })}
        ${setupPartHTML('fin-payroll', 'דוח מעסיק (שכר)', status(row?.hasPayroll), '<div id="finance-payroll"></div>', { warn: !row?.hasPayroll })}
        ${setupPartHTML('fin-excel', 'קובץ Excel או CSV', '', '<div id="finance-wizard"></div>', { open: wizardOpen })}
        ${setupPartHTML('fin-year', '12 חודשים', `${reported} מתוך ${Math.min(12, rows.length)} עם דוח`, renderProfitDashboardHTML(rows))}
      </div>
    </div>`;
  renderStep(document.getElementById('finance-wizard'));
  bind(container, opts);
  bindSetupParts(container);

  // אחרי שמירה עוברים לחודש של הדוח שנשמר
  const onSaved = async (month) => {
    if (month) selectedMonth = month;
    await renderFinance(container, opts);
  };
  container.querySelector('#fin-month')?.addEventListener('change', (e) => {
    selectedMonth = e.target.value;
    renderFinance(container, opts);
  });
  container.querySelector('#fin-upload')?.addEventListener('click', () => {
    openActionsMenu('העלאת דוח', UPLOADS.map(([id, label]) => [id, label]), (id) => {
      const part = container.querySelector(`[data-part="${id}"]`);
      if (!part) return;
      part.open = true;
      setPartOpen(id, true);
      part.scrollIntoView({ block: 'start' });
      part.querySelector(UPLOADS.find(([key]) => key === id)[2])?.click();
    });
  });

  const failed = (host, what, err) => { host.innerHTML = `<p class="form-hint">שגיאה בטעינת ${what}: ${escapeHtml(err.message || String(err))}</p>`; };
  const payrollHost = container.querySelector('#finance-payroll');
  const tbHost = container.querySelector('#finance-trial-balance');
  await Promise.all([
    import('./payroll-ui.js?v=735')
      .then(({ renderPayrollCard }) => renderPayrollCard(payrollHost, { onSaved, month: selectedMonth }))
      .catch((err) => failed(payrollHost, 'השכר', err)),
    import('./trial-balance-ui.js?v=735')
      .then(({ renderTrialBalanceCard }) => renderTrialBalanceCard(tbHost, { onSaved }))
      .catch((err) => failed(tbHost, 'מאזן הבוחן', err)),
  ]);
}
