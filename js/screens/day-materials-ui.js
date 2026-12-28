/** «מה מייצרים היום?» — אותו חלון מהבית וממסכי התזרימים. */
import { closeModal, openModal } from '../modal.js?v=818';
import { compareProductsByCatalog } from '../catalog-order.js?v=818';
import { getCategories } from '../db.js?v=818';
import { dayMaterials, productsWithMaterials, startDayMaterials } from '../day-materials.js?v=818';
import { showStartedMaterials } from './process-flow-workspace.js?v=818';
import { escapeHtml, formatDate, formatDecimal, showToast } from '../utils.js?v=818';

export const dayMaterialsButtonHTML = (kind = 'primary') => `<button type="button" class="btn btn-${kind} day-materials-open">📋 מה מייצרים היום?</button>`;

export function bindDayMaterialsButton(container) {
  container.querySelectorAll('.day-materials-open').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (btn.disabled) return;
      btn.disabled = true;
      try { await openDayMaterials(); } catch (err) { showToast(err.message || 'שגיאה'); }
      btn.disabled = false;
    });
  });
}

function stateHTML({ state, hasSteps }) {
  if (!hasSteps) return '<span class="pm-warn">אין שלבים בתזרים</span>';
  if (state.kind === 'ready') return `<strong class="dm-ready">✓ מוכן</strong>${state.kg > 0 ? ` · ${formatDecimal(state.kg)} ק״ג` : ' · בלי משקל'}${state.expiresAt ? ` · תוקף ${formatDate(state.expiresAt)}` : ''}`;
  if (state.kind === 'working') return '<strong>בעבודה עכשיו</strong>';
  if (state.kind === 'expired') return '<span class="pm-lot-bad">מה שיש פג תוקף</span>';
  return 'אין מוכן';
}

export async function openDayMaterials(picked = new Set()) {
  const rows = await productsWithMaterials();
  if (!rows.length) {
    showToast('אין מוצר עם תזרים חומרים. משייכים ב«חומרים» ← «הגדרת תזרימים» ← «מופיע בתזרימי מוצר»');
    return;
  }
  const catName = new Map((await getCategories()).map((c) => [Number(c.id), c.name]));
  rows.sort((a, b) => compareProductsByCatalog(a.product, b.product));
  openModal({
    title: '📋 מה מייצרים היום?',
    bodyHTML: `
      ${rows.length > 8 ? '<input type="search" id="dm-search" class="pf-search" placeholder="חיפוש מוצר" aria-label="חיפוש מוצר" autocomplete="off">' : ''}
      <div class="dm-list">${rows.map(({ product }) => `
        <label class="plm-batch dm-product" data-search="${escapeHtml(`${product.name} ${catName.get(Number(product.categoryId)) || ''}`.toLowerCase())}"><input type="checkbox" value="${product.id}"${picked.has(Number(product.id)) ? ' checked' : ''}><span><strong>${escapeHtml(product.name)}</strong> <small>${escapeHtml(catName.get(Number(product.categoryId)) || '')}</small></span></label>`).join('')}
      </div>
      <p class="form-hint hidden" id="dm-none">אין מוצר כזה עם תזרים חומרים.</p>`,
    footerHTML: `
      <button type="button" class="btn btn-secondary modal-cancel">ביטול</button>
      <button type="button" class="btn btn-primary" id="dm-next">המשך</button>`,
  });
  const body = document.getElementById('modal-body');
  const next = document.getElementById('dm-next');
  const chosen = () => [...body.querySelectorAll('.dm-product input:checked')].map((el) => Number(el.value));
  const refresh = () => {
    const n = chosen().length;
    next.disabled = !n;
    next.textContent = n > 1 ? `המשך · ${n} מוצרים` : 'המשך';
  };
  refresh();
  body.querySelector('.dm-list').addEventListener('change', refresh);
  document.getElementById('dm-search')?.addEventListener('input', (e) => {
    const q = e.target.value.trim().toLowerCase();
    let shown = 0;
    body.querySelectorAll('.dm-product').forEach((el) => {
      const hit = el.dataset.search.includes(q);
      el.classList.toggle('hidden', !hit);
      if (hit) shown += 1;
    });
    document.getElementById('dm-none').classList.toggle('hidden', shown > 0);
  });
  document.querySelector('#modal-footer .modal-cancel').addEventListener('click', closeModal);
  next.addEventListener('click', () => {
    next.disabled = true;
    const ids = new Set(chosen());
    openChecklist(rows.filter((r) => ids.has(Number(r.product.id))), ids).catch((err) => {
      next.disabled = false;
      showToast(err.message || 'שגיאה');
    });
  });
}

async function openChecklist(products, picked) {
  const list = await dayMaterials([...new Set(products.flatMap((p) => p.flowIds))]);
  openModal({
    title: '🥣 אילו חומרים להפעיל?',
    bodyHTML: `
      <p class="form-hint" style="margin-top:0">${products.map((p) => escapeHtml(p.product.name)).join(', ')}</p>
      <div class="dm-list">${list.map((row) => `
        <label class="plm-batch"><input type="checkbox" class="dm-flow" value="${row.flow.id}"${row.checked ? ' checked' : ''}${row.hasSteps ? '' : ' disabled'}><span><strong>${escapeHtml(row.flow.name)}</strong><br><small>${stateHTML(row)}${row.feeds.length ? ` · נכנס ל${row.feeds.map((n) => `«${escapeHtml(n)}»`).join(', ')}` : ''}</small></span></label>`).join('')}
      </div>`,
    footerHTML: `
      <button type="button" class="btn btn-secondary" id="dm-back">← חזרה</button>
      <button type="button" class="btn btn-primary" id="dm-start">▶ הפעל</button>`,
  });
  const body = document.getElementById('modal-body');
  const btn = document.getElementById('dm-start');
  // הסדר ברשימה = המזין קודם
  const chosen = () => [...body.querySelectorAll('.dm-flow:checked')].map((el) => Number(el.value));
  const refresh = () => {
    const n = chosen().length;
    btn.disabled = !n;
    btn.textContent = n > 1 ? `▶ הפעל ${n} תזרימים` : '▶ הפעל';
  };
  refresh();
  body.addEventListener('change', refresh);
  document.getElementById('dm-back').addEventListener('click', () => openDayMaterials(picked));
  btn.addEventListener('click', async () => {
    if (btn.disabled) return;
    btn.disabled = true;
    const { opened, failed } = await startDayMaterials(chosen());
    const nameOf = (id) => list.find((r) => Number(r.flow.id) === id)?.flow.name || 'תזרים';
    if (failed.length) {
      const text = failed.map((f) => `<li><strong>${escapeHtml(nameOf(f.flowId))}</strong>: ${escapeHtml(f.reason)}</li>`).join('');
      openModal({
        title: 'חלק מהתזרימים לא נפתחו',
        bodyHTML: `<p>${opened.length ? `נפתחו ${opened.length}. ` : ''}לא נפתחו:</p><ul>${text}</ul>`,
        footerHTML: '<button type="button" class="btn btn-primary modal-cancel">הבנתי</button>',
      });
      document.querySelector('#modal-footer .modal-cancel').addEventListener('click', closeModal);
    } else {
      closeModal();
      showToast(opened.length === 1 ? 'תזרים אחד התחיל ✓' : `${opened.length} תזרימים התחילו ✓`);
    }
    if (opened.length) await goToMaterials();
  });
}

async function goToMaterials() {
  const main = document.getElementById('main-content');
  showStartedMaterials();
  delete main.dataset.view;
  delete main.dataset.runId;
  const { navigate } = await import('../app.js?v=818');
  await navigate('materials');
}
