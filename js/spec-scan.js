/**
 * סריקת מפרט חומר גלם (AI) — PDF, תמונה/צילום, Word, אקסל.
 * אותו שרת כמו סריקת חשבוניות (mode='spec'); אם אין שרת — מפתח Gemini מקומי.
 * התוצאה לא נשמרת כאן: המשתמש בודק ומאשר בפרופיל המק״ט (saveMaterialSkuSpec).
 */
import {
  PRODUCT_ALLERGENS, sanitizeProductAllergenIds, inferAllergensFromName, sanitizeSkuVariants,
  MATERIAL_SPEC_TEXTS, sanitizeSpecNutrition, getMaterialBarcodes,
} from './kitchen-db.js?v=790';
import { scoreMaterialMatch } from './invoice-match.js?v=790';

export const PARSE_SPEC_PATH = '/api/parse-invoice';
export const SPEC_FILE_ACCEPT = 'image/*,application/pdf,.pdf,.doc,.docx,.xls,.xlsx,.csv,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv';

/** חייב להיות זהה ל-SPEC_PROMPT ב-api/parse-invoice.js */
export function specParsePrompt() {
  return `אתה קורא «מפרט מוצר» (מפרט טכני / Product Specification / תעודת מוצר) של חומר גלם שמגיע מספק למאפייה.
המפרט יכול להיות בעברית או בשפה אחרת, ב-PDF, תמונה, Word או אקסל. התשובה תמיד בעברית: אם המפרט בשפה אחרת — תרגם.
חלץ JSON בלבד, בלי markdown:
{"language":"he|en|...","productName":"","productNameOriginal":"","legalName":"","sku":"","barcode":"","manufacturer":"","contains":[],"mayContain":[],"ingredients":"","ingredientsOriginal":"","kosher":"","diet":"","gmo":"","origin":"","storage":"","storageOpened":"","shelfLife":"","microbiology":"","nutrition":{"energyKcal":null,"fat":null,"saturatedFat":null,"carbs":null,"sugars":null,"fiber":null,"protein":null,"sodiumMg":null,"saltG":null},"specDate":"YYYY-MM-DD","specVersion":"","confidence":"high|medium|low","notes":""}
contains = אלרגנים שהמוצר מכיל (Contains / מכיל / מרכיבים אלרגניים).
mayContain = אלרגנים שהמוצר עלול להכיל (May contain / Traces of / עלול להכיל / עקבות / מיוצר במפעל שמייצר גם / קו ייצור משותף).
ערכים מותרים בלבד ל-contains ול-mayContain:
gluten (גלוטן, חיטה, שעורה, שיפון, שיבולת שועל), milk (חלב, לקטוז, חמאה, אבקת חלב), eggs (ביצים), peanuts (בוטנים), tree_nuts (אגוזים: שקדים, לוז, קשיו, פקאן, פיסטוק, מלך וכו'), sesame (שומשום), soy (סויה), mustard (חרדל), celery (סלרי), lupin (תורמוס), fish (דגים), crustaceans (סרטנאים), molluscs (רכיכות), sulphites (סולפיטים, גופרית דו-חמצנית).
חשוב:
- אם המפרט כותב במפורש «לא מכיל» / «free from» / «—» ליד אלרגן — אל תכניס אותו.
- אלרגן שמופיע גם במכיל וגם בעלול להכיל — רק ב-contains.
- ingredients: כל הרכיבים בעברית, בשורה אחת, באותו סדר כמו במפרט. רכיב שמורכב מכמה רכיבים — הפירוט שלו בסוגריים. אחוזים ומספרי E — רק אם כתובים.
- אם המפרט לא בעברית: ingredientsOriginal ו-productNameOriginal = הטקסט המקורי בדיוק כפי שכתוב. בעברית — מחרוזת ריקה.
- legalName: השם החוקי / תיאור המוצר (למשל «שוקולד מריר 55% מוצקי קקאו»), אם כתוב.
- kosher: גוף הכשרות וסוג (פרווה/חלבי) כפי שכתוב.
- diet: צמחוני / טבעוני / לא מתאים, רק אם כתוב. gmo: מה שכתוב על הנדסה גנטית.
- shelfLife: חיי מדף כפי שכתוב (למשל «12 חודשים»). storage: תנאי אחסון. storageOpened: אחסון ותוקף אחרי פתיחה.
- microbiology: ערכי בדיקות מיקרוביולוגיה בשורה אחת (למשל «ספירה כללית עד 10,000; סלמונלה: שלילי ב-25 ג׳»).
- nutrition: מספרים ל-100 גרם או 100 מ״ל בלבד. אם הטבלה היא למנה ולא ל-100 — השאר null וכתוב ב-notes. מה שלא כתוב = null.
- specDate: תאריך המפרט/הגרסה אם מופיע. specVersion: מספר גרסה / מהדורה. אחרת מחרוזת ריקה.
- sku: מק״ט/קוד פריט של הספק אם כתוב. barcode: ספרות הברקוד אם כתובות.
- אם יש במסמך כמה מוצרים — קרא רק את הראשון, וכתוב ב-notes שיש עוד.
- אל תמציא. שדה שלא כתוב — מחרוזת ריקה או מערך ריק. ציין ב-notes מה לא היה ברור.`;
}

const ENGLISH_ALLERGEN_HINTS = {
  gluten: ['gluten', 'wheat', 'barley', 'rye', 'oat', 'spelt'],
  milk: ['milk', 'dairy', 'lactose', 'butter', 'cream', 'cheese', 'whey', 'casein'],
  eggs: ['egg'],
  peanuts: ['peanut', 'groundnut'],
  tree_nuts: ['tree nut', 'nuts', 'almond', 'hazelnut', 'cashew', 'pecan', 'pistachio', 'walnut', 'macadamia'],
  sesame: ['sesame'],
  soy: ['soy', 'soya'],
  mustard: ['mustard'],
  celery: ['celery'],
  lupin: ['lupin', 'lupine'],
  fish: ['fish'],
  crustaceans: ['crustacean', 'shrimp', 'crab', 'lobster'],
  molluscs: ['mollusc', 'mollusk'],
  sulphites: ['sulphite', 'sulfite', 'sulphur dioxide', 'sulfur dioxide'],
};

/** רשימת אלרגנים מה-AI (מזהים / מילים בעברית או באנגלית) → מזהי האפליקציה */
export function normalizeSpecAllergenList(raw) {
  const list = Array.isArray(raw) ? raw : (raw ? String(raw).split(/[,;،\n]+/) : []);
  const allowed = new Set(PRODUCT_ALLERGENS.map((a) => a.id));
  const out = new Set();
  for (const item of list) {
    const t = String(item || '').trim();
    if (!t) continue;
    const low = t.toLowerCase().replace(/[\s-]+/g, '_');
    if (allowed.has(low)) { out.add(low); continue; }
    for (const id of inferAllergensFromName(t)) out.add(id);
    const lower = t.toLowerCase();
    for (const [id, hints] of Object.entries(ENGLISH_ALLERGEN_HINTS)) {
      // תחילת מילה בלבד: oat לא בתוך goat, nuts לא בתוך peanuts
      if (hints.some((h) => new RegExp(`(^|[^a-z])${h}`).test(lower))) out.add(id);
    }
  }
  return PRODUCT_ALLERGENS.map((a) => a.id).filter((id) => out.has(id));
}

function cleanText(v, max) {
  return String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

/** תוצאת AI → טיוטת מפרט לבדיקה (עוד לא מאושרת) */
export function normalizeSpecResult(raw = {}, { fileName = '' } = {}) {
  const contains = sanitizeProductAllergenIds(normalizeSpecAllergenList(raw.contains ?? raw.allergens));
  const containSet = new Set(contains);
  const mayContain = normalizeSpecAllergenList(raw.mayContain ?? raw.may_contain).filter((id) => !containSet.has(id));
  const d = String(raw.specDate ?? '').trim().slice(0, 10);
  const conf = String(raw.confidence || '').trim();
  const t = (key, max) => cleanText(raw[key], max);
  const language = t('language', 10).toLowerCase();
  const foreign = !!language && !/^(he|iw|heb|עברית)/.test(language);
  return {
    contains,
    mayContain,
    productName: t('productName', 120),
    specSku: cleanText(raw.sku ?? raw.specSku, 40),
    barcode: String(raw.barcode ?? '').replace(/\D/g, '').slice(0, 20),
    ...Object.fromEntries(MATERIAL_SPEC_TEXTS.map(([key, max]) => [key, t(key, max)])),
    // המקור נשמר רק כשתורגם
    productNameOriginal: foreign ? t('productNameOriginal', 120) : '',
    ingredientsOriginal: foreign ? t('ingredientsOriginal', 1500) : '',
    nutrition: sanitizeSpecNutrition(raw.nutrition),
    specDate: /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : '',
    confidence: ['high', 'medium', 'low'].includes(conf) ? conf : '',
    notes: cleanText(raw.notes, 300),
    fileName: cleanText(fileName, 120),
    scannedAt: new Date().toISOString(),
  };
}

const skuKey = (v) => String(v || '').replace(/[\s-]/g, '').toLowerCase();

/** כל שורות המק״ט שאפשר לשייך אליהן מפרט (index כמו ב-saveMaterialSkuSpec: ‎-1 = הראשית) */
export function specTargets(materials = []) {
  return materials.filter((m) => !m.packagingKind).flatMap((m) => [
    { material: m, index: -1, sku: String(m.sku || '').trim(), spec: m.spec || null },
    ...sanitizeSkuVariants(m.skuVariants).map((v, index) => ({ material: m, index, sku: v.sku || '', spec: v.spec || null })),
  ]);
}

/**
 * שיוך מפרט לשורת מק״ט: מק״ט זהה → ברקוד → הצעה לפי השם.
 * by: 'sku' | 'barcode' = בטוח; 'check' = אותו מק״ט בכמה חומרים; 'name' = הצעה בלבד; '' = לא נמצא.
 */
export function matchSpecTarget(draft, materials = []) {
  const targets = specTargets(materials);
  const names = [draft?.productName, draft?.productNameOriginal, draft?.legalName].filter(Boolean);
  const score = (m) => Math.max(0, ...names.map((name) => scoreMaterialMatch({ name }, m).score));
  const best = (list) => [...list].sort((a, b) => score(b.material) - score(a.material))[0];
  const key = skuKey(draft?.specSku);
  const bySku = key ? targets.filter((t) => skuKey(t.sku) === key) : [];
  if (bySku.length) return { target: best(bySku), by: bySku.length === 1 ? 'sku' : 'check' };
  const byCode = draft?.barcode
    ? targets.filter((t) => t.index === -1 && getMaterialBarcodes(t.material).map(String).includes(draft.barcode)) : [];
  if (byCode.length) return { target: best(byCode), by: byCode.length === 1 ? 'barcode' : 'check' };
  const hit = best(targets.filter((t) => t.index === -1));
  return hit && score(hit.material) >= 60 ? { target: hit, by: 'name' } : { target: null, by: '' };
}

/** האם המק״ט שבמפרט שונה מהמק״ט של השורה (אזהרה בלבד) */
export function specSkuMismatch(specSku, lineSku) {
  const a = skuKey(specSku);
  const b = skuKey(lineSku);
  return !!(a && b && a !== b);
}

function fileKind(file) {
  const name = String(file?.name || '').toLowerCase();
  const type = String(file?.type || '').toLowerCase();
  if (type === 'application/pdf' || name.endsWith('.pdf')) return 'pdf';
  if (type.startsWith('image/') || /\.(jpe?g|png|heic|heif|webp|gif)$/.test(name)) return 'image';
  if (name.endsWith('.docx') || type.includes('wordprocessingml')) return 'docx';
  if (name.endsWith('.doc') || type === 'application/msword') return 'doc';
  if (/\.(xlsx|xls|csv)$/.test(name) || type.includes('spreadsheet') || type.includes('ms-excel') || type === 'text/csv') return 'sheet';
  return '';
}

/** קובץ → חלק לשליחה ל-AI: PDF/תמונה כ-dataUrl, Word/אקסל כטקסט */
export async function prepareSpecFile(file) {
  const kind = fileKind(file);
  if (kind === 'pdf' || kind === 'image') {
    const ai = await import('./invoice-ai.js?v=790');
    // מפרט = טקסט קטן וצפוף → רזולוציה גבוהה יותר מחשבונית
    return ai.compressInvoiceFile(file, { maxEdge: 2200, quality: 0.85 });
  }
  if (kind === 'docx') {
    const { extractTextFromDocx } = await import('./recipe-import.js?v=790');
    const text = String(await extractTextFromDocx(await file.arrayBuffer()) || '').trim();
    if (!text) throw new Error('לא נמצא טקסט בקובץ ה-Word');
    return { mimeType: 'text/plain', text: text.slice(0, 20000), name: file.name };
  }
  if (kind === 'sheet') {
    const { loadXLSX } = await import('./xlsx-loader.js?v=790');
    const XLSX = await loadXLSX();
    const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
    const text = (wb.SheetNames || [])
      .map((n) => `גיליון ${n}:\n${XLSX.utils.sheet_to_csv(wb.Sheets[n])}`)
      .join('\n\n')
      .trim();
    if (!text) throw new Error('הקובץ ריק');
    return { mimeType: 'text/plain', text: text.slice(0, 20000), name: file.name };
  }
  if (kind === 'doc') throw new Error('קובץ Word ישן (.doc) לא נתמך. שמרו אותו כ-.docx או PDF ונסו שוב.');
  throw new Error('סוג קובץ לא נתמך. אפשר PDF, תמונה, Word (.docx) או אקסל.');
}

// מגבלת גודל הבקשה בשרת: 4.5MB, אחרי קידוד
const MAX_UPLOAD_CHARS = 4.2 * 1024 * 1024;

async function parseViaServer(part, { mode, resultKey, what, tooBig, catalog }) {
  if (String(part.dataUrl || '').length > MAX_UPLOAD_CHARS) throw new Error(`הקובץ גדול מדי (עד 3MB). ${tooBig}`);
  const { resolveSupabaseUserAccessToken } = await import('./supabase-backup.js?v=790');
  const accessToken = await resolveSupabaseUserAccessToken();
  const res = await fetch(PARSE_SPEC_PATH, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
    },
    body: JSON.stringify({ mode, files: [part], ...(catalog ? { catalog } : {}) }),
  });
  if (res.status === 404 || res.status === 501) {
    const err = new Error('no-server');
    err.code = 'no-server';
    throw err;
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `קריאת ${what} נכשלה`);
    err.code = data.code || 'server';
    throw err;
  }
  return data[resultKey] || {};
}

/** קובץ → JSON מה-AI. שרת, ואם אין — מפתח Gemini מקומי (כמו בסריקת חשבונית). משמש למפרטים ולמתכונים */
export async function parseDocumentWithAi(file, opts) {
  const { what, prompt, catalog, onStatus } = opts;
  if (!file) throw new Error('לא נבחר קובץ');
  onStatus?.('מכין את הקובץ...');
  const part = await prepareSpecFile(file);
  onStatus?.(`קורא את ${what}...`);
  try {
    return await parseViaServer(part, opts);
  } catch (serverErr) {
    const ai = await import('./invoice-ai.js?v=790');
    const key = await ai.getInvoiceAiKey();
    if (!key) throw serverErr.code === 'no-server' ? new Error(`אין שירות AI זמין לקריאת ${what}`) : serverErr;
    onStatus?.('השרת לא זמין, מנסה מהמכשיר...');
    const filePart = part.text
      ? { text: part.text }
      : { inline_data: { mime_type: part.mimeType, data: String(part.dataUrl || '').split(',')[1] || '' } };
    const body = {
      contents: [{ role: 'user', parts: [
        { text: prompt },
        ...(catalog ? [{ text: `קטלוג מקומי לעזרה:\n${JSON.stringify(catalog).slice(0, 12000)}` }] : []),
        filePart,
      ] }],
      generationConfig: { responseMimeType: 'application/json' },
    };
    return ai.generateGeminiInvoiceJson(key, body, { onStatus });
  }
}

/** קובץ מפרט → טיוטה לבדיקה */
export async function parseSpecFile(file, { onStatus } = {}) {
  const raw = await parseDocumentWithAi(file, {
    mode: 'spec', resultKey: 'spec', what: 'המפרט', tooBig: 'אפשר לצלם את העמוד עם הרכיבים והאלרגנים.', prompt: specParsePrompt(), onStatus,
  });
  return normalizeSpecResult(raw, { fileName: file.name });
}
