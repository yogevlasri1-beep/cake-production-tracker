/**
 * הוראות הכנה למוצרים: דף הוראות אחד משויך לכמה מוצרים, ובכל מוצר נשמר רק מה ששונה בו.
 * דף = הגדרה אחת `prepGuide.<מזהה>` (מסתנכרן ומגובה כמו כל הגדרה). מוצר = prepGuideId + prepChanges.
 * המזהים קבועים ולא מספר מקומי, כי המספר המקומי שונה בין מכשירים.
 */
import { db, getFlow, getFlowStepsForFlow, resolveFlowsForProduct, updateProduct } from './db.js?v=808';
import {
  formatBakingProfileOvensSummary, getBakingProfiles, getMachineSettingsForProduct, getProductBakingProfileLink, listMachineSetups,
  loadMachineContext, machineFieldsText,
} from './kitchen-db.js?v=808';
import { formatStepParams, inferProcessStepType, PROCESS_STEP_PARAM_FIELDS } from './process-materials-math.js?v=808';
import { ensureSyncId, getMetaBySyncId } from './sync/id-map.js?v=808';

const PREFIX = 'prepGuide.';
const newId = () => crypto.randomUUID();
const text = (v, max) => String(v ?? '').replace(/[ \t]+/g, ' ').trim().slice(0, max);
const LIMITS = Object.fromEntries(PROCESS_STEP_PARAM_FIELDS.map((f) => [f.key, f.max]));

/**
 * מה שאפשר לכתוב בשלב. רק אלה נשווים בין הדף למוצר.
 * machineSet — איזו הגדרה של המכונה (מזהה קבוע), ריק = זו שחלה על המוצר.
 * bakingProfile — 'product' = פרופיל האפייה של המוצר, או מזהה קבוע של פרופיל. נשמר רק הקישור: המספרים נרשמים במקום אחד.
 */
export const PREP_FIELDS = ['name', 'detail', 'minutes', 'tempC', 'machineName', 'machineSet', 'bakingProfile'];
const SHOWN_FIELDS = ['name', 'detail', 'minutes', 'tempC', 'machineName', 'machineText', 'bakingText'];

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
    machineSet: (text(raw.machineName, 80) && raw.machineSet) || null,
    bakingProfile: raw.bakingProfile || null,
  };
}

/** after: מזהה שלב, 'first' להתחלה, או ריק / שלב שכבר לא קיים = בסוף */
function insertAfter(steps, after, step) {
  const at = after === 'first' ? 0 : steps.findIndex((s) => s.id === after) + 1 || steps.length;
  return [...steps.slice(0, at), step, ...steps.slice(at)];
}

const sameStep = (a, b) => SHOWN_FIELDS.every((f) => (a[f] || null) === (b[f] || null));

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

/** steps — העתקה מתזרים או מדף אחר. מקבלים מזהים חדשים. flowSid — מאיזה תזרים נמשך */
export async function createPrepGuide(name, steps = [], flowSid = null) {
  const guide = { id: newId(), name: await cleanGuideName(name), steps: steps.map((s) => cleanPrepStep({ ...s, id: null })), ...(flowSid ? { flowSid } : {}) };
  await db.settings.put({ key: PREFIX + guide.id, value: guide });
  return guide;
}

/** שם פנוי לשכפול: «בחושות», «בחושות 2»… */
export function freeGuideName(name, guides) {
  const taken = new Set(guides.map((g) => g.name));
  let free = text(name, 60);
  for (let n = 2; taken.has(free); n += 1) free = `${text(name, 55)} ${n}`;
  return free;
}

/** דף חדש ונפרד עם אותם שלבים, משויך למוצרים שנבחרו. הדף המקורי לא משתנה */
export async function copyPrepGuide(name, steps, productIds = []) {
  const guide = await createPrepGuide(name, steps);
  await assignPrepGuide(guide.id, productIds, true);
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

/* ───────── משיכה מהתזרים ───────── */

/** התזרימים של המוצר שיש מה למשוך מהם: [{ flow, steps }] */
export async function pullableFlows(productId) {
  const out = [];
  for (const flow of await resolveFlowsForProduct(productId)) {
    if (flow.flowKind === 'process') continue;
    const steps = await stepsFromFlow(flow.id);
    if (steps.length) out.push({ flow, steps });
  }
  return out;
}

/** הדף שכבר נמשך מהתזרים, או דף שנכתב ביד עם אותו שם. שינוי שם של הדף לא מנתק אותו */
async function guideOfFlow(flow, guides) {
  const flowSid = await ensureSyncId('flows', flow.id);
  return { flowSid, guide: guides.find((g) => g.flowSid === flowSid) || guides.find((g) => !g.flowSid && g.name === text(flow.name, 60)) || null };
}

/** מה אפשר למשוך: כל מוצר פעיל בלי הוראות, והתזרימים שלו */
export async function loadPullPlan(products) {
  const guides = await loadPrepGuides();
  const open = products.filter((p) => !guides.some((g) => g.id === p.prepGuideId));
  const flows = new Map();
  const rows = [];
  for (const product of open) {
    const found = await pullableFlows(product.id);
    for (const { flow, steps } of found) {
      if (!flows.has(flow.id)) flows.set(flow.id, { id: flow.id, name: flow.name, stepCount: steps.length, guideName: (await guideOfFlow(flow, guides)).guide?.name || '' });
    }
    if (found.length) rows.push({ product, flowIds: found.map((x) => x.flow.id) });
  }
  return { flows: [...flows.values()], rows, done: products.length - open.length, noFlow: open.length - rows.length };
}

let pulling = Promise.resolve();

/**
 * עותק של שלבי התזרים → דף הוראות אחד לתזרים, והמוצרים משויכים אליו. התזרים עצמו לא משתנה.
 * תזרים שכבר נמשך — מצטרפים לדף שלו. מוצר שכבר יש לו הוראות לא משתנה. אחד אחרי השני, כדי שלחיצה כפולה לא תיצור שני דפים.
 */
export function pullFromFlow(flowId, productIds) {
  const work = async () => {
    const flow = await getFlow(flowId);
    if (!flow) throw new Error('התזרים לא נמצא');
    const guides = await loadPrepGuides();
    const ids = [];
    for (const id of productIds) {
      const product = await db.products.get(Number(id));
      if (product && !guides.some((g) => g.id === product.prepGuideId)) ids.push(product.id);
    }
    if (!ids.length) return { guide: null, created: false, count: 0 };
    const { flowSid, guide: found } = await guideOfFlow(flow, guides);
    let guide = found;
    if (!guide) {
      const steps = await stepsFromFlow(flow.id);
      if (!steps.length) throw new Error(`בתזרים «${flow.name}» אין שלבים`);
      guide = await createPrepGuide(freeGuideName(flow.name || 'תזרים', guides), steps, flowSid);
    }
    await assignPrepGuide(guide.id, ids, true);
    return { guide, created: !found, count: ids.length };
  };
  const result = pulling.then(work);
  pulling = result.catch(() => {});
  return result;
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
  let steps = guide.steps.map((s) => {
    const patch = edited[s.id] || {};
    const changed = PREP_FIELDS.filter((f) => f in patch && (patch[f] || null) !== (s[f] || null));
    return { ...s, ...patch, id: s.id, changed, own: false, hidden: hidden.includes(s.id) };
  });
  for (const { after, ...step } of added) {
    steps = insertAfter(steps, after, { ...step, changed: [], own: true, hidden: false });
  }
  return withHidden ? steps : steps.filter((s) => !s.hidden);
}

/** «165° · 40 דק׳», ליד שם השלב */
export const prepStepParams = (step) => formatStepParams({ ...step, machineName: null });

// «175°C · 28 דק׳» בשורה בעברית: בלי בידוד הדפדפן מחליף בין החום לזמן
const keepOrder = (t) => t.replace(/\u200e/g, '').replace(/-?[\d.]+ ?°C/g, '\u2066$&\u2069');

/** השורות הקטנות מתחת לשלב: פרופיל האפייה, והמכונה עם ההגדרות שלה */
export const prepStepSetup = (step) => [
  step.bakingText && `🔥 ${step.bakingText}`,
  step.machineName && `⚙️ ${step.machineName}${step.machineText ? `: ${step.machineText}` : ''}`,
].filter(Boolean).map(keepOrder);

export const isBakeStep = (step) => inferProcessStepType(step?.name) === 'bake';

/** הפרופיל של המוצר: בשלב שנבחר בו, או לבד בשלב אפייה בלי חום וזמן */
export function withBakingText(steps, bakingText) {
  if (!bakingText) return steps;
  return steps.map((s) => (s.bakingProfile === 'product' || (!s.bakingProfile && s.tempC == null && s.minutes == null && isBakeStep(s)) ? { ...s, bakingText } : s));
}

async function localIdOf(collection, syncId) {
  const meta = await getMetaBySyncId(syncId);
  return meta?.collection === collection ? Number(meta.localKey) : null;
}

/** מוסיף לשלבים את הפרמטרים של הפרופיל והמכונה, מהמקום שבו הם רשומים. בלי מוצר (בדף המשותף) — מה שתלוי במוצר נשאר כללי */
export async function withSetup(steps, productId = null) {
  let out = steps;
  if (steps.some((s) => s.bakingProfile || isBakeStep(s))) {
    const own = productId ? (await getProductBakingProfileLink(productId))?.profile : null;
    out = withBakingText(out, productId ? (own ? formatBakingProfileOvensSummary(own) : '') : 'לפי פרופיל האפייה של כל מוצר');
    if (steps.some((s) => s.bakingProfile && s.bakingProfile !== 'product')) {
      const profiles = await getBakingProfiles();
      out = await Promise.all(out.map(async (s) => {
        if (!s.bakingProfile || s.bakingProfile === 'product') return s;
        const id = await localIdOf('bakingProfiles', s.bakingProfile);
        const profile = profiles.find((p) => p.id === id);
        return profile ? { ...s, bakingText: `${profile.name} · ${formatBakingProfileOvensSummary(profile)}` } : s;
      }));
    }
  }
  if (!steps.some((s) => s.machineName)) return out;
  const ctx = await loadMachineContext();
  const mine = productId ? await getMachineSettingsForProduct(productId, ctx) : [];
  const every = listMachineSetups(ctx);
  return Promise.all(out.map(async (s) => {
    if (!s.machineName) return s;
    const id = s.machineSet ? await localIdOf('productionMachineProducts', s.machineSet) : null;
    const setup = (id && every.find((m) => m.assignmentId === id && m.machineName === s.machineName)) || mine.find((m) => m.machineName === s.machineName);
    return setup?.fields.length ? { ...s, machineText: machineFieldsText(setup.fields) } : s;
  }));
}

/** מה אפשר לבחור בשלב: פרופילי אפייה, והגדרות לכל מכונה. auto = מה שיוצג לבד במוצר הזה */
export async function loadSetupChoices(productId = null) {
  const ctx = await loadMachineContext();
  const profiles = [];
  for (const p of await getBakingProfiles()) profiles.push({ sid: await ensureSyncId('bakingProfiles', p.id), name: p.name, text: formatBakingProfileOvensSummary(p) });
  const setups = [];
  for (const m of listMachineSetups(ctx)) {
    setups.push({ sid: await ensureSyncId('productionMachineProducts', m.assignmentId), machineName: m.machineName, label: m.scopeLabel, text: machineFieldsText(m.fields) });
  }
  const own = productId ? (await getProductBakingProfileLink(productId))?.profile : null;
  return {
    machines: ctx.machines.map((m) => m.name), profiles, setups,
    auto: {
      baking: own ? formatBakingProfileOvensSummary(own) : '',
      machines: Object.fromEntries((productId ? await getMachineSettingsForProduct(productId, ctx) : []).map((m) => [m.machineName, machineFieldsText(m.fields)])),
    },
  };
}

/** כל מה שצריך כדי להציג או לערוך הוראות של מוצר. shared — כמה מוצרים משתמשים בדף */
export async function loadProductPrep(productId) {
  const product = await db.products.get(Number(productId));
  if (!product) throw new Error('המוצר לא נמצא');
  const guide = await getPrepGuide(product.prepGuideId);
  const all = await withSetup(resolvePrepSteps(guide, product, { withHidden: true }), product.id);
  return {
    product, guide, all, steps: all.filter((s) => !s.hidden),
    flows: guide ? [] : (await pullableFlows(product.id)).map(({ flow, steps }) => ({ id: flow.id, name: flow.name, stepCount: steps.length })),
    shared: guide ? (await db.products.toArray()).filter((p) => p.prepGuideId === guide.id).length : 0,
  };
}

/* ───────── שינוי במוצר אחד ───────── */

async function changeProduct(productId, change) {
  const product = await db.products.get(Number(productId));
  const guide = await getPrepGuide(product?.prepGuideId);
  if (!guide) throw new Error('למוצר אין דף הוראות');
  const changes = changesFor(product, guide);
  change(changes, guide);
  await updateProduct(product.id, { prepChanges: changes });
}

/** after — אחרי איזה שלב (לשלב חדש או לשלב של המוצר בלבד). נשמר רק מה ששונה מהדף */
export async function saveProductStep(productId, raw, after) {
  const step = cleanPrepStep(raw);
  await changeProduct(productId, (c, guide) => {
    const base = guide.steps.find((s) => s.id === step.id);
    if (base) {
      const diff = Object.fromEntries(PREP_FIELDS.filter((f) => (step[f] || null) !== (base[f] || null)).map((f) => [f, step[f]]));
      if (Object.keys(diff).length) c.edited[step.id] = diff; else delete c.edited[step.id];
      return;
    }
    const at = c.added.findIndex((s) => s.id === step.id);
    const row = { ...step, after: after === step.id ? c.added[at]?.after ?? null : after || null };
    if (at < 0) c.added.push(row); else c.added[at] = row;
  });
}

/** שינוי לכל המוצרים של הדף. מה ששונה בשלב הזה במוצר עצמו מתאפס, כי עכשיו זה הערך המשותף */
export async function saveSharedStep(productId, guideId, raw, after) {
  const step = cleanPrepStep(raw);
  await changeGuide(guideId, ({ steps }) => {
    if (steps.some((s) => s.id === step.id)) return { steps: steps.map((s) => (s.id === step.id ? step : s)) };
    return { steps: insertAfter(steps, after, step) };
  });
  await changeProduct(productId, (c) => { delete c.edited[step.id]; });
}

export const hideProductStep = (productId, stepId, hidden) => changeProduct(productId, (c) => {
  c.hidden = c.hidden.filter((id) => id !== stepId);
  if (hidden) c.hidden.push(stepId);
});

/** שלב של הדף חוזר למשותף; שלב של המוצר בלבד נמחק, ומי שהיה אחריו נשאר במקומו */
export const resetProductStep = (productId, stepId) => changeProduct(productId, (c) => {
  delete c.edited[stepId];
  const gone = c.added.find((s) => s.id === stepId);
  if (!gone) return;
  c.added = c.added.filter((s) => s !== gone).map((s) => (s.after === stepId ? { ...s, after: gone.after } : s));
});

/** מוצרים עם אותן הוראות בדיוק → כרטיס אחד. rows: [{ name, steps }] */
export function groupSamePrep(rows) {
  const groups = [];
  for (const row of rows) {
    const same = groups.find((g) => g.steps.length === row.steps.length && g.steps.every((s, i) => sameStep(s, row.steps[i])));
    if (same) same.rows.push(row); else groups.push({ rows: [row], steps: row.steps });
  }
  return groups;
}
