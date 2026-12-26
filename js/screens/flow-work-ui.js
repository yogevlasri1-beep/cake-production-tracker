/** «דקות עבודה»: טבלה אחת לכל התזרימים. המקום היחיד שבו רושמים עובדים ודקות לאצווה. */
import { db, setFlowWork } from '../db.js?v=805';
import { openModal, closeModal } from '../modal.js?v=805';
import { escapeAttr, escapeHtml, showToast, todayISO } from '../utils.js?v=805';
import { lastMonths } from '../report-overview.js?v=805';
import { MAX_MONTHS } from '../true-cost.js?v=805';
import { canManageFlows, PERMISSION_DENIED_MESSAGE } from '../permissions.js?v=805';
import { getCurrentUserRole, isCurrentUserReadOnly } from '../auth.js?v=805';

/** מה שהוקלד ולא נשמר נשאר גם אם החלון נסגר בטעות */
const drafts = new Map();

/** תזרימים לפי כמה אצוות היו ב-3 החודשים, הנפוץ למעלה */
export function flowWorkRows(flows, runs, from) {
  const counts = new Map();
  for (const r of runs) {
    if (String(r.date || r.startedAt || '').slice(0, 7) >= from) counts.set(Number(r.flowId), (counts.get(Number(r.flowId)) || 0) + 1);
  }
  return flows.map((flow) => ({ flow, batches: counts.get(Number(flow.id)) || 0 }))
    .sort((a, b) => b.batches - a.batches || String(a.flow.name).localeCompare(String(b.flow.name), 'he'));
}

const batchText = (n) => (n === 0 ? 'אין אצוות' : n === 1 ? 'אצווה אחת' : `${n} אצוות`);

function rowHTML({ flow, batches }) {
  const v = drafts.get(flow.id) || { workers: flow.workers ?? '', workMinutes: flow.workMinutes ?? '' };
  const input = (key, label, suffix) => `<label class="qf-field"><input type="number" inputmode="decimal" min="0" step="any" data-key="${key}" value="${escapeAttr(v[key])}" aria-label="${escapeAttr(`${label}: ${flow.name}`)}" autocomplete="off"><small>${suffix}</small></label>`;
  return `
    <div class="qf-row" data-flow="${flow.id}">
      <div class="qf-name">${escapeHtml(flow.name || '')}<small>${flow.flowKind === 'process' ? 'חומר' : 'מוצר'} · ${batchText(batches)}</small></div>
      <div class="qf-inputs is-two">${input('workers', 'עובדים', 'עובדים')}${input('workMinutes', 'דקות', 'דקות')}</div>
      <p class="qf-error" role="alert" hidden></p>
    </div>`;
}

export async function openFlowWork({ onSaved } = {}) {
  if (!canManageFlows(getCurrentUserRole()) || isCurrentUserReadOnly()) { showToast(PERMISSION_DENIED_MESSAGE); return; }
  const [flows, runs] = await Promise.all([db.flows.toArray(), db.productionRuns.toArray()]);
  const rows = flowWorkRows(flows, runs, lastMonths(todayISO().slice(0, 7), MAX_MONTHS)[0]);
  openModal({
    title: 'דקות עבודה לאצווה',
    bodyHTML: `
      <p class="form-hint">כמה עובדים, וכמה דקות כל אחד עובד בפועל על אצווה רגילה. בלי המתנה, תפיחה, אפייה והקפאה. האצוות מ־${MAX_MONTHS} החודשים האחרונים.</p>
      <div class="flow-work">${rows.map(rowHTML).join('') || '<p class="form-hint">אין תזרימים</p>'}</div>`,
    footerHTML: '<button type="button" class="btn btn-secondary modal-cancel">סגור</button><button type="button" class="btn btn-primary" id="flow-work-save">שמור</button>',
  });
  document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);
  const root = document.querySelector('.flow-work');
  const read = (el) => Object.fromEntries([...el.querySelectorAll('[data-key]')].map((i) => [i.dataset.key, i.value.trim()]));
  root.addEventListener('input', (e) => {
    const el = e.target.closest('[data-flow]');
    drafts.set(Number(el.dataset.flow), read(el));
  });
  const btn = document.getElementById('flow-work-save');
  btn.addEventListener('click', async () => {
    if (btn.disabled) return;
    btn.disabled = true;
    let saved = 0;
    let bad = 0;
    for (const el of root.querySelectorAll('[data-flow]')) {
      const id = Number(el.dataset.flow);
      if (!drafts.has(id)) continue;
      const error = el.querySelector('.qf-error');
      try {
        await setFlowWork(id, drafts.get(id));
        drafts.delete(id);
        saved += 1;
        error.hidden = true;
      } catch (err) {
        bad += 1;
        error.hidden = false;
        error.textContent = err.message || 'לא נשמר';
      }
    }
    btn.disabled = false;
    if (bad) {
      showToast(saved ? `נשמרו ${saved}. ${bad} לא נשמרו` : 'לא נשמר');
      root.querySelector('.qf-error:not([hidden])')?.scrollIntoView({ block: 'center' });
    } else {
      closeModal();
      if (saved) showToast('✓ נשמר');
    }
    if (saved) await onSaved?.();
  });
}
