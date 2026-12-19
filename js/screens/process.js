import { runChecklistHTML, bindRunChecklists } from './flow-checklists.js?v=707';
import { compareProductsByCatalog, compareCategoriesByCatalog, compareFlowsByCatalog } from '../catalog-order.js?v=707';
import {
  getProductsCatalogLayout, getCategoryGroups, getProducts, getCategories, getAllFlowsOverview,
  getFlowsForCategory, getFlowsForGroup, getFlowStepsForFlow, resolveFlows, resolveFlowSteps,
  resolveFlowsForCategorySelection,
  createFlow, updateFlow, moveFlowOrder, deleteFlow, duplicateFlow,
  addFlowStepToFlow, updateFlowStep, deleteFlowStep,
  setFlowStepOrderForFlow, copyDefaultFlowStepsToFlow, ensureFlowProductionStep,
  getFlowPortionPresets, getGroupPortionPresets, addGroupPortionPreset, updateGroupPortionPreset, deleteGroupPortionPreset,
  getFlowPreparations, addFlowPreparation, deleteFlowPreparation, setFlowPreparationOrder, importFlowPreparationsFromActivityPresets,
  getAvailableChecklistTasksForFlow, linkChecklistTaskToFlow, repairLocalChecklistDuplicates,
  getFlowCleaningTasks, addFlowCleaningTask, deleteFlowCleaningTask, setFlowCleaningTaskOrder,
  startProductionRun, getProductionRun, getProductionRunsForDate, getActiveProductionRuns,
  getAllProductionRuns,
  getProductionRunsForFlow, getFlowProductsHistory, getFlow,
  completeRunStep, updateRunStepFields, deleteProductionRun, updateProductionRunDetails, reopenRunStep,
  activateRunStep, setStepTimerAction, setRunStepTimersEnabled, completeAllRunSteps,
  syncProductionRunWithFlow, syncAllActiveProductionRuns,
  addRunStepPortionBatch, updateRunStepPortionBatch, deleteRunStepPortionBatch,
  getStepPortionBatches, getStepPortionTotal, portionBatchLineWeightKg,
  getRunPortionLogs, getRunMaterialProcessingLogs,
  addRunPortionLog, updateRunPortionLog, deleteRunPortionLog,
  setRunStepPortionBatchInventoryIssue, setRunPortionLogInventoryIssue,
  addRunMaterialProcessingLog, deleteRunMaterialProcessingLog,
  computeRunMetrics, aggregateRunsMetrics,
  getRunSettings, setRunSettings, resolveNextJulianBatchNumber, getStaleAlertDays,
  getRunProductionEntries, addRunStepProductionEntry, updateProductionEntry, removeRunStepProductionEntry,
  resolveProductionStepIndex,
  ensureRunPreparationChecks, setRunPreparationChecked, addRunPreparationFromFlow,
  ensureRunCleaningChecks, setRunCleaningChecked, addRunCleaningTaskFromFlow,
  getLinkedProductsForFlow, getCandidateProductsForFlow, setFlowProductLinks,
  productsForFlowRun, categoryIdsForFlowRun, categoriesForFlowLayout, relatedSizeCategories,
  productsMatchingFlowName,
  ensureProductWasteCategory, isProductWasteCategory, isWasteProductionEntry,
  getFlowAliasLookup, canonicalFlowIdForRun, flowIdsForCanonical, uniqueHistoryFlowOptions,
  uniqueFlowsByName,
  idsEqual, mapGetById, findLayoutCategory, findLayoutGroup,
  getSetting,
  db,
} from '../db.js?v=707';

function wirePortionIngredientsButtons(root, { onSaved } = {}) {
  import('../portion-ingredients.js?v=707').then(({ bindPortionIngredientsButtons }) => {
    bindPortionIngredientsButtons(root, { onSaved });
  }).catch((err) => {
    console.warn('portion-ingredients load failed', err);
  });
}

function portionCanIssueInventory(entry) {
  return !!(entry?.sourceRecipeId || entry?.sourceRawMaterialId || entry?.presetId);
}

function batchLabelForRun(run) {
  return run?.batchNumber || run?.id || '';
}

function lotMetaFromPortion(run, entry) {
  const batches = (entry?.ingredientBatches || [])
    .filter((b) => String(b.packagingBatchNumber || '').trim())
    .map((b) => ({
      packagingBatchNumber: String(b.packagingBatchNumber || '').trim(),
      name: String(b.name || '').trim(),
      rawMaterialId: b.rawMaterialId ? Number(b.rawMaterialId) : null,
      supplierName: String(b.supplierName || '').trim(),
    }));
  return {
    packagingBatchNumber: batches[0]?.packagingBatchNumber || '',
    productionRunId: run?.id || null,
    runBatchNumber: String(run?.batchNumber || '').trim(),
    ingredientBatches: batches,
  };
}

async function offerInventoryIssueForPortion(run, entry, {
  stepIndex = null,
  batchIndex = null,
  logId = null,
} = {}) {
  if (!portionCanIssueInventory(entry) || entry?.inventoryIssued) return;
  try {
    const {
      previewProductionStockIssue,
      issueStockFromProduction,
      formatProductionIssueConfirm,
    } = await import('../inventory-db.js?v=707');
    const { resolvePortionEntry } = await import('../kitchen-db.js?v=707');
    const refs = await resolvePortionEntry(entry);
    // למתכון יש תזרים חומר — החומרים יורדים שם, בסוף התהליך. כאן לא מורידים שוב
    if (await (await import('../process-stock.js?v=707')).recipeIssuedInFlow(refs.recipeId)) return;
    const preview = await previewProductionStockIssue({
      portionPresetId: refs.presetId || null,
      recipeId: refs.recipeId || null,
      rawMaterialId: refs.rawMaterialId || null,
      portionWeightKg: refs.weightKg ?? entry.weight ?? null,
      portionCount: entry.count,
    });
    if (!preview.lines.length) {
      if (preview.skipped.length) {
        showToast(`מנה נשמרה · ${preview.skipped.length} חומרים בלי קישור למלאי`);
      }
      return;
    }
    if (!confirm(formatProductionIssueConfirm(preview))) return;
    const reason = `ניפוק מייצור · אצווה ${batchLabelForRun(run)} · ${entry.name || 'מנה'}`;
    const result = await issueStockFromProduction(preview, {
      reasonLabel: reason,
      allowPartial: true,
      lotMeta: lotMetaFromPortion(run, entry),
    });
    const meta = {
      inventoryIssued: true,
      inventoryIssuedAt: result.inventoryIssuedAt,
      inventoryIssueLines: result.inventoryIssueLines,
    };
    if (logId != null) {
      await setRunPortionLogInventoryIssue(run.id, logId, meta);
    } else if (stepIndex != null && batchIndex != null) {
      await setRunStepPortionBatchInventoryIssue(run.id, stepIndex, batchIndex, meta);
    }
    const failNote = result.failed.length ? ` · ${result.failed.length} נכשלו` : '';
    showToast(`נופק מלאי: ${result.issued.length} חומרים${failNote}`);
  } catch (err) {
    showToast(err.message || 'שגיאה בניפוק מלאי');
  }
}

async function reverseInventoryIssueForPortion(run, entry) {
  if (!entry?.inventoryIssued || !entry.inventoryIssueLines?.length) return;
  try {
    const { reverseStockIssueLines } = await import('../inventory-db.js?v=707');
    await reverseStockIssueLines(entry.inventoryIssueLines, {
      reasonLabel: `ביטול ניפוק · אצווה ${batchLabelForRun(run)} · ${entry.name || 'מנה'}`,
    });
  } catch (err) {
    showToast(err.message || 'שגיאה בביטול ניפוק');
    throw err;
  }
}

async function resyncInventoryIssueForPortion(run, entry, {
  stepIndex = null,
  batchIndex = null,
  logId = null,
} = {}) {
  if (!entry?.inventoryIssued) return;
  await reverseInventoryIssueForPortion(run, entry);
  const cleared = { inventoryIssued: false, inventoryIssueLines: [] };
  if (logId != null) await setRunPortionLogInventoryIssue(run.id, logId, cleared);
  else if (stepIndex != null && batchIndex != null) {
    await setRunStepPortionBatchInventoryIssue(run.id, stepIndex, batchIndex, cleared);
  }
  try {
    const {
      previewProductionStockIssue,
      issueStockFromProduction,
    } = await import('../inventory-db.js?v=707');
    const { resolvePortionEntry } = await import('../kitchen-db.js?v=707');
    const refs = await resolvePortionEntry(entry);
    const preview = await previewProductionStockIssue({
      portionPresetId: refs.presetId || null,
      recipeId: refs.recipeId || null,
      rawMaterialId: refs.rawMaterialId || null,
      portionWeightKg: refs.weightKg ?? entry.weight ?? null,
      portionCount: entry.count,
    });
    if (!preview.lines.length) return;
    const reason = `ניפוק מייצור (עדכון) · אצווה ${batchLabelForRun(run)} · ${entry.name || 'מנה'}`;
    const result = await issueStockFromProduction(preview, {
      reasonLabel: reason,
      allowPartial: true,
      lotMeta: lotMetaFromPortion(run, entry),
    });
    const meta = {
      inventoryIssued: true,
      inventoryIssuedAt: result.inventoryIssuedAt,
      inventoryIssueLines: result.inventoryIssueLines,
    };
    if (logId != null) await setRunPortionLogInventoryIssue(run.id, logId, meta);
    else if (stepIndex != null && batchIndex != null) {
      await setRunStepPortionBatchInventoryIssue(run.id, stepIndex, batchIndex, meta);
    }
    showToast(`מלאי עודכן לפי הכמות החדשה (${result.issued.length})`);
  } catch (err) {
    showToast(err.message || 'שגיאה בעדכון ניפוק');
  }
}
import { todayISO, localDateTimeISO, formatDate, showToast, escapeHtml, formatPortionCount, formatPortionWeightKg, formatProductQuantity, productRecordUsesKg, formatDuration, formatStopwatch, runDurationMs, stepDurationMs, getStepTimerElapsedMs, isoToDateInput, isoToTimeInput, formatDateTime, formatDecimal, formatMoney, wrapDateInputWithToday, bindTodayDateButtons } from '../utils.js?v=707';
import { inspectLocalCatalogHealth, formatCatalogDuplicateWarning, isCatalogUnsafe } from '../data-health.js?v=707';
import { formatRestoreModeWarning } from '../sync/restore-lock.js?v=707';
import { productNameKey } from '../validators.js?v=707';
import { metricsProductionValueBreakdown } from '../calc.js?v=707';
import { openModal, closeModal } from '../modal.js?v=707';
import { requestAutoBackupNow } from '../backup-service.js?v=707';
import { renderSheetsStatusHTML, bindSheetsStatusEvents } from '../sheets-flow.js?v=707';
import { bindFlowChecklistDragLists } from '../product-drag.js?v=707';
import { materialMatchesSearch } from '../kitchen-db.js?v=707';
import { trolleyPanelHTML, bindTrolleyPanel, trolleyProducts } from './trolleys-ui.js?v=707';
import { liveTrolleys, openTrolleys, productTrolleyKinds, trolleysForStepName, reconcileTrolleyEntries } from '../trolleys.js?v=707';
import { getCurrentUserRole } from '../auth.js?v=707';
import { canManageFlows, PERMISSION_DENIED_MESSAGE } from '../permissions.js?v=707';
import { isProcessFlow, isProcessRun, formatStepParams } from '../process-materials-math.js?v=707';
import { suggestRunFinishTime } from '../calc.js?v=707';
import {
  bindMaterialModeTabs,
  bindMaterialsWorkspace,
  bindProcessSlot,
  getMaterialMode,
  setMaterialMode,
  renderMaterialsWorkspaceHTML,
  renderProcessEndQuantityHTML,
  renderProcessScaleSummaryHTML,
  renderProcessRunSummaryHTML,
  renderProcessSlotHTML,
  renderProductPortionUseHTML,
  bindProductPortionUse,
  autoWeightIfProcessDone,
  offerProcessStockIssue,
} from './process-materials-ui.js?v=707';

const FLOW_STEP_PORTIONS_ICON = `<span class="flow-step-portions-icon" aria-hidden="true"><svg class="flow-step-portions-scale" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M5 18h14"/><path d="M7 18l1.5-7h7L17 18"/><path d="M9 11V8a3 3 0 0 1 6 0v3"/></svg><span class="flow-step-portions-plus">+</span></span>`;

const RUN_COLLAPSE_STORAGE = 'yitzur-run-collapse-v2';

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

function renderCollapsibleRunCard(runId, key, titleHtml, bodyHtml, {
  defaultOpen = true,
  hintHtml = '',
  className = '',
  id = '',
} = {}) {
  const open = isRunSectionOpen(runId, key, defaultOpen);
  return `
    <details class="card flow-run-collapse ${className}" data-run-collapse="${escapeHtml(key)}"${id ? ` id="${escapeHtml(id)}"` : ''}${open ? ' open' : ''}>
      <summary class="flow-run-collapse-summary">
        <span class="flow-run-collapse-label">${titleHtml}</span>
        <span class="flow-run-collapse-chevron" aria-hidden="true"></span>
      </summary>
      <div class="flow-run-collapse-body">
        ${hintHtml}
        ${bodyHtml}
      </div>
    </details>`;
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

function filterFlowsForManageTarget(allFlowsOverview, layout, { isGroupTarget, groupId, categoryId }) {
  if (isGroupTarget && groupId) {
    const group = findLayoutGroup(layout, { groupId });
    const gid = group?.id ?? groupId;
    return allFlowsOverview.filter((f) => {
      if (idsEqual(f.categoryGroupId, gid) && !f.categoryId) return true;
      if (f.targetType === 'group' && idsEqual(f.groupId || f.categoryGroupId, gid)) return true;
      if (f.targetType === 'category' && f.categoryId) {
        const cat = findLayoutCategory(layout, { categoryId: f.categoryId, categoryName: f.targetLabel });
        return cat && idsEqual(cat.groupId, gid);
      }
      return false;
    });
  }
  if (categoryId) {
    const cat = findLayoutCategory(layout, { categoryId });
    return allFlowsOverview.filter((f) => {
      if (f.targetType !== 'category') return false;
      const resolved = findLayoutCategory(layout, { categoryId: f.categoryId, categoryName: f.targetLabel });
      return idsEqual(f.categoryId, categoryId)
        || (cat && resolved && idsEqual(resolved.id, cat.id));
    });
  }
  return [];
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
      return '<p class="form-hint">יש תזרימים אך אין בהם שלבים — הוסף שלבים ב«נהל תזרים»</p>';
    }
    return `<p class="form-hint">${emptyMessage || 'אין תזרימים — הגדר ב«נהל תזרים»'}</p>`;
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

function renderFlowsOverviewGrouped(flowsOverview, layout, { showHistoryButton = true } = {}) {
  if (!flowsOverview.length) return '';
  const { flowsByCategory, flowsByGroup, otherFlows } = bucketFlowsForCatalog(flowsOverview, layout);

  const renderFlowRow = (f) => `
    <div class="flows-overview-row">
      <button type="button" class="flows-overview-open"
        data-flow-id="${f.id}"
        data-target-type="${f.targetType}"
        data-group-id="${f.groupId || f.categoryGroupId || ''}"
        data-category-id="${f.categoryId || ''}">
        <strong>${escapeHtml(f.name)}</strong>${f.isDefault ? ' ★' : ''}
        <span class="flows-overview-open-meta"> · ${escapeHtml(f.targetLabel)} · ${f.stepCount} שלבים</span>
      </button>
      ${showHistoryButton ? `<button type="button" class="btn btn-secondary btn-sm flows-overview-history" data-flow-id="${f.id}" title="היסטוריה">📋</button>` : ''}
    </div>`;

  const sections = [];
  for (const group of layout.groups) {
    const groupFlows = flowsByGroup.get(group.id) || [];
    const catSections = group.categories
      .slice()
      .sort(compareProductCategories)
      .map((cat) => {
        const catFlows = flowsByCategory.get(cat.id) || [];
        if (!catFlows.length) return '';
        return `
          <div class="flows-overview-subsection">
            <div class="flows-overview-subtitle">${escapeHtml(cat.name)}</div>
            ${catFlows.map(renderFlowRow).join('')}
          </div>`;
      })
      .filter(Boolean);

    if (!groupFlows.length && !catSections.length) continue;
    sections.push(`
      <div class="flows-overview-section">
        <div class="flows-overview-group-title">${escapeHtml(group.name)}</div>
        ${groupFlows.length ? `
          <div class="flows-overview-subsection">
            <div class="flows-overview-subtitle">תזרימי קבוצה</div>
            ${groupFlows.map(renderFlowRow).join('')}
          </div>` : ''}
        ${catSections.join('')}
      </div>`);
  }

  const ungroupedSections = (layout.ungrouped || [])
    .slice()
    .sort(compareProductCategories)
    .map((cat) => {
      const catFlows = flowsByCategory.get(cat.id) || [];
      if (!catFlows.length) return '';
      return `
          <div class="flows-overview-subsection">
            <div class="flows-overview-subtitle">${escapeHtml(cat.name)}</div>
            ${catFlows.map(renderFlowRow).join('')}
          </div>`;
    })
    .filter(Boolean);

  if (ungroupedSections.length) {
    sections.push(`
      <div class="flows-overview-section">
        <div class="flows-overview-group-title">קטגוריות ללא קבוצה</div>
        ${ungroupedSections.join('')}
      </div>`);
  }

  if (otherFlows.length) {
    sections.push(`
      <div class="flows-overview-section">
        <div class="flows-overview-group-title">אחר</div>
        ${otherFlows.map(renderFlowRow).join('')}
      </div>`);
  }

  return sections.join('');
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

function openFlowInManageView(container, { flowId, targetType, groupId, categoryId }) {
  container.dataset.view = 'manage';
  container.dataset.manageTarget = targetType === 'category' ? 'category' : 'group';
  container.dataset.manageGroup = groupId || '';
  container.dataset.manageCategory = categoryId || '';
  container.dataset.manageFlowId = flowId || '';
  if (groupId) container.dataset.managePortionGroup = groupId;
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

function stepVisualState(stepIndex, currentIndex, totalSteps, stepStatus, { undoneIsRed = false } = {}) {
  // רק status אמיתי קובע "הושלם" — לא currentIndex
  // (אחרת שלבים שדולגו אחרי "הפעל שלב" נראים כהושלמו בלי אפשרות להשלים)
  if (stepStatus === 'completed') return 'done';
  if (stepStatus === 'active') return 'active';
  if (stepIndex === currentIndex) return 'active';
  if (undoneIsRed || stepIndex === currentIndex + 1) return 'next';
  return 'future';
}

function stepStopwatchLabel(step) {
  return formatStopwatch(getStepTimerElapsedMs(step));
}

function stepTimerHTML(step, stepIndex, { runActive = false, timersEnabled = true } = {}) {
  if (!timersEnabled) return '';
  const elapsed = getStepTimerElapsedMs(step);
  const hasTimer = step.timerState && step.timerState !== 'off';
  const label = stepStopwatchLabel(step);
  const state = step.timerState || 'off';
  if (!runActive || step.status === 'completed') {
    if (!hasTimer && elapsed <= 0) return '';
    return `<div class="flow-step-timer-row flow-step-timer-row--readonly">
      <span class="flow-step-timer-display flow-step-stopwatch-display" data-step-timer-display="${stepIndex}">${escapeHtml(label)}</span>
    </div>`;
  }
  if (step.status !== 'active') return '';
  let actionBtn = '';
  if (state === 'off') {
    actionBtn = `<button type="button" class="btn btn-secondary btn-sm flow-step-timer-btn" data-step="${stepIndex}" data-timer-action="start">▶ סטופר</button>`;
  } else if (state === 'running') {
    actionBtn = `<button type="button" class="btn btn-secondary btn-sm flow-step-timer-btn is-running" data-step="${stepIndex}" data-timer-action="pause">⏸ השהה</button>`;
  } else if (state === 'paused') {
    actionBtn = `<button type="button" class="btn btn-secondary btn-sm flow-step-timer-btn" data-step="${stepIndex}" data-timer-action="resume">▶ המשך</button>`;
  }
  return `<div class="flow-step-timer-row">
    <span class="flow-step-timer-display flow-step-stopwatch-display${state === 'running' ? ' is-running' : ''}" data-step-timer-display="${stepIndex}">${escapeHtml(label)}</span>
    ${actionBtn}
    ${hasTimer ? `<button type="button" class="btn btn-secondary btn-sm flow-step-timer-btn" data-step="${stepIndex}" data-timer-action="reset" title="איפוס סטופר">↺</button>` : ''}
  </div>`;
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
  const canToggleSteps = run.status === 'active' || run.status === 'completed';
  const stepTimersOn = stepTimersEnabled(run);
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
      <p class="form-hint" style="margin:10px 0 0">ההתחלה נרשמת ברגע שלוחצים «התחל תזרים». הסיום נרשם כשמסיימים את כל השלבים.</p>
      ${canToggleSteps ? `
      <label class="flow-step-timers-toggle${stepTimersOn ? ' is-on' : ' is-off'}" title="הפעלה/כיבוי של תיעוד זמני שלבים. בכיבוי נשארים רק זמני התזרים">
        <span class="flow-step-timers-toggle-label">זמני שלבים</span>
        <span class="flow-step-timers-toggle-switch">
          <input type="checkbox" id="toggle-step-timers"${stepTimersOn ? ' checked' : ''}>
          <span class="flow-step-timers-toggle-track"><span class="flow-step-timers-toggle-thumb"></span></span>
        </span>
        <span class="flow-step-timers-toggle-state">${stepTimersOn ? 'עם זמנים' : 'ללא זמנים'}</span>
      </label>` : ''}
      <div class="flow-run-time-actions">
        ${canEdit ? `<button type="button" class="btn btn-secondary btn-sm" id="edit-run-time">ערוך זמנים</button>` : ''}
      </div>
    </div>`;
}

/** ברירת מחדל: זמני שלבים מופעלים (רק אם כובו במפורש הם כבויים) */
function stepTimersEnabled(run) {
  return run?.stepTimersEnabled !== false;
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
    import('../sync/id-map.js?v=707'),
    import('../app-qr.js?v=707'),
  ]);
  const meta = await getMetaByLocal('productionRuns', run.id);
  return meta?.syncId ? batchPublicUrl(meta.syncId) : '';
}

/** מדבקות 100×80 לאצווה: מוצר לכל מדבקה, תמונה + ezpx, שיתוף / הדפסה. */
async function openRunLabelModal(run, listProducts, runEntries) {
  const isProcess = isProcessRun(run);
  const [labelLib, { createQrDataUrl }, {
    resolveProductShelfLifeFields, computeProductAllergensFromComposition, resolveLabelAllergens,
    formatMayContainLine, PRODUCT_ALLERGENS, sanitizeProductAllergenIds,
    resolveProductStorageConditionId, productStorageConditionLabel,
  }] = await Promise.all([
    import('../batch-label.js?v=707'),
    import('../app-qr.js?v=707'),
    import('../kitchen-db.js?v=707'),
  ]);
  const { db, getSetting, setSetting, saveRunLabelInfo } = await import('../db.js?v=707');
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
      ${!isProcess ? `
      <details class="run-label-may">
        <summary>«עלול להכיל» — לכל המדבקות${mayContainIds.length ? ` (${mayContainIds.length})` : ''}</summary>
        <p class="form-hint">חומרים שיש במפעל ועלולים לעבור למוצר (למשל אגוזים, שומשום). נשמר פעם אחת לכל המדבקות.</p>
        <div class="mat-allergen-chips">
          ${PRODUCT_ALLERGENS.map((a) => `<label class="mat-allergen-chip"><input type="checkbox" class="run-label-may-cb" value="${a.id}" ${mayContainIds.includes(a.id) ? 'checked' : ''}><span>${escapeHtml(a.label)}</span></label>`).join('')}
        </div>
      </details>` : ''}
      ${url ? '' : '<p class="form-hint" style="color:var(--danger)">האצווה עוד לא נשמרה בענן — המדבקה תצא בלי ברקוד. נסה שוב בעוד רגע.</p>'}
      <div class="run-label-previews" id="run-label-previews"><p class="form-hint">מכין מדבקה…</p></div>
      <p class="form-hint">גודל 100×80 מ״מ. <strong>ezpx</strong> נפתח בתוכנת GoLabel; <strong>תמונה</strong> מדפיסים מכל מקום.</p>`,
    footerHTML: `
      <button type="button" class="btn btn-secondary" id="run-label-share-ezpx">📤 ezpx</button>
      <button type="button" class="btn btn-secondary" id="run-label-share-png">📤 תמונה</button>
      <button type="button" class="btn btn-primary" id="run-label-print">🖨 הדפס</button>`,
  });

  let current = [];
  let currentProducts = [];
  let printedAt = '';
  const allergenCache = new Map();
  const allergenInfo = async (p) => {
    const key = Number(p.id);
    if (!allergenCache.has(key)) {
      let computed = null;
      try { computed = await computeProductAllergensFromComposition(key); } catch { computed = null; }
      allergenCache.set(key, resolveLabelAllergens(p, computed));
    }
    return allergenCache.get(key);
  };
  const selectedProducts = async () => {
    if (isProcess || !listProducts.length) return [];
    const ids = new Set([...document.querySelectorAll('.run-label-product input:checked')].map((i) => Number(i.value)));
    const chosen = listProducts.filter((p) => ids.has(Number(p.id)));
    const infos = await Promise.all(chosen.map(allergenInfo));
    return chosen.map((p, i) => ({
      name: p.name,
      allergens: infos[i].ok ? infos[i].line : '',
      allergenWarn: infos[i].ok ? '' : infos[i].reason,
      mayContain: formatMayContainLine(mayContainIds, infos[i].ok ? infos[i].ids : []),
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
    const missing = products.map((p) => ({
      name: p.name,
      fields: [!p.soldByKg && !(Number(p.unitWeightKg) > 0) && 'משקל יחידה', !p.shelf?.value && 'תוקף', !p.storage && 'תנאי אחסון'].filter(Boolean),
    })).filter((m) => m.fields.length);
    box.innerHTML = current.map((c) => `<img class="run-label-img" src="${c.dataUrl}" alt="${escapeHtml(c.label.title)}">`).join('')
      + (missing.length ? `<p class="form-hint run-label-allergen-warn">⚠️ לא יודפס כי חסר בכרטיס המוצר: ${missing.map((m) => `${escapeHtml(m.name)} — ${m.fields.join(', ')}`).join(' · ')}</p>` : '')
      + (warns.length ? `<p class="form-hint run-label-allergen-warn">⚠️ בלי שורת אלרגנים: ${warns.map((p) => `${escapeHtml(p.name)} (${escapeHtml(p.allergenWarn)})`).join(' · ')}.
        מסמנים ב«ספקים → עריכה → ⚠️ אלרגנים», או ידנית בכרטיס המוצר.</p>` : '');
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
        products: currentProducts.map(({ name, allergens, mayContain }) => ({ name, allergens, mayContain })),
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
      [labelLib.buildEzpx(c.label)], `${labelLib.labelFileBase(c.label)}.ezpx`, { type: 'application/xml' },
    ));
    const res = await labelLib.shareOrDownloadFiles(files, { title: 'מדבקות GoLabel' });
    if (res === 'downloaded') showToast(`${files.length} קבצי ezpx הורדו ✓`);
    return res;
  }));
  document.getElementById('run-label-print')?.addEventListener('click', issue(() => {
    labelLib.printLabelImages(current.map((c) => c.dataUrl));
  }));
  await refresh();
}

/** ברקוד QR לאצווה → דף ציבורי לתצוגה בלבד, נפתח בכל מכשיר. */
async function openRunQrModal(run) {
  const [{ getMetaByLocal }, { createQrDataUrl, batchPublicUrl, copyTextToClipboard }] = await Promise.all([
    import('../sync/id-map.js?v=707'),
    import('../app-qr.js?v=707'),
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
    const { printReportElement } = await import('../report-page-export.js?v=707');
    printReportElement(document.getElementById('run-qr-label'));
  });
}

/** כרטיס בולט לסגירת אצווה בלחיצה אחת. */
function renderFinishBatchCardHTML(run) {
  if (run.status !== 'active') return '';
  const isProcess = isProcessRun(run);
  const left = (run.steps || []).filter((s) => s.status !== 'completed').length;
  if (isProcess && !(Number(run.outputKg) > 0)) {
    return `
    <div class="card run-finish-card">
      <p class="form-hint" style="margin:0 0 8px">בסוף הבישול / העיבוד: מזינים <strong>משקל אחרי עיבוד</strong>, ואז סוגרים את האצווה.</p>
      <button type="button" class="btn btn-secondary run-finish-goto-qty">⚖️ להזנת משקל אחרי עיבוד</button>
    </div>`;
  }
  return `
    <div class="card run-finish-card">
      <button type="button" class="btn btn-primary run-finish-btn" id="run-finish-batch">✓ סיימתי את האצווה</button>
      <p class="form-hint" style="margin:6px 0 0">${left ? `${left} שלבים שלא סומנו יסומנו כהושלמו. ` : ''}אפשר לבחור את שעת הסיום האמיתית.</p>
    </div>`;
}

function countRunLots(run) {
  let n = 0;
  for (const log of getRunPortionLogs(run)) n += (log.ingredientBatches || []).filter((b) => String(b.packagingBatchNumber || '').trim()).length;
  for (const step of run.steps || []) {
    for (const b of getStepPortionBatches(step)) n += (b.ingredientBatches || []).filter((x) => String(x.packagingBatchNumber || '').trim()).length;
  }
  for (const g of run.materialLots || []) n += (g.lots || []).filter((l) => String(l.code || '').trim()).length;
  return n;
}

async function openFinishBatchModal(run, runEntries, productMap, onDone) {
  const isProcess = isProcessRun(run);
  const units = (runEntries || []).filter((e) => !isWasteProductionEntry(e, productMap.get(e.productId)))
    .reduce((sum, e) => sum + (Number(e.quantity) || 0), 0);
  const lots = countRunLots(run);
  const left = (run.steps || []).filter((s) => s.status !== 'completed').length;
  const { at, stale } = suggestRunFinishTime(run, { entries: runEntries });
  const atIso = localDateTimeISO(at);
  const checks = [
    isProcess
      ? `✓ משקל אחרי עיבוד: ${formatDecimal(run.outputKg)} ק״ג`
      : (units ? `✓ ייצור שנרשם: ${formatDecimal(units)} יח׳` : '⚠ לא נרשם ייצור באצווה הזו'),
    lots ? `✓ נרשמו ${lots} מספרי מנה` : '⚠ לא נרשמו מספרי מנה של חומרי גלם',
    left ? `• ${left} שלבים יסומנו כהושלמו` : '✓ כל השלבים הושלמו',
  ];
  openModal({
    title: `סיום אצווה ${escapeHtml(run.processBatchCode || run.batchNumber || '')}`,
    bodyHTML: `
      <ul class="run-finish-checks">${checks.map((c) => `<li class="${c.startsWith('⚠') ? 'is-warn' : ''}">${escapeHtml(c)}</li>`).join('')}</ul>
      <div class="form-group">
        <label>מתי האצווה הסתיימה?</label>
        <div style="display:flex;gap:8px">
          <input type="date" id="run-finish-date" value="${isoToDateInput(atIso)}">
          <input type="time" id="run-finish-time" value="${isoToTimeInput(atIso)}">
        </div>
        ${stale ? '<p class="form-hint">האצווה פתוחה הרבה זמן — הוצעה שעת הפעולה האחרונה שנרשמה בה. תקן אם צריך, כדי שזמני העבודה בדוחות יהיו נכונים.</p>' : ''}
      </div>`,
    footerHTML: `
      <button type="button" class="btn btn-secondary modal-cancel">ביטול</button>
      <button type="button" class="btn btn-primary" id="run-finish-confirm">✓ סיים אצווה</button>`,
  });
  document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);
  document.getElementById('run-finish-confirm')?.addEventListener('click', async () => {
    try {
      await completeAllRunSteps(run.id, {
        completedDate: document.getElementById('run-finish-date')?.value || '',
        completedTime: document.getElementById('run-finish-time')?.value || '',
      });
      await autoWeightIfProcessDone(run.id);
      requestAutoBackupNow().catch(() => {});
      closeModal();
      showToast(`אצווה ${run.processBatchCode || run.batchNumber || ''} נסגרה ✓`);
      onDone?.();
      offerProcessStockIssue(run.id, { auto: true, onDone });
    } catch (err) {
      showToast(err.message || 'שגיאה');
    }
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

/** כרטיס בולט: מספרי מנה של חומרי גלם לכל מנה ממתכון בתזרים. */
function renderRunLotEntryCardHTML(run, presets = []) {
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
  const status = !items.length
    ? '<p class="form-hint" style="margin:0">עדיין אין מנות ממתכון באצווה. אחרי שרושמים מנה (🍽 מנות) — כאן רושמים את מספרי המנה מהאריזות.</p>'
    : (missing
      ? `<p class="pm-lots-warning">⚠ חסרים מספרי מנה ב־${missing} מתוך ${items.length} מנות — בלי זה אין עקיבות בביקורת.</p>`
      : '<p class="pm-lots-ok">✓ נרשמו מספרי מנה לכל המנות</p>');
  return `
    <div class="card run-lot-entry-card">
      <div class="card-title">📦 מספרי מנה של חומרי גלם</div>
      ${status}
      ${items.length ? `<ul class="run-lot-entry-list">${items.map((i) => `
        <li>
          <span>${i.lots ? '✓' : '⚠'} <strong>${escapeHtml(i.name)}</strong>${i.count ? ` × ${formatPortionCount(i.count)}` : ''}${i.date ? ` · ${escapeHtml(formatDate(i.date))}` : ''}</span>
          <button type="button" ${i.attrs.replace('class="btn btn-sm', `class="btn btn-sm ${i.lots ? 'btn-secondary' : 'btn-primary'}`)}>${i.lots ? `✏️ ${i.lots} מספרים` : '+ רשום מספרי מנה'}</button>
        </li>`).join('')}</ul>` : ''}
    </div>`;
}

function portionPresetIsLinked(p) {
  return !!(p?.sourceRecipeId || p?.sourceRawMaterialId);
}

function renderChecklistLibraryHTML(tasks, { categoryLabel = '' } = {}) {
  if (!tasks.length) return '';
  const scopeHint = categoryLabel
    ? `מקטגוריה «${categoryLabel}» — סמן ✓ להוספה`
    : 'סמן ✓ להוספה לתזרim';
  return `
    <details class="flow-checklist-library">
      <summary class="flow-checklist-library-summary">
        ספריית משימות <span class="flow-checklist-library-count">(${tasks.length})</span>
      </summary>
      <p class="flow-checklist-library-hint">${escapeHtml(scopeHint)}</p>
      <div class="flow-checklist-library-grid">
        ${tasks.map((t) => `
          <label class="flow-checklist-library-pick" title="הוסף לתזרim">
            <input type="checkbox" class="link-checklist-task-cb" data-task-id="${t.id}">
            <span class="flow-checklist-library-pick-label">${escapeHtml(t.name)}</span>
          </label>`).join('')}
      </div>
    </details>`;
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
                ${b.inventoryIssued ? '<span class="form-hint flow-portion-inv-issued" title="נופק למלאי">מלאי ✓</span>' : ''}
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
                <button type="button" class="btn btn-danger btn-sm flow-portion-batch-del" data-step="${stepIndex}" data-batch="${batchIndex}" title="הסר">🗑</button>
              ` : `
                <span class="flow-portion-batch-count">× ${formatPortionCount(b.count)}</span>
              `}
              ${b.note ? `<span class="flow-portion-batch-note">${escapeHtml(b.note)}</span>` : ''}
              ${listBtn}
              ${renderIngredientBatchesSummaryHTML(b.ingredientBatches)}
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

function renderIngredientBatchesSummaryHTML(batches = []) {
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
      });
    }
    const entry = byIng.get(key);
    const num = String(b.packagingBatchNumber).trim();
    if (!entry.numbers.includes(num)) entry.numbers.push(num);
    if (b.supplierName) entry.supplierName = b.supplierName;
  }
  return `
    <ul class="run-portion-ing-batch-summary">
      ${[...byIng.values()].map((e) => `
        <li class="run-portion-ing-batch-summary-item">
          <span class="run-portion-ing-batch-summary-name">${escapeHtml(e.name)}</span>
          <span class="run-portion-ing-batch-summary-nums">${e.numbers.map((n) => escapeHtml(n)).join(' · ')}</span>
          ${e.supplierName ? `<span class="run-portion-ing-batch-summary-sup">${escapeHtml(e.supplierName)}</span>` : ''}
        </li>`).join('')}
    </ul>`;
}

function flowStepPortionSummary(step) {
  if (!step.tracksPortions) return '';
  if (step.portionSize == null) return ' <span class="flow-step-portion-badge">🍽 מנות</span>';
  const unit = step.portionUnit === 'weight' ? 'ק"ג' : "יח'";
  const size = step.portionUnit === 'weight' ? Number(step.portionSize) : step.portionSize;
  return ` <span class="flow-step-portion-badge">🍽 ${size} ${unit}/מנה</span>`;
}

function flowStepPortionConfigHTML(step, idPrefix) {
  const tracks = !!step?.tracksPortions;
  return `
    <label class="group-category-option flow-portion-toggle" style="margin-top:8px">
      <input type="checkbox" id="${idPrefix}-portions" ${tracks ? 'checked' : ''}>
      <span>תיעוד מנות בשלב זה</span>
    </label>
    <p class="form-hint" style="margin-top:4px">הגדר את רשימת המנות למטה — ביצור בוחרים מנה ומזינים כמה מנות</p>`;
}

function bindFlowStepPortionConfig(_idPrefix) {
  /* checkbox only */
}

function readFlowStepPortionConfig(idPrefix) {
  return { tracksPortions: !!document.getElementById(`${idPrefix}-portions`)?.checked };
}

function stepPortionFieldsHTML(step, stepIndex, presets = []) {
  if (!step.tracksPortions) return '';
  if (presets.length) {
    return `<p class="form-hint" style="margin-bottom:8px">בחר מנה מהרשימה למטה (+ הוסף מנות)</p>`;
  }
  const unit = step.portionUnit === 'weight' ? 'weight' : 'units';
  const missingDef = step.portionSize == null;
  const sizeLabel = !missingDef
    ? (unit === 'weight' ? `${Number(step.portionSize)} ק"ג` : `${step.portionSize} יח'`)
    : '';
  return `
      <fieldset class="flow-portion-fieldset flow-step-portion-fieldset">
        <legend>מנות בשלב זה (אופציונלי)</legend>
        ${missingDef
    ? '<p class="form-hint" style="color:var(--warning);margin-bottom:8px">⚠️ הגדר מנות ב«נהל תזרים» → רשימת מנות מוכנות</p>'
    : `<p class="form-hint" style="margin-bottom:8px">מנה מוגדרת: <strong>${escapeHtml(sizeLabel)}</strong></p>`}
        <div class="form-group">
          <label for="step-${stepIndex}-portion-count">כמה מנות יצרת (הוספה)</label>
          <input type="number" id="step-${stepIndex}-portion-count" min="0.1" step="0.1" value="" placeholder="אופציונלי — 5 או 0.3">
        </div>
      </fieldset>`;
}


function readStepInlineFields(stepIndex) {
  return {
    notes: document.getElementById(`step-${stepIndex}-notes`)?.value ?? '',
    issues: document.getElementById(`step-${stepIndex}-issues`)?.value ?? '',
    improvements: document.getElementById(`step-${stepIndex}-improvements`)?.value ?? '',
    portionCount: document.getElementById(`step-${stepIndex}-portion-count`)?.value,
    startedDate: document.getElementById(`step-${stepIndex}-started-date`)?.value,
    startedTime: document.getElementById(`step-${stepIndex}-started-time`)?.value,
    completedDate: document.getElementById(`step-${stepIndex}-completed-date`)?.value,
    completedTime: document.getElementById(`step-${stepIndex}-completed-time`)?.value,
  };
}

function stepTimingFieldsHTML(step, stepIndex, { editable = true, defaultStartNow = false, defaultEndNow = false } = {}) {
  let startDate = isoToDateInput(step.startedAt);
  let startTime = isoToTimeInput(step.startedAt);
  let endDate = isoToDateInput(step.completedAt);
  let endTime = isoToTimeInput(step.completedAt);
  if (editable && defaultStartNow && !startDate) {
    startDate = todayISO();
    startTime = isoToTimeInput(new Date());
  }
  if (editable && defaultEndNow && !endDate) {
    endDate = todayISO();
    endTime = isoToTimeInput(new Date());
  }
  const durMs = stepDurationMs(step, null, null);
  const durLabel = durMs != null ? formatDuration(durMs) : '';
  if (!editable) {
    const startLabel = step.startedAt ? formatDateTime(step.startedAt) : '—';
    const endLabel = step.completedAt ? formatDateTime(step.completedAt) : '—';
    return `
      <div class="flow-step-timing flow-step-timing--readonly">
        <div class="flow-step-timing-line"><span class="flow-step-timing-label">התחלה</span> ${escapeHtml(startLabel)}</div>
        <div class="flow-step-timing-line"><span class="flow-step-timing-label">סיום</span> ${escapeHtml(endLabel)}</div>
        ${durLabel ? `<div class="flow-step-timing-line flow-step-timing-duration">⏱ ${escapeHtml(durLabel)}</div>` : ''}
      </div>`;
  }
  return `
    <div class="flow-step-timing" data-step-timing="${stepIndex}">
      <div class="flow-step-timing-block">
        <div class="flow-step-timing-heading">
          <span>התחלה</span>
          <button type="button" class="btn btn-secondary btn-sm flow-step-time-now" data-step="${stepIndex}" data-kind="start">עכשיו</button>
        </div>
        <div class="flow-step-datetime-row">
          <input type="date" id="step-${stepIndex}-started-date" value="${startDate}" aria-label="תאריך התחלה">
          <input type="time" id="step-${stepIndex}-started-time" value="${startTime}" aria-label="שעת התחלה">
        </div>
      </div>
      <div class="flow-step-timing-block">
        <div class="flow-step-timing-heading">
          <span>סיום</span>
          <button type="button" class="btn btn-secondary btn-sm flow-step-time-now" data-step="${stepIndex}" data-kind="end">עכשיו</button>
        </div>
        <div class="flow-step-datetime-row">
          <input type="date" id="step-${stepIndex}-completed-date" value="${endDate}" aria-label="תאריך סיום">
          <input type="time" id="step-${stepIndex}-completed-time" value="${endTime}" aria-label="שעת סיום">
        </div>
      </div>
      ${durLabel ? `<p class="flow-step-timing-duration-live">⏱ משך: ${escapeHtml(durLabel)}</p>` : ''}
    </div>`;
}

function stepDatetimeFieldsHTML(step, stepIndex, { defaultNow = false } = {}) {
  return stepTimingFieldsHTML(step, stepIndex, { editable: true, defaultStartNow: defaultNow, defaultEndNow: defaultNow });
}

function stepNotesPanelHTML(step, stepIndex, { hidden = true } = {}) {
  return `
    <div class="flow-step-notes-panel${hidden ? ' hidden' : ''}" data-step-notes="${stepIndex}">
      <div class="form-group">
        <label for="step-${stepIndex}-notes">הערות</label>
        <textarea id="step-${stepIndex}-notes" rows="2" placeholder="הערות כלליות">${escapeHtml(step.notes || '')}</textarea>
      </div>
      <div class="form-group">
        <label for="step-${stepIndex}-issues">תקלות</label>
        <textarea id="step-${stepIndex}-issues" rows="2" placeholder="תקלות שזוהו">${escapeHtml(step.issues || '')}</textarea>
      </div>
      <div class="form-group">
        <label for="step-${stepIndex}-improvements">נקודות לשיפור</label>
        <textarea id="step-${stepIndex}-improvements" rows="2" placeholder="מה אפשר לשפר">${escapeHtml(step.improvements || '')}</textarea>
      </div>
      <button type="button" class="btn btn-secondary btn-sm flow-step-notes-save-btn" data-step="${stepIndex}">שמור</button>
    </div>`;
}

function stepInlineEditHTML(step, stepIndex, { expanded = false } = {}) {
  return stepNotesPanelHTML(step, stepIndex, { hidden: !expanded });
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
  if (!confirm('למחוק את התהליך? כל רישומי הייצור שתועדו בו יימחקו — פעולה זו לא ניתנת לביטול.')) return;
  try {
    await deleteProductionRun(run.id);
    requestAutoBackupNow().catch(() => {});
    showToast('התהליך ורישומי הייצור נמחקו');
    container.dataset.view = 'list';
    delete container.dataset.runId;
    delete container.dataset.runEditAll;
    renderProcess(container);
  } catch (err) {
    showToast(err.message || 'שגיאה');
  }
}

function flowStepProductionSummary(step) {
  if (!step.tracksProduction) return '';
  const count = step.productionEntryIds?.length || 0;
  if (!count) return ' <span class="flow-step-production-badge">📦 ייצור</span>';
  return ` <span class="flow-step-production-badge">📦 ${count} רישומים</span>`;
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
}) {
  const listProducts = mergeRunListProducts(scopedProducts, runEntries, productMap);
  const multiProducts = listProducts.length > 1;
  const singleProduct = listProducts.length === 1 ? listProducts[0] : (scopedProducts.length === 1 ? scopedProducts[0] : null);
  const filteredProducts = selectedCategory
    ? listProducts.filter((p) => String(p.categoryId) === selectedCategory)
    : listProducts;
  const formProducts = multiProducts ? filteredProducts : (singleProduct ? [singleProduct] : []);
  const productOptions = formProducts
    .map((p) => `<option value="${p.id}" ${String(p.id) === String(selectedFormProduct || '') ? 'selected' : ''}>${escapeHtml(p.name)}</option>`)
    .join('');

  let entries = [...runEntries];
  if (listProductFilter) {
    entries = entries.filter((e) => String(e.productId) === listProductFilter);
  }

  const formProduct = multiProducts
    ? mapGetById(productMap, selectedFormProduct || formProducts[0]?.id)
    : singleProduct;
  const qtyIsKg = productRecordUsesKg(formProduct);
  const wasteDefault = isProductWasteCategory(scopedCategories.find((c) => String(c.id) === String(selectedCategory)))
    || isProductWasteCategory(scopedCategories.find((c) => idsEqual(c.id, formProduct?.categoryId)));

  const listFilterHTML = multiProducts ? `
    <div class="form-group" style="margin-bottom:8px">
      <label for="step-${stepIndex}-prod-filter">סינון רשימה לפי מוצר</label>
      <select id="step-${stepIndex}-prod-filter" class="flow-prod-list-filter" data-step="${stepIndex}">
        <option value="">הכל (${runEntries.length})</option>
        ${listProducts.map((p) => `<option value="${p.id}" ${String(p.id) === listProductFilter ? 'selected' : ''}>${escapeHtml(p.name)}</option>`).join('')}
      </select>
    </div>` : '';

  const trolleysHTML = run && !runUsesTrolleys(run, scopedProducts) ? trolleyPanelHTML(run, { products: scopedProducts, selectedId: trolleyProductId, canAdd }) : '';
  // כשעובדים בעגלות — טופס הכמות הכוללת סגור, כדי שלא ירשמו פעמיים
  const usesTrolleys = !!run && runUsesTrolleys(run, scopedProducts);

  return `
    ${trolleysHTML}
    <div class="flow-production-panel" data-step-production="${stepIndex}">
      <div class="flow-production-panel-header">
        <span class="flow-production-panel-title">📦 תיעוד ייצור</span>
        <span class="flow-production-panel-hint">כל הרישומים בתהליך — כולל תאריכים שונים</span>
      </div>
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
          <button type="submit" class="btn btn-primary btn-sm flow-prod-submit" style="width:100%">+ הוסף רישום ייצור</button>
        </form></details>` : ''}
      <div class="flow-production-entries">
        <div class="flow-production-entries-title">כל הרישומים בתהליך (${entries.length})</div>
        ${listFilterHTML}
        ${entries.length === 0
    ? '<p class="form-hint" style="margin:8px 0 0">אין רישומים עדיין</p>'
    : entries.map((e) => {
      const p = productMap.get(e.productId);
      const waste = isWasteProductionEntry(e, p, scopedCategories.find((c) => idsEqual(c.id, p?.categoryId)));
      return `<div class="list-item flow-production-entry${waste ? ' flow-production-entry--waste' : ''}" data-entry-id="${e.id}">
        <div class="list-item-info">
          <div class="list-item-name">${waste ? '<span class="flow-waste-badge">פחת</span> ' : ''}${escapeHtml(p?.name || '—')}</div>
          <div class="list-item-meta">${formatDate(e.date)} · ${escapeHtml(catMap.get(p?.categoryId) || '')}${e.trolleyIds?.length ? ' · 🛒 סכום העגלות' : ''}</div>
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

function renderTimelineStep(step, stepIndex, currentIndex, totalSteps, portionPresets, runStatus, editAllMode, run, productionCtx, productionStepIdx) {
  const undoneIsRed = isProcessRun(run);
  const visual = stepVisualState(stepIndex, currentIndex, totalSteps, step.status, { undoneIsRed });
  const hasNotes = step.notes || step.issues || step.improvements;
  const portionText = stepPortionLabel(step);
  const prevStep = stepIndex > 0 ? run.steps[stepIndex - 1] : null;
  const stepDurMs = stepDurationMs(step, prevStep?.completedAt, run.startedAt);
  const stepDurationLabel = stepDurMs != null ? formatDuration(stepDurMs) : '';
  const stepStartedLabel = step.startedAt ? formatDateTime(step.startedAt) : '';
  const stepCompletedLabel = step.completedAt ? formatDateTime(step.completedAt) : '';
  const isActive = visual === 'active';
  const isDone = visual === 'done';
  const isStepActive = step.status === 'active';
  const stepUnlocked = isStepActive || step.status === 'completed' || stepIndex <= currentIndex || run?.status === 'completed';
  const runActive = run?.status === 'active';
  // שלב ממתין תמיד ניתן להפעלה — גם אם currentIndex כבר עבר אותו
  const canActivate = runActive && step.status === 'pending';
  const useTopProductionPanel = productionStepIdx >= 0 && productionCtx;
  const canEditCompleted = runActive && isDone;
  const timersOn = stepTimersEnabled(run);
  const canEditFields = stepUnlocked && (isActive || editAllMode || canEditCompleted || run?.status === 'completed');
  const portionEditable = step.tracksPortions && stepUnlocked && (isActive || isDone || editAllMode);
  const showTimingFields = canEditFields && timersOn;
  const defaultStartNow = isActive && !step.startedAt;
  const defaultEndNow = isActive && !step.completedAt;
  const collapseKey = `step-${stepIndex}`;
  const defaultOpen = isActive || isStepActive;
  const sectionOpen = isRunSectionOpen(run?.id, collapseKey, defaultOpen);
  const isCollapsed = !sectionOpen;

  let prodPanel = '';
  if (step.tracksProduction && productionCtx) {
    if (useTopProductionPanel && stepIndex === productionStepIdx) {
      prodPanel = '<p class="flow-production-inline-hint"><a href="#flow-production-anchor">↑ טופס תיעוד ייצור — למעלה</a></p>';
    } else if (!useTopProductionPanel) {
      prodPanel = stepProductionPanelHTML({
        stepIndex,
        prodDate: productionCtx.prodDate,
        selectedCategory: productionCtx.selectedCategories[stepIndex] || '',
        selectedFormProduct: productionCtx.selectedFormProducts[stepIndex] || '',
        listProductFilter: productionCtx.listProductFilter,
        scopedCategories: productionCtx.scopedCategories,
        scopedProducts: productionCtx.scopedProducts,
        runEntries: productionCtx.runEntries,
        catMap: productionCtx.catMap,
        productMap: productionCtx.productMap,
        canAdd: runActive || run?.status === 'completed',
        canManageEntries: true,
      });
    }
  }

  const portionBatches = getStepPortionBatches(step);
  const hasTimingData = !!(step.startedAt || step.completedAt);
  const showTimingBtn = timersOn && stepUnlocked && (showTimingFields || hasTimingData);
  const showPortionsBtn = step.tracksPortions && stepUnlocked;
  const hasPortionsData = !!(portionText || portionBatches.length);
  const timingPanelHTML = !timersOn
    ? ''
    : (showTimingFields
      ? stepTimingFieldsHTML(step, stepIndex, { editable: true, defaultStartNow, defaultEndNow })
      : (stepUnlocked ? stepTimingFieldsHTML(step, stepIndex, { editable: false }) : ''));
  const portionsPanelHTML = step.tracksPortions && stepUnlocked
    ? `${portionText ? `<p class="flow-step-portion-preview">🍽 ${escapeHtml(portionText)}</p>` : ''}
        ${portionEditable || portionBatches.length
    ? stepPortionBatchesHTML(step, stepIndex, {
      canAdd: portionEditable,
      canEdit: portionEditable,
      presets: portionPresets,
      runId: run?.id || null,
    }) : '<p class="form-hint">אין מנות מתועדות עדיין</p>'}`
    : '';
  const timerElapsed = getStepTimerElapsedMs(step);
  const timerMeta = timerElapsed > 0 || (step.timerState && step.timerState !== 'off')
    ? formatStopwatch(timerElapsed)
    : '';
  const metaParts = [];
  if (timerMeta) metaParts.push(`<span class="flow-step-meta-item flow-step-meta-item--timer">⏱ ${escapeHtml(timerMeta)}</span>`);
  if (stepDurationLabel && !timerMeta) metaParts.push(`<span class="flow-step-meta-item">⏱ ${escapeHtml(stepDurationLabel)}</span>`);
  if (stepStartedLabel) metaParts.push(`<span class="flow-step-meta-item">${escapeHtml(stepStartedLabel)}</span>`);
  else if (stepCompletedLabel) metaParts.push(`<span class="flow-step-meta-item">${escapeHtml(stepCompletedLabel)}</span>`);
  if (portionText) metaParts.push(`<span class="flow-step-meta-item">🍽 ${escapeHtml(portionText)}</span>`);
  const here = isProcessRun(run) ? null : trolleysForStepName(run, step.stepName);
  if (here?.count) metaParts.push(`<span class="flow-step-meta-item">🛒 ${here.packed ? 'עגלות שנארזו' : 'עגלות כאן'}: ${here.count} · ${here.units.toLocaleString('he-IL')} יח׳</span>`);
  const productionSummary = flowStepProductionSummary(step).trim();
  const metaInner = [productionSummary, ...metaParts].filter(Boolean).join('<span class="flow-step-meta-sep" aria-hidden="true">·</span>');
  const metaHTML = metaInner ? `<div class="flow-step-meta">${metaInner}</div>` : '';

  return `
    <div class="flow-step flow-step--compact flow-step--${visual}${step.tracksProduction ? ' flow-step--production' : ''}${isCollapsed ? ' is-collapsed' : ''}" data-step-index="${stepIndex}">
      <div class="flow-step-marker" aria-hidden="true"></div>
      <div class="flow-step-body">
        <div class="flow-step-header">
          <button type="button" class="flow-step-collapse-btn" data-collapse-key="${collapseKey}" aria-expanded="${isCollapsed ? 'false' : 'true'}" title="${isCollapsed ? 'הרחב סעיף' : 'מזער סעיף'}">
            <span class="flow-step-collapse-chevron" aria-hidden="true"></span>
          </button>
          <div class="flow-step-title-block">
            <div class="flow-step-title-row">
              <span class="flow-step-num">${stepIndex + 1}</span>
              <span class="flow-step-name">${escapeHtml(step.stepName)}</span>
            </div>
            ${metaHTML}
            ${formatStepParams(step) ? `<div class="flow-step-target">${escapeHtml(formatStepParams(step))}</div>` : ''}
            ${step.stepDetail ? `<div class="flow-step-detail">${escapeHtml(step.stepDetail)}</div>` : ''}
            ${stepTimerHTML(step, stepIndex, { runActive, timersEnabled: stepTimersEnabled(run) })}
          </div>
          <div class="flow-step-header-actions">
            ${canActivate ? `<button type="button" class="btn btn-secondary btn-sm flow-step-activate-btn" data-step="${stepIndex}">הפעל שלב</button>` : ''}
            ${showTimingBtn ? `
              <button type="button" class="btn btn-secondary btn-sm btn-icon flow-step-timing-btn${hasTimingData ? ' has-content' : ''}" data-step="${stepIndex}" title="עריכת זמנים" aria-label="עריכת זמנים">🕐</button>` : ''}
            ${showPortionsBtn ? `
              <button type="button" class="btn btn-secondary btn-sm btn-icon flow-step-portions-btn${hasPortionsData ? ' has-content' : ''}" data-step="${stepIndex}" title="תיעוד מנות" aria-label="תיעוד מנות">${FLOW_STEP_PORTIONS_ICON}</button>` : ''}
            ${canEditFields ? `
              <button type="button" class="btn btn-secondary btn-sm btn-icon flow-step-notes-btn${hasNotes ? ' has-content' : ''}" data-step="${stepIndex}" title="הערות · תקלות · שיפור" aria-label="הערות תקלות ושיפור">📝</button>` : ''}
            ${isStepActive && runActive && !editAllMode ? `<button type="button" class="btn btn-primary btn-sm flow-step-complete-btn" data-step="${stepIndex}">✓</button>` : ''}
            ${isStepActive && runActive && editAllMode ? `<button type="button" class="btn btn-primary btn-sm flow-step-complete-btn" data-step="${stepIndex}">✓ השלם</button>` : ''}
          </div>
        </div>
        <div class="flow-step-collapse-body">
          ${prodPanel}
          ${timingPanelHTML ? `<div class="flow-step-timing-panel hidden" data-step-timing-panel="${stepIndex}">${timingPanelHTML}</div>` : ''}
          ${portionsPanelHTML ? `<div class="flow-step-portions-panel hidden" data-step-portions-panel="${stepIndex}">${portionsPanelHTML}</div>` : ''}
          ${canEditFields ? stepNotesPanelHTML(step, stepIndex, { hidden: true }) : ''}
          ${(canEditCompleted || (isDone && canEditFields)) ? `
          <div class="flow-step-actions">
            ${canEditCompleted ? `<button type="button" class="btn btn-secondary btn-sm flow-step-reopen-btn" data-step="${stepIndex}">↩ חזור</button>` : ''}
            ${isDone && canEditFields ? `<button type="button" class="btn btn-secondary btn-sm flow-step-save-btn" data-step="${stepIndex}">שמור</button>` : ''}
          </div>` : ''}
        </div>
      </div>
    </div>`;
}

function renderRunCard(run, catMap, productMap, groupMap, { listDate } = {}) {
  const statusLabel = run.status === 'active' ? 'פעיל' : 'הושלם';
  const statusClass = run.status === 'active' ? 'flow-run-active' : 'flow-run-done';
  const dateHint = listDate && run.date !== listDate ? ` · ${formatDate(run.date)}` : '';
  return `
    <div class="list-item flow-run-item flow-run-item--clickable ${statusClass}" data-run-id="${run.id}" data-run-date="${run.date}" role="button" tabindex="0" aria-label="פתח תזרים">
      <div class="list-item-info">
        <div class="list-item-name">
          ${batchPrefix(run.batchNumber)}${runTitle(run, catMap, productMap, groupMap)}
        </div>
        <div class="list-item-meta">
          <span class="flow-status-badge flow-status-badge--${run.status}">${statusLabel}</span>
          ${run.status === 'active' ? ` · שלב ${run.currentStepIndex + 1}` : ''}${openTrolleys(run).length ? ` · 🛒 עגלות פתוחות: ${openTrolleys(run).length}` : ''}${dateHint}
        </div>
      </div>
      <div class="list-item-actions">
        <button type="button" class="btn btn-primary btn-sm open-run" data-id="${run.id}" data-date="${run.date}">פתח</button>
        <button type="button" class="btn btn-danger btn-sm delete-run" data-id="${run.id}">🗑</button>
      </div>
    </div>`;
}

/** פתיחת תזרים מלחיצה על כרטיס או על כפתור «פתח» */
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

function resolveRunCatalogCategoryId(run, productMap, layout) {
  if (run.productId) {
    const p = productMap.get(run.productId);
    if (p?.categoryId) return p.categoryId;
  }
  const ids = run.categoryIds?.length
    ? run.categoryIds.map(Number).filter(Boolean)
    : (run.categoryId ? [Number(run.categoryId)] : []);
  if (ids.length) {
    const ordered = layout.allCategories
      .filter((c) => ids.includes(c.id))
      .sort(compareProductCategories);
    return ordered[0]?.id ?? ids[0];
  }
  return null;
}

function bucketRunsForCatalog(runs, layout, productMap) {
  const runsByCategory = new Map();
  const runsByGroup = new Map();
  const otherRuns = [];

  for (const run of runs) {
    if (run.scopeMode === 'group' && run.categoryGroupId) {
      const gid = Number(run.categoryGroupId);
      if (!runsByGroup.has(gid)) runsByGroup.set(gid, []);
      runsByGroup.get(gid).push(run);
      continue;
    }
    const cid = resolveRunCatalogCategoryId(run, productMap, layout);
    if (cid) {
      if (!runsByCategory.has(cid)) runsByCategory.set(cid, []);
      runsByCategory.get(cid).push(run);
    } else if (run.categoryGroupId) {
      const gid = Number(run.categoryGroupId);
      if (!runsByGroup.has(gid)) runsByGroup.set(gid, []);
      runsByGroup.get(gid).push(run);
    } else {
      otherRuns.push(run);
    }
  }

  return { runsByCategory, runsByGroup, otherRuns };
}

function renderRunsListGroupedHTML(runs, layout, catMap, productMap, groupMap, { listDate } = {}) {
  if (!runs.length) return '';
  const { runsByCategory, runsByGroup, otherRuns } = bucketRunsForCatalog(runs, layout, productMap);
  const blocks = [];

  for (const group of layout.groups) {
    for (const cat of group.categories.slice().sort(compareProductCategories)) {
      const catRuns = runsByCategory.get(cat.id) || [];
      if (!catRuns.length) continue;
      blocks.push(`
        <div class="flow-pick-category-block run-list-category-block">
          <div class="flow-pick-category-label">${escapeHtml(cat.name)}</div>
          ${catRuns.map((r) => renderRunCard(r, catMap, productMap, groupMap, { listDate })).join('')}
        </div>`);
    }
    const groupRuns = runsByGroup.get(group.id) || [];
    if (groupRuns.length) {
      blocks.push(`
        <div class="flow-pick-category-block run-list-category-block">
          <div class="flow-pick-category-label">${escapeHtml(group.name)} · כל הקבוצה</div>
          ${groupRuns.map((r) => renderRunCard(r, catMap, productMap, groupMap, { listDate })).join('')}
        </div>`);
    }
  }

  if (otherRuns.length) {
    blocks.push(`
      <div class="flow-pick-category-block run-list-category-block">
        <div class="flow-pick-category-label">אחר</div>
        ${otherRuns.map((r) => renderRunCard(r, catMap, productMap, groupMap, { listDate })).join('')}
      </div>`);
  }

  return blocks.length
    ? `<div class="run-list-grouped">${blocks.join('')}</div>`
    : runs.map((r) => renderRunCard(r, catMap, productMap, groupMap, { listDate })).join('');
}

function groupRunsByDate(runs) {
  const groups = [];
  const indexByDate = new Map();
  for (const run of runs) {
    const date = run.date || runStartDateIso(run) || '';
    if (!indexByDate.has(date)) {
      const group = { date, runs: [] };
      indexByDate.set(date, groups.length);
      groups.push(group);
    }
    groups[indexByDate.get(date)].runs.push(run);
  }
  return groups;
}

function groupRunsByFlow(runs, flowNameMap = new Map(), lookup = null) {
  const groups = [];
  const indexByFlow = new Map();
  const uniqueIds = new Set((lookup?.unique || []).map((flow) => Number(flow.id)));
  for (const run of runs) {
    let canonicalId = lookup
      ? canonicalFlowIdForRun(run, lookup)
      : (run.flowId ? Number(run.flowId) : null);
    const nameKey = productNameKey(run.flowName);
    if (canonicalId && uniqueIds.size && !uniqueIds.has(Number(canonicalId))) {
      const named = nameKey ? lookup?.byName?.get(nameKey) : null;
      if (named?.length === 1) canonicalId = named[0];
      else {
        const viaName = canonicalFlowIdForRun({ ...run, flowId: null }, lookup);
        canonicalId = viaName || null;
      }
    }
    const key = canonicalId
      ? `id:${canonicalId}`
      : (nameKey ? `n:${nameKey}` : 'none');
    if (!indexByFlow.has(key)) {
      let flowName;
      if (!canonicalId && !nameKey) {
        flowName = run.flowName || 'ללא תזרים';
      } else {
        const liveName = (canonicalId && flowNameMap.get(Number(canonicalId)))
          || [...flowNameMap.values()].find((name) => productNameKey(name) === nameKey)
          || (lookup?.unique || []).find((flow) => productNameKey(flow.name) === nameKey)?.name;
        flowName = liveName
          || (canonicalId
            ? `${run.flowName || `תזרים #${canonicalId}`} (נמחק)`
            : (run.flowName || 'ללא תזרים'));
      }
      indexByFlow.set(key, groups.length);
      groups.push({
        flowId: canonicalId,
        flowName,
        runs: [],
      });
    }
    groups[indexByFlow.get(key)].runs.push(run);
  }
  groups.sort((a, b) => {
    const da = a.runs[0]?.date || '';
    const db = b.runs[0]?.date || '';
    if (da !== db) return db.localeCompare(da);
    const fa = (lookup?.unique || []).find((f) => String(f.id) === String(a.flowId)) || { name: a.flowName };
    const fb = (lookup?.unique || []).find((f) => String(f.id) === String(b.flowId)) || { name: b.flowName };
    return compareFlowsByCatalog(fa, fb);
  });
  return groups;
}

/** אפשרויות סינון — תזרימים קיימים + תזרימים שנמחקו שעדיין יש להם תהליכים (במיוחד שהושלמו) */
function buildHistoryFlowOptions(runs = [], allFlows = [], lookup = null) {
  return uniqueHistoryFlowOptions(allFlows, runs, lookup);
}

function renderAllRunsByDateHTML(runs, layout, catMap, productMap, groupMap) {
  if (!runs.length) {
    return '<p class="form-hint" style="text-align:center;padding:12px">עדיין לא התחלת תהליכי יצור</p>';
  }
  const groups = groupRunsByDate(runs);
  return groups.map(({ date, runs: dayRuns }) => `
    <div class="flow-runs-date-group">
      <div class="flow-runs-date-label">${formatDate(date)}</div>
      ${dayRuns.map((r) => renderRunCard(r, catMap, productMap, groupMap)).join('')}
    </div>`).join('');
}

function renderAllRunsByFlowHTML(runs, layout, catMap, productMap, groupMap, flowNameMap = new Map(), lookup = null) {
  if (!runs.length) {
    return '<p class="form-hint" style="text-align:center;padding:12px">עדיין לא התחלת תהליכי יצור</p>';
  }
  const flowGroups = groupRunsByFlow(runs, flowNameMap, lookup);
  return flowGroups.map(({ flowName, runs: flowRuns }) => {
    const dateGroups = groupRunsByDate(flowRuns);
    return `
      <div class="flow-runs-flow-group">
        <div class="flow-runs-flow-label">🔄 ${escapeHtml(flowName)} <span class="flow-runs-flow-count">(${flowRuns.length})</span></div>
        ${dateGroups.map(({ date, runs: dayRuns }) => `
          <div class="flow-runs-date-group flow-runs-date-group--nested">
            <div class="flow-runs-date-label">${formatDate(date)}</div>
            ${dayRuns.map((r) => renderRunCard(r, catMap, productMap, groupMap)).join('')}
          </div>`).join('')}
      </div>`;
  }).join('');
}

const RUNS_HISTORY_MODE_KEY = 'yitzurRunsHistoryMode';
const RUNS_HISTORY_FLOW_KEY = 'yitzurRunsHistoryFlowId';
const PROCESS_LIST_MODE_KEY = 'yitzurProcessListMode';

const PROCESS_LIST_MODES = ['active', 'done', 'build'];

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
    { id: 'active', label: '▶ הפעלה' },
    { id: 'done', label: '✅ הושלמו' },
    { id: 'build', label: '🛠 בנייה ועריכה' },
    { id: 'history', label: '📋 היסטוריה' },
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

/** רשימה מצומצמת להפעלה מהירה — שורה לכל תזרים, לפי הקטגוריות הכלליות. */
function renderProductFlowQuickListHTML(flows, layout, recentRuns = []) {
  if (!flows.length) {
    return '<div class="card"><p class="form-hint" style="margin:0">אין תזרימים מוגדרים — עברו ל«בנייה ועריכה».</p></div>';
  }
  const groupOrder = (layout.groups || []).map((g) => g);
  const buckets = new Map();
  for (const flow of flows) {
    const gid = flowGroupIdForQuickList(flow, layout);
    const group = gid ? groupOrder.find((g) => idsEqual(g.id, gid)) : null;
    const key = group ? String(group.id) : 'none';
    if (!buckets.has(key)) {
      buckets.set(key, {
        key,
        label: group ? group.name : 'אחר',
        order: group ? groupOrder.indexOf(group) : Number.MAX_SAFE_INTEGER,
        flows: [],
      });
    }
    buckets.get(key).flows.push(flow);
  }
  const sorted = [...buckets.values()].sort((a, b) => a.order - b.order);
  for (const bucket of sorted) {
    bucket.flows.sort((a, b) => Number(!!b.isDefault) - Number(!!a.isDefault)
      || compareFlowsByCatalog(a, b));
  }
  const flowById = new Map(flows.map((flow) => [String(flow.id), flow]));
  const recent = [];
  for (const run of recentRuns) {
    const flow = flowById.get(String(run.flowId));
    if (flow && flow.stepCount > 0 && !recent.includes(flow)) recent.push(flow);
    if (recent.length >= 4) break;
  }
  const searchKey = (...parts) => escapeHtml(parts.filter(Boolean).join(' ').toLowerCase());
  return `
    <div class="pm-search-wrap">
      <input type="search" id="pf-quick-search" class="pm-search" placeholder="🔍 חיפוש תזרים…" autocomplete="off" enterkeyhint="search">
    </div>
    ${recent.length ? `
      <div class="pm-recent" data-pf-hide-on-search>
        <span class="pm-recent-title">לאחרונה:</span>
        ${recent.map((flow) => `<button type="button" class="pm-chip pm-chip--btn pf-quick-start" data-flow-id="${flow.id}">▶ ${escapeHtml(flow.name)}</button>`).join('')}
      </div>` : ''}
    ${sorted.map((bucket) => `
      <details class="pm-group pf-group" open>
        <summary class="pm-group-head"><span>${escapeHtml(bucket.label)}</span><span class="pm-group-count">${bucket.flows.length}</span></summary>
        <ul class="pm-rows">
          ${bucket.flows.map((flow) => `
            <li class="pm-row pm-quick-row pf-quick-row" data-search="${searchKey(flow.name, flow.targetLabel, bucket.label)}">
              <span class="pm-row-main">
                <span class="pm-row-name">${escapeHtml(flow.name)}${flow.isDefault ? ' ★' : ''}</span>
                <span class="pm-row-meta">${flow.targetLabel && flow.targetLabel !== bucket.label ? `${escapeHtml(flow.targetLabel)} · ` : ''}${flow.stepCount > 0 ? `${flow.stepCount} שלבים` : '<span class="pm-warn">אין שלבים</span>'}</span>
              </span>
              <button type="button" class="btn btn-primary btn-sm pm-start pf-quick-start" data-flow-id="${flow.id}"${flow.stepCount > 0 ? '' : ' disabled'}>▶ התחל</button>
            </li>`).join('')}
        </ul>
      </details>`).join('')}
    <p class="form-hint hidden" id="pf-no-results">אין תזרים שמתאים לחיפוש.</p>`;
}

function getRunsHistoryMode() {
  const mode = sessionStorage.getItem(RUNS_HISTORY_MODE_KEY);
  return mode === 'flow' ? 'flow' : 'date';
}

function setRunsHistoryMode(mode) {
  sessionStorage.setItem(RUNS_HISTORY_MODE_KEY, mode === 'flow' ? 'flow' : 'date');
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
      </div>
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
    prev.count += c;
    if (lineKg != null) {
      prev.hasWeight = true;
      prev.weightKg += lineKg;
    }
    if (log.fromRecipe) prev.fromRecipe = true;
    if (log.sourceRecipeId) prev.sourceRecipeId = Number(log.sourceRecipeId);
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

function collectRunStepTimingRows(run) {
  return (run?.steps || []).map((step, i) => {
    const prev = i > 0 ? run.steps[i - 1] : null;
    const wallMs = stepDurationMs(step, prev?.completedAt, run.startedAt);
    const timerMs = getStepTimerElapsedMs(step);
    return {
      index: i + 1,
      name: step.name || `שלב ${i + 1}`,
      status: step.status,
      wallMs,
      timerMs: timerMs > 0 ? timerMs : null,
    };
  });
}

function openRunPortionsQuantityModal(run) {
  const rows = collectRunPortionTypeRows(run);
  const total = rows.reduce((s, r) => s + r.count, 0);
  openModal({
    title: 'פירוט מנות — כמות',
    bodyHTML: rows.length ? `
      <ul class="flow-metrics-detail-list">
        ${rows.map((r) => `
          <li class="flow-metrics-detail-row">
            <span class="flow-metrics-detail-name">${r.fromRecipe ? '★ ' : ''}${escapeHtml(r.name)}</span>
            <span class="flow-metrics-detail-value">${formatPortionCount(r.count)} מנות</span>
          </li>`).join('')}
      </ul>
      <p class="flow-metrics-detail-total"><strong>סה״כ:</strong> ${formatPortionCount(Math.round(total * 100) / 100)} מנות</p>`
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
    const { getRecipe } = await import('../kitchen-db.js?v=707');
    const { db } = await import('../db.js?v=707');
    const blocks = [];

    for (const row of rows) {
      if (!row.count) continue;

      const { resolvePortionEntry } = await import('../kitchen-db.js?v=707');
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

function openRunStepsTimeModal(run) {
  const rows = collectRunStepTimingRows(run);
  const totalWall = rows.reduce((s, r) => s + (r.wallMs || 0), 0);
  const runDur = runDurationMs(run);
  openModal({
    title: 'פירוט זמן לפי שלב',
    bodyHTML: `
      <ul class="flow-metrics-detail-list flow-metrics-detail-list--steps">
        ${rows.map((r) => `
          <li class="flow-metrics-detail-row flow-metrics-detail-row--step">
            <div class="flow-metrics-detail-step-main">
              <span class="flow-metrics-detail-name">${r.index}. ${escapeHtml(r.name)}</span>
              <span class="form-hint">${r.status === 'completed' ? 'הושלם' : r.status === 'active' ? 'פעיל' : 'ממתין'}</span>
            </div>
            <div class="flow-metrics-detail-step-times">
              <span>משך שלב: <strong>${r.wallMs != null ? formatDuration(r.wallMs) : '—'}</strong></span>
              ${r.timerMs != null ? `<span>סטופר: <strong>${formatStopwatch(r.timerMs)}</strong></span>` : ''}
            </div>
          </li>`).join('')}
      </ul>
      <p class="flow-metrics-detail-total"><strong>סה״כ משכי שלבים:</strong> ${totalWall ? formatDuration(totalWall) : '—'}
        ${runDur != null ? ` · זמן תהליך כולל: ${formatDuration(runDur)}` : ''}</p>`,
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
      else if (kind === 'time') openRunStepsTimeModal(run);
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

async function renderRunsHistoryView(container, ctx) {
  const { layout, catMap, productMap, groupMap } = ctx;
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
  const liveFlowCount = flowOptions.filter((flow) => !flow.deleted).length;
  const optionIds = new Set(flowOptions.map((f) => Number(f.id)));

  let mode = getRunsHistoryMode();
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
  // בחירת תזרים ספציפי — תמיד לפי תאריך
  if (flowFilter) mode = 'date';

  const aliasIds = flowFilter
    ? new Set(flowIdsForCanonical(flowFilter, lookup).map(Number))
    : null;
  const filteredRuns = aliasIds
    ? allRuns.filter((r) => aliasIds.has(Number(r.flowId))
      || Number(canonicalFlowIdForRun(r, lookup)) === Number(flowFilter))
    : allRuns;

  const selectedOption = flowFilter
    ? flowOptions.find((f) => Number(f.id) === Number(flowFilter))
    : null;
  const selectedFlowName = flowFilter
    ? (selectedOption?.name
      || flowNameMap.get(Number(flowFilter))
      || filteredRuns[0]?.flowName
      || `תזרים #${flowFilter}`)
    : '';

  const listHTML = mode === 'flow'
    ? renderAllRunsByFlowHTML(filteredRuns, layout, catMap, productMap, groupMap, flowNameMap, lookup)
    : renderAllRunsByDateHTML(filteredRuns, layout, catMap, productMap, groupMap);

  const deletedNote = selectedOption?.deleted
    ? ' · תזרים שנמחק — מוצגים תהליכים שהושלמו / נשמרו בהיסטוריה'
    : '';
  const hint = flowFilter
    ? `תזרים «${selectedFlowName}» לפי תאריך — מהחדש לישן${deletedNote}`
    : (mode === 'flow'
      ? 'מקובץ לפי תזרים (כולל תזרימים שנמחקו עם תהליכים שהושלמו) · בתוך כל תזרים לפי תאריך'
      : 'כל התהליכים לפי תאריך — כולל תזרימים שהושלמו גם אם התבנית נמחקה');

  container.innerHTML = `
    <div class="card">
      <button type="button" class="btn btn-secondary btn-sm" id="back-from-runs-history">← חזרה</button>
      <h2 style="font-size:1rem;margin:12px 0 4px">היסטוריית תזרימים</h2>
      <p class="form-hint" style="margin-bottom:12px">${escapeHtml(hint)}</p>
      <div class="flow-history-toolbar">
        <div class="flow-scope-tabs flow-history-mode-tabs" role="tablist" aria-label="אופן תצוגה">
          <button type="button" class="flow-scope-tab flow-history-mode-tab${mode === 'date' ? ' active' : ''}" data-history-mode="date"${flowFilter ? ' disabled' : ''}>לפי תאריך</button>
          <button type="button" class="flow-scope-tab flow-history-mode-tab${mode === 'flow' ? ' active' : ''}" data-history-mode="flow"${flowFilter ? ' disabled' : ''}>לפי תזרים</button>
        </div>
        <div class="form-group flow-history-flow-filter" style="margin:0">
          <label for="runs-history-flow-filter">תזרים</label>
          <select id="runs-history-flow-filter">
            <option value="">כל התזרימים (${liveFlowCount})</option>
            ${flowOptions.map((f) => `
              <option value="${f.id}"${Number(flowFilter) === Number(f.id) ? ' selected' : ''}>${escapeHtml(f.name)}</option>`).join('')}
          </select>
        </div>
      </div>
    </div>

    <div class="card flow-all-runs-history">
      <div class="card-title">${flowFilter
        ? `${escapeHtml(selectedFlowName)} (${filteredRuns.length} תהליכים)`
        : `תהליכים (${filteredRuns.length}) · ${liveFlowCount} תזרימים`}</div>
      ${filteredRuns.length
    ? listHTML
    : `<p class="form-hint" style="text-align:center;padding:12px">${flowFilter ? 'אין תהליכים לתזרים זה' : 'עדיין לא התחלת תהליכי יצור'}</p>`}
    </div>`;

  document.getElementById('back-from-runs-history')?.addEventListener('click', () => {
    container.dataset.view = 'list';
    renderProcess(container);
  });

  container.querySelectorAll('.flow-history-mode-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (btn.disabled) return;
      const next = btn.dataset.historyMode;
      if (!next || next === mode) return;
      setRunsHistoryMode(next);
      renderProcess(container);
    });
  });

  document.getElementById('runs-history-flow-filter')?.addEventListener('change', (e) => {
    setRunsHistoryFlowFilter(e.target.value);
    renderProcess(container);
  });

  bindOpenRunListClicks(container);

  container.querySelectorAll('.delete-run').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      if (!confirm('למחוק את התהליך? כל רישומי הייצור שתועדו בו יימחקו.')) return;
      await deleteProductionRun(Number(btn.dataset.id));
      requestAutoBackupNow().catch(() => {});
      showToast('התהליך ורישומי הייצור נמחקו');
      renderProcess(container);
    });
  });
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

function flowChecklistPopoverHTML({
  title,
  checks,
  canManageList,
  addPlaceholder,
  addBtnLabel,
  addInputId,
  addBtnId,
  checkInputClass,
  emptyHint,
}) {
  return `
    <div class="flow-prep-popover-inner">
      <div class="flow-prep-popover-title">${title}</div>
      ${checks.length === 0
    ? `<p class="form-hint" style="margin-bottom:10px">${emptyHint}</p>`
    : `<ul class="flow-prep-checklist">
          ${checks.map((c) => `
            <li class="flow-prep-item${c.checked ? ' is-checked' : ''}">
              <label class="flow-prep-label">
                <input type="checkbox" class="${checkInputClass}" data-check-id="${c.id}" ${c.checked ? 'checked' : ''}>
                <span class="flow-prep-checkmark">${c.checked ? '✓' : ''}</span>
                <span class="flow-prep-name">${escapeHtml(c.name)}</span>
              </label>
            </li>`).join('')}
        </ul>`}
      ${canManageList ? `
        <div class="flow-prep-add-row filter-row" style="margin-top:12px">
          <input type="text" class="flow-prep-add-input" id="${addInputId}" placeholder="${escapeHtml(addPlaceholder)}">
          <button type="button" class="btn btn-secondary btn-sm" id="${addBtnId}">${escapeHtml(addBtnLabel)}</button>
        </div>` : ''}
    </div>`;
}

function flowChecklistCompactButtonHTML({ prefix, icon, ariaTitle, checks, flowLabel }) {
  if (!flowLabel) return '';
  const checkedCount = checks.filter((c) => c.checked).length;
  const total = checks.length;
  const countLabel = total ? `${checkedCount}/${total}` : '';
  return `
    <div class="flow-checklist-compact-wrap" data-checklist="${prefix}">
      <button type="button" class="btn btn-secondary btn-sm flow-checklist-btn" id="${prefix}-toggle" aria-expanded="false" title="${escapeHtml(ariaTitle)}" aria-label="${escapeHtml(ariaTitle)}${total ? ` — ${checkedCount} מתוך ${total}` : ''}">
        <span class="flow-checklist-btn-icon">${icon}</span>
        ${countLabel ? `<span class="flow-checklist-btn-count">${countLabel}</span>` : ''}
      </button>
      <div class="flow-prep-popover hidden" id="${prefix}-popover"></div>
    </div>`;
}

function updateFlowChecklistButtonLabel(btn, icon, ariaTitle, done, total) {
  if (!btn) return;
  const countLabel = total ? `${done}/${total}` : '';
  btn.innerHTML = `<span class="flow-checklist-btn-icon">${icon}</span>${countLabel ? `<span class="flow-checklist-btn-count">${countLabel}</span>` : ''}`;
  btn.title = ariaTitle;
  btn.setAttribute('aria-label', total ? `${ariaTitle} — ${done} מתוך ${total}` : ariaTitle);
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

function flowPreparationsPopoverHTML({ checks, flowLabel, canManageList }) {
  if (!flowLabel) {
    return `
      <div class="flow-prep-popover-inner">
        <p class="form-hint" style="margin:0">אין תזרים משויך — אין רשימת משימות</p>
      </div>`;
  }
  return flowChecklistPopoverHTML({
    title: `✅ משימות — ${escapeHtml(flowLabel)}`,
    checks,
    canManageList,
    addPlaceholder: 'משימה חדשה (למשל: הכנת בצק)',
    addBtnLabel: '+ הוסף לתזרים',
    addInputId: 'flow-prep-add-input',
    addBtnId: 'flow-prep-add-btn',
    checkInputClass: 'flow-prep-check',
    emptyHint: 'אין משימות בתזרים זה. הגדר ב«נהל תזרים» או הוסף למטה.',
  });
}

function flowPreparationsCompactButtonHTML({ checks, flowLabel }) {
  return flowChecklistCompactButtonHTML({
    prefix: 'flow-prep',
    icon: '✅',
    ariaTitle: 'צ׳קליסט הכנות',
    checks,
    flowLabel,
  });
}

function flowCleaningPopoverHTML({ checks, flowLabel, canManageList }) {
  if (!flowLabel) {
    return `
      <div class="flow-prep-popover-inner">
        <p class="form-hint" style="margin:0">אין תזרים משויך — אין רשימת ניקיון</p>
      </div>`;
  }
  return flowChecklistPopoverHTML({
    title: `🧹 ניקיון — ${escapeHtml(flowLabel)}`,
    checks,
    canManageList,
    addPlaceholder: 'משימת ניקיון (למשל: ניקוי משטחים)',
    addBtnLabel: '+ הוסף לתזרים',
    addInputId: 'flow-clean-add-input',
    addBtnId: 'flow-clean-add-btn',
    checkInputClass: 'flow-clean-check',
    emptyHint: 'אין משימות ניקיון בתזרים זה. הגדר ב«נהל תזרים» או הוסף למטה.',
  });
}

function flowCleaningCompactButtonHTML({ checks, flowLabel }) {
  return flowChecklistCompactButtonHTML({
    prefix: 'flow-clean',
    icon: '🧹',
    ariaTitle: 'צ׳קליסט ניקיון',
    checks,
    flowLabel,
  });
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
        stepName: step.name || `שלב ${i + 1}`,
        stepIndex: i,
        date: batch.date || '',
      });
    }
  });
  return entries;
}

function collectRunPortionSummaryRows(run) {
  const rows = [];
  (run?.steps || []).forEach((step) => {
    if (!step.tracksPortions) return;
    for (const batch of getStepPortionBatches(step)) {
      const count = Number(batch.count) || 0;
      if (!count) continue;
      rows.push({
        name: String(batch.name || 'מנה').trim() || 'מנה',
        count: Math.round(count * 100) / 100,
        fromRecipe: !!batch.fromRecipe,
        date: batch.date || '',
      });
    }
  });
  for (const log of getRunPortionLogs(run)) {
    const count = Number(log.count) || 0;
    if (!count) continue;
    rows.push({
      name: String(log.name || 'מנה').trim() || 'מנה',
      count: Math.round(count * 100) / 100,
      fromRecipe: !!log.fromRecipe,
      date: log.date || '',
    });
  }
  return rows.sort((a, b) => {
    const d = String(b.date || '').localeCompare(String(a.date || ''));
    if (d) return d;
    return a.name.localeCompare(b.name, 'he');
  });
}

function renderRunPortionsSummaryTableHTML(run) {
  const rows = collectRunPortionSummaryRows(run);
  if (!rows.length) {
    return '<p class="form-hint run-portions-summary-empty" style="margin:0">עדיין אין מנות מתועדות בתהליך</p>';
  }
  const total = rows.reduce((s, r) => s + (Number(r.count) || 0), 0);
  return `
    <div class="run-portions-summary">
      <div class="run-portions-summary-title">רשימת מנות בתהליך</div>
      <div class="run-portions-summary-table-wrap">
        <table class="run-portions-summary-table">
          <thead>
            <tr>
              <th>שם מנה</th>
              <th>כמות</th>
              <th>תאריך</th>
            </tr>
          </thead>
          <tbody>
            ${rows.map((r) => `
              <tr>
                <td class="run-portions-summary-name">${r.fromRecipe ? '<span class="flow-preset-recipe-star" title="ממתכון">★</span> ' : ''}${escapeHtml(r.name)}</td>
                <td class="run-portions-summary-qty">${formatPortionCount(r.count)}</td>
                <td class="run-portions-summary-date">${r.date ? formatDate(r.date) : '—'}</td>
              </tr>`).join('')}
          </tbody>
        </table>
      </div>
      <p class="run-portions-summary-total">סה״כ: <strong>${formatPortionCount(Math.round(total * 100) / 100)}</strong> מנות</p>
    </div>`;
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
    });
  }
  rows.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')) || (b.id || 0) - (a.id || 0));
  return rows;
}

function renderRunWasteSectionHTML(entries, productMap, categoryMap) {
  const rows = collectRunWasteRows(entries, productMap, categoryMap);
  const total = rows.reduce((s, r) => s + r.quantity, 0);
  return `
    <div class="run-waste-section">
      <p class="form-hint" style="margin-top:0">מוצרים שלא יצאו טוב ולא ניתן למכור — נרשמים בתיעוד ייצור עם סימון «פחת מוצר», ומופיעים כאן באדום כמינוס מהייצור.</p>
      ${rows.length ? `
      <div class="run-portions-summary run-waste-summary">
        <div class="run-portions-summary-title">רשימת פחת בתהליך</div>
        <div class="run-portions-summary-table-wrap run-waste-table-wrap">
          <table class="run-portions-summary-table run-waste-table">
            <thead>
              <tr>
                <th>מוצר</th>
                <th>כמות</th>
                <th>תאריך</th>
              </tr>
            </thead>
            <tbody>
              ${rows.map((r) => `
                <tr class="run-waste-row">
                  <td class="run-portions-summary-name">${escapeHtml(r.product?.name || `#${r.productId}`)}</td>
                  <td class="run-portions-summary-qty flow-waste-qty">−${r.product ? formatProductQuantity(r.product, r.quantity) : formatDecimal(r.quantity)}</td>
                  <td class="run-portions-summary-date">${r.date ? formatDate(r.date) : '—'}</td>
                </tr>`).join('')}
            </tbody>
          </table>
        </div>
        <p class="run-waste-summary-total">סה״כ פחת: <strong class="flow-waste-qty">−${formatDecimal(total)}</strong></p>
      </div>` : '<p class="form-hint run-portions-summary-empty" style="margin:0">אין פחת מתועד בתהליך — סמן «פחת מוצר» בתיעוד ייצור</p>'}
    </div>`;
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
            <span class="flow-metrics-detail-name">${escapeHtml(r.product?.name || `#${r.productId}`)}</span>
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
  const logs = getRunPortionLogs(run);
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
          ${b.inventoryIssued ? '<span class="form-hint flow-portion-inv-issued" title="נופק למלאי">מלאי ✓</span>' : ''}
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
          ${renderIngredientBatchesSummaryHTML(b.ingredientBatches)}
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
      ${renderRunPortionsSummaryTableHTML(run)}
      <div id="run-process-portion-slot"></div>
      <div class="run-portions-subsection">
        <div class="run-portions-subsection-title">➕ מנות שנוספו כאן${logs.length ? ` (${logs.length})` : ''}</div>
        <p class="form-hint" style="margin-top:0">תעד מנות מהמתכון כאן — לכל מנה ניתן לפתוח רשימה למספרי מנה על האריזה</p>
        ${portionListHTML}
        ${addFormHTML}
      </div>
      <div class="run-portions-subsection">
        <div class="run-portions-subsection-title">📋 מנות מהשלבים${stepEntries.length ? ` (${stepEntries.length})` : ''}</div>
        <p class="form-hint" style="margin-top:0">מנות שתועדו בתוך שלבי התזרים (לקריאה בלבד כאן — עריכה בשלב עצמו)</p>
        ${renderRunStepPortionsListHTML(run)}
      </div>
      <div class="run-processing-subsection">
        <div class="run-processing-subsection-title">⚙️ עיבוד חומר גלם</div>
        <p class="form-hint">חומר גלם שעבר תהליך עיבוד — משקל לפני ואחרי (ק״ג), בנפרד ממשקל מנות</p>
        ${processingListHTML}
        ${processingFormHTML}
      </div>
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
  if (container._runTimerInterval) {
    clearInterval(container._runTimerInterval);
    container._runTimerInterval = null;
  }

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
  let linkedProductsLabel = '';
  if (run.flowId) {
    const linkedRows = await getLinkedProductsForFlow(run.flowId);
    const names = linkedRows.map((row) => row.product?.name).filter(Boolean);
    if (names.length) linkedProductsLabel = names.join(', ');
  }

  const currentIndex = run.status === 'completed' ? run.steps.length : run.currentStepIndex;
  const portionPresets = run.flowId ? await getFlowPortionPresets(run.flowId) : [];
  const editAllMode = container.dataset.runEditAll === '1';
  let productionCtx = null;
  let runEntries = [];

  await ensureProductWasteCategory();
  const [products, categories] = await Promise.all([getProducts(true), getCategories()]);
  let kitchenMaterials = [];
  let kitchenSuppliers = [];
  try {
    const kitchen = await import('../kitchen-db.js?v=707');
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

  if (hasProductionSteps) {
    const flow = run.flowId ? await getFlow(run.flowId) : null;
    const scopedCategories = filterCategoriesForRun(run, categories, flow, products);
    const scopedProducts = await filterProductsForRun(run, products, categories);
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
  const prepPopoverHTML = flowPreparationsPopoverHTML({
    checks: prepChecks,
    flowLabel: prepFlowLabel,
    canManageList: run.status === 'active' && !!run.flowId,
  });
  const prepButtonHTML = flowPreparationsCompactButtonHTML({
    checks: prepChecks,
    flowLabel: prepFlowLabel,
  });
  const cleanButtonHTML = flowCleaningCompactButtonHTML({
    checks: cleaningChecks,
    flowLabel: prepFlowLabel,
  });
  const cleanPopoverHTML = flowCleaningPopoverHTML({
    checks: cleaningChecks,
    flowLabel: prepFlowLabel,
    canManageList: run.status === 'active' && !!run.flowId,
  });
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
  const trolleyCardHTML = showTopProduction && runUsesTrolleys(run, productionCtx.scopedProducts)
    ? trolleyPanelHTML(run, {
      products: productionCtx.scopedProducts,
      selectedId: container.dataset.runTrolleyProduct || '',
      canAdd: run.status === 'active' || run.status === 'completed',
    })
    : '';
  const processQuantityHTML = isProcessRun(run) ? await renderProcessEndQuantityHTML(run) : '';
  const processSummaryHTML = isProcessRun(run) ? await renderProcessScaleSummaryHTML(run) : '';
  const processRunSummary = isProcessRun(run) ? await renderProcessRunSummaryHTML(run) : '';

  container.innerHTML = `
    <div class="card flow-run-header-card">
      <div class="flow-run-header-top">
        <button type="button" class="btn btn-secondary btn-sm flow-run-back-btn" id="back-to-list">← חזרה</button>
        <div class="flow-run-header-actions">
          ${prepFlowLabel ? `
          <div class="flow-run-checklist-tools">
            ${prepButtonHTML}
            ${cleanButtonHTML}
          </div>` : ''}
          <div class="flow-run-corner-tools">
            <button type="button" class="btn btn-secondary btn-sm btn-icon flow-run-tool-btn${editAllMode ? ' is-active' : ''}" id="toggle-edit-all" title="עריכת שלבים" aria-label="עריכת שלבים">✏️</button>
            <button type="button" class="btn btn-secondary btn-sm btn-icon flow-run-tool-btn" id="sync-run-flow" title="רענן תהליך" aria-label="רענן תהליך">🔄</button>
            <button type="button" class="btn btn-secondary btn-sm btn-icon flow-run-tool-btn" id="run-label" title="מדבקה לאצווה" aria-label="מדבקה לאצווה">🏷</button>
            <button type="button" class="btn btn-secondary btn-sm btn-icon flow-run-tool-btn" id="run-qr" title="ברקוד לאצווה" aria-label="ברקוד לאצווה">🔳</button>
            ${isProcessRun(run) ? '' : '<button type="button" class="btn btn-secondary btn-sm btn-icon flow-run-tool-btn" id="run-batch-report" title="דוח אצווה ועקיבות" aria-label="דוח אצווה ועקיבות">📄</button>'}
          </div>
        </div>
      </div>
      <div class="flow-run-header-info">
        <h2 class="flow-run-title">${run.batchNumber ? `אצווה ${escapeHtml(run.batchNumber)}` : runTitle(run, catMap, productMap, groupMap)}</h2>
        <p class="flow-run-subtitle">${runTitle(run, catMap, productMap, groupMap)}${linkedProductsLabel ? ` · מוצרים משויכים: ${escapeHtml(linkedProductsLabel)}` : ''}</p>
      </div>
      <button type="button" class="flow-run-dates flow-run-dates--clickable" id="edit-run-details" aria-label="פרטי תהליך">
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
          <span class="flow-run-dates-value flow-run-duration-value">⏱ ${runDurationLabel}</span>
        </div>
        <span class="flow-run-dates-hint">📋 פרטי תהליך</span>
      </button>
      ${editAllMode ? '<p class="form-hint" style="margin-top:8px">מצב עריכה — כל השלבים שהגיעו אליהם פתוחים לעריכה</p>' : ''}
      <div class="flow-legend">
        ${isProcessRun(run) ? `
        <span class="flow-legend-item flow-legend-item--done">ירוק · סיימתי</span>
        <span class="flow-legend-item flow-legend-item--active">צהוב · השלב שלי</span>
        <span class="flow-legend-item flow-legend-item--next">אדום · לא בוצע</span>` : `
        <span class="flow-legend-item flow-legend-item--done">✓ בוצע</span>
        <span class="flow-legend-item flow-legend-item--active">● פעיל</span>
        <span class="flow-legend-item flow-legend-item--next">○ הבא</span>
        ${hasProductionSteps ? '<span class="flow-legend-item flow-legend-item--production">📦 ייצור</span>' : ''}`}
      </div>
    </div>

    ${/* בתזרים חומרים — הסיכום למעלה, מעל «הכנות» */ ''}
    ${processRunSummary ? renderCollapsibleRunCard(
    run.id,
    'metrics',
    '📊 סיכום תהליך',
    processRunSummary,
    { defaultOpen: true, className: 'flow-run-collapse--metrics' },
  ) : ''}

    ${run.flowId ? runChecklistHTML('prep', prepChecks, { flowLabel: prepFlowLabel }) : ''}

    <div id="process-material-slot"></div>

    ${trolleyCardHTML}
    ${renderFinishBatchCardHTML(run)}
    ${isProcessRun(run) ? '' : renderRunLotEntryCardHTML(run, portionPresets)}

    ${runMetrics && !isProcessRun(run) ? renderCollapsibleRunCard(
    run.id,
    'metrics',
    '📊 סיכום תהליך',
    renderFlowMetricsCard(runMetrics, productionCtx?.productMap || productMap, { title: '', interactive: true }),
    { defaultOpen: true, className: 'flow-run-collapse--metrics' },
  ) : ''}

    ${showTopProduction ? renderCollapsibleRunCard(
    run.id,
    'production',
    `📦 תיעוד ייצור${run.status === 'active' || run.status === 'completed' ? ' — זמין תמיד' : ''}`,
    topProductionHTML,
    {
      defaultOpen: false,
      id: 'flow-production-anchor',
      className: 'flow-production-always-card flow-run-collapse--production',
      hintHtml: `<p class="flow-production-always-hint">${
        run.status === 'active'
          ? 'אפשר לרשום ייצור בכל שלב בתהליך, גם לפני שמגיעים לשלב'
          : run.status === 'completed'
            ? 'אפשר להוסיף, לערוך ולמחוק רישומי ייצור גם אחרי סיום התזרים'
            : 'רשימת כל הרישומים בתהליך זה — ניתן לערוך ולמחוק'
      }</p>`,
    },
  ) : ''}

    ${isProcessRun(run) ? '' : (() => {
    const portionTypes = collectRunPortionTypeRows(run);
    const portionBadge = portionTypes.length
      ? ` (${formatPortionCount(portionTypes.reduce((s, r) => s + (Number(r.count) || 0), 0))})`
      : '';
    return renderCollapsibleRunCard(
      run.id,
      'portions',
      `🍽 מנות${portionBadge}`,
      renderRunPortionsSectionHTML(run, portionPresets, {
        canEdit: run.status === 'active' || run.status === 'completed',
        materials: kitchenMaterials,
        suppliers: kitchenSuppliers,
      }),
      {
        defaultOpen: false,
        className: 'flow-run-collapse--portions',
      },
    );
  })()}

    ${isProcessRun(run) ? '' : (() => {
    const wasteRows = collectRunWasteRows(runEntries, productMap, categoryById);
    const wasteTotal = wasteRows.reduce((s, r) => s + r.quantity, 0);
    const wasteBadge = wasteTotal > 0 ? ` (−${formatDecimal(wasteTotal)})` : '';
    return renderCollapsibleRunCard(
      run.id,
      'waste',
      `🔻 פחת מוצר${wasteBadge}`,
      renderRunWasteSectionHTML(runEntries, productMap, categoryById),
      {
        defaultOpen: wasteTotal > 0,
        className: 'flow-run-collapse--waste',
      },
    );
  })()}

    ${renderCollapsibleRunCard(
    run.id,
    'time',
    '⏱ זמן',
    renderRunTimeSectionHTML(run),
    {
      defaultOpen: false,
      className: 'flow-run-collapse--time',
    },
  )}

    ${(() => {
    const incompleteCount = run.steps.filter((s) => s.status !== 'completed').length;
    const allStepsDone = run.steps.length > 0 && incompleteCount === 0;
    const showFinishRun = run.status === 'active' && allStepsDone;
    const showCompleteAll = run.status === 'active' && incompleteCount > 0;
    const stepsDefaultOpen = run.status === 'active' && (incompleteCount > 0 || showFinishRun);
    return `${showFinishRun ? `
    <div class="card flow-finish-run-card">
      <p class="form-hint">כל השלבים הושלמו — לחץ לסיום התזרים.</p>
      <button type="button" class="btn btn-primary" id="finish-active-run" style="width:100%">✓ סיים תזרים</button>
    </div>` : ''}
    ${renderCollapsibleRunCard(
    run.id,
    'steps',
    `${isProcessRun(run) ? '📋 שלבי עבודה' : '📋 שלבי התזרים'} (${run.steps.length}${incompleteCount && run.status === 'active' ? ` · ${incompleteCount} נותרו` : ''})`,
    `${showCompleteAll ? `
      <div class="flow-steps-bulk-actions">
        <button type="button" class="btn flow-complete-all-btn" id="complete-all-steps" title="סיים את כל השלבים" aria-label="סיים את כל השלבים">
          <span class="flow-complete-all-check" aria-hidden="true">✓</span>
          <span>סיים את כל השלבים</span>
        </button>
      </div>` : ''}
    <div class="flow-timeline${editAllMode ? ' flow-timeline--edit-all' : ''}">
      ${run.steps.map((step, i) => renderTimelineStep(step, i, currentIndex, run.steps.length, portionPresets, run.status, editAllMode, run, productionCtx, productionStepIdx)).join('')}
    </div>`,
    {
      defaultOpen: stepsDefaultOpen,
      className: 'flow-run-collapse--steps',
    },
    )}`;
  })()}

    ${processQuantityHTML}

    ${editAllMode ? `
      <div class="card">
        <button type="button" class="btn btn-primary" id="save-all-steps" style="width:100%">שמור את כל השינויים</button>
      </div>` : ''}

    ${run.status === 'completed'
      ? `<div class="card"><p class="flow-complete-msg">✓ התהליך הושלם${run.batchNumber ? ` · אצווה ${escapeHtml(run.batchNumber)}` : ''}</p></div>`
      : ''}

    ${processSummaryHTML}
    ${run.flowId ? runChecklistHTML('clean', cleaningChecks, { flowLabel: prepFlowLabel }) : ''}

    <div class="card flow-run-delete-footer">
      <button type="button" class="btn btn-danger btn-sm" id="delete-run-footer" style="width:100%">🗑 מחק תהליך (כולל רישומי ייצור)</button>
    </div>`;

  // הצ׳קליסטים פתוחים בדף — הכפתורים למעלה רק קופצים אליהם
  void prepPopoverHTML; void cleanPopoverHTML;
  for (const [prefix, kind] of [['flow-prep', 'prep'], ['flow-clean', 'clean']]) {
    document.getElementById(`${prefix}-toggle`)?.addEventListener('click', (e) => {
      e.stopPropagation();
      const box = document.getElementById(`run-checklist-${kind}`);
      if (!box) return;
      box.open = true;
      box.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }
  bindRunChecklists(container, {
    onChange: ({ kind, done, total }) => {
      updateFlowChecklistButtonLabel(
        document.getElementById(kind === 'prep' ? 'flow-prep-toggle' : 'flow-clean-toggle'),
        kind === 'prep' ? '✅' : '🧹',
        kind === 'prep' ? 'צ׳קליסט הכנות' : 'צ׳קליסט ניקיון',
        done,
        total,
      );
    },
  });
  bindRunCollapse(container, run.id);

  document.getElementById('toggle-edit-all')?.addEventListener('click', () => {
    container.dataset.runEditAll = editAllMode ? '' : '1';
    container.dataset.runId = String(run.id);
    container.dataset.view = 'run';
    renderProcess(container);
  });

  document.getElementById('edit-run-details')?.addEventListener('click', () => {
    openRunDetailsModal(container, run, ctx);
  });

  document.getElementById('edit-run-time')?.addEventListener('click', () => {
    openRunDetailsModal(container, run, ctx, { focusTime: true });
  });

  document.getElementById('toggle-step-timers')?.addEventListener('change', async (e) => {
    const enable = !!e.target.checked;
    if (!enable && !confirm('לכבות את תיעוד זמני השלבים?\nהסטופרים והזמנים של השלבים יימחקו — יישארו רק תאריך/שעת התחלה וסיום של התזרים כולו.')) {
      e.target.checked = true;
      return;
    }
    try {
      await setRunStepTimersEnabled(run.id, enable);
      requestAutoBackupNow().catch(() => {});
      showToast(enable ? 'זמני שלבים הופעלו ✓' : 'זמני שלבים כובו ✓');
      container.dataset.runId = String(run.id);
      container.dataset.view = 'run';
      renderProcess(container);
    } catch (err) {
      showToast(err.message || 'שגיאה');
    }
  });

  async function finishRunBulk({ confirmMessage, successMessage }) {
    if (!confirm(confirmMessage)) return;
    try {
      await completeAllRunSteps(run.id);
      await autoWeightIfProcessDone(run.id);
      requestAutoBackupNow().catch(() => {});
      showToast(successMessage);
      container.dataset.runId = String(run.id);
      container.dataset.view = 'run';
      renderProcess(container);
      offerProcessStockIssue(run.id, { auto: true, onDone: () => renderProcess(container) });
    } catch (err) {
      showToast(err.message || 'שגיאה');
    }
  }

  document.getElementById('complete-all-steps')?.addEventListener('click', () => {
    finishRunBulk({
      confirmMessage: 'לסיים את כל השלבים כעת?\nהתזרים יושלם ותירשם שעת סיום.',
      successMessage: 'כל השלבים הושלמו ✓',
    });
  });

  document.getElementById('finish-active-run')?.addEventListener('click', () => {
    finishRunBulk({
      confirmMessage: 'לסיים את התזרים כעת?\nתירשם שעת סיום.',
      successMessage: 'התזרים הושלם ✓',
    });
  });

  document.getElementById('sync-run-flow')?.addEventListener('click', async () => {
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
  });

  document.getElementById('delete-run-footer')?.addEventListener('click', () => {
    confirmDeleteRun(container, run);
  });

  document.getElementById('save-all-steps')?.addEventListener('click', async () => {
    const reachableIndexes = run.steps
      .map((step, i) => ({ step, i }))
      .filter(({ step, i }) => {
        const visual = stepVisualState(i, currentIndex, run.steps.length, step.status, { undoneIsRed: isProcessRun(run) });
        return visual === 'active' || visual === 'done';
      })
      .map(({ i }) => i);
    try {
      for (const stepIndex of reachableIndexes) {
        await updateRunStepFields(run.id, stepIndex, readStepInlineFields(stepIndex));
      }
      requestAutoBackupNow().catch(() => {});
      showToast('כל השינויים נשמרו ✓');
      container.dataset.runId = String(run.id);
      container.dataset.view = 'run';
      renderProcess(container);
    } catch (err) {
      showToast(err.message || 'שגיאה');
    }
  });

  document.getElementById('run-label')?.addEventListener('click', () => {
    const listProducts = isProcessRun(run) ? [] : mergeRunListProducts(
      productionCtx?.scopedProducts || (run.productId && productMap.get(run.productId) ? [productMap.get(run.productId)] : []),
      runEntries,
      productMap,
    ).filter((p) => !isProductWasteCategory(categories.find((c) => Number(c.id) === Number(p.categoryId))));
    openRunLabelModal(run, listProducts, runEntries).catch((err) => showToast(err.message || 'שגיאה'));
  });
  document.getElementById('run-qr')?.addEventListener('click', () => {
    openRunQrModal(run).catch((err) => showToast(err.message || 'שגיאה'));
  });
  document.getElementById('run-finish-batch')?.addEventListener('click', () => {
    openFinishBatchModal(run, runEntries, productMap, () => {
      container.dataset.runId = String(run.id);
      container.dataset.view = 'run';
      renderProcess(container);
    });
  });
  container.querySelector('.run-finish-goto-qty')?.addEventListener('click', () => {
    const input = document.getElementById('pm-end-output');
    input?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    input?.focus();
  });
  document.getElementById('run-batch-report')?.addEventListener('click', async () => {
    const { openBatchReport } = await import('./trace-report.js?v=707');
    openBatchReport(run.id);
  });
  // כפתור הניווט התחתון לפי סוג האצווה (גם כשנפתחה מהבית / ממעקב אצוות)
  setMaterialMode(isProcessRun(run) ? 'materials' : 'products');
  document.querySelectorAll('.bottom-nav .nav-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.screen === (isProcessRun(run) ? 'materials' : 'process'));
  });
  document.getElementById('back-to-list')?.addEventListener('click', async () => {
    container.dataset.view = 'list';
    delete container.dataset.runId;
    const { navigate } = await import('../app.js?v=707');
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

  const processSlot = document.getElementById('process-material-slot');
  if (processSlot) {
    renderProcessSlotHTML(run).then((html) => {
      if (!processSlot.isConnected) return;
      processSlot.innerHTML = html;
      bindProcessSlot(container, run, () => renderProcess(container));
    }).catch((err) => console.warn('process material slot', err));
  }

  container.querySelectorAll('.flow-prep-check').forEach((input) => {
    input.addEventListener('change', async () => {
      const checkId = Number(input.dataset.checkId);
      try {
        await setRunPreparationChecked(checkId, input.checked);
        requestAutoBackupNow().catch(() => {});
        const item = input.closest('.flow-prep-item');
        const mark = item?.querySelector('.flow-prep-checkmark');
        if (item) item.classList.toggle('is-checked', input.checked);
        if (mark) mark.textContent = input.checked ? '✓' : '';
        const all = container.querySelectorAll('.flow-prep-check');
        const done = [...all].filter((el) => el.checked).length;
        updateFlowChecklistButtonLabel(
          document.getElementById('flow-prep-toggle'),
          '✅',
          'צ׳קליסט משימות',
          done,
          all.length,
        );
      } catch (err) {
        input.checked = !input.checked;
        showToast(err.message || 'שגיאה');
      }
    });
  });

  container.querySelectorAll('.flow-clean-check').forEach((input) => {
    input.addEventListener('change', async () => {
      const checkId = Number(input.dataset.checkId);
      try {
        await setRunCleaningChecked(checkId, input.checked);
        requestAutoBackupNow().catch(() => {});
        const item = input.closest('.flow-prep-item');
        const mark = item?.querySelector('.flow-prep-checkmark');
        if (item) item.classList.toggle('is-checked', input.checked);
        if (mark) mark.textContent = input.checked ? '✓' : '';
        const all = container.querySelectorAll('.flow-clean-check');
        const done = [...all].filter((el) => el.checked).length;
        updateFlowChecklistButtonLabel(
          document.getElementById('flow-clean-toggle'),
          '🧹',
          'צ׳קליסט ניקיון',
          done,
          all.length,
        );
      } catch (err) {
        input.checked = !input.checked;
        showToast(err.message || 'שגיאה');
      }
    });
  });

  document.getElementById('flow-prep-add-btn')?.addEventListener('click', async () => {
    const input = document.getElementById('flow-prep-add-input');
    const name = input?.value?.trim();
    if (!name) return showToast('הזן שם משימה');
    try {
      await addRunPreparationFromFlow(run.flowId, name, run.id);
      requestAutoBackupNow().catch(() => {});
      showToast('משימה נוספה ✓');
      container.dataset.runId = String(run.id);
      container.dataset.view = 'run';
      renderProcess(container);
    } catch (err) {
      showToast(err.message || 'שגיאה');
    }
  });

  document.getElementById('flow-prep-add-input')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      document.getElementById('flow-prep-add-btn')?.click();
    }
  });

  document.getElementById('flow-clean-add-btn')?.addEventListener('click', async () => {
    const input = document.getElementById('flow-clean-add-input');
    const name = input?.value?.trim();
    if (!name) return showToast('הזן משימת ניקיון');
    try {
      await addRunCleaningTaskFromFlow(run.flowId, name, run.id);
      requestAutoBackupNow().catch(() => {});
      showToast('משימת ניקיון נוספה ✓');
      container.dataset.runId = String(run.id);
      container.dataset.view = 'run';
      renderProcess(container);
    } catch (err) {
      showToast(err.message || 'שגיאה');
    }
  });

  document.getElementById('flow-clean-add-input')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      document.getElementById('flow-clean-add-btn')?.click();
    }
  });

  container.querySelectorAll('.flow-step-complete-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const stepIndex = Number(btn.dataset.step);
      try {
        await completeRunStep(run.id, stepIndex, readStepInlineFields(stepIndex));
        await autoWeightIfProcessDone(run.id);
        requestAutoBackupNow().catch(() => {});
        showToast('שלב הושלם ✓');
        container.dataset.runId = String(run.id);
        container.dataset.view = 'run';
        renderProcess(container);
        offerProcessStockIssue(run.id, { auto: true, onDone: () => renderProcess(container) });
      } catch (err) {
        showToast(err.message || 'שגיאה');
      }
    });
  });

  container.querySelectorAll('.flow-step-activate-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const stepIndex = Number(btn.dataset.step);
      try {
        await activateRunStep(run.id, stepIndex);
        requestAutoBackupNow().catch(() => {});
        showToast('השלב הופעל ✓');
        container.dataset.runId = String(run.id);
        container.dataset.view = 'run';
        renderProcess(container);
      } catch (err) {
        showToast(err.message || 'שגיאה');
      }
    });
  });

  container.querySelectorAll('.flow-step-timer-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const stepIndex = Number(btn.dataset.step);
      const action = btn.dataset.timerAction;
      if (action === 'reset' && !confirm('לאפס את הסטופר לשלב זה?')) return;
      try {
        await setStepTimerAction(run.id, stepIndex, action);
        container.dataset.runId = String(run.id);
        container.dataset.view = 'run';
        renderProcess(container);
      } catch (err) {
        showToast(err.message || 'שגיאה');
      }
    });
  });

  const hasRunningTimer = run.steps.some((s) => s.timerState === 'running');
  if (hasRunningTimer) {
    container._runTimerInterval = setInterval(() => {
      container.querySelectorAll('[data-step-timer-display]').forEach((el) => {
        const stepIndex = Number(el.dataset.stepTimerDisplay);
        const step = run.steps[stepIndex];
        if (!step || step.timerState !== 'running') return;
        el.textContent = formatStopwatch(getStepTimerElapsedMs(step));
      });
      container.querySelectorAll('.flow-step-meta-item--timer').forEach((el) => {
        const row = el.closest('.flow-step');
        const stepIndex = Number(row?.dataset.stepIndex);
        const step = run.steps[stepIndex];
        if (!step || step.timerState !== 'running') return;
        el.textContent = `⏱ ${formatStopwatch(getStepTimerElapsedMs(step))}`;
      });
    }, 1000);
  }

  container.querySelectorAll('.flow-step-reopen-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const stepIndex = Number(btn.dataset.step);
      if (!confirm('לחזור לשלב זה? השלבים שאחריו יסומנו כממתינים (הנתונים נשמרים).')) return;
      try {
        await reopenRunStep(run.id, stepIndex);
        requestAutoBackupNow().catch(() => {});
        showToast('חזרת לשלב ✓');
        container.dataset.runId = String(run.id);
        container.dataset.view = 'run';
        delete container.dataset.runEditAll;
        renderProcess(container);
      } catch (err) {
        showToast(err.message || 'שגיאה');
      }
    });
  });

  function expandFlowStepIfCollapsed(stepEl) {
    if (!stepEl?.classList.contains('is-collapsed')) return;
    stepEl.classList.remove('is-collapsed');
    const collapseBtn = stepEl.querySelector('.flow-step-collapse-btn');
    if (collapseBtn) {
      collapseBtn.setAttribute('aria-expanded', 'true');
      collapseBtn.title = 'מזער סעיף';
      const key = collapseBtn.dataset.collapseKey;
      if (key) setRunSectionOpen(run.id, key, true);
    }
  }

  function bindFlowStepPanelToggle(btn, panelSelector, { onOpen } = {}) {
    btn.addEventListener('click', () => {
      const stepIndex = Number(btn.dataset.step);
      const stepEl = btn.closest('.flow-step');
      expandFlowStepIfCollapsed(stepEl);
      const panel = container.querySelector(`${panelSelector}="${stepIndex}"]`);
      if (!panel) return;
      const opening = panel.classList.contains('hidden');
      panel.classList.toggle('hidden');
      btn.classList.toggle('is-open', opening);
      if (opening) onOpen?.(panel);
    });
  }

  container.querySelectorAll('.flow-step-timing-btn').forEach((btn) => {
    bindFlowStepPanelToggle(btn, '[data-step-timing-panel');
  });

  container.querySelectorAll('.flow-step-portions-btn').forEach((btn) => {
    bindFlowStepPanelToggle(btn, '[data-step-portions-panel', {
      onOpen: (panel) => panel.querySelector('.flow-portion-add-count')?.focus(),
    });
  });

  container.querySelectorAll('.flow-step-notes-btn').forEach((btn) => {
    bindFlowStepPanelToggle(btn, '[data-step-notes', {
      onOpen: (panel) => panel.querySelector('textarea')?.focus(),
    });
  });

  container.querySelectorAll('.flow-step-time-now').forEach((btn) => {
    btn.addEventListener('click', () => {
      const stepIndex = Number(btn.dataset.step);
      const kind = btn.dataset.kind;
      const now = new Date();
      const dateVal = todayISO();
      const timeVal = isoToTimeInput(new Date());
      if (kind === 'start') {
        const d = document.getElementById(`step-${stepIndex}-started-date`);
        const t = document.getElementById(`step-${stepIndex}-started-time`);
        if (d) d.value = dateVal;
        if (t) t.value = timeVal;
      } else {
        const d = document.getElementById(`step-${stepIndex}-completed-date`);
        const t = document.getElementById(`step-${stepIndex}-completed-time`);
        if (d) d.value = dateVal;
        if (t) t.value = timeVal;
      }
    });
  });

  container.querySelectorAll('.flow-step-edit-toggle').forEach((btn) => {
    btn.addEventListener('click', () => {
      const stepIndex = Number(btn.dataset.step);
      const panel = container.querySelector(`[data-step-notes="${stepIndex}"]`);
      if (!panel) return;
      const opening = panel.classList.contains('hidden');
      panel.classList.toggle('hidden');
      btn.textContent = opening ? 'סגור' : '✏️ ערוך';
    });
  });

  async function saveStepInlineFields(stepIndex) {
    await updateRunStepFields(run.id, stepIndex, readStepInlineFields(stepIndex));
    requestAutoBackupNow().catch(() => {});
    showToast('נשמר ✓');
    container.dataset.runId = String(run.id);
    container.dataset.view = 'run';
    renderProcess(container);
  }

  container.querySelectorAll('.flow-step-save-btn, .flow-step-notes-save-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const stepIndex = Number(btn.dataset.step);
      try {
        await saveStepInlineFields(stepIndex);
      } catch (err) {
        showToast(err.message || 'שגיאה');
      }
    });
  });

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
        const { batchIndex, entry } = await addRunStepPortionBatch(run.id, stepIndex, { presetId, count, date });
        requestAutoBackupNow().catch(() => {});
        showToast('מנות נוספו ✓');
        await offerInventoryIssueForPortion(run, entry, { stepIndex, batchIndex });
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
          const updatedRun = await getProductionRun(run.id);
          const updated = getStepPortionBatches(updatedRun.steps[stepIndex])[batchIndex];
          await resyncInventoryIssueForPortion(updatedRun, updated, { stepIndex, batchIndex });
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
    btn.addEventListener('click', async () => {
      const stepIndex = Number(btn.dataset.step);
      const batchIndex = Number(btn.dataset.batch);
      if (!confirm('להסיר רשומת מנות זו?')) return;
      try {
        const step = run.steps[stepIndex];
        const prev = getStepPortionBatches(step)[batchIndex];
        await reverseInventoryIssueForPortion(run, prev);
        await deleteRunStepPortionBatch(run.id, stepIndex, batchIndex);
        requestAutoBackupNow().catch(() => {});
        showToast('הוסר ✓');
        container.dataset.runId = String(run.id);
        container.dataset.view = 'run';
        renderProcess(container);
      } catch (err) {
        showToast(err.message || 'שגיאה');
      }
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
      const { logId, entry } = await addRunPortionLog(run.id, {
        presetId: document.getElementById('run-portion-add-preset')?.value || null,
        count: document.getElementById('run-portion-add-count')?.value,
        date: document.getElementById('run-portion-add-date')?.value,
      });
      requestAutoBackupNow().catch(() => {});
      showToast('מנה נוספה ✓');
      await offerInventoryIssueForPortion(run, entry, { logId });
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
          const updatedRun = await getProductionRun(run.id);
          const updated = getRunPortionLogs(updatedRun).find((l) => Number(l.id) === Number(input.dataset.logId));
          await resyncInventoryIssueForPortion(updatedRun, updated, { logId: input.dataset.logId });
        }
      } catch (err) {
        showToast(err.message || 'שגיאה');
      }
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
    btn.addEventListener('click', async () => {
      if (!confirm('להסיר מנה זו?')) return;
      try {
        const prev = getRunPortionLogs(run).find((l) => Number(l.id) === Number(btn.dataset.logId));
        await reverseInventoryIssueForPortion(run, prev);
        await deleteRunPortionLog(run.id, btn.dataset.logId);
        requestAutoBackupNow().catch(() => {});
        showToast('הוסר ✓');
        refreshRunView();
      } catch (err) {
        showToast(err.message || 'שגיאה');
      }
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
    btn.addEventListener('click', async () => {
      if (!confirm('להסיר רשומת עיבוד?')) return;
      try {
        await deleteRunMaterialProcessingLog(run.id, btn.dataset.procId);
        requestAutoBackupNow().catch(() => {});
        showToast('הוסר ✓');
        refreshRunView();
      } catch (err) {
        showToast(err.message || 'שגיאה');
      }
    });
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
}

function bindRunProductionPanels(container, run, productionCtx) {
  if (!productionCtx) return;
  const { productMap, scopedCategories } = productionCtx;

  bindTrolleyPanel(container, run, {
    products: trolleyProducts(productionCtx.scopedProducts),
    entries: productionCtx.runEntries,
    onSelect: (id) => { container.dataset.runTrolleyProduct = id; },
    rerender: () => {
      container.dataset.runId = String(run.id);
      container.dataset.view = 'run';
      renderProcess(container);
    },
  });

  container.querySelectorAll('.flow-prod-date').forEach((input) => {
    input.addEventListener('change', (e) => {
      container.dataset.runProdDate = e.target.value;
      container.dataset.runProdDateRunId = String(run.id);
      container.dataset.runId = String(run.id);
      container.dataset.view = 'run';
      renderProcess(container);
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
      const fromTrolleys = isWaste ? null : productionCtx.runEntries
        .find((entry) => entry.date === date && String(entry.productId) === String(productId) && entry.trolleyIds?.length);
      if (fromTrolleys && !confirm(`ביום הזה כבר נרשמו ${Number(fromTrolleys.quantity).toLocaleString('he-IL')} יח׳ בעגלות. להוסיף עליהן עוד ${quantity}?`)) return;
      try {
        await addRunStepProductionEntry(run.id, stepIndex, { date, productId, quantity, isWaste });
        requestAutoBackupNow().catch(() => {});
        showToast(isWaste ? 'פחת נרשם ✓' : 'ייצור נרשם ✓');
        container.dataset.runProdDate = date;
        container.dataset.runProdDateRunId = String(run.id);
        container.dataset.runId = String(run.id);
        container.dataset.view = 'run';
        const qtyInput = panel.querySelector('.flow-prod-qty');
        if (qtyInput) qtyInput.value = '';
        renderProcess(container);
      } catch (err) {
        showToast(err.message || 'שגיאה');
      }
    });
  });

  container.querySelectorAll('.flow-prod-del').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const stepIndex = Number(btn.dataset.step);
      const entryId = Number(btn.dataset.id);
      if (!confirm('למחוק את הרישום?')) return;
      try {
        await removeRunStepProductionEntry(run.id, stepIndex, entryId);
        requestAutoBackupNow().catch(() => {});
        showToast('נמחק');
        container.dataset.runId = String(run.id);
        container.dataset.view = 'run';
        renderProcess(container);
      } catch (err) {
        showToast(err.message || 'שגיאה');
      }
    });
  });

  container.querySelectorAll('.flow-prod-edit').forEach((btn) => {
    btn.addEventListener('click', () => {
      const entryId = Number(btn.dataset.id);
      const entry = productionCtx.runEntries.find((e) => e.id === entryId);
      if (!entry) return;
      const p = productMap.get(entry.productId);
      const isKg = productRecordUsesKg(p);
      openModal({
        title: 'עריכת רישום ייצור',
        bodyHTML: `
          <div class="form-group">
            <label>מוצר</label>
            <input type="text" value="${escapeHtml(p?.name || '')}" disabled>
          </div>
          <div class="form-group">
            <label for="flow-edit-qty">${isKg ? 'משקל (ק"ג)' : 'כמות (יח\')'}</label>
            <input type="number" id="flow-edit-qty" min="${isKg ? '0.001' : '1'}" step="${isKg ? '0.001' : '1'}" value="${formatDecimal(entry.quantity)}">
          </div>
          <label class="checkbox-row flow-prod-waste-row">
            <input type="checkbox" id="flow-edit-waste"${isWasteProductionEntry(entry, p) ? ' checked' : ''}>
            <span>פחת מוצר — לא למכירה</span>
          </label>`,
        footerHTML: `
          <button class="btn btn-secondary modal-cancel">ביטול</button>
          <button class="btn btn-primary" id="flow-edit-save">שמור</button>`,
      });
      document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);
      document.getElementById('flow-edit-save')?.addEventListener('click', async () => {
        try {
          await updateProductionEntry(entryId, {
            quantity: document.getElementById('flow-edit-qty').value,
            isWaste: !!document.getElementById('flow-edit-waste')?.checked,
          });
          closeModal();
          showToast('עודכן ✓');
          container.dataset.runId = String(run.id);
          container.dataset.view = 'run';
          renderProcess(container);
        } catch (err) {
          showToast(err.message || 'שגיאה');
        }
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


async function renderManageView(container, ctx) {
  const manageTarget = container.dataset.manageTarget || 'group';
  const groupId = container.dataset.manageGroup || '';
  const categoryId = container.dataset.manageCategory || '';
  const { layout, groups } = ctx;

  const groupCategories = groupId
    ? layout.allCategories.filter((c) => idsEqual(c.groupId, groupId))
    : layout.allCategories;

  const isGroupTarget = manageTarget === 'group';
  const activeGroupId = isGroupTarget ? groupId : '';
  const activeCategoryId = !isGroupTarget ? categoryId : '';
  const targetReady = isGroupTarget ? !!activeGroupId : !!activeCategoryId;

  const allFlows = await getAllFlowsOverview();
  const targetFlowsOverview = targetReady
    ? filterFlowsForManageTarget(allFlows, layout, {
      isGroupTarget,
      groupId,
      categoryId: activeCategoryId,
    })
    : [];

  let activeFlowId = container.dataset.manageFlowId || '';
  if (targetReady && targetFlowsOverview.length) {
    const flowExists = targetFlowsOverview.some((f) => String(f.id) === String(activeFlowId));
    if (!flowExists) {
      const defaultFlow = targetFlowsOverview.find((f) => f.isDefault) || targetFlowsOverview[0];
      activeFlowId = String(defaultFlow.id);
      container.dataset.manageFlowId = activeFlowId;
    }
  } else if (targetReady) {
    activeFlowId = '';
    container.dataset.manageFlowId = '';
  } else {
    activeFlowId = '';
    container.dataset.manageFlowId = '';
  }

  const activeFlow = targetFlowsOverview.find((f) => String(f.id) === String(activeFlowId)) || null;
  const portionManageGroupId = container.dataset.managePortionGroup || '';
  const portionGroupName = portionManageGroupId
    ? (groups.find((g) => String(g.id) === String(portionManageGroupId))?.name || '')
    : '';
  if (activeFlow) {
    await ensureFlowProductionStep(activeFlow.id);
  }
  // ניקוי חד-פעמי לסשן: כפילויות צ׳קליסט שנצברו מסנכרון ישן
  if (!container.dataset.checklistRepairDone) {
    try {
      const repaired = await repairLocalChecklistDuplicates();
      container.dataset.checklistRepairDone = '1';
      if (repaired.removedTasks || repaired.removedLinks) {
        showToast(`נוקו כפילויות בצ׳קליסט (${(repaired.removedTasks || 0) + (repaired.removedLinks || 0)})`);
      }
    } catch (err) {
      console.warn('checklist repair failed', err);
      container.dataset.checklistRepairDone = '1';
    }
  }
  const [steps, flowPreps, flowCleaningTasks, availableChecklistTasks, portionPresets, linkedProducts, candidateProducts] = await Promise.all([
    activeFlow ? getFlowStepsForFlow(activeFlow.id) : Promise.resolve([]),
    activeFlow ? getFlowPreparations(activeFlow.id, { pruneDuplicates: true }) : Promise.resolve([]),
    activeFlow ? getFlowCleaningTasks(activeFlow.id) : Promise.resolve([]),
    activeFlow ? getAvailableChecklistTasksForFlow(activeFlow.id) : Promise.resolve([]),
    portionManageGroupId ? getGroupPortionPresets(portionManageGroupId) : Promise.resolve([]),
    activeFlow ? getLinkedProductsForFlow(activeFlow.id) : Promise.resolve([]),
    activeFlow ? getCandidateProductsForFlow(activeFlow.id) : Promise.resolve([]),
  ]);

  const linkedProductIds = new Set(linkedProducts.map((row) => row.product.id));
  const flowProductsHTML = activeFlow && candidateProducts.length
    ? `<div class="flow-prep-manage-card flow-linked-products-card">
          <div class="card-title" style="margin-bottom:6px">📦 מוצרים משויכים · ${escapeHtml(activeFlow.name)}</div>
          <p class="form-hint" style="margin-bottom:10px">מוצרים שיופיעו בתזרים זה ובתיעוד ייצור — גם מקטגוריות אחרות</p>
          <div class="product-flow-links-list flow-product-links-list">
            ${candidateProducts.map((p) => `
              <label class="product-flow-link-item">
                <input type="checkbox" class="flow-product-link-cb" value="${p.id}" ${linkedProductIds.has(p.id) ? 'checked' : ''}>
                <span class="product-flow-link-name">${escapeHtml(p.name)}</span>
              </label>`).join('')}
          </div>
          <button type="button" class="btn btn-primary btn-sm" id="save-flow-product-links" style="margin-top:10px">שמור שיוך מוצרים</button>
        </div>`
    : '';

  const managePickOptions = {
    pickExtraClass: '',
    showTargetMeta: true,
    requireSteps: false,
  };
  const targetFlowListHTML = targetFlowsOverview.length
    ? renderFlowPickListHTML(targetFlowsOverview, activeFlowId, layout, {
      ...managePickOptions,
      scopeGroupId: isGroupTarget ? groupId : null,
      restrictCategoryId: !isGroupTarget ? categoryId : null,
      emptyMessage: 'אין תזרימים — צור תזרים חדש',
    })
    : '<p class="form-hint">אין תזרימים — לחץ «+ תזרים חדש»</p>';
  const allFlowsListHTML = allFlows.length
    ? renderFlowPickListHTML(allFlows, activeFlowId, layout, managePickOptions)
    : '';

  container.innerHTML = `
    <div class="card">
      <button type="button" class="btn btn-secondary btn-sm" id="back-from-manage">← חזרה</button>
      <h2 style="font-size:1rem;margin:12px 0 8px">הגדרת תזרימי יצור</h2>
      <p class="form-hint" style="margin-bottom:12px">צור כמה תזרימים עם שמות שונים לאותה קטגוריה — לדוגמה: עוגות גדולות, עוגות אישיות.</p>

      <div class="form-group">
        <label>סוג תזרים</label>
        <div class="flow-scope-tabs">
          <button type="button" class="flow-scope-tab manage-target-tab${isGroupTarget ? ' active' : ''}" data-target="group">קטגוריה כללית</button>
          <button type="button" class="flow-scope-tab manage-target-tab${!isGroupTarget ? ' active' : ''}" data-target="category">קטגוריה בודדת</button>
        </div>
      </div>

      <div class="form-group">
        <label for="manage-group">קטגוריה כללית</label>
        <select id="manage-group">
          <option value="">בחר קטגוריה כללית...</option>
          ${groups.map((g) => `<option value="${g.id}" ${String(g.id) === String(groupId) ? 'selected' : ''}>${escapeHtml(g.name)}</option>`).join('')}
        </select>
      </div>

      ${!isGroupTarget ? `
        <div class="form-group">
          <label for="manage-category">קטגוריה</label>
          <select id="manage-category" ${!groupId ? 'disabled' : ''}>
            <option value="">${groupId ? 'בחר קטגוריה...' : 'קודם בחר קטגוריה כללית'}</option>
            ${groupCategories.map((c) => `<option value="${c.id}" ${String(c.id) === String(categoryId) ? 'selected' : ''}>${escapeHtml(c.name)}</option>`).join('')}
          </select>
        </div>` : ''}

      ${targetReady ? `
        <div class="form-group manage-target-flows">
          <label>תזרימים${isGroupTarget && groupId ? ` · ${escapeHtml(groups.find((g) => String(g.id) === String(groupId))?.name || '')}` : ''}</label>
          <p class="form-hint" style="margin-bottom:8px">לפי קטגוריות — לחץ על תזרים לעריכה</p>
          <div class="filter-row" style="margin-bottom:10px">
            ${canManageFlows(getCurrentUserRole()) ? '<button type="button" class="btn btn-primary btn-sm" id="new-flow-btn">+ תזרים חדש</button>' : ''}
          </div>
          ${targetFlowListHTML}
          ${activeFlow ? `
            <div class="filter-row" style="margin-top:12px;margin-bottom:12px">
              ${canManageFlows(getCurrentUserRole()) ? '<button type="button" class="btn btn-secondary btn-sm" id="rename-flow-btn">✏️ שנה שם</button>' : ''}
              <button type="button" class="btn btn-secondary btn-sm" id="flow-history-btn">📋 היסטוריה</button>
              ${canManageFlows(getCurrentUserRole()) ? '<button type="button" class="btn btn-secondary btn-sm" id="duplicate-flow-btn">📋 שכפל</button>' : ''}
              ${canManageFlows(getCurrentUserRole()) && !activeFlow.isDefault ? `<button type="button" class="btn btn-secondary btn-sm" id="set-default-flow-btn">★ ברירת מחדל</button>` : ''}
              ${canManageFlows(getCurrentUserRole()) && targetFlowsOverview.length > 1 ? `<button type="button" class="btn btn-secondary btn-sm flow-move-btn" data-dir="-1" title="הזז את התזרים למעלה ברשימה">⬆ למעלה</button><button type="button" class="btn btn-secondary btn-sm flow-move-btn" data-dir="1" title="הזז את התזרים למטה ברשימה">⬇ למטה</button>` : ''}
              ${canManageFlows(getCurrentUserRole()) && targetFlowsOverview.length > 1 ? `<button type="button" class="btn btn-danger btn-sm" id="delete-flow-btn">🗑 מחק</button>` : ''}
            </div>` : ''}
        </div>

        ${activeFlow ? `
        ${flowProductsHTML}
        <div class="flow-prep-manage-card">
          <div class="card-title" style="margin-bottom:6px">✅ צ׳קליסט משימות · ${escapeHtml(activeFlow.name)}</div>
          <p class="form-hint" style="margin-bottom:10px">רשימה ייחודית לתזרim זה — גרור ⠿ לשינוי סדר · מחיקה מסירה מהתזרim בלבד</p>
          ${flowPreps.length ? `
            <ul class="product-prep-list flow-prep-manage-list flow-checklist-sortable" data-checklist-kind="prep">
              ${flowPreps.map((p, i) => `
                <li class="product-prep-item flow-checklist-item" data-prep-id="${p.id}">
                  <span class="flow-checklist-drag-handle product-drag-handle" role="button" tabindex="0" aria-label="גרור לשינוי סדר">⠿</span>
                  <span class="flow-prep-manage-num flow-checklist-order-num">${i + 1}.</span>
                  <span style="flex:1">${escapeHtml(p.name)}</span>
                  <button type="button" class="btn btn-danger btn-sm delete-flow-prep" data-id="${p.id}" title="הסר מהתזרim">🗑</button>
                </li>`).join('')}
            </ul>` : '<p class="form-hint" style="margin-bottom:8px">אין משימות בתזרim — הוסף חדשה או שייך מהספרייה</p>'}
          <div class="filter-row" style="margin-top:10px">
            <input type="text" id="new-flow-prep-name" placeholder="משימה חדשה (למשל: הכנת בצק)">
            <button type="button" class="btn btn-secondary btn-sm" id="add-flow-prep-btn">+ הוסף</button>
          </div>
          ${renderChecklistLibraryHTML(availableChecklistTasks, {
    categoryLabel: activeFlow.categoryId ? activeFlow.targetLabel : '',
  })}
          <button type="button" class="btn btn-secondary btn-sm" id="import-flow-prep-btn" style="width:100%;margin-top:8px">ייבא מסוגי הכנה בקטגוריה</button>
        </div>

        <div class="flow-prep-manage-card flow-clean-manage-card">
          <div class="card-title" style="margin-bottom:6px">🧹 צ׳קליסט ניקיון</div>
          <p class="form-hint" style="margin-bottom:10px">רשימה קבועה לתזרים «${escapeHtml(activeFlow.name)}» — גרור ⠿ לשינוי סדר</p>
          ${flowCleaningTasks.length ? `
            <ul class="product-prep-list flow-prep-manage-list flow-checklist-sortable" data-checklist-kind="clean">
              ${flowCleaningTasks.map((t, i) => `
                <li class="product-prep-item flow-checklist-item" data-clean-id="${t.id}">
                  <span class="flow-checklist-drag-handle product-drag-handle" role="button" tabindex="0" aria-label="גרור לשינוי סדר">⠿</span>
                  <span class="flow-prep-manage-num flow-checklist-order-num">${i + 1}.</span>
                  <span style="flex:1">${escapeHtml(t.name)}</span>
                  <button type="button" class="btn btn-danger btn-sm delete-flow-clean" data-id="${t.id}">🗑</button>
                </li>`).join('')}
            </ul>` : '<p class="form-hint" style="margin-bottom:8px">אין משימות ניקיון — הוסף למטה</p>'}
          <div class="filter-row" style="margin-top:10px">
            <input type="text" id="new-flow-clean-name" placeholder="למשל: ניקוי משטחים, רצפה...">
            <button type="button" class="btn btn-secondary btn-sm" id="add-flow-clean-btn">+ הוסף</button>
          </div>
        </div>

        <div class="flow-new-step-card">
          <p class="form-hint" style="margin-bottom:8px">כל תזרים כולל שלב <strong>תיעוד ייצור</strong> אוטומטי בסוף — שם מתועדים המוצרים</p>
          <div class="form-group" style="margin-bottom:8px">
            <label for="new-step-name">שלב חדש</label>
            <input type="text" id="new-step-name" placeholder="שם השלב">
          </div>
          ${flowStepPortionConfigHTML(null, 'new-step')}
          <button class="btn btn-primary btn-sm" id="add-step" style="width:100%;margin-top:8px">+ הוסף שלב</button>
        </div>
        ${steps.length === 0
          ? '<p class="form-hint">אין שלבים — הוסף שלב למעלה</p>'
          : `<p class="product-drag-hint">גרור ⠿ לשינוי סדר</p>
             <div class="flow-step-manage-list" data-flow-id="${activeFlow.id}">
               ${steps.map((s, i) => `
                 <div class="list-item flow-step-manage-item${s.tracksProduction ? ' flow-step-manage-item--production' : ''}" data-step-id="${s.id}">
                   <div class="product-order-col">
                     <span class="product-order-num">${i + 1}</span>
                     <span class="product-drag-handle flow-step-drag-handle" role="button" tabindex="0">⠿</span>
                   </div>
                   <div class="list-item-info">
                     <div class="list-item-name">${escapeHtml(s.name)}${s.tracksProduction ? ' <span class="flow-step-production-badge">📦 ייצור · חובה</span>' : ''}${s.tracksPortions ? ' <span class="flow-step-portion-badge">🍽 מנות</span>' : ''}</div>
                   </div>
                   <div class="list-item-actions">
                     <button class="btn btn-secondary btn-sm edit-step" data-id="${s.id}" data-name="${escapeHtml(s.name)}" data-tracks-portions="${s.tracksPortions ? '1' : ''}" data-tracks-production="${s.tracksProduction ? '1' : ''}" data-portion-unit="${s.portionUnit || 'units'}" data-portion-size="${s.portionSize ?? ''}">✏️</button>
                     ${s.tracksProduction ? '' : `<button class="btn btn-danger btn-sm delete-step" data-id="${s.id}">🗑</button>`}
                   </div>
                 </div>`).join('')}
             </div>`}
        ` : `
          <p class="form-hint" style="margin-bottom:12px">צור תזרים ראשון כדי להגדיר שלבים</p>
          <button type="button" class="btn btn-primary" id="create-first-flow" style="width:100%">+ צור תזרים ראשון</button>
        `}
      ` : `<p class="form-hint">${isGroupTarget ? 'בחר קטגוריה כללית להגדרת תזרימים' : 'בחר קבוצה וקטגוריה'}</p>`}

      ${allFlows.length ? `
      <div class="manage-flows-overview manage-flows-overview--bottom">
        <div class="card-title">כל התזרימים (${allFlows.length})</div>
        <p class="form-hint" style="margin-bottom:8px">לפי קטגוריות מוצרים — לחץ על תזרים כדי לערוך</p>
        ${allFlowsListHTML}
      </div>` : ''}

      <div class="flow-portion-presets-card manage-portions-section">
        <div class="card-title" style="margin-bottom:8px">🍽 מנות מוכנות</div>
        <p class="form-hint" style="margin-bottom:12px">בחר קטגוריה כללית — הרשימה משותפת לכל התזרימים באותה קבוצה</p>
        <div class="form-group">
          <label for="portion-manage-group">קטגוריה כללית</label>
          <select id="portion-manage-group">
            <option value="">בחר קטגוריה כללית...</option>
            ${groups.map((g) => `<option value="${g.id}" ${String(g.id) === String(portionManageGroupId) ? 'selected' : ''}>${escapeHtml(g.name)}</option>`).join('')}
          </select>
        </div>
        ${portionManageGroupId ? `
          ${portionGroupName ? `<p class="form-hint" style="margin-bottom:12px">מנות עבור: <strong>${escapeHtml(portionGroupName)}</strong> · <span class="flow-preset-recipe-hint">★ ממתכון / חומר גלם</span></p>` : ''}
          ${portionPresets.length ? `
            <ul class="flow-preset-list">
              ${portionPresets.map((p) => `
                <li class="flow-preset-item list-item${portionPresetIsLinked(p) ? ' flow-preset-item--recipe' : ''}">
                  <div class="list-item-info">
                    <div class="list-item-name">${portionPresetIsLinked(p) ? `<span class="flow-preset-recipe-star" title="${p.sourceRawMaterialId ? 'מחומר גלם' : 'ממתכון מקושר'}">★</span> ` : ''}${escapeHtml(p.name)}</div>
                    <div class="list-item-meta">${p.weight} ק"ג${p.extra ? ` · ${escapeHtml(p.extra)}` : ''}${p.sourceRecipeId ? ' · עריכה במתכונים' : ''}${p.sourceRawMaterialId ? ' · עריכה בספקים' : ''}</div>
                  </div>
                  ${p.sourceRecipeId ? `
                  <div class="list-item-actions">
                    <button type="button" class="btn btn-secondary btn-sm portion-ingredients-btn"
                      data-id="${p.id}" title="רשימת חומרי גלם ומספר מנה">📋 רשימה</button>
                  </div>` : p.sourceRawMaterialId ? `
                  <div class="list-item-actions"></div>` : `
                  <div class="list-item-actions">
                    <button type="button" class="btn btn-secondary btn-sm edit-preset"
                      data-id="${p.id}" data-name="${escapeHtml(p.name)}"
                      data-weight="${p.weight}" data-extra="${escapeHtml(p.extra || '')}">✏️</button>
                    <button type="button" class="btn btn-danger btn-sm delete-preset" data-id="${p.id}">🗑</button>
                  </div>`}
                </li>`).join('')}
            </ul>` : '<p class="form-hint">אין מנות — הוסף מנה למטה או שייך מתכון/חומר גלם למוצר</p>'}
          <div class="flow-new-preset-form" style="margin-top:12px">
            <div class="form-group">
              <label for="new-preset-name">שם מנה</label>
              <input type="text" id="new-preset-name" placeholder="לדוגמה: פרוס עוגה">
            </div>
            <div class="form-group">
              <label for="new-preset-weight">משקל (ק"ג)</label>
              <input type="number" id="new-preset-weight" min="0.001" step="0.001" inputmode="decimal" placeholder="0.12">
            </div>
            <div class="form-group">
              <label for="new-preset-extra">תוספת למנה</label>
              <input type="text" id="new-preset-extra" placeholder="לדוגמה: קרם, פירות">
            </div>
            <button type="button" class="btn btn-primary btn-sm" id="add-preset-btn" style="width:100%">+ הוסף מנה לרשימה</button>
          </div>
        ` : '<p class="form-hint">בחר קטגוריה כללית כדי לראות ולערוך מנות</p>'}
      </div>
    </div>`;

  document.getElementById('back-from-manage')?.addEventListener('click', () => {
    container.dataset.view = 'list';
    renderProcess(container);
  });

  container.querySelectorAll('.manage-target-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      container.dataset.manageTarget = btn.dataset.target;
      container.dataset.manageCategory = '';
      container.dataset.manageFlowId = '';
      renderProcess(container);
    });
  });

  document.getElementById('manage-group')?.addEventListener('change', (e) => {
    container.dataset.manageGroup = e.target.value;
    container.dataset.manageCategory = '';
    container.dataset.manageFlowId = '';
    renderProcess(container);
  });

  document.getElementById('manage-category')?.addEventListener('change', (e) => {
    container.dataset.manageCategory = e.target.value;
    container.dataset.manageFlowId = '';
    renderProcess(container);
  });

  document.getElementById('portion-manage-group')?.addEventListener('change', (e) => {
    container.dataset.managePortionGroup = e.target.value;
    renderProcess(container);
  });

  container.querySelectorAll('.manage-flow-pick').forEach((btn) => {
    btn.addEventListener('click', () => {
      openFlowInManageView(container, {
        flowId: btn.dataset.flowId,
        targetType: btn.dataset.targetType,
        groupId: btn.dataset.groupId,
        categoryId: btn.dataset.categoryId,
      });
    });
  });

  document.getElementById('save-flow-product-links')?.addEventListener('click', async () => {
    if (!activeFlow) return;
    const productIds = [...container.querySelectorAll('.flow-product-link-cb:checked')].map((cb) => Number(cb.value));
    try {
      await setFlowProductLinks(activeFlow.id, productIds);
      requestAutoBackupNow().catch(() => {});
      showToast('שיוך מוצרים נשמר ✓');
      renderProcess(container);
    } catch (err) {
      showToast(err.message || 'שגיאה');
    }
  });

  document.getElementById('add-flow-prep-btn')?.addEventListener('click', async () => {
    const name = document.getElementById('new-flow-prep-name')?.value?.trim();
    if (!name) return showToast('הזן שם משימה');
    if (!activeFlow) return;
    try {
      await addFlowPreparation(activeFlow.id, name);
      requestAutoBackupNow().catch(() => {});
      showToast('משימה נוספה ✓');
      renderProcess(container);
    } catch (err) {
      showToast(err.message || 'שגיאה');
    }
  });

  document.getElementById('add-flow-clean-btn')?.addEventListener('click', async () => {
    const name = document.getElementById('new-flow-clean-name')?.value?.trim();
    if (!name) return showToast('הזן משימת ניקיון');
    if (!activeFlow) return;
    try {
      await addFlowCleaningTask(activeFlow.id, name);
      requestAutoBackupNow().catch(() => {});
      showToast('משימת ניקיון נוספה ✓');
      renderProcess(container);
    } catch (err) {
      showToast(err.message || 'שגיאה');
    }
  });

  document.getElementById('new-flow-clean-name')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      document.getElementById('add-flow-clean-btn')?.click();
    }
  });

  container.querySelectorAll('.delete-flow-clean').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!confirm('למחוק משימת ניקיון זו מהתזרים?')) return;
      try {
        await deleteFlowCleaningTask(Number(btn.dataset.id));
        requestAutoBackupNow().catch(() => {});
        showToast('נמחק');
        renderProcess(container);
      } catch (err) {
        showToast(err.message || 'שגיאה');
      }
    });
  });

  document.getElementById('new-flow-prep-name')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      document.getElementById('add-flow-prep-btn')?.click();
    }
  });

  document.getElementById('import-flow-prep-btn')?.addEventListener('click', async () => {
    if (!activeFlow) return;
    try {
      const added = await importFlowPreparationsFromActivityPresets(activeFlow.id);
      requestAutoBackupNow().catch(() => {});
      showToast(added ? `${added} הכנות יובאו ✓` : 'אין הכנות חדשות לייבוא');
      renderProcess(container);
    } catch (err) {
      showToast(err.message || 'שגיאה');
    }
  });

  container.querySelectorAll('.delete-flow-prep').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!confirm('להסיר משימה זו מהתזרim? (תישאר בספרייה לתזרimים אחרים)')) return;
      try {
        await deleteFlowPreparation(Number(btn.dataset.id));
        requestAutoBackupNow().catch(() => {});
        showToast('הוסר מהתזרim');
        renderProcess(container);
      } catch (err) {
        showToast(err.message || 'שגיאה');
      }
    });
  });

  container.querySelectorAll('.link-checklist-task-cb').forEach((cb) => {
    cb.addEventListener('change', async () => {
      if (!cb.checked || !activeFlow) return;
      const taskId = Number(cb.dataset.taskId);
      cb.disabled = true;
      try {
        await linkChecklistTaskToFlow(activeFlow.id, taskId);
        requestAutoBackupNow().catch(() => {});
        showToast('משימה נוספה ✓');
        renderProcess(container);
      } catch (err) {
        cb.checked = false;
        cb.disabled = false;
        showToast(err.message || 'שגיאה');
      }
    });
  });

  if (activeFlow) {
    bindFlowChecklistDragLists(container, {
      onPrepOrderSave: async (ids) => {
        await setFlowPreparationOrder(activeFlow.id, ids);
        requestAutoBackupNow().catch(() => {});
      },
      onCleanOrderSave: async (ids) => {
        await setFlowCleaningTaskOrder(activeFlow.id, ids);
        requestAutoBackupNow().catch(() => {});
      },
    });
  }

  document.getElementById('new-flow-btn')?.addEventListener('click', () => {
    if (!canManageFlows(getCurrentUserRole())) return showToast(PERMISSION_DENIED_MESSAGE);
    openModal({
      title: 'תזרים חדש',
      bodyHTML: `
        <div class="form-group"><label>שם התזרים</label><input type="text" id="new-flow-name" placeholder="לדוגמה: עוגות אישיות"></div>
        <label class="group-category-option"><input type="checkbox" id="new-flow-defaults" checked> הוסף שלבים ברירת מחדל</label>`,
      footerHTML: `<button class="btn btn-secondary modal-cancel">ביטול</button><button class="btn btn-primary" id="save-new-flow">צור</button>`,
    });
    document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);
    document.getElementById('save-new-flow')?.addEventListener('click', async () => {
      const name = document.getElementById('new-flow-name').value.trim();
      if (!name) return showToast('הזן שם תזרים');
      const withDefaults = document.getElementById('new-flow-defaults').checked;
      try {
        const flowId = await createFlow({
          categoryId: activeCategoryId || null,
          categoryGroupId: activeGroupId || null,
          name,
          withDefaults,
        });
        closeModal();
        container.dataset.manageFlowId = String(flowId);
        showToast('תזרים נוצר ✓');
        renderProcess(container);
      } catch (err) {
        showToast(err.message || 'שגיאה');
      }
    });
  });

  document.getElementById('create-first-flow')?.addEventListener('click', () => {
    document.getElementById('new-flow-btn')?.click();
  });

  document.getElementById('rename-flow-btn')?.addEventListener('click', () => {
    if (!canManageFlows(getCurrentUserRole())) return showToast(PERMISSION_DENIED_MESSAGE);
    if (!activeFlow) return;
    openModal({
      title: 'שינוי שם תזרים',
      bodyHTML: `<div class="form-group"><label>שם</label><input type="text" id="rename-flow-name" value="${escapeHtml(activeFlow.name)}"></div>`,
      footerHTML: `<button class="btn btn-secondary modal-cancel">ביטול</button><button class="btn btn-primary" id="save-rename-flow">שמור</button>`,
    });
    document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);
    document.getElementById('save-rename-flow')?.addEventListener('click', async () => {
      try {
        await updateFlow(activeFlow.id, { name: document.getElementById('rename-flow-name').value });
        closeModal();
        showToast('עודכן ✓');
        renderProcess(container);
      } catch (err) {
        showToast(err.message || 'שגיאה');
      }
    });
  });

  document.querySelectorAll('.flow-move-btn').forEach((btn) => btn.addEventListener('click', async () => {
    if (!activeFlow) return;
    try {
      const moved = await moveFlowOrder(activeFlow.id, Number(btn.dataset.dir));
      if (!moved) { showToast(Number(btn.dataset.dir) < 0 ? 'כבר ראשון' : 'כבר אחרון'); return; }
      showToast('הסדר עודכן ✓');
      renderProcess(container);
    } catch (err) {
      showToast(err.message || 'שגיאה');
    }
  }));

  document.getElementById('flow-history-btn')?.addEventListener('click', () => {
    if (!activeFlow) return;
    container.dataset.flowHistoryBack = 'manage';
    openFlowHistoryView(container, activeFlow.id);
  });

  document.getElementById('duplicate-flow-btn')?.addEventListener('click', () => {
    if (!canManageFlows(getCurrentUserRole())) return showToast(PERMISSION_DENIED_MESSAGE);
    if (!activeFlow) return;
    openDuplicateFlowModal(container, ctx, activeFlow, steps.length);
  });

  document.getElementById('set-default-flow-btn')?.addEventListener('click', async () => {
    if (!canManageFlows(getCurrentUserRole())) return showToast(PERMISSION_DENIED_MESSAGE);
    if (!activeFlow) return;
    try {
      await updateFlow(activeFlow.id, { isDefault: true });
      showToast('הוגדר כברירת מחדל ✓');
      renderProcess(container);
    } catch (err) {
      showToast(err.message || 'שגיאה');
    }
  });

  document.getElementById('delete-flow-btn')?.addEventListener('click', async () => {
    if (!canManageFlows(getCurrentUserRole())) return showToast(PERMISSION_DENIED_MESSAGE);
    if (!activeFlow || !confirm(`למחוק את התזרים «${activeFlow.name}»?`)) return;
    try {
      await deleteFlow(activeFlow.id);
      container.dataset.manageFlowId = '';
      showToast('נמחק');
      renderProcess(container);
    } catch (err) {
      showToast(err.message || 'שגיאה');
    }
  });

  document.getElementById('add-step')?.addEventListener('click', async () => {
    const name = document.getElementById('new-step-name').value.trim();
    if (!name) return showToast('הזן שם שלב');
    if (!activeFlow) return showToast('בחר תזרים');
    try {
      await addFlowStepToFlow(activeFlow.id, name, readFlowStepPortionConfig('new-step'));
      showToast('נוסף ✓');
      renderProcess(container);
    } catch (err) {
      showToast(err.message || 'שגיאה');
    }
  });

  bindFlowStepPortionConfig('new-step');

  document.getElementById('add-preset-btn')?.addEventListener('click', async () => {
    if (!portionManageGroupId) return showToast('בחר קטגוריה כללית');
    try {
      await addGroupPortionPreset(portionManageGroupId, {
        name: document.getElementById('new-preset-name')?.value,
        weight: document.getElementById('new-preset-weight')?.value,
        extra: document.getElementById('new-preset-extra')?.value,
      });
      showToast('מנה נוספה ✓');
      renderProcess(container);
    } catch (err) {
      showToast(err.message || 'שגיאה');
    }
  });

  container.querySelectorAll('.edit-preset').forEach((btn) => {
    btn.addEventListener('click', () => {
      openModal({
        title: 'עריכת מנה',
        bodyHTML: `
          <div class="form-group"><label>שם מנה</label><input type="text" id="edit-preset-name" value="${btn.dataset.name}"></div>
          <div class="form-group"><label>משקל (ק"ג)</label><input type="number" id="edit-preset-weight" min="0.001" step="0.001" value="${btn.dataset.weight}"></div>
          <div class="form-group"><label>תוספת למנה</label><input type="text" id="edit-preset-extra" value="${btn.dataset.extra || ''}"></div>`,
        footerHTML: `<button class="btn btn-secondary modal-cancel">ביטול</button><button class="btn btn-primary" id="save-preset">שמור</button>`,
      });
      document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);
      document.getElementById('save-preset')?.addEventListener('click', async () => {
        try {
          await updateGroupPortionPreset(Number(btn.dataset.id), {
            name: document.getElementById('edit-preset-name').value,
            weight: document.getElementById('edit-preset-weight').value,
            extra: document.getElementById('edit-preset-extra').value,
          });
          closeModal();
          showToast('עודכן ✓');
          renderProcess(container);
        } catch (err) {
          showToast(err.message || 'שגיאה');
        }
      });
    });
  });

  container.querySelectorAll('.delete-preset').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!confirm('למחוק מנה מהרשימה?')) return;
      await deleteGroupPortionPreset(Number(btn.dataset.id));
      showToast('נמחק');
      renderProcess(container);
    });
  });

  wirePortionIngredientsButtons(container, {
    onSaved: () => renderProcess(container),
  });

  container.querySelectorAll('.edit-step').forEach((btn) => {
    btn.addEventListener('click', () => {
      openModal({
        title: 'עריכת שלב',
        bodyHTML: `
          ${btn.dataset.tracksProduction ? '<p class="form-hint" style="margin-bottom:8px">שלב תיעוד ייצור — חובה בכל תזרים. ניתן לשנות שם בלבד.</p>' : ''}
          <div class="form-group"><label>שם</label><input type="text" id="edit-step-name" value="${btn.dataset.name}"></div>
          ${btn.dataset.tracksProduction ? '' : flowStepPortionConfigHTML({
            tracksPortions: !!btn.dataset.tracksPortions,
            portionUnit: btn.dataset.portionUnit || 'units',
            portionSize: btn.dataset.portionSize || '',
          }, 'edit-step')}`,
        footerHTML: `<button class="btn btn-secondary modal-cancel">ביטול</button><button class="btn btn-primary" id="save-step">שמור</button>`,
      });
      bindFlowStepPortionConfig('edit-step');
      document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);
      document.getElementById('save-step')?.addEventListener('click', async () => {
        try {
          await updateFlowStep(Number(btn.dataset.id), {
            name: document.getElementById('edit-step-name').value,
            ...(btn.dataset.tracksProduction ? {} : readFlowStepPortionConfig('edit-step')),
          });
          closeModal();
          showToast('עודכן ✓');
          renderProcess(container);
        } catch (err) {
          showToast(err.message || 'שגיאה');
        }
      });
    });
  });

  container.querySelectorAll('.delete-step').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (confirm('למחוק שלב זה?')) {
        await deleteFlowStep(Number(btn.dataset.id));
        showToast('נמחק');
        renderProcess(container);
      }
    });
  });

  if (activeFlow && steps.length) bindFlowStepDrag(container);
  restoreProcessScrollIfNeeded(container);
}

function bindFlowStepDrag(container) {
  const list = container.querySelector('.flow-step-manage-list');
  if (!list) return;
  const flowId = Number(list.dataset.flowId) || null;
  let drag = null;

  const finish = async (shouldSave) => {
    if (!drag) return;
    const { item, handle, pointerId, orderBefore } = drag;
    drag = null;
    item.classList.remove('is-dragging');
    list.classList.remove('is-sorting');
    try { handle.releasePointerCapture?.(pointerId); } catch { /* ignore */ }
    if (!shouldSave) return;
    const newOrder = [...list.querySelectorAll('.flow-step-manage-item')].map((el) => Number(el.dataset.stepId));
    if (JSON.stringify(orderBefore) === JSON.stringify(newOrder)) return;
    try {
      await setFlowStepOrderForFlow(flowId, newOrder);
    } catch {
      showToast('שגיאה בשמירת סדר');
    }
    renderProcess(container);
  };

  list.addEventListener('pointerdown', (e) => {
    const handle = e.target.closest('.flow-step-drag-handle');
    if (!handle) return;
    const item = handle.closest('.flow-step-manage-item');
    if (!item || drag) return;
    e.preventDefault();
    try { handle.setPointerCapture(e.pointerId); } catch { return; }
    drag = {
      item,
      handle,
      pointerId: e.pointerId,
      orderBefore: [...list.querySelectorAll('.flow-step-manage-item')].map((el) => Number(el.dataset.stepId)),
    };
    item.classList.add('is-dragging');
    list.classList.add('is-sorting');

    const onMove = (ev) => {
      if (!drag || ev.pointerId !== drag.pointerId) return;
      ev.preventDefault();
      const others = [...list.querySelectorAll('.flow-step-manage-item')].filter((el) => el !== drag.item);
      let insertBefore = null;
      for (const el of others) {
        const rect = el.getBoundingClientRect();
        if (ev.clientY < rect.top + rect.height / 2) { insertBefore = el; break; }
      }
      if (insertBefore) list.insertBefore(drag.item, insertBefore);
      else list.appendChild(drag.item);
    };
    const onUp = (ev) => {
      if (!drag || ev.pointerId !== drag.pointerId) return;
      document.removeEventListener('pointermove', onMove);
      document.removeEventListener('pointerup', onUp);
      finish(true);
    };
    document.addEventListener('pointermove', onMove, { passive: false });
    document.addEventListener('pointerup', onUp);
  });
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
      container.dataset.manageTarget = targetType;
      container.dataset.manageGroup = String(gid);
      container.dataset.manageCategory = targetType === 'category' ? String(cid) : '';
      container.dataset.manageFlowId = String(newId);
      showToast('תזרים שוכפל ✓');
      renderProcess(container);
    } catch (err) {
      showToast(err.message || 'שגיאה');
    }
  });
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

  const quickPicked = container.dataset.quickStart === '1' && !!selectedFlow && canStart;
  const startScopeSummary = scopeType === 'product'
    ? (products.find((p) => idsEqual(p.id, productId))?.name || '')
    : (selectedCategories.length && groupCategories.length && selectedCategories.length === groupCategories.length
      ? `כל ${groups.find((g) => String(g.id) === String(groupId))?.name || 'הקבוצה'}`
      : groupCategories.filter((c) => selectedCategories.some((id) => idsEqual(id, c.id))).map((c) => c.name).join(', '));

  container.innerHTML = `
    <div class="card">
      <button type="button" class="btn btn-secondary btn-sm" id="back-from-start">← חזרה</button>
      <h2 style="font-size:1rem;margin:12px 0">תהליך יצור חדש</h2>

      <div class="form-group">
        <label for="start-date">תאריך</label>
        <input type="date" id="start-date" value="${date}">
        <p class="form-hint">שעת התחלה = הרגע שלוחצים «התחל» (תאריך ושעה נוכחיים)</p>
      </div>

      ${quickPicked ? `
      <div class="pf-quick-summary">
        <div class="pf-quick-summary-name">${escapeHtml(selectedFlow.name)}</div>
        <div class="pf-quick-summary-meta">${stepCount} שלבים${startScopeSummary ? ` · ${escapeHtml(startScopeSummary)}` : ''}${autoBatch ? ` · אצווה <strong>${nextBatch}</strong>` : ''}</div>
        <button type="button" class="btn btn-primary" id="quick-start-run-btn" style="width:100%;margin-top:10px">▶ התחל עכשיו</button>
        <p class="form-hint" style="margin:8px 0 0">רוצים לשנות קטגוריות, מוצר או מספר אצווה? הפרטים למטה.</p>
      </div>` : ''}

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

      ${canStart
        ? `<p class="form-hint" style="margin-bottom:12px">${stepCount} שלבים${selectedFlow ? ` · ${escapeHtml(selectedFlow.name)}` : ''}</p>`
        : !selectedFlowId
          ? `<p class="form-hint" style="color:var(--warning);margin-bottom:12px">⚠️ בחר תזרים מהרשימה למעלה</p>`
          : stepCount <= 0
            ? `<p class="form-hint" style="color:var(--warning);margin-bottom:12px">⚠️ לתזרים אין שלבים — הוסף ב«נהל תזרים»</p>`
            : scopeType === 'product'
              ? `<p class="form-hint" style="color:var(--warning);margin-bottom:12px">⚠️ בחר מוצר</p>`
              : !groupId && !selectedCategories.length
                ? `<p class="form-hint" style="color:var(--warning);margin-bottom:12px">⚠️ בחר קטגוריה כללית או תזרים מהרשימה</p>`
                : `<p class="form-hint" style="color:var(--warning);margin-bottom:12px">⚠️ השלם בחירת קטגוריות</p>`}

      <button type="button" class="btn btn-primary" id="start-run-btn" style="width:100%" ${canStart ? '' : 'disabled'}>
        התחל תזרים יצור
      </button>
    </div>`;

  document.getElementById('quick-start-run-btn')?.addEventListener('click', (event) => {
    event.currentTarget.disabled = true;
    document.getElementById('start-run-btn')?.click();
  });

  document.getElementById('back-from-start')?.addEventListener('click', () => {
    container.dataset.quickStart = '';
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
    (await import('./stale-days-ui.js?v=707')).openStaleDaysEditor({ onSaved: () => renderProcess(container) });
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
      const runId = await startProductionRun(payload);
      const run = await getProductionRun(runId);
      requestAutoBackupNow().catch(() => {});
      showToast(run?.batchNumber ? `תזרים התחיל · אצווה ${run.batchNumber} ✓` : 'תזרים התחיל ✓');
      container.dataset.quickStart = '';
      container.dataset.view = 'run';
      container.dataset.runId = String(runId);
      container.dataset.selectedDate = run?.date || todayISO();
      renderProcess(container);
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

export async function renderProcess(container) {
  const view = container.dataset.view || 'list';
  const date = container.dataset.selectedDate || todayISO();

  await ensureProductWasteCategory();
  const [layout, groups, products] = await Promise.all([
    getProductsCatalogLayout(),
    getCategoryGroups(),
    getProducts(true),
  ]);

  const catMap = new Map(layout.allCategories.map((c) => [c.id, c.name]));
  const productMap = new Map(products.map((p) => [p.id, p]));
  const groupMap = new Map(groups.map((g) => [g.id, g.name]));
  const ctx = { layout, groups, products, catMap, productMap, groupMap };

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
  if (view === 'runs-history') {
    return renderRunsHistoryView(container, ctx);
  }

  const listMode = getProcessListMode();
  const isBuildMode = listMode === 'build';
  const materialMode = getMaterialMode() === 'materials';

  if (materialMode) {
    container.innerHTML = await renderMaterialsWorkspaceHTML();
    bindMaterialsWorkspace(container, () => renderProcess(container));
    return;
  }

  const isDoneMode = listMode === 'done';
  const [activeRuns, dateRuns, flowsOverview, sheetsHTML, recentRuns] = await Promise.all([
    getActiveProductionRuns(),
    getProductionRunsForDate(date),
    getAllFlowsOverview(),
    isBuildMode ? renderSheetsStatusHTML() : Promise.resolve(''),
    listMode === 'active'
      ? db.productionRuns.orderBy('id').reverse().limit(80).toArray().catch(() => [])
      : Promise.resolve([]),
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
  const productDateRuns = dateRuns.filter((run) => !isProcessRun(run));
  const productFlows = flowsOverview.filter((flow) => !isProcessFlow(flow));
  const doneRuns = productDateRuns.filter((r) => r.status === 'completed');

  const listModeTabs = productFlowTabsHTML(listMode);
  const warningsHTML = `
    ${restoreModeWarning ? `<div class="card" style="border-color:var(--danger)"><p class="form-hint" style="color:var(--danger);margin:0;line-height:1.5"><strong>מצב שחזור.</strong> ${escapeHtml(restoreModeWarning)}</p></div>` : ''}
    ${duplicateWarning ? `<div class="card" style="border-color:var(--danger)"><p class="form-hint" style="color:var(--danger);margin:0;line-height:1.5"><strong>התראת תקלה.</strong> ${escapeHtml(duplicateWarning)}</p></div>` : ''}`;
  const recentProductRuns = recentRuns
    .filter((run) => !isProcessRun(run) && run.flowId)
    .sort((a, b) => String(b.startedAt || b.date || '').localeCompare(String(a.startedAt || a.date || '')));

  const activeModeHTML = `
    ${listModeTabs}
    ${warningsHTML}

    <div class="card pf-active-card${productActiveRuns.length ? ' pm-running' : ''}">
      <div class="pf-card-head">
        <div class="card-title" style="margin:0">⏳ פעילים עכשיו (${productActiveRuns.length})</div>
        <button type="button" class="btn btn-secondary btn-sm" id="sync-all-active-runs" title="רענן פעילים">🔄</button>
      </div>
      ${productActiveRuns.length
        ? renderRunsListGroupedHTML(productActiveRuns, layout, catMap, productMap, groupMap, { listDate: date })
        : '<p class="form-hint" style="margin:6px 0 0">אין תזרים פעיל — בחרו תזרים למטה ולחצו ▶ התחל.</p>'}
    </div>

    <div class="pf-start-head">
      <h3>הפעלת תזרים</h3>
      <button type="button" class="btn btn-secondary btn-sm" id="new-run">טופס מלא</button>
    </div>
    ${renderProductFlowQuickListHTML(productFlows, layout, recentProductRuns)}
    <p class="form-hint" style="margin-top:10px">רישום ייצור מתבצע בתוך התזרים — בשלב <strong>תיעוד ייצור</strong>.</p>`;

  const doneModeHTML = `
    ${listModeTabs}
    ${warningsHTML}
    <div class="card">
      <div class="form-group" style="margin-bottom:0">
        <label for="flow-date">תאריך</label>
        ${wrapDateInputWithToday(`<input type="date" id="flow-date" value="${date}">`)}
      </div>
    </div>

    <div class="card">
      <div class="card-title">הושלמו — ${formatDate(date)} (${doneRuns.length})</div>
      ${doneRuns.length === 0
        ? '<p class="form-hint" style="text-align:center;padding:8px">אין תהליכים שהושלמו לתאריך זה</p>'
        : doneRuns.map((r) => renderRunCard(r, catMap, productMap, groupMap, { listDate: date })).join('')}
    </div>`;

  const buildModeHTML = `
    ${listModeTabs}
    ${warningsHTML}

    <button type="button" class="btn btn-primary" id="manage-flow" style="width:100%;margin-bottom:10px">⚙️ נהל תזרים — יצירה ועריכה</button>

    <p class="form-hint" style="margin-bottom:12px">הגדר תזרימים, שלבים ומנות — ואז התחל תהליך מ«תזרימים פעילים»</p>

    ${productFlows.length ? `
    <div class="card flows-overview">
      <div class="card-title">תזרימים מוגדרים (${productFlows.length})</div>
      <p class="form-hint" style="margin-bottom:8px">לחיצה על תזרים פותחת את העריכה והשלבים שלו</p>
      ${renderFlowsOverviewGrouped(productFlows, layout, { showHistoryButton: false })}
    </div>` : `
    <div class="card">
      <p class="form-hint" style="text-align:center;padding:16px">אין תזרימים מוגדרים — לחץ «נהל תזרים» ליצירה</p>
    </div>`}

    <div class="card sheets-primary-card">
      <div class="card-title">📊 Google Sheets</div>
      <div id="sheets-status">${sheetsHTML}</div>
    </div>

    <details class="card import-card">
      <summary class="import-summary">ייבוא מקובץ Excel (גיבוי)</summary>
      <p class="import-hint">
        העלה קובץ Excel או CSV עם התיעוד שלך (סוג, תאריך, כמות).
        מוצרים וקטגוריות חדשים ייווצרו אוטומטית.
      </p>
      <input type="file" id="process-import-file" accept=".csv,.xlsx,.xls,.txt,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv" hidden>
      <button type="button" class="btn btn-secondary" id="process-import-btn" style="width:100%;margin-bottom:8px">
        📥 בחר קובץ Excel / CSV
      </button>
      <button type="button" class="btn btn-secondary btn-sm" id="process-template-btn" style="width:100%">
        הורד קובץ דוגמה
      </button>
    </details>`;

  container.innerHTML = isBuildMode ? buildModeHTML : (isDoneMode ? doneModeHTML : activeModeHTML);

  bindMaterialModeTabs(container, () => renderProcess(container));

  container.querySelectorAll('.process-list-mode-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = btn.dataset.listMode;
      if (!next || next === listMode) return;
      if (next === 'history') {
        container.dataset.view = 'runs-history';
        renderProcess(container);
        return;
      }
      setProcessListMode(next);
      renderProcess(container);
    });
  });

  container.querySelectorAll('.pf-quick-start').forEach((btn) => {
    btn.addEventListener('click', () => {
      const flow = productFlows.find((f) => String(f.id) === String(btn.dataset.flowId));
      if (!flow) return;
      container.dataset.selectedDate = todayISO();
      applyFlowSelectionToStart(container, flow, layout);
      container.dataset.quickStart = '1';
      container.dataset.view = 'start';
      renderProcess(container);
    });
  });

  const pfSearch = container.querySelector('#pf-quick-search');
  pfSearch?.addEventListener('input', () => {
    const q = pfSearch.value.trim().toLowerCase();
    let shown = 0;
    container.querySelectorAll('.pf-group').forEach((group) => {
      let groupShown = 0;
      group.querySelectorAll('.pf-quick-row').forEach((row) => {
        const hit = !q || String(row.dataset.search || '').includes(q);
        row.classList.toggle('hidden', !hit);
        if (hit) groupShown += 1;
      });
      group.classList.toggle('hidden', !groupShown);
      if (q && groupShown) group.open = true;
      shown += groupShown;
    });
    container.querySelectorAll('[data-pf-hide-on-search]').forEach((el) => el.classList.toggle('hidden', !!q));
    container.querySelector('#pf-no-results')?.classList.toggle('hidden', shown > 0);
  });
  pfSearch?.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    const visible = [...container.querySelectorAll('.pf-quick-row:not(.hidden) .pf-quick-start:not([disabled])')];
    if (visible.length === 1) visible[0].click();
  });

  bindTodayDateButtons(container);
  document.getElementById('flow-date')?.addEventListener('change', (e) => {
    container.dataset.selectedDate = e.target.value;
    renderProcess(container);
  });

  document.getElementById('sync-all-active-runs')?.addEventListener('click', async () => {
    try {
      const res = await syncAllActiveProductionRuns();
      requestAutoBackupNow().catch(() => {});
      showToast(res.updated
        ? `עודכנו ${res.updated} מתוך ${res.total} תזרימים פעילים ✓`
        : (res.total ? 'כל התזרימים הפעילים מעודכנים' : 'אין תזרימים פעילים'));
      renderProcess(container);
    } catch (err) {
      showToast(err.message || 'שגיאה');
    }
  });

  document.getElementById('new-run')?.addEventListener('click', () => {
    container.dataset.quickStart = '';
    container.dataset.selectedDate = todayISO();
    container.dataset.view = 'start';
    renderProcess(container);
  });

  document.getElementById('manage-flow')?.addEventListener('click', () => {
    container.dataset.view = 'manage';
    renderProcess(container);
  });

  document.getElementById('open-runs-history')?.addEventListener('click', () => {
    container.dataset.view = 'runs-history';
    renderProcess(container);
  });

  container.querySelectorAll('.flows-overview-open').forEach((btn) => {
    btn.addEventListener('click', () => {
      openFlowInManageView(container, {
        flowId: btn.dataset.flowId,
        targetType: btn.dataset.targetType,
        groupId: btn.dataset.groupId,
        categoryId: btn.dataset.categoryId,
      });
    });
  });

  bindOpenRunListClicks(container);

  container.querySelectorAll('.delete-run').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      if (!confirm('למחוק את התהליך? כל רישומי הייצור שתועדו בו יימחקו.')) return;
      await deleteProductionRun(Number(btn.dataset.id));
      requestAutoBackupNow().catch(() => {});
      showToast('התהליך ורישומי הייצור נמחקו');
      renderProcess(container);
    });
  });

  if (isBuildMode) {
    bindSheetsStatusEvents(container, {
      onRefresh: () => renderProcess(container),
      onImportComplete: () => renderProcess(container),
    });

    document.getElementById('process-import-btn')?.addEventListener('click', () => {
      document.getElementById('process-import-file').click();
    });

    document.getElementById('process-template-btn')?.addEventListener('click', async () => {
      const { CSV_TEMPLATE_BLOCKS } = await import('../import.js?v=707');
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
      const { handleProductionImportFile } = await import('../import-flow.js?v=707');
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
