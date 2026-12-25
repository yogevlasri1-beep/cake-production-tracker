/**
 * רשימת אריזה למוצר (מגרסה 668): כמה פריטי אריזה מהמחסן (תחתית, מכסה, מדבקה, קרטון…),
 * ולכל פריט «כמה מוצרים נכנסים בו» (ברירת מחדל 1; קרטון של 10 → 10).
 * עלות למוצר = מחיר יחידת אריזה ÷ כמה מוצרים נכנסים בה. הסכום נשמר ב-packagingCost של המוצר,
 * כך שכל חישובי העלות והרווח הקיימים ממשיכים לעבוד בלי שינוי.
 */
import { db } from './db.js?v=799';
import { localDateTimeISO, todayISO, productRecordUsesKg } from './utils.js?v=799';
import { withPriceHistory, costPerEntryUnit, priceHistoryRows, PRICE_CHANGE_FIX } from './product-price-history.js?v=799';

const MAX_ITEMS = 12;

function posInt(value, fallback = 1) {
  const n = Math.floor(Number(value));
  if (!Number.isFinite(n) || n < 1) return fallback;
  return Math.min(n, 100000);
}

const money = (n) => Math.round(Number(n) * 100) / 100;

/**
 * [{ materialId, productsPer, name }] — מזהים תקינים בלבד, בלי כפילויות של אותו פריט.
 * name (ו-materialIdSid מהסנכרון) נשמרים כדי שמכשיר אחר ימצא את אותו פריט — המספר שונה בכל מכשיר.
 */
export function sanitizePackagingItems(raw) {
  const list = Array.isArray(raw) ? raw : [];
  const out = [];
  const seen = new Set();
  for (const item of list) {
    const materialId = Math.floor(Number(item?.materialId));
    if (!Number.isFinite(materialId) || materialId < 1 || seen.has(materialId)) continue;
    seen.add(materialId);
    const name = String(item?.name || '').trim().slice(0, 120);
    out.push({
      materialId,
      productsPer: posInt(item?.productsPer, 1),
      ...(name ? { name } : {}),
      ...(item?.materialIdSid ? { materialIdSid: String(item.materialIdSid) } : {}),
    });
    if (out.length >= MAX_ITEMS) break;
  }
  return out;
}

/** מחיר ליחידת אריזה אחת (מחיר האריזה ÷ כמה יחידות בחבילה שנקנית) */
export function packagingUnitCost(material) {
  const price = Number(material?.unitPrice) || 0;
  if (!(price > 0)) return null;
  return price / posInt(material?.packUnitsCount, 1);
}

/**
 * @returns {{ total: number, lines: Array<{ materialId, productsPer, material, unitCost, perProduct }>, missing: number }}
 */
export function computeProductPackaging(items, materialsById) {
  const lines = sanitizePackagingItems(items).map((it) => {
    const material = materialsById?.get?.(it.materialId) || null;
    const unitCost = material ? packagingUnitCost(material) : null;
    const perProduct = unitCost != null ? money(unitCost / it.productsPer) : null;
    return { ...it, material, unitCost, perProduct };
  });
  const total = money(lines.reduce((s, l) => s + (l.perProduct || 0), 0));
  const missing = lines.filter((l) => l.perProduct == null).length;
  return { total, lines, missing };
}

/**
 * רשימת האריזה נרשמת תמיד ליחידות (4 יחידות בקרטון). מוצר שנרשם בק״ג — עלות האריזה שלו נשמרת לק״ג,
 * לפי משקל היחידה מההרכב, כמו עלות חומרי הגלם.
 */
async function storedPackagingCost(product, total) {
  if (!productRecordUsesKg(product)) return total;
  const { computeProductCompositionCostTotals } = await import('./kitchen-db.js?v=799');
  const { usesKg, totalWeightGrams } = await computeProductCompositionCostTotals(product.id);
  return money(costPerEntryUnit(total, totalWeightGrams, usesKg));
}

async function materialsMap() {
  return new Map((await db.rawMaterials.toArray()).map((m) => [Number(m.id), m]));
}

/**
 * שומר רשימת אריזה למוצרים (אחד או כמה — «להחיל גם על»), ומעדכן את עלות האריזה שלהם.
 * רשימה ריקה מנקה את הרשימה ומשאירה את עלות האריזה הידנית כמו שהיא.
 */
export async function setProductsPackagingItems(productIds, items) {
  const clean = sanitizePackagingItems(items);
  const mats = await materialsMap();
  // פריט שלא קיים במכשיר הזה היה נספר כ-₪0 ומאפס את עלות האריזה
  if (clean.some((it) => !mats.has(it.materialId))) {
    throw new Error('פריט אריזה מהרשימה לא נמצא במכשיר הזה. בחר אותו מחדש או הסר את השורה');
  }
  for (const it of clean) it.name = String(mats.get(it.materialId).name || '').trim().slice(0, 120);
  const { total } = computeProductPackaging(clean, mats);
  const ids = [...new Set((productIds || []).map((x) => Math.floor(Number(x))).filter((x) => x > 0))];
  for (const id of ids) {
    const product = await db.products.get(id);
    const patch = { packagingItems: clean, updatedAt: localDateTimeISO() };
    if (clean.length) patch.packagingCost = await storedPackagingCost(product, total);
    await db.products.update(id, withPriceHistory(product, patch, { today: todayISO() }));
  }
  return { total, count: ids.length };
}

/** מחיר של פריט אריזה השתנה (סריקה, עריכה) — עלות האריזה מתעדכנת בכל המוצרים שמשתמשים בו */
export async function syncProductsPackagingForMaterial(materialId) {
  const mid = Number(materialId);
  if (!mid) return 0;
  const products = await db.products.toArray();
  const affected = products.filter((p) => sanitizePackagingItems(p.packagingItems).some((it) => it.materialId === mid));
  if (!affected.length) return 0;
  const mats = await materialsMap();
  let changed = 0;
  for (const p of affected) {
    const { total, lines } = computeProductPackaging(p.packagingItems, mats);
    if (lines.some((l) => !l.material)) continue; // רשימה שלא מזוהה במלואה כאן — לא רושמים עלות חלקית
    const cost = await storedPackagingCost(p, total);
    if (Math.abs(cost - (Number(p.packagingCost) || 0)) < 0.005) continue;
    await db.products.update(p.id, withPriceHistory(p, { packagingCost: cost, updatedAt: localDateTimeISO() }, { today: todayISO() }));
    changed += 1;
  }
  return changed;
}

/**
 * משלים רשימות אריזה ישנות, רק במכשיר שבו הרשימה נכונה בוודאות: כל הפריטים קיימים והסכום תואם לעלות השמורה.
 * - בלי שם פריט (לפני גרסה 746): מוסיף אותו, ומשם זה מגיע לשאר המכשירים.
 * - מוצר בק״ג שנשמרה לו עלות של יחידה שלמה (לפני גרסה 748): מתקן לק״ג, גם אחורה — אם תמיד נרשם בק״ג.
 */
export async function stampPackagingNames() {
  const products = (await db.products.toArray())
    .filter((p) => sanitizePackagingItems(p.packagingItems).some((it) => !it.name)
      || (productRecordUsesKg(p) && sanitizePackagingItems(p.packagingItems).length));
  if (!products.length) return 0;
  const mats = await materialsMap();
  let stamped = 0;
  for (const p of products) {
    const items = sanitizePackagingItems(p.packagingItems);
    const { total, lines, missing } = computeProductPackaging(items, mats);
    if (missing) continue;
    const stored = Number(p.packagingCost) || 0;
    const right = await storedPackagingCost(p, total);
    const perUnit = Math.abs(stored - total) < 0.005;
    const isRight = Math.abs(stored - right) < 0.005;
    if (!perUnit && !isRight) continue;
    const patch = {};
    if (items.some((it) => !it.name)) {
      patch.packagingItems = items.map((it, i) => ({ ...it, name: String(lines[i].material.name || '').trim().slice(0, 120) }));
    }
    if (!isRight) patch.packagingCost = right;
    if (!Object.keys(patch).length) continue;
    const alwaysKg = priceHistoryRows(p).every((r) => productRecordUsesKg(r));
    await db.products.update(p.id, withPriceHistory(p, { ...patch, updatedAt: localDateTimeISO() }, {
      today: todayISO(), ...(alwaysKg ? { mode: PRICE_CHANGE_FIX } : {}),
    }));
    stamped += 1;
  }
  return stamped;
}

/** מוצרים לפי קטגוריה — לרשימת «להחיל גם על» */
export async function listProductsByCategoryForPackaging() {
  const [products, categories] = await Promise.all([db.products.toArray(), db.categories.toArray()]);
  const catName = new Map(categories.map((c) => [Number(c.id), c.name]));
  const order = new Map(categories.map((c) => [Number(c.id), Number(c.sortOrder) || 0]));
  const groups = new Map();
  for (const p of products) {
    if (p.active === false) continue;
    const cid = Number(p.categoryId) || 0;
    if (!groups.has(cid)) groups.set(cid, { categoryId: cid, name: catName.get(cid) || 'ללא קטגוריה', products: [] });
    groups.get(cid).products.push({ id: p.id, name: p.name, hasItems: sanitizePackagingItems(p.packagingItems).length > 0 });
  }
  return [...groups.values()]
    .sort((a, b) => (order.get(a.categoryId) ?? 0) - (order.get(b.categoryId) ?? 0))
    .map((g) => ({ ...g, products: g.products.sort((a, b) => String(a.name).localeCompare(String(b.name), 'he')) }));
}
