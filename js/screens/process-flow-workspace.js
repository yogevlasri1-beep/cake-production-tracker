import { compareFlowsByCatalog } from '../catalog-order.js?v=709';
import { db, getAllFlowsOverview, getCategories, getCategoryGroups, getFlowStepsForFlow } from '../db.js?v=709';
import {
  getMachineUnitLabel, getProductionMachineFields, getProductionMachines, getRawMaterials, getRecipes, getSuppliers, materialMatchesSearch,
} from '../kitchen-db.js?v=709';
import { markFieldsSaved } from '../update-quiet.js?v=709';
import { HISTORY_PAGE, groupRunsByDate, runOpenChipHTML, runsTableHTML } from './run-rows.js?v=709';
import { escapeHtml, formatDate, formatDecimal, formatMoney, showToast, todayISO } from '../utils.js?v=709';
import {
  addMissingRecipeMaterials,
  missingRecipeMaterials,
  addProcessMaterial,
  addProcessStep,
  deleteProcessStep,
  listProcessFlows,
  listProcessRuns,
  moveProcessStep,
  processAutoWeightKg,
  processRemainingKg,
  removeProcessMaterial,
  setProcessMaterialPull,
  repairProcessMaterialLinks,
  updateProcessStep,
} from '../process-materials.js?v=709';
import {
  PROCESS_STEP_TYPES, PROCESS_STEP_PARAM_FIELDS, expiryStatus, isProcessFlow, formatStepParams, inferProcessStepType,
  processStepLabel, sanitizeStepMachine,
} from '../process-materials-math.js?v=709';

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

const OPEN_KEY = 'yitzur-pm-open-parts';

/** אילו שלבים וחלקים פתוחים — נשמר כדי שהמסך לא יקפוץ אחרי שמירה */
function openParts() {
  try {
    return new Set(JSON.parse(sessionStorage.getItem(OPEN_KEY) || '[]'));
  } catch {
    return new Set();
  }
}

function setPartOpen(key, open) {
  const parts = openParts();
  if (open) parts.add(key); else parts.delete(key);
  try { sessionStorage.setItem(OPEN_KEY, JSON.stringify([...parts].slice(-40))); } catch { /* ignore */ }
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
  const type = field.measureKind === 'text' ? 'type="text" maxlength="120"' : 'type="number" inputmode="decimal" step="any"';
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

function categoryOptions(groups, selected) {
  const rows = [...(groups || [])].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || String(a.name || '').localeCompare(String(b.name || ''), 'he'));
  return `<option value="">בלי קטגוריה</option>${rows.map((group) => `<option value="${group.id}"${Number(selected) === Number(group.id) ? ' selected' : ''}>${escapeHtml(group.name)}</option>`).join('')}`;
}

function selectedGroupId(flow, categories) {
  if (flow?.categoryGroupId) return flow.categoryGroupId;
  const category = (categories || []).find((row) => Number(row.id) === Number(flow?.categoryId));
  return category?.groupId || '';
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

function groupFlows(flows, categories, groups) {
  const groupById = new Map((groups || []).map((group) => [Number(group.id), group]));
  const buckets = new Map();
  for (const flow of flows) {
    const groupId = selectedGroupId(flow, categories);
    const group = groupId ? groupById.get(Number(groupId)) : null;
    const key = group ? String(group.id) : 'none';
    if (!buckets.has(key)) {
      buckets.set(key, {
        key,
        label: group ? group.name : 'בלי קטגוריה',
        order: group ? Number(group.sortOrder ?? 0) : Number.MAX_SAFE_INTEGER,
        flows: [],
      });
    }
    buckets.get(key).flows.push(flow);
  }
  for (const bucket of buckets.values()) {
    bucket.flows.sort((a, b) => compareFlowsByCatalog(a, b));
  }
  return [...buckets.values()].sort((a, b) => a.order - b.order || a.label.localeCompare(b.label, 'he'));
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

function materialRunRowHTML(run, sub, chip) {
  const code = run.processBatchCode || run.batchNumber || '';
  return `
    <tr class="edit-row pm-report-row" data-run-id="${run.id}" role="button" tabindex="0">
      <td><span class="stock-name">${escapeHtml(run.flowName || 'חומר')}</span><span class="stock-sub">${[code ? `<bdi>${escapeHtml(code)}</bdi>` : '', ...sub].filter(Boolean).join(' · ')}</span></td>
      <td class="run-col-open">${chip}</td>
      <td class="edit-col-more"><button type="button" class="edit-more pm-run-more" data-id="${run.id}" aria-label="פעולות לאצווה ${escapeHtml(code)}">⋯</button></td>
    </tr>`;
}

const kgLabel = (kg) => `${formatDecimal(kg)} ק״ג`;

async function quickStartHTML({ flows, runs, categories, groups, steps, today }) {
  const flowById = new Map(flows.map((flow) => [Number(flow.id), flow]));
  const running = runs.filter(isRunningNow);
  const ready = runs.filter((run) => isOpenRun(run) && !isRunningNow(run))
    .sort((a, b) => String(a.expiresAt || '').localeCompare(String(b.expiresAt || '')) || Number(a.id) - Number(b.id));
  const runningRows = await Promise.all(running.map(async (run) => {
    const mult = Number(run.recipeMultiplier) || 1;
    const kg = Number(run.outputKg) > 0 ? Number(run.outputKg) : await processAutoWeightKg(run);
    return materialRunRowHTML(run, [mult !== 1 ? `×${formatDecimal(mult)}` : '', kg ? kgLabel(kg) : ''], runOpenChipHTML(run, today));
  }));
  const readyRows = ready.map((run) => {
    const left = processRemainingKg(run);
    return materialRunRowHTML(run, [left != null ? kgLabel(left) : 'בלי משקל'], expiryChipHTML(run, flowById.get(Number(run.flowId)), today));
  });
  const head = (text) => `<tr class="recipe-cat-row"><td colspan="3">${text}</td></tr>`;
  const buckets = groupFlows(flows, categories, groups);
  return `
    ${running.length || ready.length ? runsTableHTML(`
      ${running.length ? head(`בהכנה עכשיו · ${running.length}`) + runningRows.join('') : ''}
      ${ready.length ? head(`מוכן לשימוש · ${ready.length} · לפי תוקף`) + readyRows.join('') : ''}`)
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

function flowCard(flow, { steps, productFlows, recipes, categories, groups, otherFlows, openRuns, average, machines = [], missing = [] }) {
  const parts = openParts();
  const part = (id, icon, title, meta, body) => `
        <details class="pm-part" data-part="${id}-${flow.id}"${parts.has(`${id}-${flow.id}`) ? ' open' : ''}>
          <summary class="pm-part-head"><span class="pm-part-title">${icon} ${title}</span><span class="pm-part-meta">${escapeHtml(meta)}</span><span class="pm-chevron" aria-hidden="true">▾</span></summary>
          <div class="pm-part-body">${body}</div>
        </details>`;
  const editing = String(openEditId()) === String(flow.id);
  const stepLine = steps.length
    ? steps.map((step) => step.name).join(' → ')
    : 'עדיין אין שלבים';
  const materials = flow.materials || [];
  return `
    <details class="pm-build-item" data-pm-flow="${flow.id}"${editing ? ' open' : ''}>
      <summary class="pm-row pm-build-head">
        <span class="pm-row-main">
          <span class="pm-row-name">${escapeHtml(flow.name)}</span>
          <span class="pm-row-meta">${escapeHtml(stepLine)}${flow.expectedYieldPct ? ` · תפוקה ${formatDecimal(flow.expectedYieldPct)}%` : ''}${average != null ? ` · ${formatMoney(average)} לק״ג` : ''}${openRuns.length ? ` · ${openRuns.length} פתוחות` : ''}</span>
        </span>
        <span class="pm-row-go">עריכה ›</span>
      </summary>
      <div class="pm-edit-panel" id="pm-edit-${flow.id}">
        <div class="pm-save-status" role="status">כל שינוי נשמר לבד</div>
        ${part('details', '⚙', 'פרטים', [flow.recipeName, flow.shelfLifeDays ? `תוקף ${flow.shelfLifeDays} ימים` : ''].filter(Boolean).join(' · ') || 'קטגוריה · מתכון · תוקף', `
        <div class="form-group">
          <label>קטגוריה</label>
          <select class="pm-edit-category">${categoryOptions(groups, selectedGroupId(flow, categories))}</select>
          <p class="form-hint">הקטגוריות הכלליות של המוצרים.</p>
        </div>
        <div class="form-group">
          <label>שם</label>
          <input type="text" class="pm-edit-name" value="${escapeHtml(flow.name)}">
        </div>
        <div class="form-group">
          <label>מתכון (רשות)</label>
          <select class="pm-edit-recipe">
            <option value="">בלי מתכון</option>
            ${recipes.map((recipe) => `<option value="${recipe.id}"${Number(flow.recipeId) === Number(recipe.id) ? ' selected' : ''}>${escapeHtml(recipe.name)}</option>`).join('')}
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
        `)}
        <div class="pm-steps-title"><span>שלבים</span><span class="pm-part-meta">${steps.length ? `${steps.length} שלבים` : ''}</span></div>
        ${flow.followRecipePrep && flow.recipeId ? `
          <p class="form-hint">📋 השלבים מגיעים מ«דרך הכנה» של המתכון «${escapeHtml(flow.recipeName || '')}». לשינוי — עורכים במתכון (📝 דרך הכנה), או מורידים את הסימון למעלה.</p>
          ${steps.length ? `<ol class="pm-steps-readonly">${steps.map((step) => `
            <li><strong>${escapeHtml(step.name)}</strong> <span class="pm-step-type-chip">${escapeHtml(processStepLabel(step.processType) || '')}</span>
              ${formatStepParams(step) ? `<span class="pm-step-params">${escapeHtml(formatStepParams(step))}</span>` : ''}
              ${step.detail ? `<div class="pm-step-detail">${escapeHtml(step.detail)}</div>` : ''}</li>`).join('')}</ol>`
            : '<p class="form-hint">⚠️ במתכון עוד אין שלבי הכנה — מוסיפים אותם במתכון (📝 דרך הכנה).</p>'}
        ` : `
        ${flow.recipeId && (flow.pushToRecipePrep || !recipes.find((r) => Number(r.id) === Number(flow.recipeId))?.prepSteps?.length)
          ? `<p class="form-hint">📤 השלבים כאן הם דרך ההכנה של המתכון «${escapeHtml(flow.recipeName || '')}» — במסך, במצב מטבח ובספר המתכונים.</p>`
          : flow.recipeId ? '<p class="form-hint">⚠️ למתכון יש שלבי הכנה משלו, והם לא מתעדכנים מכאן. לחיבור — מסמנים למעלה אחד משני הכיוונים.</p>'
            : '<p class="form-hint">⚠️ בלי מתכון — השלבים לא יופיעו בספר המתכונים. בוחרים מתכון למעלה.</p>'}
        <div class="pm-steps">${steps.map((step, index) => stepRowHTML(step, index, { machines, parts })).join('')}</div>
        <div class="pm-add-row">
          <input type="text" class="pm-new-step-name" placeholder="שלב חדש" enterkeyhint="done">
          <select class="pm-new-step-type" aria-label="סוג השלב">${stepOptions('plain')}</select>
          <button type="button" class="btn btn-secondary btn-sm pm-add-step" data-flow-id="${flow.id}">＋ הוסף</button>
        </div>`}
        ${part('materials', '📦', 'חומרים', materials.length ? `${materials.length} חומרים${missing.length ? ` · ${missing.length} חסרים מהמתכון` : ''}` : 'אין עדיין', `
        ${missing.length ? `
          <div class="pm-missing-recipe">
            <span>במתכון יש, ובתזרים אין: <strong>${escapeHtml(missing.map((row) => row.name).join(', '))}</strong></span>
            <button type="button" class="btn btn-primary btn-sm pm-add-missing" data-flow-id="${flow.id}">＋ הוסף</button>
          </div>` : ''}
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
            ${otherFlows.map((row) => `<option value="${row.id}">${escapeHtml(row.name)}</option>`).join('')}
          </select>
          <button type="button" class="btn btn-secondary btn-sm pm-add-process" data-flow-id="${flow.id}">הוסף משיכה</button>
          <p class="form-hint">למשל מילוי שמושך תפוחים מבושלים. באצווה רושמים כמה ק״ג נלקחו, ואפשר כמה אצוות.</p>
        </div>
        `)}
        ${part('links', '🔗', 'מופיע במוצרים', (flow.linkedProductFlowIds || []).length ? `${flow.linkedProductFlowIds.length} מוצרים` : 'לא סומן', `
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
        ${part('checks', '✅', 'הכנות וניקיון', 'צ׳קליסטים', `
        <div class="form-group">
          <div class="pm-checklists-host" data-flow-id="${flow.id}"><p class="form-hint">טוען…</p></div>
        </div>
        `)}
        <button type="button" class="btn btn-danger btn-sm pm-delete" data-flow-id="${flow.id}">מחק תזרים</button>
      </div>
    </details>`;
}

const SCREEN_TABS = [
  { id: 'start', label: 'הפעלה' },
  { id: 'history', label: 'היסטוריה' },
  { id: 'build', label: 'הגדרת תזרימים' },
];

function newFlowFormHTML({ flows, groups, recipes }) {
  return `
      <${flows.length ? 'details' : 'div'} class="card pm-new-flow">
        <${flows.length ? 'summary' : 'div'} class="card-title">${flows.length ? '＋ ' : ''}תזרים חדש</${flows.length ? 'summary' : 'div'}>
        <p class="form-hint">מתכון הוא התחלה, לא חובה. אפשר לבנות תזרים ולהוסיף אליו חומרים מהספק, או למשוך אצווה מתזרים חומר אחר.</p>
        <div class="form-group">
          <label for="pm-new-category">קטגוריה כללית</label>
          <select id="pm-new-category">${categoryOptions(groups, '')}</select>
        </div>
        <div class="form-group">
          <label for="pm-new-recipe">מתכון</label>
          <select id="pm-new-recipe">
            <option value="">בלי מתכון — אפשר לחבר אחר כך</option>
            ${recipes.map((recipe) => `<option value="${recipe.id}">${escapeHtml(recipe.name)}</option>`).join('')}
          </select>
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
      </${flows.length ? 'details' : 'div'}>`;
}

export async function renderProcessWorkspaceHTML(forcedMode, { historyDate = '', historyLimit = HISTORY_PAGE } = {}) {
  // תיקון קישור שגוי לחומר גלם (שם החומר בתזרים ≠ שם חומר הגלם). לא עושה כלום כשהכול תקין.
  await repairProcessMaterialLinks().catch(() => 0);
  const [flows, runs, recipes, categories, groups] = await Promise.all([
    listProcessFlows(),
    listProcessRuns(),
    getRecipes(),
    getCategories(),
    getCategoryGroups(),
  ]);
  const today = todayISO();
  const mode = SCREEN_MODES.includes(forcedMode) ? forcedMode : screenMode();
  const steps = new Map();
  for (const flow of flows) steps.set(flow.id, await getFlowStepsForFlow(flow.id));

  let body = '';
  if (mode === 'history') {
    body = historyHTML({
      runs, flows, today, flowFilter: sessionStorage.getItem(HISTORY_FLOW_KEY) || '', date: historyDate, limit: historyLimit,
    });
  } else if (mode === 'build') {
    const [rawMaterials, suppliers, overview, machineRows] = await Promise.all([
      getRawMaterials(), getSuppliers(), getAllFlowsOverview(), getProductionMachines(),
    ]);
    const machines = await Promise.all(machineRows.map(async (m) => ({
      ...m,
      fields: (await getProductionMachineFields(m.id)).map((f) => ({ ...f, unitLabel: f.unit === 'num' || f.measureKind === 'text' ? '' : getMachineUnitLabel(f.measureKind, f.unit) })),
    })));
    const catalog = supplierCatalog(rawMaterials, suppliers);
    const productFlows = overview.filter((flow) => !isProcessFlow(flow));
    const missing = new Map();
    for (const flow of flows) missing.set(flow.id, await missingRecipeMaterials(flow));
    body = `
      <script type="application/json" id="pm-supplier-catalog">${JSON.stringify(catalog).replace(/</g, '\\u003c')}</script>
      ${newFlowFormHTML({ flows, groups, recipes })}
      ${flows.length ? '<p class="form-hint">לחיצה על תזרים פותחת את העריכה שלו.</p>' : ''}
      ${groupFlows(flows, categories, groups).map((bucket) => `
        <details class="pm-group" open>
          <summary class="pm-group-head"><span>${escapeHtml(bucket.label)}</span><span class="pm-group-count">${bucket.flows.length}</span></summary>
          <div class="pm-rows">
          ${bucket.flows.map((flow) => flowCard(flow, {
            steps: steps.get(flow.id) || [],
            productFlows,
            recipes,
            categories,
            groups,
            otherFlows: flows.filter((item) => Number(item.id) !== Number(flow.id)),
            openRuns: runs.filter((run) => Number(run.flowId) === Number(flow.id) && isOpenRun(run)),
            average: null,
            machines,
            missing: missing.get(flow.id) || [],
          })).join('')}
          </div>
        </details>`).join('')}`;
  } else {
    body = await quickStartHTML({ flows, runs, categories, groups, steps, today });
  }

  return `
    <div class="pm-tabs" role="tablist" aria-label="תצוגת חומרים">
      ${SCREEN_TABS.map((tab) => `
        <button type="button" role="tab" class="pm-tab pm-screen${mode === tab.id ? ' active' : ''}" data-pm-screen="${tab.id}" aria-selected="${mode === tab.id}">${tab.label}</button>`).join('')}
    </div>
    ${body}`;
}

export function bindProcessFlowBuilder(container, rerender) {
  const loadChecklists = async (item) => {
    const host = item?.querySelector('.pm-checklists-host');
    if (!host || host.dataset.loaded) return;
    host.dataset.loaded = '1';
    const { flowChecklistsManageHTML, bindFlowChecklistsManage } = await import('./flow-checklists.js?v=709');
    const flowId = Number(host.dataset.flowId);
    host.innerHTML = await flowChecklistsManageHTML(flowId);
    bindFlowChecklistsManage(host, flowId);
  };
  container.querySelectorAll('.pm-build-item').forEach((item) => {
    if (item.open) loadChecklists(item).catch((err) => console.warn('flow checklists', err));
    item.addEventListener('toggle', () => {
      if (item.open) loadChecklists(item).catch((err) => console.warn('flow checklists', err));
    });
  });
  container.querySelectorAll('.pm-screen').forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = SCREEN_MODES.includes(btn.dataset.pmScreen) ? btn.dataset.pmScreen : 'start';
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

  container.querySelectorAll('details.pm-build-item').forEach((item) => {
    item.addEventListener('toggle', () => {
      if (item.open) setOpenProcessEdit(item.dataset.pmFlow);
      else if (String(openEditId()) === String(item.dataset.pmFlow)) setOpenProcessEdit('');
    });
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
      const { openMachineForm, MIXER_STARTER_FIELDS } = await import('../recipes-machines.js?v=709');
      openMachineForm({ dataset: {} }, {
        starterFields: row.dataset.stepType === 'mix' ? MIXER_STARTER_FIELDS : [],
        onSaved: async (machineId) => setMachine((await getProductionMachines()).find((m) => m.id === machineId)?.name),
      });
    });
    row.querySelector('.pm-machine-field-add')?.addEventListener('click', async (event) => {
      const machineId = Number(event.currentTarget.dataset.machineId);
      await flush();
      const { openMachineFieldForm } = await import('../recipes-machines.js?v=709');
      openMachineFieldForm({ machineId, onSaved: rerender });
    });

    row.querySelector('.pm-step-delete')?.addEventListener('click', async () => {
      if (!confirm(`למחוק את השלב «${row.querySelector('.pm-step-title').textContent}»?`)) return;
      clearTimeout(timer);
      pending.clear();
      await saveInCard(row, () => deleteProcessStep(id));
      rerender();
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
      try {
        await addProcessMaterial(btn.dataset.flowId, {
          kind: 'process',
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
      (card?.querySelector('.pm-step-row[open]') || card?.querySelector('.pm-build-head'))?.scrollIntoView({ block: 'nearest' });
    }
  }
}

export function workspaceCategoryId() {
  return document.getElementById('pm-new-category')?.value || '';
}
