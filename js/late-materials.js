/**
 * ייצור שהשתנה אחרי שהאצווה כבר הסתיימה: כמה חומר להוסיף או להחזיר.
 *
 * מחשבים רק את ההפרש (מה שנוסף או ירד × הרכב המוצר), כך שמה שנרשם ביד בסיום לא נדרס.
 * הרישום הוא הרישום הרגיל: שיוך מאצוות החומר (assignProcessUse), וחומר בלי מתכון (addReadyMaterial).
 */
import { db, getRunPortionLogs, getRunProductionEntries } from './db.js?v=817';
import { clusterMaterialRows } from './kitchen-db.js?v=817';
import { assignProcessUse, looseName } from './process-materials.js?v=817';
import { percentFromKg, processRemainingKg } from './process-materials-math.js?v=817';
import { madeKg, madeProducts, materialByProducts, splitAcross } from './finish-materials.js?v=817';
import { addReadyMaterial, isReadyLog, removeReadyMaterial, updateReadyMaterial } from './ready-materials.js?v=817';

const EPS = 0.0005;
const round3 = (n) => Math.round(Number(n) * 1000) / 1000;
const sum = (list) => round3(list.reduce((s, x) => s + (Number(x.kg) || 0), 0));
const logKg = (l) => (Number(l.count) || 0) * (Number(l.weight) || 0);

async function quantities(runId) {
  const qty = new Map();
  for (const e of await getRunProductionEntries(Number(runId))) qty.set(Number(e.productId), (qty.get(Number(e.productId)) || 0) + (Number(e.quantity) || 0));
  return qty;
}

/** לקרוא לפני שמשנים ייצור. null = האצווה עוד פתוחה (החומרים ייקבעו בסיום) */
export async function productionSnapshot(runId) {
  const run = runId ? await db.productionRuns.get(Number(runId)) : null;
  return run && run.flowKind !== 'process' && run.status === 'completed' ? quantities(run.id) : null;
}

/** מה השתנה מאז before, ומה זה אומר לכל חומר. null = אין מה לעדכן */
export async function lateMaterialsInfo(runId, before) {
  const run = await db.productionRuns.get(Number(runId));
  if (!run || !before) return null;
  const after = await quantities(run.id);
  const diff = new Map([...new Set([...before.keys(), ...after.keys()])]
    .map((id) => [id, round3((after.get(id) || 0) - (before.get(id) || 0))]).filter(([, n]) => Math.abs(n) > EPS));
  if (!diff.size) return null;
  const changed = await madeProducts(diff);
  if (!changed.length) return null;
  const rows = [];
  const unknown = [];

  const flowNames = new Set();
  const groups = new Map();
  for (const c of run.processUseCopies || []) {
    const key = c.flowId ? `f${c.flowId}` : `n${c.flowName}`;
    if (!groups.has(key)) groups.set(key, { flowId: c.flowId, name: c.flowName || 'חומר', copies: [] });
    groups.get(key).copies.push(c);
  }
  for (const [key, g] of groups) {
    const flow = g.flowId ? await db.flows.get(Number(g.flowId)) : null;
    const recipe = flow?.recipeId ? await db.recipes.get(Number(flow.recipeId)) : null;
    const names = [g.name, flow?.name, recipe?.name];
    names.filter(Boolean).forEach((n) => flowNames.add(looseName(n)));
    const { kg, lines } = materialByProducts(changed, { recipeId: flow?.recipeId || null, names });
    if (kg == null) { unknown.push(g.name); continue; }
    if (Math.abs(kg) <= EPS) continue;
    const batches = [];
    for (const id of new Set(g.copies.map((c) => Number(c.sourceRunId)))) {
      const source = await db.productionRuns.get(id);
      if (source && !source.closedManually) batches.push({ id, expiresAt: source.expiresAt || '9999', left: Math.max(0, processRemainingKg(source) || 0) });
    }
    batches.sort((a, b) => a.expiresAt.localeCompare(b.expiresAt) || a.id - b.id);
    const max = kg > 0 ? sum(batches.map((b) => ({ kg: b.left }))) : sum(g.copies);
    rows.push({ key, kind: 'flow', name: g.name, add: kg > 0, want: Math.abs(kg), kg: Math.min(Math.abs(kg), max), max, lines, batches, copyIds: g.copies.map((c) => c.id) });
  }

  const clusterOf = new Map();
  for (const { members } of clusterMaterialRows(await db.rawMaterials.toArray())) for (const m of members) clusterOf.set(Number(m.id), Number(members[0].id));
  const keyOf = (id) => clusterOf.get(Number(id)) ?? Number(id);
  const need = new Map();
  for (const m of changed) {
    for (const c of m.comp.components.filter((x) => x.kind === 'portion' && x.material)) {
      if (flowNames.has(looseName(c.material.name))) continue;
      const per = m.comp.usesKg ? (m.comp.totalWeightGrams > 0 ? c.effectiveWeightGrams / m.comp.totalWeightGrams : 0) : c.effectiveWeightGrams / 1000;
      const row = need.get(keyOf(c.material.id)) || { materialId: Number(c.material.id), name: c.material.name, kg: 0 };
      row.kg += m.qty * per;
      need.set(keyOf(c.material.id), row);
    }
  }
  const logged = new Map();
  for (const l of getRunPortionLogs(run).filter((x) => isReadyLog(x) && x.sourceRawMaterialId)) {
    const key = keyOf(l.sourceRawMaterialId);
    if (!logged.has(key)) logged.set(key, { materialId: Number(l.sourceRawMaterialId), name: l.name, kg: 0 });
    logged.get(key).kg += logKg(l);
  }
  const beforeKg = madeKg(await madeProducts(before));
  const none = ![...before.values()].some((n) => n > 0);
  // חומר שאינו בהרכב (שוקולד מעל): לפי היחס למה שכבר יוצר
  for (const [key, l] of logged) if (!need.has(key) && beforeKg > 0) need.set(key, { ...l, kg: l.kg * (madeKg(changed) / beforeKg) });
  for (const [key, n] of need) {
    const have = logged.get(key);
    const kg = round3(n.kg);
    // חומר שלא נרשם בסיום — מישהו בחר לא לרשום אותו, לא מציעים שוב
    if (Math.abs(kg) <= EPS || (!have && !(none && kg > 0))) continue;
    const max = kg > 0 ? null : round3(have.kg);
    rows.push({ key: `m${key}`, kind: 'ready', name: have?.name || n.name, materialId: have?.materialId || n.materialId, ids: [...clusterOf].filter(([, k]) => k === key).map(([id]) => id), add: kg > 0, want: Math.abs(kg), kg: max == null ? kg : Math.min(-kg, max), max, lines: [] });
  }
  return rows.length || unknown.length ? { runId: run.id, changed: changed.map(({ name, qty, comp }) => ({ name, qty, usesKg: !!comp.usesKg })), rows, unknown } : null;
}

/** מקטין שיוך קיים, מהאחרון שנרשם. שני הצדדים (אצוות החומר ואצוות המוצר) ביחד */
async function giveBackFlow(runId, copyIds, kg) {
  const run = await db.productionRuns.get(runId);
  let left = kg;
  for (const copy of (run.processUseCopies || []).filter((c) => copyIds.includes(c.id)).reverse()) {
    if (left <= EPS) break;
    const back = Math.min(left, Number(copy.kg) || 0);
    left = round3(left - back);
    const rest = round3(copy.kg - back);
    const source = await db.productionRuns.get(Number(copy.sourceRunId));
    const next = { kg: rest, pct: Math.round((percentFromKg(source?.outputKg, rest) || 0) * 10) / 10, ...(copy.portions ? { portions: Math.round(copy.portions * (rest / copy.kg) * 100) / 100 } : {}) };
    const change = (list) => (list || []).flatMap((x) => (x.id !== copy.id ? [x] : rest > EPS ? [{ ...x, ...next }] : []));
    if (source) await db.productionRuns.update(source.id, { processAllocations: change(source.processAllocations) });
    const fresh = await db.productionRuns.get(runId);
    await db.productionRuns.update(runId, { processUseCopies: change(fresh.processUseCopies) });
  }
}

async function giveBackReady(runId, ids, kg) {
  let left = kg;
  const logs = getRunPortionLogs(await db.productionRuns.get(runId)).filter((l) => isReadyLog(l) && ids.includes(Number(l.sourceRawMaterialId))).reverse();
  for (const l of logs) {
    if (left <= EPS) break;
    const back = Math.min(left, logKg(l));
    left = round3(left - back);
    const rest = round3(logKg(l) - back);
    const amount = l.kgOnly ? rest : round3(rest / Number(l.weight));
    if (rest <= EPS || (!l.kgOnly && amount < 0.1)) await removeReadyMaterial(runId, l.id);
    else await updateReadyMaterial(runId, l.id, { amount });
  }
}

/** רושם את השורות שנבחרו. שורה שנשמרה מסומנת, כך שלחיצה חוזרת אחרי תקלה לא רושמת פעמיים */
export async function applyLateMaterials(info, picks) {
  for (const { row, kg } of picks) {
    if (!(kg > 0)) throw new Error(`כמה ק״ג ${row.name}?`);
    if (row.max != null && kg > row.max + EPS) throw new Error(row.add ? `מ«${row.name}» נשארו רק ${row.max} ק״ג` : `מ«${row.name}» נרשמו רק ${row.max} ק״ג`);
  }
  const notes = [];
  for (const { row, kg } of picks.filter((p) => !p.row.saved)) {
    if (row.kind === 'flow') {
      await db.transaction('rw', db.productionRuns, async () => {
        if (!row.add) return giveBackFlow(info.runId, row.copyIds, kg);
        const batches = [];
        for (const b of row.batches) batches.push({ id: b.id, left: processRemainingKg(await db.productionRuns.get(b.id)) || 0 });
        const { takes, short } = splitAcross(kg, batches);
        if (short) throw new Error(`מ«${row.name}» חסרים ${short} ק״ג`);
        for (const t of takes) await assignProcessUse({ sourceRunId: t.id, productRunId: info.runId, kg: t.kg });
        return undefined;
      });
    } else if (row.add) {
      const log = await addReadyMaterial(info.runId, { materialId: row.materialId, amount: kg, byKg: true });
      if (log?.stockNote) notes.push(`${row.name}: ${log.stockNote}`);
    } else await giveBackReady(info.runId, row.ids, kg);
    row.saved = true;
  }
  return notes;
}
