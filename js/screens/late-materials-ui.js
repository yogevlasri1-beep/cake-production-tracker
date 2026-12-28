/** «לעדכן גם את החומרים?» אחרי שינוי ייצור באצווה שכבר הסתיימה. החישוב והרישום: js/late-materials.js */
import { applyLateMaterials, lateMaterialsInfo } from '../late-materials.js?v=820';
import { openModal, closeModal } from '../modal.js?v=820';
import { requestAutoBackupNow } from '../backup-service.js?v=820';
import { escapeHtml, formatDecimal, showToast } from '../utils.js?v=820';

const signed = (n) => `${n > 0 ? '+' : '−'}${formatDecimal(Math.abs(n))}`;
const modalOpen = () => !document.getElementById('modal-overlay')?.classList.contains('hidden');

function rowHTML(r) {
  const calc = r.lines.map((l) => `${formatDecimal(Math.abs(l.qty))} ${escapeHtml(l.name)} × ${formatDecimal(Math.round(l.per * 1000) / 1000)}`).join(' + ');
  const short = r.want > r.kg + 0.0005 ? `<span class="pm-lot-bad">${r.add ? `צריך ${formatDecimal(r.want)}, נשאר ${formatDecimal(r.max)} ק״ג` : `נרשמו רק ${formatDecimal(r.max)} ק״ג`}</span>` : '';
  const what = r.add ? (r.kind === 'flow' ? 'נכנס עוד למוצר' : 'יורד עוד מהמלאי') : (r.kind === 'flow' ? 'חוזר לאצוות החומר' : 'חוזר למלאי');
  const can = r.kg > 0;
  return `
    <div class="fm-ready" data-key="${escapeHtml(r.key)}">
      <label class="fm-ready-name"><input type="checkbox"${can ? ' checked' : ' disabled'}><span>${r.add ? '➕' : '➖'} ${escapeHtml(r.name)}</span></label>
      <input type="number" class="fm-ready-kg" min="0.001" step="any" inputmode="decimal" value="${r.kg}"${can ? '' : ' disabled'} aria-label="ק״ג ${escapeHtml(r.name)}"><span>ק״ג</span>
      <small>${[what, calc, short].filter(Boolean).join(' · ')}</small>
    </div>`;
}

/**
 * before = מה ש-productionSnapshot החזיר לפני השינוי. null = האצווה פתוחה, לא שואלים.
 * onDone נקרא רק אם החומרים עודכנו.
 */
export async function askLateMaterials(runId, before, onDone) {
  if (!before) return;
  let info = null;
  try {
    info = await lateMaterialsInfo(runId, before);
  } catch (err) {
    console.warn('late materials', err);
    showToast('הייצור נשמר. את החומרים מעדכנים ב«מנות»');
    return;
  }
  if (!info) return;
  const unknown = info.unknown.length ? `לא חושב לבד: ${info.unknown.join(', ')}. מעדכנים ב«מנות»` : '';
  if (!info.rows.some((r) => r.kg > 0)) {
    const empty = info.rows.map((r) => r.name).join(', ');
    showToast([empty ? `לא נשאר מה להוסיף: ${empty}` : '', unknown].filter(Boolean).join(' · '));
    return;
  }
  // מחיקה נכתבת אחרי 6 שניות: לא דורסים חלון שנפתח בינתיים
  while (modalOpen()) await new Promise((r) => { setTimeout(r, 400); });
  openModal({
    title: 'לעדכן גם את החומרים?',
    bodyHTML: `
      <p style="margin:0 0 8px">האצווה כבר הסתיימה, והייצור השתנה: <b>${info.changed.map((c) => `<bdi>${signed(c.qty)}</bdi> ${c.usesKg ? 'ק״ג ' : ''}${escapeHtml(c.name)}`).join(', ')}</b></p>
      <div class="fm-box">${info.rows.map(rowHTML).join('')}</div>
      ${unknown ? `<p class="stock-out" style="margin:4px 0">⚠ ${escapeHtml(unknown)}</p>` : ''}`,
    footerHTML: `
      <button type="button" class="btn btn-secondary modal-cancel">לא, רק הייצור</button>
      <button type="button" class="btn btn-primary" id="late-materials-save">✓ עדכן חומרים</button>`,
  });
  const body = document.getElementById('modal-body');
  document.querySelector('#modal-overlay .modal-cancel')?.addEventListener('click', closeModal);
  const save = document.getElementById('late-materials-save');
  save.addEventListener('click', async () => {
    if (save.disabled) return;
    save.disabled = true;
    try {
      const picks = info.rows.map((row) => ({ row, el: body.querySelector(`[data-key="${CSS.escape(row.key)}"]`) }))
        .filter(({ el }) => el.querySelector('input[type="checkbox"]').checked)
        .map(({ row, el }) => ({ row, kg: Number(el.querySelector('.fm-ready-kg').value) }));
      const notes = await applyLateMaterials(info, picks);
      closeModal();
      if (picks.length) showToast(['החומרים עודכנו ✓', ...notes].join(' · '));
      requestAutoBackupNow().catch(() => {});
      await onDone?.();
    } catch (err) {
      save.disabled = false;
      showToast(err.message || 'שגיאה');
    }
  });
}
