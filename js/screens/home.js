import {
  getCategories, getProducts, getEntriesForMonth, getEntriesForDate,
  getProductionTotals, getTarget, getEntriesInRange, getProcessLogsForDate,
  getProcessLogsForMonth, getEntriesForCategory, getCategoryGroups,
  getActiveProductionRuns, deleteProductionEntryFully, getSetting,
} from '../db.js?v=691';
import {
  pct, formatMoney, currentMonth, monthLabel,
  todayISO, formatDateHebrew, escapeHtml, formatDate, showToast, formatProductQuantity,
  todayDateButtonHTML, bindTodayDateButtons,
  formatPortionCount, formatDecimal,
} from '../utils.js?v=691';
import { renderProductionChart, renderCategoryPieChart, defaultColorForIndex } from '../chart.js?v=691';
import {
  buildProductMap, sumCategoryTotals, productProductionValue, mapGetById,
  compareReportProducts, productProductionCost,
} from '../calc.js?v=691';
import { requestAutoBackupNow } from '../backup-service.js?v=691';
import { isProcessRun, processRemainingKg } from '../process-materials-math.js?v=691';
import { findStaleOpenRuns, STALE_PRODUCT_RUN_DAYS, STALE_PROCESS_RUN_DAYS } from '../calc.js?v=691';
import { listExpiryNotices } from '../process-materials.js?v=691';
import { bindExpiryBanner, expiryBannerHTML } from './process-materials-ui.js?v=691';
import {
  computeHomeMaterialUsage,
  formatMaterialUsageQty,
} from '../kitchen-db.js?v=691';
import {
  getOrderReminderInfo,
  renderOrderReminderBannerHTML,
  dismissOrderReminderForCurrentWeek,
} from '../order-reminder.js?v=691';
import { entriesWithLocalProducts } from '../sync/cloud-first.js?v=691';
import { inspectLocalCatalogHealth, formatCatalogDuplicateWarning } from '../data-health.js?v=691';
import { formatRestoreModeWarning } from '../sync/restore-lock.js?v=691';

function homeRunTitleParts(run, catMap, productMap, groupMap) {
  let targetName = 'תהליך';
  if (run.productId && productMap.get(run.productId)) {
    targetName = productMap.get(run.productId).name;
  } else if (run.scopeMode === 'group' && run.categoryGroupId) {
    targetName = groupMap.get(run.categoryGroupId) || 'קבוצה';
  } else {
    const ids = run.categoryIds?.length ? run.categoryIds : (run.categoryId ? [run.categoryId] : []);
    const names = ids.map((id) => catMap.get(id)).filter(Boolean);
    if (names.length > 1) targetName = `${names[0]} +${names.length - 1}`;
    else targetName = catMap.get(run.categoryId) || names[0] || 'תהליך';
  }
  return {
    targetName: escapeHtml(targetName),
    flowName: run.flowName ? escapeHtml(run.flowName) : '',
  };
}

function runDateParts(run) {
  const iso = run.startedAt || run.date;
  if (!iso) return { date: '—', time: '' };
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) {
    return { date: formatDate(String(iso).slice(0, 10)), time: '' };
  }
  return {
    date: d.toLocaleDateString('he-IL', { day: 'numeric', month: 'short', year: 'numeric' }),
    time: d.toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' }),
  };
}

function homeTimelineSlot(step, role, emptyLabel) {
  const labels = { done: 'הושלם', active: 'פעיל', next: 'הבא' };
  return `
    <div class="home-flow-slot home-flow-slot--${role}${step ? '' : ' home-flow-slot--empty'}">
      <span class="home-flow-slot-role">${labels[role]}</span>
      <span class="home-flow-slot-name">${step ? escapeHtml(step.stepName) : escapeHtml(emptyLabel)}</span>
    </div>`;
}

function buildHomeFlowTimeline(run) {
  const steps = run.steps || [];
  const activeIdx = steps.findIndex((s) => s.status === 'active');
  const idx = activeIdx >= 0
    ? activeIdx
    : Math.min(Math.max(0, run.currentStepIndex ?? 0), Math.max(0, steps.length - 1));
  const done = steps.slice(0, idx).reverse().find((s) => s.status === 'completed')
    || (idx > 0 ? steps[idx - 1] : null);
  const active = steps[idx] || null;
  const next = steps.slice(idx + 1).find((s) => s.status !== 'completed')
    || (idx < steps.length - 1 ? steps[idx + 1] : null);

  return `
    <div class="home-flow-timeline-track">
      ${homeTimelineSlot(done, 'done', 'תחילה')}
      ${homeTimelineSlot(active, 'active', '—')}
      ${homeTimelineSlot(next, 'next', '—')}
    </div>`;
}

function staleRunItemHTML({ run, isProcess, days }) {
  return `
          <li>
            <span><strong>${escapeHtml(String(run.processBatchCode || run.batchNumber || ''))}</strong> · ${escapeHtml(run.flowName || (isProcess ? 'חומר בתהליך' : 'תזרים'))}
              · <span class="home-stale-days">${days} ימים</span>${isProcess ? ' · חסר משקל אחרי עיבוד' : ''}</span>
            <span class="home-stale-actions">
              ${isProcess ? '' : `<button type="button" class="btn btn-secondary btn-sm home-stale-finish" data-run-id="${run.id}">✓ סיים</button>`}
              <button type="button" class="btn btn-primary btn-sm home-flow-open" data-run-id="${run.id}" data-run-date="${run.date}">פתח</button>
            </span>
          </li>`;
}

/** חומרי גלם במחסן שהתוקף שלהם עבר או מתקרב */
async function buildStockExpiryBanner(today) {
  const { findExpiringStockLots, STOCK_EXPIRY_WARN_DAYS } = await import('../inventory-db.js?v=691');
  const { db } = await import('../db.js?v=691');
  if (!db.activeLots) return '';
  const hits = findExpiringStockLots(await db.activeLots.toArray(), today);
  if (!hits.length) return '';
  const names = new Map((await db.rawMaterials.toArray()).map((m) => [Number(m.id), m.name]));
  const expired = hits.filter((h) => h.status === 'expired').length;
  const when = (h) => (h.daysLeft < 0 ? `פג לפני ${-h.daysLeft} ימים` : (h.daysLeft === 0 ? 'פג היום' : `עוד ${h.daysLeft} ימים`));
  return `
    <div class="card home-stock-expiry ${expired ? 'has-expired' : ''}">
      <div class="card-title">🗓 תוקף חומרי גלם במחסן (${hits.length})</div>
      <p class="form-hint" style="margin-top:0">פג תוקף, או יפוג בתוך ${STOCK_EXPIRY_WARN_DAYS} ימים. להשתמש קודם, או להוציא מהמחסן ולסמן «נגמר» בספירה.</p>
      <ul class="home-stale-runs-list">${hits.slice(0, 6).map((h) => `
        <li><strong>${escapeHtml(names.get(Number(h.lot.rawMaterialId)) || 'חומר')}</strong>
          ${h.lot.packagingBatchNumber ? ` · lot <span dir="ltr">${escapeHtml(h.lot.packagingBatchNumber)}</span>` : ''}
          · <span class="${h.status === 'expired' ? 'home-expired' : ''}">${when(h)}</span>
          · ${escapeHtml(String(h.lot.qtyOnHand))} ${escapeHtml(h.lot.unit || '')}</li>`).join('')}
      </ul>
      ${hits.length > 6 ? `<p class="form-hint">ועוד ${hits.length - 6}…</p>` : ''}
    </div>`;
}

function buildStaleRunsBanner(activeRuns, days = { productDays: STALE_PRODUCT_RUN_DAYS, processDays: STALE_PROCESS_RUN_DAYS }) {
  const stale = findStaleOpenRuns(activeRuns, Date.now(), days.productDays, days.processDays);
  if (!stale.length) return '';
  const products = stale.filter((x) => !x.isProcess);
  const materials = stale.filter((x) => x.isProcess);
  const group = (title, list) => (list.length ? `
      <div class="home-stale-runs-group">${title} (${list.length})</div>
      <ul class="home-stale-runs-list">${list.map(staleRunItemHTML).join('')}</ul>` : '');
  return `
    <div class="card home-stale-runs">
      <div class="card-title">⏳ אצוות שנשארו פתוחות (${stale.length})</div>
      <p class="form-hint" style="margin:0 0 4px">מוצר — יותר מ-${days.productDays} ימים · חומר בתהליך — יותר מ-${days.processDays} ימים
        <button type="button" class="btn btn-secondary btn-sm" id="home-stale-days-edit" style="margin-inline-start:6px">⚙️ שנה</button></p>
      <p class="form-hint" style="margin-top:0">אצווה פתוחה מקלקלת את זמני העבודה בדוחות. פותחים ולוחצים «✓ סיימתי את האצווה».</p>
      ${group('⚡ תזרימי מוצר', products)}
      ${group('🥣 חומרים בתהליך', materials)}
    </div>`;
}

/** חומרים בתהליך שעדיין פתוחים: בעבודה, או מוכנים עם יתרה. */
function buildActiveMaterialsSection(activeRuns) {
  const list = (activeRuns || []).filter((run) => {
    if (!isProcessRun(run) || run.closedManually) return false;
    const remaining = processRemainingKg(run);
    return remaining == null || remaining > 0;
  });
  if (!list.length) return '';
  return `
    <details class="card home-active-flows-collapse home-active-materials">
      <summary class="home-active-flows-summary">
        <span class="home-active-flows-summary-title">🥣 חומרים בתהליך פתוחים (${list.length})</span>
      </summary>
      <div class="home-active-flows-body">
        <ul class="home-stale-runs-list">
          ${list.map((run) => {
            const remaining = processRemainingKg(run);
            const state = remaining == null ? 'בעבודה' : `מוכן · נשאר ${formatDecimal(remaining)} ק״ג`;
            return `
          <li>
            <span><strong>${escapeHtml(String(run.processBatchCode || run.batchNumber || ''))}</strong> · ${escapeHtml(run.flowName || 'חומר בתהליך')} · ${state}</span>
            <button type="button" class="btn btn-secondary btn-sm home-flow-open" data-run-id="${run.id}" data-run-date="${run.date}">פתח</button>
          </li>`;
          }).join('')}
        </ul>
      </div>
    </details>`;
}

function buildActiveFlowsSection(activeRuns, catMap, productMap, groupMap) {
  if (!activeRuns.length) return '';

  return `
    <details class="card home-active-flows-collapse">
      <summary class="home-active-flows-summary">
        <span class="home-active-flows-summary-title">⚡ תזרימי מוצר פעילים (${activeRuns.length})</span>
      </summary>
      <div class="home-active-flows-body">
        ${activeRuns.map((run) => {
          const { date, time } = runDateParts(run);
          const { targetName, flowName } = homeRunTitleParts(run, catMap, productMap, groupMap);
          return `
          <div class="card home-flow-card home-flow-card--clickable" data-run-id="${run.id}" data-run-date="${run.date}" role="button" tabindex="0" aria-label="פתח תזרים">
            <div class="home-flow-card-header">
              <div class="home-flow-card-info">
                <div class="home-flow-card-title">
                  <span class="home-flow-card-target">${targetName}</span>
                  ${flowName ? `<span class="home-flow-card-flow">${flowName}</span>` : ''}
                </div>
                ${run.batchNumber ? `<div class="home-flow-card-batch">אצווה ${escapeHtml(String(run.batchNumber))}</div>` : ''}
                <div class="home-flow-card-date-row">
                  <span class="home-flow-card-date">${escapeHtml(date)}</span>${time ? `<span class="home-flow-card-time-sep">·</span><span class="home-flow-card-time">${escapeHtml(time)}</span>` : ''}
                </div>
                <div class="home-flow-card-meta">שלב ${idxDisplay(run)}</div>
              </div>
              <button type="button" class="btn btn-primary btn-sm home-flow-open" data-run-id="${run.id}" data-run-date="${run.date}">פתח</button>
            </div>
            ${buildHomeFlowTimeline(run)}
          </div>`;
        }).join('')}
      </div>
    </details>`;
}

function idxDisplay(run) {
  const total = run.steps?.length || 0;
  if (!total) return '—';
  const completed = run.steps.filter((s) => s.status === 'completed').length;
  if (completed >= total) return `${total}/${total}`;
  const activeIdx = run.steps.findIndex((s) => s.status === 'active');
  const idx = activeIdx >= 0 ? activeIdx : Math.min(run.currentStepIndex ?? 0, total - 1);
  return `${idx + 1}/${total}`;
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
    const { ensureProductionHistoryPull, pullRecentProductionHistory } = await import('../supabase-sync.js?v=691');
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

function renderHomeQtyValueProductRow(product, qty, value) {
  return `
    <div class="report-qty-value-row report-qty-value-row--product home-cat-product-row" role="row">
      <span class="report-qty-value-name">${escapeHtml(product.name)}</span>
      <span class="report-qty-value-num">${formatHomeProductQty(product, qty)}</span>
      <span class="report-qty-value-num">${formatMoney(value)}</span>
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

/** רווח גולמי: ערך ללקוח פחות עלות (חומרי גלם + אריזה + נוספות) לפי המחירים שבכרטיס המוצר. */
function computeHomeProfit(allProducts, byProduct) {
  let cost = 0;
  const missing = [];
  for (const p of allProducts || []) {
    const c = productProductionCost(p, byProduct);
    if (!(c.qty > 0)) continue;
    cost += c.cost;
    if (!(c.cost > 0)) missing.push(p.name);
  }
  return { cost: Math.round(cost), missing };
}

function shiftDay(iso, n) {
  return addDays(iso, n);
}

function shiftMonth(monthIso, n) {
  const { year, month } = parseMonthValue(monthIso);
  const d = new Date(year, month - 1 + n, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

async function buildCategorySections(categories, allProducts, activeProducts, totals, targetPeriod, periodLabel, isDay) {
  let html = '';
  for (const cat of categories) {
    const { qty, value: catValue } = sumCategoryTotals(cat.id, activeProducts, totals.byProduct);
    if (qty === 0) continue;
    const catTarget = await getTarget('category', cat.id, targetPeriod);
    const targetLabel = targetPeriod === 'daily' ? 'יעד יומי' : 'יעד חודשי';

    const productLines = activeProducts
      .filter((p) => p.categoryId === cat.id)
      .map((p) => {
        const { qty: pQty, value: pVal } = productProductionValue(p, totals.byProduct);
        if (pQty === 0) return '';
        return renderHomeQtyValueProductRow(p, pQty, pVal);
      })
      .filter(Boolean)
      .join('');

    const productTable = productLines ? `
      <div class="report-qty-value-block home-cat-product-list">
        ${productLines}
      </div>` : '';

    html += `
      <div class="card home-cat-card" data-cat-id="${cat.id}" role="button" tabindex="0" aria-label="היסטוריית ייצור — ${escapeHtml(cat.name)}">
        <div class="home-cat-header">
          <span class="category-chip" style="${categoryChipStyle(cat.color, cat.id)}">${escapeHtml(cat.name)}</span>
          <span class="home-cat-totals">${formatPortionCount(qty)} יח' · <strong>${formatMoney(catValue)}</strong></span>
          <span class="home-cat-open-hint" aria-hidden="true">›</span>
        </div>
        ${catTarget > 0 ? homeTargetBar(qty, catTarget, targetLabel, { compact: true }) : ''}
        ${productTable || `<p class="home-cat-empty">${periodLabel}</p>`}
      </div>`;
  }
  return html;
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

function buildMaterialsUsageSection(usage, { isDay, periodLabel }) {
  const title = isDay ? 'חומרי גלם בשימוש · יומי' : 'חומרי גלם בשימוש · חודשי';
  const qtyHint = isDay
    ? 'לפי המנות שתועדו ביום זה × כמויות המתכון'
    : 'לפי המנות שתועדו בחודש זה × כמויות המתכון';
  const items = usage?.items || [];
  const categories = usage?.categories || [];
  const skipped = usage?.skippedPortions || usage?.skippedProducts || [];

  if (!items.length) {
    if (!skipped.length) return '';
    const skipHint = `יש מנות בלי מתכון מקושר (${skipped.slice(0, 3).map((p) => escapeHtml(p.name)).join(', ')}${skipped.length > 3 ? '…' : ''})`;
    return `
      <div class="section-header home-section-header">
        <h2>${title}</h2>
      </div>
      <p class="home-section-subtitle">${qtyHint}</p>
      <div class="card home-materials-card">
        <p class="home-cat-empty">${skipHint}</p>
      </div>`;
  }

  const grouped = categories.length > 1;
  const body = grouped
    ? categories.map((cat) => `
        <div class="home-materials-cat">${escapeHtml(cat.categoryName)}</div>
        <ul class="home-materials-list">
          ${cat.items.map((item) => `
            <li class="home-materials-item">
              <span class="home-materials-name">${escapeHtml(item.name)}</span>
              <span class="home-materials-qty">${escapeHtml(formatMaterialUsageQty(item.totalQty, item.unitKind))}</span>
            </li>`).join('')}
        </ul>`).join('')
    : `<ul class="home-materials-list">
        ${items.map((item) => `
          <li class="home-materials-item">
            <span class="home-materials-name">${escapeHtml(item.name)}</span>
            <span class="home-materials-qty">${escapeHtml(formatMaterialUsageQty(item.totalQty, item.unitKind))}</span>
          </li>`).join('')}
      </ul>`;

  const skipNote = skipped.length
    ? `<p class="home-materials-hint">לא נכללו ${skipped.length} מנות בלי מתכון מקושר</p>`
    : '';

  return `
    <div class="section-header home-section-header">
      <h2>${title}</h2>
    </div>
    <p class="home-section-subtitle">${qtyHint}</p>
    <div class="card home-materials-card">
      ${body}
      <p class="home-materials-hint">סה"כ ${items.length} חומרי גלם</p>
      ${skipNote}
    </div>`;
}

function bindCategoryCardClicks(container) {
  container.querySelectorAll('.home-cat-card').forEach((card) => {
    const open = () => {
      container.dataset.homeCategoryHistory = card.dataset.catId;
      renderHome(container);
    };
    card.addEventListener('click', open);
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        open();
      }
    });
  });
}

export async function renderHome(container) {
  scheduleHomeCloudRefresh(container);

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
  const profitValue = Math.round((Number(totals.totalValue) || 0) - profit.cost);
  const targetTitle = isDay ? 'יעד יומי' : 'יעד חודשי';
  const qtyLabel = isDay ? 'ייצור יומי (יח\')' : 'ייצור החודש (יח\')';
  const valueLabel = isDay ? 'ערך יומי' : 'ערך החודש';
  const profitLabel = isDay ? 'רווח גולמי היום' : 'רווח גולמי החודש';
  const missingCostNote = profit.missing.length
    ? `<p class="home-profit-warn">⚠️ ל-${profit.missing.length} ${profit.missing.length === 1 ? 'מוצר' : 'מוצרים'} אין עלות (${profit.missing.slice(0, 3).map(escapeHtml).join(', ')}${profit.missing.length > 3 ? '…' : ''}) — הרווח בפועל נמוך יותר</p>`
    : '';

  const categorySectionTitle = isDay ? 'ייצור יומי לפי קטגוריה' : 'ייצור חודשי לפי קטגוריה';
  const noProductionHint = isDay ? 'אין ייצור ביום זה' : 'אין ייצור בחודש זה';

  const categorySections = await buildCategorySections(
    categories, allProducts, activeProducts, totals, targetPeriod, periodLabel, isDay
  );

  const processSection = buildProcessSection(processLogs, catMap, viewMode, periodLabel);
  const activeFlowsSection = buildActiveFlowsSection(
    activeRuns.filter((run) => !isProcessRun(run)),
    catMap,
    productMap,
    groupMap,
  );
  let staleDays;
  try {
    staleDays = await (await import('../db.js?v=691')).getStaleAlertDays();
  } catch {
    staleDays = undefined;
  }
  const staleRunsBanner = buildStaleRunsBanner(activeRuns, staleDays);
  const activeMaterialsSection = buildActiveMaterialsSection(activeRuns);
  let expiryBanner = '';
  try {
    expiryBanner = expiryBannerHTML(await listExpiryNotices(today));
  } catch (err) {
    console.warn('process expiry', err);
  }
  let stockExpiryBanner = '';
  try {
    stockExpiryBanner = await buildStockExpiryBanner(todayISO());
  } catch (err) {
    console.warn('stock expiry', err);
  }
  const materialsSection = buildMaterialsUsageSection(materialUsage, { isDay, periodLabel });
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

    ${expiryBanner}
    ${stockExpiryBanner}
    ${renderOrderReminderBannerHTML(orderReminder)}
    ${restoreModeWarning ? `<div class="card" style="border-color:var(--danger)"><p class="form-hint" style="color:var(--danger);margin:0;line-height:1.5"><strong>מצב שחזור.</strong> ${escapeHtml(restoreModeWarning)}</p></div>` : ''}
    ${duplicateWarning ? `<div class="card" style="border-color:var(--danger)"><p class="form-hint" style="color:var(--danger);margin:0;line-height:1.5"><strong>התראת תקלה.</strong> ${escapeHtml(duplicateWarning)}</p></div>` : ''}

    <div class="stat-grid home-stat-grid">
      <div class="stat-box stat-box-clickable ${isDay ? 'stat-box-day' : ''}" id="home-open-prod-list" role="button" tabindex="0" title="לחץ לרשימת ייצור">
        <div class="stat-value">${formatDecimal(totals.total)}</div>
        <div class="stat-label">${qtyLabel}</div>
        <span class="stat-open-hint">לחץ לרשימה ›</span>
      </div>
      <div class="stat-box ${isDay ? 'stat-box-day' : ''}">
        <div class="stat-value">${formatMoney(totals.totalValue)}</div>
        <div class="stat-label">${valueLabel}</div>
      </div>
      <div class="stat-box home-profit-box ${profitValue < 0 ? 'is-loss' : ''}">
        <div class="home-profit-main">
          <div class="stat-value">${formatMoney(profitValue)}</div>
          <div class="stat-label">${profitLabel}</div>
        </div>
        <div class="home-profit-calc">ערך ${formatMoney(Math.round(Number(totals.totalValue) || 0))} − עלות ${formatMoney(profit.cost)}</div>
        ${missingCostNote}
      </div>
    </div>

    ${staleRunsBanner}

    ${totalTarget > 0 ? `
    <div class="card home-target-card">
      ${homeTargetBar(totals.total, totalTarget, targetTitle)}
    </div>` : ''}

    <div class="section-header home-section-header">
      <h2>${categorySectionTitle}</h2>
    </div>
    ${categories.length === 0
      ? '<div class="empty-state"><p>הוסף קטגוריות במסך מוצרים</p></div>'
      : (categorySections || `<div class="empty-state"><p>${noProductionHint}</p></div>`)}

    ${materialsSection}

    ${activeFlowsSection}
    ${activeMaterialsSection}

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

  bindCategoryCardClicks(container);

  container.querySelector('[data-order-reminder-go]')?.addEventListener('click', async () => {
    sessionStorage.setItem('yitzurSupplierTab', 'order');
    const { navigateToWorkspace } = await import('../app.js?v=691');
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
  document.getElementById('home-open-prod-list')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      openProdList();
    }
  });

  const openHomeRun = async (btnOrCard) => {
    const main = document.getElementById('main-content');
    const runId = btnOrCard.dataset.runId;
    if (!runId) return;
    if (btnOrCard.dataset.runDate) main.dataset.selectedDate = btnOrCard.dataset.runDate;
    main.dataset.view = 'run';
    main.dataset.runId = runId;
    const { navigate } = await import('../app.js?v=691');
    navigate('process');
  };

  container.querySelectorAll('.home-stale-finish').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      if (btn.disabled) return;
      btn.disabled = true;
      try {
        const { openFinishBatchForRun } = await import('./process.js?v=691');
        await openFinishBatchForRun(Number(btn.dataset.runId), () => renderHome(container));
      } catch (err) {
        showToast(err.message || 'שגיאה');
      } finally {
        btn.disabled = false;
      }
    });
  });

  container.querySelectorAll('.home-flow-open').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      await openHomeRun(btn);
    });
  });

  container.querySelectorAll('.home-flow-card--clickable').forEach((card) => {
    card.addEventListener('click', async (e) => {
      if (e.target.closest('button, a, input, select, textarea, label')) return;
      await openHomeRun(card);
    });
    card.addEventListener('keydown', async (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        await openHomeRun(card);
      }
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
  bindExpiryBanner();
  container.querySelector('#home-stale-days-edit')?.addEventListener('click', async () => {
    (await import('./stale-days-ui.js?v=691')).openStaleDaysEditor({ onSaved: () => renderHome(container) });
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
