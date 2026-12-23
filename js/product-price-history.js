/**
 * מחיר לפי תאריך. ההיסטוריה נשמרת בתוך רשומת המוצר (priceHistory), והערכים הנוכחיים נשארים בשדות הרגילים.
 * כל שורה: { until: 'YYYY-MM-DD', ...הערכים שהיו בתוקף לפני התאריך הזה }.
 * מוצר בלי היסטוריה מחושב בדיוק כמו קודם — לפי המחיר הנוכחי.
 */
export const PRICE_FIELDS = ['unitPrice', 'priceUnit', 'unitWeightKg', 'rawMaterialsCost', 'packagingCost', 'additionalCosts'];
/** 'forward' = המחיר החדש מהיום והלאה · 'fix' = תיקון טעות, גם אחורה */
export const PRICE_CHANGE_FORWARD = 'forward';
export const PRICE_CHANGE_FIX = 'fix';
const MAX_ROWS = 400;

const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));

function cleanField(field, value) {
  if (field === 'priceUnit') return value || 'unit';
  const n = Number(value);
  if (field === 'unitWeightKg') return n > 0 ? n : null;
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
}

export function pickPriceFields(product) {
  return Object.fromEntries(PRICE_FIELDS.map((f) => [f, cleanField(f, product?.[f])]));
}

const samePrice = (a, b) => PRICE_FIELDS.every((f) => a[f] === b[f]);

/** שורות תקינות, מהישנה לחדשה */
export function priceHistoryRows(product) {
  if (!Array.isArray(product?.priceHistory)) return [];
  return product.priceHistory
    .filter((r) => isDate(r?.until))
    .map((r) => ({ until: r.until, ...pickPriceFields(r) }))
    .sort((a, b) => a.until.localeCompare(b.until));
}

/** שורה זהה לבאה אחריה לא אומרת כלום — יורדת */
function prune(rows, current) {
  const out = [];
  let next = current;
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    if (!samePrice(rows[i], next)) {
      out.unshift(rows[i]);
      next = rows[i];
    }
  }
  return out.slice(-MAX_ROWS);
}

const versionCache = new WeakMap();

/** המוצר עם המחיר והעלות שהיו בתוקף בתאריך הרישום */
export function productAtDate(product, date) {
  const list = product?.priceHistory;
  if (!Array.isArray(list) || !list.length) return product;
  const day = String(date || '').slice(0, 10);
  if (!isDate(day)) return product;
  let hit = null;
  for (const r of list) {
    if (isDate(r?.until) && day < r.until && (!hit || r.until < hit.until)) hit = r;
  }
  if (!hit) return product;
  const cached = versionCache.get(hit);
  if (cached?.product === product) return cached.version;
  const version = { ...product, ...pickPriceFields(hit) };
  versionCache.set(hit, { product, version });
  return version;
}

/**
 * מוסיף לעדכון של מוצר את היסטוריית המחיר. אם המחיר והעלות לא השתנו — מחזיר את העדכון כמו שהוא.
 * מחיר או עלות שהיו ריקים ומולאו עכשיו חלים גם אחורה (קודם פשוט לא היה נתון).
 */
export function withPriceHistory(existing, patch, { mode = PRICE_CHANGE_FORWARD, today } = {}) {
  if (!existing || !patch || !isDate(today)) return patch;
  const before = pickPriceFields(existing);
  const after = pickPriceFields({ ...existing, ...patch });
  const changed = PRICE_FIELDS.filter((f) => before[f] !== after[f]);
  if (!changed.length) return patch;

  const rows = priceHistoryRows(existing);
  const back = new Set(changed.filter((f) => mode === PRICE_CHANGE_FIX
    || before[f] === 0 || before[f] === null
    || (f === 'priceUnit' && !(before.unitPrice > 0))));
  // תיקון אחורה: רק ברצף שבו היה אותו ערך שגוי. מחיר אחר שהיה פעם — נשאר
  for (const f of back) {
    for (let i = rows.length - 1; i >= 0 && rows[i][f] === before[f]; i -= 1) rows[i][f] = after[f];
  }
  if (changed.some((f) => !back.has(f)) && !(rows.at(-1)?.until >= today)) {
    const row = { until: today, ...before };
    for (const f of back) row[f] = after[f];
    rows.push(row);
  }
  const next = prune(rows, after);
  if (!next.length && !existing.priceHistory?.length) return patch;
  return { ...patch, priceHistory: next };
}

/**
 * עלות לפי יחידת הרישום של המוצר. ההרכב מתאר יחידה שלמה (למשל 1.5 ק״ג), אבל מוצר שנרשם בק״ג
 * מוכפל בק״ג — ולכן העלות שלו צריכה להיות לק״ג אחד.
 */
export function costPerEntryUnit(unitCost, compositionGrams, usesKg) {
  const kg = (Number(compositionGrams) || 0) / 1000;
  return usesKg && kg > 0 ? unitCost / kg : unitCost;
}

/**
 * עד גרסה 744 נשמרה במוצר בק״ג עלות של יחידה שלמה. אם זה מה ששמור — זו טעות ולא שינוי מחיר,
 * ולכן מתקנים גם אחורה. היו פעם ימים שהמוצר נרשם ביחידות? אז העלות הישנה הייתה נכונה שם, ולא נוגעים.
 */
export function recipeCostChangeMode(product, { unitCost, recommendedCost, usesKg }) {
  const stored = Number(product?.rawMaterialsCost) || 0;
  if (!usesKg || !(stored > 0) || product.rawMaterialsCostSource === 'manual') return PRICE_CHANGE_FORWARD;
  if (Math.abs(stored - unitCost) >= Math.abs(stored - recommendedCost)) return PRICE_CHANGE_FORWARD;
  const wasUnits = priceHistoryRows(product).some((r) => !String(r.priceUnit).startsWith('kg') || r.priceUnit === 'kg_units');
  return wasUnits ? PRICE_CHANGE_FORWARD : PRICE_CHANGE_FIX;
}

/** מבטל שינוי: הימים שלפני התאריך יחושבו לפי המחיר שבא אחריו */
export function withoutPriceRow(product, until) {
  return prune(priceHistoryRows(product).filter((r) => r.until !== until), pickPriceFields(product));
}
