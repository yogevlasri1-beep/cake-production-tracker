/**
 * מסך ריקול מדומה: בוחרים מנה של ספק, מקבלים דוח מוכן להדפסה, ושומרים את התרגיל עם הזמן שלקח.
 */
import { openModal, closeModal } from '../modal.js?v=770';
import { escapeHtml, escapeAttr, showToast, formatDate, formatDateTime, formatDecimal } from '../utils.js?v=770';
import { db } from '../db.js?v=770';
import { loadTraceGraph } from '../lot-trace.js?v=770';
import { printReportElement } from '../report-page-export.js?v=770';
import { renderTraceQueryHTML, bindBatchReportButtons } from './trace-report.js?v=770';
import {
  listKnownLots, runMockRecall, traceRecallLot, saveMockRecallDrill, listMockRecallDrills,
} from '../mock-recall.js?v=770';

function kgText(v) {
  return v == null ? '—' : `${formatDecimal(v)} ק״ג`;
}

function summaryHTML(s) {
  const pct = s.accountedPct;
  const pctClass = pct == null ? '' : (pct >= 95 && pct <= 105 ? 'recall-ok' : 'recall-warn');
  return `
    <div class="trace-report recall-report">
      <div class="trace-report-head">
        <div class="trace-report-title">ריקול מדומה — מנה <bdi>${escapeHtml(s.lotCode)}</bdi></div>
        <div class="trace-report-sub">${escapeHtml(s.material || 'חומר לא ידוע')}${s.supplier ? ` · ${escapeHtml(s.supplier)}` : ''}</div>
        <div class="trace-report-stamp">הופק ${escapeHtml(formatDateTime(new Date().toISOString()))}${s.minutes != null ? ` · זמן איתור: ${formatDecimal(s.minutes)} דק׳` : ''}</div>
      </div>
      <div class="recall-kpis">
        <div><span>אצוות מושפעות</span><strong>${s.runCount}</strong></div>
        <div><span>מוצרים</span><strong>${s.products.length}</strong></div>
        <div><span>התקבל</span><strong>${kgText(s.receivedKg)}</strong></div>
        <div><span>נכנס לייצור</span><strong>${kgText(s.usedKg)}</strong></div>
        <div><span>עדיין במחסן</span><strong>${kgText(s.onHandKg)}</strong></div>
        <div class="${pctClass}"><span>מאותר</span><strong>${pct == null ? '—' : `${pct}%`}</strong></div>
      </div>
      ${pct == null ? '<p class="form-hint">אין קליטה למחסן של המנה הזו — אי אפשר לחשב כמה מאותר. מקלטים מחשבונית או מ«סריקת מדבקות».</p>'
    : (pct < 95 ? '<p class="form-hint recall-warn">חלק מהכמות לא מאותר: כנראה לא נרשמה כמות בתזרים, או שהמלאי לא נספר.</p>' : '')}
      ${s.onHandKg ? `<p class="form-hint"><strong>פעולה בריקול אמיתי:</strong> להפריד ולסמן ${kgText(s.onHandKg)} שנמצאים במחסן.</p>` : ''}
      ${s.receipts.length ? `
      <h4>קבלה למחסן</h4>
      <table class="trace-table">
        <thead><tr><th>התקבל</th><th>כמות</th><th>נשאר</th><th>תוקף</th><th>חשבונית</th></tr></thead>
        <tbody>${s.receipts.map((r) => `
          <tr><td>${escapeHtml(formatDate(String(r.receivedAt || '').slice(0, 10)))}</td>
          <td>${formatDecimal(r.qtyReceived)} ${escapeHtml(r.unit)}</td>
          <td>${r.status === 'closed' ? 'נגמר' : `${formatDecimal(r.qtyOnHand)} ${escapeHtml(r.unit)}`}</td>
          <td>${r.expiresAt ? escapeHtml(formatDate(r.expiresAt)) : '—'}</td>
          <td>${escapeHtml(r.invoiceNumber || '—')}</td></tr>`).join('')}
        </tbody>
      </table>` : ''}
    </div>`;
}

/** @param {{ onSaved?: Function }} opts */
export async function openMockRecall({ onSaved } = {}) {
  const startedAt = new Date().toISOString();
  const [graph, activeLots, mats] = await Promise.all([
    loadTraceGraph(), db.activeLots.toArray(), db.rawMaterials.toArray(),
  ]);
  const graphLots = [...graph.nodes.values()].flatMap((n) => n.supplierLots || []);
  const known = listKnownLots({
    activeLots, graphLots, materialNames: new Map(mats.map((m) => [Number(m.id), m.name])),
  });

  openModal({
    title: '🧪 ריקול מדומה',
    modalClass: 'trace-report-modal',
    bodyHTML: '<div id="recall-body"></div>',
    footerHTML: '<div id="recall-footer" class="recall-footer"><button type="button" class="btn btn-secondary" id="recall-close">סגור</button></div>',
  });
  const body = document.getElementById('recall-body');
  const footer = document.getElementById('recall-footer');
  const close = () => closeModal();
  footer.querySelector('#recall-close')?.addEventListener('click', close);

  const paintPick = () => {
    body.innerHTML = `
      <p class="form-hint">התרגיל התחיל ${escapeHtml(formatDateTime(startedAt))}. בחר מספר מנה של ספק — כאילו הספק הודיע שהיא בעייתית. השעון רץ עד שהדוח מוכן.</p>
      <div class="form-group">
        <input type="search" id="recall-q" placeholder="מספר מנה / שם חומר" dir="auto" autocomplete="off">
      </div>
      <div class="recall-lot-list">
        ${known.length ? known.map((l) => `
          <button type="button" class="recall-lot" data-code="${escapeAttr(l.code)}" data-material="${escapeAttr(l.material || '')}" data-search="${escapeAttr(`${l.code} ${l.material} ${l.supplier}`.toLocaleLowerCase('he'))}">
            <strong><bdi>${escapeHtml(l.code)}</bdi></strong>
            <span class="form-hint">${escapeHtml(l.material || '—')}${l.supplier ? ` · ${escapeHtml(l.supplier)}` : ''} · ${escapeHtml(l.source)}</span>
          </button>`).join('') : '<p class="form-hint">עדיין לא נרשמו מספרי מנה. אפשר להקליד מספר ולחפש.</p>'}
      </div>
      <button type="button" class="btn btn-primary" id="recall-go" style="width:100%;margin-top:8px">הפק דוח למספר שהוקלד</button>`;
    const q = body.querySelector('#recall-q');
    q?.addEventListener('input', () => {
      const v = String(q.value || '').trim().toLocaleLowerCase('he');
      body.querySelectorAll('.recall-lot').forEach((b) => { b.hidden = !!v && !b.dataset.search.includes(v); });
    });
    body.querySelectorAll('.recall-lot').forEach((b) => b.addEventListener('click', () => runFor(b.dataset.code, b.dataset.material)));
    body.querySelector('#recall-go')?.addEventListener('click', () => {
      const v = String(q?.value || '').trim();
      if (!v) { showToast('הקלד מספר מנה'); return; }
      runFor(v);
    });
  };

  async function runFor(code, material = '') {
    body.innerHTML = '<p class="form-hint" style="text-align:center;padding:20px 0">מאתר...</p>';
    try {
      const summary = await runMockRecall(code, { startedAt, material });
      const full = traceRecallLot(await loadTraceGraph(), code, material);
      const details = full.lots.length || full.runs.length ? renderTraceQueryHTML(full) : '<p class="form-hint">המנה לא נמצאה באף תזרים.</p>';
      body.innerHTML = `
        <div class="trace-print-scope">${summaryHTML(summary)}${details}</div>
        <div class="form-group" style="margin-top:10px">
          <label for="recall-note">הערות לתרגיל (מה עבד, מה חסר)</label>
          <textarea id="recall-note" rows="2"></textarea>
        </div>`;
      bindBatchReportButtons(body);
      footer.innerHTML = `
        <button type="button" class="btn btn-primary" id="recall-save">✓ סיים ושמור תרגיל</button>
        <button type="button" class="btn btn-secondary" id="recall-print">🖨 הדפס / PDF</button>
        <button type="button" class="btn btn-secondary" id="recall-back">מנה אחרת</button>`;
      footer.querySelector('#recall-print')?.addEventListener('click', () => printReportElement(body.querySelector('.trace-print-scope')));
      footer.querySelector('#recall-back')?.addEventListener('click', () => {
        footer.innerHTML = '<button type="button" class="btn btn-secondary" id="recall-close">סגור</button>';
        footer.querySelector('#recall-close')?.addEventListener('click', close);
        paintPick();
      });
      footer.querySelector('#recall-save')?.addEventListener('click', async (e) => {
        if (e.currentTarget.disabled) return;
        e.currentTarget.disabled = true;
        try {
          let userName = '';
          try { userName = (await import('../auth.js?v=770')).getCurrentUserDisplayName?.() || ''; } catch { /* ignore */ }
          await saveMockRecallDrill(summary, { note: body.querySelector('#recall-note')?.value || '', userName });
          showToast(`התרגיל נשמר · ${summary.minutes != null ? `${formatDecimal(summary.minutes)} דק׳` : ''}`);
          close();
          onSaved?.();
        } catch (err) {
          e.currentTarget.disabled = false;
          showToast(err.message || 'שמירה נכשלה');
        }
      });
    } catch (err) {
      showToast(err.message || 'האיתור נכשל');
      paintPick();
    }
  }

  paintPick();
}

/** היסטוריית תרגילים — לכרטיס במסך העקיבות */
export async function renderMockRecallHistoryHTML() {
  const rows = await listMockRecallDrills();
  return `
    <div class="card">
      <div class="card-title">🧪 ריקול מדומה</div>
      <p class="form-hint">תרגיל: בוחרים מנה של ספק ובודקים כמה מהר מאתרים את כל האצוות והמוצרים, וכמה מהכמות מאותר. מומלץ פעם ברבעון ולשמור לביקורת.</p>
      <button type="button" class="btn btn-primary" id="mock-recall-start" style="width:100%">התחל תרגיל</button>
      ${rows.length ? `
      <table class="trace-table" style="margin-top:10px">
        <thead><tr><th>תאריך</th><th>מנה</th><th>אצוות</th><th>מאותר</th><th>זמן</th></tr></thead>
        <tbody>${rows.slice(0, 10).map((r) => `
          <tr title="${escapeAttr(r.note || '')}"><td>${escapeHtml(formatDate(String(r.at).slice(0, 10)))}</td>
          <td><span dir="ltr">${escapeHtml(r.lotCode)}</span> ${escapeHtml(r.material || '')}</td>
          <td>${r.runCount}</td><td>${r.accountedPct == null ? '—' : `${r.accountedPct}%`}</td>
          <td>${r.minutes != null ? `${formatDecimal(r.minutes)} דק׳` : '—'}</td></tr>`).join('')}
        </tbody>
      </table>` : '<p class="form-hint" style="margin-top:8px">עוד לא בוצע תרגיל.</p>'}
    </div>`;
}
