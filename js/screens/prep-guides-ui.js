/** 📋 הוראות הכנה, בתוך עמדת המוצרים: רשימת הדפים, ועריכת דף — שלבים ומוצרים משויכים. */
import { getAllFlowsOverview, getProductsCatalogLayout } from '../db.js?v=809';
import { closeModal, openActionsMenu, openModal } from '../modal.js?v=809';
import {
  assignPrepGuide, copyPrepGuide, createPrepGuide, deletePrepGuide, deletePrepStep, freeGuideName, hideProductStep, insertPrepStep, loadPrepGuides, loadProductPrep,
  isBakeStep, loadPullPlan, loadSetupChoices, orderPrepSteps, prepStepParams, prepStepSetup, withSetup, pullFromFlow, renamePrepGuide, resetProductStep, savePrepStep, saveProductStep, saveSharedStep, stepsFromFlow,
} from '../prep-guides.js?v=809';
import { escapeHtml, showToast } from '../utils.js?v=809';
import { askName, bindModalForm, bindSetupParts, bindStepDrag, setupPartHTML, setupTopHTML } from './flow-setup.js?v=809';

let openId = '';
let removed = null; // { guideId, step, index } — להחזרה
let focusNew = false;
let pullView = false; // מסך «משיכה מהתזרימים»

export function resetPrepGuides(id = '') {
  openId = id;
  removed = null;
  pullView = false;
}

const count = (n, one, many, none) => (n === 0 ? none : n === 1 ? one : `${n} ${many}`);
const productsText = (n) => count(n, 'מוצר אחד', 'מוצרים', 'בלי מוצרים');

/** שורה ברשימת השלבים: שם, חום וזמן, ומתחת הפירוט */
function prepStepOpenHTML(step, mark = '') {
  const params = prepStepParams(step);
  return `<button type="button" class="fs-step-open pg-step-open"><span><b>${escapeHtml(step.name)}</b>${mark}${params ? ` <span class="pg-params">${escapeHtml(params)}</span>` : ''}${prepStepSetup(step).map((t) => `<span class="prep-setup">${escapeHtml(t)}</span>`).join('')}${step.detail ? `<small>${escapeHtml(step.detail)}</small>` : ''}</span></button>`;
}

const stepXHTML = (step) => `<button type="button" class="pg-x" data-x="${escapeHtml(step.id)}" aria-label="הורדת השלב · ${escapeHtml(step.name)}">✕</button>`;

/** כפתור לכל תזרים של המוצר, כדי שגם כשיש כמה זו לחיצה אחת */
const pullButtonsHTML = (flows) => (flows.length
  ? `<div class="pg-pull-btns">${flows.map((f) => `<button type="button" class="btn btn-primary btn-sm" data-pull="${f.id}">⬇ משוך מ«${escapeHtml(f.name)}» (${f.stepCount})</button>`).join('')}</div>` : '');

/** after נקרא אחרי משיכה שהצליחה */
export function bindPullButtons(root, productId, after) {
  const buttons = root.querySelectorAll('[data-pull]');
  buttons.forEach((btn) => btn.addEventListener('click', async () => {
    buttons.forEach((b) => { b.disabled = true; });
    try {
      const { guide, created } = await pullFromFlow(Number(btn.dataset.pull), [productId]);
      showToast(!guide ? 'למוצר כבר יש הוראות' : created ? 'השלבים נמשכו ✓ עכשיו אפשר לערוך' : `המוצר הצטרף לדף «${guide.name}» ✓`);
      await after();
    } catch (err) {
      buttons.forEach((b) => { b.disabled = false; });
      showToast(err.message || 'לא נמשך');
    }
  }));
}

/** שדות השלב. אותו טופס לדף המשותף ולמוצר. הפרמטרים של המכונה והפרופיל מוצגים מתחת לבחירה ולא נרשמים כאן */
function prepStepFormHTML(step, { machines, profiles }) {
  const option = (value, label, on) => `<option value="${escapeHtml(value)}"${on ? ' selected' : ''}>${escapeHtml(label)}</option>`;
  const names = step.machineName && !machines.includes(step.machineName) ? [step.machineName, ...machines] : machines;
  return `
    <div class="form-group"><label for="pg-name">שם השלב</label><input type="text" id="pg-name" maxlength="80" value="${escapeHtml(step.name || '')}" enterkeyhint="done"></div>
    <div class="pg-form-row">
      <div class="form-group"><label for="pg-temp">חום (°)</label><input type="number" id="pg-temp" inputmode="decimal" min="0" max="300" step="any" value="${step.tempC ?? ''}"></div>
      <div class="form-group"><label for="pg-min">זמן (דקות)</label><input type="number" id="pg-min" inputmode="decimal" min="0" max="2880" step="any" value="${step.minutes ?? ''}"></div>
    </div>
    <div class="form-group"><label for="pg-detail">מה עושים (רשות)</label><textarea id="pg-detail" rows="3" maxlength="500" placeholder="לדוגמה: 70 גרם לתבנית">${escapeHtml(step.detail || '')}</textarea></div>
    ${profiles.length ? `<div class="form-group"><label for="pg-profile">פרופיל אפייה (רשות)</label><select id="pg-profile">
      ${option('', isBakeStep(step) ? 'של המוצר, כשאין חום וזמן' : 'בלי', !step.bakingProfile)}${option('product', 'של המוצר, תמיד', step.bakingProfile === 'product')}
      ${profiles.map((p) => option(p.sid, p.name, p.sid === step.bakingProfile)).join('')}</select><p class="form-hint" id="pg-profile-text"></p></div>` : ''}
    ${names.length ? `<div class="form-group"><label for="pg-machine">מכונה (רשות)</label><select id="pg-machine"><option value="">בלי מכונה</option>
      ${names.map((n) => option(n, n, n === step.machineName)).join('')}</select></div>
    <div class="form-group" id="pg-set-box"><label for="pg-set">הגדרות המכונה</label><select id="pg-set"></select><p class="form-hint" id="pg-set-text"></p></div>` : ''}`;
}

/** מתחת לכל בחירה — הפרמטרים שיופיעו מתחת לשלב. inProduct: עורכים מוצר אחד, אז ידוע מה חל עליו */
function bindPrepStepForm(step, { profiles, setups, auto }, inProduct) {
  const $ = (id) => document.getElementById(id);
  const profile = $('pg-profile');
  const showProfile = () => {
    const bySelf = profile.value === 'product' || (!profile.value && isBakeStep(step) && !$('pg-temp').value && !$('pg-min').value);
    $('pg-profile-text').textContent = profiles.find((p) => p.sid === profile.value)?.text
      || (!bySelf ? '' : inProduct ? auto.baking || 'למוצר אין פרופיל אפייה' : 'כל מוצר יציג את הפרופיל שלו');
  };
  if (profile) {
    [profile, $('pg-temp'), $('pg-min')].forEach((el) => el.addEventListener('input', showProfile));
    showProfile();
  }
  const machine = $('pg-machine');
  if (!machine) return;
  const set = $('pg-set');
  const showSet = () => {
    $('pg-set-text').textContent = setups.find((x) => x.sid === set.value)?.text
      || (inProduct ? auto.machines[machine.value] || 'למוצר אין הגדרות למכונה הזו. רושמים אותן בפרופיל המוצר, בסעיף «מכונות»' : 'כל מוצר יציג את ההגדרות שלו');
  };
  const showMachine = (chosen) => {
    const mine = setups.filter((x) => x.machineName === machine.value);
    $('pg-set-box').classList.toggle('hidden', !machine.value);
    set.innerHTML = `<option value="">לפי המוצר</option>${mine.map((x) => `<option value="${escapeHtml(x.sid)}">${escapeHtml(x.label)}</option>`).join('')}`;
    set.value = mine.some((x) => x.sid === chosen) ? chosen : '';
    showSet();
  };
  machine.addEventListener('change', () => showMachine(''));
  set.addEventListener('change', showSet);
  showMachine(step.machineSet);
}

function readPrepStepForm(step) {
  const val = (id) => document.getElementById(id)?.value ?? '';
  return {
    id: step.id, name: val('pg-name'), detail: val('pg-detail'), minutes: val('pg-min'), tempC: val('pg-temp'),
    machineName: val('pg-machine'), machineSet: val('pg-set'), bakingProfile: val('pg-profile'),
  };
}

async function openStepForm(guide, step, index, rerender) {
  const choices = await loadSetupChoices();
  openModal({
    title: `שלב ${index + 1}`,
    bodyHTML: `${prepStepFormHTML(step, choices)}<button type="button" class="btn btn-danger btn-sm" id="pg-delete">🗑 מחיקת השלב</button>`,
    footerHTML: '<button type="button" class="btn btn-secondary modal-cancel">ביטול</button><button type="button" class="btn btn-primary" id="pg-save">שמור</button>',
  });
  bindPrepStepForm(step, choices, false);
  bindModalForm('#pg-save', '#pg-name', async () => {
    await savePrepStep(guide.id, readPrepStepForm(step));
    showToast('השלב נשמר ✓');
    rerender();
  });
  document.getElementById('pg-delete').addEventListener('click', async () => {
    await deletePrepStep(guide.id, step.id);
    removed = { guideId: guide.id, step, index };
    document.querySelector('.modal-cancel').click();
    rerender();
  });
}

async function openNewGuide(guides, rerender) {
  const flows = (await getAllFlowsOverview()).filter((f) => f.stepCount);
  openModal({
    title: 'דף הוראות חדש',
    bodyHTML: `
      <div class="form-group"><label for="pg-new-name">שם הדף</label><input type="text" id="pg-new-name" maxlength="60" placeholder="בחושות רגיל" enterkeyhint="done"></div>
      <div class="form-group"><label for="pg-from">להתחיל מ</label><select id="pg-from"><option value="">דף ריק</option>
        ${flows.length ? `<optgroup label="שלבים של תזרים">${flows.map((f) => `<option value="flow:${f.id}">${escapeHtml(f.name)} (${f.stepCount})</option>`).join('')}</optgroup>` : ''}
        ${guides.length ? `<optgroup label="העתק של דף הוראות">${guides.map((g) => `<option value="guide:${escapeHtml(g.id)}">${escapeHtml(g.name)}</option>`).join('')}</optgroup>` : ''}
      </select></div>`,
    footerHTML: '<button type="button" class="btn btn-secondary modal-cancel">ביטול</button><button type="button" class="btn btn-primary" id="pg-create">צור דף</button>',
  });
  bindModalForm('#pg-create', '#pg-new-name', async () => {
    const [kind, id] = document.getElementById('pg-from').value.split(/:(.*)/);
    const steps = kind === 'flow' ? await stepsFromFlow(Number(id)) : guides.find((g) => g.id === id)?.steps || [];
    openId = (await createPrepGuide(document.getElementById('pg-new-name').value, steps)).id;
    rerender();
  });
  document.getElementById('pg-new-name').focus();
}

async function loadProductCats() {
  const layout = await getProductsCatalogLayout();
  return [...layout.groups.flatMap((g) => g.categories), ...layout.ungrouped]
    .map((c) => ({ ...c, products: (c.products || []).filter((p) => p.active !== false) })).filter((c) => c.products.length);
}

/** חיפוש ו«סמן הכל» ברשימת מוצרים. toggle(boxes, on) — מה עושים בסימון */
function bindProductList(root, toggle) {
  const cats = [...root.querySelectorAll('.pg-cat')].map((cat) => {
    const btn = cat.querySelector('.pg-cat-all');
    const visible = () => [...cat.querySelectorAll('.fs-check:not(.hidden) .pg-product')];
    const allOn = () => visible().every((b) => b.checked);
    const label = () => { btn.textContent = allOn() ? 'נקה' : 'סמן הכל'; };
    btn.addEventListener('click', () => {
      const on = !allOn();
      const boxes = visible().filter((b) => b.checked !== on);
      if (boxes.length) toggle(boxes, on);
      label();
    });
    cat.addEventListener('change', (e) => { toggle([e.target], e.target.checked); label(); });
    label();
    return { cat, label };
  });
  const search = root.querySelector('#pg-search');
  search.addEventListener('input', () => {
    const q = search.value.trim().toLowerCase();
    for (const { cat, label } of cats) {
      const rows = [...cat.querySelectorAll('.fs-check')];
      rows.forEach((row) => row.classList.toggle('hidden', !!q && !row.dataset.name.includes(q)));
      cat.classList.toggle('hidden', rows.every((row) => row.classList.contains('hidden')));
      label();
    }
  });
}

/**
 * שכפול דף: שם ומוצרים באותו חלון. steps — של הדף, או של מוצר אחד כולל מה ששונה בו.
 * onCopied(guide, ids) אחרי שמירה, onCancel בביטול, onClose בסגירת החלון ב-×.
 */
async function openCopyGuide(guide, steps, { onCopied, onCancel = closeModal, onClose }) {
  const [guides, cats] = await Promise.all([loadPrepGuides(), loadProductCats()]);
  const nameById = new Map(guides.map((g) => [g.id, g.name]));
  const byId = new Map(cats.flatMap((c) => c.products).map((p) => [String(p.id), p]));
  openModal({
    title: `שכפול «${guide.name}»`,
    bodyHTML: `
      <div class="form-group"><label for="pg-copy-name">שם הדף החדש</label><input type="text" id="pg-copy-name" maxlength="60" value="${escapeHtml(freeGuideName(`${guide.name} (עותק)`, guides))}" enterkeyhint="done"></div>
      <b>לאילו מוצרים?</b>
      <p class="form-hint">אפשר גם לבחור אחר כך. הדף המקורי לא משתנה.</p>
      ${productsHTML(cats, { id: '' }, nameById)}`,
    footerHTML: '<button type="button" class="btn btn-secondary modal-cancel">ביטול</button><button type="button" class="btn btn-primary" id="pg-copy-save"></button>',
    onCloseCallback: onClose,
  });
  const body = document.getElementById('modal-body');
  const name = document.getElementById('pg-copy-name');
  const save = document.getElementById('pg-copy-save');
  const picked = () => [...body.querySelectorAll('.pg-product:checked')].map((b) => byId.get(b.value));
  let typed = false;
  const show = () => {
    const list = picked();
    save.textContent = list.length ? `שכפל ל${list.length === 1 ? 'מוצר אחד' : `-${list.length} מוצרים`}` : 'שכפל בלי מוצר';
    // מוצר אחד: השם שלו הוא השם הצפוי. שם שהוקלד לא משתנה
    if (!typed) name.value = freeGuideName(list.length === 1 ? list[0].name : `${guide.name} (עותק)`, guides);
  };
  name.addEventListener('input', () => { typed = true; });
  bindProductList(body, (boxes, on) => { boxes.forEach((b) => { b.checked = on; }); show(); });
  show();
  document.querySelector('.modal-cancel').addEventListener('click', onCancel);
  const run = async () => {
    if (save.disabled) return;
    const list = picked();
    const moving = list.filter((p) => nameById.has(p.prepGuideId));
    if (moving.length && !confirm(`${moving.map((p) => p.name).join(', ')}\n${moving.length === 1 ? 'כבר משויך לדף אחר. להעביר אותו' : 'כבר משויכים לדף אחר. להעביר אותם'} לדף החדש?`)) return;
    save.disabled = true;
    try {
      const ids = list.map((p) => p.id);
      const copy = await copyPrepGuide(name.value, steps, ids);
      showToast(`נוצר «${copy.name}» ✓ עכשיו אפשר לערוך`);
      await onCopied(copy, ids);
    } catch (err) {
      save.disabled = false;
      showToast(err.message || 'לא נשמר');
    }
  };
  save.addEventListener('click', run);
  name.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); run(); } });
}

const renameGuide = (guide, rerender) => askName('שינוי שם הדף', guide.name, async (name) => { await renamePrepGuide(guide.id, name); showToast('השם נשמר ✓'); rerender(); });
const copyGuide = (guide, rerender) => openCopyGuide(guide, guide.steps, {
  onCopied: (copy) => { closeModal(); resetPrepGuides(copy.id); rerender(); },
});

const guideButtonsHTML = '<div class="stock-actions pg-do"><button type="button" class="btn btn-secondary btn-sm" data-guide-do="rename">✏️ שינוי שם</button><button type="button" class="btn btn-secondary btn-sm" data-guide-do="copy">📋 שכפול</button></div>';

function openGuideMenu(guide, rerender) {
  openActionsMenu(guide.name, [['rename', '✏️ שינוי שם'], ['copy', '📋 שכפול'], ['delete', '🗑 מחיקת הדף', true]], async (act) => {
    if (act === 'rename') {
      renameGuide(guide, rerender);
      return;
    }
    if (act === 'copy') {
      await copyGuide(guide, rerender);
      return;
    }
    if (!confirm(`למחוק את דף ההוראות «${guide.name}»?`)) return;
    await deletePrepGuide(guide.id);
    openId = '';
    showToast('הדף נמחק');
    rerender();
  });
}

function listHTML(guides, products) {
  return `
    <div class="run-top">
      <button type="button" class="run-icon-btn" data-setup-back aria-label="חזרה למוצרים">→</button>
      <div class="run-top-name"><h2>הוראות הכנה</h2><p>כותבים פעם אחת ומשייכים לכמה מוצרים</p></div>
    </div>
    ${guides.length ? `<table class="stock-table edit-table fs-table"><colgroup><col><col class="fs-col-more"></colgroup><tbody>${guides.map((g) => {
    const n = products.filter((p) => p.prepGuideId === g.id).length;
    return `
      <tr class="edit-row" data-guide="${escapeHtml(g.id)}" role="button" tabindex="0">
        <td><span class="stock-name">${escapeHtml(g.name)}</span><span class="stock-sub${g.steps.length && n ? '' : ' pm-warn'}">${count(g.steps.length, 'שלב אחד', 'שלבים', 'בלי שלבים')} · ${productsText(n)}</span></td>
        <td class="edit-col-more"><button type="button" class="edit-more" aria-label="עוד פעולות · ${escapeHtml(g.name)}">⋯</button></td>
      </tr>`;
  }).join('')}</tbody></table>` : '<p class="form-hint">אין עדיין דפי הוראות. הכנת הבלילה או הבצק כבר כתובה במתכון, כאן כותבים מה עושים אחריה: מילוי, אפייה, קירור.</p>'}
    <div class="stock-actions"><button type="button" class="btn btn-primary" id="pg-new">＋ דף הוראות חדש</button>
      ${products.some((p) => !guides.some((g) => g.id === p.prepGuideId)) ? '<button type="button" class="btn btn-secondary" id="pg-pull">⬇ משיכה מהתזרימים</button>' : ''}</div>`;
}

function productsHTML(cats, guide, nameById) {
  return `
    <input type="search" class="pf-search" id="pg-search" placeholder="חיפוש מוצר" aria-label="חיפוש מוצר" autocomplete="off">
    ${cats.map((c) => `
    <div class="pg-cat" data-cat="${c.id}">
      <div class="pg-cat-head"><b>${escapeHtml(c.name)}</b><button type="button" class="btn btn-secondary btn-sm pg-cat-all">סמן הכל</button></div>
      <div class="fs-checks">${c.products.map((p) => {
    const other = p.prepGuideId && p.prepGuideId !== guide.id ? nameById.get(p.prepGuideId) : '';
    return `<label class="fs-check" data-name="${escapeHtml(`${p.name} ${c.name}`.toLowerCase())}"><input type="checkbox" class="pg-product" value="${p.id}"${p.prepGuideId === guide.id ? ' checked' : ''}><span>${escapeHtml(p.name)}${other ? `<small class="pg-other">בדף «${escapeHtml(other)}»</small>` : ''}</span></label>`;
  }).join('')}</div>
    </div>`).join('')}`;
}

/** «⬇ משיכה מהתזרימים»: דף לכל תזרים, וכל מוצר בלי הוראות משויך לדף של התזרים שלו */
async function renderPullView(container, products, rerender) {
  const plan = await loadPullPlan(products);
  const flowName = new Map(plan.flows.map((f) => [f.id, f.name]));
  // מוצר עם תזרים אחד מוכן. מוצר עם כמה תזרימים מחכה לבחירה, ובלי בחירה לא נמשך
  const chosen = new Map(plan.rows.map((r) => [r.product.id, r.flowIds.length === 1 ? r.flowIds[0] : 0]));
  const off = new Set();
  const groups = [];
  for (const r of plan.rows.filter((x) => x.flowIds.length > 1)) {
    const key = [...r.flowIds].sort().join();
    const group = groups.find((g) => g.key === key);
    if (group) group.rows.push(r); else groups.push({ key, flowIds: r.flowIds, rows: [r] });
  }
  const options = (ids) => `<option value="0">לא למשוך</option>${ids.map((id) => `<option value="${id}">${escapeHtml(flowName.get(id))}</option>`).join('')}`;
  const notes = [plan.done && `${productsText(plan.done)} עם הוראות, לא ישתנו`, plan.noFlow && `${productsText(plan.noFlow)} בלי תזרים`].filter(Boolean);
  container.innerHTML = `
    <div class="card stock-card products-station pg-station" data-guide="pull">
      <div class="run-top"><button type="button" class="run-icon-btn" data-setup-back aria-label="חזרה להוראות הכנה">→</button>
        <div class="run-top-name"><h2>משיכה מהתזרימים</h2><p>דף הוראות לכל תזרים. התזרים עצמו לא משתנה</p></div></div>
      ${notes.length ? `<p class="form-hint">${notes.join(' · ')}</p>` : ''}
      ${groups.length ? `<h3 class="pg-pull-title">יש כמה תזרימים, מאיזה למשוך?</h3>${groups.map((g, i) => `
        <div class="pg-pull-group" data-group="${i}">
          ${g.rows.length > 1 ? `<label class="pg-pull-row pg-pull-all"><b>לכל ${g.rows.length} המוצרים</b><select data-all>${options(g.flowIds)}</select></label>` : ''}
          ${g.rows.map((r) => `<label class="pg-pull-row"><span>${escapeHtml(r.product.name)}</span><select data-product="${r.product.id}">${options(g.flowIds)}</select></label>`).join('')}
        </div>`).join('')}` : ''}
      ${plan.flows.length ? `<h3 class="pg-pull-title">התזרימים</h3><div class="pg-pull-flows">${plan.flows.map((f) => `
        <label class="fs-check"><input type="checkbox" data-flow="${f.id}" checked><span><b>${escapeHtml(f.name)}</b> <span class="pg-params">${f.guideName ? `לדף הקיים «${escapeHtml(f.guideName)}»` : count(f.stepCount, 'שלב אחד', 'שלבים', '')}</span><small class="pg-other" data-names="${f.id}"></small></span></label>`).join('')}</div>
      <button type="button" class="btn btn-primary" id="pg-pull-go"></button>` : '<p class="form-hint">אין מוצרים בלי הוראות שיש להם תזרים עם שלבים.</p>'}
    </div>`;
  container.scrollTop = 0;
  container.querySelector('[data-setup-back]').addEventListener('click', () => { pullView = false; rerender(); });
  const go = container.querySelector('#pg-pull-go');
  if (!go) return;
  const picked = () => plan.flows.map((f) => ({ ...f, rows: plan.rows.filter((r) => chosen.get(r.product.id) === f.id) }));
  const show = () => {
    const all = picked();
    for (const f of all) container.querySelector(`[data-names="${f.id}"]`).textContent = f.rows.map((r) => r.product.name).join(', ') || 'עוד לא נבחרו מוצרים';
    const on = all.filter((f) => f.rows.length && !off.has(f.id));
    go.disabled = !on.length;
    go.textContent = `⬇ משוך · ${count(on.length, 'תזרים אחד', 'תזרימים', 'אין תזרימים')} · ${productsText(on.reduce((n, f) => n + f.rows.length, 0))}`;
  };
  const choose = (select, value) => {
    select.value = value;
    chosen.set(Number(select.dataset.product), Number(value));
  };
  container.querySelectorAll('.pg-pull-group').forEach((box) => box.addEventListener('change', (e) => {
    const { value } = e.target;
    if ('all' in e.target.dataset) box.querySelectorAll('[data-product]').forEach((s) => choose(s, value));
    else choose(e.target, value);
    show();
  }));
  container.querySelectorAll('[data-flow]').forEach((box) => box.addEventListener('change', () => {
    if (box.checked) off.delete(Number(box.dataset.flow)); else off.add(Number(box.dataset.flow));
    show();
  }));
  go.addEventListener('click', async () => {
    go.disabled = true;
    let total = 0;
    try {
      for (const f of picked().filter((x) => x.rows.length && !off.has(x.id))) total += (await pullFromFlow(f.id, f.rows.map((r) => r.product.id))).count;
      showToast(`${productsText(total)} עם הוראות ✓ עכשיו אפשר לערוך כל דף`);
      pullView = false;
    } catch (err) { showToast(err.message || 'לא נשמר'); }
    rerender();
  });
  show();
}

export async function renderPrepGuides(container, { rerender, onExit }) {
  const [guides, cats] = await Promise.all([loadPrepGuides(), loadProductCats()]);
  const products = cats.flatMap((c) => c.products);
  if (pullView) { await renderPullView(container, products, rerender); return; }
  const guide = guides.find((g) => g.id === openId);
  const same = container.querySelector('.pg-station')?.dataset.guide === (guide?.id || '');
  const top = same ? container.scrollTop : 0;

  if (!guide) {
    openId = '';
    container.innerHTML = `<div class="card stock-card products-station pg-station" data-guide="">${listHTML(guides, products)}</div>`;
    container.scrollTop = top;
    container.querySelector('[data-setup-back]').addEventListener('click', onExit);
    container.querySelector('#pg-pull')?.addEventListener('click', () => { pullView = true; rerender(); });
    container.querySelector('#pg-new').addEventListener('click', () => openNewGuide(guides, rerender));
    container.querySelectorAll('[data-guide].edit-row').forEach((row) => {
      const open = () => { openId = row.dataset.guide; rerender(); };
      row.addEventListener('click', (e) => {
        if (e.target.closest('.edit-more')) openGuideMenu(guides.find((g) => g.id === row.dataset.guide), rerender);
        else open();
      });
      row.addEventListener('keydown', (e) => { if (e.target === row && e.key === 'Enter') open(); });
    });
    return;
  }

  const { steps } = guide;
  const shown = await withSetup(steps);
  const mine = products.filter((p) => p.prepGuideId === guide.id).length;
  const undo = removed?.guideId === guide.id
    ? `<div class="fs-undo"><span>נמחק «${escapeHtml(removed.step.name)}»</span><button type="button" class="btn btn-secondary btn-sm" id="pg-undo">↩ החזרה</button></div>` : '';
  container.innerHTML = `
    <div class="card stock-card products-station pg-station fs-edit" data-guide="${escapeHtml(guide.id)}">
      ${setupTopHTML(guide.name, 'שינוי כאן מתעדכן בכל המוצרים שלו')}
      ${guideButtonsHTML}
      <div class="run-secs">
        ${setupPartHTML(`pg-steps-${guide.id}`, 'שלבים', String(steps.length || 'אין'), `${undo}
          ${steps.length ? `<ol class="fs-steps">${shown.map((s, i) => `
            <li class="fs-step" data-step-id="${escapeHtml(s.id)}"><span class="fs-step-num">${i + 1}</span>${prepStepOpenHTML(s)}${stepXHTML(s)}
              <span class="fs-step-drag product-drag-handle" role="button" tabindex="0" aria-label="גרירה לשינוי סדר · ${escapeHtml(s.name)}">⠿</span></li>`).join('')}</ol>`
    : '<p class="form-hint">אין שלבים. כותבים שם ולוחצים Enter, ואז את הבא.</p>'}
          <div class="fs-add"><input type="text" id="pg-add-name" maxlength="80" placeholder="שלב חדש" aria-label="שלב חדש" autocomplete="off" enterkeyhint="done">
            <button type="button" class="btn btn-primary btn-sm" id="pg-add">＋ הוסף</button></div>`, { open: true, warn: !steps.length })}
        ${setupPartHTML(`pg-products-${guide.id}`, 'מוצרים עם ההוראות האלה', productsText(mine), productsHTML(cats, guide, new Map(guides.map((g) => [g.id, g.name]))), { warn: !mine })}
      </div>
    </div>`;
  container.scrollTop = top;
  bindSetupParts(container);
  container.querySelector('[data-setup-back]').addEventListener('click', () => { resetPrepGuides(); rerender(); });
  container.querySelector('[data-setup-menu]').addEventListener('click', () => openGuideMenu(guide, rerender));
  container.querySelector('[data-guide-do="rename"]').addEventListener('click', () => renameGuide(guide, rerender));
  container.querySelector('[data-guide-do="copy"]').addEventListener('click', () => copyGuide(guide, rerender).catch((err) => showToast(err.message || 'שגיאה')));

  const input = container.querySelector('#pg-add-name');
  const addBtn = container.querySelector('#pg-add');
  const add = async () => {
    if (addBtn.disabled) return;
    addBtn.disabled = true;
    try {
      await savePrepStep(guide.id, { name: input.value });
      removed = null;
      focusNew = true;
      rerender();
    } catch (err) { addBtn.disabled = false; showToast(err.message || 'שגיאה'); }
  };
  addBtn.addEventListener('click', add);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } });
  if (focusNew) { focusNew = false; input.focus(); }

  container.querySelectorAll('.pg-step-open').forEach((btn, i) => btn.addEventListener('click', () => openStepForm(guide, steps[i], i, rerender)));
  const list = container.querySelector('.fs-steps');
  if (list) {
    bindStepDrag(list, async (ids) => {
      try { await orderPrepSteps(guide.id, ids); } catch (err) { showToast(err.message || 'הסדר לא נשמר'); }
      rerender();
    }, String);
  }
  container.querySelectorAll('.pg-x').forEach((btn, i) => btn.addEventListener('click', async () => {
    btn.disabled = true;
    try {
      await deletePrepStep(guide.id, steps[i].id);
      removed = { guideId: guide.id, step: steps[i], index: i };
    } catch (err) { showToast(err.message || 'לא נמחק'); }
    rerender();
  }));
  container.querySelector('#pg-undo')?.addEventListener('click', async () => {
    const { step, index } = removed;
    removed = null;
    await insertPrepStep(guide.id, step, index);
    rerender();
  });

  // סימון נשמר מיד, אחד אחרי השני
  const byId = new Map(products.map((p) => [String(p.id), p]));
  let saving = Promise.resolve();
  const assign = (boxes, on) => {
    const moving = on ? boxes.map((b) => byId.get(b.value)).filter((p) => p.prepGuideId && p.prepGuideId !== guide.id && guides.some((g) => g.id === p.prepGuideId)) : [];
    if (moving.length && !confirm(`${moving.map((p) => p.name).join(', ')}\n${moving.length === 1 ? 'כבר משויך לדף אחר. להעביר אותו' : 'כבר משויכים לדף אחר. להעביר אותם'} ל«${guide.name}»?`)) {
      boxes.forEach((b) => { b.checked = byId.get(b.value).prepGuideId === guide.id; });
      return;
    }
    saving = saving.then(() => assignPrepGuide(guide.id, boxes.map((b) => Number(b.value)), on))
      .catch((err) => showToast(err.message || 'לא נשמר')).then(() => { if (container.contains(input)) rerender(); });
  };
  bindProductList(container, assign);
}

/* ───────── הוראות של מוצר אחד ───────── */

const diffMark = (s) => (s.changed.length || s.own ? `<span class="prep-diff" title="${s.own ? 'רק במוצר הזה' : 'שונה מהדף המשותף'}"> ●</span>` : '');
const productStepHTML = (s) => prepStepOpenHTML(s, diffMark(s)).replace('pg-step-open"', `pg-step-open" data-id="${escapeHtml(s.id)}"`);

/** תוכן הסעיף «הוראות הכנה» בפרופיל המוצר. העריכה עצמה בחלון openProductPrep, מקום אחד */
export function profilePrepHTML({ guide, steps, shared, flows = [] }) {
  if (!guide) return `<p class="form-hint">מילוי, אפייה, קירור: מה עושים במוצר הזה.</p>${pullButtonsHTML(flows)}<button type="button" class="btn ${flows.length ? 'btn-secondary' : 'btn-primary'} btn-sm" data-prep-edit>${flows.length ? 'דף קיים או חדש' : '＋ הוסף הוראות'}</button>`;
  return `
    <p class="form-hint">דף «${escapeHtml(guide.name)}» · ${productsText(shared)}. לחיצה על שלב פותחת אותו לעריכה.</p>
    <ol class="fs-steps">${steps.map((s, i) => `<li class="fs-step"><span class="fs-step-num">${i + 1}</span>${productStepHTML(s)}</li>`).join('')}</ol>
    <button type="button" class="btn btn-secondary btn-sm" data-prep-edit>✏️ עריכה, שינוי שם ושכפול</button>`;
}

/**
 * חלון ההוראות של מוצר — מהמוצרים, מהפרופיל, מעמוד המוצר ומהאצווה. onDone נקרא בסגירה.
 * stepId — לפתוח ישר שלב אחד לעריכה.
 * שמירה שואלת פעם אחת: לכל המוצרים של הדף, או רק למוצר הזה.
 */
export async function openProductPrep(productId, { onDone, stepId } = {}) {
  const again = () => openProductPrep(productId, { onDone }).catch((err) => showToast(err.message || 'שגיאה'));
  let busy = false;
  const act = async (work) => {
    if (busy) return;
    busy = true;
    try { await work(); await again(); } catch (err) { showToast(err.message || 'לא נשמר'); }
    busy = false;
  };
  const [{ product, guide, all, shared, flows }, guides] = await Promise.all([loadProductPrep(productId), loadPrepGuides()]);
  const visible = all.filter((s) => !s.hidden);
  const undo = guide && removed?.guideId === guide.id
    ? `<div class="fs-undo"><span>נמחק «${escapeHtml(removed.step.name)}»</span><button type="button" class="btn btn-secondary btn-sm" id="pp-undo">↩ החזרה</button></div>` : '';
  openModal({
    title: `הוראות הכנה · ${product.name}`,
    bodyHTML: `
      <div class="form-group"><label for="pp-guide">דף הוראות${guide ? ` · ${productsText(shared)}` : ''}</label>
        <select id="pp-guide"><option value="">${guide ? 'בלי הוראות' : 'בחר דף…'}</option>
          ${guides.map((g) => `<option value="${escapeHtml(g.id)}"${g.id === guide?.id ? ' selected' : ''}>${escapeHtml(g.name)}</option>`).join('')}
          ${guide ? '' : '<option value="__new__">＋ דף חדש למוצר הזה</option>'}</select></div>
      ${guide ? `${guideButtonsHTML}<ol class="fs-steps">${all.map((s) => `
        <li class="fs-step${s.hidden ? ' pp-hidden' : ''}"><span class="fs-step-num">${s.hidden ? '–' : visible.indexOf(s) + 1}</span>
          ${s.hidden
    ? `<span class="fs-step-open"><s>${escapeHtml(s.name)}</s></span><button type="button" class="btn btn-secondary btn-sm pp-show" data-id="${escapeHtml(s.id)}">↩ החזרה</button>`
    : `${productStepHTML(s)}${stepXHTML(s)}`}</li>`).join('')}</ol>${undo}
      ${all.some((s) => s.changed.length || s.own) ? '<p class="form-hint"><span class="prep-diff">●</span> שונה במוצר הזה</p>' : ''}
      <button type="button" class="btn btn-secondary btn-sm" id="pp-add">＋ שלב</button>` : `${pullButtonsHTML(flows)}<p class="form-hint">${flows.length ? 'התזרים עצמו לא משתנה. ' : ''}אפשר גם לבחור דף שכבר כתבתם, ואז לשנות רק את מה ששונה במוצר הזה.</p>`}`,
    footerHTML: '<button type="button" class="btn btn-primary modal-cancel">סגור</button>',
    onCloseCallback: onDone,
  });
  document.querySelector('.modal-cancel').addEventListener('click', closeModal);
  document.getElementById('pp-guide').addEventListener('change', (e) => act(async () => {
    const id = e.target.value;
    if (id === '__new__') await assignPrepGuide((await createPrepGuide(product.name)).id, [product.id], true);
    else await assignPrepGuide(id || guide.id, [product.id], !!id);
  }));
  const body = document.getElementById('modal-body');
  body.querySelectorAll('.pp-show').forEach((btn) => btn.addEventListener('click', () => act(() => hideProductStep(product.id, btn.dataset.id, false))));
  bindPullButtons(body, product.id, again);
  // ✕: דף של מוצר אחד — נמחק מהדף (עם החזרה). דף משותף — יורד רק מהמוצר הזה. שלב של המוצר בלבד — נמחק
  body.querySelectorAll('.pg-x').forEach((btn) => btn.addEventListener('click', () => act(async () => {
    const step = all.find((s) => s.id === btn.dataset.x);
    if (step.own) {
      if (confirm(`למחוק את «${step.name}»?`)) await resetProductStep(product.id, step.id);
      return;
    }
    const index = guide.steps.findIndex((s) => s.id === step.id);
    if (shared > 1 || step.changed.length) { await hideProductStep(product.id, step.id, true); return; }
    await deletePrepStep(guide.id, step.id);
    removed = { guideId: guide.id, step: guide.steps[index], index };
  })));
  document.getElementById('pp-undo')?.addEventListener('click', () => act(async () => {
    const { step, index } = removed;
    await insertPrepStep(guide.id, step, index);
    removed = null;
  }));
  body.querySelector('[data-guide-do="rename"]')?.addEventListener('click', () => {
    openModal({
      title: 'שינוי שם הדף',
      bodyHTML: `<div class="form-group"><label for="pp-name">שם</label><input type="text" id="pp-name" maxlength="60" value="${escapeHtml(guide.name)}" enterkeyhint="done"></div>${shared > 1 ? `<p class="form-hint">השם יתעדכן בכל ${shared} המוצרים של הדף.</p>` : ''}`,
      footerHTML: '<button type="button" class="btn btn-secondary modal-cancel">ביטול</button><button type="button" class="btn btn-primary" id="pp-name-save">שמור</button>',
      onCloseCallback: onDone,
    });
    const input = document.getElementById('pp-name');
    const save = () => act(async () => { await renamePrepGuide(guide.id, input.value); showToast('השם נשמר ✓'); });
    document.querySelector('.modal-cancel').addEventListener('click', again);
    document.getElementById('pp-name-save').addEventListener('click', save);
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); save(); } });
  });
  // העותק כולל את מה ששונה במוצר הזה. אחריו נפתח המוצר שקיבל אותו, כדי לערוך בו את ההבדלים
  body.querySelector('[data-guide-do="copy"]')?.addEventListener('click', () => openCopyGuide(guide, visible, {
    onCopied: (copy, ids) => openProductPrep(ids[0] || product.id, { onDone }),
    onCancel: again,
    onClose: onDone,
  }).catch((err) => showToast(err.message || 'שגיאה')));
  const edit = (step) => openProductStep({ product, guide, shared, visible, step, again, act, onDone });
  body.querySelectorAll('.pg-step-open').forEach((btn) => btn.addEventListener('click', () => edit(all.find((s) => s.id === btn.dataset.id))));
  document.getElementById('pp-add')?.addEventListener('click', () => edit(null));
  const first = stepId && visible.find((s) => s.id === stepId);
  if (first) await edit(first);
}

async function openProductStep({ product, guide, shared, visible, step, again, act, onDone }) {
  const isShared = step && !step.own;
  const alone = shared < 2;
  const at = step ? visible.indexOf(step) : visible.length;
  const own = step?.own;
  const choices = await loadSetupChoices(product.id);
  openModal({
    title: step ? `שלב ${at + 1} · ${product.name}` : `שלב חדש · ${product.name}`,
    bodyHTML: `${prepStepFormHTML(step || {}, choices)}
      ${isShared ? '' : `<div class="form-group"><label for="pp-after">מקום</label><select id="pp-after">
        <option value="first">ראשון</option>${visible.filter((s) => s !== step).map((s, i, list) => `<option value="${escapeHtml(s.id)}"${(own ? visible[at - 1] === s : i === list.length - 1) ? ' selected' : ''}>אחרי «${escapeHtml(s.name)}»</option>`).join('')}</select></div>`}
      <div class="stock-actions">
        ${step?.changed.length ? '<button type="button" class="btn btn-secondary btn-sm" id="pp-reset">↩ חזרה למשותף</button>' : ''}
        ${isShared ? '<button type="button" class="btn btn-danger btn-sm" id="pp-hide">🚫 לא במוצר הזה</button>' : ''}
        ${own ? '<button type="button" class="btn btn-danger btn-sm" id="pp-reset">🗑 מחיקת השלב</button>' : ''}
      </div>`,
    footerHTML: `<button type="button" class="btn btn-secondary modal-cancel">ביטול</button>
      ${own || alone ? '' : `<button type="button" class="btn btn-secondary" data-save="all">לכל ${shared} המוצרים</button>`}
      <button type="button" class="btn btn-primary" data-save="${alone && !own ? 'all' : 'one'}">${alone && !own ? 'שמור' : 'רק למוצר הזה'}</button>`,
    onCloseCallback: onDone,
  });
  bindPrepStepForm(step || {}, choices, true);
  document.querySelector('.modal-cancel').addEventListener('click', again);
  document.querySelectorAll('[data-save]').forEach((btn) => btn.addEventListener('click', () => {
    const raw = readPrepStepForm(step || {});
    const after = document.getElementById('pp-after')?.value;
    act(() => (btn.dataset.save === 'all' ? saveSharedStep(product.id, guide.id, raw, after) : saveProductStep(product.id, raw, after)));
  }));
  document.getElementById('pp-reset')?.addEventListener('click', () => act(() => resetProductStep(product.id, step.id)));
  document.getElementById('pp-hide')?.addEventListener('click', () => act(() => hideProductStep(product.id, step.id, true)));
}
