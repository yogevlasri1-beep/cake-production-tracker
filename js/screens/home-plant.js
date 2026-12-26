/**
 * «שיפור המפעל» במסך הבית: הוספה מהירה ורשימה קצרה לפי מחלקות.
 * כותב לאותו רישום בדיוק של עמדת «שיפור המפעל» — אין כאן מקום נוסף לנתונים.
 */
import { addDaysISO, escapeHtml, showToast, todayISO } from '../utils.js?v=807';
import {
  LANES, LANE_LABELS, activeItems, addPlantItem, countOpenPlant, departmentTracks, donePlantItems, loadPlant, openPlantByDepartment, peekPlant,
  refreshPlantMenuHint, savePlant, setPlantItemDone,
} from '../plant-db.js?v=807';
import { isCurrentUserReadOnly } from '../auth.js?v=807';
import { lookIcon } from '../look.js?v=807';
import { homeFold } from './home-cards.js?v=807';

const KINDS = [
  ['improve', 'שיפור/תקלה', 'מה לשפר או לתקן'],
  ['maintain', 'תחזוקה', 'מה עושים, למשל ניקוי פילטר'],
  ['invest', 'רכישה/השקעה', 'מה קונים או משנים'],
];
const EVERY = [[1, 'כל יום'], [7, 'כל שבוע'], [30, 'כל חודש'], [90, 'כל 3 חודשים']];

/** מה שהוקלד ועוד לא נשמר — רענון מהענן מצייר את הבית מחדש, וזה לא נמחק */
const EMPTY = { departmentId: '', kind: 'improve', title: '', lane: 'yellow', every: '7', cost: '' };
const DONE_DAYS = 30;
let draft = { ...EMPTY };
let saving = false;

const attr = (value) => escapeHtml(String(value ?? '')).replace(/"/g, '&quot;');
const option = (value, label, selected) => `<option value="${attr(value)}"${String(value) === String(selected) ? ' selected' : ''}>${escapeHtml(label)}</option>`;

function extraField() {
  if (draft.kind === 'maintain') return `<select name="every" aria-label="כל כמה זמן">${EVERY.map(([n, l]) => option(n, l, draft.every)).join('')}</select>`;
  if (draft.kind === 'invest') return `<input name="cost" inputmode="decimal" placeholder="עלות ₪ (לא חובה)" aria-label="עלות משוערת" value="${attr(draft.cost)}">`;
  return `<select name="lane" aria-label="דחיפות">${LANES.map((lane) => option(lane.id, LANE_LABELS[lane.id], draft.lane)).join('')}</select>`;
}

function formHTML(data) {
  const depts = departmentTracks(data.departments).flatMap(([, list]) => list);
  return `
    <form class="home-plant-form" id="home-plant-form">
      <select name="departmentId" aria-label="מחלקה">${option('', 'בלי מחלקה', draft.departmentId)}${depts.map((d) => option(d.id, `${d.number} · ${d.name}`, draft.departmentId)).join('')}</select>
      <select name="kind" aria-label="מה להוסיף">${KINDS.map(([id, label]) => option(id, label, draft.kind)).join('')}</select>
      <input class="home-plant-title" name="title" maxlength="80" autocomplete="off" aria-label="תיאור" placeholder="${KINDS.find(([id]) => id === draft.kind)[2]}" value="${attr(draft.title)}">
      ${extraField()}
      <button type="submit" class="btn btn-primary btn-sm">הוסף</button>
    </form>`;
}

const doneButton = (item, done) => (isCurrentUserReadOnly() ? '' : `
        <button type="button" class="btn btn-secondary btn-sm home-plant-done" data-plant-done="${done ? 1 : 0}" data-kind="${item.kind}" data-id="${attr(item.id)}" aria-label="${done ? 'בוצע' : 'החזר לרשימה'}: ${attr(item.title)}">${done ? '✓ בוצע' : 'החזר'}</button>`);

function doneHTML(items, openKeys) {
  if (!items.length) return '';
  return homeFold('plant-done', openKeys, `<span>✓ בוצעו ב-${DONE_DAYS} הימים האחרונים (${items.length})</span>`, `
    <ul class="home-plant-items is-done">${items.map((item) => `
      <li><span class="home-plant-name">${escapeHtml(item.title)} <small>${item.dept ? `${escapeHtml(item.dept)} · ` : ''}${item.date.slice(8)}.${item.date.slice(5, 7)}</small></span>${doneButton(item, false)}
      </li>`).join('')}</ul>`);
}

function listHTML(groups) {
  if (!groups.length) return '<p class="home-plant-empty">אין כרגע משהו פתוח</p>';
  return groups.map((group) => `
    <div class="home-plant-dept">${escapeHtml(group.label)}</div>
    <ul class="home-plant-items">${group.items.map((item) => `
      <li><button type="button" class="home-plant-open" data-plant-dept="${attr(group.id)}" data-plant-cat="${attr(item.category)}">
        <span class="home-plant-name">${escapeHtml(item.title)}${item.note ? ` <small>${escapeHtml(item.note)}</small>` : ''}</span>
        <span class="home-plant-tag${item.rank === 0 ? ' is-urgent' : ''}">${escapeHtml(item.tag)}</span>
      </button>${doneButton(item, true)}
      </li>`).join('')}</ul>`).join('');
}

export async function homePlantHTML(openKeys) {
  const data = await peekPlant();
  const today = todayISO();
  const groups = openPlantByDepartment(data, today);
  const open = countOpenPlant(groups);
  const { total } = open;
  const urgent = open.urgent.length;
  if (draft.departmentId && !activeItems(data.departments).some((d) => d.id === draft.departmentId)) draft.departmentId = '';
  const status = total ? `${urgent ? `<b>${urgent === 1 ? 'דחוף אחד' : `${urgent} דחופים`}</b> · ` : ''}${total === 1 ? 'פתוח אחד' : `${total} פתוחים`}` : '';
  return `<div class="card home-plant-card">${homeFold('plant', openKeys, `
    <span class="home-plant-head">${lookIcon('tools', '🛠')} שיפור המפעל</span><span class="home-plant-status">${status}</span>`, `${isCurrentUserReadOnly() ? '' : formHTML(data)}${listHTML(groups)}${doneHTML(donePlantItems(data, addDaysISO(today, -DONE_DAYS)), openKeys)}`)}</div>`;
}

/** השדה שבו מקלידים כרגע, כדי להחזיר אליו את הסמן אחרי ציור מחדש */
export function homePlantFocus() {
  const el = document.activeElement;
  return el?.closest?.('#home-plant-form') && el.name ? { name: el.name, at: el.name === 'title' ? el.selectionStart : null } : null;
}

function bindRows(container, rerender) {
  container.querySelectorAll('[data-plant-done]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (saving) return;
      saving = true;
      btn.disabled = true;
      const done = btn.dataset.plantDone === '1';
      try {
        const data = await loadPlant();
        if (setPlantItemDone(data, btn.dataset.kind, btn.dataset.id, done, todayISO(), new Date().toISOString())) await savePlant(data);
        showToast(done ? 'בוצע ✓' : 'חזר לרשימה');
        refreshPlantMenuHint().catch(() => {});
        await rerender();
      } catch (err) {
        console.error(err);
        btn.disabled = false;
        showToast('לא נשמר, נסה שוב');
      } finally {
        saving = false;
      }
    });
  });
  container.querySelectorAll('[data-plant-dept]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const { setPlantView } = await import('./plant.js?v=807');
      setPlantView(btn.dataset.plantDept, btn.dataset.plantCat);
      const { navigateToWorkspace } = await import('../app.js?v=807');
      navigateToWorkspace('plant', 'plant');
    });
  });
}

export function bindHomePlant(container, { rerender, focus = null }) {
  bindRows(container, rerender);
  const form = container.querySelector('#home-plant-form');
  if (!form) return;
  if (focus) {
    const el = form.elements[focus.name];
    el?.focus({ preventScroll: true });
    if (focus.at != null) el?.setSelectionRange(focus.at, focus.at);
  }
  form.addEventListener('input', (e) => {
    if (e.target.name in draft) draft[e.target.name] = e.target.value;
  });
  form.elements.kind.addEventListener('change', () => {
    draft.kind = form.elements.kind.value;
    form.elements.title.placeholder = KINDS.find(([id]) => id === draft.kind)[2];
    (form.elements.lane || form.elements.every || form.elements.cost).outerHTML = extraField();
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (saving) return;
    const title = draft.title.trim();
    if (!title) {
      showToast('חסר תיאור');
      form.elements.title.focus();
      return;
    }
    const { parseCost } = await import('./plant.js?v=807');
    const cost = parseCost(draft.cost);
    if (draft.kind === 'invest' && draft.cost.trim() && cost == null) {
      showToast('עלות לא תקינה');
      return;
    }
    if (saving) return;
    saving = true;
    const kind = draft.kind;
    try {
      const data = await loadPlant();
      const now = new Date().toISOString();
      addPlantItem(data, kind, { ...draft, title, everyDays: Number(draft.every), cost }, now);
      await savePlant(data);
      // המחלקה והסוג נשארים — אפשר להוסיף כמה ברצף
      draft = { ...EMPTY, departmentId: draft.departmentId, kind };
      showToast('נוסף ✓');
      refreshPlantMenuHint().catch(() => {});
      await rerender();
    } catch (err) {
      console.error(err);
      showToast('לא נשמר, נסה שוב');
    } finally {
      saving = false;
    }
  });
}
