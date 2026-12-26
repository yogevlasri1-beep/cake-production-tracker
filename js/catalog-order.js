/**
 * סדר הקטלוג — הסדר שיוגב קבע במסך המוצרים (קבוצה → קטגוריה → מוצר).
 * כל רשימה של מוצרים / קטגוריות / תזרימים באפליקציה ממוינת לפיו, לא לפי א״ב.
 *
 * loadCatalogOrder() נטען בכל מעבר מסך (app.js navigate). הפונקציות הסינכרוניות
 * משתמשות בגרסה האחרונה שנטענה; לפני שנטענה — נופלות לא״ב, כך שאין שגיאה.
 */
import {
  db, buildProductsCatalogLayout, getCategoryGroups, getCategories, getProducts,
} from './db.js?v=809';

const normName = (s) => String(s || '').trim().replace(/\s+/g, ' ').toLocaleLowerCase('he');
const BIG = 1e9;
const byName = (a, b) => String(a || '').localeCompare(String(b || ''), 'he');

let current = null;
let recipeRank = null;

/** סדר מתכונים: קבוצה → קטגוריה → מתכון (כמו במסך המתכונים) */
export function buildRecipeOrder(groups = [], categories = [], recipes = []) {
  const byOrder = (a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.id - b.id;
  const gRank = new Map([...groups].sort(byOrder).map((g, i) => [Number(g.id), i]));
  const cRank = new Map([...categories].sort((a, b) => ((gRank.get(Number(a.groupId)) ?? 1e6) - (gRank.get(Number(b.groupId)) ?? 1e6)) || byOrder(a, b))
    .map((c, i) => [Number(c.id), i]));
  const rows = [...recipes].sort((a, b) => ((cRank.get(Number(a.categoryId)) ?? 1e6) - (cRank.get(Number(b.categoryId)) ?? 1e6)) || byOrder(a, b));
  return new Map(rows.map((r, i) => [Number(r.id), i]));
}

/** בונה את מפת הסדר מתוך פריסת הקטלוג (כמו במסך המוצרים) */
export function buildCatalogOrder(layout, allProducts = []) {
  const productRank = new Map();
  const nameRank = new Map();
  const catRank = new Map();
  const groupRank = new Map();
  const groupNameRank = new Map();
  const catNameRank = new Map();
  (layout?.groups || []).forEach((g, i) => {
    groupRank.set(String(g.id), i);
    if (!groupNameRank.has(normName(g.name))) groupNameRank.set(normName(g.name), i);
  });
  let c = 0;
  let p = 0;
  for (const cat of layout?.allCategories || []) {
    catRank.set(String(cat.id), c);
    if (!catNameRank.has(normName(cat.name))) catNameRank.set(normName(cat.name), c);
    c += 1;
    for (const pr of cat.products || []) {
      productRank.set(String(pr.id), p);
      const nk = normName(pr.name);
      if (!nameRank.has(nk)) nameRank.set(nk, p);
      p += 1;
    }
  }
  // סוף כל קבוצה (אחרי הקטגוריה האחרונה שלה) — לתזרים שמוגדר על כל הקבוצה
  const groupEnd = new Map();
  for (const g of layout?.groups || []) {
    const ranks = (g.categories || []).map((cat) => catRank.get(String(cat.id))).filter((r) => r != null);
    if (ranks.length) groupEnd.set(String(g.id), Math.max(...ranks) + 0.5);
  }
  const productById = new Map((allProducts || []).map((x) => [String(x.id), x]));
  const anyCat = layout?.categoryByAnyId;
  const anyGroup = layout?.groupByAnyId;

  const rankCategory = (id) => {
    if (id == null || id === '') return BIG;
    const unique = anyCat?.get?.(String(id)) || anyCat?.get?.(String(Number(id)));
    const r = catRank.get(String(unique?.id ?? id));
    return r ?? BIG;
  };
  const rankGroup = (id) => {
    if (id == null || id === '') return BIG;
    const unique = anyGroup?.get?.(String(id)) || anyGroup?.get?.(String(Number(id)));
    return groupRank.get(String(unique?.id ?? id)) ?? BIG;
  };
  const rankProduct = (idOrProduct, nameHint = '') => {
    const obj = idOrProduct && typeof idOrProduct === 'object' ? idOrProduct : null;
    const id = obj ? obj.id : idOrProduct;
    if (id != null && productRank.has(String(id))) return productRank.get(String(id));
    const prod = obj || productById.get(String(id)) || null;
    const nk = normName(prod?.name || nameHint);
    if (nk && nameRank.has(nk)) return nameRank.get(nk);
    if (prod?.categoryId != null) {
      const cr = rankCategory(prod.categoryId);
      if (cr < BIG) return 1e6 + cr * 1000 + (Number(prod.sortOrder) || 0);
    }
    return BIG;
  };
  return {
    rankProduct,
    rankCategory,
    rankGroup,
    rankGroupEnd: (id) => {
      if (id == null || id === '') return BIG;
      const unique = anyGroup?.get?.(String(id)) || anyGroup?.get?.(String(Number(id)));
      return groupEnd.get(String(unique?.id ?? id)) ?? BIG;
    },
    rankCategoryByName: (name) => catNameRank.get(normName(name)) ?? BIG,
    rankGroupByName: (name) => groupNameRank.get(normName(name)) ?? BIG,
    size: p,
  };
}

/** טוען את הסדר העדכני מהמכשיר (בלי תיקונים / סנכרון) */
export async function loadCatalogOrder() {
  try {
    const [groups, categories, products] = await Promise.all([getCategoryGroups(), getCategories(), getProducts()]);
    current = buildCatalogOrder(buildProductsCatalogLayout(groups, categories, products), products);
    const [rg, rc, rr] = await Promise.all([db.recipeGroups.toArray(), db.recipeCategories.toArray(), db.recipes.toArray()]);
    recipeRank = buildRecipeOrder(rg, rc, rr);
  } catch (err) {
    console.warn('catalog order', err);
  }
  return current;
}

export function setCatalogOrderForTests(order, recipes = null) { current = order; if (recipes) recipeRank = recipes; }

/** השוואת מתכונים לפי הסדר במסך המתכונים; תיקו → א״ב */
export function compareRecipesByCatalog(a, b, { id = (x) => x?.id, name = (x) => x?.name } = {}) {
  if (recipeRank) {
    const ra = recipeRank.get(Number(id(a))) ?? BIG;
    const rb = recipeRank.get(Number(id(b))) ?? BIG;
    if (ra !== rb) return ra - rb;
  }
  return byName(name(a), name(b));
}
export function getCatalogOrder() { return current; }


/** השוואת מוצרים לפי הקטלוג; תיקו → א״ב */
export function compareProductsByCatalog(a, b, { id = (x) => x?.id, name = (x) => x?.name } = {}) {
  const o = current;
  if (o) {
    const ra = o.rankProduct(id(a), name(a));
    const rb = o.rankProduct(id(b), name(b));
    if (ra !== rb) return ra - rb;
  }
  return byName(name(a), name(b));
}

/** מיון רשימה לפי הקטלוג (מחזיר את אותו מערך ממוין) */
export function sortByCatalog(list, opts) {
  return (list || []).sort((a, b) => compareProductsByCatalog(a, b, opts));
}

/** השוואת קטגוריות לפי הקטלוג (לפי id, ואם אין — לפי שם) */
export function compareCategoriesByCatalog(a, b, { id = (x) => x?.id, name = (x) => x?.name } = {}) {
  const o = current;
  if (o) {
    const ra = Math.min(o.rankCategory(id(a)), o.rankCategoryByName(name(a)));
    const rb = Math.min(o.rankCategory(id(b)), o.rankCategoryByName(name(b)));
    if (ra !== rb) return ra - rb;
  }
  return byName(name(a), name(b));
}

/** מיון קטגוריות לפי הקטלוג (מחזיר את אותו מערך ממוין) */
export function sortCategoriesByCatalog(list, opts) {
  return (list || []).sort((a, b) => compareCategoriesByCatalog(a, b, opts));
}

/** מיקום תזרים בקטלוג: קבוצה → קטגוריה (לפי id או שם היעד). בלי סדר טעון → 0 */
export function flowCatalogRank(f) {
  const o = current;
  if (!o || !f) return 0;
  let g = o.rankGroup(f.categoryGroupId);
  if (g >= BIG && f.groupName) g = o.rankGroupByName(f.groupName);
  let c = o.rankCategory(f.categoryId);
  if (c >= BIG && f.targetLabel) c = o.rankCategoryByName(f.targetLabel);
  if (c < BIG) return c;
  const end = o.rankGroupEnd?.(f.categoryGroupId) ?? BIG;
  if (end < BIG) return end;
  return g < BIG ? 5e5 + g : BIG;
}

/**
 * השוואת תזרימים: לפי הקטגוריה (או הקבוצה) של המוצרים שלהם, ואז לפי הסדר הידני של התזרים, ואז א״ב.
 */
export function compareFlowsByCatalog(a, b, { name = (x) => x?.name } = {}) {
  const ra = flowCatalogRank(a);
  const rb = flowCatalogRank(b);
  if (ra !== rb) return ra - rb;
  const sa = Number(a?.sortOrder);
  const sb = Number(b?.sortOrder);
  if (Number.isFinite(sa) && Number.isFinite(sb) && sa !== sb) return sa - sb;
  return byName(name(a), name(b));
}
