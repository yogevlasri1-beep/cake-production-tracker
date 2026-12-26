/**
 * «מייצרים» — אילו מוצרים מתוכננים באצווה, וההוראות שלהם.
 * נשמר על האצווה: plannedProducts = [{ id, productSid, productName, steps }].
 * ההוראות הן עותק מרגע הסימון, כדי שאצווה ישנה לא תשתנה כשמתקנים דף הוראות.
 * המוצר מזוהה ב-productSid (קבוע בכל המכשירים), וגם id = productSid, כדי ששני מכשירים שסימנו אותו מוצר לא יכפילו.
 */
import { db } from './db.js?v=802';
import { groupSamePrep, loadProductPrep } from './prep-guides.js?v=802';
import { ensureSyncId } from './sync/id-map.js?v=802';
import { resolveProductId } from './trolleys.js?v=802';

const copyStep = ({ id, name, detail, minutes, tempC, machineName, machineText, bakingText, changed, own }) => ({
  id, name, detail: detail || '', minutes: minutes ?? null, tempC: tempC ?? null, machineName: machineName || null,
  ...(bakingText ? { bakingText } : {}), ...(machineText ? { machineText } : {}), ...(own || changed?.length ? { differs: true } : {}),
});

async function snapshot(productId) {
  const { product, steps } = await loadProductPrep(productId);
  const sid = await ensureSyncId('products', product.id);
  return { id: sid, productSid: sid, productName: product.name || '', steps: steps.map(copyStep) };
}

// פעולה אחת בכל רגע — שתי לחיצות מהירות לא יוצרות שני מזהים לאותו מוצר
let chain = Promise.resolve();
function inOrder(work) {
  const result = chain.then(work, work);
  chain = result.catch(() => {});
  return result;
}

async function snapshots(ids) {
  const out = [];
  for (const id of ids) out.push(await snapshot(id));
  return out;
}

async function changePlan(runId, change) {
  return db.transaction('rw', db.productionRuns, async () => {
    const run = await db.productionRuns.get(Number(runId));
    if (!run) throw new Error('האצווה לא נמצאה');
    const next = change(run.plannedProducts || []);
    await db.productionRuns.update(run.id, { plannedProducts: next });
  });
}

/** מוסיף ומסיר. מוצר שכבר מסומן נשאר עם העותק שלו */
export function changeRunPlan(runId, { add = [], remove = [] }) {
  return inOrder(async () => {
    const fresh = await snapshots(add);
    await changePlan(runId, (list) => {
      const kept = list.filter((x) => !remove.includes(x.id));
      return [...kept, ...fresh.filter((x) => !kept.some((k) => k.id === x.id))];
    });
  });
}

/** נרשם ייצור למוצר שלא סומן → מצטרף ל«מייצרים». אצווה בלי סימון נשארת בלי סימון */
export async function joinRunPlan(runId, productId) {
  const run = await db.productionRuns.get(Number(runId));
  if (!run?.plannedProducts?.length) return;
  try { await changeRunPlan(run.id, { add: [Number(productId)] }); } catch (err) { console.warn('הוספה ל«מייצרים» נכשלה', err); }
}

/** המסומנים ראשונים, השאר בסדר שהיו */
export function plannedFirst(products, plannedIds) {
  const planned = products.filter((p) => plannedIds.has(Number(p.id)));
  return [...planned, ...products.filter((p) => !planned.includes(p))];
}

const sameSteps = (a, b) => a.length === b.length && groupSamePrep([{ steps: a }, { steps: b }]).length === 1;

/** המוצר המקומי של כל שורה, והאם ההוראות השתנו מאז (רק לאצווה פתוחה) */
export async function loadRunPlan(run) {
  return Promise.all((run.plannedProducts || []).map(async (item) => {
    const productId = await resolveProductId(item);
    const product = productId ? await db.products.get(productId) : null;
    const now = product && run.status === 'active' ? (await loadProductPrep(product.id)).steps : item.steps;
    return { ...item, product, stale: !sameSteps(item.steps, now) };
  }));
}

/** ↻ מעדכן באצווה פתוחה את העותק של המוצרים האלה להוראות של עכשיו */
export function refreshRunPlan(runId, productIds) {
  return inOrder(async () => {
    const fresh = await snapshots(productIds);
    await changePlan(runId, (list) => list.map((x) => {
      const now = fresh.find((f) => f.id === x.id || f.productName === x.productName);
      return now ? { ...now, id: x.id } : x;
    }));
  });
}
