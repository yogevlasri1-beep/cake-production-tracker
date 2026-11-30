/**
 * הצעות AI לקישור שם חדש לכרטיס קיים. שום דבר לא נשמר עד שהמשתמש בוחר.
 */
import { getInvoiceAiKey, namesMissingExactMaterial, suggestExistingMaterialLinks } from './invoice-ai.js?v=561';
import { looseInvoiceName } from './invoice-match.js?v=561';
import { escapeHtml } from './utils.js?v=561';
import { openModal, closeModal } from './modal.js?v=561';

export async function findAiMaterialLinkRows(names, materials, { onProgress } = {}) {
  const missing = namesMissingExactMaterial(names, materials);
  if (!missing.length) return { missing, rows: [], noKey: false };
  const apiKey = await getInvoiceAiKey();
  if (!apiKey) return { missing, rows: [], noKey: true };
  const links = await suggestExistingMaterialLinks(missing, materials, { apiKey, onProgress });
  const byId = new Map((materials || []).map((material) => [Number(material.id), material]));
  const rows = links.map((link) => ({
    query: link.query,
    materialId: Number(link.materialId),
    materialName: byId.get(Number(link.materialId))?.name || '',
    reason: link.reason || '',
  })).filter((row) => row.materialName);
  return { missing, rows, noKey: false };
}

function choiceRowsHTML(rows) {
  return rows.map((row, index) => `
    <fieldset class="ai-link-choice">
      <legend>${escapeHtml(row.query)}</legend>
      <p class="form-hint">הצעת AI: זה כבר «${escapeHtml(row.materialName)}». ${escapeHtml(row.reason)}</p>
      <label class="checkbox-label">
        <input type="radio" name="ai-link-${index}" value="link" checked>
        קשר ל«${escapeHtml(row.materialName)}»
      </label>
      <label class="checkbox-label">
        <input type="radio" name="ai-link-${index}" value="create">
        פתח כרטיס חדש
      </label>
      <label class="checkbox-label">
        <input type="radio" name="ai-link-${index}" value="skip">
        דלג — בלי כרטיס חדש
      </label>
    </fieldset>`).join('');
}

export function readMaterialLinkChoices(rows) {
  return (rows || []).map((row, index) => {
    const picked = document.querySelector(`input[name="ai-link-${index}"]:checked`)?.value || 'link';
    return {
      query: row.query,
      materialId: row.materialId,
      materialName: row.materialName,
      mode: picked === 'create' || picked === 'skip' ? picked : 'link',
    };
  });
}

export function askApprovedMaterialLinks({ title, intro, rows }) {
  if (!rows?.length) return Promise.resolve([]);
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    openModal({
      title,
      bodyHTML: `<p class="form-hint" style="margin-bottom:10px">${intro}</p>${choiceRowsHTML(rows)}`,
      footerHTML: `<button type="button" class="btn btn-secondary" id="ai-link-cancel">ביטול</button>
        <button type="button" class="btn btn-primary" id="ai-link-confirm">המשך לפי הבחירה</button>`,
      onCloseCallback: () => finish(null),
    });
    document.getElementById('ai-link-cancel')?.addEventListener('click', () => closeModal());
    document.getElementById('ai-link-confirm')?.addEventListener('click', () => {
      const choices = readMaterialLinkChoices(rows);
      finish(choices);
      closeModal();
    });
  });
}

export function choiceForQuery(choices, query) {
  const key = looseInvoiceName(query);
  return (choices || []).find((row) => looseInvoiceName(row.query) === key) || null;
}
