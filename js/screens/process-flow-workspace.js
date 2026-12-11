import { getAllFlowsOverview, getCategories, getCategoryGroups, getFlowStepsForFlow } from '../db.js?v=583';
import { getRawMaterials, getRecipes, getSuppliers, materialMatchesSearch } from '../kitchen-db.js?v=583';
import { escapeHtml, formatDate, formatDecimal, formatMoney, showToast, todayISO } from '../utils.js?v=583';
import {
  addProcessMaterial,
  addProcessStep,
  deleteProcessStep,
  listProcessFlows,
  listProcessRuns,
  moveProcessStep,
  processRemainingKg,
  removeProcessMaterial,
  updateProcessStep,
} from '../process-materials.js?v=583';
import { PROCESS_STEP_TYPES, expiryStatus, isProcessFlow } from '../process-materials-math.js?v=583';

function materialModeTabsHTML() {
  return `
    <div class="flow-scope-tabs process-kind-tabs" role="tablist" aria-label="סוג תזרים">
      <button type="button" class="flow-scope-tab process-kind-tab" data-material-mode="products">מוצרים</button>
      <button type="button" class="flow-scope-tab process-kind-tab active" data-material-mode="materials">חומרים בתהליך</button>
    </div>`;
}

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

function screenMode() {
  try {
    return sessionStorage.getItem(SCREEN_KEY) === 'history' ? 'history' : 'list';
  } catch {
    return 'list';
  }
}

function expiryLabel(run, today) {
  if (!run?.expiresAt) return 'בלי תוקף';
  const status = expiryStatus(run.expiresAt, today);
  const date = formatDate(run.expiresAt);
  if (status === 'expired') return `פג תוקף ${date}`;
  if (status === 'today') return `תוקף היום ${date}`;
  if (status === 'tomorrow') return `תוקף מחר ${date}`;
  return `בתוקף עד ${date}`;
}

function moneyLabel(value) {
  return value != null && Number(value) > 0 ? formatMoney(value) : '—';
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
    <option value="${type.id}"${type.id === selected ? ' selected' : ''}>${type.label}${type.losesWeight ? ' · משקל אחרי עיבוד' : ' · הכמות נשארת'}</option>`).join('');
}

function materialLabel(row) {
  if (row.kind === 'supplier') return 'מספק';
  if (row.kind === 'process') return 'מתזרים אחר';
  return 'מהמתכון';
}

function groupFlows(flows, categories, groups) {
  const groupName = new Map((groups || []).map((group) => [Number(group.id), group.name]));
  const buckets = new Map();
  for (const flow of flows) {
    const groupId = selectedGroupId(flow, categories);
    const key = groupId ? String(groupId) : 'none';
    if (!buckets.has(key)) {
      buckets.set(key, {
        label: groupId ? (groupName.get(Number(groupId)) || 'קטגוריה') : 'בלי קטגוריה',
        flows: [],
      });
    }
    buckets.get(key).flows.push(flow);
  }
  return [...buckets.values()].sort((a, b) => a.label.localeCompare(b.label, 'he'));
}

function historyTable(runs, categories, groups, today) {
  if (!runs.length) return '<p class="form-hint">עדיין אין אצוות.</p>';
  const groupName = new Map((groups || []).map((group) => [Number(group.id), group.name]));
  const categoryGroup = new Map((categories || []).map((category) => [Number(category.id), category.groupId]));
  return `
    <div class="run-portions-summary-table-wrap">
      <table class="run-portions-summary-table">
        <thead>
          <tr>
            <th>אצווה</th><th>חומר</th><th>קטגוריה</th><th>תאריך</th><th>תוקף</th><th>יצא</th><th>נשאר</th><th>מצב</th><th>₪/ק״ג</th>
          </tr>
        </thead>
        <tbody>
          ${runs.map((run) => {
            const left = processRemainingKg(run);
            const closed = !!run.closedManually || (left != null && left <= 0);
            return `
              <tr class="pm-report-row" data-run-id="${run.id}" style="cursor:pointer">
                <td>${escapeHtml(run.processBatchCode || run.batchNumber || '')}</td>
                <td>${escapeHtml(run.flowName || '')}</td>
                <td>${escapeHtml(groupName.get(Number(run.categoryGroupId || categoryGroup.get(Number(run.categoryId)))) || '—')}</td>
                <td>${run.date ? formatDate(run.date) : '—'}</td>
                <td>${escapeHtml(expiryLabel(run, today))}</td>
                <td>${run.outputKg != null ? formatDecimal(run.outputKg) : '—'}</td>
                <td>${left != null ? formatDecimal(left) : '—'}</td>
                <td>${closed ? 'נגמר' : 'פתוח'}</td>
                <td>${moneyLabel(run.costPerKg)}</td>
              </tr>`;
          }).join('')}
        </tbody>
      </table>
    </div>
    <p class="form-hint">לחיצה על שורה פותחת את האצווה. אצווה שנגמרה לא מופיעה בבחירה בתזרים מוצר.</p>`;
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

function flowCard(flow, { steps, productFlows, recipes, categories, groups, otherFlows, openRuns, average }) {
  const editing = String(openEditId()) === String(flow.id);
  const stepLine = steps.length
    ? steps.map((step) => step.name).join(' → ')
    : 'עדיין אין שלבים';
  const materials = flow.materials || [];
  return `
    <div class="card" data-pm-flow="${flow.id}">
      <div class="card-title">${escapeHtml(flow.name)}</div>
      <p class="form-hint" style="margin-top:0">
        ${escapeHtml(stepLine)}
        ${flow.shelfLifeDays ? ` · ${flow.shelfLifeDays} ימי תוקף` : ''}
        ${flow.expectedYieldPct ? ` · תפוקה רגילה ${formatDecimal(flow.expectedYieldPct)}%` : ''}
        ${average != null ? ` · ממוצע ${formatMoney(average)} לק״ג` : ''}
      </p>
      ${materials.length ? `<p class="form-hint">${materials.map((row) => escapeHtml(row.name)).join(' · ')}</p>` : ''}
      <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px">
        <button type="button" class="btn btn-primary btn-sm pm-start" data-flow-id="${flow.id}">התחל אצווה</button>
        <button type="button" class="btn btn-secondary btn-sm pm-opening" data-flow-id="${flow.id}">אצווה שכבר במקרר</button>
        <button type="button" class="btn btn-secondary btn-sm pm-edit" data-flow-id="${flow.id}">בניית תזרים</button>
      </div>
      <div class="pm-opening-panel hidden" id="pm-opening-${flow.id}">
        <div class="form-group">
          <label>כמה ק״ג יש עכשיו במקרר</label>
          <input type="number" class="pm-opening-kg" min="0.001" step="0.001" inputmode="decimal" placeholder="למשל 12.5">
        </div>
        <div class="form-group">
          <label>עלות כוללת, אם ידועה</label>
          <input type="number" class="pm-opening-cost" min="0" step="0.01" inputmode="decimal" placeholder="אפשר להשאיר ריק">
        </div>
        <button type="button" class="btn btn-primary btn-sm pm-opening-save" data-flow-id="${flow.id}">שמור אצווה מהמקרר</button>
      </div>
      ${openRuns.length ? `<p class="form-hint">פתוח: ${openRuns.map((run) => `${escapeHtml(run.processBatchCode || run.batchNumber)} · ${processRemainingKg(run) == null ? 'בלי משקל יציאה' : `${formatDecimal(processRemainingKg(run))} ק״ג`}`).join(' · ')}</p>` : ''}
      <div class="pm-edit-panel${editing ? '' : ' hidden'}" id="pm-edit-${flow.id}">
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
        </div>
        <div class="form-group">
          <label>ימי תוקף (רשות)</label>
          <input type="number" class="pm-edit-days" min="1" step="1" value="${flow.shelfLifeDays || ''}" placeholder="אפשר להשאיר ריק">
        </div>
        <div class="form-group">
          <label>תפוקה רגילה אחרי בישול או אפייה (%)</label>
          <input type="number" class="pm-edit-yield" min="1" max="100" step="0.1" value="${flow.expectedYieldPct || ''}" placeholder="למשל 60">
        </div>
        <div class="run-portions-subsection-title">שלבים</div>
        <p class="form-hint">בישול ואפייה מבקשים משקל אחרי העיבוד. מיקסר וטחינה שומרים את אותה כמות.</p>
        ${steps.map((step) => `
          <div class="pm-step-row" data-step-id="${step.id}" style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:6px">
            <input type="text" class="pm-step-name" value="${escapeHtml(step.name)}" style="flex:1;min-width:8rem">
            <select class="pm-step-type">${stepOptions(step.processType || (step.tracksYield ? 'cook' : 'plain'))}</select>
            <button type="button" class="btn btn-secondary btn-sm pm-step-up" data-step-id="${step.id}">למעלה</button>
            <button type="button" class="btn btn-secondary btn-sm pm-step-down" data-step-id="${step.id}">למטה</button>
            <button type="button" class="btn btn-secondary btn-sm pm-step-save" data-step-id="${step.id}">שמור שלב</button>
            <button type="button" class="btn btn-danger btn-sm pm-step-delete" data-step-id="${step.id}">מחק</button>
          </div>`).join('')}
        <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px">
          <input type="text" class="pm-new-step-name" placeholder="שם השלב" style="flex:1;min-width:8rem">
          <select class="pm-new-step-type">${stepOptions('cook')}</select>
          <button type="button" class="btn btn-secondary btn-sm pm-add-step" data-flow-id="${flow.id}">הוסף שלב</button>
        </div>
        <div class="run-portions-subsection-title">פירוט חומרים</div>
        ${materials.length ? materials.map((row) => `
          <p class="form-hint" style="margin:0 0 6px">
            ${escapeHtml(row.name)} · ${materialLabel(row)}
            ${row.quantity ? ` · במתכון ${formatDecimal(row.quantity)} ${escapeHtml(row.unit || '')}` : ''}
            <button type="button" class="btn btn-danger btn-sm pm-remove-material" data-flow-id="${flow.id}" data-material-id="${escapeHtml(row.id)}">הסר</button>
          </p>`).join('') : '<p class="form-hint">אין עדיין פירוט. בחרו מתכון, או הוסיפו חומר מספק.</p>'}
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
        <div class="form-group">
          <label>מופיע בתזרימי מוצר</label>
          <div class="pm-link-list">
            ${productFlows.map((productFlow) => `
              <label class="checkbox-label">
                <input type="checkbox" class="pm-link-flow" value="${productFlow.id}"${(flow.linkedProductFlowIds || []).map(Number).includes(Number(productFlow.id)) ? ' checked' : ''}>
                <span>${escapeHtml(productFlow.name)}${productFlow.targetLabel ? ` · ${escapeHtml(productFlow.targetLabel)}` : ''}</span>
              </label>`).join('') || '<p class="form-hint">אין תזרימי מוצר</p>'}
          </div>
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap">
          <button type="button" class="btn btn-primary btn-sm pm-save" data-flow-id="${flow.id}">שמור פרטים</button>
          <button type="button" class="btn btn-danger btn-sm pm-delete" data-flow-id="${flow.id}">מחק תזרים</button>
        </div>
      </div>
    </div>`;
}

export async function renderProcessWorkspaceHTML() {
  const [flows, runs, recipes, categories, groups, rawMaterials, suppliers] = await Promise.all([
    listProcessFlows(),
    listProcessRuns(),
    getRecipes(),
    getCategories(),
    getCategoryGroups(),
    getRawMaterials(),
    getSuppliers(),
  ]);
  const catalog = supplierCatalog(rawMaterials, suppliers);
  const overview = await getAllFlowsOverview();
  const productFlows = overview.filter((flow) => !isProcessFlow(flow));
  const today = todayISO();
  const mode = screenMode();
  const steps = new Map();
  for (const flow of flows) steps.set(flow.id, await getFlowStepsForFlow(flow.id));
  const grouped = groupFlows(flows, categories, groups);

  return `
    <div class="section-header">
      <h2 style="font-size:1rem">חומרי גלם בתהליך</h2>
    </div>
    ${materialModeTabsHTML()}
    <div class="flow-scope-tabs" role="tablist" aria-label="תצוגת חומרים">
      <button type="button" class="flow-scope-tab pm-screen${mode !== 'history' ? ' active' : ''}" data-pm-screen="list">תזרימים</button>
      <button type="button" class="flow-scope-tab pm-screen${mode === 'history' ? ' active' : ''}" data-pm-screen="history">היסטוריה</button>
    </div>
    ${mode === 'history' ? `
      <div class="card">
        <div class="card-title">כל האצוות</div>
        ${historyTable(runs, categories, groups, today)}
      </div>` : `
      <script type="application/json" id="pm-supplier-catalog">${JSON.stringify(catalog).replace(/</g, '\\u003c')}</script>
      <p class="form-hint">מתכון הוא התחלה, לא חובה. אפשר לבנות תזרים ולהוסיף אליו חומרים מהספק, או למשוך אצווה מתזרים חומר אחר.</p>
      <${flows.length ? 'details' : 'div'} class="card">
        <${flows.length ? 'summary' : 'div'} class="card-title">${flows.length ? '＋ ' : ''}תזרים חדש</${flows.length ? 'summary' : 'div'}>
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
        <div class="form-group">
          <label for="pm-new-days">ימי תוקף (רשות)</label>
          <input type="number" id="pm-new-days" min="1" step="1" inputmode="numeric" placeholder="אפשר להשאיר ריק">
        </div>
        <div class="form-group">
          <label for="pm-new-yield">תפוקה רגילה אחרי בישול או אפייה (%)</label>
          <input type="number" id="pm-new-yield" min="1" max="100" step="0.1" inputmode="decimal" placeholder="למשל 60">
          <p class="form-hint">רק בשלב בישול או אפייה. סטייה של יותר מ־20% מבקשת אישור.</p>
        </div>
        <button type="button" class="btn btn-primary" id="pm-create" style="width:100%">צור תזרים</button>
      </${flows.length ? 'details' : 'div'}>
      ${grouped.length ? grouped.map((bucket) => `
        <h3 style="font-size:0.95rem;margin:12px 0 6px">${escapeHtml(bucket.label)}</h3>
        ${bucket.flows.map((flow) => flowCard(flow, {
          steps: steps.get(flow.id) || [],
          productFlows,
          recipes,
          categories,
          groups,
          otherFlows: flows.filter((item) => Number(item.id) !== Number(flow.id)),
          openRuns: runs.filter((run) => Number(run.flowId) === Number(flow.id) && !run.closedManually && (processRemainingKg(run) == null || processRemainingKg(run) > 0)),
          average: null,
        })).join('')}`).join('') : '<div class="card"><p class="form-hint">עדיין אין תזרים. צור אחד למעלה, למשל תפוחים מבושלים.</p></div>'}
    `}`;
}

export function bindProcessFlowBuilder(container, rerender) {
  container.querySelectorAll('.pm-screen').forEach((btn) => {
    btn.addEventListener('click', () => {
      try { sessionStorage.setItem(SCREEN_KEY, btn.dataset.pmScreen === 'history' ? 'history' : 'list'); } catch { /* ignore */ }
      rerender();
    });
  });

  container.querySelectorAll('.pm-add-step').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const card = btn.closest('[data-pm-flow]');
      try {
        await addProcessStep(btn.dataset.flowId, {
          name: card?.querySelector('.pm-new-step-name')?.value,
          processType: card?.querySelector('.pm-new-step-type')?.value,
        });
        showToast('השלב נוסף');
        setOpenProcessEdit(btn.dataset.flowId);
        try { sessionStorage.setItem('yitzur-pm-focus-step', '1'); } catch { /* ignore */ }
        rerender();
      } catch (err) {
        showToast(err.message || 'שגיאה');
      }
    });
  });

  container.querySelectorAll('.pm-step-save').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const row = btn.closest('.pm-step-row');
      try {
        await updateProcessStep(btn.dataset.stepId, {
          name: row?.querySelector('.pm-step-name')?.value,
          processType: row?.querySelector('.pm-step-type')?.value,
        });
        showToast('השלב נשמר');
        rerender();
      } catch (err) {
        showToast(err.message || 'שגיאה');
      }
    });
  });

  container.querySelectorAll('.pm-step-delete').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        await deleteProcessStep(btn.dataset.stepId);
        rerender();
      } catch (err) {
        showToast(err.message || 'שגיאה');
      }
    });
  });

  container.querySelectorAll('.pm-step-up, .pm-step-down').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        await moveProcessStep(btn.dataset.stepId, btn.classList.contains('pm-step-up') ? -1 : 1);
        rerender();
      } catch (err) {
        showToast(err.message || 'שגיאה');
      }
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
    (stepName || card)?.scrollIntoView({ block: 'center' });
    let focusStep = false;
    try {
      focusStep = sessionStorage.getItem('yitzur-pm-focus-step') === '1';
      sessionStorage.removeItem('yitzur-pm-focus-step');
    } catch { /* ignore */ }
    if (focusStep) stepName?.focus();
  }
}

export function workspaceCategoryId() {
  return document.getElementById('pm-new-category')?.value || '';
}
