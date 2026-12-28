/**
 * סיום תזרים מוצר: כמה נכנס מכל חומר ששויך בלי כמות, ואילו חומרים בלי מתכון לרשום ולהוריד מהמלאי.
 *
 * «לפי המוצרים» = הכמות שנרשמה (כולל פחת) × כמות החומר בהרכב המוצר.
 * הרישום עצמו הוא הרישום הרגיל: assignProcessUse לחומר מתזרים, addReadyMaterial לחומר בלי מתכון.
 */
import { db, getRunPortionLogs, getRunProductionEntries, isProductWasteCategory } from './db.js?v=815';
import { clusterMaterialRows, computeProductCompositionCostTotals } from './kitchen-db.js?v=815';
import { assignProcessUse, ensureProcessAutoWeight, listProductPortionSources, looseName, processAutoWeightKg } from './process-materials.js?v=815';
import { processRemainingKg } from './process-materials-math.js?v=815';
import { compositionLines } from './product-spec.js?v=815';
import { plannedGroups, plannedMaterials } from './planned-materials.js?v=815';
import { addReadyMaterial, loadReadyMaterialOptions } from './ready-materials.js?v=815';
import { planAutoLots } from './auto-lots.js?v=815';

const EPS = 0.0005;
const KG = 'ק"ג';
const round3 = (n) => Math.round(Number(n) * 1000) / 1000;

/** ק״ג חומר לכל יחידת רישום של המוצר (יח׳, או ק״ג במוצר שנרשם בק״ג). 0 = לא בהרכב */
export function materialPerEntry(comp, { recipeId = null, names = [] } = {}) {
  if (!comp?.components?.length) return null;
  const direct = comp.components.filter((c) => c.kind === 'recipe' && recipeId && Number(c.recipe?.id ?? c.recipeId) === Number(recipeId));
  const keys = new Set(names.map(looseName).filter(Boolean));
  const grams = direct.length
    ? direct.reduce((s, c) => s + (Number(c.effectiveWeightGrams) || 0), 0)
    : compositionLines(comp.components).filter((l) => keys.has(looseName(l.name))).reduce((s, l) => s + (Number(l.grams) || 0), 0);
  if (comp.usesKg) return comp.totalWeightGrams > 0 ? grams / comp.totalWeightGrams : null;
  return grams / 1000;
}

/**
 * @param made [{ name, qty, comp }]
 * @returns {{ kg: number|null, lines: Array, why: string }} kg null = אי אפשר לחשב, why מסביר
 */
export function materialByProducts(made, material) {
  if (!made.length) return { kg: null, lines: [], why: 'לא נרשם ייצור' };
  const noComp = made.filter((m) => materialPerEntry(m.comp, material) == null).map((m) => m.name);
  if (noComp.length) return { kg: null, lines: [], why: `חסר הרכב: ${noComp.join(', ')}` };
  const lines = made.map((m) => ({ name: m.name, qty: m.qty, per: materialPerEntry(m.comp, material) })).filter((l) => l.per > 0);
  if (!lines.length) return { kg: null, lines: [], why: 'החומר לא בהרכב המוצרים' };
  return { kg: round3(lines.reduce((s, l) => s + l.qty * l.per, 0)), lines, why: '' };
}

/** מחלק כמות בין האצוות לפי הסדר (התוקף הישן קודם) */
export function splitAcross(kg, batches) {
  let need = round3(kg);
  const takes = [];
  for (const b of batches) {
    const take = round3(Math.min(need, b.left));
    if (!(take > 0)) continue;
    takes.push({ id: b.id, kg: take });
    need = round3(need - take);
  }
  return { takes, short: need > EPS ? need : 0 };
}

async function madeInRun(runId) {
  const qty = new Map();
  for (const e of await getRunProductionEntries(Number(runId))) {
    if (Number(e.quantity) > 0) qty.set(Number(e.productId), (qty.get(Number(e.productId)) || 0) + Number(e.quantity));
  }
  return madeProducts(qty);
}

/** qty: Map(מוצר ← כמות). כמות שלילית = ייצור שירד */
export async function madeProducts(qty) {
  const out = [];
  for (const [id, n] of qty) {
    const product = await db.products.get(id);
    if (!product) continue;
    const category = product.categoryId ? await db.categories.get(product.categoryId) : null;
    if (isProductWasteCategory(category) || isProductWasteCategory(product)) continue; // «פחת כללי», בלי הרכב
    out.push({ id, name: product.name, qty: round3(n), comp: await computeProductCompositionCostTotals(id) });
  }
  return out;
}

export const madeKg = (made) => made.reduce((s, m) => s + m.qty * (m.comp.usesKg ? 1 : (Number(m.comp.totalWeightGrams) || 0) / 1000), 0);

/** חומרי גלם שנמצאים ישירות בהרכב המוצר, ועוד מה שנרשם באצווה הקודמת. בלי מה שכבר נרשם כאן */
async function readyNeeds(run, made, flowNames) {
  const options = await loadReadyMaterialOptions(run);
  const materials = await db.rawMaterials.toArray();
  const clusterOf = new Map();
  for (const { members } of clusterMaterialRows(materials)) for (const m of members) clusterOf.set(Number(m.id), Number(members[0].id));
  const keyOf = (id) => clusterOf.get(Number(id)) ?? Number(id);
  const logged = new Map();
  for (const log of getRunPortionLogs(run)) {
    if (log.sourceRawMaterialId) logged.set(keyOf(log.sourceRawMaterialId), (logged.get(keyOf(log.sourceRawMaterialId)) || 0) + (Number(log.count) || 0) * (Number(log.weight) || 0));
  }
  const byMat = new Map();
  for (const m of made) {
    for (const c of m.comp.components.filter((x) => x.kind === 'portion' && x.material)) {
      if (flowNames.has(looseName(c.material.name))) continue; // מגיע מתזרים חומרים
      const per = m.comp.usesKg ? (m.comp.totalWeightGrams > 0 ? c.effectiveWeightGrams / m.comp.totalWeightGrams : 0) : c.effectiveWeightGrams / 1000;
      const key = keyOf(c.material.id);
      const prev = byMat.get(key) || { materialId: Number(c.material.id), name: c.material.name, kg: 0, from: 'composition' };
      prev.kg += m.qty * per;
      byMat.set(key, prev);
    }
  }
  const nowKg = madeKg(made);
  for (const o of options.filter((x) => x.last)) {
    const key = keyOf(o.id);
    if (byMat.has(key) || logged.has(key) || flowNames.has(looseName(o.name))) continue;
    const lastKg = o.last.byKg ? o.last.amount : o.last.amount * (o.portionKg || 0);
    const before = madeKg(await madeInRun(o.last.runId));
    if (!(lastKg > 0) || !(before > 0) || !(nowKg > 0)) continue;
    byMat.set(key, { materialId: o.id, name: o.name, kg: lastKg * (nowKg / before), from: 'last' });
  }
  const out = [];
  for (const [key, x] of byMat) {
    const kg = round3(x.kg - (logged.get(key) || 0));
    if (kg > EPS) out.push({ ...x, kg });
  }
  if (!out.length) return out;
  const [balances, lots] = await Promise.all([db.inventoryBalances.toArray(), db.activeLots.toArray()]);
  const plan = planAutoLots({ needs: out.map((x) => ({ name: x.name, rawMaterialId: x.materialId, priceSource: 'supplier', qty: x.kg, unit: KG })), materials, balances, lots });
  return out.map((x, i) => ({ ...x, lots: plan[i].lots, missing: plan[i].missing }));
}

/** כל מה שחלון הסיום של תזרים מוצר שואל עליו */
export async function finishMaterialsInfo(runId) {
  const run = await db.productionRuns.get(Number(runId));
  if (!run || run.flowKind === 'process') return null;
  const [made, groups, sources] = await Promise.all([madeInRun(run.id), plannedGroups(run), listProductPortionSources(run.flowId)]);
  const copies = run.processUseCopies || [];
  const sameFlow = (c, g) => Number(c.flowId) === Number(g.flowId) || (!!c.flowName && c.flowName === g.flowName);
  const materials = [];
  for (const g of groups) {
    const flow = g.flowId ? await db.flows.get(Number(g.flowId)) : null;
    const batches = [];
    for (const it of g.items.filter((x) => x.source)) {
      const left = processRemainingKg(it.source) ?? await processAutoWeightKg(it.source);
      batches.push({ id: Number(it.source.id), code: it.sourceCode, left: Math.max(0, Number(left) || 0) });
    }
    const recipe = flow?.recipeId ? await db.recipes.get(Number(flow.recipeId)) : null;
    const calc = materialByProducts(made, { recipeId: flow?.recipeId || null, names: [g.flowName, flow?.name, recipe?.name] });
    const already = round3(copies.filter((c) => sameFlow(c, g)).reduce((s, c) => s + (Number(c.kg) || 0), 0));
    materials.push({
      key: String(g.flowId || g.items[0].id),
      name: g.flowName || 'חומר',
      codes: g.items.map((x) => x.id),
      batches,
      left: round3(batches.reduce((s, b) => s + b.left, 0)),
      already,
      calc: { ...calc, kg: calc.kg == null ? null : round3(Math.max(0, calc.kg - already)) },
    });
  }
  const flowNames = new Set(sources.flatMap((s) => [s.flow.name]).map(looseName));
  const planned = new Set(groups.map((g) => Number(g.flowId)));
  return {
    runId: run.id,
    materials,
    ready: await readyNeeds(run, made, flowNames),
    unlinked: sources.filter((s) => s.batches.length && !planned.has(Number(s.flow.id)) && !copies.some((c) => sameFlow(c, { flowId: s.flow.id, flowName: s.flow.name }))).map((s) => s.flow.name),
  };
}

/**
 * רושם את כל החומרים מהתזרימים ומוחק את הסימונים, הכול ביחד או כלום.
 * choices: Map(key ← { mode: 'all'|'calc'|'manual', kg })
 */
export async function applyFinishMaterials(info, choices) {
  for (const m of info.materials) {
    const choice = choices.get(m.key);
    if (!choice) throw new Error(`כמה נכנס מ«${m.name}»?`);
    if (choice.mode === 'manual' && !(Number(choice.kg) >= 0 && String(choice.kg ?? '').trim() !== '')) throw new Error(`רשמו כמה ק״ג נכנסו מ«${m.name}»`);
    if (choice.mode === 'calc' && m.calc.kg == null) throw new Error(m.calc.why);
  }
  for (const b of info.materials.flatMap((m) => m.batches)) await ensureProcessAutoWeight(b.id);
  await db.transaction('rw', db.productionRuns, async () => {
    const run = await db.productionRuns.get(info.runId);
    const marked = new Set(plannedMaterials(run).map((x) => x.id));
    for (const m of info.materials) {
      if (!m.codes.some((c) => marked.has(c))) continue; // כבר נרשם
      const { mode, kg } = choices.get(m.key);
      const batches = [];
      for (const b of m.batches) batches.push({ id: b.id, left: processRemainingKg(await db.productionRuns.get(b.id)) || 0 });
      const total = round3(batches.reduce((s, b) => s + b.left, 0));
      const want = mode === 'all' ? total : Number(mode === 'calc' ? m.calc.kg : kg);
      if (mode === 'manual' && want > total + EPS) throw new Error(`מ«${m.name}» נשארו רק ${total} ק״ג`);
      for (const t of splitAcross(Math.min(want, total), batches).takes) await assignProcessUse({ sourceRunId: t.id, productRunId: run.id, kg: t.kg });
    }
    const done = new Set(info.materials.flatMap((m) => m.codes));
    const fresh = await db.productionRuns.get(info.runId);
    await db.productionRuns.update(run.id, { plannedMaterials: plannedMaterials(fresh).filter((x) => !done.has(x.id)) });
  });
}

/** חומר בלי מתכון: רישום, מספר מנה מהישן לחדש, וירידה מהמלאי */
export function applyFinishReady(runId, { materialId, kg }) {
  return addReadyMaterial(runId, { materialId, amount: kg, byKg: true });
}
