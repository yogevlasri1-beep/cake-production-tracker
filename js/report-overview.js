/**
 * דוחות — שלב א׳ (מגרסה 652): תמונת מצב, רווחיות מוצרים ומגמה.
 * חישובים בלבד, בלי מסך ובלי כתיבה לדאטה.
 * המספרים זהים למסך הבית: שווי = כל הייצור לפי מחיר ללקוח; עלות = מה שמוגדר במוצר;
 * רווח ואחוז נספרים רק ממוצרים שיש להם מחיר ועלות (מגרסה 711). השווי של השאר הוא uncounted.
 */
import {
  computeProductProfitability, mapGetById, productCountsForProfit, productHasCost,
} from './calc.js?v=809';
import { compareProductsByCatalog } from './catalog-order.js?v=809';

const HE_MONTHS = ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני', 'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר'];

export const OVERVIEW_PERIODS = [
  { key: 'day', label: 'היום' },
  { key: 'week', label: 'השבוע' },
  { key: 'month', label: 'החודש' },
  { key: 'range', label: 'טווח' },
];

function parseISO(iso) {
  const [y, m, d] = String(iso).split('-').map(Number);
  return { y, m, d };
}

function iso(y, m, d) {
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

export function addDays(isoDate, days) {
  const { y, m, d } = parseISO(isoDate);
  const t = new Date(Date.UTC(y, m - 1, d + days));
  return iso(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
}

function daysInMonth(y, m) {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

function shiftMonth(y, m, delta) {
  const t = new Date(Date.UTC(y, m - 1 + delta, 1));
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1 };
}

export function monthLabel(ym) {
  const [y, m] = String(ym).split('-').map(Number);
  return y && m ? `${HE_MONTHS[m - 1]} ${y}` : String(ym);
}

export function shortMonth(ym) {
  const [y, m] = String(ym).split('-').map(Number);
  return y && m ? `${String(m).padStart(2, '0')}/${String(y).slice(2)}` : String(ym);
}

function dayCount(from, to) {
  const a = parseISO(from);
  const b = parseISO(to);
  return Math.round((Date.UTC(b.y, b.m - 1, b.d) - Date.UTC(a.y, a.m - 1, a.d)) / 86400000) + 1;
}

function shortDate(isoDate) {
  const { m, d } = parseISO(isoDate);
  return `${d}.${m}`;
}

/**
 * טווח התקופה + התקופה שמשווים אליה.
 * «החודש» (עד היום) מושווה לאותם ימים בחודש הקודם — כדי שההשוואה תהיה הוגנת.
 * שבוע מתחיל ביום ראשון.
 */
export function overviewPeriodRange(key, today, { from = '', to = '' } = {}) {
  const t = parseISO(today);
  if (key === 'day') {
    const prev = addDays(today, -1);
    return { key, from: today, to: today, label: 'היום', prevFrom: prev, prevTo: prev, prevLabel: 'אתמול' };
  }
  if (key === 'week') {
    const dow = new Date(Date.UTC(t.y, t.m - 1, t.d)).getUTCDay();
    const start = addDays(today, -dow);
    return {
      key, from: start, to: today, label: `השבוע (${shortDate(start)} עד ${shortDate(today)})`,
      prevFrom: addDays(start, -7), prevTo: addDays(today, -7), prevLabel: 'אותם ימים בשבוע שעבר',
    };
  }
  if (key === 'prev-month') {
    const p = shiftMonth(t.y, t.m, -1);
    const pp = shiftMonth(t.y, t.m, -2);
    return {
      key,
      from: iso(p.y, p.m, 1), to: iso(p.y, p.m, daysInMonth(p.y, p.m)), label: monthLabel(iso(p.y, p.m, 1)),
      prevFrom: iso(pp.y, pp.m, 1), prevTo: iso(pp.y, pp.m, daysInMonth(pp.y, pp.m)), prevLabel: monthLabel(iso(pp.y, pp.m, 1)),
    };
  }
  // חודש מסוים (YYYY-MM) — החודש הנוכחי ממשיך למטה, עד היום
  if (/^\d{4}-\d{2}$/.test(key) && key < today.slice(0, 7)) {
    const { y, m } = parseISO(`${key}-01`);
    const p = shiftMonth(y, m, -1);
    const prevFrom = iso(p.y, p.m, 1);
    return {
      key, from: `${key}-01`, to: iso(y, m, daysInMonth(y, m)), label: monthLabel(key),
      prevFrom, prevTo: iso(p.y, p.m, daysInMonth(p.y, p.m)), prevLabel: monthLabel(prevFrom),
    };
  }
  if (key === 'range' && from && to && from <= to) {
    const len = dayCount(from, to);
    const prevTo = addDays(from, -1);
    return {
      key, from, to, label: `${shortDate(from)} עד ${shortDate(to)}`,
      prevFrom: addDays(prevTo, -(len - 1)), prevTo, prevLabel: `${len} הימים שלפני`,
    };
  }
  // ברירת מחדל: החודש עד היום
  const p = shiftMonth(t.y, t.m, -1);
  const sameDay = Math.min(t.d, daysInMonth(p.y, p.m));
  return {
    key: 'month',
    from: iso(t.y, t.m, 1), to: today, label: monthLabel(today),
    prevFrom: iso(p.y, p.m, 1), prevTo: iso(p.y, p.m, sameDay),
    prevLabel: `1–${sameDay} ב${HE_MONTHS[p.m - 1]}`,
  };
}

export function entriesInRange(entries, from, to) {
  return (entries || []).filter((e) => {
    const d = String(e?.date || '').slice(0, 10);
    return d && d >= from && d <= to;
  });
}

function round(n, digits = 0) {
  const f = 10 ** digits;
  return Math.round((Number(n) || 0) * f) / f;
}

/** סיכום תקופה: שווי, עלות, רווח, אחוז, והמוצרים שחסר להם מידע. */
export function summarizePeriod(entries, productMap) {
  const result = computeProductProfitability(entries, productMap);
  let value = 0;
  let qty = 0;
  for (const row of result.rows) {
    value += row.value;
    qty += row.qty;
  }
  const { value: counted, cost, profit } = result.totals;
  const byValue = [...result.rows].filter((r) => r.value > 0).sort((a, b) => b.value - a.value);
  const top5 = byValue.slice(0, 5);
  const top5Value = top5.reduce((s, r) => s + r.value, 0);
  return {
    value: round(value),
    cost: round(cost),
    profit: round(profit),
    uncounted: round(value - counted),
    marginPct: counted > 0 ? round((profit / counted) * 100, 1) : null,
    qty: round(qty, 1),
    rows: result.rows,
    missingCost: result.rows.filter((r) => r.status === 'missing-cost'),
    missingPrice: result.rows.filter((r) => r.status === 'missing-price'),
    losing: result.rows.filter((r) => r.status === 'loss'),
    low: result.rows.filter((r) => r.status === 'low'),
    suspect: result.rows.filter((r) => r.status === 'suspect'),
    top5,
    top5Pct: value > 0 ? round((top5Value / value) * 100) : null,
  };
}

/** שינוי באחוזים מול התקופה הקודמת. null כשאין למה להשוות. */
export function changePct(cur, prev) {
  const c = Number(cur);
  const p = Number(prev);
  if (!Number.isFinite(c) || !Number.isFinite(p) || p === 0) return null;
  return round(((c - p) / Math.abs(p)) * 100);
}

/** רשימת חודשים (YYYY-MM) — n חודשים עד endMonth כולל. */
export function lastMonths(endMonth, n = 12) {
  const [y, m] = String(endMonth).split('-').map(Number);
  const out = [];
  for (let i = n - 1; i >= 0; i -= 1) {
    const s = shiftMonth(y, m, -i);
    out.push(`${s.y}-${String(s.m).padStart(2, '0')}`);
  }
  return out;
}

/**
 * מגמה חודשית: לכל חודש שווי, עלות, רווח ואחוז. categoryId — רק מוצרים מהקטגוריה.
 * חודש בלי ייצור מופיע עם אפסים (כדי לראות חורים).
 */
export function monthlyTrend(entries, productMap, months, { categoryId = null } = {}) {
  const set = new Set(months);
  const byMonth = new Map(months.map((m) => [m, []]));
  for (const e of entries || []) {
    const month = String(e?.date || '').slice(0, 7);
    if (!set.has(month)) continue;
    if (categoryId) {
      const product = mapGetById(productMap, e.productId);
      if (Number(product?.categoryId) !== Number(categoryId)) continue;
    }
    byMonth.get(month).push(e);
  }
  return months.map((month) => {
    const s = summarizePeriod(byMonth.get(month), productMap);
    return {
      month,
      value: s.value,
      cost: s.cost,
      profit: s.profit,
      uncounted: s.uncounted,
      marginPct: s.marginPct,
      qty: s.qty,
      missingCost: s.missingCost.length,
    };
  });
}

/**
 * «חסר נתון»: מוצרים מהתקופה בלי מחיר או עלות, ועוד כל המוצרים הפעילים כאלה שלא יוצרו בה.
 */
export function missingDataRows(rows, products) {
  const produced = new Set((rows || []).map((r) => Number(r.productId)));
  const idle = (products || [])
    .filter((p) => p.active && !produced.has(Number(p.id)) && !productCountsForProfit(p))
    .map((p) => ({
      productId: Number(p.id),
      product: p,
      name: p.name || `#${p.id}`,
      qty: 0,
      value: 0,
      cost: 0,
      complete: false,
      idle: true,
      status: !(Number(p.unitPrice) > 0) ? 'missing-price' : (!productHasCost(p) ? 'missing-cost' : 'ok'),
    }))
    .sort((a, b) => compareProductsByCatalog(a, b, { id: (r) => r.productId }));
  return [...sortProfitRows((rows || []).filter((r) => !r.complete), 'value'), ...idle];
}

/** מיון רשימת הרווחיות לפי בחירה: profit / margin / qty / value */
export function sortProfitRows(rows, by = 'profit') {
  const key = {
    profit: (r) => (r.complete ? r.profit : -Infinity),
    margin: (r) => (r.complete && r.marginPct != null ? r.marginPct : -Infinity),
    qty: (r) => r.qty,
    value: (r) => r.value,
  }[by] || ((r) => r.profit);
  return [...(rows || [])].sort((a, b) => (key(b) - key(a)) || String(a.name).localeCompare(String(b.name), 'he'));
}

/* ───────────── שלב ב׳ (מגרסה 654) ───────────── */

/** שינוי מחיר אמיתי בין שתי חשבוניות רצופות כמעט אף פעם לא גדול מזה. מעבר לזה = טעות/יחידה אחרת. */
export const PRICE_MAX_STEP = 1.67;

function historyDate(row) {
  return String(row?.effectiveDate || row?.createdAt || '').slice(0, 10);
}

function within(a, b) {
  const r = a / b;
  return r <= PRICE_MAX_STEP && r >= 1 / PRICE_MAX_STEP;
}

/** המחיר לק״ג שרשום עכשיו במחסן (מחיר אריזה ÷ משקל אריזה). בלי משקל — המחיר עצמו. */
export function materialPricePerKg(material) {
  const p = Number(material?.unitPrice);
  if (!(p > 0)) return null;
  const pkgKg = Number(material?.packageWeightGrams) > 0 ? Number(material.packageWeightGrams) / 1000 : null;
  return pkgKg ? p / pkgKg : p;
}

/**
 * מחיר לק״ג מתוך רשומת היסטוריה. בהיסטוריה יש גם מחירי ק״ג וגם מחירי שק/אריזה —
 * בוחרים את הפירוש (לק״ג או לאריזה) שקרוב יותר למחיר שרשום היום במחסן.
 */
export function historyPricePerKg(price, material) {
  const p = Number(price);
  if (!(p > 0)) return null;
  const pkgKg = Number(material?.packageWeightGrams) > 0 ? Number(material.packageWeightGrams) / 1000 : null;
  if (!pkgKg) return { value: p, perKg: false };
  if (pkgKg <= 1.5) return { value: p / pkgKg, perKg: true };
  const asPkg = p / pkgKg;
  const ref = materialPricePerKg(material);
  if (!ref) return { value: p > 20 ? asPkg : p, perKg: true };
  const dist = (x) => Math.abs(Math.log(x / ref));
  return { value: dist(asPkg) <= dist(p) ? asPkg : p, perKg: true };
}

/**
 * שינויי מחיר בטווח, לק״ג. המחיר שרשום היום במחסן הוא נקודת האמת: הולכים מהחדש לישן,
 * ומחיר שרחוק יותר מפי 1.67 מהמחיר שאחריו לא נספר (כנראה טעות) — אלא אם המחיר שלפניו
 * מאשר אותו (מעבר אמיתי לרמה אחרת; אז לא משווים מעבר לנקודה הזו).
 * מחזיר { changes, suspicious }: שינויים אמיתיים, ומחירים חשודים שכדאי לבדוק.
 */
export function priceChangesInRange(history, materials, from, to) {
  const matById = new Map((materials || []).map((m) => [Number(m.id), m]));
  const byMat = new Map();
  for (const row of history || []) {
    const id = Number(row?.rawMaterialId);
    const date = historyDate(row);
    if (!id || !date || date > to) continue;
    const norm = historyPricePerKg(row?.price, matById.get(id));
    if (!norm) continue;
    if (!byMat.has(id)) byMat.set(id, []);
    byMat.get(id).push({ date, price: norm.value, perKg: norm.perKg, raw: Number(row.price), at: String(row.createdAt || '') });
  }
  const changes = [];
  const suspicious = [];
  for (const [id, rows] of byMat) {
    const mat = matById.get(id);
    const name = mat?.name || `חומר #${id}`;
    rows.sort((a, b) => b.date.localeCompare(a.date) || b.at.localeCompare(a.at)); // מהחדש לישן
    const accepted = [];
    const rejected = [];
    let anchor = materialPricePerKg(mat);
    let pending = null;
    let segEnd = null; // כמה מחירים (מהחדש) שייכים לרמה הנוכחית
    for (const row of rows) {
      if (anchor == null || within(row.price, anchor)) {
        accepted.push(row);
        anchor = row.price;
        pending = null;
      } else if (pending && within(row.price, pending.price)) {
        rejected.pop();
        if (segEnd == null && accepted.length) segEnd = accepted.length;
        accepted.push(pending, row);
        anchor = row.price;
        pending = null;
      } else {
        pending = row;
        rejected.push(row);
      }
    }
    const badInRange = rejected.filter((r) => r.date >= from);
    if (badInRange.length) {
      suspicious.push({ rawMaterialId: id, name, prices: badInRange.reverse().map((r) => ({ date: r.date, price: r.raw })) });
    }
    const usable = segEnd ? accepted.slice(0, segEnd) : accepted;
    const current = usable[0];
    if (!current || current.date < from) continue;
    const base = usable.find((r) => r.date < from) || (usable.length > 1 ? usable[usable.length - 1] : null);
    if (!base || base === current || Math.abs(current.price - base.price) < 0.005) continue;
    changes.push({
      rawMaterialId: id,
      name,
      oldPrice: round(base.price, 2),
      newPrice: round(current.price, 2),
      perKg: current.perKg,
      oldDate: base.date,
      newDate: current.date,
      changePct: round(((current.price - base.price) / base.price) * 100, 1),
    });
  }
  changes.sort((a, b) => Math.abs(b.changePct) - Math.abs(a.changePct));
  return { changes, suspicious };
}

/** השפעה בשקלים לחודש: ק״ג שנצרכו ב-30 יום × ההפרש לק״ג. רק כשהמחיר הוא לק״ג. */
export function monthlyPriceImpact(change, usageKg) {
  const kg = Number(usageKg);
  if (!(kg > 0) || !change?.perKg) return null;
  return round((change.newPrice - change.oldPrice) * kg);
}

function median(nums) {
  const arr = nums.filter((n) => Number.isFinite(n)).sort((a, b) => a - b);
  if (!arr.length) return null;
  const mid = Math.floor(arr.length / 2);
  return arr.length % 2 ? arr[mid] : (arr[mid - 1] + arr[mid]) / 2;
}

/**
 * זמני תזרימים: אצוות שהסתיימו בטווח, לפי תזרים — כמה, זמן רגיל (חציון — לא מושפע מאצווה
 * שנשכחה פתוחה), והאחרונה. durationOf מקבל אצווה ומחזיר מילישניות.
 */
export function flowDurations(runs, from, to, durationOf) {
  const groups = new Map();
  for (const run of runs || []) {
    if (!run || run.status !== 'completed' || !run.completedAt) continue;
    const day = String(run.completedAt).slice(0, 10);
    if (day < from || day > to) continue;
    const ms = durationOf(run);
    if (!(ms > 0)) continue;
    const name = String(run.flowName || '').trim() || 'תזרים בלי שם';
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push({ run, ms, at: String(run.completedAt) });
  }
  return [...groups.entries()].map(([name, list]) => {
    list.sort((a, b) => a.at.localeCompare(b.at));
    const usual = median(list.map((x) => x.ms));
    const last = list[list.length - 1];
    return {
      name,
      count: list.length,
      usualMs: usual,
      lastMs: last.ms,
      lastBatch: last.run.processBatchCode || last.run.batchNumber || '',
      slower: list.length >= 3 && usual > 0 && last.ms > usual * 1.3,
      isProcess: last.run.flowKind === 'process',
    };
  }).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'he'));
}

/**
 * השבוע מול הרגיל (ומול תוכנית אם נרשמה): לכל מוצר — כמה יוצר השבוע, ממוצע 8 השבועות
 * הקודמים, וכמה תוכנן. weekStart = יום ראשון.
 */
export function weekVsUsual(entries, productMap, weekStart, upTo, planItems = [], weeks = 8) {
  const weekEnd = addDays(weekStart, 6);
  const end = upTo && upTo < weekEnd ? upTo : weekEnd;
  const histFrom = addDays(weekStart, -7 * weeks);
  const plan = new Map((planItems || []).map((i) => [Number(i.productId), Number(i.plannedPortions) || 0]));
  const rows = new Map();
  const row = (pid) => {
    if (!rows.has(pid)) {
      const product = mapGetById(productMap, pid);
      rows.set(pid, { productId: pid, name: product?.name || `#${pid}`, week: 0, hist: 0, weeksActive: new Set(), plan: plan.get(pid) || 0 });
    }
    return rows.get(pid);
  };
  for (const e of entries || []) {
    const d = String(e?.date || '').slice(0, 10);
    const pid = Number(e?.productId);
    const qty = Number(e?.quantity) || 0;
    if (!pid || !d || e?.isWaste) continue;
    if (d >= weekStart && d <= end) row(pid).week += qty;
    else if (d >= histFrom && d < weekStart) {
      const r = row(pid);
      r.hist += qty;
      const idx = Math.floor(dayCount(histFrom, d) / 7.0001);
      r.weeksActive.add(idx);
    }
  }
  for (const pid of plan.keys()) row(pid);
  // שבוע עבודה ≈ 5 ימים (א׳–ה׳). באמצע השבוע משווים למה שצפוי עד עכשיו, לא לשבוע שלם.
  const elapsed = Math.min(5, dayCount(weekStart, end));
  const share = elapsed / 5;
  const out = [...rows.values()].map((r) => {
    const usual = round(r.hist / weeks, 1);
    const expected = round(usual * share, 1);
    const regular = r.weeksActive.size >= Math.ceil(weeks / 2);
    let flag = '';
    if (r.plan > 0) flag = r.week >= r.plan ? 'plan-ok' : 'plan-short';
    else if (regular && r.week === 0 && elapsed >= 3) flag = 'missing';
    else if (expected > 0 && r.week > expected * 1.25) flag = 'up';
    else if (expected > 0 && r.week > 0 && r.week < expected * 0.75) flag = 'down';
    return {
      productId: r.productId, name: r.name, week: round(r.week, 1), usual, expected, plan: r.plan, regular, flag,
    };
  }).filter((r) => r.week > 0 || r.plan > 0 || r.regular);
  return {
    weekStart, end, fullWeek: end === weekEnd, elapsedDays: elapsed,
    hasPlan: plan.size > 0,
    rows: out.sort((a, b) => (b.week - a.week) || (b.usual - a.usual)),
  };
}
