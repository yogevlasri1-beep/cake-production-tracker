export const CATEGORY_COLORS = [
  'rgba(37, 99, 235, 0.88)',
  'rgba(14, 165, 233, 0.88)',
  'rgba(99, 102, 241, 0.88)',
  'rgba(6, 182, 212, 0.88)',
  'rgba(59, 130, 246, 0.88)',
  'rgba(79, 70, 229, 0.88)',
  'rgba(2, 132, 199, 0.88)',
  'rgba(56, 189, 248, 0.88)',
];

export const CATEGORY_COLOR_HEX = [
  '#2563eb', '#0ea5e9', '#6366f1', '#06b6d4',
  '#3b82f6', '#4f46e5', '#0284c7', '#38bdf8',
  '#ec4899', '#f97316', '#84cc16', '#a855f7',
];

export function defaultColorForIndex(index) {
  return CATEGORY_COLOR_HEX[Math.max(0, index) % CATEGORY_COLOR_HEX.length];
}

export function hexToRgba(hex, alpha = 0.88) {
  const h = String(hex || '').replace('#', '');
  if (h.length !== 6) return CATEGORY_COLORS[0];
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  if ([r, g, b].some((n) => Number.isNaN(n))) return CATEGORY_COLORS[0];
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function colorForCategory(index) {
  return CATEGORY_COLORS[index % CATEGORY_COLORS.length];
}

export function categoryChartColor(category, index) {
  const hex = category?.color;
  if (hex && /^#[0-9a-f]{6}$/i.test(hex)) return hexToRgba(hex);
  return colorForCategory(index);
}

let chartInstance = null;
let pieChartInstance = null;

/** צבע הכתב בגרפים לפי המראה שנבחר (בכהה הכתב האפור הרגיל לא נקרא) */
function applyChartLook(Chart, canvas) {
  const themed = document.documentElement.classList.contains('look-on');
  const css = themed ? getComputedStyle(canvas) : null;
  Chart.defaults.color = css?.getPropertyValue('--text-muted').trim() || '#666';
  return css?.getPropertyValue('--surface').trim() || '#ffffff';
}

async function loadChartJS() {
  if (window.Chart) return window.Chart;
  await new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'js/vendor/chart.umd.min.js';
    s.onload = resolve;
    s.onerror = () => reject(new Error('Chart.js failed'));
    document.head.appendChild(s);
  });
  return window.Chart;
}

const parseRgb = (text) => {
  const v = /^#/.test(text) ? [1, 3, 5].map((i) => parseInt(text.slice(i, i + 2), 16)) : (text.match(/[\d.]+/g) || []).slice(0, 3).map(Number);
  return v.length === 3 && v.every(Number.isFinite) ? v : [37, 99, 235];
};
const far = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const mix = (a, b, t) => a.map((n, i) => Math.round(n + (b[i] - n) * t));

/** צבע הקטגוריה, מותאם לגרף: לא נבלע ברקע, ושתי קטגוריות באותו צבע נבדלות זו מזו. */
export function chartColors(shown, categories, surface) {
  const bg = parseRgb(surface);
  const toward = bg[0] + bg[1] + bg[2] < 380 ? [255, 255, 255] : [0, 0, 0];
  const used = [];
  return new Map(shown.map((cat) => {
    let rgb = parseRgb(categoryChartColor(cat, categories.indexOf(cat)));
    for (let i = 0; i < 8 && (far(rgb, bg) < 130 || used.some((u) => far(u, rgb) < 45)); i += 1) rgb = mix(rgb, toward, 0.2);
    used.push(rgb);
    return [Number(cat.id), `rgb(${rgb.join(', ')})`];
  }));
}

/** עמודות: שבוע / חודש / שנה בערימה לפי קטגוריה, ויום בודד — עמודה אופקית לכל מוצר. מימין לשמאל, כמו הגרף הקטן למעלה. */
export async function drawProductionBars(canvas, model, { fmt, categories, onPick, stale = () => false }) {
  const Chart = await loadChartJS();
  if (!canvas?.isConnected || stale()) return;
  const surface = applyChartLook(Chart, canvas);
  chartInstance?.destroy();
  const shown = model.categories.map((c) => c.cat);
  const colors = chartColors(shown, categories, surface);
  const isDay = model.period === 'day';
  const datasets = isDay
    ? [{ data: model.rows.map((r) => r.value), backgroundColor: model.rows.map((r) => colors.get(r.categoryId)), borderRadius: 5, maxBarThickness: 24 }]
    : shown.map((cat) => ({ label: cat.name, data: model.slots.map((s) => s.byCategory[Number(cat.id)] || 0), backgroundColor: colors.get(Number(cat.id)), borderRadius: 2, maxBarThickness: 34 }));
  const grid = { color: 'rgba(127, 150, 180, 0.18)' };
  const valueAxis = { stacked: !isDay, beginAtZero: true, reverse: isDay, grid, border: { display: false }, ticks: { maxTicksLimit: 5, callback: (v) => fmt(v) } };
  const labelAxis = { stacked: !isDay, grid: { display: false }, ticks: { maxRotation: 0, autoSkipPadding: 6 } };
  chartInstance = new Chart(canvas, {
    type: 'bar',
    data: { labels: isDay ? model.rows.map((r) => r.label) : model.slots.map((s) => s.label), datasets },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: { duration: 350 },
      indexAxis: isDay ? 'y' : 'x',
      interaction: { mode: 'index', axis: isDay ? 'y' : 'x', intersect: false },
      onClick: (_e, items) => { const slot = !isDay && items.length ? model.slots[items[0].index] : null; if (slot && Object.keys(slot.byCategory).length) onPick?.(slot.drill); },
      scales: isDay
        ? { x: valueAxis, y: { ...labelAxis, position: 'right', ticks: { ...labelAxis.ticks, autoSkip: false } } }
        : { x: { ...labelAxis, reverse: true }, y: { ...valueAxis, position: 'right' } },
      plugins: {
        legend: { display: false },
        tooltip: {
          rtl: true,
          textDirection: 'rtl',
          filter: (item) => Number(item.raw) > 0,
          callbacks: { label: (ctx) => (isDay ? fmt(ctx.raw) : `${ctx.dataset.label}: ${fmt(ctx.raw)}`) },
        },
      },
    },
  });
}

/** חלוקה לקטגוריות של אותה תקופה. המקרא כאן משמש גם את העמודות. */
export async function drawCategoryPie(canvas, model, { fmt, categories, stale = () => false }) {
  const Chart = await loadChartJS();
  if (!canvas?.isConnected || stale()) return;
  const surface = applyChartLook(Chart, canvas);
  pieChartInstance?.destroy();
  const shown = model.categories.map((c) => c.cat);
  const colors = chartColors(shown, categories, surface);
  const sum = model.categories.reduce((s, c) => s + c.value, 0);
  const pct = (v) => { const n = (v / sum) * 100; return n < 1 ? 'פחות מ-1%' : `${Math.round(n)}%`; };
  pieChartInstance = new Chart(canvas, {
    type: 'doughnut',
    data: {
      labels: model.categories.map((c) => `${c.cat.name} · ${pct(c.value)}`),
      datasets: [{ data: model.categories.map((c) => c.value), backgroundColor: shown.map((c) => colors.get(Number(c.id))), borderWidth: 2, borderColor: surface }],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: { duration: 350 },
      cutout: '55%',
      plugins: {
        legend: { position: 'bottom', rtl: true, textDirection: 'rtl', labels: { boxWidth: 12, padding: 10, font: { size: 12 } } },
        tooltip: { rtl: true, textDirection: 'rtl', callbacks: { label: (ctx) => fmt(ctx.raw) } },
      },
    },
  });
}
