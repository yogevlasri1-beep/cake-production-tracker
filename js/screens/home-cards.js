/**
 * כרטיסי עמדת בית: אצוות פתוחות (כרטיס אחד), תוקף (חומרי מחסן + חומרים בתהליך), וכפתור «סיימתי».
 * כלל: בכל שורה מופיע מספר אצווה / lot, ואם אין — מק״ט או מספר חשבונית.
 */
import { escapeHtml, formatDecimal, showToast } from '../utils.js?v=716';
import { findStaleOpenRuns, shownSteps } from '../calc.js?v=716';
import { isProcessRun, processRemainingKg } from '../process-materials-math.js?v=716';
import { openModal, closeModal } from '../modal.js?v=716';

const dots = (iso) => {
  const m = String(iso || '').match(/^\d{4}-(\d{2})-(\d{2})/);
  return m ? `${Number(m[2])}.${Number(m[1])}` : '';
};
const ltr = (text) => `<bdi dir="ltr">${escapeHtml(String(text))}</bdi>`;

export function runCode(run) {
  return String(run?.processBatchCode || run?.batchNumber || '').trim();
}

/** כל אצווה פתוחה מופיעה פעם אחת בלבד: דורשת טיפול / מוצר בעבודה / חומר בתהליך. */
export function groupOpenRuns(activeRuns, days, nowMs = Date.now()) {
  const stale = findStaleOpenRuns(activeRuns, nowMs, days?.productDays, days?.processDays);
  const staleIds = new Set(stale.map((x) => Number(x.run.id)));
  const rest = (activeRuns || []).filter((run) => !staleIds.has(Number(run.id)));
  const products = rest.filter((run) => !isProcessRun(run));
  const materials = rest.filter((run) => {
    if (!isProcessRun(run) || run.closedManually) return false;
    const remaining = processRemainingKg(run);
    return remaining == null || remaining > 0;
  });
  return { stale, products, materials, total: stale.length + products.length + materials.length };
}

function stepText(run, { withNext = true } = {}) {
  const steps = shownSteps(run.steps);
  if (!steps.length) return '';
  const active = steps.findIndex((s) => s.status === 'active');
  const waiting = steps.findIndex((s) => s.status !== 'completed');
  const idx = active >= 0 ? active : (waiting >= 0 ? waiting : steps.length - 1);
  const next = withNext && steps.slice(idx + 1).find((s) => s.status !== 'completed');
  return `שלב ${idx + 1}/${steps.length}: ${steps[idx]?.stepName || ''}${next ? ` · הבא: ${next.stepName}` : ''}`;
}

function openRunRow(run, { title, days = null }) {
  const isProcess = isProcessRun(run);
  const remaining = isProcess ? processRemainingKg(run) : null;
  const state = isProcess
    ? (remaining == null ? 'בעבודה · עוד לא נשקל' : `מוכן · נשאר ${formatDecimal(remaining)} ק״ג`)
    : stepText(run, { withNext: days == null });
  const code = runCode(run);
  return `
    <li class="home-row home-run-row" data-run-id="${run.id}" data-run-date="${escapeHtml(run.date || '')}" role="button" tabindex="0">
      <span class="home-row-main">
        <span class="home-row-name">${escapeHtml(title)}</span>
        <span class="home-row-sub">אצווה ${code ? ltr(code) : '—'}${state ? ` · ${escapeHtml(state)}` : ''}</span>
      </span>
      ${days != null ? `<span class="home-tag">${days} ימים</span>` : `<span class="home-row-side">מ-${dots(run.date || run.startedAt)}</span>`}
      ${days != null && !isProcess ? `<button type="button" class="btn btn-primary btn-sm home-stale-finish" data-run-id="${run.id}">✓ סיים</button>` : ''}
      <span class="home-row-go" aria-hidden="true">‹</span>
    </li>`;
}

/** קטע מתקפל שזוכר אם נפתח (גם אחרי רענון מהענן) */
export function homeFold(key, openKeys, summaryHTML, bodyHTML, className = '') {
  return `
    <details class="home-fold ${className}" data-fold="${escapeHtml(key)}"${openKeys.has(key) ? ' open' : ''}>
      <summary>${summaryHTML}</summary>
      ${bodyHTML}
    </details>`;
}

export function openBatchesCardHTML(groups, { titleOf, openKeys }) {
  if (!groups.total) return '';
  const list = (runs) => `<ul class="home-rows">${runs.map((run) => openRunRow(run, { title: titleOf(run) })).join('')}</ul>`;
  return `
    <div class="card home-open-batches">
      <div class="home-card-head">
        <h3>⏳ אצוות פתוחות (${groups.total})</h3>
        <button type="button" class="btn btn-secondary btn-sm btn-icon" id="home-stale-days-edit" title="אחרי כמה ימים להתריע" aria-label="אחרי כמה ימים להתריע">⚙️</button>
      </div>
      ${groups.stale.length ? `
      <div class="home-group-label">לטיפול — פתוחות יותר מדי זמן (${groups.stale.length})</div>
      <ul class="home-rows">${groups.stale.map((x) => openRunRow(x.run, { title: titleOf(x.run), days: x.days })).join('')}</ul>` : ''}
      ${groups.products.length ? homeFold('open-products', openKeys, `⚡ תזרימי מוצר בעבודה (${groups.products.length})`, list(groups.products)) : ''}
      ${groups.materials.length ? homeFold('open-materials', openKeys, `🥣 חומרים בתהליך (${groups.materials.length})`, list(groups.materials)) : ''}
    </div>`;
}

export function daysLeftText(days) {
  if (days === 0) return 'עד היום';
  if (days === -1) return 'פג אתמול';
  if (days < 0) return `פג לפני ${-days} ימים`;
  if (days === 1) return 'עד מחר';
  return `עוד ${days} ימים`;
}

/** מה לרשום בשורה של חומר במחסן: lot, ואם אין — חשבונית, ואם אין — מק״ט. */
export function stockLotIdText(lot, material) {
  if (lot?.packagingBatchNumber) return { label: 'lot', value: lot.packagingBatchNumber };
  if (lot?.invoiceNumber) return { label: 'חשבונית', value: lot.invoiceNumber };
  if (material?.sku) return { label: 'מק״ט', value: material.sku };
  return null;
}

const dayNumber = (iso) => Math.floor(Date.parse(`${String(iso).slice(0, 10)}T00:00:00Z`) / 86400000);

/** כרטיס אחד לכל מה שתוקפו עבר או מתקרב: מחסן + חומרים בתהליך, לפי סדר דחיפות. */
export function expiryCardHTML({ stock = [], process = [], materialsById = new Map(), today, canFinish, openKeys }) {
  const rows = [
    ...stock.map((h) => ({ days: h.daysLeft, html: stockExpiryRow(h, materialsById.get(Number(h.lot.rawMaterialId)), canFinish) })),
    ...process.map((n) => ({ days: dayNumber(n.expiresAt) - dayNumber(today), html: processExpiryRow(n, dayNumber(n.expiresAt) - dayNumber(today)) })),
  ].sort((a, b) => a.days - b.days);
  if (!rows.length) return '';
  const first = rows.slice(0, 4);
  const rest = rows.slice(4);
  return `
    <div class="card home-expiry-card${rows[0].days < 0 ? ' has-expired' : ''}">
      <div class="home-card-head"><h3>🗓 תוקף קרוב או שעבר (${rows.length})</h3></div>
      <ul class="home-rows">${first.map((r) => r.html).join('')}</ul>
      ${rest.length ? homeFold('expiry-rest', openKeys, `ועוד ${rest.length}`, `<ul class="home-rows">${rest.map((r) => r.html).join('')}</ul>`) : ''}
    </div>`;
}

function dayTag(days) {
  return `<span class="home-tag${days < 0 ? ' is-expired' : ''}">${daysLeftText(days)}</span>`;
}

function stockExpiryRow({ lot, daysLeft }, material, canFinish) {
  const id = stockLotIdText(lot, material);
  return `
    <li class="home-row">
      <span class="home-row-main">
        <span class="home-row-name">${escapeHtml(material?.name || 'חומר')}</span>
        <span class="home-row-sub">${id ? `${id.label} ${ltr(id.value)} · ` : ''}${formatDecimal(lot.qtyOnHand)} ${escapeHtml(lot.unit || '')}</span>
      </span>
      ${dayTag(daysLeft)}
      ${canFinish ? `<button type="button" class="btn btn-secondary btn-sm home-lot-finish" data-lot-id="${lot.id}">✓ סיימתי</button>` : ''}
    </li>`;
}

function processExpiryRow(notice, days) {
  return `
    <li class="home-row home-run-row" data-run-id="${notice.runId}" role="button" tabindex="0">
      <span class="home-row-main">
        <span class="home-row-name">${escapeHtml(notice.name)}</span>
        <span class="home-row-sub">אצווה ${ltr(notice.code || '—')}${notice.remainingKg != null ? ` · נשאר ${formatDecimal(notice.remainingKg)} ק״ג` : ''} · חומר בתהליך</span>
      </span>
      ${dayTag(days)}
      <span class="home-row-go" aria-hidden="true">‹</span>
    </li>`;
}

/** «סיימתי חומר גלם»: השתמשנו / נזרק → יורד מהמלאי ונעלם מההתראה. */
export async function openFinishLotDialog(lotId, { onDone } = {}) {
  const { db } = await import('../db.js?v=716');
  const lot = await db.activeLots.get(Number(lotId));
  if (!lot || lot.status === 'closed') {
    showToast('המנה כבר נסגרה');
    onDone?.();
    return;
  }
  const material = await db.rawMaterials.get(Number(lot.rawMaterialId));
  const id = stockLotIdText(lot, material);
  openModal({
    title: `סיימתי — ${material?.name || 'חומר גלם'}`,
    bodyHTML: `
      <p class="home-finish-qty">יירדו מהמלאי <strong>${formatDecimal(lot.qtyOnHand)} ${escapeHtml(lot.unit || '')}</strong></p>
      <p class="form-hint">${[
        id ? `${id.label} ${ltr(id.value)}` : '',
        lot.receivedAt ? `התקבל ${dots(lot.receivedAt)}` : '',
        lot.expiresAt ? `תוקף ${dots(lot.expiresAt)}` : '',
      ].filter(Boolean).join(' · ')}</p>
      <p>מה קרה עם החומר?</p>`,
    footerHTML: `
      <button type="button" class="btn btn-primary home-finish-lot" data-outcome="used">✓ השתמשנו</button>
      <button type="button" class="btn btn-danger home-finish-lot" data-outcome="waste">🗑 נזרק</button>
      <button type="button" class="btn btn-secondary" id="home-finish-cancel">ביטול</button>`,
  });
  document.getElementById('home-finish-cancel')?.addEventListener('click', () => closeModal());
  const buttons = [...document.querySelectorAll('.home-finish-lot')];
  buttons.forEach((btn) => btn.addEventListener('click', async () => {
    if (btn.disabled) return;
    buttons.forEach((b) => { b.disabled = true; });
    try {
      const { finishStockLot } = await import('../inventory-db.js?v=716');
      const res = await finishStockLot(lot.id, { outcome: btn.dataset.outcome });
      closeModal();
      showToast(`${material?.name || 'החומר'}: ירדו ${formatDecimal(res.qty)} ${lot.unit || ''} מהמלאי ✓`);
      import('../backup-service.js?v=716').then((m) => m.requestAutoBackupNow()).catch(() => {});
      onDone?.();
    } catch (err) {
      buttons.forEach((b) => { b.disabled = false; });
      showToast(err.message || 'השמירה נכשלה');
    }
  }));
}
