/**
 * מראה מסך הבית: כהה (night) / בהיר (day) / המראה הקודם (classic).
 * נשמר במכשיר הזה בלבד. רק מראה — הנתונים והכפתורים זהים בכל שלוש האפשרויות.
 * העיצוב עצמו ב-css/theme-line.css, וחל רק כשיש html.look-home (מסך הבית).
 */
export const LOOK_KEY = 'yitzurLook';
export const LOOKS = [
  { id: 'night', label: 'כהה', themeColor: '#0a1220' },
  { id: 'day', label: 'בהיר', themeColor: '#eef3f7' },
  { id: 'classic', label: 'קודם', themeColor: '#f5f7fa' },
];
const CLASSIC = LOOKS[2];

export function getLook() {
  try {
    const saved = localStorage.getItem(LOOK_KEY);
    if (LOOKS.some((l) => l.id === saved)) return saved;
  } catch { /* אין גישה לאחסון — ברירת מחדל */ }
  return 'night';
}

function paint(onHome) {
  const root = document.documentElement;
  const look = getLook();
  root.dataset.look = look;
  root.classList.toggle('look-home', onHome && look !== 'classic');
  const color = (onHome ? LOOKS.find((l) => l.id === look) : CLASSIC).themeColor;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', color);
}

let homeShown = false;
export function setHomeLook(onHome) {
  homeShown = !!onHome;
  paint(homeShown);
}

export function setLook(id) {
  if (!LOOKS.some((l) => l.id === id)) return;
  try { localStorage.setItem(LOOK_KEY, id); } catch { /* נשאר עד הרענון */ }
  paint(homeShown);
}

/** כפתורי «מראה» בתפריט הצד */
export function bindLookSwitch(root, onChange) {
  if (!root) return;
  const mark = () => root.querySelectorAll('[data-look-id]').forEach((b) => {
    b.setAttribute('aria-pressed', String(b.dataset.lookId === getLook()));
  });
  root.innerHTML = LOOKS.map((l) => `<button type="button" data-look-id="${l.id}">${l.label}</button>`).join('');
  root.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-look-id]');
    if (!btn) return;
    e.stopPropagation();
    setLook(btn.dataset.lookId);
    mark();
    onChange?.();
  });
  mark();
}

const ICONS = {
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  calendar: '<rect x="4" y="5" width="16" height="16" rx="2"/><path d="M16 3v4M8 3v4M4 11h16"/>',
  settings: '<path d="M4 8h10M18 8h2M4 16h2M10 16h10"/><circle cx="16" cy="8" r="2"/><circle cx="8" cy="16" r="2"/>',
  route: '<circle cx="6" cy="19" r="2"/><circle cx="18" cy="5" r="2"/><path d="M12 19h4.5a3.5 3.5 0 0 0 0-7h-8a3.5 3.5 0 0 1 0-7H12"/>',
  bowl: '<path d="M3 11h18a9 9 0 0 1-5 8H8a9 9 0 0 1-5-8zM14 7l4-4"/>',
  box: '<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9zM12 12l8-4.5M12 12v9M12 12L4 7.5"/>',
};

/** אייקון קווי במראה החדש, והאימוג׳י במראה הקודם. ה-CSS מציג רק אחד מהם. */
export function lookIcon(name, emoji) {
  return `<span class="ic-old">${emoji}</span><svg class="ic-new" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;
}
