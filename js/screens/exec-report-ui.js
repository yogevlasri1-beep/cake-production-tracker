/**
 * «דוח למנכ״ל»: חלון עם הדוח, בחירת תקופה, הערה ושליחה. נפתח מהבית, מעמדת מנהל ומעמדת דוחות.
 * כתיבה יחידה: סימון «נשלח» / «נסגר» בהגדרות. שום נתון ייצור לא משתנה.
 */
import { closeModal, openModal } from '../modal.js?v=805';
import { escapeHtml, formatMoney, showToast, todayISO } from '../utils.js?v=805';
import { getCurrentUserRole, getCurrentWorkspaceAccess, isCurrentUserReadOnly } from '../auth.js?v=805';
import { canAccessWorkspace } from '../permissions.js?v=805';
import {
  dismissExecReport, dueReports, EXEC_TYPES, execChanged, execEnds, execKey, execPeriod, lastEnded, loadDueReports, loadExecRecords, loadExecReport, loadRealProfit, saveExecSent,
} from '../exec-report.js?v=805';
import { aiReady, askAi, fillAnswer, loadAiOff, refreshAiReady, reportFacts } from '../ai-insights.js?v=805';
import { execFiles, execKpis, execPrintHtml, execRealRows, materialLine } from '../exec-report-page.js?v=805';

const MONEY_KEY = 'yitzur-exec-money';
const COUNT = { weekly: 13, monthly: 13, yearly: 3 };

export function canSeeExecReport(role = getCurrentUserRole()) {
  return role === 'manager' || role === 'admin';
}

const row = (a, b) => `<li><b>${escapeHtml(a)}</b> ${escapeHtml(b)}</li>`;
const section = (title, html) => (html ? `<h4>${title}</h4>${html}` : '');

export function execReportHTML(r, real = null) {
  if (r.empty) return `<p class="rov-empty">אין רישום ייצור בתקופה הזו (${escapeHtml(r.label)}).</p>`;
  const max = Math.max(1, ...r.trend.map((t) => t.value));
  const maxCat = Math.max(1, ...r.categories.map((c) => c.value));
  return `
    <div class="exr">
      <p class="exr-sum">${r.summary.map(escapeHtml).join(' ')}</p>
      <div class="rov-nums exr-nums">${execKpis(r).map((k) => `<div><span>${k.label}</span><strong>${escapeHtml(k.value)}</strong>${k.delta ? `<span class="rov-delta ${k.delta.tone ? `rov-delta--${k.delta.tone}` : ''}">${k.delta.text}</span>` : ''}</div>`).join('')}</div>
      ${r.vs ? `<p class="rov-sub">החצים: מול ${escapeHtml(r.vs)}</p>` : ''}
      ${real ? section('כולל שכר והוצאות', `<ul class="exr-real">${execRealRows(real).map(([a, b]) => `<li><span>${a}</span><b>${escapeHtml(b)}</b></li>`).join('')}</ul>`) : ''}
      ${section('שווי לפי קטגוריה', r.categories.map((c) => `<div class="exr-cat"><span>${escapeHtml(c.name)}</span><b>${formatMoney(c.value)}</b><i style="width:${Math.max(1, Math.round((c.value / maxCat) * 100))}%"></i></div>`).join(''))}
      ${section(r.trendTitle, `<div class="exr-bars">${r.trend.map((t) => `<div title="${escapeHtml(t.label)}: ${t.value > 0 ? formatMoney(Math.round(t.value)) : 'אין רישום'}"><i style="height:${Math.round((t.value / max) * 80)}%"></i><span>${escapeHtml(t.label.replace(/\/\d+$/, ''))}</span></div>`).join('')}</div>${r.bestLine ? `<p class="rov-sub">${escapeHtml(r.bestLine)}</p>` : ''}`)}
      ${section(`${r.type === 'yearly' ? '10' : '5'} המוצרים המובילים`, `<ul class="exr-top">${r.top.map((p) => `<li><b>${escapeHtml(p.name)}</b><span>${escapeHtml(p.qty)} · ${formatMoney(p.value)}${p.pct == null ? '' : ` · נשאר ${p.pct}%`}</span></li>`).join('')}</ul>`)}
      ${section('מול התוכנית', r.planLine ? `<p>${escapeHtml(r.planLine)}</p>` : '')}
      ${section('מה השתנה', r.why || r.changes.length ? `<ul>${r.why ? `<li>${escapeHtml(r.why)}</li>` : ''}${r.changes.map((c) => row(`${c.name}:`, c.text)).join('')}</ul>` : '')}
      ${section('חומרים שהתייקרו', r.materials.length ? `<ul>${r.materials.map((m) => row(`${m.name}:`, materialLine(m))).join('')}</ul>` : '')}
      ${section('דורש החלטה', r.decisions.length ? `<ul>${r.decisions.map((d) => `<li>${escapeHtml(d)}</li>`).join('')}</ul>` : '')}
      ${r.notes.map((n) => `<p class="rov-sub">${escapeHtml(n)}</p>`).join('')}
    </div>`;
}

let state = null;

const body = () => document.getElementById('modal-body');

function toolbarHTML() {
  const { type, end, records, today } = state;
  const opts = execEnds(type, today, COUNT[type]).map((e) => {
    const rec = records.get(execKey(type, e));
    const mark = rec?.status === 'sent' ? ' ✓ נשלח' : (e > today ? ' · עד עכשיו' : '');
    return `<option value="${e}"${e === end ? ' selected' : ''}>${escapeHtml(execPeriod(type, e).label)}${mark}</option>`;
  });
  return `
    <div class="exr-tools">
      <div class="exr-types" role="group" aria-label="סוג הדוח">${Object.entries(EXEC_TYPES).map(([k, l]) => `<button type="button" class="btn btn-sm ${k === type ? 'btn-primary' : 'btn-secondary'}" data-exr-type="${k}" aria-pressed="${k === type}">${l}</button>`).join('')}</div>
      <select id="exr-end" aria-label="תקופה">${opts.join('')}</select>
      ${state.real ? `<select id="exr-money" aria-label="איזה כסף להציג"><option value="gross">לפני שכר והוצאות</option><option value="real"${state.money === 'real' ? ' selected' : ''}>כולל רווח אמיתי</option></select>` : ''}
    </div>`;
}

function render() {
  const { report, live, record, note, readOnly } = state;
  const real = state.money === 'real' ? state.real : null;
  const changed = record?.status === 'sent' && report !== live && execChanged(report, live);
  const checks = report === live && !report.empty && !readOnly ? report.checks || [] : [];
  body().innerHTML = `
    ${toolbarHTML()}
    ${record?.status === 'sent' && report !== live ? `<p class="rov-sub">זה העותק שנשלח ב-${escapeHtml(new Date(record.sentAt).toLocaleDateString('he-IL'))}.</p>` : ''}
    ${changed ? '<button type="button" class="rov-fix" id="exr-refresh"><span>המספרים השתנו מאז השליחה</span><b>הכן מחדש</b></button>' : ''}
    ${checks.length ? `<details class="exr-checks" open><summary>לבדוק לפני השליחה (${checks.length}). המנכ״ל לא רואה את זה</summary><ul>${checks.map((c) => `<li>${escapeHtml(c.text)}${c.fix ? ' <button type="button" class="btn btn-secondary btn-sm exr-fix">תקן</button>' : ''}</li>`).join('')}</ul></details>` : ''}
    ${execReportHTML(report, real)}
    ${report.empty || readOnly ? '' : `<div class="exr-note-head"><label for="exr-note">הערה שלי (לא חובה)</label>${aiReady() && state.aiOff && !state.aiOff.has('summary') ? '<button type="button" class="btn btn-secondary btn-sm" id="exr-ai">✨ נסח לי</button>' : ''}</div>
      <div class="exr-note"><textarea id="exr-note" rows="3" maxlength="400" placeholder="תופיע בראש הדוח">${escapeHtml(note)}</textarea></div>`}`;
  const canClose = !record && !readOnly && dueReports(state.today, [{ date: state.end, isWaste: false }], new Set(state.records.keys())).some((d) => d.type === state.type && d.end === state.end);
  document.getElementById('modal-footer').innerHTML = report.empty ? '' : `
    <button type="button" class="btn btn-primary" id="exr-send">📤 שלח</button>
    <button type="button" class="btn btn-secondary" id="exr-print">הדפסה</button>
    ${canClose ? '<button type="button" class="btn btn-secondary" id="exr-dismiss">לא לשלוח</button>' : ''}`;
  bind();
}

async function load(type, end) {
  const token = {};
  state = { ...state, type, end, token };
  body().innerHTML = `${toolbarHTML()}<p class="rov-empty">מכין את הדוח…</p>`;
  document.getElementById('modal-footer').innerHTML = '';
  bind();
  try {
    const finance = canAccessWorkspace(getCurrentUserRole(), 'finance', getCurrentWorkspaceAccess());
    const [live, records, real, aiOff] = await Promise.all([
     
      loadExecReport(type, end, state.today), loadExecRecords(), finance ? loadRealProfit(type, end).catch(() => null) : null, loadAiOff(),
    ]);
    // נסגר או הוחלפה תקופה בזמן הטעינה
    if (state?.token !== token) return;
    const record = records.get(execKey(type, end)) || null;
    Object.assign(state, { live, records, real, aiOff, record, report: record?.report || live, note: record?.note || '' });
    render();
  } catch (err) {
    console.warn('exec report', err);
    if (state?.token === token) body().innerHTML = `${toolbarHTML()}<p class="rov-empty">הדוח לא נטען. נסו שוב.</p>`;
    bind();
  }
}

async function send(btn) {
  if (btn.disabled) return;
  btn.disabled = true;
  const cur = state;
  try {
    const { shareOrDownloadFiles } = await sharePromise;
    const files = execFiles(cur.report, { note: cur.note.trim(), real: cur.money === 'real' ? cur.real : null });
    const result = await shareOrDownloadFiles(files, { title: `${cur.report.title} ${cur.report.label}` });
    if (result === 'cancelled') return;
    if (!cur.readOnly && !cur.report.partial) {
      await saveExecSent(cur.report, cur.note.trim());
      cur.onChange?.();
    }
    showToast(result === 'shared' ? 'הדוח נשלח ✓' : 'הקובץ ירד למחשב. אפשר לצרף אותו למייל ✓');
    if (state === cur) closeModal();
  } catch (err) {
    showToast(err.message || 'השליחה לא הצליחה');
  } finally {
    btn.disabled = false;
  }
}

let sharePromise = null;

/** טיוטה לתוך תיבת ההערה. יוגב מתקן ושולח; שום דבר לא נכנס לדוח בלי שראה */
async function draftNote(btn) {
  const cur = state;
  btn.disabled = true;
  btn.textContent = 'מנסח…';
  try {
    const sheet = reportFacts(cur.report);
    const draft = fillAnswer((await askAi('summary', { facts: sheet.lines })).text, sheet);
    if (state !== cur || !btn.isConnected) return;
    const area = document.getElementById('exr-note');
    area.value = [cur.note.trim(), draft].filter(Boolean).join('\n').slice(0, 400);
    cur.note = area.value;
    area.rows = 5;
    showToast('הטיוטה מוכנה. כדאי לקרוא ולתקן לפני ששולחים');
  } catch (err) {
    showToast(err.message || 'ה-AI לא זמין כרגע');
  } finally {
    btn.disabled = false;
    btn.textContent = '✨ נסח לי';
  }
}

function bind() {
  const $ = (id) => document.getElementById(id);
  body().querySelectorAll('[data-exr-type]').forEach((b) => b.addEventListener('click', () => load(b.dataset.exrType, lastEnded(b.dataset.exrType, state.today))));
  $('exr-end')?.addEventListener('change', (e) => load(state.type, e.target.value));
  $('exr-money')?.addEventListener('change', (e) => {
    state.money = e.target.value;
    try { localStorage.setItem(MONEY_KEY, state.money); } catch { /* ignore */ }
    render();
  });
  $('exr-note')?.addEventListener('input', (e) => { state.note = e.target.value; });
  $('exr-ai')?.addEventListener('click', (e) => draftNote(e.currentTarget));
  $('exr-refresh')?.addEventListener('click', () => { state.report = state.live; render(); });
  body().querySelectorAll('.exr-fix').forEach((b) => b.addEventListener('click', async () => {
    try { sessionStorage.setItem('yitzur-products-filter', 'missing'); } catch { /* ignore */ }
    closeModal();
    const { navigateToWorkspace } = await import('../app.js?v=805');
    navigateToWorkspace('production', 'products');
  }));
  $('exr-send')?.addEventListener('click', (e) => send(e.currentTarget));
  $('exr-print')?.addEventListener('click', async () => {
    const { printHtmlInFrame } = await import('../print-frame.js?v=805');
    printHtmlInFrame(execPrintHtml(state.report, { note: state.note.trim(), real: state.money === 'real' ? state.real : null }), 'exec-report-print');
  });
  $('exr-dismiss')?.addEventListener('click', async () => {
    const { type, end, onChange } = state;
    await dismissExecReport(type, end);
    onChange?.();
    closeModal();
    showToast('התזכורת נסגרה. הדוח נשאר בעמדת הדוחות.');
  });
}

export function openExecReport({ type = 'weekly', end = '', onChange = null } = {}) {
  if (!canSeeExecReport()) return Promise.resolve();
  // נטען מראש, כדי שהשיתוף באייפון יקרה מיד אחרי הלחיצה
  sharePromise = import('../batch-label.js?v=805');
  sharePromise.catch(() => {});
  let money = 'gross';
  try { money = localStorage.getItem(MONEY_KEY) === 'real' ? 'real' : 'gross'; } catch { /* ignore */ }
  const today = todayISO();
  openModal({ title: 'דוח למנכ״ל', bodyHTML: '', modalClass: 'modal--exec', onCloseCallback: () => { state = null; } });
  state = { today, records: new Map(), note: '', money, real: null, onChange, readOnly: isCurrentUserReadOnly() };
  // לא מציירים מחדש באמצע הקלדה
  refreshAiReady(() => { if (state?.report && document.activeElement?.id !== 'exr-note') render(); });
  return load(type, end || lastEnded(type, today));
}

/** כרטיס «הדוח מוכן» בבית ובעמדת מנהל. מופיע רק כשיש דוח שעוד לא נשלח */
export async function showExecDue(slot) {
  if (!slot || !canSeeExecReport() || isCurrentUserReadOnly()) return;
  const due = await loadDueReports(todayISO());
  if (!slot.isConnected) return;
  slot.innerHTML = due.length ? `
    <div class="card exr-due">
      <strong>📄 ${due.length > 1 ? 'הדוחות למנכ״ל מוכנים' : 'הדוח למנכ״ל מוכן'}</strong>
      <div>${due.map((d, i) => `<span class="exr-due-one"><button type="button" class="btn btn-primary btn-sm" data-exr-due="${i}">${EXEC_TYPES[d.type]} · ${escapeHtml(d.label)}</button><button type="button" class="exr-due-x" data-exr-x="${i}" aria-label="הסרת ההתראה · ${EXEC_TYPES[d.type]}">✕</button></span>`).join('')}</div>
    </div>` : '';
  slot.querySelectorAll('[data-exr-due]').forEach((b) => b.addEventListener('click', () => {
    const d = due[Number(b.dataset.exrDue)];
    openExecReport({ type: d.type, end: d.end, onChange: () => showExecDue(slot).catch(() => {}) });
  }));
  slot.querySelectorAll('[data-exr-x]').forEach((b) => b.addEventListener('click', async () => {
    b.disabled = true;
    const d = due[Number(b.dataset.exrX)];
    try {
      await dismissExecReport(d.type, d.end);
      showToast('ההתראה הוסרה. הדוח נשאר בעמדת הדוחות');
      await showExecDue(slot);
    } catch (err) {
      b.disabled = false;
      showToast(err.message || 'לא נשמר');
    }
  }));
}
