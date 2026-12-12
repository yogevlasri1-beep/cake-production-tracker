/**
 * סריקת מדבקות של חומרי גלם: ברקוד / מק״ט → שיוך אוטומטי לחומר, ו-AI שקורא lot ותוקף.
 * מצב «רצף»: מצלמים כמה מדבקות ברצף, ובסוף מאשרים כל אחת בנפרד.
 */
import { sanitizeBarcode, getMaterialBarcodes, sanitizeSkuVariants } from './kitchen-db.js?v=614';
import { normalizeSku, suggestMaterialMatches, extractPackageKgFromName } from './invoice-match.js?v=614';

export const PARSE_LABEL_PATH = '/api/parse-invoice';

export function labelParsePrompt() {
  return `אתה קורא מדבקה או הדפסה על אריזת חומר גלם במאפייה (שק, קרטון, דלי, בקבוק).
המדבקות שונות מאוד: לפעמים מדבקה מודפסת, לפעמים הטבעה/הדפסת דיו על האריזה עצמה.
חלץ JSON בלבד, בלי markdown:
{"productName":"","supplierName":"","sku":"","barcode":"","lot":"","expiresAt":"YYYY-MM-DD","productionDate":"YYYY-MM-DD","packageWeightKg":null,"confidence":"high|medium|low","notes":""}
חשוב:
- lot: מספר אצווה/מנה. מופיע כ-LOT, L, Lot No, Batch, אצווה, מנה, או רצף ליד תאריך. העתק בדיוק, כולל אותיות.
- expiresAt: תאריך תפוגה (EXP, BBE, Best before, יפוג, ת.תפוגה, לשימוש עד, בתוקף עד). המר ל-YYYY-MM-DD.
  אם יש רק חודש ושנה — היום האחרון בחודש. תאריך ייצור (PROD, MFG, ת.ייצור) נכנס ל-productionDate, לא לתוקף.
  פורמט ישראלי/אירופי: יום/חודש/שנה.
- barcode: רק ספרות שמופיעות מתחת לברקוד (EAN/UPC), אם קריאות.
- sku: מק״ט/קוד פריט של הספק אם כתוב.
- אל תמציא. שדה לא קריא — מחרוזת ריקה. ציין ב-notes מה לא היה ברור.`;
}

function isoDateOrNull(v) {
  const s = String(v ?? '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  // DD/MM/YYYY או DD.MM.YY
  const m = s.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})$/);
  if (m) {
    const y = m[3].length === 2 ? `20${m[3]}` : m[3];
    return `${y}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  }
  return null;
}

/** תוצאת AI → מבנה אחיד */
export function normalizeLabelResult(raw = {}) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const kg = Number(String(r.packageWeightKg ?? '').replace(',', '.'));
  const digits = String(r.barcode ?? '').replace(/\D/g, '');
  return {
    productName: String(r.productName ?? '').trim().slice(0, 120),
    supplierName: String(r.supplierName ?? '').trim().slice(0, 80),
    sku: String(r.sku ?? '').trim().slice(0, 40),
    barcode: digits.length >= 6 ? digits.slice(0, 20) : '',
    lot: String(r.lot ?? '').trim().slice(0, 80),
    expiresAt: isoDateOrNull(r.expiresAt),
    productionDate: isoDateOrNull(r.productionDate),
    packageWeightKg: Number.isFinite(kg) && kg > 0 ? kg : null,
    confidence: ['high', 'medium', 'low'].includes(r.confidence) ? r.confidence : 'low',
    notes: String(r.notes ?? '').trim().slice(0, 200),
  };
}

/**
 * לאיזה חומר שייכת המדבקה: ברקוד זהה → מק״ט זהה (ראשי או נוסף) → שם דומה.
 * @returns {{ material: object|null, reason: string, sure: boolean }}
 */
export function matchLabelToMaterial(label = {}, materials = []) {
  const code = sanitizeBarcode(label.barcode || '');
  if (code) {
    const key = code.toLocaleLowerCase('he');
    const byBarcode = materials.find((m) => getMaterialBarcodes(m).some((c) => c.toLocaleLowerCase('he') === key)
      || sanitizeSkuVariants(m.skuVariants).some((v) => String(v.barcode || '').toLocaleLowerCase('he') === key));
    if (byBarcode) return { material: byBarcode, reason: 'ברקוד זהה', sure: true };
  }
  const sku = normalizeSku(label.sku);
  if (sku) {
    const bySku = materials.find((m) => normalizeSku(m.sku) === sku
      || sanitizeSkuVariants(m.skuVariants).some((v) => normalizeSku(v.sku) === sku));
    if (bySku) return { material: bySku, reason: 'מק״ט זהה', sure: true };
  }
  if (label.productName) {
    const hits = suggestMaterialMatches({ name: label.productName, sku: label.sku }, materials, { limit: 1, minScore: 60 });
    if (hits[0]) return { material: hits[0].material, reason: hits[0].reason, sure: hits[0].score >= 90 };
  }
  return { material: null, reason: '', sure: false };
}

/** כמות ברירת מחדל לקליטה: אריזה אחת (בק״ג אם ידוע) */
export function defaultLabelReceiveQty(label = {}, material = null) {
  const kg = label.packageWeightKg
    || (Number(material?.packageWeightGrams) > 0 ? Number(material.packageWeightGrams) / 1000 : null)
    || extractPackageKgFromName(label.productName || material?.name || '');
  return kg ? { qty: kg, unit: 'ק"ג' } : { qty: 1, unit: material?.unit || "יח'" };
}

/** ניסיון לפענח ברקוד מתמונה (מהיר, בלי AI). לא חובה — נכשל בשקט. */
export async function decodeBarcodeFromFile(file) {
  if (!file) return '';
  try {
    if ('BarcodeDetector' in window && typeof createImageBitmap === 'function') {
      const formats = await window.BarcodeDetector.getSupportedFormats();
      const detector = new window.BarcodeDetector({ formats });
      const bmp = await createImageBitmap(file);
      const hits = await detector.detect(bmp);
      if (hits?.[0]?.rawValue) return String(hits[0].rawValue).trim();
    }
  } catch { /* fallback below */ }
  let url = '';
  try {
    const { loadZXing } = await import('./barcode-scan.js?v=614');
    const ZXing = await loadZXing();
    const reader = new ZXing.BrowserMultiFormatReader();
    url = URL.createObjectURL(file);
    const res = await reader.decodeFromImageUrl(url);
    return String(res?.text || res?.getText?.() || '').trim();
  } catch {
    return '';
  } finally {
    if (url) URL.revokeObjectURL(url);
  }
}

async function parseLabelViaServer(part, catalog) {
  const { resolveSupabaseUserAccessToken } = await import('./supabase-backup.js?v=614');
  const accessToken = await resolveSupabaseUserAccessToken();
  const res = await fetch(PARSE_LABEL_PATH, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
    },
    body: JSON.stringify({
      mode: 'label',
      files: [{ mimeType: part.mimeType, dataUrl: part.dataUrl, name: part.name }],
      catalog,
    }),
  });
  if (res.status === 404 || res.status === 501) {
    const err = new Error('no-server');
    err.code = 'no-server';
    throw err;
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || 'קריאת המדבקה נכשלה');
    err.code = data.code || 'server';
    throw err;
  }
  return data.label || {};
}

/** קריאת מדבקה ב-AI: שרת, ואם אין — מפתח Gemini מקומי */
export async function parseLabelImage(file, { materials = [], onStatus } = {}) {
  const ai = await import('./invoice-ai.js?v=614');
  const part = await ai.compressInvoiceFile(file, { maxEdge: 1600, quality: 0.8 });
  const catalog = {
    materials: (materials || []).slice(0, 250).map((m) => ({ id: m.id, name: m.name, sku: m.sku || '' })),
  };
  try {
    return normalizeLabelResult(await parseLabelViaServer(part, catalog));
  } catch (serverErr) {
    const key = await ai.getInvoiceAiKey();
    if (!key) throw serverErr.code === 'no-server' ? new Error('אין שירות AI זמין לקריאת מדבקה') : serverErr;
    const base64 = String(part.dataUrl || '').split(',')[1] || '';
    const body = {
      contents: [{
        role: 'user',
        parts: [
          { text: labelParsePrompt() },
          { text: `חומרים קיימים לעזרה:\n${JSON.stringify(catalog).slice(0, 8000)}` },
          { inline_data: { mime_type: part.mimeType, data: base64 } },
        ],
      }],
      generationConfig: { responseMimeType: 'application/json' },
    };
    return normalizeLabelResult(await ai.generateGeminiInvoiceJson(key, body, { onStatus }));
  }
}

/**
 * מדבקה אחת: קודם ברקוד מהתמונה (מהיר), ואז AI ל-lot ותוקף.
 * אם ה-AI נכשל אבל יש ברקוד — עדיין משייכים.
 */
export async function readLabel(file, { materials = [] } = {}) {
  const [barcode, aiResult] = await Promise.all([
    decodeBarcodeFromFile(file),
    parseLabelImage(file, { materials }).catch((err) => ({ error: err.message || 'קריאה נכשלה' })),
  ]);
  const label = aiResult?.error ? normalizeLabelResult({}) : aiResult;
  if (barcode) label.barcode = sanitizeBarcode(barcode) || label.barcode;
  const match = matchLabelToMaterial(label, materials);
  return { label, match, error: aiResult?.error || '', barcodeFromImage: barcode || '' };
}
