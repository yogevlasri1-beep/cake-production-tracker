/**
 * סריקת מתכונים: בוחרים קבצים → ה-AI קורא → עוברים מתכון-מתכון, משייכים חומרים, מתקנים ושומרים.
 * שום דבר לא נשמר בלי לחיצה על «שמור». מה שנסרק ועוד לא נשמר נשאר במכשיר הזה (localStorage).
 */
import {
  getRawMaterials, getRecipes, getRecipeGroups, getRecipeSubCategories, addRecipeGroup, addRecipeSubCategory, normalizeRecipeImportKey,
} from '../kitchen-db.js?v=768';
import {
  RECIPE_PROCESS_FIELDS, parseRecipeFile, scanMaterials, scanProblems, scanTotalKg, scanTotalMismatch, saveScannedRecipe,
} from '../recipe-scan.js?v=768';
import { SPEC_FILE_ACCEPT } from '../spec-scan.js?v=768';
import { requestAutoBackupNow } from '../backup-service.js?v=768';
import { openModal, closeModal } from '../modal.js?v=768';
import { escapeHtml, showToast } from '../utils.js?v=768';

export const RECIPE_DRAFTS_KEY = 'yitzurRecipeDrafts';
const PARALLEL = 2;
const BAKE_FIELDS = [['tempC', 'חום אפייה °'], ['minutes', 'זמן אפייה דק׳'], ['steamSeconds', 'אדים שנ׳']];
const UNITS = [['', 'יחידה?'], ['kg', 'ק״ג'], ['g', 'גרם'], ['l', 'ליטר']];

let jobs = null; // { id, fileName, size, status: 'wait'|'scan'|'ready'|'error', draft, error, file }
let running = 0;
let view = null; // null = רשימה, אחרת מזהה המתכון שבבדיקה
let picking = null; // השורה שבוחרים לה חומר
let lastCategoryId = null;
let onDoneCb = null;
let changed = false;

const newId = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const readyJobs = () => jobs.filter((j) => j.status === 'ready');
const byId = (id) => jobs.find((j) => j.id === id);
const isOpen = () => !!document.getElementById('recipe-scan');
const fmt = (n) => String(Math.round(n * 1000) / 1000);

function load() {
  if (jobs) return;
  try {
    const saved = JSON.parse(localStorage.getItem(RECIPE_DRAFTS_KEY) || '[]');
    jobs = (Array.isArray(saved) ? saved : []).filter((j) => j?.id && Array.isArray(j.draft?.ingredients)).map((j) => ({ ...j, status: 'ready' }));
  } catch { jobs = []; }
}

function persist() {
  try {
    const list = readyJobs().map(({ id, fileName, size, draft }) => ({ id, fileName, size, draft }));
    if (list.length) localStorage.setItem(RECIPE_DRAFTS_KEY, JSON.stringify(list));
    else localStorage.removeItem(RECIPE_DRAFTS_KEY);
  } catch { showToast('אין מקום לשמור את הסריקות במכשיר. כדאי לסיים אותן לפני שסוגרים.'); }
}

async function loadContext() {
  const [materials, groups, subs, recipes] = await Promise.all([getRawMaterials(), getRecipeGroups(), getRecipeSubCategories(), getRecipes(null)]);
  const groupName = new Map(groups.map((g) => [Number(g.id), g.name]));
  return {
    materials,
    names: scanMaterials(materials).map((m) => m.name),
    groups,
    subs,
    categories: subs.map((s) => ({ id: s.id, path: `${groupName.get(Number(s.groupId)) || ''} › ${s.name}` })),
    taken: new Set(recipes.map((r) => normalizeRecipeImportKey(r.name))),
  };
}

function problemsOf(d, ctx) {
  return [...scanProblems(d), ...(ctx.taken.has(normalizeRecipeImportKey(d.title)) ? ['כבר יש מתכון בשם הזה. שנה את השם או מחק את הסריקה'] : [])];
}

function pump() {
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
    const drafts = await parseRecipeFile(job.file, await loadContext());
    const at = jobs.indexOf(job);
    if (at >= 0) jobs.splice(at, 1, ...drafts.map((draft) => ({ id: newId(), fileName: job.fileName, size: job.size, status: 'ready', draft })));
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
    jobs.push({ id: newId(), fileName: file.name, size: file.size, status: 'wait', file });
  }
  if (dup) showToast(`${dup} קבצים כבר ברשימה`);
  pump();
  paint();
}

function rowHTML(job, ctx) {
  if (job.status === 'ready') {
    const [problem] = problemsOf(job.draft, ctx);
    return `<button type="button" class="spec-row" data-open="${job.id}">
      <span><strong>${escapeHtml(job.draft.title || job.fileName)}</strong><span class="stock-sub">${job.draft.ingredients.length} חומרים · ${escapeHtml(job.fileName)}</span></span>
      <span class="spec-state">${problem ? '⚠️ להשלים' : '✓ מוכן'} ›</span></button>`;
  }
  return `<div class="spec-row"><span><strong>${escapeHtml(job.fileName)}</strong>${job.error ? `<span class="stock-sub">${escapeHtml(job.error)}</span>` : ''}</span>
    ${job.status === 'error' ? `<button type="button" class="btn btn-secondary btn-sm" data-retry="${job.id}">נסה שוב</button>
    <button type="button" class="btn btn-secondary btn-sm" data-drop="${job.id}" aria-label="הסר מהרשימה">✕</button>` : `<span class="spec-state">${job.status === 'scan' ? 'קורא…' : 'ממתין'}</span>`}</div>`;
}

function listHTML(ctx) {
  const ready = readyJobs().length;
  const busy = jobs.filter((j) => j.status === 'wait' || j.status === 'scan').length;
  return `
    <p class="form-hint">PDF, תמונה, Word או אקסל. בקובץ אחד יכולים להיות כמה מתכונים. שום דבר לא נשמר בלי אישור שלך.</p>
    <div class="sku-profile-actions">
      <button type="button" class="btn btn-primary" id="rs-pick">＋ בחר קבצים</button>
      <button type="button" class="btn btn-secondary" id="rs-shoot">📷 צלם</button>
    </div>
    <input type="file" id="rs-files" accept="${SPEC_FILE_ACCEPT}" multiple hidden>
    <input type="file" id="rs-cam" accept="image/*" capture="environment" hidden>
    ${jobs.length ? `<p><strong>${ready} מתכונים מחכים לבדיקה</strong>${busy ? ` · ${busy} קבצים בסריקה, להשאיר את האפליקציה פתוחה` : ''}</p>` : ''}
    <div>${jobs.map((j) => rowHTML(j, ctx)).join('')}</div>`;
}

const LINK_TEXT = { same: '✓ משויך', hand: '✓ משויך', new: '＋ חומר חדש', check: '⚠️ לשייך' };

function lineHTML(l, i) {
  const written = l.link && l.link !== l.name ? `כתוב: ${l.name}` : '';
  const unit = l.unitText ? `כתוב: ${l.unitText}` : '';
  const sub = [written, unit].filter(Boolean).join(' · ');
  const missing = !(Number(l.quantity) > 0);
  return `<div class="rs-line${l.state === 'check' ? ' is-check' : ''}" data-line="${i}">
    <div class="rs-line-main">
      <button type="button" class="rs-name" data-act="pick" aria-label="החלף חומר: ${escapeHtml(l.link || l.name)}"><strong>${escapeHtml(l.link || l.name)}</strong>
        <span class="stock-sub">${LINK_TEXT[l.state]}${sub ? ` · ${escapeHtml(sub)}` : ''}</span></button>
      <input type="number" inputmode="decimal" min="0" step="any" class="rs-qty${missing ? ' is-missing' : ''}" value="${l.quantity ?? ''}" aria-label="כמות ${escapeHtml(l.name)}">
      <select class="rs-unit${l.unitKind ? '' : ' is-missing'}" aria-label="יחידה ${escapeHtml(l.name)}">${UNITS.map(([v, t]) => `<option value="${v}"${v === l.unitKind ? ' selected' : ''}>${t}</option>`).join('')}</select>
      <button type="button" class="rs-x" data-act="drop" aria-label="הסר ${escapeHtml(l.name)}">✕</button>
    </div>
    ${l.state === 'check' ? `<div class="stock-chips">${l.suggest.map((n) => `<button type="button" class="stock-chip" data-link="${escapeHtml(n)}">זה ${escapeHtml(n)}</button>`).join('')}
      <button type="button" class="stock-chip" data-act="new">＋ חומר חדש</button></div>` : ''}
    ${picking === i ? `<div class="spec-target-pick"><input type="search" class="rs-search" placeholder="חיפוש חומר גלם, או שם לחומר חדש" autocomplete="off" aria-label="חיפוש חומר גלם">
      <div class="spec-target-list"></div></div>` : ''}
  </div>`;
}

const field = (id, label, value, attrs = '') => `<label>${label}<input type="number" inputmode="decimal" min="0" step="any" data-field="${id}" value="${value ?? ''}" ${attrs}></label>`;

function reviewHTML(d, ctx) {
  const sub = ctx.subs.find((s) => Number(s.id) === Number(d.categoryId));
  const groupId = Number(sub?.groupId || d.groupId) || null;
  const settings = Object.keys(d.params || {}).length || Object.values(d.bake || {}).some(Boolean) || d.portionKg;
  return `
    ${d.unclear ? `<p class="sku-spec-warn">⚠️ ה-AI לא היה בטוח: ${escapeHtml(d.unclear)}</p>` : ''}
    <div class="form-group"><label for="rs-title">שם המתכון</label><input type="text" id="rs-title" maxlength="80" autocomplete="off" value="${escapeHtml(d.title)}"></div>
    <div class="rs-two">
      <div class="form-group"><label for="rs-group">קטגוריה</label><select id="rs-group"><option value="">בחר</option>
        ${ctx.groups.map((g) => `<option value="${g.id}"${Number(g.id) === groupId ? ' selected' : ''}>${escapeHtml(g.name)}</option>`).join('')}<option value="new">＋ חדשה…</option></select></div>
      <div class="form-group"><label for="rs-sub">תת-קטגוריה</label><select id="rs-sub"${groupId ? '' : ' disabled'}><option value="">בחר</option>
        ${ctx.subs.filter((s) => Number(s.groupId) === groupId).map((s) => `<option value="${s.id}"${s === sub ? ' selected' : ''}>${escapeHtml(s.name)}</option>`).join('')}<option value="new">＋ חדשה…</option></select></div>
    </div>
    <strong>חומרי גלם (${d.ingredients.length})</strong>
    <div id="rs-lines">${d.ingredients.map(lineHTML).join('')}</div>
    <button type="button" class="btn btn-secondary btn-sm" id="rs-add">+ חומר גלם</button>
    <p id="rs-total"></p>
    <div class="form-group"><label for="rs-steps">שלבי הכנה (שורה לכל שלב)</label><textarea id="rs-steps" rows="${Math.min(10, Math.max(3, d.steps.length + 1))}">${escapeHtml(d.steps.join('\n'))}</textarea></div>
    <div class="form-group"><label for="rs-notes">הערות</label><textarea id="rs-notes" rows="2" maxlength="4000">${escapeHtml(d.notes)}</textarea></div>
    <details${settings ? ' open' : ''}><summary>לישה, התפחה, אפייה ומשקל יחידה</summary>
      <div class="spec-nutrition">
        ${RECIPE_PROCESS_FIELDS.map((f) => field(`params.${f.key}`, `${f.label} ${f.unit}`, d.params?.[f.key], `max="${f.max}"`)).join('')}
        ${BAKE_FIELDS.map(([k, label]) => field(`bake.${k}`, label, d.bake?.[k])).join('')}
        ${field('portionKg', 'משקל יחידה ק״ג', d.portionKg)}
      </div></details>`;
}

async function paint() {
  const ctx = await loadContext();
  const host = document.getElementById('recipe-scan');
  if (!host) return;
  const job = view ? byId(view) : null;
  if (!job) view = null;
  const ready = readyJobs();
  if (job && !job.draft.categoryId && !job.draft.groupId && lastCategoryId && ctx.subs.some((s) => s.id === lastCategoryId)) job.draft.categoryId = lastCategoryId;
  host.innerHTML = job ? reviewHTML(job.draft, ctx) : listHTML(ctx);
  document.getElementById('modal-title').textContent = job ? `מתכון ${ready.indexOf(job) + 1} מתוך ${ready.length}` : 'סריקת מתכונים';
  document.getElementById('modal-footer').innerHTML = job ? `
    <p id="rs-problems" role="status"></p>
    <button type="button" class="btn btn-secondary" id="rs-drop" aria-label="מחק את הסריקה" style="flex:0 0 52px">🗑</button>
    <button type="button" class="btn btn-secondary" id="rs-list">לרשימה</button>
    <button type="button" class="btn btn-primary" id="rs-ok">✓ שמור והבא</button>` : `
    <button type="button" class="btn btn-secondary" id="rs-close">סגור</button>
    ${ready.length ? '<button type="button" class="btn btn-primary" id="rs-start">התחל בדיקה ›</button>' : ''}`;
  if (job) bindReview(host, job, ctx); else bindList(host);
}

function show(id) {
  view = id;
  picking = null;
  paint().then(() => { const body = document.getElementById('modal-body'); if (body) body.scrollTop = 0; });
}

function bindList(host) {
  host.oninput = null;
  host.onchange = null;
  for (const [btn, input] of [['#rs-pick', '#rs-files'], ['#rs-shoot', '#rs-cam']]) {
    const el = host.querySelector(input);
    host.querySelector(btn).addEventListener('click', () => el.click());
    el.addEventListener('change', () => { const files = [...el.files]; el.value = ''; if (files.length) addFiles(files); });
  }
  host.onclick = (e) => {
    const { open, retry, drop } = e.target.closest('[data-open],[data-retry],[data-drop]')?.dataset || {};
    if (open) show(open);
    if (retry) { Object.assign(byId(retry), { status: 'wait', error: '' }); pump(); paint(); }
    if (drop) { jobs = jobs.filter((j) => j.id !== drop); paint(); }
  };
  document.getElementById('rs-close').addEventListener('click', closeModal);
  document.getElementById('rs-start')?.addEventListener('click', () => show(readyJobs()[0].id));
}

function pickListHTML(ctx, query, fallback) {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const hits = ctx.names.filter((n) => words.every((w) => n.toLowerCase().includes(w))).slice(0, 30);
  const fresh = query.trim() || fallback;
  const exists = ctx.names.some((n) => normalizeRecipeImportKey(n) === normalizeRecipeImportKey(fresh));
  return `${fresh && !exists ? `<button type="button" class="spec-row" data-new="${escapeHtml(fresh)}"><span>＋ חומר חדש בשם «${escapeHtml(fresh)}»</span></button>` : ''}
    ${hits.map((n) => `<button type="button" class="spec-row" data-link="${escapeHtml(n)}"><span>${escapeHtml(n)}</span></button>`).join('')}`;
}

async function pickCategory(select, d, ctx) {
  const isGroup = select.id === 'rs-group';
  let { value } = select;
  if (value === 'new') {
    const name = prompt(isGroup ? 'שם הקטגוריה החדשה:' : 'שם תת-הקטגוריה החדשה:')?.trim();
    value = '';
    if (name) {
      try {
        const groupId = ctx.subs.find((s) => Number(s.id) === Number(d.categoryId))?.groupId || d.groupId;
        value = isGroup ? await addRecipeGroup({ name, linkedCategoryGroupId: null }) : await addRecipeSubCategory({ groupId, name, linkedCategoryId: null });
        changed = true;
      } catch (err) { showToast(err.message || 'ההוספה נכשלה'); }
    } else { paint(); return; }
  }
  if (isGroup) {
    const subs = (await getRecipeSubCategories()).filter((s) => Number(s.groupId) === Number(value));
    d.groupId = Number(value) || null;
    d.categoryId = subs.length === 1 ? subs[0].id : null;
  } else {
    d.groupId = ctx.subs.find((s) => Number(s.id) === Number(d.categoryId))?.groupId || d.groupId;
    d.categoryId = Number(value) || null;
  }
  persist();
  paint();
}

function bindReview(host, job, ctx) {
  const d = job.draft;
  const lineOf = (el) => d.ingredients[Number(el.closest('[data-line]')?.dataset.line)];
  const check = () => {
    persist();
    const problems = problemsOf(d, ctx);
    const fresh = d.ingredients.filter((l) => l.state === 'new').map((l) => l.name);
    document.getElementById('rs-problems').textContent = problems.length ? `⚠️ ${problems.join(' · ')}`
      : fresh.length ? `ייווצרו ${fresh.length} חומרים חדשים בלי מחיר: ${fresh.join(', ')}` : '✓ הכול משויך ומוכן לשמירה';
    document.getElementById('rs-ok').disabled = problems.length > 0;
    const total = host.querySelector('#rs-total');
    const bad = scanTotalMismatch(d);
    total.className = bad ? 'sku-spec-warn' : 'form-hint';
    total.textContent = `סה״כ ${fmt(scanTotalKg(d))} ק״ג${bad ? `. במתכון כתוב ${fmt(d.writtenTotalKg)} ק״ג, כדאי לבדוק את הכמויות` : ''}`;
  };
  const relink = (l, patch) => { Object.assign(l, { suggest: [] }, patch); picking = null; persist(); paint(); };

  host.oninput = (e) => {
    const el = e.target;
    const l = el.closest('[data-line]') && lineOf(el);
    const value = el.value.trim();
    if (el.id === 'rs-title') d.title = value;
    else if (el.id === 'rs-steps') d.steps = el.value.split('\n').map((s) => s.trim()).filter(Boolean);
    else if (el.id === 'rs-notes') d.notes = el.value;
    else if (el.matches('.rs-qty')) { l.quantity = value === '' ? null : Number(value); el.classList.toggle('is-missing', !(l.quantity > 0)); }
    else if (el.matches('.rs-unit')) { l.unitKind = value; el.classList.toggle('is-missing', !value); }
    else if (el.matches('.rs-search')) { host.querySelector('.spec-target-pick .spec-target-list').innerHTML = pickListHTML(ctx, value, l.name); return; }
    else if (el.dataset.field) {
      const [a, b] = el.dataset.field.split('.');
      const n = value === '' ? null : Number(value);
      if (b) { d[a] = { ...d[a], [b]: n }; if (n == null) delete d[a][b]; } else d[a] = n;
    } else return;
    check();
  };
  host.onchange = (e) => { if (e.target.matches('#rs-group, #rs-sub')) pickCategory(e.target, d, ctx); };
  host.onclick = (e) => {
    if (e.target.closest('#rs-add')) {
      d.ingredients.push({ name: '', quantity: null, unitKind: 'kg', unitText: '', state: 'check', link: '', suggest: [] });
      picking = d.ingredients.length - 1;
      persist();
      paint();
      return;
    }
    const btn = e.target.closest('[data-act],[data-link],[data-new]');
    const l = btn && lineOf(btn);
    if (!l) return;
    const at = d.ingredients.indexOf(l);
    if (btn.dataset.link) relink(l, { link: btn.dataset.link, name: l.name || btn.dataset.link, state: 'hand' });
    else if (btn.dataset.new) relink(l, { link: '', name: btn.dataset.new, state: 'new' });
    else if (btn.dataset.act === 'new') relink(l, { link: '', state: 'new' });
    else if (btn.dataset.act === 'drop') { d.ingredients.splice(at, 1); picking = null; persist(); paint(); }
    else if (btn.dataset.act === 'pick') { picking = picking === at ? null : at; paint(); }
  };
  const search = host.querySelector('.rs-search');
  if (search) {
    host.querySelector('.spec-target-pick .spec-target-list').innerHTML = pickListHTML(ctx, '', lineOf(search).name);
    search.focus();
  }
  const next = () => {
    const ready = readyJobs();
    const at = ready.indexOf(job);
    jobs = jobs.filter((j) => j !== job);
    persist();
    show((ready[at + 1] || ready.find((j) => j !== job))?.id || null);
  };
  document.getElementById('rs-list').addEventListener('click', () => show(null));
  document.getElementById('rs-drop').addEventListener('click', () => { if (confirm('למחוק את הסריקה הזאת? המתכון עוד לא נשמר באפליקציה.')) next(); });
  document.getElementById('rs-ok').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    if (btn.disabled) return;
    btn.disabled = true;
    try {
      const { newMaterials } = await saveScannedRecipe(d);
      changed = true;
      lastCategoryId = Number(d.categoryId);
      showToast(newMaterials ? `המתכון נשמר ✓ נוספו ${newMaterials} חומרי גלם` : 'המתכון נשמר ✓');
      requestAutoBackupNow().catch(() => {});
      next();
    } catch (err) {
      btn.disabled = false;
      showToast(err.message || 'השמירה נכשלה');
    }
  });
  check();
}

export function openRecipeScan({ onDone } = {}) {
  load();
  onDoneCb = onDone;
  changed = false;
  view = null;
  picking = null;
  openModal({
    title: 'סריקת מתכונים',
    modalClass: 'modal-sku-profile',
    bodyHTML: '<div id="recipe-scan"></div>',
    onCloseCallback: () => {
      document.getElementById('recipe-scan')?.remove();
      if (changed) onDoneCb?.();
    },
  });
  return paint();
}
