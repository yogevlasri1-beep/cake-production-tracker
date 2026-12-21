import {
  getSupplierCategories, getSuppliers, addSupplierCategory, updateSupplierCategory, deleteSupplierCategory,
  addSupplier, updateSupplier, deleteSupplier, mergeSuppliers,
  listItemsWithoutSupplier, assignMaterialSupplier, assignLotSupplier,
  getRawMaterials, addRawMaterial, updateRawMaterial, deleteRawMaterial, findRawMaterialsByName, findRawMaterialsByBarcode,
  findRawMaterialBySupplierAndName,
  computeHomeMaterialUsage, formatMaterialUsageQty, formatKgWeight,
  buildSupplierUsageOrderRows, formatWhatsAppUsageOrderText,
  listSupplierWhatsAppContacts, buildWhatsAppSendUrl,
  setSupplierOrder, setRawMaterialOrder,
  getSuppliersBrowseLayout, getPriceHistory, setRawMaterialPrice, getMaterialsWithSameName,
  materialLastUpdatedAt,
  importSupplierExcelEntries,
  getSupplierImportUndo, undoSupplierImport,
  getMasterMaterialsList, getCombinedPriceHistory, assignMaterialToSupplier,
  getDuplicateMaterialGroups, mergeSelectedRawMaterials,
  getMaterialCleanupCandidates, deleteRawMaterialsKeepRecipes, materialDeleteBlockers,
  getSimilarMaterialNameGroups,
  buildMergedMaterialSynonyms, computePricePerKg,
  computePackagePrice, packageWeightKgFromGrams, packageWeightGramsFromKg, rawMaterialPricingFromPerKg,
  getMaterialPurchasePricePerKg, getMaterialEffectivePricePerKg, sanitizeProcessedPricePerKg,
  getMaterialProcessedPricePerKg, materialProcessingLoss,
  sanitizeKgPerLiter, pricePerKgFromPerLiter, OIL_KG_PER_LITER, promoteSkuVariantToPrimary,
  saveMaterialSkuLine, removeMaterialSkuVariant, saveMaterialSkuSpec, summarizeMaterialSpecs,
  PRODUCT_ALLERGENS, productAllergenLabel, sanitizeProductAllergenIds,
  getSupplierShortagesGrouped, addSupplierShortage, updateSupplierShortage, deleteSupplierShortage,
  clearDoneSupplierShortages, formatSupplierShortagesText,
  PACKAGING_KIND_CARTON, PACKAGING_KIND_PLASTIC,
  getPackagingKindLabel, isPackagingSupplierCategory, isCleaningSupplierCategory,
  ensureCleaningSupplierCategory, computePackagingCostPerProduct,
  getMaterialSynonyms, sanitizeMaterialSynonyms, materialMatchesSearch,
  getMaterialBarcodes, sanitizeMaterialBarcodes,
  setRawMaterialRecipeDefault,
  setRawMaterialAsPortion,
  getMaterialPortionProductIds,
  applyPackagingLinks,
  sanitizeBarcode,
  sanitizeSku,
  sanitizeMaterialNotes,
  sanitizeMinOrderQty,
  classifyMaterialsForMerge,
  planMaterialMerge,
  absorbMaterialsIntoDefault, absorbMaterialsAsSynonyms,
  assessMaterialImpact,
  unlinkMaterialSynonym,
  getMaterialSkuLines,
  sanitizeSkuVariants,
  findRawMaterialsByAlias,
  normalizeMaterialKey,
  deletePriceHistoryEntry,
} from '../kitchen-db.js?v=737';
import { getProducts, getCategories, idsEqual, idKey, mapGetById } from '../db.js?v=737';
import { SPEC_FILE_ACCEPT, specSkuMismatch } from '../spec-scan.js?v=737';
import { portionProductPickerItems, portionProductMatches } from '../portion-product-picker.js?v=737';
import { sanitizeProductId } from '../validators.js?v=737';
import {
  parseSupplierFile, detectImportPriceBasis, applyImportPriceBasis, previewImportPriceBasis,
  analyzeImportPriceBasis, flagImportEntriesForReview,
  PRICE_BASIS_PACKAGE, PRICE_BASIS_PER_KG,
} from '../supplier-import.js?v=737';
import {
  escapeHtml, escapeAttr, showToast, formatMoney, weekStartISO, formatDate, formatDateTime, todayISO,
  monthLabel, addDaysISO, wrapDateInputWithToday, bindTodayDateButtons, formatDecimal,
} from '../utils.js?v=737';
import { deleteWithUndo, finishDeleteIfLeft } from '../undo-delete.js?v=737';
import { openModal, closeModal } from '../modal.js?v=737';
import { findDuplicateSupplierPairs, suggestSupplierMatches } from '../invoice-match.js?v=737';
import { listCrossSupplierScanLines, moveScanLineToSupplierOffer } from '../invoice-scan-db.js?v=737';
import { requestAutoBackupNow } from '../backup-service.js?v=737';
import {
  getMaterialGroups, ensureMaterialGroups, saveMaterialGroups, isImportCategory, moveImportedMaterials, moveMaterials, assignMaterialGroup, autoAssignMaterialGroups,
  splitByMaterialGroups, materialGroupOf, orderMaterialGroups, GROUP_ROLES, GROUP_ROLE_LABELS,
} from '../material-groups.js?v=737';
import { bindSupplierDragList, bindMaterialDragList } from '../product-drag.js?v=737';
import { openBarcodeScanner } from '../barcode-scan.js?v=737';
import { getInvoiceAiKey, suggestMaterialGroups } from '../invoice-ai.js?v=737';
import { getLiveSyncSettings, dedupeSupplierWorkspaceLight } from '../supabase-sync.js?v=737';
import {
  getOrderReminderInfo,
  renderOrderReminderBannerHTML,
  dismissOrderReminderForCurrentWeek,
  getOrderReminderWeekday,
  setOrderReminderWeekday,
  orderReminderWeekdayLabel,
} from '../order-reminder.js?v=737';

const SUPPLIER_TAB_KEY = 'yitzurSupplierTab';
/** רשימת קבוצות המחסן (נטענת בכל רינדור של המסך). null = עוד לא התחילו לחלק לקבוצות. */
let materialGroupsCache = null;
const PENDING_MATERIAL_KEY = 'yitzurOpenSupplierMaterial';
const CLEANING_CAT_SEEDED_KEY = 'yitzurCleaningCatSeeded';
const ORDER_WA_DEFAULT_KEY = 'yitzurOrderWhatsAppDefault';
export const CATALOG_ALL_CAT = 'all';

function readId(value) {
  return sanitizeProductId(value);
}

function findById(list, id) {
  return (list || []).find((row) => idsEqual(row?.id, id));
}

function indexById(rows, nameField = 'name') {
  const map = new Map();
  for (const row of rows || []) {
    const key = idKey(row.id);
    if (!key) continue;
    map.set(key, nameField ? row[nameField] : row);
  }
  return map;
}

export function isCatalogAllCat(value) {
  const v = String(value || '').trim();
  return !v || v === CATALOG_ALL_CAT;
}

/** במחסן «הכל» הוא בחירה חוקית; בעריכה חייבים קטגוריה ספציפית. */
export function resolveSupplierMatCat(raw, { tab, fallbackId } = {}) {
  const value = String(raw ?? '').trim();
  if (tab === 'catalog') return isCatalogAllCat(value) ? CATALOG_ALL_CAT : value;
  if (isCatalogAllCat(value)) return fallbackId != null && fallbackId !== '' ? String(fallbackId) : '';
  return value;
}

export function catalogFilterCatId(raw) {
  if (isCatalogAllCat(raw)) return null;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : null;
}

const WHATSAPP_ICON_SVG = `<svg class="order-wa-icon" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12.04 2C6.58 2 2.15 6.4 2.15 11.83c0 1.93.57 3.72 1.56 5.23L2 22l5.09-1.66a10 10 0 0 0 4.95 1.26h.01c5.46 0 9.89-4.4 9.89-9.83 0-2.62-1.03-5.09-2.9-6.95A9.94 9.94 0 0 0 12.04 2m0 17.96h-.01a8.2 8.2 0 0 1-4.18-1.15l-.3-.18-3.02.99.98-2.9-.19-.3a8.1 8.1 0 0 1-1.26-4.36c0-4.5 3.69-8.16 8.23-8.16 2.2 0 4.26.85 5.81 2.4a8.1 8.1 0 0 1 2.41 5.78c0 4.5-3.69 8.16-8.22 8.16m4.52-6.11c-.25-.12-1.46-.72-1.69-.8-.22-.08-.39-.12-.55.12-.16.25-.63.8-.78.97-.14.16-.29.18-.54.06-.25-.12-1.05-.39-2-1.23-.74-.66-1.23-1.47-1.38-1.72-.14-.25-.02-.38.11-.5.11-.11.25-.29.37-.43.12-.14.16-.25.25-.41.08-.16.04-.31-.02-.43-.06-.12-.55-1.33-.76-1.82-.2-.48-.4-.41-.55-.42h-.47c-.16 0-.43.06-.66.31-.22.25-.87.85-.87 2.07 0 1.22.89 2.4 1.01 2.56.12.16 1.75 2.67 4.24 3.74 1.49.64 1.86.7 2.53.59.41-.06 1.46-.6 1.67-1.17.2-.58.2-1.07.14-1.17-.06-.1-.22-.16-.47-.28"/></svg>`;

export const SUPPLIER_TABS = {
  catalog: { id: 'catalog', label: 'מחסן', subtitle: 'רשימת חומרי גלם כללית, שיוך לספקים' },
  browse: { id: 'browse', label: 'ספקים', subtitle: 'רשימת ספקים, תמחור והיסטוריית מחירים' },
  edit: { id: 'edit', label: 'עריכה', subtitle: 'עריכת ספקים, חומרי גלם, מחירים וייבוא Excel' },
  order: { id: 'order', label: 'הזמנה', subtitle: 'שימוש בחומרי גלם לפי שבוע או חודש' },
  shortages: { id: 'shortages', label: 'חוסרים', subtitle: 'רשימת חוסרים לפי ספק עם כמות הזמנה' },
  scan: { id: 'scan', label: 'סריקה', subtitle: 'סריקת חשבוניות ספקים — מחירים, מק״ט וכמות באריזה' },
};

function getSupplierTab(container) {
  const tab = container?.dataset?.supplierTab || sessionStorage.getItem(SUPPLIER_TAB_KEY) || 'browse';
  return SUPPLIER_TABS[tab] ? tab : 'browse';
}

export function syncSuppliersSubNav(activeTab) {
  document.querySelectorAll('.suppliers-nav-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.supplierTab === activeTab);
  });
}

export function updateSuppliersHeader() {
  const tab = sessionStorage.getItem(SUPPLIER_TAB_KEY) || 'browse';
  const meta = SUPPLIER_TABS[tab];
  const el = document.getElementById('page-subtitle');
  if (el && meta) el.textContent = meta.subtitle;
}

export function switchSupplierTab(tab) {
  if (!SUPPLIER_TABS[tab]) return;
  const main = document.getElementById('main-content');
  main.dataset.supplierTab = tab;
  sessionStorage.setItem(SUPPLIER_TAB_KEY, tab);
  syncSuppliersSubNav(tab);
  updateSuppliersHeader();
  renderSuppliers(main);
}

export function initSuppliersSubNav() {
  document.querySelectorAll('.suppliers-nav-btn[data-supplier-tab]').forEach((btn) => {
    btn.addEventListener('click', () => switchSupplierTab(btn.dataset.supplierTab));
  });
  document.querySelectorAll('.suppliers-nav-btn[data-supplier-sheet]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const { openSupplierSheet } = await import('./supplier-sheet.js?v=737');
      openSupplierSheet();
    });
  });
}

export function suppliersMeta() {
  const tab = sessionStorage.getItem(SUPPLIER_TAB_KEY) || 'browse';
  const meta = SUPPLIER_TABS[tab];
  return { title: 'ספקים', subtitle: meta?.subtitle || '' };
}

/** פתיחת חומר גלם במסך ספקים (אחרי ניווט) */
export function requestOpenSupplierMaterial(materialId) {
  const id = readId(materialId);
  if (!id) return;
  try {
    sessionStorage.setItem(PENDING_MATERIAL_KEY, String(id));
    sessionStorage.setItem(SUPPLIER_TAB_KEY, 'browse');
  } catch { /* ignore */ }
}

function consumePendingSupplierMaterial() {
  try {
    const id = readId(sessionStorage.getItem(PENDING_MATERIAL_KEY) || '');
    if (!id) return null;
    sessionStorage.removeItem(PENDING_MATERIAL_KEY);
    return id;
  } catch {
    return null;
  }
}

export async function renderSuppliers(container) {
  await finishDeleteIfLeft();
  const tab = getSupplierTab(container);
  container.dataset.supplierTab = tab;
  syncSuppliersSubNav(tab);
  updateSuppliersHeader();

  const selectedSupCat = container.dataset.supCat || '';

  // ניקוי ברקע — לא חוסם את הצגת המסך (היה מאט כל מעבר טאב/שמירה)
  dedupeSupplierWorkspaceLight()
    .then((result) => {
      if (result?.skipped || !(result?.removed || result?.repaired)) return;
      // רק אם באמת תוקן משהו — רענון חד-פעמי בלי לולאה
      if (container.dataset.supplierMaintRefresh === '1') return;
      container.dataset.supplierMaintRefresh = '1';
      renderSuppliers(container).finally(() => {
        delete container.dataset.supplierMaintRefresh;
      });
    })
    .catch(() => {});

  // יצירה חד-פעמית של קטגוריית חומרי ניקיון — רק אחרי סנכרון ראשוני,
  // כדי לא ליצור כפילות מול קטגוריית ניקיון שכבר קיימת בענן בשם אחר.
  if (!localStorage.getItem(CLEANING_CAT_SEEDED_KEY)) {
    const live = await getLiveSyncSettings().catch(() => null);
    if (live?.seedDone || live?.lastPullAt) {
      await ensureCleaningSupplierCategory().catch(() => {});
      try { localStorage.setItem(CLEANING_CAT_SEEDED_KEY, '1'); } catch { /* ignore */ }
    }
  }

  const supCats = await getSupplierCategories();
  materialGroupsCache = await getMaterialGroups().catch(() => null);
  const selectedMatCat = resolveSupplierMatCat(container.dataset.matCat, {
    tab,
    fallbackId: supCats[0]?.id,
  });
  if (selectedMatCat) container.dataset.matCat = selectedMatCat;

  if (!selectedSupCat && supCats.length) container.dataset.supCat = String(supCats[0].id);

  container.innerHTML = `<div id="supplier-tab-body"><p style="text-align:center;padding:24px;color:var(--text-muted)">טוען...</p></div>`;
  const body = document.getElementById('supplier-tab-body');

  if (tab === 'catalog') await renderCatalogTab(body, container, supCats, selectedMatCat);
  else if (tab === 'browse') await renderBrowseTab(body, container);
  else if (tab === 'edit') await renderEditTab(body, container, supCats, selectedMatCat, selectedSupCat || container.dataset.supCat);
  else if (tab === 'shortages') await renderShortagesTab(body, container);
  else if (tab === 'scan') {
    const { renderInvoiceScan } = await import('./invoice-scan.js?v=737');
    await renderInvoiceScan(body);
  }
  else await renderOrderTab(body, container);

  const pendingMaterialId = consumePendingSupplierMaterial();
  if (pendingMaterialId) {
    setTimeout(() => openMaterialDetailModal(container, pendingMaterialId), 120);
  }
}

/* ── מחסן: קטלוג חומרי גלם ── */

function supplierCategoryIcon(cat) {
  if (cat?.isCleaning) return '🧹 ';
  if (cat?.isPackaging) return '📦 ';
  return '';
}

/** שם היחידות בקטגוריה: חומרים / אריזות / חומרי ניקיון */
function supplierCategoryItemsLabel(cat) {
  if (isCleaningSupplierCategory(cat)) return 'חומרי ניקיון';
  if (isPackagingSupplierCategory(cat)) return 'אריזות';
  return 'חומרים';
}

/** יחיד: חומר גלם / אריזה / חומר ניקיון */
function materialItemSingularLabel(cat) {
  if (isCleaningSupplierCategory(cat)) return 'חומר ניקיון';
  if (isPackagingSupplierCategory(cat)) return 'אריזה';
  return 'חומר גלם';
}

function renderSupplierCategoryChipLabel(cat) {
  return `${supplierCategoryIcon(cat)}${escapeHtml(cat.name)}`;
}

function renderPackagingMetaLine(material) {
  if (!material?.packagingKind) return '';
  const kind = getPackagingKindLabel(material.packagingKind);
  const units = material.packUnitsCount > 1 ? `${material.packUnitsCount} בחבילה` : '';
  const products = material.packagingKind === PACKAGING_KIND_CARTON && material.packProductsPerUnit > 1
    ? `${material.packProductsPerUnit} מוצרים/קרטון`
    : '';
  const cost = computePackagingCostPerProduct(material);
  const parts = [kind, units, products, cost != null ? `${formatMoney(cost)}/מוצר` : ''].filter(Boolean);
  return parts.length ? ` · ${parts.join(' · ')}` : '';
}

/** ימים מאז עדכון מחיר אחרון (היסטוריה / שדה מקומי) — null אם אין תאריך */
function materialPriceAgeDays(m, latestHistoryDate = null) {
  const raw = latestHistoryDate || m?.priceUpdatedAt || m?.updatedAt || null;
  if (!raw) return null;
  const t = Date.parse(String(raw).slice(0, 10));
  if (!Number.isFinite(t)) return null;
  return Math.max(0, Math.floor((Date.now() - t) / 86400000));
}

function materialPriceHintBadgesHTML(m, { latestHistoryDate = null, prevPrice = null } = {}) {
  const badges = [];
  const hasPkg = Number(m?.packageWeightGrams) > 0;
  const hasUnit = Number(m?.unitPrice) > 0;
  if (hasUnit && !hasPkg && !m?.packagingKind && !sanitizeProcessedPricePerKg(m?.processedPricePerKg)) {
    badges.push('<span class="mat-price-badge mat-price-badge-est" title="אין משקל אריזה — המחיר לק״ג עלול להיות משוער">משוער</span>');
  }
  const age = materialPriceAgeDays(m, latestHistoryDate);
  if (age != null && age >= 60 && hasUnit) {
    badges.push(`<span class="mat-price-badge mat-price-badge-stale" title="לא עודכן ${age} ימים">לא עודכן ${age}י׳</span>`);
  }
  if (prevPrice != null && Number(m?.unitPrice) > 0) {
    const cur = Number(m.unitPrice);
    const prev = Number(prevPrice);
    if (prev > 0 && Math.abs(cur - prev) / prev >= 0.01) {
      const up = cur > prev;
      const pct = Math.round(Math.abs(cur - prev) / prev * 100);
      badges.push(`<span class="mat-price-badge ${up ? 'mat-price-badge-up' : 'mat-price-badge-down'}">${up ? '↑' : '↓'}${pct}%</span>`);
    }
  }
  return badges.join(' ');
}

/** מטא־דאטה לתצוגה ברשימות — באריזות בלי מחיר/ק״ג מטעה */
function formatMaterialPriceMeta(m) {
  if (m?.packagingKind) {
    return (Number(m.unitPrice) || 0) > 0 ? formatMoney(m.unitPrice) : '—';
  }
  const ppk = getMaterialPurchasePricePerKg(m);
  const parts = [];
  const literKg = sanitizeKgPerLiter(m?.kgPerLiter);
  if (literKg != null && ppk != null) {
    parts.push(`${formatMoney(ppk)}/ליטר`);
    const perKg = pricePerKgFromPerLiter(ppk, literKg);
    if (perKg != null) parts.push(`${formatMoney(perKg)}/ק"ג`);
  } else if (ppk != null) parts.push(`${formatMoney(ppk)}/ק"ג`);
  if ((m.unitPrice || 0) > 0 && m.packageWeightGrams) {
    const pkgLabel = literKg != null ? formatLiters(m.packageWeightGrams) : formatWeightGrams(m.packageWeightGrams);
    parts.push(`אריזה ${formatMoney(m.unitPrice)} (${pkgLabel})`);
  } else if ((m.unitPrice || 0) > 0) {
    parts.push(formatMoney(m.unitPrice));
  }
  return parts.join(' · ') || '—';
}

/** לחומר אין מחיר בשום שורה (לא מחיר אריזה ולא מחיר אחרי עיבוד), והוא לא «חינם» */
export function catalogItemMissingPrice(item) {
  return !(item?.offers || []).some((o) => o.isFree
    || (Number(o.unitPrice) || 0) > 0
    || sanitizeProcessedPricePerKg(o.processedPricePerKg) != null);
}

function filterCatalogItems(catalog, search, { noPriceOnly = false } = {}) {
  if (noPriceOnly) catalog = catalog.filter(catalogItemMissingPrice);
  if (!search) return catalog;
  return catalog.filter((item) => {
    if (String(item.name || '').toLocaleLowerCase('he').includes(search)) return true;
    return (item.offers || []).some((o) => materialMatchesSearch(o, search));
  });
}

function renderCatalogRowsHTML(items) {
  return items.map((item) => {
    const best = pickBestOffer(item.offers);
    const ppk = getMaterialPurchasePricePerKg(best);
    const packMeta = renderPackagingMetaLine(best);
    const defaultMeta = item.recipeDefaultId
      ? ' <span class="recipe-default-badge" title="ברירת מחדל למתכונים">★</span>'
      : '';
    const priceBadges = materialPriceHintBadgesHTML(best);
    const groups = materialGroupsCache || [];
    const group = groups.length ? materialGroupOf(item.offers, new Map(groups.map((g) => [g.id, g]))) : null;
    const chip = groups.length
      ? `<span role="button" tabindex="0" class="mat-group-chip${group ? '' : ' mat-group-chip--none'}" data-group-pick="${item.primaryId}"
          title="${group ? `«${escapeHtml(group.name)}» — לחץ להעברה לקבוצה אחרת` : 'לחץ לבחירת קבוצה'}"
          aria-label="${group ? 'העבר לקבוצה אחרת' : 'בחר קבוצה'}">${group ? '⇄' : '+ קבוצה'}</span>`
      : '';
    return `
      <div role="button" tabindex="0" class="catalog-material-row" data-primary-id="${item.primaryId}">
        <span class="catalog-mat-name">${escapeHtml(item.name)}${defaultMeta}${priceBadges ? ` ${priceBadges}` : ''}${chip}</span>
        <span class="catalog-mat-meta">
          ${[
    item.supplierCount > 1 ? `${item.supplierCount} ספקים` : (item.supplierCount ? '' : 'ללא ספק'),
    best.packagingKind
      ? ((Number(best.unitPrice) || 0) > 0 ? formatMoney(best.unitPrice) : '')
      : (ppk != null ? `${formatMoney(ppk)}/ק"ג` : ''),
  ].filter(Boolean).join(' · ') || '<span class="catalog-mat-noprice">אין מחיר</span>'}
        </span>
        ${packMeta ? `<span class="catalog-mat-pack">${packMeta.replace(/^\s·\s*/, '')}</span>` : ''}
      </div>`;
  }).join('');
}

function renderCatalogResultsHTML(items) {
  if (items.length === 0) {
    return '<p class="form-hint">אין חומרי גלם — ייבא מ-Excel או הוסף בעריכה</p>';
  }
  const groups = materialGroupsCache;
  if (!groups?.length) {
    return `<div class="catalog-material-list">${renderCatalogRowsHTML(items)}</div>`;
  }
  const sections = splitByMaterialGroups(items, groups, (item) => item.offers);
  let lastRole = null;
  return sections.map(({ group, items: rows }) => {
    const roleHead = group && group.role !== lastRole
      ? `<div class="mat-role-head">${escapeHtml(GROUP_ROLE_LABELS[group.role] || '')}</div>` : '';
    if (group) lastRole = group.role;
    return `${roleHead}
    <div class="mat-group-section${group ? '' : ' mat-group-section--none'}" data-group-id="${group ? group.id : ''}">
      <div class="mat-group-head">
        <span class="mat-group-title">${group ? escapeHtml(group.name) : '⚠️ בלי קבוצה'} <span class="mat-group-count">${rows.length}</span></span>
        ${group
    ? `<span class="mat-group-actions">${rows.length > 1 ? `<button type="button" class="btn btn-secondary btn-sm mat-group-merge" data-merge-group="${group.id}">🔗 איחוד</button>` : ''}<button type="button" class="btn btn-secondary btn-sm mat-group-delete" data-delete-group="${group.id}">🗑 מחיקה</button></span>`
    : `<button type="button" class="btn btn-primary btn-sm" id="mat-group-auto">🪄 שייך אוטומטית</button>`}
      </div>
      <div class="catalog-material-list">${renderCatalogRowsHTML(rows)}</div>
    </div>`;
  }).join('');
}

function bindCatalogMaterialRows(body, container) {
  const { catalog, categories, supMap } = container._catalogState || {};
  body.querySelectorAll('#catalog-results .mat-group-chip').forEach((chip) => {
    const open = (e) => {
      e.stopPropagation();
      e.preventDefault();
      const item = catalog.find((c) => idsEqual(c.primaryId, readId(chip.dataset.groupPick)));
      if (item) openMaterialGroupPicker(container, item, () => refreshCatalogResults(body, container));
    };
    chip.addEventListener('click', open);
    chip.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') open(e); });
  });
  body.querySelectorAll('#catalog-results .mat-group-merge').forEach((btn) => {
    btn.addEventListener('click', () => {
      const gid = btn.dataset.mergeGroup;
      const group = (materialGroupsCache || []).find((g) => g.id === gid);
      const byId = new Map((materialGroupsCache || []).map((g) => [g.id, g]));
      const items = catalog.filter((it) => materialGroupOf(it.offers, byId)?.id === gid);
      if (group && items.length > 1) openGroupMergeModal(group, items, () => refreshCatalogResults(body, container));
    });
  });
  body.querySelectorAll('#catalog-results .mat-group-delete').forEach((btn) => {
    btn.addEventListener('click', () => {
      const gid = btn.dataset.deleteGroup;
      const group = (materialGroupsCache || []).find((g) => g.id === gid);
      const byId = new Map((materialGroupsCache || []).map((g) => [g.id, g]));
      const items = catalog.filter((it) => materialGroupOf(it.offers, byId)?.id === gid);
      if (group && items.length) openGroupDeleteModal(group, items, () => refreshCatalogResults(body, container));
    });
  });
  body.querySelector('#mat-group-auto')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    if (btn.disabled) return;
    btn.disabled = true;
    try {
      const res = await autoAssignMaterialGroups();
      showToast(`שויכו ${res.assigned} חומרים${res.left ? ` · ${res.left} נשארו לשיוך ידני` : ''}`);
      requestAutoBackupNow().catch(() => {});
      await refreshCatalogResults(body, container);
    } catch (err) {
      btn.disabled = false;
      showToast(err.message || 'השיוך נכשל');
    }
  });
  body.querySelectorAll('#catalog-results .catalog-material-row').forEach((row) => {
    row.addEventListener('keydown', (e) => { if (e.key === 'Enter') row.click(); });
    row.addEventListener('click', async () => {
      const primaryId = readId(row.dataset.primaryId);
      const item = catalog.find((c) => idsEqual(c.primaryId, primaryId));
      if (item) openCatalogMaterialDetailModal(container, item, categories, supMap);
    });
  });
}

function updateCatalogResults(body, container) {
  const { catalog } = container._catalogState || {};
  if (!catalog) return;
  const search = (container.dataset.catalogSearch || '').trim().toLowerCase();
  const items = filterCatalogItems(catalog, search, { noPriceOnly: container.dataset.catalogNoPrice === '1' });
  const resultsEl = body.querySelector('#catalog-results');
  if (!resultsEl) return;
  resultsEl.innerHTML = renderCatalogResultsHTML(items);
  bindCatalogMaterialRows(body, container);
}

async function renderCatalogTab(body, container, categories, selectedCatId) {
  const catId = catalogFilterCatId(selectedCatId);
  const search = (container.dataset.catalogSearch || '').trim().toLowerCase();
  const [catalog, suppliers, importUndo] = await Promise.all([
    getMasterMaterialsList(catId || undefined),
    getSuppliers(),
    getSupplierImportUndo(),
  ]);
  const supMap = indexById(suppliers);
  container._catalogState = { catalog, categories, supMap };

  const noPriceOnly = container.dataset.catalogNoPrice === '1';
  const missingCount = catalog.filter(catalogItemMissingPrice).length;
  const items = filterCatalogItems(catalog, search, { noPriceOnly });

  body.innerHTML = `
    ${importUndo ? renderImportUndoBanner(importUndo) : ''}
    <div class="card catalog-intro">
      <div class="filter-row" style="margin-bottom:8px">
        <div class="card-title" style="margin:0">מחסן חומרי גלם</div>
        <button type="button" class="catalog-add-plus" id="catalog-add-material"
          title="הוסף חומר גלם / אריזה / חומר ניקיון"
          aria-label="הוסף למחסן">+</button>
        <div style="flex:1"></div>
        <button type="button" class="btn btn-secondary btn-sm" id="catalog-import-btn">📊 Excel</button>
        <button type="button" class="btn btn-secondary btn-sm" id="catalog-groups-btn">${materialGroupsCache?.length ? '✏️ קבוצות' : '🗂 חלוקה לקבוצות'}</button>
        <button type="button" class="btn btn-primary btn-sm" id="catalog-tidy-btn">🧹 סידור המחסן</button>
      </div>
      <p class="form-hint catalog-intro-hint" style="margin:0">${catalog.length} חומרים · כל חומר מוצג פעם אחת</p>
    </div>
    <div class="card catalog-list-card">
      <div class="catalog-sticky">
      <div class="workspace-chip-row catalog-cat-chips" style="margin-bottom:10px">
        <button type="button" class="workspace-chip${!catId ? ' active' : ''}" data-catalog-cat="${CATALOG_ALL_CAT}">הכל</button>
        ${categories.map((c) => `
          <button type="button" class="workspace-chip${String(c.id) === String(catId) ? ' active' : ''}"
            data-catalog-cat="${c.id}">${renderSupplierCategoryChipLabel(c)}</button>`).join('')}
      </div>
      <div class="catalog-search-row">
        <input type="search" id="catalog-search" class="catalog-search-input"
          placeholder="חיפוש לפי שם..." value="${escapeHtml(container.dataset.catalogSearch || '')}">
        ${missingCount || noPriceOnly ? `<button type="button" class="catalog-noprice-chip${noPriceOnly ? ' active' : ''}" id="catalog-noprice"
          title="הצג רק חומרים שעוד אין להם מחיר">⚠️ חסר מחיר (${missingCount})</button>` : ''}
      </div>
      </div>
      <div id="catalog-results">${renderCatalogResultsHTML(items)}</div>
    </div>
    <input type="file" id="catalog-excel-file" accept=".xlsx,.xls,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv" hidden>`;

  bindImportUndoButton(body, container);
  document.getElementById('catalog-import-btn')?.addEventListener('click', () => {
    document.getElementById('catalog-excel-file')?.click();
  });
  document.getElementById('catalog-excel-file')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const parsed = await parseSupplierFile(file);
      openImportPreview(container, parsed, categories, catId || categories[0]?.id, file.name);
    } catch (err) {
      showToast(err.message || 'שגיאה');
    }
  });

  body.querySelectorAll('[data-catalog-cat]').forEach((btn) => {
    btn.addEventListener('click', () => {
      container.dataset.matCat = btn.dataset.catalogCat || CATALOG_ALL_CAT;
      renderSuppliers(container);
    });
  });

  document.getElementById('catalog-noprice')?.addEventListener('click', (e) => {
    const on = container.dataset.catalogNoPrice !== '1';
    if (on) container.dataset.catalogNoPrice = '1';
    else delete container.dataset.catalogNoPrice;
    e.currentTarget.classList.toggle('active', on);
    updateCatalogResults(body, container);
  });
  document.getElementById('catalog-search')?.addEventListener('input', (e) => {
    container.dataset.catalogSearch = e.target.value;
    updateCatalogResults(body, container);
  });

  bindCatalogMaterialRows(body, container);

  document.getElementById('catalog-tidy-btn')?.addEventListener('click', () => {
    openCatalogTidyMenu(container);
  });
  document.getElementById('catalog-groups-btn')?.addEventListener('click', async () => {
    if (!materialGroupsCache?.length) {
      materialGroupsCache = await ensureMaterialGroups();
      showToast('נוצרה רשימת קבוצות — אפשר לערוך הכל');
    }
    openMaterialGroupsEditor(container);
  });
  document.getElementById('catalog-add-material')?.addEventListener('click', () => {
    openCatalogAddMaterialChooser(container, categories, catId);
  });
}

/** טוען מחדש את רשימת המחסן בלי לבנות את כל המסך — הגלילה נשארת במקום. */
async function refreshCatalogResults(body, container) {
  const state = container._catalogState || {};
  const catId = catalogFilterCatId(container.dataset.matCat);
  materialGroupsCache = await getMaterialGroups().catch(() => null);
  state.catalog = await getMasterMaterialsList(catId || undefined);
  container._catalogState = state;
  updateCatalogResults(body, container);
  const btn = body.querySelector('#catalog-groups-btn');
  if (btn) btn.textContent = materialGroupsCache?.length ? '✏️ קבוצות' : '🗂 חלוקה לקבוצות';
}

/** בחירת קבוצה לחומר — לחיצה אחת על התג, לחיצה שנייה על הקבוצה. */
async function openMaterialGroupPicker(container, item, onDone) {
  const groups = await ensureMaterialGroups();
  materialGroupsCache = groups;
  const current = materialGroupOf(item.offers, new Map(groups.map((g) => [g.id, g])));
  const roleBlock = (role) => {
    const list = groups.filter((g) => g.role === role);
    if (!list.length) return '';
    return `
      <div class="mat-group-pick-role">${escapeHtml(GROUP_ROLE_LABELS[role])}</div>
      <div class="mat-group-pick-list">
        ${list.map((g) => `<button type="button" class="mat-group-pick-btn${current?.id === g.id ? ' active' : ''}"
          data-gid="${g.id}">${escapeHtml(g.name)}</button>`).join('')}
      </div>`;
  };
  openModal({
    title: `לאיזו קבוצה — ${item.name}`,
    bodyHTML: `
      ${GROUP_ROLES.map(roleBlock).join('')}
      <p class="form-hint" style="margin:8px 0 0">קבוצה של אריזות או ניקיון מעבירה את החומר גם לשם.</p>`,
    footerHTML: `
      ${current ? '<button type="button" class="btn btn-secondary" id="mat-group-clear">בלי קבוצה</button>' : ''}
      <button type="button" class="btn btn-secondary modal-cancel">ביטול</button>`,
  });
  document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);
  let busy = false;
  const pick = async (gid) => {
    if (busy) return;
    busy = true;
    try {
      await assignMaterialGroup(item.primaryId, gid);
      closeModal();
      const g = groups.find((x) => x.id === gid);
      showToast(g ? `הועבר ל«${g.name}»` : 'הוסר מהקבוצה');
      await onDone?.();
    } catch (err) {
      busy = false;
      showToast(err.message || 'השמירה נכשלה');
    }
  };
  document.querySelectorAll('.mat-group-pick-btn').forEach((b) => b.addEventListener('click', () => pick(b.dataset.gid)));
  document.getElementById('mat-group-clear')?.addEventListener('click', () => pick(null));
}

/** השורה הראשית של חומר (ברירת המחדל במתכונים, אחרת שורה עם ספק). */
function mergeKeepRowId(item) {
  return item.recipeDefaultId || item.offers.find((o) => o.supplierId)?.id || item.primaryId;
}

/**
 * איחוד חומרים בתוך קבוצה. מסמנים מה לאחד ובוחרים «ראשי».
 * שורה בלי ספק → השם שלה נהיה מילה נרדפת והיא נמחקת (המחיר שלה לא עובר).
 * שורה עם ספק → איחוד רגיל (ספק אחר נשאר כהצעה נוספת תחת אותו חומר).
 */
async function openGroupMergeModal(group, items, onDone) {
  const suppliers = await getSuppliers();
  const supName = new Map(suppliers.map((x) => [String(x.id), x.name]));
  const describe = (item) => {
    const parts = item.offers.map((o) => {
      const sup = o.supplierId ? (supName.get(String(o.supplierId)) || 'ספק') : 'בלי ספק';
      const price = Number(o.unitPrice) > 0 ? ` ${formatMoney(o.unitPrice)}` : '';
      return `${sup}${price}`;
    });
    return parts.join(' · ');
  };
  const sorted = [...items].sort((a, b) => a.name.localeCompare(b.name, 'he'));
  openModal({
    title: `איחוד ב«${group.name}»`,
    bodyHTML: `
      <p class="form-hint" style="margin:0 0 8px">סמן ✓ את מה שזה אותו חומר, ובחר ● את הראשי (זה שנשאר).</p>
      <div class="grp-merge-list">
        ${sorted.map((it) => `
          <label class="grp-merge-row" data-key="${escapeHtml(it.key)}">
            <input type="checkbox" class="grp-merge-pick" value="${escapeHtml(it.key)}">
            <span class="grp-merge-main">
              <span class="grp-merge-name">${escapeHtml(it.name)}</span>
              <span class="grp-merge-meta">${escapeHtml(describe(it))}</span>
              <span class="grp-merge-what"></span>
            </span>
            <span class="grp-merge-keep-wrap" title="ראשי"><input type="radio" name="grp-merge-keep" class="grp-merge-keep" value="${escapeHtml(it.key)}" aria-label="ראשי"></span>
          </label>`).join('')}
      </div>`,
    footerHTML: `
      <button type="button" class="btn btn-secondary modal-cancel">ביטול</button>
      <button type="button" class="btn btn-primary" id="grp-merge-go" disabled>אחד</button>`,
  });
  document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);
  const byKey = new Map(sorted.map((it) => [it.key, it]));
  const goBtn = document.getElementById('grp-merge-go');
  let userKeep = '';
  const state = () => {
    const picked = [...document.querySelectorAll('.grp-merge-pick:checked')].map((c) => c.value);
    let keepKey = picked.includes(userKeep) ? userKeep : '';
    if (picked.length && !keepKey) {
      // ראשי אוטומטי: הראשון שיש לו ספק ומחיר
      keepKey = picked.find((k) => byKey.get(k).offers.some((o) => o.supplierId && Number(o.unitPrice) > 0)) || picked[0];
      const radio = [...document.querySelectorAll('.grp-merge-keep')].find((r) => r.value === keepKey);
      if (radio) radio.checked = true;
    }
    if (!picked.length) document.querySelectorAll('.grp-merge-keep').forEach((r) => { r.checked = false; });
    return { picked, keepKey };
  };
  const refresh = () => {
    const { picked, keepKey } = state();
    document.querySelectorAll('.grp-merge-row').forEach((row) => {
      const key = row.dataset.key;
      const what = row.querySelector('.grp-merge-what');
      row.classList.toggle('is-picked', picked.includes(key));
      row.classList.toggle('is-keep', key === keepKey && picked.includes(key));
      if (!picked.includes(key)) { what.textContent = ''; return; }
      if (key === keepKey) { what.textContent = '● ראשי — נשאר'; return; }
      const offers = byKey.get(key).offers;
      const noSup = offers.filter((o) => !o.supplierId).length;
      const withSup = offers.length - noSup;
      what.textContent = [
        noSup ? '→ שם נרדף, נמחק (המחיר שלו לא עובר)' : '',
        withSup ? '→ מתאחד (ספק ומחיר נשמרים)' : '',
      ].filter(Boolean).join(' · ');
    });
    goBtn.disabled = picked.length < 2;
    goBtn.textContent = picked.length >= 2 ? `אחד ${picked.length}` : 'אחד';
  };
  document.querySelectorAll('.grp-merge-pick').forEach((c) => c.addEventListener('change', refresh));
  document.querySelectorAll('.grp-merge-keep').forEach((r) => r.addEventListener('change', () => {
    userKeep = r.value;
    const cb = [...document.querySelectorAll('.grp-merge-pick')].find((c) => c.value === r.value);
    if (cb) cb.checked = true;
    refresh();
  }));
  goBtn.addEventListener('click', async () => {
    if (goBtn.disabled) return;
    const { picked, keepKey } = state();
    if (picked.length < 2 || !keepKey) return;
    const keepItem = byKey.get(keepKey);
    const keepId = mergeKeepRowId(keepItem);
    const dropRows = [];
    const mergeRows = [];
    for (const key of picked) {
      if (key === keepKey) continue;
      for (const o of byKey.get(key).offers) (o.supplierId ? mergeRows : dropRows).push(o.id);
    }
    // שורות בלי ספק של הראשי עצמו (אם יש) — גם הן נספגות כשם
    for (const o of keepItem.offers) if (!o.supplierId && o.id !== keepId) dropRows.push(o.id);
    goBtn.disabled = true;
    try {
      if (dropRows.length) await absorbMaterialsAsSynonyms(keepId, dropRows);
      if (mergeRows.length) await mergeSelectedRawMaterials(keepId, mergeRows);
      closeModal();
      showToast(`אוחדו ${picked.length - 1} לתוך «${keepItem.name}»`);
      requestAutoBackupNow().catch(() => {});
      await onDone?.();
    } catch (err) {
      goBtn.disabled = false;
      showToast(err.message || 'האיחוד נכשל');
    }
  });
}

/**
 * מחיקת כמה חומרים שלמים (כל השורות אצל כל הספקים) מתוך קבוצה.
 * מתכונים לא נשברים (השורה נשארת בשם ובכמות, בלי מחיר). חומר עם מלאי / אצוות / חוסר / מנה / אריזת מוצר — נעול.
 */
async function openGroupDeleteModal(group, items, onDone) {
  const sorted = [...items].sort((a, b) => a.name.localeCompare(b.name, 'he'));
  const info = new Map();
  for (const it of sorted) {
    const ids = it.offers.map((o) => o.id);
    const blockers = [];
    const recipes = new Set();
    for (const id of ids) {
      const r = await materialDeleteBlockers(id);
      r.blockers.forEach((b) => blockers.push(b));
      r.recipes.forEach((x) => recipes.add(x.recipeName));
    }
    const priced = it.offers.some((o) => (Number(o.unitPrice) || 0) > 0);
    const withSup = it.offers.some((o) => o.supplierId);
    info.set(it.key, { ids, blockers: [...new Set(blockers)], recipes: [...recipes], priced, withSup });
  }
  openModal({
    title: `מחיקה מ«${group.name}»`,
    bodyHTML: `
      <p class="form-hint" style="margin:0 0 8px">סמן ✓ מה למחוק — כל החומר, אצל כל הספקים. מתכונים לא נשברים: השורה נשארת בשם ובכמות, רק בלי מחיר.</p>
      <div class="grp-merge-list">
        ${sorted.map((it) => {
    const x = info.get(it.key);
    const meta = [
      x.withSup ? 'יש ספק' : 'בלי ספק',
      x.priced ? 'יש מחיר' : 'בלי מחיר',
      x.recipes.length ? `ב-${x.recipes.length} מתכונים` : 'לא במתכונים',
    ].join(' · ');
    return `
          <label class="grp-merge-row${x.blockers.length ? ' is-locked' : ''}">
            <input type="checkbox" class="grp-del-pick" value="${escapeHtml(it.key)}" ${x.blockers.length ? 'disabled' : ''}>
            <span class="grp-merge-main">
              <span class="grp-merge-name">${escapeHtml(it.name)}</span>
              <span class="grp-merge-meta">${escapeHtml(meta)}</span>
              ${x.blockers.length ? `<span class="grp-merge-what">🔒 ${escapeHtml(x.blockers.join(' · '))}</span>` : ''}
              ${x.recipes.length ? `<span class="grp-merge-meta">${escapeHtml(x.recipes.slice(0, 4).join(', '))}${x.recipes.length > 4 ? '…' : ''}</span>` : ''}
            </span>
          </label>`;
  }).join('')}
      </div>`,
    footerHTML: `
      <button type="button" class="btn btn-secondary modal-cancel">ביטול</button>
      <button type="button" class="btn btn-danger" id="grp-del-go" disabled>מחק</button>`,
  });
  document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);
  const go = document.getElementById('grp-del-go');
  const picked = () => [...document.querySelectorAll('.grp-del-pick:checked')].map((c) => c.value);
  document.querySelectorAll('.grp-del-pick').forEach((c) => c.addEventListener('change', () => {
    const n = picked().length;
    go.disabled = !n;
    go.textContent = n ? `מחק ${n}` : 'מחק';
    c.closest('.grp-merge-row')?.classList.toggle('is-picked', c.checked);
  }));
  go.addEventListener('click', async () => {
    const keys = picked();
    if (!keys.length || go.disabled) return;
    const names = sorted.filter((it) => keys.includes(it.key)).map((it) => it.name);
    const pricedInRecipes = keys.filter((k) => info.get(k).priced && info.get(k).recipes.length).length;
    const msg = [`למחוק ${keys.length} חומרים?\n${names.slice(0, 8).join(', ')}${names.length > 8 ? '…' : ''}`];
    if (pricedInRecipes) msg.push(`⚠️ ל-${pricedInRecipes} מהם יש מחיר והם במתכונים — עלות המתכונים תרד.`);
    if (!confirm(msg.join('\n\n'))) return;
    go.disabled = true;
    try {
      const ids = keys.flatMap((k) => info.get(k).ids);
      const { deleted, skipped } = await deleteRawMaterialsKeepRecipes(ids);
      closeModal();
      showToast(skipped.length ? `נמחקו ${deleted.length} שורות, ${skipped.length} נעולות` : `נמחקו ${keys.length} חומרים`);
      requestAutoBackupNow().catch(() => {});
      await onDone?.();
    } catch (err) {
      go.disabled = false;
      showToast(err.message || 'המחיקה נכשלה');
    }
  });
}

/** עריכה מלאה של הקבוצות: שם, סדר, סוג (גלם/אריזות/ניקיון), הוספה ומחיקה. */
async function openMaterialGroupsEditor(container) {
  let groups = orderMaterialGroups((await ensureMaterialGroups()).map((g) => ({ ...g })));
  const counts = new Map();
  for (const m of await getRawMaterials()) {
    if (m.groupId) counts.set(String(m.groupId), (counts.get(String(m.groupId)) || 0) + 1);
  }

  const readInputs = () => {
    document.querySelectorAll('.mat-groups-edit-row').forEach((row) => {
      const g = groups.find((x) => x.id === row.dataset.gid);
      if (!g) return;
      g.name = row.querySelector('.mg-name')?.value ?? g.name;
      const role = row.querySelector('.mg-role')?.value;
      if (role && role !== g.role) {
        g.role = role;
        g.sortOrder = 1e6; // לסוף הרשימה של הסוג החדש
      }
    });
  };
  const renumber = () => {
    for (const role of GROUP_ROLES) {
      groups.filter((g) => g.role === role)
        .sort((a, b) => a.sortOrder - b.sortOrder)
        .forEach((g, i) => { g.sortOrder = i + 1; });
    }
    groups = orderMaterialGroups(groups);
  };
  const render = () => {
    renumber();
    const host = document.getElementById('mat-groups-edit');
    if (!host) return;
    host.innerHTML = GROUP_ROLES.map((role) => {
      const list = groups.filter((g) => g.role === role);
      return `
        <div class="mat-group-pick-role">${escapeHtml(GROUP_ROLE_LABELS[role])}</div>
        ${list.map((g, i) => `
          <div class="mat-groups-edit-row" data-gid="${g.id}">
            <button type="button" class="mg-move" data-dir="-1" ${i === 0 ? 'disabled' : ''} aria-label="למעלה">▲</button>
            <button type="button" class="mg-move" data-dir="1" ${i === list.length - 1 ? 'disabled' : ''} aria-label="למטה">▼</button>
            <input type="text" class="mg-name" value="${escapeHtml(g.name)}" maxlength="40">
            <select class="mg-role" aria-label="סוג">
              ${GROUP_ROLES.map((r) => `<option value="${r}"${r === g.role ? ' selected' : ''}>${escapeHtml(GROUP_ROLE_LABELS[r])}</option>`).join('')}
            </select>
            <span class="mg-count" title="חומרים בקבוצה">${counts.get(g.id) || 0}</span>
            <button type="button" class="mg-del" aria-label="מחק קבוצה">🗑</button>
          </div>`).join('')}
        <button type="button" class="btn btn-secondary btn-sm mg-add" data-role="${role}">+ קבוצה ב${escapeHtml(GROUP_ROLE_LABELS[role])}</button>`;
    }).join('');
    host.querySelectorAll('.mg-move').forEach((b) => b.addEventListener('click', () => {
      readInputs();
      const id = b.closest('.mat-groups-edit-row').dataset.gid;
      const g = groups.find((x) => x.id === id);
      const list = groups.filter((x) => x.role === g.role);
      const i = list.indexOf(g);
      const other = list[i + Number(b.dataset.dir)];
      if (!other) return;
      [g.sortOrder, other.sortOrder] = [other.sortOrder, g.sortOrder];
      render();
    }));
    host.querySelectorAll('.mg-role').forEach((sel) => sel.addEventListener('change', () => { readInputs(); render(); }));
    host.querySelectorAll('.mg-del').forEach((b) => b.addEventListener('click', () => {
      readInputs();
      const id = b.closest('.mat-groups-edit-row').dataset.gid;
      const g = groups.find((x) => x.id === id);
      const n = counts.get(id) || 0;
      if (n && !confirm(`למחוק את «${g.name}»? ${n} חומרים יחזרו ל«בלי קבוצה» (החומרים עצמם לא נמחקים).`)) return;
      groups = groups.filter((x) => x.id !== id);
      render();
    }));
    host.querySelectorAll('.mg-add').forEach((b) => b.addEventListener('click', () => {
      readInputs();
      groups.push({ id: `g-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`, name: 'קבוצה חדשה', role: b.dataset.role, sortOrder: 1e6, match: [] });
      render();
      const inputs = host.querySelectorAll(`.mat-groups-edit-row .mg-name`);
      const last = [...inputs].find((inp) => inp.value === 'קבוצה חדשה');
      last?.focus();
      last?.select();
    }));
  };

  openModal({
    title: 'קבוצות במחסן',
    bodyHTML: '<div id="mat-groups-edit" class="mat-groups-edit"></div>',
    footerHTML: `
      <button type="button" class="btn btn-secondary modal-cancel">ביטול</button>
      <button type="button" class="btn btn-primary" id="mat-groups-save">שמור</button>`,
  });
  render();
  document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);
  document.getElementById('mat-groups-save')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    if (btn.disabled) return;
    readInputs();
    if (groups.some((g) => !String(g.name || '').trim())) { showToast('לכל קבוצה צריך שם'); return; }
    btn.disabled = true;
    try {
      const res = await saveMaterialGroups(groups);
      materialGroupsCache = res.groups;
      closeModal();
      showToast(res.cleared ? `נשמר · ${res.cleared} חומרים חזרו ל«בלי קבוצה»` : 'הקבוצות נשמרו');
      requestAutoBackupNow().catch(() => {});
      await renderSuppliers(container);
    } catch (err) {
      btn.disabled = false;
      showToast(err.message || 'השמירה נכשלה');
    }
  });
}

function catalogCategoriesOfKind(categories, kind) {
  return (categories || []).filter((c) => {
    if (kind === 'cleaning') return isCleaningSupplierCategory(c);
    if (kind === 'packaging') return isPackagingSupplierCategory(c);
    return !isCleaningSupplierCategory(c) && !isPackagingSupplierCategory(c);
  });
}

async function openAddMaterialForCategory(container, category) {
  if (!category?.id) {
    showToast('אין קטגוריה מתאימה — צור אחת בעריכה');
    return;
  }
  const suppliers = await getSuppliers();
  await openAddMaterialModal(container, category.id, suppliers, category);
}

function openCatalogAddMaterialChooser(container, categories, selectedCatId) {
  const selected = selectedCatId
    ? findById(categories, selectedCatId)
    : null;

  const pickKind = async (kind) => {
    if (kind === 'cleaning') {
      await ensureCleaningSupplierCategory().catch(() => {});
    }
    const fresh = await getSupplierCategories();
    const matches = catalogCategoriesOfKind(fresh, kind);
    if (!matches.length) {
      showToast(kind === 'packaging'
        ? 'אין קטגוריית אריזות — צור אחת בלשונית עריכה'
        : 'אין קטגוריה מתאימה — צור אחת בלשונית עריכה');
      return;
    }
    if (matches.length === 1) {
      closeModal();
      await openAddMaterialForCategory(container, matches[0]);
      return;
    }
    openModal({
      title: kind === 'cleaning' ? 'בחר קטגוריית ניקיון' : (kind === 'packaging' ? 'בחר קטגוריית אריזות' : 'בחר קטגוריית חומרי גלם'),
      bodyHTML: `
        <div class="catalog-add-kind-list">
          ${matches.map((c) => `
            <button type="button" class="btn btn-secondary catalog-add-kind-btn" data-add-cat="${c.id}">
              ${renderSupplierCategoryChipLabel(c)}
            </button>`).join('')}
        </div>`,
      footerHTML: '<button type="button" class="btn btn-secondary modal-cancel">ביטול</button>',
    });
    document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);
    document.querySelectorAll('[data-add-cat]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const cat = findById(matches, btn.dataset.addCat);
        closeModal();
        await openAddMaterialForCategory(container, cat);
      });
    });
  };

  openModal({
    title: 'הוסף למחסן',
    bodyHTML: `
      <p class="form-hint" style="margin-top:0">מה להוסיף?</p>
      <div class="catalog-add-kind-list">
        <button type="button" class="btn btn-secondary catalog-add-kind-btn" data-add-kind="raw">חומר גלם</button>
        <button type="button" class="btn btn-secondary catalog-add-kind-btn" data-add-kind="packaging">📦 אריזה</button>
        <button type="button" class="btn btn-secondary catalog-add-kind-btn" data-add-kind="cleaning">🧹 חומר ניקיון</button>
      </div>
      ${selected ? `<p class="form-hint">המסנן הפעיל: ${renderSupplierCategoryChipLabel(selected)} — אפשר להוסיף ישר לקטגוריה זו</p>
        <button type="button" class="btn btn-primary catalog-add-kind-btn" id="catalog-add-in-filter">הוסף ל«${escapeHtml(selected.name)}»</button>` : ''}`,
    footerHTML: '<button type="button" class="btn btn-secondary modal-cancel">ביטול</button>',
  });
  document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);
  document.querySelectorAll('[data-add-kind]').forEach((btn) => {
    btn.addEventListener('click', () => pickKind(btn.dataset.addKind));
  });
  document.getElementById('catalog-add-in-filter')?.addEventListener('click', async () => {
    closeModal();
    await openAddMaterialForCategory(container, selected);
  });
}

function pickBestOffer(offers) {
  if (!offers?.length) return { unitPrice: 0, packageWeightGrams: null };
  const priced = offers.filter((o) => (o.unitPrice || 0) > 0);
  if (priced.length) {
    return priced.reduce((best, o) => ((o.unitPrice < best.unitPrice) ? o : best), priced[0]);
  }
  return offers[0];
}

function formatWeightGrams(grams) {
  if (!grams) return '—';
  if (grams >= 1000) return `${(grams / 1000).toFixed(grams % 1000 === 0 ? 0 : 2)} ק"ג`;
  return `${grams} גרם`;
}

/** כמות באריזה של חומר לפי ליטר (נשמר כמ"ל ב-packageWeightGrams) */
function formatLiters(ml) {
  const l = (Number(ml) || 0) / 1000;
  if (!(l > 0)) return '—';
  return `${Number.isInteger(l) ? l : l.toFixed(2)} ליטר`;
}

function readLiterModeFromForm() {
  if (!document.getElementById('mat-by-liter')?.checked) return null;
  return sanitizeKgPerLiter(document.getElementById('mat-kg-per-liter')?.value) ?? OIL_KG_PER_LITER;
}

function syncLiterModeLabels() {
  const byLiter = !!document.getElementById('mat-by-liter')?.checked;
  const priceLabel = document.getElementById('mat-price-per-kg-label');
  const qtyLabel = document.getElementById('mat-package-qty-label');
  const densityRow = document.getElementById('mat-kg-per-liter-row');
  if (priceLabel) priceLabel.textContent = byLiter ? 'מחיר לליטר (₪)' : 'מחיר לקילו (₪)';
  if (qtyLabel) qtyLabel.textContent = byLiter ? 'כמות באריזה (ליטר)' : 'כמות באריזה (ק"ג)';
  if (densityRow) densityRow.hidden = !byLiter;
}

function readMaterialPricingFromForm() {
  return rawMaterialPricingFromPerKg({
    pricePerKg: document.getElementById('mat-price-per-kg')?.value,
    packageWeightKg: document.getElementById('mat-package-qty')?.value,
  });
}

function renderMaterialPricingDetailsHTML(mat, { simple = false } = {}) {
  if (simple) {
    return `
    <div class="material-pricing-grid">
      <div class="material-pricing-cell">
        <span class="material-pricing-label">מחיר ליחידה</span>
        <strong>${(mat.unitPrice || 0) > 0 ? formatMoney(mat.unitPrice) : '—'}</strong>
      </div>
    </div>`;
  }
  const purchasePerKg = getMaterialPurchasePricePerKg(mat);
  const processedPerKg = getMaterialProcessedPricePerKg(mat);
  const loss = materialProcessingLoss(mat);
  const lossHint = loss ? processingLossText(loss) : '';
  const effectivePerKg = getMaterialEffectivePricePerKg(mat);
  const literKg = sanitizeKgPerLiter(mat?.kgPerLiter);
  if (literKg != null) {
    const perKg = pricePerKgFromPerLiter(purchasePerKg, literKg);
    return `
    <div class="material-pricing-grid material-pricing-grid-4">
      <div class="material-pricing-cell">
        <span class="material-pricing-label">מחיר לליטר</span>
        <strong>${purchasePerKg != null ? `${formatMoney(purchasePerKg)}/ליטר` : '—'}</strong>
      </div>
      <div class="material-pricing-cell is-processed">
        <span class="material-pricing-label">מחיר לק"ג</span>
        <strong>${perKg != null ? `${formatMoney(perKg)}/ק"ג` : '—'}</strong>
      </div>
      <div class="material-pricing-cell">
        <span class="material-pricing-label">כמות באריזה</span>
        <strong>${formatLiters(mat.packageWeightGrams)}</strong>
      </div>
      <div class="material-pricing-cell">
        <span class="material-pricing-label">מחיר לאריזה</span>
        <strong>${formatMoney(mat.unitPrice || 0)}</strong>
      </div>
    </div>
    <p class="form-hint material-effective-hint">נקנה לפי ליטר · ליטר שוקל ${literKg} ק"ג · במתכון: ליטר × ${literKg} = ק"ג${processedPerKg ? ` · מחיר לאחר עיבוד ${formatMoney(processedPerKg)}/ק"ג` : ''}</p>`;
  }
  return `
    <div class="material-pricing-grid material-pricing-grid-4">
      <div class="material-pricing-cell">
        <span class="material-pricing-label">מחיר לקילו</span>
        <strong>${purchasePerKg != null ? `${formatMoney(purchasePerKg)}/ק"ג` : '—'}</strong>
      </div>
      <div class="material-pricing-cell">
        <span class="material-pricing-label">כמות באריזה</span>
        <strong>${formatWeightGrams(mat.packageWeightGrams)}</strong>
      </div>
      <div class="material-pricing-cell">
        <span class="material-pricing-label">מחיר לאריזה</span>
        <strong>${formatMoney(mat.unitPrice || 0)}</strong>
      </div>
      <div class="material-pricing-cell${processedPerKg ? ' is-processed' : ''}">
        <span class="material-pricing-label">מחיר לאחר עיבוד</span>
        <strong>${processedPerKg != null ? `${formatMoney(processedPerKg)}/ק"ג` : '—'}</strong>
      </div>
    </div>
    ${lossHint ? `<p class="form-hint material-loss-hint">${lossHint}</p>` : ''}
    ${processedPerKg && effectivePerKg != null
    ? `<p class="form-hint material-effective-hint">לחישוב במתכונים: <strong>${formatMoney(effectivePerKg)}/ק"ג</strong></p>`
    : ''}`;
}

/** «מאבד 43.3% בעיבוד · מכל 1 ק״ג נשארים 567 גרם (אובדים 433 גרם)» */
function processingLossText(loss) {
  const fmt = (n) => String(Math.round(n * 10) / 10);
  if (loss.lossPct >= 0) {
    return `⚖️ מאבד <strong>${fmt(loss.lossPct)}%</strong> בעיבוד · מכל 1 ק״ג נשארים <strong>${loss.keptGramsPerKg} גרם</strong> (אובדים ${loss.lostGramsPerKg} גרם)`;
  }
  return `⚖️ עולה ב־<strong>${fmt(-loss.lossPct)}%</strong> בעיבוד · מכל 1 ק״ג יוצאים <strong>${loss.keptGramsPerKg} גרם</strong>`;
}

function updateProcessedLossPreview() {
  const el = document.getElementById('mat-processed-loss');
  if (!el) return;
  const { unitPrice, packageWeightGrams } = readMaterialPricingFromForm();
  const literKg = readLiterModeFromForm();
  const processed = sanitizeProcessedPricePerKg(document.getElementById('mat-processed-price')?.value);
  const loss = processed != null
    ? materialProcessingLoss({ unitPrice, packageWeightGrams, kgPerLiter: literKg, processedPricePerKg: processed })
    : null;
  el.innerHTML = loss ? processingLossText(loss) : '';
}

function updateMaterialPricePreview() {
  const preview = document.getElementById('mat-package-price-preview');
  if (!preview) return;
  const { unitPrice, packageWeightGrams } = readMaterialPricingFromForm();
  const perKg = getMaterialPurchasePricePerKg({ unitPrice, packageWeightGrams });
  const parts = [];
  const literKg = readLiterModeFromForm();
  if (literKg != null) {
    const perLiter = perKg ?? (Number(document.getElementById('mat-price-per-kg')?.value) || null);
    if (unitPrice > 0 && packageWeightGrams) parts.push(`מחיר לאריזה: ${formatMoney(unitPrice)}`);
    const converted = pricePerKgFromPerLiter(perLiter, literKg);
    if (converted != null) parts.push(`${formatMoney(perLiter)}/ליטר = ${formatMoney(converted)}/ק"ג`);
    preview.textContent = parts.join(' · ');
    return;
  }
  if (unitPrice > 0 && packageWeightGrams) {
    parts.push(`מחיר לאריזה: ${formatMoney(unitPrice)}`);
  }
  if (perKg != null && packageWeightGrams) {
    parts.push(`${formatMoney(perKg)}/ק"ג`);
  }
  preview.textContent = parts.join(' · ');
}

function bindMaterialPricePreviewFields() {
  const processedEl = document.getElementById('mat-processed-price');
  // שינוי מחיר קנייה: היחס נשאר, המחיר לאחר עיבוד מתעדכן
  const followYield = () => {
    const yieldPct = Number(processedEl?.dataset.yield);
    if (!processedEl || !(yieldPct > 0) || processedEl.value === '') return;
    const { unitPrice, packageWeightGrams } = readMaterialPricingFromForm();
    const literKg = readLiterModeFromForm();
    let perKg = getMaterialPurchasePricePerKg({ unitPrice, packageWeightGrams });
    if (literKg != null) perKg = pricePerKgFromPerLiter(perKg, literKg);
    if (perKg > 0) processedEl.value = String(Math.round((perKg / (yieldPct / 100)) * 100) / 100);
  };
  ['mat-price-per-kg', 'mat-package-qty', 'mat-kg-per-liter'].forEach((id) => {
    document.getElementById(id)?.addEventListener('input', () => {
      updateMaterialPricePreview();
      followYield();
      updateProcessedLossPreview();
    });
  });
  // שינוי מחיר לאחר עיבוד: היחס (אחוז ומשקל שאבדו) מתעדכן
  processedEl?.addEventListener('input', () => {
    updateProcessedLossPreview();
    const { unitPrice, packageWeightGrams } = readMaterialPricingFromForm();
    const loss = materialProcessingLoss({ unitPrice, packageWeightGrams, kgPerLiter: readLiterModeFromForm(), processedPricePerKg: processedEl.value });
    processedEl.dataset.yield = loss ? String(loss.yieldPct) : '';
  });
  document.getElementById('mat-by-liter')?.addEventListener('change', () => {
    syncLiterModeLabels();
    updateMaterialPricePreview();
    updateProcessedLossPreview();
  });
  syncLiterModeLabels();
  updateMaterialPricePreview();
  updateProcessedLossPreview();
}

async function openCatalogMaterialDetailModal(container, catalogItem, categories, supMap) {
  const [history, suppliers] = await Promise.all([
    getCombinedPriceHistory(catalogItem.primaryId),
    getSuppliers(),
  ]);
  const selectedOffer = pickBestOffer(catalogItem.offers);

  openModal({
    title: escapeHtml(catalogItem.name),
    modalClass: 'modal-catalog-material',
    bodyHTML: `
      ${renderMaterialPricingDetailsHTML(selectedOffer)}
      <div class="catalog-offers-section">
        <div class="filter-row" style="margin-bottom:8px">
          <h4 class="material-detail-subtitle" style="margin:0;flex:1">הצעות מספקים</h4>
          <button type="button" class="btn btn-secondary btn-sm" id="catalog-assign-sup">+ שייך לספק</button>
        </div>
        ${catalogItem.offers.length
    ? `<table class="catalog-offers-table">
          <thead><tr><th>ספק</th><th>מק״ט</th><th>מחיר/ק"ג</th><th>כמות באריזה</th><th>מחיר לאריזה</th><th>לאחר עיבוד</th><th>מתכונים</th><th></th></tr></thead>
          <tbody>
            ${catalogItem.offers.map((o) => {
    const ppk = getMaterialPurchasePricePerKg(o);
    const processed = getMaterialProcessedPricePerKg(o);
    const isDefault = !!o.isRecipeDefault;
    const aliasName = normalizeMaterialKey(o.name) !== normalizeMaterialKey(catalogItem.name)
      ? `<div class="form-hint">${escapeHtml(o.name)}</div>` : '';
    const skuText = getMaterialSkuLines(o).map((line) => {
      const parts = [line.sku ? `מק״ט ${line.sku}` : 'בלי מק״ט'];
      if (!line.primary) parts.push('נוסף');
      if (line.packageWeightGrams) parts.push(formatWeightGrams(line.packageWeightGrams));
      return parts.join(' · ');
    }).join('<br>');
    const canUnlink = normalizeMaterialKey(o.name) !== normalizeMaterialKey(catalogItem.name);
    return `
            <tr data-offer-id="${o.id}" class="${isDefault ? 'is-recipe-default' : ''}">
              <td>${aliasName}${escapeHtml(o.supplierId ? mapGetById(supMap, o.supplierId) || '—' : 'ללא ספק')}${isDefault ? ' <span class="recipe-default-badge">★</span>' : ''}</td>
              <td>${skuText}</td>
              <td>${ppk != null ? formatMoney(ppk) : '—'}</td>
              <td>${formatWeightGrams(o.packageWeightGrams)}</td>
              <td>${formatMoney(o.unitPrice)}</td>
              <td>${processed != null ? `${formatMoney(processed)}/ק"ג` : '—'}</td>
              <td>
                <button type="button" class="btn btn-sm ${isDefault ? 'btn-primary' : 'btn-secondary'} set-recipe-default" data-id="${o.id}" data-on="${isDefault ? '1' : '0'}" title="${isDefault ? 'הסר ברירת מחדל' : 'סמן כברירת מחדל למתכונים'}">
                  ${isDefault ? '★ ברירת מחדל' : 'סמן ברירת מחדל'}
                </button>
              </td>
              <td>
                <button type="button" class="btn btn-secondary btn-sm edit-catalog-offer" data-id="${o.id}">✏️</button>
                ${canUnlink ? `<button type="button" class="btn btn-secondary btn-sm unlink-synonym" data-id="${o.id}">נתק</button>` : ''}
              </td>
            </tr>`;
  }).join('')}
          </tbody>
        </table>`
    : '<p class="form-hint">אין שיוך לספקים עדיין</p>'}
      </div>
      <p class="form-hint">הכוכב קובע איזו שורה נכנסת למתכון. אם מולא מחיר לאחר עיבוד — המתכון מציג אותו, ומחיר הקילו נשאר מחיר הרכישה. «נתק» מוריד כינוי בלי למחוק שורה.</p>
      <div class="material-detail-history">
        <h4 class="material-detail-subtitle">היסטוריית מחירים</h4>
        ${renderCombinedPriceHistoryHTML(history, 'אין היסטוריה')}
      </div>`,
    footerHTML: `<button type="button" class="btn btn-danger btn-sm" id="catalog-delete-material" style="margin-inline-end:auto">🗑 מחק מהמחסן</button>
      <button type="button" class="btn btn-secondary modal-cancel">סגור</button>`,
  });

  document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);
  bindPriceHistoryDelete();
  document.getElementById('catalog-delete-material')?.addEventListener('click', async () => {
    const ids = catalogItem.offers.map((o) => o.id);
    const recipes = new Set();
    const blocked = [];
    for (const id of ids) {
      const info = await materialDeleteBlockers(id);
      info.recipes.forEach((r) => recipes.add(r.recipeName));
      if (info.blockers.length) blocked.push(info.blockers.join(' · '));
    }
    if (blocked.length) {
      showToast(`אי אפשר למחוק: ${blocked[0]}`);
      return;
    }
    const priced = catalogItem.offers.some((o) => (Number(o.unitPrice) || 0) > 0);
    const msg = [`למחוק את «${catalogItem.name}» מהמחסן (${ids.length} שורות)?`];
    if (recipes.size) msg.push(`המתכונים לא נשברים: השורה «${catalogItem.name}» נשארת ב־${[...recipes].slice(0, 5).join(', ')}${recipes.size > 5 ? '…' : ''}, רק בלי מחיר.`);
    if (priced) msg.push('⚠️ יש לחומר מחיר — עלות המתכונים שמשתמשים בו תרד.');
    if (!confirm(msg.join('\n\n'))) return;
    try {
      const { deleted, skipped } = await deleteRawMaterialsKeepRecipes(ids);
      showToast(skipped.length ? `נמחקו ${deleted.length}, לא נמחקו ${skipped.length}` : `«${catalogItem.name}» נמחק מהמחסן`);
      requestAutoBackupNow().catch(() => {});
      closeModal();
      await renderSuppliers(container);
    } catch (e) {
      showToast(e.message || 'שגיאה במחיקה');
    }
  });
  document.getElementById('catalog-assign-sup')?.addEventListener('click', () => {
    closeModal();
    setTimeout(() => openAssignMaterialModal(container, catalogItem, categories, suppliers), 200);
  });
  document.querySelectorAll('.set-recipe-default').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        const id = readId(btn.dataset.id);
        const currentlyOn = btn.dataset.on === '1';
        await setRawMaterialRecipeDefault(id, !currentlyOn);
        showToast(currentlyOn ? 'בוטלה ברירת המחדל' : 'סומן כברירת מחדל למתכונים ✓');
        requestAutoBackupNow().catch(() => {});
        closeModal();
        await renderSuppliers(container);
        const catalog = await getMasterMaterialsList();
        const nextItem = catalog.find((c) => c.offers.some((o) => o.id === id))
          || catalog.find((c) => c.primaryId === catalogItem.primaryId);
        if (nextItem) openCatalogMaterialDetailModal(container, nextItem, categories, supMap);
      } catch (e) {
        showToast(e.message || 'שגיאה');
      }
    });
  });
  document.querySelectorAll('.unlink-synonym').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const offer = findById(catalogItem.offers, btn.dataset.id);
      if (!offer) return;
      if (!confirm(`לנתק את «${offer.name}» מהכותרת «${catalogItem.name}»? השורה נשארת, והמתכון יפסיק לראות אותה דרך הכינוי.`)) return;
      try {
        await unlinkMaterialSynonym(catalogItem.primaryId, offer.name);
        showToast('הכינוי נותק');
        requestAutoBackupNow().catch(() => {});
        closeModal();
        await renderSuppliers(container);
      } catch (e) {
        showToast(e.message || 'שגיאה');
      }
    });
  });
  document.querySelectorAll('.edit-catalog-offer').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const mat = findById(catalogItem.offers, btn.dataset.id);
      if (mat) {
        closeModal();
        switchSupplierTab('edit');
        setTimeout(() => openEditMaterialModal(container, mat), 300);
      }
    });
  });
}

function openAssignMaterialModal(container, catalogItem, categories, suppliers) {
  const defaultCat = catalogItem.supplierCategoryId || categories[0]?.id;
  openModal({
    title: `שיוך «${escapeHtml(catalogItem.name)}» לספק`,
    bodyHTML: `
      <div class="form-group"><label>קטגוריה</label>
        <select id="assign-cat">
          ${categories.map((c) => `<option value="${c.id}"${c.id === defaultCat ? ' selected' : ''}>${escapeHtml(c.name)}</option>`).join('')}
        </select>
      </div>
      <div class="form-group"><label>ספק</label>
        <select id="assign-supplier">
          <option value="">— בחר ספק —</option>
          ${suppliers.map((s) => `<option value="${s.id}" data-cat="${s.categoryId}">${escapeHtml(s.name)}</option>`).join('')}
        </select>
      </div>
      <div class="form-group"><label>מחיר לקילו (₪)</label><input type="number" id="assign-price-per-kg" min="0" step="0.01"></div>
      <div class="form-group"><label>כמות באריזה (ק&quot;ג)</label><input type="number" id="assign-package-qty" min="0" step="0.001" placeholder="למשל 1"></div>
      <p class="form-hint" id="assign-package-price-preview"></p>
      <div class="form-group"><label>יחידה</label><input type="text" id="assign-unit" value="ק&quot;ג"></div>`,
    footerHTML: `<button class="btn btn-secondary modal-cancel">ביטול</button><button class="btn btn-primary" id="save-assign">שמור</button>`,
  });

  const catSelect = document.getElementById('assign-cat');
  const supSelect = document.getElementById('assign-supplier');
  const filterSuppliers = () => {
    const catId = catSelect?.value;
    supSelect?.querySelectorAll('option[data-cat]').forEach((opt) => {
      opt.hidden = !idsEqual(opt.dataset.cat, catId);
    });
  };
  catSelect?.addEventListener('change', filterSuppliers);
  filterSuppliers();

  const updateAssignPricePreview = () => {
    const preview = document.getElementById('assign-package-price-preview');
    if (!preview) return;
    const { unitPrice, packageWeightGrams } = rawMaterialPricingFromPerKg({
      pricePerKg: document.getElementById('assign-price-per-kg')?.value,
      packageWeightKg: document.getElementById('assign-package-qty')?.value,
    });
    preview.textContent = unitPrice > 0 && packageWeightGrams
      ? `מחיר לאריזה: ${formatMoney(unitPrice)}`
      : '';
  };
  ['assign-price-per-kg', 'assign-package-qty'].forEach((id) => {
    document.getElementById(id)?.addEventListener('input', updateAssignPricePreview);
  });

  document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);
  document.getElementById('save-assign')?.addEventListener('click', async () => {
    try {
      const supplierId = readId(document.getElementById('assign-supplier')?.value);
      if (!supplierId) throw new Error('בחר ספק');
      const pricing = rawMaterialPricingFromPerKg({
        pricePerKg: document.getElementById('assign-price-per-kg')?.value,
        packageWeightKg: document.getElementById('assign-package-qty')?.value,
      });
      await assignMaterialToSupplier({
        name: catalogItem.name,
        supplierCategoryId: readId(document.getElementById('assign-cat')?.value),
        supplierId,
        unitPrice: pricing.unitPrice,
        packageWeightGrams: pricing.packageWeightGrams,
        unit: document.getElementById('assign-unit')?.value,
      });
      closeModal();
      showToast('שויך לספק ✓');
      requestAutoBackupNow().catch(() => {});
      renderSuppliers(container);
    } catch (e) {
      showToast(e.message || 'שגיאה');
    }
  });
}

function renderMergeDupGroupsHTML(groups, supMap) {
  return groups.map((g, gi) => `
    <div class="merge-dup-group" data-group="${gi}">
      <div class="merge-dup-group-name">${escapeHtml(g.name)}</div>
      <p class="form-hint merge-dup-group-hint">סמן רשומות לשמירה. לא מסומן יקושר כמילה נרדפת. נמחק רק אותו ספק ואותו מק״ט.</p>
      ${g.materials.map((m) => `
        <label class="merge-dup-option">
          <input type="checkbox" class="merge-keep-cb" data-group="${gi}" value="${m.id}" checked>
          <span>${escapeHtml(m.supplierId ? mapGetById(supMap, m.supplierId) || 'ללא ספק' : 'ללא ספק')}
            · ${formatMaterialPriceMeta(m)}</span>
        </label>`).join('')}
      <button type="button" class="btn btn-primary btn-sm merge-group-btn" data-group="${gi}">אחד קבוצה זו</button>
    </div>`).join('');
}

async function refreshMergeDuplicatesModal(container) {
  const host = document.querySelector('.merge-dup-groups');
  if (!host) return;
  const groups = await getDuplicateMaterialGroups();
  if (!groups.length) {
    closeModal();
    showToast('כל הכפילויות אוחדו ✓');
    renderSuppliers(container);
    return;
  }
  const suppliers = await getSuppliers();
  const supMap = indexById(suppliers);
  host.innerHTML = renderMergeDupGroupsHTML(groups, supMap);
  host.dataset.groupsJson = JSON.stringify(groups.map((g) => ({
    materials: g.materials.map((m) => m.id),
  })));
}

async function mergeDupGroupFromUI(gi, container, btn) {
  const host = document.querySelector('.merge-dup-groups');
  const meta = JSON.parse(host?.dataset.groupsJson || '[]');
  const groupMeta = meta[gi];
  if (!groupMeta) return;

  const checked = [...document.querySelectorAll(`.merge-keep-cb[data-group="${gi}"]:checked`)]
    .map((el) => Number(el.value));
  const allIds = groupMeta.materials;
  const mergeIds = allIds.filter((id) => !checked.includes(id));

  if (!checked.length) {
    showToast('סמן לפחות רשומה אחת לשמירה');
    return;
  }
  if (!mergeIds.length) {
    showToast('בטל סימון של רשומות שברצונך לאחד');
    return;
  }

  if (btn && btn.dataset.armed !== '1') {
    const impact = await assessMaterialImpact(allIds);
    const bits = formatImpactSummary(impact);
    btn.dataset.armed = '1';
    btn.textContent = 'מאשר ואחד';
    const hint = btn.closest('.merge-dup-group')?.querySelector('.merge-dup-group-hint');
    if (hint) {
      hint.textContent = bits.length
        ? `אחרי אישור: ${bits.join(' · ')}. שם המתכון לא משתנה.`
        : 'אין מתכון, מלאי או אצווה. לחץ שוב לאישור. שם המתכון לא משתנה.';
    }
    return;
  }

  await mergeSelectedRawMaterials(checked[0], mergeIds);
  showToast('קושר ✓');
  requestAutoBackupNow().catch(() => {});
  await refreshMergeDuplicatesModal(container);
}

function formatImpactSummary(impact) {
  if (!impact) return [];
  const bits = [];
  if (impact.recipes?.length) {
    const names = [...new Set(impact.recipes.map((r) => `«${r.recipeName}» (${r.ingredientName})`))].slice(0, 8);
    bits.push(`מתכונים (${impact.recipes.length}): ${names.join(' · ')}`);
  }
  if (impact.inventoryQty) bits.push(`מלאי ${impact.inventoryQty}`);
  if (impact.lotCount) bits.push(`אצוות ${impact.lotCount}`);
  if (impact.shortageCount) bits.push(`חוסרים ${impact.shortageCount}`);
  if (impact.portionCount) bits.push(`מנות ${impact.portionCount}`);
  if (impact.packagingCount) bits.push(`אריזות ${impact.packagingCount}`);
  return bits;
}

function formatMergeImpactHTML(keepName, plan, impact) {
  const link = (plan?.link || []).map((m) => m.name).join(' · ') || '—';
  const absorb = (plan?.absorb || []).map((m) => m.name).join(' · ');
  const bits = formatImpactSummary(impact);
  return `יעד: <strong>${escapeHtml(keepName)}</strong><br>
    נשארות כשורות, והשם הופך למילה נרדפת: ${escapeHtml(link)}<br>
    ${absorb ? `יימחקו (אותו ספק ואותו מק״ט): <strong>${escapeHtml(absorb)}</strong><br>` : ''}
    שם המרכיב במתכון לא משתנה. הכוכב קובע את המחיר.
    ${bits.length
    ? `<br><strong>השפעה:</strong> ${escapeHtml(bits.join(' · '))}`
    : '<br>אין מתכון, מלאי או אצווה על השורות האלה.'}`;
}

async function guardDeleteMaterial(id, { itemLabel = 'חומר גלם', name = '' } = {}) {
  const impact = await assessMaterialImpact([id]);
  if (impact.blocked) {
    const bits = formatImpactSummary(impact);
    openModal({
      title: 'המחיקה נעצרה',
      bodyHTML: `
        <p>אי אפשר למחוק את «${escapeHtml(name || itemLabel)}».</p>
        <p>${escapeHtml(bits.join(' · '))}</p>
        <p class="form-hint">אפשר לקשר אותו כמילה נרדפת לחומר אחר ב«איחוד נבחרים», בלי למחוק את השורה.</p>`,
      footerHTML: `<button type="button" class="btn btn-secondary modal-cancel">סגור</button>`,
    });
    document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);
    return false;
  }
  return confirm(`למחוק ${itemLabel} «${name}»? אין מתכון, מלאי או אצווה. היסטוריית המחיר של השורה תימחק.`);
}

/** 🧹 סידור המחסן — כל כלי האיחוד והניקוי במקום אחד */
function openCatalogTidyMenu(container) {
  const tools = [
    ['tidy-cleanup', '🗑 ניקוי חומרים לא נחוצים', 'מילים שנכנסו מייבוא מתכונים (בלי ספק ובלי מחיר). המתכונים לא נשברים.'],
    ['tidy-merge-selected', '🔗 איחוד נבחרים', 'בוחרים 2 חומרים או יותר — מכל הקטגוריות — ומאחדים לאחד.'],
    ['tidy-merge-dup', '👯 אחד כפילויות', 'אותו שם בדיוק שמופיע כמה פעמים.'],
    ['tidy-merge-similar', '🔍 שמות דומים', 'שמות קרובים (למשל «מים קרים» ו«מים»).'],
    ['tidy-ai', '🤖 הצעות AI', 'ה-AI מציע מה לאחד.'],
  ];
  openModal({
    title: '🧹 סידור המחסן',
    modalClass: 'modal-catalog-tidy',
    bodyHTML: `<div class="catalog-tidy-list">
      ${tools.map(([id, label, hint]) => `
        <button type="button" class="catalog-tidy-btn" data-tool="${id}">
          <strong>${label}</strong><span>${hint}</span>
        </button>`).join('')}
    </div>
    <p class="form-hint" style="margin:10px 0 0">מומלץ לפי הסדר: קודם ניקוי, אחר כך איחוד. בכל איחוד השם הישן נשמר כמילה נרדפת, כך שהמתכונים ממשיכים למצוא את החומר.</p>`,
    footerHTML: `<button type="button" class="btn btn-secondary modal-cancel">סגור</button>`,
  });
  document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);
  const open = {
    'tidy-cleanup': () => openMaterialCleanupModal(container),
    'tidy-merge-selected': () => openMergeSelectedMaterialsModal(container),
    'tidy-merge-dup': () => openMergeDuplicatesModal(container),
    'tidy-merge-similar': () => openSimilarNamesModal(container),
    'tidy-ai': () => openAiMaterialSuggestModal(container),
  };
  document.querySelectorAll('.catalog-tidy-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      closeModal();
      setTimeout(() => open[btn.dataset.tool]?.(), 150);
    });
  });
}

/** ניקוי: שורות ריקות (בלי ספק/מחיר) — מסומנות מראש מה שלא מופיע במתכון או נראה כמו טקסט */
async function openMaterialCleanupModal(container) {
  const list = await getMaterialCleanupCandidates();
  if (!list.length) {
    showToast('אין חומרים ריקים לניקוי ✓');
    return;
  }
  const row = (c) => `
    <label class="mat-cleanup-row">
      <input type="checkbox" class="mat-cleanup-check" value="${c.id}"${c.textLike ? ' checked' : ''}>
      <span class="mat-cleanup-body">
        <span class="mat-cleanup-name">${escapeHtml(c.name)}</span>
        <span class="mat-cleanup-meta">${c.recipeNames.length
    ? `במתכון: ${escapeHtml(c.recipeNames.slice(0, 3).join(', '))}${c.recipeNames.length > 3 ? ` +${c.recipeNames.length - 3}` : ''}`
    : 'לא בשום מתכון'} · ${escapeHtml(c.categoryName)}</span>
      </span>
    </label>`;
  const junk = list.filter((c) => c.textLike);
  const unused = list.filter((c) => !c.textLike && !c.recipeNames.length);
  const rest = list.filter((c) => !c.textLike && c.recipeNames.length);
  openModal({
    title: '🗑 ניקוי חומרים לא נחוצים',
    modalClass: 'modal-mat-cleanup',
    bodyHTML: `
      <p class="form-hint" style="margin-top:0">כאן מופיעים רק חומרים <strong>בלי ספק, בלי מחיר ובלי מק״ט</strong>. מחיקה לא שוברת מתכון — שורת המרכיב נשארת במתכון עם השם והכמות. חומר עם מלאי או אצוות לא יימחק.</p>
      ${junk.length ? `<p class="mat-cleanup-group">נראים כמו טקסט מהמתכון, לא חומר (${junk.length}) — סומנו מראש</p>${junk.map(row).join('')}` : ''}
      ${unused.length ? `<p class="mat-cleanup-group">לא בשום מתכון (${unused.length}) — סמן מה שלא צריך</p>${unused.map(row).join('')}` : ''}
      ${rest.length ? `<p class="mat-cleanup-group">מופיעים במתכונים (${rest.length}) — אולי חומר אמיתי שחסר לו מחיר. עדיף לאחד עם החומר הנכון</p>${rest.map(row).join('')}` : ''}`,
    footerHTML: `
      <button type="button" class="btn btn-secondary modal-cancel">ביטול</button>
      <button type="button" class="btn btn-danger" id="mat-cleanup-confirm">מחק מסומנים</button>`,
  });
  document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);
  const btn = document.getElementById('mat-cleanup-confirm');
  const refreshLabel = () => {
    const n = document.querySelectorAll('.mat-cleanup-check:checked').length;
    btn.textContent = n ? `מחק ${n} מסומנים` : 'מחק מסומנים';
    btn.disabled = !n;
  };
  document.querySelectorAll('.mat-cleanup-check').forEach((cb) => cb.addEventListener('change', refreshLabel));
  refreshLabel();
  btn.addEventListener('click', async () => {
    const ids = [...document.querySelectorAll('.mat-cleanup-check:checked')].map((cb) => readId(cb.value));
    if (!ids.length) return;
    if (!confirm(`למחוק ${ids.length} חומרים מהמחסן?\nהמתכונים נשארים כמו שהם.`)) return;
    btn.disabled = true;
    try {
      const { deleted, skipped } = await deleteRawMaterialsKeepRecipes(ids);
      showToast(skipped.length
        ? `נמחקו ${deleted.length} · לא נמחקו ${skipped.length} (${skipped[0].name}: ${skipped[0].reason})`
        : `נמחקו ${deleted.length} חומרים ✓`);
      requestAutoBackupNow().catch(() => {});
      closeModal();
      await renderSuppliers(container);
    } catch (e) {
      showToast(e.message || 'שגיאה במחיקה');
      btn.disabled = false;
    }
  });
}

const MANUAL_MERGE_RENDER_LIMIT = 60;

/**
 * איחוד נבחרים — אותה רשימה כמו מחסן (כרטיס אחד לשם חומר), לא כל שורת ספק בנפרד.
 * אחרי איחוד החלון נשאר פתוח באותו מקום להמשך איחודים; סגירה מרעננת את המחסן.
 */
async function openMergeSelectedMaterialsModal(container) {
  // איחוד תמיד מכל הקטגוריות — חומר מ«ייבוא ממתכונים» מתאחד עם «חומרי גלם»
  const catId = null;
  const [catalog, categories] = await Promise.all([
    getMasterMaterialsList(),
    getSupplierCategories(),
  ]);
  const catNameById = new Map(categories.map((c) => [Number(c.id), c.name]));
  if (catalog.length < 2) {
    showToast(catId
      ? 'בקטגוריה הזו יש פחות מ־2 חומרים לאיחוד — נסה «הכל» או קטגוריה אחרת'
      : 'צריך לפחות 2 חומרי גלם לאיחוד');
    return;
  }
  const catName = catId
    ? (categories.find((c) => c.id === catId)?.name || '')
    : '';
  let catalogByKey = new Map(catalog.map((item) => [item.key, item]));
  let sorted = [...catalog];

  const selectedKeys = new Set();
  let keepKey = null;

  function catalogItemMeta(item) {
    const best = pickBestOffer(item.offers);
    const parts = [];
    const catLabel = catNameById.get(Number(item.supplierCategoryId));
    if (catLabel) parts.push(catLabel);
    parts.push(item.supplierCount ? `${item.supplierCount} ספקים` : 'ללא ספק');
    const price = formatMaterialPriceMeta(best);
    if (price && price !== '—') parts.push(price);
    if (item.recipeDefaultId) parts.push('★ ברירת מחדל');
    return parts.join(' · ');
  }

  function keepIdForItem(item) {
    if (!item) return null;
    return item.recipeDefaultId || item.primaryId;
  }

  function renderOptionRow(item) {
    const checked = selectedKeys.has(item.key);
    return `
      <div class="merge-product-option manual-merge-option manual-mat-merge-option" data-catalog-key="${escapeHtml(item.key)}">
        <label class="manual-mat-merge-select">
          <input type="checkbox" class="manual-mat-merge-check" value="${escapeHtml(item.key)}"${checked ? ' checked' : ''}>
          <span class="manual-mat-merge-option-body">
            <strong>${escapeHtml(item.name)}</strong>
            <span class="merge-product-meta">${escapeHtml(catalogItemMeta(item))}</span>
          </span>
        </label>
        <label class="manual-mat-merge-keep" title="שם החומר שיישאר במחסן">
          <input type="radio" name="manual-mat-keep" class="manual-mat-keep-radio" value="${escapeHtml(item.key)}"${checked ? '' : ' disabled'}${keepKey === item.key ? ' checked' : ''}>
          <span>יעד</span>
        </label>
      </div>`;
  }

  function filterCatalogForMerge(search) {
    const q = String(search || '').trim().toLocaleLowerCase('he');
    if (!q) return sorted;
    return filterCatalogItems(sorted, q);
  }

  function renderOptions(search = '') {
    const matchesAll = filterCatalogForMerge(search);
    const selected = sorted.filter((item) => selectedKeys.has(item.key));
    const matches = matchesAll.filter((item) => !selectedKeys.has(item.key));
    const shown = matches.slice(0, MANUAL_MERGE_RENDER_LIMIT);
    const hiddenCount = matches.length - shown.length;
    if (!selected.length && !shown.length) return '<p class="form-hint">אין תוצאות</p>';
    return `
      ${selected.length ? `
        <div class="manual-mat-merge-selected-group">
          <p class="form-hint manual-mat-merge-group-label">נבחרו (${selected.length})</p>
          ${selected.map(renderOptionRow).join('')}
        </div>` : ''}
      ${shown.length ? `
        ${selected.length ? '<p class="form-hint manual-mat-merge-group-label">תוצאות (כמו במחסן)</p>' : ''}
        ${shown.map(renderOptionRow).join('')}` : ''}
      ${hiddenCount > 0
    ? `<p class="form-hint manual-mat-merge-more-hint">+${hiddenCount} נוספים · דייקו את החיפוש כדי להציג</p>`
    : ''}`;
  }

  openModal({
    title: 'איחוד חומרי גלם נבחרים',
    modalClass: 'modal-merge-selected-mats',
    onCloseCallback: () => { renderSuppliers(container); },
    bodyHTML: `
      <p class="form-hint" style="margin-top:0;line-height:1.5">
        סמן 2 חומרים או יותר (מכל הקטגוריות) ובחר <strong>«יעד»</strong> — השם שיישאר.
        השמות האחרים נשמרים כמילה נרדפת, כך שהמתכונים ממשיכים למצוא את החומר.
        שורה ריקה (בלי ספק ובלי מחיר) נבלעת ביעד; שורה של ספק אחר נשארת מתחת לאותו שם.
      </p>
      <div class="form-group" style="margin-bottom:8px">
        <input type="search" id="manual-mat-merge-search" placeholder="חיפוש כמו במחסן..." autocomplete="off">
      </div>
      <div class="manual-merge-list" id="manual-mat-merge-list">
        ${renderOptions()}
      </div>
      <p class="form-hint" id="manual-mat-merge-preview" style="margin-top:10px"></p>`,
    footerHTML: `
      <button type="button" class="btn btn-secondary modal-cancel">סגור</button>
      <button type="button" class="btn btn-primary" id="confirm-manual-mat-merge">אחד חומרים</button>`,
  });

  const listEl = document.getElementById('manual-mat-merge-list');
  const previewEl = document.getElementById('manual-mat-merge-preview');
  const searchEl = document.getElementById('manual-mat-merge-search');

  function selectedItems() {
    return [...selectedKeys].map((key) => catalogByKey.get(key)).filter(Boolean);
  }

  function updatePreview() {
    if (!previewEl) return;
    const items = selectedItems();
    if (items.length < 2) {
      previewEl.textContent = 'יש לבחור לפחות 2 חומרים מהמחסן · אחרי איחוד אפשר להמשיך מכאן';
      return;
    }
    const keepItem = items.find((i) => i.key === keepKey) || items[0];
    const others = items.filter((i) => i.key !== keepItem.key);
    const keepMat = keepItem.offers.find((o) => o.id === keepIdForItem(keepItem)) || keepItem.offers[0];
    const otherMats = others.flatMap((i) => i.offers);
    const syns = buildMergedMaterialSynonyms(keepMat, otherMats);
    const synText = syns.length ? syns.join(' · ') : others.map((i) => i.name).join(' · ');
    const plan = planMaterialMerge(keepMat, otherMats);
    const confirmBtn = document.getElementById('confirm-manual-mat-merge');
    if (confirmBtn) {
      confirmBtn.dataset.armed = '';
      confirmBtn.textContent = 'אחד חומרים';
    }
    previewEl.innerHTML = `יעד: <strong>${escapeHtml(keepItem.name)}</strong>
      · מילים נרדפות: ${escapeHtml(synText || '—')}
      · נשארות שורות: ${plan.link.length}
      ${plan.absorb.length ? ` · יימחקו (אותו ספק ואותו מק״ט): ${plan.absorb.length}` : ''}`;
  }

  function rerenderList() {
    if (!listEl) return;
    listEl.innerHTML = renderOptions(searchEl?.value || '');
    bindList();
  }

  function bindList() {
    if (!listEl) return;
    listEl.querySelectorAll('.manual-mat-merge-check').forEach((cb) => {
      cb.addEventListener('change', () => {
        const key = cb.value;
        if (cb.checked) {
          selectedKeys.add(key);
          if (!keepKey) keepKey = key;
        } else {
          selectedKeys.delete(key);
          if (keepKey === key) keepKey = selectedKeys.size ? [...selectedKeys][0] : null;
        }
        rerenderList();
        updatePreview();
      });
    });
    listEl.querySelectorAll('.manual-mat-keep-radio').forEach((radio) => {
      radio.addEventListener('change', () => {
        keepKey = radio.value;
        updatePreview();
      });
    });
  }

  /** רענון הרשימה בחלון אחרי איחוד — בלי לסגור, עם שמירת חיפוש ומיקום גלילה */
  async function refreshAfterMerge({ keptKey, absorbedKeys = [] } = {}) {
    const scrollTop = listEl?.scrollTop || 0;
    const searchValue = searchEl?.value || '';
    const nextCatalog = await getMasterMaterialsList(catId || undefined);
    catalogByKey = new Map(nextCatalog.map((item) => [item.key, item]));
    sorted = [...nextCatalog];

    for (const key of absorbedKeys) selectedKeys.delete(key);
    for (const key of [...selectedKeys]) {
      if (!catalogByKey.has(key)) selectedKeys.delete(key);
    }
    if (keptKey && catalogByKey.has(keptKey)) {
      keepKey = keptKey;
      selectedKeys.add(keptKey);
    } else if (keepKey && !catalogByKey.has(keepKey)) {
      keepKey = selectedKeys.size ? [...selectedKeys][0] : null;
    }

    if (searchEl) searchEl.value = searchValue;
    rerenderList();
    if (listEl) listEl.scrollTop = scrollTop;
    updatePreview();

    if (sorted.length < 2) {
      showToast('אין עוד חומרים לאיחוד ברשימה הזו');
    }
  }

  function closeMergeSelectedModal() {
    closeModal();
  }

  bindList();
  updatePreview();

  searchEl?.addEventListener('input', () => {
    rerenderList();
    updatePreview();
  });

  document.querySelector('.modal-cancel')?.addEventListener('click', closeMergeSelectedModal);

  document.getElementById('confirm-manual-mat-merge')?.addEventListener('click', async () => {
    const items = selectedItems();
    if (items.length < 2) {
      showToast('יש לבחור לפחות 2 חומרים');
      return;
    }
    if (!keepKey || !items.some((i) => i.key === keepKey)) {
      showToast('בחר חומר יעד');
      return;
    }
    const keepItem = items.find((i) => i.key === keepKey);
    const keepId = keepIdForItem(keepItem);
    const absorbedKeys = items.filter((i) => i.key !== keepKey).map((i) => i.key);
    const mergeIds = [];
    for (const item of items) {
      if (item.key === keepKey) continue;
      for (const offer of item.offers) mergeIds.push(offer.id);
    }
    if (!keepId || !mergeIds.length) {
      showToast('אין מה לאחד');
      return;
    }
    const btn = document.getElementById('confirm-manual-mat-merge');
    const keepMat = keepItem.offers.find((o) => o.id === keepId) || keepItem.offers[0];
    const otherMats = items.filter((i) => i.key !== keepKey).flatMap((i) => i.offers);
    const plan = planMaterialMerge(keepMat, otherMats);
    if (btn?.dataset.armed !== '1') {
      const impact = await assessMaterialImpact([keepId, ...mergeIds]);
      if (previewEl) previewEl.innerHTML = formatMergeImpactHTML(keepItem.name, plan, impact);
      if (btn) {
        btn.dataset.armed = '1';
        btn.textContent = 'מאשר ואחד';
      }
      return;
    }
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'מאחד...';
    }
    try {
      const result = await mergeSelectedRawMaterials(keepId, mergeIds);
      const linked = result?.preservedOfferIds?.length || 0;
      const absorbed = result?.absorbedIds?.length || 0;
      showToast(`קושר ל«${keepItem.name}» · ${linked} שורות נשארו · ${absorbed} נמחקו`);
      requestAutoBackupNow().catch(() => {});
      await refreshAfterMerge({ keptKey: keepKey, absorbedKeys });
    } catch (err) {
      console.error('mergeSelectedRawMaterials failed', err);
      const msg = err?.message || 'שגיאה באיחוד';
      showToast(msg.includes('Transaction') || msg.includes('not included')
        ? 'שגיאה באיחוד — רענן את האפליקציה ונסה שוב'
        : msg);
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = 'אחד חומרים';
      }
    }
  });
}

async function openMergeDuplicatesModal(container) {
  const groups = await getDuplicateMaterialGroups();
  if (!groups.length) {
    showToast('לא נמצאו כפילויות');
    return;
  }
  const suppliers = await getSuppliers();
  const supMap = indexById(suppliers);

  openModal({
    title: 'איחוד כפילויות חומרי גלם',
    modalClass: 'modal-merge-dup',
    bodyHTML: `
      <p class="form-hint" style="margin-top:0">סמן רשומות שיישארו. השאר יקושרו כמילה נרדפת. נמחקת רק כפילות של אותו ספק ואותו מק״ט. שורה בלי ספק נשארת.</p>
      <div class="merge-dup-groups">
        ${renderMergeDupGroupsHTML(groups, supMap)}
      </div>`,
    footerHTML: `
      <button type="button" class="btn btn-secondary" id="merge-dup-all">אחד את כל הקבוצות</button>
      <button class="btn btn-secondary modal-cancel">סגור</button>`,
  });

  document.querySelector('.modal-cancel')?.addEventListener('click', () => {
    closeModal();
    renderSuppliers(container);
  });

  const host = document.querySelector('.merge-dup-groups');
  if (host) {
    host.dataset.groupsJson = JSON.stringify(groups.map((g) => ({
      materials: g.materials.map((m) => m.id),
    })));
  }
  host?.addEventListener('click', async (e) => {
    const btn = e.target.closest('.merge-group-btn');
    if (!btn) return;
    try {
      await mergeDupGroupFromUI(Number(btn.dataset.group), container, btn);
    } catch (err) {
      showToast(err.message || 'שגיאה');
    }
  });

  document.getElementById('merge-dup-all')?.addEventListener('click', async () => {
    const btn = document.getElementById('merge-dup-all');
    const current = await getDuplicateMaterialGroups();
    const ids = current.flatMap((g) => g.materials.map((m) => m.id));
    const impact = await assessMaterialImpact(ids);
    const bits = formatImpactSummary(impact);
    const ok = confirm(`לקשר ${current.length} קבוצות של שם זהה?\n${bits.join('\n') || 'אין מתכון, מלאי או אצווה.'}\nשם המתכון לא משתנה. נמחקת רק כפילות של אותו ספק ואותו מק״ט. שורה בלי ספק נשארת.`);
    if (!ok) return;
    if (btn) btn.disabled = true;
    try {
      const snapshot = await getDuplicateMaterialGroups();
      for (const g of snapshot) {
        const keep = g.materials.find((m) => m.isRecipeDefault)
          || g.materials.find((m) => (Number(m.unitPrice) || 0) > 0)
          || g.materials[0];
        const mergeIds = g.materials.map((m) => m.id).filter((id) => id !== keep.id);
        if (mergeIds.length) await mergeSelectedRawMaterials(keep.id, mergeIds);
      }
      requestAutoBackupNow().catch(() => {});
      const left = await getDuplicateMaterialGroups();
      showToast(left.length
        ? 'קושר ✓. שורות של ספק אחר נשארו תחת אותו שם.'
        : 'כל הכפילויות האמיתיות אוחדו ✓');
      if (!left.length) {
        closeModal();
        renderSuppliers(container);
      } else {
        await refreshMergeDuplicatesModal(container);
      }
    } catch (err) {
      showToast(err.message || 'שגיאה');
      await refreshMergeDuplicatesModal(container);
    } finally {
      if (btn) btn.disabled = false;
    }
  });
}

function renderSimilarGroupRowHTML(m, gi, supMap, targetId) {
  const isTarget = m.id === targetId;
  return `
    <div class="similar-name-row" data-group="${gi}" data-mat="${m.id}">
      <label class="manual-mat-merge-select">
        <input type="checkbox" class="similar-mat-check" data-group="${gi}" value="${m.id}"${isTarget ? ' checked disabled' : ' checked'}>
        <span class="manual-mat-merge-option-body">
          <strong>${escapeHtml(m.name)}</strong>
          <span class="merge-product-meta">
            ${escapeHtml(m.supplierId ? (mapGetById(supMap, m.supplierId) || 'ספק') : 'ללא ספק')}
            · ${formatMaterialPriceMeta(m)}
          </span>
        </span>
      </label>
      <label class="manual-mat-merge-keep" title="רשומת יעד לקבוצה זו">
        <input type="radio" name="similar-target-${gi}" class="similar-target-radio" data-group="${gi}" value="${m.id}"${isTarget ? ' checked' : ''}>
        <span>יעד</span>
      </label>
    </div>`;
}

function renderSimilarGroupHTML(group, gi, supMap) {
  return `
    <div class="similar-name-group" data-group="${gi}">
      <div class="similar-name-group-header" data-toggle-group="${gi}">
        <span class="similar-name-group-names">${escapeHtml(group.names.join(' · '))}</span>
        <span class="similar-name-group-count">${group.materials.length} רשומות</span>
      </div>
      <div class="similar-name-group-body">
        <p class="form-hint" style="margin:0 0 4px">בחר יעד (השם שיישאר) וסמן מה לאחד אליו — אפשר לבטל סימון למה שלא רוצים לאחד עכשיו</p>
        ${group.materials.map((m) => renderSimilarGroupRowHTML(m, gi, supMap, group.suggestedTargetId)).join('')}
        <button type="button" class="btn btn-primary btn-sm similar-merge-group-btn" data-group="${gi}">אחד קבוצה זו</button>
      </div>
    </div>`;
}

async function refreshSimilarNamesModal(container) {
  const host = document.querySelector('.similar-names-groups');
  if (!host) return;
  const groups = await getSimilarMaterialNameGroups({ minGroupSize: 2 });
  if (!groups.length) {
    closeModal();
    showToast('לא נמצאו שמות דומים נוספים ✓');
    renderSuppliers(container);
    return;
  }
  const suppliers = await getSuppliers();
  const supMap = indexById(suppliers);
  host.innerHTML = groups.map((g, gi) => renderSimilarGroupHTML(g, gi, supMap)).join('');
  bindSimilarNamesGroupInteractions(host, container);
}

function bindSimilarNamesGroupInteractions(host, container) {
  host.querySelectorAll('[data-toggle-group]').forEach((header) => {
    header.addEventListener('click', () => {
      header.closest('.similar-name-group')?.classList.toggle('is-open');
    });
  });
  host.querySelectorAll('.similar-mat-check').forEach((cb) => {
    cb.addEventListener('change', () => {
      const gi = cb.dataset.group;
      const radio = host.querySelector(`.similar-target-radio[data-group="${gi}"][value="${cb.value}"]`);
      if (radio) radio.disabled = !cb.checked;
      if (!cb.checked && radio?.checked) {
        const nextChecked = host.querySelector(`.similar-mat-check[data-group="${gi}"]:checked`);
        const nextRadio = nextChecked
          && host.querySelector(`.similar-target-radio[data-group="${gi}"][value="${nextChecked.value}"]`);
        if (nextRadio) nextRadio.checked = true;
      }
    });
  });
  host.querySelectorAll('.similar-merge-group-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const gi = btn.dataset.group;
      const targetId = Number(host.querySelector(`.similar-target-radio[data-group="${gi}"]:checked`)?.value);
      const mergeIds = [...host.querySelectorAll(`.similar-mat-check[data-group="${gi}"]:checked`)]
        .map((cb) => Number(cb.value))
        .filter((id) => id !== targetId);
      if (!targetId) {
        showToast('בחר רשומת יעד לקבוצה');
        return;
      }
      if (!mergeIds.length) {
        showToast('סמן לפחות רשומה אחת לאיחוד אל היעד');
        return;
      }
      if (btn.dataset.armed !== '1') {
        const rows = await getRawMaterials();
        const byId = new Map(rows.map((m) => [Number(m.id), m]));
        const keepMat = byId.get(targetId);
        const others = mergeIds.map((id) => byId.get(id)).filter(Boolean);
        const plan = planMaterialMerge(keepMat, others);
        const impact = await assessMaterialImpact([targetId, ...mergeIds]);
        const hostHint = btn.parentElement?.querySelector('.similar-impact')
          || btn.insertAdjacentElement('beforebegin', document.createElement('p'));
        if (hostHint) {
          hostHint.className = 'form-hint similar-impact';
          hostHint.innerHTML = formatMergeImpactHTML(keepMat?.name || '', plan, impact);
        }
        btn.dataset.armed = '1';
        btn.textContent = 'מאשר וקשר';
        return;
      }
      btn.disabled = true;
      try {
        await mergeSelectedRawMaterials(targetId, mergeIds);
        showToast('הקבוצה אוחדה ✓');
        requestAutoBackupNow().catch(() => {});
        await refreshSimilarNamesModal(container);
      } catch (err) {
        showToast(err.message || 'שגיאה באיחוד');
        btn.disabled = false;
      }
    });
  });
}

async function openAiMaterialSuggestModal(container) {
  const existing = await getRawMaterials();
  if (existing.length < 2) {
    showToast('אין מספיק חומרים לבדיקה');
    return;
  }
  openModal({
    title: 'הצעות AI לחומרים זהים',
    bodyHTML: `
      <p class="form-hint" style="margin-top:0">ההצעות לא משנות כלום עד שלוחצים «קשר». נשלחים כל שמות המחסן, המק״ט, הספק והקטגוריה — לא מתכונים. אחרי קישור, מה שלא נבחר כברירת מחדל יוצא מהמחסן ונכנס לתוך השורה שנבחרה.</p>
      <div id="ai-suggest-host"><p class="form-hint">אפשר גם לקשר ידנית ב«שמות דומים».</p></div>`,
    footerHTML: `
      <button type="button" class="btn btn-secondary modal-cancel">סגור</button>
      <button type="button" class="btn btn-primary" id="ai-suggest-run">שאל AI</button>`,
  });
  document.querySelector('.modal-cancel')?.addEventListener('click', () => {
    closeModal();
    renderSuppliers(container);
  });
  document.getElementById('ai-suggest-run')?.addEventListener('click', async () => {
    const host = document.getElementById('ai-suggest-host');
    const btn = document.getElementById('ai-suggest-run');
    const key = await getInvoiceAiKey();
    if (!key) {
      showToast('חסר מפתח AI. שמור אותו במסך הסריקה.');
      return;
    }
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'בודק...';
    }
    try {
      const [suppliers, categories, materials] = await Promise.all([
        getSuppliers(),
        getSupplierCategories(),
        getRawMaterials(),
      ]);
      const candidates = materials.filter((m) => m && m.name);
      const supMap = indexById(suppliers);
      const catMap = indexById(categories);
      const items = candidates.map((m) => ({
        id: m.id,
        name: m.name,
        sku: m.sku || '',
        supplier: m.supplierId ? (mapGetById(supMap, m.supplierId) || '') : '',
        category: mapGetById(catMap, m.supplierCategoryId) || '',
      }));
      const suggested = await suggestMaterialGroups(items, {
        apiKey: key,
        onProgress: (done, total) => {
          if (btn) btn.textContent = total > 1 ? `בודק ${done}/${total}` : 'בודק...';
        },
      });
      if (!suggested.length) {
        if (host) host.innerHTML = '<p class="form-hint">ה-AI לא מצא קבוצות בטוחות. אפשר להמשיך ידנית ב«שמות דומים».</p>';
        return;
      }
      const byId = new Map(candidates.map((m) => [Number(m.id), m]));
      if (host) {
        host.innerHTML = suggested.map((group, index) => {
          const ids = group.ids.map(Number);
          const defaultId = ids.find((id) => byId.get(id)?.isRecipeDefault) || ids[0];
          return `
          <div class="similar-name-group is-open" data-ai-group="${index}">
            <p>${escapeHtml(group.reason || 'אותו חומר')}</p>
            <p class="form-hint" style="margin:0 0 6px">סמן ברירת מחדל — המתכון ייקח את המחיר מהשורה הזו.</p>
            ${ids.map((id) => {
    const mat = byId.get(id);
    const sup = mat?.supplierId ? (mapGetById(supMap, mat.supplierId) || 'ספק') : 'ללא ספק';
    const sku = mat?.sku ? ` · מק״ט ${escapeHtml(mat.sku)}` : '';
    return `
            <div class="similar-name-row">
              <span class="manual-mat-merge-option-body">
                <strong>${escapeHtml(mat?.name || String(id))}</strong>
                <span class="merge-product-meta">${escapeHtml(sup)}${sku} · ${escapeHtml(formatMaterialPriceMeta(mat || {}))}</span>
              </span>
              <label class="manual-mat-merge-keep" title="השורה שהמתכון ייקח ממנה את המחיר">
                <input type="radio" name="ai-default-${index}" class="ai-default-radio" value="${id}"${id === defaultId ? ' checked' : ''}>
                <span>ברירת מחדל</span>
              </label>
            </div>`;
  }).join('')}
            <button type="button" class="btn btn-primary btn-sm ai-link-group" data-ai-group="${index}">קשר קבוצה זו</button>
          </div>`;
        }).join('');
        host.dataset.groups = JSON.stringify(suggested);
      }
      host?.querySelectorAll('.ai-default-radio').forEach((radio) => {
        radio.addEventListener('change', () => {
          const groupEl = radio.closest('[data-ai-group]');
          const linkBtn = groupEl?.querySelector('.ai-link-group');
          if (!linkBtn) return;
          linkBtn.dataset.armed = '';
          linkBtn.disabled = false;
          linkBtn.textContent = 'קשר קבוצה זו';
          groupEl.querySelector('.ai-impact')?.remove();
        });
      });
      host?.querySelectorAll('.ai-link-group').forEach((linkBtn) => {
        linkBtn.addEventListener('click', async () => {
          const all = JSON.parse(host.dataset.groups || '[]');
          const group = all[Number(linkBtn.dataset.aiGroup)];
          if (!group?.ids?.length) return;
          const ids = group.ids.map(Number);
          const groupEl = linkBtn.closest('[data-ai-group]');
          const picked = Number(groupEl?.querySelector('.ai-default-radio:checked')?.value);
          const keepId = ids.includes(picked) ? picked : ids[0];
          const mergeIds = ids.filter((id) => id !== keepId);
          const rows = await getRawMaterials();
          const byRow = new Map(rows.map((m) => [Number(m.id), m]));
          const keepMat = byRow.get(keepId);
          const others = mergeIds.map((id) => byRow.get(id)).filter(Boolean);
          const impact = await assessMaterialImpact(ids);
          const bits = formatImpactSummary(impact);
          if (linkBtn.dataset.armed !== '1') {
            linkBtn.dataset.armed = '1';
            linkBtn.textContent = 'מאשר וקשר';
            groupEl?.querySelector('.ai-impact')?.remove();
            const removed = others.map((m) => m.name).join(' · ') || '—';
            linkBtn.insertAdjacentHTML('beforebegin', `<p class="form-hint ai-impact">נשאר במחסן: <strong>${escapeHtml(keepMat?.name || '')}</strong>. המחיר, הספק והמשקל שלו נשארים.<br>
              יוצאים מהמחסן ונכנסים לתוכו כמילה נרדפת ומק״ט: ${escapeHtml(removed)}.<br>
              שם המרכיב במתכון לא משתנה. מלאי ואצוות עוברים אליו.
              ${bits.length ? `<br><strong>השפעה:</strong> ${escapeHtml(bits.join(' · '))}` : ''}</p>`);
            return;
          }
          linkBtn.disabled = true;
          try {
            await absorbMaterialsIntoDefault(keepId, mergeIds);
            showToast(`«${keepMat?.name || ''}» נשאר. השאר נכנסו לתוכו`);
            requestAutoBackupNow().catch(() => {});
            groupEl?.remove();
          } catch (err) {
            showToast(err.message || 'שגיאה');
            linkBtn.disabled = false;
            linkBtn.dataset.armed = '';
            linkBtn.textContent = 'קשר קבוצה זו';
          }
        });
      });
    } catch (err) {
      showToast(err.message || 'שגיאה');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = 'שאל AI';
      }
    }
  });
}

async function openSimilarNamesModal(container) {
  const groups = await getSimilarMaterialNameGroups({ minGroupSize: 2 });
  if (!groups.length) {
    showToast('לא נמצאו שמות דומים');
    return;
  }
  const suppliers = await getSuppliers();
  const supMap = indexById(suppliers);

  openModal({
    title: 'איחוד שמות דומים',
    modalClass: 'modal-similar-names',
    bodyHTML: `
      <p class="form-hint" style="margin-top:0">
        קבוצות שמות שנראים דומים (לא זהים) — לחצו על קבוצה לפתיחה, בחרו יעד וסמנו מה לאחד.
        זו רק הצעה — שום דבר לא מתאחד לבד.
      </p>
      <div class="similar-names-groups">
        ${groups.map((g, gi) => renderSimilarGroupHTML(g, gi, supMap)).join('')}
      </div>`,
    footerHTML: `<button class="btn btn-secondary modal-cancel">סגור</button>`,
  });

  const host = document.querySelector('.similar-names-groups');
  if (host) bindSimilarNamesGroupInteractions(host, container);

  document.querySelector('.modal-cancel')?.addEventListener('click', () => {
    closeModal();
    renderSuppliers(container);
  });
}

/* ── צפייה: ספקים + תמחור ── */

function browseSearchMatch(text, search) {
  if (!search) return true;
  return String(text || '').toLocaleLowerCase('he').includes(search);
}

function filterBrowseLayout(layout, search) {
  if (!search) return layout;
  const categories = layout.categories
    .map((cat) => {
      const suppliers = cat.suppliers
        .map((sup) => {
          const supMatch = browseSearchMatch(sup.name, search);
          const materials = supMatch
            ? sup.materials
            : sup.materials.filter((m) => materialMatchesSearch(m, search));
          if (!supMatch && !materials.length) return null;
          return { ...sup, materials, autoExpand: true };
        })
        .filter(Boolean);
      if (!suppliers.length) return null;
      return { ...cat, suppliers };
    })
    .filter(Boolean);
  return { ...layout, categories };
}

function renderBrowseResultsHTML(filtered, search, expandedIds, hasData) {
  if (!hasData) {
    return `
    <div class="empty-state">
      <div class="empty-state-icon">🚚</div>
      <p>אין ספקים עדיין</p>
      <button type="button" class="btn btn-primary btn-sm" id="browse-go-edit">עבור לעריכה</button>
    </div>`;
  }
  return `${filtered.categories.map((cat) => renderBrowseCategoryBlock(cat, { search, expandedIds })).join('')}
    ${search && !filtered.categories.length
    ? '<p class="form-hint" style="text-align:center;padding:16px">לא נמצאו תוצאות</p>' : ''}`;
}

function bindBrowseResultsHandlers(body, container) {
  const expandedIds = new Set(
    JSON.parse(container.dataset.browseExpanded || '[]').map(String).filter((id) => id && id !== 'NaN'),
  );

  document.getElementById('browse-go-edit')?.addEventListener('click', () => switchSupplierTab('edit'));

  body.querySelectorAll('#browse-results .browse-material-row').forEach((row) => {
    row.addEventListener('click', (e) => {
      e.stopPropagation();
      openMaterialDetailModal(container, readId(row.dataset.materialId));
    });
  });

  bindMaterialBarcodeScanButtons(body.querySelector('#browse-results'), {
    onAssigned: async () => {
      await renderSuppliers(container);
    },
  });

  body.querySelectorAll('#browse-results .category-toggle-browse').forEach((btn) => {
    btn.addEventListener('click', () => {
      btn.closest('.supplier-browse-cat')?.classList.toggle('is-collapsed');
    });
  });

  body.querySelectorAll('#browse-results .supplier-toggle-browse').forEach((btn) => {
    btn.addEventListener('click', () => {
      const block = btn.closest('.supplier-browse-block');
      const supId = idKey(block?.dataset.supplierId);
      block?.classList.toggle('is-collapsed');
      if (supId) {
        if (block?.classList.contains('is-collapsed')) expandedIds.delete(supId);
        else expandedIds.add(supId);
        container.dataset.browseExpanded = JSON.stringify([...expandedIds]);
      }
    });
  });
}

function updateBrowseResults(body, container) {
  const layout = container._browseLayout;
  if (!layout) return;
  const search = (container.dataset.browseSearch || '').trim().toLocaleLowerCase('he');
  const filtered = filterBrowseLayout(layout, search);
  const expandedIds = new Set(
    JSON.parse(container.dataset.browseExpanded || '[]').map(Number).filter(Boolean),
  );
  const hasData = layout.categories.some((c) => c.suppliers.length);
  const resultsEl = body.querySelector('#browse-results');
  if (!resultsEl) return;
  resultsEl.innerHTML = renderBrowseResultsHTML(filtered, search, expandedIds, hasData);
  bindBrowseResultsHandlers(body, container);
}

async function renderBrowseTab(body, container) {
  const layout = await getSuppliersBrowseLayout();
  container._browseLayout = layout;
  const search = (container.dataset.browseSearch || '').trim().toLocaleLowerCase('he');
  const filtered = filterBrowseLayout(layout, search);
  const expandedIds = new Set(
    JSON.parse(container.dataset.browseExpanded || '[]').map(Number).filter(Boolean),
  );
  const hasData = layout.categories.some((c) => c.suppliers.length);

  body.innerHTML = `
    <div class="card supplier-browse-intro">
      <div class="supplier-browse-intro-top">
        <div class="card-title">ספקים ותמחור</div>
        <button type="button" class="browse-add-plus" id="browse-add-plus"
          title="הוסף חומר גלם ובחר ספק" aria-label="הוסף חומר גלם">+</button>
      </div>
      <p class="form-hint" style="margin:0 0 10px">לחץ + להוספת חומר ובחירת ספק · לחץ על ספק לפתיחה · לחץ על חומר לצפייה · 📷 לברקוד · <span class="browse-legend-active">ירוק = פעיל</span> · <span class="browse-legend-inactive">אדום = לא פעיל</span></p>
      ${hasData ? `
      <div class="form-group" style="margin:0">
        <input type="search" id="browse-search" class="catalog-search-input"
          placeholder="חיפוש ספק / חומר / מק״ט / ברקוד..." value="${escapeHtml(container.dataset.browseSearch || '')}">
      </div>` : ''}
    </div>
    <div id="supplier-cleanup-slot"></div>
    <div id="browse-results">${renderBrowseResultsHTML(filtered, search, expandedIds, hasData)}</div>`;

  fillSupplierCleanup(container).catch((err) => console.warn('supplier cleanup', err));

  document.getElementById('browse-search')?.addEventListener('input', (e) => {
    container.dataset.browseSearch = e.target.value;
    updateBrowseResults(body, container);
  });

  document.getElementById('browse-add-plus')?.addEventListener('click', () => {
    openBrowseAddMaterialPicker(container);
  });

  bindBrowseResultsHandlers(body, container);
}

/* ── ניקוי: ספקים כפולים + שורות סריקה ששויכו לחומר של ספק אחר ── */

async function fillSupplierCleanup(container) {
  const slot = document.getElementById('supplier-cleanup-slot');
  if (!slot) return;
  const [suppliers, allCross, mats, orphans] = await Promise.all([
    getSuppliers(), listCrossSupplierScanLines(), getRawMaterials(), listItemsWithoutSupplier(),
  ]);
  const pairs = findDuplicateSupplierPairs(suppliers);
  // שורה בין שני ספקים שהם בעצם אותו ספק — המיזוג מסדר אותה; לא מציעים «העבר» לפניו (אחרת תיפתח שורה כפולה)
  const samePair = (x, y) => pairs.some((p) => (String(p.keep.id) === String(x) && String(p.drop.id) === String(y))
    || (String(p.keep.id) === String(y) && String(p.drop.id) === String(x)));
  const cross = allCross.filter((c) => {
    const from = mats.find((m) => String(m.id) === String(c.material.id))?.supplierId;
    return !samePair(from, c.toSupplier.id);
  });
  if (!pairs.length && !cross.length && !orphans.materials.length && !orphans.lots.length) {
    slot.innerHTML = '';
    return;
  }
  const supOptions = (selected) => `<option value="">— בחר ספק —</option>${[...suppliers]
    .sort((x, y) => String(x.name).localeCompare(String(y.name), 'he'))
    .map((x) => `<option value="${x.id}"${String(x.id) === String(selected ?? '') ? ' selected' : ''}>${escapeHtml(x.name)}</option>`).join('')}`;
  const lotSuggestion = (name) => suggestSupplierMatches(name, suppliers, { limit: 1 })[0]?.supplier?.id ?? null;
  const loose = orphans.materials.filter((m) => !m.dangling);
  const orphanMatRows = (list) => list.map((m) => `
        <div class="sup-orphan-row">
          <div><strong>${escapeHtml(m.name)}</strong> <span class="form-hint">${m.dangling ? '· הספק שלו נמחק' : '· יש מחיר, אין ספק'}</span></div>
          <div class="sup-orphan-pick">
            <select class="orphan-mat-sup" data-id="${m.id}">${supOptions(m.suggestedSupplierId)}</select>
            <button type="button" class="btn btn-primary btn-sm orphan-mat-go" data-id="${m.id}">שייך</button>
          </div>
        </div>`).join('');
  // מה שחייב טיפול נספר; «יש מחיר בלי ספק» — מקופל ולא נספר
  const orphanCount = orphans.materials.length - loose.length + orphans.lots.length;
  const orphanHTML = (orphanCount || loose.length) ? `
      <div class="sup-cleanup-block">
        <div class="sup-cleanup-title">🏷 חומרים ואצוות בלי ספק (${orphanCount})</div>
        ${orphanMatRows(orphans.materials.filter((m) => m.dangling))}
        ${orphans.lots.map((l) => `
        <div class="sup-orphan-row">
          <div><strong>אצווה במלאי${l.lotCode ? ` ${escapeHtml(l.lotCode)}` : ''}</strong> <span class="form-hint">· הספק «${escapeHtml(l.supplierName || '—')}» לא קיים ברשימה</span></div>
          <div class="sup-orphan-pick">
            <select class="orphan-lot-sup" data-id="${l.id}">${supOptions(lotSuggestion(l.supplierName))}</select>
            <button type="button" class="btn btn-primary btn-sm orphan-lot-go" data-id="${l.id}">שייך</button>
          </div>
        </div>`).join('')}
        ${loose.length ? `
        <details class="sup-orphan-more">
          <summary>עוד ${loose.length} חומרים עם מחיר ובלי ספק (לא חובה)</summary>
          ${orphanMatRows(loose)}
        </details>` : ''}
        <p class="form-hint" style="margin:6px 0 0">ספק שלא קיים ברשימה? מוסיפים אותו ב«+» ואז משייכים כאן.</p>
      </div>` : '';
  const count = (sid) => mats.filter((m) => String(m.supplierId) === String(sid)).length;
  const pairsHTML = pairs.length ? `
      <div class="sup-cleanup-block">
        <div class="sup-cleanup-title">👥 ספקים כפולים (${pairs.length})</div>
        ${pairs.map((p) => {
    const pro = p.drop.vatId && !p.keep.vatId ? p.drop : p.keep;
    const other = pro === p.drop ? p.keep : p.drop;
    return `
        <div class="sup-cleanup-row">
          <div><strong>${escapeHtml(p.keep.name)}</strong> (${count(p.keep.id)} חומרים) ו<strong>${escapeHtml(p.drop.name)}</strong> (${count(p.drop.id)} חומרים)
            <div class="form-hint">${escapeHtml(p.reason)} · אחרי המיזוג: «${escapeHtml(pro.name)}», ו«${escapeHtml(other.name)}» יישמר ככינוי</div></div>
          <button type="button" class="btn btn-primary btn-sm sup-merge" data-keep="${p.keep.id}" data-drop="${p.drop.id}">מזג</button>
        </div>`;
  }).join('')}
      </div>` : '';
  const crossHTML = cross.length ? `
      <div class="sup-cleanup-block">
        <div class="sup-cleanup-title">🔀 חומרים שנסרקו מספק אחד ונרשמו אצל ספק אחר (${cross.length})</div>
        ${cross.map((c) => `
        <div class="sup-cleanup-row">
          <div><strong>${escapeHtml(c.material.name)}</strong> — חשבונית של <strong>${escapeHtml(c.toSupplier.name)}</strong>${c.invoiceDate ? ` מ-${escapeHtml(formatDate(c.invoiceDate))}` : ''}, נרשם אצל ${escapeHtml(c.material.supplierName)}
            <div class="form-hint">«${escapeHtml(c.lineName)}» · ${formatMoney(c.unitPrice)}${c.priceBasis === 'per_kg' ? ' לק״ג' : ''}</div></div>
          <button type="button" class="btn btn-secondary btn-sm scan-line-move" data-line="${c.lineId}">העבר ל${escapeHtml(c.toSupplier.name)}</button>
        </div>`).join('')}
        ${cross.length > 1 ? '<button type="button" class="btn btn-primary btn-sm" id="scan-line-move-all" style="width:100%;margin-top:6px">העבר הכל</button>' : ''}
        <p class="form-hint" style="margin:6px 0 0">כל חומר יקבל שורה אצל הספק של החשבונית, עם המחיר שלו. אחרי ההעברה כדאי להציץ בהיסטוריית המחירים של הספק הקודם — ייתכן שנכנס אליה מחיר מהחשבונית הזו (🗑).</p>
      </div>` : '';
  slot.innerHTML = `<div class="card sup-cleanup-card"><div class="card-title">🧹 לסדר (${pairs.length + cross.length + orphanCount})</div>${pairsHTML}${crossHTML}${orphanHTML}</div>`;

  const bindAssign = (btnSel, selectSel, fn) => {
    slot.querySelectorAll(btnSel).forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (btn.disabled) return;
        const sid = slot.querySelector(`${selectSel}[data-id="${btn.dataset.id}"]`)?.value;
        if (!sid) { showToast('בחר ספק'); return; }
        btn.disabled = true;
        try {
          await fn(btn.dataset.id, sid);
          showToast('שויך ✓');
          requestAutoBackupNow().catch(() => {});
          await fillSupplierCleanup(container);
        } catch (e) {
          btn.disabled = false;
          showToast(e.message || 'השיוך נכשל');
        }
      });
    });
  };
  bindAssign('.orphan-mat-go', '.orphan-mat-sup', assignMaterialSupplier);
  bindAssign('.orphan-lot-go', '.orphan-lot-sup', assignLotSupplier);

  slot.querySelectorAll('.sup-merge').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (btn.disabled) return;
      const keep = suppliers.find((x) => String(x.id) === btn.dataset.keep);
      const drop = suppliers.find((x) => String(x.id) === btn.dataset.drop);
      if (!confirm(`למזג את «${drop?.name}» לתוך «${keep?.name}»?\n\nהחומרים, הסריקות והאצוות של «${drop?.name}» יעברו לספק אחד, והכפול יימחק. שמרת «נקודה טובה» לפני?`)) return;
      btn.disabled = true;
      try {
        const r = await mergeSuppliers(btn.dataset.keep, btn.dataset.drop);
        showToast(`מוזג ל«${r.name}» · ${r.materials} חומרים · ${r.scans} סריקות עברו`);
        requestAutoBackupNow().catch(() => {});
        await renderSuppliers(container);
      } catch (e) {
        btn.disabled = false;
        showToast(e.message || 'המיזוג נכשל');
      }
    });
  });
  const moveLines = async (ids, btn) => {
    if (btn.disabled) return;
    btn.disabled = true;
    let moved = 0;
    try {
      for (const id of ids) {
        await moveScanLineToSupplierOffer(id);
        moved += 1;
      }
      showToast(`${moved} שורות עברו לספק הנכון`);
      requestAutoBackupNow().catch(() => {});
      await renderSuppliers(container);
    } catch (e) {
      btn.disabled = false;
      showToast(`${moved ? `${moved} עברו · ` : ''}${e.message || 'ההעברה נכשלה'}`);
    }
  };
  slot.querySelectorAll('.scan-line-move').forEach((btn) => {
    btn.addEventListener('click', () => moveLines([btn.dataset.line], btn));
  });
  slot.querySelector('#scan-line-move-all')?.addEventListener('click', (e) => {
    if (!confirm(`להעביר את כל ${cross.length} השורות לספקים של החשבוניות?`)) return;
    moveLines(cross.map((c) => c.lineId), e.currentTarget);
  });
}

function renderBrowseCategoryBlock(cat, { search, expandedIds } = {}) {
  if (!cat.suppliers.length) return '';
  const matCount = cat.suppliers.reduce((n, s) => n + s.materials.length, 0);
  const isPackaging = isPackagingSupplierCategory(cat);
  const isCleaning = isCleaningSupplierCategory(cat);
  return `
    <div class="card supplier-browse-cat">
      <button type="button" class="supplier-browse-cat-header category-toggle-browse">
        <span class="supplier-browse-cat-name">${supplierCategoryIcon(cat)}${escapeHtml(cat.name)}</span>
        <span class="supplier-browse-cat-meta">${cat.suppliers.length} ספקים · ${matCount} ${supplierCategoryItemsLabel(cat)}</span>
      </button>
      <div class="supplier-browse-cat-body">
        ${cat.suppliers.map((s) => renderBrowseSupplierBlock(s, {
    search, expandedIds, isPackaging, isCleaning, categoryId: cat.id,
  })).join('')}
      </div>
    </div>`;
}

export function renderMaterialUpdatedAtHTML(m) {
  const iso = materialLastUpdatedAt(m);
  if (!iso) return '';
  const raw = String(iso).trim();
  const label = /^\d{4}-\d{2}-\d{2}$/.test(raw)
    ? formatDate(raw)
    : formatDateTime(raw);
  return `<span class="mat-updated-at">עודכן ${escapeHtml(label)}</span>`;
}

function renderMaterialBarcodeMeta(m) {
  const codes = getMaterialBarcodes(m);
  if (!codes.length) return '';
  return codes.map((code) => `<span class="mat-barcode-chip" title="ברקוד משויך">${escapeHtml(code)}</span>`).join(' ');
}

function renderBarcodeAssignButton(materialId, { hasBarcode = false } = {}) {
  return `
    <button type="button"
      class="btn btn-secondary btn-sm btn-icon mat-barcode-scan-btn${hasBarcode ? ' has-barcode' : ''}"
      data-id="${materialId}"
      title="${hasBarcode ? 'סרוק מחדש / עדכן ברקוד' : 'צלם וסרוק ברקוד לשייך לחומר'}">
      📷
    </button>`;
}

async function scanAndAssignMaterialBarcode(materialId, { onDone } = {}) {
  const mid = readId(materialId);
  if (!mid) return;
  openBarcodeScanner({
    title: '📷 סריקת ברקוד לשייך',
    hint: 'כוון את המצלמה לברקוד על האריזה',
    onDecode: async (text) => {
      const code = sanitizeBarcode(text);
      if (!code) {
        showToast('לא זוהה ברקוד');
        return;
      }
      try {
        await updateRawMaterial(mid, { barcode: code });
        showToast(`ברקוד שויך: ${code}`);
        requestAutoBackupNow().catch(() => {});
        if (onDone) await onDone(code);
      } catch (e) {
        showToast(e.message || 'שגיאה בשיוך ברקוד');
      }
    },
  });
}

function bindMaterialBarcodeScanButtons(root, { onAssigned } = {}) {
  root?.querySelectorAll('.mat-barcode-scan-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      scanAndAssignMaterialBarcode(btn.dataset.id, { onDone: onAssigned });
    });
  });
}

function bindMaterialBarcodeFormField() {
  const input = document.getElementById('mat-barcode');
  const scanBtn = document.getElementById('mat-barcode-scan');
  const clearBtn = document.getElementById('mat-barcode-clear');
  if (!input) return;
  scanBtn?.addEventListener('click', () => {
    openBarcodeScanner({
      title: '📷 סריקת ברקוד לשייך',
      hint: 'כוון את המצלמה לברקוד על האריזה',
      onDecode: (text) => {
        const code = sanitizeBarcode(text);
        if (!code) {
          showToast('לא זוהה ברקוד');
          return;
        }
        input.value = code;
        input.dispatchEvent(new Event('input', { bubbles: true }));
        showToast(`ברקוד: ${code}`);
      },
    });
  });
  clearBtn?.addEventListener('click', () => {
    input.value = '';
    input.focus();
  });
}

export function renderBrowseMaterialRow(m, { forceActive = false } = {}) {
  const isActive = forceActive || m.active === true;
  const rowClass = isActive ? 'browse-material-row--active' : 'browse-material-row--inactive';
  const defaultBadge = m.isRecipeDefault
    ? ' <span class="recipe-default-badge" title="ברירת מחדל למתכונים">★</span>'
    : '';
  const packMeta = renderPackagingMetaLine(m).replace(/^\s·\s*/, '');
  const hasBarcode = getMaterialBarcodes(m).length > 0;
  const sku = sanitizeSku(m.sku);
  return `
        <div class="browse-material-item" data-material-id="${m.id}">
          <button type="button" class="browse-material-row ${rowClass}" data-material-id="${m.id}">
            <span class="browse-mat-main">
              <span class="browse-mat-name">${escapeHtml(m.name)}${defaultBadge}</span>
              ${renderMaterialUpdatedAtHTML(m)}
              <span class="browse-mat-price">${formatMaterialPriceMeta(m)}</span>
              ${sku ? `<span class="browse-mat-sku" title="מק״ט">מק״ט ${escapeHtml(sku)}</span>` : ''}
              ${packMeta ? `<span class="browse-mat-pack">${packMeta}</span>` : ''}
              ${hasBarcode ? `<span class="browse-mat-barcode">${renderMaterialBarcodeMeta(m)}</span>` : ''}
            </span>
          </button>
          ${renderBarcodeAssignButton(m.id, { hasBarcode })}
        </div>`;
}

/** שורות החומרים של ספק — מחולקות לפי קבוצות המחסן (אם התחילו לחלק). */
function renderBrowseRowsByGroupHTML(materials, rowOpts = {}) {
  const groups = materialGroupsCache;
  if (!groups?.length) return materials.map((m) => renderBrowseMaterialRow(m, rowOpts)).join('');
  const sections = splitByMaterialGroups(materials, groups, (m) => m);
  return sections.map(({ group, items }) => `
    <div class="browse-mat-group-label">${group ? escapeHtml(group.name) : 'בלי קבוצה'}</div>
    ${items.map((m) => renderBrowseMaterialRow(m, rowOpts)).join('')}`).join('');
}

function renderBrowseSupplierMaterialsHTML(materials, { isPackaging = false, isCleaning = false } = {}) {
  if (isPackaging || isCleaning) {
    if (!materials.length) return '';
    return `
      <div class="browse-mats-section browse-mats-section--active">
        <div class="browse-mats-section-label">${isCleaning ? 'חומרי ניקיון' : 'אריזות'} (${materials.length})</div>
        ${renderBrowseRowsByGroupHTML(materials, { forceActive: true })}
      </div>`;
  }
  const activeMats = materials.filter((m) => m.active === true);
  const inactiveMats = materials.filter((m) => m.active !== true);
  const sections = [];

  if (activeMats.length) {
    sections.push(`
      <div class="browse-mats-section browse-mats-section--active">
        <div class="browse-mats-section-label">פעילים (${activeMats.length})</div>
        ${renderBrowseRowsByGroupHTML(activeMats)}
      </div>`);
  }
  if (inactiveMats.length) {
    if (activeMats.length) {
      sections.push('<div class="browse-mats-divider" role="separator" aria-hidden="true"></div>');
    }
    sections.push(`
      <div class="browse-mats-section browse-mats-section--inactive">
        <div class="browse-mats-section-label">לא פעילים (${inactiveMats.length})</div>
        ${renderBrowseRowsByGroupHTML(inactiveMats)}
      </div>`);
  }
  return sections.join('');
}

function renderBrowseSupplierBlock(supplier, {
  search, expandedIds, isPackaging = false, isCleaning = false, categoryId = null,
} = {}) {
  const expanded = supplier.autoExpand || expandedIds.has(supplier.id);
  const collapsedClass = expanded ? '' : ' is-collapsed';
  const activeCount = supplier.materials.filter((m) => m.active === true).length;
  const inactiveCount = supplier.materials.length - activeCount;
  const metaParts = [];
  if (isPackaging || isCleaning) {
    metaParts.push(`${supplier.materials.length} ${isCleaning ? 'חומרי ניקיון' : 'אריזות'}`);
  } else {
    if (activeCount) metaParts.push(`${activeCount} פעילים`);
    if (inactiveCount) metaParts.push(`${inactiveCount} לא פעילים`);
  }
  if (supplier.crossCategory) metaParts.push('גם בקטגוריה אחרת');
  const metaText = metaParts.length ? metaParts.join(' · ') : '0 חומרים';
  return `
    <section class="supplier-browse-block${collapsedClass}" data-supplier-id="${supplier.id}" data-category-id="${categoryId || ''}">
      <div class="supplier-browse-sup-top">
        <button type="button" class="supplier-browse-sup-header supplier-toggle-browse">
          <span class="supplier-browse-sup-name">${escapeHtml(supplier.name)}${supplier.crossCategory ? ' <span class="supplier-cross-cat-badge">גם כאן</span>' : ''}</span>
          <span class="supplier-browse-sup-meta">${metaText}</span>
        </button>
      </div>
      ${supplier.materials.length
    ? `<div class="supplier-browse-mats">
        ${renderBrowseSupplierMaterialsHTML(supplier.materials, { isPackaging, isCleaning })}
      </div>`
    : `<p class="form-hint supplier-browse-empty">${isCleaning ? 'אין חומרי ניקיון' : (isPackaging ? 'אין אריזות' : 'אין חומרי גלם')}${supplier.isUnassigned ? '' : ' — לחץ + למעלה להוספה'}</p>`}
    </section>`;
}

async function openBrowseAddMaterialPicker(container) {
  const [categories, suppliers] = await Promise.all([
    getSupplierCategories(),
    getSuppliers(),
  ]);
  if (!suppliers.length) {
    showToast('אין ספקים — הוסף ספק בלשונית עריכה');
    return;
  }
  const byCat = new Map(categories.map((c) => [idKey(c.id), []]));
  const uncategorized = [];
  for (const s of suppliers) {
    const cid = idKey(s.categoryId);
    if (cid && byCat.has(cid)) byCat.get(cid).push(s);
    else uncategorized.push(s);
  }
  const groupedOptions = [
    ...categories.map((cat) => {
      const list = byCat.get(idKey(cat.id)) || [];
      if (!list.length) return '';
      return `<optgroup label="${escapeHtml(cat.name)}">
        ${list.map((s) => `<option value="${s.id}">${escapeHtml(s.name)}</option>`).join('')}
      </optgroup>`;
    }),
    uncategorized.length
      ? `<optgroup label="ללא קטגוריה">
          ${uncategorized.map((s) => `<option value="${s.id}">${escapeHtml(s.name)}</option>`).join('')}
        </optgroup>`
      : '',
  ].join('');

  openModal({
    title: 'חומר גלם חדש',
    bodyHTML: `
      <p class="form-hint" style="margin-top:0">בחר ספק ואז מלא את פרטי החומר (אריזה / ניקיון לפי קטגוריית הספק)</p>
      <div class="form-group">
        <label for="browse-add-supplier">ספק</label>
        <select id="browse-add-supplier">
          <option value="">— בחר ספק —</option>
          ${groupedOptions}
        </select>
      </div>`,
    footerHTML: `<button type="button" class="btn btn-secondary modal-cancel">ביטול</button>
      <button type="button" class="btn btn-primary" id="browse-add-continue">המשך</button>`,
  });

  document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);
  document.getElementById('browse-add-continue')?.addEventListener('click', () => {
    const supplierId = readId(document.getElementById('browse-add-supplier')?.value);
    if (!supplierId) {
      showToast('בחר ספק');
      return;
    }
    const supplier = findById(suppliers, supplierId);
    if (!supplier) {
      showToast('ספק לא נמצא');
      return;
    }
    const categoryId = readId(supplier.categoryId);
    if (!categoryId) {
      showToast('לספק אין קטגוריה — ערוך את הספק בלשונית עריכה');
      return;
    }
    const category = findById(categories, categoryId);
    const catSuppliers = suppliers.filter((s) => idsEqual(s.categoryId, categoryId));
    const expandedIds = new Set(
      JSON.parse(container.dataset.browseExpanded || '[]').map(String).filter((id) => id && id !== 'NaN'),
    );
    expandedIds.add(idKey(supplierId));
    container.dataset.browseExpanded = JSON.stringify([...expandedIds]);
    closeModal();
    setTimeout(() => {
      openAddMaterialModal(container, categoryId, catSuppliers, category, {
        preferredSupplierId: supplierId,
      });
    }, 180);
  });
}

function sortMaterialOffersForTable(offers, currentId, supMap) {
  return [...(offers || [])].sort((a, b) => {
    if (idsEqual(a.id, currentId)) return -1;
    if (idsEqual(b.id, currentId)) return 1;
    const na = mapGetById(supMap, a.supplierId) || '';
    const nb = mapGetById(supMap, b.supplierId) || '';
    const naId = Number(a.id);
    const nbId = Number(b.id);
    if (Number.isFinite(naId) && Number.isFinite(nbId)) {
      return na.localeCompare(nb, 'he') || naId - nbId;
    }
    return na.localeCompare(nb, 'he') || idKey(a.id).localeCompare(idKey(b.id));
  });
}

function offerUnitPriceFromInput(offer, rawValue, { simplePrice = false } = {}) {
  if (simplePrice) return Number(rawValue);
  const pricing = rawMaterialPricingFromPerKg({
    pricePerKg: rawValue,
    packageWeightKg: packageWeightKgFromGrams(offer.packageWeightGrams),
  });
  return pricing.unitPrice;
}

/** מיקום שורת מק״ט נוסף בתוך skuVariants של השורה (לפעולות) */
function skuVariantIndexOf(offer, line) {
  const key = `${String(line.sku || '').toLocaleLowerCase('he')}|${line.packageWeightGrams || ''}`;
  return sanitizeSkuVariants(offer?.skuVariants)
    .findIndex((v) => `${String(v.sku || '').toLocaleLowerCase('he')}|${v.packageWeightGrams || ''}` === key);
}

/**
 * פרופיל חומר: טבלה צפופה לכל ספק, שורה לכל מק״ט (מק״ט, שם מסחרי, כמות באריזה, מחיר, מחיר לק״ג/ליח׳).
 * ★ בכותרת = הספק שנכנס למתכונים; «ראשי» = המק״ט של הספק שנכנס למתכונים.
 * לחיצה על שורה → פרופיל המק״ט. כשהמחיר האחרון שנקנה הוא של מק״ט נוסף — השורה צהובה עם «לראשי».
 */
function renderMaterialSkuTablesHTML(offers, supMap, { simplePrice = false, isPackaging = false, showDefault = true } = {}) {
  if (!offers?.length) return '<p class="form-hint">אין שיוך לספקים עדיין</p>';
  const fmtDate = (d) => (d ? formatDate(d) : '—');
  const tables = offers.map((o) => {
    const supplierName = o.supplierId ? (mapGetById(supMap, o.supplierId) || '—') : 'ללא ספק';
    const isDefault = !!o.isRecipeDefault;
    const lines = getMaterialSkuLines(o);
    const literKg = sanitizeKgPerLiter(o.kgPerLiter);
    const unitWord = literKg != null ? 'ליטר' : 'ק״ג';
    const primaryDate = lines[0]?.lastPurchaseAt || '';
    let suggest = false;
    const body = lines.map((line) => {
      const price = Number(line.unitPrice) || 0;
      const idx = line.primary ? -1 : skuVariantIndexOf(o, line);
      let pack = '—';
      let per = '—';
      if (isPackaging) {
        const units = Number(line.packUnitsCount) || 0;
        pack = units > 1 ? `${units} יח׳` : '—';
        per = price > 0 && units > 1 ? `${formatMoney(Math.round((price / units) * 10000) / 10000)}/יח׳` : '—';
      } else if (!simplePrice) {
        const ppk = computePricePerKg(price, line.packageWeightGrams);
        pack = line.packageWeightGrams
          ? (literKg != null ? `${line.packageWeightGrams / 1000} ליטר` : formatWeightGrams(line.packageWeightGrams))
          : '—';
        per = ppk != null ? `${formatMoney(ppk)}/${unitWord}` : '—';
      }
      const newer = !line.primary && line.lastPurchaseAt && line.lastPurchaseAt > primaryDate;
      if (newer) suggest = true;
      const mark = line.primary
        ? `<span class="sku-primary-badge" title="${isDefault ? 'נכנס למתכונים' : 'המק״ט הראשי של הספק'}">${isDefault && showDefault ? '★' : 'ראשי'}</span>`
        : (newer && idx >= 0 ? `<button type="button" class="btn btn-primary btn-sm sku-promote" data-offer-id="${o.id}" data-index="${idx}">לראשי</button>` : '');
      return `
            <tr class="sku-row${line.primary && isDefault ? ' is-recipe-default' : ''}${newer ? ' sku-row-newer' : ''}" data-offer-id="${o.id}" data-index="${idx}" tabindex="0" title="פרופיל מק״ט">
              <td class="sku-c-mark">${mark}</td>
              <td class="sku-c-sku">${escapeHtml(line.sku || '—')}</td>
              <td class="sku-c-name">${escapeHtml(line.invoiceName || (line.primary ? o.name : '') || '—')}</td>
              ${simplePrice && !isPackaging ? '' : `<td>${pack}</td>`}
              <td>${price > 0 ? formatMoney(price) : '—'}</td>
              ${simplePrice && !isPackaging ? '' : `<td class="sku-c-per">${per}</td>`}
              <td class="sku-c-date">${fmtDate(line.lastPurchaseAt)}</td>
              ${simplePrice ? '' : `<td class="sku-c-spec">${line.spec ? `<span class="sku-spec-ok" title="מפרט מאושר">✓ ${escapeHtml(formatDate((line.spec.confirmedAt || '').slice(0, 10)))}</span>` : '<span class="sku-spec-missing" title="אין מפרט">— חסר</span>'}</td>`}
            </tr>`;
    }).join('');
    const packHead = isPackaging ? 'יח׳ בקרטון' : 'אריזה';
    const perHead = isPackaging ? 'ליחידה' : `ל${unitWord}`;
    return `
      <div class="sku-supplier-table${isDefault ? ' is-recipe-default' : ''}">
        <div class="sku-supplier-head">
          <span class="sku-supplier-name">${escapeHtml(supplierName)}</span>
          ${showDefault ? `<button type="button" class="btn btn-sm sku-default-btn set-offer-default${isDefault ? ' is-on' : ''}" data-id="${o.id}" data-on="${isDefault ? '1' : '0'}" title="${isDefault ? 'הספק הזה נכנס למתכונים — לחץ לביטול' : 'להכניס את הספק הזה למתכונים'}">${isDefault ? '★ במתכונים' : '☆'}</button>` : ''}
          <button type="button" class="btn btn-secondary btn-sm sku-add" data-offer-id="${o.id}">+ מק״ט</button>
        </div>
        <div class="table-scroll">
          <table class="data-table sku-table">
            <thead><tr><th></th><th>מק״ט</th><th>שם מסחרי</th>${simplePrice && !isPackaging ? '' : `<th>${packHead}</th>`}<th>מחיר</th>${simplePrice && !isPackaging ? '' : `<th>${perHead}</th>`}<th class="sku-c-date">נקנה</th>${simplePrice ? '' : '<th class="sku-c-spec">מפרט</th>'}</tr></thead>
            <tbody>${body}</tbody>
          </table>
        </div>
        ${simplePrice ? '' : materialSpecSummaryHTML(o)}
        ${suggest ? '<p class="form-hint sku-newer-hint">המחיר האחרון שנקנה הוא של מק״ט שאינו הראשי — «לראשי» מכניס אותו למתכונים</p>' : ''}
      </div>`;
  }).join('');
  return `
      <div class="material-detail-sku-tables">
        <h4 class="material-detail-subtitle">ספקים ומק״טים</h4>
        ${tables}
        ${showDefault ? '<p class="form-hint">★ — הספק שנכנס למתכונים · לחיצה על שורה פותחת את פרופיל המק״ט</p>' : '<p class="form-hint">לחיצה על שורה פותחת את פרופיל המק״ט</p>'}
      </div>`;
}

function allergenNamesText(ids) {
  return sanitizeProductAllergenIds(ids).map((id) => productAllergenLabel(id)).join(', ');
}

/** שורת סיכום מתחת לטבלת הספק: כמה מק״טים עם מפרט + «מכיל» / «עלול להכיל» של החומר */
function materialSpecSummaryHTML(offer) {
  const sum = summarizeMaterialSpecs(offer);
  const contains = allergenNamesText(offer.allergens);
  const may = allergenNamesText(offer.mayContain);
  const reviewed = !!offer.allergensReviewedAt;
  const parts = [`מפרטים: ${sum.specCount} מתוך ${sum.lineCount} מק״טים`];
  if (reviewed) {
    parts.push(`מכיל: ${contains || 'אין'}`);
    if (may) parts.push(`עלול להכיל: ${may}`);
  } else if (sum.specCount) {
    parts.push(`מכיל לפי מה שנסרק: ${contains || 'אין'}`);
    if (may) parts.push(`עלול להכיל: ${may}`);
    parts.push('חסרים מפרטים, החומר עוד לא נחשב נבדק');
  } else {
    parts.push('אלרגנים: עוד לא נבדקו');
  }
  return `<p class="form-hint sku-spec-summary">${escapeHtml(parts.join(' · '))}</p>`;
}

function specChipsHTML(ids, { emptyText = 'אין' } = {}) {
  const list = sanitizeProductAllergenIds(ids);
  if (!list.length) return `<span class="form-hint">${emptyText}</span>`;
  return list.map((id) => `<span class="sku-spec-chip">${escapeHtml(productAllergenLabel(id))}</span>`).join('');
}

const SPEC_TEXT_FIELDS = [
  ['ingredients', 'רכיבים', true],
  ['manufacturer', 'יצרן', false],
  ['kosher', 'כשרות', false],
  ['storage', 'אחסון', false],
  ['shelfLife', 'חיי מדף', false],
  ['origin', 'ארץ ייצור', false],
];

/** מפרט שמור על המק״ט (או «אין מפרט») */
function savedSpecHTML(spec) {
  if (!spec) return '<p class="form-hint">אין מפרט למק״ט הזה עדיין. סרקו מפרט מהספק כדי למלא אלרגנים.</p>';
  const rows = SPEC_TEXT_FIELDS
    .filter(([k]) => spec[k])
    .map(([k, label]) => `<div class="sku-spec-field"><span>${label}</span><div>${escapeHtml(spec[k])}</div></div>`)
    .join('');
  const meta = [
    spec.specDate ? `תאריך מפרט ${formatDate(spec.specDate)}` : '',
    spec.confirmedAt ? `אושר ${formatDate(spec.confirmedAt.slice(0, 10))}` : '',
    spec.fileName ? escapeHtml(spec.fileName) : '',
  ].filter(Boolean).join(' · ');
  return `
    <div class="sku-spec-saved">
      <div class="sku-spec-line"><strong>מכיל:</strong> ${specChipsHTML(spec.contains)}</div>
      <div class="sku-spec-line"><strong>עלול להכיל:</strong> ${specChipsHTML(spec.mayContain)}</div>
      ${meta ? `<p class="form-hint">${meta}</p>` : ''}
      ${rows ? `<details class="sku-spec-details"><summary>פרטי המפרט</summary>${rows}</details>` : ''}
    </div>`;
}

function specAllergenPickerHTML(name, selected, current) {
  const sel = new Set(sanitizeProductAllergenIds(selected));
  const cur = new Set(sanitizeProductAllergenIds(current));
  return `<div class="mat-allergen-chips">${PRODUCT_ALLERGENS.map((a) => {
    const isNew = sel.has(a.id) && !cur.has(a.id);
    return `<label class="mat-allergen-chip${isNew ? ' is-new' : ''}" title="${isNew ? 'חדש לעומת מה שמסומן היום' : ''}"><input type="checkbox" class="skp-spec-${name}" value="${a.id}" ${sel.has(a.id) ? 'checked' : ''}><span>${escapeHtml(a.label)}</span></label>`;
  }).join('')}</div>`;
}

/** טופס בדיקה לתוצאת הסריקה — הכל ניתן לתיקון לפני שמירה */
export function specReviewHTML(draft, { lineSku = '', offer = {} } = {}) {
  const mismatch = specSkuMismatch(draft.specSku, lineSku);
  const inSpec = new Set([...sanitizeProductAllergenIds(draft.contains), ...sanitizeProductAllergenIds(draft.mayContain)]);
  const missing = sanitizeProductAllergenIds(offer.allergens).filter((id) => !inSpec.has(id));
  const fields = SPEC_TEXT_FIELDS.map(([k, label, wide]) => (wide
    ? `<label class="form-group sku-profile-wide"><span>${label}</span><textarea id="skp-spec-f-${k}" rows="3">${escapeHtml(draft[k] || '')}</textarea></label>`
    : `<label class="form-group"><span>${label}</span><input type="text" id="skp-spec-f-${k}" value="${escapeAttr(draft[k] || '')}"></label>`)).join('');
  return `
    <div class="sku-spec-review">
      <p class="sku-spec-review-title">בדוק את מה שנקרא מהמפרט${draft.fileName ? ` (${escapeHtml(draft.fileName)})` : ''}:</p>
      ${mismatch ? `<p class="sku-spec-warn">⚠️ במפרט כתוב מק״ט ${escapeHtml(draft.specSku)}, ובשורה הזו ${escapeHtml(lineSku)}. ודא שזה המפרט הנכון.</p>` : ''}
      ${draft.confidence === 'low' ? '<p class="sku-spec-warn">⚠️ הקריאה לא הייתה ברורה. כדאי לבדוק כל שדה.</p>' : ''}
      ${draft.notes ? `<p class="form-hint">הערת הסריקה: ${escapeHtml(draft.notes)}</p>` : ''}
      ${missing.length ? `<p class="sku-spec-warn" id="skp-spec-missing">⚠️ מסומן היום בחומר ולא נקרא מהמפרט: ${escapeHtml(allergenNamesText(missing))}. אם החומר מכיל — סמן למטה לפני האישור.</p>` : ''}
      <div class="sku-spec-group"><strong>מכיל</strong>${specAllergenPickerHTML('contains', draft.contains, offer.allergens)}</div>
      <div class="sku-spec-group"><strong>עלול להכיל</strong>${specAllergenPickerHTML('may', draft.mayContain, offer.mayContain)}</div>
      <p class="form-hint">מסומן בצהוב = מסומן · מסגרת כתומה = חדש לעומת מה שיש היום בחומר</p>
      <div class="sku-profile-grid">
        ${fields}
        <label class="form-group"><span>תאריך מפרט</span><input type="date" id="skp-spec-f-specDate" value="${escapeAttr(draft.specDate || '')}"></label>
      </div>
      <div class="sku-profile-actions">
        <button type="button" class="btn btn-primary btn-sm" id="skp-spec-confirm">✓ אשר ושמור למק״ט</button>
        <button type="button" class="btn btn-secondary btn-sm" id="skp-spec-cancel">ביטול</button>
      </div>
    </div>`;
}

/** אזור «מפרט ואלרגנים» בפרופיל מק״ט: סריקה (מצלמה / קובץ), בדיקה, אישור */
function bindSkuSpecSection(offer, index) {
  const host = document.getElementById('skp-spec-body');
  if (!host) return;
  let current = offer;
  const lineSpec = () => (index === -1
    ? getMaterialSkuLines(current)[0]?.spec
    : sanitizeSkuVariants(current.skuVariants)[index]?.spec) || null;
  const showSaved = () => { host.innerHTML = savedSpecHTML(lineSpec()); };
  const setBusy = (on) => {
    ['skp-spec-camera', 'skp-spec-file'].forEach((id) => {
      const b = document.getElementById(id);
      if (b) b.disabled = on;
    });
  };
  const onFile = async (file) => {
    if (!file) return;
    setBusy(true);
    host.innerHTML = '<p class="form-hint sku-spec-status">קורא את המפרט...</p>';
    try {
      const { parseSpecFile } = await import('../spec-scan.js?v=737');
      const draft = await parseSpecFile(file, {
        onStatus: (t) => { const el = host.querySelector('.sku-spec-status'); if (el) el.textContent = t; },
      });
      const lineSku = document.getElementById('skp-sku')?.value || '';
      host.innerHTML = specReviewHTML(draft, { lineSku, offer: current });
      document.getElementById('skp-spec-cancel')?.addEventListener('click', () => { showSaved(); setBusy(false); });
      document.getElementById('skp-spec-confirm')?.addEventListener('click', async (e) => {
        const btn = e.currentTarget;
        if (btn.disabled) return;
        btn.disabled = true;
        const picked = (name) => [...host.querySelectorAll(`.skp-spec-${name}:checked`)].map((i) => i.value);
        const spec = { ...draft, contains: picked('contains'), mayContain: picked('may') };
        for (const [k] of SPEC_TEXT_FIELDS) spec[k] = document.getElementById(`skp-spec-f-${k}`)?.value || '';
        spec.specDate = document.getElementById('skp-spec-f-specDate')?.value || '';
        try {
          await saveMaterialSkuSpec(offer.id, index, spec);
          current = findById(await getRawMaterials(), offer.id) || current;
          showToast(current.allergensReviewedAt ? 'המפרט נשמר ✓ האלרגנים עודכנו בחומר' : 'המפרט נשמר ✓ חסרים מפרטים לשאר המק״טים');
          requestAutoBackupNow().catch(() => {});
          showSaved();
          setBusy(false);
        } catch (err) {
          btn.disabled = false;
          showToast(err.message || 'שגיאה');
        }
      });
    } catch (err) {
      showSaved();
      setBusy(false);
      showToast(err.message || 'קריאת המפרט נכשלה');
    }
  };
  const cam = document.getElementById('skp-spec-cam');
  const pick = document.getElementById('skp-spec-input');
  document.getElementById('skp-spec-camera')?.addEventListener('click', () => cam?.click());
  document.getElementById('skp-spec-file')?.addEventListener('click', () => pick?.click());
  [cam, pick].forEach((inp) => inp?.addEventListener('change', () => {
    const f = inp.files?.[0];
    inp.value = '';
    onFile(f);
  }));
  showSaved();
}

function bindMaterialSkuTables(container, currentId, { simplePrice = false, isPackaging = false } = {}) {
  const host = document.querySelector('.material-detail-sku-tables');
  host?.querySelectorAll('.sku-promote').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      if (btn.dataset.busy) return;
      if (!confirm('להפוך את המק״ט הזה לראשי? המחיר שלו ייכנס למתכונים (נרשם בהיסטוריית המחירים).')) return;
      btn.dataset.busy = '1';
      try {
        await promoteSkuVariantToPrimary(readId(btn.dataset.offerId), Number(btn.dataset.index));
        showToast('המק״ט הפך לראשי ✓');
        requestAutoBackupNow().catch(() => {});
        await reopenMaterialDetailAfterChange(container, currentId);
      } catch (err) {
        delete btn.dataset.busy;
        showToast(err.message || 'שגיאה');
      }
    });
  });
  const open = (offerId, index) => openSkuProfileModal(container, currentId, offerId, index, { simplePrice, isPackaging });
  host?.querySelectorAll('.sku-add').forEach((btn) => {
    btn.addEventListener('click', () => open(readId(btn.dataset.offerId), null));
  });
  host?.querySelectorAll('tr.sku-row').forEach((tr) => {
    const go = () => open(readId(tr.dataset.offerId), Number(tr.dataset.index));
    tr.addEventListener('click', (e) => { if (!e.target.closest('button')) go(); });
    tr.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  });
}

/**
 * פרופיל מק״ט: מק״ט, שם מסחרי, כמות באריזה (ק״ג / יח׳ בקרטון), מחיר לאריזה → מחיר לק״ג / ליחידה.
 * index: ‎-1 ראשי · מספר = מק״ט נוסף · null = מק״ט חדש לספק.
 */
async function openSkuProfileModal(container, currentId, offerId, index, { simplePrice = false, isPackaging = false } = {}) {
  const offer = findById(await getRawMaterials(), offerId);
  if (!offer) return showToast('חומר לא נמצא');
  const suppliers = await getSuppliers();
  const supplierName = offer.supplierId ? (findById(suppliers, offer.supplierId)?.name || '—') : 'ללא ספק';
  const isNew = index == null;
  const isPrimary = index === -1;
  const line = isNew ? {} : (isPrimary ? getMaterialSkuLines(offer)[0] : sanitizeSkuVariants(offer.skuVariants)[index]);
  if (!line) return showToast('מק״ט לא נמצא');
  const literKg = sanitizeKgPerLiter(offer.kgPerLiter);
  const unitWord = literKg != null ? 'ליטר' : 'ק״ג';
  const showWeight = !simplePrice;
  const back = () => reopenMaterialDetailAfterChange(container, currentId);
  const kgVal = line.packageWeightGrams ? line.packageWeightGrams / 1000 : '';
  const unitsVal = Number(line.packUnitsCount) > 1 ? line.packUnitsCount : '';
  const priceVal = Number(line.unitPrice) > 0 ? line.unitPrice : '';
  const role = isNew ? 'מק״ט חדש' : (isPrimary ? (offer.isRecipeDefault ? '★ ראשי — נכנס למתכונים' : 'ראשי') : 'מק״ט נוסף');
  openModal({
    title: escapeHtml(`${offer.name} · ${supplierName}`),
    modalClass: 'modal-sku-profile',
    bodyHTML: `
      <p class="form-hint sku-profile-role">${role}${line.lastPurchaseAt ? ` · נקנה ${formatDate(line.lastPurchaseAt)}${line.lastInvoiceNumber ? ` · חשבונית ${escapeHtml(line.lastInvoiceNumber)}` : ''}` : ''}</p>
      <div class="sku-profile-grid">
        <label class="form-group"><span>מק״ט</span><input type="text" id="skp-sku" value="${escapeHtml(line.sku || '')}" autocomplete="off"></label>
        <label class="form-group sku-profile-wide"><span>שם מסחרי (כמו בחשבונית)</span><input type="text" id="skp-name" value="${escapeHtml(line.invoiceName || '')}" placeholder="${escapeHtml(offer.name)}"></label>
        ${showWeight ? `<label class="form-group"><span>כמות באריזה (${unitWord})</span><input type="number" id="skp-kg" min="0" step="0.001" inputmode="decimal" value="${kgVal}"></label>` : ''}
        ${isPackaging ? `<label class="form-group"><span>יח׳ בקרטון</span><input type="number" id="skp-units" min="1" step="1" inputmode="numeric" value="${unitsVal}"></label>` : ''}
        <label class="form-group"><span>${simplePrice && !isPackaging ? 'מחיר' : 'מחיר לאריזה'} (₪)</span><input type="number" id="skp-price" min="0" step="0.01" inputmode="decimal" value="${priceVal}"></label>
        ${showWeight || isPackaging ? '<div class="form-group"><span>מחושב</span><strong id="skp-per">—</strong></div>' : ''}
      </div>
      ${isPrimary ? '<p class="form-hint">שינוי מחיר של המק״ט הראשי נשמר בהיסטוריית המחירים ומעדכן את המתכונים.</p>' : ''}
      ${!simplePrice && !isNew ? `
      <div class="sku-spec-section">
        <h4 class="material-detail-subtitle">📄 מפרט ואלרגנים</h4>
        <div id="skp-spec-body"></div>
        <div class="sku-profile-actions">
          <button type="button" class="btn btn-secondary btn-sm" id="skp-spec-camera">📷 צלם מפרט</button>
          <button type="button" class="btn btn-secondary btn-sm" id="skp-spec-file">📎 בחר קובץ</button>
        </div>
        <p class="form-hint">PDF · Word · Excel · תמונה. אחרי הסריקה בודקים ומאשרים, ורק אז זה נשמר.</p>
        <input type="file" id="skp-spec-cam" accept="image/*" capture="environment" hidden>
        <input type="file" id="skp-spec-input" accept="${SPEC_FILE_ACCEPT}" hidden>
      </div>` : ''}
      ${!isNew && !isPrimary ? `
      <div class="sku-profile-actions">
        <button type="button" class="btn btn-secondary btn-sm" id="skp-promote">⬆ הפוך לראשי (למתכונים)</button>
        <button type="button" class="btn btn-secondary btn-sm" id="skp-delete">🗑 מחק מק״ט</button>
      </div>` : ''}`,
    footerHTML: `
      <button type="button" class="btn btn-secondary" id="skp-back">← חזרה</button>
      <button type="button" class="btn btn-primary" id="skp-save">שמור</button>`,
  });
  const num = (id) => {
    const v = document.getElementById(id)?.value;
    return v === '' || v == null ? null : Number(String(v).replace(',', '.'));
  };
  const refresh = () => {
    const el = document.getElementById('skp-per');
    if (!el) return;
    const price = num('skp-price');
    if (isPackaging) {
      const u = num('skp-units');
      el.textContent = price > 0 && u > 1 ? `${formatMoney(Math.round((price / u) * 10000) / 10000)} ליחידה` : '—';
    } else {
      const kg = num('skp-kg');
      el.textContent = price > 0 && kg > 0 ? `${formatMoney(Math.round((price / kg) * 100) / 100)} ל${unitWord}` : '—';
    }
  };
  ['skp-price', 'skp-kg', 'skp-units'].forEach((id) => document.getElementById(id)?.addEventListener('input', refresh));
  refresh();
  if (!simplePrice && !isNew) bindSkuSpecSection(offer, index);
  document.getElementById('skp-back')?.addEventListener('click', back);
  document.getElementById('skp-save')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    if (btn.disabled) return;
    btn.disabled = true;
    try {
      const data = {
        sku: document.getElementById('skp-sku')?.value,
        invoiceName: document.getElementById('skp-name')?.value,
        unitPrice: num('skp-price') || 0,
      };
      if (showWeight) data.packageWeightGrams = num('skp-kg') > 0 ? Math.round(num('skp-kg') * 1000) : null;
      if (isPackaging) data.packUnitsCount = num('skp-units');
      await saveMaterialSkuLine(offer.id, index, data);
      showToast(isNew ? 'המק״ט נוסף ✓' : 'נשמר ✓');
      requestAutoBackupNow().catch(() => {});
      await back();
    } catch (err) {
      btn.disabled = false;
      showToast(err.message || 'שגיאה');
    }
  });
  document.getElementById('skp-promote')?.addEventListener('click', async () => {
    if (!confirm('להפוך את המק״ט הזה לראשי? המחיר שלו ייכנס למתכונים (נרשם בהיסטוריית המחירים).')) return;
    try {
      await promoteSkuVariantToPrimary(offer.id, index);
      showToast('המק״ט הפך לראשי ✓');
      requestAutoBackupNow().catch(() => {});
      await back();
    } catch (err) { showToast(err.message || 'שגיאה'); }
  });
  document.getElementById('skp-delete')?.addEventListener('click', async () => {
    if (!confirm(`למחוק את המק״ט ${line.sku || ''}? (המק״ט הראשי והמתכונים לא משתנים)`)) return;
    try {
      await removeMaterialSkuVariant(offer.id, index);
      showToast('המק״ט נמחק');
      requestAutoBackupNow().catch(() => {});
      await back();
    } catch (err) { showToast(err.message || 'שגיאה'); }
  });
}

function usedSupplierIdsFromOffers(offers) {
  return new Set((offers || []).map((o) => idKey(o.supplierId)).filter(Boolean));
}

function groupedSupplierSelectOptions(suppliers, categories, preferredCategoryId) {
  const byCat = new Map();
  for (const s of suppliers || []) {
    const cid = idKey(s.categoryId) || '0';
    if (!byCat.has(cid)) byCat.set(cid, []);
    byCat.get(cid).push(s);
  }
  const preferredId = idKey(preferredCategoryId) || '0';
  const catLabel = (cid) => findById(categories, cid)?.name || 'ללא קטגוריה';
  const renderGroup = (cid, list) => {
    if (!list?.length) return '';
    return `<optgroup label="${escapeHtml(catLabel(cid))}">
      ${list.map((s) => `<option value="${s.id}">${escapeHtml(s.name)}</option>`).join('')}
    </optgroup>`;
  };
  const preferred = byCat.get(preferredId) || [];
  const rest = [...byCat.entries()].filter(([cid]) => cid !== preferredId);
  return `${renderGroup(preferredId, preferred)}${rest.map(([cid, list]) => renderGroup(cid, list)).join('')}`;
}

function renderAddSupplierOfferHTML(suppliers, categories, {
  preferredCategoryId, offers, simplePrice = false, packageWeightKg = '',
} = {}) {
  const used = usedSupplierIdsFromOffers(offers);
  const available = (suppliers || []).filter((s) => !used.has(idKey(s.id)));
  if (!available.length) {
    return `
      <div class="material-offer-add-card is-empty">
        <p class="form-hint" style="margin:0">כל הספקים כבר משויכים — הוסף ספק חדש בלשונית עריכה</p>
      </div>`;
  }
  const priceLabel = simplePrice ? 'מחיר (₪)' : 'מחיר לקילו (₪)';
  const pkgBlock = simplePrice ? '' : `
    <div class="form-group" style="margin:8px 0 0">
      <label for="mat-add-offer-pkg">כמות באריזה (ק״ג)</label>
      <input type="number" id="mat-add-offer-pkg" min="0" step="0.001"
        value="${packageWeightKg !== '' && packageWeightKg != null ? packageWeightKg : ''}"
        placeholder="למשל 1">
    </div>
    <p class="form-hint" id="mat-add-offer-preview"></p>`;
  return `
    <div class="material-offer-add-card">
      <button type="button" class="btn btn-secondary material-offer-add-toggle" id="mat-detail-add-supplier-toggle">
        + הוסף ספק עם מחיר
      </button>
      <div id="mat-detail-add-supplier-form" hidden>
        <div class="form-group" style="margin:10px 0 0">
          <label for="mat-add-offer-supplier">ספק</label>
          <select id="mat-add-offer-supplier">
            <option value="">— בחר ספק —</option>
            ${groupedSupplierSelectOptions(available, categories, preferredCategoryId)}
          </select>
        </div>
        <div class="form-group" style="margin:8px 0 0">
          <label for="mat-add-offer-price">${priceLabel}</label>
          <input type="number" id="mat-add-offer-price" min="0" step="0.01"
            placeholder="${simplePrice ? 'למשל 12' : 'למשל 4.5'}">
        </div>
        ${pkgBlock}
        <button type="button" class="btn btn-primary" id="mat-detail-add-supplier-save" style="width:100%;margin-top:10px">
          שמור ספק
        </button>
      </div>
    </div>`;
}

async function saveNewSupplierOfferFromDetail(mat, { simplePrice = false } = {}) {
  const supplierId = readId(document.getElementById('mat-add-offer-supplier')?.value);
  if (!supplierId) throw new Error('בחר ספק');
  const priceRaw = document.getElementById('mat-add-offer-price')?.value;
  if (priceRaw === '' || priceRaw == null) throw new Error('הזן מחיר');

  let unitPrice;
  let packageWeightGrams = simplePrice ? null : mat.packageWeightGrams;
  if (simplePrice) {
    unitPrice = Number(priceRaw);
  } else {
    const pkgKg = document.getElementById('mat-add-offer-pkg')?.value
      || packageWeightKgFromGrams(mat.packageWeightGrams);
    const pricing = rawMaterialPricingFromPerKg({
      pricePerKg: priceRaw,
      packageWeightKg: pkgKg,
    });
    unitPrice = pricing.unitPrice;
    packageWeightGrams = pricing.packageWeightGrams;
  }
  if (!(Number(unitPrice) >= 0) || Number.isNaN(Number(unitPrice))) {
    throw new Error('מחיר לא תקין');
  }

  const existing = await findRawMaterialBySupplierAndName(supplierId, mat.name);
  if (existing) {
    const patch = {};
    if (!simplePrice && packageWeightGrams != null) patch.packageWeightGrams = packageWeightGrams;
    if (Object.keys(patch).length) await updateRawMaterial(existing.id, patch);
    await setRawMaterialPrice(existing.id, unitPrice, todayISO());
    return existing.id;
  }

  const id = await addRawMaterial({
    supplierCategoryId: mat.supplierCategoryId,
    name: mat.name,
    unit: mat.unit,
    unitPrice: 0,
    supplierId,
    packageWeightGrams,
    processedPricePerKg: simplePrice ? null : mat.processedPricePerKg,
    packagingKind: mat.packagingKind,
    packUnitsCount: mat.packUnitsCount,
    packProductsPerUnit: mat.packProductsPerUnit,
    packLinkedProductId: mat.packLinkedProductId,
    packLinkedCategoryId: mat.packLinkedCategoryId,
    synonyms: getMaterialSynonyms(mat),
  });
  await setRawMaterialPrice(id, unitPrice, todayISO());
  return id;
}

function bindAddSupplierOfferForm(container, mat, { simplePrice = false, currentId } = {}) {
  document.getElementById('mat-detail-add-supplier-toggle')?.addEventListener('click', () => {
    const form = document.getElementById('mat-detail-add-supplier-form');
    if (!form) return;
    form.hidden = !form.hidden;
    if (!form.hidden) document.getElementById('mat-add-offer-supplier')?.focus();
  });

  const updatePreview = () => {
    const preview = document.getElementById('mat-add-offer-preview');
    if (!preview) return;
    const { unitPrice, packageWeightGrams } = rawMaterialPricingFromPerKg({
      pricePerKg: document.getElementById('mat-add-offer-price')?.value,
      packageWeightKg: document.getElementById('mat-add-offer-pkg')?.value,
    });
    preview.textContent = unitPrice > 0 && packageWeightGrams
      ? `מחיר לאריזה: ${formatMoney(unitPrice)}`
      : '';
  };
  ['mat-add-offer-price', 'mat-add-offer-pkg'].forEach((id) => {
    document.getElementById(id)?.addEventListener('input', updatePreview);
  });
  updatePreview();

  document.getElementById('mat-detail-add-supplier-save')?.addEventListener('click', async () => {
    try {
      await saveNewSupplierOfferFromDetail(mat, { simplePrice });
      showToast('ספק נוסף עם מחיר ✓');
      requestAutoBackupNow().catch(() => {});
      await reopenMaterialDetailAfterChange(container, currentId || mat.id);
    } catch (e) {
      showToast(e.message || 'שגיאה');
    }
  });
}

function renderCombinedPriceHistoryHTML(history, emptyText = 'אין היסטוריה — עדכן מחיר בטבלת הספקים') {
  if (!history.length) {
    return `<p class="form-hint">${emptyText}</p>`;
  }
  // המחיר האחרון של כל חומר הוא המחיר הנוכחי שלו — בלי כפתור מחיקה
  const currentIds = new Set();
  const seen = new Set();
  for (const h of history) {
    const key = String(h.rawMaterialId);
    if (seen.has(key)) continue;
    seen.add(key);
    currentIds.add(String(h.id));
  }
  return `<table class="price-history-table combined-history-table">
    <thead><tr><th>תאריך</th><th>ספק</th><th>מחיר</th><th>מחיר/ק״ג</th><th></th></tr></thead>
    <tbody>
      ${history.map((h, i) => `
      <tr class="${i === 0 ? 'is-current' : ''}" data-hist-row="${h.id}">
        <td>${formatDate(h.effectiveDate)}</td>
        <td>${escapeHtml(h.supplierName || '—')}</td>
        <td><strong>${formatMoney(h.price)}</strong></td>
        <td>${h.pricePerKg != null ? formatMoney(h.pricePerKg) : '—'}</td>
        <td>${currentIds.has(String(h.id))
    ? '<span class="form-hint" title="המחיר הנוכחי — משנים ב«עריכה»">נוכחי</span>'
    : `<button type="button" class="btn btn-secondary btn-sm price-hist-delete" data-hist-id="${h.id}" data-hist-label="${escapeHtml(`${formatMoney(h.price)} מ־${formatDate(h.effectiveDate)}`)}" title="מחק מחיר שגוי">🗑</button>`}</td>
      </tr>`).join('')}
    </tbody>
  </table>
  <p class="form-hint">🗑 מוחק מחיר שגוי מההיסטוריה בלבד — מחיר החומר ועלות המתכונים לא משתנים.</p>`;
}

/** כפתורי 🗑 בהיסטוריית המחירים. מחיר החומר ועלות המתכונים לא משתנים */
function bindPriceHistoryDelete() {
  document.querySelectorAll('.price-hist-delete').forEach((btn) => {
    btn.addEventListener('click', () => {
      const row = `tr:has(.price-hist-delete[data-hist-id="${btn.dataset.histId}"])`;
      deleteWithUndo({
        text: btn.dataset.histLabel,
        row,
        commit: async () => {
          await deletePriceHistoryEntry(btn.dataset.histId);
          requestAutoBackupNow().catch(() => {});
        },
        refresh: () => document.querySelectorAll(row).forEach((tr) => tr.remove()),
      });
    });
  });
}

async function reopenMaterialDetailAfterChange(container, materialId) {
  closeModal();
  await renderSuppliers(container);
  openMaterialDetailModal(container, materialId);
}

function bindMaterialSupplierOffersTable(container, offers, {
  currentId, simplePrice = false,
} = {}) {
  document.querySelectorAll('.set-offer-default').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        const id = readId(btn.dataset.id);
        const currentlyOn = btn.dataset.on === '1';
        await setRawMaterialRecipeDefault(id, !currentlyOn);
        showToast(currentlyOn ? 'בוטלה ברירת המחדל' : 'סומן כברירת מחדל למתכונים ✓');
        requestAutoBackupNow().catch(() => {});
        await reopenMaterialDetailAfterChange(container, currentId || id);
      } catch (e) {
        showToast(e.message || 'שגיאה');
      }
    });
  });
  document.querySelectorAll('.update-offer-price').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = readId(btn.dataset.id);
      const offer = findById(offers, id);
      const input = document.querySelector(`.offer-price-input[data-id="${CSS.escape(String(id))}"]`);
      const raw = input?.value;
      if (!offer) return;
      if (raw === '' || raw == null) {
        showToast('הזן מחיר לעדכון');
        return;
      }
      try {
        const unitPrice = offerUnitPriceFromInput(offer, raw, { simplePrice });
        if (!(Number(unitPrice) >= 0)) throw new Error('מחיר לא תקין');
        await setRawMaterialPrice(id, unitPrice, todayISO());
        showToast('המחיר עודכן ונשמר בהיסטוריה ✓');
        requestAutoBackupNow().catch(() => {});
        await reopenMaterialDetailAfterChange(container, currentId || id);
      } catch (e) {
        showToast(e.message || 'שגיאה');
      }
    });
  });
}

async function openMaterialDetailModal(container, materialId) {
  const mat = findById(await getRawMaterials(), materialId);
  if (!mat) return showToast('חומר לא נמצא');

  const [history, sameName, suppliers, supplierCategories] = await Promise.all([
    getCombinedPriceHistory(materialId),
    getMaterialsWithSameName(materialId),
    getSuppliers(),
    getSupplierCategories(),
  ]);
  const supMap = indexById(suppliers);
  const matCategory = findById(supplierCategories, mat.supplierCategoryId);
  const isCleaningMat = isCleaningSupplierCategory(matCategory);
  const isPackagingMat = isPackagingSupplierCategory(matCategory);
  const simplePrice = isCleaningMat || isPackagingMat;
  const itemLabel = materialItemSingularLabel(matCategory);
  const offers = sortMaterialOffersForTable(sameName.length ? sameName : [mat], mat.id, supMap);

  const ownHistory = history.filter((h) => idsEqual(h.rawMaterialId, mat.id));
  const prevHistPrice = ownHistory.length > 1 ? ownHistory[1].price : null;
  const latestHistDate = ownHistory[0]?.effectiveDate || history[0]?.effectiveDate || null;
  const priceBadges = materialPriceHintBadgesHTML(mat, {
    latestHistoryDate: latestHistDate,
    prevPrice: prevHistPrice,
  });

  openModal({
    title: escapeHtml(mat.name),
    modalClass: 'modal-material-detail',
    bodyHTML: `
      ${renderMaterialPricingDetailsHTML(mat, { simple: simplePrice })}
      ${priceBadges ? `<div class="material-detail-badges" style="margin:8px 0">${priceBadges}</div>` : ''}
      <div class="material-detail-meta">
        ${mat.supplierId ? `<span class="form-hint">ספק: ${escapeHtml(mapGetById(supMap, mat.supplierId) || '')}</span>` : ''}
        ${sanitizeSku(mat.sku) ? `<span class="form-hint">מק״ט: <strong>${escapeHtml(sanitizeSku(mat.sku))}</strong></span>` : ''}
        ${mat.unit ? `<span class="form-hint">יחידת רכישה: ${escapeHtml(mat.unit)}</span>` : ''}
        ${sanitizeMinOrderQty(mat.minOrderQty) != null ? `<span class="form-hint">הזמנה מינימלית: ${sanitizeMinOrderQty(mat.minOrderQty)} ${escapeHtml(mat.unit || '')}</span>` : ''}
        ${mat.isRecipeDefault ? '<span class="recipe-default-badge">★ ברירת מחדל למתכונים</span>' : ''}
        ${mat.isPortion ? `<span class="recipe-default-badge">מנה · ${mat.portionWeightKg != null ? `${mat.portionWeightKg} ק"ג` : ''}</span>` : ''}
        ${mat.packagingKind ? `<span class="form-hint">${escapeHtml(getPackagingKindLabel(mat.packagingKind))}${mat.packUnitsCount > 1 ? ` · ${mat.packUnitsCount} בחבילה` : ''}${mat.packagingKind === PACKAGING_KIND_CARTON && mat.packProductsPerUnit ? ` · ${mat.packProductsPerUnit} מוצרים/קרטון` : ''}</span>` : ''}
        ${mat.packLinkedProductId || mat.packLinkedCategoryId ? `<span class="form-hint" id="mat-pack-link-label">טוען שיוך...</span>` : ''}
        ${computePackagingCostPerProduct(mat) != null ? `<span class="form-hint packaging-cost-hint">עלות אריזה למוצר: <strong>${formatMoney(computePackagingCostPerProduct(mat))}</strong></span>` : ''}
      </div>
      ${sanitizeMaterialNotes(mat.notes) ? `
      <div class="form-group" style="margin-top:10px">
        <label>הערות</label>
        <p class="material-detail-notes">${escapeHtml(sanitizeMaterialNotes(mat.notes))}</p>
      </div>` : ''}
      <div class="form-group material-detail-barcode" style="margin-top:12px">
        <label>ברקוד</label>
        <div class="mat-barcode-row">
          <input type="text" id="mat-detail-barcode" readonly
            value="${escapeHtml(sanitizeBarcode(mat.barcode) || '')}"
            placeholder="לא משויך עדיין — לחץ 📷 לסריקה">
          ${renderBarcodeAssignButton(mat.id, { hasBarcode: !!sanitizeBarcode(mat.barcode) })}
          ${sanitizeBarcode(mat.barcode) ? '<button type="button" class="btn btn-secondary btn-sm" id="mat-detail-barcode-clear" title="הסר שיוך">✕</button>' : ''}
        </div>
        <p class="form-hint">צלם/סרוק את הברקוד על האריזה כדי לשייך אותו לחומר</p>
      </div>
      ${mat.isPortion ? `
      <div class="form-group" style="margin-top:8px">
        <p class="form-hint" style="margin:0">מסומן כמנה — ערוך שיוך למוצר ומשקל בטופס העריכה</p>
      </div>` : ''}
      ${renderMaterialSkuTablesHTML(offers, supMap, { simplePrice, isPackaging: isPackagingMat, showDefault: !isCleaningMat })}
      <div class="catalog-offers-section material-detail-offers">
        ${renderAddSupplierOfferHTML(suppliers, supplierCategories, {
    preferredCategoryId: mat.supplierCategoryId,
    offers,
    simplePrice,
    packageWeightKg: packageWeightKgFromGrams(mat.packageWeightGrams),
  })}
      </div>
      <div class="material-detail-history">
        <h4 class="material-detail-subtitle">היסטוריית מחירים</h4>
        ${renderCombinedPriceHistoryHTML(history)}
      </div>
      <div class="material-detail-delete-section">
        <button type="button" class="btn material-detail-delete-btn" id="mat-detail-delete">
          🗑 מחק ${itemLabel}
        </button>
      </div>`,
    footerHTML: `
      <button type="button" class="btn btn-secondary modal-cancel">סגור</button>
      <button type="button" class="btn btn-primary" id="mat-detail-edit">✏️ עריכה</button>`,
  });

  document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);
  bindPriceHistoryDelete();
  bindMaterialBarcodeScanButtons(document.querySelector('.modal-material-detail') || document, {
    onAssigned: async () => {
      await reopenMaterialDetailAfterChange(container, mat.id);
    },
  });
  document.getElementById('mat-detail-barcode-clear')?.addEventListener('click', async () => {
    try {
      await updateRawMaterial(mat.id, { barcode: null });
      showToast('שיוך הברקוד הוסר');
      requestAutoBackupNow().catch(() => {});
      await reopenMaterialDetailAfterChange(container, mat.id);
    } catch (e) {
      showToast(e.message || 'שגיאה');
    }
  });
  bindMaterialSupplierOffersTable(container, offers, { currentId: mat.id, simplePrice });
  bindMaterialSkuTables(container, mat.id, { simplePrice, isPackaging: isPackagingMat });
  bindAddSupplierOfferForm(container, mat, { simplePrice, currentId: mat.id });
  document.getElementById('mat-detail-edit')?.addEventListener('click', () => {
    closeModal();
    const stayOnOrder = getSupplierTab(container) === 'order';
    if (!stayOnOrder) switchSupplierTab('edit');
    setTimeout(() => openEditMaterialModal(container, mat), stayOnOrder ? 50 : 300);
  });
  document.getElementById('mat-detail-delete')?.addEventListener('click', async () => {
    const allowed = await guardDeleteMaterial(mat.id, { itemLabel, name: mat.name });
    if (!allowed) return;
    try {
      await deleteRawMaterial(mat.id);
      closeModal();
      showToast('נמחק');
      requestAutoBackupNow().catch(() => {});
      await renderSuppliers(container);
    } catch (e) {
      showToast(e.message || 'שגיאה');
    }
  });

  const linkLabel = document.getElementById('mat-pack-link-label');
  if (linkLabel) {
    (async () => {
      try {
        if (mat.packLinkedProductId) {
          const products = await getProducts(true);
          const p = findById(products, mat.packLinkedProductId);
          linkLabel.textContent = p ? `משויך למוצר: ${p.name}` : 'משויך למוצר';
        } else if (mat.packLinkedCategoryId) {
          const cats = await getCategories();
          const c = findById(cats, mat.packLinkedCategoryId);
          linkLabel.textContent = c ? `משויך לקטגוריה: ${c.name}` : 'משויך לקטגוריה';
        }
      } catch {
        linkLabel.textContent = '';
      }
    })();
  }
}

/* ── עריכה ── */

async function renderEditTab(body, container, categories, selectedMatCat) {
  const importUndo = await getSupplierImportUndo();
  body.innerHTML = `
    ${importUndo ? renderImportUndoBanner(importUndo) : ''}
    <div id="supplier-edit-sections">טוען...</div>
    <input type="file" id="supplier-excel-file" accept=".xlsx,.xls,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv" hidden>`;

  bindImportUndoButton(body, container);

  document.getElementById('supplier-excel-file')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const parsed = await parseSupplierFile(file);
      openImportPreview(container, parsed, categories, container.dataset.matCat || selectedMatCat, file.name);
    } catch (err) {
      showToast(err.message || 'שגיאה');
    }
  });

  await renderEditSections(document.getElementById('supplier-edit-sections'), container, categories, selectedMatCat);
  // אחרי שמירה חוזרים לאותו מקום ברשימה ולא לראש המסך
  const y = Number(container.dataset.editScroll) || 0;
  delete container.dataset.editScroll;
  if (y) container.scrollTop = y;
}

/** מחיר קצר לטבלה: לק״ג, ובאריזות וניקיון — ליחידה. */
export function editMaterialPriceLabel(m, { perUnit = false } = {}) {
  if (m?.isFree) return 'חינם';
  const unit = Number(m?.unitPrice) || 0;
  if (perUnit || m?.packagingKind) return unit > 0 ? formatMoney(unit) : '';
  const ppk = getMaterialPurchasePricePerKg(m);
  if (ppk == null) return unit > 0 ? formatMoney(unit) : '';
  const literKg = sanitizeKgPerLiter(m?.kgPerLiter);
  const perKg = literKg != null ? pricePerKgFromPerLiter(ppk, literKg) : null;
  return formatMoney(perKg ?? ppk);
}

/** חיפוש עובר על כל הקטגוריות; בלי חיפוש — רק הקטגוריה שנבחרה. */
export function filterEditMaterials(materials, { search = '', categoryId = '', supplierName = () => '' } = {}) {
  const q = String(search || '').trim();
  if (q) return materials.filter((m) => materialMatchesSearch(m, q, { supplierName: supplierName(m) }));
  return materials.filter((m) => String(m.supplierCategoryId ?? '') === String(categoryId ?? ''));
}

async function renderEditSections(host, container, allCategories, selectedMatCat) {
  if (!host) return;
  const [materials, suppliers] = await Promise.all([getRawMaterials(), getSuppliers()]);
  const matCount = new Map();
  const supMatCount = new Map();
  for (const m of materials) {
    const c = idKey(m.supplierCategoryId);
    const s = idKey(m.supplierId);
    if (c) matCount.set(c, (matCount.get(c) || 0) + 1);
    if (s) supMatCount.set(s, (supMatCount.get(s) || 0) + 1);
  }
  // «ייבוא ממתכונים» הוא מקום זמני: מציגים אותו רק כשיש בו משהו
  const supplierCats = new Set(suppliers.map((s) => idKey(s.categoryId)));
  const categories = allCategories.filter((c) => !isImportCategory(c) || matCount.get(idKey(c.id)) || supplierCats.has(idKey(c.id)));
  const importCount = categories.filter(isImportCategory).reduce((n, c) => n + (matCount.get(idKey(c.id)) || 0), 0);
  if (selectedMatCat && !categories.some((c) => String(c.id) === String(selectedMatCat))) {
    selectedMatCat = categories[0]?.id;
    container.dataset.matCat = selectedMatCat ?? '';
  }
  const ctx = {
    host,
    container,
    allCategories,
    categories,
    materials,
    suppliers,
    matCount,
    supMatCount,
    categoryId: selectedMatCat,
    catMap: indexById(allCategories),
    supMap: indexById(suppliers),
    refresh: () => renderEditSections(host, container, allCategories, container.dataset.matCat),
  };
  const view = container.dataset.editView === 'suppliers' ? 'suppliers' : 'materials';
  const tab = (id, label, n) => `<button type="button" class="stock-tab${view === id ? ' active' : ''}" data-edit-view="${id}" aria-pressed="${view === id}">${label} ${n}</button>`;

  host.innerHTML = `
    ${importCount ? `
    <div class="card import-move-card">
      <span>📥 <strong>${importCount}</strong> חומרים מחכים ב«ייבוא ממתכונים»</span>
      <button type="button" class="btn btn-primary btn-sm" id="move-imported">העבר לחומרי גלם</button>
    </div>` : ''}
    <div class="stock-tabs edit-tabs">
      ${tab('materials', 'חומרים', materials.length)}${tab('suppliers', 'ספקים', suppliers.length)}
      <button type="button" class="stock-tab" id="edit-tools" aria-expanded="false">כלים ▾</button>
    </div>
    <div class="stock-menu edit-tools-menu" id="edit-tools-menu" hidden>
      <button type="button" data-edit-tool="excel">📊 ייבוא מ-Excel</button>
      <button type="button" data-edit-tool="allergens">⚠️ אלרגנים</button>
      <button type="button" data-edit-tool="categories">🗂 קטגוריות</button>
      <button type="button" data-edit-tool="order">↕️ שינוי סדר הרשימה</button>
    </div>
    <div class="card stock-card" id="edit-view"></div>`;

  host.querySelector('#move-imported')?.addEventListener('click', async (e) => {
    e.currentTarget.disabled = true;
    try {
      const n = await moveImportedMaterials();
      requestAutoBackupNow().catch(() => {});
      showToast(`${n} חומרים עברו ✓`);
    } catch (err) {
      showToast(err.message || 'ההעברה נכשלה');
    }
    renderSuppliers(container);
  });
  host.querySelectorAll('[data-edit-view]').forEach((btn) => btn.addEventListener('click', () => {
    if (btn.dataset.editView !== view) {
      container.dataset.editView = btn.dataset.editView;
      container.dataset.editMatSearch = '';
      stopEditModes(container);
    }
    ctx.refresh();
  }));
  const menu = host.querySelector('#edit-tools-menu');
  host.querySelector('#edit-tools').addEventListener('click', (e) => {
    menu.hidden = !menu.hidden;
    e.currentTarget.setAttribute('aria-expanded', String(!menu.hidden));
  });
  menu.addEventListener('click', async (e) => {
    const tool = e.target.closest('[data-edit-tool]')?.dataset.editTool;
    if (!tool) return;
    menu.hidden = true;
    if (tool === 'excel') document.getElementById('supplier-excel-file')?.click();
    if (tool === 'categories') openCategoriesModal(ctx);
    if (tool === 'order') {
      stopEditModes(container);
      container.dataset.editOrder = '1';
      container.dataset.editMatSearch = '';
      ctx.refresh();
    }
    if (tool === 'allergens') {
      try {
        (await import('./material-allergens-ui.js?v=737')).openMaterialAllergenReview();
      } catch (err) {
        showToast(err.message || 'שגיאה');
      }
    }
  });

  const viewEl = host.querySelector('#edit-view');
  if (view === 'suppliers') renderEditSuppliersView(viewEl, ctx);
  else renderEditMaterialsView(viewEl, ctx);
}

function stopEditModes(container) {
  delete container.dataset.editOrder;
  delete container.dataset.editSelect;
  container._editSelected = new Set();
}

function editSearchBarHTML(container, placeholder, addId, addLabel) {
  return `
    <div class="stock-bar">
      <input type="search" id="edit-mat-search" placeholder="${placeholder}" aria-label="${placeholder}"
        value="${escapeHtml(container.dataset.editMatSearch || '')}" autocomplete="off">
      <button type="button" class="btn btn-primary" id="${addId}">＋ ${addLabel}</button>
    </div>`;
}

function editOrderListHTML(rows, kind) {
  return `
    <div class="stock-bar edit-order-bar">
      <span class="stock-sub">גוררים את ☰ למקום הרצוי. נשמר מיד.</span>
      <button type="button" class="btn btn-primary" id="edit-order-done">סיום</button>
    </div>
    <div class="${kind}-list">
      ${rows.map((r, i) => `
      <div class="list-item ${kind}-list-item" data-${kind}-id="${r.id}">
        <button type="button" class="${kind}-drag-handle" aria-label="גרור את ${escapeHtml(r.name)}">☰</button>
        <span class="${kind}-order-num">${i + 1}</span>
        <span class="list-item-name">${escapeHtml(r.name)}</span>
      </div>`).join('')}
    </div>`;
}

function editCategoryChipsHTML(ctx, counts) {
  return ctx.categories.map((c) => `
    <button type="button" class="stock-chip${String(c.id) === String(ctx.categoryId) ? ' active' : ''}"
      data-mat-cat="${c.id}">${escapeHtml(c.name)} <b>${counts.get(idKey(c.id)) || 0}</b></button>`).join('');
}

function bindEditCategoryChips(el, ctx) {
  el.querySelectorAll('[data-mat-cat]').forEach((btn) => btn.addEventListener('click', () => {
    ctx.container.dataset.matCat = btn.dataset.matCat;
    ctx.container.dataset.editMatSearch = '';
    ctx.refresh();
  }));
  el.querySelector('#edit-order-done')?.addEventListener('click', () => {
    stopEditModes(ctx.container);
    ctx.refresh();
  });
}

/* ── עריכה: טבלת חומרים ── */

function renderEditMaterialsView(el, ctx) {
  const { container, materials, categories, categoryId, supMap } = ctx;
  const category = categories.find((c) => String(c.id) === String(categoryId));
  if (container.dataset.editOrder) {
    const rows = filterEditMaterials(materials, { categoryId });
    el.innerHTML = `<div class="stock-chips">${editCategoryChipsHTML(ctx, ctx.matCount)}</div>${editOrderListHTML(rows, 'material')}`;
    bindEditCategoryChips(el, ctx);
    if (rows.length) bindMaterialDragList(el, categoryId, (ids) => setRawMaterialOrder(categoryId, ids));
    return;
  }
  const selecting = !!container.dataset.editSelect;
  const selected = container._editSelected || (container._editSelected = new Set());
  const addLabel = isCleaningSupplierCategory(category) ? 'חומר ניקיון' : (isPackagingSupplierCategory(category) ? 'אריזה' : 'חומר');
  el.innerHTML = `
    ${editSearchBarHTML(container, 'שם, מק״ט, ברקוד או ספק', 'add-material', addLabel)}
    <div class="stock-chips">
      ${editCategoryChipsHTML(ctx, ctx.matCount)}
      <button type="button" class="stock-chip${selecting ? ' active' : ''}" id="edit-select" aria-pressed="${selecting}">☑ בחירה</button>
    </div>
    <div id="edit-mat-results"></div>
    ${selecting ? `
    <div class="edit-move-bar">
      <button type="button" class="btn btn-primary" id="edit-move"></button>
      <button type="button" class="btn btn-secondary" id="edit-select-cancel">ביטול</button>
    </div>` : ''}`;

  const results = el.querySelector('#edit-mat-results');
  const supplierName = (m) => (m.supplierId ? (mapGetById(supMap, m.supplierId) || '') : '');
  const syncMoveBar = () => {
    const btn = el.querySelector('#edit-move');
    if (!btn) return;
    btn.disabled = !selected.size;
    btn.textContent = !selected.size ? 'סמן חומרים להעברה' : (selected.size === 1 ? 'העבר חומר אחד' : `העבר ${selected.size} חומרים`);
  };
  const draw = () => {
    const search = (container.dataset.editMatSearch || '').trim();
    const rows = filterEditMaterials(materials, { search, categoryId, supplierName });
    const perUnitCat = (m) => {
      const c = findById(categories, m.supplierCategoryId);
      return isCleaningSupplierCategory(c) || isPackagingSupplierCategory(c);
    };
    const head = !search && (isCleaningSupplierCategory(category) || isPackagingSupplierCategory(category)) ? 'מחיר' : 'לק״ג';
    if (!rows.length) {
      results.innerHTML = `<p class="stock-sub stock-empty">${search ? 'לא נמצא חומר בחיפוש' : 'אין חומרים בקטגוריה הזאת'}</p>`;
      return;
    }
    results.innerHTML = `
      ${search ? `<p class="stock-sub">${rows.length} תוצאות מכל הקטגוריות</p>` : ''}
      <table class="stock-table edit-table">
        <thead><tr>${selecting ? '<th class="edit-col-check"></th>' : ''}<th>חומר</th><th class="edit-col-price">${head}</th>${selecting ? '' : '<th class="edit-col-more"></th>'}</tr></thead>
        <tbody>${rows.map((m) => {
    const price = editMaterialPriceLabel(m, { perUnit: perUnitCat(m) });
    const sku = sanitizeSku(m.sku);
    const sub = [
      sku ? `מק״ט <bdi>${escapeHtml(sku)}</bdi>` : '',
      escapeHtml(supplierName(m) || 'ללא ספק'),
      search ? escapeHtml(findById(categories, m.supplierCategoryId)?.name || '') : '',
      m.active === false ? 'לא פעיל' : '',
    ].filter(Boolean).join(' · ');
    const on = selected.has(String(m.id));
    return `
          <tr class="edit-row${selecting && on ? ' is-open' : ''}" data-id="${m.id}">
            ${selecting ? `<td><input type="checkbox" class="edit-check" aria-label="בחר ${escapeHtml(m.name)}"${on ? ' checked' : ''}></td>` : ''}
            <td><button type="button" class="edit-open" ${selecting ? 'tabindex="-1"' : ''}><span class="stock-name">${escapeHtml(m.name)}${m.isRecipeDefault ? ' <span title="ברירת מחדל למתכונים">★</span>' : ''}</span><span class="stock-sub">${sub}</span></button></td>
            <td class="stock-num">${price || '<span class="stock-lowtag">אין מחיר</span>'}</td>
            ${selecting ? '' : `<td><button type="button" class="edit-more" aria-label="עוד פעולות: ${escapeHtml(m.name)}">⋯</button></td>`}
          </tr>`;
  }).join('')}</tbody>
      </table>`;
  };
  draw();
  syncMoveBar();
  bindEditCategoryChips(el, ctx);

  results.addEventListener('click', (e) => {
    const row = e.target.closest('.edit-row');
    const mat = row && findById(materials, row.dataset.id);
    if (!mat) return;
    if (selecting) {
      const key = String(mat.id);
      if (selected.has(key)) selected.delete(key); else selected.add(key);
      row.classList.toggle('is-open', selected.has(key));
      row.querySelector('.edit-check').checked = selected.has(key);
      syncMoveBar();
      return;
    }
    container.dataset.editScroll = String(container.scrollTop);
    if (e.target.closest('.edit-more')) openMaterialActionsModal(ctx, mat);
    else openEditMaterialModal(container, mat);
  });
  el.querySelector('#edit-mat-search').addEventListener('input', (e) => {
    container.dataset.editMatSearch = e.target.value;
    draw();
  });
  el.querySelector('#add-material').addEventListener('click', () => openAddMaterialModal(container, categoryId, ctx.suppliers, category));
  el.querySelector('#edit-select').addEventListener('click', () => {
    const on = !selecting;
    stopEditModes(container);
    if (on) container.dataset.editSelect = '1';
    ctx.refresh();
  });
  el.querySelector('#edit-select-cancel')?.addEventListener('click', () => {
    stopEditModes(container);
    ctx.refresh();
  });
  el.querySelector('#edit-move')?.addEventListener('click', () => {
    openMoveMaterialsModal(ctx, materials.filter((m) => selected.has(String(m.id))));
  });
}

function editActionsHTML(actions) {
  return `<div class="stock-menu edit-actions">${actions.map(([id, label, danger]) => `<button type="button" data-do="${id}"${danger ? ' class="stock-out"' : ''}>${label}</button>`).join('')}</div>`;
}

function openMaterialActionsModal(ctx, mat) {
  const { container } = ctx;
  openModal({
    title: mat.name,
    bodyHTML: editActionsHTML([
      ['move', '⇄ העבר לקטגוריה או לקבוצה'],
      ['barcode', sanitizeBarcode(mat.barcode) ? '📷 החלף ברקוד' : '📷 סרוק ברקוד'],
      ['supplier', '🚚 הוסף אצל ספק נוסף'],
      ['delete', '🗑 מחיקה', true],
    ]),
    footerHTML: '<button class="btn btn-secondary modal-cancel">סגור</button>',
  });
  document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);
  document.querySelector('.edit-actions')?.addEventListener('click', async (e) => {
    const act = e.target.closest('[data-do]')?.dataset.do;
    if (!act) return;
    if (act === 'move') { openMoveMaterialsModal(ctx, [mat]); return; }
    if (act === 'supplier') { openDuplicateMaterialModal(container, mat, mat.supplierCategoryId); return; }
    closeModal();
    if (act === 'barcode') scanAndAssignMaterialBarcode(mat.id, { onDone: () => renderSuppliers(container) });
    if (act === 'delete') {
      const allowed = await guardDeleteMaterial(mat.id, { name: mat.name || '' });
      if (!allowed) return;
      await deleteRawMaterial(mat.id);
      showToast('נמחק');
      renderSuppliers(container);
    }
  });
}

/** העברה של חומר אחד או כמה: קטגוריה (תפקיד) או קבוצה. קבוצה של אריזות מעבירה גם לאריזות. */
async function openMoveMaterialsModal(ctx, mats) {
  if (!mats.length) return;
  const groups = orderMaterialGroups(await ensureMaterialGroups());
  openModal({
    title: mats.length === 1 ? `העברה · ${mats[0].name}` : `העברת ${mats.length} חומרים`,
    bodyHTML: `
      <div class="edit-move-title">לקטגוריה</div>
      <div class="stock-chips">${GROUP_ROLES.map((r) => `<button type="button" class="stock-chip" data-to-role="${r}">${escapeHtml(GROUP_ROLE_LABELS[r])}</button>`).join('')}</div>
      <div class="edit-move-title">או לקבוצה</div>
      ${GROUP_ROLES.map((r) => {
    const list = groups.filter((g) => g.role === r);
    return list.length ? `<span class="stock-sub">${escapeHtml(GROUP_ROLE_LABELS[r])}</span><div class="stock-chips">${list.map((g) => `<button type="button" class="stock-chip" data-to-group="${escapeHtml(g.id)}">${escapeHtml(g.name)}</button>`).join('')}</div>` : '';
  }).join('')}
      <p class="stock-sub">חומר שנקנה מכמה ספקים עובר בכולם יחד. מחירים, מלאי ומתכונים לא משתנים.</p>`,
    footerHTML: '<button class="btn btn-secondary modal-cancel">ביטול</button>',
  });
  document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);
  const body = document.getElementById('modal-body');
  const buttons = body.querySelectorAll('[data-to-role], [data-to-group]');
  buttons.forEach((btn) => btn.addEventListener('click', async () => {
    if (btn.disabled) return;
    buttons.forEach((b) => { b.disabled = true; });
    try {
      const ids = mats.map((m) => m.id);
      await moveMaterials(ids, { role: btn.dataset.toRole, groupId: btn.dataset.toGroup });
      stopEditModes(ctx.container);
      closeModal();
      showToast(`${mats.length === 1 ? `«${mats[0].name}» עבר` : `${mats.length} חומרים עברו`} ל«${btn.textContent}» ✓`);
      requestAutoBackupNow().catch(() => {});
      renderSuppliers(ctx.container);
    } catch (err) {
      showToast(err.message || 'ההעברה נכשלה');
      buttons.forEach((b) => { b.disabled = false; });
    }
  }));
}

/* ── עריכה: טבלת ספקים ── */

function renderEditSuppliersView(el, ctx) {
  const { container, suppliers, categories, categoryId, supMatCount } = ctx;
  const catOrder = new Map(categories.map((c, i) => [idKey(c.id), i]));
  const catName = (s) => findById(categories, s.categoryId)?.name || 'ללא קטגוריה';
  if (container.dataset.editOrder) {
    const counts = new Map();
    for (const s of suppliers) counts.set(idKey(s.categoryId), (counts.get(idKey(s.categoryId)) || 0) + 1);
    const rows = suppliers.filter((s) => idsEqual(s.categoryId, categoryId));
    el.innerHTML = `<div class="stock-chips">${editCategoryChipsHTML(ctx, counts)}</div>${editOrderListHTML(rows, 'supplier')}`;
    bindEditCategoryChips(el, ctx);
    if (rows.length) bindSupplierDragList(el, categoryId, (ids) => setSupplierOrder(categoryId, ids));
    return;
  }
  el.innerHTML = `${editSearchBarHTML(container, 'שם ספק, טלפון או ח.פ.', 'add-supplier', 'ספק')}<div id="edit-mat-results"></div>`;
  const results = el.querySelector('#edit-mat-results');
  const rank = (s) => catOrder.get(idKey(s.categoryId)) ?? 99;
  const ordered = suppliers.map((s, i) => [s, i]).sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1]).map(([s]) => s);
  const draw = () => {
    const q = (container.dataset.editMatSearch || '').trim().toLowerCase();
    const rows = ordered.filter((s) => !q || [s.name, s.whatsapp, s.phone, s.vatId, catName(s), ...(s.synonyms || [])]
      .some((v) => String(v || '').toLowerCase().includes(q)));
    results.innerHTML = rows.length ? `
      <table class="stock-table edit-table">
        <thead><tr><th>ספק</th><th class="edit-col-price">חומרים</th><th class="edit-col-more"></th></tr></thead>
        <tbody>${rows.map((s) => `
          <tr class="edit-row" data-id="${s.id}">
            <td><button type="button" class="edit-open"><span class="stock-name">${escapeHtml(s.name)}</span><span class="stock-sub">${escapeHtml(catName(s))}${s.whatsapp || s.phone ? ` · <bdi>${escapeHtml(s.whatsapp || s.phone)}</bdi>` : ''}</span></button></td>
            <td class="stock-num">${supMatCount.get(idKey(s.id)) || 0}</td>
            <td><button type="button" class="edit-more" aria-label="עוד פעולות: ${escapeHtml(s.name)}">⋯</button></td>
          </tr>`).join('')}</tbody>
      </table>` : '<p class="stock-sub stock-empty">לא נמצא ספק</p>';
  };
  draw();
  results.addEventListener('click', (e) => {
    const row = e.target.closest('.edit-row');
    const s = row && findById(suppliers, row.dataset.id);
    if (!s) return;
    container.dataset.editScroll = String(container.scrollTop);
    if (e.target.closest('.edit-more')) openSupplierActionsModal(ctx, s);
    else openEditSupplierModal(container, s, categories);
  });
  el.querySelector('#edit-mat-search').addEventListener('input', (e) => {
    container.dataset.editMatSearch = e.target.value;
    draw();
  });
  el.querySelector('#add-supplier').addEventListener('click', () => openAddSupplierModal(container, readId(categoryId), categories));
}

function openSupplierActionsModal(ctx, s) {
  const { container, supMatCount } = ctx;
  const n = supMatCount.get(idKey(s.id)) || 0;
  openModal({
    title: s.name,
    bodyHTML: `
      ${editActionsHTML([
    ...(n ? [['materials', `📦 הצג את ${n} החומרים שלו`]] : []),
    ['delete', '🗑 מחיקה', true],
  ])}
      <div class="edit-move-title">העבר לקטגוריה</div>
      <div class="stock-chips">${ctx.categories.filter((c) => !isImportCategory(c)).map((c) => `<button type="button" class="stock-chip${idsEqual(c.id, s.categoryId) ? ' active' : ''}" data-to-cat="${c.id}"${idsEqual(c.id, s.categoryId) ? ' disabled' : ''}>${escapeHtml(c.name)}</button>`).join('')}</div>
      ${n ? `<p class="stock-sub">כל ${n} החומרים של הספק עוברים איתו.</p>` : ''}`,
    footerHTML: '<button class="btn btn-secondary modal-cancel">סגור</button>',
  });
  document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);
  const body = document.getElementById('modal-body');
  body.querySelectorAll('[data-to-cat]').forEach((btn) => btn.addEventListener('click', async () => {
    if (btn.disabled) return;
    body.querySelectorAll('[data-to-cat]').forEach((b) => { b.disabled = true; });
    try {
      await updateSupplier(s.id, { categoryId: readId(btn.dataset.toCat) });
      closeModal();
      showToast(`«${s.name}» עבר ל«${btn.textContent}» ✓`);
      requestAutoBackupNow().catch(() => {});
    } catch (err) {
      showToast(err.message || 'ההעברה נכשלה');
    }
    renderSuppliers(container);
  }));
  body.querySelector('.edit-actions').addEventListener('click', async (e) => {
    const act = e.target.closest('[data-do]')?.dataset.do;
    if (!act) return;
    closeModal();
    if (act === 'materials') {
      delete container.dataset.editScroll;
      container.dataset.editView = 'materials';
      container.dataset.editMatSearch = s.name;
      ctx.refresh();
    }
    if (act === 'delete') {
      if (!confirm(n ? `למחוק את «${s.name}»? ${n} החומרים שלו יישארו בלי ספק.` : `למחוק את «${s.name}»?`)) return;
      await deleteSupplier(s.id);
      showToast('נמחק');
      renderSuppliers(container);
    }
  });
}

function openCategoriesModal(ctx) {
  const { container, categories, matCount } = ctx;
  openModal({
    title: 'קטגוריות',
    bodyHTML: `
      <table class="stock-table edit-table"><tbody>${categories.map((c) => `
        <tr class="edit-row" data-id="${c.id}">
          <td><button type="button" class="edit-open"><span class="stock-name">${supplierCategoryIcon(c)}${escapeHtml(c.name)}</span><span class="stock-sub">${matCount.get(idKey(c.id)) || 0} חומרים · לחיצה לעריכה</span></button></td>
          <td class="edit-col-more"><button type="button" class="edit-more" aria-label="מחק ${escapeHtml(c.name)}">🗑</button></td>
        </tr>`).join('')}</tbody></table>`,
    footerHTML: '<button class="btn btn-secondary modal-cancel">סגור</button><button class="btn btn-primary" id="add-sup-cat-edit">＋ קטגוריה</button>',
  });
  document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);
  document.getElementById('add-sup-cat-edit')?.addEventListener('click', () => openSupplierCategoryForm(container, null));
  document.querySelector('#modal-body .edit-table')?.addEventListener('click', async (e) => {
    const row = e.target.closest('.edit-row');
    const cat = row && findById(categories, row.dataset.id);
    if (!cat) return;
    if (!e.target.closest('.edit-more')) { openSupplierCategoryForm(container, cat); return; }
    if (!confirm(`למחוק קטגוריה "${cat.name}"?`)) return;
    try {
      await deleteSupplierCategory(cat.id);
      closeModal();
      showToast('נמחק');
      renderSuppliers(container);
    } catch (err) {
      showToast(err.message || 'שגיאה');
    }
  });
}

function openSupplierCategoryForm(container, category) {
  const isEdit = !!category;
  const kind = category?.isCleaning ? 'cleaning' : (category?.isPackaging ? 'packaging' : 'regular');
  openModal({
    title: isEdit ? `קטגוריה · ${escapeHtml(category.name)}` : 'קטגוריה חדשה',
    bodyHTML: `
      <div class="form-group">
        <label for="sup-cat-name">שם קטגוריה</label>
        <input type="text" id="sup-cat-name" maxlength="40" value="${category ? escapeHtml(category.name) : ''}">
      </div>
      <div class="form-group">
        <label>סוג קטגוריה</label>
        <div class="packaging-kind-row" role="radiogroup">
          <label class="packaging-kind-option"><input type="radio" name="sup-cat-kind" value="regular"${kind === 'regular' ? ' checked' : ''}> חומרי גלם</label>
          <label class="packaging-kind-option"><input type="radio" name="sup-cat-kind" value="packaging"${kind === 'packaging' ? ' checked' : ''}> 📦 אריזות</label>
          <label class="packaging-kind-option"><input type="radio" name="sup-cat-kind" value="cleaning"${kind === 'cleaning' ? ' checked' : ''}> 🧹 חומרי ניקיון</label>
        </div>
      </div>
      <p class="form-hint">אריזות: סוג (קרטון/פלסטיק), כמה בחבילה ושיוך למוצר · חומרי ניקיון: מחיר פשוט ליחידה, לא נכנסים למתכונים</p>`,
    footerHTML: `
      <button class="btn btn-secondary modal-cancel">ביטול</button>
      <button class="btn btn-primary" id="save-sup-cat">${isEdit ? 'שמור' : 'הוסף'}</button>`,
  });
  document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);
  document.getElementById('save-sup-cat')?.addEventListener('click', async () => {
    const name = document.getElementById('sup-cat-name')?.value.trim();
    const selectedKind = document.querySelector('input[name="sup-cat-kind"]:checked')?.value || 'regular';
    const isPackaging = selectedKind === 'packaging';
    const isCleaning = selectedKind === 'cleaning';
    if (!name) return showToast('הזן שם');
    try {
      if (isEdit) await updateSupplierCategory(category.id, { name, isPackaging, isCleaning });
      else await addSupplierCategory(name, { isPackaging, isCleaning });
      closeModal();
      showToast('נשמר ✓');
      renderSuppliers(container);
    } catch (e) {
      showToast(e.message || 'שגיאה');
    }
  });
}

function readPackagingFieldsFromForm() {
  const kind = document.querySelector('input[name="mat-pack-kind"]:checked')?.value || PACKAGING_KIND_CARTON;
  const linkMode = document.querySelector('input[name="mat-pack-link-mode"]:checked')?.value || 'none';
  return {
    packagingKind: kind,
    packUnitsCount: document.getElementById('mat-pack-units')?.value,
    packProductsPerUnit: kind === PACKAGING_KIND_CARTON
      ? document.getElementById('mat-pack-products')?.value
      : null,
    packLinkedProductId: linkMode === 'product'
      ? (document.getElementById('mat-pack-product')?.value || null)
      : null,
    packLinkedCategoryId: linkMode === 'category'
      ? (document.getElementById('mat-pack-category')?.value || null)
      : null,
  };
}

function updatePackagingCostPreview() {
  const preview = document.getElementById('mat-pack-cost-preview');
  if (!preview) return;
  const price = Number(document.getElementById('mat-price')?.value) || 0;
  const material = { unitPrice: price, ...readPackagingFieldsFromForm() };
  const cost = computePackagingCostPerProduct(material);
  preview.textContent = cost != null && price > 0
    ? `עלות אריזה למוצר: ${formatMoney(cost)}`
    : '';
}

function bindPackagingFormFields() {
  const productsField = document.getElementById('mat-pack-products-field');
  const productLinkField = document.getElementById('mat-pack-product-field');
  const categoryLinkField = document.getElementById('mat-pack-category-field');
  const syncProductsField = () => {
    const kind = document.querySelector('input[name="mat-pack-kind"]:checked')?.value;
    if (productsField) productsField.style.display = kind === PACKAGING_KIND_PLASTIC ? 'none' : '';
    updatePackagingCostPreview();
  };
  const syncLinkMode = () => {
    const mode = document.querySelector('input[name="mat-pack-link-mode"]:checked')?.value || 'none';
    if (productLinkField) productLinkField.style.display = mode === 'product' ? '' : 'none';
    if (categoryLinkField) categoryLinkField.style.display = mode === 'category' ? '' : 'none';
  };
  document.querySelectorAll('input[name="mat-pack-kind"]').forEach((radio) => {
    radio.addEventListener('change', syncProductsField);
  });
  document.querySelectorAll('input[name="mat-pack-link-mode"]').forEach((radio) => {
    radio.addEventListener('change', syncLinkMode);
  });
  ['mat-pack-units', 'mat-pack-products', 'mat-price'].forEach((id) => {
    document.getElementById(id)?.addEventListener('input', updatePackagingCostPreview);
  });
  syncProductsField();
  syncLinkMode();
}

async function openAddMaterialModal(container, categoryId, suppliers, category, {
  preferredSupplierId = null,
} = {}) {
  const isPackaging = isPackagingSupplierCategory(category);
  const isCleaning = isCleaningSupplierCategory(category);
  const [products, categories] = await Promise.all([getProducts(), getCategories()]);
  const seedMat = preferredSupplierId
    ? { supplierId: readId(preferredSupplierId) }
    : null;
  openModal({
    title: isCleaning ? 'חומר ניקיון חדש 🧹' : (isPackaging ? 'אריזה חדשה' : 'חומר גלם חדש'),
    bodyHTML: materialFormHTML(seedMat, suppliers, { isPackaging, isCleaning, products, categories }),
    footerHTML: `<button class="btn btn-secondary modal-cancel">ביטול</button><button class="btn btn-primary" id="save-mat">שמור</button>`,
  });
  bindMaterialForm(container, categoryId, null, { isPackaging, isCleaning });
  if (preferredSupplierId) {
    const sel = document.getElementById('mat-supplier');
    if (sel) sel.value = String(preferredSupplierId);
  }
}

function openEditMaterialModal(container, mat) {
  Promise.all([
    getSuppliers(),
    getSupplierCategories(),
    getProducts(),
    getCategories(),
    mat?.id ? getMaterialsWithSameName(mat.id) : Promise.resolve([mat]),
  ]).then(([suppliers, categories, products, productCategories, siblings]) => {
    const category = findById(categories, mat.supplierCategoryId);
    const isPackaging = isPackagingSupplierCategory(category);
    const isCleaning = isCleaningSupplierCategory(category);
    const simplePrice = isPackaging || isCleaning;
    const siblingOffers = (siblings || []).length ? siblings : [mat];
    openModal({
      title: `עריכה · ${escapeHtml(mat.name)}`,
      bodyHTML: `${materialFormHTML(mat, suppliers, {
        isPackaging,
        isCleaning,
        products,
        categories: productCategories,
        siblingOffers,
      })}
        ${simplePrice ? `
        <div class="form-group" style="margin-top:12px">
          <label>עדכון מחיר (שומר היסטוריה)</label>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <input type="number" id="mat-new-price" min="0" step="0.01" placeholder="מחיר חדש" style="flex:1">
            <input type="date" id="mat-price-date" value="${todayISO()}" style="flex:1">
          </div>
        </div>` : ''}
        <div id="mat-history-host"></div>`,
      footerHTML: `<button class="btn btn-secondary modal-cancel">ביטול</button><button class="btn btn-primary" id="save-mat">שמור</button>`,
    });
    bindMaterialForm(container, mat.supplierCategoryId, mat.id, {
      isPackaging,
      isCleaning,
      synonyms: getMaterialSynonyms(mat),
      skuVariants: sanitizeSkuVariants(mat.skuVariants),
      primarySpec: mat.spec || null,
      siblingOffers,
    });
    bindSupplierProfileTabs(container, mat, siblingOffers, suppliers);
    loadMaterialHistory(mat.id);
  });
}

async function loadMaterialHistory(materialId) {
  const host = document.getElementById('mat-history-host');
  if (!host) return;
  const history = await getPriceHistory(materialId);
  host.innerHTML = history.length
    ? `<div class="form-group"><label>היסטוריה</label>
        <ul class="price-history-mini">${history.slice(0, 8).map((h) => `
          <li>${formatDate(h.effectiveDate)} — <strong>${formatMoney(h.price)}</strong></li>`).join('')}
        </ul></div>`
    : '';
}

function renderSupplierProfileTabsHTML(mat, siblingOffers, suppliers) {
  if (!mat?.id) return '';
  const offers = (siblingOffers || []).length ? siblingOffers : [mat];
  const supMap = indexById(suppliers);
  const sorted = offers.slice().sort((a, b) => {
    const an = mapGetById(supMap, a.supplierId) || 'ללא ספק';
    const bn = mapGetById(supMap, b.supplierId) || 'ללא ספק';
    return an.localeCompare(bn, 'he') || (a.id - b.id);
  });
  return `
    <div class="mat-supplier-tabs" role="tablist" aria-label="פרופילי ספק">
      ${sorted.map((offer) => {
    const label = offer.supplierId
      ? (mapGetById(supMap, offer.supplierId) || 'ספק')
      : 'ללא ספק';
    const current = idsEqual(offer.id, mat.id);
    return `
        <button type="button" class="mat-supplier-tab${current ? ' is-active' : ''}"
          data-mat-id="${offer.id}" role="tab" aria-selected="${current}">
          ${escapeHtml(label)}
        </button>`;
  }).join('')}
      <button type="button" class="mat-supplier-tab mat-supplier-tab-add" id="mat-add-supplier-tab">+ ספק</button>
    </div>
    <p class="form-hint" style="margin:0 0 12px">כל לשונית היא פרופיל ספק — מק״ט, מחיר וכמות אריזה נפרדים</p>`;
}

function bindSupplierProfileTabs(container, mat, siblingOffers, suppliers) {
  document.querySelectorAll('.mat-supplier-tab[data-mat-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const nextId = readId(btn.dataset.matId);
      if (!nextId || idsEqual(nextId, mat.id)) return;
      const next = findById(siblingOffers, nextId);
      if (!next) return;
      closeModal();
      openEditMaterialModal(container, next);
    });
  });
  document.getElementById('mat-add-supplier-tab')?.addEventListener('click', () => {
    const categoryId = mat.supplierCategoryId;
    closeModal();
    openDuplicateMaterialModal(container, mat, categoryId);
  });
  void suppliers;
}

/** חיפוש בכל המוצרים בשיוך מנה + מונה מסומנים */
function bindPortionProductSearch() {
  const input = document.getElementById('mat-portion-search');
  const list = document.getElementById('mat-portion-products');
  if (!input || !list) return;
  const countEl = document.getElementById('mat-portion-count');
  const emptyEl = document.getElementById('mat-portion-no-results');
  const items = [...list.querySelectorAll('.mat-portion-product-item')];
  const updateCount = () => {
    const n = list.querySelectorAll('.mat-portion-product-cb:checked').length;
    if (countEl) countEl.textContent = n ? `· ${n} מסומנים` : '';
  };
  const applyFilter = () => {
    let shown = 0;
    for (const el of items) {
      const ok = portionProductMatches(el.dataset.search || '', input.value);
      el.hidden = !ok;
      if (ok) shown += 1;
    }
    if (emptyEl) emptyEl.hidden = shown > 0 || !items.length;
  };
  input.addEventListener('input', applyFilter);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') e.preventDefault();
  });
  list.addEventListener('change', (e) => {
    if (e.target?.classList?.contains('mat-portion-product-cb')) updateCount();
  });
  updateCount();
}

function materialFormHTML(mat, suppliers, {
  isPackaging = false, isCleaning = false, products = [], categories = [], siblingOffers = [],
} = {}) {
  const defaultUnit = isPackaging ? 'חבילה' : (isCleaning ? 'יח\'' : 'ק&quot;ג');
  const packKind = mat?.packagingKind || PACKAGING_KIND_CARTON;
  const pricePerKg = mat ? (getMaterialPurchasePricePerKg(mat) ?? '') : '';
  const packageWeightKg = mat ? (packageWeightKgFromGrams(mat.packageWeightGrams) ?? '') : '';
  const isPortion = !!mat?.isPortion;
  const portionProductIds = mat ? getMaterialPortionProductIds(mat) : [];
  const portionWeightKg = mat?.portionWeightKg != null ? mat.portionWeightKg : '';
  const packProductId = mat?.packLinkedProductId ? readId(mat.packLinkedProductId) : '';
  const packCategoryId = mat?.packLinkedCategoryId ? readId(mat.packLinkedCategoryId) : '';
  const packLinkMode = packProductId ? 'product' : (packCategoryId ? 'category' : 'none');
  const isNew = !mat?.id;
  const portionPickerItems = portionProductPickerItems(products, {
    selectedIds: portionProductIds,
    categories,
  });
  const portionProductChecks = portionPickerItems
    .map((p) => `
      <label class="mat-portion-product-item" data-search="${escapeHtml(p.searchKey)}">
        <input type="checkbox" class="mat-portion-product-cb" value="${p.id}"${p.checked ? ' checked' : ''}>
        <span class="mat-portion-product-name">${escapeHtml(p.name)}${p.inactive ? ' <small>(לא פעיל)</small>' : ''}</span>
        ${p.categoryName ? `<span class="mat-portion-product-cat">${escapeHtml(p.categoryName)}</span>` : ''}
      </label>`)
    .join('');
  const packProductOptions = (products || [])
    .filter((p) => p.active !== false || idsEqual(p.id, packProductId))
    .slice()
    .sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'he'))
    .map((p) => `<option value="${p.id}"${idsEqual(packProductId, p.id) ? ' selected' : ''}>${escapeHtml(p.name)}</option>`)
    .join('');
  const categoryOptions = (categories || [])
    .slice()
    .sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'he'))
    .map((c) => `<option value="${c.id}"${idsEqual(packCategoryId, c.id) ? ' selected' : ''}>${escapeHtml(c.name)}</option>`)
    .join('');

  const barcodeBlock = `
    <div class="form-group mat-barcode-group">
      <label for="mat-barcode">ברקוד</label>
      <div class="mat-barcode-row">
        <input type="text" id="mat-barcode" inputmode="numeric" autocomplete="off"
          value="${mat ? escapeHtml(sanitizeBarcode(mat.barcode) || '') : ''}"
          placeholder="סרוק או הקלד ברקוד...">
        <button type="button" class="btn btn-secondary btn-sm btn-icon" id="mat-barcode-scan" title="צלם וסרוק ברקוד">📷</button>
        <button type="button" class="btn btn-secondary btn-sm btn-icon" id="mat-barcode-clear" title="נקה ברקוד">✕</button>
      </div>
      <p class="form-hint">שיוך ברקוד מהאריזה — לסריקה מהירה בקבלה ובמלאי</p>
    </div>`;

  const barcodeListBlock = `
    <div class="form-group mat-barcode-group">
      <label>ברקודים</label>
      <div class="mat-barcodes-add-row">
        <input type="text" id="mat-barcode-input" inputmode="numeric" autocomplete="off"
          placeholder="סרוק או הקלד ברקוד...">
        <button type="button" class="btn btn-secondary btn-sm btn-icon" id="mat-barcode-scan" title="צלם וסרוק ברקוד">📷</button>
        <button type="button" class="btn btn-secondary btn-sm" id="mat-barcode-add" title="הוסף ברקוד">+</button>
      </div>
      <ul class="mat-barcodes-list" id="mat-barcodes-list"></ul>
      <p class="form-hint">אפשר כמה ברקודים לאותו חומר — יופיעו ברשימה ובחיפוש</p>
    </div>`;

  const skuBlock = `
    <div class="form-group mat-sku-group">
      <label for="mat-sku">מק״ט (קוד פריט אצל הספק)</label>
      <input type="text" id="mat-sku" autocomplete="off"
        value="${mat ? escapeHtml(sanitizeSku(mat.sku) || '') : ''}"
        placeholder="למשל: FLR-25KG / 12345">
      <p class="form-hint">מופיע בחיפוש ובהזמנות — עוזר לזהות את הפריט אצל הספק</p>
    </div>`;

  const notesBlock = `
    <div class="form-group">
      <label for="mat-notes">הערות</label>
      <textarea id="mat-notes" rows="2" maxlength="500"
        placeholder="הערות פנימיות — אריזה, תנאי אחסון, הערות לספק...">${mat ? escapeHtml(sanitizeMaterialNotes(mat.notes) || '') : ''}</textarea>
    </div>`;

  const notesMoqBlock = `
    <div class="form-group">
      <label for="mat-min-order">הזמנה מינימלית (MOQ)</label>
      <input type="number" id="mat-min-order" min="0" step="0.001"
        value="${mat && sanitizeMinOrderQty(mat.minOrderQty) != null ? sanitizeMinOrderQty(mat.minOrderQty) : ''}"
        placeholder="אופציונלי — כמה יחידות מינימום להזמנה">
    </div>
    ${notesBlock}`;

  const synonymsBlock = `
    <div class="form-group mat-synonyms-group">
      <label>מילים נרדפות</label>
      <div class="mat-synonyms-add-row">
        <input type="text" id="mat-synonym-input" placeholder="הוסף מילה נרדפת..." autocomplete="off">
        <button type="button" class="btn btn-secondary btn-sm mat-synonym-add-btn" id="mat-synonym-add" title="הוסף מילה נרדפת">+</button>
      </div>
      <ul class="mat-synonyms-list" id="mat-synonyms-list"></ul>
      <p class="form-hint">חיפוש לפי מילה נרדפת ימצא את החומר גלם</p>
    </div>`;

  const essentialsIntro = isNew
    ? `<p class="form-hint mat-quick-add-hint" style="margin:0 0 10px">הוספה מהירה: מלא שם, מחיר וספק — שאר הפרטים אפשר להשלים אחר כך</p>`
    : '';

  const isActive = mat?.id ? mat.active === true : true;
  const activeToggleBlock = `
    <div class="form-group">
      <label class="mat-active-toggle${isActive ? ' is-on' : ' is-off'}">
        <input type="checkbox" id="mat-active"${isActive ? ' checked' : ''}>
        <span class="mat-active-switch" aria-hidden="true"></span>
        <span class="mat-active-label">${isActive ? 'פעיל' : 'לא פעיל'}</span>
      </label>
      <p class="form-hint">ירוק = פעיל (מופיע בבוררים) · אדום = לא פעיל</p>
    </div>`;

  const rawPricingBlock = `
    <div class="form-group">
      <label class="checkbox-row" style="display:flex;align-items:center;gap:8px;cursor:pointer">
        <input type="checkbox" id="mat-by-liter"${sanitizeKgPerLiter(mat?.kgPerLiter) != null ? ' checked' : ''}>
        <span>נקנה לפי ליטר (שמן)</span>
      </label>
      <p class="form-hint">המחיר והאריזה בליטרים; המתכון מחושב בק&quot;ג עם המרה אוטומטית</p>
    </div>
    <div class="form-group" id="mat-kg-per-liter-row"${sanitizeKgPerLiter(mat?.kgPerLiter) != null ? '' : ' hidden'}>
      <label>משקל ליטר (ק&quot;ג)</label>
      <input type="number" id="mat-kg-per-liter" min="0.3" max="2" step="0.001" value="${sanitizeKgPerLiter(mat?.kgPerLiter) ?? OIL_KG_PER_LITER}">
      <p class="form-hint">שמן צמחי ≈ 0.92 ק&quot;ג לליטר</p>
    </div>
    <div class="form-group"><label id="mat-price-per-kg-label">מחיר לקילו (₪)</label><input type="number" id="mat-price-per-kg" min="0" step="0.01" value="${pricePerKg !== '' ? pricePerKg : ''}" placeholder="למשל: 10"></div>
    <div class="form-group"><label id="mat-package-qty-label">כמות באריזה (ק&quot;ג)</label><input type="number" id="mat-package-qty" min="0" step="0.001" value="${packageWeightKg !== '' ? packageWeightKg : ''}" placeholder="למשל: 1 — חובה לחישוב מדויק"></div>
    <p class="form-hint" id="mat-package-price-preview"></p>
    <div class="form-group"><label>מחיר לאחר עיבוד (₪/ק&quot;ג)</label><input type="number" id="mat-processed-price" min="0" step="0.01" value="${mat ? (getMaterialProcessedPricePerKg(mat) ?? '') : ''}" data-yield="${mat ? (materialProcessingLoss(mat)?.yieldPct ?? '') : ''}" placeholder="למשל: 18 — מה שיופיע במתכון">
      <p class="form-hint" id="mat-processed-loss"></p>
      <p class="form-hint">מחיר הקילו נשאר מחיר הרכישה. אם ממלאים כאן מחיר — המתכון מציג אותו. שינוי מחיר הקנייה שומר על אחוז האיבוד ומעדכן את המחיר לאחר עיבוד.</p>
    </div>
    <p class="form-hint">שינוי מחיר לקילו נשמר אוטומטית בהיסטוריית המחירים</p>`;

  const skuVariantsBlock = `
    <div class="form-group mat-sku-variants">
      <label>מק״טים נוספים אצל אותו ספק</label>
      <div class="mat-synonyms-add-row">
        <input type="text" id="mat-sku-variant-sku" placeholder="מק״ט" autocomplete="off">
        <input type="number" id="mat-sku-variant-kg" min="0" step="0.001" placeholder="ק״ג" style="max-width:90px">
        <input type="number" id="mat-sku-variant-price" min="0" step="0.01" placeholder="₪/ק״ג" style="max-width:90px">
        <button type="button" class="btn btn-secondary btn-sm" id="mat-sku-variant-add">+</button>
      </div>
      <ul class="mat-synonyms-list" id="mat-sku-variants-list"></ul>
      <p class="form-hint">אותו חומר במק״ט ומשקל אחר נשאר על השורה הזו. «למתכון» מעביר את המק״ט הזה למחיר הראשי.</p>
    </div>`;

  const advancedRawBlock = `
    <div class="form-group">
      <label class="checkbox-row" style="display:flex;align-items:center;gap:8px;cursor:pointer">
        <input type="checkbox" id="mat-is-free"${mat?.isFree ? ' checked' : ''}>
        <span>חומר ללא עלות</span>
      </label>
      <p class="form-hint">למשל מים או קרח — לא ייחשב כחומר שחסר לו מחיר</p>
    </div>
    <div class="form-group">
      <label class="checkbox-row" style="display:flex;align-items:center;gap:8px;cursor:pointer">
        <input type="checkbox" id="mat-as-portion"${isPortion ? ' checked' : ''}>
        <span>סמן כמנה</span>
      </label>
      <p class="form-hint">זמין בכל התזרימים, תחת «חומרים מוכנים». שיוך למוצר לא חובה</p>
    </div>
    <div id="mat-portion-fields" style="${isPortion ? '' : 'display:none'}">
      <div class="form-group">
        <label for="mat-portion-search">להציג ראשון במוצרים (לא חובה) <span class="form-hint" id="mat-portion-count"></span></label>
        <input type="search" id="mat-portion-search" class="mat-portion-search" placeholder="🔍 חיפוש בכל המוצרים (${portionPickerItems.length})" autocomplete="off" enterkeyhint="search">
        <div class="mat-portion-products-list" id="mat-portion-products">
          ${portionProductChecks || '<p class="form-hint" style="margin:0">אין מוצרים להצגה</p>'}
          <p class="form-hint mat-portion-no-results" id="mat-portion-no-results" hidden style="margin:0">לא נמצא מוצר בשם הזה</p>
        </div>
        <p class="form-hint">במוצרים המסומנים החומר יופיע ראשון, בלי לחפש</p>
      </div>
      <div class="form-group">
        <label for="mat-portion-weight">משקל מנה (ק&quot;ג)</label>
        <input type="number" id="mat-portion-weight" min="0.001" step="0.001" inputmode="decimal"
          value="${portionWeightKg !== '' ? portionWeightKg : ''}" placeholder="למשל: 0.12">
      </div>
    </div>`;

  const supplierBlock = `
    <div class="form-group"><label>ספק</label>
      <select id="mat-supplier"><option value="">—</option>
        ${suppliers.map((s) => `<option value="${s.id}"${mat?.supplierId === s.id ? ' selected' : ''}>${escapeHtml(s.name)}</option>`).join('')}
      </select>
    </div>`;

  const packagingBlock = `
    <div class="form-group"><label>יחידה</label><input type="text" id="mat-unit" value="${mat ? escapeHtml(mat.unit) : defaultUnit}"></div>
    <div class="form-group"><label>מחיר לחבילה (₪)</label><input type="number" id="mat-price" min="0" step="0.01" value="${mat?.unitPrice ?? ''}"></div>
    <div class="form-group">
      <label>סוג אריזה</label>
      <div class="packaging-kind-row" role="radiogroup">
        <label class="packaging-kind-option"><input type="radio" name="mat-pack-kind" value="${PACKAGING_KIND_CARTON}"${packKind === PACKAGING_KIND_CARTON ? ' checked' : ''}> קרטון</label>
        <label class="packaging-kind-option"><input type="radio" name="mat-pack-kind" value="${PACKAGING_KIND_PLASTIC}"${packKind === PACKAGING_KIND_PLASTIC ? ' checked' : ''}> פלסטיק</label>
      </div>
    </div>
    <div class="form-group">
      <label>אריזות בחבילה</label>
      <input type="number" id="mat-pack-units" min="1" step="1" value="${mat?.packUnitsCount ?? 1}" placeholder="כמה יחידות בכל רכישה">
    </div>
    <div class="form-group" id="mat-pack-products-field">
      <label>מוצרים בקרטון</label>
      <input type="number" id="mat-pack-products" min="1" step="1" value="${mat?.packProductsPerUnit ?? 1}" placeholder="כמה מוצרים נכנסים בקרטון">
      <p class="form-hint">כמות יחידות מוצר בתוך קרטון אחד</p>
    </div>
    <div class="form-group">
      <label>שיוך אריזה</label>
      <div class="packaging-kind-row" role="radiogroup">
        <label class="packaging-kind-option"><input type="radio" name="mat-pack-link-mode" value="none"${packLinkMode === 'none' ? ' checked' : ''}> ללא</label>
        <label class="packaging-kind-option"><input type="radio" name="mat-pack-link-mode" value="product"${packLinkMode === 'product' ? ' checked' : ''}> מוצר</label>
        <label class="packaging-kind-option"><input type="radio" name="mat-pack-link-mode" value="category"${packLinkMode === 'category' ? ' checked' : ''}> קטגוריה</label>
      </div>
    </div>
    <div class="form-group" id="mat-pack-product-field" style="${packLinkMode === 'product' ? '' : 'display:none'}">
      <label for="mat-pack-product">מוצר משויך</label>
      <select id="mat-pack-product">
        <option value="">בחר מוצר...</option>
        ${packProductOptions}
      </select>
      <p class="form-hint">יעדכן בפרופיל המוצר את האריזה ואת כמות היחידות בקרטון</p>
    </div>
    <div class="form-group" id="mat-pack-category-field" style="${packLinkMode === 'category' ? '' : 'display:none'}">
      <label for="mat-pack-category">קטגוריית מוצרים</label>
      <select id="mat-pack-category">
        <option value="">בחר קטגוריה...</option>
        ${categoryOptions}
      </select>
      <p class="form-hint">סימון שהאריזה מיועדת לקטגוריה זו</p>
    </div>
    <p class="form-hint mat-pack-cost-preview" id="mat-pack-cost-preview"></p>`;

  const cleaningBlock = `
    <div class="form-group"><label>יחידה</label><input type="text" id="mat-unit" value="${mat ? escapeHtml(mat.unit) : defaultUnit}"></div>
    <div class="form-group"><label>מחיר ליחידה (₪)</label><input type="number" id="mat-price" min="0" step="0.01" value="${mat?.unitPrice ?? ''}"></div>`;

  const recipeDefaultBlock = mat && !isCleaning ? `
    <div class="form-group">
      <label class="checkbox-row" style="display:flex;align-items:center;gap:8px;cursor:pointer">
        <input type="checkbox" id="mat-recipe-default"${mat.isRecipeDefault ? ' checked' : ''}>
        <span>ברירת מחדל למתכונים</span>
      </label>
      <p class="form-hint">כשמסומן — ההצעה והמחיר יופיעו אוטומטית בכל המתכונים עם החומר הזה (רק הצעה אחת לשם חומר)</p>
    </div>` : '';

  const advancedWrap = (inner) => (isNew
    ? `<details class="mat-advanced-details"><summary>פרטים נוספים (ברקוד, הערות, מילים נרדפות${isPackaging || isCleaning ? '' : ', עיבוד/מנה'}…)</summary>${inner}</details>`
    : inner);

  if (isCleaning) {
    return `
      ${essentialsIntro}
      <div class="form-group"><label>שם</label><input type="text" id="mat-name" value="${mat ? escapeHtml(mat.name || '') : ''}"></div>
      ${skuBlock}
      ${cleaningBlock}
      ${supplierBlock}
      ${advancedWrap(`${notesMoqBlock}${barcodeBlock}${synonymsBlock}`)}
      ${recipeDefaultBlock}`;
  }
  if (isPackaging) {
    return `
      ${essentialsIntro}
      <div class="form-group"><label>שם</label><input type="text" id="mat-name" value="${mat ? escapeHtml(mat.name || '') : ''}"></div>
      ${skuBlock}
      ${packagingBlock}
      ${supplierBlock}
      ${advancedWrap(`${notesMoqBlock}${barcodeBlock}${synonymsBlock}`)}
      ${recipeDefaultBlock}`;
  }
  return `
    ${isNew ? '' : renderSupplierProfileTabsHTML(mat, siblingOffers, suppliers)}
    ${essentialsIntro}
    <div class="form-group"><label>שם</label><input type="text" id="mat-name" value="${mat ? escapeHtml(mat.name || '') : ''}"></div>
    ${activeToggleBlock}
    ${skuBlock}
    ${skuVariantsBlock}
    ${rawPricingBlock}
    ${isNew ? supplierBlock : ''}
    ${advancedWrap(`${notesBlock}${barcodeListBlock}${synonymsBlock}${advancedRawBlock}`)}
    ${recipeDefaultBlock}`;
}

function readMaterialSynonymsFromForm() {
  const list = document.getElementById('mat-synonyms-list');
  if (!list) return [];
  try {
    return sanitizeMaterialSynonyms(JSON.parse(list.dataset.synonyms || '[]'));
  } catch {
    return [];
  }
}

function renderMaterialSynonymsList() {
  const list = document.getElementById('mat-synonyms-list');
  if (!list) return;
  const synonyms = readMaterialSynonymsFromForm();
  list.dataset.synonyms = JSON.stringify(synonyms);
  if (!synonyms.length) {
    list.innerHTML = '<li class="mat-synonyms-empty form-hint">אין מילים נרדפות עדיין</li>';
    return;
  }
  list.innerHTML = synonyms.map((s, index) => `
    <li class="mat-synonym-item">
      <button type="button" class="mat-synonym-chip" data-index="${index}" title="הסר">
        <span class="mat-synonym-chip-text">${escapeHtml(s)}</span>
        <span class="mat-synonym-chip-x" aria-hidden="true">×</span>
      </button>
    </li>`).join('');
}

function bindMaterialSynonymsUI(initialSynonyms = []) {
  const list = document.getElementById('mat-synonyms-list');
  const input = document.getElementById('mat-synonym-input');
  const addBtn = document.getElementById('mat-synonym-add');
  if (!list || !input || !addBtn) return;

  list.dataset.synonyms = JSON.stringify(sanitizeMaterialSynonyms(initialSynonyms));
  renderMaterialSynonymsList();

  const addSynonym = () => {
    const next = String(input.value || '').trim();
    if (!next) return;
    const synonyms = readMaterialSynonymsFromForm();
    const key = next.toLocaleLowerCase('he');
    if (synonyms.some((s) => s.toLocaleLowerCase('he') === key)) {
      showToast('המילה כבר ברשימה');
      return;
    }
    synonyms.push(next);
    list.dataset.synonyms = JSON.stringify(sanitizeMaterialSynonyms(synonyms));
    input.value = '';
    renderMaterialSynonymsList();
    input.focus();
  };

  addBtn.addEventListener('click', addSynonym);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      addSynonym();
    }
  });
  list.addEventListener('click', (e) => {
    const chip = e.target.closest('.mat-synonym-chip');
    if (!chip) return;
    const index = Number(chip.dataset.index);
    const synonyms = readMaterialSynonymsFromForm();
    if (index < 0 || index >= synonyms.length) return;
    synonyms.splice(index, 1);
    list.dataset.synonyms = JSON.stringify(synonyms);
    renderMaterialSynonymsList();
  });
}

function readMaterialSkuVariantsFromForm() {
  const list = document.getElementById('mat-sku-variants-list');
  if (!list) return [];
  try {
    return sanitizeSkuVariants(JSON.parse(list.dataset.variants || '[]'));
  } catch {
    return [];
  }
}

/** אם הוחלף מק״ט ראשי בטופס — המפרט שלו עובר איתו */
function readSwappedPrimarySpecFromForm() {
  const list = document.getElementById('mat-sku-variants-list');
  if (!list || list.dataset.primarySpecChanged !== '1') return {};
  try {
    return { spec: JSON.parse(list.dataset.primarySpec || 'null') };
  } catch {
    return {};
  }
}

function renderMaterialSkuVariantsList() {
  const list = document.getElementById('mat-sku-variants-list');
  if (!list) return;
  const rows = readMaterialSkuVariantsFromForm();
  if (!rows.length) {
    list.innerHTML = '<li class="form-hint">אין מק״טים נוספים</li>';
    return;
  }
  list.innerHTML = rows.map((row, index) => {
    const kg = row.packageWeightGrams ? row.packageWeightGrams / 1000 : null;
    const perKg = computePricePerKg(row.unitPrice, row.packageWeightGrams);
    return `
      <li class="mat-synonym-item">
        <span>${escapeHtml(row.sku || 'בלי מק״ט')}${kg ? ` · ${kg} ק״ג` : ''}${perKg != null ? ` · ${formatMoney(perKg)}/ק״ג` : ''}</span>
        <button type="button" class="btn btn-secondary btn-sm sku-variant-use" data-index="${index}">למתכון</button>
        <button type="button" class="btn btn-secondary btn-sm sku-variant-del" data-index="${index}">×</button>
      </li>`;
  }).join('');
}

function bindMaterialSkuVariantsUI(initial = [], primarySpec = null) {
  const list = document.getElementById('mat-sku-variants-list');
  if (!list) return;
  list.dataset.variants = JSON.stringify(sanitizeSkuVariants(initial));
  // המפרט של המק״ט הראשי עובר יחד איתו כשמחליפים ראשי ↔ נוסף בטופס
  list.dataset.primarySpec = JSON.stringify(primarySpec || null);
  renderMaterialSkuVariantsList();

  document.getElementById('mat-sku-variant-add')?.addEventListener('click', () => {
    const sku = document.getElementById('mat-sku-variant-sku')?.value;
    const kg = document.getElementById('mat-sku-variant-kg')?.value;
    const perKg = document.getElementById('mat-sku-variant-price')?.value;
    const grams = packageWeightGramsFromKg(kg);
    const unitPrice = computePackagePrice(perKg, kg) || (Number(perKg) > 0 ? Number(perKg) : 0);
    const next = sanitizeSkuVariants([
      ...readMaterialSkuVariantsFromForm(),
      { sku, packageWeightGrams: grams, unitPrice },
    ]);
    if (next.length === readMaterialSkuVariantsFromForm().length) {
      showToast('מלא מק״ט, משקל או מחיר');
      return;
    }
    list.dataset.variants = JSON.stringify(next);
    const skuEl = document.getElementById('mat-sku-variant-sku');
    const kgEl = document.getElementById('mat-sku-variant-kg');
    const priceEl = document.getElementById('mat-sku-variant-price');
    if (skuEl) skuEl.value = '';
    if (kgEl) kgEl.value = '';
    if (priceEl) priceEl.value = '';
    renderMaterialSkuVariantsList();
  });

  list.addEventListener('click', (e) => {
    const del = e.target.closest('.sku-variant-del');
    const use = e.target.closest('.sku-variant-use');
    const rows = readMaterialSkuVariantsFromForm();
    if (del) {
      rows.splice(Number(del.dataset.index), 1);
      list.dataset.variants = JSON.stringify(rows);
      renderMaterialSkuVariantsList();
      return;
    }
    if (!use) return;
    const row = rows[Number(use.dataset.index)];
    if (!row) return;
    const skuEl = document.getElementById('mat-sku');
    const kgEl = document.getElementById('mat-package-qty');
    const priceEl = document.getElementById('mat-price-per-kg');
    const processedEl = document.getElementById('mat-processed-price');
    const previous = {
      sku: skuEl?.value || '',
      packageWeightGrams: packageWeightGramsFromKg(kgEl?.value),
      unitPrice: computePackagePrice(priceEl?.value, kgEl?.value) || 0,
      processedPricePerKg: processedEl?.value || null,
      spec: JSON.parse(list.dataset.primarySpec || 'null'),
    };
    list.dataset.primarySpec = JSON.stringify(row.spec || null);
    list.dataset.primarySpecChanged = '1';
    if (skuEl) skuEl.value = row.sku || '';
    if (kgEl) kgEl.value = row.packageWeightGrams ? String(row.packageWeightGrams / 1000) : '';
    const perKg = computePricePerKg(row.unitPrice, row.packageWeightGrams);
    if (priceEl) priceEl.value = perKg != null ? String(perKg) : '';
    if (processedEl) processedEl.value = row.processedPricePerKg != null ? String(row.processedPricePerKg) : '';
    rows.splice(Number(use.dataset.index), 1);
    const swapped = sanitizeSkuVariants([...rows, previous]);
    list.dataset.variants = JSON.stringify(swapped);
    renderMaterialSkuVariantsList();
    updateMaterialPricePreview();
    showToast('המק״ט הזה הוא עכשיו המחיר למתכון. שמור כדי לקבע.');
  });
}

function readMaterialBarcodesFromForm() {
  const list = document.getElementById('mat-barcodes-list');
  if (!list) {
    const single = sanitizeBarcode(document.getElementById('mat-barcode')?.value);
    return single ? [single] : [];
  }
  try {
    return sanitizeMaterialBarcodes(JSON.parse(list.dataset.barcodes || '[]'));
  } catch {
    return [];
  }
}

function renderMaterialBarcodesList() {
  const list = document.getElementById('mat-barcodes-list');
  if (!list) return;
  const codes = readMaterialBarcodesFromForm();
  list.dataset.barcodes = JSON.stringify(codes);
  if (!codes.length) {
    list.innerHTML = '<li class="mat-barcodes-empty form-hint">אין ברקודים עדיין</li>';
    return;
  }
  list.innerHTML = codes.map((code, index) => `
    <li class="mat-barcode-item">
      <button type="button" class="mat-barcode-chip-btn" data-index="${index}" title="הסר">
        <span class="mat-synonym-chip-text">${escapeHtml(code)}</span>
        <span class="mat-synonym-chip-x" aria-hidden="true">×</span>
      </button>
    </li>`).join('');
}

function bindMaterialBarcodesListUI(initialCodes = []) {
  const list = document.getElementById('mat-barcodes-list');
  const input = document.getElementById('mat-barcode-input');
  const addBtn = document.getElementById('mat-barcode-add');
  const scanBtn = document.getElementById('mat-barcode-scan');
  if (!list) return;

  list.dataset.barcodes = JSON.stringify(sanitizeMaterialBarcodes(initialCodes));
  renderMaterialBarcodesList();

  const addCode = (raw) => {
    const next = sanitizeBarcode(raw);
    if (!next) return;
    const codes = readMaterialBarcodesFromForm();
    const key = next.toLocaleLowerCase('he');
    if (codes.some((c) => c.toLocaleLowerCase('he') === key)) {
      showToast('הברקוד כבר ברשימה');
      return;
    }
    codes.push(next);
    list.dataset.barcodes = JSON.stringify(sanitizeMaterialBarcodes(codes));
    if (input) input.value = '';
    renderMaterialBarcodesList();
    input?.focus();
  };

  addBtn?.addEventListener('click', () => addCode(input?.value));
  input?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      addCode(input.value);
    }
  });
  list.addEventListener('click', (e) => {
    const chip = e.target.closest('.mat-barcode-chip-btn');
    if (!chip) return;
    const index = Number(chip.dataset.index);
    const codes = readMaterialBarcodesFromForm();
    if (index < 0 || index >= codes.length) return;
    codes.splice(index, 1);
    list.dataset.barcodes = JSON.stringify(codes);
    renderMaterialBarcodesList();
  });
  scanBtn?.addEventListener('click', () => {
    openBarcodeScanner({
      title: '📷 סריקת ברקוד לשייך',
      hint: 'כוון את המצלמה לברקוד על האריזה',
      onDecode: (text) => {
        const code = sanitizeBarcode(text);
        if (!code) {
          showToast('לא זוהה ברקוד');
          return;
        }
        addCode(code);
        showToast(`ברקוד: ${code}`);
      },
    });
  });
}

function bindMaterialActiveToggle() {
  const cb = document.getElementById('mat-active');
  const wrap = cb?.closest('.mat-active-toggle');
  const label = wrap?.querySelector('.mat-active-label');
  if (!cb || !wrap) return;
  const sync = () => {
    wrap.classList.toggle('is-on', cb.checked);
    wrap.classList.toggle('is-off', !cb.checked);
    if (label) label.textContent = cb.checked ? 'פעיל' : 'לא פעיל';
  };
  cb.addEventListener('change', sync);
  sync();
}

function bindMaterialForm(container, categoryId, materialId, {
  isPackaging = false, isCleaning = false, synonyms = [], siblingOffers = [], skuVariants = [], primarySpec = null,
} = {}) {
  const simplePrice = isPackaging || isCleaning;
  document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);
  if (isPackaging) bindPackagingFormFields();
  else if (!isCleaning) bindMaterialPricePreviewFields();
  bindMaterialSynonymsUI(synonyms);
  bindMaterialSkuVariantsUI(skuVariants, primarySpec);
  if (document.getElementById('mat-barcodes-list')) {
    const current = findById(siblingOffers, materialId);
    bindMaterialBarcodesListUI(current ? getMaterialBarcodes(current) : []);
  } else {
    bindMaterialBarcodeFormField();
  }
  bindMaterialActiveToggle();

  const portionCb = document.getElementById('mat-as-portion');
  const portionFields = document.getElementById('mat-portion-fields');
  const syncPortionFields = () => {
    if (portionFields) portionFields.style.display = portionCb?.checked ? '' : 'none';
  };
  portionCb?.addEventListener('change', syncPortionFields);
  syncPortionFields();
  bindPortionProductSearch();

  document.getElementById('save-mat')?.addEventListener('click', async () => {
    try {
      const pricing = simplePrice
        ? { unitPrice: document.getElementById('mat-price')?.value, packageWeightGrams: null }
        : readMaterialPricingFromForm();
      const barcodes = readMaterialBarcodesFromForm();
      const payload = {
        name: document.getElementById('mat-name')?.value,
        sku: document.getElementById('mat-sku')?.value,
        skuVariants: readMaterialSkuVariantsFromForm(),
        ...readSwappedPrimarySpecFromForm(),
        notes: document.getElementById('mat-notes')?.value,
        ...(simplePrice ? {
          unit: document.getElementById('mat-unit')?.value,
          supplierId: document.getElementById('mat-supplier')?.value || null,
          barcode: document.getElementById('mat-barcode')?.value,
          minOrderQty: document.getElementById('mat-min-order')?.value,
          packageWeightGrams: null,
        } : {
          supplierId: document.getElementById('mat-supplier')?.value || undefined,
          packageWeightGrams: pricing.packageWeightGrams,
          processedPricePerKg: document.getElementById('mat-processed-price')?.value,
          isFree: !!document.getElementById('mat-is-free')?.checked,
          // רק כשהשדה בטופס — אחרת לא נוגעים בערך הקיים
          ...(document.getElementById('mat-by-liter') ? { kgPerLiter: readLiterModeFromForm() } : {}),
          synonyms: readMaterialSynonymsFromForm(),
          barcodes,
          barcode: barcodes[0] || null,
          active: !!document.getElementById('mat-active')?.checked,
        }),
        ...(isPackaging ? readPackagingFieldsFromForm() : {}),
      };
      if (payload.supplierId === undefined) delete payload.supplierId;
      const portionEnabled = !!document.getElementById('mat-as-portion')?.checked;
      const portionProductIds = [...document.querySelectorAll('.mat-portion-product-cb:checked')]
        .map((cb) => readId(cb.value))
        .filter(Boolean);
      const portionWeightKg = document.getElementById('mat-portion-weight')?.value;

      let savedId = materialId;
      if (materialId) {
        await updateRawMaterial(materialId, payload);
        const recipeDefaultEl = document.getElementById('mat-recipe-default');
        if (recipeDefaultEl) {
          await setRawMaterialRecipeDefault(materialId, !!recipeDefaultEl.checked);
        }
        if (!simplePrice) {
          const current = (await getRawMaterials()).find((x) => x.id === materialId);
          const oldPerKg = current ? getMaterialPurchasePricePerKg(current) : null;
          const newPerKg = getMaterialPurchasePricePerKg({
            unitPrice: pricing.unitPrice,
            packageWeightGrams: pricing.packageWeightGrams,
          });
          const priceChanged = current
            && (
              Number(pricing.unitPrice) !== Number(current.unitPrice)
              || Number(oldPerKg || 0) !== Number(newPerKg || 0)
            );
          if (priceChanged && pricing.unitPrice !== '' && pricing.unitPrice != null) {
            await setRawMaterialPrice(materialId, pricing.unitPrice, todayISO());
          }
          const shared = {
            name: payload.name,
            synonyms: payload.synonyms,
            isFree: payload.isFree,
            active: payload.active,
          };
          for (const sib of siblingOffers) {
            if (idsEqual(sib.id, materialId)) continue;
            await updateRawMaterial(sib.id, shared);
          }
        } else {
          const newPrice = document.getElementById('mat-price')?.value;
          const priceDate = document.getElementById('mat-price-date')?.value;
          if (newPrice !== '' && newPrice != null) {
            await setRawMaterialPrice(materialId, newPrice, priceDate || todayISO());
          }
        }
      } else {
        const dupes = await findRawMaterialsByAlias(payload.name);
        if (dupes.length) {
          const supplierIdVal = payload.supplierId ? readId(payload.supplierId) : null;
          const sameSupplier = dupes.some((m) => (
            supplierIdVal ? idsEqual(m.supplierId, supplierIdVal) : !m.supplierId
          ));
          const names = [...new Set(dupes.map((m) => m.name))].slice(0, 3).join(' · ');
          const msg = sameSupplier
            ? `«${payload.name}» כבר קיים אצל אותו ספק (${names}). ליצור בכל זאת שורה נפרדת?`
            : `«${payload.name}» כבר קיים כחומר או כמילה נרדפת (${names}). ליצור שורה נוספת?`;
          if (!confirm(msg)) return;
        }
        savedId = await addRawMaterial({
          supplierCategoryId: categoryId,
          ...payload,
          unitPrice: simplePrice
            ? document.getElementById('mat-price')?.value
            : pricing.unitPrice,
        });
      }

      await setRawMaterialAsPortion(savedId, {
        enabled: portionEnabled,
        productIds: portionProductIds,
        weightKg: portionWeightKg,
      });

      if (isPackaging) {
        const packFields = readPackagingFieldsFromForm();
        await applyPackagingLinks(savedId, {
          linkedProductId: packFields.packLinkedProductId,
          linkedCategoryId: packFields.packLinkedCategoryId,
          productsPerCarton: packFields.packProductsPerUnit,
          syncProductCost: true,
        });
      }

      closeModal();
      showToast('נשמר ✓');
      requestAutoBackupNow().catch(() => {});
      renderSuppliers(container);
    } catch (e) {
      showToast(e.message || 'שגיאה');
    }
  });
}

function openDuplicateMaterialModal(container, mat, categoryId) {
  getSuppliers().then((suppliers) => {
    const others = suppliers.filter((s) => s.id !== mat.supplierId);
    if (!others.length) {
      showToast('אין ספקים נוספים להוספה');
      openEditMaterialModal(container, mat);
      return;
    }
    openModal({
      title: `אותו מוצר אצל ספק נוסף`,
      bodyHTML: `
        <p class="form-hint">ייווצר «${escapeHtml(mat.name)}» אצל ספק אחר — מחיר נפרד לכל ספק</p>
        <div class="form-group"><label>ספק</label>
          <select id="dup-supplier">${others.map((s) => `<option value="${s.id}">${escapeHtml(s.name)}</option>`).join('')}</select>
        </div>
        <div class="form-group"><label>מחיר לקילו (₪)</label><input type="number" id="dup-price-per-kg" min="0" step="0.01" value="${getMaterialPurchasePricePerKg(mat) ?? ''}"></div>
        <div class="form-group"><label>תאריך מחיר</label><input type="date" id="dup-date" value="${todayISO()}"></div>`,
      footerHTML: `<button class="btn btn-secondary modal-cancel">ביטול</button><button class="btn btn-primary" id="save-dup">שמור</button>`,
    });
    document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);
    document.getElementById('save-dup')?.addEventListener('click', async () => {
      try {
        const sid = readId(document.getElementById('dup-supplier')?.value);
        const mid = await addRawMaterial({
          supplierCategoryId: categoryId,
          name: mat.name,
          unit: mat.unit,
          unitPrice: 0,
          supplierId: sid,
          packageWeightGrams: mat.packageWeightGrams,
          processedPricePerKg: mat.processedPricePerKg,
          packagingKind: mat.packagingKind,
          packUnitsCount: mat.packUnitsCount,
          packProductsPerUnit: mat.packProductsPerUnit,
          synonyms: getMaterialSynonyms(mat),
          isFree: !!mat.isFree,
          active: mat.active !== false,
        });
        const pricePerKg = document.getElementById('dup-price-per-kg')?.value;
        if (pricePerKg !== '') {
          const pricing = rawMaterialPricingFromPerKg({
            pricePerKg,
            packageWeightKg: packageWeightKgFromGrams(mat.packageWeightGrams),
          });
          await setRawMaterialPrice(mid, pricing.unitPrice, document.getElementById('dup-date')?.value || todayISO());
        }
        closeModal();
        showToast('נוסף אצל ספק נוסף ✓');
        renderSuppliers(container);
        const created = findById(await getRawMaterials(), mid);
        if (created) openEditMaterialModal(container, created);
      } catch (e) {
        showToast(e.message || 'שגיאה');
      }
    });
  });
}

function openAddSupplierModal(container, categoryId, categories) {
  openModal({
    title: 'ספק חדש',
    bodyHTML: supplierFormHTML(null, categories, categoryId),
    footerHTML: `<button class="btn btn-secondary modal-cancel">ביטול</button><button class="btn btn-primary" id="save-sup">שמור</button>`,
  });
  bindSupplierForm(container, categoryId, null);
}

async function openEditSupplierModal(container, supplier, categories) {
  const others = (await getSuppliers()).filter((x) => String(x.id) !== String(supplier.id))
    .sort((a, b) => String(a.name).localeCompare(String(b.name), 'he'));
  openModal({
    title: `עריכה · ${escapeHtml(supplier.name)}`,
    bodyHTML: `${supplierFormHTML(supplier, categories, supplier.categoryId)}
    <details class="sup-merge-into">
      <summary>👥 יש ספק כפול? מזג אותו לתוך «${escapeHtml(supplier.name)}»</summary>
      <div class="form-group" style="margin-top:8px">
        <select id="sup-merge-drop"><option value="">— בחר את הספק הכפול —</option>${others.map((o) => `<option value="${o.id}">${escapeHtml(o.name)}</option>`).join('')}</select>
      </div>
      <button type="button" class="btn btn-secondary btn-sm" id="sup-merge-go">מזג</button>
      <p class="form-hint">החומרים, הסריקות והאצוות של הספק הכפול עוברים לכאן, והכפול נמחק. אם לכפול יש ח.פ. ולספק הזה אין, השם שלו (המקצועי) נשאר והשם הנוכחי נשמר ככינוי.</p>
    </details>`,
    footerHTML: `<button class="btn btn-secondary modal-cancel">ביטול</button><button class="btn btn-primary" id="save-sup">שמור</button>`,
  });
  bindSupplierForm(container, supplier.categoryId, supplier.id);
  document.getElementById('sup-merge-go')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    const dropId = document.getElementById('sup-merge-drop')?.value;
    if (!dropId || btn.disabled) return;
    const drop = others.find((o) => String(o.id) === String(dropId));
    if (!confirm(`למזג את «${drop?.name}» לתוך «${supplier.name}»?\n\nהכפול יימחק. שמרת «נקודה טובה» לפני?`)) return;
    btn.disabled = true;
    try {
      const r = await mergeSuppliers(supplier.id, dropId);
      closeModal();
      showToast(`מוזג ל«${r.name}» · ${r.materials} חומרים · ${r.scans} סריקות עברו`);
      requestAutoBackupNow().catch(() => {});
      renderSuppliers(container);
    } catch (err) {
      btn.disabled = false;
      showToast(err.message || 'המיזוג נכשל');
    }
  });
}

function supplierFormHTML(s, categories, defaultCategoryId) {
  const selectedCat = s?.categoryId ?? defaultCategoryId;
  const catOptions = (categories || []).map((c) => `
    <option value="${c.id}"${String(c.id) === String(selectedCat) ? ' selected' : ''}>${escapeHtml(c.name)}</option>`).join('');
  return `
    <div class="form-group"><label>שם</label><input type="text" id="sup-name" value="${s ? escapeHtml(s.name) : ''}"></div>
    <div class="form-group">
      <label>קטגוריה</label>
      <select id="sup-cat"${catOptions ? '' : ' disabled'}>${catOptions || '<option value="">— אין קטגוריות —</option>'}</select>
    </div>
    <div class="form-group"><label>ח.פ. / ע.מ.</label><input type="text" id="sup-vat" value="${s ? escapeHtml(s.vatId || '') : ''}"></div>
    <div class="form-group"><label>וואטסאפ / טלפון</label><input type="tel" id="sup-wa" value="${s ? escapeHtml(s.whatsapp || s.phone || '') : ''}"></div>
    <div class="form-group"><label>כתובת</label><input type="text" id="sup-address" value="${s ? escapeHtml(s.address || '') : ''}"></div>
    <div class="form-group"><label>אימייל</label><input type="email" id="sup-email" value="${s ? escapeHtml(s.email || '') : ''}"></div>
    <div class="form-group"><label>כינויים (שמות נוספים, מופרדים בפסיק)</label><input type="text" id="sup-synonyms" value="${s ? escapeHtml((s.synonyms || []).join(', ')) : ''}" placeholder="למשל: פלחפוח"></div>
    <div class="form-group"><label>הערות</label><textarea id="sup-notes" rows="3">${s ? escapeHtml(s.notes || '') : ''}</textarea></div>`;
}

function bindSupplierForm(container, categoryId, supplierId) {
  document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);
  document.getElementById('save-sup')?.addEventListener('click', async () => {
    try {
      const payload = {
        name: document.getElementById('sup-name')?.value,
        whatsapp: document.getElementById('sup-wa')?.value,
        phone: document.getElementById('sup-wa')?.value,
        vatId: document.getElementById('sup-vat')?.value,
        address: document.getElementById('sup-address')?.value,
        email: document.getElementById('sup-email')?.value,
        notes: document.getElementById('sup-notes')?.value,
        categoryId: readId(document.getElementById('sup-cat')?.value) || categoryId,
      };
      const synonymsRaw = document.getElementById('sup-synonyms')?.value;
      if (supplierId && synonymsRaw != null) payload.synonyms = synonymsRaw;
      if (supplierId) await updateSupplier(supplierId, payload);
      else await addSupplier({ categoryId, ...payload });
      closeModal();
      showToast('נשמר ✓');
      renderSuppliers(container);
    } catch (e) {
      showToast(e.message || 'שגיאה');
    }
  });
}

function importFormatLabel(format) {
  if (format === 'supplier_sheets') return 'גיליון לכל ספק';
  if (format === 'wide') return 'טבלת ספקים';
  if (format === 'long') return 'רשימה';
  return format || 'לא ידוע';
}

function renderImportUndoBanner(undo) {
  const when = undo.createdAt ? formatDate(undo.createdAt.slice(0, 10)) : '';
  const hint = undo.fileHint ? ` · ${escapeHtml(undo.fileHint)}` : '';
  return `
    <div class="card import-undo-banner">
      <div class="filter-row" style="margin:0;align-items:center">
        <span class="form-hint" style="margin:0;flex:1">
          ייבוא אחרון${when ? ` (${when})` : ''}${hint} — ניתן לבטל. חומרים שמקושרים למתכונים לא יימחקו.
        </span>
        <button type="button" class="btn btn-danger btn-sm" id="undo-sup-import-btn">בטל ייבוא</button>
      </div>
    </div>`;
}

function bindImportUndoButton(host, container) {
  host.querySelector('#undo-sup-import-btn')?.addEventListener('click', async () => {
    if (!confirm('לבטל את הייבוא האחרון? מחירים וחומרים חדשים יוסרו — מתכונים לא ייפגעו.')) return;
    try {
      const { keptForRecipes } = await undoSupplierImport();
      showToast(
        keptForRecipes > 0
          ? `הייבוא בוטל · ${keptForRecipes} חומרים נשארו כי הם במתכונים`
          : 'הייבוא בוטל ✓',
      );
      requestAutoBackupNow().catch(() => {});
      renderSuppliers(container);
    } catch (e) {
      showToast(e.message || 'שגיאה');
    }
  });
}

function renderPriceBasisSamplesHTML(entries, basis) {
  const samples = previewImportPriceBasis(entries, basis);
  if (!samples.length) {
    return '<p class="form-hint">בקובץ הזה אין אריזות מעל קילו, ולכן שתי האפשרויות נותנות אותה תוצאה.</p>';
  }
  return `
    <ul class="import-supplier-preview">
      ${samples.map((s) => `
        <li><strong>${escapeHtml(s.materialName)}</strong> · אריזה ${formatWeightGrams(s.packageWeightGrams)} · ${formatMoney(s.packagePrice)} לאריזה · <strong>${formatMoney(s.pricePerKg)}/ק"ג</strong></li>`).join('')}
    </ul>`;
}

function openImportPreview(container, parsed, categories, defaultCatId, fileName = '') {
  const { entries, format, sheets } = parsed;
  const preview = entries.slice(0, 12);
  const uniqueMaterials = new Set(entries.map((e) => e.materialName)).size;
  const uniqueSuppliers = new Set(entries.map((e) => e.supplierName)).size;
  const analysis = analyzeImportPriceBasis(entries);
  const detectedBasis = analysis.basis;
  const confidenceLabel = analysis.confidence === 'high'
    ? 'ביטחון גבוה בניחוש'
    : analysis.confidence === 'medium'
      ? 'ניחוש גבולי — בדוק את המחיר לק״ג'
      : 'מעט דגימות — בחר ידנית אם צריך';
  const sheetsBlock = format === 'supplier_sheets' && sheets?.length
    ? `<p class="form-hint" style="margin-top:8px">גיליונות (${sheets.length}): ${sheets.map((s) => `${escapeHtml(s.name)} (${s.entries})`).join(' · ')}</p>`
    : '';

  const renderReviewList = (basis) => {
    const flagged = flagImportEntriesForReview(entries, basis).slice(0, 20);
    if (!flagged.length) {
      return '<p class="form-hint" style="margin-top:8px">✓ אין שורות חשודות לבדיקה לפי הכללים הנוכחיים</p>';
    }
    return `
      <div class="import-review-list" style="margin-top:10px">
        <p class="form-hint" style="margin:0 0 6px"><strong>לבדיקה (${flagged.length}${flagImportEntriesForReview(entries, basis).length > 20 ? '+' : ''})</strong> — שורות חריגות או בלי משקל אריזה:</p>
        <ul class="import-supplier-preview">
          ${flagged.map((f) => `
            <li>
              <strong>${escapeHtml(f.materialName)}</strong>
              ${f.supplierName ? ` · ${escapeHtml(f.supplierName)}` : ''}
              · ${formatMoney(f.price)}
              ${f.packageWeightGrams ? ` · ${formatWeightGrams(f.packageWeightGrams)}` : ''}
              <br><span class="form-hint">${escapeHtml(f.reasons.join(' · '))}</span>
            </li>`).join('')}
        </ul>
      </div>`;
  };

  openModal({
    title: `ייבוא ${entries.length} רשומות · ${importFormatLabel(format)}`,
    bodyHTML: `
      <p class="form-hint">${uniqueMaterials} חומרים · ${uniqueSuppliers} ספקים · ייווצרו/יעודכנו מחירים והיסטוריה</p>
      ${sheetsBlock}
      <div class="form-group">
        <label>עמודת המחיר בקובץ</label>
        <select id="import-price-basis">
          <option value="${PRICE_BASIS_PACKAGE}"${detectedBasis === PRICE_BASIS_PACKAGE ? ' selected' : ''}>מחיר לאריזה שלמה</option>
          <option value="${PRICE_BASIS_PER_KG}"${detectedBasis === PRICE_BASIS_PER_KG ? ' selected' : ''}>מחיר לק"ג</option>
        </select>
        <p class="form-hint">${escapeHtml(confidenceLabel)}. בדוק שהמחיר לק"ג למטה נראה הגיוני — בחירה שגויה מכפילה או מחלקת את עלות המתכונים במשקל האריזה.</p>
      </div>
      <div id="import-price-basis-samples">${renderPriceBasisSamplesHTML(entries, detectedBasis)}</div>
      <div id="import-review-host">${renderReviewList(detectedBasis)}</div>
      <div class="form-group">
        <label>קטגוריית ברירת מחדל לספקים חדשים</label>
        <select id="import-sup-cat">
          ${categories.map((c) => `<option value="${c.id}"${String(c.id) === String(defaultCatId) ? ' selected' : ''}>${escapeHtml(c.name)}</option>`).join('')}
        </select>
      </div>
      <ul class="import-supplier-preview">
        ${preview.map((e) => `
          <li><strong>${escapeHtml(e.materialName)}</strong> · ${escapeHtml(e.supplierName)} · ${formatMoney(e.price || 0)}${e.effectiveDate ? ` · ${formatDate(e.effectiveDate)}` : ''}</li>`).join('')}
        ${entries.length > preview.length ? `<li class="form-hint">+ עוד ${entries.length - preview.length}...</li>` : ''}
      </ul>
      <p class="form-hint" id="import-existing-hint" style="margin-top:10px">בודק התאמה לחומרים קיימים...</p>
      <p class="form-hint" style="margin-top:10px">אחרי הייבוא תוכל לבטל דרך «בטל ייבוא» — בלי לפגוע במתכונים.</p>`,
    footerHTML: `<button class="btn btn-secondary modal-cancel">ביטול</button><button class="btn btn-primary" id="confirm-sup-import">ייבוא ✓</button>`,
  });
  document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);
  getRawMaterials().then((materials) => {
    const hint = document.getElementById('import-existing-hint');
    if (!hint) return;
    let known = 0;
    for (const entry of entries) {
      const key = normalizeMaterialKey(entry.materialName);
      if (!key) continue;
      const hit = materials.some((m) => (
        normalizeMaterialKey(m.name) === key
        || getMaterialSynonyms(m).some((s) => normalizeMaterialKey(s) === key)
      ));
      if (hit) known += 1;
    }
    hint.textContent = known
      ? `${known} שורות כבר תואמות חומר או מילה נרדפת. אצל אותו ספק יעודכן המחיר בלי כרטיס חדש. ספק אחר יישאר שורה תחת אותה כותרת.`
      : 'לא נמצאה התאמה לשמות קיימים. שמות חדשים ייפתחו כשורות חדשות.';
  }).catch(() => {});
  document.getElementById('import-price-basis')?.addEventListener('change', (e) => {
    const basis = e.target.value;
    const host = document.getElementById('import-price-basis-samples');
    if (host) host.innerHTML = renderPriceBasisSamplesHTML(entries, basis);
    const review = document.getElementById('import-review-host');
    if (review) review.innerHTML = renderReviewList(basis);
  });
  document.getElementById('confirm-sup-import')?.addEventListener('click', async () => {
    try {
      const catId = readId(document.getElementById('import-sup-cat')?.value);
      const basis = document.getElementById('import-price-basis')?.value || PRICE_BASIS_PACKAGE;
      const { stats } = await importSupplierExcelEntries(applyImportPriceBasis(entries, basis), {
        defaultCategoryId: catId,
        fileHint: fileName || '',
      });
      closeModal();
      showToast(`יובאו: ${stats.suppliersAdded} ספקים · ${stats.materialsAdded} חומרים · ${stats.priceEntries} מחירים ✓`);
      requestAutoBackupNow().catch(() => {});
      renderSuppliers(container);
    } catch (e) {
      showToast(e.message || 'שגיאה');
    }
  });
}

/* ── חוסרים ── */

async function renderShortagesTab(body, container) {
  const [grouped, suppliers, materials] = await Promise.all([
    getSupplierShortagesGrouped(),
    getSuppliers(),
    getRawMaterials(),
  ]);
  const supMap = indexById(suppliers);
  const totalItems = grouped.reduce((n, g) => n + g.items.length, 0);
  const openItems = grouped.reduce((n, g) => n + g.items.filter((i) => !i.done).length, 0);
  const waText = formatSupplierShortagesText(grouped);

  const materialOptions = materials
    .slice()
    .sort((a, b) => a.name.localeCompare(b.name, 'he'))
    .map((m) => {
      const supName = m.supplierId ? mapGetById(supMap, m.supplierId) : '';
      const suffix = supName ? ` · ${supName}` : '';
      return `<option value="${m.id}" data-unit="${escapeHtml(m.unit || '')}">${escapeHtml(m.name)}${escapeHtml(suffix)}</option>`;
    })
    .join('');

  body.innerHTML = `
    <div class="card">
      <div class="card-title">הוסף חוסר</div>
      <button type="button" class="btn btn-secondary btn-sm" id="shortage-scan-barcode" style="width:100%;margin-bottom:12px">
        📷 סרוק ברקוד — בחירת חומר / קבלה
      </button>
      <div class="form-group">
        <label for="shortage-supplier">ספק</label>
        <select id="shortage-supplier">
          <option value="">בחר ספק...</option>
          ${suppliers.map((s) => `<option value="${s.id}">${escapeHtml(s.name)}</option>`).join('')}
        </select>
      </div>
      <div class="form-group">
        <label for="shortage-material">חומר מהמחסן (אופציונלי)</label>
        <select id="shortage-material">
          <option value="">— הזן שם ידנית למטה —</option>
          ${materialOptions}
        </select>
      </div>
      <div class="form-group">
        <label for="shortage-name">שם חומר (אם לא נבחר מהמחסן)</label>
        <input type="text" id="shortage-name" placeholder="למשל: קמח מספר 1">
      </div>
      <div class="filter-row">
        <div class="form-group" style="flex:1;margin-bottom:0">
          <label for="shortage-qty">כמות להזמנה</label>
          <input type="number" id="shortage-qty" min="0.001" step="0.001" inputmode="decimal" placeholder="אופציונלי">
        </div>
        <div class="form-group" style="flex:1;margin-bottom:0">
          <label for="shortage-unit">יחידה</label>
          <input type="text" id="shortage-unit" placeholder="ק&quot;ג, יח', ...">
        </div>
      </div>
      <div class="form-group">
        <label for="shortage-notes">הערה (אופציונלי)</label>
        <input type="text" id="shortage-notes" placeholder="למשל: דחוף / מותג מסוים">
      </div>
      <button type="button" class="btn btn-primary btn-sm" id="shortage-add-btn" style="width:100%">+ הוסף לרשימה</button>
    </div>

    <div class="card">
      <div class="card-title">רשימת חוסרים (${openItems} פתוחים · ${totalItems} סה"כ)</div>
      ${grouped.length === 0
    ? '<p class="form-hint">אין חוסרים — הוסף למעלה</p>'
    : grouped.map(({ supplier, items }) => `
        <div class="shortage-supplier-block order-category-block">
          <h3 class="order-category-title shortage-supplier-title">${escapeHtml(supplier?.name || 'ספק')}</h3>
          <ul class="shortage-items-list">
            ${items.map((item) => `
              <li class="shortage-item${item.done ? ' is-done' : ''}" data-id="${item.id}">
                <label class="shortage-item-check">
                  <input type="checkbox" class="shortage-done-cb" data-id="${item.id}" ${item.done ? 'checked' : ''}>
                </label>
                <div class="shortage-item-body">
                  <strong class="shortage-item-name">${escapeHtml(item.displayName)}</strong>
                  ${item.notes ? `<span class="shortage-item-notes">${escapeHtml(item.notes)}</span>` : ''}
                </div>
                <label class="shortage-qty-edit">
                  <input type="number" class="shortage-qty-input" data-id="${item.id}" min="0.001" step="0.001" inputmode="decimal"
                    value="${item.orderQuantity ?? ''}" placeholder="כמות" aria-label="כמות הזמנה">
                  <input type="text" class="shortage-unit-input" data-id="${item.id}" value="${escapeHtml(item.unit || '')}" placeholder="יח'" aria-label="יחידה">
                </label>
                ${!item.done && item.rawMaterialId ? `<button type="button" class="btn btn-secondary btn-sm shortage-receive-btn" data-id="${item.id}"
                    data-raw-material-id="${item.rawMaterialId}" data-qty="${item.orderQuantity ?? ''}" data-unit="${escapeHtml(item.unit || '')}"
                    data-name="${escapeHtml(item.displayName || '')}" title="קבל למלאי">📦 קבל</button>` : ''}
                <button type="button" class="btn btn-danger btn-sm btn-icon shortage-del-btn" data-id="${item.id}" title="הסר">🗑</button>
              </li>`).join('')}
          </ul>
        </div>`).join('')}
      <textarea id="shortage-wa-text" class="wa-order-text" rows="8" readonly style="margin-top:12px">${escapeHtml(waText)}</textarea>
      <div class="filter-row" style="margin-top:8px;flex-wrap:wrap;gap:8px">
        <button type="button" class="btn btn-primary btn-sm" id="copy-shortage-wa" style="flex:1">📋 העתק לוואטסאפ</button>
        <button type="button" class="btn btn-secondary btn-sm" id="receive-open-shortages">📦 קבל פתוחים למלאי</button>
        <button type="button" class="btn btn-secondary btn-sm" id="clear-done-shortages">נקה שהושלמו</button>
      </div>
    </div>`;

  document.getElementById('shortage-material')?.addEventListener('change', (e) => {
    const opt = e.target.selectedOptions[0];
    const unit = opt?.dataset?.unit || '';
    if (unit) document.getElementById('shortage-unit').value = unit;
    if (opt?.value) document.getElementById('shortage-name').value = '';
  });

  document.getElementById('shortage-scan-barcode')?.addEventListener('click', () => {
    openBarcodeScanner({
      onDecode: async (code) => {
        try {
          const matches = await findRawMaterialsByBarcode(code);
          if (!matches.length) {
            showToast('לא נמצא חומר עם הברקוד הזה');
            return;
          }
          const mat = matches[0];
          const openFlat = grouped.flatMap((g) => g.items.filter((i) => !i.done));
          const matchShortage = openFlat.find((i) => Number(i.rawMaterialId) === Number(mat.id));
          if (matchShortage) {
            const receiveBtn = body.querySelector(`.shortage-receive-btn[data-id="${matchShortage.id}"]`);
            if (receiveBtn) {
              showToast(`נמצא בחוסרים: ${mat.name}`);
              receiveBtn.click();
              return;
            }
          }
          const matSelect = document.getElementById('shortage-material');
          if (matSelect) matSelect.value = String(mat.id);
          if (mat.supplierId) {
            const supSel = document.getElementById('shortage-supplier');
            if (supSel) supSel.value = String(mat.supplierId);
          }
          if (mat.unit) document.getElementById('shortage-unit').value = mat.unit;
          document.getElementById('shortage-name').value = '';
          showToast(`נבחר: ${mat.name} — אפשר להוסיף לחוסרים`);
        } catch (err) {
          showToast(err.message || 'שגיאה בסריקה');
        }
      },
    });
  });

  document.getElementById('shortage-add-btn')?.addEventListener('click', async () => {
    const supplierId = document.getElementById('shortage-supplier')?.value;
    const rawMaterialId = document.getElementById('shortage-material')?.value || null;
    const name = document.getElementById('shortage-name')?.value?.trim();
    const orderQuantity = document.getElementById('shortage-qty')?.value;
    const unit = document.getElementById('shortage-unit')?.value?.trim();
    const notes = document.getElementById('shortage-notes')?.value?.trim();
    try {
      await addSupplierShortage({
        supplierId, rawMaterialId, name, orderQuantity, unit, notes,
      });
      requestAutoBackupNow().catch(() => {});
      showToast('נוסף ✓');
      renderSuppliers(container);
    } catch (err) {
      showToast(err.message || 'שגיאה');
    }
  });

  body.querySelectorAll('.shortage-done-cb').forEach((cb) => {
    cb.addEventListener('change', async () => {
      try {
        await updateSupplierShortage(cb.dataset.id, { done: cb.checked });
        requestAutoBackupNow().catch(() => {});
        renderSuppliers(container);
      } catch (err) {
        showToast(err.message || 'שגיאה');
      }
    });
  });

  const saveShortageField = async (id, patch) => {
    try {
      await updateSupplierShortage(id, patch);
      requestAutoBackupNow().catch(() => {});
      showToast('עודכן ✓');
    } catch (err) {
      showToast(err.message || 'שגיאה');
    }
  };

  body.querySelectorAll('.shortage-qty-input').forEach((input) => {
    input.addEventListener('change', () => saveShortageField(input.dataset.id, { orderQuantity: input.value }));
  });
  body.querySelectorAll('.shortage-unit-input').forEach((input) => {
    input.addEventListener('change', () => saveShortageField(input.dataset.id, { unit: input.value }));
  });

  body.querySelectorAll('.shortage-del-btn').forEach((btn) => {
    btn.addEventListener('click', () => deleteWithUndo({
      text: btn.closest('.shortage-item')?.querySelector('.shortage-item-name')?.textContent || 'פריט',
      row: `.shortage-item[data-id="${btn.dataset.id}"]`,
      commit: async () => {
        await deleteSupplierShortage(btn.dataset.id);
        requestAutoBackupNow().catch(() => {});
      },
      refresh: () => renderSuppliers(container),
    }));
  });

  body.querySelectorAll('.shortage-receive-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const { renderLotPickerFieldHTML, bindLotPickerFields } = await import('../lot-picker.js?v=737');
      openModal({
        title: `קבלה למלאי — ${btn.dataset.name || ''}`,
        bodyHTML: `
          <div class="form-group">
            <label for="receive-lot-qty">כמות</label>
            <input type="number" id="receive-lot-qty" min="0.001" step="0.001" inputmode="decimal" value="${escapeHtml(btn.dataset.qty || '')}">
          </div>
          <div class="form-group">
            <label for="receive-lot-number">מספר מנה (אופציונלי)</label>
            ${renderLotPickerFieldHTML({
    inputHtml: '<input type="text" id="receive-lot-number" placeholder="מספר על האריזה">',
  })}
          </div>`,
        footerHTML: `
          <button class="btn btn-secondary modal-cancel">ביטול</button>
          <button class="btn btn-primary" id="receive-lot-save">קבל למלאי</button>`,
      });
      document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);
      bindLotPickerFields(document.getElementById('modal-body'));
      document.getElementById('receive-lot-save')?.addEventListener('click', async () => {
        try {
          const { receiveShortageToInventory } = await import('../inventory-db.js?v=737');
          const qty = document.getElementById('receive-lot-qty')?.value;
          const packagingBatchNumber = document.getElementById('receive-lot-number')?.value?.trim();
          const result = await receiveShortageToInventory(btn.dataset.id, { qty, packagingBatchNumber });
          requestAutoBackupNow().catch(() => {});
          closeModal();
          showToast(`נקלט למלאי: ${result.qty}${result.unit ? ` ${result.unit}` : ''}`);
          renderSuppliers(container);
        } catch (err) {
          showToast(err.message || 'שגיאה בקבלה');
        }
      });
    });
  });

  document.getElementById('receive-open-shortages')?.addEventListener('click', async () => {
    if (!confirm('לקבל למלאי את כל החוסרים הפתוחים שיש להם חומר וכמות?')) return;
    try {
      const { receiveOpenShortagesToInventory } = await import('../inventory-db.js?v=737');
      const { ok, skipped } = await receiveOpenShortagesToInventory();
      requestAutoBackupNow().catch(() => {});
      showToast(skipped ? `נקלטו ${ok}, דולגו ${skipped}` : `נקלטו ${ok} למלאי`);
      renderSuppliers(container);
    } catch (err) {
      showToast(err.message || 'שגיאה');
    }
  });

  document.getElementById('copy-shortage-wa')?.addEventListener('click', async () => {
    const ta = document.getElementById('shortage-wa-text');
    try {
      await navigator.clipboard.writeText(ta.value);
      showToast('הועתק ✓');
    } catch {
      ta.select();
      document.execCommand('copy');
      showToast('הועתק ✓');
    }
  });

  document.getElementById('clear-done-shortages')?.addEventListener('click', async () => {
    try {
      const n = await clearDoneSupplierShortages();
      requestAutoBackupNow().catch(() => {});
      showToast(n ? `${n} הוסרו ✓` : 'אין פריטים שהושלמו');
      renderSuppliers(container);
    } catch (err) {
      showToast(err.message || 'שגיאה');
    }
  });
}

/* ── הזמנה ── */

function orderUsageRange(period, dateIso) {
  const day = dateIso || todayISO();
  if (period === 'month') {
    const iso = day.slice(0, 7);
    const [year, month] = iso.split('-').map(Number);
    const last = new Date(year, month, 0).getDate();
    return {
      from: `${iso}-01`,
      to: `${iso}-${String(last).padStart(2, '0')}`,
      label: monthLabel(year, month),
    };
  }
  const start = weekStartISO(day);
  const end = addDaysISO(start, 6);
  return {
    from: start,
    to: end,
    label: `${formatDate(start)} – ${formatDate(end)}`,
  };
}

function orderUsageCellValues(row, stockQty) {
  const weight = formatMaterialUsageQty(row.totalQty, row.unitKind)
    || (row.totalQty != null ? `${formatDecimal(row.totalQty)}` : '—');
  const packSize = row.packKg != null
    ? `${formatDecimal(row.packKg)} ק"ג`
    : 'לא הוגדר';
  const packUnits = row.packUnits != null
    ? `${formatDecimal(row.packUnits)} יח'`
    : '—';
  const cost = row.estimatedCost != null ? formatMoney(row.estimatedCost) : '—';
  const stock = stockQty != null
    ? (row.unitKind === 'l' ? `${formatDecimal(stockQty)} ל'` : (formatKgWeight(stockQty) || `${formatDecimal(stockQty)}`))
    : '—';
  const supplier = `${row.defaultSupplierId ? '★ ' : ''}${row.defaultSupplierName || 'ללא ספק'}`;
  return { weight, packSize, packUnits, cost, stock, supplier };
}

function renderOrderUsageTableRow(row, stockQty) {
  const cells = orderUsageCellValues(row, stockQty);
  const matId = Number(row.defaultMaterialId || row.rawMaterialId) || 0;
  const name = escapeHtml(row.name || '—');
  return `
    <tr ${matId ? `class="order-usage-row is-openable" data-order-material-id="${matId}" tabindex="0"` : ''}>
      <th scope="row">${matId
    ? `<button type="button" class="order-usage-open-mat">${name}</button>`
    : name}</th>
      <td class="order-usage-num">${escapeHtml(cells.weight)}</td>
      <td class="order-usage-num">${escapeHtml(cells.packUnits)}</td>
      <td>${escapeHtml(cells.supplier)}</td>
      <td class="order-usage-num">${escapeHtml(cells.packSize)}</td>
      <td class="order-usage-num">${escapeHtml(cells.cost)}</td>
      <td class="order-usage-num">${escapeHtml(cells.stock)}</td>
    </tr>`;
}

function getOrderWhatsAppDefault() {
  try {
    return JSON.parse(localStorage.getItem(ORDER_WA_DEFAULT_KEY) || 'null');
  } catch {
    return null;
  }
}

function setOrderWhatsAppDefault(contact) {
  try {
    if (!contact) localStorage.removeItem(ORDER_WA_DEFAULT_KEY);
    else localStorage.setItem(ORDER_WA_DEFAULT_KEY, JSON.stringify(contact));
  } catch { /* ignore */ }
}

function pickSuggestedOrderContact(contacts, supplierFilter) {
  const saved = getOrderWhatsAppDefault();
  const bySupplier = (id) => contacts.find((c) => Number(c.supplierId) === Number(id));
  if (supplierFilter) {
    const filtered = bySupplier(supplierFilter);
    if (filtered) return filtered;
  }
  if (saved?.supplierId) {
    const match = bySupplier(saved.supplierId);
    if (match) return match;
  }
  if (saved?.normalized) {
    const match = contacts.find((c) => c.normalized === saved.normalized);
    if (match) return match;
  }
  return null;
}

async function copyOrderWhatsAppText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.getElementById('wa-order-text');
      if (!ta) return false;
      ta.hidden = false;
      ta.select();
      document.execCommand('copy');
      ta.hidden = true;
      return true;
    } catch {
      return false;
    }
  }
}

function openWhatsAppUrl(url) {
  const a = document.createElement('a');
  a.href = url;
  a.target = '_blank';
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
}

function rowsForWhatsAppContact(rows, contact) {
  if (!contact?.supplierId) return rows;
  const id = Number(contact.supplierId);
  return (rows || []).filter((row) => Number(row.defaultSupplierId) === id
    || (row.supplierIds || []).includes(id));
}

function buildOrderWhatsAppText(rows, { period, periodLabel } = {}) {
  return formatWhatsAppUsageOrderText({
    periodLabel,
    rows,
    greeting: period,
  });
}

async function sendOrderWhatsApp(contact, { rows, period, periodLabel, saveDefault = false } = {}) {
  const sendRows = rowsForWhatsAppContact(rows, contact);
  const text = buildOrderWhatsAppText(sendRows, { period, periodLabel });
  if (saveDefault && contact) setOrderWhatsAppDefault(contact);
  await copyOrderWhatsAppText(text);
  openWhatsAppUrl(buildWhatsAppSendUrl(contact?.normalized || contact?.phone || '', text));
  showToast(contact?.name ? `נפתח וואטסאפ ל${contact.name}` : 'נפתח וואטסאפ לבחירת איש קשר');
}

function openOrderWhatsAppPicker({ rows, period, periodLabel, contacts, suggested }) {
  const visibleText = buildOrderWhatsAppText(rows, { period, periodLabel });
  const suggestedId = suggested?.supplierId ? String(suggested.supplierId) : '';
  const contactButtons = contacts.length
    ? contacts.map((c) => {
      const count = rowsForWhatsAppContact(rows, c).length;
      return `
        <button type="button" class="order-wa-contact ${String(c.supplierId) === suggestedId ? 'is-suggested' : ''}"
          data-wa-supplier="${c.supplierId || ''}" data-wa-phone="${escapeHtml(c.normalized)}">
          <span class="order-wa-contact-name">${escapeHtml(c.name)}${String(c.supplierId) === suggestedId ? ' · מומלץ' : ''}</span>
          <span class="order-wa-contact-phone">${escapeHtml(c.phone)}${count ? ` · ${count} פריטים` : ''}</span>
        </button>`;
    }).join('')
    : '<p class="form-hint">אין לספקים מספר וואטסאפ — הוסיפו בעריכת ספק, או בחרו איש קשר ידנית.</p>';

  openModal({
    title: 'שליחה בוואטסאפ',
    bodyHTML: `
      <p class="form-hint" style="margin-bottom:10px">בחרו למי לשלוח. לספק יישלחו רק החומרים שלו. אפשר גם לבחור איש קשר ידנית בוואטסאפ.</p>
      ${suggested ? `
        <button type="button" class="btn btn-primary" id="order-wa-suggested" style="width:100%;margin-bottom:10px">
          ${WHATSAPP_ICON_SVG} שלח ל${escapeHtml(suggested.name)}
        </button>` : ''}
      <div class="order-wa-contact-list">${contactButtons}</div>
      <p class="form-hint" style="margin-top:10px">לחיצה על ספק שומרת אותו כברירת מחדל להזמנות הבאות.</p>`,
    footerHTML: `
      <button type="button" class="btn btn-secondary" id="order-wa-manual">בחירה ידנית</button>
      <button type="button" class="btn btn-secondary" id="order-wa-copy">העתק הודעה</button>
      <button type="button" class="btn btn-secondary modal-cancel">סגור</button>`,
  });

  const payload = { rows, period, periodLabel };
  document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);
  document.getElementById('order-wa-suggested')?.addEventListener('click', async () => {
    closeModal();
    await sendOrderWhatsApp(suggested, { ...payload, saveDefault: true });
  });
  document.getElementById('order-wa-manual')?.addEventListener('click', async () => {
    closeModal();
    await sendOrderWhatsApp(null, payload);
  });
  document.getElementById('order-wa-copy')?.addEventListener('click', async () => {
    const ok = await copyOrderWhatsAppText(visibleText);
    showToast(ok ? 'ההודעה הועתקה ✓' : 'לא ניתן להעתיק');
  });
  document.querySelectorAll('[data-wa-phone]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const contact = contacts.find((c) => String(c.supplierId) === String(btn.dataset.waSupplier))
        || { name: btn.querySelector('.order-wa-contact-name')?.textContent, normalized: btn.dataset.waPhone };
      closeModal();
      await sendOrderWhatsApp(contact, { ...payload, saveDefault: true });
    });
  });
}

async function renderOrderTab(body, container) {
  const period = container.dataset.orderPeriod === 'month' ? 'month' : 'week';
  const dateValue = container.dataset.orderDate || todayISO();
  const supplierFilter = container.dataset.orderSupplier || '';
  const range = orderUsageRange(period, dateValue);
  const reminder = await getOrderReminderInfo();
  const reminderDay = getOrderReminderWeekday();
  const weekdayOptions = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת']
    .map((label, i) => `<option value="${i}"${i === reminderDay ? ' selected' : ''}>${label}</option>`)
    .join('');

  const [usage, materials, suppliers] = await Promise.all([
    computeHomeMaterialUsage({ from: range.from, to: range.to }),
    getRawMaterials(),
    getSuppliers(),
  ]);
  let balances = [];
  try {
    const inv = await import('../inventory-db.js?v=737');
    balances = await inv.getInventoryBalances();
  } catch {
    balances = [];
  }
  const balanceByMat = new Map(
    (balances || []).map((b) => [Number(b.rawMaterialId), Number(b.qtyOnHand) || 0]),
  );

  const rows = buildSupplierUsageOrderRows(usage.items || [], { materials, suppliers });
  const filtered = supplierFilter
    ? rows.filter((row) => Number(row.defaultSupplierId) === Number(supplierFilter)
      || (row.supplierIds || []).includes(Number(supplierFilter)))
    : rows;

  const stockOf = (row) => {
    const ids = row.offerIds?.length ? row.offerIds : (row.defaultMaterialId ? [row.defaultMaterialId] : []);
    let total = 0;
    let found = false;
    for (const id of ids) {
      if (balanceByMat.has(Number(id))) {
        total += balanceByMat.get(Number(id)) || 0;
        found = true;
      }
    }
    return found ? total : null;
  };

  const totalKg = filtered
    .filter((r) => r.unitKind !== 'l')
    .reduce((s, r) => s + (Number(r.totalQty) || 0), 0);
  const totalPacks = filtered.reduce((s, r) => s + (Number(r.packUnits) || 0), 0);
  const totalCost = filtered.reduce((s, r) => s + (Number(r.estimatedCost) || 0), 0);
  const missingPack = filtered.filter((r) => r.packUnits == null).length;
  const waText = formatWhatsAppUsageOrderText({
    periodLabel: range.label,
    rows: filtered,
    greeting: period,
  });
  const waContacts = listSupplierWhatsAppContacts(suppliers);
  const suggestedContact = pickSuggestedOrderContact(waContacts, supplierFilter);
  const supplierOptions = suppliers
    .slice()
    .sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'he'))
    .map((s) => `<option value="${s.id}"${String(s.id) === String(supplierFilter) ? ' selected' : ''}>${escapeHtml(s.name)}</option>`)
    .join('');

  const dateInput = period === 'month'
    ? wrapDateInputWithToday(`<input type="month" id="order-usage-date" value="${dateValue.slice(0, 7)}">`)
    : wrapDateInputWithToday(`<input type="date" id="order-usage-date" value="${weekStartISO(dateValue)}">`);

  body.innerHTML = `
    ${renderOrderReminderBannerHTML(reminder)}
    <div class="card order-usage-filter-card">
      <div class="card-title">שימוש בחומרי גלם</div>
      <p class="form-hint" style="margin-bottom:10px">לפי המנות שתועדו בתזרים × כמויות המתכון</p>
      <div class="tabs home-view-tabs order-usage-period-tabs">
        <button type="button" class="tab ${period === 'week' ? 'active' : ''}" data-order-period="week">שבוע</button>
        <button type="button" class="tab ${period === 'month' ? 'active' : ''}" data-order-period="month">חודש</button>
      </div>
      <div class="form-group">
        <label for="order-usage-date">${period === 'month' ? 'חודש' : 'שבוע (תחילת שבוע)'}</label>
        ${dateInput}
      </div>
      <div class="form-group" style="margin-bottom:0">
        <label for="order-usage-supplier">סינון לפי ספק</label>
        <select id="order-usage-supplier">
          <option value="">כל הספקים</option>
          ${supplierOptions}
        </select>
      </div>
    </div>

    <div class="card order-usage-summary-card">
      <div class="order-usage-summary">
        <div><span>חומרים</span><strong>${filtered.length}</strong></div>
        <div><span>סה"כ משקל</span><strong>${escapeHtml(formatKgWeight(totalKg) || '—')}</strong></div>
        <div><span>סה"כ יח' אריזה</span><strong>${totalPacks ? formatDecimal(totalPacks) : '—'}</strong></div>
        <div><span>עלות משוערת</span><strong>${totalCost ? formatMoney(totalCost) : '—'}</strong></div>
      </div>
      <p class="form-hint" style="margin:10px 0 0">${escapeHtml(range.label)}${missingPack ? ` · ל-${missingPack} חומרים אין כמות אריזה` : ''}</p>
    </div>

    <div class="card order-usage-table-card">
      <div class="order-usage-table-toolbar">
        <div class="card-title" style="margin:0">רשימת הזמנה</div>
        <button type="button" class="order-wa-btn" id="order-wa-send" aria-label="שלח בוואטסאפ" title="שלח בוואטסאפ" ${filtered.length ? '' : 'disabled'}>
          ${WHATSAPP_ICON_SVG}
        </button>
      </div>
      ${filtered.length === 0
    ? `<p class="form-hint" style="text-align:center;padding:12px 0 0">
        ${rows.length ? 'אין חומרים לספק שנבחר' : 'אין שימוש מתועד בתקופה זו — תעד מנות בתזרים'}
      </p>`
    : `<div class="order-usage-table-wrap">
        <table class="order-usage-table">
          <thead>
            <tr>
              <th>חומר גלם</th>
              <th>משקל</th>
              <th>יח' אריזה</th>
              <th>ספק ברירת מחדל</th>
              <th>אריזה</th>
              <th>עלות משוערת</th>
              <th>מלאי</th>
            </tr>
          </thead>
          <tbody>
            ${filtered.map((row) => renderOrderUsageTableRow(row, stockOf(row))).join('')}
          </tbody>
          <tfoot>
            <tr>
              <th>סה"כ</th>
              <td>${escapeHtml(formatKgWeight(totalKg) || '—')}</td>
              <td>${totalPacks ? formatDecimal(totalPacks) : '—'}</td>
              <td></td>
              <td></td>
              <td>${totalCost ? formatMoney(totalCost) : '—'}</td>
              <td></td>
            </tr>
          </tfoot>
        </table>
      </div>
      <p class="form-hint order-usage-table-hint">לחצו על חומר גלם כדי לפתוח ולערוך אותו · החליקו הצידה לכל העמודות</p>`}
      <textarea id="wa-order-text" class="wa-order-text" rows="6" readonly hidden>${escapeHtml(waText)}</textarea>
    </div>

    <details class="order-usage-reminder-details">
      <summary>יום תזכורת בבית</summary>
      <div class="form-group" style="margin-top:10px;margin-bottom:0">
        <label for="order-reminder-day">יום תזכורת</label>
        <select id="order-reminder-day">${weekdayOptions}</select>
        <p class="form-hint">כרגע: ${orderReminderWeekdayLabel(reminderDay)}. מופיע ביום שנבחר וביום שאחריו אם יש שימוש השבוע.</p>
      </div>
    </details>`;

  bindTodayDateButtons(body);

  body.querySelectorAll('[data-order-period]').forEach((btn) => {
    btn.addEventListener('click', () => {
      container.dataset.orderPeriod = btn.dataset.orderPeriod;
      renderSuppliers(container);
    });
  });

  document.getElementById('order-usage-date')?.addEventListener('change', (e) => {
    const val = e.target.value;
    container.dataset.orderDate = val.length === 7 ? `${val}-01` : val;
    renderSuppliers(container);
  });

  document.getElementById('order-usage-supplier')?.addEventListener('change', (e) => {
    container.dataset.orderSupplier = e.target.value || '';
    renderSuppliers(container);
  });

  document.getElementById('order-reminder-day')?.addEventListener('change', (e) => {
    setOrderReminderWeekday(e.target.value);
    showToast(`יום תזכורת: ${orderReminderWeekdayLabel(Number(e.target.value))}`);
  });

  body.querySelector('[data-order-reminder-dismiss]')?.addEventListener('click', () => {
    dismissOrderReminderForCurrentWeek();
    document.getElementById('order-reminder-banner')?.remove();
  });
  body.querySelector('[data-order-reminder-go]')?.addEventListener('click', () => {
    document.querySelector('.order-usage-table-card, .order-usage-summary-card')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  body.querySelectorAll('.order-usage-row[data-order-material-id]').forEach((row) => {
    const open = () => openMaterialDetailModal(container, readId(row.dataset.orderMaterialId));
    row.addEventListener('click', open);
    row.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        open();
      }
    });
  });

  document.getElementById('order-wa-send')?.addEventListener('click', () => {
    if (!filtered.length) {
      showToast('אין רשימה לשליחה');
      return;
    }
    openOrderWhatsAppPicker({
      rows: filtered,
      period,
      periodLabel: range.label,
      contacts: waContacts,
      suggested: suggestedContact,
    });
  });
}
