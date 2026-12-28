/**
 * דוחות עקיבות להצגה ולהדפסה: דוח לחיפוש (ריקול / ביקורת) ודוח אצווה.
 */
import { escapeHtml, formatDate, formatDateTime, formatDecimal, formatMoney, showToast } from '../utils.js?v=821';
import { openModal, closeModal } from '../modal.js?v=821';
import { printReportElement } from '../report-page-export.js?v=821';
import { db } from '../db.js?v=821';
import { prepCardsHTML } from './run-plan-ui.js?v=821';
import { loadTraceGraph } from '../lot-trace.js?v=821';
import { batchReport, traceQuery } from '../trace-chain.js?v=821';

function norm(v) {
  return String(v || '').trim().toLocaleLowerCase('he');
}

const KIND_LABEL = { process: 'חומר בתהליך', product: 'ייצור מוצר' };
const EDGE_LABEL = { use: 'נכנס למוצר', pull: 'נמשך לחומר אחר', mix: 'ערבוב' };

function kg(value) {
  return value != null && Number.isFinite(Number(value)) ? `${formatDecimal(value)} ק״ג` : '—';
}

function code(node) {
  return node?.code ? `<span dir="ltr">${escapeHtml(node.code)}</span>` : `#${node?.runId ?? ''}`;
}

function runLine(node) {
  if (!node) return '';
  return `${code(node)} · ${escapeHtml(node.name)} · ${escapeHtml(formatDate(node.date))}`;
}

function reportHeader(title, subtitle) {
  return `
    <div class="trace-report-head">
      <div class="trace-report-title">${escapeHtml(title)}</div>
      ${subtitle ? `<div class="trace-report-sub">${subtitle}</div>` : ''}
      <div class="trace-report-stamp">הופק ${escapeHtml(formatDateTime(new Date().toISOString()))}</div>
    </div>`;
}

function lotsTable(lots, { showRun = false } = {}) {
  if (!lots.length) return '<p class="form-hint trace-missing">⚠ לא נרשמו מספרי מנה של ספקים</p>';
  return `
    <table class="trace-table">
      <thead><tr><th>מספר מנה</th><th>חומר גלם</th><th>ספק</th><th>כמות</th>${showRun ? '<th>באצווה</th>' : ''}</tr></thead>
      <tbody>${lots.map((lot) => `
        <tr>
          <td dir="ltr"><strong>${escapeHtml(lot.code)}</strong></td>
          <td>${escapeHtml(lot.material || '—')}</td>
          <td>${escapeHtml(lot.supplier || '—')}</td>
          <td>${lot.kg != null ? kg(lot.kg) : '—'}</td>
          ${showRun ? `<td>${lot.runCode ? `<span dir="ltr">${escapeHtml(lot.runCode)}</span>` : ''} ${escapeHtml(lot.runName || '')}</td>` : ''}
        </tr>`).join('')}
      </tbody>
    </table>`;
}

function productsTable(products) {
  if (!products.length) return '<p class="form-hint">לא נרשמו מוצרים מוגמרים</p>';
  return `
    <table class="trace-table">
      <thead><tr><th>מוצר</th><th>כמות</th><th>אצוות</th></tr></thead>
      <tbody>${products.map((p) => `
        <tr><td>${escapeHtml(p.name)}</td><td>${formatDecimal(p.qty)}</td>
        <td dir="ltr">${p.runs.map((r) => escapeHtml(r)).join(', ')}</td></tr>`).join('')}
      </tbody>
    </table>`;
}

function chainTable(chain) {
  return `
    <table class="trace-table">
      <thead><tr><th>מרחק</th><th>אצווה</th><th>סוג</th><th>תאריך</th><th>כמות</th></tr></thead>
      <tbody>${chain.map(({ node, depth }) => `
        <tr>
          <td>${depth === 0 ? 'מקור' : `שלב ${depth}`}</td>
          <td>${code(node)} ${escapeHtml(node.name)}</td>
          <td>${KIND_LABEL[node.kind] || ''}</td>
          <td>${escapeHtml(formatDate(node.date))}</td>
          <td>${node.kind === 'process' ? kg(node.outputKg) : (node.products.reduce((s, p) => s + p.qty, 0) || '—')}</td>
        </tr>`).join('')}
      </tbody>
    </table>
    <p class="trace-actions-row">${chain.map(({ node }) => `<button type="button" class="btn btn-secondary btn-sm trace-batch-report-btn" data-run-id="${node.runId}">📄 ${escapeHtml(node.code || node.name)}</button>`).join(' ')}</p>`;
}

/** דוח לחיפוש: מספר מנה של ספק או קוד אצווה. */
export function renderTraceQueryHTML(result) {
  const parts = [];
  for (const lot of result.lots) {
    parts.push(`
      <section class="trace-section">
        <h3>מספר מנה <span dir="ltr">${escapeHtml(lot.code)}</span>${lot.material ? ` — ${escapeHtml(lot.material)}` : ''}${lot.supplier ? ` · ${escapeHtml(lot.supplier)}` : ''}</h3>
        <p class="form-hint">נכנס ל־${lot.direct.length} אצוות ישירות · סה״כ ${lot.chain.length} אצוות בשרשרת</p>
        <h4>מוצרים מוגמרים שמכילים את המנה</h4>
        ${productsTable(lot.products)}
        <h4>שרשרת האצוות</h4>
        ${chainTable(lot.chain)}
      </section>`);
  }
  for (const row of result.runs) {
    parts.push(`
      <section class="trace-section">
        <h3>אצווה ${code(row.node)} — ${escapeHtml(row.node.name)} · ${escapeHtml(formatDate(row.node.date))}</h3>
        <h4>ממה עשויה (חומרי גלם ומספרי מנה, כולל חומרים בתהליך)</h4>
        ${lotsTable(row.lots, { showRun: true })}
        ${row.upstream.length > 1 ? `<h4>אצוות ביניים שנכנסו</h4>${chainTable(row.upstream.filter((c) => c.depth > 0))}` : ''}
        ${row.downstream.length > 1 ? `<h4>לאן הלכה</h4>${chainTable(row.downstream.filter((c) => c.depth > 0))}` : ''}
        <h4>מוצרים מוגמרים</h4>
        ${productsTable(row.products)}
      </section>`);
  }
  return `
    <div class="trace-report">
      ${reportHeader('דוח עקיבות', `חיפוש: <span dir="ltr">${escapeHtml(result.query)}</span>`)}
      ${parts.join('')}
    </div>`;
}

/** דוח אצווה (כרטיס סיום). */
export function renderBatchReportHTML(rep, { ingredients = null, planned = [] } = {}) {
  const n = rep.node;
  const isProcess = n.kind === 'process';
  const totalProducts = n.products.reduce((s, p) => s + p.qty, 0);
  const facts = [
    ['תאריך', formatDate(n.date)],
    ['סטטוס', n.closed ? 'הסתיימה' : 'פעילה'],
    n.startedAt ? ['התחלה', formatDateTime(n.startedAt)] : null,
    n.completedAt ? ['סיום', formatDateTime(n.completedAt)] : null,
    isProcess ? ['משקל לפני עיבוד', kg(n.inputKg)] : null,
    isProcess ? ['משקל אחרי עיבוד', kg(n.outputKg)] : null,
    isProcess && n.yieldPct != null ? ['תפוקה', `${formatDecimal(n.yieldPct)}%`] : null,
    n.inputCost != null ? ['עלות חומרים', formatMoney(n.inputCost)] : null,
    n.costPerKg != null ? ['עלות לק״ג', formatMoney(n.costPerKg)] : null,
    n.expiresAt ? ['תוקף', formatDate(n.expiresAt)] : null,
    isProcess ? ['שויך / נמשך', kg(rep.usedKg)] : null,
    isProcess && rep.wasteKg ? ['פחת', kg(rep.wasteKg)] : null,
    isProcess && rep.remainingKg != null ? ['יתרה', kg(rep.remainingKg)] : null,
    !isProcess ? ['יחידות שיוצרו', totalProducts ? formatDecimal(totalProducts) : '—'] : null,
    !isProcess && n.wasteQty ? ['פחת מוצר', formatDecimal(n.wasteQty)] : null,
  ].filter(Boolean);
  const ownLots = n.supplierLots;
  const inheritedLots = rep.upstreamLots.filter((lot) => lot.runId !== n.runId);
  return `
    <div class="trace-report">
      ${reportHeader(`דוח אצווה ${n.code || ''}`, `${escapeHtml(n.name)} · ${KIND_LABEL[n.kind]}`)}
      <section class="trace-section">
        <dl class="trace-facts">${facts.map(([k, v]) => `<div><dt>${escapeHtml(k)}</dt><dd>${escapeHtml(String(v))}</dd></div>`).join('')}</dl>
        ${n.mixedFrom.length ? `<p class="form-hint">עורבב מ־<span dir="ltr">${n.mixedFrom.map((c) => escapeHtml(c)).join(' + ')}</span></p>` : ''}
      </section>
      ${ingredients?.length ? `
      <section class="trace-section">
        <h4>רכיבים לפי המתכון (לפי המנות שתועדו)</h4>
        <table class="trace-table">
          <thead><tr><th>רכיב</th><th>כמות</th><th>מספרי מנה</th></tr></thead>
          <tbody>${ingredients.map((ing) => {
    const lots = ownLots.filter((l) => l.material && norm(l.material) === norm(ing.name)).map((l) => l.code);
    return `<tr><td>${escapeHtml(ing.name)}</td><td>${escapeHtml(ing.qtyLabel)}</td>
              <td dir="ltr">${lots.length ? lots.map((c) => escapeHtml(c)).join(', ') : '<span class="trace-missing">—</span>'}</td></tr>`;
  }).join('')}</tbody>
        </table>
      </section>` : ''}
      <section class="trace-section">
        <h4>חומרי גלם ומספרי מנה</h4>
        ${lotsTable(ownLots)}
        ${rep.sources.length ? `
          <h4>חומרים בתהליך שנכנסו</h4>
          <ul class="trace-list">${rep.sources.map((s) => `<li>${runLine(s.node)} · ${s.kg == null ? 'הכמות תירשם בסיום' : kg(s.kg)}</li>`).join('')}</ul>` : ''}
        ${inheritedLots.length ? `<h4>מספרי מנה בתוך החומרים בתהליך</h4>${lotsTable(inheritedLots, { showRun: true })}` : ''}
      </section>
      ${planned.some((x) => x.steps?.length) ? `<section class="trace-section"><h4>הוראות הכנה</h4>${prepCardsHTML(planned, { full: true })}</section>` : ''}
      ${n.steps.length ? `
      <section class="trace-section">
        <h4>שלבים</h4>
        <table class="trace-table"><thead><tr><th>שלב</th><th>התחלה</th><th>סיום</th></tr></thead>
          <tbody>${n.steps.map((s) => `<tr><td>${escapeHtml(s.name)}</td><td>${escapeHtml(s.startedAt ? formatDateTime(s.startedAt) : '—')}</td><td>${escapeHtml(s.completedAt ? formatDateTime(s.completedAt) : '—')}</td></tr>`).join('')}</tbody>
        </table>
      </section>` : ''}
      ${isProcess ? `
      <section class="trace-section">
        <h4>לאן הלך</h4>
        ${rep.targets.length
    ? `<ul class="trace-list">${rep.targets.map((t) => `<li>${EDGE_LABEL[t.kind] || ''}: ${runLine(t.node)} · ${t.kg == null ? 'הכמות תירשם בסיום' : kg(t.kg)}</li>`).join('')}</ul>`
    : '<p class="form-hint">עדיין לא שויך לאף אצווה</p>'}
        ${n.waste.length ? `<p class="form-hint">פחת: ${n.waste.map((w) => `${kg(w.kg)}${w.reason ? ` (${escapeHtml(w.reason)})` : ''}`).join(', ')}</p>` : ''}
        <h4>מוצרים מוגמרים שמכילים את האצווה</h4>
        ${productsTable(rep.products)}
      </section>` : `
      <section class="trace-section">
        <h4>מוצרים שיוצרו</h4>
        ${n.products.length ? `<ul class="trace-list">${n.products.map((p) => `<li>${escapeHtml(p.name)} · ${formatDecimal(p.qty)}</li>`).join('')}</ul>` : '<p class="form-hint">לא נרשם ייצור</p>'}
      </section>`}
    </div>`;
}

let cachedGraph = null;

async function graph({ fresh = false } = {}) {
  if (!cachedGraph || fresh) cachedGraph = await loadTraceGraph();
  return cachedGraph;
}

/** חיפוש מלא: מחזיר את תוצאת השרשרת. */
export async function runTraceQuery(query) {
  return traceQuery(await graph({ fresh: true }), query);
}

/** רשימת אצוות אחרונות לגישה מהירה. */
export async function recentTraceNodes(limit = 40) {
  const g = await graph({ fresh: true });
  return [...g.nodes.values()]
    .sort((a, b) => String(b.date).localeCompare(String(a.date)) || b.runId - a.runId)
    .slice(0, limit);
}

/** פותח דוח אצווה בחלון עם הדפסה. */
export async function openBatchReport(runId) {
  try {
    const rep = batchReport(await graph({ fresh: true }), runId);
    if (!rep) { showToast('האצווה לא נמצאה'); return; }
    let ingredients = null;
    const planned = (await db.productionRuns.get(Number(runId)))?.plannedProducts || [];
    if (rep.node.kind === 'product') {
      try {
        const { computeRunMaterialUsage, formatMaterialUsageQty } = await import('../kitchen-db.js?v=821');
        const usage = await computeRunMaterialUsage(runId);
        ingredients = usage.items.map((it) => ({ name: it.name, qtyLabel: formatMaterialUsageQty(it.totalQty, it.unitKind) }));
      } catch { ingredients = null; }
    }
    openModal({
      title: `דוח אצווה ${rep.node.code || ''}`,
      bodyHTML: `<div class="trace-print-scope">${renderBatchReportHTML(rep, { ingredients, planned })}</div>`,
      footerHTML: `
        <button type="button" class="btn btn-primary" id="trace-print-btn">🖨 הדפס / PDF</button>
        <button type="button" class="btn btn-secondary" id="trace-close-btn">סגור</button>`,
      modalClass: 'trace-report-modal',
    });
    const body = document.getElementById('modal-body');
    document.getElementById('trace-print-btn')?.addEventListener('click', () => printReportElement(body.querySelector('.trace-print-scope')));
    document.getElementById('trace-close-btn')?.addEventListener('click', () => closeModal());
    bindBatchReportButtons(body);
  } catch (err) {
    showToast(err.message || 'שגיאה בדוח');
  }
}

/** כפתורי «📄» בתוך אזור — פותחים דוח אצווה. */
export function bindBatchReportButtons(root) {
  root?.querySelectorAll('.trace-batch-report-btn').forEach((btn) => {
    if (btn.dataset.bound) return;
    btn.dataset.bound = '1';
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      openBatchReport(btn.dataset.runId);
    });
  });
}
