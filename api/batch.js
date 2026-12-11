/**
 * Vercel serverless: דף אצווה ציבורי (תצוגה בלבד) — נפתח מברקוד QR, בלי התחברות.
 * כתובת: /b/<מזהה-ענן> (rewrite ב-vercel.json) → /api/batch?id=<uuid>
 *
 * קורא בלבד (GET ל-PostgREST) ורק את האצווה המבוקשת. המזהה הוא UUID אקראי של הסנכרון,
 * כך שאי אפשר לנחש אצוות אחרות. לא מוצגים מחירים, עלויות או שמות עובדים.
 * מפתח: SUPABASE_SECRET_KEY (sb_secret_…) או SUPABASE_SERVICE_ROLE_KEY בהגדרות Vercel (צד שרת בלבד).
 */

const SUPABASE_URL = 'https://ravhjceukjsjfigcqgob.supabase.co';
const KITCHEN_ID = 'yitzur';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isBatchId(value) {
  return UUID_RE.test(String(value || ''));
}

function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function fmtDateTime(iso) {
  const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/);
  if (!m) return '—';
  const date = `${m[3]}/${m[2]}/${m[1]}`;
  // שעה עם Z היא UTC — מציגים רק תאריך כדי לא להטעות; שעה מקומית מוצגת כמו שהיא
  if (!m[4] || /[zZ]$/.test(String(iso))) return date;
  return `${date} ${m[4]}:${m[5]}`;
}

function fmtNum(n) {
  const v = Number(n);
  if (!Number.isFinite(v)) return '';
  return String(Math.round(v * 100) / 100);
}

/** מספרי מנה של חומרי גלם מהאצווה (שם חומר → קודים). */
export function collectBatchLots(run, steps = []) {
  const byName = new Map();
  const add = (name, code, supplier) => {
    const c = String(code || '').trim();
    if (!c) return;
    const key = String(name || 'חומר גלם').trim() || 'חומר גלם';
    if (!byName.has(key)) byName.set(key, { name: key, supplier: supplier || '', codes: new Set() });
    byName.get(key).codes.add(c);
  };
  const fromBatches = (list) => {
    for (const b of list || []) add(b.name || b.materialName, b.packagingBatchNumber, b.supplierName);
  };
  for (const log of run?.runPortionLogs || []) fromBatches(log.ingredientBatches);
  for (const step of steps || []) {
    for (const pb of step.portionBatches || []) fromBatches(pb.ingredientBatches);
  }
  for (const g of run?.materialLots || []) {
    for (const lot of g.lots || []) add(g.materialName || g.name, lot.code, g.supplierName);
  }
  for (const code of String(run?.supplierLots || '').split(/[,\n،;]+/)) add('חומרי גלם', code, '');
  return [...byName.values()].map((x) => ({ ...x, codes: [...x.codes] }));
}

/** בניית דף HTML לאצווה. */
export function renderBatchPageHTML({ run, steps = [], entries = [], productNames = new Map() }) {
  const isProcess = run.flowKind === 'process' || /^P-\d{5}-\d+$/.test(String(run.processBatchCode || ''));
  const code = run.processBatchCode || run.batchNumber || '';
  const title = run.flowName || (isProcess ? 'חומר בתהליך' : 'אצוות ייצור');
  const product = run.productId ? productNames.get(run.productId) : '';
  const sortedSteps = [...steps].sort((a, b) => (Number(a.stepIndex) || 0) - (Number(b.stepIndex) || 0));
  const done = sortedSteps.filter((s) => s.status === 'completed').length;
  const finished = run.status === 'completed' || run.closedManually;
  const status = finished ? 'הסתיימה' : (sortedSteps.length ? `בעבודה · ${done}/${sortedSteps.length} שלבים` : 'בעבודה');

  const produced = new Map();
  for (const e of entries) {
    const name = productNames.get(e.productId) || 'מוצר';
    produced.set(name, (produced.get(name) || 0) + (Number(e.quantity) || 0));
  }
  const lots = collectBatchLots(run, sortedSteps);

  const row = (label, value) => (value ? `<tr><th>${esc(label)}</th><td>${value}</td></tr>` : '');
  return `<!DOCTYPE html>
<html lang="he" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>אצווה ${esc(code)} · ${esc(title)}</title>
<style>
  body { font-family: -apple-system, "Segoe UI", Arial, sans-serif; margin: 0; background: #f5f6f8; color: #1d2433; }
  main { max-width: 640px; margin: 0 auto; padding: 16px; }
  .card { background: #fff; border-radius: 12px; padding: 14px 16px; margin-bottom: 12px; box-shadow: 0 1px 3px rgba(0,0,0,.08); }
  h1 { font-size: 1.3rem; margin: 0 0 4px; }
  h2 { font-size: 1rem; margin: 0 0 8px; }
  .code { font-size: 1.6rem; font-weight: 800; direction: ltr; display: inline-block; }
  .badge { display: inline-block; padding: 3px 10px; border-radius: 99px; font-size: .85rem; background: ${finished ? '#e3f4ea' : '#fff3dc'}; color: ${finished ? '#1f7a45' : '#8a5a00'}; }
  table { width: 100%; border-collapse: collapse; }
  th, td { text-align: right; padding: 6px 4px; border-bottom: 1px solid #eef0f3; font-size: .92rem; vertical-align: top; }
  th { color: #5b6475; font-weight: 600; width: 40%; }
  .step-done { color: #1f7a45; } .step-open { color: #8a5a00; }
  .lot { direction: ltr; display: inline-block; background: #eef2ff; border-radius: 6px; padding: 1px 6px; margin: 2px; font-family: ui-monospace, monospace; }
  .muted { color: #7a8394; font-size: .82rem; }
</style>
</head>
<body><main>
  <div class="card">
    <div class="muted">${isProcess ? 'חומר גלם בתהליך' : 'אצוות ייצור'} · תצוגה בלבד</div>
    <h1>${esc(title)}</h1>
    ${code ? `<div class="code">${esc(code)}</div>` : ''}
    <div style="margin-top:6px"><span class="badge">${esc(status)}</span></div>
  </div>
  <div class="card">
    <table>
      ${row('מוצר', esc(product))}
      ${row('התחלה', esc(fmtDateTime(run.startedAt || run.date)))}
      ${row('סיום', finished ? esc(fmtDateTime(run.completedAt)) : '')}
      ${isProcess ? row('משקל לפני עיבוד', Number(run.inputKg) > 0 ? `${fmtNum(run.inputKg)} ק״ג` : '') : ''}
      ${isProcess ? row('משקל אחרי עיבוד', Number(run.outputKg) > 0 ? `${fmtNum(run.outputKg)} ק״ג` : '') : ''}
      ${isProcess ? row('תוקף', run.expiresAt ? esc(fmtDateTime(run.expiresAt)) : '') : ''}
    </table>
  </div>
  ${produced.size ? `
  <div class="card">
    <h2>ייצור שנרשם</h2>
    <table>${[...produced].map(([name, qty]) => row(name, esc(fmtNum(qty)))).join('')}</table>
  </div>` : ''}
  ${sortedSteps.length ? `
  <div class="card">
    <h2>שלבים</h2>
    <table>${sortedSteps.map((s) => `<tr>
      <th class="${s.status === 'completed' ? 'step-done' : 'step-open'}">${s.status === 'completed' ? '✓' : '○'} ${esc(s.stepName || '')}</th>
      <td>${s.status === 'completed' ? esc(fmtDateTime(s.completedAt)) : (s.status === 'active' ? 'בביצוע' : '—')}</td>
    </tr>`).join('')}</table>
  </div>` : ''}
  <div class="card">
    <h2>מספרי מנה של חומרי גלם</h2>
    ${lots.length
    ? `<table>${lots.map((l) => row(l.name, l.codes.map((c) => `<span class="lot">${esc(c)}</span>`).join(' '))).join('')}</table>`
    : '<p class="muted">לא נרשמו מספרי מנה לאצווה זו</p>'}
  </div>
  <p class="muted" style="text-align:center">עודכן מהמערכת בזמן הסריקה</p>
</main></body></html>`;
}

function messagePage(status, text) {
  return `<!DOCTYPE html><html lang="he" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>אצווה</title></head>
<body style="font-family:-apple-system,Arial,sans-serif;text-align:center;padding:48px 16px;color:#1d2433"><h1 style="font-size:1.2rem">${esc(text)}</h1></body></html>`;
}

function send(res, status, html) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.end(html);
}

/** מפתח חדש (sb_secret_…) נשלח רק ב-apikey; מפתח JWT ישן גם ב-Authorization. */
export function batchAuthHeaders(key) {
  const headers = { apikey: key, Accept: 'application/json' };
  if (/^eyJ/.test(key)) headers.Authorization = `Bearer ${key}`;
  return headers;
}

async function select(key, table, query) {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/${table}?${query}`, {
    method: 'GET',
    headers: batchAuthHeaders(key),
  });
  if (!r.ok) throw new Error(`${table} ${r.status}`);
  return r.json();
}

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    send(res, 405, messagePage(405, 'תצוגה בלבד'));
    return;
  }
  const id = String(req.query?.id || '').trim();
  if (!isBatchId(id)) {
    send(res, 404, messagePage(404, 'אצווה לא נמצאה'));
    return;
  }
  const key = String(process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!key) {
    send(res, 503, messagePage(503, 'דף האצווה עוד לא הופעל בשרת'));
    return;
  }
  try {
    const base = `kitchen_id=eq.${KITCHEN_ID}&deleted_at=is.null`;
    const runs = await select(key, 'sync_production_runs', `${base}&id=eq.${id}&select=id,payload&limit=1`);
    const run = runs[0]?.payload;
    if (!run) {
      send(res, 404, messagePage(404, 'אצווה לא נמצאה'));
      return;
    }
    const [stepRows, entryRows] = await Promise.all([
      select(key, 'sync_run_step_states', `${base}&payload->>runId=eq.${id}&select=payload`),
      select(key, 'sync_production_entries', `${base}&payload->>runId=eq.${id}&select=payload`),
    ]);
    const entries = entryRows.map((r) => r.payload).filter(Boolean);
    const productIds = [...new Set([run.productId, ...entries.map((e) => e.productId)].filter(isBatchId))];
    const productNames = new Map();
    if (productIds.length) {
      const prods = await select(key, 'sync_products', `kitchen_id=eq.${KITCHEN_ID}&id=in.(${productIds.join(',')})&select=id,payload->>name`);
      for (const p of prods) productNames.set(p.id, p.name);
    }
    send(res, 200, renderBatchPageHTML({
      run,
      steps: stepRows.map((r) => r.payload).filter(Boolean),
      entries,
      productNames,
    }));
  } catch (err) {
    console.error('batch view', err);
    send(res, 500, messagePage(500, 'שגיאה בטעינת האצווה — נסה שוב'));
  }
}
