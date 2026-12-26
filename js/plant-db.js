import { getSetting, setSetting } from './db.js?v=802';
import { addDaysISO, todayISO } from './utils.js?v=802';

/** נשמר כהגדרה אחת שכבר מסתנכרנת בין המכשירים — בלי לגעת בטבלאות הייצור. */
export const PLANT_SETTING_KEY = 'plantImprovement';

export const LANES = [
  { id: 'red', label: 'אדום', hint: 'דחוף ואפשר עכשיו' },
  { id: 'yellow', label: 'צהוב', hint: 'חשוב, צריך תכנון או חומר' },
  { id: 'green', label: 'ירוק', hint: 'שיפור כשמתפנה זמן' },
];

/** שמות קצרים למסך הבית */
export const LANE_LABELS = { red: 'דחוף', yellow: 'לתכנון', green: 'כשמתפנה' };

export const INVEST_STATUSES = [
  { id: 'idea', label: 'רעיון' },
  { id: 'checking', label: 'בבדיקה' },
  { id: 'approved', label: 'אושר/הוזמן' },
  { id: 'done', label: 'בוצע' },
];

export const CORE_CATEGORIES = [
  { id: 'improve', label: 'שיפורים/תקלות' },
  { id: 'maintain', label: 'תחזוקה' },
  { id: 'invest', label: 'רכישות/השקעות' },
];

const DEFAULT_DEPARTMENTS = [
  ['1', 'כניסה'],
  ['2', 'קבלת סחורה'],
  ['3', 'מחסן חומרי גלם'],
  ['4', 'שקילות'],
  ['5', 'הכנה וערבוב'],
  ['6', 'אפייה'],
  ['7', 'קירור'],
  ['8', 'קישוט והרכבה'],
  ['9', 'אריזה'],
  ['10', 'מוצר מוגמר'],
  ['11', 'יציאה'],
];

const LIST_KEYS = ['departments', 'improvements', 'maintenance', 'investments', 'notes'];
const TOMBSTONE_MS = 90 * 24 * 60 * 60 * 1000;

export function plantId() {
  return `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}

export function emptyPlant() {
  return {
    version: 1,
    updatedAt: '',
    departments: [],
    improvements: [],
    maintenance: [],
    investments: [],
    notes: [],
  };
}

export function seedDepartments(now = new Date().toISOString()) {
  return DEFAULT_DEPARTMENTS.map(([number, name], index) => ({
    id: `seed-${index + 1}`,
    number,
    name,
    row: 0,
    col: index,
    categories: [],
    updatedAt: now,
    deletedAt: null,
  }));
}

function asId(value) {
  const s = String(value || '').trim();
  return /^[a-zA-Z0-9_-]{1,48}$/.test(s) ? s : '';
}

function asText(value, max) {
  return String(value || '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function asDate(value) {
  const s = String(value || '');
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : '';
}

function asStamp(value) {
  const s = String(value || '');
  return Number.isFinite(Date.parse(s)) ? s : '';
}

function asLane(value) {
  return LANES.some((lane) => lane.id === value) ? value : 'yellow';
}

function asStatus(value) {
  return INVEST_STATUSES.some((status) => status.id === value) ? value : 'idea';
}

function asCategories(value) {
  const seen = new Set();
  const out = [];
  for (const raw of Array.isArray(value) ? value : []) {
    const name = asText(raw, 24);
    const key = name.toLocaleLowerCase('he');
    if (!name || seen.has(key)) continue;
    seen.add(key);
    out.push(name);
    if (out.length >= 12) break;
  }
  return out;
}

function baseItem(raw) {
  const id = asId(raw?.id);
  if (!id) return null;
  return {
    id,
    updatedAt: asStamp(raw.updatedAt),
    deletedAt: asStamp(raw.deletedAt) || null,
  };
}

export function normalizePlant(raw) {
  const data = emptyPlant();
  if (!raw || typeof raw !== 'object') return data;
  data.version = 1;
  data.updatedAt = asStamp(raw.updatedAt);

  for (const row of Array.isArray(raw.departments) ? raw.departments : []) {
    const item = baseItem(row);
    if (!item) continue;
    const rowNo = Number(row.row);
    const col = Number(row.col);
    data.departments.push({
      ...item,
      number: asText(row.number, 12) || '—',
      name: asText(row.name, 40) || 'מחלקה',
      row: Number.isFinite(rowNo) && rowNo >= 0 ? Math.min(6, Math.round(rowNo)) : 0,
      col: Number.isFinite(col) ? Math.round(col) : 0,
      categories: asCategories(row.categories),
    });
  }

  for (const row of Array.isArray(raw.improvements) ? raw.improvements : []) {
    const item = baseItem(row);
    if (!item) continue;
    data.improvements.push({
      ...item,
      departmentId: asId(row.departmentId),
      title: asText(row.title, 80) || 'שיפור',
      note: asText(row.note, 280),
      lane: asLane(row.lane),
      doneAt: asStamp(row.doneAt) || null,
    });
  }

  for (const row of Array.isArray(raw.maintenance) ? raw.maintenance : []) {
    const item = baseItem(row);
    if (!item) continue;
    const every = Math.round(Number(row.everyDays));
    data.maintenance.push({
      ...item,
      departmentId: asId(row.departmentId),
      title: asText(row.title, 80) || 'תחזוקה',
      everyDays: Number.isFinite(every) && every > 0 ? Math.min(365, every) : 7,
      nextDue: asDate(row.nextDue),
      lastDone: asDate(row.lastDone),
    });
  }

  for (const row of Array.isArray(raw.investments) ? raw.investments : []) {
    const item = baseItem(row);
    if (!item) continue;
    const cost = row.cost == null || row.cost === '' ? NaN : Number(row.cost);
    data.investments.push({
      ...item,
      departmentId: asId(row.departmentId),
      title: asText(row.title, 80) || 'השקעה',
      benefit: asText(row.benefit, 280),
      cost: Number.isFinite(cost) && cost >= 0 ? Math.round(cost * 100) / 100 : null,
      status: asStatus(row.status),
      doneAt: asStatus(row.status) === 'done' ? (asStamp(row.doneAt) || item.updatedAt || null) : null,
      statusBefore: asStatus(row.statusBefore),
    });
  }

  for (const row of Array.isArray(raw.notes) ? raw.notes : []) {
    const item = baseItem(row);
    if (!item) continue;
    data.notes.push({
      ...item,
      departmentId: asId(row.departmentId),
      category: asText(row.category, 24),
      text: asText(row.text, 200) || 'רשומה',
      doneAt: asStamp(row.doneAt) || null,
    });
  }

  return data;
}

function stampOf(item) {
  return Date.parse(item?.updatedAt || '') || 0;
}

function mergeById(baseList, incomingList) {
  const map = new Map();
  for (const item of [...(baseList || []), ...(incomingList || [])]) {
    if (!item?.id) continue;
    const prev = map.get(item.id);
    if (!prev || stampOf(item) >= stampOf(prev)) map.set(item.id, item);
  }
  const cutoff = Date.now() - TOMBSTONE_MS;
  return [...map.values()].filter((item) => {
    if (!item.deletedAt) return true;
    const deleted = Date.parse(item.deletedAt);
    return !Number.isFinite(deleted) || deleted >= cutoff;
  });
}

/** שומר את הרשומה החדשה יותר מכל מכשיר, כולל מחיקה. */
export function mergePlant(base, incoming) {
  const left = normalizePlant(base);
  const right = normalizePlant(incoming);
  const out = emptyPlant();
  for (const key of LIST_KEYS) out[key] = mergeById(left[key], right[key]);
  out.updatedAt = right.updatedAt || left.updatedAt || '';
  return out;
}

export function activeItems(list) {
  return (list || []).filter((item) => item && !item.deletedAt);
}

function departmentNo(dept) {
  const n = parseInt(String(dept?.number ?? '').replace(/\D/g, ''), 10);
  return Number.isFinite(n) ? n : Infinity;
}

/** המספר של המחלקה הוא המקום שלה במפה */
export function departmentOrder(departments) {
  return [...(departments || [])].sort((a, b) => {
    if ((a.row || 0) !== (b.row || 0)) return (a.row || 0) - (b.row || 0);
    const x = departmentNo(a);
    const y = departmentNo(b);
    return x === y ? (a.col || 0) - (b.col || 0) : (x < y ? -1 : 1);
  });
}

/**
 * שם מחלקה במספר מבוקש. מספר תפוס: המחלקות שמשם והלאה זזות אחת קדימה, עד המקום הפנוי הראשון.
 * כשמחלקה קיימת עוברת קדימה, אלה שביניהן סוגרות את המקום שהתפנה, כדי שלא יישאר חור.
 */
export function placeDepartment(departments, id, number, now) {
  const target = Math.round(Number(number));
  const list = (departments || []).map((dept) => ({ ...dept }));
  const current = list.find((dept) => dept.id === id && !dept.deletedAt);
  if (!current || !(target > 0)) return departments || [];
  const others = list.filter((dept) => !dept.deletedAt && dept.id !== id);
  const at = (n) => others.filter((dept) => departmentNo(dept) === n);
  const set = (dept, n) => {
    if (String(dept.number) === String(n)) return;
    dept.number = String(n);
    dept.updatedAt = now;
  };
  const from = departmentNo(current);
  if (at(target).length && from < target && !at(from).length) {
    others.filter((dept) => departmentNo(dept) > from && departmentNo(dept) <= target)
      .forEach((dept) => set(dept, departmentNo(dept) - 1));
  } else {
    let n = target;
    let hit = at(n);
    while (hit.length) {
      const next = at(n + 1);
      hit.forEach((dept) => set(dept, n + 1));
      hit = next;
      n += 1;
    }
  }
  set(current, target);
  return list;
}

export function departmentTracks(departments) {
  const rows = new Map();
  for (const dept of departmentOrder(activeItems(departments))) {
    const row = dept.row || 0;
    if (!rows.has(row)) rows.set(row, []);
    rows.get(row).push(dept);
  }
  return [...rows.entries()].sort((a, b) => a[0] - b[0]);
}

export function nextDepartmentNumber(departments) {
  let max = 0;
  for (const dept of activeItems(departments)) {
    const n = parseInt(String(dept.number).replace(/\D/g, ''), 10);
    if (Number.isFinite(n)) max = Math.max(max, n);
  }
  return String(max + 1);
}

export function shiftDepartment(departments, id, delta, now) {
  const list = (departments || []).map((dept) => ({ ...dept }));
  const current = list.find((dept) => dept.id === id && !dept.deletedAt);
  if (!current || !delta) return departments || [];
  const row = current.row || 0;
  const rowItems = departmentOrder(list.filter((dept) => !dept.deletedAt && (dept.row || 0) === row));
  const index = rowItems.findIndex((dept) => dept.id === id);
  const swap = index + delta;
  if (index < 0 || swap < 0 || swap >= rowItems.length) return departments || [];
  const moved = rowItems[index];
  rowItems[index] = rowItems[swap];
  rowItems[swap] = moved;
  // המספר קובע את המקום, ולכן שתי השכנות מחליפות מספרים
  [rowItems[index].number, rowItems[swap].number] = [rowItems[swap].number, rowItems[index].number];
  rowItems.forEach((dept, col) => {
    dept.col = col;
    dept.updatedAt = now;
  });
  return list;
}

export function toggleDepartmentTrack(departments, id, now) {
  const list = (departments || []).map((dept) => ({ ...dept }));
  const current = list.find((dept) => dept.id === id && !dept.deletedAt);
  if (!current) return departments || [];
  current.row = (current.row || 0) > 0 ? 0 : 1;
  const siblings = list.filter((dept) => !dept.deletedAt && (dept.row || 0) === current.row && dept.id !== id);
  current.col = siblings.reduce((max, dept) => Math.max(max, dept.col || 0), -1) + 1;
  current.updatedAt = now;
  return list;
}

export function daysApart(fromIso, toIso) {
  const from = Date.parse(`${fromIso}T12:00:00`);
  const to = Date.parse(`${toIso}T12:00:00`);
  if (!Number.isFinite(from) || !Number.isFinite(to)) return 0;
  return Math.round((to - from) / 86400000);
}

export function maintenanceUrgency(item, today) {
  if (!item || item.deletedAt) return 'off';
  const due = item.nextDue || today;
  if (due < today) return 'overdue';
  if (due === today) return 'today';
  return 'later';
}

export function completeMaintenance(item, today, nowIso) {
  const every = Math.max(1, Math.round(Number(item.everyDays) || 1));
  return {
    ...item,
    everyDays: every,
    lastDone: today,
    nextDue: addDaysISO(today, every),
    updatedAt: nowIso,
  };
}

export function intervalLabel(days) {
  const n = Math.max(1, Math.round(Number(days) || 1));
  if (n === 1) return 'כל יום';
  if (n === 7) return 'כל שבוע';
  if (n === 30) return 'כל חודש';
  if (n === 90) return 'כל 3 חודשים';
  return `כל ${n} ימים`;
}

const ITEM_LISTS = { improve: 'improvements', maintain: 'maintenance', invest: 'investments' };

/** הוספת פריט — אותו רישום בדיוק ממסך «שיפור המפעל» וממסך הבית */
export function addPlantItem(data, kind, fields, now) {
  const base = {
    id: plantId(), departmentId: String(fields.departmentId || ''), title: fields.title, updatedAt: now, deletedAt: null,
  };
  if (kind === 'maintain') {
    Object.assign(base, { everyDays: fields.everyDays || 7, nextDue: fields.nextDue || todayISO(), lastDone: '' });
  } else if (kind === 'invest') {
    Object.assign(base, { benefit: String(fields.benefit || ''), cost: fields.cost ?? null, status: 'idea' });
  } else {
    Object.assign(base, { note: String(fields.note || ''), lane: asLane(fields.lane), doneAt: null });
  }
  data[ITEM_LISTS[kind] || 'improvements'].push(base);
  return base;
}

/** ספירה אחת לבית, לעמדת מנהל ולהתראות */
export function countOpenPlant(groups) {
  const items = groups.flatMap((group) => group.items);
  return { total: items.length, urgent: items.filter((item) => item.rank === 0) };
}

/** כל מה שפתוח, לפי סדר המחלקות במפה. בלי מחלקה (או מחלקה שנמחקה) — «כללי» בסוף */
export function openPlantByDepartment(data, today) {
  const groups = departmentTracks(data?.departments).flatMap(([, list]) => list)
    .map((dept) => ({ id: dept.id, label: `${dept.number} · ${dept.name}`, items: [] }));
  const general = { id: '', label: 'כללי', items: [] };
  const byId = new Map(groups.map((group) => [group.id, group]));
  const add = (item, extra) => (byId.get(item.departmentId) || general).items.push({ id: item.id, title: item.title, ...extra });
  for (const item of activeItems(data?.improvements).filter((row) => !row.doneAt)) {
    add(item, { kind: 'improve', category: 'improve', note: item.note, tag: LANE_LABELS[item.lane], rank: LANES.findIndex((lane) => lane.id === item.lane) });
  }
  for (const item of activeItems(data?.maintenance)) {
    // תחזוקה שעוד לא הגיע הזמן שלה (גם כזו שבוצעה) מופיעה בלשונית «תחזוקה», וחוזרת לכאן ביום שלה
    const urgency = maintenanceUrgency(item, today);
    if (urgency === 'later') continue;
    add(item, { kind: 'maintain', category: 'maintain', note: '', tag: urgency === 'overdue' ? 'תחזוקה באיחור' : 'תחזוקה להיום', rank: 0 });
  }
  for (const item of activeItems(data?.investments).filter((row) => row.status !== 'done')) {
    add(item, { kind: 'invest', category: 'invest', note: item.benefit, tag: item.status === 'idea' ? 'רכישה' : INVEST_STATUSES.find((row) => row.id === item.status).label, rank: 4 });
  }
  for (const item of activeItems(data?.notes).filter((row) => !row.doneAt)) {
    add({ ...item, title: item.text }, { kind: 'note', category: item.category, note: '', tag: item.category, rank: 5 });
  }
  return [...groups, general].filter((group) => group.items.length)
    .map((group) => ({ ...group, items: group.items.sort((a, b) => a.rank - b.rank) }));
}

const DONE_LISTS = { improve: 'improvements', maintain: 'maintenance', invest: 'investments', note: 'notes' };

/** «בוצע» / «החזר» לכל סוג פריט. תחזוקה מתוזמנת לפעם הבאה, והחזרה מחזירה אותה ליום שבו סומנה */
export function setPlantItemDone(data, kind, id, done, today, now) {
  const item = (data[DONE_LISTS[kind]] || []).find((row) => row.id === id && !row.deletedAt);
  if (!item) return false;
  if (kind === 'maintain') {
    if (done) Object.assign(item, completeMaintenance(item, today, now));
    else if (item.lastDone) Object.assign(item, { nextDue: item.lastDone, lastDone: '' });
  } else if (kind === 'invest') {
    if (done && item.status !== 'done') Object.assign(item, { statusBefore: item.status, status: 'done', doneAt: now });
    else if (!done) Object.assign(item, { status: item.statusBefore && item.statusBefore !== 'done' ? item.statusBefore : 'idea', doneAt: null });
  } else {
    item.doneAt = done ? now : null;
  }
  item.updatedAt = now;
  return true;
}

/** מה שבוצע מתאריך מסוים, האחרון למעלה */
export function donePlantItems(data, from, to = '9999') {
  const depts = new Map(activeItems(data?.departments).map((dept) => [dept.id, dept.name]));
  return Object.entries(DONE_LISTS).flatMap(([kind, list]) => activeItems(data?.[list]).map((item) => {
    const at = (kind === 'maintain' ? item.lastDone : item.doneAt) || '';
    const local = at.length > 10 ? new Date(at) : null;
    const date = local ? `${local.getFullYear()}-${String(local.getMonth() + 1).padStart(2, '0')}-${String(local.getDate()).padStart(2, '0')}` : at;
    return { id: item.id, kind, title: item.title || item.text, dept: depts.get(item.departmentId) || '', date, stamp: item.updatedAt || '' };
  })).filter((item) => item.date && item.date >= from && item.date <= to)
    .sort((a, b) => b.date.localeCompare(a.date) || b.stamp.localeCompare(a.stamp));
}

export function summarizePlant(data, today) {
  const improvements = activeItems(data?.improvements).filter((item) => !item.doneAt);
  const maintenance = activeItems(data?.maintenance);
  const due = maintenance.filter((item) => {
    const urgency = maintenanceUrgency(item, today);
    return urgency === 'overdue' || urgency === 'today';
  });
  return {
    red: improvements.filter((item) => item.lane === 'red').length,
    yellow: improvements.filter((item) => item.lane === 'yellow').length,
    green: improvements.filter((item) => item.lane === 'green').length,
    due: due.length,
    overdue: maintenance.filter((item) => maintenanceUrgency(item, today) === 'overdue').length,
  };
}

export function menuHintFromSummary(summary) {
  const n = (summary?.due || 0) + (summary?.red || 0);
  if (n > 0) return `${n} להיום`;
  return 'מפה, שיפורים/תקלות, תחזוקה להיום';
}

export function restoreDefaultDepartments(data, now) {
  const next = normalizePlant(data);
  const byId = new Map(next.departments.map((dept) => [dept.id, dept]));
  const restored = [];
  for (const seed of seedDepartments(now)) {
    const prev = byId.get(seed.id);
    if (!prev) {
      next.departments.push({ ...seed, number: '—' });
      restored.push(seed);
      continue;
    }
    if (prev.deletedAt) {
      prev.deletedAt = null;
      prev.updatedAt = now;
      prev.name = seed.name;
      prev.number = '—';
      prev.row = 0;
      prev.col = seed.col;
      restored.push(seed);
    }
  }
  for (const seed of restored) next.departments = placeDepartment(next.departments, seed.id, seed.number, now);
  return next;
}

let saveChain = Promise.resolve();

async function savePlantNow(next) {
  const current = normalizePlant(await getSetting(PLANT_SETTING_KEY));
  const merged = mergePlant(current, next);
  merged.updatedAt = new Date().toISOString();
  await setSetting(PLANT_SETTING_KEY, merged);
  return merged;
}

export function savePlant(next) {
  const run = saveChain.then(() => savePlantNow(next));
  saveChain = run.then(() => {}, () => {});
  return run;
}

/** קריאה בלבד, למסך הבית: לא יוצרת רשומה כשעוד אין כזו */
export async function peekPlant() {
  const raw = await getSetting(PLANT_SETTING_KEY);
  return raw == null ? { ...emptyPlant(), departments: seedDepartments() } : normalizePlant(raw);
}

export async function loadPlant() {
  const raw = await getSetting(PLANT_SETTING_KEY);
  if (raw == null) {
    const now = new Date().toISOString();
    const fresh = emptyPlant();
    fresh.departments = seedDepartments(now);
    fresh.updatedAt = now;
    await setSetting(PLANT_SETTING_KEY, fresh);
    return fresh;
  }
  return normalizePlant(raw);
}

export async function refreshPlantMenuHint() {
  const el = document.getElementById('plant-menu-hint');
  if (!el) return;
  try {
    const data = await loadPlant();
    el.textContent = menuHintFromSummary(summarizePlant(data, todayISO()));
  } catch {
    /* התפריט נשאר עם הטקסט הקבוע */
  }
}
