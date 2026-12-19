import {
  getCategories, getProducts, getEntriesForMonth, getEntriesForDate,
  getProductionTotals, getTarget, getEntriesInRange, getProcessLogsForDate,
  getProcessLogsForMonth, getEntriesForCategory, getCategoryGroups,
  getActiveProductionRuns, deleteProductionEntryFully, getSetting,
} from '../db.js?v=712';
import {
  pct, formatMoney, currentMonth, monthLabel,
  todayISO, formatDateHebrew, escapeHtml, formatDate, showToast, formatProductQuantity,
  todayDateButtonHTML, bindTodayDateButtons,
  formatPortionCount, formatDecimal,
} from '../utils.js?v=712';
import { renderProductionChart, renderCategoryPieChart, defaultColorForIndex } from '../chart.js?v=712';
import {
  buildProductMap, sumCategoryTotals, productProductionValue, mapGetById,
  compareReportProducts, productProductionCost, productCountsForProfit, productHasCost,
} from '../calc.js?v=712';
import { requestAutoBackupNow } from '../backup-service.js?v=712';
import { isProcessRun } from '../process-materials-math.js?v=712';
import { listExpiryNotices } from '../process-materials.js?v=712';
import {
  expiryCardHTML, groupOpenRuns, homeFold, openBatchesCardHTML, openFinishLotDialog, runCode,
} from './home-cards.js?v=712';
import { getCurrentUserRole } from '../auth.js?v=712';
import { canAdjustInventory } from '../permissions.js?v=712';
import {
  computeHomeMaterialUsage,
  formatMaterialUsageQty,
} from '../kitchen-db.js?v=712';
import {
  getOrderReminderInfo,
  renderOrderReminderBannerHTML,
  dismissOrderReminderForCurrentWeek,
} from '../order-reminder.js?v=712';
import { entriesWithLocalProducts } from '../sync/cloud-first.js?v=712';
import { inspectLocalCatalogHealth, formatCatalogDuplicateWarning } from '../data-health.js?v=712';
import { formatRestoreModeWarning } from '../sync/restore-lock.js?v=712';

/** שם לשורה: שם התזרים, ובמוצר גם המוצר / הקטגוריה אם הם לא כבר בשם. */
function homeRunTitle(run, catMap, productMap, groupMap) {
  const flow = String(run.flowName || '').trim();
  if (isProcessRun(run)) return flow || 'חומר בתהליך';
  let target = '';
  if (run.productId && productMap.get(run.productId)) target = productMap.get(run.productId).name;
  else if (run.scopeMode === 'group' && run.categoryGroupId) target = groupMap.get(run.categoryGroupId) || '';
  else {
    const ids = run.categoryIds?.length ? run.categoryIds : (run.categoryId ? [run.categoryId] : []);
    const names = ids.map((id) => catMap.get(id)).filter(Boolean);
    target = names.length > 1 ? `${names[0]} +${names.length - 1}` : (names[0] || '');
  }
  if (!flow || !target || flow.includes(target)) return flow || target || 'תזרים';
  return target.includes(flow) ? target : `${flow} · ${target}`;
}

/** חומרי גלם במחסן שהתוקף שלהם עבר או מתקרב + שמות ומק״טים */
async function loadStockExpiry(today) {
  const { findExpiringStockLots } = await import('../inventory-db.js?v=712');
  const { db } = await import('../db.js?v=712');
  if (!db.activeLots) return { stock: [], materialsById: new Map() };
  const [lots, materials] = await Promise.all([db.activeLots.toArray(), db.rawMaterials.toArray()]);
  return {
    stock: findExpiringStockLots(lots, today),
    materialsById: new Map(materials.map((m) => [Number(m.id), m])),
  };
}

/** יום הייצור האחרון לפני התאריך שמוצג (ליום בלי ייצור). */
async function lastProductionDayBefore(iso) {
  const { db } = await import('../db.js?v=712');
  const row = await db.productionEntries.where('date').below(iso).reverse()
    .filter((e) => !e.isWaste && Number(e.quantity) > 0).first();
  return row?.date || '';
}

/** מספרי האצוות של כל מוצר ברישומי התקופה. */
async function batchCodesByProduct(entries) {
  const { db } = await import('../db.js?v=712');
  const ids = [...new Set((entries || []).map((e) => Number(e.runId)).filter(Boolean))];
  const runs = new Map((await db.productionRuns.bulkGet(ids)).filter(Boolean).map((r) => [Number(r.id), runCode(r)]));
  const out = new Map();
  for (const e of entries || []) {
    const code = runs.get(Number(e.runId));
    if (!code) continue;
    const pid = Number(e.productId);
    if (!out.has(pid)) out.set(pid, new Set());
    out.get(pid).add(code);
  }
  return out;
}

function categoryChipStyle(color, id) {
  const c = color || defaultColorForIndex((Number(id) || 1) - 1);
  return `background:color-mix(in srgb, ${c} 14%, white);color:${c};border:1px solid color-mix(in srgb, ${c} 28%, transparent)`;
}

function parseMonthValue(value) {
  if (!value || !/^\d{4}-\d{2}$/.test(value)) {
    const { year, month } = currentMonth();
    return { year, month, iso: `${year}-${String(month).padStart(2, '0')}` };
  }
  const [year, month] = value.split('-').map(Number);
  return { year, month, iso: value };
}

function monthFromDay(dayIso) {
  return dayIso.slice(0, 7);
}

function monthKeyFromDate(iso) {
  return iso?.slice(0, 7) || '';
}

function addDays(iso, n) {
  const d = new Date(iso + 'T12:00:00');
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function monthEndIso(year, month) {
  const last = new Date(year, month, 0).getDate();
  return `${year}-${String(month).padStart(2, '0')}-${String(last).padStart(2, '0')}`;
}

function sortProductionEntries(entries, productMap, categories) {
  return (entries || []).slice().sort((a, b) => {
    const dateCmp = b.date.localeCompare(a.date);
    if (dateCmp !== 0) return dateCmp;
    const pa = mapGetById(productMap, a.productId);
    const pb = mapGetById(productMap, b.productId);
    return compareReportProducts(pa || {}, pb || {}, categories);
  });
}

function buildProductionEntriesListHTML(entries, productMap, categories, catMap, { showDelete = false } = {}) {
  const sorted = sortProductionEntries(entries, productMap, categories)
    .filter((entry) => mapGetById(productMap, entry.productId) || String(entry.productName || '').trim());
  if (sorted.length === 0) {
    return '<p class="report-empty">אין רישומי ייצור</p>';
  }

  let html = '';
  let lastMonth = '';
  let lastDate = '';

  for (const entry of sorted) {
    const product = mapGetById(productMap, entry.productId);
    const qty = product
      ? productProductionValue(product, { [Number(product.id)]: entry.quantity }).qty
      : (Number(entry.quantity) || 0);
    const value = product
      ? productProductionValue(product, { [Number(product.id)]: entry.quantity }).value
      : 0;
    const monthKey = monthKeyFromDate(entry.date);
    const catName = catMap.get(product?.categoryId) || entry.categoryName || '';

    if (monthKey !== lastMonth) {
      lastMonth = monthKey;
      lastDate = '';
      const [y, m] = monthKey.split('-').map(Number);
      html += `<div class="history-month-divider">${escapeHtml(monthLabel(y, m))}</div>`;
    }

    if (entry.date !== lastDate) {
      lastDate = entry.date;
      html += `<div class="history-date-label">${escapeHtml(formatDateHebrew(entry.date))}</div>`;
    }

    html += `
      <div class="list-item home-prod-entry" data-entry-id="${entry.id}">
        <div class="list-item-info">
          <div class="list-item-name">${escapeHtml(product?.name || entry.productName || 'מוצר')}</div>
          <div class="list-item-meta">
            ${catName ? `<span class="category-chip">${escapeHtml(catName)}</span> · ` : ''}
            ${formatDate(entry.date)} · ${product ? formatProductQuantity(product, qty) : qty} · ${formatMoney(value)}
          </div>
        </div>
        ${showDelete ? `
        <div class="list-item-actions">
          <button type="button" class="btn btn-danger btn-sm btn-icon home-prod-del" data-id="${entry.id}" title="מחק">🗑</button>
        </div>` : ''}
      </div>`;
  }

  const totalQty = sorted.reduce((s, e) => s + (Number(e.quantity) || 0), 0);
  const totalVal = sorted.reduce((s, e) => {
    const p = mapGetById(productMap, e.productId);
    return s + productProductionValue(p || {}, { [Number(p?.id)]: e.quantity }).value;
  }, 0);

  return `
    <p class="history-summary">
      סה"כ ${sorted.length} רישומים · ${formatDecimal(totalQty)} יח' · ${formatMoney(totalVal)}
    </p>
    ${html}`;
}

function bindProductionEntryDeletes(container, onDeleted) {
  container.querySelectorAll('.home-prod-del').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!confirm('למחוק את רישום הייצור?')) return;
      try {
        await deleteProductionEntryFully(Number(btn.dataset.id));
        requestAutoBackupNow().catch(() => {});
        showToast('נמחק');
        onDeleted();
      } catch (err) {
        showToast(err.message || 'שגיאה');
      }
    });
  });
}

function labelProductsForEntries(products, categories) {
  const names = new Map((categories || []).map((category) => [Number(category.id), category.name || '']));
  return (products || []).map((product) => ({
    ...product,
    categoryName: names.get(Number(product.categoryId)) || product.categoryName || '',
  }));
}

function linkHomeEntries(entries, products, categories) {
  return entriesWithLocalProducts(entries, labelProductsForEntries(products, categories));
}

function productsForHomeCards(allProducts, byProduct) {
  return (allProducts || []).filter((product) => {
    if (product?.active) return true;
    const qty = Number(byProduct?.[product.id] ?? byProduct?.[Number(product.id)] ?? 0);
    return qty > 0;
  });
}

async function pullProductionHistoryForHome() {
  try {
    const { ensureProductionHistoryPull, pullRecentProductionHistory } = await import('../supabase-sync.js?v=712');
    await ensureProductionHistoryPull();
    return await pullRecentProductionHistory({ notify: true, force: false });
  } catch (err) {
    console.warn('production history pull', err);
    return { applied: 0 };
  }
}

/** Cloud catch-up must not block first paint — a hung Supabase fetch froze the home screen. */
function scheduleHomeCloudRefresh(container) {
  if (!container || container.dataset.homeCloudRefresh === '1') return;
  container.dataset.homeCloudRefresh = '1';
  pullProductionHistoryForHome().finally(() => {
    delete container.dataset.homeCloudRefresh;
  });
}

async function renderHomeProductionList(container) {
  const today = todayISO();
  const { year: curY, month: curM } = currentMonth();
  const defaultMonth = `${curY}-${String(curM).padStart(2, '0')}`;

  const viewMode = container.dataset.homeViewMode || 'day';
  const selectedDay = container.dataset.homeDay || today;
  const selectedMonth = parseMonthValue(container.dataset.homeMonth || monthFromDay(selectedDay) || defaultMonth);
  const isDay = viewMode === 'day';
  const periodLabel = isDay
    ? formatDateHebrew(selectedDay)
    : monthLabel(selectedMonth.year, selectedMonth.month);

  const [categories, allProducts, entries] = await Promise.all([
    getCategories(),
    getProducts(),
    isDay
      ? getEntriesForDate(selectedDay)
      : getEntriesForMonth(selectedMonth.year, selectedMonth.month),
  ]);
  const linkedEntries = linkHomeEntries(entries, allProducts, categories);

  const productMap = buildProductMap(allProducts);
  const catMap = new Map(categories.map((c) => [c.id, c.name]));
  const listTitle = isDay ? `רשימת ייצור יומי · ${periodLabel}` : `רשימת ייצור חודשי · ${periodLabel}`;

  document.getElementById('page-title').textContent = isDay ? 'ייצור יומי' : 'ייצור חודשי';
  document.getElementById('page-subtitle').textContent = periodLabel;

  container.innerHTML = `
    <button type="button" class="btn btn-secondary btn-sm history-back-btn" id="home-prod-list-back">← חזרה לבית</button>
    <div class="card history-card">
      <div class="card-title">${listTitle}</div>
      <p class="form-hint" style="margin-bottom:12px">לחץ 🗑 למחיקת רישום — גם אם נוצר מתזרים יצור</p>
      ${buildProductionEntriesListHTML(linkedEntries, productMap, categories, catMap, { showDelete: true })}
    </div>`;

  document.getElementById('home-prod-list-back')?.addEventListener('click', () => {
    delete container.dataset.homeProductionList;
    renderHome(container);
  });

  bindProductionEntryDeletes(container, () => renderHomeProductionList(container));
}

function buildCategoryHistoryHTML(entries, productMap, categories, category, catMap) {
  const filtered = entries.filter((e) => {
    const p = mapGetById(productMap, e.productId);
    return p?.categoryId === category.id;
  });
  const body = buildProductionEntriesListHTML(filtered, productMap, categories, catMap, { showDelete: true });
  if (filtered.length === 0) {
    return '<p class="report-empty">אין רישומי ייצור לקטגוריה זו</p>';
  }
  return body;
}

async function renderCategoryHistory(container, categoryId) {
  const today = todayISO();
  const { year: curY, month: curM } = currentMonth();
  const defaultMonth = `${curY}-${String(curM).padStart(2, '0')}`;
  const viewMode = container.dataset.homeViewMode || 'day';
  const selectedDay = container.dataset.homeDay || today;
  const selectedMonth = parseMonthValue(container.dataset.homeMonth || monthFromDay(selectedDay) || defaultMonth);
  const isDay = viewMode === 'day';
  const periodLabel = isDay
    ? formatDateHebrew(selectedDay)
    : monthLabel(selectedMonth.year, selectedMonth.month);

  const [categories, allProducts, periodEntries] = await Promise.all([
    getCategories(),
    getProducts(),
    isDay
      ? getEntriesForDate(selectedDay)
      : getEntriesForMonth(selectedMonth.year, selectedMonth.month),
  ]);
  const linkedEntries = linkHomeEntries(periodEntries, allProducts, categories);

  const category = categories.find((c) => Number(c.id) === Number(categoryId));
  if (!category) {
    delete container.dataset.homeCategoryHistory;
    return renderHome(container);
  }

  const productMap = buildProductMap(allProducts);
  const catMap = new Map(categories.map((c) => [c.id, c.name]));
  const body = buildCategoryHistoryHTML(linkedEntries, productMap, categories, category, catMap);

  document.getElementById('page-title').textContent = category.name;
  document.getElementById('page-subtitle').textContent = `היסטוריית ייצור · ${periodLabel}`;

  container.innerHTML = `
    <button type="button" class="btn btn-secondary btn-sm history-back-btn" id="history-back">← חזרה לבית</button>
    <div class="card history-card">
      <div class="section-header" style="margin-bottom:8px">
        <span class="category-chip" style="${categoryChipStyle(category.color, category.id)}">${escapeHtml(category.name)}</span>
      </div>
      <p class="form-hint" style="margin-bottom:12px">${escapeHtml(periodLabel)} · לחץ 🗑 למחיקת רישום</p>
      ${body}
    </div>`;

  document.getElementById('history-back')?.addEventListener('click', () => {
    delete container.dataset.homeCategoryHistory;
    renderHome(container);
  });

  bindProductionEntryDeletes(container, () => renderCategoryHistory(container, categoryId));
}

function formatHomeProductQty(product, qty) {
  return formatProductQuantity(product, qty);
}

function renderHomeQtyValueProductRow(product, qty, value, codes) {
  const list = [...(codes || [])];
  const shown = list.slice(-3).map((c) => `<bdi dir="ltr">${escapeHtml(c)}</bdi>`).join(', ');
  return `
    <div class="home-prod-row">
      <span class="home-row-main">
        <span class="home-row-name">${escapeHtml(product.name)}</span>
        ${shown ? `<span class="home-row-sub">אצווה ${shown}${list.length > 3 ? ` ועוד ${list.length - 3}` : ''}</span>` : ''}
      </span>
      <span class="home-prod-num">${formatHomeProductQty(product, qty)}</span>
      <span class="home-prod-num">${formatMoney(value)}</span>
    </div>`;
}

/** פס יעד: כחול בדרך, ירוק כשהגענו. בלי אדום — חסר ביעד באמצע היום הוא לא תקלה. */
function homeTargetBar(current, target, label, { compact = false } = {}) {
  const cur = Number(current) || 0;
  const tgt = Number(target) || 0;
  const p = pct(cur, tgt);
  const done = tgt > 0 && cur >= tgt;
  const left = Math.max(0, tgt - cur);
  const hint = done
    ? '✓ הגעת ליעד'
    : `עוד ${formatDecimal(left)} יח' ליעד`;
  return `
    <div class="home-target${compact ? ' home-target--compact' : ''}${done ? ' is-done' : ''}">
      <div class="home-target-row">
        <span class="home-target-name">${escapeHtml(label)}</span>
        <span class="home-target-hint">${hint}</span>
      </div>
      <div class="progress-bar home-target-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.min(p, 100)}">
        <div class="progress-fill home-target-fill" style="width:${Math.min(p, 100)}%"></div>
      </div>
      <div class="home-target-nums">${formatDecimal(cur)} מתוך ${formatDecimal(tgt)} (${p}%)</div>
    </div>`;
}

/** רווח גולמי: ערך ללקוח פחות עלות — רק ממוצרים שיש להם מחיר ועלות (אותו כלל כמו בדוחות ובכספים). */
export function computeHomeProfit(allProducts, byProduct) {
  let cost = 0;
  let value = 0;
  let uncounted = 0;
  const missing = [];
  for (const p of allProducts || []) {
    const c = productProductionCost(p, byProduct);
    if (!(c.qty > 0)) continue;
    const worth = productProductionValue(p, byProduct).value;
    if (!productHasCost(p)) {
      missing.push(p.name);
      uncounted += worth;
    } else if (productCountsForProfit(p)) {
      cost += c.cost;
      value += worth;
    }
  }
  return { cost: Math.round(cost), profit: Math.round(value - cost), uncounted: Math.round(uncounted), missing };
}

function shiftDay(iso, n) {
  return addDays(iso, n);
}

function shiftMonth(monthIso, n) {
  const { year, month } = parseMonthValue(monthIso);
  const d = new Date(year, month - 1 + n, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

async function buildCategorySections(categories, activeProducts, totals, targetPeriod, batchCodes, openKeys) {
  let html = '';
  for (const cat of categories) {
    const { qty, value: catValue } = sumCategoryTotals(cat.id, activeProducts, totals.byProduct);
    if (qty === 0) continue;
    const catTarget = await getTarget('category', cat.id, targetPeriod);
    const productLines = activeProducts
      .filter((p) => p.categoryId === cat.id)
      .map((p) => {
        const { qty: pQty, value: pVal } = productProductionValue(p, totals.byProduct);
        return pQty === 0 ? '' : renderHomeQtyValueProductRow(p, pQty, pVal, batchCodes.get(Number(p.id)));
      })
      .join('');
    const targetText = catTarget > 0 ? ` <span class="home-cat-target${qty >= catTarget ? ' is-done' : ''}">${pct(qty, catTarget)}% מהיעד</span>` : '';
    html += homeFold(`cat-${cat.id}`, openKeys, `
        <span class="home-cat-name"><span class="category-chip" style="${categoryChipStyle(cat.color, cat.id)}">${escapeHtml(cat.name)}</span>${targetText}</span>
        <span class="home-cat-totals">${formatPortionCount(qty)} יח' · <strong>${formatMoney(catValue)}</strong></span>`, `
        ${catTarget > 0 ? homeTargetBar(qty, catTarget, targetPeriod === 'daily' ? 'יעד יומי' : 'יעד חודשי', { compact: true }) : ''}
        ${productLines}
        <button type="button" class="btn btn-secondary btn-sm home-cat-history" data-cat-id="${cat.id}">📋 רישומים ומחיקה</button>`, 'home-cat-fold');
  }
  return html ? `<div class="card home-cats-card">${html}</div>` : '';
}

function buildProcessSection(processLogs, catMap, viewMode, periodLabel) {
  if (processLogs.length === 0) return '';

  const sorted = [...processLogs].sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id);

  const renderLog = (log) => `
    <div class="list-item">
      <div class="list-item-info">
        <div class="list-item-name">${escapeHtml(log.activity)}${log.quantity ? ` · ${formatDecimal(log.quantity)}` : ''}</div>
        <div class="list-item-meta">
          <span class="category-chip">${escapeHtml(catMap.get(log.categoryId) || '')}</span>
          ${log.notes ? ` · ${escapeHtml(log.notes)}` : ''}
        </div>
      </div>
    </div>`;

  if (viewMode === 'day') {
    return `
      <div class="section-header home-section-header">
        <h2>תיעוד תהליכים</h2>
      </div>
      <div class="card process-card">${sorted.map(renderLog).join('')}</div>`;
  }

  let body = '';
  let lastDate = '';
  for (const log of sorted) {
    if (log.date !== lastDate) {
      lastDate = log.date;
      body += `<div class="process-date-label">${formatDateHebrew(log.date)}</div>`;
    }
    body += renderLog(log);
  }

  return `
    <div class="section-header home-section-header">
      <h2>תיעוד תהליכים</h2>
    </div>
    <div class="card process-card">${body}</div>`;
}

function monthDateRange(selectedMonth) {
  const from = `${selectedMonth.iso}-01`;
  const last = new Date(selectedMonth.year, selectedMonth.month, 0).getDate();
  const to = `${selectedMonth.iso}-${String(last).padStart(2, '0')}`;
  return { from, to };
}

function buildMaterialsUsageSection(usage, { materialsById, openKeys }) {
  const items = usage?.items || [];
  const categories = usage?.categories || [];
  const skipped = usage?.skippedPortions || usage?.skippedProducts || [];
  if (!items.length && !skipped.length) return '';
  const row = (item) => {
    const sku = materialsById.get(Number(item.rawMaterialId))?.sku;
    return `
          <li class="home-materials-item">
            <span class="home-materials-name">${escapeHtml(item.name)}${sku ? ` <span class="home-row-sub">מק״ט <bdi dir="ltr">${escapeHtml(sku)}</bdi></span>` : ''}</span>
            <span class="home-materials-qty">${escapeHtml(formatMaterialUsageQty(item.totalQty, item.unitKind))}</span>
          </li>`;
  };
  const list = (rows) => `<ul class="home-materials-list">${rows.map(row).join('')}</ul>`;
  const body = categories.length > 1
    ? categories.map((cat) => `<div class="home-materials-cat">${escapeHtml(cat.categoryName)}</div>${list(cat.items)}`).join('')
    : (items.length ? list(items) : '');
  const skipNote = skipped.length
    ? `<p class="home-materials-hint">${skipped.length} מנות בלי מתכון מקושר לא נספרו (${skipped.slice(0, 3).map((p) => escapeHtml(p.name)).join(', ')}${skipped.length > 3 ? '…' : ''})</p>`
    : '';
  return `
    <div class="card home-materials-card">
      ${homeFold('materials', openKeys, `📦 חומרי גלם בשימוש (${items.length})`, `${body}${skipNote}`)}
    </div>`;
}

function bindCategoryHistory(container) {
  container.querySelectorAll('.home-cat-history').forEach((btn) => {
    btn.addEventListener('click', () => {
      container.dataset.homeCategoryHistory = btn.dataset.catId;
      renderHome(container);
    });
  });
}

/** מה פתוח במסך — נשמר כדי שרענון מהענן לא יסגור מה שפתחת. */
function homeOpenFolds(container) {
  return new Set(String(container.dataset.homeFolds || '').split(',').filter(Boolean));
}

function bindFolds(container) {
  container.querySelectorAll('details[data-fold]').forEach((el) => {
    el.addEventListener('toggle', () => {
      const keys = homeOpenFolds(container);
      if (el.open) keys.add(el.dataset.fold); else keys.delete(el.dataset.fold);
      container.dataset.homeFolds = [...keys].join(',');
    });
  });
}

export async function renderHome(container) {
  scheduleHomeCloudRefresh(container);
  // עגלות שנרשמו במכשיר אחר — הסכום היומי מתיישר לפני שמציגים
  await import('../trolleys.js?v=712').then((m) => m.reconcileRecentTrolleys()).catch((err) => console.warn('עגלות', err));

  if (container.dataset.homeProductionList === '1') {
    return renderHomeProductionList(container);
  }

  if (container.dataset.homeCategoryHistory) {
    return renderCategoryHistory(container, container.dataset.homeCategoryHistory);
  }

  const today = todayISO();
  const { year: curY, month: curM } = currentMonth();
  const defaultMonth = `${curY}-${String(curM).padStart(2, '0')}`;

  const viewMode = container.dataset.homeViewMode || 'day';
  const selectedDay = container.dataset.homeDay || today;
  const selectedMonth = parseMonthValue(container.dataset.homeMonth || monthFromDay(selectedDay) || defaultMonth);

  const defaultChartPeriod = viewMode === 'day' ? 'day' : 'month';
  const chartPeriod = container.dataset.chartPeriod || defaultChartPeriod;

  const isDay = viewMode === 'day';
  const periodLabel = isDay
    ? formatDateHebrew(selectedDay)
    : monthLabel(selectedMonth.year, selectedMonth.month);
  const targetPeriod = isDay ? 'daily' : 'monthly';
  const dateInputValue = isDay ? selectedDay : selectedMonth.iso;

  const [categories, allProducts, entries, processLogs, groups, activeRuns] = await Promise.all([
    getCategories(),
    getProducts(),
    isDay
      ? getEntriesForDate(selectedDay)
      : getEntriesForMonth(selectedMonth.year, selectedMonth.month),
    isDay
      ? getProcessLogsForDate(selectedDay)
      : getProcessLogsForMonth(selectedMonth.year, selectedMonth.month),
    getCategoryGroups(),
    getActiveProductionRuns(),
  ]);

  const productMap = buildProductMap(allProducts);
  const catMap = new Map(categories.map((c) => [c.id, c.name]));
  const groupMap = new Map(groups.map((g) => [g.id, g.name]));
  const linkedEntries = linkHomeEntries(entries, allProducts, categories);
  const usageRange = isDay
    ? { from: selectedDay, to: selectedDay }
    : monthDateRange(selectedMonth);
  const [totals, materialUsage] = await Promise.all([
    getProductionTotals(linkedEntries, productMap),
    computeHomeMaterialUsage(usageRange),
  ]);
  const activeProducts = productsForHomeCards(allProducts, totals.byProduct);

  const totalTarget = await getTarget('total', null, targetPeriod);
  const profit = computeHomeProfit(allProducts, totals.byProduct);
  const profitValue = profit.profit;
  const targetTitle = isDay ? 'יעד יומי' : 'יעד חודשי';
  const missingCostNote = profit.missing.length
    ? ` · ⚠️ ל-${profit.missing.length} ${profit.missing.length === 1 ? 'מוצר' : 'מוצרים'} אין עלות (${profit.missing.slice(0, 3).map(escapeHtml).join(', ')}${profit.missing.length > 3 ? '…' : ''}) — ${formatMoney(profit.uncounted)} לא נכנסו לרווח`
    : '';

  const openKeys = homeOpenFolds(container);
  const categorySections = await buildCategorySections(
    categories, activeProducts, totals, targetPeriod, await batchCodesByProduct(linkedEntries), openKeys,
  );
  const lastDay = !categorySections && isDay ? await lastProductionDayBefore(selectedDay) : '';

  const processSection = buildProcessSection(processLogs, catMap, viewMode, periodLabel);
  let staleDays;
  try {
    staleDays = await (await import('../db.js?v=712')).getStaleAlertDays();
  } catch {
    staleDays = undefined;
  }
  const openBatchesCard = openBatchesCardHTML(groupOpenRuns(activeRuns, staleDays), {
    titleOf: (run) => homeRunTitle(run, catMap, productMap, groupMap),
    openKeys,
  });
  let processNotices = [];
  try {
    processNotices = await listExpiryNotices(today);
  } catch (err) {
    console.warn('process expiry', err);
  }
  let stockExpiry = { stock: [], materialsById: new Map() };
  try {
    stockExpiry = await loadStockExpiry(today);
  } catch (err) {
    console.warn('stock expiry', err);
  }
  const expiryCard = expiryCardHTML({
    stock: stockExpiry.stock,
    process: processNotices,
    materialsById: stockExpiry.materialsById,
    today,
    canFinish: canAdjustInventory(getCurrentUserRole()),
    openKeys,
  });
  const materialsSection = buildMaterialsUsageSection(materialUsage, { materialsById: stockExpiry.materialsById, openKeys });
  const orderReminder = await getOrderReminderInfo();
  let duplicateWarning = null;
  try {
    duplicateWarning = formatCatalogDuplicateWarning(await inspectLocalCatalogHealth());
  } catch (err) {
    console.warn('catalog duplicate health', err);
  }
  let restoreModeWarning = null;
  try {
    restoreModeWarning = formatRestoreModeWarning(await getSetting('restoreLock'));
  } catch (err) {
    console.warn('restore mode warning', err);
  }

  document.getElementById('page-title').textContent = 'מעקב יצור';
  document.getElementById('page-subtitle').textContent = periodLabel;

  container.innerHTML = `
    <div class="card home-period-bar">
      <div class="tabs home-view-tabs" role="tablist">
        <button type="button" class="tab ${isDay ? 'active' : ''}" data-view="day">יום</button>
        <button type="button" class="tab ${!isDay ? 'active' : ''}" data-view="month">חודש</button>
      </div>
      <div class="home-date-nav date-input-row">
        <button type="button" class="home-date-step" data-step="-1" aria-label="${isDay ? 'יום קודם' : 'חודש קודם'}">‹</button>
        <input type="${isDay ? 'date' : 'month'}" id="home-date" value="${dateInputValue}" aria-label="${isDay ? 'תאריך' : 'חודש'}">
        <button type="button" class="home-date-step" data-step="1" aria-label="${isDay ? 'יום הבא' : 'חודש הבא'}">›</button>
        ${todayDateButtonHTML()}
      </div>
    </div>

    ${restoreModeWarning ? `<div class="card" style="border-color:var(--danger)"><p class="form-hint" style="color:var(--danger);margin:0;line-height:1.5"><strong>מצב שחזור.</strong> ${escapeHtml(restoreModeWarning)}</p></div>` : ''}
    ${duplicateWarning ? `<div class="card" style="border-color:var(--danger)"><p class="form-hint" style="color:var(--danger);margin:0;line-height:1.5"><strong>התראת תקלה.</strong> ${escapeHtml(duplicateWarning)}</p></div>` : ''}

    <div class="home-stats">
      <button type="button" class="home-stat" id="home-open-prod-list" title="לרשימת הייצור">
        <span class="home-stat-num">${formatDecimal(totals.total)}</span>
        <span class="home-stat-label">יח' ${isDay ? 'ביום' : 'בחודש'} ›</span>
      </button>
      <div class="home-stat">
        <span class="home-stat-num">${formatMoney(Math.round(Number(totals.totalValue) || 0))}</span>
        <span class="home-stat-label">ערך ללקוח</span>
      </div>
      <div class="home-stat${profitValue < 0 ? ' is-loss' : ''}">
        <span class="home-stat-num">${formatMoney(profitValue)}</span>
        <span class="home-stat-label">רווח גולמי</span>
      </div>
      ${totals.total > 0 ? `<p class="home-stats-note">עלות ${formatMoney(profit.cost)}${missingCostNote}</p>` : ''}
    </div>

    ${totalTarget > 0 ? `
    <div class="card home-target-card">
      ${homeTargetBar(totals.total, totalTarget, targetTitle)}
    </div>` : ''}

    ${openBatchesCard}
    ${expiryCard}
    ${renderOrderReminderBannerHTML(orderReminder)}

    ${categories.length === 0
      ? '<div class="empty-state"><p>הוסף קטגוריות במסך מוצרים</p></div>'
      : (categorySections || `
    <div class="card home-no-production">
      <span>${isDay ? 'אין ייצור ביום זה' : 'אין ייצור בחודש זה'}</span>
      ${lastDay ? `<button type="button" class="btn btn-primary btn-sm" id="home-last-day" data-day="${lastDay}">ליום האחרון · ${lastDay.slice(8)}.${lastDay.slice(5, 7)}</button>` : ''}
    </div>`)}

    ${materialsSection}

    ${processSection}

    <details class="card home-charts-collapse"${container.dataset.homeChartsOpen === '1' ? ' open' : ''}>
      <summary class="home-charts-summary">
        <span class="home-charts-summary-title">גרפים</span>
      </summary>
      <div class="home-charts-body">
        <div class="home-charts-block">
          <div class="card-title">גרף ייצור מוצרים · ${periodLabel}</div>
          <div class="tabs tabs-wrap" id="chart-tabs">
            <button type="button" class="tab ${chartPeriod === 'day' ? 'active' : ''}" data-period="day">יום</button>
            <button type="button" class="tab ${chartPeriod === 'week' ? 'active' : ''}" data-period="week">שבוע</button>
            <button type="button" class="tab ${chartPeriod === 'month' ? 'active' : ''}" data-period="month">חודש</button>
            <button type="button" class="tab ${chartPeriod === 'year' ? 'active' : ''}" data-period="year">שנה</button>
          </div>
          <div class="chart-wrap">
            <canvas id="production-chart"></canvas>
          </div>
          <p id="chart-summary" class="chart-summary"></p>
        </div>
        <div class="home-charts-block">
          <div class="card-title">דיאגרמת עוגה · ${periodLabel}</div>
          <div class="chart-wrap chart-wrap-pie">
            <canvas id="category-pie-chart"></canvas>
          </div>
          <p id="pie-chart-summary" class="chart-summary"></p>
        </div>
      </div>
    </details>`;

  bindCategoryHistory(container);
  bindFolds(container);
  document.getElementById('home-last-day')?.addEventListener('click', (e) => {
    const day = e.currentTarget.dataset.day;
    container.dataset.homeDay = day;
    container.dataset.homeMonth = monthFromDay(day);
    renderHome(container);
  });
  container.querySelectorAll('.home-lot-finish').forEach((btn) => {
    btn.addEventListener('click', () => {
      openFinishLotDialog(btn.dataset.lotId, { onDone: () => renderHome(container) })
        .catch((err) => showToast(err.message || 'שגיאה'));
    });
  });

  container.querySelector('[data-order-reminder-go]')?.addEventListener('click', async () => {
    sessionStorage.setItem('yitzurSupplierTab', 'order');
    const { navigateToWorkspace } = await import('../app.js?v=712');
    navigateToWorkspace('suppliers', 'suppliers');
  });
  container.querySelector('[data-order-reminder-dismiss]')?.addEventListener('click', () => {
    dismissOrderReminderForCurrentWeek();
    document.getElementById('order-reminder-banner')?.remove();
  });

  const openProdList = () => {
    container.dataset.homeProductionList = '1';
    renderHome(container);
  };
  document.getElementById('home-open-prod-list')?.addEventListener('click', openProdList);
  const openHomeRun = async (btnOrCard) => {
    const main = document.getElementById('main-content');
    const runId = btnOrCard.dataset.runId;
    if (!runId) return;
    if (btnOrCard.dataset.runDate) main.dataset.selectedDate = btnOrCard.dataset.runDate;
    main.dataset.view = 'run';
    main.dataset.runId = runId;
    const { navigate } = await import('../app.js?v=712');
    navigate('process');
  };

  container.querySelectorAll('.home-stale-finish').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      if (btn.disabled) return;
      btn.disabled = true;
      try {
        const { openFinishBatchForRun } = await import('./process.js?v=712');
        await openFinishBatchForRun(Number(btn.dataset.runId), () => renderHome(container));
      } catch (err) {
        showToast(err.message || 'שגיאה');
      } finally {
        btn.disabled = false;
      }
    });
  });

  container.querySelectorAll('.home-run-row').forEach((row) => {
    row.addEventListener('click', async (e) => {
      if (e.target.closest('button')) return;
      await openHomeRun(row);
    });
    row.addEventListener('keydown', async (e) => {
      if (e.target !== row || (e.key !== 'Enter' && e.key !== ' ')) return;
      e.preventDefault();
      await openHomeRun(row);
    });
  });

  container.querySelectorAll('.home-view-tabs .tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      const next = tab.dataset.view;
      if (next === container.dataset.homeViewMode) return;
      container.dataset.homeViewMode = next;
      container.dataset.chartPeriod = next === 'day' ? 'day' : 'month';
      if (next === 'month' && !container.dataset.homeMonth) {
        container.dataset.homeMonth = monthFromDay(container.dataset.homeDay || today);
      }
      renderHome(container);
    });
  });

  bindTodayDateButtons(container);
  container.querySelector('#home-stale-days-edit')?.addEventListener('click', async () => {
    (await import('./stale-days-ui.js?v=712')).openStaleDaysEditor({ onSaved: () => renderHome(container) });
  });
  container.querySelectorAll('.home-date-step').forEach((btn) => {
    btn.addEventListener('click', () => {
      const step = Number(btn.dataset.step) || 0;
      if (isDay) {
        const next = shiftDay(selectedDay, step);
        container.dataset.homeDay = next;
        container.dataset.homeMonth = monthFromDay(next);
      } else {
        container.dataset.homeMonth = shiftMonth(selectedMonth.iso, step);
      }
      renderHome(container);
    });
  });
  document.getElementById('home-date').addEventListener('change', (e) => {
    if (isDay) {
      container.dataset.homeDay = e.target.value;
      container.dataset.homeMonth = monthFromDay(e.target.value);
    } else {
      container.dataset.homeMonth = e.target.value;
    }
    renderHome(container);
  });

  const anchorDate = isDay
    ? selectedDay
    : `${selectedMonth.year}-${String(selectedMonth.month).padStart(2, '0')}-01`;

  let chartFrom;
  let chartTo;
  if (chartPeriod === 'year') {
    const y = isDay ? new Date(selectedDay + 'T12:00:00').getFullYear() : selectedMonth.year;
    chartFrom = `${y}-01-01`;
    chartTo = `${y}-12-31`;
  } else if (chartPeriod === 'month' || (!isDay && chartPeriod !== 'week' && chartPeriod !== 'day')) {
    chartFrom = `${selectedMonth.year}-${String(selectedMonth.month).padStart(2, '0')}-01`;
    chartTo = monthEndIso(selectedMonth.year, selectedMonth.month);
  } else if (chartPeriod === 'week') {
    chartTo = isDay ? selectedDay : (monthEndIso(selectedMonth.year, selectedMonth.month) > today
      ? today
      : monthEndIso(selectedMonth.year, selectedMonth.month));
    chartFrom = addDays(chartTo, -6);
  } else {
    chartTo = isDay
      ? selectedDay
      : (() => {
          const end = monthEndIso(selectedMonth.year, selectedMonth.month);
          return end > today ? today : end;
        })();
    chartFrom = chartTo;
  }

  if (chartTo > today) chartTo = today;
  if (chartFrom > chartTo) chartFrom = chartTo;

  const paintCharts = async (entries) => {
    await renderProductionChart(
      document.getElementById('production-chart'),
      document.getElementById('chart-summary'),
      chartPeriod,
      entries,
      productMap,
      categories,
      anchorDate
    );

    await renderCategoryPieChart(
      document.getElementById('category-pie-chart'),
      document.getElementById('pie-chart-summary'),
      totals,
      categories
    );
  };

  const loadAndPaintCharts = async () => {
    const entries = await getEntriesInRange(chartFrom, chartTo);
    await paintCharts(entries);
  };

  const chartsCollapse = container.querySelector('.home-charts-collapse');
  chartsCollapse?.addEventListener('toggle', () => {
    container.dataset.homeChartsOpen = chartsCollapse.open ? '1' : '0';
    if (chartsCollapse.open) loadAndPaintCharts();
  });
  if (chartsCollapse?.open) await loadAndPaintCharts();

  container.querySelectorAll('#chart-tabs .tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      container.dataset.chartPeriod = tab.dataset.period;
      container.dataset.homeChartsOpen = '1';
      renderHome(container);
    });
  });
}

export function homeMeta() {
  return {
    title: 'מעקב יצור',
    subtitle: '',
  };
}
