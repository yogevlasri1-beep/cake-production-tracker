/**
 * מספרי מנה שנרשמו לאחרונה לכל חומר גלם — כדי לבחור בלחיצה במקום להקליד.
 * collectRecentLots טהור; loadRecentLots קורא מהמסד המקומי.
 */

function norm(value) {
  return String(value || '').trim().toLocaleLowerCase('he').replace(/\s+/g, ' ');
}

export function lotKeysFor({ rawMaterialId = null, name = '' } = {}) {
  const keys = [];
  if (rawMaterialId != null && rawMaterialId !== '') keys.push(`id:${rawMaterialId}`);
  if (norm(name)) keys.push(`name:${norm(name)}`);
  return keys;
}

function stampOf(run, row) {
  return String(row?.recordedAt || run?.completedAt || run?.startedAt || run?.date || '');
}

/**
 * @param {Array} runs — אצוות (עם steps אם יש)
 * @param {Array} flows — תזרימים (לשמות חומרים בתזרים חומר)
 * @returns {Map<string, Array<{code:string, lastAt:string, count:number, supplier:string}>>}
 */
export function collectRecentLots(runs = [], flows = []) {
  const flowMap = new Map((flows || []).map((f) => [Number(f.id), f]));
  const acc = new Map();
  const add = (keys, code, at, supplier = '') => {
    const c = String(code || '').trim();
    if (!c) return;
    for (const key of keys) {
      const list = acc.get(key) || new Map();
      const row = list.get(c) || { code: c, lastAt: '', count: 0, supplier: '' };
      row.count += 1;
      if (at > row.lastAt) row.lastAt = at;
      if (supplier && !row.supplier) row.supplier = supplier;
      list.set(c, row);
      acc.set(key, list);
    }
  };
  for (const run of runs || []) {
    const flow = flowMap.get(Number(run?.flowId));
    const materials = new Map([...(flow?.pastMaterials || []), ...(flow?.materials || [])].map((m) => [String(m.id), m]));
    for (const group of run?.materialLots || []) {
      const m = materials.get(String(group.materialId));
      const keys = lotKeysFor({ rawMaterialId: m?.rawMaterialId, name: m?.name });
      for (const lot of group.lots || []) add(keys, lot.code, stampOf(run));
    }
    const batchSets = [];
    for (const log of run?.runPortionLogs || []) batchSets.push(log.ingredientBatches || []);
    for (const step of run?.steps || []) {
      for (const pb of step.portionBatches || []) batchSets.push(pb.ingredientBatches || []);
    }
    for (const set of batchSets) {
      for (const bat of set) {
        add(lotKeysFor({ rawMaterialId: bat.rawMaterialId, name: bat.name }), bat.packagingBatchNumber, stampOf(run, bat), bat.supplierName || '');
      }
    }
  }
  const out = new Map();
  for (const [key, list] of acc) {
    out.set(key, [...list.values()].sort((a, b) => b.lastAt.localeCompare(a.lastAt) || b.count - a.count));
  }
  return out;
}

/** המנות האחרונות לחומר: קודם לפי מזהה, ומשלים לפי שם. */
export function recentLotsFor(index, material, limit = 4) {
  const seen = new Set();
  const out = [];
  for (const key of lotKeysFor(material)) {
    for (const row of index.get(key) || []) {
      if (seen.has(row.code)) continue;
      seen.add(row.code);
      out.push(row);
    }
  }
  out.sort((a, b) => b.lastAt.localeCompare(a.lastAt));
  return out.slice(0, limit);
}

let cache = null;
let cacheAt = 0;

/** אינדקס מנות אחרונות מהמסד המקומי (נשמר 30 שניות). */
export async function loadRecentLots({ fresh = false } = {}) {
  if (cache && !fresh && Date.now() - cacheAt < 30000) return cache;
  const { db } = await import('./db.js?v=819');
  const [runs, steps, flows] = await Promise.all([
    db.productionRuns.toArray(),
    db.runStepStates.toArray(),
    db.flows.toArray(),
  ]);
  const stepsByRun = new Map();
  for (const s of steps) {
    if (!(s.portionBatches || []).length) continue;
    const list = stepsByRun.get(Number(s.runId)) || [];
    list.push(s);
    stepsByRun.set(Number(s.runId), list);
  }
  const withSteps = runs.map((r) => (stepsByRun.has(Number(r.id)) ? { ...r, steps: stepsByRun.get(Number(r.id)) } : r));
  cache = collectRecentLots(withSteps, flows);
  cacheAt = Date.now();
  return cache;
}

/** לבדיקות ותצוגה: אינדקס מוכן במקום קריאה מהמסד. */
export function primeRecentLots(index) {
  cache = index;
  cacheAt = Date.now();
}

export function clearRecentLotsCache() {
  cache = null;
}
