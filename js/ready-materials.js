/**
 * חומרים מוכנים בתזרים מוצר — חומר גלם שנוסף מחוץ למתכון (שוקולד על קראנץ, קוקוס על בסבוסה).
 *
 * - נרשם באותו רישום של המנות (`runPortionLogs`) — אין רישום שני.
 * - הרישום והירידה מהמחסן נשמרים באותה טרנזקציה: או ששניהם קורים או שאף אחד.
 * - חומר שהיחידה שלו במלאי שונה (יח׳ מול ק״ג) או שאינו במלאי — נרשם, לא יורד, והסיבה מוצגת.
 */
import {
  db, ValidationError, getRunPortionLogs, getLinkedProductsForFlow,
} from './db.js?v=821';
import { sanitizePortionCount } from './validators.js?v=821';
import {
  getRawMaterials, clusterMaterialRows, getMaterialPortionProductIds, materialMatchesSearch,
  isPackagingSupplierCategory, isCleaningSupplierCategory,
} from './kitchen-db.js?v=821';
import { planStockTake, writeStockIssue, writeStockReturn } from './process-stock.js?v=821';
import { currentUserStamp } from './inventory-db.js?v=821';
import { localDateTimeISO, todayISO } from './utils.js?v=821';
import { logAuditEvent } from './audit.js?v=821';

const KG = 'ק"ג';
const round3 = (n) => Math.round(Number(n) * 1000) / 1000;
const portionKg = (mat) => (mat?.isPortion && Number(mat.portionWeightKg) > 0 ? Number(mat.portionWeightKg) : null);

export const isReadyLog = (log) => !!log?.readyMaterial;

/** הכמות כפי שהעובד מקליד: ק״ג, או מספר מנות */
export function readyLogAmount(log) {
  return log?.kgOnly ? Number(log.weight) || 0 : Number(log?.count) || 0;
}

const readyLogKg = (log) => round3((Number(log.count) || 0) * (Number(log.weight) || 0));

function amountFields(amount, unitKg) {
  if (unitKg) {
    const count = sanitizePortionCount(amount);
    if (count == null) throw new ValidationError('כמה מנות? (מ-0.1 ומעלה)');
    return { count, weight: unitKg, kgOnly: false };
  }
  const kg = round3(amount);
  if (!(kg > 0)) throw new ValidationError('כמה ק״ג?');
  return { count: 1, weight: kg, kgOnly: true };
}

/**
 * הרשימה לחיפוש: שורה אחת לכל חומר (גם אם יש לו כמה ספקים), בלי אריזות וחומרי ניקוי.
 * «רגיל כאן» = משויך למוצר של התזרים, או כבר נרשם באצווה קודמת שלו.
 */
export function buildReadyMaterialOptions({ materials = [], categories = [], productIds = [], runs = [], flowId = null, runId = null } = {}) {
  const skipCats = new Set(categories.filter((c) => isPackagingSupplierCategory(c) || isCleaningSupplierCategory(c)).map((c) => Number(c.id)));
  const pids = new Set(productIds.map(Number));
  const last = new Map();
  for (const run of [...runs].sort((a, b) => Number(a.id) - Number(b.id))) {
    if (Number(run.flowId) !== Number(flowId) || Number(run.id) === Number(runId)) continue;
    for (const log of getRunPortionLogs(run)) {
      if (!isReadyLog(log)) continue;
      const id = Number(log.sourceRawMaterialId);
      const prev = last.get(id);
      // כמה רישומים באותה אצווה (למשל ייצור שנוסף אחרי הסיום) = כמות אחת
      const same = prev?.runId === run.id && !!prev.kgOnly === !!log.kgOnly && (log.kgOnly || Number(prev.weight) === Number(log.weight));
      const field = log.kgOnly ? 'weight' : 'count';
      last.set(id, { ...log, ...(same ? { [field]: round3(Number(prev[field]) + Number(log[field])) } : {}), runId: run.id });
    }
  }
  const options = [];
  for (const { members } of clusterMaterialRows(materials)) {
    const usable = members.filter((m) => m.active !== false && !skipCats.has(Number(m.supplierCategoryId)));
    if (!usable.length) continue;
    const mat = usable.find((m) => portionKg(m)) || usable[0];
    const used = members.map((m) => last.get(Number(m.id))).find(Boolean) || null;
    const linked = members.some((m) => m.isPortion && getMaterialPortionProductIds(m).some((id) => pids.has(Number(id))));
    options.push({
      id: Number(mat.id),
      name: mat.name,
      members: usable,
      portionKg: portionKg(mat),
      regular: !!used || linked,
      last: used ? { amount: readyLogAmount(used), byKg: !!used.kgOnly, runId: used.runId } : null,
    });
  }
  return options.sort((a, b) => Number(b.regular) - Number(a.regular) || a.name.localeCompare(b.name, 'he'));
}

export function searchReadyMaterials(options, query, limit = 12) {
  const q = String(query || '').trim();
  if (!q) return options.filter((o) => o.regular).slice(0, limit);
  return options.filter((o) => o.members.some((m) => materialMatchesSearch(m, q))).slice(0, limit);
}

export async function loadReadyMaterialOptions(run) {
  const [materials, categories, linked, runs] = await Promise.all([
    getRawMaterials(),
    db.supplierCategories.toArray(),
    getLinkedProductsForFlow(run.flowId),
    db.productionRuns.where('flowId').equals(Number(run.flowId)).toArray(),
  ]);
  return buildReadyMaterialOptions({
    materials, categories, runs, flowId: run.flowId, runId: run.id,
    productIds: linked.map((row) => row.product?.id).filter(Boolean),
  });
}

async function takeFromStock(log, { run, materials, user, now, stamp }) {
  const lots = await db.activeLots.toArray();
  const plan = planStockTake({
    needs: [{
      name: log.name, rawMaterialId: log.sourceRawMaterialId, qty: readyLogKg(log), unit: KG,
      lots: log.lotCode ? [{ code: log.lotCode }] : [],
    }],
    materials,
    balances: await db.inventoryBalances.toArray(),
    lots,
  });
  const reason = `ניפוק מייצור · אצווה ${run.batchNumber || run.id} · ${log.name}`.slice(0, 200);
  const moves = plan.lines.length ? await writeStockIssue(plan.lines, { run, reason, user, now, stamp }) : [];
  let taken = plan.lines.flatMap((l) => l.lots.filter((x) => x.code || x.ref).map((x) => ({ code: x.code || x.ref, id: l.rawMaterialId, name: l.name, expiresAt: lots.find((y) => y.id === x.lotId)?.expiresAt || null })));
  const row = plan.rows[0];
  let stockNote = plan.skipped[0]?.why || (row?.missing ? `חסר ${row.missing} ק״ג במלאי` : '');
  if (log.lotCode && !taken.some((t) => t.code === log.lotCode)) {
    // האצווה שהעובד רשם לא במחסן: בעקיבות נשאר רק מה שרשם, והמלאי ירד מאצווה אחרת
    if (taken.length && !stockNote) stockNote = `מאצווה ${taken.map((t) => t.code).join(' + ')}`;
    taken = [{ code: log.lotCode, id: log.sourceRawMaterialId, name: log.name }];
  }
  return {
    moves,
    log: {
      ...log,
      inventoryIssued: plan.lines.length > 0,
      inventoryIssuedAt: plan.lines.length ? now : null,
      inventoryIssueLines: plan.lines,
      stockNote,
      ingredientBatches: taken.map((t) => ({
        recipeIngredientId: null, name: t.name, packagingBatchNumber: t.code, rawMaterialId: Number(t.id), supplierName: '', ...(t.expiresAt ? { expiresAt: t.expiresAt } : {}),
      })),
    },
  };
}

/** כל שינוי ברישום: מחזיר את מה שירד קודם, בונה את הרישום החדש, ומוריד מחדש — הכול ביחד. */
async function changeReadyLog(runId, logId, build) {
  const [materials, user] = await Promise.all([getRawMaterials(), currentUserStamp()]);
  const now = localDateTimeISO();
  const stamp = new Date().toISOString();
  const moves = [];
  let result = null;
  await db.transaction('rw', db.productionRuns, db.inventoryBalances, db.inventoryMovements, db.activeLots, db.rawMaterials, async () => {
    const run = await db.productionRuns.get(Number(runId));
    if (!run) throw new ValidationError('תהליך לא נמצא');
    const logs = [...getRunPortionLogs(run)];
    const idx = logId == null ? -1 : logs.findIndex((l) => Number(l.id) === Number(logId));
    if (logId != null && idx < 0) throw new ValidationError('הרישום לא נמצא');
    const prev = idx >= 0 ? logs[idx] : null;
    const next = build(prev, logs, materials);
    const ctx = { run, materials, user, now, stamp };
    if (prev?.inventoryIssued && prev.inventoryIssueLines?.length) {
      const reason = `${next ? 'עדכון' : 'ביטול'} ניפוק · אצווה ${run.batchNumber || run.id} · ${prev.name}`.slice(0, 200);
      moves.push(...(await writeStockReturn(prev.inventoryIssueLines, { ...ctx, reason })).moves);
    }
    if (next) {
      const taken = await takeFromStock(next, ctx);
      moves.push(...taken.moves);
      result = taken.log;
      if (idx >= 0) logs[idx] = result; else logs.push(result);
    } else {
      logs.splice(idx, 1);
    }
    await db.productionRuns.update(run.id, { runPortionLogs: logs });
  });
  for (const [id, move] of moves) logAuditEvent({ entityTable: 'inventoryMovements', entityId: id, action: 'create', snapshot: move });
  return result;
}

export function addReadyMaterial(runId, { materialId, amount, byKg = false, date = null } = {}) {
  return changeReadyLog(runId, null, (_prev, logs, materials) => {
    const mat = materials.find((m) => Number(m.id) === Number(materialId));
    if (!mat) throw new ValidationError('חומר גלם לא נמצא');
    return {
      id: logs.reduce((max, l) => Math.max(max, Number(l.id) || 0), 0) + 1,
      readyMaterial: true,
      name: mat.name,
      ...amountFields(amount, byKg ? null : portionKg(mat)),
      date: date || todayISO(),
      recordedAt: localDateTimeISO(),
      note: '',
      extra: '',
      presetId: null,
      fromRawMaterial: true,
      sourceRawMaterialId: Number(mat.id),
      lotCode: '',
      ingredientBatches: [],
    };
  });
}

export function updateReadyMaterial(runId, logId, { amount, lotCode } = {}) {
  return changeReadyLog(runId, logId, (prev) => ({
    ...prev,
    ...(amount !== undefined ? amountFields(amount, prev.kgOnly ? null : Number(prev.weight)) : {}),
    ...(lotCode !== undefined ? { lotCode: String(lotCode || '').trim().slice(0, 60) } : {}),
  }));
}

export function removeReadyMaterial(runId, logId) {
  return changeReadyLog(runId, logId, () => null);
}
