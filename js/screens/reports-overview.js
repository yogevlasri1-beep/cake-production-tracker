/**
 * עמדת דוחות — שלב א׳ (מגרסה 652): 📊 תמונת מצב · 🏆 רווחיות מוצרים · 📈 מגמה של 12 חודשים.
 * קריאה בלבד: לא כותב שום דבר לדאטה.
 */
import { getCategories, getProducts, getEntriesInRange } from '../db.js?v=653';
import { buildProductMap } from '../calc.js?v=653';
import { escapeHtml, formatMoney, formatDecimal, todayISO } from '../utils.js?v=653';
import { entriesWithLocalProducts } from '../sync/cloud-first.js?v=653';
import { printReportElement } from '../report-page-export.js?v=653';
import {
  OVERVIEW_PERIODS, overviewPeriodRange, entriesInRange, summarizePeriod, changePct,
  lastMonths, monthlyTrend, sortProfitRows, shortMonth, monthLabel,
} from '../report-overview.js?v=653';

const STATUS_LABELS = {
  low: 'רווח נמוך',
  suspect: 'עלות חשודה',
  loss: 'מפסיד',
  'missing-cost': 'חסרה עלות',
  'missing-price': 'חסר מחיר',
};

const SORTS = [
  { key: 'profit', label: 'רווח ₪' },
  { key: 'margin', label: '% רווח' },
  { key: 'value', label: 'שווי' },
  { key: 'qty', label: 'כמות' },
];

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
    period: container.dataset.ovPeriod || 'month',
    from: container.dataset.ovFrom || '',
    to: container.dataset.ovTo || '',
    sort: container.dataset.ovSort || 'profit',
    showAll: container.dataset.ovShowAll === '1',
    trendCat: container.dataset.ovTrendCat || '',
  };
}

function periodChipsHTML(state, range) {
  return `
    <div class="rov-periods" role="tablist" aria-label="תקופה">
      ${OVERVIEW_PERIODS.map((p) => `<button type="button" class="rov-chip${range.key === p.key ? ' active' : ''}" data-ov-period="${p.key}">${p.label}</button>`).join('')}
    </div>
    ${state.period === 'range' ? `
      <div class="rov-range">
        <label>מ־<input type="date" id="rov-from" value="${escapeHtml(state.from || range.from)}"></label>
        <label>עד <input type="date" id="rov-to" value="${escapeHtml(state.to || range.to)}"></label>
        <button type="button" class="btn btn-primary btn-sm" id="rov-range-apply">הצג</button>
      </div>` : ''}`;
}

function snapshotHTML(cur, prev, range) {
  const warn = [];
  if (cur.missingCost.length) {
    warn.push(`<li><strong>${cur.missingCost.length} מוצרים בלי עלות</strong> — נספרים בשווי אבל לא בעלות, אז הרווח האמיתי נמוך יותר: ${namesList(cur.missingCost)}</li>`);
  }
  if (cur.missingPrice.length) {
    warn.push(`<li><strong>${cur.missingPrice.length} מוצרים בלי מחיר ללקוח</strong> — לא נספרים בשווי: ${namesList(cur.missingPrice)}</li>`);
  }
  if (cur.losing.length) {
    warn.push(`<li><strong>${cur.losing.length} מוצרים מפסידים</strong> (העלות גבוהה מהמחיר): ${namesList(cur.losing)}</li>`);
  }
  if (cur.suspect.length) {
    warn.push(`<li><strong>${cur.suspect.length} מוצרים עם עלות נמוכה באופן חשוד</strong> — כנראה חסר משהו במתכון: ${namesList(cur.suspect)}</li>`);
  }
  if (!cur.rows.length) {
    return `<p class="rov-empty">אין ייצור בתקופה הזו (${escapeHtml(range.label)}).</p>`;
  }
  return `
    <div class="rov-stats">
      <div class="rov-stat">
        <div class="rov-stat-label">שווי ייצור</div>
        <div class="rov-stat-value">${money(cur.value)}</div>
        ${deltaHTML(cur.value, prev.value)}
      </div>
      <div class="rov-stat">
        <div class="rov-stat-label">עלות חומרים</div>
        <div class="rov-stat-value">${money(cur.cost)}</div>
        ${deltaHTML(cur.cost, prev.cost, { neutral: true })}
      </div>
      <div class="rov-stat rov-stat--profit">
        <div class="rov-stat-label">רווח גולמי</div>
        <div class="rov-stat-value ${cur.profit < 0 ? 'rov-neg' : 'rov-pos'}">${money(cur.profit)}</div>
        ${deltaHTML(cur.profit, prev.profit)}
      </div>
      <div class="rov-stat">
        <div class="rov-stat-label">% רווח</div>
        <div class="rov-stat-value">${pct(cur.marginPct)}</div>
        <span class="rov-delta rov-delta--none">${prev.marginPct != null ? `קודם ${pct(prev.marginPct)}` : '&nbsp;'}</span>
      </div>
    </div>
    <p class="rov-line">${formatDecimal(cur.qty)} יחידות · ${cur.rows.length} מוצרים${cur.top5Pct != null && cur.rows.length > 5 ? ` · <strong>5 המובילים = ${cur.top5Pct}% מהשווי</strong> (${namesList(cur.top5, 3)})` : ''}</p>
    <p class="rov-compare">השוואה ל: ${escapeHtml(range.prevLabel)}</p>
    ${warn.length ? `
      <div class="rov-warn">
        <div class="rov-warn-title">⚠️ חסר מידע — כדאי לתקן כדי שהמספרים יהיו מדויקים</div>
        <ul>${warn.join('')}</ul>
        <button type="button" class="btn btn-secondary btn-sm rov-no-print" id="rov-open-products">פתח מוצרים לתיקון</button>
      </div>` : '<p class="rov-ok">✓ לכל המוצרים בתקופה יש מחיר ועלות</p>'}`;
}

function rankingHTML(cur, state) {
  if (!cur.rows.length) return '<p class="rov-empty">אין ייצור בתקופה.</p>';
  const sorted = sortProfitRows(cur.rows, state.sort);
  const shown = state.showAll ? sorted : sorted.slice(0, 10);
  const maxProfit = Math.max(1, ...cur.rows.filter((r) => r.complete).map((r) => Math.abs(r.profit)));
  const rows = shown.map((r, i) => {
    const badge = STATUS_LABELS[r.status] ? `<span class="rov-badge rov-badge--${r.status}">${STATUS_LABELS[r.status]}</span>` : '';
    const width = r.complete ? Math.max(2, Math.round((Math.abs(r.profit) / maxProfit) * 100)) : 0;
    return `
      <li class="rov-rank rov-rank--${r.status}">
        <span class="rov-rank-num">${i + 1}</span>
        <div class="rov-rank-main">
          <div class="rov-rank-name">${escapeHtml(r.name)} ${badge}</div>
          <div class="rov-rank-meta">${formatDecimal(r.qty)} יח׳ · שווי ${money(r.value)}${r.cost > 0 ? ` · עלות ${money(r.cost)}` : ''}</div>
          ${r.complete ? `<div class="rov-bar"><span class="${r.profit < 0 ? 'rov-bar--neg' : ''}" style="width:${width}%"></span></div>` : ''}
        </div>
        <div class="rov-rank-profit">
          <strong class="${r.profit < 0 ? 'rov-neg' : ''}">${r.complete ? money(r.profit) : '—'}</strong>
          <span>${r.complete ? pct(r.marginPct) : ''}</span>
        </div>
      </li>`;
  }).join('');
  return `
    <div class="rov-sorts rov-no-print">
      <span>מיון:</span>
      ${SORTS.map((s) => `<button type="button" class="rov-chip rov-chip--sm${state.sort === s.key ? ' active' : ''}" data-ov-sort="${s.key}">${s.label}</button>`).join('')}
    </div>
    <ol class="rov-ranking">${rows}</ol>
    ${sorted.length > 10 ? `<button type="button" class="btn btn-secondary btn-sm rov-no-print" id="rov-show-all">${state.showAll ? 'הצג רק 10' : `הצג את כל ${sorted.length} המוצרים`}</button>` : ''}
    <p class="rov-hint">רווח גולמי = שווי ללקוח פחות עלות חומרי גלם, אריזה ועלויות נוספות שבכרטיס המוצר. בלי שכר, חשמל ושכירות.</p>`;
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
    const hc = (Math.min(t.cost, t.value) / max) * (H - 30);
    const y0 = H - 18;
    return `
      <g>
        <title>${monthLabel(t.month)}: שווי ${money(t.value)} · עלות ${money(t.cost)} · רווח ${money(t.profit)} (${pct(t.marginPct)})</title>
        <rect x="${x.toFixed(1)}" y="${(y0 - hv).toFixed(1)}" width="${w.toFixed(1)}" height="${hv.toFixed(1)}" class="rov-c-profit" rx="2"></rect>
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
    <div class="rov-legend"><span><i class="rov-c-cost-dot"></i>עלות</span><span><i class="rov-c-profit-dot"></i>רווח גולמי (הגובה כולו = שווי)</span></div>`;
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
      <p class="rov-line">ממוצע רווח גולמי לחודש: <strong>${money(avg)}</strong>${best ? ` · הכי טוב: ${monthLabel(best.month)} (${money(best.profit)})` : ''}${worst && worst !== best ? ` · הכי חלש: ${monthLabel(worst.month)} (${money(worst.profit)})` : ''}</p>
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
      <p class="rov-hint">⚠️ ליד חודש = מוצרים בלי עלות באותו חודש, ולכן האחוז שם גבוה מהאמת.</p>` : '<p class="rov-empty">אין ייצור ב-12 החודשים האחרונים בקטגוריה הזו.</p>'}`;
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
  const cur = summarizePeriod(entriesInRange(entries, range.from, range.to), productMap);
  const prev = summarizePeriod(entriesInRange(entries, range.prevFrom, range.prevTo), productMap);
  const trend = monthlyTrend(entries, productMap, months, { categoryId: state.trendCat || null });
  // רק קטגוריות שהיה בהן ייצור ב-12 החודשים
  const activeCatIds = new Set();
  for (const e of entriesInRange(entries, `${months[0]}-01`, today)) {
    const product = productMap.get(Number(e.productId)) || productMap.get(String(e.productId));
    if (product?.categoryId != null) activeCatIds.add(Number(product.categoryId));
  }
  const usedCats = categories
    .filter((c) => activeCatIds.has(Number(c.id)) || String(c.id) === state.trendCat)
    .sort((a, b) => String(a.name).localeCompare(String(b.name), 'he'));

  return `
    <div class="rov" id="rov-root">
      <div class="card rov-card rov-period-card rov-no-print">
        <div class="rov-head">
          <div class="card-title">📊 דוחות — ${escapeHtml(range.label)}</div>
          <button type="button" class="btn btn-secondary btn-sm" id="rov-print">🖨 PDF / הדפסה</button>
        </div>
        ${periodChipsHTML(state, range)}
      </div>
      <div id="rov-print-area">
        <div class="rov-print-title">דוח ייצור ורווחיות — ${escapeHtml(range.label)}</div>
        <div class="card rov-card">
          <div class="card-title">📊 תמונת מצב</div>
          ${snapshotHTML(cur, prev, range)}
        </div>
        <div class="card rov-card">
          <div class="card-title">🏆 רווחיות מוצרים</div>
          ${rankingHTML(cur, state)}
        </div>
        <div class="card rov-card">
          <div class="card-title">📈 מגמה — 12 חודשים</div>
          ${trendHTML(trend, usedCats, state)}
        </div>
      </div>
    </div>`;
}

export function bindReportsOverview(container, rerender) {
  const root = container.querySelector('#rov-root');
  if (!root) return;
  root.querySelectorAll('[data-ov-period]').forEach((btn) => btn.addEventListener('click', () => {
    container.dataset.ovPeriod = btn.dataset.ovPeriod;
    container.dataset.ovShowAll = '';
    rerender();
  }));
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
  root.querySelector('#rov-show-all')?.addEventListener('click', () => {
    container.dataset.ovShowAll = container.dataset.ovShowAll === '1' ? '' : '1';
    rerender();
  });
  root.querySelector('#rov-trend-cat')?.addEventListener('change', (e) => {
    container.dataset.ovTrendCat = e.target.value || '';
    rerender();
  });
  root.querySelector('#rov-print')?.addEventListener('click', () => {
    printReportElement(root.querySelector('#rov-print-area'));
  });
  root.querySelector('#rov-open-products')?.addEventListener('click', async () => {
    const { navigate } = await import('../app.js?v=653');
    navigate('products');
  });
}
