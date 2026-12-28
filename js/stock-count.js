/**
 * עמדת «ספירת מלאי» (סוף שנה): רישום ידני נפרד. לא קוראת ולא משנה את המלאי (inventoryBalances).
 *
 * הכול בטבלת settings, שכבר מסונכרנת בין המכשירים:
 *   stockCount.<id>              שם, תאריך, מצב
 *   stockCount.<id>.item.<ref>   רשומה לכל פריט, כדי ששני עובדים לא ידרסו זה את זה
 *   stockCount.<id>.frozen       השורות כמו שהיו ברגע «סיים ספירה» (שמות ומחירים)
 *   stockCount.exportPrefs       מה נכנס לאקסל
 * ref = <סוג>:<מזהה סנכרון>, כי המספר המקומי שונה בין מכשירים.
 */
import {
  db, ValidationError, getProducts, getProductsCatalogLayout, getSetting, isProductWasteCategory, setSetting,
} from './db.js?v=817';
import {
  clusterMaterialRows, getMaterialPurchasePricePerKg, getProductDetail, getRawMaterials, getRecipes, getSupplierCategories,
  getSuppliers, inferRawMaterialSupplierRole, isFreeMaterial, packageWeightKgFromGrams, productAllergenLabel, sanitizeKgPerLiter,
} from './kitchen-db.js?v=817';
import { getMaterialGroups, splitByMaterialGroups } from './material-groups.js?v=817';
import { listFlowCategories, listProcessFlows, listProcessRuns } from './process-materials.js?v=817';
import { flowRecipeCategory, rollingCostPerKg } from './process-materials-math.js?v=817';
import { productHasCost, productLineValue, productUnitCost } from './calc.js?v=817';
import { isKgUnit } from './pack-weight.js?v=817';
import { localDateTimeISO, productRecordUsesKg } from './utils.js?v=817';
import { ensureSyncId } from './sync/id-map.js?v=817';
import { getCurrentUserDisplayName, getCurrentUserEmail, isCurrentUserReadOnly } from './auth.js?v=817';

const PREFIX = 'stockCount.';
export const EXPORT_PREFS_KEY = `${PREFIX}exportPrefs`;
const headKey = (id) => `${PREFIX}${id}`;
const itemPrefix = (id) => `${PREFIX}${id}.item.`;
const frozenKey = (id) => `${PREFIX}${id}.frozen`;

export const COUNT_SECTIONS = [
  { id: 'products', label: 'מוצרים' },
  { id: 'raw', label: 'חומרי גלם' },
  { id: 'packaging', label: 'אריזות' },
  { id: 'cleaning', label: 'חומרי ניקיון' },
  { id: 'process', label: 'חומרים בתהליך' },
  { id: 'other', label: 'אחר' },
];
const SECTION_IDS = COUNT_SECTIONS.map((s) => s.id);
export const COUNT_PLACES = ['מחסן', 'מקרר', 'מקפיא', 'ייצור'];
export const CUSTOM_CAT = 'פריטים שהוספתי';
const GONE_CAT = 'כבר לא ברשימות';

const round3 = (n) => Math.round(n * 1000) / 1000;
const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
const text = (v, max) => String(v ?? '').trim().slice(0, max);
const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
const positive = (v) => (Number(v) > 0 ? Number(v) : null);

/**
 * מה שהוקלד בשדה כמות: מספר, או חיבור כמו 12+5+3.
 * ריק ← null. לא תקין ← NaN. פסיק נדחה, כי 1,250 יכול להיות גם אלף וגם אחד ורבע.
 */
export function parseCountInput(raw) {
  const s = String(raw ?? '').replace(/\s+/g, '').replace(/^\++|\++$/g, '');
  if (!s) return null;
  const parts = s.split('+');
  if (parts.length > 40 || !parts.every((p) => /^(\d+\.?\d*|\.\d+)$/.test(p))) return NaN;
  const sum = round3(parts.reduce((n, p) => n + Number(p), 0));
  return sum <= 1_000_000 ? sum : NaN;
}

/**
 * הסכום של שורה. missingSize: נרשמו אריזות / קרטונים, ולא ידוע כמה יש בכל אחד.
 * @returns {{ packs, open, size, total: number|null, counted: boolean, missingSize: boolean }}
 */
export function countTotals(def, item) {
  const num = (v) => { const n = parseCountInput(v); return Number.isNaN(n) ? null : n; };
  const packs = def?.packLabel ? num(item?.packs) : null;
  const open = num(item?.open);
  const size = positive(item?.packSize) ?? positive(def?.packSize);
  const counted = packs > 0 || open > 0;
  const missingSize = packs > 0 && !size;
  return {
    packs, open, size, counted, missingSize,
    total: counted && !missingSize ? round3((packs || 0) * (size || 0) + (open || 0)) : null,
  };
}

const refOf = async (kind, collection, id) => `${kind}:${await ensureSyncId(collection, id)}`;

/** מוצר: סופרים קרטונים ויחידות. מוצר שנמכר בק״ג ואין לו משקל יחידה: ק״ג. price = עלות ליחידה שסופרים. */
export function productCountDef(p) {
  const weight = positive(p.unitWeightKg);
  const usesKg = productRecordUsesKg(p);
  const byKg = usesKg && !weight;
  const perCounted = usesKg && weight ? weight : 1;
  return {
    kind: 'product',
    name: p.name,
    packLabel: byKg ? '' : 'קרטונים',
    openLabel: byKg ? 'ק״ג' : 'יחידות',
    unit: byKg ? 'ק״ג' : 'יח׳',
    packSize: byKg ? null : positive(p.unitsPerCarton),
    sizeLabel: 'יח׳ בקרטון',
    price: productHasCost(p) ? productUnitCost(p) * perCounted : null,
    salePrice: Number(p.unitPrice) > 0 ? productLineValue(p, 1) * perCounted : null,
    unitWeightKg: byKg ? 1 : weight,
    shelfLife: text(p.shelfLife, 60),
    storage: text(p.storageConditions, 80),
  };
}

/** חומר מהמחסן. role: raw / packaging / cleaning. price = מחיר קנייה ליחידה שסופרים, null כשאין או כשלא ברור. */
export function materialCountDef(m, role, supplierName = '') {
  const listPrice = positive(m.unitPrice);
  const base = {
    kind: 'material',
    name: m.name,
    supplier: supplierName,
    sku: text(m.sku, 60),
    barcode: text(m.barcode, 60),
  };
  if (role !== 'raw') {
    // אריזה שיש בה כמה יחידות (שרוול של 100): סופרים חבילות ובודדות, והמחיר מתחלק
    const inPack = Number(m.packUnitsCount) > 1 ? Number(m.packUnitsCount) : null;
    const unit = inPack ? 'יח׳' : text(m.unit, 20) || 'יח׳';
    return {
      ...base, unit, packSize: inPack, packLabel: inPack ? 'חבילות' : '', openLabel: inPack ? 'בודדות' : unit, sizeLabel: 'יח׳ בחבילה',
      price: listPrice ? listPrice / (inPack || 1) : null,
    };
  }
  const perLiter = sanitizeKgPerLiter(m.kgPerLiter) != null || /^ליטר/.test(String(m.unit || '').trim());
  const packSize = packageWeightKgFromGrams(m.packageWeightGrams);
  // בלי משקל אריזה, מחיר של «שק» לא אומר כמה עולה ק״ג
  const clear = packSize || perLiter || !String(m.unit || '').trim() || isKgUnit(m.unit);
  const unit = perLiter ? 'ליטר' : 'ק״ג';
  return {
    ...base, unit, packSize, packLabel: 'אריזות', openLabel: unit, sizeLabel: `${unit} באריזה`,
    price: isFreeMaterial(m) ? 0 : clear ? getMaterialPurchasePricePerKg(m) : null,
  };
}

const byName = (a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'he');
const allergenText = (ids) => (Array.isArray(ids) ? ids.map((id) => productAllergenLabel(id)).filter(Boolean).join(', ') : '');

/**
 * כל מה שאפשר לספור, לפי הסדר שבאפליקציה.
 * details: גם אלרגנים (חישוב כבד יותר, רק לאקסל ולסגירה).
 * @returns {Promise<Array<{ section, cat, ref, refs: string[], inactive?: boolean, ...def }>>}
 */
export async function loadCountCatalog({ details = false } = {}) {
  const [layout, products, materials, groups, supplierCats, suppliers, flows, flowCats, recipes, runs] = await Promise.all([
    getProductsCatalogLayout(), getProducts(), getRawMaterials(), getMaterialGroups().catch(() => null), getSupplierCategories(),
    getSuppliers(), listProcessFlows(), listFlowCategories(), getRecipes(), listProcessRuns(),
  ]);
  const defs = [];
  const add = (section, cat, ref, def, extra = {}) => defs.push({ section, cat, ref, refs: [ref], ...def, ...extra });

  const seen = new Set();
  const cats = [
    ...layout.groups.flatMap((g) => g.categories.map((c) => ({ c, label: g.name === c.name ? c.name : `${g.name} · ${c.name}` }))),
    ...layout.ungrouped.map((c) => ({ c, label: c.name })),
  ].filter(({ c }) => !isProductWasteCategory(c));
  const wasteIds = new Set(layout.allCategories.filter(isProductWasteCategory).flatMap((c) => (c.products || []).map((p) => p.id)));
  const pushProduct = async (p, label) => {
    if (seen.has(p.id) || wasteIds.has(p.id)) return;
    seen.add(p.id);
    let allergens = '';
    if (details) {
      const d = await getProductDetail(p.id, { persist: false }).catch(() => null);
      allergens = allergenText(d?.allergenIds || p.allergens);
    }
    add('products', label, await refOf('product', 'products', p.id), { ...productCountDef(p), allergens }, { inactive: p.active === false });
  };
  for (const { c, label } of cats) for (const p of c.products || []) await pushProduct(p, label);
  for (const p of products) await pushProduct(p, 'בלי קטגוריה');

  const catById = new Map(supplierCats.map((c) => [c.id, c]));
  const supplierById = new Map(suppliers.map((s) => [Number(s.id), s.name]));
  const clusters = clusterMaterialRows(materials).filter((c) => c.canonical).map(({ canonical, members }) => {
    // חומר משני ספקים = שורה אחת, עם הספק שיש לו מחיר
    const main = [canonical, ...members].find((m) => Number(m.unitPrice) > 0) || canonical;
    const role = inferRawMaterialSupplierRole(canonical, catById);
    return { name: canonical.name, main, members, role: role === 'packaging' || role === 'cleaning' ? role : 'raw' };
  }).sort(byName);
  for (const role of ['raw', 'packaging', 'cleaning']) {
    const split = splitByMaterialGroups(clusters.filter((c) => c.role === role), groups || [], (c) => c.members);
    // «בלי קבוצה» בסוף, כדי שהספירה תתחיל בקבוצות המסודרות
    for (const { group, items } of [...split.filter((s) => s.group), ...split.filter((s) => !s.group)]) {
      for (const c of items) {
        const refs = await Promise.all(c.members.map((m) => refOf('material', 'rawMaterials', m.id)));
        add(role, group?.name || 'בלי קבוצה', refs[c.members.indexOf(c.main)] || refs[0], {
          ...materialCountDef(c.main, role, supplierById.get(Number(c.main.supplierId)) || ''),
          name: c.name, allergens: allergenText(c.main.allergens),
        }, { refs });
      }
    }
  }

  const rows = flows.map((f) => ({ f, name: f.name, cat: flowRecipeCategory(f, recipes, flowCats).category }));
  const rank = new Map(flowCats.map((c, i) => [Number(c.id), i]));
  rows.sort((a, b) => (rank.get(Number(a.cat?.id)) ?? 1e6) - (rank.get(Number(b.cat?.id)) ?? 1e6));
  for (const { f, cat } of rows) {
    add('process', cat?.label || cat?.name || 'בלי קטגוריה', await refOf('flow', 'flows', f.id), {
      kind: 'flow', name: f.name, packLabel: '', openLabel: 'ק״ג', unit: 'ק״ג', packSize: null,
      price: positive(rollingCostPerKg(runs.filter((r) => Number(r.flowId) === Number(f.id)))),
    });
  }
  return defs;
}

/** פריט שנוסף ביד, או פריט שנספר ונמחק אחר כך מהאפליקציה: הפרטים מתוך הרשומה עצמה. */
function defFromItem(item) {
  const custom = item.kind === 'custom';
  return {
    section: SECTION_IDS.includes(item.section) ? item.section : 'other',
    cat: custom ? CUSTOM_CAT : GONE_CAT,
    ref: item.ref, refs: [item.ref], kind: item.kind, name: item.name || 'פריט', custom,
    packLabel: custom ? '' : item.packLabel || (item.packs ? 'אריזות' : ''),
    openLabel: item.unit || 'יח׳', unit: item.unit || 'יח׳', packSize: null, sizeLabel: 'כמה באריזה',
    price: positive(item.price),
  };
}

/** מחבר רשימה ורשומות לשורות המסך והאקסל, בסדר הקטגוריות. */
export function buildCountRows(catalog, items) {
  const left = new Map(items.filter((i) => !i.removed).map((i) => [i.ref, i]));
  const rows = [];
  const push = (def, item) => {
    const t = countTotals(def, item);
    const qty = t.total;
    const { refs, ...plain } = def;
    rows.push({
      ...plain,
      ref: item?.ref || def.ref,
      item: item || null,
      ...t,
      kg: qty != null && def.unitWeightKg ? round3(qty * def.unitWeightKg) : null,
      value: qty != null && def.price != null ? round2(qty * def.price) : null,
      saleValue: qty != null && def.salePrice != null ? round2(qty * def.salePrice) : null,
    });
  };
  for (const def of catalog) {
    const found = def.refs.filter((r) => left.has(r));
    // שני ספקים שאוחדו אחרי הספירה: שורה לכל רישום, כדי שכלום לא ייעלם
    const counted = found.filter((r) => countTotals(def, left.get(r)).counted);
    const use = counted.length ? counted : found.slice(0, 1);
    found.forEach((r) => { if (!use.includes(r)) left.delete(r); });
    if (!use.length) { if (!def.inactive) push(def, null); continue; }
    for (const r of use) {
      const item = left.get(r);
      left.delete(r);
      if (!def.inactive || countTotals(def, item).counted) push(def, item);
    }
  }
  for (const item of left.values()) {
    const def = defFromItem(item);
    if (def.custom || countTotals(def, item).counted) push(def, item);
  }
  return SECTION_IDS.flatMap((id) => rows.filter((r) => r.section === id));
}

/** שורות לפי קטגוריה קטנה, בסדר שהגיעו */
export function groupRowsByCat(rows) {
  const out = new Map();
  for (const r of rows) {
    if (!out.has(r.cat)) out.set(r.cat, []);
    out.get(r.cat).push(r);
  }
  return [...out].map(([cat, list]) => ({ cat, rows: list }));
}

export const countValue = (rows) => round2(rows.reduce((n, r) => n + (r.value || 0), 0));
/** נספרו, אבל אי אפשר לחשב להם שווי */
export const rowsWithoutValue = (rows) => rows.filter((r) => r.counted && r.value == null);

// ── שמירה ──
const stamp = () => ({ at: localDateTimeISO(), by: getCurrentUserDisplayName() || getCurrentUserEmail() || '' });
function assertCanWrite() {
  if (isCurrentUserReadOnly()) throw new ValidationError('👁 צפייה בלבד — אין אפשרות לשמור');
}

export async function listStockCounts() {
  const rows = await db.settings.where('key').startsWith(PREFIX).toArray();
  return rows.filter((r) => r.value?.type === 'stockCount' && !r.value.deleted).map((r) => r.value)
    .sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(b.createdAt).localeCompare(String(a.createdAt)));
}

export async function getStockCount(id) {
  const head = await getSetting(headKey(id));
  return head && !head.deleted ? head : null;
}

export async function getCountItems(id) {
  return (await db.settings.where('key').startsWith(itemPrefix(id)).toArray()).map((r) => r.value).filter((v) => v?.ref);
}

export async function createStockCount({ name, date }) {
  assertCanWrite();
  const title = text(name, 60);
  if (!title) throw new ValidationError('חסר שם לספירה');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date || ''))) throw new ValidationError('חסר תאריך');
  const [last] = await listStockCounts();
  const id = newId();
  // פריטים שנוספו ביד בספירה הקודמת חוזרים, בלי כמות
  const custom = last ? (await getCountItems(last.id)).filter((i) => i.kind === 'custom' && !i.removed) : [];
  for (const { ref, kind, section, name: n, unit, price } of custom) {
    await setSetting(itemPrefix(id) + ref, { ref, kind, section, name: n, unit, price, ...stamp() });
  }
  const head = { type: 'stockCount', id, name: title, date, status: 'open', createdAt: localDateTimeISO(), createdBy: stamp().by };
  await setSetting(headKey(id), head);
  return head;
}

async function patchHead(id, patch) {
  assertCanWrite();
  const head = await getStockCount(id);
  if (!head) throw new ValidationError('הספירה לא נמצאה');
  const next = { ...head, ...patch };
  await setSetting(headKey(id), next);
  return next;
}

export const renameStockCount = (id, { name, date }) => {
  const title = text(name, 60);
  if (!title || !/^\d{4}-\d{2}-\d{2}$/.test(String(date || ''))) throw new ValidationError('צריך שם ותאריך');
  return patchHead(id, { name: title, date });
};
export const deleteStockCount = (id) => patchHead(id, { deleted: true, deletedAt: localDateTimeISO() });
export const reopenStockCount = (id) => patchHead(id, { status: 'open', closedAt: null });

/** שמירות של אותו פריט אחת אחרי השנייה: כל שמירה קוראת, מעדכנת רק את מה שהשתנה, וכותבת. */
let queue = Promise.resolve();
const inOrder = (fn) => {
  const run = queue.then(fn);
  queue = run.catch(() => {});
  return run;
};
/** מחכה לשמירות שכבר יצאו לדרך (לפני אקסל וסגירה) */
export const flushCountSaves = () => queue;

const ITEM_TEXT = { packs: 120, open: 120, note: 200, place: 40 };
function cleanItemPatch(patch) {
  const out = {};
  for (const [key, max] of Object.entries(ITEM_TEXT)) if (key in patch) out[key] = text(patch[key], max);
  for (const key of ['packs', 'open']) {
    if (key in out && Number.isNaN(parseCountInput(out[key]))) throw new ValidationError('רק מספרים וסימן +, למשל 12+5. בלי פסיק');
  }
  for (const key of ['packSize', 'price']) {
    if (!(key in patch)) continue;
    const n = parseCountInput(patch[key]);
    if (Number.isNaN(n)) throw new ValidationError('מספר לא תקין');
    out[key] = positive(n);
  }
  return out;
}

export function saveCountItem(countId, def, patch) {
  return inOrder(async () => {
    assertCanWrite();
    const clean = cleanItemPatch(patch);
    const head = await getStockCount(countId);
    if (!head) throw new ValidationError('הספירה לא נמצאה');
    if (head.status !== 'open') throw new ValidationError('הספירה נסגרה. כדי לשנות, לפתוח אותה מחדש');
    const key = itemPrefix(countId) + def.ref;
    const old = await getSetting(key);
    const keep = def.kind === 'custom' ? {} : {
      kind: def.kind, section: def.section, name: def.name, unit: def.unit, packLabel: def.packLabel,
    };
    const next = { ...old, ref: def.ref, ...keep, ...clean, ...stamp() };
    await setSetting(key, next);
    return next;
  });
}

/** פריט שלא קיים באפליקציה. נשמר בספירה בלבד, לא מוסיף חומר או מוצר. */
export function saveCustomItem(countId, { ref = null, name, section, unit, qty, price }) {
  return inOrder(async () => {
    assertCanWrite();
    const title = text(name, 80);
    if (!title) throw new ValidationError('חסר שם לפריט');
    if (!SECTION_IDS.includes(section)) throw new ValidationError('חסרה קטגוריה');
    if ((await getStockCount(countId))?.status !== 'open') throw new ValidationError('הספירה סגורה');
    const id = ref || `custom:${newId()}`;
    const key = itemPrefix(countId) + id;
    const next = {
      ...(ref ? await getSetting(key) : {}), ref: id, kind: 'custom', section, name: title, unit: text(unit, 20) || 'יח׳',
      ...cleanItemPatch({ open: qty, price }), ...stamp(),
    };
    await setSetting(key, next);
    return next;
  });
}

export function removeCustomItem(countId, ref) {
  return inOrder(async () => {
    assertCanWrite();
    const key = itemPrefix(countId) + ref;
    const old = await getSetting(key);
    if (old?.kind === 'custom') await setSetting(key, { ...old, removed: true, ...stamp() });
  });
}

/** שורות הספירה: סגורה ← כמו ברגע הסגירה. פתוחה ← לפי מה שבאפליקציה עכשיו. */
export async function loadCountRows(head, { details = false } = {}) {
  await flushCountSaves();
  if (head.status === 'closed') {
    const frozen = await getSetting(frozenKey(head.id));
    if (Array.isArray(frozen?.rows)) return frozen.rows;
  }
  return buildCountRows(await loadCountCatalog({ details }), await getCountItems(head.id));
}

export async function closeStockCount(id) {
  assertCanWrite();
  const head = await getStockCount(id);
  if (!head) throw new ValidationError('הספירה לא נמצאה');
  if (head.status === 'closed') return head;
  const rows = (await loadCountRows(head, { details: true })).filter((r) => r.counted);
  if (!rows.length) throw new ValidationError('עוד לא נרשמה אף כמות');
  await setSetting(frozenKey(id), { rows, at: localDateTimeISO() });
  return patchHead(id, { status: 'closed', closedAt: localDateTimeISO(), closedBy: stamp().by });
}

export const isCountSettingKey = (key, id) => String(key || '').startsWith(headKey(id));
