/** 📚 אוגדן — חיפוש אחד לכל המוצרים והנהלים. לקריאה בלבד. */
import { filterBinder, loadBinder } from '../binder.js?v=750';
import { buildProductSheetPrintHtml, loadProductSheet, productSheetHTML } from '../product-sheet.js?v=750';
import { buildWorkProceduresPrintHtml, loadCleaningTasksByFlow } from '../work-procedures.js?v=750';
import { getCurrentUserRole, getCurrentWorkspaceAccess, isCurrentUserReadOnly } from '../auth.js?v=750';
import { canAccessWorkspace, canEditRecipes } from '../permissions.js?v=750';
import { MANAGER_TAB_KEY } from '../workspaces.js?v=750';
import { closeModal, openModal } from '../modal.js?v=750';
import { printHtmlInFrame } from '../print-frame.js?v=750';
import { escapeHtml, showToast } from '../utils.js?v=750';

let search = '';

export function binderMeta() {
  return { title: 'אוגדן', subtitle: 'כל המוצרים והנהלים במקום אחד' };
}

const canOpen = (workspace) => !isCurrentUserReadOnly()
  && canAccessWorkspace(getCurrentUserRole(), workspace, getCurrentWorkspaceAccess());

async function goTo(workspace, screen) {
  closeModal();
  const { navigateToWorkspace } = await import('../app.js?v=750');
  await navigateToWorkspace(workspace, screen);
}

export function binderListHTML(data, query = '') {
  const { groups, procedures } = filterBinder(data, query);
  if (!groups.length && !procedures.length) return '<p class="form-hint">לא נמצא מוצר או נוהל בשם הזה</p>';
  const row = (attr, name, badge) => `<button type="button" class="binder-row" ${attr}><span>${escapeHtml(name)}</span>${badge}</button>`;
  return [
    ...groups.map((g) => `<h3 class="binder-group">${escapeHtml(g.name)}</h3>${g.products.map((p) => row(
      `data-product="${p.id}"`, p.name,
      p.missing.length
        ? `<small class="binder-missing">חסר: ${escapeHtml(p.missing.join(', '))}</small>`
        : '<small class="binder-ok">✓ מוכן</small>',
    )).join('')}`),
    procedures.length ? `<h3 class="binder-group">נהלי עבודה</h3>${procedures.map((p) => row(
      `data-procedure="${escapeHtml(p.topicId)}"`, `${p.icon} ${p.title}`,
      p.saved ? '' : '<small class="binder-missing">טקסט מוצע</small>',
    )).join('')}` : '',
  ].join('');
}

function openSheet(bodyHTML, printHtml) {
  openModal({
    title: '',
    modalClass: 'modal-product-detail',
    bodyHTML,
    footerHTML: `
      <button type="button" class="btn btn-secondary modal-cancel">סגור</button>
      <button type="button" class="btn btn-primary" id="binder-print">🖨 הדפס דף</button>`,
  });
  const body = document.getElementById('modal-body');
  body.scrollTop = 0;
  document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);
  document.getElementById('binder-print')?.addEventListener('click', () => {
    if (!printHtmlInFrame(printHtml)) showToast('לא ניתן להדפיס');
  });
  return body;
}

async function openProduct(productId) {
  const data = await loadProductSheet(productId, { persist: false });
  const body = openSheet(productSheetHTML(data, null), buildProductSheetPrintHtml(data));
  const editProduct = canEditRecipes(getCurrentUserRole()) && canOpen('production');
  const editRecipe = canEditRecipes(getCurrentUserRole()) && canOpen('recipes');
  body.querySelectorAll('.ps-edit').forEach((btn) => {
    const recipeId = Number(btn.dataset.recipeId) || 0;
    if (!(recipeId ? editRecipe : editProduct)) { btn.remove(); return; }
    btn.addEventListener('click', async () => {
      if (recipeId) {
        const { requestOpenRecipe } = await import('./recipes.js?v=750');
        requestOpenRecipe(recipeId);
        await goTo('recipes', 'recipes');
        return;
      }
      try {
        sessionStorage.setItem('yitzur-products-open', String(productId));
        sessionStorage.setItem('yitzur-products-open-sec', btn.dataset.sec);
      } catch { /* ignore */ }
      await goTo('production', 'products');
    });
  });
}

async function openProcedure(procedure) {
  const cleaning = procedure.topicId === 'cleaning' ? await loadCleaningTasksByFlow() : [];
  const block = (title, text) => (String(text || '').trim()
    ? `<section class="ps-sec"><h2>${title}</h2><p class="ps-notes">${escapeHtml(text)}</p></section>` : '');
  const f = procedure.fields;
  const body = openSheet(`
    <article class="product-sheet">
      <header><h1>${procedure.icon} ${escapeHtml(procedure.title)}</h1>
        <p class="stock-sub">${escapeHtml(f.responsibleText ? `אחראי: ${f.responsibleText}` : '')}${procedure.saved ? '' : ' · טקסט מוצע, עוד לא נשמר'}</p></header>
      ${block('הנוהל', f.procedureSummary)}
      ${block('בדיקה ופעולה בחריגה', f.monitoringMethod)}
      ${block('איפה רושמים', f.records)}
      ${block('משימות ניקוי לפי תזרים', cleaning.map((c) => `${c.flow}: ${c.tasks.join(' · ')}`).join('\n'))}
      ${canOpen('manager') ? '<button type="button" class="btn btn-secondary btn-sm" id="binder-edit-procedure">ערוך נוהל</button>' : ''}
    </article>`, buildWorkProceduresPrintHtml([procedure], { cleaningByFlow: cleaning }));
  body.querySelector('#binder-edit-procedure')?.addEventListener('click', async () => {
    try { sessionStorage.setItem(MANAGER_TAB_KEY, 'procedures'); } catch { /* ignore */ }
    const main = document.getElementById('main-content');
    if (main) main.dataset.managerTab = 'procedures';
    await goTo('manager', 'manager');
  });
}

export async function renderBinder(container) {
  const data = await loadBinder();
  const all = data.groups.flatMap((g) => g.products);
  container.innerHTML = `
    <div class="card stock-card binder-station">
      <div class="stock-bar"><input type="search" id="binder-search" placeholder="חיפוש מוצר או נוהל" aria-label="חיפוש באוגדן" value="${escapeHtml(search)}" autocomplete="off"></div>
      <p class="stock-sub binder-count">${all.filter((p) => !p.missing.length).length} מתוך ${all.length} מוצרים מוכנים</p>
      <div id="binder-list"></div>
    </div>`;
  const list = container.querySelector('#binder-list');
  const draw = () => { list.innerHTML = binderListHTML(data, search); };
  container.querySelector('#binder-search').addEventListener('input', (e) => { search = e.target.value; draw(); });
  list.addEventListener('click', async (e) => {
    const btn = e.target.closest('.binder-row');
    if (!btn) return;
    try {
      if (btn.dataset.product) await openProduct(Number(btn.dataset.product));
      else await openProcedure(data.procedures.find((p) => p.topicId === btn.dataset.procedure));
    } catch (err) { showToast(err.message || 'שגיאה'); }
  });
  draw();
}
