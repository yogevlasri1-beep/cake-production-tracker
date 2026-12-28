/** «באילו חומרים משתמשים?» — בפתיחת תזרים מוצר. לחיצה אחת, בלי כמות. */
import { closeModal, openModal } from '../modal.js?v=812';
import { planMaterials, suggestedMaterials } from '../planned-materials.js?v=812';
import { escapeHtml, formatDate, formatDecimal, showToast, todayISO } from '../utils.js?v=812';

export function batchText(b, today = todayISO()) {
  const kg = b.remainingKg != null ? `נשאר ${formatDecimal(b.remainingKg)} ק״ג`
    : (b.estimateKg > 0 ? `בעבודה · כ־${formatDecimal(b.estimateKg)} ק״ג` : 'בעבודה');
  const expired = b.expiresAt && b.expiresAt < today;
  return `<bdi>${escapeHtml(b.code)}</bdi> · ${kg}${b.expiresAt ? ` · <span class="${expired ? 'pm-lot-bad' : ''}">${expired ? '⛔ פג תוקף' : 'תוקף'} ${formatDate(b.expiresAt)}</span>` : ''}`;
}

/** @returns {Promise<boolean>} נפתח חלון. preferCode — אצווה שממנה הגענו, מסומנת במקום הישנה ביותר */
export async function openPlannedMaterials(run, { onDone, preferCode = '' } = {}) {
  const sources = await suggestedMaterials(run.flowId);
  if (!sources.length) return false;
  openModal({
    title: '🥣 באילו חומרים משתמשים?',
    bodyHTML: `
      <p class="form-hint" style="margin-top:0">את הכמות רושמים רק בסיום. מסומנת האצווה עם התוקף הישן ביותר.</p>
      ${sources.map((s) => {
    const picked = Math.max(0, s.batches.findIndex((b) => b.code === preferCode));
    return `
      <fieldset class="plm-source"><legend>${escapeHtml(s.flow.name)}</legend>
        ${s.batches.map((b, i) => `<label class="plm-batch"><input type="checkbox" value="${escapeHtml(b.code)}" data-flow-name="${escapeHtml(s.flow.name)}"${i === picked ? ' checked' : ''}><span>${batchText(b)}</span></label>`).join('')}
      </fieldset>`;
  }).join('')}`,
    footerHTML: `
      <button type="button" class="btn btn-secondary modal-cancel">לא עכשיו</button>
      <button type="button" class="btn btn-primary" id="plm-save">🥣 שייך</button>`,
  });
  document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);
  const btn = document.getElementById('plm-save');
  btn.addEventListener('click', async () => {
    if (btn.disabled) return;
    btn.disabled = true;
    const items = [...document.querySelectorAll('.plm-batch input:checked')].map((el) => ({ code: el.value, flowName: el.dataset.flowName }));
    try {
      if (items.length) await planMaterials(run.id, items);
      closeModal();
      if (items.length) showToast(items.length === 1 ? '🥣 שויך חומר אחד. הכמות בסיום ✓' : `🥣 שויכו ${items.length} אצוות. הכמות בסיום ✓`);
      onDone?.();
    } catch (err) {
      btn.disabled = false;
      showToast(err.message || 'שגיאה');
    }
  });
  return true;
}
