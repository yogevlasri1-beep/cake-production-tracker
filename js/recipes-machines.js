import {
  getProductionMachines, getProductionMachine, addProductionMachine, updateProductionMachine, deleteProductionMachine,
  getProductionMachineFields, addProductionMachineField, updateProductionMachineField, deleteProductionMachineField,
  getProductionMachineAssignments, addProductionMachineAssignment, updateProductionMachineAssignment, deleteProductionMachineAssignment,
  MACHINE_MEASURE_WEIGHT, MACHINE_MEASURE_LENGTH, MACHINE_UNIT_OPTIONS,
  MACHINE_MEASURE_TEXT, MACHINE_MEASURE_BOOL, MACHINE_MEASURE_KINDS, MACHINE_MEASURE_STEPS, MACHINE_STEPS_MAX, parseMachineSteps,
  MACHINE_TARGET_PRODUCT, MACHINE_TARGET_CATEGORY, MACHINE_TARGET_GROUP, MACHINE_TARGET_RECIPE,
  getMachineUnitLabel, getRecipes, copyProductionMachineFields,
  loadMachineContext, machineFieldsText, getMachineSettingsForRecipe, getMachineSettingsForProduct,
  getBakingProfiles, updateBakingProfile, buildProductBakingIndex,
} from './kitchen-db.js?v=736';
import { escapeHtml, showToast } from './utils.js?v=736';
import { openModal, closeModal } from './modal.js?v=736';

function machineUnitOptionsHTML(measureKind, selected) {
  const kind = MACHINE_UNIT_OPTIONS[measureKind] ? measureKind : MACHINE_MEASURE_WEIGHT;
  return (MACHINE_UNIT_OPTIONS[kind] || []).map((u) =>
    `<option value="${u.id}"${u.id === selected ? ' selected' : ''}>${escapeHtml(u.label)}</option>`).join('');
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

const min = (name) => ({ name, measureKind: 'time', unit: 'min' });
const sec = (name) => ({ name, measureKind: 'time', unit: 's' });
const mm = (name) => ({ name, measureKind: 'length', unit: 'mm' });
const cm = (name) => ({ name, measureKind: 'length', unit: 'cm' });
const num = (name) => ({ name, measureKind: 'number', unit: 'num' });
const temp = (name) => ({ name, measureKind: 'temp', unit: 'c' });
const text = (name) => ({ name, measureKind: 'text', unit: 'text' });

/** המכונות שבמפעל (צולמו ב-20.12) — שם, מפרט בהערות, וההגדרות שכל מתכון ממלא */
export const FACTORY_MACHINES = [
  {
    name: 'מיקסר אשר',
    notes: 'מיקסר ספירלה Escher, קערה קבועה, 4 מהירויות. משמש בעיקר למסות עוגה (נכנסים מעל 70 ק"ג מסת עוגה בחושה), מתאים גם לבצקים.',
    fields: [{ name: 'שלבי ערבול', measureKind: 'steps', unit: 'min' }, { name: 'משקל בקערה', measureKind: 'weight', unit: 'kg' }],
  },
  {
    name: 'מיקסר פלנטרי 80 ליטר',
    notes: 'מיקסר פלנטרי בסגנון הובארט, קערה 80 ליטר. 3 מהירויות, טיימר עד 15 דקות. כלים: וו, גיטרה, מקצף.',
    fields: [text('כלי'), min('איטי'), min('מהיר')],
  },
  {
    name: 'רונדוסטאר',
    notes: 'מרדד בצק Rondo Rondostar עם מסך מגע. לפי המדריך של היצרן: מרווח גלילים 0.2 עד 45 מ"מ, רוחב סרט שימושי 600 מ"מ, עד 100 תוכניות שמורות (סבב אחד, או 2 עד 5 סבבים עם עצירה לקיפול), פיזור קמח לכל שלב.',
    fields: [num('מספר תוכנית'), mm('עובי התחלתי'), mm('עובי סופי'), num('מספר סבבים'), { name: 'פיזור קמח', measureKind: 'bool', unit: 'yesno' }],
  },
  {
    name: "קו רונדו דוג'ה",
    notes: "קו רידוד וחיתוך Rondo Doge, ספק: י. גוטליב. בבקר: תוכניות שמורות, מהירות סרט באחוזים, עובי במ\"מ בשתי תחנות, וגלילי חיתוך בסוף הקו.",
    fields: [num('מספר תוכנית'), mm('עובי סופי'), { name: 'מהירות סרט', measureKind: 'speed', unit: 'pct' }, cm('רוחב חיתוך'), cm('אורך חיתוך')],
  },
  {
    name: 'תנור סבבה (חלבי)',
    notes: 'תנור עגלה Sveba Dahlen סדרה S עם מסך SD Touch, חלבי. 10 מגשים (כנראה דגם SRP130, מגש 600×400), עד 300°C. כל מתכון בבקר שומר טמפרטורה, זמן, אדים וזמן פתיחת ארובה. מתחתיו תא התפחה קטן.',
    fields: [temp('טמפרטורה'), min('זמן אפייה'), sec('אדים'), min('פתיחת ארובה')],
  },
  {
    name: 'מתפחה סבבה (חלבי)',
    notes: 'תא התפחה קטן מתחת לתנור Sveba Dahlen, חלבי. עד 60°C, לחות עם הזנת מים אוטומטית, טיימר עם צפצוף בסוף.',
    fields: [temp('טמפרטורה'), { name: 'לחות', measureKind: 'number', unit: 'pct' }, min('זמן התפחה')],
  },
  {
    name: 'תנור מקאדמס',
    notes: 'תנור עגלה מסתובבת Macadams. נכנסות עגלות 60×80 בגדלים שונים, בדרך כלל עגלת 12 מגשים (מאפים, שטרודלים) או עגלת 48 תבניות (פלטות עוגות).',
    fields: [temp('טמפרטורה'), min('זמן אפייה'), sec('אדים'), min('פתיחת ארובה'), text('עגלה')],
  },
];

/** מכונות נפוצות עם ההגדרות הרגילות שלהן — לחיצה אחת במקום לבנות מאפס */
export const MACHINE_TEMPLATES = [
  ...FACTORY_MACHINES,
  { name: 'מיקסר', fields: MIXER_STARTER_FIELDS },
  { name: 'רונדו ליין', fields: [{ name: 'עובי', measureKind: 'length', unit: 'mm' }, { name: 'מהירות', measureKind: 'speed', unit: 'level' }] },
  { name: 'מכונת מילוי', fields: [{ name: 'משקל מילוי', measureKind: 'weight', unit: 'g' }, { name: 'מהירות', measureKind: 'speed', unit: 'level' }] },
  { name: 'חותכת', fields: [{ name: 'אורך חיתוך', measureKind: 'length', unit: 'cm' }, { name: 'מהירות', measureKind: 'speed', unit: 'level' }] },
];

const err = (e) => showToast(e?.message || 'שגיאה');
const shortUnit = (f) => ([MACHINE_MEASURE_TEXT, MACHINE_MEASURE_BOOL].includes(f.measureKind) || f.unit === 'num'
  ? '' : getMachineUnitLabel(f.measureKind, f.unit).replace('דקות', 'דק׳').replace('שניות', 'שנ׳'));
const moreBtn = (label) => `<button type="button" class="edit-more" data-act="more" aria-label="${escapeHtml(label)}" aria-expanded="false">⋯</button>`;
const menuHTML = (rows) => `<div class="stock-menu" data-menu hidden>${rows.filter(Boolean)
  .map(([act, label, danger]) => `<button type="button" data-act="${act}"${danger ? ' class="stock-out"' : ''}>${label}</button>`).join('')}</div>`;

/** שורת שלב: מהירות + זמן + מחיקה */
const stepRowHTML = (step, unitLabel) => `
  <div class="machine-step-row">
    <input class="machine-step-speed" type="text" maxlength="20" autocomplete="off" placeholder="מהירות" aria-label="מהירות" value="${escapeHtml(step?.speed || '')}">
    <input class="machine-step-time" type="text" inputmode="decimal" autocomplete="off" placeholder="זמן" aria-label="זמן ב${escapeHtml(unitLabel)}" value="${step?.time == null ? '' : escapeHtml(String(step.time))}">
    <bdi>${escapeHtml(unitLabel)}</bdi>
    <button type="button" class="machine-step-del" data-step-act="del" aria-label="מחיקת שלב">✕</button>
  </div>`;

/** שלבי ערבול: שורות לפי הסדר, בכל שורה מהירות וזמן. נשמר כשיוצאים משדה */
function stepsInputHTML(f) {
  const steps = parseMachineSteps(f.value);
  const unitLabel = shortUnit(f) || 'דק׳';
  return `<div class="machine-steps" data-steps-field="${f.id}" data-unit-label="${escapeHtml(unitLabel)}" data-saved="${escapeHtml(f.value == null ? '' : String(f.value))}">
    ${(steps.length ? steps : [null]).map((st) => stepRowHTML(st, unitLabel)).join('')}
    <button type="button" class="machine-step-add" data-step-act="add">＋ שלב</button>
  </div>`;
}

function valueInputHTML(f) {
  if (f.measureKind === MACHINE_MEASURE_STEPS) return stepsInputHTML(f);
  const name = escapeHtml(f.name);
  const v = f.value == null ? '' : escapeHtml(String(f.value));
  if (f.measureKind === MACHINE_MEASURE_BOOL) {
    return `<select class="machine-val" data-field="${f.id}" aria-label="${name}">
      <option value="">—</option><option value="1"${v === '1' ? ' selected' : ''}>כן</option><option value="0"${v === '0' ? ' selected' : ''}>לא</option></select>`;
  }
  const text = f.measureKind === MACHINE_MEASURE_TEXT;
  return `<input class="machine-val${text ? ' is-text' : ''}" data-field="${f.id}" data-saved="${v}" aria-label="${name}" value="${v}" autocomplete="off" ${text ? 'type="text" maxlength="120"' : 'type="text" inputmode="decimal"'}>`;
}

/** הגדרות בשורות קצרות: שם, ערך, יחידה */
const valuesHTML = (fields) => (fields.length
  ? `<div class="machine-vals">${fields.map((f) => (f.measureKind === MACHINE_MEASURE_STEPS
    ? `<div class="machine-steps-wrap"><span>${escapeHtml(f.name)}</span>${valueInputHTML(f)}</div>`
    : `<label><span>${escapeHtml(f.name)}</span>${valueInputHTML(f)}<bdi>${escapeHtml(shortUnit(f))}</bdi></label>`)).join('')}</div>`
  : '<span class="stock-sub">אין הגדרות למכונה</span>');

/** הערכים נשמרים מיד, אחד אחרי השני. ערך לא תקין — חוזר למה שהיה */
function bindValueInputs(host) {
  let queue = Promise.resolve();
  // שלבים: הערך נבנה מכל השורות («1:3|3:5») ונשמר כשדה אחד
  const stepsValue = (box) => [...box.querySelectorAll('.machine-step-row')]
    .map((row) => [row.querySelector('.machine-step-speed').value, row.querySelector('.machine-step-time').value]
      .map((v) => v.replace(/[|:]/g, ' ').trim()))
    .filter(([sp, t]) => sp || t)
    .map(([sp, t]) => `${sp}:${t.replace(',', '.')}`)
    .join('|');
  const saveSteps = (box) => {
    const id = Number(box.closest('[data-assignment]')?.dataset.assignment);
    if (!id) return;
    const value = stepsValue(box);
    if (value === box.dataset.saved) return;
    queue = queue.then(async () => {
      try {
        await updateProductionMachineAssignment(id, { values: { [box.dataset.stepsField]: value } });
        box.dataset.saved = value;
        showToast('נשמר ✓');
      } catch (er) {
        err(er);
      }
    });
  };
  host.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-step-act]');
    const box = btn?.closest('.machine-steps');
    if (!box) return;
    if (btn.dataset.stepAct === 'add') {
      if (box.querySelectorAll('.machine-step-row').length >= MACHINE_STEPS_MAX) { showToast(`עד ${MACHINE_STEPS_MAX} שלבים`); return; }
      btn.insertAdjacentHTML('beforebegin', stepRowHTML(null, box.dataset.unitLabel || 'דק׳'));
      btn.previousElementSibling?.querySelector('.machine-step-speed')?.focus();
      return;
    }
    const row = btn.closest('.machine-step-row');
    if (box.querySelectorAll('.machine-step-row').length > 1) row?.remove();
    else row?.querySelectorAll('input').forEach((i) => { i.value = ''; });
    saveSteps(box);
  });
  host.addEventListener('change', (e) => {
    const box = e.target.closest('.machine-steps');
    if (box) { saveSteps(box); return; }
    const input = e.target.closest('.machine-val');
    const id = Number(input?.closest('[data-assignment]')?.dataset.assignment);
    if (!input || !id) return;
    queue = queue.then(async () => {
      try {
        await updateProductionMachineAssignment(id, { values: { [input.dataset.field]: input.value } });
        input.dataset.saved = input.value;
        showToast('נשמר ✓');
      } catch (er) {
        if (input.tagName === 'INPUT') input.value = input.dataset.saved || '';
        err(er);
      }
    });
  });
  return { saved: () => queue };
}

function toggleMenu(btn) {
  const menu = btn.closest('[data-item]')?.querySelector('[data-menu]')
    || btn.closest('[data-item]')?.nextElementSibling?.querySelector('[data-menu]');
  if (!menu) return;
  const row = menu.closest('.machine-menu-row');
  menu.hidden = !menu.hidden;
  if (row) row.hidden = menu.hidden;
  btn.setAttribute('aria-expanded', String(!menu.hidden));
}

/** הוספת הגדרה: שם + סוג ויחידה בבחירה אחת */
function fieldBoxHTML(machineId, field = null) {
  const picked = `${field?.measureKind || MACHINE_MEASURE_LENGTH}:${field?.unit || 'mm'}`;
  return `
    <div class="machine-box" data-field-box data-machine="${machineId}"${field ? ` data-field="${field.id}"` : ''}>
      <input type="text" class="machine-field-name" maxlength="80" placeholder="שם ההגדרה, למשל עובי" value="${escapeHtml(field?.name || '')}">
      <div class="machine-box-line">
        <select class="machine-field-kind" aria-label="סוג ויחידה">${MACHINE_MEASURE_KINDS.map((k) => `<optgroup label="${escapeHtml(k.label)}">${MACHINE_UNIT_OPTIONS[k.id]
    .map((u) => `<option value="${k.id}:${u.id}"${`${k.id}:${u.id}` === picked ? ' selected' : ''}>${escapeHtml(u.label)}</option>`).join('')}</optgroup>`).join('')}</select>
        <button type="button" class="btn btn-primary" data-act="field-save">${field ? 'שמור' : 'הוסף'}</button>
      </div>
    </div>`;
}

async function saveFieldBox(box) {
  const [measureKind, unit] = box.querySelector('.machine-field-kind').value.split(':');
  const data = { name: box.querySelector('.machine-field-name').value, measureKind, unit };
  if (box.dataset.field) await updateProductionMachineField(Number(box.dataset.field), data);
  else await addProductionMachineField(Number(box.dataset.machine), data);
}

/** מכונה חדשה: הצעות מוכנות או שם חופשי */
function newMachineBoxHTML(machines) {
  const names = new Set(machines.map((m) => m.name));
  const free = MACHINE_TEMPLATES.filter((t) => !names.has(t.name) && !PROFILE_OVEN_TEMPLATES.has(t.name));
  return `
    ${free.length ? `<span class="stock-sub">לחיצה מוסיפה מכונה עם ההגדרות שלה:</span>
    <div class="stock-chips">${free.map((t) => `<button type="button" class="stock-chip" data-act="template" data-name="${escapeHtml(t.name)}">${escapeHtml(t.name)}</button>`).join('')}</div>` : ''}
    <div class="machine-box-line">
      <input type="text" class="machine-new-name" maxlength="80" placeholder="שם מכונה אחרת">
      <button type="button" class="btn btn-primary" data-act="machine-create">הוסף</button>
    </div>`;
}

async function createMachine(btn, root) {
  const template = btn.dataset.act === 'template' ? MACHINE_TEMPLATES.find((t) => t.name === btn.dataset.name) : null;
  const id = await addProductionMachine({ name: template?.name || root.querySelector('.machine-new-name').value, notes: template?.notes });
  for (const f of template?.fields || []) await addProductionMachineField(id, f);
  return id;
}

const targetOf = (type, id) => ({
  targetType: type,
  ...(type === MACHINE_TARGET_RECIPE ? { recipeId: id } : type === MACHINE_TARGET_PRODUCT ? { productId: id }
    : type === MACHINE_TARGET_CATEGORY ? { categoryId: id } : { categoryGroupId: id }),
});
const targetKey = (row) => `${row.targetType}:${Number(row.targetType === MACHINE_TARGET_RECIPE ? row.recipeId
  : row.targetType === MACHINE_TARGET_CATEGORY ? row.categoryId : row.targetType === MACHINE_TARGET_GROUP ? row.categoryGroupId : row.productId)}`;

/** בחירה אחת לכולם: מתכון, מוצר, קטגוריה. מה שכבר רשום במכונה לא מוצע */
function targetSelectHTML({ recipes, productCatalog, assignments }) {
  const used = new Set(assignments.map(targetKey));
  const opts = (label, type, rows) => {
    const free = rows.filter((x) => !used.has(`${type}:${Number(x.id)}`));
    return free.length ? `<optgroup label="${escapeHtml(label)}">${free.map((x) => `<option value="${type}:${x.id}">${escapeHtml(x.name)}</option>`).join('')}</optgroup>` : '';
  };
  const cats = [
    ...(productCatalog.groups || []).flatMap((g) => g.categories || []),
    ...(productCatalog.ungrouped || []),
  ];
  return `<select class="machine-target" aria-label="למה לשייך">
    <option value="">בחירת מתכון, מוצר או קטגוריה…</option>
    ${opts('מתכונים', MACHINE_TARGET_RECIPE, recipes.filter((r) => !r.parentRecipeId).sort((a, b) => a.name.localeCompare(b.name, 'he')))}
    ${opts('קטגוריות מוצרים', MACHINE_TARGET_CATEGORY, cats)}
    ${opts('קטגוריות כלליות', MACHINE_TARGET_GROUP, productCatalog.groups || [])}
    ${cats.map((c) => opts(`מוצרים · ${c.name}`, MACHINE_TARGET_PRODUCT, (c.products || []).filter((p) => p.active !== false))).join('')}
  </select>`;
}

/**
 * סעיף «מכונות» בתוך מתכון או מוצר. אותו רישום בדיוק כמו במסך המכונה.
 * מה שמגיע ממקום אחר (קטגוריה, מוצר, מתכון) מוצג לקריאה, ואפשר לשנות אותו רק כאן.
 */
export async function renderMachineSection(host, { targetType, id, onChange = null }) {
  if (!host) return;
  const own = targetOf(targetType, Number(id));
  const here = targetType === MACHINE_TARGET_RECIPE ? 'במתכון הזה' : 'במוצר הזה';
  const [settings, machines] = await Promise.all([
    targetType === MACHINE_TARGET_RECIPE ? getMachineSettingsForRecipe(id) : getMachineSettingsForProduct(id),
    getProductionMachines(),
  ]);
  const usedIds = new Set(settings.map((m) => m.machineId));
  const free = machines.filter((m) => !usedIds.has(m.id));
  const fromRecipe = (m) => targetType === MACHINE_TARGET_PRODUCT && m.scopeKind === MACHINE_TARGET_RECIPE;
  const root = document.createElement('div');
  root.className = 'machine-section';
  root.innerHTML = `
    ${settings.map((m) => {
    const mine = m.scopeKind === targetType;
    return `
    <div class="machine-item" data-item data-machine="${m.machineId}"${mine ? ` data-assignment="${m.assignmentId}"` : ''}>
      <div class="machine-item-head"><strong>${escapeHtml(m.machineName)}</strong>${mine ? '' : `<span class="stock-sub">לפי ${escapeHtml(m.scopeLabel)}</span>`}${fromRecipe(m) ? '' : moreBtn(`פעולות ל${m.machineName}`)}</div>
      ${mine ? valuesHTML(m.allFields) : `<span class="machine-read">${escapeHtml(machineFieldsText(m.fields) || 'אין ערכים')}</span>`}
      ${menuHTML(mine ? [['field-open', '➕ הגדרה נוספת למכונה'], ['remove', `🗑 הסרה ${here === 'במתכון הזה' ? 'מהמתכון' : 'מהמוצר'}`, true]]
    : [['own', `✏️ ערכים אחרים ${here}`]])}
    </div>`;
  }).join('')}
    <button type="button" class="recipe-add-ing-open" data-act="open-add">+ מכונה</button>
    <div class="machine-box" data-add hidden>
      ${free.length ? `<div class="stock-chips">${free.map((m) => `<button type="button" class="stock-chip" data-act="attach" data-id="${m.id}">${escapeHtml(m.name)}</button>`).join('')}</div>` : ''}
      ${free.length ? '<button type="button" class="recipe-add-ing-open" data-act="open-new">מכונה שלא ברשימה</button>' : ''}
      <div data-new${free.length ? ' hidden' : ''}>${newMachineBoxHTML(machines)}</div>
    </div>`;
  host.replaceChildren(root);
  const values = bindValueInputs(root);
  const rerender = async (focusMachine = null) => {
    onChange?.();
    await renderMachineSection(host, { targetType, id, onChange });
    if (focusMachine) host.querySelector(`[data-machine="${focusMachine}"] .machine-val`)?.focus();
  };
  root.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-act]');
    if (!btn || btn.disabled) return;
    const item = btn.closest('[data-item]');
    const act = btn.dataset.act;
    if (act === 'more') { toggleMenu(btn); return; }
    if (act === 'open-add') { root.querySelector('[data-add]').hidden = false; btn.hidden = true; return; }
    if (act === 'open-new') { root.querySelector('[data-new]').hidden = false; btn.hidden = true; return; }
    if (act === 'field-open') {
      btn.closest('[data-menu]').hidden = true;
      if (!item.querySelector('[data-field-box]')) item.insertAdjacentHTML('beforeend', fieldBoxHTML(item.dataset.machine));
      item.querySelector('.machine-field-name').focus();
      return;
    }
    btn.disabled = true;
    try {
      await values.saved();
      if (act === 'attach' || act === 'template' || act === 'machine-create') {
        const machineId = act === 'attach' ? Number(btn.dataset.id) : await createMachine(btn, root);
        await addProductionMachineAssignment(machineId, own);
        await rerender(machineId);
      } else if (act === 'own') {
        const m = settings.find((x) => x.machineId === Number(item.dataset.machine));
        await addProductionMachineAssignment(m.machineId, own, Object.fromEntries(m.allFields.map((f) => [f.id, f.value])));
        await rerender(m.machineId);
      } else if (act === 'field-save') {
        await saveFieldBox(btn.closest('[data-field-box]'));
        await rerender();
      } else if (act === 'remove') {
        await deleteProductionMachineAssignment(Number(item.dataset.assignment));
        showToast('הוסר');
        await rerender();
      }
    } catch (er) {
      btn.disabled = false;
      err(er);
    }
  });
}

function machineTargetSub(row) {
  if (!row.targetLabel) return 'כבר לא קיים';
  return [MACHINE_TARGET_GROUP, MACHINE_TARGET_CATEGORY].includes(row.targetType)
    ? `${row.targetKindLabel} · ${row.productCount === 1 ? 'מוצר אחד' : `${row.productCount} מוצרים`}` : row.targetKindLabel;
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
  const others = machines.filter((m) => m.id !== Number(machineId));
  // מגרסה 726: תמיד טבלה צפופה — עמודה לכל הגדרה (גם טקסט ושלבים), גלילה הצידה, עמודת השם קבועה
  const span = fields.length + 2;
  const isEmptyVal = (f) => f.value == null || String(f.value).trim() === '';
  const emptyCount = assignments.reduce((n, row) => n + row.fields.filter(isEmptyVal).length, 0);
  // שורות לפי סוג (קבוצה / קטגוריה / מוצר / מתכון), עם כותרת כשיש יותר מסוג אחד
  const KIND_ORDER = [MACHINE_TARGET_GROUP, MACHINE_TARGET_CATEGORY, MACHINE_TARGET_PRODUCT, MACHINE_TARGET_RECIPE];
  const sortedRows = [...assignments].sort((a, b) => (KIND_ORDER.indexOf(a.targetType) - KIND_ORDER.indexOf(b.targetType))
    || String(a.targetLabel || '').localeCompare(String(b.targetLabel || ''), 'he'));
  const showKindHeads = new Set(sortedRows.map((r) => r.targetType)).size > 1;
  const fieldsOpen = !fields.length || container._machineFieldsOpen === machine.id;

  const root = document.createElement('div');
  root.className = 'card stock-card machine-detail';
  root.innerHTML = `
    <div data-item>
      <div class="machine-item-head">
        <button type="button" class="btn btn-secondary" data-act="back">→ חזרה</button>
        <strong>${escapeHtml(machine.name)}</strong>
        <button type="button" class="stock-chip${fieldsOpen ? ' active' : ''}" data-act="fields" aria-expanded="${fieldsOpen}">הגדרות ${fields.length}</button>
        ${moreBtn('פעולות למכונה')}
      </div>
      ${menuHTML([['info', '✏️ שם והערות'], others.length && ['copy-open', '📋 העתקת הגדרות ממכונה אחרת'], ['delete', '🗑 מחיקת המכונה', true]])}
    </div>
    ${machine.notes ? `<p class="stock-sub">${escapeHtml(machine.notes)}</p>` : ''}
    <div class="machine-box" data-copy hidden><div class="stock-chips">${others.map((m) => `<button type="button" class="stock-chip" data-act="copy" data-id="${m.id}">${escapeHtml(m.name)}</button>`).join('')}</div></div>
    <div class="machine-box" data-fields${fieldsOpen ? '' : ' hidden'}>
      ${fields.map((f) => `
      <div class="machine-field-line" data-field-line="${f.id}"><span><strong>${escapeHtml(f.name)}</strong> <bdi>${escapeHtml(shortUnit(f) || MACHINE_MEASURE_KINDS.find((k) => k.id === f.measureKind)?.label || '')}</bdi></span>
        <button type="button" class="edit-more" data-act="field-edit" aria-label="עריכת ${escapeHtml(f.name)}">✏️</button>
        <button type="button" class="edit-more" data-act="field-delete" aria-label="מחיקת ${escapeHtml(f.name)}">🗑</button></div>`).join('')}
      ${fieldBoxHTML(machine.id)}
    </div>
    ${assignments.length ? `
    <p class="stock-sub machine-grid-meta">${fields.length} הגדרות · ${assignments.length} שורות${emptyCount ? ` · <span class="machine-grid-empty-count">${emptyCount} משבצות ריקות</span>` : ' · הכול מלא ✓'}</p>
    <div class="machine-grid-scroll">
    <table class="stock-table edit-table machine-table machine-grid">
      <thead><tr><th class="machine-grid-name">מוצר / מתכון</th>${fields.map((f) => `<th class="machine-col">${escapeHtml(f.name)}<span class="stock-sub"><bdi>${escapeHtml(shortUnit(f))}</bdi></span></th>`).join('')}<th class="edit-col-more"></th></tr></thead>
      <tbody>${sortedRows.map((row, i) => `
        ${showKindHeads && (i === 0 || sortedRows[i - 1].targetType !== row.targetType) ? `<tr class="machine-grid-kind"><td colspan="${span}">${escapeHtml(row.targetKindLabel || '')}</td></tr>` : ''}
        <tr data-item data-assignment="${row.id}">
          <td class="machine-grid-name"><span class="stock-name">${escapeHtml(row.targetLabel || 'נמחק')}</span>${[MACHINE_TARGET_GROUP, MACHINE_TARGET_CATEGORY].includes(row.targetType) || !row.targetLabel ? `<span class="stock-sub">${escapeHtml(machineTargetSub(row))}</span>` : ''}</td>
          ${row.fields.map((f) => `<td class="machine-col${isEmptyVal(f) ? ' is-empty' : ''}">${valueInputHTML(f)}</td>`).join('')}
          <td class="edit-col-more">${moreBtn(`פעולות ל${row.targetLabel}`)}</td>
        </tr>
        <tr class="machine-menu-row" data-for="${row.id}" hidden><td colspan="${span}">${menuHTML([['dup-open', '📋 אותם ערכים גם למתכון או מוצר אחר'], ['remove', '🗑 הסרה מהמכונה', true]])}</td></tr>`).join('')}</tbody>
    </table>
    </div>` : `<p class="stock-empty">${fields.length ? 'עוד לא נבחר מתכון או מוצר' : 'קודם מוסיפים הגדרה אחת, למשל עובי או זמן'}</p>`}
    ${fields.length ? `
    <button type="button" class="recipe-add-ing-open" data-act="target-open">+ מתכון, מוצר או קטגוריה</button>
    <div class="machine-box" data-target hidden><span class="stock-sub" data-target-note></span>${targetSelectHTML({ recipes, productCatalog, assignments })}</div>` : ''}`;
  container.replaceChildren(root);
  const values = bindValueInputs(root);
  bindGridKeys(root, 'data-field');
  let copyFrom = null;

  const openTarget = (from) => {
    copyFrom = from;
    const box = root.querySelector('[data-target]');
    box.hidden = false;
    box.querySelector('[data-target-note]').textContent = from ? `אותם ערכים כמו «${from.targetLabel}»:` : '';
    box.scrollIntoView({ block: 'nearest' });
    box.querySelector('select').focus();
  };
  root.querySelector('.machine-target')?.addEventListener('change', async (e) => {
    const [type, tid] = e.target.value.split(':');
    if (!tid || e.target.disabled) return;
    e.target.disabled = true;
    try {
      await values.saved();
      const src = copyFrom && (await getProductionMachineAssignments(machineId, { productCatalog })).find((a) => a.id === copyFrom.id);
      const newId = await addProductionMachineAssignment(machineId, targetOf(type, Number(tid)), Object.fromEntries((src?.fields || []).map((f) => [f.id, f.value])));
      await rerender();
      container.querySelector(`[data-assignment="${newId}"] .machine-val`)?.focus();
    } catch (er) {
      e.target.disabled = false;
      err(er);
    }
  });
  root.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-act]');
    if (!btn || btn.disabled) return;
    const act = btn.dataset.act;
    const rowId = Number(btn.closest('[data-for]')?.dataset.for);
    const line = btn.closest('[data-field-line]');
    if (act === 'more') { toggleMenu(btn); return; }
    if (act === 'fields') {
      const box = root.querySelector('[data-fields]');
      box.hidden = !box.hidden;
      container._machineFieldsOpen = box.hidden ? null : machine.id;
      btn.classList.toggle('active', !box.hidden);
      btn.setAttribute('aria-expanded', String(!box.hidden));
      return;
    }
    if (act === 'copy-open') { root.querySelector('[data-copy]').hidden = false; btn.closest('[data-menu]').hidden = true; return; }
    if (act === 'target-open') { openTarget(null); return; }
    if (act === 'dup-open') { openTarget(assignments.find((a) => a.id === rowId)); return; }
    if (act === 'field-edit') {
      const f = fields.find((x) => x.id === Number(line.dataset.fieldLine));
      line.outerHTML = fieldBoxHTML(machine.id, f);
      return;
    }
    if (act === 'info') { openMachineForm(container, { machine, onSaved: rerender }); return; }
    btn.disabled = true;
    try {
      await values.saved();
      if (act === 'back') {
        delete container.dataset.machineDetailId;
        container._machineFieldsOpen = null;
      } else if (act === 'copy') {
        const n = await copyProductionMachineFields(machineId, Number(btn.dataset.id));
        showToast(n ? `נוספו ${n} הגדרות ✓` : 'כל ההגדרות כבר קיימות');
      } else if (act === 'field-save') {
        await saveFieldBox(btn.closest('[data-field-box]'));
        container._machineFieldsOpen = machine.id;
      } else if (act === 'field-delete') {
        const f = fields.find((x) => x.id === Number(line.dataset.fieldLine));
        if (!confirm(`למחוק את ההגדרה «${f.name}»? הערכים שלה יימחקו בכל המתכונים והמוצרים.`)) { btn.disabled = false; return; }
        container._machineFieldsOpen = machine.id;
        await deleteProductionMachineField(f.id);
      } else if (act === 'remove') {
        await deleteProductionMachineAssignment(rowId);
        showToast('הוסר');
      } else if (act === 'delete') {
        if (!confirm(`למחוק את «${machine.name}» עם כל ההגדרות והערכים שלה?`)) { btn.disabled = false; return; }
        await deleteProductionMachine(machineId);
        delete container.dataset.machineDetailId;
        showToast('נמחק');
      }
      await rerender();
    } catch (er) {
      btn.disabled = false;
      err(er);
    }
  });
}

/** בכמה מתכונים כל מכונה מופיעה — ישירות, דרך מוצר או דרך קטגוריה */
async function countRecipesPerMachine(ctx) {
  const counts = new Map();
  for (const r of ctx.recipes.filter((x) => !x.parentRecipeId)) {
    for (const m of await getMachineSettingsForRecipe(r.id, ctx)) counts.set(m.machineId, (counts.get(m.machineId) || 0) + 1);
  }
  return counts;
}

/**
 * מגרסה 727: התנורים לא נרשמים פעמיים. «תנור סבבה» (קטן) ו«תנור מקאדמס» (גדול) במסך המכונות
 * מציגים את פרופילי האפייה עצמם — עריכה כאן כותבת לפרופיל (updateBakingProfile), בלי רישום חדש.
 */
export const PROFILE_OVENS = [
  { key: 'small', name: 'תנור סבבה', sub: 'תנור קטן' },
  { key: 'large', name: 'תנור מקאדמס', sub: 'תנור גדול' },
];
const PROFILE_OVEN_TEMPLATES = new Set(['תנור סבבה (חלבי)', 'תנור מקאדמס']);
const OVEN_COLS = [
  ['BakeTempC', 'חום', '°'],
  ['BakeTimeMinutes', 'זמן', 'ד׳'],
  ['BakeSteamSeconds', 'אדים', 'ש׳'],
  ['BakeDryMinutes', 'ייבוש', 'ד׳'],
];
const ovenEnabledKey = (key) => (key === 'small' ? 'ovenSmallEnabled' : 'ovenLargeEnabled');

/** Enter — לאותה עמודה בשורה הבאה; משבצת שמולאה מאבדת את הסימון «ריק» */
function bindGridKeys(root, colAttr) {
  root.addEventListener('keydown', (e) => {
    const input = e.target.closest?.('.machine-val');
    if (!input || e.key !== 'Enter' || e.isComposing) return;
    e.preventDefault();
    const all = [...root.querySelectorAll(`.machine-val[${colAttr}="${input.getAttribute(colAttr)}"]`)];
    const next = all[all.indexOf(input) + 1];
    if (next) { next.focus(); next.select?.(); } else input.blur();
  });
  root.addEventListener('input', (e) => {
    const input = e.target.closest?.('.machine-val');
    input?.closest('td')?.classList.toggle('is-empty', !String(input.value).trim());
  });
}

async function renderOvenDetail(container, ovenKey, rerender) {
  const oven = PROFILE_OVENS.find((o) => o.key === ovenKey);
  if (!oven) {
    delete container.dataset.machineDetailId;
    return rerender();
  }
  const [profiles, index] = await Promise.all([getBakingProfiles(), buildProductBakingIndex()]);
  const enabledKey = ovenEnabledKey(ovenKey);
  const on = profiles.filter((p) => p[enabledKey]);
  const emptyCount = on.reduce((n, p) => n + OVEN_COLS.filter(([k]) => p[`${ovenKey}${k}`] == null).length, 0);
  const cell = (p, k, label) => {
    const v = p[`${ovenKey}${k}`];
    return `<td class="machine-col${v == null ? ' is-empty' : ''}"><input class="machine-val" type="text" inputmode="decimal" autocomplete="off"
      data-profile="${p.id}" data-key="${ovenKey}${k}" data-saved="${v == null ? '' : escapeHtml(String(v))}" value="${v == null ? '' : escapeHtml(String(v))}" aria-label="${escapeHtml(`${label} · ${p.name}`)}"></td>`;
  };
  const root = document.createElement('div');
  root.className = 'card stock-card machine-detail machine-oven-detail';
  root.innerHTML = `
    <div class="machine-item-head">
      <button type="button" class="btn btn-secondary" data-act="back">→ חזרה</button>
      <strong>${escapeHtml(oven.name)}</strong>
      <span class="stock-chip machine-oven-tag">מפרופילי אפייה</span>
    </div>
    <p class="stock-sub" style="margin:4px 0">${oven.sub} · עריכה כאן משנה את פרופיל האפייה עצמו (אותו רישום, לא עותק). כיבוי תנור לפרופיל — בעריכת הפרופיל במתכונים.</p>
    ${profiles.length ? `
    <p class="stock-sub machine-grid-meta">${on.length} פרופילים פעילים בתנור הזה${emptyCount ? ` · <span class="machine-grid-empty-count">${emptyCount} משבצות ריקות</span>` : on.length ? ' · הכול מלא ✓' : ''}</p>
    <div class="machine-grid-scroll">
    <table class="stock-table edit-table machine-table machine-grid">
      <thead><tr><th class="machine-grid-name">פרופיל</th>${OVEN_COLS.map(([, label, unit]) => `<th class="machine-col">${label}<span class="stock-sub"><bdi>${unit}</bdi></span></th>`).join('')}<th class="machine-col">מוצרים</th></tr></thead>
      <tbody>${[...on, ...profiles.filter((p) => !p[enabledKey])].map((p) => (p[enabledKey] ? `
        <tr data-profile-row="${p.id}">
          <td class="machine-grid-name"><span class="stock-name">${escapeHtml(p.name)}</span></td>
          ${OVEN_COLS.map(([k, label]) => cell(p, k, label)).join('')}
          <td class="stock-num">${index.countByProfileId.get(p.id) || '—'}</td>
        </tr>` : `
        <tr class="machine-oven-off" data-profile-row="${p.id}">
          <td class="machine-grid-name"><span class="stock-name">${escapeHtml(p.name)}</span><span class="stock-sub">לא בתנור הזה</span></td>
          <td colspan="${OVEN_COLS.length}"><button type="button" class="btn btn-secondary btn-sm" data-act="enable" data-id="${p.id}">+ גם בתנור הזה</button></td>
          <td class="stock-num">${index.countByProfileId.get(p.id) || '—'}</td>
        </tr>`)).join('')}</tbody>
    </table>
    </div>` : '<p class="stock-empty">עוד אין פרופילי אפייה — יוצרים אותם במתכונים ← פרופילי אפייה</p>'}`;
  container.replaceChildren(root);
  bindGridKeys(root, 'data-key');

  let queue = Promise.resolve();
  root.addEventListener('change', (e) => {
    const input = e.target.closest('.machine-val');
    if (!input) return;
    const raw = String(input.value).trim().replace(',', '.');
    if (raw && !Number.isFinite(Number(raw))) {
      input.value = input.dataset.saved || '';
      showToast('רק מספר');
      return;
    }
    queue = queue.then(async () => {
      try {
        await updateBakingProfile(Number(input.dataset.profile), { [input.dataset.key]: raw === '' ? null : Number(raw) });
        input.dataset.saved = raw;
        showToast('נשמר בפרופיל ✓');
      } catch (er) {
        input.value = input.dataset.saved || '';
        err(er);
      }
    });
  });
  root.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-act]');
    if (!btn || btn.disabled) return;
    btn.disabled = true;
    try {
      await queue;
      if (btn.dataset.act === 'back') {
        delete container.dataset.machineDetailId;
      } else if (btn.dataset.act === 'enable') {
        await updateBakingProfile(Number(btn.dataset.id), { [enabledKey]: true });
        showToast('נוסף לתנור ✓');
      }
      await rerender();
      if (btn.dataset.act === 'enable') container.querySelector(`[data-profile-row="${btn.dataset.id}"] .machine-val`)?.focus();
    } catch (er) {
      btn.disabled = false;
      err(er);
    }
  });
}

export async function renderRecipesMachines(container, { productCatalog }) {
  const rerender = () => renderRecipesMachines(container, { productCatalog });
  const detailId = container.dataset.machineDetailId;
  if (detailId?.startsWith('oven:')) return renderOvenDetail(container, detailId.slice(5), rerender);
  if (detailId) return renderMachineDetail(container, Number(detailId), productCatalog, rerender);

  const ctx = await loadMachineContext();
  const { machines } = ctx;
  const counts = await countRecipesPerMachine(ctx);
  const profiles = await getBakingProfiles();
  const ovenRows = profiles.length ? PROFILE_OVENS.map((o) => {
    const n = profiles.filter((p) => p[ovenEnabledKey(o.key)]).length;
    return `
        <tr data-oven="${o.key}">
          <td><button type="button" class="edit-open" data-act="open-oven"><span class="stock-name">${escapeHtml(o.name)} <span class="stock-chip machine-oven-tag">מפרופילי אפייה</span></span><span class="stock-sub">${o.sub} · ${n} פרופילים · חום · זמן · אדים · ייבוש</span></button></td>
          <td class="stock-num">—</td>
          <td class="edit-col-more"></td>
        </tr>`;
  }).join('') : '';
  const fieldsOf = (id) => ctx.fields.filter((f) => Number(f.machineId) === id)
    .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.id - b.id).map((f) => f.name).join(' · ');

  const root = document.createElement('div');
  root.className = 'card stock-card machine-list';
  root.innerHTML = `
    <div class="machine-item-head"><strong>מכונות</strong>${machines.length ? '<button type="button" class="btn btn-primary" data-act="open-new">+ מכונה</button>' : ''}</div>
    <div class="machine-box" data-new${machines.length ? ' hidden' : ''}>${newMachineBoxHTML(machines)}</div>
    ${machines.length || ovenRows ? `
    <table class="stock-table edit-table machine-table">
      <thead><tr><th>מכונה</th><th class="machine-col-count">מתכונים</th><th class="edit-col-more"></th></tr></thead>
      <tbody>${ovenRows}${machines.map((m) => `
        <tr data-item data-machine="${m.id}">
          <td><button type="button" class="edit-open" data-act="open"><span class="stock-name">${escapeHtml(m.name)}</span><span class="stock-sub">${escapeHtml(fieldsOf(m.id) || 'עוד אין הגדרות')}</span></button></td>
          <td class="stock-num">${counts.get(m.id) || '—'}</td>
          <td class="edit-col-more">${moreBtn(`פעולות ל${m.name}`)}</td>
        </tr>
        <tr class="machine-menu-row" data-for="${m.id}" hidden><td colspan="3">${menuHTML([['edit', '✏️ שם והערות'], ['delete', '🗑 מחיקת המכונה', true]])}</td></tr>`).join('')}</tbody>
    </table>` : '<p class="stock-sub">רושמים פעם אחת את הגדרות המכונה, והן מופיעות במתכון, בספר המתכונים ובמצב מטבח.</p>'}`;
  container.replaceChildren(root);

  root.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-act]');
    if (!btn || btn.disabled) return;
    const act = btn.dataset.act;
    const id = Number(btn.closest('[data-for]')?.dataset.for || btn.closest('[data-machine]')?.dataset.machine);
    const machine = machines.find((m) => m.id === id);
    if (act === 'more') { toggleMenu(btn); return; }
    if (act === 'open-oven') {
      container.dataset.machineDetailId = `oven:${btn.closest('[data-oven]').dataset.oven}`;
      await rerender();
      return;
    }
    if (act === 'open-new') {
      root.querySelector('[data-new]').hidden = false;
      btn.hidden = true;
      return;
    }
    if (act === 'edit') { openMachineForm(container, { machine, onSaved: rerender }); return; }
    btn.disabled = true;
    try {
      if (act === 'open') container.dataset.machineDetailId = String(id);
      else if (act === 'template' || act === 'machine-create') container.dataset.machineDetailId = String(await createMachine(btn, root));
      else if (act === 'delete') {
        if (!confirm(`למחוק את «${machine.name}» עם כל ההגדרות והערכים שלה?`)) { btn.disabled = false; return; }
        await deleteProductionMachine(id);
        showToast('נמחק');
      }
      await rerender();
    } catch (er) {
      btn.disabled = false;
      err(er);
    }
  });
}
