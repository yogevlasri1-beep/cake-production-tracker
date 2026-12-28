/**
 * הורדת חומרי הגלם מהמלאי בסוף אצוות חומר (תזרים חומרים).
 *
 * - הכמות: המתכון × כמה פעמים, ולחומר מספק — הק״ג שנרשמו. חומר שנמשך מתזרים אחר כבר ירד שם.
 * - מאיזו מנה: קודם מה שהעובד רשם, אחר כך התוקף הקרוב, ולבסוף מלאי בלי מספר מנה.
 * - אין מספיק: יורד מה שיש, והחסר מוצג. הייצור לא נעצר.
 * - הרישום נשמר על האצווה (`stockIssue`) באותה טרנזקציה עם המלאי — לכן לא יורד פעמיים ולא יורד חלקית.
 */
import { db, ValidationError } from './db.js?v=818';
import { getRawMaterials, clusterMaterialRows, buildMaterialsByNameKey, resolveRecipeIngredientMaterial, sanitizeKgPerLiter } from './kitchen-db.js?v=818';
import { compareLotsByExpiry, currentUserStamp } from './inventory-db.js?v=818';
import { processStockNeeds, listProcessFlows } from './process-materials.js?v=818';
import { isProcessRun } from './process-materials-math.js?v=818';
import { localDateTimeISO, stockLotRef, todayISO } from './utils.js?v=818';
import { isCountUnit, isKgUnit } from './pack-weight.js?v=818';
import { logAuditEvent } from './audit.js?v=818';

const round3 = (n) => Math.round(Number(n) * 1000) / 1000;
const EPS = 0.0005;

/** כמה ימים אחורה אפשר עוד להוריד אצווה שהסתיימה (ישנה יותר — המלאי כבר לא מייצג אותה) */
export const STOCK_ISSUE_MAX_DAYS = 7;

function unitKind(unit) {
  const u = String(unit || '').replace(/["״׳'`.\s]/g, '').toLowerCase();
  if (!u || ['קג', 'קילו', 'קילוגרם', 'kg'].includes(u)) return ['kg', 1];
  if (['גרם', 'גר', 'ג', 'g', 'gr'].includes(u)) return ['kg', 0.001];
  if (['ליטר', 'ליטרים', 'ל', 'l'].includes(u)) return ['l', 1];
  if (['מל', 'מיליליטר', 'ml'].includes(u)) return ['l', 0.001];
  return [u, 1];
}

/** כמה יחידות מלאי יש ביחידה אחת של המתכון. null = אי אפשר להמיר (למשל ק״ג מול קרטונים). */
export function stockUnitFactor(from, to, kgPerLiter = null) {
  const [ka, fa] = unitKind(from);
  const [kb, fb] = unitKind(to);
  if (ka === kb) return fa / fb;
  // ליטר בלי משקל מוגדר נחשב כק״ג — כמו במשקל ובעלות של המתכון
  const density = sanitizeKgPerLiter(kgPerLiter) || 1;
  if (ka === 'l' && kb === 'kg') return (fa * density) / fb;
  if (ka === 'kg' && kb === 'l') return fa / density / fb;
  return null;
}

const codeKey = (v) => String(v || '').toLowerCase().replace(/[^0-9a-z\u0590-\u05ff]/g, '');

/**
 * מה יורד ומאיפה. טהור: לא כותב כלום.
 * @returns {{ lines: Array, rows: Array, skipped: Array, short: number }}
 */
export function planStockTake({ needs = [], materials = [], balances = [], lots = [], doneAt = null } = {}) {
  const matById = new Map(materials.map((m) => [Number(m.id), m]));
  const byNameKey = buildMaterialsByNameKey(materials);
  const clusterOf = new Map();
  for (const { members } of clusterMaterialRows(materials)) for (const m of members) clusterOf.set(Number(m.id), members);
  const bals = balances.map((b) => ({ ...b, left: Number(b.qtyOnHand) || 0 })).filter((b) => b.left > 0);
  const open = lots.filter((l) => l.status !== 'closed' && Number(l.qtyOnHand) > 0)
    .map((l) => ({ ...l, left: Number(l.qtyOnHand) })).sort(compareLotsByExpiry);
  const lineById = new Map();
  const rows = [];
  const skipped = [];

  for (const need of needs) {
    const skip = (why) => skipped.push({ name: need.name, why });
    if (!(Number(need.qty) > 0)) { skip('לא נרשמה כמות'); continue; }
    const { mat } = resolveRecipeIngredientMaterial(need, { matById, byNameKey });
    if (!mat) { skip('לא מקושר לחומר גלם'); continue; }
    const ids = new Set((clusterOf.get(Number(mat.id)) || [mat]).map((m) => Number(m.id)));
    const inStock = bals.filter((b) => ids.has(Number(b.rawMaterialId)) && b.left > EPS);
    if (!inStock.length) { skip('לא במלאי'); continue; }
    const usable = inStock.filter((b) => !(doneAt && b.lastCountedAt && String(b.lastCountedAt) > String(doneAt)));
    if (!usable.length) { skip('נספר אחרי הייצור'); continue; }
    const factor = new Map();
    for (const b of usable) {
      const f = stockUnitFactor(need.unit, b.unit, matById.get(Number(b.rawMaterialId))?.kgPerLiter);
      if (f != null) factor.set(b, f);
    }
    if (!factor.size) { skip(`היחידה במלאי שונה (${usable[0].unit || '—'})`); continue; }

    let remaining = Number(need.qty); // ביחידת המתכון
    const takes = [];
    const take = (b, lot, limit = Infinity) => {
      const f = factor.get(b);
      const qty = round3(Math.min(remaining * f, b.left, lot ? lot.left : Infinity, limit));
      if (!(qty > 0)) return;
      b.left = round3(b.left - qty);
      if (lot) lot.left = round3(lot.left - qty);
      remaining -= qty / f;
      takes.push({ b, lot, qty });
    };
    const balOf = (lot) => usable.find((b) => factor.has(b) && Number(b.rawMaterialId) === Number(lot.rawMaterialId));
    // קודם מנות עם ק״ג רשום. מנה בלי ק״ג לוקחת את כל מה שנשאר לחומר הזה
    const byKg = (rec) => (Number(rec.kg) > 0 ? 0 : 1);
    for (const rec of [...(need.lots || [])].sort((a, b) => byKg(a) - byKg(b))) {
      for (const lot of open) {
        if (!codeKey(rec.code) || codeKey(stockLotRef(lot)) !== codeKey(rec.code)) continue;
        const b = balOf(lot);
        const perKg = b && Number(rec.kg) > 0 ? stockUnitFactor('ק"ג', b.unit, matById.get(Number(b.rawMaterialId))?.kgPerLiter) : null;
        if (b) take(b, lot, perKg ? Number(rec.kg) * perKg : Infinity);
      }
    }
    for (const lot of open) { const b = balOf(lot); if (b) take(b, lot); }
    for (const b of factor.keys()) take(b, null);
    if (!takes.length) { skip('לא במלאי'); continue; }

    const missing = round3(remaining);
    for (const t of takes) {
      const mid = Number(t.b.rawMaterialId);
      if (!lineById.has(mid)) lineById.set(mid, { rawMaterialId: mid, name: matById.get(mid)?.name || need.name, unit: t.b.unit || 'ק"ג', qty: 0, lots: [] });
      const line = lineById.get(mid);
      line.qty = round3(line.qty + t.qty);
      if (t.lot) {
        const same = line.lots.find((l) => l.lotId === t.lot.id);
        if (same) same.qty = round3(same.qty + t.qty);
        else {
          // code נשאר ריק למנה בלי מספר (כך גם ההחזרה למלאי מזהה אותה); ref = התוקף, להצגה ולאיתור
          const code = t.lot.packagingBatchNumber || '';
          const ref = code ? '' : stockLotRef(t.lot);
          line.lots.push({ lotId: t.lot.id, code, qty: t.qty, ...(ref ? { ref } : {}) });
        }
      }
    }
    rows.push({
      need,
      takes,
      name: need.name,
      qty: round3(takes.reduce((n, t) => n + t.qty, 0)),
      unit: takes[0].b.unit || 'ק"ג',
      left: round3([...factor.keys()].reduce((n, b) => n + b.left, 0)),
      codes: [...new Set(takes.map((t) => stockLotRef(t.lot)).filter(Boolean))],
      missing: missing > EPS ? missing : 0,
      missingUnit: need.unit || 'ק"ג',
    });
  }
  return { lines: [...lineById.values()], rows, skipped, short: rows.filter((r) => r.missing).length };
}

/** מה קבע את הכמויות. אם זה השתנה אחרי ההורדה — מציעים לעדכן. */
export function stockIssueBasis(run) {
  return JSON.stringify([
    Number(run?.recipeMultiplier) || 1,
    run?.recipeScaleAnchor ? [run.recipeScaleAnchor.name, run.recipeScaleAnchor.quantity] : null,
    (run?.materialUses || []).map((u) => [String(u.materialId), Number(u.kg)]).sort(),
    (run?.materialLots || []).flatMap((g) => (g.lots || []).filter((l) => l.code).map((l) => [String(g.materialId), String(l.code), Number(l.kg) || 0])).sort(),
  ]);
}

export function runCanIssueStock(run, today = todayISO()) {
  if (!run || !isProcessRun(run) || run.status !== 'completed' || run.openingStock || (run.mixedFrom || []).length) return false;
  const done = Date.parse(String(run.completedAt || run.date || '').slice(0, 10));
  return Number.isFinite(done) && (Date.parse(today) - done) / 86400000 <= STOCK_ISSUE_MAX_DAYS;
}

/** doneAt: שעת סיום שעוד לא נשמרה (מחלון הסיום) */
export async function previewProcessStock(runId, { doneAt = null } = {}) {
  const run = await db.productionRuns.get(Number(runId));
  if (!run || !isProcessRun(run)) throw new ValidationError('אצוות חומר לא נמצאה');
  const [needs, materials, balances, lots] = await Promise.all([
    processStockNeeds(run), getRawMaterials(), db.inventoryBalances.toArray(), db.activeLots.toArray(),
  ]);
  return { run, ...planStockTake({ needs, materials, balances, lots, doneAt: run.completedAt || doneAt }) };
}

const runCode = (run) => run?.processBatchCode || run?.batchNumber || '';

/** כותב למלאי ולמנות את מה שתוכנן ב-planStockTake. חייב לרוץ בתוך טרנזקציה של הקורא. */
export async function writeStockIssue(lines, { run, reason, user, now, stamp }) {
  const moves = [];
  for (const line of lines) {
    const bal = await db.inventoryBalances.where('rawMaterialId').equals(line.rawMaterialId).first();
    const before = Number(bal?.qtyOnHand) || 0;
    if (!bal || before + EPS < line.qty) throw new ValidationError('המלאי השתנה בינתיים. פתחו שוב ונסו');
    const after = Math.max(0, round3(before - line.qty));
    await db.inventoryBalances.update(bal.id, {
      qtyOnHand: after, lastAdjustedAt: now, lastAdjustmentDelta: -line.qty, lastAdjustmentReason: reason, updatedAt: stamp,
    });
    for (const use of line.lots) {
      const lot = await db.activeLots.get(use.lotId);
      if (!lot || lot.status === 'closed' || Number(lot.qtyOnHand) + EPS < use.qty) throw new ValidationError('המלאי השתנה בינתיים. פתחו שוב ונסו');
      const left = Math.max(0, round3(Number(lot.qtyOnHand) - use.qty));
      await db.activeLots.update(lot.id, {
        qtyOnHand: left, updatedAt: stamp, ...(left <= 0 ? { status: 'closed', closedAt: now, closedOutcome: 'used' } : {}),
      });
    }
    const codes = line.lots.map((l) => l.code || l.ref).filter(Boolean);
    const move = {
      rawMaterialId: line.rawMaterialId, materialName: line.name, at: now, kind: 'issue', delta: -line.qty,
      qtyBefore: before, qtyAfter: after, unit: line.unit, reason,
      userEmail: user.userEmail, userName: user.userName,
      productionRunId: run.id, runBatchNumber: runCode(run),
      ...(codes.length ? { packagingBatchNumber: codes.join(', ').slice(0, 80) } : {}),
    };
    moves.push([await db.inventoryMovements.add(move), move]);
  }
  return moves;
}

/** מחזיר למלאי שורות שירדו, לאותן מנות. חייב לרוץ בתוך טרנזקציה של הקורא. */
export async function writeStockReturn(lines, { run, reason: label, user, now, stamp }) {
  const rid = Number(run.id);
  const moves = [];
  const missing = [];
  for (const line of lines) {
    // המספר המקומי יכול להיות שונה במכשיר אחר — מאמתים לפי השם
    const sameName = (m) => String(m?.name || '').trim() === String(line.name || '').trim();
    let mat = await db.rawMaterials.get(Number(line.rawMaterialId));
    if (!sameName(mat)) {
      const named = (await db.rawMaterials.toArray()).filter((m) => sameName(m) || (m.synonyms || []).some((s) => String(s).trim() === String(line.name).trim()));
      const held = new Set((await db.inventoryBalances.toArray()).map((b) => Number(b.rawMaterialId)));
      mat = named.find((m) => held.has(Number(m.id))) || named[0] || null;
    }
    if (!mat) { missing.push(line.name); continue; } // החומר נמחק מהספקים — אין לאן להחזיר
    const bal = await db.inventoryBalances.where('rawMaterialId').equals(mat.id).first();
    const before = Number(bal?.qtyOnHand) || 0;
    // ירד ביחידות, ומאז המלאי עבר לק״ג — מחזירים בק״ג
    const f = Number(bal?.unitKg) > 0 && isKgUnit(bal.unit) && isCountUnit(line.unit) ? Number(bal.unitKg) : 1;
    const back = round3(Number(line.qty) * f);
    const after = round3(before + back);
    const patch = { qtyOnHand: after, lastAdjustedAt: now, lastAdjustmentDelta: back, lastAdjustmentReason: label, updatedAt: stamp };
    if (bal) await db.inventoryBalances.update(bal.id, patch);
    else await db.inventoryBalances.add({ rawMaterialId: mat.id, minQty: null, unit: line.unit || '', notes: '', ...patch });
    const mine = await db.activeLots.where('rawMaterialId').equals(mat.id).toArray();
    for (const use of line.lots || []) {
      const lot = mine.find((l) => l.id === use.lotId && (l.packagingBatchNumber || '') === (use.code || ''))
        || (use.code || use.ref ? mine.find((l) => stockLotRef(l) === (use.code || use.ref)) : null);
      if (lot) await db.activeLots.update(lot.id, { qtyOnHand: round3((Number(lot.qtyOnHand) || 0) + Number(use.qty) * f), status: 'open', closedAt: null, closedOutcome: null, updatedAt: stamp });
    }
    const move = {
      rawMaterialId: mat.id, materialName: mat.name, at: now, kind: 'receive', delta: back,
      qtyBefore: before, qtyAfter: after, unit: f === 1 ? line.unit || '' : bal.unit, reason: label,
      userEmail: user.userEmail, userName: user.userName, productionRunId: rid, runBatchNumber: runCode(run),
    };
    moves.push([await db.inventoryMovements.add(move), move]);
  }
  return { moves, missing };
}

/** מוריד מהמלאי. הכול ביחד או כלום; אצווה שכבר ירדה — שגיאה ושום דבר לא משתנה. */
export async function issueProcessStock(runId) {
  const { run, lines, rows } = await previewProcessStock(runId);
  if (run.stockIssue?.lines?.length) throw new ValidationError('החומרים של האצווה כבר ירדו מהמלאי');
  if (!lines.length) throw new ValidationError('אין חומרים במלאי להורדה');
  const user = await currentUserStamp();
  const now = localDateTimeISO();
  const stamp = new Date().toISOString();
  const reason = `תזרים חומרים · ${run.flowName || ''} · אצווה ${runCode(run)}`.slice(0, 200);
  const moves = [];
  await db.transaction('rw', db.productionRuns, db.inventoryBalances, db.inventoryMovements, db.activeLots, async () => {
    const fresh = await db.productionRuns.get(run.id);
    if (!fresh) throw new ValidationError('אצוות חומר לא נמצאה');
    if (fresh.stockIssue?.lines?.length) throw new ValidationError('החומרים של האצווה כבר ירדו מהמלאי');
    moves.push(...await writeStockIssue(lines, { run, reason, user, now, stamp }));
    await db.productionRuns.update(run.id, {
      stockIssue: {
        at: now,
        by: user.userName || '',
        basis: stockIssueBasis(fresh),
        lines,
        short: rows.filter((r) => r.missing).map((r) => ({ name: r.name, qty: r.missing, unit: r.missingUnit })),
      },
    });
  });
  for (const [id, move] of moves) logAuditEvent({ entityTable: 'inventoryMovements', entityId: id, action: 'create', snapshot: move });
  return { lines, rows };
}

/** מחזיר למלאי בדיוק את מה שירד, לאותן מנות. אצווה שלא ירדה — לא קורה כלום. */
export async function reverseProcessStock(runId, { reason = 'ביטול הורדה' } = {}) {
  const rid = Number(runId);
  const user = await currentUserStamp();
  const now = localDateTimeISO();
  const stamp = new Date().toISOString();
  const moves = [];
  const missing = [];
  await db.transaction('rw', db.productionRuns, db.inventoryBalances, db.inventoryMovements, db.activeLots, db.rawMaterials, async () => {
    const run = await db.productionRuns.get(rid);
    if (!run?.stockIssue?.lines?.length) return;
    const label = `${reason} · ${run.flowName || ''} · אצווה ${runCode(run)}`.slice(0, 200);
    const back = await writeStockReturn(run.stockIssue.lines, { run, reason: label, user, now, stamp });
    moves.push(...back.moves);
    missing.push(...back.missing);
    await db.productionRuns.update(rid, { stockIssue: null });
  });
  for (const [id, move] of moves) logAuditEvent({ entityTable: 'inventoryMovements', entityId: id, action: 'create', snapshot: move });
  return { restored: moves.length, missing };
}

/** מחזיר למלאי כל מה שירד במנות של אצווה (ברשימת המנות ובשלבים). אפשר לקרוא שוב: מה שהוחזר לא חוזר פעמיים. */
export async function returnRunPortionStock(runId, { reason = 'ביטול הורדה' } = {}) {
  const rid = Number(runId);
  const issued = (b) => b?.inventoryIssued && b.inventoryIssueLines?.length;
  const cleared = (b) => (issued(b) ? { ...b, inventoryIssued: false, inventoryIssuedAt: null, inventoryIssueLines: [] } : b);
  const user = await currentUserStamp();
  const now = localDateTimeISO();
  const stamp = new Date().toISOString();
  const moves = [];
  await db.transaction('rw', db.productionRuns, db.runStepStates, db.inventoryBalances, db.inventoryMovements, db.activeLots, db.rawMaterials, async () => {
    const run = await db.productionRuns.get(rid);
    if (!run) return;
    const back = async (list) => {
      for (const b of list.filter(issued)) {
        const label = `${reason} · ${run.flowName || ''} · אצווה ${runCode(run)} · ${b.name || 'מנה'}`.slice(0, 200);
        moves.push(...(await writeStockReturn(b.inventoryIssueLines, { run, reason: label, user, now, stamp })).moves);
      }
    };
    const logs = Array.isArray(run.runPortionLogs) ? run.runPortionLogs : [];
    if (logs.some(issued)) {
      await back(logs);
      await db.productionRuns.update(rid, { runPortionLogs: logs.map(cleared) });
    }
    for (const step of await db.runStepStates.where('runId').equals(rid).toArray()) {
      const list = Array.isArray(step.portionBatches) ? step.portionBatches : [];
      if (!list.some(issued)) continue;
      await back(list);
      await db.runStepStates.update(step.id, { portionBatches: list.map(cleared) });
    }
  });
  for (const [id, move] of moves) logAuditEvent({ entityTable: 'inventoryMovements', entityId: id, action: 'create', snapshot: move });
  return moves.length;
}

/** מתכון שיש לו תזרים חומר: החומרים יורדים שם, ולכן המנה במוצר לא מורידה אותם שוב. */
export async function recipeIssuedInFlow(recipeId) {
  const rid = Number(recipeId);
  return !!rid && (await listProcessFlows()).some((f) => Number(f.recipeId) === rid);
}
