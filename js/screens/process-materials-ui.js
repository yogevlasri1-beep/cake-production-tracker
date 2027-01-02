import { db, getAllFlowsOverview, getProductionRun } from '../db.js?v=822';
import { getRecipes } from '../kitchen-db.js?v=822';
import { escapeHtml, formatDate, formatDecimal, formatMoney, showToast, todayISO } from '../utils.js?v=822';
import { deleteWithUndo } from '../undo-delete.js?v=822';
import {
  addProcessWaste,
  assignProcessUse,
  assignProcessUseFromPortion,
  closeProcessBatch,
  createProcessFlow,
  deleteProcessFlow,
  ensureProcessAutoWeight,
  flowRollingAverage,
  freezeProcessBatch,
  unfreezeProcessBatch,
  saveAllMaterialLots,
  getProcessRunDetail,
  listProcessFlows,
  listProductPortionSources,
  mixProcessRuns,
  openProcessRunsForFlow,
  processRemainingKg,
  pullProcessMaterial,
  removeProcessPull,
  removeProcessUse,
  removeProcessUseFromProduct,
  resolveProcessSource,
  processAutoWeightKg,
  processEndQuantityPreview,
  processRecipeScale,
  processRecipePulls,
  saveProcessRecipeMultiplier,
  setProcessMaterialPull,
  saveMaterialLots,
  saveProcessEndQuantity,
  saveProcessSupplierLots,
  saveProcessWeights,
  startProcessRun,
  updateProcessExpiry,
  updateProcessFlow,
  runMaterials,
} from '../process-materials.js?v=822';
import { addDaysToISO, expiryStatus, findPullDoubles, frozenExpiry, isProcessRun, kgFromOutputPercent, processFlowConflict, processFlowConflictMessage, resolveEndQuantities } from '../process-materials-math.js?v=822';
import { issueProcessStock, previewProcessStock, reverseProcessStock, runCanIssueStock, stockIssueBasis } from '../process-stock.js?v=822';
import { planMaterials, plannedMaterials, unplanMaterials } from '../planned-materials.js?v=822';
import { fillAutoLots, lotExpired, materialStartPlan, pendingPulls, splitTargets, startMaterialRun } from '../auto-lots.js?v=822';
import { getRawMaterials } from '../kitchen-db.js?v=822';
import { openActionsMenu, openModal, closeModal } from '../modal.js?v=822';
import { renderLotPickerFieldHTML, bindLotPickerFields } from '../lot-picker.js?v=822';
import { bindDayMaterialsButton } from './day-materials-ui.js?v=822';
import { askNewCategory, bindNewFlowCategory, bindProcessFlowBuilder, goToProcessEdit, renderProcessWorkspaceHTML, saveInCard, setOpenProcessEdit, showFinishedMaterial, workspaceCategoryId } from './process-flow-workspace.js?v=822';

const MODE_KEY = 'yitzur-flow-kind-tab';

export function getMaterialMode() {
  try {
    return sessionStorage.getItem(MODE_KEY) === 'materials' ? 'materials' : 'products';
  } catch {
    return 'products';
  }
}

export function setMaterialMode(mode) {
  sessionStorage.setItem(MODE_KEY, mode === 'materials' ? 'materials' : 'products');
}

export function materialModeTabsHTML(mode = getMaterialMode()) {
  return `
    <div class="flow-scope-tabs process-kind-tabs" role="tablist" aria-label="סוג תזרים">
      <button type="button" class="flow-scope-tab process-kind-tab${mode !== 'materials' ? ' active' : ''}" data-material-mode="products">מוצרים</button>
      <button type="button" class="flow-scope-tab process-kind-tab${mode === 'materials' ? ' active' : ''}" data-material-mode="materials">חומרים בתהליך</button>
    </div>`;
}

export function bindMaterialModeTabs(container, rerender) {
  container.querySelectorAll('.process-kind-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = btn.dataset.materialMode;
      if (!next || next === getMaterialMode()) return;
      setMaterialMode(next);
      rerender();
    });
  });
}

export { showFinishedMaterial };

function expiryLabel(run, today) {
  if (!run?.expiresAt) return 'בלי תוקף';
  const status = expiryStatus(run.expiresAt, today);
  const date = formatDate(run.expiresAt);
  const ice = run.frozenAt ? '🧊 ' : '';
  if (status === 'expired') return `${ice}פג תוקף ${date}`;
  if (status === 'today') return `${ice}תוקף היום ${date}`;
  if (status === 'tomorrow') return `${ice}תוקף מחר ${date}`;
  return `${ice}בתוקף עד ${date}`;
}

function moneyLabel(value) {
  return value != null && Number(value) > 0 ? formatMoney(value) : '—';
}

export async function renderMaterialsWorkspaceHTML(container) {
  return renderProcessWorkspaceHTML(undefined, {
    historyDate: container?.dataset.pmHistoryDate || '',
    historyLimit: Number(container?.dataset.pmHistoryLimit) || undefined,
  });
}

async function freezeBatch(runId, done) {
  const to = await freezeProcessBatch(runId);
  showToast(`🧊 סומן כקפוא · בתוקף עד ${formatDate(to)}`);
  done();
}

async function closeBatch(runId, done) {
  if (!confirm('לסמן שהאצווה נגמרה? היא תרד מרשימת הבחירה, וההיסטוריה נשמרת.')) return;
  await closeProcessBatch(runId);
  showToast('האצווה סומנה כנגמרה');
  done();
}

/** פעולות «⋯» שיש רק לאצוות חומר — אותן פעולות ברשימה ובתוך האצווה */
export function processRunActions(run, flow, { canSplit = false } = {}) {
  const live = run.status === 'completed' && !run.closedManually && (processRemainingKg(run) ?? 1) > 0;
  return [
    ...(live && canSplit && Number(run.outputKg) > 0 ? [['split', '⑂ חלוקה לתזרימים']] : []),
    ...(live && !run.frozenAt && Number(flow?.frozenShelfLifeDays) > 0 ? [['freeze', '🧊 הקפאתי']] : []),
    ...(live && Number(run.outputKg) > 0 ? [['close', '🏁 האצווה נגמרה']] : []),
  ];
}

export async function runProcessAction(act, runId, done) {
  if (act === 'freeze') await freezeBatch(runId, done);
  else if (act === 'close') await closeBatch(runId, done);
  else if (act === 'split' && !(await (await import('./split-material-ui.js?v=822')).openSplitMaterial(runId, done))) showToast('אין מה לחלק');
}

/** אצווה שכבר מוכנה במקרר: רק משקל, בלי שלבים */
function openOpeningStockModal(flow, onSaved) {
  openModal({
    title: `🧊 ${escapeHtml(flow.name)} · כבר במקרר`,
    bodyHTML: `
      <div class="form-group"><label for="pm-opening-kg">כמה ק״ג יש</label>
        <input type="number" id="pm-opening-kg" min="0.001" step="0.001" inputmode="decimal"></div>
      <div class="form-group"><label for="pm-opening-cost">עלות בש״ח (רשות)</label>
        <input type="number" id="pm-opening-cost" min="0" step="0.01" inputmode="decimal"></div>`,
    footerHTML: `
      <button type="button" class="btn btn-secondary modal-cancel">ביטול</button>
      <button type="button" class="btn btn-primary" id="pm-opening-save">שמור</button>`,
  });
  document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);
  const btn = document.getElementById('pm-opening-save');
  btn.addEventListener('click', async () => {
    if (btn.disabled) return;
    btn.disabled = true;
    try {
      const runId = await startProcessRun({
        flowId: flow.id,
        opening: true,
        outputKg: document.getElementById('pm-opening-kg').value,
        inputCost: document.getElementById('pm-opening-cost').value,
      });
      closeModal();
      onSaved(runId);
    } catch (err) {
      btn.disabled = false;
      showToast(err.message || 'שגיאה');
    }
  });
}

/** «3 מנות = 244.2 ק״ג», וחומר מתזרים אחר שלא יספיק */
export function startPortionsNote(plan, count) {
  if (!(count > 0)) return { ok: false, text: 'רשום כמה מנות' };
  if (count > 100) return { ok: false, text: 'אפשר עד 100 מנות' };
  const short = plan.pulls.filter((p) => p.baseKg * count > p.usableKg + 0.0005);
  return {
    ok: true,
    text: plan.baseKg > 0 ? `סה״כ ${formatDecimal(Math.round(plan.baseKg * count * 10) / 10)} ק״ג לפי המתכון` : '',
    short: short.map((p) => `יש כרגע ${formatDecimal(p.usableKg)} ק״ג «${p.name}», וצריך ${formatDecimal(Math.round(p.baseKg * count * 10) / 10)}. אפשר להתחיל, והוא יירשם כשיהיה מספיק.`),
  };
}

/** שואל כמה פעמים המתכון לפני שהאצווה נפתחת. סגירת החלון = לא מתחילים. */
function openStartModal(plan, start) {
  openModal({
    title: `${plan.name} · כמה מנות?`,
    bodyHTML: `
      <div class="pm-ask">
        <button type="button" class="btn btn-secondary" data-step="1" aria-label="עוד מנה">+</button>
        <input type="number" id="pm-ask-count" min="0.01" max="100" step="any" inputmode="decimal" value="${plan.last || 1}" aria-label="כמה מנות">
        <button type="button" class="btn btn-secondary" data-step="-1" aria-label="פחות מנה">−</button>
      </div>
      <p class="pm-ask-note">${plan.last ? `בפעם הקודמת: ${formatDecimal(plan.last)} · ` : ''}<strong id="pm-ask-kg" role="status"></strong></p>
      <div id="pm-ask-short" class="stock-out"></div>`,
    footerHTML: `
      <button type="button" class="btn btn-secondary" id="pm-ask-skip">עוד לא יודע</button>
      <button type="button" class="btn btn-primary" id="pm-ask-start">התחל</button>`,
  });
  const input = document.getElementById('pm-ask-count');
  const go = document.getElementById('pm-ask-start');
  const skip = document.getElementById('pm-ask-skip');
  const draw = () => {
    const note = startPortionsNote(plan, Number(input.value));
    document.getElementById('pm-ask-kg').textContent = note.text;
    document.getElementById('pm-ask-short').innerHTML = (note.short || []).map((t) => `<p>${escapeHtml(t)}</p>`).join('');
    go.disabled = !note.ok;
  };
  const run = async (multiplier) => {
    if (skip.disabled) return; // לחיצה כפולה לא פותחת שתי אצוות
    skip.disabled = true;
    go.disabled = true;
    try {
      await start({ multiplier });
      closeModal();
    } catch (err) {
      skip.disabled = false;
      draw();
      showToast(err.message || 'שגיאה');
    }
  };
  document.querySelectorAll('.pm-ask [data-step]').forEach((btn) => btn.addEventListener('click', () => {
    const now = Number(input.value) || 0;
    // 2.857 ← 3 או 2: קופצים למספר שלם
    const next = Number(btn.dataset.step) > 0 ? Math.floor(now) + 1 : Math.ceil(now) - 1;
    input.value = Math.min(100, Math.max(1, next));
    draw();
  }));
  input.addEventListener('input', draw);
  input.addEventListener('focus', () => input.select());
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !go.disabled) { e.preventDefault(); run(Number(input.value)); } });
  go.addEventListener('click', () => run(Number(input.value)));
  skip.addEventListener('click', () => run(null));
  draw();
}

export function bindMaterialsWorkspace(container, rerender, { onFinish, onDelete, onProduct } = {}) {
  bindDayMaterialsButton(container);
  container.querySelector('.pm-to-product')?.addEventListener('click', (event) => {
    const { flowId, code } = event.currentTarget.dataset;
    onProduct?.(Number(flowId), code);
  });
  bindMaterialModeTabs(container, rerender);
  bindNewFlowCategory();

  const recipeSelect = document.getElementById('pm-new-recipe');
  const nameInput = document.getElementById('pm-new-name');
  const nameHint = document.getElementById('pm-new-name-hint');

  const refreshNameHint = async () => {
    if (!nameHint) return;
    const flows = await listProcessFlows();
    const kind = processFlowConflict(flows, {
      name: nameInput?.value,
      recipeId: recipeSelect?.value,
    });
    const message = processFlowConflictMessage(kind);
    nameHint.textContent = message || (nameInput?.value?.trim()
      ? 'אפשר לשנות את השם לפני השמירה.'
      : 'בחרו מתכון והשם יתמלא. אפשר לשנות אותו לפני השמירה.');
  };

  recipeSelect?.addEventListener('change', () => {
    const picked = recipeSelect.selectedOptions?.[0];
    if (picked?.value && nameInput) {
      nameInput.value = picked.textContent.trim();
      nameInput.dataset.autoName = nameInput.value;
    }
    refreshNameHint();
  });
  nameInput?.addEventListener('input', () => {
    if (nameInput.dataset.autoName && nameInput.value.trim() !== nameInput.dataset.autoName) {
      delete nameInput.dataset.autoName;
    }
    refreshNameHint();
  });

  document.getElementById('pm-create')?.addEventListener('click', async () => {
    try {
      const picked = recipeSelect?.selectedOptions?.[0];
      const typedName = nameInput?.value?.trim();
      const id = await createProcessFlow({
        name: typedName || (picked?.value ? picked.textContent.trim() : ''),
        recipeId: recipeSelect?.value,
        recipeCategoryId: workspaceCategoryId(),
        shelfLifeDays: document.getElementById('pm-new-days')?.value,
        frozenShelfLifeDays: document.getElementById('pm-new-frozen-days')?.value,
        expectedYieldPct: document.getElementById('pm-new-yield')?.value,
      });
      showToast('התזרים נוצר ✓');
      setOpenProcessEdit(id);
      container.dataset.view = 'list';
      rerender();
      return id;
    } catch (err) {
      showToast(err.message || 'שגיאה');
    }
    return null;
  });

  // פרטי התזרים נשמרים לבד — בלי «שמור פרטים»
  const saveDetails = (el, patch, { refresh = false } = {}) => saveInCard(el, async () => {
    await updateProcessFlow(el.closest('[data-pm-flow]').dataset.pmFlow, patch);
    if (refresh) rerender();
  });
  const fieldPatch = {
    'pm-edit-name': (el) => ({ name: el.value }),
    'pm-edit-days': (el) => ({ shelfLifeDays: el.value }),
    'pm-edit-frozen-days': (el) => ({ frozenShelfLifeDays: el.value }),
    'pm-edit-yield': (el) => ({ expectedYieldPct: el.value }),
  };
  for (const [cls, patchOf] of Object.entries(fieldPatch)) {
    container.querySelectorAll(`.${cls}`).forEach((el) => {
      el.addEventListener('change', () => saveDetails(el, patchOf(el), { refresh: cls === 'pm-edit-name' }));
    });
  }
  container.querySelectorAll('.pm-edit-category').forEach((select) => {
    const save = (id) => saveDetails(select, { recipeCategoryId: id }, { refresh: true });
    select.addEventListener('change', () => {
      if (select.value === '__new') askNewCategory(select, select.dataset.before, save);
      else save(select.value);
    });
  });
  container.querySelectorAll('.pm-link-flow').forEach((box) => {
    box.addEventListener('change', () => saveDetails(box, {
      linkedProductFlowIds: [...box.closest('[data-pm-flow]').querySelectorAll('.pm-link-flow:checked')].map((input) => input.value),
    }));
  });

  container.querySelectorAll('.pm-edit-recipe').forEach((select) => {
    const before = select.value;
    select.addEventListener('change', () => {
      if (before && !confirm('להחליף מתכון? החומרים מהמתכון הקודם יוחלפו. חומרים שהוספת מהספק נשארים.')) {
        select.value = before;
        return;
      }
      saveDetails(select, { recipeId: select.value }, { refresh: true });
    });
  });

  // רק כיוון אחד: התזרים לפי המתכון, או המתכון לפי התזרים
  container.querySelectorAll('.pm-edit-follow-prep, .pm-edit-push-prep').forEach((box) => {
    box.addEventListener('change', () => {
      const card = box.closest('[data-pm-flow]');
      const push = box.classList.contains('pm-edit-push-prep');
      const warning = !box.checked ? ''
        : push ? (box.dataset.recipeHasPrep === '1' ? 'במתכון כבר יש דרך הכנה. היא תוחלף בשלבים של התזרים הזה. להמשיך?' : '')
          : (card.querySelector('.pm-step-row') ? 'השלבים שבתזרים יוחלפו בדרך ההכנה של המתכון. להמשיך?' : '');
      if (warning && !confirm(warning)) {
        box.checked = false;
        return;
      }
      const other = card.querySelector(push ? '.pm-edit-follow-prep' : '.pm-edit-push-prep');
      if (box.checked && other) other.checked = false;
      saveDetails(box, {
        followRecipePrep: !!card.querySelector('.pm-edit-follow-prep')?.checked,
        pushToRecipePrep: !!card.querySelector('.pm-edit-push-prep')?.checked,
      }, { refresh: true });
    });
  });

  container.querySelectorAll('.pm-delete').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!confirm('למחוק את תזרים החומר? אצוות שכבר נוצרו נשארות במעקב.')) return;
      try {
        await deleteProcessFlow(btn.dataset.flowId);
        setOpenProcessEdit('');
        showToast('התזרים נמחק');
        rerender();
      } catch (err) {
        showToast(err.message || 'שגיאה');
      }
    });
  });

  container.querySelectorAll('.pm-start').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (container.dataset.pmStarting === '1') return;
      container.dataset.pmStarting = '1';
      btn.disabled = true;
      try {
        const { flowId } = btn.dataset;
        const start = async (opts) => {
          const runId = await startMaterialRun(flowId, opts);
          container.dataset.view = 'run';
          container.dataset.runId = String(runId);
          rerender();
        };
        const plan = await materialStartPlan(flowId);
        if (plan) openStartModal(plan, start);
        else await start(); // בלי מתכון אין מה להכפיל
        delete container.dataset.pmStarting;
        btn.disabled = false;
      } catch (err) {
        delete container.dataset.pmStarting;
        btn.disabled = false;
        showToast(err.message || 'שגיאה');
      }
    });
  });

  const openRun = (runId) => {
    container.dataset.view = 'run';
    container.dataset.runId = String(runId);
    rerender();
  };
  container.querySelectorAll('.pm-run-more').forEach((btn) => {
    btn.addEventListener('click', async (event) => {
      event.stopPropagation();
      const detail = await getProcessRunDetail(btn.dataset.id);
      if (!detail) return;
      const { run, flow } = detail;
      openActionsMenu(`${run.flowName || 'חומר'} · ${run.processBatchCode || run.batchNumber || ''}`, [
        ['open', '📂 פתיחה'],
        ...(run.status === 'active' ? [['finish', '✓ סיום האצווה']] : []),
        ...processRunActions(run, flow, { canSplit: (await splitTargets(run.flowId)).length > 1 }),
        ['report', '📄 דוח אצווה ועקיבות'],
        ['delete', '🗑 מחיקה', true],
      ], async (act) => {
        if (act === 'open') openRun(run.id);
        else if (act === 'finish') await onFinish?.(run);
        else if (act === 'report') (await import('./trace-report.js?v=822')).openBatchReport(run.id);
        else if (act === 'delete') await onDelete?.(run);
        else await runProcessAction(act, run.id, rerender);
      });
    });
  });
  container.querySelectorAll('.pm-flow-more').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const flow = (await listProcessFlows()).find((row) => String(row.id) === btn.dataset.id);
      if (!flow) return;
      openActionsMenu(flow.name, [
        ['opening', '🧊 אצווה שכבר מוכנה במקרר'],
        ['edit', '✏️ הגדרת התזרים'],
      ], (act) => {
        if (act === 'opening') return openOpeningStockModal(flow, openRun);
        goToProcessEdit(flow.id);
        return rerender();
      });
    });
  });

  container.querySelectorAll('.pm-report-row').forEach((row) => {
    const open = () => openRun(row.dataset.runId);
    row.addEventListener('click', open);
    row.addEventListener('keydown', (event) => {
      if (event.target !== row) return;
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        open();
      }
    });
  });

  bindProcessFlowBuilder(container, rerender);
}

function allocationLinesHTML(rows, { removable = false, source = false } = {}) {
  if (!rows?.length) return '<p class="form-hint" style="margin:0">עדיין אין שיוך למוצר</p>';
  return `
    <ul class="flow-portion-batch-list">
      ${rows.map((row) => `
        <li class="flow-portion-batch-item">
          <span class="flow-portion-batch-name">${escapeHtml(source ? (row.productFlowName || 'מוצר') : (row.flowName || 'חומר'))}</span>
          <span class="flow-portion-batch-weight">${escapeHtml(source ? (row.productBatchNumber || '') : (row.sourceCode || ''))}</span>
          <span class="flow-portion-batch-extra">${row.pct != null ? `${formatDecimal(row.pct)}%` : ''} · ${formatDecimal(row.kg)} ק״ג</span>
          ${removable ? `<button type="button" class="btn btn-danger btn-sm pm-remove-use" data-alloc-id="${escapeHtml(row.id)}">הסר</button>` : ''}
        </li>`).join('')}
    </ul>`;
}

function endQuantityTotal(preview, uses) {
  return resolveEndQuantities({
    fromRecipe: preview.fromRecipe,
    recipeKg: preview.recipeKg,
    materialUses: uses,
    pullKg: preview.pullKg,
    losesWeight: false,
    outputKg: null,
  }).inputKg;
}

export function processEndQuantityHTML(preview) {
  const uses = (preview.materials || []).map((row) => ({ kg: row.kg }));
  const total = endQuantityTotal(preview, uses);
  const materialFields = (preview.materials || []).map((row) => `
    <div class="form-group">
      <label>${escapeHtml(row.name)} (ק״ג)</label>
      <input type="number" class="pm-end-kg" min="0.001" step="0.001" inputmode="decimal" data-material-id="${escapeHtml(row.id)}" data-material-name="${escapeHtml(row.name)}" value="${row.kg ?? ''}">
    </div>`).join('');
  const fallback = !preview.fromRecipe && !(preview.materials || []).length ? `
    <div class="form-group">
      <label>כמה ק״ג מכלל החומר</label>
      <input type="number" class="pm-end-kg" min="0.001" step="0.001" inputmode="decimal" data-material-id="" data-material-name="חומר גלם">
    </div>` : '';
  return `
    <div class="card pm-end-quantity" id="pm-end-quantity" data-from-recipe="${preview.fromRecipe ? '1' : '0'}" data-recipe-kg="${preview.recipeKg || 0}" data-pull-kg="${preview.pullKg || 0}">
      <div class="card-title">כמות בסוף</div>
      ${preview.autoWeight ? `<p class="pm-auto-weight">⚖️ המשקל חושב לבד מהמתכון${preview.multiplier && preview.multiplier !== 1 ? ` (×${formatDecimal(preview.multiplier)})` : ''}: <strong>${formatDecimal(preview.outputKg)} ק״ג</strong>. שקלתם משהו אחר? תקנו למטה.</p>` : (preview.fromRecipe && !(Number(preview.outputKg) > 0) ? '<p class="form-hint" style="margin-top:0">⚖️ אם לא תרשמו כמות — בסוף התהליך היא תירשם לבד לפי המתכון.</p>' : '')}
      ${preview.fromRecipe ? `
        <p class="form-hint" style="margin-top:0">משקל המתכון כולו: <strong>${formatDecimal(preview.recipeKg)} ק״ג</strong></p>` : `
        <p class="form-hint" style="margin-top:0">כמה מכל חומר גלם. הסה״כ הוא החיבור של כולם.</p>
        ${materialFields}
        ${fallback}`}
      ${Number(preview.pullKg) > 0 ? `<p class="form-hint">נמשך מתזרימים אחרים: ${formatDecimal(preview.pullKg)} ק״ג, וזה נכלל בסך.</p>` : ''}
      <p class="form-hint" id="pm-end-total">סה״כ חומר גלם: ${total ? `${formatDecimal(total)} ק״ג` : 'עדיין אין כמות'}</p>
      ${preview.losesWeight ? `
        <div class="form-group">
          <label for="pm-end-output">כמות לאחר עיבוד (ק״ג)</label>
          <input type="number" id="pm-end-output" min="0.001" step="0.001" inputmode="decimal" value="${preview.outputKg ?? ''}">
          <p class="form-hint">באפייה או בישול. זה מה שנשאר לשימוש.</p>
        </div>` : (preview.fromRecipe ? `
        <div class="form-group">
          <label for="pm-end-weighed">משקל בפועל (ק״ג)</label>
          <input type="number" id="pm-end-weighed" min="0.001" step="0.001" inputmode="decimal" value="${preview.outputKg || total || ''}">
        </div>` : '<p class="form-hint">בלי אפייה או בישול הכמות נשארת כמו שנכנסה.</p>')}
      <button type="button" class="btn btn-primary btn-sm" id="pm-end-save" style="width:100%">שמור כמות</button>
    </div>`;
}

/** ק״ג ריק: כל הכמות של החומר, או מה שנשאר אחרי מנות עם ק״ג. לחומר בלי כמות במתכון צריך לרשום. */
function lotRowHTML(material, lot = {}, emptyKg = 'ק״ג') {
  const inputHtml = `<input type="text" class="pm-lot-code" value="${escapeHtml(lot.code || '')}" placeholder="מנה / תוקף" aria-label="מספר מנה או תוקף של ${escapeHtml(material.name || '')}" autocomplete="off" dir="ltr">`;
  return `
    <div class="pm-lot-row">
      ${renderLotPickerFieldHTML({ inputHtml, rawMaterialId: material.rawMaterialId || null, materialName: material.name, suggestEarliest: true, expiry: true })}
      <input type="number" class="pm-lot-kg" min="0.001" step="0.001" inputmode="decimal" value="${lot.kg ?? ''}" placeholder="${emptyKg}" aria-label="ק״ג" title="${emptyKg === 'ק״ג' ? 'כמה ק״ג' : 'ריק = כל הכמות של החומר'}">
    </div>`;
}

function lotRowsHTML(material, saved) {
  const lots = saved?.lots?.length ? saved.lots : [{ id: '', code: '', kg: '' }];
  const empty = !(Number(material.quantity) > 0) ? 'ק״ג' : (lots.length > 1 ? 'היתר' : 'הכול');
  return lots.map((lot) => lotRowHTML(material, lot, empty)).join('');
}

function qtyLabel(value, unit) {
  return `${formatDecimal(value)}${unit ? ` ${escapeHtml(unit)}` : ''}`;
}

/** כמה מנות באצווה + מחשבון יחס לפי חומר */
function findPull(pulls, ing) {
  return (pulls || []).find((p) => (p.recipeIngredientId && String(p.recipeIngredientId) === String(ing.key))
    || String(p.name).trim() === String(ing.name).trim()) || null;
}

/** כמות בק״ג → ביחידת החומר במתכון (גרם ×1000) */
function kgToUnit(kg, unit) {
  return /גרם|גר׳|גר'|^גר$|gr|^g$/i.test(String(unit || '').trim()) ? Math.round(kg * 1000) : kg;
}

/** «כמה תפוחים מבושלים נכנסו» — מספר אחד: ממנו מחושבות המנות, והכמות נמשכת מהאצווה שלה */
function pullBoxHTML(scale, pulls) {
  if (!pulls?.length) return '';
  return pulls.map((p) => {
    const ing = scale.ingredients.find((row) => findPull([p], row));
    const source = escapeHtml(p.sourceFlowName || p.name);
    const short = p.neededKg > p.pulledKg + 0.0005;
    return `
      <div class="pm-pull-auto${short ? ' is-short' : ''}">
        <div class="pm-pull-auto-head">🔗 <strong>${source}</strong> <small>במקום «${escapeHtml(p.name)}» במתכון</small></div>
        ${ing && p.usableKg > 0 ? `
        <div class="pm-scale-row">
          <input type="number" class="pm-scale-input pm-pull-qty" min="0.001" step="any" inputmode="decimal" placeholder="כמה ק״ג" aria-label="כמה ק״ג ${source}" value="${p.pulledKg > 0 ? p.pulledKg : ''}" data-key="${escapeHtml(ing.key)}" data-grams="${kgToUnit(1, ing.unit) === 1000 ? '1' : ''}" data-base-kg="${p.baseKg}" data-usable="${p.usableKg}">
          <span>ק״ג</span>
          <button type="button" class="btn btn-primary btn-sm pm-pull-qty-save">שמור</button>
          ${Math.abs(p.usableKg - p.pulledKg) > 0.0005 ? `<button type="button" class="btn btn-secondary btn-sm pm-pull-all" data-key="${escapeHtml(ing.key)}" data-qty="${kgToUnit(p.usableKg, ing.unit)}">הכול (${formatDecimal(p.usableKg)})</button>` : ''}
        </div>` : ''}
        <div class="pm-pull-auto-left" data-pull-note>${pullNoteHTML({ kg: p.pulledKg, baseKg: p.baseKg, usableKg: p.usableKg })}</div>
        ${p.pulledKg > 0 && Math.abs(p.neededKg - p.pulledKg) > 0.0005 ? `<div class="pm-pull-auto-line stock-out">לפי ×${formatDecimal(scale.multiplier)} צריך ${formatDecimal(p.neededKg)} ק״ג, ונמשכו ${formatDecimal(p.pulledKg)}. לחצו «שמור» כדי לחשב לפי מה שנמשך.</div>` : ''}
        ${p.pulled.length ? `<div class="pm-pull-auto-line">${p.pulled.map((x) => `<bdi>${escapeHtml(x.code || '')}</bdi> · ${formatDecimal(x.kg)} ק״ג <button type="button" class="btn btn-secondary btn-sm pm-remove-pull" data-alloc-id="${escapeHtml(x.id)}">בטל</button>`).join(' ')}</div>` : ''}
      </div>`;
  }).join('');
}

/** 621.6 ק״ג ← = 6 מנות · נשארו 296 ק״ג */
function pullNoteHTML({ kg, baseKg, usableKg }) {
  if (!(usableKg > 0)) return 'אין אצווה פתוחה עם כמות. קודם רושמים משקל בתזרים שלה.';
  if (!(kg > 0)) return `יש <strong>${formatDecimal(usableKg)} ק״ג</strong>. מנה אחת = ${formatDecimal(baseKg)} ק״ג`;
  if (kg > usableKg + 0.0005) return `<span class="stock-out">יש רק ${formatDecimal(usableKg)} ק״ג</span>`;
  const left = Math.round((usableKg - kg) * 1000) / 1000;
  return `= <strong>${formatDecimal(Math.round((kg / baseKg) * 100) / 100)} מנות</strong> · ${left > 0 ? `נשארו לך עוד <strong>${formatDecimal(left)} ק״ג</strong>` : 'הכול נלקח'}`;
}

/** «×3 כמו בפעם הקודמת» — בראש האצווה, עם דרך חזרה */
export function lastMultiplierHTML(run) {
  const last = run?.status === 'active' ? run.lastMultiplier : null;
  if (!(Number(last?.value) > 0)) return '';
  const now = Number(run.recipeMultiplier) || 1;
  const x = `×${formatDecimal(last.value)}`;
  if (now === Number(last.value)) {
    return `<p class="pm-last-mult"><span><strong>${x}</strong> כמו בפעם הקודמת</span><button type="button" class="btn btn-secondary btn-sm" data-mult="1">חזור ל-×1</button></p>`;
  }
  if (now !== 1) return '';
  return `<p class="pm-last-mult"><span>בפעם הקודמת: <strong>${x}</strong>${last.reason ? `<br><small>${escapeHtml(last.reason)}</small>` : ''}</span><button type="button" class="btn btn-secondary btn-sm" data-mult="${Number(last.value)}">עבור ל-${x}</button></p>`;
}

export function processScaleCardHTML(scale, pulls = []) {
  if (!scale) return '';
  const m = scale.multiplier;
  const firstPulled = scale.ingredients.find((ing) => findPull(pulls, ing));
  const selectedName = scale.anchor?.name || firstPulled?.name || null;
  const quick = [1, 2, 3, 4].map((n) => `
      <button type="button" class="pm-scale-quick${m === n && !scale.anchor ? ' is-active' : ''}" data-mult="${n}">×${n}</button>`).join('');
  return `
    ${pullBoxHTML(scale, pulls)}
    <div class="pm-scale" id="pm-scale">
      <div class="pm-scale-head">
        <strong>🧮 כמה מנות מתכון</strong>
        <span class="pm-scale-now">×${formatDecimal(m)}${scale.anchor ? ` · לפי ${escapeHtml(scale.anchor.name)} ${qtyLabel(scale.anchor.quantity, scale.anchor.unit)}` : ''}</span>
      </div>
      <div class="pm-scale-row">
        ${quick}
        <input type="number" id="pm-scale-mult" class="pm-scale-input" min="0.01" step="0.5" inputmode="decimal" value="${formatDecimal(m)}" aria-label="מספר מנות">
        <button type="button" class="btn btn-primary btn-sm" id="pm-scale-save">שמור</button>
      </div>
      <details class="pm-scale-calc"${scale.anchor && !firstPulled ? ' open' : ''}>
        <summary>או לפי כמות של חומר (מחשבון יחס)</summary>
        <div class="pm-scale-row">
          <select id="pm-scale-ing" class="pm-scale-select">
            ${scale.ingredients.map((ing) => `<option value="${escapeHtml(ing.key)}" data-base="${ing.quantity}" data-unit="${escapeHtml(ing.unit)}"${selectedName === ing.name ? ' selected' : ''}>${findPull(pulls, ing) ? '🔗 ' : ''}${escapeHtml(ing.name)} (במתכון ${qtyLabel(ing.quantity, ing.unit)})</option>`).join('')}
          </select>
          <input type="number" id="pm-scale-qty" class="pm-scale-input" min="0.001" step="0.001" inputmode="decimal" placeholder="כמה יש" value="${scale.anchor ? scale.anchor.quantity : ''}">
          <button type="button" class="btn btn-primary btn-sm" id="pm-scale-calc-save">חשב ושמור</button>
        </div>
        <p class="form-hint" id="pm-scale-calc-preview" style="margin:4px 0 0">בוחרים חומר, רושמים כמה יש ממנו — וכל שאר החומרים מתעדכנים לפי אותו יחס.</p>
      </details>
      <table class="pm-scale-table">
        <thead><tr><th>חומר</th><th>במתכון</th><th>לאצווה ×${formatDecimal(m)}</th></tr></thead>
        <tbody>
          ${scale.ingredients.map((ing) => `
          <tr${scale.anchor?.name === ing.name ? ' class="is-anchor"' : ''}>
            <td>${findPull(pulls, ing) ? '🔗 ' : ''}${escapeHtml(ing.name)}</td>
            <td>${qtyLabel(ing.quantity, ing.unit)}</td>
            <td><strong>${qtyLabel(ing.scaled, ing.unit)}</strong></td>
          </tr>`).join('')}
        </tbody>
      </table>
    </div>`;
}

function kgSum(rows) {
  return (rows || []).reduce((sum, row) => sum + (Number(row?.kg) > 0 ? Number(row.kg) : 0), 0);
}

/** מאיפה בא התוקף: התזרים / הקפאה / ידני */
export function processExpirySourceText(run, flow) {
  if (run?.frozenAt) {
    return `קפוא מ־${formatDate(run.frozenAt)}${flow?.frozenShelfLifeDays ? ` · ${flow.frozenShelfLifeDays} ימים בהקפאה` : ''}`;
  }
  const days = Number(flow?.shelfLifeDays);
  if (!run?.expiresAt) return days > 0 ? '' : 'אין ימי תוקף בתזרים — מגדירים ב«בנייה»';
  if (days > 0 && run.date && addDaysToISO(run.date, days) === run.expiresAt) return `${days} ימים מהתזרים`;
  return 'נקבע ביד';
}

/** שורת תוקף אחת: מחושב מבניית התזרים, בלי שדה למילוי. «🧊 הקפאתי» אם הוגדרו ימי הקפאה. */
export function processExpiryLineHTML(run, flow, today) {
  const status = run?.expiresAt ? expiryStatus(run.expiresAt, today) : '';
  const src = processExpirySourceText(run, flow);
  const canFreeze = !run?.frozenAt && Number(flow?.frozenShelfLifeDays) > 0 && !run?.closedManually;
  const byFlow = !run?.expiresAt && Number(flow?.shelfLifeDays) > 0 && run?.date ? addDaysToISO(run.date, Number(flow.shelfLifeDays)) : null;
  const freezeTo = canFreeze ? frozenExpiry(today, flow.frozenShelfLifeDays, run.expiresAt || null) : null;
  return `
      <div class="pm-expiry-line pm-expiry--${status || 'none'}">
        <span class="pm-expiry-main">📅 <strong>${escapeHtml(expiryLabel(run, today))}</strong>${src ? ` <small>· ${escapeHtml(src)}</small>` : ''}</span>
        <span class="pm-expiry-actions">
          ${byFlow ? `<button type="button" class="btn btn-primary btn-sm" id="pm-expiry-set" data-date="${byFlow}">קבע ${escapeHtml(formatDate(byFlow))}</button>` : ''}
          ${canFreeze ? `<button type="button" class="btn btn-secondary btn-sm pm-freeze" id="pm-freeze" title="התוקף יעבור ל־${escapeHtml(formatDate(freezeTo))}">🧊 הקפאתי</button>` : ''}
          ${run?.frozenAt ? '<button type="button" class="btn btn-secondary btn-sm pm-unfreeze" id="pm-unfreeze">בטל הקפאה</button>' : ''}
          <details class="pm-expiry-edit">
            <summary title="שינוי תוקף ביד" aria-label="שינוי תוקף ביד">✏️</summary>
            <input type="date" id="pm-expires" value="${run?.expiresAt || ''}" aria-label="תוקף">
          </details>
        </span>
      </div>`;
}

/** חומר שנמשך מתזרים אחר — מספר המנה שלו הוא האצווה שלו, לא ממלאים כאן */
const needsLot = (row) => row.kind !== 'process' && !(Number(row.pullFlowId) > 0);

/** טבלה צפופה: שורה לכל חומר גלם — מספר מנה + ק״ג, שמירה אחת לכולם */
export function materialLotsTableHTML(run, materials, mult = 1) {
  const own = (materials || []).filter(needsLot);
  if (!own.length) return '';
  const hasCode = (m) => (run.materialLots || []).some((g) => String(g.materialId) === String(m.id) && (g.lots || []).some((l) => String(l.code || '').trim()));
  const missing = own.filter((m) => !hasCode(m)).length;
  return `
      <div class="pm-lots-head-row">
        <span class="run-portions-subsection-title" style="margin:0">חומרים ומספרי מנה</span>
        <span class="${missing ? 'pm-lots-count is-missing' : 'pm-lots-count is-ok'}">${missing ? `⚠ חסרים ${missing}/${own.length}` : `✓ ${own.length}/${own.length}`}</span>
      </div>
      <div class="pm-lots-table" role="table" aria-label="מספרי מנה של חומרי הגלם">
        ${own.map((material) => {
          const saved = (run.materialLots || []).find((row) => String(row.materialId) === String(material.id));
          const qty = material.quantity ? Math.round(material.quantity * mult * 1000) / 1000 : null;
          const expired = (saved?.lots || []).filter((l) => lotExpired(l, run.date));
          return `
          <div class="pm-material-lots pm-lots-tr${hasCode(material) ? ' is-ok' : ' is-missing'}${expired.length ? ' is-expired' : ''}" role="row" data-material-id="${escapeHtml(material.id)}" data-raw-material-id="${escapeHtml(material.rawMaterialId ?? '')}" data-material-name="${escapeHtml(material.name)}"${Number(material.quantity) > 0 ? ' data-has-qty="1"' : ''}>
            <div class="pm-lots-name" role="cell">
              <strong>${escapeHtml(material.name)}</strong>
              ${material.past ? '<small>לא במתכון הנוכחי</small>' : ''}
              ${qty ? `<small>${formatDecimal(qty)} ${escapeHtml(material.unit || '')}</small>` : ''}
              ${saved?.auto ? '<small class="pm-lot-auto" title="נרשם לבד לפי התוקף הישן ביותר. שמירה = אישור ביד">🤖 אוטומטי</small>' : ''}
              ${expired.length ? '<small class="pm-lot-bad">⛔ פג תוקף</small>' : ''}
              ${saved?.short ? `<small class="pm-lot-bad">חסר ${formatDecimal(saved.short.qty)} ${escapeHtml(saved.short.unit || '')}</small>` : ''}
            </div>
            <div class="pm-lots-cells" role="cell">${lotRowsHTML(material, saved)}</div>
            <button type="button" class="pm-add-lot" title="עוד מנת אריזה לחומר הזה" aria-label="עוד מנת אריזה ל${escapeHtml(material.name)}">＋</button>
          </div>`;
        }).join('')}
      </div>
      <div class="pm-lots-actions">
        <button type="button" class="btn btn-primary btn-sm" id="pm-save-all-lots">💾 שמור מספרי מנה</button>
        <button type="button" class="btn btn-secondary btn-sm pm-fill-last">↺ כמו בפעם הקודמת</button>
      </div>
      ${own.some((m) => Number(m.quantity) > 0) ? '<p class="form-hint pm-lots-hint">ק״ג ריק = כל הכמות שכתובה מתחת לשם. ממלאים ק״ג רק כשמשתמשים בכמה מנות.</p>' : ''}
      ${missing ? '<p class="form-hint pm-lots-hint">בלי מספרי מנה אין עקיבות בביקורת. 📷 לסריקה, 📅 לתוקף כשאין מספר, או «אחרונים» למילוי מהיר.</p>' : ''}`;
}

function stockRowsTableHTML(rows, { showLeft = true } = {}) {
  return `
    <table class="stock-table pm-stock-table">
      <thead><tr><th>חומר</th><th>יורד</th>${showLeft ? '<th>נשאר</th>' : ''}</tr></thead>
      <tbody>${rows.map((r) => `
        <tr>
          <td><span class="stock-name">${escapeHtml(r.name)}</span>${r.codes?.length ? `<span class="stock-sub">מנה ${r.codes.map((c) => `<bdi>${escapeHtml(c)}</bdi>`).join(', ')}</span>` : ''}${r.missing ? `<span class="stock-lowtag">חסר במלאי ${formatDecimal(r.missing)} ${escapeHtml(r.missingUnit)}</span>` : ''}</td>
          <td class="stock-num">${formatDecimal(r.qty)} ${escapeHtml(r.unit)}</td>
          ${showLeft ? `<td class="stock-num">${formatDecimal(r.left)}</td>` : ''}
        </tr>`).join('')}</tbody>
    </table>`;
}

/** בכרטיס האצווה: מה ירד מהמלאי, או כפתור להורדה אם עוד לא ירד. */
export function processStockSectionHTML(run) {
  const issue = run?.stockIssue;
  if (!issue?.lines?.length) {
    return runCanIssueStock(run)
      ? '<button type="button" class="btn btn-primary btn-sm" id="pm-stock-issue">📦 הורד חומרים מהמלאי</button>'
      : '';
  }
  const changed = issue.basis && issue.basis !== stockIssueBasis(run);
  const rows = issue.lines.map((l) => ({ ...l, codes: (l.lots || []).map((x) => x.code || x.ref).filter(Boolean) }));
  return `
      ${changed ? '<div class="pm-missing-recipe"><span>הכמות או מספרי המנה השתנו אחרי ההורדה מהמלאי</span><button type="button" class="btn btn-primary btn-sm" id="pm-stock-update">עדכן מלאי</button></div>' : ''}
      <details class="pm-stock-done">
        <summary>📦 ירד מהמלאי: ${rows.length === 1 ? 'חומר אחד' : `${rows.length} חומרים`}${issue.short?.length ? ` · <span class="stock-out">חסרו ${issue.short.length}</span>` : ''}</summary>
        ${stockRowsTableHTML(rows, { showLeft: false })}
        ${issue.short?.length ? `<p class="stock-sub">לא היה מספיק: ${issue.short.map((s) => `${escapeHtml(s.name)} ${formatDecimal(s.qty)} ${escapeHtml(s.unit)}`).join(' · ')}</p>` : ''}
        <button type="button" class="btn btn-secondary btn-sm" id="pm-stock-undo">↩ החזר למלאי</button>
      </details>`;
}

/** חלון «מה יורד מהמלאי» — אישור בלחיצה אחת. auto: נפתח לבד בסוף התהליך, ורק אם יש מה להוריד. */
export async function offerProcessStockIssue(runId, { auto = false, onDone = null } = {}) {
  try {
    const run = await getProductionRun(runId, { normalize: false });
    if (!runCanIssueStock(run) || run.stockIssue?.lines?.length) return false;
    const plan = await previewProcessStock(runId);
    if (!plan.lines.length) {
      if (!auto) showToast('אף חומר של האצווה לא נמצא במלאי');
      return false;
    }
    openModal({
      title: `📦 הורדה מהמלאי · ${run.processBatchCode || run.batchNumber || ''}`,
      bodyHTML: `
        ${stockRowsTableHTML(plan.rows)}
        ${plan.skipped.length ? `
        <details class="pm-stock-skipped"><summary>לא יורדים: ${plan.skipped.length}</summary>
          <ul>${plan.skipped.map((s) => `<li>${escapeHtml(s.name)} <span class="stock-sub">${escapeHtml(s.why)}</span></li>`).join('')}</ul>
        </details>` : ''}`,
      footerHTML: `
        <button type="button" class="btn btn-secondary modal-cancel">לא עכשיו</button>
        <button type="button" class="btn btn-primary" id="pm-stock-confirm">הורד מהמלאי</button>`,
    });
    document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);
    const btn = document.getElementById('pm-stock-confirm');
    btn.addEventListener('click', async () => {
      if (btn.disabled) return;
      btn.disabled = true;
      try {
        const { rows } = await issueProcessStock(runId);
        closeModal();
        showToast(`ירדו מהמלאי ${rows.length === 1 ? 'חומר אחד' : `${rows.length} חומרים`} ✓`);
        onDone?.();
      } catch (err) {
        closeModal();
        showToast(err.message || 'ההורדה מהמלאי נכשלה');
      }
    });
    return true;
  } catch (err) {
    console.warn('process stock', err);
    if (!auto) showToast(err.message || 'שגיאה');
    return false;
  }
}

/**
 * החלקים של מסך אצוות חומר: מספרים, כפתורי רישום וסעיפים סגורים.
 * המסגרת עצמה (כותרת, שלבים, זמנים, ניקיון) משותפת לאצוות מוצר — ב-process.js.
 */
export async function processStationParts(run) {
  if (!isProcessRun(run)) return null;
  const detail = await getProcessRunDetail(run.id);
  const fresh = detail?.run || await getProductionRun(run.id, { normalize: false }) || run;
  const flow = detail?.flow;
  const today = todayISO();
  const left = processRemainingKg(fresh);
  const avg = fresh.flowId ? await flowRollingAverage(fresh.flowId) : null;
  const siblings = fresh.flowId
    ? (await openProcessRunsForFlow(fresh.flowId)).filter((item) => Number(item.id) !== Number(fresh.id) && item.remainingKg > 0)
    : [];
  const scale = await processRecipeScale(fresh);
  const recipePulls = scale ? await processRecipePulls(fresh) : [];
  const mult = scale?.multiplier || 1;
  const materials = runMaterials(flow, fresh);
  const allFlows = materials.some((row) => row.kind === 'process') ? await listProcessFlows() : [];
  const pullBlocks = [];
  for (const material of materials.filter((row) => row.kind === 'process')) {
    const source = await resolveProcessSource(material, allFlows);
    const open = source ? (await openProcessRunsForFlow(source.id)).filter((item) => item.remainingKg > 0) : [];
    pullBlocks.push({ material, open });
  }
  const preview = await processEndQuantityPreview(fresh);
  const out = Number(fresh.outputKg) > 0 ? Number(fresh.outputKg) : null;
  const planned = out ? null : await processAutoWeightKg(fresh);
  const own = materials.filter(needsLot);
  const doubles = findPullDoubles(flow, allFlows);
  const notPulled = recipePulls.filter((p) => p.neededKg > p.pulledKg + 0.0005);
  const hasLot = (m) => (fresh.materialLots || []).some((g) => String(g.materialId) === String(m.id) && (g.lots || []).some((l) => String(l.code || '').trim()));
  const missing = own.filter((m) => !hasLot(m)).length;
  const isPulled = (m) => (fresh.processPulls || []).some((p) => Number(p.sourceFlowId) === Number(m.sourceFlowId) || [m.sourceFlowName, m.name].includes(p.sourceFlowName));
  const unpulled = pullBlocks.filter(({ material }) => !isPulled(material)).length;
  const autoGroups = (fresh.materialLots || []).filter((g) => g.auto);
  const expiredLots = (fresh.materialLots || []).filter((g) => (g.lots || []).some((l) => lotExpired(l, fresh.date))).length;
  const lotsValue = [
    expiredLots ? `⛔ פג תוקף: ${expiredLots}` : '',
    autoGroups.some((g) => g.short) ? 'אין מספיק במחסן' : '',
    missing ? `חסרים ${missing} מתוך ${own.length}` : (own.length ? `✓ ${own.length}${autoGroups.length ? ' אוטומטי' : ''}` : ''),
    unpulled ? `${unpulled} לא נמשכו מתזרים` : '',
    !materials.length ? (fresh.supplierLots ? '✓ נרשמו' : 'לא נרשמו') : '',
  ].filter(Boolean).join(' · ');
  const issue = fresh.stockIssue;
  const stockChanged = !!issue?.lines?.length && issue.basis && issue.basis !== stockIssueBasis(fresh);
  const stockHTML = processStockSectionHTML(fresh);
  const usedKg = kgSum(fresh.processAllocations);
  const wasteKg = kgSum(fresh.processWaste);
  const noExpiry = !fresh.expiresAt && Number(flow?.shelfLifeDays) > 0;
  const expired = !!fresh.expiresAt && expiryStatus(fresh.expiresAt, today) === 'expired';
  const kg = (n) => `${formatDecimal(n)} ק״ג`;
  return {
    top: lastMultiplierHTML(fresh),
    note: [fresh.closedManually ? 'נגמר' : '', fresh.mixedFrom?.length ? `עורבב מ־${fresh.mixedFrom.map((code) => escapeHtml(code)).join(' + ')}` : ''].filter(Boolean).join(' · '),
    actions: processRunActions(fresh, flow, { canSplit: fresh.status === 'completed' && (await splitTargets(fresh.flowId)).length > 1 }),
    nums: [
      { key: 'weight', label: out ? 'כמות' : 'מתוכנן', value: out || planned ? kg(out || planned) : '—' },
      { key: 'went', label: 'נשאר', value: left != null ? kg(left) : '—' },
      { key: 'weight', label: fresh.frozenAt ? '🧊 תוקף' : (expired ? 'פג תוקף' : 'תוקף'), value: fresh.expiresAt ? formatDate(fresh.expiresAt) : (noExpiry ? 'חסר' : '—'), warn: noExpiry || expired },
      { key: 'weight', label: 'עלות לק״ג', value: moneyLabel(fresh.costPerKg) },
    ],
    adds: [
      ...recipePulls.map((p) => ({ key: 'scale', focus: '.pm-pull-qty', label: `🔗 ${escapeHtml(p.sourceFlowName || p.name)}` })),
      ...(scale ? [{ key: 'scale', label: `🧮 פעמים ×${formatDecimal(mult)}` }] : []),
      { key: 'lots', label: '🔢 מספרי מנה' },
      { key: left == null ? 'weight' : 'went', focus: left == null ? '#pm-end-output' : '#pm-waste-kg', label: '🔻 + פחת', toast: left == null ? 'קודם שומרים משקל, ואז רושמים פחת' : '' },
    ],
    sections: [
      {
        key: 'lots',
        title: 'חומרים ומספרי מנה',
        value: lotsValue,
        warn: missing > 0 || unpulled > 0 || doubles.length > 0 || expiredLots > 0 || autoGroups.some((g) => g.short),
        body: `
          ${doubles.map((d) => runDoubleHTML(flow.id, d)).join('')}
          ${materials.length ? materialLotsTableHTML(fresh, materials, mult) : `
          <div class="form-group">
            <label for="pm-supplier-lots">מספרי מנה של היצרן</label>
            <textarea id="pm-supplier-lots" rows="2" placeholder="מספר מהאריזה, שורה לכל מנה">${escapeHtml(fresh.supplierLots || '')}</textarea>
          </div>`}
          ${pullBlocks.map(({ material, open }) => `
          <div class="pm-pull" data-material-id="${escapeHtml(material.id)}" style="margin-top:8px">
            <strong>${escapeHtml(material.name)}</strong>
            <p class="form-hint" style="margin:0">משיכה מתזרים אחר. כמה ק״ג נלקחו מהאצווה.</p>
            ${(fresh.processPulls || []).filter((pull) => Number(pull.sourceFlowId) === Number(material.sourceFlowId) || pull.sourceFlowName === material.sourceFlowName || pull.sourceFlowName === material.name).map((pull) => `<p class="form-hint">${escapeHtml(pull.sourceCode || '')} · ${formatDecimal(pull.kg)} ק״ג <button type="button" class="btn btn-danger btn-sm pm-remove-pull" data-alloc-id="${escapeHtml(pull.id)}">הסר</button></p>`).join('')}
            ${open.length ? `
              <div class="form-group">
                <select class="pm-pull-batch">
                  ${open.map((item) => `<option value="${item.id}">${escapeHtml(item.processBatchCode || item.batchNumber)} · נשאר ${formatDecimal(item.remainingKg)} ק״ג</option>`).join('')}
                </select>
              </div>
              <div class="form-group">
                <input type="number" class="pm-pull-kg" min="0.001" step="0.001" inputmode="decimal" placeholder="כמה ק״ג">
              </div>
              <button type="button" class="btn btn-secondary btn-sm pm-pull-save">משוך לאצווה הזו</button>` : '<p class="form-hint">אין אצווה פתוחה בתזרים הזה.</p>'}
          </div>`).join('')}`,
      },
      ...(scale ? [{
        key: 'scale',
        title: 'כמויות לשקילה',
        value: notPulled.length ? `עוד לא נמשך: ${notPulled.map((p) => escapeHtml(p.sourceFlowName || p.name)).join(', ')}` : `×${formatDecimal(mult)} · ${scale.ingredients.length} חומרים`,
        warn: notPulled.length > 0,
        body: `${processScaleCardHTML(scale, recipePulls)}
          ${scale.summary?.portions != null ? `<p class="form-hint">${formatDecimal(scale.summary.portions)} יחידות של ${formatDecimal(scale.summary.unitKg)} ק״ג${scale.summary.afterBakeKg != null ? ` · אחרי אפייה ${kg(scale.summary.afterBakeKg)}` : ''}</p>` : ''}`,
      }] : []),
      {
        key: 'weight',
        title: 'משקל, תוקף ועלות',
        value: out ? kg(out) : 'נרשם בסיום',
        warn: noExpiry && fresh.status === 'completed',
        body: `
          ${processExpiryLineHTML(fresh, flow, today)}
          ${processEndQuantityHTML(preview)}
          <p class="form-hint">עלות חומרים ${moneyLabel(fresh.inputCost)} · ${moneyLabel(fresh.costPerKg)} לק״ג${avg != null ? ` · ממוצע ${formatMoney(avg)}` : ''} · תפוקה ${fresh.yieldPct != null ? `${formatDecimal(fresh.yieldPct)}%` : '—'}</p>
          ${fresh.yieldOutside ? '<p class="form-hint" style="color:var(--warning)">התפוקה רחוקה מהרגיל</p>' : ''}`,
      },
      ...(stockHTML || fresh.status === 'active' ? [{
        key: 'stock',
        title: 'מלאי',
        value: issue?.lines?.length ? (stockChanged ? 'צריך לעדכן' : `✓ ירדו ${issue.lines.length}`) : (fresh.status === 'active' ? 'יורד בסיום' : 'עוד לא ירד'),
        warn: stockChanged,
        body: stockHTML || '<p class="form-hint">החומרים יורדים מהמלאי כשמסיימים את האצווה.</p>',
      }] : []),
      {
        key: 'went',
        title: 'לאן הלך',
        value: [usedKg > 0 ? `נלקח ${kg(usedKg)}` : '', wasteKg > 0 ? `פחת ${kg(wasteKg)}` : ''].filter(Boolean).join(' · ') || 'עוד לא נלקח',
        body: `
          ${allocationLinesHTML(fresh.processAllocations, { removable: true, source: true })}
          <div class="pm-waste-row">
            <input type="number" id="pm-waste-kg" min="0.001" step="0.001" inputmode="decimal" placeholder="פחת ק״ג" aria-label="נזרק / נשפך (ק״ג)">
            <input type="text" id="pm-waste-reason" placeholder="סיבה: נשפך, פג תוקף" aria-label="סיבה">
            <button type="button" class="btn btn-secondary btn-sm" id="pm-add-waste">רשום פחת</button>
          </div>
          ${wasteKg > 0 ? `<p class="form-hint">פחת: ${fresh.processWaste.map((row) => `${formatDecimal(row.kg)} ק״ג${row.reason ? ` ${escapeHtml(row.reason)}` : ''}`).join(' · ')}</p>` : ''}
          ${siblings.length ? `
        <div class="form-group" style="margin-top:8px">
          <label for="pm-mix-with">ערבוב עם אצווה פתוחה של אותו חומר</label>
          <select id="pm-mix-with">
            <option value="">בחר אצווה</option>
            ${siblings.map((item) => `<option value="${item.id}">${escapeHtml(item.processBatchCode || item.batchNumber)} · ${formatDecimal(item.remainingKg)} ק״ג · ${escapeHtml(expiryLabel(item, today))}</option>`).join('')}
          </select>
        </div>
        <button type="button" class="btn btn-secondary btn-sm" id="pm-mix">ערבב לאצווה חדשה</button>
        <p class="form-hint">התוקף של האצווה החדשה הוא המוקדם מבין השתיים. העלות היא ממוצע משוקלל, ורק אם לשתי האצוות יש מחיר.</p>` : ''}`,
      },
    ],
  };
}

/** אותו חומר גם מהמתכון וגם במשיכה — תיקון מתוך האצווה, בלי לעבור לעריכת התזרים */
function runDoubleHTML(flowId, d) {
  return `
    <div class="pm-missing-recipe pm-pull-double">
      <span>⚠ «${escapeHtml(d.targetName)}» רשום פעמיים: גם מהמחסן וגם מ«${escapeHtml(d.sourceName)}».</span>
      <button type="button" class="btn btn-primary btn-sm pm-run-fix-double" data-flow-id="${flowId}" data-target="${escapeHtml(d.targetId)}" data-source="${d.sourceFlowId}">🔗 לקחת רק מ«${escapeHtml(d.sourceName)}»</button>
    </div>`;
}

/** לפני סיום: חומר שלא נמשך, או שרשום פעמיים */
async function finishPullWarningHTML(run) {
  const flow = run.flowId ? await db.flows.get(Number(run.flowId)) : null;
  const doubles = findPullDoubles(flow, (flow?.materials || []).some((m) => m.kind === 'process') ? await listProcessFlows() : []);
  const pending = await pendingPulls(run);
  const missing = pending.length ? [] : (await processRecipePulls(run)).filter((p) => p.neededKg > p.pulledKg + 0.0005);
  const lines = [
    ...doubles.map((d) => `«${d.targetName}» רשום פעמיים, גם מהמחסן וגם מ«${d.sourceName}». כדאי לחזור ולתקן ב«חומרים ומספרי מנה».`),
    ...missing.map((p) => `«${p.sourceFlowName || p.name}»: צריך ${formatDecimal(p.neededKg)} ק״ג, ונמשכו ${formatDecimal(p.pulledKg)}. רושמים ב«כמויות לשקילה».`),
  ];
  const pull = pending.length ? `<label class="run-finish-stock"><input type="checkbox" id="run-finish-pull" checked> לקחת ${pending.map((p) => `${formatDecimal(p.neededKg)} ק״ג «${escapeHtml(p.sourceFlowName || p.name)}»`).join(' ו־')} מהאצווה המוכנה</label>` : '';
  return pull + lines.map((t) => `<p class="stock-out" style="margin:4px 0">⚠ ${escapeHtml(t)}</p>`).join('');
}

/** מה שחלון הסיום צריך לדעת על אצוות חומר: משקל, תוקף, ומה יירד מהמלאי. */
export async function processFinishInfo(runId) {
  const { run, flow } = await getProcessRunDetail(runId);
  const auto = await processAutoWeightKg(run);
  const manual = Number(run.outputKg) > 0 && !run.outputAuto;
  const days = Number(flow?.shelfLifeDays);
  return {
    run,
    kg: manual || !auto ? (Number(run.outputKg) || null) : auto,
    isAuto: !manual && auto > 0,
    expiresAt: run.expiresAt || (days > 0 && run.date ? addDaysToISO(run.date, days) : ''),
    expirySource: processExpirySourceText(run, flow) || (days > 0 ? `${days} ימים מהתזרים` : ''),
  };
}

/** משקל שתוקן בחלון הסיום — לאותם שדות כמו «כמות בסוף». */
async function saveFinishWeight(run, kg) {
  const preview = await processEndQuantityPreview(run);
  const save = (confirmed) => {
    if (preview.losesWeight && (preview.fromRecipe || (run.materialUses || []).length)) {
      return saveProcessEndQuantity(run.id, { outputKg: kg, materialUses: run.materialUses || [], confirmed });
    }
    // בלי בישול: אם נשקל יותר מהמתכון — זה מה שנכנס
    const base = resolveEndQuantities({ fromRecipe: preview.fromRecipe, recipeKg: preview.recipeKg, materialUses: run.materialUses || [], pullKg: preview.pullKg }).inputKg;
    return saveProcessWeights(run.id, { inputKg: Math.max(base || 0, kg), outputKg: kg, confirmed });
  };
  try {
    await save(false);
  } catch (err) {
    if (err.code !== 'yield-confirm') throw err;
    if (!confirm(err.message)) return false;
    await save(true);
  }
  return true;
}

/** שומר את מה שנבחר בחלון הסיום, לפני סגירת השלבים. false = בוטל. */
export async function applyProcessFinish(info, { kg, expiresAt }) {
  const typed = Number(kg);
  if (String(kg ?? '').trim() && !(typed > 0)) throw new Error('משקל לא תקין');
  if (typed > 0 && Math.abs(typed - (info.kg || 0)) > 0.0005 && !(await saveFinishWeight(info.run, typed))) return false;
  if ((expiresAt || '') !== (info.run.expiresAt || '')) await updateProcessExpiry(info.run.id, expiresAt);
  return true;
}

/** טבלת «מה יורד מהמלאי» לחלון הסיום. ריק = אין מה להוריד. */
export async function finishStockHTML(run, completedAt) {
  const warning = await finishPullWarningHTML(run);
  if (run.stockIssue?.lines?.length || !runCanIssueStock({ ...run, status: 'completed', completedAt })) return warning;
  const plan = await previewProcessStock(run.id, { doneAt: completedAt });
  // מים וחומר בחינם לא מנוהלים במלאי, ולכן לא מזכירים אותם
  const free = new Set((await getRawMaterials()).filter((m) => m.isFree).map((m) => String(m.name).trim()));
  const none = [...new Set(plan.skipped.filter((s) => s.why === 'לא במלאי' && !free.has(String(s.name).trim())).map((s) => s.name))];
  const noneHTML = none.length ? `<p class="form-hint">לא במלאי, ולכן לא יורד: ${none.map(escapeHtml).join(', ')}</p>` : '';
  if (!plan.lines.length) return warning + noneHTML;
  const short = plan.rows.filter((r) => r.missing).length;
  return `${warning}
    <label class="run-finish-stock"><input type="checkbox" id="run-finish-stock" checked> להוריד ${plan.rows.length === 1 ? 'חומר אחד' : `${plan.rows.length} חומרים`} מהמלאי</label>
    <details class="pm-stock-done"><summary>מה יורד${short ? ` · <span class="stock-out">חסרים ${short}</span>` : ''}</summary>${stockRowsTableHTML(plan.rows)}</details>${noneHTML}`;
}

export function bindProcessSlot(container, run, rerender) {
  const root = container.querySelector('.pm-station');
  if (!root) return;

  const saveMultiplier = async (payload) => {
    try {
      const next = await saveProcessRecipeMultiplier(run.id, payload);
      await fillAutoLots(run.id).catch((err) => console.warn('auto lots', err));
      showToast(`נשמר: ×${formatDecimal(next)} מהמתכון ✓`);
      rerender();
    } catch (err) {
      showToast(err.message || 'השמירה נכשלה');
    }
  };
  root.querySelectorAll('[data-mult]').forEach((btn) => {
    btn.addEventListener('click', () => saveMultiplier({ multiplier: Number(btn.dataset.mult) }));
  });
  root.querySelector('#pm-scale-save')?.addEventListener('click', () => {
    saveMultiplier({ multiplier: root.querySelector('#pm-scale-mult')?.value });
  });
  const calcPreview = () => {
    const opt = root.querySelector('#pm-scale-ing')?.selectedOptions?.[0];
    const qty = Number(root.querySelector('#pm-scale-qty')?.value);
    const base = Number(opt?.dataset.base);
    const note = root.querySelector('#pm-scale-calc-preview');
    if (!note || !(base > 0) || !(qty > 0)) return;
    note.textContent = `= ×${formatDecimal(Math.round((qty / base) * 1000) / 1000)} מהמתכון. לחצו «חשב ושמור» וכל החומרים יתעדכנו.`;
  };
  root.querySelector('#pm-scale-qty')?.addEventListener('input', calcPreview);
  root.querySelector('#pm-scale-ing')?.addEventListener('change', calcPreview);
  root.querySelectorAll('.pm-pull-qty').forEach((input) => {
    const box = input.closest('.pm-pull-auto');
    const btn = box.querySelector('.pm-pull-qty-save');
    input.addEventListener('input', () => {
      box.querySelector('[data-pull-note]').innerHTML = pullNoteHTML({ kg: Number(input.value), baseKg: Number(input.dataset.baseKg), usableKg: Number(input.dataset.usable) });
    });
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); btn.click(); } });
    btn.addEventListener('click', async () => {
      if (btn.disabled) return;
      const kg = Number(input.value);
      if (!(kg > 0)) { showToast('רשמו כמה ק״ג'); input.focus(); return; }
      btn.disabled = true;
      await saveMultiplier({ ingredientKey: input.dataset.key, quantity: input.dataset.grams ? kg * 1000 : kg });
      btn.disabled = false;
    });
  });
  root.querySelectorAll('.pm-run-fix-double').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (btn.disabled) return;
      btn.disabled = true;
      try {
        await setProcessMaterialPull(btn.dataset.flowId, btn.dataset.target, btn.dataset.source);
        showToast('חובר. החומר נספר פעם אחת ✓');
        rerender();
      } catch (err) {
        btn.disabled = false;
        showToast(err.message || 'שגיאה');
      }
    });
  });
  root.querySelectorAll('.pm-pull-all').forEach((btn) => {
    btn.addEventListener('click', () => saveMultiplier({ ingredientKey: btn.dataset.key, quantity: btn.dataset.qty }));
  });
  root.querySelector('#pm-scale-calc-save')?.addEventListener('click', () => {
    saveMultiplier({
      ingredientKey: root.querySelector('#pm-scale-ing')?.value,
      quantity: root.querySelector('#pm-scale-qty')?.value,
    });
  });

  const preview = () => {
    const select = document.getElementById('pm-pick-batch');
    const option = select?.selectedOptions?.[0];
    const pct = Number(document.getElementById('pm-use-pct')?.value);
    const kgInput = Number(document.getElementById('pm-use-kg')?.value);
    const output = Number(option?.dataset.output);
    const left = Number(option?.dataset.left);
    const note = document.getElementById('pm-pct-preview');
    if (!note || !(output > 0)) return;
    const rounded = pct > 0 ? kgFromOutputPercent(output, pct) : (kgInput > 0 ? kgInput : null);
    if (!(rounded > 0)) return;
    note.textContent = rounded > left + 0.0005
      ? `זה ${formatDecimal(rounded)} ק״ג, ונשארו רק ${formatDecimal(left)} ק״ג`
      : `${pct > 0 ? `${pct}% = ` : ''}${formatDecimal(rounded)} ק״ג. בתזרים המוצר יופיע עותק, והיתרה תרד באצוות החומר בלבד.`;
  };

  const confirmSave = async (action) => {
    try {
      await action(false);
      return true;
    } catch (err) {
      if (err.code === 'yield-confirm' && confirm(err.message)) {
        await action(true);
        return true;
      }
      showToast(err.message || 'שגיאה');
      return false;
    }
  };

  const endCard = container.querySelector('.pm-end-quantity');
  const refreshEndTotal = () => {
    const note = document.getElementById('pm-end-total');
    if (!note || !endCard) return;
    const uses = [...endCard.querySelectorAll('.pm-end-kg')].map((input) => ({ kg: input.value }));
    const recipeKg = Number(endCard.dataset.recipeKg);
    const pullKg = Number(endCard.dataset.pullKg);
    const total = resolveEndQuantities({
      fromRecipe: endCard.dataset.fromRecipe === '1',
      recipeKg,
      materialUses: uses,
      pullKg,
      losesWeight: false,
    }).inputKg;
    note.textContent = total ? `סה״כ חומר גלם: ${formatDecimal(total)} ק״ג` : 'סה״כ חומר גלם: עדיין אין כמות';
  };
  endCard?.querySelectorAll('.pm-end-kg').forEach((input) => {
    input.addEventListener('input', refreshEndTotal);
  });
  document.getElementById('pm-end-save')?.addEventListener('click', async () => {
    const weighed = document.getElementById('pm-end-weighed');
    if (weighed) {
      try {
        if (!(Number(weighed.value) > 0)) throw new Error('רשמו משקל בק״ג');
        if (!(await saveFinishWeight(run, Number(weighed.value)))) return;
        showToast('המשקל נשמר');
        rerender();
      } catch (err) {
        showToast(err.message || 'שגיאה');
      }
      return;
    }
    const uses = [...(endCard?.querySelectorAll('.pm-end-kg') || [])].map((input) => ({
      materialId: input.dataset.materialId,
      name: input.dataset.materialName,
      kg: input.value,
    }));
    const ok = await confirmSave((confirmed) => saveProcessEndQuantity(run.id, {
      outputKg: document.getElementById('pm-end-output')?.value,
      materialUses: uses,
      confirmed,
    }));
    if (!ok) return;
    showToast('הכמות נשמרה');
    rerender();
  });

  bindLotPickerFields(root);

  root.querySelectorAll('.pm-add-lot').forEach((btn) => {
    btn.addEventListener('click', () => {
      const block = btn.closest('.pm-material-lots');
      const holder = document.createElement('div');
      holder.innerHTML = lotRowHTML({ rawMaterialId: block?.dataset.rawMaterialId || null, name: block?.dataset.materialName || '' }, {}, block?.dataset.hasQty ? 'היתר' : 'ק״ג');
      const row = holder.firstElementChild;
      (block?.querySelector('.pm-lots-cells') || btn.parentElement).append(row);
      bindLotPickerFields(row);
      row.querySelector('.pm-lot-code')?.focus();
    });
  });

  root.querySelector('.pm-fill-last')?.addEventListener('click', async () => {
    const { loadRecentLots, recentLotsFor } = await import('../recent-lots.js?v=822');
    const index = await loadRecentLots({ fresh: true });
    let filled = 0;
    let none = 0;
    try {
      for (const block of root.querySelectorAll('.pm-material-lots')) {
        const codes = [...block.querySelectorAll('.pm-lot-code')].map((el) => String(el.value || '').trim()).filter(Boolean);
        if (codes.length) continue;
        const last = recentLotsFor(index, { rawMaterialId: block.dataset.rawMaterialId || null, name: block.dataset.materialName || '' }, 1)[0];
        if (!last) { none += 1; continue; }
        const kg = block.querySelector('.pm-lot-kg')?.value;
        await saveMaterialLots(run.id, block.dataset.materialId, [{ code: last.code, kg }]);
        filled += 1;
      }
      showToast(filled
        ? `מולאו ${filled} חומרים${none ? ` · ל־${none} אין רישום קודם` : ''}`
        : (none ? 'אין רישום קודם לחומרים החסרים' : 'כל החומרים כבר מולאו'));
      if (filled) {
        const { clearRecentLotsCache } = await import('../recent-lots.js?v=822');
        clearRecentLotsCache();
        rerender();
      }
    } catch (err) {
      showToast(err.message || 'שגיאה');
    }
  });

  const saveAllBtn = root.querySelector('#pm-save-all-lots');
  saveAllBtn?.addEventListener('click', async () => {
    if (saveAllBtn.dataset.saving === '1') return;
    saveAllBtn.dataset.saving = '1';
    saveAllBtn.disabled = true;
    const groups = [...root.querySelectorAll('.pm-material-lots')].map((block) => ({
      materialId: block.dataset.materialId,
      lots: [...block.querySelectorAll('.pm-lot-row')].map((row) => ({
        code: row.querySelector('.pm-lot-code')?.value,
        kg: row.querySelector('.pm-lot-kg')?.value,
      })),
    }));
    try {
      await saveAllMaterialLots(run.id, groups);
      (await import('../recent-lots.js?v=822')).clearRecentLotsCache();
      const filled = groups.filter((g) => g.lots.some((l) => String(l.code || '').trim())).length;
      showToast(`מספרי המנה נשמרו · ${filled}/${groups.length} חומרים ✓`);
      rerender();
    } catch (err) {
      saveAllBtn.dataset.saving = '';
      saveAllBtn.disabled = false;
      showToast(err.message || 'שגיאה');
    }
  });

  root.querySelector('#pm-stock-issue')?.addEventListener('click', () => offerProcessStockIssue(run.id, { onDone: rerender }));
  const stockBack = async (btn, after) => {
    if (btn.disabled) return;
    btn.disabled = true;
    try {
      const { missing } = await reverseProcessStock(run.id);
      if (missing.length) showToast(`לא הוחזר, כי החומר נמחק מהספקים: ${missing.join(', ')}`);
      await after();
    } catch (err) {
      showToast(err.message || 'שגיאה');
    }
    rerender();
  };
  root.querySelector('#pm-stock-undo')?.addEventListener('click', (event) => {
    if (!confirm('להחזיר למלאי את החומרים שירדו באצווה הזו?')) return;
    stockBack(event.currentTarget, () => showToast('החומרים חזרו למלאי ✓'));
  });
  root.querySelector('#pm-stock-update')?.addEventListener('click', (event) => {
    stockBack(event.currentTarget, async () => {
      await issueProcessStock(run.id);
      showToast('המלאי עודכן לפי האצווה ✓');
    });
  });

  root.querySelector('#pm-freeze')?.addEventListener('click', async (event) => {
    const btn = event.currentTarget;
    btn.disabled = true;
    try {
      await freezeBatch(run.id, rerender);
    } catch (err) {
      btn.disabled = false;
      showToast(err.message || 'שגיאה');
    }
  });

  const saveExpiry = async (value) => {
    try {
      await updateProcessExpiry(run.id, value);
      showToast('התוקף נשמר');
      rerender();
    } catch (err) {
      showToast(err.message || 'שגיאה');
    }
  };
  root.querySelector('#pm-expiry-set')?.addEventListener('click', (event) => saveExpiry(event.currentTarget.dataset.date));
  root.querySelector('#pm-expires')?.addEventListener('change', (event) => saveExpiry(event.target.value));

  root.querySelector('#pm-supplier-lots')?.addEventListener('change', async (event) => {
    try {
      await saveProcessSupplierLots(run.id, event.target.value);
      showToast('מספרי המנה נשמרו ✓');
      rerender();
    } catch (err) {
      showToast(err.message || 'שגיאה');
    }
  });

  root.querySelector('#pm-unfreeze')?.addEventListener('click', async () => {
    if (!confirm('לבטל את ההקפאה? התוקף יחזור למה שהיה לפני.')) return;
    try {
      await unfreezeProcessBatch(run.id);
      showToast('ההקפאה בוטלה');
      rerender();
    } catch (err) {
      showToast(err.message || 'שגיאה');
    }
  });

  root.querySelectorAll('.pm-pull-save').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const block = btn.closest('.pm-pull');
      try {
        await pullProcessMaterial({
          consumerRunId: run.id,
          sourceRunId: block?.querySelector('.pm-pull-batch')?.value,
          kg: block?.querySelector('.pm-pull-kg')?.value,
        });
        showToast('הכמות נמשכה מהאצווה');
        rerender();
      } catch (err) {
        showToast(err.message || 'שגיאה');
      }
    });
  });

  document.getElementById('pm-add-waste')?.addEventListener('click', async () => {
    try {
      await addProcessWaste(run.id, {
        kg: document.getElementById('pm-waste-kg')?.value,
        reason: document.getElementById('pm-waste-reason')?.value,
      });
      showToast('הפחת נרשם על האצווה');
      rerender();
    } catch (err) {
      showToast(err.message || 'שגיאה');
    }
  });

  document.getElementById('pm-mix')?.addEventListener('click', async () => {
    const other = document.getElementById('pm-mix-with')?.value;
    if (!other) {
      showToast('בחר אצווה לערבוב');
      return;
    }
    if (!confirm('לערבב את היתרות לאצווה חדשה? התוקף יהיה המוקדם מביניהן.')) return;
    try {
      const id = await mixProcessRuns(run.id, other);
      container.dataset.runId = String(id);
      container.dataset.view = 'run';
      showToast('נוצרה אצוות ערבוב');
      rerender();
    } catch (err) {
      showToast(err.message || 'שגיאה');
    }
  });

  root.querySelectorAll('.pm-pct').forEach((btn) => {
    btn.addEventListener('click', () => {
      const input = document.getElementById('pm-use-pct');
      const kg = document.getElementById('pm-use-kg');
      if (input) input.value = btn.dataset.pct;
      if (kg) kg.value = '';
      preview();
    });
  });
  document.getElementById('pm-use-pct')?.addEventListener('input', () => {
    const kg = document.getElementById('pm-use-kg');
    if (kg && document.getElementById('pm-use-pct')?.value) kg.value = '';
    preview();
  });
  document.getElementById('pm-use-kg')?.addEventListener('input', () => {
    const pct = document.getElementById('pm-use-pct');
    if (pct && document.getElementById('pm-use-kg')?.value) pct.value = '';
    preview();
  });
  document.getElementById('pm-pick-batch')?.addEventListener('change', preview);

  document.getElementById('pm-assign')?.addEventListener('click', async () => {
    const button = document.getElementById('pm-assign');
    if (button) button.disabled = true;
    try {
      await assignProcessUse({
        sourceRunId: document.getElementById('pm-pick-batch')?.value,
        productRunId: run.id,
        pct: document.getElementById('pm-use-pct')?.value,
        kg: document.getElementById('pm-use-kg')?.value,
      });
      showToast('השיוך נשמר פעם אחת על אצוות החומר');
      rerender();
    } catch (err) {
      if (button) button.disabled = false;
      showToast(err.message || 'שגיאה');
    }
  });

  root.querySelectorAll('.pm-remove-pull').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        await removeProcessPull(run.id, btn.dataset.allocId);
        showToast('המשיכה הוסרה');
        rerender();
      } catch (err) {
        showToast(err.message || 'שגיאה');
      }
    });
  });

  root.querySelectorAll('.pm-remove-use').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        if (isProcessRun(run)) await removeProcessUse(run.id, btn.dataset.allocId);
        else await removeProcessUseFromProduct(run.id, btn.dataset.allocId);
        showToast('השיוך הוסר');
        rerender();
      } catch (err) {
        showToast(err.message || 'שגיאה');
      }
    });
  });
}

export function expiryBannerHTML(notices) {
  if (!notices?.length) return '';
  const lines = notices.slice(0, 4).map((item) => {
    const when = item.status === 'expired' ? 'פג תוקף' : (item.status === 'today' ? 'תוקף היום' : 'תוקף מחר');
    const left = item.remainingKg != null ? ` · ${formatDecimal(item.remainingKg)} ק״ג` : '';
    return `${item.name} ${item.code} · ${when}${left}`;
  });
  return `
    <button type="button" class="card pm-expiry-banner" id="pm-expiry-banner">
      <strong>תוקף חומר בתהליך.</strong>
      <span>${escapeHtml(lines.join(' · '))}</span>
    </button>`;
}

export function bindExpiryBanner() {
  document.getElementById('pm-expiry-banner')?.addEventListener('click', () => {
    setMaterialMode('materials');
    document.querySelector('.nav-btn[data-screen="process"]')?.click();
  });
}

/** בסוף תזרים חומר: אם לא נרשם משקל — נרשם לבד לפי המתכון × כמה פעמים. */
export async function autoWeightIfProcessDone(runId) {
  try {
    const run = await getProductionRun(runId, { normalize: false });
    if (!run || !isProcessRun(run) || run.status !== 'completed') return null;
    const saved = await ensureProcessAutoWeight(run.id, { refresh: true });
    if (saved?.outputKg) showToast(`⚖️ נרשם לבד: ${formatDecimal(saved.outputKg)} ק״ג לפי המתכון`);
    return saved;
  } catch (err) {
    console.warn('auto weight', err);
    return null;
  }
}

function normalizePortionName(text) {
  return String(text || '').replace(/[:׳'"״]/g, '').replace(/\s+/g, ' ').trim();
}

/** מנה רגילה שהיא בעצם החומר מתזרים החומרים (אותו מתכון / אותו שם) */
function portionMatchesSource(entry, source) {
  const rid = Number(source.recipeId);
  if (rid && Number(entry?.sourceRecipeId) === rid) return true;
  const name = normalizePortionName(entry?.name);
  return !!name && name === normalizePortionName(source.flow.name);
}

function portionSourceBatchOption(batch, index) {
  const tag = index === 0 ? 'מומלץ · ' : '';
  if (batch.noWeight) {
    if (!(batch.estimateKg > 0)) {
      return `<option value="${batch.id}" disabled>${escapeHtml(batch.code)} · עוד בלי משקל — שוקלים קודם</option>`;
    }
    return `<option value="${batch.id}" data-code="${escapeHtml(batch.code)}" data-left="${batch.estimateKg}" data-no-weight="1">${tag}${escapeHtml(batch.code)} · עוד בלי משקל · לפי המתכון ${formatDecimal(batch.estimateKg)} ק״ג</option>`;
  }
  return `<option value="${batch.id}" data-code="${escapeHtml(batch.code)}" data-left="${batch.remainingKg}">${tag}${escapeHtml(batch.code)} · נשאר ${formatDecimal(batch.remainingKg)} ק״ג</option>`;
}

/**
 * חלק 🥣 בתוך «🍽 מנות» של תזרים מוצר: כמה לקחו מאצווה של תזרים חומרים (למשל בצק שטרודל).
 * נכתב לאותו רישום של שיוך אצוות — אין רישום כפול.
 */
export async function renderProductPortionUseHTML(run) {
  if (!run || isProcessRun(run) || !run.flowId) return '';
  const fresh = await getProductionRun(run.id, { normalize: false }) || run;
  const sources = await listProductPortionSources(fresh.flowId);
  const copies = fresh.processUseCopies || [];
  const planned = plannedMaterials(fresh);
  if (!sources.length && !copies.length && !planned.length) return '';
  const canEdit = fresh.status === 'active' || fresh.status === 'completed';
  const logs = fresh.runPortionLogs || [];
  const doubles = [];
  for (const source of sources) {
    const hits = logs.filter((log) => portionMatchesSource(log, source));
    if (hits.length) doubles.push(source.flow.name);
  }
  const plannedHTML = planned.length ? `
    <ul class="pm-pu-list">
      ${planned.map((x) => `
        <li class="pm-pu-item pm-pu-planned">
          <span class="pm-pu-icon" aria-hidden="true">🥣</span>
          <span class="pm-pu-name"><strong>${escapeHtml(x.flowName || 'חומר')}</strong> · ${escapeHtml(x.sourceCode)}</span>
          <span class="pm-pu-kg">הכמות בסיום</span>
          ${canEdit ? `<button type="button" class="btn btn-secondary btn-sm pm-pu-unplan" data-code="${escapeHtml(x.id)}" title="בטל שיוך" aria-label="בטל שיוך של ${escapeHtml(x.flowName || 'חומר')}">✕</button>` : ''}
        </li>`).join('')}
    </ul>` : '';
  const usedHTML = copies.length ? `
    <ul class="pm-pu-list">
      ${copies.map((copy) => `
        <li class="pm-pu-item">
          <span class="pm-pu-icon" aria-hidden="true">🥣</span>
          <span class="pm-pu-name"><strong>${escapeHtml(copy.flowName || 'חומר')}</strong> · ${escapeHtml(copy.sourceCode || '')}</span>
          <span class="pm-pu-kg">${copy.portions ? `${formatDecimal(copy.portions)} מנות · ` : ''}${formatDecimal(copy.kg)} ק״ג</span>
          ${canEdit ? `<button type="button" class="btn btn-danger btn-sm pm-pu-remove" data-alloc-id="${escapeHtml(copy.id)}" title="הסר — הק״ג חוזרים לאצווה">🗑</button>` : ''}
        </li>`).join('')}
    </ul>` : '';
  const formsHTML = canEdit ? sources.map((source) => {
    const usable = source.batches.filter((b) => !b.noWeight || b.estimateKg > 0);
    const unit = source.unitKg;
    return `
      <div class="pm-pu-source" data-flow-id="${source.flow.id}" data-unit-kg="${unit || ''}">
        <div class="pm-pu-source-name">🥣 ${escapeHtml(source.flow.name)}</div>
        ${source.batches.length ? `
          <select class="pm-pu-batch" aria-label="מאיזו אצווה של ${escapeHtml(source.flow.name)}">
            ${source.batches.map((b) => portionSourceBatchOption(b, source.batches.indexOf(b) === source.batches.findIndex((x) => !x.noWeight || x.estimateKg > 0) ? 0 : 1)).join('')}
          </select>
          ${usable.length ? `
          <div class="pm-pu-row">
            ${unit ? `<label class="pm-pu-field"><span>יח׳ · ${formatDecimal(unit)} ק״ג</span>
              <input type="number" class="pm-pu-portions" min="0.1" step="0.1" inputmode="decimal" placeholder="כמה יח׳"></label>` : ''}
            <label class="pm-pu-field"><span>${unit ? 'או ק״ג' : 'כמה ק״ג'}</span>
              <input type="number" class="pm-pu-kg" min="0.001" step="0.001" inputmode="decimal" placeholder="ק״ג"></label>
            <button type="button" class="btn btn-primary btn-sm pm-pu-save">🥣 שייך</button>
          </div>
          <button type="button" class="btn btn-secondary btn-sm pm-pu-all" title="משייך בלחיצה אחת את כל מה שנשאר באצווה">🥣 כל המנה</button>
          ${fresh.status === 'active' ? `<button type="button" class="btn btn-secondary btn-sm pm-pu-plan" data-flow-name="${escapeHtml(source.flow.name)}" title="משייך עכשיו, ואת הכמות רושמים בסיום">🥣 שייך, כמות בסיום</button>` : ''}
          <p class="form-hint pm-pu-preview"></p>` : ''}` : `<p class="form-hint" style="margin:4px 0 0">אין אצווה פתוחה של ${escapeHtml(source.flow.name)}. פותחים אותה ב«🥣 חומרים» ← ▶ הפעלה.</p>`}
      </div>`;
  }).join('') : '';
  return `
    <div class="run-portions-subsection pm-portion-use">
      <div class="run-portions-subsection-title">🥣 מתזרים חומרים${copies.length ? ` (${copies.length})` : ''}</div>
      <p class="form-hint" style="margin-top:0">מה נלקח מאצוות שהוכנו מראש. נרשם פעם אחת — כאן בלבד — וזה מה שנכנס לעקיבות. מחיקה מחזירה את הק״ג לאצווה.</p>
      ${doubles.length ? `<p class="pm-pu-warning">⚠️ «${doubles.map(escapeHtml).join('», «')}» רשום גם כמנה רגילה למטה. אם זה אותו חומר — מחקו את המנה הרגילה, כדי שלא ייספר פעמיים.</p>` : ''}
      ${plannedHTML}
      ${usedHTML}
      ${formsHTML}
    </div>`;
}

export function bindProductPortionUse(container, run, rerender) {
  const root = container.querySelector('.pm-portion-use');
  if (!root) return;
  const sources = [...root.querySelectorAll('.pm-pu-source')];

  // מנות רגילות שהן בעצם החומר מהתזרים — מסומנות ונעולות ב«+ הוסף מנה», כדי שלא יירשמו פעמיים
  const names = sources.map((box) => normalizePortionName(box.querySelector('.pm-pu-source-name')?.textContent.replace('🥣', '')));
  listProductPortionSources(run.flowId).then((list) => {
    const recipeIds = list.map((s) => Number(s.recipeId)).filter(Boolean);
    container.querySelectorAll('#run-portion-add-preset option[value], .flow-portion-add-preset option[value]').forEach((opt) => {
      if (!opt.value) return;
      const rid = Number(opt.dataset.recipeId);
      const nm = normalizePortionName(opt.dataset.presetName);
      if ((rid && recipeIds.includes(rid)) || (nm && names.includes(nm))) {
        opt.disabled = true;
        opt.textContent = `🥣 ${opt.dataset.presetName || opt.textContent} — רושמים ב«🥣 מתזרים חומרים»`;
      }
    });
  }).catch(() => {});

  sources.forEach((box) => {
    const unit = Number(box.dataset.unitKg) || null;
    const select = box.querySelector('.pm-pu-batch');
    const portionsIn = box.querySelector('.pm-pu-portions');
    const kgIn = box.querySelector('.pm-pu-kg');
    const note = box.querySelector('.pm-pu-preview');
    const saveBtn = box.querySelector('.pm-pu-save');
    if (select && select.selectedOptions[0]?.disabled) {
      const first = [...select.options].find((o) => !o.disabled);
      if (first) select.value = first.value;
    }
    const wantedKg = () => {
      const kg = Number(kgIn?.value);
      if (kg > 0) return kg;
      const n = Number(portionsIn?.value);
      return n > 0 && unit ? Math.round(n * unit * 1000) / 1000 : null;
    };
    const update = () => {
      if (!note) return;
      const kg = wantedKg();
      const opt = select?.selectedOptions?.[0];
      const left = Number(opt?.dataset.left);
      if (!kg) { note.textContent = ''; note.classList.remove('pm-pu-over'); return; }
      const over = left > 0 && kg > left + 0.0005;
      note.textContent = over
        ? `= ${formatDecimal(kg)} ק״ג — יותר ממה שנשאר באצווה (${formatDecimal(left)} ק״ג)`
        : `= ${formatDecimal(kg)} ק״ג${left > 0 ? ` · יישאר באצווה ${formatDecimal(Math.round((left - kg) * 1000) / 1000)} ק״ג` : ''}`;
      note.classList.toggle('pm-pu-over', over);
    };
    const allBtn = box.querySelector('.pm-pu-all');
    const leftKg = () => {
      const left = Number(select?.selectedOptions?.[0]?.dataset.left);
      return left > 0 ? Math.round(left * 1000) / 1000 : null;
    };
    const updateAll = () => {
      if (!allBtn) return;
      const left = leftKg();
      allBtn.textContent = left ? `🥣 כל המנה · ${formatDecimal(left)} ק״ג` : '🥣 כל המנה';
      allBtn.disabled = !left;
    };
    portionsIn?.addEventListener('input', () => { if (kgIn && portionsIn.value) kgIn.value = ''; update(); });
    kgIn?.addEventListener('input', () => { if (portionsIn && kgIn.value) portionsIn.value = ''; update(); });
    select?.addEventListener('change', () => { update(); updateAll(); });
    updateAll();
    // שמירה אחת בכל פעם — גם «שייך» וגם «כל המנה» נועלים את שני הכפתורים (אין לחיצה כפולה)
    const save = async (wholeBatch) => {
      if (box.dataset.saving === '1') return;
      const kg = wholeBatch ? leftKg() : (Number(kgIn?.value) > 0 ? kgIn.value : null);
      if (wholeBatch && !kg) return;
      box.dataset.saving = '1';
      if (saveBtn) saveBtn.disabled = true;
      if (allBtn) allBtn.disabled = true;
      try {
        const copy = await assignProcessUseFromPortion({
          sourceRunId: select?.value,
          productRunId: run.id,
          kg,
          portions: !wholeBatch && Number(portionsIn?.value) > 0 ? portionsIn.value : null,
          unitKg: unit,
        });
        showToast(`🥣 שויך: ${formatDecimal(copy.kg)} ק״ג מ־${copy.sourceCode} ✓`);
        rerender();
      } catch (err) {
        box.dataset.saving = '';
        if (saveBtn) saveBtn.disabled = false;
        updateAll();
        showToast(err.message || 'שגיאה');
      }
    };
    saveBtn?.addEventListener('click', () => save(false));
    allBtn?.addEventListener('click', () => save(true));
  });

  const planChange = (btn, work) => btn.addEventListener('click', async () => {
    if (btn.disabled) return;
    btn.disabled = true;
    try { await work(); rerender(); } catch (err) { btn.disabled = false; showToast(err.message || 'שגיאה'); }
  });
  root.querySelectorAll('.pm-pu-unplan').forEach((btn) => planChange(btn, () => unplanMaterials(run.id, [btn.dataset.code])));
  root.querySelectorAll('.pm-pu-plan').forEach((btn) => planChange(btn, () => {
    const code = btn.closest('.pm-pu-source').querySelector('.pm-pu-batch')?.selectedOptions?.[0]?.dataset.code;
    return planMaterials(run.id, [{ code, flowName: btn.dataset.flowName }]);
  }));

  root.querySelectorAll('.pm-pu-remove').forEach((btn) => {
    btn.addEventListener('click', () => {
      const item = btn.closest('.pm-pu-item');
      deleteWithUndo({
        text: `${item?.querySelector('.pm-pu-name')?.textContent.trim() || 'שיוך'}, ${item?.querySelector('.pm-pu-kg')?.textContent.trim() || ''} חוזרים לאצווה`,
        row: `.pm-pu-item:has(.pm-pu-remove[data-alloc-id="${CSS.escape(btn.dataset.allocId)}"])`,
        commit: () => removeProcessUseFromProduct(run.id, btn.dataset.allocId),
        refresh: rerender,
      });
    });
  });
}
