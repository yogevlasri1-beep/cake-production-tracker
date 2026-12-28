/**
 * «מה מייצרים היום?»: בוחרים מוצרים, ומקבלים את תזרימי החומרים שמשויכים אליהם.
 *
 * - כולל תזרים שמזין תזרים אחר (למשל «תפוחים מבושלים» ← «מלית תפוחים»), לפי הסדר: המזין קודם.
 * - הכול מסומן, חוץ ממה שכבר מוכן (אצווה פתוחה עם יתרה ובתוקף) או כבר בעבודה.
 * - מזין שכל מי שצריך אותו כבר מוכן — לא מסומן.
 */
import { db, getFlowStepsForFlow, getProducts, resolveFlowsForProduct } from './db.js?v=816';
import { listProcessFlows, listProcessRuns } from './process-materials.js?v=816';
import { processRemainingKg } from './process-materials-math.js?v=816';
import { startMaterialRun } from './auto-lots.js?v=816';
import { todayISO } from './utils.js?v=816';

const linkedIds = (flow) => (flow.linkedProductFlowIds || []).map(Number).filter(Boolean);

/** התזרימים שמזינים תזרים חומר */
export function feedersOf(flow) {
  return [...new Set((flow?.materials || []).map((m) => Number(m.pullFlowId || m.sourceFlowId)).filter(Boolean))];
}

/** מוצרים פעילים שיש להם לפחות תזרים חומרים אחד: Map(productId → מזהי תזרימי חומר) */
export async function productsWithMaterials() {
  const [flows, products, links] = await Promise.all([listProcessFlows(), getProducts(true), db.productFlowLinks.toArray()]);
  const linked = new Set(links.map((l) => Number(l.productId)));
  const byCategory = new Map(); // מוצר בלי שיוך משלו: לפי הקטגוריה, פעם אחת לכל קטגוריה
  const out = [];
  for (const product of products.filter((p) => p.active !== false)) {
    const own = linked.has(Number(product.id));
    const key = Number(product.categoryId);
    let ids = own ? null : byCategory.get(key);
    if (!ids) {
      ids = new Set((await resolveFlowsForProduct(product.id)).map((f) => Number(f.id)));
      if (!own) byCategory.set(key, ids);
    }
    const flowIds = flows.filter((f) => linkedIds(f).some((id) => ids.has(id))).map((f) => Number(f.id));
    if (flowIds.length) out.push({ product, flowIds });
  }
  return out;
}

/** מצב החומר עכשיו, מתוך האצוות הפתוחות שלו. טהור. */
export function materialState(runs, today) {
  const open = runs.filter((r) => !r.closedManually).map((run) => ({ run, left: processRemainingKg(run) }));
  const has = ({ run, left }) => left > 0.0005 || (left == null && run.status === 'completed'); // הסתיימה בלי משקל
  const ready = open.filter((r) => has(r) && !(r.run.expiresAt && r.run.expiresAt < today));
  if (ready.length) {
    const dates = ready.map(({ run }) => run.expiresAt).filter(Boolean).sort();
    return { kind: 'ready', kg: Math.round(ready.reduce((sum, r) => sum + (r.left || 0), 0) * 1000) / 1000, expiresAt: dates[0] || null };
  }
  if (open.some(({ run, left }) => left == null && run.status === 'active')) return { kind: 'working' };
  if (open.some(has)) return { kind: 'expired' };
  return { kind: 'none' };
}

/**
 * הרשימה לאישור, המזין לפני מי שצריך אותו. טהור.
 * rows: [{ flow, state, hasSteps }] לכל תזרימי החומר; flowIds — המשויכים למוצרים שנבחרו.
 */
export function buildDayList(rows, flowIds) {
  const byId = new Map(rows.map((r) => [Number(r.flow.id), r]));
  const out = [];
  const seen = new Set();
  const visit = (id) => {
    if (seen.has(id) || !byId.has(id)) return;
    seen.add(id);
    feedersOf(byId.get(id).flow).forEach(visit);
    out.push(byId.get(id));
  };
  flowIds.map(Number).forEach(visit);
  const direct = new Set(flowIds.map(Number));
  const checked = new Map();
  // מהסוף להתחלה: קודם מי שצריך, ואז מי שמזין אותו
  for (const row of [...out].reverse()) {
    const id = Number(row.flow.id);
    const makes = row.hasSteps && (row.state.kind === 'none' || row.state.kind === 'expired');
    checked.set(id, makes && (direct.has(id) || out.some((r) => checked.get(Number(r.flow.id)) && feedersOf(r.flow).includes(id))));
  }
  return out.map((row) => ({
    ...row,
    checked: checked.get(Number(row.flow.id)),
    feeds: out.filter((r) => feedersOf(r.flow).includes(Number(row.flow.id))).map((r) => r.flow.name),
  }));
}

export async function dayMaterials(flowIds, today = todayISO()) {
  const [flows, runs] = await Promise.all([listProcessFlows(), listProcessRuns()]);
  const rows = await Promise.all(flows.map(async (flow) => ({
    flow,
    state: materialState(runs.filter((r) => Number(r.flowId) === Number(flow.id)), today),
    hasSteps: (await getFlowStepsForFlow(flow.id)).length > 0,
  })));
  return buildDayList(rows, flowIds);
}

let starting = null;

/** פותח את כולם לפי הסדר. תזרים שנכשל לא עוצר את האחרים. לחיצה כפולה מקבלת את אותה פתיחה. */
export function startDayMaterials(flowIds) {
  starting ??= (async () => {
    const opened = [];
    const failed = [];
    for (const flowId of flowIds.map(Number)) {
      try {
        opened.push({ flowId, runId: Number(await startMaterialRun(flowId)) });
      } catch (err) {
        failed.push({ flowId, reason: err?.message || 'שגיאה' });
      }
    }
    return { opened, failed };
  })().finally(() => { starting = null; });
  return starting;
}
