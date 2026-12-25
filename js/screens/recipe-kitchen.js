/**
 * מתכונים — מצב מטבח (מסך מלא לטאבלט) ודף ליקוט יומי.
 * שום דבר כאן לא נשמר בדאטה: סימונים והכמויות לליקוט נשמרים רק במכשיר.
 */
import { compareRecipesByCatalog } from '../catalog-order.js?v=797';
import {
  getRecipe, getRecipes, getRecipeSubRecipes, getMachineSettingsForRecipe, machineLinesForPrep, formatRecipeQuantity,
  formatProcessParams, scaleFactorFromFlour, recipeScaleRatioForProductCount,
  recipeTotalWeightGrams, weightAfterBakeKg, pickListRecords, computePortionMaterialUsage,
} from '../kitchen-db.js?v=797';
import { withFlowPrep } from '../process-materials.js?v=797';
import { escapeHtml, showToast } from '../utils.js?v=797';
import { openModal, closeModal } from '../modal.js?v=797';

const round = (n, d = 2) => Math.round(n * 10 ** d) / 10 ** d;

/** הצגת כמות אחרי הקפצה: גרם מעל 1000 → ק״ג */
export function formatScaledQty(qty, unit, factor) {
  const q = (Number(qty) || 0) * (Number(factor) || 1);
  const u = String(unit || '');
  if (/^(גרם|גר|g)$/i.test(u.trim()) && q >= 1000) return { qty: formatRecipeQuantity(round(q / 1000, 2)), unit: 'ק"ג' };
  return { qty: formatRecipeQuantity(round(q, q < 10 ? 2 : 1)), unit: u };
}

let wakeLock = null;
async function keepScreenOn(on) {
  try {
    if (on && 'wakeLock' in navigator) wakeLock = await navigator.wakeLock.request('screen');
    else if (!on && wakeLock) { await wakeLock.release(); wakeLock = null; }
  } catch { wakeLock = null; }
}

/** מצב מטבח — מסך מלא, כתב גדול, נגיעה מסמנת רכיב/שלב, הקפצה בלי לשמור */
export async function openRecipeKitchenMode(recipeArg) {
  let recipe = recipeArg?.ingredients ? recipeArg : await getRecipe(recipeArg.id);
  if (recipe) [recipe] = await withFlowPrep([recipe]);
  if (!recipe) { showToast('המתכון לא נמצא'); return; }
  if (recipe.bookPageId) {
    const shared = await (await import('../recipe-book-share.js?v=797')).sharedPrepFor(recipe);
    if (shared) recipe = { ...recipe, prepSteps: shared.prepSteps, notes: shared.notes, processParams: recipe.processParams || shared.processParams };
  }
  const subRows = recipe.parentRecipeId ? [] : await getRecipeSubRecipes(recipe.id);
  const subs = (await Promise.all(subRows.map((r) => getRecipe(r.id)))).filter(Boolean);
  const ings = recipe.ingredients || [];
  const allIngs = [...ings, ...subs.flatMap((s) => s.ingredients || [])];
  const hasFlour = ings.some((i) => /קמח/.test(i.name || ''));
  const hasUnits = Number(recipe.portionWeightGrams) > 0;
  const params = formatProcessParams(recipe.processParams);
  const steps = Array.isArray(recipe.prepSteps) ? recipe.prepSteps : [];
  const machines = machineLinesForPrep(await getMachineSettingsForRecipe(recipe.parentRecipeId || recipe.id).catch(() => []), steps);
  let factor = 1;

  document.getElementById('kitchen-mode')?.remove();
  const el = document.createElement('div');
  el.id = 'kitchen-mode';
  el.className = 'kitchen-mode';
  el.setAttribute('role', 'dialog');
  el.innerHTML = `
    <header class="km-head">
      <button type="button" class="km-close" aria-label="סגור">✕</button>
      <h1>${escapeHtml(recipe.name)}</h1>
      <span class="km-factor" id="km-factor"></span>
    </header>
    <div class="km-scale">
      <div class="km-quick">
        ${[0.5, 1, 1.5, 2, 3].map((f) => `<button type="button" class="km-f" data-f="${f}">×${f === 0.5 ? '½' : f}</button>`).join('')}
      </div>
      <label>פי <input type="number" inputmode="decimal" step="0.1" min="0.1" id="km-custom" placeholder="1"></label>
      ${hasFlour ? '<label>יש לי קמח (ק״ג) <input type="number" inputmode="decimal" step="0.5" min="0" id="km-flour"></label>' : ''}
      ${hasUnits ? '<label>רוצה יחידות <input type="number" inputmode="numeric" step="1" min="1" id="km-units"></label>' : ''}
    </div>
    <main class="km-body">
      <section class="km-ings" id="km-ings"></section>
      ${params.length ? `<div class="km-params">${params.map((c) => `<span>${escapeHtml(c.label)} <strong>${escapeHtml(c.value)}</strong></span>`).join('')}</div>` : ''}
      ${machines.length ? `<div class="km-params km-machines">${machines.map((m) => `<span><strong>${escapeHtml(m.name)}</strong> ${escapeHtml(m.text)}</span>`).join('')}</div>` : ''}
      ${steps.length ? `<section class="km-steps"><h2>שלבי הכנה</h2><ol>${steps.map((t, i) => `<li data-i="${i}">${escapeHtml(t)}</li>`).join('')}</ol></section>` : ''}
      ${recipe.notes ? `<p class="km-notes">${escapeHtml(recipe.notes)}</p>` : ''}
    </main>`;
  document.body.appendChild(el);
  document.body.classList.add('kitchen-mode-open');
  keepScreenOn(true);

  const done = new Set();
  const renderIngs = () => {
    const block = (title, list, prefix) => `
      ${title ? `<h2>${escapeHtml(title)}</h2>` : ''}
      <ul>${list.map((ing, i) => {
        const k = `${prefix}${i}`;
        const { qty, unit } = formatScaledQty(ing.quantity, ing.unit, factor);
        return `<li class="${done.has(k) ? 'is-done' : ''}" data-k="${k}"><span class="km-name">${escapeHtml(ing.name)}</span><span class="km-qty"><strong>${escapeHtml(qty)}</strong> ${escapeHtml(unit)}</span></li>`;
      }).join('')}</ul>`;
    const totalKg = recipeTotalWeightGrams(allIngs) / 1000 * factor;
    const after = weightAfterBakeKg(totalKg, recipe.processParams?.bakeLossPct);
    el.querySelector('#km-ings').innerHTML = block('', ings, 'm')
      + subs.map((s, si) => block(`תוספת לאחר הכנה: ${s.name}`, s.ingredients || [], `s${si}-`)).join('')
      + `<p class="km-total">סה״כ ${formatRecipeQuantity(round(totalKg))} ק״ג${after ? ` · אחרי אפייה ≈ ${formatRecipeQuantity(after)} ק״ג` : ''}</p>`;
    el.querySelector('#km-factor').textContent = factor === 1 ? '' : `×${formatRecipeQuantity(round(factor, 3))}`;
    el.querySelectorAll('.km-f').forEach((b) => b.classList.toggle('is-on', Number(b.dataset.f) === factor));
  };
  const setFactor = (f, from) => {
    if (!(f > 0)) return;
    factor = f;
    ['km-custom', 'km-flour', 'km-units'].forEach((id) => { if (id !== from) { const i = el.querySelector(`#${id}`); if (i) i.value = ''; } });
    renderIngs();
  };
  renderIngs();

  const close = () => {
    keepScreenOn(false);
    el.remove();
    document.body.classList.remove('kitchen-mode-open');
    document.removeEventListener('visibilitychange', onVis);
  };
  const onVis = () => { if (document.visibilityState === 'visible' && document.getElementById('kitchen-mode')) keepScreenOn(true); };
  document.addEventListener('visibilitychange', onVis);
  el.querySelector('.km-close').addEventListener('click', close);
  el.querySelectorAll('.km-f').forEach((b) => b.addEventListener('click', () => setFactor(Number(b.dataset.f))));
  el.querySelector('#km-custom')?.addEventListener('input', (e) => setFactor(Number(String(e.target.value).replace(',', '.')), 'km-custom'));
  el.querySelector('#km-flour')?.addEventListener('input', (e) => setFactor(scaleFactorFromFlour(ings, e.target.value), 'km-flour'));
  el.querySelector('#km-units')?.addEventListener('input', (e) => setFactor(recipeScaleRatioForProductCount(recipe, allIngs, e.target.value), 'km-units'));
  el.querySelector('#km-ings').addEventListener('click', (e) => {
    const li = e.target.closest('li[data-k]');
    if (!li) return;
    const k = li.dataset.k;
    if (done.has(k)) done.delete(k); else done.add(k);
    li.classList.toggle('is-done');
  });
  el.querySelector('.km-steps')?.addEventListener('click', (e) => {
    e.target.closest('li')?.classList.toggle('is-done');
  });
}

/* ───────────── דף ליקוט יומי ───────────── */

const PICK_KEY = 'yitzurPickList';
function todayKey() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function loadPick() {
  try {
    const raw = JSON.parse(localStorage.getItem(PICK_KEY) || '{}');
    return raw.date === todayKey() ? raw : { date: todayKey(), counts: {}, picked: [] };
  } catch { return { date: todayKey(), counts: {}, picked: [] }; }
}
function savePick(state) {
  try { localStorage.setItem(PICK_KEY, JSON.stringify(state)); } catch { /* ignore */ }
}

function pickPrintHTML(result, chosen) {
  const esc = escapeHtml;
  return `<!DOCTYPE html><html lang="he" dir="rtl"><head><meta charset="UTF-8"><title>דף ליקוט</title>
<style>@page{size:A4;margin:12mm}body{font-family:system-ui,-apple-system,Arial,sans-serif;font-size:13pt;color:#0f172a}
h1{margin:0 0 2mm;color:#1d4ed8}.sub{color:#64748b;margin-bottom:4mm}h2{font-size:12pt;margin:5mm 0 1mm;color:#1d4ed8;border-bottom:1px solid #bfdbfe}
table{width:100%;border-collapse:collapse}td{padding:1.6mm 2mm;border-bottom:1px solid #e2e8f0}td.q{text-align:left;font-weight:700;white-space:nowrap}
td.c{width:7mm}.box{display:inline-block;width:4mm;height:4mm;border:1.2px solid #64748b;border-radius:1mm}</style></head><body>
<h1>🧺 דף ליקוט — ${esc(todayKey().split('-').reverse().join('/'))}</h1>
<div class="sub">${chosen.map((c) => `${esc(c.name)} × ${formatRecipeQuantity(c.count)}`).join(' · ')}</div>
${result.categories.map((cat) => `<h2>${esc(cat.categoryName)}</h2><table>${cat.items.map((it) => `<tr><td class="c"><span class="box"></span></td><td>${esc(it.name)}</td><td class="q">${formatRecipeQuantity(round(it.totalQty))} ${esc(it.unit)}</td></tr>`).join('')}</table>`).join('')}
</body></html>`;
}

/** דף ליקוט: בוחרים כמה מנות מכל מתכון היום → רשימת חומרי גלם מסוכמת לפי ספק */
export async function openRecipePickList() {
  const recipes = (await getRecipes(null)).filter((r) => !r.parentRecipeId)
    .sort((a, b) => compareRecipesByCatalog(a, b));
  const state = loadPick();
  openModal({
    title: '🧺 דף ליקוט להיום',
    modalClass: 'modal-pick-list',
    bodyHTML: `
      <p class="form-hint" style="margin-top:0">כמה מנות (מתכונים שלמים) מכינים היום מכל מתכון? הרשימה מסכמת את כל חומרי הגלם שצריך להוציא. נשמר רק במכשיר הזה, ומתאפס מחר.</p>
      <input type="search" id="pick-filter" class="pick-filter" placeholder="חיפוש מתכון…">
      <div class="pick-recipes">${recipes.map((r) => `
        <label class="pick-recipe ${state.counts[r.id] > 0 ? 'is-on' : ''}" data-name="${escapeHtml(r.name)}">
          <span>${escapeHtml(r.name)}</span>
          <input type="number" inputmode="decimal" min="0" step="0.5" data-id="${r.id}" value="${state.counts[r.id] || ''}" placeholder="0">
        </label>`).join('')}</div>
      <div id="pick-result" class="pick-result"></div>`,
    footerHTML: `
      <button type="button" class="btn btn-secondary" id="pick-clear">נקה</button>
      <button type="button" class="btn btn-secondary" id="pick-print">🖨️ הדפס</button>
      <button type="button" class="btn btn-primary modal-cancel">סגור</button>`,
  });
  document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);
  let last = null;
  let timer = null;
  const recalc = async () => {
    const records = pickListRecords(state.counts, recipes);
    const out = document.getElementById('pick-result');
    if (!out) return;
    if (!records.length) { out.innerHTML = '<p class="form-hint">עוד לא נבחרו מתכונים.</p>'; last = null; return; }
    const result = await computePortionMaterialUsage(records);
    last = { result, records };
    const picked = new Set(state.picked || []);
    out.innerHTML = `
      <h4 class="recipe-prep-h">מה להוציא</h4>
      ${result.categories.map((cat) => `
        <div class="pick-cat"><h5>${escapeHtml(cat.categoryName)}</h5>
        ${cat.items.map((it) => `
          <label class="pick-item ${picked.has(it.key) ? 'is-done' : ''}"><input type="checkbox" data-key="${escapeHtml(it.key)}" ${picked.has(it.key) ? 'checked' : ''}>
            <span>${escapeHtml(it.name)}</span><strong>${formatRecipeQuantity(round(it.totalQty))} ${escapeHtml(it.unit)}</strong></label>`).join('')}
        </div>`).join('')}
      ${result.skippedPortions.length ? `<p class="form-hint">⚠️ בלי חומרי גלם: ${result.skippedPortions.map((s) => escapeHtml(s.name)).join(', ')}</p>` : ''}`;
  };
  const body = document.querySelector('.modal-pick-list');
  body.querySelectorAll('.pick-recipe input').forEach((inp) => inp.addEventListener('input', () => {
    const n = Number(String(inp.value).replace(',', '.'));
    if (n > 0) state.counts[inp.dataset.id] = n; else delete state.counts[inp.dataset.id];
    inp.closest('.pick-recipe').classList.toggle('is-on', n > 0);
    savePick(state);
    clearTimeout(timer);
    timer = setTimeout(recalc, 250);
  }));
  document.getElementById('pick-filter')?.addEventListener('input', (e) => {
    const q = e.target.value.trim();
    body.querySelectorAll('.pick-recipe').forEach((l) => { l.hidden = !!q && !l.dataset.name.includes(q); });
  });
  document.getElementById('pick-result')?.addEventListener('change', (e) => {
    const cb = e.target.closest('input[data-key]');
    if (!cb) return;
    const set = new Set(state.picked || []);
    if (cb.checked) set.add(cb.dataset.key); else set.delete(cb.dataset.key);
    state.picked = [...set];
    cb.closest('.pick-item').classList.toggle('is-done', cb.checked);
    savePick(state);
  });
  document.getElementById('pick-clear')?.addEventListener('click', () => {
    state.counts = {};
    state.picked = [];
    savePick(state);
    body.querySelectorAll('.pick-recipe input').forEach((i) => { i.value = ''; i.closest('.pick-recipe').classList.remove('is-on'); });
    recalc();
  });
  document.getElementById('pick-print')?.addEventListener('click', async () => {
    if (!last) { showToast('בחרו קודם מתכונים'); return; }
    const { printRecipeBookDocument } = await import('../recipe-book-a4.js?v=797');
    printRecipeBookDocument(pickPrintHTML(last.result, last.records));
  });
  recalc();
}
