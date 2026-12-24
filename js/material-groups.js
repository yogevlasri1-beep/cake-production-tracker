/**
 * קבוצות במחסן — ממרחים, מליות, משפרים… (חומרי גלם), קרטון/פלסטיק/נייר אפייה (אריזות), ניקיון.
 *
 * הרשימה נשמרת בהגדרה מסונכרנת אחת (`materialGroups`) — בלי טבלה חדשה ובלי מיגרציה.
 * כל חומר מחזיק `groupId`. כל השורות של אותו חומר (אצל ספקים שונים) באותה קבוצה.
 * קבוצה שייכת לתפקיד (raw / packaging / cleaning). שיוך לקבוצה של תפקיד אחר
 * מעביר את החומר גם לקטגוריית התפקיד (למשל נייר אפייה → אריזות).
 */
import { db, getSetting, setSetting, ValidationError } from './db.js?v=789';
import { clusterMaterialRows, ensureRoleSupplierCategories } from './kitchen-db.js?v=789';
import { localDateTimeISO } from './utils.js?v=789';

/** חותמת זמן חדשה — בלעדיה הסנכרון שולח לענן את הזמן הישן של השורה, ומכשירים אחרים לא רואים את השינוי. */
const stamp = () => ({ updatedAt: localDateTimeISO() });

export const MATERIAL_GROUPS_KEY = 'materialGroups';
export const GROUP_ROLES = ['raw', 'packaging', 'cleaning'];
export const GROUP_ROLE_LABELS = { raw: 'חומרי גלם', packaging: 'אריזות', cleaning: 'ניקיון וחד-פעמי' };

/**
 * רשימת ברירת המחדל — עם מזהים קבועים, כדי ששני מכשירים שיוצרים אותה בו-זמנית יקבלו אותה רשימה.
 * `match` — מילים לשיוך אוטומטי (בודקים לפי הסדר; הראשון שמתאים מנצח).
 */
export const DEFAULT_MATERIAL_GROUPS = [
  { id: 'raw-flour', role: 'raw', name: 'קמחים ועמילנים', match: ['קמח', 'סולת', 'גלוטן', 'עמילן', 'קונפלור', 'קסנטן'] },
  { id: 'raw-sugar', role: 'raw', name: 'סוכרים וממתיקים', match: ['סוכר', 'דבש', 'מתק', 'גליצרין', 'פונדנט', 'לתת'] },
  { id: 'raw-fats', role: 'raw', name: 'שומנים', match: ['מרגרינ', 'חמאה', 'שומן', 'שמן'] },
  { id: 'raw-dairy', role: 'raw', name: 'חלב וביצים', match: ['גבינ', 'שמנת', 'ביצ', 'ברקת', 'בר בכפר', 'EGG'] },
  { id: 'raw-spreads', role: 'raw', name: 'ממרחים', match: ['ממרח', 'קרם קינמון'] },
  { id: 'raw-fillings', role: 'raw', name: 'מליות, ריבות וקרמים', match: ['מלית', 'מחית', 'ריבה', 'תרכיז', 'קרם פטיסייר', 'פודינג'] },
  { id: 'raw-nuts', role: 'raw', name: 'אגוזים, זרעים ופירות יבשים', match: ['אגוז', 'פרג', 'שומשום', 'קוקוס', 'צימוק'] },
  { id: 'raw-choco', role: 'raw', name: 'שוקולד וקישוטים', match: ['קקאו', 'שוקוצ', 'מזרה', 'סוכריות'] },
  { id: 'raw-improvers', role: 'raw', name: 'משפרים ותוספי אפייה', match: ['משפר', 'אבקת אפי', 'סודה לשתי', 'שמרים', 'סורבט', 'חומץ', 'אבלט', 'אובלט'] },
  { id: 'raw-flavors', role: 'raw', name: 'תמציות וטעמים', match: ['תמצית', 'ארומה', 'Pastarom', 'קפה'] },
  { id: 'raw-spices', role: 'raw', name: 'תבלינים', match: ['מלח', 'קינמון', 'ציפורן', 'מוסקט', 'פלפל', 'מרק'] },
  { id: 'raw-fresh', role: 'raw', name: 'פירות וירקות טריים', match: ['תפוחים', 'גזר'] },
  { id: 'raw-water', role: 'raw', name: 'מים וקרח', match: ['מים', 'קרח'] },
  { id: 'raw-ready', role: 'raw', name: 'מוצרים מוכנים ותערובות', match: ['מאפינס', 'פרימקס', 'עוגיות טחון', 'ביסקוויט', 'פירורים', 'פירורי לחם', 'רוטב פיצה', 'שבבי'] },
  { id: 'pkg-paper', role: 'packaging', name: 'נייר אפייה', match: ['נייר אפי'] },
  { id: 'pkg-carton', role: 'packaging', name: 'קרטון', match: ['קרטון'] },
  { id: 'pkg-plastic', role: 'packaging', name: 'פלסטיק', match: ['אולימפוס', 'קופס', 'מגש', 'מכסה'] },
  { id: 'cln-chem', role: 'cleaning', name: 'חומרי ניקוי', match: ['אקנומיק', 'אקונומיק', 'נקקה', 'סבון', 'סמרטוט', 'קונטרול'] },
  { id: 'cln-paper', role: 'cleaning', name: 'נייר ושקיות', match: ['נייר טואלט', 'נייר תעשי', 'שקיות', 'סטרץ'] },
  { id: 'cln-disposable', role: 'cleaning', name: 'חד-פעמי וכפפות', match: ['כפפ', 'כוס', 'צלחת', 'כפית', 'שק זילוף'] },
];

/**
 * סדר הבדיקה בשיוך אוטומטי (לא סדר התצוגה): מילים ספציפיות קודם.
 * «ממרח שוקולד» → ממרחים, «מזרה סוכריות» → קישוטים, «שמנת» → חלב (לא שומנים).
 */
const MATCH_PRIORITY = [
  'pkg-paper', 'pkg-carton', 'pkg-plastic', 'cln-chem', 'cln-paper', 'cln-disposable',
  'raw-spreads', 'raw-fillings', 'raw-improvers', 'raw-ready', 'raw-choco', 'raw-flour',
  'raw-dairy', 'raw-sugar', 'raw-fats', 'raw-nuts', 'raw-flavors', 'raw-spices', 'raw-fresh', 'raw-water',
];

function cleanName(name) {
  return String(name ?? '').replace(/\s+/g, ' ').trim().slice(0, 40);
}

/** מנקה רשימת קבוצות: שם חובה, מזהה ייחודי, תפקיד חוקי, סדר רציף בתוך כל תפקיד. */
export function sanitizeMaterialGroups(list) {
  const seen = new Set();
  const out = [];
  for (const g of Array.isArray(list) ? list : []) {
    const name = cleanName(g?.name);
    let id = String(g?.id || '').trim();
    if (!name) continue;
    if (!id || seen.has(id)) id = `g-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    seen.add(id);
    const role = GROUP_ROLES.includes(g?.role) ? g.role : 'raw';
    const match = Array.isArray(g?.match) ? g.match.map((m) => String(m || '').trim()).filter(Boolean).slice(0, 20) : [];
    out.push({ id, name, role, sortOrder: Number(g?.sortOrder), match });
  }
  for (const role of GROUP_ROLES) {
    out.filter((g) => g.role === role)
      .sort((a, b) => (Number.isFinite(a.sortOrder) ? a.sortOrder : 1e9) - (Number.isFinite(b.sortOrder) ? b.sortOrder : 1e9))
      .forEach((g, i) => { g.sortOrder = i + 1; });
  }
  return orderMaterialGroups(out);
}

/** לפי תפקיד (גלם → אריזות → ניקיון) ואז לפי הסדר שנבחר. */
export function orderMaterialGroups(list) {
  return [...(list || [])].sort((a, b) => GROUP_ROLES.indexOf(a.role) - GROUP_ROLES.indexOf(b.role)
    || (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
}

export function defaultMaterialGroups() {
  return sanitizeMaterialGroups(DEFAULT_MATERIAL_GROUPS.map((g, i) => ({ ...g, sortOrder: i + 1 })));
}

export async function getMaterialGroups() {
  const saved = await getSetting(MATERIAL_GROUPS_KEY);
  return Array.isArray(saved) ? orderMaterialGroups(saved) : null;
}

/** הרשימה, ואם עוד אין — רשימת ברירת המחדל (נשמרת). */
export async function ensureMaterialGroups() {
  const saved = await getMaterialGroups();
  if (saved) return saved;
  const list = defaultMaterialGroups();
  await setSetting(MATERIAL_GROUPS_KEY, list);
  return list;
}

/**
 * שמירת הרשימה אחרי עריכה. חומרים של קבוצה שנמחקה חוזרים ל«בלי קבוצה».
 * @returns {Promise<{ groups: Array, cleared: number }>}
 */
export async function saveMaterialGroups(list) {
  const groups = sanitizeMaterialGroups(list);
  if (!groups.length) throw new ValidationError('צריך לפחות קבוצה אחת');
  const ids = new Set(groups.map((g) => g.id));
  await setSetting(MATERIAL_GROUPS_KEY, groups);
  const all = await db.rawMaterials.toArray();
  const orphans = all.filter((m) => m.groupId && !ids.has(String(m.groupId)));
  for (const m of orphans) await db.rawMaterials.update(m.id, { groupId: null, groupRole: null, ...stamp() });
  // קבוצה שעברה סוג (למשל מחומרי גלם לאריזות) — החומרים שלה עוברים איתה
  const byId = new Map(groups.map((g) => [g.id, g]));
  const moved = all.filter((m) => m.groupId && byId.has(String(m.groupId)) && m.groupRole !== byId.get(String(m.groupId)).role);
  if (moved.length) {
    const roleCats = await roleCategoryIds();
    for (const m of moved) await db.rawMaterials.update(m.id, { ...categoryPatch(m, byId.get(String(m.groupId)), roleCats), ...stamp() });
  }
  return { groups, cleared: orphans.length };
}

/** הקבוצה המוצעת לשם חומר (או null). */
export function suggestMaterialGroup(name, groups, { roles = null } = {}) {
  const n = String(name || '').toLowerCase();
  if (!n) return null;
  const rank = (g) => { const i = MATCH_PRIORITY.indexOf(g.id); return i < 0 ? MATCH_PRIORITY.length : i; };
  const ordered = [...(groups || [])]
    .filter((g) => !roles || roles.includes(g.role))
    .sort((a, b) => rank(a) - rank(b));
  for (const g of ordered) {
    if ((g.match || []).some((w) => w && n.includes(String(w).toLowerCase()))) return g;
  }
  return null;
}

/** «ייבוא ממתכונים» — מקום זמני לחומרים שנוצרו מייבוא מתכון */
export function isImportCategory(cat) {
  const name = String(cat?.name || '');
  return /יי?בוא/.test(name) && /מתכו/.test(name);
}

/**
 * מעביר את מה שנשאר ב«ייבוא ממתכונים» למקום שלו: חומרי גלם, או אריזות / ניקיון אם כך סומן.
 * משנה רק קטגוריה — ספק, מחיר, קבוצה וחיבור למתכונים נשארים.
 * @returns {Promise<number>} כמה חומרים עברו
 */
export async function moveImportedMaterials() {
  const roleCats = await roleCategoryIds();
  const from = new Set((await db.supplierCategories.toArray()).filter(isImportCategory).map((c) => String(c.id)));
  let moved = 0;
  for (const m of await db.rawMaterials.toArray()) {
    if (!from.has(String(m.supplierCategoryId ?? ''))) continue;
    const target = roleCats[GROUP_ROLES.includes(m.groupRole) ? m.groupRole : 'raw'];
    if (!target || from.has(String(target))) continue;
    await db.rawMaterials.update(m.id, { supplierCategoryId: target, ...stamp() });
    moved += 1;
  }
  return moved;
}

async function roleCategoryIds() {
  const byRole = await ensureRoleSupplierCategories();
  const out = {};
  for (const role of GROUP_ROLES) out[role] = byRole.get(role)?.id ?? null;
  const cats = await db.supplierCategories.toArray();
  out.special = new Set(cats.filter((c) => c.isPackaging || c.isCleaning || isImportCategory(c)).map((c) => String(c.id)));
  return out;
}

const NO_PACKAGING = {
  packagingKind: null, packUnitsCount: null, packProductsPerUnit: null,
  packLinkedProductId: null, packLinkedCategoryId: null,
};

/**
 * מה משתנה בשורה כשהיא נכנסת לקבוצה.
 * groupRole נשמר על החומר — כך התיקון האוטומטי אחרי סנכרון (inferRawMaterialSupplierRole)
 * לא מחזיר אריזה/ניקיון שהמשתמש בחר בעצמו לחומרי גלם, ולהפך.
 * חומר גלם שנכנס לקבוצה עובר ל«חומרי גלם» מאריזות, מניקיון ומ«ייבוא ממתכונים». מקטגוריה אחרת — נשאר במקומו.
 */
export function categoryPatch(row, group, roleCats) {
  if (!group) return { groupRole: null };
  const patch = { groupRole: group.role };
  const target = roleCats[group.role];
  const cur = String(row.supplierCategoryId ?? '');
  const move = group.role === 'raw' ? roleCats.special?.has(cur) : true;
  if (target && move && cur !== String(target)) patch.supplierCategoryId = target;
  if (group.role !== 'packaging' && row.packagingKind) Object.assign(patch, NO_PACKAGING);
  return patch;
}

/**
 * מעביר חומר (כל השורות שלו אצל כל הספקים) לקבוצה. groupId ריק = «בלי קבוצה».
 * @returns {Promise<number>} כמה שורות עודכנו
 */
export async function assignMaterialGroup(materialId, groupId) {
  const mid = Number(materialId);
  if (!mid) throw new ValidationError('חומר לא תקין');
  const groups = await ensureMaterialGroups();
  const group = groupId ? groups.find((g) => g.id === String(groupId)) : null;
  if (groupId && !group) throw new ValidationError('הקבוצה לא נמצאה');
  const all = await db.rawMaterials.toArray();
  const cluster = clusterMaterialRows(all).find((c) => c.members.some((m) => Number(m.id) === mid));
  const rows = cluster?.members?.length ? cluster.members : all.filter((m) => Number(m.id) === mid);
  const roleCats = group ? await roleCategoryIds() : {};
  for (const row of rows) {
    await db.rawMaterials.update(row.id, { groupId: group ? group.id : null, ...categoryPatch(row, group, roleCats), ...stamp() });
  }
  return rows.length;
}

/**
 * מעביר כמה חומרים יחד: לקבוצה (groupId) או לקטגוריית תפקיד (role).
 * groupRole נשמר על החומר, אחרת התיקון האוטומטי אחרי סנכרון מחזיר אותו לקטגוריה הקודמת.
 * @returns {Promise<number>} כמה שורות עודכנו
 */
export async function moveMaterials(materialIds, { groupId = null, role = null } = {}) {
  const ids = new Set((materialIds || []).map((id) => String(id)));
  if (!ids.size) return 0;
  const group = groupId ? (await ensureMaterialGroups()).find((g) => g.id === String(groupId)) : null;
  if (groupId && !group) throw new ValidationError('הקבוצה לא נמצאה');
  const toRole = group?.role || role;
  if (!GROUP_ROLES.includes(toRole)) throw new ValidationError('בחר לאן להעביר');
  const roleCats = await roleCategoryIds();
  const all = await db.rawMaterials.toArray();
  const rows = new Map();
  for (const { members } of clusterMaterialRows(all)) {
    if (members.some((m) => ids.has(String(m.id)))) for (const m of members) rows.set(m.id, m);
  }
  for (const m of all) if (ids.has(String(m.id))) rows.set(m.id, m);
  await db.transaction('rw', db.rawMaterials, async () => {
    for (const row of rows.values()) {
      const patch = { ...categoryPatch(row, { role: toRole }, roleCats), ...stamp() };
      if (group) patch.groupId = group.id;
      else {
        if (roleCats[toRole]) patch.supplierCategoryId = roleCats[toRole];
        // קבוצה של תפקיד אחר («שומנים») לא מתאימה לקטגוריה החדשה
        if (row.groupId && row.groupRole !== toRole) patch.groupId = null;
      }
      await db.rawMaterials.update(row.id, patch);
    }
  });
  return rows.size;
}

/**
 * שיוך אוטומטי לפי ההצעה — רק לחומרים שעוד אין להם קבוצה. לא נוגע במה שכבר סודר ביד.
 * @returns {Promise<{ assigned: number, left: number }>}
 */
export async function autoAssignMaterialGroups() {
  const groups = await ensureMaterialGroups();
  const ids = new Set(groups.map((g) => g.id));
  const roleCats = await roleCategoryIds();
  const all = await db.rawMaterials.toArray();
  const cats = await db.supplierCategories.toArray();
  const cleaningCats = new Set(cats.filter((c) => c.isCleaning).map((c) => String(c.id)));
  let assigned = 0;
  let left = 0;
  for (const { canonical, members } of clusterMaterialRows(all)) {
    if (!canonical) continue;
    if (members.some((m) => m.groupId && ids.has(String(m.groupId)))) continue;
    // חומר ניקיון נשאר בניקיון («ברקת נקה רצפות» הוא לא תחליף ביצים)
    const roles = cleaningCats.has(String(canonical.supplierCategoryId ?? '')) ? ['cleaning'] : null;
    const group = suggestMaterialGroup(canonical.name, groups, { roles });
    if (!group) { left += 1; continue; }
    for (const row of members) {
      await db.rawMaterials.update(row.id, { groupId: group.id, ...categoryPatch(row, group, roleCats), ...stamp() });
    }
    assigned += 1;
  }
  return { assigned, left };
}

/** הקבוצה של חומר (לפי כל השורות שלו), או null. */
export function materialGroupOf(rows, groupsById) {
  for (const r of Array.isArray(rows) ? rows : [rows]) {
    const g = r?.groupId ? groupsById.get(String(r.groupId)) : null;
    if (g) return g;
  }
  return null;
}

/**
 * מחלק רשימה לפי קבוצות, בסדר הקבוצות. «בלי קבוצה» ראשון — כדי שיראו מה נשאר לסדר.
 * @param {Array} items
 * @param {(item) => Array|object} rowsOf  השורות של הפריט (לקריאת groupId)
 * @returns {Array<{ group: object|null, items: Array }>}
 */
export function splitByMaterialGroups(items, groups, rowsOf = (x) => x) {
  const byId = new Map((groups || []).map((g) => [g.id, g]));
  const buckets = new Map();
  for (const item of items || []) {
    const g = materialGroupOf(rowsOf(item), byId);
    const key = g ? g.id : '';
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(item);
  }
  const out = [];
  if (buckets.has('')) out.push({ group: null, items: buckets.get('') });
  for (const g of orderMaterialGroups(groups)) {
    if (buckets.has(g.id)) out.push({ group: g, items: buckets.get(g.id) });
  }
  return out;
}
