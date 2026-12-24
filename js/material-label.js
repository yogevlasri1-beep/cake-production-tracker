/**
 * מדבקת חומר גלם 100×80: כשמעבירים חומר מאריזה גדולה לכלים קטנים.
 * הדפסה בלבד — לא משנה מלאי ולא רושמת כלום. ה-QR = מספר המנה, כך שכפתור 📷 בשדה המנה ממלא אותו.
 */
import { escapeHtml, escapeAttr, formatDecimal, showToast, stockLotRef } from './utils.js?v=785';
import { labelDate } from './batch-label.js?v=785';
import { materialPageUrl } from './lot-link.js?v=785';

export const MAX_MATERIAL_LABELS = 30;

const text = (v) => String(v ?? '').trim();
const key = (v) => text(v).toLocaleLowerCase('he').replace(/\s+/g, ' ');

/** מדבקות להדפסה. פרט שלא רשום — לא מודפס. */
export function buildMaterialLabels({
  material = {}, lot = {}, allergens = '', count = 1, qtyEach = null, openedAt = '', pageUrl = '',
} = {}) {
  const n = Math.min(MAX_MATERIAL_LABELS, Math.max(1, Math.floor(Number(count)) || 1));
  const code = text(lot.packagingBatchNumber);
  // אין מספר מנה — המנה נקראת לפי התוקף, גם בברקוד
  const ref = stockLotRef(lot);
  const invoice = text(lot.invoiceNumber);
  const sku = text(material.sku);
  const supplier = text(lot.supplierName);
  const barcode = text(material.barcode);
  const each = Number(qtyEach);
  const lines = [
    lot.receivedAt && ['received', `התקבל: ${labelDate(lot.receivedAt)}`],
    openedAt && ['opened', `נפתח: ${labelDate(openedAt)}`],
    each > 0 && ['qty', `במיכל: ${formatDecimal(each)} ${text(lot.unit || material.unit)}`.trim()],
  ].filter(Boolean);
  const base = {
    kind: 'material',
    title: text(material.name) || 'חומר גלם',
    subtitle: [sku && `מק״ט ${sku}`, supplier].filter(Boolean).join(' · '),
    expiry: labelDate(lot.expiresAt),
    lines,
    allergens: text(allergens),
    batch: code ? `LOT ${code}` : ref || (invoice ? `חשבונית ${invoice}` : 'ללא מספר מנה'),
    footer: [ref && invoice && `חשבונית ${invoice}`, barcode && `ברקוד ${barcode}`].filter(Boolean).join(' · '),
    url: (ref && pageUrl) || ref,
  };
  return Array.from({ length: n }, (_, i) => ({ ...base, counter: n > 1 ? `${i + 1} מתוך ${n}` : '' }));
}

/** גודל ריבוע ב-QR כך שייכנס למקום שלו במדבקה, במספר שלם של נקודות */
function qrCell(code) {
  const bytes = new TextEncoder().encode(code).length;
  return [[14, 8], [26, 7], [42, 6], [84, 5]].find(([max]) => bytes <= max)?.[1] || 4;
}

/**
 * איזו מנה במחסן מתאימה: לפי מזהה, או לפי מספר מנה של אותו חומר (גם אם הוא רשום אצל ספק אחר באותו שם).
 * פתוחה קודמת לסגורה. אין התאמה → null, ואז מודפס רק מה שידוע.
 */
export function findLabelLot({ lotId = null, rawMaterialId = null, name = '', code = '' } = {}, lots = [], materials = []) {
  if (lotId) return lots.find((l) => Number(l.id) === Number(lotId)) || null;
  const wanted = key(code);
  if (!wanted) return null;
  const own = materials.find((m) => Number(m.id) === Number(rawMaterialId));
  const names = new Set([key(name), key(own?.name)].filter(Boolean));
  const ids = new Set(materials.filter((m) => names.has(key(m.name))).map((m) => Number(m.id)));
  if (own) ids.add(Number(own.id));
  return lots
    .filter((l) => key(stockLotRef(l)) === wanted && ids.has(Number(l.rawMaterialId)))
    .sort((a, b) => (a.status === 'closed') - (b.status === 'closed') || Number(b.id) - Number(a.id))[0] || null;
}

/** חלון «🏷 מדבקה». נפתח מעל חלון אחר בלי לסגור אותו. */
export async function openMaterialLabel({ lotId = null, rawMaterialId = null, name = '', code = '', extra = {} } = {}) {
  if (document.querySelector('.material-label-overlay')) return;
  const [{ db }, labelLib, { createQrDataUrl, PRODUCTION_APP_URL }, { PRODUCT_ALLERGENS }] = await Promise.all([
    import('./db.js?v=785'), import('./batch-label.js?v=785'), import('./app-qr.js?v=785'), import('./kitchen-db.js?v=785'),
  ]);
  const [lots, materials] = await Promise.all([db.activeLots.toArray(), db.rawMaterials.toArray()]);
  const found = findLabelLot({ lotId, rawMaterialId, name, code }, lots, materials);
  const material = materials.find((m) => Number(m.id) === Number(found?.rawMaterialId ?? rawMaterialId))
    || materials.find((m) => name && key(m.name) === key(name)) || { name };
  const lot = found || { ...extra, packagingBatchNumber: code };
  const ids = new Set(material.allergens || []);
  const names = PRODUCT_ALLERGENS.filter((a) => ids.has(a.id)).map((a) => a.label);
  const allergens = names.length ? `מכיל: ${names.join(', ')}` : '';
  const missing = [
    !stockLotRef(lot) && 'מספר מנה', !lot.expiresAt && 'תוקף',
    !names.length && !material.allergensReviewedAt && 'אלרגנים',
  ].filter(Boolean);
  const unit = text(lot.unit || material.unit);

  // סריקה בטלפון פותחת את דף המפרט. מנה שעוד לא בענן — הברקוד נשאר מספר המנה בלבד.
  let pageUrl = '';
  if (found) {
    const { getMetaByLocal } = await import('./sync/id-map.js?v=785');
    pageUrl = materialPageUrl(PRODUCTION_APP_URL, (await getMetaByLocal('activeLots', found.id))?.syncId, stockLotRef(found));
  }

  const el = document.createElement('div');
  el.className = 'modal-overlay material-label-overlay';
  el.innerHTML = `
    <div class="modal" role="dialog" aria-modal="true" aria-label="מדבקת חומר גלם">
      <div class="modal-header"><h2>🏷 ${escapeHtml(material.name || 'חומר גלם')}</h2>
        <button type="button" class="modal-close ml-close" aria-label="סגור">&times;</button></div>
      <div class="modal-body">
        <img class="run-label-img ml-preview" alt="תצוגה של המדבקה">
        <div class="ml-controls">
          <label class="ml-field">כמה מדבקות
            <span class="ml-stepper"><button type="button" class="btn btn-secondary ml-less" aria-label="פחות">−</button>
              <input type="number" class="ml-count" min="1" max="${MAX_MATERIAL_LABELS}" step="1" inputmode="numeric" value="1">
              <button type="button" class="btn btn-secondary ml-more" aria-label="עוד">+</button></span></label>
          <label class="ml-field">בכל מיכל${unit ? ` (${escapeHtml(unit)})` : ''}
            <input type="number" class="ml-each" min="0" step="any" inputmode="decimal" placeholder="לא חובה"></label>
          <label class="ml-opened"><input type="checkbox" checked> נפתח היום</label>
        </div>
        ${missing.length ? `<p class="form-hint">לא יודפס, כי לא רשום: ${escapeHtml(missing.join(', '))}</p>` : ''}
      </div>
      <div class="modal-footer">
        <button type="button" class="btn btn-secondary ml-png">שתף תמונה</button>
        <button type="button" class="btn btn-secondary ml-ezpx">GoLabel</button>
        <button type="button" class="btn btn-primary ml-print">🖨 הדפס</button>
      </div>
    </div>`;
  document.body.appendChild(el);
  const $ = (s) => el.querySelector(s);
  const close = () => el.remove();
  $('.ml-close').addEventListener('click', close);
  el.addEventListener('click', (e) => { if (e.target === el) close(); });

  const labels = () => buildMaterialLabels({
    material, lot, allergens, pageUrl,
    count: $('.ml-count').value,
    qtyEach: $('.ml-each').value,
    openedAt: $('.ml-opened input').checked ? labelLib.localStamp() : '',
  });
  const qrCode = pageUrl || stockLotRef(lot);
  let qr = '';
  try { if (qrCode) qr = await createQrDataUrl(qrCode, { cellSize: qrCell(qrCode), margin: 0 }); } catch { qr = ''; }
  let drawing = 0;
  const preview = async () => {
    const turn = ++drawing;
    const canvas = await labelLib.renderLabelCanvas(labels()[0], qr);
    if (turn === drawing) $('.ml-preview').src = canvas.toDataURL('image/png');
  };
  const step = (d) => {
    const input = $('.ml-count');
    input.value = Math.min(MAX_MATERIAL_LABELS, Math.max(1, (Math.floor(Number(input.value)) || 1) + d));
    preview();
  };
  $('.ml-less').addEventListener('click', () => step(-1));
  $('.ml-more').addEventListener('click', () => step(1));
  ['.ml-count', '.ml-each', '.ml-opened input'].forEach((s) => $(s).addEventListener('input', preview));

  const run = (selector, action) => $(selector).addEventListener('click', async () => {
    const buttons = [...el.querySelectorAll('.modal-footer .btn')];
    buttons.forEach((b) => { b.disabled = true; });
    try { await action(labels()); } catch (err) { showToast(err.message || 'ההדפסה נכשלה'); }
    buttons.forEach((b) => { b.disabled = false; });
  });
  const draw = (list) => Promise.all(list.map((label) => labelLib.renderLabelCanvas(label, qr)));
  const fileName = (label, i, ext) => `${labelLib.labelFileBase(label)}${i ? `_${i + 1}` : ''}.${ext}`;
  run('.ml-print', async (list) => labelLib.printLabelImages((await draw(list)).map((c) => c.toDataURL('image/png'))));
  run('.ml-png', async (list) => {
    const files = await Promise.all((await draw(list)).map(async (c, i) => new File(
      [await labelLib.canvasToPngBlob(c)], fileName(list[i], i, 'png'), { type: 'image/png' },
    )));
    await labelLib.shareOrDownloadFiles(files, { title: 'מדבקות חומר גלם' });
  });
  run('.ml-ezpx', async (list) => {
    const files = list.map((label, i) => new File([labelLib.buildEzpx(label)], fileName(label, i, 'ezpx'), { type: 'application/xml' }));
    await labelLib.shareOrDownloadFiles(files, { title: 'מדבקות GoLabel' });
  });
  await preview();
}

/** כפתור «🏷» לשורה של מנה */
export function materialLabelButtonHTML(lotId, title = 'מדבקה') {
  return `<button type="button" class="btn btn-secondary btn-sm material-label-btn" data-lot-id="${escapeAttr(String(lotId))}" title="הדפס מדבקה">🏷 ${escapeHtml(title)}</button>`;
}
