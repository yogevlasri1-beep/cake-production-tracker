/** אקסל של ספירת מלאי: רק מה שנספר, לפי הקטגוריות והפרטים שנבחרו. */
import { getSetting, setSetting } from './db.js?v=821';
import { uniqueSheetName } from './data-tables-export.js?v=821';
import { downloadBlob } from './download.js?v=821';
import { loadXLSX } from './xlsx-loader.js?v=821';
import { COUNT_SECTIONS, EXPORT_PREFS_KEY, countValue } from './stock-count.js?v=821';
import { formatDate, formatDateTime } from './utils.js?v=821';

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const MONEY = '#,##0.00';
const QTY = '#,##0.###';

// on: מסומן מראש · sum: סכום בשורת הסה״כ (רק עמודות שהיחידה בהן אחידה)
const NAME = { key: 'name', label: 'שם', on: true, fixed: true, get: (r) => r.name };
const CAT = { key: 'cat', label: 'קטגוריה', on: true, get: (r) => r.cat };
const TAIL = [
  { key: 'place', label: 'מיקום', get: (r) => r.item?.place },
  { key: 'note', label: 'הערה', get: (r) => r.item?.note },
  { key: 'by', label: 'מי רשם', get: (r) => r.item?.by },
  { key: 'at', label: 'מתי נרשם', get: (r) => (r.item?.at ? formatDateTime(r.item.at) : '') },
];
const ALLERGENS = { key: 'allergens', label: 'אלרגנים', get: (r) => r.allergens };

export const EXPORT_COLUMNS = {
  product: [
    CAT, NAME,
    { key: 'packs', label: 'קרטונים', on: true, fmt: QTY, sum: true, get: (r) => r.packs },
    { key: 'size', label: 'יח׳ בקרטון', on: true, fmt: QTY, get: (r) => (r.packLabel ? r.size : null) },
    { key: 'open', label: 'יחידות בודדות', on: true, fmt: QTY, get: (r) => r.open },
    { key: 'total', label: 'סה״כ', on: true, fmt: QTY, get: (r) => r.total },
    { key: 'unit', label: 'יחידה', on: true, get: (r) => r.unit },
    { key: 'weight', label: 'משקל יחידה (ק״ג)', fmt: QTY, get: (r) => (r.unit === 'יח׳' ? r.unitWeightKg : null) },
    { key: 'kg', label: 'סה״כ ק״ג', fmt: QTY, sum: true, get: (r) => r.kg },
    { key: 'price', label: 'עלות ליחידה ₪', on: true, fmt: MONEY, get: (r) => r.price },
    { key: 'value', label: 'שווי לפי עלות ₪', on: true, fmt: MONEY, sum: true, get: (r) => r.value },
    { key: 'salePrice', label: 'מחיר ללקוח ₪', fmt: MONEY, get: (r) => r.salePrice },
    { key: 'saleValue', label: 'שווי לפי מחיר ללקוח ₪', fmt: MONEY, sum: true, get: (r) => r.saleValue },
    { key: 'shelfLife', label: 'חיי מדף', get: (r) => r.shelfLife },
    { key: 'storage', label: 'אחסון', get: (r) => r.storage },
    ALLERGENS, ...TAIL,
  ],
  material: [
    CAT, NAME,
    { key: 'packs', label: 'אריזות', on: true, fmt: QTY, get: (r) => r.packs },
    { key: 'size', label: 'כמות באריזה', on: true, fmt: QTY, get: (r) => (r.packs ? r.size : null) },
    { key: 'open', label: 'פתוח / בודדות', on: true, fmt: QTY, get: (r) => r.open },
    { key: 'total', label: 'סה״כ', on: true, fmt: QTY, get: (r) => r.total },
    { key: 'unit', label: 'יחידה', on: true, get: (r) => r.unit },
    { key: 'price', label: 'מחיר ליחידה ₪', on: true, fmt: MONEY, get: (r) => r.price },
    { key: 'value', label: 'שווי ₪', on: true, fmt: MONEY, sum: true, get: (r) => r.value },
    { key: 'supplier', label: 'ספק', get: (r) => r.supplier },
    { key: 'sku', label: 'מק״ט', get: (r) => r.sku },
    { key: 'barcode', label: 'ברקוד', get: (r) => r.barcode },
    ALLERGENS, ...TAIL,
  ],
};
export const columnSetOf = (sectionId) => (sectionId === 'products' ? 'product' : 'material');
export const catKey = (row) => `${row.section}|${row.cat}`;

const strings = (v) => (Array.isArray(v) ? v.map(String) : []);
/** offSections / offCats: מה שבוטל (קטגוריה חדשה נכנסת מעצמה). cols: הפרטים שסומנו. */
export function sanitizeExportPrefs(raw) {
  const cols = {};
  for (const [set, defs] of Object.entries(EXPORT_COLUMNS)) {
    const saved = Array.isArray(raw?.cols?.[set]) ? new Set(strings(raw.cols[set])) : null;
    cols[set] = defs.filter((c) => c.fixed || (saved ? saved.has(c.key) : c.on)).map((c) => c.key);
  }
  return { offSections: strings(raw?.offSections), offCats: strings(raw?.offCats), cols };
}
export const loadExportPrefs = async () => sanitizeExportPrefs(await getSetting(EXPORT_PREFS_KEY));
export const saveExportPrefs = (prefs) => setSetting(EXPORT_PREFS_KEY, sanitizeExportPrefs(prefs));

/** רק שורות עם כמות, בלי מה שבוטל */
export function rowsForExport(rows, prefs) {
  const offS = new Set(prefs.offSections);
  const offC = new Set(prefs.offCats);
  return rows.filter((r) => r.counted && !offS.has(r.section) && !offC.has(catKey(r)));
}

const cell = (v) => (v == null || v === '' || Number.isNaN(v) ? null : v);

/**
 * תוכן הקובץ, בלי ליצור אותו.
 * @returns {{ sheets: Array<{ name, head: string[], body: any[][], cols: object[], totals: (number|null)[] }>, summary, total: number }}
 */
export function buildCountWorkbookSpec(head, rows, rawPrefs) {
  const prefs = sanitizeExportPrefs(rawPrefs);
  const used = new Set(['סיכום']);
  const chosen = rowsForExport(rows, prefs);
  const sheets = COUNT_SECTIONS.flatMap(({ id, label }) => {
    const list = chosen.filter((r) => r.section === id);
    if (!list.length) return [];
    const set = columnSetOf(id);
    const cols = EXPORT_COLUMNS[set].filter((c) => prefs.cols[set].includes(c.key));
    const body = list.map((r) => cols.map((c) => cell(c.get(r))));
    return [{
      id, name: uniqueSheetName(label, used), label, cols, body, head: cols.map((c) => c.label),
      totals: cols.map((c, i) => (c.sum && body.some((r) => r[i] != null) ? Math.round(body.reduce((n, r) => n + (Number(r[i]) || 0), 0) * 1000) / 1000 : null)),
      count: list.length, value: list.some((r) => r.value != null) ? countValue(list) : null, noValue: list.filter((r) => r.value == null).length,
    }];
  });
  // בלי עמודת השווי בכל הגיליונות אין גם כסף בסיכום
  const money = sheets.some((s) => s.cols.some((c) => c.key === 'value'));
  return { title: head.name, date: head.date, closed: head.status === 'closed', sheets, money, total: countValue(chosen), count: chosen.length };
}

const width = (values) => Math.min(42, Math.max(8, ...values.map((v) => Math.ceil(String(v ?? '').length * 1.15) + 2)));

/** הקובץ עצמו. הנוסחאות (SUBTOTAL) מתעדכנות לפי הסינון באקסל. */
export function buildCountWorkbook(XLSX, spec) {
  const { encode_cell: at, encode_col: col } = XLSX.utils;
  const wb = XLSX.utils.book_new();
  wb.Workbook = { Views: [{ RTL: true }] };

  const top = [[spec.title], [`תאריך הספירה: ${formatDate(spec.date)}`], [], ['קטגוריה', 'פריטים', ...(spec.money ? ['שווי ₪', 'פריטים בלי מחיר'] : [])]];
  const lines = spec.sheets.map((s) => [s.label, s.count, ...(spec.money ? [s.value, s.noValue || null] : [])]);
  const sum = XLSX.utils.aoa_to_sheet([...top, ...lines]);
  const first = top.length + 1;
  const last = top.length + lines.length;
  const totalRow = last;
  sum[at({ r: totalRow, c: 0 })] = { t: 's', v: 'סה״כ' };
  sum[at({ r: totalRow, c: 1 })] = { t: 'n', v: spec.count, f: `SUM(B${first}:B${last})` };
  if (spec.money) {
    sum[at({ r: totalRow, c: 2 })] = { t: 'n', v: spec.total, f: `SUM(C${first}:C${last})`, z: MONEY };
    lines.forEach((_, i) => { const x = sum[at({ r: top.length + i, c: 2 })]; if (x) x.z = MONEY; });
  }
  sum['!ref'] = `A1:${at({ r: totalRow, c: spec.money ? 3 : 1 })}`;
  sum['!cols'] = [{ wch: 30 }, { wch: 10 }, { wch: 14 }, { wch: 18 }];
  XLSX.utils.book_append_sheet(wb, sum, 'סיכום');

  for (const s of spec.sheets) {
    const sheet = XLSX.utils.aoa_to_sheet([s.head, ...s.body]);
    const end = s.body.length + 1;
    s.cols.forEach((c, i) => {
      if (c.fmt) for (let r = 1; r < end; r += 1) { const x = sheet[at({ r, c: i })]; if (x?.t === 'n') x.z = c.fmt; }
      if (s.totals[i] != null) sheet[at({ r: end, c: i })] = { t: 'n', v: s.totals[i], f: `SUBTOTAL(9,${col(i)}2:${col(i)}${end})`, z: c.fmt };
    });
    const nameCol = s.cols.findIndex((c) => c.key === 'name');
    sheet[at({ r: end, c: nameCol })] = { t: 's', v: 'סה״כ' };
    sheet['!ref'] = `A1:${at({ r: end, c: s.cols.length - 1 })}`;
    sheet['!autofilter'] = { ref: `A1:${at({ r: end - 1, c: s.cols.length - 1 })}` };
    sheet['!cols'] = s.cols.map((c, i) => ({ wch: width([s.head[i], ...s.body.map((r) => r[i])]) }));
    XLSX.utils.book_append_sheet(wb, sheet, s.name);
  }
  return wb;
}

export async function exportStockCount(head, rows, prefs) {
  const spec = buildCountWorkbookSpec(head, rows, prefs);
  if (!spec.count) throw new Error('אין מה לייצא: לא נרשמו כמויות בקטגוריות שסימנת');
  const XLSX = await loadXLSX();
  const out = XLSX.write(buildCountWorkbook(XLSX, spec), { bookType: 'xlsx', type: 'array' });
  const name = `${String(head.name).replace(/[\\/:*?"<>|]/g, ' ').trim()} ${head.date}.xlsx`;
  return downloadBlob(new Blob([out], { type: XLSX_MIME }), name, { shareText: head.name });
}
