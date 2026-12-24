/**
 * סריקת מתכונים (AI) — PDF, תמונה/צילום, Word, אקסל. בקובץ אחד יכולים להיות כמה מתכונים.
 * אותו שרת כמו סריקת מפרטים (mode='recipe'). שום דבר לא נשמר כאן בלי saveScannedRecipe.
 * שורת מתכון מתחברת לחומר גלם לפי השם שלו, כמו בכל האפליקציה, ולכן אחרי השיוך נשמר שם החומר מהספקים.
 */
import {
  RECIPE_PROCESS_FIELDS, normalizeMaterialKey, getMaterialSynonyms, sanitizeProcessParams, sanitizePrepSteps,
  findOrCreateImportMaterialsCategory, ensureRawMaterialByName, findRecipeByImportName,
  addRecipe, addRecipeIngredient, updateRecipe, deleteRecipe,
} from './kitchen-db.js?v=783';
import { suggestMaterialMatches } from './invoice-match.js?v=783';
import { ValidationError, sanitizeName, sanitizeRecipeQuantity } from './validators.js?v=783';

/** חייב להיות זהה ל-RECIPE_PROMPT ב-api/parse-invoice.js */
export function recipeParsePrompt() {
  return `אתה קורא מתכונים של מאפייה וקונדיטוריה: קובץ מודפס, טבלה, צילום או כתב יד. התשובה תמיד בעברית: אם המתכון בשפה אחרת — תרגם.
חלץ JSON בלבד, בלי markdown:
{"recipes":[{"title":"","category":"","ingredients":[{"name":"","quantity":null,"unit":"kg|g|l|ml|other","unitText":"","material":""}],"writtenTotalKg":null,"steps":[],"notes":"","portionWeightGrams":null,"params":{"mixMinutes":null,"mixSlowMinutes":null,"mixFastMinutes":null,"doughTempC":null,"restMinutes":null,"proofMinutes":null,"proofTempC":null,"proofHumidity":null,"bakeLossPct":null},"bake":{"tempC":null,"minutes":null,"steamSeconds":null},"unclear":""}]}
חשוב:
- אם יש במסמך כמה מתכונים — החזר את כולם, כל אחד בנפרד. חלק עם רשימת חומרים משלו (בצק, מלית, ציפוי) הוא מתכון נפרד, עם שם ברור.
- ingredients: שורה לכל חומר, באותו סדר כמו במתכון. אל תדלג ואל תמציא. שורת סה״כ היא לא חומר: היא נכנסת ל-writtenTotalKg בק״ג.
- name: שם החומר בדיוק כמו שכתוב (מתורגם לעברית אם צריך), בלי הכמות ובלי היחידה.
- quantity: מספר בלבד. שבר הופך לעשרוני (חצי = 0.5). אל תמיר בין יחידות ואל תחשב. כמות לא קריאה או לא כתובה = null.
- unit: רק אם כתוב ק״ג, גרם, ליטר או מ״ל. כל דבר אחר (יחידות, כפות, כוסות, אחוזים) = other, והיחידה כפי שכתובה נכנסת ל-unitText.
- אם יש כמה עמודות כמות (כמה גדלים) — קח את העמודה הראשונה וכתוב ב-unclear אילו עמודות יש עוד.
- material: אם בקטלוג המקומי (materials) יש חומר שהוא אותו דבר — השם שלו בדיוק כמו בקטלוג. אם לא בטוח — מחרוזת ריקה.
- category: אם אחת מ-recipeCategories בקטלוג מתאימה — העתק אותה בדיוק. אחרת מחרוזת ריקה.
- steps: שלבי ההכנה לפי הסדר, כל שלב בנפרד, בלי מספור. notes: כל מה שכתוב ולא נכנס למקום אחר.
- portionWeightGrams: משקל יחידה / כדור / תבנית בגרם, רק אם כתוב.
- params: זמני לישה, מנוחה והתפחה בדקות, טמפרטורות במעלות. bake: אפייה. רק מה שכתוב, אחרת null.
- unclear: מה לא היה קריא או לא ברור, במילים פשוטות. אם הכול ברור — מחרוזת ריקה.`;
}

const text = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

function num(v) {
  if (v === '' || v == null) return null;
  const n = Number(String(v).trim().replace(/^(\d+),(\d{1,2})$/, '$1.$2').replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
}

/** כמות ויחידה מה-AI. יחידה שהאפליקציה לא מכירה נשארת ריקה, כדי שלא תישמר בטעות כק״ג */
function readAmount(raw) {
  const q = num(raw.quantity);
  const unit = String(raw.unit || '').trim().toLowerCase();
  const quantity = q > 0 ? q : null;
  if (unit === 'ml') return { quantity: quantity && quantity / 1000, unitKind: 'l', unitText: '' };
  if (['kg', 'g', 'l'].includes(unit)) return { quantity, unitKind: unit, unitText: '' };
  return { quantity, unitKind: '', unitText: text(raw.unitText || (unit === 'other' ? '' : unit), 30) };
}

/** חומרי גלם לשיוך: שורה אחת לכל שם, בלי אריזות */
export function scanMaterials(materials = []) {
  const byKey = new Map();
  for (const m of materials) {
    const key = normalizeMaterialKey(m.name);
    if (key && !m.packagingKind && !byKey.has(key)) byKey.set(key, m);
  }
  return [...byKey.values()];
}

/** אותו שם או כינוי → משויך. שם דומה → הצעות, והמשתמש מחליט. אין דומה → חומר חדש */
export function matchScanLine(name, materials, aiName = '') {
  const key = normalizeMaterialKey(name);
  const same = materials.find((m) => normalizeMaterialKey(m.name) === key)
    || materials.find((m) => getMaterialSynonyms(m).some((s) => normalizeMaterialKey(s) === key));
  if (same) return { state: 'same', link: same.name, suggest: [] };
  const ai = materials.find((m) => aiName && normalizeMaterialKey(m.name) === normalizeMaterialKey(aiName));
  const near = suggestMaterialMatches({ name }, materials, { limit: 4, minScore: 55 }).map((h) => h.material.name);
  const suggest = [...new Set([ai?.name, ...near].filter(Boolean))].slice(0, 4);
  return { state: suggest.length ? 'check' : 'new', link: '', suggest };
}

/** תשובת ה-AI → טיוטות לבדיקה. categories: [{ id, path }] */
export function normalizeRecipeScan(raw = {}, { materials = [], categories = [] } = {}) {
  const list = Array.isArray(raw) ? raw : (Array.isArray(raw.recipes) ? raw.recipes : []);
  const mats = scanMaterials(materials);
  return list.map((r) => {
    const ingredients = (Array.isArray(r?.ingredients) ? r.ingredients : []).map((ing) => {
      const name = text(ing?.name, 80);
      return name && { name, ...readAmount(ing), ...matchScanLine(name, mats, text(ing.material, 80)) };
    }).filter(Boolean);
    const bake = r?.bake || {};
    const portion = num(r?.portionWeightGrams);
    return {
      title: text(r?.title, 80),
      categoryId: categories.find((c) => c.path === text(r?.category, 120))?.id || null,
      ingredients,
      writtenTotalKg: num(r?.writtenTotalKg) || null,
      steps: sanitizePrepSteps(r?.steps) || [],
      notes: String(r?.notes ?? '').trim().slice(0, 4000),
      portionKg: portion > 0 ? portion / 1000 : null,
      params: sanitizeProcessParams(r?.params) || {},
      bake: { tempC: num(bake.tempC), minutes: num(bake.minutes), steamSeconds: num(bake.steamSeconds) },
      unclear: text(r?.unclear, 400),
    };
  }).filter((d) => d.title || d.ingredients.length);
}

const lineName = (l) => l.link || l.name;
const TO_KG = { kg: 1, g: 0.001, l: 1 };
export const scanTotalKg = (d) => d.ingredients.reduce((n, l) => n + (Number(l.quantity) || 0) * (TO_KG[l.unitKind] || 0), 0);

/** הסכום של השורות לא תואם לסה״כ שכתוב במתכון — סימן לכמות שנקראה לא נכון */
export function scanTotalMismatch(d) {
  const sum = scanTotalKg(d);
  return !!(d.writtenTotalKg && Math.abs(sum - d.writtenTotalKg) > Math.max(0.05, d.writtenTotalKg * 0.01));
}

/** אותו חומר פעמיים → שורה אחת עם הכמות יחד (מתכון מחזיק כל חומר פעם אחת) */
export function mergeScanLines(lines) {
  const out = new Map();
  for (const l of lines) {
    const key = normalizeMaterialKey(lineName(l));
    const prev = out.get(key);
    if (!prev) { out.set(key, { ...l, name: lineName(l), quantity: Number(l.quantity) }); continue; }
    if (prev.unitKind !== l.unitKind) {
      if (prev.unitKind === 'l' || l.unitKind === 'l') throw new ValidationError(`«${lineName(l)}» מופיע פעמיים, פעם בליטר ופעם במשקל. תקן לאותה יחידה.`);
      Object.assign(prev, { quantity: prev.quantity * TO_KG[prev.unitKind], unitKind: 'kg' });
    }
    prev.quantity = sanitizeRecipeQuantity(prev.quantity + Number(l.quantity) * (prev.unitKind === l.unitKind ? 1 : TO_KG[l.unitKind]));
  }
  return [...out.values()];
}

/** מה עוד חסר לפני שמירה. ריק = אפשר לשמור */
export function scanProblems(d) {
  const out = [];
  if (!sanitizeName(d.title, 80)) out.push('חסר שם למתכון');
  if (!d.categoryId) out.push('לבחור קטגוריה');
  if (!d.ingredients.length) out.push('אין חומרי גלם');
  const check = d.ingredients.filter((l) => l.state === 'check').length;
  if (check) out.push(check === 1 ? 'חומר אחד מחכה לשיוך' : `${check} חומרים מחכים לשיוך`);
  const amount = d.ingredients.filter((l) => !l.unitKind || sanitizeRecipeQuantity(l.quantity) == null);
  if (amount.length) out.push(`חסרה כמות או יחידה: ${amount.map(lineName).join(', ')}`);
  if (!out.length) { try { mergeScanLines(d.ingredients); } catch (err) { out.push(err.message); } }
  return out;
}

/** שמירה: חומרים חדשים → מתכון → שורות. אם משהו נכשל באמצע, המתכון החלקי נמחק */
export async function saveScannedRecipe(d) {
  const [problem] = scanProblems(d);
  if (problem) throw new ValidationError(problem);
  if (await findRecipeByImportName(d.title)) throw new ValidationError(`כבר יש מתכון בשם «${d.title}». שנה את השם.`);
  const lines = mergeScanLines(d.ingredients);
  const fresh = lines.filter((l) => !l.link);
  if (fresh.length) {
    const supplierCategoryId = await findOrCreateImportMaterialsCategory();
    for (const l of fresh) await ensureRawMaterialByName(l.name, { supplierCategoryId, unit: l.unitKind === 'l' ? 'ליטר' : 'ק"ג' });
  }
  const { tempC, minutes, steamSeconds } = d.bake || {};
  const id = await addRecipe({
    categoryId: d.categoryId,
    name: d.title,
    notes: d.notes,
    portionWeightGrams: d.portionKg ? d.portionKg * 1000 : null,
    hasBaking: [tempC, minutes, steamSeconds].some((v) => Number(v) > 0),
    bakeTempC: tempC,
    bakeTimeMinutes: minutes,
    bakeSteamSeconds: steamSeconds,
  });
  try {
    for (const [i, l] of lines.entries()) {
      await addRecipeIngredient(id, { name: l.name, quantity: l.quantity, unitKind: l.unitKind, sortOrder: i + 1 });
    }
    const patch = {};
    if (d.steps?.length) patch.prepSteps = d.steps;
    if (sanitizeProcessParams(d.params)) patch.processParams = d.params;
    if (Object.keys(patch).length) await updateRecipe(id, patch);
  } catch (err) {
    await deleteRecipe(id);
    throw err;
  }
  return { id, newMaterials: fresh.length };
}

/** קובץ → טיוטות מתכונים לבדיקה */
export async function parseRecipeFile(file, { materials = [], categories = [], onStatus } = {}) {
  const { parseDocumentWithAi } = await import('./spec-scan.js?v=783');
  const raw = await parseDocumentWithAi(file, {
    mode: 'recipe',
    resultKey: 'recipe',
    what: 'המתכון',
    tooBig: 'אפשר לצלם את העמוד או לחלק את הקובץ.',
    prompt: recipeParsePrompt(),
    catalog: { recipeCategories: categories.map((c) => c.path), materials: scanMaterials(materials).map((m) => m.name) },
    onStatus,
  });
  const drafts = normalizeRecipeScan(raw, { materials, categories });
  if (!drafts.length) throw new Error('לא נמצא מתכון בקובץ');
  return drafts;
}

export { RECIPE_PROCESS_FIELDS };
