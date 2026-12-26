/**
 * עמדת דוחות: ארבעה מספרים, רווחיות מוצרים, ושורות סגורות לשאר (מגרסה 711 — צפוף).
 * קריאה בלבד: לא כותב שום דבר לדאטה.
 */
import { sortCategoriesByCatalog } from '../catalog-order.js?v=809';
import { db, getCategories, getProducts, getEntriesInRange } from '../db.js?v=809';
import { computeHomeMaterialUsage, getPlannedProduction } from '../kitchen-db.js?v=809';
import { findStaleOpenRuns } from '../calc.js?v=809';
import { listExpiryNotices } from '../process-materials.js?v=809';
import {
  buildProductMap, computeProductProfitability, productLineValue, productUnitCost, productHasCost,
} from '../calc.js?v=809';
import { escapeHtml, formatMoney, formatDecimal, todayISO, runDurationMs, formatDuration, weekStartISO } from '../utils.js?v=809';
import { entriesWithLocalProducts } from '../sync/cloud-first.js?v=809';
import { printReportElement } from '../report-page-export.js?v=809';
import { openActionsMenu } from '../modal.js?v=809';
import { canSeeExecReport, openExecReport } from './exec-report-ui.js?v=809';
import { bindTrueCost, canSeeTrueCost, renderTrueCostPart } from './true-cost-ui.js?v=809';
import { bindInsights, renderInsightsHTML } from './insights-ui.js?v=809';
import { bindSetupParts, openParts, setPartOpen, setupPartHTML } from './flow-setup.js?v=809';
import {
  OVERVIEW_PERIODS, overviewPeriodRange, entriesInRange, summarizePeriod, changePct,
  lastMonths, monthlyTrend, sortProfitRows, shortMonth, monthLabel,
  addDays, priceChangesInRange, monthlyPriceImpact, flowDurations, weekVsUsual, missingDataRows,
} from '../report-overview.js?v=809';

const STATUS_LABELS = {
  low: 'רווח נמוך',
  suspect: 'עלות חשודה',
  loss: 'מפסיד',
  'missing-cost': 'חסרה עלות',
  'missing-price': 'חסר מחיר',
};

const SORTS = { value: 'שווי', qty: 'כמות', profit: 'רווח ₪', margin: '%' };
const TOP_ROWS = 5;

function pct(n) {
  return n == null ? '—' : `${Number(n).toLocaleString('he-IL', { maximumFractionDigits: 1 })}%`;
}

function money(n) {
  return formatMoney(Math.round(Number(n) || 0));
}

function deltaHTML(cur, prev, { invert = false, neutral = false } = {}) {
  const d = changePct(cur, prev);
  if (d == null) return '<span class="rov-delta rov-delta--none">אין השוואה</span>';
  if (d === 0) return '<span class="rov-delta">ללא שינוי</span>';
  const up = d > 0;
  const good = invert ? !up : up;
  const tone = neutral ? 'rov-delta--none' : (good ? 'rov-delta--good' : 'rov-delta--bad');
  return `<span class="rov-delta ${tone}">${up ? '▲' : '▼'} ${Math.abs(d)}%</span>`;
}

function labelProducts(products, categories) {
  const names = new Map((categories || []).map((c) => [Number(c.id), c.name || '']));
  return (products || []).map((p) => ({ ...p, categoryName: names.get(Number(p.categoryId)) || p.categoryName || '' }));
}

function namesList(rows, max = 4) {
  const names = rows.map((r) => escapeHtml(r.name));
  return names.length > max ? `${names.slice(0, max).join(', ')} ועוד ${names.length - max}` : names.join(', ');
}

function stateOf(container) {
  return {
    view: container.dataset.ovView === 'insights' ? 'insights' : 'numbers',
    period: container.dataset.ovPeriod || 'month',
    from: container.dataset.ovFrom || '',
    to: container.dataset.ovTo || '',
    sort: container.dataset.ovSort || 'profit',
    filter: container.dataset.ovFilter || 'all',
    openId: Number(container.dataset.ovOpen) || 0,
    showAll: container.dataset.ovShowAll === '1',
    trendCat: container.dataset.ovTrendCat || '',
  };
}

/** בחירת תקופה אחת: היום, השבוע, 12 החודשים האחרונים (כל חודש בלחיצה אחת) או טווח */
function periodBarHTML(state, range, months) {
  const opt = (key, label) => `<option value="${key}"${range.key === key ? ' selected' : ''}>${escapeHtml(label)}</option>`;
  const past = [...months].reverse().slice(1);
  const view = (key, label) => `<button type="button" class="${state.view === key ? 'active' : ''}" data-ov-view="${key}" aria-pressed="${state.view === key}">${label}</button>`;
  return `
    <div class="ins-tabs rov-no-print">${view('numbers', 'מספרים')}${view('insights', 'תובנות')}</div>
    <div class="rov-top rov-no-print">
      <select id="rov-period" aria-label="תקופה">
        ${OVERVIEW_PERIODS.filter((p) => p.key !== 'range').map((p) => opt(p.key, p.key === 'month' ? monthLabel(months[months.length - 1]) : p.label)).join('')}
        ${past.map((m) => opt(m, monthLabel(m))).join('')}
        <option value="range"${state.period === 'range' ? ' selected' : ''}>${range.key === 'range' ? escapeHtml(range.label) : 'טווח תאריכים'}</option>
      </select>
      ${canSeeExecReport() ? '<button type="button" class="btn btn-secondary btn-sm" id="rov-exec">📄 דוח למנכ״ל</button>' : ''}
      <button type="button" class="run-icon-btn" id="rov-menu" aria-label="עוד פעולות">⋯</button>
    </div>
    ${state.period === 'range' ? `
      <div class="rov-range rov-no-print">
        <label>מ־<input type="date" id="rov-from" value="${escapeHtml(state.from || range.from)}"></label>
        <label>עד <input type="date" id="rov-to" value="${escapeHtml(state.to || range.to)}"></label>
        <button type="button" class="btn btn-primary btn-sm" id="rov-range-apply">הצג</button>
      </div>` : ''}`;
}

const productCount = (n) => (n === 1 ? 'מוצר אחד' : `${n} מוצרים`);

function snapshotHTML(cur, prev, range) {
  if (!cur.rows.length) return `<p class="rov-empty">אין ייצור בתקופה הזו (${escapeHtml(range.label)}).</p>`;
  const cell = (label, value, delta, cls = '') => `<div><span>${label}</span><strong class="${cls}">${value}</strong>${delta}</div>`;
  const notes = [];
  if (cur.missingPrice.length) notes.push(`<b>${productCount(cur.missingPrice.length)} בלי מחיר ללקוח:</b> ${namesList(cur.missingPrice)}`);
  if (cur.losing.length) notes.push(`<b>העלות גבוהה מהמחיר:</b> ${namesList(cur.losing)}`);
  if (cur.suspect.length) notes.push(`<b>עלות נמוכה מדי, כנראה חסר משהו במתכון:</b> ${namesList(cur.suspect)}`);
  return `
    <div class="rov-nums">
      ${cell('שווי ייצור', money(cur.value), deltaHTML(cur.value, prev.value))}
      ${cell('חומרים', money(cur.cost), deltaHTML(cur.cost, prev.cost, { neutral: true }))}
      ${cell('רווח', money(cur.profit), deltaHTML(cur.profit, prev.profit), cur.profit < 0 ? 'rov-neg' : 'rov-pos')}
      ${cell('% רווח', pct(cur.marginPct), `<span class="rov-delta rov-delta--none">${prev.marginPct != null ? `קודם ${pct(prev.marginPct)}` : ''}</span>`)}
    </div>
    <p class="rov-sub">${formatDecimal(cur.qty)} יח׳ · ${productCount(cur.rows.length)} · השוואה ל־${escapeHtml(range.prevLabel.replace(/^ה?(?=\d+ הימים)/, ''))}</p>
    ${cur.missingCost.length ? `
      <button type="button" class="rov-fix" data-ov-fix>
        <span>${productCount(cur.missingCost.length)} בלי עלות. ${money(cur.uncounted)} לא נכנסו לרווח</span><b class="rov-no-print">תקן</b>
      </button>` : ''}
    ${notes.map((n) => `<p class="rov-note">${n}</p>`).join('')}`;
}

/** «ליח׳: מחיר − עלות = רווח», לפי המחיר והעלות של היום */
function unitLineHTML(product) {
  const price = productLineValue(product, 1);
  const cost = productUnitCost(product);
  const unit = String(product.priceUnit || '').startsWith('kg') && product.priceUnit !== 'kg_units' ? 'לק״ג' : 'ליח׳';
  if (price > 0 && productHasCost(product)) {
    return `${unit}: <bdi>${formatMoney(price)}</bdi> − <bdi>${formatMoney(cost)}</bdi> = <bdi>${formatMoney(price - cost)}</bdi>`;
  }
  return `${unit}: <bdi>מחיר ${price > 0 ? formatMoney(price) : '?'}</bdi> · <bdi>עלות ${productHasCost(product) ? formatMoney(cost) : '?'}</bdi>`;
}

function detailHTML(r, extra) {
  const p = r.product;
  const months = Object.entries(extra.recent.get(r.productId) || {})
    .filter(([, m]) => m.value > 0 && r.complete)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([ym, m]) => `<bdi>${shortMonth(ym)} ${pct(Math.round(m.marginPct))}</bdi>`);
  const recipes = extra.recipes.get(r.productId) || [];
  return `
    <p><bdi>חומרי גלם ${formatMoney(Number(p.rawMaterialsCost) || 0)}</bdi> · <bdi>אריזה ${formatMoney(Number(p.packagingCost) || 0)}</bdi> · <bdi>נוספות ${formatMoney(Number(p.additionalCosts) || 0)}</bdi></p>
    ${months.length ? `<p class="rov-hint">אחוז רווח: ${months.join(' · ')}</p>` : ''}
    <div class="rov-detail-btns">
      <button type="button" class="btn btn-secondary btn-sm" data-ov-product="${r.productId}">פתח מוצר</button>
      ${recipes.map((x) => `<button type="button" class="btn btn-secondary btn-sm" data-ov-recipe="${x.id}">מתכון: ${escapeHtml(x.name)}</button>`).join('')}
    </div>`;
}

function rankingHTML(cur, state, extra) {
  const bad = cur.rows.filter((r) => r.status === 'loss' || r.status === 'low');
  const missing = missingDataRows(cur.rows, extra.products);
  if (!cur.rows.length && !missing.length) return '<p class="rov-empty">אין ייצור בתקופה.</p>';
  const filter = (state.filter === 'bad' && bad.length) || (state.filter === 'missing' && missing.length) ? state.filter : 'all';
  const sorted = filter === 'missing' ? missing : sortProfitRows(filter === 'bad' ? bad : cur.rows, state.sort);
  const limited = filter === 'all' && !state.showAll;
  const shown = limited ? sorted.slice(0, TOP_ROWS) : sorted;
  const chip = (key, label) => `<button type="button" class="rov-chip${filter === key ? ' active' : ''}" data-ov-filter="${key}" aria-pressed="${filter === key}">${label}</button>`;
  const head = (key) => `<button type="button" class="rov-th${state.sort === key ? ' active' : ''}" data-ov-sort="${key}" aria-pressed="${state.sort === key}">${SORTS[key]}${state.sort === key ? ' ▾' : ''}</button>`;
  const rows = shown.map((r) => {
    const open = state.openId === r.productId;
    const badge = r.complete && STATUS_LABELS[r.status] ? ` <span class="rov-badge rov-badge--${r.status}">${STATUS_LABELS[r.status]}</span>` : '';
    const nums = r.complete
      ? `<td class="${r.profit < 0 ? 'rov-neg' : ''}"><strong>${money(r.profit)}</strong></td><td>${pct(r.marginPct == null ? null : Math.round(r.marginPct))}</td>`
      : `<td colspan="2">${STATUS_LABELS[r.status] ? `<span class="rov-badge rov-badge--${r.status}">${STATUS_LABELS[r.status]}</span>` : ''}</td>`;
    return `
      <tr class="rov-row${open ? ' is-open' : ''}" data-ov-row="${r.productId}">
        <td class="rov-cell-name"><button type="button" class="rov-row-btn" aria-expanded="${open}">${escapeHtml(r.name)}</button>${badge}<span class="stock-sub">${unitLineHTML(r.product)}</span><span class="stock-sub">${r.idle ? 'לא יוצר בתקופה' : `<bdi>שווי ${money(r.value)}</bdi>${r.cost > 0 ? ` <bdi class="rov-wide">· עלות ${money(r.cost)}</bdi>` : ''}`}</span></td>
        <td>${r.idle ? '—' : formatDecimal(r.qty)}</td>${nums}
      </tr>
      <tr class="rov-detail"${open ? '' : ' hidden'}><td colspan="4">${detailHTML(r, extra)}</td></tr>`;
  }).join('');
  return `
    ${bad.length || missing.length ? `
      <div class="rov-chips rov-no-print">
        ${chip('all', 'הכול')}
        ${bad.length ? chip('bad', `מפסידים / נמוך ${bad.length}`) : ''}
        ${missing.length ? chip('missing', `חסר נתון ${missing.length}`) : ''}
      </div>` : ''}
    ${shown.length ? `
    <table class="rov-rank-table">
      <colgroup><col><col class="rov-col-qty"><col class="rov-col-profit"><col class="rov-col-pct"></colgroup>
      <thead><tr><th>מוצר ${head('value')}</th><th>${head('qty')}</th><th>${head('profit')}</th><th>${head('margin')}</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>` : '<p class="rov-empty">אין ייצור בתקופה.</p>'}
    ${filter === 'all' && sorted.length > TOP_ROWS ? `<button type="button" class="rov-more rov-no-print" id="rov-show-all">${state.showAll ? `הצג רק ${TOP_ROWS}` : `הצג את כל ${sorted.length} המוצרים`}</button>` : ''}
    <p class="rov-hint">רווח על חומרי גלם, אריזה ועלויות נוספות. בלי שכר, חשמל ושכירות. «ליח׳» = המחיר והעלות של היום.</p>`;
}

/** לפירוט שנפתח בשורת מוצר: אחוז רווח ב-3 החודשים האחרונים, והמתכונים של המוצר */
async function loadRowExtra(entries, productMap, months, today) {
  const recentRows = computeProductProfitability(entriesInRange(entries, `${months.slice(-3)[0]}-01`, today), productMap).rows;
  const recipes = new Map();
  try {
    const [comps, all] = await Promise.all([db.productRecipeComponents.toArray(), db.recipes.toArray()]);
    const byId = new Map(all.map((x) => [Number(x.id), x]));
    for (const c of comps) {
      const recipe = byId.get(Number(c.recipeId));
      if (!recipe) continue;
      const list = recipes.get(Number(c.productId)) || [];
      if (!list.some((x) => x.id === recipe.id)) list.push(recipe);
      recipes.set(Number(c.productId), list);
    }
  } catch (err) {
    console.warn('row recipes', err);
  }
  return { recent: new Map(recentRows.map((r) => [r.productId, r.months])), recipes };
}

function trendChartHTML(trend) {
  const W = 340;
  const H = 150;
  const pad = 18;
  const n = trend.length;
  const max = Math.max(1, ...trend.map((t) => t.value));
  const bw = (W - pad) / n;
  const bars = trend.map((t, i) => {
    const x = pad + i * bw + 2;
    const w = Math.max(4, bw - 4);
    const hv = (t.value / max) * (H - 30);
    const hk = ((t.value - t.uncounted) / max) * (H - 30);
    const hc = (Math.min(t.cost, t.value - t.uncounted) / max) * (H - 30);
    const y0 = H - 18;
    return `
      <g>
        <title>${monthLabel(t.month)}: שווי ${money(t.value)} · עלות ${money(t.cost)} · רווח ${money(t.profit)} (${pct(t.marginPct)})</title>
        <rect x="${x.toFixed(1)}" y="${(y0 - hv).toFixed(1)}" width="${w.toFixed(1)}" height="${hv.toFixed(1)}" class="rov-c-miss" rx="2"></rect>
        <rect x="${x.toFixed(1)}" y="${(y0 - hk).toFixed(1)}" width="${w.toFixed(1)}" height="${hk.toFixed(1)}" class="rov-c-profit" rx="2"></rect>
        <rect x="${x.toFixed(1)}" y="${(y0 - hc).toFixed(1)}" width="${w.toFixed(1)}" height="${hc.toFixed(1)}" class="rov-c-cost" rx="2"></rect>
        <text x="${(x + w / 2).toFixed(1)}" y="${H - 5}" class="rov-c-label" text-anchor="middle">${shortMonth(t.month).slice(0, 2)}</text>
      </g>`;
  }).join('');
  return `
    <svg class="rov-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="שווי ועלות לפי חודש" direction="ltr">
      <text x="2" y="12" class="rov-c-label">${money(max)}</text>
      <line x1="${pad}" y1="${H - 18}" x2="${W}" y2="${H - 18}" class="rov-c-axis"></line>
      ${bars}
    </svg>
    <div class="rov-legend"><span><i class="rov-c-cost-dot"></i>עלות</span><span><i class="rov-c-profit-dot"></i>רווח</span><span><i class="rov-c-miss-dot"></i>בלי עלות, לא נכנס לרווח</span></div>`;
}

function trendHTML(trend, categories, state) {
  const active = trend.filter((t) => t.value > 0);
  const best = active.length ? active.reduce((a, b) => (b.profit > a.profit ? b : a)) : null;
  const worst = active.length ? active.reduce((a, b) => (b.profit < a.profit ? b : a)) : null;
  const avg = active.length ? active.reduce((s, t) => s + t.profit, 0) / active.length : 0;
  return `
    <div class="rov-trend-filter rov-no-print">
      <label for="rov-trend-cat">קטגוריה</label>
      <select id="rov-trend-cat">
        <option value="">כל הייצור</option>
        ${categories.map((c) => `<option value="${c.id}"${String(c.id) === state.trendCat ? ' selected' : ''}>${escapeHtml(c.name)}</option>`).join('')}
      </select>
    </div>
    ${active.length ? `
      ${trendChartHTML(trend)}
      <p class="rov-line">ממוצע רווח לחודש: <strong>${money(avg)}</strong>${best ? ` · הכי טוב: ${monthLabel(best.month)} (${money(best.profit)})` : ''}${worst && worst !== best ? ` · הכי חלש: ${monthLabel(worst.month)} (${money(worst.profit)})` : ''}</p>
      <div class="report-table-wrap">
        <table class="report-table rov-table">
          <thead><tr><th>חודש</th><th>שווי</th><th>רווח</th><th>%</th></tr></thead>
          <tbody>
            ${[...trend].reverse().map((t) => `
              <tr${t.value > 0 ? '' : ' class="rov-row-empty"'}>
                <td>${shortMonth(t.month)}</td>
                <td>${t.value > 0 ? money(t.value) : '—'}</td>
                <td class="${t.profit < 0 ? 'rov-neg' : ''}">${t.value > 0 ? money(t.profit) : '—'}</td>
                <td>${t.value > 0 ? pct(t.marginPct) : '—'}${t.missingCost ? `<span class="rov-miss" title="מוצרים בלי עלות">⚠️${t.missingCost}</span>` : ''}</td>
              </tr>`).join('')}
          </tbody>
        </table>
      </div>
      <p class="rov-hint">⚠️ ליד חודש = כמה מוצרים בלי עלות היו בו. הם לא נכנסו לרווח ולאחוז.</p>` : '<p class="rov-empty">אין ייצור ב-12 החודשים האחרונים בקטגוריה הזו.</p>'}`;
}

/* ───────────── שלב ב׳ ───────────── */

function shortDay(iso) {
  const [, m, d] = String(iso).split('-').map(Number);
  return m && d ? `${d}.${m}` : String(iso);
}

async function loadPriceReport(range, today) {
  const to = range.to > today ? today : range.to;
  const windowFrom = [range.from, addDays(to, -89)].sort()[0];
  const [history, materials, recipeIngs, recipes, comps, products] = await Promise.all([
    db.rawMaterialPriceHistory.toArray(),
    db.rawMaterials.toArray(),
    db.recipeIngredients.toArray(),
    db.recipes.toArray(),
    db.productRecipeComponents ? db.productRecipeComponents.toArray() : [],
    db.products.toArray(),
  ]);
  const { changes, suspicious } = priceChangesInRange(history, materials, windowFrom, to);
  let usage = new Map();
  if (changes.length) {
    try {
      const u = await computeHomeMaterialUsage({ from: addDays(to, -29), to });
      usage = new Map((u.items || [])
        .filter((i) => i.rawMaterialId && i.unitKind === 'kg')
        .map((i) => [Number(i.rawMaterialId), Number(i.totalQty) || 0]));
    } catch (err) {
      console.warn('material usage', err);
    }
  }
  const recipeName = new Map(recipes.map((r) => [Number(r.id), r.name]));
  const productName = new Map(products.map((p) => [Number(p.id), p.name]));
  for (const c of changes) {
    const recipeIds = [...new Set(recipeIngs.filter((i) => Number(i.rawMaterialId) === c.rawMaterialId).map((i) => Number(i.recipeId)))];
    c.recipes = recipeIds.map((id) => recipeName.get(id)).filter(Boolean);
    c.products = [...new Set(comps.filter((x) => recipeIds.includes(Number(x.recipeId))).map((x) => productName.get(Number(x.productId))).filter(Boolean))];
    c.usageKg = usage.get(c.rawMaterialId) || 0;
    c.impact = monthlyPriceImpact(c, c.usageKg);
  }
  changes.sort((a, b) => Math.abs(b.impact || 0) - Math.abs(a.impact || 0) || Math.abs(b.changePct) - Math.abs(a.changePct));
  return { changes, suspicious, windowFrom, to, extended: windowFrom < range.from };
}

function suspiciousHTML(list) {
  if (!list?.length) return '';
  return `
    <div class="rov-warn">
      <div class="rov-warn-title">🔎 מחירים לא הגיוניים — כדאי לבדוק (לא נספרו)</div>
      <ul>${list.slice(0, 6).map((x) => `<li><strong>${escapeHtml(x.name)}</strong>: ${x.prices.map((p) => `${money2(p.price)} (${shortDay(p.date)})`).join(', ')}</li>`).join('')}</ul>
      <p class="rov-hint" style="margin:0">קפיצה חדה מול המחיר הקודם — כנראה מחיר של כמה שקים, יחידה אחרת או טעות בסריקה. מתקנים במחסן ← החומר ← היסטוריית מחירים.</p>
    </div>`;
}

function money2(n) {
  return formatMoney(Math.round((Number(n) || 0) * 100) / 100);
}

function priceReportHTML(data) {
  const { changes } = data;
  const header = `<p class="rov-compare">מ־${shortDay(data.windowFrom)} עד ${shortDay(data.to)}${data.extended ? ' (תמיד לפחות 3 חודשים אחורה)' : ''} · ההשפעה לפי מה שנצרך ב-30 הימים האחרונים</p>`;
  if (!changes.length) return `${header}<p class="rov-empty">לא השתנו מחירים בתקופה. מחירים מתעדכנים מסריקת חשבוניות ומהמחסן.</p>${suspiciousHTML(data.suspicious)}`;
  const ups = changes.filter((c) => c.changePct > 0);
  const totalImpact = changes.reduce((sum, c) => sum + (c.impact || 0), 0);
  const rows = changes.slice(0, 15).map((c) => {
    const up = c.changePct > 0;
    const affects = c.products.length ? c.products : c.recipes;
    return `
      <li class="rov-price">
        <div class="rov-price-main">
          <div class="rov-rank-name">${escapeHtml(c.name)} <span class="rov-badge ${up ? 'rov-badge--loss' : 'rov-badge--good'}">${up ? '▲' : '▼'} ${Math.abs(c.changePct)}%</span></div>
          <div class="rov-rank-meta">${money2(c.oldPrice)} ← ${money2(c.newPrice)}${c.perKg ? ' לק״ג' : ''} (${shortDay(c.oldDate)} ← ${shortDay(c.newDate)})${c.usageKg ? ` · נצרך ${formatDecimal(Math.round(c.usageKg))} ק״ג בחודש` : ''}</div>
          ${affects.length ? `<div class="rov-rank-meta">משפיע על: ${affects.slice(0, 3).map(escapeHtml).join(', ')}${affects.length > 3 ? ` ועוד ${affects.length - 3}` : ''}</div>` : ''}
        </div>
        <div class="rov-rank-profit">
          ${c.impact != null ? `<strong class="${c.impact > 0 ? 'rov-neg' : 'rov-pos'}">${c.impact > 0 ? '+' : '−'}${money(Math.abs(c.impact))}</strong><span>לחודש</span>` : '<span>—</span>'}
        </div>
      </li>`;
  }).join('');
  return `
    ${header}
    <p class="rov-line">${changes.length} חומרים שינו מחיר · ${ups.length} התייקרו${Math.round(totalImpact) ? ` · השפעה כוללת לפי הצריכה: <strong class="${totalImpact > 0 ? 'rov-neg' : 'rov-pos'}">${totalImpact > 0 ? '+' : '−'}${money(Math.abs(totalImpact))} בחודש</strong>` : ''}</p>
    <ol class="rov-ranking">${rows}</ol>
    ${changes.length > 15 ? `<p class="rov-hint">מוצגים 15 מתוך ${changes.length}.</p>` : ''}
    ${suspiciousHTML(data.suspicious)}
    <p class="rov-hint">המחירים מושווים לק״ג (מחיר שק מחולק במשקל השק). כדי שהעלות של המוצרים תתעדכן, פותחים את המוצר ← «סנכרן עלות».</p>`;
}

async function loadFlowsReport(range, today) {
  const runs = await db.productionRuns.toArray();
  const to = range.to > today ? today : range.to;
  const durations = flowDurations(runs, range.from, to, runDurationMs);
  const stale = findStaleOpenRuns(runs);
  let expiry = [];
  try { expiry = await listExpiryNotices(today); } catch { /* */ }
  return { durations, stale, expiry };
}

function flowsReportHTML(data) {
  const { durations, stale, expiry } = data;
  const staleHTML = stale.length ? `
    <div class="rov-warn">
      <div class="rov-warn-title">⏳ ${stale.length} אצוות פתוחות יותר מדי זמן</div>
      <ul>${stale.slice(0, 8).map((s) => `<li><strong>${escapeHtml(s.run.flowName || 'תזרים')}</strong> · ${escapeHtml(s.run.processBatchCode || s.run.batchNumber || '')} · פתוחה ${s.days} ימים${s.isProcess ? ' (חומר בלי משקל)' : ''}</li>`).join('')}</ul>
      <p class="rov-hint" style="margin:0">אם הן כבר הסתיימו — סוגרים אותן בתזרים, אחרת הזמנים והעלויות לא מדויקים.</p>
    </div>` : '<p class="rov-ok">✓ אין אצוות שנשכחו פתוחות</p>';
  const expiryHTML = expiry.length ? `
    <div class="rov-warn rov-warn--cold">
      <div class="rov-warn-title">🧊 חומרים במקרר שעומדים לפוג</div>
      <ul>${expiry.slice(0, 6).map((n) => `<li><strong>${escapeHtml(n.name)}</strong> ${escapeHtml(n.code || '')} · ${n.status === 'expired' ? 'פג תוקף' : n.status === 'today' ? 'תוקף היום' : 'תוקף מחר'}${n.remainingKg != null ? ` · נשאר ${formatDecimal(n.remainingKg)} ק״ג` : ''}</li>`).join('')}</ul>
    </div>` : '';
  const table = durations.length ? `
    <div class="report-table-wrap">
      <table class="report-table rov-table">
        <thead><tr><th>תזרים</th><th>אצוות</th><th>זמן רגיל</th><th>אחרונה</th></tr></thead>
        <tbody>${durations.map((d) => `
          <tr>
            <td class="rov-cell-name">${d.isProcess ? '🥣 ' : ''}${escapeHtml(d.name)}</td>
            <td>${d.count}</td>
            <td>${escapeHtml(formatDuration(d.usualMs))}</td>
            <td class="${d.slower ? 'rov-neg' : ''}">${escapeHtml(formatDuration(d.lastMs))}${d.slower ? ' 🐢' : ''}</td>
          </tr>`).join('')}</tbody>
      </table>
    </div>
    <p class="rov-hint">«זמן רגיל» = האמצע של כל האצוות בתקופה (אצווה שנשכחה פתוחה לא מקלקלת אותו). 🐢 = האחרונה איטית ביותר מ-30% מהרגיל.</p>`
    : '<p class="rov-empty">לא הסתיימו אצוות בתקופה.</p>';
  return `${staleHTML}${expiryHTML}${table}`;
}

async function loadWeekReport(entries, productMap, range, today) {
  const anchor = range.to > today ? today : range.to;
  const weekStart = weekStartISO(anchor);
  // קריאה בלבד — לא יוצרים תוכנית אם אין
  const { products } = await getPlannedProduction(weekStart, addDays(weekStart, 6));
  const items = [...products].map(([productId, plannedPortions]) => ({ productId, plannedPortions }));
  return weekVsUsual(entries, productMap, weekStart, anchor, items);
}

const WEEK_FLAGS = {
  'plan-ok': ['✓ עמד בתוכנית', 'good'],
  'plan-short': ['מתחת לתוכנית', 'low'],
  missing: ['לא יוצר השבוע', 'loss'],
  up: ['▲ יותר מהרגיל', 'good'],
  down: ['▼ פחות מהרגיל', 'low'],
};

function weekReportHTML(data) {
  const { rows } = data;
  const head = `<p class="rov-compare">שבוע ${shortDay(data.weekStart)} עד ${shortDay(addDays(data.weekStart, 6))}${data.fullWeek ? '' : ` · עד ${shortDay(data.end)} (באמצע השבוע משווים למה שצפוי עד עכשיו)`} · «רגיל» = ממוצע 8 השבועות הקודמים</p>`;
  const planNote = data.hasPlan ? '' : '<p class="rov-hint">💡 לא נרשמה תוכנית לשבוע הזה. לוחצים «✨ הצע תוכנית» ב«מנהל ← תוכנית שבועית», ותופיע כאן גם עמודת תוכנית.</p>';
  if (!rows.length) return `${head}<p class="rov-empty">אין ייצור השבוע וגם לא ב-8 השבועות הקודמים.</p>${planNote}`;
  const flagged = rows.filter((r) => r.flag && r.flag !== 'plan-ok');
  return `
    ${head}
    ${flagged.length ? `<p class="rov-line">${flagged.length} מוצרים שונים מהרגיל${rows.some((r) => r.flag === 'missing') ? ` · <strong class="rov-neg">${rows.filter((r) => r.flag === 'missing').length} מוצרים קבועים עוד לא יוצרו</strong>` : ''}</p>` : '<p class="rov-ok">✓ השבוע דומה לרגיל</p>'}
    <div class="report-table-wrap">
      <table class="report-table rov-table">
        <thead><tr><th>מוצר</th>${data.hasPlan ? '<th>תוכנית</th>' : ''}<th>השבוע</th><th>רגיל</th><th></th></tr></thead>
        <tbody>${rows.slice(0, 25).map((r) => {
    const f = WEEK_FLAGS[r.flag];
    return `
          <tr>
            <td class="rov-cell-name">${escapeHtml(r.name)}</td>
            ${data.hasPlan ? `<td>${r.plan ? formatDecimal(r.plan) : '—'}</td>` : ''}
            <td><strong>${formatDecimal(r.week)}</strong></td>
            <td>${r.usual ? formatDecimal(r.usual) : '—'}</td>
            <td>${f ? `<span class="rov-badge rov-badge--${f[1]}">${f[0]}</span>` : ''}</td>
          </tr>`;
  }).join('')}</tbody>
      </table>
    </div>
    ${rows.length > 25 ? `<p class="rov-hint">מוצגים 25 מתוך ${rows.length}.</p>` : ''}
    ${planNote}`;
}

/** «רווחיות מוצרים» פתוח בהתחלה; אם סגרו אותו — נשאר סגור */
const PROFIT_CLOSED = 'rov-profit:closed';

/* הערך הקצר שרואים בשורה הסגורה */
function trendValue(trend) {
  const prev = trend[trend.length - 2];
  return prev?.value > 0 ? `${monthLabel(prev.month).split(' ')[0]}: רווח ${money(prev.profit)}` : '';
}

function priceValue(data) {
  if (!data) return 'לא נטען';
  const up = data.changes.filter((c) => c.changePct > 0).length;
  const down = data.changes.length - up;
  return [up ? `${up} התייקרו` : '', down ? `${down} הוזלו` : ''].filter(Boolean).join(' · ') || 'אין שינוי';
}

function flowsValue(data) {
  if (!data) return 'לא נטען';
  const { stale, expiry, durations } = data;
  return [stale.length ? `${stale.length} פתוחות מדי` : '', expiry.length ? `${expiry.length} עומדים לפוג` : ''].filter(Boolean).join(' · ')
    || (durations.length ? `${durations.length} תזרימים` : 'אין אצוות');
}

function weekValue(data) {
  if (!data) return 'לא נטען';
  const n = data.rows.filter((r) => r.flag && r.flag !== 'plan-ok').length;
  return n ? `${n} שונים מהרגיל` : 'כרגיל';
}

export async function renderReportsOverviewHTML(container) {
  const state = stateOf(container);
  const today = todayISO();
  const range = overviewPeriodRange(state.period, today, { from: state.from, to: state.to });
  const months = lastMonths(today.slice(0, 7), 12);
  const earliest = [range.prevFrom, `${months[0]}-01`].sort()[0];
  const [categories, products, rawEntries] = await Promise.all([
    // כל המוצרים, גם לא פעילים — אחרת ייצור ישן של מוצר שהושבת נעלם מהדוח
    getCategories(), getProducts(), getEntriesInRange(earliest, today),
  ]);
  const labeled = labelProducts(products, categories);
  const productMap = buildProductMap(labeled);
  const entries = entriesWithLocalProducts(rawEntries, labeled);
  if (state.view === 'insights') {
    return `
    <div class="rov" id="rov-root">
      ${periodBarHTML(state, range, months)}
      <div id="rov-print-area">
        <div class="rov-print-title">תובנות: ${escapeHtml(range.label)}</div>
        ${await renderInsightsHTML({ entries, productMap, range, months, today })}
      </div>
    </div>`;
  }
  const cur = summarizePeriod(entriesInRange(entries, range.from, range.to), productMap);
  const prev = summarizePeriod(entriesInRange(entries, range.prevFrom, range.prevTo), productMap);
  const trend = monthlyTrend(entries, productMap, months, { categoryId: state.trendCat || null });
  const safe = (promise, label) => promise.catch((err) => {
    console.warn(label, err);
    return null;
  });
  const [priceData, flowsData, weekData] = await Promise.all([
    safe(loadPriceReport(range, today), 'price report'),
    safe(loadFlowsReport(range, today), 'flows report'),
    safe(loadWeekReport(entries, productMap, range, today), 'week report'),
  ]);
  const failed = '<p class="rov-empty">הדוח לא נטען. נסה לרענן.</p>';
  const extra = { ...(await loadRowExtra(entries, productMap, months, today)), products: labeled };
  // רק קטגוריות שהיה בהן ייצור ב-12 החודשים
  const activeCatIds = new Set();
  for (const e of entriesInRange(entries, `${months[0]}-01`, today)) {
    const product = productMap.get(Number(e.productId)) || productMap.get(String(e.productId));
    if (product?.categoryId != null) activeCatIds.add(Number(product.categoryId));
  }
  const usedCats = sortCategoriesByCatalog(categories
    .filter((c) => activeCatIds.has(Number(c.id)) || String(c.id) === state.trendCat));

  const trueCost = canSeeTrueCost() ? await safe(renderTrueCostPart({ entries, products: labeled, today }), 'true cost') : '';

  return `
    <div class="rov" id="rov-root">
      ${periodBarHTML(state, range, months)}
      <div id="rov-print-area">
        <div class="rov-print-title">דוח ייצור ורווחיות — ${escapeHtml(range.label)}</div>
        ${snapshotHTML(cur, prev, range)}
        <div class="run-secs rov-secs">
          ${setupPartHTML('rov-profit', 'רווחיות מוצרים', String(cur.rows.length), rankingHTML(cur, state, extra), { open: !openParts().has(PROFIT_CLOSED) })}
          ${setupPartHTML('rov-trend', '12 חודשים', trendValue(trend), trendHTML(trend, usedCats, state))}
          ${setupPartHTML('rov-price', 'מחירי חומרי גלם', priceValue(priceData), priceData ? priceReportHTML(priceData) : failed)}
          ${setupPartHTML('rov-flows', 'תזרימים וזמנים', flowsValue(flowsData), flowsData ? flowsReportHTML(flowsData) : failed, { warn: !!(flowsData?.stale.length || flowsData?.expiry.length) })}
          ${setupPartHTML('rov-week', 'השבוע מול הרגיל', weekValue(weekData), weekData ? weekReportHTML(weekData) : failed)}
          ${trueCost ?? setupPartHTML('rov-truecost', 'עלות אמיתית ומחיר', 'לא נטען', failed)}
        </div>
      </div>
    </div>`;
}

export function bindReportsOverview(container, rerender, { tools = [], onTool } = {}) {
  const root = container.querySelector('#rov-root');
  if (!root) return;
  bindSetupParts(root);
  bindInsights(root, rerender);
  bindTrueCost(root);
  root.querySelectorAll('[data-ov-view]').forEach((btn) => btn.addEventListener('click', () => {
    if (btn.classList.contains('active')) return;
    container.dataset.ovView = btn.dataset.ovView;
    rerender();
  }));
  root.querySelector('[data-part="rov-profit"]')?.addEventListener('toggle', (e) => setPartOpen(PROFIT_CLOSED, !e.target.open));
  root.querySelector('#rov-period')?.addEventListener('change', (e) => {
    container.dataset.ovPeriod = e.target.value;
    container.dataset.ovShowAll = '';
    rerender();
  });
  root.querySelector('#rov-exec')?.addEventListener('click', () => openExecReport());
  root.querySelector('#rov-menu')?.addEventListener('click', () => {
    openActionsMenu('דוחות', [['print', '🖨 הדפסה / PDF'], ...tools], async (act) => {
      if (act !== 'print') {
        onTool?.(act);
        return;
      }
      // מדפיסים הכול: כל המוצרים וכל השורות פתוחות, גם אם במסך הן סגורות
      if (container.dataset.ovView !== 'insights' && (container.dataset.ovShowAll !== '1' || container.dataset.ovFilter !== 'all')) {
        container.dataset.ovShowAll = '1';
        container.dataset.ovFilter = 'all';
        await rerender();
      }
      const page = container.querySelector('#rov-print-area')?.cloneNode(true);
      // נתוני שכר והוצאות לא נכנסים להדפסה הכללית
      page?.querySelector('[data-part="rov-truecost"]')?.remove();
      page?.querySelectorAll('details').forEach((d) => d.setAttribute('open', ''));
      printReportElement(page);
    });
  });
  root.querySelector('#rov-range-apply')?.addEventListener('click', () => {
    const from = root.querySelector('#rov-from')?.value || '';
    const to = root.querySelector('#rov-to')?.value || '';
    if (!from || !to || from > to) {
      root.querySelector('#rov-to')?.focus();
      return;
    }
    container.dataset.ovFrom = from;
    container.dataset.ovTo = to;
    rerender();
  });
  root.querySelectorAll('[data-ov-sort]').forEach((btn) => btn.addEventListener('click', () => {
    container.dataset.ovSort = btn.dataset.ovSort;
    rerender();
  }));
  root.querySelectorAll('[data-ov-filter]').forEach((btn) => btn.addEventListener('click', () => {
    container.dataset.ovFilter = btn.dataset.ovFilter;
    container.dataset.ovOpen = '';
    rerender();
  }));
  // פתיחת פירוט של מוצר: בלי לבנות מחדש את כל הדוח
  root.querySelectorAll('[data-ov-row]').forEach((row) => row.addEventListener('click', () => {
    const open = !row.classList.contains('is-open');
    root.querySelectorAll('[data-ov-row]').forEach((r) => {
      const on = open && r === row;
      r.classList.toggle('is-open', on);
      r.nextElementSibling.hidden = !on;
      r.querySelector('.rov-row-btn').setAttribute('aria-expanded', String(on));
    });
    container.dataset.ovOpen = open ? row.dataset.ovRow : '';
  }));
  root.querySelectorAll('[data-ov-product]').forEach((btn) => btn.addEventListener('click', async () => {
    // התיקון עצמו נעשה רק בכרטיס המוצר
    try { sessionStorage.setItem('yitzur-products-open', btn.dataset.ovProduct); } catch { /* ignore */ }
    const { navigate } = await import('../app.js?v=809');
    navigate('products');
  }));
  root.querySelectorAll('[data-ov-recipe]').forEach((btn) => btn.addEventListener('click', async () => {
    const { requestOpenRecipe } = await import('./recipes.js?v=809');
    const { navigateToWorkspace } = await import('../app.js?v=809');
    requestOpenRecipe(Number(btn.dataset.ovRecipe));
    await navigateToWorkspace('recipes', 'recipes');
  }));
  root.querySelector('#rov-show-all')?.addEventListener('click', () => {
    container.dataset.ovShowAll = container.dataset.ovShowAll === '1' ? '' : '1';
    rerender();
  });
  root.querySelector('#rov-trend-cat')?.addEventListener('change', (e) => {
    container.dataset.ovTrendCat = e.target.value || '';
    rerender();
  });
  root.querySelector('[data-ov-fix]')?.addEventListener('click', async () => {
    // עמדת מוצרים נפתחת ישר על «חסר נתון»
    try { sessionStorage.setItem('yitzur-products-filter', 'missing'); } catch { /* ignore */ }
    const { navigate } = await import('../app.js?v=809');
    navigate('products');
  });
}
