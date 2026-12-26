/**
 * העתקה ממוצר דומה: ממלאת במוצר אחר רק את מה שחסר בו. מה שכבר מלא לא משתנה.
 * מחיר ומשקל לא מועתקים — הם כמעט תמיד שונים בין מוצרים.
 */
import { sortByCatalog } from './catalog-order.js?v=809';
import { db, updateProduct } from './db.js?v=809';
import { formatProductShelfLife, productStorageConditionLabel } from './kitchen-db.js?v=809';
import { sanitizePackagingItems, setProductsPackagingItems } from './product-packaging.js?v=809';

const positive = (v) => Number(v) > 0;
const text = (v) => String(v || '').trim();
const number = (key) => ({
  has: (p) => positive(p[key]), show: (p) => `${Number(p[key])}`, patch: (p) => ({ [key]: Number(p[key]) }),
});

export const COPY_FIELDS = [
  { id: 'carton', label: 'יחידות בקרטון', ...number('unitsPerCarton') },
  { id: 'bake', label: 'עגלת אפייה', ...number('trolleyBakeUnits') },
  { id: 'frozen', label: 'עגלת קפוא', ...number('trolleyFrozenUnits') },
  {
    id: 'shelf', label: 'חיי מדף',
    has: (p) => !!formatProductShelfLife(p.shelfLifeValue, p.shelfLifeUnit) || !!text(p.shelfLife),
    show: (p) => formatProductShelfLife(p.shelfLifeValue, p.shelfLifeUnit) || text(p.shelfLife),
    patch: (p) => ({ shelfLife: p.shelfLife, shelfLifeValue: p.shelfLifeValue, shelfLifeUnit: p.shelfLifeUnit }),
  },
  {
    id: 'storage', label: 'אחסון',
    has: (p) => !!p.storageConditionId || !!text(p.storageConditions),
    show: (p) => productStorageConditionLabel(p.storageConditionId) || text(p.storageConditions),
    patch: (p) => ({ storageConditionId: p.storageConditionId, storageConditions: p.storageConditions }),
  },
  {
    // אריזה חסרה = אין רשימה, אין פריט ואין עלות שנרשמה ביד. אפשר להעתיק רק רשימה
    id: 'packaging', label: 'אריזה',
    has: (p) => sanitizePackagingItems(p.packagingItems).length > 0,
    missing: (p) => !sanitizePackagingItems(p.packagingItems).length && !p.packagingMaterialId && !positive(p.packagingCost),
    show: (p) => sanitizePackagingItems(p.packagingItems).map((i) => i.name).filter(Boolean).join(', ') || 'רשימה',
  },
];
const isMissing = (f, p) => (f.missing ? f.missing(p) : !f.has(p));

/** מה יתמלא ב-target מתוך source, לפי השדות שנבחרו */
export function copyPlan(source, target, fieldIds = COPY_FIELDS.map((f) => f.id)) {
  if (!source || !target || Number(source.id) === Number(target.id)) return [];
  return COPY_FIELDS.filter((f) => fieldIds.includes(f.id) && f.has(source) && isMissing(f, target));
}

export async function loadCopyProducts() {
  const [products, categories] = await Promise.all([db.products.toArray(), db.categories.toArray()]);
  const cat = new Map(categories.map((c) => [Number(c.id), c.name]));
  return sortByCatalog(products.filter((p) => p.active !== false)
    .map((p) => ({ ...p, categoryName: cat.get(Number(p.categoryId)) || '' })));
}

/** שומר. בודק שוב מה חסר רגע לפני, כדי לא לדרוס מה שמולא בינתיים במכשיר אחר. מחזיר כמה מוצרים התמלאו */
export async function copyToProducts(sourceId, targetIds, fieldIds) {
  const source = await db.products.get(Number(sourceId));
  if (!source) throw new Error('המוצר שממנו מעתיקים לא נמצא');
  let filled = 0;
  for (const id of targetIds) {
    const target = await db.products.get(Number(id));
    const plan = copyPlan(source, target, fieldIds);
    if (!plan.length) continue;
    const patch = Object.assign({}, ...plan.filter((f) => f.patch).map((f) => f.patch(source)));
    if (Object.keys(patch).length) await updateProduct(target.id, patch);
    if (plan.some((f) => f.id === 'packaging')) await setProductsPackagingItems([target.id], source.packagingItems);
    filled += 1;
  }
  return filled;
}
