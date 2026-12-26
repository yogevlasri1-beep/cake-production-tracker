/**
 * תובנות (שלב 2 בתוכנית הדוחות): למה הרווח השתנה, מפת מוצרים, «מה אם» ואמינות הנתונים.
 * חישובים בלבד: בלי מסך, בלי כתיבה, ובלי לשנות מחירים.
 * השורות מגיעות מ-summarizePeriod, ולכן הסכומים זהים לעמדת הדוחות.
 */
import { formatMoney } from './utils.js?v=805';
import { addDays, materialPricePerKg } from './report-overview.js?v=805';

const money = (n) => formatMoney(Math.round(Number(n) || 0));
/** סכום עם סימן, כטקסט פשוט: התווים הנסתרים שומרים את הסימן משמאל לסכום גם בתוך עברית */
export const signed = (n) => `\u2066${n < 0 ? '−' : '+'}\u2060${money(Math.abs(n))}\u2069`;

export const EFFECTS = {
  quantity: 'כמות הייצור',
  mix: 'סוג המוצרים שיוצרו',
  price: 'מחיר ללקוח',
  cost: 'עלות ליחידה',
  waste: 'פחת',
};

/** כמה תקופות (שבועות) → שורה אחת לכל מוצר, ממוצע לתקופה. רק מוצרים שנכנסים לרווח */
function combine(rows, periods = 1) {
  const out = new Map();
  for (const r of rows || []) {
    if (!r.complete) continue;
    const x = out.get(r.productId) || { name: r.name, product: r.product, qty: 0, waste: 0, value: 0, cost: 0 };
    x.qty += r.qty / periods;
    x.waste += r.wasteQty / periods;
    x.value += r.value / periods;
    x.cost += r.cost / periods;
    out.set(r.productId, x);
  }
  return out;
}

/**
 * מפרק את ההפרש ברווח (לפני שכר והוצאות) לסיבות. הסכום של כל הסיבות = ההפרש בדיוק.
 *  כמות: אילו ייצרנו יותר/פחות מהכול באותו יחס. סוג המוצרים: השאר של שינוי הכמויות (כולל מוצר חדש או שהופסק).
 *  מחיר / עלות: ההפרש ליחידה כפול הכמות עכשיו. פחת: העלות של מה שנזרק.
 * null = אין תקופה להשוות אליה.
 */
export function explainChange(curRows, baseRows, periods = 1) {
  const now = combine(curRows);
  const was = combine(baseRows, periods);
  const profitOf = (m) => [...m.values()].reduce((t, r) => t + r.value - r.cost, 0);
  const baseValue = [...was.values()].reduce((t, r) => t + r.value, 0);
  if (!(baseValue > 0) || !now.size) return null;
  const base = profitOf(was);
  const current = profitOf(now);

  let volume = 0; // הכמות של עכשיו במחירים של אז
  let price = 0;
  let cost = 0;
  let waste = 0;
  const top = { price: null, cost: null };
  const keep = (key, name, effect) => {
    if (Math.abs(effect) >= 1 && Math.abs(effect) > Math.abs(top[key]?.effect || 0)) top[key] = { name, effect };
  };
  const products = [];
  for (const id of new Set([...now.keys(), ...was.keys()])) {
    const a = was.get(id);
    const b = now.get(id);
    const unitPrice = (r) => (r?.qty > 0 ? r.value / r.qty : null);
    const unitCost = (r) => (r && r.qty + r.waste > 0 ? r.cost / (r.qty + r.waste) : null);
    const qty = b?.qty || 0;
    const p1 = unitPrice(b) ?? unitPrice(a) ?? 0;
    const p0 = unitPrice(a) ?? p1;
    const c1 = unitCost(b) ?? unitCost(a) ?? 0;
    const c0 = unitCost(a) ?? c1;
    volume += qty * p0;
    price += qty * (p1 - p0);
    cost -= qty * (c1 - c0);
    waste -= (b?.waste || 0) * c1 - (a?.waste || 0) * c0;
    keep('price', (b || a).name, qty * (p1 - p0));
    keep('cost', (b || a).name, -qty * (c1 - c0));
    products.push({
      productId: id, name: (b || a).name, product: (b || a).product, qty, usual: a?.qty || 0,
      diff: Math.round((b ? b.value - b.cost : 0) - (a ? a.value - a.cost : 0)),
    });
  }
  const total = current - base;
  const wasteBase = [...was.values()].reduce((t, r) => t + (r.qty + r.waste > 0 ? (r.cost / (r.qty + r.waste)) * r.waste : 0), 0);
  const quantity = (base + wasteBase) * (volume / baseValue - 1);
  const mix = total - quantity - price - cost - waste;
  const effects = Object.entries({ quantity, mix, price, cost, waste })
    .map(([key, amount]) => ({ key, label: EFFECTS[key], amount: Math.round(amount), top: top[key]?.name || '' }))
    .filter((e) => Math.abs(e.amount) >= 1)
    .sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount));
  return {
    base: Math.round(base), current: Math.round(current), total: Math.round(total),
    pct: base > 0 ? Math.round((total / base) * 100) : null,
    effects,
    products: products.filter((x) => Math.abs(x.diff) >= 1).sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff)).slice(0, 5),
  };
}

/** משפט אחד. שינוי של פחות מ-3% = בלי משפט */
export function whyText(x) {
  if (!x?.effects.length || (x.pct != null && Math.abs(x.pct) < 3)) return '';
  const big = x.effects.filter((e) => Math.abs(e.amount) >= Math.abs(x.total) * 0.1).slice(0, 3);
  return `נשאר ${x.total < 0 ? 'פחות' : 'יותר'} ב-${money(Math.abs(x.total))}. בעיקר: ${big.map((e) => `${e.label} ${signed(e.amount)}`).join(', ')}.`;
}

/* ───────────── מפת מוצרים ───────────── */

export const MAP_GROUPS = [
  { key: 'keep', title: 'להמשיך', why: 'מיוצרים הרבה, ונשאר מהם הרבה' },
  { key: 'price', title: 'לבדוק מחיר', why: 'מיוצרים הרבה, אבל נשאר מהם פחות מהממוצע' },
  { key: 'promote', title: 'לקדם', why: 'מיוצרים מעט, אבל נשאר מהם הרבה' },
  { key: 'consider', title: 'לשקול', why: 'מיוצרים מעט, ונשאר מהם פחות מהממוצע' },
];
/** פחות מוצרים מזה — אין «הרבה» ו«מעט» */
export const MAP_MIN = 4;

/**
 * «הרבה» = שווי של לפחות 70% מהממוצע למוצר (לפי שווי, כי אי אפשר להשוות פלטה לעוגייה או לק״ג).
 * «נשאר הרבה» = אחוז לפחות כמו הממוצע של כל הייצור.
 */
export function productMapGroups(rows) {
  const list = (rows || []).filter((r) => r.complete && r.qty > 0 && r.value > 0);
  const usable = list.filter((r) => r.status !== 'suspect');
  if (usable.length < MAP_MIN) return null;
  const value = usable.reduce((t, r) => t + r.value, 0);
  const avgPct = (usable.reduce((t, r) => t + r.profit, 0) / value) * 100;
  const minValue = (value / usable.length) * 0.7;
  const groups = { keep: [], price: [], promote: [], consider: [] };
  for (const r of usable) {
    const pct = (r.profit / r.value) * 100;
    const good = pct >= avgPct;
    groups[r.value >= minValue ? (good ? 'keep' : 'price') : (good ? 'promote' : 'consider')]
      .push({ productId: r.productId, name: r.name, value: r.value, pct: Math.round(pct) });
  }
  Object.values(groups).forEach((g) => g.sort((a, b) => b.value - a.value));
  return {
    avgPct: Math.round(avgPct), minValue: Math.round(minValue), groups, skipped: (rows || []).filter((r) => r.value > 0).length - usable.length,
  };
}

/* ───────────── מה אם ───────────── */

/** מה אפשר לשנות: חומרים שנצרכו (ק״ג) ומוצרים שיוצרו, ב-30 הימים האחרונים */
export function whatIfItems({ materials = [], usage = new Map(), rows = [] }) {
  const mats = materials.map((m) => ({ id: Number(m.id), name: m.name, price: materialPricePerKg(m), kg: Number(usage.get(Number(m.id))) || 0 }))
    .filter((m) => m.price > 0 && m.kg > 0).sort((a, b) => b.price * b.kg - a.price * a.kg);
  const products = rows.filter((r) => r.complete && r.qty > 0)
    .map((r) => ({ id: r.productId, name: r.name, qty: r.qty, value: r.value, profit: r.profit, unit: unitsPerPrice(r.product) }))
    .sort((a, b) => b.value - a.value);
  return { materials: mats, products };
}

/** «ק״ג» כשהמחיר ללקוח הוא לק״ג, אחרת «יח׳» */
const unitsPerPrice = (p) => (p?.priceUnit === 'kg' || p?.priceUnit === 'kg_with_units' ? 'kg' : 'unit');

/** חומר: אחוז שינוי במחיר → כמה פחות/יותר נשאר בחודש, אם הייצור נשאר אותו דבר */
export function whatIfMaterial(item, pct) {
  const change = Number(pct) || 0;
  const monthly = item.price * item.kg;
  return { monthly: Math.round(monthly), effect: -Math.round(monthly * (change / 100)), newPrice: Math.round(item.price * (1 + change / 100) * 100) / 100 };
}

/** מוצר: שינוי בשקלים ליחידה → כמה נשאר בחודש, אם הכמות נשארת אותו דבר */
export function whatIfProduct(item, shekels) {
  const effect = Math.round(item.qty * (Number(shekels) || 0));
  const value = item.value + effect;
  const pct = (profit, v) => (v > 0 ? Math.round((profit / v) * 100) : null);
  return { effect, pctBefore: pct(item.profit, item.value), pctAfter: pct(item.profit + effect, value) };
}

/* ───────────── אמינות ───────────── */

/** ימי עבודה (א׳ עד ה׳) בלי שום רישום ייצור, עד אתמול. היום עוד לא נגמר */
export function daysWithoutEntries(entries, from, to, today) {
  const has = new Set((entries || []).map((e) => String(e.date || '').slice(0, 10)));
  const last = to >= today ? addDays(today, -1) : to;
  const out = [];
  for (let d = from; d <= last; d = addDays(d, 1)) {
    if (new Date(`${d}T12:00:00Z`).getUTCDay() < 5 && !has.has(d)) out.push(d);
  }
  return out;
}

/** מה מהחוסרים של «הזנת דאטה» משנה את המספרים בדוחות */
const NUMBER_GAPS = [
  ['product-price', 'מחיר ללקוח', 'המוצר לא נספר ברווח'],
  ['composition', 'הרכב של מוצר', 'בלי הרכב אין עלות'],
  ['material-price', 'מחיר חומר גלם', 'העלות יוצאת נמוכה מדי'],
  ['packaging-price', 'מחיר אריזה', 'העלות יוצאת נמוכה מדי'],
  ['finance-tb', 'מאזן בוחן', 'בלעדיו אין רווח אמיתי'],
  ['finance-payroll', 'דוח מעסיק', 'בלעדיו אין רווח אמיתי'],
];

/** שורות הבדיקה: { title, ok, text, why, go } */
export function reliabilityRows({ missingDays = [], suspicious = [], gaps = null }) {
  const day = (iso) => `${Number(iso.slice(8))}.${Number(iso.slice(5, 7))}`;
  const names = (list) => list.slice(0, 3).join(', ') + (list.length > 3 ? ` ועוד ${list.length - 3}` : '');
  const rows = [
    {
      title: 'רישום ייצור', ok: !missingDays.length, why: 'יום בלי רישום לא נספר. אם לא עבדתם בו, הכול בסדר',
      text: `אין רישום ב-${names([...missingDays].reverse().map(day))}`,
    },
    {
      title: 'מחירי חומרים לא הגיוניים', ok: !suspicious.length, why: 'לא נספרו בהתייקרויות. מתקנים בהיסטוריית המחירים של החומר',
      text: names(suspicious.map((s) => s.name)), go: suspicious.length ? { to: 'material', id: suspicious[0].rawMaterialId } : null,
    },
  ];
  const tasks = new Map((gaps?.stations || []).flatMap((s) => s.tasks).map((t) => [t.id, t]));
  for (const [id, title, why] of NUMBER_GAPS) {
    const t = tasks.get(id);
    if (!t) continue;
    const single = id.startsWith('finance');
    rows.push({ title: single ? t.title : title, ok: !t.missing.length, why, text: single ? 'עוד לא הועלה' : `חסר: ${names(t.missing.map((m) => m.label))}`, go: t.missing[0]?.go || null });
  }
  return rows.sort((a, b) => Number(a.ok) - Number(b.ok));
}
