/**
 * עלות אמיתית למוצר, מחיר רצפה ומחיר מומלץ. חישוב בלבד: לא נוגע במסד ולא שומר כלום.
 * (עלות שכר ותוצאות שנגזרות ממנה לא נשמרות: מוצרים והגדרות פתוחים לכל המשתמשים.)
 *
 * חומרים ואריזה: העלות ששמורה במוצר. עבודה: עובדים × דקות לאצווה, כפי שנרשם בתזרים,
 * ועוד החלק מתזרימי החומרים שנכנסו לאצווה. הוצאות כלליות: לפי ק״ג.
 */
import {
  productHasCost, productLineValue, productUnitCost, entryQuantityForProduct, isWasteProductionRecord,
} from './calc.js?v=808';
import { roundMoney } from './validators.js?v=808';

export const DEFAULT_TARGET_PCT = 15;
/** חלק מהשעות ששולמו שבאמת עובדים בו על מוצר. השאר: הפסקות, ניקיון, מעברים */
export const PRACTICAL_SHARE = 0.8;
export const MAX_MONTHS = 3;

const num = (v) => Number(v) || 0;
const monthOf = (d) => String(d || '').slice(0, 7);
const isKgPriced = (p) => p?.priceUnit === 'kg' || p?.priceUnit === 'kg_with_units';

/** ק״ג ביחידת רישום אחת. weights: מזהה מוצר ← ק״ג לפי ההרכב */
export function unitKg(product, weights = new Map()) {
  if (isKgPriced(product)) return 1;
  return num(weights.get(Number(product?.id))) || num(product?.unitWeightKg);
}

/** מחיר מומלץ כך שהרווח הוא targetPct מהמחיר (לא תוספת על העלות) */
export function recommendedPrice(cost, targetPct = DEFAULT_TARGET_PCT) {
  const t = Math.min(90, Math.max(0, num(targetPct))) / 100;
  return cost > 0 ? roundMoney(cost / (1 - t)) : null;
}

/** רווח ליחידה במחיר מסוים */
export function profitAtPrice(price, cost) {
  const profit = num(price) - num(cost);
  return { profit: roundMoney(profit), pct: num(price) > 0 ? Math.round((profit / num(price)) * 1000) / 10 : null };
}

/** יום העבודה, וכמה עובדים אם לא נרשם אחרת בתזרים (קבע יוגב, 26.12.2026) */
export const DAY_START = 6;
export const DAY_END = 16;
/** הפסקה, בדקות מתחילת היממה: 12:00–12:30 */
export const BREAK_START = 12 * 60;
export const BREAK_END = 12 * 60 + 30;
export const DEFAULT_WORKERS = { product: 5, process: 2 };
/** אצווה שנפתחה ונסגרה בתוך פחות מזה תועדה בדיעבד, ואז השעון שלה לא אומר כלום */
const BACKFILL_MINUTES = 30;

export const flowWorkers = (flow) => num(flow?.workers) || DEFAULT_WORKERS[flow?.flowKind === 'process' ? 'process' : 'product'];

const localDay = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const at = (iso) => {
  const d = iso ? new Date(iso) : null;
  return d && !Number.isNaN(d.getTime()) ? { day: localDay(d), minute: d.getHours() * 60 + d.getMinutes(), time: d.getTime() } : null;
};

/**
 * דקות שעון לכל אצווה, מתוך התזרימים. נספרים רק ימים שבהם נרשם בה משהו (פתיחה, סגירת שלב, ייצור),
 * ורק בין 06:00 ל-16:00, בלי ההפסקה. ביום הפתיחה מתחילים מהפתיחה, וביום הסגירה עוצרים בסגירה.
 * אותו צוות עובד על הכול, ולכן כל דקה מתחלקת שווה בין האצוות שפעילות בה.
 */
export function autoRunMinutes(runs, steps = [], entries = []) {
  const days = new Map();
  const byId = new Map(runs.map((r) => [Number(r.id), r]));
  const mark = (run, day) => {
    if (!run || !day) return;
    if (!days.has(day)) days.set(day, new Set());
    days.get(day).add(run);
  };
  for (const r of runs) {
    mark(r, at(r.startedAt)?.day);
    mark(r, at(r.completedAt)?.day);
  }
  for (const s of steps) mark(byId.get(Number(s.runId)), at(s.completedAt)?.day);
  for (const e of entries) mark(byId.get(Number(e.runId)), String(e.date || '').slice(0, 10));

  const out = new Map();
  const from = DAY_START * 60;
  const to = DAY_END * 60;
  for (const [day, active] of days) {
    const spans = [];
    for (const run of active) {
      const open = at(run.startedAt);
      const close = at(run.completedAt);
      const backfilled = open && close && close.time - open.time < BACKFILL_MINUTES * 60000;
      let a = from;
      let b = to;
      if (!backfilled) {
        if (open?.day === day) a = Math.max(from, open.minute);
        if (close?.day === day) b = Math.min(to, close.minute);
      }
      if (b > a) spans.push({ id: Number(run.id), a, b });
    }
    const cuts = [...new Set([BREAK_START, BREAK_END, ...spans.flatMap((s) => [s.a, s.b])])].sort((x, y) => x - y);
    for (let i = 1; i < cuts.length; i += 1) {
      if (cuts[i - 1] >= BREAK_START && cuts[i] <= BREAK_END) continue;
      const now = spans.filter((s) => s.a <= cuts[i - 1] && s.b >= cuts[i]);
      for (const s of now) out.set(s.id, (out.get(s.id) || 0) + (cuts[i] - cuts[i - 1]) / now.length);
    }
  }
  return out;
}

/** דקות עבודה של אצווה: עובדים × (דקות שנרשמו ביד בתזרים, ואם אין, מה שחושב מהתזרים) */
export function ownMinutes(flow, clockMinutes) {
  const minutes = num(flow?.workMinutes) || num(clockMinutes);
  return minutes > 0 ? flowWorkers(flow) * minutes : null;
}

/** דקות עבודה לכל אצווה: של התזרים שלה, ועוד החלק מכל אצוות חומר שנכנסה אליה */
export function runMinutesCalculator(runs, flows, clock = new Map()) {
  const flowById = new Map(flows.map((f) => [Number(f.id), f]));
  const inputs = new Map();
  for (const src of runs) {
    const allocs = src.processAllocations || [];
    if (!allocs.length) continue;
    const allocated = allocs.reduce((s, a) => s + num(a.kg), 0);
    const out = Math.max(num(src.outputKg), allocated);
    if (!(out > 0)) continue;
    for (const a of allocs) {
      const to = Number(a.productRunId || a.consumerRunId);
      if (!to) continue;
      if (!inputs.has(to)) inputs.set(to, []);
      inputs.get(to).push({ src, share: num(a.kg) / out });
    }
  }
  const memo = new Map();
  const calc = (run, seen) => {
    const id = Number(run.id);
    if (memo.has(id)) return memo.get(id);
    if (seen.has(id)) return { minutes: 0, missing: [] };
    const next = new Set(seen).add(id);
    const own = ownMinutes(flowById.get(Number(run.flowId)), clock.get(id));
    let minutes = own || 0;
    const missing = own == null ? [Number(run.flowId) || 0] : [];
    for (const { src, share } of inputs.get(id) || []) {
      const part = calc(src, next);
      minutes += part.minutes * share;
      missing.push(...part.missing);
    }
    const result = { minutes, missing: [...new Set(missing)] };
    memo.set(id, result);
    return result;
  };
  return (run) => calc(run, new Set());
}

/** חודשים מלאים (ייצור + מאזן + שכר), מהחדש לישן, עד MAX_MONTHS */
export function completeMonths(producedMonths, finance = {}, payroll = {}) {
  return [...new Set(producedMonths)]
    .filter((m) => finance[m] && (num(finance[m].expenses?.payroll) > 0 || num(payroll[m]?.employerCost) > 0))
    .sort().reverse().slice(0, MAX_MONTHS);
}

/** השכר וההוצאות הכלליות של החודשים. שכר שמופיע גם במאזן וגם בדוח המעסיק נספר פעם אחת */
export function periodExpenses(months, finance, payroll) {
  const out = { payroll: 0, hours: 0, overhead: [], unclassified: 0 };
  let allHours = months.length > 0;
  for (const m of months) {
    const f = finance[m];
    const pay = payroll[m];
    out.payroll += num(f.expenses?.payroll) || num(pay?.employerCost);
    if (num(pay?.hours) > 0) out.hours += num(pay.hours); else allHours = false;
    out.unclassified += f.unclassified?.length || 0;
    for (const a of f.accounts || []) {
      if (!['materials', 'packaging', 'payroll'].includes(a.category)) out.overhead.push(a);
    }
  }
  if (!allHours) out.hours = 0;
  return out;
}

/** שיוך הוצאה: { type: 'category' | 'product', name }. לפי שם, כי המספר המקומי שונה בין מכשירים */
const sameName = (a, b) => String(a || '').trim() === String(b || '').trim();
const assignedTo = (account, product) => sameName(account.assignTo.name, account.assignTo.type === 'category' ? product.categoryName : product.name);

/**
 * finance / payroll: לפי חודש, מ-finance-profit.js. fallbackMonths: החלון כשאין עדיין דוחות.
 * מחזיר שורה לכל מוצר פעיל או שיוצר בתקופה, ומה חסר.
 */
export function computeTrueCosts({
  products = [], entries = [], runs = [], steps = [], flows = [], weights = new Map(),
  finance = {}, payroll = {}, fallbackMonths = [], targetPct = DEFAULT_TARGET_PCT,
} = {}) {
  const productById = new Map(products.map((p) => [Number(p.id), p]));
  const months = completeMonths(entries.map((e) => monthOf(e.date)), finance, payroll);
  const hasReports = months.length > 0;
  const window = new Set(hasReports ? months : fallbackMonths);
  const runById = new Map(runs.map((r) => [Number(r.id), r]));
  const minutesOf = runMinutesCalculator(runs, flows, autoRunMinutes(runs, steps, entries));

  // כל הרישומים של אצווה, כדי לחלק את הדקות שלה גם אם היא נמשכה על פני שני חודשים
  const lines = [];
  const byRun = new Map();
  for (const e of entries) {
    const product = productById.get(Number(e.productId));
    const qty = product ? entryQuantityForProduct(e.quantity, product) : null;
    if (qty == null) continue;
    const line = { e, product, qty, kg: qty * unitKg(product, weights), run: runById.get(Number(e.runId)) || null };
    lines.push(line);
    if (line.run) {
      if (!byRun.has(line.run.id)) byRun.set(line.run.id, { kg: 0, qty: 0, noKg: false });
      const t = byRun.get(line.run.id);
      t.kg += line.kg;
      t.qty += qty;
      if (!(line.kg > 0)) t.noKg = true;
    }
  }

  const made = new Map();
  const missingFlowIds = new Set();
  for (const { e, product, qty, kg, run } of lines) {
    if (!window.has(monthOf(e.date))) continue;
    const id = Number(product.id);
    if (!made.has(id)) made.set(id, { good: 0, waste: 0, kg: 0, minutes: 0, noMinutes: false });
    const m = made.get(id);
    if (isWasteProductionRecord(e, product)) m.waste += qty; else m.good += qty;
    m.kg += kg;
    if (!run) { m.noMinutes = true; continue; }
    const r = minutesOf(run);
    const t = byRun.get(run.id);
    // מוצר בלי משקל באצווה: מחלקים לפי כמות
    m.minutes += r.minutes * (t.noKg ? qty / t.qty : kg / t.kg);
    if (r.missing.length) {
      m.noMinutes = true;
      r.missing.forEach((f) => missingFlowIds.add(f));
    }
  }

  // אצוות חומר בלי שיוך: הדקות שלהן לא מגיעות לאף מוצר
  const kindOf = new Map(flows.map((f) => [Number(f.id), f.flowKind]));
  const looseRuns = runs.filter((r) => (r.flowKind || kindOf.get(Number(r.flowId))) === 'process'
    && window.has(monthOf(r.date || r.startedAt)) && !(r.processAllocations || []).length).length;

  // רק מה שיש לו יחידות טובות יכול לשאת הוצאות
  const carriers = [...made].filter(([, m]) => m.good > 0);
  const totalKg = carriers.reduce((s, [, m]) => s + m.kg, 0);
  const totalMinutes = carriers.reduce((s, [, m]) => s + m.minutes, 0);
  const exp = hasReports ? periodExpenses(months, finance, payroll) : null;
  const laborReady = !!exp && !missingFlowIds.size && totalMinutes > 0;

  let usedPay = 0;
  let idlePay = 0;
  let over = false;
  if (laborReady) {
    const ratePerMinute = exp.hours > 0 ? exp.payroll / (exp.hours * 60 * PRACTICAL_SHARE) : null;
    usedPay = ratePerMinute == null ? exp.payroll : Math.min(exp.payroll, ratePerMinute * totalMinutes);
    idlePay = exp.payroll - usedPay;
    over = exp.hours > 0 && totalMinutes > exp.hours * 60;
  }

  const lostAssign = new Set();
  const overhead = new Map(carriers.map(([id]) => [id, { all: 0, variable: 0 }]));
  if (exp) {
    for (const account of exp.overhead) {
      const own = account.assignTo ? carriers.filter(([id]) => assignedTo(account, productById.get(id))) : [];
      // שויך למוצר שלא יוצר בתקופה: חוזר לחלוקה הכללית, כדי שלא ייעלם
      if (account.assignTo && !own.length) lostAssign.add(account.name || account.code);
      const group = own.length ? own : carriers;
      const kg = group.reduce((s, [, m]) => s + m.kg, 0);
      if (!(kg > 0)) continue;
      for (const [id, m] of group) {
        const part = account.amount * (m.kg / kg);
        const o = overhead.get(id);
        o.all += part;
        if (account.behavior === 'variable') o.variable += part;
      }
    }
  }

  const rows = products.filter((p) => p.active !== false || made.has(Number(p.id))).map((p) => {
    const m = made.get(Number(p.id)) || null;
    const good = m?.good || 0;
    const per = (x) => (good > 0 ? x / good : 0);
    const direct = productUnitCost(p);
    const price = productLineValue(p, 1);
    const kg = unitKg(p, weights);
    const target = p.targetMarginPct != null ? num(p.targetMarginPct) : num(targetPct);
    const missing = [];
    if (!productHasCost(p)) missing.push('cost');
    if (!(num(p.packagingCost) > 0)) missing.push('packaging');
    if (!(price > 0)) missing.push('price');
    if (!(kg > 0)) missing.push('weight');
    if (!(good > 0)) missing.push('production');
    else if (m.noMinutes) missing.push('minutes');
    if (!hasReports) missing.push('reports');
    const row = {
      id: Number(p.id), product: p, name: p.name || '', price, target, kg, good, missing,
      raw: num(p.rawMaterialsCost), packaging: num(p.packagingCost), extra: num(p.additionalCosts), direct,
      waste: per((m?.waste || 0) * direct),
      minutes: good > 0 && !m.noMinutes ? m.minutes / good : null,
      labor: null, idle: null, overhead: null, full: null, redLine: null, recommended: null, margin: null, status: 'missing',
      left: price > 0 && productHasCost(p) ? roundMoney(price - direct) : null,
    };
    if (good > 0 && laborReady && !m.noMinutes) {
      row.labor = per(usedPay * (m.minutes / totalMinutes));
      row.idle = per(idlePay * (m.minutes / totalMinutes));
    }
    if (good > 0 && exp && kg > 0) row.overhead = per(overhead.get(row.id).all);
    // בלי כל הרכיבים אין רצפה: מספר חלקי היה נראה סופי
    if (row.labor != null && row.overhead != null && productHasCost(p)) {
      const base = direct + row.waste + row.labor;
      const full = base + row.idle + row.overhead;
      row.full = roundMoney(full);
      row.redLine = roundMoney(base + per(overhead.get(row.id).variable));
      row.recommended = recommendedPrice(full, target);
      if (price > 0) {
        row.margin = profitAtPrice(price, full);
        row.status = price < row.redLine ? 'red' : price < row.full ? 'loss' : price < row.recommended ? 'low' : 'ok';
      }
    }
    return row;
  });

  // בדיקת התאמה: מה שחולק למוצרים מול מה שיש בדוחות
  let check = null;
  if (exp) {
    const expected = exp.payroll + exp.overhead.reduce((s, a) => s + a.amount, 0);
    const spread = rows.reduce((s, r) => s + r.good * (num(r.labor) + num(r.idle) + num(r.overhead)), 0);
    check = { expected: roundMoney(expected), spread: roundMoney(spread), ok: Math.abs(expected - spread) <= Math.max(1, Math.abs(expected) * 0.01) };
  }

  return {
    rows,
    months: [...window].sort(),
    hasReports,
    laborReady,
    missingFlowIds: [...missingFlowIds],
    looseRuns,
    check,
    over,
    noHours: !!exp && !(exp.hours > 0),
    lostAssign: [...lostAssign],
    unclassified: exp?.unclassified || 0,
    utilization: exp?.hours > 0 && laborReady ? Math.round((totalMinutes / (exp.hours * 60)) * 100) : null,
  };
}
