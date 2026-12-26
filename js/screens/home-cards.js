/**
 * כרטיסי עמדת בית: תזרימים פתוחים (מוצרים, ומתחת חומרים), תוקף (חומרי מחסן + חומרים בתהליך), וכפתור «סיימתי».
 * כלל: בכל שורה מופיע מספר אצווה / lot, ואם אין — מק״ט או מספר חשבונית.
 */
import { escapeHtml, formatDecimal, showToast } from '../utils.js?v=803';
import { isProcessRun, processRemainingKg } from '../process-materials-math.js?v=803';
import { lookIcon } from '../look.js?v=803';
import { openModal, closeModal } from '../modal.js?v=803';

const dots = (iso) => {
  const m = String(iso || '').match(/^\d{4}-(\d{2})-(\d{2})/);
  return m ? `${Number(m[2])}.${Number(m[1])}` : '';
};
const ltr = (text) => `<bdi dir="ltr">${escapeHtml(String(text))}</bdi>`;

export function runCode(run) {
  return String(run?.processBatchCode || run?.batchNumber || '').trim();
}

/** התזרימים הפתוחים בשתי רשימות, הישן למעלה. חומר שנוצל עד הסוף או נסגר לא מופיע. */
export function groupOpenRuns(activeRuns) {
  const day = (run) => String(run.date || run.startedAt || '').slice(0, 10);
  const oldestFirst = (x, y) => day(x).localeCompare(day(y)) || runCode(x).localeCompare(runCode(y), 'en', { numeric: true });
  const runs = activeRuns || [];
  return {
    products: runs.filter((run) => !isProcessRun(run)).sort(oldestFirst),
    materials: runs.filter((run) => {
      if (!isProcessRun(run) || run.closedManually) return false;
      const remaining = processRemainingKg(run);
      return remaining == null || remaining > 0;
    }).sort(oldestFirst),
  };
}

/** שורה אחת: שם התזרים ומספר האצווה (בחירת יוגב 21.12). השלב והמשקל — בכניסה לאצווה. */
function openRunRow(run, title) {
  const code = runCode(run);
  return `
    <li class="home-row home-run-row" data-run-id="${run.id}" data-run-date="${escapeHtml(run.date || '')}" role="button" tabindex="0">
      <span class="home-row-main home-run-line">
        <span class="home-row-name">${escapeHtml(title)}</span>
        <span class="home-row-sub">${code ? ltr(code) : 'בלי מספר אצווה'}</span>
      </span>
      <span class="home-row-side">מ-${dots(run.date || run.startedAt)}</span>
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

/** שתי רשימות פתוחות: מוצרים למעלה, חומרים למטה. בלי סימון של «פתוח יותר מדי זמן» (בקשת יוגב 25.12) */
export function openBatchesCardHTML({ products, materials }, { titleOf }) {
  const card = (title, runs) => (runs.length ? `
    <div class="card home-open-batches">
      <div class="home-card-head"><h3>${title} (${runs.length})</h3></div>
      <ul class="home-rows">${runs.map((run) => openRunRow(run, titleOf(run))).join('')}</ul>
    </div>` : '');
  return card(`${lookIcon('route', '⚡')} תזרימי מוצר פתוחים`, products) + card(`${lookIcon('bowl', '🥣')} תזרימי חומרים פתוחים`, materials);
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
      <div class="home-card-head"><h3>${lookIcon('calendar', '🗓')} תוקף קרוב או שעבר (${rows.length})</h3></div>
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
  const { db } = await import('../db.js?v=803');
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
      const { finishStockLot } = await import('../inventory-db.js?v=803');
      const res = await finishStockLot(lot.id, { outcome: btn.dataset.outcome });
      closeModal();
      showToast(`${material?.name || 'החומר'}: ירדו ${formatDecimal(res.qty)} ${lot.unit || ''} מהמלאי ✓`);
      import('../backup-service.js?v=803').then((m) => m.requestAutoBackupNow()).catch(() => {});
      onDone?.();
    } catch (err) {
      buttons.forEach((b) => { b.disabled = false; });
      showToast(err.message || 'השמירה נכשלה');
    }
  }));
}
