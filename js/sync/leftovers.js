/**
 * «שינויים שנשארו רק במכשיר» — עד גרסה 688 שמירות רבות לא נכנסו לתור הסנכרון (ה-middleware
 * לא חובר כשהמסד נפתח מוקדם). הן קיימות במכשיר ולא בענן. כאן — השוואה טהורה, בלי כתיבות.
 *
 * kind:
 *   'new'         — שורה מקומית שאין לה מזהה ענן בכלל
 *   'missing'     — יש מזהה ענן, אבל השורה לא קיימת בענן
 *   'changed'     — שונה במכשיר, והענן לא השתנה מאז הסנכרון האחרון → המכשיר צודק
 *   'cloud-newer' — שונה, אבל הענן עודכן אחרי הסנכרון האחרון → לא נוגעים (המשיכה תטפל)
 */
import { sameValue } from './merge-concurrent.js?v=807';

const IGNORED_FIELDS = new Set(['id', 'updatedAt', 'updated_at']);

function blank(v) {
  return v === undefined || v === null || v === '';
}

/**
 * צורה אחידה להשוואה: בלי ערכים ריקים, ובלי שדות עזר שהסנכרון מוסיף בתוך רשימות
 * (למשל rawMaterialIdSid ב-materials של תזרים) — אחרת שורה זהה נראית «שונה».
 */
function normalizeForCompare(v) {
  if (Array.isArray(v)) return v.map(normalizeForCompare);
  if (v && typeof v === 'object') {
    const out = {};
    for (const [k, val] of Object.entries(v)) {
      if (blank(val) || /Sid$/.test(k)) continue;
      out[k] = normalizeForCompare(val);
    }
    return out;
  }
  return v;
}

/** שדות ששונים בין השורה המקומית לבין שורת הענן (אחרי תרגום מזהים למקומיים). */
export function diffLocalToCloud(local = {}, remoteLocal = {}, unresolved = []) {
  const skip = new Set([...IGNORED_FIELDS, ...(unresolved || [])]);
  const keys = new Set([...Object.keys(local || {}), ...Object.keys(remoteLocal || {})]);
  const out = [];
  for (const key of keys) {
    if (skip.has(key) || /Sid$/.test(key)) continue; // Sid = שדה עזר של הסנכרון
    const a = local?.[key];
    const b = remoteLocal?.[key];
    // שדה שקיים רק בענן (תוויות שהסנכרון מוסיף, כמו productName) — לא סטייה
    if (a === undefined) continue;
    if (blank(a) && blank(b)) continue;
    if (!sameValue(normalizeForCompare(a), normalizeForCompare(b))) out.push(key);
  }
  return out;
}

export function classifyLeftover({ meta = null, cloud = null, diffFields = [] } = {}) {
  if (meta?.deletedAt) return null;
  if (!meta?.syncId) return 'new';
  if (!cloud) return 'missing';
  if (cloud.deleted_at) return null; // נמחק בענן — לא מחזירים
  if (!diffFields.length) return null;
  const cloudAt = Date.parse(cloud.updated_at || '');
  const lastSyncAt = Date.parse(meta.updatedAt || '');
  if (Number.isFinite(cloudAt) && Number.isFinite(lastSyncAt) && cloudAt > lastSyncAt + 1000) return 'cloud-newer';
  return 'changed';
}

export const LEFTOVER_KIND_TEXT = {
  new: 'חדש — לא הגיע לענן',
  missing: 'חסר בענן',
  changed: 'שונה במכשיר',
};

const COLLECTION_LABELS = {
  products: 'מוצרים',
  categories: 'קטגוריות',
  categoryGroups: 'קבוצות קטגוריות',
  suppliers: 'ספקים',
  supplierCategories: 'קבוצות ספקים',
  rawMaterials: 'חומרי גלם',
  rawMaterialPriceHistory: 'היסטוריית מחירים',
  recipes: 'מתכונים',
  recipeIngredients: 'מרכיבי מתכון',
  recipeCategories: 'קטגוריות מתכונים',
  recipeVersions: 'גרסאות מתכון',
  flows: 'תזרימים',
  flowSteps: 'שלבי תזרים',
  flowCleaningTasks: 'משימות ניקיון בתזרים',
  productionRuns: 'אצוות',
  productionEntries: 'רישומי ייצור',
  runStepStates: 'שלבי אצווה',
  runCleaningChecks: 'סימוני ניקיון',
  runPreparationChecks: 'סימוני הכנה',
  processLogs: 'יומן תהליך',
  inventoryMovements: 'תנועות מלאי',
  inventoryBalances: 'יתרות מלאי',
  activeLots: 'אצוות חומר פעילות',
  haccpMonitoringLogs: 'יומן ניטור HACCP',
  portionPresetIngredientSettings: 'הגדרות מנות',
  recipeProductLinks: 'קישור מתכון ← מוצר',
  recipeProductCategoryLinks: 'קישור מתכון ← קטגוריה',
  recipeProductGroupLinks: 'קישור מתכון ← קבוצה',
};

export function leftoverCollectionLabel(collection) {
  return COLLECTION_LABELS[collection] || collection;
}

export function leftoverRowLabel(row = {}) {
  const name = row.name || row.productName || row.title || row.label || '';
  const batch = row.batchNumber ? `אצווה ${row.batchNumber}` : '';
  const date = row.date ? String(row.date).slice(0, 10) : '';
  return [name, batch, date].filter(Boolean).join(' · ') || `#${row.id ?? ''}`;
}
