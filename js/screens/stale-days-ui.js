/**
 * עריכת מספר הימים שאחריהם אצווה פתוחה מסומנת במסך הבית.
 */
import { openModal, closeModal } from '../modal.js?v=692';
import { showToast } from '../utils.js?v=692';
import { getStaleAlertDays, setRunSettings, sanitizeStaleDays } from '../db.js?v=692';

export async function openStaleDaysEditor({ onSaved } = {}) {
  const cur = await getStaleAlertDays();
  openModal({
    title: '⏳ התראה על אצווה פתוחה',
    bodyHTML: `
      <p class="form-hint">אחרי כמה ימים אצווה שעדיין פתוחה תופיע במסך הבית.</p>
      <div class="form-group">
        <label for="stale-product-days">תזרים מוצר — ימים</label>
        <input type="number" id="stale-product-days" min="1" max="60" step="1" inputmode="numeric" value="${cur.productDays}">
      </div>
      <div class="form-group">
        <label for="stale-process-days">חומר בתהליך — ימים</label>
        <input type="number" id="stale-process-days" min="1" max="60" step="1" inputmode="numeric" value="${cur.processDays}">
      </div>`,
    footerHTML: `
      <button type="button" class="btn btn-primary" id="stale-days-save">שמור</button>
      <button type="button" class="btn btn-secondary" id="stale-days-cancel">ביטול</button>`,
  });
  document.getElementById('stale-days-cancel')?.addEventListener('click', () => closeModal());
  document.getElementById('stale-days-save')?.addEventListener('click', async (e) => {
    const productDays = sanitizeStaleDays(document.getElementById('stale-product-days')?.value, null);
    const processDays = sanitizeStaleDays(document.getElementById('stale-process-days')?.value, null);
    if (productDays == null || processDays == null) { showToast('מספר ימים בין 1 ל-60'); return; }
    e.currentTarget.disabled = true;
    try {
      await setRunSettings({ staleProductDays: productDays, staleProcessDays: processDays });
      closeModal();
      showToast('נשמר ✓');
      onSaved?.();
    } catch (err) {
      e.currentTarget.disabled = false;
      showToast(err.message || 'שמירה נכשלה');
    }
  });
}
