/**
 * «הצע תוכנית» (מגרסה 793): מציע מה לייצר בשבוע לפי מה שנרשם ב-8 השבועות האחרונים.
 * רוב המוצרים מיוצרים כל כמה שבועות ולא כל שבוע, לכן לא ממוצע שבועי אלא:
 * כל כמה שבועות מייצרים, כמה מייצרים כשמייצרים, ובאילו ימים.
 * שום דבר לא נשמר בלי אישור. הכתיבה היא לאותן תוכניות יומיות (managerPlanItems), בלי טבלה חדשה.
 */
import { addDaysISO, weekStartISO } from './utils.js?v=801';

export const FILL_WEEKS = 8;
/** סימון שורות שנוספו מההצעה, כדי שאפשר יהיה לבטל אותן ביחד */
export const FILL_SOURCE = 'usual';

const avg = (list) => list.reduce((t, x) => t + x, 0) / (list.length || 1);
function median(list) {
  const s = [...list].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : avg([s[mid - 1], s[mid]]);
}

/** לאיזה שבוע מציעים: ביום ראשון לשבוע הנוכחי, אחרי שהשבוע התחיל לשבוע הבא (תוכנית חלקית תטעה את «תוכנית מול ביצוע») */
export function fillTargetWeek(viewedWeek, today) {
  const current = weekStartISO(today);
  if (viewedWeek > current) return viewedWeek;
  return today === current ? current : addDaysISO(current, 7);
}

/** מחלק כמות שבועית לימים לפי החלק הרגיל של כל יום. סכום הימים = הכמות בדיוק */
export function splitQty(qty, days) {
  let left = Math.max(0, Math.round(Number(qty) || 0));
  let share = days.reduce((t, d) => t + d.share, 0);
  const out = [];
  for (const d of days) {
    const n = share > 0 ? Math.round((left * d.share) / share) : 0;
    share -= d.share;
    left -= n;
    if (n > 0) out.push({ day: d.day, qty: n });
  }
  return out;
}

/**
 * @returns {Array<{ productId, name, product, qty, due, every, last, days }>}
 * due = הגיע הזמן לפי הקצב. every = כל כמה שבועות (null אם יוצר רק בשבוע אחד). days = [{ day: 0-6, share }]
 */
export function suggestWeek({ entries, products, targetWeek, today, skip = new Set() }) {
  const current = weekStartISO(today);
  const from = addDaysISO(current, -7 * FILL_WEEKS);
  const byId = new Map(products.map((p) => [Number(p.id), p]));
  const used = new Map();
  const recorded = new Set();
  for (const e of entries || []) {
    const date = String(e?.date || '').slice(0, 10);
    const qty = Number(e?.quantity) || 0;
    const id = Number(e?.productId);
    if (e?.isWaste || !(qty > 0) || date < from || date > today || date >= targetWeek) continue;
    const week = weekStartISO(date);
    recorded.add(week);
    const p = byId.get(id);
    if (!p || p.active === false || p.isProductWaste || skip.has(id)) continue;
    if (!used.has(id)) used.set(id, { weeks: new Map(), days: new Map(), dates: new Set(), last: '' });
    const u = used.get(id);
    const day = new Date(`${date}T12:00:00`).getDay();
    u.weeks.set(week, (u.weeks.get(week) || 0) + qty);
    u.days.set(day, (u.days.get(day) || 0) + qty);
    u.dates.add(date);
    if (date > u.last) u.last = date;
  }
  // שבועות בלי שום רישום לא נספרים בקצב
  const order = [...recorded].sort();
  const target = order.length;
  const rows = [...used].map(([productId, u]) => {
    const at = [...u.weeks.keys()].sort().map((w) => order.indexOf(w));
    const gaps = at.slice(1).map((x, i) => x - at[i]);
    const every = gaps.length ? Math.max(1, Math.round(median(gaps))) : null;
    // השבוע הנוכחי עוד לא נגמר, לכן הכמות שלו לא מלמדת אם יש שבועות אחרים
    const full = [...u.weeks].filter(([w]) => w !== current).map(([, q]) => q);
    const perWeek = Math.max(1, Math.round(u.dates.size / u.weeks.size));
    const days = [...u.days].sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, perWeek)
      .sort((a, b) => a[0] - b[0]).map(([day, share]) => ({ day, share }));
    const p = byId.get(productId);
    return {
      productId, name: p.name, product: p, days, every, last: u.last,
      qty: Math.max(1, Math.round(median(full.length ? full : [...u.weeks.values()]))),
      due: every != null && target - at.at(-1) >= every,
    };
  });
  return rows.sort((a, b) => Number(b.due) - Number(a.due) || a.days[0].day - b.days[0].day || a.name.localeCompare(b.name, 'he'));
}

const weekDates = (weekStart) => Array.from({ length: 7 }, (_, i) => addDaysISO(weekStart, i));

const weekItems = (db, weekStart) => db.managerPlanItems.where('[planType+anchorDate]')
  .between(['daily', weekStart], ['daily', addDaysISO(weekStart, 6)], true, true).toArray();

const plannedIds = (items) => new Set(items
  .filter((i) => ['product', 'portion'].includes(i.itemKind) && (i.dayOffset ?? 0) === 0 && i.productId).map((i) => Number(i.productId)));

export async function loadWeekSuggestion(targetWeek, today) {
  const { db } = await import('./db.js?v=801');
  const [entries, products, items] = await Promise.all([
    db.productionEntries.where('date').between(addDaysISO(weekStartISO(today), -7 * FILL_WEEKS), today, true, true).toArray(),
    db.products.toArray(), weekItems(db, targetWeek),
  ]);
  const skip = plannedIds(items);
  return { rows: suggestWeek({ entries, products, targetWeek, today, skip }), planned: skip.size };
}

/** מוסיף לתוכנית את מה שאושר. מוצר שכבר בתוכנית של השבוע לא נוסף שוב. picks: [{ productId, qty, days }] */
export async function saveWeekFill(targetWeek, picks) {
  const { db, upsertManagerPlan } = await import('./db.js?v=801');
  const dates = weekDates(targetWeek);
  let added = 0;
  const touched = new Set();
  await db.transaction('rw', db.managerPlanItems, db.products, async () => {
    const items = await weekItems(db, targetWeek);
    const planned = plannedIds(items);
    const order = new Map(dates.map((d) => [d, Math.max(0, ...items.filter((i) => i.anchorDate === d).map((i) => i.sortOrder ?? 0))]));
    const rows = [];
    for (const pick of picks) {
      const id = Number(pick.productId);
      const product = planned.has(id) ? null : await db.products.get(id);
      if (!product) continue;
      planned.add(id);
      const parts = splitQty(pick.qty, pick.days);
      if (parts.length) added += 1;
      for (const part of parts) {
        const date = dates[part.day];
        order.set(date, order.get(date) + 1);
        touched.add(date);
        rows.push({
          planType: 'daily', anchorDate: date, dayOffset: 0, itemKind: 'product', productId: product.id, categoryId: null,
          label: product.name, quantity: part.qty, done: false, sortOrder: order.get(date), sourceKind: FILL_SOURCE,
        });
      }
    }
    if (rows.length) await db.managerPlanItems.bulkAdd(rows);
  });
  for (const date of touched) await upsertManagerPlan({ planType: 'daily', anchorDate: date });
  return added;
}

/** מסיר רק שורות שנוספו מההצעה ועוד לא סומנו כבוצעו */
export async function undoWeekFill(weekStart) {
  const { db } = await import('./db.js?v=801');
  return db.transaction('rw', db.managerPlanItems, async () => {
    const rows = (await weekItems(db, weekStart)).filter(isFillRow);
    for (const r of rows) await db.managerPlanItems.delete(r.id);
    return rows.length;
  });
}

export const isFillRow = (i) => i.sourceKind === FILL_SOURCE && !i.done;
