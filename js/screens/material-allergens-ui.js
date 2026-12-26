/**
 * סימון אלרגנים לחומרי גלם — פעם אחת לכל חומר. הצעה לפי השם, ואישור ידני לכל שורה.
 * חומר עם מפרט סרוק מתמלא מהמפרט, והמפרט קודם לכל הצעה.
 * חומר שאושר (גם בלי אלרגנים) נחשב «נבדק», ורק אז המדבקה מדפיסה «מכיל:».
 */
import { openModal, closeModal } from '../modal.js?v=805';
import { escapeHtml, escapeAttr, showToast } from '../utils.js?v=805';
import { db } from '../db.js?v=805';
import {
  PRODUCT_ALLERGENS, sanitizeProductAllergenIds, summarizeMaterialSpecs, updateRawMaterial,
} from '../kitchen-db.js?v=805';
import { normalizeSpecAllergenList } from '../spec-scan.js?v=805';
import { loadUsedMaterialIds } from '../data-gaps.js?v=805';

const SHORT = {
  gluten: 'גלוטן', milk: 'חלב', eggs: 'ביצים', peanuts: 'בוטנים', tree_nuts: 'אגוזים', sesame: 'שומשום',
  soy: 'סויה', mustard: 'חרדל', celery: 'סלרי', lupin: 'תורמוס', fish: 'דגים', crustaceans: 'סרטנים',
  molluscs: 'רכיכות', sulphites: 'סולפיטים',
};

/** חומרים מורכבים: השם לא מגלה מה בפנים, ולכן מזכירים מה לחפש ברשימת הרכיבים */
const CHECK_HINTS = [
  [/שוקולד|פרלין|נוגט/, 'סויה, חלב ואגוזים'],
  [/מרגרינ|מחמאה/, 'חלב וסויה'],
  [/משפר|פרימקס|פודינג|פטיסייר|קונפלור/, 'גלוטן, חלב, ביצים וסויה'],
  [/פירור|ביסקו|לקח|אבלט/, 'חלב, ביצים, סויה ושומשום'],
  [/ממרח|מלית|מחית|קרם/, 'חלב, אגוזים, סויה וסולפיטים'],
  [/אבקת אפ|שמרים|עמילן/, 'גלוטן (חיטה)'],
  [/מרק/, 'גלוטן, סלרי, חלב וסויה'],
  [/תמצית|ארומה|פסטרום|pastarom|aroma/i, 'חלב, אגוזים וסולפיטים'],
  [/תפו"א|תפו״א|תפוחי אדמה|צימוק|מיובש/, 'סולפיטים'],
  [/תחליף/, 'חלב, ביצים וסויה'],
];

export const allergenCheckHint = (name) => CHECK_HINTS.find(([re]) => re.test(String(name || '')))?.[1] || '';

/**
 * מה לסמן מראש בשורה, לפי סדר העדיפות (מגרסה 794):
 * 1. מפרט סרוק לכל המק״טים: רק מה שבמפרט. 2. מה שאושר ידנית. 3. מפרט חלקי + הצעה לפי השם. 4. הצעה לפי השם.
 * locked = מה שמגיע ממפרט, ומשתנה רק דרך המפרט.
 */
export function materialAllergenDraft(mat) {
  const spec = summarizeMaterialSpecs(mat);
  if (spec.complete) return { ids: spec.contains, suggested: false, source: 'spec', locked: spec.contains, spec };
  if (mat?.allergensReviewedAt) return { ids: sanitizeProductAllergenIds(mat.allergens), suggested: false, source: 'approved', locked: spec.contains, spec };
  const guess = normalizeSpecAllergenList([mat?.name, ...(mat?.synonyms || [])]);
  const ids = [...new Set([...sanitizeProductAllergenIds(mat?.allergens), ...spec.contains, ...guess])];
  return { ids, suggested: ids.length > 0, source: spec.specCount ? 'part' : 'name', locked: spec.contains, spec };
}

const same = (a, b) => [...a].sort().join() === [...b].sort().join();
/** מוכן: מאושר, ואם יש מפרט מלא גם זהה לו */
const isDone = (mat, d) => !!mat.allergensReviewedAt && (d.source !== 'spec' || same(d.ids, sanitizeProductAllergenIds(mat.allergens)));

function statusText(mat, d, done, hint) {
  if (d.source === 'spec') return '📄 לפי מפרט';
  if (done) return '✓ אושר';
  if (d.source === 'part') return `📄 מפרט ל-${d.spec.specCount} מתוך ${d.spec.lineCount} מק״טים`;
  if (hint) return 'חובה לבדוק באריזה';
  return d.suggested ? 'הצעה לפי השם' : 'אין הצעה';
}

function rowHTML(mat) {
  const d = materialAllergenDraft(mat);
  const done = isDone(mat, d);
  const locked = new Set(d.locked);
  const hint = done || d.source === 'spec' ? '' : allergenCheckHint(mat.name);
  const may = d.spec.mayContain.map((id) => SHORT[id]).join(', ');
  // מפרט מלא: רואים רק את מה שבו. אחרת כל האפשרויות, והלא-מסומנות נפתחות ב«+ עוד»
  const chips = PRODUCT_ALLERGENS.filter((a) => d.source !== 'spec' || locked.has(a.id)).map((a) => `
    <label class="mat-allergen-chip"><input type="checkbox" value="${a.id}"${d.ids.includes(a.id) ? ' checked' : ''}${locked.has(a.id) ? ' disabled' : ''}><span>${SHORT[a.id] || a.label}</span></label>`).join('');
  return `
    <div class="mat-allergen-row${done ? ' is-done' : ''}" data-id="${mat.id}" data-search="${escapeAttr(String(mat.name || '').toLocaleLowerCase('he'))}">
      <div class="mat-allergen-head"><strong>${escapeHtml(mat.name)}</strong><span class="form-hint">${statusText(mat, d, done, hint)}</span></div>
      ${hint ? `<p class="mat-allergen-check">לחפש ברשימת הרכיבים: ${hint}</p>` : ''}
      <div class="mat-allergen-chips">${chips}<span class="mat-allergen-none">${hint ? 'לא ידוע' : 'בלי אלרגנים'}</span>
        ${d.source === 'spec' ? '' : '<button type="button" class="mat-allergen-more">+ עוד</button>'}
      ${done && d.source === 'spec' ? '' : `<button type="button" class="btn btn-sm ${done ? 'btn-secondary' : 'btn-primary'} mat-allergen-save">${done ? 'עדכן' : (hint ? '✓ בדקתי' : '✓ אשר')}</button>`}</div>
      ${may ? `<p class="form-hint">עלול להכיל: ${may}</p>` : ''}
    </div>`;
}

export async function openMaterialAllergenReview({ onClose } = {}) {
  const [all, used] = await Promise.all([db.rawMaterials.toArray(), loadUsedMaterialIds()]);
  const mats = all
    .filter((m) => !m.deletedAt && m.active !== false)
    .sort((a, b) => Number(!!a.allergensReviewedAt) - Number(!!b.allergensReviewedAt)
      || summarizeMaterialSpecs(b).specCount - summarizeMaterialSpecs(a).specCount
      || String(a.name).localeCompare(String(b.name), 'he'));
  let changed = false;
  let scanning = false;

  openModal({
    title: '⚠️ אלרגנים בחומרי גלם',
    modalClass: 'trace-report-modal',
    bodyHTML: `
      <p class="form-hint">חומר עם מפרט סרוק מתמלא מהמפרט. לשאר יש הצעה לפי השם: <strong>משווים לרשימת הרכיבים באריזה</strong>, מתקנים ומאשרים. גם «עלול להכיל» של הספק נחשב.</p>
      <p><strong id="mat-allergen-progress"></strong></p>
      <input type="search" id="mat-allergen-q" placeholder="חיפוש חומר" aria-label="חיפוש חומר" dir="auto" autocomplete="off">
      <div class="mat-allergen-filters">
        <label><input type="checkbox" id="mat-allergen-only-open" checked> רק מה שלא אושר</label>
        <label><input type="checkbox" id="mat-allergen-only-used" checked> רק מה שבמתכונים</label>
      </div>
      <div class="mat-allergen-list" id="mat-allergen-list">${mats.map(rowHTML).join('')}</div>`,
    footerHTML: '<button type="button" class="btn btn-secondary" id="mat-allergen-close">סגור</button><button type="button" class="btn btn-secondary" id="mat-allergen-scan">📄 סרוק מפרטים</button>',
    onCloseCallback: () => { if (!scanning) onClose?.(changed); },
  });
  const list = document.getElementById('mat-allergen-list');
  const q = document.getElementById('mat-allergen-q');
  const onlyOpen = document.getElementById('mat-allergen-only-open');
  const onlyUsed = document.getElementById('mat-allergen-only-used');
  const paintProgress = () => {
    const el = document.getElementById('mat-allergen-progress');
    const shown = onlyUsed.checked ? mats.filter((m) => used.has(m.id)) : mats;
    const done = shown.filter((m) => isDone(m, materialAllergenDraft(m)));
    const bySpec = done.filter((m) => summarizeMaterialSpecs(m).complete).length;
    if (el) el.textContent = `מוכנים ${done.length} מתוך ${shown.length}${bySpec ? `, מהם ${bySpec} לפי מפרט` : ''}`;
  };
  const filter = () => {
    const v = String(q?.value || '').trim().toLocaleLowerCase('he');
    list.querySelectorAll('.mat-allergen-row').forEach((row) => {
      const hideDone = onlyOpen?.checked && row.classList.contains('is-done') && !row.dataset.justSaved;
      row.hidden = hideDone || (onlyUsed.checked && !used.has(Number(row.dataset.id))) || (!!v && !row.dataset.search.includes(v));
    });
  };
  q?.addEventListener('input', filter);
  onlyOpen?.addEventListener('change', filter);
  onlyUsed.addEventListener('change', () => { filter(); paintProgress(); });
  document.getElementById('mat-allergen-scan').addEventListener('click', async () => {
    scanning = true;
    closeModal();
    const { openSpecBatch } = await import('./spec-batch.js?v=805');
    openSpecBatch({ onDone: () => openMaterialAllergenReview({ onClose }) });
  });
  document.getElementById('mat-allergen-close')?.addEventListener('click', () => closeModal());
  list.addEventListener('click', async (e) => {
    const more = e.target.closest('.mat-allergen-more');
    if (more) { more.closest('.mat-allergen-row').classList.add('is-open'); return; }
    const btn = e.target.closest('.mat-allergen-save');
    if (!btn || btn.disabled) return;
    const row = btn.closest('.mat-allergen-row');
    const id = Number(row.dataset.id);
    const ids = [...row.querySelectorAll('input:checked')].map((i) => i.value);
    btn.disabled = true;
    try {
      const at = new Date().toISOString();
      await updateRawMaterial(id, { allergens: ids, allergensReviewedAt: at });
      changed = true;
      const mat = mats.find((m) => Number(m.id) === id);
      if (mat) { mat.allergens = ids; mat.allergensReviewedAt = at; }
      row.classList.add('is-done');
      row.classList.remove('is-open');
      row.querySelector('.mat-allergen-check')?.remove();
      row.querySelector('.mat-allergen-none').textContent = 'בלי אלרגנים';
      row.dataset.justSaved = '1';
      row.querySelector('.mat-allergen-head .form-hint').textContent = '✓ אושר';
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
