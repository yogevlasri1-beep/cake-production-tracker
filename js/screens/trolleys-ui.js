/** עגלות במסך האצווה: רישום עגלה, מעבר לשלב הבא, ביטול. הלוגיקה ב-js/trolleys.js */
import {
  TROLLEY_KINDS, TROLLEY_STAGES, trolleyHistory, liveTrolleys, openTrolleys, trolleyStageSummary,
  trolleyNumbers, productTrolleyKinds, addTrolley, moveTrolley, undoTrolleyStage, setTrolleyUnits, cancelTrolley, manualUnitsFree,
} from '../trolleys.js?v=816';
import { joinRunPlan, plannedFirst } from '../run-plan.js?v=816';
import { planOptionsHTML } from './run-plan-ui.js?v=816';
import { escapeHtml, showToast, formatDate, todayISO, productRecordUsesKg } from '../utils.js?v=816';
import { productionSnapshot } from '../late-materials.js?v=816';
import { askLateMaterials } from './late-materials-ui.js?v=816';
import { openModal, closeModal } from '../modal.js?v=816';
import { requestAutoBackupNow } from '../backup-service.js?v=816';
import { getCurrentUserRole } from '../auth.js?v=816';
import { canManageProductCatalog } from '../permissions.js?v=816';

const num = (n) => Number(n || 0).toLocaleString('he-IL');

/** היום — שעה; יום אחר — תאריך (השעה המלאה ב-⋮) */
function timeLabel(iso) {
  const text = String(iso || '');
  return text.slice(0, 10) === todayISO() ? text.slice(11, 16) : `${text.slice(8, 10)}/${text.slice(5, 7)}`;
}

/** מוצרים שאפשר לרשום להם עגלה (לפי יחידה); קודם אלה שהוגדרה להם עגלה */
export function trolleyProducts(products) {
  const list = (products || []).filter((p) => p && !productRecordUsesKg(p));
  const ready = list.filter((p) => productTrolleyKinds(p).length);
  return [...ready, ...list.filter((p) => !ready.includes(p))];
}

function addButtonsHTML(product) {
  const kinds = productTrolleyKinds(product);
  return `${kinds.map((k) => `
    <button type="button" class="btn btn-primary trolley-add" data-kind="${k.id}" data-units="${k.units}" aria-label="${escapeHtml(k.label)} ${num(k.units)}">+ ${escapeHtml(k.short)} <strong>${num(k.units)}</strong></button>`).join('')}
    <button type="button" class="btn btn-secondary trolley-other">${kinds.length ? 'הכל / אחר' : '+ עגלה'}</button>`;
}

/** שורה אחת לעגלה; לחיצה על המקום הצבעוני פותחת תפריט לשינוי */
function rowHTML(trolley, number) {
  const kind = TROLLEY_KINDS.find((k) => k.id === trolley.kind);
  const stage = TROLLEY_STAGES[trolley.stage];
  const since = timeLabel(trolley.log?.[trolley.log.length - 1]?.at);
  return `
    <li class="trolley-row" data-trolley-id="${escapeHtml(trolley.id)}" data-stage="${escapeHtml(trolley.stage)}">
      <span class="trolley-meta">${number} · ${escapeHtml(kind?.short || '')}${trolley.fromManual ? ' *' : ''}</span>
      <strong class="trolley-units">${num(trolley.units)}</strong>
      <button type="button" class="trolley-stage trolley-stage--${escapeHtml(trolley.stage)} trolley-place" aria-haspopup="dialog" aria-label="עגלה ${number}, ${escapeHtml(stage?.label || '')} ${since} — שינוי מקום">${stage?.icon || ''} ${escapeHtml(stage?.label || '')} ${since} ▾</button>
    </li>`;
}

/** שם המוצר (והיום, אם לא היום) פעם אחת — מעל העגלות שלו */
function listHTML(list, numbers) {
  const groups = new Map();
  for (const t of list) {
    const key = `${t.productName}|${t.date}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(t);
  }
  return [...groups.values()].map((rows) => `
    <div class="trolley-name">${escapeHtml(rows[0].productName)}${rows[0].date !== todayISO() ? ` · ${formatDate(rows[0].date)}` : ''}</div>
    <ul class="trolley-list">${rows.map((t) => rowHTML(t, numbers.get(t.id))).join('')}</ul>`).join('');
}

export function trolleyPanelHTML(run, { products = [], selectedId = '', canAdd = true, plannedIds = new Set() } = {}) {
  const list = plannedFirst(trolleyProducts(products), plannedIds);
  const all = liveTrolleys(run);
  if (!list.length && !all.length) return '';
  const product = list.find((p) => String(p.id) === String(selectedId)) || list[0];
  const numbers = trolleyNumbers(run);
  // סדר קבוע לפי הרישום — עגלה לא קופצת ברשימה כשהיא עוברת שלב
  const byTime = (a, b) => String(a.at).localeCompare(String(b.at)) || numbers.get(a.id) - numbers.get(b.id);
  const open = openTrolleys(run).slice().sort(byTime);
  const packed = all.filter((t) => t.stage === 'packed').sort(byTime);
  const summary = trolleyStageSummary(run);
  return `
    <div class="trolley-panel" id="trolley-panel">
      <div class="trolley-head">
        <span class="trolley-title">🛒 עגלות · אצווה ${escapeHtml(run.batchNumber || '')}</span>
        ${all.length ? `<span class="trolley-total">${all.length} · ${num(all.reduce((s, t) => s + Number(t.units || 0), 0))} יח׳</span>` : ''}
      </div>
      ${canAdd && product ? `
        ${list.length > 1 ? `<select class="trolley-product" aria-label="מוצר">${planOptionsHTML(list, plannedIds, product.id)}</select>`
    : `<input type="hidden" class="trolley-product" value="${product.id}"><div class="trolley-single">${escapeHtml(product.name)}</div>`}
        <div class="trolley-buttons">${addButtonsHTML(product)}</div>` : ''}
      ${summary.length ? `<div class="trolley-summary">${summary.map((s) => `<span class="trolley-stage trolley-stage--${s.stage}">${TROLLEY_STAGES[s.stage].icon} ${s.label} ${s.count} · ${num(s.units)}</span>`).join('')}</div>` : ''}
      ${listHTML(open, numbers)}
      ${packed.length ? `<details class="trolley-packed"><summary>נארזו (${packed.length})</summary>${listHTML(packed, numbers)}</details>` : ''}
    </div>`;
}

/** עגלה חלקית, או כל הכמות בעגלה אחת. כמות שכבר רשומה בתיעוד הייצור — משייכים בלי להוסיף */
function openOtherTrolley(run, product, entries, done) {
  const kinds = productTrolleyKinds(product);
  const canRemember = canManageProductCatalog(getCurrentUserRole());
  openModal({
    title: `עגלה · ${product.name}`,
    bodyHTML: `
      <div class="trolley-kinds" role="radiogroup" aria-label="סוג עגלה">
        ${TROLLEY_KINDS.map((k) => `<label><input type="radio" name="trolley-kind" value="${k.id}"${kinds.length === 1 && kinds[0].id === k.id ? ' checked' : ''}> ${k.label}</label>`).join('')}
      </div>
      <div class="trolley-form-row">
        <div class="form-group"><label for="trolley-units">כמה יח׳</label>
          <input type="number" id="trolley-units" inputmode="numeric" min="1" step="1"></div>
        <div class="form-group"><label for="trolley-date">יום ייצור</label>
          <input type="date" id="trolley-date" value="${todayISO()}" max="${todayISO()}"></div>
      </div>
      <p class="form-hint">לא הספקת לרשום עגלות? אפשר לרשום את כל הכמות בעגלה אחת, גם יותר מעגלה מלאה.</p>
      <label class="checkbox-row trolley-check" id="trolley-manual-row" hidden><input type="checkbox" id="trolley-manual"> <span></span></label>
      ${canRemember ? '<label class="checkbox-row trolley-check"><input type="checkbox" id="trolley-remember"> <span>זו עגלה מלאה — לזכור למוצר הזה</span></label>' : ''}`,
    footerHTML: `
      <button type="button" class="btn btn-secondary modal-cancel">ביטול</button>
      <button type="button" class="btn btn-primary" id="trolley-save">רשום עגלה</button>`,
  });
  document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);
  const units = document.getElementById('trolley-units');
  const date = document.getElementById('trolley-date');
  const manual = document.getElementById('trolley-manual');
  const showManual = () => {
    const free = manualUnitsFree(run, entries, product, date.value);
    const row = document.getElementById('trolley-manual-row');
    row.hidden = !free;
    manual.checked = free > 0;
    row.querySelector('span').textContent = `כבר רשומות ביום הזה ${num(free)} יח׳ — לשים אותן בעגלה בלי להוסיף לייצור`;
    units.value = free || '';
  };
  date.addEventListener('change', showManual);
  showManual();
  const save = document.getElementById('trolley-save');
  save?.addEventListener('click', async () => {
    save.disabled = true;
    try {
      const before = await productionSnapshot(run.id);
      await addTrolley(run.id, {
        productId: product.id,
        kind: document.querySelector('input[name="trolley-kind"]:checked')?.value,
        units: units.value,
        date: date.value,
        fromManual: manual.checked,
        remember: !!document.getElementById('trolley-remember')?.checked,
      });
      await joinRunPlan(run.id, product.id);
      closeModal();
      done('העגלה נרשמה ✓', before);
    } catch (err) {
      save.disabled = false;
      showToast(err.message || 'שגיאה');
    }
  });
}

function durationLabel(minutes) {
  if (minutes == null) return '';
  if (minutes < 60) return `${minutes} דק׳`;
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')} שע׳`;
}

function openTrolleyMenu(run, trolley, number, done) {
  const kind = TROLLEY_KINDS.find((k) => k.id === trolley.kind);
  const history = trolleyHistory(trolley);
  openModal({
    title: `${trolley.productName} · עגלה ${number} · ${num(trolley.units)} יח׳`,
    bodyHTML: `
      <div class="trolley-places" role="group" aria-label="איפה העגלה עכשיו">
        ${Object.entries(TROLLEY_STAGES).map(([id, s]) => `<button type="button" class="trolley-stage trolley-stage--${id} trolley-pick" data-to="${id}"${id === trolley.stage ? ' disabled aria-current="true"' : ''}>${s.icon} ${s.label}${id === trolley.stage ? ' ✓' : ''}</button>`).join('')}
      </div>
      <table class="trolley-log">
        <caption>תיעוד · אצווה ${escapeHtml(run.batchNumber || '')} · ${escapeHtml(kind?.label || '')}${trolley.fromManual ? ' · * הכמות מתיעוד הייצור' : ''}</caption>
        <tbody>${history.map((h) => `<tr><td>${TROLLEY_STAGES[h.stage]?.icon || ''} ${escapeHtml(TROLLEY_STAGES[h.stage]?.label || '')}</td><td>${h.at.slice(8, 10)}/${h.at.slice(5, 7)} ${h.at.slice(11, 16)}</td><td>${durationLabel(h.minutes)}${h.current && h.minutes != null ? ' עד עכשיו' : ''}</td></tr>`).join('')}</tbody>
      </table>
      <details class="trolley-fix"><summary>תיקון כמות / ביטול</summary>
        <div class="trolley-form-row">
          <div class="form-group"><label for="trolley-edit-units">כמה יח׳ בעגלה</label>
            <input type="number" id="trolley-edit-units" inputmode="numeric" min="1" step="1" value="${Number(trolley.units)}"></div>
          <button type="button" class="btn btn-primary" id="trolley-edit-save">שמור כמות</button>
        </div>
        <div class="trolley-menu-actions">
          ${history.length > 1 ? '<button type="button" class="btn btn-secondary" id="trolley-back">↩ טעות — מחק מעבר אחרון</button>' : ''}
          <button type="button" class="btn btn-danger" id="trolley-cancel">ביטול העגלה</button>
        </div>
      </details>`,
    footerHTML: '<button type="button" class="btn btn-secondary modal-cancel">סגור</button>',
  });
  document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);
  const onClick = (btn, work) => btn?.addEventListener('click', async () => {
    btn.disabled = true;
    try {
      const before = await productionSnapshot(run.id);
      const message = await work();
      closeModal();
      done(message, before);
    } catch (err) {
      btn.disabled = false;
      showToast(err.message || 'שגיאה');
    }
  });
  const picks = [...document.querySelectorAll('.trolley-pick:not([disabled])')];
  picks.forEach((btn) => onClick(btn, async () => {
    picks.forEach((b) => { b.disabled = true; });
    try {
      const { icon, label } = TROLLEY_STAGES[btn.dataset.to];
      return await moveTrolley(run.id, trolley.id, trolley.stage, btn.dataset.to)
        ? `עגלה ${number}: ${icon} ${label} ✓` : 'העגלה כבר הועברה במכשיר אחר';
    } catch (err) {
      picks.forEach((b) => { b.disabled = false; });
      throw err;
    }
  }));
  const byId = (id) => document.getElementById(id);
  onClick(byId('trolley-edit-save'), async () => { await setTrolleyUnits(run.id, trolley.id, byId('trolley-edit-units').value); return 'הכמות עודכנה ✓'; });
  onClick(byId('trolley-back'), async () => { await undoTrolleyStage(run.id, trolley.id); return 'המעבר האחרון נמחק'; });
  onClick(byId('trolley-cancel'), async () => { await cancelTrolley(run.id, trolley.id); return trolley.fromManual ? 'העגלה בוטלה. הכמות בייצור נשארה' : 'העגלה בוטלה והכמות ירדה מהייצור'; });
}

/** כבר נרשמה היום כמות ביד — שואלים, כדי שהעגלות לא ייספרו פעמיים */
function okToAdd(run, entries, product) {
  const free = manualUnitsFree(run, entries, product, todayISO());
  if (!free || (run.trolleys || []).some((t) => !t.deleted && !t.fromManual && t.date === todayISO() && t.productName === product.name)) return true;
  return confirm(`ל${product.name} כבר נרשמו היום ${num(free)} יח׳ בלי עגלות. העגלה תתווסף עליהן. להמשיך?\n\nכדי לשים את הכמות הקיימת בעגלה — «הכל / אחר».`);
}

export function bindTrolleyPanel(container, run, { products = [], entries = [], onSelect = () => {}, rerender }) {
  const panel = container.querySelector('#trolley-panel');
  if (!panel) return;
  const byId = (id) => products.find((p) => String(p.id) === String(id));
  const done = async (message, before = null) => {
    if (message) showToast(message);
    requestAutoBackupNow().catch(() => {});
    await rerender();
    askLateMaterials(run.id, before, rerender);
  };
  const guarded = async (buttons, work) => {
    buttons.forEach((b) => { b.disabled = true; });
    try { await work(); } catch (err) {
      buttons.forEach((b) => { b.disabled = false; });
      showToast(err.message || 'שגיאה');
    }
  };
  const select = panel.querySelector('.trolley-product');
  const bindAdd = () => {
    const buttons = [...panel.querySelectorAll('.trolley-buttons button')];
    panel.querySelectorAll('.trolley-add').forEach((btn) => btn.addEventListener('click', () => guarded(buttons, async () => {
      if (!okToAdd(run, entries, byId(select.value))) { buttons.forEach((b) => { b.disabled = false; }); return; }
      const before = await productionSnapshot(run.id);
      await addTrolley(run.id, { productId: select.value, kind: btn.dataset.kind, units: btn.dataset.units });
      await joinRunPlan(run.id, select.value);
      done(`נרשמה עגלה · ${num(btn.dataset.units)} יח׳ ✓`, before);
    })));
    panel.querySelector('.trolley-other')?.addEventListener('click', () => openOtherTrolley(run, byId(select.value), entries, done));
  };
  if (select) bindAdd();
  select?.addEventListener('change', () => {
    onSelect(select.value);
    panel.querySelector('.trolley-buttons').innerHTML = addButtonsHTML(byId(select.value));
    bindAdd();
  });
  const numbers = trolleyNumbers(run);
  panel.querySelectorAll('.trolley-row').forEach((row) => {
    const trolley = (run.trolleys || []).find((t) => t.id === row.dataset.trolleyId);
    if (!trolley) return;
    row.querySelector('.trolley-place')?.addEventListener('click', () => openTrolleyMenu(run, trolley, numbers.get(trolley.id), done));
  });
}
