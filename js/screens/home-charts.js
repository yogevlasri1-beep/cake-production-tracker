/** «גרפים» במסך הבית: ייצור לפי יום / שבוע / חודש / שנה, ביחידות או בערך ללקוח. צפייה בלבד. */
import { getEntriesInRange } from '../db.js?v=797';
import { escapeHtml, formatDecimal } from '../utils.js?v=797';
import { drawProductionBars, drawCategoryPie } from '../chart.js?v=797';
import { buildChartModel, changePct, chartRange, chartTitle, shiftAnchor } from '../chart-data.js?v=797';

const PERIODS = [['day', 'יום'], ['week', 'שבוע'], ['month', 'חודש'], ['year', 'שנה']];
const PREV_LABEL = { day: 'יום הייצור הקודם', week: '7 הימים שלפני', month: 'אותם ימים בחודש הקודם', year: 'אותה תקופה אשתקד' };

export const formatChartValue = (n, metric) => {
  const text = (metric === 'value' ? Math.round(n) : Number(formatDecimal(n))).toLocaleString('he-IL');
  return metric === 'value' ? `₪${text}` : text;
};

export function homeChartsHTML(open) {
  const tab = (attr, [id, label]) => `<button type="button" class="tab" data-${attr}="${id}">${label}</button>`;
  return `
    <details class="card home-charts-collapse"${open ? ' open' : ''}>
      <summary class="home-charts-summary"><span class="home-charts-summary-title">גרפים</span></summary>
      <div class="home-charts-body">
        <div class="tabs" id="chart-tabs">${PERIODS.map((p) => tab('period', p)).join('')}</div>
        <div class="home-chart-nav">
          <button type="button" class="home-date-step" data-chart-step="-1" aria-label="התקופה הקודמת">‹</button>
          <strong id="chart-title"></strong>
          <button type="button" class="home-date-step" data-chart-step="1" aria-label="התקופה הבאה">›</button>
        </div>
        <div class="home-chart-top">
          <div><span id="chart-total" class="home-chart-total"></span><p id="chart-summary" class="home-chart-note"></p></div>
          <div class="tabs home-chart-metric" id="chart-metric">${[['qty', 'יחידות'], ['value', '₪']].map((m) => tab('metric', m)).join('')}</div>
        </div>
        <div id="chart-empty" class="home-chart-empty" hidden></div>
        <div id="chart-area">
          <div class="chart-wrap" id="chart-bars-wrap"><canvas id="production-chart"></canvas></div>
          <p class="home-chart-hint" id="chart-hint"></p>
          <div class="chart-wrap chart-wrap-pie"><canvas id="category-pie-chart"></canvas></div>
        </div>
      </div>
    </details>`;
}

/**
 * @param baseDate היום / סוף החודש שמוצג למעלה. כשהוא מתחלף, הגרף חוזר אליו.
 * @param defaultPeriod התקופה עד שבוחרים אחרת
 */
export function bindHomeCharts(container, { baseDate, defaultPeriod, today, productMap, categories, link, lastProductionDay }) {
  const root = container.querySelector('.home-charts-collapse');
  if (!root) return Promise.resolve();
  const state = container.dataset;
  if (state.chartBase !== baseDate) { state.chartBase = baseDate; state.chartAnchor = baseDate > today ? today : baseDate; }
  const $ = (sel) => root.querySelector(sel);
  let turn = 0;

  const paint = async () => {
    const mine = ++turn;
    const period = state.chartPeriod || defaultPeriod;
    const metric = state.chartMetric === 'value' ? 'value' : 'qty';
    const range = chartRange(period, state.chartAnchor, today);
    // ביום בודד משווים ליום הייצור הקודם; הוא גם היעד של הכפתור כשאין ייצור
    const lastDay = period === 'day' ? await lastProductionDay(range.from) : '';
    const prevRange = period === 'day' ? (lastDay ? { from: lastDay, to: lastDay } : null) : range.prev;
    const entries = link(await getEntriesInRange(prevRange ? prevRange.from : range.from, range.to));
    // לחיצה מהירה על לשונית אחרת בזמן הטעינה — רק האחרונה מציירת
    if (mine !== turn || !root.isConnected) return;
    const model = buildChartModel({ period, range, prevRange, entries, productMap, categories, metric });
    const fmt = (n) => formatChartValue(n, metric);

    root.querySelectorAll('[data-period]').forEach((b) => b.classList.toggle('active', b.dataset.period === period));
    root.querySelectorAll('[data-metric]').forEach((b) => b.classList.toggle('active', b.dataset.metric === metric));
    $('[data-chart-step="1"]').disabled = range.to >= today;
    $('#chart-title').textContent = chartTitle(period, range);
    $('#chart-total').textContent = `${fmt(model.total)}${metric === 'qty' ? ' יח׳' : ''}`;
    const change = model.total > 0 ? changePct(model.total, model.prevTotal) : null;
    $('#chart-summary').innerHTML = [
      change == null ? '' : `<b>${change > 0 ? '▲' : change < 0 ? '▼' : '='} ${Math.abs(change)}%</b> מול ${PREV_LABEL[period]} (${fmt(model.prevTotal)})`,
      period !== 'day' && model.days ? `${model.days} ימי ייצור · ממוצע ${fmt(Math.round(model.total / model.days))} ליום` : '',
    ].filter(Boolean).join('<br>');

    const empty = !(model.total > 0);
    $('#chart-area').hidden = empty;
    $('#chart-empty').hidden = !empty;
    if (empty) {
      $('#chart-empty').innerHTML = `<span>אין ייצור בתקופה הזו</span>${lastDay
        ? `<button type="button" class="btn btn-secondary btn-sm" data-chart-day="${escapeHtml(lastDay)}">ליום הייצור האחרון · ${Number(lastDay.slice(8))}.${Number(lastDay.slice(5, 7))}</button>` : ''}`;
      return;
    }
    $('#chart-hint').textContent = { week: 'לחיצה על עמודה פותחת את היום', month: 'לחיצה על עמודה פותחת את היום', year: 'לחיצה על עמודה פותחת את החודש' }[period] || '';
    $('#chart-bars-wrap').style.height = period === 'day' ? `${Math.max(90, model.rows.length * 34 + 34)}px` : '';
    const onPick = (drill) => { state.chartPeriod = drill.period; state.chartAnchor = drill.anchor > today ? today : drill.anchor; return paint(); };
    await drawProductionBars($('#production-chart'), model, { fmt, categories, onPick, stale: () => mine !== turn });
    await drawCategoryPie($('#category-pie-chart'), model, { fmt, categories, stale: () => mine !== turn });
  };
  const run = () => paint().catch((err) => {
    console.warn('home charts', err);
    $('#chart-area').hidden = true;
    $('#chart-empty').hidden = false;
    $('#chart-empty').textContent = 'הגרף לא נטען. נסה שוב.';
  });

  root.addEventListener('click', (e) => {
    const btn = e.target.closest('button');
    if (!btn) return;
    if (btn.dataset.period) state.chartPeriod = btn.dataset.period;
    else if (btn.dataset.metric) state.chartMetric = btn.dataset.metric;
    else if (btn.dataset.chartStep) state.chartAnchor = shiftAnchor(state.chartPeriod || defaultPeriod, state.chartAnchor, Number(btn.dataset.chartStep), today);
    else if (btn.dataset.chartDay) state.chartAnchor = btn.dataset.chartDay;
    else return;
    run();
  });
  // toggle נורה גם כשהכרטיס נבנה פתוח, ולכן זה גם הציור הראשון
  let painted = false;
  root.addEventListener('toggle', () => {
    state.homeChartsOpen = root.open ? '1' : '0';
    if (root.open && !painted) { painted = true; run(); }
  });
  if (root.open) { painted = true; return run(); }
  return Promise.resolve();
}
