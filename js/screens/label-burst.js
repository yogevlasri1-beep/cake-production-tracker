/**
 * סריקת מדבקות ברצף: מצלמים כמה חומרי גלם, ובסוף מאשרים כל אחד בנפרד → קליטה למחסן עם lot ותוקף.
 */
import { openModal, closeModal } from '../modal.js?v=773';
import { escapeHtml, escapeAttr, showToast } from '../utils.js?v=773';
import { getRawMaterials, updateRawMaterial, findRawMaterialsByBarcode, sanitizeBarcode } from '../kitchen-db.js?v=773';
import { readLabel, defaultLabelReceiveQty } from '../label-scan.js?v=773';
import { receiveInventoryLot } from '../inventory-db.js?v=773';
import { materialLabelButtonHTML, openMaterialLabel } from '../material-label.js?v=773';
import { requestAutoBackupNow } from '../backup-service.js?v=773';

const MAX_PHOTOS = 20;

function materialOptions(materials, selectedId) {
  return [
    '<option value="">— בחר חומר —</option>',
    ...materials.map((m) => `<option value="${m.id}" ${Number(selectedId) === Number(m.id) ? 'selected' : ''}>${escapeHtml(m.name)}</option>`),
  ].join('');
}

/** @param {{ onDone?: Function }} opts */
export async function openLabelBurstScanner({ onDone } = {}) {
  const materials = (await getRawMaterials()).filter((m) => m.active !== false)
    .sort((a, b) => String(a.name).localeCompare(String(b.name), 'he'));
  const photos = []; // { file, url }
  let results = []; // { photo, label, match, error, done, skipped }

  openModal({
    title: 'סריקת מדבקות',
    modalClass: 'modal-label-burst',
    bodyHTML: '<div id="label-burst-body"></div>',
    footerHTML: '<button type="button" class="btn btn-secondary" id="label-burst-close">סגור</button>',
  });
  const body = document.getElementById('label-burst-body');
  const finish = () => {
    photos.forEach((p) => URL.revokeObjectURL(p.url));
    closeModal();
    onDone?.();
  };
  document.getElementById('label-burst-close')?.addEventListener('click', finish);

  const paintCapture = () => {
    body.innerHTML = `
      <p class="form-hint">צלם את המדבקה או ההדפסה על כל אריזה — אחת אחרי השנייה. בסוף לוחצים «סיימתי» ומאשרים כל אחת.</p>
      <div class="invoice-scan-upload">
        <label class="btn btn-primary invoice-file-btn">📷 צלם מדבקה
          <input type="file" id="label-camera" accept="image/*" capture="environment" hidden></label>
        <label class="btn btn-secondary invoice-file-btn">🖼 מהגלריה
          <input type="file" id="label-gallery" accept="image/*" multiple hidden></label>
      </div>
      <div class="label-burst-thumbs">
        ${photos.map((p, i) => `
          <div class="label-burst-thumb"><img src="${p.url}" alt="">
            <button type="button" class="label-burst-remove" data-i="${i}" aria-label="הסר">✕</button></div>`).join('')}
      </div>
      <button type="button" class="btn btn-primary" id="label-burst-go" style="width:100%;margin-top:10px" ${photos.length ? '' : 'disabled'}>
        סיימתי — זהה ${photos.length || ''} ${photos.length === 1 ? 'מדבקה' : 'מדבקות'}</button>`;
    const add = (input) => {
      for (const file of input.files || []) {
        if (photos.length >= MAX_PHOTOS) break;
        photos.push({ file, url: URL.createObjectURL(file) });
      }
      input.value = '';
      paintCapture();
    };
    body.querySelector('#label-camera')?.addEventListener('change', (e) => add(e.target));
    body.querySelector('#label-gallery')?.addEventListener('change', (e) => add(e.target));
    body.querySelectorAll('.label-burst-remove').forEach((b) => b.addEventListener('click', () => {
      const [p] = photos.splice(Number(b.dataset.i), 1);
      if (p) URL.revokeObjectURL(p.url);
      paintCapture();
    }));
    body.querySelector('#label-burst-go')?.addEventListener('click', runRecognition);
  };

  async function runRecognition() {
    results = [];
    for (let i = 0; i < photos.length; i += 1) {
      body.innerHTML = `<p class="form-hint label-burst-progress">מזהה מדבקה ${i + 1} מתוך ${photos.length}...</p>`;
      // eslint-disable-next-line no-await-in-loop
      const r = await readLabel(photos[i].file, { materials });
      results.push({ photo: photos[i], ...r, done: false, skipped: false });
    }
    paintReview();
  }

  function cardHTML(r, i) {
    const mat = r.match.material;
    const def = defaultLabelReceiveQty(r.label, mat);
    const barcode = r.label.barcode;
    const canSaveBarcode = barcode && mat && !sanitizeBarcode(mat.barcode);
    const state = r.done ? 'is-received' : (r.skipped ? 'is-skipped' : '');
    return `
      <div class="label-burst-card ${state}" data-i="${i}">
        <img class="label-burst-card-img" src="${r.photo.url}" alt="">
        <div class="label-burst-card-body">
          ${r.done ? `<div class="label-burst-status">✓ נקלט למחסן ${r.lotId ? materialLabelButtonHTML(r.lotId, 'מדבקה לכלים') : ''}</div>` : ''}
          ${r.skipped ? '<div class="label-burst-status">דולג</div>' : ''}
          ${r.error ? `<p class="form-hint">ה-AI לא קרא: ${escapeHtml(r.error)}</p>` : ''}
          ${r.label.productName ? `<p class="form-hint">על המדבקה: ${escapeHtml(r.label.productName)}</p>` : ''}
          <div class="form-group"><label>חומר ${r.match.reason ? `<span class="recipe-default-badge">${escapeHtml(r.match.reason)}</span>` : ''}</label>
            <select class="lb-mat" data-i="${i}">${materialOptions(materials, mat?.id)}</select></div>
          <div class="receive-row-fields">
            <div class="form-group"><label>lot</label><input type="text" class="lb-lot" data-i="${i}" value="${escapeAttr(r.label.lot)}" dir="ltr"></div>
            <div class="form-group"><label>תוקף</label><input type="date" class="lb-exp" data-i="${i}" value="${r.label.expiresAt || ''}"></div>
            <div class="form-group"><label>כמות (${escapeHtml(def.unit)})</label><input type="number" step="0.001" min="0" class="lb-qty" data-i="${i}" data-unit="${escapeAttr(def.unit)}" value="${r.qtyOverride ?? def.qty}"></div>
          </div>
          ${canSaveBarcode ? `<label class="form-hint"><input type="checkbox" class="lb-save-barcode" data-i="${i}" checked> שמור ברקוד ${escapeHtml(barcode)} לחומר — בפעם הבאה יזוהה מיד</label>` : ''}
          ${!r.done && !r.skipped ? `
          <div class="label-burst-actions">
            <button type="button" class="btn btn-primary btn-sm lb-confirm" data-i="${i}">אשר וקלוט</button>
            <button type="button" class="btn btn-secondary btn-sm lb-skip" data-i="${i}">דלג</button>
          </div>` : ''}
        </div>
      </div>`;
  }

  /** שומר מה שהוקלד בכרטיסים לפני ציור מחדש */
  function captureEdits() {
    body.querySelectorAll('.label-burst-card').forEach((card) => {
      const r = results[Number(card.dataset.i)];
      if (!r || r.done) return;
      const lot = card.querySelector('.lb-lot');
      const exp = card.querySelector('.lb-exp');
      if (lot) r.label.lot = lot.value;
      if (exp) r.label.expiresAt = exp.value || null;
    });
  }

  function paintReview() {
    captureEdits();
    const left = results.filter((r) => !r.done && !r.skipped).length;
    body.innerHTML = `
      <p class="form-hint">${left ? `נשארו ${left} לאישור` : 'סיימת את כל המדבקות ✓'}</p>
      <div class="label-burst-cards">${results.map(cardHTML).join('')}</div>
      ${left ? '' : '<button type="button" class="btn btn-primary" id="label-burst-more" style="width:100%;margin-top:8px">סריקת מדבקות נוספות</button>'}`;
    body.querySelectorAll('.lb-mat').forEach((sel) => sel.addEventListener('change', () => {
      const r = results[Number(sel.dataset.i)];
      const mat = materials.find((m) => Number(m.id) === Number(sel.value)) || null;
      r.match = { material: mat, reason: mat ? 'נבחר ידנית' : '', sure: !!mat };
      paintReview();
    }));
    body.querySelectorAll('.lb-qty').forEach((el) => el.addEventListener('input', () => {
      results[Number(el.dataset.i)].qtyOverride = el.value;
    }));
    body.querySelectorAll('.material-label-btn').forEach((b) => b.addEventListener('click', () => {
      openMaterialLabel({ lotId: b.dataset.lotId }).catch((err) => showToast(err.message || 'פתיחת המדבקה נכשלה'));
    }));
    body.querySelectorAll('.lb-skip').forEach((b) => b.addEventListener('click', () => {
      results[Number(b.dataset.i)].skipped = true;
      paintReview();
    }));
    body.querySelectorAll('.lb-confirm').forEach((b) => b.addEventListener('click', async () => {
      const i = Number(b.dataset.i);
      const r = results[i];
      if (r.done || b.disabled) return;
      const card = body.querySelector(`.label-burst-card[data-i="${i}"]`);
      const mat = r.match.material;
      if (!mat) { showToast('בחר חומר'); return; }
      const qtyEl = card.querySelector('.lb-qty');
      const qty = Number(qtyEl?.value);
      if (!(qty > 0)) { showToast('הזן כמות'); return; }
      if (!card.querySelector('.lb-lot')?.value.trim() && !card.querySelector('.lb-exp')?.value && !mat.packagingKind && !r.noLotOk) {
        r.noLotOk = true;
        b.textContent = 'קלוט בלי תוקף';
        card.querySelector('.lb-exp')?.focus();
        showToast('חסר תוקף. אם אין מספר מנה, מזהים לפי התוקף.');
        return;
      }
      b.disabled = true;
      try {
        const received = await receiveInventoryLot({
          rawMaterialId: mat.id,
          qty,
          unit: qtyEl.dataset.unit || '',
          packagingBatchNumber: card.querySelector('.lb-lot')?.value || '',
          expiresAt: card.querySelector('.lb-exp')?.value || null,
          supplierName: r.label.supplierName || '',
          reason: 'קליטה מסריקת מדבקה',
        });
        r.done = true;
        r.lotId = received?.lotId || null;
        if (card.querySelector('.lb-save-barcode')?.checked && r.label.barcode) {
          try {
            const taken = await findRawMaterialsByBarcode(r.label.barcode, { excludeId: mat.id });
            if (!taken.length) await updateRawMaterial(mat.id, { barcode: r.label.barcode });
            else showToast(`הברקוד כבר שייך ל«${taken[0].name}» — לא נשמר`);
          } catch { /* ברקוד — לא מפיל קליטה */ }
        }
        requestAutoBackupNow().catch(() => {});
        paintReview();
      } catch (err) {
        b.disabled = false;
        showToast(err.message || 'הקליטה נכשלה');
      }
    }));
    body.querySelector('#label-burst-more')?.addEventListener('click', () => {
      photos.forEach((p) => URL.revokeObjectURL(p.url));
      photos.length = 0;
      results = [];
      paintCapture();
    });
  }

  paintCapture();
}
