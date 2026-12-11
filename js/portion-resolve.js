/**
 * מנה שנרשמה בתזרים שומרת presetId / sourceRecipeId / sourceRawMaterialId — מספרים מקומיים
 * של המכשיר שרשם. במכשיר אחר אותו מספר יכול להצביע על מנה אחרת (הסנכרון לא מתרגם אותם
 * בתוך רשימות המנות). לכן: סומכים על מספר רק כשהשם תואם, ואחרת מוצאים לפי שם המנה.
 * חישוב טהור — בלי גישה למסד. בלי שינוי בדאטה.
 */

export function normPortionName(value) {
  return String(value || '').trim().toLocaleLowerCase('he').replace(/\s+/g, ' ');
}

function byId(list, id) {
  const n = Number(id);
  if (!n) return null;
  return (list || []).find((row) => Number(row?.id) === n) || null;
}

function pickPresetByName(presets, name, weight) {
  const n = normPortionName(name);
  if (!n) return null;
  const matches = (presets || []).filter((p) => normPortionName(p?.name) === n);
  if (!matches.length) return null;
  const w = Number(weight);
  return matches
    .map((p) => ({
      p,
      linked: p.sourceRecipeId || p.sourceRawMaterialId ? 1 : 0,
      diff: w > 0 && Number(p.weight) > 0 ? Math.abs(Number(p.weight) - w) : Infinity,
    }))
    .sort((a, b) => b.linked - a.linked || a.diff - b.diff || Number(a.p.id) - Number(b.p.id))[0].p;
}

/**
 * @param {object} entry — מנה מתוך runPortionLogs / portionBatches
 * @param {{ presets: Array, recipes: Array, materials: Array }} catalog
 * @returns {{ presetId: number|null, recipeId: number|null, rawMaterialId: number|null, weightKg: number|null, byName: boolean }}
 */
export function resolvePortionRefs(entry, { presets = [], recipes = [], materials = [] } = {}) {
  // בודקים שם מול מספר רק במנה שנרשמה מרשימת המנות (יש presetId). מנה ידנית עם מתכון — כמו פעם.
  const name = entry?.presetId ? normPortionName(entry?.name) : '';
  const idPreset = byId(presets, entry?.presetId);
  const idRecipe = byId(recipes, entry?.sourceRecipeId);
  const idMaterial = byId(materials, entry?.sourceRawMaterialId);
  let byName = false;

  // מנה
  let preset = null;
  if (idPreset && (!name || normPortionName(idPreset.name) === name)) {
    preset = idPreset;
  } else {
    // שם שלא תואם למספר: מוצאים לפי שם. אין התאמה — עדיף «לא ידוע» מאשר מנה שגויה.
    preset = name ? pickPresetByName(presets, entry?.name, entry?.weight) : null;
    if (preset) byName = true;
  }

  const recipeOk = (r) => r && (!name
    || normPortionName(r.name) === name
    || (preset && Number(preset.sourceRecipeId) === Number(r.id)));
  const materialOk = (m) => m && (!name
    || normPortionName(m.name) === name
    || (preset && Number(preset.sourceRawMaterialId) === Number(m.id)));

  // מתכון
  let recipeId = null;
  if (recipeOk(idRecipe)) {
    recipeId = Number(idRecipe.id);
  } else if (preset?.sourceRecipeId && byId(recipes, preset.sourceRecipeId)) {
    recipeId = Number(preset.sourceRecipeId);
    if (idRecipe) byName = true;
  } else if (name && (recipes || []).some((r) => normPortionName(r.name) === name)) {
    recipeId = Number(recipes.find((r) => normPortionName(r.name) === name).id);
    byName = true;
  } else if (idRecipe && !name) {
    recipeId = Number(idRecipe.id);
  }

  // חומר גלם ישיר (רק כשאין מתכון)
  let rawMaterialId = null;
  if (!recipeId) {
    if (materialOk(idMaterial)) rawMaterialId = Number(idMaterial.id);
    else if (preset?.sourceRawMaterialId) {
      rawMaterialId = Number(preset.sourceRawMaterialId);
      if (idMaterial) byName = true;
    } else if (name && (materials || []).some((m) => normPortionName(m.name) === name)) {
      rawMaterialId = Number(materials.find((m) => normPortionName(m.name) === name).id);
    } else if (idMaterial && !name) rawMaterialId = Number(idMaterial.id);
  }

  let weightKg = entry?.weight != null && entry.weight !== '' ? Number(entry.weight) : null;
  if (!(weightKg > 0) && preset?.weight != null) weightKg = Number(preset.weight);

  return {
    presetId: preset ? Number(preset.id) : null,
    recipeId,
    rawMaterialId,
    weightKg: weightKg > 0 ? weightKg : null,
    byName,
  };
}
