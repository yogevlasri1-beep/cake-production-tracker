import {
  KG_UNIT, bindPackRow, isCountUnit, isKgUnit, packRowHTML, packsToKg, suggestedPackKg,
} from '../pack-weight.js?v=781';
import {
  getSuppliers, getRawMaterials, getSupplierCategories, getCombinedPriceHistory,
  sanitizeSku, sanitizeMinOrderQty, getMaterialSynonyms, computePricePerKg,
  packageWeightKgFromGrams, formatKgWeight, findMaterialSkuLineForInvoice, sanitizeSkuVariants,
  updateSupplier, isPackagingSupplierCategory, isCleaningSupplierCategory,
} from '../kitchen-db.js?v=781';
import { escapeHtml, showToast, formatMoney, formatDate, formatDateTime } from '../utils.js?v=781';
import { openModal, closeModal } from '../modal.js?v=781';
import {
  suggestMaterialMatches, suggestSupplierMatches, compareInvoicePrice,
  isFirstMaterialScan, extractPackageKgFromName, guessPriceBasis,
  isUnknownInvoiceSupplier, proposeSupplierFromInvoice, collectMaterialUpgradeFromLine,
  computeInvoicePricePreview, normalizeMaterialKind, materialKindLabel,
  guessMaterialKindFromLine, priceBasisLabel, planInvoicePriceUpdate, planInvoicePackUpdate, planInvoiceUnitsUpdate, sanitizeInvoiceUnitsPerPackage, isNewSkuForMaterial, invoiceReceivePlan,
  findDuplicateInvoiceScan, defaultInvoicePriceUpdate, planSupplierUpdateFromInvoice,
} from '../invoice-match.js?v=781';
import { parseInvoiceFiles, getInvoiceAiKey, setInvoiceAiKey } from '../invoice-ai.js?v=781';
import {
  listInvoiceScans, getInvoiceScan, saveInvoiceScan, applyInvoiceLine, createSupplierFromInvoice,
  updateInvoiceScan, detachInvoiceNameFromMaterial,
  setInvoiceScanReceiveStatus, markInvoiceScanLineReceived, listInvoiceScanReceiveLines,
} from '../invoice-scan-db.js?v=781';
import { requestAutoBackupNow } from '../backup-service.js?v=781';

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
    ...priceDefaults(price),
    supplierId,
  };
}

/** «עדכן מחיר» מסומן כשהמחיר שונה — אלא אם הקפיצה לא הגיונית */
function priceDefaults(price) {
  const d = defaultInvoicePriceUpdate(price);
  return { updatePrice: d.updatePrice, priceSuspicious: d.suspicious };
}

/** חישוב מחדש של השוואת המחיר אחרי שינוי פרטים/שיוך (בלי לדרוס V שהמשתמש סימן בעצמו) */
function refreshLinePrice(line, materials) {
  const mat = materials.find((m) => Number(m.id) === Number(line.materialId));
  line.price = mat ? compareInvoicePrice(line, skuCompareTarget(mat, line)) : { status: 'unknown' };
  const d = priceDefaults(line.price);
  line.priceSuspicious = d.priceSuspicious;
  if (!line.updatePriceTouched) line.updatePrice = d.updatePrice;
}

/** כמה קבצים → תור חשבוניות: כל תמונה חשבונית נפרדת, או כולם עמודים של חשבונית אחת */
export function buildInvoiceQueue(files = [], { separate = true } = {}) {
  const list = [...(files || [])].filter(Boolean);
  if (!list.length) return [];
  return separate ? list.map((f) => [f]) : [list];
}

/**
 * אריזות ישנות בלי packagingKind (נוצרו לפני השדה) — מסמנים לפי הקטגוריה «אריזות»,
 * כדי שהשוואת מחיר ליחידה ו«יח׳ בקרטון» יעבדו גם להן (עותק לתצוגה בלבד, לא נשמר).
 */
export function markPackagingMaterials(materials = [], categories = []) {
  const packCats = new Set((categories || []).filter((c) => isPackagingSupplierCategory(c)).map((c) => String(c.id)));
  return (materials || []).map((m) => (m && !m.packagingKind && packCats.has(String(m.supplierCategoryId))
    ? { ...m, packagingKind: 'carton' } : m));
}

/** 🔍 בדיקה מול החשבוניות — רשימת אי-התאמות עם «תקן» לכל שורה ו«תקן הכל» */
async function openScanAuditModal(container) {
  const { loadScanAudit, applyScanAuditIssue } = await import('../invoice-scan-audit.js?v=781');
  let issues = await loadScanAudit();
  const kindLabel = { fix: '', 'fill-sku': 'מק״ט חסר בחומר', 'add-sku': 'מק״ט חדש — להוסיף?', 'dup-material': 'כפילות' };
  const rowHTML = (it, i) => `
      <div class="scan-audit-row${it.needsDecision ? ' needs-decision' : ''}">
        <div class="scan-audit-main">
          <div class="scan-audit-title"><strong>${escapeHtml(it.materialName)}</strong>${it.supplierName ? ` · ${escapeHtml(it.supplierName)}` : ''}${it.sku ? ` · מק״ט ${escapeHtml(it.sku)}` : ''}${kindLabel[it.kind] ? ` <span class="scan-audit-kind">${kindLabel[it.kind]}</span>` : ''}</div>
          <div class="scan-audit-diff"><span class="scan-audit-now">${escapeHtml(it.currentText)}</span> → <strong>${escapeHtml(it.proposedText)}</strong></div>
          ${it.invoiceDate ? `<div class="form-hint scan-audit-src">חשבונית ${escapeHtml(it.invoiceNumber || '')} · ${formatDate(it.invoiceDate)} · «${escapeHtml(it.invoiceName)}»</div>` : ''}
        </div>
        ${it.kind === 'dup-material' ? '' : `<button type="button" class="btn ${it.needsDecision ? 'btn-secondary' : 'btn-primary'} btn-sm scan-audit-fix" data-i="${i}">${it.kind === 'add-sku' ? '+ הוסף' : 'תקן'}</button>`}
      </div>`;
  const render = () => {
    const auto = issues.filter((it) => !it.needsDecision);
    openModal({
      title: '🔍 בדיקה מול החשבוניות',
      modalClass: 'modal-scan-audit',
      bodyHTML: issues.length
        ? `<p class="form-hint" style="margin:0 0 6px">החשבונית האחרונה של כל מק״ט מול מה ששמור. המק״ט קובע: מק״ט זהה מתעדכן לפי החשבונית (מחיר ראשי נרשם בהיסטוריה).</p>
          <div class="scan-audit-list">${issues.map(rowHTML).join('')}</div>`
        : '<p class="report-empty">✅ הכל תואם לחשבוניות</p>',
      footerHTML: `
        <button type="button" class="btn btn-secondary modal-cancel">סגור</button>
        ${auto.length ? `<button type="button" class="btn btn-primary" id="scan-audit-all">תקן הכל (${auto.length})</button>` : ''}`,
    });
    document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);
    document.querySelectorAll('.scan-audit-fix').forEach((btn) => btn.addEventListener('click', async () => {
      if (btn.disabled) return;
      btn.disabled = true;
      try {
        await applyScanAuditIssue(issues[Number(btn.dataset.i)]);
        showToast('תוקן ✓');
        requestAutoBackupNow().catch(() => {});
        issues = await loadScanAudit();
        render();
      } catch (err) {
        btn.disabled = false;
        showToast(err.message || 'שגיאה');
      }
    }));
    document.getElementById('scan-audit-all')?.addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      if (btn.disabled) return;
      btn.disabled = true;
      let done = 0;
      try {
        for (const it of auto) { await applyScanAuditIssue(it); done += 1; }
        showToast(`תוקנו ${done} מק״טים ✓`);
      } catch (err) {
        showToast(`${done} תוקנו · ${err.message || 'שגיאה'}`);
      }
      requestAutoBackupNow().catch(() => {});
      issues = await loadScanAudit();
      render();
    });
  };
  render();
  void container;
}

export async function renderInvoiceScan(container, { pendingQueue = [], pendingTotal = 0 } = {}) {
  const [suppliers, rawMaterials, categories, scans] = await Promise.all([
    getSuppliers(),
    getRawMaterials(),
    getSupplierCategories(),
    listInvoiceScans(),
  ]);
  const materials = markPackagingMaterials(rawMaterials, categories);
  const unscanedCount = materials.filter((m) => isFirstMaterialScan(m)).length;
  const pendingReceive = scans.filter((scan) => scan.receiveStatus === 'pending');

  container.innerHTML = `
    <section class="card invoice-scan-card">
      <h3 class="card-title">סריקת חשבונית</h3>
      <p class="form-hint invoice-scan-intro">צלם או העלה (תמונה / PDF) — ה-AI מחלץ שורות ומציע שיוך לחומרים קיימים.${unscanedCount ? ` <strong>${unscanedCount}</strong> חומרים עוד לא נסרקו.` : ''}</p>
      <div class="invoice-scan-upload">
        <label class="btn btn-primary invoice-file-btn">
          📷 צלם
          <input type="file" id="invoice-camera" accept="image/*" capture="environment" hidden>
        </label>
        <label class="btn btn-primary invoice-file-btn">
          🖼 קבצים
          <input type="file" id="invoice-files" accept="image/*,application/pdf" multiple hidden>
        </label>
        <button type="button" class="btn btn-secondary invoice-file-btn" id="invoice-paste-btn">📋 טקסט</button>
      </div>
      <div id="invoice-file-list" class="invoice-file-list"></div>
      <label class="form-hint invoice-pages-toggle" id="invoice-pages-row" hidden>
        <input type="checkbox" id="invoice-same-invoice"> כל הקבצים הם עמודים של אותה חשבונית
      </label>
      <p class="form-hint" id="invoice-file-names"></p>
      <button type="button" class="btn btn-primary" id="invoice-parse-btn" style="width:100%" disabled>חלץ מהמסמך</button>
      <p class="form-hint" id="invoice-parse-status"></p>
      ${pendingReceive.length ? `<div class="invoice-receive-pending">
        ${pendingReceive.slice(0, 3).map((scan) => `
          <button type="button" class="btn btn-secondary btn-sm invoice-receive-resume" data-receive-scan="${scan.id}">📦 המשך קליטה למחסן · ${escapeHtml(scan.supplierName || 'ספק')} ${escapeHtml(scan.invoiceNumber || '')}</button>`).join('')}
      </div>` : ''}
    </section>
    <section class="card" id="invoice-review-host"></section>
    <section class="card invoice-history-card">
      <div class="invoice-history-head">
        <h3 class="card-title">סריקות קודמות${scans.length ? ` (${scans.length})` : ''}</h3>
        ${scans.length ? '<button type="button" class="btn btn-secondary btn-sm" id="invoice-audit-btn" title="משווה כל מק״ט לחשבונית האחרונה שלו">🔍 בדיקה מול החשבוניות</button>' : ''}
      </div>
      ${scans.length
    ? `<p class="form-hint" style="margin:0 0 6px">לחיצה על סריקה — רואים מה שויך, ואפשר <strong>✏️ לשנות שיוכים</strong>.</p>${renderHistory(scans, suppliers)}`
    : '<p class="report-empty">אין סריקות במכשיר הזה עדיין</p>'}
    </section>
    <details class="card invoice-ai-key-card">
      <summary>⚙️ מפתח AI (רק אם הסריקה לא עובדת)</summary>
      <p class="form-hint" style="line-height:1.5;margin:8px 0">
        אם אין מפתח בשרת, אפשר מפתח Gemini מקומי (נשמר במכשיר בלבד).
        משיגים בחינם ב־<a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener">Google AI Studio</a>.
      </p>
      <div class="form-group">
        <input type="password" id="invoice-ai-key" placeholder="מפתח Gemini" autocomplete="off">
      </div>
      <button type="button" class="btn btn-secondary btn-sm" id="invoice-ai-save">שמור מפתח</button>
    </details>`;

  const fileInput = document.getElementById('invoice-files');
  const cameraInput = document.getElementById('invoice-camera');
  const listEl = document.getElementById('invoice-file-list');
  const pagesRow = document.getElementById('invoice-pages-row');
  const sameBox = document.getElementById('invoice-same-invoice');
  const parseBtn = document.getElementById('invoice-parse-btn');
  const namesEl = document.getElementById('invoice-file-names');
  const statusEl = document.getElementById('invoice-parse-status');
  let chosenFiles = [];

  document.getElementById('invoice-audit-btn')?.addEventListener('click', () => openScanAuditModal(container));
  container.querySelectorAll('[data-receive-scan]').forEach((b) => b.addEventListener('click', () => {
    openScanReceive(container, Number(b.dataset.receiveScan));
  }));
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
      const receiveInfo = await listInvoiceScanReceiveLines(scan.id);
      const receivedIds = new Set((receiveInfo?.items || []).filter((x) => x.received).map((x) => x.lineId));
      const toReceive = (receiveInfo?.items || []).filter((x) => !x.received).length;
      openModal({
        title: `חשבונית ${escapeHtml(scan.invoiceNumber || '')}`.trim() || 'סריקה',
        bodyHTML: `
          <p class="form-hint">${escapeHtml(scan.supplierName || '')} · ${escapeHtml(formatDateTime(scan.scannedAt))}</p>
          <div class="invoice-history-lines">
            ${(scan.lines || []).map((line) => `
              <div class="invoice-history-line">
                <strong>${escapeHtml(line.name)}</strong>
                <span>${line.quantity || ''} ${escapeHtml(line.unit || '')} · ${formatMoney(line.unitPrice)} · ${(() => {
    const m = line.materialId ? materials.find((x) => Number(x.id) === Number(line.materialId)) : null;
    if (line.action === 'skip' || line.action === 'review' || !line.materialId) return 'דולג';
    return m ? `→ «${escapeHtml(m.name)}»${receivedIds.has(line.id) ? ' · 📦 נקלט' : ''}` : '→ חומר שנמחק';
  })()}</span>
              </div>`).join('')}
          </div>`,
        footerHTML: `<button type="button" class="btn btn-secondary modal-cancel">סגור</button>
          ${toReceive ? `<button type="button" class="btn btn-primary" id="invoice-receive-btn">📦 ${scan.receiveStatus === 'pending' ? 'המשך קליטה' : 'קליטה למחסן'}</button>` : ''}
          <button type="button" class="btn ${toReceive ? 'btn-secondary' : 'btn-primary'}" id="invoice-reedit-btn">✏️ שנה שיוכים</button>`,
      });
      document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);
      document.getElementById('invoice-receive-btn')?.addEventListener('click', async () => {
        closeModal();
        await openScanReceive(container, scan.id);
      });
      document.getElementById('invoice-reedit-btn')?.addEventListener('click', async () => {
        closeModal();
        await openScanForReedit(container, scan.id, { suppliers, materials, categories });
      });
    });
  });
}

/** קליטה למחסן של סריקה שמורה — גם אחרי יציאה מהאפליקציה באמצע הקליטה */
async function openScanReceive(container, scanId) {
  const host = document.getElementById('invoice-review-host');
  if (!host) return;
  await renderReceivePanel(host, { scanId, onDone: () => renderInvoiceScan(container) });
}

/** פתיחת סריקה ישנה לתיקון: אותן שורות, עם השיוכים שנבחרו אז — אפשר לשנות ולשמור */
async function openScanForReedit(container, scanId, { suppliers, materials, categories }) {
  const scan = await getInvoiceScan(scanId);
  if (!scan) {
    showToast('הסריקה לא נמצאה');
    return;
  }
  const freshMaterials = markPackagingMaterials(await getRawMaterials(), categories);
  const supplierId = scan.supplierId || null;
  const drafts = (scan.lines || []).map((saved) => {
    const base = lineDraftFromParsed({
      name: saved.name, sku: saved.sku, quantity: saved.quantity, unit: saved.unit,
      packageWeightKg: saved.packageWeightKg, unitsPerPackage: saved.unitsPerPackage, unitPrice: saved.unitPrice, lineTotal: saved.lineTotal,
      priceBasis: saved.priceBasis || undefined, materialKind: saved.materialKind || undefined,
    }, freshMaterials, suppliers, supplierId);
    if (saved.priceBasis) base.priceBasis = saved.priceBasis;
    if (saved.materialKind) base.materialKind = saved.materialKind;
    const mat = saved.materialId ? freshMaterials.find((m) => Number(m.id) === Number(saved.materialId)) : null;
    if (mat && saved.action !== 'skip') {
      base.action = 'link';
      base.materialId = mat.id;
      base.price = compareInvoicePrice(base, skuCompareTarget(mat, base));
    } else {
      base.action = 'skip';
      base.materialId = null;
      base.price = { status: 'unknown' };
    }
    base.firstScan = false;
    base.updatePrice = false;
    base.savedLineId = saved.id;
    base.savedOriginal = { action: base.action, materialId: base.materialId, details: lineDetailsKey(base) };
    return base;
  });
  const parsed = {
    supplierName: scan.supplierName, invoiceNumber: scan.invoiceNumber, invoiceDate: scan.invoiceDate,
    notes: scan.notes, lines: drafts,
  };
  await renderReview(container, {
    parsed, drafts, suppliers, materials: freshMaterials, categories, supplierId, files: [],
    reedit: { scanId: scan.id },
  });
  document.getElementById('invoice-review-host')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function renderHistory(scans, suppliers) {
  const supName = (scan) => suppliers.find((s) => Number(s.id) === Number(scan.supplierId))?.name
    || scan.supplierName
    || 'ללא ספק';
  const row = (scan) => `
        <button type="button" class="invoice-history-row" data-open-scan="${scan.id}">
          <span class="invoice-history-sup">${escapeHtml(supName(scan))}</span>
          <span class="invoice-history-meta">${escapeHtml(/^\d{4}-\d{2}-\d{2}/.test(scan.invoiceDate || '') ? formatDate(scan.invoiceDate) : (scan.invoiceDate || formatDate(scan.scannedAt)))} · ${escapeHtml(scan.invoiceNumber || 'בלי מספר')} · ${scan.lineCount || 0} שורות${scan.editedAt ? ' · ✏️' : ''}${scan.receiveStatus === 'pending' ? ' · 📦 ממתינה לקליטה' : ''}</span>
        </button>`;
  const first = scans.slice(0, 8);
  const rest = scans.slice(8);
  return `<div class="invoice-history-list">${first.map(row).join('')}</div>
    ${rest.length ? `<details class="invoice-history-more"><summary>עוד ${rest.length} סריקות</summary>
      <div class="invoice-history-list">${rest.map(row).join('')}</div></details>` : ''}`;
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
  refreshLinePrice(wizard, materials);
}

function renderNewSupplierCard(draft, categories, parsed, { created = false, suggestions = [] } = {}) {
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
      ${suggestions.length ? `
      <div class="invoice-sup-suggest">
        <strong>אולי זה ספק שכבר קיים אצלך?</strong>
        <div class="invoice-similar-btns">${suggestions.map((h) => `
          <button type="button" class="btn btn-primary btn-sm new-sup-pick" data-id="${h.supplier.id}">✓ זה «${escapeHtml(h.supplier.name)}»</button>`).join('')}
        </div>
        <p class="form-hint" style="margin:4px 0 0">הספק הקיים יקבל את השם מהחשבונית ואת הפרטים (ח.פ., טלפון, כתובת). השם שלו נשמר ככינוי.</p>
      </div>` : ''}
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
  const reedit = ctx.reedit || null;
  const firstQueue = reedit ? [] : drafts.filter((d) => d.action !== 'skip' && (d.firstScan || !d.materialId));
  let wizardIndex = 0;

  /** ספק קיים ← השם המקצועי מהחשבונית (השם הקודם נשמר ככינוי) + פרטים חסרים */
  const applyInvoiceDetailsToSupplier = async (sid) => {
    const sup = suppliers.find((x) => String(x.id) === String(sid));
    if (!sup) return;
    const patch = planSupplierUpdateFromInvoice(sup, supplierDraft);
    if (!Object.keys(patch).length) return;
    try {
      await updateSupplier(sup.id, patch);
      Object.assign(sup, patch);
      showToast(patch.name ? `הספק עודכן: «${patch.name}» (השם «${patch.synonyms?.slice(-1)[0] || ''}» נשמר ככינוי)` : 'פרטי הספק עודכנו מהחשבונית');
    } catch (err) {
      showToast(err.message || 'עדכון הספק נכשל');
    }
  };

  const paint = async () => {
    const supplierOpts = [`<option value="">לא זוהה / בחר ספק</option>`]
      .concat(suppliers.map((s) => `<option value="${s.id}" ${String(s.id) === String(supplierId) ? 'selected' : ''}>${escapeHtml(s.name)}</option>`))
      .join('');
    const wizard = firstQueue[wizardIndex];
    const wizardMat = wizard ? materials.find((m) => Number(m.id) === Number(wizard.materialId)) : null;
    const wizardHist = wizardMat ? await getCombinedPriceHistory(wizardMat.id) : [];
    const wizardUnknown = wizard && !wizard.materialId;
    const duplicate = reedit ? null : findDuplicateInvoiceScan(await listInvoiceScans(), {
      supplierId, supplierName: parsed.supplierName, invoiceNumber: parsed.invoiceNumber,
    });

    host.innerHTML = `
      <h3 class="card-title">${reedit ? `✏️ תיקון סריקה — חשבונית ${escapeHtml(parsed.invoiceNumber || '')}` : 'בדיקה לפני שמירה'}</h3>
      ${reedit ? '<p class="form-hint invoice-reedit-hint">שנה את השיוך בשורות שטעית בהן ולחץ «שמור תיקונים». רק שורות ששונו יתעדכנו. המלאי לא נקלט שוב. בחומר הקודם יוסר שם החשבונית; אם נכנס אליו מחיר שגוי — מתקנים אותו בפרופיל החומר.</p>' : ''}
      ${createSupplierOpen ? renderNewSupplierCard(supplierDraft, categories, parsed, {
    suggestions: suggestSupplierMatches(parsed.supplierName, suppliers, { vatId: parsed.supplierVatId, limit: 3 }),
  }) : ''}
      ${createdNewSupplier && !createSupplierOpen ? renderNewSupplierCard(supplierDraft, categories, parsed, { created: true }) : ''}
      <div class="form-group">
        <label>ספק (מהחשבונית: ${escapeHtml(parsed.supplierName || 'לא זוהה')})</label>
        <select id="invoice-supplier">${supplierOpts}</select>
        ${supplierUpdatePromptHTML(suppliers.find((x) => String(x.id) === String(supplierId)), supplierDraft, createdNewSupplier)}
        ${!createSupplierOpen && !createdNewSupplier && parsed.supplierName && !supplierId ? `
          <button type="button" class="btn btn-secondary" id="new-sup-reopen" style="width:100%;margin-top:8px">צור ספק חדש מהחשבונית</button>` : ''}
      </div>
      <p class="form-hint">חשבונית ${escapeHtml(parsed.invoiceNumber || '—')} · ${escapeHtml(parsed.invoiceDate || '—')}</p>
      ${duplicate ? `<div class="invoice-duplicate-warning">⚠️ החשבונית הזו כבר נסרקה ב-${escapeHtml(formatDateTime(duplicate.scannedAt))}${duplicate.supplierName ? ` (${escapeHtml(duplicate.supplierName)})` : ''}. שמירה נוספת תעדכן מחירים ותקלוט למחסן שוב.</div>` : ''}
      ${wizard && !reedit ? `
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
        </div>` : ''}
      <div class="invoice-lines">
        ${drafts.map((line, idx) => renderLineCard(line, idx, materials, suppliers, categories)).join('')}
      </div>
      <button type="button" class="btn btn-primary" id="invoice-save" style="width:100%;margin-top:12px">${reedit ? '💾 שמור תיקונים' : (duplicate ? 'שמור בכל זאת' : 'שמור סריקה והחל שינויים')}</button>
      ${reedit ? '<button type="button" class="btn btn-secondary" id="invoice-reedit-receive" style="width:100%;margin-top:8px">📦 קליטה למחסן (לפי השיוכים השמורים)</button>' : ''}
      ${reedit ? '<button type="button" class="btn btn-secondary" id="invoice-reedit-cancel" style="width:100%;margin-top:8px">ביטול</button>' : ''}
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
          refreshLinePrice(line, materials);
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
        const line = drafts[Number(box.dataset.idx)];
        line.updatePrice = box.checked;
        line.updatePriceTouched = true;
      });
    });
    // ✏️ כל הפרטים של השורה — נשמרים בשורה ומחשבים מחדש את המחיר
    host.querySelectorAll('.invoice-line-edit').forEach((box) => {
      box.addEventListener('toggle', () => { drafts[Number(box.dataset.idx)].editOpen = box.open; });
    });
    host.querySelectorAll('.inv-edit').forEach((input) => {
      input.addEventListener('change', () => {
        readWizardEdits(wizard, materials);
        supplierDraft = readSupplierDraftFromForm(supplierDraft);
        const line = drafts[Number(input.dataset.idx)];
        applyLineDetailEdit(line, input.dataset.field, input.value);
        refreshLinePrice(line, materials);
        line.editOpen = true;
        paint();
      });
    });
    host.querySelector('#sup-apply-invoice')?.addEventListener('click', async () => {
      supplierDraft = readSupplierDraftFromForm(supplierDraft);
      readWizardEdits(wizard, materials);
      await applyInvoiceDetailsToSupplier(supplierId);
      paint();
    });
    host.querySelectorAll('.new-sup-pick').forEach((btn) => {
      btn.addEventListener('click', async () => {
        supplierDraft = readSupplierDraftFromForm(supplierDraft);
        readWizardEdits(wizard, materials);
        supplierId = btn.dataset.id;
        drafts.forEach((d) => { d.supplierId = supplierId; });
        createSupplierOpen = false;
        await applyInvoiceDetailsToSupplier(supplierId);
        paint();
      });
    });
    host.querySelector('#invoice-skip-invoice')?.addEventListener('click', () => {
      renderInvoiceScan(container, { pendingQueue: ctx.queueRest || [], pendingTotal: ctx.queueTotal || 0 });
    });
    host.querySelector('#invoice-reedit-receive')?.addEventListener('click', () => {
      renderReceivePanel(host, { scanId: reedit.scanId, onDone: () => renderInvoiceScan(container) });
    });
    host.querySelector('#invoice-reedit-cancel')?.addEventListener('click', () => {
      renderInvoiceScan(container);
    });
    host.querySelector('#invoice-save')?.addEventListener('click', async () => {
      supplierDraft = readSupplierDraftFromForm(supplierDraft);
      readWizardEdits(wizard, materials);
      if (reedit) {
        const btn = host.querySelector('#invoice-save');
        btn.disabled = true;
        try {
          let changed = 0;
          for (const line of drafts) {
            const orig = line.savedOriginal || {};
            const moved = orig.action !== line.action || Number(orig.materialId || 0) !== Number(line.materialId || 0);
            const priceFix = line.updatePrice && line.price?.status === 'mismatch';
            const detailsChanged = orig.details != null && orig.details !== lineDetailsKey(line);
            if (!moved && !priceFix && !detailsChanged) continue;
            changed += 1;
            if (moved && orig.materialId && Number(orig.materialId) !== Number(line.materialId || 0)) {
              await detachInvoiceNameFromMaterial(orig.materialId, line.name);
            }
            if (line.action === 'skip' || line.action === 'review') continue;
            const res = await applyInvoiceLine(line, {
              supplierId,
              categories,
              updatePrice: priceFix,
              invoiceDate: parsed.invoiceDate,
              invoiceNumber: parsed.invoiceNumber,
            });
            if (res?.materialId) {
              line.materialId = res.materialId;
              if (line.action === 'create') line.action = 'link';
            }
          }
          await updateInvoiceScan(reedit.scanId, {
            supplierId,
            supplierName: parsed.supplierName,
            lines: drafts,
          });
          requestAutoBackupNow().catch(() => {});
          showToast(changed ? `התיקונים נשמרו · ${changed} שורות עודכנו` : 'לא שונה כלום');
          await renderInvoiceScan(container);
        } catch (err) {
          btn.disabled = false;
          showToast(err.message || 'שמירת התיקונים נכשלה');
        }
        return;
      }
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
          if (res?.materialId) {
            if (line.action === 'link' || line.action === 'create') line.materialId = res.materialId;
            received.push({ line, materialId: res.materialId });
          }
        }
        if (addedSkus.length) showToast(`נוספו מק״טים חדשים לחומרים קיימים: ${addedSkus.join(', ')}`);
        if (variantUpdates.length) {
          showToast(`עודכן מחיר של מק״ט שאינו ברירת המחדל (${variantUpdates.map((v) => v.sku || v.name).join(', ')}) — בפרופיל החומר אפשר להפוך אותו לברירת מחדל`);
        }
        let thumbnail = '';
        if (files?.[0] && String(files[0].type || '').startsWith('image/')) {
          try {
            const { compressInvoiceFile } = await import('../invoice-ai.js?v=781');
            const part = await compressInvoiceFile(files[0], { maxEdge: 480, quality: 0.5 });
            thumbnail = part.dataUrl;
          } catch { /* ignore */ }
        }
        const savedScanId = await saveInvoiceScan({
          supplierId,
          supplierName: parsed.supplierName,
          invoiceNumber: parsed.invoiceNumber,
          invoiceDate: parsed.invoiceDate,
          notes: parsed.notes,
          thumbnail,
          fileName: files?.[0]?.name || '',
          lines: drafts,
        });
        // הקליטה למחסן נשמרת כ«ממתינה» — אם יוצאים מהאפליקציה באמצע, ממשיכים אחר כך מהסריקה השמורה
        if (received.length) await setInvoiceScanReceiveStatus(savedScanId, 'pending');
        requestAutoBackupNow().catch(() => {});
        const rest = ctx.queueRest || [];
        const goNext = async () => {
          if (rest.length) showToast(`עוברים לחשבונית הבאה (${rest.length} נשארו)`);
          await renderInvoiceScan(container, { pendingQueue: rest, pendingTotal: ctx.queueTotal || 0 });
        };
        showToast('הסריקה נשמרה');
        if (received.length) {
          await renderReceivePanel(host, { scanId: savedScanId, onDone: goNext });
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

/**
 * קליטה למחסן של סריקה שמורה: מה הגיע, עם lot, תאריך ייצור ותוקף לכל שורה.
 * נפתח אחרי שמירת חשבונית, וגם אחר כך מהסריקה השמורה — מה שהוזן נשמר במכשיר עד הקליטה,
 * ושורה שכבר נקלטה לא נקלטת שוב.
 */
const RECEIVE_DRAFT_PREFIX = 'invoiceReceiveDraft:';

function readReceiveDraft(scanId) {
  try {
    const raw = localStorage.getItem(`${RECEIVE_DRAFT_PREFIX}${scanId}`);
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeReceiveDraft(scanId, draft) {
  try { localStorage.setItem(`${RECEIVE_DRAFT_PREFIX}${scanId}`, JSON.stringify(draft)); } catch { /* מלא */ }
}

function clearReceiveDraft(scanId) {
  try { localStorage.removeItem(`${RECEIVE_DRAFT_PREFIX}${scanId}`); } catch { /* ignore */ }
}

function shortIsoDate(iso) {
  const s = String(iso || '').slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s.split('-').reverse().join('.') : '';
}

/**
 * חשבונית ביחידות («1500 יח׳») וחומר שהמלאי שלו בק״ג: מתרגמים לפי היחידה שבה קונים (המשקל שליד המחיר),
 * והאפשרות השנייה — לפי משקל השק שנשמר במלאי.
 */
export function stockReceivePlan(line, mat, bal, { isPack = false } = {}) {
  const guess = invoiceReceivePlan(line);
  if (!guess || isPack || !isCountUnit(guess.unit) || !bal || !isKgUnit(bal.unit)) return guess;
  const opt = (kgEach) => ({ qty: packsToKg(guess.qty, kgEach), how: `${guess.qty} ${guess.unit} × ${kgEach} ק״ג` });
  const weights = [...new Set([Number(mat?.packageWeightGrams) / 1000, Number(bal.unitKg)].filter((n) => n > 0))];
  if (!weights.length) return guess;
  return { ...opt(weights[0]), unit: bal.unit, ...(weights[1] ? { alt: opt(weights[1]) } : {}) };
}

export async function renderReceivePanel(host, { scanId, onDone }) {
  const { getInventoryBalanceForMaterial, receiveInventoryLot } = await import('../inventory-db.js?v=781');
  const { db } = await import('../db.js?v=781');
  const data = await listInvoiceScanReceiveLines(scanId);
  if (!data) {
    showToast('הסריקה לא נמצאה');
    return onDone();
  }
  const { scan } = data;
  const supplierId = scan.supplierId || null;
  const supplierName = scan.supplierName || '';
  const invoiceNumber = scan.invoiceNumber || '';
  const invoiceDate = scan.invoiceDate || '';
  const draft = readReceiveDraft(scanId);
  const rows = [];
  for (const { line, lineId, materialId, received } of data.items) {
    const mat = await db.rawMaterials.get(Number(materialId));
    if (!mat) continue;
    const bal = await getInventoryBalanceForMaterial(mat.id);
    const isPack = !!mat.packagingKind || ['packaging', 'cleaning'].includes(line.materialKind);
    const guess = stockReceivePlan(line, mat, bal, { isPack });
    let qty = guess?.qty ?? '';
    let unit = guess?.unit || mat.unit || '';
    let note = '';
    if (bal && Number(bal.qtyOnHand) > 0 && bal.unit && guess && bal.unit !== guess.unit) {
      note = `במלאי נספר ב«${bal.unit}» — הזן כמות ב${bal.unit}`;
      unit = bal.unit;
      qty = '';
    }
    const saved = draft[lineId] || null;
    if (saved?.kgEach) unit = KG_UNIT;
    // לא ידוע כמה שוקלת כל יחידה — אפשר לרשום שקים × ק״ג
    const packs = !isPack && !note && !(Number(bal?.qtyOnHand) > 0) && !guess?.how && (isCountUnit(unit) || !!saved?.kgEach);
    rows.push({
      packs, packCount: saved?.packs || '', kgEach: saved?.kgEach || null, kgHint: suggestedPackKg(mat, bal),
      mat, line, lineId, unit, note, received, isPack,
      plan: note ? null : guess,
      onHand: bal ? Number(bal.qtyOnHand) || 0 : 0,
      on: saved ? !!saved.on : (!received && qty !== ''),
      qty: saved && saved.qty != null ? saved.qty : qty,
      lot: saved?.lot || '',
      prod: saved?.prod || '',
      exp: saved?.exp || '',
    });
  }
  for (const r of rows) {
    // בטיוטה נבחרה האפשרות השנייה — מציגים אותה כנבחרת
    if (r.plan?.alt && Number(r.qty) === r.plan.alt.qty) r.plan = { ...r.plan, ...r.plan.alt, alt: { qty: r.plan.qty, how: r.plan.how } };
  }
  if (!rows.length) {
    showToast('אין בחשבונית הזו שורות לקליטה');
    return onDone();
  }
  const waiting = rows.filter((r) => !r.received).length;
  host.innerHTML = `
    <h3 class="card-title">📦 קליטה למחסן</h3>
    <p class="form-hint">חשבונית ${escapeHtml(invoiceNumber || '—')} · ${escapeHtml(supplierName)}. סמן מה הגיע, ואם יש — מספר lot, תאריך ייצור ותוקף.
      ${waiting ? 'מה שתזין נשמר במכשיר — אפשר לצאת ולחזור דרך «סריקות קודמות».' : 'כל השורות כבר נקלטו.'}</p>
    <div class="receive-list">
      ${rows.map((r, i) => (r.received ? `
        <div class="receive-row is-received" data-i="${i}">
          <div class="receive-row-head">
            <strong>${escapeHtml(r.mat.name)}</strong>
            <span class="form-hint">✅ נקלט${shortIsoDate(r.received.at) ? ` ב-${shortIsoDate(r.received.at)}` : ''}${r.received.qty ? ` · ${r.received.qty} ${escapeHtml(r.received.unit || '')}` : ''}</span>
          </div>
        </div>` : `
        <div class="receive-row" data-i="${i}">
          <label class="receive-row-head">
            <input type="checkbox" class="receive-on" data-i="${i}" ${r.on ? 'checked' : ''}>
            <strong>${escapeHtml(r.mat.name)}</strong>
            <span class="form-hint">${r.onHand ? `במלאי: ${r.onHand} ${escapeHtml(r.unit)}` : ''}</span>
          </label>
          <div class="receive-row-fields">
            <div class="form-group"><label>כמות (<span class="receive-unit" data-i="${i}">${escapeHtml(r.unit)}</span>)</label>
              <input type="number" step="0.001" min="0" class="receive-qty" data-i="${i}" value="${escapeAttr(String(r.qty))}"></div>
            <div class="form-group"><label>מספר lot</label>
              <input type="text" class="receive-lot" data-i="${i}" maxlength="80" placeholder="אין? מספיק תוקף" value="${escapeAttr(r.lot)}"></div>
            <div class="form-group"><label>תאריך ייצור</label>
              <input type="date" class="receive-prod" data-i="${i}" value="${escapeAttr(r.prod)}"></div>
            <div class="form-group"><label>תוקף</label>
              <input type="date" class="receive-exp" data-i="${i}" value="${escapeAttr(r.exp)}"></div>
          </div>
          ${r.packs ? `<div class="receive-packs" data-i="${i}">${packRowHTML({ packs: r.packCount, kgEach: r.kgEach || r.kgHint || '' })}</div>` : ''}
          ${r.plan?.how ? `<div class="receive-calc">חושב: <bdi>${escapeHtml(r.plan.how)}</bdi>${r.plan.alt ? `
            <button type="button" class="btn btn-secondary btn-sm receive-alt" data-i="${i}" data-qty="${r.plan.alt.qty}"><span>או ${r.plan.alt.qty} ק״ג (<bdi>${escapeHtml(r.plan.alt.how)}</bdi>)</span></button>` : ''}</div>` : ''}
          <label class="btn btn-secondary btn-sm invoice-file-btn receive-label-btn">📷 צלם מדבקה (lot, ייצור ותוקף)
            <input type="file" class="receive-label-photo" data-i="${i}" accept="image/*" capture="environment" hidden></label>
          <span class="form-hint receive-label-status" data-i="${i}"></span>
          ${r.note ? `<p class="form-hint receive-note">${escapeHtml(r.note)}</p>` : ''}
        </div>`)).join('')}
    </div>
    ${waiting ? '<button type="button" class="btn btn-primary" id="receive-save" style="width:100%;margin-top:12px">קלוט למחסן</button>' : ''}
    <button type="button" class="btn btn-secondary" id="receive-skip" style="width:100%;margin-top:8px">${waiting ? 'בלי קליטה למחסן' : 'סגור'}</button>`;
  host.scrollIntoView({ block: 'start', behavior: 'smooth' });

  const val = (cls, i) => host.querySelector(`.${cls}[data-i="${i}"]`);
  const saveDraft = () => {
    const next = {};
    rows.forEach((r, i) => {
      if (r.received) return;
      next[r.lineId] = {
        on: !!val('receive-on', i)?.checked,
        qty: val('receive-qty', i)?.value ?? '',
        ...(r.kgEach ? { kgEach: r.kgEach, packs: r.packCount } : {}),
        lot: val('receive-lot', i)?.value || '',
        prod: val('receive-prod', i)?.value || '',
        exp: val('receive-exp', i)?.value || '',
      };
    });
    writeReceiveDraft(scanId, next);
  };
  host.querySelectorAll('.receive-on, .receive-qty, .receive-lot, .receive-prod, .receive-exp')
    .forEach((el) => el.addEventListener('change', saveDraft));
  host.querySelectorAll('.receive-lot, .receive-qty').forEach((el) => el.addEventListener('input', saveDraft));

  host.querySelectorAll('.receive-packs').forEach((el) => bindPackRow(el, (kg, { packs, kgEach }) => {
    const i = Number(el.dataset.i);
    Object.assign(rows[i], { packCount: packs, kgEach, unit: KG_UNIT });
    val('receive-qty', i).value = String(kg);
    val('receive-unit', i).textContent = KG_UNIT;
    const on = val('receive-on', i);
    if (on) on.checked = true;
    saveDraft();
  }));
  host.querySelectorAll('.receive-alt').forEach((btn) => btn.addEventListener('click', () => {
    // מחליף בין שתי האפשרויות; לחיצה נוספת מחזירה
    const i = Number(btn.dataset.i);
    const { plan } = rows[i];
    const input = val('receive-qty', i);
    const next = Number(input.value) === plan.alt.qty ? plan : plan.alt;
    const other = next === plan ? plan.alt : plan;
    input.value = String(next.qty);
    const on = val('receive-on', i);
    if (on) on.checked = true;
    btn.innerHTML = `<span>או ${other.qty} ק״ג (<bdi>${escapeHtml(other.how)}</bdi>)</span>`;
    btn.parentElement.querySelector('bdi').textContent = next.how;
    saveDraft();
  }));

  host.querySelector('#receive-skip')?.addEventListener('click', async () => {
    if (waiting) {
      clearReceiveDraft(scanId);
      if (scan.receiveStatus === 'pending') await setInvoiceScanReceiveStatus(scanId, 'skipped');
    }
    await onDone();
  });
  host.querySelectorAll('.receive-label-photo').forEach((input) => input.addEventListener('change', async () => {
    const i = Number(input.dataset.i);
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    const status = val('receive-label-status', i);
    if (status) status.textContent = 'קורא את המדבקה...';
    try {
      const { parseLabelImage } = await import('../label-scan.js?v=781');
      const label = await parseLabelImage(file);
      const lotEl = val('receive-lot', i);
      const prodEl = val('receive-prod', i);
      const expEl = val('receive-exp', i);
      if (label.lot && lotEl) lotEl.value = label.lot;
      if (label.productionDate && prodEl) prodEl.value = label.productionDate;
      if (label.expiresAt && expEl) expEl.value = label.expiresAt;
      saveDraft();
      if (status) {
        const parts = [
          label.lot ? `lot ${label.lot}` : '',
          label.productionDate ? `ייצור ${shortIsoDate(label.productionDate)}` : '',
          label.expiresAt ? `תוקף ${shortIsoDate(label.expiresAt)}` : '',
        ].filter(Boolean);
        status.textContent = parts.length
          ? `נקרא: ${parts.join(' · ')} — בדוק לפני קליטה`
          : 'לא הצלחתי לקרוא lot או תאריכים — הזן ידנית';
      }
    } catch (err) {
      if (status) status.textContent = err.message || 'קריאת המדבקה נכשלה';
    }
  }));
  let noLotOk = false;
  host.querySelector('#receive-save')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    if (btn.disabled) return;
    const bare = noLotOk ? [] : rows.map((r, i) => ({ r, i })).filter(({ r, i }) => !r.received && !r.isPack
      && val('receive-on', i)?.checked && Number(val('receive-qty', i)?.value) > 0
      && !val('receive-lot', i)?.value.trim() && !val('receive-exp', i)?.value && !val('receive-prod', i)?.value);
    if (bare.length) {
      noLotOk = true;
      btn.textContent = 'קלוט בכל זאת בלי תוקף';
      showToast(`חסר תוקף: ${bare.map(({ r }) => r.mat.name).join(', ')}. אם אין מספר מנה, מזהים לפי התוקף.`);
      val('receive-exp', bare[0].i)?.focus();
      return;
    }
    btn.disabled = true;
    let done = 0;
    try {
      for (let i = 0; i < rows.length; i += 1) {
        const r = rows[i];
        if (r.received) continue;
        if (!val('receive-on', i)?.checked) continue;
        const qty = Number(val('receive-qty', i)?.value);
        if (!(qty > 0)) continue;
        const res = await receiveInventoryLot({
          rawMaterialId: r.mat.id,
          qty,
          unit: r.unit,
          packagingBatchNumber: val('receive-lot', i)?.value || '',
          productionDate: val('receive-prod', i)?.value || null,
          expiresAt: val('receive-exp', i)?.value || null,
          supplierName,
          supplierId,
          invoiceNumber,
          invoiceDate,
          kgPerUnit: r.kgEach,
          reason: `קליטה מחשבונית ${invoiceNumber || ''}`.trim(),
        });
        // מסמנים מיד — ניסיון חוזר אחרי שגיאה לא יקלוט את השורה הזו שוב
        await markInvoiceScanLineReceived(r.lineId, { qty, unit: r.unit, lotId: res?.lotId });
        r.received = { at: new Date().toISOString(), qty, unit: r.unit };
        val('receive-row', i)?.classList.add('is-received');
        done += 1;
      }
      clearReceiveDraft(scanId);
      await setInvoiceScanReceiveStatus(scanId, 'done');
      requestAutoBackupNow().catch(() => {});
      showToast(done ? `נקלטו ${done} חומרים למחסן` : 'לא נקלט דבר');
      await onDone();
    } catch (err) {
      saveDraft();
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

/** מק״ט זהה ואריזה אחרת בחשבונית → מה יישמר בשורת המק״ט (האריזה והמחיר יחד) */
function invoicePackUpdateHTML(line, mat, rawMat, categories = [], addingSku = false) {
  if (!mat || addingSku || line.action === 'skip' || line.action === 'review') return '';
  const cat = (categories || []).find((c) => String(c.id) === String(rawMat?.supplierCategoryId));
  const usePrice = !!line.updatePrice || line.price?.status !== 'mismatch';
  if (cat && isPackagingSupplierCategory(cat)) {
    if (mat.isSkuVariant) return '';
    const u = planInvoiceUnitsUpdate(line, mat, { usePrice });
    if (!u) return '';
    const uPrice = u.unitPrice > 0
      ? ` · ${formatMoney(u.unitPrice)} לקרטון${u.perUnit != null ? ` (${formatMoney(u.perUnit)} ליח׳)` : ''}`
      : '';
    return `<div class="form-hint invoice-pack-update">📦 יח׳ בקרטון יתעדכנו לפי החשבונית: ${u.fromUnits} → <strong>${u.packUnitsCount}</strong>${uPrice}</div>`;
  }
  if (cat && isCleaningSupplierCategory(cat)) return '';
  const pack = planInvoicePackUpdate(line, mat, { usePrice });
  if (!pack) return '';
  const price = pack.unitPrice > 0
    ? ` · ${formatMoney(pack.unitPrice)} לאריזה${pack.perKg != null ? ` (${formatMoney(pack.perKg)}/ק״ג)` : ''}`
    : '';
  return `<div class="form-hint invoice-pack-update">📦 אריזה תתעדכן לפי החשבונית: ${formatKgWeight(pack.fromGrams / 1000)} → <strong>${formatKgWeight(pack.packageWeightGrams / 1000)}</strong>${price}</div>`;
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

/** מה נחשב «פרטי שורה» — לזיהוי שינוי בתיקון סריקה */
function lineDetailsKey(line) {
  return [line.name, line.sku, line.unit, line.packageWeightKg, line.unitsPerPackage, line.unitPrice, line.quantity, line.priceBasis, line.materialKind]
    .map((v) => String(v ?? '')).join('|');
}

function applyLineDetailEdit(line, field, raw) {
  const value = String(raw ?? '').trim();
  const num = Number(value.replace(',', '.'));
  if (field === 'name') { if (value) line.name = value; } else if (field === 'sku') line.sku = value;
  else if (field === 'unit') line.unit = value;
  else if (field === 'packageWeightKg') line.packageWeightKg = num > 0 ? num : null;
  else if (field === 'unitsPerPackage') line.unitsPerPackage = sanitizeInvoiceUnitsPerPackage(value);
  else if (field === 'unitPrice') { if (Number.isFinite(num) && num >= 0) line.unitPrice = num; } else if (field === 'quantity') { if (Number.isFinite(num) && num >= 0) line.quantity = num; } else if (field === 'priceBasis') line.priceBasis = value;
  else if (field === 'materialKind') line.materialKind = normalizeMaterialKind(value);
}

/** ✏️ כל הפרטים של שורה — פתוח לבד כשהשורה צריכה בדיקה */
function lineDetailsEditorHTML(line, idx) {
  const basis = line.priceBasis || guessPriceBasis(line);
  const kind = normalizeMaterialKind(line.materialKind || guessMaterialKindFromLine(line));
  const needs = line.action === 'create' || line.action === 'review' || line.price?.status === 'mismatch' || line.priceSuspicious;
  const open = line.editOpen ?? needs;
  const f = (field, label, value, type = 'text', step = '') => `
      <label class="inv-edit-field"><span>${label}</span><input class="inv-edit" data-idx="${idx}" data-field="${field}" type="${type}"${step ? ` step="${step}" inputmode="decimal"` : ''} value="${escapeAttr(value ?? '')}"></label>`;
  return `
    <details class="invoice-line-edit" data-idx="${idx}"${open ? ' open' : ''}>
      <summary>✏️ פרטים</summary>
      <div class="inv-edit-grid">
        ${f('name', 'שם', line.name)}
        ${f('unitPrice', 'מחיר', line.unitPrice, 'number', '0.01')}
        <label class="inv-edit-field"><span>המחיר הוא</span><select class="inv-edit" data-idx="${idx}" data-field="priceBasis">
          <option value="per_kg" ${basis === 'per_kg' ? 'selected' : ''}>לק״ג</option>
          <option value="per_package" ${basis === 'per_package' ? 'selected' : ''}>לאריזה</option>
          <option value="per_unit" ${basis === 'per_unit' ? 'selected' : ''}>ליחידה</option>
        </select></label>
        ${f('packageWeightKg', 'אריזה (ק״ג)', line.packageWeightKg, 'number', '0.001')}
        ${f('unitsPerPackage', 'יח׳ בקרטון', line.unitsPerPackage, 'number', '1')}
        ${f('quantity', 'כמות', line.quantity, 'number', '0.01')}
        ${f('unit', 'יחידה', line.unit)}
        ${f('sku', 'מק״ט', line.sku)}
        <label class="inv-edit-field"><span>סוג</span><select class="inv-edit" data-idx="${idx}" data-field="materialKind">
          <option value="raw" ${kind === 'raw' ? 'selected' : ''}>חומר גלם</option>
          <option value="packaging" ${kind === 'packaging' ? 'selected' : ''}>אריזה</option>
          <option value="cleaning" ${kind === 'cleaning' ? 'selected' : ''}>ניקיון</option>
        </select></label>
      </div>
    </details>`;
}

/** ספק שנבחר — להציע לעדכן אותו בשם המקצועי ובפרטים מהחשבונית */
function supplierUpdatePromptHTML(supplier, draft, createdNew) {
  if (!supplier || createdNew) return '';
  const patch = planSupplierUpdateFromInvoice(supplier, draft);
  if (!Object.keys(patch).length) return '';
  const parts = [];
  if (patch.name) parts.push(`שם: «${escapeHtml(patch.name)}» (השם «${escapeHtml(supplier.name)}» יישמר ככינוי)`);
  if (patch.vatId) parts.push(`ח.פ. ${escapeHtml(patch.vatId)}`);
  if (patch.phone) parts.push(`טלפון ${escapeHtml(patch.phone)}`);
  if (patch.address) parts.push('כתובת');
  if (patch.email) parts.push('אימייל');
  if (!parts.length) return '';
  return `
        <div class="invoice-sup-update">
          📇 לעדכן את «${escapeHtml(supplier.name)}» לפי החשבונית? ${parts.join(' · ')}
          <button type="button" class="btn btn-secondary btn-sm" id="sup-apply-invoice">עדכן ספק</button>
        </div>`;
}

function renderLineCard(line, idx, materials, suppliers, categories = []) {
  const mat = skuCompareTarget(materials.find((m) => Number(m.id) === Number(line.materialId)), line);
  const rawMat = materials.find((m) => Number(m.id) === Number(line.materialId));
  const addingSku = line.action === 'link' && line.addAsSkuVariant !== false && rawMat && isNewSkuForMaterial(line, rawMat);
  const mismatch = !addingSku && line.price?.status === 'mismatch';
  const packHtml = invoicePackUpdateHTML(line, mat, rawMat, categories, addingSku);
  const preview = computeInvoicePricePreview(line);
  const perKgHint = preview.packKg > 0 && preview.perKg != null && preview.basis !== 'per_kg'
    ? ` · ≈ ${formatMoney(preview.perKg)}/ק״ג`
    : '';
  return `
    <div class="invoice-line-card ${priceStatusClass(line.price?.status)}">
      <div class="invoice-line-title">${escapeHtml(line.name)}</div>
      <div class="form-hint">
        מק״ט ${escapeHtml(line.sku || '—')} · ${line.quantity || ''} ${escapeHtml(line.unit || '')}
        · ${line.unitsPerPackage ? `${line.unitsPerPackage} יח׳ בקרטון` : `אריזה ${line.packageWeightKg || '—'} ק״ג`}
        · ${formatMoney(line.unitPrice)} (${escapeHtml(priceBasisLabel(line.priceBasis))})${perKgHint}
        · ${escapeHtml(materialKindLabel(line.materialKind || guessMaterialKindFromLine(line)))}
      </div>
      ${mismatch ? `<div class="invoice-price-mismatch">מחיר לא תואם למה ששמור אצל הספק${line.price.direction === 'up' ? ' — עליית מחיר' : ''}</div>` : ''}
      ${newSkuHTML(line, idx, materials)}
      ${mat?.isSkuVariant ? `<div class="form-hint">מק״ט נוסף (${escapeHtml(mat.sku || '')}) — לא המחיר שבמתכונים</div>` : ''}
      ${mat ? `<div class="form-hint">שמור אצלנו: ${formatMoney(mat.unitPrice)}${mat.packageWeightGrams ? ` / ${formatKgWeight(mat.packageWeightGrams / 1000)}` : ''}${!mat.isSkuVariant && Number(mat.packUnitsCount) > 1 ? ` / ${mat.packUnitsCount} יח׳` : ''}${computePricePerKg(mat.unitPrice, mat.packageWeightGrams) != null ? ` · ${formatMoney(computePricePerKg(mat.unitPrice, mat.packageWeightGrams))}/ק״ג` : ''}</div>` : ''}
      ${mat && mismatch && !packHtml ? invoicePriceSuggestionHTML(line, mat) : ''}
      ${packHtml}
      <label class="form-hint">שיוך</label>
      ${matchPickerHTML(line, idx, materials, categories)}
      ${mismatch ? `<label class="invoice-update-price-row"><input type="checkbox" class="invoice-update-price" data-idx="${idx}" ${line.updatePrice ? 'checked' : ''}> עדכן מחיר חומר גלם (יישמר בהיסטוריה)</label>` : ''}
      ${mismatch && line.priceSuspicious ? '<div class="invoice-price-mismatch">⚠️ הפרש חד מדי — כנראה יחידה/אריזה לא נכונה. בדוק ב«✏️ פרטים» לפני שמסמנים עדכון.</div>' : ''}
      ${lineDetailsEditorHTML(line, idx)}
      ${line.action === 'create' ? `<p class="form-hint">ייפתח ${escapeHtml(materialKindLabel(line.materialKind))} חדש רק אם אין התאמה קיימת.</p>` : ''}
      ${similarMaterialWarningHTML(line, idx)}
      ${rawMat && line.action === 'link' && !(Number(rawMat.unitPrice) > 0) && !rawMat.isFree
    ? '<div class="form-hint invoice-fill-price">💰 לחומר הזה עוד אין מחיר — המחיר מהחשבונית ייכנס אליו בשמירה, והמתכונים יתעדכנו.</div>'
    : ''}
    </div>`;
}
