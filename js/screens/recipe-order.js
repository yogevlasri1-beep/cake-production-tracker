/**
 * סידור מתכונים, קטגוריות וקבוצות בלי גרירה:
 * «סדר» — לוחצים על השורות לפי הסדר הרצוי. «העבר ל…» — בוחרים מקום לפריט אחד.
 * נשמר באותם שדות שהרשימה וספר המתכונים קוראים (sortOrder, categoryId, groupId).
 */
import { db, ValidationError } from '../db.js?v=821';
import { updateRecipeSubCategory } from '../kitchen-db.js?v=821';
import { escapeHtml, showToast } from '../utils.js?v=821';
import { openModal, closeModal } from '../modal.js?v=821';

const real = (row) => Number.isFinite(Number(row?.id)); // «ללא קבוצה» היא רק תצוגה
const TABLES = { recipe: 'recipes', cat: 'recipeCategories', group: 'recipeGroups' };
const PARENT = { recipe: 'categoryId', cat: 'groupId' };

/** מה שנלחץ — ראשון, לפי סדר הלחיצות. כל השאר אחריו, באותו סדר כמו קודם */
export function tapOrder(ids, picks) {
  const picked = picks.filter((id) => ids.includes(id));
  return [...picked, ...ids.filter((id) => !picked.includes(id))];
}

/** after: null = ראשון, אחרת מיד אחרי הפריט הזה */
export function placeAfter(ids, id, after) {
  const rest = ids.filter((x) => x !== id);
  const at = after == null ? 0 : rest.indexOf(after) + 1;
  return [...rest.slice(0, at), id, ...rest.slice(at)];
}

/** רשימות שאפשר לסדר: קטגוריות (לכל קבוצה), מתכונים (לכל קטגוריה) וקבוצות */
export function orderScopes(layout) {
  const groups = layout.groups.filter(real);
  const row = (x) => ({ id: Number(x.id), name: x.name });
  const withCats = groups.map((g) => ({ g, cats: g.categories.filter(real) })).filter((x) => x.cats.length > 1);
  const scopes = withCats.map(({ g, cats }) => ({
    key: `cat:${g.id}`, kind: 'cat', parentId: Number(g.id), label: withCats.length > 1 ? `קטגוריות · ${g.name}` : 'קטגוריות', items: cats.map(row),
  }));
  for (const g of groups) {
    for (const c of g.categories.filter(real)) {
      if (c.recipes.length) scopes.push({ key: `recipe:${c.id}`, kind: 'recipe', parentId: Number(c.id), label: c.name, items: c.recipes.map(row) });
    }
  }
  if (groups.length > 1) scopes.push({ key: 'group', kind: 'group', parentId: null, label: 'קבוצות', items: groups.map(row) });
  return scopes;
}

/** האחרון שנשמר, כדי לבטל. rows: [מזהה, לפני, אחרי] */
let undo = null;

/** שומר סדר חדש. move = פריט שעובר לקטגוריה / קבוצה אחרת. כותב רק מה שהשתנה */
export async function saveOrder(kind, orderedIds, { move = null, parentId = null } = {}) {
  const table = db[TABLES[kind]];
  const field = PARENT[kind];
  const rows = await table.bulkGet(orderedIds);
  if (rows.some((r) => !r)) throw new ValidationError('הרשימה השתנתה בינתיים — נסה שוב');
  const changes = [];
  rows.forEach((r, i) => {
    const before = { sortOrder: r.sortOrder ?? null };
    const after = { sortOrder: i + 1 };
    if (field && r.id === move && Number(r[field]) !== Number(parentId)) {
      before[field] = r[field];
      after[field] = Number(parentId);
    }
    if (before.sortOrder !== after.sortOrder || field in after) changes.push([r.id, before, after]);
  });
  if (!changes.length) return 0;
  await writeRows(kind, changes.map(([id, , after]) => [id, after]));
  undo = { kind, changes };
  return changes.length;
}

async function writeRows(kind, rows) {
  // קטגוריה שעוברת קבוצה: דרך הפונקציה שמעדכנת גם תזרימי חומר לפי שם
  for (const [id, patch] of rows) {
    if (kind === 'cat' && 'groupId' in patch) await updateRecipeSubCategory(id, { groupId: patch.groupId });
  }
  const table = db[TABLES[kind]];
  await db.transaction('rw', table, async () => {
    for (const [id, patch] of rows) await table.update(id, patch);
  });
}

export const canUndoOrder = () => Boolean(undo);

export async function undoOrder() {
  if (!undo) return;
  const { kind, changes } = undo;
  const rows = await db[TABLES[kind]].bulkGet(changes.map(([id]) => id));
  undo = null;
  const same = rows.every((r, i) => r && Object.entries(changes[i][2]).every(([k, v]) => Number(r[k]) === Number(v)));
  if (!same) throw new ValidationError('הסדר השתנה מאז, ולכן אי אפשר לבטל');
  await writeRows(kind, changes.map(([id, before]) => [id, before]));
}

/* ───── מסך «סדר» ───── */

let scopeKey = '';
let picks = [];

export function openOrderAt(key = '') {
  scopeKey = key;
  picks = [];
}

export function renderRecipeOrder(container, { layout, refresh, onDone }) {
  const scopes = orderScopes(layout);
  const scope = scopes.find((s) => s.key === scopeKey) || scopes[0];
  if (scope && scope.key !== scopeKey) openOrderAt(scope.key);
  const ids = scope?.items.map((x) => x.id) || [];
  picks = picks.filter((id) => ids.includes(id));

  container.innerHTML = `
    <div class="card stock-card ro-card">
      <div class="stock-chips ro-scopes">${scopes.map((s) => `<button type="button" class="stock-chip${s === scope ? ' active' : ''}" data-scope="${s.key}">${escapeHtml(s.label)}</button>`).join('')}</div>
      <p class="ro-hint" role="status"></p>
      <div class="ro-list">${(scope?.items || []).map((x) => `
        <div class="ro-row" data-id="${x.id}">
          <button type="button" class="ro-pick"><span class="ro-num"></span><span class="ro-name">${escapeHtml(x.name)}</span></button>
          ${scope.kind === 'group' && ids.length < 2 ? '' : `<button type="button" class="edit-more ro-move" aria-label="העבר את ${escapeHtml(x.name)}">⇄</button>`}
        </div>`).join('')}</div>
      <div class="ro-bar">
        <button type="button" class="btn btn-secondary" id="ro-clear">נקה</button>
        <button type="button" class="btn btn-secondary" id="ro-undo">↩ בטל שמירה</button>
        <button type="button" class="btn btn-primary" id="ro-save"></button>
      </div>
    </div>`;
  const $ = (sel) => container.querySelector(sel);

  const paint = () => {
    container.querySelectorAll('.ro-row').forEach((el) => {
      const n = picks.indexOf(Number(el.dataset.id)) + 1;
      el.classList.toggle('is-picked', n > 0);
      el.querySelector('.ro-num').textContent = n || '';
      el.querySelector('.ro-pick').setAttribute('aria-pressed', String(n > 0));
    });
    $('.ro-hint').textContent = picks.length
      ? 'מה שלא מסומן יישאר אחריהם, באותו סדר.'
      : 'לחץ על השורות לפי הסדר שאתה רוצה: ראשון, שני, שלישי…';
    $('#ro-clear').hidden = !picks.length;
    $('#ro-undo').hidden = Boolean(picks.length) || !canUndoOrder();
    $('#ro-save').textContent = picks.length ? '✓ שמור סדר' : 'סיום';
  };

  const save = async () => {
    if (!picks.length) return;
    const changed = await saveOrder(scope.kind, tapOrder(ids, picks));
    picks = [];
    showToast(changed ? 'הסדר נשמר ✓' : 'זה כבר הסדר');
  };
  const guard = (fn) => async (e) => {
    try { await fn(e); } catch (err) { showToast(err.message || 'השמירה נכשלה'); }
  };

  $('.ro-scopes').addEventListener('click', guard(async (e) => {
    const key = e.target.closest('[data-scope]')?.dataset.scope;
    if (!key || key === scope.key) return;
    await save(); // מעבר לרשימה אחרת לא מאבד את מה שסומן
    openOrderAt(key);
    await refresh();
  }));
  $('.ro-list').addEventListener('click', (e) => {
    const id = Number(e.target.closest('.ro-row')?.dataset.id);
    if (!id) return;
    if (e.target.closest('.ro-move')) {
      openPlaceModal({ layout, kind: scope.kind, id, onDone: () => { picks = []; return refresh(); } });
      return;
    }
    picks = picks.includes(id) ? picks.filter((x) => x !== id) : [...picks, id];
    paint();
  });
  $('#ro-clear').addEventListener('click', () => { picks = []; paint(); });
  $('#ro-undo').addEventListener('click', guard(async () => {
    try { await undoOrder(); showToast('חזר לסדר הקודם ✓'); } finally { await refresh(); }
  }));
  $('#ro-save').addEventListener('click', guard(async (e) => {
    if (!picks.length) { onDone(); return; }
    e.currentTarget.disabled = true; // הגנה מלחיצה כפולה
    try { await save(); } finally { await refresh(); }
  }));
  paint();
}

/* ───── «העבר ל…» ───── */

/** לחיצה אחת על המקום מעבירה וסוגרת. מתכון יכול לעבור גם קטגוריה, וקטגוריה גם קבוצה */
export function openPlaceModal({ layout, kind, id, onDone }) {
  const groups = layout.groups.filter(real);
  const cats = groups.flatMap((g) => g.categories.filter(real).map((c) => ({ ...c, group: g })));
  const homes = kind === 'recipe' ? cats : kind === 'cat' ? groups : [];
  const kids = (home) => (kind === 'recipe' ? home.recipes : kind === 'cat' ? home.categories.filter(real) : groups);
  const from = homes.find((h) => kids(h).some((x) => Number(x.id) === id));
  const item = (kind === 'group' ? groups : kids(from || { recipes: [], categories: [] })).find((x) => Number(x.id) === id);
  if (!item) { showToast('הפריט לא נמצא'); return; }
  let home = from;
  const dupName = (n) => homes.filter((h) => h.name === n).length > 1;

  openModal({
    title: `לאן להעביר את «${item.name}»?`,
    bodyHTML: `
      ${homes.length > 1 ? `<div class="form-group"><label for="ro-home">${kind === 'recipe' ? 'קטגוריה' : 'קבוצת סידור'}</label>
        <select id="ro-home">${homes.map((h) => `<option value="${h.id}"${h === from ? ' selected' : ''}>${escapeHtml(dupName(h.name) && h.group ? `${h.group.name} · ${h.name}` : h.name)}</option>`).join('')}</select></div>` : ''}
      <div class="ro-places" id="ro-places"></div>`,
    footerHTML: '<button type="button" class="btn btn-secondary modal-cancel">סגור</button>',
  });
  document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);
  const box = document.getElementById('ro-places');
  const list = () => (kind === 'group' ? groups : kids(home)).map((x) => ({ id: Number(x.id), name: x.name }));

  const draw = () => {
    const all = list();
    const now = all.findIndex((x) => x.id === id); // המקום הנוכחי לא מוצג כיעד
    const rest = all.filter((x) => x.id !== id);
    const spots = [{ after: '', label: '⤒ ראשון' }];
    if (rest.length > 1) spots.push({ after: rest.at(-1).id, label: '⤓ אחרון' });
    const after = rest.map((x) => ({ after: x.id, label: x.name })).filter((x, i) => rest.length < 2 || i < rest.length - 1);
    const here = now > 0 ? all[now - 1].id : now === 0 ? '' : null;
    const btn = (s) => (s.after === here ? '' : `<button type="button" data-after="${s.after}">${escapeHtml(s.label)}</button>`);
    box.innerHTML = `<div class="ro-ends">${spots.map(btn).join('')}</div>
      ${after.some((s) => s.after !== here) ? `<p class="ro-hint">או אחרי:</p><div class="ro-after">${after.map(btn).join('')}</div>` : ''}`;
  };
  document.getElementById('ro-home')?.addEventListener('change', (e) => {
    home = homes.find((h) => String(h.id) === e.target.value) || home;
    draw();
  });
  let busy = false;
  box.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-after]');
    if (!btn || busy) return;
    busy = true;
    try {
      const all = list();
      if (kind === 'cat' && home !== from && all.some((x) => x.name.trim() === item.name.trim())) {
        throw new ValidationError('יש כבר קטגוריה בשם הזה בקבוצה');
      }
      const ids = placeAfter(all.map((x) => x.id), id, btn.dataset.after === '' ? null : Number(btn.dataset.after));
      await saveOrder(kind, ids, home !== from ? { move: id, parentId: home.id } : {});
      closeModal();
      showToast(home !== from ? `עבר ל«${home.name}» ✓` : 'עבר למקום החדש ✓');
      await onDone();
    } catch (err) {
      busy = false;
      showToast(err.message || 'השמירה נכשלה');
    }
  });
  draw();
}
