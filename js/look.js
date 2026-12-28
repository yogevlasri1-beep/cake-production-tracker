/**
 * מראה האפליקציה: כהה (night) / בהיר (day) / המראה הקודם (classic).
 * נשמר במכשיר הזה בלבד. רק מראה — הנתונים והכפתורים זהים בכל שלוש האפשרויות.
 * עיצוב: css/theme-line.css (ידני) + css/theme-night.css (נבנה אוטומטית), רק כשיש html.look-on.
 */
export const LOOK_KEY = 'yitzurLook';
export const LOOKS = [
  { id: 'night', label: 'כהה', themeColor: '#0b1420' },
  { id: 'day', label: 'בהיר', themeColor: '#eef3f7' },
  { id: 'classic', label: 'קודם', themeColor: '#f5f7fa' },
];
export function getLook() {
  try {
    const saved = localStorage.getItem(LOOK_KEY);
    if (LOOKS.some((l) => l.id === saved)) return saved;
  } catch { /* אין גישה לאחסון — ברירת מחדל */ }
  return 'night';
}

export function applyLook() {
  const root = document.documentElement;
  const look = getLook();
  root.dataset.look = look;
  root.classList.toggle('look-on', look !== 'classic');
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', LOOKS.find((l) => l.id === look).themeColor);
}

export function setLook(id) {
  if (!LOOKS.some((l) => l.id === id)) return;
  try { localStorage.setItem(LOOK_KEY, id); } catch { /* נשאר עד הרענון */ }
  applyLook();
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
  pencil: '<path d="M4 20h4L19 9l-4-4L4 16zM13 7l4 4"/>',
  list: '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 3h6v3H9zM9 11h6M9 15h6"/>',
  factory: '<path d="M3 21V9l6 4V9l6 4V5h4l2 16zM8 17h1M13 17h1"/>',
  truck: '<path d="M3 6h11v11H3zM14 10h4l3 3v4h-7"/><circle cx="7" cy="18" r="2"/><circle cx="17" cy="18" r="2"/>',
  book: '<path d="M5 4h12a2 2 0 0 1 2 2v14H7a2 2 0 0 1-2-2zM5 18a2 2 0 0 1 2-2h12M9 8h6"/>',
  person: '<circle cx="12" cy="8" r="4"/><path d="M5 21a7 7 0 0 1 14 0"/>',
  people: '<circle cx="9" cy="8" r="3.5"/><path d="M3 20a6 6 0 0 1 12 0M16 5a3.5 3.5 0 0 1 0 6.5M18 14.5a6 6 0 0 1 3 5.5"/>',
  shield: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6zM9 12l2 2 4-4"/>',
  link: '<path d="M10 14a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-1 1M14 10a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l1-1"/>',
  binder: '<path d="M4 4h4v16H4zM8 4h4v16H8zM14 5l4-1 3 15-4 1z"/>',
  cake: '<path d="M4 20h16v-7a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2zM4 15c2 2 4 2 5.3 0 1.3 2 4 2 5.4 0 1.3 2 3.3 2 5.3 0M12 11V7M12 4v.5"/>',
  shekel: '<path d="M6 18V6h5a4 4 0 0 1 4 4v4M18 6v8a4 4 0 0 1-4 4h-4v-7"/>',
  tools: '<path d="M14 7a4 4 0 0 1 5-4l-2.5 2.5 2 2L21 5a4 4 0 0 1-5.5 5L8 18.5a2 2 0 0 1-3-3L13 8z"/>',
  save: '<path d="M5 4h11l3 3v13H5zM8 4v5h7V4M8 20v-6h8v6"/>',
  flame: '<path d="M12 3c1 4 5 5.5 5 11a5 5 0 0 1-10 0c0-2 1-3 2-4 .5 1.5 1.5 2 2 2 .5-3-1-5 1-9z"/>',
  scale: '<path d="M12 4v16M7 20h10M5 7h14M5 7l-3 7h6zM19 7l-3 7h6z"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.2 2.2M16.2 16.2l2.2 2.2M18.4 5.6l-2.2 2.2M7.8 16.2l-2.2 2.2"/>',
  plate: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="4"/>',
  basket: '<path d="M4 10h16l-2 10H6zM8 10l3-6M16 10l-3-6"/>',
  cart: '<circle cx="9" cy="20" r="1.5"/><circle cx="17" cy="20" r="1.5"/><path d="M3 4h3l2 11h10l2-8H7"/>',
  file: '<path d="M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6"/>',
  chart: '<path d="M5 20v-7M12 20V5M19 20v-10M3 20h18"/>',
  box: '<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9zM12 12l8-4.5M12 12v9M12 12L4 7.5"/>',
};

/** אייקון קווי במראה החדש, והאימוג׳י במראה הקודם. ה-CSS מציג רק אחד מהם. */
export function lookIcon(name, emoji) {
  return `<span class="ic-old">${emoji}</span><svg class="ic-new" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;
}

/** אייקונים קוויים לתפריט הצד ולתפריטי המשנה. האימוג׳י נשאר ב-DOM ומוצג במראה «קודם». */
const NAV_ICONS = {
  '🏭': 'factory', '🚚': 'truck', '📒': 'book', '📅': 'calendar', '👔': 'person', '🛡': 'shield', '🔗': 'link', '📦': 'box',
  '📚': 'binder', '🧁': 'cake', '🔢': 'list', '👥': 'people', '₪': 'shekel', '🛠': 'tools', '💾': 'save', '📋': 'list', '✏️': 'pencil',
  '🔥': 'flame', '⚖️': 'scale', '⚙️': 'gear', '🍽': 'plate', '🧺': 'basket', '🛒': 'cart', '📄': 'file', '📊': 'chart',
};
export function decorateNavIcons(root = document) {
  root.querySelectorAll('.workspace-menu-icon, .recipes-nav-icon, .suppliers-nav-icon, .purchasing-nav-icon').forEach((el) => {
    const emoji = el.textContent.trim();
    if (el.querySelector('.ic-new') || !NAV_ICONS[emoji]) return;
    el.innerHTML = lookIcon(NAV_ICONS[emoji], emoji);
  });
}
