/** ⚡ טבלה מהירה בתוך «הזנת דאטה»: מקלידים ברצף ושומרים הכל בלחיצה אחת. */
import { checkFillRow, loadQuickFill, saveFillRow } from '../quick-fill.js?v=783';
import { escapeAttr, escapeHtml, showToast } from '../utils.js?v=783';

/** מה שהוקלד ועוד לא נשמר — נשאר גם אם יצאו מהמסך באמצע */
const drafts = new Map();
const draftOf = (taskId) => { if (!drafts.has(taskId)) drafts.set(taskId, new Map()); return drafts.get(taskId); };

function inputHTML(input, value, label, suffix) {
  const attrs = `data-key="${input.key}" aria-label="${escapeAttr(`${input.label} — ${label}`)}"`;
  if (input.type === 'select') {
    return `<select ${attrs}><option value="">${escapeHtml(input.label)}…</option>${input.options.map((o) => `<option value="${escapeAttr(o.id)}"${String(o.id) === String(value) ? ' selected' : ''}>${escapeHtml(o.label)}</option>`).join('')}</select>`;
  }
  const type = input.type === 'tel' ? 'type="tel" inputmode="tel" dir="ltr"' : 'type="number" inputmode="decimal" min="0" step="any"';
  return `<label class="qf-field"><input ${type} ${attrs} value="${escapeAttr(value || '')}" enterkeyhint="next" autocomplete="off">${suffix ? `<small>${escapeHtml(suffix)}</small>` : ''}</label>`;
}

export function quickFillHTML(title, fill, draft = new Map()) {
  const one = fill.inputs.length === 1 ? '' : ' is-two';
  return `
    <div class="qf" data-fill>
      <div class="run-top">
        <button type="button" class="run-icon-btn" data-qf="back" aria-label="חזרה להזנת דאטה">→</button>
        <div class="run-top-name"><h2>${escapeHtml(title)}</h2><p>${escapeHtml(fill.hint)}</p></div>
      </div>
      ${fill.same && fill.rows.length > 1 ? `<div class="card qf-same"><b>אותו ערך לכולם</b>
        <div class="qf-inputs${one}" data-same>${fill.inputs.map((i) => inputHTML(i, '', 'לכולם', i.suffix?.({}) || '')).join('')}</div>
        <button type="button" class="btn btn-secondary btn-sm" data-qf="same">מלא בשורות הריקות</button></div>` : ''}
      <div class="card qf-rows">${fill.rows.map((row) => {
    const v = draft.get(String(row.id)) || {};
    const sub = fill.sub?.(row) || '';
    return `<div class="qf-row" data-id="${escapeAttr(row.id)}">
          <div class="qf-name">${escapeHtml(row.name)}${sub ? `<small>${escapeHtml(sub)}</small>` : ''}</div>
          <div class="qf-inputs${one}">${fill.inputs.map((i) => inputHTML(i, v[i.key], row.name, i.suffix?.(row) || '')).join('')}</div>
          <p class="qf-error" role="alert" hidden></p>
        </div>`;
  }).join('') || '<p class="form-hint">✓ הכל מלא</p>'}</div>
      <div class="qf-save"><button type="button" class="btn btn-primary" data-qf="save" disabled></button></div>
    </div>`;
}

/** onExit — חזרה לרשימה. הטבלה מחליפה את תוכן המסך, לא חלון קופץ, כדי שלחיצה בצד לא תסגור אותה. */
export async function openQuickFill(container, { taskId, title, ids, onExit }) {
  const fill = await loadQuickFill(taskId, ids);
  const draft = draftOf(taskId);
  container.innerHTML = quickFillHTML(title, fill, draft);
  container.scrollTop = 0;
  const root = container.querySelector('[data-fill]');
  const saveBtn = root.querySelector('[data-qf="save"]');
  let saving = false;

  const rowEls = () => [...root.querySelectorAll('.qf-row:not(.is-saved)')];
  const read = (el) => Object.fromEntries([...el.querySelectorAll('[data-key]')].map((i) => [i.dataset.key, i.value]));
  const showError = (el, message) => {
    const p = el.querySelector('.qf-error');
    p.hidden = !message;
    p.textContent = message || '';
    el.classList.toggle('is-error', !!message);
  };
  const paint = () => {
    const states = rowEls().map((el) => checkFillRow(taskId, read(el)).state);
    const typed = states.filter((s) => s !== 'empty').length;
    saveBtn.disabled = saving || !typed;
    saveBtn.textContent = saving ? 'שומר…' : typed ? `💾 שמור ${typed === 1 ? 'שורה אחת' : `${typed} שורות`}` : 'אין עדיין מה לשמור';
  };

  root.addEventListener('input', (e) => {
    const el = e.target.closest('.qf-row');
    if (!el) return;
    draft.set(el.dataset.id, read(el));
    showError(el, '');
    paint();
  });
  // Enter / «הבא» במקלדת: לשדה הבא
  root.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || !e.target.matches('input')) return;
    e.preventDefault();
    const all = [...root.querySelectorAll('.qf-row:not(.is-saved) [data-key]')];
    const next = all[all.indexOf(e.target) + 1];
    if (next) next.focus(); else e.target.blur();
  });

  async function save() {
    if (saving) return;
    const jobs = [];
    for (const el of rowEls()) {
      const check = checkFillRow(taskId, read(el));
      showError(el, check.state === 'error' ? check.error : '');
      if (check.state === 'ready') jobs.push(el);
    }
    const bad = root.querySelector('.qf-row.is-error');
    if (!jobs.length) { bad?.scrollIntoView({ block: 'center' }); return; }
    saving = true;
    root.querySelectorAll('[data-key]').forEach((i) => { i.disabled = true; });
    paint();
    let saved = 0;
    let filled = 0;
    let failed = 0;
    for (const el of jobs) {
      try {
        const result = await saveFillRow(taskId, el.dataset.id, read(el));
        if (result === 'saved') saved += 1; else filled += 1;
        draft.delete(el.dataset.id);
        el.classList.add('is-saved');
        if (result === 'filled') showError(el, 'כבר מולא במקום אחר, לא שינינו');
        el.classList.remove('is-error');
      } catch (err) {
        failed += 1;
        showError(el, err.message || 'לא נשמר');
      }
    }
    saving = false;
    rowEls().forEach((el) => el.querySelectorAll('[data-key]').forEach((i) => { i.disabled = false; }));
    root.querySelectorAll('[data-same] [data-key]').forEach((i) => { i.disabled = false; });
    paint();
    if (saved && fill.price) import('../backup-service.js?v=783').then((m) => m.requestAutoBackupNow()).catch(() => {});
    showToast([saved && `✓ נשמרו ${saved}`, filled && `${filled} כבר היו מלאים`, failed && `${failed} לא נשמרו`].filter(Boolean).join(' · '));
    if (!root.isConnected) return;
    const left = root.querySelector('.qf-row.is-error');
    if (left) left.scrollIntoView({ block: 'center' });
    else if (!rowEls().length) onExit();
  }

  root.addEventListener('click', (e) => {
    const act = e.target.closest('[data-qf]')?.dataset.qf;
    if (act === 'save') save();
    else if (act === 'back' && !saving) onExit();
    else if (act === 'same' && !saving) {
      const values = read(root.querySelector('[data-same]'));
      const check = checkFillRow(taskId, values);
      if (check.state !== 'ready') { showToast(check.error || 'בחר קודם ערך'); return; }
      let n = 0;
      for (const el of rowEls()) {
        if (checkFillRow(taskId, read(el)).state !== 'empty') continue;
        el.querySelectorAll('[data-key]').forEach((i) => { i.value = values[i.dataset.key]; });
        draft.set(el.dataset.id, read(el));
        n += 1;
      }
      paint();
      showToast(n ? `מולאו ${n} שורות. לבדוק ואז «שמור»` : 'אין שורות ריקות');
    }
  });
  paint();
}
