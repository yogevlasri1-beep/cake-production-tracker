/**
 * ספר המתכונים: מתכון שלא מוצג בספר (bookHidden), ועמוד משותף לכמה מתכונים (bookPageId).
 * עמוד עם הוראות משותפות: הן נכתבות במקום אחד — במתכון שמסומן bookPageLead. הוראות של שאר המתכונים לא נמחקות.
 * עמוד של מתכונים רגילים (bookPageOwnPrep): לכל מתכון ההוראות שלו.
 */
import { db } from './db.js?v=794';
import { getRecipe } from './kitchen-db.js?v=794';
import { withFlowPrep } from './process-materials.js?v=794';
import { ValidationError, sanitizeName } from './validators.js?v=794';

export const hasPrep = (r) => !!(String(r?.notes || '').trim() || (r?.prepSteps || []).some((s) => String(s || '').trim()));

export function sharedPageMembers(recipes, pageId) {
  return pageId ? (recipes || []).filter((r) => r.bookPageId === pageId && !r.parentRecipeId) : [];
}

/** כל העמודים המשותפים, לפי שם. עמוד בלי שם (מגרסה 753) מוצג לפי המתכונים שבו */
export function listSharedPages(recipes) {
  return [...new Set((recipes || []).filter((r) => !r.parentRecipeId).map((r) => r.bookPageId).filter(Boolean))].map((id) => {
    const members = sharedPageMembers(recipes, id);
    return { id, members, name: members.find((r) => r.bookPageTitle)?.bookPageTitle || members.map((r) => r.name).join(' · ') };
  }).sort((a, b) => a.name.localeCompare(b.name, 'he'));
}

/** המתכון שההוראות שלו מודפסות. אם נמחק או לא סומן — הראשון שיש לו הוראות */
export function sharedPageLead(members) {
  const list = [...(members || [])].sort((a, b) => a.id - b.id);
  return list.find((r) => r.bookPageLead) || list.find(hasPrep) || list[0] || null;
}

export const MAX_CARDS_PER_PAGE = 8;
const MAX_PAGE_LINES = 38;

/** סידור הטבלאות בשתי עמודות: כל טבלה נכנסת לעמודה הקצרה, כדי שלא יישאר מקום ריק מתחת למתכון קצר */
export function cardColumns(sizes) {
  const cols = [{ cards: [], lines: 0 }, { cards: [], lines: 0 }];
  sizes.forEach((size, i) => {
    const col = cols[1].lines < cols[0].lines ? cols[1] : cols[0];
    col.cards.push(i);
    col.lines += size;
  });
  return cols;
}

/** גובה הטבלאות בשורות: העמודה הגבוהה מבין השתיים */
export const cardsLineCount = (sizes) => Math.max(...cardColumns(sizes).map((c) => c.lines));

/**
 * חלוקת הטבלאות לעמודים: עד 8 בעמוד, ופחות כשהמתכונים ארוכים. מחולק שווה, כדי שלא יישאר מתכון בודד בסוף.
 * אם חלוקה שווה דורשת יותר עמודים — ממלאים עמוד אחרי עמוד.
 * sizes: כמה שורות תופסת כל טבלה. extra: שורות של הכותרת וההוראות בכל עמוד.
 * alwaysPair: שני מתכונים תמיד יחד, גם כשהם ארוכים (בהוראות משותפות).
 */
export function splitCards(sizes, extra = 0, { alwaysPair = true } = {}) {
  const fits = (part) => part.length <= MAX_CARDS_PER_PAGE && (part.length <= (alwaysPair ? 2 : 1)
    || cardsLineCount(part.map((k) => sizes[k])) + extra <= MAX_PAGE_LINES);
  const filled = [];
  sizes.forEach((_, k) => {
    const last = filled[filled.length - 1];
    if (last && fits([...last, k])) last.push(k); else filled.push([k]);
  });
  for (let pages = 1; pages <= filled.length; pages += 1) {
    const parts = [];
    let at = 0;
    for (let p = 0; p < pages; p += 1) {
      const count = Math.ceil((sizes.length - at) / (pages - p));
      parts.push(sizes.slice(at, at + count).map((_, i) => at + i));
      at += count;
    }
    if (parts.every(fits)) return parts;
  }
  return filled;
}

/** דרך ההכנה מהעמוד המשותף, למתכון שאין לו משלו. לתצוגה בלבד — לא נשמר במתכון */
export async function sharedPrepFor(recipe) {
  if (!recipe?.bookPageId || recipe.bookPageOwnPrep || recipe.parentRecipeId || hasPrep(recipe)) return null;
  const members = await withFlowPrep(sharedPageMembers(await db.recipes.toArray(), recipe.bookPageId));
  const lead = sharedPageLead(members);
  if (!lead || Number(lead.id) === Number(recipe.id)) return null;
  const [full] = await withFlowPrep([await getRecipe(lead.id)]);
  if (!hasPrep(full)) return null;
  return { id: lead.id, name: lead.name, notes: full.notes || '', prepSteps: full.prepSteps || [], processParams: full.processParams || null };
}

const CLEAR = { bookPageId: null, bookPageTitle: null, bookPageLead: false, bookPageOwnPrep: false };

/** עמוד שנשאר בו פחות משני מתכונים — מתפרק */
async function dissolveSmallPages(pageIds) {
  for (const pageId of new Set(pageIds.filter(Boolean))) {
    const left = sharedPageMembers(await db.recipes.toArray(), pageId);
    if (left.length < 2) for (const r of left) await db.recipes.update(r.id, CLEAR);
  }
}

/** שמירת העמוד: המתכונים שנבחרו הם כל חברי העמוד. מי שהוסר חוזר לעמוד משלו */
export async function saveSharedPage({ ids = [], leadId = null, title = '', pageId = null, own = false } = {}) {
  const want = [...new Set(ids.map(Number))];
  if (want.length < 2) throw new ValidationError('עמוד משותף צריך לפחות שני מתכונים');
  const cleanTitle = sanitizeName(title, 80);
  if (!cleanTitle) throw new ValidationError('צריך לתת שם לעמוד');
  await db.transaction('rw', db.recipes, async () => {
    const rows = (await db.recipes.bulkGet(want)).filter((r) => r && !r.parentRecipeId);
    if (rows.length < 2) throw new ValidationError('עמוד משותף צריך לפחות שני מתכונים');
    const lead = rows.find((r) => Number(r.id) === Number(leadId)) || sharedPageLead(rows);
    const id = pageId || `bp-${crypto.randomUUID()}`;
    if (listSharedPages(await db.recipes.toArray()).some((p) => p.id !== id && p.name === cleanTitle)) {
      throw new ValidationError(`כבר יש עמוד בשם «${cleanTitle}»`);
    }
    const others = rows.map((r) => r.bookPageId).filter((p) => p && p !== id);
    for (const r of sharedPageMembers(await db.recipes.toArray(), id)) {
      if (!want.includes(Number(r.id))) await db.recipes.update(r.id, CLEAR);
    }
    for (const r of rows) await db.recipes.update(r.id, { bookPageId: id, bookPageTitle: cleanTitle, bookPageLead: r.id === lead.id, bookPageOwnPrep: !!own });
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
