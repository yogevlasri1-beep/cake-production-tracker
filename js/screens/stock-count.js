/** עמדת «ספירת מלאי»: רישום ידני לסוף שנה + אקסל. הלוגיקה ב-js/stock-count.js. */
import { db } from '../db.js?v=820';
import { escapeAttr, escapeHtml, formatDate, formatDecimal, formatMoney, showToast, todayISO } from '../utils.js?v=820';
import { closeModal, openActionsMenu, openModal } from '../modal.js?v=820';
import { requestAutoBackupNow } from '../backup-service.js?v=820';
import { isCurrentUserReadOnly } from '../auth.js?v=820';
import { toastAfterDownload } from '../download.js?v=820';
import {
  COUNT_PLACES, COUNT_SECTIONS, closeStockCount, countTotals, countValue, createStockCount, deleteStockCount, getStockCount,
  groupRowsByCat, isCountSettingKey, listStockCounts, loadCountRows, parseCountInput, removeCustomItem, renameStockCount,
  reopenStockCount, rowsWithoutValue, saveCountItem, saveCustomItem,
} from '../stock-count.js?v=820';
import {
  EXPORT_COLUMNS, catKey, columnSetOf, exportStockCount, loadExportPrefs, rowsForExport, saveExportPrefs,
} from '../stock-count-export.js?v=820';

const SAVE_DELAY_MS = 600;
const state = { el: null, head: null, rows: [], section: 'products', open: new Set(), details: new Set(), search: '', hooks: [], pending: new Map(), reload: null };

export const stockCountMeta = () => ({ title: 'ספירת מלאי', subtitle: state.head ? state.head.name : 'רישום ואקסל לסוף שנה' });

const locked = () => state.head?.status !== 'open' || isCurrentUserReadOnly();
const low = (s) => String(s || '').toLocaleLowerCase('he');
const rowOf = (ref) => state.rows.find((r) => r.ref === ref);
const setSubtitle = () => { const el = document.getElementById('page-subtitle'); if (el) el.textContent = stockCountMeta().subtitle; };

// ── שורה ──
const totalText = (r) => (r.missingSize ? (r.packLabel === 'אריזות' ? 'חסר משקל' : 'חסר כמות') : r.total != null ? `${formatDecimal(r.total)} ${r.unit}` : '');
function sizeText(r) {
  if (!r.packLabel) return '';
  if (r.size) return `${formatDecimal(r.size)} ${r.unit} ב${r.packLabel === 'קרטונים' ? 'קרטון' : r.packLabel === 'חבילות' ? 'חבילה' : 'אריזה'}`;
  return r.packLabel === 'קרטונים' ? 'לא רשום כמה בקרטון' : 'לא רשום משקל אריזה';
}

function fieldHtml(r, key, label) {
  const value = r.item?.[key] || '';
  return `<input type="text" inputmode="decimal" enterkeyhint="next" autocomplete="off" class="sc-in" dir="ltr" data-key="${key}" value="${escapeAttr(value)}" placeholder="${escapeAttr(label)}" aria-label="${escapeAttr(`${r.name}: ${label}`)}">`;
}

function detailHtml(r) {
  const off = locked() ? 'disabled' : '';
  const place = r.item?.place || '';
  return `
    <div class="sc-detail">
      <p class="sc-full">${escapeHtml(r.name)}${r.price != null ? ` · <bdi>${formatMoney(r.price)}</bdi> ל${escapeHtml(r.unit)}` : ' · אין מחיר'}${r.supplier ? ` · <bdi>${escapeHtml(r.supplier)}</bdi>` : ''}</p>
      <div class="sc-detail-row">
        ${r.packLabel ? `<label>${escapeHtml(r.sizeLabel || 'כמה באריזה')}<input type="text" inputmode="decimal" dir="ltr" data-key="packSize" ${off} value="${escapeAttr(r.item?.packSize ?? '')}" placeholder="${escapeAttr(r.packSize ?? '')}"></label>` : ''}
        <label>מיקום<select data-key="place" ${off}><option value="">—</option>${[...new Set([...COUNT_PLACES, place].filter(Boolean))].map((p) => `<option${p === place ? ' selected' : ''}>${escapeHtml(p)}</option>`).join('')}</select></label>
        <label class="sc-note">הערה<input type="text" data-key="note" ${off} maxlength="200" value="${escapeAttr(r.item?.note || '')}"></label>
      </div>
      ${r.custom && !locked() ? '<div class="sc-detail-row"><button type="button" class="btn btn-secondary btn-sm" data-act="edit-custom">עריכת הפריט</button><button type="button" class="btn btn-secondary btn-sm" data-act="remove-custom">הסרה</button></div>' : ''}
    </div>`;
}

function rowHtml(r) {
  const open = state.details.has(r.ref);
  const sub = sizeText(r);
  return `
    <div class="sc-row${r.counted ? ' is-counted' : ''}${r.missingSize ? ' is-missing' : ''}" data-ref="${escapeAttr(r.ref)}">
      <button type="button" class="sc-name" data-act="detail" aria-expanded="${open}"><span>${escapeHtml(r.name)}</span>${sub ? `<small>${escapeHtml(sub)}</small>` : ''}</button>
      ${locked()
    ? `<span class="sc-packs">${r.packs ? escapeHtml(`${formatDecimal(r.packs)} ${r.packLabel}`) : ''}</span>`
    : `${r.packLabel ? fieldHtml(r, 'packs', r.packLabel) : '<span></span>'}${fieldHtml(r, 'open', r.openLabel)}`}
      <span class="sc-end"><span class="sc-total">${escapeHtml(totalText(r))}</span><button type="button" class="sc-plus" data-act="plus" tabindex="-1" aria-label="הוסף סימן פלוס">＋</button></span>
      ${open ? detailHtml(r) : ''}
    </div>`;
}

// ── המסך ──
function visibleRows() {
  const q = low(state.search).trim();
  const base = state.head.status === 'closed' ? state.rows.filter((r) => r.counted) : state.rows;
  if (q) return base.filter((r) => low(`${r.name} ${r.sku || ''} ${r.cat}`).includes(q));
  return base.filter((r) => r.section === state.section);
}

function catsHtml() {
  const rows = visibleRows();
  if (!rows.length) return `<p class="form-hint sc-empty">${state.search ? 'לא נמצא. אפשר להוסיף אותו עם «＋ פריט».' : 'אין כאן פריטים. להוספה: «＋ פריט».'}</p>`;
  const many = state.search ? COUNT_SECTIONS : [{ id: state.section }];
  const sections = many.map(({ id, label }) => ({ label, cats: groupRowsByCat(rows.filter((r) => r.section === id)) })).filter((s) => s.cats.length);
  return sections.map((s) => `${s.label ? `<h3 class="sc-section">${escapeHtml(s.label)}</h3>` : ''}${s.cats.map(({ cat, rows: list }) => {
    const key = catKey(list[0]);
    const open = !!state.search || s.cats.length === 1 || state.open.has(key);
    return `<section class="sc-cat" data-cat="${escapeAttr(key)}">
      <button type="button" class="sc-cat-head" data-act="cat" aria-expanded="${open}"><span class="sc-cat-name">${escapeHtml(cat)}</span><span class="sc-cat-count">${catCount(list)}</span></button>
      ${open ? list.map(rowHtml).join('') : ''}</section>`;
  }).join('')}`).join('');
}
function catCount(list) {
  const n = list.filter((r) => r.counted).length;
  return n ? `נרשמו ${n}` : `${list.length}`;
}

function summaryHtml() {
  const counted = state.rows.filter((r) => r.counted);
  const missing = rowsWithoutValue(state.rows).length;
  return `נרשמו <b>${counted.length}</b> פריטים · שווי <b><bdi>${formatMoney(countValue(state.rows))}</bdi></b>${missing ? ` · <button type="button" class="sc-link" data-act="missing">${missing} בלי שווי</button>` : ''}`;
}

function draw() {
  const { el, head } = state;
  if (!el) return;
  const chip = (s) => `<button type="button" class="stock-chip${!state.search && s.id === state.section ? ' active' : ''}" data-act="section" data-id="${s.id}">${escapeHtml(s.label)}</button>`;
  el.innerHTML = `
    <div class="card stock-card sc-card">
      <div class="sc-top"><button type="button" class="sc-title" data-act="menu"><b>${escapeHtml(head.name)}</b> <bdi>${formatDate(head.date)}</bdi>${head.status === 'closed' ? ' · 🔒 סגורה' : ''}</button>
        <button type="button" class="btn btn-secondary btn-sm" data-act="menu" aria-label="עוד פעולות">⋯</button></div>
      <div class="stock-bar">
        <input type="search" id="sc-search" placeholder="חיפוש" aria-label="חיפוש פריט" value="${escapeAttr(state.search)}">
        ${locked() ? '' : '<button type="button" class="btn btn-secondary" data-act="add">＋ פריט</button>'}
        <button type="button" class="btn btn-primary" data-act="excel">אקסל</button>
      </div>
      <div class="sc-chips">${COUNT_SECTIONS.map(chip).join('')}</div>
      <p class="sc-sum" aria-live="polite">${summaryHtml()}</p>
      <div class="sc-list">${catsHtml()}</div>
    </div>`;
  setSubtitle();
}
const drawList = () => { const list = state.el?.querySelector('.sc-list'); if (list) list.innerHTML = catsHtml(); };

/** מחשב שורה מחדש אחרי הקלדה, ומעדכן רק את הטקסטים שלידה: השדה והמקלדת לא זזים. */
function refreshRow(r) {
  Object.assign(r, countTotals(r, r.item));
  r.value = r.total != null && r.price != null ? Math.round(r.total * r.price * 100) / 100 : null;
  const box = state.el?.querySelector(`.sc-row[data-ref="${CSS.escape(r.ref)}"]`);
  if (box) {
    box.classList.toggle('is-counted', r.counted);
    box.classList.toggle('is-missing', r.missingSize);
    box.querySelector('.sc-total').textContent = totalText(r);
    const small = box.querySelector('.sc-name small');
    if (small) small.textContent = sizeText(r);
    const cat = box.closest('.sc-cat');
    const count = cat?.querySelector('.sc-cat-count');
    if (count && !state.search) count.textContent = catCount(state.rows.filter((x) => catKey(x) === cat.dataset.cat));
  }
  const sum = state.el?.querySelector('.sc-sum');
  if (sum) sum.innerHTML = summaryHtml();
}

// ── שמירה אוטומטית ──
function flushRow(ref) {
  const p = state.pending.get(ref);
  if (!p) return;
  clearTimeout(p.timer);
  state.pending.delete(ref);
  saveCountItem(p.countId, p.row, p.patch).then((saved) => {
    // מה שהוקלד בזמן השמירה נשאר
    p.row.item = { ...saved, ...state.pending.get(ref)?.patch };
    const box = state.el?.querySelector(`.sc-row[data-ref="${CSS.escape(ref)}"]`);
    box?.classList.add('is-saved');
    setTimeout(() => box?.classList.remove('is-saved'), 1500);
  }).catch((err) => showToast(err.message || 'השמירה נכשלה'));
}
export const flushAllRows = () => [...state.pending.keys()].forEach(flushRow);

function onInput(input) {
  const row = rowOf(input.closest('.sc-row')?.dataset.ref);
  const key = input.dataset.key;
  if (!row || !key || locked()) return;
  const numeric = key === 'packs' || key === 'open' || key === 'packSize';
  const bad = numeric && Number.isNaN(parseCountInput(input.value));
  input.classList.toggle('is-bad', bad);
  input.setAttribute('aria-invalid', String(bad));
  const p = state.pending.get(row.ref) || { row, countId: state.head.id, patch: {} };
  clearTimeout(p.timer);
  if (bad) {
    delete p.patch[key];
    if (Object.keys(p.patch).length) { p.timer = setTimeout(() => flushRow(row.ref), SAVE_DELAY_MS); state.pending.set(row.ref, p); } else state.pending.delete(row.ref);
    return;
  }
  p.patch[key] = input.value;
  p.timer = setTimeout(() => flushRow(row.ref), SAVE_DELAY_MS);
  state.pending.set(row.ref, p);
  row.item = { ...row.item, ref: row.ref, [key]: key === 'packSize' ? parseCountInput(input.value) : input.value };
  if (numeric) refreshRow(row);
}

// ── עדכון ממכשיר אחר ──
function scheduleReload() {
  clearTimeout(state.reload);
  state.reload = setTimeout(async () => {
    if (!state.el?.isConnected || !state.head) { stopWatch(); return; }
    // באמצע הקלדה לא נוגעים במסך. מנסים שוב אחר כך
    if (state.pending.size || state.el.contains(document.activeElement) && document.activeElement.matches('input, select')) { scheduleReload(); return; }
    const head = await getStockCount(state.head.id);
    if (!head) { await showList(); return; }
    const rows = await loadCountRows(head);
    if (state.pending.size) { scheduleReload(); return; }
    state.head = head;
    state.rows = rows;
    draw();
  }, 1200);
}
function watch() {
  stopWatch();
  for (const kind of ['creating', 'updating']) {
    const fn = function onSetting(a, b, c) {
      const key = kind === 'updating' ? b : a ?? b?.key;
      const value = kind === 'updating' ? c : b;
      const mine = value?.key && isCountSettingKey(value.key, state.head?.id);
      if (isCountSettingKey(key, state.head?.id) || mine) scheduleReload();
    };
    db.settings.hook(kind, fn);
    state.hooks.push(() => db.settings.hook(kind).unsubscribe(fn));
  }
}
function stopWatch() {
  state.hooks.splice(0).forEach((off) => off());
  clearTimeout(state.reload);
}

// ── חלונות ──
const footer = (label, extra = '') => `<button type="button" class="btn btn-secondary sc-cancel">ביטול</button>${extra}<button type="button" class="btn btn-primary sc-ok">${label}</button>`;
function dialog({ title, bodyHTML, ok, onOk }) {
  openModal({ title, bodyHTML, footerHTML: footer(ok) });
  document.querySelector('.sc-cancel').addEventListener('click', closeModal);
  const btn = document.querySelector('.sc-ok');
  btn.addEventListener('click', async () => {
    if (btn.disabled) return;
    btn.disabled = true;
    try { await onOk(document.getElementById('modal-body')); } catch (err) { showToast(err.message || 'שגיאה'); }
    btn.disabled = false;
  });
}

function countFormHtml(name, date) {
  return `<div class="form-group"><label for="sc-new-name">שם</label><input type="text" id="sc-new-name" maxlength="60" value="${escapeAttr(name)}"></div>
    <div class="form-group"><label for="sc-new-date">תאריך הספירה</label><input type="date" id="sc-new-date" value="${escapeAttr(date)}"></div>`;
}
const readForm = (root) => ({ name: root.querySelector('#sc-new-name').value, date: root.querySelector('#sc-new-date').value });

/** בדצמבר ובינואר ההצעה היא סוף השנה */
export function suggestCount(today = todayISO()) {
  const [y, m] = today.split('-').map(Number);
  const year = m === 12 ? y : m === 1 ? y - 1 : null;
  return year ? { name: `סוף שנה ${year}`, date: `${year}-12-31` } : { name: `ספירת מלאי ${formatDate(today)}`, date: today };
}

function customDialog(row = null) {
  const section = row?.section || (state.search ? 'other' : state.section);
  dialog({
    title: row ? 'עריכת פריט' : 'פריט שלא קיים באפליקציה',
    bodyHTML: `
      <div class="form-group"><label for="sc-c-name">שם</label><input type="text" id="sc-c-name" maxlength="80" value="${escapeAttr(row?.name || state.search || '')}"></div>
      <div class="sc-form2">
        <div class="form-group"><label for="sc-c-section">קטגוריה</label><select id="sc-c-section">${COUNT_SECTIONS.map((s) => `<option value="${s.id}"${s.id === section ? ' selected' : ''}>${escapeHtml(s.label)}</option>`).join('')}</select></div>
        <div class="form-group"><label for="sc-c-unit">יחידה</label><input type="text" id="sc-c-unit" list="sc-units" maxlength="20" value="${escapeAttr(row?.unit || 'יח׳')}"><datalist id="sc-units"><option>יח׳</option><option>ק״ג</option><option>ליטר</option><option>קרטון</option><option>חבילה</option></datalist></div>
        <div class="form-group"><label for="sc-c-qty">כמות</label><input type="text" inputmode="decimal" dir="ltr" id="sc-c-qty" value="${escapeAttr(row?.item?.open || '')}"></div>
        <div class="form-group"><label for="sc-c-price">מחיר ליחידה ₪ (לא חובה)</label><input type="text" inputmode="decimal" dir="ltr" id="sc-c-price" value="${escapeAttr(row?.price ?? '')}"></div>
      </div>
      <p class="form-hint">נשמר בספירה בלבד. לא מוסיף מוצר או חומר לאפליקציה.</p>`,
    ok: row ? 'שמירה' : 'הוספה',
    onOk: async (root) => {
      const v = (id) => root.querySelector(`#sc-c-${id}`).value;
      const saved = await saveCustomItem(state.head.id, { ref: row?.ref, name: v('name'), section: v('section'), unit: v('unit'), qty: v('qty'), price: v('price') });
      closeModal();
      state.search = '';
      state.section = saved.section;
      state.open.add(`${saved.section}|פריטים שהוספתי`);
      await reloadNow();
      showToast('נשמר');
    },
  });
}

function missingDialog() {
  const rows = rowsWithoutValue(state.rows);
  openModal({
    title: `${rows.length} פריטים בלי שווי`,
    bodyHTML: `<p class="form-hint">הם יופיעו באקסל עם כמות, בלי סכום. הסה״כ בכסף לא כולל אותם.</p><ul class="sc-missing">${rows.map((r) => `<li><span>${escapeHtml(r.name)}</span><small>${r.missingSize ? 'חסר כמה יש באריזה' : 'אין מחיר'}</small></li>`).join('')}</ul>`,
    footerHTML: '<button type="button" class="btn btn-secondary sc-cancel">סגור</button>',
  });
  document.querySelector('.sc-cancel').addEventListener('click', closeModal);
}

async function excelDialog() {
  flushAllRows();
  const rows = await loadCountRows(state.head, { details: true });
  const counted = rows.filter((r) => r.counted);
  if (!counted.length) { showToast('עוד לא נרשמו כמויות'); return; }
  const prefs = await loadExportPrefs();
  const box = (attrs, label, on, extra = '') => `<label class="sc-check"><input type="checkbox" ${attrs}${on ? ' checked' : ''}><span>${escapeHtml(label)}</span>${extra}</label>`;
  const sections = COUNT_SECTIONS.map((s) => ({ ...s, cats: groupRowsByCat(counted.filter((r) => r.section === s.id)) })).filter((s) => s.cats.length);
  const sets = [...new Set(sections.map((s) => columnSetOf(s.id)))];
  const read = (root) => {
    const pick = (sel, on) => [...root.querySelectorAll(sel)].filter((i) => i.checked === on);
    // מה שבוטל בעבר ולא מוצג עכשיו (אין בו כמויות) נשאר מבוטל
    const kept = (old, sel, attr) => { const shown = new Set([...root.querySelectorAll(sel)].map((i) => i.dataset[attr])); return old.filter((k) => !shown.has(k)); };
    const cols = { ...prefs.cols };
    for (const set of sets) cols[set] = pick(`[data-col-set="${set}"]`, true).map((i) => i.dataset.col);
    return {
      offSections: [...kept(prefs.offSections, '[data-section]', 'section'), ...pick('[data-section]', false).map((i) => i.dataset.section)],
      offCats: [...kept(prefs.offCats, '[data-cat]', 'cat'), ...pick('[data-cat]', false).map((i) => i.dataset.cat)],
      cols,
    };
  };
  dialog({
    title: 'מה ייכנס לאקסל',
    bodyHTML: `<div class="sc-excel">
      <p class="sc-sum" id="sc-x-sum"></p>
      ${sections.map((s) => `<details class="sc-x-sec"><summary>${box(`data-section="${s.id}"`, s.label, !prefs.offSections.includes(s.id), ` <small>${s.cats.reduce((n, c) => n + c.rows.length, 0)}</small>`)}</summary>
        <div class="sc-x-grid">${s.cats.map((c) => { const k = catKey(c.rows[0]); return box(`data-cat="${escapeAttr(k)}"`, c.cat, !prefs.offCats.includes(k), ` <small>${c.rows.length}</small>`); }).join('')}</div></details>`).join('')}
      ${sets.map((set) => `<details class="sc-x-sec"><summary><b>${set === 'product' ? 'פרטים למוצר' : 'פרטים לחומר'}</b></summary>
        <div class="sc-x-grid">${EXPORT_COLUMNS[set].filter((c) => !c.fixed).map((c) => box(`data-col-set="${set}" data-col="${c.key}"`, c.label, prefs.cols[set].includes(c.key))).join('')}</div></details>`).join('')}
    </div>`,
    ok: 'הורדת הקובץ',
    onOk: async (root) => {
      const next = read(root);
      const method = await exportStockCount(state.head, rows, next);
      if (!isCurrentUserReadOnly()) await saveExportPrefs(next);
      if (method === 'cancelled') { showToast('בוטל'); return; }
      closeModal();
      showToast(toastAfterDownload(method, 'האקסל מוכן'));
    },
  });
  const root = document.getElementById('modal-body');
  const sum = () => {
    const list = rowsForExport(rows, read(root));
    const miss = rowsWithoutValue(list);
    root.querySelector('#sc-x-sum').innerHTML = `<b>${list.length}</b> פריטים · <b><bdi>${formatMoney(countValue(list))}</bdi></b>${miss.length ? `<br>⚠️ בלי שווי (${miss.length}): ${escapeHtml(miss.slice(0, 6).map((r) => r.name).join(', '))}${miss.length > 6 ? ` ועוד ${miss.length - 6}` : ''}` : ''}`;
  };
  root.querySelector('.sc-excel').addEventListener('change', sum);
  sum();
}

function menu() {
  const closed = state.head.status === 'closed';
  const write = !isCurrentUserReadOnly();
  const actions = [
    ...(write && !closed ? [['close', '🔒 סיים ספירה'], ['rename', 'שם ותאריך']] : []),
    ...(write && closed ? [['reopen', '🔓 פתח מחדש לתיקון']] : []),
    ['list', 'כל הספירות'],
    ...(write && !closed ? [['delete', 'מחק את הספירה', true]] : []),
  ];
  openActionsMenu(state.head.name, actions, async (act) => {
    if (act === 'list') { await showList(); return; }
    if (act === 'rename') {
      dialog({ title: 'שם ותאריך', bodyHTML: countFormHtml(state.head.name, state.head.date), ok: 'שמירה', onOk: async (root) => { state.head = await renameStockCount(state.head.id, readForm(root)); closeModal(); draw(); } });
      return;
    }
    if (act === 'delete') {
      const n = state.rows.filter((r) => r.counted).length;
      if (!confirm(`למחוק את «${state.head.name}»${n ? ` עם ${n} פריטים שנרשמו` : ''}?`)) return;
      await deleteStockCount(state.head.id);
      await showList();
      return;
    }
    if (act === 'close') {
      flushAllRows();
      const miss = rowsWithoutValue(state.rows).length;
      if (!confirm(`לסיים את הספירה?${miss ? ` ל-${miss} פריטים אין שווי.` : ''} השמות והמחירים יישמרו כמו שהם עכשיו.`)) return;
      state.head = await closeStockCount(state.head.id);
      requestAutoBackupNow();
      showToast('הספירה נסגרה ונשמרה');
    } else if (act === 'reopen') {
      if (!confirm('לפתוח את הספירה לתיקון? המחירים יחזרו להתעדכן עד שתסגור שוב.')) return;
      state.head = await reopenStockCount(state.head.id);
    }
    await reloadNow();
  });
}

async function reloadNow() {
  state.head = await getStockCount(state.head.id);
  state.rows = await loadCountRows(state.head);
  draw();
}

// ── כניסה ──
async function showCount(head) {
  Object.assign(state, { head, search: '', details: new Set(), open: new Set() });
  state.rows = await loadCountRows(head);
  if (!state.el) return;
  if (head.status === 'closed') state.section = state.rows[0]?.section || 'products';
  watch();
  draw();
}

async function showList() {
  stopWatch();
  state.head = null;
  const counts = await listStockCounts();
  const s = suggestCount();
  const write = !isCurrentUserReadOnly();
  state.el.innerHTML = `
    <div class="card stock-card">
      ${counts.length ? `<div class="stock-menu">${counts.map((c) => `<button type="button" data-open-count="${escapeAttr(c.id)}"><b>${escapeHtml(c.name)}</b> · <bdi>${formatDate(c.date)}</bdi> · ${c.status === 'closed' ? '🔒 סגורה' : 'פתוחה'}</button>`).join('')}</div>` : ''}
      ${write ? `<form id="sc-new" class="sc-new"><h3>ספירה חדשה</h3>${countFormHtml(s.name, s.date)}
        <button type="submit" class="btn btn-primary" style="width:100%">התחל ספירה</button>
        <p class="form-hint">רישום נפרד. לא משנה את המלאי שבאפליקציה.</p></form>` : counts.length ? '' : '<p class="form-hint">עוד אין ספירות.</p>'}
    </div>`;
  setSubtitle();
}

function bind(el) {
  // לחיצה על «＋» לא סוגרת את המקלדת
  for (const type of ['pointerdown', 'mousedown']) el.addEventListener(type, (e) => { if (e.target.closest('.sc-plus')) e.preventDefault(); });
  el.addEventListener('click', async (e) => {
    try {
      const openId = e.target.closest('[data-open-count]')?.dataset.openCount;
      if (openId) { await showCount(await getStockCount(openId)); return; }
      const btn = e.target.closest('.sc-card [data-act]');
      if (!btn) return;
      const row = rowOf(btn.closest('.sc-row')?.dataset.ref);
      switch (btn.dataset.act) {
        case 'section': state.section = btn.dataset.id; state.search = ''; draw(); break;
        case 'cat': {
          const key = btn.closest('.sc-cat').dataset.cat;
          if (!state.open.delete(key)) state.open.add(key);
          drawList();
          break;
        }
        case 'detail': {
          flushRow(row.ref);
          if (!state.details.delete(row.ref)) state.details.add(row.ref);
          btn.closest('.sc-row').outerHTML = rowHtml(row);
          break;
        }
        case 'plus': {
          const input = el.contains(document.activeElement) && document.activeElement.matches('.sc-in') ? document.activeElement : null;
          if (!input || !input.value.trim() || /\+\s*$/.test(input.value)) break;
          input.value += '+';
          input.setSelectionRange(input.value.length, input.value.length);
          onInput(input);
          break;
        }
        case 'add': customDialog(); break;
        case 'edit-custom': customDialog(row); break;
        case 'remove-custom':
          if (!confirm(`להסיר את «${row.name}»?`)) break;
          await removeCustomItem(state.head.id, row.ref);
          await reloadNow();
          break;
        case 'missing': missingDialog(); break;
        case 'excel': await excelDialog(); break;
        case 'menu': menu(); break;
        default:
      }
    } catch (err) { showToast(err.message || 'שגיאה'); }
  });
  el.addEventListener('submit', async (e) => {
    if (e.target.id !== 'sc-new') return;
    e.preventDefault();
    const btn = e.target.querySelector('[type=submit]');
    if (btn.disabled) return;
    btn.disabled = true;
    try { await showCount(await createStockCount(readForm(e.target))); } catch (err) { btn.disabled = false; showToast(err.message || 'שגיאה'); }
  });
  el.addEventListener('input', (e) => {
    if (e.target.id === 'sc-search') { state.search = e.target.value; drawList(); return; }
    if (e.target.matches('.sc-row [data-key]')) onInput(e.target);
  });
  el.addEventListener('change', (e) => {
    if (!e.target.matches('.sc-row [data-key]')) return;
    if (e.target.matches('select')) onInput(e.target);
    if (e.target.classList.contains('is-bad')) showToast('רק מספרים וסימן +, למשל 12+5. בלי פסיק');
    const box = e.target.closest('.sc-row');
    const row = rowOf(box.dataset.ref);
    // חסר כמה יש באריזה: פותחים את הפרטים, בלי להזיז את השדה הפעיל
    if (row?.missingSize && !state.details.has(row.ref)) { state.details.add(row.ref); box.insertAdjacentHTML('beforeend', detailHtml(row)); }
    flushRow(box.dataset.ref);
  });
  el.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || !e.target.matches('.sc-in')) return;
    e.preventDefault();
    const all = [...el.querySelectorAll('.sc-in')];
    const next = all[all.indexOf(e.target) + 1];
    if (next) { next.focus(); next.select(); } else e.target.blur();
  });
}

window.addEventListener('pagehide', flushAllRows);
document.addEventListener('visibilitychange', () => { if (document.hidden) flushAllRows(); });

export async function renderStockCount(container) {
  flushAllRows();
  stopWatch();
  // אלמנט משלנו: אם עברו למסך אחר באמצע טעינה, הציור לא דורס אותו
  const el = document.createElement('div');
  el.innerHTML = '<div class="card"><p class="form-hint">טוען…</p></div>';
  container.replaceChildren(el);
  state.el = el;
  state.head = null;
  bind(el);
  const open = (await listStockCounts()).filter((c) => c.status === 'open');
  if (open.length === 1) await showCount(open[0]); else await showList();
}
