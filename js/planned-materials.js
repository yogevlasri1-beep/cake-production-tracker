/**
 * חומרים ששויכו לתזרים מוצר לפני שידועה הכמות: `plannedMaterials` על אצוות המוצר.
 *
 * - אין כאן כמות, ולכן שום דבר לא יורד מאצוות החומר עד הסיום.
 * - האצווה מזוהה לפי מספר האצווה (P-…), שזהה בכל המכשירים. לא נשמר מספר מקומי.
 * - בסיום הכמות נרשמת ברישום הרגיל (assignProcessUse), והסימון נמחק.
 */
import { db, ValidationError } from './db.js?v=811';
import { listProductPortionSources } from './process-materials.js?v=811';

const codeOf = (run) => run?.processBatchCode || run?.batchNumber || '';

export const plannedMaterials = (run) => (Array.isArray(run?.plannedMaterials) ? run.plannedMaterials : []);

async function change(runId, build) {
  return db.transaction('rw', db.productionRuns, async () => {
    const run = await db.productionRuns.get(Number(runId));
    if (!run) throw new ValidationError('תהליך לא נמצא');
    const next = build(plannedMaterials(run));
    await db.productionRuns.update(run.id, { plannedMaterials: next });
    return next;
  });
}

/** items: [{ code, flowName }] */
export function planMaterials(runId, items = []) {
  return change(runId, (list) => {
    const have = new Set(list.map((x) => x.id));
    const fresh = items.filter((x) => x.code && !have.has(x.code));
    return [...list, ...fresh.map((x) => ({ id: x.code, sourceCode: x.code, flowName: x.flowName || '', addedAt: new Date().toISOString() }))];
  });
}

export function unplanMaterials(runId, codes = []) {
  const drop = new Set(codes);
  return change(runId, (list) => list.filter((x) => !drop.has(x.id)));
}

/** הסימונים של האצווה עם אצוות החומר עצמן, מקובצים לפי תזרים חומר, התוקף הישן קודם */
export async function plannedGroups(run) {
  const planned = plannedMaterials(run);
  if (!planned.length) return [];
  const codes = new Set(planned.map((x) => x.sourceCode));
  const runs = await db.productionRuns.filter((r) => codes.has(codeOf(r)) && r.flowKind === 'process').toArray();
  const groups = new Map();
  for (const item of planned) {
    const source = runs.find((r) => codeOf(r) === item.sourceCode) || null;
    const key = source ? `f${source.flowId}` : `x${item.id}`;
    if (!groups.has(key)) groups.set(key, { flowId: source?.flowId || null, flowName: source?.flowName || item.flowName, items: [] });
    groups.get(key).items.push({ ...item, source });
  }
  for (const g of groups.values()) {
    g.items.sort((a, b) => String(a.source?.expiresAt || '9999').localeCompare(String(b.source?.expiresAt || '9999')) || Number(a.source?.id) - Number(b.source?.id));
  }
  return [...groups.values()];
}

/** מה להציע בפתיחת תזרים מוצר: כל תזרים חומר משויך שיש לו אצווה פתוחה. הראשונה בכל תזרים = התוקף הישן */
export async function suggestedMaterials(flowId) {
  return (await listProductPortionSources(flowId)).filter((s) => s.batches.length);
}
