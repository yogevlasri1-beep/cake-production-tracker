import {
  getProductionMachines, getProductionMachine, addProductionMachine, updateProductionMachine, deleteProductionMachine,
  getProductionMachineFields, addProductionMachineField, updateProductionMachineField, deleteProductionMachineField,
  getProductionMachineAssignments, addProductionMachineAssignment, updateProductionMachineAssignment, deleteProductionMachineAssignment,
  MACHINE_MEASURE_WEIGHT, MACHINE_MEASURE_LENGTH, MACHINE_MEASURE_SPEED, MACHINE_UNIT_OPTIONS,
  MACHINE_MEASURE_TEXT, MACHINE_MEASURE_BOOL, MACHINE_MEASURE_KINDS,
  MACHINE_TARGET_PRODUCT, MACHINE_TARGET_CATEGORY, MACHINE_TARGET_GROUP, MACHINE_TARGET_RECIPE,
  getMachineMeasureLabel, getMachineUnitLabel, getRecipeForProduct, getRecipes,
  countEffectiveMachineProducts, copyProductionMachineFields,
} from './kitchen-db.js?v=704';
import { escapeHtml, showToast } from './utils.js?v=704';
import { openModal, closeModal } from './modal.js?v=704';

function machineUnitOptionsHTML(measureKind, selected) {
  const kind = MACHINE_UNIT_OPTIONS[measureKind] ? measureKind : MACHINE_MEASURE_WEIGHT;
  return (MACHINE_UNIT_OPTIONS[kind] || []).map((u) =>
    `<option value="${u.id}"${u.id === selected ? ' selected' : ''}>${escapeHtml(u.label)}</option>`).join('');
}

function isMachineMeasureKind(measureKind, kind) {
  return measureKind === kind;
}

function machineValueInputAttrs(field) {
  if (isMachineMeasureKind(field.measureKind, MACHINE_MEASURE_SPEED) && field.unit === 'ms') {
    return { step: '1', inputmode: 'numeric', placeholder: 'לדוגמה: 500' };
  }
  if (isMachineMeasureKind(field.measureKind, MACHINE_MEASURE_SPEED) && field.unit === 's') {
    return { step: '0.001', inputmode: 'decimal', placeholder: 'לדוגמה: 1.5' };
  }
  return { step: '0.001', inputmode: 'decimal', placeholder: 'ערך' };
}

function buildGroupSelectHTML(productCatalog, selectedId, { excludeIds = [] } = {}) {
  const excluded = new Set(excludeIds.map(Number));
  const parts = ['<option value="">בחר קטגוריה כללית...</option>'];
  for (const group of productCatalog.groups || []) {
    if (excluded.has(group.id)) continue;
    const sel = Number(selectedId) === group.id ? ' selected' : '';
    parts.push(`<option value="${group.id}"${sel}>${escapeHtml(group.name)}</option>`);
  }
  return parts.join('');
}

function buildCategorySelectHTML(productCatalog, selectedId, { excludeIds = [] } = {}) {
  const excluded = new Set(excludeIds.map(Number));
  const parts = ['<option value="">בחר קטגוריה...</option>'];
  for (const group of productCatalog.groups || []) {
    for (const cat of group.categories || []) {
      if (excluded.has(cat.id)) continue;
      const sel = Number(selectedId) === cat.id ? ' selected' : '';
      parts.push(`<option value="${cat.id}"${sel}>${escapeHtml(`${group.name} › ${cat.name}`)}</option>`);
    }
  }
  for (const cat of productCatalog.ungrouped || []) {
    if (excluded.has(cat.id)) continue;
    const sel = Number(selectedId) === cat.id ? ' selected' : '';
    parts.push(`<option value="${cat.id}"${sel}>${escapeHtml(cat.name)}</option>`);
  }
  return parts.join('');
}

function buildProductSelectHTML(productCatalog, selectedId, { excludeIds = [] } = {}) {
  const excluded = new Set(excludeIds.map(Number));
  const parts = ['<option value="">בחר מוצר...</option>'];
  for (const group of productCatalog.groups || []) {
    for (const cat of group.categories || []) {
      const products = (cat.products || []).filter((p) => p.active !== false && !excluded.has(p.id));
      if (!products.length) continue;
      parts.push(`<optgroup label="${escapeHtml(`${group.name} › ${cat.name}`)}">`);
      for (const p of products) {
        const sel = Number(selectedId) === p.id ? ' selected' : '';
        parts.push(`<option value="${p.id}"${sel}>${escapeHtml(p.name)}</option>`);
      }
      parts.push('</optgroup>');
    }
  }
  for (const cat of productCatalog.ungrouped || []) {
    const products = (cat.products || []).filter((p) => p.active !== false && !excluded.has(p.id));
    if (!products.length) continue;
    parts.push(`<optgroup label="${escapeHtml(cat.name)}">`);
    for (const p of products) {
      const sel = Number(selectedId) === p.id ? ' selected' : '';
      parts.push(`<option value="${p.id}"${sel}>${escapeHtml(p.name)}</option>`);
    }
    parts.push('</optgroup>');
  }
  return parts.join('');
}

function renderMachineFieldRow(field) {
  return `
    <div class="machine-field-row list-item" data-field-id="${field.id}">
      <div class="list-item-info">
        <div class="list-item-name">${escapeHtml(field.name)}</div>
        <div class="list-item-meta">${escapeHtml(getMachineMeasureLabel(field.measureKind))}${[MACHINE_MEASURE_TEXT, MACHINE_MEASURE_BOOL].includes(field.measureKind) ? '' : ` · ${escapeHtml(getMachineUnitLabel(field.measureKind, field.unit))}`}</div>
      </div>
      <div class="list-item-actions">
        <button type="button" class="btn btn-secondary btn-sm machine-edit-field" data-id="${field.id}" title="ערוך">✏️</button>
        <button type="button" class="btn btn-danger btn-sm machine-del-field" data-id="${field.id}" title="מחק">🗑</button>
      </div>
    </div>`;
}

function buildRecipeSelectHTML(recipes, selectedId, { excludeIds = [] } = {}) {
  const excluded = new Set(excludeIds.map(Number));
  const parts = ['<option value="">בחר מתכון...</option>'];
  for (const r of (recipes || []).filter((x) => !x.parentRecipeId).sort((a, b) => a.name.localeCompare(b.name, 'he'))) {
    if (excluded.has(r.id)) continue;
    parts.push(`<option value="${r.id}"${Number(selectedId) === r.id ? ' selected' : ''}>${escapeHtml(r.name)}</option>`);
  }
  return parts.join('');
}

function buildAssignmentTargetPickHTML(targetType, productCatalog, assignment, excludeTargets, recipes = []) {
  if (targetType === MACHINE_TARGET_RECIPE) {
    return `
      <div class="form-group">
        <label for="machine-assignment-recipe">מתכון</label>
        <select id="machine-assignment-recipe">${buildRecipeSelectHTML(recipes, assignment?.recipeId, { excludeIds: excludeTargets.recipeIds })}</select>
      </div>`;
  }
  if (targetType === MACHINE_TARGET_GROUP) {
    return `
      <div class="form-group">
        <label for="machine-assignment-group">קטגוריה כללית</label>
        <select id="machine-assignment-group">${buildGroupSelectHTML(productCatalog, assignment?.categoryGroupId, { excludeIds: excludeTargets.groupIds })}</select>
      </div>`;
  }
  if (targetType === MACHINE_TARGET_CATEGORY) {
    return `
      <div class="form-group">
        <label for="machine-assignment-category">קטגוריה</label>
        <select id="machine-assignment-category">${buildCategorySelectHTML(productCatalog, assignment?.categoryId, { excludeIds: excludeTargets.categoryIds })}</select>
      </div>`;
  }
  return `
    <div class="form-group">
      <label for="machine-assignment-product">מוצר</label>
      <select id="machine-assignment-product">${buildProductSelectHTML(productCatalog, assignment?.productId, { excludeIds: excludeTargets.productIds })}</select>
    </div>
    <div id="machine-assignment-recipe-hint" class="form-hint" style="margin-bottom:10px"></div>`;
}

function collectExcludedTargets(assignments, editingId) {
  const groupIds = [];
  const categoryIds = [];
  const productIds = [];
  const recipeIds = [];
  for (const row of assignments) {
    if (editingId && row.id === editingId) continue;
    if (row.targetType === MACHINE_TARGET_RECIPE) recipeIds.push(row.recipeId);
    else if (row.targetType === MACHINE_TARGET_GROUP) groupIds.push(row.categoryGroupId);
    else if (row.targetType === MACHINE_TARGET_CATEGORY) categoryIds.push(row.categoryId);
    else productIds.push(row.productId);
  }
  return { groupIds, categoryIds, productIds, recipeIds };
}

function renderAssignmentRow(row) {
  const fieldCells = row.fields.map((f) => `<td><span class="machine-assignment-val">${escapeHtml(f.valueText ?? '—')}</span></td>`).join('');
  let recipeLine = '';
  if (row.targetType === MACHINE_TARGET_RECIPE) {
    recipeLine = '<span class="form-hint">📖 מוצג בדף המתכון</span>';
  } else if (row.targetType === MACHINE_TARGET_PRODUCT) {
    recipeLine = row.recipeName
      ? `<span class="machine-assignment-recipe">📖 ${escapeHtml(row.recipeName)}</span>`
      : '<span class="form-hint">ללא מתכון משויך</span>';
  } else {
    recipeLine = `<span class="form-hint">${row.productCount} מוצרים · מתכון לפי מוצר</span>`;
  }
  const scopeBadge = `<span class="machine-assignment-scope">${escapeHtml(row.targetKindLabel)}</span>`;
  const pathLine = row.targetPath ? `<div class="form-hint">${escapeHtml(row.targetPath)}</div>` : '';
  return `
    <tr class="machine-assignment-row" data-assignment-id="${row.id}">
      <td class="machine-assignment-product">
        ${scopeBadge}
        <strong>${escapeHtml(row.targetLabel)}</strong>
        ${pathLine}
        <div>${recipeLine}</div>
      </td>
      ${fieldCells}
      <td class="machine-assignment-actions">
        <button type="button" class="btn btn-secondary btn-sm machine-edit-assignment" data-id="${row.id}" title="ערוך">✏️</button>
        <button type="button" class="btn btn-danger btn-sm machine-del-assignment" data-id="${row.id}" title="מחק">🗑</button>
      </td>
    </tr>`;
}

/** שלב «מיקסר»: מכונה חדשה מתחילה עם לאט ומהר בדקות */
export const MIXER_STARTER_FIELDS = [
  { name: 'לאט', measureKind: 'time', unit: 'min' },
  { name: 'מהר', measureKind: 'time', unit: 'min' },
];

export function openMachineForm(container, { machine, onSaved, starterFields = [] }) {
  openModal({
    title: machine ? 'עריכת מכונה' : 'מכונה חדשה',
    bodyHTML: `
      <div class="form-group">
        <label for="machine-name">שם מכונה</label>
        <input type="text" id="machine-name" maxlength="80" placeholder="לדוגמה: רונדו ליין" value="${escapeHtml(machine?.name || '')}">
      </div>
      <div class="form-group">
        <label for="machine-notes">הערות</label>
        <textarea id="machine-notes" rows="2" placeholder="פרטים כלליים על המכונה...">${escapeHtml(machine?.notes || '')}</textarea>
      </div>
      ${starterFields.length ? `<p class="form-hint">ייווספו למכונה: ${escapeHtml(starterFields.map((f) => f.name).join(', '))} (דקות). אפשר להוסיף עוד בכפתור «＋ הגדרה».</p>` : ''}`,
    footerHTML: `
      <button class="btn btn-secondary modal-cancel">ביטול</button>
      <button class="btn btn-primary" id="save-machine-form">שמור</button>`,
  });
  document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);
  document.getElementById('save-machine-form')?.addEventListener('click', async () => {
    const name = document.getElementById('machine-name')?.value;
    const notes = document.getElementById('machine-notes')?.value;
    const saveBtn = document.getElementById('save-machine-form');
    if (saveBtn.disabled) return;
    saveBtn.disabled = true;
    try {
      let id = machine?.id;
      if (id) {
        await updateProductionMachine(id, { name, notes });
      } else {
        id = await addProductionMachine({ name, notes });
        for (const field of starterFields) await addProductionMachineField(id, field);
        container.dataset.machineDetailId = String(id);
      }
      closeModal();
      showToast('נשמר ✓');
      onSaved?.(id);
    } catch (err) {
      saveBtn.disabled = false;
      showToast(err.message || 'שגיאה');
    }
  });
}

export function openMachineFieldForm({ machineId, field, onSaved }) {
  const measureKind = field?.measureKind || MACHINE_MEASURE_LENGTH;
  openModal({
    title: field ? 'עריכת פרמטר' : 'פרמטר חדש',
    bodyHTML: `
      <div class="form-group">
        <label for="machine-field-name">שם פרמטר</label>
        <input type="text" id="machine-field-name" maxlength="80" placeholder="לדוגמה: עובי כניסה / מדרגת רידוד / רוחב סכינים" value="${escapeHtml(field?.name || '')}">
      </div>
      <div class="form-group">
        <label for="machine-field-measure">סוג נתון</label>
        <select id="machine-field-measure">
          ${MACHINE_MEASURE_KINDS.map((k) => `<option value="${k.id}"${k.id === measureKind ? ' selected' : ''}>${escapeHtml(k.label)}</option>`).join('')}
        </select>
      </div>
      <div class="form-group">
        <label for="machine-field-unit">יחידה</label>
        <select id="machine-field-unit">${machineUnitOptionsHTML(measureKind, field?.unit)}</select>
      </div>`,
    footerHTML: `
      <button class="btn btn-secondary modal-cancel">ביטול</button>
      <button class="btn btn-primary" id="save-machine-field-form">שמור</button>`,
  });

  const syncUnits = () => {
    const kind = document.getElementById('machine-field-measure')?.value || MACHINE_MEASURE_WEIGHT;
    const sel = document.getElementById('machine-field-unit');
    if (!sel) return;
    const current = sel.value;
    sel.innerHTML = machineUnitOptionsHTML(kind, current);
    if (![...sel.options].some((o) => o.value === current)) sel.selectedIndex = 0;
    sel.closest('.form-group').hidden = sel.options.length <= 1;
  };
  document.getElementById('machine-field-measure')?.addEventListener('change', syncUnits);
  syncUnits();

  document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);
  document.getElementById('save-machine-field-form')?.addEventListener('click', async () => {
    const name = document.getElementById('machine-field-name')?.value;
    const measureKind = document.getElementById('machine-field-measure')?.value;
    const unit = document.getElementById('machine-field-unit')?.value;
    try {
      if (field?.id) {
        await updateProductionMachineField(field.id, { name, measureKind, unit });
      } else {
        await addProductionMachineField(machineId, { name, measureKind, unit });
      }
      closeModal();
      showToast('נשמר ✓');
      onSaved?.();
    } catch (err) {
      showToast(err.message || 'שגיאה');
    }
  });
}

function assignmentValuesFormHTML(fields, valueMap = {}) {
  if (!fields.length) return '<p class="form-hint">הוסף פרמטרים למכונה לפני שיוך מוצרים</p>';
  return fields.map((f) => {
    const attrs = machineValueInputAttrs(f);
    const v = valueMap[f.id];
    const label = `<label>${escapeHtml(f.name)} <span class="form-hint">(${escapeHtml(getMachineMeasureLabel(f.measureKind))}${![MACHINE_MEASURE_TEXT, MACHINE_MEASURE_BOOL].includes(f.measureKind) ? ` · ${escapeHtml(getMachineUnitLabel(f.measureKind, f.unit))}` : ''})</span></label>`;
    let input;
    if (f.measureKind === MACHINE_MEASURE_BOOL) {
      input = `<select class="machine-assignment-value-input" data-field-id="${f.id}">
        <option value="">—</option>
        <option value="1"${v != null && Number(v) === 1 ? ' selected' : ''}>כן</option>
        <option value="0"${v != null && Number(v) === 0 ? ' selected' : ''}>לא</option>
      </select>`;
    } else if (f.measureKind === MACHINE_MEASURE_TEXT) {
      input = `<input type="text" class="machine-assignment-value-input" data-field-id="${f.id}" maxlength="120"
        value="${v != null ? escapeHtml(String(v)) : ''}" placeholder="לדוגמה: סכין משוננת">`;
    } else {
      input = `<input type="number" class="machine-assignment-value-input" data-field-id="${f.id}" step="${attrs.step}" inputmode="${attrs.inputmode}"
        value="${v != null ? escapeHtml(String(v)) : ''}" placeholder="${escapeHtml(attrs.placeholder)}">`;
    }
    return `
    <div class="form-group machine-value-field" data-field-id="${f.id}">
      ${label}
      ${input}
    </div>`;
  }).join('');
}

function readAssignmentValuesFromForm() {
  const values = {};
  document.querySelectorAll('.machine-assignment-value-input').forEach((input) => {
    const fid = Number(input.dataset.fieldId);
    if (!fid) return;
    if (input.value !== '') values[fid] = input.value;
  });
  return values;
}

function openAssignmentForm({ machineId, fields, productCatalog, recipes = [], assignment, assignments = [], onSaved }) {
  const valueMap = {};
  if (assignment) {
    for (const f of assignment.fields) valueMap[f.id] = f.value;
  }
  const targetType = assignment?.targetType || MACHINE_TARGET_PRODUCT;
  const excludeTargets = collectExcludedTargets(assignments, assignment?.id);

  openModal({
    title: assignment ? 'עריכת שיוך' : 'שיוך למכונה',
    bodyHTML: `
      <div class="form-group">
        <label>סוג שיוך</label>
        <div class="baking-scope-type-row">
          <label class="baking-scope-type-option">
            <input type="radio" name="machine-assignment-target-type" value="${MACHINE_TARGET_GROUP}"${targetType === MACHINE_TARGET_GROUP ? ' checked' : ''}>
            קטגוריה כללית
          </label>
          <label class="baking-scope-type-option">
            <input type="radio" name="machine-assignment-target-type" value="${MACHINE_TARGET_CATEGORY}"${targetType === MACHINE_TARGET_CATEGORY ? ' checked' : ''}>
            קטגוריה
          </label>
          <label class="baking-scope-type-option">
            <input type="radio" name="machine-assignment-target-type" value="${MACHINE_TARGET_PRODUCT}"${targetType === MACHINE_TARGET_PRODUCT ? ' checked' : ''}>
            מוצר
          </label>
          <label class="baking-scope-type-option">
            <input type="radio" name="machine-assignment-target-type" value="${MACHINE_TARGET_RECIPE}"${targetType === MACHINE_TARGET_RECIPE ? ' checked' : ''}>
            מתכון
          </label>
        </div>
      </div>
      <div id="machine-assignment-target-pick">${buildAssignmentTargetPickHTML(targetType, productCatalog, assignment, excludeTargets, recipes)}</div>
      <div id="machine-assignment-scope-hint" class="form-hint" style="margin-bottom:10px"></div>
      ${assignmentValuesFormHTML(fields, valueMap)}`,
    footerHTML: `
      <button class="btn btn-secondary modal-cancel">ביטול</button>
      <button class="btn btn-primary" id="save-machine-assignment-form">שמור</button>`,
  });

  const getSelectedTargetType = () =>
    document.querySelector('input[name="machine-assignment-target-type"]:checked')?.value || MACHINE_TARGET_PRODUCT;

  const updateScopeHint = () => {
    const type = getSelectedTargetType();
    const hint = document.getElementById('machine-assignment-scope-hint');
    if (!hint) return;
    if (type === MACHINE_TARGET_GROUP) {
      hint.textContent = 'כל המוצרים בקטגוריה כללית יקבלו את הערכים שהוגדרו';
    } else if (type === MACHINE_TARGET_CATEGORY) {
      hint.textContent = 'כל המוצרים בקטגוריה יקבלו את הערכים שהוגדרו';
    } else if (type === MACHINE_TARGET_RECIPE) {
      hint.textContent = 'ההגדרות יופיעו בדף המתכון. מתכון גובר על מוצר, מוצר על קטגוריה.';
    } else {
      hint.textContent = '';
    }
  };

  const syncTargetPick = () => {
    const type = getSelectedTargetType();
    const pick = document.getElementById('machine-assignment-target-pick');
    if (!pick) return;
    const pickAssignment = assignment && assignment.targetType === type ? assignment : null;
    pick.innerHTML = buildAssignmentTargetPickHTML(type, productCatalog, pickAssignment, excludeTargets, recipes);
    if (type === MACHINE_TARGET_PRODUCT) {
      document.getElementById('machine-assignment-product')?.addEventListener('change', updateRecipeHint);
      updateRecipeHint();
    }
    updateScopeHint();
  };

  const updateRecipeHint = async () => {
    const pid = Number(document.getElementById('machine-assignment-product')?.value);
    const hint = document.getElementById('machine-assignment-recipe-hint');
    if (!hint) return;
    if (!pid) {
      hint.textContent = '';
      return;
    }
    const recipe = await getRecipeForProduct(pid);
    hint.innerHTML = recipe
      ? `מתכון משויך: <strong>${escapeHtml(recipe.name)}</strong> (יתווסף אוטומטית)`
      : 'אין מתכון משויך למוצר זה';
  };

  document.querySelectorAll('input[name="machine-assignment-target-type"]').forEach((el) => {
    el.addEventListener('change', syncTargetPick);
  });
  if (targetType === MACHINE_TARGET_PRODUCT) {
    document.getElementById('machine-assignment-product')?.addEventListener('change', updateRecipeHint);
    updateRecipeHint();
  }
  updateScopeHint();

  document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);
  document.getElementById('save-machine-assignment-form')?.addEventListener('click', async () => {
    const type = getSelectedTargetType();
    const values = readAssignmentValuesFromForm();
    const target = { targetType: type };
    if (type === MACHINE_TARGET_RECIPE) {
      target.recipeId = document.getElementById('machine-assignment-recipe')?.value;
    } else if (type === MACHINE_TARGET_GROUP) {
      target.categoryGroupId = document.getElementById('machine-assignment-group')?.value;
    } else if (type === MACHINE_TARGET_CATEGORY) {
      target.categoryId = document.getElementById('machine-assignment-category')?.value;
    } else {
      target.productId = document.getElementById('machine-assignment-product')?.value;
    }
    try {
      if (assignment?.id) {
        await updateProductionMachineAssignment(assignment.id, { target, values });
      } else {
        await addProductionMachineAssignment(machineId, target, values);
      }
      closeModal();
      showToast('נשמר ✓');
      onSaved?.();
    } catch (err) {
      showToast(err.message || 'שגיאה');
    }
  });
}

async function renderMachineDetail(container, machineId, productCatalog, rerender) {
  const machine = await getProductionMachine(machineId);
  if (!machine) {
    delete container.dataset.machineDetailId;
    return rerender();
  }
  const [fields, assignments, recipes, machines] = await Promise.all([
    getProductionMachineFields(machineId),
    getProductionMachineAssignments(machineId, { productCatalog }),
    getRecipes(),
    getProductionMachines(),
  ]);
  const otherMachines = machines.filter((m) => m.id !== Number(machineId));

  const tableHead = fields.length
    ? `<tr><th>שיוך / מתכון</th>${fields.map((f) =>
      `<th>${escapeHtml(f.name)}</th>`).join('')}<th></th></tr>`
    : '';

  container.innerHTML = `
    <div class="card machine-detail-card">
      <div class="filter-row" style="margin-bottom:8px">
        <button type="button" class="btn btn-secondary btn-sm" id="machine-back-list">← חזרה</button>
        <div style="flex:1">
          <div class="card-title" style="margin:0">⚙️ ${escapeHtml(machine.name)}</div>
          ${machine.notes ? `<p class="form-hint" style="margin:4px 0 0">${escapeHtml(machine.notes)}</p>` : ''}
        </div>
        <button type="button" class="btn btn-secondary btn-sm" id="machine-edit-info">✏️ ערוך</button>
        <button type="button" class="btn btn-danger btn-sm" id="machine-delete">🗑</button>
      </div>
    </div>

    <div class="card machine-fields-card">
      <div class="section-header">
        <h2>פרמטרים למכונה</h2>
        <button type="button" class="btn btn-primary btn-sm" id="machine-add-field">+ פרמטר</button>
      </div>
      <p class="form-hint">שדה = שם + סוג נתון: אורך / עובי (מ"מ, ס"מ, מטר), מהירות (מדרגה, סל"ד, מטר לדקה, יחידות לדקה, %), מספר, משקל, זמן, טמפרטורה, טקסט או כן/לא.</p>
      ${otherMachines.length ? `
      <div class="machine-copy-row">
        <select id="machine-copy-from"><option value="">📋 העתק פרמטרים ממכונה אחרת…</option>${otherMachines.map((m) => `<option value="${m.id}">${escapeHtml(m.name)}</option>`).join('')}</select>
        <button type="button" class="btn btn-secondary btn-sm" id="machine-copy-fields">העתק</button>
      </div>` : ''}
      ${fields.length
    ? `<div class="machine-field-list">${fields.map(renderMachineFieldRow).join('')}</div>`
    : '<p class="form-hint machine-empty">אין פרמטרים — הוסף פרמטר ראשון</p>'}
    </div>

    <div class="card machine-assignments-card">
      <div class="section-header">
        <h2>שיוכים</h2>
        <button type="button" class="btn btn-primary btn-sm" id="machine-add-assignment"${fields.length ? '' : ' disabled'}>+ שיוך</button>
      </div>
      <p class="form-hint">כל שורה = פרופיל: ערכי המכונה לקטגוריה כללית, קטגוריה, מוצר או מתכון. בדף המתכון מוצג הפרופיל הכי ספציפי: מתכון › מוצר › קטגוריה › קטגוריה כללית.</p>
      ${assignments.length && fields.length ? `
      <div class="machine-assignment-table-wrap">
        <table class="machine-assignment-table">
          <thead>${tableHead}</thead>
          <tbody>${assignments.map(renderAssignmentRow).join('')}</tbody>
        </table>
      </div>` : `
      <p class="form-hint machine-empty">${fields.length ? 'אין שיוכים עדיין' : 'הוסף פרמטרים לפני שיוך'}</p>`}
    </div>`;

  document.getElementById('machine-back-list')?.addEventListener('click', () => {
    delete container.dataset.machineDetailId;
    rerender();
  });
  document.getElementById('machine-edit-info')?.addEventListener('click', () => {
    openMachineForm(container, { machine, onSaved: rerender });
  });
  document.getElementById('machine-delete')?.addEventListener('click', async () => {
    if (!confirm(`למחוק את «${machine.name}» וכל הפרמטרים והשיוכים?`)) return;
    try {
      await deleteProductionMachine(machineId);
      delete container.dataset.machineDetailId;
      showToast('נמחק');
      rerender();
    } catch (err) {
      showToast(err.message || 'שגיאה');
    }
  });
  document.getElementById('machine-add-field')?.addEventListener('click', () => {
    openMachineFieldForm({ machineId, onSaved: rerender });
  });
  document.getElementById('machine-copy-fields')?.addEventListener('click', async () => {
    const from = Number(document.getElementById('machine-copy-from')?.value);
    if (!from) { showToast('בחר מכונה להעתקה'); return; }
    try {
      const n = await copyProductionMachineFields(machineId, from);
      showToast(n ? `הועתקו ${n} פרמטרים ✓` : 'כל הפרמטרים כבר קיימים');
      rerender();
    } catch (err) {
      showToast(err.message || 'שגיאה');
    }
  });
  container.querySelectorAll('.machine-edit-field').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const field = fields.find((f) => f.id === Number(btn.dataset.id));
      if (field) openMachineFieldForm({ machineId, field, onSaved: rerender });
    });
  });
  container.querySelectorAll('.machine-del-field').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!confirm('למחוק פרמטר? הערכים במוצרים המשויכים יימחקו.')) return;
      try {
        await deleteProductionMachineField(Number(btn.dataset.id));
        showToast('נמחק');
        rerender();
      } catch (err) {
        showToast(err.message || 'שגיאה');
      }
    });
  });
  document.getElementById('machine-add-assignment')?.addEventListener('click', () => {
    openAssignmentForm({
      machineId,
      fields,
      productCatalog,
      recipes,
      assignments,
      onSaved: rerender,
    });
  });
  container.querySelectorAll('.machine-edit-assignment').forEach((btn) => {
    btn.addEventListener('click', () => {
      const row = assignments.find((a) => a.id === Number(btn.dataset.id));
      if (row) {
        openAssignmentForm({
          machineId,
          fields,
          productCatalog,
          recipes,
          assignment: row,
          assignments,
          onSaved: rerender,
        });
      }
    });
  });
  container.querySelectorAll('.machine-del-assignment').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!confirm('להסיר את השיוך?')) return;
      try {
        await deleteProductionMachineAssignment(Number(btn.dataset.id));
        showToast('הוסר');
        rerender();
      } catch (err) {
        showToast(err.message || 'שגיאה');
      }
    });
  });
}

export async function renderRecipesMachines(container, { productCatalog }) {
  const detailId = container.dataset.machineDetailId;
  const rerender = () => renderRecipesMachines(container, { productCatalog });

  if (detailId) {
    return renderMachineDetail(container, Number(detailId), productCatalog, rerender);
  }

  const machines = await getProductionMachines();
  const fieldCounts = new Map();
  const productCounts = new Map();
  await Promise.all(machines.map(async (m) => {
    const [fields, count] = await Promise.all([
      getProductionMachineFields(m.id),
      countEffectiveMachineProducts(m.id, productCatalog),
    ]);
    fieldCounts.set(m.id, fields.length);
    productCounts.set(m.id, count);
  }));

  container.innerHTML = `
    <div class="card machine-station-intro">
      <div class="card-title">מכונות יצור</div>
      <p class="form-hint" style="margin:0">הגדר מכונות (למשל רונדו ליין) ופרמטרים לכל מכונה, ובנה פרופיל ערכים לקטגוריה כללית, קטגוריה, מוצר או מתכון. ההגדרות מופיעות בדף המתכון.</p>
    </div>
    <div class="card machine-list-card">
      <div class="section-header">
        <h2>רשימת מכונות</h2>
        <button type="button" class="btn btn-primary btn-sm" id="machine-add">+ מכונה</button>
      </div>
      ${machines.length ? `
      <div class="machine-catalog-list">
        ${machines.map((m) => `
        <div class="machine-catalog-row list-item machine-catalog-row--clickable" data-machine-id="${m.id}" role="button" tabindex="0">
          <div class="list-item-info">
            <div class="list-item-name">⚙️ ${escapeHtml(m.name)}</div>
            <div class="list-item-meta">${fieldCounts.get(m.id) || 0} פרמטרים · ${productCounts.get(m.id) || 0} מוצרים</div>
            ${m.notes ? `<div class="list-item-meta">${escapeHtml(m.notes)}</div>` : ''}
          </div>
          <div class="list-item-actions">
            <button type="button" class="btn btn-secondary btn-sm machine-edit" data-id="${m.id}" title="ערוך">✏️</button>
            <button type="button" class="btn btn-danger btn-sm machine-del" data-id="${m.id}" title="מחק">🗑</button>
          </div>
        </div>`).join('')}
      </div>` : '<p class="form-hint machine-empty">אין מכונות — הוסף מכונה ראשונה</p>'}
    </div>`;

  document.getElementById('machine-add')?.addEventListener('click', () => {
    openMachineForm(container, { onSaved: rerender });
  });

  container.querySelectorAll('.machine-catalog-row--clickable').forEach((row) => {
    const open = () => {
      container.dataset.machineDetailId = row.dataset.machineId;
      rerender();
    };
    row.addEventListener('click', (e) => {
      if (e.target.closest('button')) return;
      open();
    });
    row.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        open();
      }
    });
  });

  container.querySelectorAll('.machine-edit').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const machine = await getProductionMachine(Number(btn.dataset.id));
      if (machine) openMachineForm(container, { machine, onSaved: rerender });
    });
  });

  container.querySelectorAll('.machine-del').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const machine = await getProductionMachine(Number(btn.dataset.id));
      if (!machine) return;
      if (!confirm(`למחוק את «${machine.name}»?`)) return;
      try {
        await deleteProductionMachine(machine.id);
        showToast('נמחק');
        rerender();
      } catch (err) {
        showToast(err.message || 'שגיאה');
      }
    });
  });
}
