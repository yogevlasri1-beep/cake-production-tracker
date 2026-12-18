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
import { sameValue } from './merge-concurrent.js?v=684';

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

/**
 * באילו שמירות בזמן משיכה מטפלים, ובאיזה סוג פעולה.
 *
 * טבלאות הייצור — כל שמירה (גם עדכון), כמו מגרסה 603.
 * שאר הטבלאות — רק שורה חדשה (add/put). כך נשמרו מחירים מסריקת חשבונית שנכתבו
 * בדיוק בזמן משיכה, ולא עלו לענן אף פעם (25.11–13.12: 11 שורות היסטוריית מחיר).
 * עדכון של שורה קיימת בטבלה אחרת לא נבדק כאן: משיכה מלאה מעדכנת אלפי שורות
 * ואין דרך להבדיל בינה לבין עריכה של המשתמש בלי base.
 * שורה חדשה נשלחת רק אם עדיין אין לה מזהה ענן (shouldRescueDeferredUpsert) —
 * שורה שהגיעה מהמשיכה כבר מקבלת מזהה, ולכן לא חוזרת לענן.
 */
export function shouldDeferRemoteRaceOp({ collection, type, productionCollections = [], paused = false } = {}) {
  if (paused) return false;
  if (!collection || collection === 'settings') return false;
  if (productionCollections.includes(collection)) return type === 'add' || type === 'put' || type === 'update';
  return type === 'add' || type === 'put';
}

/** גרסת העלאה חד-פעמית של שורות יומן שלא קיבלו מזהה ענן. להעלות כדי להריץ שוב בכל מכשיר. */
export const UNSYNCED_LOG_REPUSH_VERSION = 1;

/**
 * שורה ביומן (היסטוריית מחיר, תנועות מלאי, רישום ייצור…) שאין לה מזהה ענן — לא נשלחה אף פעם.
 * ביומן כל שורה היא אירוע חדש, ולכן שליחה שלה לא יוצרת כפילות.
 */
export function shouldRepushUnsyncedLogRow({ row, meta } = {}) {
  if (!row) return false;
  return !(meta && meta.syncId);
}

