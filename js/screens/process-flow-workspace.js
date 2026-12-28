import { compareFlowsByCatalog } from '../catalog-order.js?v=814';
import { db, getAllFlowsOverview, getFlowStepsForFlow } from '../db.js?v=814';
import {
  addRecipeCategory, getMachineUnitLabel, getProductionMachineFields, getProductionMachines, getRawMaterials, getRecipes, getSuppliers, materialMatchesSearch,
} from '../kitchen-db.js?v=814';
import { markFieldsSaved } from '../update-quiet.js?v=814';
import { HISTORY_PAGE, groupRunsByDate, runOpenChipHTML, runsTableHTML } from './run-rows.js?v=814';
import {
  askName, bindModalForm, bindSetupList, openParts, setPartOpen, setupListHTML, setupPartHTML, setupTopHTML,
} from './flow-setup.js?v=814';
import { openActionsMenu, openModal } from '../modal.js?v=814';
import { dayMaterialsButtonHTML } from './day-materials-ui.js?v=814';
import { escapeHtml, formatDate, formatDecimal, showToast, todayISO } from '../utils.js?v=814';
import { deleteWithUndo } from '../undo-delete.js?v=814';
import {
  addMissingRecipeMaterials,
  missingRecipeMaterials,
  addProcessMaterial,
  addProcessStep,
  deleteProcessStep,
  duplicateProcessFlow,
  listFlowCategories,
  listProcessFlows,
  listProcessRuns,
  moveProcessStep,
  processAutoWeightKg,
  processRemainingKg,
  removeProcessMaterial,
  setProcessMaterialPull,
  markProcessMaterialExtra,
  repairProcessMaterialLinks,
  updateProcessStep,
} from '../process-materials.js?v=814';
import {
  PROCESS_STEP_TYPES, PROCESS_STEP_PARAM_FIELDS, expiryStatus, flowRecipeCategory, groupRecipesForPick, isProcessFlow, formatStepParams, inferProcessStepType,
  processStepLabel, sanitizeStepMachine, findPullDoubles, suggestPullTarget,
} from '../process-materials-math.js?v=814';

const SCREEN_KEY = 'yitzur-pm-screen';
const EDIT_KEY = 'yitzur-pm-open-edit';

function openEditId() {
  try {
    return sessionStorage.getItem(EDIT_KEY) || '';
  } catch {
    return '';
  }
}

export function setOpenProcessEdit(flowId) {
  try {
    if (flowId) sessionStorage.setItem(EDIT_KEY, String(flowId));
    else sessionStorage.removeItem(EDIT_KEY);
  } catch {
    /* ignore */
  }
}

const SCREEN_MODES = ['start', 'history', 'build'];
export const HISTORY_FLOW_KEY = 'yitzur-pm-history-flow';

/** מעבר ישר לעריכה של תזרים חומר (מהתפריט ⋯ במסך ההפעלה) */
export function goToProcessEdit(flowId) {
  setOpenProcessEdit(flowId);
  try { sessionStorage.setItem(SCREEN_KEY, 'build'); } catch { /* ignore */ }
}

/** מצב השמירה בראש התזרים: «שומר…» / «✓ נשמר» / «לא נשמר» */
function saveStatus(card, text, bad = false) {
  const el = card?.querySelector('.pm-save-status');
  if (!el) return;
  el.textContent = text;
  el.classList.toggle('is-bad', bad);
}

let saveChain = Promise.resolve();

/** שמירה לבד, אחת אחרי השנייה — לחיצה על «למעלה» מחכה לשדה שעוד נשמר */
export function saveInCard(el, work) {
  const card = el?.closest('[data-pm-flow]');
  saveStatus(card, 'שומר…');
  saveChain = saveChain.then(async () => {
    try {
      await work();
      saveStatus(card, '✓ נשמר');
      markFieldsSaved(card);
    } catch (err) {
      saveStatus(card, 'לא נשמר', true);
      showToast(err.message || 'לא נשמר');
    }
  });
  return saveChain;
}

function stepMeta(step) {
  const type = step.processType && step.processType !== 'plain' && !step.machineName ? processStepLabel(step.processType) : '';
  return [type, formatStepParams(step)].filter(Boolean).join(' · ');
}

function machineFieldHTML(field, value) {
  const name = escapeHtml(field.name);
  const current = value ?? '';
  if (field.measureKind === 'bool') {
    return `<label>${name}<select class="pm-machine-val" data-field="${name}">
      <option value=""></option><option value="1"${String(current) === '1' ? ' selected' : ''}>כן</option><option value="0"${String(current) === '0' ? ' selected' : ''}>לא</option></select></label>`;
  }
  const unit = field.unitLabel ? ` <small>(${escapeHtml(field.unitLabel)})</small>` : '';
  // שלבים (מהירות וזמן) נכתבים כאן כ«מהירות:זמן» מופרדים ב-| — את העורך הנוח יש בעמדת המכונות
  const type = field.measureKind === 'text' ? 'type="text" maxlength="120"'
    : field.measureKind === 'steps' ? 'type="text" maxlength="300" dir="ltr" placeholder="1:3|3:5"'
      : 'type="number" inputmode="decimal" step="any"';
  return `<label><span>${name}${unit}</span><input ${type} class="pm-machine-val" data-field="${name}" value="${escapeHtml(String(current))}"></label>`;
}

function stepRowHTML(step, index, { machines, parts }) {
  const type = step.processType || (step.tracksYield ? 'cook' : 'plain');
  const { machineName, machineValues } = sanitizeStepMachine(step);
  const machine = machines.find((m) => m.name === machineName);
  const values = new Map(machineValues.map((v) => [v.name, v.value]));
  const params = PROCESS_STEP_PARAM_FIELDS.filter((f) => !f.mixOnly || !machineName || step[f.key] != null);
  return `
    <details class="pm-step-row" data-step-id="${step.id}" data-part="step-${step.id}" data-step-type="${escapeHtml(type)}"${parts.has(`step-${step.id}`) ? ' open' : ''}>
      <summary class="pm-step-head">
        <span class="pm-step-num">${index + 1}</span>
        <span class="pm-step-text"><span class="pm-step-title">${escapeHtml(step.name)}</span><span class="pm-step-meta">${escapeHtml(stepMeta(step))}</span></span>
        <span class="pm-chevron" aria-hidden="true">▾</span>
      </summary>
      <div class="pm-step-body">
        <div class="pm-step-line">
          <label class="pm-grow"><span>שם השלב</span><input type="text" class="pm-step-name" maxlength="80" value="${escapeHtml(step.name)}"></label>
          <label><span>סוג</span><select class="pm-step-type">${stepOptions(type)}</select></label>
        </div>
        <p class="form-hint pm-weight-hint">בסוף השלב הזה שוקלים ורושמים משקל אחרי העיבוד.</p>
        <div class="pm-step-line">
          <label class="pm-grow"><span>⚙️ מכונה</span><select class="pm-step-machine">
            <option value="">בלי מכונה</option>
            ${machineName && !machine ? `<option value="${escapeHtml(machineName)}" selected>${escapeHtml(machineName)} (לא ברשימה)</option>` : ''}
            ${machines.map((m) => `<option value="${escapeHtml(m.name)}"${m.name === machineName ? ' selected' : ''}>${escapeHtml(m.name)}</option>`).join('')}
            <option value="__new__">＋ מכונה חדשה</option>
          </select></label>
          ${machine ? `<button type="button" class="btn btn-secondary btn-sm pm-machine-field-add" data-machine-id="${machine.id}">＋ הגדרה</button>` : ''}
        </div>
        ${machine?.fields.length ? `<div class="pm-step-line pm-machine-fields">${machine.fields.map((f) => machineFieldHTML(f, values.get(f.name))).join('')}</div>` : ''}
        <div class="pm-step-line pm-step-params-edit">
          ${params.map((f) => `<label${f.mixOnly ? ' class="pm-mix-only"' : ''}><span>${f.label} <small>(${f.unit})</small></span><input type="number" inputmode="decimal" min="0" max="${f.max}" step="any" class="pm-step-param" data-param="${f.key}" value="${step[f.key] ?? ''}"></label>`).join('')}
        </div>
        <input type="text" class="pm-step-detail-input" maxlength="300" placeholder="פירוט (רשות) — מה בדיוק עושים" value="${escapeHtml(step.detail || '')}">
        <div class="pm-step-line pm-step-actions">
          <button type="button" class="btn btn-secondary btn-sm pm-step-up" data-step-id="${step.id}">▲ למעלה</button>
          <button type="button" class="btn btn-secondary btn-sm pm-step-down" data-step-id="${step.id}">▼ למטה</button>
          <button type="button" class="btn btn-danger btn-sm pm-step-delete" data-step-id="${step.id}">מחק</button>
        </div>
      </div>
    </details>`;
}

function screenMode() {
  try {
    const saved = sessionStorage.getItem(SCREEN_KEY);
    return SCREEN_MODES.includes(saved) ? saved : 'start';
  } catch {
    return 'start';
  }
}

const NEW_CATEGORY = '__new';

function categoryOptions(choices, selected) {
  return `<option value="">בחרו קטגוריה</option>${choices.filter((c) => c.name !== 'ללא סיווג' || c.id === Number(selected))
    .map((c) => `<option value="${c.id}"${Number(selected) === c.id ? ' selected' : ''}>${escapeHtml(c.label)}</option>`).join('')}<option value="${NEW_CATEGORY}">＋ קטגוריה חדשה…</option>`;
}

function stepOptions(selected) {
  return PROCESS_STEP_TYPES.map((type) => `
    <option value="${type.id}"${type.id === selected ? ' selected' : ''}>${type.label}</option>`).join('');
}

function materialLabel(row) {
  if (row.kind === 'supplier') return 'מספק';
  if (row.kind === 'process') return 'מתזרים אחר';
  return 'מהמתכון';
}

function recipeOptions(recipes, choices, selected = null) {
  return groupRecipesForPick(recipes, choices).map((g) => `<optgroup label="${escapeHtml(g.label)}">${g.recipes
    .map((r) => `<option value="${r.id}"${Number(selected) === Number(r.id) ? ' selected' : ''}>${escapeHtml(r.name)}</option>`).join('')}</optgroup>`).join('');
}

/** התזרימים לפי קטגוריות המתכונים, בסדר של מסך המתכונים */
function groupFlows(flows, recipes, choices) {
  const buckets = new Map([...choices, null].map((c) => [c?.id ?? 'none', { key: String(c?.id ?? 'none'), label: c?.label || 'בלי קטגוריה', flows: [] }]));
  for (const flow of flows) buckets.get(flowRecipeCategory(flow, recipes, choices).category?.id ?? 'none').flows.push(flow);
  return [...buckets.values()].filter((b) => b.flows.length)
    .map((b) => ({ ...b, flows: b.flows.sort((x, y) => compareFlowsByCatalog(x, y)) }));
}

function isOpenRun(run) {
  if (run.closedManually) return false;
  const left = processRemainingKg(run);
  return left == null || left > 0;
}

/** אצווה שעדיין בשלבים (לא הסתיימה) — להמשך מהיר. */
function isRunningNow(run) {
  return run.status === 'active' && !run.completedAt && !run.closedManually && !run.openingStock;
}

function searchText(...parts) {
  return escapeHtml(parts.filter(Boolean).join(' ').toLowerCase());
}

/** תווית התוקף בשורה. «חסר תוקף» רק כשהתזרים אומר כמה ימים החומר טוב. */
function expiryChipHTML(run, flow, today) {
  if (!run.expiresAt) return Number(flow?.shelfLifeDays) > 0 ? '<span class="run-open-chip is-bad">חסר תוקף</span>' : '';
  const status = expiryStatus(run.expiresAt, today);
  const [word, cls] = {
    expired: ['פג תוקף', ' is-bad'], today: ['תוקף היום', ' is-old'], tomorrow: ['תוקף מחר', ' is-old'],
  }[status] || ['בתוקף עד', ''];
  return `<span class="run-open-chip${cls}"><span>${run.frozenAt ? '🧊 ' : ''}${word}</span> ${formatDate(run.expiresAt)}</span>`;
}

/** האצווה שהסתיימה עכשיו — מסומנת ברשימת «חומרים פעילים» לכמה דקות. */
const JUST_FINISHED_MS = 10 * 60 * 1000;
let justFinished = { id: null, at: 0 };

/** אחרי «✓ סיים אצווה» של חומר: המסך הבא הוא רשימת החומרים הפעילים. */
export function showFinishedMaterial(runId) {
  justFinished = { id: Number(runId), at: Date.now() };
  setOpenProcessEdit('');
  try { sessionStorage.setItem(SCREEN_KEY, 'start'); } catch { /* ignore */ }
}

/** אחרי פתיחת כמה תזרימים יחד: אותה רשימה, בלי סימון «הסתיים עכשיו». */
export function showStartedMaterials() {
  showFinishedMaterial(0);
}

/** מיד אחרי סיום חומר: המשך לתזרים המוצר, והחומר הזה כבר מסומן שם. */
function continueToProductHTML(runs, flowById) {
  const run = runs.find(isJustFinished);
  const flow = run && processRemainingKg(run) > 0.0005 ? flowById.get(Number(run.flowId)) : null;
  if (!flow?.linkedProductFlowIds?.length) return '';
  return `<button type="button" class="btn btn-primary pm-to-product" data-flow-id="${flow.id}" data-code="${escapeHtml(run.processBatchCode || run.batchNumber || '')}">▶ התחל תזרים מוצר עם «${escapeHtml(flow.name)}»</button>`;
}

function isJustFinished(run) {
  return Number(run.id) === justFinished.id && Date.now() - justFinished.at < JUST_FINISHED_MS;
}

/** חומרים פעילים = אצוות גמורות שנשאר מהן, מקובצות לפי חומר. החומר והאצווה עם התוקף הקרוב — ראשונים. */
function groupActiveMaterials(runs, flowById) {
  const expiry = (run) => String(run.expiresAt || '9999');
  const sorted = [...runs].sort((a, b) => expiry(a).localeCompare(expiry(b)) || Number(a.id) - Number(b.id));
  const byMaterial = new Map();
  for (const run of sorted) {
    const key = run.flowId ? Number(run.flowId) : `name:${run.flowName || ''}`;
    if (!byMaterial.has(key)) byMaterial.set(key, { name: flowById.get(key)?.name || run.flowName || 'חומר', runs: [], totalKg: 0 });
    const group = byMaterial.get(key);
    group.runs.push(run);
    group.totalKg += processRemainingKg(run) || 0;
  }
  return [...byMaterial.values()];
}

function activeMaterialState(run) {
  const left = processRemainingKg(run);
  if (left == null) return ['בלי משקל'];
  const out = Number(run.outputKg);
  if (left < out - 0.0005) return [`נשאר ${formatDecimal(left)} מתוך ${kgLabel(out)}`];
  return [kgLabel(left), '<span class="nowrap-part">עוד לא נכנס למוצר</span>'];
}

function materialRunRowHTML(run, sub, chip, { inGroup = false } = {}) {
  const code = run.processBatchCode || run.batchNumber || '';
  const fresh = isJustFinished(run) ? ' <span class="run-open-chip is-new">הסתיים עכשיו</span>' : '';
  const title = inGroup ? `<bdi>${escapeHtml(code || 'אצווה')}</bdi>${fresh}` : escapeHtml(run.flowName || 'חומר');
  return `
    <tr class="edit-row pm-report-row" data-run-id="${run.id}" role="button" tabindex="0">
      <td><span class="stock-name">${title}</span><span class="stock-sub">${[code && !inGroup ? `<bdi>${escapeHtml(code)}</bdi>` : '', ...sub].filter(Boolean).join(' · ')}</span></td>
      <td class="run-col-open">${chip}</td>
      <td class="edit-col-more"><button type="button" class="edit-more pm-run-more" data-id="${run.id}" aria-label="פעולות לאצווה ${escapeHtml(code)}">⋯</button></td>
    </tr>`;
}

const kgLabel = (kg) => `${formatDecimal(kg)} ק״ג`;

async function quickStartHTML({ flows, runs, recipes, choices, steps, today }) {
  const flowById = new Map(flows.map((flow) => [Number(flow.id), flow]));
  const running = runs.filter(isRunningNow);
  const active = groupActiveMaterials(runs.filter((run) => isOpenRun(run) && !isRunningNow(run)), flowById);
  const runningRows = await Promise.all(running.map(async (run) => {
    const mult = Number(run.recipeMultiplier) || 1;
    const kg = Number(run.outputKg) > 0 ? Number(run.outputKg) : await processAutoWeightKg(run);
    return materialRunRowHTML(run, [mult !== 1 ? `×${formatDecimal(mult)}` : '', kg ? kgLabel(kg) : ''], runOpenChipHTML(run, today));
  }));
  const activeRows = active.map((group) => `
      <tr class="recipe-cat-row pm-active-head"><td colspan="3"><div><span>${escapeHtml(group.name)}</span>${group.totalKg > 0 ? `<span class="nowrap-part">סה״כ ${kgLabel(group.totalKg)}</span>` : ''}</div></td></tr>
      ${group.runs.map((run) => materialRunRowHTML(run, activeMaterialState(run), expiryChipHTML(run, flowById.get(Number(run.flowId)), today), { inGroup: true })).join('')}`);
  const head = (text) => `<tr class="recipe-cat-row"><td colspan="3">${text}</td></tr>`;
  const buckets = groupFlows(flows, recipes, choices);
  const next = continueToProductHTML(runs, flowById);
  return `
    ${next}
    ${flows.some((flow) => flow.linkedProductFlowIds?.length) ? dayMaterialsButtonHTML(next ? 'secondary' : 'primary') : ''}
    ${running.length || active.length ? `
    ${running.length ? runsTableHTML(head(`בהכנה עכשיו · ${running.length}`) + runningRows.join('')) : ''}
    ${active.length ? `<div class="pf-head"><h3>חומרים פעילים · ${active.length}</h3></div>${runsTableHTML(activeRows.join(''))}` : ''}`
    : '<p class="form-hint" style="text-align:center">אין חומר בהכנה או במקרר</p>'}
    <div class="pf-head"><h3>התחלת אצווה</h3></div>
    ${flows.length ? `
    ${flows.length > 4 ? '<input type="search" id="pm-quick-search" class="pf-search" placeholder="חיפוש תזרים או חומר גלם" aria-label="חיפוש תזרים" autocomplete="off" enterkeyhint="search">' : ''}
    <table class="stock-table edit-table pf-table pm-start-table"><colgroup><col><col class="pf-col-start"><col class="edit-col-more"></colgroup>
      ${buckets.map((bucket) => `
      <tbody class="pm-group" data-pm-group="${bucket.key}">
        ${buckets.length > 1 ? head(escapeHtml(bucket.label)) : ''}
        ${bucket.flows.map((flow) => {
    const count = (steps.get(flow.id) || []).length;
    return `
        <tr class="pm-quick-row" data-pm-flow="${flow.id}" data-search="${searchText(flow.name, bucket.label, ...(flow.materials || []).map((row) => row.name))}">
          <td><span class="stock-name">${escapeHtml(flow.name)}</span><span class="stock-sub">${[count ? '' : '<span class="pm-warn">אין שלבים</span>', flow.shelfLifeDays ? `תוקף ${flow.shelfLifeDays} ימים` : '', flow.frozenShelfLifeDays ? `🧊 ${flow.frozenShelfLifeDays}` : ''].filter(Boolean).join(' · ')}</span></td>
          <td class="pf-col-start"><button type="button" class="btn btn-primary btn-sm pm-start" data-flow-id="${flow.id}"${count ? '' : ' disabled'}>▶ התחל</button></td>
          <td class="edit-col-more"><button type="button" class="edit-more pm-flow-more" data-id="${flow.id}" aria-label="פעולות לתזרים ${escapeHtml(flow.name)}">⋯</button></td>
        </tr>`;
  }).join('')}
      </tbody>`).join('')}
    </table>
    <p class="form-hint pm-no-results hidden" id="pm-no-results">אין תזרים שמתאים לחיפוש.</p>` : '<p class="form-hint">עדיין אין תזרים. עברו ל«הגדרת תזרימים» וצרו אחד, למשל תפוחים מבושלים.</p>'}`;
}

function historyHTML({ runs, flows, today, flowFilter, date, limit }) {
  const names = new Map();
  for (const run of runs) if (run.flowId) names.set(Number(run.flowId), run.flowName || 'חומר');
  for (const flow of flows) if (names.has(Number(flow.id))) names.set(Number(flow.id), flow.name);
  const picked = names.has(Number(flowFilter)) ? Number(flowFilter) : null;
  const flowById = new Map(flows.map((flow) => [Number(flow.id), flow]));
  const shown = runs.filter((run) => (!picked || Number(run.flowId) === picked) && (!date || run.date === date));
  const page = shown.slice(0, limit);
  const row = (run) => {
    const left = processRemainingKg(run);
    const out = Number(run.outputKg) > 0 ? Number(run.outputKg) : null;
    const ended = !!run.closedManually || (left != null && left <= 0);
    const state = ended || out == null ? '' : (left < out - 0.0005 ? `נשאר ${formatDecimal(left)}` : '<span class="nowrap-part">לא נלקח</span>');
    const chip = isRunningNow(run) ? runOpenChipHTML(run, today)
      : (ended ? '<span class="run-open-chip">נגמר</span>' : expiryChipHTML(run, flowById.get(Number(run.flowId)), today));
    return materialRunRowHTML(run, [out != null ? kgLabel(out) : 'בלי משקל', state], chip);
  };
  return `
    <div class="runs-history-filters">
      <select id="pm-history-flow" aria-label="חומר">
        <option value="">כל החומרים (${runs.length})</option>
        ${[...names].sort((a, b) => a[1].localeCompare(b[1], 'he')).map(([id, name]) => `<option value="${id}"${picked === id ? ' selected' : ''}>${escapeHtml(name)}</option>`).join('')}
      </select>
      <input type="date" id="pm-history-date" aria-label="תאריך" value="${escapeHtml(date)}" max="${today}">
      ${date || picked ? '<button type="button" class="btn btn-secondary btn-sm" id="pm-history-clear" aria-label="ניקוי הסינון">✕</button>' : ''}
    </div>
    ${page.length ? runsTableHTML(groupRunsByDate(page).map((g) => `
      <tr class="recipe-cat-row"><td colspan="3">${g.date ? formatDate(g.date) : 'ללא תאריך'}</td></tr>
      ${g.runs.map(row).join('')}`).join('')) : '<p class="form-hint" style="text-align:center;padding:12px">אין אצוות להצגה</p>'}
    ${shown.length > page.length ? `<button type="button" class="btn btn-secondary" id="pm-history-more" style="width:100%;margin-top:8px">עוד ${Math.min(100, shown.length - page.length)} אצוות (מתוך ${shown.length})</button>` : ''}`;
}

export function supplierSearchHits(catalog, query) {
  const text = String(query || '').trim();
  if (!text) return [];
  return (catalog || [])
    .filter((material) => materialMatchesSearch(material, text, { supplierName: material.supplierName }))
    .slice(0, 12);
}

function supplierCatalog(materials, suppliers) {
  const names = new Map((suppliers || []).map((supplier) => [Number(supplier.id), supplier.name]));
  return (materials || []).map((material) => ({
    id: material.id,
    name: material.name || '',
    sku: material.sku || '',
    notes: material.notes || '',
    barcode: material.barcode || '',
    barcodes: Array.isArray(material.barcodes) ? material.barcodes : [],
    synonyms: Array.isArray(material.synonyms) ? material.synonyms : [],
    supplierName: names.get(Number(material.supplierId)) || '',
  }));
}

/** אותו חומר רשום גם מהמתכון וגם כמשיכה: מסבירים ומתקנים בלחיצה */
function pullDoubleHTML(flowId, d) {
  return `
    <div class="pm-missing-recipe pm-pull-double">
      <span>«${escapeHtml(d.targetName)}» ו«${escapeHtml(d.sourceName)}» רשומים שניהם, ולכן החומר נספר פעמיים וגם יורד מהמלאי.</span>
      <button type="button" class="btn btn-primary btn-sm pm-fix-double" data-flow-id="${flowId}" data-target="${escapeHtml(d.targetId)}" data-source="${d.sourceFlowId}">🔗 לקחת רק מ«${escapeHtml(d.sourceName)}»</button>
      <button type="button" class="btn btn-secondary btn-sm pm-keep-double" data-flow-id="${flowId}" data-row="${escapeHtml(d.rowId)}">שניהם נכנסים</button>
    </div>`;
}

/** מסך העריכה של תזרים חומר — אותה מסגרת כמו תזרים מוצר */
function flowEditHTML(flow, { steps, productFlows, recipes, choices, otherFlows, machines = [], missing = [] }) {
  const parts = openParts();
  const part = (id, title, value, body, opts) => setupPartHTML(`${id}-${flow.id}`, title, value, body, opts);
  const materials = flow.materials || [];
  const { category, fromRecipe } = flowRecipeCategory(flow, recipes, choices);
  const doubles = findPullDoubles(flow, otherFlows);
  const recipeRows = materials.filter((row) => row.kind === 'recipe');
  const linkedCount = (flow.linkedProductFlowIds || []).length;
  const shelf = flow.shelfLifeDays ? `תוקף ${flow.shelfLifeDays} ימים` : 'חסר תוקף';
  return `
    <div class="pm-build-item fs-edit" data-pm-flow="${flow.id}">
      ${setupTopHTML(flow.name, `${category?.label || 'בלי קטגוריה'} · חומר בתהליך`)}
      <div class="pm-save-status" role="status">כל שינוי נשמר לבד</div>
      <div class="run-secs" id="pm-edit-${flow.id}">
        ${part('msteps', 'שלבים', String(steps.length || 'אין'), `
        ${flow.followRecipePrep && flow.recipeId ? `
          <p class="form-hint">📋 השלבים מגיעים מ«דרך הכנה» של המתכון «${escapeHtml(flow.recipeName || '')}». לשינוי — עורכים במתכון (📝 דרך הכנה), או מורידים את הסימון ב«מתכון ותוקף».</p>
          ${steps.length ? `<ol class="pm-steps-readonly">${steps.map((step) => `
            <li><strong>${escapeHtml(step.name)}</strong> <span class="pm-step-type-chip">${escapeHtml(processStepLabel(step.processType) || '')}</span>
              ${formatStepParams(step) ? `<span class="pm-step-params">${escapeHtml(formatStepParams(step))}</span>` : ''}
              ${step.detail ? `<div class="pm-step-detail">${escapeHtml(step.detail)}</div>` : ''}</li>`).join('')}</ol>`
            : '<p class="form-hint">⚠️ במתכון עוד אין שלבי הכנה — מוסיפים אותם במתכון (📝 דרך הכנה).</p>'}
        ` : `
        ${flow.recipeId && (flow.pushToRecipePrep || !recipes.find((r) => Number(r.id) === Number(flow.recipeId))?.prepSteps?.length)
          ? `<p class="form-hint">📤 השלבים כאן הם דרך ההכנה של המתכון «${escapeHtml(flow.recipeName || '')}» — במסך, במצב מטבח ובספר המתכונים.</p>`
          : flow.recipeId ? '<p class="form-hint">⚠️ למתכון יש שלבי הכנה משלו, והם לא מתעדכנים מכאן. לחיבור — מסמנים ב«מתכון ותוקף» אחד משני הכיוונים.</p>'
            : '<p class="form-hint">⚠️ בלי מתכון — השלבים לא יופיעו בספר המתכונים. בוחרים מתכון ב«מתכון ותוקף».</p>'}
        <div class="pm-steps">${steps.map((step, index) => stepRowHTML(step, index, { machines, parts })).join('')}</div>
        <div class="pm-add-row">
          <input type="text" class="pm-new-step-name" placeholder="שלב חדש" enterkeyhint="done">
          <select class="pm-new-step-type" aria-label="סוג השלב">${stepOptions('plain')}</select>
          <button type="button" class="btn btn-secondary btn-sm pm-add-step" data-flow-id="${flow.id}">＋ הוסף</button>
        </div>`}`, { open: true, warn: !steps.length })}
        ${part('details', 'מתכון ותוקף', [category ? (flow.recipeName || 'בלי מתכון') : 'חסרה קטגוריה', shelf].join(' · '), `
        <div class="form-group">
          <label>קטגוריה</label>
          ${fromRecipe ? `<p class="form-hint" style="margin:0"><b>${escapeHtml(category.label)}</b> · לפי המתכון. לשינוי מעבירים את המתכון לקטגוריה אחרת.</p>`
    : `<select class="pm-edit-category" data-before="${category?.id || ''}">${categoryOptions(choices, category?.id)}</select>
          <p class="form-hint">קטגוריות המתכונים. אם תבחרו מתכון, הקטגוריה תהיה שלו.</p>`}
        </div>
        <div class="form-group">
          <label>שם</label>
          <input type="text" class="pm-edit-name" value="${escapeHtml(flow.name)}">
        </div>
        <div class="form-group">
          <label>מתכון (רשות)</label>
          <select class="pm-edit-recipe">
            <option value="">בלי מתכון</option>
            ${recipeOptions(recipes, choices, flow.recipeId)}
          </select>
          <p class="form-hint">בחירת מתכון ממלאת את פירוט החומרים. אפשר להוסיף אחר כך חומרים מהספק.</p>
          <div class="pm-prep-link">
            <label class="pm-follow-prep">
              <input type="checkbox" class="pm-edit-follow-prep"${flow.followRecipePrep ? ' checked' : ''}${flow.recipeId ? '' : ' disabled'}>
              <span><strong>⬇ התזרים לפי «דרך הכנה» של המתכון</strong><br><small>השלבים, הזמנים והטמפ׳ נלקחים מהמתכון ומתעדכנים כשמשנים אותו שם.</small></span>
            </label>
            <label class="pm-follow-prep">
              <input type="checkbox" class="pm-edit-push-prep"${flow.pushToRecipePrep ? ' checked' : ''}${flow.recipeId ? '' : ' disabled'} data-recipe-has-prep="${recipes.find((r) => Number(r.id) === Number(flow.recipeId))?.prepSteps?.length ? '1' : ''}">
              <span><strong>⬆ «דרך הכנה» של המתכון לפי התזרים</strong><br><small>בונים את השלבים כאן — והם נכתבים לדרך ההכנה במתכון (גם לדף A4) בכל שינוי.</small></span>
            </label>
          </div>
        </div>
        <div class="pm-shelf-row">
          <div class="form-group">
            <label>ימי תוקף</label>
            <input type="number" class="pm-edit-days" min="1" step="1" inputmode="numeric" value="${flow.shelfLifeDays || ''}" placeholder="רשות">
          </div>
          <div class="form-group">
            <label>🧊 ימי תוקף בהקפאה</label>
            <input type="number" class="pm-edit-frozen-days" min="1" step="1" inputmode="numeric" value="${flow.frozenShelfLifeDays || ''}" placeholder="רשות">
          </div>
        </div>
        <p class="form-hint pm-shelf-hint">התוקף של כל אצווה נקבע מכאן לבד. עם ימי הקפאה מופיע באצווה כפתור «🧊 הקפאתי».</p>
        <div class="form-group">
          <label>תפוקה רגילה אחרי בישול או אפייה (%)</label>
          <input type="number" class="pm-edit-yield" min="1" max="100" step="0.1" value="${flow.expectedYieldPct || ''}" placeholder="למשל 60">
        </div>
        `, { warn: !flow.shelfLifeDays || !category })}
        ${part('materials', 'חומרים', materials.length ? `${materials.length}${doubles.length ? ' · ⚠ רשום פעמיים' : ''}${missing.length ? ` · ${missing.length} חסרים מהמתכון` : ''}` : 'אין', `
        ${missing.length ? `
          <div class="pm-missing-recipe">
            <span>במתכון יש, ובתזרים אין: <strong>${escapeHtml(missing.map((row) => row.name).join(', '))}</strong></span>
            <button type="button" class="btn btn-primary btn-sm pm-add-missing" data-flow-id="${flow.id}">＋ הוסף</button>
          </div>` : ''}
        ${doubles.map((d) => pullDoubleHTML(flow.id, d)).join('')}
        ${materials.length ? materials.map((row) => `
          <div class="pm-material-row" style="margin:0 0 6px">
            <span class="form-hint" style="margin:0">
              ${escapeHtml(row.name)} · ${materialLabel(row)}
              ${row.quantity ? ` · במתכון ${formatDecimal(row.quantity)} ${escapeHtml(row.unit || '')}` : ''}
            </span>
            ${row.kind === 'recipe' && otherFlows.length ? `
              <select class="pm-material-pull" data-flow-id="${flow.id}" data-material-id="${escapeHtml(row.id)}" aria-label="נמשך מתזרים">
                <option value="">מהספק / מהמחסן</option>
                ${otherFlows.map((other) => `<option value="${other.id}"${Number(row.pullFlowId) === Number(other.id) ? ' selected' : ''}>🔗 נמשך מ«${escapeHtml(other.name)}»</option>`).join('')}
              </select>` : ''}
            <button type="button" class="btn btn-danger btn-sm pm-remove-material" data-flow-id="${flow.id}" data-material-id="${escapeHtml(row.id)}">הסר</button>
          </div>`).join('') : '<p class="form-hint">אין עדיין פירוט. בחרו מתכון, או הוסיפו חומר מספק.</p>'}
        ${materials.some((row) => row.kind === 'recipe') ? '<p class="form-hint">🔗 חומר מהמתכון שמגיע מתזרים אחר (למשל תפוחים ← תפוחים מבושלים): באצווה רושמים כמה ממנו, והוא נמשך אוטומטית מהמקרר.</p>' : ''}
        <div class="form-group pm-supplier-box">
          <label>חומר מהספק</label>
          <input type="search" class="pm-supplier-search" placeholder="רשמו שם, מק״ט או ספק" autocomplete="off" enterkeyhint="search">
          <div class="pm-supplier-results"><p class="form-hint">רשמו כדי למצוא חומר, ואז לחצו עליו.</p></div>
        </div>
        <div class="form-group">
          <label>משיכה מתזרים חומר אחר</label>
          <select class="pm-process-pick">
            <option value="">בחר תזרים</option>
            ${otherFlows.map((row) => `<option value="${row.id}" data-target="${escapeHtml(suggestPullTarget(row, materials)?.id || '')}">${escapeHtml(row.name)}</option>`).join('')}
          </select>
          ${recipeRows.length ? `
          <div class="pm-replace-box" hidden>
            <label>במקום איזה חומר במתכון?</label>
            <select class="pm-replace-pick" aria-label="במקום איזה חומר במתכון">
              <option value="">בחרו חומר</option>
              ${recipeRows.map((row) => `<option value="${escapeHtml(row.id)}">${escapeHtml(row.name)}${row.quantity ? ` (${formatDecimal(row.quantity)} ${escapeHtml(row.unit || '')})` : ''}</option>`).join('')}
              <option value="extra">אף אחד — נכנס בנוסף למתכון</option>
            </select>
          </div>` : ''}
          <button type="button" class="btn btn-secondary btn-sm pm-add-process" data-flow-id="${flow.id}">הוסף משיכה</button>
          <p class="form-hint">למשל מילוי שמושך תפוחים מבושלים במקום התפוחים שבמתכון. באצווה רושמים כמה ק״ג, והמנות מחושבות לבד.</p>
        </div>
        `)}
        ${part('links', 'מופיע בתזרימי מוצר', linkedCount ? `${linkedCount} מתוך ${productFlows.length}` : 'לא סומן', `
        <div class="form-group">
          <div class="pm-link-list">
            ${productFlows.map((productFlow) => `
              <label class="checkbox-label">
                <input type="checkbox" class="pm-link-flow" value="${productFlow.id}"${(flow.linkedProductFlowIds || []).map(Number).includes(Number(productFlow.id)) ? ' checked' : ''}>
                <span>${escapeHtml(productFlow.name)}${productFlow.targetLabel ? ` · ${escapeHtml(productFlow.targetLabel)}` : ''}</span>
              </label>`).join('') || '<p class="form-hint">אין תזרימי מוצר</p>'}
          </div>
        </div>
        `)}
        ${part('checks', 'הכנות וניקיון', '', `
        <div class="form-group">
          <div class="pm-checklists-host" data-flow-id="${flow.id}"><p class="form-hint">טוען…</p></div>
        </div>
        `)}
      </div>
      <button type="button" class="pm-delete" data-flow-id="${flow.id}" hidden>מחק תזרים</button>
    </div>`;
}

const SCREEN_TABS = [
  { id: 'start', label: 'הפעלה' },
  { id: 'history', label: 'היסטוריה' },
  { id: 'build', label: 'הגדרת תזרימים' },
];

function newFlowFormHTML({ choices, recipes, open }) {
  return `
      <div class="card pm-new-flow${open ? '' : ' hidden'}">
        <div class="card-title">תזרים חומר חדש</div>
        <p class="form-hint">מתכון הוא התחלה, לא חובה. אפשר לבנות תזרים ולהוסיף אליו חומרים מהספק, או למשוך אצווה מתזרים חומר אחר.</p>
        <div class="form-group">
          <label for="pm-new-recipe">מתכון</label>
          <select id="pm-new-recipe">
            <option value="">בלי מתכון — אפשר לחבר אחר כך</option>
            ${recipeOptions(recipes, choices)}
          </select>
        </div>
        <div class="form-group" id="pm-new-category-box">
          <label for="pm-new-category">קטגוריה</label>
          <select id="pm-new-category">${categoryOptions(choices, '')}</select>
          <p class="form-hint">רק בלי מתכון. עם מתכון הקטגוריה מגיעה ממנו.</p>
        </div>
        <div class="form-group">
          <label for="pm-new-name">שם החומר</label>
          <input type="text" id="pm-new-name" placeholder="מתמלא אוטומטית מבחירת המתכון">
          <p class="form-hint" id="pm-new-name-hint">בחרו מתכון והשם יתמלא. אפשר לשנות אותו לפני השמירה.</p>
        </div>
        <div class="pm-shelf-row">
          <div class="form-group">
            <label for="pm-new-days">ימי תוקף</label>
            <input type="number" id="pm-new-days" min="1" step="1" inputmode="numeric" placeholder="רשות">
          </div>
          <div class="form-group">
            <label for="pm-new-frozen-days">🧊 ימי תוקף בהקפאה</label>
            <input type="number" id="pm-new-frozen-days" min="1" step="1" inputmode="numeric" placeholder="רשות">
          </div>
        </div>
        <p class="form-hint pm-shelf-hint">למשל בצק: 7 ימים במקרר, 30 במקפיא.</p>
        <div class="form-group">
          <label for="pm-new-yield">תפוקה רגילה אחרי בישול או אפייה (%)</label>
          <input type="number" id="pm-new-yield" min="1" max="100" step="0.1" inputmode="decimal" placeholder="למשל 60">
          <p class="form-hint">רק בשלב בישול או אפייה. סטייה של יותר מ־20% מבקשת אישור.</p>
        </div>
        <button type="button" class="btn btn-primary" id="pm-create" style="width:100%">צור תזרים</button>
      </div>`;
}

function materialFlowRow(flow, stepCount) {
  const materials = (flow.materials || []).length;
  return {
    id: flow.id,
    name: flow.name,
    warn: !stepCount || !flow.shelfLifeDays,
    sub: [
      stepCount ? (stepCount === 1 ? 'שלב אחד' : `${stepCount} שלבים`) : 'אין שלבים',
      materials ? (materials === 1 ? 'חומר אחד' : `${materials} חומרים`) : 'בלי חומרים',
      flow.shelfLifeDays ? `תוקף ${flow.shelfLifeDays} ימים` : 'חסר תוקף',
    ].join(' · '),
  };
}

async function editBodyHTML(flow, { flows, recipes, choices, steps }) {
  const [rawMaterials, suppliers, overview, machineRows, missing] = await Promise.all([
    getRawMaterials(), getSuppliers(), getAllFlowsOverview(), getProductionMachines(), missingRecipeMaterials(flow),
  ]);
  const machines = await Promise.all(machineRows.map(async (m) => ({
    ...m,
    fields: (await getProductionMachineFields(m.id)).map((f) => ({ ...f, unitLabel: f.unit === 'num' || f.measureKind === 'text' ? '' : getMachineUnitLabel(f.measureKind, f.unit) })),
  })));
  return `
      <script type="application/json" id="pm-supplier-catalog">${JSON.stringify(supplierCatalog(rawMaterials, suppliers)).replace(/</g, '\\u003c')}</script>
      ${flowEditHTML(flow, {
    steps, recipes, choices, machines, missing,
    productFlows: overview.filter((row) => !isProcessFlow(row)),
    otherFlows: flows.filter((item) => Number(item.id) !== Number(flow.id)),
  })}`;
}

export async function renderProcessWorkspaceHTML(forcedMode, { historyDate = '', historyLimit = HISTORY_PAGE } = {}) {
  // תיקון קישור שגוי לחומר גלם (שם החומר בתזרים ≠ שם חומר הגלם). לא עושה כלום כשהכול תקין.
  await repairProcessMaterialLinks().catch(() => 0);
  const [flows, runs, recipes, choices] = await Promise.all([
    listProcessFlows(),
    listProcessRuns(),
    getRecipes(),
    listFlowCategories(),
  ]);
  const today = todayISO();
  const mode = SCREEN_MODES.includes(forcedMode) ? forcedMode : screenMode();
  const steps = new Map();
  for (const flow of flows) steps.set(flow.id, await getFlowStepsForFlow(flow.id));

  let body = '';
  let editing = false;
  if (mode === 'history') {
    body = historyHTML({
      runs, flows, today, flowFilter: sessionStorage.getItem(HISTORY_FLOW_KEY) || '', date: historyDate, limit: historyLimit,
    });
  } else if (mode === 'build') {
    const edited = flows.find((flow) => String(flow.id) === String(openEditId()));
    editing = !!edited;
    body = edited
      ? await editBodyHTML(edited, { flows, recipes, choices, steps: steps.get(edited.id) || [] })
      : `
      ${newFlowFormHTML({ choices, recipes, open: !flows.length })}
      ${setupListHTML(groupFlows(flows, recipes, choices).map((bucket) => ({
    label: bucket.label,
    rows: bucket.flows.map((flow) => materialFlowRow(flow, (steps.get(flow.id) || []).length)),
  })))}`;
  } else {
    body = await quickStartHTML({ flows, runs, recipes, choices, steps, today });
  }

  if (editing) return body;
  return `
    <div class="pm-tabs" role="tablist" aria-label="תצוגת חומרים">
      ${SCREEN_TABS.map((tab) => `
        <button type="button" role="tab" class="pm-tab pm-screen${mode === tab.id ? ' active' : ''}" data-pm-screen="${tab.id}" aria-selected="${mode === tab.id}">${tab.label}</button>`).join('')}
    </div>
    ${body}`;
}

/** חלון שכפול: שם ומתכון. כל השאר מועתק, והתזרים החדש נפתח לעריכה */
async function openDuplicateFlow(flowId, onCreated) {
  await saveChain;
  const [flows, recipes, choices] = await Promise.all([listProcessFlows(), getRecipes(), listFlowCategories()]);
  const flow = flows.find((row) => String(row.id) === String(flowId));
  if (!flow) throw new Error('תזרים לא נמצא');
  const used = new Set(flows.map((row) => Number(row.recipeId)).filter(Boolean));
  const free = recipes.filter((recipe) => !used.has(Number(recipe.id)));
  const names = new Set(flows.map((row) => row.name));
  const base = flow.name.slice(0, 48);
  let copyName = `${base} (עותק)`;
  for (let i = 2; names.has(copyName); i += 1) copyName = `${base} (עותק ${i})`;
  openModal({
    title: `שכפול «${flow.name}»`,
    bodyHTML: `
      <div class="form-group"><label for="pm-dup-recipe">מתכון לתזרים החדש</label>
        <select id="pm-dup-recipe"><option value="">בלי מתכון כרגע</option>
          ${recipeOptions(free, choices)}
        </select>
        <p class="form-hint">מופיעים רק מתכונים שאין להם עדיין תזרים. החומרים יגיעו מהמתכון שתבחרו.</p></div>
      <div class="form-group"><label for="pm-dup-name">שם</label>
        <input type="text" id="pm-dup-name" maxlength="60" value="${escapeHtml(copyName)}" enterkeyhint="done"></div>
      <p class="form-hint">מועתקים: שלבים, מכונות, תוקף, תפוקה, שיוך למוצרים, הכנות וניקיון. «${escapeHtml(flow.name)}» לא משתנה.</p>`,
    footerHTML: '<button type="button" class="btn btn-secondary modal-cancel">ביטול</button><button type="button" class="btn btn-primary" id="pm-dup-save">שכפל ופתח</button>',
  });
  const recipeEl = document.getElementById('pm-dup-recipe');
  const nameEl = document.getElementById('pm-dup-name');
  let typed = false;
  nameEl.addEventListener('input', () => { typed = true; });
  recipeEl.addEventListener('change', () => {
    if (!typed) nameEl.value = (recipeEl.value && recipeEl.selectedOptions[0].textContent.trim().slice(0, 60)) || copyName;
  });
  bindModalForm('#pm-dup-save', '#pm-dup-name', async () => {
    const id = await duplicateProcessFlow(flow.id, { name: nameEl.value, recipeId: Number(recipeEl.value) || null });
    showToast('התזרים שוכפל ✓ אפשר לערוך');
    onCreated(id);
  });
}

export function bindProcessFlowBuilder(container, rerender) {
  const loadChecklists = async (item) => {
    const host = item?.querySelector('.pm-checklists-host');
    if (!host || host.dataset.loaded) return;
    host.dataset.loaded = '1';
    const { flowChecklistsManageHTML, bindFlowChecklistsManage } = await import('./flow-checklists.js?v=814');
    const flowId = Number(host.dataset.flowId);
    const showCounts = () => {
      const n = (kind) => host.querySelectorAll(`[data-kind="${kind}"] .fcl-manage-item`).length;
      const value = host.closest('details')?.querySelector('.run-sec-value');
      if (value) value.textContent = n('prep') + n('clean') ? `${n('prep')} הכנות · ${n('clean')} ניקיון` : 'אין';
    };
    host.innerHTML = await flowChecklistsManageHTML(flowId);
    bindFlowChecklistsManage(host, flowId, { onChange: showCounts });
    showCounts();
  };
  const editor = container.querySelector('.pm-build-item');
  if (editor) loadChecklists(editor).catch((err) => console.warn('flow checklists', err));

  const openEdit = (id) => { setOpenProcessEdit(id); rerender(); };
  const openHistory = (id) => {
    try {
      sessionStorage.setItem(HISTORY_FLOW_KEY, String(id));
      sessionStorage.setItem(SCREEN_KEY, 'history');
    } catch { /* ignore */ }
    rerender();
  };
  bindSetupList(container, {
    onOpen: openEdit,
    onNew: () => {
      container.querySelector('.pm-new-flow')?.classList.toggle('hidden');
      document.getElementById('pm-new-recipe')?.focus();
    },
    onMenu: (id) => openActionsMenu(container.querySelector(`[data-setup-flow="${id}"] .stock-name`)?.textContent.trim() || 'תזרים', [
      ['edit', '✏️ עריכה'],
      ['copy', '📋 שכפול התזרים'],
      ['history', '🕘 היסטוריית אצוות'],
    ], (act) => {
      if (act === 'copy') return openDuplicateFlow(id, openEdit);
      return act === 'edit' ? openEdit(id) : openHistory(id);
    }),
  });
  container.querySelector('[data-setup-back]')?.addEventListener('click', async () => {
    await saveChain;
    openEdit('');
  });
  editor?.querySelector('[data-setup-menu]')?.addEventListener('click', () => {
    openActionsMenu(editor.querySelector('.run-top h2').textContent, [
      ['rename', '✏️ שינוי שם'],
      ['copy', '📋 שכפול התזרים'],
      ['history', '🕘 היסטוריית אצוות'],
      ['delete', '🗑 מחיקת התזרים', true],
    ], (act) => {
      if (act === 'copy') return openDuplicateFlow(editor.dataset.pmFlow, openEdit);
      if (act === 'history') openHistory(editor.dataset.pmFlow);
      else if (act === 'delete') editor.querySelector('.pm-delete').click();
      else {
        const input = editor.querySelector('.pm-edit-name');
        input.closest('details').open = true;
        input.focus();
        input.select();
      }
      return undefined;
    });
  });
  container.querySelectorAll('.pm-screen').forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = SCREEN_MODES.includes(btn.dataset.pmScreen) ? btn.dataset.pmScreen : 'start';
      setOpenProcessEdit('');
      try { sessionStorage.setItem(SCREEN_KEY, next); } catch { /* ignore */ }
      rerender();
    });
  });

  const quickSearch = container.querySelector('#pm-quick-search');
  quickSearch?.addEventListener('input', () => {
    const q = quickSearch.value.trim().toLowerCase();
    let shown = 0;
    container.querySelectorAll('.pm-group').forEach((group) => {
      let groupShown = 0;
      group.querySelectorAll('.pm-quick-row').forEach((row) => {
        const hit = !q || String(row.dataset.search || '').includes(q);
        row.classList.toggle('hidden', !hit);
        if (hit) groupShown += 1;
      });
      group.classList.toggle('hidden', !groupShown);
      shown += groupShown;
    });
    container.querySelector('#pm-no-results')?.classList.toggle('hidden', shown > 0);
  });
  quickSearch?.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    const visible = [...container.querySelectorAll('.pm-quick-row:not(.hidden)')];
    if (visible.length === 1) visible[0].querySelector('.pm-start')?.click();
  });

  const refilter = () => {
    delete container.dataset.pmHistoryLimit;
    rerender();
  };
  container.querySelector('#pm-history-flow')?.addEventListener('change', (e) => {
    sessionStorage.setItem(HISTORY_FLOW_KEY, e.target.value);
    refilter();
  });
  container.querySelector('#pm-history-date')?.addEventListener('change', (e) => {
    container.dataset.pmHistoryDate = e.target.value;
    refilter();
  });
  container.querySelector('#pm-history-clear')?.addEventListener('click', () => {
    delete container.dataset.pmHistoryDate;
    sessionStorage.removeItem(HISTORY_FLOW_KEY);
    refilter();
  });
  container.querySelector('#pm-history-more')?.addEventListener('click', () => {
    container.dataset.pmHistoryLimit = String((Number(container.dataset.pmHistoryLimit) || HISTORY_PAGE) + 100);
    rerender();
  });

  container.querySelectorAll('.pm-add-step').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const card = btn.closest('[data-pm-flow]');
      try {
        const name = card?.querySelector('.pm-new-step-name')?.value;
        if (!String(name || '').trim()) {
          showToast('רשמו שם לשלב');
          return;
        }
        btn.disabled = true;
        await saveChain;
        await addProcessStep(btn.dataset.flowId, {
          name,
          processType: card?.querySelector('.pm-new-step-type')?.value,
        });
        showToast('השלב נוסף');
        setOpenProcessEdit(btn.dataset.flowId);
        try { sessionStorage.setItem('yitzur-pm-focus-step', '1'); } catch { /* ignore */ }
        rerender();
      } catch (err) {
        btn.disabled = false;
        showToast(err.message || 'שגיאה');
      }
    });
  });

  container.querySelectorAll('details[data-part]').forEach((item) => {
    item.addEventListener('toggle', () => {
      setPartOpen(item.dataset.part, item.open);
      if (!item.open || !item.classList.contains('pm-step-row')) return;
      item.parentElement.querySelectorAll('.pm-step-row[open]').forEach((other) => { if (other !== item) other.open = false; });
    });
  });

  container.querySelectorAll('.pm-new-step-name').forEach((input) => {
    // סוג השלב נבחר לבד לפי השם («בישול תפוחים» ← בישול), עד שבוחרים ביד
    const type = input.closest('.pm-add-row')?.querySelector('.pm-new-step-type');
    type?.addEventListener('change', () => { type.dataset.picked = '1'; });
    input.addEventListener('input', () => {
      if (type && !type.dataset.picked) type.value = inferProcessStepType(input.value);
    });
    input.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      input.closest('.pm-add-row')?.querySelector('.pm-add-step')?.click();
    });
  });

  container.querySelectorAll('.pm-step-row').forEach((row) => {
    const id = Number(row.dataset.stepId);
    const pending = new Map();
    let timer = null;
    const showStep = (step) => {
      row.querySelector('.pm-step-title').textContent = step.name;
      row.querySelector('.pm-step-meta').textContent = stepMeta(step);
    };
    const flush = () => {
      clearTimeout(timer);
      if (!pending.size) return Promise.resolve();
      const patch = {};
      for (const [key, value] of pending) {
        if (key.startsWith('machine:')) (patch.machineValues ||= {})[key.slice(8)] = value;
        else patch[key] = value;
      }
      pending.clear();
      return saveInCard(row, async () => {
        await updateProcessStep(id, patch);
        const step = await db.flowSteps.get(id);
        if (step) showStep(step);
      });
    };
    const watch = (el, key) => {
      el?.addEventListener('input', () => {
        pending.set(key, el.value);
        clearTimeout(timer);
        timer = setTimeout(flush, 900);
      });
      el?.addEventListener('change', flush);
    };
    watch(row.querySelector('.pm-step-name'), 'name');
    watch(row.querySelector('.pm-step-type'), 'processType');
    watch(row.querySelector('.pm-step-detail-input'), 'detail');
    row.querySelectorAll('.pm-step-param').forEach((el) => watch(el, el.dataset.param));
    row.querySelectorAll('.pm-machine-val').forEach((el) => watch(el, `machine:${el.dataset.field}`));
    // זמן מיקסר איטי / מהיר — רק כשסוג השלב «מיקסר»
    row.querySelector('.pm-step-type')?.addEventListener('change', (event) => { row.dataset.stepType = event.target.value; });

    const setMachine = (name) => saveInCard(row, async () => {
      await updateProcessStep(id, { machineName: name });
      rerender();
    });
    const machineSelect = row.querySelector('.pm-step-machine');
    const machineBefore = machineSelect?.value || '';
    machineSelect?.addEventListener('change', async () => {
      await flush();
      if (machineSelect.value !== '__new__') {
        setMachine(machineSelect.value);
        return;
      }
      machineSelect.value = machineBefore;
      const { openMachineForm, MIXER_STARTER_FIELDS } = await import('../recipes-machines.js?v=814');
      openMachineForm({ dataset: {} }, {
        starterFields: row.dataset.stepType === 'mix' ? MIXER_STARTER_FIELDS : [],
        onSaved: async (machineId) => setMachine((await getProductionMachines()).find((m) => m.id === machineId)?.name),
      });
    });
    row.querySelector('.pm-machine-field-add')?.addEventListener('click', async (event) => {
      const machineId = Number(event.currentTarget.dataset.machineId);
      await flush();
      const { openMachineFieldForm } = await import('../recipes-machines.js?v=814');
      openMachineFieldForm({ machineId, onSaved: rerender });
    });

    row.querySelector('.pm-step-delete')?.addEventListener('click', async () => {
      await flush(); // אם יבטלו את המחיקה — מה שהוקלד בשלב נשאר
      await deleteWithUndo({
        text: row.querySelector('.pm-step-title').textContent,
        row: `.pm-step-row[data-step-id="${id}"]`,
        commit: () => deleteProcessStep(id),
        refresh: rerender,
      });
    });
    row.querySelectorAll('.pm-step-up, .pm-step-down').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await flush();
        await saveInCard(row, () => moveProcessStep(id, btn.classList.contains('pm-step-up') ? -1 : 1));
        rerender();
      });
    });
  });

  const readSupplierCatalog = () => {
    try {
      return JSON.parse(document.getElementById('pm-supplier-catalog')?.textContent || '[]');
    } catch {
      return [];
    }
  };

  const showSupplierMatches = (box, query) => {
    const results = box?.querySelector('.pm-supplier-results');
    if (!results) return;
    const text = String(query || '').trim();
    if (!text) {
      results.innerHTML = '<p class="form-hint">רשמו כדי למצוא חומר, ואז לחצו עליו.</p>';
      return;
    }
    const matches = supplierSearchHits(readSupplierCatalog(), text);
    if (!matches.length) {
      results.innerHTML = '<p class="form-hint">אין חומר שמתאים למה שנרשם.</p>';
      return;
    }
    results.innerHTML = matches.map((material) => `
      <button type="button" class="btn btn-secondary btn-sm pm-supplier-hit" data-id="${material.id}" data-name="${escapeHtml(material.name)}" style="display:block;width:100%;margin-bottom:4px;text-align:right">
        ${escapeHtml(material.name)}${material.supplierName ? ` · ${escapeHtml(material.supplierName)}` : ''}
      </button>`).join('');
  };

  container.querySelectorAll('.pm-supplier-search').forEach((input) => {
    input.addEventListener('input', () => showSupplierMatches(input.closest('.pm-supplier-box'), input.value));
    input.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      input.closest('.pm-supplier-box')?.querySelector('.pm-supplier-hit')?.click();
    });
  });

  container.querySelectorAll('.pm-supplier-box').forEach((box) => {
    box.addEventListener('click', async (event) => {
      const btn = event.target.closest('.pm-supplier-hit');
      if (!btn || !box.contains(btn)) return;
      const card = btn.closest('[data-pm-flow]');
      try {
        await addProcessMaterial(card?.dataset.pmFlow, {
          kind: 'supplier',
          name: btn.dataset.name,
          rawMaterialId: btn.dataset.id,
        });
        showToast('החומר נוסף');
        rerender();
      } catch (err) {
        showToast(err.message || 'שגיאה');
      }
    });
  });

  container.querySelectorAll('.pm-add-process').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const card = btn.closest('[data-pm-flow]');
      const select = card?.querySelector('.pm-process-pick');
      const picked = select?.selectedOptions?.[0];
      if (!picked?.value) {
        showToast('בחר תזרים למשיכה');
        return;
      }
      const replace = card.querySelector('.pm-replace-pick');
      if (replace && !replace.value) {
        showToast('בחרו במקום איזה חומר במתכון הוא נכנס');
        replace.focus();
        return;
      }
      try {
        if (replace && replace.value !== 'extra') {
          await setProcessMaterialPull(btn.dataset.flowId, replace.value, picked.value);
          setOpenProcessEdit(btn.dataset.flowId);
          showToast(`«${picked.textContent.trim()}» נכנס במקום החומר מהמתכון ✓`);
          rerender();
          return;
        }
        await addProcessMaterial(btn.dataset.flowId, {
          kind: 'process',
          asExtra: replace?.value === 'extra',
          name: picked.textContent.trim(),
          sourceFlowId: picked.value,
          sourceFlowName: picked.textContent.trim(),
        });
        showToast('המשיכה נוספה');
        rerender();
      } catch (err) {
        showToast(err.message || 'שגיאה');
      }
    });
  });

  container.querySelectorAll('.pm-process-pick').forEach((sel) => sel.addEventListener('change', () => {
    const box = sel.closest('.form-group').querySelector('.pm-replace-box');
    if (!box) return;
    box.hidden = !sel.value;
    box.querySelector('select').value = sel.selectedOptions[0]?.dataset.target || '';
  }));

  const doubleAction = (selector, action, message) => container.querySelectorAll(selector).forEach((btn) => btn.addEventListener('click', async () => {
    if (btn.disabled) return;
    btn.disabled = true;
    try {
      await action(btn.dataset);
      showToast(message);
      setOpenProcessEdit(btn.dataset.flowId);
      rerender();
    } catch (err) {
      btn.disabled = false;
      showToast(err.message || 'שגיאה');
    }
  }));
  doubleAction('.pm-fix-double', (d) => setProcessMaterialPull(d.flowId, d.target, d.source), 'חובר. החומר נספר פעם אחת ✓');
  doubleAction('.pm-keep-double', (d) => markProcessMaterialExtra(d.flowId, d.row), 'נשמר: שניהם נכנסים');

  container.querySelectorAll('.pm-material-pull').forEach((sel) => {
    sel.addEventListener('change', async () => {
      try {
        await setProcessMaterialPull(sel.dataset.flowId, sel.dataset.materialId, sel.value || null);
        showToast(sel.value ? 'סומן: נמשך מתזרים ✓' : 'בוטל — מהספק / מהמחסן');
        setOpenProcessEdit(sel.dataset.flowId);
        rerender();
      } catch (err) {
        showToast(err.message || 'שגיאה');
      }
    });
  });

  container.querySelectorAll('.pm-add-missing').forEach((btn) => btn.addEventListener('click', async () => {
    btn.disabled = true;
    try {
      const added = await addMissingRecipeMaterials(btn.dataset.flowId);
      showToast(`נוסף לתזרים: ${added.join(', ')} ✓`);
      setOpenProcessEdit(btn.dataset.flowId);
      rerender();
    } catch (err) {
      btn.disabled = false;
      showToast(err.message || 'שגיאה');
    }
  }));

  container.querySelectorAll('.pm-remove-material').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        await removeProcessMaterial(btn.dataset.flowId, btn.dataset.materialId);
        setOpenProcessEdit(btn.dataset.flowId);
        rerender();
      } catch (err) {
        showToast(err.message || 'שגיאה');
      }
    });
  });

  const openId = openEditId();
  if (openId) {
    const card = document.querySelector(`[data-pm-flow="${openId}"]`);
    const stepName = card?.querySelector('.pm-new-step-name');
    let focusStep = false;
    try {
      focusStep = sessionStorage.getItem('yitzur-pm-focus-step') === '1';
      sessionStorage.removeItem('yitzur-pm-focus-step');
    } catch { /* ignore */ }
    if (focusStep) {
      stepName?.scrollIntoView({ block: 'center' });
      stepName?.focus();
    } else {
      card?.querySelector('.pm-step-row[open]')?.scrollIntoView({ block: 'nearest' });
    }
  }
}

/** «＋ קטגוריה חדשה» ברשימה: שם אחד, והיא נוצרת גם במסך המתכונים */
export function askNewCategory(select, before, onCreated) {
  select.value = before;
  askName('קטגוריה חדשה', '', async (name) => onCreated(await addRecipeCategory(name)));
}

/** בחירת קטגוריה בטופס תזרים חדש: מוסתרת כשיש מתכון, כי אז היא מגיעה ממנו */
export function bindNewFlowCategory() {
  const select = document.getElementById('pm-new-category');
  const recipe = document.getElementById('pm-new-recipe');
  if (!select) return;
  recipe?.addEventListener('change', () => { document.getElementById('pm-new-category-box').hidden = !!recipe.value; });
  let before = '';
  select.addEventListener('change', () => {
    if (select.value !== NEW_CATEGORY) { before = select.value; return; }
    askNewCategory(select, before, async (id) => {
      select.innerHTML = categoryOptions(await listFlowCategories(), id);
      before = select.value;
    });
  });
}

export function workspaceCategoryId() {
  const value = document.getElementById('pm-new-category')?.value || '';
  return value === NEW_CATEGORY || document.getElementById('pm-new-recipe')?.value ? '' : value;
}
