import { compareProductsByCatalog, compareCategoriesByCatalog, getCatalogOrder } from './catalog-order.js?v=813';
import { sanitizeQuantity, sanitizePortionSize, roundMoney } from './validators.js?v=813';

import { productAtDate } from './product-price-history.js?v=813';

export { roundMoney, productAtDate };

/** שלב פנימי: עליו נשענים רישומי הייצור והפחת של האצווה. לא מוצג ולא נספר כשלב עבודה. */
export const PRODUCTION_STEP_NAME = 'תיעוד ייצור';
export const isRecordOnlyStep = (step) => (step?.stepName ?? step?.name) === PRODUCTION_STEP_NAME;
/** שלבי העבודה שרואים על המסך (לאצווה שיש בה רק את השלב הפנימי — הוא מוצג) */
export function shownSteps(steps) {
  const shown = (steps || []).filter((s) => !isRecordOnlyStep(s));
  return shown.length ? shown : (steps || []);
}

/**
 * השלב הפנימי לא מעכב את האצווה: הוא תמיד נחשב גמור, ואם הוא היה «הנוכחי» — ממשיכים לשלב הבא.
 * משנה רק את העותק שבזיכרון.
 */
export function settleRecordOnlyStep(steps) {
  if (!(steps || []).some((s) => !isRecordOnlyStep(s))) return steps;
  for (const step of steps) {
    if (!isRecordOnlyStep(step) || step.status === 'completed') continue;
    const wasActive = step.status === 'active';
    step.status = 'completed';
    if (!wasActive || steps.some((s) => s.status === 'active')) continue;
    const at = steps.indexOf(step);
    const next = steps.slice(at).find((s) => s.status !== 'completed') || steps.find((s) => s.status !== 'completed');
    if (next) next.status = 'active';
  }
  return steps;
}

export function buildProductMap(products) {
  const map = new Map();
  for (const p of products || []) {
    if (p?.id == null) continue;
    map.set(Number(p.id), p);
    map.set(String(p.id), p);
  }
  return map;
}

export function mapGetById(map, id) {
  if (id == null || !map) return undefined;
  return map.get(Number(id)) ?? map.get(String(id)) ?? map.get(id);
}

export function mapLookup(obj, id) {
  if (obj == null || id == null) return 0;
  const n = Number(id);
  const val = obj[n] ?? obj[String(n)] ?? obj[id];
  return Number(val) || 0;
}

export function productUnitCost(product) {
  return roundMoney(
    (Number(product?.rawMaterialsCost) || 0)
    + (Number(product?.packagingCost) || 0)
    + (Number(product?.additionalCosts) || 0),
  );
}

/** יש למוצר עלות? לפי חומרי הגלם — אריזה לבדה אינה עלות של מוצר (אותה הגדרה כמו «חסר נתון» בעמדת מוצרים) */
export function productHasCost(product) {
  return (Number(product?.rawMaterialsCost) || 0) > 0;
}

/** נכנס לחישוב הרווח: רק מוצר שיש לו גם מחיר ללקוח וגם עלות. בלי עלות — כל המחיר היה נראה כמו רווח */
export function productCountsForProfit(product) {
  return (Number(product?.unitPrice) || 0) > 0 && productHasCost(product);
}

/** ערך שורת ייצור לפי סוג תמחור */
export function productLineValue(product, qty) {
  const q = Number(qty) || 0;
  const price = Number(product?.unitPrice) || 0;
  if (product?.priceUnit === 'kg' || product?.priceUnit === 'kg_with_units') return roundMoney(q * price);
  if (product?.priceUnit === 'kg_units') {
    const uw = Number(product?.unitWeightKg) || 0;
    return roundMoney(q * uw * price);
  }
  return roundMoney(q * price);
}

export function entryQuantityForProduct(raw, product) {
  if (product?.priceUnit === 'kg' || product?.priceUnit === 'kg_with_units') {
    return sanitizePortionSize(raw, { min: 0.001, max: 100_000 });
  }
  return sanitizeQuantity(raw, { allowZero: false });
}

/**
 * כסף לפי מוצר, לפי המחיר והעלות שהיו בתאריך של כל רישום.
 * add(product, date, qty) לכל רישום, ובסוף done() ← { [productId]: {...} } שמועבר לפונקציות הסיכום כ-money.
 */
function createMoneyByProduct() {
  const parts = new Map();
  return {
    add(product, date, qty) {
      const id = Number(product.id);
      if (!parts.has(id)) parts.set(id, new Map());
      const version = productAtDate(product, date);
      const m = parts.get(id);
      m.set(version, (m.get(version) || 0) + qty);
    },
    done() {
      const out = {};
      for (const [id, versions] of parts) {
        const o = { value: 0, costRaw: 0, costPack: 0, costExtra: 0, cost: 0, countedValue: 0, countedCost: 0, uncounted: 0 };
        for (const [p, qty] of versions) {
          const value = productLineValue(p, qty);
          const raw = roundMoney(qty * (Number(p.rawMaterialsCost) || 0));
          const pack = roundMoney(qty * (Number(p.packagingCost) || 0));
          const extra = roundMoney(qty * (Number(p.additionalCosts) || 0));
          const cost = roundMoney(raw + pack + extra);
          o.value += value;
          o.costRaw += raw;
          o.costPack += pack;
          o.costExtra += extra;
          o.cost += cost;
          if (productCountsForProfit(p)) {
            o.countedValue += value;
            o.countedCost += cost;
          } else if (!productHasCost(p)) o.uncounted += value;
        }
        for (const k of Object.keys(o)) o[k] = roundMoney(o[k]);
        out[id] = o;
      }
      return out;
    },
  };
}

/** סיכום כמות, עלות ייצור וערך ללקוח לקטגוריה. money = totals.money (לפי תאריך); בלעדיו — לפי המחיר הנוכחי */
export function sumCategoryTotals(categoryId, products, byProduct, money = null) {
  let qty = 0;
  let value = 0;
  let cost = 0;
  let costRaw = 0;
  let costPack = 0;
  let costExtra = 0;
  const cid = Number(categoryId);
  for (const p of products || []) {
    if (Number(p.categoryId) !== cid) continue;
    const q = mapLookup(byProduct, p.id);
    qty += q;
    const dated = money?.[Number(p.id)];
    if (dated) {
      value += dated.value;
      costRaw += dated.costRaw;
      costPack += dated.costPack;
      costExtra += dated.costExtra;
      cost += dated.cost;
      continue;
    }
    value += productLineValue(p, q);
    costRaw += q * (Number(p.rawMaterialsCost) || 0);
    costPack += q * (Number(p.packagingCost) || 0);
    costExtra += q * (Number(p.additionalCosts) || 0);
    cost += q * productUnitCost(p);
  }
  return {
    qty,
    value: roundMoney(value),
    cost: roundMoney(cost),
    costRaw: roundMoney(costRaw),
    costPack: roundMoney(costPack),
    costExtra: roundMoney(costExtra),
  };
}

export function productProductionValue(product, byProduct, money = null) {
  const qty = mapLookup(byProduct, product?.id);
  return { qty, value: money?.[Number(product?.id)]?.value ?? productLineValue(product, qty) };
}

/** ערך ללקוח לפי מוצר מתוך מדדי תזרים (ייצור נטו, בלי פחת) */
export function metricsProductionValueBreakdown(metrics, productMap) {
  const rows = [];
  let totalValue = 0;
  const byProduct = metrics?.productionByProduct;
  // ערך לפי המחיר שהיה ביום הרישום (productionByDay: «מוצר|תאריך» ← כמות)
  const dated = createMoneyByProduct();
  for (const [key, qty] of metrics?.productionByDay || []) {
    const [pid, date] = String(key).split('|');
    const product = mapGetById(productMap, pid);
    if (product) dated.add(product, date, qty);
  }
  const money = dated.done();
  const entries = byProduct instanceof Map
    ? byProduct.entries()
    : Object.entries(byProduct || {});
  for (const [pid, qty] of entries) {
    const q = Number(qty) || 0;
    if (q <= 0) continue;
    const product = mapGetById(productMap, pid);
    const value = money[Number(pid)]?.value ?? productLineValue(product, q);
    totalValue += value;
    rows.push({
      productId: Number(pid) || 0,
      product: product || null,
      name: product?.name || `#${pid}`,
      qty: q,
      value,
    });
  }
  rows.sort((a, b) => compareProductsByCatalog(a, b, { id: (r) => r.productId, name: (r) => r.name }) || a.productId - b.productId);
  return { rows, totalValue: roundMoney(totalValue) };
}

export function productProductionCost(product, byProduct, money = null) {
  const qty = mapLookup(byProduct, product?.id);
  const dated = money?.[Number(product?.id)];
  if (dated) {
    return { qty, costRaw: dated.costRaw, costPack: dated.costPack, costExtra: dated.costExtra, cost: dated.cost };
  }
  const raw = roundMoney(qty * (Number(product?.rawMaterialsCost) || 0));
  const pack = roundMoney(qty * (Number(product?.packagingCost) || 0));
  const extra = roundMoney(qty * (Number(product?.additionalCosts) || 0));
  return {
    qty,
    costRaw: raw,
    costPack: pack,
    costExtra: extra,
    cost: roundMoney(raw + pack + extra),
  };
}

/** סדר תצוגה בדוחות: קטגוריה (sortOrder) → מוצר (sortOrder) */
export function compareReportProducts(a, b, categories = []) {
  if (getCatalogOrder() && (a?.id != null || a?.name) && (b?.id != null || b?.name)) {
    const c = compareProductsByCatalog(a, b);
    if (c) return c;
  }
  const catOrder = new Map(
    categories.map((c, i) => [Number(c.id), Number(c.sortOrder) || i + 1]),
  );
  const catA = catOrder.get(Number(a.categoryId)) ?? 9999;
  const catB = catOrder.get(Number(b.categoryId)) ?? 9999;
  if (catA !== catB) return catA - catB;
  return (Number(a.sortOrder) || 0) - (Number(b.sortOrder) || 0)
    || Number(a.id) - Number(b.id);
}

export function sortProductsForReport(products, categories = []) {
  return (products || []).slice().sort((a, b) => compareReportProducts(a, b, categories));
}

/** אחוז התקדמות — יעד 0 = 0% (לא 100%) */
export function pct(current, target) {
  const cur = Number(current) || 0;
  const tgt = Number(target) || 0;
  if (tgt <= 0) return 0;
  if (!Number.isFinite(cur)) return 0;
  return Math.round((cur / tgt) * 100);
}

export function pctDisplay(current, target) {
  const tgt = Number(target) || 0;
  if (tgt <= 0) return '—';
  return `${pct(current, target)}%`;
}

export function progressClass(pctValue) {
  if (pctValue >= 100) return 'good';
  if (pctValue >= 80) return 'warn';
  return 'bad';
}

export function progressBadge(pctValue) {
  if (pctValue >= 100) return { cls: 'badge-success', text: 'הושג' };
  if (pctValue >= 80) return { cls: 'badge-warning', text: 'קרוב' };
  return { cls: 'badge-danger', text: 'חסר' };
}

export function sumEntryQuantities(entries) {
  let total = 0;
  for (const e of entries || []) {
    const q = sanitizeQuantity(e.quantity, { allowZero: false });
    if (q != null) total += q;
  }
  return total;
}

/** רישום פחת מוצר — לא נמכר, עלות נשארת, כמות יורדת מהייצור */
export function isWasteProductionRecord(entry, product = null) {
  return !!(entry?.isWaste || product?.isProductWaste);
}

export function computeProductionTotals(entries, productMap) {
  const byProduct = {};
  const byCategory = {};
  const byCategoryValue = {};
  let total = 0;
  let totalValue = 0;
  let totalCost = 0;
  let skipped = 0;
  let wasteQty = 0;
  let wasteCost = 0;
  const money = createMoneyByProduct();

  for (const e of entries || []) {
    const product = productAtDate(mapGetById(productMap, e.productId), e.date);
    const qty = product ? entryQuantityForProduct(e.quantity, product) : sanitizeQuantity(e.quantity, { allowZero: false });
    if (qty == null) {
      skipped++;
      continue;
    }
    if (!product) {
      skipped++;
      continue;
    }
    if (isWasteProductionRecord(e, product)) {
      wasteQty += qty;
      wasteCost += qty * productUnitCost(product);
      totalCost += qty * productUnitCost(product);
      continue;
    }
    const unitCost = productUnitCost(product);
    const lineValue = productLineValue(product, qty);
    const prodId = Number(e.productId);
    const catId = Number(product.categoryId);
    byProduct[prodId] = (byProduct[prodId] || 0) + qty;
    money.add(mapGetById(productMap, e.productId), e.date, qty);
    byCategory[catId] = (byCategory[catId] || 0) + qty;
    byCategoryValue[catId] = (byCategoryValue[catId] || 0) + lineValue;
    total += qty;
    totalValue += lineValue;
    totalCost += qty * unitCost;
  }

  for (const id of Object.keys(byCategoryValue)) {
    byCategoryValue[id] = roundMoney(byCategoryValue[id]);
  }

  return {
    byProduct,
    money: money.done(),
    byCategory,
    byCategoryValue,
    total,
    totalValue: roundMoney(totalValue),
    totalCost: roundMoney(totalCost),
    skipped,
    wasteQty,
    wasteCost: roundMoney(wasteCost),
  };
}

export function computeReportRows(entries, categories, products, productMap, catMap) {
  const byProduct = {};
  const dated = createMoneyByProduct();
  for (const e of entries || []) {
    const p = productAtDate(mapGetById(productMap, e.productId), e.date);
    if (isWasteProductionRecord(e, p)) continue;
    const qty = p ? entryQuantityForProduct(e.quantity, p) : sanitizeQuantity(e.quantity, { allowZero: false });
    if (qty == null) continue;
    const prodId = Number(e.productId);
    byProduct[prodId] = (byProduct[prodId] || 0) + qty;
    if (p) dated.add(mapGetById(productMap, e.productId), e.date, qty);
  }
  const money = dated.done();

  const detailRows = (entries || [])
    .slice()
    .sort((a, b) => a.date.localeCompare(b.date) || a.productId - b.productId)
    .map((e) => {
      const p = productAtDate(mapGetById(productMap, e.productId), e.date);
      if (isWasteProductionRecord(e, p)) return null;
      const qty = p ? entryQuantityForProduct(e.quantity, p) : sanitizeQuantity(e.quantity, { allowZero: false });
      if (!p || qty == null) return null;
      return [e.date, catMap.get(p.categoryId) || '', p.name, qty, productLineValue(p, qty)];
    })
    .filter(Boolean);

  const summaryRows = categories.map((c) => {
    const { qty, value: val } = sumCategoryTotals(c.id, products, byProduct, money);
    return [c.name, qty, val];
  }).filter((r) => r[1] > 0);

  const totalQty = detailRows.reduce((s, r) => s + r[3], 0);
  const totalVal = roundMoney(detailRows.reduce((s, r) => s + r[4], 0));

  const productSummary = sortProductsForReport(products, categories)
    .map((p) => {
      const { qty, value: val } = productProductionValue(p, byProduct, money);
      return {
        cat: catMap.get(p.categoryId) || '',
        name: p.name,
        qty,
        val,
      };
    })
    .filter((r) => r.qty > 0);

  return { detailRows, summaryRows, totalQty, totalVal, productSummary };
}

export function computeProcessSummary(processLogs, catMap) {
  const map = {};
  for (const log of processLogs || []) {
    const key = `${log.categoryId}|${log.activity}`;
    if (!map[key]) {
      map[key] = { categoryId: log.categoryId, category: catMap.get(log.categoryId) || '', activity: log.activity, qty: 0, count: 0 };
    }
    const q = log.quantity > 0 ? Math.round(Number(log.quantity)) : 0;
    if (Number.isFinite(q)) map[key].qty += q;
    map[key].count += 1;
  }
  return Object.values(map).sort((a, b) => compareCategoriesByCatalog(a, b, { id: (r) => r.categoryId, name: (r) => r.category }));
}

export function addDaysISO(iso, n) {
  const d = new Date(iso + 'T12:00:00');
  if (isNaN(d.getTime())) return null;
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** שבוע לוח שנה: ראשון–שבת שמכיל את התאריך שנבחר */
export function weekRange(anchorIso) {
  if (!anchorIso) {
    return { from: '', to: '', dates: [], label: '' };
  }
  const anchor = anchorIso;
  const d = new Date(`${anchor}T12:00:00`);
  if (isNaN(d.getTime())) {
    return { from: anchor, to: anchor, dates: [anchor], label: anchor };
  }
  const sundayOffset = d.getDay();
  const from = addDaysISO(anchor, -sundayOffset);
  const dates = [];
  const labels = [];
  for (let i = 0; i < 7; i++) {
    const iso = addDaysISO(from, i);
    if (!iso) continue;
    dates.push(iso);
    const day = new Date(`${iso}T12:00:00`);
    labels.push(day.toLocaleDateString('he-IL', { day: 'numeric', month: 'numeric' }));
  }
  if (!dates.length) return { from: anchor, to: anchor, dates: [anchor], label: anchor };
  const to = dates[dates.length - 1];
  return { from, to, dates, label: `${labels[0]} – ${labels[labels.length - 1]}` };
}

export function monthRange(year, month) {
  const y = Number(year);
  const m = Number(month);
  const from = `${y}-${String(m).padStart(2, '0')}-01`;
  const lastDay = new Date(y, m, 0).getDate();
  const to = `${y}-${String(m).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
  const d = new Date(y, m - 1, 1);
  return { from, to, label: d.toLocaleDateString('he-IL', { month: 'long', year: 'numeric' }) };
}

export function qtyForCategoryOnDate(entries, productMap, categoryId, dateIso) {
  let sum = 0;
  for (const e of entries || []) {
    if (e.date !== dateIso) continue;
    const p = mapGetById(productMap, e.productId);
    if (isWasteProductionRecord(e, p)) continue;
    const q = p ? entryQuantityForProduct(e.quantity, p) : sanitizeQuantity(e.quantity, { allowZero: false });
    if (Number(p?.categoryId) === Number(categoryId) && q != null) sum += q;
  }
  return sum;
}

/** סימולציה של איחוד רישומים — לבדיקות ולאימות תקינות */
export function simulateMergeEntries(entries, keepProductId, mergeProductIds) {
  const keepId = Number(keepProductId);
  const mergeIds = new Set((mergeProductIds || []).map(Number).filter((id) => id && id !== keepId));
  let rows = (entries || []).map((e) => ({ ...e }));

  for (const mid of mergeIds) {
    const moving = rows.filter((e) => e.productId === mid);
    for (const e of moving) {
      const sameDay = rows.find((x) => x.productId === keepId && x.date === e.date && x.id !== e.id);
      if (sameDay) {
        sameDay.quantity = (sameDay.quantity || 0) + (e.quantity || 0);
        rows = rows.filter((x) => x.id !== e.id);
      } else {
        e.productId = keepId;
      }
    }
  }
  return rows;
}

export function sumEntriesForProducts(entries, productIds) {
  const ids = new Set((productIds || []).map(Number));
  return sumEntryQuantities((entries || []).filter((e) => ids.has(e.productId)));
}

/**
 * בדיקת תקינות נתוני ייצור — מזהה רישומים יתומים, כפילויות, ופערים בחישובים
 */
export function auditProductionData(products, entries, categories = []) {
  const issues = [];
  const productMap = buildProductMap(products);
  const validProductIds = new Set((products || []).map((p) => p.id));
  const catMap = new Map((categories || []).map((c) => [c.id, c.name]));

  for (const e of entries || []) {
    const qty = sanitizeQuantity(e.quantity, { allowZero: false });
    if (qty == null && e.quantity != null && e.quantity !== '') {
      issues.push({ kind: 'invalid_quantity', entryId: e.id, quantity: e.quantity });
    }
    if (!validProductIds.has(e.productId)) {
      issues.push({
        kind: 'orphan_entry',
        entryId: e.id,
        productId: e.productId,
        quantity: e.quantity,
      });
    }
  }

  const dayProductKeys = new Map();
  for (const e of entries || []) {
    if (!validProductIds.has(e.productId)) continue;
    const key = `${e.date}|${e.productId}|${e.isWaste ? '1' : '0'}`;
    if (dayProductKeys.has(key)) {
      issues.push({
        kind: 'duplicate_date_product',
        date: e.date,
        productId: e.productId,
        entryIds: [dayProductKeys.get(key), e.id],
      });
    } else {
      dayProductKeys.set(key, e.id);
    }
  }

  const validEntries = (entries || []).filter((e) => validProductIds.has(e.productId));
  const totals = computeProductionTotals(validEntries, productMap);
  const productSum = Object.values(totals.byProduct).reduce((s, n) => s + n, 0);
  const categorySum = Object.values(totals.byCategory).reduce((s, n) => s + n, 0);
  const rawEntryQty = sumEntryQuantities(validEntries);
  const expectedRawQty = (totals.total || 0) + (totals.wasteQty || 0);

  if (productSum !== totals.total) {
    issues.push({ kind: 'product_sum_mismatch', productSum, total: totals.total });
  }
  if (categorySum !== totals.total) {
    issues.push({ kind: 'category_sum_mismatch', categorySum, total: totals.total });
  }
  if (rawEntryQty !== expectedRawQty) {
    issues.push({ kind: 'raw_qty_mismatch', rawEntryQty, total: expectedRawQty });
  }

  for (const cat of categories || []) {
    const fromProducts = sumCategoryTotals(cat.id, products, totals.byProduct).qty;
    const fromCat = mapLookup(totals.byCategory, cat.id);
    if (fromProducts !== fromCat) {
      issues.push({
        kind: 'category_product_mismatch',
        categoryId: cat.id,
        categoryName: cat.name,
        fromProducts,
        fromCat,
      });
    }
  }

  const report = computeReportRows(validEntries, categories || [], products || [], productMap, catMap);
  if (report.totalQty !== totals.total) {
    issues.push({ kind: 'report_qty_mismatch', reportQty: report.totalQty, total: totals.total });
  }
  if (report.totalVal !== totals.totalValue) {
    issues.push({ kind: 'report_val_mismatch', reportVal: report.totalVal, totalVal: totals.totalValue });
  }

  return {
    ok: issues.length === 0,
    issues,
    totals,
    rawEntryQty,
    validEntries: validEntries.length,
    orphanEntries: (entries || []).length - validEntries.length,
  };
}

/** מתחת לאחוז הזה מוצר מסומן כ"רווח נמוך" בדוח הרווחיות */
export const LOW_MARGIN_PCT = 20;

/** עלות מתחת לאחוז הזה מהמחיר כנראה שגויה (מתכון חסר / יחידה שגויה) */
export const SUSPECT_COST_PCT = 5;

/**
 * רווחיות לפי מוצר: כמות, הכנסה, עלות, רווח ואחוז רווח, עם פירוק לפי חודש.
 * פחת: הכמות לא נספרת כהכנסה, אבל העלות שלו נספרת (כמו ב-computeProductionTotals).
 * מוצר בלי עלות או בלי מחיר מסומן ולא נכנס לסיכום, כדי שלא ייראה כרווח מלא.
 */
export function computeProductProfitability(entries, productMap) {
  const byId = new Map();
  const monthSet = new Set();
  const blank = () => ({ qty: 0, wasteQty: 0, value: 0, cost: 0 });

  for (const e of entries || []) {
    const current = mapGetById(productMap, e.productId);
    if (!current) continue;
    const product = productAtDate(current, e.date);
    const qty = entryQuantityForProduct(e.quantity, product);
    if (qty == null) continue;
    const month = String(e.date || '').slice(0, 7);
    if (month) monthSet.add(month);
    const id = Number(product.id);
    let row = byId.get(id);
    if (!row) {
      row = { productId: id, product: current, name: product.name || `#${id}`, ...blank(), months: {} };
      byId.set(id, row);
    }
    const m = month ? (row.months[month] ||= blank()) : null;
    const cost = qty * productUnitCost(product);
    row.cost += cost;
    if (m) m.cost += cost;
    if (isWasteProductionRecord(e, product)) {
      row.wasteQty += qty;
      if (m) m.wasteQty += qty;
      continue;
    }
    const value = productLineValue(product, qty);
    row.qty += qty;
    row.value += value;
    if (m) {
      m.qty += qty;
      m.value += value;
    }
  }

  const finish = (o) => {
    o.value = roundMoney(o.value);
    o.cost = roundMoney(o.cost);
    o.profit = roundMoney(o.value - o.cost);
    o.marginPct = o.value > 0 ? Math.round((o.profit / o.value) * 1000) / 10 : null;
    return o;
  };

  const rows = [...byId.values()].map((row) => {
    finish(row);
    for (const m of Object.values(row.months)) finish(m);
    const hasPrice = (Number(row.product.unitPrice) || 0) > 0;
    const hasCost = productHasCost(row.product);
    if (!hasPrice) row.status = 'missing-price';
    else if (!hasCost) row.status = 'missing-cost';
    else if (row.profit < 0) row.status = 'loss';
    else if (row.value > 0 && (row.cost / row.value) * 100 < SUSPECT_COST_PCT) row.status = 'suspect';
    else if (row.marginPct != null && row.marginPct < LOW_MARGIN_PCT) row.status = 'low';
    else row.status = 'ok';
    row.complete = hasPrice && hasCost;
    return row;
  });

  rows.sort((a, b) => (Number(b.complete) - Number(a.complete))
    || (b.profit - a.profit)
    || a.name.localeCompare(b.name, 'he'));

  const totals = finish(rows.filter((r) => r.complete).reduce((acc, r) => {
    acc.qty += r.qty;
    acc.value += r.value;
    acc.cost += r.cost;
    return acc;
  }, blank()));

  return {
    rows,
    months: [...monthSet].sort(),
    totals,
    incomplete: rows.filter((r) => !r.complete),
    losing: rows.filter((r) => r.status === 'loss'),
    suspect: rows.filter((r) => r.status === 'suspect'),
  };
}

/** אצוות מוצר לוקחות 3–5 ימים → התראה אחרי 6. חומר בתהליך — אחרי יומיים (כמו קודם). */
export const STALE_PRODUCT_RUN_DAYS = 6;
export const STALE_PROCESS_RUN_DAYS = 2;

/**
 * אצוות שנשארו פתוחות יותר מדי ימים.
 * מוצר: status=active, אחרי days ימים. חומר בתהליך: לא נסגר ידנית ועדיין בלי משקל אחרי עיבוד, אחרי processDays.
 */
export function findStaleOpenRuns(runs = [], nowMs = Date.now(), days = STALE_PRODUCT_RUN_DAYS, processDays = STALE_PROCESS_RUN_DAYS) {
  const out = [];
  for (const run of runs || []) {
    if (!run) continue;
    const isProcess = run.flowKind === 'process' || /^P-\d{5}-\d{2,}$/i.test(String(run.processBatchCode || run.batchNumber || ''));
    const open = isProcess
      ? !run.closedManually && !(Number(run.outputKg) > 0) && run.status !== 'completed'
      : run.status === 'active';
    if (!open) continue;
    const limit = (isProcess ? processDays : days) * 86400000;
    const startMs = Date.parse(run.startedAt || (run.date ? `${run.date}T00:00:00` : ''));
    if (!Number.isFinite(startMs) || nowMs - startMs < limit) continue;
    out.push({ run, isProcess, days: Math.floor((nowMs - startMs) / 86400000) });
  }
  return out.sort((a, b) => b.days - a.days);
}

function stampMs(value) {
  if (!value) return NaN;
  const text = String(value).trim();
  if (/[zZ]$|[+-]\d{2}:?\d{2}$/.test(text)) return Date.parse(text);
  const m = text.match(/^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2}))?)?/);
  if (!m) return NaN;
  return new Date(+m[1], +m[2] - 1, +m[3], +(m[4] || 12), +(m[5] || 0), +(m[6] || 0)).getTime();
}

/**
 * שעת סיום מוצעת לאצווה: תמיד עכשיו.
 * באצווה שפתוחה 12 שעות ומעלה מוחזרת גם הפעולה האחרונה שנרשמה בה (שלב, מנה, רישום ייצור), לבחירה בלחיצה.
 * @returns {{ at: Date, lastAt: Date|null }}
 */
export function suggestRunFinishTime(run, { steps = null, entries = [], nowMs = Date.now() } = {}) {
  const startMs = stampMs(run?.startedAt || run?.date);
  if (!Number.isFinite(startMs) || nowMs - startMs < 12 * 3600000) return { at: new Date(nowMs), lastAt: null };
  const stamps = [startMs];
  for (const step of steps || run?.steps || []) {
    stamps.push(stampMs(step.completedAt), stampMs(step.startedAt));
    for (const b of step.portionBatches || []) stamps.push(stampMs(b.recordedAt));
  }
  for (const log of run?.runPortionLogs || []) stamps.push(stampMs(log.recordedAt));
  for (const e of entries || []) stamps.push(stampMs(e.updatedAt || e.createdAt));
  const latest = Math.max(...stamps.filter((ms) => Number.isFinite(ms) && ms <= nowMs));
  return { at: new Date(nowMs), lastAt: new Date(latest) };
}
