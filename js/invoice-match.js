/**
 * התאמת שורות חשבונית לחומרי גלם וספקים קיימים — בלי ליצור כפילויות.
 * ה-AI מחלץ טקסט; ההחלטה הסופית נשארת כאן + אישור המשתמש.
 */

function stripNiqqud(s) {
  return String(s || '').replace(/[\u0591-\u05C7]/g, '');
}

export function looseInvoiceName(name) {
  return stripNiqqud(
    String(name || '').replace(/[־\-_]/g, ' '),
  )
    .replace(/[׳״"'‘’“”]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLocaleLowerCase('he');
}

export function normalizeSku(sku) {
  return String(sku || '').replace(/[\s\-_.]/g, '').toLocaleLowerCase('he');
}

function tokensOf(loose) {
  return loose.split(' ').filter((t) => t.length >= 2);
}

function levenshtein(a, b) {
  const m = a.length;
  const n = b.length;
  if (!m) return n;
  if (!n) return m;
  const dp = new Array(n + 1);
  for (let j = 0; j <= n; j++) dp[j] = j;
  for (let i = 1; i <= m; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= n; j++) {
      const tmp = dp[j];
      dp[j] = a[i - 1] === b[j - 1] ? prev : 1 + Math.min(prev, dp[j], dp[j - 1]);
      prev = tmp;
    }
  }
  return dp[n];
}

function roundMoney(n) {
  const x = Number(n);
  if (!Number.isFinite(x)) return 0;
  return Math.round(x * 100) / 100;
}

export function guessPriceBasis(line = {}) {
  if (line.priceBasis === 'per_kg' || line.priceBasis === 'per_package' || line.priceBasis === 'per_unit') {
    return line.priceBasis;
  }
  const unit = looseInvoiceName(line.unit);
  const name = looseInvoiceName(line.name);
  if (/קג|קילו|kg/.test(unit) || /לקג|ל קג|\/קג/.test(name)) return 'per_kg';
  if (/קרטון|שק|יח|חבילה|ארגז/.test(unit)) return 'per_package';
  const packKg = Number(line.packageWeightKg);
  const price = Number(line.unitPrice);
  if (packKg > 0 && price > 0 && price / packKg < price * 0.6) return 'per_package';
  return 'per_kg';
}

export function extractPackageKgFromName(name) {
  const s = String(name || '');
  const num = (raw) => {
    const n = Number(String(raw).replace(',', '.'));
    return Number.isFinite(n) && n > 0 ? n : null;
  };
  const kg = s.match(/(\d+(?:[.,]\d+)?)\s*(?:ק["״']?\s*ג|קילו|kg)/i);
  if (kg) return num(kg[1]);
  // ליטר — לחומר שנקנה לפי ליטר (שמן) האריזה נשמרת בליטרים
  const liters = s.match(/(\d+(?:[.,]\d+)?)\s*(?:ליטר|ל['׳](?=\s|$)|lt?r?\b)/i);
  if (liters) return num(liters[1]);
  const grams = s.match(/(\d+(?:[.,]\d+)?)\s*(?:גרם|גר['׳]?|ג['׳](?=\s|$)|g(?:r|rams?)?\b)/i);
  if (grams) {
    const g = num(grams[1]);
    return g ? Math.round((g / 1000) * 1000) / 1000 : null;
  }
  return null;
}

/** כמות יחידות בתוך אריזה/קרטון (אריזות: «400 יח' בקרטון») — מספר שלם חיובי, אחרת null */
export function sanitizeInvoiceUnitsPerPackage(value) {
  const n = Math.floor(Number(String(value ?? '').replace(',', '.')));
  return Number.isFinite(n) && n > 1 ? Math.min(n, 100000) : null;
}

/** שורת אריזה (קרטונים/קופסאות) — לפי החומר המשויך או סוג השורה */
function isPackagingLine(line, material) {
  return !!material?.packagingKind || line?.materialKind === 'packaging';
}

/** «קופסה 400 יח' בקרטון» / «קרטון 1000 יח'» → 400 / 1000 */
export function extractUnitsPerPackageFromName(name) {
  const s = String(name || '');
  const m = s.match(/(\d{2,6})\s*(?:יחידות|יח['׳"״]?|pcs\b)/i);
  return m ? sanitizeInvoiceUnitsPerPackage(m[1]) : null;
}

export function normalizeInvoicePriceBasis(basis) {
  if (basis === 'per_kg' || basis === 'per_package' || basis === 'per_unit') return basis;
  return '';
}

export function priceBasisLabel(basis) {
  const key = normalizeInvoicePriceBasis(basis) || guessPriceBasis({ priceBasis: basis });
  if (key === 'per_kg') return 'מחיר לק״ג';
  if (key === 'per_unit') return 'מחיר ליחידה';
  return 'מחיר לאריזה';
}

export function invoiceComparablePrices(line = {}, material = {}) {
  const basis = guessPriceBasis(line);
  const packKg = Number(line.packageWeightKg) > 0
    ? Number(line.packageWeightKg)
    : (extractPackageKgFromName(line.name)
      || (Number(material.packageWeightGrams) > 0 ? Number(material.packageWeightGrams) / 1000 : null));
  const unitPrice = Number(line.unitPrice) || 0;
  let invoicePackage = null;
  let invoicePerKg = null;
  if (basis === 'per_kg') {
    invoicePerKg = unitPrice || null;
    if (packKg && unitPrice) invoicePackage = roundMoney(unitPrice * packKg);
  } else {
    invoicePackage = unitPrice || null;
    // אריזות: מחיר ליחידה בודדת × יחידות בקרטון = מחיר לקרטון (כמו ששמור בחומר)
    const units = isPackagingLine(line, material) ? sanitizeInvoiceUnitsPerPackage(line.unitsPerPackage) : null;
    if (basis === 'per_unit' && units && unitPrice) invoicePackage = roundMoney(unitPrice * units);
    if (packKg && unitPrice) invoicePerKg = roundMoney(invoicePackage / packKg);
  }
  const storedPackage = Number(material.unitPrice) > 0 ? Number(material.unitPrice) : null;
  const storedGrams = Number(material.packageWeightGrams);
  const storedPerKg = storedPackage && storedGrams
    ? roundMoney(storedPackage / (storedGrams / 1000))
    : null;
  return { basis, packKg, invoicePackage, invoicePerKg, storedPackage, storedPerKg };
}

/** תצוגה ברורה: מה נכתב בחשבונית ומה המחיר האמיתי לק״ג אחרי חלוקה במשקל האריזה. */
export function computeInvoicePricePreview(line = {}) {
  const c = invoiceComparablePrices(line, {});
  return {
    basis: c.basis,
    packKg: c.packKg,
    enteredPrice: Number(line.unitPrice) || 0,
    packagePrice: c.invoicePackage,
    perKg: c.invoicePerKg,
    label: priceBasisLabel(c.basis),
  };
}

/**
 * מה יישמר בחומר הגלם כשמעדכנים מחיר מחשבונית.
 * המחיר לק״ג נשמר נכון גם כשהאריזה בחשבונית שונה מהאריזה השמורה:
 * «קמח 25 ק״ג» ב-₪100 על חומר ששמור באריזה של 1 ק״ג → ₪4 לאריזה של 1 ק״ג (לא ₪100).
 * @returns {{ unitPrice: number|null, packageWeightGrams?: number, perKg: number|null, explain: string }}
 */
export function planInvoicePriceUpdate(line = {}, material = {}) {
  const c = invoiceComparablePrices(line, material);
  const storedGrams = Number(material?.packageWeightGrams) > 0 ? Number(material.packageWeightGrams) : null;
  const unitPrice = Number(line.unitPrice) || 0;
  const how = c.basis === 'per_kg' || !c.packKg
    ? ''
    : `${roundMoney(unitPrice)} ÷ ${c.packKg}`;
  if (c.invoicePerKg) {
    if (storedGrams) {
      return {
        unitPrice: roundMoney(c.invoicePerKg * (storedGrams / 1000)),
        perKg: c.invoicePerKg,
        explain: how,
      };
    }
    if (c.packKg) {
      return {
        unitPrice: c.invoicePackage,
        packageWeightGrams: Math.round(c.packKg * 1000),
        perKg: c.invoicePerKg,
        explain: how,
      };
    }
    return { unitPrice: c.invoicePerKg, perKg: c.invoicePerKg, explain: how };
  }
  // בלי משקל אריזה ידוע — מחיר האריזה כמו שהוא (כמו קודם)
  return { unitPrice: c.invoicePackage || null, perKg: null, explain: '' };
}

/**
 * מק״ט זהה → החשבונית קובעת את האריזה: כשבחשבונית אריזה אחרת מהשמורה (25 ק״ג במקום 10),
 * שורת המק״ט מקבלת את משקל האריזה מהחשבונית ומחיר לאריזה שמתאים לו — כך המחיר לק״ג נשאר נכון.
 * usePrice=false (מחיר לא תואם שבחרו לא לעדכן) → המחיר השמור מותאם לפי היחס, המחיר לק״ג לא משתנה.
 * @returns {{ packageWeightGrams: number, fromGrams: number, unitPrice: number|null, perKg: number|null }|null}
 */
export function planInvoicePackUpdate(line = {}, target = {}, { usePrice = true } = {}) {
  const packKg = Number(line?.packageWeightKg) > 0
    ? Number(line.packageWeightKg)
    : extractPackageKgFromName(line?.name);
  const fromGrams = Number(target?.packageWeightGrams) > 0 ? Number(target.packageWeightGrams) : 0;
  if (!(packKg > 0) || !fromGrams) return null;
  const grams = Math.round(packKg * 1000);
  if (grams === fromGrams) return null;
  const c = invoiceComparablePrices({ ...line, packageWeightKg: packKg }, {});
  let unitPrice = usePrice && c.invoicePackage > 0 ? c.invoicePackage : null;
  if (!unitPrice) {
    const stored = Number(target?.unitPrice) || 0;
    unitPrice = stored > 0 ? roundMoney(stored * (grams / fromGrams)) : null;
  }
  return {
    packageWeightGrams: grams,
    fromGrams,
    unitPrice,
    perKg: unitPrice ? roundMoney(unitPrice / packKg) : null,
  };
}

/**
 * אריזות, מק״ט זהה → החשבונית קובעת כמה יחידות בקרטון (packUnitsCount) ואת המחיר לקרטון,
 * כך שהמחיר ליחידה נשאר נכון. usePrice=false → המחיר השמור מותאם לפי היחס.
 * @returns {{ packUnitsCount: number, fromUnits: number, unitPrice: number|null, perUnit: number|null }|null}
 */
export function planInvoiceUnitsUpdate(line = {}, target = {}, { usePrice = true } = {}) {
  const units = sanitizeInvoiceUnitsPerPackage(line?.unitsPerPackage);
  if (!units) return null;
  const fromUnits = Math.max(1, Math.floor(Number(target?.packUnitsCount)) || 1);
  if (units === fromUnits) return null;
  const c = invoiceComparablePrices(line, { packagingKind: target?.packagingKind || 'carton' });
  let unitPrice = usePrice && c.invoicePackage > 0 ? c.invoicePackage : null;
  if (!unitPrice) {
    const stored = Number(target?.unitPrice) || 0;
    unitPrice = stored > 0 ? roundMoney(stored * (units / fromUnits)) : null;
  }
  return {
    packUnitsCount: units,
    fromUnits,
    unitPrice,
    perUnit: unitPrice ? Math.round((unitPrice / units) * 10000) / 10000 : null,
  };
}

/**
 * כמה נכנס למחסן משורת חשבונית — בק״ג כשאפשר (2 שקים × 25 ק״ג = 50 ק״ג).
 * @returns {{ qty: number, unit: string } | null}
 */
export function invoiceLineReceiveQty(line = {}) {
  const plan = invoiceReceivePlan(line);
  return plan && { qty: plan.qty, unit: plan.unit };
}

/**
 * כמו invoiceLineReceiveQty, עם ההסבר. המספר בחשבונית יכול להיות ק״ג או מספר אריזות, והסריקה לפעמים טועה ביניהם —
 * לכן המחיר והסה״כ של השורה מכריעים: 3 × ₪225 לאריזה = ₪675 ← 3 אריזות, גם אם נכתב «3 ק״ג».
 * alt: האפשרות השנייה, רק כשאין בחשבונית מחיר שמוכיח.
 * @returns {{ qty: number, unit: string, how?: string, alt?: { qty: number, how: string } } | null}
 */
export function invoiceReceivePlan(line = {}) {
  const quantity = Number(String(line.quantity ?? '').replace(',', '.'));
  if (!(quantity > 0)) return null;
  const unit = looseInvoiceName(line.unit);
  const kgUnit = 'ק"ג';
  const isKg = /קג|קילו|kg/.test(unit);
  const packKg = Number(line.packageWeightKg) > 0 ? Number(line.packageWeightKg) : extractPackageKgFromName(line.name);
  const round = (n) => Math.round(n * 1000) / 1000;
  if (packKg && packKg !== 1) {
    const asKg = { qty: round(quantity), how: `${round(quantity)} ק״ג סה״כ` };
    const asPacks = { qty: round(quantity * packKg), how: `${round(quantity)} אריזות × ${packKg} ק״ג` };
    let pick = isKg ? asKg : asPacks;
    let proven = false;
    const price = Number(line.unitPrice);
    const total = Number(line.lineTotal);
    if (price > 0 && total > 0) {
      const units = total / price; // כמה פעמים שולם המחיר
      const kg = line.priceBasis === 'per_kg' ? units : units * packKg;
      const near = (n) => Math.abs(kg - n) <= n * 0.03;
      const hit = near(asKg.qty) ? asKg : (near(asPacks.qty) ? asPacks : null);
      // «102 ק״ג» שמתחלק בדיוק לאריזות, עם מחיר שסומן «לאריזה»: אולי סוג המחיר נקרא לא נכון — לא מכריעים
      const packs = quantity / packKg;
      const doubtful = isKg && hit === asPacks && packs >= 1 && Math.abs(packs - Math.round(packs)) < 0.001;
      if (hit && !doubtful) { pick = hit; proven = true; }
    }
    return { ...pick, unit: kgUnit, ...(proven ? {} : { alt: pick === asKg ? asPacks : asKg }) };
  }
  if (isKg || packKg) return { qty: round(quantity), unit: kgUnit };
  return { qty: quantity, unit: String(line.unit || "יח'").trim().slice(0, 24) };
}

/**
 * חשבונית שכבר נסרקה: אותו מספר חשבונית מאותו ספק (לפי מזהה ספק, אחרת לפי שם).
 * @returns {object|null} הסריקה הקודמת
 */
export function findDuplicateInvoiceScan(scans = [], { supplierId = null, supplierName = '', invoiceNumber = '' } = {}) {
  const num = String(invoiceNumber || '').replace(/[^\dA-Za-z]/g, '').replace(/^0+/, '').toLowerCase();
  if (!num) return null;
  const name = looseInvoiceName(supplierName);
  return (scans || []).find((s) => {
    const sNum = String(s?.invoiceNumber || '').replace(/[^\dA-Za-z]/g, '').replace(/^0+/, '').toLowerCase();
    if (sNum !== num) return false;
    if (supplierId && s.supplierId) return String(s.supplierId) === String(supplierId);
    return !!name && looseInvoiceName(s.supplierName) === name;
  }) || null;
}

/**
 * המק״ט בחשבונית הוא מק״ט נוסף של החומר → משווים למחיר ולאריזה של המק״ט הזה, לא של הראשי
 * (לכל מק״ט משקל, שם ומחיר משלו).
 */
export function invoiceComparisonTarget(line, material) {
  const key = normalizeSku(line?.sku);
  if (!key || !material || normalizeSku(material.sku) === key) return material;
  const v = (Array.isArray(material.skuVariants) ? material.skuVariants : []).find((x) => normalizeSku(x?.sku) === key);
  return v ? { ...material, unitPrice: v.unitPrice, packageWeightGrams: v.packageWeightGrams } : material;
}

export function compareInvoicePrice(line, material, { pct = 0.02, abs = 0.1 } = {}) {
  const c = invoiceComparablePrices(line, invoiceComparisonTarget(line, material));
  const pairs = [];
  // אריזות עם יח׳ בקרטון: משווים מחיר ליחידה (קרטון של 400 מול קרטון של 300 זה לא שינוי מחיר)
  const units = material?.packagingKind ? sanitizeInvoiceUnitsPerPackage(line?.unitsPerPackage) : null;
  if (units && c.invoicePackage && c.storedPackage) {
    const storedUnits = Math.max(1, Math.floor(Number(material?.packUnitsCount)) || 1);
    const target = invoiceComparisonTarget(line, material);
    const tUnits = target === material ? storedUnits : 1;
    pairs.push([Math.round((c.invoicePackage / units) * 10000) / 10000, Math.round((c.storedPackage / tUnits) * 10000) / 10000, 'per_unit']);
  }
  if (c.invoicePerKg && c.storedPerKg) pairs.push([c.invoicePerKg, c.storedPerKg, 'per_kg']);
  if (c.invoicePackage && c.storedPackage) pairs.push([c.invoicePackage, c.storedPackage, 'package']);
  if (!pairs.length) {
    return { ...c, status: 'unknown', delta: null, direction: null };
  }
  const [invoice, stored, via] = pairs[0];
  // מחיר ליחידה של אריזה הוא אגורות — סובלנות באחוזים בלבד
  const delta = via === 'per_unit' ? Math.round((invoice - stored) * 10000) / 10000 : roundMoney(invoice - stored);
  const tol = via === 'per_unit' ? Math.abs(stored) * pct + 0.0001 : Math.max(abs, Math.abs(stored) * pct);
  if (Math.abs(delta) <= tol) return { ...c, status: 'match', delta: 0, direction: null, via };
  return {
    ...c,
    status: 'mismatch',
    delta,
    direction: delta > 0 ? 'up' : 'down',
    via,
  };
}

function materialSearchBlob(material) {
  const syn = Array.isArray(material?.synonyms) ? material.synonyms.join(' ') : '';
  return looseInvoiceName([material?.name, syn, material?.sku].filter(Boolean).join(' '));
}

function materialVariantSkus(material) {
  const list = Array.isArray(material?.skuVariants) ? material.skuVariants : [];
  return list.map((v) => normalizeSku(v?.sku)).filter(Boolean);
}

/**
 * מק״ט שלא קיים עדיין בחומר (לא ראשי ולא נוסף), כשלחומר כבר יש מק״ט ראשי אחר.
 * אז מציעים להוסיף אותו כמק״ט נוסף — במקום לפתוח חומר חדש או לדרוס את הראשי.
 */
export function isNewSkuForMaterial(line, material) {
  const lineSku = normalizeSku(line?.sku);
  const matSku = normalizeSku(material?.sku);
  if (!lineSku || !matSku || lineSku === matSku) return false;
  return !materialVariantSkus(material).includes(lineSku);
}

export function scoreMaterialMatch(line, material) {
  if (!line || !material) return { score: 0, reason: '' };
  const lineSku = normalizeSku(line.sku);
  const matSku = normalizeSku(material.sku);
  if (lineSku && matSku && lineSku === matSku) return { score: 100, reason: 'מק״ט זהה' };
  if (lineSku && materialVariantSkus(material).includes(lineSku)) return { score: 100, reason: 'מק״ט נוסף זהה' };

  const lineName = looseInvoiceName(line.name);
  const matName = looseInvoiceName(material.name);
  if (lineName && matName && lineName === matName) return { score: 96, reason: 'שם זהה' };

  const synonyms = Array.isArray(material.synonyms) ? material.synonyms : [];
  for (const syn of synonyms) {
    if (lineName && looseInvoiceName(syn) === lineName) return { score: 92, reason: 'מילה נרדפת' };
  }

  if (lineSku && matSku && (lineSku.includes(matSku) || matSku.includes(lineSku))) {
    return { score: 80, reason: 'מק״ט דומה' };
  }

  if (lineName && matName && (lineName.includes(matName) || matName.includes(lineName))) {
    return { score: 78, reason: 'השם כלול' };
  }

  const aTok = new Set(tokensOf(lineName));
  const bTok = new Set(tokensOf(matName));
  if (aTok.size && bTok.size) {
    const overlap = [...aTok].filter((t) => bTok.has(t));
    const union = new Set([...aTok, ...bTok]);
    const ratio = overlap.length / union.size;
    if (ratio >= 0.5) return { score: Math.round(55 + ratio * 30), reason: 'מילים חופפות' };
  }

  if (lineName && matName && Math.max(lineName.length, matName.length) <= 18) {
    const ratio = 1 - levenshtein(lineName, matName) / Math.max(lineName.length, matName.length);
    if (ratio >= 0.72) return { score: Math.round(50 + ratio * 30), reason: 'שם דומה' };
  }

  const blob = materialSearchBlob(material);
  if (lineName && blob.includes(lineName)) return { score: 45, reason: 'מופיע בפרופיל' };
  return { score: 0, reason: '' };
}

export function suggestMaterialMatches(line, materials = [], { limit = 5, minScore = 45 } = {}) {
  return (materials || [])
    .map((material) => {
      const hit = scoreMaterialMatch(line, material);
      return { material, score: hit.score, reason: hit.reason };
    })
    .filter((row) => row.score >= minScore)
    .sort((a, b) => b.score - a.score || String(a.material.name).localeCompare(String(b.material.name), 'he'))
    .slice(0, limit);
}

export function normalizeVatId(vatId) {
  return String(vatId || '').replace(/[^\dA-Za-z]/g, '');
}

/**
 * מפתח להשוואת שמות ספקים: בלי «בע״מ», בלי שנה/מספר בסוגריים, בלי מקפים ורווחים.
 * «פלסטו-ווק (1990) בע״מ» ו«פלסטווק» → אותו מפתח.
 */
export function supplierNameKey(name) {
  return looseInvoiceName(String(name || '')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/(^|[^\p{L}])(בע["״׳']?\s*מ|ltd\.?|inc\.?)(?=$|[^\p{L}])/giu, '$1 '))
    .replace(/[^\p{L}\p{N}]/gu, '');
}

function supplierNames(supplier) {
  const syn = Array.isArray(supplier?.synonyms) ? supplier.synonyms : [];
  return [supplier?.name, ...syn].filter((n) => String(n || '').trim());
}

export function suggestSupplierMatches(name, suppliers = [], { limit = 5, vatId = '' } = {}) {
  const key = looseInvoiceName(name);
  const compact = supplierNameKey(name);
  const vat = normalizeVatId(vatId);
  return (suppliers || [])
    .map((supplier) => {
      const supplierVat = normalizeVatId(supplier.vatId);
      let best = { score: 0, reason: '' };
      const consider = (score, reason) => { if (score > best.score) best = { score, reason }; };
      if (vat && supplierVat && vat === supplierVat) consider(100, 'ח.פ. זהה');
      for (const candidate of supplierNames(supplier)) {
        const n = looseInvoiceName(candidate);
        const c = supplierNameKey(candidate);
        if (key && n === key) consider(100, 'שם זהה');
        else if (compact && c && compact === c) consider(95, 'אותו שם (בלי בע״מ/מקף)');
        else if (compact && c && Math.min(compact.length, c.length) >= 4 && levenshtein(compact, c) <= 1) consider(85, 'כמעט אותו שם');
        else if (compact && c && Math.min(compact.length, c.length) >= 4 && (c.includes(compact) || compact.includes(c))) consider(80, 'שם כלול');
        else if (key && n) {
          const aTok = new Set(tokensOf(key));
          const bTok = new Set(tokensOf(n));
          const overlap = [...aTok].filter((t) => bTok.has(t));
          if (overlap.length) consider(Math.min(75, overlap.length * 25), 'מילים חופפות');
        }
      }
      return { supplier, score: best.score, reason: best.reason };
    })
    .filter((row) => row.score >= 40)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

/**
 * כשבוחרים ספק קיים לחשבונית: השם המקצועי מהחשבונית הופך לשם הספק, והשם הקודם נשמר
 * ככינוי. פרטים חסרים (ח.פ., טלפון, כתובת, אימייל) מתמלאים — פרטים קיימים לא נדרסים.
 * @returns {object} patch לספק (ריק אם אין מה לעדכן)
 */
export function planSupplierUpdateFromInvoice(supplier = {}, draft = {}) {
  const patch = {};
  const proName = String(draft.name || '').trim();
  const synonyms = Array.isArray(supplier.synonyms) ? [...supplier.synonyms] : [];
  const hasName = (n) => [supplier.name, ...synonyms].some((x) => looseInvoiceName(x) === looseInvoiceName(n));
  if (proName && looseInvoiceName(proName) !== looseInvoiceName(supplier.name)) {
    if (supplier.name && !synonyms.some((x) => looseInvoiceName(x) === looseInvoiceName(supplier.name))) synonyms.push(supplier.name);
    patch.name = proName;
    const idx = synonyms.findIndex((x) => looseInvoiceName(x) === looseInvoiceName(proName));
    if (idx >= 0) synonyms.splice(idx, 1);
    patch.synonyms = synonyms;
  } else if (proName && !hasName(proName)) {
    patch.synonyms = [...synonyms, proName];
  }
  for (const field of ['vatId', 'address', 'email']) {
    const v = String(draft[field] || '').trim();
    if (v && !String(supplier[field] || '').trim()) patch[field] = v;
  }
  const phone = String(draft.phone || draft.whatsapp || '').trim();
  if (phone && !String(supplier.phone || '').trim() && !String(supplier.whatsapp || '').trim()) {
    patch.phone = phone;
    patch.whatsapp = phone;
  }
  return patch;
}

/**
 * לסמן «עדכן מחיר» כברירת מחדל? כן כשהמחיר שונה — אלא אם הקפיצה לא הגיונית
 * (יותר מפי 1.67 לק״ג), ואז לא מסמנים ומזהירים.
 */
export function defaultInvoicePriceUpdate(price = {}) {
  if (price?.status !== 'mismatch') return { updatePrice: false, suspicious: false };
  const a = Number(price.invoicePerKg) || Number(price.invoicePackage);
  const b = Number(price.invoicePerKg) ? Number(price.storedPerKg) : Number(price.storedPackage);
  if (!(a > 0) || !(b > 0)) return { updatePrice: true, suspicious: false };
  const r = a / b;
  const suspicious = r > 1.67 || r < 1 / 1.67;
  return { updatePrice: !suspicious, suspicious };
}

export function findExistingSupplierForInvoice(parsed = {}, suppliers = []) {
  const hits = suggestSupplierMatches(parsed?.supplierName, suppliers, { vatId: parsed?.supplierVatId });
  if (hits[0]?.score >= 80) return hits[0];
  return null;
}

export function isUnknownInvoiceSupplier(parsed = {}, suppliers = []) {
  const name = String(parsed?.supplierName || '').trim();
  if (!name) return false;
  return !findExistingSupplierForInvoice(parsed, suppliers);
}

export function defaultInvoiceSupplierCategoryId(categories = []) {
  const list = categories || [];
  const raw = list.find((c) => /חומרי גלם/.test(String(c.name || '')) && !c.isPackaging && !c.isCleaning);
  if (raw) return raw.id;
  const generic = list.find((c) => !c.isPackaging && !c.isCleaning);
  return generic?.id || list[0]?.id || null;
}

export function normalizeMaterialKind(kind) {
  if (kind === 'packaging' || kind === 'cleaning' || kind === 'raw') return kind;
  return 'raw';
}

export function materialKindLabel(kind) {
  const key = normalizeMaterialKind(kind);
  if (key === 'packaging') return 'אריזה';
  if (key === 'cleaning') return 'ניקיון ותחזוקה';
  return 'חומר גלם';
}

export function guessMaterialKindFromLine(line = {}) {
  const blob = looseInvoiceName([line?.name, line?.unit, line?.notes, line?.synonymHint].filter(Boolean).join(' '));
  if (/ניקיון|תחזוקה|סבון|אקונומיקה|חיטוי|סמרטוט|כפפות ניטריל/.test(blob)) return 'cleaning';
  if (/אריז|קרטון|קופס|שקית|ניילון|פלסטיק|מכסה|מגש/.test(blob)) return 'packaging';
  return 'raw';
}

export function resolveInvoiceCategoryId(categories = [], kind = 'raw') {
  const list = categories || [];
  const key = normalizeMaterialKind(kind);
  if (key === 'packaging') {
    return list.find((c) => c.isPackaging && !c.isCleaning)?.id
      || list.find((c) => /^אריז/.test(String(c.name || '')))?.id
      || null;
  }
  if (key === 'cleaning') {
    return list.find((c) => c.isCleaning)?.id
      || list.find((c) => /ניקיון|תחזוקה/.test(String(c.name || '')))?.id
      || null;
  }
  return defaultInvoiceSupplierCategoryId(list);
}

export function buildSupplierNotesFromInvoice(parsed = {}) {
  const bits = [];
  const invoiceNumber = String(parsed.invoiceNumber || '').trim();
  const invoiceDate = String(parsed.invoiceDate || '').trim();
  if (invoiceNumber || invoiceDate) {
    bits.push(`נוצר מסריקת חשבונית${invoiceNumber ? ` ${invoiceNumber}` : ''}${invoiceDate ? ` מתאריך ${invoiceDate}` : ''}`);
  }
  const products = [...new Set(
    (parsed.lines || []).map((line) => String(line?.name || '').trim()).filter(Boolean),
  )].slice(0, 8);
  if (products.length) bits.push(`פריטים: ${products.join(', ')}`);
  const extra = String(parsed.notes || '').trim();
  if (extra) bits.push(extra);
  return bits.join(' · ').slice(0, 500);
}

export function proposeSupplierFromInvoice(parsed = {}, { categories = [] } = {}) {
  const phone = String(parsed.supplierPhone || '').trim();
  return {
    name: String(parsed.supplierName || '').trim().slice(0, 60),
    vatId: String(parsed.supplierVatId || '').trim().slice(0, 20),
    phone: phone.slice(0, 30),
    whatsapp: phone.slice(0, 30),
    address: String(parsed.supplierAddress || '').trim().slice(0, 200),
    email: String(parsed.supplierEmail || '').trim().slice(0, 80),
    notes: buildSupplierNotesFromInvoice(parsed),
    categoryId: defaultInvoiceSupplierCategoryId(categories),
  };
}

export function collectMaterialUpgradeFromLine(line = {}) {
  const patch = {};
  const sku = String(line?.sku || '').trim();
  if (sku) patch.sku = sku;
  const unit = String(line?.unit || '').trim().slice(0, 20);
  if (unit) patch.unit = unit;
  const packKg = Number(line?.packageWeightKg) > 0
    ? Number(line.packageWeightKg)
    : extractPackageKgFromName(line?.name);
  if (packKg) patch.packageWeightGrams = Math.round(packKg * 1000);
  return patch;
}

export function planMaterialUpgrade(material, line) {
  const patch = {};
  const sku = String(line?.sku || '').trim();
  if (sku && !String(material?.sku || '').trim()) patch.sku = sku;

  const packKg = Number(line?.packageWeightKg) > 0
    ? Number(line.packageWeightKg)
    : extractPackageKgFromName(line?.name);
  if (packKg && !(Number(material?.packageWeightGrams) > 0)) {
    patch.packageWeightGrams = Math.round(packKg * 1000);
  }

  const invoiceName = String(line?.name || '').trim();
  if (invoiceName && looseInvoiceName(invoiceName) !== looseInvoiceName(material?.name)) {
    const syn = Array.isArray(material?.synonyms) ? [...material.synonyms] : [];
    if (!syn.some((s) => looseInvoiceName(s) === looseInvoiceName(invoiceName))) {
      syn.push(invoiceName);
      patch.synonyms = syn;
    }
  }

  if (line?.unit && !String(material?.unit || '').trim()) patch.unit = String(line.unit).trim().slice(0, 20);
  return patch;
}

export function isFirstMaterialScan(material) {
  return !material?.invoiceScannedAt;
}

export function buildReviewedLine({ line, material = null, action = 'skip', supplierId = null }) {
  const price = material ? compareInvoicePrice(line, material) : { status: 'unknown' };
  return {
    ...line,
    action,
    materialId: material?.id ?? null,
    supplierId,
    price,
    upgrade: material && action !== 'skip' ? planMaterialUpgrade(material, line) : {},
    firstScan: material ? isFirstMaterialScan(material) : true,
  };
}

/**
 * זוגות ספקים שנראים כמו אותו ספק (שם כמעט זהה / ח.פ. זהה). הוותיק (מזהה נמוך) נשאר.
 * @returns {Array<{ keep: object, drop: object, reason: string, score: number }>}
 */
export function findDuplicateSupplierPairs(suppliers = []) {
  const list = [...(suppliers || [])].sort((a, b) => Number(a.id) - Number(b.id));
  const pairs = [];
  const used = new Set();
  for (let i = 0; i < list.length; i += 1) {
    for (let j = i + 1; j < list.length; j += 1) {
      const a = list[i];
      const b = list[j];
      if (used.has(b.id)) continue;
      const hit = suggestSupplierMatches(b.name, [a], { vatId: b.vatId })[0]
        || supplierNames(b).slice(1).map((n) => suggestSupplierMatches(n, [a])[0]).find(Boolean);
      if (hit && hit.score >= 80) {
        pairs.push({ keep: a, drop: b, reason: hit.reason, score: hit.score });
        used.add(b.id);
      }
    }
  }
  return pairs;
}
