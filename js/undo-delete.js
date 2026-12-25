/**
 * «נמחק · בטל» (מגרסה 714): מחיקה קטנה בלי שאלה.
 * השורה נעלמת מיד, והמחיקה עצמה נכתבת רק אחרי 6 שניות — עד אז לא השתנה כלום במכשיר ובענן.
 * יציאה מהמסך מבצעת את המחיקה מיד. אפליקציה שנסגרה לפני הזמן — הפריט נשאר.
 */
import { showToast } from './utils.js?v=799';

export const UNDO_MS = 6000;

let pending = null; // המחיקה שמחכה
let committing = Promise.resolve();
const hidden = new Map(); // מחיקה → סלקטור של השורה שמוסתרת

const mainEl = () => document.getElementById('main-content');

/** איפה המשתמש נמצא. כשזה משתנה — המחיקה שמחכה מתבצעת */
function placeOf(root) {
  const d = (root || mainEl())?.dataset || {};
  return [d.screen, d.view, d.runId, d.managerTab, d.supplierTab, d.homeProductionList].join('|');
}

// כלל CSS ולא הסתרה של האלמנט: כך השורה נשארת מוסתרת גם אם המסך נבנה מחדש בינתיים
function applyHidden() {
  let style = document.getElementById('undo-hide');
  if (!style) {
    style = document.createElement('style');
    style.id = 'undo-hide';
    document.head.append(style);
  }
  style.textContent = [...hidden.values()].filter(Boolean).map((sel) => `${sel} { display: none !important; }`).join('\n');
}

function unhide(...jobs) {
  jobs.forEach((job) => hidden.delete(job));
  applyHidden();
}

/** רענון של מסך באמצע הקלדה היה מוחק את מה שהוקלד */
function isBusy(job) {
  const overlay = document.getElementById('modal-overlay');
  if (overlay && !overlay.classList.contains('hidden') && !(job.row && overlay.querySelector(job.row))) return true;
  const root = job.root || mainEl();
  if (!root) return false;
  if (root.contains(document.activeElement) && document.activeElement.matches('input:not([type="checkbox"]), textarea, select')) return true;
  return [...root.querySelectorAll('input:not([type="checkbox"]):not([type="radio"]), textarea')]
    .some((el) => el.value !== el.defaultValue && el.offsetParent);
}

const onScreen = (job) => (job.row ? !!document.querySelector(job.row) : true) && placeOf(job.root) === job.place;

async function refreshWhenFree(job, done) {
  while (onScreen(job) && isBusy(job)) await new Promise((r) => setTimeout(r, 400));
  // הסרה מההסתרה לפני הרענון: הרישום כבר לא קיים, והמספר שלו עשוי לשמש שורה חדשה
  const show = onScreen(job);
  const scroller = job.root || mainEl();
  const top = scroller?.scrollTop || 0;
  const pageTop = window.scrollY;
  try {
    if (show) await job.refresh?.();
  } finally {
    unhide(...done);
  }
  if (show && scroller && top) scroller.scrollTop = top;
  if (show && pageTop) window.scrollTo(0, pageTop);
}

function removeBar() {
  document.getElementById('undo-bar')?.remove();
}

/** מבצע את המחיקה שמחכה. refresh=false כשמסך אחר עומד להיפתח */
async function commitPending({ refresh = true, keepHidden = false } = {}) {
  const job = pending;
  if (!job) return committing;
  pending = null;
  clearTimeout(job.timer);
  removeBar();
  let ok = true;
  committing = (async () => {
    try {
      await job.commit();
    } catch (err) {
      ok = false;
      showToast(err?.message || 'המחיקה נכשלה');
    }
  })();
  await committing;
  if (!ok) {
    unhide(job);
    await job.onUndo?.();
  } else if (refresh) {
    await refreshWhenFree(job, [...hidden.keys()].filter((j) => j !== pending));
  } else if (!keepHidden) {
    const done = [...hidden.keys()].filter((j) => j !== pending);
    setTimeout(() => unhide(...done), 1000);
  }
  return undefined;
}

/** לקרוא לפני שמציגים מסך: אם עזבו את המקום שבו מחקו — המחיקה מתבצעת עכשיו */
export async function finishDeleteIfLeft() {
  if (pending && placeOf(pending.root) !== pending.place) await commitPending({ refresh: false });
  else await committing;
}

/** לקרוא לפני מעבר למסך אחר */
export function finishDeleteNow() {
  return commitPending({ refresh: false });
}

export function isDeletePending(key) {
  return !!pending?.key && pending.key === key;
}

/**
 * @param text מה נמחק, למשל «פלטת בסבוסה, 96 יח'»
 * @param row סלקטור של השורה על המסך (לפי מזהה, לא לפי מיקום)
 * @param commit המחיקה עצמה
 * @param refresh רענון המסך אחרי המחיקה
 * @param key / onUndo למסך שמסנן בעצמו את השורה במקום להסתיר אותה
 */
export async function deleteWithUndo({ text, row = '', commit, refresh, key = '', onUndo, root = null, ms = UNDO_MS }) {
  await commitPending({ refresh: false, keepHidden: true });
  const job = { row, commit, refresh, key, onUndo, root, place: placeOf(root) };
  pending = job;
  hidden.set(job, row);
  applyHidden();

  document.querySelectorAll('.toast').forEach((el) => el.remove());
  const bar = document.createElement('div');
  bar.id = 'undo-bar';
  bar.className = 'undo-bar';
  bar.setAttribute('role', 'status');
  const label = document.createElement('span');
  label.textContent = `נמחק: ${text}`;
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.textContent = 'בטל';
  btn.addEventListener('click', async () => {
    if (pending !== job) return;
    pending = null;
    clearTimeout(job.timer);
    removeBar();
    const before = [...hidden.keys()].filter((j) => j !== job);
    unhide(job);
    await job.onUndo?.();
    // מחיקה קודמת שכבר בוצעה וחיכתה לרענון
    if (before.length) await refreshWhenFree(before.at(-1), before);
  });
  bar.append(label, btn);
  document.body.append(bar);
  job.timer = setTimeout(() => { commitPending(); }, ms);
}
