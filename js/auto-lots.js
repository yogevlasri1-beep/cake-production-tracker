/**
 * מספרי מנה לבד מהמחסן: מהתוקף הישן לחדש, ואם מנה לא מספיקה — גם הבאה אחריה.
 *
 * - אותו חישוב שמוריד מהמלאי (`planStockTake`), ולכן מה שנרשם הוא מה שיורד.
 * - אצוות חומר שעוד פתוחות נספרות קודם, כדי שאותה מנה לא תוצע פעמיים.
 * - מה שנרשם לבד מסומן `auto`. רישום ידני גובר ולא נדרס.
 * - מנה שפג תוקפה נרשמת (התוקף הישן ביותר) ומסומנת באדום.
 */
import { db, ValidationError, getRunPortionLogs, getStepPortionBatches } from './db.js?v=820';
import { getRawMaterials, getPortionPresetIngredientsFormData, resolvePortionEntry, getRecipe, getRecipeCostingIngredients } from './kitchen-db.js?v=820';
import { listProcessFlows, looseName, processRecipePulls, processRecipeScale, processStockNeeds, refreshFlowMaterials, saveProcessRecipeMultiplier, startProcessRun, syncRecipePulls } from './process-materials.js?v=820';
import { planStockTake, recipeIssuedInFlow, stockUnitFactor, writeStockIssue, writeStockReturn } from './process-stock.js?v=820';
import { currentUserStamp } from './inventory-db.js?v=820';
import { isProcessRun, sanitizeRecipeMultiplier } from './process-materials-math.js?v=820';
import { localDateTimeISO, stockLotRef } from './utils.js?v=820';
import { logAuditEvent } from './audit.js?v=820';

const KG = 'ק"ג';
const HOLD_DAYS = 7;
const round3 = (n) => Math.round(Number(n) * 1000) / 1000;

/**
 * לכל צורך: המנות שמהן הוא ייקח. טהור.
 * held — מה שאצוות פתוחות אחרות עוד יורידו; נלקח קודם.
 * @returns {Array<{ need, lots: Array<{code, kg, expiresAt, rawMaterialId, supplierName}>, missing: number, unit: string }>}
 */
export function planAutoLots({ needs = [], held = [], materials = [], balances = [], lots = [] } = {}) {
  const withQty = needs.filter((n) => Number(n.qty) > 0);
  const { rows } = planStockTake({ needs: [...held, ...withQty], materials, balances, lots });
  const matById = new Map(materials.map((m) => [Number(m.id), m]));
  const units = [...new Set([KG, ...balances.map((b) => b.unit).filter(Boolean)])];
  return needs.map((need) => {
    let row = rows.find((r) => r.need === need);
    if (!(Number(need.qty) > 0)) {
      // חומר בלי כמות במתכון: רק המנה הראשונה בתור
      for (const unit of units) {
        row = planStockTake({ needs: [{ ...need, qty: 0.001, unit }], materials, balances, lots }).rows[0];
        if (row) break;
      }
      if (row) row = { ...row, missing: 0, takes: row.takes.slice(0, 1).map((t) => ({ ...t, qty: null })) };
    }
    if (!row) return { need, lots: [], missing: 0, unit: need.unit || KG };
    const byCode = new Map();
    for (const t of row.takes) {
      const code = stockLotRef(t.lot);
      if (!code) continue;
      const f = t.qty == null ? null : stockUnitFactor(t.b.unit, KG, matById.get(Number(t.b.rawMaterialId))?.kgPerLiter);
      const kg = f == null ? null : t.qty * f;
      const same = byCode.get(code);
      if (same) same.kg = same.kg == null || kg == null ? null : same.kg + kg;
      else byCode.set(code, { code, kg, expiresAt: t.lot.expiresAt || null, rawMaterialId: Number(t.b.rawMaterialId), supplierName: t.lot.supplierName || '' });
    }
    const out = [...byCode.values()].map((l) => ({ ...l, kg: l.kg == null ? null : round3(l.kg) }));
    // המנה האחרונה = «היתר», חוץ ממקרה שחלק נלקח ממלאי בלי מספר מנה
    const loose = row.takes.some((t) => !stockLotRef(t.lot));
    if (out.length && !loose) out[out.length - 1].kg = null;
    return { need, lots: out, missing: row.missing || 0, unit: row.missingUnit || need.unit || KG };
  });
}

/** מה שאצוות חומר פתוחות אחרות עוד יורידו מהמלאי בסיום */
async function heldNeeds(exceptId = null) {
  const since = new Date(Date.now() - HOLD_DAYS * 86400000).toISOString().slice(0, 10);
  const runs = await db.productionRuns.where('status').equals('active').toArray();
  const out = [];
  for (const run of runs) {
    if (Number(run.id) === Number(exceptId) || !isProcessRun(run) || run.stockIssue?.lines?.length || String(run.date || '') < since) continue;
    try { out.push(...await processStockNeeds(run)); } catch (err) { console.warn('held lots', err); }
  }
  return out;
}

async function stockTables() {
  const [materials, balances, lots] = await Promise.all([getRawMaterials(), db.inventoryBalances.toArray(), db.activeLots.toArray()]);
  return { materials, balances, lots };
}

const takesLot = (row) => row.kind !== 'process' && !(Number(row.pullFlowId) > 0);

/** ממלא מספרי מנה לכל חומר שלא נרשם ביד. אצווה שלא נפתחה עם המילוי האוטומטי לא משתנה. */
export async function fillAutoLots(runId, { first = false } = {}) {
  const run = await db.productionRuns.get(Number(runId));
  if (!run || !isProcessRun(run) || run.status !== 'active' || (!first && !run.autoLots)) return null;
  const flow = run.flowId ? await db.flows.get(Number(run.flowId)) : null;
  const manual = (run.materialLots || []).filter((g) => !g.auto);
  const needs = await processStockNeeds({ ...run, materialLots: manual });
  const plan = planAutoLots({ needs, held: await heldNeeds(run.id), ...await stockTables() });
  const byName = new Map();
  for (const p of plan) {
    const key = looseName(p.need.name);
    const prev = byName.get(key);
    byName.set(key, prev ? { lots: [...prev.lots, ...p.lots], missing: prev.missing || p.missing, unit: prev.missing ? prev.unit : p.unit } : p);
  }
  const isManual = new Set(manual.map((g) => String(g.materialId)));
  const groups = [];
  const seen = new Set();
  for (const row of (flow?.materials || []).filter(takesLot)) {
    const key = looseName(row.name);
    const p = byName.get(key);
    if (isManual.has(String(row.id)) || !p?.lots.length) continue;
    groups.push({
      materialId: String(row.id),
      auto: true,
      ...(p.missing ? { short: { qty: p.missing, unit: p.unit } } : {}),
      // אותו חומר בשתי שורות: הק״ג נספרים פעם אחת
      lots: p.lots.map((l, i) => ({ id: `auto-${row.id}-${i}`, code: l.code, kg: seen.has(key) ? null : l.kg, ...(l.expiresAt ? { expiresAt: l.expiresAt } : {}) })),
    });
    seen.add(key);
  }
  await db.transaction('rw', db.productionRuns, async () => {
    const fresh = await db.productionRuns.get(run.id);
    if (!fresh || fresh.status !== 'active') return;
    const kept = (fresh.materialLots || []).filter((g) => !g.auto);
    const keptIds = new Set(kept.map((g) => String(g.materialId)));
    await db.productionRuns.update(run.id, { autoLots: true, materialLots: [...kept, ...groups.filter((g) => !keptIds.has(g.materialId))] });
  });
  return groups;
}

/** נקבעה גרסת ברירת מחדל: תזרימי החומרים של המתכון עוברים אליה, וגם מספרי המנה שנרשמו לבד באצוות פתוחות */
export async function followDefaultRecipe(recipeId) {
  const rid = Number(recipeId);
  for (const flow of (await listProcessFlows()).filter((f) => Number(f.recipeId) === rid)) {
    if (!(await refreshFlowMaterials(flow.id))) continue;
    const open = (await db.productionRuns.where('flowId').equals(Number(flow.id)).toArray()).filter((r) => r.status === 'active');
    for (const run of open) await fillAutoLots(run.id);
  }
}

/** כמה פעמים המתכון נעשה באצווה הקודמת שהסתיימה באותו תזרים. null = עוד לא הייתה */
async function lastCount(run) {
  const last = (await db.productionRuns.where('status').equals('completed').toArray())
    .filter((r) => isProcessRun(r) && Number(r.flowId) === Number(run.flowId) && !r.openingStock && !(r.mixedFrom || []).length)
    .sort((a, b) => String(b.completedAt || b.date || '').localeCompare(String(a.completedAt || a.date || '')) || b.id - a.id)[0];
  const n = Number(last?.recipeMultiplier);
  return n > 0 ? n : null;
}

const lastMultiplier = async (run) => {
  const n = await lastCount(run);
  return n === 1 ? null : n;
};

/** מה צריך כדי לשאול «כמה מנות» לפני ההתחלה. null = לתזרים אין מתכון, ואין מה להכפיל */
export async function materialStartPlan(flowId) {
  const flow = await db.flows.get(Number(flowId));
  if (!flow) return null;
  await refreshFlowMaterials(flow.id);
  const run = { flowId: flow.id };
  const scale = await processRecipeScale(run);
  if (!scale?.ingredients.length) return null;
  const pulls = await processRecipePulls(run);
  return {
    name: flow.name,
    last: await lastCount(run),
    baseKg: scale.summary?.totalKg ?? null,
    pulls: pulls.filter((p) => p.baseKg > 0).map((p) => ({ name: p.sourceFlowName || p.name, baseKg: p.baseKg, usableKg: p.usableKg })),
  };
}

/** המספר שהעובד בחר. חסר חומר מתזרים אחר → המספר נשאר, והחומר יימשך כשיהיה מספיק (pullPending). */
async function applyChosenMultiplier(runId, multiplier) {
  try {
    await saveProcessRecipeMultiplier(runId, { multiplier });
  } catch (err) {
    console.warn('chosen multiplier', err);
    await db.productionRuns.update(Number(runId), { recipeMultiplier: sanitizeRecipeMultiplier(multiplier), recipeScaleAnchor: null });
  }
}

/** אותה כמות כמו בפעם הקודמת. אין מספיק חומר מתזרים אחר → נשאר ×1, והסיבה נשמרת להצגה. */
async function applyLastMultiplier(runId) {
  const run = await db.productionRuns.get(Number(runId));
  const multiplier = await lastMultiplier(run);
  if (!multiplier || !(await processRecipeScale(run))) return;
  let reason = '';
  try {
    await saveProcessRecipeMultiplier(run.id, { multiplier });
  } catch (err) {
    reason = err?.message || 'לא ניתן';
  }
  await db.productionRuns.update(run.id, { lastMultiplier: { value: multiplier, ...(reason ? { reason } : {}) } });
}

/**
 * מה אפשר למשוך לבד מתזרים אחר: רק כשעוד לא נמשך כלום ויש מספיק מהכול.
 * כמות שנמשכה ביד לא משתנה.
 */
export async function pendingPulls(run) {
  const open = (await processRecipePulls(run)).filter((p) => p.neededKg > p.pulledKg + 0.0005);
  return open.length && open.every((p) => !(p.pulledKg > 0) && p.usableKg + 0.0005 >= p.neededKg) ? open : [];
}

/** מושך את מה שהמתכון צריך מאצוות החומר הפתוחות, מהתוקף הישן */
export async function pullPending(runId) {
  const run = await db.productionRuns.get(Number(runId));
  if (!run || !(await pendingPulls(run)).length) return false;
  if (run.recipeScaleAnchor) await syncRecipePulls(run.id);
  else await saveProcessRecipeMultiplier(run.id, { multiplier: Number(run.recipeMultiplier) || 1 });
  return true;
}

/**
 * פתיחת אצוות חומר עם מספרי המנה. כישלון במילוי לא מבטל את האצווה.
 * multiplier: מספר = מה שהעובד בחר · null = «עוד לא יודע» (×1, עם תזכורת לפעם הקודמת) · בלי = כמו בפעם הקודמת.
 */
export async function startMaterialRun(flowId, { multiplier } = {}) {
  const runId = await startProcessRun({ flowId });
  try {
    if (multiplier === undefined) await applyLastMultiplier(runId);
    else if (multiplier !== null) await applyChosenMultiplier(runId, multiplier);
    else {
      const value = await lastMultiplier({ flowId });
      if (value) await db.productionRuns.update(Number(runId), { lastMultiplier: { value } });
    }
  } catch (err) { console.warn('start multiplier', err); }
  try { await pullPending(runId); } catch (err) { console.warn('auto pull', err); }
  try { await fillAutoLots(runId, { first: true }); } catch (err) { console.warn('auto lots', err); }
  return runId;
}

export const lotExpired = (lot, day) => !!lot?.expiresAt && !!day && String(lot.expiresAt) < String(day).slice(0, 10);

/** מה המנה צורכת מהמחסן. null = אין מה להוריד כאן (למשל מתכון שיורד בתזרים החומרים שלו) */
async function portionNeeds(entry) {
  if (!(entry?.sourceRecipeId || entry?.sourceRawMaterialId || entry?.presetId) || entry.readyMaterial) return null;
  const refs = await resolvePortionEntry(entry);
  if (!refs.recipeId && refs.rawMaterialId) {
    const kg = Number(refs.weightKg ?? entry.weight) || 0;
    return [{ name: entry.name, rawMaterialId: refs.rawMaterialId, priceSource: 'supplier', recipeIngredientId: null, qty: round3(kg * (Number(entry.count) || 0)), unit: KG }];
  }
  if (!refs.recipeId || await recipeIssuedInFlow(refs.recipeId)) return null;
  const preset = refs.presetId ? await db.groupPortionPresets.get(Number(refs.presetId)) : null;
  const rows = preset?.sourceRecipeId
    ? (await getPortionPresetIngredientsFormData(preset.id)).rows
    : (await getRecipeCostingIngredients(await getRecipe(refs.recipeId))).map((ing) => ({ ...ing, recipeIngredientId: ing.id }));
  return rows.map((r) => ({ ...r, qty: round3((Number(r.quantity) || 0) * (Number(entry.count) || 0)), unit: r.unit || KG }));
}

/**
 * מנה בתזרים מוצר: מספרי מנה + הורדה מהמלאי, ביחד או בכלל לא.
 * מה שירד קודם מהרישום הזה חוזר קודם, ולכן אפשר לקרוא שוב אחרי שינוי כמות או מנה.
 * find(entry) מוצא את הרישום; stepIndex — רישום בתוך שלב, אחרת ברשימת המנות של האצווה.
 * @returns {{ entry, count: number, short: Array, moved: boolean }|null}
 */
export async function syncPortionStock(runId, { stepIndex = null, find, issue = true } = {}) {
  const read = async () => {
    const run = await db.productionRuns.get(Number(runId));
    if (!run) throw new ValidationError('תהליך לא נמצא');
    const step = stepIndex == null ? null : await db.runStepStates.where('runId').equals(run.id).filter((s) => Number(s.stepIndex) === Number(stepIndex)).first();
    const list = [...(step ? getStepPortionBatches(step) : getRunPortionLogs(run))];
    return { run, step, list, idx: list.findIndex(find) };
  };
  const before = await read();
  if (before.idx < 0) throw new ValidationError('רשומת מנה לא נמצאה');
  const target = before.list[before.idx];
  const needs = issue ? await portionNeeds(target) : null;
  if (issue && !needs && !target.inventoryIssued) return null;
  const [held, user] = await Promise.all([needs ? heldNeeds() : [], currentUserStamp()]);
  const now = localDateTimeISO();
  const stamp = new Date().toISOString();
  const moves = [];
  let result = null;
  await db.transaction('rw', db.productionRuns, db.runStepStates, db.inventoryBalances, db.inventoryMovements, db.activeLots, db.rawMaterials, async () => {
    const { run, step, list, idx } = await read();
    if (idx < 0) throw new ValidationError('רשומת מנה לא נמצאה');
    const prev = list[idx];
    if (needs && Number(prev.count) !== Number(target.count)) throw new ValidationError('הכמות השתנתה בינתיים. נסו שוב');
    const label = `אצווה ${run.batchNumber || run.id} · ${prev.name || 'מנה'}`;
    if (prev.inventoryIssued && prev.inventoryIssueLines?.length) {
      const back = await writeStockReturn(prev.inventoryIssueLines, { run, reason: `${issue ? 'עדכון' : 'ביטול'} ניפוק · ${label}`.slice(0, 200), user, now, stamp });
      moves.push(...back.moves);
    }
    const next = { ...prev, inventoryIssued: false, inventoryIssuedAt: null, inventoryIssueLines: [] };
    let short = [];
    let count = 0;
    if (needs) {
      const batches = prev.ingredientBatches || [];
      const manual = batches.filter((b) => !b.auto);
      const manualIds = new Set(manual.filter((b) => b.packagingBatchNumber).map((b) => Number(b.recipeIngredientId)));
      const full = needs.map((n) => ({
        ...n, lots: manual.filter((b) => b.packagingBatchNumber && Number(b.recipeIngredientId) === Number(n.recipeIngredientId)).map((b) => ({ code: b.packagingBatchNumber })),
      }));
      const tables = {
        materials: await db.rawMaterials.toArray(), balances: await db.inventoryBalances.toArray(), lots: await db.activeLots.toArray(),
      };
      const picked = planAutoLots({ needs: full, held, ...tables });
      const auto = picked.filter((p) => !manualIds.has(Number(p.need.recipeIngredientId))).flatMap((p) => p.lots.map((l) => ({
        recipeIngredientId: Number(p.need.recipeIngredientId) || null, name: String(p.need.name || 'חומר גלם').slice(0, 120), packagingBatchNumber: l.code,
        rawMaterialId: l.rawMaterialId, supplierName: l.supplierName, auto: true, ...(l.expiresAt ? { expiresAt: l.expiresAt } : {}),
      })));
      next.ingredientBatches = [...manual, ...auto];
      // ההורדה לפי המנות שנרשמו עכשיו, כדי שהמלאי והעקיבות יהיו זהים
      const withLots = full.map((n, i) => (n.lots.length ? n : { ...n, lots: picked[i].lots.map((l) => ({ code: l.code, kg: l.kg })) }));
      const plan = planStockTake({ needs: withLots, ...tables });
      if (plan.lines.length) {
        moves.push(...await writeStockIssue(plan.lines, { run, reason: `ניפוק מייצור · ${label}`.slice(0, 200), user, now, stamp }));
        Object.assign(next, { inventoryIssued: true, inventoryIssuedAt: now, inventoryIssueLines: plan.lines });
      }
      count = plan.rows.length;
      short = plan.rows.filter((r) => r.missing).map((r) => ({ name: r.name, qty: r.missing, unit: r.missingUnit }));
    }
    next.stockShort = short;
    list[idx] = next;
    if (step) await db.runStepStates.update(step.id, { portionBatches: list });
    else await db.productionRuns.update(run.id, { runPortionLogs: list });
    result = { entry: next, count, short, moved: moves.length > 0 };
  });
  for (const [id, move] of moves) logAuditEvent({ entityTable: 'inventoryMovements', entityId: id, action: 'create', snapshot: move });
  return result;
}
