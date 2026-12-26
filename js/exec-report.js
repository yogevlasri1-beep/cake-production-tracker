/**
 * דוח למנכ״ל: שבועי (שישי עד חמישי), חודשי ושנתי. חישובים בלבד, בלי מסך.
 * המספרים מגיעים מ-summarizePeriod, ולכן זהים לעמדת הדוחות ולמסך הבית.
 * «שווי ייצור» = לפי מחיר ללקוח (לא מכירות). «נשאר» = לפני שכר והוצאות.
 * חוסר רישום לעולם לא מוצג כאפס: שבוע או חודש בלי רישום לא נכנס לממוצע, ונכתב בהערה.
 */
import { formatMoney } from './utils.js?v=807';
import { explainChange, whyText } from './insights.js?v=807';
import {
  addDays, changePct, entriesInRange, lastMonths, monthlyPriceImpact, monthlyTrend, monthLabel,
  priceChangesInRange, shortMonth, summarizePeriod,
} from './report-overview.js?v=807';

export const EXEC_TYPES = { weekly: 'שבועי', monthly: 'חודשי', yearly: 'שנתי' };
export const EXEC_PREFIX = 'execReport.';
/** כמה שבועות אחורה נכנסים לממוצע */
export const USUAL_WEEKS = 8;
/** חודש עם פחות ימי ייצור מזה הוא רישום חלקי — לא משווים אליו */
export const MIN_MONTH_DAYS = 8;
/** כמה ימים אחרי סוף התקופה הדוח עוד מוצע לבד */
const DUE_DAYS = { weekly: 6, monthly: 14, yearly: 45 };
/** התייקרות שמשפיעה פחות מזה בחודש לא נכנסת ל«דורש החלטה» */
const DECISION_IMPACT = 300;

const weekday = (iso) => new Date(`${iso}T12:00:00Z`).getUTCDay();
const lastDayOfMonth = (ym) => {
  const [y, m] = ym.split('-').map(Number);
  return `${ym}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`;
};
const prevMonth = (ym) => lastMonths(ym, 2)[0];
const dayMonth = (iso) => `${Number(iso.slice(8))}.${Number(iso.slice(5, 7))}`;
const round = (n, d = 0) => Math.round((Number(n) || 0) * 10 ** d) / 10 ** d;
const money = (n) => formatMoney(Math.round(Number(n) || 0));
export const numText = (n) => (Number(n) || 0).toLocaleString('he-IL', { maximumFractionDigits: 1 });
const pctText = (n) => `${numText(n)}%`;

export const execKey = (type, end) => `${EXEC_PREFIX}${type}.${end}`;

/** התקופה שמסתיימת ב-end */
export function execPeriod(type, end) {
  if (type === 'weekly') {
    const from = addDays(end, -6);
    return { type, from, end, title: 'דוח שבועי', label: `${dayMonth(from)} עד ${dayMonth(end)}.${end.slice(0, 4)}` };
  }
  if (type === 'monthly') {
    const ym = end.slice(0, 7);
    return { type, from: `${ym}-01`, end, title: 'דוח חודשי', label: monthLabel(ym) };
  }
  return { type, from: `${end.slice(0, 4)}-01-01`, end, title: 'דוח שנתי', label: end.slice(0, 4) };
}

/** סוף התקופה שהיום נמצא בתוכה (היום עצמו, אם הוא היום האחרון) */
export function currentEnd(type, today) {
  if (type === 'weekly') return addDays(today, (4 - weekday(today) + 7) % 7);
  if (type === 'monthly') return lastDayOfMonth(today.slice(0, 7));
  return `${today.slice(0, 4)}-12-31`;
}

function previousEnd(type, end) {
  if (type === 'weekly') return addDays(end, -7);
  if (type === 'monthly') return lastDayOfMonth(prevMonth(end.slice(0, 7)));
  return `${Number(end.slice(0, 4)) - 1}-12-31`;
}

/** תקופות לבחירה, מהחדשה לישנה */
export function execEnds(type, today, n) {
  const out = [currentEnd(type, today)];
  while (out.length < n) out.push(previousEnd(type, out[out.length - 1]));
  return out;
}

/** התקופה האחרונה שכבר הסתיימה (כולל כזו שמסתיימת היום) */
export function lastEnded(type, today) {
  const end = currentEnd(type, today);
  return end <= today ? end : previousEnd(type, end);
}

/** אילו דוחות מחכים לשליחה: הסתיימו לאחרונה, יש בהם ייצור, ולא נשלחו ולא נסגרו */
export function dueReports(today, entries, handledKeys = new Set()) {
  return Object.keys(EXEC_TYPES).map((type) => execPeriod(type, lastEnded(type, today))).filter((p) => (
    today <= addDays(p.end, DUE_DAYS[p.type])
    && !handledKeys.has(execKey(p.type, p.end))
    && entriesInRange(entries, p.from, p.end).length > 0
  ));
}

const isKg = (p) => p?.priceUnit === 'kg' || p?.priceUnit === 'kg_with_units';
/** « (נשרף 12, נשבר 3)». ריק אם לא נרשמה אף סיבה */
export function wasteReasonsText(entries) {
  const by = new Map();
  for (const e of entries) if (e.isWaste && e.wasteReason) by.set(e.wasteReason, (by.get(e.wasteReason) || 0) + (Number(e.quantity) || 0));
  return by.size ? ` (${[...by].sort((a, b) => b[1] - a[1]).map(([r, q]) => `${r} ${numText(round(q, 1))}`).join(', ')})` : '';
}

const productionDays = (entries) => new Set(entries.filter((e) => !e.isWaste).map((e) => e.date)).size;

/** סיכום תקופה + יחידות וק״ג בנפרד */
function numbers(entries, productMap) {
  const s = summarizePeriod(entries, productMap);
  let units = 0;
  let kg = 0;
  let waste = 0;
  for (const r of s.rows) {
    if (isKg(r.product)) kg += r.qty; else units += r.qty;
    waste += r.wasteQty;
  }
  return {
    value: s.value, cost: s.cost, profit: s.profit, marginPct: s.marginPct, uncounted: s.uncounted,
    units: round(units), kg: round(kg, 1), waste: round(waste, 1), rows: s.rows, summary: s,
  };
}

function baseOf(list, label) {
  const n = list.length;
  const sum = (key) => list.reduce((t, x) => t + x[key], 0);
  const byProduct = new Map();
  for (const x of list) {
    for (const r of x.rows) {
      const b = byProduct.get(r.productId) || { name: r.name, product: r.product, qty: 0, value: 0, seen: 0 };
      b.qty += r.qty / n;
      b.value += r.value / n;
      b.seen += r.qty > 0 ? 1 : 0;
      byProduct.set(r.productId, b);
    }
  }
  const counted = sum('value') - sum('uncounted');
  return {
    label, n, value: sum('value') / n, cost: sum('cost') / n, profit: sum('profit') / n,
    units: sum('units') / n, kg: sum('kg') / n, marginPct: counted > 0 ? round((sum('profit') / counted) * 100, 1) : null, byProduct,
    rows: list.flatMap((x) => x.rows),
  };
}

/** מול מה משווים. null = אין השוואה הוגנת. same = החלק של התקופה הנוכחית שמושווה */
function comparison(period, entries, productMap, cur) {
  const nums = (from, to) => numbers(entriesInRange(entries, from, to), productMap);
  if (period.type === 'weekly') {
    const weeks = [];
    for (let i = 1; i <= USUAL_WEEKS; i += 1) {
      const n = nums(addDays(period.from, -7 * i), addDays(period.end, -7 * i));
      if (n.rows.some((r) => r.qty > 0)) weeks.push(n);
    }
    if (weeks.length < 2) return null;
    return { base: baseOf(weeks, `ממוצע ${weeks.length} שבועות`), same: cur };
  }
  const monthNums = (ym) => {
    const list = entriesInRange(entries, `${ym}-01`, lastDayOfMonth(ym));
    return productionDays(list) >= MIN_MONTH_DAYS ? numbers(list, productMap) : null;
  };
  if (period.type === 'monthly') {
    const ym = prevMonth(period.end.slice(0, 7));
    const prev = monthNums(ym);
    return prev ? { base: baseOf([prev], monthLabel(ym)), same: cur } : null;
  }
  const year = Number(period.end.slice(0, 4));
  const pairs = lastMonths(`${year}-12`, 12).map((ym) => [ym, monthNums(ym), monthNums(`${year - 1}${ym.slice(4)}`)]).filter(([, a, b]) => a && b);
  if (!pairs.length) return null;
  const inPairs = (y) => (e) => pairs.some(([ym]) => String(e.date).slice(0, 7) === `${y}${ym.slice(4)}`);
  const names = pairs.map(([ym]) => monthLabel(ym).split(' ')[0]);
  return {
    base: baseOf([numbers(entries.filter(inPairs(year - 1)), productMap)], `${year - 1}`),
    same: numbers(entries.filter(inPairs(year)), productMap),
    note: pairs.length < 12 ? `ההשוואה ל-${year - 1} היא רק לפי חודשים שיש בהם רישום בשתי השנים: ${names.join(', ')}.` : '',
  };
}

const qtyText = (qty, product) => `${numText(round(qty, isKg(product) ? 1 : 0))} ${isKg(product) ? 'ק״ג' : 'יח׳'}`;

/** 3 המוצרים שהכי השפיעו על ההפרש */
function productChanges(cmp) {
  if (!cmp) return [];
  const { base, same } = cmp;
  const now = new Map(same.rows.map((r) => [r.productId, r]));
  const min = base.value * 0.05;
  return [...new Set([...now.keys(), ...base.byProduct.keys()])].map((id) => {
    const c = now.get(id);
    const b = base.byProduct.get(id);
    const product = c?.product || b.product;
    return { name: c?.name || b.name, product, qty: c?.qty || 0, usual: b?.qty || 0, seen: b?.seen || 0, diff: (c?.value || 0) - (b?.value || 0) };
  }).filter((x) => Math.abs(x.diff) >= min && Math.abs(x.diff) > 0
    // מוצר שלא יוצר — רק אם הוא באמת קבוע
    && (x.qty > 0 || x.seen >= base.n / 2))
    .sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff)).slice(0, 3)
    .map((x) => {
      const vs = base.n > 1 ? `במקום ${qtyText(x.usual, x.product)} בממוצע` : `במקום ${qtyText(x.usual, x.product)}`;
      const text = !x.qty ? `לא יוצר (${vs})` : !x.usual ? `${qtyText(x.qty, x.product)}, לא יוצר בתקופה הקודמת` : `${qtyText(x.qty, x.product)} ${vs}`;
      return { name: x.name, text, diff: round(x.diff) };
    });
}

/** תקופות בלי שום רישום: שבועות עבודה בחודש, חודשים בשנה */
function recordGaps(period, to, entries) {
  const has = (a, b) => entries.some((e) => e.date >= a && e.date <= b);
  if (period.type === 'yearly') {
    return lastMonths(period.end.slice(0, 7), 12).filter((ym) => `${ym}-01` <= to && lastDayOfMonth(ym) <= to && !has(`${ym}-01`, lastDayOfMonth(ym)))
      .map((ym) => monthLabel(ym).split(' ')[0]);
  }
  if (period.type === 'weekly') return [];
  const out = [];
  for (let sun = addDays(period.from, (7 - weekday(period.from)) % 7); addDays(sun, 4) <= to; sun = addDays(sun, 7)) {
    if (!has(sun, addDays(sun, 6))) out.push(`${dayMonth(sun)} עד ${dayMonth(addDays(sun, 4))}`);
  }
  return out;
}

function trendOf(period, entries, productMap) {
  if (period.type === 'weekly') {
    return Array.from({ length: USUAL_WEEKS + 1 }, (_, i) => {
      const back = 7 * (USUAL_WEEKS - i);
      const end = addDays(period.end, -back);
      return { label: dayMonth(end), value: numbers(entriesInRange(entries, addDays(period.from, -back), end), productMap).value };
    });
  }
  return monthlyTrend(entries, productMap, lastMonths(period.end.slice(0, 7), 12)).map((m) => ({ label: shortMonth(m.month), value: m.value }));
}

const TREND_TITLE = { weekly: 'שווי ייצור לפי שבוע', monthly: 'שווי ייצור, 12 חודשים', yearly: 'שווי ייצור לפי חודש' };

/** רווח אמיתי: רק אם לכל חודש עם ייצור יש מאזן מחשבשבת וגם שכר. אחרת null, ולא מציעים אותו */
export function realProfitOf(period, financeRows) {
  if (period.type === 'weekly') return null;
  const rows = (financeRows || []).filter((r) => `${r.month}-01` >= period.from && `${r.month}-01` <= period.end && (r.units > 0 || r.hasFinance));
  if (!rows.length || !rows.every((r) => r.hasFinance && Number(r.expenses?.payroll) > 0)) return null;
  const sum = (f) => round(rows.reduce((t, r) => t + (Number(f(r)) || 0), 0));
  const revenue = sum((r) => r.revenue);
  const materials = sum((r) => r.materialsActual);
  const payroll = sum((r) => r.expenses.payroll);
  const profit = sum((r) => r.operatingProfit);
  return { revenue, materials, payroll, other: sum((r) => r.totalExpenses) - materials - payroll, profit, pct: revenue > 0 ? round((profit / revenue) * 100, 1) : null };
}

function summaryLines(period, cur, cmp, changes, decisions) {
  const out = [];
  const d = cmp ? changePct(cmp.same.value, cmp.base.value) : null;
  const head = `יוצר בשווי ${money(cur.value)}`;
  const diff = Math.abs(d) < 3 ? 'בדומה ל' : `${Math.abs(d)}% ${d > 0 ? 'יותר' : 'פחות'} מ`;
  if (d == null) out.push(`${head}.`);
  else if (period.type === 'yearly') out.push(`${head}. באותם חודשים: ${diff}-${cmp.base.label}.`);
  else out.push(`${head}, ${diff}${cmp.base.label}.`);
  if (cur.marginPct != null) {
    const share = round(100 - cur.marginPct, 1);
    const before = cmp?.base.marginPct != null && period.type !== 'yearly' ? round(100 - cmp.base.marginPct, 1) : null;
    out.push(`החומרים היו ${pctText(share)} מהשווי${before != null && Math.abs(before - share) >= 1 ? `, לעומת ${pctText(before)}` : ''}.`);
  }
  if (changes[0]) out.push(`ההשפעה הגדולה ביותר: ${changes[0].name}, ${changes[0].text}.`);
  if (decisions.length) out.push(decisions.length === 1 ? 'יש נושא אחד שדורש החלטה.' : `יש ${decisions.length} נושאים שדורשים החלטה.`);
  return out;
}

/**
 * בונה את הדוח. כל השדות הם מספרים וטקסט פשוט, כדי שאפשר יהיה לשמור עותק.
 * checks = דברים שיוגב צריך לבדוק לפני שליחה; הם לא נכנסים לדוח.
 */
export function buildExecReport({
  type, end, today, entries = [], productMap, history = [], materials = [], usage = new Map(), plan = null,
}) {
  const period = execPeriod(type, end);
  const partial = today < end;
  const to = partial ? today : end;
  const mine = entriesInRange(entries, period.from, to);
  const cur = numbers(mine, productMap);
  const cmp = partial ? null : comparison(period, entries, productMap, cur);
  const delta = (key) => (cmp && cmp.base[key] > 0 ? changePct(cmp.same[key], cmp.base[key]) : null);
  const changes = productChanges(cmp);

  const { changes: priceChanges, suspicious } = priceChangesInRange(history, materials, period.from, to);
  const rises = priceChanges.filter((c) => c.changePct > 0)
    .map((c) => ({ ...c, impact: monthlyPriceImpact(c, usage.get(Number(c.rawMaterialId))) }))
    .sort((a, b) => (b.impact || 0) - (a.impact || 0) || b.changePct - a.changePct);
  const materialRows = rises.slice(0, 3).map((c) => ({
    name: c.name,
    text: `${formatMoney(c.oldPrice)} ← ${formatMoney(c.newPrice)}${c.perKg ? ' לק״ג' : ''}`,
    pct: c.changePct,
    impact: c.impact > 0 ? c.impact : null,
  }));

  const decisions = [
    ...cur.summary.losing.map((r) => `${r.name}: העלות גבוהה מהמחיר ללקוח. לבדוק מחיר או מתכון.`),
    ...rises.filter((c) => c.impact >= DECISION_IMPACT).map((c) => `${c.name} התייקר ב-${pctText(c.changePct)}, כ-${money(c.impact)} לחודש. לבדוק ספק או מחיר ללקוח.`),
    ...cur.summary.low.map((r) => `${r.name}: נשאר מעט אחרי החומרים. לבדוק מחיר.`),
  ].slice(0, 3);

  const byCat = new Map();
  for (const r of cur.rows) if (r.value > 0) byCat.set(r.product?.categoryName || 'בלי קטגוריה', (byCat.get(r.product?.categoryName || 'בלי קטגוריה') || 0) + r.value);
  const cats = [...byCat].map(([name, value]) => ({ name, value: round(value) })).sort((a, b) => b.value - a.value);
  const categories = cats.length > 6 ? [...cats.slice(0, 5), { name: 'כל השאר', value: cats.slice(5).reduce((t, c) => t + c.value, 0) }] : cats;

  const gaps = recordGaps(period, to, mine);
  const gapNote = gaps.length ? `אין רישום ייצור ב${type === 'yearly' ? '' : 'שבוע '}${gaps.join(', ')}.` : '';
  const notes = [
    partial ? `הדוח חלקי: עד ${dayMonth(today)}.` : '',
    gapNote,
    cmp?.note || '',
    cur.waste > 0 ? `נרשם פחת: ${numText(cur.waste)}${wasteReasonsText(mine)}. העלות שלו נספרה בחומרים.` : '',
    cur.uncounted > 0 ? `למוצרים בשווי ${money(cur.uncounted)} חסרה עלות, ולכן הם לא נכנסו ל«נשאר».` : '',
    type === 'yearly' ? 'למוצרים בלי היסטוריית מחירים, החישוב הוא לפי המחיר והעלות של היום.' : '',
  ].filter(Boolean);

  const checks = [];
  if (type === 'weekly') {
    const dates = new Set(mine.map((e) => e.date));
    const missing = [2, 3, 4, 5, 6].map((i) => addDays(period.from, i)).filter((d) => d <= to && !dates.has(d));
    if (missing.length) checks.push({ text: `אין רישום ייצור ב-${missing.map(dayMonth).join(', ')}.` });
  } else if (gapNote) checks.push({ text: gapNote });
  const names = (rows) => rows.slice(0, 4).map((r) => r.name).join(', ') + (rows.length > 4 ? ` ועוד ${rows.length - 4}` : '');
  if (cur.summary.missingPrice.length) checks.push({ text: `בלי מחיר ללקוח: ${names(cur.summary.missingPrice)}.`, fix: 'products' });
  if (cur.summary.missingCost.length) checks.push({ text: `בלי עלות: ${names(cur.summary.missingCost)}.`, fix: 'products' });
  if (cur.summary.suspect.length) checks.push({ text: `עלות נמוכה מדי, כנראה חסר משהו במתכון: ${names(cur.summary.suspect)}.`, fix: 'products' });
  if (suspicious.length) checks.push({ text: `מחיר חומר לא הגיוני, לא נספר בהתייקרויות: ${names(suspicious)}. מתקנים במחסן ← החומר ← היסטוריית מחירים.` });
  if (!partial && today === end) checks.push({ text: 'היום עוד לא נגמר. ייצור שיירשם אחרי השליחה לא יהיה בדוח.' });

  let planLine = '';
  if (type === 'weekly' && plan?.size) {
    const qty = new Map(cur.rows.map((r) => [Number(r.productId), r.qty]));
    const met = [...plan].filter(([id, q]) => (qty.get(Number(id)) || 0) >= q).length;
    planLine = `${met} מתוך ${plan.size} מוצרים הגיעו לכמות שתוכננה.`;
  }

  const trend = trendOf(period, entries, productMap);
  const withData = trend.filter((t) => t.value > 0);
  const best = type === 'yearly' && withData.length > 2 ? [...withData].sort((a, b) => b.value - a.value) : null;

  return {
    v: 1,
    type, from: period.from, end, to, title: period.title, label: period.label, partial,
    empty: !cur.rows.some((r) => r.qty > 0),
    units: cur.units, kg: cur.kg, value: cur.value, cost: cur.cost, profit: cur.profit, marginPct: cur.marginPct, waste: cur.waste,
    vs: cmp ? (type === 'yearly' ? `אותם חודשים ב-${cmp.base.label}` : cmp.base.label) : '',
    delta: { units: delta('units'), value: delta('value'), cost: delta('cost'), profit: delta('profit') },
    summary: summaryLines(period, cur, cmp, changes, decisions),
    trendTitle: TREND_TITLE[type], trend,
    bestLine: best ? `החודש החזק: ${best[0].label} (${money(best[0].value)}). החודש החלש: ${best.at(-1).label} (${money(best.at(-1).value)}).` : '',
    categories,
    top: [...cur.rows].filter((r) => r.value > 0).sort((a, b) => b.value - a.value).slice(0, type === 'yearly' ? 10 : 5).map((r) => ({
      name: r.name, qty: qtyText(r.qty, r.product), value: round(r.value),
      pct: ['missing-cost', 'missing-price'].includes(r.status) || !(r.value > 0) ? null : round(((r.value - r.cost) / r.value) * 100),
    })),
    why: cmp ? whyText(explainChange(cmp.same.rows, cmp.base.rows, cmp.base.n)) : '',
    changes, materials: materialRows, decisions, planLine, notes, checks,
  };
}

/** האם המספרים השתנו מאז שהדוח נשלח */
export function execChanged(saved, live) {
  return ['units', 'kg', 'value', 'cost'].some((k) => Math.abs((Number(saved?.[k]) || 0) - (Number(live?.[k]) || 0)) >= 1);
}

/* ───────────── טעינה ושמירה ───────────── */

/** תוויות קטגוריה למוצרים + רישומים שמזהה המוצר שלהם מותאם למכשיר הזה */
async function loadBase() {
  const [{ db }, { buildProductMap }, { entriesWithLocalProducts }] = await Promise.all([
    import('./db.js?v=807'), import('./calc.js?v=807'), import('./sync/cloud-first.js?v=807'),
  ]);
  const [rawEntries, products, categories] = await Promise.all([db.productionEntries.toArray(), db.products.toArray(), db.categories.toArray()]);
  const catName = new Map(categories.map((c) => [Number(c.id), c.name || '']));
  const labeled = products.map((p) => ({ ...p, categoryName: catName.get(Number(p.categoryId)) || '' }));
  return { db, entries: entriesWithLocalProducts(rawEntries, labeled), productMap: buildProductMap(labeled) };
}

export async function loadExecReport(type, end, today) {
  const { db, entries, productMap } = await loadBase();
  const { from } = execPeriod(type, end);
  const to = today < end ? today : end;
  const [{ computeHomeMaterialUsage, getPlannedProduction }, history, materials] = await Promise.all([
    import('./kitchen-db.js?v=807'), db.rawMaterialPriceHistory.toArray(), db.rawMaterials.toArray(),
  ]);
  const [used, planned] = await Promise.all([
    computeHomeMaterialUsage({ from: addDays(to, -29), to }).catch(() => null),
    type === 'weekly' ? getPlannedProduction(from, to).catch(() => null) : null,
  ]);
  const usage = new Map((used?.items || []).filter((i) => i.rawMaterialId && i.unitKind === 'kg').map((i) => [Number(i.rawMaterialId), Number(i.totalQty) || 0]));
  return buildExecReport({ type, end, today, entries, productMap, history, materials, usage, plan: planned?.products || null });
}

/** רווח אמיתי נטען בנפרד, רק למי שמורשה לעמדת כספים, ולא נשמר בעותק הדוח */
export async function loadRealProfit(type, end) {
  const { loadMonthlyProfitability } = await import('./finance-profit.js?v=807');
  return realProfitOf(execPeriod(type, end), await loadMonthlyProfitability());
}

export async function loadExecRecords() {
  const { db } = await import('./db.js?v=807');
  const rows = await db.settings.where('key').startsWith(EXEC_PREFIX).toArray();
  return new Map(rows.filter((r) => r.value).map((r) => [r.key, r.value]));
}

export async function loadDueReports(today) {
  const [{ entries }, records] = await Promise.all([loadBase(), loadExecRecords()]);
  return dueReports(today, entries, new Set(records.keys()));
}

/** עותק של מה שנשלח. checks לא נשמר, ורווח אמיתי (שכר) לא נשמר — ההגדרות פתוחות לכל המשתמשים */
export async function saveExecSent(report, note = '') {
  const { db } = await import('./db.js?v=807');
  const { checks, real, ...copy } = report;
  await db.settings.put({ key: execKey(report.type, report.end), value: { status: 'sent', sentAt: new Date().toISOString(), note: String(note || '').slice(0, 400), report: copy } });
}

/** סוגר את התזכורת בלי לשלוח. דוח שכבר נשלח לא נדרס */
export async function dismissExecReport(type, end) {
  const { db } = await import('./db.js?v=807');
  const key = execKey(type, end);
  await db.transaction('rw', db.settings, async () => {
    if (!(await db.settings.get(key))) await db.settings.put({ key, value: { status: 'dismissed', at: new Date().toISOString() } });
  });
}
