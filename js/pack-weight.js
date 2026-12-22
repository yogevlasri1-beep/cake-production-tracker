/**
 * «אריזות × ק״ג באריזה»: שורה אחת שממלאת את שדה הכמות בק״ג. משמשת בקליטה ידנית ובקליטה מחשבונית.
 */
import { escapeAttr } from './utils.js?v=742';

const clean = (unit) => String(unit || '').replace(/["״׳'`.\s]/g, '').toLowerCase();
const KG = ['ק', 'קג', 'קילו', 'קילוגרם', 'kg'];
const MEASURED = [...KG, 'גרם', 'גר', 'ג', 'g', 'gr', 'ליטר', 'ליטרים', 'ל', 'l', 'מל', 'מיליליטר', 'ml'];

export const KG_UNIT = 'ק"ג';
export const isKgUnit = (unit) => KG.includes(clean(unit));
/** יחידה שסופרים (יח׳, שק, קרטון) — לא משקל ולא נפח. ריק = לא ידוע, לא נחשב. */
export const isCountUnit = (unit) => !!clean(unit) && !MEASURED.includes(clean(unit));

const round3 = (n) => Math.round(n * 1000) / 1000;
export function packsToKg(packs, kgEach) {
  const p = Number(packs);
  const k = Number(kgEach);
  return p > 0 && k > 0 ? round3(p * k) : null;
}

/** משקל אריזה להצעה: מה שנשמר במלאי, ואם אין — האריזה מהספק (רק אם היא מעל ק״ג אחד). */
export function suggestedPackKg(material, balance) {
  if (Number(balance?.unitKg) > 0) return Number(balance.unitKg);
  const kg = Number(material?.packageWeightGrams) / 1000;
  return kg > 1 ? round3(kg) : null;
}

export function packRowHTML({ packs = '', kgEach = '' } = {}) {
  return `
    <div class="pack-row">
      <input type="number" class="pack-count" min="0" step="any" inputmode="decimal" dir="ltr" value="${escapeAttr(String(packs ?? ''))}" aria-label="כמה שקים או ארגזים">
      <span>שקים ×</span>
      <input type="number" class="pack-kg" min="0" step="any" inputmode="decimal" dir="ltr" value="${escapeAttr(String(kgEach ?? ''))}" aria-label="ק״ג בכל שק">
      <span>ק״ג</span>
    </div>`;
}

/** onKg נקרא עם הסכום בק״ג בכל פעם ששני השדות מלאים */
export function bindPackRow(root, onKg) {
  const packs = root?.querySelector('.pack-count');
  const each = root?.querySelector('.pack-kg');
  if (!packs || !each) return;
  const run = () => {
    const kg = packsToKg(packs.value, each.value);
    if (kg != null) onKg(kg, { packs: Number(packs.value), kgEach: Number(each.value) });
  };
  packs.addEventListener('input', run);
  each.addEventListener('input', run);
}
