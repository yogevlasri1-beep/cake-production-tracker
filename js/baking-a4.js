/**
 * דף אפיות — עמוד A4 אחד: כותרת «אפיות», טבלת תנור גדול וטבלת תנור קטן.
 * הכתב מוקטן אוטומטית עד שהכול נכנס בעמוד אחד.
 */
import { escapeHtml as esc } from './utils.js?v=657';
import { RECIPE_OVEN_TYPES } from './kitchen-db.js?v=657';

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

function ovenTableHTML(label, items, viewMode) {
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
        <colgroup><col class="c-name"><col class="c-prof"><col><col><col><col></colgroup>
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
.ba-page { --ba-base: 12pt; width: 210mm; height: 297mm; padding: 10mm 9mm; overflow: hidden;
  font-size: var(--ba-base); line-height: 1.25; display: flex; flex-direction: column; gap: 0.6em; }
/* שני התנורים זה ליד זה: גדול מימין, קטן משמאל */
.ba-ovens { display: grid; grid-template-columns: 1fr 1fr; gap: 4mm; align-items: start; }
.ba-head { display: flex; justify-content: space-between; align-items: baseline; border-bottom: 2.5px solid #9a3412; padding-bottom: 0.3em; }
.ba-head h1 { font-size: 2em; color: #9a3412; letter-spacing: 0.02em; }
.ba-meta { font-size: 0.78em; color: #555; }
.ba-oven h2 { font-size: 1.2em; margin-bottom: 0.3em; color: #1e3a8a; }
.ba-count { font-size: 0.7em; font-weight: 600; color: #fff; background: #1e3a8a; border-radius: 1em; padding: 0 0.55em; vertical-align: middle; }
.ba-oven:nth-of-type(2) h2 { color: #0f766e; }
.ba-oven:nth-of-type(2) .ba-count { background: #0f766e; }
table { width: 100%; border-collapse: collapse; table-layout: fixed; }
col.c-name { width: 38%; } col.c-prof { width: 22%; }
th, td { border: 1px solid #999; padding: 0.2em 0.3em; text-align: center; vertical-align: middle; }
thead th { background: #f1e7df; font-size: 0.8em; line-height: 1.1; }
thead th small { display: block; font-weight: 400; font-size: 0.85em; color: #555; }
td.ba-num { font-variant-numeric: tabular-nums; font-weight: 600; }
td.ba-name { text-align: right; font-weight: 700; }
/* מוצר עם פרופיל משלו — מוזח מתחת לקטגוריה */
tr.ba-override td { background: #fff7ed; }
tr.ba-override td.ba-name { padding-inline-start: 1.1em; font-weight: 600; }
td.ba-profile { text-align: right; font-size: 0.85em; color: #333; }
tr.ba-group th { background: #f4f4f5; text-align: right; font-size: 0.82em; color: #444; padding-top: 0.15em; padding-bottom: 0.15em; }
.ba-empty { font-size: 0.85em; color: #777; border: 1px dashed #bbb; padding: 0.5em; text-align: center; }
.ba-page.ba-long { height: auto; min-height: 297mm; overflow: visible; }
@media screen {
  body { background: #e2e8f0; padding: 6mm 0; }
  .ba-page { margin: 0 auto; background: #fff; box-shadow: 0 2px 10px rgba(15,23,42,.15); }
}
`;

/** מקטינים כתב בשלבים עד שהעמוד נכנס; אם עדיין לא — ממשיך לעמוד שני (ba-long) */
const FIT_SCRIPT = `(function(){
  var T=[16,14.5,13,12,11,10,9.5,9,8.5,8,7.5,7,6.5];
  function fit(){var p=document.querySelector('.ba-page'); if(!p) return; p.classList.remove('ba-long');
    for(var i=0;i<T.length;i++){p.style.setProperty('--ba-base',T[i]+'pt'); if(p.scrollHeight<=p.clientHeight+1) return;}
    p.classList.add('ba-long');}
  fit(); if(document.fonts&&document.fonts.ready)document.fonts.ready.then(fit);
})();`;

export function buildBakingA4Document({ viewMode = 'category', largeItems = [], smallItems = [], printedAt = '' } = {}) {
  const modeLabel = viewMode === 'category' ? 'לפי קטגוריות' : 'מפורט למוצרים';
  return `<!DOCTYPE html>
<html lang="he" dir="rtl">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>אפיות</title>
<style>${BAKING_A4_CSS}</style></head>
<body>
<div class="ba-page">
  <header class="ba-head"><h1>אפיות</h1><span class="ba-meta">${esc(modeLabel)}${printedAt ? ` · ${esc(printedAt)}` : ''}</span></header>
  <div class="ba-ovens">
  ${ovenTableHTML(RECIPE_OVEN_TYPES.large, largeItems, viewMode)}
  ${ovenTableHTML(RECIPE_OVEN_TYPES.small, smallItems, viewMode)}
  </div>
</div>
<script>${FIT_SCRIPT}</script>
</body></html>`;
}
