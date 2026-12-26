/** חלון «הצע תוכנית» (מגרסה 793): רשימה מוכנה, מתקנים מה שצריך, ולחיצה אחת מוסיפה לתוכנית */
import { escapeHtml, addDaysISO, showToast, weekDayLabels, productRecordUsesKg } from '../utils.js?v=803';
import { openModal, closeModal } from '../modal.js?v=803';
import { loadWeekSuggestion, saveWeekFill, splitQty } from '../week-fill.js?v=803';

const SHORT_DAYS = ['א׳', 'ב׳', 'ג׳', 'ד׳', 'ה׳', 'ו׳', 'שבת'];
const shortDate = (iso) => `${Number(iso.slice(8, 10))}.${Number(iso.slice(5, 7))}`;
const everyText = (n) => (n == null ? 'יוצר בשבוע אחד בלבד' : n === 1 ? 'כל שבוע' : n === 2 ? 'כל שבועיים' : `כל ${n} שבועות`);

function daysText(row, qty) {
  const parts = splitQty(qty, row.days);
  if (parts.length < 2) return `יום ${weekDayLabels()[(parts[0] || row.days[0]).day]}`;
  return parts.map((p) => `${SHORT_DAYS[p.day]} ${p.qty.toLocaleString('he-IL')}`).join(' · ');
}

function rowHTML(row, i) {
  const unit = productRecordUsesKg(row.product) ? 'ק״ג' : 'יח׳';
  return `
    <div class="wfill-row">
      <label><input type="checkbox" data-fill-on="${i}"${row.due ? ' checked' : ''}>
        <span><b>${escapeHtml(row.name)}</b><small><span data-fill-days="${i}">${daysText(row, row.qty)}</span></small>
        <small>${everyText(row.every)}, לאחרונה ${shortDate(row.last)}</small></span></label>
      <input type="number" inputmode="numeric" min="0" step="1" value="${row.qty}" data-fill-qty="${i}" aria-label="כמות ${escapeHtml(row.name)}"><i>${unit}</i>
    </div>`;
}

export async function openWeekFill(targetWeek, today, onSaved) {
  const { rows, planned } = await loadWeekSuggestion(targetWeek, today);
  if (!rows.length) {
    showToast(planned ? 'כל המוצרים הרגילים כבר בתוכנית' : 'אין מספיק רישומי ייצור כדי להציע תוכנית');
    return;
  }
  const due = rows.filter((r) => r.due).length;
  const list = (from, to) => rows.slice(from, to).map((r, i) => rowHTML(r, from + i)).join('');
  openModal({
    title: `הצעה לשבוע ${shortDate(targetWeek)} עד ${shortDate(addDaysISO(targetWeek, 6))}`,
    bodyHTML: `
      <p class="form-hint wfill-hint">לפי 8 השבועות האחרונים: כל כמה זמן מייצרים כל מוצר, וכמה.${planned ? ` ${planned === 1 ? 'מוצר אחד שכבר בתוכנית לא מופיע' : `${planned} מוצרים שכבר בתוכנית לא מופיעים`}.` : ''}</p>
      ${due ? `<h4 class="wfill-title">הגיע הזמן לייצר (${due})</h4>${list(0, due)}` : '<p class="form-hint">לפי הקצב, אין מוצר שהגיע זמנו השבוע.</p>'}
      ${rows.length > due ? `<details class="wfill-more"${due ? '' : ' open'}><summary>עוד מוצרים (${rows.length - due})</summary>${list(due, rows.length)}</details>` : ''}`,
    footerHTML: `<button type="button" class="btn btn-secondary modal-cancel">ביטול</button>
      <button type="button" class="btn btn-primary" id="wfill-save"></button>`,
  });
  const body = document.getElementById('modal-body');
  const save = document.getElementById('wfill-save');
  const at = (kind, i) => body.querySelector(`[data-fill-${kind}="${i}"]`);
  const picks = () => rows.map((r, i) => ({ productId: r.productId, days: r.days, on: at('on', i).checked, qty: Math.round(Number(at('qty', i).value) || 0) }))
    .filter((x) => x.on && x.qty > 0);
  const paint = () => {
    const n = picks().length;
    save.textContent = n ? `הוסף לתוכנית (${n})` : 'הוסף לתוכנית';
    save.disabled = !n;
  };
  body.querySelectorAll('[data-fill-qty]').forEach((input) => input.addEventListener('input', () => {
    const i = Number(input.dataset.fillQty);
    at('on', i).checked = Number(input.value) > 0;
    at('days', i).textContent = daysText(rows[i], input.value);
    paint();
  }));
  body.querySelectorAll('[data-fill-on]').forEach((box) => box.addEventListener('change', paint));
  document.querySelector('#modal-overlay .modal-cancel')?.addEventListener('click', closeModal);
  save.addEventListener('click', async () => {
    if (save.disabled) return;
    const chosen = picks();
    save.disabled = true;
    try {
      const added = await saveWeekFill(targetWeek, chosen);
      closeModal();
      showToast(added === 1 ? 'מוצר אחד נוסף לתוכנית ✓' : `${added} מוצרים נוספו לתוכנית ✓`);
      onSaved?.();
    } catch (err) {
      save.disabled = false;
      showToast(err.message || 'שגיאה');
    }
  });
  paint();
}
