/**
 * תצוגה ועריכה של מפרט חומר גלם — משותף לפרופיל המק״ט ולסריקת מפרטים מרובה.
 */
import { PRODUCT_ALLERGENS, SPEC_NUTRITION, productAllergenLabel, sanitizeProductAllergenIds } from '../kitchen-db.js?v=762';
import { specSkuMismatch } from '../spec-scan.js?v=762';
import { escapeHtml, escapeAttr, formatDate } from '../utils.js?v=762';

export function allergenNamesText(ids) {
  return sanitizeProductAllergenIds(ids).map((id) => productAllergenLabel(id)).join(', ');
}

export function specChipsHTML(ids, { emptyText = 'אין' } = {}) {
  const list = sanitizeProductAllergenIds(ids);
  if (!list.length) return `<span class="form-hint">${emptyText}</span>`;
  return list.map((id) => `<span class="sku-spec-chip">${escapeHtml(productAllergenLabel(id))}</span>`).join('');
}

/** [שדה, כיתוב, שורות (0 = שורה אחת)] */
export const SPEC_TEXT_FIELDS = [
  ['ingredients', 'רכיבים', 4],
  ['legalName', 'שם חוקי', 0],
  ['manufacturer', 'יצרן', 0],
  ['kosher', 'כשרות', 0],
  ['storage', 'אחסון', 0],
  ['storageOpened', 'אחרי פתיחה', 0],
  ['shelfLife', 'חיי מדף', 0],
  ['origin', 'ארץ ייצור', 0],
  ['diet', 'צמחוני / טבעוני', 0],
  ['gmo', 'הנדסה גנטית', 0],
  ['microbiology', 'מיקרוביולוגיה', 2],
  ['specVersion', 'גרסת מפרט', 0],
];

/** מפרט שמור על המק״ט (או «אין מפרט») */
export function savedSpecHTML(spec) {
  if (!spec) return '<p class="form-hint">אין מפרט למק״ט הזה עדיין. סרקו מפרט מהספק כדי למלא אלרגנים.</p>';
  const rows = SPEC_TEXT_FIELDS
    .filter(([k]) => spec[k])
    .map(([k, label]) => `<div class="sku-spec-field"><span>${label}</span><div>${escapeHtml(spec[k])}</div></div>`)
    .join('');
  const nutrition = SPEC_NUTRITION.filter(([k]) => spec.nutrition?.[k] != null)
    .map(([k, label, unit]) => `${label} ${spec.nutrition[k]} ${unit}`).join(' · ');
  const more = nutrition ? `<div class="sku-spec-field"><span>ל-100 גרם</span><div>${nutrition}</div></div>` : '';
  const meta = [
    spec.specDate ? `תאריך מפרט ${formatDate(spec.specDate)}` : '',
    spec.confirmedAt ? `אושר ${formatDate(spec.confirmedAt.slice(0, 10))}` : '',
    spec.fileName ? escapeHtml(spec.fileName) : '',
  ].filter(Boolean).join(' · ');
  return `
    <div class="sku-spec-saved">
      <div class="sku-spec-line"><strong>מכיל:</strong> ${specChipsHTML(spec.contains)}</div>
      <div class="sku-spec-line"><strong>עלול להכיל:</strong> ${specChipsHTML(spec.mayContain)}</div>
      ${meta ? `<p class="form-hint">${meta}</p>` : ''}
      ${rows || more ? `<details class="sku-spec-details"><summary>פרטי המפרט</summary>${rows}${more}</details>` : ''}
    </div>`;
}

function specAllergenPickerHTML(name, selected, current) {
  const sel = new Set(sanitizeProductAllergenIds(selected));
  const cur = new Set(sanitizeProductAllergenIds(current));
  return `<div class="mat-allergen-chips">${PRODUCT_ALLERGENS.map((a) => {
    const isNew = sel.has(a.id) && !cur.has(a.id);
    return `<label class="mat-allergen-chip${isNew ? ' is-new' : ''}" title="${isNew ? 'חדש לעומת מה שמסומן היום' : ''}"><input type="checkbox" class="skp-spec-${name}" value="${a.id}" ${sel.has(a.id) ? 'checked' : ''}><span>${escapeHtml(a.label)}</span></label>`;
  }).join('')}</div>`;
}

/** טופס בדיקה לתוצאת הסריקה — הכל ניתן לתיקון לפני שמירה */
export function specReviewHTML(draft, { lineSku = '', offer = {}, actions = true } = {}) {
  const mismatch = specSkuMismatch(draft.specSku, lineSku);
  const inSpec = new Set([...sanitizeProductAllergenIds(draft.contains), ...sanitizeProductAllergenIds(draft.mayContain)]);
  const missing = sanitizeProductAllergenIds(offer.allergens).filter((id) => !inSpec.has(id));
  const fields = SPEC_TEXT_FIELDS.map(([k, label, wide]) => (wide
    ? `<label class="form-group sku-profile-wide"><span>${label}</span><textarea id="skp-spec-f-${k}" rows="${wide}">${escapeHtml(draft[k] || '')}</textarea></label>`
    : `<label class="form-group"><span>${label}</span><input type="text" id="skp-spec-f-${k}" value="${escapeAttr(draft[k] || '')}"></label>`)).join('');
  return `
    <div class="sku-spec-review">
      <p class="sku-spec-review-title">בדוק את מה שנקרא מהמפרט${draft.fileName ? ` (${escapeHtml(draft.fileName)})` : ''}:</p>
      ${mismatch ? `<p class="sku-spec-warn">⚠️ במפרט כתוב מק״ט ${escapeHtml(draft.specSku)}, ובשורה הזו ${escapeHtml(lineSku)}. ודא שזה המפרט הנכון.</p>` : ''}
      ${draft.confidence === 'low' ? '<p class="sku-spec-warn">⚠️ הקריאה לא הייתה ברורה. כדאי לבדוק כל שדה.</p>' : ''}
      ${draft.notes ? `<p class="form-hint">הערת הסריקה: ${escapeHtml(draft.notes)}</p>` : ''}
      ${draft.ingredientsOriginal ? `<details class="sku-spec-details"><summary>🌐 תורגם לעברית. הצג את המקור</summary><p dir="auto"><strong>${escapeHtml(draft.productNameOriginal || '')}</strong> ${escapeHtml(draft.ingredientsOriginal)}</p></details>` : ''}
      ${missing.length ? `<p class="sku-spec-warn" id="skp-spec-missing">⚠️ מסומן היום בחומר ולא נקרא מהמפרט: ${escapeHtml(allergenNamesText(missing))}. אם החומר מכיל — סמן למטה לפני האישור.</p>` : ''}
      <div class="sku-spec-group"><strong>מכיל</strong>${specAllergenPickerHTML('contains', draft.contains, offer.allergens)}</div>
      <div class="sku-spec-group"><strong>עלול להכיל</strong>${specAllergenPickerHTML('may', draft.mayContain, offer.mayContain)}</div>
      <p class="form-hint">מסגרת עבה = חדש לעומת מה שמסומן היום בחומר</p>
      <div class="sku-profile-grid">
        ${fields}
        <label class="form-group"><span>תאריך מפרט</span><input type="date" id="skp-spec-f-specDate" value="${escapeAttr(draft.specDate || '')}"></label>
      </div>
      <details class="sku-spec-details" ${draft.nutrition ? 'open' : ''}><summary>ערכים תזונתיים ל-100 גרם</summary>
        <div class="spec-nutrition">${SPEC_NUTRITION.map(([k, label, unit]) => `<label><span>${label} (${unit})</span><input type="number" min="0" step="any" inputmode="decimal" data-nutrition="${k}" value="${draft.nutrition?.[k] ?? ''}"></label>`).join('')}</div>
      </details>
      ${actions ? `<div class="sku-profile-actions">
        <button type="button" class="btn btn-primary btn-sm" id="skp-spec-confirm">✓ אשר ושמור למק״ט</button>
        <button type="button" class="btn btn-secondary btn-sm" id="skp-spec-cancel">ביטול</button>
      </div>` : ''}
    </div>`;
}

/** מה שכתוב עכשיו בטופס → מפרט */
export function readSpecReview(host, draft) {
  const picked = (name) => [...host.querySelectorAll(`.skp-spec-${name}:checked`)].map((i) => i.value);
  const value = (k) => host.querySelector(`#skp-spec-f-${k}`)?.value || '';
  return {
    ...draft,
    contains: picked('contains'),
    mayContain: picked('may'),
    ...Object.fromEntries(SPEC_TEXT_FIELDS.map(([k]) => [k, value(k)])),
    specDate: value('specDate'),
    nutrition: Object.fromEntries([...host.querySelectorAll('[data-nutrition]')].map((i) => [i.dataset.nutrition, i.value])),
  };
}

/** אלרגן נמצא או ב«מכיל» או ב«עלול להכיל»: סימון באחד מוריד מהשני */
export function bindSpecReview(host) {
  host.querySelector('.sku-spec-review')?.addEventListener('change', (e) => {
    const box = e.target;
    if (!box.checked || !box.matches('.skp-spec-contains, .skp-spec-may')) return;
    const other = box.matches('.skp-spec-may') ? 'contains' : 'may';
    const twin = host.querySelector(`.skp-spec-${other}[value="${box.value}"]`);
    if (twin) twin.checked = false;
  });
}
