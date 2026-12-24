import { showToast } from './utils.js?v=791';
let onClose = null;
let activeModalClass = null;

export function openModal({ title, bodyHTML, footerHTML, onCloseCallback, modalClass }) {
  const modalEl = document.querySelector('#modal-overlay .modal');
  if (activeModalClass && modalEl) modalEl.classList.remove(activeModalClass);
  activeModalClass = modalClass || null;
  if (activeModalClass && modalEl) modalEl.classList.add(activeModalClass);

  document.getElementById('modal-title').textContent = title;
  document.getElementById('modal-body').innerHTML = bodyHTML;
  document.getElementById('modal-footer').innerHTML = footerHTML || '';
  document.getElementById('modal-overlay').classList.remove('hidden');
  document.getElementById('modal-overlay').setAttribute('aria-hidden', 'false');
  onClose = onCloseCallback || null;
}

export function closeModal() {
  const modalEl = document.querySelector('#modal-overlay .modal');
  if (activeModalClass && modalEl) modalEl.classList.remove(activeModalClass);
  activeModalClass = null;

  document.getElementById('modal-overlay').classList.add('hidden');
  document.getElementById('modal-overlay').setAttribute('aria-hidden', 'true');
  if (onClose) onClose();
  onClose = null;
}

document.querySelector('.modal-close')?.addEventListener('click', closeModal);
document.getElementById('modal-overlay')?.addEventListener('click', (e) => {
  if (e.target.id === 'modal-overlay') closeModal();
});

/** כפתורי תפריט: [מזהה, כיתוב, אדום?] */
export const menuHTML = (actions) => actions
  .map(([id, label, danger]) => `<button type="button" data-do="${id}"${danger ? ' class="stock-out"' : ''}>${label}</button>`).join('');

/** תפריט «⋯» — חלון עם כפתור לכל פעולה */
export function openActionsMenu(title, actions, onAction) {
  openModal({
    title,
    bodyHTML: `<div class="stock-menu edit-actions">${menuHTML(actions)}</div>`,
    footerHTML: '<button type="button" class="btn btn-secondary modal-cancel">סגור</button>',
  });
  document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);
  document.querySelector('.edit-actions')?.addEventListener('click', async (e) => {
    const act = e.target.closest('[data-do]')?.dataset.do;
    if (!act) return;
    closeModal();
    try {
      await onAction(act);
    } catch (err) {
      showToast(err.message || 'שגיאה');
    }
  });
}
