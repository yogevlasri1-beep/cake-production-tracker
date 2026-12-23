/**
 * ספר המתכונים: מתכון שלא מוצג בספר (bookHidden), ועמוד משותף לכמה מתכונים (bookPageId).
 * ההוראות של עמוד משותף נכתבות במקום אחד — במתכון שמסומן bookPageLead. הוראות של שאר המתכונים לא נמחקות.
 */
import { db } from './db.js?v=753';
import { getRecipe } from './kitchen-db.js?v=753';
import { withFlowPrep } from './process-materials.js?v=753';
import { ValidationError, sanitizeName } from './validators.js?v=753';

export const hasPrep = (r) => !!(String(r?.notes || '').trim() || (r?.prepSteps || []).some((s) => String(s || '').trim()));

export function sharedPageMembers(recipes, pageId) {
  return pageId ? (recipes || []).filter((r) => r.bookPageId === pageId && !r.parentRecipeId) : [];
}

/** המתכון שההוראות שלו מודפסות. אם נמחק או לא סומן — הראשון שיש לו הוראות */
export function sharedPageLead(members) {
  const list = [...(members || [])].sort((a, b) => a.id - b.id);
  return list.find((r) => r.bookPageLead) || list.find(hasPrep) || list[0] || null;
}

const cellKey = (cell) => (cell ? `${cell.quantity}|${cell.unit}` : '');

/**
 * אותן כמויות בכל המתכונים → עמודה אחת. מותר חומר אחד שמתחלף (למשל הממרח) באותה כמות.
 * matrix: עמודה לכל מתכון (buildVersionMatrix).
 */
export function collapseSharedMatrix(matrix) {
  const { columns, rows } = matrix;
  const common = (row) => row.cells.every((c) => c && cellKey(c) === cellKey(row.cells[0]));
  const rest = rows.filter((row) => !common(row));
  const perColumn = columns.map((_, i) => rest.filter((row) => row.cells[i]));
  const swap = rest.length === columns.length && perColumn.every((list) => list.length === 1)
    && new Set(perColumn.map((list, i) => cellKey(list[0].cells[i]))).size === 1;
  if (rest.length && !swap) return matrix;
  const one = (row, i) => ({ name: row.name, cells: [row.cells[i]] });
  const merged = rows.flatMap((row) => {
    if (!rest.includes(row)) return [one(row, 0)];
    if (row !== rest[0]) return [];
    return [{ name: perColumn.map((list) => list[0].name).join(' / '), cells: [row.cells.find(Boolean)] }];
  });
  const totals = new Set(columns.map((c) => c.total));
  return { columns: [{ name: '', isDefault: false, total: totals.size === 1 ? columns[0].total : '' }], rows: merged };
}

/** טבלה רחבה מדי לעמוד מתחלקת: עד 5 מתכונים בטבלה */
export function splitMatrix(matrix, max = 5) {
  if (matrix.columns.length <= max) return [matrix];
  const parts = [];
  for (let i = 0; i < matrix.columns.length; i += max) {
    parts.push({
      columns: matrix.columns.slice(i, i + max),
      rows: matrix.rows.map((r) => ({ name: r.name, cells: r.cells.slice(i, i + max) })).filter((r) => r.cells.some(Boolean)),
    });
  }
  return parts;
}

/** דרך ההכנה מהעמוד המשותף, למתכון שאין לו משלו. לתצוגה בלבד — לא נשמר במתכון */
export async function sharedPrepFor(recipe) {
  if (!recipe?.bookPageId || recipe.parentRecipeId || hasPrep(recipe)) return null;
  const members = await withFlowPrep(sharedPageMembers(await db.recipes.toArray(), recipe.bookPageId));
  const lead = sharedPageLead(members);
  if (!lead || Number(lead.id) === Number(recipe.id)) return null;
  const [full] = await withFlowPrep([await getRecipe(lead.id)]);
  if (!hasPrep(full)) return null;
  return { id: lead.id, name: lead.name, notes: full.notes || '', prepSteps: full.prepSteps || [], processParams: full.processParams || null };
}

const CLEAR = { bookPageId: null, bookPageTitle: null, bookPageLead: false };

/** עמוד שנשאר בו פחות משני מתכונים — מתפרק */
async function dissolveSmallPages(pageIds) {
  for (const pageId of new Set(pageIds.filter(Boolean))) {
    const left = sharedPageMembers(await db.recipes.toArray(), pageId);
    if (left.length < 2) for (const r of left) await db.recipes.update(r.id, CLEAR);
  }
}

/** שמירת העמוד: המתכונים שנבחרו הם כל חברי העמוד. מי שהוסר חוזר לעמוד משלו */
export async function saveSharedPage({ ids = [], leadId = null, title = '', pageId = null } = {}) {
  const want = [...new Set(ids.map(Number))];
  if (want.length < 2) throw new ValidationError('עמוד משותף צריך לפחות שני מתכונים');
  const cleanTitle = sanitizeName(title, 80) || null;
  await db.transaction('rw', db.recipes, async () => {
    const rows = (await db.recipes.bulkGet(want)).filter((r) => r && !r.parentRecipeId);
    if (rows.length < 2) throw new ValidationError('עמוד משותף צריך לפחות שני מתכונים');
    const lead = rows.find((r) => Number(r.id) === Number(leadId)) || sharedPageLead(rows);
    const id = pageId || `bp-${crypto.randomUUID()}`;
    const others = rows.map((r) => r.bookPageId).filter((p) => p && p !== id);
    for (const r of sharedPageMembers(await db.recipes.toArray(), id)) {
      if (!want.includes(Number(r.id))) await db.recipes.update(r.id, CLEAR);
    }
    for (const r of rows) await db.recipes.update(r.id, { bookPageId: id, bookPageTitle: cleanTitle, bookPageLead: r.id === lead.id });
    await dissolveSmallPages(others);
  });
}

export async function removeSharedPage(pageId) {
  await db.transaction('rw', db.recipes, async () => {
    for (const r of sharedPageMembers(await db.recipes.toArray(), pageId)) await db.recipes.update(r.id, CLEAR);
  });
}

export async function setBookHidden(ids, hidden) {
  await db.transaction('rw', db.recipes, async () => {
    for (const id of ids) await db.recipes.update(Number(id), { bookHidden: !!hidden });
  });
}
