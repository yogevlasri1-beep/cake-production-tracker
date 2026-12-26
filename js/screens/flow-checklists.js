/**
 * צ׳קליסטים של תזרים — הכנות וניקיון.
 * 1. ניהול: רשימה קבועה לכל תזרים (בונים פעם אחת), עם העתקה מתזרים אחר.
 * 2. באצווה: רשימה פתוחה בדף — שורה גדולה, לחיצה מסמנת ✓ ושעה.
 * הרשימות נשמרות בטבלאות הקיימות (flowChecklistItems / flowCleaningTasks, runPreparationChecks / runCleaningChecks).
 */
import {
  db,
  getFlowPreparations,
  getAvailableChecklistTasksForFlow,
  addFlowPreparation,
  linkChecklistTaskToFlow,
  deleteFlowPreparation,
  setFlowPreparationOrder,
  getFlowCleaningTasks,
  addFlowCleaningTask,
  deleteFlowCleaningTask,
  setFlowCleaningTaskOrder,
  setRunPreparationChecked,
  setRunCleaningChecked,
} from '../db.js?v=804';
import { escapeHtml, showToast } from '../utils.js?v=804';
import { requestAutoBackupNow } from '../backup-service.js?v=804';

const KINDS = {
  prep: { icon: '✅', title: 'צ׳קליסט הכנות', placeholder: 'למשל: להוציא חמאה מהמקרר', empty: 'אין עדיין הכנות ברשימה' },
  clean: { icon: '🧹', title: 'צ׳קליסט ניקיון', placeholder: 'למשל: ניקוי מיקסר', empty: 'אין עדיין משימות ניקיון ברשימה' },
};

/* ───────── ניהול (בנייה ועריכה של תזרים) ───────── */

async function flowsWithLists(flowId) {
  const [flows, prepLinks, cleanTasks] = await Promise.all([
    db.flows.toArray(),
    db.flowChecklistItems.toArray(),
    db.flowCleaningTasks.toArray(),
  ]);
  const prepCount = new Map();
  for (const l of prepLinks) prepCount.set(Number(l.flowId), (prepCount.get(Number(l.flowId)) || 0) + 1);
  const cleanCount = new Map();
  for (const t of cleanTasks) cleanCount.set(Number(t.flowId), (cleanCount.get(Number(t.flowId)) || 0) + 1);
  return flows
    .filter((f) => Number(f.id) !== Number(flowId))
    .map((f) => ({ id: f.id, name: f.name, prep: prepCount.get(Number(f.id)) || 0, clean: cleanCount.get(Number(f.id)) || 0 }))
    .sort((a, b) => String(a.name).localeCompare(String(b.name), 'he'));
}

function manageListHTML(kind, rows, { library = [], sources = [], past = { names: [] } } = {}) {
  const k = KINDS[kind];
  const copyFrom = sources.filter((f) => f[kind] > 0);
  return `
    <div class="fcl-manage" data-kind="${kind}">
      <div class="fcl-manage-head">${k.icon} ${k.title} <span class="fcl-count">${rows.length}</span></div>
      ${rows.length ? `
        <ol class="fcl-manage-list">
          ${rows.map((row, i) => `
            <li class="fcl-manage-item" data-id="${row.id}">
              <span class="fcl-manage-name">${escapeHtml(row.name)}</span>
              <button type="button" class="fcl-icon-btn fcl-move" data-dir="-1" ${i === 0 ? 'disabled' : ''} aria-label="למעלה">⬆</button>
              <button type="button" class="fcl-icon-btn fcl-move" data-dir="1" ${i === rows.length - 1 ? 'disabled' : ''} aria-label="למטה">⬇</button>
              <button type="button" class="fcl-icon-btn fcl-remove" aria-label="הסר">🗑</button>
            </li>`).join('')}
        </ol>` : `<p class="form-hint" style="margin:4px 0">${k.empty}</p>`}
      <div class="fcl-add-row">
        <input type="text" class="fcl-add-input" placeholder="${escapeHtml(k.placeholder)}" maxlength="80" enterkeyhint="done">
        <button type="button" class="btn btn-secondary btn-sm fcl-add">+ הוסף</button>
      </div>
      ${past.names.length ? `
        <div class="fcl-library">
          <span class="form-hint">מהאצווה האחרונה עם צ׳קליסט:</span>
          ${past.names.map((n) => `<button type="button" class="pm-chip pm-chip--btn fcl-past" data-name="${escapeHtml(n)}">+ ${escapeHtml(n)}</button>`).join('')}
          ${past.names.length > 1 ? `<button type="button" class="btn btn-secondary btn-sm fcl-past-all">↩ החזר את כולן (${past.names.length})</button>` : ''}
        </div>` : ''}
      ${library.length ? `
        <div class="fcl-library">
          <span class="form-hint">מהספרייה:</span>
          ${library.map((t) => `<button type="button" class="pm-chip pm-chip--btn fcl-lib" data-task-id="${t.id}">+ ${escapeHtml(t.name)}</button>`).join('')}
        </div>` : ''}
      ${copyFrom.length ? `
        <div class="fcl-add-row">
          <select class="fcl-copy-select">
            <option value="">העתק רשימה מתזרים אחר…</option>
            ${copyFrom.map((f) => `<option value="${f.id}">${escapeHtml(f.name)} (${f[kind]})</option>`).join('')}
          </select>
          <button type="button" class="btn btn-secondary btn-sm fcl-copy">העתק</button>
        </div>` : ''}
    </div>`;
}

/** kinds — אילו רשימות להציג (ברירת מחדל: הכנות וניקיון יחד) */
export async function flowChecklistsManageHTML(flowId, { kinds = ['prep', 'clean'] } = {}) {
  const [preps, cleans, allTasks, sources, past] = await Promise.all([
    getFlowPreparations(flowId, { pruneDuplicates: true }),
    getFlowCleaningTasks(flowId),
    getAvailableChecklistTasksForFlow(flowId).catch(() => []),
    flowsWithLists(flowId),
    kinds.includes('prep') ? prepsFromLastRun(flowId) : { names: [] },
  ]);
  const library = allTasks.filter((t) => !past.names.includes(String(t.name).trim())); // כל משימה מוצעת פעם אחת
  return `
    <div class="fcl-manage-wrap">
      <p class="form-hint" style="margin:0 0 6px">בונים את הרשימות פעם אחת — וכל אצווה חדשה של התזרים מקבלת אותן מוכנות לסימון.</p>
      ${kinds.includes('prep') ? manageListHTML('prep', preps.map((p) => ({ id: p.id, name: p.name })), { library, sources, past }) : ''}
      ${kinds.includes('clean') ? manageListHTML('clean', cleans.map((t) => ({ id: t.id, name: t.name })), { sources }) : ''}
    </div>`;
}

/**
 * רשימת ההכנות כמו שהייתה באצווה האחרונה של התזרים שהיה בה צ׳קליסט, בלי מה שכבר ברשימה.
 * האצוות שומרות עותק של השמות, ולכן אפשר להחזיר מהן רשימה שנמחקה.
 */
export async function prepsFromLastRun(flowId) {
  const runs = (await db.productionRuns.where('flowId').equals(Number(flowId)).toArray())
    .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')) || b.id - a.id);
  const have = new Set((await getFlowPreparations(flowId)).map((p) => p.name.trim()));
  for (const run of runs) {
    const checks = await db.runPreparationChecks.where('runId').equals(run.id).toArray();
    if (!checks.length) continue;
    checks.sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.id - b.id);
    const names = [...new Set(checks.map((c) => String(c.name || '').trim()).filter(Boolean))].filter((n) => !have.has(n));
    return { names };
  }
  return { names: [] };
}

/** תזרימי מוצר בלי צ׳קליסט הכנות, שבאצוות שלהם נשמרה רשימה */
export async function flowsMissingPreps(flows) {
  const out = [];
  for (const flow of flows) {
    if ((await getFlowPreparations(flow.id)).length) continue;
    const { names } = await prepsFromLastRun(flow.id);
    if (names.length) out.push({ flow, names });
  }
  return out;
}

async function addPreps(flowId, names) {
  for (const name of names) await addFlowPreparation(flowId, name);
}

export function missingPrepsHTML(missing) {
  if (!missing.length) return '';
  return `<div class="card fcl-missing"><p><b>צ׳קליסט ההכנות חסר ב${missing.length === 1 ? 'תזרים אחד' : `-${missing.length} תזרימים`}:</b> ${missing.map((m) => escapeHtml(m.flow.name)).join(', ')}. הרשימות נשמרו באצוות הקודמות.</p>
    <button type="button" class="btn btn-primary btn-sm" data-restore-preps>↩ החזר את הצ׳קליסטים</button></div>`;
}

export function bindMissingPreps(container, missing, onDone) {
  container.querySelector('[data-restore-preps]')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      for (const m of missing) await addPreps(m.flow.id, m.names);
      requestAutoBackupNow().catch(() => {});
      showToast(`הצ׳קליסט חזר ל${missing.length === 1 ? 'תזרים אחד' : `-${missing.length} תזרימים`} ✓`);
    } catch (err) {
      showToast(err.message || 'לא הוחזר');
    }
    onDone();
  });
}

async function copyListFromFlow(kind, fromFlowId, toFlowId) {
  let added = 0;
  if (kind === 'prep') {
    const have = new Set((await getFlowPreparations(toFlowId)).map((p) => p.name));
    for (const p of await getFlowPreparations(fromFlowId)) {
      if (have.has(p.name)) continue;
      await addFlowPreparation(toFlowId, p.name);
      have.add(p.name);
      added += 1;
    }
  } else {
    const have = new Set((await getFlowCleaningTasks(toFlowId)).map((t) => t.name));
    for (const t of await getFlowCleaningTasks(fromFlowId)) {
      if (have.has(t.name)) continue;
      await addFlowCleaningTask(toFlowId, t.name);
      have.add(t.name);
      added += 1;
    }
  }
  return added;
}

/** מחבר את כפתורי הניהול. host = האלמנט שמכיל את flowChecklistsManageHTML */
export function bindFlowChecklistsManage(host, flowId, { kinds, onChange } = {}) {
  const reload = async () => {
    host.innerHTML = await flowChecklistsManageHTML(flowId, { kinds });
    bindFlowChecklistsManage(host, flowId, { kinds, onChange });
    onChange?.(host.querySelectorAll('.fcl-manage-item').length);
  };
  const act = async (fn, okMsg) => {
    try {
      await fn();
      requestAutoBackupNow().catch(() => {});
      if (okMsg) showToast(okMsg);
      await reload();
    } catch (err) {
      showToast(err.message || 'שגיאה');
    }
  };
  host.querySelectorAll('.fcl-manage').forEach((box) => {
    const kind = box.dataset.kind;
    const input = box.querySelector('.fcl-add-input');
    const add = () => {
      const name = input?.value?.trim();
      if (!name) return showToast('רשמו שם משימה');
      return act(() => (kind === 'prep' ? addFlowPreparation(flowId, name) : addFlowCleaningTask(flowId, name)), 'נוסף ✓');
    };
    box.querySelector('.fcl-add')?.addEventListener('click', add);
    input?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); add(); }
    });
    box.querySelectorAll('.fcl-remove').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = Number(btn.closest('.fcl-manage-item')?.dataset.id);
        act(() => (kind === 'prep' ? deleteFlowPreparation(id) : deleteFlowCleaningTask(id)));
      });
    });
    box.querySelectorAll('.fcl-move').forEach((btn) => {
      btn.addEventListener('click', () => {
        const ids = [...box.querySelectorAll('.fcl-manage-item')].map((li) => Number(li.dataset.id));
        const id = Number(btn.closest('.fcl-manage-item')?.dataset.id);
        const i = ids.indexOf(id);
        const j = i + Number(btn.dataset.dir);
        if (i < 0 || j < 0 || j >= ids.length) return;
        [ids[i], ids[j]] = [ids[j], ids[i]];
        act(() => (kind === 'prep' ? setFlowPreparationOrder(flowId, ids) : setFlowCleaningTaskOrder(flowId, ids)));
      });
    });
    box.querySelectorAll('.fcl-lib').forEach((btn) => {
      btn.addEventListener('click', () => act(() => linkChecklistTaskToFlow(flowId, Number(btn.dataset.taskId)), 'נוסף ✓'));
    });
    const past = [...box.querySelectorAll('.fcl-past')];
    past.forEach((btn) => btn.addEventListener('click', () => act(() => addPreps(flowId, [btn.dataset.name]), 'נוסף ✓')));
    box.querySelector('.fcl-past-all')?.addEventListener('click', (e) => {
      e.currentTarget.disabled = true;
      act(() => addPreps(flowId, past.map((b) => b.dataset.name)), `חזרו ${past.length} משימות ✓`);
    });
    box.querySelector('.fcl-copy')?.addEventListener('click', () => {
      const from = Number(box.querySelector('.fcl-copy-select')?.value);
      if (!from) return showToast('בחרו תזרים להעתקה');
      act(async () => {
        const n = await copyListFromFlow(kind, from, flowId);
        showToast(n ? `הועתקו ${n} משימות ✓` : 'כל המשימות כבר ברשימה');
      });
    });
  });
}

/* ───────── באצווה — רשימה פתוחה לסימון ───────── */

function timeLabel(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' });
}

/** רשימת סימון לאצווה. kind = prep | clean */
export function runChecklistHTML(kind, checks = [], { flowLabel = '', open = null, collapseKey = '' } = {}) {
  const k = KINDS[kind];
  const done = checks.filter((c) => c.checked).length;
  const total = checks.length;
  const complete = total > 0 && done === total;
  return `
    <details class="card run-checklist run-checklist--${kind}${complete ? ' is-complete' : ''}" id="run-checklist-${kind}" data-kind="${kind}"${collapseKey ? ` data-run-collapse="${collapseKey}"` : ''}${(open ?? !complete) ? ' open' : ''}>
      <summary class="run-checklist-head">
        <span class="run-checklist-title">${k.icon} ${k.title}</span>
        <span class="run-checklist-count">${total ? `${done}/${total}` : '—'}</span>
      </summary>
      ${total ? `
        <div class="run-checklist-bar"><span style="width:${Math.round((done / total) * 100)}%"></span></div>
        <ul class="run-checklist-list">
          ${checks.map((c) => `
            <li class="run-check-item${c.checked ? ' is-checked' : ''}">
              <label class="run-check-label">
                <input type="checkbox" class="run-check-input" data-check-id="${c.id}" ${c.checked ? 'checked' : ''}>
                <span class="run-check-box" aria-hidden="true">${c.checked ? '✓' : ''}</span>
                <span class="run-check-name">${escapeHtml(c.name)}</span>
                <span class="run-check-time">${c.checked ? timeLabel(c.checkedAt) : ''}</span>
              </label>
            </li>`).join('')}
        </ul>` : `<p class="form-hint" style="margin:6px 0 0">${k.empty}${flowLabel ? ` בתזרים «${escapeHtml(flowLabel)}»` : ''}. בונים אותה פעם אחת בעריכת התזרים.</p>`}
    </details>`;
}

function refreshCounts(box) {
  const inputs = [...box.querySelectorAll('.run-check-input')];
  const done = inputs.filter((el) => el.checked).length;
  const total = inputs.length;
  const count = box.querySelector('.run-checklist-count');
  if (count) count.textContent = total ? `${done}/${total}` : '—';
  const bar = box.querySelector('.run-checklist-bar span');
  if (bar) bar.style.width = `${total ? Math.round((done / total) * 100) : 0}%`;
  box.classList.toggle('is-complete', total > 0 && done === total);
  return { done, total };
}

/** סימון / ביטול. onChange({kind, done, total}) — לעדכון כפתורים במקום אחר */
export function bindRunChecklists(container, { onChange } = {}) {
  container.querySelectorAll('.run-checklist').forEach((box) => {
    const kind = box.dataset.kind;
    box.querySelectorAll('.run-check-input').forEach((input) => {
      input.addEventListener('change', async () => {
        const item = input.closest('.run-check-item');
        const checked = input.checked;
        try {
          await (kind === 'prep' ? setRunPreparationChecked : setRunCleaningChecked)(Number(input.dataset.checkId), checked);
          requestAutoBackupNow().catch(() => {});
          item?.classList.toggle('is-checked', checked);
          const mark = item?.querySelector('.run-check-box');
          if (mark) mark.textContent = checked ? '✓' : '';
          const time = item?.querySelector('.run-check-time');
          if (time) time.textContent = checked ? timeLabel(new Date().toISOString()) : '';
          const counts = refreshCounts(box);
          onChange?.({ kind, ...counts });
        } catch (err) {
          input.checked = !checked;
          showToast(err.message || 'שגיאה');
        }
      });
    });
  });
}
