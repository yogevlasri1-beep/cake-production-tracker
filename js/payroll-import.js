/**
 * ייבוא «דוח מעסיק» חודשי (שיקלולית) מצילום / PDF — מגרסה 672.
 *
 * הפענוח ב-AI (אותו שרת כמו סריקת חשבוניות, mode='payroll'), אחר כך בדיקה מול שורת הסה״כ,
 * ושמירה בטבלאות הכספים הקיימות: financeImports (reportType='payroll') + financeLines —
 * שורה לכל עובד, קטגוריה «שכר», הסכום = עלות מעסיק, וכל העמודות ב-rawRow.
 * ייבוא חוזר לאותו חודש מחליף את הקודם (replaceFinanceImportBatch).
 */
import { db } from './db.js?v=799';
import { replaceFinanceImportBatch, FINANCE_CATEGORIES } from './finance-db.js?v=799';

export const PARSE_PAYROLL_PATH = '/api/parse-invoice';

/** חייב להיות זהה ל-PAYROLL_PROMPT ב-api/parse-invoice.js */
export function payrollParsePrompt() {
  return `אתה קורא «דוח מעסיק» חודשי מתוכנת שכר ישראלית (שיקלולית או דומה) — טבלה של עובדים.
חלץ JSON בלבד, בלי markdown:
{"companyName":"","month":"YYYY-MM","employees":[{"employeeNo":"","lastName":"","firstName":"","gross":0,"nationalInsurance":0,"healthTax":0,"incomeTax":0,"pension":0,"netPay":0,"employerCost":0,"hoursActual":0,"hoursPaid":0,"daysPaid":0,"daysActual":0}],"totals":{"employeeCount":0,"gross":0,"netPay":0,"employerCost":0,"hoursActual":0,"hoursPaid":0},"notes":""}
עמודות נפוצות: מספר עובד, שם משפחה, שם פרטי, ברוטו, ב.ל. (=nationalInsurance), דמי בריאות (=healthTax), מס הכנסה (=incomeTax), גמל+קה״ל (=pension), נטו לתשלום (=netPay), עלות מעסיק (=employerCost), שעות בפועל (=hoursActual), שעות משולמות (=hoursPaid), ימים משולמים, ימים בפועל.
חשוב:
- שורה לכל עובד בדיוק כמו בטבלה. אל תמציא ואל תדלג. שורת «סה״כ» נכנסת ל-totals, לא ל-employees.
- מספרים בלי פסיקים ובלי ₪. תא ריק = 0.
- month: מכותרת הדוח («דוח מעסיק לחודש 11/2026» → "2026-11"), לא מתאריך ההפקה.
- הדוח בעברית מימין לשמאל: שים לב שכל מספר נכנס לעמודה הנכונה לפי הכותרת שמעליו.
- אם משהו לא קריא — כתוב ב-notes.`;
}

export const PAYROLL_NUMBER_FIELDS = [
  'gross', 'nationalInsurance', 'healthTax', 'incomeTax', 'pension', 'netPay', 'employerCost',
  'hoursActual', 'hoursPaid', 'daysPaid', 'daysActual',
];

const num = (v) => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  const n = Number(String(v ?? '').replace(/[,₪\s]/g, ''));
  return Number.isFinite(n) ? n : 0;
};
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

function normalizeMonth(raw) {
  const s = String(raw || '').trim();
  let m = s.match(/^(\d{4})-(\d{1,2})/);
  if (m) return `${m[1]}-${String(m[2]).padStart(2, '0')}`;
  m = s.match(/^(\d{1,2})[/.-](\d{4})$/);
  if (m) return `${m[2]}-${String(m[1]).padStart(2, '0')}`;
  return '';
}

/** ניקוי תוצאת ה-AI למבנה קבוע */
export function normalizePayrollResult(raw = {}) {
  const employees = (Array.isArray(raw.employees) ? raw.employees : [])
    .map((e) => {
      const row = {
        employeeNo: String(e?.employeeNo ?? '').trim().slice(0, 20),
        lastName: String(e?.lastName ?? '').trim().slice(0, 60),
        firstName: String(e?.firstName ?? '').trim().slice(0, 60),
      };
      for (const f of PAYROLL_NUMBER_FIELDS) row[f] = round2(num(e?.[f]));
      return row;
    })
    .filter((e) => e.employeeNo || e.lastName || e.firstName || e.employerCost);
  const t = raw.totals || {};
  const totals = {
    employeeCount: Math.round(num(t.employeeCount)),
    gross: round2(num(t.gross)),
    netPay: round2(num(t.netPay)),
    employerCost: round2(num(t.employerCost)),
    hoursActual: round2(num(t.hoursActual)),
    hoursPaid: round2(num(t.hoursPaid)),
  };
  return {
    companyName: String(raw.companyName || '').trim().slice(0, 120),
    month: normalizeMonth(raw.month),
    employees,
    totals,
    notes: String(raw.notes || '').trim().slice(0, 500),
  };
}

export function employeeDisplayName(e) {
  return [e.firstName, e.lastName].filter(Boolean).join(' ') || (e.employeeNo ? `עובד ${e.employeeNo}` : 'עובד');
}

/**
 * בדיקה מול שורת הסה״כ — כדי לתפוס טעות קריאה של ה-AI לפני שמירה.
 * @returns {{ ok: boolean, warnings: string[], sums: object }}
 */
export function validatePayroll(result) {
  const warnings = [];
  const sums = { employeeCount: result.employees.length };
  for (const f of ['gross', 'netPay', 'employerCost', 'hoursActual', 'hoursPaid']) {
    sums[f] = round2(result.employees.reduce((s, e) => s + (Number(e[f]) || 0), 0));
  }
  const t = result.totals || {};
  const labels = { gross: 'ברוטו', netPay: 'נטו', employerCost: 'עלות מעסיק', hoursActual: 'שעות בפועל', hoursPaid: 'שעות משולמות' };
  if (!result.employees.length) warnings.push('לא נמצאו עובדים בדוח');
  if (!result.month) warnings.push('לא זוהה החודש — בחר אותו ידנית');
  if (t.employeeCount && t.employeeCount !== sums.employeeCount) {
    warnings.push(`בדוח כתוב ${t.employeeCount} עובדים, נקראו ${sums.employeeCount}`);
  }
  for (const f of Object.keys(labels)) {
    const total = Number(t[f]) || 0;
    if (!total) continue;
    const tolerance = f.startsWith('hours') ? 0.5 : Math.max(2, sums.employeeCount); // עיגול לשקל בכל שורה
    if (Math.abs(total - sums[f]) > tolerance) {
      warnings.push(`${labels[f]}: סכום השורות ${sums[f].toLocaleString('he-IL')} ≠ שורת הסה״כ ${total.toLocaleString('he-IL')}`);
    }
  }
  result.employees.forEach((e) => {
    if (!e.employerCost) warnings.push(`${employeeDisplayName(e)}: חסרה עלות מעסיק`);
    else if (e.gross && e.employerCost < e.gross * 0.9) warnings.push(`${employeeDisplayName(e)}: עלות מעסיק נמוכה מהברוטו — לבדוק`);
  });
  return { ok: !warnings.length, warnings, sums };
}

/**
 * סיכום חודש: סה״כ, עלות לשעה כללית ולכל עובד, וסימון חריגים.
 * עלות לשעה = עלות מעסיק ÷ שעות בפועל (אם אין — שעות משולמות).
 */
export function computePayrollSummary(employees = []) {
  const rows = employees.map((e) => {
    const hours = Number(e.hoursActual) || Number(e.hoursPaid) || 0;
    return { ...e, hours, costPerHour: hours > 0 ? round2(e.employerCost / hours) : null };
  });
  const employerCost = round2(rows.reduce((s, e) => s + (Number(e.employerCost) || 0), 0));
  const gross = round2(rows.reduce((s, e) => s + (Number(e.gross) || 0), 0));
  const netPay = round2(rows.reduce((s, e) => s + (Number(e.netPay) || 0), 0));
  const hours = round2(rows.reduce((s, e) => s + e.hours, 0));
  const avg = hours > 0 ? round2(employerCost / hours) : null;
  for (const r of rows) {
    r.flag = '';
    if (r.costPerHour == null) r.flag = 'אין שעות';
    else if (r.hours < 30) r.flag = 'מעט שעות — לבדוק';
    else if (avg && r.costPerHour > avg * 1.5) r.flag = 'גבוה מהממוצע';
    else if (avg && r.costPerHour < avg * 0.6) r.flag = 'נמוך מהממוצע';
  }
  rows.sort((a, b) => (b.costPerHour ?? -1) - (a.costPerHour ?? -1));
  return { employees: rows, employeeCount: rows.length, employerCost, gross, netPay, hours, costPerHour: avg };
}

function monthPeriod(month) {
  const [y, m] = month.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { periodStart: `${month}-01`, periodEnd: `${month}-${String(last).padStart(2, '0')}` };
}

/** שמירה — מחליפה ייבוא קודם של אותו חודש */
export async function savePayrollImport(result, { month, fileName = '' } = {}) {
  const m = normalizeMonth(month || result.month);
  if (!m) throw new Error('בחר חודש');
  if (!result.employees?.length) throw new Error('אין עובדים לשמירה');
  const { periodStart, periodEnd } = monthPeriod(m);
  const used = new Set();
  const lines = result.employees.map((e, i) => {
    let code = `emp-${e.employeeNo || i + 1}`;
    while (used.has(code)) code += '+';
    used.add(code);
    return {
      accountCode: code,
      accountName: employeeDisplayName(e),
      category: FINANCE_CATEGORIES.payroll,
      amount: e.employerCost,
      rawRow: { ...e },
    };
  });
  return replaceFinanceImportBatch({
    source: 'payroll',
    reportType: 'payroll',
    periodStart,
    periodEnd,
    fileName: fileName || `דוח מעסיק ${m}`,
    columnMapping: { kind: 'payroll-ai', companyName: result.companyName || '', totals: result.totals || {} },
    lines,
  });
}

/** כל החודשים שיובאו: { 'YYYY-MM': { importId, fileName, importedAt, summary } } */
export async function loadPayrollByMonth() {
  const imports = (await db.financeImports.toArray()).filter((i) => i.reportType === 'payroll');
  const out = {};
  for (const imp of imports) {
    const month = String(imp.periodStart || '').slice(0, 7);
    if (!month) continue;
    if (out[month] && String(out[month].importedAt) > String(imp.importedAt)) continue;
    const lines = await db.financeLines.where('importId').equals(imp.id).toArray();
    const employees = lines.map((l) => {
      const r = l.rawRow && typeof l.rawRow === 'object' ? l.rawRow : {};
      const e = { employeeNo: r.employeeNo || '', firstName: r.firstName || '', lastName: r.lastName || '' };
      for (const f of PAYROLL_NUMBER_FIELDS) e[f] = Number(r[f]) || 0;
      if (!e.employerCost) e.employerCost = Math.abs(Number(l.amount) || 0);
      if (!e.firstName && !e.lastName) e.firstName = l.accountName || '';
      return e;
    });
    out[month] = {
      importId: imp.id,
      fileName: imp.fileName || '',
      importedAt: imp.importedAt || '',
      summary: computePayrollSummary(employees),
    };
  }
  return out;
}

async function parseViaServer(part) {
  const { resolveSupabaseUserAccessToken } = await import('./supabase-backup.js?v=799');
  const accessToken = await resolveSupabaseUserAccessToken();
  const res = await fetch(PARSE_PAYROLL_PATH, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
    },
    body: JSON.stringify({ mode: 'payroll', files: [{ mimeType: part.mimeType, dataUrl: part.dataUrl, name: part.name }] }),
  });
  if (res.status === 404 || res.status === 501) {
    const err = new Error('no-server');
    err.code = 'no-server';
    throw err;
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || 'קריאת הדוח נכשלה');
    err.code = data.code || 'server';
    throw err;
  }
  return data.payroll || {};
}

/** צילום / PDF → דוח מנוקה. שרת, ואם אין — מפתח Gemini מקומי (כמו בסריקת חשבונית). */
export async function parsePayrollFile(file, { onStatus } = {}) {
  if (!file) throw new Error('לא נבחר קובץ');
  const ai = await import('./invoice-ai.js?v=799');
  // טבלה צפופה — רזולוציה גבוהה יותר מחשבונית
  const part = await ai.compressInvoiceFile(file, { maxEdge: 2400, quality: 0.85 });
  try {
    return normalizePayrollResult(await parseViaServer(part));
  } catch (serverErr) {
    const key = await ai.getInvoiceAiKey();
    if (!key) throw serverErr.code === 'no-server' ? new Error('אין שירות AI זמין לקריאת הדוח') : serverErr;
    onStatus?.('השרת לא זמין, מנסה מהמכשיר...');
    const base64 = String(part.dataUrl || '').split(',')[1] || '';
    const body = {
      contents: [{ role: 'user', parts: [{ text: payrollParsePrompt() }, { inline_data: { mime_type: part.mimeType, data: base64 } }] }],
      generationConfig: { responseMimeType: 'application/json' },
    };
    return normalizePayrollResult(await ai.generateGeminiInvoiceJson(key, body, { onStatus }));
  }
}
