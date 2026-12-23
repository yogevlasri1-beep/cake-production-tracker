/** 📋 הוראות הכנה, בתוך עמדת המוצרים: רשימת הדפים, ועריכת דף — שלבים ומוצרים משויכים. */
import { getAllFlowsOverview, getProductsCatalogLayout } from '../db.js?v=776';
import { getProductionMachines } from '../kitchen-db.js?v=776';
import { closeModal, openActionsMenu, openModal } from '../modal.js?v=776';
import {
  assignPrepGuide, createPrepGuide, deletePrepGuide, deletePrepStep, hideProductStep, insertPrepStep, loadPrepGuides, loadProductPrep,
  orderPrepSteps, prepStepParams, renamePrepGuide, resetProductStep, savePrepStep, saveProductStep, saveSharedStep, stepsFromFlow,
} from '../prep-guides.js?v=776';
import { escapeHtml, showToast } from '../utils.js?v=776';
import { askName, bindModalForm, bindSetupParts, bindStepDrag, setupPartHTML, setupTopHTML } from './flow-setup.js?v=776';

let openId = '';
let removed = null; // { guideId, step, index } — להחזרה
let focusNew = false;

export function resetPrepGuides(id = '') {
  openId = id;
  removed = null;
}

const count = (n, one, many, none) => (n === 0 ? none : n === 1 ? one : `${n} ${many}`);
const productsText = (n) => count(n, 'מוצר אחד', 'מוצרים', 'בלי מוצרים');

/** שורה ברשימת השלבים: שם, חום וזמן, ומתחת הפירוט */
function prepStepOpenHTML(step, mark = '') {
  const params = prepStepParams(step);
  return `<button type="button" class="fs-step-open pg-step-open"><span><b>${escapeHtml(step.name)}</b>${mark}${params ? ` <span class="pg-params">${escapeHtml(params)}</span>` : ''}${step.detail ? `<small>${escapeHtml(step.detail)}</small>` : ''}</span></button>`;
}

/** שדות השלב. אותו טופס לדף המשותף ולמוצר */
async function prepStepFormHTML(step) {
  const machines = await getProductionMachines();
  const known = machines.some((m) => m.name === step.machineName);
  return `
    <div class="form-group"><label for="pg-name">שם השלב</label><input type="text" id="pg-name" maxlength="80" value="${escapeHtml(step.name || '')}" enterkeyhint="done"></div>
    <div class="pg-form-row">
      <div class="form-group"><label for="pg-temp">חום (°)</label><input type="number" id="pg-temp" inputmode="decimal" min="0" max="300" step="any" value="${step.tempC ?? ''}"></div>
      <div class="form-group"><label for="pg-min">זמן (דקות)</label><input type="number" id="pg-min" inputmode="decimal" min="0" max="2880" step="any" value="${step.minutes ?? ''}"></div>
    </div>
    <div class="form-group"><label for="pg-detail">מה עושים (רשות)</label><textarea id="pg-detail" rows="3" maxlength="500" placeholder="לדוגמה: 70 גרם לתבנית">${escapeHtml(step.detail || '')}</textarea></div>
    ${machines.length || step.machineName ? `<div class="form-group"><label for="pg-machine">מכונה (רשות)</label><select id="pg-machine"><option value="">בלי מכונה</option>
      ${step.machineName && !known ? `<option selected>${escapeHtml(step.machineName)}</option>` : ''}
      ${machines.map((m) => `<option${m.name === step.machineName ? ' selected' : ''}>${escapeHtml(m.name)}</option>`).join('')}</select></div>` : ''}`;
}

function readPrepStepForm(step) {
  const val = (id) => document.getElementById(id)?.value ?? '';
  return { id: step.id, name: val('pg-name'), detail: val('pg-detail'), minutes: val('pg-min'), tempC: val('pg-temp'), machineName: val('pg-machine') };
}

async function openStepForm(guide, step, index, rerender) {
  openModal({
    title: `שלב ${index + 1}`,
    bodyHTML: `${await prepStepFormHTML(step)}<button type="button" class="btn btn-danger btn-sm" id="pg-delete">🗑 מחיקת השלב</button>`,
    footerHTML: '<button type="button" class="btn btn-secondary modal-cancel">ביטול</button><button type="button" class="btn btn-primary" id="pg-save">שמור</button>',
  });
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

function openGuideMenu(guide, rerender) {
  openActionsMenu(guide.name, [['rename', '✏️ שינוי שם'], ['copy', '📋 שכפול'], ['delete', '🗑 מחיקת הדף', true]], async (act) => {
    if (act === 'rename') {
      askName('שינוי שם הדף', guide.name, async (name) => { await renamePrepGuide(guide.id, name); rerender(); });
      return;
    }
    if (act === 'copy') {
      askName('שכפול דף הוראות', `${guide.name} (עותק)`, async (name) => { openId = (await createPrepGuide(name, guide.steps)).id; rerender(); });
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
    <button type="button" class="btn btn-primary" id="pg-new">＋ דף הוראות חדש</button>`;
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

export async function renderPrepGuides(container, { rerender, onExit }) {
  const [guides, layout] = await Promise.all([loadPrepGuides(), getProductsCatalogLayout()]);
  const cats = [...layout.groups.flatMap((g) => g.categories), ...layout.ungrouped]
    .map((c) => ({ ...c, products: (c.products || []).filter((p) => p.active !== false) })).filter((c) => c.products.length);
  const products = cats.flatMap((c) => c.products);
  const guide = guides.find((g) => g.id === openId);
  const same = container.querySelector('.pg-station')?.dataset.guide === (guide?.id || '');
  const top = same ? container.scrollTop : 0;

  if (!guide) {
    openId = '';
    container.innerHTML = `<div class="card stock-card products-station pg-station" data-guide="">${listHTML(guides, products)}</div>`;
    container.scrollTop = top;
    container.querySelector('[data-setup-back]').addEventListener('click', onExit);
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
  const mine = products.filter((p) => p.prepGuideId === guide.id).length;
  const undo = removed?.guideId === guide.id
    ? `<div class="fs-undo"><span>נמחק «${escapeHtml(removed.step.name)}»</span><button type="button" class="btn btn-secondary btn-sm" id="pg-undo">↩ החזרה</button></div>` : '';
  container.innerHTML = `
    <div class="card stock-card products-station pg-station fs-edit" data-guide="${escapeHtml(guide.id)}">
      ${setupTopHTML(guide.name, 'שינוי כאן מתעדכן בכל המוצרים שלו')}
      <div class="run-secs">
        ${setupPartHTML(`pg-steps-${guide.id}`, 'שלבים', String(steps.length || 'אין'), `${undo}
          ${steps.length ? `<ol class="fs-steps">${steps.map((s, i) => `
            <li class="fs-step" data-step-id="${escapeHtml(s.id)}"><span class="fs-step-num">${i + 1}</span>${prepStepOpenHTML(s)}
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
  container.querySelectorAll('.pg-product').forEach((box) => box.addEventListener('change', () => assign([box], box.checked)));
  const search = container.querySelector('#pg-search');
  search.addEventListener('input', () => {
    const q = search.value.trim().toLowerCase();
    container.querySelectorAll('.pg-cat').forEach((cat) => {
      const rows = [...cat.querySelectorAll('.fs-check')];
      rows.forEach((row) => row.classList.toggle('hidden', !!q && !row.dataset.name.includes(q)));
      cat.classList.toggle('hidden', rows.every((row) => row.classList.contains('hidden')));
    });
  });
  container.querySelectorAll('.pg-cat').forEach((cat) => {
    const visible = () => [...cat.querySelectorAll('.fs-check:not(.hidden) .pg-product')];
    const btn = cat.querySelector('.pg-cat-all');
    const allOn = visible().every((b) => b.checked);
    if (allOn) btn.textContent = 'נקה';
    btn.addEventListener('click', () => {
      const boxes = visible().filter((b) => b.checked === allOn);
      if (boxes.length) assign(boxes, !allOn);
    });
  });
}

/* ───────── הוראות של מוצר אחד ───────── */

const diffMark = (s) => (s.changed.length || s.own ? `<span class="prep-diff" title="${s.own ? 'רק במוצר הזה' : 'שונה מהדף המשותף'}"> ●</span>` : '');
const productStepHTML = (s) => prepStepOpenHTML(s, diffMark(s)).replace('pg-step-open"', `pg-step-open" data-id="${escapeHtml(s.id)}"`);

/** תוכן הסעיף «הוראות הכנה» בפרופיל המוצר. העריכה עצמה בחלון openProductPrep, מקום אחד */
export function profilePrepHTML({ guide, steps, shared }) {
  if (!guide) return '<p class="form-hint">מילוי, אפייה, קירור: מה עושים במוצר הזה.</p><button type="button" class="btn btn-primary btn-sm" data-prep-edit>＋ הוסף הוראות</button>';
  return `
    <p class="form-hint">דף «${escapeHtml(guide.name)}» · ${productsText(shared)}. לחיצה על שלב פותחת אותו לעריכה.</p>
    <ol class="fs-steps">${steps.map((s, i) => `<li class="fs-step"><span class="fs-step-num">${i + 1}</span>${productStepHTML(s)}</li>`).join('')}</ol>
    <button type="button" class="btn btn-secondary btn-sm" data-prep-edit>✏️ עריכה, הוספה והחלפת דף</button>`;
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
  const [{ product, guide, all, shared }, guides] = await Promise.all([loadProductPrep(productId), loadPrepGuides()]);
  const visible = all.filter((s) => !s.hidden);
  openModal({
    title: `הוראות הכנה · ${product.name}`,
    bodyHTML: `
      <div class="form-group"><label for="pp-guide">דף הוראות${guide ? ` · ${productsText(shared)}` : ''}</label>
        <select id="pp-guide"><option value="">${guide ? 'בלי הוראות' : 'בחר דף…'}</option>
          ${guides.map((g) => `<option value="${escapeHtml(g.id)}"${g.id === guide?.id ? ' selected' : ''}>${escapeHtml(g.name)}</option>`).join('')}
          ${guide ? '' : '<option value="__new__">＋ דף חדש למוצר הזה</option>'}</select></div>
      ${guide ? `<ol class="fs-steps">${all.map((s) => `
        <li class="fs-step${s.hidden ? ' pp-hidden' : ''}"><span class="fs-step-num">${s.hidden ? '–' : visible.indexOf(s) + 1}</span>
          ${s.hidden
    ? `<span class="fs-step-open"><s>${escapeHtml(s.name)}</s></span><button type="button" class="btn btn-secondary btn-sm pp-show" data-id="${escapeHtml(s.id)}">↩ החזרה</button>`
    : productStepHTML(s)}</li>`).join('')}</ol>
      ${all.some((s) => s.changed.length || s.own) ? '<p class="form-hint"><span class="prep-diff">●</span> שונה במוצר הזה</p>' : ''}
      <button type="button" class="btn btn-secondary btn-sm" id="pp-add">＋ שלב</button>` : '<p class="form-hint">אפשר לבחור דף שכבר כתבתם, ואז לשנות רק את מה ששונה במוצר הזה.</p>'}`,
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
  openModal({
    title: step ? `שלב ${at + 1} · ${product.name}` : `שלב חדש · ${product.name}`,
    bodyHTML: `${await prepStepFormHTML(step || {})}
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
  document.querySelector('.modal-cancel').addEventListener('click', again);
  document.querySelectorAll('[data-save]').forEach((btn) => btn.addEventListener('click', () => {
    const raw = readPrepStepForm(step || {});
    const after = document.getElementById('pp-after')?.value;
    act(() => (btn.dataset.save === 'all' ? saveSharedStep(product.id, guide.id, raw, after) : saveProductStep(product.id, raw, after)));
  }));
  document.getElementById('pp-reset')?.addEventListener('click', () => act(() => resetProductStep(product.id, step.id)));
  document.getElementById('pp-hide')?.addEventListener('click', () => act(() => hideProductStep(product.id, step.id, true)));
}
