/**
 * תקלה של iOS באפליקציה שמותקנת על מסך הבית: אחרי שהמקלדת נפתחת, גובה המסך שהדפדפן מדווח נשאר קטן יותר
 * גם כשהיא נסגרת, והבר התחתון נשאר גבוה עד שסוגרים את האפליקציה.
 * הסתרה והצגה של #app באותו רגע מכריחות את iOS למדוד שוב. עושים את זה רק כשהמסך באמת תקוע.
 */
const EDITABLE = 'input:not([type="checkbox"]):not([type="radio"]):not([type="file"]):not([type="button"]), textarea, select, [contenteditable="true"]';

/** תקוע = קצר ב-5 עד 160 פיקסלים מהגובה המלא. יותר מזה = המקלדת פתוחה */
export function isViewportStuck(full, now) {
  const gap = Number(full) - Number(now);
  return gap > 4 && gap < 160;
}

/** מדידה מחדש, בלי לאבד את מקום הגלילה */
export function remeasure(app) {
  const scrolled = [app, ...app.querySelectorAll('*')].filter((el) => el.scrollTop > 0 || el.scrollLeft)
    .map((el) => [el, el.scrollTop, el.scrollLeft]);
  app.style.display = 'none';
  void app.offsetHeight;
  app.style.display = '';
  for (const [el, top, left] of scrolled) { el.scrollTop = top; el.scrollLeft = left; }
}

export function installViewportHeal() {
  const standalone = window.navigator.standalone === true;
  const app = document.getElementById('app');
  if (!standalone || !app) return;
  // נשמר לאותה פתיחה, כדי שרענון של הדף בזמן שהמסך תקוע לא ילמד את הגובה הקטן
  const KEY = 'yitzurFullHeight';
  let full = window.innerHeight;
  try { if (window.innerWidth < window.innerHeight) full = Math.max(full, Number(sessionStorage.getItem(KEY)) || 0); } catch { /* ignore */ }
  const keep = () => { try { if (window.innerWidth < full) sessionStorage.setItem(KEY, String(full)); } catch { /* ignore */ } };
  keep();
  let width = window.innerWidth;
  let timer = 0;
  window.addEventListener('resize', () => {
    if (window.innerWidth !== width) { width = window.innerWidth; full = window.innerHeight; }
    full = Math.max(full, window.innerHeight);
    keep();
  });
  const check = () => {
    // עוברים לשדה הבא — המקלדת עדיין פתוחה
    if (document.activeElement?.matches?.(EDITABLE)) return;
    if (document.scrollingElement?.scrollTop) window.scrollTo(0, 0);
    if (isViewportStuck(full, window.innerHeight)) remeasure(app);
  };
  const later = () => { clearTimeout(timer); timer = setTimeout(check, 250); };
  document.addEventListener('focusout', later);
  // שדה שנמחק מהמסך בזמן שהמקלדת פתוחה (מסך שהתחלף אחרי שמירה) לא תמיד שולח focusout
  window.visualViewport?.addEventListener('resize', later);
  document.addEventListener('visibilitychange', later);
}
