/**
 * הדפסת דף HTML שלם דרך iframe נסתר בתוך העמוד.
 * לא פותחים חלון חדש: window.open עם 'noopener' תמיד מחזיר null (לפי התקן), ולכן ההדפסה נכשלה תמיד.
 * גם באייפון (אפליקציה במסך הבית) חלון חדש לא נפתח כמו בדפדפן.
 */
import { withInkSaver } from './print-ink.js?v=747';

export function printHtmlInFrame(html, frameId = 'html-print-frame') {
  const old = document.getElementById(frameId);
  if (old) old.remove();
  const frame = document.createElement('iframe');
  frame.id = frameId;
  frame.setAttribute('aria-hidden', 'true');
  frame.setAttribute('tabindex', '-1');
  // גודל אמיתי מחוץ למסך — iframe בגודל 0 עלול לצאת ריק בהדפסה באייפון
  frame.style.cssText = 'position:fixed;left:-10000px;top:0;width:794px;height:1123px;border:0;opacity:0;pointer-events:none';
  document.body.appendChild(frame);
  const win = frame.contentWindow;
  const doc = win?.document;
  if (!doc) {
    frame.remove();
    return false;
  }
  doc.open();
  doc.write(withInkSaver(html));
  doc.close();
  // לא מוחקים את ה-iframe אחרי ההדפסה: באייפון חלון ההדפסה נשאר פתוח אחרי שהפונקציה חוזרת.
  // ה-iframe הקודם נמחק בהדפסה הבאה.
  const trigger = () => {
    try {
      win.focus();
      win.print();
      return true;
    } catch {
      frame.remove();
      return false;
    }
  };
  // התוכן כולו בתוך ה-HTML (בלי קבצים חיצוניים), אז מדפיסים מיד — בתוך הלחיצה, כדי שספארי לא יחסום
  if (doc.readyState !== 'loading') return trigger();
  win.addEventListener('load', trigger, { once: true });
  return true;
}
