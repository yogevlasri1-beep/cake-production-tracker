/**
 * 📝 הזנת דאטה — מה חסר בכל עמדה, ולחיצה שפותחת את המקום שבו רושמים.
 * המסך הזה לא שומר נתונים: לכל נתון נשאר מקום אחד. נשמר כאן רק הסימון «לא רלוונטי».
 */
import { canSkipGap, loadDataGaps, setGapNotRelevant } from '../data-gaps.js?v=805';
import { getCurrentUserRole, isCurrentUserReadOnly } from '../auth.js?v=805';
import { canAccessBackupFull } from '../permissions.js?v=805';
import { MANAGER_TAB_KEY } from '../workspaces.js?v=805';
import { closeModal } from '../modal.js?v=805';
import { escapeAttr, escapeHtml, showToast } from '../utils.js?v=805';
import { QUICK_FILL } from '../quick-fill.js?v=805';
import { openQuickFill } from './quick-fill-ui.js?v=805';
import { openParts, setPartOpen } from './flow-setup.js?v=805';

const SHOW = 12;

/** בחירת פריטים «לא רלוונטי» — נשארת גם כשהמסך מתרענן מהענן באמצע */
let marking = null; // { taskId, picked: Set של שמות }

export function dataEntryMeta() {
  return { title: 'הזנת דאטה', subtitle: 'מה עוד חסר, ואיפה להזין' };
}

const remember = (key, value) => { try { sessionStorage.setItem(key, String(value)); } catch { /* ignore */ } };
const app = () => import('../app.js?v=805');
const main = () => document.getElementById('main-content');

/** פותח את המקום שבו הנתון נרשם */
export async function openTarget(go) {
  const { navigateToWorkspace } = await app();
  const el = main();
  switch (go.to) {
    case 'product':
      remember('yitzur-products-open', go.id);
      remember('yitzur-products-open-sec', go.sec);
      return navigateToWorkspace('production', 'products');
    case 'flow':
      remember('yitzurProcessListMode', 'build');
      return navigateToWorkspace('production', 'process');
    case 'materialFlow': {
      const { goToProcessEdit } = await import('./process-flow-workspace.js?v=805');
      goToProcessEdit(go.id);
      return navigateToWorkspace('production', 'materials');
    }
    case 'material':
    case 'supplier': {
      const m = await import('./suppliers.js?v=805');
      if (go.to === 'material') m.requestOpenSupplierMaterial(go.id); else m.requestOpenSupplier(go.id);
      if (el) el.dataset.supplierTab = 'browse';
      return navigateToWorkspace('suppliers', 'suppliers');
    }
    case 'recipe': {
      const { requestOpenRecipe } = await import('./recipes.js?v=805');
      requestOpenRecipe(go.id);
      if (el) el.dataset.recipeTab = 'browse';
      return navigateToWorkspace('recipes', 'recipes');
    }
    case 'recipeTab':
      remember('yitzurRecipeTab', go.tab);
      if (el) el.dataset.recipeTab = go.tab;
      return navigateToWorkspace('recipes', 'recipes');
    case 'inventory':
      remember('yitzurInventoryTab', go.tab);
      if (el) el.dataset.invTab = go.tab;
      return navigateToWorkspace('inventory', 'inventory');
    case 'manager':
      remember(MANAGER_TAB_KEY, go.tab);
      if (el) el.dataset.managerTab = go.tab;
      return navigateToWorkspace('manager', 'manager');
    case 'haccp':
      remember('yitzurHaccpStep', go.step);
      if (el) el.dataset.haccpStep = go.step;
      return navigateToWorkspace('haccp', 'haccp');
    case 'catalog': return navigateToWorkspace('productCatalog', 'productCatalog');
    case 'finance': return navigateToWorkspace('finance', 'finance');
    case 'plant': return navigateToWorkspace('plant', 'plant');
    default: return undefined;
  }
}

function removePill() {
  document.getElementById('de-pill')?.remove();
}

/** פס קטן שנשאר אחרי שיצאנו להזין: חזרה לרשימה, או ישר לפריט החסר הבא */
function showPill(taskId, itemId) {
  removePill();
  const pill = document.createElement('div');
  pill.id = 'de-pill';
  pill.className = 'de-pill';
  pill.innerHTML = `
    <button type="button" data-pill="back">→ הזנת דאטה</button>
    <button type="button" data-pill="next">הבא ◂</button>
    <button type="button" data-pill="close" aria-label="סגור">×</button>`;
  pill.addEventListener('click', async (e) => {
    const act = e.target.closest('[data-pill]')?.dataset.pill;
    if (!act) return;
    if (act === 'close') { removePill(); return; }
    if (act === 'back') { await backToList(); return; }
    e.target.disabled = true;
    try {
      const gaps = await loadDataGaps();
      const task = gaps.stations.flatMap((s) => s.tasks).find((t) => t.id === taskId);
      const rest = task?.missing || [];
      const at = rest.findIndex((i) => String(i.id) === String(itemId));
      // הנוכחי הושלם — ממשיכים מתחילת מה שנשאר; לא הושלם — מדלגים עליו
      const next = at >= 0 ? rest[at + 1] : rest.find((i) => !visited.has(`${taskId}:${i.id}`)) || rest[0];
      if (next) await openItem(taskId, next);
      else {
        showToast(rest.length ? 'זה היה האחרון ברשימה' : `✓ ${task?.title || 'הרשימה'}: הכל מלא`);
        await backToList();
      }
    } catch (err) {
      e.target.disabled = false;
      showToast(err.message || 'שגיאה');
    }
  });
  document.body.appendChild(pill);
}

const visited = new Set();

async function backToList() {
  removePill();
  closeModal();
  const { openSideScreen } = await app();
  await openSideScreen('dataEntry');
}

async function openItem(taskId, item, rerender) {
  if (item.go.to === 'flowWork') { await openBulk('flowWork', rerender); return; }
  visited.add(`${taskId}:${item.id}`);
  closeModal();
  await openTarget(item.go);
  showPill(taskId, item.id);
}

async function openBulk(kind, rerender) {
  if (kind === 'allergens') {
    const { openMaterialAllergenReview } = await import('./material-allergens-ui.js?v=805');
    await openMaterialAllergenReview();
    const overlay = document.getElementById('modal-overlay');
    // כשהחלון נסגר — הרשימה מתעדכנת
    const seen = new MutationObserver(() => {
      if (overlay.classList.contains('hidden')) { seen.disconnect(); rerender(); }
    });
    if (overlay) seen.observe(overlay, { attributes: true, attributeFilter: ['class'] });
    return;
  }
  if (kind === 'flowWork') {
    const { openFlowWork } = await import('./flow-work-ui.js?v=805');
    await openFlowWork({ onSaved: rerender });
    return;
  }
  const { openSpecBatch } = await import('./spec-batch.js?v=805');
  openSpecBatch({ onDone: rerender });
}

export function dataEntryHTML(gaps, { open = new Set(), all = new Set(), mark = null } = {}) {
  const skippedHTML = (t) => (t.skipped.length ? `<div class="de-skipped"><small>לא רלוונטי. לחיצה מחזירה לרשימה:</small>
      <div class="de-items">${t.skipped.map((i) => `<button type="button" class="stock-chip" data-unskip="${t.id}" data-name="${escapeAttr(i.label)}" aria-label="${escapeAttr(`החזר לרשימה: ${i.label}`)}">↩ ${escapeHtml(i.label)}</button>`).join('')}</div></div>` : '');
  const markHTML = (t) => `<p class="form-hint">לחיצה על כל מה שלא צריך את הנתון הזה:</p>
      <div class="de-items">${t.missing.map((i) => `<button type="button" class="stock-chip${mark.picked.has(i.label) ? ' active' : ''}" data-pick="${escapeAttr(i.label)}" aria-pressed="${mark.picked.has(i.label)}">${mark.picked.has(i.label) ? '✓ ' : ''}${escapeHtml(i.label)}</button>`).join('')}</div>
      <div class="de-mark"><button type="button" class="btn btn-primary btn-sm" data-mark-save ${mark.picked.size ? '' : 'disabled'}>${mark.picked.size ? `שמור ${mark.picked.size} כלא רלוונטי` : 'לא נבחר כלום'}</button>
        <button type="button" class="btn btn-secondary btn-sm" data-mark-cancel>ביטול</button></div>`;
  const taskHTML = (t) => {
    const isOpen = open.has(`de-t-${t.id}`) ? ' open' : '';
    if (!t.missing.length && t.skipped.length) {
      return `<details class="de-list" data-part="de-t-${t.id}"${isOpen}>
        <summary class="de-task is-done"><span><b>${escapeHtml(t.title)}</b></span><span class="de-count">✓${t.total ? ` ${t.total} ·` : ''} לא רלוונטי${t.single ? '' : ` ${t.skipped.length}`}</span></summary>
        ${skippedHTML(t)}</details>`;
    }
    if (!t.missing.length) {
      return `<div class="de-task is-done"><span><b>${escapeHtml(t.title)}</b></span><span class="de-count">✓${t.total > 1 ? ` ${t.total}` : ''}</span></div>`;
    }
    const list = all.has(t.id) ? t.missing : t.missing.slice(0, SHOW);
    if (t.single) {
      return `<div class="de-single"><button type="button" class="de-task" data-task="${t.id}" data-item="${escapeAttr(t.missing[0].id)}">
        <span><b>${escapeHtml(t.title)}</b><small>${escapeHtml(t.why)}</small></span><span class="de-count is-missing">חסר ◂</span></button>${canSkipGap(t.id) ? `<button type="button" class="de-skip" data-skip-one="${t.id}">לא רלוונטי</button>` : ''}</div>`;
    }
    return `<details class="de-list" data-part="de-t-${t.id}"${isOpen}>
      <summary class="de-task"><span><b>${escapeHtml(t.title)}</b><small>${escapeHtml(t.why)}</small></span>
        <span class="de-count is-missing">חסר ${t.missing.length} מתוך ${t.total}</span></summary>
      ${mark?.taskId === t.id ? markHTML(t) : `${t.bulk ? `<button type="button" class="btn btn-primary btn-sm de-bulk" data-bulk="${t.bulk[0]}">${escapeHtml(t.bulk[1])}</button>` : ''}
      ${QUICK_FILL[t.id] && t.missing.length > 1 ? `<button type="button" class="btn btn-primary btn-sm de-bulk" data-fill-task="${t.id}">⚡ מלא את כולם בטבלה אחת</button>` : ''}
      <div class="de-items">${list.map((i) => `<button type="button" class="stock-chip" data-task="${t.id}" data-item="${escapeAttr(i.id)}">${escapeHtml(i.label)}${i.sub ? ` <small>${escapeHtml(i.sub)}</small>` : ''}</button>`).join('')}
        ${t.missing.length > list.length ? `<button type="button" class="stock-chip de-more" data-more="${t.id}">ועוד ${t.missing.length - list.length}…</button>` : ''}</div>
      ${canSkipGap(t.id) ? `<button type="button" class="de-skip" data-mark="${t.id}">סמן מה לא רלוונטי</button>` : ''}`}
      ${skippedHTML(t)}
    </details>`;
  };
  const stationHTML = (tasks) => [...new Set(tasks.map((t) => t.group || ''))].map((group) => `${group ? `<h4 class="de-group">${escapeHtml(group)}</h4>` : ''}${group === 'מוצרים' ? '<button type="button" class="btn btn-secondary btn-sm de-bulk" data-copy-product>⧉ העתק למוצרים ממוצר דומה</button>' : ''}${tasks
    .filter((t) => (t.group || '') === group).sort((a, b) => Number(!a.missing.length) - Number(!b.missing.length)).map(taskHTML).join('')}`).join('');
  return `
    <div class="data-entry">
      <div class="card de-head">
        <div class="de-head-row"><b>${gaps.percent}% מלא</b><span>${gaps.missing ? `חסרים ${gaps.missing} פרטים` : '✓ הכל מלא'}${gaps.skipped ? ` · ${gaps.skipped} לא רלוונטי` : ''}</span></div>
        <div class="de-bar" role="progressbar" aria-valuenow="${gaps.percent}" aria-valuemin="0" aria-valuemax="100" aria-label="כמה מהדאטה מלאה"><i style="width:${gaps.percent}%"></i></div>
      </div>
      ${gaps.first.length ? `<p class="mg-label">כדאי להתחיל כאן</p>
        <div class="mg-rows mg-attention">${gaps.first.map((t) => `
          <button type="button" class="mg-row" data-first="${t.id}"><span><b>${escapeHtml(t.title)} · חסר ${t.missing.length}</b><small>${escapeHtml(t.why)}</small></span><i aria-hidden="true">◂</i></button>`).join('')}</div>` : ''}
      <div class="run-secs">${gaps.stations.map((s) => `
        <details class="run-sec" data-part="de-s-${s.id}"${open.has(`de-s-${s.id}`) ? ' open' : ''}>
          <summary><span class="run-sec-title">${s.icon} ${escapeHtml(s.title)}</span><span class="run-sec-value${s.missing ? ' is-warn' : ''}">${s.missing ? `חסר ${s.missing}` : '✓ מלא'}</span><span class="flow-run-collapse-chevron" aria-hidden="true"></span></summary>
          <div class="run-sec-body">${stationHTML(s.tasks)}</div>
        </details>`).join('')}</div>
      <p class="form-hint">מעקב אצוות ואוגדן מתמלאים לבד ממה שמזינים כאן. התיעוד היומי לא נספר.</p>
    </div>`;
}

export async function renderDataEntry(container) {
  // רענון מהענן באמצע הקלדה בטבלה המהירה — לא מוחקים את המסך
  if (container.querySelector('[data-fill]')) return;
  removePill();
  if (!canAccessBackupFull(getCurrentUserRole()) || isCurrentUserReadOnly()) {
    container.innerHTML = '<div class="card"><p class="form-hint">הזנת דאטה פתוחה למנהלים בלבד.</p></div>';
    return;
  }
  if (!container.querySelector('.data-entry')) container.innerHTML = '<div class="card"><p class="form-hint">בודק מה חסר…</p></div>';
  const gaps = await loadDataGaps();
  if (container.dataset.screen && container.dataset.screen !== 'dataEntry') return;
  const all = new Set();
  const tasks = gaps.stations.flatMap((s) => s.tasks);
  const rerender = () => { if (container.dataset.screen === 'dataEntry') renderDataEntry(container); };

  const draw = () => {
    const top = container.scrollTop;
    container.innerHTML = dataEntryHTML(gaps, { open: openParts(), all, mark: marking });
    container.scrollTop = top;
    container.querySelectorAll('details[data-part]').forEach((d) => {
      d.addEventListener('toggle', () => setPartOpen(d.dataset.part, d.open));
    });
    container.querySelector('.data-entry').addEventListener('click', async (e) => {
      const btn = e.target.closest('button');
      if (!btn) return;
      const { task, item, first, bulk, more, fillTask, mark, pick, unskip, skipOne } = btn.dataset;
      const skip = async (id, names, on) => {
        btn.disabled = true;
        try { await setGapNotRelevant(id, names, on); } catch (err) { btn.disabled = false; throw err; }
        marking = null;
        showToast(on ? `✓ ${names.length === 1 ? names[0] : `${names.length} פריטים`}: לא רלוונטי` : `${names[0]}: חזר לרשימה`);
        await renderDataEntry(container);
      };
      try {
        if (mark) { marking = { taskId: mark, picked: new Set() }; draw(); return; }
        if (pick) { if (!marking.picked.delete(pick)) marking.picked.add(pick); draw(); return; }
        if ('markCancel' in btn.dataset) { marking = null; draw(); return; }
        if ('markSave' in btn.dataset) { await skip(marking.taskId, [...marking.picked], true); return; }
        if (unskip) { await skip(unskip, [btn.dataset.name], false); return; }
        if (skipOne) { await skip(skipOne, [tasks.find((t) => t.id === skipOne).missing[0].label], true); return; }
        if (more) { all.add(more); draw(); return; }
        if (fillTask) {
          const t = tasks.find((x) => x.id === fillTask);
          await openQuickFill(container, {
            taskId: fillTask, title: t.title, ids: t.missing.map((m) => m.id), onExit: () => { container.innerHTML = ''; rerender(); },
          });
          return;
        }
        if ('copyProduct' in btn.dataset) {
          const { openProductCopy } = await import('./product-copy-ui.js?v=805');
          await openProductCopy(container, { onExit: () => { container.innerHTML = ''; rerender(); } });
          return;
        }
        if (bulk === 'photos') {
          const { openPhotoRun } = await import('./photo-run.js?v=805');
          openPhotoRun(container, {
            items: tasks.find((x) => x.id === 'product-image').missing, onExit: () => { container.innerHTML = ''; rerender(); },
          });
          return;
        }
        if (bulk) { await openBulk(bulk, rerender); return; }
        if (first) {
          const station = gaps.stations.find((s) => s.tasks.some((t) => t.id === first));
          setPartOpen(`de-s-${station.id}`, true);
          setPartOpen(`de-t-${first}`, true);
          draw();
          container.querySelector(`[data-part="de-t-${first}"], [data-task="${first}"]`)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
          return;
        }
        const found = tasks.find((t) => t.id === task)?.missing.find((i) => String(i.id) === item);
        if (found) await openItem(task, found, rerender);
      } catch (err) { showToast(err.message || 'שגיאה'); }
    });
  };
  draw();
}
