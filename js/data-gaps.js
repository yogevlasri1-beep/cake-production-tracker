/**
 * «הזנת דאטה» — מה עוד חסר בבנייה של האפליקציה, לפי עמדות.
 * לא רושם נתונים: כל שורה פותחת את המקום היחיד שבו הנתון נרשם. רק הסימון «לא רלוונטי» נשמר כאן.
 * לא כולל את התיעוד היומי (אצוות, מנות, ניקיונות, יומן ניטור).
 */
import { db, getSetting, setSetting } from './db.js?v=805';
import {
  buildMaterialsByNameKey, formatProductShelfLife, getMaterialEffectivePricePerKg, getRecipe, resolveRecipeIngredientMaterial,
} from './kitchen-db.js?v=805';
import { getHaccpPlanReadiness, haccpPrpTopicLabel } from './haccp-db.js?v=805';
import { withFlowPrep } from './process-materials.js?v=805';
import { PLANT_SETTING_KEY } from './plant-db.js?v=805';
import { loadBinder } from './binder.js?v=805';
import { monthLabel, stockLotRef, todayISO } from './utils.js?v=805';

const text = (v) => String(v || '').trim();
const num = (v) => Number(v) || 0;
const byName = (a, b) => String(a.name).localeCompare(String(b.name), 'he');

/** יש לחומר מחיר שאפשר לחשב איתו */
export const materialHasPrice = (m) => m?.isFree === true || num(m?.unitPrice) > 0 || num(getMaterialEffectivePricePerKg(m)) > 0;

/** מה כדאי להשלים קודם — לפי מה שמשפיע הכי הרבה */
const FIRST = ['material-price', 'composition', 'product-price', 'material-allergens', 'lot-ref', 'packaging-price', 'flow-shelf', 'product-shelf', 'procedures', 'haccp-steps'];

/** בטיחות ועקיבות: תמיד חובה, אי אפשר להסתיר */
const ALWAYS_NEEDED = new Set(['material-allergens', 'lot-ref', 'haccp-steps', 'haccp-prp', 'haccp-plan']);
export const canSkipGap = (taskId) => !ALWAYS_NEEDED.has(taskId);

/**
 * «לא רלוונטי»: הגדרה אחת לכל נושא, רשימת שמות. לפי שם ולא לפי מספר, כי המספר המקומי שונה בין מכשירים.
 * הנתון עצמו לא משתנה, רק לא נספר כחסר.
 */
const SKIP_PREFIX = 'dataNotRelevant.';

export async function setGapNotRelevant(taskId, names, skip) {
  if (!canSkipGap(taskId)) throw new Error('הנתון הזה חובה, אי אפשר לסמן אותו כלא רלוונטי');
  const key = SKIP_PREFIX + taskId;
  await db.transaction('rw', db.settings, async () => {
    const set = new Set(await getSetting(key) || []);
    for (const name of names.map(text).filter(Boolean)) { if (skip) set.add(name); else set.delete(name); }
    await setSetting(key, [...set]);
  });
}

async function loadNotRelevant() {
  const rows = await db.settings.where('key').startsWith(SKIP_PREFIX).toArray();
  return Object.fromEntries(rows.map((r) => [r.key.slice(SKIP_PREFIX.length), Array.isArray(r.value) ? r.value : []]));
}

/** חישוב טהור מתוך הרשומות. go = לאן הלחיצה פותחת (ראו js/screens/data-entry.js) */
export function buildDataGaps({
  products = [], categories = [], binder = new Map(), flows = [], flowSteps = [], flowLinks = [], cleaningTasks = [],
  recipes = [], linkedRecipeIds = new Set(), usedMaterials = [], packagingMaterials = [], suppliers = [], materials = [],
  machines = [], machineFields = [], machineLinks = [], lots = [], employees = [], targets = [], cleaningLists = [],
  procedures = [], haccp = null, haccpTopics = [], reports = null, maintenance = 0, notRelevant = {},
}) {
  const task = (id, title, why, rows, isMissing, toItem, extra = {}) => {
    const missing = rows.filter(isMissing).map((r) => ({ id: r.id, label: r.name, ...toItem(r) }));
    return { id, title, why, total: rows.length, missing, ...extra };
  };
  const one = (id, title, why, ok, go) => ({ id, title, why, total: 1, missing: ok ? [] : [{ id, label: title, go }] });

  const active = products.filter((p) => p.active !== false).sort(byName);
  const product = (sec) => (p) => ({ go: { to: 'product', id: p.id, sec } });
  const lacks = (what) => (p) => (binder.get(num(p.id)) || []).includes(what);
  const groupOf = new Map(categories.map((c) => [num(c.id), num(c.groupId)]));

  const productFlows = flows.filter((f) => f.flowKind !== 'process').sort(byName);
  const materialFlows = flows.filter((f) => f.flowKind === 'process').sort(byName);
  const inFlow = (p) => flowLinks.some((l) => num(l.productId) === num(p.id))
    || productFlows.some((f) => (num(f.categoryId) && num(f.categoryId) === num(p.categoryId))
      || (num(f.categoryGroupId) && num(f.categoryGroupId) === groupOf.get(num(p.categoryId))));
  const flow = (f) => ({ go: { to: 'flow', id: f.id } });
  const materialFlow = (f) => ({ go: { to: 'materialFlow', id: f.id } });
  const has = (rows, key, id) => rows.some((r) => num(r[key]) === num(id));

  const material = (m) => ({ go: { to: 'material', id: m.id } });
  const recipe = (r) => ({ go: { to: 'recipe', id: r.id } });
  const mainRecipes = recipes.filter((r) => !r.parentRecipeId).sort(byName);
  const used = [...usedMaterials].sort(byName);
  const paid = used.filter((m) => m.isFree !== true);
  const usedSupplierIds = new Set(materials.filter((m) => m.active !== false).map((m) => num(m.supplierId)).filter(Boolean));
  const inStock = lots.filter((l) => num(l.qtyOnHand) > 0);
  const nameOfMaterial = new Map(materials.map((m) => [num(m.id), m.name]));
  const stocked = new Set(lots.map((l) => nameOfMaterial.get(num(l.rawMaterialId))));

  const stations = [
    {
      id: 'production', icon: '🏭', title: 'תיעוד יצור', tasks: [
        task('composition', 'הרכב', 'בלי הרכב אין עלות, רווח ואלרגנים', active, lacks('הרכב'), product('composition')),
        task('product-price', 'מחיר ללקוח', 'בלי מחיר המוצר לא נספר בהכנסות', active, (p) => !(num(p.unitPrice) > 0), product('sell')),
        task('product-weight', 'משקל ליחידה', 'למדבקה ולחישוב ק״ג', active.filter((p) => p.priceUnit !== 'kg'), (p) => !(num(p.unitWeightKg) > 0), product('sell')),
        task('product-packaging', 'חומרי אריזה', 'נכנס לעלות המוצר', active, (p) => !(p.packagingItems || []).length && !p.packagingMaterialId && !(num(p.packagingCost) > 0), product('sell')),
        task('product-carton', 'כמה יחידות בקרטון', 'לתוכנית עבודה ולהזמנות', active, (p) => !(num(p.unitsPerCarton) > 0), product('sell')),
        task('product-trolley', 'כמה יחידות בעגלה', 'לחישוב עגלות בתוכנית העבודה', active, (p) => !(num(p.trolleyBakeUnits) > 0 || num(p.trolleyFrozenUnits) > 0), product('sell')),
        task('product-shelf', 'חיי מדף', 'לתוקף שעל המדבקה', active, (p) => !formatProductShelfLife(p.shelfLifeValue, p.shelfLifeUnit) && !text(p.shelfLife), product('shelf')),
        task('product-storage', 'תנאי אחסון', 'למדבקה ולמפרט', active, (p) => !p.storageConditionId && !text(p.storageConditions), product('shelf')),
        task('product-baking', 'פרופיל אפייה', 'טמפרטורה וזמן לעובדים', active, lacks('אפייה'), product('baking')),
        task('product-flow', 'שיוך לתזרים', 'בלי תזרים אי אפשר לפתוח אצווה', active, (p) => !inFlow(p), product('flows')),
        task('product-prep', 'הוראות הכנה למוצר', 'מה עושים במוצר: מילוי, אפייה, קירור', active, (p) => !p.prepGuideId, product('guide')),
        task('flow-steps', 'שלבים בתזרים מוצר', 'מה העובד מסמן', productFlows, (f) => !has(flowSteps, 'flowId', f.id), flow),
        task('flow-cleaning', 'משימות ניקיון בתזרים מוצר', 'לתיעוד ניקיון אחרי אצווה', productFlows, (f) => !has(cleaningTasks, 'flowId', f.id), flow),
        task('flow-recipe', 'מתכון או חומרים בתזרים חומר', 'למשקל ולעלות', materialFlows, (f) => !f.recipeId && !(f.materials || []).length, materialFlow),
        task('flow-shelf', 'כמה ימים החומר מחזיק', 'לתוקף ולהתראה לפני שפג', materialFlows, (f) => !(num(f.shelfLifeDays) > 0), materialFlow),
        task('flow-work', 'עובדים ודקות עבודה לאצווה', 'לעלות העבודה של כל מוצר', [...productFlows, ...materialFlows], (f) => !(num(f.workers) > 0 && num(f.workMinutes) > 0), () => ({ go: { to: 'flowWork' } }), { bulk: ['flowWork', '⏱ מלא את כולם בטבלה אחת'] }),
        task('flow-links', 'באילו תזרימי מוצר החומר מופיע', 'לעקיבות מחומר למוצר', materialFlows, (f) => !(f.linkedProductFlowIds || []).length, materialFlow),
      ],
    },
    {
      id: 'materials', icon: '🌾', title: 'ספקים · חומרי גלם', tasks: [
        task('material-price', 'מחיר לחומרים שבשימוש', 'בלי מחיר העלות של המוצר נמוכה מהאמת', paid, (m) => !materialHasPrice(m), material),
        task('material-allergens', 'בדיקת אלרגנים', 'בלי זה «מכיל» לא מודפס במדבקה', used, (m) => !m.allergensReviewedAt, material, { bulk: ['allergens', 'עבור על כולם ברשימה אחת'] }),
        task('material-spec', 'מפרט ספק', 'רכיבים, «עלול להכיל» וערכים תזונתיים', paid, (m) => !m.spec && !(m.skuVariants || []).some((v) => v?.spec), material, { bulk: ['specs', 'סרוק כמה מפרטים יחד'] }),
        task('material-supplier', 'שיוך לספק', 'להזמנות ולעקיבות', paid, (m) => !m.supplierId, material),
        task('packaging-price', 'מחיר לחומרי אריזה', 'נכנס לעלות המוצר', [...packagingMaterials].sort(byName), (m) => !materialHasPrice(m), material),
        task('supplier-phone', 'טלפון של ספק', 'לשליחת הזמנה בוואטסאפ', suppliers.filter((s) => usedSupplierIds.has(num(s.id))).sort(byName), (s) => !text(s.whatsapp) && !text(s.phone), (s) => ({ go: { to: 'supplier', id: s.id } })),
      ],
    },
    {
      id: 'recipes', icon: '📒', title: 'מתכונים', tasks: [
        task('recipe-ingredients', 'חומרים במתכון', 'בלי חומרים אין עלות', recipes, (r) => !(r.ingredients || []).length, recipe),
        task('recipe-prep', 'דרך הכנה', 'לספר המתכונים, לאוגדן ולעובדים', mainRecipes, (r) => !(r.prepSteps || []).some(text) && !text(r.notes), recipe),
        task('recipe-product', 'שיוך למוצר', 'מתכון שלא משויך לא נכנס לעלות של אף מוצר', mainRecipes, (r) => !linkedRecipeIds.has(num(r.id)), recipe),
        task('machine-fields', 'פרמטרים למכונה', 'מהירות, זמן, עובי', machines, (m) => !has(machineFields, 'machineId', m.id), () => ({ go: { to: 'recipeTab', tab: 'machines' } })),
        task('machine-links', 'שיוך מוצרים למכונה', 'שהעובד יראה את ההגדרה הנכונה', machines, (m) => !has(machineLinks, 'machineId', m.id), () => ({ go: { to: 'recipeTab', tab: 'machines' } })),
      ],
    },
    {
      id: 'inventory', icon: '📦', title: 'מלאי', tasks: [
        task('lot-ref', 'מספר מנה או תוקף למה שבמחסן', 'בלי זה אין עקיבות', inStock.map((l) => ({ ...l, name: nameOfMaterial.get(num(l.rawMaterialId)) || 'חומר' })), (l) => !stockLotRef(l), () => ({ go: { to: 'inventory', tab: 'stock' } })),
        task('stock-open', 'חומרים בשימוש שאין להם מלאי', 'ספירה ראשונה, כדי שהמלאי יהיה אמיתי', paid, (m) => !stocked.has(m.name), () => ({ go: { to: 'inventory', tab: 'count' } })),
      ],
    },
    {
      id: 'manager', icon: '👔', title: 'מנהל', tasks: [
        task('procedures', 'נהלי עבודה', 'יש טקסט מוכן. עוברים, מתקנים ושומרים', procedures.map((p) => ({ ...p, id: p.topicId, name: p.title })), (p) => !p.saved, () => ({ go: { to: 'manager', tab: 'procedures' } })),
        one('employees', 'רשימת עובדים', 'לאחריות על משימות', employees.length > 0, { to: 'manager', tab: 'team' }),
        one('targets', 'יעדי ייצור', 'להשוואה מול מה שיוצר', targets.some((t) => num(t.quantity) > 0), { to: 'manager', tab: 'targets' }),
        one('cleaning-lists', 'רשימות ניקוי למחלקות', 'לתיעוד ניקיון', cleaningLists.length > 0, { to: 'manager', tab: 'cleaning' }),
      ],
    },
    {
      id: 'haccp', icon: '🛡', title: 'HACCP', tasks: haccp ? [
        task('haccp-steps', 'שלבי התכנית', 'להשלמת התכנית לביקורת', haccp.items.map((i) => ({ ...i, name: i.label })), (i) => !i.done, (i) => ({ sub: i.detail, go: { to: 'haccp', step: i.stepId } })),
        task('haccp-prp', 'תוכן לתכניות הקדם', 'מה עושים בפועל בכל נושא', haccpTopics, (t) => !t.done, () => ({ go: { to: 'haccp', step: 'prp' } })),
      ] : [one('haccp-plan', 'תכנית HACCP', 'אין עדיין תכנית', false, { to: 'haccp', step: 'overview' })],
    },
    {
      id: 'catalog', icon: '🖼', title: 'קטלוג מוצרים', tasks: [
        task('product-image', 'תמונה למוצר', 'לקטלוג שנשלח ללקוחות', active, (p) => !p.imageDataUrl, () => ({ go: { to: 'catalog' } }), { bulk: ['photos', '📷 צלם את כולם ברצף'] }),
      ],
    },
    {
      id: 'finance', icon: '₪', title: 'כספים', tasks: reports ? [
        one('finance-tb', `מאזן בוחן · ${reports.label}`, 'לרווחיות האמיתית של החודש', reports.trialBalance, { to: 'finance' }),
        one('finance-payroll', `דוח מעסיק (שכר) · ${reports.label}`, 'לעלות עבודה', reports.payroll, { to: 'finance' }),
      ] : [],
    },
    {
      id: 'plant', icon: '🛠', title: 'שיפור המפעל', tasks: [
        one('maintenance', 'רשימת תחזוקה', 'תזכורת לתנורים, מקררים ומכונות', maintenance > 0, { to: 'plant' }),
      ],
    },
  ].map((s) => {
    // רשימה ריקה (למשל אין עדיין תזרימי חומר) — אין מה להשלים, לא מציגים
    const tasks = s.tasks.filter((t) => t.total > 0).map((t) => {
      const names = new Set(canSkipGap(t.id) ? notRelevant[t.id] || [] : []);
      const skipped = t.missing.filter((m) => names.has(text(m.label)));
      return { ...t, single: t.total === 1, total: t.total - skipped.length, missing: t.missing.filter((m) => !skipped.includes(m)), skipped };
    })
      .map((t) => (s.id === 'production' ? { ...t, group: t.id.startsWith('flow-') ? 'תזרימים' : 'מוצרים' } : t));
    const total = tasks.reduce((n, t) => n + t.total, 0);
    const missing = tasks.reduce((n, t) => n + t.missing.length, 0);
    return { ...s, tasks, total, missing };
  }).filter((s) => s.tasks.length);

  const total = stations.reduce((n, s) => n + s.total, 0);
  const missing = stations.reduce((n, s) => n + s.missing, 0);
  const all = stations.flatMap((s) => s.tasks);
  return {
    stations,
    total,
    missing,
    skipped: stations.reduce((n, s) => n + s.tasks.reduce((k, t) => k + t.skipped.length, 0), 0),
    percent: total ? Math.floor(((total - missing) / total) * 100) : 100,
    first: FIRST.map((id) => all.find((t) => t.id === id)).filter((t) => t?.missing.length).slice(0, 3),
  };
}

/** חומרי הגלם שנכנסים למתכונים ולמנות: id → חומר */
export function materialsInUse({ recipes, portions, materials }) {
  const matById = new Map(materials.map((m) => [m.id, m]));
  const byNameKey = buildMaterialsByNameKey(materials);
  const used = new Map();
  const add = (m) => { if (m && !used.has(m.id)) used.set(m.id, m); };
  for (const r of recipes) for (const ing of r.ingredients || []) add(resolveRecipeIngredientMaterial(ing, { matById, byNameKey })?.mat);
  for (const c of portions) add(matById.get(Number(c.rawMaterialId)));
  return used;
}

export async function loadUsedMaterialIds() {
  const [rows, portions, materials] = await Promise.all([db.recipes.toArray(), db.productPortionComponents.toArray(), db.rawMaterials.toArray()]);
  const recipes = await withFlowPrep((await Promise.all(rows.map((r) => getRecipe(r.id)))).filter(Boolean));
  return new Set(materialsInUse({ recipes, portions, materials }).keys());
}

export async function loadDataGaps() {
  // קודם האוגדן, אחר כך המתכונים — כדי לא לקרוא את אותו מתכון פעמיים במקביל
  const binderData = await loadBinder();
  const table = (name) => (db[name] ? db[name].toArray() : []);
  const [
    products, categories, flows, flowSteps, flowLinks, cleaningTasks, recipeRows, components, portions, recipeLinks, categoryLinks,
    groupLinks, materials, suppliers, machines, machineFields, machineLinks, lots, employees, targets, cleaningLists, prp, imports, plans,
    plant, planSetting, notRelevant,
  ] = await Promise.all([
    ...['products', 'categories', 'flows', 'flowSteps', 'productFlowLinks', 'flowCleaningTasks', 'recipes', 'productRecipeComponents',
      'productPortionComponents', 'recipeProductLinks', 'recipeProductCategoryLinks', 'recipeProductGroupLinks', 'rawMaterials', 'suppliers',
      'productionMachines', 'productionMachineFields', 'productionMachineProducts', 'activeLots', 'managerEmployees', 'targets',
      'departmentCleaningLists', 'haccpPrpControls', 'financeImports', 'haccpPlans'].map(table),
    // לא loadPlant: היא יוצרת מפת ברירת מחדל כשאין
    getSetting(PLANT_SETTING_KEY), getSetting('haccpActivePlanId'), loadNotRelevant(),
  ]);

  const recipes = await withFlowPrep((await Promise.all(recipeRows.map((r) => getRecipe(r.id)))).filter(Boolean));
  const matById = new Map(materials.map((m) => [m.id, m]));
  const used = materialsInUse({ recipes, portions, materials });

  const activeProducts = products.filter((p) => p.active !== false);
  const packaging = new Map(activeProducts.flatMap((p) => [p.packagingMaterialId, ...(p.packagingItems || []).map((i) => i.materialId)])
    .map((id) => matById.get(Number(id))).filter(Boolean).map((m) => [m.id, m]));

  // מתכון משויך: בהרכב של מוצר, בקישור למוצר / קטגוריה, או מתכון של תזרים חומר
  const linkedRecipeIds = new Set([
    ...[...components, ...recipeLinks, ...categoryLinks, ...groupLinks].map((l) => Number(l.recipeId)),
    ...flows.map((f) => Number(f.recipeId)),
    ...recipes.filter((r) => components.some((c) => Number(c.recipeId) === Number(r.id))).map((r) => Number(r.parentRecipeId)),
    ...recipes.filter((r) => r.linkedProductId).map((r) => Number(r.id)),
  ]);

  const plan = plans.find((p) => Number(p.id) === Number(planSetting)) || plans[0] || null;
  const haccp = plan ? await getHaccpPlanReadiness(plan.id).catch(() => null) : null;
  const inProcedures = new Set(binderData.procedures.map((p) => p.topicId));
  const haccpTopics = prp.filter((c) => plan && Number(c.planId) === Number(plan.id) && !inProcedures.has(c.topicId))
    .map((c) => ({ id: c.topicId, name: haccpPrpTopicLabel(c.topicId), done: !!text(c.procedureSummary) }));

  // החודש האחרון שהסתיים
  const month = new Date(`${todayISO().slice(0, 7)}-01T12:00:00`);
  month.setMonth(month.getMonth() - 1);
  const key = `${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, '0')}`;
  const report = (type) => imports.some((i) => i.reportType === type && String(i.periodStart || '').slice(0, 7) <= key && String(i.periodEnd || i.periodStart || '').slice(0, 7) >= key);

  return buildDataGaps({
    notRelevant,
    products, categories, flows, flowSteps, flowLinks, cleaningTasks, recipes, linkedRecipeIds, materials, suppliers,
    machines, machineFields, machineLinks, lots, employees, targets, cleaningLists, haccp, haccpTopics,
    binder: new Map(binderData.groups.flatMap((g) => g.products).map((p) => [p.id, p.missing])),
    usedMaterials: [...used.values()].filter((m) => m.active !== false),
    packagingMaterials: [...packaging.values()],
    procedures: binderData.procedures,
    reports: { label: monthLabel(month.getFullYear(), month.getMonth() + 1), trialBalance: report('trial_balance'), payroll: report('payroll') },
    maintenance: (plant?.maintenance || []).filter((m) => !m.deletedAt).length,
  });
}
