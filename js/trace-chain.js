/**
 * שרשרת עקיבות: מספר מנה של ספק → אצוות חומר בתהליך → אצוות מוצר → מוצרים.
 * חישוב טהור, בלי גישה למסד. הטעינה ב-lot-trace.js (loadTraceGraph).
 */

import { shownSteps } from './calc.js?v=819';

function norm(value) {
  return String(value || '').trim().toLocaleLowerCase('he');
}

function num(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/** קוד אצווה להצגה. */
export function runCode(run) {
  return String(run?.processBatchCode || run?.batchNumber || '').trim();
}

export function isProcessRunLike(run) {
  return run?.flowKind === 'process' || /^P-\d{5}-\d{2,}$/i.test(runCode(run));
}

/** «מנה 123, 456» או שורות → רשימת קודים. */
export function splitLotText(text) {
  return String(text || '')
    .split(/[\n,;]+/)
    .map((part) => part.trim())
    .filter(Boolean);
}

/**
 * מספרי מנה של ספק שנכנסו לאצווה.
 * @param {object} run
 * @param {{ flow?: object, ingredientBatches?: Array }} extra
 */
export function supplierLotsOfRun(run, { flow = null, ingredientBatches = [] } = {}) {
  const out = [];
  const seen = new Set();
  const push = (row) => {
    const code = String(row.code || '').trim();
    if (!code) return;
    const key = `${norm(code)}|${norm(row.material)}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({
      code,
      material: row.material || '',
      supplier: row.supplier || '',
      kg: num(row.kg),
    });
  };
  const materials = new Map([...(flow?.pastMaterials || []), ...(flow?.materials || [])].map((m) => [String(m.id), m]));
  for (const group of run?.materialLots || []) {
    const material = materials.get(String(group.materialId));
    for (const lot of group.lots || []) {
      push({ code: lot.code, material: material?.name || '', kg: lot.kg });
    }
  }
  for (const code of splitLotText(run?.supplierLots)) push({ code, material: '' });
  for (const bat of ingredientBatches || []) {
    push({
      code: bat.packagingBatchNumber,
      material: bat.ingredientName || bat.name || '',
      supplier: bat.supplierName || '',
    });
  }
  return out;
}

/**
 * בונה גרף מכל האצוות.
 * @param {{ runs: Array, flows?: Array, entriesByRun?: Map, productMap?: Map, ingredientBatchesByRun?: Map }} input
 */
export function buildTraceGraph({
  runs = [], flows = [], entriesByRun = new Map(), productMap = new Map(), ingredientBatchesByRun = new Map(),
} = {}) {
  const flowMap = new Map((flows || []).map((f) => [Number(f.id), f]));
  const nodes = new Map();
  const byCode = new Map();
  for (const run of runs || []) {
    if (!run || run.id == null) continue;
    const id = Number(run.id);
    const flow = flowMap.get(Number(run.flowId)) || null;
    const isProcess = isProcessRunLike(run);
    const products = [];
    let wasteQty = 0;
    for (const entry of entriesByRun.get(id) || []) {
      const qty = Number(entry.quantity) || 0;
      if (!qty) continue;
      const product = productMap.get(Number(entry.productId));
      if (entry.isWaste || entry.kind === 'waste') { wasteQty += qty; continue; }
      const name = product?.name || `מוצר #${entry.productId}`;
      const existing = products.find((p) => p.name === name);
      if (existing) existing.qty += qty;
      else products.push({ name, qty, productId: Number(entry.productId) || null });
    }
    const node = {
      runId: id,
      code: runCode(run),
      kind: isProcess ? 'process' : 'product',
      name: run.flowName || flow?.name || (isProcess ? 'חומר בתהליך' : 'תזרים ייצור'),
      date: run.date || '',
      status: run.status || '',
      closed: !!run.closedManually || run.status === 'completed',
      startedAt: run.startedAt || '',
      completedAt: run.completedAt || run.closedAt || '',
      inputKg: num(run.inputKg),
      outputKg: num(run.outputKg),
      yieldPct: num(run.yieldPct),
      inputCost: num(run.inputCost),
      costPerKg: num(run.costPerKg),
      expiresAt: run.expiresAt || '',
      mixedFrom: Array.isArray(run.mixedFrom) ? run.mixedFrom : [],
      waste: (run.processWaste || []).map((w) => ({ kg: num(w.kg), reason: w.reason || '' })),
      wasteQty,
      supplierLots: supplierLotsOfRun(run, { flow, ingredientBatches: ingredientBatchesByRun.get(id) || [] }),
      products,
      steps: shownSteps(run.steps).map((s) => ({
        name: s.stepName || s.name || '',
        status: s.status || '',
        startedAt: s.startedAt || '',
        completedAt: s.completedAt || '',
      })),
      out: [],
      in: [],
    };
    nodes.set(id, node);
    if (node.code) byCode.set(norm(node.code), id);
  }

  const edgeKeys = new Set();
  const addEdge = (fromId, toId, kg, kind, id) => {
    const from = nodes.get(Number(fromId));
    const to = nodes.get(Number(toId));
    if (!from || !to || from === to) return;
    const key = id ? `${id}` : `${from.runId}>${to.runId}>${kind}>${kg}`;
    if (edgeKeys.has(key)) return;
    edgeKeys.add(key);
    const edge = { from: from.runId, to: to.runId, kg: num(kg), kind };
    from.out.push(edge);
    to.in.push(edge);
  };

  for (const run of runs || []) {
    if (!run || run.id == null) continue;
    for (const a of run.processAllocations || []) {
      if (a.productRunId) addEdge(run.id, a.productRunId, a.kg, 'use', a.id);
      else if (a.consumerRunId) addEdge(run.id, a.consumerRunId, a.kg, 'pull', a.id);
      else if (a.mixTargetRunId) addEdge(run.id, a.mixTargetRunId, a.kg, 'mix', a.id);
    }
    for (const c of run.processUseCopies || []) addEdge(c.sourceRunId, run.id, c.kg, 'use', c.id);
    // שויך ועוד אין כמות: כבר מופיע בעקיבות
    for (const x of run.plannedMaterials || []) {
      const src = byCode.get(norm(x.sourceCode));
      if (src != null && !nodes.get(src).out.some((e) => e.to === Number(run.id) && e.kind === 'use')) addEdge(src, run.id, null, 'use', null);
    }
    for (const p of run.processPulls || []) addEdge(p.sourceRunId, run.id, p.kg, 'pull', p.id);
    for (const code of run.mixedFrom || []) {
      const src = byCode.get(norm(code));
      if (src != null) {
        const already = nodes.get(src)?.out.some((e) => e.to === Number(run.id) && e.kind === 'mix');
        if (!already) addEdge(src, run.id, null, 'mix', null);
      }
    }
  }
  return { nodes, byCode };
}

function walk(graph, startIds, dir) {
  const seen = new Map();
  const queue = [...startIds].map((id) => ({ id: Number(id), depth: 0 }));
  while (queue.length) {
    const { id, depth } = queue.shift();
    if (seen.has(id)) continue;
    const node = graph.nodes.get(id);
    if (!node) continue;
    seen.set(id, depth);
    const edges = dir === 'down' ? node.out : node.in;
    for (const e of edges) queue.push({ id: dir === 'down' ? e.to : e.from, depth: depth + 1 });
  }
  return [...seen.entries()]
    .map(([id, depth]) => ({ node: graph.nodes.get(id), depth }))
    .sort((a, b) => a.depth - b.depth || String(a.node.date).localeCompare(String(b.node.date)));
}

/** כל האצוות שקיבלו חומר מהאצוות האלה (כולל עצמן). */
export function traceDownstream(graph, runIds) {
  return walk(graph, runIds, 'down');
}

/** כל האצוות שנתנו חומר לאצווה הזו (כולל עצמה). */
export function traceUpstream(graph, runIds) {
  return walk(graph, runIds, 'up');
}

/** סיכום מוצרים מאצוות מוצר בשרשרת. */
export function sumChainProducts(chain) {
  const totals = new Map();
  for (const { node } of chain) {
    if (node.kind !== 'product') continue;
    for (const p of node.products) {
      const row = totals.get(p.name) || { name: p.name, qty: 0, runs: [] };
      row.qty += p.qty;
      if (!row.runs.includes(node.code || `#${node.runId}`)) row.runs.push(node.code || `#${node.runId}`);
      totals.set(p.name, row);
    }
  }
  return [...totals.values()].sort((a, b) => b.qty - a.qty);
}

/** כל מספרי המנה של הספקים בשרשרת (לכיוון אחורה). */
export function collectChainLots(chain) {
  const out = [];
  for (const { node } of chain) {
    for (const lot of node.supplierLots) out.push({ ...lot, runCode: node.code, runName: node.name, runId: node.runId });
  }
  return out;
}

function matchList(values, q, pick) {
  const exact = values.filter((v) => norm(pick(v)) === q);
  if (exact.length) return exact;
  return values.filter((v) => norm(pick(v)).includes(q));
}

/**
 * דוח עקיבות לחיפוש: מספר מנה של ספק, או קוד אצווה.
 * lots: לכל מספר מנה → איפה נכנס ומה יצא ממנו.
 * runs: לכל אצווה → ממה היא עשויה (אחורה) ולאן הלכה (קדימה).
 */
export function traceQuery(graph, query) {
  const q = norm(query);
  if (!q) return { query: '', lots: [], runs: [] };
  const all = [...graph.nodes.values()];

  const lotUses = [];
  for (const node of all) {
    for (const lot of node.supplierLots) lotUses.push({ lot, node });
  }
  const lotMatches = matchList(lotUses, q, (row) => row.lot.code);
  const lotGroups = new Map();
  for (const { lot, node } of lotMatches) {
    const key = `${norm(lot.code)}|${norm(lot.material)}`;
    const group = lotGroups.get(key) || { code: lot.code, material: lot.material, supplier: lot.supplier, direct: [] };
    if (!group.material && lot.material) group.material = lot.material;
    if (!group.supplier && lot.supplier) group.supplier = lot.supplier;
    group.direct.push({ runId: node.runId, kg: lot.kg });
    lotGroups.set(key, group);
  }
  const lots = [...lotGroups.values()].map((group) => {
    const chain = traceDownstream(graph, group.direct.map((d) => d.runId));
    return { ...group, chain, products: sumChainProducts(chain) };
  });

  const runMatches = matchList(all.filter((n) => n.code), q, (n) => n.code);
  const runs = runMatches.map((node) => {
    const up = traceUpstream(graph, [node.runId]);
    const down = traceDownstream(graph, [node.runId]);
    return {
      node, upstream: up, downstream: down, lots: collectChainLots(up), products: sumChainProducts(down),
    };
  });
  return { query: String(query).trim(), lots, runs };
}

/** דוח אצווה: נתוני האצווה + ממה עשויה + לאן הלכה. */
export function batchReport(graph, runId) {
  const node = graph.nodes.get(Number(runId));
  if (!node) return null;
  const upstream = traceUpstream(graph, [node.runId]);
  const downstream = traceDownstream(graph, [node.runId]);
  const usedKg = node.out.reduce((sum, e) => sum + (Number(e.kg) || 0), 0);
  const wasteKg = node.waste.reduce((sum, w) => sum + (Number(w.kg) || 0), 0);
  const remainingKg = node.outputKg != null ? Math.max(0, Math.round((node.outputKg - usedKg - wasteKg) * 1000) / 1000) : null;
  return {
    node,
    sources: node.in.map((e) => ({ ...e, node: graph.nodes.get(e.from) })),
    targets: node.out.map((e) => ({ ...e, node: graph.nodes.get(e.to) })),
    upstreamLots: collectChainLots(upstream),
    downstream,
    products: sumChainProducts(downstream),
    usedKg: Math.round(usedKg * 1000) / 1000,
    wasteKg: Math.round(wasteKg * 1000) / 1000,
    remainingKg,
  };
}
