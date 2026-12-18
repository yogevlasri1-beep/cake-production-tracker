/**
 * «צפייה בלבד» (profiles.read_only) — למשל מנכ״ל שרואה את הנתונים ולא משנה כלום.
 *
 * ההגנה האמיתית היא בענן (RLS: is_kitchen_writer). כאן רק מונעים שהמכשיר של הצופה
 * ישמור שינוי מקומי שאחר כך «נתקע» (הענן מסרב) ומציג לו מספרים שאינם אמיתיים.
 *
 * חוסמים רק כתיבה שקרתה זמן קצר אחרי לחיצה / הקלדה של המשתמש. תיקונים אוטומטיים
 * של הסנכרון (משיכה, ניקוי כפילויות) לא נחסמים — הם מקומיים בלבד ולא נשלחים לענן.
 */
export const VIEWER_WRITE_MESSAGE = '👁 צפייה בלבד — אין אפשרות לשמור או למחוק';
export const VIEWER_USER_INPUT_WINDOW_MS = 3000;

export function shouldBlockViewerWrite({
  readOnly = false,
  applyingRemote = false,
  collection = '',
  lastUserInputAt = 0,
  now = Date.now(),
  windowMs = VIEWER_USER_INPUT_WINDOW_MS,
} = {}) {
  if (!readOnly || applyingRemote) return false;
  if (!collection || collection === 'settings') return false;
  if (!lastUserInputAt) return false;
  return now - lastUserInputAt <= windowMs;
}
