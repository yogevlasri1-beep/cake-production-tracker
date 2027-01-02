/** עגלות במסך האצווה: רישום עגלה, מעבר לשלב הבא, ביטול. הלוגיקה ב-js/trolleys.js */
import {
  TROLLEY_KINDS, TROLLEY_STAGES, trolleyHistory, liveTrolleys, nextAutoStage, editableBakeIndex, productBakeTimes, TROLLEY_REST_MINUTES,
  trolleyNumbers, productTrolleyKinds, addTrolley, moveTrolley, undoTrolleyStage, editTrolley, cancelTrolley, manualUnitsFree,
} from '../trolleys.js?v=822';
import { joinRunPlan, plannedFirst } from '../run-plan.js?v=822';
import { planOptionsHTML } from './run-plan-ui.js?v=822';
import { escapeHtml, showToast, formatDate, todayISO, productRecordUsesKg } from '../utils.js?v=822';
import { productionSnapshot } from '../late-materials.js?v=822';
import { askLateMaterials } from './late-materials-ui.js?v=822';
import { openModal, closeModal } from '../modal.js?v=822';
import { requestAutoBackupNow } from '../backup-service.js?v=822';
import { getCurrentUserRole } from '../auth.js?v=822';
import { canManageProductCatalog } from '../permissions.js?v=822';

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

/** עגלת אפייה: הזמן על הכפתור. שני תנורים עם זמן שונה — כפתור לכל תנור */
function addButtonsHTML(product, bakeTimes) {
  const kinds = productTrolleyKinds(product);
  const button = (k, time = null) => `
    <button type="button" class="btn btn-primary trolley-add" data-kind="${k.id}" data-units="${k.units}"${time ? ` data-minutes="${time.minutes}"` : ''} aria-label="${escapeHtml(k.label)} ${num(k.units)}${time ? `, ${time.minutes} דקות, ${escapeHtml(time.label)}` : ''}">+ ${escapeHtml(k.short)} <strong>${num(k.units)}</strong>${time ? ` · ${time.minutes} דק׳` : ''}</button>`;
  const html = kinds.map((k) => {
    const times = (k.id === 'bake' && bakeTimes?.get(String(product.id))) || [];
    return times.length ? times.map((t) => button(k, t)).join('') : button(k);
  }).join('');
  return `${html}
    <button type="button" class="btn btn-secondary trolley-other">${kinds.length ? 'הכל / אחר' : '+ עגלה'}</button>`;
}

const VIEW_KEY = 'trolley-view';
function trolleyView() {
  try { return localStorage.getItem(VIEW_KEY) === 'products' ? 'products' : 'stages'; } catch { return 'stages'; }
}
function setTrolleyView(view) {
  try { localStorage.setItem(VIEW_KEY, view); } catch { /* בלי זיכרון — רק לא נזכר */ }
}

/** אילו קבוצות פתוחות, עד שסוגרים את האפליקציה: `אצווה|קבוצה` */
const openGroups = new Set();

const minutesLeft = (iso) => Math.max(1, Math.ceil((new Date(iso) - Date.now()) / 60000));

/** מה כתוב על העגלה: כמה נשאר, או מתי הגיעה למקום */
function tileNote(trolley) {
  const next = nextAutoStage(trolley);
  if (next) return `עוד ${minutesLeft(next.at)} דק׳`;
  if (trolley.stage === 'baking' && trolley.kind === 'bake' && !trolley.bakeMinutes) return 'חסר זמן';
  return timeLabel(trolley.log?.[trolley.log.length - 1]?.at);
}

function tileHTML(trolley, number, byProduct) {
  const stage = TROLLEY_STAGES[trolley.stage];
  const note = tileNote(trolley);
  return `
    <button type="button" class="trolley-tile trolley-stage--${escapeHtml(trolley.stage)}" data-trolley-id="${escapeHtml(trolley.id)}" aria-haspopup="dialog"
      aria-label="${escapeHtml(trolley.productName)}, עגלה ${number}, ${num(trolley.units)} יחידות, ${escapeHtml(stage?.label || '')}, ${note} — פרטים ועריכה">
      ${byProduct ? '' : `<span class="trolley-tile-name">${escapeHtml(trolley.productName)}</span>`}
      <b>${byProduct ? `${stage?.icon || ''} ` : ''}עגלה ${number}${trolley.fromManual ? ' *' : ''}</b>
      <span>${num(trolley.units)} יח׳</span>
      <span>${note}</span>
    </button>`;
}

const unitsSum = (list) => list.reduce((sum, t) => sum + Number(t.units || 0), 0);

/** לפי עגלות: קבוצה לכל מצב. לפי מוצרים: קבוצה לכל מוצר ויום, וכמה יש בכל מצב */
function trolleyGroups(list, byProduct) {
  const ofStage = (rows) => Object.keys(TROLLEY_STAGES)
    .map((id) => ({ id, ...TROLLEY_STAGES[id], rows: rows.filter((t) => t.stage === id) })).filter((g) => g.rows.length);
  if (!byProduct) {
    return ofStage(list).map((g) => {
      const ends = g.rows.map(nextAutoStage).filter(Boolean).map((n) => n.at).sort();
      return {
        key: g.id, rows: g.rows, stage: g.id, title: `${g.icon} ${g.label}`,
        side: `${ends.length ? `<span class="trolley-next">הקרובה בעוד ${minutesLeft(ends[0])} דק׳</span>` : ''}<b>${g.rows.length} · ${num(unitsSum(g.rows))} יח׳</b>`,
      };
    });
  }
  const groups = new Map();
  for (const t of list) {
    const key = `${t.productName}|${t.date}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(t);
  }
  return [...groups.entries()].map(([key, rows]) => ({
    key, rows, title: `${escapeHtml(rows[0].productName)}${rows[0].date !== todayISO() ? ` · ${formatDate(rows[0].date)}` : ''}`,
    side: ofStage(rows).map((g) => `<span class="trolley-stage trolley-stage--${g.id}" title="${g.label}" aria-label="${g.label} ${g.rows.length}">${g.icon} ${g.rows.length}</span>`).join(''),
  }));
}

function boardHTML(run) {
  const numbers = trolleyNumbers(run);
  // סדר קבוע לפי הרישום — עגלה לא קופצת ברשימה
  const list = liveTrolleys(run).sort((a, b) => String(a.at).localeCompare(String(b.at)) || numbers.get(a.id) - numbers.get(b.id));
  if (!list.length) return '';
  const byProduct = trolleyView() === 'products';
  return `
    <div class="trolley-views" role="group" aria-label="סידור העגלות">
      ${[['stages', 'לפי עגלות'], ['products', 'לפי מוצרים']].map(([id, label]) => `<button type="button" data-trolley-view="${id}" aria-pressed="${(id === 'products') === byProduct}">${label}</button>`).join('')}
    </div>
    ${trolleyGroups(list, byProduct).map((g) => {
    const open = openGroups.has(`${run.id}|${g.key}`);
    return `
    <div class="trolley-group">
      <button type="button" class="trolley-group-head${g.stage ? ` trolley-stage--${g.stage}` : ''}" data-trolley-group="${escapeHtml(g.key)}" aria-expanded="${open}">
        <span class="trolley-group-title"><span aria-hidden="true">${open ? '▾' : '◂'}</span> ${g.title}</span>
        <span class="trolley-group-side">${g.side}</span>
      </button>
      ${open ? `<div class="trolley-tiles">${g.rows.map((t) => tileHTML(t, numbers.get(t.id), byProduct)).join('')}</div>` : ''}
    </div>`;
  }).join('')}`;
}

export function trolleyPanelHTML(run, { products = [], selectedId = '', canAdd = true, plannedIds = new Set(), bakeTimes = new Map() } = {}) {
  const list = plannedFirst(trolleyProducts(products), plannedIds);
  const all = liveTrolleys(run);
  if (!list.length && !all.length) return '';
  const product = list.find((p) => String(p.id) === String(selectedId)) || list[0];
  return `
    <div class="trolley-panel" id="trolley-panel">
      <div class="trolley-head">
        <span class="trolley-title">🛒 עגלות · אצווה ${escapeHtml(run.batchNumber || '')}</span>
        ${all.length ? `<span class="trolley-total">${all.length} · ${num(unitsSum(all))} יח׳</span>` : ''}
      </div>
      ${canAdd && product ? `
        ${list.length > 1 ? `<select class="trolley-product" aria-label="מוצר">${planOptionsHTML(list, plannedIds, product.id)}</select>`
    : `<input type="hidden" class="trolley-product" value="${product.id}"><div class="trolley-single">${escapeHtml(product.name)}</div>`}
        <div class="trolley-buttons">${addButtonsHTML(product, bakeTimes)}</div>` : ''}
      <div class="trolley-board">${boardHTML(run)}</div>
    </div>`;
}

/** עגלה חלקית, או כל הכמות בעגלה אחת. כמות שכבר רשומה בתיעוד הייצור — משייכים בלי להוסיף */
function openOtherTrolley(run, product, entries, done, bakeTimes) {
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
      <div class="form-group" id="trolley-minutes-row" hidden><label for="trolley-minutes">זמן אפייה (דק׳)</label>
        <input type="number" id="trolley-minutes" inputmode="numeric" min="1" step="1">
        <p class="form-hint">נכנסת לאפייה עכשיו, ואז לבד: שעה המתנה ← הקפאה.</p></div>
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
  const minutes = document.getElementById('trolley-minutes');
  const kindInputs = [...document.querySelectorAll('input[name="trolley-kind"]')];
  const pickedKind = () => kindInputs.find((i) => i.checked)?.value;
  const startsBaking = () => pickedKind() === 'bake' && date.value === todayISO();
  const showMinutes = () => { document.getElementById('trolley-minutes-row').hidden = !startsBaking(); };
  [...kindInputs, date].forEach((el) => el.addEventListener('change', showMinutes));
  showMinutes();
  const known = bakeTimes?.get(String(product.id));
  const fillMinutes = (times) => { if (!minutes.value && times?.[0]) minutes.value = times[0].minutes; };
  // עד שהזמן נטען — בלי ערך, והרישום לוקח אותו מ«אפיות»
  let loaded = !!known;
  if (known) fillMinutes(known);
  else productBakeTimes(product.id).then((times) => { fillMinutes(times); loaded = true; }).catch(() => {});
  const save = document.getElementById('trolley-save');
  save?.addEventListener('click', async () => {
    save.disabled = true;
    try {
      const before = await productionSnapshot(run.id);
      await addTrolley(run.id, {
        productId: product.id,
        kind: pickedKind(),
        bakeMinutes: loaded || minutes.value ? minutes.value : undefined,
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

/** פרטי העגלה ועריכה — נפתח בלחיצה עליה */
function openTrolleyMenu(run, trolley, number, done) {
  const kind = TROLLEY_KINDS.find((k) => k.id === trolley.kind);
  const history = trolleyHistory(trolley);
  // נרשמה ומיד נכנסה לתנור — השורה «נרשמה» לא מוסיפה כלום
  const shown = history.filter((h) => h.current || h.stage !== 'made' || h.minutes > 0);
  const next = nextAutoStage(trolley);
  const bakeIndex = editableBakeIndex(trolley);
  const bakeStart = bakeIndex >= 0 ? trolley.log[bakeIndex].at.slice(0, 16) : '';
  const stageName = (id) => `${TROLLEY_STAGES[id]?.icon || ''} ${escapeHtml(TROLLEY_STAGES[id]?.label || '')}`;
  let auto = '';
  if (next) auto = `${stageName(next.stage)} לבד בשעה <b>${next.at.slice(11, 16)}</b>${next.stage === 'rest' ? `, ואחרי ${TROLLEY_REST_MINUTES} דק׳ ${stageName('freezer')}` : ''}`;
  else if (trolley.autoOff) auto = 'המעבר האוטומטי בוטל. מעבירים ביד.';
  else if (trolley.stage === 'baking' && trolley.kind === 'bake') auto = 'חסר זמן אפייה. רושמים אותו למטה, והעגלה תמשיך לבד.';
  openModal({
    title: `${trolley.productName} · עגלה ${number}`,
    bodyHTML: `
      <p class="trolley-facts">${escapeHtml(kind?.label || '')} · ${num(trolley.units)} יח׳ · ${formatDate(trolley.date)} · אצווה ${escapeHtml(run.batchNumber || '')}${trolley.fromManual ? ' · * הכמות מתיעוד הייצור' : ''}</p>
      ${auto ? `<p class="trolley-auto">${auto}</p>` : ''}
      <div class="trolley-form-row">
        <div class="form-group"><label for="trolley-edit-units">כמה יח׳</label>
          <input type="number" id="trolley-edit-units" inputmode="numeric" min="1" step="1" value="${Number(trolley.units)}"></div>
        ${bakeIndex >= 0 ? `
        <div class="form-group"><label for="trolley-edit-minutes">זמן אפייה (דק׳)</label>
          <input type="number" id="trolley-edit-minutes" inputmode="numeric" min="1" step="1" value="${trolley.bakeMinutes || ''}"></div>
        <div class="form-group trolley-form-wide"><label for="trolley-edit-start">נכנסה לתנור</label>
          <input type="datetime-local" id="trolley-edit-start" value="${bakeStart}"></div>` : ''}
      </div>
      <div class="trolley-places-title">להעביר ביד</div>
      <div class="trolley-places" role="group" aria-label="איפה העגלה עכשיו">
        ${Object.keys(TROLLEY_STAGES).map((id) => `<button type="button" class="trolley-stage trolley-stage--${id} trolley-pick" data-to="${id}"${id === trolley.stage ? ' disabled aria-current="true"' : ''}>${stageName(id)}${id === trolley.stage ? ' ✓' : ''}</button>`).join('')}
      </div>
      <table class="trolley-log">
        <caption>איפה הייתה</caption>
        <tbody>${shown.map((h) => `<tr><td>${stageName(h.stage)}${h.auto ? ' <small>אוטומטי</small>' : ''}</td><td>${h.at.slice(8, 10)}/${h.at.slice(5, 7)} ${h.at.slice(11, 16)}</td><td>${durationLabel(h.minutes)}${h.current && h.minutes != null ? ' עד עכשיו' : ''}</td></tr>`).join('')}</tbody>
      </table>
      <div class="trolley-menu-actions">
        ${history.length > 1 ? '<button type="button" class="btn btn-secondary" id="trolley-back">↩ מחק מעבר אחרון</button>' : ''}
        <button type="button" class="btn btn-danger" id="trolley-cancel">ביטול העגלה</button>
      </div>`,
    footerHTML: `<button type="button" class="btn btn-secondary modal-cancel">סגור</button>
      <button type="button" class="btn btn-primary" id="trolley-edit-save">שמור</button>`,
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
  onClick(byId('trolley-edit-save'), async () => {
    const change = {};
    const units = byId('trolley-edit-units').value;
    if (units !== String(Number(trolley.units))) change.units = units;
    const minutes = byId('trolley-edit-minutes')?.value;
    if (minutes !== undefined && minutes !== String(trolley.bakeMinutes || '')) change.bakeMinutes = minutes;
    const start = byId('trolley-edit-start')?.value;
    if (start !== undefined && start !== bakeStart) change.bakeStart = start;
    if (!Object.keys(change).length) return '';
    await editTrolley(run.id, trolley.id, change);
    return `עגלה ${number} עודכנה ✓`;
  });
  onClick(byId('trolley-back'), async () => { await undoTrolleyStage(run.id, trolley.id); return 'המעבר האחרון נמחק'; });
  onClick(byId('trolley-cancel'), async () => { await cancelTrolley(run.id, trolley.id); return trolley.fromManual ? 'העגלה בוטלה. הכמות בייצור נשארה' : 'העגלה בוטלה והכמות ירדה מהייצור'; });
}

/** כבר נרשמה היום כמות ביד — שואלים, כדי שהעגלות לא ייספרו פעמיים */
function okToAdd(run, entries, product) {
  const free = manualUnitsFree(run, entries, product, todayISO());
  if (!free || (run.trolleys || []).some((t) => !t.deleted && !t.fromManual && t.date === todayISO() && t.productName === product.name)) return true;
  return confirm(`ל${product.name} כבר נרשמו היום ${num(free)} יח׳ בלי עגלות. העגלה תתווסף עליהן. להמשיך?\n\nכדי לשים את הכמות הקיימת בעגלה — «הכל / אחר».`);
}

export function bindTrolleyPanel(container, run, { products = [], entries = [], bakeTimes = new Map(), onSelect = () => {}, rerender }) {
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
      await addTrolley(run.id, { productId: select.value, kind: btn.dataset.kind, units: btn.dataset.units, ...(btn.dataset.minutes ? { bakeMinutes: btn.dataset.minutes } : {}) });
      await joinRunPlan(run.id, select.value);
      const missing = btn.dataset.kind === 'bake' && !btn.dataset.minutes;
      done(`נרשמה עגלה · ${num(btn.dataset.units)} יח׳ ✓${btn.dataset.kind === 'bake' ? ` · 🔥 באפייה${missing ? ', חסר זמן אפייה' : ''}` : ''}`, before);
    })));
    panel.querySelector('.trolley-other')?.addEventListener('click', () => openOtherTrolley(run, byId(select.value), entries, done, bakeTimes));
  };
  if (select) bindAdd();
  select?.addEventListener('change', () => {
    onSelect(select.value);
    panel.querySelector('.trolley-buttons').innerHTML = addButtonsHTML(byId(select.value), bakeTimes);
    bindAdd();
  });
  bindBoard(panel.querySelector('.trolley-board'), run, done);
}

/** הרשימה מצוירת מחדש לבד — עגלה עוברת שלב והדקות יורדות בלי לגעת במסך */
function bindBoard(board, run, done) {
  if (!board) return;
  let drawn = boardHTML(run);
  const draw = () => {
    const html = boardHTML(run);
    if (html === drawn) return;
    const focused = board.contains(document.activeElement) ? { ...document.activeElement.dataset } : null;
    drawn = html;
    board.innerHTML = html;
    if (focused) {
      [...board.querySelectorAll('button')].find((b) => Object.entries(focused).every(([k, v]) => b.dataset[k] === v))?.focus({ preventScroll: true });
    }
  };
  board.addEventListener('click', (event) => {
    const btn = event.target.closest('button');
    if (!btn) return;
    if (btn.dataset.trolleyView) {
      setTrolleyView(btn.dataset.trolleyView);
      draw();
    } else if (btn.dataset.trolleyGroup) {
      const key = `${run.id}|${btn.dataset.trolleyGroup}`;
      if (!openGroups.delete(key)) openGroups.add(key);
      draw();
    } else if (btn.dataset.trolleyId) {
      const trolley = liveTrolleys(run).find((t) => t.id === btn.dataset.trolleyId);
      if (trolley) openTrolleyMenu(run, trolley, trolleyNumbers(run).get(trolley.id), done);
    }
  });
  const timer = setInterval(() => {
    if (!board.isConnected) clearInterval(timer);
    else if (!document.hidden) draw();
  }, 10000);
}
