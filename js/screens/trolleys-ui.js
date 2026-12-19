/** עגלות במסך האצווה: רישום עגלה, מעבר לשלב הבא, ביטול. הלוגיקה ב-js/trolleys.js */
import {
  TROLLEY_KINDS, TROLLEY_STAGES, nextTrolleyStages, liveTrolleys, openTrolleys, trolleyStageSummary,
  trolleyNumbers, productTrolleyKinds, addTrolley, moveTrolley, undoTrolleyStage, setTrolleyUnits, cancelTrolley,
} from '../trolleys.js?v=696';
import { escapeHtml, showToast, formatDate, todayISO, productRecordUsesKg } from '../utils.js?v=696';
import { openModal, closeModal } from '../modal.js?v=696';
import { requestAutoBackupNow } from '../backup-service.js?v=696';
import { getCurrentUserRole } from '../auth.js?v=696';
import { canManageProductCatalog } from '../permissions.js?v=696';

const num = (n) => Number(n || 0).toLocaleString('he-IL');

function timeLabel(iso, date) {
  const text = String(iso || '');
  const day = text.slice(0, 10);
  const time = text.slice(11, 16);
  if (!time) return '';
  return day && day !== (date || todayISO()) ? `${day.slice(8, 10)}/${day.slice(5, 7)} ${time}` : time;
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
    <button type="button" class="btn btn-primary trolley-add" data-kind="${k.id}" data-units="${k.units}"><span>+ ${escapeHtml(k.label)}</span> <strong>${num(k.units)}</strong></button>`).join('')}
    <button type="button" class="btn btn-secondary trolley-other">${kinds.length ? 'כמות אחרת' : '+ עגלה'}</button>`;
}

function rowHTML(trolley, number) {
  const kind = TROLLEY_KINDS.find((k) => k.id === trolley.kind);
  const next = nextTrolleyStages(trolley);
  const since = timeLabel(trolley.log?.[trolley.log.length - 1]?.at);
  const day = trolley.date !== todayISO() ? `${formatDate(trolley.date)} · ` : '';
  return `
    <li class="trolley-row" data-trolley-id="${escapeHtml(trolley.id)}" data-stage="${escapeHtml(trolley.stage)}">
      <div class="trolley-row-top">
        <span class="trolley-name">${escapeHtml(trolley.productName)}</span>
        <strong class="trolley-units">${num(trolley.units)} יח׳</strong>
        <button type="button" class="trolley-menu" aria-label="אפשרויות לעגלה">⋮</button>
      </div>
      <div class="trolley-row-bottom">
        <span class="trolley-meta">${day}עגלה ${number} · ${escapeHtml(kind?.short || '')}</span>
        <span class="trolley-stage trolley-stage--${escapeHtml(trolley.stage)}">${escapeHtml(TROLLEY_STAGES[trolley.stage]?.label || '')} ${since}</span>
        <span class="trolley-next">${next.map((s) => `<button type="button" class="btn btn-secondary btn-sm trolley-move" data-to="${s}">${TROLLEY_STAGES[s].action}</button>`).join('')}</span>
      </div>
    </li>`;
}

export function trolleyPanelHTML(run, { products = [], selectedId = '', canAdd = true } = {}) {
  const list = trolleyProducts(products);
  const all = liveTrolleys(run);
  if (!list.length && !all.length) return '';
  const product = list.find((p) => String(p.id) === String(selectedId)) || list[0];
  const numbers = trolleyNumbers(run);
  const order = Object.keys(TROLLEY_STAGES);
  const byTime = (a, b) => order.indexOf(a.stage) - order.indexOf(b.stage) || String(b.at).localeCompare(String(a.at));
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
        ${list.length > 1 ? `<select class="trolley-product" aria-label="מוצר">${list.map((p) => `<option value="${p.id}"${p === product ? ' selected' : ''}>${escapeHtml(p.name)}</option>`).join('')}</select>`
    : `<input type="hidden" class="trolley-product" value="${product.id}"><div class="trolley-single">${escapeHtml(product.name)}</div>`}
        <div class="trolley-buttons">${addButtonsHTML(product)}</div>` : ''}
      ${summary.length ? `<div class="trolley-summary">${summary.map((s) => `<span class="trolley-stage trolley-stage--${s.stage}">${s.label} ${s.count} · ${num(s.units)}</span>`).join('')}</div>` : ''}
      ${open.length ? `<ul class="trolley-list">${open.map((t) => rowHTML(t, numbers.get(t.id))).join('')}</ul>` : ''}
      ${packed.length ? `<details class="trolley-packed"><summary>נארזו (${packed.length})</summary><ul class="trolley-list">${packed.map((t) => rowHTML(t, numbers.get(t.id))).join('')}</ul></details>` : ''}
    </div>`;
}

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
        <div class="form-group"><label for="trolley-units">כמה יח׳ בעגלה</label>
          <input type="number" id="trolley-units" inputmode="numeric" min="1" step="1"></div>
        <div class="form-group"><label for="trolley-date">יום ייצור</label>
          <input type="date" id="trolley-date" value="${todayISO()}" max="${todayISO()}"></div>
      </div>
      ${canRemember ? '<label class="checkbox-row"><input type="checkbox" id="trolley-remember"> <span>זו עגלה מלאה — לזכור למוצר הזה</span></label>' : ''}`,
    footerHTML: `
      <button type="button" class="btn btn-secondary modal-cancel">ביטול</button>
      <button type="button" class="btn btn-primary" id="trolley-save">רשום עגלה</button>`,
  });
  document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);
  const save = document.getElementById('trolley-save');
  save?.addEventListener('click', async () => {
    if (!okToAdd(run, entries, product, document.getElementById('trolley-date').value)) return;
    save.disabled = true;
    try {
      await addTrolley(run.id, {
        productId: product.id,
        kind: document.querySelector('input[name="trolley-kind"]:checked')?.value,
        units: document.getElementById('trolley-units').value,
        date: document.getElementById('trolley-date').value,
        remember: !!document.getElementById('trolley-remember')?.checked,
      });
      closeModal();
      done('העגלה נרשמה ✓');
    } catch (err) {
      save.disabled = false;
      showToast(err.message || 'שגיאה');
    }
  });
}

function openTrolleyMenu(run, trolley, done) {
  const canBack = (trolley.log || []).length > 1;
  openModal({
    title: `${trolley.productName} · ${num(trolley.units)} יח׳`,
    bodyHTML: `
      <ul class="trolley-log">${(trolley.log || []).map((l) => `<li>${escapeHtml(TROLLEY_STAGES[l.stage]?.label || '')} <span>${formatDate(String(l.at).slice(0, 10))} ${String(l.at).slice(11, 16)}</span></li>`).join('')}</ul>
      <div class="trolley-form-row">
        <div class="form-group"><label for="trolley-edit-units">כמה יח׳ בעגלה</label>
          <input type="number" id="trolley-edit-units" inputmode="numeric" min="1" step="1" value="${Number(trolley.units)}"></div>
        <button type="button" class="btn btn-primary" id="trolley-edit-save">שמור כמות</button>
      </div>
      <div class="trolley-menu-actions">
        ${canBack ? '<button type="button" class="btn btn-secondary" id="trolley-back">↩ חזרה שלב אחד</button>' : ''}
        <button type="button" class="btn btn-danger" id="trolley-cancel">ביטול העגלה</button>
      </div>`,
    footerHTML: '<button type="button" class="btn btn-secondary modal-cancel">סגור</button>',
  });
  document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);
  const run1 = (id, work, message) => document.getElementById(id)?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      await work();
      closeModal();
      done(message);
    } catch (err) {
      btn.disabled = false;
      showToast(err.message || 'שגיאה');
    }
  });
  run1('trolley-edit-save', () => setTrolleyUnits(run.id, trolley.id, document.getElementById('trolley-edit-units').value), 'הכמות עודכנה ✓');
  run1('trolley-back', () => undoTrolleyStage(run.id, trolley.id), 'העגלה חזרה שלב');
  run1('trolley-cancel', () => cancelTrolley(run.id, trolley.id), 'העגלה בוטלה והכמות ירדה מהייצור');
}

/** כבר נרשמה היום כמות כוללת ביד — שואלים פעם אחת, כדי שהעגלות לא ייספרו פעמיים */
function okToAdd(run, entries, product, date) {
  const row = (entries || []).find((e) => e.date === date && !e.isWaste && String(e.productId) === String(product?.id));
  if (!row || row.trolleyIds?.length) return true;
  return confirm(`ל${product.name} כבר נרשמו ביום הזה ${num(row.quantity)} יח׳ בלי עגלות. העגלה תתווסף עליהן. להמשיך?`);
}

export function bindTrolleyPanel(container, run, { products = [], entries = [], onSelect = () => {}, rerender }) {
  const panel = container.querySelector('#trolley-panel');
  if (!panel) return;
  const byId = (id) => products.find((p) => String(p.id) === String(id));
  const done = (message) => {
    if (message) showToast(message);
    requestAutoBackupNow().catch(() => {});
    rerender();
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
      if (!okToAdd(run, entries, byId(select.value), todayISO())) { buttons.forEach((b) => { b.disabled = false; }); return; }
      await addTrolley(run.id, { productId: select.value, kind: btn.dataset.kind, units: btn.dataset.units });
      done(`נרשמה עגלה · ${num(btn.dataset.units)} יח׳ ✓`);
    })));
    panel.querySelector('.trolley-other')?.addEventListener('click', () => openOtherTrolley(run, byId(select.value), entries, done));
  };
  if (select) bindAdd();
  select?.addEventListener('change', () => {
    onSelect(select.value);
    panel.querySelector('.trolley-buttons').innerHTML = addButtonsHTML(byId(select.value));
    bindAdd();
  });
  panel.querySelectorAll('.trolley-row').forEach((row) => {
    const trolley = (run.trolleys || []).find((t) => t.id === row.dataset.trolleyId);
    if (!trolley) return;
    const moves = [...row.querySelectorAll('.trolley-move')];
    moves.forEach((btn) => btn.addEventListener('click', () => guarded(moves, async () => {
      const moved = await moveTrolley(run.id, trolley.id, trolley.stage, btn.dataset.to);
      done(moved ? `${TROLLEY_STAGES[btn.dataset.to].label} ✓` : 'העגלה כבר עברה שלב');
    })));
    row.querySelector('.trolley-menu')?.addEventListener('click', () => openTrolleyMenu(run, trolley, done));
  });
}
