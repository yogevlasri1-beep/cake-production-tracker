/**
 * סימון אלרגנים לחומרי גלם — פעם אחת לכל חומר. הצעה לפי השם, ואישור ידני לכל שורה.
 * חומר שאושר (גם בלי אלרגנים) נחשב «נבדק», ורק אז המדבקה מדפיסה «מכיל:».
 */
import { openModal, closeModal } from '../modal.js?v=791';
import { escapeHtml, escapeAttr, showToast } from '../utils.js?v=791';
import { db } from '../db.js?v=791';
import {
  PRODUCT_ALLERGENS, inferAllergensFromName, sanitizeProductAllergenIds, updateRawMaterial,
} from '../kitchen-db.js?v=791';

const SHORT = {
  gluten: 'גלוטן', milk: 'חלב', eggs: 'ביצים', peanuts: 'בוטנים', tree_nuts: 'אגוזים', sesame: 'שומשום',
  soy: 'סויה', mustard: 'חרדל', celery: 'סלרי', lupin: 'תורמוס', fish: 'דגים', crustaceans: 'סרטנים',
  molluscs: 'רכיכות', sulphites: 'סולפיטים',
};

/** מה לסמן מראש בשורה: מה שאושר, או הצעה לפי השם */
export function materialAllergenDraft(mat) {
  if (mat?.allergensReviewedAt) return { ids: sanitizeProductAllergenIds(mat.allergens), suggested: false };
  const saved = sanitizeProductAllergenIds(mat?.allergens);
  const ids = [...new Set([...saved, ...[mat?.name, ...(mat?.synonyms || [])].flatMap((n) => inferAllergensFromName(n))])];
  return { ids, suggested: ids.length > 0 };
}

function rowHTML(mat) {
  const { ids, suggested } = materialAllergenDraft(mat);
  const done = !!mat.allergensReviewedAt;
  return `
    <div class="mat-allergen-row ${done ? 'is-done' : ''}" data-id="${mat.id}" data-search="${escapeAttr(String(mat.name || '').toLocaleLowerCase('he'))}">
      <div class="mat-allergen-head">
        <strong>${escapeHtml(mat.name)}</strong>
        <span class="form-hint">${done ? '✓ נבדק' : (suggested ? 'הצעה לפי השם — לבדוק' : 'לא נבדק')}</span>
      </div>
      <div class="mat-allergen-chips">
        ${PRODUCT_ALLERGENS.map((a) => `
          <label class="mat-allergen-chip"><input type="checkbox" value="${a.id}" ${ids.includes(a.id) ? 'checked' : ''}><span>${SHORT[a.id] || a.label}</span></label>`).join('')}
      </div>
      <button type="button" class="btn btn-sm ${done ? 'btn-secondary' : 'btn-primary'} mat-allergen-save">${done ? 'עדכן' : '✓ אשר'}</button>
    </div>`;
}

export async function openMaterialAllergenReview() {
  const mats = (await db.rawMaterials.toArray())
    .filter((m) => !m.deletedAt && m.active !== false)
    .sort((a, b) => Number(!!a.allergensReviewedAt) - Number(!!b.allergensReviewedAt)
      || String(a.name).localeCompare(String(b.name), 'he'));
  const count = () => mats.filter((m) => m.allergensReviewedAt).length;

  openModal({
    title: '⚠️ אלרגנים בחומרי גלם',
    modalClass: 'trace-report-modal',
    bodyHTML: `
      <p class="form-hint">מסמנים לכל חומר מה הוא מכיל, <strong>לפי המדבקה של הספק</strong> (גם «עלול להכיל» של הספק נחשב). ההצעה לפי השם היא רק עזרה — חובה לבדוק.
      חומר בלי אלרגנים — לוחצים «אשר» בלי לסמן כלום.</p>
      <p><strong id="mat-allergen-progress"></strong></p>
      <div class="form-group"><input type="search" id="mat-allergen-q" placeholder="חיפוש חומר" dir="auto" autocomplete="off"></div>
      <label class="form-hint"><input type="checkbox" id="mat-allergen-only-open" checked> רק מה שלא נבדק</label>
      <div class="mat-allergen-list" id="mat-allergen-list">${mats.map(rowHTML).join('')}</div>`,
    footerHTML: '<button type="button" class="btn btn-secondary" id="mat-allergen-close">סגור</button>',
  });
  const list = document.getElementById('mat-allergen-list');
  const q = document.getElementById('mat-allergen-q');
  const onlyOpen = document.getElementById('mat-allergen-only-open');
  const paintProgress = () => {
    const el = document.getElementById('mat-allergen-progress');
    if (el) el.textContent = `נבדקו ${count()} מתוך ${mats.length} חומרים`;
  };
  const filter = () => {
    const v = String(q?.value || '').trim().toLocaleLowerCase('he');
    list.querySelectorAll('.mat-allergen-row').forEach((row) => {
      const hideDone = onlyOpen?.checked && row.classList.contains('is-done') && !row.dataset.justSaved;
      row.hidden = hideDone || (!!v && !row.dataset.search.includes(v));
    });
  };
  q?.addEventListener('input', filter);
  onlyOpen?.addEventListener('change', filter);
  document.getElementById('mat-allergen-close')?.addEventListener('click', () => closeModal());
  list.addEventListener('click', async (e) => {
    const btn = e.target.closest('.mat-allergen-save');
    if (!btn || btn.disabled) return;
    const row = btn.closest('.mat-allergen-row');
    const id = Number(row.dataset.id);
    const ids = [...row.querySelectorAll('input:checked')].map((i) => i.value);
    btn.disabled = true;
    try {
      const at = new Date().toISOString();
      await updateRawMaterial(id, { allergens: ids, allergensReviewedAt: at });
      const mat = mats.find((m) => Number(m.id) === id);
      if (mat) { mat.allergens = ids; mat.allergensReviewedAt = at; }
      row.classList.add('is-done');
      row.dataset.justSaved = '1';
      row.querySelector('.mat-allergen-head .form-hint').textContent = '✓ נבדק';
      btn.textContent = 'עדכן';
      btn.classList.replace('btn-primary', 'btn-secondary');
      paintProgress();
    } catch (err) {
      showToast(err.message || 'שמירה נכשלה');
    } finally {
      btn.disabled = false;
    }
  });
  paintProgress();
  filter();
}
