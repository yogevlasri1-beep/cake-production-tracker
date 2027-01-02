/**
 * «תיעוד ייצור» (מגרסה 713): כל רישומי הייצור של יום או חודש, עם מספר האצווה.
 * נפתח ממספר היחידות במסך הבית. מתקן ומוחק את אותו רישום שנכתב באצווה — אין כאן רישום נוסף.
 */
import { sortCategoriesByCatalog } from '../catalog-order.js?v=822';
import {
  db, getCategories, getProducts, getEntriesForDate, getEntriesForMonth, getProductionTotals,
  isWasteProductionEntry, WASTE_REASONS, updateProductionEntry, deleteProductionEntryFully,
} from '../db.js?v=822';
import {
  escapeHtml, showToast, formatMoney, formatDecimal, formatDateHebrew, formatProductQuantity,
  monthLabel, productRecordUsesKg,
} from '../utils.js?v=822';
import { deleteWithUndo, isDeletePending } from '../undo-delete.js?v=822';
import { buildProductMap, mapGetById, compareReportProducts, productAtDate, productProductionValue } from '../calc.js?v=822';
import { openModal, closeModal, openActionsMenu } from '../modal.js?v=822';
import { requestAutoBackupNow } from '../backup-service.js?v=822';
import { productionSnapshot } from '../late-materials.js?v=822';
import { askLateMaterials } from './late-materials-ui.js?v=822';
import { runCode } from './home-cards.js?v=822';

const shortDay = (iso) => {
  const [, m, d] = String(iso).split('-').map(Number);
  return `${new Date(`${iso}T12:00:00`).toLocaleDateString('he-IL', { weekday: 'long' }).replace('יום ', '')} ${d}.${m}`;
};
const units = (n) => (Number(n) || 0).toLocaleString('he-IL', { maximumFractionDigits: 2 });
const countText = (n) => (n === 1 ? 'רישום אחד' : `${n} רישומים`);

/** תיקון כמות / פחת של רישום קיים. אותו חלון גם באצווה וגם כאן */
export function openEntryEditor(entry, product, { onSaved } = {}) {
  const isKg = productRecordUsesKg(product);
  openModal({
    title: `תיקון · ${product?.name || entry.productName || 'מוצר'}`,
    bodyHTML: `
      <div class="form-group">
        <label for="entry-edit-qty">${isKg ? 'משקל (ק"ג)' : "כמות (יח')"}</label>
        <input type="number" id="entry-edit-qty" inputmode="decimal" min="${isKg ? '0.001' : '1'}" step="${isKg ? '0.001' : '1'}" value="${Number(entry.quantity) || ''}">
      </div>
      <label class="checkbox-row flow-prod-waste-row">
        <input type="checkbox" id="entry-edit-waste"${isWasteProductionEntry(entry, product) ? ' checked' : ''}>
        <span>פחת מוצר — לא למכירה</span>
      </label>
      <div class="form-group" id="entry-edit-reason-box">
        <label for="entry-edit-reason">סיבה</label>
        <select id="entry-edit-reason"><option value="">לא נרשמה</option>${WASTE_REASONS.map((r) => `<option${r === entry.wasteReason ? ' selected' : ''}>${r}</option>`).join('')}</select>
      </div>`,
    footerHTML: `
      <button type="button" class="btn btn-secondary modal-cancel">ביטול</button>
      <button type="button" class="btn btn-primary" id="entry-edit-save">שמור</button>`,
  });
  document.querySelector('#modal-overlay .modal-cancel')?.addEventListener('click', closeModal);
  const wasteBox = document.getElementById('entry-edit-waste');
  const paintReason = () => { document.getElementById('entry-edit-reason-box').hidden = !wasteBox.checked; };
  wasteBox.addEventListener('change', paintReason);
  paintReason();
  const save = document.getElementById('entry-edit-save');
  save?.addEventListener('click', async () => {
    if (save.disabled) return;
    save.disabled = true;
    try {
      const before = await productionSnapshot(entry.runId);
      await updateProductionEntry(entry.id, {
        quantity: document.getElementById('entry-edit-qty').value,
        isWaste: !!wasteBox.checked,
        wasteReason: document.getElementById('entry-edit-reason').value,
      });
      closeModal();
      showToast('עודכן ✓');
      requestAutoBackupNow().catch(() => {});
      await onSaved?.();
      askLateMaterials(entry.runId, before, onSaved);
    } catch (err) {
      save.disabled = false;
      showToast(err.message || 'שגיאה');
    }
  });
}

async function openRun(run) {
  const main = document.getElementById('main-content');
  if (run.date) main.dataset.selectedDate = run.date;
  main.dataset.view = 'run';
  main.dataset.runId = run.id;
  const { navigate } = await import('../app.js?v=822');
  await navigate('process');
}

/**
 * @param period התקופה שמסך הבית מציג: { isDay, day, monthIso, label, dateBarHTML }
 * @param linkEntries מחבר רישומים מהענן למוצרים שבמכשיר (אותו כלל כמו בבית)
 */
export async function renderProductionLog(container, { period, linkEntries, bindDateBar, onBack }) {
  const { isDay, day, monthIso } = period;
  const [year, month] = monthIso.split('-').map(Number);
  const [categories, products, raw] = await Promise.all([
    getCategories(), getProducts(), isDay ? getEntriesForDate(day) : getEntriesForMonth(year, month),
  ]);
  sortCategoriesByCatalog(categories);
  const productMap = buildProductMap(products);
  const all = linkEntries(raw, products, categories).filter((e) => !isDeletePending(`entry-${e.id}`));
  const productOf = (e) => mapGetById(productMap, e.productId);
  const catId = Number(container.dataset.homeLogCategory) || 0;
  const entries = all
    .filter((e) => productOf(e) || String(e.productName || '').trim())
    .filter((e) => !catId || Number(productOf(e)?.categoryId) === catId)
    .sort((a, b) => b.date.localeCompare(a.date)
      || compareReportProducts(productOf(a) || {}, productOf(b) || {}, categories)
      || Number(!!a.isWaste) - Number(!!b.isWaste));
  const totals = await getProductionTotals(entries, productMap);
  const runIds = [...new Set(entries.map((e) => Number(e.runId)).filter(Boolean))];
  const runs = new Map((await db.productionRuns.bulkGet(runIds)).filter(Boolean).map((r) => [Number(r.id), r]));
  const usedCats = categories.filter((c) => c.id === catId || all.some((e) => Number(productOf(e)?.categoryId) === Number(c.id)));
  const isWaste = (e) => isWasteProductionEntry(e, productOf(e));

  const entryRow = (e) => {
    const product = productAtDate(productOf(e), e.date);
    const code = runCode(runs.get(Number(e.runId)));
    const waste = isWaste(e);
    const sub = [
      waste ? `פחת${e.wasteReason ? `: ${escapeHtml(e.wasteReason)}` : ''}` : '',
      code ? `אצווה <bdi dir="ltr">${escapeHtml(code)}</bdi>` : 'בלי אצווה',
      e.trolleyIds?.length ? 'סכום העגלות' : '',
    ].filter(Boolean).join(' · ');
    const value = product && !waste ? productProductionValue(product, { [Number(product.id)]: e.quantity }).value : null;
    return `
      <button type="button" class="mg-row plog-row${waste ? ' is-waste' : ''}" data-log-entry="${e.id}">
        <span><b>${escapeHtml(product?.name || e.productName)}</b><small>${sub}</small></span>
        <span class="plog-num"><b>${product ? formatProductQuantity(product, e.quantity) : formatDecimal(e.quantity)}</b>${value != null ? `<small>${formatMoney(Math.round(value))}</small>` : ''}</span>
        <i aria-hidden="true">⋯</i>
      </button>`;
  };

  const openDays = new Set(String(container.dataset.homeLogDays || '').split(',').filter(Boolean));
  let listHTML;
  if (!entries.length) {
    listHTML = `<p class="plog-empty">${catId ? 'אין רישומים בקטגוריה הזו' : `אין רישומי ייצור ${isDay ? 'ביום זה' : 'בחודש זה'}`}</p>`;
  } else if (isDay) {
    listHTML = `<div class="mg-rows">${entries.map(entryRow).join('')}</div>`;
  } else {
    const byDay = new Map();
    for (const e of entries) byDay.set(e.date, [...(byDay.get(e.date) || []), e]);
    const days = await Promise.all([...byDay].map(async ([date, rows]) => {
      const sum = await getProductionTotals(rows, productMap);
      return `
        <details class="plog-day" data-log-day="${date}"${openDays.has(date) ? ' open' : ''}>
          <summary><b>${shortDay(date)}</b><span>${countText(rows.length)}</span><strong>${units(sum.total)} יח'</strong><i aria-hidden="true"></i></summary>
          ${rows.map(entryRow).join('')}
        </details>`;
    }));
    listHTML = `<div class="mg-rows">${days.join('')}</div>`;
  }

  document.getElementById('page-title').textContent = 'תיעוד ייצור';
  document.getElementById('page-subtitle').textContent = isDay ? formatDateHebrew(day) : monthLabel(year, month);

  container.innerHTML = `
    <div class="plog">
      <div class="run-top mg-top">
        <button type="button" class="run-icon-btn" data-log-back aria-label="חזרה לבית">→</button>
        <div class="run-top-name"><h2>תיעוד ייצור</h2></div>
        <select class="plog-cat" aria-label="קטגוריה"><option value="">כל הקטגוריות</option>${usedCats.map((c) => `<option value="${c.id}"${Number(c.id) === catId ? ' selected' : ''}>${escapeHtml(c.name)}</option>`).join('')}</select>
      </div>
      ${period.dateBarHTML}
      <p class="plog-sum">סה״כ <b>${units(totals.total)} יח'</b> · ${formatMoney(Math.round(Number(totals.totalValue) || 0))}${totals.wasteQty > 0 ? ` <span>פחת ${formatDecimal(totals.wasteQty)}</span>` : ''}</p>
      ${listHTML}
    </div>`;

  const again = () => renderProductionLog(container, { period, linkEntries, bindDateBar, onBack });
  bindDateBar(container);
  container.querySelector('[data-log-back]').addEventListener('click', onBack);
  container.querySelector('.plog-cat').addEventListener('change', (e) => {
    container.dataset.homeLogCategory = e.target.value;
    again();
  });
  container.querySelectorAll('[data-log-day]').forEach((el) => el.addEventListener('toggle', () => {
    const keys = new Set(String(container.dataset.homeLogDays || '').split(',').filter(Boolean));
    if (el.open) keys.add(el.dataset.logDay); else keys.delete(el.dataset.logDay);
    container.dataset.homeLogDays = [...keys].join(',');
  }));
  container.querySelectorAll('[data-log-entry]').forEach((btn) => btn.addEventListener('click', () => {
    const entry = entries.find((e) => String(e.id) === btn.dataset.logEntry);
    const product = productOf(entry);
    const run = runs.get(Number(entry.runId));
    const fromTrolleys = !!entry.trolleyIds?.length;
    const name = product?.name || entry.productName;
    const what = `${name} · ${product ? formatProductQuantity(product, entry.quantity) : formatDecimal(entry.quantity)} · ${shortDay(entry.date)}`;
    const actions = [
      run && ['open', fromTrolleys ? '📂 פתח את האצווה (הכמות מגיעה מעגלות)' : '📂 פתח את האצווה'],
      !fromTrolleys && product && ['edit', '✏️ תקן כמות'],
      !fromTrolleys && ['delete', '🗑 מחק רישום', true],
    ].filter(Boolean);
    if (!actions.length) return showToast('הכמות מגיעה מעגלות. משנים אותה באצווה');
    openActionsMenu(what, actions, async (act) => {
      if (act === 'open') return openRun(run);
      if (act === 'edit') return openEntryEditor(entry, product, { onSaved: again });
      await deleteWithUndo({
        text: what,
        key: `entry-${entry.id}`,
        root: container,
        commit: async () => {
          const before = await productionSnapshot(entry.runId);
          await deleteProductionEntryFully(entry.id);
          requestAutoBackupNow().catch(() => {});
          askLateMaterials(entry.runId, before);
        },
        refresh: again,
        onUndo: again,
      });
      return again();
    });
    return undefined;
  }));
}
