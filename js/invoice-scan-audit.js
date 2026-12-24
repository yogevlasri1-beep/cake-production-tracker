/**
 * בדיקה מול החשבוניות: משווה את החשבונית האחרונה של כל מק״ט (מהסריקות השמורות) למה ששמור בחומר —
 * כמות באריזה / יח׳ בקרטון ומחיר לאריזה. מציע תיקון, ויוגב מאשר (כפתור «תקן»).
 * הכלל: המק״ט קובע. מק״ט זהה → מתעדכן לפי החשבונית. מק״ט שלא קיים בחומר → הצעה להוסיף (בהחלטה).
 * התיקון עובר דרך saveMaterialSkuLine — מחיר ראשי נרשם בהיסטוריה ומסתנכרן כרגיל.
 */
import { db } from './db.js?v=793';
import {
  getMaterialSkuLines, sanitizeSkuVariants, materialSkuKey,
  isPackagingSupplierCategory, isCleaningSupplierCategory,
  saveMaterialSkuLine, removeMaterialSkuVariant,
} from './kitchen-db.js?v=793';
import {
  invoiceComparablePrices, extractPackageKgFromName, extractUnitsPerPackageFromName,
  sanitizeInvoiceUnitsPerPackage,
} from './invoice-match.js?v=793';

const round2 = (n) => Math.round(Number(n) * 100) / 100;
const round4 = (n) => Math.round(Number(n) * 10000) / 10000;

/** יח׳ בקרטון משורת חשבונית של אריזה: שדה, «400 יח׳», «(500X)», «(א.1000)» */
export function invoiceLineUnits(line = {}) {
  const direct = sanitizeInvoiceUnitsPerPackage(line.unitsPerPackage) || extractUnitsPerPackageFromName(line.name);
  if (direct) return direct;
  const name = String(line.name || '');
  const m = name.match(/\(\s*(\d{2,6})\s*[xX×]\s*\)/) || name.match(/א\.?\s*(\d{2,6})\s*\)/);
  return m ? sanitizeInvoiceUnitsPerPackage(m[1]) : null;
}

function scanDate(scan) {
  const d = String(scan?.invoiceDate || '').slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : String(scan?.scannedAt || '').slice(0, 10);
}

/** מה החשבונית אומרת על המק״ט: משקל/יחידות ומחיר לאריזה */
function expectedFromLine(line, { isPack }) {
  if (isPack) {
    const units = invoiceLineUnits(line);
    const price = Number(line.unitPrice) || 0;
    // מחיר ליחידה (₪0.38 לדף) ולא לקרטון: כשכתוב «ליחידה», או מחיר זעיר לקרטון של מאות יחידות
    const perUnit = units > 1 && price > 0 && (line.priceBasis === 'per_unit' || price < 2);
    return { units, unitPrice: perUnit ? round2(price * units) : price || null };
  }
  const packKg = Number(line.packageWeightKg) > 0 ? Number(line.packageWeightKg) : extractPackageKgFromName(line.name);
  const c = invoiceComparablePrices({ ...line, packageWeightKg: packKg || null }, {});
  return {
    grams: packKg ? Math.round(packKg * 1000) : null,
    unitPrice: c.invoicePackage ? round2(c.invoicePackage) : (Number(line.unitPrice) || null),
  };
}

export function describeSkuLine(line = {}, { isPack = false, isClean = false } = {}) {
  const price = Number(line.unitPrice) || 0;
  const priceText = price > 0 ? `₪${round2(price)}` : 'בלי מחיר';
  if (isClean) return priceText;
  if (isPack) {
    const u = Number(line.packUnitsCount) || 0;
    return u > 1 ? `${u} יח׳ · ${priceText}${price > 0 ? ` (₪${round4(price / u)} ליח׳)` : ''}` : `בלי יח׳ בקרטון · ${priceText}`;
  }
  const g = Number(line.packageWeightGrams) || 0;
  return g > 0 ? `${g / 1000} ק״ג · ${priceText}${price > 0 ? ` (₪${round2(price / (g / 1000))}/ק״ג)` : ''}` : `בלי משקל · ${priceText}`;
}

/**
 * @returns {Array<{ key: string, kind: 'fix'|'fill-sku'|'add-sku'|'dup-material', needsDecision: boolean,
 *   materialId: number, materialName: string, supplierName: string, sku: string, index: number|null,
 *   removeDupIndexes: number[], data: object|null, currentText: string, proposedText: string,
 *   invoiceDate: string, invoiceNumber: string, invoiceName: string }>}
 */
export function auditScansAgainstMaterials({ scans = [], lines = [], materials = [], categories = [], suppliers = [] } = {}) {
  const scanById = new Map(scans.map((s) => [Number(s.id), s]));
  const matById = new Map(materials.map((m) => [Number(m.id), m]));
  const catById = new Map(categories.map((c) => [String(c.id), c]));
  const supName = (id) => suppliers.find((s) => Number(s.id) === Number(id))?.name || '';

  // החשבונית האחרונה לכל חומר + מק״ט
  const latest = new Map();
  for (const line of lines) {
    if (line?.status !== 'applied' || !line.materialId) continue;
    const mat = matById.get(Number(line.materialId));
    if (!mat || mat.active === false) continue;
    const key = materialSkuKey(line.sku);
    if (!key) continue;
    const scan = scanById.get(Number(line.scanId));
    if (!scan) continue;
    const id = `${Number(mat.id)}|${key}`;
    const date = scanDate(scan);
    const prev = latest.get(id);
    if (!prev || date > prev.date || (date === prev.date && String(scan.scannedAt || '') > String(prev.scan.scannedAt || ''))) {
      latest.set(id, { line, scan, mat, key, date });
    }
  }

  const issues = [];
  for (const { line, scan, mat, key, date } of latest.values()) {
    const cat = catById.get(String(mat.supplierCategoryId));
    const isPack = isPackagingSupplierCategory(cat);
    const isClean = isCleaningSupplierCategory(cat);
    const variants = sanitizeSkuVariants(mat.skuVariants);
    const primary = getMaterialSkuLines(mat)[0];
    const mkey = materialSkuKey(mat.sku);
    let kind = 'fix';
    let index;
    let cur;
    if (mkey === key) { index = -1; cur = primary; }
    else {
      const v = variants.findIndex((x) => materialSkuKey(x.sku) === key);
      if (v >= 0) { index = v; cur = variants[v]; }
      else if (!mkey) { index = -1; cur = primary; kind = 'fill-sku'; }
      else { index = null; cur = null; kind = 'add-sku'; }
    }
    const exp = expectedFromLine(line, { isPack });
    const base = {
      sku: kind === 'fix' ? (cur.sku || line.sku) : String(line.sku || '').trim(),
      invoiceName: cur?.invoiceName || line.name,
    };
    let data = null;
    if (isClean) {
      if (kind !== 'fix') data = { ...base, unitPrice: cur?.unitPrice || Number(line.unitPrice) || 0 };
    } else if (isPack) {
      const curUnits = Number(cur?.packUnitsCount) || 1;
      if (kind !== 'fix' || (exp.units && exp.units !== curUnits)) {
        data = { ...base, packUnitsCount: exp.units || cur?.packUnitsCount || null, packageWeightGrams: null,
          unitPrice: exp.unitPrice || cur?.unitPrice || 0 };
      }
    } else if (kind !== 'fix' || (exp.grams && exp.grams !== Number(cur?.packageWeightGrams || 0))) {
      data = { ...base, packageWeightGrams: exp.grams || cur?.packageWeightGrams || null,
        unitPrice: exp.unitPrice || cur?.unitPrice || 0 };
    }
    // מק״ט נוסף עם אותו מספר כמו הראשי — שורה כפולה שנמחקת יחד עם התיקון
    const removeDupIndexes = index === -1
      ? variants.map((v, i) => (materialSkuKey(v.sku) === key ? i : -1)).filter((i) => i >= 0)
      : [];
    if (!data && !removeDupIndexes.length) continue;
    const proposed = data ? { ...(cur || {}), ...data } : cur;
    issues.push({
      key: `${mat.id}|${key}`,
      kind,
      needsDecision: kind === 'add-sku',
      materialId: Number(mat.id),
      materialName: mat.name,
      supplierName: supName(mat.supplierId),
      sku: base.sku,
      index,
      removeDupIndexes,
      data,
      currentText: cur ? describeSkuLine(cur, { isPack, isClean }) : 'המק״ט לא קיים בחומר',
      proposedText: `${describeSkuLine(proposed, { isPack, isClean })}${removeDupIndexes.length ? ' · מחיקת מק״ט כפול' : ''}`,
      invoiceDate: date,
      invoiceNumber: String(scan.invoiceNumber || ''),
      invoiceName: line.name,
    });
  }

  // שני חומרים עם אותו מק״ט אצל אותו ספק — כנראה כפילות (איחוד בלשונית עריכה)
  const bySupSku = new Map();
  for (const m of materials) {
    const k = materialSkuKey(m?.sku);
    if (!k || m.active === false || !m.supplierId) continue;
    const id = `${Number(m.supplierId)}|${k}`;
    if (!bySupSku.has(id)) bySupSku.set(id, []);
    bySupSku.get(id).push(m);
  }
  for (const list of bySupSku.values()) {
    if (list.length < 2) continue;
    issues.push({
      key: `dup|${list.map((m) => m.id).join(',')}`,
      kind: 'dup-material',
      needsDecision: true,
      materialId: Number(list[0].id),
      materialName: list.map((m) => m.name).join(' / '),
      supplierName: supName(list[0].supplierId),
      sku: list[0].sku,
      index: null,
      removeDupIndexes: [],
      data: null,
      currentText: `${list.length} חומרים עם אותו מק״ט אצל אותו ספק`,
      proposedText: 'כנראה כפילות — לאחד ב«עריכה» (איחוד)',
      invoiceDate: '', invoiceNumber: '', invoiceName: '',
    });
  }
  const order = { fix: 0, 'fill-sku': 1, 'add-sku': 2, 'dup-material': 3 };
  return issues.sort((a, b) => order[a.kind] - order[b.kind] || a.materialName.localeCompare(b.materialName, 'he'));
}

/** תיקון אחד: מחיקת מק״ט כפול (מהסוף להתחלה) ואז שמירת שורת המק״ט לפי החשבונית */
export async function applyScanAuditIssue(issue) {
  if (!issue || issue.kind === 'dup-material') return false;
  for (const i of [...(issue.removeDupIndexes || [])].sort((a, b) => b - a)) {
    await removeMaterialSkuVariant(issue.materialId, i);
  }
  if (issue.data) await saveMaterialSkuLine(issue.materialId, issue.index, issue.data);
  return true;
}

export async function loadScanAudit() {
  const [scans, lines, materials, categories, suppliers] = await Promise.all([
    db.invoiceScans.toArray(),
    db.invoiceScanLines.toArray(),
    db.rawMaterials.toArray(),
    db.supplierCategories.toArray(),
    db.suppliers.toArray(),
  ]);
  return auditScansAgainstMaterials({ scans, lines, materials, categories, suppliers });
}
