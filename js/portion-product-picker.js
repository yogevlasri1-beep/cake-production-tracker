/**
 * בחירת מוצרים למנה (פרופיל חומר גלם → «סמן כמנה»).
 * רשימה אחת של כל המוצרים עם חיפוש: המסומנים למעלה, אחר כך לפי הסדר של עמדת המוצרים.
 * השיוך משמש גם לתזרים המוצר (מנות) וגם למבנה המוצר (הרכב).
 */

import { compareProductsByCatalog } from './catalog-order.js?v=809';
function searchText(value) {
  return String(value ?? '')
    .toLocaleLowerCase('he')
    .replace(/["'`״׳]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * @param {Array<{id:any,name?:string,categoryId?:any,active?:boolean}>} products כל המוצרים
 * @param {{ selectedIds?: any[], categories?: Array<{id:any,name?:string}> }} opts
 * @returns {Array<{id:any,name:string,categoryName:string,checked:boolean,inactive:boolean,searchKey:string}>}
 */
export function portionProductPickerItems(products, { selectedIds = [], categories = [] } = {}) {
  const selected = new Set((selectedIds || []).map((id) => String(id)));
  const catName = new Map((categories || []).map((c) => [String(c.id), String(c.name || '')]));
  return (products || [])
    .filter((p) => p && p.id != null)
    .filter((p) => p.active !== false || selected.has(String(p.id)))
    .map((p) => {
      const name = String(p.name || '');
      const categoryName = catName.get(String(p.categoryId ?? '')) || '';
      return {
        id: p.id,
        name,
        categoryName,
        checked: selected.has(String(p.id)),
        inactive: p.active === false,
        searchKey: searchText(`${name} ${categoryName}`),
      };
    })
    .sort((a, b) => {
      if (a.checked !== b.checked) return a.checked ? -1 : 1;
      return compareProductsByCatalog(a, b);
    });
}

/** כל מילה בחיפוש צריכה להופיע בשם המוצר או בשם הקטגוריה («שטרודל 30» מוצא «שטרודל גבינה 30») */
export function portionProductMatches(searchKey, query) {
  const words = searchText(query).split(' ').filter(Boolean);
  if (!words.length) return true;
  const key = searchText(searchKey);
  return words.every((w) => key.includes(w));
}
