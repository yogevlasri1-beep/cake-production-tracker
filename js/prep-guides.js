/**
 * הוראות הכנה למוצרים: דף הוראות אחד משויך לכמה מוצרים, ובכל מוצר נשמר רק מה ששונה בו.
 * דף = הגדרה אחת `prepGuide.<מזהה>` (מסתנכרן ומגובה כמו כל הגדרה). מוצר = prepGuideId + prepChanges.
 * המזהים קבועים ולא מספר מקומי, כי המספר המקומי שונה בין מכשירים.
 */
import { db, getFlowStepsForFlow, updateProduct } from './db.js?v=772';
import { PROCESS_STEP_PARAM_FIELDS } from './process-materials-math.js?v=772';

const PREFIX = 'prepGuide.';
const newId = () => crypto.randomUUID();
const text = (v, max) => String(v ?? '').replace(/[ \t]+/g, ' ').trim().slice(0, max);
const LIMITS = Object.fromEntries(PROCESS_STEP_PARAM_FIELDS.map((f) => [f.key, f.max]));

/** מה שאפשר לכתוב בשלב. רק אלה נשווים בין הדף למוצר */
export const PREP_FIELDS = ['name', 'detail', 'minutes', 'tempC', 'machineName'];

function cleanNumber(key, label, value) {
  if (value === '' || value == null) return null;
  const n = Number(String(value).replace(',', '.'));
  if (!Number.isFinite(n) || n < 0 || n > LIMITS[key]) throw new Error(`${label}: מספר בין 0 ל-${LIMITS[key]}`);
  return Math.round(n * 10) / 10;
}

export function cleanPrepStep(raw = {}) {
  const name = text(raw.name, 80);
  if (!name) throw new Error('רשמו שם לשלב');
  return {
    id: raw.id || newId(),
    name,
    detail: text(raw.detail, 500),
    minutes: cleanNumber('minutes', 'זמן בדקות', raw.minutes),
    tempC: cleanNumber('tempC', 'חום', raw.tempC),
    machineName: text(raw.machineName, 80) || null,
  };
}

const sameStep = (a, b) => PREP_FIELDS.every((f) => (a[f] || null) === (b[f] || null));

/* ───────── דפים ───────── */

const asGuide = (row) => {
  const v = row?.value;
  return v?.id && v.name ? { ...v, steps: Array.isArray(v.steps) ? v.steps : [] } : null;
};

export async function loadPrepGuides() {
  const rows = await db.settings.where('key').startsWith(PREFIX).toArray();
  return rows.map(asGuide).filter(Boolean).sort((a, b) => a.name.localeCompare(b.name, 'he'));
}

export async function getPrepGuide(id) {
  return id ? asGuide(await db.settings.get(PREFIX + id)) : null;
}

async function cleanGuideName(name, exceptId) {
  const clean = text(name, 60);
  if (!clean) throw new Error('רשמו שם לדף ההוראות');
  if ((await loadPrepGuides()).some((g) => g.id !== exceptId && g.name === clean)) throw new Error(`כבר יש דף בשם «${clean}»`);
  return clean;
}

/** steps — העתקה מתזרים או מדף אחר. מקבלים מזהים חדשים */
export async function createPrepGuide(name, steps = []) {
  const guide = { id: newId(), name: await cleanGuideName(name), steps: steps.map((s) => cleanPrepStep({ ...s, id: null })) };
  await db.settings.put({ key: PREFIX + guide.id, value: guide });
  return guide;
}

/** קורא את הדף מחדש רגע לפני השמירה, כדי לא לדרוס שינוי שהגיע בינתיים */
async function changeGuide(id, change) {
  return db.transaction('rw', db.settings, async () => {
    const guide = await getPrepGuide(id);
    if (!guide) throw new Error('דף ההוראות לא נמצא');
    const next = { ...guide, ...change(guide) };
    await db.settings.put({ key: PREFIX + id, value: next });
    return next;
  });
}

export async function renamePrepGuide(id, name) {
  const clean = await cleanGuideName(name, id);
  return changeGuide(id, () => ({ name: clean }));
}

/** שלב קיים (לפי id) מתעדכן, חדש נוסף בסוף */
export async function savePrepStep(guideId, raw) {
  const step = cleanPrepStep(raw);
  await changeGuide(guideId, ({ steps }) => ({
    steps: steps.some((s) => s.id === step.id) ? steps.map((s) => (s.id === step.id ? step : s)) : [...steps, step],
  }));
  return step;
}

export const deletePrepStep = (guideId, stepId) => changeGuide(guideId, ({ steps }) => ({ steps: steps.filter((s) => s.id !== stepId) }));

export const insertPrepStep = (guideId, step, index) => changeGuide(guideId, ({ steps }) => ({
  steps: [...steps.slice(0, index), step, ...steps.slice(index)],
}));

export const orderPrepSteps = (guideId, ids) => changeGuide(guideId, ({ steps }) => ({
  // שלב שנוסף ממכשיר אחר ולא היה על המסך נשאר, בסוף
  steps: [...ids.map((id) => steps.find((s) => s.id === id)).filter(Boolean), ...steps.filter((s) => !ids.includes(s.id))],
}));

export async function deletePrepGuide(id) {
  const used = (await db.products.toArray()).filter((p) => p.prepGuideId === id);
  if (used.length) throw new Error(`הדף משויך ל${used.length === 1 ? `«${used[0].name}»` : `-${used.length} מוצרים`}. קודם מורידים את הסימון שלהם`);
  await db.settings.delete(PREFIX + id);
}

export async function stepsFromFlow(flowId) {
  return (await getFlowStepsForFlow(flowId)).map(({ name, detail, minutes, tempC, machineName }) => ({ name, detail, minutes, tempC, machineName }));
}

/* ───────── שיוך ───────── */

/** השינויים הנקודתיים של המוצר לא נמחקים בהסרה: סימון חוזר של אותו דף מחזיר אותם */
export async function assignPrepGuide(guideId, productIds, on) {
  if (on && !(await getPrepGuide(guideId))) throw new Error('דף ההוראות לא נמצא');
  for (const id of productIds) {
    const product = await db.products.get(Number(id));
    if (!product || (product.prepGuideId === guideId) === !!on) continue;
    await updateProduct(product.id, { prepGuideId: on ? guideId : null });
  }
}

/* ───────── הוראות סופיות של מוצר ───────── */

/** שינויים שנרשמו מול דף אחר לא חלים */
export function changesFor(product, guide) {
  const c = product?.prepChanges;
  const live = c && guide && c.guideId === guide.id ? c : {};
  return { guideId: guide?.id || null, edited: { ...live.edited }, hidden: [...(live.hidden || [])], added: [...(live.added || [])] };
}

/**
 * השלבים של המוצר: הדף + מה ששונה. changed = שדות ששונים מהדף, own = שלב שקיים רק במוצר, hidden = מוסתר במוצר.
 * withHidden — למסך העריכה, כדי שאפשר יהיה להחזיר.
 */
export function resolvePrepSteps(guide, product, { withHidden = false } = {}) {
  if (!guide) return [];
  const { edited, hidden, added } = changesFor(product, guide);
  const steps = guide.steps.map((s) => {
    const patch = edited[s.id] || {};
    const changed = PREP_FIELDS.filter((f) => f in patch && (patch[f] || null) !== (s[f] || null));
    return { ...s, ...patch, id: s.id, changed, own: false, hidden: hidden.includes(s.id) };
  });
  for (const { after, ...step } of added) {
    const at = steps.findIndex((s) => s.id === after);
    steps.splice(at < 0 ? steps.length : at + 1, 0, { ...step, changed: [], own: true, hidden: false });
  }
  return withHidden ? steps : steps.filter((s) => !s.hidden);
}

/** מוצרים עם אותן הוראות בדיוק → כרטיס אחד. rows: [{ name, steps }] */
export function groupSamePrep(rows) {
  const groups = [];
  for (const row of rows) {
    const same = groups.find((g) => g.steps.length === row.steps.length && g.steps.every((s, i) => sameStep(s, row.steps[i])));
    if (same) same.rows.push(row); else groups.push({ rows: [row], steps: row.steps });
  }
  return groups;
}
