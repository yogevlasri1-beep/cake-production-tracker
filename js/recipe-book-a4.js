/**
 * ספר מתכונים להדפסה: כל מתכון בעמוד A4 אחד.
 * כמה גרסאות → טבלה אחת עם עמודה לכל גרסה (ברירת המחדל עם ★), חומר שחסר בגרסה = משבצת ריקה.
 * גודל הכתב נבחר לפי כמות השורות, כדי שהעמוד לא יגלוש.
 */
import { INK_SAVER_CSS, withInkSaver } from './print-ink.js?v=792';
import {
  formatRecipeQuantity, formatRecipeIngredientsTotal, getRecipeProductYieldInfo, formatSubdivisionWeight,
  resolveRecipeBaking, formatOvenBakeParamsLine, getRecipeOvenLabel,
  computeBakerPercents, bakerPercentFor, formatBakerPercent, formatProcessParams,
} from './kitchen-db.js?v=792';
import {
  cardColumns, cardsLineCount, hasPrep, sharedPageLead, sharedPageMembers, splitCards,
} from './recipe-book-share.js?v=792';

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function nameKey(name) {
  return String(name || '').trim().replace(/\s+/g, ' ').toLocaleLowerCase('he');
}

/**
 * טבלת גרסאות: שורה לכל חומר (לפי שם), עמודה לכל גרסה.
 * @param {Array<{ name: string, isDefault?: boolean, ingredients: Array<{name:string, quantity:number, unit:string}> }>} versions
 */
export function buildVersionMatrix(versions = []) {
  const rows = [];
  const byKey = new Map();
  const cols = versions.length ? versions : [{ name: '', ingredients: [] }];
  cols.forEach((v, ci) => {
    for (const ing of v.ingredients || []) {
      const key = nameKey(ing.name);
      if (!key) continue;
      let row = byKey.get(key);
      if (!row) {
        row = { name: String(ing.name).trim(), cells: cols.map(() => null) };
        byKey.set(key, row);
        rows.push(row);
      }
      if (!row.cells[ci]) row.cells[ci] = { quantity: Number(ing.quantity) || 0, unit: ing.unit || '' };
    }
    const pcts = computeBakerPercents(v.ingredients || []);
    if (pcts) {
      for (const row of rows) {
        const cell = row.cells[ci];
        if (cell) cell.pct = bakerPercentFor(pcts, row.name);
      }
    }
  });
  return {
    columns: cols.map((v) => ({ name: String(v.name || '').trim(), isDefault: !!v.isDefault, total: v.total || '' })),
    rows,
  };
}

/** גודל כתב לפי כמות שורות בעמוד (pt): גדול כשיש מקום, קטן רק כשחייבים */
export function recipePageFontTier(lineCount) {
  const n = Number(lineCount) || 0;
  if (n <= 14) return { cls: 'rb-xl', base: 16 };
  if (n <= 20) return { cls: 'rb-l', base: 14 };
  if (n <= 26) return { cls: 'rb-m', base: 12.5 };
  if (n <= 32) return { cls: 'rb-s', base: 11 };
  return { cls: 'rb-xs', base: 9.5 };
}

/** כמה שורות תופסת טבלה של מתכון אחד בעמוד משותף (כתב קטן יותר, חצי רוחב) */
export function cardLineCount(card) {
  const table = (m) => m.rows.reduce((n, x) => n + (x.name.length > 24 ? 1.7 : 1), 0) + 2;
  return 1.5 + table(card.matrix) + (card.subs || []).reduce((n, x) => n + 1.5 + table(x.matrix), 0)
    + (card.info?.length || 0) * 0.8 + (card.allergens ? 1.2 : 0) + cardPrepLineCount(card);
}

/** ההוראות של המתכון עצמו, בחצי רוחב עמוד (כ-38 תווים בשורה) */
function cardPrepLineCount({ steps = [], notes = '', params = [], machines = [] }) {
  const text = (t) => String(t).split('\n').reduce((n, line) => n + Math.max(1, Math.ceil(line.length / 38)) * 0.8, 0);
  let n = steps.length ? 1 + steps.reduce((s, t) => s + 0.15 + text(t), 0) : 0;
  if (String(notes).trim()) n += 1 + text(String(notes).trim());
  if (params.length) n += Math.ceil(params.length / 2);
  if (machines.length) n += 1 + machines.reduce((s, m) => s + text(`${m.name}: ${m.text || ''}`), 0);
  return n;
}

/** כמה «שורות» תופס העמוד — לבחירת גודל הכתב */
export function recipePageLineCount(page) {
  let n = page.cards ? cardsLineCount(page.cards.map(cardLineCount)) : (page.matrix?.rows.length || 0) + 2;
  for (const sub of page.subs || []) n += (sub.matrix?.rows.length || 0) + 2.5;
  n += Math.ceil((page.info?.length || 0) / 2);
  if (page.allergens) n += 1;
  const notes = String(page.notes || '').trim();
  if (notes) n += 1 + Math.ceil(notes.length / 70) + (notes.match(/\n/g) || []).length;
  if (page.params?.length) n += 1.5 * Math.ceil(page.params.length / 4);
  if (page.machines?.length) n += 1 + page.machines.reduce((s, m) => s + Math.ceil((m.name.length + m.text.length) / 65), 0);
  const steps = page.steps || [];
  if (steps.length) n += 1.5 + steps.reduce((s, t) => s + 0.3 + Math.ceil(String(t).length / 50), 0);
  return n;
}

function cellHTML(cell) {
  if (!cell) return '<td class="rb-qty rb-empty"></td>';
  const pct = cell.pct != null ? `<span class="rb-pct">${esc(formatBakerPercent(cell.pct))}</span>` : '';
  return `<td class="rb-qty"><strong>${esc(formatRecipeQuantity(cell.quantity))}</strong> <span class="rb-unit">${esc(cell.unit)}</span>${pct}</td>`;
}

/** הגדרות תהליך, מכונות, שלבים ודרך הכנה — של עמוד שלם או של מתכון אחד בעמוד משותף */
function prepHTML({ params, machines, steps, notes }) {
  const text = String(notes || '').trim();
  return `
      ${params?.length ? `<div class="rb-params">${params.map((c) => `<span>${esc(c.label)} <strong>${esc(c.value)}</strong></span>`).join('')}</div>` : ''}
      ${machines?.length ? `<div class="rb-machines"><h2>מכונות</h2>${machines.map((m) => `<p><strong>${esc(m.name)}</strong>${m.text ? `: ${esc(m.text)}` : ''}</p>`).join('')}</div>` : ''}
      ${steps?.length ? `<div class="rb-steps"><h2>שלבי הכנה</h2><ol>${steps.map((t) => `<li><span class="rb-check"></span>${esc(t)}</li>`).join('')}</ol></div>` : ''}
      ${text ? `<div class="rb-notes"><h2>${steps?.length ? 'הערות' : 'דרך הכנה / הערות'}</h2><p>${esc(text)}</p></div>` : ''}`;
}

function matrixTableHTML(matrix, { small = false } = {}) {
  if (!matrix.rows.length) return '<p class="rb-hint">אין חומרי גלם במתכון</p>';
  const multi = matrix.columns.length > 1;
  const head = multi
    ? matrix.columns.map((c) => `<th class="rb-qty ${c.isDefault ? 'rb-default' : ''}">${c.isDefault ? '★ ' : ''}${esc(c.name || 'גרסה')}</th>`).join('')
    : '<th class="rb-qty">כמות</th>';
  const hasTotals = matrix.columns.some((c) => c.total);
  return `
    <table class="rb-table ${small ? 'rb-table-sub' : ''} ${multi ? 'rb-multi' : ''}">
      <thead><tr><th class="rb-num">#</th><th class="rb-name">חומר גלם</th>${head}</tr></thead>
      <tbody>${matrix.rows.map((r, i) => `
        <tr><td class="rb-num">${i + 1}</td><td class="rb-name">${esc(r.name)}</td>${r.cells.map(cellHTML).join('')}</tr>`).join('')}
      </tbody>
      ${hasTotals ? `<tfoot><tr><td></td><td class="rb-name">סה״כ</td>${matrix.columns.map((c) => `<td class="rb-qty">${esc(c.total)}</td>`).join('')}</tr></tfoot>` : ''}
    </table>`;
}

/** מתכון שלם בתוך עמוד משותף: שם, טבלה, תוספות, ומה ששונה בו משאר המתכונים */
function cardHTML(card) {
  return `
    <article class="rb-card">
      <h2>${esc(card.name)}</h2>
      ${card.allergens ? `<p class="rb-card-allergens">${esc(card.allergens)}</p>` : ''}
      ${matrixTableHTML(card.matrix)}
      ${(card.subs || []).map((x) => `<h3>תוספת לאחר הכנה: ${esc(x.name)}</h3>${matrixTableHTML(x.matrix)}`).join('')}
      ${card.info.map((x) => `<p class="rb-card-info">${esc(x.label)}: <strong>${esc(x.value)}</strong></p>`).join('')}
      ${prepHTML(card)}
    </article>`;
}

function cardsHTML(cards) {
  if (cards.length === 1) return `<div class="rb-cards rb-cards-one">${cardHTML(cards[0])}</div>`;
  return `<div class="rb-cards">${cardColumns(cards.map(cardLineCount)).map((col) => `
    <div class="rb-cards-col">${col.cards.map((i) => cardHTML(cards[i])).join('')}</div>`).join('')}</div>`;
}

/** עמוד A4 אחד */
export function renderRecipePageHTML(page) {
  const tier = recipePageFontTier(recipePageLineCount(page));
  const info = (page.info || []).filter((x) => x && x.value);
  return `
    <section class="rb-page ${tier.cls}" style="--rb-base:${tier.base}pt">
      <header class="rb-head">
        <div class="rb-head-text">
          ${page.category ? `<div class="rb-cat">${esc(page.category)}</div>` : ''}
          <h1 class="rb-title">${esc(page.name)}</h1>
        </div>
        <div class="rb-badge">מתכון<strong>${page.number}</strong></div>
        ${page.qr ? `<div class="rb-qr"><img src="${page.qr}" alt=""><span>לגרסה העדכנית</span></div>` : ''}
      </header>
      ${page.allergens ? `<div class="rb-allergens">${esc(page.allergens)}</div>` : ''}
      ${info.length ? `<div class="rb-info">${info.map((x) => `<div class="rb-chip"><span>${esc(x.label)}</span><strong>${esc(x.value)}</strong></div>`).join('')}</div>` : ''}
      ${page.cards ? cardsHTML(page.cards) : matrixTableHTML(page.matrix)}
      ${(page.subs || []).map((s) => `
        <h2 class="rb-sub-title">תוספת לאחר הכנה: ${esc(s.name)}</h2>
        ${matrixTableHTML(s.matrix, { small: true })}`).join('')}
      ${prepHTML(page)}
      <div class="rb-lines"><span>הערות</span></div>
      <footer class="rb-foot"><span>ספר מתכונים</span><span>${esc(page.printedAt || '')}</span><span>מתכון ${page.number}</span></footer>
    </section>`;
}

function tocHTML(pages, title) {
  const groups = [];
  const entries = pages.flatMap((p) => (p.entries || [p]).map((e) => ({ ...e, number: p.number })));
  for (const p of entries) {
    const g = p.group || '';
    let grp = groups.find((x) => x.name === g);
    if (!grp) { grp = { name: g, subs: [] }; groups.push(grp); }
    let sub = grp.subs.find((x) => x.name === (p.sub || ''));
    if (!sub) { sub = { name: p.sub || '', items: [] }; grp.subs.push(sub); }
    sub.items.push(p);
  }
  return `
    <section class="rb-toc">
      <h1 class="rb-cover-title">📒 ${esc(title)}</h1>
      <p class="rb-hint">${entries.length} מתכונים${entries.length > pages.length ? '' : ' · כל מתכון בעמוד נפרד'} · ★ = גרסת ברירת המחדל</p>
      <div class="rb-toc-cols">
      ${groups.map((g) => `
        <div class="rb-toc-group">
          ${g.name ? `<h2>${esc(g.name)}</h2>` : ''}
          ${g.subs.map((s) => `
            ${s.name ? `<h3>${esc(s.name)}</h3>` : ''}
            <ol>${s.items.map((p) => `<li><span>${esc(p.name)}</span><b>${p.number}</b></li>`).join('')}</ol>`).join('')}
        </div>`).join('')}
      </div>
    </section>`;
}

export const RECIPE_BOOK_A4_CSS = `
@page { size: A4; margin: 0; }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; }
body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "Helvetica Neue", Arial, sans-serif; color: #0f172a; background: #fff;
  -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.rb-page, .rb-toc { width: 210mm; padding: 11mm 12mm 9mm; page-break-after: always; break-after: page; }
.rb-page { height: 297mm; overflow: hidden; display: flex; flex-direction: column; font-size: var(--rb-base, 13pt); line-height: 1.3; }
.rb-head { display: flex; align-items: center; gap: 4mm; background: linear-gradient(135deg, #eff6ff, #e0f2fe); border: 1px solid #bfdbfe; border-radius: 4mm; padding: 4mm 5mm; }
.rb-head-text { flex: 1; min-width: 0; }
.rb-cat { color: #2563eb; font-weight: 600; font-size: 0.8em; }
.rb-title { margin: 0.5mm 0 0; font-size: 2em; line-height: 1.15; color: #0f172a; }
.rb-badge { background: #2563eb; color: #fff; border-radius: 3mm; padding: 2mm 4mm; text-align: center; font-size: 0.7em; line-height: 1.1; }
.rb-badge strong { display: block; font-size: 2em; }
.rb-info { display: flex; flex-wrap: wrap; gap: 2mm; margin: 3mm 0; }
.rb-chip { border: 1px solid #cbd5e1; border-radius: 2.5mm; padding: 1.2mm 3mm; font-size: 0.82em; background: #f8fafc; }
.rb-chip span { color: #64748b; margin-inline-end: 1.5mm; }
.rb-table { width: 100%; border-collapse: separate; border-spacing: 0; border: 1px solid #cbd5e1; border-radius: 3mm; overflow: hidden; margin-top: 1mm; }
.rb-table th { background: #2563eb; color: #fff; font-weight: 700; text-align: right; padding: 0.45em 0.65em; font-size: 0.85em; }
.rb-table th.rb-default { background: #1d4ed8; }
.rb-table td { padding: 0.32em 0.65em; border-top: 1px solid #e2e8f0; vertical-align: middle; }
.rb-table tbody tr:nth-child(even) td { background: #f1f5f9; }
.rb-table tfoot td { background: #eff6ff; font-weight: 700; border-top: 2px solid #93c5fd; font-size: 0.9em; }
.rb-num { width: 2.2em; color: #94a3b8; text-align: center !important; font-size: 0.8em; }
.rb-name { font-weight: 600; }
.rb-cards { display: grid; grid-template-columns: 1fr 1fr; gap: 4mm; align-items: start; margin-top: 3mm; }
.rb-cards-col { display: grid; gap: 4mm; min-width: 0; }
.rb-cards-one { grid-template-columns: 1fr; }
.rb-card { min-width: 0; border: 1.5px solid #2563eb; border-radius: 3mm; padding: 2mm 2.5mm; font-size: 0.86em; break-inside: avoid; }
.rb-card h2 { margin: 0 0 1mm; font-size: 1.2em; line-height: 1.2; }
.rb-card h3 { margin: 1.5mm 0 0.5mm; font-size: 0.9em; }
.rb-card .rb-table { border-radius: 2mm; }
.rb-card .rb-table th, .rb-card .rb-table td { padding: 0.25em 0.45em; }
.rb-card-info { margin: 1mm 0 0; font-size: 0.85em; }
.rb-card-allergens { margin: 0 0 1mm; font-size: 0.85em; font-weight: 700; }
.rb-qty { white-space: nowrap; text-align: right; }
.rb-qty strong { font-size: 1.12em; }
.rb-unit { color: #475569; font-size: 0.85em; }
.rb-pct { display: inline-block; margin-inline-start: 1.5mm; color: #2563eb; font-size: 0.72em; font-weight: 600; background: #eff6ff; border-radius: 1mm; padding: 0 1mm; }
.rb-qr { text-align: center; font-size: 6.5pt; color: #64748b; line-height: 1.1; }
.rb-qr img { display: block; width: 19mm; height: 19mm; image-rendering: pixelated; margin: 0 auto 0.5mm; }
.rb-allergens { margin: 2.5mm 0 0; padding: 1.5mm 3mm; border: 1.5px solid #f59e0b; background: #fffbeb; border-radius: 2mm; font-weight: 700; font-size: 0.85em; color: #92400e; }
.rb-multi .rb-qty { border-inline-start: 1px solid #e2e8f0; }
.rb-table:not(.rb-multi) .rb-qty { width: 32%; }
.rb-empty { background-image: repeating-linear-gradient(135deg, transparent 0 6px, rgba(148,163,184,.12) 6px 7px); }
.rb-table-sub { font-size: 0.9em; }
.rb-table-sub th { background: #0ea5e9; }
.rb-sub-title { font-size: 1em; margin: 3mm 0 1mm; color: #0369a1; }
.rb-params { display: flex; flex-wrap: wrap; gap: 1.5mm; margin-top: 3mm; }
.rb-params span { border: 1px solid #cbd5e1; background: #f8fafc; border-radius: 10mm; padding: 0.6mm 3mm; font-size: 0.82em; color: #475569; }
.rb-params strong { color: #0f172a; }
.rb-machines { margin-top: 3mm; }
.rb-machines h2 { font-size: 0.95em; margin: 0 0 1mm; color: #1d4ed8; }
.rb-machines p { margin: 0 0 0.8mm; }
.rb-steps { margin-top: 3mm; }
.rb-steps h2 { font-size: 0.95em; margin: 0 0 1mm; color: #1d4ed8; }
.rb-steps ol { margin: 0; padding-inline-start: 6mm; }
.rb-steps li { margin: 0 0 1mm; padding-inline-start: 1mm; }
.rb-steps li::marker { font-weight: 800; color: #2563eb; }
.rb-check { display: inline-block; width: 3mm; height: 3mm; border: 1px solid #94a3b8; border-radius: 0.6mm; margin-inline-end: 1.5mm; vertical-align: -0.3mm; }
.rb-notes { margin-top: 3mm; border-inline-start: 1.2mm solid #2563eb; padding: 1mm 3mm; background: #f8fafc; border-radius: 1.5mm; }
.rb-notes h2 { font-size: 0.95em; margin: 0 0 1mm; color: #1d4ed8; }
.rb-notes p { margin: 0; white-space: pre-wrap; }
.rb-page.rb-long { height: auto; min-height: 297mm; overflow: visible; }
.rb-long .rb-lines { display: none; }
.rb-long .rb-steps li, .rb-long tr { break-inside: avoid; }
.rb-lines { flex: 1; min-height: 12mm; margin-top: 3mm; border: 1px dashed #cbd5e1; border-radius: 2.5mm; padding: 1.5mm 3mm;
  background-image: repeating-linear-gradient(to bottom, transparent 0, transparent 8.5mm, #e2e8f0 8.5mm, #e2e8f0 8.8mm); background-origin: content-box; }
.rb-lines span { color: #94a3b8; font-size: 0.75em; }
.rb-foot { display: flex; justify-content: space-between; color: #94a3b8; font-size: 8pt; margin-top: 2mm; border-top: 1px solid #e2e8f0; padding-top: 1.5mm; }
.rb-hint { color: #64748b; font-size: 10pt; }
.rb-cover-title { text-align: center; font-size: 30pt; margin: 6mm 0 2mm; color: #1d4ed8; }
.rb-toc .rb-hint { text-align: center; margin-bottom: 6mm; }
.rb-toc-cols { columns: 2; column-gap: 10mm; font-size: 11pt; }
.rb-toc-group { break-inside: avoid-column; margin-bottom: 4mm; }
.rb-toc h2 { font-size: 13pt; color: #2563eb; margin: 0 0 1mm; border-bottom: 2px solid #bfdbfe; }
.rb-toc h3 { font-size: 10.5pt; color: #475569; margin: 2mm 0 0.5mm; }
.rb-toc ol { list-style: none; margin: 0; padding: 0; }
.rb-toc li { display: flex; gap: 2mm; padding: 0.6mm 0; border-bottom: 1px dotted #cbd5e1; }
.rb-toc li span { flex: 1; }
.rb-toc li b { color: #1d4ed8; }
@media screen {
  body { background: #e2e8f0; padding: 6mm 0; }
  .rb-page, .rb-toc { margin: 0 auto 6mm; background: #fff; box-shadow: 0 2px 10px rgba(15,23,42,.15); }
  .rb-toc { min-height: 297mm; }
}
.rb-card .rb-params, .rb-card .rb-machines, .rb-card .rb-steps, .rb-card .rb-notes { margin-top: 1.5mm; }
.rb-card .rb-machines h2, .rb-card .rb-steps h2, .rb-card .rb-notes h2 { font-size: 0.95em; margin: 0 0 0.5mm; }
.rb-card .rb-steps li { margin-bottom: 0.5mm; }
.rb-card .rb-notes { padding: 0.5mm 2mm; }
`;

/** בטחון: אם עמוד בכל זאת גולש — מקטינים כתב בשלבים עד שהוא נכנס בעמוד אחד */
const FIT_PAGES_SCRIPT = `(function(){
  var T=[16,14,12.5,11,10,9.5,8.5];
  function over(p){return p.scrollHeight>p.clientHeight+1;}
  function fit(){document.querySelectorAll('.rb-page').forEach(function(p){
    p.classList.remove('rb-long');
    for(var i=0;i<T.length;i++){p.style.setProperty('--rb-base',T[i]+'pt');if(!over(p))return;}
    p.classList.add('rb-long');
  });}
  fit(); if(document.fonts&&document.fonts.ready)document.fonts.ready.then(fit);
})();`;

/** מסמך HTML מלא — להדפסה, ל-PDF או לשמירה */
export function buildRecipeBookA4Document(pages, { title = 'ספר מתכונים', withToc = true } = {}) {
  return `<!DOCTYPE html>
<html lang="he" dir="rtl">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title)}</title>
<style>${RECIPE_BOOK_A4_CSS}</style>
<style data-ink-saver>${INK_SAVER_CSS}</style></head>
<body>
${withToc && pages.length > 1 ? tocHTML(pages, title) : ''}
${pages.map(renderRecipePageHTML).join('')}
<script>${FIT_PAGES_SCRIPT}</script>
</body></html>`;
}

/* ── איסוף נתונים ── */

function bakingInfo(recipe, profileMap) {
  const b = resolveRecipeBaking(recipe, profileMap);
  if (!b.hasBaking) return [];
  if (b.ovens?.length) {
    return b.ovens.map((o) => ({ label: `אפייה · ${o.label}`, value: formatOvenBakeParamsLine(o) }));
  }
  const line = formatOvenBakeParamsLine(b);
  const oven = b.bakeOvenType ? getRecipeOvenLabel(b.bakeOvenType) : '';
  return [{ label: oven ? `אפייה · ${oven}` : 'אפייה', value: line === 'ללא פרטים' ? 'כן' : line }];
}

function totalText(ingredients, recipe) {
  const t = formatRecipeIngredientsTotal(ingredients, { recipe: null });
  return t ? t.replace(/\s*\(.*\)\s*$/, '') : '';
}

/**
 * עמוד משותף: טבלה מלאה לכל מתכון, וההוראות מהמתכון המוביל. מחזיר עמוד אחד, או כמה כשלא הכול נכנס.
 * פרט שזהה בכל המתכונים מופיע פעם אחת למעלה; פרט שונה — בתוך המתכון. ההוראות חוזרות בכל עמוד המשך.
 * own: מתכונים רגילים — ההוראות, המכונות וההגדרות של כל מתכון נשארות בתוך המתכון.
 */
export function mergeSharedPage(built, leadPage, title, { own = false } = {}) {
  const infoKey = (x) => `${x.label}|${x.value}`;
  const inAll = (x) => built.every((p) => p.info.some((y) => infoKey(y) === infoKey(x)));
  const sameAllergens = new Set(built.map((p) => p.allergens)).size === 1;
  const machines = new Map(built.flatMap((p) => p.machines).map((m) => [`${m.name}|${m.text}`, m]));
  const cards = built.map((p) => ({
    name: p.name,
    matrix: buildVersionMatrix([p.column]),
    subs: p.subs,
    info: p.info.filter((x) => !inAll(x)),
    allergens: sameAllergens ? '' : (p.allergens || 'אלרגנים לא נבדקו'),
    ...(own ? { steps: p.steps, notes: p.notes, params: p.params, machines: p.machines } : {}),
  }));
  const base = {
    ...leadPage,
    id: built[0].id,
    name: title || built.map((p) => p.name).join(' · '),
    category: [...new Set(built.map((p) => p.category).filter(Boolean))].join(' | '),
    group: built[0].group,
    sub: built[0].sub,
    matrix: null,
    subs: [],
    info: built[0].info.filter(inAll),
    allergens: sameAllergens ? built[0].allergens : '',
    machines: [...machines.values()],
    // קוד QR מוביל למתכון אחד, ולכן לא מתאים לעמוד של מתכונים שונים
    ...(own ? { steps: [], notes: '', params: [], machines: [], qr: '' } : {}),
  };
  const parts = splitCards(cards.map(cardLineCount), recipePageLineCount({ ...base, cards: [] }), { alwaysPair: !own });
  return parts.map((part, i) => ({
    ...base,
    name: parts.length > 1 ? `${base.name} (${i + 1} מתוך ${parts.length})` : base.name,
    part: i,
    cards: part.map((k) => cards[k]),
    entries: part.map((k) => ({ id: built[k].id, name: built[k].name, group: built[k].group, sub: built[k].sub })),
  }));
}

/**
 * בונה את נתוני העמודים מהמסד.
 * @param {{ recipes: Array, groups: Array, subCategories: Array, getRecipe: Function, listRecipeVersions: Function,
 *   profileMap?: Map, productLinks?: Function, printedAt?: string }} p
 */
export async function collectRecipeBookPages({
  recipes, groups = [], subCategories = [], getRecipe, listRecipeVersions, profileMap = new Map(),
  all = recipes, skipHidden = false, productLinks = () => '', printedAt = '', qrFor = null, allergensFor = null, machinesFor = null,
}) {
  const subById = new Map(subCategories.map((s) => [Number(s.id), s]));
  const groupById = new Map(groups.map((g) => [Number(g.id), g]));
  const groupOrder = new Map(groups.map((g, i) => [Number(g.id), i]));
  const subOrder = (s) => (s ? (s.sortOrder ?? 0) : 9999);
  const top = recipes.filter((r) => !r.parentRecipeId && !(skipHidden && r.bookHidden));
  const childrenOf = (id) => recipes.filter((r) => Number(r.parentRecipeId) === Number(id))
    .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.id - b.id);

  top.sort((a, b) => {
    const sa = subById.get(Number(a.categoryId));
    const sb = subById.get(Number(b.categoryId));
    return (groupOrder.get(Number(sa?.groupId)) ?? 999) - (groupOrder.get(Number(sb?.groupId)) ?? 999)
      || subOrder(sa) - subOrder(sb)
      || (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.id - b.id;
  });

  // מתכון בעמוד משותף בלי הוראות משלו — מקבל את של המתכון המוביל, גם כשמדפיסים אותו לבד
  const leadOf = (r) => (r.bookPageId && !r.bookPageOwnPrep ? sharedPageLead(sharedPageMembers(all, r.bookPageId)) : null);
  const buildPage = async (r) => {
    const versions = await listRecipeVersions(r.id);
    const vData = [];
    let def = null;
    if (versions.length > 1) {
      for (const v of versions) {
        const d = await getRecipe(r.id, { versionId: v.id, useDefaultVersion: false });
        const ings = d?.ingredients || [];
        vData.push({ name: v.name, isDefault: !!v.isDefault, ingredients: ings, total: totalText(ings, d) });
        if (v.isDefault) def = d;
      }
    }
    if (!def) def = await getRecipe(r.id);
    if (!vData.length) {
      const ings = def?.ingredients || [];
      vData.push({ name: '', isDefault: true, ingredients: ings, total: totalText(ings, def) });
    }
    const defIngs = def?.ingredients || [];
    const yieldInfo = getRecipeProductYieldInfo(def || r, defIngs);
    const info = [];
    if (yieldInfo.unitG) {
      info.push({
        label: 'יחידת חלוקה',
        value: `${formatSubdivisionWeight(yieldInfo.unitG)}${yieldInfo.units ? ` · כ-${formatRecipeQuantity(Math.round(yieldInfo.units.totalUnits * 10) / 10)} יחידות` : ''}`,
      });
    }
    info.push(...bakingInfo(def || r, profileMap));
    const links = productLinks(def || r);
    if (links) info.push({ label: 'למוצרים', value: links.replace(/^(מוצרים|קטגוריות|קבוצות):\s*/, '') });

    const subs = [];
    for (const child of childrenOf(r.id)) {
      const cd = await getRecipe(child.id);
      const ings = cd?.ingredients || [];
      subs.push({ name: child.name, matrix: buildVersionMatrix([{ name: '', isDefault: true, ingredients: ings, total: totalText(ings, cd) }]) });
    }
    const sub = subById.get(Number(r.categoryId));
    const group = groupById.get(Number(sub?.groupId));
    let qr = '';
    if (qrFor) { try { qr = await qrFor(r) || ''; } catch { qr = ''; } }
    let allergens = '';
    if (allergensFor) {
      const allIngs = [...defIngs];
      for (const child of childrenOf(r.id)) allIngs.push(...((await getRecipe(child.id))?.ingredients || []));
      try { allergens = allergensFor(allIngs) || ''; } catch { allergens = ''; }
    }
    return {
      qr,
      allergens,
      id: r.id,
      name: r.name,
      group: group?.name || '',
      sub: sub?.name || '',
      category: [group?.name, sub?.name].filter(Boolean).join(' › '),
      matrix: buildVersionMatrix(vData),
      subs,
      info,
      notes: def?.notes || r.notes || '',
      machines: machinesFor ? await machinesFor(r) : [],
      params: formatProcessParams(r.processParams),
      steps: Array.isArray(r.prepSteps) ? r.prepSteps : [],
      printedAt,
      column: { name: r.name, ingredients: defIngs, total: totalText(defIngs, def) },
    };
  };

  const pages = [];
  const done = new Set();
  for (const r of top) {
    if (done.has(r.id)) continue;
    const members = r.bookPageId ? top.filter((x) => x.bookPageId === r.bookPageId) : [r];
    members.forEach((m) => done.add(m.id));
    const built = [];
    for (const m of members) built.push(await buildPage(m));
    const lead = leadOf(r);
    const leadPage = lead && (built.find((p) => p.id === lead.id) || await buildPage(lead));
    if (built.length > 1) {
      for (const page of mergeSharedPage(built, leadPage, r.bookPageTitle, { own: !!r.bookPageOwnPrep })) pages.push({ ...page, number: pages.length + 1 });
      continue;
    }
    const [page] = built;
    if (leadPage && !hasPrep({ notes: page.notes, prepSteps: page.steps })) {
      Object.assign(page, { notes: leadPage.notes, steps: leadPage.steps, params: leadPage.params });
    }
    pages.push({ ...page, number: pages.length + 1 });
  }
  return pages;
}

/**
 * מודד את העמודים כמו בהדפסה, במסגרת נסתרת: גודל הכתב שנבחר (base), והאם העמוד גולש לדף נוסף (long).
 */
export async function measureRecipeBookPages(pages) {
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.tabIndex = -1;
  frame.style.cssText = 'position:fixed;top:0;right:0;width:820px;height:1160px;border:0;visibility:hidden;pointer-events:none;z-index:-1';
  try {
    await new Promise((resolve) => {
      frame.onload = resolve;
      frame.srcdoc = withInkSaver(buildRecipeBookA4Document(pages, { withToc: false }));
      document.body.appendChild(frame);
    });
    const doc = frame.contentDocument;
    await doc.fonts?.ready;
    return [...doc.querySelectorAll('.rb-page')].map((el) => ({
      base: parseFloat(el.style.getPropertyValue('--rb-base')), long: el.classList.contains('rb-long'),
    }));
  } finally {
    frame.remove();
  }
}

/** הדפסה דרך iframe נסתר — העמוד מודפס בדיוק בגודל A4, בלי שאר האפליקציה */
export function printRecipeBookDocument(sourceHtml) {
  const html = withInkSaver(sourceHtml);
  const old = document.getElementById('rb-print-frame');
  if (old) old.remove();
  const frame = document.createElement('iframe');
  frame.id = 'rb-print-frame';
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = 'position:fixed;width:0;height:0;border:0;right:0;bottom:0;visibility:hidden';
  document.body.appendChild(frame);
  const doc = frame.contentWindow.document;
  doc.open();
  doc.write(html);
  doc.close();
  setTimeout(() => {
    try {
      frame.contentWindow.focus();
      frame.contentWindow.print();
    } catch {
      const w = window.open('', '_blank');
      if (w) { w.document.write(html); w.document.close(); w.focus(); w.print(); }
    }
  }, 400);
}
