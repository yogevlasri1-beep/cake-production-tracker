/**
 * שני מכשירים עורכים את אותה אצווה / אותו שלב באותו זמן.
 *
 * עד עכשיו כל שליחה החליפה את כל השורה בענן: הטאבלט הוסיף מנה, הטלפון (שעוד לא ראה
 * אותה) הוסיף מנה אחרת — והמנה של הטאבלט נעלמה. כאן ממזגים לפני שליחה:
 *   local  — השורה במכשיר הזה עכשיו
 *   remote — השורה בענן (שמישהו אחר שינה מאז הסנכרון האחרון שלנו)
 *   base   — השורה כפי שהייתה אצלנו בסנכרון האחרון (מה ששני הצדדים התחילו ממנו)
 * שדה שלא שינינו מאז base — לוקחים מהענן. שדה ששינינו — שלנו.
 * רשימות (מנות, מספרי מנה, שיוכים…) — פריט פריט: הוספה מכל צד נשמרת, מחיקה מכל צד נשמרת.
 * הכל במספור המקומי. טהור — בלי גישה למסד.
 */

function stable(value) {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).filter((k) => value[k] !== undefined).sort()
      .map((k) => `${JSON.stringify(k)}:${stable(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value === undefined ? null : value);
}

export function sameValue(a, b) {
  return stable(a) === stable(b);
}

/** מפתח קבוע לפריט ברשימה. null = אי אפשר לזהות → הרשימה מטופלת כשדה אחד. */
export function itemKey(item) {
  if (item == null) return null;
  if (typeof item !== 'object') return `v:${String(item)}`;
  if (item.id != null && item.id !== '') return `id:${item.id}`;
  if (item.materialId != null && item.materialId !== '') return `m:${item.materialId}`;
  if (item.recordedAt) return `r:${item.recordedAt}|${item.name || ''}`;
  if (item.createdAt) return `c:${item.createdAt}|${item.name || ''}`;
  return null;
}

function keyedList(list) {
  if (!Array.isArray(list)) return null;
  const map = new Map();
  for (const item of list) {
    const key = itemKey(item);
    if (key == null || map.has(key)) return null;
    map.set(key, item);
  }
  return map;
}

/** מיזוג רשימה פריט-פריט. null = אי אפשר (פריט בלי מפתח) — המתקשר מחליט כמו שדה רגיל. */
export function mergeList(local, remote, base) {
  const L = keyedList(local || []);
  const R = keyedList(remote || []);
  const B = keyedList(base || []);
  if (!L || !R || !B) return null;
  const out = [];
  for (const [key, item] of L) {
    if (R.has(key)) {
      // שני הצדדים מחזיקים: אם לא שינינו מאז base — הגרסה מהענן
      out.push(B.has(key) && sameValue(item, B.get(key)) ? R.get(key) : item);
    } else if (B.has(key) && sameValue(item, B.get(key))) {
      // נמחק בענן ולא נגענו בו כאן → נשאר מחוק
    } else {
      out.push(item); // חדש אצלנו, או ששינינו אותו
    }
  }
  for (const [key, item] of R) {
    if (L.has(key)) continue;
    if (B.has(key) && sameValue(item, B.get(key))) continue; // מחקנו כאן, ובענן לא השתנה
    out.push(item); // נוסף בענן (או השתנה שם אחרי שמחקנו — לא מאבדים)
  }
  return out;
}

/** רשימת מספרים עם רשימה מקבילה של מזהי ענן (productionEntryIds + productionEntryIdsSid). */
const PAIRED_ARRAYS = { productionEntryIds: 'productionEntryIdsSid' };
const PAIRED_SIDS = new Set(Object.values(PAIRED_ARRAYS));

function sidMap(row, field, sidField) {
  const map = new Map();
  const ids = Array.isArray(row?.[field]) ? row[field] : [];
  const sids = Array.isArray(row?.[sidField]) ? row[sidField] : [];
  ids.forEach((id, i) => { if (sids[i]) map.set(String(id), sids[i]); });
  return map;
}

/**
 * @returns {object} השורה הממוזגת (בלי id מקומי — המתקשר מוסיף).
 */
export function mergeConcurrentRow(local, remote, base) {
  const out = {};
  const fields = new Set([...Object.keys(local || {}), ...Object.keys(remote || {}), ...Object.keys(base || {})]);
  fields.delete('id');
  for (const field of fields) {
    if (PAIRED_SIDS.has(field)) continue; // נבנה יחד עם הרשימה שלו
    const l = local?.[field];
    const r = remote?.[field];
    const b = base?.[field];
    let value;
    if (Array.isArray(l) || Array.isArray(r)) {
      const merged = mergeList(l, r, b);
      value = merged ?? (sameValue(l, b) ? r : l);
    } else {
      value = sameValue(l, b) ? r : l;
    }
    if (value !== undefined) out[field] = value;
  }
  for (const [field, sidField] of Object.entries(PAIRED_ARRAYS)) {
    if (!Array.isArray(out[field])) continue;
    const fromLocal = sidMap(local, field, sidField);
    const fromRemote = sidMap(remote, field, sidField);
    if (!fromLocal.size && !fromRemote.size) continue;
    out[sidField] = out[field].map((id) => fromLocal.get(String(id)) || fromRemote.get(String(id)) || null);
  }
  return out;
}
