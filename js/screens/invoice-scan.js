import {
  getSuppliers, getRawMaterials, getSupplierCategories, getCombinedPriceHistory,
  sanitizeSku, sanitizeMinOrderQty, getMaterialSynonyms, computePricePerKg,
  packageWeightKgFromGrams, formatKgWeight, findMaterialSkuLineForInvoice, sanitizeSkuVariants,
} from '../kitchen-db.js?v=647';
import { escapeHtml, showToast, formatMoney, formatDate, formatDateTime } from '../utils.js?v=647';
import { openModal, closeModal } from '../modal.js?v=647';
import {
  suggestMaterialMatches, suggestSupplierMatches, compareInvoicePrice,
  isFirstMaterialScan, extractPackageKgFromName, guessPriceBasis,
  isUnknownInvoiceSupplier, proposeSupplierFromInvoice, collectMaterialUpgradeFromLine,
  computeInvoicePricePreview, normalizeMaterialKind, materialKindLabel,
  guessMaterialKindFromLine, priceBasisLabel, planInvoicePriceUpdate, isNewSkuForMaterial, invoiceLineReceiveQty,
  findDuplicateInvoiceScan,
} from '../invoice-match.js?v=647';
import { parseInvoiceFiles, getInvoiceAiKey, setInvoiceAiKey } from '../invoice-ai.js?v=647';
import { listInvoiceScans, getInvoiceScan, saveInvoiceScan, applyInvoiceLine, createSupplierFromInvoice } from '../invoice-scan-db.js?v=647';
import { requestAutoBackupNow } from '../backup-service.js?v=647';

export const invoiceScanMeta = {
  title: 'סריקת מסמכים',
  subtitle: 'חשבוניות ספקים → מחירים, מק״ט וכמות באריזה',
};

function priceStatusClass(status) {
  if (status === 'mismatch') return 'invoice-price-mismatch';
  if (status === 'match') return 'invoice-price-match';
  return '';
}

function materialProfileHTML(mat, { suppliers = [], history = [] } = {}) {
  if (!mat) return '<p class="form-hint">אין חומר מקושר</p>';
  const sup = suppliers.find((s) => Number(s.id) === Number(mat.supplierId));
  const syn = getMaterialSynonyms(mat);
  const perKg = computePricePerKg(mat.unitPrice, mat.packageWeightGrams);
  const hist = (history || []).slice(0, 5);
  return `
    <div class="invoice-profile">
      <div class="invoice-profile-name">${escapeHtml(mat.name)}</div>
      <div class="invoice-profile-grid">
        <span>ספק</span><strong>${escapeHtml(sup?.name || 'ללא ספק')}</strong>
        <span>מק״ט</span><strong>${escapeHtml(sanitizeSku(mat.sku) || '—')}</strong>
        <span>יחידה</span><strong>${escapeHtml(mat.unit || '—')}</strong>
        <span>אריזה</span><strong>${mat.packageWeightGrams ? `${packageWeightKgFromGrams(mat.packageWeightGrams)} ק״ג` : '—'}</strong>
        <span>מחיר אריזה</span><strong>${Number(mat.unitPrice) > 0 ? formatMoney(mat.unitPrice) : '—'}</strong>
        <span>לק״ג</span><strong>${perKg != null ? `${formatMoney(perKg)}/ק״ג` : '—'}</strong>
        <span>מינימום הזמנה</span><strong>${sanitizeMinOrderQty(mat.minOrderQty) ?? '—'}</strong>
        <span>נרדפות</span><strong>${syn.length ? escapeHtml(syn.join(', ')) : '—'}</strong>
      </div>
      ${hist.length ? `<p class="form-hint" style="margin-top:8px">היסטוריית מחיר: ${hist.map((h) => `${formatDate(h.effectiveDate)} ${formatMoney(h.price)}`).join(' · ')}</p>` : ''}
    </div>`;
}

/** מול מה משווים את המחיר: שורת המק״ט התואמת (אם זה מק״ט נוסף), אחרת החומר עצמו */
function skuCompareTarget(mat, line) {
  if (!mat) return mat;
  const hit = findMaterialSkuLineForInvoice(mat, { sku: line?.sku });
  if (hit.primary) return mat;
  const v = sanitizeSkuVariants(mat.skuVariants)[hit.index];
  return v ? { ...mat, ...v, isSkuVariant: true } : mat;
}

function lineDraftFromParsed(line, materials, suppliers, supplierId) {
  const matches = suggestMaterialMatches(line, materials);
  const best = matches[0] || null;
  const material = best?.material || null;
  const packageWeightKg = line.packageWeightKg || extractPackageKgFromName(line.name);
  const withPack = { ...line, packageWeightKg };
  const priceBasis = guessPriceBasis(withPack);
  const materialKind = guessMaterialKindFromLine(withPack);
  const price = material ? compareInvoicePrice({ ...withPack, priceBasis }, skuCompareTarget(material, withPack)) : { status: 'unknown' };
  return {
    ...withPack,
    priceBasis,
    materialKind,
    matches,
    materialId: material?.id || null,
    action: material ? 'link' : 'review',
    firstScan: material ? isFirstMaterialScan(material) : true,
    price,
    updatePrice: false,
    supplierId,
  };
}

/** כמה קבצים → תור חשבוניות: כל תמונה חשבונית נפרדת, או כולם עמודים של חשבונית אחת */
export function buildInvoiceQueue(files = [], { separate = true } = {}) {
  const list = [...(files || [])].filter(Boolean);
  if (!list.length) return [];
  return separate ? list.map((f) => [f]) : [list];
}

export async function renderInvoiceScan(container, { pendingQueue = [], pendingTotal = 0 } = {}) {
  const [suppliers, materials, categories, scans] = await Promise.all([
    getSuppliers(),
    getRawMaterials(),
    getSupplierCategories(),
    listInvoiceScans(),
  ]);
  const unscanedCount = materials.filter((m) => isFirstMaterialScan(m)).length;

  container.innerHTML = `
    <section class="card invoice-scan-card">
      <h3 class="card-title">סריקת חשבונית</h3>
      <p class="form-hint" style="line-height:1.55;margin-bottom:10px">
        צלם או העלה חשבונית (תמונה / PDF). ה-AI מחלץ שורות, מזהה ספק, ומציע שיוך לחומרים קיימים —
        בלי לפתוח כפילות. ${unscanedCount ? `<strong>${unscanedCount}</strong> חומרים עדיין בלי סריקה.` : 'כל החומרים כבר נסרקו פעם.'}
      </p>
      <div class="invoice-scan-upload">
        <label class="btn btn-primary invoice-file-btn">
          📷 צלם
          <input type="file" id="invoice-camera" accept="image/*" capture="environment" hidden>
        </label>
        <label class="btn btn-primary invoice-file-btn">
          🖼 מהגלריה / קבצים
          <input type="file" id="invoice-files" accept="image/*,application/pdf" multiple hidden>
        </label>
        <button type="button" class="btn btn-secondary" id="invoice-paste-btn">הדבק טקסט</button>
      </div>
      <div id="invoice-file-list" class="invoice-file-list"></div>
      <label class="form-hint invoice-pages-toggle" id="invoice-pages-row" hidden>
        <input type="checkbox" id="invoice-same-invoice"> כל הקבצים הם עמודים של אותה חשבונית
      </label>
      <p class="form-hint" id="invoice-file-names" style="margin-top:8px"></p>
      <button type="button" class="btn btn-primary" id="invoice-parse-btn" style="width:100%;margin-top:8px" disabled>חלץ מהמסמך</button>
      <p class="form-hint" id="invoice-parse-status" style="margin-top:8px;line-height:1.5"></p>
    </section>
    <section class="card" id="invoice-review-host"></section>
    <section class="card">
      <h3 class="card-title">מפתח AI</h3>
      <p class="form-hint" style="line-height:1.5;margin-bottom:8px">
        אם אין מפתח בשרת, אפשר מפתח Gemini מקומי (נשמר במכשיר בלבד).
        משיגים בחינם ב־<a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener">Google AI Studio</a>.
      </p>
      <div class="form-group">
        <input type="password" id="invoice-ai-key" placeholder="מפתח Gemini" autocomplete="off">
      </div>
      <button type="button" class="btn btn-secondary btn-sm" id="invoice-ai-save">שמור מפתח</button>
    </section>
    <section class="card">
      <h3 class="card-title">היסטוריית סריקות לפי ספק</h3>
      ${scans.length ? renderHistory(scans, suppliers) : '<p class="report-empty">אין סריקות עדיין</p>'}
    </section>`;

  const fileInput = document.getElementById('invoice-files');
  const cameraInput = document.getElementById('invoice-camera');
  const listEl = document.getElementById('invoice-file-list');
  const pagesRow = document.getElementById('invoice-pages-row');
  const sameBox = document.getElementById('invoice-same-invoice');
  const parseBtn = document.getElementById('invoice-parse-btn');
  const namesEl = document.getElementById('invoice-file-names');
  const statusEl = document.getElementById('invoice-parse-status');
  let chosenFiles = [];

  document.getElementById('invoice-ai-key').value = await getInvoiceAiKey();
  document.getElementById('invoice-ai-save')?.addEventListener('click', async () => {
    await setInvoiceAiKey(document.getElementById('invoice-ai-key').value);
    showToast('מפתח נשמר במכשיר');
  });

  const refreshChosen = () => {
    listEl.innerHTML = chosenFiles.map((f, i) => `
      <span class="invoice-file-chip">${escapeHtml(f.name || `קובץ ${i + 1}`)}
        <button type="button" class="invoice-file-remove" data-i="${i}" aria-label="הסר">✕</button></span>`).join('');
    listEl.querySelectorAll('.invoice-file-remove').forEach((b) => b.addEventListener('click', () => {
      chosenFiles.splice(Number(b.dataset.i), 1);
      refreshChosen();
    }));
    pagesRow.hidden = chosenFiles.length < 2;
    const n = buildInvoiceQueue(chosenFiles, { separate: !sameBox.checked }).length;
    namesEl.textContent = chosenFiles.length > 1 ? `${n} ${n === 1 ? 'חשבונית' : 'חשבוניות'} · אפשר להוסיף עוד צילומים` : '';
    parseBtn.disabled = !chosenFiles.length;
    parseBtn.textContent = n > 1 ? `חלץ ${n} חשבוניות (אחת אחרי השנייה)` : 'חלץ מהמסמך';
  };
  const addFiles = (input) => {
    chosenFiles = [...chosenFiles, ...(input.files || [])].slice(0, 20);
    input.value = '';
    refreshChosen();
  };
  fileInput?.addEventListener('change', () => addFiles(fileInput));
  cameraInput?.addEventListener('change', () => addFiles(cameraInput));
  sameBox?.addEventListener('change', refreshChosen);

  document.getElementById('invoice-paste-btn')?.addEventListener('click', () => {
    openModal({
      title: 'הדבקת טקסט חשבונית',
      bodyHTML: `<textarea id="invoice-paste-text" rows="10" style="width:100%" placeholder="הדבק כאן את תוכן החשבונית"></textarea>`,
      footerHTML: `<button type="button" class="btn btn-secondary modal-cancel">ביטול</button>
        <button type="button" class="btn btn-primary" id="invoice-paste-go">חלץ</button>`,
    });
    document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);
    document.getElementById('invoice-paste-go')?.addEventListener('click', async () => {
      const text = document.getElementById('invoice-paste-text')?.value || '';
      closeModal();
      const blob = new File([text], 'invoice.txt', { type: 'text/plain' });
      chosenFiles = [blob];
      namesEl.textContent = 'טקסט שהודבק';
      parseBtn.disabled = false;
      parseBtn.click();
    });
  });

  let queue = pendingQueue.length ? pendingQueue : [];
  let queueTotal = queue.length;
  parseBtn?.addEventListener('click', async () => {
    if (!queue.length) {
      if (!chosenFiles.length) return;
      queue = buildInvoiceQueue(chosenFiles, { separate: !sameBox?.checked });
      queueTotal = queue.length;
    }
    const current = queue[0];
    const rest = queue.slice(1);
    const position = queueTotal > 1 ? `חשבונית ${queueTotal - rest.length} מתוך ${queueTotal} · ` : '';
    parseBtn.disabled = true;
    statusEl.textContent = `${position}מפענח את החשבונית, זה יכול לקחת רגע...`;
    try {
      const parsed = await parseInvoiceFiles(current, {
        suppliers,
        materials,
        onStatus: (msg) => { statusEl.textContent = msg; },
      });
      const supplierHits = suggestSupplierMatches(parsed.supplierName, suppliers, {
        vatId: parsed.supplierVatId,
      });
      const supplierId = supplierHits[0]?.score >= 80 ? supplierHits[0].supplier.id : null;
      const drafts = parsed.lines.map((line) => lineDraftFromParsed(line, materials, suppliers, supplierId));
      await renderReview(container, {
        parsed, drafts, suppliers, materials, categories, supplierId, files: current,
        queueRest: rest, queueTotal,
      });
      statusEl.textContent = `${position}נמצאו ${drafts.length} שורות · ספק: ${parsed.supplierName || 'לא זוהה'}`;
    } catch (err) {
      statusEl.textContent = `${position}${err.message || 'הפענוח נכשל'}`;
      showToast(err.message || 'הפענוח נכשל');
      if (rest.length) {
        // החשבונית הזו נכשלה — אפשר להמשיך לבאה
        queue = rest;
        parseBtn.textContent = `המשך לחשבונית הבאה (${rest.length} נשארו)`;
      }
    } finally {
      parseBtn.disabled = !(queue.length || chosenFiles.length);
    }
  });
  if (pendingQueue.length) {
    namesEl.textContent = `נשארו ${pendingQueue.length} ${pendingQueue.length === 1 ? 'חשבונית' : 'חשבוניות'}`;
    parseBtn.disabled = false;
    queueTotal = Math.max(pendingTotal, pendingQueue.length);
    parseBtn.click();
  }

  container.querySelectorAll('[data-open-scan]')?.forEach((btn) => {
    btn.addEventListener('click', async () => {
      const scan = await getInvoiceScan(Number(btn.dataset.openScan));
      if (!scan) return;
      openModal({
        title: `חשבונית ${escapeHtml(scan.invoiceNumber || '')}`.trim() || 'סריקה',
        bodyHTML: `
          <p class="form-hint">${escapeHtml(scan.supplierName || '')} · ${escapeHtml(formatDateTime(scan.scannedAt))}</p>
          <div class="invoice-history-lines">
            ${(scan.lines || []).map((line) => `
              <div class="invoice-history-line">
                <strong>${escapeHtml(line.name)}</strong>
                <span>${line.quantity || ''} ${escapeHtml(line.unit || '')} · ${formatMoney(line.unitPrice)} · ${escapeHtml(line.action || '')}</span>
              </div>`).join('')}
          </div>`,
        footerHTML: '<button type="button" class="btn btn-secondary modal-cancel">סגור</button>',
      });
      document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);
    });
  });
}

function renderHistory(scans, suppliers) {
  const groups = new Map();
  for (const scan of scans) {
    const name = suppliers.find((s) => Number(s.id) === Number(scan.supplierId))?.name
      || scan.supplierName
      || 'ללא ספק';
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push(scan);
  }
  return [...groups.entries()].map(([name, rows]) => `
    <div class="invoice-history-group">
      <h4>${escapeHtml(name)} · ${rows.length}</h4>
      ${rows.map((scan) => `
        <button type="button" class="invoice-history-row" data-open-scan="${scan.id}">
          <span>${escapeHtml(scan.invoiceNumber || 'בלי מספר')} · ${escapeHtml(scan.invoiceDate || formatDate(scan.scannedAt))}</span>
          <span class="form-hint">${scan.lineCount || 0} שורות</span>
        </button>`).join('')}
    </div>`).join('');
}

function escapeAttr(str) {
  return escapeHtml(String(str ?? '')).replace(/"/g, '&quot;');
}

function readInputValue(id) {
  return document.getElementById(id)?.value ?? '';
}

function readSupplierDraftFromForm(draft) {
  if (!document.getElementById('new-sup-name')) return draft;
  const phone = readInputValue('new-sup-phone').trim();
  return {
    ...draft,
    name: readInputValue('new-sup-name').trim(),
    categoryId: readInputValue('new-sup-cat') || draft.categoryId,
    vatId: readInputValue('new-sup-vat').trim(),
    phone,
    whatsapp: phone,
    address: readInputValue('new-sup-address').trim(),
    email: readInputValue('new-sup-email').trim(),
    notes: readInputValue('new-sup-notes').trim(),
  };
}

function readWizardEdits(wizard, materials = []) {
  if (!wizard || !document.getElementById('wiz-name')) return;
  const name = readInputValue('wiz-name').trim();
  const sku = readInputValue('wiz-sku').trim();
  const unit = readInputValue('wiz-unit').trim();
  const packRaw = readInputValue('wiz-pack');
  const priceRaw = readInputValue('wiz-price');
  const qtyRaw = readInputValue('wiz-qty');
  const basis = readInputValue('wiz-price-basis');
  const kind = readInputValue('wiz-material-kind');
  const pack = Number(packRaw);
  const price = Number(priceRaw);
  const qty = Number(qtyRaw);
  if (name) wizard.name = name;
  wizard.sku = sku;
  wizard.unit = unit;
  if (packRaw !== '') wizard.packageWeightKg = pack > 0 ? pack : null;
  if (priceRaw !== '' && Number.isFinite(price)) wizard.unitPrice = price;
  if (qtyRaw !== '' && Number.isFinite(qty)) wizard.quantity = qty;
  if (basis) wizard.priceBasis = basis;
  if (kind) wizard.materialKind = normalizeMaterialKind(kind);
  wizard.upgrade = collectMaterialUpgradeFromLine(wizard);
  const mat = materials.find((m) => Number(m.id) === Number(wizard.materialId));
  wizard.price = mat ? compareInvoicePrice(wizard, skuCompareTarget(mat, wizard)) : { status: 'unknown' };
}

function renderNewSupplierCard(draft, categories, parsed, { created = false } = {}) {
  if (created) {
    return `
      <div class="invoice-new-supplier invoice-new-supplier-done">
        <p style="margin:0">נוצר ספק חדש: <strong>${escapeHtml(draft.name)}</strong></p>
      </div>`;
  }
  const catOptions = (categories || []).map((c) => `
    <option value="${c.id}" ${String(c.id) === String(draft.categoryId) ? 'selected' : ''}>${escapeHtml(c.name)}</option>
  `).join('');
  return `
    <div class="invoice-new-supplier" id="invoice-new-supplier">
      <h4>ספק חדש מהחשבונית</h4>
      <p>החשבונית שייכת ל«<strong>${escapeHtml(parsed.supplierName || draft.name || '')}</strong>» — הספק לא קיים במערכת.</p>
      <p class="form-hint">ליצור ספק חדש? אפשר לערוך את כל הפרטים לפני האישור. הם יישמרו בפרופיל הספק.</p>
      <div class="form-group"><label>שם</label><input type="text" id="new-sup-name" value="${escapeAttr(draft.name || '')}"></div>
      <div class="form-group">
        <label>קטגוריה</label>
        <select id="new-sup-cat">${catOptions || '<option value="">— אין קטגוריות —</option>'}</select>
      </div>
      <div class="form-group"><label>ח.פ. / ע.מ.</label><input type="text" id="new-sup-vat" value="${escapeAttr(draft.vatId || '')}"></div>
      <div class="form-group"><label>טלפון / וואטסאפ</label><input type="tel" id="new-sup-phone" value="${escapeAttr(draft.phone || '')}"></div>
      <div class="form-group"><label>כתובת</label><input type="text" id="new-sup-address" value="${escapeAttr(draft.address || '')}"></div>
      <div class="form-group"><label>אימייל</label><input type="email" id="new-sup-email" value="${escapeAttr(draft.email || '')}"></div>
      <div class="form-group"><label>הערות לפרופיל</label><textarea id="new-sup-notes" rows="3">${escapeHtml(draft.notes || '')}</textarea></div>
      <div class="invoice-wizard-actions">
        <button type="button" class="btn btn-primary" id="new-sup-create">כן, צור ספק</button>
        <button type="button" class="btn btn-secondary" id="new-sup-skip">לא, אבחר ספק קיים</button>
      </div>
    </div>`;
}

function renderPricePreviewHint(wizard) {
  const preview = computeInvoicePricePreview(wizard);
  if (!(preview.enteredPrice > 0)) return '';
  if (preview.basis === 'per_kg') {
    const packHint = preview.packKg
      ? ` · לאריזה של ${preview.packKg} ק״ג ≈ ${formatMoney(preview.packagePrice)}`
      : '';
    return `<p class="form-hint invoice-price-preview">המחיר בחשבונית הוא <strong>לק״ג</strong>: ${formatMoney(preview.enteredPrice)}/ק״ג${packHint}</p>`;
  }
  if (preview.packKg > 0 && preview.perKg != null) {
    return `<p class="form-hint invoice-price-preview">המחיר בחשבונית הוא <strong>לאריזה/יחידה</strong>: ${formatMoney(preview.enteredPrice)} · מחיר אמיתי לק״ג: <strong>${formatMoney(preview.perKg)}/ק״ג</strong> (${formatMoney(preview.enteredPrice)} ÷ ${preview.packKg})</p>`;
  }
  return `<p class="form-hint invoice-price-preview">המחיר בחשבונית הוא <strong>${escapeHtml(preview.label)}</strong>: ${formatMoney(preview.enteredPrice)}</p>`;
}

function renderWizardExtracted(wizard) {
  const kind = normalizeMaterialKind(wizard.materialKind || guessMaterialKindFromLine(wizard));
  const basis = wizard.priceBasis || guessPriceBasis(wizard);
  return `
    <div class="invoice-extracted invoice-extracted-edit">
      <p class="form-hint" style="margin:0 0 8px">מהחשבונית — אפשר לערוך לפני האישור</p>
      <div class="form-group">
        <label>שם בחשבונית</label>
        <input type="text" id="wiz-name" value="${escapeAttr(wizard.name || '')}">
      </div>
      <div class="form-group">
        <label>סוג פריט</label>
        <select id="wiz-material-kind">
          <option value="raw" ${kind === 'raw' ? 'selected' : ''}>חומר גלם</option>
          <option value="packaging" ${kind === 'packaging' ? 'selected' : ''}>אריזה</option>
          <option value="cleaning" ${kind === 'cleaning' ? 'selected' : ''}>ניקיון ותחזוקה</option>
        </select>
      </div>
      <div class="form-group">
        <label>איך לפרש את המחיר</label>
        <select id="wiz-price-basis">
          <option value="per_package" ${basis === 'per_package' ? 'selected' : ''}>מחיר לאריזה / יחידה</option>
          <option value="per_kg" ${basis === 'per_kg' ? 'selected' : ''}>מחיר לק״ג</option>
          <option value="per_unit" ${basis === 'per_unit' ? 'selected' : ''}>מחיר ליחידה בודדת</option>
        </select>
      </div>
      <div class="invoice-extracted-grid">
        <div class="form-group"><label>מק״ט</label><input type="text" id="wiz-sku" value="${escapeAttr(wizard.sku || '')}"></div>
        <div class="form-group"><label>יחידה</label><input type="text" id="wiz-unit" value="${escapeAttr(wizard.unit || '')}"></div>
        <div class="form-group"><label>אריזה (ק״ג)</label><input type="number" step="0.001" id="wiz-pack" value="${wizard.packageWeightKg || ''}"></div>
        <div class="form-group"><label>מחיר מהחשבונית</label><input type="number" step="0.01" id="wiz-price" value="${wizard.unitPrice || ''}"></div>
        <div class="form-group"><label>כמות</label><input type="number" step="0.01" id="wiz-qty" value="${wizard.quantity || ''}"></div>
      </div>
      ${renderPricePreviewHint({ ...wizard, priceBasis: basis, materialKind: kind })}
      ${wizard.price?.status === 'mismatch' ? `<div class="invoice-price-mismatch">המחיר לא תואם (${wizard.price.direction === 'up' ? 'יקר יותר אצל הספק' : 'זול יותר'})</div>` : ''}
    </div>`;
}

export async function renderInvoiceReview(container, ctx) {
  const host = document.getElementById('invoice-review-host') || container;
  if (!host) return;
  const { parsed, drafts, materials, files } = ctx;
  const suppliers = ctx.suppliers || [];
  const categories = ctx.categories || [];
  let supplierId = ctx.supplierId;
  let supplierDraft = proposeSupplierFromInvoice(parsed, { categories });
  let createSupplierOpen = isUnknownInvoiceSupplier(parsed, suppliers);
  let createdNewSupplier = false;
  const firstQueue = drafts.filter((d) => d.action !== 'skip' && (d.firstScan || !d.materialId));
  let wizardIndex = 0;

  const paint = async () => {
    const supplierOpts = [`<option value="">לא זוהה / בחר ספק</option>`]
      .concat(suppliers.map((s) => `<option value="${s.id}" ${String(s.id) === String(supplierId) ? 'selected' : ''}>${escapeHtml(s.name)}</option>`))
      .join('');
    const wizard = firstQueue[wizardIndex];
    const wizardMat = wizard ? materials.find((m) => Number(m.id) === Number(wizard.materialId)) : null;
    const wizardHist = wizardMat ? await getCombinedPriceHistory(wizardMat.id) : [];
    const wizardUnknown = wizard && !wizard.materialId;
    const duplicate = findDuplicateInvoiceScan(await listInvoiceScans(), {
      supplierId, supplierName: parsed.supplierName, invoiceNumber: parsed.invoiceNumber,
    });

    host.innerHTML = `
      <h3 class="card-title">בדיקה לפני שמירה</h3>
      ${createSupplierOpen ? renderNewSupplierCard(supplierDraft, categories, parsed) : ''}
      ${createdNewSupplier && !createSupplierOpen ? renderNewSupplierCard(supplierDraft, categories, parsed, { created: true }) : ''}
      <div class="form-group">
        <label>ספק (מהחשבונית: ${escapeHtml(parsed.supplierName || 'לא זוהה')})</label>
        <select id="invoice-supplier">${supplierOpts}</select>
        ${!createSupplierOpen && !createdNewSupplier && parsed.supplierName && !supplierId ? `
          <button type="button" class="btn btn-secondary" id="new-sup-reopen" style="width:100%;margin-top:8px">צור ספק חדש מהחשבונית</button>` : ''}
      </div>
      <p class="form-hint">חשבונית ${escapeHtml(parsed.invoiceNumber || '—')} · ${escapeHtml(parsed.invoiceDate || '—')}</p>
      ${duplicate ? `<div class="invoice-duplicate-warning">⚠️ החשבונית הזו כבר נסרקה ב-${escapeHtml(formatDateTime(duplicate.scannedAt))}${duplicate.supplierName ? ` (${escapeHtml(duplicate.supplierName)})` : ''}. שמירה נוספת תעדכן מחירים ותקלוט למחסן שוב.</div>` : ''}
      ${wizard ? `
        <div class="invoice-wizard">
          <h4>${wizardUnknown ? 'חומר לא מוכר' : 'סריקה ראשונה'} ${wizardIndex + 1} / ${firstQueue.length}</h4>
          ${wizardMat ? materialProfileHTML(wizardMat, { suppliers, history: wizardHist }) : '<p class="form-hint">אין פרופיל קיים — בחר חומר דומה או צור חדש.</p>'}
          ${renderWizardExtracted(wizard)}
          ${wizardUnknown ? `
            <label class="form-hint">שייך לחומר קיים — מההתאמות או מכל הרשימה</label>
            ${matchPickerHTML(wizard, drafts.indexOf(wizard), materials, categories)}` : ''}
          <div class="invoice-wizard-actions">
            <button type="button" class="btn btn-primary" id="wiz-confirm">${wizardUnknown ? 'המשך' : 'אשר ושדרג את הפרופיל'}</button>
            <button type="button" class="btn btn-secondary" id="wiz-skip">דלג</button>
          </div>
        </div>` : '<p class="form-hint">אין שורות ראשונות שממתינות לאישור פרופיל.</p>'}
      <div class="invoice-lines">
        ${drafts.map((line, idx) => renderLineCard(line, idx, materials, suppliers, categories)).join('')}
      </div>
      <button type="button" class="btn btn-primary" id="invoice-save" style="width:100%;margin-top:12px">${duplicate ? 'שמור בכל זאת' : 'שמור סריקה והחל שינויים'}</button>
      ${(ctx.queueRest || []).length ? `<button type="button" class="btn btn-secondary" id="invoice-skip-invoice" style="width:100%;margin-top:8px">דלג על החשבונית הזו (${ctx.queueRest.length} נשארו)</button>` : ''}
    `;

    host.querySelector('#invoice-supplier')?.addEventListener('change', (e) => {
      supplierDraft = readSupplierDraftFromForm(supplierDraft);
      readWizardEdits(wizard, materials);
      supplierId = e.target.value || null;
      drafts.forEach((d) => { d.supplierId = supplierId; });
      if (supplierId) {
        createSupplierOpen = false;
      }
      paint();
    });
    host.querySelector('#new-sup-create')?.addEventListener('click', async () => {
      supplierDraft = readSupplierDraftFromForm(supplierDraft);
      try {
        const id = await createSupplierFromInvoice(supplierDraft);
        const created = (await getSuppliers()).find((s) => String(s.id) === String(id));
        if (created && !suppliers.some((s) => String(s.id) === String(created.id))) {
          suppliers.push(created);
        }
        supplierId = id;
        supplierDraft = { ...supplierDraft, ...(created || {}), name: created?.name || supplierDraft.name };
        drafts.forEach((d) => { d.supplierId = supplierId; });
        createSupplierOpen = false;
        createdNewSupplier = true;
        showToast('הספק נוצר ונשמר בפרופיל');
        await paint();
      } catch (err) {
        showToast(err.message || 'יצירת הספק נכשלה');
      }
    });
    host.querySelector('#new-sup-skip')?.addEventListener('click', () => {
      supplierDraft = readSupplierDraftFromForm(supplierDraft);
      readWizardEdits(wizard, materials);
      createSupplierOpen = false;
      paint();
    });
    host.querySelector('#new-sup-reopen')?.addEventListener('click', () => {
      readWizardEdits(wizard, materials);
      createSupplierOpen = true;
      paint();
    });
    const refreshWizardPreview = () => {
      readWizardEdits(wizard, materials);
      paint();
    };
    host.querySelector('#wiz-price-basis')?.addEventListener('change', refreshWizardPreview);
    host.querySelector('#wiz-material-kind')?.addEventListener('change', refreshWizardPreview);
    host.querySelector('#wiz-pack')?.addEventListener('change', refreshWizardPreview);
    host.querySelector('#wiz-price')?.addEventListener('change', refreshWizardPreview);
    host.querySelector('#wiz-confirm')?.addEventListener('click', () => {
      readWizardEdits(wizard, materials);
      if (wizardUnknown && (!wizard.action || wizard.action === 'review')) {
        showToast('בחר חומר קיים עם שם דומה, או צור חדש');
        return;
      }
      if (wizard && wizard.materialId && wizard.action !== 'skip' && wizard.action !== 'create') {
        wizard.action = 'link';
        wizard.upgrade = collectMaterialUpgradeFromLine(wizard);
      }
      wizardIndex += 1;
      paint();
    });
    host.querySelector('#wiz-skip')?.addEventListener('click', () => {
      readWizardEdits(wizard, materials);
      if (wizard) wizard.action = 'skip';
      wizardIndex += 1;
      paint();
    });

    host.querySelectorAll('.invoice-match-search').forEach((input) => {
      input.addEventListener('input', () => {
        const sel = input.nextElementSibling;
        const line = drafts[Number(input.dataset.idx)];
        if (sel && line) sel.innerHTML = renderMatchOptions(line, materials, categories, input.value);
      });
    });
    host.querySelectorAll('.invoice-match-select').forEach((sel) => {
      sel.addEventListener('change', () => {
        const val = sel.value;
        if (!val) return;
        readWizardEdits(wizard, materials);
        supplierDraft = readSupplierDraftFromForm(supplierDraft);
        const idx = Number(sel.dataset.idx);
        const line = drafts[idx];
        if (val === 'create') {
          line.action = 'create';
          line.materialId = null;
          line.materialKind = normalizeMaterialKind(line.materialKind || guessMaterialKindFromLine(line));
        } else if (val === 'skip') {
          line.action = 'skip';
          line.materialId = null;
        } else {
          line.action = 'link';
          line.materialId = Number(val);
          const mat = materials.find((m) => Number(m.id) === Number(val));
          line.price = mat ? compareInvoicePrice(line, skuCompareTarget(mat, line)) : { status: 'unknown' };
          line.firstScan = mat ? isFirstMaterialScan(mat) : true;
        }
        paint();
      });
    });
    host.querySelectorAll('.invoice-use-match').forEach((btn) => {
      btn.addEventListener('click', () => {
        const sel = host.querySelector(`.invoice-match-select[data-idx="${btn.dataset.idx}"]`);
        if (!sel) return;
        sel.value = btn.dataset.id;
        sel.dispatchEvent(new Event('change'));
      });
    });
    host.querySelectorAll('.invoice-add-sku').forEach((box) => {
      box.addEventListener('change', () => {
        drafts[Number(box.dataset.idx)].addAsSkuVariant = box.checked;
        paint();
      });
    });
    host.querySelectorAll('.invoice-update-price').forEach((box) => {
      box.addEventListener('change', () => {
        drafts[Number(box.dataset.idx)].updatePrice = box.checked;
      });
    });
    host.querySelector('#invoice-skip-invoice')?.addEventListener('click', () => {
      renderInvoiceScan(container, { pendingQueue: ctx.queueRest || [], pendingTotal: ctx.queueTotal || 0 });
    });
    host.querySelector('#invoice-save')?.addEventListener('click', async () => {
      supplierDraft = readSupplierDraftFromForm(supplierDraft);
      readWizardEdits(wizard, materials);
      try {
        const variantUpdates = [];
        const addedSkus = [];
        const received = [];
        for (const line of drafts) {
          const res = await applyInvoiceLine(line, {
            supplierId,
            categories,
            updatePrice: line.updatePrice && line.price?.status === 'mismatch',
            invoiceDate: parsed.invoiceDate,
            invoiceNumber: parsed.invoiceNumber,
          });
          if (res?.variantPriceUpdated) variantUpdates.push({ ...res.variantPriceUpdated, name: line.name });
          if (res?.skuVariantAdded) addedSkus.push(res.skuVariantAdded.sku);
          if (res?.materialId) received.push({ line, materialId: res.materialId });
        }
        if (addedSkus.length) showToast(`נוספו מק״טים חדשים לחומרים קיימים: ${addedSkus.join(', ')}`);
        if (variantUpdates.length) {
          showToast(`עודכן מחיר של מק״ט שאינו ברירת המחדל (${variantUpdates.map((v) => v.sku || v.name).join(', ')}) — בפרופיל החומר אפשר להפוך אותו לברירת מחדל`);
        }
        let thumbnail = '';
        if (files?.[0] && String(files[0].type || '').startsWith('image/')) {
          try {
            const { compressInvoiceFile } = await import('../invoice-ai.js?v=647');
            const part = await compressInvoiceFile(files[0], { maxEdge: 480, quality: 0.5 });
            thumbnail = part.dataUrl;
          } catch { /* ignore */ }
        }
        await saveInvoiceScan({
          supplierId,
          supplierName: parsed.supplierName,
          invoiceNumber: parsed.invoiceNumber,
          invoiceDate: parsed.invoiceDate,
          notes: parsed.notes,
          thumbnail,
          fileName: files?.[0]?.name || '',
          lines: drafts,
        });
        requestAutoBackupNow().catch(() => {});
        const rest = ctx.queueRest || [];
        const goNext = async () => {
          if (rest.length) showToast(`עוברים לחשבונית הבאה (${rest.length} נשארו)`);
          await renderInvoiceScan(container, { pendingQueue: rest, pendingTotal: ctx.queueTotal || 0 });
        };
        showToast('הסריקה נשמרה');
        if (received.length) {
          await renderReceivePanel(host, {
            items: received,
            supplierId,
            supplierName: parsed.supplierName,
            invoiceNumber: parsed.invoiceNumber,
            invoiceDate: parsed.invoiceDate,
            onDone: goNext,
          });
        } else {
          await goNext();
        }
      } catch (err) {
        showToast(err.message || 'שמירה נכשלה');
      }
    });
  };

  await paint();
}

/** אחרי שמירת חשבונית: מה נכנס למחסן, עם lot ותוקף לכל שורה */
async function renderReceivePanel(host, {
  items, supplierId, supplierName, invoiceNumber, invoiceDate, onDone,
}) {
  const { getInventoryBalanceForMaterial, receiveInventoryLot } = await import('../inventory-db.js?v=647');
  const { db } = await import('../db.js?v=647');
  const rows = [];
  for (const { line, materialId } of items) {
    const mat = await db.rawMaterials.get(Number(materialId));
    if (!mat) continue;
    const bal = await getInventoryBalanceForMaterial(mat.id);
    const guess = invoiceLineReceiveQty(line);
    let qty = guess?.qty ?? '';
    let unit = guess?.unit || mat.unit || '';
    let note = '';
    if (bal && Number(bal.qtyOnHand) > 0 && bal.unit && guess && bal.unit !== guess.unit) {
      note = `במלאי נספר ב«${bal.unit}» — הזן כמות ב${bal.unit}`;
      unit = bal.unit;
      qty = '';
    }
    rows.push({ mat, line, qty, unit, note, onHand: bal ? Number(bal.qtyOnHand) || 0 : 0 });
  }
  if (!rows.length) return onDone();
  host.innerHTML = `
    <h3 class="card-title">קליטה למחסן</h3>
    <p class="form-hint">חשבונית ${escapeHtml(invoiceNumber || '—')} · ${escapeHtml(supplierName || '')}. סמן מה הגיע, ואם יש — מספר lot ותוקף.</p>
    <div class="receive-list">
      ${rows.map((r, i) => `
        <div class="receive-row" data-i="${i}">
          <label class="receive-row-head">
            <input type="checkbox" class="receive-on" data-i="${i}" ${r.qty !== '' ? 'checked' : ''}>
            <strong>${escapeHtml(r.mat.name)}</strong>
            <span class="form-hint">${r.onHand ? `במלאי: ${r.onHand} ${escapeHtml(r.unit)}` : ''}</span>
          </label>
          <div class="receive-row-fields">
            <div class="form-group"><label>כמות (${escapeHtml(r.unit)})</label>
              <input type="number" step="0.001" min="0" class="receive-qty" data-i="${i}" value="${r.qty}"></div>
            <div class="form-group"><label>מספר lot</label>
              <input type="text" class="receive-lot" data-i="${i}" maxlength="80" placeholder="מהמדבקה"></div>
            <div class="form-group"><label>תוקף</label>
              <input type="date" class="receive-exp" data-i="${i}"></div>
          </div>
          <label class="btn btn-secondary btn-sm invoice-file-btn receive-label-btn">📷 צלם מדבקה (lot ותוקף)
            <input type="file" class="receive-label-photo" data-i="${i}" accept="image/*" capture="environment" hidden></label>
          <span class="form-hint receive-label-status" data-i="${i}"></span>
          ${r.note ? `<p class="form-hint receive-note">${escapeHtml(r.note)}</p>` : ''}
        </div>`).join('')}
    </div>
    <button type="button" class="btn btn-primary" id="receive-save" style="width:100%;margin-top:12px">קלוט למחסן</button>
    <button type="button" class="btn btn-secondary" id="receive-skip" style="width:100%;margin-top:8px">בלי קליטה למחסן</button>`;
  host.scrollIntoView({ block: 'start', behavior: 'smooth' });
  const doneRows = new Set(); // לא לקלוט פעמיים אם ניסיון חוזר אחרי שגיאה
  host.querySelector('#receive-skip')?.addEventListener('click', () => onDone());
  host.querySelectorAll('.receive-label-photo').forEach((input) => input.addEventListener('change', async () => {
    const i = Number(input.dataset.i);
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    const status = host.querySelector(`.receive-label-status[data-i="${i}"]`);
    if (status) status.textContent = 'קורא את המדבקה...';
    try {
      const { parseLabelImage } = await import('../label-scan.js?v=647');
      const label = await parseLabelImage(file);
      const lotEl = host.querySelector(`.receive-lot[data-i="${i}"]`);
      const expEl = host.querySelector(`.receive-exp[data-i="${i}"]`);
      if (label.lot && lotEl) lotEl.value = label.lot;
      if (label.expiresAt && expEl) expEl.value = label.expiresAt;
      if (status) {
        status.textContent = label.lot || label.expiresAt
          ? `נקרא: ${label.lot ? `lot ${label.lot}` : ''}${label.lot && label.expiresAt ? ' · ' : ''}${label.expiresAt ? `תוקף ${label.expiresAt.split('-').reverse().join('.')}` : ''} — בדוק לפני קליטה`
          : 'לא הצלחתי לקרוא lot או תוקף — הזן ידנית';
      }
    } catch (err) {
      if (status) status.textContent = err.message || 'קריאת המדבקה נכשלה';
    }
  }));
  host.querySelector('#receive-save')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    if (btn.disabled) return;
    btn.disabled = true;
    let done = 0;
    try {
      for (let i = 0; i < rows.length; i += 1) {
        if (doneRows.has(i)) continue;
        if (!host.querySelector(`.receive-on[data-i="${i}"]`)?.checked) continue;
        const qty = Number(host.querySelector(`.receive-qty[data-i="${i}"]`)?.value);
        if (!(qty > 0)) continue;
        await receiveInventoryLot({
          rawMaterialId: rows[i].mat.id,
          qty,
          unit: rows[i].unit,
          packagingBatchNumber: host.querySelector(`.receive-lot[data-i="${i}"]`)?.value || '',
          expiresAt: host.querySelector(`.receive-exp[data-i="${i}"]`)?.value || null,
          supplierName,
          supplierId,
          invoiceNumber,
          invoiceDate,
          reason: `קליטה מחשבונית ${invoiceNumber || ''}`.trim(),
        });
        doneRows.add(i);
        host.querySelector(`.receive-row[data-i="${i}"]`)?.classList.add('is-received');
        done += 1;
      }
      requestAutoBackupNow().catch(() => {});
      showToast(done ? `נקלטו ${done} חומרים למחסן` : 'לא נקלט דבר');
      await onDone();
    } catch (err) {
      btn.disabled = false;
      showToast(err.message || 'הקליטה נכשלה');
    }
  });
}

async function renderReview(container, ctx) {
  return renderInvoiceReview(container, ctx);
}

function normSearch(text) {
  return String(text || '').toLowerCase().replace(/[״"׳'`\-_.,/()]/g, ' ').replace(/\s+/g, ' ').trim();
}

/** חומר מתאים לחיפוש — כל המילים צריכות להופיע בשם / מק״ט / קטגוריה */
export function materialMatchesSearch(material, query, categoryName = '') {
  const words = normSearch(query).split(' ').filter(Boolean);
  if (!words.length) return true;
  const hay = normSearch([material?.name, material?.sku, categoryName].filter(Boolean).join(' '));
  return words.every((w) => hay.includes(w));
}

/**
 * אפשרויות השיוך: דלג, צור חדש, התאמות מומלצות, ואז כל החומרים (גלם / אריזה / ניקיון) לפי קטגוריית ספק.
 * עם חיפוש — רק מה שמתאים, ושורת «בחר» בראש כדי שבחירה תמיד תירשם.
 */
export function renderMatchOptions(line, materials, categories = [], query = '') {
  const createLabel = `צור ${materialKindLabel(line.materialKind || guessMaterialKindFromLine(line))} חדש`;
  const catName = new Map((categories || []).map((c) => [Number(c.id), c.name]));
  const selectedId = line.action === 'link' ? Number(line.materialId) : null;
  const sel = (m) => (Number(m.id) === selectedId ? 'selected' : '');
  const searching = !!normSearch(query);
  const fits = (m) => materialMatchesSearch(m, query, catName.get(Number(m.supplierCategoryId)) || '');
  const matchIds = new Set((line.matches || []).map((h) => Number(h.material.id)));
  const hits = (line.matches || []).filter((h) => fits(h.material));
  const byCat = new Map();
  for (const m of materials || []) {
    if (matchIds.has(Number(m.id)) || !fits(m)) continue;
    const key = catName.get(Number(m.supplierCategoryId)) || 'ללא קטגוריה';
    if (!byCat.has(key)) byCat.set(key, []);
    byCat.get(key).push(m);
  }
  const groups = [...byCat.entries()]
    .map(([name, list]) => [name, list.sort((a, b) => String(a.name).localeCompare(String(b.name), 'he'))]);
  const total = hits.length + groups.reduce((n, [, list]) => n + list.length, 0);
  const selectedVisible = selectedId != null && (hits.some((h) => Number(h.material.id) === selectedId)
    || groups.some(([, list]) => list.some((m) => Number(m.id) === selectedId)));
  const out = [];
  if (searching) {
    out.push(`<option value="" ${selectedVisible ? '' : 'selected'}>${total ? `🔍 ${total} תוצאות — בחר מהרשימה` : '🔍 לא נמצא — נסה מילה אחרת'}</option>`);
  }
  out.push(`<option value="skip" ${!searching && line.action === 'skip' ? 'selected' : ''}>דלג</option>`);
  out.push(`<option value="create" ${!searching && line.action === 'create' ? 'selected' : ''}>${escapeHtml(createLabel)}</option>`);
  if (hits.length) {
    out.push(`<optgroup label="התאמות מומלצות">${hits.map((hit) => `
      <option value="${hit.material.id}" ${sel(hit.material)}>שייך ל«${escapeHtml(hit.material.name)}» (${escapeHtml(hit.reason || '')})</option>`).join('')}</optgroup>`);
  }
  for (const [name, list] of groups) {
    out.push(`<optgroup label="${escapeHtml(name)}">${list.map((m) => `
      <option value="${m.id}" ${sel(m)}>${escapeHtml(m.name)}${m.sku ? ` · ${escapeHtml(m.sku)}` : ''}</option>`).join('')}</optgroup>`);
  }
  return out.join('');
}

function matchPickerHTML(line, idx, materials, categories) {
  return `
      <input type="search" class="invoice-match-search" data-idx="${idx}" placeholder="🔍 חיפוש חומר גלם / אריזה / ניקיון…" autocomplete="off">
      <select class="invoice-match-select" data-idx="${idx}">${renderMatchOptions(line, materials, categories)}</select>`;
}

/** מק״ט שלא מוכר בחומר שנבחר — הצעה להוסיף אותו כמק״ט נוסף */
function newSkuHTML(line, idx, materials) {
  if (line.action !== 'link') return '';
  const mat = materials.find((m) => Number(m.id) === Number(line.materialId));
  if (!mat || !isNewSkuForMaterial(line, mat)) return '';
  return `
      <label class="invoice-new-sku-row form-hint">
        <input type="checkbox" class="invoice-add-sku" data-idx="${idx}" ${line.addAsSkuVariant !== false ? 'checked' : ''}>
        מק״ט חדש <strong>${escapeHtml(line.sku)}</strong> — הוסף כמק״ט נוסף ל«${escapeHtml(mat.name)}» (מק״ט ראשי: ${escapeHtml(mat.sku)}). המחיר שבמתכונים לא ישתנה.
      </label>`;
}

/** הצעת מחיר לק״ג לפני אישור — מה ייכנס לחומר אם מסמנים «עדכן מחיר» */
function invoicePriceSuggestionHTML(line, mat) {
  const plan = planInvoicePriceUpdate(line, mat);
  if (!(plan.unitPrice > 0)) return '';
  const pack = plan.packageWeightGrams || Number(mat.packageWeightGrams) || null;
  const perKg = plan.perKg != null
    ? `<strong>${formatMoney(plan.perKg)}/ק״ג</strong>${plan.explain ? ` (${escapeHtml(plan.explain)})` : ''}`
    : '';
  const stored = pack
    ? `${formatMoney(plan.unitPrice)} לאריזה של ${formatKgWeight(pack / 1000)}`
    : formatMoney(plan.unitPrice);
  return `<div class="form-hint invoice-price-suggestion">מחיר מוצע: ${perKg}${perKg ? ' · ' : ''}יישמר: ${stored}</div>`;
}

/** «צור חדש» כשיש במחסן חומר דומה — הצעה לשייך במקום ליצור כפילות */
function similarMaterialWarningHTML(line, idx) {
  if (line.action !== 'create') return '';
  const top = (line.matches || []).slice(0, 2);
  if (!top.length) return '';
  return `<div class="invoice-similar-warning">
      ⚠️ יש במחסן חומר דומה — עדיף לשייך אליו במקום ליצור כפילות:
      <div class="invoice-similar-btns">${top.map((h) => `
        <button type="button" class="btn btn-secondary btn-sm invoice-use-match" data-idx="${idx}" data-id="${h.material.id}">שייך ל«${escapeHtml(h.material.name)}»</button>`).join('')}
      </div>
    </div>`;
}

function renderLineCard(line, idx, materials, suppliers, categories = []) {
  const mat = skuCompareTarget(materials.find((m) => Number(m.id) === Number(line.materialId)), line);
  const rawMat = materials.find((m) => Number(m.id) === Number(line.materialId));
  const addingSku = line.action === 'link' && line.addAsSkuVariant !== false && rawMat && isNewSkuForMaterial(line, rawMat);
  const mismatch = !addingSku && line.price?.status === 'mismatch';
  const preview = computeInvoicePricePreview(line);
  const perKgHint = preview.packKg > 0 && preview.perKg != null && preview.basis !== 'per_kg'
    ? ` · ≈ ${formatMoney(preview.perKg)}/ק״ג`
    : '';
  return `
    <div class="invoice-line-card ${priceStatusClass(line.price?.status)}">
      <div class="invoice-line-title">${escapeHtml(line.name)}</div>
      <div class="form-hint">
        מק״ט ${escapeHtml(line.sku || '—')} · ${line.quantity || ''} ${escapeHtml(line.unit || '')}
        · אריזה ${line.packageWeightKg || '—'} ק״ג
        · ${formatMoney(line.unitPrice)} (${escapeHtml(priceBasisLabel(line.priceBasis))})${perKgHint}
        · ${escapeHtml(materialKindLabel(line.materialKind || guessMaterialKindFromLine(line)))}
      </div>
      ${mismatch ? `<div class="invoice-price-mismatch">מחיר לא תואם למה ששמור אצל הספק${line.price.direction === 'up' ? ' — עליית מחיר' : ''}</div>` : ''}
      ${newSkuHTML(line, idx, materials)}
      ${mat?.isSkuVariant ? `<div class="form-hint">מק״ט נוסף (${escapeHtml(mat.sku || '')}) — לא המחיר שבמתכונים</div>` : ''}
      ${mat ? `<div class="form-hint">שמור אצלנו: ${formatMoney(mat.unitPrice)}${mat.packageWeightGrams ? ` / ${formatKgWeight(mat.packageWeightGrams / 1000)}` : ''}${computePricePerKg(mat.unitPrice, mat.packageWeightGrams) != null ? ` · ${formatMoney(computePricePerKg(mat.unitPrice, mat.packageWeightGrams))}/ק״ג` : ''}</div>` : ''}
      ${mat && mismatch ? invoicePriceSuggestionHTML(line, mat) : ''}
      <label class="form-hint">שיוך</label>
      ${matchPickerHTML(line, idx, materials, categories)}
      ${mismatch ? `<label class="invoice-update-price-row"><input type="checkbox" class="invoice-update-price" data-idx="${idx}" ${line.updatePrice ? 'checked' : ''}> עדכן מחיר חומר גלם (יישמר בהיסטוריה)</label>` : ''}
      ${line.action === 'create' ? `<p class="form-hint">ייפתח ${escapeHtml(materialKindLabel(line.materialKind))} חדש רק אם אין התאמה קיימת.</p>` : ''}
      ${similarMaterialWarningHTML(line, idx)}
      ${rawMat && line.action === 'link' && !(Number(rawMat.unitPrice) > 0) && !rawMat.isFree
    ? '<div class="form-hint invoice-fill-price">💰 לחומר הזה עוד אין מחיר — המחיר מהחשבונית ייכנס אליו בשמירה, והמתכונים יתעדכנו.</div>'
    : ''}
    </div>`;
}
