/**
 * «הגדרת תזרימים» — רשימה צפופה ומסך עריכה אחד, לתזרימי מוצר ולתזרימי חומר.
 * כאן: המסגרת המשותפת (רשימה, כותרת, שורות מתקפלות) ומסך העריכה של תזרים מוצר.
 * מסך העריכה של תזרים חומר בנוי על אותה מסגרת ב-process-flow-workspace.js.
 */
import {
  addFlowStepToFlow, addGroupPortionPreset, createFlow, db, deleteFlow, deleteFlowStep, deleteGroupPortionPreset,
  flowDeletePlan,
  getAllFlowsOverview, getCandidateProductsForFlow, getFlowCleaningTasks, getFlowPreparations, getFlowStepsForFlow,
  getGroupPortionPresets, getLinkedProductsForFlow, idsEqual, moveFlowOrder, repairLocalChecklistDuplicates,
  setFlowProductLinks, setFlowStepOrderForFlow, updateFlow, updateFlowStep, updateGroupPortionPreset,
} from '../db.js?v=794';
import { requestAutoBackupNow } from '../backup-service.js?v=794';
import { closeModal, openActionsMenu, openModal } from '../modal.js?v=794';
import { canManageFlows, PERMISSION_DENIED_MESSAGE } from '../permissions.js?v=794';
import { getCurrentUserRole } from '../auth.js?v=794';
import { escapeHtml, formatDecimal, showToast } from '../utils.js?v=794';
import { deleteWithUndo } from '../undo-delete.js?v=794';
import { bindFlowChecklistsManage, flowChecklistsManageHTML } from './flow-checklists.js?v=794';

/* ───────── מסגרת משותפת ───────── */

const OPEN_KEY = 'yitzur-pm-open-parts';

/** אילו שורות פתוחות — נשמר כדי שהמסך לא יקפוץ אחרי שמירה */
export function openParts() {
  try {
    return new Set(JSON.parse(sessionStorage.getItem(OPEN_KEY) || '[]'));
  } catch {
    return new Set();
  }
}

export function setPartOpen(key, open) {
  const parts = openParts();
  if (open) parts.add(key); else parts.delete(key);
  try { sessionStorage.setItem(OPEN_KEY, JSON.stringify([...parts].slice(-40))); } catch { /* ignore */ }
}

/** שורה מתקפלת — אותה צורה כמו במסך האצווה */
export function setupPartHTML(key, title, value, body, { open = false, warn = false } = {}) {
  return `
    <details class="run-sec" data-part="${key}"${open || openParts().has(key) ? ' open' : ''}>
      <summary><span class="run-sec-title">${escapeHtml(title)}</span><span class="run-sec-value${warn ? ' is-warn' : ''}">${escapeHtml(value)}</span><span class="flow-run-collapse-chevron" aria-hidden="true"></span></summary>
      <div class="run-sec-body">${body}</div>
    </details>`;
}

export function setupTopHTML(name, sub) {
  return `
    <div class="run-top">
      <button type="button" class="run-icon-btn" data-setup-back aria-label="חזרה לרשימה">→</button>
      <div class="run-top-name"><h2>${escapeHtml(name)}</h2><p>${escapeHtml(sub)}</p></div>
      <button type="button" class="run-icon-btn" data-setup-menu aria-label="עוד פעולות">⋯</button>
    </div>`;
}

/** groups: [{ label, rows: [{ id, name, star, sub, warn }] }] */
export function setupListHTML(groups) {
  const rows = groups.filter((g) => g.rows.length);
  return `
    <div class="fs-bar">
      <input type="search" class="pf-search" data-setup-search placeholder="חיפוש תזרים" aria-label="חיפוש תזרים" autocomplete="off" enterkeyhint="search">
      <button type="button" class="btn btn-primary btn-sm" data-setup-new>＋ תזרים חדש</button>
    </div>
    ${rows.length ? `<table class="stock-table edit-table fs-table"><colgroup><col><col class="fs-col-more"></colgroup><tbody>${rows.map((g, i) => `
      <tr class="recipe-cat-row" data-setup-group="${i}"><td colspan="2">${escapeHtml(g.label)}</td></tr>
      ${g.rows.map((row) => `
      <tr class="edit-row" data-setup-flow="${row.id}" data-group="${i}" data-search="${escapeHtml(`${row.name} ${g.label}`.toLowerCase())}" role="button" tabindex="0">
        <td><span class="stock-name">${escapeHtml(row.name)}${row.star ? ' <span class="fs-star" title="ברירת מחדל">★</span>' : ''}</span><span class="stock-sub${row.warn ? ' pm-warn' : ''}">${escapeHtml(row.sub)}</span></td>
        <td class="edit-col-more"><button type="button" class="edit-more" data-setup-more="${row.id}" aria-label="עוד פעולות · ${escapeHtml(row.name)}">⋯</button></td>
      </tr>`).join('')}`).join('')}</tbody></table>
    <p class="form-hint hidden" data-setup-none>אין תזרים שמתאים לחיפוש.</p>`
    : '<p class="form-hint">אין עדיין תזרימים. לוחצים «＋ תזרים חדש».</p>'}`;
}

export function bindSetupList(container, { onOpen, onMenu, onNew }) {
  const search = container.querySelector('[data-setup-search]');
  const rows = [...container.querySelectorAll('[data-setup-flow]')];
  search?.addEventListener('input', () => {
    const q = search.value.trim().toLowerCase();
    const live = new Set();
    for (const row of rows) {
      const hit = !q || row.dataset.search.includes(q);
      row.classList.toggle('hidden', !hit);
      if (hit) live.add(row.dataset.group);
    }
    container.querySelectorAll('[data-setup-group]').forEach((head) => head.classList.toggle('hidden', !live.has(head.dataset.setupGroup)));
    container.querySelector('[data-setup-none]')?.classList.toggle('hidden', live.size > 0);
  });
  for (const row of rows) {
    row.addEventListener('click', (event) => {
      if (event.target.closest('[data-setup-more]')) onMenu(row.dataset.setupFlow);
      else onOpen(row.dataset.setupFlow);
    });
    row.addEventListener('keydown', (event) => {
      if (event.target !== row || (event.key !== 'Enter' && event.key !== ' ')) return;
      event.preventDefault();
      onOpen(row.dataset.setupFlow);
    });
  }
  container.querySelector('[data-setup-new]')?.addEventListener('click', onNew);
}

/** זוכר אילו שורות נפתחו */
export function bindSetupParts(container) {
  container.querySelectorAll('details[data-part]').forEach((item) => {
    item.addEventListener('toggle', () => setPartOpen(item.dataset.part, item.open));
  });
}

/* ───────── תזרימי מוצר: רשימה ופעולות ───────── */

const countWord = (n, one, many) => (n === 1 ? one : `${n} ${many}`);

/** כמה מוצרים וכמה משימות ניקיון יש לכל תזרים */
export async function productFlowCounts(flows) {
  const cleaning = await db.flowCleaningTasks.toArray();
  const counts = new Map();
  for (const flow of flows) {
    counts.set(Number(flow.id), {
      products: (await getLinkedProductsForFlow(flow.id)).length,
      clean: cleaning.filter((t) => idsEqual(t.flowId, flow.id)).length,
    });
  }
  return counts;
}

export function productFlowRow(flow, counts) {
  const c = counts.get(Number(flow.id)) || { products: 0, clean: 0 };
  return {
    id: flow.id,
    name: flow.name,
    star: !!flow.isDefault,
    warn: !flow.stepCount,
    sub: flow.stepCount
      ? [
        countWord(flow.stepCount, 'שלב אחד', 'שלבים'),
        c.products ? countWord(c.products, 'מוצר אחד', 'מוצרים') : 'בלי מוצרים',
        c.clean ? `${c.clean} ניקיון` : 'בלי ניקיון',
      ].join(' · ')
      : 'אין שלבים — לוחצים ומוסיפים',
  };
}

export function askName(title, value, onSave) {
  openModal({
    title,
    bodyHTML: `<div class="form-group"><label for="fs-name">שם</label><input type="text" id="fs-name" maxlength="60" value="${escapeHtml(value)}" enterkeyhint="done"></div>`,
    footerHTML: '<button type="button" class="btn btn-secondary modal-cancel">ביטול</button><button type="button" class="btn btn-primary" id="fs-name-save">שמור</button>',
  });
  bindModalForm('#fs-name-save', '#fs-name', async () => onSave(document.getElementById('fs-name').value));
}

/** שמירה מחלון: כפתור או Enter, בלי שמירה כפולה, ושגיאה משאירה את החלון פתוח */
export function bindModalForm(saveSel, inputSel, work) {
  document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);
  const btn = document.querySelector(saveSel);
  const run = async () => {
    if (btn.disabled) return;
    btn.disabled = true;
    try {
      await work();
      closeModal();
    } catch (err) {
      btn.disabled = false;
      showToast(err.message || 'שגיאה');
    }
  };
  btn?.addEventListener('click', run);
  document.querySelector(inputSel)?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') { event.preventDefault(); run(); }
  });
}

function deleteFlowQuestion(flow, plan) {
  const lines = [`למחוק את התזרים «${flow.name}»?`];
  if (plan?.moveTo) {
    const n = plan.movingCount;
    lines.push(n === 0 ? `כל המוצרים שלו כבר משויכים לתזרים «${plan.moveTo.name}».`
      : `${n === 1 ? 'מוצר אחד יעבור' : `${n} מוצרים יעברו`} לתזרים «${plan.moveTo.name}».`);
  }
  const runs = plan?.runsCount || 0;
  lines.push(runs === 1 ? 'אצווה אחת שכבר נוצרה נשארת.' : runs ? `${runs} אצוות שכבר נוצרו נשארות.` : 'אצוות שכבר נוצרו נשארות.');
  return lines.join('\n');
}

/** תפריט ⋯ של תזרים מוצר — אותו תפריט מהרשימה וממסך העריכה */
export function openProductFlowMenu(flow, { rerender, openHistory, openDuplicate, onDeleted }) {
  const can = canManageFlows(getCurrentUserRole());
  openActionsMenu(flow.name, [
    ...(can ? [['rename', '✏️ שינוי שם'], ['duplicate', '📋 שכפול']] : []),
    ...(can && !flow.isDefault ? [['default', '★ ברירת מחדל']] : []),
    ...(can ? [['up', '▲ הזזה למעלה'], ['down', '▼ הזזה למטה']] : []),
    ['history', '🕘 היסטוריית אצוות'],
    ...(can ? [['delete', '🗑 מחיקת התזרים', true]] : []),
  ], async (act) => {
    if (act === 'history') { openHistory(flow); return; }
    if (act === 'duplicate') { openDuplicate(flow); return; }
    if (act === 'rename') {
      askName('שינוי שם תזרים', flow.name, async (name) => {
        await updateFlow(flow.id, { name });
        showToast('השם עודכן ✓');
        rerender();
      });
      return;
    }
    if (act === 'default') {
      await updateFlow(flow.id, { isDefault: true });
      showToast('הוגדר כברירת מחדל ✓');
    } else if (act === 'up' || act === 'down') {
      const moved = await moveFlowOrder(flow.id, act === 'up' ? -1 : 1);
      if (!moved) { showToast(act === 'up' ? 'כבר ראשון' : 'כבר אחרון'); return; }
      showToast('הסדר עודכן ✓');
    } else if (act === 'delete') {
      if (!confirm(deleteFlowQuestion(flow, await flowDeletePlan(flow.id)))) return;
      await deleteFlow(flow.id);
      showToast('התזרים נמחק');
      onDeleted?.();
    }
    rerender();
  });
}

export function openNewProductFlow({ groups, categories, onCreated }) {
  if (!canManageFlows(getCurrentUserRole())) { showToast(PERMISSION_DENIED_MESSAGE); return; }
  const inGroup = (g) => categories.filter((c) => idsEqual(c.groupId, g.id));
  openModal({
    title: 'תזרים חדש',
    bodyHTML: `
      <div class="form-group"><label for="fs-new-name">שם התזרים</label><input type="text" id="fs-new-name" maxlength="60" placeholder="לדוגמה: עוגות אישיות" enterkeyhint="done"></div>
      <div class="form-group"><label for="fs-new-target">קטגוריה</label>
        <select id="fs-new-target">
          <option value="">בחירה…</option>
          ${groups.map((g) => `<optgroup label="${escapeHtml(g.name)}">
            <option value="g:${g.id}">${escapeHtml(g.name)} — הכל</option>
            ${inGroup(g).map((c) => `<option value="c:${c.id}">${escapeHtml(c.name)}</option>`).join('')}
          </optgroup>`).join('')}
        </select></div>
      <label class="fs-check"><input type="checkbox" id="fs-new-defaults"><span>להתחיל עם 7 שלבים מוכנים (שקילה, אפייה, אריזה…)</span></label>`,
    footerHTML: '<button type="button" class="btn btn-secondary modal-cancel">ביטול</button><button type="button" class="btn btn-primary" id="fs-new-save">צור</button>',
  });
  bindModalForm('#fs-new-save', '#fs-new-name', async () => {
    const name = document.getElementById('fs-new-name').value.trim();
    const [kind, rawId] = document.getElementById('fs-new-target').value.split(':');
    if (!name) throw new Error('רשמו שם לתזרים');
    if (!rawId) throw new Error('בחרו קטגוריה');
    const list = kind === 'g' ? groups : categories;
    const { id } = list.find((row) => String(row.id) === rawId);
    const flowId = await createFlow({
      categoryId: kind === 'c' ? id : null,
      categoryGroupId: kind === 'g' ? id : null,
      name,
      withDefaults: document.getElementById('fs-new-defaults').checked,
    });
    showToast('התזרים נוצר ✓');
    onCreated(flowId);
  });
}

/* ───────── תזרים מוצר: מסך העריכה ───────── */

/** השלב האחרון שנמחק — אפשר להחזיר בלחיצה (במקום לשאול «בטוח?» על כל מחיקה) */
let removedStep = null;
let focusNewStep = false;

const portionSettings = (step) => ({
  tracksPortions: !!step.tracksPortions, portionUnit: step.portionUnit, portionSize: step.portionSize,
});

function stepsHTML(flowId, steps) {
  const undo = removedStep && idsEqual(removedStep.flowId, flowId)
    ? `<div class="fs-undo"><span>נמחק «${escapeHtml(removedStep.step.name)}»</span><button type="button" class="btn btn-secondary btn-sm" id="fs-undo">↩ החזרה</button></div>` : '';
  return `
    ${undo}
    ${steps.length ? `<ol class="fs-steps">${steps.map((step, i) => `
      <li class="fs-step" data-step-id="${step.id}">
        <span class="fs-step-num">${i + 1}</span>
        <button type="button" class="fs-step-open"><span>${escapeHtml(step.name)}</span>${step.tracksPortions ? '<em class="fs-chip">מנות</em>' : ''}</button>
        <span class="fs-step-drag product-drag-handle" role="button" tabindex="0" aria-label="גרירה לשינוי סדר · ${escapeHtml(step.name)}">⠿</span>
      </li>`).join('')}</ol>` : '<p class="form-hint">אין שלבים. מוסיפים את הראשון כאן למטה.</p>'}
    <div class="fs-add">
      <input type="text" id="fs-new-step" maxlength="80" placeholder="שלב חדש" aria-label="שלב חדש" autocomplete="off" enterkeyhint="done">
      <button type="button" class="btn btn-primary btn-sm" id="fs-add-step">＋ הוסף</button>
    </div>`;
}

function productsHTML(products, linked) {
  if (!products.length) return '<p class="form-hint">אין מוצרים בקטגוריה הזו.</p>';
  return `<div class="fs-checks">${products.map((p) => `
    <label class="fs-check"><input type="checkbox" class="fs-product" value="${p.id}"${linked.has(Number(p.id)) ? ' checked' : ''}><span>${escapeHtml(p.name)}</span></label>`).join('')}</div>`;
}

function presetsHTML(presets) {
  const rows = presets.map((p) => {
    const from = p.sourceRecipeId ? 'ממתכון' : p.sourceRawMaterialId ? 'מספק' : '';
    const sub = [from, p.extra].filter(Boolean).join(' · ');
    return `
      <tr${from ? '' : ` class="edit-row" data-preset="${p.id}" role="button" tabindex="0"`}>
        <td><span class="stock-name">${escapeHtml(p.name)}</span>${sub ? `<span class="stock-sub">${escapeHtml(sub)}</span>` : ''}</td>
        <td class="fs-kg">${formatDecimal(p.weight)} ק״ג</td>
        <td class="edit-col-more">${p.sourceRecipeId ? `<button type="button" class="edit-more portion-ingredients-btn" data-id="${p.id}" aria-label="חומרי גלם ומספרי מנה · ${escapeHtml(p.name)}">📋</button>` : ''}</td>
      </tr>`;
  }).join('');
  return `
    <p class="form-hint">מנות ממתכון או מספק משתנות שם. מנה שהוספתם כאן — לוחצים עליה.</p>
    ${rows ? `<table class="stock-table edit-table fs-table"><tbody>${rows}</tbody></table>` : '<p class="form-hint">אין עדיין מנות.</p>'}
    <button type="button" class="btn btn-secondary btn-sm" id="fs-add-preset" style="margin-top:8px">＋ מנה חדשה</button>`;
}

function openPresetForm(groupId, preset, rerender) {
  openModal({
    title: preset ? 'עריכת מנה' : 'מנה חדשה',
    bodyHTML: `
      <div class="form-group"><label for="fs-p-name">שם</label><input type="text" id="fs-p-name" value="${escapeHtml(preset?.name || '')}" placeholder="לדוגמה: פרוסת עוגה"></div>
      <div class="form-group"><label for="fs-p-weight">משקל (ק״ג)</label><input type="number" id="fs-p-weight" min="0.001" step="0.001" inputmode="decimal" value="${preset?.weight ?? ''}"></div>
      <div class="form-group"><label for="fs-p-extra">תוספת (רשות)</label><input type="text" id="fs-p-extra" value="${escapeHtml(preset?.extra || '')}" placeholder="קרם, פירות"></div>
      ${preset ? '<button type="button" class="btn btn-danger btn-sm" id="fs-p-delete">🗑 מחיקת המנה</button>' : ''}`,
    footerHTML: '<button type="button" class="btn btn-secondary modal-cancel">ביטול</button><button type="button" class="btn btn-primary" id="fs-p-save">שמור</button>',
  });
  bindModalForm('#fs-p-save', '#fs-p-weight', async () => {
    const fields = {
      name: document.getElementById('fs-p-name').value,
      weight: document.getElementById('fs-p-weight').value,
      extra: document.getElementById('fs-p-extra').value,
    };
    await (preset ? updateGroupPortionPreset(preset.id, fields) : addGroupPortionPreset(groupId, fields));
    showToast('המנה נשמרה ✓');
    rerender();
  });
  document.getElementById('fs-p-delete')?.addEventListener('click', () => {
    closeModal();
    deleteWithUndo({
      text: preset.name,
      row: `tr[data-preset="${preset.id}"]`,
      commit: () => deleteGroupPortionPreset(preset.id),
      refresh: rerender,
    });
  });
}

function openStepForm(flowId, step, index, rerender) {
  openModal({
    title: `שלב ${index + 1}`,
    bodyHTML: `
      <div class="form-group"><label for="fs-step-name">שם השלב</label><input type="text" id="fs-step-name" maxlength="80" value="${escapeHtml(step.name)}" enterkeyhint="done"></div>
      <label class="fs-check"><input type="checkbox" id="fs-step-portions"${step.tracksPortions ? ' checked' : ''}><span>רושמים מנות בשלב הזה</span></label>
      <button type="button" class="btn btn-danger btn-sm" id="fs-step-delete" style="margin-top:12px">🗑 מחיקת השלב</button>`,
    footerHTML: '<button type="button" class="btn btn-secondary modal-cancel">ביטול</button><button type="button" class="btn btn-primary" id="fs-step-save">שמור</button>',
  });
  bindModalForm('#fs-step-save', '#fs-step-name', async () => {
    await updateFlowStep(step.id, {
      name: document.getElementById('fs-step-name').value,
      tracksPortions: document.getElementById('fs-step-portions').checked,
    });
    showToast('השלב נשמר ✓');
    rerender();
  });
  document.getElementById('fs-step-delete')?.addEventListener('click', async (event) => {
    event.currentTarget.disabled = true;
    try {
      await deleteFlowStep(step.id);
      removedStep = { flowId, step, index };
      closeModal();
      rerender();
    } catch (err) {
      showToast(err.message || 'שגיאה');
    }
  });
}

/** toId — שלבי תזרים מזוהים במספר, שלבי דף הוראות בטקסט */
export function bindStepDrag(list, onOrder, toId = Number) {
  let drag = null;
  const ids = () => [...list.querySelectorAll('.fs-step')].map((el) => toId(el.dataset.stepId));
  const save = (before) => {
    const after = ids();
    if (after.join() !== before.join()) onOrder(after);
  };
  list.addEventListener('pointerdown', (event) => {
    const handle = event.target.closest('.fs-step-drag');
    if (!handle || drag) return;
    event.preventDefault();
    const item = handle.closest('.fs-step');
    drag = { item, id: event.pointerId, before: ids() };
    try { handle.setPointerCapture(event.pointerId); } catch { /* ignore */ }
    item.classList.add('is-dragging');
    const move = (ev) => {
      if (!drag || ev.pointerId !== drag.id) return;
      ev.preventDefault();
      const next = [...list.querySelectorAll('.fs-step')].filter((el) => el !== item)
        .find((el) => { const r = el.getBoundingClientRect(); return ev.clientY < r.top + r.height / 2; });
      list.insertBefore(item, next || null);
    };
    const stop = (ev) => {
      if (!drag || ev.pointerId !== drag.id) return;
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', stop);
      document.removeEventListener('pointercancel', stop);
      item.classList.remove('is-dragging');
      const { before } = drag;
      drag = null;
      save(before);
    };
    document.addEventListener('pointermove', move, { passive: false });
    document.addEventListener('pointerup', stop);
    document.addEventListener('pointercancel', stop);
  });
  // מקלדת: חץ למעלה / למטה על הידית
  list.addEventListener('keydown', (event) => {
    const item = event.target.closest('.fs-step-drag')?.closest('.fs-step');
    if (!item || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return;
    event.preventDefault();
    const before = ids();
    const other = event.key === 'ArrowUp' ? item.previousElementSibling : item.nextElementSibling;
    if (!other) return;
    if (event.key === 'ArrowUp') other.before(item); else other.after(item);
    save(before);
  });
}

async function repairChecklistsOnce(container) {
  if (container.dataset.checklistRepairDone) return;
  container.dataset.checklistRepairDone = '1';
  try {
    await repairLocalChecklistDuplicates();
  } catch (err) {
    console.warn('checklist repair failed', err);
  }
}

/**
 * מסך אחד לתזרים מוצר. מחזיר false אם התזרים לא קיים (חוזרים לרשימה).
 * deps: { rerender, back, isStale, openHistory, openDuplicate, wireIngredients }
 */
export async function renderProductFlowEdit(container, flowId, deps) {
  const flow = (await getAllFlowsOverview()).find((f) => idsEqual(f.id, flowId));
  if (!flow) return false;
  await repairChecklistsOnce(container);
  const groupId = flow.groupId || flow.categoryGroupId || null;
  const [steps, preps, cleans, linkedRows, candidates, presets] = await Promise.all([
    getFlowStepsForFlow(flow.id),
    getFlowPreparations(flow.id, { pruneDuplicates: true }),
    getFlowCleaningTasks(flow.id),
    getLinkedProductsForFlow(flow.id),
    getCandidateProductsForFlow(flow.id),
    groupId ? getGroupPortionPresets(groupId) : [],
  ]);
  const linked = new Set(linkedRows.map((row) => Number(row.product.id)));
  const listed = new Set(candidates.map((p) => Number(p.id)));
  const products = [...candidates, ...linkedRows.map((row) => row.product).filter((p) => !listed.has(Number(p.id)))];
  const [prepHTML, cleanHTML] = await Promise.all(['prep', 'clean'].map((kind) => flowChecklistsManageHTML(flow.id, { kinds: [kind] })));
  if (deps.isStale?.()) return true;

  const key = (name) => `${name}-${flow.id}`;
  const productsText = (n) => (n ? `${n} מתוך ${products.length}` : 'לא נבחרו');
  container.innerHTML = `
    <div class="fs-edit">
      ${setupTopHTML(flow.name, [flow.targetLabel || flow.groupName, flow.isDefault ? 'ברירת מחדל' : ''].filter(Boolean).join(' · '))}
      <div class="run-secs">
        ${setupPartHTML(key('psteps'), 'שלבים', String(steps.length || 'אין'), stepsHTML(flow.id, steps), { open: true, warn: !steps.length })}
        ${setupPartHTML(key('products'), 'מוצרים בתזרים', productsText(linked.size), productsHTML(products, linked))}
        ${setupPartHTML(key('prep'), 'הכנות', preps.length ? String(preps.length) : 'אין', `<div data-checks="prep">${prepHTML}</div>`)}
        ${setupPartHTML(key('clean'), 'ניקיון', cleans.length ? String(cleans.length) : 'אין', `<div data-checks="clean">${cleanHTML}</div>`)}
        ${groupId ? setupPartHTML(key('presets'), 'מנות מוכנות', `כל ${flow.groupName || 'הקטגוריה'} · ${presets.length}`, presetsHTML(presets)) : ''}
      </div>
    </div>`;

  const { rerender } = deps;
  bindSetupParts(container);
  container.querySelector('[data-setup-back]').addEventListener('click', () => { removedStep = null; deps.back(); });
  container.querySelector('[data-setup-menu]').addEventListener('click', () => openProductFlowMenu(flow, { ...deps, onDeleted: deps.back }));

  const addInput = container.querySelector('#fs-new-step');
  const addButton = container.querySelector('#fs-add-step');
  const addStep = async () => {
    const name = addInput.value.trim();
    if (!name) { showToast('רשמו שם לשלב'); return; }
    if (addButton.disabled) return;
    addButton.disabled = true;
    try {
      await addFlowStepToFlow(flow.id, name);
      removedStep = null;
      focusNewStep = true;
      rerender();
    } catch (err) {
      addButton.disabled = false;
      showToast(err.message || 'שגיאה');
    }
  };
  addButton.addEventListener('click', addStep);
  addInput.addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); addStep(); } });
  if (focusNewStep) {
    focusNewStep = false;
    addInput.focus();
  }

  container.querySelectorAll('.fs-step-open').forEach((btn, i) => {
    btn.addEventListener('click', () => openStepForm(flow.id, steps[i], i, rerender));
  });
  const list = container.querySelector('.fs-steps');
  if (list) {
    bindStepDrag(list, async (ids) => {
      try {
        await setFlowStepOrderForFlow(flow.id, ids);
      } catch (err) {
        showToast(err.message || 'הסדר לא נשמר');
      }
      rerender();
    });
  }
  container.querySelector('#fs-undo')?.addEventListener('click', async (event) => {
    event.currentTarget.disabled = true;
    const { step, index } = removedStep;
    removedStep = null;
    const id = await addFlowStepToFlow(flow.id, step.name, portionSettings(step));
    const ids = steps.map((s) => s.id);
    ids.splice(index, 0, id);
    await setFlowStepOrderForFlow(flow.id, ids);
    rerender();
  });

  // סימון מוצר נשמר מיד — אין כפתור «שמור»
  let saving = Promise.resolve();
  container.querySelectorAll('.fs-product').forEach((box) => box.addEventListener('change', () => {
    const ids = [...container.querySelectorAll('.fs-product:checked')].map((el) => Number(el.value));
    box.closest('details').querySelector('.run-sec-value').textContent = productsText(ids.length);
    saving = saving.then(() => setFlowProductLinks(flow.id, ids))
      .then(() => { requestAutoBackupNow().catch(() => {}); })
      .catch((err) => { box.checked = !box.checked; showToast(err.message || 'לא נשמר'); });
  }));

  container.querySelectorAll('[data-checks]').forEach((host) => {
    bindFlowChecklistsManage(host, flow.id, {
      kinds: [host.dataset.checks],
      onChange: (n) => { host.closest('details').querySelector('.run-sec-value').textContent = n ? String(n) : 'אין'; },
    });
  });

  container.querySelector('#fs-add-preset')?.addEventListener('click', () => openPresetForm(groupId, null, rerender));
  container.querySelectorAll('[data-preset]').forEach((row) => {
    const open = () => openPresetForm(groupId, presets.find((p) => String(p.id) === row.dataset.preset), rerender);
    row.addEventListener('click', open);
    row.addEventListener('keydown', (event) => { if (event.key === 'Enter') open(); });
  });
  deps.wireIngredients?.(container);
  return true;
}
