import { bindMissingPreps, bindRunChecklists, flowsMissingPreps, missingPrepsHTML, runChecklistHTML } from './flow-checklists.js?v=822';
import { openSplitMaterial } from './split-material-ui.js?v=822';
import { compareProductsByCatalog, compareCategoriesByCatalog, compareFlowsByCatalog } from '../catalog-order.js?v=822';
import {
  getProductsCatalogLayout, getCategoryGroups, getProducts, getCategories, getAllFlowsOverview,
  getFlowStepsForFlow, resolveFlows,
  duplicateFlow,
  getFlowPortionPresets,
  startProductionRun, getProductionRun, getActiveProductionRuns,
  getAllProductionRuns,
  getProductionRunsForFlow, getFlowProductsHistory, getFlow,
  deleteProductionRun, updateProductionRunDetails,
  completeAllRunSteps,
  syncProductionRunWithFlow, syncAllActiveProductionRuns,
  addRunStepPortionBatch, updateRunStepPortionBatch, deleteRunStepPortionBatch,
  getStepPortionBatches, getStepPortionTotal, portionBatchLineWeightKg,
  getRunPortionLogs, getRunMaterialProcessingLogs,
  addRunPortionLog, updateRunPortionLog, deleteRunPortionLog,
  addRunMaterialProcessingLog, deleteRunMaterialProcessingLog,
  computeRunMetrics, aggregateRunsMetrics,
  getRunSettings, setRunSettings, resolveNextJulianBatchNumber, getStaleAlertDays,
  getRunProductionEntries, addRunStepProductionEntry, removeRunStepProductionEntry,
  resolveProductionStepIndex,
  ensureRunPreparationChecks,
  ensureRunCleaningChecks,
  setRunPreparationChecked, setRunCleaningChecked,
  getLinkedProductsForFlow,
  productsForFlowRun, categoryIdsForFlowRun, categoriesForFlowLayout, relatedSizeCategories,
  productsMatchingFlowName,
  ensureProductWasteCategory, isProductWasteCategory, isWasteProductionEntry, WASTE_REASONS,
  getFlowAliasLookup, canonicalFlowIdForRun, flowIdsForCanonical, uniqueHistoryFlowOptions,
  uniqueFlowsByName,
  idsEqual, mapGetById, findLayoutCategory, findLayoutGroup,
  getSetting,
  db,
} from '../db.js?v=822';

function wirePortionIngredientsButtons(root, { onSaved } = {}) {
  import('../portion-ingredients.js?v=822').then(({ bindPortionIngredientsButtons }) => {
    bindPortionIngredientsButtons(root, { onSaved });
  }).catch((err) => {
    console.warn('portion-ingredients load failed', err);
  });
}

function portionCanIssueInventory(entry) {
  return !!(entry?.sourceRecipeId || entry?.sourceRawMaterialId || entry?.presetId) && !isReadyLog(entry);
}

/** מספרי מנה והורדה מהמלאי למנה שנרשמה. issue: false — מחזיר למלאי. */
async function syncPortionInventory(run, { stepIndex = null, batchIndex = null, logId = null, issue = true, quiet = false } = {}) {
  const { syncPortionStock } = await import('../auto-lots.js?v=822');
  const key = stepIndex == null ? null : portionBatchKey(getStepPortionBatches((await getProductionRun(run.id))?.steps[stepIndex])[batchIndex]);
  const res = await syncPortionStock(run.id, {
    stepIndex,
    issue,
    find: stepIndex == null ? (l) => Number(l.id) === Number(logId) : (b) => portionBatchKey(b) === key,
  });
  if (!res || quiet) return res;
  if (!issue) showToast('הוחזר למלאי ✓');
  else if (res.count) showToast(`ירדו מהמלאי ${res.count === 1 ? 'חומר אחד' : `${res.count} חומרים`}${res.short.length ? ` · חסר: ${res.short.map((x) => x.name).join(', ')}` : ' ✓'}`);
  return res;
}

/** המנה נשמרה גם אם המלאי לא ירד */
async function tryPortionInventory(run, opts) {
  try {
    return await syncPortionInventory(run, opts);
  } catch (err) {
    showToast(`המנה נשמרה · המלאי לא עודכן: ${err.message || 'שגיאה'}`);
    return null;
  }
}

function portionStockHTML(b, attrs, canEdit) {
  const mark = b.inventoryIssued ? '<span class="form-hint flow-portion-inv-issued" title="ירד מהמלאי">מלאי ✓</span>' : '';
  const short = (b.stockShort || []).length ? `<span class="pm-lot-bad">חסר במלאי: ${b.stockShort.map((x) => `${escapeHtml(x.name)} ${formatDecimal(x.qty)} ${escapeHtml(x.unit || '')}`).join(', ')}</span>` : '';
  const btn = canEdit && portionCanIssueInventory(b) && (b.inventoryIssued || b.stockShort)
    ? `<button type="button" class="btn btn-secondary btn-sm portion-stock-toggle" ${attrs} data-issue="${b.inventoryIssued ? '0' : '1'}">${b.inventoryIssued ? '↩ החזר למלאי' : '📦 הורד מהמלאי'}</button>` : '';
  return mark + short + btn;
}

/** זיהוי רשומת מנות בשלב (אין לה מספר משלה, והמיקום ברשימה משתנה) */
const portionBatchKey = (b) => encodeURIComponent([b?.recordedAt, b?.date, b?.name, b?.count].join('|')); // בלי גרשיים, נכנס למאפיין HTML

import { todayISO, localDateTimeISO, formatDate, showToast, escapeHtml, formatPortionCount, formatPortionWeightKg, formatProductQuantity, productRecordUsesKg, formatDuration, runDurationMs, isoToDateInput, isoToTimeInput, formatDateTime, formatDecimal, formatMoney, wrapDateInputWithToday, bindTodayDateButtons } from '../utils.js?v=822';
import { deleteWithUndo, finishDeleteIfLeft } from '../undo-delete.js?v=822';
import { inspectLocalCatalogHealth, formatCatalogDuplicateWarning, isCatalogUnsafe } from '../data-health.js?v=822';
import { formatRestoreModeWarning } from '../sync/restore-lock.js?v=822';
import { metricsProductionValueBreakdown } from '../calc.js?v=822';
import { openModal, closeModal, openActionsMenu } from '../modal.js?v=822';
import { requestAutoBackupNow } from '../backup-service.js?v=822';
import { renderSheetsStatusHTML, bindSheetsStatusEvents } from '../sheets-flow.js?v=822';
import { openEntryEditor } from './production-log.js?v=822';
import {
  bindSetupList, bindSetupParts, openNewProductFlow, openProductFlowMenu, productFlowCounts, productFlowRow,
  renderProductFlowEdit, setupListHTML, setupPartHTML,
} from './flow-setup.js?v=822';
import { renderReadyMaterialsHTML, bindReadyMaterials } from './ready-materials-ui.js?v=822';
import { openPlannedMaterials } from './planned-materials-ui.js?v=822';
import { bindDayMaterialsButton, dayMaterialsButtonHTML } from './day-materials-ui.js?v=822';
import { plannedMaterials } from '../planned-materials.js?v=822';
import { fillAutoLots, pullPending } from '../auto-lots.js?v=822';
import { finishMaterialsInfo } from '../finish-materials.js?v=822';
import { productionSnapshot } from '../late-materials.js?v=822';
import { askLateMaterials } from './late-materials-ui.js?v=822';
import { bindFinishMaterials, finishMaterialsHTML, saveFinishMaterials } from './finish-materials-ui.js?v=822';
import { isReadyLog } from '../ready-materials.js?v=822';
import { materialMatchesSearch } from '../kitchen-db.js?v=822';
import { changeRunPlan, joinRunPlan, loadRunPlan, plannedFirst } from '../run-plan.js?v=822';
import { bindRunPlan, needsFlowSteps, planBodyHTML, planChecksHTML, planOptionsHTML, planRowHTML, readPlanChecks } from './run-plan-ui.js?v=822';
import { trolleyPanelHTML, bindTrolleyPanel, trolleyProducts } from './trolleys-ui.js?v=822';
import { liveTrolleys, openTrolleys, productTrolleyKinds, trolleysForStepName, reconcileTrolleyEntries, bakeTimesForProducts } from '../trolleys.js?v=822';
import { getCurrentUserRole } from '../auth.js?v=822';
import { canManageFlows, PERMISSION_DENIED_MESSAGE } from '../permissions.js?v=822';
import { isProcessFlow, isProcessRun, formatStepParams, daysBetweenISO } from '../process-materials-math.js?v=822';
import { suggestRunFinishTime, isRecordOnlyStep, shownSteps } from '../calc.js?v=822';
import {
  bindMaterialModeTabs,
  bindMaterialsWorkspace,
  bindProcessSlot,
  getMaterialMode,
  setMaterialMode,
  showFinishedMaterial,
  renderMaterialsWorkspaceHTML,
  applyProcessFinish,
  finishStockHTML,
  processFinishInfo,
  processStationParts,
  runProcessAction,
  renderProductPortionUseHTML,
  bindProductPortionUse,
  autoWeightIfProcessDone,
  
} from './process-materials-ui.js?v=822';
import { HISTORY_PAGE, groupRunsByDate, runOpenChipHTML, runsTableHTML } from './run-rows.js?v=822';
import { issueProcessStock } from '../process-stock.js?v=822';

const FLOW_STEP_PORTIONS_ICON = `<span class="flow-step-portions-icon" aria-hidden="true"><svg class="flow-step-portions-scale" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M5 18h14"/><path d="M7 18l1.5-7h7L17 18"/><path d="M9 11V8a3 3 0 0 1 6 0v3"/></svg><span class="flow-step-portions-plus">+</span></span>`;

const RUN_COLLAPSE_STORAGE = 'yitzur-run-collapse-v3';

function getRunCollapseMap(runId) {
  try {
    return JSON.parse(sessionStorage.getItem(`${RUN_COLLAPSE_STORAGE}-${runId}`) || '{}');
  } catch {
    return {};
  }
}

function isRunSectionOpen(runId, key, defaultOpen = true) {
  const map = getRunCollapseMap(runId);
  if (Object.prototype.hasOwnProperty.call(map, key)) return !!map[key];
  return defaultOpen;
}

function setRunSectionOpen(runId, key, open) {
  const map = getRunCollapseMap(runId);
  map[key] = !!open;
  sessionStorage.setItem(`${RUN_COLLAPSE_STORAGE}-${runId}`, JSON.stringify(map));
}

/** יש עגלות באצווה, או שהוגדרה עגלה לאחד המוצרים — העגלות גלויות בראש המסך */
function runUsesTrolleys(run, products) {
  if (isProcessRun(run)) return false;
  if (liveTrolleys(run).length) return true;
  // אצווה ישנה שנרשמה לפי כמות — נשארת בדיוק כמו שהייתה
  if (run.status !== 'active' && run.date !== todayISO()) return false;
  return (products || []).some((p) => productTrolleyKinds(p).length);
}

function bindRunCollapse(container, runId) {
  container.querySelectorAll('details[data-run-collapse]').forEach((el) => {
    el.addEventListener('toggle', () => {
      setRunSectionOpen(runId, el.dataset.runCollapse, el.open);
    });
  });
  container.querySelectorAll('.flow-step-collapse-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const step = btn.closest('.flow-step');
      if (!step) return;
      const key = btn.dataset.collapseKey;
      const collapsed = !step.classList.contains('is-collapsed');
      step.classList.toggle('is-collapsed', collapsed);
      btn.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
      btn.title = collapsed ? 'הרחב סעיף' : 'מזער סעיף';
      if (key) setRunSectionOpen(runId, key, !collapsed);
    });
  });
}

function parseIdList(str) {
  try {
    const raw = JSON.parse(str || '[]');
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((id) => id != null && id !== '')
      .map((id) => {
        const n = Number(id);
        if (Number.isFinite(n) && n > 0 && String(n) === String(id).trim()) return n;
        return String(id);
      })
      .filter((id) => id !== 'NaN');
  } catch {
    return [];
  }
}

function applyFlowSelectionToStart(container, flow, layout) {
  container.dataset.selectedFlowId = String(flow.id);
  container.dataset.scopeType = 'category';
  container.dataset.selectedProduct = '';
  const related = categoriesForFlowLayout(flow, layout);
  if (related.length) {
    container.dataset.selectedGroup = String(related[0].groupId || flow.groupId || flow.categoryGroupId || '');
    container.dataset.selectedCategories = JSON.stringify(related.map((cat) => cat.id));
    return;
  }
  if (flow.targetType === 'category' && flow.categoryId) {
    const cat = findLayoutCategory(layout, { categoryId: flow.categoryId, categoryName: flow.targetLabel });
    container.dataset.selectedGroup = String(flow.groupId || flow.categoryGroupId || cat?.groupId || '');
    container.dataset.selectedCategories = JSON.stringify([flow.categoryId]);
  } else {
    const gid = flow.categoryGroupId || flow.groupId;
    container.dataset.selectedGroup = String(gid || '');
    const cats = (layout.allCategories || []).filter((c) => idsEqual(c.groupId, gid));
    container.dataset.selectedCategories = JSON.stringify(cats.map((c) => c.id));
  }
}

function resolveStartGroupContext(container, ctx, {
  selectedCategories: inputCategories,
  groupId: inputGroupId,
  scopeType,
  productId,
  selectedFlowId,
  allFlowsOverview,
} = {}) {
  const selectedCategories = inputCategories ?? parseIdList(container.dataset.selectedCategories);
  let groupId = inputGroupId ?? container.dataset.selectedGroup ?? '';

  if (!groupId && selectedCategories.length) {
    const cat = ctx.layout.allCategories.find((c) => c.id === selectedCategories[0]);
    if (cat?.groupId) groupId = String(cat.groupId);
  }
  if (!groupId && selectedFlowId && allFlowsOverview?.length) {
    const flow = allFlowsOverview.find((f) => String(f.id) === String(selectedFlowId));
    groupId = String(flow?.groupId || flow?.categoryGroupId || '');
  }

  const groupCategories = groupId
    ? ctx.layout.allCategories.filter((c) => idsEqual(c.groupId, groupId))
    : [];

  let scopeMode = 'group';
  if (scopeType === 'product') {
    if (productId) scopeMode = 'product';
  } else if (selectedCategories.length) {
    if (groupCategories.length) {
      const allGroupIds = groupCategories.map((c) => c.id);
      const allSelected = allGroupIds.every((id) => selectedCategories.includes(id));
      if (allSelected) scopeMode = 'group';
      else if (selectedCategories.length === 1) scopeMode = 'category';
      else scopeMode = 'categories';
    } else if (selectedCategories.length === 1) {
      scopeMode = 'category';
    } else {
      scopeMode = 'categories';
    }
  }

  return { groupId, selectedCategories, groupCategories, scopeMode };
}

function syncStartStateFromDOM(container) {
  const root = container || document;
  const activeFlow = root.querySelector?.('.start-flow-pick.is-active');
  if (activeFlow?.dataset.flowId) {
    container.dataset.selectedFlowId = activeFlow.dataset.flowId;
  }
  const groupSel = root.querySelector?.('#start-group');
  if (groupSel?.value) {
    container.dataset.selectedGroup = groupSel.value;
  }
  const checked = [...(root.querySelectorAll?.('.start-cat-check:checked') || [])];
  if (checked.length) {
    container.dataset.selectedCategories = JSON.stringify(
      checked.map((el) => Number(el.value)).filter(Boolean),
    );
  }
  const productSel = root.querySelector?.('#start-product');
  if (productSel?.value) {
    container.dataset.selectedProduct = productSel.value;
  }
}

function computeCanStartRun({
  scopeType,
  productId,
  selectedFlowId,
  stepCount,
  groupId,
  selectedCategories,
  selectedFlowOverview,
}) {
  if (!selectedFlowId || stepCount <= 0) return false;
  if (scopeType === 'product') return !!productId;
  if (groupId || selectedCategories.length) return true;
  if (selectedFlowOverview?.targetType === 'group') {
    return !!(selectedFlowOverview.categoryGroupId || selectedFlowOverview.groupId);
  }
  if (selectedFlowOverview?.categoryId) return true;
  return false;
}

function readStartViewState(container, ctx, allFlowsOverview) {
  syncStartStateFromDOM(container);
  const scopeType = container.dataset.scopeType || 'category';
  const productId = container.dataset.selectedProduct || '';
  const selectedFlowId = container.dataset.selectedFlowId || '';
  const date = document.getElementById('start-date')?.value
    || container.dataset.selectedDate
    || todayISO();
  const {
    groupId,
    selectedCategories,
    groupCategories,
    scopeMode,
  } = resolveStartGroupContext(container, ctx, {
    scopeType,
    productId,
    selectedFlowId,
    allFlowsOverview,
  });

  return {
    groupId,
    scopeType,
    selectedCategories,
    productId,
    selectedFlowId,
    date,
    scopeMode,
    groupCategories,
  };
}

function flowStillValidForGroup(flow, groupId) {
  if (!flow || !groupId) return false;
  const flowGroupId = String(flow.groupId || flow.categoryGroupId || '');
  return flowGroupId === String(groupId);
}

function compareProductCategories(a, b) {
  return (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.id - b.id;
}

function bucketFlowsForCatalog(flowsOverview, layout) {
  const flowsByCategory = new Map();
  const flowsByGroup = new Map();
  const otherFlows = [];
  const put = (map, id, flow) => {
    if (id == null || id === '') return false;
    const keys = [id, String(id)];
    const n = Number(id);
    if (Number.isFinite(n) && String(n) === String(id)) keys.push(n);
    let list = null;
    for (const key of keys) {
      if (map.has(key)) {
        list = map.get(key);
        break;
      }
    }
    if (!list) list = [];
    list.push(flow);
    for (const key of keys) map.set(key, list);
    return true;
  };

  for (const f of uniqueFlowsByName(flowsOverview)) {
    const cat = findLayoutCategory(layout, {
      categoryId: f.categoryId,
      categoryName: f.targetType === 'category' ? f.targetLabel : '',
    });
    if (cat && cat.id !== 'orphans') {
      put(flowsByCategory, cat.id, f);
      continue;
    }
    const group = findLayoutGroup(layout, {
      groupId: f.categoryGroupId || f.groupId,
      groupName: f.targetType === 'group' ? f.targetLabel : f.groupName,
    });
    if (group) {
      put(flowsByGroup, group.id, f);
      continue;
    }
    otherFlows.push(f);
  }

  return { flowsByCategory, flowsByGroup, otherFlows };
}

function renderFlowPickButtonHTML(f, selectedFlowId, options = {}) {
  const {
    pickExtraClass = 'start-flow-pick',
    showTargetMeta = false,
  } = options;
  const extraClass = pickExtraClass ? ` ${pickExtraClass}` : '';
  const meta = showTargetMeta
    ? `${escapeHtml(f.targetLabel)} · ${f.stepCount} שלבים`
    : `${f.stepCount} שלבים`;
  return `
    <button type="button" class="manage-flow-pick${extraClass}${String(f.id) === String(selectedFlowId) ? ' is-active' : ''}"
      data-flow-id="${f.id}"
      data-target-type="${f.targetType}"
      data-group-id="${f.groupId || f.categoryGroupId || ''}"
      data-category-id="${f.categoryId || ''}">
      <span class="manage-flow-pick-name">${escapeHtml(f.name)}${f.isDefault ? ' ★' : ''}</span>
      <span class="manage-flow-pick-meta">${meta}</span>
    </button>`;
}

function renderFlowPickListHTML(flows, selectedFlowId, layout, options = {}) {
  const {
    emptyMessage,
    pickExtraClass = 'start-flow-pick',
    showTargetMeta = false,
    scopeGroupId = null,
    restrictCategoryId = null,
    requireSteps = false,
  } = options;

  const selectable = requireSteps ? flows.filter((f) => f.stepCount > 0) : flows;
  if (!selectable.length) {
    if (flows.length && requireSteps && flows.every((f) => f.stepCount <= 0)) {
      return '<p class="form-hint">יש תזרימים אך אין בהם שלבים — הוסף שלבים ב«הגדרת תזרימים»</p>';
    }
    return `<p class="form-hint">${emptyMessage || 'אין תזרימים — הגדר ב«הגדרת תזרימים»'}</p>`;
  }

  if (!layout) {
    return `
    <div class="flow-pick-list">
      ${selectable.map((f) => renderFlowPickButtonHTML(f, selectedFlowId, { pickExtraClass, showTargetMeta })).join('')}
    </div>`;
  }

  const { flowsByCategory, flowsByGroup, otherFlows } = bucketFlowsForCatalog(selectable, layout);
  const blocks = [];
  const groupsToWalk = scopeGroupId
    ? layout.groups.filter((g) => Number(g.id) === Number(scopeGroupId))
    : layout.groups;

  for (const group of groupsToWalk) {
    for (const cat of group.categories.slice().sort(compareProductCategories)) {
      if (restrictCategoryId && Number(cat.id) !== Number(restrictCategoryId)) continue;
      const catFlows = flowsByCategory.get(cat.id) || [];
      if (!catFlows.length) continue;
      blocks.push(`
        <div class="flow-pick-category-block">
          <div class="flow-pick-category-label">${escapeHtml(cat.name)}</div>
          ${catFlows.map((f) => renderFlowPickButtonHTML(f, selectedFlowId, { pickExtraClass, showTargetMeta })).join('')}
        </div>`);
    }
    if (!restrictCategoryId) {
      const groupFlows = flowsByGroup.get(group.id) || [];
      if (groupFlows.length) {
        blocks.push(`
          <div class="flow-pick-category-block">
            <div class="flow-pick-category-label">${escapeHtml(group.name)} · כל הקבוצה</div>
            ${groupFlows.map((f) => renderFlowPickButtonHTML(f, selectedFlowId, { pickExtraClass, showTargetMeta })).join('')}
          </div>`);
      }
    }
  }

  if (!scopeGroupId && !restrictCategoryId) {
    for (const cat of (layout.ungrouped || []).slice().sort(compareProductCategories)) {
      const catFlows = flowsByCategory.get(cat.id) || [];
      if (!catFlows.length) continue;
      blocks.push(`
        <div class="flow-pick-category-block">
          <div class="flow-pick-category-label">${escapeHtml(cat.name)}</div>
          ${catFlows.map((f) => renderFlowPickButtonHTML(f, selectedFlowId, { pickExtraClass, showTargetMeta })).join('')}
        </div>`);
    }
  }

  if (!scopeGroupId && !restrictCategoryId && otherFlows.length) {
    blocks.push(`
      <div class="flow-pick-category-block">
        <div class="flow-pick-category-label">אחר</div>
        ${otherFlows.map((f) => renderFlowPickButtonHTML(f, selectedFlowId, { pickExtraClass, showTargetMeta })).join('')}
      </div>`);
  }

  if (!blocks.length) {
    return `<p class="form-hint">${emptyMessage || 'אין תזרימים'}</p>`;
  }

  return `<div class="flow-pick-list flow-pick-list--grouped">${blocks.join('')}</div>`;
}

function openFlowHistoryView(container, flowId) {
  container.dataset.processScrollRestore = String(container.scrollTop || 0);
  container.dataset.view = 'flow-history';
  container.dataset.flowHistoryId = String(flowId);
  renderProcess(container);
}

function restoreProcessScrollIfNeeded(container) {
  const raw = container.dataset.processScrollRestore;
  if (raw == null || raw === '') return;
  const y = Number(raw);
  delete container.dataset.processScrollRestore;
  if (!Number.isFinite(y) || y <= 0) return;
  requestAnimationFrame(() => {
    container.scrollTop = y;
  });
}

function openFlowInManageView(container, flowId) {
  container.dataset.view = 'manage';
  container.dataset.manageFlowId = String(flowId);
  renderProcess(container);
}

function runTitle(run, catMap, productMap, groupMap) {
  if (isProcessRun(run)) return `${escapeHtml(run.flowName || 'חומר בתהליך')} · חומר בתהליך`;
  const flowPrefix = run.flowName ? `${escapeHtml(run.flowName)} · ` : '';
  if (run.productId && productMap.get(run.productId)) {
    const p = productMap.get(run.productId);
    return `${flowPrefix}${escapeHtml(p.name)} (${escapeHtml(catMap.get(p.categoryId) || '')})`;
  }
  const ids = run.categoryIds?.length ? run.categoryIds : (run.categoryId ? [run.categoryId] : []);
  const names = ids.map((id) => catMap.get(id)).filter(Boolean);
  if (run.scopeMode === 'group' && run.categoryGroupId) {
    const gName = groupMap?.get(run.categoryGroupId) || 'קבוצה';
    return `${flowPrefix}📁 ${escapeHtml(gName)} · ${names.length} קטגוריות`;
  }
  if (names.length > 1) return `${flowPrefix}${escapeHtml(names.join(', '))}`;
  return `${flowPrefix}${escapeHtml(catMap.get(run.categoryId) || names[0] || 'קטגוריה')}`;
}

function runStartDateIso(run) {
  if (run.startedAt) return String(run.startedAt).slice(0, 10);
  return run.date || '';
}

function formatRunTimestamp(iso, fallbackDate) {
  if (!iso) return fallbackDate ? formatDate(fallbackDate) : '—';
  const formatted = formatDateTime(iso);
  if (formatted && formatted !== '—') return formatted;
  return formatDate(String(iso).slice(0, 10) || fallbackDate || '');
}

function renderRunTimeSectionHTML(run) {
  const runDurMs = runDurationMs(run);
  const runDurationLabel = runDurMs != null
    ? `${formatDuration(runDurMs)}${run.status === 'active' ? ' (בתהליך)' : ''}`
    : '—';
  const canEdit = run.status === 'active' || run.status === 'completed';
  return `
    <div class="flow-run-time-section">
      <div class="flow-run-time-rows">
        <div class="flow-run-dates-row">
          <span class="flow-run-dates-label">התחלה</span>
          <span class="flow-run-dates-value">${formatRunTimestamp(run.startedAt, run.date)}</span>
        </div>
        <div class="flow-run-dates-row">
          <span class="flow-run-dates-label">סיום</span>
          <span class="flow-run-dates-value">${run.completedAt ? formatRunTimestamp(run.completedAt) : '—'}</span>
        </div>
        <div class="flow-run-dates-row">
          <span class="flow-run-dates-label">משך כולל</span>
          <span class="flow-run-dates-value">⏱ ${runDurationLabel}</span>
        </div>
      </div>
      <p class="form-hint" style="margin:10px 0 0">ההתחלה נרשמת ברגע שלוחצים «התחל תזרים». הסיום נרשם כשלוחצים «סיימתי את האצווה».</p>
      <div class="flow-run-time-actions">
        ${canEdit ? `<button type="button" class="btn btn-secondary btn-sm" id="edit-run-time">ערוך זמנים</button>` : ''}
      </div>
    </div>`;
}

function runDatesLabel(run) {
  const start = formatRunTimestamp(run.startedAt, run.date);
  if (run.status === 'completed' && run.completedAt) {
    return `${start} → ${formatRunTimestamp(run.completedAt)}`;
  }
  return `התחיל ${start}`;
}

function batchPrefix(batchNumber) {
  return batchNumber ? `אצווה ${escapeHtml(batchNumber)} · ` : '';
}

function stepPortionLabel(step) {
  if (!step.tracksPortions) return '';
  const total = getStepPortionTotal(step);
  if (total == null) return '';
  const batches = getStepPortionBatches(step);
  if (batches.some((b) => b.name)) {
    const names = [...new Set(batches.filter((b) => b.name).map((b) => b.name))];
    return `${formatPortionCount(total)} מנות · ${names.join(', ')}`;
  }
  if (step.portionSize == null) return `${formatPortionCount(total)} מנות`;
  const unit = step.portionUnit === 'weight' ? 'ק"ג' : "יח'";
  const size = step.portionUnit === 'weight' ? formatDecimal(step.portionSize) : step.portionSize;
  return `${formatPortionCount(total)} מנות × ${size} ${unit}`;
}

function portionPresetOptionLabel(p) {
  const star = (p.sourceRecipeId || p.sourceRawMaterialId) ? '★ ' : '';
  const extra = p.extra ? ` · ${p.extra}` : '';
  return `${star}${p.name} (${p.weight} ק"ג${extra})`;
}

function portionPresetHasRecipe(p) {
  return !!p?.sourceRecipeId;
}

/** כתובת דף האצווה הציבורי (לפי מזהה הענן), או '' אם האצווה עוד לא סונכרנה. */
async function runPublicUrl(run) {
  const [{ getMetaByLocal }, { batchPublicUrl }] = await Promise.all([
    import('../sync/id-map.js?v=822'),
    import('../app-qr.js?v=822'),
  ]);
  const meta = await getMetaByLocal('productionRuns', run.id);
  return meta?.syncId ? batchPublicUrl(meta.syncId) : '';
}

/** מדבקות 100×80 לאצווה: מוצר לכל מדבקה, תמונה + ezpx, שיתוף / הדפסה. */
async function openRunLabelModal(run, listProducts, runEntries) {
  const isProcess = isProcessRun(run);
  const [labelLib, { createQrDataUrl }, {
    resolveProductShelfLifeFields, computeProductAllergensFromComposition, resolveLabelAllergens,
    formatMayContainLine, PRODUCT_ALLERGENS, sanitizeProductAllergenIds, computeIngredientsAllergens,
    manualAllergenDiff, manualAllergenDiffText, getRawMaterials,
    resolveProductStorageConditionId, productStorageConditionLabel,
  }] = await Promise.all([
    import('../batch-label.js?v=822'),
    import('../app-qr.js?v=822'),
    import('../kitchen-db.js?v=822'),
  ]);
  const { db, getSetting, setSetting, saveRunLabelInfo } = await import('../db.js?v=822');
  const sourceIds = [...(run.processUseCopies || []), ...(run.processPulls || [])].map((x) => Number(x.sourceRunId)).filter(Boolean);
  const sourceRuns = new Map((await db.productionRuns.bulkGet([...new Set(sourceIds)])).filter(Boolean).map((r) => [Number(r.id), r]));
  const linked = labelLib.linkedMaterialRuns(run, (id) => sourceRuns.get(Number(id)));
  let mayContainIds = [];
  try { mayContainIds = sanitizeProductAllergenIds(await getSetting('labelMayContain')); } catch { mayContainIds = []; }
  const url = await runPublicUrl(run);
  const qrDataUrl = url ? await createQrDataUrl(url, { cellSize: 5, margin: 0 }) : '';
  const producedIds = new Set((runEntries || []).map((e) => Number(e.productId)));
  const preChecked = (p) => producedIds.has(Number(p.id))
    || (!producedIds.size && (listProducts.length === 1 || Number(p.id) === Number(run.productId)));

  const pickerHTML = !isProcess && listProducts.length ? `
    <div class="form-group">
      <label>אילו מוצרים? (מדבקה לכל מוצר)</label>
      <div class="run-label-products">
        ${listProducts.map((p) => `
          <label class="run-label-product">
            <input type="checkbox" value="${p.id}" ${preChecked(p) ? 'checked' : ''}>
            <span>${escapeHtml(p.name)}</span>
          </label>`).join('')}
      </div>
    </div>` : '';

  openModal({
    title: `מדבקה · אצווה ${escapeHtml(run.processBatchCode || run.batchNumber || '')}`,
    bodyHTML: `
      ${pickerHTML}
      <details class="run-label-may">
        <summary>«עלול להכיל» — לכל המדבקות${mayContainIds.length ? ` (${mayContainIds.length})` : ''}</summary>
        <p class="form-hint">חומרים שיש במפעל ועלולים לעבור למוצר (למשל אגוזים, שומשום). נשמר פעם אחת לכל המדבקות.</p>
        <div class="mat-allergen-chips">
          ${PRODUCT_ALLERGENS.map((a) => `<label class="mat-allergen-chip"><input type="checkbox" class="run-label-may-cb" value="${a.id}" ${mayContainIds.includes(a.id) ? 'checked' : ''}><span>${escapeHtml(a.label)}</span></label>`).join('')}
        </div>
      </details>
      ${url ? '' : '<p class="form-hint" style="color:var(--danger)">האצווה עוד לא נשמרה בענן — המדבקה תצא בלי ברקוד. נסה שוב בעוד רגע.</p>'}
      <div class="run-label-previews" id="run-label-previews"><p class="form-hint">מכין מדבקה…</p></div>
      <label class="ml-field run-label-count-field">כמה מדבקות${!isProcess && listProducts.length > 1 ? ' מכל מוצר' : ''}
        <span class="ml-stepper"><button type="button" class="btn btn-secondary" id="run-label-less" aria-label="פחות">−</button>
          <input type="number" id="run-label-count" min="1" max="${labelLib.MAX_BATCH_LABELS}" step="1" inputmode="numeric" value="1">
          <button type="button" class="btn btn-secondary" id="run-label-more" aria-label="עוד">+</button></span></label>
      <p class="form-hint">גודל 100×80 מ״מ. <strong>ezpx</strong> נפתח בתוכנת GoLabel עם הכמות שנבחרה, ושם ממלאים את ${isProcess ? 'מספר המנה' : 'מספר העגלה'}; <strong>תמונה</strong> מדפיסים מכל מקום.</p>`,
    footerHTML: `
      <button type="button" class="btn btn-secondary" id="run-label-share-ezpx">📤 ezpx</button>
      <button type="button" class="btn btn-secondary" id="run-label-share-png">📤 תמונה</button>
      <button type="button" class="btn btn-primary" id="run-label-print">🖨 הדפס</button>`,
  });

  const countInput = document.getElementById('run-label-count');
  const count = () => labelLib.labelCount(countInput?.value);
  const stepCount = (d) => { countInput.value = labelLib.labelCount(count() + d); };
  document.getElementById('run-label-less')?.addEventListener('click', () => stepCount(-1));
  document.getElementById('run-label-more')?.addEventListener('click', () => stepCount(1));
  countInput?.addEventListener('change', () => stepCount(0));

  let current = [];
  let currentProducts = [];
  let printedAt = '';
  const allergenCache = new Map();
  const specLib = await import('../product-spec.js?v=822');
  let matList = null;
  const materials = async () => { matList ??= await getRawMaterials(); return matList; };
  const allergenInfo = async (p) => {
    const key = Number(p.id);
    if (!allergenCache.has(key)) {
      let computed = null;
      try { computed = await computeProductAllergensFromComposition(key); } catch { computed = null; }
      const diff = manualAllergenDiff(p, computed);
      const spec = await specLib.productIngredientSpec(key, await materials()).catch(() => null);
      // «עלול להכיל» ממפרטי חומרי הגלם — נוסף להגדרה הכללית של המפעל
      allergenCache.set(key, { ...resolveLabelAllergens(p, computed), mayIds: sanitizeProductAllergenIds(computed?.mayContainIds), ingredients: spec?.text || '', diff: diff ? manualAllergenDiffText(diff) : '' });
    }
    return allergenCache.get(key);
  };
  // תזרים חומרים: האלרגנים לפי המתכון שלו ולפי התזרימים שהוא מושך מהם
  const processInfo = async () => {
    if (!allergenCache.has('process')) {
      const { processFlowComposition } = await import('../process-materials.js?v=822');
      const flow = run.flowId ? await db.flows.get(Number(run.flowId)) : null;
      const lines = await processFlowComposition(flow);
      const mats = await materials();
      const computed = computeIngredientsAllergens(lines, mats);
      allergenCache.set('process', {
        ...resolveLabelAllergens(null, { ...computed, ingredientCount: computed.count }),
        mayIds: computed.mayContainIds,
        ingredients: specLib.buildIngredientSpec(lines, mats).text,
      });
    }
    const info = allergenCache.get('process');
    return {
      name: String(run.flowName || 'חומר בתהליך').trim(),
      ingredients: info.ingredients,
      allergens: info.ok ? info.line : '',
      allergenWarn: info.ok ? '' : info.reason.replace('למוצר', 'לתזרים'),
      mayContain: formatMayContainLine([...mayContainIds, ...info.mayIds], info.ok ? info.ids : []),
    };
  };
  const selectedProducts = async () => {
    if (isProcess) return [await processInfo()];
    if (!listProducts.length) return [];
    const ids = new Set([...document.querySelectorAll('.run-label-product input:checked')].map((i) => Number(i.value)));
    const chosen = listProducts.filter((p) => ids.has(Number(p.id)));
    const infos = await Promise.all(chosen.map(allergenInfo));
    return chosen.map((p, i) => ({
      name: p.name,
      ingredients: infos[i].ingredients,
      allergenDiff: infos[i].diff,
      allergens: infos[i].ok ? infos[i].line : '',
      allergenWarn: infos[i].ok ? '' : infos[i].reason,
      mayContain: formatMayContainLine([...mayContainIds, ...(infos[i].mayIds || [])], infos[i].ok ? infos[i].ids : []),
      shelf: resolveProductShelfLifeFields(p),
      unitWeightKg: p.priceUnit === 'kg' ? null : p.unitWeightKg,
      storage: productStorageConditionLabel(resolveProductStorageConditionId(p)) || String(p.storageConditions || '').trim(),
      soldByKg: p.priceUnit === 'kg',
    }));
  };
  const setButtons = (on) => {
    ['run-label-share-ezpx', 'run-label-share-png', 'run-label-print'].forEach((id) => {
      const b = document.getElementById(id);
      if (b) b.disabled = !on;
    });
  };
  const refresh = async () => {
    const box = document.getElementById('run-label-previews');
    if (!box) return;
    const products = await selectedProducts();
    if (!isProcess && listProducts.length && !products.length) {
      current = [];
      box.innerHTML = '<p class="form-hint">סמן לפחות מוצר אחד.</p>';
      setButtons(false);
      return;
    }
    currentProducts = products;
    printedAt = labelLib.localStamp();
    const labels = labelLib.buildBatchLabels(run, { products, url, isProcess, linked, printedAt });
    current = await Promise.all(labels.map(async (label) => {
      const canvas = await labelLib.renderLabelCanvas(label, qrDataUrl);
      return { label, canvas, dataUrl: canvas.toDataURL('image/png') };
    }));
    const warns = products.filter((p) => p.allergenWarn);
    const diffs = products.filter((p) => p.allergenDiff);
    const missing = isProcess ? [] : products.map((p) => ({
      name: p.name,
      fields: [!p.soldByKg && !(Number(p.unitWeightKg) > 0) && 'משקל יחידה', !p.shelf?.value && 'תוקף', !p.storage && 'תנאי אחסון'].filter(Boolean),
    })).filter((m) => m.fields.length);
    box.innerHTML = current.map((c) => `<img class="run-label-img" src="${c.dataUrl}" alt="${escapeHtml(c.label.title)}">`).join('')
      + (missing.length ? `<p class="form-hint run-label-allergen-warn">⚠️ לא יודפס כי חסר בכרטיס המוצר: ${missing.map((m) => `${escapeHtml(m.name)} — ${m.fields.join(', ')}`).join(' · ')}</p>` : '')
      + (warns.length ? `<p class="form-hint run-label-allergen-warn">⚠️ בלי שורת אלרגנים: ${warns.map((p) => `${escapeHtml(p.name)} (${escapeHtml(p.allergenWarn)})`).join(' · ')}.
        מסמנים ב«ספקים → עריכה → ⚠️ אלרגנים», או ידנית בכרטיס המוצר.</p>` : '');
    if (diffs.length) {
      box.insertAdjacentHTML('beforeend', `<p class="form-hint run-label-allergen-warn">⚠️ סימון ידני שלא תואם לחומרי הגלם: ${diffs.map((p) => `${escapeHtml(p.name)} (${escapeHtml(p.allergenDiff)})`).join(' · ')}. מתקנים בכרטיס המוצר ← אלרגנים.</p>`);
    }
    setButtons(true);
  };
  document.querySelectorAll('.run-label-may-cb').forEach((input) => input.addEventListener('change', async () => {
    mayContainIds = [...document.querySelectorAll('.run-label-may-cb:checked')].map((i) => i.value);
    try {
      await setSetting('labelMayContain', mayContainIds);
    } catch (err) {
      showToast(err.message || 'שמירה נכשלה');
    }
    refresh().catch((err) => showToast(err.message || 'שגיאה'));
  }));
  document.querySelectorAll('.run-label-product input').forEach((input) => input.addEventListener('change', () => {
    refresh().catch((err) => showToast(err.message || 'שגיאה'));
  }));
  // שעת ההדפסה נקבעת ברגע הלחיצה, ונשמרת באצווה כדי שדף הסריקה יציג אותה
  const issue = (action) => async () => {
    setButtons(false);
    try {
      await refresh();
      if (!current.length || await action() === 'cancelled') return;
      await saveRunLabelInfo(run.id, {
        printedAt,
        products: currentProducts.map(({ name, allergens, mayContain, ingredients }) => ({ name, allergens, mayContain, ingredients })),
      });
    } catch (err) {
      showToast(err.message || 'שגיאה');
    } finally {
      setButtons(current.length > 0);
    }
  };
  document.getElementById('run-label-share-png')?.addEventListener('click', issue(async () => {
    const files = await Promise.all(current.map(async (c) => new File(
      [await labelLib.canvasToPngBlob(c.canvas)], `${labelLib.labelFileBase(c.label)}.png`, { type: 'image/png' },
    )));
    const res = await labelLib.shareOrDownloadFiles(files);
    if (res === 'downloaded') showToast(`${files.length} מדבקות הורדו ✓`);
    return res;
  }));
  document.getElementById('run-label-share-ezpx')?.addEventListener('click', issue(async () => {
    const files = current.map((c) => new File(
      [labelLib.buildEzpx(c.label, { count: count() })], `${labelLib.labelFileBase(c.label)}.ezpx`, { type: 'application/xml' },
    ));
    const res = await labelLib.shareOrDownloadFiles(files, { title: 'מדבקות GoLabel' });
    if (res === 'downloaded') showToast(`${files.length} קבצי ezpx הורדו ✓`);
    return res;
  }));
  document.getElementById('run-label-print')?.addEventListener('click', issue(() => {
    labelLib.printLabelImages(current.flatMap((c) => Array(count()).fill(c.dataUrl)));
  }));
  await refresh();
}

/** ברקוד QR לאצווה → דף ציבורי לתצוגה בלבד, נפתח בכל מכשיר. */
async function openRunQrModal(run) {
  const [{ getMetaByLocal }, { createQrDataUrl, batchPublicUrl, copyTextToClipboard }] = await Promise.all([
    import('../sync/id-map.js?v=822'),
    import('../app-qr.js?v=822'),
  ]);
  const meta = await getMetaByLocal('productionRuns', run.id);
  const code = run.processBatchCode || run.batchNumber || '';
  const title = run.flowName || (isProcessRun(run) ? 'חומר בתהליך' : 'אצווה');
  if (!meta?.syncId) {
    openModal({
      title: 'ברקוד לאצווה',
      bodyHTML: '<p class="form-hint">האצווה עוד לא נשמרה בענן. ודא שיש אינטרנט, חכה רגע ונסה שוב.</p>',
      footerHTML: '<button type="button" class="btn btn-secondary modal-cancel">סגור</button>',
    });
    document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);
    return;
  }
  const url = batchPublicUrl(meta.syncId);
  const dataUrl = await createQrDataUrl(url, { cellSize: 8, margin: 3 });
  openModal({
    title: `ברקוד · אצווה ${escapeHtml(code)}`,
    bodyHTML: `
      <div class="run-qr-label" id="run-qr-label">
        <img src="${dataUrl}" alt="ברקוד לאצווה" class="run-qr-img">
        <div class="run-qr-code" dir="ltr">${escapeHtml(code)}</div>
        <div class="run-qr-title">${escapeHtml(title)}</div>
        <div class="run-qr-date">${escapeHtml(formatDate(run.date || todayISO()))}</div>
      </div>
      <p class="form-hint" style="margin-top:10px">סריקה בכל טלפון פותחת את דף האצווה — <strong>תצוגה בלבד</strong>, בלי התחברות: פרטי המוצר, חומרים בתהליך, שלבים ומספרי מנה. בלי מחירים ועלויות.</p>`,
    footerHTML: `
      <button type="button" class="btn btn-secondary" id="run-qr-copy">🔗 העתק קישור</button>
      <button type="button" class="btn btn-secondary" id="run-qr-open">👁 תצוגה</button>
      <button type="button" class="btn btn-primary" id="run-qr-print">🖨 הדפס</button>`,
  });
  document.getElementById('run-qr-copy')?.addEventListener('click', async () => {
    try { await copyTextToClipboard(url); showToast('הקישור הועתק ✓'); } catch { showToast(url); }
  });
  document.getElementById('run-qr-open')?.addEventListener('click', () => window.open(url, '_blank', 'noopener'));
  document.getElementById('run-qr-print')?.addEventListener('click', async () => {
    const { printReportElement } = await import('../report-page-export.js?v=822');
    printReportElement(document.getElementById('run-qr-label'));
  });
}

/** כרטיס בולט לסגירת אצווה בלחיצה אחת. */
function countRunLots(run) {
  let n = 0;
  for (const log of getRunPortionLogs(run)) n += (log.ingredientBatches || []).filter((b) => String(b.packagingBatchNumber || '').trim()).length;
  for (const step of run.steps || []) {
    for (const b of getStepPortionBatches(step)) n += (b.ingredientBatches || []).filter((x) => String(x.packagingBatchNumber || '').trim()).length;
  }
  for (const g of run.materialLots || []) n += (g.lots || []).filter((l) => String(l.code || '').trim()).length;
  return n;
}

/** הכנות וניקיון של האצווה שעוד לא סומנו */
async function openRunChecks(run) {
  if (!run.flowId) return [];
  try {
    const [prep, clean] = await Promise.all([ensureRunPreparationChecks(run.id), ensureRunCleaningChecks(run.id)]);
    return [...prep.map((c) => ({ id: c.id, set: setRunPreparationChecked, checked: c.checked })),
      ...clean.map((c) => ({ id: c.id, set: setRunCleaningChecked, checked: c.checked }))].filter((c) => !c.checked);
  } catch (err) {
    console.warn('finish checks', err);
    return [];
  }
}

async function markRunChecks(checks) {
  for (const c of checks) await c.set(c.id, true);
}

/**
 * חלון הסיום — אחד לכל סוגי האצוות.
 * אצוות חומר: גם משקל, תוקף והורדה מהמלאי, באותה לחיצה.
 */
async function openFinishBatchModal(run, runEntries, productMap, onDone) {
  const info = isProcessRun(run) ? await processFinishInfo(run.id) : null;
  const units = (runEntries || []).filter((e) => !isWasteProductionEntry(e, productMap.get(e.productId)))
    .reduce((sum, e) => sum + (Number(e.quantity) || 0), 0);
  const lots = countRunLots(run);
  const left = (run.steps || []).filter((s) => s.status !== 'completed').length;
  const { at, lastAt } = suggestRunFinishTime(run, { entries: runEntries });
  const atIso = localDateTimeISO(at);
  const lastIso = lastAt ? localDateTimeISO(lastAt) : '';
  const openChecks = await openRunChecks(run);
  const used = info ? null : await finishMaterialsInfo(run.id).catch((err) => {
    console.warn('finish materials', err);
    showToast('החומרים לא נטענו לחלון הסיום. אפשר לרשום אותם ב«מנות»');
    return null;
  });
  const checks = [
    info ? '' : (units ? `✓ ייצור שנרשם: ${runQuantityLabel(runEntries, productMap)}` : '⚠ לא נרשם ייצור באצווה הזו'),
    lots ? `✓ נרשמו ${lots} מספרי מנה` : used?.ready.some((r) => r.lots.length) ? '✓ מספרי המנה יירשמו בסיום, לפי הרשימה למטה' : '⚠ לא נרשמו מספרי מנה של חומרי גלם',
    left ? (left === 1 ? '• שלב אחד יסומן כהושלם' : `• ${left} שלבים יסומנו כהושלמו`) : '✓ כל השלבים הושלמו',
  ].filter(Boolean);
  openModal({
    title: `סיום ${escapeHtml(info ? run.flowName || 'אצווה' : 'אצווה')} ${escapeHtml(run.processBatchCode || run.batchNumber || '')}`,
    bodyHTML: `
      <ul class="run-finish-checks">${checks.map((c) => `<li class="${c.startsWith('⚠') ? 'is-warn' : ''}">${escapeHtml(c)}</li>`).join('')}</ul>
      <div class="form-group">
        <label>${info ? 'מתי החומר היה מוכן?' : 'מתי האצווה הסתיימה?'}</label>
        <div style="display:flex;gap:8px">
          <input type="date" id="run-finish-date" value="${isoToDateInput(atIso)}">
          <input type="time" id="run-finish-time" value="${isoToTimeInput(atIso)}">
        </div>
        ${lastIso ? `<button type="button" class="btn btn-secondary btn-sm run-finish-last" id="run-finish-last" title="אם האצווה הסתיימה מזמן ורק נשכחה פתוחה">↩ הפעולה האחרונה: ${escapeHtml(formatRunTimestamp(lastIso))}</button>` : ''}
      </div>
      ${openChecks.length ? `<label class="run-finish-stock"><input type="checkbox" id="run-finish-checks-all"> ✓ הכול נעשה: ${openChecks.length === 1 ? 'משימה אחת' : `${openChecks.length} משימות`} של הכנות וניקיון</label>` : ''}
      ${info ? `
      <div class="run-finish-pair">
        <div class="form-group">
          <label for="run-finish-kg">משקל (ק״ג)</label>
          <input type="number" id="run-finish-kg" min="0.001" step="0.001" inputmode="decimal" value="${info.kg || ''}">
          <p class="form-hint">${info.isAuto ? 'לפי המתכון. שקלתם? תקנו' : (info.kg ? 'המשקל שנרשם' : 'בלי משקל אי אפשר לשייך למוצר')}</p>
        </div>
        <div class="form-group">
          <label for="run-finish-expires">תוקף</label>
          <input type="date" id="run-finish-expires" value="${info.expiresAt || ''}">
          <p class="form-hint">${escapeHtml(info.expirySource)}</p>
        </div>
      </div>
      <div id="run-finish-stock-box"></div>` : finishMaterialsHTML(used)}`,
    footerHTML: `
      <button type="button" class="btn btn-secondary modal-cancel">ביטול</button>
      <button type="button" class="btn btn-primary" id="run-finish-confirm">✓ סיים אצווה</button>`,
  });
  const dateInput = document.getElementById('run-finish-date');
  const timeInput = document.getElementById('run-finish-time');
  const stockBox = document.getElementById('run-finish-stock-box');
  let stockTurn = 0;
  const refreshStock = async () => {
    if (!stockBox) return;
    stockTurn += 1;
    const turn = stockTurn;
    const wanted = document.getElementById('run-finish-stock')?.checked ?? true;
    const html = await finishStockHTML(info.run, `${dateInput.value}T${timeInput.value || '00:00'}:00`).catch((err) => {
      console.warn('finish stock', err);
      return '';
    });
    if (turn !== stockTurn) return;
    stockBox.innerHTML = html;
    const box = document.getElementById('run-finish-stock');
    if (box) box.checked = wanted;
  };
  const body = document.getElementById('modal-body');
  bindFinishMaterials(body, used);
  document.getElementById('run-finish-last')?.addEventListener('click', () => {
    dateInput.value = isoToDateInput(lastIso);
    timeInput.value = isoToTimeInput(lastIso);
    dateInput.dispatchEvent(new Event('change'));
  });
  await refreshStock();
  if (info) [dateInput, timeInput].forEach((input) => input.addEventListener('change', refreshStock));
  document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);
  const confirmBtn = document.getElementById('run-finish-confirm');
  confirmBtn?.addEventListener('click', async () => {
    if (confirmBtn.disabled) return;
    confirmBtn.disabled = true;
    const takeStock = !!document.getElementById('run-finish-stock')?.checked;
    try {
      if (info) {
        if (document.getElementById('run-finish-pull')?.checked) await pullPending(run.id);
        // המלאי יכול להשתנות מאז הפתיחה: מספר המנה שנרשם לבד = מה שבאמת יורד עכשיו
        await fillAutoLots(run.id).catch((err) => console.warn('auto lots', err));
      }
      if (info && !(await applyProcessFinish(info, {
        kg: document.getElementById('run-finish-kg').value,
        expiresAt: document.getElementById('run-finish-expires').value,
      }))) {
        confirmBtn.disabled = false;
        return;
      }
      await saveFinishMaterials(body, used);
      if (document.getElementById('run-finish-checks-all')?.checked) await markRunChecks(openChecks);
      await completeAllRunSteps(run.id, { completedDate: dateInput?.value || '', completedTime: timeInput?.value || '' });
      await autoWeightIfProcessDone(run.id);
    } catch (err) {
      confirmBtn.disabled = false;
      showToast(err.message || 'שגיאה');
      return;
    }
    let note = `אצווה ${run.processBatchCode || run.batchNumber || ''} נסגרה ✓`;
    if (takeStock) {
      try {
        const { rows } = await issueProcessStock(run.id);
        note += rows.length === 1 ? ' · חומר אחד ירד מהמלאי' : ` · ירדו מהמלאי ${rows.length} חומרים`;
      } catch (err) {
        note += ` · המלאי לא ירד: ${err.message || 'שגיאה'}`;
      }
    }
    requestAutoBackupNow().catch(() => {});
    closeModal();
    showToast(note);
    if (isProcessRun(run)) showFinishedMaterial(run.id);
    onDone?.();
    if (isProcessRun(run)) openSplitMaterial(run.id, onDone).catch((err) => console.warn('split material', err));
  });
}

/** סיום אצווה מבחוץ (מסך הבית) — אותו חלון ואותה פעולה כמו «✓ סיים אצווה» בתוך התזרים. */
export async function openFinishBatchForRun(runId, onDone) {
  const run = await getProductionRun(runId);
  if (!run) {
    showToast('האצווה לא נמצאה');
    return;
  }
  if (run.status === 'completed') {
    showToast('האצווה כבר הסתיימה');
    onDone?.();
    return;
  }
  const [runEntries, products] = await Promise.all([getRunProductionEntries(run.id), getProducts(true)]);
  const productMap = new Map(products.map((p) => [p.id, p]));
  await openFinishBatchModal(run, runEntries, productMap, onDone);
}

/** מספרי מנה של חומרי גלם לכל מנה ממתכון: כמה חסרים, והרשימה לרישום */
function runLotEntries(run, presets = []) {
  const recipePresetIds = new Set(presets.filter(portionPresetHasRecipe).map((p) => Number(p.id)));
  const isRecipe = (b) => b?.presetId && (b.fromRecipe || recipePresetIds.has(Number(b.presetId)));
  const items = [];
  for (const b of getRunPortionLogs(run)) {
    if (!isRecipe(b)) continue;
    items.push({
      name: b.name || 'מנה', count: b.count, date: b.date,
      lots: (b.ingredientBatches || []).filter((x) => String(x.packagingBatchNumber || '').trim()).length,
      attrs: `class="btn btn-sm run-portion-batch-list-btn" data-run-id="${run.id}" data-log-id="${b.id}" data-preset-id="${b.presetId}" data-portion-name="${escapeHtml(b.name || '')}"`,
    });
  }
  (run.steps || []).forEach((step, stepIndex) => {
    if (!step.tracksPortions) return;
    getStepPortionBatches(step).forEach((b, batchIndex) => {
      if (!isRecipe(b)) return;
      items.push({
        name: b.name || 'מנה', count: b.count, date: b.date,
        lots: (b.ingredientBatches || []).filter((x) => String(x.packagingBatchNumber || '').trim()).length,
        attrs: `class="btn btn-sm run-step-portion-batch-list-btn" data-run-id="${run.id}" data-step="${stepIndex}" data-batch="${batchIndex}" data-preset-id="${b.presetId}" data-portion-name="${escapeHtml(b.name || '')}"`,
      });
    });
  });
  const missing = items.filter((i) => !i.lots).length;
  const bodyHTML = items.length
    ? `<ul class="run-lot-entry-list">${items.map((i) => `
        <li>
          <span>${i.lots ? '✓' : '⚠'} <strong>${escapeHtml(i.name)}</strong>${i.count ? ` × ${formatPortionCount(i.count)}` : ''}${i.date ? ` · ${escapeHtml(formatDate(i.date))}` : ''}</span>
          <button type="button" ${i.attrs.replace('class="btn btn-sm', `class="btn btn-sm ${i.lots ? 'btn-secondary' : 'btn-primary'}`)}>${i.lots ? `✏️ ${i.lots} מספרים` : '+ מספרי מנה'}</button>
        </li>`).join('')}</ul>`
    : '<p class="form-hint" style="margin:0">אחרי שרושמים מנה ממתכון — כאן רושמים את מספרי המנה מהאריזות.</p>';
  return { total: items.length, missing, bodyHTML };
}

function portionPresetIsLinked(p) {
  return !!(p?.sourceRecipeId || p?.sourceRawMaterialId);
}

function stepPortionBatchesHTML(step, stepIndex, { canAdd = false, canEdit = false, presets = [], runId = null } = {}) {
  if (!step.tracksPortions) return '';
  const batches = getStepPortionBatches(step);
  const total = getStepPortionTotal(step);
  const hasPresets = presets.length > 0;
  const editable = canEdit || canAdd;
  const recipePresets = presets.filter(portionPresetHasRecipe);

  return `
    <div class="flow-portion-batches" data-step-batches="${stepIndex}">
      ${batches.length ? `
        <ul class="flow-portion-batch-list">
          ${batches.map((b, batchIndex) => {
    const batchRows = (b.ingredientBatches || []).filter((x) => String(x.packagingBatchNumber || '').trim());
    const listBtn = b.presetId && runId && (b.fromRecipe || recipePresets.some((p) => Number(p.id) === Number(b.presetId)))
      ? `<button type="button" class="btn btn-secondary btn-sm run-step-portion-batch-list-btn"
            data-run-id="${runId}" data-step="${stepIndex}" data-batch="${batchIndex}"
            data-preset-id="${b.presetId}" data-portion-name="${escapeHtml(b.name || '')}"
            title="רשימת חומרי גלם ומספר מנה על האריזה">
            📋 רשימה${batchRows.length ? ` (${batchRows.length})` : ''}
          </button>`
      : '';
    return `
            <li class="flow-portion-batch-item" data-batch-index="${batchIndex}">
              ${!editable ? `<span class="flow-portion-batch-date">${formatDate(b.date)}</span>` : ''}
              ${`
                <span class="flow-portion-batch-name">${b.fromRecipe ? '<span class="flow-preset-recipe-star" title="ממתכון">★</span> ' : ''}${escapeHtml(b.name || 'מנה')}</span>
                ${portionStockHTML(b, `data-step="${stepIndex}" data-batch="${batchIndex}"`, editable)}
                ${b.weight != null ? `<span class="flow-portion-batch-weight">${b.weight} ק"ג</span>` : ''}
                ${b.extra ? `<span class="flow-portion-batch-extra">${escapeHtml(b.extra)}</span>` : ''}
              `}
              ${editable ? `
                <label class="flow-portion-batch-count-edit">
                  × <input type="number" class="flow-portion-batch-count-input" min="0.1" step="0.1" inputmode="decimal"
                    value="${b.count}" data-step="${stepIndex}" data-batch="${batchIndex}" aria-label="מספר מנות">
                </label>
                <div class="flow-portion-batch-date-edit">
                  ${wrapDateInputWithToday(`<input type="date" class="flow-portion-batch-date-input" value="${b.date || ''}"
                    data-step="${stepIndex}" data-batch="${batchIndex}" aria-label="תאריך">`, { compact: true })}
                </div>
                <button type="button" class="btn btn-danger btn-sm flow-portion-batch-del" data-step="${stepIndex}" data-batch="${batchIndex}" data-rec="${portionBatchKey(b)}" title="הסר">🗑</button>
              ` : `
                <span class="flow-portion-batch-count">× ${formatPortionCount(b.count)}</span>
              `}
              ${b.note ? `<span class="flow-portion-batch-note">${escapeHtml(b.note)}</span>` : ''}
              ${listBtn}
              ${renderIngredientBatchesSummaryHTML(b.ingredientBatches, b.date || '')}
            </li>`;
  }).join('')}
        </ul>
        ${total != null ? `<p class="flow-portion-batch-total">סה"כ: <strong>${formatPortionCount(total)}</strong> מנות</p>` : ''}
      ` : `<p class="form-hint" style="margin:0">${hasPresets ? 'טרם נרשמו מנות — בחר מנה מהרשימה' : 'טרם נרשמו מנות — לחץ + להוספה'}</p>`}
      ${canAdd ? `
        <button type="button" class="btn btn-secondary btn-sm flow-portion-add-toggle" data-step="${stepIndex}">
          + הוסף מנות
        </button>
        <div class="flow-portion-add-form hidden" data-step-add-form="${stepIndex}">
          ${hasPresets ? `
            <div class="form-group" style="margin:8px 0 6px">
              <label>בחר מנה</label>
              <select class="flow-portion-add-preset">
                <option value="">בחר מנה...</option>
                ${presets.map((p) => `<option value="${p.id}" data-from-recipe="${p.sourceRecipeId ? '1' : '0'}" data-recipe-id="${p.sourceRecipeId || ''}" data-preset-name="${escapeHtml(p.name || '')}">${escapeHtml(portionPresetOptionLabel(p))}</option>`).join('')}
              </select>
            </div>
            <div class="flow-portion-packaging-actions" hidden>
              <button type="button" class="btn btn-secondary btn-sm flow-portion-ingredients-btn flow-portion-packaging-list-btn"
                data-preset-id="" data-portion-name=""
                title="רשום מספר מנה על האריזה לכל חומר גלם">
                📋 רשימת חומרי גלם — מספר מנה
              </button>
              <p class="form-hint" style="margin:6px 0 0">לכל חומר גלם במתכון — רשום את מספר המנה שעל האריזה</p>
            </div>` : ''}
          <div class="form-group" style="margin:8px 0 6px">
            <label>כמה מנות השתמשת?</label>
            <input type="number" class="flow-portion-add-count" min="0.1" step="0.1" inputmode="decimal" placeholder="5 או 0.3">
            <p class="form-hint" style="margin-top:4px">אפשר מ-0.1 — לתוספות קטנות שלא מנצלות מנה שלמה</p>
          </div>
          <div class="form-group" style="margin-bottom:8px">
            <label>תאריך</label>
            ${wrapDateInputWithToday(`<input type="date" class="flow-portion-add-date" value="${todayISO()}">`)}
          </div>
          <button type="button" class="btn btn-primary btn-sm flow-portion-add-save" data-step="${stepIndex}" style="width:100%">
            שמור מנות
          </button>
        </div>` : ''}
    </div>`;
}

function renderIngredientBatchesSummaryHTML(batches = [], day = '') {
  const rows = (batches || []).filter((b) => String(b.packagingBatchNumber || '').trim());
  if (!rows.length) return '';
  const byIng = new Map();
  for (const b of rows) {
    const key = `${b.recipeIngredientId || ''}:${b.name || 'חומר גלם'}`;
    if (!byIng.has(key)) {
      byIng.set(key, {
        name: b.name || 'חומר גלם',
        supplierName: b.supplierName || '',
        numbers: [],
        auto: !!b.auto,
        expired: new Set(),
      });
    }
    const entry = byIng.get(key);
    const num = String(b.packagingBatchNumber).trim();
    if (!entry.numbers.includes(num)) entry.numbers.push(num);
    if (b.expiresAt && b.expiresAt < day) entry.expired.add(num);
    if (b.supplierName) entry.supplierName = b.supplierName;
  }
  return `
    <ul class="run-portion-ing-batch-summary">
      ${[...byIng.values()].map((e) => `
        <li class="run-portion-ing-batch-summary-item">
          <span class="run-portion-ing-batch-summary-name">${escapeHtml(e.name)}</span>
          <span class="run-portion-ing-batch-summary-nums">${e.numbers.map((n) => (e.expired.has(n) ? `<b class="pm-lot-bad">${escapeHtml(n)} ⛔ פג תוקף</b>` : escapeHtml(n))).join(' · ')}${e.auto ? ' <small class="pm-lot-auto">🤖 אוטומטי</small>' : ''}</span>
          ${e.supplierName ? `<span class="run-portion-ing-batch-summary-sup">${escapeHtml(e.supplierName)}</span>` : ''}
        </li>`).join('')}
    </ul>`;
}

function resolveRunCategoryIds(run, flow, categories, products) {
  return categoryIdsForFlowRun(run, flow, categories, products);
}

function filterCategoriesForRun(run, categories, flow, products) {
  const wasteCats = (categories || []).filter((c) => isProductWasteCategory(c));
  const catIds = resolveRunCategoryIds(run, flow, categories, products);
  const scoped = catIds.length
    ? categories.filter((c) => catIds.some((id) => idsEqual(c.id, id)))
    : [];
  const seen = new Set(scoped.map((c) => String(c.id)));
  for (const w of wasteCats) {
    if (!seen.has(String(w.id))) scoped.push(w);
  }
  return scoped;
}

async function filterProductsForRun(run, products, categories) {
  const flow = run.flowId ? await getFlow(run.flowId) : null;
  const catIds = resolveRunCategoryIds(run, flow, categories, products);
  let categoryProducts = products.filter((p) => catIds.some((id) => idsEqual(p.categoryId, id)));
  const flowCat = flow?.categoryId
    ? categories.find((c) => idsEqual(c.id, flow.categoryId))
    : null;
  const relatedSizeProducts = relatedSizeCategories(categories, flowCat)
    .flatMap((cat) => products.filter((p) => idsEqual(p.categoryId, cat.id)));
  const relatedNameProducts = productsMatchingFlowName(products, flow);
  if (run.productId) {
    const one = categoryProducts.filter((p) => idsEqual(p.id, run.productId));
    if (one.length) categoryProducts = one;
  }
  const wasteProducts = products.filter((p) => isProductWasteCategory(
    categories.find((c) => idsEqual(c.id, p.categoryId)),
  ));
  let linkedProducts = [];
  if (run.flowId) {
    linkedProducts = (await getLinkedProductsForFlow(run.flowId))
      .map((row) => row.product)
      .filter(Boolean);
  }
  return productsForFlowRun({
    linkedProducts, categoryProducts, relatedSizeProducts, relatedNameProducts, wasteProducts,
  })
    .sort((a, b) => compareProductsByCatalog(a, b) || a.id - b.id);
}

function runProdCategoryKey(stepIndex) {
  return `runProdCat_${stepIndex}`;
}

async function confirmDeleteRun(container, run) {
  if (!confirm('למחוק את התהליך? כל רישומי הייצור שתועדו בו יימחקו, והחומרים שירדו חוזרים למלאי ולאצוות. אי אפשר לבטל.')) return;
  try {
    await deleteProductionRun(run.id);
    requestAutoBackupNow().catch(() => {});
    showToast('התהליך ורישומי הייצור נמחקו');
    container.dataset.view = 'list';
    delete container.dataset.runId;
    renderProcess(container);
  } catch (err) {
    showToast(err.message || 'שגיאה');
  }
}

function mergeRunListProducts(scopedProducts, runEntries, productMap) {
  const seen = new Set();
  const merged = [];
  for (const p of scopedProducts) {
    if (p && !seen.has(p.id)) {
      seen.add(p.id);
      merged.push(p);
    }
  }
  for (const e of runEntries) {
    const p = productMap.get(e.productId);
    if (p && !seen.has(p.id)) {
      seen.add(p.id);
      merged.push(p);
    }
  }
  return merged;
}

function stepProductionPanelHTML({
  stepIndex,
  prodDate,
  selectedCategory,
  selectedFormProduct,
  listProductFilter,
  scopedCategories,
  scopedProducts,
  runEntries,
  catMap,
  productMap,
  canAdd,
  canManageEntries,
  run = null,
  trolleyProductId = '',
  wasteChecked = false,
  plannedIds = new Set(),
}) {
  const listProducts = mergeRunListProducts(scopedProducts, runEntries, productMap);
  const multiProducts = listProducts.length > 1;
  const singleProduct = listProducts.length === 1 ? listProducts[0] : (scopedProducts.length === 1 ? scopedProducts[0] : null);
  const filteredProducts = selectedCategory
    ? listProducts.filter((p) => String(p.categoryId) === selectedCategory)
    : listProducts;
  const formProducts = multiProducts ? filteredProducts : (singleProduct ? [singleProduct] : []);
  const productOptions = planOptionsHTML(formProducts, plannedIds, selectedFormProduct);

  let entries = [...runEntries];
  if (listProductFilter) {
    entries = entries.filter((e) => String(e.productId) === listProductFilter);
  }

  const formProduct = multiProducts
    ? mapGetById(productMap, selectedFormProduct || formProducts[0]?.id)
    : singleProduct;
  const qtyIsKg = productRecordUsesKg(formProduct);
  const wasteDefault = wasteChecked || isProductWasteCategory(scopedCategories.find((c) => String(c.id) === String(selectedCategory)))
    || isProductWasteCategory(scopedCategories.find((c) => idsEqual(c.id, formProduct?.categoryId)));

  const listFilterHTML = multiProducts ? `
    <div class="form-group" style="margin-bottom:8px">
      <label for="step-${stepIndex}-prod-filter">סינון רשימה לפי מוצר</label>
      <select id="step-${stepIndex}-prod-filter" class="flow-prod-list-filter" data-step="${stepIndex}">
        <option value="">הכל (${runEntries.length})</option>
        ${listProducts.map((p) => `<option value="${p.id}" ${String(p.id) === listProductFilter ? 'selected' : ''}>${escapeHtml(p.name)}</option>`).join('')}
      </select>
    </div>` : '';

  const trolleysHTML = run && !runUsesTrolleys(run, scopedProducts) ? trolleyPanelHTML(run, { products: scopedProducts, selectedId: trolleyProductId, canAdd, plannedIds }) : '';
  // כשעובדים בעגלות — טופס הכמות הכוללת סגור, כדי שלא ירשמו פעמיים
  const usesTrolleys = !!run && runUsesTrolleys(run, scopedProducts);

  return `
    ${trolleysHTML}
    <div class="flow-production-panel" data-step-production="${stepIndex}">
      ${canAdd ? `
        <details class="flow-production-manual"${usesTrolleys ? '' : ' open'}><summary>כמות כוללת / פחת (בלי עגלה)</summary>
        <form class="flow-production-form" data-step="${stepIndex}">
          <div class="form-group">
            <label for="step-${stepIndex}-prod-date">תאריך</label>
            ${wrapDateInputWithToday(`<input type="date" id="step-${stepIndex}-prod-date" class="flow-prod-date" value="${prodDate}" required>`)}
          </div>
          ${multiProducts ? `
            ${scopedCategories.length > 1 ? `
            <div class="form-group">
              <label for="step-${stepIndex}-prod-category">קטגוריה</label>
              <select id="step-${stepIndex}-prod-category" class="flow-prod-category" ${scopedCategories.length === 0 ? 'disabled' : ''}>
                <option value="">כל הקטגוריות</option>
                ${scopedCategories.map((c) => `<option value="${c.id}" ${String(c.id) === selectedCategory ? 'selected' : ''}>${escapeHtml(c.name)}</option>`).join('')}
              </select>
            </div>` : ''}
            <div class="form-group">
              <label for="step-${stepIndex}-prod-product">מוצר</label>
              <select id="step-${stepIndex}-prod-product" class="flow-prod-product" required ${formProducts.length === 0 ? 'disabled' : ''}>
                <option value="">${formProducts.length ? 'בחר מוצר...' : 'אין מוצרים'}</option>
                ${productOptions}
              </select>
            </div>` : (singleProduct ? `
            <input type="hidden" id="step-${stepIndex}-prod-product" class="flow-prod-product" value="${singleProduct.id}">
            <p class="form-hint" style="margin-bottom:8px">מוצר: <strong>${escapeHtml(singleProduct.name)}</strong></p>` : `
            <p class="form-hint" style="margin-bottom:8px">אין מוצרים זמינים לתיעוד — הגדר מוצרים ב«מוצרים»</p>`)}
          <div class="form-group">
            <label for="step-${stepIndex}-prod-qty" class="flow-prod-qty-label">${qtyIsKg ? 'משקל (ק"ג)' : "כמות (יח')"}</label>
            <input type="number" id="step-${stepIndex}-prod-qty" class="flow-prod-qty" min="${qtyIsKg ? '0.001' : '1'}" step="${qtyIsKg ? '0.001' : '1'}" placeholder="${qtyIsKg ? '2.5' : '50'}" required>
          </div>
          <label class="checkbox-row flow-prod-waste-row">
            <input type="checkbox" class="flow-prod-waste" id="step-${stepIndex}-prod-waste"${wasteDefault ? ' checked' : ''}>
            <span>פחת מוצר — לא למכירה (יורד מהייצור)</span>
          </label>
          <button type="submit" class="btn btn-primary btn-sm flow-prod-submit" style="width:100%"${wasteDefault ? ' hidden' : ''}>+ הוסף ייצור</button>
          <div class="flow-prod-reasons"${wasteDefault ? '' : ' hidden'}>
            <p>מה קרה? נוגעים בסיבה והפחת נרשם</p>
            ${WASTE_REASONS.map((r) => `<button type="submit" class="btn btn-secondary btn-sm" value="${r}">${r}</button>`).join('')}
          </div>
        </form></details>` : ''}
      <div class="flow-production-entries">
        <div class="flow-production-entries-title">מה שנרשם (${entries.length})</div>
        ${listFilterHTML}
        ${entries.length === 0
    ? '<p class="form-hint" style="margin:8px 0 0">אין רישומים עדיין</p>'
    : entries.map((e) => {
      const p = productMap.get(e.productId);
      const waste = isWasteProductionEntry(e, p, scopedCategories.find((c) => idsEqual(c.id, p?.categoryId)));
      return `<div class="list-item flow-production-entry${waste ? ' flow-production-entry--waste' : ''}" data-entry-id="${e.id}">
        <div class="list-item-info">
          <div class="list-item-name">${waste ? '<span class="flow-waste-badge">פחת</span> ' : ''}${escapeHtml(p?.name || '—')}</div>
          <div class="list-item-meta">${formatDate(e.date)} · ${escapeHtml(catMap.get(p?.categoryId) || '')}${waste && e.wasteReason ? ` · ${escapeHtml(e.wasteReason)}` : ''}${e.trolleyIds?.length ? ' · 🛒 סכום העגלות' : ''}</div>
        </div>
        <div class="list-item-actions">
          <strong class="${waste ? 'flow-waste-qty' : ''}">${waste ? '−' : ''}${formatProductQuantity(p, e.quantity)}</strong>
          ${canManageEntries && !e.trolleyIds?.length ? `
            <button type="button" class="btn btn-secondary btn-sm btn-icon flow-prod-edit" data-step="${stepIndex}" data-id="${e.id}" title="ערוך">✏️</button>
            <button type="button" class="btn btn-danger btn-sm btn-icon flow-prod-del" data-step="${stepIndex}" data-id="${e.id}" title="מחק">🗑</button>` : ''}
        </div>
      </div>`;
    }).join('')}
      </div>
    </div>`;
}

/** שלב הכנה — לקריאה בלבד (סעיף 13). מה שנרשם בעבר בשלב (מנות, הערות) ממשיך להופיע. */
function renderPrepStep(run, step, number, portionPresets) {
  const params = formatStepParams(step);
  const here = isProcessRun(run) ? null : trolleysForStepName(run, step.stepName);
  const oldNotes = [step.notes, step.issues, step.improvements].map((x) => String(x || '').trim()).filter(Boolean).join(' · ');
  const oldPortions = getStepPortionBatches(step).length
    ? stepPortionBatchesHTML(step, run.steps.indexOf(step), { canAdd: false, canEdit: true, presets: portionPresets, runId: run.id })
    : (stepPortionLabel(step) ? `<div class="flow-step-detail">🍽 ${escapeHtml(stepPortionLabel(step))}</div>` : '');
  return `
    <li class="prep-step">
      <span class="prep-step-num" aria-hidden="true">${number}</span>
      <div class="prep-step-body">
        <span class="prep-step-name">${escapeHtml(step.stepName)}</span>
        ${params ? `<span class="flow-step-target">${escapeHtml(params)}</span>` : ''}
        ${here?.count ? `<span class="prep-step-trolleys">🛒 ${here.packed ? 'עגלות שנארזו' : 'עגלות כאן'}: ${here.count} · ${here.units.toLocaleString('he-IL')} יח׳</span>` : ''}
        ${step.stepDetail ? `<div class="flow-step-detail">${escapeHtml(step.stepDetail)}</div>` : ''}
        ${oldNotes ? `<div class="flow-step-detail">📝 ${escapeHtml(oldNotes)}</div>` : ''}
        ${oldPortions}
      </div>
    </li>`;
}

/** «590 יח׳ · 12 ק״ג» — מה שיוצר באצווה, בלי פחת */
function runQuantityLabel(entries, productMap, catMap) {
  let units = 0;
  let kg = 0;
  for (const e of entries || []) {
    const p = mapGetById(productMap, e.productId);
    if (isWasteProductionEntry(e, p, p ? { name: catMap?.get(p.categoryId) || '' } : null)) continue;
    if (productRecordUsesKg(p)) kg += Number(e.quantity) || 0;
    else units += Number(e.quantity) || 0;
  }
  return [units ? `${formatDecimal(units)} יח׳` : '', kg ? `${formatDecimal(kg)} ק״ג` : ''].filter(Boolean).join(' · ');
}

/** שורה לאצווה: תזרים, מספר אצווה, כמה יוצר. פתוחה — כמה זמן היא פתוחה */
function runRowHTML(run, entries, productMap, catMap) {
  const active = run.status === 'active';
  const trolleys = openTrolleys(run).length;
  const sub = [
    run.batchNumber ? `אצווה <bdi>${escapeHtml(run.batchNumber)}</bdi>` : '',
    runQuantityLabel(entries, productMap, catMap) || (active ? 'עוד לא נרשם ייצור' : ''),
    active && trolleys ? `🛒 ${trolleys} פתוחות` : '',
  ].filter(Boolean).join(' · ');
  return `
    <tr class="edit-row flow-run-item--clickable" data-run-id="${run.id}" data-run-date="${run.date || ''}" role="button" tabindex="0">
      <td><span class="stock-name">${escapeHtml(run.flowName || 'ללא תזרים')}</span><span class="stock-sub">${sub}</span></td>
      <td class="run-col-open">${active ? runOpenChipHTML(run) : ''}</td>
      <td class="edit-col-more"><button type="button" class="edit-more run-more" data-id="${run.id}" aria-label="פעולות לאצווה ${escapeHtml(run.batchNumber || '')}">⋯</button></td>
    </tr>`;
}

/** רישומי הייצור של כמה אצוות, לפי מזהה אצווה */
async function entriesByRun() {
  const map = new Map();
  for (const e of await db.productionEntries.toArray()) {
    if (!e.runId) continue;
    const key = Number(e.runId);
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(e);
  }
  return map;
}

function bindRunRows(container, runs) {
  bindOpenRunListClicks(container);
  container.querySelectorAll('.run-more').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const run = runs.find((r) => String(r.id) === btn.dataset.id);
      if (!run) return;
      openActionsMenu(`${run.flowName || 'אצווה'} · ${run.batchNumber || ''}`, [
        ['open', '📂 פתיחה'],
        ...(run.status === 'active' ? [['finish', '✓ סיום האצווה']] : []),
        ['report', '📄 דוח אצווה ועקיבות'],
        ['delete', '🗑 מחיקה', true],
      ], async (act) => {
        if (act === 'open') btn.closest('tr').click();
        else if (act === 'finish') await openFinishBatchForRun(run.id, () => renderProcess(container));
        else if (act === 'report') (await import('./trace-report.js?v=822')).openBatchReport(run.id);
        else if (act === 'delete') await confirmDeleteRun(container, run);
      });
    });
  });
}

function bindOpenRunListClicks(container) {
  const openRun = (runId, runDate) => {
    if (!runId) return;
    if (runDate) container.dataset.selectedDate = runDate;
    container.dataset.view = 'run';
    container.dataset.runId = String(runId);
    renderProcess(container);
  };

  container.querySelectorAll('.open-run').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      openRun(btn.dataset.id, btn.dataset.date);
    });
  });

  container.querySelectorAll('.flow-run-item--clickable').forEach((item) => {
    item.addEventListener('click', (e) => {
      if (e.target.closest('button, a, input, select, textarea, label')) return;
      openRun(item.dataset.runId, item.dataset.runDate);
    });
    item.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openRun(item.dataset.runId, item.dataset.runDate);
      }
    });
  });
}

/** אפשרויות סינון — תזרימים קיימים + תזרימים שנמחקו שעדיין יש להם תהליכים (במיוחד שהושלמו) */
function buildHistoryFlowOptions(runs = [], allFlows = [], lookup = null) {
  return uniqueHistoryFlowOptions(allFlows, runs, lookup);
}

const RUNS_HISTORY_FLOW_KEY = 'yitzurRunsHistoryFlowId';
const PROCESS_LIST_MODE_KEY = 'yitzurProcessListMode';

const PROCESS_LIST_MODES = ['active', 'history', 'build'];

function getProcessListMode() {
  const saved = sessionStorage.getItem(PROCESS_LIST_MODE_KEY);
  return PROCESS_LIST_MODES.includes(saved) ? saved : 'active';
}

function setProcessListMode(mode) {
  sessionStorage.setItem(PROCESS_LIST_MODE_KEY, PROCESS_LIST_MODES.includes(mode) ? mode : 'active');
}

/** תפריט עליון של עמדת תזרימי מוצר. */
function productFlowTabsHTML(listMode) {
  const tabs = [
    { id: 'active', label: 'הפעלה' },
    { id: 'history', label: 'היסטוריה' },
    { id: 'build', label: 'הגדרת תזרימים' },
  ];
  return `
    <div class="pm-tabs" role="tablist" aria-label="תצוגת תזרימים">
      ${tabs.map((tab) => `
        <button type="button" role="tab" class="pm-tab process-list-mode-tab${listMode === tab.id ? ' active' : ''}" data-list-mode="${tab.id}" aria-selected="${listMode === tab.id}">${tab.label}</button>`).join('')}
    </div>`;
}

function flowGroupIdForQuickList(flow, layout) {
  const direct = flow.groupId || flow.categoryGroupId;
  if (direct) return direct;
  const related = categoriesForFlowLayout(flow, layout);
  if (related.length && related[0].groupId) return related[0].groupId;
  if (flow.categoryId) {
    const cat = (layout.allCategories || []).find((c) => idsEqual(c.id, flow.categoryId));
    if (cat?.groupId) return cat.groupId;
  }
  return null;
}

/** תזרימים עם הקטגוריה הכללית שלהם, לפי סדר הקטלוג */
function flowsWithGroup(flows, layout) {
  const groups = layout.groups || [];
  const orderOf = (key) => (key === 'none' ? groups.length : groups.findIndex((g) => String(g.id) === key));
  return flows.map((flow) => {
    const gid = flowGroupIdForQuickList(flow, layout);
    const group = gid ? groups.find((g) => idsEqual(g.id, gid)) : null;
    return { flow, key: group ? String(group.id) : 'none', label: group ? group.name : 'אחר' };
  }).sort((a, b) => orderOf(a.key) - orderOf(b.key) || compareFlowsByCatalog(a.flow, b.flow));
}

/** התחלת אצווה — שורה לכל תזרים, חיפוש וסינון לפי קטגוריה כללית */
function renderProductFlowQuickListHTML(flows, layout) {
  if (!flows.length) {
    return '<p class="form-hint">אין תזרימים — מוסיפים ב«הגדרת תזרימים».</p>';
  }
  const rows = flowsWithGroup(flows, layout);
  const used = [...new Map(rows.map((r) => [r.key, r.label]))];
  const searchKey = (...parts) => escapeHtml(parts.filter(Boolean).join(' ').toLowerCase());
  return `
    <input type="search" id="pf-quick-search" class="pf-search" placeholder="חיפוש תזרים" aria-label="חיפוש תזרים" autocomplete="off" enterkeyhint="search">
    ${used.length > 1 ? `<div class="stock-chips pf-chips">
      <button type="button" class="stock-chip active" data-pf-group="">הכל</button>
      ${used.map(([key, label]) => `<button type="button" class="stock-chip" data-pf-group="${key}">${escapeHtml(label)}</button>`).join('')}
    </div>` : ''}
    <table class="stock-table edit-table runs-table pf-table"><tbody>${rows.map(({ flow, key, label }) => `
      <tr class="pf-quick-row" data-group="${key}" data-search="${searchKey(flow.name, flow.targetLabel, label)}">
        <td><span class="stock-name">${escapeHtml(flow.name)}</span>${flow.stepCount > 0 ? '' : '<span class="stock-sub pm-warn">אין שלבים — מוסיפים ב«הגדרת תזרימים»</span>'}</td>
        <td class="pf-col-start"><button type="button" class="btn btn-primary btn-sm pf-quick-start" data-flow-id="${flow.id}" aria-label="התחל ${escapeHtml(flow.name)}"${flow.stepCount > 0 ? '' : ' disabled'}>▶ התחל</button></td>
      </tr>`).join('')}</tbody></table>
    <p class="form-hint hidden" id="pf-no-results">אין תזרים שמתאים לחיפוש.</p>`;
}

function getRunsHistoryFlowFilter() {
  const raw = sessionStorage.getItem(RUNS_HISTORY_FLOW_KEY) || '';
  const id = Number(raw);
  return id || '';
}

function setRunsHistoryFlowFilter(flowId) {
  if (flowId) sessionStorage.setItem(RUNS_HISTORY_FLOW_KEY, String(flowId));
  else sessionStorage.removeItem(RUNS_HISTORY_FLOW_KEY);
}

function metricsProductionRows(metrics, productMap) {
  return [...(metrics?.productionByProduct || new Map()).entries()]
    .filter(([, qty]) => qty > 0)
    .map(([pid, qty]) => ({
      productId: Number(pid),
      product: mapGetById(productMap, pid),
      qty,
    }))
    .sort((a, b) => compareProductsByCatalog(a, b, { id: (r) => r.productId, name: (r) => r.product?.name })
      || a.productId - b.productId);
}

function metricsProductionByCategory(metrics, productMap, catMap) {
  const rows = metricsProductionRows(metrics, productMap);
  const byCat = new Map();
  for (const row of rows) {
    const catId = row.product?.categoryId != null ? Number(row.product.categoryId) : 0;
    const catName = catId && catMap?.get?.(catId)
      ? catMap.get(catId)
      : (catId ? `קטגוריה #${catId}` : 'ללא קטגוריה');
    if (!byCat.has(catId)) {
      byCat.set(catId, { catId, catName, qty: 0, products: [] });
    }
    const group = byCat.get(catId);
    group.qty += Number(row.qty) || 0;
    group.products.push(row);
  }
  return [...byCat.values()]
    .map((g) => ({
      ...g,
      qty: Math.round(g.qty * 1000) / 1000,
      products: g.products.sort((a, b) => compareProductsByCatalog(a, b, { id: (r) => r.productId, name: (r) => r.product?.name })),
    }))
    .sort((a, b) => compareCategoriesByCatalog(a, b, { id: (g) => g.catId, name: (g) => g.catName }));
}

function renderMetricsProductionRowsHTML(metrics, productMap, { compact = false } = {}) {
  const rows = metricsProductionRows(metrics, productMap);
  if (!rows.length) {
    if (metrics?.productionQty > 0) {
      return `<div class="flow-metrics-product-rows${compact ? ' flow-metrics-product-rows--compact' : ''}">
        <div class="flow-metrics-product-row">
          <span class="flow-metrics-product-name">סה״כ</span>
          <span class="flow-metrics-product-qty">${formatDecimal(metrics.productionQty)}</span>
        </div>
      </div>`;
    }
    return '<p class="flow-metrics-products-empty form-hint">עדיין לא תועד ייצור</p>';
  }
  return `
    <div class="flow-metrics-product-rows${compact ? ' flow-metrics-product-rows--compact' : ''}">
      ${rows.map(({ product, productId, qty }) => `
        <div class="flow-metrics-product-row">
          <span class="flow-metrics-product-name">${escapeHtml(product?.name || `#${productId}`)}</span>
          <span class="flow-metrics-product-qty">${product ? formatProductQuantity(product, qty) : formatDecimal(qty)}</span>
        </div>`).join('')}
    </div>`;
}

function formatRunEntriesSummary(entries, productMap) {
  if (!entries?.length) return '';
  const byProduct = new Map();
  for (const e of entries) {
    if (isWasteProductionEntry(e, mapGetById(productMap, e.productId))) continue;
    const pid = e.productId;
    byProduct.set(pid, (byProduct.get(pid) || 0) + (Number(e.quantity) || 0));
  }
  return renderMetricsProductionRowsHTML(
    { productionByProduct: byProduct, productionQty: [...byProduct.values()].reduce((a, b) => a + b, 0) },
    productMap,
    { compact: true },
  );
}

function formatMetricsProductionLine(metrics, productMap) {
  const rows = metricsProductionRows(metrics, productMap);
  if (!rows.length) return metrics?.productionQty ? formatDecimal(metrics.productionQty) : '—';
  return rows.map(({ product, productId, qty }) => {
    const label = product ? formatProductQuantity(product, qty) : formatDecimal(qty);
    return `${escapeHtml(product?.name || `#${productId}`)}: ${label}`;
  }).join(' · ');
}

function renderFlowMetricsValueStatHTML(metrics, productMap, { clickable = true } = {}) {
  const { totalValue } = metricsProductionValueBreakdown(metrics, productMap);
  const valueLine = totalValue > 0 ? formatMoney(totalValue) : '—';
  return `
        ${clickable ? `<button type="button" class="flow-metrics-stat flow-metrics-stat--btn flow-metrics-stat--value" data-metrics-detail="value" title="פירוט ערך לפי מוצר">` : '<div class="flow-metrics-stat flow-metrics-stat--value">'}
          <span class="flow-metrics-icon">₪</span>
          <div class="flow-metrics-body">
            <span class="flow-metrics-value">${valueLine}</span>
            <span class="flow-metrics-label">ערך ללקוח</span>
          </div>
        ${clickable ? '</button>' : '</div>'}`;
}

function batchTrackHTML(batchRows) {
  return `
      <div class="flow-metrics-batch-track">
        <div class="flow-metrics-batch-track-title">📦 מעקב מנות חומרי גלם</div>
        ${batchRows.length ? `
          <div class="flow-metrics-batch-track-by-portion">
            ${(() => {
    const byPortion = new Map();
    for (const r of batchRows) {
      const key = r.portionName || 'מנה';
      if (!byPortion.has(key)) byPortion.set(key, []);
      byPortion.get(key).push(r);
    }
    return [...byPortion.entries()].map(([portionName, items]) => `
              <section class="flow-metrics-batch-portion-block">
                <div class="flow-metrics-batch-portion-title">${escapeHtml(portionName)}</div>
                <ul class="flow-metrics-batch-track-list">
                  ${items.map((r) => `
                    <li class="flow-metrics-batch-track-item">
                      <span class="flow-metrics-batch-track-ing">${escapeHtml(r.ingredientName)}</span>
                      <span class="flow-metrics-batch-track-num">${escapeHtml(r.packagingBatchNumber)}</span>
                      <span class="flow-metrics-batch-track-meta">
                        ${r.supplierName ? escapeHtml(r.supplierName) : ''}
                      </span>
                    </li>`).join('')}
                </ul>
              </section>`).join('');
  })()}
          </div>` : '<p class="form-hint" style="margin:0">עדיין לא תועדו מספרי מנה על אריזות — בסעיף מנות או בשלב · לחץ «📋 רשימה»</p>'}
      </div>`;
}

function renderFlowMetricsCard(metrics, productMap, { title = 'סיכום', compact = false, interactive = false } = {}) {
  if (!metrics) return '';
  const productsLine = metrics.productionQty > 0 ? formatDecimal(metrics.productionQty) : '—';
  const productTypes = metricsProductionRows(metrics, productMap).length;
  const portionsLine = metrics.portionCount != null ? formatPortionCount(metrics.portionCount) : '—';
  const weightLine = metrics.portionWeightKg != null ? formatPortionWeightKg(metrics.portionWeightKg) : '—';
  const wasteQty = Number(metrics.wasteQty) || 0;
  const wasteLine = wasteQty > 0 ? `−${formatDecimal(wasteQty)}` : '—';
  const grossQty = Number(metrics.grossProductionQty) || ((Number(metrics.productionQty) || 0) + wasteQty);
  const timeLine = metrics.durationMs != null ? formatDuration(metrics.durationMs) : '—';
  const metaParts = [];
  if (metrics.runCount > 1) metaParts.push(`${metrics.runCount} תהליכים`);
  if (metrics.activeCount) metaParts.push(`${metrics.activeCount} פעילים`);
  if (metrics.completedCount && metrics.runCount > 1) metaParts.push(`${metrics.completedCount} הושלמו`);
  const meta = metaParts.length ? ` · ${metaParts.join(' · ')}` : '';
  const clickable = interactive;
  const batchRows = metrics.ingredientBatchTracking || [];
  const processingRows = metrics.materialProcessingLogs || [];

  return `
    <div class="flow-metrics-card${compact ? ' flow-metrics-card--compact' : ''}${clickable ? ' flow-metrics-card--interactive' : ''}">
      ${title ? `<div class="flow-metrics-title">${escapeHtml(title)}${meta ? `<span class="flow-metrics-meta">${escapeHtml(meta)}</span>` : ''}</div>` : (meta ? `<div class="flow-metrics-meta-only">${escapeHtml(meta.replace(/^ · /, ''))}</div>` : '')}
      <div class="flow-metrics-grid">
        ${clickable ? `<button type="button" class="flow-metrics-stat flow-metrics-stat--btn flow-metrics-stat--products" data-metrics-detail="products" title="פירוט מוצרים לפי קטגוריה">` : '<div class="flow-metrics-stat flow-metrics-stat--products">'}
          <span class="flow-metrics-icon">📦</span>
          <div class="flow-metrics-body">
            <span class="flow-metrics-value">${productsLine}</span>
            <span class="flow-metrics-label">סה״כ מוצרים${productTypes ? ` · ${productTypes} סוגים` : ''}${wasteQty > 0 ? ` · נטו אחרי פחת` : ''}</span>
          </div>
        ${clickable ? '</button>' : '</div>'}
        ${renderFlowMetricsValueStatHTML(metrics, productMap, { clickable: true })}
      </div>
      ${wasteQty > 0 ? `<p class="flow-metrics-waste-hint">ייצור ${formatDecimal(grossQty)} − פחת ${formatDecimal(wasteQty)} = <strong>${formatDecimal(metrics.productionQty)}</strong> למכירה</p>` : ''}
      ${!clickable ? `
      <div class="flow-metrics-products">
        <div class="flow-metrics-products-label">פירוט ייצור</div>
        ${renderMetricsProductionRowsHTML(metrics, productMap, { compact })}
      </div>` : ''}
      <div class="flow-metrics-grid flow-metrics-grid--secondary">
        ${clickable ? `<button type="button" class="flow-metrics-stat flow-metrics-stat--btn" data-metrics-detail="portions" title="פירוט מנות וכמות">` : '<div class="flow-metrics-stat">'}
          <span class="flow-metrics-icon">🍽</span>
          <div class="flow-metrics-body">
            <span class="flow-metrics-value">${portionsLine}</span>
            <span class="flow-metrics-label">מנות (כמות)</span>
          </div>
        ${clickable ? '</button>' : '</div>'}
        ${clickable ? `<button type="button" class="flow-metrics-stat flow-metrics-stat--btn flow-metrics-stat--waste" data-metrics-detail="waste" title="פירוט פחת מוצר">` : '<div class="flow-metrics-stat flow-metrics-stat--waste">'}
          <span class="flow-metrics-icon">🔻</span>
          <div class="flow-metrics-body">
            <span class="flow-metrics-value flow-waste-qty">${wasteLine}</span>
            <span class="flow-metrics-label">פחת מוצר</span>
          </div>
        ${clickable ? '</button>' : '</div>'}
        ${clickable ? `<button type="button" class="flow-metrics-stat flow-metrics-stat--btn" data-metrics-detail="weight" title="פירוט משקל מנות וחומרי גלם">` : '<div class="flow-metrics-stat">'}
          <span class="flow-metrics-icon">⚖️</span>
          <div class="flow-metrics-body">
            <span class="flow-metrics-value">${weightLine}</span>
            <span class="flow-metrics-label">מנות (משקל)</span>
          </div>
        ${clickable ? '</button>' : '</div>'}
        ${clickable ? `<button type="button" class="flow-metrics-stat flow-metrics-stat--btn" data-metrics-detail="time" title="פירוט זמן לפי שלב">` : '<div class="flow-metrics-stat">'}
          <span class="flow-metrics-icon">⏱</span>
          <div class="flow-metrics-body">
            <span class="flow-metrics-value">${timeLine}${metrics.activeCount ? ' (בתהליך)' : ''}</span>
            <span class="flow-metrics-label">זמן כולל</span>
          </div>
        ${clickable ? '</button>' : '</div>'}
      </div>
      <p class="form-hint flow-metrics-click-hint">${clickable ? 'לחץ על מוצרים / ערך / מנות / משקל / זמן / פחת לפירוט' : 'לחץ על ערך לפירוט לפי מוצר'}</p>
      ${batchTrackHTML(batchRows)}
      ${processingRows.length ? `
      <div class="flow-metrics-processing-track">
        <div class="flow-metrics-batch-track-title">⚙️ עיבוד חומר גלם</div>
        <ul class="flow-metrics-batch-track-list">
          ${processingRows.map((r) => `
            <li class="flow-metrics-batch-track-item">
              <span class="flow-metrics-batch-track-ing">${escapeHtml(r.materialName || 'חומר גלם')}</span>
              <span class="flow-metrics-batch-track-num">
                ${r.weightBeforeKg != null ? `${formatDecimal(r.weightBeforeKg)}` : '—'}
                →
                ${r.weightAfterKg != null ? `${formatDecimal(r.weightAfterKg)}` : '—'} ק״ג
              </span>
              ${r.supplierName ? `<span class="flow-metrics-batch-track-meta">${escapeHtml(r.supplierName)}</span>` : ''}
            </li>`).join('')}
        </ul>
      </div>` : ''}
    </div>`;
}

/** «2», «4.5 ק״ג», או «2 + 4.5 ק״ג» כשחלק מהשיוכים מתזרים חומרים נרשמו לפי משקל בלבד */
function portionsAmountText(count, kgOnly, countSuffix = '') {
  return [
    count > 0 ? `${formatPortionCount(Math.round(count * 100) / 100)}${countSuffix}` : '',
    kgOnly > 0 ? `${formatDecimal(Math.round(kgOnly * 1000) / 1000)} ק״ג` : '',
  ].filter(Boolean).join(' + ');
}

function collectRunPortionTypeRows(run) {
  const byKey = new Map();
  for (const step of run?.steps || []) {
    if (!step.tracksPortions) continue;
    for (const batch of getStepPortionBatches(step)) {
      const name = (batch.name || 'מנה').trim() || 'מנה';
      const key = batch.presetId != null ? `p:${batch.presetId}` : `n:${name}`;
      const lineKg = portionBatchLineWeightKg(batch);
      const prev = byKey.get(key) || {
        name,
        presetId: batch.presetId || null,
        count: 0,
        weightKg: 0,
        hasWeight: false,
        fromRecipe: !!batch.fromRecipe,
        sourceRecipeId: batch.sourceRecipeId || null,
      };
      prev.count += Number(batch.count) || 0;
      if (lineKg != null) {
        prev.hasWeight = true;
        prev.weightKg += lineKg;
      }
      if (batch.fromRecipe) prev.fromRecipe = true;
      if (batch.sourceRecipeId) prev.sourceRecipeId = Number(batch.sourceRecipeId);
      byKey.set(key, prev);
    }
  }
  for (const log of getRunPortionLogs(run)) {
    const name = (log.name || 'מנה').trim() || 'מנה';
    const key = log.presetId != null ? `p:${log.presetId}` : `n:${name}`;
    const c = Number(log.count) || 0;
    const w = log.weight != null ? Number(log.weight) : null;
    const lineKg = w != null && Number.isFinite(w) && c > 0 ? w * c : null;
    const prev = byKey.get(key) || {
      name,
      presetId: log.presetId || null,
      count: 0,
      weightKg: 0,
      hasWeight: false,
      fromRecipe: !!log.fromRecipe,
      sourceRecipeId: log.sourceRecipeId || null,
    };
    if (log.kgOnly) prev.kgOnly = (prev.kgOnly || 0) + (lineKg || 0);
    else prev.count += c;
    if (lineKg != null) {
      prev.hasWeight = true;
      prev.weightKg += lineKg;
    }
    if (log.fromRecipe) prev.fromRecipe = true;
    if (log.sourceRecipeId) prev.sourceRecipeId = Number(log.sourceRecipeId);
    byKey.set(key, prev);
  }
  // שיוכים מתזרים חומרים — שורה לכל חומר. בלי מספר מנות מוצג המשקל
  for (const copy of run?.processUseCopies || []) {
    const name = copy.flowName || 'חומר';
    const key = `f:${copy.flowId ?? name}`;
    const prev = byKey.get(key) || {
      name, presetId: null, count: 0, weightKg: 0, hasWeight: true, kgOnly: 0, fromFlow: true, codes: [],
    };
    const kg = Number(copy.kg) || 0;
    const c = Number(copy.portions) || 0;
    prev.count += c;
    prev.weightKg += kg;
    if (!(c > 0)) prev.kgOnly += kg;
    if (copy.sourceCode && !prev.codes.includes(copy.sourceCode)) prev.codes.push(copy.sourceCode);
    byKey.set(key, prev);
  }
  return [...byKey.values()]
    .map((r) => ({
      ...r,
      count: Math.round(r.count * 100) / 100,
      weightKg: r.hasWeight ? Math.round(r.weightKg * 1000) / 1000 : null,
    }))
    .sort((a, b) => a.name.localeCompare(b.name, 'he'));
}

function openRunPortionsQuantityModal(run) {
  const rows = collectRunPortionTypeRows(run);
  const total = rows.reduce((s, r) => s + r.count, 0);
  const totalKgOnly = rows.reduce((s, r) => s + (r.kgOnly || 0), 0);
  openModal({
    title: 'פירוט מנות — כמות',
    bodyHTML: rows.length ? `
      <ul class="flow-metrics-detail-list">
        ${rows.map((r) => `
          <li class="flow-metrics-detail-row">
            <span class="flow-metrics-detail-name">${r.fromFlow ? '🥣 ' : r.fromRecipe ? '★ ' : ''}${escapeHtml(r.name)}</span>
            <span class="flow-metrics-detail-value">${portionsAmountText(r.count, r.kgOnly, ' מנות') || '0'}</span>
          </li>`).join('')}
      </ul>
      <p class="flow-metrics-detail-total"><strong>סה״כ:</strong> ${portionsAmountText(total, totalKgOnly, ' מנות') || '0'}</p>`
      : '<p class="form-hint">עדיין לא תועדו מנות בתהליך</p>',
    footerHTML: '<button type="button" class="btn btn-secondary modal-cancel">סגור</button>',
  });
  document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);
}

async function openRunProductsDetailModal(run, productMap, catMap) {
  const entries = await getRunProductionEntries(run.id);
  const metrics = computeRunMetrics(run, entries);
  const groups = metricsProductionByCategory(metrics, productMap, catMap);
  const totalQty = metrics.productionQty || 0;
  const typeCount = metricsProductionRows(metrics, productMap).length;

  openModal({
    title: 'פירוט מוצרים',
    modalClass: 'modal-metrics-products',
    bodyHTML: groups.length ? `
      <p class="form-hint" style="margin-top:0">סה״כ <strong>${formatDecimal(totalQty)}</strong> מוצרים · ${typeCount} סוגים · ${groups.length} קטגוריות</p>
      <div class="flow-metrics-products-detail">
        ${groups.map((g) => `
          <section class="flow-metrics-products-cat">
            <div class="flow-metrics-products-cat-header">
              <strong>${escapeHtml(g.catName)}</strong>
              <span class="flow-metrics-products-cat-total">${formatDecimal(g.qty)}</span>
            </div>
            <ul class="flow-metrics-detail-list">
              ${g.products.map(({ product, productId, qty }) => `
                <li class="flow-metrics-detail-row">
                  <span class="flow-metrics-detail-name">${escapeHtml(product?.name || `#${productId}`)}</span>
                  <span class="flow-metrics-detail-value">${product ? formatProductQuantity(product, qty) : formatDecimal(qty)}</span>
                </li>`).join('')}
            </ul>
          </section>`).join('')}
      </div>
      <p class="flow-metrics-detail-total"><strong>סה״כ מוצרים:</strong> ${formatDecimal(totalQty)}</p>`
      : '<p class="form-hint">עדיין לא תועד ייצור בתהליך</p>',
    footerHTML: '<button type="button" class="btn btn-secondary modal-cancel">סגור</button>',
  });
  document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);
}

async function openRunPortionsWeightModal(run) {
  const rows = collectRunPortionTypeRows(run);
  const totalKg = rows.reduce((s, r) => s + (r.weightKg || 0), 0);
  let portionSections = '<p class="form-hint">אין מנות מתועדות</p>';

  try {
    const { getRecipe } = await import('../kitchen-db.js?v=822');
    const { db } = await import('../db.js?v=822');
    const blocks = [];

    for (const row of rows) {
      if (row.fromFlow || (row.kgOnly && !row.count)) {
        blocks.push(`
        <div class="flow-metrics-portion-block">
          <h4 class="flow-metrics-portion-title">🥣 ${escapeHtml(row.name)}</h4>
          <p class="flow-metrics-portion-meta">
            ${row.count > 0 ? `${formatPortionCount(row.count)} מנות · ` : ''}משקל: ${formatPortionWeightKg(row.weightKg)}
          </p>
          <p class="form-hint">מתזרים חומרים${row.codes.length ? ` · ${row.codes.map(escapeHtml).join(', ')}` : ''}</p>
        </div>`);
        continue;
      }
      if (!row.count) continue;

      const { resolvePortionEntry } = await import('../kitchen-db.js?v=822');
      const recipeId = (await resolvePortionEntry(row)).recipeId;

      let ingredientsHtml = '';
      if (recipeId) {
        const recipe = await getRecipe(recipeId);
        // getRecipe כבר ממיין לפי sortOrder של המתכון
        const ings = (recipe?.ingredients || [])
          .map((ing) => ({
            name: String(ing.name || '').trim() || 'רכיב',
            unit: ing.unit || '',
            quantity: Math.round((Number(ing.quantity) || 0) * row.count * 1000) / 1000,
          }))
          .filter((ing) => ing.quantity > 0);

        ingredientsHtml = ings.length
          ? `<ul class="flow-metrics-detail-list">
              ${ings.map((ing) => `
                <li class="flow-metrics-detail-row">
                  <span class="flow-metrics-detail-name">${escapeHtml(ing.name)}</span>
                  <span class="flow-metrics-detail-value">${formatDecimal(ing.quantity)} ${escapeHtml(ing.unit)}</span>
                </li>`).join('')}
            </ul>`
          : '<p class="form-hint">אין חומרי גלם במתכון</p>';
      } else {
        ingredientsHtml = '<p class="form-hint">מנה ללא מתכון מקושר — אין פירוט חומרי גלם</p>';
      }

      const weightLabel = row.weightKg != null ? formatPortionWeightKg(row.weightKg) : '—';
      blocks.push(`
        <div class="flow-metrics-portion-block">
          <h4 class="flow-metrics-portion-title">
            ${row.fromRecipe ? '★ ' : ''}${escapeHtml(row.name)}
          </h4>
          <p class="flow-metrics-portion-meta">
            ${formatPortionCount(row.count)} מנות · משקל: ${weightLabel}
          </p>
          ${ingredientsHtml}
        </div>`);
    }

    portionSections = blocks.length
      ? blocks.join('')
      : '<p class="form-hint">אין מנות מתועדות</p>';
  } catch (err) {
    portionSections = `<p class="form-hint">${escapeHtml(err.message || 'שגיאה בחישוב חומרי גלם')}</p>`;
  }

  openModal({
    title: 'פירוט מנות — משקל',
    modalClass: 'modal-metrics-detail',
    bodyHTML: `
      <p class="form-hint" style="margin-top:0">לכל סוג מנה — חומרי הגלם בסדר של המתכון × מספר המנות</p>
      ${portionSections}
      ${rows.length ? `<p class="flow-metrics-detail-total"><strong>סה״כ משקל מנות:</strong> ${formatPortionWeightKg(Math.round(totalKg * 1000) / 1000)}</p>` : ''}`,
    footerHTML: '<button type="button" class="btn btn-secondary modal-cancel">סגור</button>',
  });
  document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);
}

function openMetricsValueDetailModal(metrics, productMap, { title = 'ערך לפי מוצר' } = {}) {
  const { rows, totalValue } = metricsProductionValueBreakdown(metrics, productMap);
  openModal({
    title,
    modalClass: 'modal-metrics-detail',
    bodyHTML: rows.length ? `
      <p class="form-hint" style="margin-top:0">ערך ללקוח לפי מחיר המוצר · סה״כ <strong>${formatMoney(totalValue)}</strong></p>
      <ul class="flow-metrics-detail-list">
        ${rows.map((r) => `
          <li class="flow-metrics-detail-row flow-metrics-detail-row--value">
            <span class="flow-metrics-detail-name">${escapeHtml(r.name)}</span>
            <span class="flow-metrics-detail-qty">${r.product ? formatProductQuantity(r.product, r.qty) : formatDecimal(r.qty)}</span>
            <span class="flow-metrics-detail-value">${formatMoney(r.value)}</span>
          </li>`).join('')}
      </ul>
      <p class="flow-metrics-detail-total"><strong>סה״כ ערך:</strong> ${formatMoney(totalValue)}</p>`
      : '<p class="form-hint">אין ייצור מתועד — אין ערך להצגה</p>',
    footerHTML: '<button type="button" class="btn btn-secondary modal-cancel">סגור</button>',
  });
  document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);
}

function bindMetricsValueClicks(container, metrics, productMap) {
  container.querySelectorAll('[data-metrics-detail="value"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      openMetricsValueDetailModal(metrics, productMap || new Map());
    });
  });
}

function bindRunMetricsDetailClicks(container, run, { productMap, catMap } = {}) {
  container.querySelectorAll('[data-metrics-detail]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const kind = btn.dataset.metricsDetail;
      if (kind === 'products') {
        await openRunProductsDetailModal(run, productMap || new Map(), catMap || new Map());
      } else if (kind === 'value') {
        const entries = await getRunProductionEntries(run.id);
        openMetricsValueDetailModal(computeRunMetrics(run, entries), productMap || new Map());
      } else if (kind === 'portions') openRunPortionsQuantityModal(run);
      else if (kind === 'weight') await openRunPortionsWeightModal(run);
      else if (kind === 'waste') {
        const entries = await getRunProductionEntries(run.id);
        const cats = await getCategories();
        const wasteCats = new Map();
        for (const c of cats) {
          wasteCats.set(c.id, c);
          wasteCats.set(String(c.id), c);
        }
        openRunWasteDetailModal(run, entries, productMap || new Map(), wasteCats);
      }
    });
  });
}

function bindProductFlowTabs(container, listMode) {
  container.querySelectorAll('.process-list-mode-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = btn.dataset.listMode;
      if (!next || next === listMode) return;
      setProcessListMode(next);
      container.dataset.view = 'list';
      renderProcess(container);
    });
  });
}

async function renderRunsHistoryView(container, ctx) {
  const { productMap, catMap } = ctx;
  const [allRunsRaw, allFlowsRaw, lookup] = await Promise.all([
    getAllProductionRuns(),
    getAllFlowsOverview(),
    getFlowAliasLookup(),
  ]);
  // היסטוריית תזרימי מוצר בלבד — לחומרים בתהליך יש היסטוריה משלהם בעמדת «חומרים»
  const allRuns = allRunsRaw.filter((run) => !isProcessRun(run));
  const allFlows = allFlowsRaw.filter((flow) => !isProcessFlow(flow));
  const flowNameMap = new Map();
  for (const flow of (lookup?.unique?.length ? lookup.unique : allFlows)) {
    flowNameMap.set(Number(flow.id), flow.name);
  }
  if (lookup?.byId) {
    for (const [from, to] of lookup.byId) {
      const name = flowNameMap.get(Number(to));
      if (name) flowNameMap.set(Number(from), name);
    }
  }
  const flowOptions = buildHistoryFlowOptions(allRuns, allFlows, lookup);
  const optionIds = new Set(flowOptions.map((f) => Number(f.id)));

  let flowFilter = getRunsHistoryFlowFilter();
  if (flowFilter && lookup?.byId?.has(Number(flowFilter))) {
    const canonical = lookup.byId.get(Number(flowFilter));
    if (canonical && Number(canonical) !== Number(flowFilter)) {
      setRunsHistoryFlowFilter(canonical);
      flowFilter = canonical;
    }
  }
  // מאפסים רק אם המזהה לא קיים בכלל (גם לא בתהליכים ישנים)
  if (flowFilter && !optionIds.has(Number(flowFilter)) && !lookup?.byId?.has(Number(flowFilter))) {
    setRunsHistoryFlowFilter('');
    flowFilter = '';
  }
  const aliasIds = flowFilter
    ? new Set(flowIdsForCanonical(flowFilter, lookup).map(Number))
    : null;
  const filteredRuns = aliasIds
    ? allRuns.filter((r) => aliasIds.has(Number(r.flowId))
      || Number(canonicalFlowIdForRun(r, lookup)) === Number(flowFilter))
    : allRuns;

  const date = container.dataset.historyDate || '';
  const shown = date ? filteredRuns.filter((r) => r.date === date) : filteredRuns;
  const limit = Number(container.dataset.historyLimit) || HISTORY_PAGE;
  const page = shown.slice(0, limit);
  const entries = await entriesByRun();

  if (ctx.isStale?.()) return;
  container.innerHTML = `
    ${productFlowTabsHTML('history')}
    <div class="runs-history-filters">
      <select id="runs-history-flow-filter" aria-label="תזרים">
        <option value="">כל התזרימים (${allRuns.length})</option>
        ${flowOptions.map((f) => `<option value="${f.id}"${Number(flowFilter) === Number(f.id) ? ' selected' : ''}>${escapeHtml(f.name)}</option>`).join('')}
      </select>
      <input type="date" id="runs-history-date" aria-label="תאריך" value="${date}" max="${todayISO()}">
      ${date || flowFilter ? '<button type="button" class="btn btn-secondary btn-sm" id="runs-history-clear" aria-label="ניקוי הסינון">✕</button>' : ''}
    </div>
    ${page.length
    ? runsTableHTML(groupRunsByDate(page).map((g) => `
        <tr class="recipe-cat-row"><td colspan="3">${g.date ? formatDate(g.date) : 'ללא תאריך'}</td></tr>
        ${g.runs.map((r) => runRowHTML(r, entries.get(Number(r.id)), productMap, catMap)).join('')}`).join(''))
    : '<p class="form-hint" style="text-align:center;padding:12px">אין אצוות להצגה</p>'}
    ${shown.length > page.length ? `<button type="button" class="btn btn-secondary" id="runs-history-more" style="width:100%;margin-top:8px">עוד ${Math.min(100, shown.length - page.length)} אצוות (מתוך ${shown.length})</button>` : ''}`;

  bindProductFlowTabs(container, 'history');
  const rerender = () => {
    delete container.dataset.historyLimit;
    renderProcess(container);
  };
  document.getElementById('runs-history-flow-filter')?.addEventListener('change', (e) => {
    setRunsHistoryFlowFilter(e.target.value);
    rerender();
  });
  document.getElementById('runs-history-date')?.addEventListener('change', (e) => {
    container.dataset.historyDate = e.target.value;
    rerender();
  });
  document.getElementById('runs-history-clear')?.addEventListener('click', () => {
    delete container.dataset.historyDate;
    setRunsHistoryFlowFilter('');
    rerender();
  });
  document.getElementById('runs-history-more')?.addEventListener('click', () => {
    container.dataset.historyLimit = String(limit + 100);
    renderProcess(container);
  });
  bindRunRows(container, page);
}

async function renderFlowHistoryView(container, ctx) {
  const requestedId = Number(container.dataset.flowHistoryId);
  const backView = container.dataset.flowHistoryBack || 'list';
  const lookup = await getFlowAliasLookup();
  const flowId = lookup.byId.get(requestedId) || requestedId;

  if (!flowId) {
    container.dataset.view = backView;
    delete container.dataset.flowHistoryId;
    delete container.dataset.flowHistoryBack;
    return renderProcess(container);
  }

  const { catMap, productMap, groupMap } = ctx;
  const allFlows = await getAllFlowsOverview();
  const flowMeta = allFlows.find((f) => Number(f.id) === Number(flowId));
  const flow = await getFlow(flowId);

  const [runs, productsHistory] = await Promise.all([
    getProductionRunsForFlow(flowId),
    getFlowProductsHistory(flowId),
  ]);

  if (!flow && !runs.length) {
    showToast('תזרים לא נמצא');
    container.dataset.view = backView;
    delete container.dataset.flowHistoryId;
    return renderProcess(container);
  }

  const runsWithEntries = await Promise.all(runs.map(async (run) => ({
    run,
    entries: await getRunProductionEntries(run.id),
  })));

  const productRows = productsHistory
    .map((row) => ({ ...row, product: productMap.get(row.productId) }))
    .sort((a, b) => compareProductsByCatalog(a, b, { id: (r) => r.productId, name: (r) => r.product?.name }));

  const flowName = flowMeta?.name || flow?.name || runs[0]?.flowName || `תזרים #${flowId}`;
  const targetLabel = flowMeta?.targetLabel || '';
  const flowAggregate = aggregateRunsMetrics(runsWithEntries);
  const deletedBanner = !flow
    ? '<p class="form-hint" style="margin-bottom:0">התזרים נמחק מהמערכת — מוצגים תהליכים שנשמרו בהיסטוריה (כולל כאלה שהושלמו)</p>'
    : '';

  container.innerHTML = `
    <div class="card">
      <button type="button" class="btn btn-secondary btn-sm" id="back-from-flow-history">← חזרה</button>
      <h2 style="font-size:1rem;margin:12px 0 4px">היסטוריה · ${escapeHtml(flowName)}${!flow ? ' (נמחק)' : ''}</h2>
      ${targetLabel ? `<p class="form-hint" style="margin-bottom:0">${escapeHtml(targetLabel)}</p>` : ''}
      ${deletedBanner}
    </div>

    <div class="card">
      ${renderFlowMetricsCard(flowAggregate, productMap, { title: 'סיכום כולל לתזרים' })}
    </div>

    <div class="card">
      <div class="card-title">מוצרים שיוצרו (${productRows.length})</div>
      ${productRows.length === 0
    ? '<p class="form-hint" style="text-align:center;padding:12px">עדיין לא תועד ייצור בתזרים זה</p>'
    : `<div class="report-table-wrap">
          <table class="report-table">
            <thead><tr>
              <th>מוצר</th><th>סה"כ</th><th>תהליכים</th><th>אחרון</th>
            </tr></thead>
            <tbody>
              ${productRows.map((row) => {
    const p = row.product;
    const qtyText = p ? formatProductQuantity(p, row.totalQty) : formatDecimal(row.totalQty);
    return `<tr>
                  <td class="report-cell-text">${escapeHtml(p?.name || `#${row.productId}`)}</td>
                  <td class="report-cell-num"><strong>${qtyText}</strong></td>
                  <td class="report-cell-num">${row.runCount}</td>
                  <td class="report-cell-text">${row.lastDate ? formatDate(row.lastDate) : '—'}</td>
                </tr>`;
  }).join('')}
            </tbody>
          </table>
        </div>`}
    </div>

    <div class="card">
      <div class="card-title">היסטוריית תהליכים (${runs.length})</div>
      ${runs.length === 0
    ? '<p class="form-hint" style="text-align:center;padding:12px">לא הופעל תהליך בתזרים זה</p>'
    : runsWithEntries.map(({ run, entries }) => {
      const statusLabel = run.status === 'active' ? 'פעיל' : 'הושלם';
      const duration = runDurationMs(run);
      const productsLine = formatRunEntriesSummary(entries, productMap);
      const runMetrics = computeRunMetrics(run, entries);
      return `
          <div class="list-item flow-history-run-item ${run.status === 'active' ? 'flow-run-active' : 'flow-run-done'}">
            <div class="list-item-info">
              <div class="list-item-name">
                ${batchPrefix(run.batchNumber)}${runTitle(run, catMap, productMap, groupMap)}
              </div>
              <div class="list-item-meta">
                <span class="flow-status-badge flow-status-badge--${run.status}">${statusLabel}</span>
                · ${runDatesLabel(run)}
                ${duration != null ? ` · ${formatDuration(duration)}` : ''}
              </div>
              ${entries.length ? `<div class="flow-history-run-products">📦 ${productsLine}</div>` : ''}
              <div class="flow-history-run-metrics form-hint">
                🍽 ${runMetrics.portionCount != null ? formatPortionCount(runMetrics.portionCount) : '—'}
                · ⚖️ ${runMetrics.portionWeightKg != null ? formatPortionWeightKg(runMetrics.portionWeightKg) : '—'}
                ${runMetrics.wasteQty > 0 ? ` · <span class="flow-waste-qty">🔻 −${formatDecimal(runMetrics.wasteQty)}</span>` : ''}
              </div>
            </div>
            <div class="list-item-actions">
              <button type="button" class="btn btn-primary btn-sm open-run" data-id="${run.id}" data-date="${run.date}">פתח</button>
            </div>
          </div>`;
    }).join('')}
    </div>`;

  document.getElementById('back-from-flow-history')?.addEventListener('click', () => {
    container.dataset.view = backView;
    delete container.dataset.flowHistoryId;
    delete container.dataset.flowHistoryBack;
    renderProcess(container);
  });

  bindMetricsValueClicks(container, flowAggregate, productMap);
  bindOpenRunListClicks(container);
}

function bindFlowChecklistPopover(container, prefix, otherPrefixes = []) {
  document.getElementById(`${prefix}-toggle`)?.addEventListener('click', (e) => {
    e.stopPropagation();
    const pop = document.getElementById(`${prefix}-popover`);
    const btn = document.getElementById(`${prefix}-toggle`);
    if (!pop || !btn) return;
    const isHidden = pop.classList.toggle('hidden');
    btn.setAttribute('aria-expanded', isHidden ? 'false' : 'true');
    if (!isHidden) {
      for (const other of otherPrefixes) {
        document.getElementById(`${other}-popover`)?.classList.add('hidden');
        document.getElementById(`${other}-toggle`)?.setAttribute('aria-expanded', 'false');
      }
      const onDocClick = (ev) => {
        if (ev.target.closest(`[data-checklist="${prefix}"]`)) return;
        pop.classList.add('hidden');
        btn.setAttribute('aria-expanded', 'false');
        document.removeEventListener('click', onDocClick);
      };
      setTimeout(() => document.addEventListener('click', onDocClick), 0);
    }
  });
  document.getElementById(`${prefix}-popover`)?.addEventListener('click', (e) => e.stopPropagation());
}

function collectRunStepPortionEntries(run) {
  const entries = [];
  (run?.steps || []).forEach((step, i) => {
    if (!step.tracksPortions) return;
    for (const batch of getStepPortionBatches(step)) {
      const count = Number(batch.count) || 0;
      if (!count) continue;
      entries.push({
        name: String(batch.name || 'מנה').trim() || 'מנה',
        count,
        weight: batch.weight != null ? Number(batch.weight) : null,
        fromRecipe: !!batch.fromRecipe,
        stepName: step.stepName || step.name || `שלב ${i + 1}`,
        stepIndex: i,
        date: batch.date || '',
      });
    }
  });
  return entries;
}

function renderRunStepPortionsListHTML(run) {
  const entries = collectRunStepPortionEntries(run);
  if (!entries.length) {
    return '<p class="form-hint" style="margin:0">אין מנות שתועדו בשלבים</p>';
  }
  return `
    <ul class="flow-portion-batch-list run-step-portions-list">
      ${entries.map((e) => `
        <li class="flow-portion-batch-item run-step-portion-item">
          <span class="flow-portion-batch-name">${e.fromRecipe ? '<span class="flow-preset-recipe-star" title="ממתכון">★</span> ' : ''}${escapeHtml(e.name)}</span>
          <span class="flow-portion-batch-count">× ${formatPortionCount(e.count)}</span>
          ${e.weight != null ? `<span class="flow-portion-batch-weight">${e.weight} ק"ג</span>` : ''}
          <span class="run-step-portion-source">📋 ${escapeHtml(e.stepName)}</span>
          ${e.date ? `<span class="flow-portion-batch-date">${formatDate(e.date)}</span>` : ''}
        </li>`).join('')}
    </ul>`;
}

function collectRunWasteRows(entries, productMap, categoryMap) {
  const rows = [];
  for (const e of entries || []) {
    const product = mapGetById(productMap, e.productId);
    const category = product && categoryMap
      ? categoryMap.get(Number(product.categoryId))
      : null;
    if (!isWasteProductionEntry(e, product, category)) continue;
    rows.push({
      id: e.id,
      date: e.date,
      quantity: Number(e.quantity) || 0,
      product,
      productId: Number(e.productId),
      reason: e.wasteReason || '',
    });
  }
  rows.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')) || (b.id || 0) - (a.id || 0));
  return rows;
}

function openRunWasteDetailModal(run, entries, productMap, categoryMap) {
  const rows = collectRunWasteRows(entries, productMap, categoryMap);
  const total = rows.reduce((s, r) => s + r.quantity, 0);
  openModal({
    title: 'פירוט פחת מוצר',
    bodyHTML: rows.length ? `
      <ul class="flow-metrics-detail-list">
        ${rows.map((r) => `
          <li class="flow-metrics-detail-row">
            <span class="flow-metrics-detail-name">${escapeHtml(r.product?.name || `#${r.productId}`)}${r.reason ? ` · ${escapeHtml(r.reason)}` : ''}</span>
            <span class="flow-metrics-detail-value flow-waste-qty">−${r.product ? formatProductQuantity(r.product, r.quantity) : formatDecimal(r.quantity)}</span>
          </li>`).join('')}
      </ul>
      <p class="flow-metrics-detail-total flow-waste-qty"><strong>סה״כ פחת:</strong> −${formatDecimal(total)}</p>`
      : '<p class="form-hint">אין פחת מתועד בתהליך</p>',
    footerHTML: '<button type="button" class="btn btn-secondary modal-cancel">סגור</button>',
  });
  document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);
}

function renderRunPortionsSectionHTML(run, presets = [], { canEdit = false, materials = [], suppliers = [] } = {}) {
  // חומר גלם ישיר נרשם רק ב«חומרים מוכנים» — מקום אחד לכל נתון
  const readyHTML = renderReadyMaterialsHTML(run, { canEdit });
  presets = presets.filter((p) => !p.sourceRawMaterialId);
  const logs = getRunPortionLogs(run).filter((l) => !isReadyLog(l));
  const processing = getRunMaterialProcessingLogs(run);
  const hasPresets = presets.length > 0;
  const recipePresets = presets.filter(portionPresetHasRecipe);
  const activeMaterials = materials.filter((m) => m.active !== false);
  const stepEntries = collectRunStepPortionEntries(run);

  const portionListHTML = logs.length ? `
    <ul class="flow-portion-batch-list run-portion-log-list">
      ${logs.map((b) => {
        const batchRows = (b.ingredientBatches || []).filter((x) => String(x.packagingBatchNumber || '').trim());
        return `
        <li class="flow-portion-batch-item run-portion-log-item" data-log-id="${b.id}">
          <span class="flow-portion-batch-name">${b.fromRecipe ? '<span class="flow-preset-recipe-star" title="ממתכון">★</span> ' : ''}${escapeHtml(b.name || 'מנה')}</span>
          ${portionStockHTML(b, `data-log-id="${b.id}"`, canEdit)}
          ${b.weight != null ? `<span class="flow-portion-batch-weight">${b.weight} ק"ג</span>` : ''}
          ${canEdit ? `
            <label class="flow-portion-batch-count-edit">
              × <input type="number" class="run-portion-log-count" min="0.1" step="0.1" inputmode="decimal"
                value="${b.count}" data-log-id="${b.id}" aria-label="מספר מנות">
            </label>
            <div class="flow-portion-batch-date-edit">
              ${wrapDateInputWithToday(`<input type="date" class="run-portion-log-date" value="${b.date || ''}"
                data-log-id="${b.id}" aria-label="תאריך">`, { compact: true })}
            </div>
            <button type="button" class="btn btn-danger btn-sm run-portion-log-del" data-log-id="${b.id}" title="הסר">🗑</button>
          ` : `
            <span class="flow-portion-batch-count">× ${formatPortionCount(b.count)}</span>
            <span class="flow-portion-batch-date">${formatDate(b.date)}</span>
          `}
          ${b.presetId && (b.fromRecipe || recipePresets.some((p) => Number(p.id) === Number(b.presetId))) ? `
            <button type="button" class="btn btn-secondary btn-sm run-portion-batch-list-btn"
              data-run-id="${run.id}" data-log-id="${b.id}" data-preset-id="${b.presetId}"
              data-portion-name="${escapeHtml(b.name || '')}"
              title="רשימת חומרי גלם ומספר מנה על האריזה">
              📋 רשימה${batchRows.length ? ` (${batchRows.length})` : ''}
            </button>` : ''}
          ${renderIngredientBatchesSummaryHTML(b.ingredientBatches, b.date || '')}
        </li>`;
      }).join('')}
    </ul>` : `<p class="form-hint" style="margin:0">${hasPresets ? 'טרם נרשמו מנות כאן — בחר מנה מהרשימה' : 'טרם נרשמו מנות בסעיף זה'}</p>`;

  const addFormHTML = canEdit ? `
    <button type="button" class="btn btn-secondary btn-sm" id="run-portion-add-toggle">+ הוסף מנה</button>
    <div class="flow-portion-add-form hidden" id="run-portion-add-form">
      ${hasPresets ? `
        <div class="form-group" style="margin:8px 0 6px">
          <label for="run-portion-add-preset">בחר מנה</label>
          <select id="run-portion-add-preset">
            <option value="">בחר מנה...</option>
            ${presets.map((p) => `<option value="${p.id}" data-from-recipe="${p.sourceRecipeId ? '1' : '0'}" data-recipe-id="${p.sourceRecipeId || ''}" data-preset-name="${escapeHtml(p.name || '')}">${escapeHtml(portionPresetOptionLabel(p))}</option>`).join('')}
          </select>
        </div>` : ''}
      <div class="form-group" style="margin:8px 0 6px">
        <label for="run-portion-add-count">כמה מנות?</label>
        <input type="number" id="run-portion-add-count" min="0.1" step="0.1" inputmode="decimal" placeholder="5 או 0.3">
      </div>
      <div class="form-group" style="margin-bottom:8px">
        <label for="run-portion-add-date">תאריך</label>
        ${wrapDateInputWithToday(`<input type="date" id="run-portion-add-date" value="${todayISO()}">`)}
      </div>
      <button type="button" class="btn btn-primary btn-sm" id="run-portion-add-save" style="width:100%">שמור מנה</button>
    </div>` : '';

  const processingListHTML = processing.length ? `
    <ul class="flow-portion-batch-list run-processing-list">
      ${processing.map((p) => `
        <li class="flow-portion-batch-item run-processing-item" data-proc-id="${p.id}">
          <span class="flow-portion-batch-name">${escapeHtml(p.materialName || 'חומר גלם')}</span>
          ${p.supplierName ? `<span class="flow-portion-batch-extra">${escapeHtml(p.supplierName)}</span>` : ''}
          <span class="flow-portion-batch-weight">
            לפני: ${p.weightBeforeKg != null ? formatDecimal(p.weightBeforeKg) : '—'} ק״ג
            · אחרי: ${p.weightAfterKg != null ? formatDecimal(p.weightAfterKg) : '—'} ק״ג
          </span>
          ${canEdit ? `
            <button type="button" class="btn btn-danger btn-sm run-processing-del" data-proc-id="${p.id}" title="הסר">🗑</button>
          ` : ''}
        </li>`).join('')}
    </ul>` : '<p class="form-hint" style="margin:0">אין תיעוד עיבוד חומר גלם</p>';

  const processingFormHTML = canEdit ? `
    <button type="button" class="btn btn-secondary btn-sm" id="run-processing-add-toggle">+ הוסף עיבוד</button>
    <div class="flow-portion-add-form hidden" id="run-processing-add-form">
      <div class="form-group" style="margin:8px 0 6px">
        <label for="run-processing-mat-search">חומר גלם (מספקים)</label>
        ${activeMaterials.length ? `
          <div class="mat-search-wrap" style="position:relative">
            <input type="text" id="run-processing-mat-search" placeholder="חפש חומר גלם..." autocomplete="off">
            <input type="hidden" id="run-processing-material" value="">
            <ul class="mat-search-list hidden" id="run-processing-mat-list"></ul>
          </div>
          <p class="form-hint" style="margin-top:4px">הקלד לחיפוש לפי שם או ספק, ואז בחר מהרשימה</p>` : '<p class="form-hint">אין חומרי גלם בספקים — הוסף במסך ספקים</p>'}
      </div>
      <div class="form-group" style="margin:8px 0 6px">
        <label for="run-processing-before">משקל לפני עיבוד (ק״ג)</label>
        <input type="number" id="run-processing-before" min="0" step="0.001" inputmode="decimal" placeholder="0">
      </div>
      <div class="form-group" style="margin:8px 0 6px">
        <label for="run-processing-after">משקל אחרי עיבוד (ק״ג)</label>
        <input type="number" id="run-processing-after" min="0" step="0.001" inputmode="decimal" placeholder="0">
      </div>
      <div class="form-group" style="margin-bottom:8px">
        <label for="run-processing-date">תאריך</label>
        <input type="date" id="run-processing-date" value="${todayISO()}">
      </div>
      <p class="form-hint" style="margin-bottom:8px">משקלי עיבוד נפרדים ממשקל מנות</p>
      <button type="button" class="btn btn-primary btn-sm" id="run-processing-add-save" style="width:100%">שמור עיבוד</button>
    </div>` : '';

  return `
    <div class="run-portions-section">
      ${addFormHTML}
      ${portionListHTML}
      <div id="run-process-portion-slot"></div>
      ${readyHTML}
      ${stepEntries.length ? `
      <div class="run-portions-subsection">
        <div class="run-portions-subsection-title">📋 מנות שנרשמו בשלבים (${stepEntries.length})</div>
        ${renderRunStepPortionsListHTML(run)}
      </div>` : ''}
      ${logs.length || stepEntries.length ? '<button type="button" class="btn btn-secondary btn-sm" data-metrics-detail="weight">⚖️ פירוט משקל</button>' : ''}
      <details class="run-processing-subsection"${processing.length ? ' open' : ''}>
        <summary class="run-processing-subsection-title">⚙️ עיבוד חומר גלם${processing.length ? ` (${processing.length})` : ''}</summary>
        <p class="form-hint">משקל לפני ואחרי עיבוד (ק״ג), בנפרד ממשקל המנות</p>
        ${processingListHTML}
        ${processingFormHTML}
      </details>
    </div>`;
}

function bindRunProcessingMaterialSearch(materials, suppliers) {
  const input = document.getElementById('run-processing-mat-search');
  const hidden = document.getElementById('run-processing-material');
  const list = document.getElementById('run-processing-mat-list');
  if (!input || !hidden || !list) return;

  const mats = (materials || []).filter((m) => m.active !== false);
  const supMap = new Map((suppliers || []).map((s) => [s.id, s.name]));

  const renderList = (filter = '') => {
    const q = filter.trim();
    const filtered = (q
      ? mats.filter((m) => materialMatchesSearch(m, q, {
        supplierName: supMap.get(m.supplierId) || '',
      }))
      : mats.slice(0, 40)
    ).slice(0, 40);

    list.innerHTML = filtered.map((m) => {
      const sup = supMap.get(m.supplierId) || '';
      const synonyms = (m.synonyms || []).filter(Boolean).slice(0, 2);
      const synonymHint = synonyms.length ? ` · גם: ${synonyms.join(', ')}` : '';
      return `
      <li>
        <button type="button" class="mat-search-option mat-search-option-rich" data-id="${m.id}">
          <span class="mat-search-option-name">${escapeHtml(m.name)}</span>
          <span class="mat-search-option-meta">${sup ? escapeHtml(sup) : 'ללא ספק'}${escapeHtml(synonymHint)}</span>
        </button>
      </li>`;
    }).join('');
    list.classList.toggle('hidden', filtered.length === 0);
  };

  const pick = (mat) => {
    if (!mat) return;
    hidden.value = String(mat.id);
    input.value = mat.name;
    list.classList.add('hidden');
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
    pick(mats.find((m) => m.id === Number(btn.dataset.id)));
  });
  input.addEventListener('blur', () => {
    setTimeout(() => list.classList.add('hidden'), 150);
  });
}

async function renderRunView(container, runId, ctx) {
  try {
    await syncProductionRunWithFlow(runId);
  } catch {
    /* continue with current snapshot */
  }

  try {
    await reconcileTrolleyEntries(runId);
  } catch (err) {
    console.warn('יישור רישום הייצור לעגלות נכשל', err);
  }

  const run = await getProductionRun(runId);
  if (!run) {
    container.dataset.view = 'list';
    return renderProcess(container);
  }

  const { catMap, productMap, groupMap } = ctx;

  let prepChecks = [];
  let cleaningChecks = [];
  if (run.flowId) {
    try {
      prepChecks = await ensureRunPreparationChecks(run.id);
      cleaningChecks = await ensureRunCleaningChecks(run.id);
    } catch {
      prepChecks = [];
      cleaningChecks = [];
    }
  }
  const prepFlowLabel = run.flowName || (run.flowId ? 'תזרים' : null);
  const portionPresets = run.flowId ? await getFlowPortionPresets(run.flowId) : [];
  let productionCtx = null;
  let runEntries = [];

  await ensureProductWasteCategory();
  const [products, categories] = await Promise.all([getProducts(true), getCategories()]);
  let kitchenMaterials = [];
  let kitchenSuppliers = [];
  try {
    const kitchen = await import('../kitchen-db.js?v=822');
    [kitchenMaterials, kitchenSuppliers] = await Promise.all([
      kitchen.getRawMaterials(),
      kitchen.getSuppliers(),
    ]);
  } catch {
    kitchenMaterials = [];
    kitchenSuppliers = [];
  }
  runEntries = await getRunProductionEntries(runId);
  const productionStepIdx = resolveProductionStepIndex(run, runEntries);
  const hasProductionSteps = productionStepIdx >= 0;
  const plan = isProcessRun(run) ? [] : await loadRunPlan(run);
  const plannedIds = new Set(plan.filter((x) => x.product).map((x) => Number(x.product.id)));

  if (hasProductionSteps) {
    const flow = run.flowId ? await getFlow(run.flowId) : null;
    const scopedCategories = filterCategoriesForRun(run, categories, flow, products);
    // מוצר שסומן ואינו ברשימת התזרים — גם הוא אפשרי לרישום
    const flowProducts = await filterProductsForRun(run, products, categories);
    const scopedProducts = plannedFirst([...flowProducts, ...plan.map((x) => x.product).filter((p) => p && !flowProducts.some((q) => idsEqual(q.id, p.id)))], plannedIds);
    const selectedCategories = {};
    const selectedFormProducts = {};
    if (productionStepIdx >= 0) {
      const i = productionStepIdx;
      const key = runProdCategoryKey(i);
      let cat = container.dataset[key] || '';
      if (!cat && scopedCategories.length === 1) cat = String(scopedCategories[0].id);
      if (!cat && run.productId) {
        const p = productMap.get(run.productId);
        if (p) cat = String(p.categoryId);
      }
      selectedCategories[i] = cat;
      selectedFormProducts[i] = container.dataset[`runProdFormProduct_${i}`] || '';
    }
    // Sticky date only applies to the same run — otherwise continuing an old
    // run defaulted to "today" and leaked production into the wrong month.
    const stickySameRun = container.dataset.runProdDateRunId === String(runId);
    const stickyDate = stickySameRun ? container.dataset.runProdDate : '';
    productionCtx = {
      prodDate: (stickyDate && /^\d{4}-\d{2}-\d{2}$/.test(stickyDate) ? stickyDate : '')
        || run.date
        || todayISO(),
      selectedCategories,
      selectedFormProducts,
      listProductFilter: container.dataset.runProdFilter || '',
      scopedCategories,
      scopedProducts,
      runEntries,
      catMap,
      productMap,
    };
  }

  const showTopProduction = productionStepIdx >= 0 && productionCtx;
  const topProductionHTML = showTopProduction
    ? stepProductionPanelHTML({
      stepIndex: productionStepIdx,
      prodDate: productionCtx.prodDate,
      selectedCategory: productionCtx.selectedCategories[productionStepIdx] || '',
      selectedFormProduct: productionCtx.selectedFormProducts[productionStepIdx] || '',
      listProductFilter: productionCtx.listProductFilter,
      scopedCategories: productionCtx.scopedCategories,
      scopedProducts: productionCtx.scopedProducts,
      runEntries: productionCtx.runEntries,
      catMap: productionCtx.catMap,
      productMap: productionCtx.productMap,
      canAdd: run.status === 'active' || run.status === 'completed',
      canManageEntries: true,
      run,
      trolleyProductId: container.dataset.runTrolleyProduct || '',
      wasteChecked: container.dataset.runProdWaste === String(run.id),
      plannedIds,
    })
    : '';

  const runDurMs = runDurationMs(run);
  const runDurationLabel = runDurMs != null
    ? `${formatDuration(runDurMs)}${run.status === 'active' ? ' (בתהליך)' : ''}`
    : '—';
  const categoryById = new Map();
  for (const c of categories) {
    categoryById.set(c.id, c);
    categoryById.set(String(c.id), c);
  }
  const runMetrics = computeRunMetrics(run, runEntries, { productMap, categoryMap: categoryById });
  if (productionCtx) productionCtx.bakeTimes = await bakeTimesForProducts(productionCtx.scopedProducts);
  const trolleyCardHTML = showTopProduction && runUsesTrolleys(run, productionCtx.scopedProducts)
    ? trolleyPanelHTML(run, {
      products: productionCtx.scopedProducts,
      selectedId: container.dataset.runTrolleyProduct || '',
      plannedIds,
      bakeTimes: productionCtx.bakeTimes,
      canAdd: run.status === 'active' || run.status === 'completed',
    })
    : '';
  const process = await processStationParts(run);
  const planEditable = run.status === 'active';

  /** מסך אצווה אחד — מספרים, כפתורי רישום, ושורה סגורה לכל נושא. מוצר וחומר באותה מסגרת */
  function runStationHTML() {
    const workSteps = shownSteps(run.steps);
    const active = run.status === 'active';
    const canRecord = active || run.status === 'completed';
    const usesTrolleys = !!trolleyCardHTML;
    const { totalValue } = metricsProductionValueBreakdown(runMetrics || {}, productMap);
    const waste = Number(runMetrics?.wasteQty) || 0;
    const portions = portionsAmountText(Number(runMetrics?.portionCount) || 0, Number(runMetrics?.portionKgOnly) || 0);
    const fromFlows = (run.processUseCopies || []).length;
    const lots = runLotEntries(run, portionPresets);
    const stat = (kind, label, value) => `<button type="button" class="run-num" data-metrics-detail="${kind}"><span>${label}</span><b>${value}</b></button>`;
    const section = (key, title, value, body, { warn = false, open = false, id = '' } = {}) => `
      <details class="run-sec" data-run-collapse="${key}"${id ? ` id="${id}"` : ''}${isRunSectionOpen(run.id, key, open) ? ' open' : ''}>
        <summary><span class="run-sec-title">${title}</span><span class="run-sec-value${warn ? ' is-warn' : ''}">${value}</span><span class="flow-run-collapse-chevron" aria-hidden="true"></span></summary>
        <div class="run-sec-body">${body}</div>
      </details>`;
    const checklist = (kind, checks) => (checks.length
      ? runChecklistHTML(kind, checks, { flowLabel: prepFlowLabel, open: isRunSectionOpen(run.id, `check-${kind}`, false), collapseKey: `check-${kind}` })
      : '');
    return `
    <div class="run-station${process ? ' pm-station' : ''}">
      <div class="run-top">
        <button type="button" class="run-icon-btn" id="back-to-list" aria-label="חזרה">→</button>
        <div class="run-top-name">
          <h2>${escapeHtml(run.flowName || runTitle(run, catMap, productMap, groupMap))}${run.batchNumber ? ` · <bdi>${escapeHtml(run.batchNumber)}</bdi>` : ''}</h2>
          <p>התחילה ${formatRunTimestamp(run.startedAt, run.date)}${run.status === 'completed' ? ` · <b class="run-done-mark">✓ הסתיימה ${run.completedAt ? formatRunTimestamp(run.completedAt) : ''}</b>` : ''}${process?.note ? ` · ${process.note}` : ''}</p>
        </div>
        <button type="button" class="run-icon-btn" id="run-label" aria-label="מדבקה לאצווה">🏷</button>
        <button type="button" class="run-icon-btn" id="run-menu" aria-label="עוד פעולות">⋯</button>
      </div>
      ${process ? `
      ${process.top}
      <div class="run-nums">
        ${process.nums.map((n) => `<button type="button" class="run-num${n.warn ? ' is-warn' : ''}" data-run-jump="${n.key}"><span>${n.label}</span><b>${n.value}</b></button>`).join('')}
      </div>
      <div class="run-adds">
        ${process.adds.map((b) => `<button type="button" data-run-jump="${b.key}" data-focus="${b.focus || ''}" data-note="${b.toast || ''}">${b.label}</button>`).join('')}
      </div>` : `
      <div class="run-nums">
        ${stat('products', 'ייצור', runQuantityLabel(runEntries, productMap, catMap) || '0')}
        ${stat('portions', 'מנות', portions || '0')}
        ${stat('waste', 'פחת', waste ? `−${formatDecimal(waste)}` : '0')}
        ${stat('value', 'ערך', totalValue > 0 ? formatMoney(totalValue) : '—')}
      </div>
      ${canRecord ? `<div class="run-adds">
        ${showTopProduction ? `<button type="button" data-run-add="production">📦 ${usesTrolleys ? 'בלי עגלה' : '+ ייצור'}</button>` : ''}
        <button type="button" data-run-add="portions">🍽 + מנות</button>
        ${showTopProduction ? '<button type="button" data-run-add="waste">🔻 + פחת</button>' : ''}
      </div>` : ''}`}
      ${process ? '' : planRowHTML(plan, { canEdit: planEditable })}
      ${trolleyCardHTML ? `<div class="run-trolleys">${trolleyCardHTML}</div>` : ''}
      <div class="run-secs">
        ${workSteps.length || plan.length ? section('steps', 'שלבי הכנה',
    plan.length ? (plan.length === 1 ? 'מוצר אחד' : `${plan.length} מוצרים`) : (workSteps.length === 1 ? 'שלב אחד' : `${workSteps.length} שלבים`),
    `${planBodyHTML(plan, { canEdit: planEditable })}
          ${workSteps.length && needsFlowSteps(plan, workSteps) ? `<ol class="prep-steps">${workSteps.map((step, i) => renderPrepStep(run, step, i + 1, portionPresets)).join('')}</ol>` : ''}`,
    { open: active && plan.some((x) => x.steps.length) }) : ''}
        ${process ? process.sections.map((x) => section(x.key, x.title, x.value, x.body, { warn: x.warn })).join('') : `
        ${section('lots', 'מספרי מנה', !lots.total ? 'אין מנות' : (lots.missing ? `חסר ב-${lots.missing} מתוך ${lots.total}` : `✓ ${lots.total}`), `${lots.bodyHTML}${(runMetrics?.ingredientBatchTracking || []).length ? batchTrackHTML(runMetrics.ingredientBatchTracking) : ''}`, { warn: lots.missing > 0 })}
        ${section('portions', 'מנות', [portions, fromFlows ? `${fromFlows} מתזרים חומרים` : '', plannedMaterials(run).length ? `🥣 ${plannedMaterials(run).length} · כמות בסיום` : ''].filter(Boolean).join(' · ') || 'לא נרשמו', renderRunPortionsSectionHTML(run, portionPresets, { canEdit: canRecord, materials: kitchenMaterials, suppliers: kitchenSuppliers }))}
        ${showTopProduction ? section('production', 'רישומי ייצור', runEntries.length ? `${runEntries.length} רישומים` : 'לא נרשמו', topProductionHTML, { id: 'flow-production-anchor' }) : ''}`}
        ${section('time', 'זמנים', runDurationLabel, renderRunTimeSectionHTML(run))}
        ${checklist('prep', prepChecks)}
        ${checklist('clean', cleaningChecks)}
      </div>
      ${active ? `<button type="button" class="btn btn-primary run-finish-main" id="run-finish-batch">✓ סיימתי את האצווה</button>` : ''}
    </div>`;
  }

  // שמירה באמצע המסך לא מקפיצה למעלה
  const sameRun = container.dataset.shownRunId === String(run.id) && !!container.querySelector('.run-station');
  const scrollY = sameRun ? [container.scrollTop, window.scrollY] : [0, 0];
  if (ctx.isStale?.()) return;
  container.innerHTML = runStationHTML();

  container.dataset.shownRunId = String(run.id);
  container.scrollTop = scrollY[0];
  window.scrollTo(0, scrollY[1]);

  bindRunChecklists(container);
  bindRunCollapse(container, run.id);
  if (!process) {
    const planProducts = productionCtx?.scopedProducts || await filterProductsForRun(run, products, categories);
    bindRunPlan(container, run, plan, {
      products: planProducts.filter((p) => p.active !== false && !isProductWasteCategory(categories.find((c) => idsEqual(c.id, p.categoryId)))),
      rerender: () => renderProcess(container),
    });
  }

  document.getElementById('edit-run-time')?.addEventListener('click', () => {
    openRunDetailsModal(container, run, ctx, { focusTime: true });
  });

  const syncFromFlow = async () => {
    try {
      const res = await syncProductionRunWithFlow(run.id);
      requestAutoBackupNow().catch(() => {});
      showToast(res.updated ? 'התזרים עודכן מההגדרות ✓' : 'כבר מעודכן');
      container.dataset.runId = String(run.id);
      container.dataset.view = 'run';
      renderProcess(container);
    } catch (err) {
      showToast(err.message || 'שגיאה');
    }
  };
  document.getElementById('run-label')?.addEventListener('click', () => {
    const listProducts = isProcessRun(run) ? [] : mergeRunListProducts(
      productionCtx?.scopedProducts || (run.productId && productMap.get(run.productId) ? [productMap.get(run.productId)] : []),
      runEntries,
      productMap,
    ).filter((p) => !isProductWasteCategory(categories.find((c) => Number(c.id) === Number(p.categoryId))));
    openRunLabelModal(run, listProducts, runEntries).catch((err) => showToast(err.message || 'שגיאה'));
  });
  document.getElementById('run-finish-batch')?.addEventListener('click', () => {
    openFinishBatchModal(run, runEntries, productMap, () => {
      container.dataset.runId = String(run.id);
      container.dataset.view = isProcessRun(run) ? 'list' : 'run';
      renderProcess(container);
    });
  });
  document.getElementById('run-menu')?.addEventListener('click', () => {
    openActionsMenu(`${run.flowName || 'אצווה'} · ${run.batchNumber || ''}`, [
      ...(process?.actions || []),
      ['report', '📄 דוח אצווה ועקיבות'],
      ['qr', '🔳 ברקוד לאצווה'],
      ['details', '📋 פרטי אצווה ושעות'],
      ['sync', '🔄 רענון מהגדרות התזרים'],
      ['delete', '🗑 מחיקת האצווה', true],
    ], async (act) => {
      if (act === 'report') (await import('./trace-report.js?v=822')).openBatchReport(run.id);
      else if (act === 'qr') await openRunQrModal(run);
      else if (act === 'details') openRunDetailsModal(container, run, ctx);
      else if (act === 'sync') await syncFromFlow();
      else if (act === 'delete') await confirmDeleteRun(container, run);
      else await runProcessAction(act, run.id, () => renderProcess(container));
    });
  });

  // כפתורי הרישום פותחים את אותו טופס שבתוך הסעיף — מקום אחד לרשום
  const openSection = (key) => {
    const box = container.querySelector(`.run-sec[data-run-collapse="${key}"]`);
    if (!box) return null;
    box.open = true;
    box.scrollIntoView({ block: 'start' });
    return box;
  };
  const openProductionForm = (waste) => {
    const box = openSection('production');
    const manual = box?.querySelector('.flow-production-manual');
    if (manual) manual.open = true;
    const check = box?.querySelector('.flow-prod-waste');
    if (check && check.checked !== waste) {
      check.checked = waste;
      check.dispatchEvent(new Event('change'));
    }
    const product = box?.querySelector('select.flow-prod-product');
    (product && !product.value ? product : box?.querySelector('.flow-prod-qty'))?.focus({ preventScroll: true });
  };
  container.querySelectorAll('[data-run-add]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (btn.dataset.runAdd !== 'portions') return openProductionForm(btn.dataset.runAdd === 'waste');
      openSection('portions');
      if (document.getElementById('run-portion-add-form')?.classList.contains('hidden')) {
        document.getElementById('run-portion-add-toggle')?.click();
      }
      return undefined;
    });
  });
  container.querySelectorAll('[data-run-jump]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const box = openSection(btn.dataset.runJump);
      if (btn.dataset.note) showToast(btn.dataset.note);
      if (btn.dataset.focus) box?.querySelector(btn.dataset.focus)?.focus({ preventScroll: true });
    });
  });
  container.querySelectorAll('.run-open-production').forEach((btn) => {
    btn.addEventListener('click', () => openProductionForm(false));
  });

  // כפתור הניווט התחתון לפי סוג האצווה (גם כשנפתחה מהבית / ממעקב אצוות)
  setMaterialMode(isProcessRun(run) ? 'materials' : 'products');
  document.querySelectorAll('.bottom-nav .nav-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.screen === (isProcessRun(run) ? 'materials' : 'process'));
  });
  document.getElementById('back-to-list')?.addEventListener('click', async () => {
    container.dataset.view = 'list';
    delete container.dataset.runId;
    const { navigate } = await import('../app.js?v=822');
    navigate(isProcessRun(run) ? 'materials' : 'process');
  });

  const refreshAfterPortionUse = () => {
    container.dataset.runId = String(run.id);
    container.dataset.view = 'run';
    renderProcess(container);
  };
  const portionUseSlot = document.getElementById('run-process-portion-slot');
  if (portionUseSlot && !isProcessRun(run)) {
    renderProductPortionUseHTML(run).then((html) => {
      if (!portionUseSlot.isConnected) return;
      portionUseSlot.innerHTML = html;
      bindProductPortionUse(container, run, () => {
        requestAutoBackupNow().catch(() => {});
        refreshAfterPortionUse();
      });
    }).catch((err) => console.warn('process portion use', err));
  }

  if (!isProcessRun(run)) bindReadyMaterials(container, run, refreshAfterPortionUse);

  if (process) bindProcessSlot(container, run, () => renderProcess(container));

  container.querySelectorAll('.flow-portion-add-toggle').forEach((btn) => {
    btn.addEventListener('click', () => {
      const stepIndex = btn.dataset.step;
      const form = container.querySelector(`[data-step-add-form="${stepIndex}"]`);
      if (!form) return;
      const opening = form.classList.contains('hidden');
      form.classList.toggle('hidden');
      btn.textContent = opening ? '− ביטול' : '+ הוסף מנות';
      if (opening) form.querySelector('.flow-portion-add-count')?.focus();
    });
  });

  container.querySelectorAll('.flow-portion-add-preset').forEach((sel) => {
    const syncPackagingBtn = () => {
      const form = sel.closest('.flow-portion-add-form');
      const wrap = form?.querySelector('.flow-portion-packaging-actions');
      const listBtn = form?.querySelector('.flow-portion-packaging-list-btn');
      if (!wrap || !listBtn) return;
      const opt = sel.selectedOptions?.[0];
      const fromRecipe = opt?.dataset.fromRecipe === '1';
      const presetId = sel.value;
      wrap.hidden = !(fromRecipe && presetId);
      listBtn.dataset.presetId = fromRecipe ? presetId : '';
      listBtn.dataset.portionName = fromRecipe ? (opt?.textContent || '').replace(/^★\s*/, '').trim() : '';
    };
    sel.addEventListener('change', syncPackagingBtn);
    syncPackagingBtn();
  });

  container.querySelectorAll('.flow-portion-add-save').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (btn.dataset.saving === '1') return;
      const stepIndex = Number(btn.dataset.step);
      const wrap = container.querySelector(`[data-step-add-form="${stepIndex}"]`);
      const count = wrap?.querySelector('.flow-portion-add-count')?.value;
      const date = wrap?.querySelector('.flow-portion-add-date')?.value;
      const presetId = wrap?.querySelector('.flow-portion-add-preset')?.value || null;
      btn.dataset.saving = '1';
      btn.disabled = true;
      try {
        const { batchIndex } = await addRunStepPortionBatch(run.id, stepIndex, { presetId, count, date });
        requestAutoBackupNow().catch(() => {});
        showToast('מנות נוספו ✓');
        await tryPortionInventory(run, { stepIndex, batchIndex });
        container.dataset.runId = String(run.id);
        container.dataset.view = 'run';
        renderProcess(container);
      } catch (err) {
        btn.dataset.saving = '';
        btn.disabled = false;
        showToast(err.message || 'שגיאה');
      }
    });
  });

  container.querySelectorAll('.flow-portion-batch-count-input').forEach((input) => {
    const saveBatch = async () => {
      const stepIndex = Number(input.dataset.step);
      const batchIndex = Number(input.dataset.batch);
      try {
        const step = run.steps[stepIndex];
        const prev = getStepPortionBatches(step)[batchIndex];
        await updateRunStepPortionBatch(run.id, stepIndex, batchIndex, { count: input.value });
        requestAutoBackupNow().catch(() => {});
        showToast('כמות עודכנה ✓');
        if (prev?.inventoryIssued) {
          await tryPortionInventory(run, { stepIndex, batchIndex });
        }
        container.dataset.runId = String(run.id);
        container.dataset.view = 'run';
        renderProcess(container);
      } catch (err) {
        showToast(err.message || 'שגיאה');
      }
    };
    input.addEventListener('change', saveBatch);
  });

  container.querySelectorAll('.flow-portion-batch-date-input').forEach((input) => {
    input.addEventListener('change', async () => {
      const stepIndex = Number(input.dataset.step);
      const batchIndex = Number(input.dataset.batch);
      try {
        await updateRunStepPortionBatch(run.id, stepIndex, batchIndex, { date: input.value });
        requestAutoBackupNow().catch(() => {});
        showToast('תאריך עודכן ✓');
      } catch (err) {
        showToast(err.message || 'שגיאה');
      }
    });
  });

  container.querySelectorAll('.flow-portion-batch-del').forEach((btn) => {
    btn.addEventListener('click', () => {
      const stepIndex = Number(btn.dataset.step);
      const batchIndex = Number(btn.dataset.batch);
      const key = btn.dataset.rec;
      const prev = getStepPortionBatches(run.steps[stepIndex])[batchIndex];
      deleteWithUndo({
        text: `${prev?.name || 'מנה'} × ${formatDecimal(prev?.count)}`,
        row: `.flow-portion-batch-item:has(.flow-portion-batch-del[data-step="${stepIndex}"][data-rec="${CSS.escape(key)}"])`,
        commit: async () => {
          const batches = getStepPortionBatches((await getProductionRun(run.id))?.steps[stepIndex]);
          const index = portionBatchKey(batches[batchIndex]) === key ? batchIndex : batches.findIndex((b) => portionBatchKey(b) === key);
          if (index < 0) throw new Error('הרשומה השתנתה בינתיים ולא נמחקה');
          if (batches[index].inventoryIssued) await syncPortionInventory(run, { stepIndex, batchIndex: index, issue: false, quiet: true });
          await deleteRunStepPortionBatch(run.id, stepIndex, index);
          requestAutoBackupNow().catch(() => {});
        },
        refresh: refreshRunView,
      });
    });
  });

  const refreshRunView = () => {
    container.dataset.runId = String(run.id);
    container.dataset.view = 'run';
    renderProcess(container);
  };

  document.getElementById('run-portion-add-toggle')?.addEventListener('click', () => {
    const form = document.getElementById('run-portion-add-form');
    const btn = document.getElementById('run-portion-add-toggle');
    if (!form || !btn) return;
    const opening = form.classList.contains('hidden');
    form.classList.toggle('hidden');
    btn.textContent = opening ? '− ביטול' : '+ הוסף מנה';
    if (opening) document.getElementById('run-portion-add-count')?.focus();
  });

  document.getElementById('run-portion-add-save')?.addEventListener('click', async () => {
    const btn = document.getElementById('run-portion-add-save');
    if (btn?.dataset.saving === '1') return;
    if (btn) {
      btn.dataset.saving = '1';
      btn.disabled = true;
    }
    try {
      const { logId } = await addRunPortionLog(run.id, {
        presetId: document.getElementById('run-portion-add-preset')?.value || null,
        count: document.getElementById('run-portion-add-count')?.value,
        date: document.getElementById('run-portion-add-date')?.value,
      });
      requestAutoBackupNow().catch(() => {});
      showToast('מנה נוספה ✓');
      await tryPortionInventory(run, { logId });
      refreshRunView();
    } catch (err) {
      if (btn) {
        btn.dataset.saving = '';
        btn.disabled = false;
      }
      showToast(err.message || 'שגיאה');
    }
  });

  container.querySelectorAll('.run-portion-log-count').forEach((input) => {
    input.addEventListener('change', async () => {
      try {
        const prev = getRunPortionLogs(run).find((l) => Number(l.id) === Number(input.dataset.logId));
        await updateRunPortionLog(run.id, input.dataset.logId, { count: input.value });
        requestAutoBackupNow().catch(() => {});
        showToast('כמות עודכנה ✓');
        if (prev?.inventoryIssued) {
          await tryPortionInventory(run, { logId: input.dataset.logId });
          refreshRunView();
        }
      } catch (err) {
        showToast(err.message || 'שגיאה');
      }
    });
  });

  container.querySelectorAll('.portion-stock-toggle').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (btn.disabled) return;
      btn.disabled = true;
      const { step, batch, logId, issue } = btn.dataset;
      try {
        await syncPortionInventory(run, { ...(step ? { stepIndex: Number(step), batchIndex: Number(batch) } : { logId }), issue: issue === '1' });
      } catch (err) {
        showToast(err.message || 'שגיאה');
      }
      refreshRunView();
    });
  });

  container.querySelectorAll('.run-portion-log-date').forEach((input) => {
    input.addEventListener('change', async () => {
      try {
        await updateRunPortionLog(run.id, input.dataset.logId, { date: input.value });
        requestAutoBackupNow().catch(() => {});
        showToast('תאריך עודכן ✓');
      } catch (err) {
        showToast(err.message || 'שגיאה');
      }
    });
  });

  container.querySelectorAll('.run-portion-log-del').forEach((btn) => {
    btn.addEventListener('click', () => {
      const find = (r) => getRunPortionLogs(r).find((l) => Number(l.id) === Number(btn.dataset.logId));
      const log = find(run);
      deleteWithUndo({
        text: `${log?.name || 'מנה'} × ${formatDecimal(log?.count)}`,
        row: `.run-portion-log-item[data-log-id="${btn.dataset.logId}"]`,
        commit: async () => {
          if (find(await getProductionRun(run.id))?.inventoryIssued) await syncPortionInventory(run, { logId: btn.dataset.logId, issue: false, quiet: true });
          await deleteRunPortionLog(run.id, btn.dataset.logId);
          requestAutoBackupNow().catch(() => {});
        },
        refresh: refreshRunView,
      });
    });
  });

  document.getElementById('run-processing-add-toggle')?.addEventListener('click', () => {
    const form = document.getElementById('run-processing-add-form');
    const btn = document.getElementById('run-processing-add-toggle');
    if (!form || !btn) return;
    const opening = form.classList.contains('hidden');
    form.classList.toggle('hidden');
    btn.textContent = opening ? '− ביטול' : '+ הוסף עיבוד';
  });

  document.getElementById('run-processing-add-save')?.addEventListener('click', async () => {
    const btn = document.getElementById('run-processing-add-save');
    if (btn?.dataset.saving === '1') return;
    const hidden = document.getElementById('run-processing-material');
    const matId = Number(hidden?.value) || null;
    const mat = matId
      ? kitchenMaterials.find((m) => Number(m.id) === matId)
      : null;
    if (!matId || !mat) {
      showToast('בחר חומר גלם מהרשימה');
      return;
    }
    const supplierName = mat.supplierId
      ? (kitchenSuppliers.find((s) => Number(s.id) === Number(mat.supplierId))?.name || '')
      : '';
    if (btn) {
      btn.dataset.saving = '1';
      btn.disabled = true;
    }
    try {
      await addRunMaterialProcessingLog(run.id, {
        rawMaterialId: mat.id,
        materialName: mat.name || '',
        supplierId: mat.supplierId || null,
        supplierName,
        weightBeforeKg: document.getElementById('run-processing-before')?.value,
        weightAfterKg: document.getElementById('run-processing-after')?.value,
        date: document.getElementById('run-processing-date')?.value,
      });
      requestAutoBackupNow().catch(() => {});
      showToast('עיבוד נשמר ✓');
      refreshRunView();
    } catch (err) {
      if (btn) {
        btn.dataset.saving = '';
        btn.disabled = false;
      }
      showToast(err.message || 'שגיאה');
    }
  });

  bindRunProcessingMaterialSearch(kitchenMaterials, kitchenSuppliers);

  container.querySelectorAll('.run-processing-del').forEach((btn) => {
    btn.addEventListener('click', () => deleteWithUndo({
      text: `עיבוד ${btn.closest('.run-processing-item')?.querySelector('.flow-portion-batch-name')?.textContent || ''}`,
      row: `.run-processing-item[data-proc-id="${btn.dataset.procId}"]`,
      commit: async () => {
        await deleteRunMaterialProcessingLog(run.id, btn.dataset.procId);
        requestAutoBackupNow().catch(() => {});
      },
      refresh: refreshRunView,
    }));
  });

  wirePortionIngredientsButtons(container, {
    onSaved: () => renderProcess(container),
  });

  bindRunMetricsDetailClicks(container, run, { productMap, catMap });

  bindRunProductionPanels(container, run, productionCtx);
  bindTodayDateButtons(container);
}

function syncFlowProdQtyField(panel, productMap) {
  const productInput = panel.querySelector('.flow-prod-product');
  const qtyInput = panel.querySelector('.flow-prod-qty');
  const qtyLabel = panel.querySelector('.flow-prod-qty-label');
  if (!productInput || !qtyInput || !qtyLabel) return;
  const p = mapGetById(productMap, productInput.value);
  const isKg = productRecordUsesKg(p);
  qtyLabel.textContent = isKg ? 'משקל (ק"ג)' : "כמות (יח')";
  qtyInput.min = isKg ? '0.001' : '1';
  qtyInput.step = isKg ? '0.001' : '1';
  qtyInput.placeholder = isKg ? '2.5' : '50';
}

function syncFlowProdWasteField(panel, productMap, categories = []) {
  const wasteInput = panel.querySelector('.flow-prod-waste');
  if (!wasteInput) return;
  const productInput = panel.querySelector('.flow-prod-product');
  const catSelect = panel.querySelector('.flow-prod-category');
  const p = mapGetById(productMap, productInput?.value);
  const catId = catSelect?.value || p?.categoryId;
  const cat = (categories || []).find((c) => idsEqual(c.id, catId));
  if (isProductWasteCategory(cat) || isProductWasteCategory(p)) wasteInput.checked = true;
  paintProdWaste(wasteInput);
}

/** ייצור: כפתור רגיל. פחת: במקומו כפתורי הסיבה, וכל אחד מהם שומר */
function paintProdWaste(input) {
  const form = input.closest('form');
  form.querySelector('.flow-prod-submit').hidden = input.checked;
  form.querySelector('.flow-prod-reasons').hidden = !input.checked;
}

function bindRunProductionPanels(container, run, productionCtx) {
  if (!productionCtx) return;
  const { productMap, scopedCategories } = productionCtx;

  bindTrolleyPanel(container, run, {
    products: trolleyProducts(productionCtx.scopedProducts),
    entries: productionCtx.runEntries,
    bakeTimes: productionCtx.bakeTimes,
    onSelect: (id) => { container.dataset.runTrolleyProduct = id; },
    rerender: () => {
      container.dataset.runId = String(run.id);
      container.dataset.view = 'run';
      return renderProcess(container);
    },
  });

  container.querySelectorAll('.flow-prod-date').forEach((input) => {
    input.addEventListener('change', (e) => {
      container.dataset.runProdDate = e.target.value;
      container.dataset.runProdDateRunId = String(run.id);
    });
  });

  // «פחת» נשאר מסומן גם כשהמסך מתרענן אחרי בחירת קטגוריה — שפחת לא יירשם כייצור
  container.querySelectorAll('.flow-prod-waste').forEach((input) => {
    input.addEventListener('change', () => {
      if (input.checked) container.dataset.runProdWaste = String(run.id);
      else delete container.dataset.runProdWaste;
      paintProdWaste(input);
    });
  });

  container.querySelectorAll('.flow-prod-category').forEach((select) => {
    select.addEventListener('change', (e) => {
      const stepIndex = e.target.closest('[data-step-production]')?.dataset.stepProduction;
      if (stepIndex == null) return;
      container.dataset[runProdCategoryKey(stepIndex)] = e.target.value;
      delete container.dataset[`runProdFormProduct_${stepIndex}`];
      container.dataset.runId = String(run.id);
      container.dataset.view = 'run';
      renderProcess(container);
    });
  });

  container.querySelectorAll('.flow-prod-list-filter').forEach((select) => {
    select.addEventListener('change', (e) => {
      container.dataset.runProdFilter = e.target.value;
      container.dataset.runId = String(run.id);
      container.dataset.view = 'run';
      renderProcess(container);
    });
  });

  container.querySelectorAll('.flow-prod-product').forEach((select) => {
    if (select.tagName !== 'SELECT') return;
    select.addEventListener('change', () => {
      const stepIndex = select.closest('[data-step-production]')?.dataset.stepProduction;
      if (stepIndex != null) {
        container.dataset[`runProdFormProduct_${stepIndex}`] = select.value;
      }
      syncFlowProdQtyField(select.closest('.flow-production-panel'), productMap);
      syncFlowProdWasteField(select.closest('.flow-production-panel'), productMap, scopedCategories);
    });
    syncFlowProdQtyField(select.closest('.flow-production-panel'), productMap);
    syncFlowProdWasteField(select.closest('.flow-production-panel'), productMap, scopedCategories);
  });

  container.querySelectorAll('.flow-production-form').forEach((form) => {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const stepIndex = Number(form.dataset.step);
      const panel = form.closest('.flow-production-panel');
      const date = panel.querySelector('.flow-prod-date')?.value;
      const productId = panel.querySelector('.flow-prod-product')?.value;
      const quantity = panel.querySelector('.flow-prod-qty')?.value;
      const isWaste = !!panel.querySelector('.flow-prod-waste')?.checked;
      if (!productId) return showToast('בחר קטגוריה ומוצר');
      const wasteReason = isWaste ? e.submitter?.value || '' : '';
      if (isWaste && !wasteReason) return showToast('נוגעים בסיבה כדי לרשום את הפחת');
      if (form.dataset.saving) return;
      const fromTrolleys = isWaste ? null : productionCtx.runEntries
        .find((entry) => entry.date === date && String(entry.productId) === String(productId) && entry.trolleyIds?.length);
      if (fromTrolleys && !confirm(`ביום הזה כבר נרשמו ${Number(fromTrolleys.quantity).toLocaleString('he-IL')} יח׳ בעגלות. להוסיף עליהן עוד ${quantity}?`)) return;
      form.dataset.saving = '1';
      try {
        const before = await productionSnapshot(run.id);
        await addRunStepProductionEntry(run.id, stepIndex, { date, productId, quantity, isWaste, wasteReason });
        if (!isWaste) await joinRunPlan(run.id, productId);
        requestAutoBackupNow().catch(() => {});
        showToast(isWaste ? `פחת נרשם: ${wasteReason} ✓` : 'ייצור נרשם ✓');
        delete container.dataset.runProdWaste;
        container.dataset.runProdDate = date;
        container.dataset.runProdDateRunId = String(run.id);
        container.dataset.runId = String(run.id);
        container.dataset.view = 'run';
        const qtyInput = panel.querySelector('.flow-prod-qty');
        if (qtyInput) qtyInput.value = '';
        await renderProcess(container);
        askLateMaterials(run.id, before, () => renderProcess(container));
      } catch (err) {
        delete form.dataset.saving;
        showToast(err.message || 'שגיאה');
      }
    });
  });

  container.querySelectorAll('.flow-prod-del').forEach((btn) => {
    btn.addEventListener('click', () => {
      const entryId = Number(btn.dataset.id);
      const entry = productionCtx.runEntries.find((e) => e.id === entryId);
      const product = productMap.get(entry?.productId);
      const again = () => {
        container.dataset.runId = String(run.id);
        container.dataset.view = 'run';
        return renderProcess(container);
      };
      deleteWithUndo({
        text: `${product?.name || entry?.productName || 'רישום'} · ${product ? formatProductQuantity(product, entry.quantity) : formatDecimal(entry?.quantity)}`,
        row: `.flow-production-entry[data-entry-id="${entryId}"]`,
        commit: async () => {
          const before = await productionSnapshot(run.id);
          await removeRunStepProductionEntry(run.id, Number(btn.dataset.step), entryId);
          requestAutoBackupNow().catch(() => {});
          askLateMaterials(run.id, before, () => { if (container.dataset.view === 'run' && container.dataset.runId === String(run.id)) again(); });
        },
        refresh: again,
      });
    });
  });

  container.querySelectorAll('.flow-prod-edit').forEach((btn) => {
    btn.addEventListener('click', () => {
      const entryId = Number(btn.dataset.id);
      const entry = productionCtx.runEntries.find((e) => e.id === entryId);
      if (!entry) return;
      const p = productMap.get(entry.productId);
      openEntryEditor(entry, p, {
        onSaved: () => {
          container.dataset.runId = String(run.id);
          container.dataset.view = 'run';
          return renderProcess(container);
        },
      });
    });
  });
}

function openRunDetailsModal(container, run, ctx, { focusTime = false } = {}) {
  const startDate = runStartDateIso(run) || todayISO();
  const startTime = isoToTimeInput(run.startedAt) || '';
  const endDate = run.completedAt ? String(run.completedAt).slice(0, 10) : '';
  const endTime = run.completedAt ? (isoToTimeInput(run.completedAt) || '') : '';
  const endDisabled = run.status !== 'completed';

  openModal({
    title: focusTime ? 'זמני תזרים' : 'פרטי תהליך',
    bodyHTML: `
      ${focusTime ? '' : `
      <div class="form-group">
        <label for="run-batch-number">מספר אצווה</label>
        <input type="text" id="run-batch-number" value="${escapeHtml(run.batchNumber || '')}" placeholder="אופציונלי">
      </div>`}
      <div class="form-row" style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
        <div class="form-group">
          <label for="run-started-date">תאריך התחלה</label>
          <input type="date" id="run-started-date" value="${startDate}">
        </div>
        <div class="form-group">
          <label for="run-started-time">שעת התחלה</label>
          <input type="time" id="run-started-time" value="${escapeHtml(startTime)}">
        </div>
      </div>
      <div class="form-row" style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
        <div class="form-group">
          <label for="run-completed-date">תאריך סיום</label>
          <input type="date" id="run-completed-date" value="${endDate}"${endDisabled ? ' disabled' : ''}>
        </div>
        <div class="form-group">
          <label for="run-completed-time">שעת סיום</label>
          <input type="time" id="run-completed-time" value="${escapeHtml(endTime)}"${endDisabled ? ' disabled' : ''}>
        </div>
      </div>
      ${endDisabled
    ? '<p class="form-hint">סיום יתמלא אוטומטית כשמסיימים את כל השלבים · ניתן לעריכה אחרי השלמת התזרים</p>'
    : ''}`,
    footerHTML: `
      <button class="btn btn-secondary modal-cancel">ביטול</button>
      <button class="btn btn-primary" id="save-run-details">שמור</button>`,
  });

  document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);

  document.getElementById('save-run-details')?.addEventListener('click', async () => {
    try {
      const payload = {
        batchNumber: focusTime
          ? (run.batchNumber || '')
          : (document.getElementById('run-batch-number')?.value ?? ''),
        startedDate: document.getElementById('run-started-date').value,
        startedTime: document.getElementById('run-started-time')?.value || '',
      };
      if (run.status === 'completed') {
        payload.completedDate = document.getElementById('run-completed-date').value;
        payload.completedTime = document.getElementById('run-completed-time')?.value || '';
      }
      await updateProductionRunDetails(run.id, payload);
      closeModal();
      showToast(focusTime ? 'זמנים נשמרו ✓' : 'פרטים נשמרו ✓');
      container.dataset.runId = String(run.id);
      container.dataset.view = 'run';
      if (payload.startedDate) container.dataset.selectedDate = payload.startedDate;
      renderProcess(container);
    } catch (err) {
      showToast(err.message || 'שגיאה');
    }
  });
}


/** פעולות ⋯ של תזרים מוצר — מהרשימה וממסך העריכה */
function productFlowDeps(container, ctx) {
  return {
    rerender: () => renderProcess(container),
    openHistory: (flow) => {
      container.dataset.flowHistoryBack = container.dataset.view || 'list';
      openFlowHistoryView(container, flow.id);
    },
    openDuplicate: (flow) => openDuplicateFlowModal(container, ctx, flow, flow.stepCount),
  };
}

async function renderManageView(container, ctx) {
  const back = () => {
    container.dataset.view = 'list';
    container.dataset.manageFlowId = '';
    renderProcess(container);
  };
  const found = await renderProductFlowEdit(container, container.dataset.manageFlowId, {
    ...productFlowDeps(container, ctx),
    back,
    isStale: ctx.isStale,
    wireIngredients: (root) => wirePortionIngredientsButtons(root, { onSaved: () => renderProcess(container) }),
  });
  if (!found) return back();
  restoreProcessScrollIfNeeded(container);
  return undefined;
}

function activeGroupIdFromFlow(flow) {
  return flow.groupId || flow.categoryGroupId || null;
}

async function openDuplicateFlowModal(container, ctx, sourceFlow, stepCount = 0) {
  const { layout, groups } = ctx;
  const defaultGroupId = activeGroupIdFromFlow(sourceFlow) || '';
  const groupCategories = defaultGroupId
    ? layout.allCategories.filter((c) => idsEqual(c.groupId, defaultGroupId))
    : layout.allCategories;
  const defaultTarget = sourceFlow.targetType === 'category' ? 'category' : 'group';

  openModal({
    title: `שכפול תזרים — ${sourceFlow.name}`,
    bodyHTML: `
      <p class="form-hint" style="margin-bottom:12px">יועתקו ${stepCount} שלבים (מנות משותפות לפי קטגוריה כללית)</p>
      <div class="form-group">
        <label for="dup-flow-name">שם התזרים החדש</label>
        <input type="text" id="dup-flow-name" value="${escapeHtml(sourceFlow.name)} (עותק)">
      </div>
      <div class="form-group">
        <label for="dup-target-group">קטגוריה כללית (יעד)</label>
        <select id="dup-target-group">
          <option value="">בחר קטגוריה כללית...</option>
          ${groups.map((g) => `<option value="${g.id}" ${String(g.id) === String(defaultGroupId) ? 'selected' : ''}>${escapeHtml(g.name)}</option>`).join('')}
        </select>
      </div>
      <div class="form-group">
        <label for="dup-target-type">יעד התזרים</label>
        <select id="dup-target-type">
          <option value="group" ${defaultTarget === 'group' ? 'selected' : ''}>כל הקבוצה</option>
          <option value="category" ${defaultTarget === 'category' ? 'selected' : ''}>קטגוריה בודדת</option>
        </select>
      </div>
      <div class="form-group${defaultTarget === 'category' ? '' : ' hidden'}" id="dup-category-wrap">
        <label for="dup-target-category">קטגוריה</label>
        <select id="dup-target-category">
          <option value="">בחר קטגוריה...</option>
          ${groupCategories.map((c) => `<option value="${c.id}" ${String(c.id) === String(sourceFlow.categoryId || '') ? 'selected' : ''}>${escapeHtml(c.name)}</option>`).join('')}
        </select>
      </div>`,
    footerHTML: `
      <button class="btn btn-secondary modal-cancel">ביטול</button>
      <button class="btn btn-primary" id="save-dup-flow">שכפל</button>`,
  });

  const syncDupCategory = () => {
    const type = document.getElementById('dup-target-type')?.value;
    document.getElementById('dup-category-wrap')?.classList.toggle('hidden', type !== 'category');
  };
  document.getElementById('dup-target-type')?.addEventListener('change', syncDupCategory);

  document.getElementById('dup-target-group')?.addEventListener('change', (e) => {
    const gid = e.target.value;
    const cats = gid
      ? layout.allCategories.filter((c) => idsEqual(c.groupId, gid))
      : [];
    const sel = document.getElementById('dup-target-category');
    if (sel) {
      sel.innerHTML = `<option value="">בחר קטגוריה...</option>${cats.map((c) => `<option value="${c.id}">${escapeHtml(c.name)}</option>`).join('')}`;
    }
  });

  document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);
  document.getElementById('save-dup-flow')?.addEventListener('click', async () => {
    const name = document.getElementById('dup-flow-name')?.value.trim();
    const gid = Number(document.getElementById('dup-target-group')?.value);
    const targetType = document.getElementById('dup-target-type')?.value;
    const cid = targetType === 'category' ? Number(document.getElementById('dup-target-category')?.value) : null;
    if (!name) return showToast('הזן שם תזרים');
    if (!gid) return showToast('בחר קטגוריה כללית');
    if (targetType === 'category' && !cid) return showToast('בחר קטגוריה');
    try {
      const newId = await duplicateFlow(sourceFlow.id, {
        name,
        categoryGroupId: targetType === 'group' ? gid : null,
        categoryId: targetType === 'category' ? cid : null,
      });
      closeModal();
      showToast('תזרים שוכפל ✓');
      openFlowInManageView(container, newId);
    } catch (err) {
      showToast(err.message || 'שגיאה');
    }
  });
}

/** משויכים לתזרים; אם אין — המוצרים של הקטגוריות שנבחרו */
async function startPlanProducts(flow, products, categoryIds, layout) {
  const linked = (await getLinkedProductsForFlow(flow.id)).map((row) => row.product).filter(Boolean);
  const list = linked.length ? linked : products.filter((p) => !categoryIds.length || categoryIds.some((id) => idsEqual(id, p.categoryId)));
  return list.filter((p) => p.active !== false && !isProductWasteCategory(layout.allCategories.find((c) => idsEqual(c.id, p.categoryId))));
}

async function renderStartView(container, ctx) {
  const { layout, groups, products, catMap } = ctx;
  const runSettings = await getRunSettings();
  const allFlowsOverview = await getAllFlowsOverview();
  const scopeType = container.dataset.scopeType || 'category';
  const productId = container.dataset.selectedProduct || '';
  // תאריך ברירת מחדל = היום — לא תאריך ישן שנשאר מסינון/היסטוריה
  const date = todayISO();
  container.dataset.selectedDate = date;

  let {
    groupId,
    selectedCategories,
    groupCategories,
    scopeMode,
  } = resolveStartGroupContext(container, ctx, {
    scopeType,
    productId,
    selectedFlowId: container.dataset.selectedFlowId || '',
    allFlowsOverview,
  });

  if (groupId && groupId !== container.dataset.selectedGroup) {
    container.dataset.selectedGroup = groupId;
  }

  if (scopeType === 'category' && groupId && !selectedCategories.length && groupCategories.length) {
    selectedCategories = groupCategories.map((c) => c.id);
    container.dataset.selectedCategories = JSON.stringify(selectedCategories);
    ({ scopeMode } = resolveStartGroupContext(container, ctx, {
      scopeType,
      selectedCategories,
      groupId,
      allFlowsOverview,
    }));
  }

  let filteredProducts = groupId
    ? products.filter((p) => groupCategories.some((c) => idsEqual(c.id, p.categoryId)))
    : products;

  let selectedFlowId = container.dataset.selectedFlowId || '';
  let stepCount = 0;
  let canStart = false;

  const selectedFlowOverview = selectedFlowId
    ? allFlowsOverview.find((f) => String(f.id) === String(selectedFlowId))
    : null;

  if (scopeType === 'product') {
    const prod = productId ? products.find((p) => idsEqual(p.id, productId)) : null;
    if (prod) {
      scopeMode = 'product';
    }
  }

  if (selectedFlowId) {
    const steps = await getFlowStepsForFlow(selectedFlowId);
    stepCount = steps.length;
    canStart = computeCanStartRun({
      scopeType,
      productId,
      selectedFlowId,
      stepCount,
      groupId,
      selectedCategories,
      selectedFlowOverview,
    });
  } else if (scopeType === 'product') {
    const prod = productId ? products.find((p) => idsEqual(p.id, productId)) : null;
    if (prod && groupId) {
      const resolved = await resolveFlows({
        categoryId: prod.categoryId,
        categoryGroupId: groupId,
        scopeMode: 'product',
      });
      if (resolved.length && !selectedFlowId) {
        selectedFlowId = String((resolved.find((f) => f.isDefault) || resolved[0]).id);
        container.dataset.selectedFlowId = selectedFlowId;
        stepCount = (await getFlowStepsForFlow(selectedFlowId)).length;
        canStart = !!productId && stepCount > 0;
      }
    }
  }

  const flowCategoryId = scopeType === 'product' && productId
    ? products.find((p) => idsEqual(p.id, productId))?.categoryId
    : (scopeMode === 'category' && selectedCategories.length === 1 ? selectedCategories[0] : null);

  const selectedFlow = selectedFlowOverview
    || (selectedFlowId ? allFlowsOverview.find((f) => String(f.id) === String(selectedFlowId)) : null);

  const autoBatch = runSettings.autoBatchEnabled !== false;
  const nextBatch = await resolveNextJulianBatchNumber();
  const staleDays = await getStaleAlertDays();

  if (selectedFlowId) {
    const linked = await getLinkedProductsForFlow(selectedFlowId);
    if (linked.length) {
      const byId = new Map(filteredProducts.map((p) => [String(p.id), p]));
      for (const row of linked) {
        const product = row.product;
        if (!product) continue;
        if (![...byId.keys()].some((id) => idsEqual(id, product.id))) {
          filteredProducts = [...filteredProducts, product];
          byId.set(String(product.id), product);
        }
      }
    }
    if (selectedFlowOverview) {
      const extraCats = categoriesForFlowLayout(selectedFlowOverview, layout);
      const extraProducts = products.filter((p) => extraCats.some((cat) => idsEqual(cat.id, p.categoryId)));
      const seen = new Set(filteredProducts.map((p) => String(p.id)));
      for (const product of extraProducts) {
        if (product.active === false) continue;
        if (seen.has(String(product.id))) continue;
        seen.add(String(product.id));
        filteredProducts = [...filteredProducts, product];
      }
    }
  }

  // «מה מייצרים?» — המוצרים של התזרים; הסימון נשמר עד ההתחלה ומתאפס כשמחליפים תזרים
  const planProducts = selectedFlow && scopeType !== 'product' ? await startPlanProducts(selectedFlow, filteredProducts, selectedCategories, layout) : [];
  if (container.dataset.startPlanFlow !== String(selectedFlowId)) {
    container.dataset.startPlanFlow = String(selectedFlowId);
    container.dataset.startPlan = '[]';
  }
  const planned = new Set(JSON.parse(container.dataset.startPlan || '[]'));
  const planHTML = planProducts.length ? `
      <div class="run-secs rp-start"><details class="run-sec"${planProducts.length <= 12 || planned.size ? ' open' : ''}>
        <summary><span class="run-sec-title">מה מייצרים?</span><span class="run-sec-value" id="start-plan-count">${planned.size || 'רשות'}</span><span class="flow-run-collapse-chevron" aria-hidden="true"></span></summary>
        <div class="run-sec-body" id="start-plan">${planChecksHTML(planProducts, planned)}</div>
      </details></div>` : '';

  const quickPicked = container.dataset.quickStart === '1' && !!selectedFlow && canStart;
  const startScopeSummary = scopeType === 'product'
    ? (products.find((p) => idsEqual(p.id, productId))?.name || '')
    : (selectedCategories.length && groupCategories.length && selectedCategories.length === groupCategories.length
      ? `כל ${groups.find((g) => String(g.id) === String(groupId))?.name || 'הקבוצה'}`
      : groupCategories.filter((c) => selectedCategories.some((id) => idsEqual(id, c.id))).map((c) => c.name).join(', '));

  container.innerHTML = `
    <div class="card">
      <button type="button" class="btn btn-secondary btn-sm" id="back-from-start">← חזרה</button>
      ${quickPicked ? '' : `<h2 style="font-size:1rem;margin:12px 0">תהליך יצור חדש</h2>

      <div class="form-group">
        <label for="start-date">תאריך</label>
        <input type="date" id="start-date" value="${date}">
        <p class="form-hint">שעת התחלה = הרגע שלוחצים «התחל» (תאריך ושעה נוכחיים)</p>
      </div>`}

      ${quickPicked ? `
      <div class="pf-quick-summary">
        <div class="pf-quick-summary-name">${escapeHtml(selectedFlow.name)}</div>
        <div class="pf-quick-summary-meta">היום ${Number(date.slice(8))}.${Number(date.slice(5, 7))} · ${stepCount === 1 ? 'שלב אחד' : `${stepCount} שלבים`}${startScopeSummary ? ` · ${escapeHtml(startScopeSummary)}` : ''}${autoBatch ? ` · אצווה <strong>${nextBatch}</strong>` : ''}</div>
        ${planHTML}
        <button type="button" class="btn btn-primary" id="quick-start-run-btn" style="width:100%;margin-top:10px">▶ התחל עכשיו</button>
      </div>
      <details class="pf-start-more" id="start-more"${container.dataset.startMore === '1' || !autoBatch ? ' open' : ''}>
        <summary class="pf-flow-picker-summary">שינוי תזרים, קטגוריה או מספר אצווה</summary>
        <p class="form-hint" style="margin:0 0 10px">האצווה נפתחת בתאריך ובשעה של עכשיו. התחילה קודם? מתקנים אחרי ההתחלה, ב«זמנים» באצווה.</p>` : ''}

      <${quickPicked ? 'details' : 'div'} class="form-group pf-flow-picker">
        ${quickPicked ? '<summary class="pf-flow-picker-summary">החלף תזרים</summary>' : '<label>בחר תזרים</label>'}
        <p class="form-hint" style="margin-bottom:8px">לחץ על תזרים מהרשימה — הקטגוריות ימולאו אוטומטית</p>
        ${renderFlowPickListHTML(allFlowsOverview, selectedFlowId, layout, { requireSteps: true })}
      </${quickPicked ? 'details' : 'div'}>

      <div class="form-group">
        <label>תיעוד לפי</label>
        <div class="flow-scope-tabs">
          <button type="button" class="flow-scope-tab${scopeType === 'category' ? ' active' : ''}" data-scope="category">קטגוריות</button>
          <button type="button" class="flow-scope-tab${scopeType === 'product' ? ' active' : ''}" data-scope="product">מוצר</button>
        </div>
      </div>

      <div class="form-group">
        <label for="start-group">קטגוריה כללית${scopeType === 'product' ? '' : ' *'}</label>
        <select id="start-group">
          <option value="">${scopeType === 'category' && selectedCategories.length && !groupId ? 'לא נדרש — נבחר מתזרים' : 'בחר קטגוריה כללית...'}</option>
          ${groups.map((g) => `<option value="${g.id}" ${String(g.id) === groupId ? 'selected' : ''}>${escapeHtml(g.name)}</option>`).join('')}
        </select>
      </div>

      ${scopeType === 'category' && groupId ? `
        <div class="form-group">
          <div class="filter-row" style="margin-bottom:8px;align-items:center">
            <label style="margin:0">קטגוריות בפס יצור</label>
            <div style="display:flex;gap:6px;margin-right:auto">
              <button type="button" class="btn btn-secondary btn-sm" id="start-cats-all">סמן הכל</button>
              <button type="button" class="btn btn-secondary btn-sm" id="start-cats-none">נקה</button>
            </div>
          </div>
          <p class="form-hint" style="margin-bottom:8px">סמן כמה קטגוריות — מגוון מוצרים על אותו תזרים יצור</p>
          <div class="group-category-checklist">
            ${groupCategories.map((c) => {
              const isSelected = selectedCategories.includes(c.id);
              return `
              <label class="group-category-option${isSelected ? ' is-selected' : ''}">
                <input type="checkbox" class="start-cat-check" value="${c.id}" ${isSelected ? 'checked' : ''}>
                <span class="group-category-option-label">${escapeHtml(c.name)}</span>
                ${isSelected ? '<span class="group-category-option-check" aria-hidden="true">✓</span>' : ''}
              </label>`;
            }).join('')}
          </div>
          ${selectedCategories.length ? `
          <div class="start-selected-cats-summary">
            <span class="start-selected-cats-title">נבחרו:</span>
            ${groupCategories
              .filter((c) => selectedCategories.includes(c.id))
              .map((c) => `<span class="start-selected-cat-chip">${escapeHtml(c.name)}</span>`)
              .join('')}
          </div>` : ''}
          <p class="form-hint" style="margin-top:8px">${selectedCategories.length} מתוך ${groupCategories.length} קטגוריות נבחרו</p>
        </div>
      ` : scopeType === 'category' ? `
        <p class="form-hint">בחר קטגוריה כללית כדי להתחיל</p>
      ` : `
        <div class="form-group">
          <label for="start-product">מוצר</label>
          <select id="start-product" ${!groupId ? 'disabled' : ''}>
            <option value="">${groupId ? 'בחר מוצר...' : 'קודם בחר קטגוריה כללית'}</option>
            ${filteredProducts.filter((p) => p.active).map((p) =>
              `<option value="${p.id}" ${String(p.id) === productId ? 'selected' : ''}>${escapeHtml(p.name)} (${escapeHtml(catMap.get(p.categoryId) || '')})</option>`
            ).join('')}
          </select>
        </div>`}

      <div class="form-group flow-batch-settings">
        <label class="group-category-option" style="margin-bottom:8px">
          <input type="checkbox" id="auto-batch-enabled" ${autoBatch ? 'checked' : ''}>
          <span>מספר אצווה אוטומטי</span>
        </label>
        <div id="auto-batch-fields" class="${autoBatch ? '' : 'hidden'}">
          <p class="form-hint" style="margin-bottom:4px">האצווה הבאה: <strong id="next-batch-label" dir="ltr">${nextBatch}</strong></p>
          <p class="form-hint">שנה (${nextBatch.slice(0, 2)}) · יום בשנה (${nextBatch.slice(2, 5)}) · אצווה ${Number(nextBatch.slice(5)) || 1} של היום. נקבע ברגע ההתחלה.</p>
        </div>
        <p class="form-hint" style="margin:4px 0">התראה על אצווה פתוחה: מוצר אחרי ${staleDays.productDays} ימים · חומר בתהליך אחרי ${staleDays.processDays}
          <button type="button" class="btn btn-secondary btn-sm" id="stale-days-edit" style="margin-inline-start:6px">⚙️ שנה</button></p>
        <div id="manual-batch-fields" class="${autoBatch ? 'hidden' : ''}">
          <label for="batch-number">מספר אצווה (רשות)</label>
          <input type="text" id="batch-number" placeholder="לדוגמה: A-2026-042" maxlength="40">
        </div>
      </div>

      ${quickPicked ? '' : planHTML}

      ${quickPicked ? '' : canStart
        ? `<p class="form-hint" style="margin-bottom:12px">${stepCount} שלבים${selectedFlow ? ` · ${escapeHtml(selectedFlow.name)}` : ''}</p>`
        : !selectedFlowId
          ? `<p class="form-hint" style="color:var(--warning);margin-bottom:12px">⚠️ בחר תזרים מהרשימה למעלה</p>`
          : stepCount <= 0
            ? `<p class="form-hint" style="color:var(--warning);margin-bottom:12px">⚠️ לתזרים אין שלבים — הוסף ב«הגדרת תזרימים»</p>`
            : scopeType === 'product'
              ? `<p class="form-hint" style="color:var(--warning);margin-bottom:12px">⚠️ בחר מוצר</p>`
              : !groupId && !selectedCategories.length
                ? `<p class="form-hint" style="color:var(--warning);margin-bottom:12px">⚠️ בחר קטגוריה כללית או תזרים מהרשימה</p>`
                : `<p class="form-hint" style="color:var(--warning);margin-bottom:12px">⚠️ השלם בחירת קטגוריות</p>`}

      ${quickPicked ? '</details>' : ''}
      <button type="button" class="btn btn-primary" id="start-run-btn" style="width:100%" ${canStart ? '' : 'disabled'}${quickPicked ? ' hidden' : ''}>
        התחל תזרים יצור
      </button>
    </div>`;

  document.getElementById('start-plan')?.addEventListener('change', (event) => {
    const ids = readPlanChecks(event.currentTarget);
    container.dataset.startPlan = JSON.stringify(ids);
    document.getElementById('start-plan-count').textContent = ids.length || 'רשות';
  });

  // בחירה בפנים מציירת את המסך מחדש: החלק הפתוח נשאר פתוח
  document.getElementById('start-more')?.addEventListener('toggle', (event) => {
    if (event.target === event.currentTarget) container.dataset.startMore = event.currentTarget.open ? '1' : '';
  });

  document.getElementById('quick-start-run-btn')?.addEventListener('click', (event) => {
    event.currentTarget.disabled = true;
    document.getElementById('start-run-btn')?.click();
  });

  document.getElementById('back-from-start')?.addEventListener('click', () => {
    container.dataset.quickStart = '';
    delete container.dataset.preferMaterial;
    container.dataset.view = 'list';
    renderProcess(container);
  });

  document.getElementById('start-date')?.addEventListener('change', (e) => {
    container.dataset.selectedDate = e.target.value;
  });

  document.getElementById('start-group')?.addEventListener('change', (e) => {
    const newGroupId = e.target.value;
    container.dataset.selectedGroup = newGroupId;
    container.dataset.selectedCategories = '[]';
    container.dataset.selectedProduct = '';
    const currentFlowId = container.dataset.selectedFlowId;
    if (currentFlowId) {
      const flow = allFlowsOverview.find((f) => String(f.id) === String(currentFlowId));
      if (flowStillValidForGroup(flow, newGroupId)) {
        applyFlowSelectionToStart(container, flow, layout);
      } else {
        container.dataset.selectedFlowId = '';
      }
    }
    renderProcess(container);
  });

  container.querySelectorAll('.start-flow-pick').forEach((btn) => {
    btn.addEventListener('click', () => {
      const flow = allFlowsOverview.find((f) => String(f.id) === String(btn.dataset.flowId));
      if (!flow) return;
      applyFlowSelectionToStart(container, flow, layout);
      renderProcess(container);
    });
  });

  document.getElementById('start-cats-all')?.addEventListener('click', () => {
    const ids = groupCategories.map((c) => c.id);
    container.dataset.selectedCategories = JSON.stringify(ids);
    renderProcess(container);
  });

  document.getElementById('start-cats-none')?.addEventListener('click', () => {
    container.dataset.selectedCategories = '[]';
    renderProcess(container);
  });

  container.querySelectorAll('.flow-scope-tab[data-scope]').forEach((btn) => {
    btn.addEventListener('click', () => {
      container.dataset.scopeType = btn.dataset.scope;
      container.dataset.selectedProduct = '';
      if (btn.dataset.scope === 'product') {
        container.dataset.selectedCategories = '[]';
      }
      renderProcess(container);
    });
  });

  container.querySelectorAll('.start-cat-check').forEach((cb) => {
    cb.addEventListener('change', () => {
      const ids = [...container.querySelectorAll('.start-cat-check:checked')].map((el) => Number(el.value));
      container.dataset.selectedCategories = JSON.stringify(ids);
      renderProcess(container);
    });
  });

  document.getElementById('start-product')?.addEventListener('change', (e) => {
    container.dataset.selectedProduct = e.target.value;
    renderProcess(container);
  });

  document.getElementById('stale-days-edit')?.addEventListener('click', async () => {
    (await import('./stale-days-ui.js?v=822')).openStaleDaysEditor({ onSaved: () => renderProcess(container) });
  });
  document.getElementById('auto-batch-enabled')?.addEventListener('change', async (e) => {
    await setRunSettings({ autoBatchEnabled: e.target.checked });
    renderProcess(container);
  });


  const doStartRun = async () => {
    try {
      const restoreWarning = formatRestoreModeWarning(await getSetting('restoreLock'));
      if (restoreWarning) {
        showToast(restoreWarning);
        return;
      }
      const health = await inspectLocalCatalogHealth();
      if (isCatalogUnsafe(health)) {
        showToast(formatCatalogDuplicateWarning(health) || 'תקלה בנתונים. לא מתחילים תהליך.');
        return;
      }
    } catch (err) {
      console.warn('catalog duplicate health', err);
    }
    syncStartStateFromDOM(container);
    const state = readStartViewState(container, ctx, allFlowsOverview);
    let {
      groupId: startGroupId,
      scopeType: startScopeType,
      selectedCategories: startCategories,
      productId: startProductId,
      selectedFlowId: startFlowId,
      date: startDate,
      scopeMode: startScopeMode,
    } = state;

    const autoEnabled = document.getElementById('auto-batch-enabled')?.checked !== false;
    let batchNumber = '';
    if (autoEnabled) {
      // המספר נקבע במסד בתוך הטרנזקציה (פורמט יום-בשנה)
      if (!(await getRunSettings()).autoBatchEnabled) await setRunSettings({ autoBatchEnabled: true });
    } else {
      batchNumber = document.getElementById('batch-number')?.value.trim() || '';
    }
    const flowId = startFlowId || null;
    if (!flowId) return showToast('בחר תזרים מהרשימה');

    const flowMeta = allFlowsOverview.find((f) => idsEqual(f.id, flowId));
    if (!startGroupId && flowMeta) {
      startGroupId = String(flowMeta.groupId || flowMeta.categoryGroupId || '');
      if (!startCategories.length && flowMeta.categoryId) {
        startCategories = [flowMeta.categoryId];
      }
    }
    if (startScopeType !== 'product') {
      const groupCategoriesForStart = startGroupId
        ? layout.allCategories.filter((c) => idsEqual(c.groupId, startGroupId))
        : [];
      if (startCategories.length) {
        const allSelected = groupCategoriesForStart.length > 0
          && groupCategoriesForStart.every((c) => startCategories.some((id) => idsEqual(id, c.id)));
        if (allSelected) startScopeMode = 'group';
        else if (startCategories.length === 1) startScopeMode = 'category';
        else startScopeMode = 'categories';
      } else if (startGroupId) {
        startScopeMode = 'group';
      }
    }

    const payload = {
      date: startDate,
      batchNumber,
      categoryGroupId: startGroupId || null,
      flowId,
      scopeMode: startScopeMode,
    };

    if (startScopeType === 'product') {
      const prod = products.find((p) => idsEqual(p.id, startProductId));
      if (!prod) return showToast('בחר מוצר');
      payload.productId = prod.id;
      payload.scopeMode = 'product';
      if (!startGroupId && prod.categoryId) {
        const cat = layout.allCategories.find((c) => idsEqual(c.id, prod.categoryId));
        if (cat?.groupId) payload.categoryGroupId = cat.groupId;
      }
    } else if (startScopeMode === 'group') {
      if (!startGroupId) return showToast('בחר קטגוריה כללית');
      payload.scopeMode = 'group';
      payload.categoryGroupId = startGroupId;
    } else if (startScopeMode === 'category') {
      if (startCategories.length !== 1) return showToast('בחר קטגוריה אחת');
      payload.categoryId = startCategories[0];
      payload.scopeMode = 'category';
      if (startGroupId) payload.categoryGroupId = startGroupId;
    } else if (startScopeMode === 'categories') {
      if (startCategories.length < 2) return showToast('בחר לפחות שתי קטגוריות, או סמן הכל');
      if (!startGroupId) return showToast('בחר קטגוריה כללית');
      payload.categoryIds = startCategories;
      payload.scopeMode = 'categories';
      payload.categoryGroupId = startGroupId;
    } else if (!startCategories.length) {
      return showToast('בחר לפחות קטגוריה אחת');
    } else {
      return showToast('בחר קטגוריה');
    }

    try {
      // תאריך+שעה נלקחים מרגע הלחיצה ב־startProductionRun
      const planIds = payload.productId ? [payload.productId] : planProducts.map((p) => Number(p.id)).filter((id) => JSON.parse(container.dataset.startPlan || '[]').includes(id));
      const runId = await startProductionRun(payload);
      if (planIds.length) {
        // האצווה כבר נפתחה: כישלון בסימון לא מבטל אותה, אפשר לסמן מתוכה
        try { await changeRunPlan(runId, { add: planIds }); } catch (err) { console.warn('סימון מוצרים באצווה נכשל', err); }
      }
      container.dataset.startPlan = '[]';
      const run = await getProductionRun(runId);
      requestAutoBackupNow().catch(() => {});
      showToast(run?.batchNumber ? `תזרים התחיל · אצווה ${run.batchNumber} ✓` : 'תזרים התחיל ✓');
      container.dataset.quickStart = '';
      container.dataset.view = 'run';
      container.dataset.runId = String(runId);
      container.dataset.selectedDate = run?.date || todayISO();
      await renderProcess(container);
      // האצווה כבר פתוחה: כישלון בהצעת החומרים לא מבטל אותה
      const preferCode = container.dataset.preferMaterial || '';
      delete container.dataset.preferMaterial;
      await openPlannedMaterials(run, { preferCode, onDone: () => renderProcess(container) }).catch((err) => console.warn('הצעת חומרים נכשלה', err));
    } catch (err) {
      const raw = err?.message || '';
      const staleDb = err?.name === 'NotFoundError' || /object store was not found/i.test(raw);
      showToast(staleDb
        ? 'מסד נתונים לא מעודכן — לחץ על מספר הגרסה למעלה, או פתח עם ?force-update=1'
        : (raw || 'שגיאה'));
    }
  };

  const startRunBtn = document.getElementById('start-run-btn');
  startRunBtn?.addEventListener('click', async () => {
    // לחיצה כפולה לא פותחת שני תזרימים
    if (startRunBtn.dataset.busy === '1') return;
    startRunBtn.dataset.busy = '1';
    try {
      await doStartRun();
    } finally {
      delete startRunBtn.dataset.busy;
      const quick = document.getElementById('quick-start-run-btn');
      if (quick && quick.isConnected) quick.disabled = false;
    }
  });
}

/** מחומר שהסתיים לתזרים המוצר שלו: טופס ההתחלה מוכן, והחומר יסומן בחלון החומרים. */
async function continueToProduct(container, materialFlowId, code, layout) {
  const linked = new Set(((await db.flows.get(materialFlowId))?.linkedProductFlowIds || []).map(Number));
  const flows = (await getAllFlowsOverview()).filter((f) => linked.has(Number(f.id)) && !isProcessFlow(f) && f.stepCount > 0);
  if (!flows.length) return showToast('לחומר הזה אין תזרים מוצר עם שלבים');
  const go = async (flow) => {
    container.dataset.selectedDate = todayISO();
    applyFlowSelectionToStart(container, flow, layout);
    container.dataset.startMore = '';
    container.dataset.quickStart = '1';
    container.dataset.view = 'start';
    container.dataset.preferMaterial = code;
    delete container.dataset.runId;
    const { navigate } = await import('../app.js?v=822');
    await navigate('process');
  };
  if (flows.length === 1) return go(flows[0]);
  return openActionsMenu('איזה תזרים מוצר?', flows.map((f) => [String(f.id), escapeHtml(f.name)]), (id) => go(flows.find((f) => String(f.id) === id)));
}

/** כל רענון מקבל מספר. רענון ישן שמסיים אחרי חדש לא דורס אותו. */
const renderTurns = new WeakMap();

export async function renderProcess(container) {
  await finishDeleteIfLeft();
  const turn = (renderTurns.get(container) || 0) + 1;
  renderTurns.set(container, turn);
  const isStale = () => renderTurns.get(container) !== turn;
  const view = container.dataset.view || 'list';

  await ensureProductWasteCategory();
  const [layout, groups, products] = await Promise.all([
    getProductsCatalogLayout(),
    getCategoryGroups(),
    getProducts(true),
  ]);

  const catMap = new Map(layout.allCategories.map((c) => [c.id, c.name]));
  const productMap = new Map(products.map((p) => [p.id, p]));
  const groupMap = new Map(groups.map((g) => [g.id, g.name]));
  const ctx = { layout, groups, products, catMap, productMap, groupMap, isStale };
  if (isStale()) return undefined;

  if (view === 'run' && container.dataset.runId) {
    return renderRunView(container, container.dataset.runId, ctx);
  }
  if (view === 'manage') {
    return renderManageView(container, ctx);
  }
  if (view === 'start') {
    return renderStartView(container, ctx);
  }
  if (view === 'flow-history') {
    return renderFlowHistoryView(container, ctx);
  }
  const listMode = getProcessListMode();
  const isBuildMode = listMode === 'build';
  const materialMode = getMaterialMode() === 'materials';

  if (materialMode) {
    const html = await renderMaterialsWorkspaceHTML(container);
    if (isStale()) return undefined;
    container.innerHTML = html;
    bindMaterialsWorkspace(container, () => renderProcess(container), {
      onFinish: (run) => openFinishBatchForRun(run.id, () => renderProcess(container)),
      onDelete: (run) => confirmDeleteRun(container, run),
      onProduct: (flowId, code) => continueToProduct(container, flowId, code, layout),
    });
    return;
  }

  if (listMode === 'history') return renderRunsHistoryView(container, ctx);

  const [activeRuns, flowsOverview, sheetsHTML] = await Promise.all([
    getActiveProductionRuns(),
    getAllFlowsOverview(),
    isBuildMode ? renderSheetsStatusHTML() : Promise.resolve(''),
  ]);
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
  syncAllActiveProductionRuns().catch(() => {});
  const productActiveRuns = activeRuns.filter((run) => !isProcessRun(run));
  const productFlows = flowsOverview.filter((flow) => !isProcessFlow(flow));

  const missingPreps = canManageFlows(getCurrentUserRole()) ? await flowsMissingPreps(productFlows) : [];
  const listModeTabs = productFlowTabsHTML(listMode);
  const warningsHTML = `
    ${missingPrepsHTML(missingPreps)}
    ${restoreModeWarning ? `<div class="card" style="border-color:var(--danger)"><p class="form-hint" style="color:var(--danger);margin:0;line-height:1.5"><strong>מצב שחזור.</strong> ${escapeHtml(restoreModeWarning)}</p></div>` : ''}
    ${duplicateWarning ? `<div class="card" style="border-color:var(--danger)"><p class="form-hint" style="color:var(--danger);margin:0;line-height:1.5"><strong>התראת תקלה.</strong> ${escapeHtml(duplicateWarning)}</p></div>` : ''}`;
  const activeEntries = new Map();
  if (!isBuildMode) {
    for (const run of productActiveRuns) activeEntries.set(run.id, await getRunProductionEntries(run.id));
  }
  const activeModeHTML = `
    ${listModeTabs}
    ${warningsHTML}
    ${dayMaterialsButtonHTML()}
    <div class="pf-head"><h3>פתוחות עכשיו · ${productActiveRuns.length}</h3></div>
    ${productActiveRuns.length
    ? runsTableHTML(productActiveRuns.map((r) => runRowHTML(r, activeEntries.get(r.id), productMap, catMap)).join(''))
    : '<p class="form-hint" style="margin:0 0 6px">אין אצווה פתוחה.</p>'}
    <div class="pf-head"><h3>התחלת אצווה</h3><button type="button" class="btn btn-secondary btn-sm" id="new-run">טופס מלא</button></div>
    ${renderProductFlowQuickListHTML(productFlows, layout)}`;

  const setupGroups = [];
  if (isBuildMode) {
    const counts = await productFlowCounts(productFlows);
    for (const { flow, key, label } of flowsWithGroup(productFlows, layout)) {
      if (setupGroups.at(-1)?.key !== key) setupGroups.push({ key, label, rows: [] });
      setupGroups.at(-1).rows.push(productFlowRow(flow, counts));
    }
  }
  const buildModeHTML = `
    ${listModeTabs}
    ${warningsHTML}

    ${setupListHTML(setupGroups)}
    <div class="run-secs fs-import">
      ${setupPartHTML('setup-import', 'ייבוא וייצוא', 'Google Sheets · Excel', `
        <div id="sheets-status">${sheetsHTML}</div>
        <p class="import-hint">ייבוא מ-Excel או CSV (סוג, תאריך, כמות). מוצרים וקטגוריות חדשים נוצרים לבד.</p>
        <input type="file" id="process-import-file" accept=".csv,.xlsx,.xls,.txt,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv" hidden>
        <div class="fs-import-btns">
          <button type="button" class="btn btn-secondary btn-sm" id="process-import-btn">📥 בחירת קובץ</button>
          <button type="button" class="btn btn-secondary btn-sm" id="process-template-btn">קובץ לדוגמה</button>
        </div>`)}
    </div>`;

  if (isStale()) return undefined;
  container.innerHTML = isBuildMode ? buildModeHTML : activeModeHTML;

  bindMaterialModeTabs(container, () => renderProcess(container));

  bindProductFlowTabs(container, listMode);
  bindDayMaterialsButton(container);
  bindMissingPreps(container, missingPreps, () => renderProcess(container));

  container.querySelectorAll('.pf-quick-start').forEach((btn) => {
    btn.addEventListener('click', () => {
      const flow = productFlows.find((f) => String(f.id) === String(btn.dataset.flowId));
      if (!flow) return;
      delete container.dataset.preferMaterial;
      container.dataset.selectedDate = todayISO();
      applyFlowSelectionToStart(container, flow, layout);
      container.dataset.startMore = '';
      container.dataset.quickStart = '1';
      container.dataset.view = 'start';
      renderProcess(container);
    });
  });

  const pfSearch = container.querySelector('#pf-quick-search');
  let pfGroup = '';
  const filterFlows = () => {
    const q = (pfSearch?.value || '').trim().toLowerCase();
    let shown = 0;
    container.querySelectorAll('.pf-quick-row').forEach((row) => {
      // החיפוש עובר על כל הקטגוריות
      const hit = q ? String(row.dataset.search || '').includes(q) : (!pfGroup || row.dataset.group === pfGroup);
      row.classList.toggle('hidden', !hit);
      if (hit) shown += 1;
    });
    container.querySelector('#pf-no-results')?.classList.toggle('hidden', shown > 0);
  };
  pfSearch?.addEventListener('input', filterFlows);
  container.querySelectorAll('[data-pf-group]').forEach((chip) => {
    chip.addEventListener('click', () => {
      pfGroup = chip.dataset.pfGroup;
      if (pfSearch) pfSearch.value = '';
      container.querySelectorAll('[data-pf-group]').forEach((el) => el.classList.toggle('active', el === chip));
      filterFlows();
    });
  });
  pfSearch?.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    const visible = [...container.querySelectorAll('.pf-quick-row:not(.hidden) .pf-quick-start:not([disabled])')];
    if (visible.length === 1) visible[0].click();
  });

  document.getElementById('new-run')?.addEventListener('click', () => {
    container.dataset.quickStart = '';
    container.dataset.selectedDate = todayISO();
    container.dataset.view = 'start';
    renderProcess(container);
  });

  bindRunRows(container, productActiveRuns);

  if (isBuildMode) {
    bindSetupParts(container);
    bindSetupList(container, {
      onOpen: (id) => openFlowInManageView(container, id),
      onMenu: (id) => openProductFlowMenu(productFlows.find((f) => String(f.id) === id), productFlowDeps(container, ctx)),
      onNew: () => openNewProductFlow({
        groups: layout.groups, categories: layout.allCategories, onCreated: (id) => openFlowInManageView(container, id),
      }),
    });
    bindSheetsStatusEvents(container, {
      onRefresh: () => renderProcess(container),
      onImportComplete: () => renderProcess(container),
    });

    document.getElementById('process-import-btn')?.addEventListener('click', () => {
      document.getElementById('process-import-file').click();
    });

    document.getElementById('process-template-btn')?.addEventListener('click', async () => {
      const { CSV_TEMPLATE_BLOCKS } = await import('../import.js?v=822');
      const blob = new Blob(['\ufeff' + CSV_TEMPLATE_BLOCKS], { type: 'text/csv;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'dugma-yitzur.csv';
      a.click();
      URL.revokeObjectURL(a.href);
    });

    document.getElementById('process-import-file')?.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      e.target.value = '';
      const { handleProductionImportFile } = await import('../import-flow.js?v=822');
      await handleProductionImportFile(file, { onComplete: () => renderProcess(container) });
    });
  }

  restoreProcessScrollIfNeeded(container);
}

export function processMeta() {
  return { title: 'תזרימי מוצר', subtitle: 'ייצור מוצרים מוגמרים · רישום ייצור' };
}

export function materialsMeta() {
  return { title: 'חומרים בתהליך', subtitle: 'בישולים, בצקים ומילויים · אצווה משלהם' };
}

/** עמדת תזרימי מוצר (כפתור «תזרים מוצר»). */
export function renderProductFlowsScreen(container) {
  setMaterialMode('products');
  return renderProcess(container);
}

/** עמדת חומרים בתהליך (כפתור «חומרים»). */
export function renderMaterialFlowsScreen(container) {
  setMaterialMode('materials');
  return renderProcess(container);
}
