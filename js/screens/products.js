import { compareRecipesByCatalog, sortByCatalog, sortCategoriesByCatalog } from '../catalog-order.js?v=809';
import {
  getProductsCatalogLayout, getCategories, getCategoryGroups, addCategory, updateCategory, deleteCategory,
  addCategoryGroup, updateCategoryGroup, deleteCategoryGroup, setCategoriesInGroup,
  addProduct, updateProduct, removeProductPriceRow, toggleProductActive, getProduct, resetAllData,
  importCatalogRows, importProductionRows, setProductOrderInCategory, setCategoryOrderInContainer, setCategoryGroupOrder, setCategoryUnitPrice,
  findDuplicateProductGroups, mergeProducts, mergeAllDuplicateProducts,
  getProductsWithEntryStats, mergeSelectedProducts,
  getLinkedFlowsForProduct, getCandidateFlowsForProduct, setProductFlowLinks,
  getPortionPresetsForProduct,
} from '../db.js?v=809';
import {
  getProductDetail,
  buildProductProfileCompleteness,
  PRODUCT_ALLERGENS,
  PRODUCT_STORAGE_CONDITIONS,
  PRODUCT_SHELF_LIFE_UNITS,
  productAllergenLabel,
  productStorageConditionLabel,
  sanitizeProductAllergenIds,
  manualAllergenDiff,
  manualAllergenDiffText,
  sanitizeProductAllergensMode,
  resolveProductShelfLifeFields,
  resolveProductStorageConditionId,
  formatProductShelfLife,
  addProductRecipeComponent,
  updateProductRecipeComponent, deleteProductRecipeComponent,
  addProductPortionComponent,
  updateProductPortionComponent, deleteProductPortionComponent,
  getRecipesCatalogLayout, getBakingProfiles, getProductBakingProfileLink,
  linkProductToBakingProfile, unlinkProductFromBakingProfile, syncProductCostFromComposition,
  syncProductCostIfRecipesMode, syncAllProductsCostFromRecipes, isProductRecipesCostSource,
  formatRecipeBakingParamsLine, resolveRecipeBaking, getRecipeOvenLabel, formatKgWeight,
  recipeTotalWeightGrams, getRawMaterials,
  getPackagingMaterials, syncProductPackagingToMaterial, computePackagingCostPerProduct,
  getPackagingKindLabel, getSuppliers,
  portionMaterialDefaultWeightGrams,
} from '../kitchen-db.js?v=809';
import { formatMoney, showToast, escapeHtml, productUnitLabel, productRecordUsesKg, formatDecimal, formatDate, addDaysISO } from '../utils.js?v=809';
import { priceHistoryRows, pickPriceFields, PRICE_CHANGE_FORWARD, PRICE_CHANGE_FIX } from '../product-price-history.js?v=809';
import { openModal, closeModal, menuHTML, openActionsMenu } from '../modal.js?v=809';
import {
  sanitizePackagingItems, computeProductPackaging, packagingUnitCost,
  setProductsPackagingItems, stampPackagingNames, listProductsByCategoryForPackaging,
} from '../product-packaging.js?v=809';
import { loadProductSheet, productSheetHTML, buildProductSheetPrintHtml } from '../product-sheet.js?v=809';
import { loadProductPrep } from '../prep-guides.js?v=809';
import { bindPullButtons, openProductPrep, profilePrepHTML, renderPrepGuides, resetPrepGuides } from './prep-guides-ui.js?v=809';
import { printHtmlInFrame } from '../print-frame.js?v=809';
import { renderMachineSection } from '../recipes-machines.js?v=809';
import { CATEGORY_COLOR_HEX, defaultColorForIndex } from '../chart.js?v=809';
import { bindProductDragLists, bindCategoryDragList, bindCategoryGroupDragList } from '../product-drag.js?v=809';
import { renderSheetsStatusHTML, bindSheetsStatusEvents } from '../sheets-flow.js?v=809';

const EXPANDED_CATS_KEY = 'yitzurExpandedCategories';
const EXPANDED_GROUPS_KEY = 'yitzurExpandedCategoryGroups';

/** מצב הרשימה. מתאפס בכל כניסה לעמדה, נשמר כשהרשימה מתרעננת אחרי שמירה */
let listState = { search: '', cat: '', order: false, importOpen: false, guides: false };

function parseStoredIds(raw) {
  try {
    const list = JSON.parse(raw || '[]');
    if (!Array.isArray(list)) return new Set();
    return new Set(list.map((id) => String(id)).filter((id) => id && id !== 'NaN'));
  } catch {
    return new Set();
  }
}

function loadExpandedCategories() {
  return parseStoredIds(sessionStorage.getItem(EXPANDED_CATS_KEY));
}

let expandedCategories = loadExpandedCategories();

function loadExpandedGroups() {
  return parseStoredIds(sessionStorage.getItem(EXPANDED_GROUPS_KEY));
}

let expandedGroups = loadExpandedGroups();

function saveExpandedGroups() {
  sessionStorage.setItem(EXPANDED_GROUPS_KEY, JSON.stringify([...expandedGroups]));
}

function toggleGroupCard(card) {
  const id = String(card.dataset.groupId || '');
  if (card.classList.toggle('is-expanded')) {
    if (id) expandedGroups.add(id);
  } else {
    expandedGroups.delete(id);
  }
  saveExpandedGroups();
  const toggle = card.querySelector('.category-group-toggle');
  toggle?.setAttribute('aria-expanded', card.classList.contains('is-expanded') ? 'true' : 'false');
}

function saveExpandedCategories() {
  sessionStorage.setItem(EXPANDED_CATS_KEY, JSON.stringify([...expandedCategories]));
}

function toggleCategoryCard(card) {
  const id = String(card.dataset.categoryId || '');
  if (card.classList.toggle('is-expanded')) {
    if (id) expandedCategories.add(id);
  } else {
    expandedCategories.delete(id);
  }
  saveExpandedCategories();
  const toggle = card.querySelector('.category-toggle');
  toggle?.setAttribute('aria-expanded', card.classList.contains('is-expanded') ? 'true' : 'false');
}

async function toastAfterMerge(result) {
  const { runProductionAudit } = await import('../integrity.js?v=809');
  const audit = await runProductionAudit();
  const qty = result.qtyBefore ?? audit.totals.total;
  if (audit.ok) {
    showToast(`איחוד ✓ · ${qty} יח' נשמרו · בדיקת תקינות עברה`);
  } else {
    showToast(`איחוד ✓ · ${audit.issues.length} בעיות — בדוק בדוחות → בדיקת תקינות`);
  }
}

function categoryChipStyle(color) {
  const c = color || '#2563eb';
  return `background:color-mix(in srgb, ${c} 14%, var(--chip-base, white));color:color-mix(in srgb, ${c} var(--chip-ink, 100%), white);border:1px solid color-mix(in srgb, ${c} 28%, transparent)`;
}

function categoryColorValue(cat) {
  return cat.color || defaultColorForIndex(cat.id);
}

function renderColorPickerFields(initialColor, prefix = 'cat') {
  const presets = CATEGORY_COLOR_HEX.map((hex) =>
    `<button type="button" class="color-swatch" data-color="${hex}" style="background:${hex}" title="${hex}" aria-label="צבע ${hex}"></button>`
  ).join('');

  return `
    <div class="form-group">
      <label for="${prefix}-color">צבע בגרף</label>
      <div class="color-picker-row">
        <input type="color" id="${prefix}-color" value="${initialColor}">
        <span class="color-picker-preview" id="${prefix}-color-preview" style="background:${initialColor}"></span>
      </div>
      <div class="color-presets" id="${prefix}-color-presets">${presets}</div>
    </div>`;
}

function bindColorPickerInModal(prefix = 'cat') {
  const colorInput = document.getElementById(`${prefix}-color`);
  const preview = document.getElementById(`${prefix}-color-preview`);
  if (!colorInput) return colorInput;

  colorInput.addEventListener('input', () => {
    if (preview) preview.style.background = colorInput.value;
  });

  document.querySelectorAll(`#${prefix}-color-presets .color-swatch`).forEach((btn) => {
    btn.addEventListener('click', () => {
      colorInput.value = btn.dataset.color;
      if (preview) preview.style.background = btn.dataset.color;
    });
  });

  return colorInput;
}

/**
 * מחיר, עלות ורווח למוצר, לפי יחידת הרישום שלו — אותו חישוב כמו בדוחות (calc.js).
 * במחיר לק״ג עם רישום ביחידות, המחיר ליחידה הוא מחיר × משקל יחידה.
 */
export function productNumbers(p) {
  const price = sanitizeListMoney(p.unitPrice);
  const raw = sanitizeListMoney(p.rawMaterialsCost);
  const cost = sanitizeListMoney(raw + sanitizeListMoney(p.packagingCost) + sanitizeListMoney(p.additionalCosts));
  const unitRevenue = p.priceUnit === 'kg_units' ? price * (Number(p.unitWeightKg) || 0) : price;
  const noPrice = !(price > 0);
  const noCost = !(raw > 0);
  return {
    price,
    cost,
    noPrice,
    noCost,
    missing: noPrice || noCost,
    perKg: String(p.priceUnit || '').startsWith('kg'),
    profit: noPrice || noCost || !(unitRevenue > 0) ? null : Math.round((unitRevenue - cost) * 100) / 100,
  };
}

function sanitizeListMoney(raw) {
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.round(n * 100) / 100;
}

function categoryUniformPricing(products) {
  if (!products.length) return null;
  const priced = products.filter((p) => Number(p.unitPrice) > 0);
  if (!priced.length) return null;
  const prices = priced.map((p) => Number(p.unitPrice));
  const units = priced.map((p) => p.priceUnit || 'unit');
  if ([...new Set(prices)].length === 1 && [...new Set(units)].length === 1) {
    return { price: prices[0], priceUnit: units[0] };
  }
  return null;
}

/* ═════ מצב «סדר»: גרירה של מוצרים, קטגוריות וקבוצות ═════ */
function renderOrderProduct(p, index) {
  return `
    <div class="list-item product-list-item${p.active ? '' : ' inactive-label'}" data-product-id="${p.id}">
      <div class="product-order-col">
        <span class="product-order-num" aria-label="מיקום ${index + 1}">${index + 1}</span>
        <span class="product-drag-handle" role="button" tabindex="0" aria-label="גרור לשינוי סדר">⠿</span>
      </div>
      <div class="list-item-info"><div class="list-item-name">${escapeHtml(p.name)}</div></div>
    </div>`;
}

function renderOrderCategory(cat, catIndex) {
  const isExpanded = expandedCategories.has(String(cat.id));
  return `
    <div class="card category-card${isExpanded ? ' is-expanded' : ''}" data-category-id="${cat.id}">
      <div class="section-header category-card-header">
        <div class="category-header-start">
          ${cat.synthetic ? '' : `
          <div class="category-order-col">
            <span class="product-order-num category-order-num" aria-label="מיקום ${catIndex + 1}">${catIndex + 1}</span>
            <span class="product-drag-handle category-drag-handle" role="button" tabindex="0" aria-label="גרור לשינוי סדר קטגוריה">⠿</span>
          </div>`}
          <button type="button" class="category-toggle" aria-expanded="${isExpanded}">
            <span class="category-chevron" aria-hidden="true"></span>
            <span class="category-chip cat-chip" style="${categoryChipStyle(cat.color)}">${escapeHtml(cat.name)}</span>
            <span class="category-summary">${cat.products.length} מוצרים</span>
          </button>
        </div>
      </div>
      <div class="category-products-area">
        ${cat.products.length
    ? `<div class="product-list" data-category-id="${cat.id}">${cat.products.map(renderOrderProduct).join('')}</div>`
    : '<p class="category-products-empty">אין מוצרים בקטגוריה זו</p>'}
      </div>
    </div>`;
}

function renderOrderGroup(group, groupIndex) {
  const isExpanded = expandedGroups.has(String(group.id));
  const { categories } = group;
  return `
    <div class="card category-group-card${isExpanded ? ' is-expanded' : ''}" data-group-id="${group.id}">
      <div class="section-header category-group-header">
        <div class="category-header-start">
          <div class="category-order-col">
            <span class="product-order-num category-group-order-num" aria-label="מיקום ${groupIndex + 1}">${groupIndex + 1}</span>
            <span class="product-drag-handle category-group-drag-handle" role="button" tabindex="0" aria-label="גרור לשינוי סדר קבוצה">⠿</span>
          </div>
          <button type="button" class="category-toggle category-group-toggle" aria-expanded="${isExpanded}">
            <span class="category-chevron" aria-hidden="true"></span>
            <span class="category-group-chip" style="${categoryChipStyle(group.color)}">📁 ${escapeHtml(group.name)}</span>
            <span class="category-summary">${categories.length} קטגוריות</span>
          </button>
        </div>
        <div class="category-actions">
          <button class="btn btn-secondary btn-sm edit-group" data-id="${group.id}" data-name="${escapeHtml(group.name)}" data-color="${group.color || defaultColorForIndex(group.id)}" aria-label="עריכת ${escapeHtml(group.name)}">✏️</button>
          <button class="btn btn-danger btn-sm delete-group" data-id="${group.id}" data-name="${escapeHtml(group.name)}" data-count="${categories.length}" aria-label="מחיקת ${escapeHtml(group.name)}">🗑</button>
        </div>
      </div>
      <div class="category-group-body">
        ${categories.length
    ? `<div class="category-list" data-group-id="${group.id}">${categories.map(renderOrderCategory).join('')}</div>`
    : '<p class="category-products-empty">אין קטגוריות בקבוצה. עורכים את הקבוצה כדי להוסיף.</p>'}
      </div>
    </div>`;
}

function renderProductsOrder(container, layout) {
  const { groups, ungrouped } = layout;
  container.innerHTML = `
    <div class="products-station">
      <div class="stock-bar edit-order-bar">
        <strong>סידור המוצרים</strong>
        <button type="button" class="btn btn-primary" id="products-order-done">✓ סיום</button>
      </div>
      <p class="product-drag-hint">גוררים ⠿ לשינוי סדר. לחיצה על קבוצה או קטגוריה פותחת אותה.</p>
      ${groups.length ? `<div class="category-group-list">${groups.map(renderOrderGroup).join('')}</div>` : ''}
      ${ungrouped.length ? `
      ${groups.length ? '<h3 class="catalog-section-title">קטגוריות ללא קבוצה</h3>' : ''}
      <div class="category-list" data-group-id="">${ungrouped.map(renderOrderCategory).join('')}</div>` : ''}
    </div>`;

  container.querySelector('#products-order-done').addEventListener('click', () => {
    listState.order = false;
    renderProducts(container);
  });
  container.querySelectorAll('.edit-group').forEach((btn) => {
    btn.addEventListener('click', () => showGroupForm(container, { id: btn.dataset.id, name: btn.dataset.name, color: btn.dataset.color }));
  });
  container.querySelectorAll('.delete-group').forEach((btn) => {
    btn.addEventListener('click', () => confirmDeleteGroup(container, {
      id: btn.dataset.id, name: btn.dataset.name, categoryCount: Number(btn.dataset.count),
    }));
  });
  container.querySelectorAll('.category-group-toggle').forEach((btn) => {
    btn.addEventListener('click', () => toggleGroupCard(btn.closest('.category-group-card')));
  });
  container.querySelectorAll('.category-card .category-toggle').forEach((btn) => {
    btn.addEventListener('click', () => toggleCategoryCard(btn.closest('.category-card')));
  });

  const save = (fn) => async (...args) => {
    try {
      await fn(...args);
    } catch (err) {
      showToast(err.message || 'שגיאה');
      renderProducts(container);
    }
  };
  bindProductDragLists(container, save((categoryId, productIds) => setProductOrderInCategory(categoryId, productIds)));
  bindCategoryDragList(container, save((categoryIds, groupId) => setCategoryOrderInContainer(groupId, categoryIds)));
  bindCategoryGroupDragList(container, save((groupIds) => setCategoryGroupOrder(groupIds)));
}

/* ═════ רשימת המוצרים: טבלה צפופה (גרסה 707) ═════ */
const moneyCell = (n) => `<bdi dir="ltr">${formatDecimal(n)}</bdi>`;

function productRowHTML(p) {
  const n = productNumbers(p);
  const sub = [p.active ? '' : 'לא פעיל', n.perKg && !n.noPrice ? 'מחיר לק״ג' : ''].filter(Boolean).join(' · ');
  let cells;
  if (n.noPrice && n.noCost) cells = '<td colspan="3" class="product-missing">חסרים מחיר ועלות</td>';
  else if (n.noCost) cells = `<td class="stock-num">${moneyCell(n.price)}</td><td colspan="2" class="product-missing">חסרה עלות</td>`;
  else {
    cells = `
        <td class="stock-num${n.noPrice ? ' product-missing' : ''}">${n.noPrice ? 'חסר' : moneyCell(n.price)}</td>
        <td class="stock-num">${moneyCell(n.cost)}</td>
        <td class="stock-num${n.profit == null ? '' : n.profit < 0 ? ' stock-out' : ' stock-in'}">${n.profit == null ? '—' : moneyCell(n.profit)}</td>`;
  }
  return `
      <tr class="edit-row${p.active ? '' : ' is-off'}" data-product-id="${p.id}">
        <td><button type="button" class="edit-open"><span class="stock-name">${escapeHtml(p.name)}</span>${sub ? `<span class="stock-sub">${sub}</span>` : ''}</button></td>
        ${cells}
        <td class="edit-col-more"><button type="button" class="edit-more" aria-label="פעולות ל${escapeHtml(p.name)}">⋯</button></td>
      </tr>`;
}

/** החיפוש עובר על כל הקטגוריות. cat = מזהה קטגוריה, 'missing' למוצרים שחסר להם נתון, או ריק */
export function filterProductCategories(cats, { search = '', cat = '' } = {}) {
  const words = String(search).trim().toLocaleLowerCase('he').split(/\s+/).filter(Boolean);
  if (words.length) {
    return cats.map((c) => ({
      ...c,
      products: c.products.filter((p) => {
        const hay = `${p.name} ${c.name}`.toLocaleLowerCase('he');
        return words.every((w) => hay.includes(w));
      }),
    })).filter((c) => c.products.length);
  }
  if (cat === 'missing') {
    return cats.map((c) => ({ ...c, products: c.products.filter((p) => p.active && productNumbers(p).missing) }))
      .filter((c) => c.products.length);
  }
  return cat ? cats.filter((c) => String(c.id) === cat) : cats;
}

function productsTableHTML(cats) {
  return `
    <table class="stock-table edit-table product-table">
      <thead><tr><th>מוצר</th><th class="product-col-num">מחיר</th><th class="product-col-num">עלות</th><th class="product-col-num">רווח</th><th class="edit-col-more"></th></tr></thead>
      <tbody>${cats.map((c) => `
      <tr class="recipe-cat-row" data-cat-id="${c.id}"><td colspan="4">${escapeHtml(c.name)} · ${c.products.length}${c.groupName ? ` <span class="product-cat-group">${escapeHtml(c.groupName)}</span>` : ''}</td>
        <td class="edit-col-more">${c.synthetic ? '' : `<button type="button" class="edit-more cat-more" aria-label="פעולות לקטגוריה ${escapeHtml(c.name)}">⋯</button>`}</td></tr>
      ${c.products.map(productRowHTML).join('')}`).join('')}</tbody>
    </table>`;
}

function openProductActions(container, p) {
  openActionsMenu(p.name, [
    ['open', '👁 פרופיל המוצר'],
    ['sheet', '📄 כל הפרטים'],
    ['prep', '📋 הוראות הכנה'],
    ['edit', '✏️ עריכת פרטים'],
    ['toggle', p.active ? '🚫 סימון כלא פעיל' : '✅ החזרה לפעיל'],
  ], async (act) => {
    if (act === 'open') await openProductDetailModal(container, p.id);
    if (act === 'sheet') await openProductSheet(container, p.id);
    if (act === 'prep') await openProductPrep(p.id);
    if (act === 'edit') {
      const fresh = await getProduct(p.id);
      if (fresh) showProductForm(container, { ...fresh });
    }
    if (act === 'toggle') {
      await toggleProductActive(p.id);
      showToast('עודכן');
      renderProducts(container);
    }
  });
}

function openCategoryActions(container, cat) {
  const uniform = categoryUniformPricing(cat.products);
  openActionsMenu(cat.name, [
    ['add', '+ מוצר בקטגוריה'],
    ...(cat.products.length ? [['price', '💰 מחיר אחיד לכל הקטגוריה']] : []),
    ['edit', '✏️ עריכת הקטגוריה'],
    ['delete', '🗑 מחיקת הקטגוריה', true],
  ], (act) => {
    if (act === 'add') showProductForm(container, { categoryId: cat.id, categoryName: cat.name });
    if (act === 'price') {
      showCategoryPriceModal(container, {
        id: cat.id, name: cat.name, productCount: cat.products.length,
        currentPrice: uniform?.price ?? '', priceUnit: uniform?.priceUnit ?? 'unit',
      });
    }
    if (act === 'edit') showCategoryForm(container, { id: cat.id, name: cat.name, color: categoryColorValue(cat), groupId: cat.groupId || '' });
    if (act === 'delete') confirmDeleteCategory(container, { id: cat.id, name: cat.name, productCount: cat.products.length });
  });
}

function bindProductsTable(container, cats) {
  const host = container.querySelector('#products-table-host');
  const chips = container.querySelector('#products-chips');
  const search = container.querySelector('#products-search');
  const all = cats.flatMap((c) => c.products);
  const missing = all.filter((p) => p.active && productNumbers(p).missing).length;
  const known = listState.cat === 'missing' ? missing > 0 : cats.some((c) => String(c.id) === listState.cat);
  if (!known) listState.cat = '';

  const draw = () => {
    const searching = !!listState.search.trim();
    chips.innerHTML = [
      ['', 'הכול', all.length],
      ...(missing ? [['missing', 'חסר נתון', missing]] : []),
      ...cats.filter((c) => c.products.length).map((c) => [String(c.id), c.name, c.products.length]),
    ].map(([id, name, n]) => `<button type="button" class="stock-chip${id === 'missing' ? ' product-chip-missing' : ''}${!searching && id === listState.cat ? ' active' : ''}" data-cat="${id}">${escapeHtml(name)} · ${n}</button>`).join('');
    const shown = filterProductCategories(cats, listState);
    host.innerHTML = shown.length ? productsTableHTML(shown) : '<p class="stock-empty">לא נמצאו מוצרים לחיפוש הזה</p>';
  };
  search.addEventListener('input', () => {
    listState.search = search.value;
    draw();
  });
  chips.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-cat]');
    if (!btn) return;
    listState.cat = btn.dataset.cat;
    listState.search = '';
    search.value = '';
    draw();
  });
  host.addEventListener('click', async (e) => {
    if (e.target.closest('.cat-more')) {
      const cat = cats.find((c) => String(c.id) === e.target.closest('[data-cat-id]').dataset.catId);
      if (cat) openCategoryActions(container, cat);
      return;
    }
    const row = e.target.closest('.edit-row');
    const p = row && all.find((x) => String(x.id) === row.dataset.productId);
    if (!p) return;
    if (e.target.closest('.edit-more')) {
      openProductActions(container, p);
      return;
    }
    try {
      await openProductDetailModal(container, p.id);
    } catch (err) {
      showToast(err.message || 'לא ניתן לפתוח את המוצר');
    }
  });
  draw();
}

export async function renderProducts(container) {
  // כניסה חדשה לעמדה מתחילה מהרשימה המלאה. רענון אחרי שמירה נשאר באותו מקום
  if (!container.querySelector('.products-station')) listState = { search: '', cat: '', order: false, importOpen: false, guides: false };
  // «תקן» בדוחות פותח ישר את המוצרים שחסר להם נתון
  try {
    const wanted = sessionStorage.getItem('yitzur-products-filter');
    sessionStorage.removeItem('yitzur-products-filter');
    if (wanted) listState = { search: '', cat: wanted, order: false, importOpen: false, guides: false };
  } catch { /* ignore */ }
  // «פתח מוצר» בדוחות
  let openId = 0;
  let openSec = '';
  try {
    openId = Number(sessionStorage.getItem('yitzur-products-open')) || 0;
    sessionStorage.removeItem('yitzur-products-open');
    openSec = sessionStorage.getItem('yitzur-products-open-sec') || '';
    sessionStorage.removeItem('yitzur-products-open-sec');
  } catch { /* ignore */ }
  if (listState.guides) {
    await renderPrepGuides(container, {
      rerender: () => renderProducts(container),
      onExit: () => { listState.guides = false; renderProducts(container); },
    });
    return;
  }
  // Always reconcile stored product costs with live composition so the list
  // matches the numbers shown inside the product profile.
  try {
    await syncAllProductsCostFromRecipes();
    await stampPackagingNames();
  } catch (err) {
    console.warn('product cost sync', err);
  }
  const layout = await getProductsCatalogLayout();
  const top = container.querySelector('.products-station') ? container.scrollTop : 0;
  if (listState.order && layout.allCategories.length) {
    renderProductsOrder(container, layout);
    container.scrollTop = top;
    return;
  }
  listState.order = false;
  const sheetsHTML = listState.importOpen ? await renderSheetsStatusHTML() : '';
  const cats = [
    ...layout.groups.flatMap((g) => g.categories.map((c) => ({ ...c, groupName: g.name }))),
    ...layout.ungrouped,
  ];

  container.innerHTML = `
    <div class="card stock-card products-station">
      <div class="stock-bar">
        <input type="search" id="products-search" placeholder="חיפוש מוצר" value="${escapeHtml(listState.search)}" autocomplete="off">
        ${cats.length ? '<button type="button" class="btn btn-primary" id="new-product-btn">+ מוצר</button>' : ''}
        <button type="button" class="edit-more" id="products-tools-btn" aria-label="כלים: קטגוריות, סדר, איחוד, ייבוא וגיבוי" aria-expanded="false">⋯</button>
      </div>
      <div class="stock-menu" id="products-tools-menu" hidden>${menuHTML([
    ['add-cat', '+ קטגוריה'],
    ['add-group', '+ קטגוריה כללית'],
    ...(cats.length ? [['order', '↕ סדר וקטגוריות כלליות']] : []),
    ...(cats.length ? [['guides', '📋 הוראות הכנה']] : []),
    ['merge', '🔗 איחוד מוצרים נבחרים'],
    ['dups', '🔗 איחוד כפילויות'],
    ['import', '📥 ייבוא (Excel / Google Sheets)'],
    ['backup', '💾 גיבוי ושחזור'],
    ['reset', '🗑 איפוס כל הנתונים', true],
  ])}</div>
      ${listState.importOpen ? `
      <div class="product-import-box">
        <div class="machine-item-head"><strong>ייבוא מוצרים</strong><button type="button" class="btn btn-secondary btn-sm" id="products-import-close">סגור</button></div>
        <input type="file" id="csv-import" accept=".csv,.xlsx,.xls,.txt" hidden>
        <div class="stock-actions">
          <button type="button" class="btn btn-secondary btn-sm" id="import-btn">📥 קובץ Excel</button>
          <button type="button" class="btn btn-secondary btn-sm" id="template-btn">הורד קובץ דוגמה</button>
        </div>
        <div id="sheets-status">${sheetsHTML}</div>
      </div>` : ''}
      ${cats.length ? `
      <div class="stock-chips" id="products-chips"></div>
      <div id="products-table-host"></div>` : `
      <div class="empty-state">
        <div class="empty-state-icon">📦</div>
        <p>אין עדיין מוצרים. מתחילים בקטגוריה ראשונה.</p>
        <button type="button" class="btn btn-primary" id="add-category-empty">+ קטגוריה</button>
      </div>`}
    </div>`;

  if (cats.length) bindProductsTable(container, cats);
  if (openId && openSec === 'guide') openProductPrep(openId).catch((err) => showToast(err.message || 'שגיאה'));
  else if (openId) openProductDetailModal(container, openId).then(() => openProductSection(openSec));
  container.scrollTop = top;

  container.querySelector('#add-category-empty')?.addEventListener('click', () => showCategoryForm(container));
  container.querySelector('#new-product-btn')?.addEventListener('click', () => {
    const cat = cats.find((c) => !c.synthetic && String(c.id) === listState.cat);
    showProductForm(container, { categoryId: cat?.id ?? null, categoryName: cat?.name || '' });
  });
  container.querySelector('#products-import-close')?.addEventListener('click', () => {
    listState.importOpen = false;
    renderProducts(container);
  });

  const toolsBtn = container.querySelector('#products-tools-btn');
  const toolsMenu = container.querySelector('#products-tools-menu');
  toolsBtn.addEventListener('click', () => {
    toolsMenu.hidden = !toolsMenu.hidden;
    toolsBtn.setAttribute('aria-expanded', String(!toolsMenu.hidden));
  });
  toolsMenu.addEventListener('click', async (e) => {
    const act = e.target.closest('[data-do]')?.dataset.do;
    if (!act) return;
    toolsMenu.hidden = true;
    toolsBtn.setAttribute('aria-expanded', 'false');
    if (act === 'add-cat') showCategoryForm(container);
    if (act === 'add-group') showGroupForm(container);
    if (act === 'merge') showManualMergeModal(container);
    if (act === 'dups') showMergeDuplicatesModal(container);
    if (act === 'reset') confirmResetAll(container);
    if (act === 'order' || act === 'import' || act === 'guides') {
      if (act === 'order') listState.order = true;
      else if (act === 'guides') { resetPrepGuides(); listState.guides = true; }
      else listState.importOpen = true;
      await renderProducts(container);
      container.scrollTop = 0;
    }
    if (act === 'backup') (await import('../app.js?v=809')).navigate('backup');
  });

  bindSheetsStatusEvents(container, {
    onRefresh: () => renderProducts(container),
    onImportComplete: () => renderProducts(container),
  });

  document.getElementById('import-btn')?.addEventListener('click', () => {
    document.getElementById('csv-import').click();
  });

  document.getElementById('csv-import')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    try {
      const { parseImportFile, importParsedRows, previewText } = await import('../import.js?v=809');
      const parsed = await parseImportFile(file);
      const { sample, total, categories } = previewText(parsed);
      openModal({
        title: 'אישור ייבוא',
        bodyHTML: `
          <p><strong>${total}</strong> רישומים · <strong>${categories.length}</strong> קטגוריות</p>
          <div style="background:var(--bg);border-radius:10px;padding:12px;font-size:0.82rem;white-space:pre-line;margin-top:10px">${escapeHtml(sample)}</div>`,
        footerHTML: `
          <button class="btn btn-secondary modal-cancel">ביטול</button>
          <button class="btn btn-primary" id="confirm-import">ייבא</button>`,
      });
      document.querySelector('.modal-cancel').addEventListener('click', closeModal);
      document.getElementById('confirm-import')?.addEventListener('click', async () => {
        const btn = document.getElementById('confirm-import');
        btn.disabled = true;
        btn.textContent = 'מייבא...';
        try {
          const result = await importParsedRows(parsed, {
            importCatalog: importCatalogRows,
            importProduction: importProductionRows,
          });
          closeModal();
          const prod = result.production;
          if (prod) {
            const parts = [`${prod.imported} רישומים`];
            if (prod.merged) parts.push(`${prod.merged} עודכנו`);
            if (prod.newProducts) parts.push(`${prod.newProducts} מוצרים חדשים`);
            if (prod.newCategories) parts.push(`${prod.newCategories} קטגוריות חדשות`);
            if (prod.skipped) parts.push(`${prod.skipped} דולגו`);
            showToast(`יובא בהצלחה: ${parts.join(' · ')} ✓`);
          } else {
            showToast('יובא בהצלחה ✓');
          }
          renderProducts(container);
        } catch (err) {
          btn.disabled = false;
          btn.textContent = 'ייבא';
          showImportError(err.message || 'שגיאה בייבוא');
        }
      });
    } catch (err) {
      showImportError(err.message || 'שגיאה בייבוא');
    }
  });

  document.getElementById('template-btn')?.addEventListener('click', async () => {
    const { CSV_TEMPLATE_BLOCKS } = await import('../import.js?v=809');
    const blob = new Blob(['\ufeff' + CSV_TEMPLATE_BLOCKS], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'dugma-yitzur.csv';
    a.click();
    URL.revokeObjectURL(a.href);
  });
}

function confirmResetAll(container) {
  openModal({
    title: 'איפוס כל הנתונים',
    bodyHTML: '<p style="line-height:1.6">פעולה זו תמחק <strong>הכל</strong>: קטגוריות, מוצרים, רישומי ייצור ויעדים.<br><br>להמשיך?</p>',
    footerHTML: `
        <button class="btn btn-secondary modal-cancel">ביטול</button>
        <button class="btn btn-danger" id="confirm-reset">מחק הכל</button>`,
  });
  document.querySelector('.modal-cancel').addEventListener('click', closeModal);
  document.getElementById('confirm-reset').addEventListener('click', async () => {
    await resetAllData();
    closeModal();
    showToast('הנתונים נמחקו — התחל מחדש');
    renderProducts(container);
  });
}

function formatCompositionKg(grams) {
  if (!grams || grams <= 0) return '—';
  return `${formatDecimal(grams / 1000)} ק"ג`;
}

function formatCompositionWeightLabel(grams) {
  if (!grams || grams <= 0) return '—';
  const g = Math.round(Number(grams));
  if (g >= 1000 && g % 1000 === 0) return `${formatDecimal(g / 1000)} ק"ג`;
  if (g >= 1000) return `${g} גרם (${formatDecimal(g / 1000)} ק"ג)`;
  return `${g} גרם`;
}

function gramsToQtyInput(grams, unit = 'g') {
  if (grams == null || grams === '' || Number(grams) <= 0) return '';
  const g = Number(grams);
  if (unit === 'kg') return formatDecimal(g / 1000);
  return String(Math.round(g));
}

function parseCompositionQtyInput(val, unit = 'g') {
  const trimmed = String(val ?? '').trim();
  if (!trimmed) return null;
  const n = Number(trimmed);
  if (!Number.isFinite(n) || n <= 0) return null;
  if (unit === 'kg') return Math.round(n * 1000);
  return Math.round(n);
}

/** תאימות לאחור — קלט ישן בק"ג */
function gramsToKgInput(grams) {
  return gramsToQtyInput(grams, 'kg');
}

function parseCompositionKgInput(val) {
  return parseCompositionQtyInput(val, 'kg');
}

function compositionUnitSelectHTML(selected = 'g', className = 'product-comp-qty-unit') {
  const u = selected === 'kg' ? 'kg' : 'g';
  return `<select class="${className}" aria-label="יחידת משקל">
    <option value="g"${u === 'g' ? ' selected' : ''}>גרם</option>
    <option value="kg"${u === 'kg' ? ' selected' : ''}>ק"ג</option>
  </select>`;
}

/**
 * מועמדים להוספה להרכב: מתכונים ומנות שמשויכות למוצר ועדיין לא בהרכב.
 */
function buildLinkedCompositionCandidates({
  linkedRecipes = [],
  portionPresets = [],
  portionMaterials = [],
  allRecipes = [],
  usedRecipeIds,
  usedPortionIds,
}) {
  const items = [];
  const seenRecipe = new Set();
  const seenPortion = new Set();
  const recipeById = new Map((allRecipes || []).map((r) => [Number(r.id), r]));
  const matById = new Map((portionMaterials || []).map((m) => [Number(m.id), m]));

  for (const r of linkedRecipes || []) {
    const rid = Number(r.id);
    if (!rid || usedRecipeIds.has(rid) || seenRecipe.has(rid)) continue;
    seenRecipe.add(rid);
    const full = recipeById.get(rid) || r;
    const g = recipeTotalWeightGrams(full.ingredients || r.ingredients);
    items.push({
      key: `recipe:${rid}`,
      kind: 'recipe',
      recipeId: rid,
      name: r.name || full.name || 'מתכון',
      defaultGrams: g > 0 ? g : null,
      badge: 'מתכון',
    });
  }

  for (const p of portionPresets || []) {
    const mid = Number(p.sourceRawMaterialId) || 0;
    const rid = Number(p.sourceRecipeId) || 0;
    if (mid) {
      if (usedPortionIds.has(mid) || seenPortion.has(mid)) continue;
      const mat = matById.get(mid);
      if (!mat?.isPortion) continue;
      seenPortion.add(mid);
      let defaultGrams = portionMaterialDefaultWeightGrams(mat);
      const w = Number(p.weight);
      if (Number.isFinite(w) && w > 0) {
        const unit = String(p.weightUnit || 'ק"ג').toLocaleLowerCase('he');
        defaultGrams = (unit.includes('גרם') || unit === 'g' || unit === 'gr')
          ? Math.round(w)
          : Math.round(w * 1000);
      }
      items.push({
        key: `portion:${mid}`,
        kind: 'portion',
        rawMaterialId: mid,
        name: p.name || mat.name || 'מנה',
        defaultGrams: defaultGrams > 0 ? defaultGrams : null,
        badge: 'מנה',
      });
      continue;
    }
    if (rid) {
      if (usedRecipeIds.has(rid) || seenRecipe.has(rid)) continue;
      seenRecipe.add(rid);
      const full = recipeById.get(rid);
      const g = recipeTotalWeightGrams(full?.ingredients);
      items.push({
        key: `recipe:${rid}`,
        kind: 'recipe',
        recipeId: rid,
        name: p.name || full?.name || p.recipeName || 'מתכון',
        defaultGrams: g > 0 ? g : null,
        badge: 'מנה·מתכון',
      });
    }
  }

  items.sort((a, b) => {
    const kindCmp = (a.kind === 'recipe' ? 0 : 1) - (b.kind === 'recipe' ? 0 : 1);
    if (kindCmp !== 0) return kindCmp;
    if (a.kind === 'recipe' && b.kind === 'recipe') return compareRecipesByCatalog(a, b, { id: (x) => x.recipeId });
    return String(a.name || '').localeCompare(String(b.name || ''), 'he');
  });
  return items;
}

/** תווית לפריט אריזה ברשימה: שם · ספק · מחיר ליחידה */
function packagingOptionLabel(m, supMap) {
  const sup = supMap.get(Number(m.supplierId)) || '';
  const unit = packagingUnitCost(m);
  return `${m.name}${sup ? ` — ${sup}` : ''}${unit != null ? ` · ${formatMoney(unit)}` : ' · אין מחיר'}`;
}

/**
 * רשימת אריזה למוצר: כמה פריטים, ולכל פריט «כמה מוצרים נכנסים בו» (ברירת מחדל 1, קרטון — למשל 10).
 * עלות האריזה למוצר מחושבת לבד ומתעדכנת כשמחיר האריזה משתנה בסריקה.
 */
export function productPackagingEditorHTML(product, packMats, supMap, productGroups) {
  const items = sanitizePackagingItems(product.packagingItems);
  const options = (packMats || []).map((m) => `<option value="${m.id}">${escapeHtml(packagingOptionLabel(m, supMap))}</option>`).join('');
  const groupsHtml = (productGroups || []).map((g) => {
    const others = g.products.filter((p) => Number(p.id) !== Number(product.id));
    if (!others.length) return '';
    return `
        <div class="pack-apply-group">
          <label class="pack-apply-cat"><input type="checkbox" class="pack-apply-cat-box" data-cat="${g.categoryId}"> <strong>${escapeHtml(g.name)}</strong> <span class="form-hint">(כל הקטגוריה)</span></label>
          <div class="pack-apply-products">${others.map((p) => `
            <label><input type="checkbox" class="pack-apply-box" data-cat="${g.categoryId}" value="${p.id}"> ${escapeHtml(p.name)}${p.hasItems ? ' <span class="form-hint">· יש אריזה</span>' : ''}</label>`).join('')}
          </div>
        </div>`;
  }).join('');
  return `
      <div class="pack-items-editor" id="pack-items-editor" data-items='${escapeHtml(JSON.stringify(items))}'>
        <p class="product-detail-subtitle">📦 אריזה למוצר</p>
        ${packMats?.length ? '' : '<p class="form-hint">אין פריטי אריזה במחסן — סרוק חשבונית של אריזות או הוסף בספקים.</p>'}
        <template id="pack-item-options"><option value="">— בחר פריט אריזה —</option>${options}</template>
        <div class="pack-items-head form-hint"><span>פריט</span><span>יחידות בו</span><span>ליחידה</span><span></span></div>
        <div id="pack-items-rows"></div>
        <button type="button" class="btn btn-secondary btn-sm" id="pack-item-add" ${packMats?.length ? '' : 'disabled'}>+ פריט אריזה</button>
        <div class="pack-items-total">עלות אריזה ליחידה: <strong id="pack-items-total">—</strong>${productRecordUsesKg(product) ? ' <span class="form-hint">· נשמרת לק״ג לפי משקל היחידה</span>' : ''}</div>
        ${groupsHtml ? `
        <details class="pack-apply">
          <summary>להחיל את אותה אריזה גם על מוצרים נוספים <span class="form-hint" id="pack-apply-count"></span></summary>
          ${groupsHtml}
        </details>` : ''}
        <button type="button" class="btn btn-primary btn-sm" id="pack-items-save">שמור אריזה</button>
      </div>`;
}

export function bindProductPackagingEditor(container, productId, refreshModal) {
  const root = document.getElementById('pack-items-editor');
  if (!root) return;
  let state = [];
  try { state = JSON.parse(root.dataset.items || '[]'); } catch { state = []; }
  const optionsHtml = document.getElementById('pack-item-options')?.innerHTML || '';
  const rowsEl = document.getElementById('pack-items-rows');
  let matsById = new Map();

  async function loadMats() {
    const mats = await getRawMaterials();
    matsById = new Map(mats.map((m) => [Number(m.id), m]));
  }

  function renderRows() {
    const calc = computeProductPackaging(state.filter((it) => it.materialId), matsById);
    const perById = new Map(calc.lines.map((l) => [l.materialId, l.perProduct]));
    rowsEl.innerHTML = state.map((it, idx) => {
      const per = perById.get(Number(it.materialId));
      return `
        <div class="pack-item-row" data-idx="${idx}">
          <select class="pack-item-mat" data-idx="${idx}">${optionsHtml}</select>
          <input type="number" class="pack-item-per" data-idx="${idx}" min="1" step="1" inputmode="numeric" value="${it.productsPer || 1}" aria-label="כמה מוצרים נכנסים בפריט">
          <span class="pack-item-cost">${per != null ? formatMoney(per) : '—'}</span>
          <button type="button" class="btn btn-secondary btn-sm pack-item-del" data-idx="${idx}" aria-label="הסר">✕</button>
        </div>`;
    }).join('') || '<p class="form-hint">עוד לא נבחרה אריזה.</p>';
    rowsEl.querySelectorAll('.pack-item-mat').forEach((sel) => {
      sel.value = String(state[Number(sel.dataset.idx)]?.materialId || '');
    });
    const total = document.getElementById('pack-items-total');
    if (total) total.textContent = calc.lines.length ? `${formatMoney(calc.total)}${calc.missing ? ` (חסר מחיר ל-${calc.missing})` : ''}` : '—';
  }

  rowsEl.addEventListener('change', (e) => {
    const idx = Number(e.target.dataset.idx);
    if (!state[idx]) return;
    if (e.target.classList.contains('pack-item-mat')) {
      const mid = Number(e.target.value) || null;
      if (mid && state.some((it, i) => i !== idx && Number(it.materialId) === mid)) {
        showToast('הפריט כבר ברשימה');
        e.target.value = String(state[idx].materialId || '');
        return;
      }
      state[idx].materialId = mid;
    } else if (e.target.classList.contains('pack-item-per')) {
      state[idx].productsPer = Math.max(1, Math.floor(Number(e.target.value)) || 1);
    }
    renderRows();
  });
  rowsEl.addEventListener('click', (e) => {
    const btn = e.target.closest('.pack-item-del');
    if (!btn) return;
    state.splice(Number(btn.dataset.idx), 1);
    renderRows();
  });
  document.getElementById('pack-item-add')?.addEventListener('click', () => {
    state.push({ materialId: null, productsPer: 1 });
    renderRows();
  });

  const updateApplyCount = () => {
    const n = root.querySelectorAll('.pack-apply-box:checked').length;
    const el = document.getElementById('pack-apply-count');
    if (el) el.textContent = n ? `· ${n} נבחרו` : '';
  };
  root.querySelectorAll('.pack-apply-cat-box').forEach((box) => {
    box.addEventListener('change', () => {
      root.querySelectorAll(`.pack-apply-box[data-cat="${box.dataset.cat}"]`).forEach((b) => { b.checked = box.checked; });
      updateApplyCount();
    });
  });
  root.querySelectorAll('.pack-apply-box').forEach((b) => b.addEventListener('change', updateApplyCount));

  const saveBtn = document.getElementById('pack-items-save');
  saveBtn?.addEventListener('click', async () => {
    const items = sanitizePackagingItems(state);
    if (state.some((it) => !it.materialId)) return showToast('בחר פריט אריזה בכל שורה (או הסר שורה ריקה)');
    const others = [...root.querySelectorAll('.pack-apply-box:checked')].map((b) => Number(b.value));
    saveBtn.disabled = true;
    try {
      const res = await setProductsPackagingItems([productId, ...others], items);
      showToast(others.length
        ? `אריזה נשמרה ל-${res.count} מוצרים ✓ · ${formatMoney(res.total)} למוצר`
        : `אריזה נשמרה ✓ · ${formatMoney(res.total)} למוצר`);
      await refreshModal();
      renderProducts(container);
    } catch (err) {
      saveBtn.disabled = false;
      showToast(err.message || 'שגיאה');
    }
  });

  loadMats().then(renderRows).catch(() => renderRows());
}

/** מה שחסר בפרופיל: [הסעיף שנפתח בלחיצה, השם שמוצג] */
const PROFILE_MISSING = {
  composition: ['composition', 'הרכב'],
  weight: ['composition', 'משקל בהרכב'],
  price: ['sell', 'מחיר'],
  sell_weight: ['sell', 'משקל ליחידה'],
  baking: ['baking', 'פרופיל אפייה'],
  packaging: ['sell', 'אריזה'],
  allergens: ['allergens', 'אלרגנים'],
  shelf_life: ['shelf', 'חיי מדף'],
};

/** כותרת סעיף בפרופיל: שם הסעיף והערך הנוכחי. הסעיף סגור עד שלוחצים */
function profileSectionHead(id, title, value) {
  return `<details class="product-detail-section product-detail-collapse" data-sec="${id}">
        <summary class="product-detail-collapse-summary"><span>${title}</span><span class="profile-val">${escapeHtml(value || 'אין עדיין')}</span></summary>`;
}

function buildProductDetailHTML(detail, {
  allRecipes, portionMaterials = [], bakingProfiles, profileMap, linkedFlows = [], candidateFlows = [],
  packagingMaterial = null, packagingSupplierName = '', portionPresets = [],
  packMats = [], packSupMap = new Map(), packProductGroups = [], prep = { steps: [] },
}) {
  const { product, category, components, linkedRecipes, bakingProfile, bakingProfileLink, totalWeightGrams } = detail;
  const numbers = productNumbers({ ...product, rawMaterialsCost: detail.currentCosts.rawMaterialsCost });
  const totalWeightText = totalWeightGrams > 0 ? formatKgWeight(totalWeightGrams / 1000) : '—';
  const usedRecipeIds = new Set(components.filter((c) => c.kind !== 'portion').map((c) => c.recipeId));
  const usedPortionIds = new Set(components.filter((c) => c.kind === 'portion').map((c) => c.rawMaterialId));
  const availableRecipes = allRecipes.filter((r) => !usedRecipeIds.has(r.id));
  const availablePortions = (portionMaterials || []).filter((m) => !usedPortionIds.has(m.id));
  const allergenIds = sanitizeProductAllergenIds(detail.allergenIds ?? product.allergens);
  const allergensMode = sanitizeProductAllergensMode(detail.allergensMode ?? product.allergensMode);
  const manualDiff = manualAllergenDiff(product, detail.computedAllergens);
  const computedAllergenIds = sanitizeProductAllergenIds(detail.computedAllergens?.allergenIds);
  const mayContainIds = sanitizeProductAllergenIds(detail.computedAllergens?.mayContainIds);
  const maySourceNames = [...new Set((detail.computedAllergens?.maySources || []).map((x) => x.name).filter(Boolean))];
  const mayContainHint = mayContainIds.length
    ? `<p class="form-hint product-may-contain">עלול להכיל (ממפרטי חומרי הגלם): <strong>${escapeHtml(mayContainIds.map((id) => productAllergenLabel(id)).join(' · '))}</strong>${maySourceNames.length ? ` — מתוך ${escapeHtml(maySourceNames.slice(0, 4).join(', '))}${maySourceNames.length > 4 ? ` ועוד ${maySourceNames.length - 4}` : ''}` : ''}. מופיע אוטומטית במדבקות.</p>`
    : '';
  const completeness = buildProductProfileCompleteness({
    product,
    components,
    linkedRecipes,
    bakingProfile,
    totalWeightGrams,
    portionPresets,
    linkedFlows,
    allergenIds,
  });
  const allergenSummary = allergenIds.length
    ? allergenIds.map((id) => productAllergenLabel(id)).join(' · ')
    : '';
  const shelfResolved = resolveProductShelfLifeFields(product);
  const storageResolvedId = resolveProductStorageConditionId(product);
  const shelfDisplay = formatProductShelfLife(shelfResolved.value, shelfResolved.unit)
    || String(product.shelfLife || '').trim();
  const storageDisplay = productStorageConditionLabel(storageResolvedId)
    || String(product.storageConditions || '').trim();
  const shelfSummary = [shelfDisplay, storageDisplay].filter(Boolean).join(' · ');

  const compositionRows = components.length
    ? components.map((comp) => {
      if (comp.kind === 'portion') {
        const defaultG = comp.portionDefaultGrams || 0;
        const weightVal = gramsToQtyInput(comp.weightGrams, 'g');
        const placeholderG = defaultG > 0 ? String(Math.round(defaultG)) : '';
        return `
        <div class="product-composition-row product-composition-row--portion" data-component-id="${comp.id}" data-kind="portion">
          <div class="product-composition-main">
            <span class="product-composition-name">${escapeHtml(comp.material?.name || 'מנה')}
              <span class="product-composition-kind-badge">מנה</span>
            </span>
            <span class="product-composition-meta">ברירת מחדל: ${formatCompositionWeightLabel(defaultG)} · חומר גלם</span>
          </div>
          <label class="product-composition-weight">
            <input type="number" class="product-comp-weight-input" data-id="${comp.id}" data-kind="portion" min="0.001" step="any"
              value="${weightVal}" placeholder="${placeholderG}">
            ${compositionUnitSelectHTML('g', 'product-comp-weight-unit')}
          </label>
          <span class="product-composition-cost" title="עלות ספק">${formatMoney(comp.supplierCost)}</span>
          <button type="button" class="btn btn-danger btn-sm product-comp-remove" data-id="${comp.id}" data-kind="portion" title="הסר">🗑</button>
        </div>`;
      }
      const defaultG = comp.recipeTotalGrams || 0;
      const weightVal = gramsToQtyInput(comp.weightGrams, 'g');
      const placeholderG = defaultG > 0 ? String(Math.round(defaultG)) : '';
      const recipeId = Number(comp.recipeId || comp.recipe?.id) || '';
      return `
        <div class="product-composition-row" data-component-id="${comp.id}" data-kind="recipe">
          <div class="product-composition-main">
            <span class="product-composition-name">
              ${recipeId
    ? `<button type="button" class="product-open-recipe product-composition-recipe-link" data-recipe-id="${recipeId}">${escapeHtml(comp.recipe?.name || 'מתכון')}</button>`
    : escapeHtml(comp.recipe?.name || 'מתכון')}
              <span class="product-composition-kind-badge product-composition-kind-badge--recipe">מתכון</span>
            </span>
            <span class="product-composition-meta">בסיס: ${formatCompositionWeightLabel(defaultG)}</span>
          </div>
          <label class="product-composition-weight">
            <input type="number" class="product-comp-weight-input" data-id="${comp.id}" data-kind="recipe" min="0.001" step="any"
              value="${weightVal}" placeholder="${placeholderG}">
            ${compositionUnitSelectHTML('g', 'product-comp-weight-unit')}
          </label>
          <span class="product-composition-cost" title="עלות ספק">${formatMoney(comp.supplierCost)}</span>
          <button type="button" class="btn btn-danger btn-sm product-comp-remove" data-id="${comp.id}" data-kind="recipe" title="הסר">🗑</button>
        </div>`;
    }).join('')
    : '<p class="recipe-sheet-empty">אין רכיבים — סמן מתכונים/מנות משויכות והוסף להרכב</p>';

  const linkedCandidates = buildLinkedCompositionCandidates({
    linkedRecipes,
    portionPresets,
    portionMaterials,
    allRecipes,
    usedRecipeIds,
    usedPortionIds,
  });

  const linkedPickList = linkedCandidates.length
    ? `<div class="product-comp-pick-list" id="product-comp-pick-list">
        <p class="form-hint" style="margin:0 0 8px">משויך למוצר — סמן, הזן כמות (ברירת מחדל: גרם) והוסף:</p>
        ${linkedCandidates.map((item) => {
    const defG = item.defaultGrams > 0 ? item.defaultGrams : null;
    const qtyVal = defG ? gramsToQtyInput(defG, 'g') : '';
    return `
          <div class="product-comp-pick-row" data-pick-key="${escapeHtml(item.key)}" data-kind="${item.kind}"
            data-recipe-id="${item.recipeId || ''}" data-material-id="${item.rawMaterialId || ''}"
            data-default-grams="${defG || ''}">
            <label class="product-comp-pick-check">
              <input type="checkbox" class="product-comp-pick-cb" value="${escapeHtml(item.key)}">
              <span class="product-comp-pick-name">${escapeHtml(item.name)}
                <span class="product-composition-kind-badge${item.kind === 'recipe' ? ' product-composition-kind-badge--recipe' : ''}">${escapeHtml(item.badge)}</span>
              </span>
            </label>
            <label class="product-composition-weight product-comp-pick-qty-wrap">
              <input type="number" class="product-comp-pick-qty" min="0.001" step="any"
                value="${qtyVal}" placeholder="${defG ? String(Math.round(defG)) : 'כמות'}"
                aria-label="כמות ל${escapeHtml(item.name)}">
              ${compositionUnitSelectHTML('g', 'product-comp-pick-unit')}
            </label>
          </div>`;
  }).join('')}
        <button type="button" class="btn btn-primary btn-sm" id="product-comp-pick-add" style="margin-top:8px">+ הוסף מסומנים להרכב</button>
      </div>`
    : `<p class="form-hint">אין מתכונים/מנות משויכות פנויים להוספה — שייך מתכון למוצר או הגדר מנה במתכונים.</p>`;

  const quickAddBanner = '';

  const linkedRecipesChips = linkedRecipes.length
    ? `<div class="product-detail-linked-recipes">
        <p class="form-hint" style="margin:0 0 6px">שיוך למתכונים — לחץ לפתיחה:</p>
        <div class="product-detail-linked-recipes-list">
          ${linkedRecipes.map((r) => `
            <button type="button" class="recipe-meta-pill product-open-recipe" data-recipe-id="${r.id}">
              ${escapeHtml(r.name)}
            </button>`).join('')}
        </div>
      </div>`
    : '';

  const allergenChecks = PRODUCT_ALLERGENS.map((a) => `
    <label class="product-allergen-item">
      <input type="checkbox" class="product-allergen-cb" value="${a.id}"
        ${allergenIds.includes(a.id) ? 'checked' : ''}
        ${allergensMode === 'auto' ? 'disabled' : ''}>
      <span>${escapeHtml(a.label)}</span>
    </label>`).join('');

  const allergensSection = `
    ${profileSectionHead('allergens', 'אלרגנים', allergenSummary)}
      <div class="product-allergens-mode" role="radiogroup" aria-label="מצב אלרגנים">
        <label class="product-allergens-mode-option">
          <input type="radio" name="product-allergens-mode" value="auto" ${allergensMode === 'auto' ? 'checked' : ''}>
          אוטומטי מהרכב
        </label>
        <label class="product-allergens-mode-option">
          <input type="radio" name="product-allergens-mode" value="manual" ${allergensMode === 'manual' ? 'checked' : ''}>
          ידני
        </label>
      </div>
      <p class="form-hint">
        ${allergensMode === 'auto'
    ? (computedAllergenIds.length
      ? `חושב מהרכב: ${escapeHtml(computedAllergenIds.map((id) => productAllergenLabel(id)).join(' · '))}`
      : 'לא זוהו אלרגנים מהרכב (לפי שמות רכיבים / חומרי גלם)')
    : 'בחר ידנית — או לחץ «חשב מהרכב» ואז שמור'}
      </p>
      ${allergensMode === 'auto' && detail.computedAllergens?.unreviewed?.length ? `<div class="product-allergen-diff"><p>⚠️ ${detail.computedAllergens.unreviewed.length === 1 ? 'חומר אחד עוד לא אושר' : `${detail.computedAllergens.unreviewed.length} חומרים עוד לא אושרו`}. מה שרואים כאן כולל הצעה לפי השם, והמדבקה לא תדפיס «מכיל» עד שמאשרים.</p>
        <button type="button" class="btn btn-primary btn-sm" id="product-allergens-review">אשר חומרים</button></div>` : ''}
      ${manualDiff ? `<div class="product-allergen-diff"><p>⚠️ הסימון הידני לא תואם לחומרי הגלם. ${escapeHtml(manualAllergenDiffText(manualDiff))}</p>
        ${manualDiff.unreviewed
    ? `<p class="form-hint">אפשר לעבור לאוטומטי אחרי שמסמנים אלרגנים ב-${manualDiff.unreviewed} חומרי גלם. עד אז המדבקה תודפס לפי הסימון הידני.</p>`
    : '<button type="button" class="btn btn-primary btn-sm" id="product-allergens-to-auto">עבור לאוטומטי</button>'}</div>` : ''}
      ${mayContainHint}
      <div class="product-allergens-grid">${allergenChecks}</div>
      <div class="product-allergens-actions">
        <button type="button" class="btn btn-secondary btn-sm" id="product-allergens-recompute">↻ חשב מהרכב</button>
        <button type="button" class="btn btn-primary btn-sm" id="product-allergens-save">שמור אלרגנים</button>
      </div>
    </details>`;

  const shelfSection = `
    ${profileSectionHead('shelf', 'חיי מדף ואחסון', shelfSummary)}
      <div class="haccp-form-row product-shelf-storage-row" style="display:flex;flex-wrap:wrap;gap:12px;align-items:flex-end">
        <div class="form-group" style="flex:0 0 auto;min-width:110px">
          <label for="product-detail-shelf-value">חיי מדף</label>
          <input type="number" id="product-detail-shelf-value" min="1" max="9999" step="1"
            inputmode="numeric" placeholder="מספר"
            value="${shelfResolved.value != null ? escapeHtml(String(shelfResolved.value)) : ''}">
        </div>
        <div class="form-group" style="flex:1;min-width:140px">
          <label for="product-detail-shelf-unit">יחידה</label>
          <select id="product-detail-shelf-unit">
            <option value="">בחר יחידה…</option>
            ${PRODUCT_SHELF_LIFE_UNITS.map((u) => `
              <option value="${u.id}"${shelfResolved.unit === u.id ? ' selected' : ''}>${escapeHtml(u.label)}</option>`).join('')}
          </select>
        </div>
        <div class="form-group" style="flex:1;min-width:180px">
          <label for="product-detail-storage">תנאי אחסון</label>
          <select id="product-detail-storage">
            <option value="">בחר תנאי אחסון…</option>
            ${PRODUCT_STORAGE_CONDITIONS.map((c) => `
              <option value="${c.id}"${storageResolvedId === c.id ? ' selected' : ''}>${escapeHtml(c.label)}</option>`).join('')}
          </select>
        </div>
      </div>
      <p class="form-hint" style="margin-top:6px">בחירה מרשימה — לדוגמה 5 ימים + קירור</p>
      <button type="button" class="btn btn-primary btn-sm" id="product-detail-save-shelf" style="margin-top:8px">שמור חיי מדף</button>
    </details>`;

  const missingChips = completeness.items
    .filter((item) => !item.done && PROFILE_MISSING[item.id] && !(item.id === 'weight' && !components.length))
    .map((item) => [...PROFILE_MISSING[item.id], item.required]);
  if (numbers.noCost && components.length) missingChips.push(['cost', 'עלות חומרים', true]);
  const missingHtml = missingChips.length ? `
        <div class="profile-missing"><span class="stock-sub">חסר:</span>${missingChips
    .map(([sec, label, required]) => `<button type="button" class="stock-chip${required ? ' product-chip-missing' : ''}" data-open-sec="${sec}">${label}</button>`).join('')}
        </div>` : '';

  const portionPresetsHtml = `
    ${profileSectionHead('portions', 'מנות מתכון ותזרים', portionPresets?.length ? String(portionPresets.length) : '')}
      <p class="form-hint">מנות שמוגדרות בעמדת מתכונים ומשויכות למוצר / קטגוריה / משפחה — לשימוש בתזרים ובשקילה.</p>
      ${(portionPresets || []).length
    ? `<ul class="product-portion-presets-list">
          ${portionPresets.map((p) => `
            <li>
              <strong>${escapeHtml(p.name || 'מנה')}</strong>
              <span class="form-hint">${p.weight ? `${formatDecimal(p.weight)} ${escapeHtml(p.weightUnit || 'ק"ג')}` : 'ללא משקל'}
                ${p.sourceRecipeId ? ' · מממתכון' : ''}${p.sourceRawMaterialId ? ' · מחומר גלם' : ''}</span>
            </li>`).join('')}
        </ul>`
    : '<p class="recipe-sheet-empty">אין מנות משויכות — הגדר ב«מתכונים» → מנות, או הוסף מנת הרכב למעלה</p>'}
    </details>`;

  const sellWeightSection = `
    ${profileSectionHead('sell', 'מחיר, משקל ואריזה', [numbers.noPrice ? '' : formatMoney(numbers.price), product.unitsPerCarton ? `${product.unitsPerCarton} בקרטון` : ''].filter(Boolean).join(' · '))}
      ${productPriceUnitFieldsHTML(product)}
      <div class="haccp-form-row" style="display:flex;gap:8px;margin-top:8px">
        <div class="form-group" style="flex:1;min-width:0">
          <label for="product-detail-units-carton">יח׳ בקרטון</label>
          <input type="number" id="product-detail-units-carton" min="0" step="1"
            value="${product.unitsPerCarton || ''}" placeholder="אין">
        </div>
        <div class="form-group" style="flex:1;min-width:0">
          <label for="product-detail-trolley-bake">עגלת אפייה</label>
          <input type="number" id="product-detail-trolley-bake" inputmode="numeric" min="0" step="1"
            value="${product.trolleyBakeUnits || ''}" placeholder="אין">
        </div>
        <div class="form-group" style="flex:1;min-width:0">
          <label for="product-detail-trolley-frozen">עגלת קפוא</label>
          <input type="number" id="product-detail-trolley-frozen" inputmode="numeric" min="0" step="1"
            value="${product.trolleyFrozenUnits || ''}" placeholder="אין">
        </div>
      </div>
      <button type="button" class="btn btn-primary btn-sm" id="product-detail-save-sell" style="margin-top:10px">שמור מחיר, משקל ועגלות</button>
      ${productPackagingEditorHTML(product, packMats, packSupMap, packProductGroups)}
      <p class="form-hint" style="margin-top:8px">עלויות נוספות — ב«עריכת פרטים» בתחתית.</p>
    </details>`;

  const recipeOptions = availableRecipes.length
    ? availableRecipes.map((r) => `<option value="${r.id}">${escapeHtml(r.name)}</option>`).join('')
    : '<option value="" disabled>— אין מתכונים זמינים —</option>';

  const portionOptions = availablePortions.length
    ? availablePortions.map((m) => {
      const defaultG = portionMaterialDefaultWeightGrams(m);
      const labelG = defaultG > 0 ? `${Math.round(defaultG)} גרם` : '';
      return `<option value="${m.id}" data-weight-grams="${defaultG || ''}">${escapeHtml(m.name)}${labelG ? ` (${labelG})` : ''}</option>`;
    }).join('')
    : '<option value="" disabled>— אין מנות מחומרי גלם —</option>';

  const directProfileId = bakingProfileLink?.source === 'product' ? bakingProfile?.id : null;
  const inheritedHint = bakingProfile && bakingProfileLink?.source !== 'product'
    ? (bakingProfileLink.source === 'category'
      ? `יורש מקטגוריה ${bakingProfileLink.scopeName || ''}`
      : `יורש מקבוצה ${bakingProfileLink.scopeName || ''}`)
    : '';

  const productBakingHtml = bakingProfile
    ? `<div class="product-baking-profile">
        <strong>${escapeHtml(bakingProfile.name)}</strong>
        <span class="product-baking-params">${escapeHtml(formatRecipeBakingParamsLine({ bakingProfileId: bakingProfile.id, hasBaking: true }, bakingProfile))}</span>
        ${inheritedHint ? `<span class="form-hint product-baking-inherited">${escapeHtml(inheritedHint)}</span>` : ''}
      </div>`
    : '<p class="recipe-sheet-empty">לא שויך פרופיל אפייה למוצר</p>';

  const profileOptions = bakingProfiles.map((p) =>
    `<option value="${p.id}" ${directProfileId === p.id ? 'selected' : ''}>${escapeHtml(p.name)}</option>`,
  ).join('');

  const recipeCompsForBaking = components.filter((c) => c.kind !== 'portion');
  const componentBakingRows = recipeCompsForBaking.length
    ? recipeCompsForBaking.map((comp) => {
      const baking = resolveRecipeBaking(comp.recipe, profileMap);
      const line = formatRecipeBakingParamsLine(comp.recipe, profileMap);
      if (!baking.hasBaking && !line) return '';
      return `<li><strong>${escapeHtml(comp.recipe?.name || '')}</strong>${line ? `: ${escapeHtml(line)}` : ''}${baking.bakeOvenType ? ` · ${escapeHtml(getRecipeOvenLabel(baking.bakeOvenType))}` : ''}</li>`;
    }).filter(Boolean).join('')
    : '';

  const marginHtml = numbers.profit != null
    ? `<span class="product-detail-margin ${numbers.profit >= 0 ? 'positive' : 'negative'}">רווח: ${formatMoney(numbers.profit)}</span>`
    : '';

  const rawSource = detail.currentCosts.rawMaterialsCostSource || 'recipes';
  const rawSourceLabel = rawSource === 'recipes' ? 'מהמתכונים' : 'ידני';
  const rawCostActions = rawSource === 'recipes'
    ? `<button type="button" class="btn btn-secondary btn-sm" id="product-switch-manual-cost" style="margin-top:10px">בטל — עבור להזנה ידנית</button>`
    : `<button type="button" class="btn btn-primary btn-sm" id="product-apply-recommended-cost" style="margin-top:10px">הפעל עלות מהמתכונים</button>`;

  const linkedFlowIds = new Set(linkedFlows.map((row) => Number(row.flow.id)).filter(Boolean));
  const flowCheckboxes = candidateFlows.length
    ? candidateFlows.map((f) => `
        <label class="product-flow-link-item">
          <input type="checkbox" class="product-flow-link-cb" value="${f.id}" ${linkedFlowIds.has(f.id) ? 'checked' : ''}>
          <span class="product-flow-link-name">${escapeHtml(f.name)}${f.isDefault ? ' ★' : ''}</span>
          <span class="product-flow-link-meta">${escapeHtml(f.targetLabel || '')} · ${f.stepCount || 0} שלבים</span>
        </label>`).join('')
    : '<p class="recipe-sheet-empty">אין תזרימים — הגדר ב«תהליך יצור» → הגדרת תזרימים</p>';

  return `
    <article class="product-detail-sheet">
      <header class="profile-head">
        <h1 class="recipe-sheet-title">${escapeHtml(product.name)}</h1>
        <p class="stock-sub">${category ? escapeHtml(category.name) : ''}${product.active ? '' : ' · לא פעיל'}</p>
        <div class="profile-nums">
          <div><span class="stock-sub">מחיר${numbers.perKg ? ' לק״ג' : ''}</span><strong>${numbers.noPrice ? '—' : formatMoney(numbers.price)}</strong></div>
          <div><span class="stock-sub">עלות</span><strong>${numbers.cost > 0 ? formatMoney(numbers.cost) : '—'}</strong></div>
          <div><span class="stock-sub">רווח</span><strong class="${numbers.profit == null ? '' : numbers.profit < 0 ? 'stock-out' : 'stock-in'}">${numbers.profit == null ? '—' : formatMoney(numbers.profit)}</strong></div>
        </div>
        ${missingHtml}
      </header>

      ${sellWeightSection}

      ${profileSectionHead('composition', 'הרכב המוצר', components.length ? `${components.length} רכיבים${totalWeightGrams > 0 ? ` · ${totalWeightText}` : ''}` : '')}
        ${linkedRecipesChips}
        <div class="product-composition-list">${compositionRows}</div>
        ${linkedPickList}
        <details class="product-composition-other-add">
          <summary>הוסף מתכון/מנה אחרים (לא מהרשימה המשויכת)</summary>
          <div class="product-composition-add" style="margin-top:8px">
            <select id="product-add-recipe-select" class="product-add-recipe-select">
              <option value="">— בחר מתכון —</option>
              ${recipeOptions}
            </select>
            <label class="product-composition-weight">
              <input type="number" id="product-add-recipe-qty" min="0.001" step="any" placeholder="כמות">
              ${compositionUnitSelectHTML('g', 'product-add-recipe-unit')}
            </label>
            <button type="button" class="btn btn-secondary btn-sm" id="product-add-recipe-btn">+ הוסף מתכון</button>
          </div>
          <div class="product-composition-add product-composition-add--portion">
            <select id="product-add-portion-select" class="product-add-recipe-select">
              <option value="">— בחר מנה —</option>
              ${portionOptions}
            </select>
            <label class="product-composition-weight product-add-portion-weight">
              <input type="number" id="product-add-portion-weight" min="0.001" step="any" placeholder="כמות">
              ${compositionUnitSelectHTML('g', 'product-add-portion-unit')}
            </label>
            <button type="button" class="btn btn-secondary btn-sm" id="product-add-portion-btn">+ הוסף מנה</button>
          </div>
        </details>
        <p class="form-hint" style="margin-top:8px">כמות נשמרת בגרמים · ברירת מחדל להזנה: גרם · לחץ על שם מתכון לפתיחה</p>
      </details>

      ${portionPresetsHtml}

      ${profileSectionHead('prep', 'הוראות הכנה', prep.guide ? (prep.steps.length === 1 ? 'שלב אחד' : `${prep.steps.length || 'בלי'} שלבים`) : '')}
        ${profilePrepHTML(prep)}
      </details>

      ${profileSectionHead('baking', 'אפייה', bakingProfile?.name)}
        <div class="product-baking-product">
          <label for="product-baking-profile-select">פרופיל אפייה למוצר</label>
          <select id="product-baking-profile-select">
            <option value="">— ללא —</option>
            ${profileOptions}
          </select>
        </div>
        ${productBakingHtml}
        ${componentBakingRows ? `<div class="product-baking-recipes"><p class="product-detail-subtitle">מתכוני הרכב:</p><ul>${componentBakingRows}</ul></div>` : ''}
        <div class="product-baking-actions">
          <button type="button" class="btn btn-secondary btn-sm" id="product-share-baking" ${bakingProfile ? '' : 'disabled'}>
            📤 שתף / הדפס אפייה למוצר
          </button>
        </div>
      </details>

      ${profileSectionHead('machines', 'מכונות', '')}
        <div id="product-machines-host"></div>
      </details>

      ${profileSectionHead('flows', 'תזרים ייצור', linkedFlows.map((row) => row.flow.name).join(' · '))}
        <p class="form-hint product-detail-subtitle">שיוך ישיר גובר על תזרים לפי קטגוריה. ניתן לשייך כמה תזרימים למוצר.</p>
        <div class="product-flow-links-list">${flowCheckboxes}</div>
        <button type="button" class="btn btn-primary btn-sm" id="product-save-flow-links" style="margin-top:10px">שמור שיוך תזרימים</button>
      </details>

      ${profileSectionHead('cost', 'עלות ורווח', numbers.cost > 0 ? formatMoney(numbers.cost) : '')}
        <div class="product-pricing-grid">
          <div class="product-pricing-row highlight">
            <span>עלות מומלצת (ספק)${detail.usesKg ? ' לק״ג' : ''}</span>
            <strong>${formatMoney(detail.recommendedCost)}</strong>
          </div>
          ${detail.usesKg ? `
          <div class="product-pricing-row">
            <span>ליחידה שלמה (${formatKgWeight(totalWeightGrams / 1000)})</span>
            <span>${formatMoney(detail.unitCost)}</span>
          </div>` : ''}
          <div class="product-pricing-row">
            <span>עלות מלאה (כל המחירים)</span>
            <span>${formatMoney(detail.fullCost)}</span>
          </div>
          <div class="product-pricing-row">
            <span>חומרי גלם (נוכחי) <span class="product-cost-source-badge">${rawSourceLabel}</span></span>
            <span>${formatMoney(detail.currentCosts.rawMaterialsCost)}</span>
          </div>
          <div class="product-pricing-row">
            <span>אריזה${detail.usesKg ? ' לק״ג' : ''}${sanitizePackagingItems(product.packagingItems).length ? ` · ${sanitizePackagingItems(product.packagingItems).length} פריטים` : (packagingMaterial ? ` · ${escapeHtml(packagingMaterial.name)}` : '')}</span>
            <span>${formatMoney(detail.currentCosts.packagingCost)}</span>
          </div>
          ${packagingMaterial ? `
          <div class="product-pricing-row">
            <span>אריזה מספקים</span>
            <span>${escapeHtml(packagingMaterial.name)}${packagingSupplierName ? ` · ${escapeHtml(packagingSupplierName)}` : ''}</span>
          </div>` : ''}
          <div class="product-pricing-row">
            <span>עלויות נוספות</span>
            <span>${formatMoney(detail.currentCosts.additionalCosts)}</span>
          </div>
          <div class="product-pricing-row">
            <span>סה״כ עלות</span>
            <span>${formatMoney(detail.currentCosts.totalCost)}</span>
          </div>
          <p class="form-hint" style="margin:6px 0 0">סה״כ עלות = חומרי גלם + אריזה + נוספות · מחיר ללקוח נשמר בסעיף «מחיר ומשקל»</p>
          ${detail.currentCosts.unitPrice > 0 ? `
          <div class="product-pricing-row">
            <span>מחיר ללקוח</span>
            <span>${formatMoney(detail.currentCosts.unitPrice)}</span>
          </div>` : ''}
        </div>
        ${marginHtml}
        ${rawCostActions}
        ${priceHistoryHTML(product)}
      </details>
      ${allergensSection}
      ${shelfSection}
    </article>`;
}

async function openLinkedRecipe(recipeId) {
  const id = Number(recipeId);
  if (!id) return;
  try {
    const { requestOpenRecipe } = await import('./recipes.js?v=809');
    const { navigateToWorkspace } = await import('../app.js?v=809');
    requestOpenRecipe(id);
    closeModal();
    await navigateToWorkspace('recipes', 'recipes');
  } catch (err) {
    showToast(err.message || 'לא ניתן לפתוח מתכון');
  }
}

function openProductSection(key) {
  const sec = key && document.querySelector(`.modal-product-detail details[data-sec="${key}"]`);
  if (sec) { sec.open = true; sec.scrollIntoView({ block: 'start' }); }
}

/** 📄 כל הפרטים של מוצר בדף אחד. לקריאה בלבד — «ערוך» פותח את המקום שבו הנתון נרשם */
async function openProductSheet(container, productId) {
  const data = await loadProductSheet(productId);
  const numbers = productNumbers({ ...data.detail.product, rawMaterialsCost: data.detail.currentCosts.rawMaterialsCost });
  openModal({
    title: '',
    modalClass: 'modal-product-detail',
    bodyHTML: productSheetHTML(data, numbers),
    footerHTML: `
      <button type="button" class="btn btn-secondary modal-cancel">סגור</button>
      <button type="button" class="btn btn-primary" id="product-sheet-print">🖨 הדפס למטבח</button>`,
  });
  const body = document.getElementById('modal-body');
  body.scrollTop = 0;
  document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);
  document.getElementById('product-sheet-print')?.addEventListener('click', () => {
    if (!printHtmlInFrame(buildProductSheetPrintHtml(data))) showToast('לא ניתן להדפיס');
  });
  body.querySelectorAll('.ps-edit').forEach((btn) => btn.addEventListener('click', async () => {
    if (btn.dataset.recipeId) {
      openLinkedRecipe(btn.dataset.recipeId);
      return;
    }
    try {
      if (btn.dataset.sec === 'guide') {
        await openProductPrep(productId, { onDone: () => openProductSheet(container, productId).catch((err) => showToast(err.message || 'שגיאה')) });
        return;
      }
      await openProductDetailModal(container, productId);
      openProductSection(btn.dataset.sec);
    } catch (err) { showToast(err.message || 'שגיאה'); }
  }));
}

async function openProductDetailModal(container, rawProductId) {
  const productId = Number(rawProductId) || rawProductId; // מגיע מ-data-* כטקסט
  let detail;
  let allRecipes = [];
  let portionMaterials = [];
  let bakingProfiles = [];
  let profileMap = new Map();
  let packagingMaterial = null;
  let packagingSupplierName = '';
  let packagingMats = [];
  let packagingSupMap = new Map();
  let packagingProductGroups = [];
  let portionPresets = [];
  let prep;

  let linkedFlows = [];
  let candidateFlows = [];

  async function loadContext() {
    const [d, layout, profiles, linked, candidates, packMats, suppliers, materials, presets, prepData] = await Promise.all([
      getProductDetail(productId),
      getRecipesCatalogLayout(),
      getBakingProfiles(),
      getLinkedFlowsForProduct(productId),
      getCandidateFlowsForProduct(productId),
      getPackagingMaterials(),
      getSuppliers(),
      getRawMaterials(),
      getPortionPresetsForProduct(productId),
      loadProductPrep(productId),
    ]);
    prep = prepData;
    detail = d;
    linkedFlows = linked;
    candidateFlows = candidates;
    portionPresets = presets || [];
    bakingProfiles = profiles;
    profileMap = new Map(profiles.map((p) => [p.id, p]));
    const mid = Number(d?.product?.packagingMaterialId);
    packagingMaterial = mid ? (packMats.find((m) => m.id === mid) || null) : null;
    packagingMats = packMats || [];
    packagingSupMap = new Map((suppliers || []).map((s) => [Number(s.id), s.name]));
    packagingProductGroups = await listProductsByCategoryForPackaging();
    packagingSupplierName = packagingMaterial?.supplierId
      ? (suppliers.find((s) => s.id === packagingMaterial.supplierId)?.name || '')
      : '';
    allRecipes = [];
    for (const group of layout.groups) {
      for (const cat of group.categories) {
        for (const r of cat.recipes) allRecipes.push(r);
      }
    }
    allRecipes.sort((a, b) => compareRecipesByCatalog(a, b));
    portionMaterials = (materials || [])
      .filter((m) => m.isPortion)
      .sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'he'));
  }

  const detailOpts = () => ({
    allRecipes, portionMaterials, bakingProfiles, profileMap, linkedFlows, candidateFlows,
    packagingMaterial, packagingSupplierName, portionPresets,
    packMats: packagingMats, packSupMap: packagingSupMap, packProductGroups: packagingProductGroups, prep,
  });

  async function refreshModal({ keepTyped = true } = {}) {
    await loadContext();
    const body = document.getElementById('modal-body');
    const typed = keepTyped ? readTypedProfileFields(body) : null;
    const openSecs = [...(body?.querySelectorAll('details[data-sec][open]') || [])].map((el) => el.dataset.sec);
    if (body) body.innerHTML = buildProductDetailHTML(detail, detailOpts());
    openSecs.forEach((sec) => { const el = body.querySelector(`details[data-sec="${sec}"]`); if (el) el.open = true; });
    restoreTypedProfileFields(body, typed);
    bindProductDetailModalEvents(container, productId, refreshModal);
  }

  await loadContext();

  const refreshListAfterClose = () => {
    renderProducts(container);
  };

  openModal({
    title: '',
    modalClass: 'modal-product-detail',
    bodyHTML: buildProductDetailHTML(detail, detailOpts()),
    footerHTML: `
      <button type="button" class="btn btn-secondary modal-cancel">סגור</button>
      <button type="button" class="btn btn-secondary" id="product-detail-sheet">📄 כל הפרטים</button>
      <button type="button" class="btn btn-primary" id="product-detail-edit">עריכת פרטים</button>`,
  });

  document.querySelector('.modal-cancel')?.addEventListener('click', () => {
    closeModal();
    refreshListAfterClose();
  });
  document.getElementById('product-detail-sheet')?.addEventListener('click', () => {
    openProductSheet(container, productId).catch((err) => showToast(err.message || 'שגיאה'));
  });
  document.getElementById('product-detail-edit')?.addEventListener('click', async () => {
    closeModal();
    refreshListAfterClose();
    const p = await getProduct(productId);
    if (p) showProductForm(container, { ...p });
  });

  bindProductDetailModalEvents(container, productId, refreshModal);
}

const PROFILE_FIELD_IDS = [
  'prod-price', 'prod-unit-weight', 'product-detail-units-carton',
  'product-detail-trolley-bake', 'product-detail-trolley-frozen',
  'product-detail-shelf-value', 'product-detail-shelf-unit', 'product-detail-storage',
];

/** שדות מחיר / משקל / קרטון / חיי מדף שהוקלדו ועוד לא נשמרו — כדי שרענון החלון לא ימחק אותם. */
function readTypedProfileFields(body) {
  if (!body) return null;
  const values = {};
  for (const id of PROFILE_FIELD_IDS) {
    const el = body.querySelector(`#${id}`);
    if (!el) continue;
    const initial = el.tagName === 'SELECT'
      ? ([...el.options].find((o) => o.defaultSelected)?.value || '')
      : el.defaultValue;
    if (el.value !== initial) values[id] = el.value;
  }
  const unit = body.querySelector('input[name="prod-price-unit"]:checked');
  return { values, priceUnit: unit && !unit.defaultChecked ? unit.value : null, priceMode: readPriceMode(body) };
}

function restoreTypedProfileFields(body, typed) {
  if (!body || !typed) return;
  for (const [id, value] of Object.entries(typed.values)) {
    const el = body.querySelector(`#${id}`);
    if (el) el.value = value;
  }
  if (typed.priceUnit) {
    const radio = body.querySelector(`input[name="prod-price-unit"][value="${typed.priceUnit}"]`);
    if (radio) radio.checked = true;
  }
  if (typed.priceMode === PRICE_CHANGE_FIX) body.dataset.priceMode = PRICE_CHANGE_FIX;
}

/**
 * שמירה אחת לשני הסעיפים (מחיר·משקל·קרטון + חיי מדף·אחסון): כל אחד מהכפתורים שומר הכל,
 * כדי שערך שהוקלד בסעיף השני לא יאבד כשהחלון מתרענן.
 */
function readProductProfilePatch(body) {
  const val = (id) => body.querySelector(`#${id}`)?.value ?? '';
  const priceUnit = body.querySelector('input[name="prod-price-unit"]:checked')?.value || 'unit';
  const shelfLifeValue = val('product-detail-shelf-value');
  const shelfLifeUnit = val('product-detail-shelf-unit');
  const shelfLife = formatProductShelfLife(shelfLifeValue, shelfLifeUnit);
  if (shelfLifeValue && !shelfLife) {
    throw new Error('חיי מדף: יש לבחור מספר וגם יחידה (ימים / חודשים / שנים)');
  }
  const storageConditionId = val('product-detail-storage');
  return {
    priceUnit,
    unitPrice: val('prod-price') || 0,
    unitWeightKg: priceUnit === 'kg' ? null : val('prod-unit-weight'),
    unitsPerCarton: val('product-detail-units-carton') || null,
    trolleyBakeUnits: val('product-detail-trolley-bake') || null,
    trolleyFrozenUnits: val('product-detail-trolley-frozen') || null,
    shelfLife,
    shelfLifeValue: shelfLife ? Number(shelfLifeValue) : null,
    shelfLifeUnit: shelfLife ? shelfLifeUnit : '',
    storageConditions: productStorageConditionLabel(storageConditionId),
    storageConditionId,
  };
}

function bindProductDetailModalEvents(container, productId, refreshModal) {
  const profile = document.getElementById('modal-body');
  bindPullButtons(profile, productId, refreshModal);
  profile.querySelectorAll('[data-sec="prep"] .pg-step-open, [data-prep-edit]').forEach((btn) => btn.addEventListener('click', () => {
    const typed = readTypedProfileFields(profile); // מה שהוקלד ועוד לא נשמר חוזר יחד עם הפרופיל
    const back = async () => {
      await openProductDetailModal(container, productId);
      restoreTypedProfileFields(document.getElementById('modal-body'), typed);
      openProductSection('prep');
    };
    openProductPrep(productId, { stepId: btn.dataset.id, onDone: () => back().catch((err) => showToast(err.message || 'שגיאה')) })
      .catch((err) => showToast(err.message || 'שגיאה'));
  }));
  const machinesHost = document.getElementById('product-machines-host');
  const showMachinesCount = () => {
    const n = machinesHost?.querySelectorAll('.machine-item').length;
    const val = machinesHost?.closest('details')?.querySelector('.profile-val');
    if (val) val.textContent = n ? String(n) : 'אין עדיין';
  };
  if (machinesHost) new MutationObserver(showMachinesCount).observe(machinesHost, { childList: true });
  renderMachineSection(machinesHost, { targetType: 'product', id: productId })
    .catch((err) => showToast(err.message || 'שגיאה'));
  document.querySelectorAll('[data-open-sec]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const sec = document.querySelector(`.modal-product-detail details[data-sec="${btn.dataset.openSec}"]`);
      if (!sec) return;
      sec.open = true;
      sec.scrollIntoView({ block: 'start' });
    });
  });

  async function afterCompositionChange() {
    await syncProductCostIfRecipesMode(productId);
    await refreshModal();
    renderProducts(container);
  }

  document.querySelectorAll('.product-comp-weight-input').forEach((input) => {
    const saveWeight = async () => {
      const id = Number(input.dataset.id);
      const kind = input.dataset.kind || 'recipe';
      const unit = input.closest('.product-composition-weight')
        ?.querySelector('.product-comp-weight-unit')?.value || 'g';
      const grams = parseCompositionQtyInput(input.value, unit);
      try {
        if (kind === 'portion') {
          await updateProductPortionComponent(id, { weightGrams: grams });
        } else {
          await updateProductRecipeComponent(id, { weightGrams: grams });
        }
        await afterCompositionChange();
      } catch (err) {
        showToast(err.message || 'שגיאה');
      }
    };
    input.addEventListener('change', saveWeight);
  });

  document.querySelectorAll('.product-comp-weight-unit').forEach((sel) => {
    sel.addEventListener('change', () => {
      const wrap = sel.closest('.product-composition-weight');
      const input = wrap?.querySelector('.product-comp-weight-input');
      if (!input) return;
      const prevUnit = sel.dataset.prevUnit || 'g';
      const grams = parseCompositionQtyInput(input.value, prevUnit);
      sel.dataset.prevUnit = sel.value;
      if (grams != null) input.value = gramsToQtyInput(grams, sel.value);
    });
    sel.dataset.prevUnit = sel.value || 'g';
  });

  document.querySelectorAll('.product-comp-remove').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        const kind = btn.dataset.kind || 'recipe';
        if (kind === 'portion') {
          await deleteProductPortionComponent(Number(btn.dataset.id));
        } else {
          await deleteProductRecipeComponent(Number(btn.dataset.id));
        }
        showToast('הוסר');
        await afterCompositionChange();
      } catch (err) {
        showToast(err.message || 'שגיאה');
      }
    });
  });

  document.querySelectorAll('.product-comp-pick-unit').forEach((sel) => {
    sel.addEventListener('change', () => {
      const row = sel.closest('.product-comp-pick-row');
      const input = row?.querySelector('.product-comp-pick-qty');
      if (!input) return;
      const prevUnit = sel.dataset.prevUnit || 'g';
      const grams = parseCompositionQtyInput(input.value, prevUnit)
        ?? (Number(row?.dataset.defaultGrams) > 0 ? Number(row.dataset.defaultGrams) : null);
      sel.dataset.prevUnit = sel.value;
      if (grams != null) input.value = gramsToQtyInput(grams, sel.value);
    });
    sel.dataset.prevUnit = sel.value || 'g';
  });

  document.getElementById('product-comp-pick-add')?.addEventListener('click', async () => {
    const rows = [...document.querySelectorAll('.product-comp-pick-row')].filter((row) => (
      row.querySelector('.product-comp-pick-cb')?.checked
    ));
    if (!rows.length) {
      showToast('סמן לפחות מתכון או מנה');
      return;
    }
    const btn = document.getElementById('product-comp-pick-add');
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'מוסיף...';
    }
    let added = 0;
    try {
      for (const row of rows) {
        const kind = row.dataset.kind;
        const unit = row.querySelector('.product-comp-pick-unit')?.value || 'g';
        let grams = parseCompositionQtyInput(row.querySelector('.product-comp-pick-qty')?.value, unit);
        if (grams == null && Number(row.dataset.defaultGrams) > 0) {
          grams = Number(row.dataset.defaultGrams);
        }
        if (kind === 'portion') {
          const rawMaterialId = Number(row.dataset.materialId);
          if (!rawMaterialId) continue;
          await addProductPortionComponent({
            productId,
            rawMaterialId,
            weightGrams: grams,
          });
          added += 1;
        } else {
          const recipeId = Number(row.dataset.recipeId);
          if (!recipeId) continue;
          await addProductRecipeComponent({
            productId,
            recipeId,
            weightGrams: grams,
          });
          added += 1;
        }
      }
      showToast(added ? `נוספו ${added} להרכב ✓` : 'לא נוסף כלום');
      await afterCompositionChange();
    } catch (err) {
      showToast(err.message || 'שגיאה');
      if (btn) {
        btn.disabled = false;
        btn.textContent = '+ הוסף מסומנים להרכב';
      }
    }
  });

  document.getElementById('product-add-recipe-btn')?.addEventListener('click', async () => {
    const sel = document.getElementById('product-add-recipe-select');
    const recipeId = Number(sel?.value);
    if (!recipeId) return showToast('בחר מתכון');
    const unit = document.querySelector('.product-add-recipe-unit')?.value || 'g';
    const grams = parseCompositionQtyInput(document.getElementById('product-add-recipe-qty')?.value, unit);
    try {
      await addProductRecipeComponent({ productId, recipeId, weightGrams: grams });
      showToast('נוסף');
      await afterCompositionChange();
    } catch (err) {
      showToast(err.message || 'שגיאה');
    }
  });

  const portionSelect = document.getElementById('product-add-portion-select');
  const portionWeightInput = document.getElementById('product-add-portion-weight');
  const portionUnitSel = document.querySelector('.product-add-portion-unit');
  const syncPortionWeightPlaceholder = () => {
    if (!portionSelect || !portionWeightInput) return;
    const opt = portionSelect.selectedOptions?.[0];
    const grams = Number(opt?.dataset?.weightGrams) || 0;
    const unit = portionUnitSel?.value || 'g';
    if (!portionWeightInput.value && grams > 0) {
      portionWeightInput.value = gramsToQtyInput(grams, unit);
    }
    portionWeightInput.placeholder = grams > 0 ? gramsToQtyInput(grams, unit) : 'כמות';
  };
  portionSelect?.addEventListener('change', () => {
    if (portionWeightInput) portionWeightInput.value = '';
    syncPortionWeightPlaceholder();
  });
  portionUnitSel?.addEventListener('change', () => {
    const prev = portionUnitSel.dataset.prevUnit || 'g';
    const grams = parseCompositionQtyInput(portionWeightInput?.value, prev);
    portionUnitSel.dataset.prevUnit = portionUnitSel.value;
    if (grams != null && portionWeightInput) {
      portionWeightInput.value = gramsToQtyInput(grams, portionUnitSel.value);
    } else {
      syncPortionWeightPlaceholder();
    }
  });
  if (portionUnitSel) portionUnitSel.dataset.prevUnit = portionUnitSel.value || 'g';
  syncPortionWeightPlaceholder();

  document.getElementById('product-add-portion-btn')?.addEventListener('click', async () => {
    const materialId = Number(portionSelect?.value);
    if (!materialId) return showToast('בחר מנה');
    const unit = portionUnitSel?.value || 'g';
    const grams = parseCompositionQtyInput(portionWeightInput?.value, unit);
    try {
      await addProductPortionComponent({
        productId,
        rawMaterialId: materialId,
        weightGrams: grams,
      });
      showToast('מנה נוספה');
      await afterCompositionChange();
    } catch (err) {
      showToast(err.message || 'שגיאה');
    }
  });

  document.getElementById('product-baking-profile-select')?.addEventListener('change', async (e) => {
    const val = e.target.value;
    try {
      const link = await getProductBakingProfileLink(productId);
      if (val) {
        if (link?.source === 'product' && Number(link.bakingProfileId) !== Number(val)) {
          await unlinkProductFromBakingProfile(link.bakingProfileId, productId);
        }
        await linkProductToBakingProfile(Number(val), productId);
      } else if (link?.source === 'product') {
        await unlinkProductFromBakingProfile(link.bakingProfileId, productId);
      }
      await refreshModal();
    } catch (err) {
      showToast(err.message || 'שגיאה');
    }
  });

  document.getElementById('product-save-flow-links')?.addEventListener('click', async () => {
    const flowIds = [...document.querySelectorAll('.product-flow-link-cb:checked')].map((cb) => Number(cb.value));
    try {
      await setProductFlowLinks(productId, flowIds);
      showToast('שיוך תזרימים נשמר ✓');
      await refreshModal();
    } catch (err) {
      showToast(err.message || 'שגיאה');
    }
  });

  document.getElementById('product-apply-recommended-cost')?.addEventListener('click', async () => {
    try {
      const cost = await syncProductCostFromComposition(productId, { setSource: true });
      showToast(`עלות חומרי גלם עודכנה ל-${formatMoney(cost)} (מהמתכונים)`);
      await refreshModal();
      renderProducts(container);
    } catch (err) {
      showToast(err.message || 'שגיאה');
    }
  });

  document.getElementById('product-switch-manual-cost')?.addEventListener('click', async () => {
    try {
      await updateProduct(productId, { rawMaterialsCostSource: 'manual' });
      showToast('עלות חומרי גלם: הזנה ידנית (בוטל חישוב ממתכונים)');
      await refreshModal();
      renderProducts(container);
    } catch (err) {
      showToast(err.message || 'שגיאה');
    }
  });

  bindProductPriceUnitFields();
  bindPriceWhen(document.getElementById('modal-body'), () => getProduct(productId));
  bindPriceHistoryList(productId, refreshModal, container);
  bindProductPackagingEditor(container, productId, refreshModal);

  const saveProfile = async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      const patch = readProductProfilePatch(document.getElementById('modal-body'));
      await updateProduct(productId, patch, { priceMode: readPriceMode(document.getElementById('modal-body')) });
      showToast('נשמר: מחיר, אריזה, חיי מדף ואחסון ✓');
      await refreshModal({ keepTyped: false });
      renderProducts(container);
    } catch (err) {
      showToast(err.message || 'שגיאה');
      btn.disabled = false;
    }
  };
  document.getElementById('product-detail-save-sell')?.addEventListener('click', saveProfile);
  document.getElementById('product-detail-save-shelf')?.addEventListener('click', saveProfile);


  document.querySelectorAll('.product-open-recipe').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      openLinkedRecipe(btn.dataset.recipeId);
    });
  });

  document.getElementById('product-share-baking')?.addEventListener('click', async () => {
    try {
      const { shareBakingForProduct } = await import('./recipes.js?v=809');
      const method = await shareBakingForProduct(productId);
      if (method === 'cancelled') return;
      if (method === 'share') showToast('נפתח Share — אפשר לשלוח או להדפיס');
      else showToast('הקובץ הורד');
    } catch (err) {
      showToast(err.message || 'שגיאה בשיתוף אפייה');
    }
  });

  const syncAllergenChecksDisabled = () => {
    const mode = document.querySelector('input[name="product-allergens-mode"]:checked')?.value || 'auto';
    document.querySelectorAll('.product-allergen-cb').forEach((cb) => {
      cb.disabled = mode === 'auto';
    });
  };
  document.querySelectorAll('input[name="product-allergens-mode"]').forEach((radio) => {
    radio.addEventListener('change', syncAllergenChecksDisabled);
  });

  document.getElementById('product-allergens-recompute')?.addEventListener('click', async () => {
    try {
      const { computeProductAllergensFromComposition } = await import('../kitchen-db.js?v=809');
      const computed = await computeProductAllergensFromComposition(productId);
      const ids = new Set(sanitizeProductAllergenIds(computed.allergenIds));
      document.querySelectorAll('.product-allergen-cb').forEach((cb) => {
        cb.checked = ids.has(cb.value);
      });
      const autoRadio = document.querySelector('input[name="product-allergens-mode"][value="auto"]');
      if (autoRadio) autoRadio.checked = true;
      syncAllergenChecksDisabled();
      showToast(ids.size ? `זוהו ${ids.size} אלרגנים מהרכב` : 'לא זוהו אלרגנים מהרכב');
    } catch (err) {
      showToast(err.message || 'שגיאה בחישוב אלרגנים');
    }
  });

  document.getElementById('product-allergens-review')?.addEventListener('click', async () => {
    try {
      await (await import('./material-allergens-ui.js?v=809')).openMaterialAllergenReview({ onClose: () => openProductDetailModal(container, productId).then(() => openProductSection('allergens')) });
    } catch (err) {
      showToast(err.message || 'שגיאה');
    }
  });

  document.getElementById('product-allergens-to-auto')?.addEventListener('click', async (e) => {
    e.currentTarget.disabled = true;
    try {
      const { computeProductAllergensFromComposition } = await import('../kitchen-db.js?v=809');
      const computed = await computeProductAllergensFromComposition(productId);
      await updateProduct(productId, { allergens: sanitizeProductAllergenIds(computed.allergenIds), allergensMode: 'auto' });
      showToast('האלרגנים מחושבים עכשיו מחומרי הגלם ✓');
      await refreshModal();
      renderProducts(container);
    } catch (err) {
      showToast(err.message || 'שגיאה');
    }
  });

  document.getElementById('product-allergens-save')?.addEventListener('click', async () => {
    const mode = document.querySelector('input[name="product-allergens-mode"]:checked')?.value || 'auto';
    let allergens = [...document.querySelectorAll('.product-allergen-cb:checked')].map((cb) => cb.value);
    try {
      if (mode === 'auto') {
        const { computeProductAllergensFromComposition } = await import('../kitchen-db.js?v=809');
        const computed = await computeProductAllergensFromComposition(productId);
        allergens = sanitizeProductAllergenIds(computed.allergenIds);
      } else {
        allergens = sanitizeProductAllergenIds(allergens);
      }
      await updateProduct(productId, {
        allergens,
        allergensMode: mode === 'manual' ? 'manual' : 'auto',
      });
      showToast('אלרגנים נשמרו ✓');
      await refreshModal();
      renderProducts(container);
    } catch (err) {
      showToast(err.message || 'שגיאה');
    }
  });
}

function confirmDeleteCategory(container, { id, name, productCount }) {
  openModal({
    title: 'מחיקת קטגוריה',
    bodyHTML: productCount > 0
      ? `<p style="line-height:1.6">למחוק את <strong>${escapeHtml(name)}</strong>?<br><br>יימחקו גם <strong>${productCount}</strong> מוצרים וכל רישומי הייצור שלהם.</p>`
      : `<p>למחוק את <strong>${escapeHtml(name)}</strong>?</p>`,
    footerHTML: `
      <button class="btn btn-secondary modal-cancel">ביטול</button>
      <button class="btn btn-danger" id="confirm-delete-cat">מחק</button>`,
  });

  document.querySelector('.modal-cancel').addEventListener('click', closeModal);
  document.getElementById('confirm-delete-cat').addEventListener('click', async () => {
    await deleteCategory(id, { cascade: true });
    expandedCategories.delete(id);
    saveExpandedCategories();
    closeModal();
    showToast('הקטגוריה נמחקה');
    renderProducts(container);
  });
}

async function showManualMergeModal(container) {
  const [categories, products] = await Promise.all([
    getCategories(),
    getProductsWithEntryStats(),
  ]);

  if (products.length < 2) {
    showToast('צריך לפחות 2 מוצרים לאיחוד');
    return;
  }

  sortCategoriesByCatalog(categories);
  sortByCatalog(products);
  const defaultCategoryId = categories[0]?.id || products[0].categoryId;

  function productsForCategory(catId) {
    return products.filter((p) => p.categoryId === Number(catId));
  }

  function suggestName(checkedIds) {
    const selected = products.filter((p) => checkedIds.has(p.id));
    if (!selected.length) return '';
    selected.sort((a, b) => b.totalQty - a.totalQty || b.entryCount - a.entryCount || a.name.localeCompare(b.name, 'he'));
    return selected[0].name;
  }

  function renderProductOptions(catId) {
    const list = productsForCategory(catId);
    if (!list.length) {
      return '<p class="form-hint">אין מוצרים בקטגוריה זו</p>';
    }
    return list.map((p) => `
      <label class="merge-product-option manual-merge-option">
        <input type="checkbox" class="manual-merge-check" value="${p.id}">
        <span>
          <strong>${escapeHtml(p.name)}</strong>
          <span class="merge-product-meta">${p.entryCount} רישומים · ${p.totalQty} יח'</span>
        </span>
      </label>`).join('');
  }

  openModal({
    title: 'איחוד מוצרים נבחרים',
    bodyHTML: `
      <p class="form-hint" style="margin-bottom:12px;line-height:1.5">
        בחר 2 מוצרים או יותר מאותה קטגוריה. כל רישומי הייצור יישמרו תחת מוצר אחד.
      </p>
      <div class="form-group">
        <label for="manual-merge-category">קטגוריה</label>
        <select id="manual-merge-category">
          ${categories.map((c) => `<option value="${c.id}" ${c.id === defaultCategoryId ? 'selected' : ''}>${escapeHtml(c.name)}</option>`).join('')}
        </select>
      </div>
      <div class="manual-merge-list" id="manual-merge-list">
        ${renderProductOptions(defaultCategoryId)}
      </div>
      <div class="form-group" style="margin-top:12px">
        <label for="manual-merge-name">שם המוצר המאוחד</label>
        <input type="text" id="manual-merge-name" placeholder="לדוגמה: עוגת שוקולד">
      </div>`,
    footerHTML: `
      <button class="btn btn-secondary modal-cancel">ביטול</button>
      <button class="btn btn-primary" id="confirm-manual-merge">אחד מוצרים</button>`,
  });

  const listEl = document.getElementById('manual-merge-list');
  const nameInput = document.getElementById('manual-merge-name');
  const categorySelect = document.getElementById('manual-merge-category');

  function getCheckedIds() {
    return new Set(
      [...document.querySelectorAll('.manual-merge-check:checked')].map((el) => Number(el.value))
    );
  }

  function syncNameSuggestion() {
    const ids = getCheckedIds();
    if (ids.size && !nameInput.dataset.userEdited) {
      nameInput.value = suggestName(ids);
    }
  }

  function bindListEvents() {
    listEl.querySelectorAll('.manual-merge-check').forEach((cb) => {
      cb.addEventListener('change', syncNameSuggestion);
    });
  }

  bindListEvents();

  nameInput.addEventListener('input', () => {
    nameInput.dataset.userEdited = nameInput.value.trim() ? '1' : '';
  });

  categorySelect.addEventListener('change', () => {
    listEl.innerHTML = renderProductOptions(Number(categorySelect.value));
    nameInput.value = '';
    nameInput.dataset.userEdited = '';
    bindListEvents();
  });

  document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);

  document.getElementById('confirm-manual-merge')?.addEventListener('click', async () => {
    const ids = [...getCheckedIds()];
    const name = nameInput.value.trim();
    if (ids.length < 2) {
      showToast('יש לבחור לפחות 2 מוצרים');
      return;
    }
    if (!name) {
      showToast('יש להזין שם למוצר המאוחד');
      return;
    }

    const btn = document.getElementById('confirm-manual-merge');
    btn.disabled = true;
    btn.textContent = 'מאחד...';
    try {
      const result = await mergeSelectedProducts(ids, name);
      closeModal();
      await toastAfterMerge(result);
      renderProducts(container);
    } catch (err) {
      btn.disabled = false;
      btn.textContent = 'אחד מוצרים';
      showToast(err.message || 'שגיאה באיחוד');
    }
  });
}

async function showMergeDuplicatesModal(container) {
  const groups = await findDuplicateProductGroups();

  if (!groups.length) {
    openModal({
      title: 'איחוד כפילויות',
      bodyHTML: '<p style="line-height:1.6;color:var(--text-muted)">לא נמצאו כפילויות 🎉</p>',
      footerHTML: '<button class="btn btn-primary modal-cancel">סגור</button>',
    });
    document.querySelector('.modal-cancel').addEventListener('click', closeModal);
    return;
  }

  const totalDups = groups.reduce((s, g) => s + g.products.length - 1, 0);
  const groupsHtml = groups.map((g, gi) => {
    const radios = g.products.map((p, pi) => `
      <label class="merge-product-option">
        <input type="radio" name="merge-keep-${gi}" value="${p.id}" ${pi === 0 ? 'checked' : ''}>
        <span>
          <strong>${escapeHtml(p.name)}</strong>
          <span class="merge-product-meta">${p.entryCount} רישומים · ${p.totalQty} יח'</span>
        </span>
      </label>`).join('');

    return `
      <div class="merge-group" data-group="${gi}">
        <div class="merge-group-title">${escapeHtml(g.categoryName)} · ${escapeHtml(g.name)}</div>
        <p class="form-hint">בחר איזה מוצר לשמור — השאר יאוחדו אליו:</p>
        ${radios}
      </div>`;
  }).join('');

  openModal({
    title: 'איחוד כפילויות',
    bodyHTML: `
      <p style="margin-bottom:12px;line-height:1.5">
        נמצאו <strong>${groups.length}</strong> קבוצות · <strong>${totalDups}</strong> כפילויות
      </p>
      <div class="merge-groups-list">${groupsHtml}</div>`,
    footerHTML: `
      <button class="btn btn-secondary modal-cancel">ביטול</button>
      <button class="btn btn-primary" id="merge-all-auto">אחד הכל (אוטומטי)</button>
      <button class="btn btn-primary" id="merge-selected">אחד לפי בחירה</button>`,
  });

  document.querySelector('.modal-cancel').addEventListener('click', closeModal);

  document.getElementById('merge-all-auto').addEventListener('click', async () => {
    try {
      const result = await mergeAllDuplicateProducts();
      closeModal();
      await toastAfterMerge(result);
      renderProducts(container);
    } catch (err) {
      showToast(err.message || 'שגיאה');
    }
  });

  document.getElementById('merge-selected').addEventListener('click', async () => {
    try {
      let merged = 0;
      let lastResult = null;
      for (let gi = 0; gi < groups.length; gi++) {
        const keepId = Number(document.querySelector(`input[name="merge-keep-${gi}"]:checked`)?.value);
        if (!keepId) continue;
        const others = groups[gi].products.map((p) => p.id).filter((id) => id !== keepId);
        lastResult = await mergeProducts(keepId, others);
        merged += lastResult.merged;
      }
      closeModal();
      await toastAfterMerge(lastResult || { qtyBefore: 0 });
      renderProducts(container);
    } catch (err) {
      showToast(err.message || 'שגיאה');
    }
  });
}

function showCategoryPriceModal(container, { id, name, productCount, currentPrice, priceUnit }) {
  openModal({
    title: `מחיר אחיד — ${name}`,
    bodyHTML: `
      <p class="form-hint" style="margin-bottom:12px;line-height:1.5">
        המחיר יוחל על <strong>${productCount}</strong> מוצרים בקטגוריה.
        אפשר לשנות אחר כך מחיר למוצר אחד בפרופיל שלו.
      </p>
      ${priceUnitFieldsHTML('cat', { unitPrice: currentPrice, priceUnit: priceUnit || 'unit', hintScope: 'category' })}
      ${priceWhenHTML()}`,
    footerHTML: `
      <button class="btn btn-secondary modal-cancel">ביטול</button>
      <button class="btn btn-primary" id="save-cat-price">שמור לכל המוצרים</button>`,
  });

  bindPriceUnitFields('cat', { hintScope: 'category' });
  document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);
  document.getElementById('save-cat-price')?.addEventListener('click', async () => {
    const raw = document.getElementById('cat-price').value;
    if (raw === '') return showToast('יש להזין מחיר');
    const unit = document.querySelector('input[name="cat-price-unit"]:checked')?.value || 'unit';
    try {
      const count = await setCategoryUnitPrice(id, raw, unit, { priceMode: readPriceMode(document.getElementById('modal-body')) });
      closeModal();
      showToast(`מחיר עודכן ל-${count} מוצרים ✓`);
      renderProducts(container);
    } catch (err) {
      showToast(err.message || 'שגיאה');
    }
  });
}

function showGroupForm(container, existing) {
  Promise.all([getProductsCatalogLayout(), getCategoryGroups()]).then(([layout, groups]) => {
    const groupId = existing?.id ? Number(existing.id) : null;
    const assigned = new Set(
      layout.allCategories.filter((c) => Number(c.groupId) === groupId).map((c) => c.id),
    );
    const initialColor = existing?.color || defaultColorForIndex(groups.length);

    openModal({
      title: existing ? 'עריכת קטגוריה כללית' : 'קטגוריה כללית חדשה',
      bodyHTML: `
        <p class="form-hint" style="margin-bottom:12px;line-height:1.5">
          קטגוריה כללית מארגנת כמה קטגוריות תחתיה — המוצרים נשארים בקטגוריות הרגילות.
        </p>
        <div class="form-group">
          <label for="group-name">שם הקבוצה</label>
          <input type="text" id="group-name" value="${existing ? escapeHtml(existing.name) : ''}" placeholder="לדוגמה: מאפים">
        </div>
        ${renderColorPickerFields(initialColor, 'group')}
        <div class="form-group">
          <label>קטגוריות בקבוצה</label>
          <div class="group-category-checklist">
            ${layout.allCategories.length === 0
              ? '<p class="form-hint">אין קטגוריות — הוסף קטגוריה קודם</p>'
              : layout.allCategories.map((cat) => {
                const inOtherGroup = cat.groupId && Number(cat.groupId) !== groupId;
                return `
                  <label class="group-category-option${inOtherGroup ? ' is-disabled' : ''}">
                    <input type="checkbox" name="group-cats" value="${cat.id}"
                      ${assigned.has(cat.id) ? 'checked' : ''}
                      ${inOtherGroup ? 'disabled' : ''}>
                    <span>${escapeHtml(cat.name)}</span>
                    ${inOtherGroup ? '<span class="form-hint">(בקבוצה אחרת)</span>' : ''}
                  </label>`;
              }).join('')}
          </div>
        </div>`,
      footerHTML: `
        <button class="btn btn-secondary modal-cancel">ביטול</button>
        <button class="btn btn-primary" id="save-group">שמור</button>`,
    });

    const colorInput = bindColorPickerInModal('group');
    document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);
    document.getElementById('save-group')?.addEventListener('click', async () => {
      const name = document.getElementById('group-name').value.trim();
      if (!name) return showToast('יש להזין שם');
      const color = colorInput?.value || initialColor;
      const selected = [...document.querySelectorAll('input[name="group-cats"]:checked')].map((el) => Number(el.value));
      try {
        let id = groupId;
        if (existing) {
          await updateCategoryGroup(id, { name, color });
        } else {
          id = await addCategoryGroup(name, color);
        }
        await setCategoriesInGroup(id, selected);
        closeModal();
        showToast('נשמר ✓');
        renderProducts(container);
      } catch (err) {
        showToast(err.message || 'שגיאה');
      }
    });
  });
}

function confirmDeleteGroup(container, { id, name, categoryCount }) {
  openModal({
    title: 'מחיקת קטגוריה כללית',
    bodyHTML: `
      <p style="line-height:1.6">למחוק את <strong>${escapeHtml(name)}</strong>?</p>
      <p class="form-hint">${categoryCount} קטגוריות יועברו ל«ללא קבוצה» · המוצרים לא יימחקו.</p>`,
    footerHTML: `
      <button class="btn btn-secondary modal-cancel">ביטול</button>
      <button class="btn btn-danger" id="confirm-delete-group">מחק</button>`,
  });
  document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);
  document.getElementById('confirm-delete-group')?.addEventListener('click', async () => {
    try {
      await deleteCategoryGroup(id);
      expandedGroups.delete(id);
      closeModal();
      showToast('נמחק ✓');
      renderProducts(container);
    } catch (err) {
      showToast(err.message || 'שגיאה');
    }
  });
}

function showCategoryForm(container, existing) {
  getProductsCatalogLayout().then((layout) => {
  const groups = layout.groups || [];
  const initialColor = existing?.color || defaultColorForIndex(existing?.id ? Number(existing.id) - 1 : 0);
  const groupOptions = [
    '<option value="">ללא קבוצה</option>',
    ...groups.map((g) => `<option value="${g.id}" ${String(existing?.groupId || '') === String(g.id) ? 'selected' : ''}>${escapeHtml(g.name)}</option>`),
  ].join('');

  openModal({
    title: existing ? 'עריכת קטגוריה' : 'קטגוריה חדשה',
    bodyHTML: `
      <div class="form-group">
        <label for="cat-name">שם קטגוריה</label>
        <input type="text" id="cat-name" value="${existing ? escapeHtml(existing.name) : ''}" placeholder="לדוגמה: שטרודל">
      </div>
      <div class="form-group">
        <label for="cat-group">קטגוריה כללית</label>
        <select id="cat-group">${groupOptions}</select>
      </div>
      ${renderColorPickerFields(initialColor)}`,
    footerHTML: `
      <button class="btn btn-secondary modal-cancel">ביטול</button>
      <button class="btn btn-primary" id="save-cat">שמור</button>`,
  });

  const colorInput = bindColorPickerInModal();

  document.querySelector('.modal-cancel').addEventListener('click', closeModal);
  document.getElementById('save-cat').addEventListener('click', async () => {
    const name = document.getElementById('cat-name').value.trim();
    if (!name) return showToast('יש להזין שם');
    const color = colorInput?.value || initialColor;
    const groupId = document.getElementById('cat-group').value || null;
    try {
      if (existing) {
        await updateCategory(Number(existing.id), { name, color, groupId });
      } else {
        await addCategory(name, color, groupId);
      }
      closeModal();
      showToast('נשמר ✓');
      renderProducts(container);
    } catch (err) {
      showToast(err.message || 'שגיאה');
    }
  });
  });
}

/** ממתי המחיר החדש חל. מופיע רק כשמשנים מחיר או עלות שכבר היו */
function priceWhenHTML(mode = PRICE_CHANGE_FORWARD) {
  const opt = (value, title, sub) => `
      <label class="price-when-opt">
        <input type="radio" name="price-when" value="${value}"${mode === value ? ' checked' : ''}>
        <span><b>${title}</b><small>${sub}</small></span>
      </label>`;
  return `
    <div class="price-when" role="radiogroup" aria-label="ממתי המחיר חל">
      ${opt(PRICE_CHANGE_FORWARD, 'מחיר חדש מהיום', 'ימים קודמים נשארים במחיר הישן')}
      ${opt(PRICE_CHANGE_FIX, 'תיקון טעות', 'מתקן גם ימים קודמים')}
    </div>`;
}

function readPriceMode(root) {
  return root?.querySelector('input[name="price-when"]:checked')?.value === PRICE_CHANGE_FIX
    ? PRICE_CHANGE_FIX : PRICE_CHANGE_FORWARD;
}

/** מציג את הבחירה מתחת לשדה ששונה, ומסתיר אותה כשחוזרים לערך השמור */
function bindPriceWhen(root, loadProduct) {
  if (!root) return;
  const startMode = root.dataset.priceMode || PRICE_CHANGE_FORWARD;
  delete root.dataset.priceMode;
  loadProduct().then((product) => {
    if (!product || !root.querySelector('#prod-price')) return;
    const saved = pickPriceFields(product);
    const num = (el) => Math.round((Number(el.value) || 0) * 100) / 100;
    // ריק שמולא חל גם אחורה ממילא, לכן שואלים רק על ערך שכבר היה
    const checks = [
      ['#prod-price', (el) => saved.unitPrice > 0 && num(el) !== saved.unitPrice],
      ['#prod-unit-weight', (el) => saved.unitWeightKg > 0 && saved.priceUnit === 'kg_units' && (Number(el.value) || null) !== saved.unitWeightKg],
      ['#prod-raw', (el) => !root.querySelector('#prod-raw-manual-group')?.classList.contains('hidden')
        && saved.rawMaterialsCost > 0 && num(el) !== saved.rawMaterialsCost],
      ['#prod-pack', (el) => saved.packagingCost > 0 && num(el) !== saved.packagingCost],
      ['#prod-extra', (el) => saved.additionalCosts > 0 && num(el) !== saved.additionalCosts],
    ];
    const sync = () => {
      const unit = root.querySelector('input[name="prod-price-unit"]:checked')?.value || 'unit';
      const hit = checks.map(([sel, changed]) => {
        const el = root.querySelector(sel);
        return el && changed(el) ? el : null;
      }).find(Boolean) || (saved.unitPrice > 0 && unit !== saved.priceUnit ? root.querySelector('#prod-price') : null);
      let box = root.querySelector('.price-when');
      if (!hit) { box?.remove(); return; }
      if (!box) {
        const holder = document.createElement('div');
        holder.innerHTML = priceWhenHTML(startMode);
        box = holder.firstElementChild;
      }
      const group = hit.closest('.form-group');
      if (group.nextElementSibling !== box) group.after(box);
    };
    root.querySelectorAll('#prod-price, #prod-unit-weight, #prod-raw, #prod-pack, #prod-extra')
      .forEach((el) => el.addEventListener('input', sync));
    root.querySelectorAll('input[name="prod-price-unit"], input[name="prod-raw-source"]')
      .forEach((el) => el.addEventListener('change', sync));
    sync();
  }).catch(() => {});
}

const PRICE_HISTORY_SHOWN = 5;

/** מחירים ועלויות קודמים, מהחדש לישן */
function priceHistoryHTML(product) {
  const rows = priceHistoryRows(product).reverse();
  if (!rows.length) return '';
  const line = (r) => {
    const n = productNumbers(r);
    return `
      <li class="price-hist-row">
        <span>עד ${formatDate(addDaysISO(r.until, -1))}</span>
        <span>מחיר <b>${n.noPrice ? '—' : formatMoney(n.price)}</b></span>
        <span>עלות <b>${n.cost > 0 ? formatMoney(n.cost) : '—'}</b></span>
        <button type="button" class="price-hist-del" data-price-until="${r.until}" aria-label="מחק מחיר קודם">🗑</button>
      </li>`;
  };
  const older = rows.slice(PRICE_HISTORY_SHOWN);
  return `
    <div class="price-hist">
      <p class="price-hist-title">מחירים קודמים</p>
      <ul>${rows.slice(0, PRICE_HISTORY_SHOWN).map(line).join('')}</ul>
      ${older.length ? `<details><summary>עוד ${older.length}</summary><ul>${older.map(line).join('')}</ul></details>` : ''}
      <p class="form-hint">🗑 = הימים האלה יחושבו לפי המחיר שבא אחריהם</p>
    </div>`;
}

function bindPriceHistoryList(productId, refreshModal, container) {
  document.querySelectorAll('.price-hist-del').forEach((btn) => btn.addEventListener('click', async () => {
    if (!btn.classList.contains('is-sure')) {
      btn.classList.add('is-sure');
      btn.textContent = 'למחוק?';
      return;
    }
    btn.disabled = true;
    try {
      await removeProductPriceRow(productId, btn.dataset.priceUntil);
      showToast('נמחק ✓ הימים האלה יחושבו לפי המחיר הבא');
      await refreshModal();
      renderProducts(container);
    } catch (err) {
      btn.disabled = false;
      showToast(err.message || 'שגיאה');
    }
  }));
}

function priceUnitFieldsHTML(prefix, opts = {}) {
  const isKg = opts.priceUnit === 'kg';
  const hint = opts.hintScope === 'category'
    ? (isKg ? 'כל המוצרים בקטגוריה יימכרו לפי משקל (ק"ג)' : 'כל המוצרים בקטגוריה יימכרו לפי יחידה')
    : (isKg ? 'ברישום ייצור יזינו משקל בק"ג (2.5, 0.8...)' : 'ברישום ייצור יזינו מספר יחידות');
  return `
      <div class="form-group">
        <label>תמחור מכירה</label>
        <div class="price-unit-options" data-price-unit-group="${prefix}" role="radiogroup" aria-label="תמחור מכירה">
          <label class="price-unit-option${!isKg ? ' is-selected' : ''}">
            <input type="radio" name="${prefix}-price-unit" value="unit" ${!isKg ? 'checked' : ''}>
            <span class="price-unit-option-title">לפי יחידה</span>
            <span class="price-unit-option-sub">₪ לכל יחידה / מנה</span>
          </label>
          <label class="price-unit-option${isKg ? ' is-selected' : ''}">
            <input type="radio" name="${prefix}-price-unit" value="kg" ${isKg ? 'checked' : ''}>
            <span class="price-unit-option-title">לפי משקל</span>
            <span class="price-unit-option-sub">₪ לכל ק"ג</span>
          </label>
        </div>
      </div>
      <div class="form-group">
        <label for="${prefix}-price" id="${prefix}-price-label">מחיר ללקוח (${isKg ? '₪/ק"ג' : '₪/יח\''})</label>
        <input type="number" id="${prefix}-price" min="0" step="${isKg ? '0.01' : '0.5'}" value="${opts.unitPrice != null && opts.unitPrice !== '' ? opts.unitPrice : ''}" placeholder="${isKg ? 'לדוגמה: 45' : 'לדוגמה: 25'}">
        <p class="form-hint" id="${prefix}-price-hint">${hint}</p>
      </div>`;
}

function bindPriceUnitFields(prefix, opts = {}) {
  const root = document.getElementById('modal-body');
  if (!root) return;
  const priceInput = root.querySelector(`#${prefix}-price`);
  const priceLabel = root.querySelector(`#${prefix}-price-label`);
  const priceHint = root.querySelector(`#${prefix}-price-hint`);
  const optionGroup = root.querySelector(`[data-price-unit-group="${prefix}"]`);
  const sync = () => {
    const isKg = root.querySelector(`input[name="${prefix}-price-unit"]:checked`)?.value === 'kg';
    optionGroup?.querySelectorAll('.price-unit-option').forEach((el) => {
      el.classList.toggle('is-selected', el.querySelector('input')?.checked);
    });
    if (priceLabel) priceLabel.textContent = `מחיר ללקוח (${isKg ? '₪/ק"ג' : '₪/יח\''})`;
    if (priceHint) {
      priceHint.textContent = opts.hintScope === 'category'
        ? (isKg ? 'כל המוצרים בקטגוריה יימכרו לפי משקל (ק"ג)' : 'כל המוצרים בקטגוריה יימכרו לפי יחידה')
        : (isKg ? 'ברישום ייצור יזינו משקל בק"ג (2.5, 0.8...)' : 'ברישום ייצור יזינו מספר יחידות');
    }
    if (priceInput) {
      priceInput.step = isKg ? '0.01' : '0.5';
      priceInput.placeholder = isKg ? 'לדוגמה: 45' : 'לדוגמה: 25';
    }
  };
  root.querySelectorAll(`input[name="${prefix}-price-unit"]`).forEach((radio) => {
    radio.addEventListener('change', sync);
  });
  sync();
}

function productPriceUnitFieldsHTML(opts = {}) {
  const mode = opts.priceUnit || 'unit';
  const isUnit = mode === 'unit';
  const isKg = mode === 'kg';
  const isKgUnits = mode === 'kg_units';
  const isKgWithUnits = mode === 'kg_with_units';
  const showWeightField = !isKg;
  const priceSuffix = isUnit ? '₪/יח\'' : '₪/ק"ג';
  return `
      <div class="form-group">
        <label>תמחור ורישום ייצור</label>
        <div class="price-unit-options price-unit-options--triple" data-price-unit-group="prod" role="radiogroup" aria-label="תמחור ורישום">
          <label class="price-unit-option${isUnit ? ' is-selected' : ''}">
            <input type="radio" name="prod-price-unit" value="unit" ${isUnit ? 'checked' : ''}>
            <span class="price-unit-option-title">לפי יחידה</span>
            <span class="price-unit-option-sub">מחיר ורישום ביחידות</span>
          </label>
          <label class="price-unit-option${isKg ? ' is-selected' : ''}">
            <input type="radio" name="prod-price-unit" value="kg" ${isKg ? 'checked' : ''}>
            <span class="price-unit-option-title">לפי משקל</span>
            <span class="price-unit-option-sub">מחיר ורישום בק"ג</span>
          </label>
          <label class="price-unit-option${isKgWithUnits ? ' is-selected' : ''}">
            <input type="radio" name="prod-price-unit" value="kg_with_units" ${isKgWithUnits ? 'checked' : ''}>
            <span class="price-unit-option-title">משקל + יחידות</span>
            <span class="price-unit-option-sub">רישום ותמחור בק"ג · הצגת יחידות</span>
          </label>
          ${isKgUnits ? `
          <label class="price-unit-option is-selected">
            <input type="radio" name="prod-price-unit" value="kg_units" checked>
            <span class="price-unit-option-title">יחידות (מצב קיים)</span>
            <span class="price-unit-option-sub">רישום ביחידות · מחיר לק"ג</span>
          </label>` : ''}
        </div>
      </div>
      <div class="form-group${showWeightField ? '' : ' hidden'}" id="prod-unit-weight-group">
        <label for="prod-unit-weight">משקל ממוצע ליחידה (ק"ג)</label>
        <input type="number" id="prod-unit-weight" min="0.001" step="0.001" value="${opts.unitWeightKg != null && opts.unitWeightKg !== '' ? opts.unitWeightKg : ''}" placeholder="לדוגמה: 0.8">
        <p class="form-hint" id="prod-unit-weight-hint">${isKgWithUnits
    ? 'יוצג גם כמות יחידות (משקל ÷ משקל ליחידה)'
    : isKgUnits ? 'לחישוב ערך: יחידות × משקל ממוצע × מחיר לק"ג' : 'מודפס במדבקה. 900 גרם = 0.9'}</p>
      </div>
      <div class="form-group">
        <label for="prod-price" id="prod-price-label">מחיר ללקוח (${priceSuffix})</label>
        <input type="number" id="prod-price" min="0" step="${isUnit ? '0.5' : '0.01'}" value="${opts.unitPrice != null && opts.unitPrice !== '' ? opts.unitPrice : ''}" placeholder="${isUnit ? 'לדוגמה: 25' : 'לדוגמה: 45'}">
        <p class="form-hint" id="prod-price-hint">${isKgWithUnits
    ? 'ברישום ייצור יזינו משקל בק"ג; יוצג גם מספר יחידות משוער'
    : isKgUnits
      ? 'ברישום ייצור יזינו מספר יחידות; המחיר ללקוח לפי ק"ג'
      : isKg
        ? 'ברישום ייצור יזינו משקל בק"ג (2.5, 0.8...)'
        : 'ברישום ייצור יזינו מספר יחידות'}</p>
      </div>`;
}

function bindProductPriceUnitFields() {
  const root = document.getElementById('modal-body');
  if (!root) return;
  const priceInput = root.querySelector('#prod-price');
  const priceLabel = root.querySelector('#prod-price-label');
  const priceHint = root.querySelector('#prod-price-hint');
  const weightGroup = root.querySelector('#prod-unit-weight-group');
  const optionGroup = root.querySelector('[data-price-unit-group="prod"]');
  const weightHint = root.querySelector('#prod-unit-weight-hint');
  const sync = () => {
    const mode = root.querySelector('input[name="prod-price-unit"]:checked')?.value || 'unit';
    const isUnit = mode === 'unit';
    const isKgUnits = mode === 'kg_units';
    const isKgWithUnits = mode === 'kg_with_units';
    const showWeight = mode !== 'kg';
    optionGroup?.querySelectorAll('.price-unit-option').forEach((el) => {
      el.classList.toggle('is-selected', el.querySelector('input')?.checked);
    });
    weightGroup?.classList.toggle('hidden', !showWeight);
    if (priceLabel) priceLabel.textContent = `מחיר ללקוח (${isUnit ? '₪/יח\'' : '₪/ק"ג'})`;
    if (weightHint) {
      weightHint.textContent = isKgWithUnits
        ? 'יוצג גם כמות יחידות (משקל ÷ משקל ליחידה)'
        : isKgUnits ? 'לחישוב ערך: יחידות × משקל ממוצע × מחיר לק"ג' : 'מודפס במדבקה. 900 גרם = 0.9';
    }
    if (priceHint) {
      priceHint.textContent = isKgWithUnits
        ? 'ברישום ייצור יזינו משקל בק"ג; יוצג גם מספר יחידות משוער'
        : isKgUnits
          ? 'ברישום ייצור יזינו מספר יחידות; המחיר ללקוח לפי ק"ג'
          : mode === 'kg'
            ? 'ברישום ייצור יזינו משקל בק"ג (2.5, 0.8...)'
            : 'ברישום ייצור יזינו מספר יחידות';
    }
    if (priceInput) {
      priceInput.step = isUnit ? '0.5' : '0.01';
      priceInput.placeholder = isUnit ? 'לדוגמה: 25' : 'לדוגמה: 45';
    }
  };
  root.querySelectorAll('input[name="prod-price-unit"]').forEach((radio) => {
    radio.addEventListener('change', sync);
  });
  sync();
}

function optionalPriceInput(id, label, value, { nested = false } = {}) {
  const inner = `
      <label for="${id}">${label} <span style="font-weight:400;color:var(--text-muted)">(רשות)</span></label>
      <input type="number" id="${id}" min="0" step="0.5" value="${value != null && value !== '' ? value : ''}" placeholder="—">`;
  return nested ? inner : `<div class="form-group">${inner}
    </div>`;
}

function rawMaterialsCostSourceFieldsHTML(opts = {}) {
  const source = opts.rawMaterialsCostSource || 'recipes';
  const isManual = source === 'manual';
  const previewText = opts.rawMaterialsCostPreview != null ? formatMoney(opts.rawMaterialsCostPreview) : '—';
  return `
      <div class="form-group">
        <label>מחיר חומרי גלם</label>
        <div class="price-unit-options" data-cost-source-group role="radiogroup" aria-label="מקור מחיר חומרי גלם">
          <label class="price-unit-option${!isManual ? ' is-selected' : ''}">
            <input type="radio" name="prod-raw-source" value="recipes" ${!isManual ? 'checked' : ''}>
            <span class="price-unit-option-title">מהמתכונים</span>
            <span class="price-unit-option-sub">ברירת מחדל · חישוב מהרכב המוצר</span>
          </label>
          <label class="price-unit-option${isManual ? ' is-selected' : ''}">
            <input type="radio" name="prod-raw-source" value="manual" ${isManual ? 'checked' : ''}>
            <span class="price-unit-option-title">ידני</span>
            <span class="price-unit-option-sub">ביטול חישוב אוטומטי · הזנה ידנית</span>
          </label>
        </div>
      </div>
      <div class="form-group${isManual ? '' : ' hidden'}" id="prod-raw-manual-group">
        ${optionalPriceInput('prod-raw', 'סכום (₪)', opts.rawMaterialsCost, { nested: true })}
      </div>
      <div class="form-group${isManual ? ' hidden' : ''}" id="prod-raw-recipes-preview">
        <label>עלות מחושבת (מחירי ספק)</label>
        <p class="product-raw-cost-preview" id="prod-raw-preview-value">${previewText}</p>
        <p class="form-hint">מתעדכן אוטומטית מהרכב המוצר במסך פרטי מוצר</p>
      </div>`;
}

function bindRawMaterialsCostSourceFields({ productId } = {}) {
  const root = document.querySelector('[data-cost-source-group]');
  if (!root) return;

  const manualGroup = document.getElementById('prod-raw-manual-group');
  const recipesGroup = document.getElementById('prod-raw-recipes-preview');
  const previewEl = document.getElementById('prod-raw-preview-value');

  const sync = async () => {
    const isManual = root.querySelector('input[name="prod-raw-source"]:checked')?.value !== 'recipes';
    manualGroup?.classList.toggle('hidden', !isManual);
    recipesGroup?.classList.toggle('hidden', isManual);
    root.querySelectorAll('.price-unit-option').forEach((opt) => {
      opt.classList.toggle('is-selected', opt.querySelector('input')?.checked);
    });
    if (!isManual && productId && previewEl) {
      try {
        const detail = await getProductDetail(productId);
        previewEl.textContent = formatMoney(detail.recommendedCost);
      } catch {
        previewEl.textContent = '—';
      }
    }
  };

  root.querySelectorAll('input[name="prod-raw-source"]').forEach((radio) => {
    radio.addEventListener('change', sync);
  });
  sync();
}

async function showProductForm(container, opts) {
  let rawMaterialsCostPreview = null;
  if (opts.id && (opts.rawMaterialsCostSource === 'recipes' || isProductRecipesCostSource(opts))) {
    try {
      const detail = await getProductDetail(opts.id);
      rawMaterialsCostPreview = detail.recommendedCost;
    } catch { /* preview unavailable */ }
  }

  const [layout, packagingMaterials, suppliers] = await Promise.all([
    getProductsCatalogLayout(),
    getPackagingMaterials(),
    getSuppliers(),
  ]);
  const categories = layout.allCategories.map((c) => ({ id: c.id, name: c.name }));
  const hasPackList = sanitizePackagingItems(opts.packagingItems).length > 0;
  const selectedPackId = Number(opts.packagingMaterialId) || '';
  const selectedPack = selectedPackId
    ? packagingMaterials.find((m) => m.id === selectedPackId)
    : null;
  const packingOptions = packagingMaterials.map((m) => {
    const sup = suppliers.find((s) => s.id === m.supplierId)?.name || '';
    const kind = m.packagingKind ? getPackagingKindLabel(m.packagingKind) : 'אריזה';
    const qty = m.packProductsPerUnit ? ` · ${m.packProductsPerUnit} יח'/קרטון` : '';
    const label = `${m.name}${sup ? ` — ${sup}` : ''} (${kind}${qty})`;
    return `<option value="${m.id}"${selectedPackId === m.id ? ' selected' : ''}>${escapeHtml(label)}</option>`;
  }).join('');

  openModal({
    title: opts.id ? 'עריכת מוצר' : `מוצר חדש${opts.categoryName ? ` — ${opts.categoryName}` : ''}`,
    bodyHTML: `
      <div class="form-group">
        <label for="prod-name">שם מוצר *</label>
        <input type="text" id="prod-name" value="${opts.name ? escapeHtml(opts.name) : ''}" placeholder="לדוגמה: עוגת שוקולד">
      </div>
      <div class="form-group">
        <label for="prod-cat">קטגוריה</label>
        <select id="prod-cat">
          ${opts.id || opts.categoryId ? '' : '<option value="">— בחר קטגוריה —</option>'}
          ${categories.map((c) => `<option value="${c.id}" ${String(c.id) === String(opts.categoryId) ? 'selected' : ''}>${escapeHtml(c.name)}</option>`).join('')}
        </select>
      </div>
      ${productPriceUnitFieldsHTML(opts)}
      <div class="form-group">
        <label for="prod-units-per-carton">יחידות בקרטון</label>
        <input type="number" id="prod-units-per-carton" min="1" step="1" inputmode="numeric"
          value="${opts.unitsPerCarton != null && opts.unitsPerCarton !== '' ? opts.unitsPerCarton : (selectedPack?.packProductsPerUnit || '')}"
          placeholder="לדוגמה: 12">
        <p class="form-hint">כמה יחידות אורזים בקרטון אחד · מסונכרן עם האריזה המשויכת</p>
      </div>
      ${rawMaterialsCostSourceFieldsHTML({ ...opts, rawMaterialsCostPreview })}
      ${hasPackList
    ? `<div class="form-group"><label>מחיר אריזה (₪)</label><input type="number" id="prod-pack" value="${Number(opts.packagingCost) || 0}" readonly>
        <p class="form-hint">מחושב מרשימת האריזה בפרופיל המוצר (📦 אריזה למוצר)</p></div>`
    : `${optionalPriceInput('prod-pack', 'מחיר אריזה (₪)', opts.packagingCost)}
      <p class="form-hint" id="prod-pack-cost-hint" style="margin-top:-6px">אפשר גם לבנות רשימת אריזה בפרופיל המוצר — העלות תחושב לבד</p>`}
      ${optionalPriceInput('prod-extra', 'עלויות נוספות (₪)', opts.additionalCosts)}`,
    footerHTML: `
      <button class="btn btn-secondary modal-cancel">ביטול</button>
      <button class="btn btn-primary" id="save-prod">שמור</button>`,
  });

  bindProductPriceUnitFields();
  bindRawMaterialsCostSourceFields({ productId: opts.id });
  if (opts.id) bindPriceWhen(document.getElementById('modal-body'), () => getProduct(opts.id));


  document.querySelector('.modal-cancel').addEventListener('click', closeModal);
  document.getElementById('save-prod').addEventListener('click', async () => {
    const name = document.getElementById('prod-name').value.trim();
    if (!name) return showToast('יש להזין שם מוצר');
    if (!document.getElementById('prod-cat').value) return showToast('יש לבחור קטגוריה');

    const rawMaterialsCostSource = document.querySelector('input[name="prod-raw-source"]:checked')?.value || 'recipes';
    const packagingMaterialId = opts.packagingMaterialId || null;
    const unitsPerCarton = document.getElementById('prod-units-per-carton')?.value ?? '';
    const data = {
      name,
      categoryId: Number(document.getElementById('prod-cat').value),
      unitPrice: document.getElementById('prod-price').value,
      priceUnit: document.querySelector('input[name="prod-price-unit"]:checked')?.value || 'unit',
      unitWeightKg: document.getElementById('prod-unit-weight')?.value ?? '',
      unitsPerCarton,
      packagingMaterialId,
      rawMaterialsCostSource,
      packagingCost: document.getElementById('prod-pack').value,
      additionalCosts: document.getElementById('prod-extra').value,
    };
    if (rawMaterialsCostSource === 'recipes') {
      if (opts.id) {
        try {
          const detail = await getProductDetail(opts.id);
          data.rawMaterialsCost = detail.recommendedCost;
        } catch {
          data.rawMaterialsCost = opts.rawMaterialsCost ?? 0;
        }
      } else {
        data.rawMaterialsCost = 0;
      }
    } else {
      data.rawMaterialsCost = document.getElementById('prod-raw').value;
    }
    if (data.priceUnit === 'kg_with_units' && !Number(data.unitWeightKg)) {
      return showToast('הזן משקל ממוצע ליחידה');
    }

    try {
      let productId = opts.id;
      if (opts.id) await updateProduct(opts.id, data, { priceMode: readPriceMode(document.getElementById('modal-body')) });
      else productId = await addProduct(data);
      await syncProductPackagingToMaterial(productId, {
        packagingMaterialId,
        unitsPerCarton,
        syncCost: false,
      });
      if (!opts.id) {
        // המוצר החדש יופיע ברשימה גם אם היה סינון לקטגוריה אחרת
        listState.search = '';
        if (listState.cat) listState.cat = String(data.categoryId);
      }
      closeModal();
      showToast('נשמר ✓');
      renderProducts(container);
    } catch (err) {
      showToast(err.message || 'שגיאה');
    }
  });
}

export function productsMeta() {
  return { title: 'מוצרים', subtitle: 'מחיר, עלות ורווח לכל מוצר' };
}

function showImportError(message) {
  openModal({
    title: 'שגיאה בייבוא',
    bodyHTML: `<p style="white-space:pre-line;font-size:0.9rem;line-height:1.6;color:var(--text)">${escapeHtml(message)}</p>`,
    footerHTML: `<button class="btn btn-primary modal-cancel">הבנתי</button>`,
  });
  document.querySelector('.modal-cancel').addEventListener('click', closeModal);
}
