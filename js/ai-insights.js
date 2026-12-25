/**
 * עוזר AI לדוחות. הכללים:
 *  1. סכומים וכמויות לא נשלחים. במקומם נשלח [[1]], [[2]]…, והאפליקציה ממלאת אותם כאן אחרי התשובה.
 *  2. מספר בתשובה שלא היה בעובדות שנשלחו = התשובה נפסלת.
 *  3. בשאלות ה-AI רק בוחר חישוב מרשימה סגורה. את התשובה מחשבת וכותבת האפליקציה.
 *  4. בלי AI (כבוי, אין אינטרנט, תקלה) הכול ממשיך לעבוד.
 */
import { formatMoney } from './utils.js?v=796';
import {
  addDays, changePct, entriesInRange, materialPricePerKg, overviewPeriodRange, priceChangesInRange, summarizePeriod,
} from './report-overview.js?v=796';
import { explainChange, whyText } from './insights.js?v=796';
import { mapGetById } from './calc.js?v=796';

export const AI_PATH = '/api/insights-ai';
export const AI_SETTING = 'aiInsightsOff';
export const AI_FEATURES = {
  summary: 'ניסוח הערה לדוח למנכ״ל',
  question: 'שאלות בכתיבה חופשית',
  reasons: 'סיבות אפשריות לשינוי',
};

const text = (v) => String(v ?? '').trim();
const money = (n) => formatMoney(Math.round(Number(n) || 0));
const numText = (n) => (Number(n) || 0).toLocaleString('he-IL', { maximumFractionDigits: 1 });
const pctWord = (n) => (n === 0 ? 'בלי שינוי' : `${Math.abs(n)}% ${n > 0 ? 'יותר' : 'פחות'}`);

/* ───────────── הסתרת סכומים ובדיקת התשובה ───────────── */

const AMOUNTS = /\u2066?[+−]?\u2060?₪\s?[\u200e\u200f]?-?[\d,]+(?:\.\d+)?\u2069?|\d[\d,]*(?:\.\d+)? (?:יח׳|ק״ג)/g;
const NUMBERS = /\d+(?:[.,/]\d+)*\s?%?/g;

/** דף עובדות: lines נשלחים, values נשארים במכשיר */
export function factSheet(lines, names = []) {
  const values = [];
  const masked = lines.filter(Boolean).map((line) => line.replace(AMOUNTS, (v) => {
    values.push(v);
    return `[[${values.length}]]`;
  }));
  return { lines: masked, values, names: [...new Set(names.map(text).filter(Boolean))].sort((a, b) => b.length - a.length) };
}

/** מספרים שלא בתוך שם מוצר ולא בתוך סימן */
function looseNumbers(str, names) {
  let s = str.replace(/\[\[\d+\]\]/g, ' ');
  for (const n of names) s = s.split(n).join(' ');
  return (s.match(NUMBERS) || []).map((n) => n.replace(/\s/g, ''));
}

/** מחזיר את הטקסט עם הסכומים האמיתיים. זורק שגיאה אם יש בו מספר או סימן שלא נשלחו */
export function fillAnswer(answer, sheet, max = 400) {
  const str = text(answer).replace(/\s+/g, ' ');
  const reject = () => { throw new Error('תשובת ה-AI נפסלה כי הופיע בה מספר שלא קיים בנתונים. אפשר לנסות שוב'); };
  if (!str) throw new Error('ה-AI לא החזיר תשובה. אפשר לנסות שוב');
  if (str.includes('₪')) reject();
  const allowed = new Set(looseNumbers(sheet.lines.join(' \n '), sheet.names));
  if (looseNumbers(str, sheet.names).some((n) => !allowed.has(n))) reject();
  const out = str.replace(/\[\[(\d+)\]\]/g, (m, i) => sheet.values[Number(i) - 1] ?? reject());
  if (/\[\[|\]\]/.test(out)) reject();
  if (out.length > max) throw new Error('תשובת ה-AI ארוכה מדי. אפשר לנסות שוב');
  return out;
}

/* ───────────── מה נשלח ───────────── */

/** עובדות מתוך הדוח למנכ״ל. בלי רווח אמיתי (שכר) ובלי רשימת הבדיקות הפנימית */
export function reportFacts(r) {
  const d = (label, n) => (n == null ? '' : `${label}: ${pctWord(n)} מול ${r.vs}`);
  return factSheet([
    `${r.title}, ${r.label}`,
    `שווי הייצור: ${money(r.value)}`, d('שווי הייצור', r.delta.value),
    r.marginPct == null ? '' : `החומרים והאריזה הם ${numText(100 - r.marginPct)}% מהשווי`,
    d('מה שנשאר אחרי חומרים', r.delta.profit),
    r.why || '',
    ...r.changes.map((c) => `${c.name} (${c.diff < 0 ? 'ירידה' : 'עלייה'}): ${c.text}`),
    ...r.materials.map((m) => `חומר שהתייקר: ${m.name}, ${numText(m.pct)}% יותר${m.impact ? `, תוספת של ${money(m.impact)} לחודש` : ''}`),
    ...r.decisions.map((x) => `דורש החלטה: ${x}`),
    ...r.notes.filter((n) => !n.startsWith('נרשם פחת:')), // כמויות בלי יחידה לא נשלחות
  ], [...r.changes, ...r.materials, ...r.top].map((x) => x.name));
}

/** עובדות על השינוי שמוצג ב«למה השתנה» */
export function changeFacts(x, { label, prevLabel, missingDays = 0, rises = [] }) {
  const share = (n) => (x.total ? `${Math.round(Math.abs(n / x.total) * 100)}% מההפרש` : '');
  return factSheet([
    `תקופה: ${label}. מושווה אל: ${prevLabel}`,
    x.pct == null ? '' : `מה שנשאר אחרי חומרים: ${pctWord(x.pct)}`,
    ...x.effects.map((e) => `${e.label}: ${e.amount < 0 ? 'הוריד' : 'העלה'}, ${share(e.amount)}`),
    ...x.products.map((p) => `${p.name}: ${!p.usual ? 'לא יוצר בתקופה הקודמת' : !p.qty ? 'לא יוצר עכשיו' : `הכמות ${pctWord(changePct(p.qty, p.usual))}`}`),
    missingDays ? `ימי עבודה בלי שום רישום ייצור בתקופה: ${missingDays}` : 'אין ימי עבודה בלי רישום',
    ...rises.slice(0, 5).map((c) => `חומר שהתייקר: ${c.name}, ${numText(c.changePct)}%`),
  ], [...x.products, ...rises].map((p) => p.name));
}

export function readReasons(result, sheet) {
  const list = (Array.isArray(result?.reasons) ? result.reasons : []).slice(0, 3)
    .map((r) => ({ reason: fillAnswer(r?.reason, sheet, 220), check: text(r?.check) ? fillAnswer(r.check, sheet, 220) : '' }));
  if (!list.length) throw new Error('ה-AI לא מצא סיבות. אפשר לנסות שוב');
  return list;
}

/* ───────────── שאלות: רשימת חישובים סגורה ───────────── */

const METRICS = { all: 'סיכום', qty: 'כמות', value: 'שווי ייצור', cost: 'חומרים', profit: 'נשאר אחרי חומרים', margin: 'אחוז שנשאר' };
const isDate = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(`${d}T12:00:00Z`)) && new Date(`${d}T12:00:00Z`).toISOString().startsWith(d);
const day = (iso) => `${Number(iso.slice(8))}.${Number(iso.slice(5, 7))}.${iso.slice(2, 4)}`;
const rangeText = (from, to) => (from === to ? day(from) : `${day(from)} עד ${day(to)}`);

/** 4 שאלות מוכנות: בלי AI בכלל */
export function readyQuestions(today) {
  const week = overviewPeriodRange('week', today);
  const month = overviewPeriodRange('month', today);
  const spec = (r, more) => ({ metric: 'all', subjectKind: 'all', subject: '', from: r.from, to: r.to, compareFrom: '', compareTo: '', ...more });
  return [
    { label: 'כמה ייצרנו השבוע?', spec: spec(week, { calc: 'total', compareFrom: week.prevFrom, compareTo: week.prevTo }) },
    { label: 'ממה נשאר הכי הרבה כסף החודש?', spec: spec(month, { calc: 'top', metric: 'profit' }) },
    { label: 'באיזה מוצר האחוז הכי נמוך?', spec: spec(month, { calc: 'bottom', metric: 'margin' }) },
    { label: 'למה החודש שונה מהקודם?', spec: spec(month, { calc: 'why', compareFrom: month.prevFrom, compareTo: month.prevTo }) },
  ];
}

/** בודק כל שדה שה-AI בחר מול הרשימה הסגורה. null = אי אפשר לענות */
export function checkSpec(raw, { today, products = [], categories = [], materials = [] }) {
  const calc = text(raw?.calc);
  if (!['total', 'top', 'bottom', 'why', 'material'].includes(calc)) return null;
  const subjectKind = calc === 'material' ? 'material' : (['product', 'category'].includes(raw.subjectKind) ? raw.subjectKind : 'all');
  const lists = { product: products, category: categories, material: materials, all: [''] };
  const subject = subjectKind === 'all' ? '' : text(raw.subject);
  if (!lists[subjectKind].includes(subject)) return null;
  let metric = Object.hasOwn(METRICS, raw.metric) ? raw.metric : 'all';
  if (metric === 'all' && (calc === 'top' || calc === 'bottom')) metric = 'value';
  const from = text(raw.from);
  const to = text(raw.to) > today ? today : text(raw.to);
  if (!isDate(from) || !isDate(to) || from > to) return null;
  let compareFrom = text(raw.compareFrom);
  let compareTo = text(raw.compareTo);
  if (!isDate(compareFrom) || !isDate(compareTo) || compareFrom > compareTo) { compareFrom = ''; compareTo = ''; }
  if (calc === 'why' && !compareFrom) {
    const len = Math.round((Date.parse(to) - Date.parse(from)) / 86400000);
    compareTo = addDays(from, -1);
    compareFrom = addDays(compareTo, -len);
  }
  return { calc, metric, subjectKind, subject, from, to, compareFrom, compareTo };
}

const isKg = (p) => String(p?.priceUnit || '').startsWith('kg') && p.priceUnit !== 'kg_units';

function totals(entries, productMap) {
  const s = summarizePeriod(entries, productMap);
  let units = 0;
  let kg = 0;
  for (const r of s.rows) if (isKg(r.product)) kg += r.qty; else units += r.qty;
  const qty = [units ? `${numText(units)} יח׳` : '', kg ? `${numText(kg)} ק״ג` : ''].filter(Boolean).join(' + ') || '0';
  return {
    rows: s.rows, empty: !s.rows.length,
    text: { qty, value: money(s.value), cost: money(s.cost), profit: money(s.profit), margin: s.marginPct == null ? 'חסר מחיר או עלות' : `${numText(s.marginPct)}%` },
    num: { qty: units && kg ? null : units || kg, value: s.value, cost: s.cost, profit: s.profit, margin: null },
    uncounted: s.uncounted,
  };
}

/** התשובה עצמה: חישוב מקומי. { title, lines, note } */
export function answerSpec(spec, { entries, productMap, materials = [], history = [], usage = new Map() }) {
  const title = `${spec.calc === 'why' ? 'למה השתנה' : spec.calc === 'material' ? 'חומר גלם' : METRICS[spec.metric]} · ${spec.subject || 'כל הייצור'} · ${rangeText(spec.from, spec.to)}`;
  if (spec.calc === 'material') {
    const mat = materials.find((m) => text(m.name) === spec.subject);
    const price = materialPricePerKg(mat);
    const { changes } = priceChangesInRange(history, materials, spec.from, spec.to);
    const change = changes.find((c) => c.rawMaterialId === Number(mat.id));
    const kg = usage.get(Number(mat.id));
    return {
      title,
      lines: [
        price > 0 ? `המחיר היום: ${formatMoney(Math.round(price * 100) / 100)}${Number(mat.packageWeightGrams) > 0 ? ' לק״ג' : ''}` : 'אין מחיר רשום.',
        change ? `בתקופה: ${formatMoney(change.oldPrice)} ← ${formatMoney(change.newPrice)} (${pctWord(change.changePct)})` : 'לא נרשם שינוי מחיר בתקופה.',
        kg > 0 ? `נצרכו ${numText(kg)} ק״ג ב-30 הימים האחרונים.` : 'לא נרשמה צריכה ב-30 הימים האחרונים.',
      ],
    };
  }
  const mine = (entries || []).filter((e) => {
    if (spec.subjectKind === 'all') return true;
    const p = mapGetById(productMap, e.productId);
    return text(spec.subjectKind === 'product' ? p?.name : p?.categoryName) === spec.subject;
  });
  const cur = totals(entriesInRange(mine, spec.from, spec.to), productMap);
  if (cur.empty) return { title, lines: ['אין רישום ייצור בתקופה הזו.'], note: 'ייתכן שיוצר ולא נרשם.' };
  const prev = spec.compareFrom ? totals(entriesInRange(mine, spec.compareFrom, spec.compareTo), productMap) : null;
  const prevText = prev && rangeText(spec.compareFrom, spec.compareTo);
  if (spec.calc === 'why') {
    const x = explainChange(cur.rows, prev.rows);
    if (!x) return { title, lines: [`אין מול מה להשוות: אין רישום ב-${prevText}.`] };
    return {
      title,
      lines: [whyText(x) || 'כמעט בלי שינוי.', ...x.products.slice(0, 3).map((p) => `${p.name}: ${numText(p.qty)} במקום ${numText(p.usual)}`)],
      note: `מול ${prevText}. «נשאר» = אחרי חומרים, לפני שכר והוצאות.`,
    };
  }
  if (spec.calc === 'total') {
    const keys = spec.metric === 'all' ? ['qty', 'value', 'cost', 'profit', 'margin'] : [spec.metric];
    const vs = (k) => {
      if (!prev || prev.empty) return '';
      const pct = changePct(cur.num[k], prev.num[k]);
      return `, לעומת ${prev.text[k]}${cur.num[k] == null || pct == null ? '' : ` (${pctWord(pct)})`}`;
    };
    return {
      title, lines: keys.map((k) => `${METRICS[k]}: ${cur.text[k]}${vs(k)}`),
      note: [prev ? (prev.empty ? `אין רישום ב-${prevText}, ולכן אין השוואה.` : `ההשוואה: ${prevText}.`) : '', cur.uncounted > 0 ? `${money(cur.uncounted)} לא נכנסו לרווח, כי חסרה עלות.` : ''].filter(Boolean).join(' '),
    };
  }
  const get = { qty: (r) => r.qty, value: (r) => r.value, cost: (r) => r.cost, profit: (r) => r.profit, margin: (r) => r.marginPct }[spec.metric];
  const show = { qty: (r) => `${numText(r.qty)} ${isKg(r.product) ? 'ק״ג' : 'יח׳'}`, value: (r) => money(r.value), cost: (r) => money(r.cost), profit: (r) => money(r.profit), margin: (r) => `${numText(r.marginPct)}%` }[spec.metric];
  const rows = cur.rows.filter((r) => r.qty > 0 && (['qty', 'value'].includes(spec.metric) || (r.complete && r.marginPct != null)));
  rows.sort((a, b) => (spec.calc === 'top' ? get(b) - get(a) : get(a) - get(b)));
  return {
    title: `${spec.calc === 'top' ? 'הגבוהים ביותר' : 'הנמוכים ביותר'}: ${title}`,
    lines: rows.slice(0, 5).map((r, i) => `${i + 1}. ${r.name}: ${show(r)}`),
    note: ['cost', 'profit', 'margin'].includes(spec.metric) ? 'רק מוצרים שיש להם מחיר ועלות.' : '',
  };
}

/* ───────────── מתגים וקריאה לשרת ───────────── */

export async function loadAiOff() {
  const { getSetting } = await import('./db.js?v=796');
  const off = await getSetting(AI_SETTING);
  return new Set(Array.isArray(off) ? off : []);
}

export async function setAiFeature(feature, on) {
  if (!Object.hasOwn(AI_FEATURES, feature)) return;
  const { setSetting } = await import('./db.js?v=796');
  const off = await loadAiOff();
  if (on) off.delete(feature); else off.add(feature);
  await setSetting(AI_SETTING, [...off]);
}

const READY_KEY = 'yitzur-ai-ready';

/** האם יש מפתח AI בשרת, לפי הבדיקה האחרונה. בלי מפתח לא מציגים כפתורי AI */
export function aiReady() {
  try { return localStorage.getItem(READY_KEY) === '1'; } catch { return false; }
}

let checking = null;

/** בודק ברקע. onChange נקרא רק אם המצב השתנה מאז הפעם הקודמת */
export async function refreshAiReady(onChange) {
  const before = aiReady();
  checking ||= askAi('status', {}).finally(() => { checking = null; });
  try {
    const { ready } = await checking;
    localStorage.setItem(READY_KEY, ready === true ? '1' : '0');
  } catch { return; /* אין חיבור: נשארים עם מה שידוע */ }
  if (aiReady() !== before) onChange?.();
}

export async function askAi(mode, payload) {
  if ((await loadAiOff()).has(mode)) throw new Error('היכולת הזו כבויה בהגדרות ה-AI');
  if (navigator.onLine === false) throw new Error('אין אינטרנט. ה-AI צריך חיבור, וכל השאר עובד');
  const { resolveSupabaseUserAccessToken } = await import('./supabase-backup.js?v=796');
  const token = await resolveSupabaseUserAccessToken();
  let res;
  let data = {};
  try {
    res = await fetch(AI_PATH, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ mode, ...payload }),
      signal: AbortSignal.timeout(35000),
    });
    data = await res.json();
  } catch { /* מטופל למטה */ }
  if (!res?.ok || !data?.result) throw new Error(data?.error || 'ה-AI לא זמין כרגע. כל השאר עובד כרגיל');
  return data.result;
}
