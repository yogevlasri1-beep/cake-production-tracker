import { compareRecipesByCatalog } from '../catalog-order.js?v=768';
import {
  getRecipeGroups, getRecipeSubCategories, getRecipes, getRecipe, getRecipesCatalogLayout,
  addRecipeGroup, addRecipeSubCategory, updateRecipeGroup, updateRecipeSubCategory,
  deleteRecipeGroup, deleteRecipeSubCategory, ensureRecipeTypeCatalog,
  addRecipe, updateRecipe, deleteRecipe, deleteAllRecipes, addRecipeIngredient, deleteRecipeIngredient,
  addSubRecipe, getRecipeSubRecipes,
  updateRecipeIngredient, syncProductCostFromRecipe, getRawMaterials, getSuppliers,
  setRecipeOrder, setRecipeGroupOrder, setRecipeSubCategoryOrder, moveRecipesToCategory,
  importParsedRecipes, scaleRecipeIngredients,
  listRecipeVersions, setDefaultRecipeVersion, renameRecipeVersion, addRecipeVersion,
  createRecipeVersionFromScaled, createRecipeFromScaled, recipeNameExists, deleteRecipeVersion, ensureDefaultRecipeVersion,
  compareRecipeVersions,
  findOrCreateWordImportCategory, IMPORT_WORD_GROUP, IMPORT_WORD_SUB,  getExistingRecipeNameKeys, normalizeRecipeImportKey, formatRecipeIngredientsTotal,
  formatRecipeQuantity,
  getRecipeWeightSummary, formatKgWeight,
  formatSubdivisionWeight, gramsFromSubdivisionKg,
  computeRecipeProductUnits,
  getRecipeProductYieldInfo, scaleRecipeIngredientsForProductCount,
  scaleIngredientsToTargetGrams, recipeTotalWeightGrams,
  RECIPE_WEIGHT_UNITS, normalizeRecipeUnitKind, RECIPE_SORT_GROUP_DEFAULT,
  RECIPE_OVEN_TYPES, normalizeRecipeBakingFields, resolveRecipeBaking,
  getRecipeOvenLabel,
  formatBakingProfileOvensSummary, formatOvenBakeParamsLine, getEnabledBakingOvens,
  computeBakerPercents, bakerPercentFor, formatBakerPercent,
  RECIPE_PROCESS_FIELDS, formatProcessParams, computeWaterTemp, computeIceSplit, recipeWaterKg,
  getBakingProfiles, getBakingProfile, addBakingProfile, updateBakingProfile, deleteBakingProfile,
  getProductsForBakingProfile, getRecipesForBakingProfile, getBakingProfileScopes,
  linkProductToBakingProfile, unlinkProductFromBakingProfile,
  linkBakingProfileScope, unlinkBakingProfileScope,
  linkRecipeToBakingProfile, unlinkRecipeFromBakingProfile,
  countRecipesUsingBakingProfile, buildProductBakingIndex,
  BAKING_SCOPE_GROUP, BAKING_SCOPE_CATEGORY,
  buildMaterialsByNameKey, resolveRecipeIngredientMaterial, computeIngredientLineCost,
  computeRecipeMaterialsCost, getIngredientPriceSource, getMaterialsByIngredientName,
  computePricePerKg, pickHighestPricedMaterial, pickRecipeDefaultMaterial,
  materialMatchesSearch, getMaterialSynonyms, getMaterialEffectivePricePerKg, isFreeMaterial,
  sanitizeProcessedPricePerKg,
  getMaterialProcessedPricePerKg,
  getMachineSettingsForRecipe,
  normalizeMaterialKey,
} from '../kitchen-db.js?v=768';
import { getProducts, getProductsCatalogLayout } from '../db.js?v=768';
import { parseRecipesFromDocxFile } from '../recipe-import.js?v=768';
import { renderRecipesMachines, renderMachineSection } from '../recipes-machines.js?v=768';
import { renderRecipesPortions } from '../recipes-portions.js?v=768';
import { buildRatioPrintHtml, printRatioHtml } from '../ratio-print.js?v=768';
import { buildBakingPrintHtml, shareBakingHtml } from '../baking-print.js?v=768';
import { escapeHtml, showToast, formatMoney } from '../utils.js?v=768';
import { openModal, closeModal } from '../modal.js?v=768';
import { getCurrentUserRole } from '../auth.js?v=768';
import { canAccessRecipeTab, canEditRecipes, PERMISSION_DENIED_MESSAGE } from '../permissions.js?v=768';
import {
  bindRecipeDragLists, bindCategoryDragList, bindCategoryGroupDragList,
} from '../product-drag.js?v=768';
import { defaultColorForIndex } from '../chart.js?v=768';

const EXPANDED_RECIPE_GROUPS_KEY = 'yitzurExpandedRecipeGroups';
const EXPANDED_RECIPE_CATS_KEY = 'yitzurExpandedRecipeCategories';
const RECIPE_TAB_KEY = 'yitzurRecipeTab';
const PENDING_RECIPE_KEY = 'yitzurOpenRecipeId';
const RECIPE_SEARCH_KEY = 'yitzurRecipeSearch';
const RECIPE_EDIT_SEARCH_KEY = 'yitzurRecipeEditSearch';
const RATIO_RECIPE_KEY = 'yitzurRatioRecipeId';
const RATIO_CAT_KEY = 'yitzurRatioRecipeCatId';
const BAKING_VIEW_KEY = 'yitzurBakingViewMode';

export const RECIPE_TABS = {
  browse: { id: 'browse', label: 'מתכונים', subtitle: 'צפייה, חיפוש וספר מתכונים' },
  edit: { id: 'edit', label: 'עריכה ובנייה', subtitle: 'הוספה, ייבוא Word וניהול קטגוריות' },
  baking: { id: 'baking', label: 'אפיות', subtitle: 'פרופילי אפייה ושיוך למתכונים' },
  ratio: { id: 'ratio', label: 'מחשבון יחס', subtitle: 'המרת כמויות לפי חומר בסיס' },
  machines: { id: 'machines', label: 'מכונות', subtitle: 'מכונות יצור, פרמטרים ושיוך מוצרים' },
  portions: { id: 'portions', label: 'מנות', subtitle: 'סדר ושיוך מנות לייצור' },
};

function getRecipeTab(container) {
  const tab = container?.dataset?.recipeTab || sessionStorage.getItem(RECIPE_TAB_KEY) || 'browse';
  const resolved = RECIPE_TABS[tab] ? tab : 'browse';
  return canAccessRecipeTab(getCurrentUserRole(), resolved) ? resolved : 'browse';
}

export function syncRecipesSubNav(activeTab) {
  document.querySelectorAll('.recipes-nav-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.recipeTab === activeTab);
  });
}

export function updateRecipesHeader() {
  const tab = sessionStorage.getItem(RECIPE_TAB_KEY) || 'browse';
  const meta = RECIPE_TABS[tab];
  const el = document.getElementById('page-subtitle');
  if (el && meta) el.textContent = meta.subtitle;
}

export function switchRecipeTab(tab) {
  if (!RECIPE_TABS[tab]) return;
  if (!canAccessRecipeTab(getCurrentUserRole(), tab)) {
    showToast(PERMISSION_DENIED_MESSAGE);
    return;
  }
  const main = document.getElementById('main-content');
  main.dataset.recipeTab = tab;
  sessionStorage.setItem(RECIPE_TAB_KEY, tab);
  delete main.dataset.recipeBook;
  syncRecipesSubNav(tab);
  updateRecipesHeader();
  renderRecipes(main);
}

export function initRecipesSubNav() {
  const role = getCurrentUserRole();
  document.querySelectorAll('.recipes-nav-btn').forEach((btn) => {
    btn.classList.toggle('hidden', !canAccessRecipeTab(role, btn.dataset.recipeTab));
    btn.addEventListener('click', () => switchRecipeTab(btn.dataset.recipeTab));
  });
}

function filterRecipeLayout(layout, query) {
  const q = query.trim().toLowerCase();
  if (!q) return layout;
  const groups = layout.groups.map((g) => ({
    ...g,
    categories: g.categories
      .map((cat) => ({
        ...cat,
        recipes: cat.recipes.filter((r) => r.name.toLowerCase().includes(q)
          || (layout.stats?.get(Number(r.id))?.names || []).some((n) => n.includes(q))),
      }))
      .filter((cat) => cat.recipes.length > 0),
  })).filter((g) => g.categories.length > 0);
  return { ...layout, groups, allSubCategories: layout.allSubCategories };
}

function recipeExpandKey(id) {
  return String(id ?? '');
}

function loadExpandedRecipeGroups() {
  try {
    return new Set(JSON.parse(sessionStorage.getItem(EXPANDED_RECIPE_GROUPS_KEY) || '[]').map(recipeExpandKey));
  } catch {
    return new Set();
  }
}

function loadExpandedRecipeCategories() {
  try {
    return new Set(JSON.parse(sessionStorage.getItem(EXPANDED_RECIPE_CATS_KEY) || '[]').map(recipeExpandKey));
  } catch {
    return new Set();
  }
}

let expandedRecipeGroups = loadExpandedRecipeGroups();
let expandedRecipeCategories = loadExpandedRecipeCategories();
const selectedRecipeIds = new Set();

function updateRecipeSelectionBar(container) {
  const bar = container.querySelector('#recipe-selection-bar');
  if (!bar) return;
  const count = selectedRecipeIds.size;
  bar.hidden = recipeListMode !== 'select' || count === 0;
  const label = bar.querySelector('.recipe-selection-count');
  if (label) label.textContent = count === 1 ? 'מתכון אחד' : `${count} מתכונים`;
}

let selectionFitTimer = 0;
let selectionFitRun = 0;

/** תוך כדי סימון: האם המתכונים שסומנו ייכנסו לעמוד משותף אחד או יגלשו */
function updateSelectionFit(container, layout) {
  const box = container.querySelector('#recipe-selection-fit');
  if (!box) return;
  const run = selectionFitRun += 1;
  clearTimeout(selectionFitTimer);
  const rows = layout.groups.flatMap((g) => g.categories).flatMap((c) => c.recipes).filter((r) => selectedRecipeIds.has(r.id));
  if (rows.length < 2) { box.textContent = ''; return; }
  box.className = '';
  box.textContent = 'בודק אם נכנס לעמוד משותף…';
  selectionFitTimer = setTimeout(async () => {
    let text = '';
    let over = false;
    try {
      const { describePlan, suggestOwnPrep } = await import('./recipe-book-share-ui.js?v=768');
      const plan = await planSharedPage(layout, rows.map((r) => r.id), { own: suggestOwnPrep(rows, flowPrepRecipeIds) });
      if (plan.length) ({ text, over } = describePlan(plan));
    } catch { /* חיווי בלבד — הבחירה ממשיכה לעבוד */ }
    if (run !== selectionFitRun || !box.isConnected) return;
    box.textContent = text && `עמוד משותף: ${text}`;
    box.className = over ? 'is-over' : 'is-ok';
  }, 250);
}

/** איך המתכונים האלה יודפסו בעמוד משותף, בלי לשמור: העמודים, גודל הכתב, ומה גולש */
async function planSharedPage(layout, ids, { own = false, leadId = null } = {}) {
  const want = new Set(ids.map(Number));
  const recipes = (await getRecipes(null)).filter((r) => want.has(Number(r.parentRecipeId || r.id))).map((r) => (r.parentRecipeId ? r : {
    ...r, bookPageId: 'plan', bookPageTitle: 'עמוד משותף', bookPageOwnPrep: own, bookPageLead: leadId != null && Number(r.id) === Number(leadId),
  }));
  const products = await getProducts(true);
  const { pages, book } = await buildRecipeBookPages(recipes, {
    draft: true,
    groups: layout.groups,
    allSubs: layout.allSubCategories,
    productMap: new Map(products.map((p) => [p.id, p])),
    productCatalog: await getProductsCatalogLayout(),
  });
  const sizes = pages.length ? await book.measureRecipeBookPages(pages) : [];
  return pages.map((p, i) => ({ ...p, ...sizes[i] }));
}

/** מתכונים שדרך ההכנה שלהם מגיעה מתזרים חומר — לסימון «📝 הכנה» ברשימה */
let flowPrepRecipeIds = new Set();

/** דרך ההכנה העדכנית: מהתזרים כשהוא המקור. אם הקריאה נכשלת — מה ששמור במתכון */
async function withFlowPrep(recipes) {
  try {
    return await (await import('../process-materials.js?v=768')).withFlowPrep(recipes);
  } catch (err) {
    console.warn('קריאת דרך ההכנה מהתזרים נכשלה', err);
    return recipes;
  }
}

function recipeNotesFieldHTML(notes = '') {
  return `
      <div class="form-group recipe-notes-form-group">
        <label for="recipe-notes">הערות / דרך הכנה <span class="field-optional">(אופציונלי)</span></label>
        <textarea id="recipe-notes" class="recipe-notes-input" rows="6" maxlength="4000" placeholder="למשל: ללוש 8 דק׳, להניח לנוח במשך שעה, לאפות ב-180° עד זהב…">${escapeHtml(notes || '')}</textarea>
        <p class="form-hint">טקסט חופשי למתכון — לא חובה. נשמר עם המתכון ומופיע בתצוגה ובספר המתכונים.</p>
      </div>`;
}

/** שורה במצב «סדר» — רק גרירה. שאר הפעולות בטבלה */
function renderRecipeItem(r, index) {
  // בלי עטיפה: הגרירה מזיזה את השורה בתוך הרשימה, ועטיפה הייתה תוקעת אותה
  return `
    <div class="list-item recipe-list-item" data-recipe-id="${r.id}">
      <div class="product-order-col">
        <span class="recipe-order-num product-order-num" aria-label="מיקום ${index + 1}">${index + 1}</span>
        <span class="recipe-drag-handle product-drag-handle" role="button" tabindex="0" aria-label="גרור לשינוי סדר">⠿</span>
      </div>
      <div class="list-item-info"><div class="list-item-name">${escapeHtml(r.name)}</div></div>
    </div>`;
}

function saveExpandedRecipeGroups() {
  sessionStorage.setItem(EXPANDED_RECIPE_GROUPS_KEY, JSON.stringify([...expandedRecipeGroups]));
}

function saveExpandedRecipeCategories() {
  sessionStorage.setItem(EXPANDED_RECIPE_CATS_KEY, JSON.stringify([...expandedRecipeCategories]));
}

function categoryChipStyle(color) {
  const c = color || '#2563eb';
  return `background:${c}22;border-color:${c};color:color-mix(in srgb, ${c} var(--chip-ink, 100%), white)`;
}

function toggleRecipeGroupCard(card) {
  const id = recipeExpandKey(card.dataset.groupId);
  if (card.classList.toggle('is-expanded')) expandedRecipeGroups.add(id);
  else expandedRecipeGroups.delete(id);
  saveExpandedRecipeGroups();
  const toggle = card.querySelector('.category-group-toggle');
  if (toggle) toggle.setAttribute('aria-expanded', card.classList.contains('is-expanded') ? 'true' : 'false');
}

function toggleRecipeCategoryCard(card) {
  const id = recipeExpandKey(card.dataset.categoryId);
  if (card.classList.toggle('is-expanded')) expandedRecipeCategories.add(id);
  else expandedRecipeCategories.delete(id);
  saveExpandedRecipeCategories();
  const toggle = card.querySelector('.category-toggle');
  if (toggle) toggle.setAttribute('aria-expanded', card.classList.contains('is-expanded') ? 'true' : 'false');
}

function expandRecipeCategory(categoryId) {
  expandedRecipeCategories.add(recipeExpandKey(categoryId));
  saveExpandedRecipeCategories();
}

function ensureRecipeCatalogExpanded(layout) {
  if (expandedRecipeGroups.size || expandedRecipeCategories.size) return;
  for (const group of layout?.groups || []) {
    const n = (group.categories || []).reduce((sum, cat) => sum + (cat.recipes || []).length, 0);
    if (!n) continue;
    expandedRecipeGroups.add(recipeExpandKey(group.id));
    for (const cat of group.categories || []) {
      if ((cat.recipes || []).length) expandedRecipeCategories.add(recipeExpandKey(cat.id));
    }
  }
  if (expandedRecipeGroups.size) saveExpandedRecipeGroups();
  if (expandedRecipeCategories.size) saveExpandedRecipeCategories();
}

function renderRecipeSubCategoryCard(cat, catIndex) {
  const isExpanded = expandedRecipeCategories.has(recipeExpandKey(cat.id));
  const color = defaultColorForIndex(cat.id);
  return `
    <div class="card category-card${isExpanded ? ' is-expanded' : ''}" data-category-id="${cat.id}">
      <div class="section-header category-card-header">
        <div class="category-header-start">
          <div class="category-order-col">
            <span class="product-order-num category-order-num" aria-label="מיקום ${catIndex + 1}">${catIndex + 1}</span>
            <span class="product-drag-handle category-drag-handle" role="button" tabindex="0" aria-label="גרור לשינוי סדר">⠿</span>
          </div>
          <button type="button" class="category-toggle" aria-expanded="${isExpanded ? 'true' : 'false'}">
            <span class="category-chevron" aria-hidden="true"></span>
            <span class="category-chip cat-chip" style="${categoryChipStyle(color)}">${escapeHtml(cat.name)}</span>
            <span class="category-summary">${cat.recipes.length} מתכונים</span>
          </button>
        </div>
        <div class="category-actions">
          <button type="button" class="btn btn-secondary btn-sm btn-icon edit-recipe-sub" data-id="${cat.id}" data-name="${escapeHtml(cat.name)}" title="עריכה">✏️</button>
          <button type="button" class="btn btn-danger btn-sm btn-icon delete-recipe-sub" data-id="${cat.id}" data-name="${escapeHtml(cat.name)}" data-count="${cat.recipes.length}">🗑</button>
        </div>
      </div>
      <div class="category-products-area">
        ${cat.recipes.length === 0
    ? '<p class="category-products-empty">אין מתכונים בקטגוריה זו</p>'
    : `<div class="recipe-list" data-sub-id="${cat.id}">
             ${cat.recipes.map((r, i) => renderRecipeItem(r, i)).join('')}
           </div>`}
      </div>
    </div>`;
}

function renderRecipeGroupCard(group, groupIndex) {
  const totalRecipes = group.categories.reduce((s, c) => s + c.recipes.length, 0);
  const isExpanded = expandedRecipeGroups.has(recipeExpandKey(group.id));
  const color = defaultColorForIndex(group.id);
  const summary = `${group.categories.length} קטגוריות · ${totalRecipes} מתכונים`;
  return `
    <div class="card category-group-card${isExpanded ? ' is-expanded' : ''}" data-group-id="${group.id}">
      <div class="section-header category-group-header">
        <div class="category-header-start">
          <div class="category-order-col">
            <span class="product-order-num category-group-order-num" aria-label="מיקום ${groupIndex + 1}">${groupIndex + 1}</span>
            <span class="product-drag-handle category-group-drag-handle" role="button" tabindex="0" aria-label="גרור">⠿</span>
          </div>
          <button type="button" class="category-toggle category-group-toggle" aria-expanded="${isExpanded ? 'true' : 'false'}">
            <span class="category-chevron" aria-hidden="true"></span>
            <span class="category-group-chip" style="${categoryChipStyle(color)}">📂 ${escapeHtml(group.name)}</span>
            <span class="category-summary">${summary}</span>
          </button>
        </div>
        <div class="category-actions">
          <button type="button" class="btn btn-secondary btn-sm btn-icon edit-recipe-group" data-id="${group.id}" data-name="${escapeHtml(group.name)}" title="עריכה">✏️</button>
          <button type="button" class="btn btn-danger btn-sm btn-icon delete-recipe-group" data-id="${group.id}" data-name="${escapeHtml(group.name)}">🗑</button>
        </div>
      </div>
      <div class="category-group-body">
        ${group.categories.length === 0
    ? '<p class="category-products-empty">אין קטגוריות — הוסף מילית, בצק וכו׳</p>'
    : `<div class="category-list" data-group-id="${group.id}">
            ${group.categories.map((cat, i) => renderRecipeSubCategoryCard(cat, i)).join('')}
          </div>`}
      </div>
    </div>`;
}

function renderRecipeCatalogHTML(layout) {
  return `
    <p class="product-drag-hint">גוררים ⠿ לשינוי סדר. לחיצה על קבוצה או קטגוריה פותחת אותה.</p>
    <div class="category-group-list">
      ${layout.groups.map((g, i) => renderRecipeGroupCard(g, i)).join('')}
    </div>`;
}

/* ═════ רשימת המתכונים: טבלה צפופה (גרסה 705) ═════ */
const RECIPE_LIST_CAT_KEY = 'yitzurRecipeListCat';
let recipeListMode = ''; // '' | 'select' | 'order'

/** מים וקרח מהברז לא צריכים מחיר ספק */
const isTapWater = (name) => /^(מים|קרח)(\s|$)/.test(String(name || '').trim());

/** משקל, עלות וחומרים לכל מתכון — כולל התוספות, לפי גרסת ברירת המחדל */
export async function loadRecipeListStats(layout) {
  const [mats, suppliers] = await Promise.all([getRawMaterials(), getSuppliers()]);
  const ctx = buildRecipeMaterialContext(mats, suppliers);
  const rows = layout.allSubCategories.flatMap((c) => c.recipes);
  const stats = new Map();
  await Promise.all(rows.map(async (r) => {
    const all = await Promise.all([r, ...(r.subRecipes || [])].map((x) => getRecipe(x.id)));
    const ingredients = all.flatMap((x) => x?.ingredients || []);
    let cost = 0;
    let missing = 0;
    for (const ing of ingredients) {
      const { lineCost, status } = resolveIngredientDisplay(ing, ctx);
      cost += lineCost;
      if (status !== 'linked' && !isTapWater(ing.name)) missing += 1;
    }
    const kg = getRecipeWeightSummary(ingredients).totalRecipeKg;
    stats.set(Number(r.id), { kg, perKg: recipeCostPerKg(cost, kg), missing, names: ingredients.map((i) => String(i.name || '').toLowerCase()) });
  }));
  return stats;
}

export function recipeListTableHTML(layout, { selecting = false, canEdit = false } = {}) {
  const cats = layout.groups.flatMap((g) => g.categories).filter((c) => c.recipes.length);
  if (!cats.length) return '';
  const cols = selecting ? 5 : 4;
  let partial = false;
  const body = cats.map((cat) => `
      ${cats.length > 1 ? `<tr class="recipe-cat-row"><td colspan="${cols}">${escapeHtml(cat.name)}</td></tr>` : ''}
      ${cat.recipes.map((r) => {
    const st = layout.stats?.get(Number(r.id)) || {};
    if (st.perKg != null && st.missing) partial = true;
    const subs = (r.subRecipes || []).length;
    const prep = String(r.notes || '').trim() || r.prepSteps?.length || flowPrepRecipeIds.has(Number(r.id));
    const meta = [
      subs && (subs === 1 ? 'כולל תוספת' : `כולל ${subs} תוספות`), r.bookHidden && '🚫 לא בספר', r.bookPageId && `📄 ${escapeHtml(r.bookPageTitle || 'עמוד משותף')}`,
    ].filter(Boolean).join(' · ');
    return `
      <tr class="edit-row${selectedRecipeIds.has(r.id) && selecting ? ' is-open' : ''}" data-recipe-id="${r.id}">
        ${selecting ? `<td><input type="checkbox" class="edit-check" tabindex="-1"${selectedRecipeIds.has(r.id) ? ' checked' : ''}></td>` : ''}
        <td><button type="button" class="edit-open"><span class="stock-name">${escapeHtml(r.name)}${prep ? ' <span title="יש דרך הכנה">📝</span>' : ''}</span>${meta ? `<span class="stock-sub">${meta}</span>` : ''}</button></td>
        <td class="stock-num">${st.kg > 0 ? `${Math.round(st.kg * 10) / 10 || st.kg} ק״ג` : '—'}</td>
        <td class="stock-num${st.missing ? ' stock-muted' : ''}">${st.perKg != null ? st.perKg.toFixed(2) : '—'}</td>
        <td class="edit-col-more">${selecting || !canEdit ? '' : `<button type="button" class="edit-more" aria-label="פעולות ל${escapeHtml(r.name)}">⋯</button>`}</td>
      </tr>`;
  }).join('')}`).join('');
  return `
    <table class="stock-table edit-table recipe-table">
      <thead><tr>${selecting ? '<th class="edit-col-check"></th>' : ''}<th>מתכון</th><th class="recipe-col-kg">משקל</th><th class="recipe-col-cost">₪ לק״ג</th><th class="edit-col-more"></th></tr></thead>
      <tbody>${body}</tbody>
    </table>
    ${partial ? '<p class="stock-sub recipe-partial-note">מחיר באפור: לחלק מהחומרים עוד אין מחיר, ולכן הוא חלקי.</p>' : ''}`;
}

function recipeMenuHTML(actions) {
  return actions.map(([id, label, danger]) => `<button type="button" data-do="${id}"${danger ? ' class="stock-out"' : ''}>${label}</button>`).join('');
}

/** התוספת נערכת באותו עמוד עם המתכון. תוספת ריקה שכבר קיימת — לא יוצרים עוד אחת */
async function openRecipeWithAddition(container, recipeId, { productCatalog, layout, versionId = null, returnToView = false, draft = null }) {
  try {
    const recipe = await getRecipe(recipeId, { versionId });
    if (!recipe) return;
    const subs = await Promise.all((await getRecipeSubRecipes(recipeId)).map((x) => getRecipe(x.id)));
    if (!subs.some((x) => !x?.ingredients?.length)) {
      await addSubRecipe(recipeId, { name: `${recipe.name} — תוספת${subs.length ? ` ${subs.length + 1}` : ''}` });
      showToast('נוספה תוספת למתכון ✓');
    }
    closeModal();
    openRecipeForm(container, { recipe, productCatalog, layout, returnToView, draft: { ...(draft || {}), focusAddition: true } });
  } catch (err) {
    showToast(err.message || 'שגיאה');
  }
}

async function openBookShare(container, layout, ids) {
  const ui = await import('./recipe-book-share-ui.js?v=768');
  // בלי מתכונים שנבחרו — רשימת העמודים
  (ids.length ? ui.openSharedPageFor : ui.openSharedPagesList)({
    cats: layout.groups.flatMap((g) => g.categories),
    ids,
    prepIds: flowPrepRecipeIds,
    plan: (rowIds, how) => planSharedPage(layout, rowIds, how),
    onDone: () => { recipeListMode = ''; selectedRecipeIds.clear(); return renderRecipes(container); },
  });
}

/** כולם כבר מוסתרים → מחזיר לספר, אחרת מסתיר את כולם */
async function toggleBookHidden(container, rows) {
  try {
    const hide = rows.some((r) => !r.bookHidden);
    const { setBookHidden } = await import('../recipe-book-share.js?v=768');
    await setBookHidden(rows.map((r) => r.id), hide);
    showToast(hide ? 'לא יוצג בספר המתכונים ✓' : 'חזר לספר המתכונים ✓');
    recipeListMode = '';
    selectedRecipeIds.clear();
    renderRecipes(container);
  } catch (err) {
    showToast(err.message || 'השמירה נכשלה');
  }
}

function openRecipeActionsModal(container, r, { layout, productCatalog }) {
  openModal({
    title: r.name,
    bodyHTML: `<div class="stock-menu edit-actions">${recipeMenuHTML([
      ['view', '👁 צפייה'],
      ['edit', '✏️ עריכה'],
      ['kitchen', '👨‍🍳 מצב מטבח'],
      ['addition', (r.subRecipes || []).length ? '🥣 התוספת למתכון' : '🥣 הוספת תוספת למתכון'],
      ['move', '⇄ העבר לקטגוריה'],
      ['book-share', r.bookPageId ? `📄 העמוד המשותף${r.bookPageTitle ? ` «${escapeHtml(r.bookPageTitle)}»` : ''}` : '📄 הוספה לעמוד משותף בספר'],
      ['book-hide', r.bookHidden ? '📖 להציג בספר המתכונים' : '🚫 לא להציג בספר המתכונים'],
      ['delete', '🗑 מחיקה', true],
    ])}</div>`,
    footerHTML: '<button type="button" class="btn btn-secondary modal-cancel">סגור</button>',
  });
  document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);
  document.querySelector('.edit-actions')?.addEventListener('click', async (e) => {
    const act = e.target.closest('[data-do]')?.dataset.do;
    if (!act) return;
    if (act === 'move') { openMoveRecipesModal(container, layout.groups, [r.id]); return; }
    if (act === 'book-share') { await openBookShare(container, layout, [r.id]); return; }
    if (act === 'book-hide') { closeModal(); await toggleBookHidden(container, [r]); return; }
    if (act === 'addition' && !(r.subRecipes || []).length) { openRecipeWithAddition(container, r.id, { productCatalog, layout }); return; }
    closeModal();
    if (act === 'delete') {
      if (!confirm(`למחוק את המתכון «${r.name}»?`)) return;
      try {
        await deleteRecipe(r.id);
        selectedRecipeIds.delete(r.id);
        showToast('נמחק');
        renderRecipes(container);
      } catch (err) {
        showToast(err.message || 'שגיאה');
      }
      return;
    }
    const recipe = await getRecipe(r.id);
    if (!recipe) return;
    if (act === 'view') openRecipeView(container, recipe, { productCatalog, layout });
    if (act === 'edit' || act === 'addition') openRecipeForm(container, { recipe, productCatalog, layout });
    if (act === 'kitchen') (await import('./recipe-kitchen.js?v=768')).openRecipeKitchenMode(recipe);
  });
}

/** הטבלה המשותפת לצפייה ולעריכה. החיפוש והקטגוריה מרעננים רק את הטבלה, בלי לאבד את המקלדת */
function bindRecipeTable(container, { layout, productCatalog, mode }) {
  container._recipeLayout = layout;
  const host = container.querySelector('#recipe-table-host');
  const chips = container.querySelector('#recipe-cat-chips');
  const search = container.querySelector('#recipe-search');
  const searchKey = mode === 'edit' ? RECIPE_EDIT_SEARCH_KEY : RECIPE_SEARCH_KEY;
  const canEdit = canEditRecipes(getCurrentUserRole());
  const selecting = mode === 'edit' && recipeListMode === 'select';
  const all = layout.allSubCategories.flatMap((c) => c.recipes);
  const cats = layout.groups.flatMap((g) => g.categories).filter((c) => c.recipes.length);
  let cat = sessionStorage.getItem(RECIPE_LIST_CAT_KEY) || '';
  if (!cats.some((c) => String(c.id) === cat)) cat = '';

  const draw = () => {
    const q = search.value;
    // חיפוש עובר על כל הקטגוריות
    const shown = q.trim() ? filterRecipeLayout(layout, q) : {
      ...layout,
      groups: layout.groups.map((g) => ({ ...g, categories: g.categories.filter((c) => !cat || String(c.id) === cat) })),
    };
    chips.innerHTML = cats.length < 2 ? '' : [['', 'הכול', all.length], ...cats.map((c) => [String(c.id), c.name, c.recipes.length])]
      .map(([id, name, n]) => `<button type="button" class="stock-chip${!q.trim() && id === cat ? ' active' : ''}" data-cat="${id}">${escapeHtml(name)} ${n}</button>`).join('');
    host.innerHTML = recipeListTableHTML(shown, { selecting, canEdit })
      || `<p class="stock-empty">${q.trim() ? 'לא נמצאו מתכונים לחיפוש הזה' : 'אין מתכונים עדיין'}</p>`;
  };
  search.addEventListener('input', () => {
    sessionStorage.setItem(searchKey, search.value);
    draw();
  });
  chips.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-cat]');
    if (!btn) return;
    cat = btn.dataset.cat;
    sessionStorage.setItem(RECIPE_LIST_CAT_KEY, cat);
    search.value = '';
    sessionStorage.removeItem(searchKey);
    draw();
  });
  host.addEventListener('click', async (e) => {
    const row = e.target.closest('.edit-row');
    const r = row && all.find((x) => String(x.id) === row.dataset.recipeId);
    if (!r) return;
    if (selecting) {
      if (selectedRecipeIds.has(r.id)) selectedRecipeIds.delete(r.id);
      else selectedRecipeIds.add(r.id);
      row.classList.toggle('is-open', selectedRecipeIds.has(r.id));
      row.querySelector('.edit-check').checked = selectedRecipeIds.has(r.id);
      updateRecipeSelectionBar(container);
      updateSelectionFit(container, layout);
      return;
    }
    if (e.target.closest('.edit-more')) { openRecipeActionsModal(container, r, { layout, productCatalog }); return; }
    const recipe = await getRecipe(r.id);
    if (!recipe) return;
    if (mode === 'edit' && canEdit) openRecipeForm(container, { recipe, productCatalog, layout });
    else openRecipeView(container, recipe, { productCatalog, layout });
  });
  draw();
}

function bindRecipeToolsMenu(container, onAction) {
  const btn = container.querySelector('#recipe-tools-btn');
  const menu = container.querySelector('#recipe-tools-menu');
  btn?.addEventListener('click', () => {
    menu.hidden = !menu.hidden;
    btn.setAttribute('aria-expanded', String(!menu.hidden));
  });
  menu?.addEventListener('click', (e) => {
    const act = e.target.closest('[data-do]')?.dataset.do;
    if (!act) return;
    menu.hidden = true;
    onAction(act);
  });
}

function bindCatalogToggles(container) {
  container.querySelectorAll('.category-group-toggle').forEach((btn) => {
    btn.addEventListener('click', () => {
      const card = btn.closest('.category-group-card');
      if (card) toggleRecipeGroupCard(card);
    });
  });
  container.querySelectorAll('.category-card .category-toggle').forEach((btn) => {
    btn.addEventListener('click', () => {
      const card = btn.closest('.category-card');
      if (card) toggleRecipeCategoryCard(card);
    });
  });
}

export function recipesMeta() {
  const saved = sessionStorage.getItem(RECIPE_TAB_KEY) || 'browse';
  const tab = canAccessRecipeTab(getCurrentUserRole(), saved) ? saved : 'browse';
  const meta = RECIPE_TABS[tab];
  return { title: 'מתכונים', subtitle: meta?.subtitle || '' };
}

/** פתיחת מתכון אחרי ניווט מעמדת מוצרים */
export function requestOpenRecipe(recipeId) {
  const id = Number(recipeId);
  if (!id) return;
  try {
    sessionStorage.setItem(PENDING_RECIPE_KEY, String(id));
    sessionStorage.setItem(RECIPE_TAB_KEY, 'browse');
  } catch { /* ignore */ }
}

function consumePendingRecipe() {
  try {
    const id = Number(sessionStorage.getItem(PENDING_RECIPE_KEY) || '');
    if (!id) return null;
    sessionStorage.removeItem(PENDING_RECIPE_KEY);
    return id;
  } catch {
    return null;
  }
}

/** שיתוף/הדפסת כרטיס אפייה למוצר בודד (מפרופיל מוצר) */
export async function shareBakingForProduct(productId) {
  const pid = Number(productId);
  if (!pid) throw new Error('מוצר לא תקין');
  const productCatalog = await getProductsCatalogLayout();
  const bakingIndex = await buildProductBakingIndex();
  const allItems = collectBakingProductItems(productCatalog, bakingIndex)
    .filter((item) => Number(item.productId) === pid);
  const byOven = splitBakingItemsByOven(allItems);
  if (!byOven.large.length && !byOven.small.length) {
    throw new Error('אין פרופיל אפייה לשיתוף למוצר זה');
  }
  const html = buildBakingPrintHtml({
    viewMode: 'product',
    largeItems: byOven.large,
    smallItems: byOven.small,
    printedAt: new Date().toLocaleString('he-IL'),
  });
  return shareBakingHtml(html, { viewMode: 'product' });
}

export async function renderRecipes(container) {
  const tab = getRecipeTab(container);
  container.dataset.recipeTab = tab;
  syncRecipesSubNav(tab);
  updateRecipesHeader();

  const [layout, productCatalog] = await Promise.all([
    getRecipesCatalogLayout(),
    getProductsCatalogLayout(),
  ]);

  if (!layout.groups.length) {
    const seeded = await ensureRecipeTypeCatalog();
    if (seeded) return renderRecipes(container);
  }

  if (tab === 'browse' || tab === 'edit') {
    flowPrepRecipeIds = await import('../process-materials.js?v=768').then((m) => m.recipeIdsWithFlowPrep()).catch(() => new Set());
  }

  if (tab === 'browse' || tab === 'edit') layout.stats = await loadRecipeListStats(layout);

  if (container.dataset.recipeBook === '1' && tab === 'browse') {
    const products = await getProducts(true);
    const productMap = new Map(products.map((p) => [p.id, p]));
    return renderRecipeBook(container, { groups: layout.groups, allSubs: layout.allSubCategories, productMap, productCatalog });
  }

  ensureRecipeCatalogExpanded(layout);

  if (tab === 'browse' || tab === 'edit') {
    // אחרי שמירה חוזרים לאותו מקום ברשימה
    const top = container._recipeListTab === tab ? container.scrollTop : 0;
    if (tab === 'browse') await renderRecipesBrowse(container, { layout, productCatalog });
    else await renderRecipesEdit(container, { layout, productCatalog });
    container._recipeListTab = tab;
    container.scrollTop = top;
    return undefined;
  }
  container._recipeListTab = '';
  if (tab === 'baking') return renderRecipesBaking(container, { layout, productCatalog });
  if (tab === 'machines') return renderRecipesMachines(container, { productCatalog });
  if (tab === 'portions') return renderRecipesPortions(container, { productCatalog });
  if (tab === 'ratio') return renderRecipesRatio(container, { layout });
}

async function renderRecipesBrowse(container, { layout, productCatalog }) {
  const canEdit = canEditRecipes(getCurrentUserRole());
  container.innerHTML = `
    <div class="card stock-card">
      <div class="stock-bar">
        <input type="search" id="recipe-search" placeholder="מתכון או חומר גלם" value="${escapeHtml(sessionStorage.getItem(RECIPE_SEARCH_KEY) || '')}" autocomplete="off">
        ${canEdit ? '<button type="button" class="btn btn-primary" id="new-recipe-btn">+ מתכון</button>' : ''}
        <button type="button" class="edit-more" id="recipe-tools-btn" aria-label="ספר, הדפסה, בדיקה וליקוט" aria-expanded="false">⋯</button>
      </div>
      <div class="stock-menu" id="recipe-tools-menu" hidden>${recipeMenuHTML([
    ['pick', '🧺 דף ליקוט חומרים להיום'],
    ['book', '📖 ספר המתכונים'],
    ['print', '🖨 הדפסת הספר'],
    ['health', '🩺 בדיקת תקינות'],
  ])}</div>
      <div class="stock-chips" id="recipe-cat-chips"></div>
      <div id="recipe-table-host"></div>
    </div>`;

  bindRecipeToolsMenu(container, async (act) => {
    try {
      if (act === 'pick') await (await import('./recipe-kitchen.js?v=768')).openRecipePickList();
      if (act === 'health') await openRecipeHealthCheck(container, { layout, productCatalog });
      if (act === 'book' || act === 'print') {
        container.dataset.recipeBook = '1';
        await renderRecipes(container);
        if (act === 'print') document.getElementById('print-recipe-book')?.click();
      }
    } catch (err) {
      showToast(err.message || 'שגיאה');
    }
  });
  container.querySelector('#new-recipe-btn')?.addEventListener('click', () => openNewRecipeBuilder(container, { layout, productCatalog }));
  bindRecipeTable(container, { layout, productCatalog, mode: 'browse' });

  const pendingRecipeId = consumePendingRecipe();
  if (pendingRecipeId) {
    setTimeout(async () => {
      try {
        const recipe = await getRecipe(pendingRecipeId);
        if (recipe) openRecipeView(container, recipe, { productCatalog, layout });
        else showToast('המתכון לא נמצא');
      } catch (err) {
        showToast(err.message || 'לא ניתן לפתוח מתכון');
      }
    }, 120);
  }
}

async function renderRecipesEdit(container, { layout, productCatalog }) {
  if (recipeListMode === 'order') return renderRecipesOrder(container, { layout });
  const selecting = recipeListMode === 'select';
  container.innerHTML = `
    <div class="card stock-card">
      <div class="stock-bar">
        <input type="search" id="recipe-search" placeholder="מתכון או חומר גלם" value="${escapeHtml(sessionStorage.getItem(RECIPE_EDIT_SEARCH_KEY) || '')}" autocomplete="off">
        <button type="button" class="btn btn-primary" id="new-recipe-btn">+ מתכון</button>
        <button type="button" class="edit-more" id="recipe-tools-btn" aria-label="ייבוא וקטגוריות" aria-expanded="false">⋯</button>
      </div>
      <input type="file" id="recipe-word-file" hidden accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document">
      <div class="stock-menu" id="recipe-tools-menu" hidden>${recipeMenuHTML([
    ['ai-scan', '📷 סריקת מתכונים (AI)'],
    ['book-pages', '📄 עמודים משותפים בספר'],
    ['word', '📥 ייבוא מתכונים מ-Word'],
    ['cats', '⚙️ ניהול קטגוריות'],
    ['add-cat', '+ קטגוריה'],
    ['add-group', '+ קבוצת סידור'],
    ['delete-all', '🗑 מחיקת כל המתכונים', true],
  ])}</div>
      <div class="stock-chips">
        <button type="button" class="stock-chip${selecting ? ' active' : ''}" id="recipe-select-btn" aria-pressed="${selecting}">☑ בחירה</button>
        <button type="button" class="stock-chip" id="recipe-order-btn">↕ סדר</button>
      </div>
      <div class="stock-chips" id="recipe-cat-chips"></div>
      <div id="recipe-table-host"></div>
      <div class="edit-move-bar" id="recipe-selection-bar" hidden>
        <p id="recipe-selection-fit" role="status"></p>
        <button type="button" class="btn btn-secondary" id="recipe-clear-selection">ביטול</button>
        <button type="button" class="btn btn-secondary" id="recipe-hide-selected">📖 הצג / הסתר בספר</button>
        <button type="button" class="btn btn-secondary" id="recipe-share-selected">📄 עמוד משותף</button>
        <button type="button" class="btn btn-primary" id="recipe-move-selected">⇄ העבר <span class="recipe-selection-count"></span></button>
      </div>
    </div>`;

  const setMode = (mode) => {
    recipeListMode = mode;
    selectedRecipeIds.clear();
    renderRecipes(container);
  };
  container.querySelector('#recipe-select-btn').addEventListener('click', () => setMode(selecting ? '' : 'select'));
  container.querySelector('#recipe-order-btn').addEventListener('click', () => setMode('order'));
  container.querySelector('#recipe-clear-selection').addEventListener('click', () => setMode(''));
  container.querySelector('#recipe-move-selected').addEventListener('click', () => {
    if (selectedRecipeIds.size) openMoveRecipesModal(container, layout.groups, [...selectedRecipeIds]);
  });
  container.querySelector('#recipe-share-selected').addEventListener('click', () => {
    openBookShare(container, layout, [...selectedRecipeIds]).catch((err) => showToast(err.message || 'שגיאה'));
  });
  container.querySelector('#recipe-hide-selected').addEventListener('click', () => {
    toggleBookHidden(container, layout.allSubCategories.flatMap((c) => c.recipes).filter((r) => selectedRecipeIds.has(r.id)));
  });
  container.querySelector('#new-recipe-btn').addEventListener('click', () => openNewRecipeBuilder(container, { layout, productCatalog }));

  container.querySelector('#recipe-word-file').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const parsed = await parseRecipesFromDocxFile(file);
      if (parsed._parseWarning) showToast(parsed._parseWarning);
      openImportPreview(container, parsed, { groups: await getRecipeGroups(), subs: [] });
    } catch (err) {
      showToast(err.message || 'שגיאה');
    }
  });

  bindRecipeToolsMenu(container, async (act) => {
    try {
      if (act === 'ai-scan') await (await import('./recipe-scan-ui.js?v=768')).openRecipeScan({ onDone: () => renderRecipes(container) });
      if (act === 'book-pages') await openBookShare(container, layout, []);
      if (act === 'word') container.querySelector('#recipe-word-file').click();
      if (act === 'cats') openCategoryManager(container, { groups: layout.groups });
      if (act === 'add-cat') openSubCategoryForm(container, layout.groups);
      if (act === 'add-group') {
        const name = prompt('שם קבוצת סידור:', RECIPE_SORT_GROUP_DEFAULT);
        if (!name?.trim()) return;
        await addRecipeGroup({ name: name.trim(), linkedCategoryGroupId: null });
        showToast('נוסף ✓');
        renderRecipes(container);
      }
      if (act === 'delete-all') {
        const count = layout.allSubCategories.reduce((n, c) => n + c.recipes.length, 0);
        if (!count) { showToast('אין מתכונים למחיקה'); return; }
        if (!confirm(`למחוק את כל ${count} המתכונים?\n\nהפעולה בלתי הפיכה. הקטגוריות יישארו — תוכל לייבא מחדש מ-Word.`)) return;
        await deleteAllRecipes();
        selectedRecipeIds.clear();
        showToast(`נמחקו ${count} מתכונים ✓`);
        renderRecipes(container);
      }
    } catch (err) {
      showToast(err.message || 'שגיאה');
    }
  });

  bindRecipeTable(container, { layout, productCatalog, mode: 'edit' });
  updateRecipeSelectionBar(container);
  updateSelectionFit(container, layout);
  return undefined;
}

/** מצב «סדר»: גרירת מתכונים, קטגוריות וקבוצות */
function renderRecipesOrder(container, { layout }) {
  container.innerHTML = `
    <div class="stock-bar edit-order-bar">
      <strong>סידור המתכונים</strong>
      <button type="button" class="btn btn-primary" id="recipe-order-done">✓ סיום</button>
    </div>
    ${renderRecipeCatalogHTML(layout)}`;
  container.querySelector('#recipe-order-done').addEventListener('click', () => {
    recipeListMode = '';
    renderRecipes(container);
  });
  bindCatalogToggles(container);

  container.querySelectorAll('.edit-recipe-group').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      openEditSortGroupForm(container, {
        id: Number(btn.dataset.id),
        name: btn.dataset.name,
      });
    });
  });

  container.querySelectorAll('.delete-recipe-group').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!confirm(`למחוק קבוצת סידור "${btn.dataset.name}"?`)) return;
      try {
        await deleteRecipeGroup(Number(btn.dataset.id));
        showToast('נמחק');
        renderRecipes(container);
      } catch (err) {
        showToast(err.message || 'שגיאה');
      }
    });
  });

  container.querySelectorAll('.edit-recipe-sub').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      openEditSubCategoryForm(container, {
        id: Number(btn.dataset.id),
        name: btn.dataset.name,
        groups: layout.groups,
      });
    });
  });

  container.querySelectorAll('.delete-recipe-sub').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (Number(btn.dataset.count) > 0) {
        showToast('יש מתכונים בקטגוריה — העבר או מחק קודם');
        return;
      }
      if (!confirm(`למחוק קטגוריה "${btn.dataset.name}"?`)) return;
      try {
        await deleteRecipeSubCategory(Number(btn.dataset.id));
        showToast('נמחק');
        renderRecipes(container);
      } catch (err) {
        showToast(err.message || 'שגיאה');
      }
    });
  });

  bindRecipeDragLists(container, async (orderedIds, subId) => {
    await setRecipeOrder(subId, orderedIds);
  });

  bindCategoryGroupDragList(container, async (groupIds) => {
    await setRecipeGroupOrder(groupIds);
  });

  bindCategoryDragList(container, async (categoryIds, groupId) => {
    await setRecipeSubCategoryOrder(groupId, categoryIds);
  });
}

async function renderRecipesRatio(container, { layout }) {
  const catOptions = buildRecipeCategorySelectOptions(layout);
  const savedCatId = sessionStorage.getItem(RATIO_CAT_KEY);
  const savedRecipeId = sessionStorage.getItem(RATIO_RECIPE_KEY);
  const defaultCatId = (savedCatId && catOptions.includes(`value="${savedCatId}"`))
    ? savedCatId
    : findFirstRecipeCategoryId(layout);
  const recipeOptions = buildRecipeSelectOptionsForCategory(layout, defaultCatId, savedRecipeId);
  const defaultRecipeId = savedRecipeId && recipeOptions.includes(`value="${savedRecipeId}"`)
    ? savedRecipeId
    : null;

  container.innerHTML = `
    <div class="card recipe-ratio-card">
      <div class="card-title">מחשבון יחס</div>
      <p class="form-hint" style="margin-bottom:12px">סמן חומר גלם, הזן כמות יעד — או משקל יחידה ומספר יחידות. החישוב מסתנכרן בין השדות.</p>
      ${catOptions ? `
      <div class="form-group">
        <label>קטגוריית מתכון</label>
        <select id="ratio-tab-cat-pick">${buildRecipeCategorySelectOptions(layout, defaultCatId)}</select>
      </div>
      <div class="form-group">
        <label>מתכון</label>
        <select id="ratio-tab-recipe-pick">${recipeOptions}</select>
      </div>
      <div id="ratio-tab-host"></div>` : `
      <div class="empty-state" style="padding:24px 0">
        <p>אין מתכונים עם חומרי גלם</p>
        <button type="button" class="btn btn-primary btn-sm" id="ratio-go-edit">עבור לעריכה ובנייה</button>
      </div>`}
    </div>`;

  document.getElementById('ratio-go-edit')?.addEventListener('click', () => switchRecipeTab('edit'));

  const catPick = document.getElementById('ratio-tab-cat-pick');
  const pick = document.getElementById('ratio-tab-recipe-pick');
  const host = document.getElementById('ratio-tab-host');

  const refreshRecipeOptions = () => {
    const catId = catPick?.value;
    if (catId) sessionStorage.setItem(RATIO_CAT_KEY, catId);
    if (!pick) return;
    const prev = pick.value;
    pick.innerHTML = buildRecipeSelectOptionsForCategory(layout, catId, prev);
    if (!pick.value && pick.options.length) pick.selectedIndex = 0;
  };

  const loadRecipe = async () => {
    const id = pick?.value;
    if (id) sessionStorage.setItem(RATIO_RECIPE_KEY, id);
    const recipe = await getRecipe(Number(id));
    if (!recipe || !host) return;
    bindRatioCalculator(recipe, host, {
      onVersionSaved: async (vid) => {
        const updated = await getRecipe(Number(id), { versionId: vid });
        bindRatioCalculator(updated, host, {
          onVersionSaved: async (v2) => {
            const again = await getRecipe(Number(id), { versionId: v2 });
            bindRatioCalculator(again, host);
          },
        });
      },
    });
  };

  catPick?.addEventListener('change', () => {
    refreshRecipeOptions();
    loadRecipe();
  });
  pick?.addEventListener('change', loadRecipe);

  if (catOptions) {
    refreshRecipeOptions();
    if (defaultRecipeId && pick) pick.value = defaultRecipeId;
    await loadRecipe();
  }
}

function bakingSourceLabel(source) {
  if (source === 'product') return 'שיוך מוצר';
  if (source === 'category') return 'שיוך קטגוריה';
  if (source === 'group') return 'מירושת קבוצה';
  return '';
}

function pushOvenItems(base, profile, ovens, target) {
  for (const oven of ovens) {
    target.push({
      ...base,
      profile,
      profileId: profile.id,
      ovenType: oven.ovenType,
      ovenLabel: oven.label,
      baking: {
        hasBaking: true,
        bakeTempC: oven.bakeTempC,
        bakeTimeMinutes: oven.bakeTimeMinutes,
        bakeSteamSeconds: oven.bakeSteamSeconds,
        bakeDryMinutes: oven.bakeDryMinutes,
        bakeOvenType: oven.ovenType,
        profileName: profile.name,
      },
    });
  }
}

/**
 * Categories with a baking profile (category scope or inherited group scope), catalog order.
 * מוצר עם פרופיל משלו (שונה מזה של הקטגוריה) מקבל שורה משלו מתחת לקטגוריה — המוצר מנצח.
 */
function collectBakingCategoryItems(productCatalog, bakingIndex) {
  const items = [];
  const walk = (categories, groupName, groupId) => {
    for (const cat of categories || []) {
      let resolved = bakingIndex.byCategoryId?.get(Number(cat.id));
      if (!resolved && groupId) {
        resolved = bakingIndex.byGroupId?.get(Number(groupId));
      }
      const categoryPath = groupName ? `${groupName} › ${cat.name}` : cat.name;
      const catProfileId = resolved?.profile ? Number(resolved.profile.id) : null;
      const ovens = resolved?.profile ? getEnabledBakingOvens(resolved.profile) : [];
      if (ovens.length) pushOvenItems({
        rowType: 'category',
        categoryId: cat.id,
        categoryName: cat.name,
        categoryPath,
        groupId: groupId || null,
        groupName: groupName || '',
        productId: null,
        productName: cat.name,
        source: resolved.source,
        scopeName: resolved.scopeName,
      }, resolved.profile, ovens, items);
      for (const product of cat.products || []) {
        if (product.active === false) continue;
        const own = bakingIndex.byProductId?.get(Number(product.id));
        if (!own?.profile || own.source !== 'product') continue;
        if (Number(own.profile.id) === catProfileId) continue;
        const productOvens = getEnabledBakingOvens(own.profile);
        if (!productOvens.length) continue;
        pushOvenItems({
          rowType: 'product',
          isProductOverride: true,
          product,
          productId: product.id,
          productName: product.name,
          categoryId: cat.id,
          categoryName: product.name,
          parentCategoryName: cat.name,
          categoryPath,
          groupId: groupId || null,
          groupName: groupName || '',
          source: 'product',
          scopeName: null,
        }, own.profile, productOvens, items);
      }
    }
  };
  for (const group of productCatalog?.groups || []) {
    walk(group.categories, group.name, group.id);
  }
  walk(productCatalog?.ungrouped || [], '', null);
  return items;
}

/** Products with baking, catalog order (groups → categories → products). */
function collectBakingProductItems(productCatalog, bakingIndex) {
  const items = [];
  const walk = (categories, groupName) => {
    for (const cat of categories || []) {
      const categoryPath = groupName ? `${groupName} › ${cat.name}` : cat.name;
      for (const product of cat.products || []) {
        if (product.active === false) continue;
        const resolved = bakingIndex.byProductId.get(Number(product.id));
        if (!resolved) continue;
        const profile = resolved.profile;
        const ovens = getEnabledBakingOvens(profile);
        if (!ovens.length) continue;
        pushOvenItems({
          rowType: 'product',
          product,
          productId: product.id,
          productName: product.name,
          categoryPath,
          categoryId: cat.id,
          groupName: groupName || '',
          source: resolved.source,
          scopeName: resolved.scopeName,
        }, profile, ovens, items);
      }
    }
  };
  for (const group of productCatalog?.groups || []) {
    walk(group.categories, group.name);
  }
  walk(productCatalog?.ungrouped || [], '');
  return items;
}

/** דף אפיות A4 — המסמך המלא לפי התצוגה (קטגוריות / מוצרים). מיוצא גם לבדיקות. */
export async function buildBakingA4Html(productCatalog, viewMode = 'category') {
  const bakingIndex = await buildProductBakingIndex();
  const items = viewMode === 'category'
    ? collectBakingCategoryItems(productCatalog, bakingIndex)
    : collectBakingProductItems(productCatalog, bakingIndex);
  const byOven = splitBakingItemsByOven(items);
  if (!byOven.large.length && !byOven.small.length) return null;
  const { buildBakingA4Document } = await import('../baking-a4.js?v=768');
  return buildBakingA4Document({
    viewMode,
    largeItems: byOven.large,
    smallItems: byOven.small,
    printedAt: new Date().toLocaleDateString('he-IL'),
  });
}

/** דף A4 של הפרופילים עצמם — בלי מוצרים וקטגוריות. מיוצא גם לבדיקות. */
export async function buildBakingProfilesA4Html(profiles) {
  const items = (profiles || []).flatMap((profile) => getEnabledBakingOvens(profile).map((oven) => ({
    ovenType: oven.ovenType,
    notes: profile.notes || '',
    baking: { ...oven, profileName: profile.name },
  })));
  if (!items.length) return null;
  const byOven = splitBakingItemsByOven(items);
  const { buildBakingA4Document } = await import('../baking-a4.js?v=768');
  return buildBakingA4Document({
    viewMode: 'profiles',
    largeItems: byOven.large,
    smallItems: byOven.small,
    printedAt: new Date().toLocaleDateString('he-IL'),
  });
}

function splitBakingItemsByOven(items) {
  return {
    large: items.filter((i) => i.ovenType === 'large'),
    small: items.filter((i) => i.ovenType === 'small'),
  };
}

function getBakingViewMode(container) {
  return container?.dataset?.bakingViewMode
    || sessionStorage.getItem(BAKING_VIEW_KEY)
    || 'category';
}

function setBakingViewMode(container, mode) {
  sessionStorage.setItem(BAKING_VIEW_KEY, mode);
  if (container) container.dataset.bakingViewMode = mode;
}

/** Group items by catalog group, preserving insertion (catalog) order. */
function groupBakingItemsByCatalogGroup(items) {
  const map = new Map();
  for (const item of items) {
    const key = item.groupName || item.categoryPath?.split(' › ')[0] || 'ללא קבוצה';
    if (!map.has(key)) map.set(key, { key, label: key, items: [] });
    map.get(key).items.push(item);
  }
  return [...map.values()];
}

/** Group product items by category path, preserving catalog order. */
function groupBakingProductsByCategoryOrder(items) {
  const map = new Map();
  for (const item of items) {
    const key = item.categoryPath || 'אחר';
    if (!map.has(key)) map.set(key, { key, label: key, items: [] });
    map.get(key).items.push(item);
  }
  return [...map.values()];
}

const hasBakingValue = (value) => value != null && value !== '';

function renderBakingParamsCells(baking, { steam = true, dry = true } = {}) {
  const cell = (value, unit) => `<td class="baking-col-param">${hasBakingValue(value) ? escapeHtml(`${value}${unit}`) : '—'}</td>`;
  return [
    cell(baking.bakeTempC || null, '°'),
    cell(baking.bakeTimeMinutes, ' דק׳'),
    steam ? cell(baking.bakeSteamSeconds, ' שנ׳') : '',
    dry ? cell(baking.bakeDryMinutes, ' דק׳') : '',
  ].join('');
}

function bakingProfileCountsText(productCount, recipeCount, scopeCounts = {}) {
  return [
    [scopeCounts.groups, 'קבוצות'], [scopeCounts.categories, 'קטגוריות'], [productCount, 'מוצרים'], [recipeCount, 'מתכונים'],
  ].filter(([n]) => n > 0).map(([n, label]) => `${n} ${label}`).join(' · ') || 'עוד לא שויך';
}

function renderBakingProfileCatalogRow(profile, productCount, recipeCount, scopeCounts = {}) {
  const ovens = getEnabledBakingOvens(profile);
  const notes = String(profile.notes || '').trim().replace(/\s*\n\s*/g, ' · ');
  return `
    <div class="baking-profile-row baking-profile-row--clickable" data-profile-id="${profile.id}" role="button" tabindex="0">
      <div class="baking-profile-row-main">
        <div class="baking-profile-title"><strong class="baking-profile-name">${escapeHtml(profile.name)}</strong> <span class="baking-profile-count">${bakingProfileCountsText(productCount, recipeCount, scopeCounts)}</span></div>
        <div class="baking-profile-ovens">${ovens.length
    ? ovens.map((o) => `<span class="baking-profile-meta">${escapeHtml(`${o.label.replace('תנור ', '')}: ${formatOvenBakeParamsLine(o)}`)}</span>`).join('')
    : '<span class="baking-profile-meta">—</span>'}</div>
        ${notes ? `<div class="baking-profile-notes">${escapeHtml(notes)}</div>` : ''}
      </div>
      <button type="button" class="btn btn-secondary btn-sm btn-icon baking-profile-menu-btn" data-id="${profile.id}" title="אפשרויות" aria-label="אפשרויות — ${escapeHtml(profile.name)}" aria-haspopup="dialog">⋮</button>
    </div>`;
}

/** תפריט קצר: כל אפשרות היא כפתור ברוחב מלא. items: [{ label, danger, run }] */
function openBakingMenu(title, items, noteText = '') {
  openModal({
    title,
    bodyHTML: `${noteText ? `<p class="baking-menu-note">${escapeHtml(noteText)}</p>` : ''}
      <div class="baking-menu">${items.map((item, i) => `
        <button type="button" class="btn ${item.danger ? 'btn-danger' : 'btn-secondary'}" data-baking-menu="${i}">${escapeHtml(item.label)}</button>`).join('')}
      </div>`,
    footerHTML: '<button type="button" class="btn btn-secondary modal-cancel">סגור</button>',
  });
  document.querySelector('#modal-footer .modal-cancel')?.addEventListener('click', closeModal);
  document.querySelectorAll('#modal-body [data-baking-menu]').forEach((btn) => {
    btn.addEventListener('click', () => {
      closeModal();
      items[Number(btn.dataset.bakingMenu)].run();
    });
  });
}

function renderBakingListRow(item, isCategory, cols) {
  const override = isCategory && item.isProductOverride;
  const name = (isCategory && !override ? item.categoryName : '') || item.productName || '';
  const parts = override
    ? [item.baking.profileName, `מוצר ב${item.parentCategoryName || 'קטגוריה'}`]
    : [item.baking.profileName, item.source === 'group' ? bakingSourceLabel(item.source) : ''];
  // שם פרופיל זהה לשם השורה לא מוסיף מידע — חוסכים שורה
  const secondary = parts.filter((part) => part && part !== name).join(' · ');
  const rowClass = isCategory && !override ? 'baking-category-row' : 'baking-product-row';
  const idAttr = isCategory && !override ? `data-category-id="${item.categoryId}"` : `data-product-id="${item.productId}"`;
  return `
            <tr class="baking-row ${rowClass}${override ? ' baking-override-row' : ''}" data-profile-id="${item.profileId}" ${idAttr} role="button" tabindex="0">
              <td class="baking-col-name">
                <strong class="baking-recipe-name">${override ? '↳ ' : ''}${escapeHtml(name)}</strong>
                ${secondary ? `<span class="baking-recipe-path">${escapeHtml(secondary)}</span>` : ''}
              </td>
              ${renderBakingParamsCells(item.baking, cols)}
            </tr>`;
}

function renderBakingOvenSection(ovenType, label, items, viewMode) {
  const isCategory = viewMode === 'category';
  const head = `
      <div class="baking-oven-section-header">
        <h2 class="baking-oven-section-title">${escapeHtml(label)}</h2>
        <span class="baking-oven-section-count">${items.length} ${isCategory ? 'קטגוריות' : 'מוצרים'}</span>
      </div>`;
  if (!items.length) {
    return `
    <section class="baking-oven-section baking-oven-section--${ovenType} baking-oven-section--empty">${head}
      <p class="form-hint baking-oven-section-empty">${isCategory ? 'אין קטגוריות עם פרופיל אפייה לתנור זה' : 'אין מוצרים משויכים לתנור זה'}</p>
    </section>`;
  }
  const groups = isCategory
    ? groupBakingItemsByCatalogGroup(items)
    : groupBakingProductsByCategoryOrder(items);
  // עמודות קיטור / יבוש מוצגות רק כשיש בהן ערך כלשהו
  const cols = {
    steam: items.some((item) => hasBakingValue(item.baking.bakeSteamSeconds)),
    dry: items.some((item) => hasBakingValue(item.baking.bakeDryMinutes)),
  };
  const colCount = 3 + (cols.steam ? 1 : 0) + (cols.dry ? 1 : 0);
  return `
    <section class="card baking-oven-section baking-oven-section--${ovenType}">${head}
      <div class="baking-table-wrap">
        <table class="baking-table">
          <thead>
            <tr>
              <th scope="col" class="baking-col-name">${isCategory ? 'קטגוריה' : 'מוצר'}</th>
              <th scope="col" class="baking-col-param">טמפ׳</th>
              <th scope="col" class="baking-col-param">זמן</th>
              ${cols.steam ? '<th scope="col" class="baking-col-param">קיטור</th>' : ''}
              ${cols.dry ? '<th scope="col" class="baking-col-param">יבוש</th>' : ''}
            </tr>
          </thead>
          <tbody>${groups.map((group) => `
            <tr class="baking-group-row"><th colspan="${colCount}" scope="colgroup">${escapeHtml(group.label)}</th></tr>
            ${group.items.map((item) => renderBakingListRow(item, isCategory, cols)).join('')}`).join('')}
          </tbody>
        </table>
      </div>
    </section>`;
}

function openBakingShareChooser(productCatalog, { defaultMode = 'category' } = {}) {
  openModal({
    title: 'שיתוף אפיות',
    bodyHTML: `
      <p class="form-hint" style="margin-top:0">בחרו סוג רשימה · ייפתח Share (אפשר לשלוח או להדפיס) · תנור גדול ותנור קטן בעמודים נפרדים</p>
      <div class="form-group">
        <label>סוג רשימה</label>
        <div class="baking-scope-type-row" role="radiogroup" aria-label="סוג שיתוף">
          <label class="baking-scope-type-option">
            <input type="radio" name="baking-print-mode" value="category"${defaultMode === 'category' ? ' checked' : ''}>
            לפי קטגוריות
          </label>
          <label class="baking-scope-type-option">
            <input type="radio" name="baking-print-mode" value="product"${defaultMode === 'product' ? ' checked' : ''}>
            מפורט למוצרים
          </label>
        </div>
      </div>`,
    footerHTML: `
      <button type="button" class="btn btn-secondary modal-cancel">ביטול</button>
      <button type="button" class="btn btn-primary" id="baking-share-confirm">📤 שתף</button>`,
  });
  document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);
  document.getElementById('baking-share-confirm')?.addEventListener('click', async () => {
    const mode = document.querySelector('input[name="baking-print-mode"]:checked')?.value || 'category';
    closeModal();
    try {
      const bakingIndex = await buildProductBakingIndex();
      const allItems = mode === 'category'
        ? collectBakingCategoryItems(productCatalog, bakingIndex)
        : collectBakingProductItems(productCatalog, bakingIndex);
      const byOven = splitBakingItemsByOven(allItems);
      if (!byOven.large.length && !byOven.small.length) {
        showToast(mode === 'category' ? 'אין קטגוריות לשיתוף' : 'אין מוצרים לשיתוף');
        return;
      }
      const printedAt = new Date().toLocaleString('he-IL');
      const html = buildBakingPrintHtml({
        viewMode: mode,
        largeItems: byOven.large,
        smallItems: byOven.small,
        printedAt,
      });
      const method = await shareBakingHtml(html, { viewMode: mode });
      if (method === 'cancelled') return;
      if (method === 'share') showToast('נפתח Share — אפשר לשלוח או להדפיס');
      else showToast('הקובץ הורד');
    } catch (err) {
      showToast(err.message || 'שגיאה בשיתוף');
    }
  });
}

async function loadFreshBakingContext() {
  const [layout, productCatalog] = await Promise.all([
    getRecipesCatalogLayout(),
    getProductsCatalogLayout(),
  ]);
  return { layout, productCatalog };
}

async function reloadBakingTab(container) {
  await renderRecipes(container);
}

async function renderRecipesBaking(container, { layout, productCatalog }) {
  const viewMode = getBakingViewMode(container);
  setBakingViewMode(container, viewMode);
  const [profiles, bakingIndex] = await Promise.all([
    getBakingProfiles(),
    buildProductBakingIndex(),
  ]);
  const allItems = viewMode === 'category'
    ? collectBakingCategoryItems(productCatalog, bakingIndex)
    : collectBakingProductItems(productCatalog, bakingIndex);
  const byOven = splitBakingItemsByOven(allItems);

  const recipeCounts = new Map();
  const scopeCounts = new Map();
  await Promise.all(profiles.map(async (profile) => {
    recipeCounts.set(profile.id, await countRecipesUsingBakingProfile(profile.id));
    const scopes = await getBakingProfileScopes(profile.id);
    scopeCounts.set(profile.id, { groups: scopes.groups.length, categories: scopes.categories.length });
  }));

  const profileCatalog = profiles.length
    ? profiles.map((p) => renderBakingProfileCatalogRow(
      p,
      bakingIndex.countByProfileId.get(Number(p.id)) || 0,
      recipeCounts.get(p.id) || 0,
      scopeCounts.get(p.id) || {},
    )).join('')
    : '<p class="form-hint baking-profile-empty">אין פרופילי אפייה — צור פרופיל ראשון</p>';

  const countLabel = viewMode === 'category'
    ? `${allItems.length} קטגוריות`
    : `${allItems.length} מוצרים`;
  const hasList = allItems.length > 0 || profiles.length > 0;
  const listHTML = hasList ? `
    <div class="section-header baking-recipes-header">
      <div class="baking-recipes-header-main">
        <h2>${viewMode === 'product' ? 'אפיות לפי מוצרים' : 'אפיות לפי קטגוריות'}</h2>
        <span class="baking-total-count">${countLabel}</span>
      </div>
      <div class="flow-scope-tabs baking-view-tabs">
        <button type="button" class="flow-scope-tab baking-view-tab${viewMode === 'category' ? ' active' : ''}" data-baking-view="category">לפי קטגוריות</button>
        <button type="button" class="flow-scope-tab baking-view-tab${viewMode === 'product' ? ' active' : ''}" data-baking-view="product">לפי מוצרים</button>
      </div>
    </div>
    ${renderBakingOvenSection('large', RECIPE_OVEN_TYPES.large, byOven.large, viewMode)}
    ${renderBakingOvenSection('small', RECIPE_OVEN_TYPES.small, byOven.small, viewMode)}`
    : `
    <div class="empty-state">
      <div class="empty-state-icon">🔥</div>
      <p>${viewMode === 'category' ? 'אין קטגוריות עם פרופיל אפייה עדיין' : 'אין מוצרים עם אפייה עדיין'}</p>
      <p class="form-hint">שייך פרופיל לקבוצה או לקטגוריה · מוצרים בודדים יופיעו ב«לפי מוצרים»</p>
    </div>`;

  container.innerHTML = `
    <div class="card baking-profiles-card">
      <div class="section-header baking-profiles-header">
        <h2>פרופילי אפייה (${profiles.length})</h2>
        <div class="baking-profiles-header-actions">
          <button type="button" class="btn btn-secondary btn-sm" id="baking-print-menu-btn" aria-haspopup="dialog">🖨 הדפסה</button>
          <button type="button" class="btn btn-primary btn-sm" id="add-baking-profile-btn">+ פרופיל</button>
        </div>
      </div>
      <div class="baking-profile-list">${profileCatalog}</div>
    </div>
    ${listHTML}`;

  container.querySelectorAll('.baking-view-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      const mode = btn.dataset.bakingView;
      if (!mode || mode === viewMode) return;
      setBakingViewMode(container, mode);
      reloadBakingTab(container);
    });
  });

  // דף אפיות: שני עמודי A4 — עמוד לתנור הגדול ועמוד לתנור הקטן
  const printBaking = async (build, emptyText) => {
    try {
      const html = await build();
      if (!html) {
        showToast(emptyText);
        return;
      }
      const { printRecipeBookDocument } = await import('../recipe-book-a4.js?v=768');
      printRecipeBookDocument(html);
    } catch (err) {
      showToast(err.message || 'שגיאה בהדפסה');
    }
  };
  const noBakingText = 'אין אפיות להדפסה — שייכו פרופילי אפייה';
  document.getElementById('baking-print-menu-btn')?.addEventListener('click', () => openBakingMenu('הדפסה ושיתוף', [
    { label: '🖨 לפי קטגוריות', run: () => printBaking(() => buildBakingA4Html(productCatalog, 'category'), noBakingText) },
    { label: '🖨 לפי מוצרים', run: () => printBaking(() => buildBakingA4Html(productCatalog, 'product'), noBakingText) },
    { label: '🖨 פרופילים בלבד', run: () => printBaking(() => buildBakingProfilesA4Html(profiles), 'אין פרופילי אפייה להדפסה') },
    { label: '📤 שיתוף קובץ', run: () => openBakingShareChooser(productCatalog, { defaultMode: viewMode }) },
  ]));

  document.getElementById('add-baking-profile-btn')?.addEventListener('click', () => {
    openBakingProfileForm(container, { layout, productCatalog });
  });

  const reopenLinks = async (profileId, opts) => {
    const ctx = await loadFreshBakingContext();
    openBakingProfileLinksModal(container, profileId, ctx, opts);
  };

  container.querySelectorAll('.baking-profile-row--clickable').forEach((row) => {
    row.addEventListener('click', (e) => {
      if (e.target.closest('button')) return;
      reopenLinks(Number(row.dataset.profileId));
    });
    row.addEventListener('keydown', (e) => {
      if (e.target.closest('button')) return;
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        reopenLinks(Number(row.dataset.profileId));
      }
    });
  });

  container.querySelectorAll('.baking-product-row, .baking-category-row').forEach((row) => {
    row.addEventListener('click', () => {
      reopenLinks(Number(row.dataset.profileId));
    });
    row.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        reopenLinks(Number(row.dataset.profileId));
      }
    });
  });

  const editProfile = async (profileId) => {
    const ctx = await loadFreshBakingContext();
    const profile = await getBakingProfile(profileId);
    if (profile) openBakingProfileForm(container, { profile, ...ctx });
  };
  const removeProfile = async (profileId) => {
    if (!confirm('למחוק פרופיל אפייה? השיוכים לקבוצות, קטגוריות, מוצרים ומתכונים יוסרו.')) return;
    try {
      await deleteBakingProfile(profileId);
      showToast('נמחק');
      await reloadBakingTab(container);
    } catch (err) {
      showToast(err.message || 'שגיאה');
    }
  };
  container.querySelectorAll('.baking-profile-menu-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const profileId = Number(btn.dataset.id);
      const profile = profiles.find((p) => Number(p.id) === profileId);
      openBakingMenu(profile?.name || 'פרופיל אפייה', [
        { label: '🔗 שיוך לקבוצה / קטגוריה / מוצר', run: () => reopenLinks(profileId, { focusAdd: true }) },
        { label: '✏️ עריכה', run: () => editProfile(profileId) },
        { label: '🗑 מחיקה', danger: true, run: () => removeProfile(profileId) },
      ], profile?.notes || '');
    });
  });
}

function buildCategorySelectOptions(groups, selectedId) {
  const parts = [];
  for (const group of groups) {
    for (const cat of group.categories) {
      const sel = Number(selectedId) === cat.id ? ' selected' : '';
      parts.push(`<option value="${cat.id}"${sel}>${escapeHtml(group.name)} › ${escapeHtml(cat.name)}</option>`);
    }
  }
  return parts.join('');
}

function findRecipePlacementGroupId(groups, categoryId) {
  const cid = Number(categoryId);
  if (!cid) return groups[0]?.id || '';
  for (const group of groups) {
    if ((group.categories || []).some((c) => Number(c.id) === cid)) return group.id;
  }
  return groups[0]?.id || '';
}

function buildRecipePlacementGroupOptions(groups, selectedGroupId) {
  return (groups || []).map((g) =>
    `<option value="${g.id}"${Number(selectedGroupId) === Number(g.id) ? ' selected' : ''}>${escapeHtml(g.name)}</option>`).join('');
}

function buildRecipePlacementCategoryOptions(groups, groupId, selectedCategoryId) {
  const group = (groups || []).find((g) => Number(g.id) === Number(groupId));
  const cats = group?.categories || [];
  if (!cats.length) return '<option value="">אין קטגוריות בקבוצה זו</option>';
  const preferred = cats.some((c) => Number(c.id) === Number(selectedCategoryId))
    ? Number(selectedCategoryId)
    : cats[0].id;
  return cats.map((c) =>
    `<option value="${c.id}"${Number(c.id) === preferred ? ' selected' : ''}>${escapeHtml(c.name)}</option>`).join('');
}

function buildRecipePlacementFieldsHTML(groups, selectedCategoryId) {
  if (!groups?.length) {
    return `<p class="form-hint" style="color:var(--warning)">אין קבוצות סידור — הוסף קבוצה וקטגוריה לפני יצירת מתכון</p>`;
  }
  const hasAnyCat = groups.some((g) => (g.categories || []).length);
  if (!hasAnyCat) {
    return `<p class="form-hint" style="color:var(--warning)">אין קטגוריות — לחץ «+ קטגוריה» ואז צור מתכון</p>`;
  }
  const groupId = findRecipePlacementGroupId(groups, selectedCategoryId);
  return `
    <div class="form-group recipe-placement-fields">
      <label>שיוך במתכונים</label>
      <div class="recipe-placement-row">
        <div class="recipe-placement-field">
          <label for="recipe-placement-group" class="form-hint" style="margin:0 0 4px">קטגוריה כללית (קבוצת סידור)</label>
          <select id="recipe-placement-group">${buildRecipePlacementGroupOptions(groups, groupId)}</select>
        </div>
        <div class="recipe-placement-field">
          <label for="recipe-category" class="form-hint" style="margin:0 0 4px">קטגוריה</label>
          <select id="recipe-category">${buildRecipePlacementCategoryOptions(groups, groupId, selectedCategoryId)}</select>
        </div>
      </div>
    </div>`;
}

function bindRecipePlacementFields(groups) {
  const groupSel = document.getElementById('recipe-placement-group');
  const catSel = document.getElementById('recipe-category');
  if (!groupSel || !catSel) return;
  groupSel.addEventListener('change', () => {
    const currentCat = catSel.value;
    catSel.innerHTML = buildRecipePlacementCategoryOptions(groups, groupSel.value, currentCat);
  });
}

function openNewRecipeBuilder(container, { layout, productCatalog, categoryId } = {}) {
  const groups = layout?.groups || [];
  const hasCat = groups.some((g) => (g.categories || []).length);
  if (!hasCat) {
    showToast('קודם הוסף קטגוריה (למשל מילית / בצק)');
    return;
  }
  openRecipeForm(container, {
    categoryId: categoryId || undefined,
    productCatalog,
    layout,
  });
}

function buildRecipeCategorySelectOptions(layout, selectedCatId) {
  const parts = [];
  for (const group of layout.groups) {
    for (const cat of group.categories) {
      if (!cat.recipes.length) continue;
      const sel = Number(selectedCatId) === cat.id ? ' selected' : '';
      parts.push(`<option value="${cat.id}"${sel}>${escapeHtml(group.name)} › ${escapeHtml(cat.name)}</option>`);
    }
  }
  return parts.join('');
}

function buildRecipeSelectOptionsForCategory(layout, categoryId, selectedRecipeId) {
  if (!categoryId) return '';
  const parts = [];
  for (const group of layout.groups) {
    for (const cat of group.categories) {
      if (Number(cat.id) !== Number(categoryId)) continue;
      for (const r of cat.recipes) {
        const sel = Number(selectedRecipeId) === r.id ? ' selected' : '';
        parts.push(`<option value="${r.id}"${sel}>${escapeHtml(r.name)}</option>`);
      }
    }
  }
  return parts.join('');
}

function findFirstRecipeCategoryId(layout) {
  for (const group of layout.groups) {
    for (const cat of group.categories) {
      if (cat.recipes.length) return cat.id;
    }
  }
  return null;
}

function buildRecipeSelectOptions(layout) {
  const parts = [];
  for (const group of layout.groups) {
    for (const cat of group.categories) {
      for (const r of cat.recipes) {
        parts.push(`<option value="${r.id}">${escapeHtml(group.name)} › ${escapeHtml(cat.name)} › ${escapeHtml(r.name)}</option>`);
      }
    }
  }
  return parts.join('');
}

function openMoveRecipesModal(container, groups, recipeIds) {
  const options = buildCategorySelectOptions(groups);
  if (!options) return showToast('אין קטגוריות יעד');
  openModal({
    title: `העבר ${recipeIds.length} מתכונים`,
    bodyHTML: `
      <div class="form-group">
        <label>קטגוריית יעד</label>
        <select id="move-recipes-target">${options}</select>
      </div>`,
    footerHTML: `
      <button class="btn btn-secondary modal-cancel">ביטול</button>
      <button class="btn btn-primary" id="confirm-move-recipes">העבר</button>`,
  });
  document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);
  document.getElementById('confirm-move-recipes')?.addEventListener('click', async () => {
    const targetId = Number(document.getElementById('move-recipes-target')?.value);
    try {
      const n = await moveRecipesToCategory(recipeIds, targetId);
      closeModal();
      selectedRecipeIds.clear();
      showToast(`הועברו ${n} מתכונים ✓`);
      renderRecipes(container);
    } catch (err) {
      showToast(err.message || 'שגיאה');
    }
  });
}

function openSubCategoryForm(container, groups) {
  openModal({
    title: 'קטגוריה חדשה',
    bodyHTML: `
      <div class="form-group">
        <label>קבוצת סידור</label>
        <select id="new-sub-group">
          ${groups.map((g) => `<option value="${g.id}">${escapeHtml(g.name)}</option>`).join('')}
        </select>
      </div>
      <div class="form-group">
        <label>שם קטגוריה</label>
        <input type="text" id="new-sub-name" placeholder="למשל: מילית, בצק, קרם...">
      </div>`,
    footerHTML: `
      <button class="btn btn-secondary modal-cancel">ביטול</button>
      <button class="btn btn-primary" id="save-recipe-sub">שמור</button>`,
  });
  document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);
  document.getElementById('save-recipe-sub')?.addEventListener('click', async () => {
    const groupId = Number(document.getElementById('new-sub-group')?.value);
    const name = document.getElementById('new-sub-name')?.value.trim();
    if (!name) return showToast('הזן שם');
    try {
      await addRecipeSubCategory({ groupId, name, linkedCategoryId: null });
      closeModal();
      expandedRecipeGroups.add(recipeExpandKey(groupId));
      saveExpandedRecipeGroups();
      showToast('נוסף ✓');
      renderRecipes(container);
    } catch (err) {
      showToast(err.message || 'שגיאה');
    }
  });
}

function openEditSubCategoryForm(container, { id, name, groups }) {
  openModal({
    title: 'עריכת קטגוריה',
    bodyHTML: `
      <div class="form-group">
        <label>קבוצת סידור</label>
        <select id="edit-sub-group">
          ${groups.map((g) => `<option value="${g.id}">${escapeHtml(g.name)}</option>`).join('')}
        </select>
      </div>
      <div class="form-group">
        <label>שם קטגוריה</label>
        <input type="text" id="edit-sub-name" value="${escapeHtml(name)}">
      </div>`,
    footerHTML: `
      <button class="btn btn-secondary modal-cancel">ביטול</button>
      <button class="btn btn-primary" id="save-edit-sub">שמור</button>`,
  });
  const current = groups.flatMap((g) => g.categories.map((c) => ({ ...c, groupId: g.id })))
    .find((c) => c.id === id);
  const groupSelect = document.getElementById('edit-sub-group');
  if (groupSelect && current) groupSelect.value = String(current.groupId);
  document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);
  document.getElementById('save-edit-sub')?.addEventListener('click', async () => {
    const groupId = Number(document.getElementById('edit-sub-group')?.value);
    const newName = document.getElementById('edit-sub-name')?.value.trim();
    if (!newName) return showToast('הזן שם');
    try {
      await updateRecipeSubCategory(id, { name: newName, groupId });
      closeModal();
      showToast('נשמר ✓');
      renderRecipes(container);
    } catch (err) {
      showToast(err.message || 'שגיאה');
    }
  });
}

function openEditSortGroupForm(container, { id, name }) {
  openModal({
    title: 'עריכת קבוצת סידור',
    bodyHTML: `
      <div class="form-group">
        <label>שם קבוצת סידור</label>
        <input type="text" id="edit-group-name" value="${escapeHtml(name)}">
      </div>
      <p class="form-hint">קבוצות סידור משמשות רק לסדר ברשימה — לא משפיעות על סוג המתכון.</p>`,
    footerHTML: `
      <button class="btn btn-secondary modal-cancel">ביטול</button>
      <button class="btn btn-primary" id="save-edit-group">שמור</button>`,
  });
  document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);
  document.getElementById('save-edit-group')?.addEventListener('click', async () => {
    const newName = document.getElementById('edit-group-name')?.value.trim();
    if (!newName) return showToast('הזן שם');
    try {
      await updateRecipeGroup(id, { name: newName });
      closeModal();
      showToast('נשמר ✓');
      renderRecipes(container);
    } catch (err) {
      showToast(err.message || 'שגיאה');
    }
  });
}

function buildProductCategorySelectHTML(productCatalog, selectedId) {
  const parts = ['<option value="">— ללא (אופציונלי) —</option>'];
  const addCat = (cat, groupName) => {
    const sel = Number(selectedId) === cat.id ? 'selected' : '';
    const prefix = groupName ? `${groupName} › ` : '';
    parts.push(`<option value="${cat.id}" ${sel}>${escapeHtml(prefix)}${escapeHtml(cat.name)}</option>`);
  };
  for (const group of productCatalog.groups) {
    for (const cat of group.categories) addCat(cat, group.name);
  }
  for (const cat of productCatalog.ungrouped || []) addCat(cat, '');
  return parts.join('');
}

function compareCatalogCategories(a, b) {
  return (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.id - b.id;
}

function iterateProductCatalogCategories(productCatalog, { categoryId, groupId } = {}) {
  const sections = [];
  const pushSection = (cat, groupName) => {
    if (categoryId && Number(cat.id) !== Number(categoryId)) return;
    const products = (cat.products || []).filter((p) => p.active !== false);
    if (!products.length) return;
    sections.push({ cat, groupName, products });
  };

  if (groupId) {
    const group = productCatalog.groups?.find((g) => Number(g.id) === Number(groupId));
    if (group) {
      for (const cat of group.categories.slice().sort(compareCatalogCategories)) {
        pushSection(cat, group.name);
      }
    }
    return sections;
  }

  for (const group of productCatalog.groups || []) {
    for (const cat of group.categories.slice().sort(compareCatalogCategories)) {
      pushSection(cat, group.name);
    }
  }
  for (const cat of (productCatalog.ungrouped || []).slice().sort(compareCatalogCategories)) {
    pushSection(cat, '');
  }
  return sections;
}

function collectProductsFromCatalog(productCatalog, { categoryId, groupId } = {}) {
  return iterateProductCatalogCategories(productCatalog, { categoryId, groupId })
    .flatMap((section) => section.products);
}

function buildRecipeProductCheckboxListHTML(productCatalog, recipe, { selectedIds } = {}) {
  const filterCatId = recipe?._productFilterCategoryId || '';
  const selected = new Set(
    [...(selectedIds || recipe?.linkedProductIds || [])].map(Number).filter(Boolean),
  );
  const sections = iterateProductCatalogCategories(productCatalog, {
    categoryId: filterCatId ? Number(filterCatId) : null,
  });

  if (!sections.length) {
    return '<p class="form-hint">אין מוצרים — בחר סינון קטגוריה או הוסף מוצרים</p>';
  }

  return sections.map(({ cat, groupName, products }) => {
    const heading = groupName ? `${groupName} › ${cat.name}` : cat.name;
    const items = products.map((p) => `
        <label class="checkbox-label recipe-product-pick">
          <input type="checkbox" class="recipe-product-cb" value="${p.id}" ${selected.has(Number(p.id)) ? 'checked' : ''}>
          ${escapeHtml(p.name)}
        </label>`).join('');
    return `
      <div class="recipe-product-cat-block">
        <div class="recipe-product-cat-heading">${escapeHtml(heading)}</div>
        ${items}
      </div>`;
  }).join('');
}

function sortProductIdsByCatalogOrder(productIds, productCatalog) {
  const orderMap = new Map();
  let idx = 0;
  for (const { products } of iterateProductCatalogCategories(productCatalog)) {
    for (const p of products) orderMap.set(p.id, idx++);
  }
  return [...productIds].sort((a, b) => (orderMap.get(a) ?? 999999) - (orderMap.get(b) ?? 999999));
}

function inferRecipeProductLinkScope(recipe) {
  if (recipe?.linkedProductGroupIds?.length) return 'group';
  if (recipe?.linkedProductCategoryIds?.length) return 'category';
  if (recipe?.linkedProductIds?.length) return 'product';
  if (recipe?.linkedProductGroupId) return 'group';
  if (recipe?.linkedProductCategoryId) return 'category';
  return '';
}

function collectProductCategoriesFromCatalog(productCatalog) {
  const categories = [];
  for (const group of productCatalog.groups || []) {
    for (const cat of group.categories.slice().sort(compareCatalogCategories)) {
      categories.push({ ...cat, groupName: group.name });
    }
  }
  for (const cat of (productCatalog.ungrouped || []).slice().sort(compareCatalogCategories)) {
    categories.push({ ...cat, groupName: '' });
  }
  return categories;
}

function buildRecipeProductScopePickHTML(scopeType, productCatalog, recipe) {
  if (scopeType === 'group') {
    const selected = new Set(recipe?.linkedProductGroupIds || (recipe?.linkedProductGroupId ? [recipe.linkedProductGroupId] : []));
    const groups = productCatalog.groups || [];
    const groupList = groups.length
      ? groups.map((g) => `
          <label class="checkbox-label recipe-product-pick">
            <input type="checkbox" class="recipe-group-cb" value="${g.id}" ${selected.has(g.id) ? 'checked' : ''}>
            ${escapeHtml(g.name)}
          </label>`).join('')
      : '<p class="form-hint">אין קטגוריות כלליות</p>';
    return `
      <div class="recipe-product-picker" id="recipe-group-list" style="max-height:160px;overflow:auto;border:1px solid var(--border);border-radius:8px;padding:8px">
        ${groupList}
      </div>
      <p class="form-hint" style="margin-top:6px">המתכון ישויך לכל המוצרים בקטגוריות הכלליות שנבחרו</p>`;
  }
  if (scopeType === 'category') {
    const selected = new Set(recipe?.linkedProductCategoryIds || (recipe?.linkedProductCategoryId ? [recipe.linkedProductCategoryId] : []));
    const categories = collectProductCategoriesFromCatalog(productCatalog);
    const categoryList = categories.length
      ? categories.map((cat) => {
        const label = cat.groupName ? `${cat.groupName} › ${cat.name}` : cat.name;
        return `
          <label class="checkbox-label recipe-product-pick">
            <input type="checkbox" class="recipe-category-cb" value="${cat.id}" ${selected.has(cat.id) ? 'checked' : ''}>
            ${escapeHtml(label)}
          </label>`;
      }).join('')
      : '<p class="form-hint">אין קטגוריות מוצר</p>';
    return `
      <div class="recipe-product-picker" id="recipe-category-list" style="max-height:160px;overflow:auto;border:1px solid var(--border);border-radius:8px;padding:8px">
        ${categoryList}
      </div>
      <p class="form-hint" style="margin-top:6px">המתכון ישויך לכל המוצרים בקטגוריות שנבחרו</p>`;
  }
  if (scopeType === 'product') {
    const filterCatId = recipe?._productFilterCategoryId || '';
    const selectedIds = recipe?.linkedProductIds || [];
    const catOptions = buildProductCategorySelectHTML(productCatalog, filterCatId)
      .replace('<option value="">— ללא (אופציונלי) —</option>', '<option value="">כל המוצרים</option>');
    const selectedNames = sortProductIdsByCatalogOrder(selectedIds, productCatalog)
      .map((id) => {
        const found = collectProductsFromCatalog(productCatalog).find((p) => Number(p.id) === Number(id));
        return found ? found.name : `#${id}`;
      });
    const selectedList = selectedNames.length
      ? `<ul class="recipe-linked-products-list">${selectedNames.map((name) => `
          <li class="recipe-linked-products-item"><span class="recipe-linked-products-name">${escapeHtml(name)}</span></li>`).join('')}</ul>`
      : '<p class="form-hint recipe-linked-products-empty">אין מוצרים משויכים</p>';
    return `
      <div class="recipe-linked-products-panel">
        <div class="recipe-linked-products-head">
          <strong>מוצרים משויכים (${selectedNames.length})</strong>
          <button type="button" class="btn btn-secondary btn-sm" id="recipe-clear-product-links">נקה בחירות</button>
        </div>
        <div id="recipe-linked-products-summary">${selectedList}</div>
      </div>
      <div class="form-group" style="margin-bottom:8px">
        <label for="recipe-product-filter-category">סינון לפי קטגוריה (אופציונלי)</label>
        <select id="recipe-product-filter-category" style="width:100%">${catOptions}</select>
      </div>
      <div class="recipe-product-picker" id="recipe-product-list" style="max-height:220px;overflow:auto;border:1px solid var(--border);border-radius:8px;padding:8px">
        ${buildRecipeProductCheckboxListHTML(productCatalog, recipe)}
      </div>`;
  }
  return '<p class="form-hint">ללא שיוך למוצרים</p>';
}

function buildOptionalProductLinkerHTML(productCatalog, recipe) {
  const scopeType = inferRecipeProductLinkScope(recipe);
  return `
    <label>שיוך מנה למוצר (אופציונלי)</label>
    <p class="form-hint" style="margin:4px 0 8px">קובע לאילו מוצרים תופיע המנה במסך «מנות» ובתזרים — אפשר לשייך כבר עכשיו בזמן בניית המתכון.</p>
    <div class="baking-scope-type-row recipe-product-scope-row" role="radiogroup" aria-label="סוג שיוך מוצר" style="margin:8px 0 10px">
      <label class="baking-scope-type-option"><input type="radio" name="recipe-product-scope-type" value=""${!scopeType ? ' checked' : ''}> ללא</label>
      <label class="baking-scope-type-option"><input type="radio" name="recipe-product-scope-type" value="group"${scopeType === 'group' ? ' checked' : ''}> קטגוריה כללית</label>
      <label class="baking-scope-type-option"><input type="radio" name="recipe-product-scope-type" value="category"${scopeType === 'category' ? ' checked' : ''}> קטגוריה</label>
      <label class="baking-scope-type-option"><input type="radio" name="recipe-product-scope-type" value="product"${scopeType === 'product' ? ' checked' : ''}> מוצר</label>
    </div>
    <div id="recipe-product-scope-pick-row">
      ${buildRecipeProductScopePickHTML(scopeType, productCatalog, recipe)}
    </div>`;
}

function bindOptionalProductLinker(productCatalog, recipe) {
  const pickRow = document.getElementById('recipe-product-scope-pick-row');
  if (!pickRow) return;

  const getSelectedScope = () => document.querySelector('input[name="recipe-product-scope-type"]:checked')?.value || '';
  let stickyProductIds = new Set((recipe?.linkedProductIds || []).map(Number).filter(Boolean));

  const syncStickyFromDom = () => {
    document.querySelectorAll('.recipe-product-cb').forEach((cb) => {
      const id = Number(cb.value);
      if (!id) return;
      if (cb.checked) stickyProductIds.add(id);
      else stickyProductIds.delete(id);
    });
  };

  const renderSelectedSummary = () => {
    const summary = document.getElementById('recipe-linked-products-summary');
    const head = document.querySelector('.recipe-linked-products-head strong');
    if (!summary) return;
    const selectedIds = [...stickyProductIds];
    const selectedNames = sortProductIdsByCatalogOrder(selectedIds, productCatalog)
      .map((id) => {
        const found = collectProductsFromCatalog(productCatalog).find((p) => Number(p.id) === Number(id));
        return found ? found.name : `#${id}`;
      });
    if (head) head.textContent = `מוצרים משויכים (${selectedNames.length})`;
    summary.innerHTML = selectedNames.length
      ? `<ul class="recipe-linked-products-list">${selectedNames.map((name) => `
          <li class="recipe-linked-products-item"><span class="recipe-linked-products-name">${escapeHtml(name)}</span></li>`).join('')}</ul>`
      : '<p class="form-hint recipe-linked-products-empty">אין מוצרים משויכים</p>';
  };

  const bindProductScopePickEvents = () => {
    document.getElementById('recipe-product-filter-category')?.addEventListener('change', (e) => {
      syncStickyFromDom();
      const filterCatId = e.target.value || '';
      const listHost = document.getElementById('recipe-product-list');
      if (!listHost) return;
      listHost.innerHTML = buildRecipeProductCheckboxListHTML(productCatalog, {
        ...recipe,
        _productFilterCategoryId: filterCatId,
      }, { selectedIds: [...stickyProductIds] });
      listHost.querySelectorAll('.recipe-product-cb').forEach((cb) => {
        cb.addEventListener('change', () => {
          syncStickyFromDom();
          renderSelectedSummary();
        });
      });
      renderSelectedSummary();
    });

    document.getElementById('recipe-clear-product-links')?.addEventListener('click', () => {
      stickyProductIds = new Set();
      document.querySelectorAll('.recipe-product-cb').forEach((cb) => {
        cb.checked = false;
      });
      renderSelectedSummary();
      showToast('הבחירות נוקו');
    });

    document.querySelectorAll('.recipe-product-cb').forEach((cb) => {
      cb.addEventListener('change', () => {
        syncStickyFromDom();
        renderSelectedSummary();
      });
    });
  };

  const refreshPickRow = () => {
    syncStickyFromDom();
    const scopeType = getSelectedScope();
    const selectedGroups = [...pickRow.querySelectorAll('.recipe-group-cb:checked')].map((cb) => Number(cb.value));
    const selectedCategories = [...pickRow.querySelectorAll('.recipe-category-cb:checked')].map((cb) => Number(cb.value));
    if (scopeType === 'product') {
      stickyProductIds = new Set([...stickyProductIds]);
    }
    pickRow.innerHTML = buildRecipeProductScopePickHTML(scopeType, productCatalog, {
      ...recipe,
      linkedProductIds: [...stickyProductIds],
      linkedProductGroupIds: selectedGroups.length ? selectedGroups : recipe?.linkedProductGroupIds,
      linkedProductCategoryIds: selectedCategories.length ? selectedCategories : recipe?.linkedProductCategoryIds,
    });
    bindProductScopePickEvents();
    renderSelectedSummary();
  };

  document.querySelectorAll('input[name="recipe-product-scope-type"]').forEach((radio) => {
    radio.addEventListener('change', refreshPickRow);
  });
  bindProductScopePickEvents();
  renderSelectedSummary();

  // חשיפה לקריאה בשמירה — כולל מוצרים מחוץ לסינון
  pickRow.dataset.stickyProductIds = '1';
  pickRow._getStickyProductIds = () => {
    syncStickyFromDom();
    return [...stickyProductIds];
  };
}

function readRecipeProductLinkFromForm() {
  const scopeType = document.querySelector('input[name="recipe-product-scope-type"]:checked')?.value || '';
  if (scopeType === 'group') {
    return {
      linkedProductGroupIds: [...document.querySelectorAll('.recipe-group-cb:checked')].map((cb) => Number(cb.value)).filter(Boolean),
      linkedProductCategoryIds: [],
      linkedProductIds: [],
    };
  }
  if (scopeType === 'category') {
    return {
      linkedProductGroupIds: [],
      linkedProductCategoryIds: [...document.querySelectorAll('.recipe-category-cb:checked')].map((cb) => Number(cb.value)).filter(Boolean),
      linkedProductIds: [],
    };
  }
  if (scopeType === 'product') {
    const pickRow = document.getElementById('recipe-product-scope-pick-row');
    const stickyIds = typeof pickRow?._getStickyProductIds === 'function'
      ? pickRow._getStickyProductIds()
      : [...document.querySelectorAll('.recipe-product-cb:checked')].map((cb) => Number(cb.value)).filter(Boolean);
    return {
      linkedProductGroupIds: [],
      linkedProductCategoryIds: [],
      linkedProductIds: stickyIds,
    };
  }
  return { linkedProductGroupIds: [], linkedProductCategoryIds: [], linkedProductIds: [] };
}

function formatRecipeProductLinkLabel(recipe, productCatalog) {
  const groupIds = recipe?.linkedProductGroupIds?.length
    ? recipe.linkedProductGroupIds
    : (recipe?.linkedProductGroupId ? [recipe.linkedProductGroupId] : []);
  if (groupIds.length) {
    const names = groupIds.map((id) => findProductGroupName(productCatalog, id)).filter(Boolean);
    return names.length ? `קבוצות: ${names.join(', ')}` : 'קבוצות';
  }
  const catIds = recipe?.linkedProductCategoryIds?.length
    ? recipe.linkedProductCategoryIds
    : (recipe?.linkedProductCategoryId ? [recipe.linkedProductCategoryId] : []);
  if (catIds.length) {
    const names = catIds.map((id) => findProductCategoryName(productCatalog, id)).filter(Boolean);
    return names.length ? `קטגוריות: ${names.join(', ')}` : 'קטגוריות';
  }
  return '';
}

/** בדיקת תקינות לכל המתכונים — מה מונע עלות נכונה */
async function openRecipeHealthCheck(container, { layout, productCatalog }) {
  const kd = await import('../kitchen-db.js?v=768');
  const [list, mats] = await Promise.all([getRecipes(null), getRawMaterials()]);
  const full = [];
  for (const r of list) {
    const d = await getRecipe(r.id);
    if (d) full.push({ id: r.id, name: r.name, ingredients: d.ingredients || [] });
  }
  const res = kd.auditRecipes(full, mats);
  const allergen = full.map((r) => kd.computeIngredientsAllergens(r.ingredients, mats));
  const unreviewedMats = new Set(allergen.flatMap((a) => a.unreviewed));
  const noPrice = kd.summarizeNoPriceMaterials(res);
  const perRecipe = res.map((r) => ({ ...r, issues: r.issues.filter((i) => i.kind !== 'no-price') })).filter((r) => r.issues.length);
  const total = noPrice.length + perRecipe.reduce((s, r) => s + r.issues.length, 0);
  openModal({
    title: '🩺 בדיקת מתכונים',
    bodyHTML: `
      <p><strong>${total ? `${total} דברים לתקן` : '✓ לא נמצאו בעיות בחומרי הגלם של המתכונים'}</strong> · נבדקו ${full.length} מתכונים</p>
      <p class="form-hint">רכיב בלי שיוך או בלי מחיר = העלות שלו 0, והרווח במוצר נראה גבוה מהאמת.</p>
      ${noPrice.length ? `
      <h4 style="margin:10px 0 4px">💰 חומרים בלי מחיר (${noPrice.length}) — מתקנים פעם אחת בספקים</h4>
      <p class="form-hint">מים, קרח וכדומה — מסמנים בחומר «חינם». השאר — מעדכנים מחיר (או סורקים חשבונית).</p>
      <div class="recipe-health-list recipe-health-mats">${noPrice.map((m) => `
        <div class="recipe-health-item"><div class="recipe-health-head"><strong>${escapeHtml(m.name)}</strong><span class="form-hint">ב-${m.recipes.length} מתכונים</span></div>
        <div class="form-hint">${m.recipes.map((n) => escapeHtml(n)).join(' · ')}</div></div>`).join('')}
      </div>` : ''}
      ${perRecipe.length ? `<h4 style="margin:12px 0 4px">📋 לפי מתכון (${perRecipe.length}) — לוחצים «פתח» ומתקנים מהנקודה הצבעונית ליד הרכיב</h4>` : ''}
      ${unreviewedMats.size ? `<p class="form-hint">⚠️ ${unreviewedMats.size} חומרי גלם במתכונים עוד בלי סימון אלרגנים (ספקים ← עריכה ← «⚠️ אלרגנים») — עד אז לא תודפס שורת «מכיל» בספר.</p>` : ''}
      <div class="recipe-health-list">
        ${perRecipe.map((r) => `
          <div class="recipe-health-item">
            <div class="recipe-health-head"><strong>${escapeHtml(r.name)}</strong>
              <button type="button" class="btn btn-secondary btn-sm recipe-health-open" data-id="${r.recipeId}">פתח</button></div>
            <ul>${r.issues.map((i) => `<li class="recipe-health-${i.kind}">${escapeHtml(i.text)}</li>`).join('')}</ul>
          </div>`).join('')}
      </div>`,
    footerHTML: '<button type="button" class="btn btn-secondary" id="recipe-health-close">סגור</button>',
  });
  document.getElementById('recipe-health-close')?.addEventListener('click', closeModal);
  document.querySelectorAll('.recipe-health-open').forEach((btn) => btn.addEventListener('click', async () => {
    const recipe = await getRecipe(Number(btn.dataset.id));
    if (!recipe) { showToast('המתכון לא נמצא'); return; }
    closeModal();
    openRecipeView(container, recipe, { productCatalog, layout });
  }));
}

/** נתוני עמודי A4 (לספר או למתכון בודד) — כולל QR לגרסה העדכנית ואלרגנים כשכל החומרים נבדקו */
/** single: הדפסת מתכון אחד — גם אם הוא מוסתר מהספר. draft: בדיקת מקום בלבד, עם ריבוע ריק במקום QR */
async function buildRecipeBookPages(recipesList, { single = false, draft = false, groups, allSubs, productMap, productCatalog }) {
  const [bakingProfiles, book, { formatRecipeBookProductLinks }, kd, mats, { getMetaByLocal }, qrLib] = await Promise.all([
    getBakingProfiles(),
    import('../recipe-book-a4.js?v=768'),
    import('../recipe-import.js?v=768'),
    import('../kitchen-db.js?v=768'),
    getRawMaterials(),
    import('../sync/id-map.js?v=768'),
    import('../app-qr.js?v=768'),
  ]);
  const profileMap = new Map(bakingProfiles.map((p) => [p.id, p]));
  const now = new Date();
  const machineCtx = await kd.loadMachineContext();
  const printedAt = `הודפס ${String(now.getDate()).padStart(2, '0')}/${String(now.getMonth() + 1).padStart(2, '0')}/${now.getFullYear()}`;
  const recipes = await withFlowPrep(recipesList);
  const pages = await book.collectRecipeBookPages({
    recipes,
    all: single ? await withFlowPrep(await getRecipes(null)) : recipes,
    skipHidden: !single,
    groups,
    subCategories: allSubs,
    getRecipe,
    listRecipeVersions: kd.listRecipeVersions,
    profileMap,
    productLinks: (r) => formatRecipeBookProductLinks(r, { productCatalog, productMap }),
    printedAt,
    qrFor: async (r) => {
      if (draft) return 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==';
      const meta = await getMetaByLocal('recipes', r.id);
      return meta?.syncId ? qrLib.createQrDataUrl(kd.recipeAppUrl(meta.syncId), { cellSize: 4, margin: 1 }) : '';
    },
    machinesFor: async (r) => kd.machineLinesForPrep(await kd.getMachineSettingsForRecipe(r.id, machineCtx), r.prepSteps),
    allergensFor: (ings) => {
      const res = kd.computeIngredientsAllergens(ings, mats);
      return res.count && !res.unreviewed.length ? kd.formatAllergenLabelLine(res.allergenIds) : '';
    },
  });
  return { pages, book };
}

async function renderRecipeBook(container, { groups, allSubs, productMap, productCatalog }) {
  container.innerHTML = '<div class="card"><p class="form-hint">מכין את ספר המתכונים…</p></div>';
  const allRecipes = await getRecipes(null);
  const { pages, book } = await buildRecipeBookPages(allRecipes, { groups, allSubs, productMap, productCatalog });
  const groupsOf = (p) => (p.entries || [p]).map((e) => e.group);
  const groupNames = [...new Set(pages.flatMap(groupsOf).filter(Boolean))];
  const recipeCount = pages.reduce((n, p) => n + (p.entries?.length || 1), 0);
  const hiddenCount = allRecipes.filter((r) => r.bookHidden && !r.parentRecipeId).length;
  const scope = container.dataset.recipeBookScope || 'all';

  container.innerHTML = `
    <div class="card">
      <div class="filter-row">
        <div class="card-title" style="margin:0;flex:1">📖 ספר מתכונים · A4</div>
        <button type="button" class="btn btn-secondary btn-sm" id="recipe-manage-btn">← חזרה</button>
      </div>
      ${hiddenCount ? `<p class="form-hint">${hiddenCount === 1 ? 'מתכון אחד מסומן' : `${hiddenCount} מתכונים מסומנים`} «לא בספר». מחזירים אותם ב«עריכה ובנייה» ← ⋯ ליד המתכון.</p>` : ''}
      <p class="form-hint">כל מתכון בעמוד A4 אחד, חוץ מעמודים משותפים. כמה גרסאות — עמודה לכל גרסה, ★ = ברירת המחדל. בהדפסה: גודל A4, «שוליים: ללא», ובלי כותרות עליונות/תחתונות.</p>
      <div class="filter-row" style="gap:8px;flex-wrap:wrap">
        <select id="recipe-book-scope" style="flex:1;min-width:180px">
          <option value="all" ${scope === 'all' ? 'selected' : ''}>כל הספר (${recipeCount} מתכונים + תוכן עניינים)</option>
          ${groupNames.map((g) => `<option value="g:${escapeHtml(g)}" ${scope === `g:${g}` ? 'selected' : ''}>קבוצה: ${escapeHtml(g)}</option>`).join('')}
          <optgroup label="מתכון בודד">
            ${pages.filter((p) => !p.part).map((p) => `<option value="r:${p.id}" ${scope === `r:${p.id}` ? 'selected' : ''}>${p.number}. ${escapeHtml(p.name)}</option>`).join('')}
          </optgroup>
        </select>
        <button type="button" class="btn btn-primary btn-sm" id="print-recipe-book">🖨️ הדפס</button>
        <button type="button" class="btn btn-secondary btn-sm" id="export-recipe-book">⬇️ שמור קובץ</button>
      </div>
    </div>
    <div class="recipe-book-a4-preview"><iframe id="recipe-book-frame" title="תצוגה מקדימה של ספר המתכונים"></iframe></div>`;

  const pick = () => {
    const v = container.dataset.recipeBookScope || 'all';
    if (v.startsWith('g:')) return { list: pages.filter((p) => groupsOf(p).includes(v.slice(2))), title: `ספר מתכונים — ${v.slice(2)}` };
    if (v.startsWith('r:')) {
      const list = pages.filter((x) => String(x.id) === v.slice(2));
      return { list, title: list[0]?.name || 'מתכון' };
    }
    return { list: pages, title: 'ספר מתכונים' };
  };
  const htmlFor = () => {
    const { list, title } = pick();
    return book.buildRecipeBookA4Document(list, { title });
  };
  const paint = () => {
    const frame = document.getElementById('recipe-book-frame');
    if (!frame) return;
    frame.style.height = '300px';
    frame.onload = () => {
      const doc = frame.contentDocument;
      if (!doc?.body) return;
      const zoom = Math.min(1, (frame.clientWidth - 8) / 820);
      doc.documentElement.style.zoom = String(zoom);
      frame.style.height = `${Math.ceil((doc.body.scrollHeight + 40) * zoom)}px`;
    };
    frame.srcdoc = htmlFor();
  };
  paint();

  document.getElementById('recipe-book-scope')?.addEventListener('change', (e) => {
    container.dataset.recipeBookScope = e.target.value;
    paint();
  });
  document.getElementById('recipe-manage-btn')?.addEventListener('click', () => {
    delete container.dataset.recipeBook;
    renderRecipes(container);
  });
  document.getElementById('print-recipe-book')?.addEventListener('click', () => book.printRecipeBookDocument(htmlFor()));
  document.getElementById('export-recipe-book')?.addEventListener('click', async () => {
    const { title } = pick();
    const file = new File([htmlFor()], `${title.replace(/[\\/:*?"<>|]+/g, '-')}.html`, { type: 'text/html' });
    if (navigator.canShare?.({ files: [file] })) {
      try { await navigator.share({ files: [file], title }); return; } catch (err) { if (err?.name === 'AbortError') return; }
    }
    const url = URL.createObjectURL(file);
    const a = document.createElement('a');
    a.href = url;
    a.download = file.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    showToast('הקובץ ירד ✓ — פותחים ומדפיסים או שומרים כ-PDF');
  });
}

function openCategoryManager(container, { groups }) {
  const groupRows = groups.map((g) => `
    <div class="filter-row recipe-mgr-row">
      <span style="flex:1">📂 ${escapeHtml(g.name)}</span>
      <button type="button" class="btn btn-secondary btn-sm mgr-edit-group" data-id="${g.id}" data-name="${escapeHtml(g.name)}">✏️</button>
      <button type="button" class="btn btn-danger btn-sm mgr-del-group" data-id="${g.id}" data-name="${escapeHtml(g.name)}">🗑</button>
    </div>`).join('');

  const catRows = groups.flatMap((g) => g.categories.map((cat) => `
    <div class="filter-row recipe-mgr-row">
      <span style="flex:1">${escapeHtml(g.name)} › <strong>${escapeHtml(cat.name)}</strong> · ${cat.recipes.length} מתכונים</span>
      <button type="button" class="btn btn-secondary btn-sm mgr-edit-cat" data-id="${cat.id}" data-name="${escapeHtml(cat.name)}">✏️</button>
      <button type="button" class="btn btn-danger btn-sm mgr-del-cat" data-id="${cat.id}" data-name="${escapeHtml(cat.name)}" data-count="${cat.recipes.length}">🗑</button>
    </div>`)).join('');

  openModal({
    title: 'ניהול קטגוריות וסידור',
    bodyHTML: `
      <p class="form-hint" style="margin-bottom:12px">
        <strong>קבוצות סידור</strong> — רק לסדר ברשימה (גרירה במסך הראשי).<br>
        <strong>קטגוריות</strong> — סוג המתכון: מילית, בצק, קרם... ניתן להוסיף ולערוך בחופשיות.
      </p>
      <h3 class="recipe-mgr-heading">קבוצות סידור</h3>
      ${groupRows || '<p class="form-hint">אין קבוצות</p>'}
      <button type="button" class="btn btn-secondary btn-sm" id="mgr-add-group" style="width:100%;margin:8px 0 16px">+ קבוצת סידור</button>
      <h3 class="recipe-mgr-heading">קטגוריות מתכונים</h3>
      ${catRows || '<p class="form-hint">אין קטגוריות</p>'}
      <button type="button" class="btn btn-primary btn-sm" id="mgr-add-cat" style="width:100%;margin-top:8px">+ קטגוריה</button>`,
    footerHTML: '<button class="btn btn-primary modal-cancel">סגור</button>',
  });
  document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);

  document.getElementById('mgr-add-group')?.addEventListener('click', () => {
    closeModal();
    const name = prompt('שם קבוצת סידור:', RECIPE_SORT_GROUP_DEFAULT);
    if (!name?.trim()) return;
    addRecipeGroup({ name: name.trim(), linkedCategoryGroupId: null })
      .then(() => { showToast('נוסף ✓'); renderRecipes(container); })
      .catch((e) => showToast(e.message || 'שגיאה'));
  });

  document.getElementById('mgr-add-cat')?.addEventListener('click', () => {
    closeModal();
    openSubCategoryForm(container, groups);
  });

  document.querySelectorAll('.mgr-edit-group').forEach((btn) => {
    btn.addEventListener('click', () => {
      closeModal();
      openEditSortGroupForm(container, { id: Number(btn.dataset.id), name: btn.dataset.name });
    });
  });

  document.querySelectorAll('.mgr-del-group').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!confirm(`למחוק קבוצת סידור "${btn.dataset.name}"?`)) return;
      try {
        await deleteRecipeGroup(Number(btn.dataset.id));
        closeModal();
        showToast('נמחק');
        renderRecipes(container);
      } catch (err) {
        showToast(err.message || 'שגיאה');
      }
    });
  });

  document.querySelectorAll('.mgr-edit-cat').forEach((btn) => {
    btn.addEventListener('click', () => {
      closeModal();
      openEditSubCategoryForm(container, {
        id: Number(btn.dataset.id),
        name: btn.dataset.name,
        groups,
      });
    });
  });

  document.querySelectorAll('.mgr-del-cat').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (Number(btn.dataset.count) > 0) {
        showToast('יש מתכונים בקטגוריה — העבר או מחק קודם');
        return;
      }
      if (!confirm(`למחוק קטגוריה "${btn.dataset.name}"?`)) return;
      try {
        await deleteRecipeSubCategory(Number(btn.dataset.id));
        closeModal();
        showToast('נמחק');
        renderRecipes(container);
      } catch (err) {
        showToast(err.message || 'שגיאה');
      }
    });
  });
}

function formatImportRecipePath(r) {
  const parts = [];
  if (r.groupName) parts.push(r.groupName);
  if (r.subName) parts.push(r.subName);
  return parts.length ? parts.join(' › ') : IMPORT_WORD_GROUP;
}

function renderImportRecipePick(r, i, existingNames) {
  const isDup = existingNames.has(normalizeRecipeImportKey(r.title));
  const selected = true;
  return `
    <label
      class="import-recipe-pick${selected ? ' is-selected' : ''}${isDup ? ' is-duplicate' : ''}"
      data-idx="${i}">
      <input type="checkbox" class="import-recipe-cb" data-idx="${i}" ${selected ? 'checked' : ''} aria-label="בחר ${escapeHtml(r.title)}">
      <span class="import-pick-body">
        <strong>${escapeHtml(r.title)}</strong>
        <span class="form-hint"> · ${escapeHtml(formatImportRecipePath(r))}</span>
        · ${(r.ingredients || []).length} חומרים
        ${isDup ? ' · <span class="import-dup-badge">קיים</span>' : ''}
        ${!(r.ingredients || []).length ? ' · <span class="import-warn-badge">ללא חומרים</span>' : ''}
      </span>
    </label>`;
}

function bindImportRecipePickers() {
  const list = document.querySelector('.import-recipe-pick-list');
  const selectAll = document.getElementById('import-select-all');
  const getCheckboxes = () => [...document.querySelectorAll('.import-recipe-cb')];

  const syncRowStyles = () => {
    document.querySelectorAll('.import-recipe-pick').forEach((row) => {
      const cb = row.querySelector('.import-recipe-cb');
      row.classList.toggle('is-selected', !!cb?.checked);
    });
  };

  const syncSelectAll = () => {
    const all = getCheckboxes();
    if (!selectAll) return;
    if (!all.length) {
      selectAll.checked = false;
      selectAll.indeterminate = false;
      return;
    }
    const checked = all.filter((cb) => cb.checked);
    selectAll.checked = checked.length === all.length;
    selectAll.indeterminate = checked.length > 0 && checked.length < all.length;
  };

  list?.addEventListener('change', (e) => {
    if (!e.target.classList.contains('import-recipe-cb')) return;
    syncRowStyles();
    syncSelectAll();
  });

  selectAll?.addEventListener('change', () => {
    getCheckboxes().forEach((cb) => { cb.checked = selectAll.checked; });
    syncRowStyles();
    syncSelectAll();
  });

  syncRowStyles();
  syncSelectAll();
}

function getSelectedImportRecipes(parsed) {
  return [...document.querySelectorAll('.import-recipe-cb:checked')]
    .map((cb) => parsed[Number(cb.dataset.idx)])
    .filter(Boolean);
}

function countDuplicateImportTitles(parsed) {
  const seen = new Map();
  for (const r of parsed) {
    const key = normalizeRecipeImportKey(r.title) || `__empty_${seen.size}`;
    seen.set(key, (seen.get(key) || 0) + 1);
  }
  let dupRows = 0;
  for (const n of seen.values()) {
    if (n > 1) dupRows += n;
  }
  return dupRows;
}

function openImportPreview(container, parsed, { groups, subs }) {
  if (!Array.isArray(parsed) || !parsed.length) {
    showToast('לא נמצאו מתכונים בקובץ');
    return;
  }
  getExistingRecipeNameKeys().then((existingNames) => {
    const newCount = parsed.filter((r) => !existingNames.has(normalizeRecipeImportKey(r.title))).length;
    const dupCount = parsed.length - newCount;
    const dupTitleRows = countDuplicateImportTitles(parsed);
    const allNew = newCount === parsed.length;
    openModal({
      title: `ייבוא ${parsed.length} מתכונים`,
      bodyHTML: `
        <p class="form-hint" style="margin-bottom:10px">
          סמן ✓ את המתכונים לייבוא · כותרות מהקובץ יהפכו ל<strong>קטגוריות</strong>.
          ${dupCount ? `<br>כבר קיימים במערכת: <strong>${dupCount}</strong> — יסומנו «קיים».` : ''}
          ${newCount ? `<br>חדשים: <strong>${newCount}</strong>` : ''}
          ${dupTitleRows ? `<br><strong>${dupTitleRows}</strong> שורות עם שם כפול בקובץ — ייובאו כולן (עם סיומת אם צריך).` : ''}
        </p>
        <div class="form-group">
          <label>קבוצת סידור (אם אין בקובץ)</label>
          <select id="import-group">
            <option value="word-import" selected>${escapeHtml(IMPORT_WORD_GROUP)}</option>
            ${groups.filter((g) => g.name !== IMPORT_WORD_GROUP).map((g) => `
              <option value="${g.id}">${escapeHtml(g.name)}</option>`).join('')}
          </select>
        </div>
        <div class="form-group">
          <label class="checkbox-label">
            <input type="checkbox" id="import-add-materials" checked>
            הוסף חומרי גלם לספקים
          </label>
        </div>
        <div class="form-group">
          <label class="checkbox-label">
            <input type="checkbox" id="import-update-qty"${allNew ? '' : ' checked'}>
            עדכן כמויות במתכונים קיימים (תיקון עיגול / שברים)
          </label>
        </div>
        <div class="form-group">
          <label class="checkbox-label">
            <input type="checkbox" id="import-skip-dupes"${allNew ? '' : ' checked'}>
            דלג על מתכונים קיימים (בזמן ייבוא חדש)
          </label>
        </div>
        <div class="form-group">
          <label class="checkbox-label">
            <input type="checkbox" id="import-select-all" checked>
            סמן הכל ✓
          </label>
        </div>
        <div class="import-recipe-pick-list">
          ${parsed.map((r, i) => renderImportRecipePick(r, i, existingNames)).join('')}
        </div>`,
      footerHTML: `
        <button class="btn btn-secondary modal-cancel">ביטול</button>
        <button class="btn btn-primary" id="confirm-recipe-import">ייבוא מסומנים ✓</button>`,
    });
    document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);
    bindImportRecipePickers();
    document.getElementById('confirm-recipe-import')?.addEventListener('click', async () => {
      let gid = document.getElementById('import-group')?.value;
      const addRawMaterials = document.getElementById('import-add-materials')?.checked !== false;
      const skipDupes = document.getElementById('import-skip-dupes')?.checked !== false;
      const updateQty = document.getElementById('import-update-qty')?.checked !== false;
      let selected = getSelectedImportRecipes(parsed);
      const selectAllEl = document.getElementById('import-select-all');
      if (selectAllEl?.checked && selected.length < parsed.length) {
        selected = parsed.slice();
      }
      if (!selected.length) return showToast('סמן לפחות מתכון אחד ✓');
      if (skipDupes && !updateQty) {
        const before = selected.length;
        selected = selected.filter((r) => !existingNames.has(normalizeRecipeImportKey(r.title)));
        if (!selected.length) {
          return showToast('כל המסומנים כבר קיימים — בטל «דלג על קיימים» או סמן «עדכן כמויות»');
        }
        if (before > selected.length) {
          showToast(`דולגו ${before - selected.length} מתכונים קיימים`);
        }
      }
      try {
        let defaultGroupId;
        let defaultSubId;
        if (gid === 'word-import' || !gid) {
          const loc = await findOrCreateWordImportCategory();
          defaultGroupId = loc.groupId;
          defaultSubId = loc.subCategoryId;
        } else {
          defaultGroupId = Number(gid);
          const subList = await getRecipeSubCategories(defaultGroupId);
          defaultSubId = subList[0]?.id;
        }
        const result = await importParsedRecipes(selected, {
          groupId: defaultGroupId,
          subCategoryId: defaultSubId,
          addRawMaterials,
          skipDuplicates: skipDupes,
          updateExistingQuantities: updateQty,
        });
        closeModal();
        const parts = [];
        if (result.imported) parts.push(`יובאו ${result.imported}`);
        if (result.quantitiesUpdated) parts.push(`עודכנו כמויות ב-${result.quantitiesUpdated}`);
        if (result.skippedDuplicate) parts.push(`דולגו ${result.skippedDuplicate} קיימים`);
        else if (result.skipped) parts.push(`דולגו ${result.skipped}`);
        if (result.failed) parts.push(`${result.failed} נכשלו`);
        showToast(`${parts.join(' · ') || 'בוצע'} ✓`);
        renderRecipes(container);
      } catch (err) {
        showToast(err.message || 'שגיאה');
      }
    });
  }).catch((err) => {
    showToast(err?.message || 'שגיאה בפתיחת תצוגת ייבוא');
  });
}

function renderRecipeProductYieldStatsHTML(recipe, ingredients) {
  const { unitG, units, summary } = getRecipeProductYieldInfo(recipe, ingredients);
  const yieldLines = [];
  if (summary.totalRecipeKg > 0) {
    yieldLines.push(`<div class="recipe-yield-stat"><span>מנה אחת</span><strong>${formatKgWeight(summary.totalRecipeKg)}</strong></div>`);
  }
  if (unitG > 0) {
    yieldLines.push(`<div class="recipe-yield-stat"><span>יחידת חלוקה</span><strong>${formatSubdivisionWeight(unitG)}</strong></div>`);
  }
  if (units) {
    yieldLines.push(`<div class="recipe-yield-stat highlight"><span>יוצא מהמנה</span><strong>${formatRecipeQuantity(units.totalUnits)} יחידות</strong></div>`);
  } else if (summary.totalRecipeKg > 0) {
    yieldLines.push(`<p class="form-hint">הזן משקל יחידת חלוקה (ק"ג) כדי לחשב כמה יחידות יוצאות מהמנה (${formatKgWeight(summary.totalRecipeKg)}).</p>`);
  } else {
    yieldLines.push('<p class="form-hint">הוסף חומרי גלם ומשקל יחידת חלוקה כדי לחשב תשואה.</p>');
  }
  return yieldLines.join('');
}

function renderRecipeProductYieldBlockHTML(recipe, ingredients, { showCalculator = false } = {}) {
  const statsHtml = renderRecipeProductYieldStatsHTML(recipe, ingredients);
  const { unitG, units } = getRecipeProductYieldInfo(recipe, ingredients);

  const calcHtml = showCalculator && ingredients.length && unitG > 0 && units ? `
      <div class="recipe-production-calc">
        <label class="recipe-production-calc-label" for="recipe-target-products">כמה יחידות לייצר?</label>
        <input type="number" id="recipe-target-products" class="recipe-target-products-input" min="0.1" step="0.1" placeholder="למשל: 24">
        <div id="recipe-scaled-ingredients-host" class="recipe-scaled-ingredients-host" hidden></div>
      </div>` : '';

  if (!statsHtml && !calcHtml) return '';

  return `
    <section class="recipe-sheet-section recipe-product-yield-section" aria-label="תשואת מוצרים">
      <h2 class="recipe-sheet-section-title">תשואת מוצרים</h2>
      <div class="recipe-yield-stats">${statsHtml}</div>
      ${calcHtml}
    </section>`;
}

function renderScaledIngredientsForProductionHTML(scaledIngredients, recipe, matCtx, { targetCount, ratio } = {}) {
  if (!scaledIngredients?.length) return '';
  let totalCost = 0;
  const rows = scaledIngredients.map((ing, i) => {
    const scaledIng = { ...ing, quantity: ing.scaledQuantity ?? ing.quantity };
    const { lineCost, mat } = matCtx ? resolveIngredientDisplay(scaledIng, matCtx) : { lineCost: 0, mat: null };
    totalCost += lineCost;
    return `
      <tr>
        <td class="col-num">${i + 1}</td>
        <td class="col-name">${escapeHtml(ing.name)}</td>
        <td class="col-qty"><span class="recipe-qty-value">${formatRecipeQuantity(scaledIng.quantity)}</span></td>
        <td class="col-unit">${escapeHtml(ing.unit)}</td>
        <td class="col-cost">${mat ? formatMoney(lineCost) : '—'}</td>
      </tr>`;
  }).join('');

  return `
    <div class="recipe-scaled-result">
      <p class="recipe-scaled-intro">חומרי גלם ל-<strong>${escapeHtml(String(targetCount))}</strong> יחידות${ratio ? ` (×${formatRatioFactor(ratio)} מהמתכון)` : ''}</p>
      <div class="recipe-sheet-table-wrap">
        <table class="recipe-sheet-table">
          <thead>
            <tr>
              <th scope="col" class="col-num">#</th>
              <th scope="col" class="col-name">חומר גלם</th>
              <th scope="col" class="col-qty">כמות</th>
              <th scope="col" class="col-unit">יחידה</th>
              <th scope="col" class="col-cost">מחיר חומר גלם</th>
            </tr>
          </thead>
          <tbody>
            ${rows}
            <tr class="recipe-cost-total-row">
              <td colspan="4" class="recipe-cost-total-label">סה״כ חומרי גלם</td>
              <td class="col-cost"><strong>${formatMoney(totalCost)}</strong>${costPerKgHTML(totalCost, getRecipeWeightSummary(scaledIngredients.map((ing) => ({ ...ing, quantity: ing.scaledQuantity ?? ing.quantity }))).totalRecipeKg)}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>`;
}

function bindRecipeProductionCalculator(recipe, ingredients, matCtx, { getRecipe, getIngredients } = {}) {
  const input = document.getElementById('recipe-target-products');
  const host = document.getElementById('recipe-scaled-ingredients-host');
  if (!input || !host) return;

  const resolveRecipe = () => (getRecipe ? getRecipe() : recipe);
  const resolveIngredients = () => (getIngredients ? getIngredients() : ingredients);

  const render = () => {
    const currentRecipe = resolveRecipe();
    const currentIngredients = resolveIngredients();
    const target = Number(input.value);
    if (!target || target <= 0) {
      host.hidden = true;
      host.innerHTML = '';
      return;
    }
    const { units } = getRecipeProductYieldInfo(currentRecipe, currentIngredients);
    const scaled = scaleRecipeIngredientsForProductCount(currentIngredients, currentRecipe, target);
    if (!scaled || !units) {
      host.hidden = false;
      host.innerHTML = '<p class="form-hint">לא ניתן לחשב — ודא שמשקל יחידת חלוקה וחומרי גלם מוגדרים.</p>';
      return;
    }
    const ratio = target / units.totalUnits;
    host.hidden = false;
    host.innerHTML = renderScaledIngredientsForProductionHTML(scaled, currentRecipe, matCtx, {
      targetCount: target,
      ratio,
    });
  };

  input.addEventListener('input', render);
  input.addEventListener('change', render);
}

function renderRecipeWeightSummaryHTML(ingredients, recipe, options) {
  const summary = getRecipeWeightSummary(ingredients, { ...options, recipe });
  if (!summary.mainText) return '';

  const unitGrams = recipe?.portionWeightGrams ? Number(recipe.portionWeightGrams) : null;
  const units = unitGrams && summary.totalRecipeKg > 0
    ? computeRecipeProductUnits(summary.totalRecipeKg, 1, unitGrams)
    : null;

  const unitWeightHtml = unitGrams
    ? `<div class="recipe-portion-weight-line"><span>יחידת חלוקה:</span> <strong>${formatSubdivisionWeight(unitGrams)}</strong></div>`
    : '';

  const unitsHtml = units
    ? `<div class="recipe-unit-yield-line">
        <span>יוצא מהמנה:</span> <strong>${formatRecipeQuantity(units.totalUnits)} יחידות</strong>
      </div>`
    : '';

  return `
    <div class="recipe-weight-summary">
      <div class="recipe-weight-main">
        <span class="recipe-weight-label">משקל מנה</span>
        <strong class="recipe-weight-value">${escapeHtml(summary.mainText)}</strong>
      </div>
      ${summary.breakdownText ? `<div class="recipe-weight-breakdown">${escapeHtml(summary.breakdownText)}</div>` : ''}
      ${unitWeightHtml}
      ${unitsHtml}
    </div>`;
}

function renderRecipeTotalHTML(ingredients, recipe, options) {
  return renderRecipeWeightSummaryHTML(ingredients, recipe, options);
}

function readIngredientsFromForm(baseIngredients) {
  return (baseIngredients || []).map((ing) => {
    const row = document.querySelector(`.ing-row[data-ing-id="${ing.id}"]`);
    return {
      ...ing,
      quantity: row?.querySelector('.ing-qty')?.value ?? ing.quantity,
      unitKind: row?.querySelector('.ing-unit')?.value ?? ing.unitKind ?? normalizeRecipeUnitKind(ing.unit),
    };
  });
}

function getRecipeFormContext(baseRecipe) {
  const subdivisionKg = document.getElementById('recipe-subdivision-kg')?.value;
  return {
    ...(baseRecipe || {}),
    yieldPortions: 1,
    showTotalAsPortions: false,
    portionWeightGrams: subdivisionKg ? gramsFromSubdivisionKg(subdivisionKg) : null,
  };
}

/** מה שעוד לא נשמר בטופס + איפה היינו — כדי לחזור לאותו מקום אחרי בחירת חומר או הוספה */
function readRecipeFormDraft() {
  if (!document.getElementById('recipe-name')) return null;
  return {
    name: document.getElementById('recipe-name').value,
    categoryId: document.getElementById('recipe-category')?.value,
    subdivisionKg: document.getElementById('recipe-subdivision-kg')?.value,
    notes: document.getElementById('recipe-notes')?.value,
    scroll: document.getElementById('modal-body')?.scrollTop || 0,
    section: document.querySelector('.recipe-form-sections .stock-chip.active')?.dataset.sec || '',
  };
}

function applyRecipeFormDraft(draft) {
  if (!draft) return;
  const setVal = (id, value) => {
    const el = document.getElementById(id);
    if (el && value != null) el.value = value;
  };
  setVal('recipe-name', draft.name);
  setVal('recipe-category', draft.categoryId);
  setVal('recipe-subdivision-kg', draft.subdivisionKg);
  setVal('recipe-notes', draft.notes);
}

function buildRecipeMaterialContext(mats, suppliers) {
  return {
    matById: new Map(mats.map((m) => [m.id, m])),
    byNameKey: buildMaterialsByNameKey(mats),
    supMap: new Map(suppliers.map((s) => [s.id, s.name])),
  };
}

function ingredientMaterialHasPrice(mat) {
  if (!mat) return false;
  if (isFreeMaterial(mat)) return true;
  const effective = getMaterialEffectivePricePerKg(mat);
  if (effective != null && effective > 0) return true;
  return (Number(mat.unitPrice) || 0) > 0;
}

/** סטטוס שיוך לספקים: linked / no-price / unlinked */
function getIngredientSupplierStatus(mat) {
  if (!mat) return 'unlinked';
  return ingredientMaterialHasPrice(mat) ? 'linked' : 'no-price';
}

function ingredientStatusDotHTML(status, { asButton = false, materialId = null, ingredientId = null } = {}) {
  const map = {
    linked: { cls: 'recipe-ing-status--linked', title: 'משויך לספקים · יש מחיר — לחץ לפתיחה בספקים', label: 'ירוק' },
    'no-price': { cls: 'recipe-ing-status--no-price', title: 'משויך לספקים · אין מחיר — לחץ לפתיחה בספקים', label: 'צהוב' },
    unlinked: { cls: 'recipe-ing-status--unlinked', title: 'לא משויך לספקים — לחץ על שם החומר לבחירה', label: 'אדום' },
  };
  const info = map[status] || map.unlinked;
  const dot = `<span class="recipe-ing-status ${info.cls}" aria-hidden="true"></span>`;
  if (!asButton) {
    return `<span class="recipe-ing-status ${info.cls}" title="${info.title}" aria-label="${info.title}"></span>`;
  }
  const mid = materialId ? ` data-mat-id="${Number(materialId)}"` : '';
  const iid = ingredientId != null ? ` data-ing-id="${Number(ingredientId)}"` : '';
  return `
    <button type="button" class="recipe-ing-status-btn open-ing-in-suppliers"${mid}${iid}
      title="${info.title}" aria-label="${info.title}">
      ${dot}
    </button>`;
}

function resolveIngredientDisplay(ing, ctx) {
  const { mat, priceSource, usedRecipeDefault } = resolveRecipeIngredientMaterial(ing, ctx);
  const lineCost = computeIngredientLineCost(ing, mat);
  const ppk = mat ? computePricePerKg(mat.unitPrice, mat.packageWeightGrams) : null;
  const status = getIngredientSupplierStatus(mat);
  let badge = 'לא משויך לספקים';
  if (mat) {
    const supName = ctx.supMap.get(mat.supplierId) || 'ספק';
    if (isFreeMaterial(mat)) {
      badge = 'ללא עלות';
    } else if (status === 'no-price') {
      badge = `משויך · ללא מחיר · ${supName}`;
    } else if (priceSource === 'max') {
      badge = usedRecipeDefault
        ? `ברירת מחדל · ${supName}`
        : 'מחיר מקס׳ (אוטומטי)';
    } else {
      badge = `${supName} (ידני)`;
    }
    const processed = getMaterialProcessedPricePerKg(mat);
    if (processed != null && !isFreeMaterial(mat)) {
      badge += ` · לאחר עיבוד ${formatMoney(processed)}/ק״ג`;
    }
  }
  return { mat, lineCost, badge, priceSource, ppk, usedRecipeDefault, status };
}

/** מחיר לק״ג של מתכון: עלות ÷ משקל (ליטר נחשב כק״ג, כמו במשקל המתכון) */
export function recipeCostPerKg(cost, totalKg) {
  const c = Number(cost);
  const kg = Number(totalKg);
  if (!(c > 0) || !(kg > 0)) return null;
  return Math.round((c / kg) * 100) / 100;
}

function costPerKgHTML(cost, totalKg) {
  const perKg = recipeCostPerKg(cost, totalKg);
  return perKg != null ? `<span class="recipe-cost-per-kg">${formatMoney(perKg)} לק״ג</span>` : '';
}

/** מה כתוב מתחת לשם כשמשהו חסר. חומר תקין — בלי שורה נוספת */
function ingredientProblemText(status, name) {
  if (status === 'linked' || isTapWater(name)) return '';
  return status === 'no-price' ? 'אין מחיר' : 'לא משויך לספק';
}

function ingredientCostText(lineCost, mat, status) {
  return mat && status !== 'no-price' ? formatMoney(lineCost) : '—';
}

function renderRecipeIngredientRowHTML(ing, ctx) {
  const kind = ing.unitKind || normalizeRecipeUnitKind(ing.unit);
  const { lineCost, mat, status } = resolveIngredientDisplay(ing, ctx);
  return `
      <tr class="ing-row" data-ing-id="${ing.id}">
        <td><button type="button" class="edit-open pick-ing-supplier" title="בחירת חומר וספק"><span class="stock-name">${escapeHtml(ing.name)}</span><span class="stock-lowtag">${ingredientProblemText(status, ing.name)}</span></button></td>
        <td><input type="number" inputmode="decimal" class="ing-qty" min="0.001" step="0.001" value="${formatRecipeQuantity(ing.quantity)}" aria-label="כמות ${escapeHtml(ing.name)}"></td>
        <td><select class="ing-unit" aria-label="יחידה">
          ${RECIPE_WEIGHT_UNITS.map((u) => `<option value="${u.id}" ${kind === u.id ? 'selected' : ''}>${u.label}</option>`).join('')}
        </select></td>
        <td class="stock-num ing-cost">${ingredientCostText(lineCost, mat, status)}</td>
        <td class="edit-col-more"><button type="button" class="edit-more ing-more" aria-label="פעולות ל${escapeHtml(ing.name)}">⋯</button></td>
      </tr>`;
}

/** טבלת חומרים אחת — של המתכון או של תוספת. ההוספה בשורה האחרונה של אותה טבלה */
function renderRecipeIngredientsTableHTML(owner, ctx) {
  return `
    <table class="stock-table edit-table recipe-ing-table" data-owner="${owner.id}">
      <thead><tr><th>חומר גלם</th><th class="ing-col-qty">כמות</th><th class="ing-col-unit">יחידה</th><th class="ing-col-cost">מחיר</th><th class="edit-col-more"></th></tr></thead>
      <tbody>${(owner.ingredients || []).map((ing) => renderRecipeIngredientRowHTML(ing, ctx)).join('')}</tbody>
    </table>
    <button type="button" class="recipe-add-ing-open" data-owner="${owner.id}">+ חומר גלם</button>
    <div class="recipe-add-ing" data-owner="${owner.id}" hidden>
      <div class="mat-search-wrap">
        <input type="text" class="add-ing-search" placeholder="שם החומר" autocomplete="off">
        <input type="hidden" class="add-ing-mat" value="">
        <ul class="mat-search-list hidden add-ing-list"></ul>
      </div>
      <div class="recipe-add-ing-line">
        <input type="number" inputmode="decimal" class="add-ing-qty" min="0.001" step="0.001" placeholder="כמות">
        <select class="add-ing-unit" aria-label="יחידה">${RECIPE_WEIGHT_UNITS.map((u) => `<option value="${u.id}">${u.label}</option>`).join('')}</select>
        <button type="button" class="btn btn-primary add-ing-save">הוסף</button>
      </div>
    </div>`;
}

export function recipeFormTotalHTML(ingredients, ctx, { withAddition = false } = {}) {
  if (!ingredients?.length) return '';
  let cost = 0;
  let missing = 0;
  for (const ing of ingredients) {
    const { lineCost, status } = resolveIngredientDisplay(ing, ctx);
    cost += lineCost;
    if (ingredientProblemText(status, ing.name)) missing += 1;
  }
  const kg = getRecipeWeightSummary(ingredients).totalRecipeKg;
  const perKg = recipeCostPerKg(cost, kg);
  return `
    <span>סה״כ${withAddition ? ' כולל תוספת' : ''}</span>
    <strong>${kg > 0 ? escapeHtml(formatKgWeight(kg)) : '—'}</strong>
    ${cost > 0 ? `<strong>${formatMoney(cost)}</strong>` : ''}
    ${perKg != null ? `<span>${formatMoney(perKg)} לק״ג</span>` : ''}
    ${missing ? `<span class="stock-lowtag">${missing === 1 ? 'לחומר אחד' : `ל-${missing} חומרים`} אין מחיר</span>` : ''}`;
}

async function openIngredientMaterialInSuppliers(mat) {
  if (!mat?.id) {
    showToast('לא משויך לספקים — לחץ על שם החומר לבחירת חומר וספק');
    return;
  }
  try {
    const { requestOpenSupplierMaterial } = await import('./suppliers.js?v=768');
    requestOpenSupplierMaterial(mat.id);
    const { navigateToWorkspace } = await import('../app.js?v=768');
    await navigateToWorkspace('suppliers', 'suppliers');
  } catch (err) {
    showToast(err.message || 'לא ניתן לפתוח בספקים');
  }
}

async function openIngredientSupplierPicker(container, recipe, ing, ctx, mats, suppliers, productCatalog, catalogLayout, returnToView, formDraft) {
  const offers = await getMaterialsByIngredientName(ing.name);
  const currentSource = getIngredientPriceSource(ing);
  const defaultMat = pickRecipeDefaultMaterial(offers);
  const maxMat = pickHighestPricedMaterial(offers);
  const autoMat = defaultMat || maxMat;
  const currentMat = Number(ing.rawMaterialId)
    ? mats.find((m) => m.id === Number(ing.rawMaterialId))
    : null;

  const reopenRecipeEdit = async (toastMsg) => {
    try { await syncProductCostFromRecipe(recipe.id); } catch { /* no products */ }
    closeModal();
    openRecipeForm(container, {
      recipe: await getRecipe(recipe.id, { versionId: recipe.activeVersionId || null }),
      productCatalog,
      layout: catalogLayout,
      returnToView,
      draft: formDraft,
    });
    if (toastMsg) showToast(toastMsg);
  };

  const defaultSupName = defaultMat
    ? (ctx.supMap.get(defaultMat.supplierId) || 'ספק')
    : '';
  const autoLabel = defaultMat
    ? `ברירת מחדל · ${defaultSupName}`
    : 'מחיר גבוה ביותר (אוטומטי)';
  const autoMeta = autoMat
    ? `${formatMoney(materialComparisonPriceDisplay(autoMat))}/ק"ג משוער`
    : 'אין מחירים';

  openModal({
    title: `בחירת חומר גלם וספק`,
    modalClass: 'modal-ingredient-edit',
    bodyHTML: `
      <p class="form-hint ingredient-edit-intro">בחר חומר גלם מרשימת הספקים, ואז בחר ספק/מחיר מההצעות למטה.</p>
      <div class="form-group" style="margin-top:0">
        <label for="change-ing-mat-search">1 · חומר גלם מספקים</label>
        <input type="search" id="change-ing-mat-search" placeholder="חפש לפי שם חומר, ספק או מילה נרדפת..." autocomplete="off">
        <p class="form-hint" id="change-ing-mat-count"></p>
        <div class="ing-mat-browse" id="change-ing-mat-browse"></div>
      </div>
      <button type="button" class="btn btn-secondary btn-sm" id="change-ing-mat-btn" style="width:100%;margin-bottom:16px">שמור את השם שהוקלד ללא שיוך לספק</button>
      <hr style="border:none;border-top:1px solid var(--border);margin:0 0 16px">
      <p class="form-hint" style="margin-top:0"><strong>2 · ספק / מחיר</strong> ל<strong>${escapeHtml(ing.name)}</strong> — ${defaultMat ? `ברירת מחדל: ${escapeHtml(defaultSupName)}` : 'ברירת מחדל: המחיר הגבוה ביותר'} · ניתן לבחור ספק אחר לעקיפה במתכון זה</p>
      <div class="ing-price-picker">
        <button type="button" class="ing-price-option${currentSource === 'max' ? ' active' : ''}" data-source="max">
          <span class="ing-price-option-name">${escapeHtml(autoLabel)}</span>
          <span class="ing-price-option-meta">${autoMeta}</span>
        </button>
        ${offers.map((m) => {
    const sup = ctx.supMap.get(m.supplierId) || 'ספק';
    const ppk = computePricePerKg(m.unitPrice, m.packageWeightGrams);
    const isActive = currentSource === 'supplier' && Number(ing.rawMaterialId) === m.id;
    const defMark = m.isRecipeDefault ? ' ★' : '';
    return `
        <button type="button" class="ing-price-option${isActive ? ' active' : ''}" data-source="supplier" data-mid="${m.id}">
          <span class="ing-price-option-name">${escapeHtml(sup)}${defMark} · ${escapeHtml(m.name)}</span>
          <span class="ing-price-option-meta">${formatMoney(m.unitPrice)}/${escapeHtml(m.unit)}${ppk != null ? ` · ${formatMoney(ppk)}/ק"ג` : ''}</span>
        </button>`;
  }).join('')}
        ${!offers.length ? '<p class="form-hint">אין התאמות מדויקות לשם — חפש ברשימת הספקים למעלה</p>' : ''}
      </div>`,
    footerHTML: '<button class="btn btn-secondary modal-cancel">חזרה למתכון</button>',
  });
  document.querySelector('.modal-cancel')?.addEventListener('click', async () => {
    closeModal();
    openRecipeForm(container, {
      recipe: await getRecipe(recipe.id, { versionId: recipe.activeVersionId || null }),
      productCatalog,
      layout: catalogLayout,
      returnToView,
      draft: formDraft,
    });
  });

  const applyMaterialSelection = async (mat, toastMsg = 'חומר גלם עודכן ✓') => {
    if (!mat) return;
    try {
      await updateRecipeIngredient(ing.id, {
        name: mat.name,
        priceSource: 'supplier',
        rawMaterialId: mat.id,
      });
      await reopenRecipeEdit(toastMsg);
    } catch (err) {
      showToast(err.message || 'שגיאה');
    }
  };

  bindIngredientMaterialBrowser({
    mats,
    supMap: ctx.supMap,
    currentMatId: currentMat?.id || null,
    ingredientName: ing.name,
    onPick: (mat) => { applyMaterialSelection(mat); },
  });

  document.getElementById('change-ing-mat-btn')?.addEventListener('click', async () => {
    const searchName = document.getElementById('change-ing-mat-search')?.value.trim();
    const mat = searchName
      ? (mats.find((m) => m.name === searchName)
        || mats.find((m) => m.name.toLowerCase() === searchName.toLowerCase()))
      : null;
    const newName = mat?.name || searchName;
    if (!newName) return showToast('בחר או הזן שם חומר');
    if (newName === ing.name && !mat) return showToast('אותו חומר');
    try {
      if (mat) {
        await applyMaterialSelection(mat, 'חומר הוחלף ✓');
        return;
      }
      await updateRecipeIngredient(ing.id, {
        name: newName,
        priceSource: 'max',
        rawMaterialId: null,
      });
      await reopenRecipeEdit('חומר הוחלף ✓');
    } catch (err) {
      showToast(err.message || 'שגיאה');
    }
  });

  document.querySelectorAll('.ing-price-option').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        const source = btn.dataset.source;
        const patch = source === 'supplier'
          ? { priceSource: 'supplier', rawMaterialId: Number(btn.dataset.mid) }
          : { priceSource: 'max', rawMaterialId: null };
        await updateRecipeIngredient(ing.id, patch);
        await reopenRecipeEdit('תמחור עודכן ✓');
      } catch (err) {
        showToast(err.message || 'שגיאה');
      }
    });
  });
}

function materialComparisonPriceDisplay(mat) {
  const ppk = computePricePerKg(mat?.unitPrice, mat?.packageWeightGrams);
  return ppk != null ? ppk : (Number(mat?.unitPrice) || 0);
}

function ingredientMaterialOptionHTML(mat, { supplierName, isCurrent, offerCount = 1 }) {
  const perKg = getMaterialEffectivePricePerKg(mat);
  const price = isFreeMaterial(mat)
    ? 'ללא עלות'
    : (perKg != null && perKg > 0 ? `${formatMoney(perKg)}/ק"ג` : 'ללא מחיר');
  const synonyms = getMaterialSynonyms(mat);
  const alias = synonyms.length ? ` · גם: ${synonyms.slice(0, 2).join(', ')}` : '';
  const offersMeta = offerCount > 1 ? ` · ${offerCount} ספקים` : '';
  return `
    <button type="button" class="ing-mat-option${isCurrent ? ' active' : ''}" data-id="${mat.id}">
      <span class="ing-mat-option-name">${escapeHtml(mat.name)}${isCurrent ? ' ✓' : ''}</span>
      <span class="ing-mat-option-meta">${escapeHtml(supplierName || 'ללא ספק')} · ${escapeHtml(price)}${escapeHtml(offersMeta)}${escapeHtml(alias)}</span>
    </button>`;
}

/** רשימת חומרי גלם גלויה עם חיפוש חי — מקובצת לפי שם (הצעות ספק לא מופיעות כאופציות כפולות) */
function bindIngredientMaterialBrowser({ mats, supMap, currentMatId, ingredientName, onPick }) {
  const searchEl = document.getElementById('change-ing-mat-search');
  const listEl = document.getElementById('change-ing-mat-browse');
  const countEl = document.getElementById('change-ing-mat-count');
  if (!searchEl || !listEl) return;

  const supplierNameOf = (mat) => supMap.get(mat.supplierId) || '';
  const nameKey = normalizeMaterialKey(ingredientName || '');

  // קיבוץ לפי שם — שורה אחת לכל חומר; בוחרים את ברירת המחדל / הנוכחי / הראשון
  const byName = new Map();
  for (const m of mats || []) {
    const key = normalizeMaterialKey(m.name);
    if (!key) continue;
    if (!byName.has(key)) byName.set(key, []);
    byName.get(key).push(m);
  }
  const grouped = [...byName.values()].map((offers) => {
    const current = offers.find((o) => o.id === currentMatId);
    const recipeDefault = offers.find((o) => o.isRecipeDefault);
    const primary = current || recipeDefault || offers[0];
    return { primary, offers, offerCount: offers.length };
  });

  const rank = (g) => {
    if (g.offers.some((o) => o.id === currentMatId)) return 0;
    if (nameKey && normalizeMaterialKey(g.primary.name) === nameKey) return 1;
    return 2;
  };
  const ordered = grouped.sort((a, b) => (
    rank(a) - rank(b) || a.primary.name.localeCompare(b.primary.name, 'he')
  ));

  const render = (query = '') => {
    const term = query.trim();
    const filtered = term
      ? ordered.filter((g) => g.offers.some((m) => materialMatchesSearch(m, term, {
        supplierName: supplierNameOf(m),
      })))
      : ordered;
    if (countEl) {
      countEl.textContent = filtered.length
        ? `${filtered.length} חומרי גלם — לחץ לשיוך מיידי`
        : 'לא נמצאו התאמות';
    }
    listEl.innerHTML = filtered.length
      ? filtered.map((g) => ingredientMaterialOptionHTML(g.primary, {
        supplierName: supplierNameOf(g.primary),
        isCurrent: g.offers.some((o) => o.id === currentMatId),
        offerCount: g.offerCount,
      })).join('')
      : '<p class="form-hint" style="padding:12px">אין חומר גלם תואם. אפשר לשמור את השם שהוקלד בלי שיוך.</p>';
  };

  searchEl.addEventListener('input', () => render(searchEl.value));
  listEl.addEventListener('click', (e) => {
    const btn = e.target.closest('.ing-mat-option');
    if (!btn) return;
    const mat = mats.find((m) => m.id === Number(btn.dataset.id));
    if (mat && onPick) onPick(mat);
  });
  render();
}

function refreshRecipeIngredientCosts(baseIngredients, ctx) {
  const current = readIngredientsFromForm(baseIngredients);
  document.querySelectorAll('.ing-row').forEach((row) => {
    const ing = current.find((i) => i.id === Number(row.dataset.ingId));
    if (!ing) return;
    const { lineCost, mat, status } = resolveIngredientDisplay(ing, ctx);
    row.querySelector('.ing-cost').textContent = ingredientCostText(lineCost, mat, status);
  });
}

function refreshRecipeYieldPreview(baseIngredients, baseRecipe) {
  const statsEl = document.getElementById('recipe-yield-stats');
  if (!statsEl) return;
  const ingredients = readIngredientsFromForm(baseIngredients);
  const recipe = getRecipeFormContext(baseRecipe);
  statsEl.innerHTML = renderRecipeProductYieldStatsHTML(recipe, ingredients);
}

function refreshRecipeTotalDisplay(baseIngredients, baseRecipe, ctx) {
  refreshRecipeIngredientCosts(baseIngredients, ctx);
  const el = document.getElementById('recipe-ing-total');
  if (!el) return;
  el.innerHTML = recipeFormTotalHTML(readIngredientsFromForm(baseIngredients), ctx, { withAddition: el.dataset.addition === '1' });
  refreshRecipeYieldPreview(baseIngredients, baseRecipe);
}

function formatRatioFactor(r) {
  if (!Number.isFinite(r) || r <= 0) return '—';
  const rounded = Math.round(r * 1000) / 1000;
  if (Math.abs(rounded - 1) < 0.001) return '1';
  return String(rounded).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
}

function printRatioSnapshot(snapshot) {
  if (!snapshot?.rows?.length) {
    showToast('אין נתונים להדפסה');
    return;
  }
  const html = buildRatioPrintHtml(snapshot);
  if (!printRatioHtml(html)) {
    showToast('ההדפסה לא נפתחה — נסו שוב');
  }
}

export function bindRatioCalculator(recipe, hostEl, { onVersionSaved } = {}) {
  const ingredients = recipe.ingredients || [];
  if (!ingredients.length) {
    hostEl.innerHTML = '<p class="form-hint">אין חומרים במתכון זה</p>';
    return;
  }

  const state = {
    anchorId: ingredients[0].id,
    targetQty: Number(ingredients[0].quantity),
    cakeWeightKg: recipe.portionWeightGrams
      ? formatRecipeQuantity(recipe.portionWeightGrams / 1000)
      : '',
    cakeCount: '',
    scaleMode: 'anchor',
  };

  const getAnchor = () => ingredients.find((i) => i.id === Number(state.anchorId));

  const getCakeWeightGrams = () => gramsFromSubdivisionKg(state.cakeWeightKg);

  const getOriginalTotalGrams = () => recipeTotalWeightGrams(ingredients);

  const impliedUnitCount = (totalGrams, unitGrams) => {
    if (!totalGrams || !unitGrams) return null;
    const n = totalGrams / unitGrams;
    return Number.isFinite(n) && n > 0 ? n : null;
  };

  const syncPassiveInput = (input, value, formatter = (v) => v) => {
    if (!input || document.activeElement === input) return;
    input.value = formatter(value);
  };

  const render = () => {
    const anchor = getAnchor();
    if (!anchor) return;

    const baseQty = Number(anchor.quantity);
    const targetQty = Number(state.targetQty);
    let scaled;
    let ratio = 1;
    const cakeWG = getCakeWeightGrams();
    const cakeCountNum = Number(state.cakeCount);
    const useUnitsScale = state.scaleMode === 'units' && cakeCountNum > 0 && cakeWG;

    if (useUnitsScale) {
      const targetTotalG = cakeCountNum * cakeWG;
      const origG = getOriginalTotalGrams();
      scaled = scaleIngredientsToTargetGrams(ingredients, targetTotalG);
      ratio = origG > 0 ? targetTotalG / origG : 1;
      const anchorScaled = scaled.find((i) => i.id === Number(state.anchorId));
      if (anchorScaled?.scaledQuantity != null) state.targetQty = anchorScaled.scaledQuantity;
    } else {
      try {
        scaled = scaleRecipeIngredients(ingredients, state.anchorId, targetQty);
        ratio = targetQty / baseQty;
      } catch (err) {
        hostEl.querySelector('#ratio-tbody')?.replaceChildren();
        hostEl.querySelector('#ratio-change-banner')?.replaceChildren();
        const errEl = hostEl.querySelector('#ratio-error');
        if (errEl) errEl.textContent = err.message || 'שגיאה';
        return;
      }
    }

    const errEl = hostEl.querySelector('#ratio-error');
    if (errEl) errEl.textContent = '';

    const scaledTotalG = recipeTotalWeightGrams(scaled, { useScaled: true });
    const displayTargetQty = Number(state.targetQty);

    if (state.scaleMode === 'anchor' && cakeWG && scaledTotalG) {
      const implied = impliedUnitCount(scaledTotalG, cakeWG);
      if (implied != null) {
        state.cakeCount = String(implied);
        syncPassiveInput(
          hostEl.querySelector('#ratio-cake-count'),
          implied,
          (v) => formatRecipeQuantity(v),
        );
      }
    } else if (useUnitsScale) {
      syncPassiveInput(
        hostEl.querySelector('#ratio-target'),
        displayTargetQty,
        (v) => formatRecipeQuantity(v),
      );
    }

    const unitsInfo = cakeWG && scaledTotalG
      ? computeRecipeProductUnits(scaledTotalG / 1000, 1, cakeWG)
      : null;

    const bannerEl = hostEl.querySelector('#ratio-change-banner');
    if (bannerEl) {
      bannerEl.innerHTML = `
        <div class="ratio-change-banner-inner">
          <span class="ratio-change-label">שינוי יחס — ${escapeHtml(anchor.name)}</span>
          <span class="ratio-change-values">
            מ-<strong>${formatRecipeQuantity(baseQty)}</strong> ${escapeHtml(anchor.unit)}
            ל-<strong>${formatRecipeQuantity(displayTargetQty)}</strong> ${escapeHtml(anchor.unit)}
          </span>
          <span class="ratio-factor-badge">×${formatRatioFactor(ratio)}</span>
        </div>`;
    }

    const tbody = hostEl.querySelector('#ratio-tbody');
    if (tbody) {
      tbody.innerHTML = scaled.map((ing) => {
        const isAnchor = ing.id === Number(state.anchorId);
        const orig = ingredients.find((i) => i.id === ing.id);
        return `
        <tr class="ratio-ing-row${isAnchor ? ' ratio-anchor-row is-anchor-selected' : ''}" data-ing-id="${ing.id}">
          <td class="ratio-pick-col">
            <input type="radio" name="ratio-anchor-pick" value="${ing.id}" ${isAnchor ? 'checked' : ''} aria-label="שנה לפי ${escapeHtml(ing.name)}">
          </td>
          <td>${escapeHtml(ing.name)}</td>
          <td class="ratio-col-orig">${formatRecipeQuantity(orig?.quantity)} ${escapeHtml(ing.unit)}</td>
          <td class="ratio-col-calc"><strong>${ing.scaledQuantity}</strong> ${escapeHtml(ing.unit)}</td>
        </tr>`;
      }).join('') + (() => {
        const totalHtml = renderRecipeWeightSummaryHTML(scaled, recipe, { useScaled: true });
        return totalHtml
          ? `<tr class="recipe-total-row"><td colspan="4">${totalHtml}</td></tr>`
          : '';
      })();
    }

    const yieldEl = hostEl.querySelector('#ratio-yield-result');
    if (yieldEl) {
      if (unitsInfo) {
        const modeHint = useUnitsScale ? 'לפי יחידות שהוזנו' : 'לפי כמות יעד';
        yieldEl.innerHTML = `${modeHint}: <strong>${formatRecipeQuantity(unitsInfo.totalUnits)}</strong> יחידות × ${formatSubdivisionWeight(cakeWG)}`;
        yieldEl.hidden = false;
      } else if (cakeWG) {
        yieldEl.innerHTML = 'הזן כמות יעד או מספר יחידות לחישוב';
        yieldEl.hidden = false;
      } else {
        yieldEl.hidden = true;
        yieldEl.innerHTML = '';
      }
    }

    const cakesResultEl = hostEl.querySelector('#ratio-cakes-result');
    if (cakesResultEl) {
      if (useUnitsScale && cakeCountNum > 0 && cakeWG) {
        cakesResultEl.innerHTML = `
          המתכון מותאם ל-<strong>${formatRecipeQuantity(cakeCountNum)}</strong> יחידות × ${formatSubdivisionWeight(cakeWG)}
          = <strong>${formatKgWeight((cakeCountNum * cakeWG) / 1000)}</strong>
          (סה"כ מחושב: ${formatKgWeight(scaledTotalG / 1000)})`;
        cakesResultEl.hidden = false;
      } else {
        cakesResultEl.hidden = true;
        cakesResultEl.innerHTML = '';
      }
    }

    const weightSummary = getRecipeWeightSummary(scaled, { useScaled: true, recipe });
    const extras = [];
    if (yieldEl && !yieldEl.hidden && yieldEl.textContent.trim()) {
      extras.push(yieldEl.textContent.trim());
    }
    if (cakesResultEl && !cakesResultEl.hidden && cakesResultEl.textContent.trim()) {
      extras.push(cakesResultEl.textContent.trim());
    }
    hostEl._ratioPrintSnapshot = {
      recipeName: recipe.name,
      anchorName: anchor.name,
      anchorUnit: anchor.unit,
      baseQty: formatRecipeQuantity(baseQty),
      targetQty: formatRecipeQuantity(displayTargetQty),
      ratioFactor: formatRatioFactor(ratio),
      rows: scaled.map((ing) => {
        const orig = ingredients.find((i) => i.id === ing.id);
        return {
          name: ing.name,
          unit: ing.unit,
          origQty: formatRecipeQuantity(orig?.quantity),
          scaledQty: String(ing.scaledQuantity),
          isAnchor: ing.id === Number(state.anchorId),
        };
      }),
      totalText: weightSummary.mainText
        ? [weightSummary.mainText, weightSummary.breakdownText].filter(Boolean).join(' · ')
        : '',
      extras,
      printedAt: new Date().toLocaleString('he-IL'),
    };

    hostEl.querySelectorAll('.ratio-ing-row').forEach((row) => {
      row.addEventListener('click', (e) => {
        if (e.target.closest('input[type="radio"]')) return;
        const id = Number(row.dataset.ingId);
        state.anchorId = id;
        state.scaleMode = 'anchor';
        const ing = ingredients.find((i) => i.id === id);
        state.targetQty = Number(ing?.quantity) || state.targetQty;
        const targetInput = hostEl.querySelector('#ratio-target');
        if (targetInput) targetInput.value = formatRecipeQuantity(state.targetQty);
        hostEl.querySelector(`input[name="ratio-anchor-pick"][value="${id}"]`)?.click();
        render();
      });
    });

    hostEl.querySelectorAll('input[name="ratio-anchor-pick"]').forEach((radio) => {
      radio.onclick = (e) => e.stopPropagation();
      radio.onchange = () => {
        state.anchorId = Number(radio.value);
        state.scaleMode = 'anchor';
        const ing = ingredients.find((i) => i.id === state.anchorId);
        state.targetQty = Number(ing?.quantity) || 1;
        const targetInput = hostEl.querySelector('#ratio-target');
        if (targetInput) targetInput.value = formatRecipeQuantity(state.targetQty);
        render();
      };
    });
  };

  hostEl.innerHTML = `
    <div class="ratio-actions">
      <button type="button" class="btn btn-secondary btn-sm" id="ratio-print-btn">🖨️ הדפס</button>
      ${!recipe.parentRecipeId ? '<button type="button" class="btn btn-primary btn-sm" id="ratio-save-version-btn">💾 שמור כגרסה חדשה</button>' : ''}
      ${!recipe.parentRecipeId && canEditRecipes(getCurrentUserRole()) ? '<button type="button" class="btn btn-secondary btn-sm" id="ratio-save-new-recipe-btn">📄 שמור כמתכון חדש</button>' : ''}
    </div>
    <div id="ratio-new-recipe-panel" class="ratio-new-recipe-panel" hidden>
      <div class="form-group">
        <label for="ratio-new-recipe-name">שם המתכון החדש</label>
        <input type="text" id="ratio-new-recipe-name" maxlength="80" value="${escapeHtml(`${recipe.name} — עותק`)}">
        <p class="form-hint" id="ratio-new-recipe-warn" hidden></p>
      </div>
      <div class="form-group">
        <label for="ratio-new-recipe-cat">קטגוריה</label>
        <select id="ratio-new-recipe-cat"><option value="${Number(recipe.categoryId) || ''}">טוען…</option></select>
      </div>
      <p class="form-hint">נשמר עם הכמויות המחושבות כאן ופרטי האפייה. לא מקושר למוצרים של המקורי. המתכון המקורי לא משתנה.</p>
      <div class="ratio-new-recipe-actions">
        <button type="button" class="btn btn-primary btn-sm" id="ratio-new-recipe-save">שמור ופתח את המתכון</button>
        <button type="button" class="btn btn-secondary btn-sm" id="ratio-new-recipe-cancel">ביטול</button>
      </div>
    </div>
    <p class="form-hint ratio-intro">סמן חומר גלם לשינוי, הזן כמות יעד — או הזן משקל יחידה ומספר יחידות. השדות מסתנכרנים אוטומטית. שמירה כגרסה חדשה משאירה את הגרסה הנוכחית כמו שהיא.</p>
    <div id="ratio-change-banner" class="ratio-change-banner"></div>
    <div id="ratio-error" class="ratio-error" role="alert"></div>
    <div class="form-group">
      <label>כמות יעד לחומר שנבחר</label>
      <input type="number" id="ratio-target" min="0.001" step="0.001" value="${formatRecipeQuantity(ingredients[0].quantity)}">
    </div>
    <div class="ratio-table-wrap">
      <table class="ratio-table">
        <thead>
          <tr>
            <th class="ratio-pick-col" scope="col"></th>
            <th scope="col">חומר גלם</th>
            <th scope="col">מקור</th>
            <th scope="col">מחושב</th>
          </tr>
        </thead>
        <tbody id="ratio-tbody"></tbody>
      </table>
    </div>
    <div class="ratio-cake-tools">
      <h3 class="ratio-cake-tools-title">חישוב לפי יחידות</h3>
      <p class="form-hint" style="margin-bottom:10px">שנה כמות יעד — יתעדכן מספר היחידות. או הזן יחידות ומשקל — המתכון יתאים ליחס.</p>
      <div class="ratio-cake-grid">
        <div class="form-group">
          <label>משקל יחידה (ק"ג)</label>
          <input type="number" id="ratio-cake-weight" min="0.001" step="0.001" placeholder="למשל: 0.1 או 3" value="${escapeHtml(state.cakeWeightKg)}">
        </div>
        <div class="form-group">
          <label>כמה יחידות?</label>
          <input type="number" id="ratio-cake-count" min="0.001" step="0.001" placeholder="למשל: 10" value="">
        </div>
      </div>
      <p id="ratio-yield-result" class="ratio-yield-result" hidden></p>
      <p id="ratio-cakes-result" class="ratio-cakes-result" hidden></p>
    </div>`;

  hostEl.querySelector('#ratio-target')?.addEventListener('input', (e) => {
    state.scaleMode = 'anchor';
    state.targetQty = Number(e.target.value);
    render();
  });

  hostEl.querySelector('#ratio-cake-weight')?.addEventListener('input', (e) => {
    state.cakeWeightKg = e.target.value;
    if (!state.cakeCount && state.scaleMode === 'units') state.scaleMode = 'anchor';
    render();
  });

  hostEl.querySelector('#ratio-cake-count')?.addEventListener('input', (e) => {
    state.cakeCount = e.target.value;
    if (state.cakeCount && state.cakeWeightKg) {
      state.scaleMode = 'units';
    } else if (!state.cakeCount) {
      state.scaleMode = 'anchor';
    }
    render();
  });

  hostEl.querySelector('#ratio-print-btn')?.addEventListener('click', () => {
    printRatioSnapshot(hostEl._ratioPrintSnapshot);
  });

  const currentScaledIngredients = () => {
    const cakeWG = getCakeWeightGrams();
    const cakeCountNum = Number(state.cakeCount);
    if (state.scaleMode === 'units' && cakeCountNum > 0 && cakeWG) {
      return scaleIngredientsToTargetGrams(ingredients, cakeCountNum * cakeWG);
    }
    return scaleRecipeIngredients(ingredients, state.anchorId, Number(state.targetQty));
  };

  const newPanel = hostEl.querySelector('#ratio-new-recipe-panel');
  const newName = hostEl.querySelector('#ratio-new-recipe-name');
  const newWarn = hostEl.querySelector('#ratio-new-recipe-warn');
  const checkNewName = async () => {
    const exists = await recipeNameExists(newName?.value);
    if (newWarn) {
      newWarn.hidden = !exists;
      newWarn.textContent = exists ? '⚠️ כבר יש מתכון בשם הזה — כדאי לבחור שם אחר' : '';
    }
    return exists;
  };
  hostEl.querySelector('#ratio-save-new-recipe-btn')?.addEventListener('click', async () => {
    if (!hostEl._ratioPrintSnapshot?.rows?.length) return showToast('אין כמויות מחושבות לשמירה');
    if (!newPanel) return;
    newPanel.hidden = !newPanel.hidden;
    if (newPanel.hidden) return;
    const catSel = hostEl.querySelector('#ratio-new-recipe-cat');
    try {
      const layout = await getRecipesCatalogLayout();
      if (catSel) {
        catSel.innerHTML = buildRecipeCategorySelectOptions(layout, recipe.categoryId);
        const origCat = String(Number(recipe.categoryId) || '');
        if (origCat && ![...catSel.options].some((o) => o.value === origCat)) {
          catSel.insertAdjacentHTML('afterbegin', `<option value="${origCat}">הקטגוריה של המתכון המקורי</option>`);
        }
        if (origCat) catSel.value = origCat;
      }
    } catch { /* נשארת הקטגוריה של המקורי */ }
    await checkNewName();
    newName?.focus();
    newName?.select();
  });
  newName?.addEventListener('input', () => { checkNewName(); });
  hostEl.querySelector('#ratio-new-recipe-cancel')?.addEventListener('click', () => {
    if (newPanel) newPanel.hidden = true;
  });
  hostEl.querySelector('#ratio-new-recipe-save')?.addEventListener('click', async (e) => {
    // חייב לפני כל await — אחריו e.currentTarget כבר null וה-handler נופל בשקט (באג «לא שומר»)
    const btn = e.currentTarget;
    if (!canEditRecipes(getCurrentUserRole())) return showToast(PERMISSION_DENIED_MESSAGE);
    const name = String(newName?.value || '').trim();
    if (!name) return showToast('הזן שם למתכון');
    if (await checkNewName() && !confirm(`כבר יש מתכון בשם «${name}». לשמור בכל זאת?`)) return;
    btn.disabled = true;
    try {
      const categoryId = Number(hostEl.querySelector('#ratio-new-recipe-cat')?.value) || recipe.categoryId;
      const newId = await createRecipeFromScaled(recipe.id, currentScaledIngredients(), { name, categoryId });
      showToast(`נשמר כמתכון חדש «${name}» ✓`);
      closeModal();
      requestOpenRecipe(newId);
      const { navigateToWorkspace } = await import('../app.js?v=768');
      await navigateToWorkspace('recipes', 'recipes');
    } catch (err) {
      btn.disabled = false;
      showToast(err.message || 'שגיאה בשמירת המתכון');
    }
  });

  hostEl.querySelector('#ratio-save-version-btn')?.addEventListener('click', async () => {
    if (!hostEl._ratioPrintSnapshot?.rows?.length) return showToast('אין כמויות מחושבות לשמירה');
    const nextNum = (recipe.versions?.length || 1) + 1;
    const name = prompt('שם לגרסה החדשה:', `גרסה ${nextNum} — יחס`);
    if (name === null) return;
    const makeDefault = confirm('לקבוע את הגרסה החדשה כברירת מחדל למנות?\n(ביטול = נשמרת כגרסה נוספת בלי לשנות מנות)');
    try {
      const cakeWG = getCakeWeightGrams();
      const cakeCountNum = Number(state.cakeCount);
      const useUnitsScale = state.scaleMode === 'units' && cakeCountNum > 0 && cakeWG;
      let scaled;
      if (useUnitsScale) {
        scaled = scaleIngredientsToTargetGrams(ingredients, cakeCountNum * cakeWG);
      } else {
        scaled = scaleRecipeIngredients(ingredients, state.anchorId, Number(state.targetQty));
      }
      const vid = await createRecipeVersionFromScaled(recipe.id, scaled, {
        name: name.trim(),
        setAsDefault: makeDefault,
      });
      showToast(makeDefault ? 'נשמר כגרסה חדשה ונקבע למנות ✓' : 'נשמר כגרסה חדשה ✓');
      if (typeof onVersionSaved === 'function') {
        await onVersionSaved(vid);
      } else {
        const updated = await getRecipe(recipe.id, { versionId: vid });
        bindRatioCalculator(updated, hostEl);
      }
    } catch (err) {
      showToast(err.message || 'שגיאה בשמירת גרסה');
    }
  });

  render();
}

function findRecipeCategoryPath(layout, categoryId) {
  if (!layout?.groups) return '';
  for (const group of layout.groups) {
    for (const cat of group.categories) {
      if (Number(cat.id) === Number(categoryId)) {
        if (layout.groups.length > 1) return `${group.name} › ${cat.name}`;
        return cat.name;
      }
    }
  }
  return '';
}

function findProductCategoryName(productCatalog, categoryId) {
  if (!categoryId || !productCatalog) return '';
  for (const group of productCatalog.groups) {
    for (const cat of group.categories) {
      if (Number(cat.id) === Number(categoryId)) {
        return group.name ? `${group.name} › ${cat.name}` : cat.name;
      }
    }
  }
  for (const cat of productCatalog.ungrouped || []) {
    if (Number(cat.id) === Number(categoryId)) return cat.name;
  }
  return '';
}

function buildBakingParamsFieldsHTML(values, { idPrefix = 'recipe' } = {}) {
  const oven = values?.bakeOvenType || '';
  const isPreset = oven === 'large' || oven === 'small';
  const isCustom = oven && !isPreset;
  return `
        <div class="form-group" style="margin-top:12px">
          <label>סוג תנור</label>
          <div class="recipe-oven-type-row">
            <label class="checkbox-label">
              <input type="radio" name="${idPrefix}-oven-type" value="large" ${oven === 'large' ? 'checked' : ''}>
              ${escapeHtml(RECIPE_OVEN_TYPES.large)}
            </label>
            <label class="checkbox-label">
              <input type="radio" name="${idPrefix}-oven-type" value="small" ${oven === 'small' ? 'checked' : ''}>
              ${escapeHtml(RECIPE_OVEN_TYPES.small)}
            </label>
            <label class="checkbox-label">
              <input type="radio" name="${idPrefix}-oven-type" value="custom" ${isCustom ? 'checked' : ''}>
              אחר
            </label>
          </div>
          <input type="text" id="${idPrefix}-oven-custom" class="recipe-oven-custom${isCustom ? '' : ' hidden'}" maxlength="40" placeholder="למשל: תנור הילוך, תנור רצפתי..." value="${isCustom ? escapeHtml(oven) : ''}">
          <p class="form-hint">אפייה שונה לפי גודל התנור — ניתן להוסיף סוגים נוספים</p>
        </div>
        <div class="recipe-baking-grid">
          <div class="form-group">
            <label>טמפ׳ אפייה (°C)</label>
            <input type="number" id="${idPrefix}-bake-temp" min="1" max="500" step="1" placeholder="180" value="${values?.bakeTempC ?? ''}">
          </div>
          <div class="form-group">
            <label>זמן אפייה (דק׳)</label>
            <input type="number" id="${idPrefix}-bake-time" min="0" step="1" placeholder="25" value="${values?.bakeTimeMinutes ?? ''}">
          </div>
          <div class="form-group">
            <label>קיטור (שניות)</label>
            <input type="number" id="${idPrefix}-bake-steam" min="0" step="1" placeholder="30" value="${values?.bakeSteamSeconds ?? ''}">
          </div>
          <div class="form-group">
            <label>יבוש (דק׳)</label>
            <input type="number" id="${idPrefix}-bake-dry" min="0" step="1" placeholder="10" value="${values?.bakeDryMinutes ?? ''}">
          </div>
        </div>`;
}

function buildBakingProfileOvenBlockHTML(prefix, label, enabled, values) {
  return `
    <div class="baking-profile-oven-block" data-oven="${prefix}">
      <label class="checkbox-label baking-profile-oven-toggle">
        <input type="checkbox" id="baking-profile-oven-${prefix}" ${enabled ? 'checked' : ''}>
        <span>${escapeHtml(label)}</span>
      </label>
      <div class="recipe-baking-grid baking-profile-oven-fields${enabled ? '' : ' hidden'}" id="baking-profile-oven-${prefix}-fields">
        <div class="form-group">
          <label>טמפ׳ אפייה (°C)</label>
          <input type="number" id="baking-profile-${prefix}-temp" min="1" max="500" step="1" placeholder="180" value="${values?.bakeTempC ?? ''}">
        </div>
        <div class="form-group">
          <label>זמן אפייה (דק׳)</label>
          <input type="number" id="baking-profile-${prefix}-time" min="0" step="1" placeholder="25" value="${values?.bakeTimeMinutes ?? ''}">
        </div>
        <div class="form-group">
          <label>קיטור (שניות)</label>
          <input type="number" id="baking-profile-${prefix}-steam" min="0" step="1" placeholder="30" value="${values?.bakeSteamSeconds ?? ''}">
        </div>
        <div class="form-group">
          <label>יבוש (דק׳)</label>
          <input type="number" id="baking-profile-${prefix}-dry" min="0" step="1" placeholder="10" value="${values?.bakeDryMinutes ?? ''}">
        </div>
      </div>
    </div>`;
}

function buildBakingProfileFormFieldsHTML(profile) {
  const p = profile || {};
  const largeEnabled = profile ? !!p.ovenLargeEnabled : true;
  const smallEnabled = profile ? !!p.ovenSmallEnabled : false;
  return `
    <p class="form-hint" style="margin-top:0">סמן תנור גדול, תנור קטן, או את שניהם — לכל תנור נתונים נפרדים</p>
    ${buildBakingProfileOvenBlockHTML('large', RECIPE_OVEN_TYPES.large, largeEnabled, {
    bakeTempC: p.largeBakeTempC,
    bakeTimeMinutes: p.largeBakeTimeMinutes,
    bakeSteamSeconds: p.largeBakeSteamSeconds,
    bakeDryMinutes: p.largeBakeDryMinutes,
  })}
    ${buildBakingProfileOvenBlockHTML('small', RECIPE_OVEN_TYPES.small, smallEnabled, {
    bakeTempC: p.smallBakeTempC,
    bakeTimeMinutes: p.smallBakeTimeMinutes,
    bakeSteamSeconds: p.smallBakeSteamSeconds,
    bakeDryMinutes: p.smallBakeDryMinutes,
  })}`;
}

function bindBakingProfileOvenToggles() {
  ['large', 'small'].forEach((prefix) => {
    const cb = document.getElementById(`baking-profile-oven-${prefix}`);
    const fields = document.getElementById(`baking-profile-oven-${prefix}-fields`);
    cb?.addEventListener('change', () => {
      fields?.classList.toggle('hidden', !cb.checked);
    });
  });
}

function readBakingProfileOvensFromForm() {
  const readOven = (prefix) => ({
    bakeTempC: document.getElementById(`baking-profile-${prefix}-temp`)?.value,
    bakeTimeMinutes: document.getElementById(`baking-profile-${prefix}-time`)?.value,
    bakeSteamSeconds: document.getElementById(`baking-profile-${prefix}-steam`)?.value,
    bakeDryMinutes: document.getElementById(`baking-profile-${prefix}-dry`)?.value,
  });
  const largeOn = !!document.getElementById('baking-profile-oven-large')?.checked;
  const smallOn = !!document.getElementById('baking-profile-oven-small')?.checked;
  const large = readOven('large');
  const small = readOven('small');
  return {
    ovenLargeEnabled: largeOn,
    ovenSmallEnabled: smallOn,
    largeBakeTempC: large.bakeTempC,
    largeBakeTimeMinutes: large.bakeTimeMinutes,
    largeBakeSteamSeconds: large.bakeSteamSeconds,
    largeBakeDryMinutes: large.bakeDryMinutes,
    smallBakeTempC: small.bakeTempC,
    smallBakeTimeMinutes: small.bakeTimeMinutes,
    smallBakeSteamSeconds: small.bakeSteamSeconds,
    smallBakeDryMinutes: small.bakeDryMinutes,
  };
}

function buildBakingProfileSelectOptions(profiles, selectedId) {
  const parts = ['<option value="">— הגדרות ידניות —</option>'];
  for (const p of profiles) {
    const sel = Number(selectedId) === p.id ? ' selected' : '';
    const hint = formatBakingProfileOvensSummary(p);
    parts.push(`<option value="${p.id}"${sel}>${escapeHtml(p.name)}${hint ? ` (${escapeHtml(hint)})` : ''}</option>`);
  }
  return parts.join('');
}

function bindBakingParamsFormToggle(idPrefix) {
  const customInput = document.getElementById(`${idPrefix}-oven-custom`);
  document.querySelectorAll(`input[name="${idPrefix}-oven-type"]`).forEach((radio) => {
    radio.addEventListener('change', () => {
      const isCustom = document.querySelector(`input[name="${idPrefix}-oven-type"]:checked`)?.value === 'custom';
      customInput?.classList.toggle('hidden', !isCustom);
      if (isCustom) customInput?.focus();
    });
  });
}

function readBakingParamsFromForm(idPrefix) {
  const ovenEl = document.querySelector(`input[name="${idPrefix}-oven-type"]:checked`);
  let bakeOvenType = null;
  if (ovenEl?.value === 'large' || ovenEl?.value === 'small') {
    bakeOvenType = ovenEl.value;
  } else if (ovenEl?.value === 'custom') {
    bakeOvenType = document.getElementById(`${idPrefix}-oven-custom`)?.value?.trim() || null;
  }
  return {
    bakeTempC: document.getElementById(`${idPrefix}-bake-temp`)?.value,
    bakeTimeMinutes: document.getElementById(`${idPrefix}-bake-time`)?.value,
    bakeSteamSeconds: document.getElementById(`${idPrefix}-bake-steam`)?.value,
    bakeDryMinutes: document.getElementById(`${idPrefix}-bake-dry`)?.value,
    bakeOvenType,
  };
}

function buildRecipeBakingFormHTML(recipe, profiles = []) {
  const enabled = !!recipe?.hasBaking || !!recipe?.bakingProfileId;
  const profileId = recipe?.bakingProfileId || '';
  const profileOptions = buildBakingProfileSelectOptions(profiles, profileId);
  const useProfile = !!profileId;
  return `
    <div class="form-group recipe-baking-block">
      <label class="checkbox-label recipe-baking-toggle">
        <input type="checkbox" id="recipe-has-baking" ${enabled ? 'checked' : ''}>
        <span>🔥 כולל אפייה</span>
      </label>
      <div id="recipe-baking-fields" class="recipe-baking-fields${enabled ? '' : ' hidden'}">
        <div class="form-group" style="margin-top:12px">
          <label>פרופיל אפייה</label>
          <select id="recipe-baking-profile">${profileOptions}</select>
          <p class="form-hint">בחר פרופיל קיים או השאר «הגדרות ידניות» למתכון ספציפי</p>
        </div>
        <div id="recipe-baking-manual-fields" class="${useProfile ? 'hidden' : ''}">
          ${buildBakingParamsFieldsHTML(recipe, { idPrefix: 'recipe' })}
        </div>
        <div id="recipe-baking-profile-preview" class="baking-profile-preview${useProfile ? '' : ' hidden'}"></div>
      </div>
    </div>`;
}

function bindRecipeBakingFormToggle(profiles = []) {
  const cb = document.getElementById('recipe-has-baking');
  const fields = document.getElementById('recipe-baking-fields');
  const profileSelect = document.getElementById('recipe-baking-profile');
  const manualFields = document.getElementById('recipe-baking-manual-fields');
  const preview = document.getElementById('recipe-baking-profile-preview');

  const refreshProfilePreview = () => {
    const profileId = Number(profileSelect?.value);
    const profile = profiles.find((p) => p.id === profileId);
    const useProfile = !!profile;
    manualFields?.classList.toggle('hidden', useProfile);
    preview?.classList.toggle('hidden', !useProfile);
    if (!preview) return;
    if (!profile) {
      preview.innerHTML = '';
      return;
    }
    const ovens = getEnabledBakingOvens(profile);
    const rows = [];
    for (const oven of ovens) {
      rows.push({ label: oven.label, value: formatOvenBakeParamsLine(oven) || 'ללא פרטים' });
    }
    preview.innerHTML = `
      <p class="form-hint" style="margin-bottom:8px">פרטים מפרופיל «${escapeHtml(profile.name)}»</p>
      <div class="recipe-baking-view-grid">
        ${rows.map((r) => `
        <div class="recipe-baking-view-item">
          <span class="recipe-baking-view-label">${escapeHtml(r.label)}</span>
          <strong class="recipe-baking-view-value">${escapeHtml(r.value)}</strong>
        </div>`).join('') || '<p class="form-hint">פרופיל ללא פרטים</p>'}
      </div>`;
  };

  cb?.addEventListener('change', () => {
    fields?.classList.toggle('hidden', !cb.checked);
  });
  profileSelect?.addEventListener('change', refreshProfilePreview);
  bindBakingParamsFormToggle('recipe');
  refreshProfilePreview();
}

function readBakingFromForm() {
  const hasBaking = document.getElementById('recipe-has-baking')?.checked;
  if (!hasBaking) {
    return normalizeRecipeBakingFields({ hasBaking: false });
  }
  const profileId = document.getElementById('recipe-baking-profile')?.value;
  if (profileId) {
    return normalizeRecipeBakingFields({ hasBaking: true, bakingProfileId: profileId });
  }
  return normalizeRecipeBakingFields({
    hasBaking: true,
    ...readBakingParamsFromForm('recipe'),
  });
}

function buildRecipeBakingViewHTML(recipe, profileMap) {
  const baking = resolveRecipeBaking(recipe, profileMap);
  if (!baking.hasBaking) return '';
  const rows = [];
  if (baking.profileName) rows.push({ label: 'פרופיל', value: baking.profileName });
  if (baking.ovens?.length) {
    for (const oven of baking.ovens) {
      rows.push({ label: oven.label, value: formatOvenBakeParamsLine(oven) || 'ללא פרטים' });
    }
  } else {
    if (baking.bakeOvenType) rows.push({ label: 'תנור', value: getRecipeOvenLabel(baking.bakeOvenType) });
    if (baking.bakeTempC) rows.push({ label: 'טמפ׳ אפייה', value: `${baking.bakeTempC}°C` });
    if (baking.bakeTimeMinutes != null && baking.bakeTimeMinutes !== '') {
      rows.push({ label: 'זמן אפייה', value: `${baking.bakeTimeMinutes} דק׳` });
    }
    if (baking.bakeSteamSeconds != null && baking.bakeSteamSeconds !== '') {
      rows.push({ label: 'קיטור', value: `${baking.bakeSteamSeconds} שניות` });
    }
    if (baking.bakeDryMinutes != null && baking.bakeDryMinutes !== '') {
      rows.push({ label: 'יבוש', value: `${baking.bakeDryMinutes} דק׳` });
    }
  }
  if (!rows.length) {
    return `
      <section class="recipe-sheet-section recipe-baking-section">
        <h2 class="recipe-sheet-section-title">🔥 אפייה</h2>
        <p class="recipe-sheet-empty">מסומן כולל אפייה — הוסף פרטים בעריכה</p>
      </section>`;
  }
  return `
    <section class="recipe-sheet-section recipe-baking-section">
      <h2 class="recipe-sheet-section-title">🔥 אפייה</h2>
      <div class="recipe-baking-view-grid">
        ${rows.map((r) => `
        <div class="recipe-baking-view-item">
          <span class="recipe-baking-view-label">${escapeHtml(r.label)}</span>
          <strong class="recipe-baking-view-value">${escapeHtml(r.value)}</strong>
        </div>`).join('')}
      </div>
    </section>`;
}

function buildProductCategorySelectOptions(productCatalog, selectedId) {
  const parts = ['<option value="">בחר קטגוריה...</option>'];
  for (const group of productCatalog.groups) {
    for (const cat of group.categories) {
      if (!cat.products?.length) continue;
      const sel = Number(selectedId) === cat.id ? ' selected' : '';
      parts.push(`<option value="${cat.id}"${sel}>${escapeHtml(group.name)} › ${escapeHtml(cat.name)}</option>`);
    }
  }
  for (const cat of productCatalog.ungrouped || []) {
    if (!cat.products?.length) continue;
    const sel = Number(selectedId) === cat.id ? ' selected' : '';
    parts.push(`<option value="${cat.id}"${sel}>${escapeHtml(cat.name)}</option>`);
  }
  return parts.join('');
}

function buildProductsSelectForCategory(productCatalog, categoryId, linkedProductIds) {
  const cat = productCatalog.allCategories.find((c) => Number(c.id) === Number(categoryId));
  if (!cat?.products?.length) return '<option value="">אין מוצרים</option>';
  const linked = new Set(linkedProductIds || []);
  const available = cat.products.filter((p) => p.active !== false && !linked.has(p.id));
  if (!available.length) return '<option value="">כל המוצרים כבר משויכים</option>';
  return available.map((p) => `<option value="${p.id}">${escapeHtml(p.name)}</option>`).join('');
}

function collectAvailableRecipesForBaking(layout, profileId) {
  const items = [];
  for (const group of layout.groups) {
    for (const cat of group.categories) {
      for (const recipe of cat.recipes) {
        if (Number(recipe.bakingProfileId) === Number(profileId)) continue;
        items.push({ recipe, path: `${group.name} › ${cat.name}` });
      }
    }
  }
  return items.sort((a, b) => compareRecipesByCatalog(a.recipe, b.recipe));
}

function findProductCategoryPath(productCatalog, categoryId) {
  for (const group of productCatalog.groups) {
    for (const cat of group.categories) {
      if (Number(cat.id) === Number(categoryId)) return `${group.name} › ${cat.name}`;
    }
  }
  const cat = productCatalog.allCategories.find((c) => Number(c.id) === Number(categoryId));
  return cat?.name || '';
}

function findRecipePathById(layout, recipeId) {
  for (const group of layout.groups) {
    for (const cat of group.categories) {
      if (cat.recipes.some((r) => r.id === recipeId)) return `${group.name} › ${cat.name}`;
    }
  }
  return '';
}

function buildProductGroupSelectOptions(productCatalog, selectedId, linkedGroupIds) {
  const linked = new Set(linkedGroupIds || []);
  const parts = ['<option value="">בחר קבוצה...</option>'];
  for (const group of productCatalog.groups) {
    if (linked.has(group.id)) continue;
    const sel = Number(selectedId) === group.id ? ' selected' : '';
    parts.push(`<option value="${group.id}"${sel}>${escapeHtml(group.name)}</option>`);
  }
  return parts.join('');
}

function buildProductCategoryScopeSelectOptions(productCatalog, selectedId, linkedCategoryIds) {
  const linked = new Set(linkedCategoryIds || []);
  const parts = ['<option value="">בחר קטגוריה...</option>'];
  for (const group of productCatalog.groups) {
    for (const cat of group.categories) {
      if (linked.has(cat.id)) continue;
      const sel = Number(selectedId) === cat.id ? ' selected' : '';
      parts.push(`<option value="${cat.id}"${sel}>${escapeHtml(group.name)} › ${escapeHtml(cat.name)}</option>`);
    }
  }
  for (const cat of productCatalog.ungrouped || []) {
    if (linked.has(cat.id)) continue;
    const sel = Number(selectedId) === cat.id ? ' selected' : '';
    parts.push(`<option value="${cat.id}"${sel}>${escapeHtml(cat.name)}</option>`);
  }
  return parts.join('');
}

function findProductGroupName(productCatalog, groupId) {
  const group = productCatalog.groups.find((g) => Number(g.id) === Number(groupId));
  return group?.name || '';
}

function buildBakingScopeAddRowHTML(scopeType, productCatalog, {
  linkedGroupIds, linkedCategoryIds, linkedProductIds, defaultProductCat,
}) {
  if (scopeType === 'group') {
    return `
      <select id="baking-link-scope-pick" style="flex:1">${buildProductGroupSelectOptions(productCatalog, '', linkedGroupIds)}</select>
      <button type="button" class="btn btn-primary btn-sm" id="baking-link-scope-btn">+</button>`;
  }
  if (scopeType === 'category') {
    return `
      <select id="baking-link-scope-pick" style="flex:1">${buildProductCategoryScopeSelectOptions(productCatalog, '', linkedCategoryIds)}</select>
      <button type="button" class="btn btn-primary btn-sm" id="baking-link-scope-btn">+</button>`;
  }
  return `
    <select id="baking-link-product-cat" style="flex:1">${buildProductCategorySelectOptions(productCatalog, defaultProductCat)}</select>
    <select id="baking-link-product-pick" style="flex:1">${buildProductsSelectForCategory(productCatalog, defaultProductCat, linkedProductIds)}</select>
    <button type="button" class="btn btn-primary btn-sm" id="baking-link-scope-btn">+</button>`;
}

async function openBakingProfileLinksModal(container, profileId, { layout, productCatalog }, { focusAdd = false } = {}) {
  const profile = await getBakingProfile(profileId);
  if (!profile) return showToast('פרופיל לא נמצא');

  const [linkedProducts, linkedRecipes, scopes] = await Promise.all([
    getProductsForBakingProfile(profileId),
    getRecipesForBakingProfile(profileId),
    getBakingProfileScopes(profileId),
  ]);
  const { groups: linkedGroups, categories: linkedCategories } = scopes;

  const availableRecipes = collectAvailableRecipesForBaking(layout, profileId);
  const linkedProductIds = linkedProducts.map((p) => p.id);
  const linkedGroupIds = linkedGroups.map((s) => s.scopeId);
  const linkedCategoryIds = linkedCategories.map((s) => s.scopeId);
  const defaultProductCat = productCatalog.allCategories.find((c) => c.products?.length)?.id || '';
  const defaultScopeType = 'group';
  const recipeOptions = availableRecipes.length
    ? availableRecipes.map(({ recipe, path }) => `<option value="${recipe.id}">${escapeHtml(recipe.name)} (${escapeHtml(path)})</option>`).join('')
    : '<option value="">אין מתכונים לשיוך</option>';

  const paramsLine = formatBakingProfileOvensSummary(profile);

  openModal({
    title: `שיוך · ${escapeHtml(profile.name)}`,
    bodyHTML: `
      ${paramsLine ? `<p class="form-hint baking-links-params">${escapeHtml(paramsLine)}</p>` : ''}
      <div class="baking-links-section">
        <div class="baking-links-section-head">
          <h3 class="baking-links-title">קבוצות (${linkedGroups.length})</h3>
        </div>
        ${linkedGroups.length ? `
          <ul class="baking-links-list">
            ${linkedGroups.map((s) => `
              <li class="baking-links-item">
                <div class="baking-links-item-info">
                  <strong>${escapeHtml(s.group?.name || findProductGroupName(productCatalog, s.scopeId))}</strong>
                  <span class="form-hint">קטגוריה כללית · כל המוצרים בקבוצה</span>
                </div>
                <button type="button" class="btn btn-danger btn-sm unlink-baking-scope" data-scope-type="${BAKING_SCOPE_GROUP}" data-scope-id="${s.scopeId}">הסר</button>
              </li>`).join('')}
          </ul>` : '<p class="form-hint baking-links-empty">אין קבוצות משויכות</p>'}
      </div>
      <div class="baking-links-section">
        <div class="baking-links-section-head">
          <h3 class="baking-links-title">קטגוריות (${linkedCategories.length})</h3>
        </div>
        ${linkedCategories.length ? `
          <ul class="baking-links-list">
            ${linkedCategories.map((s) => `
              <li class="baking-links-item">
                <div class="baking-links-item-info">
                  <strong>${escapeHtml(findProductCategoryName(productCatalog, s.scopeId) || s.category?.name || '')}</strong>
                  <span class="form-hint">קטגוריה · כל המוצרים בקטגוריה</span>
                </div>
                <button type="button" class="btn btn-danger btn-sm unlink-baking-scope" data-scope-type="${BAKING_SCOPE_CATEGORY}" data-scope-id="${s.scopeId}">הסר</button>
              </li>`).join('')}
          </ul>` : '<p class="form-hint baking-links-empty">אין קטגוריות משויכות</p>'}
      </div>
      <div class="baking-links-section">
        <div class="baking-links-section-head">
          <h3 class="baking-links-title">מוצרים (${linkedProducts.length})</h3>
        </div>
        ${linkedProducts.length ? `
          <ul class="baking-links-list">
            ${linkedProducts.map((p) => `
              <li class="baking-links-item">
                <div class="baking-links-item-info">
                  <strong>${escapeHtml(p.name)}</strong>
                  <span class="form-hint">${escapeHtml(findProductCategoryPath(productCatalog, p.categoryId))}</span>
                </div>
                <button type="button" class="btn btn-danger btn-sm unlink-baking-product" data-product-id="${p.id}">הסר</button>
              </li>`).join('')}
          </ul>` : '<p class="form-hint baking-links-empty">אין מוצרים משויכים ישירות</p>'}
        <p class="form-hint">שיוך ישיר למוצר גובר על שיוך לפי קטגוריה או קבוצה</p>
      </div>
      <div class="baking-links-add baking-scope-add${focusAdd ? ' baking-links-add--focus' : ''}" id="baking-add-scope-block">
        <label class="baking-links-add-label">הוסף שיוך</label>
        <div class="baking-scope-type-row" role="radiogroup" aria-label="סוג שיוך">
          <label class="baking-scope-type-option"><input type="radio" name="baking-scope-type" value="group"${defaultScopeType === 'group' ? ' checked' : ''}> קטגוריה כללית</label>
          <label class="baking-scope-type-option"><input type="radio" name="baking-scope-type" value="category"${defaultScopeType === 'category' ? ' checked' : ''}> קטגוריה</label>
          <label class="baking-scope-type-option"><input type="radio" name="baking-scope-type" value="product"${defaultScopeType === 'product' ? ' checked' : ''}> מוצר</label>
        </div>
        <div class="filter-row" id="baking-scope-add-row">
          ${buildBakingScopeAddRowHTML(defaultScopeType, productCatalog, {
    linkedGroupIds, linkedCategoryIds, linkedProductIds, defaultProductCat,
  })}
        </div>
      </div>
      <div class="baking-links-section">
        <div class="baking-links-section-head">
          <h3 class="baking-links-title">מתכונים (${linkedRecipes.length})</h3>
        </div>
        ${linkedRecipes.length ? `
          <ul class="baking-links-list">
            ${linkedRecipes.map((r) => `
              <li class="baking-links-item">
                <div class="baking-links-item-info">
                  <strong>${escapeHtml(r.name)}</strong>
                  <span class="form-hint">${escapeHtml(findRecipePathById(layout, r.id))}</span>
                </div>
                <button type="button" class="btn btn-danger btn-sm unlink-baking-recipe" data-recipe-id="${r.id}">הסר</button>
              </li>`).join('')}
          </ul>` : '<p class="form-hint baking-links-empty">אין מתכונים משויכים</p>'}
        <div class="baking-links-add" id="baking-add-recipe-block">
          <label class="baking-links-add-label">הוסף מתכון</label>
          <div class="filter-row">
            <select id="baking-link-recipe-pick" style="flex:1">${recipeOptions}</select>
            <button type="button" class="btn btn-primary btn-sm" id="baking-link-recipe-btn">+</button>
          </div>
          <p class="form-hint">שיוך מסמן את המתכון כ«כולל אפייה» עם פרופיל זה</p>
        </div>
      </div>`,
    footerHTML: '<button class="btn btn-secondary modal-cancel">סגור</button>',
  });

  document.querySelector('.modal-cancel')?.addEventListener('click', () => {
    closeModal();
    reloadBakingTab(container);
  });

  const getSelectedScopeType = () => document.querySelector('input[name="baking-scope-type"]:checked')?.value || 'group';

  const refreshScopeAddRow = () => {
    const row = document.getElementById('baking-scope-add-row');
    if (!row) return;
    row.innerHTML = buildBakingScopeAddRowHTML(getSelectedScopeType(), productCatalog, {
      linkedGroupIds, linkedCategoryIds, linkedProductIds, defaultProductCat,
    });
    bindScopeAddControls();
  };

  const reopenLinksFresh = async (opts = {}) => {
    closeModal();
    await reloadBakingTab(container);
    const ctx = await loadFreshBakingContext();
    openBakingProfileLinksModal(container, profileId, ctx, opts);
  };

  const bindScopeAddControls = () => {
    document.getElementById('baking-link-product-cat')?.addEventListener('change', () => {
      const catId = document.getElementById('baking-link-product-cat')?.value;
      const pick = document.getElementById('baking-link-product-pick');
      if (pick) pick.innerHTML = buildProductsSelectForCategory(productCatalog, catId, linkedProductIds);
    });

    document.getElementById('baking-link-scope-btn')?.addEventListener('click', async () => {
      const scopeType = getSelectedScopeType();
      try {
        if (scopeType === 'product') {
          const productId = Number(document.getElementById('baking-link-product-pick')?.value);
          if (!productId) return showToast('בחר מוצר');
          await linkProductToBakingProfile(profileId, productId);
          showToast('מוצר שויך ✓');
        } else if (scopeType === 'category') {
          const categoryId = Number(document.getElementById('baking-link-scope-pick')?.value);
          if (!categoryId) return showToast('בחר קטגוריה');
          await linkBakingProfileScope(profileId, BAKING_SCOPE_CATEGORY, categoryId);
          showToast('קטגוריה שויכה ✓');
        } else {
          const groupId = Number(document.getElementById('baking-link-scope-pick')?.value);
          if (!groupId) return showToast('בחר קבוצה');
          await linkBakingProfileScope(profileId, BAKING_SCOPE_GROUP, groupId);
          showToast('קבוצה שויכה ✓');
        }
        await reopenLinksFresh({ focusAdd: true });
      } catch (err) {
        showToast(err.message || 'שגיאה');
      }
    });
  };

  document.querySelectorAll('input[name="baking-scope-type"]').forEach((radio) => {
    radio.addEventListener('change', refreshScopeAddRow);
  });
  bindScopeAddControls();

  document.getElementById('baking-link-recipe-btn')?.addEventListener('click', async () => {
    const recipeId = Number(document.getElementById('baking-link-recipe-pick')?.value);
    if (!recipeId) return showToast('בחר מתכון');
    try {
      await linkRecipeToBakingProfile(profileId, recipeId);
      showToast('מתכון שויך ✓');
      await reopenLinksFresh();
    } catch (err) {
      showToast(err.message || 'שגיאה');
    }
  });

  document.querySelectorAll('.unlink-baking-product').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        await unlinkProductFromBakingProfile(profileId, Number(btn.dataset.productId));
        showToast('הוסר ✓');
        await reopenLinksFresh();
      } catch (err) {
        showToast(err.message || 'שגיאה');
      }
    });
  });

  document.querySelectorAll('.unlink-baking-scope').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        await unlinkBakingProfileScope(profileId, btn.dataset.scopeType, Number(btn.dataset.scopeId));
        showToast('הוסר ✓');
        await reopenLinksFresh();
      } catch (err) {
        showToast(err.message || 'שגיאה');
      }
    });
  });

  document.querySelectorAll('.unlink-baking-recipe').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        await unlinkRecipeFromBakingProfile(Number(btn.dataset.recipeId));
        showToast('הוסר ✓');
        await reopenLinksFresh();
      } catch (err) {
        showToast(err.message || 'שגיאה');
      }
    });
  });

  if (focusAdd) {
    document.getElementById('baking-add-scope-block')?.scrollIntoView({ block: 'nearest' });
  }
}

function openBakingProfileForm(container, { profile, layout, productCatalog }) {
  const isEdit = !!profile;
  openModal({
    title: isEdit ? 'עריכת פרופיל אפייה' : 'פרופיל אפייה חדש',
    bodyHTML: `
      <div class="form-group">
        <label>שם פרופיל</label>
        <input type="text" id="baking-profile-name" maxlength="60" placeholder="למשל: בצק חמאה" value="${profile ? escapeHtml(profile.name) : ''}">
      </div>
      ${buildBakingProfileFormFieldsHTML(profile)}
      <div class="form-group">
        <label>הערות (אופציונלי)</label>
        <textarea id="baking-profile-notes" rows="2">${profile ? escapeHtml(profile.notes || '') : ''}</textarea>
      </div>`,
    footerHTML: `
      <button class="btn btn-secondary modal-cancel">ביטול</button>
      <button class="btn btn-primary" id="save-baking-profile">שמור</button>`,
  });
  document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);
  bindBakingProfileOvenToggles();
  document.getElementById('save-baking-profile')?.addEventListener('click', async () => {
    const name = document.getElementById('baking-profile-name')?.value.trim();
    const notes = document.getElementById('baking-profile-notes')?.value || '';
    const data = { name, notes, ...readBakingProfileOvensFromForm() };
    try {
      if (isEdit) await updateBakingProfile(profile.id, data);
      else await addBakingProfile(data);
      closeModal();
      showToast('נשמר ✓');
      renderRecipes(container);
    } catch (err) {
      showToast(err.message || 'שגיאה');
    }
  });
}

function recipeVersionsTabsHTML(recipe, { editable = false } = {}) {
  if (recipe?.parentRecipeId) return '';
  const versions = recipe?.versions || [];
  if (!versions.length && !editable) return '';
  const activeId = Number(recipe?.activeVersionId) || Number(versions.find((v) => v.isDefault)?.id) || Number(versions[0]?.id);
  return `
    <div class="recipe-versions-bar">
      <div class="inventory-tabs recipe-version-tabs" role="tablist" aria-label="גרסאות מתכון">
        ${versions.map((v) => `
          <button type="button" class="login-gate-tab recipe-version-tab ${Number(v.id) === activeId ? 'active' : ''}"
            data-version-id="${v.id}" title="${v.isDefault ? 'ברירת מחדל למנות' : 'בחר גרסה'}">
            ${escapeHtml(v.name || 'גרסה')}${v.isDefault ? ' ★' : ''}
          </button>`).join('')}
        ${editable ? '<button type="button" class="login-gate-tab recipe-version-add" title="גרסה חדשה">+ גרסה</button>' : ''}
      </div>
      ${editable && activeId ? `
      <div class="recipe-version-actions filter-row" style="gap:8px;flex-wrap:wrap;margin-top:8px">
        <button type="button" class="btn btn-secondary btn-sm" id="recipe-version-rename">שנה שם</button>
        <button type="button" class="btn btn-secondary btn-sm" id="recipe-version-set-default" ${versions.find((v) => Number(v.id) === activeId)?.isDefault ? 'disabled' : ''}>
          ברירת מחדל למנות ★
        </button>
        ${versions.length > 1 ? '<button type="button" class="btn btn-secondary btn-sm" id="recipe-version-compare">השווה גרסאות</button>' : ''}
        ${versions.length > 1 ? '<button type="button" class="btn btn-danger btn-sm" id="recipe-version-delete">מחק גרסה</button>' : ''}
      </div>` : ''}
      ${!editable && versions.length > 1 ? `
      <div class="recipe-version-actions filter-row" style="gap:8px;flex-wrap:wrap;margin-top:8px">
        <button type="button" class="btn btn-secondary btn-sm" id="recipe-version-compare">השווה גרסאות</button>
      </div>
      <p class="form-hint" style="margin:6px 0 0">★ = ברירת מחדל למנות בייצור</p>` : ''}
      ${!editable && versions.length === 1 ? '<p class="form-hint" style="margin:6px 0 0">★ = ברירת מחדל למנות בייצור</p>' : ''}
    </div>`;
}

async function wireRecipeVersionControls(container, recipe, {
  productCatalog, layout, returnToView = false, mode = 'form',
} = {}) {
  if (recipe?.parentRecipeId) return;
  const reopen = async (versionId) => {
    const updated = await getRecipe(recipe.id, { versionId: versionId || null });
    closeModal();
    if (mode === 'view') openRecipeView(container, updated, { productCatalog, layout });
    else openRecipeForm(container, { recipe: updated, productCatalog, layout, returnToView });
  };

  document.querySelectorAll('.recipe-version-tab').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const vid = Number(btn.dataset.versionId);
      if (vid === Number(recipe.activeVersionId)) return;
      await reopen(vid);
    });
  });

  document.querySelector('.recipe-version-add')?.addEventListener('click', async () => {
    if (!canEditRecipes(getCurrentUserRole())) return showToast(PERMISSION_DENIED_MESSAGE);
    const name = prompt('שם לגרסה החדשה:', `גרסה ${(recipe.versions?.length || 0) + 1}`);
    if (name === null) return;
    try {
      const vid = await addRecipeVersion(recipe.id, {
        name: name.trim(),
        copyFromVersionId: recipe.activeVersionId,
      });
      showToast('גרסה נוצרה ✓');
      await reopen(vid);
    } catch (err) {
      showToast(err.message || 'שגיאה');
    }
  });

  document.getElementById('recipe-version-rename')?.addEventListener('click', async () => {
    if (!canEditRecipes(getCurrentUserRole())) return showToast(PERMISSION_DENIED_MESSAGE);
    const current = recipe.versions?.find((v) => Number(v.id) === Number(recipe.activeVersionId));
    const name = prompt('שם הגרסה:', current?.name || '');
    if (name === null) return;
    try {
      await renameRecipeVersion(recipe.activeVersionId, name.trim());
      showToast('שם עודכן ✓');
      await reopen(recipe.activeVersionId);
    } catch (err) {
      showToast(err.message || 'שגיאה');
    }
  });

  document.getElementById('recipe-version-set-default')?.addEventListener('click', async () => {
    if (!canEditRecipes(getCurrentUserRole())) return showToast(PERMISSION_DENIED_MESSAGE);
    try {
      await setDefaultRecipeVersion(recipe.id, recipe.activeVersionId);
      showToast('נקבע כברירת מחדל למנות ✓');
      await reopen(recipe.activeVersionId);
    } catch (err) {
      showToast(err.message || 'שגיאה');
    }
  });

  document.getElementById('recipe-version-delete')?.addEventListener('click', async () => {
    if (!canEditRecipes(getCurrentUserRole())) return showToast(PERMISSION_DENIED_MESSAGE);
    if (!confirm('למחוק את הגרסה הזו? החומרים שלה יימחקו.')) return;
    try {
      await deleteRecipeVersion(recipe.id, recipe.activeVersionId);
      showToast('גרסה נמחקה');
      await reopen(null);
    } catch (err) {
      showToast(err.message || 'שגיאה');
    }
  });

  document.getElementById('recipe-version-compare')?.addEventListener('click', async () => {
    const versions = recipe.versions || [];
    if (versions.length < 2) return showToast('צריך לפחות שתי גרסאות');
    const others = versions.filter((v) => Number(v.id) !== Number(recipe.activeVersionId));
    const options = others.map((v, i) => `${i + 1}. ${v.name}`).join('\n');
    const pick = prompt(`השווה את «${versions.find((v) => Number(v.id) === Number(recipe.activeVersionId))?.name || 'נוכחית'}» מול:\n${options}\n\nהזן מספר:`, '1');
    if (pick === null) return;
    const idx = Number(pick) - 1;
    if (!Number.isFinite(idx) || idx < 0 || idx >= others.length) return showToast('בחירה לא תקינה');
    try {
      const cmp = await compareRecipeVersions(recipe.id, recipe.activeVersionId, others[idx].id);
      const statusLabel = { same: 'זהה', changed: 'שונה', added: 'נוסף', removed: 'הוסר' };
      const body = `
        <p class="form-hint" style="margin-top:0">${escapeHtml(cmp.left.name)} ↔ ${escapeHtml(cmp.right.name)}</p>
        <div class="report-table-wrap">
          <table class="report-table">
            <thead><tr>
              <th>רכיב</th>
              <th>${escapeHtml(cmp.left.name)}</th>
              <th>${escapeHtml(cmp.right.name)}</th>
              <th>סטטוס</th>
            </tr></thead>
            <tbody>
              ${cmp.rows.map((r) => `
                <tr class="${r.status === 'changed' || r.status === 'added' || r.status === 'removed' ? 'lots-hit' : ''}">
                  <td class="report-cell-text">${escapeHtml(r.name)}</td>
                  <td class="report-cell-num">${r.qtyA != null ? `${formatRecipeQuantity(r.qtyA)} ${escapeHtml(r.unitA)}` : '—'}</td>
                  <td class="report-cell-num">${r.qtyB != null ? `${formatRecipeQuantity(r.qtyB)} ${escapeHtml(r.unitB)}` : '—'}</td>
                  <td class="report-cell-text">${statusLabel[r.status] || r.status}</td>
                </tr>`).join('')}
            </tbody>
          </table>
        </div>`;
      openModal({
        title: 'השוואת גרסאות',
        bodyHTML: body,
        footerHTML: '<button type="button" class="btn btn-secondary modal-cancel">סגור</button>',
      });
      document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);
    } catch (err) {
      showToast(err.message || 'שגיאה בהשוואה');
    }
  });
}

export function recipeMachineSettingsHTML(settings = []) {
  if (!settings.length) return '';
  return `
      <section class="recipe-sheet-section recipe-machines-block">
        <h2 class="recipe-sheet-section-title">⚙️ הגדרות מכונה</h2>
        ${settings.map((m) => `
          <div class="recipe-machine">
            <div class="recipe-machine-head"><strong>${escapeHtml(m.machineName)}</strong> <span class="form-hint">לפי ${escapeHtml(m.scopeLabel)}</span></div>
            ${m.fields.length
    ? `<div class="recipe-params-chips">${m.fields.map((f) => `<span class="recipe-param-chip">${escapeHtml(f.name)} <strong>${escapeHtml(f.valueText)}</strong></span>`).join('')}</div>`
    : '<p class="form-hint">אין ערכים בפרופיל</p>'}
          </div>`).join('')}
      </section>`;
}

function buildRecipeViewHTML(recipe, { categoryPath, linkedNames, productCategoryName, profileMap, matCtx, subRecipes = [], machineSettings = [], sharedPrep = null }) {
  const ingredients = recipe.ingredients || [];
  const isSubRecipe = !!recipe.parentRecipeId;
  const additions = isSubRecipe ? [] : subRecipes.filter(Boolean);
  const additionIngredients = additions.flatMap((sub) => sub.ingredients || []);
  const allIngredients = [...ingredients, ...additionIngredients];
  const yieldIngredients = isSubRecipe ? ingredients : allIngredients;
  const { units, summary } = getRecipeProductYieldInfo(recipe, yieldIngredients);
  const yieldBlockHtml = renderRecipeProductYieldBlockHTML(recipe, yieldIngredients, { showCalculator: true });

  const bakerPcts = computeBakerPercents(ingredients);
  const renderRows = (rows, startIndex = 0) => {
    let cost = 0;
    const html = rows.map((ing, i) => {
      const { lineCost, mat, status } = matCtx
        ? resolveIngredientDisplay(ing, matCtx)
        : { lineCost: 0, mat: null, status: 'unlinked' };
      cost += lineCost;
      return `
              <tr>
                <td class="col-num">${startIndex + i + 1}</td>
                <td class="col-name">
                  <span class="recipe-ing-identity recipe-ing-identity--sheet">
                    ${ingredientStatusDotHTML(status, {
        asButton: true,
        materialId: mat?.id || null,
        ingredientId: ing.id,
      })}
                    <span class="recipe-ing-name-text">${escapeHtml(ing.name)}</span>
                  </span>
                </td>
                <td class="col-qty"><span class="recipe-qty-value">${formatRecipeQuantity(ing.quantity)}</span>${bakerPcts && bakerPercentFor(bakerPcts, ing.name) != null && rows === ingredients ? `<span class="recipe-baker-pct" title="אחוז אופה — ביחס לקמח">${formatBakerPercent(bakerPercentFor(bakerPcts, ing.name))}</span>` : ''}</td>
                <td class="col-unit">${escapeHtml(ing.unit)}</td>
                <td class="col-cost">${mat && status !== 'no-price' ? formatMoney(lineCost) : '—'}</td>
              </tr>`;
    }).join('');
    return { html, cost };
  };

  const mainRows = renderRows(ingredients);
  const mainWeight = getRecipeWeightSummary(ingredients, { recipe }).mainText || '—';
  const additionsWeight = getRecipeWeightSummary(additionIngredients, { recipe }).mainText || '—';
  const combinedWeight = getRecipeWeightSummary(allIngredients, { recipe }).mainText || '—';
  const mainKg = getRecipeWeightSummary(ingredients).totalRecipeKg;
  const additionsKg = getRecipeWeightSummary(additionIngredients).totalRecipeKg;
  const combinedKg = getRecipeWeightSummary(allIngredients).totalRecipeKg;
  let nextRowIndex = ingredients.length;
  let additionsCost = 0;
  const additionRows = additions.map((sub) => {
    const rows = renderRows(sub.ingredients || [], nextRowIndex);
    nextRowIndex += (sub.ingredients || []).length;
    additionsCost += rows.cost;
    const subWeight = getRecipeWeightSummary(sub.ingredients || [], { recipe: sub }).mainText || '—';
    return `
              <tr class="recipe-after-prep-divider-row">
                <td colspan="5">
                  <span class="recipe-after-prep-label">תוספת לאחר הכנה</span>
                  <strong>${escapeHtml(sub.name)}</strong>
                </td>
              </tr>
              ${rows.html}
              <tr class="recipe-after-prep-subtotal-row">
                <td colspan="2" class="recipe-cost-total-label">סה״כ תוספת · ${escapeHtml(sub.name)}</td>
                <td colspan="2" class="recipe-after-prep-weight"><strong>${escapeHtml(subWeight)}</strong></td>
                <td class="col-cost"><strong>${formatMoney(rows.cost)}</strong>${costPerKgHTML(rows.cost, getRecipeWeightSummary(sub.ingredients || []).totalRecipeKg)}</td>
              </tr>`;
  }).join('');
  const totalCost = mainRows.cost + additionsCost;
  const weightSummaryHtml = additions.length
    ? ''
    : renderRecipeWeightSummaryHTML(ingredients, recipe);
  const additionNotesHtml = additions
    .filter((sub) => String(sub.notes || '').trim())
    .map((sub) => `
      <div class="recipe-after-prep-note">
        <strong>${escapeHtml(sub.name)}:</strong>
        <span>${escapeHtml(sub.notes.trim())}</span>
      </div>`)
    .join('');

  return `
    <article class="recipe-sheet${isSubRecipe ? ' recipe-sub-recipe-sheet' : ''}">
      ${isSubRecipe ? '<div class="recipe-sub-recipe-banner">תוספת לאחר הכנה</div>' : ''}
      <header class="recipe-sheet-header">
        ${categoryPath ? `<p class="recipe-sheet-breadcrumb">${escapeHtml(categoryPath)}</p>` : ''}
        <h1 class="recipe-sheet-title">${escapeHtml(recipe.name)}</h1>
        <div class="recipe-sheet-meta">
          <span class="recipe-meta-pill">🍽 ${isSubRecipe ? 'תוספת לאחר הכנה' : (additions.length ? 'מנה אחת · כולל תוספות' : 'מנה אחת')}${summary.totalRecipeKg > 0 ? ` · ${formatKgWeight(summary.totalRecipeKg)}` : ''}</span>
          ${recipe.portionWeightGrams ? `<span class="recipe-meta-pill">⚖️ יחידת חלוקה: ${formatSubdivisionWeight(recipe.portionWeightGrams)}</span>` : ''}
          ${units ? `<span class="recipe-meta-pill recipe-meta-yield">📦 ${formatRecipeQuantity(units.totalUnits)} יחידות</span>` : ''}
          ${matCtx && totalCost > 0 ? `<span class="recipe-meta-pill recipe-meta-cost">💰 ${formatMoney(totalCost)}${recipeCostPerKg(totalCost, isSubRecipe ? mainKg : combinedKg) != null ? ` · ${formatMoney(recipeCostPerKg(totalCost, isSubRecipe ? mainKg : combinedKg))} לק״ג` : ''}</span>` : ''}
          ${productCategoryName ? `<span class="recipe-meta-pill">🏷️ ${escapeHtml(productCategoryName)}</span>` : ''}
          ${linkedNames?.length ? `<span class="recipe-meta-pill recipe-meta-products">🔗 ${linkedNames.map((n) => escapeHtml(n)).join(' · ')}</span>` : ''}
        </div>
      </header>
      ${recipeVersionsTabsHTML(recipe, { editable: false })}
      ${yieldBlockHtml}
      <section class="recipe-sheet-section" aria-label="חומרי גלם">
        <h2 class="recipe-sheet-section-title">חומרי גלם</h2>
        ${allIngredients.length ? `
        <div class="recipe-sheet-table-wrap">
          <table class="recipe-sheet-table">
            <thead>
              <tr>
                <th scope="col" class="col-num">#</th>
                <th scope="col" class="col-name">חומר גלם</th>
                <th scope="col" class="col-qty">כמות</th>
                <th scope="col" class="col-unit">יחידה</th>
                <th scope="col" class="col-cost">מחיר חומר גלם</th>
              </tr>
            </thead>
            <tbody>
              ${mainRows.html}
              <tr class="recipe-cost-total-row">
                <td colspan="2" class="recipe-cost-total-label">${isSubRecipe ? 'סה״כ תוספת לאחר הכנה' : 'סה״כ מתכון רגיל'}</td>
                <td colspan="2" class="recipe-after-prep-weight"><strong>${escapeHtml(mainWeight)}</strong></td>
                <td class="col-cost"><strong>${formatMoney(mainRows.cost)}</strong>${costPerKgHTML(mainRows.cost, mainKg)}</td>
              </tr>
              ${additionRows}
              ${additions.length > 1 ? `
              <tr class="recipe-after-prep-all-total-row">
                <td colspan="2" class="recipe-cost-total-label">סה״כ כל התוספות</td>
                <td colspan="2" class="recipe-after-prep-weight"><strong>${escapeHtml(additionsWeight)}</strong></td>
                <td class="col-cost"><strong>${formatMoney(additionsCost)}</strong>${costPerKgHTML(additionsCost, additionsKg)}</td>
              </tr>` : ''}
              ${additions.length ? `
              <tr class="recipe-after-prep-grand-total-row">
                <td colspan="2" class="recipe-cost-total-label">סה״כ מתכון כולל · רגיל + תוספת</td>
                <td colspan="2" class="recipe-after-prep-weight"><strong>${escapeHtml(combinedWeight)}</strong></td>
                <td class="col-cost"><strong>${formatMoney(totalCost)}</strong>${costPerKgHTML(totalCost, combinedKg)}</td>
              </tr>` : ''}
            </tbody>
          </table>
        </div>
        ${weightSummaryHtml}` : '<p class="recipe-sheet-empty">אין חומרי גלם במתכון או בתוספות — לחץ «עריכה» להוספה</p>'}
      </section>
      ${buildRecipeBakingViewHTML(recipe, profileMap)}
      ${recipeMachineSettingsHTML(machineSettings)}
      <section class="recipe-sheet-section recipe-sheet-notes-block">
        <h2 class="recipe-sheet-section-title">דרך הכנה</h2>
        ${formatProcessParams(recipe.processParams).length ? `
          <div class="recipe-params-chips">${formatProcessParams(recipe.processParams).map((c) => `<span class="recipe-param-chip">${escapeHtml(c.label)} <strong>${escapeHtml(c.value)}</strong></span>`).join('')}</div>` : ''}
        ${recipe.prepSteps?.length ? `
          <ol class="recipe-steps-view">${recipe.prepSteps.map((t) => `<li>${escapeHtml(t)}</li>`).join('')}</ol>` : ''}
        ${recipe.notes?.trim()
          ? `<p class="recipe-sheet-notes">${escapeHtml(recipe.notes.trim())}</p>`
          : (sharedPrep ? '' : !recipe.prepSteps?.length && !recipe.processParams ? `<p class="recipe-sheet-notes-empty">עוד אין דרך הכנה — לוחצים «📝 דרך הכנה» ומוסיפים שלבים, זמנים וטמפ׳.</p>` : '')}
        ${sharedPrep ? `<p class="form-hint">ההוראות משותפות, ונכתבות במתכון «${escapeHtml(sharedPrep.name)}»</p>
          ${sharedPrep.prepSteps.length ? `<ol class="recipe-steps-view">${sharedPrep.prepSteps.map((t) => `<li>${escapeHtml(t)}</li>`).join('')}</ol>` : ''}
          ${sharedPrep.notes.trim() ? `<p class="recipe-sheet-notes">${escapeHtml(sharedPrep.notes.trim())}</p>` : ''}` : ''}
        ${additionNotesHtml ? `
          <div class="recipe-after-prep-notes">
            <h3>הערות לתוספות לאחר הכנה</h3>
            ${additionNotesHtml}
          </div>` : ''}
      </section>
    </article>`;
}

async function openRecipeView(container, recipe, { productCatalog, layout }) {
  if (recipe?.id && !recipe.parentRecipeId && !recipe.versions) {
    recipe = await getRecipe(recipe.id, { versionId: recipe.activeVersionId || null }) || recipe;
  }
  [recipe] = await withFlowPrep([recipe]);
  const [products, profiles, mats, suppliers, subRecipeRows, machineSettings] = await Promise.all([
    getProducts(true), getBakingProfiles(), getRawMaterials(), getSuppliers(),
    recipe.parentRecipeId ? Promise.resolve([]) : getRecipeSubRecipes(recipe.id),
    getMachineSettingsForRecipe(recipe.id).catch(() => []),
  ]);
  const subRecipes = await Promise.all(subRecipeRows.map((row) => getRecipe(row.id)));
  const sharedPrep = recipe.bookPageId ? await (await import('../recipe-book-share.js?v=768')).sharedPrepFor(recipe) : null;
  const productMap = new Map(products.map((p) => [p.id, p]));
  const profileMap = new Map(profiles.map((p) => [p.id, p]));
  const matCtx = buildRecipeMaterialContext(mats, suppliers);
  const linkedNames = sortProductIdsByCatalogOrder(recipe.linkedProductIds || [], productCatalog)
    .map((id) => productMap.get(id)?.name).filter(Boolean);
  const categoryPath = findRecipeCategoryPath(layout, recipe.categoryId);
  const productLinkLabel = formatRecipeProductLinkLabel(recipe, productCatalog);

  openModal({
    title: '',
    modalClass: 'modal-recipe-view',
    bodyHTML: buildRecipeViewHTML(recipe, {
      categoryPath, linkedNames, productCategoryName: productLinkLabel, profileMap, matCtx, subRecipes, machineSettings, sharedPrep,
    }),
    footerHTML: `
      <button type="button" class="btn btn-secondary modal-cancel">סגור</button>
      <button type="button" class="btn btn-secondary" id="recipe-view-kitchen">👨‍🍳 מטבח</button>
      <button type="button" class="btn btn-secondary" id="recipe-view-notes">📝 דרך הכנה</button>
      ${!recipe.parentRecipeId && recipe.processParams?.doughTempC ? '<button type="button" class="btn btn-secondary" id="recipe-view-water">🌡️ מים</button>' : ''}
      <button type="button" class="btn btn-secondary" id="recipe-view-ratio">⚖️ יחס</button>
      ${!recipe.parentRecipeId ? '<button type="button" class="btn btn-secondary" id="recipe-view-print-a4">🖨 A4</button>' : ''}
      ${!recipe.parentRecipeId ? '<button type="button" class="btn btn-secondary" id="recipe-add-sub">+ תוספת</button>' : ''}
      <button type="button" class="btn btn-primary" id="recipe-view-edit">✏️ עריכה</button>`,
  });

  document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);
  await wireRecipeVersionControls(container, recipe, { productCatalog, layout, mode: 'view' });
  document.getElementById('recipe-view-notes')?.addEventListener('click', () => {
    openRecipeNotesEditor(container, recipe, { productCatalog, layout });
  });
  document.getElementById('recipe-view-edit')?.addEventListener('click', () => {
    closeModal();
    openRecipeForm(container, { recipe, productCatalog, layout, returnToView: true });
  });
  document.getElementById('recipe-add-sub')?.addEventListener('click', () => {
    openRecipeWithAddition(container, recipe.id, { productCatalog, layout, versionId: recipe.activeVersionId || null, returnToView: true });
  });
  document.getElementById('recipe-view-kitchen')?.addEventListener('click', async () => {
    const { openRecipeKitchenMode } = await import('./recipe-kitchen.js?v=768');
    closeModal();
    openRecipeKitchenMode(recipe);
  });
  document.getElementById('recipe-view-water')?.addEventListener('click', () => {
    openWaterTempCalculator(recipe, recipe.ingredients || []);
  });
  document.getElementById('recipe-view-print-a4')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      const rows = [recipe, ...subRecipeRows];
      const productsList = await getProducts(true);
      const { pages, book } = await buildRecipeBookPages(rows, {
        single: true,
        groups: layout?.groups || [],
        allSubs: layout?.allSubCategories || [],
        productMap: new Map(productsList.map((p) => [p.id, p])),
        productCatalog,
      });
      if (!pages.length) { showToast('אין מה להדפיס'); return; }
      book.printRecipeBookDocument(book.buildRecipeBookA4Document(pages, { title: recipe.name }));
    } catch (err) {
      showToast(err.message || 'ההדפסה נכשלה');
    } finally {
      btn.disabled = false;
    }
  });
  document.getElementById('recipe-view-ratio')?.addEventListener('click', () => {
    sessionStorage.setItem(RATIO_RECIPE_KEY, String(recipe.id));
    closeModal();
    switchRecipeTab('ratio');
  });

  bindRecipeProductionCalculator(
    recipe,
    [...(recipe.ingredients || []), ...subRecipes.flatMap((sub) => sub.ingredients || [])],
    matCtx,
  );

  document.querySelectorAll('.modal-recipe-view .open-ing-in-suppliers').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const matId = Number(btn.dataset.matId);
      const mat = matId ? mats.find((m) => m.id === matId) : null;
      openIngredientMaterialInSuppliers(mat);
    });
  });
}

function prepStepRowHTML(text = '', i = 0) {
  return `
    <div class="recipe-step-row">
      <span class="recipe-step-num">${i + 1}</span>
      <textarea class="recipe-step-input" rows="2" maxlength="300" placeholder="מה עושים בשלב הזה…">${escapeHtml(text)}</textarea>
      <div class="recipe-step-actions">
        <button type="button" class="btn btn-secondary btn-sm recipe-step-up" title="למעלה">↑</button>
        <button type="button" class="btn btn-secondary btn-sm recipe-step-del" title="מחק שלב">✕</button>
      </div>
    </div>`;
}

function openRecipeNotesEditor(container, recipe, { productCatalog, layout }) {
  const params = recipe.processParams || {};
  const fromFlow = recipe.prepFromFlow || null;
  const steps = Array.isArray(recipe.prepSteps) && recipe.prepSteps.length ? recipe.prepSteps : [''];
  openModal({
    title: `דרך הכנה — ${recipe.name}`,
    modalClass: 'modal-recipe-prep',
    bodyHTML: `
      <h4 class="recipe-prep-h">⏱️ פרמטרים <span class="field-optional">(ממלאים רק מה שרלוונטי)</span></h4>
      <div class="recipe-params-grid">
        ${RECIPE_PROCESS_FIELDS.map((f) => `
          <label class="recipe-param-field">
            <span>${escapeHtml(f.label)} <small>(${escapeHtml(f.unit)})</small></span>
            <input type="number" inputmode="decimal" min="0" max="${f.max}" step="0.5" data-param="${f.key}" value="${params[f.key] ?? ''}"${fromFlow?.paramKeys.includes(f.key) ? ' disabled title="מגיע מהתזרים"' : ''}>
          </label>`).join('')}
      </div>
      <h4 class="recipe-prep-h">🔢 שלבי הכנה</h4>
      ${fromFlow ? `<div id="recipe-prep-flow">
        <p class="recipe-prep-from-flow">השלבים מגיעים מתזרים החומר «${escapeHtml(fromFlow.name)}» ומתעדכנים לבד. לשינוי עורכים את השלבים בתזרים.
          ${fromFlow.always ? '' : '<button type="button" class="btn btn-secondary btn-sm" id="recipe-prep-own">לכתוב כאן במקום</button>'}</p>
        <ol class="recipe-steps-view">${steps.map((t) => `<li>${escapeHtml(t)}</li>`).join('')}</ol>
      </div>` : ''}
      <div id="recipe-prep-edit"${fromFlow ? ' class="hidden"' : ''}>
        <div id="recipe-steps-list">${steps.map((t, i) => prepStepRowHTML(t, i)).join('')}</div>
        <button type="button" class="btn btn-secondary btn-sm" id="recipe-step-add">+ שלב</button>
      </div>
      <h4 class="recipe-prep-h">📝 הערות וטיפים</h4>
      ${recipeNotesFieldHTML(recipe.notes)}`,
    footerHTML: `
      <button type="button" class="btn btn-secondary modal-cancel">ביטול</button>
      <button type="button" class="btn btn-primary" id="recipe-notes-save">שמור</button>`,
  });
  // השלבים מגיעים מתזרים חומר: מציגים לקריאה. כשהתזרים לא מסומן כמקור קבוע — אפשר לעבור לכתיבה כאן
  let writeSteps = !fromFlow;
  document.getElementById('recipe-prep-own')?.addEventListener('click', () => {
    writeSteps = true;
    document.getElementById('recipe-prep-flow')?.remove();
    document.getElementById('recipe-prep-edit')?.classList.remove('hidden');
  });
  const list = document.getElementById('recipe-steps-list');
  const renumber = () => list.querySelectorAll('.recipe-step-num').forEach((el, i) => { el.textContent = String(i + 1); });
  list.addEventListener('click', (e) => {
    const row = e.target.closest('.recipe-step-row');
    if (!row) return;
    if (e.target.closest('.recipe-step-del')) {
      if (list.children.length > 1) row.remove();
      else row.querySelector('textarea').value = '';
    } else if (e.target.closest('.recipe-step-up') && row.previousElementSibling) {
      list.insertBefore(row, row.previousElementSibling);
    }
    renumber();
  });
  document.getElementById('recipe-step-add')?.addEventListener('click', () => {
    list.insertAdjacentHTML('beforeend', prepStepRowHTML('', list.children.length));
    list.lastElementChild?.querySelector('textarea')?.focus();
  });
  document.querySelector('.modal-cancel')?.addEventListener('click', () => {
    closeModal();
    openRecipeView(container, recipe, { productCatalog, layout });
  });
  document.getElementById('recipe-notes-save')?.addEventListener('click', async () => {
    const notes = document.getElementById('recipe-notes')?.value?.trim() || '';
    const prepSteps = [...list.querySelectorAll('.recipe-step-input')].map((t) => t.value);
    const processParams = {};
    document.querySelectorAll('.recipe-params-grid [data-param]').forEach((inp) => {
      // ערך שמגיע מהתזרים לא נשמר במתכון — נשאר מה שהיה בו
      processParams[inp.dataset.param] = inp.disabled ? (fromFlow?.own.processParams?.[inp.dataset.param] ?? '') : inp.value;
    });
    try {
      await updateRecipe(recipe.id, { notes, processParams, ...(writeSteps ? { prepSteps } : {}) });
      const updated = await getRecipe(recipe.id, { versionId: recipe.activeVersionId || null });
      let flowsUpdated = 0;
      try {
        const { syncProcessFlowsForRecipe } = await import('../process-materials.js?v=768');
        flowsUpdated = await syncProcessFlowsForRecipe(recipe.id);
      } catch (err) {
        console.warn('עדכון תזרימי חומר מדרך ההכנה נכשל', err);
      }
      closeModal();
      showToast(flowsUpdated ? `דרך ההכנה נשמרה ✓ · עודכנו ${flowsUpdated === 1 ? 'תזרים אחד' : `${flowsUpdated} תזרימים`}` : 'דרך ההכנה נשמרה ✓');
      openRecipeView(container, updated || { ...recipe, notes }, { productCatalog, layout });
    } catch (err) {
      showToast(err.message || 'שגיאה בשמירה');
    }
  });
}

/** מחשבון טמפ׳ מים — ערכי המטבח (קמח/חדר/חיכוך/ברז) נשמרים במכשיר */
const WATER_CALC_KEY = 'yitzurWaterCalc';
function openWaterTempCalculator(recipe, ingredients) {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(WATER_CALC_KEY) || '{}'); } catch { saved = {}; }
  const waterKg = recipeWaterKg(ingredients);
  const field = (id, label, value, hint = '') => `
    <label class="recipe-param-field"><span>${label}${hint ? ` <small>${hint}</small>` : ''}</span>
      <input type="number" inputmode="decimal" step="0.5" id="${id}" value="${value ?? ''}"></label>`;
  openModal({
    title: `🌡️ טמפ׳ מים — ${recipe.name}`,
    bodyHTML: `
      <p class="form-hint" style="margin-top:0">מודדים קמח וחדר במדחום, והמחשבון אומר באיזו טמפ׳ לשים את המים כדי שהבצק ייצא בטמפ׳ הנכונה.</p>
      <div class="recipe-params-grid">
        ${field('wc-ddt', 'טמפ׳ בצק רצויה °', recipe.processParams?.doughTempC ?? saved.ddt ?? 26)}
        ${field('wc-flour', 'טמפ׳ קמח °', saved.flour ?? '')}
        ${field('wc-room', 'טמפ׳ חדר °', saved.room ?? '')}
        ${field('wc-friction', 'חיכוך מיקסר °', saved.friction ?? 12, '(לפי ניסיון)')}
        ${field('wc-pre', 'טמפ׳ מחמצת °', '', '(אם יש)')}
        ${field('wc-tap', 'טמפ׳ מים מהברז °', saved.tap ?? 22)}
      </div>
      <div id="wc-result" class="recipe-water-result"></div>`,
    footerHTML: '<button type="button" class="btn btn-primary modal-cancel">סגור</button>',
  });
  document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);
  const val = (id) => document.getElementById(id)?.value;
  const update = () => {
    const out = document.getElementById('wc-result');
    const waterC = computeWaterTemp({
      doughTempC: val('wc-ddt'), flourC: val('wc-flour'), roomC: val('wc-room'),
      frictionC: val('wc-friction'), prefermentC: val('wc-pre') === '' ? null : val('wc-pre'),
    });
    try {
      localStorage.setItem(WATER_CALC_KEY, JSON.stringify({
        ddt: val('wc-ddt'), flour: val('wc-flour'), room: val('wc-room'), friction: val('wc-friction'), tap: val('wc-tap'),
      }));
    } catch { /* ignore */ }
    if (waterC == null || val('wc-flour') === '' || val('wc-room') === '') {
      out.innerHTML = '<p class="form-hint">ממלאים טמפ׳ קמח וחדר…</p>';
      return;
    }
    const split = computeIceSplit({ totalWaterKg: waterKg, waterC, tapC: val('wc-tap') });
    out.innerHTML = `
      <div class="recipe-water-big">מים ב-<strong>${waterC}°</strong></div>
      ${waterC < 0 ? '<p class="form-hint">⚠️ צריך מים קרים מ-0° — מחליפים חלק מהמים בקרח:</p>' : ''}
      ${split ? `<p>במקום ${formatRecipeQuantity(waterKg)} ק״ג מים: <strong>${formatRecipeQuantity(split.iceKg)} ק״ג קרח</strong> + <strong>${formatRecipeQuantity(split.waterKg)} ק״ג מים מהברז</strong></p>` : ''}
      ${!waterKg ? '<p class="form-hint">לא מצאתי «מים» או «קרח» במתכון, אז אין חישוב קרח.</p>' : ''}`;
  };
  document.querySelectorAll('.modal input').forEach((inp) => inp.addEventListener('input', update));
  update();
}

function openRatioCalculatorPicker(layout) {
  const options = buildRecipeSelectOptions(layout);
  if (!options) return showToast('אין מתכונים');
  openModal({
    title: 'מחשבון יחס',
    bodyHTML: `
      <div class="form-group">
        <label>בחר מתכון</label>
        <select id="ratio-recipe-pick">${options}</select>
      </div>
      <div id="ratio-calculator-host"></div>`,
    footerHTML: '<button class="btn btn-primary modal-cancel">סגור</button>',
  });
  document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);
  const host = document.getElementById('ratio-calculator-host');
  const pick = document.getElementById('ratio-recipe-pick');
  const loadRecipe = async () => {
    const recipe = await getRecipe(Number(pick?.value));
    if (!recipe || !host) return;
    bindRatioCalculator(recipe, host, {
      onVersionSaved: async (vid) => {
        const updated = await getRecipe(recipe.id, { versionId: vid });
        bindRatioCalculator(updated, host);
      },
    });
  };
  pick?.addEventListener('change', loadRecipe);
  loadRecipe();
}

function bindMaterialSearch(mats, input, hidden, list) {
  bindMaterialSearchRich(mats, [], input, hidden, list);
}

function bindMaterialSearchRich(mats, suppliers, input, hidden, list, { onPick } = {}) {
  if (!input || !hidden || !list) return;
  const supMap = new Map((suppliers || []).map((s) => [s.id, s.name]));

  const renderList = (filter = '') => {
    const q = filter.trim();
    const filtered = q
      ? mats.filter((m) => materialMatchesSearch(m, q, { supplierName: supMap.get(m.supplierId) || '' }))
      : mats.slice(0, 50);
    list.innerHTML = filtered.map((m) => {
      const sup = supMap.get(m.supplierId) || '';
      const synonyms = getMaterialSynonyms(m);
      const synonymHint = synonyms.length ? ` · גם: ${synonyms.slice(0, 2).join(', ')}` : '';
      const meta = sup
        ? `${escapeHtml(sup)} · ${formatMoney(m.unitPrice)}/${escapeHtml(m.unit || '')}${escapeHtml(synonymHint)}`
        : `${formatMoney(m.unitPrice)}${escapeHtml(synonymHint)}`;
      return `
      <li>
        <button type="button" class="mat-search-option mat-search-option-rich" data-id="${m.id}">
          <span class="mat-search-option-name">${escapeHtml(m.name)}</span>
          <span class="mat-search-option-meta">${meta}</span>
        </button>
      </li>`;
    }).join('');
    list.classList.toggle('hidden', filtered.length === 0);
  };

  input.addEventListener('input', () => {
    hidden.value = '';
    renderList(input.value);
  });
  input.addEventListener('focus', () => renderList(input.value));
  list.addEventListener('mousedown', (e) => {
    const btn = e.target.closest('.mat-search-option');
    if (!btn) return;
    e.preventDefault();
    const mat = mats.find((m) => m.id === Number(btn.dataset.id));
    if (!mat) return;
    hidden.value = String(mat.id);
    input.value = mat.name;
    list.classList.add('hidden');
    if (onPick) onPick(mat);
  });
  list.addEventListener('click', (e) => {
    const btn = e.target.closest('.mat-search-option');
    if (!btn || onPick) return;
    hidden.value = btn.dataset.id;
    input.value = mats.find((m) => m.id === Number(btn.dataset.id))?.name || '';
    list.classList.add('hidden');
  });
  input.addEventListener('blur', () => {
    setTimeout(() => list.classList.add('hidden'), 150);
  });
}

/** שם והערות של תוספת. החומרים שלה נערכים בעמוד המתכון */
function openAdditionDetailsForm(sub, { onBack }) {
  openModal({
    title: 'תוספת למתכון',
    modalClass: 'modal-recipe-edit',
    bodyHTML: `
      <div class="form-group">
        <label for="addition-name">שם התוספת</label>
        <input type="text" id="addition-name" value="${escapeHtml(sub.name)}" maxlength="80">
      </div>
      ${recipeNotesFieldHTML(sub.notes)}`,
    footerHTML: `
      <button type="button" class="btn btn-secondary modal-cancel">חזרה למתכון</button>
      <button type="button" class="btn btn-primary" id="addition-save">שמור</button>`,
  });
  document.querySelector('.modal-cancel')?.addEventListener('click', onBack);
  document.getElementById('addition-save')?.addEventListener('click', async () => {
    try {
      await updateRecipe(sub.id, {
        name: document.getElementById('addition-name').value.trim(),
        notes: document.getElementById('recipe-notes').value,
      });
      showToast('נשמר ✓');
      onBack();
    } catch (err) {
      showToast(err.message || 'שגיאה');
    }
  });
}

async function openRecipeForm(container, { recipe, categoryId, productCatalog, layout, returnToView, draft }) {
  // תוספת נערכת תמיד בתוך עמוד המתכון שלה
  if (recipe?.parentRecipeId) recipe = await getRecipe(recipe.parentRecipeId);
  if (recipe?.id && (!recipe.versions || recipe.activeVersionId == null)) {
    recipe = await getRecipe(recipe.id, { versionId: recipe.activeVersionId || null }) || recipe;
  }
  const isEdit = !!recipe;
  const [mats, bakingProfiles, suppliers, subRows] = await Promise.all([
    getRawMaterials(), getBakingProfiles(), getSuppliers(), isEdit ? getRecipeSubRecipes(recipe.id) : [],
  ]);
  const additions = (await Promise.all(subRows.map((row) => getRecipe(row.id)))).filter(Boolean);
  const owners = isEdit ? [recipe, ...additions] : [];
  const ingredients = owners.flatMap((o) => o.ingredients || []);
  const matCtx = buildRecipeMaterialContext(mats, suppliers);
  const catalog = productCatalog || await getProductsCatalogLayout();
  const catalogLayout = layout || container._recipeLayout;
  const placementHTML = catalogLayout
    ? buildRecipePlacementFieldsHTML(catalogLayout.groups, recipe?.categoryId || categoryId || '')
    : '';
  const versionsHTML = isEdit ? recipeVersionsTabsHTML(recipe, { editable: canEditRecipes(getCurrentUserRole()) }) : '';
  const manyVersions = (recipe?.versions || []).length > 1;

  const linkHTML = `${placementHTML}
      <div class="form-group recipe-product-link-block">${buildOptionalProductLinkerHTML(catalog, recipe)}</div>`;
  const subdivisionHTML = `
      <div class="form-group">
        <label for="recipe-subdivision-kg">משקל יחידת חלוקה (ק"ג)</label>
        <input type="number" id="recipe-subdivision-kg" min="0.001" step="0.001" placeholder="למשל: 3" value="${recipe?.portionWeightGrams ? formatRecipeQuantity(recipe.portionWeightGrams / 1000) : ''}">
        <p class="form-hint">המתכון כולו הוא מנה אחת. כאן רושמים איך מחלקים אותה, למשל כדורים של 3 ק"ג.</p>
      </div>`;
  const sections = isEdit ? [
    ['link', 'קטגוריה ומוצרים', linkHTML],
    ['machines', 'מכונות', '<div id="recipe-machines-host"></div>'],
    ['baking', 'אפייה', buildRecipeBakingFormHTML(recipe, bakingProfiles)],
    ['notes', 'הערות', recipeNotesFieldHTML(recipe.notes)],
    ['split', 'חלוקה', `${subdivisionHTML}
      <div class="recipe-yield-preview">
        <div id="recipe-yield-stats" class="recipe-yield-stats"></div>
        <div class="recipe-production-calc">
          <label class="recipe-production-calc-label" for="recipe-target-products">כמה יחידות לייצר?</label>
          <input type="number" id="recipe-target-products" class="recipe-target-products-input" min="0.1" step="0.1" placeholder="למשל: 24">
          <div id="recipe-scaled-ingredients-host" class="recipe-scaled-ingredients-host" hidden></div>
        </div>
      </div>`],
    ...(versionsHTML && !manyVersions ? [['versions', 'גרסאות', versionsHTML]] : []),
  ] : [];

  // סגירה ב-✕ או ב«ביטול» אחרי שכמות כבר נשמרה — הרשימה מאחור מתעדכנת
  let changed = !!draft?.changed;
  let leaving = false;
  openModal({
    title: isEdit ? 'עריכת מתכון' : 'מתכון חדש',
    modalClass: isEdit ? 'modal-recipe-edit' : 'modal-recipe-new',
    onCloseCallback: () => { if (changed && !leaving) renderRecipes(container); },
    bodyHTML: isEdit ? `
      <input type="text" id="recipe-name" class="recipe-form-name" value="${escapeHtml(recipe.name)}" aria-label="שם המתכון">
      ${manyVersions ? versionsHTML : ''}
      ${renderRecipeIngredientsTableHTML(recipe, matCtx)}
      ${additions.map((add) => `
      <section class="recipe-addition" data-addition="${add.id}">
        <div class="recipe-addition-head">
          <h3>תוספת למתכון <span class="stock-sub">${escapeHtml(add.name)}</span></h3>
          <button type="button" class="edit-more addition-more" aria-label="פעולות לתוספת" aria-expanded="false">⋯</button>
        </div>
        <div class="stock-menu addition-menu" hidden>${recipeMenuHTML([['details', '✏️ שם והערות'], ['delete', '🗑 מחיקת התוספת', true]])}</div>
        ${renderRecipeIngredientsTableHTML(add, matCtx)}
      </section>`).join('')}
      <div id="recipe-ing-total" class="recipe-form-total" data-addition="${additions.length ? 1 : 0}">${recipeFormTotalHTML(ingredients, matCtx, { withAddition: !!additions.length })}</div>
      <div class="stock-chips recipe-form-sections">
        ${additions.length ? '' : '<button type="button" class="stock-chip" id="recipe-form-add-sub">+ תוספת למתכון</button>'}
        ${sections.map(([id, label]) => `<button type="button" class="stock-chip" data-sec="${id}" aria-expanded="false">${label}</button>`).join('')}
        ${additions.length ? '<button type="button" class="stock-chip" id="recipe-form-add-sub">+ עוד תוספת</button>' : ''}
      </div>
      ${sections.map(([id, , html]) => `<div class="recipe-form-panel" data-panel="${id}" hidden>${html}</div>`).join('')}` : `
      <div class="form-group">
        <label>שם מתכון</label>
        <input type="text" id="recipe-name" value="" placeholder="לדוגמה: בצק שמרים" autofocus>
      </div>
      ${linkHTML}
      ${subdivisionHTML}
      ${buildRecipeBakingFormHTML(recipe, bakingProfiles)}
      ${recipeNotesFieldHTML()}
      <p class="form-hint recipe-new-next-hint">אחרי השמירה ייפתח עמוד העריכה, ושם מוסיפים חומרי גלם.</p>`,
    footerHTML: `
      <button class="btn btn-secondary modal-cancel">${isEdit ? 'סגור' : 'ביטול'}</button>
      <button class="btn btn-primary" id="save-recipe">${isEdit ? 'שמור' : 'צור מתכון והמשך'}</button>`,
  });

  const body = document.getElementById('modal-body');
  document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);

  if (isEdit) {
    await wireRecipeVersionControls(container, recipe, {
      productCatalog: catalog, layout: catalogLayout, returnToView, mode: 'form',
    });
  }
  if (catalogLayout) bindRecipePlacementFields(catalogLayout.groups);
  bindOptionalProductLinker(catalog, recipe);
  bindRecipeBakingFormToggle(bakingProfiles);
  if (draft) applyRecipeFormDraft(draft);

  if (isEdit) {
    const formDraft = (extra = {}) => ({ ...readRecipeFormDraft(), changed, ...extra });
    const reopen = async (extra) => {
      const next = formDraft(extra);
      leaving = true;
      closeModal();
      await openRecipeForm(container, {
        recipe: await getRecipe(recipe.id, { versionId: recipe.activeVersionId || null }),
        productCatalog: catalog, layout: catalogLayout, returnToView, draft: next,
      });
    };

    const showSection = (id) => {
      body.querySelectorAll('.recipe-form-sections [data-sec]').forEach((b) => {
        b.classList.toggle('active', b.dataset.sec === id);
        b.setAttribute('aria-expanded', String(b.dataset.sec === id));
      });
      body.querySelectorAll('.recipe-form-panel').forEach((el) => { el.hidden = el.dataset.panel !== id; });
    };
    body.querySelectorAll('.recipe-form-sections [data-sec]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const open = !btn.classList.contains('active');
        showSection(open ? btn.dataset.sec : '');
        if (open) body.querySelector(`[data-panel="${btn.dataset.sec}"]`).scrollIntoView({ block: 'nearest' });
      });
    });
    if (draft?.section) showSection(draft.section);

    renderMachineSection(document.getElementById('recipe-machines-host'), { targetType: 'recipe', id: recipe.id })
      .catch((err) => showToast(err.message || 'שגיאה'));

    refreshRecipeYieldPreview(ingredients, recipe);
    bindRecipeProductionCalculator(recipe, ingredients, matCtx, {
      getRecipe: () => getRecipeFormContext(recipe),
      getIngredients: () => readIngredientsFromForm(ingredients),
    });
    document.getElementById('recipe-subdivision-kg')?.addEventListener('input', () => refreshRecipeTotalDisplay(ingredients, recipe, matCtx));

    // כמות ויחידה נשמרות מיד, אחת אחרי השנייה. «שמור» מחכה להן
    const saveIngredient = (ingId, patch) => {
      changed = true;
      container._recipeIngSave = (container._recipeIngSave || Promise.resolve())
        .then(() => updateRecipeIngredient(ingId, patch))
        .catch((err) => showToast(err.message || 'שגיאה'));
    };
    body.querySelectorAll('.ing-row').forEach((row) => {
      const ingId = Number(row.dataset.ingId);
      const ing = ingredients.find((i) => i.id === ingId);
      const refresh = () => refreshRecipeTotalDisplay(ingredients, recipe, matCtx);
      row.querySelector('.ing-qty').addEventListener('input', refresh);
      row.querySelector('.ing-qty').addEventListener('change', (e) => {
        // שדה ריק או אפס — חוזרים לכמות הקודמת ולא שומרים
        if (!(Number(e.target.value) > 0)) e.target.value = formatRecipeQuantity(ing.quantity);
        else { ing.quantity = Number(e.target.value); saveIngredient(ingId, { quantity: e.target.value }); }
        refresh();
      });
      row.querySelector('.ing-unit').addEventListener('change', (e) => {
        saveIngredient(ingId, { unitKind: e.target.value });
        refresh();
      });
      const pick = async () => {
        await container._recipeIngSave;
        const next = formDraft({ changed: true });
        leaving = true;
        openIngredientSupplierPicker(container, recipe, ing, matCtx, mats, suppliers, catalog, catalogLayout, returnToView, next);
      };
      row.querySelector('.pick-ing-supplier').addEventListener('click', pick);
      row.querySelector('.ing-more').addEventListener('click', () => {
        const open = row.nextElementSibling?.classList.contains('ing-menu-row');
        body.querySelectorAll('.ing-menu-row').forEach((el) => el.remove());
        if (open) return;
        const { mat } = resolveIngredientDisplay(ing, matCtx);
        row.insertAdjacentHTML('afterend', `<tr class="ing-menu-row"><td colspan="5"><div class="stock-menu">${recipeMenuHTML([
          ['pick', '🔄 החלפת חומר או ספק'],
          ...(mat ? [['suppliers', '🚚 פתיחה בספקים']] : []),
          ['delete', '🗑 הסרה מהמתכון', true],
        ])}</div></td></tr>`);
        row.nextElementSibling.addEventListener('click', async (e) => {
          const act = e.target.closest('[data-do]')?.dataset.do;
          if (act === 'pick') pick();
          if (act === 'suppliers') openIngredientMaterialInSuppliers(mat);
          if (act === 'delete') {
            e.target.disabled = true;
            await container._recipeIngSave;
            await deleteRecipeIngredient(ingId);
            changed = true;
            await reopen();
            showToast(`«${ing.name}» הוסר`);
          }
        });
      });
    });

    body.querySelectorAll('.recipe-add-ing').forEach((box) => {
      const owner = owners.find((o) => String(o.id) === box.dataset.owner);
      const opener = body.querySelector(`.recipe-add-ing-open[data-owner="${owner.id}"]`);
      const search = box.querySelector('.add-ing-search');
      const qty = box.querySelector('.add-ing-qty');
      bindMaterialSearchRich(mats, suppliers, search, box.querySelector('.add-ing-mat'), box.querySelector('.add-ing-list'), { onPick: () => qty.focus() });
      const openBox = () => {
        box.hidden = false;
        opener.hidden = true;
        search.focus();
      };
      opener.addEventListener('click', openBox);
      const save = box.querySelector('.add-ing-save');
      save.addEventListener('click', async () => {
        if (save.disabled) return;
        const typed = search.value.trim();
        const mat = mats.find((m) => m.id === Number(box.querySelector('.add-ing-mat').value))
          || mats.find((m) => m.name.trim().toLowerCase() === typed.toLowerCase());
        if (!typed || !(Number(qty.value) > 0)) { showToast('צריך שם וכמות'); return; }
        save.disabled = true;
        try {
          await container._recipeIngSave;
          await addRecipeIngredient(owner.id, {
            rawMaterialId: null,
            name: mat?.name || typed,
            quantity: qty.value,
            unitKind: box.querySelector('.add-ing-unit').value || 'kg',
            priceSource: 'max',
            recipeVersionId: owner.activeVersionId || null,
          });
          changed = true;
          await reopen({ addTo: owner.id });
          showToast('נוסף ✓');
        } catch (err) {
          save.disabled = false;
          showToast(err.message || 'שגיאה');
        }
      });
      qty.addEventListener('keydown', (e) => { if (e.key === 'Enter') save.click(); });
      const lastAddition = additions[additions.length - 1];
      if (draft?.addTo === owner.id || (draft?.focusAddition && owner === lastAddition)) openBox();
    });

    body.querySelectorAll('.recipe-addition').forEach((section) => {
      const add = additions.find((x) => String(x.id) === section.dataset.addition);
      const menu = section.querySelector('.addition-menu');
      section.querySelector('.addition-more').addEventListener('click', () => { menu.hidden = !menu.hidden; });
      menu.addEventListener('click', async (e) => {
        const act = e.target.closest('[data-do]')?.dataset.do;
        if (act === 'details') {
          await container._recipeIngSave;
          const next = formDraft({ changed: true });
          leaving = true;
          openAdditionDetailsForm(add, {
            onBack: async () => {
              closeModal();
              openRecipeForm(container, {
                recipe: await getRecipe(recipe.id, { versionId: recipe.activeVersionId || null }),
                productCatalog: catalog, layout: catalogLayout, returnToView, draft: next,
              });
            },
          });
        }
        if (act === 'delete') {
          if (!confirm(`למחוק את התוספת «${add.name}» עם החומרים שלה?`)) return;
          await container._recipeIngSave;
          await deleteRecipe(add.id);
          changed = true;
          await reopen();
          showToast('התוספת נמחקה');
        }
      });
    });

    const addSub = document.getElementById('recipe-form-add-sub');
    addSub?.addEventListener('click', async () => {
      if (addSub.disabled) return;
      addSub.disabled = true;
      await container._recipeIngSave;
      const next = formDraft({ changed: true });
      leaving = true;
      openRecipeWithAddition(container, recipe.id, {
        productCatalog: catalog, layout: catalogLayout, versionId: recipe.activeVersionId || null, returnToView, draft: next,
      });
    });

    body.scrollTop = draft?.scroll || 0;
    body.querySelector('.recipe-add-ing:not([hidden])')?.scrollIntoView({ block: 'nearest' });
  }

  document.getElementById('save-recipe')?.addEventListener('click', async () => {
    const recipeCategoryId = Number(document.getElementById('recipe-category')?.value) || categoryId;
    const subdivisionKg = document.getElementById('recipe-subdivision-kg')?.value?.trim();
    const data = {
      name: document.getElementById('recipe-name').value.trim(),
      yieldPortions: 1,
      showTotalAsPortions: false,
      portionWeightGrams: subdivisionKg ? gramsFromSubdivisionKg(subdivisionKg) : null,
      notes: document.getElementById('recipe-notes').value,
      ...readRecipeProductLinkFromForm(),
      ...readBakingFromForm(),
    };
    try {
      if (isEdit) {
        await container._recipeIngSave;
        if (recipeCategoryId) data.categoryId = recipeCategoryId;
        await updateRecipe(recipe.id, data);
        try {
          await syncProductCostFromRecipe(recipe.id);
        } catch {
          /* no linked products */
        }
        leaving = true;
        closeModal();
        showToast('נשמר ✓');
        await renderRecipes(container);
        if (returnToView) {
          const updated = await getRecipe(recipe.id, { versionId: recipe.activeVersionId || null });
          openRecipeView(container, updated, { productCatalog: catalog, layout: catalogLayout });
        }
      } else {
        if (!recipeCategoryId) {
          showToast('בחר קטגוריה כללית וקטגוריה למתכון');
          return;
        }
        const newId = await addRecipe({ ...data, categoryId: recipeCategoryId });
        expandRecipeCategory(recipeCategoryId);
        leaving = true;
        closeModal();
        showToast('מתכון נוצר ✓ — אפשר להוסיף חומרי גלם');
        openRecipeForm(container, {
          recipe: await getRecipe(newId),
          productCatalog: catalog,
          layout: catalogLayout,
          draft: { changed: true, addTo: newId },
        });
      }
    } catch (err) {
      showToast(err.message || 'שגיאה');
    }
  });
}
