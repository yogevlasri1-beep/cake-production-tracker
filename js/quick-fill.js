/**
 * טבלה מהירה: שדה אחד לכל הפריטים שחסר בהם.
 * שומרת דרך אותן פונקציות של המסכים הרגילים (updateProduct, setRawMaterialPrice…) — אותו מקום רישום.
 */
import { db, updateProduct } from './db.js?v=798';
import {
  PRODUCT_SHELF_LIFE_UNITS, PRODUCT_STORAGE_CONDITIONS, formatProductShelfLife, packageWeightKgFromGrams, productStorageConditionLabel,
  rawMaterialPricingFromPerKg, setRawMaterialPrice, updateRawMaterial, updateSupplier,
} from './kitchen-db.js?v=798';
import { updateProcessFlow } from './process-materials.js?v=798';
import { formatDecimal, todayISO } from './utils.js?v=798';

const positive = (v) => Number(v) > 0;
const whole = (label) => (v) => (Number.isInteger(Number(v)) && positive(v) ? '' : `${label}: מספר שלם, 1 ומעלה`);
const money = (v) => (Number(v) >= 0.01 ? '' : 'מחיר גדול מאפס');

/**
 * inputs: שדות בשורה. key, label, type ('number' | 'tel' | 'select'), suffix(row), options, check(value) → שגיאה.
 * need: מספיק שאחד מהשדות מולא ('any') או שכולם ('all').
 * missing: עדיין חסר? נבדק שוב רגע לפני השמירה, כדי לא לדרוס מה שנרשם בינתיים ממכשיר אחר.
 */
export const QUICK_FILL = {
  'product-price': {
    table: 'products', hint: 'המחיר ללקוח',
    inputs: [{ key: 'price', label: 'מחיר', type: 'number', suffix: (p) => (p.priceUnit === 'unit' || !p.priceUnit ? '₪ ליח׳' : '₪ לק״ג'), check: money }],
    missing: (p) => !positive(p.unitPrice),
    save: (p, v) => updateProduct(p.id, { unitPrice: Number(v.price) }),
  },
  'product-weight': {
    table: 'products', hint: 'בק״ג. 900 גרם = 0.9',
    inputs: [{ key: 'kg', label: 'משקל', type: 'number', suffix: () => 'ק״ג', check: (v) => (!positive(v) ? 'משקל גדול מאפס' : Number(v) > 50 ? 'המשקל בק״ג. 900 גרם = 0.9' : '') }],
    missing: (p) => !positive(p.unitWeightKg),
    save: (p, v) => updateProduct(p.id, { unitWeightKg: Number(v.kg) }),
  },
  'product-carton': {
    table: 'products', hint: 'כמה יחידות נכנסות בקרטון', same: true,
    inputs: [{ key: 'units', label: 'יחידות', type: 'number', suffix: () => 'יח׳', check: whole('יחידות') }],
    missing: (p) => !positive(p.unitsPerCarton),
    save: (p, v) => updateProduct(p.id, { unitsPerCarton: Number(v.units) }),
  },
  'product-trolley': {
    table: 'products', hint: 'כמה יחידות בעגלה אחת. מספיק למלא אחד מהשניים', same: true, need: 'any',
    inputs: [
      { key: 'bake', label: 'אפייה', type: 'number', suffix: () => 'אפייה', check: whole('עגלת אפייה') },
      { key: 'frozen', label: 'קפוא', type: 'number', suffix: () => 'קפוא', check: whole('עגלת קפוא') },
    ],
    missing: (p) => !positive(p.trolleyBakeUnits) && !positive(p.trolleyFrozenUnits),
    save: (p, v) => updateProduct(p.id, {
      ...(v.bake ? { trolleyBakeUnits: Number(v.bake) } : {}), ...(v.frozen ? { trolleyFrozenUnits: Number(v.frozen) } : {}),
    }),
  },
  'product-shelf': {
    table: 'products', hint: 'כמה זמן המוצר מחזיק', same: true,
    inputs: [
      { key: 'value', label: 'כמה', type: 'number', check: whole('חיי מדף') },
      { key: 'unit', label: 'זמן', type: 'select', options: PRODUCT_SHELF_LIFE_UNITS },
    ],
    missing: (p) => !formatProductShelfLife(p.shelfLifeValue, p.shelfLifeUnit) && !String(p.shelfLife || '').trim(),
    save: (p, v) => updateProduct(p.id, {
      shelfLife: formatProductShelfLife(v.value, v.unit), shelfLifeValue: Number(v.value), shelfLifeUnit: v.unit,
    }),
  },
  'product-storage': {
    table: 'products', hint: 'איך מאחסנים את המוצר', same: true,
    inputs: [{ key: 'id', label: 'תנאי אחסון', type: 'select', options: PRODUCT_STORAGE_CONDITIONS }],
    missing: (p) => !p.storageConditionId && !String(p.storageConditions || '').trim(),
    save: (p, v) => updateProduct(p.id, { storageConditionId: v.id, storageConditions: productStorageConditionLabel(v.id) }),
  },
  'material-price': {
    table: 'rawMaterials', hint: 'מחיר לק״ג, לא מחיר של שק או ארגז. נשמר בהיסטוריית המחירים עם התאריך של היום', price: true,
    inputs: [{ key: 'perKg', label: 'מחיר', type: 'number', suffix: (m) => (String(m.unit || '').trim() === 'ליטר' ? '₪ לליטר' : '₪ לק״ג'), check: money }],
    sub: (m) => (packageWeightKgFromGrams(m.packageWeightGrams) ? `אריזה ${formatDecimal(packageWeightKgFromGrams(m.packageWeightGrams))} ק״ג` : ''),
    missing: (m) => m.isFree !== true && !positive(m.unitPrice),
    save: (m, v) => setRawMaterialPrice(m.id, rawMaterialPricingFromPerKg({
      pricePerKg: v.perKg, packageWeightKg: packageWeightKgFromGrams(m.packageWeightGrams),
    }).unitPrice, todayISO()),
  },
  'material-supplier': {
    table: 'rawMaterials', hint: 'ממי קונים את החומר',
    inputs: [{ key: 'id', label: 'ספק', type: 'select', options: 'suppliers' }],
    missing: (m) => !m.supplierId,
    save: (m, v) => updateRawMaterial(m.id, { supplierId: Number(v.id) }),
  },
  'supplier-phone': {
    table: 'suppliers', hint: 'להזמנות בוואטסאפ',
    inputs: [{ key: 'phone', label: 'טלפון', type: 'tel', check: (v) => (String(v).replace(/\D/g, '').length >= 9 ? '' : 'מספר טלפון קצר מדי') }],
    missing: (s) => !String(s.whatsapp || '').trim() && !String(s.phone || '').trim(),
    save: (s, v) => updateSupplier(s.id, { whatsapp: v.phone, phone: v.phone }),
  },
  'flow-shelf': {
    table: 'flows', hint: 'כמה ימים החומר טוב אחרי שהוכן. «קפוא» רק אם מקפיאים',
    inputs: [
      { key: 'days', label: 'ימים בקירור', type: 'number', suffix: () => 'ימים', check: whole('ימים') },
      { key: 'frozen', label: 'ימים בהקפאה', type: 'number', suffix: () => 'קפוא', check: whole('ימים בהקפאה'), optional: true },
    ],
    missing: (f) => !positive(f.shelfLifeDays),
    save: (f, v) => updateProcessFlow(f.id, { shelfLifeDays: Number(v.days), ...(v.frozen ? { frozenShelfLifeDays: Number(v.frozen) } : {}) }),
  },
};

const clean = (values) => Object.fromEntries(Object.entries(values || {}).map(([k, v]) => [k, String(v ?? '').trim()]));

/** מצב השורה: ריקה / מוכנה לשמירה / שגיאה */
export function checkFillRow(taskId, values) {
  const def = QUICK_FILL[taskId];
  const v = clean(values);
  const typed = def.inputs.filter((i) => v[i.key]);
  if (!typed.some((i) => i.type !== 'select' || def.inputs.length === 1)) return { state: 'empty' };
  for (const i of typed) {
    const error = i.check?.(v[i.key]);
    if (error) return { state: 'error', error };
  }
  const lacking = def.need === 'any' ? null : def.inputs.find((i) => !v[i.key] && !i.optional);
  return lacking ? { state: 'error', error: `חסר: ${lacking.label}` } : { state: 'ready' };
}

/** השורות של הטבלה, עם אפשרויות לבחירה */
export async function loadQuickFill(taskId, ids) {
  const def = QUICK_FILL[taskId];
  const rows = (await Promise.all(ids.map((id) => db[def.table].get(Number(id))))).filter((r) => r && def.missing(r));
  const suppliers = def.inputs.some((i) => i.options === 'suppliers')
    ? (await db.suppliers.toArray()).sort((a, b) => String(a.name).localeCompare(String(b.name), 'he')).map((s) => ({ id: s.id, label: s.name })) : [];
  return {
    ...def,
    inputs: def.inputs.map((i) => ({ ...i, options: i.options === 'suppliers' ? suppliers : i.options })),
    rows,
  };
}

/** שומר שורה אחת. 'saved' או 'filled' (מולא בינתיים במקום אחר, לא דורסים) */
export async function saveFillRow(taskId, id, values) {
  const def = QUICK_FILL[taskId];
  const check = checkFillRow(taskId, values);
  if (check.state !== 'ready') throw new Error(check.error || 'השורה ריקה');
  const row = await db[def.table].get(Number(id));
  if (!row) throw new Error('הפריט לא נמצא');
  if (!def.missing(row)) return 'filled';
  await def.save(row, clean(values));
  return 'saved';
}
