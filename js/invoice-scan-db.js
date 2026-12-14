import { db } from './db.js?v=649';
import {
  addRawMaterial, updateRawMaterial, setRawMaterialPrice, addSupplier,
  findMaterialSkuLineForInvoice, sanitizeSkuVariants, setSkuVariantPrice, recordInvoicePurchaseOnMaterial,
  ensureRoleSupplierCategories, getSupplierCategories,
  isPackagingSupplierCategory, isCleaningSupplierCategory,
} from './kitchen-db.js?v=649';
import {
  planMaterialUpgrade, invoiceComparablePrices, planInvoicePriceUpdate, isNewSkuForMaterial,
  normalizeMaterialKind, resolveInvoiceCategoryId, guessMaterialKindFromLine,
} from './invoice-match.js?v=649';
import { todayISO } from './utils.js?v=649';

export async function createSupplierFromInvoice(proposal = {}) {
  return addSupplier({
    categoryId: proposal.categoryId,
    name: proposal.name,
    phone: proposal.phone,
    whatsapp: proposal.whatsapp || proposal.phone,
    notes: proposal.notes,
    vatId: proposal.vatId,
    address: proposal.address,
    email: proposal.email,
  });
}

export async function resolveInvoiceMaterialCategoryId(line = {}, categories = []) {
  const kind = normalizeMaterialKind(line.materialKind || guessMaterialKindFromLine(line));
  let cats = categories || [];
  let catId = line.supplierCategoryId || resolveInvoiceCategoryId(cats, kind);
  if (!catId) {
    await ensureRoleSupplierCategories();
    cats = await getSupplierCategories();
    catId = resolveInvoiceCategoryId(cats, kind);
  }
  return { categoryId: catId, kind, categories: cats };
}

export async function listInvoiceScans({ supplierId = null } = {}) {
  const rows = await db.invoiceScans?.toArray?.() ?? [];
  const filtered = supplierId
    ? rows.filter((row) => String(row.supplierId || '') === String(supplierId))
    : rows;
  return filtered.sort((a, b) => String(b.scannedAt || '').localeCompare(String(a.scannedAt || '')));
}

export async function getInvoiceScan(id) {
  const scan = await db.invoiceScans.get(Number(id));
  if (!scan) return null;
  const lines = await db.invoiceScanLines.where('scanId').equals(Number(id)).toArray();
  lines.sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.id - b.id);
  return { ...scan, lines };
}

export async function saveInvoiceScan({
  supplierId = null,
  supplierName = '',
  invoiceNumber = '',
  invoiceDate = '',
  notes = '',
  thumbnail = '',
  fileName = '',
  lines = [],
} = {}) {
  const scannedAt = new Date().toISOString();
  const scanId = await db.invoiceScans.add({
    supplierId: supplierId ? Number(supplierId) : null,
    supplierName: String(supplierName || '').trim(),
    invoiceNumber: String(invoiceNumber || '').trim(),
    invoiceDate: String(invoiceDate || '').trim(),
    notes: String(notes || '').trim(),
    thumbnail: String(thumbnail || '').slice(0, 120000),
    fileName: String(fileName || '').trim(),
    scannedAt,
    lineCount: (lines || []).length,
  });
  let sortOrder = 0;
  for (const line of lines || []) {
    sortOrder += 1;
    await db.invoiceScanLines.add({
      scanId,
      sortOrder,
      materialId: line.materialId ? Number(line.materialId) : null,
      name: line.name || '',
      sku: line.sku || '',
      quantity: Number(line.quantity) || 0,
      unit: line.unit || '',
      packageWeightKg: line.packageWeightKg || null,
      unitPrice: Number(line.unitPrice) || 0,
      lineTotal: Number(line.lineTotal) || 0,
      priceBasis: line.priceBasis || '',
      materialKind: line.materialKind || '',
      action: line.action || 'skip',
      status: line.action === 'skip' || line.action === 'review' ? 'skipped' : 'applied',
      priceStatus: line.price?.status || '',
      notes: line.notes || '',
    });
  }
  return scanId;
}

export async function applyInvoiceLine(line, {
  supplierId = null,
  supplierCategoryId = null,
  updatePrice = false,
  categories = [],
  invoiceDate = null,
  invoiceNumber = null,
} = {}) {
  const action = line?.action;
  if (!action || action === 'skip' || action === 'review') return { skipped: true };

  const resolved = await resolveInvoiceMaterialCategoryId(
    { ...line, supplierCategoryId: line.supplierCategoryId || supplierCategoryId },
    categories,
  );
  const catId = resolved.categoryId || supplierCategoryId || null;
  const cat = (resolved.categories || categories || []).find((c) => String(c.id) === String(catId));
  const simplePrice = isPackagingSupplierCategory(cat) || isCleaningSupplierCategory(cat);

  let materialId = line.materialId ? Number(line.materialId) : null;
  if (action === 'create') {
    const initial = invoiceComparablePrices(line, {});
    const storedPrice = simplePrice
      ? (Number(line.unitPrice) || Number(initial.invoicePackage) || 0)
      : (Number(initial.invoicePackage) || 0);
    materialId = await addRawMaterial({
      name: line.name,
      sku: line.sku || '',
      unit: line.unit || (simplePrice ? 'יח\'' : 'ק"ג'),
      unitPrice: storedPrice,
      supplierId,
      supplierCategoryId: catId,
      packageWeightGrams: simplePrice
        ? null
        : (Number(line.packageWeightKg) > 0 ? Math.round(Number(line.packageWeightKg) * 1000) : null),
      synonyms: line.synonymHint ? [line.synonymHint] : [],
    });
  }

  if (!materialId) return { skipped: true };

  const material = await db.rawMaterials.get(materialId);
  if (!material) return { skipped: true };

  if (supplierId && !material.supplierId && (action === 'link' || action === 'assign' || action === 'create')) {
    try {
      await updateRawMaterial(materialId, { supplierId });
    } catch { /* ignore */ }
  }

  if (catId && action === 'create') {
    try {
      await updateRawMaterial(materialId, { supplierCategoryId: catId });
    } catch { /* ignore */ }
  }

  const planned = planMaterialUpgrade(material, line);
  const extra = line.upgrade && typeof line.upgrade === 'object' ? line.upgrade : {};
  const patch = { ...planned, ...extra };
  if (simplePrice) {
    delete patch.packageWeightGrams;
  }
  patch.invoiceScannedAt = new Date().toISOString();
  if (Object.keys(patch).length) await updateRawMaterial(materialId, patch);

  let variantPriceUpdated = null;
  let skuVariantAdded = null;
  const skuHit = findMaterialSkuLineForInvoice(material, { sku: line.sku });
  if (action === 'link' && line.addAsSkuVariant !== false && isNewSkuForMaterial(line, material)) {
    // מק״ט חדש לחומר קיים → שורת מק״ט נוספת (המחיר שבמתכונים לא משתנה)
    const plan = planInvoicePriceUpdate(line, {});
    const packKg = Number(line.packageWeightKg) > 0 ? Number(line.packageWeightKg) : null;
    const fresh = (await db.rawMaterials.get(materialId)) || material;
    const variants = sanitizeSkuVariants(fresh.skuVariants);
    variants.push({
      sku: String(line.sku || '').trim(),
      packageWeightGrams: plan.packageWeightGrams || (packKg ? Math.round(packKg * 1000) : null),
      unitPrice: Number(plan.unitPrice) || Number(line.unitPrice) || 0,
      invoiceName: line.name,
    });
    await updateRawMaterial(materialId, { skuVariants: variants });
    skuVariantAdded = { sku: String(line.sku || '').trim() };
  } else if (updatePrice && !skuHit.primary) {
    // מק״ט נוסף (לא זה שבמתכונים) — מעדכנים את המחיר שלו בלבד
    const variant = sanitizeSkuVariants(material.skuVariants)[skuHit.index];
    const plan = planInvoicePriceUpdate(line, variant || {});
    if (variant && Number(plan.unitPrice) > 0 && Math.abs(Number(plan.unitPrice) - (Number(variant.unitPrice) || 0)) > 0.05) {
      await setSkuVariantPrice(materialId, skuHit.index, plan.unitPrice);
      variantPriceUpdated = { index: skuHit.index, sku: variant.sku, unitPrice: plan.unitPrice };
    }
  } else if (updatePrice || (action === 'link' && !(Number(material.unitPrice) > 0) && !material.isFree)) {
    // חומר בלי מחיר (למשל שנוצר מייבוא מתכון) — המחיר מהחשבונית נכנס אוטומטית
    const fresh = (await db.rawMaterials.get(materialId)) || material;
    const stored = Number(fresh.unitPrice) || 0;
    if (simplePrice) {
      const priced = invoiceComparablePrices(line, fresh);
      const next = Number(line.unitPrice) || Number(priced.invoicePackage) || 0;
      if (next > 0 && Math.abs(next - stored) > 0.05) await setRawMaterialPrice(materialId, next, todayISO());
    } else {
      // מחיר לק״ג נשמר נכון גם כשגודל האריזה בחשבונית שונה מהשמור
      const plan = planInvoicePriceUpdate(line, fresh);
      if (plan.packageWeightGrams) await updateRawMaterial(materialId, { packageWeightGrams: plan.packageWeightGrams });
      const next = Number(plan.unitPrice) || 0;
      if (next > 0 && Math.abs(next - stored) > 0.05) await setRawMaterialPrice(materialId, next, todayISO());
    }
  }

  try {
    await recordInvoicePurchaseOnMaterial(materialId, {
      sku: line.sku, invoiceName: line.name, date: invoiceDate, invoiceNumber,
    });
  } catch { /* פרטי קנייה — לא מפילים שמירה */ }

  return { materialId, categoryId: catId, kind: resolved.kind, variantPriceUpdated, skuVariantAdded };
}

/**
 * תיקון סריקה ישנה: מעדכן את השורות השמורות (לפי id) ואת פרטי הספק — בלי ליצור סריקה חדשה.
 * לא מוחק שורות.
 */
export async function updateInvoiceScan(scanId, { supplierId = null, supplierName = '', lines = [] } = {}) {
  const id = Number(scanId);
  const scan = await db.invoiceScans.get(id);
  if (!scan) throw new Error('הסריקה לא נמצאה');
  await db.invoiceScans.update(id, {
    supplierId: supplierId ? Number(supplierId) : null,
    supplierName: String(supplierName || scan.supplierName || '').trim(),
    editedAt: new Date().toISOString(),
  });
  for (const line of lines || []) {
    if (!line.savedLineId) continue;
    await db.invoiceScanLines.update(Number(line.savedLineId), {
      materialId: line.materialId ? Number(line.materialId) : null,
      name: line.name || '',
      sku: line.sku || '',
      quantity: Number(line.quantity) || 0,
      unit: line.unit || '',
      packageWeightKg: line.packageWeightKg || null,
      unitPrice: Number(line.unitPrice) || 0,
      priceBasis: line.priceBasis || '',
      materialKind: line.materialKind || '',
      action: line.action || 'skip',
      status: line.action === 'skip' || line.action === 'review' ? 'skipped' : 'applied',
      priceStatus: line.price?.status || '',
    });
  }
}

/**
 * שיוך שגוי שתוקן: מוריד מהחומר הקודם את שם החשבונית שנוסף לו כמילה נרדפת בסריקה.
 * (מחיר שכבר נכנס לחומר הקודם לא משתנה — אותו מתקנים בפרופיל החומר.)
 */
export async function detachInvoiceNameFromMaterial(materialId, invoiceName) {
  const mid = Number(materialId);
  const name = String(invoiceName || '').trim();
  if (!mid || !name) return false;
  const mat = await db.rawMaterials.get(mid);
  if (!mat || !Array.isArray(mat.synonyms)) return false;
  const key = name.toLocaleLowerCase('he').replace(/\s+/g, ' ');
  const next = mat.synonyms.filter((s) => String(s || '').trim().toLocaleLowerCase('he').replace(/\s+/g, ' ') !== key);
  if (next.length === mat.synonyms.length) return false;
  await updateRawMaterial(mid, { synonyms: next });
  return true;
}
