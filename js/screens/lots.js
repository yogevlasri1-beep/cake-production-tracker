import {
  escapeHtml, formatDate, formatDateTime, showToast,
} from '../utils.js?v=728';
import { searchLotTrace } from '../lot-trace.js?v=728';
import {
  bindBatchReportButtons, recentTraceNodes, renderTraceQueryHTML, runTraceQuery,
} from './trace-report.js?v=728';
import { printReportElement } from '../report-page-export.js?v=728';

export function lotsMeta() {
  return {
    title: 'מעקב אצוות',
    subtitle: 'עקיבות: מספר מנה של ספק ← חומר בתהליך ← מוצר',
  };
}

function inventoryCard(hit) {
  const delta = Number(hit.delta) || 0;
  const deltaText = `${delta > 0 ? '+' : ''}${delta}${hit.unit ? ` ${hit.unit}` : ''}`;
  return `
    <div class="card lots-card">
      <div class="card-title" style="margin-bottom:4px">${escapeHtml(hit.materialName)}</div>
      <p class="form-hint" style="margin:0">
        ניפוק מלאי · <strong dir="ltr">${escapeHtml(deltaText)}</strong>
        ${hit.packagingBatchNumber ? ` · מנה <span dir="ltr">${escapeHtml(hit.packagingBatchNumber)}</span>` : ''}
        ${hit.runBatchNumber ? ` · אצווה <span dir="ltr">${escapeHtml(hit.runBatchNumber)}</span>` : ''}
      </p>
      ${hit.reason ? `<p class="form-hint">${escapeHtml(hit.reason)}</p>` : ''}
      ${hit.productionRunId ? `
        <div class="accounts-actions">
          <button type="button" class="btn btn-secondary lots-open-run" data-run-id="${hit.productionRunId}">פתח תזרים</button>
        </div>` : ''}
    </div>`;
}

function activeLotCard(hit) {
  const isOpen = hit.status !== 'closed';
  return `
    <div class="card lots-card">
      <div class="accounts-card-head">
        <div>
          <div class="card-title" style="margin-bottom:4px">מנה <span dir="ltr">${escapeHtml(hit.packagingBatchNumber)}</span></div>
          <p class="form-hint" style="margin:0">${escapeHtml(hit.materialName)}${hit.supplierName ? ` · ${escapeHtml(hit.supplierName)}` : ''}</p>
          <p class="form-hint" style="margin:4px 0 0">נותרו: <strong>${escapeHtml(String(hit.qtyOnHand ?? ''))}</strong>${hit.unit ? ` ${escapeHtml(hit.unit)}` : ''}
            · ${isOpen ? 'פעילה במחסן' : 'סגורה'} · התקבלה ${escapeHtml(formatDateTime(hit.receivedAt))}</p>
        </div>
        ${isOpen ? `<button type="button" class="btn btn-secondary lots-close-lot" data-lot-id="${hit.lotId}">סגור מנה</button>` : ''}
      </div>
    </div>`;
}

async function runSearch(container, query) {
  const resultsEl = container.querySelector('#lots-results');
  if (!resultsEl) return;
  if (!String(query || '').trim()) {
    resultsEl.innerHTML = '';
    return;
  }
  resultsEl.innerHTML = `<div class="card"><p class="form-hint">מחפש...</p></div>`;
  try {
    const [trace, result] = await Promise.all([runTraceQuery(query), searchLotTrace(query)]);
    const invHits = result.inventoryHits || [];
    const activeLotHits = result.activeLotHits || [];
    const hasTrace = trace.lots.length || trace.runs.length;
    if (!hasTrace && !invHits.length && !activeLotHits.length) {
      resultsEl.innerHTML = `
        <div class="card">
          <div class="card-title">לא נמצאו תוצאות</div>
          <p class="form-hint">אין אצווה או מספר מנה שתואמים ל«${escapeHtml(trace.query)}». ודא שנרשם מספר אצווה בתזרים או מספר מנה על חומר גלם.</p>
        </div>`;
      return;
    }
    resultsEl.innerHTML = `
      ${hasTrace ? `
        <div class="card trace-print-scope">
          <div class="accounts-card-head">
            <p class="form-hint" style="margin:0">
              <strong>${trace.lots.length}</strong> מספרי מנה ·
              <strong>${trace.runs.length}</strong> אצוות
              עבור «${escapeHtml(trace.query)}»
            </p>
            <button type="button" class="btn btn-primary btn-sm" id="trace-print-query">🖨 הדפס / PDF</button>
          </div>
          ${renderTraceQueryHTML(trace)}
        </div>` : ''}
      ${activeLotHits.length ? `<h3 class="accounts-section-title">מנות במחסן</h3>${activeLotHits.map(activeLotCard).join('')}` : ''}
      ${invHits.length ? `<h3 class="accounts-section-title">תנועות מלאי מקושרות</h3>${invHits.map(inventoryCard).join('')}` : ''}
    `;
    resultsEl.querySelector('#trace-print-query')?.addEventListener('click', () => {
      printReportElement(resultsEl.querySelector('.trace-print-scope .trace-report')?.parentElement);
    });
    bindBatchReportButtons(resultsEl);
    bindResultActions(container, resultsEl);
  } catch (err) {
    resultsEl.innerHTML = `
      <div class="card" style="border:2px solid var(--danger)">
        <div class="card-title">שגיאה בחיפוש</div>
        <p>${escapeHtml(err.message || err)}</p>
      </div>`;
  }
}

function recentNodeItemHTML(n) {
  return `
          <li>
            <div>
              <strong>${n.code ? `<span dir="ltr">${escapeHtml(n.code)}</span>` : `#${n.runId}`}</strong>
              · ${escapeHtml(n.name)} · ${escapeHtml(formatDate(n.date))}
              ${n.supplierLots.length ? `<span class="trace-chip trace-chip--ok">${n.supplierLots.length} מנות ספק</span>` : '<span class="trace-chip trace-chip--warn">בלי מספרי מנה</span>'}
              ${n.kind === 'product' && n.in.length ? '<span class="trace-chip">עם חומר בתהליך</span>' : ''}
            </div>
            <div class="trace-recent-actions">
              <button type="button" class="btn btn-secondary btn-sm trace-batch-report-btn" data-run-id="${n.runId}">📄 דוח</button>
              ${n.code ? `<button type="button" class="btn btn-secondary btn-sm lots-search-batch" data-batch="${escapeHtml(n.code)}">🔎</button>` : ''}
            </div>
          </li>`;
}

function recentGroupCardHTML(title, hint, nodes, emptyText) {
  return `
      <div class="card">
        <div class="card-title">${title}</div>
        <p class="form-hint">${hint}</p>
        ${nodes.length ? `<ul class="trace-recent-list">${nodes.map(recentNodeItemHTML).join('')}</ul>` : `<p class="form-hint">${emptyText}</p>`}
      </div>`;
}

async function renderRecent(container) {
  const el = container.querySelector('#lots-recent');
  if (!el) return;
  try {
    const all = await recentTraceNodes(400);
    const products = all.filter((n) => n.kind !== 'process').slice(0, 25);
    const materials = all.filter((n) => n.kind === 'process').slice(0, 25);
    el.innerHTML = `
      ${recentGroupCardHTML('⚡ אצוות מוצר אחרונות', 'לחיצה על 📄 פותחת דוח אצווה מלא להדפסה. 🔎 מציג את כל השרשרת.', products, 'אין אצוות מוצר')}
      ${recentGroupCardHTML('🥣 אצוות חומר בתהליך אחרונות', 'בישולים, בצקים ומילויים — ולאן כל אצווה הלכה.', materials, 'אין אצוות חומר בתהליך')}`;
    bindBatchReportButtons(el);
    el.querySelectorAll('.lots-search-batch').forEach((btn) => btn.addEventListener('click', () => {
      const input = container.querySelector('#lots-query');
      if (input) input.value = btn.dataset.batch || '';
      container.dataset.lotsQuery = btn.dataset.batch || '';
      runSearch(container, btn.dataset.batch || '');
      container.querySelector('#lots-results')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }));
  } catch (err) {
    el.innerHTML = `<div class="card"><p class="form-hint">${escapeHtml(err.message || err)}</p></div>`;
  }
}

function bindResultActions(container, resultsEl) {
  resultsEl.querySelectorAll('.lots-open-run').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const runId = btn.dataset.runId;
      const main = document.getElementById('main-content');
      if (main) {
        main.dataset.view = 'run';
        main.dataset.runId = String(runId);
      }
      try {
        const { navigateToWorkspace } = await import('../app.js?v=728');
        await navigateToWorkspace('production', 'process');
      } catch (err) {
        showToast(err.message || 'לא ניתן לפתוח תזרים');
      }
    });
  });
  resultsEl.querySelectorAll('.lots-close-lot').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        const { finishStockLot } = await import('../inventory-db.js?v=728');
        await finishStockLot(btn.dataset.lotId);
        showToast('המנה נסגרה וירדה מהמלאי ✓');
        const input = container.querySelector('#lots-query');
        runSearch(container, input?.value || '');
      } catch (err) {
        showToast(err.message || 'שגיאה');
      }
    });
  });
  resultsEl.querySelectorAll('.lots-search-batch').forEach((btn) => {
    btn.addEventListener('click', () => {
      const input = container.querySelector('#lots-query');
      if (input) input.value = btn.dataset.batch || '';
      runSearch(container, btn.dataset.batch || '');
    });
  });
}

export async function renderLots(container) {
  const previous = container.dataset.lotsQuery || '';
  container.innerHTML = `
    <div class="card">
      <div class="card-title">עקיבות — דוח לריקול או לביקורת</div>
      <p class="form-hint">מקלידים <strong>מספר מנה מאריזה של ספק</strong> → רואים לאן הוא נכנס: חומרים בתהליך, אצוות ומוצרים.<br>
        מקלידים <strong>מספר אצווה</strong> (למשל 56 או P-26335-01) → רואים ממה היא עשויה ולאן הלכה.</p>
      <form id="lots-search-form" class="lots-search-form">
        <div class="form-group" style="margin-bottom:10px">
          <label for="lots-query">מספר מנה / מספר אצווה</label>
          <input type="search" id="lots-query" value="${escapeHtml(previous)}" placeholder="לדוגמה 56 או LOT-123" autocomplete="off" dir="ltr">
        </div>
        <button type="submit" class="btn btn-primary">חפש</button>
      </form>
    </div>
    <div id="mock-recall-card"></div>
    <div id="lots-results"></div>
    <div id="lots-recent"></div>
  `;
  const paintRecall = async () => {
    const host = container.querySelector('#mock-recall-card');
    if (!host) return;
    try {
      const ui = await import('./mock-recall-ui.js?v=728');
      host.innerHTML = await ui.renderMockRecallHistoryHTML();
      host.querySelector('#mock-recall-start')?.addEventListener('click', () => ui.openMockRecall({ onSaved: paintRecall }));
    } catch (err) {
      host.innerHTML = '';
      console.warn('mock recall', err);
    }
  };
  paintRecall();

  container.querySelector('#lots-search-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const q = container.querySelector('#lots-query')?.value || '';
    container.dataset.lotsQuery = q;
    runSearch(container, q);
  });

  if (previous) await runSearch(container, previous);
  await renderRecent(container);
}
