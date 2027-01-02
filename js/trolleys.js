/**
 * עגלות בתזרים מוצר.
 *
 * העגלות נשמרות ברשימה `trolleys` בתוך האצווה (productionRuns) — רשימה כזו מתמזגת פריט-פריט
 * כששני מכשירים רושמים יחד. הכמות נכנסת לייצור ברישום אחד ליום לכל מוצר באצווה, שמחושב תמיד
 * מסכום העגלות (`trolleyIds`). רישום ידני נפרד ממנו לגמרי ולא משתנה.
 * לא רושמים שורת ייצור לכל עגלה — הסנכרון מזהה שתי שורות עם אותו יום, מוצר וכמות ככפולות.
 *
 * `fromManual` — עגלה שמסמנת כמות שכבר נרשמה ביד: עוקבים אחריה, אבל היא לא מוסיפה לייצור.
 *
 * עגלת אפייה נכנסת לתנור ברגע הרישום, וממשיכה לבד: זמן האפייה ← שעה המתנה ← הקפאה.
 * המעברים האלה מחושבים לפי השעון בזמן ההצגה (`withAutoStages`) ולא נכתבים — לכן הם נכונים גם כשהאפליקציה
 * הייתה סגורה, ושני מכשירים לא מתנגשים. הם נשמרים ביומן העגלה רק כשמישהו מעביר אותה ביד.
 *
 * עגלה שבוטלה נשארת ברשימה עם deleted — כדי שמכשיר שעוד לא עודכן לא יחזיר אותה.
 */
import { db, getProductionRun, addRunStepProductionEntry, updateProduct } from './db.js?v=822';
import { ValidationError, sanitizeProductId, isValidISODate, productNameKey } from './validators.js?v=822';
import { todayISO, localDateTimeISO, productRecordUsesKg } from './utils.js?v=822';
import { isCurrentUserReadOnly } from './auth.js?v=822';
import { resolveBakingProfileForProduct, getEnabledBakingOvens } from './kitchen-db.js?v=822';
import { ensureSyncId, getMetaBySyncId } from './sync/id-map.js?v=822';

export const TROLLEY_KINDS = [
  { id: 'bake', label: 'עגלת אפייה', short: 'אפייה', field: 'trolleyBakeUnits' },
  { id: 'frozen', label: 'עגלת קפוא', short: 'קפוא', field: 'trolleyFrozenUnits' },
];

export const TROLLEY_STAGES = {
  made: { label: 'נרשמה', icon: '🛒' },
  baking: { label: 'באפייה', icon: '🔥' },
  rest: { label: 'בהמתנה', icon: '⏳' },
  freezer: { label: 'בהקפאה', icon: '❄️' },
  fridge: { label: 'במקרר', icon: '🧊' },
  packed: { label: 'נארזה', icon: '📦' },
};

/** כמה זמן עגלה ממתינה אחרי האפייה, לפני ההקפאה */
export const TROLLEY_REST_MINUTES = 60;

const addMinutes = (iso, minutes) => localDateTimeISO(new Date(new Date(iso).getTime() + minutes * 60000));

/** המעבר האוטומטי הבא: לאן ומתי. null = העגלה לא זזה לבד */
export function nextAutoStage(trolley) {
  if (trolley?.kind !== 'bake' || trolley.autoOff || trolley.deleted) return null;
  const since = trolley.log?.[trolley.log.length - 1]?.at;
  if (!since || Number.isNaN(new Date(since).getTime())) return null;
  if (trolley.stage === 'baking' && Number(trolley.bakeMinutes) > 0) return { stage: 'rest', at: addMinutes(since, Number(trolley.bakeMinutes)) };
  if (trolley.stage === 'rest') return { stage: 'freezer', at: addMinutes(since, TROLLEY_REST_MINUTES) };
  return null;
}

/** העגלה כמו שהיא עכשיו, כולל המעברים שהזמן שלהם כבר עבר. לא משנה את המקור */
export function withAutoStages(trolley, now = localDateTimeISO()) {
  let current = trolley;
  for (let next = nextAutoStage(current); next && next.at <= now; next = nextAutoStage(current)) {
    current = { ...current, stage: next.stage, log: [...current.log, { stage: next.stage, at: next.at, auto: true }] };
  }
  return current;
}

/** איפה העגלה הייתה, מתי נכנסה לכל מקום וכמה זמן. במקום האחרון (חוץ מארוזה) — עד עכשיו */
export function trolleyHistory(trolley, now = localDateTimeISO()) {
  const log = trolley?.log || [];
  return log.map((entry, i) => {
    const end = log[i + 1]?.at || (entry.stage === 'packed' ? null : now);
    const minutes = end ? Math.max(0, Math.round((new Date(end) - new Date(entry.at)) / 60000)) : null;
    return { stage: entry.stage, at: entry.at, minutes, auto: !!entry.auto, current: i === log.length - 1 };
  });
}

export const liveTrolleys = (run) => (run?.trolleys || []).filter((t) => t && !t.deleted).map((t) => withAutoStages(t));
export const openTrolleys = (run) => liveTrolleys(run).filter((t) => t.stage !== 'packed');

const unitsOf = (list) => list.reduce((sum, t) => sum + (Number(t.units) || 0), 0);

/** עגלות ששייכות לשלב בתזרים, לפי שם השלב (אפייה / הקפאה / קירור / אריזה) */
export function trolleysForStepName(run, stepName) {
  const name = String(stepName || '');
  const stages = [];
  if (/אפי/.test(name)) stages.push('baking');
  if (/הקפא/.test(name)) stages.push('freezer');
  if (/קירור|מקרר|צינון/.test(name)) stages.push('fridge');
  if (/המתנ|צינון/.test(name)) stages.push('rest');
  if (/אריזה/.test(name)) stages.push('packed');
  const list = liveTrolleys(run).filter((t) => stages.includes(t.stage));
  return { count: list.length, units: unitsOf(list), packed: stages.includes('packed') };
}

/** מספר העגלה ביום, לכל מוצר: 1, 2, 3… לפי סדר הרישום */
export function trolleyNumbers(run) {
  const counters = new Map();
  const out = new Map();
  // כולל עגלות שבוטלו — ביטול לא משנה את המספר של האחרות
  const sorted = (run?.trolleys || []).slice()
    .sort((a, b) => String(a.at).localeCompare(String(b.at)) || String(a.id).localeCompare(String(b.id)));
  for (const t of sorted) {
    const key = `${t.date}|${t.productSid || t.productName}`;
    const n = (counters.get(key) || 0) + 1;
    counters.set(key, n);
    out.set(t.id, n);
  }
  return out;
}

export function productTrolleyKinds(product) {
  if (!product || productRecordUsesKg(product)) return [];
  return TROLLEY_KINDS.filter((k) => Number(product[k.field]) > 0).map((k) => ({ ...k, units: Number(product[k.field]) }));
}

/** זמני האפייה של המוצר מ«אפיות» (שלו, או מהקטגוריה / הקבוצה). שני תנורים עם אותו זמן = אפשרות אחת */
export async function productBakeTimes(productId) {
  const found = await resolveBakingProfileForProduct(productId);
  const ovens = getEnabledBakingOvens(found?.profile)
    .map((o) => ({ label: o.label, minutes: Number(o.bakeTimeMinutes) }))
    .filter((o) => o.minutes > 0);
  return ovens.filter((o, i) => ovens.findIndex((x) => x.minutes === o.minutes) === i);
}

/** Map: מזהה מוצר ← זמני אפייה, רק למוצרים עם עגלת אפייה */
export async function bakeTimesForProducts(products) {
  const list = (products || []).filter((p) => productTrolleyKinds(p).some((k) => k.id === 'bake'));
  return new Map(await Promise.all(list.map(async (p) => [String(p.id), await productBakeTimes(p.id)])));
}

function cleanBakeMinutes(raw) {
  if (raw == null || raw === '') return null;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 1440) throw new ValidationError('זמן אפייה חייב להיות מספר דקות שלם');
  return n;
}

function cleanUnits(raw) {
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 100000) throw new ValidationError('כמות בעגלה חייבת להיות מספר שלם חיובי');
  return n;
}

// פעולה אחת בכל רגע — שתי לחיצות מהירות לא מחשבות סכום מאותו מצב ישן
let chain = Promise.resolve();
function inOrder(work) {
  const result = chain.then(work, work);
  chain = result.catch(() => {});
  return result;
}

async function changeTrolleys(runId, change) {
  const rid = sanitizeProductId(runId);
  return db.transaction('rw', db.productionRuns, async () => {
    const run = rid ? await db.productionRuns.get(rid) : null;
    if (!run) throw new ValidationError('תהליך לא נמצא');
    const list = (run.trolleys || []).map((t) => ({ ...t }));
    const next = change(list);
    if (next) await db.productionRuns.update(rid, { trolleys: next });
  });
}

function changeOne(runId, trolleyId, change) {
  return changeTrolleys(runId, (list) => {
    const trolley = list.find((t) => t.id === trolleyId && !t.deleted);
    if (!trolley) throw new ValidationError('העגלה לא נמצאה');
    return change(trolley) === false ? null : list;
  });
}

/** כמה כבר נרשם ביד ליום ולמוצר ועוד לא שויך לעגלה */
export function manualUnitsFree(run, entries, product, date, { exceptId = null } = {}) {
  const manual = (entries || []).filter((e) => e.date === date && !e.isWaste && !e.trolleyIds?.length
    && String(e.productId) === String(product?.id));
  const total = manual.reduce((sum, e) => sum + (Number(e.quantity) || 0), 0);
  const linked = liveTrolleys(run).filter((t) => t.fromManual && t.id !== exceptId && t.date === date
    && productNameKey(t.productName) === productNameKey(product?.name));
  return Math.max(0, total - unitsOf(linked));
}

async function assertManualCovers(runId, product, date, units, exceptId) {
  const run = await db.productionRuns.get(sanitizeProductId(runId));
  const entries = await db.productionEntries.filter((e) => Number(e.runId) === Number(run?.id)).toArray();
  const free = manualUnitsFree(run, entries, product, date, { exceptId });
  if (units > free) throw new ValidationError(`בתיעוד הייצור רשומות רק ${free} יח׳ שלא שויכו לעגלה`);
}

/** @param {number|null} [bakeMinutes] — בלי ערך: לפי «אפיות» של המוצר */
export function addTrolley(runId, { productId, kind, units, date = todayISO(), remember = false, fromManual = false, bakeMinutes }) {
  return inOrder(async () => {
    const product = await db.products.get(sanitizeProductId(productId));
    if (!product) throw new ValidationError('בחר מוצר');
    if (productRecordUsesKg(product)) throw new ValidationError('מוצר לפי ק״ג נרשם בלי עגלות');
    const type = TROLLEY_KINDS.find((k) => k.id === kind);
    if (!type) throw new ValidationError('בחר סוג עגלה');
    if (!isValidISODate(date) || date > todayISO()) throw new ValidationError('תאריך לא תקין');
    const amount = cleanUnits(units);
    const run = await getProductionRun(runId);
    if (!run?.steps.some((s) => s.tracksProduction)) throw new ValidationError('לאצווה הזו אי אפשר לרשום ייצור');
    if (fromManual) await assertManualCovers(run.id, product, date, amount);
    // יום שעבר — האפייה כבר נגמרה, אין מה לתזמן
    const toOven = type.id === 'bake' && date === todayISO();
    const minutes = !toOven ? null
      : cleanBakeMinutes(bakeMinutes === undefined ? (await productBakeTimes(product.id))[0]?.minutes : bakeMinutes);
    const now = localDateTimeISO();
    const trolley = {
      id: `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`,
      productSid: await ensureSyncId('products', product.id),
      productName: product.name || '',
      kind: type.id,
      units: amount,
      date,
      at: now,
      stage: toOven ? 'baking' : 'made',
      log: [{ stage: 'made', at: now }, ...(toOven ? [{ stage: 'baking', at: now }] : [])],
      ...(minutes ? { bakeMinutes: minutes } : {}),
      ...(fromManual ? { fromManual: true } : {}),
    };
    await changeTrolleys(run.id, (list) => [...list, trolley]);
    await reconcile(run.id);
    if (remember) await updateProduct(product.id, { [type.field]: amount });
    return trolley;
  });
}

/** @param {string} from — השלב שהעובד ראה. אם העגלה כבר עברה (לחיצה כפולה / מכשיר אחר) — לא זזים שוב */
export function moveTrolley(runId, trolleyId, from, to) {
  return inOrder(async () => {
    let moved = false;
    const run = await db.productionRuns.get(sanitizeProductId(runId));
    const before = liveTrolleys(run).find((t) => t.id === trolleyId);
    // עגלה שנרשמה בלי זמן — לוקחים את הזמן כשמכניסים אותה לתנור
    const minutes = to === 'baking' && before?.kind === 'bake' && !before.bakeMinutes
      ? (await productBakeTimes(await resolveProductId(before)))[0]?.minutes : null;
    await changeOne(runId, trolleyId, (t) => {
      const now = withAutoStages(t);
      if (now.stage !== from) return false;
      if (!TROLLEY_STAGES[to] || to === from) return false;
      t.stage = to;
      t.log = [...(now.log || []), { stage: to, at: localDateTimeISO() }];
      if (minutes) t.bakeMinutes = minutes;
      delete t.autoOff;
      moved = true;
      return true;
    });
    return moved;
  });
}

/** מעבר אוטומטי שנמחק — העגלה נשארת במקום עד שמעבירים ביד, אחרת השעון היה מחזיר אותו מיד */
export function undoTrolleyStage(runId, trolleyId) {
  return inOrder(() => changeOne(runId, trolleyId, (t) => {
    const log = withAutoStages(t).log || [];
    if (log.length < 2) return false;
    if (log[log.length - 1].auto) t.autoOff = true;
    t.log = log.slice(0, -1);
    t.stage = t.log[t.log.length - 1].stage;
    return true;
  }));
}

/** אפשר לתקן זמן אפייה ושעת כניסה כל עוד לא העבירו את העגלה ביד אחרי התנור. מחזיר את מקום הכניסה ביומן, או ‎-1 */
export function editableBakeIndex(trolley) {
  if (trolley?.kind !== 'bake') return -1;
  const log = trolley.log || [];
  const index = log.map((l) => l.stage).lastIndexOf('baking');
  return index >= 0 && log.slice(index + 1).every((l) => l.auto) ? index : -1;
}

/** עריכת עגלה: כמות, דקות אפייה ושעת כניסה לתנור (רק מה שנשלח משתנה) */
export function editTrolley(runId, trolleyId, { units, bakeMinutes, bakeStart } = {}) {
  return inOrder(async () => {
    const amount = units === undefined ? null : cleanUnits(units);
    const minutes = bakeMinutes === undefined ? undefined : cleanBakeMinutes(bakeMinutes);
    if (bakeStart !== undefined && Number.isNaN(new Date(bakeStart || '').getTime())) throw new ValidationError('שעת כניסה לתנור לא תקינה');
    const start = bakeStart === undefined ? null : localDateTimeISO(new Date(bakeStart));
    if (start && start > localDateTimeISO()) throw new ValidationError('שעת הכניסה לתנור עוד לא הגיעה');
    const run = await db.productionRuns.get(sanitizeProductId(runId));
    const trolley = liveTrolleys(run).find((t) => t.id === trolleyId);
    if (amount && trolley?.fromManual) {
      const product = await db.products.get(await resolveProductId(trolley));
      await assertManualCovers(runId, product, trolley.date, amount, trolley.id);
    }
    await changeOne(runId, trolleyId, (t) => {
      if (amount) t.units = amount;
      if (minutes === undefined && !start) return true;
      const index = editableBakeIndex(t);
      if (index < 0) throw new ValidationError('העגלה כבר הועברה — אי אפשר לשנות את האפייה');
      const log = t.log.slice(0, index + 1).map((l) => ({ ...l }));
      if (start) {
        // נרשמה באיחור: הרישום עצמו לא מאוחר מהכניסה לתנור
        if (index === 1 && log[0].stage === 'made' && log[0].at > start) log[0].at = start;
        if (index > 0 && log[index - 1].at > start) throw new ValidationError('השעה מוקדמת מהמעבר הקודם של העגלה');
        log[index].at = start;
      }
      if (minutes !== undefined) {
        if (minutes) t.bakeMinutes = minutes;
        else delete t.bakeMinutes;
      }
      t.log = log;
      t.stage = 'baking';
      delete t.autoOff;
      return true;
    });
    if (amount) await reconcile(runId);
  });
}

export function cancelTrolley(runId, trolleyId) {
  return inOrder(async () => {
    await changeOne(runId, trolleyId, (t) => { t.deleted = true; return true; });
    await reconcile(runId);
  });
}

/** המוצר המקומי לפי המזהה הקבוע שלו (productSid), ואם אין — לפי השם */
export async function resolveProductId(trolley) {
  const meta = await getMetaBySyncId(trolley.productSid);
  if (meta?.collection === 'products') {
    const product = await db.products.get(Number(meta.localKey));
    if (product) return product.id;
  }
  const key = productNameKey(trolley.productName);
  const byName = key ? (await db.products.toArray()).filter((p) => productNameKey(p.name) === key) : [];
  return byName.length === 1 ? byName[0].id : null;
}

/**
 * רישום העגלות של היום = סכום העגלות. כותב רק כשיש הבדל, ולא נוגע ברישומים ידניים.
 * אם ברישום יש עגלה שעוד לא הגיעה למכשיר הזה — לא נוגעים (המכשיר לא מעודכן).
 */
async function reconcile(runId) {
  const run = await getProductionRun(runId);
  if (!run?.trolleys?.length) return 0;
  const known = new Set(run.trolleys.map((t) => t.id));
  const groups = new Map();
  for (const t of run.trolleys) {
    if (t.fromManual) continue;
    const productId = await resolveProductId(t);
    if (!productId) continue;
    const key = `${t.date}|${productId}`;
    if (!groups.has(key)) groups.set(key, { date: t.date, productId, units: 0, ids: [] });
    const group = groups.get(key);
    group.ids.push(t.id);
    if (!t.deleted) group.units += Number(t.units) || 0;
  }
  const stepIndex = run.steps.findIndex((s) => s.tracksProduction);
  const entries = await db.productionEntries
    .filter((e) => Number(e.runId) === Number(run.id) && !e.isWaste && e.trolleyIds?.length > 0).toArray();
  let writes = 0;
  for (const { date, productId, units, ids } of groups.values()) {
    ids.sort();
    let rows = entries.filter((e) => e.date === date && Number(e.productId) === Number(productId));
    if (rows.some((e) => e.trolleyIds.some((id) => !known.has(id)))) continue;
    if (rows.length > 1) {
      // שני מכשירים פתחו רישום לאותו יום — שניהם בוחרים להשאיר את אותו אחד (לפי מזהה הענן)
      const keyed = [];
      for (const row of rows) keyed.push({ row, sid: await ensureSyncId('productionEntries', row.id) });
      keyed.sort((a, b) => String(a.sid).localeCompare(String(b.sid)));
      rows = keyed.map((k) => k.row);
      for (const extra of rows.slice(1)) {
        await removeEntry(run, extra.id);
        writes += 1;
      }
    }
    const target = rows[0];
    if (!units) {
      if (target) {
        await removeEntry(run, target.id);
        writes += 1;
      }
    } else if (!target) {
      if (stepIndex < 0) continue;
      const id = await addRunStepProductionEntry(run.id, stepIndex, { date, productId, quantity: units, isWaste: false, trolleyIds: ids });
      if (id) writes += 1;
    } else if (Number(target.quantity) !== units || target.trolleyIds.join() !== ids.join()) {
      await db.productionEntries.update(target.id, { quantity: units, trolleyIds: ids, updatedAt: laterThan(target.updatedAt) });
      writes += 1;
    }
  }
  return writes;
}

/** תמיד אחרי הגרסה שראינו — שעון של מכשיר שמפגר לא יגרום לענן לדחות את הסכום המעודכן */
function laterThan(previous) {
  const before = Date.parse(previous || '') || 0;
  return new Date(Math.max(Date.now(), before + 1)).toISOString();
}

async function removeEntry(run, entryId) {
  for (const step of run.steps) {
    if (!(step.productionEntryIds || []).includes(entryId)) continue;
    step.productionEntryIds = step.productionEntryIds.filter((id) => id !== entryId);
    await db.runStepStates.update(step.id, { productionEntryIds: step.productionEntryIds });
  }
  await db.productionEntries.delete(entryId);
}

/** אחרי סנכרון: מיישר את הרישום היומי לעגלות שהגיעו ממכשיר אחר */
export function reconcileTrolleyEntries(runId) {
  if (isCurrentUserReadOnly()) return Promise.resolve(0); // צופה לא כותב כלום
  return inOrder(() => reconcile(runId));
}

/** לפני הצגת סכומים — אצוות עם עגלות מהימים האחרונים */
export function reconcileRecentTrolleys(days = 3) {
  if (isCurrentUserReadOnly()) return Promise.resolve(0);
  return inOrder(async () => {
    const from = new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
    const runs = await db.productionRuns.filter((r) => (r.trolleys || []).some((t) => t.date >= from)).toArray();
    let writes = 0;
    for (const run of runs) writes += await reconcile(run.id);
    return writes;
  });
}
