/**
 * העברה חד-פעמית מעמדת מנהל ל«שיפור המפעל» (החלטת יוגב 25.12): תקלות, שיפורים ורכישות נרשמים רק שם.
 * הרישומים הישנים לא נמחקים ולא משתנים. המזהה נגזר מהשם, ולכן העברה משני מכשירים לא מכפילה פריט.
 */
import { db, getSetting, setSetting } from './db.js?v=803';
import { addPlantItem, loadPlant, peekPlant, savePlant } from './plant-db.js?v=803';

const MOVED_KEY = 'plantMovedFromManager';
const DAY_MS = 86400000;

function stableId(kind, title) {
  let h = 5381;
  for (const ch of `${kind}|${title}`) h = ((h * 33) ^ ch.codePointAt(0)) >>> 0;
  return `mv-${kind}-${h.toString(36)}-${title.length}`;
}

const clean = (value) => String(value || '').replace(/\s+/g, ' ').trim();
const laneOf = (task) => task.urgencyColor || { high: 'red', low: 'green' }[task.priority] || 'yellow';

function purchaseNote(item) {
  const qty = item.quantity != null ? `${item.quantity} ${item.unit || ''}`.trim() : '';
  return [qty && `כמות: ${qty}`, item.supplier && `ספק: ${item.supplier}`, item.notes].map(clean).filter(Boolean).join(' · ');
}

/** מה עוד פתוח ברישום הישן ולא עבר. moved: מתי עבר כל פריט */
export function pendingManagerItems({ tasks = [], incidents = [], purchases = [] }, plant, moved = {}, nowMs = Date.now()) {
  const rows = [
    ...incidents.filter((i) => i.status !== 'resolved').map((i) => ({
      from: 'תקלה', kind: 'improve', title: clean(i.title), note: clean(i.description), lane: 'red',
    })),
    ...tasks.filter((t) => t.kind === 'improvement' && t.status !== 'done').map((t) => ({
      from: 'שיפור', kind: 'improve', title: clean(t.title), note: clean(t.body), lane: laneOf(t),
    })),
    ...purchases.filter((p) => p.active !== false && p.status !== 'received').map((p) => ({
      from: 'רכישה',
      kind: 'invest',
      title: clean(p.name),
      benefit: purchaseNote(p),
      cost: p.unitPrice != null ? Math.round(p.unitPrice * (p.quantity > 0 ? p.quantity : 1) * 100) / 100 : null,
      status: p.status === 'ordered' ? 'approved' : 'idea',
    })),
  ];
  const taken = new Set([...plant.improvements, ...plant.investments].map((item) => item.id));
  const out = [];
  for (const row of rows) {
    const id = stableId(row.from === 'תקלה' ? 'fault' : row.kind, row.title);
    // פריט שעבר ונמחק: הסימון שלו נעלם אחרי 90 יום, ואז רק הרישום של ההעברה זוכר אותו
    const old = moved[id] && nowMs - Date.parse(moved[id]) > 89 * DAY_MS;
    if (!row.title || taken.has(id) || old) continue;
    taken.add(id);
    out.push({ ...row, id });
  }
  return out;
}

export async function loadPendingManagerItems(plant = null) {
  const [tasks, incidents, purchases, moved, data] = await Promise.all([
    db.managerTasks.toArray(), db.managerIncidents.toArray(), db.purchaseItems.toArray(),
    getSetting(MOVED_KEY), plant || peekPlant(),
  ]);
  return pendingManagerItems({ tasks, incidents, purchases }, data, moved || {});
}

/** departments: מזהה פריט → מחלקה שנבחרה */
export async function moveManagerItems(departments = {}) {
  const data = await loadPlant();
  const items = await loadPendingManagerItems(data);
  if (!items.length) return 0;
  const now = new Date().toISOString();
  for (const item of items) {
    const added = addPlantItem(data, item.kind, { ...item, departmentId: departments[item.id] || '' }, now);
    added.id = item.id;
    if (item.kind === 'invest') added.status = item.status;
  }
  await savePlant(data);
  const moved = { ...(await getSetting(MOVED_KEY) || {}) };
  for (const item of items) moved[item.id] = now;
  await setSetting(MOVED_KEY, moved);
  return items.length;
}
