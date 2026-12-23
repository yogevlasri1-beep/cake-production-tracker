/**
 * אוגדן — כל המוצרים והנהלים במקום אחד, לקריאה בלבד.
 * לא רושם כלום: מוצר נקרא מ«כל הפרטים», נוהל מ«נהלי עבודה». עריכה — רק במקום המקורי.
 */
import { db, getProductsCatalogLayout } from './db.js?v=760';
import {
  buildProductProfileCompleteness, formatRecipeBakingParamsLine, getBakingProfiles, getProductBakingProfileLink, getRecipe,
} from './kitchen-db.js?v=760';
import { withFlowPrep } from './process-materials.js?v=760';
import { loadWorkProcedures } from './work-procedures.js?v=760';

const has = (v) => !!String(v || '').trim();

/** מה חסר בדף המוצר (בלי כסף): הרכב, דרך הכנה, אפייה, אלרגנים, חיי מדף */
export function binderMissing({ product, components = [], recipes = [], bakingProfile = null, recipeBaking = false }) {
  const items = buildProductProfileCompleteness({ product, components, bakingProfile }).items;
  const done = (id) => items.find((i) => i.id === id)?.done;
  const missing = [];
  if (!done('composition')) missing.push('הרכב');
  // תוספת (מרגרינה) לא צריכה דרך הכנה משלה — היא חלק מהבצק
  const main = recipes.filter((r) => !r.parentRecipeId);
  if (main.some((r) => !(r.prepSteps || []).some(has) && !has(r.notes))) missing.push('דרך הכנה');
  if (!done('baking') && !recipeBaking) missing.push('אפייה');
  if (!done('allergens')) missing.push('אלרגנים');
  if (!done('shelf_life')) missing.push('חיי מדף');
  return missing;
}

export async function loadBinder() {
  const [layout, recipeRows, portionRows, profiles, { procedures }] = await Promise.all([
    getProductsCatalogLayout(),
    db.productRecipeComponents.toArray(),
    db.productPortionComponents.toArray(),
    getBakingProfiles(),
    loadWorkProcedures(),
  ]);
  const cats = [...layout.groups.flatMap((g) => g.categories), ...layout.ungrouped];
  const profileMap = new Map(profiles.map((p) => [p.id, p]));

  const recipeById = new Map();
  for (const id of new Set(recipeRows.map((c) => Number(c.recipeId)))) {
    const recipe = await getRecipe(id);
    if (!recipe) continue;
    recipeById.set(id, recipe);
    const parentId = Number(recipe.parentRecipeId) || 0;
    if (parentId && !recipeById.has(parentId)) {
      const parent = await getRecipe(parentId);
      if (parent) recipeById.set(parentId, parent);
    }
  }
  for (const r of await withFlowPrep([...recipeById.values()])) recipeById.set(Number(r.id), r);

  const groups = await Promise.all(cats.map(async (cat) => ({
    name: cat.name,
    products: await Promise.all((cat.products || []).filter((p) => p.active).map(async (product) => {
      const own = recipeRows.filter((c) => Number(c.productId) === Number(product.id)).map((c) => recipeById.get(Number(c.recipeId))).filter(Boolean);
      const recipes = [...new Set(own.flatMap((r) => [recipeById.get(Number(r.parentRecipeId)), r]).filter(Boolean))];
      const portions = portionRows.filter((c) => Number(c.productId) === Number(product.id));
      const link = await getProductBakingProfileLink(product.id);
      return {
        id: Number(product.id),
        name: product.name,
        missing: binderMissing({
          product,
          components: [...own.map(() => ({ kind: 'recipe' })), ...portions.map(() => ({ kind: 'portion' }))],
          recipes,
          bakingProfile: link?.profile || null,
          recipeBaking: recipes.some((r) => formatRecipeBakingParamsLine(r, profileMap)),
        }),
      };
    })),
  })));
  return { groups: groups.filter((g) => g.products.length), procedures };
}

/** חיפוש: כל המילים, בשם המוצר + הקטגוריה, או בנוהל (כולל הטקסט שלו) */
export function filterBinder({ groups, procedures }, query = '') {
  const words = String(query).trim().toLowerCase().split(/\s+/).filter(Boolean);
  const match = (text) => words.every((w) => text.toLowerCase().includes(w));
  return {
    groups: groups.map((g) => ({ ...g, products: g.products.filter((p) => match(`${p.name} ${g.name}`)) })).filter((g) => g.products.length),
    procedures: procedures.filter((p) => match(`${p.title} נוהל ${p.fields.procedureSummary}`)),
  };
}
