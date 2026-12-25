/**
 * ריקול מדומה (תרגיל): בוחרים מספר מנה של ספק → רואים מה התקבל, לאן נכנס, מה נשאר במחסן,
 * כמה מהכמות «מאותרת», וכמה זמן לקח. התרגיל נשמר להיסטוריה (לביקורת HACCP).
 */
import { db, getSetting, setSetting } from './db.js?v=801';
import { stockLotRef } from './utils.js?v=801';
import { traceQuery } from './trace-chain.js?v=801';
import { loadTraceGraph } from './lot-trace.js?v=801';

const DRILLS_KEY = 'mockRecallDrills';
const MAX_DRILLS = 30;

function norm(s) {
  return String(s || '').trim().toLocaleLowerCase('he');
}

function round3(n) {
  return Math.round((Number(n) || 0) * 1000) / 1000;
}

function isKgUnit(unit) {
  const u = String(unit || '').replace(/["״'׳\s]/g, '').toLowerCase();
  return !u || u === 'קג' || u === 'kg' || u === 'קילו';
}

/**
 * כל מספרי המנה שמוכרים לאפליקציה — מהמחסן ומהתזרימים — לבחירה מהירה.
 * @returns {Array<{ code: string, material: string, supplier: string, receivedAt: string|null, source: string }>}
 */
export function listKnownLots({ activeLots = [], graphLots = [], materialNames = new Map() } = {}) {
  const map = new Map();
  const add = (row) => {
    const code = String(row.code || '').trim();
    if (!code) return;
    // תאריך תוקף חוזר אצל כמה חומרים — לכן מנה בלי מספר היא תמיד חומר + תוקף
    const key = isDateRef(code) ? `${norm(code)}|${norm(row.material)}` : norm(code);
    const prev = map.get(key);
    if (prev) {
      if (!prev.material && row.material) prev.material = row.material;
      if (!prev.supplier && row.supplier) prev.supplier = row.supplier;
      if (!prev.receivedAt && row.receivedAt) prev.receivedAt = row.receivedAt;
      return;
    }
    map.set(key, { ...row, code });
  };
  for (const l of activeLots) {
    add({
      code: stockLotRef(l),
      material: materialNames.get(Number(l.rawMaterialId)) || '',
      supplier: l.supplierName || '',
      receivedAt: l.receivedAt || null,
      source: 'מחסן',
    });
  }
  for (const l of graphLots) add({ code: l.code, material: l.material || '', supplier: l.supplier || '', receivedAt: null, source: 'תזרים' });
  return [...map.values()].sort((a, b) => String(b.receivedAt || '').localeCompare(String(a.receivedAt || '')) || a.code.localeCompare(b.code));
}

/**
 * סיכום התרגיל: קבלה, שימוש, יתרה במחסן ואחוז מאותר.
 * @param {{ lotCode: string, traceLots: Array, receipts: Array, startedAt: string, finishedAt?: string }} p
 */
export function summarizeMockRecall({ lotCode, traceLots = [], receipts = [], startedAt, finishedAt = null }) {
  const key = norm(lotCode);
  const groups = (traceLots || []).filter((g) => norm(g.code) === key);
  const lots = groups.length ? groups : (traceLots || []);
  const runIds = new Set();
  let usedKg = 0;
  let usedKnown = false;
  const products = new Map();
  for (const g of lots) {
    for (const d of g.direct || []) {
      runIds.add(d.runId);
      if (d.kg != null && Number.isFinite(Number(d.kg))) { usedKg += Number(d.kg); usedKnown = true; }
    }
    for (const c of g.chain || []) runIds.add(c.node?.runId ?? c.runId);
    for (const p of g.products || []) {
      const row = products.get(p.name) || { name: p.name, qty: 0, runs: [] };
      row.qty += Number(p.qty) || 0;
      for (const r of p.runs || []) if (!row.runs.includes(r)) row.runs.push(r);
      products.set(p.name, row);
    }
  }
  const kgReceipts = receipts.filter((r) => isKgUnit(r.unit));
  const receivedKg = kgReceipts.reduce((s, r) => s + (Number(r.qtyReceived) || 0), 0);
  const onHandKg = kgReceipts.filter((r) => r.status !== 'closed').reduce((s, r) => s + (Number(r.qtyOnHand) || 0), 0);
  const accounted = usedKg + onHandKg;
  const accountedPct = receivedKg > 0 ? Math.min(999, Math.round((accounted / receivedKg) * 100)) : null;
  const startMs = Date.parse(startedAt || '');
  const endMs = Date.parse(finishedAt || '') || Date.now();
  const minutes = Number.isFinite(startMs) ? Math.max(0, Math.round(((endMs - startMs) / 60000) * 10) / 10) : null;
  return {
    lotCode: String(lotCode || '').trim(),
    material: lots.find((g) => g.material)?.material || receipts.find((r) => r.materialName)?.materialName || '',
    supplier: lots.find((g) => g.supplier)?.supplier || receipts.find((r) => r.supplierName)?.supplierName || '',
    runCount: [...runIds].filter((x) => x != null).length,
    directRunCount: new Set(lots.flatMap((g) => (g.direct || []).map((d) => d.runId))).size,
    products: [...products.values()].sort((a, b) => b.qty - a.qty),
    receivedKg: receipts.length ? round3(receivedKg) : null,
    usedKg: usedKnown ? round3(usedKg) : null,
    onHandKg: receipts.length ? round3(onHandKg) : null,
    accountedPct,
    receipts: receipts.map((r) => ({
      receivedAt: r.receivedAt || null,
      qtyReceived: Number(r.qtyReceived) || 0,
      qtyOnHand: Number(r.qtyOnHand) || 0,
      unit: r.unit || '',
      expiresAt: r.expiresAt || null,
      invoiceNumber: r.invoiceNumber || null,
      supplierName: r.supplierName || '',
      status: r.status || 'open',
    })),
    minutes,
  };
}

/** «תוקף 25.12.2026» / «ייצור …» — מנה בלי מספר משלה */
export function isDateRef(code) {
  return /^(תוקף|ייצור) \d{2}\.\d{2}\.\d{4}$/.test(String(code || '').trim());
}

/** חיפוש מנה; כשהמנה היא תאריך — רק של החומר שנבחר */
export function traceRecallLot(graph, code, material = '') {
  const result = traceQuery(graph, code);
  if (!material || !isDateRef(code)) return result;
  return { ...result, lots: result.lots.filter((l) => !l.material || norm(l.material) === norm(material)) };
}

/** מריץ את החיפוש לתרגיל: שרשרת + קבלות מהמחסן */
export async function runMockRecall(lotCode, { startedAt, material = '' }) {
  const graph = await loadTraceGraph();
  const result = traceRecallLot(graph, lotCode, material);
  const key = norm(lotCode);
  const names = new Map((await db.rawMaterials.toArray()).map((m) => [Number(m.id), m.name]));
  const receipts = (await db.activeLots.toArray())
    .filter((l) => norm(stockLotRef(l)) === key)
    .map((l) => ({ ...l, materialName: names.get(Number(l.rawMaterialId)) || '' }))
    .filter((l) => !(material && isDateRef(lotCode)) || norm(l.materialName) === norm(material));
  return summarizeMockRecall({ lotCode, traceLots: result.lots, receipts, startedAt, finishedAt: new Date().toISOString() });
}

export async function listMockRecallDrills() {
  const rows = await getSetting(DRILLS_KEY);
  return Array.isArray(rows) ? rows : [];
}

/** שומר תרגיל שהסתיים (הכי חדש ראשון, עד 30). */
export async function saveMockRecallDrill(summary, { note = '', userName = '' } = {}) {
  const prev = await listMockRecallDrills();
  const row = {
    id: `${Date.now()}`,
    at: new Date().toISOString(),
    lotCode: summary.lotCode,
    material: summary.material,
    supplier: summary.supplier,
    runCount: summary.runCount,
    productCount: summary.products.length,
    accountedPct: summary.accountedPct,
    minutes: summary.minutes,
    note: String(note || '').trim().slice(0, 300),
    userName: String(userName || '').slice(0, 80),
  };
  await setSetting(DRILLS_KEY, [row, ...prev].slice(0, MAX_DRILLS));
  return row;
}
