/**
 * הנתונים של גרפי הייצור בבית: יום / שבוע / חודש / שנה.
 * חישוב טהור (בלי מסד ובלי מסך). הסכומים מגיעים מ-computeProductionTotals — אותו חישוב של המספרים
 * למעלה ושל הדוחות: פחת לא נספר כייצור, והערך לפי המחיר שהיה באותו יום.
 */
import { computeProductionTotals } from './calc.js?v=762';

const pad = (n) => String(n).padStart(2, '0');
const at = (iso) => new Date(`${iso}T12:00:00`);
const isoOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export function shiftIso(iso, days) { const d = at(iso); d.setDate(d.getDate() + days); return isoOf(d); }
const lastDay = (y, m) => new Date(y, m, 0).getDate();
const parts = (iso) => iso.split('-').map(Number);
const min = (a, b) => (a < b ? a : b);
/** אותו תאריך לפני n חודשים; 31 בחודש קצר → היום האחרון שלו */
function monthsBack(iso, n) {
  const [y, m, d] = parts(iso);
  const first = new Date(y, m - 1 - n, 1);
  const [yy, mm] = [first.getFullYear(), first.getMonth() + 1];
  return `${yy}-${pad(mm)}-${pad(Math.min(d, lastDay(yy, mm)))}`;
}

/** טווח התקופה, והטווח להשוואה: אותו מספר ימים בתקופה הקודמת (חודש חלקי מול אותם ימים). */
export function chartRange(period, anchor, today) {
  const [y, m] = parts(anchor);
  if (period === 'day') return { from: anchor, to: anchor, prev: null };
  if (period === 'week') {
    const from = shiftIso(anchor, -6);
    return { from, to: anchor, prev: { from: shiftIso(from, -7), to: shiftIso(anchor, -7) } };
  }
  const from = period === 'month' ? `${y}-${pad(m)}-01` : `${y}-01-01`;
  const end = period === 'month' ? `${y}-${pad(m)}-${pad(lastDay(y, m))}` : `${y}-12-31`;
  const to = min(end, today) < from ? end : min(end, today);
  const back = period === 'month' ? 1 : 12;
  const prevFrom = monthsBack(from, back);
  const [py, pm] = parts(prevFrom);
  const prevEnd = period === 'month' ? `${py}-${pad(pm)}-${pad(lastDay(py, pm))}` : `${py}-12-31`;
  return { from, to, prev: { from: prevFrom, to: to === end ? prevEnd : monthsBack(to, back) } };
}

/** תאריך העוגן אחרי לחיצה על חץ */
export function shiftAnchor(period, anchor, step, today) {
  if (period === 'day') return min(shiftIso(anchor, step), today);
  if (period === 'week') return min(shiftIso(anchor, step * 7), today);
  const [y, m] = parts(anchor);
  const d = new Date(y, m - 1 + step * (period === 'month' ? 1 : 12), 1);
  return min(`${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(lastDay(d.getFullYear(), d.getMonth() + 1))}`, today);
}

export function chartTitle(period, { from, to }) {
  const [y] = parts(from);
  const dm = (iso) => `${Number(iso.slice(8))}.${Number(iso.slice(5, 7))}`;
  if (period === 'day') return at(from).toLocaleDateString('he-IL', { weekday: 'long', day: 'numeric', month: 'long' });
  if (period === 'week') return `${dm(from)} – ${dm(to)}`;
  if (period === 'month') return at(from).toLocaleDateString('he-IL', { month: 'long', year: 'numeric' });
  return String(y);
}

function slotsFor(period, { from, to }) {
  const [y] = parts(from);
  if (period === 'year') {
    return Array.from({ length: 12 }, (_, i) => ({
      key: `${y}-${pad(i + 1)}`, label: new Date(y, i, 1).toLocaleDateString('he-IL', { month: 'short' }).replace('׳', ''),
      drill: { period: 'month', anchor: `${y}-${pad(i + 1)}-${pad(lastDay(y, i + 1))}` },
    }));
  }
  const out = [];
  for (let d = from; d <= to; d = shiftIso(d, 1)) {
    out.push({
      key: d,
      label: period === 'week' ? [at(d).toLocaleDateString('he-IL', { weekday: 'narrow' }), `${Number(d.slice(8))}.${Number(d.slice(5, 7))}`] : String(Number(d.slice(8))),
      drill: { period: 'day', anchor: d },
    });
  }
  return out;
}

/**
 * @param entries רישומי ייצור (מקושרים למוצרים) שמכסים את התקופה ואת התקופה להשוואה
 * @param metric 'qty' יחידות / 'value' ערך ללקוח
 */
export function buildChartModel({ period, range, prevRange = range.prev, entries, productMap, categories, metric = 'qty' }) {
  const inRange = (r) => (r ? entries.filter((e) => e.date >= r.from && e.date <= r.to) : []);
  const current = inRange(range);
  const sum = (list) => {
    const t = computeProductionTotals(list, productMap);
    return { total: metric === 'value' ? t.totalValue : t.total, byCategory: metric === 'value' ? t.byCategoryValue : t.byCategory, t };
  };
  const all = sum(current);
  const cats = categories.map((cat) => ({ cat, value: all.byCategory[Number(cat.id)] || 0 }))
    .filter((c) => c.value > 0).sort((a, b) => b.value - a.value);
  const days = new Set(current.filter((e) => sum([e]).total > 0).map((e) => e.date)).size;
  const base = { period, total: all.total, days, categories: cats, prevTotal: prevRange ? sum(inRange(prevRange)).total : 0 };
  if (period === 'day') {
    // ביום בודד: עמודה לכל מוצר
    const byProduct = new Map();
    for (const e of current) byProduct.set(Number(e.productId), [...(byProduct.get(Number(e.productId)) || []), e]);
    const rows = [...byProduct].map(([id, list]) => {
      const product = productMap.get(id) || {};
      return { label: product.name || 'מוצר', categoryId: Number(product.categoryId), value: sum(list).total };
    }).filter((r) => r.value > 0).sort((a, b) => b.value - a.value);
    return { ...base, rows };
  }
  const size = period === 'year' ? 7 : 10;
  const bySlot = new Map();
  for (const e of current) { const k = e.date.slice(0, size); bySlot.set(k, [...(bySlot.get(k) || []), e]); }
  const slots = slotsFor(period, range).map((s) => ({ ...s, byCategory: bySlot.has(s.key) ? sum(bySlot.get(s.key)).byCategory : {} }));
  return { ...base, slots };
}

/** «▲ 12%» מול התקופה הקודמת; null כשאין למה להשוות */
export function changePct(total, prev) {
  return prev > 0 ? Math.round(((total - prev) / prev) * 100) : null;
}
