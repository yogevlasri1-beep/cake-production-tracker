/** «חומרים מוכנים» בתוך «מנות» של תזרים מוצר. הלוגיקה והרישום: js/ready-materials.js */
import { escapeHtml, escapeAttr, formatDecimal, showToast } from '../utils.js?v=822';
import { getRunPortionLogs } from '../db.js?v=822';
import { setRawMaterialAsPortion, getMaterialPortionProductIds } from '../kitchen-db.js?v=822';
import { openModal, closeModal } from '../modal.js?v=822';
import { deleteWithUndo } from '../undo-delete.js?v=822';
import { requestAutoBackupNow } from '../backup-service.js?v=822';
import { renderLotPickerFieldHTML, bindLotPickerFields } from '../lot-picker.js?v=822';
import {
  addReadyMaterial, isReadyLog, loadReadyMaterialOptions, readyLogAmount, removeReadyMaterial,
  searchReadyMaterials, updateReadyMaterial,
} from '../ready-materials.js?v=822';

function loggedRowHTML(log, canEdit) {
  const codes = (log.ingredientBatches || []).map((b) => b.packagingBatchNumber).filter(Boolean);
  const unit = log.kgOnly ? 'ק״ג' : 'מנות';
  const expired = (log.ingredientBatches || []).some((b) => b.expiresAt && b.expiresAt < String(log.date || ''));
  const lot = codes.length ? `${codes.join(' + ')}${expired ? ' ⛔ פג תוקף' : ''}` : 'בלי אצווה';
  return `
    <li class="rm-row run-ready-item" data-log-id="${log.id}">
      <span class="rm-name">${escapeHtml(log.name)}</span>
      ${canEdit
    ? `<input type="number" class="rm-amount rm-edit" min="0.001" step="any" inputmode="decimal" value="${readyLogAmount(log)}" aria-label="${escapeAttr(log.name)} — ${unit}">`
    : `<strong>${formatDecimal(readyLogAmount(log))}</strong>`}
      <span class="rm-unit">${unit}</span>
      ${canEdit ? `<button type="button" class="btn btn-danger btn-sm rm-del" aria-label="מחק ${escapeAttr(log.name)}">🗑</button>` : ''}
      <span class="rm-sub">
        ${canEdit ? `<button type="button" class="rm-lot${codes.length ? '' : ' is-missing'}">${escapeHtml(lot)} ✎</button>` : escapeHtml(lot)}
        <span class="${log.inventoryIssued ? '' : 'rm-warn'}">${log.inventoryIssued ? 'ירד מהמחסן' : 'לא ירד מהמחסן'}${log.stockNote ? ` · ${escapeHtml(log.stockNote)}` : ''}</span>
      </span>
    </li>`;
}

function optionRowHTML(o) {
  const byKg = o.last ? o.last.byKg || !o.portionKg : !o.portionKg;
  const value = o.last && o.last.byKg === byKg ? o.last.amount : '';
  return `
    <li class="rm-row rm-option" data-id="${o.id}">
      <span class="rm-name">${escapeHtml(o.name)}${o.regular ? ' <span class="rm-badge">רגיל כאן</span>' : ''}${o.portionKg ? ` <small class="form-hint">מנה ${formatDecimal(o.portionKg)} ק״ג</small>` : ''}</span>
      <input type="number" class="rm-amount rm-new" min="0.001" step="any" inputmode="decimal" value="${value}" placeholder="כמה" aria-label="כמה ${escapeAttr(o.name)}">
      <select class="rm-unit-select" aria-label="יחידה">
        ${o.portionKg ? `<option value="portion"${byKg ? '' : ' selected'}>מנות</option>` : ''}
        <option value="kg"${byKg ? ' selected' : ''}>ק״ג</option>
        ${o.portionKg ? '' : '<option value="define">הגדר מנה…</option>'}
      </select>
      <button type="button" class="btn btn-primary btn-sm rm-add" aria-label="הוסף ${escapeAttr(o.name)}">+</button>
    </li>`;
}

export function renderReadyMaterialsHTML(run, { canEdit = false } = {}) {
  const logs = getRunPortionLogs(run).filter(isReadyLog);
  if (!canEdit && !logs.length) return '';
  return `
    <div class="run-portions-subsection ready-materials">
      <div class="run-portions-subsection-title">חומרים מוכנים${logs.length ? ` (${logs.length})` : ''}</div>
      ${logs.length ? `<ul class="rm-list">${logs.map((l) => loggedRowHTML(l, canEdit)).join('')}</ul>` : ''}
      ${canEdit ? `
        <input type="search" class="rm-search" placeholder="🔍 חפש חומר: שוקולד, ביצה, קוקוס" autocomplete="off" aria-label="חיפוש חומר מוכן">
        <ul class="rm-list rm-options"></ul>` : ''}
    </div>`;
}

function openDefinePortion(option, onDone, onCancel) {
  let saved = false;
  openModal({
    title: `מנה של ${option.name}`,
    bodyHTML: `
      <div class="form-group"><label for="rm-define-kg">משקל מנה (ק״ג)</label>
        <input type="number" id="rm-define-kg" min="0.001" step="0.001" inputmode="decimal" placeholder="0.05"></div>
      <p class="form-hint">נשמר בפרופיל חומר הגלם, לכל התזרימים</p>`,
    footerHTML: `<button type="button" class="btn btn-secondary modal-cancel">ביטול</button>
      <button type="button" class="btn btn-primary" id="rm-define-save">שמור</button>`,
    onCloseCallback: () => { if (!saved) onCancel(); },
  });
  document.querySelector('.modal-cancel')?.addEventListener('click', () => closeModal());
  document.getElementById('rm-define-save')?.addEventListener('click', async () => {
    try {
      const mat = option.members.find((m) => Number(m.id) === option.id);
      await setRawMaterialAsPortion(option.id, {
        enabled: true,
        productIds: getMaterialPortionProductIds(mat),
        weightKg: document.getElementById('rm-define-kg')?.value,
      });
      saved = true;
      requestAutoBackupNow().catch(() => {});
      closeModal();
      await onDone();
    } catch (err) { showToast(err.message || 'שגיאה'); }
  });
}

function openLotEditor(run, log, rerender) {
  const current = log.lotCode || log.ingredientBatches?.[0]?.packagingBatchNumber || '';
  openModal({
    title: `מספר אצווה · ${log.name}`,
    bodyHTML: `<div id="rm-lot-body">${renderLotPickerFieldHTML({
      inputHtml: `<input type="text" id="rm-lot-code" dir="ltr" autocomplete="off" value="${escapeAttr(current)}" aria-label="מספר אצווה — ${escapeAttr(log.name)}">`,
      rawMaterialId: log.sourceRawMaterialId,
      materialName: log.name,
      expiry: true,
    })}</div>`,
    footerHTML: `<button type="button" class="btn btn-secondary modal-cancel">ביטול</button>
      <button type="button" class="btn btn-primary" id="rm-lot-save">שמור</button>`,
  });
  bindLotPickerFields(document.getElementById('rm-lot-body')).catch(() => {});
  document.querySelector('.modal-cancel')?.addEventListener('click', () => closeModal());
  document.getElementById('rm-lot-save')?.addEventListener('click', async (e) => {
    e.currentTarget.disabled = true;
    try {
      await updateReadyMaterial(run.id, log.id, { lotCode: document.getElementById('rm-lot-code')?.value });
      requestAutoBackupNow().catch(() => {});
      closeModal();
      rerender();
    } catch (err) {
      showToast(err.message || 'שגיאה');
      const btn = document.getElementById('rm-lot-save');
      if (btn) btn.disabled = false;
    }
  });
}

export function bindReadyMaterials(container, run, rerender) {
  const root = container.querySelector('.ready-materials');
  if (!root) return;
  const logOf = (el) => getRunPortionLogs(run).find((l) => Number(l.id) === Number(el.closest('[data-log-id]').dataset.logId));
  const saved = () => { requestAutoBackupNow().catch(() => {}); rerender(); };

  root.querySelectorAll('.rm-edit').forEach((input) => input.addEventListener('change', async () => {
    const log = logOf(input);
    input.disabled = true;
    try {
      await updateReadyMaterial(run.id, log.id, { amount: input.value });
      showToast('הכמות עודכנה, גם במחסן ✓');
      saved();
    } catch (err) {
      input.disabled = false;
      input.value = readyLogAmount(log);
      showToast(err.message || 'שגיאה');
    }
  }));
  root.querySelectorAll('.rm-lot').forEach((btn) => btn.addEventListener('click', () => openLotEditor(run, logOf(btn), rerender)));
  root.querySelectorAll('.rm-del').forEach((btn) => btn.addEventListener('click', () => {
    const log = logOf(btn);
    deleteWithUndo({
      text: `${log.name} ${formatDecimal(readyLogAmount(log))} ${log.kgOnly ? 'ק״ג' : 'מנות'}`,
      row: `.run-ready-item[data-log-id="${log.id}"]`,
      commit: async () => {
        await removeReadyMaterial(run.id, log.id);
        requestAutoBackupNow().catch(() => {});
      },
      refresh: rerender,
    });
  }));

  const search = root.querySelector('.rm-search');
  const list = root.querySelector('.rm-options');
  if (!search || !list) return;
  let options = [];
  // מה שכבר נרשם באצווה הזו לא מוצע שוב מעצמו (כדי לא לרשום פעמיים) — רק בחיפוש
  const logged = new Set(getRunPortionLogs(run).filter(isReadyLog).map((l) => Number(l.sourceRawMaterialId)));
  const draw = () => {
    const rows = searchReadyMaterials(options, search.value)
      .filter((o) => search.value.trim() || !o.members.some((m) => logged.has(Number(m.id))));
    list.innerHTML = rows.map(optionRowHTML).join('')
      || (search.value.trim() ? '<li class="form-hint">לא נמצא חומר בשם הזה</li>' : '');
  };
  const load = async () => {
    options = await loadReadyMaterialOptions(run);
    if (root.isConnected) draw();
  };
  load().catch((err) => console.warn('ready materials', err));
  search.addEventListener('input', draw);

  const add = async (row) => {
    const btn = row.querySelector('.rm-add');
    if (btn.disabled) return;
    btn.disabled = true;
    try {
      const log = await addReadyMaterial(run.id, {
        materialId: Number(row.dataset.id),
        amount: row.querySelector('.rm-new').value,
        byKg: row.querySelector('.rm-unit-select').value !== 'portion',
      });
      showToast(log.inventoryIssued
        ? `${log.name} נרשם וירד מהמחסן ✓${log.stockNote ? ` · ${log.stockNote}` : ''}`
        : `${log.name} נרשם · לא ירד מהמחסן: ${log.stockNote}`);
      saved();
    } catch (err) {
      btn.disabled = false;
      showToast(err.message || 'שגיאה');
    }
  };
  list.addEventListener('click', (e) => { if (e.target.closest('.rm-add')) add(e.target.closest('.rm-option')); });
  list.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.matches('.rm-new')) { e.preventDefault(); add(e.target.closest('.rm-option')); }
  });
  list.addEventListener('change', (e) => {
    if (!e.target.matches('.rm-unit-select') || e.target.value !== 'define') return;
    const id = Number(e.target.closest('.rm-option').dataset.id);
    openDefinePortion(options.find((o) => o.id === id), load, draw);
  });
}
