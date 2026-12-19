/**
 * עגלות בתזרים מוצר.
 *
 * העגלות נשמרות ברשימה `trolleys` בתוך האצווה (productionRuns) — רשימה כזו מתמזגת פריט-פריט
 * כששני מכשירים רושמים יחד. הכמות נרשמת ברישום הייצור הרגיל: רישום אחד ליום לכל מוצר באצווה,
 * עם `trolleyUnits` (כמה מהכמות הגיע מעגלות) ו-`trolleyIds`. לא רושמים שורת ייצור לכל עגלה —
 * הסנכרון מזהה שתי שורות עם אותו יום, מוצר וכמות ככפולות.
 *
 * עגלה שבוטלה נשארת ברשימה עם deleted — כדי שמכשיר שעוד לא עודכן לא יחזיר אותה.
 */
import { db, getProductionRun, addRunStepProductionEntry, updateProduct } from './db.js?v=696';
import { ValidationError, sanitizeProductId, isValidISODate, productNameKey } from './validators.js?v=696';
import { todayISO, localDateTimeISO, productRecordUsesKg } from './utils.js?v=696';
import { ensureSyncId, getMetaBySyncId } from './sync/id-map.js?v=696';

export const TROLLEY_KINDS = [
  { id: 'bake', label: 'עגלת אפייה', short: 'אפייה', field: 'trolleyBakeUnits' },
  { id: 'frozen', label: 'עגלת קפוא', short: 'קפוא', field: 'trolleyFrozenUnits' },
];

export const TROLLEY_STAGES = {
  made: { label: 'ממתינה', icon: '⏳' },
  baking: { label: 'באפייה', icon: '🔥' },
  freezer: { label: 'בהקפאה', icon: '❄️' },
  fridge: { label: 'במקרר', icon: '🧊' },
  packed: { label: 'נארזה', icon: '📦' },
};

/** איפה העגלה הייתה, מתי נכנסה לכל מקום וכמה זמן. במקום האחרון (חוץ מארוזה) — עד עכשיו */
export function trolleyHistory(trolley, now = localDateTimeISO()) {
  const log = trolley?.log || [];
  return log.map((entry, i) => {
    const end = log[i + 1]?.at || (entry.stage === 'packed' ? null : now);
    const minutes = end ? Math.max(0, Math.round((new Date(end) - new Date(entry.at)) / 60000)) : null;
    return { stage: entry.stage, at: entry.at, minutes, current: i === log.length - 1 };
  });
}

export const liveTrolleys = (run) => (run?.trolleys || []).filter((t) => t && !t.deleted);
export const openTrolleys = (run) => liveTrolleys(run).filter((t) => t.stage !== 'packed');

const unitsOf = (list) => list.reduce((sum, t) => sum + (Number(t.units) || 0), 0);

/** כמה עגלות ויחידות בכל מקום */
export function trolleyStageSummary(run) {
  const list = liveTrolleys(run);
  return Object.keys(TROLLEY_STAGES)
    .map((stage) => {
      const here = list.filter((t) => t.stage === stage);
      return { stage, label: TROLLEY_STAGES[stage].label, count: here.length, units: unitsOf(here) };
    })
    .filter((row) => row.count);
}

/** עגלות ששייכות לשלב בתזרים, לפי שם השלב (אפייה / הקפאה / קירור / אריזה) */
export function trolleysForStepName(run, stepName) {
  const name = String(stepName || '');
  const stages = [];
  if (/אפי/.test(name)) stages.push('baking');
  if (/הקפא/.test(name)) stages.push('freezer');
  if (/קירור|מקרר|צינון/.test(name)) stages.push('fridge');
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

export function addTrolley(runId, { productId, kind, units, date = todayISO(), remember = false }) {
  return inOrder(async () => {
    const product = await db.products.get(sanitizeProductId(productId));
    if (!product) throw new ValidationError('בחר מוצר');
    if (productRecordUsesKg(product)) throw new ValidationError('מוצר לפי ק״ג נרשם בלי עגלות');
    const type = TROLLEY_KINDS.find((k) => k.id === kind);
    if (!type) throw new ValidationError('בחר סוג עגלה');
    if (!isValidISODate(date) || date > todayISO()) throw new ValidationError('תאריך לא תקין');
    const amount = cleanUnits(units);
    const run = await getProductionRun(runId);
    if (!run?.steps.some((s) => s.tracksProduction)) throw new ValidationError('אין בתזרים שלב תיעוד ייצור');
    const now = localDateTimeISO();
    const trolley = {
      id: `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`,
      productSid: await ensureSyncId('products', product.id),
      productName: product.name || '',
      kind: type.id,
      units: amount,
      date,
      at: now,
      stage: 'made',
      log: [{ stage: 'made', at: now }],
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
    await changeOne(runId, trolleyId, (t) => {
      if (t.stage !== from) return false;
      if (!TROLLEY_STAGES[to] || to === from) return false;
      t.stage = to;
      t.log = [...(t.log || []), { stage: to, at: localDateTimeISO() }];
      moved = true;
      return true;
    });
    return moved;
  });
}

export function undoTrolleyStage(runId, trolleyId) {
  return inOrder(() => changeOne(runId, trolleyId, (t) => {
    if ((t.log || []).length < 2) return false;
    t.log = t.log.slice(0, -1);
    t.stage = t.log[t.log.length - 1].stage;
    return true;
  }));
}

export function setTrolleyUnits(runId, trolleyId, units) {
  return inOrder(async () => {
    const amount = cleanUnits(units);
    await changeOne(runId, trolleyId, (t) => { t.units = amount; return true; });
    await reconcile(runId);
  });
}

export function cancelTrolley(runId, trolleyId) {
  return inOrder(async () => {
    await changeOne(runId, trolleyId, (t) => { t.deleted = true; return true; });
    await reconcile(runId);
  });
}

async function resolveProductId(trolley) {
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
 * רישום הייצור של היום = מה שנרשם ביד + סכום העגלות. כותב רק כשיש הבדל.
 * אם ברישום יש עגלה שעוד לא הגיעה למכשיר הזה — לא נוגעים (המכשיר לא מעודכן).
 */
async function reconcile(runId) {
  const run = await getProductionRun(runId);
  if (!run?.trolleys?.length) return 0;
  const known = new Set(run.trolleys.map((t) => t.id));
  const groups = new Map();
  for (const t of run.trolleys) {
    const productId = await resolveProductId(t);
    if (!productId) continue;
    const key = `${t.date}|${productId}`;
    if (!groups.has(key)) groups.set(key, { date: t.date, productId, units: 0, ids: [] });
    const group = groups.get(key);
    group.ids.push(t.id);
    if (!t.deleted) group.units += Number(t.units) || 0;
  }
  const stepIndex = run.steps.findIndex((s) => s.tracksProduction);
  const entries = (await db.productionEntries.filter((e) => Number(e.runId) === Number(run.id) && !e.isWaste).toArray());
  let writes = 0;
  for (const { date, productId, units, ids } of groups.values()) {
    ids.sort();
    const rows = entries.filter((e) => e.date === date && Number(e.productId) === Number(productId));
    const fromTrolleys = rows.filter((e) => e.trolleyIds?.length)
      .sort((a, b) => String(a.trolleyIds[0]).localeCompare(String(b.trolleyIds[0])) || a.id - b.id);
    if (fromTrolleys.some((e) => e.trolleyIds.some((id) => !known.has(id)))) continue;
    const now = new Date().toISOString();
    // שני מכשירים פתחו רישום לאותו יום — נשאר אחד, ומה שנרשם ביד לא נמחק
    for (const extra of fromTrolleys.slice(1)) {
      const manual = (Number(extra.quantity) || 0) - (Number(extra.trolleyUnits) || 0);
      if (manual > 0) await db.productionEntries.update(extra.id, { quantity: manual, trolleyUnits: 0, trolleyIds: [], updatedAt: now });
      else await removeEntry(run, extra.id);
      writes += 1;
    }
    let target = fromTrolleys[0] || rows[0];
    if (!target) {
      if (!units || stepIndex < 0) continue;
      const id = await addRunStepProductionEntry(run.id, stepIndex, { date, productId, quantity: units, isWaste: false });
      await db.productionEntries.update(id, { trolleyUnits: units, trolleyIds: ids, updatedAt: now });
      writes += 1;
      continue;
    }
    const before = Number(target.trolleyUnits) || 0;
    const quantity = Math.max(0, (Number(target.quantity) || 0) - before + units);
    if (!quantity && !units) {
      await removeEntry(run, target.id);
      writes += 1;
    } else if (before !== units || (target.trolleyIds || []).join() !== ids.join()) {
      await db.productionEntries.update(target.id, { quantity, trolleyUnits: units, trolleyIds: ids, updatedAt: now });
      writes += 1;
    }
  }
  return writes;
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
  return inOrder(() => reconcile(runId));
}

/** לפני הצגת סכומים — אצוות עם עגלות מהימים האחרונים */
export function reconcileRecentTrolleys(days = 3) {
  return inOrder(async () => {
    const from = new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
    const runs = await db.productionRuns.filter((r) => (r.trolleys || []).some((t) => t.date >= from)).toArray();
    let writes = 0;
    for (const run of runs) writes += await reconcile(run.id);
    return writes;
  });
}
