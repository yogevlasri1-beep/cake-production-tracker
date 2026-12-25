/**
 * דף אפיות — שני עמודי A4: עמוד לתנור הגדול ועמוד לתנור הקטן, כל טבלה ברוחב מלא.
 * הכתב בכל עמוד מוקטן אוטומטית רק עד שהטבלה שלו נכנסת; מספרים לא נשברים לשתי שורות.
 */
import { escapeHtml as esc } from './utils.js?v=801';
import { RECIPE_OVEN_TYPES } from './kitchen-db.js?v=801';

function param(value) {
  if (value == null || value === '') return '—';
  return String(value);
}

/** שורות לפי קבוצה בקטלוג, בסדר שהגיעו (סדר הקטלוג) */
export function groupBakingRows(items, viewMode = 'category') {
  const groups = new Map();
  for (const item of items || []) {
    const key = viewMode === 'category'
      ? (item.groupName || item.categoryPath?.split(' › ')[0] || 'ללא קבוצה')
      : (item.categoryPath || 'אחר');
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }
  return [...groups.entries()].map(([label, rows]) => ({ label, rows }));
}

/** הפרופילים עצמם, בלי שיוך: אותה טבלה, ובמקום עמודת «פרופיל» — ההערות (רק אם יש). */
function profileTableHTML(label, items) {
  if (!items.length) {
    return `<section class="ba-oven"><h2>${esc(label)}</h2><p class="ba-empty">אין פרופילים לתנור הזה</p></section>`;
  }
  const hasNotes = items.some((item) => String(item.notes || '').trim());
  return `
    <section class="ba-oven ba-oven--profiles${hasNotes ? '' : ' ba-no-notes'}">
      <h2>${esc(label)} <span class="ba-count">${items.length}</span></h2>
      <table>
        <colgroup><col class="c-name">${hasNotes ? '<col class="c-prof">' : ''}<col class="c-num"><col class="c-num"><col class="c-num"><col class="c-num"></colgroup>
        <thead><tr><th>פרופיל</th>${hasNotes ? '<th>הערות</th>' : ''}<th>טמפ׳<small>°C</small></th><th>זמן<small>דק׳</small></th><th>קיטור<small>שנ׳</small></th><th>יבוש<small>דק׳</small></th></tr></thead>
        <tbody>${items.map(({ baking: b = {}, notes }) => `
      <tr>
        <td class="ba-name">${esc(b.profileName || '—')}</td>
        ${hasNotes ? `<td class="ba-profile ba-notes">${esc(String(notes || '').trim())}</td>` : ''}
        <td class="ba-num">${esc(param(b.bakeTempC))}</td>
        <td class="ba-num">${esc(param(b.bakeTimeMinutes))}</td>
        <td class="ba-num">${esc(param(b.bakeSteamSeconds))}</td>
        <td class="ba-num">${esc(param(b.bakeDryMinutes))}</td>
      </tr>`).join('')}</tbody>
      </table>
    </section>`;
}

function ovenTableHTML(label, items, viewMode) {
  if (viewMode === 'profiles') return profileTableHTML(label, items);
  const nameHeader = viewMode === 'category' ? 'קטגוריה' : 'מוצר';
  if (!items.length) {
    return `<section class="ba-oven"><h2>${esc(label)}</h2><p class="ba-empty">אין אפיות לתנור הזה</p></section>`;
  }
  const body = groupBakingRows(items, viewMode).map((g) => `
      <tr class="ba-group"><th colspan="6">${esc(g.label)}</th></tr>
      ${g.rows.map((item) => {
    const name = viewMode === 'category' ? (item.categoryName || item.productName || '') : (item.productName || '');
    const b = item.baking || {};
    const override = viewMode === 'category' && item.isProductOverride;
    return `
      <tr${override ? ' class="ba-override"' : ''}>
        <td class="ba-name">${override ? '↳ ' : ''}${esc(name)}</td>
        <td class="ba-profile">${esc(b.profileName || '—')}</td>
        <td class="ba-num">${esc(param(b.bakeTempC))}</td>
        <td class="ba-num">${esc(param(b.bakeTimeMinutes))}</td>
        <td class="ba-num">${esc(param(b.bakeSteamSeconds))}</td>
        <td class="ba-num">${esc(param(b.bakeDryMinutes))}</td>
      </tr>`;
  }).join('')}`).join('');
  return `
    <section class="ba-oven">
      <h2>${esc(label)} <span class="ba-count">${items.length}</span></h2>
      <table>
        <colgroup><col class="c-name"><col class="c-prof"><col class="c-num"><col class="c-num"><col class="c-num"><col class="c-num"></colgroup>
        <thead><tr><th>${nameHeader}</th><th>פרופיל</th><th>טמפ׳<small>°C</small></th><th>זמן<small>דק׳</small></th><th>קיטור<small>שנ׳</small></th><th>יבוש<small>דק׳</small></th></tr></thead>
        <tbody>${body}</tbody>
      </table>
    </section>`;
}

export const BAKING_A4_CSS = `
@page { size: A4; margin: 0; }
* { box-sizing: border-box; margin: 0; padding: 0; }
html, body { direction: rtl; background: #fff; color: #111;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif;
  -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.ba-page { --ba-base: 14pt; width: 210mm; height: 297mm; padding: 12mm 12mm; overflow: hidden;
  font-size: var(--ba-base); line-height: 1.3; display: flex; flex-direction: column; gap: 0.8em;
  break-after: page; page-break-after: always; }
.ba-page:last-of-type { break-after: auto; page-break-after: auto; }
.ba-head { display: flex; justify-content: space-between; align-items: baseline; border-bottom: 2.5px solid #9a3412; padding-bottom: 0.3em; }
.ba-head h1 { font-size: 2em; color: #9a3412; letter-spacing: 0.02em; }
.ba-meta { font-size: 0.78em; color: #555; }
.ba-oven h2 { font-size: 1.3em; margin-bottom: 0.4em; color: #1e3a8a; }
.ba-count { font-size: 0.7em; font-weight: 600; color: #fff; background: #1e3a8a; border-radius: 1em; padding: 0 0.55em; vertical-align: middle; }
.ba-page--small .ba-oven h2 { color: #0f766e; }
.ba-page--small .ba-count { background: #0f766e; }
table { width: 100%; border-collapse: collapse; table-layout: fixed; }
col.c-name { width: 42%; } col.c-prof { width: 22%; } col.c-num { width: 9%; }
th, td { border: 1px solid #999; padding: 0.35em 0.45em; text-align: center; vertical-align: middle; }
thead th { background: #f1e7df; font-size: 0.8em; line-height: 1.15; white-space: nowrap; }
thead th small { display: block; font-weight: 400; font-size: 0.85em; color: #555; }
/* מספר לעולם לא נשבר לשתי שורות */
td.ba-num { font-variant-numeric: tabular-nums; font-weight: 600; white-space: nowrap; }
td.ba-name { text-align: right; font-weight: 700; overflow-wrap: normal; word-break: normal; }
/* מוצר עם פרופיל משלו — מוזח מתחת לקטגוריה */
tr.ba-override td { background: #fff7ed; }
tr.ba-override td.ba-name { padding-inline-start: 1.1em; font-weight: 600; }
td.ba-profile { text-align: right; font-size: 0.85em; color: #333; overflow-wrap: normal; word-break: normal; }
tr.ba-group th { background: #f4f4f5; text-align: right; font-size: 0.82em; color: #444; padding-top: 0.15em; padding-bottom: 0.15em; }
.ba-oven--profiles col.c-name { width: 28%; } .ba-oven--profiles col.c-prof { width: 36%; }
.ba-no-notes col.c-name { width: 64%; }
td.ba-notes { white-space: pre-line; line-height: 1.25; }
.ba-empty { font-size: 0.85em; color: #777; border: 1px dashed #bbb; padding: 0.5em; text-align: center; }
.ba-page.ba-long { height: auto; min-height: 297mm; overflow: visible; }
.ba-page.ba-long thead { display: table-header-group; }
.ba-page.ba-long tr { break-inside: avoid; }
@media screen {
  body { background: #e2e8f0; padding: 6mm 0; }
  .ba-page { margin: 0 auto 6mm; background: #fff; box-shadow: 0 2px 10px rgba(15,23,42,.15); }
}
`;

/** בכל עמוד בנפרד: מקטינים כתב בשלבים עד שהעמוד נכנס; אם עדיין לא — ממשיך לעמוד נוסף (ba-long) */
const FIT_SCRIPT = `(function(){
  var T=[14,13,12,11,10.5,10,9.5,9,8.5,8];
  function fitPage(p){p.classList.remove('ba-long');
    for(var i=0;i<T.length;i++){p.style.setProperty('--ba-base',T[i]+'pt'); if(p.scrollHeight<=p.clientHeight+1) return;}
    p.classList.add('ba-long');}
  function fit(){var ps=document.querySelectorAll('.ba-page'); for(var i=0;i<ps.length;i++) fitPage(ps[i]);}
  fit(); if(document.fonts&&document.fonts.ready)document.fonts.ready.then(fit);
})();`;

export function buildBakingA4Document({ viewMode = 'category', largeItems = [], smallItems = [], printedAt = '' } = {}) {
  const modeLabel = { category: 'לפי קטגוריות', profiles: 'פרופילי אפייה' }[viewMode] || 'מפורט למוצרים';
  const meta = `${esc(modeLabel)}${printedAt ? ` · ${esc(printedAt)}` : ''}`;
  // כל תנור בעמוד A4 משלו — טבלה ברוחב מלא, כדי שהמספרים לא יידחסו וישברו
  const pageHTML = (oven, items) => `
<div class="ba-page ba-page--${oven}">
  <header class="ba-head"><h1>אפיות</h1><span class="ba-meta">${meta}</span></header>
  ${ovenTableHTML(RECIPE_OVEN_TYPES[oven], items, viewMode)}
</div>`;
  return `<!DOCTYPE html>
<html lang="he" dir="rtl">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>אפיות</title>
<style>${BAKING_A4_CSS}</style></head>
<body>
${pageHTML('large', largeItems)}
${pageHTML('small', smallItems)}
<script>${FIT_SCRIPT}</script>
</body></html>`;
}
