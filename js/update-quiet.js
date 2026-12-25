/**
 * מתי מותר לרענן את המסך לגרסה חדשה בלי להפריע לעובד.
 * לא מרעננים כשיש הקלדה שעוד לא נשמרה, כשחלון פתוח, או בדקה שאחרי נגיעה אחרונה במסך.
 */
export const QUIET_AFTER_MS = 60 * 1000;
/** מכשיר שננטש באמצע — אחרי חצי שעה בלי נגיעה מתעדכנים בכל זאת */
export const ABANDONED_AFTER_MS = 30 * 60 * 1000;

let lastTouchAt = 0;
const typed = new Set();

function isTypingField(el) {
  if (!el?.matches) return false;
  if (el.isContentEditable) return true;
  return el.matches('textarea, select, input:not([type="search"]):not([type="button"]):not([type="submit"])');
}

function isOnScreen(el) {
  return el.isConnected && el.getClientRects().length > 0;
}

export function noteTouch(now = Date.now()) {
  lastTouchAt = now;
}

export function noteTyping(el) {
  if (isTypingField(el)) typed.add(el);
}

/** מסך ששומר לבד מודיע שהשדות שבתוכו נשמרו */
export function markFieldsSaved(root) {
  for (const el of typed) if (!root || root.contains(el)) typed.delete(el);
}

function hasUnsavedTyping() {
  for (const el of typed) {
    if (isOnScreen(el)) return true;
    typed.delete(el); // המסך נסגר או נשמר ונבנה מחדש
  }
  return false;
}

export function canUpdateNow(now = Date.now()) {
  const idle = now - lastTouchAt;
  if (idle < QUIET_AFTER_MS) return false;
  if (idle >= ABANDONED_AFTER_MS && lastTouchAt) return true;
  if (document.querySelector('#modal-overlay:not(.hidden), .material-label-overlay, .barcode-scan-overlay')) return false;
  return !hasUnsavedTyping();
}

let watching = false;

export function watchActivity() {
  if (watching) return;
  watching = true;
  for (const type of ['pointerdown', 'keydown', 'touchstart', 'wheel']) {
    document.addEventListener(type, () => noteTouch(), { capture: true, passive: true });
  }
  for (const type of ['input', 'change']) {
    document.addEventListener(type, (event) => {
      noteTouch();
      noteTyping(event.target);
    }, { capture: true, passive: true });
  }
}
