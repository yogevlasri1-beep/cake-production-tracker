/**
 * סריקת מפרט חומר גלם (AI) — PDF, תמונה/צילום, Word, אקסל.
 * אותו שרת כמו סריקת חשבוניות (mode='spec'); אם אין שרת — מפתח Gemini מקומי.
 * התוצאה לא נשמרת כאן: המשתמש בודק ומאשר בפרופיל המק״ט (saveMaterialSkuSpec).
 */
import { PRODUCT_ALLERGENS, sanitizeProductAllergenIds, inferAllergensFromName } from './kitchen-db.js?v=745';

export const PARSE_SPEC_PATH = '/api/parse-invoice';
export const SPEC_FILE_ACCEPT = 'image/*,application/pdf,.pdf,.doc,.docx,.xls,.xlsx,.csv,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv';

/** חייב להיות זהה ל-SPEC_PROMPT ב-api/parse-invoice.js */
export function specParsePrompt() {
  return `אתה קורא «מפרט מוצר» (מפרט טכני / Product Specification / תעודת מוצר) של חומר גלם שמגיע מספק למאפייה.
המפרט יכול להיות בעברית או באנגלית, ב-PDF, תמונה, Word או אקסל.
חלץ JSON בלבד, בלי markdown:
{"productName":"","sku":"","manufacturer":"","contains":[],"mayContain":[],"ingredients":"","kosher":"","origin":"","storage":"","shelfLife":"","specDate":"YYYY-MM-DD","confidence":"high|medium|low","notes":""}
contains = אלרגנים שהמוצר מכיל (Contains / מכיל / מרכיבים אלרגניים).
mayContain = אלרגנים שהמוצר עלול להכיל (May contain / Traces of / עלול להכיל / עקבות / מיוצר במפעל שמייצר גם / קו ייצור משותף).
ערכים מותרים בלבד ל-contains ול-mayContain:
gluten (גלוטן, חיטה, שעורה, שיפון, שיבולת שועל), milk (חלב, לקטוז, חמאה, אבקת חלב), eggs (ביצים), peanuts (בוטנים), tree_nuts (אגוזים: שקדים, לוז, קשיו, פקאן, פיסטוק, מלך וכו'), sesame (שומשום), soy (סויה), mustard (חרדל), celery (סלרי), lupin (תורמוס), fish (דגים), crustaceans (סרטנאים), molluscs (רכיכות), sulphites (סולפיטים, גופרית דו-חמצנית).
חשוב:
- אם המפרט כותב במפורש «לא מכיל» / «free from» / «—» ליד אלרגן — אל תכניס אותו.
- אלרגן שמופיע גם במכיל וגם בעלול להכיל — רק ב-contains.
- ingredients: רשימת הרכיבים כפי שכתובה, בשורה אחת.
- kosher: גוף הכשרות וסוג (פרווה/חלבי) כפי שכתוב.
- shelfLife: חיי מדף כפי שכתוב (למשל «12 חודשים»). storage: תנאי אחסון.
- specDate: תאריך המפרט/הגרסה אם מופיע. אחרת מחרוזת ריקה.
- sku: מק״ט/קוד פריט של הספק אם כתוב.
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
  return {
    contains,
    mayContain,
    productName: cleanText(raw.productName, 120),
    specSku: cleanText(raw.sku ?? raw.specSku, 40),
    manufacturer: cleanText(raw.manufacturer, 120),
    ingredients: cleanText(raw.ingredients, 1500),
    kosher: cleanText(raw.kosher, 120),
    origin: cleanText(raw.origin, 80),
    storage: cleanText(raw.storage, 200),
    shelfLife: cleanText(raw.shelfLife, 80),
    specDate: /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : '',
    confidence: ['high', 'medium', 'low'].includes(conf) ? conf : '',
    notes: cleanText(raw.notes, 300),
    fileName: cleanText(fileName, 120),
    scannedAt: new Date().toISOString(),
  };
}

/** האם המק״ט שבמפרט שונה מהמק״ט של השורה (אזהרה בלבד) */
export function specSkuMismatch(specSku, lineSku) {
  const a = String(specSku || '').replace(/[\s-]/g, '').toLowerCase();
  const b = String(lineSku || '').replace(/[\s-]/g, '').toLowerCase();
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
    const ai = await import('./invoice-ai.js?v=745');
    // מפרט = טקסט קטן וצפוף → רזולוציה גבוהה יותר מחשבונית
    return ai.compressInvoiceFile(file, { maxEdge: 2200, quality: 0.85 });
  }
  if (kind === 'docx') {
    const { extractTextFromDocx } = await import('./recipe-import.js?v=745');
    const text = String(await extractTextFromDocx(await file.arrayBuffer()) || '').trim();
    if (!text) throw new Error('לא נמצא טקסט בקובץ ה-Word');
    return { mimeType: 'text/plain', text: text.slice(0, 20000), name: file.name };
  }
  if (kind === 'sheet') {
    const { loadXLSX } = await import('./xlsx-loader.js?v=745');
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

async function parseViaServer(part) {
  const { resolveSupabaseUserAccessToken } = await import('./supabase-backup.js?v=745');
  const accessToken = await resolveSupabaseUserAccessToken();
  const res = await fetch(PARSE_SPEC_PATH, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
    },
    body: JSON.stringify({ mode: 'spec', files: [part] }),
  });
  if (res.status === 404 || res.status === 501) {
    const err = new Error('no-server');
    err.code = 'no-server';
    throw err;
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || 'קריאת המפרט נכשלה');
    err.code = data.code || 'server';
    throw err;
  }
  return data.spec || {};
}

/** קובץ מפרט → טיוטה לבדיקה. שרת, ואם אין — מפתח Gemini מקומי (כמו בסריקת חשבונית). */
export async function parseSpecFile(file, { onStatus } = {}) {
  if (!file) throw new Error('לא נבחר קובץ');
  onStatus?.('מכין את הקובץ...');
  const part = await prepareSpecFile(file);
  onStatus?.('קורא את המפרט...');
  try {
    return normalizeSpecResult(await parseViaServer(part), { fileName: file.name });
  } catch (serverErr) {
    const ai = await import('./invoice-ai.js?v=745');
    const key = await ai.getInvoiceAiKey();
    if (!key) throw serverErr.code === 'no-server' ? new Error('אין שירות AI זמין לקריאת המפרט') : serverErr;
    onStatus?.('השרת לא זמין, מנסה מהמכשיר...');
    const filePart = part.text
      ? { text: part.text }
      : { inline_data: { mime_type: part.mimeType, data: String(part.dataUrl || '').split(',')[1] || '' } };
    const body = {
      contents: [{ role: 'user', parts: [{ text: specParsePrompt() }, filePart] }],
      generationConfig: { responseMimeType: 'application/json' },
    };
    return normalizeSpecResult(await ai.generateGeminiInvoiceJson(key, body, { onStatus }), { fileName: file.name });
  }
}
