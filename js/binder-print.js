/**
 * הדפסת האוגדן ככרך אחד: שער, תוכן עניינים, דף לכל מוצר ואחריהם הנהלים. לקריאה בלבד ובלי כסף.
 * המספר בתוכן הוא מספר הדף באוגדן (מוצר / נוהל), והוא מודפס גם בראש הדף. מוצר ארוך ממשיך לעוד עמוד עם אותו מספר.
 */
import { PRODUCT_PRINT_CSS, loadProductSheet, productSheetPrintBody } from './product-sheet.js?v=763';
import { PROCEDURE_PRINT_CSS, loadCleaningTasksByFlow, workProcedurePagesHTML } from './work-procedures.js?v=763';
import { escapeHtml, formatDate, todayISO } from './utils.js?v=763';

const VOLUME_CSS = `
.vol-cover { min-height: 250mm; display: flex; flex-direction: column; justify-content: center; align-items: center; text-align: center; border: 0; }
.vol-cover h1 { font-size: 40pt; margin: 0 0 8pt; } .vol-cover p { font-size: 13pt; }
.vol-toc { break-before: page; border: 0; } .vol-toc h1 { margin-bottom: 8pt; }
.vol-toc-cols { columns: 2; column-gap: 12mm; }
.vol-toc h2 { margin: 8pt 0 2pt; font-size: 12pt; border-bottom: 1px solid #111; }
.vol-toc ol { list-style: none; margin: 0; padding: 0; }
.vol-toc li { display: flex; gap: 6pt; border-bottom: 1px dotted #999; padding: 1.5pt 0; } .vol-toc li span { flex: 1; }
.vol-page { break-before: page; } .vol-page > header, .proc-head { position: relative; padding-inline-end: 22mm; }
.vol-no { position: absolute; inset-inline-end: 0; top: 0; min-width: 16mm; border: 1.5px solid #111; border-radius: 2mm; text-align: center; font-size: 15pt; font-weight: 700; padding: 1mm 2mm; }
.vol-page h3 { background: none; }
.proc { border: 0; padding: 0; } .proc header { margin-bottom: 8px; }`;

const numberBadge = (html, no) => html.replace(/<header([^>]*)>/, `<header$1><span class="vol-no">${no}</span>`);

/** groups: [{ name, sheets: [נתוני דף מוצר] }] */
export function buildBinderVolumeHtml({ groups = [], procedures = [], cleaningByFlow = [], date = todayISO() }) {
  let no = 0;
  const pages = [];
  const toc = groups.filter((g) => g.sheets.length).map((g) => ({
    name: g.name,
    rows: g.sheets.map((data) => {
      no += 1;
      pages.push(`<article class="vol-page">${numberBadge(productSheetPrintBody(data), no)}</article>`);
      return { no, name: data.detail.product.name };
    }),
  }));
  const productCount = no;
  if (procedures.length) {
    toc.push({
      name: 'נהלי עבודה',
      rows: procedures.map((p) => {
        no += 1;
        pages.push(numberBadge(workProcedurePagesHTML([p], cleaningByFlow), no));
        return { no, name: `${p.title}${p.saved ? '' : ' (טיוטה)'}` };
      }),
    });
  }
  const what = [productCount && `${productCount} מוצרים`, procedures.length && `${procedures.length} נהלים`].filter(Boolean).join(' · ');
  return `<!DOCTYPE html><html lang="he" dir="rtl"><head><meta charset="UTF-8"><title>אוגדן</title><style>${PRODUCT_PRINT_CSS}${PROCEDURE_PRINT_CSS}${VOLUME_CSS}</style></head><body>
    <section class="vol-cover"><h1>אוגדן</h1><p>מוצרים ונהלי עבודה</p><p>${what}</p><p>הודפס: ${escapeHtml(formatDate(date))}</p></section>
    <section class="vol-toc"><h1>תוכן העניינים</h1><div class="vol-toc-cols">${toc.map((g) => `<h2>${escapeHtml(g.name)}</h2><ol>${g.rows.map((r) => `<li><span>${escapeHtml(r.name)}</span><b>${r.no}</b></li>`).join('')}</ol>`).join('')}</div></section>
    ${pages.join('')}</body></html>`;
}

/** groups: קטגוריות מהאוגדן עם המוצרים שנבחרו. onProgress(כמה מוכנים, מתוך). isStopped: הפסקה באמצע */
export async function prepareBinderVolume({ groups = [], procedures = [], onProgress, isStopped } = {}) {
  const total = groups.reduce((n, g) => n + g.products.length, 0);
  let done = 0;
  const out = [];
  for (const g of groups) {
    const sheets = [];
    for (const p of g.products) {
      if (isStopped?.()) return '';
      sheets.push(await loadProductSheet(p.id, { persist: false }));
      done += 1;
      onProgress?.(done, total);
    }
    out.push({ name: g.name, sheets });
  }
  const cleaningByFlow = procedures.some((p) => p.topicId === 'cleaning') ? await loadCleaningTasksByFlow() : [];
  return buildBinderVolumeHtml({ groups: out, procedures, cleaningByFlow });
}
