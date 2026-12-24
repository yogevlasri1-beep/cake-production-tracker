/**
 * עמוד מוצר — כל מה שמשויך למוצר בדף אחד, לקריאה ולהדפסה.
 * לא רושם כלום: «ערוך» מוביל למקום היחיד שבו כל נתון נרשם.
 */
import { db, getLinkedFlowsForProduct, getPortionPresetsForProduct, getRunPortionLogs } from './db.js?v=786';
import {
  getProductDetail, getRawMaterials, getMachineSettingsForProduct, getMachineSettingsForRecipe, machineFieldsText,
  getRecipe, buildProductProfileCompleteness, formatProcessParams, formatBakingProfileOvensSummary, formatKgWeight,
  getMaterialPortionProductIds, productAllergenLabel, sanitizeProductAllergenIds, resolveProductShelfLifeFields,
  resolveProductStorageConditionId, formatProductShelfLife, productStorageConditionLabel,
} from './kitchen-db.js?v=786';
import { buildIngredientSpec, compositionLines, ingredientSpecHTML } from './product-spec.js?v=786';
import { sanitizePackagingItems } from './product-packaging.js?v=786';
import { isReadyLog } from './ready-materials.js?v=786';
import { loadProductPrep, prepStepParams, prepStepSetup } from './prep-guides.js?v=786';
import { withFlowPrep } from './process-materials.js?v=786';
import { escapeHtml, formatDate, formatDecimal, formatMoney, todayISO } from './utils.js?v=786';

/** חומרים מוכנים של המוצר: משויכים אליו בפרופיל החומר, או נרשמו באצוות של התזרימים שלו */
export function readyMaterialNames({ productId, materials = [], runs = [], flowIds = [], exclude = [] } = {}) {
  const flows = new Set(flowIds.map(Number));
  const skip = new Set(exclude);
  const names = new Set();
  for (const m of materials) {
    if (m.active !== false && m.isPortion && getMaterialPortionProductIds(m).some((id) => Number(id) === Number(productId))) names.add(m.name);
  }
  for (const run of runs) {
    if (!flows.has(Number(run.flowId))) continue;
    for (const log of getRunPortionLogs(run)) if (isReadyLog(log) && log.name) names.add(log.name);
  }
  return [...names].filter((n) => !skip.has(n)).sort((a, b) => a.localeCompare(b, 'he'));
}

export async function loadProductSheet(productId, { persist = true } = {}) {
  const detail = await getProductDetail(productId, { persist });
  const pid = detail.product.id;
  // תוספת בהרכב = הבצק + התוספת, ולכן גם דרך ההכנה של הבצק שייכת לדף
  const used = detail.components.filter((c) => c.kind === 'recipe').map((c) => c.recipe);
  const usedIds = new Set(used.map((x) => Number(x.id)));
  const allRecipes = [];
  for (const recipe of used) {
    const parentId = Number(recipe.parentRecipeId) || 0;
    const parent = parentId && !usedIds.has(parentId) ? await getRecipe(parentId) : null;
    if (parent) { usedIds.add(parentId); allRecipes.push(parent); }
    allRecipes.push(recipe);
  }
  const [flows, materials, presets, recipes] = await Promise.all([
    getLinkedFlowsForProduct(pid),
    getRawMaterials(),
    getPortionPresetsForProduct(pid),
    withFlowPrep(allRecipes),
  ]);
  const flowIds = flows.map((row) => Number(row.flow.id));
  const [runs, ...machineLists] = await Promise.all([
    flowIds.length ? db.productionRuns.where('flowId').anyOf(flowIds).toArray() : [],
    getMachineSettingsForProduct(pid),
    ...recipes.map((r) => getMachineSettingsForRecipe(r.id)),
  ]);
  const machines = [...new Set(machineLists.flat().map((m) => {
    const text = machineFieldsText(m.fields || []);
    return text ? `${m.machineName}: ${text}` : m.machineName;
  }))];
  const matById = new Map(materials.map((m) => [Number(m.id), m]));
  const { product } = detail;
  return {
    detail,
    prep: (await loadProductPrep(pid)).steps,
    spec: buildIngredientSpec(compositionLines(detail.components), materials),
    recipes,
    machines,
    flows: flows.map((row) => row.flow.name),
    packaging: sanitizePackagingItems(product.packagingItems)
      .map((it) => matById.get(Number(it.materialId))?.name).filter(Boolean),
    ready: readyMaterialNames({
      productId: pid, materials, runs, flowIds,
      exclude: detail.components.map((c) => c.material?.name).filter(Boolean),
    }),
    missing: buildProductProfileCompleteness({
      product,
      components: detail.components,
      linkedRecipes: detail.linkedRecipes,
      bakingProfile: detail.bakingProfile,
      totalWeightGrams: detail.totalWeightGrams,
      portionPresets: presets,
      linkedFlows: flows,
      allergenIds: detail.allergenIds,
    }).items.filter((i) => !i.done && !['recipes', 'weight', 'portion_presets'].includes(i.id)).map((i) => i.label),
  };
}

const none = (text) => `<p class="ps-none">${text}</p>`;
const list = (rows) => `<ul class="ps-lines">${rows.map((r) => `<li>${escapeHtml(r)}</li>`).join('')}</ul>`;

function compositionHTML({ detail, ready }) {
  const rows = detail.components.map((c) => {
    const weight = formatKgWeight((Number(c.effectiveWeightGrams) || 0) / 1000);
    const head = `<div class="ps-comp"><strong>${escapeHtml(c.recipe?.name || c.material?.name || '')}</strong><span>${escapeHtml(weight || '—')}</span></div>`;
    if (c.kind !== 'recipe') return head;
    const ings = (c.scaledIngredients || []).filter((i) => i.name).map((i) => {
      const qty = Number(i.scaledQuantity ?? i.quantity) || 0;
      const kg = /^ק["״]?ג$/.test(String(i.unit || '').trim());
      const text = kg ? formatKgWeight(qty) : (qty ? `${formatDecimal(qty)} ${i.unit || ''}`.trim() : '');
      return `<span class="ps-ing">${escapeHtml(i.name)}${text ? ` <b>${escapeHtml(text)}</b>` : ''}</span>`;
    });
    return `${head}${ings.length ? `<div class="ps-ings">${ings.join('')}</div>` : none('אין חומרי גלם במתכון')}`;
  });
  if (ready.length) rows.push(`<div class="ps-comp"><strong>חומרים מוכנים (מחוץ למתכון)</strong></div><div class="ps-ings">${ready.map((n) => `<span class="ps-ing">${escapeHtml(n)}</span>`).join('')}</div>`);
  return rows.join('') || none('אין עדיין הרכב');
}

/** החלקים של הדף. edit: חלק בפרופיל המוצר; recipeId: עריכה במתכון עצמו. */
export function productSheetSections(data) {
  const { detail, recipes, machines, flows, packaging } = data;
  const { product } = detail;
  const shelf = resolveProductShelfLifeFields(product);
  const labels = (ids) => sanitizeProductAllergenIds(ids).map((id) => productAllergenLabel(id)).join(', ');
  const may = labels(detail.computedAllergens?.mayContainIds);
  const facts = (rows) => rows.filter(([, v]) => v).map(([k, v]) => `<div class="ps-fact"><span>${k}</span><strong>${escapeHtml(v)}</strong></div>`).join('') || none('לא הוגדר');
  const prep = recipes.map((r) => {
    const steps = (r.prepSteps || []).map((s) => String(s || '').trim()).filter(Boolean);
    const params = formatProcessParams(r.processParams).map((p) => `${p.label}: ${p.value}`).join(' · ');
    const notes = String(r.notes || '').trim();
    const body = `${params ? `<p class="ps-params">${escapeHtml(params)}</p>` : ''}${steps.length ? `<ol>${steps.map((s) => `<li>${escapeHtml(s)}</li>`).join('')}</ol>` : ''}${notes ? `<p class="ps-notes">${escapeHtml(notes)}</p>` : ''}`;
    return { key: `prep-${r.id}`, title: `דרך הכנה · ${r.name}`, recipeId: Number(r.id), html: body || none('אין עדיין דרך הכנה במתכון') };
  });
  const recipeBaking = detail.components.filter((c) => c.bakingLine).map((c) => `${c.recipe.name}: ${c.bakingLine}`);
  const profile = detail.bakingProfile;
  return [
    { key: 'composition', title: 'הרכב וחומרי גלם', edit: 'composition', html: compositionHTML(data) },
    ...prep,
    {
      key: 'guide', title: 'הוראות הכנה', edit: 'guide',
      html: data.prep?.length ? `<ol>${data.prep.map((s) => `<li><strong>${escapeHtml(s.name)}</strong>${prepStepParams(s) ? ` · ${escapeHtml(prepStepParams(s))}` : ''}${prepStepSetup(s).map((t) => `<span class="prep-setup">${escapeHtml(t)}</span>`).join('')}${s.detail ? `<p class="ps-notes">${escapeHtml(s.detail)}</p>` : ''}</li>`).join('')}</ol>`
        : none('לא שויך דף הוראות'),
    },
    {
      key: 'baking', title: 'אפייה', edit: 'baking',
      html: profile || recipeBaking.length
        ? list([...(profile ? [`${profile.name} · ${formatBakingProfileOvensSummary(profile)}`] : []), ...recipeBaking])
        : none('לא שויך פרופיל אפייה'),
    },
    { key: 'machines', title: 'מכונות', edit: 'machines', html: machines.length ? list(machines) : none('אין מכונות') },
    { key: 'flows', title: 'תזרימי ייצור', edit: 'flows', html: flows.length ? list(flows) : none('לא שויך תזרים') },
    ...(data.spec ? [{
      key: 'spec', title: 'מפרט מוצר — רכיבים', edit: 'composition',
      html: data.spec.text
        ? `<p>${ingredientSpecHTML(data.spec.text)}</p>${data.spec.missingSpec.length ? `<p class="stock-sub">בלי מפרט ספק (מופיע רק השם): ${escapeHtml(data.spec.missingSpec.join(', '))}</p>` : ''}${data.spec.noWeight.length ? `<p class="stock-sub">בלי משקל, ולכן בסוף הרשימה: ${escapeHtml(data.spec.noWeight.join(', '))}</p>` : ''}`
        : none('אין עדיין הרכב'),
    }] : []),
    { key: 'allergens', title: 'אלרגנים', edit: 'allergens', html: facts([['מכיל', labels(detail.allergenIds)], ['עלול להכיל', may]]) },
    {
      key: 'shelf', title: 'חיי מדף ואחסון', edit: 'shelf',
      html: facts([
        ['חיי מדף', formatProductShelfLife(shelf.value, shelf.unit) || String(product.shelfLife || '').trim()],
        ['אחסון', productStorageConditionLabel(resolveProductStorageConditionId(product)) || String(product.storageConditions || '').trim()],
      ]),
    },
    {
      key: 'packaging', title: 'אריזה', edit: 'sell',
      html: facts([['בקרטון', product.unitsPerCarton ? `${product.unitsPerCarton} יח׳` : ''], ['חומרי אריזה', packaging.join(', ')]]),
    },
  ];
}

/** numbers: null — בלי מחיר, עלות ורווח (אוגדן לעובדים) */
export function productSheetHTML(data, numbers) {
  const { detail } = data;
  const missing = numbers ? data.missing : data.missing.filter((m) => m !== 'מחיר ללקוח');
  const num = (label, value) => `<div><span class="stock-sub">${label}</span><strong>${value}</strong></div>`;
  return `
    <article class="product-sheet">
      <header>
        <h1>${escapeHtml(detail.product.name)}</h1>
        <p class="stock-sub">${escapeHtml(detail.category?.name || '')}${detail.product.active ? '' : ' · לא פעיל'}</p>
        <div class="ps-nums">
          ${!numbers ? '' : `${num(`מחיר${numbers.perKg ? ' לק״ג' : ''}`, numbers.noPrice ? '—' : formatMoney(numbers.price))}
          ${num('עלות', numbers.cost > 0 ? formatMoney(numbers.cost) : '—')}
          ${num('רווח', numbers.profit == null ? '—' : formatMoney(numbers.profit))}`}
          ${num('משקל', escapeHtml(formatKgWeight(detail.totalWeightGrams / 1000) || '—'))}
        </div>
      </header>
      ${productSheetSections(data).map((s) => `
        <section class="ps-sec" data-key="${s.key}">
          <div class="ps-head"><h2>${escapeHtml(s.title)}</h2>
            <button type="button" class="btn btn-secondary btn-sm ps-edit" ${s.recipeId ? `data-recipe-id="${s.recipeId}"` : `data-sec="${s.edit}"`} aria-label="ערוך ${escapeHtml(s.title)}">ערוך</button></div>
          ${s.html}
        </section>`).join('')}
      ${missing.length ? `<p class="ps-missing">⚠️ חסר: ${missing.map(escapeHtml).join(' · ')}</p>` : ''}
    </article>`;
}

export const PRODUCT_PRINT_CSS = `
@page { size: A4; margin: 12mm; }
* { box-sizing: border-box; }
body { font-family: -apple-system, "Segoe UI", Arial, sans-serif; color: #111; font-size: 12pt; line-height: 1.4; margin: 0; }
h1 { font-size: 20pt; margin: 0; } h2 { font-size: 13pt; margin: 0 0 3pt; }
header { border-bottom: 2px solid #111; padding-bottom: 6pt; margin-bottom: 8pt; }
section { border-bottom: 1px solid #bbb; padding: 6pt 0; } h2, .ps-comp { break-after: avoid; } li { break-inside: avoid; }
p { margin: 2pt 0; } ul, ol { margin: 2pt 0; padding-inline-start: 18pt; }
.ps-comp { display: flex; justify-content: space-between; margin-top: 4pt; }
.prep-setup { display: block; font-size: .85em; color: #555; } .ps-ing { display: inline-block; margin-inline-end: 12pt; } .ps-notes { white-space: pre-wrap; }
.ps-fact span::after { content: ": "; } footer { font-size: 9pt; color: #555; margin-top: 8pt; }`;

/** תוכן הדף למטבח: בלי מחיר, עלות ורווח, ובלי חלקים ריקים */
export function productSheetPrintBody(data) {
  const { product, category, totalWeightGrams } = data.detail;
  const weight = formatKgWeight(totalWeightGrams / 1000);
  return `
    <header><h1>${escapeHtml(product.name)}</h1><p>${escapeHtml([category?.name, weight && `משקל ${weight}`].filter(Boolean).join(' · '))}</p></header>
    ${productSheetSections(data).filter((s) => !s.html.startsWith('<p class="ps-none">')).map((s) => `<section><h2>${escapeHtml(s.title)}</h2>${s.html}</section>`).join('') || '<p>עוד לא הוזנו פרטים למוצר הזה.</p>'}`;
}

export function buildProductSheetPrintHtml(data) {
  return `<!DOCTYPE html><html lang="he" dir="rtl"><head><meta charset="UTF-8"><title>${escapeHtml(data.detail.product.name)}</title><style>${PRODUCT_PRINT_CSS}</style></head><body>
    ${productSheetPrintBody(data)}
    <footer>הודפס: ${escapeHtml(formatDate(todayISO()))}</footer></body></html>`;
}
