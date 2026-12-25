/**
 * «דורש טיפול» בעמדת המנהל (מגרסה 712).
 *
 * רק קורא ממה שכבר רשום: אצוות פתוחות, ניקיונות, תוקף, עלויות, משימות ותקלות.
 * לא שומר כלום, ואין כאן מקום נוסף לרשום משהו.
 */
import { db } from './db.js?v=798';
import { findStaleOpenRuns, productHasCost } from './calc.js?v=798';
import { listExpiryNotices } from './process-materials.js?v=798';
import { addDaysISO } from './utils.js?v=798';

const CLEANING_DAYS = 14;

export const runCodeOf = (run) => String(run?.processBatchCode || run?.batchNumber || `#${run?.id}`);

const runRef = (run) => ({ id: run.id, date: run.date || '', label: `${runCodeOf(run)} · ${run.flowName || 'תזרים'}`, code: runCodeOf(run) });
const codesLine = (refs) => `${refs.slice(0, 3).map((r) => r.code).join(', ')}${refs.length > 3 ? ` ועוד ${refs.length - 3}` : ''}`;
const count = (n, one, many) => (n === 1 ? one : `${n} ${many}`);

/** חישוב טהור מתוך הרשומות — כל שורה: מה, פירוט, ואילו אצוות נפתחות בלחיצה */
export function buildManagerAttention({
  runs = [], cleaningChecks = [], expiry = [], products = [], tasks = [], incidents = [], today, nowMs = Date.now(),
}) {
  const out = [];
  const openIncidents = incidents.filter((i) => i.status !== 'resolved');
  if (openIncidents.length) {
    out.push({ key: 'incidents', title: count(openIncidents.length, 'תקלה פתוחה', 'תקלות פתוחות'), sub: openIncidents[0].title || '', tab: 'incidents' });
  }
  const urgent = tasks.filter((t) => t.kind === 'task' && t.status !== 'done' && (t.priority === 'high' || (t.dueDate && t.dueDate <= today)));
  if (urgent.length) {
    out.push({ key: 'tasks', title: count(urgent.length, 'משימה דחופה', 'משימות דחופות'), sub: urgent[0].title || '', tab: 'tasks' });
  }
  const stale = findStaleOpenRuns(runs, nowMs);
  if (stale.length) {
    const refs = stale.map((s) => runRef(s.run));
    out.push({ key: 'stale', title: `${count(stale.length, 'אצווה פתוחה', 'אצוות פתוחות')} יותר מדי זמן`, sub: codesLine(refs), runs: refs });
  }
  if (expiry.length) {
    const byId = new Map(runs.map((r) => [String(r.id), r]));
    const refs = expiry.map((n) => runRef(byId.get(String(n.runId)) || { id: n.runId, batchNumber: n.code, flowName: n.name }));
    out.push({ key: 'expiry', title: count(expiry.length, 'חומר אחד עומד לפוג', 'חומרים עומדים לפוג'), sub: codesLine(refs), runs: refs });
  }
  const from = addDaysISO(today, -CLEANING_DAYS);
  const done = new Map(runs.filter((r) => r.status === 'completed' && (r.date || '') >= from).map((r) => [String(r.id), r]));
  const open = cleaningChecks.filter((c) => !c.checked && done.has(String(c.runId)));
  if (open.length) {
    const refs = [...new Set(open.map((c) => String(c.runId)))].map((id) => runRef(done.get(id)));
    out.push({ key: 'cleaning', title: count(open.length, 'ניקיון אחד לא סומן', 'ניקיונות לא סומנו'), sub: `באצוות שהסתיימו: ${codesLine(refs)}`, runs: refs });
  }
  const noCost = products.filter((p) => p.active !== false && !productHasCost(p));
  if (noCost.length) {
    out.push({ key: 'cost', title: count(noCost.length, 'מוצר אחד בלי עלות', 'מוצרים בלי עלות'), sub: 'בלי עלות אין חישוב רווח', products: true });
  }
  return out;
}

export async function loadManagerAttention(today, { products = [], tasks = [], incidents = [] } = {}) {
  const [runs, cleaningChecks, expiry] = await Promise.all([
    db.productionRuns.toArray(),
    db.runCleaningChecks.toArray(),
    listExpiryNotices(today).catch(() => []),
  ]);
  return buildManagerAttention({ runs, cleaningChecks, expiry, products, tasks, incidents, today });
}
