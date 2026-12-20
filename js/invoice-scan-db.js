import { db } from './db.js?v=716';
import {
  addRawMaterial, updateRawMaterial, setRawMaterialPrice, addSupplier,
  findMaterialSkuLineForInvoice, sanitizeSkuVariants, setSkuVariantPrice, recordInvoicePurchaseOnMaterial,
  ensureRoleSupplierCategories, getSupplierCategories,
  isPackagingSupplierCategory, isCleaningSupplierCategory,
  getMaterialCluster, sameNumericId, addRawMaterialPriceEntry,
} from './kitchen-db.js?v=716';
import {
  planMaterialUpgrade, invoiceComparablePrices, planInvoicePriceUpdate, planInvoicePackUpdate, planInvoiceUnitsUpdate, isNewSkuForMaterial,
  normalizeMaterialKind, resolveInvoiceCategoryId, guessMaterialKindFromLine,
  compareInvoicePrice, defaultInvoicePriceUpdate, sanitizeInvoiceUnitsPerPackage,
} from './invoice-match.js?v=716';
import { todayISO } from './utils.js?v=716';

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
      unitsPerPackage: sanitizeInvoiceUnitsPerPackage(line.unitsPerPackage),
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

/**
 * חומר שרשום אצל ספק אחר: מחזיר את השורה של הספק הזה לאותו חומר (אותו שם → אותו פרופיל),
 * ויוצר אותה אם אין — עם המחיר מהחשבונית. המחיר של הספק השני לא נוגע.
 * @returns {Promise<{ id: number, created: boolean }>}
 */
export async function ensureSupplierOfferForInvoice(material, line, supplierId, { invoiceDate = null } = {}) {
  const cluster = await getMaterialCluster(material.id);
  const existing = cluster.find((m) => sameNumericId(m.supplierId, supplierId))
    || (await db.rawMaterials.toArray()).find((m) => sameNumericId(m.supplierId, supplierId)
      && String(m.name || '').trim() === String(material.name || '').trim());
  if (existing) return { id: existing.id, created: false };
  const packKg = Number(line.packageWeightKg) > 0 ? Number(line.packageWeightKg) : null;
  const packageWeightGrams = Number(material.packageWeightGrams) > 0
    ? Number(material.packageWeightGrams)
    : (packKg ? Math.round(packKg * 1000) : null);
  const plan = planInvoicePriceUpdate(line, { packageWeightGrams });
  const id = await addRawMaterial({
    name: material.name,
    supplierCategoryId: material.supplierCategoryId,
    supplierId,
    unit: material.unit || line.unit || '',
    unitPrice: Number(plan.unitPrice) || 0,
    packageWeightGrams: plan.packageWeightGrams || packageWeightGrams,
    kgPerLiter: material.kgPerLiter ?? null,
    sku: line.sku || '',
  });
  if (invoiceDate && /^\d{4}-\d{2}-\d{2}$/.test(String(invoiceDate))) {
    const rows = await db.rawMaterialPriceHistory.where('rawMaterialId').equals(id).toArray();
    for (const r of rows) await db.rawMaterialPriceHistory.update(r.id, { effectiveDate: String(invoiceDate) });
  }
  return { id, created: true };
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
  const isPackaging = isPackagingSupplierCategory(cat);
  const simplePrice = isPackaging || isCleaningSupplierCategory(cat);
  const lineUnits = isPackaging ? sanitizeInvoiceUnitsPerPackage(line.unitsPerPackage) : null;

  let materialId = line.materialId ? Number(line.materialId) : null;
  if (action === 'create') {
    const initial = invoiceComparablePrices(line, isPackaging ? { packagingKind: 'carton' } : {});
    const storedPrice = simplePrice
      ? (Number(initial.invoicePackage) || Number(line.unitPrice) || 0)
      // מחיר לק״ג בלי גודל אריזה — נשמר כמחיר לק״ג (בלי משקל אריזה = מחיר לק״ג), לא ₪0
      : (Number(initial.invoicePackage) || Number(initial.invoicePerKg) || 0);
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
      ...(lineUnits ? { packUnitsCount: lineUnits } : {}),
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

  // חשבונית מספק אחר על חומר של ספק אחר → השורה של הספק הזה לאותו חומר
  if (action === 'link' && supplierId && material.supplierId && !sameNumericId(material.supplierId, supplierId)) {
    const offer = await ensureSupplierOfferForInvoice(material, line, supplierId, { invoiceDate });
    const offerMat = await db.rawMaterials.get(offer.id);
    const price = offerMat ? compareInvoicePrice(line, offerMat) : { status: 'unknown' };
    const wantUpdate = !offer.created && line.updatePrice !== false && defaultInvoicePriceUpdate(price).updatePrice;
    const res = await applyInvoiceLine({ ...line, materialId: offer.id, price, addAsSkuVariant: false }, {
      supplierId, supplierCategoryId, categories, invoiceDate, invoiceNumber,
      updatePrice: wantUpdate,
    });
    return { ...res, movedToSupplierOffer: { fromMaterialId: material.id, created: offer.created } };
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
  // משקל אריזה של חומר שכבר יש לו מחיר לא משתנה לבד בלי המחיר — אחרת המחיר לק״ג משתבש
  // (₪155 לקרטון 10 ק״ג שהפך ל«אריזה 2 ק״ג» = ₪77.5 לק״ג). אריזה שונה מעודכנת למטה יחד עם המחיר.
  if ('packageWeightGrams' in patch && Number(material.packageWeightGrams) > 0 && Number(material.unitPrice) > 0
    && Number(patch.packageWeightGrams) !== Number(material.packageWeightGrams)) {
    delete patch.packageWeightGrams;
  }
  patch.invoiceScannedAt = new Date().toISOString();
  if (Object.keys(patch).length) await updateRawMaterial(materialId, patch);

  let variantPriceUpdated = null;
  let skuVariantAdded = null;
  const skuHit = findMaterialSkuLineForInvoice(material, { sku: line.sku });
  const addingSku = action === 'link' && line.addAsSkuVariant !== false && isNewSkuForMaterial(line, material);

  // מק״ט זהה → האריזה בחשבונית קובעת: משקל האריזה + מחיר לאריזה שמתאים לו (המחיר לק״ג נשאר נכון)
  let packUpdated = null;
  if (!simplePrice && !addingSku) {
    const usePrice = updatePrice || line.price?.status !== 'mismatch';
    const fresh = (await db.rawMaterials.get(materialId)) || material;
    if (skuHit.primary) {
      const pack = planInvoicePackUpdate(line, fresh, { usePrice });
      if (pack) {
        await updateRawMaterial(materialId, { packageWeightGrams: pack.packageWeightGrams });
        if (pack.unitPrice > 0 && Math.abs(pack.unitPrice - (Number(fresh.unitPrice) || 0)) > 0.005) {
          await setRawMaterialPrice(materialId, pack.unitPrice, todayISO());
        }
        packUpdated = { primary: true, ...pack };
      }
    } else {
      const variant = sanitizeSkuVariants(fresh.skuVariants)[skuHit.index];
      const pack = variant ? planInvoicePackUpdate(line, variant, { usePrice }) : null;
      if (pack) {
        await setSkuVariantPrice(materialId, skuHit.index, pack.unitPrice ?? variant.unitPrice, {
          packageWeightGrams: pack.packageWeightGrams, replaceWeight: true,
        });
        packUpdated = { primary: false, index: skuHit.index, sku: variant.sku, ...pack };
      }
    }
  } else if (isPackaging && !addingSku && !skuHit.primary) {
    // אריזות, מק״ט נוסף זהה → יח׳ בקרטון + מחיר של המק״ט הזה בלבד
    const usePrice = updatePrice || line.price?.status !== 'mismatch';
    const fresh = (await db.rawMaterials.get(materialId)) || material;
    const variant = sanitizeSkuVariants(fresh.skuVariants)[skuHit.index];
    const units = variant
      ? planInvoiceUnitsUpdate(line, { ...variant, packagingKind: fresh.packagingKind || 'carton', packUnitsCount: variant.packUnitsCount || 1 }, { usePrice })
      : null;
    if (units) {
      await setSkuVariantPrice(materialId, skuHit.index, units.unitPrice ?? variant.unitPrice, { packUnitsCount: units.packUnitsCount });
      packUpdated = { primary: false, index: skuHit.index, sku: variant.sku, ...units };
    }
  } else if (isPackaging && !addingSku && skuHit.primary && action !== 'create') {
    // אריזות, מק״ט זהה → כמה יחידות בקרטון + מחיר לקרטון לפי החשבונית (המחיר ליחידה נשאר נכון)
    const usePrice = updatePrice || line.price?.status !== 'mismatch';
    const fresh0 = (await db.rawMaterials.get(materialId)) || material;
    const fresh = { ...fresh0, packagingKind: fresh0.packagingKind || 'carton' };
    const units = planInvoiceUnitsUpdate(line, fresh, { usePrice });
    if (units) {
      await updateRawMaterial(materialId, { packUnitsCount: units.packUnitsCount });
      if (units.unitPrice > 0 && Math.abs(units.unitPrice - (Number(fresh.unitPrice) || 0)) > 0.005) {
        await setRawMaterialPrice(materialId, units.unitPrice, todayISO());
      }
      packUpdated = { primary: true, ...units };
    }
  }

  if (packUpdated) {
    // האריזה והמחיר כבר עודכנו יחד
  } else if (addingSku) {
    // מק״ט חדש לחומר קיים → שורת מק״ט נוספת (המחיר שבמתכונים לא משתנה)
    const plan = planInvoicePriceUpdate(line, {});
    const packKg = Number(line.packageWeightKg) > 0 ? Number(line.packageWeightKg) : null;
    const fresh = (await db.rawMaterials.get(materialId)) || material;
    const variants = sanitizeSkuVariants(fresh.skuVariants);
    variants.push({
      sku: String(line.sku || '').trim(),
      packUnitsCount: lineUnits,
      packageWeightGrams: plan.packageWeightGrams || (packKg ? Math.round(packKg * 1000) : null),
      unitPrice: (isPackaging ? Number(invoiceComparablePrices(line, { packagingKind: 'carton' }).invoicePackage) : 0)
        || Number(plan.unitPrice) || Number(line.unitPrice) || 0,
      invoiceName: line.name,
    });
    await updateRawMaterial(materialId, { skuVariants: variants });
    skuVariantAdded = { sku: String(line.sku || '').trim() };
  } else if (updatePrice && !skuHit.primary) {
    // מק״ט נוסף (לא זה שבמתכונים) — מעדכנים את המחיר שלו בלבד
    const variant = sanitizeSkuVariants(material.skuVariants)[skuHit.index];
    const plan = planInvoicePriceUpdate(line, variant || {});
    const fillWeight = variant && !(Number(variant.packageWeightGrams) > 0) && plan.packageWeightGrams;
    if (variant && Number(plan.unitPrice) > 0
      && (fillWeight || Math.abs(Number(plan.unitPrice) - (Number(variant.unitPrice) || 0)) > 0.05)) {
      await setSkuVariantPrice(materialId, skuHit.index, plan.unitPrice, { packageWeightGrams: plan.packageWeightGrams });
      variantPriceUpdated = { index: skuHit.index, sku: variant.sku, unitPrice: plan.unitPrice };
    }
  } else if (updatePrice || (action === 'link' && !(Number(material.unitPrice) > 0) && !material.isFree)) {
    // חומר בלי מחיר (למשל שנוצר מייבוא מתכון) — המחיר מהחשבונית נכנס אוטומטית
    const fresh = (await db.rawMaterials.get(materialId)) || material;
    const stored = Number(fresh.unitPrice) || 0;
    if (simplePrice) {
      const priced = invoiceComparablePrices(line, isPackaging ? { ...fresh, packagingKind: fresh.packagingKind || 'carton' } : fresh);
      const next = Number(priced.invoicePackage) || Number(line.unitPrice) || 0;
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

  return { materialId, categoryId: catId, kind: resolved.kind, variantPriceUpdated, skuVariantAdded, packUpdated };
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
      unitsPerPackage: sanitizeInvoiceUnitsPerPackage(line.unitsPerPackage),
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

/**
 * שורות מסריקות ישנות ששויכו לחומר של ספק אחר (למשל סוכר מלויאני שנרשם על הסוכר של מזרחי).
 * @returns {Promise<Array>}
 */
export async function listCrossSupplierScanLines() {
  const [scans, lines, mats, sups] = await Promise.all([
    db.invoiceScans.toArray(), db.invoiceScanLines.toArray(), db.rawMaterials.toArray(), db.suppliers.toArray(),
  ]);
  const supName = (id) => sups.find((x) => sameNumericId(x.id, id))?.name || '';
  const out = [];
  for (const l of lines) {
    if (!l.materialId || l.action === 'skip' || l.status === 'skipped') continue;
    const scan = scans.find((x) => sameNumericId(x.id, l.scanId));
    const mat = mats.find((x) => sameNumericId(x.id, l.materialId));
    if (!scan?.supplierId || !mat?.supplierId || sameNumericId(mat.supplierId, scan.supplierId)) continue;
    if (!sups.some((x) => sameNumericId(x.id, scan.supplierId))) continue;
    out.push({
      lineId: l.id,
      lineName: l.name || '',
      unitPrice: Number(l.unitPrice) || 0,
      priceBasis: l.priceBasis || '',
      invoiceNumber: scan.invoiceNumber || '',
      invoiceDate: scan.invoiceDate || '',
      material: { id: mat.id, name: mat.name, supplierName: supName(mat.supplierId) },
      toSupplier: { id: scan.supplierId, name: supName(scan.supplierId) },
    });
  }
  return out.sort((a, b) => a.material.name.localeCompare(b.material.name, 'he'));
}

/**
 * תיקון שיוך ישן: השורה עוברת לשורה של הספק הנכון לאותו חומר (נפתחת אם אין), עם המחיר
 * מהחשבונית בהיסטוריה. מחיר החומר של הספק השני לא משתנה.
 */
export async function moveScanLineToSupplierOffer(lineId) {
  const line = await db.invoiceScanLines.get(Number(lineId));
  if (!line) throw new Error('השורה לא נמצאה');
  const scan = await db.invoiceScans.get(Number(line.scanId));
  const mat = line.materialId ? await db.rawMaterials.get(Number(line.materialId)) : null;
  if (!scan?.supplierId || !mat) throw new Error('חסר ספק או חומר');
  if (sameNumericId(mat.supplierId, scan.supplierId)) return { offerId: mat.id, created: false, already: true };
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(scan.invoiceDate || '')) ? String(scan.invoiceDate) : null;
  const offer = await ensureSupplierOfferForInvoice(mat, line, scan.supplierId, { invoiceDate: date });
  if (!offer.created) {
    const target = await db.rawMaterials.get(offer.id);
    const plan = planInvoicePriceUpdate(line, target || {});
    if (Number(plan.unitPrice) > 0) {
      await addRawMaterialPriceEntry(offer.id, { price: plan.unitPrice, effectiveDate: date || undefined }, { skipDuplicate: true });
    }
  }
  await db.invoiceScanLines.update(line.id, { materialId: offer.id });
  try {
    await recordInvoicePurchaseOnMaterial(offer.id, {
      sku: line.sku, invoiceName: line.name, date: scan.invoiceDate, invoiceNumber: scan.invoiceNumber,
    });
  } catch { /* פרטי קנייה — לא מפילים */ }
  // שם החשבונית עובר לשורה של הספק הנכון — כך סריקה הבאה תמצא אותה ישר
  if (line.name && String(line.name).trim() !== String(mat.name).trim()) {
    await detachInvoiceNameFromMaterial(mat.id, line.name);
    const target = await db.rawMaterials.get(offer.id);
    const syn = Array.isArray(target?.synonyms) ? target.synonyms : [];
    if (!syn.some((x) => String(x).trim() === String(line.name).trim())) {
      await updateRawMaterial(offer.id, { synonyms: [...syn, String(line.name).trim()] });
    }
  }
  return { offerId: offer.id, created: offer.created, fromMaterialId: mat.id };
}

/**
 * קליטה למחסן של סריקה שמורה: 'pending' (נשמרה וממתינה לקליטה), 'done', 'skipped'.
 * כך אפשר לחזור לקליטה גם אחרי שיצאו מהאפליקציה באמצע.
 */
export async function setInvoiceScanReceiveStatus(scanId, status) {
  const id = Number(scanId);
  if (!id || !['pending', 'done', 'skipped'].includes(status)) return;
  await db.invoiceScans.update(id, { receiveStatus: status, receiveStatusAt: new Date().toISOString() });
}

/** שורה שנקלטה למחסן — לא תוצע שוב לקליטה (מונע קליטה כפולה) */
export async function markInvoiceScanLineReceived(lineId, { qty = 0, unit = '', lotId = null } = {}) {
  const id = Number(lineId);
  if (!id) return;
  await db.invoiceScanLines.update(id, {
    receivedAt: new Date().toISOString(),
    receivedQty: Number(qty) || 0,
    receivedUnit: String(unit || '').trim().slice(0, 24),
    receivedLotId: lotId != null ? Number(lotId) || null : null,
  });
}

/**
 * השורות של סריקה שמורה שאפשר לקלוט למחסן, ולכל אחת — אם כבר נקלטה.
 * סריקות מלפני הסימון: מזהים קליטה קודמת לפי תנועת המלאי «קליטה מחשבונית <מספר>» של אותו חומר.
 * @returns {Promise<{ scan: object, items: Array<{ line, lineId, materialId, received }> }|null>}
 */
export async function listInvoiceScanReceiveLines(scanId) {
  const scan = await getInvoiceScan(scanId);
  if (!scan) return null;
  const num = String(scan.invoiceNumber || '').trim();
  // רק בסריקות מלפני הסימון (בלי receiveStatus) — בסריקה חדשה כל שורה מסומנת בעצמה
  const legacyReason = num && !scan.receiveStatus ? `קליטה מחשבונית ${num}` : '';
  const items = [];
  for (const line of scan.lines || []) {
    if (!line.materialId || line.action === 'skip' || line.action === 'review' || line.status === 'skipped') continue;
    let received = line.receivedAt
      ? { at: line.receivedAt, qty: Number(line.receivedQty) || 0, unit: line.receivedUnit || '' }
      : null;
    if (!received && legacyReason) {
      const moves = await db.inventoryMovements.where('rawMaterialId').equals(Number(line.materialId)).toArray();
      const hit = moves.find((m) => Number(m.delta) > 0 && String(m.reason || '').trim() === legacyReason);
      if (hit) received = { at: hit.at, qty: Number(hit.delta) || 0, unit: hit.unit || '', legacy: true };
    }
    items.push({ line, lineId: line.id, materialId: Number(line.materialId), received });
  }
  return { scan, items };
}
