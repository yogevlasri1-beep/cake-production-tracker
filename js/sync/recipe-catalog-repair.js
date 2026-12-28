/**
 * מחזיר קבוצות וקטגוריות מתכונים שנמחקו בטעות,
 * כשהמתכונים החיים עדיין מצביעים עליהן. לא מנפיק UUID חדש.
 */

export const RESTORED_RECIPE_GROUPS = {
  '9d3bb784-1661-4f22-a514-68b78ca1a707': {
    name: 'מפעל',
    sortOrder: 1,
    linkedCategoryGroupId: null,
  },
  '5c3efd60-32ef-47f8-8e0c-76dff602ea6f': {
    name: 'בחושות',
    sortOrder: 4,
    linkedCategoryGroupId: '264f7960-59db-4c33-a104-eafcfabd5777',
  },
  '832dbe68-98bb-440c-bd96-f334496dc724': {
    name: 'שטרודל',
    sortOrder: 2,
    linkedCategoryGroupId: '83a4516b-5ede-4a9c-8232-0ceb437888fa',
  },
  '93c38134-1d98-4397-8e30-5427f6856911': {
    name: 'רונדו ליין',
    sortOrder: 3,
    linkedCategoryGroupId: 'ebd40187-297c-4d50-a44d-30ac747f6b1d',
  },
  'e43901a2-89a8-439e-b04c-d58e79ed2f50': {
    name: 'ייבוא Word',
    sortOrder: 5,
    linkedCategoryGroupId: null,
  },
};

/** רק מה שהמשתמש הגדיר — בלי ברירות מחדל של האפליקציה. */
export const USER_RECIPE_GROUP_NAMES = new Set(['מפעל', 'שטרודל', 'רונדו ליין', 'בחושות', 'ייבוא Word']);
export const USER_RECIPE_CATEGORY_NAMES = new Set(['בצק', 'מילית', 'תוספות', 'תוספת לשטרודל', 'ראשי', 'ללא סיווג']);

/** איפה כל קטגוריה ישבה בגיבוי מ-9.11 — בלי להמציא שמות. */
export const RECIPE_CATEGORY_HOME_GROUP = {
  'בצק': 'מפעל',
  'מילית': 'מפעל',
  'תוספת לשטרודל': 'מפעל',
  'תוספות': 'מפעל',
  'בחושות': 'מפעל',
  'ראשי': 'בחושות',
  'ללא סיווג': 'ייבוא Word',
};

export const RESTORED_RECIPE_CATEGORIES = {
  '35b6399a-d7e9-4b1b-927d-1723c558e271': {
    name: 'בצק',
    groupId: '9d3bb784-1661-4f22-a514-68b78ca1a707',
    sortOrder: 1,
  },
  '6fd155e3-b8f6-4bc3-b2eb-5ec1d227c406': {
    name: 'מילית',
    groupId: '9d3bb784-1661-4f22-a514-68b78ca1a707',
    sortOrder: 2,
  },
  'd5d50198-5a6b-4236-bdef-6e52b57c1b75': {
    name: 'תוספת לשטרודל',
    groupId: '9d3bb784-1661-4f22-a514-68b78ca1a707',
    sortOrder: 4,
  },
  'c2736dac-f41e-4bd9-b5eb-fc55e8069353': {
    name: 'תוספות',
    groupId: '9d3bb784-1661-4f22-a514-68b78ca1a707',
    sortOrder: 5,
  },
  '61083dba-a181-4125-bd99-85ad5830f496': {
    name: 'ראשי',
    groupId: '5c3efd60-32ef-47f8-8e0c-76dff602ea6f',
    sortOrder: 1,
  },
  'e499d3db-bca6-4f92-a281-c6467e3ab856': {
    name: 'ללא סיווג',
    groupId: 'e43901a2-89a8-439e-b04c-d58e79ed2f50',
    sortOrder: 1,
  },
};

/** כפילויות מזהה — משאירים את הקטגוריה הראשית, לא פותחים שנייה. */
export const RECIPE_CATEGORY_TWINS = {
  '784c148c-78ff-4d35-aeb6-ad1130b58dda': '35b6399a-d7e9-4b1b-927d-1723c558e271',
  '344e0613-f17c-4730-acfc-9f8adee68626': '6fd155e3-b8f6-4bc3-b2eb-5ec1d227c406',
};

function rowName(row) {
  return String(row?.payload?.name || row?.name || '').trim();
}

function recipeCategoryId(row) {
  return row?.payload?.categoryId || row?.categoryId || null;
}

export const DEFAULT_RECIPE_SORT_GROUP_NAME = 'סידור';
export const EMPTY_DEFAULT_RECIPE_TYPE_NAMES = new Set(['קרם', 'רטבים', 'אחר']);

/** שיוך לפי הגיבוי החי — לא ממציאים שמות חדשים. */
export const RECIPE_CATEGORY_NAME_BY_RECIPE = {
  'בורקיטס': 'בצק',
  'בצק בייגל אמריקאי': 'בצק',
  'בצק עלים': 'בצק',
  'בצק פריך': 'בצק',
  'בצק פרסבורגר': 'בצק',
  'בצק שטרודל': 'בצק',
  'בצק שמרים מאפים': 'בצק',
  'בצק שמרים קראנץ': 'בצק',
  'גבינה מלוח': 'מילית',
  'גלייז שוקולד': 'תוספות',
  'לקח לבן': 'תוספת לשטרודל',
  'לקח לבן ללא סוכר': 'תוספת לשטרודל',
  'לקח קקאו ללא סוכר(שחור)': 'תוספת לשטרודל',
  'לקח קקאו(שחור)': 'תוספת לשטרודל',
  'מאפינס וניל': 'ראשי',
  'מאפינס שוקולד': 'ראשי',
  'מאפינס תפוז': 'ראשי',
  'מי סוכר': 'תוספות',
  'מילוי גבינה מתוק לקראנץ': 'מילית',
  'מילוי גבינה מתוק- ללא סוכר': 'מילית',
  'מילוי גבינה מתוק- עם סוכר': 'מילית',
  'מילוי פירורים- עם סוכר': 'תוספת לשטרודל',
  'מילוי פרג ללא סוכר': 'מילית',
  'מילוי פרג- עם סוכר': 'מילית',
  'מילוי פרג- עם סוכר לפרסבורגר/קראנץ': 'מילית',
  'מילוי תפוחים- ללא סוכר': 'מילית',
  'מילוי תפוחים- עם סוכר': 'מילית',
  'מילית תפו': 'מילית',
  'עוגת דבש': 'ראשי',
  'פלטה סולת': 'ראשי',
  'פלטת גזר': 'ראשי',
  'רוגלך פלטת שוקולד': 'תוספות',
  'שטרוייזל': 'תוספות',
  'שטרוייזל קקאו': 'תוספות',
  'תערובת שמנים- עם סוכר': 'תוספת לשטרודל',
};

export function recipeNameKey(name) {
  return String(name || '').trim().replace(/:+\s*$/g, '').replace(/\s+/g, ' ');
}

export function inferRecipeCategoryName(recipeNames = []) {
  const blob = (recipeNames || []).join(' ');
  if (/מאפינס|פלטה|פלטת|עוגת דבש/.test(blob) && !/רוגלך/.test(blob)) return 'ראשי';
  if (/לקח|פירורים|תערובת שמנים/.test(blob)) return 'תוספת לשטרודל';
  if (/שטרוייזל|גלייז|מי סוכר|רוגלך/.test(blob)) return 'תוספות';
  if (/מילוי|מילית|גבינה/.test(blob)) return 'מילית';
  if (/בצק|בורקיטס/.test(blob)) return 'בצק';
  return '';
}

export function categoryNameForRecipe(name) {
  const key = recipeNameKey(name);
  return RECIPE_CATEGORY_NAME_BY_RECIPE[key] || inferRecipeCategoryName([key]) || '';
}

export function restoredCategoryIdForName(categoryName) {
  const wanted = String(categoryName || '').trim();
  if (!wanted) return null;
  const hit = Object.entries(RESTORED_RECIPE_CATEGORIES).find(([, row]) => row.name === wanted);
  return hit ? hit[0] : null;
}

export function canonicalRecipeCategoryId(categoryId) {
  const id = String(categoryId || '');
  return RECIPE_CATEGORY_TWINS[id] || id || null;
}

export function planMissingRecipeCategoryRestore({
  cloudCategories = [],
  cloudRecipes = [],
} = {}) {
  const liveIds = new Set(
    (cloudCategories || []).filter((row) => row && !row.deleted_at).map((row) => String(row.id)),
  );
  const deleted = new Map(
    (cloudCategories || []).filter((row) => row?.deleted_at && row.id).map((row) => [String(row.id), row]),
  );
  const buckets = new Map();
  for (const recipe of cloudRecipes || []) {
    if (recipe?.deleted_at) continue;
    const rawId = recipeCategoryId(recipe);
    const catId = canonicalRecipeCategoryId(rawId);
    if (!catId || liveIds.has(String(catId))) continue;
    if (!deleted.has(String(catId)) && !RESTORED_RECIPE_CATEGORIES[String(catId)]) continue;
    if (!buckets.has(String(catId))) {
      buckets.set(String(catId), {
        categoryId: String(catId),
        recipeNames: [],
        cloudCategory: deleted.get(String(catId)) || null,
      });
    }
    const name = rowName(recipe);
    if (name) buckets.get(String(catId)).recipeNames.push(name);
  }
  return [...buckets.values()].map((row) => {
    const known = RESTORED_RECIPE_CATEGORIES[row.categoryId];
    return {
      ...row,
      inferredName: rowName(row.cloudCategory) || known?.name || inferRecipeCategoryName(row.recipeNames) || 'ללא סיווג',
      groupId: row.cloudCategory?.payload?.groupId || known?.groupId || null,
      sortOrder: Number(row.cloudCategory?.payload?.sortOrder) || known?.sortOrder || 1,
    };
  });
}

export function planMissingRecipeGroupRestore({
  cloudGroups = [],
  restoredCategories = [],
} = {}) {
  const liveIds = new Set(
    (cloudGroups || []).filter((row) => row && !row.deleted_at).map((row) => String(row.id)),
  );
  const deleted = new Map(
    (cloudGroups || []).filter((row) => row?.deleted_at && row.id).map((row) => [String(row.id), row]),
  );
  const needed = new Set();
  for (const cat of restoredCategories || []) {
    if (cat?.groupId) needed.add(String(cat.groupId));
  }
  for (const id of Object.keys(RESTORED_RECIPE_GROUPS)) {
    if (!liveIds.has(id) && (deleted.has(id) || needed.has(id))) needed.add(id);
  }
  return [...needed].flatMap((groupId) => {
    if (liveIds.has(groupId)) return [];
    const known = RESTORED_RECIPE_GROUPS[groupId];
    const cloudGroup = deleted.get(groupId) || null;
    const name = rowName(cloudGroup) || known?.name;
    if (!name) return [];
    return [{
      groupId,
      inferredName: name,
      sortOrder: Number(cloudGroup?.payload?.sortOrder) || known?.sortOrder || 1,
      linkedCategoryGroupId: known?.linkedCategoryGroupId ?? cloudGroup?.payload?.linkedCategoryGroupId ?? null,
      cloudGroup,
    }];
  });
}

export function planRecipeCategoryTwinRetarget(cloudRecipes = []) {
  return (cloudRecipes || []).flatMap((row) => {
    if (row?.deleted_at || !row?.id) return [];
    const from = String(recipeCategoryId(row) || '');
    const to = RECIPE_CATEGORY_TWINS[from];
    if (!to) return [];
    return [{ recipeId: String(row.id), fromCategoryId: from, toCategoryId: to }];
  });
}

/** שורות שכבר חיות בענן — להחזיר אותן גם במכשיר, בלי UUID חדש. */
export function planEnsureLiveRestoredRecipeCatalog({
  cloudGroups = [],
  cloudCategories = [],
} = {}) {
  const liveGroups = new Map((cloudGroups || []).filter((row) => row && !row.deleted_at && row.id).map((row) => [String(row.id), row]));
  const liveCats = new Map((cloudCategories || []).filter((row) => row && !row.deleted_at && row.id).map((row) => [String(row.id), row]));
  const groups = Object.entries(RESTORED_RECIPE_GROUPS).filter(([id]) => liveGroups.has(id)).map(([id, known]) => {
    const row = liveGroups.get(id);
    return {
      groupId: id,
      inferredName: rowName(row) || known.name,
      sortOrder: Number(row?.payload?.sortOrder) || known.sortOrder || 1,
      cloudUpdatedAt: row?.updated_at || null,
      linkedCategoryGroupId: known.linkedCategoryGroupId ?? row?.payload?.linkedCategoryGroupId ?? null,
    };
  });
  const cats = Object.entries(RESTORED_RECIPE_CATEGORIES).filter(([id]) => liveCats.has(id)).map(([id, known]) => {
    const row = liveCats.get(id);
    return {
      categoryId: id,
      inferredName: rowName(row) || known.name,
      groupId: row?.payload?.groupId || known.groupId,
      sortOrder: Number(row?.payload?.sortOrder) || known.sortOrder || 1,
      cloudUpdatedAt: row?.updated_at || null,
    };
  });
  return { groups, cats };
}

export function planRecipeLocalCategoryRemap(cloudRecipes = []) {
  return (cloudRecipes || []).flatMap((row) => {
    if (row?.deleted_at || !row?.id) return [];
    const catId = canonicalRecipeCategoryId(recipeCategoryId(row));
    if (!catId) return [];
    return [{ recipeId: String(row.id), categoryId: String(catId) }];
  });
}

export function planAssignLocalRecipesToRestoredCategories({
  localRecipes = [],
  cloudRecipes = [],
} = {}) {
  const cloudByName = new Map();
  for (const row of cloudRecipes || []) {
    if (row?.deleted_at) continue;
    const key = recipeNameKey(rowName(row));
    if (!key) continue;
    const catId = canonicalRecipeCategoryId(recipeCategoryId(row));
    if (catId) cloudByName.set(key, String(catId));
  }
  return (localRecipes || []).flatMap((local) => {
    if (local?.parentRecipeId || local?.id == null) return [];
    const key = recipeNameKey(local.name);
    const catId = cloudByName.get(key) || restoredCategoryIdForName(categoryNameForRecipe(key));
    if (!catId) return [];
    return [{ localRecipeId: local.id, categoryId: String(catId), recipeName: key }];
  });
}

export function isUserRecipeGroupName(name) {
  return USER_RECIPE_GROUP_NAMES.has(String(name || '').trim());
}

export function isUserRecipeCategoryName(name) {
  return USER_RECIPE_CATEGORY_NAMES.has(String(name || '').trim());
}

export function canonicalUserCategoryName(name) {
  const n = String(name || '').trim();
  if (n === 'תוספת') return 'תוספת לשטרודל';
  if (n === 'אחר') return 'ללא סיווג';
  if (USER_RECIPE_CATEGORY_NAMES.has(n)) return n;
  return categoryNameForRecipe(n);
}

export function pickPreferredRecipeSubCategory(categoryName, groups = [], subCategories = []) {
  const wanted = canonicalUserCategoryName(categoryName) || String(categoryName || '').trim();
  if (!wanted || !isUserRecipeCategoryName(wanted)) return null;
  const matches = (subCategories || []).filter((sub) => (
    sub
    && isUserRecipeCategoryName(sub.name)
    && String(sub.name || '').trim() === wanted
    && !String(sub.id || '').startsWith('__')
  ));
  if (!matches.length) return null;
  const groupById = new Map((groups || []).map((group) => [String(group.id), group]));
  return matches.find((sub) => {
    const group = groupById.get(String(sub.groupId));
    return group && isUserRecipeGroupName(group.name) && !String(group.id || '').startsWith('__');
  }) || matches[0];
}

export function assignOrphanRecipesToCategories(orphans = [], groups = [], subCategories = []) {
  const still = [];
  for (const recipe of orphans || []) {
    const sub = pickPreferredRecipeSubCategory(
      categoryNameForRecipe(recipe?.name),
      groups,
      subCategories,
    );
    if (sub) {
      if (!Array.isArray(sub.recipes)) sub.recipes = [];
      sub.recipes.push(recipe);
    } else {
      still.push(recipe);
    }
  }
  if (!still.length) return [];
  const fallback = pickPreferredRecipeSubCategory('ללא סיווג', groups, subCategories);
  if (!fallback) return still;
  if (!Array.isArray(fallback.recipes)) fallback.recipes = [];
  fallback.recipes.push(...still);
  return [];
}

function cloneCatalogGroups(groups = []) {
  return (groups || []).map((group) => ({
    ...group,
    categories: (group.categories || []).map((cat) => ({
      ...cat,
      recipes: [...(cat.recipes || [])],
    })),
  }));
}

function recipeRowKey(row) {
  return String(row?.id ?? '');
}

function catalogRowKey(value) {
  return String(value ?? '');
}

/** מעביר מתכונים מקטגוריות ברירת מחדל לקטגוריות שהמשתמש הגדיר, בלי להעלים מתכון. */
export function foldRecipeCatalogLayout(groups = []) {
  const cloned = cloneCatalogGroups(groups);
  const allCats = cloned.flatMap((group) => group.categories || []);
  for (const cat of allCats) {
    const remaining = [];
    for (const recipe of cat.recipes || []) {
      const targetName = categoryNameForRecipe(recipe?.name) || canonicalUserCategoryName(cat.name);
      const target = pickPreferredRecipeSubCategory(targetName, cloned, allCats);
      if (target && catalogRowKey(target.id) !== catalogRowKey(cat.id)) {
        if (!Array.isArray(target.recipes)) target.recipes = [];
        if (!target.recipes.some((row) => recipeRowKey(row) === recipeRowKey(recipe))) {
          target.recipes.push(recipe);
        }
      } else {
        remaining.push(recipe);
      }
    }
    cat.recipes = remaining;
  }
  return cloned;
}

export function filterRestoredRecipeCatalogLayout(groups = []) {
  const folded = foldRecipeCatalogLayout(groups);
  const userGroups = folded.flatMap((group) => {
    if (!group || String(group.id || '').startsWith('__')) return [];
    if (!isUserRecipeGroupName(group.name)) return [];
    const categories = (group.categories || []).filter((cat) => (
      cat && !String(cat.id || '').startsWith('__') && isUserRecipeCategoryName(cat.name)
    ));
    return [{ ...group, categories }];
  });
  const shown = new Set(
    userGroups.flatMap((group) => (
      (group.categories || []).flatMap((cat) => (cat.recipes || []).map((recipe) => recipeRowKey(recipe)))
    )).filter(Boolean),
  );
  const leftover = folded.flatMap((group) => {
    if (!group || String(group.id || '').startsWith('__')) return [];
    if (isUserRecipeGroupName(group.name)) return [];
    const categories = (group.categories || [])
      .map((cat) => ({
        ...cat,
        recipes: (cat.recipes || []).filter((recipe) => recipe && !shown.has(recipeRowKey(recipe))),
      }))
      .filter((cat) => cat && !String(cat.id || '').startsWith('__') && (cat.recipes || []).length);
    if (!categories.length) return [];
    return [{ ...group, categories }];
  });
  const result = userGroups.length ? [...userGroups, ...leftover] : leftover;
  for (const group of result) {
    for (const cat of group.categories || []) {
      (cat.recipes || []).sort((a, b) => (
        (a.sortOrder ?? 0) - (b.sortOrder ?? 0)
        || String(a.name || '').localeCompare(String(b.name || ''), 'he')
      ));
    }
  }
  return result;
}

/** רק מה שהאפליקציה יצרה כברירת מחדל. קטגוריה שהמשתמש הוסיף לא נמחקת, גם כשהיא ריקה. */
const APP_DEFAULT_CATEGORY_NAMES = new Set([...EMPTY_DEFAULT_RECIPE_TYPE_NAMES, 'תוספת']);

/** keepCategoryIds / keepGroupIds — שורות ששמורות בענן או מחכות להישלח אליו */
export function planExtraLocalRecipeCatalogRows({
  keepCategoryIds = new Set(),
  keepGroupIds = new Set(),
  localGroups = [],
  localCategories = [],
  recipes = [],
} = {}) {
  const used = new Set((recipes || []).map((row) => catalogRowKey(row.categoryId)).filter(Boolean));
  const extraCats = (localCategories || []).filter((cat) => {
    if (!cat?.id) return false;
    if (!APP_DEFAULT_CATEGORY_NAMES.has(String(cat.name || '').trim())) return false;
    if (keepCategoryIds.has(catalogRowKey(cat.id))) return false;
    if (used.has(catalogRowKey(cat.id))) return false;
    return true;
  });
  const extraCatIds = new Set(extraCats.map((cat) => catalogRowKey(cat.id)));
  const extraGroups = (localGroups || []).filter((group) => {
    if (!group?.id) return false;
    if (String(group.name || '').trim() !== DEFAULT_RECIPE_SORT_GROUP_NAME) return false;
    if (keepGroupIds.has(catalogRowKey(group.id))) return false;
    const keepChildren = (localCategories || []).filter((cat) => (
      catalogRowKey(cat.groupId) === catalogRowKey(group.id) && !extraCatIds.has(catalogRowKey(cat.id))
    ));
    if (keepChildren.some((cat) => used.has(catalogRowKey(cat.id)) || isUserRecipeCategoryName(cat.name))) return false;
    return true;
  });
  return { extraGroups, extraCats };
}

function sameCatalogId(a, b) {
  if (a == null || b == null || a === '') return false;
  if (String(a) === String(b)) return true;
  const na = Number(a);
  const nb = Number(b);
  return Number.isFinite(na) && Number.isFinite(nb) && na === nb;
}

export function injectMissingRestoredCatalog(groups = [], categories = []) {
  const nextGroups = [...(groups || [])];
  for (const [id, known] of Object.entries(RESTORED_RECIPE_GROUPS)) {
    if (nextGroups.some((group) => String(group.id) === id || String(group.name || '').trim() === known.name)) {
      continue;
    }
    nextGroups.push({
      id,
      name: known.name,
      sortOrder: known.sortOrder,
      linkedCategoryGroupId: known.linkedCategoryGroupId,
      categories: [],
    });
  }
  const nextCats = [...(categories || [])];
  const groupByName = new Map(nextGroups.map((group) => [String(group.name || '').trim(), group]));
  for (const [id, known] of Object.entries(RESTORED_RECIPE_CATEGORIES)) {
    if (nextCats.some((cat) => String(cat.name || '').trim() === known.name)) continue;
    const home = RESTORED_RECIPE_GROUPS[known.groupId];
    const group = home ? groupByName.get(home.name) : null;
    nextCats.push({
      id,
      name: known.name,
      groupId: group?.id || known.groupId,
      sortOrder: known.sortOrder,
      recipes: [],
    });
  }
  return { groups: nextGroups, categories: nextCats };
}

export function attachRecipeCategoriesToGroups(groups = [], categories = []) {
  const cloned = (groups || []).map((group) => ({ ...group, categories: [] }));
  const byName = new Map();
  for (const group of cloned) {
    const name = String(group.name || '').trim();
    if (isUserRecipeGroupName(name) && !byName.has(name)) byName.set(name, group);
  }
  for (const cat of categories || []) {
    if (!cat || String(cat.id || '').startsWith('__')) continue;
    let group = cloned.find((row) => sameCatalogId(row.id, cat.groupId));
    if (!group) {
      const home = RECIPE_CATEGORY_HOME_GROUP[canonicalUserCategoryName(cat.name) || String(cat.name || '').trim()];
      group = home ? byName.get(home) : null;
    }
    if (!group) continue;
    const existing = group.categories.find((row) => String(row.name || '').trim() === String(cat.name || '').trim());
    if (existing) {
      existing.recipes = [...(existing.recipes || []), ...(cat.recipes || [])];
    } else {
      group.categories.push({ ...cat, recipes: [...(cat.recipes || [])] });
    }
  }
  return cloned;
}

export function dedupeLayoutRecipes(recipes = []) {
  const seen = new Map();
  for (const recipe of recipes || []) {
    const key = recipeNameKey(recipe?.name);
    if (!key) continue;
    const prev = seen.get(key);
    if (!prev) {
      seen.set(key, recipe);
      continue;
    }
    const score = (row) => (
      (Array.isArray(row.subRecipes) ? row.subRecipes.length : 0) * 10
      + (Array.isArray(row.linkedProductIds) ? row.linkedProductIds.length : 0)
      + (String(row.notes || '').trim() ? 1 : 0)
    );
    if (score(recipe) > score(prev)) seen.set(key, recipe);
  }
  return [...seen.values()];
}

export function countLayoutRecipes(groups = []) {
  return (groups || []).flatMap((group) => group.categories || []).flatMap((cat) => cat.recipes || []).length;
}

export function buildRecipesCatalogLayout({ groups = [], categories = [] } = {}) {
  const filled = injectMissingRestoredCatalog(groups, categories);
  const attached = attachRecipeCategoriesToGroups(filled.groups, filled.categories);
  for (const group of attached) {
    (group.categories || []).sort((a, b) => (
      (a.sortOrder ?? 0) - (b.sortOrder ?? 0)
      || String(a.name || '').localeCompare(String(b.name || ''), 'he')
    ));
    for (const cat of group.categories || []) {
      cat.recipes = dedupeLayoutRecipes(cat.recipes);
    }
  }
  return filterRestoredRecipeCatalogLayout(attached);
}

export function planRecipeCategoryHomeRemap({ localGroups = [], localCategories = [] } = {}) {
  const groupByName = new Map(
    (localGroups || [])
      .filter((group) => group && isUserRecipeGroupName(group.name))
      .map((group) => [String(group.name || '').trim(), group]),
  );
  return (localCategories || []).flatMap((cat) => {
    if (!cat?.id) return [];
    const home = RECIPE_CATEGORY_HOME_GROUP[canonicalUserCategoryName(cat.name) || String(cat.name || '').trim()];
    const group = home ? groupByName.get(home) : null;
    if (!group) return [];
    // קבוצה קיימת = המקום שהמשתמש בחר. מחזירים הביתה רק קטגוריה שהקבוצה שלה חסרה
    if ((localGroups || []).some((row) => sameCatalogId(cat.groupId, row.id))) return [];
    return [{
      categoryId: cat.id,
      groupId: group.id,
      categoryName: cat.name,
      groupName: group.name,
    }];
  });
}
