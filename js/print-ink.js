/**
 * הדפסה חסכונית בדיו: דף לבן, כתב שחור וקווים דקים, בלי שטחים צבועים.
 * מקום אחד לכל הדפים — מוסיפים את הכללים בסוף ה-<head>, והתוכן של הדף לא משתנה.
 */
export const INK_SAVER_CSS = `
*, *::before, *::after { background-color: transparent !important; background-image: none !important; color: #111 !important;
  border-color: #999 !important; box-shadow: none !important; text-shadow: none !important; }
*::marker { color: #111 !important; }
html, body { background-color: #fff !important; }
th { border-bottom: 1.5px solid #111 !important; font-weight: 700 !important; }
/* מה שהודגש בצבע — מודגש במסגרת */
.rb-allergens, .plan-highlights, .plan-highlights-block { border-color: #111 !important; }
.ratio-print-anchor td { font-weight: 800 !important; border-top: 1.5px solid #111 !important; border-bottom: 1.5px solid #111 !important; }
.rb-badge, .ba-count, .ratio-print-factor, .plan-flow-steps li::before { outline: 1px solid #111; }
.rb-head { border-width: 0 0 1.5px !important; border-color: #111 !important; border-radius: 0 !important; padding: 0 1px 3mm !important; }
/* שורות הכתיבה בסוף דף מתכון הן קווים, לא רקע */
.rb-lines { background-image: repeating-linear-gradient(to bottom, transparent 0, transparent 8.5mm, #bbb 8.5mm, #bbb 8.8mm) !important; }
@media screen { .rb-page, .rb-toc, .ba-page { outline: 1px solid #ccc; } }
`;

export function withInkSaver(html) {
  const text = String(html || '');
  if (text.includes('data-ink-saver')) return text;
  const style = `<style data-ink-saver>${INK_SAVER_CSS}</style>`;
  // replace עם פונקציה — שסימני $ בתוך העיצוב לא יתפרשו
  return /<\/head>/i.test(text) ? text.replace(/<\/head>/i, (end) => style + end) : style + text;
}
