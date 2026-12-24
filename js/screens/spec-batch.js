/**
 * סריקת כמה מפרטים ברצף: בוחרים קבצים → ה-AI קורא → עוברים אחד אחד, מתקנים ומאשרים.
 * שום דבר לא נשמר לחומר בלי אישור. מה שנסרק ועוד לא אושר נשמר במכשיר הזה (localStorage),
 * כדי שאפשר יהיה לסגור ולהמשיך אחר כך בלי לסרוק שוב.
 */
import { getRawMaterials, getSuppliers, saveMaterialSkuSpec } from '../kitchen-db.js?v=782';
import { SPEC_FILE_ACCEPT, parseSpecFile, matchSpecTarget, specTargets } from '../spec-scan.js?v=782';
import { requestAutoBackupNow } from '../backup-service.js?v=782';
import { openModal, closeModal } from '../modal.js?v=782';
import { escapeHtml, showToast, formatDate } from '../utils.js?v=782';
import { specReviewHTML, readSpecReview, bindSpecReview } from './spec-ui.js?v=782';

export const SPEC_DRAFTS_KEY = 'yitzurSpecDrafts';
const PARALLEL = 2;

let jobs = null; // { id, fileName, size, status: 'wait'|'scan'|'ready'|'error', draft, target, by, error, file }
let running = 0;
let view = null; // null = רשימה, אחרת מזהה הסריקה שבבדיקה
let onDoneCb = null;
let changed = false;

function load() {
  if (jobs) return;
  try {
    const saved = JSON.parse(localStorage.getItem(SPEC_DRAFTS_KEY) || '[]');
    jobs = (Array.isArray(saved) ? saved : []).filter((j) => j?.id && j.draft).map((j) => ({ ...j, status: 'ready' }));
  } catch { jobs = []; }
}

function persist() {
  try {
    const list = jobs.filter((j) => j.status === 'ready').map(({ id, fileName, size, draft, target, by }) => ({ id, fileName, size, draft, target, by }));
    if (list.length) localStorage.setItem(SPEC_DRAFTS_KEY, JSON.stringify(list));
    else localStorage.removeItem(SPEC_DRAFTS_KEY);
  } catch { showToast('אין מקום לשמור את הסריקות במכשיר. כדאי לאשר אותן לפני שסוגרים.'); }
}

const isOpen = () => !!document.getElementById('spec-batch');
const byId = (id) => jobs.find((j) => j.id === id);

const BY_TEXT = {
  sku: '✓ שויך לפי מק״ט',
  barcode: '✓ שויך לפי ברקוד',
  check: '⚠️ אותו מק״ט בכמה חומרים, בדוק',
  name: '⚠️ הצעה לפי השם, בדוק',
  hand: '✓ נבחר ידנית',
};

async function pump() {
  while (running < PARALLEL) {
    const job = jobs.find((j) => j.status === 'wait');
    if (!job) return;
    job.status = 'scan';
    running += 1;
    scanOne(job);
  }
}

async function scanOne(job) {
  try {
    const draft = await parseSpecFile(job.file);
    const { target, by } = matchSpecTarget(draft, await getRawMaterials());
    Object.assign(job, { status: 'ready', draft, by, target: target ? { id: target.material.id, index: target.index } : null, file: null, error: '' });
    persist();
  } catch (err) {
    Object.assign(job, { status: 'error', error: err.message || 'הקריאה נכשלה' });
  } finally {
    running -= 1;
    if (isOpen() && !view) paint();
    pump();
  }
}

function addFiles(files) {
  let dup = 0;
  for (const file of files) {
    if (jobs.some((j) => j.fileName === file.name && j.size === file.size)) { dup += 1; continue; }
    jobs.push({ id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, fileName: file.name, size: file.size, status: 'wait', file });
  }
  if (dup) showToast(`${dup} קבצים כבר ברשימה`);
  pump();
  paint();
}

async function loadContext() {
  const [materials, suppliers] = await Promise.all([getRawMaterials(), getSuppliers()]);
  const supplierName = new Map(suppliers.map((s) => [Number(s.id), s.name]));
  const targets = specTargets(materials);
  const label = (t) => `${t.material.name}${supplierName.get(Number(t.material.supplierId)) ? ` · ${supplierName.get(Number(t.material.supplierId))}` : ''}${t.sku ? ` · מק״ט ${t.sku}` : ''}`;
  const find = (ref) => (ref ? targets.find((t) => Number(t.material.id) === Number(ref.id) && t.index === ref.index) : null) || null;
  return { targets, label, find };
}

function rowHTML(job, ctx) {
  if (job.status === 'ready') {
    const target = ctx.find(job.target);
    return `<button type="button" class="spec-row" data-open="${job.id}">
      <span><strong>${escapeHtml(job.draft.productName || job.fileName)}</strong><span class="stock-sub">${target ? escapeHtml(ctx.label(target)) : 'לא נמצא חומר מתאים'}</span></span>
      <span class="spec-state">${target ? (job.by === 'name' || job.by === 'check' ? '⚠️ לבדוק שיוך' : '✓ מוכן') : '⚠️ לשייך'} ›</span></button>`;
  }
  const state = { wait: 'ממתין', scan: 'קורא…', error: '' }[job.status];
  return `<div class="spec-row"><span><strong>${escapeHtml(job.fileName)}</strong>${job.error ? `<span class="stock-sub">${escapeHtml(job.error)}</span>` : ''}</span>
    ${job.status === 'error' ? `<button type="button" class="btn btn-secondary btn-sm" data-retry="${job.id}">נסה שוב</button>
    <button type="button" class="btn btn-secondary btn-sm" data-drop="${job.id}" aria-label="הסר מהרשימה">✕</button>` : `<span class="spec-state">${state}</span>`}</div>`;
}

function listHTML(ctx) {
  const ready = jobs.filter((j) => j.status === 'ready').length;
  const busy = jobs.filter((j) => j.status === 'wait' || j.status === 'scan').length;
  const have = ctx.targets.filter((t) => t.spec).length;
  return `
    <p class="form-hint">PDF, תמונה, Word או אקסל. מפרט באנגלית מתורגם. שום דבר לא נשמר בלי אישור שלך.</p>
    <div class="sku-profile-actions">
      <button type="button" class="btn btn-primary" id="spec-pick">＋ בחר קבצים</button>
      <button type="button" class="btn btn-secondary" id="spec-shoot">📷 צלם</button>
    </div>
    <input type="file" id="spec-files" accept="${SPEC_FILE_ACCEPT}" multiple hidden>
    <input type="file" id="spec-cam" accept="image/*" capture="environment" hidden>
    ${jobs.length ? `<p><strong>${ready} מחכים לבדיקה</strong>${busy ? ` · ${busy} בסריקה, להשאיר את האפליקציה פתוחה` : ''}</p>` : ''}
    <div>${jobs.map((j) => rowHTML(j, ctx)).join('')}</div>
    <p class="form-hint">יש מפרט ל-${have} מתוך ${ctx.targets.length} מק״טים.</p>`;
}

function pickRowsHTML(ctx, query) {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const hits = ctx.targets.filter((t) => { const text = ctx.label(t).toLowerCase(); return words.every((w) => text.includes(w)); });
  if (!hits.length) return '<p class="form-hint">לא נמצא חומר. אפשר לחפש שם אחר, או להוסיף את החומר בספקים ולחזור לכאן: הסריקה נשמרת.</p>';
  return hits.slice(0, 30).map((t) => `<button type="button" class="spec-row" data-id="${t.material.id}" data-index="${t.index}"><span>${escapeHtml(ctx.label(t))}</span>${t.spec ? '<span class="spec-state">יש מפרט</span>' : ''}</button>`).join('');
}

function reviewHTML(job, ctx) {
  const target = ctx.find(job.target);
  const old = target?.spec?.confirmedAt;
  return `
    <div class="spec-target">
      <div class="spec-target-now">
        <span><span class="stock-sub">${target ? BY_TEXT[job.by] || '' : '⚠️ לא נמצא חומר מתאים. בחר חומר.'}</span>
          <strong>${target ? escapeHtml(ctx.label(target)) : escapeHtml(job.draft.productName || '')}</strong></span>
        ${target ? '<button type="button" class="btn btn-secondary btn-sm" id="spec-change">החלף</button>' : ''}
      </div>
      <div class="spec-target-pick" id="spec-target-pick" ${target ? 'hidden' : ''}>
        <input type="search" id="spec-search" placeholder="שם חומר, ספק או מק״ט" autocomplete="off">
        <div class="spec-target-list" id="spec-target-list"></div>
      </div>
      ${old ? `<p class="sku-spec-warn">למק״ט הזה כבר יש מפרט מ-${escapeHtml(formatDate(old.slice(0, 10)))}. האישור יחליף אותו.</p>` : ''}
    </div>
    ${specReviewHTML(job.draft, { lineSku: target?.sku || '', offer: target?.material || {}, actions: false })}`;
}

async function paint() {
  const ctx = await loadContext();
  const host = document.getElementById('spec-batch');
  if (!host) return;
  const job = view ? byId(view) : null;
  if (!job) view = null;
  host.innerHTML = job ? reviewHTML(job, ctx) : listHTML(ctx);
  const ready = jobs.filter((j) => j.status === 'ready');
  document.getElementById('modal-title').textContent = job ? `מפרט ${ready.indexOf(job) + 1} מתוך ${ready.length}` : 'סריקת מפרטים';
  document.getElementById('modal-footer').innerHTML = job ? `
    <button type="button" class="btn btn-secondary" id="spec-drop" aria-label="מחק את הסריקה" style="flex:0 0 52px">🗑</button>
    <button type="button" class="btn btn-secondary" id="spec-list">לרשימה</button>
    <button type="button" class="btn btn-primary" id="spec-ok" ${ctx.find(job.target) ? '' : 'disabled'}>✓ אשר והבא</button>` : `
    <button type="button" class="btn btn-secondary" id="spec-close">סגור</button>
    ${ready.length ? '<button type="button" class="btn btn-primary" id="spec-start">התחל בדיקה ›</button>' : ''}`;
  if (job) bindReview(host, job, ctx); else bindList(host);
}

function show(id) {
  view = id;
  paint().then(() => { const body = document.getElementById('modal-body'); if (body) body.scrollTop = 0; });
}

function bindList(host) {
  for (const [btn, input] of [['#spec-pick', '#spec-files'], ['#spec-shoot', '#spec-cam']]) {
    const el = host.querySelector(input);
    host.querySelector(btn).addEventListener('click', () => el.click());
    el.addEventListener('change', () => { const files = [...el.files]; el.value = ''; if (files.length) addFiles(files); });
  }
  host.onclick = (e) => {
    const { open, retry, drop } = e.target.closest('[data-open],[data-retry],[data-drop]')?.dataset || {};
    if (open) show(open);
    if (retry) { byId(retry).status = 'wait'; byId(retry).error = ''; pump(); paint(); }
    if (drop) { jobs = jobs.filter((j) => j.id !== drop); paint(); }
  };
  document.getElementById('spec-close').addEventListener('click', closeModal);
  document.getElementById('spec-start')?.addEventListener('click', () => show(jobs.find((j) => j.status === 'ready').id));
}

function bindReview(host, job, ctx) {
  host.onclick = null;
  bindSpecReview(host);
  // מה שתוקן בטופס נשמר בטיוטה, גם כשמחליפים חומר או חוזרים לרשימה
  const keep = () => { job.draft = readSpecReview(host, job.draft); persist(); };
  host.querySelector('.sku-spec-review').addEventListener('change', keep);
  const search = host.querySelector('#spec-search');
  const list = host.querySelector('#spec-target-list');
  const draw = () => { list.innerHTML = pickRowsHTML(ctx, search.value); };
  draw();
  search.addEventListener('input', draw);
  host.querySelector('#spec-change')?.addEventListener('click', () => {
    const box = host.querySelector('#spec-target-pick');
    box.hidden = !box.hidden;
    if (!box.hidden) search.focus();
  });
  list.addEventListener('click', (e) => {
    const row = e.target.closest('[data-id]');
    if (!row) return;
    keep();
    job.target = { id: Number(row.dataset.id), index: Number(row.dataset.index) };
    job.by = 'hand';
    persist();
    paint();
  });
  const next = () => {
    const ready = jobs.filter((j) => j.status === 'ready');
    const at = ready.indexOf(job);
    jobs = jobs.filter((j) => j !== job);
    persist();
    show((ready[at + 1] || ready.find((j) => j !== job))?.id || null);
  };
  document.getElementById('spec-list').addEventListener('click', () => { keep(); show(null); });
  document.getElementById('spec-drop').addEventListener('click', () => {
    if (confirm('למחוק את הסריקה הזאת? החומר עצמו לא משתנה.')) next();
  });
  document.getElementById('spec-ok').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    if (btn.disabled) return;
    btn.disabled = true;
    try {
      const { specCount, lineCount } = await saveMaterialSkuSpec(job.target.id, job.target.index, { ...readSpecReview(host, job.draft), confirmedAt: null });
      changed = true;
      showToast(specCount < lineCount ? `נשמר ✓ לחומר הזה יש מפרט ל-${specCount} מתוך ${lineCount} מק״טים` : 'נשמר ✓ האלרגנים עודכנו');
      requestAutoBackupNow().catch(() => {});
      next();
    } catch (err) {
      btn.disabled = false;
      showToast(err.message || 'השמירה נכשלה');
    }
  });
}

export function openSpecBatch({ onDone } = {}) {
  load();
  onDoneCb = onDone;
  changed = false;
  view = null;
  openModal({
    title: 'סריקת מפרטים',
    modalClass: 'modal-sku-profile',
    bodyHTML: '<div id="spec-batch"></div>',
    onCloseCallback: () => {
      document.getElementById('spec-batch')?.remove();
      if (changed) onDoneCb?.();
    },
  });
  return paint();
}
