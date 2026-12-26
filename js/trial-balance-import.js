/**
 * ייבוא «מאזן בוחן» מחשבשבת מ-PDF / צילום — מגרסה 673.
 *
 * ה-AI קורא רק את חלק רווח והפסד (מיון 700 ומעלה). חשבונות מאזן (בנקים, לקוחות, ספקים, מע״מ)
 * לא נקראים ולא נשמרים. בדיקה מול «סה״כ לקבוצה» של כל מיון ומול סה״כ רווח והפסד.
 * השמירה — לאותן טבלאות כמו האשף מ-Excel: financeAccountMap (סיווג קבוע לכל חשבון)
 * + replaceFinanceImportBatch (reportType='trial_balance'; סכום = חובה − זכות, כמו בקובץ).
 */
import {
  FINANCE_CATEGORIES, FINANCE_BEHAVIORS, listFinanceAccountMap, upsertFinanceAccount,
  replaceFinanceImportBatch, requireManualPeriod, isIgnoredCategory, isFinanceCategory,
} from './finance-db.js?v=805';

export const PARSE_TRIAL_BALANCE_PATH = '/api/parse-invoice';

/** חייב להיות זהה ל-TRIAL_BALANCE_PROMPT ב-api/parse-invoice.js */
export function trialBalanceParsePrompt() {
  return `אתה קורא «מאזן בוחן» חודשי מחשבשבת (עברית). העמודות: מיון, חשבון, שם חשבון, חובה, זכות, הפרש.
צריך רק את חלק רווח והפסד: חשבונות שמספר המיון שלהם 700 ומעלה (הכנסות, קניות, הוצאות רכב, הנהלה וכלליות, מימון וכו').
אל תחזיר חשבונות מאזן (מיון מתחת ל-700: קופות, בנקים, לקוחות, ספקים, מע״מ, עובדים, רכוש קבוע).
חלץ JSON בלבד, בלי markdown:
{"companyName":"","periodStart":"YYYY-MM-DD","periodEnd":"YYYY-MM-DD","accounts":[{"sortCode":"","accountCode":"","accountName":"","debit":0,"credit":0}],"groupTotals":[{"sortCode":"","debit":0,"credit":0}],"plTotal":{"debit":0,"credit":0},"notes":""}
חשוב:
- periodStart/periodEnd: מ«ת.אסמכתא: מ- 01/11/26 עד- 30/11/26» (יום/חודש/שנה) → "2026-11-01" / "2026-11-30".
- debit = עמודת חובה, credit = עמודת זכות. תא ריק = 0. מספרים בלי פסיקים.
- groupTotals: שורות «סה״כ לקבוצה: <מיון>» רק כשהמיון הוא 3 ספרות (למשל 700, 710, 740, 750) ומ-700 ומעלה.
- plTotal: שורת «סה״כ לקבוצה: **7» (סה״כ כל רווח והפסד).
- שורה לכל חשבון בדיוק כמו בדוח. אל תמציא ואל תדלג. אם משהו לא קריא — כתוב ב-notes.`;
}

const num = (v) => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  const n = Number(String(v ?? '').replace(/[,₪\s]/g, ''));
  return Number.isFinite(n) ? n : 0;
};
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

function normalizeDate(raw) {
  const s = String(raw || '').trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = s.match(/^(\d{1,2})[/.](\d{1,2})[/.](\d{2}|\d{4})$/);
  if (m) {
    const y = m[3].length === 2 ? `20${m[3]}` : m[3];
    return `${y}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  }
  return '';
}

const PL_MIN_SORT = 700;

export function normalizeTrialBalanceResult(raw = {}) {
  const accounts = (Array.isArray(raw.accounts) ? raw.accounts : [])
    .map((a) => ({
      sortCode: String(a?.sortCode ?? '').replace(/\D/g, '').slice(0, 6),
      accountCode: String(a?.accountCode ?? '').trim().slice(0, 40),
      accountName: String(a?.accountName ?? '').trim().slice(0, 120),
      debit: r2(num(a?.debit)),
      credit: r2(num(a?.credit)),
    }))
    .filter((a) => a.accountCode && (!a.sortCode || Number(a.sortCode) >= PL_MIN_SORT));
  const groupTotals = (Array.isArray(raw.groupTotals) ? raw.groupTotals : [])
    .map((g) => ({ sortCode: String(g?.sortCode ?? '').replace(/\D/g, ''), debit: r2(num(g?.debit)), credit: r2(num(g?.credit)) }))
    .filter((g) => g.sortCode.length === 3 && Number(g.sortCode) >= PL_MIN_SORT);
  const pl = raw.plTotal || {};
  return {
    companyName: String(raw.companyName || '').trim().slice(0, 120),
    periodStart: normalizeDate(raw.periodStart),
    periodEnd: normalizeDate(raw.periodEnd),
    accounts,
    groupTotals,
    plTotal: { debit: r2(num(pl.debit)), credit: r2(num(pl.credit)) },
    notes: String(raw.notes || '').trim().slice(0, 500),
  };
}

/** בדיקה מול שורות «סה״כ לקבוצה» וסה״כ רווח והפסד */
export function validateTrialBalance(tb) {
  const warnings = [];
  if (!tb.accounts.length) warnings.push('לא נמצאו חשבונות הכנסות/הוצאות');
  if (!tb.periodStart || !tb.periodEnd) warnings.push('לא זוהתה התקופה — בחר אותה ידנית');
  const codes = new Set();
  for (const a of tb.accounts) {
    if (codes.has(a.accountCode)) warnings.push(`חשבון ${a.accountCode} מופיע פעמיים`);
    codes.add(a.accountCode);
  }
  for (const g of tb.groupTotals) {
    const rows = tb.accounts.filter((a) => a.sortCode === g.sortCode);
    const d = r2(rows.reduce((s, a) => s + a.debit, 0));
    const c = r2(rows.reduce((s, a) => s + a.credit, 0));
    if (Math.abs(d - g.debit) > 0.05 || Math.abs(c - g.credit) > 0.05) {
      warnings.push(`קבוצה ${g.sortCode}: סכום השורות (חובה ${d.toLocaleString('he-IL')} / זכות ${c.toLocaleString('he-IL')}) ≠ סה״כ בדוח (${g.debit.toLocaleString('he-IL')} / ${g.credit.toLocaleString('he-IL')})`);
    }
  }
  const sums = {
    debit: r2(tb.accounts.reduce((s, a) => s + a.debit, 0)),
    credit: r2(tb.accounts.reduce((s, a) => s + a.credit, 0)),
  };
  if (tb.plTotal.debit || tb.plTotal.credit) {
    if (Math.abs(sums.debit - tb.plTotal.debit) > 0.05 || Math.abs(sums.credit - tb.plTotal.credit) > 0.05) {
      warnings.push(`סה״כ רווח והפסד: השורות (${sums.debit.toLocaleString('he-IL')} / ${sums.credit.toLocaleString('he-IL')}) ≠ הדוח (${tb.plTotal.debit.toLocaleString('he-IL')} / ${tb.plTotal.credit.toLocaleString('he-IL')})`);
    }
  }
  return { ok: !warnings.length, warnings, sums };
}

/** הצעת סיווג לחשבון לפי מיון ושם (הסיווג השמור קודם תמיד) */
export function suggestFinanceCategory({ sortCode = '', accountName = '' } = {}) {
  const sort = Number(sortCode) || 0;
  const name = String(accountName || '');
  if ((sort >= 700 && sort < 710) || /הכנס|מכיר/.test(name)) return FINANCE_CATEGORIES.income;
  if (/אריז/.test(name)) return FINANCE_CATEGORIES.packaging;
  if (/שכר|משכור|קבלני כ["״]?א/.test(name)) return FINANCE_CATEGORIES.payroll;
  if (/פחת/.test(name)) return FINANCE_CATEGORIES.depreciation;
  if (/שכ["״׳']?ד|שכירות|ארנונה/.test(name)) return FINANCE_CATEGORIES.rent;
  if (/חשמל|מים|גז|דלק|אנרגי/.test(name) && !/רכב|פיאט/.test(name)) return FINANCE_CATEGORIES.energy;
  if (/אחזק|תחזוק|תיקון|תיקונ/.test(name)) return FINANCE_CATEGORIES.maintenance;
  if (/רכב|פיאט|הובל|משלוח|דלק/.test(name) || (sort >= 715 && sort < 730)) return FINANCE_CATEGORIES.freight;
  if (sort >= 710 && sort < 715) return FINANCE_CATEGORIES.materials;
  if (/קניות|חומרי גלם/.test(name)) return FINANCE_CATEGORIES.materials;
  if (sort >= 750 && sort < 760) return FINANCE_CATEGORIES.other;
  return FINANCE_CATEGORIES.admin;
}

function behaviorFor(category) {
  return [FINANCE_CATEGORIES.rent, FINANCE_CATEGORIES.admin, FINANCE_CATEGORIES.depreciation].includes(category)
    ? FINANCE_BEHAVIORS.fixed
    : FINANCE_BEHAVIORS.variable;
}

/** לכל חשבון: סיווג שמור (אם יש) או הצעה. saved=true כשכבר סווג בעבר. */
export async function classifyTrialBalanceAccounts(accounts) {
  const existing = await listFinanceAccountMap();
  const byCode = new Map(existing.map((r) => [String(r.accountCode).trim(), r]));
  const out = {};
  for (const a of accounts) {
    const prev = byCode.get(a.accountCode);
    const category = prev?.category || suggestFinanceCategory(a);
    out[a.accountCode] = {
      category,
      behavior: prev?.behavior || behaviorFor(category),
      saved: !!prev?.category,
    };
  }
  return out;
}

/** שמירה: סיווג לכל חשבון + ייבוא (מחליף ייבוא קודם לאותה תקופה) */
export async function saveTrialBalanceImport(tb, { periodStart, periodEnd, classifications = {}, fileName = '' } = {}) {
  const period = requireManualPeriod(periodStart, periodEnd);
  if (!tb.accounts?.length) throw new Error('אין חשבונות לשמירה');
  const lines = [];
  for (const a of tb.accounts) {
    const cls = classifications[a.accountCode];
    if (!cls?.category || !isFinanceCategory(cls.category)) throw new Error(`חסר סיווג לחשבון ${a.accountCode}`);
    await upsertFinanceAccount({
      accountCode: a.accountCode,
      accountName: a.accountName,
      category: cls.category,
      behavior: cls.behavior || behaviorFor(cls.category),
    });
    if (isIgnoredCategory(cls.category)) continue;
    lines.push({
      accountCode: a.accountCode,
      accountName: a.accountName,
      category: cls.category,
      amount: r2(a.debit - a.credit),
      rawRow: { ...a },
    });
  }
  return replaceFinanceImportBatch({
    source: 'hashavshevet',
    reportType: 'trial_balance',
    periodStart: period.periodStart,
    periodEnd: period.periodEnd,
    fileName: fileName || 'מאזן בוחן',
    columnMapping: { kind: 'trial-balance-ai', companyName: tb.companyName || '' },
    lines,
  });
}

async function parseViaServer(part) {
  const { resolveSupabaseUserAccessToken } = await import('./supabase-backup.js?v=805');
  const accessToken = await resolveSupabaseUserAccessToken();
  const res = await fetch(PARSE_TRIAL_BALANCE_PATH, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
    },
    body: JSON.stringify({ mode: 'trial_balance', files: [{ mimeType: part.mimeType, dataUrl: part.dataUrl, name: part.name }] }),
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
  return data.trialBalance || {};
}

/** PDF / צילום → מאזן בוחן מנוקה (רק רווח והפסד) */
export async function parseTrialBalanceFile(file, { onStatus } = {}) {
  if (!file) throw new Error('לא נבחר קובץ');
  const ai = await import('./invoice-ai.js?v=805');
  const part = await ai.compressInvoiceFile(file, { maxEdge: 2400, quality: 0.85 });
  try {
    return normalizeTrialBalanceResult(await parseViaServer(part));
  } catch (serverErr) {
    const key = await ai.getInvoiceAiKey();
    if (!key) throw serverErr.code === 'no-server' ? new Error('אין שירות AI זמין לקריאת הדוח') : serverErr;
    onStatus?.('השרת לא זמין, מנסה מהמכשיר...');
    const base64 = String(part.dataUrl || '').split(',')[1] || '';
    const body = {
      contents: [{ role: 'user', parts: [{ text: trialBalanceParsePrompt() }, { inline_data: { mime_type: part.mimeType, data: base64 } }] }],
      generationConfig: { responseMimeType: 'application/json' },
    };
    return normalizeTrialBalanceResult(await ai.generateGeminiInvoiceJson(key, body, { onStatus }));
  }
}
