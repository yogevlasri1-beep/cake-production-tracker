/**
 * מפרט מוצר: רשימת רכיבים מהכבד לקל, לפי המתכונים והמפרטים של חומרי הגלם.
 * קריאה בלבד — לא משנה מתכון, הרכב או חומר. *...* מסמן אלרגן להדגשה.
 */
import {
  buildMaterialsByNameKey, resolveRecipeIngredientMaterial, normalizeRecipeUnitKind, getMaterialSkuLines,
  sanitizeProductAllergenIds, inferAllergensFromName, computeProductCompositionCostTotals, getRawMaterials,
} from './kitchen-db.js?v=762';
import { escapeHtml } from './utils.js?v=762';

const clean = (s) => String(s ?? '').replace(/\*/g, '').replace(/\s+/g, ' ').trim();
const plain = (s) => clean(s).replace(/["״'׳.]/g, '').toLowerCase();

/** מדגיש כל רכיב בטקסט ששמו מזוהה כאלרגן */
export function markAllergens(text) {
  return clean(text).split(/([,;()[\]:])/).map((part) => {
    const word = part.trim();
    return word && inferAllergensFromName(word).length ? part.replace(word, `*${word}*`) : part;
  }).join('');
}

/** lines: [{ name, grams, rawMaterialId?, priceSource? }] */
export function buildIngredientSpec(lines = [], materials = []) {
  const lookup = { matById: new Map(materials.map((m) => [Number(m.id), m])), byNameKey: buildMaterialsByNameKey(materials) };
  const rows = new Map();
  for (const line of lines) {
    const { mat } = resolveRecipeIngredientMaterial(line, lookup);
    const name = clean(mat?.name || line.name);
    if (!name) continue;
    const row = rows.get(plain(name)) || { name, mat, grams: 0 };
    row.grams += Number(line.grams) || 0;
    rows.set(plain(name), row);
  }
  // חומר בלי משקל ידוע נשאר בסוף, כי אי אפשר לדעת את מקומו
  const sorted = [...rows.values()].sort((a, b) => b.grams - a.grams);
  const missingSpec = [];
  const text = sorted.map(({ name, mat }) => {
    const sub = clean(mat ? getMaterialSkuLines(mat).map((l) => l.spec?.ingredients).find(Boolean) : '').replace(/[.\s]+$/, '');
    if (!sub) missingSpec.push(name);
    const own = sanitizeProductAllergenIds(mat?.allergens).length || (!mat?.allergensReviewedAt && inferAllergensFromName(name).length);
    const label = own ? `*${name}*` : name;
    return sub && plain(sub) !== plain(name) ? `${label} (${markAllergens(sub)})` : label;
  }).join(', ');
  return { text, missingSpec, noWeight: sorted.filter((r) => !(r.grams > 0)).map((r) => r.name), count: sorted.length };
}

/** משקל בלי עיגול — גם קורט מלח נשאר במקום הנכון. ליטר נחשב כק״ג, כמו בשאר האפליקציה */
export function ingredientGrams(ing) {
  const q = Number(ing?.quantity);
  if (!(q > 0)) return 0;
  return (ing.unitKind || normalizeRecipeUnitKind(ing.unit)) === 'g' ? q : q * 1000;
}

export function compositionLines(components = []) {
  return components.flatMap((c) => (c.kind === 'portion'
    ? [{ name: c.material?.name, rawMaterialId: c.material?.id, priceSource: 'supplier', grams: c.effectiveWeightGrams }]
    : (c.scaledIngredients || []).map((ing) => ({
      ...ing, grams: ingredientGrams(ing) * (c.recipeTotalGrams > 0 && c.effectiveWeightGrams > 0 ? c.effectiveWeightGrams / c.recipeTotalGrams : 1),
    }))));
}

export async function productIngredientSpec(productId, materials = null) {
  const { components } = await computeProductCompositionCostTotals(productId);
  return buildIngredientSpec(compositionLines(components), materials || await getRawMaterials());
}

/** טקסט הרכיבים ל-HTML, אלרגנים מודגשים */
export function ingredientSpecHTML(text) {
  return escapeHtml(text).replace(/\*([^*]+)\*/g, '<b>$1</b>');
}
