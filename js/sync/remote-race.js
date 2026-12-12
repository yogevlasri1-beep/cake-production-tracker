/**
 * כתיבה מקומית שקרתה בזמן שמשיכה מהענן נכתבה למכשיר.
 *
 * הדגל applyingRemote הוא גלובלי ונשאר דלוק לאורך כל המשיכה (כולל await-ים).
 * לכן שמירה של המשתמש באותו רגע (למשל «התחל אצווה») לא נכנסה לתור הסנכרון —
 * וכך אצוות נשארו רק במכשיר בלי שום שגיאה (11.12: אצוות 120–129).
 *
 * הפתרון: שמירות כאלה בטבלאות הייצור נרשמות בצד, ואחרי שהמשיכה מסתיימת בודקים
 * כל אחת: אם זו שורה חדשה שאין לה עדיין עותק בענן, או שורה שהשתנתה מאז הסנכרון
 * האחרון שלה — מכניסים אותה לתור. שורה שהגיעה מהענן עצמו לא נשלחת בחזרה.
 */
import { sameValue } from './merge-concurrent.js?v=609';

function snapshot(row) {
  if (!row) return row;
  const { id: _id, ...rest } = row;
  return rest;
}

/**
 * @param {{ row: object|null|undefined, meta: object|null|undefined }} input
 * @returns {boolean} true = להכניס לתור הסנכרון
 */
export function shouldRescueDeferredUpsert({ row, meta } = {}) {
  if (!row) return false; // השורה נמחקה בינתיים
  if (!meta || !meta.syncId) return true; // שורה מקומית חדשה — אין לה עותק בענן
  if (meta.deletedAt) return false;
  if (meta.base) return !sameValue(snapshot(row), meta.base); // השתנתה מאז הסנכרון האחרון
  return false; // שורה מקושרת בלי base — לא יודעים להבדיל, נשאר כמו קודם
}

/** מפתחות ייחודיים לפי טבלה+מפתח, בסדר ההופעה. */
export function uniqueDeferredOps(ops = []) {
  const seen = new Set();
  const out = [];
  for (const op of ops) {
    if (!op || !op.collection || op.localKey == null || op.localKey === '') continue;
    const key = `${op.collection}\u0000${op.localKey}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(op);
  }
  return out;
}
