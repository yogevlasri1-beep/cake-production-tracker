/** «מייצרים» באצווה: המוצרים המסומנים, וכרטיס הוראות לכל קבוצת מוצרים עם אותן הוראות */
import { closeModal, openModal } from '../modal.js?v=801';
import { groupSamePrep, prepStepParams, prepStepSetup } from '../prep-guides.js?v=801';
import { changeRunPlan, refreshRunPlan } from '../run-plan.js?v=801';
import { requestAutoBackupNow } from '../backup-service.js?v=801';
import { canManageProductCatalog } from '../permissions.js?v=801';
import { getCurrentUserRole } from '../auth.js?v=801';
import { escapeHtml, showToast } from '../utils.js?v=801';

const canEditPrep = () => canManageProductCatalog(getCurrentUserRole());

/** רשימת סימון של מוצרים — במסך ההתחלה ובחלון של האצווה */
export function planChecksHTML(products, checked) {
  return `<div class="fs-checks">${products.map((p) => `<label class="fs-check"><input type="checkbox" class="rp-product" value="${p.id}"${checked.has(Number(p.id)) ? ' checked' : ''}><span>${escapeHtml(p.name)}</span></label>`).join('')}</div>`;
}

/** אפשרויות לבחירת מוצר: המסומנים למעלה, השאר תחת «עוד מוצרים» */
export function planOptionsHTML(products, plannedIds, selectedId) {
  const options = (list) => list.map((p) => `<option value="${p.id}"${String(p.id) === String(selectedId || '') ? ' selected' : ''}>${escapeHtml(p.name)}</option>`).join('');
  const planned = products.filter((p) => plannedIds.has(Number(p.id)));
  if (!planned.length || planned.length === products.length) return options(products);
  return `<optgroup label="מייצרים">${options(planned)}</optgroup><optgroup label="עוד מוצרים">${options(products.filter((p) => !planned.includes(p)))}</optgroup>`;
}

export const readPlanChecks = (root) => [...root.querySelectorAll('.rp-product:checked')].map((el) => Number(el.value));

/** שורת «מייצרים» מתחת למספרים של האצווה */
export function planRowHTML(plan, { canEdit }) {
  if (!plan.length) return canEdit ? '<div class="rp-row"><button type="button" class="btn btn-secondary btn-sm" data-rp="pick">📋 מה מייצרים? סימון מוצרים והוראות</button></div>' : '';
  return `<div class="rp-row"><b>מייצרים:</b> ${plan.map((x) => `<span class="rp-chip">${escapeHtml(x.productName)}</span>`).join('')}
    ${canEdit ? '<button type="button" class="btn btn-secondary btn-sm" data-rp="pick">＋ מוצר / שינוי</button>' : ''}</div>`;
}

/** full — בדוח ובהדפסה, בלי קיצור של פירוט ארוך */
export function prepCardsHTML(plan, { full = false } = {}) {
  const groups = groupSamePrep(plan.filter((x) => x.steps.length).map((x) => ({ name: x.productName, steps: x.steps })));
  if (!groups.length) return '';
  return `<div class="rp-cards${groups.length === 1 ? ' rp-one' : ''}${full ? ' rp-full' : ''}">${groups.map((g) => `
    <article class="rp-card"><h4>${g.rows.map((r) => escapeHtml(r.name)).join(' · ')}</h4>
      <ol>${g.steps.map((s) => {
    const params = prepStepParams(s);
    return `<li><b>${escapeHtml(s.name)}</b>${params ? ` <span class="rp-params">${escapeHtml(params)}</span>` : ''}${s.differs ? '<span class="prep-diff" title="שונה מהדף המשותף"> ●</span>' : ''}${prepStepSetup(s).map((t) => `<span class="prep-setup">${escapeHtml(t)}</span>`).join('')}${s.detail ? `<small>${escapeHtml(s.detail)}</small>` : ''}</li>`;
  }).join('')}</ol></article>`).join('')}</div>`;
}

/** כל מה שבתוך «שלבי הכנה» מעל שלבי התזרים */
export function planBodyHTML(plan, { canEdit }) {
  const without = plan.filter((x) => !x.steps.length && !x.stale);
  return `
    ${canEdit && plan.some((x) => x.stale) ? '<button type="button" class="btn btn-secondary btn-sm rp-refresh" data-rp="refresh">↻ ההוראות השתנו, לחצו לעדכון</button>' : ''}
    ${prepCardsHTML(plan)}
    ${without.map((x) => `<p class="form-hint rp-none">ל«${escapeHtml(x.productName)}» אין עדיין הוראות${canEdit && x.product && canEditPrep() ? ` <button type="button" class="btn btn-secondary btn-sm" data-rp-add="${x.product.id}">＋ הוסף הוראות</button>` : ''}</p>`).join('')}`;
}

/** שלבי התזרים מוצגים כשאין סימון, כשחסרות הוראות למוצר, או כשנרשם בהם משהו בעבר */
export function needsFlowSteps(plan, steps) {
  return !plan.length || plan.some((x) => !x.steps.length)
    || steps.some((s) => s.notes || s.issues || s.improvements || s.portionBatches?.length || s.portionCount);
}

function openPlanPicker(run, plan, products, rerender) {
  const marked = new Map(plan.filter((x) => x.product).map((x) => [Number(x.product.id), x.id]));
  const list = [...products, ...plan.map((x) => x.product).filter((p) => p && !products.some((q) => Number(q.id) === Number(p.id)))];
  openModal({
    title: 'מה מייצרים?',
    bodyHTML: list.length ? planChecksHTML(list, new Set(marked.keys())) : '<p class="form-hint">אין מוצרים בתזרים הזה.</p>',
    footerHTML: '<button type="button" class="btn btn-secondary modal-cancel">ביטול</button><button type="button" class="btn btn-primary" id="rp-save">שמור</button>',
  });
  document.querySelector('.modal-cancel').addEventListener('click', closeModal);
  document.getElementById('rp-save').addEventListener('click', async (e) => {
    e.currentTarget.disabled = true;
    const ids = readPlanChecks(document.getElementById('modal-body'));
    try {
      await changeRunPlan(run.id, { add: ids.filter((id) => !marked.has(id)), remove: [...marked].filter(([id]) => !ids.includes(id)).map(([, key]) => key) });
      requestAutoBackupNow().catch(() => {});
      closeModal();
      rerender();
    } catch (err) {
      showToast(err.message || 'לא נשמר');
      const btn = document.getElementById('rp-save');
      if (btn) btn.disabled = false;
    }
  });
}

export function bindRunPlan(container, run, plan, { products, rerender }) {
  container.querySelector('[data-rp="pick"]')?.addEventListener('click', () => openPlanPicker(run, plan, products, rerender));
  const refresh = async (ids) => {
    try { await refreshRunPlan(run.id, ids); } catch (err) { showToast(err.message || 'לא עודכן'); }
    rerender();
  };
  container.querySelector('[data-rp="refresh"]')?.addEventListener('click', (e) => {
    e.currentTarget.disabled = true;
    refresh(plan.filter((x) => x.stale).map((x) => x.product.id));
  });
  container.querySelectorAll('[data-rp-add]').forEach((btn) => btn.addEventListener('click', async () => {
    const id = Number(btn.dataset.rpAdd);
    const { openProductPrep } = await import('./prep-guides-ui.js?v=801');
    await openProductPrep(id, { onDone: () => refresh([id]) }).catch((err) => showToast(err.message || 'שגיאה'));
  }));
  // פירוט ארוך מקוצר לשתי שורות; לחיצה פותחת
  container.querySelectorAll('.rp-card small').forEach((el) => el.addEventListener('click', () => el.classList.toggle('is-open')));
}
