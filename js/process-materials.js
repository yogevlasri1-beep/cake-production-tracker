import { db, getProductionRun, getFlowStepsForFlow, getFlowCleaningTasks } from './db.js?v=816';
import { ValidationError, sanitizeName, sanitizeProductId } from './validators.js?v=816';
import { todayISO, localDateTimeISO } from './utils.js?v=816';
import {
  getRecipe,
  getRecipes,
  getRecipeGroups,
  getRecipeSubCategories,
  updateRecipe,
  getRecipeCostingIngredients,
  recipeTotalWeightGrams,
  scaleIngredientsToTargetGrams,
  computeRecipeMaterialsCostFiltered,
  computePricePerKg,
  getProductionMachines,
  getProductionMachineFields,
  getMachineSettingsForRecipe,
  machineValueForStep,
} from './kitchen-db.js?v=816';
import {
  addDaysToISO,
  flowRecipeCategory,
  recipeCategoryChoices,
  expiryStatus,
  frozenExpiry,
  foldStepWeights,
  formatProcessBatchCode,
  isProcessBatchCode,
  isProcessFlow,
  isProcessRun,
  julianDayCode,
  kgFromOutputPercent,
  percentFromKg,
  processRemainingKg,
  processStepLosesWeight,
  processStepType,
  resolveNamedRow,
  rollingCostPerKg,
  roundQty,
  sumKg,
  validateProcessWeights,
  processFlowConflict,
  processFlowConflictMessage,
  resolveEndQuantities,
  yieldOutsideBand,
  yieldPercent,
  buildStepsFromRecipePrep,
  buildRecipePrepFromSteps,
  overlayRecipePrep,
  sanitizeStepParams,
  sanitizeStepMachine,
  PROCESS_STEP_PARAM_FIELDS,
  sanitizeRecipeMultiplier,
  multiplierFromIngredient,
  recipeBatchSummary,
} from './process-materials-math.js?v=816';

export {
  expiryStatus,
  frozenExpiry,
  formatProcessBatchCode,
  isProcessBatchCode,
  isProcessFlow,
  isProcessRun,
  processRemainingKg,
  rollingCostPerKg,
};

function newRowId() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export async function listProcessFlows() {
  const flows = await db.flows.toArray();
  return flows
    .filter((flow) => isProcessFlow(flow))
    .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.name.localeCompare(b.name, 'he'));
}

async function categoryFields(categoryGroupId) {
  const gid = sanitizeProductId(categoryGroupId);
  if (!gid) return { categoryId: null, categoryGroupId: null };
  const group = await db.categoryGroups.get(gid);
  if (!group) throw new ValidationError('קטגוריה לא נמצאה');
  return { categoryId: null, categoryGroupId: gid };
}

/** קטגוריות המתכונים לבחירה בתזרימי חומר */
export async function listFlowCategories() {
  const [subs, groups] = await Promise.all([getRecipeSubCategories(), getRecipeGroups()]);
  return recipeCategoryChoices(subs, groups);
}

const storedCategory = (category) => ({ recipeCategoryName: category?.name || null, recipeCategoryGroup: category?.group || null });

async function pickedCategory(categoryId) {
  if (!categoryId) return storedCategory(null);
  const category = (await listFlowCategories()).find((c) => c.id === Number(categoryId));
  if (!category) throw new ValidationError('קטגוריה לא נמצאה');
  return storedCategory(category);
}

/** הקטגוריה שרואים עכשיו — נשמרת על תזרים שנשאר בלי מתכון */
async function keptCategory(flow) {
  return storedCategory(flowRecipeCategory(flow, await getRecipes(), await listFlowCategories()).category);
}

function cleanMaterial(row) {
  const name = sanitizeName(row?.name, 80);
  if (!name) return null;
  const kind = row?.kind === 'supplier' || row?.kind === 'process' ? row.kind : 'recipe';
  const quantity = Number(row?.quantity);
  return {
    id: String(row?.id || newRowId()),
    kind,
    name,
    recipeIngredientId: kind === 'recipe' && row?.recipeIngredientId ? Number(row.recipeIngredientId) : null,
    rawMaterialId: row?.rawMaterialId ? Number(row.rawMaterialId) : null,
    sourceFlowId: kind === 'process' && row?.sourceFlowId ? Number(row.sourceFlowId) : null,
    sourceFlowName: kind === 'process' ? sanitizeName(row?.sourceFlowName || row?.name, 80) : null,
    // חומר מהמתכון שנמשך מתזרים חומר אחר (למשל «תפוחים» ← «תפוחים מבושלים»)
    pullFlowId: kind === 'recipe' && Number(row?.pullFlowId) > 0 ? Number(row.pullFlowId) : null,
    pullFlowName: kind === 'recipe' && Number(row?.pullFlowId) > 0 ? (sanitizeName(row?.pullFlowName, 80) || null) : null,
    // חומר מתזרים אחר שנוסף על המתכון, ולא במקום חומר שבו
    ...(kind === 'process' && row?.asExtra ? { asExtra: true } : {}),
    quantity: Number.isFinite(quantity) && quantity > 0 ? quantity : null,
    unit: String(row?.unit || '').trim().slice(0, 20),
  };
}

export async function materialsFromRecipe(recipeId) {
  const recipe = recipeId ? await getRecipe(Number(recipeId)) : null;
  if (!recipe) return [];
  // כולל תוספות לאחר הכנה (למשל מרגרינה לקיפול) — הן כבר נספרות במשקל ובעלות
  return (await getRecipeCostingIngredients(recipe)).map((ingredient) => cleanMaterial({
    kind: 'recipe',
    name: ingredient.name,
    recipeIngredientId: ingredient.id,
    rawMaterialId: ingredient.rawMaterialId,
    quantity: ingredient.quantity,
    unit: ingredient.unit,
  })).filter(Boolean);
}

async function resolveRecipe(flow) {
  if (!flow?.recipeId && !flow?.recipeName) return null;
  const recipes = await getRecipes();
  const match = resolveNamedRow(recipes, flow.recipeId, flow.recipeName);
  return match ? getRecipe(match.id) : null;
}

export async function createProcessFlow({
  name,
  recipeId = null,
  categoryGroupId = null,
  recipeCategoryId = null,
  shelfLifeDays = null,
  frozenShelfLifeDays = null,
  expectedYieldPct = null,
  linkedProductFlowIds = [],
  followRecipePrep = null,
} = {}) {
  const cleanName = sanitizeName(name, 60);
  if (!String(name || '').trim()) throw new ValidationError('שם החומר לא תקין');
  if (!cleanName) throw new ValidationError('השם ארוך מ־60 תווים');
  const flows = await listProcessFlows();
  const conflict = processFlowConflict(flows, { name: cleanName, recipeId });
  if (conflict) throw new ValidationError(processFlowConflictMessage(conflict));
  const maxOrder = flows.reduce((max, flow) => Math.max(max, flow.sortOrder ?? 0), 0);
  const days = Number(shelfLifeDays);
  const frozenDays = Number(frozenShelfLifeDays);
  const expected = Number(expectedYieldPct);
  const links = [...new Set((linkedProductFlowIds || []).map((id) => Number(id)).filter(Boolean))];
  const category = { ...await categoryFields(categoryGroupId), ...await pickedCategory(recipeCategoryId) };
  const recipe = recipeId ? await getRecipe(Number(recipeId)) : null;
  const materials = await materialsFromRecipe(recipe?.id);
  const follow = !!recipe && (followRecipePrep == null ? (recipe.prepSteps || []).length > 0 : !!followRecipePrep);
  const flowId = await db.flows.add({
    ...category,
    name: cleanName,
    sortOrder: maxOrder + 1,
    isDefault: false,
    flowKind: 'process',
    recipeId: recipe ? Number(recipe.id) : null,
    recipeName: recipe?.name || null,
    shelfLifeDays: Number.isFinite(days) && days > 0 ? Math.round(days) : null,
    frozenShelfLifeDays: Number.isFinite(frozenDays) && frozenDays > 0 ? Math.round(frozenDays) : null,
    expectedYieldPct: Number.isFinite(expected) && expected > 0 ? roundQty(expected, 1) : null,
    linkedProductFlowIds: links,
    materials,
    // ברירת מחדל: מתכון עם דרך הכנה → התזרים עוקב אחריה
    followRecipePrep: follow,
    // אין דרך הכנה במתכון → היא נכתבת מהשלבים שבונים כאן
    pushToRecipePrep: !!recipe && !follow && !(recipe.prepSteps || []).length,
  });
  await syncProcessFlowStepsFromRecipe(flowId);
  return flowId;
}

const COPY_SKIP = new Set(['id', 'flowId', 'updatedAt', 'fromRecipePrep']);
const copyFields = (row) => Object.fromEntries(Object.entries(row).filter(([key]) => !COPY_SKIP.has(key) && !key.endsWith('Sid')));

/**
 * שכפול תזרים חומר: הכול מועתק חוץ מהמתכון, שנבחר מחדש. מהמקור רק קוראים.
 * חומרי המתכון באים מהמתכון החדש; משיכה מתזרים אחר נשמרת לחומר באותו שם.
 */
export async function duplicateProcessFlow(sourceFlowId, { name, recipeId = null } = {}) {
  const source = await db.flows.get(Number(sourceFlowId));
  if (!source || !isProcessFlow(source)) throw new ValidationError('תזרים חומר לא נמצא');
  if (!String(name || '').trim()) throw new ValidationError('שם החומר לא תקין');
  const cleanName = sanitizeName(name, 60);
  if (!cleanName) throw new ValidationError('השם ארוך מ־60 תווים');
  const flows = await listProcessFlows();
  const conflict = processFlowConflict(flows, { name: cleanName, recipeId });
  if (conflict) throw new ValidationError(processFlowConflictMessage(conflict));
  const recipe = recipeId ? await getRecipe(Number(recipeId)) : null;
  if (recipeId && !recipe) throw new ValidationError('המתכון לא נמצא');

  const oldMaterials = source.materials || [];
  const pulls = new Map(oldMaterials.filter((m) => m.kind === 'recipe' && Number(m.pullFlowId) > 0)
    .map((m) => [looseName(m.name), m]));
  const materials = [
    ...(await materialsFromRecipe(recipe?.id)).map((m) => {
      const pull = pulls.get(looseName(m.name));
      return pull ? { ...m, pullFlowId: pull.pullFlowId, pullFlowName: pull.pullFlowName || null } : m;
    }),
    ...oldMaterials.filter((m) => m.kind !== 'recipe').map((m) => cleanMaterial({ ...m, id: null })).filter(Boolean),
  ];
  const category = await keptCategory(source);
  const [steps, cleans, checks] = await Promise.all([
    getFlowStepsForFlow(source.id),
    getFlowCleaningTasks(source.id),
    db.flowChecklistItems.where('flowId').equals(source.id).toArray(),
  ]);
  return db.transaction('rw', db.flows, db.flowSteps, db.flowCleaningTasks, db.flowChecklistItems, async () => {
    const flowId = await db.flows.add({
      categoryId: source.categoryId || null,
      categoryGroupId: source.categoryGroupId || null,
      ...category,
      name: cleanName,
      sortOrder: flows.reduce((max, flow) => Math.max(max, flow.sortOrder ?? 0), 0) + 1,
      isDefault: false,
      flowKind: 'process',
      recipeId: recipe ? Number(recipe.id) : null,
      recipeName: recipe?.name || null,
      shelfLifeDays: source.shelfLifeDays ?? null,
      frozenShelfLifeDays: source.frozenShelfLifeDays ?? null,
      expectedYieldPct: source.expectedYieldPct ?? null,
      workers: source.workers ?? null,
      workMinutes: source.workMinutes ?? null,
      linkedProductFlowIds: [...(source.linkedProductFlowIds || [])],
      materials,
      // לא לפי המתכון: זה היה מחליף את השלבים שהועתקו
      followRecipePrep: false,
      pushToRecipePrep: !!recipe && !(recipe.prepSteps || []).length,
    });
    for (const step of steps) await db.flowSteps.add({ ...structuredClone(copyFields(step)), flowId });
    for (const task of cleans) await db.flowCleaningTasks.add({ ...copyFields(task), flowId });
    for (const link of checks) await db.flowChecklistItems.add({ ...copyFields(link), flowId });
    return flowId;
  });
}

/** עדכון בלי לגעת בשם ובמתכון — רק אם התזרים עוקב אחרי המתכון */
function yieldFromBakeLoss(recipe) {
  const loss = Number(recipe?.processParams?.bakeLossPct);
  return loss > 0 && loss < 100 ? roundQty(100 - loss, 1) : null;
}

/**
 * שלבי התזרים = דרך ההכנה של המתכון (כשמסומן «לפי דרך ההכנה»).
 * מעדכן שלבים קיימים במקום, מוסיף חסרים ומוריד עודפים. אצוות שכבר התחילו לא מושפעות — הן שומרות עותק של השלבים.
 * @returns {Promise<number|null>} מספר השלבים, או null כשהתזרים לא עוקב / אין דרך הכנה
 */
export async function syncProcessFlowStepsFromRecipe(flowId) {
  const flow = await db.flows.get(Number(flowId));
  if (!flow || !isProcessFlow(flow) || !flow.followRecipePrep || !flow.recipeId) return null;
  const recipe = await getRecipe(Number(flow.recipeId));
  const wanted = buildStepsFromRecipePrep(recipe);
  if (!wanted.length) return null;
  const existing = await getFlowStepsForFlow(flow.id);
  await db.transaction('rw', db.flowSteps, db.flows, async () => {
    for (let i = 0; i < wanted.length; i += 1) {
      const w = wanted[i];
      const type = processStepType(w.processType) || processStepType('plain');
      const fields = {
        name: sanitizeName(w.name, 80) || type.label,
        detail: String(w.detail || '').slice(0, 300),
        processType: type.id,
        tracksYield: type.losesWeight,
        ...sanitizeStepParams(w),
        ...sanitizeStepMachine(null),
        sortOrder: i + 1,
        fromRecipePrep: true,
      };
      if (existing[i]) await db.flowSteps.update(existing[i].id, fields);
      else {
        await db.flowSteps.add({
          flowId: flow.id,
          categoryId: flow.categoryId || null,
          categoryGroupId: flow.categoryGroupId || null,
          tracksPortions: false,
          tracksProduction: false,
          portionUnit: null,
          portionSize: null,
          ...fields,
        });
      }
    }
    for (const extra of existing.slice(wanted.length)) await db.flowSteps.delete(extra.id);
    const y = yieldFromBakeLoss(recipe);
    if (y && !(Number(flow.expectedYieldPct) > 0)) await db.flows.update(flow.id, { expectedYieldPct: y });
  });
  return wanted.length;
}

/**
 * הכיוון ההפוך: שלבי התזרים → «דרך הכנה» של המתכון (כשמסומן «המתכון לפי התזרים»).
 * @returns {Promise<boolean>} true אם המתכון עודכן
 */
export async function pushProcessFlowStepsToRecipe(flowId) {
  const flow = await db.flows.get(Number(flowId));
  if (!flow || !isProcessFlow(flow) || !flow.pushToRecipePrep || !flow.recipeId) return false;
  const recipe = await getRecipe(Number(flow.recipeId));
  if (!recipe) return false;
  const steps = await getFlowStepsForFlow(flow.id);
  if (!steps.length) return false;
  const { prepSteps, params } = buildRecipePrepFromSteps(steps);
  const keep = recipe.processParams?.bakeLossPct != null ? { bakeLossPct: recipe.processParams.bakeLossPct } : {};
  await updateRecipe(recipe.id, { prepSteps, processParams: { ...keep, ...params } });
  await syncProcessFlowsForRecipe(recipe.id);
  return true;
}

/** תזרים שמזין מתכון — למסך המתכון («דרך ההכנה מגיעה מהתזרים …») */
export async function processFlowFeedingRecipe(recipeId) {
  const rid = Number(recipeId);
  if (!rid) return null;
  return (await listProcessFlows()).find((f) => f.pushToRecipePrep && Number(f.recipeId) === rid) || null;
}

/**
 * מתכונים עם דרך ההכנה העדכנית: כשתזרים חומר הוא המקור, השלבים נקראים ממנו. קריאה בלבד.
 * @param {Array} recipes
 */
export async function withFlowPrep(recipes) {
  const flows = (await listProcessFlows()).filter((f) => f.recipeId && !f.followRecipePrep);
  return Promise.all((recipes || []).map(async (recipe) => {
    if (!recipe?.id) return recipe;
    const own = flows.filter((f) => Number(f.recipeId) === Number(recipe.id));
    const flow = own.find((f) => f.pushToRecipePrep) || own[0] || null;
    return overlayRecipePrep(recipe, flow, flow ? await getFlowStepsForFlow(flow.id) : []);
  }));
}

/** מזהי המתכונים שיש להם תזרים חומר עם שלבים */
export async function recipeIdsWithFlowPrep() {
  const withSteps = new Set((await db.flowSteps.toArray()).map((s) => String(s.flowId)));
  return new Set((await listProcessFlows())
    .filter((f) => f.recipeId && !f.followRecipePrep && withSteps.has(String(f.id)))
    .map((f) => Number(f.recipeId)));
}

async function afterStepsChanged(flowId) {
  try {
    await pushProcessFlowStepsToRecipe(flowId);
  } catch (err) {
    console.warn('העברת השלבים לדרך ההכנה במתכון נכשלה', err);
  }
}

/** אחרי שמירת דרך הכנה במתכון — מעדכן את כל תזרימי החומר שעוקבים אחריו */
export async function syncProcessFlowsForRecipe(recipeId) {
  const rid = Number(recipeId);
  if (!rid) return 0;
  const flows = (await listProcessFlows()).filter((f) => f.followRecipePrep && Number(f.recipeId) === rid);
  let n = 0;
  for (const f of flows) if ((await syncProcessFlowStepsFromRecipe(f.id)) != null) n += 1;
  return n;
}

export async function updateProcessFlow(flowId, patch = {}) {
  const fid = sanitizeProductId(flowId);
  const flow = fid ? await db.flows.get(fid) : null;
  if (!flow || !isProcessFlow(flow)) throw new ValidationError('תזרים חומר לא נמצא');
  const next = {};
  if (patch.name != null) {
    const clean = sanitizeName(patch.name, 60);
    if (!String(patch.name || '').trim()) throw new ValidationError('שם החומר לא תקין');
    if (!clean) throw new ValidationError('השם ארוך מ־60 תווים');
    next.name = clean;
  }
  if ('recipeId' in patch) {
    const recipe = patch.recipeId ? await getRecipe(Number(patch.recipeId)) : null;
    next.recipeId = recipe ? Number(recipe.id) : null;
    next.recipeName = recipe?.name || null;
    if (Number(flow.recipeId) !== Number(next.recipeId) || (flow.recipeName || '') !== (next.recipeName || '')) {
      Object.assign(next, planFlowMaterials(flow, await materialsFromRecipe(recipe?.id)) || {});
    }
  }
  if ('categoryGroupId' in patch) Object.assign(next, await categoryFields(patch.categoryGroupId));
  if ('recipeCategoryId' in patch) Object.assign(next, await pickedCategory(patch.recipeCategoryId));
  else if ('recipeId' in next && !next.recipeId && flow.recipeId) Object.assign(next, await keptCategory(flow));
  const conflict = processFlowConflict(await listProcessFlows(), {
    name: next.name || flow.name,
    recipeId: 'recipeId' in next ? next.recipeId : flow.recipeId,
    exceptId: fid,
  });
  if (conflict) throw new ValidationError(processFlowConflictMessage(conflict));
  if ('shelfLifeDays' in patch) {
    const days = Number(patch.shelfLifeDays);
    next.shelfLifeDays = Number.isFinite(days) && days > 0 ? Math.round(days) : null;
  }
  if ('frozenShelfLifeDays' in patch) {
    const frozenDays = Number(patch.frozenShelfLifeDays);
    next.frozenShelfLifeDays = Number.isFinite(frozenDays) && frozenDays > 0 ? Math.round(frozenDays) : null;
  }
  if ('expectedYieldPct' in patch) {
    const expected = Number(patch.expectedYieldPct);
    next.expectedYieldPct = Number.isFinite(expected) && expected > 0 ? roundQty(expected, 1) : null;
  }
  if ('linkedProductFlowIds' in patch) {
    next.linkedProductFlowIds = [...new Set((patch.linkedProductFlowIds || []).map((id) => Number(id)).filter(Boolean))];
  }
  if ('followRecipePrep' in patch) next.followRecipePrep = !!patch.followRecipePrep;
  if ('pushToRecipePrep' in patch) next.pushToRecipePrep = !!patch.pushToRecipePrep;
  if (next.followRecipePrep && next.pushToRecipePrep) throw new ValidationError('אפשר לבחור רק כיוון אחד: התזרים לפי המתכון, או המתכון לפי התזרים');
  if (next.followRecipePrep) next.pushToRecipePrep = false;
  if (next.pushToRecipePrep) next.followRecipePrep = false;
  const recipeAfter = 'recipeId' in next ? next.recipeId : flow.recipeId;
  if (!recipeAfter) { next.followRecipePrep = false; next.pushToRecipePrep = false; }
  if (Object.keys(next).length) await db.flows.update(fid, next);
  const followAfter = 'followRecipePrep' in next ? next.followRecipePrep : !!flow.followRecipePrep;
  const recipeChanged = 'recipeId' in next && Number(next.recipeId) !== Number(flow.recipeId);
  if (followAfter && (recipeChanged || !flow.followRecipePrep)) await syncProcessFlowStepsFromRecipe(fid);
  const pushAfter = 'pushToRecipePrep' in next ? next.pushToRecipePrep : !!flow.pushToRecipePrep;
  if (pushAfter && (recipeChanged || !flow.pushToRecipePrep)) await pushProcessFlowStepsToRecipe(fid);
  return fid;
}

async function requireProcessFlow(flowId) {
  const fid = sanitizeProductId(flowId);
  const flow = fid ? await db.flows.get(fid) : null;
  if (!flow || !isProcessFlow(flow)) throw new ValidationError('תזרים חומר לא נמצא');
  return flow;
}

export async function addProcessStep(flowId, { name, processType = 'plain' } = {}) {
  const flow = await requireProcessFlow(flowId);
  const type = processStepType(processType) || processStepType('plain');
  const clean = sanitizeName(name, 80) || type.label;
  const existing = await getFlowStepsForFlow(flow.id);
  const newId = await db.flowSteps.add({
    flowId: flow.id,
    categoryId: flow.categoryId || null,
    categoryGroupId: flow.categoryGroupId || null,
    name: clean,
    sortOrder: existing.reduce((max, step) => Math.max(max, step.sortOrder ?? 0), 0) + 1,
    tracksPortions: false,
    tracksProduction: false,
    tracksYield: type.losesWeight,
    processType: type.id,
    portionUnit: null,
    portionSize: null,
  });
  await afterStepsChanged(flow.id);
  return newId;
}

/**
 * המכונה וההגדרות של השלב. השדות מגיעים מרשימת המכונות; כאן נשמרים רק הערכים.
 * מכונה שנבחרה עכשיו ויש לה הגדרות למתכון של התזרים — מתחילים מהן.
 */
async function stepMachinePatch(step, flow, machineName, values = {}) {
  const wanted = String(machineName || '').trim();
  if (!wanted) return sanitizeStepMachine(null);
  const current = sanitizeStepMachine(step);
  const machine = (await getProductionMachines()).find((m) => m.name === wanted);
  if (!machine) {
    if (wanted === current.machineName) return current;
    throw new ValidationError('המכונה לא נמצאה ברשימת המכונות');
  }
  const same = wanted === current.machineName;
  const start = new Map(same ? current.machineValues.map((v) => [v.name, v.value]) : []);
  if (!same && flow.recipeId) {
    const own = (await getMachineSettingsForRecipe(flow.recipeId)).find((m) => Number(m.machineId) === Number(machine.id));
    for (const f of own?.fields || []) start.set(f.name, f.value);
  }
  const rows = (await getProductionMachineFields(machine.id))
    .map((field) => machineValueForStep(field, Object.hasOwn(values, field.name) ? values[field.name] : start.get(field.name)));
  return sanitizeStepMachine({ machineName: wanted, machineValues: rows });
}

export async function updateProcessStep(stepId, { name, processType, detail, machineName, machineValues, ...paramInput } = {}) {
  const step = await db.flowSteps.get(Number(stepId));
  const flow = step ? await db.flows.get(step.flowId) : null;
  if (!step || !isProcessFlow(flow)) throw new ValidationError('שלב לא נמצא');
  const patch = {};
  if (name != null) {
    const clean = sanitizeName(name, 80);
    if (!clean) throw new ValidationError('שם שלב לא תקין');
    patch.name = clean;
  }
  if (processType != null) {
    const type = processStepType(processType) || processStepType('plain');
    patch.processType = type.id;
    patch.tracksYield = type.losesWeight;
  }
  if (detail !== undefined) patch.detail = String(detail || '').trim().slice(0, 300);
  const paramKeys = PROCESS_STEP_PARAM_FIELDS.map((f) => f.key).filter((k) => paramInput[k] !== undefined);
  if (paramKeys.length) {
    const clean = sanitizeStepParams({ ...step, ...paramInput });
    for (const k of paramKeys) patch[k] = clean[k];
  }
  if (machineName !== undefined || machineValues !== undefined) {
    Object.assign(patch, await stepMachinePatch(step, flow, machineName !== undefined ? machineName : step.machineName, machineValues));
  }
  if (Object.keys(patch).length) {
    await db.flowSteps.update(step.id, patch);
    await afterStepsChanged(flow.id);
  }
  return step.id;
}

export async function deleteProcessStep(stepId) {
  const step = await db.flowSteps.get(Number(stepId));
  const flow = step ? await db.flows.get(step.flowId) : null;
  if (!step || !isProcessFlow(flow)) return;
  await db.flowSteps.delete(step.id);
  await afterStepsChanged(flow.id);
}

export async function moveProcessStep(stepId, direction) {
  const step = await db.flowSteps.get(Number(stepId));
  const flow = step ? await db.flows.get(step.flowId) : null;
  if (!step || !isProcessFlow(flow)) return;
  const steps = await getFlowStepsForFlow(flow.id);
  const index = steps.findIndex((item) => Number(item.id) === Number(step.id));
  const swap = index + (direction < 0 ? -1 : 1);
  if (index < 0 || swap < 0 || swap >= steps.length) return;
  [steps[index], steps[swap]] = [steps[swap], steps[index]];
  // ממספרים את כולם 1, 2, 3… — מספר כפול גרם לסדר אחר בכל מכשיר
  await db.transaction('rw', db.flowSteps, async () => {
    for (let i = 0; i < steps.length; i += 1) {
      if (steps[i].sortOrder !== i + 1) await db.flowSteps.update(steps[i].id, { sortOrder: i + 1 });
    }
  });
  await afterStepsChanged(flow.id);
}

async function saveMaterials(flow, materials) {
  const clean = (materials || []).map(cleanMaterial).filter(Boolean);
  const seenProcess = new Set();
  for (const row of clean) {
    if (row.kind !== 'process') continue;
    if (Number(row.sourceFlowId) === Number(flow.id)) throw new ValidationError('תזרים לא מושך את עצמו');
    if (seenProcess.has(row.sourceFlowId)) throw new ValidationError('התזרים הזה כבר ברשימת החומרים');
    seenProcess.add(row.sourceFlowId);
  }
  await db.flows.update(flow.id, { materials: clean });
  return clean;
}

export async function addProcessMaterial(flowId, material) {
  const flow = await requireProcessFlow(flowId);
  const row = cleanMaterial(material);
  if (!row) throw new ValidationError('שם החומר לא תקין');
  return saveMaterials(flow, [...(flow.materials || []), row]);
}

/**
 * רשימת החומרים של התזרים לפי המתכון (גרסת ברירת המחדל שלו). טהור.
 * - אותו שם: השורה ומזהה השורה נשארים (מספרי המנה באצוות רשומים לפיו), והכמות מתעדכנת.
 * - ירד מהמתכון: עובר ל-pastMaterials, כדי שאצווה ישנה עוד תדע לאיזה חומר שייך מספר המנה.
 * - חזר למתכון: מקבל את המזהה הישן שלו.
 * חומרים מספק ומשיכות מתזרים אחר לא משתנים.
 * @returns {{ materials, pastMaterials }|null} null = אין מה לשנות
 */
export function planFlowMaterials(flow, fromRecipe) {
  const rows = flow?.materials || [];
  const past = flow?.pastMaterials || [];
  const left = rows.filter((row) => row.kind === 'recipe');
  const other = rows.filter((row) => row.kind !== 'recipe');
  const otherNames = new Set(other.map((row) => looseName(row.name)));
  const pastLeft = [...past];
  const ids = new Set([...rows, ...past].map((row) => String(row.id)));
  let changed = false;
  const materials = [];
  for (const row of fromRecipe || []) {
    const key = looseName(row.name);
    const at = left.findIndex((m) => looseName(m.name) === key);
    if (at >= 0) {
      const [old] = left.splice(at, 1);
      const same = Number(old.quantity) === Number(row.quantity) && (old.unit || '') === (row.unit || '')
        // מזהה חומר גלם ריק = עוד לא הגיע בסנכרון, זה לא שינוי במתכון
        && (!old.rawMaterialId || !row.rawMaterialId || Number(old.rawMaterialId) === Number(row.rawMaterialId));
      if (!same) changed = true;
      materials.push(same ? old : { ...row, id: old.id, pullFlowId: old.pullFlowId || null, pullFlowName: old.pullFlowName || null });
      continue;
    }
    if (otherNames.has(key)) continue;
    changed = true;
    const back = pastLeft.findIndex((m) => looseName(m.name) === key);
    // מזהה לפי השם: שני מכשירים שמעדכנים בלי קשר מקבלים אותו מזהה
    let id = back >= 0 ? String(pastLeft.splice(back, 1)[0].id) : `r:${key}`;
    if (back < 0) for (let n = 2; ids.has(id); n += 1) id = `r:${key}:${n}`;
    ids.add(id);
    materials.push({ ...row, id });
  }
  if (left.length) changed = true;
  if (!changed) return null;
  return { materials: [...materials, ...other], pastMaterials: [...pastLeft, ...left.map((m) => ({ id: String(m.id), name: m.name }))] };
}

/** מעדכן את חומרי התזרים לפי מתכון ברירת המחדל. מתכון בלי חומרים (עוד לא הגיע בסנכרון) לא מוחק כלום. */
export async function refreshFlowMaterials(flowId) {
  const flow = await requireProcessFlow(flowId);
  const recipe = await resolveRecipe(flow);
  const fresh = recipe ? await materialsFromRecipe(recipe.id) : [];
  const plan = fresh.length ? planFlowMaterials(flow, fresh) : null;
  if (!plan) return false;
  await db.flows.update(flow.id, plan);
  return true;
}

/** החומרים להצגה באצווה: מה שבמתכון עכשיו, ועוד חומר שירד מהמתכון אבל יש לו מספר מנה באצווה הזו */
export function runMaterials(flow, run) {
  const used = new Set((run?.materialLots || []).filter((g) => g.lots?.length).map((g) => String(g.materialId)));
  return [...(flow?.materials || []), ...(flow?.pastMaterials || []).filter((m) => used.has(String(m.id))).map((m) => ({ ...m, kind: 'recipe', past: true }))];
}

export async function removeProcessMaterial(flowId, materialId) {
  const flow = await requireProcessFlow(flowId);
  return saveMaterials(flow, (flow.materials || []).filter((row) => String(row.id) !== String(materialId)));
}

/** סימון חומר מהמתכון כ«נמשך מתזרים» (או ביטול — sourceFlowId ריק) */
export async function setProcessMaterialPull(flowId, materialId, sourceFlowId = null) {
  const flow = await requireProcessFlow(flowId);
  const sid = Number(sourceFlowId) || null;
  if (sid && sid === Number(flow.id)) throw new ValidationError('תזרים לא מושך את עצמו');
  const source = sid ? await db.flows.get(sid) : null;
  if (sid && !isProcessFlow(source)) throw new ValidationError('תזרים המקור לא נמצא');
  let found = false;
  const materials = (flow.materials || []).map((row) => {
    if (String(row.id) !== String(materialId)) return row;
    if (row.kind !== 'recipe') throw new ValidationError('אפשר לסמן רק חומר מהמתכון');
    found = true;
    return { ...row, pullFlowId: sid, pullFlowName: source?.name || null };
  });
  if (!found) throw new ValidationError('החומר לא נמצא');
  if (!sid) return saveMaterials(flow, materials);
  // אותו תזרים לא נשאר גם כשורה נפרדת — אחרת החומר נספר פעמיים
  const saved = await saveMaterials(flow, materials.filter((row) => !(row.kind === 'process'
    && (Number(row.sourceFlowId) === sid || looseName(row.sourceFlowName || row.name) === looseName(source.name)))));
  await adoptOpenPulls(flow.id);
  return saved;
}

/** מסמן שהחומר מהתזרים האחר נכנס בנוסף למתכון (שניהם נכנסים) — בלי אזהרת כפילות */
export async function markProcessMaterialExtra(flowId, materialId) {
  const flow = await requireProcessFlow(flowId);
  return saveMaterials(flow, (flow.materials || []).map((row) => (String(row.id) === String(materialId) && row.kind === 'process' ? { ...row, asExtra: true } : row)));
}

/** אצוות פתוחות שכבר משכו לפני החיבור: המשיכה נשארת, והמנות מחושבות ממנה (621.6 ÷ 103.6 = 6). */
async function adoptOpenPulls(flowId) {
  const runs = (await db.productionRuns.where('flowId').equals(Number(flowId)).toArray())
    .filter((run) => isProcessRun(run) && run.status === 'active' && run.recipeMultiplier == null && run.processPulls?.length);
  for (const run of runs) {
    const plan = (await processRecipePulls(run)).find((p) => p.pulledKg > 0 && p.baseKg > 0);
    const next = plan && multiplierFromIngredient(plan.baseKg, plan.pulledKg);
    if (!next) continue;
    await db.productionRuns.update(run.id, {
      recipeMultiplier: next,
      recipeScaleAnchor: { name: plan.ingredientName, quantity: roundQty(plan.pulledKg / ingredientKg(1, plan.unit)), unit: plan.unit },
    });
  }
}

export function looseName(text) {
  return String(text || '').replace(/["״׳'`]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
}

/** חומר הגלם של שורה מספק — לפי המזהה, ואם השם לא תואם (קישור שגוי) לפי שם זהה */
export async function resolveSupplierRawMaterial(row, rawList = null) {
  if (!row) return null;
  const byId = row.rawMaterialId ? await db.rawMaterials.get(Number(row.rawMaterialId)) : null;
  if (byId && looseName(byId.name) === looseName(row.name)) return byId;
  const list = rawList || await db.rawMaterials.toArray();
  return list.find((m) => looseName(m.name) === looseName(row.name)) || byId || null;
}

/**
 * תיקון חד-פעמי: שורת «חומר מספק» שמקושרת לחומר גלם בשם אחר (למשל «תפוחים» → «קקאו»)
 * מקושרת מחדש לחומר הגלם בשם הזהה. נוגע רק כשיש התאמה מדויקת אחת.
 */
export async function repairProcessMaterialLinks() {
  const rawList = await db.rawMaterials.toArray();
  let fixed = 0;
  for (const flow of await listProcessFlows()) {
    let changed = false;
    const materials = [];
    for (const row of flow.materials || []) {
      if (row.kind !== 'supplier') { materials.push(row); continue; }
      const linked = row.rawMaterialId ? rawList.find((m) => Number(m.id) === Number(row.rawMaterialId)) : null;
      if (linked && looseName(linked.name) === looseName(row.name)) { materials.push(row); continue; }
      const exact = rawList.filter((m) => looseName(m.name) === looseName(row.name));
      if (exact.length !== 1) { materials.push(row); continue; }
      materials.push({ ...row, rawMaterialId: Number(exact[0].id) });
      changed = true;
      fixed += 1;
    }
    if (changed) await db.flows.update(flow.id, { materials });
  }
  return fixed;
}

export async function resolveProcessSource(material, flows = null) {
  const list = flows || await listProcessFlows();
  return resolveNamedRow(list, material?.sourceFlowId, material?.sourceFlowName || material?.name);
}

export async function deleteProcessFlow(flowId) {
  const fid = sanitizeProductId(flowId);
  const flow = fid ? await db.flows.get(fid) : null;
  if (!flow || !isProcessFlow(flow)) return;
  const runs = await db.productionRuns.where('flowId').equals(fid).toArray();
  if (runs.some((run) => run.status === 'active')) {
    throw new ValidationError('יש אצווה פעילה בתזרים הזה. סיים אותה לפני מחיקה');
  }
  await db.flowSteps.where('flowId').equals(fid).delete();
  await db.flows.delete(fid);
}

async function nextProcessSequence(date) {
  const julian = julianDayCode(date);
  const prefix = `P-${julian}-`;
  const runs = await db.productionRuns.toArray();
  let max = 0;
  for (const run of runs) {
    const code = String(run.processBatchCode || run.batchNumber || '');
    if (!code.startsWith(prefix)) continue;
    const seq = Number(code.slice(prefix.length));
    if (Number.isFinite(seq) && seq > max) max = seq;
  }
  return max + 1;
}

function pulledRecipeRows(flow) {
  return (flow?.materials || []).filter((row) => row.kind === 'recipe' && Number(row.pullFlowId) > 0);
}

function isPulledIngredient(ing, pulledRows) {
  return pulledRows.some((row) => (row.recipeIngredientId && Number(row.recipeIngredientId) === Number(ing.id))
    || looseName(row.name) === looseName(ing.name));
}

async function estimateInputCost(flow, inputKg) {
  if (!(Number(inputKg) > 0)) return null;
  const recipe = await resolveRecipe(flow);
  if (!recipe) return null;
  const ingredients = await getRecipeCostingIngredients(recipe);
  const totalG = recipeTotalWeightGrams(ingredients);
  const scaled = totalG > 0
    ? scaleIngredientsToTargetGrams(ingredients, Number(inputKg) * 1000)
    : ingredients;
  // חומר שנמשך מתזרים אחר — העלות שלו מגיעה מהאצווה שממנה נמשך (לא ממחיר הספק)
  const pulled = pulledRecipeRows(flow);
  const own = pulled.length ? scaled.filter((ing) => !isPulledIngredient(ing, pulled)) : scaled;
  const total = await computeRecipeMaterialsCostFiltered(own);
  return total > 0 ? roundQty(total, 2) : null;
}

/** עלות חומרים מספק: ק״ג שנרשמו × מחיר לק״ג של חומר הגלם */
async function supplierMaterialsCost(flow, run) {
  const uses = new Map((run?.materialUses || []).map((row) => [String(row.materialId), Number(row.kg)]));
  if (!uses.size) return null;
  const rawList = await db.rawMaterials.toArray();
  let total = 0;
  let any = false;
  for (const row of (flow?.materials || []).filter((m) => m.kind === 'supplier')) {
    const kg = uses.get(String(row.id));
    if (!(kg > 0)) continue;
    const raw = await resolveSupplierRawMaterial(row, rawList);
    const perKg = raw ? computePricePerKg(raw.unitPrice, raw.packageWeightGrams) : null;
    if (perKg > 0) { total += perKg * kg; any = true; }
  }
  return any ? roundQty(total, 2) : null;
}

export async function startProcessRun({
  flowId,
  opening = false,
  outputKg = null,
  inputCost = null,
  expiresAt = null,
  supplierLots = '',
} = {}) {
  const fid = sanitizeProductId(flowId);
  const flow = fid ? await db.flows.get(fid) : null;
  if (!flow || !isProcessFlow(flow)) throw new ValidationError('תזרים חומר לא נמצא');
  const steps = await getFlowStepsForFlow(fid);
  if (!steps.length) throw new ValidationError('הוסף שלב לתזרים, למשל בישול או מיקסר');
  if (!opening) await refreshFlowMaterials(fid);
  const startedAt = localDateTimeISO(); // שעה מקומית — כמו בתזרים מוצרים (אחרת מוצג בהפרש של שעתיים)
  const runDate = todayISO();
  const shelfDays = Number(flow.shelfLifeDays);
  const expiry = expiresAt || (shelfDays > 0 ? addDaysToISO(runDate, shelfDays) : null);
  const openingOut = opening ? Number(outputKg) : null;
  if (opening && !(openingOut > 0)) throw new ValidationError('לאצווה שכבר במקרר צריך משקל');
  const manualCost = inputCost != null && inputCost !== '' ? Number(inputCost) : null;

  return db.transaction('rw', db.productionRuns, db.runStepStates, async () => {
    const code = formatProcessBatchCode(runDate, await nextProcessSequence(runDate));
    const id = await db.productionRuns.add({
      date: runDate,
      batchNumber: code,
      processBatchCode: code,
      flowKind: 'process',
      categoryId: flow.categoryId || null,
      categoryIds: flow.categoryId ? [flow.categoryId] : [],
      productId: null,
      categoryGroupId: flow.categoryGroupId || null,
      flowId: fid,
      flowName: flow.name,
      recipeId: flow.recipeId || null,
      scopeMode: 'process',
      portionUnit: null,
      portionSize: null,
      portionCount: null,
      status: 'active',
      currentStepIndex: 0,
      startedAt,
      completedAt: null,
      runPortionLogs: [],
      materialProcessingLogs: [],
      openingStock: !!opening,
      inputKg: opening ? roundQty(openingOut) : null,
      outputKg: opening ? roundQty(openingOut) : null,
      yieldPct: opening ? 100 : null,
      inputCost: opening && Number.isFinite(manualCost) && manualCost >= 0 ? roundQty(manualCost, 2) : null,
      costPerKg: opening && Number.isFinite(manualCost) && manualCost >= 0 && openingOut > 0
        ? roundQty(manualCost / openingOut, 2)
        : null,
      expiresAt: expiry,
      supplierLots: String(supplierLots || '').trim().slice(0, 500),
      processAllocations: [],
      processWaste: [],
      processUseCopies: [],
      processPulls: [],
      materialLots: [],
      stepWeights: [],
      closedManually: false,
    });

    for (let i = 0; i < steps.length; i += 1) {
      const step = steps[i];
      const processType = step.processType || (step.tracksYield ? 'cook' : 'plain');
      await db.runStepStates.add({
        runId: id,
        stepIndex: i,
        stepName: step.name,
        stepDetail: step.detail || '',
        ...sanitizeStepParams(step),
        ...sanitizeStepMachine(step),
        status: i === 0 ? 'active' : 'pending',
        startedAt: i === 0 ? startedAt : null,
        completedAt: null,
        notes: '',
        issues: '',
        improvements: '',
        tracksPortions: false,
        tracksProduction: false,
        tracksYield: processStepLosesWeight(processType, step.tracksYield),
        processType,
        portionUnit: null,
        portionSize: null,
        portionCount: null,
        portionBatches: [],
        productionEntryIds: [],
      });
    }
    return id;
  });
}

async function runStepStates(runId) {
  const rows = await db.runStepStates.where('runId').equals(Number(runId)).toArray();
  rows.sort((a, b) => (a.stepIndex ?? 0) - (b.stepIndex ?? 0));
  return rows;
}

async function addedPullCost(run) {
  let total = 0;
  let any = false;
  for (const pull of run?.processPulls || []) {
    const source = pull?.sourceRunId ? await db.productionRuns.get(Number(pull.sourceRunId)) : null;
    if (Number(source?.costPerKg) > 0 && Number(pull.kg) > 0) {
      total += Number(source.costPerKg) * Number(pull.kg);
      any = true;
    }
  }
  return any ? total : null;
}

async function combinedInputCost(flow, run, inputKg) {
  const carried = run.openingStock || (run.mixedFrom || []).length > 0;
  let base = carried
    ? (run.inputCost != null ? Number(run.inputCost) : null)
    : await estimateInputCost(flow, inputKg);
  if (!carried && base == null) base = await supplierMaterialsCost(flow, run);
  const extra = await addedPullCost(run);
  if (base == null && extra == null) return null;
  return roundQty((base || 0) + (extra || 0), 2);
}

export async function processEndQuantityPreview(run) {
  const flow = run?.flowId ? await db.flows.get(Number(run.flowId)) : null;
  const steps = run?.steps?.length ? run.steps : (run?.id ? await runStepStates(run.id) : []);
  const losesWeight = steps.some((step) => processStepLosesWeight(step.processType, step.tracksYield));
  const recipe = flow ? await resolveRecipe(flow) : null;
  const multiplier = sanitizeRecipeMultiplier(run?.recipeMultiplier);
  let recipeKg = null;
  let baseRecipeKg = null;
  if (recipe) {
    const ingredients = await getRecipeCostingIngredients(recipe);
    const grams = recipeTotalWeightGrams(ingredients);
    baseRecipeKg = grams > 0 ? roundQty(grams / 1000) : null;
    recipeKg = baseRecipeKg ? roundQty(baseRecipeKg * multiplier) : null;
  }
  const uses = new Map((run?.materialUses || []).map((row) => [String(row.materialId), row.kg]));
  const recipeLines = (flow?.materials || []).filter((row) => row.kind === 'recipe')
    .map((row) => (row.quantity && multiplier !== 1 ? { ...row, quantity: roundQty(Number(row.quantity) * multiplier) } : row));
  const materials = (flow?.materials || [])
    .filter((row) => row.kind !== 'process' && row.kind !== 'recipe')
    .map((row) => ({
      id: String(row.id),
      name: row.name,
      kg: uses.get(String(row.id)) ?? '',
    }));
  return {
    fromRecipe: !!(recipe && recipeKg > 0),
    recipeKg,
    baseRecipeKg,
    multiplier,
    recipeLines,
    materials,
    pullKg: sumKg((run?.processPulls || []).filter((p) => !p.forMaterialId && !pullRowOf(p, flow))),
    losesWeight,
    outputKg: run?.outputKg ?? '',
    autoWeight: !!run?.outputAuto && Number(run?.outputKg) > 0,
  };
}

/**
 * מחשבון המתכון לאצווה: כמה פעמים המתכון, כל החומרים מוכפלים, וסיכום מסה ויחידות חלוקה.
 * null כשלתזרים אין מתכון.
 */
export async function processRecipeScale(run) {
  const flow = run?.flowId ? await db.flows.get(Number(run.flowId)) : null;
  const recipe = flow ? await resolveRecipe(flow) : null;
  if (!recipe) return null;
  const ingredients = await getRecipeCostingIngredients(recipe);
  const grams = recipeTotalWeightGrams(ingredients);
  const baseKg = grams > 0 ? roundQty(grams / 1000) : null;
  const multiplier = sanitizeRecipeMultiplier(run?.recipeMultiplier);
  return {
    recipeId: recipe.id,
    recipeName: recipe.name,
    multiplier,
    anchor: run?.recipeScaleAnchor || null,
    ingredients: ingredients
      .filter((ing) => String(ing.name || '').trim())
      .map((ing, idx) => ({
        key: String(ing.id ?? `i${idx}`),
        name: ing.name,
        unit: ing.unit || '',
        quantity: Number(ing.quantity) || 0,
        // החומר שלפיו חושב היחס — בדיוק הכמות שנרשמה (בלי עיגול של המכפיל)
        scaled: run?.recipeScaleAnchor?.name === ing.name && Number(run.recipeScaleAnchor.quantity) > 0
          ? roundQty(Number(run.recipeScaleAnchor.quantity))
          : roundQty((Number(ing.quantity) || 0) * multiplier),
      })),
    summary: recipeBatchSummary({
      baseKg,
      multiplier,
      portionWeightGrams: recipe.portionWeightGrams,
      bakeLossPct: recipe.processParams?.bakeLossPct ?? recipe.bakeLossPct,
    }),
  };
}

/** כמות חומר במתכון בק״ג (גרם ← /1000; ליטר נחשב כק״ג) */
function ingredientKg(quantity, unit) {
  const q = Number(quantity);
  if (!(q > 0)) return 0;
  return /גרם|גר׳|גר'|^גר$|gr|^g$/i.test(String(unit || '').trim()) ? q / 1000 : q;
}

/**
 * כמה מכל חומר גלם נכנס לאצווה — להורדה מהמלאי (process-stock.js).
 * בלי חומר שמגיע מתזרים אחר: הוא ירד מהמלאי באצווה שלו.
 */
export async function processStockNeeds(run) {
  const flow = run?.flowId ? await db.flows.get(Number(run.flowId)) : null;
  if (!flow || run.openingStock || (run.mixedFrom || []).length) return [];
  const rows = flow.materials || [];
  const lotsByName = new Map();
  for (const row of rows) {
    const lots = ((run.materialLots || []).find((g) => String(g.materialId) === String(row.id))?.lots || []).filter((l) => l.code);
    if (lots.length) lotsByName.set(looseName(row.name), [...(lotsByName.get(looseName(row.name)) || []), ...lots]);
  }
  const fromFlows = new Set(rows.filter((r) => r.kind === 'process').flatMap((r) => [looseName(r.name), looseName(r.sourceFlowName)]));
  const pulled = pulledRecipeRows(flow);
  const recipe = await resolveRecipe(flow);
  const multiplier = sanitizeRecipeMultiplier(run.recipeMultiplier);
  const needs = new Map();
  for (const ing of recipe ? await getRecipeCostingIngredients(recipe) : []) {
    const key = looseName(ing.name);
    if (!key || fromFlows.has(key) || isPulledIngredient(ing, pulled)) continue;
    const anchor = run.recipeScaleAnchor;
    const qty = anchor?.name === ing.name && Number(anchor.quantity) > 0 ? Number(anchor.quantity) : (Number(ing.quantity) || 0) * multiplier;
    const id = `${key}|${ing.unit || ''}`;
    const prev = needs.get(id);
    if (prev) prev.qty = roundQty(prev.qty + qty);
    else needs.set(id, { ...ing, qty: roundQty(qty), unit: ing.unit || '', lots: lotsByName.get(key) || [] });
  }
  const inRecipe = new Set([...needs.values()].map((n) => looseName(n.name)));
  for (const row of rows.filter((r) => r.kind === 'supplier' && !inRecipe.has(looseName(r.name)))) {
    const lots = lotsByName.get(looseName(row.name)) || [];
    const kg = Number((run.materialUses || []).find((u) => String(u.materialId) === String(row.id))?.kg) || sumKg(lots) || 0;
    const raw = await resolveSupplierRawMaterial(row);
    needs.set(`row:${row.id}`, { name: row.name, rawMaterialId: raw?.id || null, priceSource: raw ? 'supplier' : 'max', qty: roundQty(kg), unit: 'ק"ג', lots });
  }
  return [...needs.values()];
}

/**
 * כל חומרי הגלם של תזרים חומרים, כולל מה שמגיע מתזרימים אחרים (לפי היחס במתכון).
 * grams = 0 כשאין כמות. קריאה בלבד — לאלרגנים ולרשימת הרכיבים.
 */
export async function processFlowComposition(flow, seen = new Set()) {
  if (!flow || seen.has(Number(flow.id))) return flow ? [{ name: flow.name, grams: 0 }] : [];
  const path = new Set([...seen, Number(flow.id)]);
  const rows = flow.materials || [];
  const pulled = pulledRecipeRows(flow);
  const fromFlows = rows.filter((r) => r.kind === 'process');
  const recipe = await resolveRecipe(flow);
  const lines = [];
  const expand = async (sourceFlowId, name, grams) => {
    const source = sourceFlowId ? await db.flows.get(Number(sourceFlowId)) : null;
    const inner = source ? await processFlowComposition(source, path) : [];
    if (!inner.length) { lines.push({ name, grams }); return; }
    const total = inner.reduce((sum, l) => sum + l.grams, 0);
    lines.push(...inner.map((l) => ({ ...l, grams: total > 0 ? (l.grams / total) * grams : 0 })));
  };
  const used = new Set();
  for (const ing of recipe ? await getRecipeCostingIngredients(recipe) : []) {
    const key = looseName(ing.name);
    if (!key) continue;
    used.add(key);
    const grams = ingredientGrams(ing);
    const pull = pulled.find((row) => isPulledIngredient(ing, [row]));
    const source = fromFlows.find((r) => [looseName(r.name), looseName(r.sourceFlowName)].includes(key));
    if (source) used.add(looseName(source.name));
    if (pull || source) await expand(pull?.pullFlowId || source.sourceFlowId, ing.name, grams);
    else lines.push({ ...ing, grams });
  }
  for (const row of fromFlows.filter((r) => !used.has(looseName(r.name)))) {
    await expand(row.sourceFlowId, row.name, 0);
  }
  for (const row of rows.filter((r) => r.kind === 'supplier' && !used.has(looseName(r.name)))) {
    const raw = await resolveSupplierRawMaterial(row);
    lines.push({ name: row.name, rawMaterialId: raw?.id || null, priceSource: raw ? 'supplier' : 'max', grams: 0 });
  }
  // תזרים בלי מתכון: שורות שנכתבו ביד
  for (const row of recipe ? [] : rows.filter((r) => r.kind === 'recipe')) {
    if (row.pullFlowId) await expand(row.pullFlowId, row.name, ingredientGrams(row));
    else lines.push({ ...row, grams: ingredientGrams(row) });
  }
  return lines;
}

/** משקל בגרמים, בלי עיגול (ליטר נחשב כק״ג) */
function ingredientGrams(ing) {
  return ingredientKg(ing?.quantity, ing?.unit) * 1000;
}

/** לאיזה חומר מהמתכון שייכת משיכה. משיכה מלפני החיבור שייכת לחומר שחובר לאותו תזרים. */
function pullRowOf(pull, flow) {
  const rows = pulledRecipeRows(flow);
  if (pull.forMaterialId) return rows.find((row) => String(row.id) === String(pull.forMaterialId)) || null;
  const fromFlow = (id, name) => Number(id) === Number(pull.sourceFlowId) || (!!pull.sourceFlowName && looseName(name) === looseName(pull.sourceFlowName));
  if ((flow?.materials || []).some((row) => row.kind === 'process' && fromFlow(row.sourceFlowId, row.sourceFlowName || row.name))) return null;
  return rows.find((row) => fromFlow(row.pullFlowId, row.pullFlowName)) || null;
}

function pullsForRow(run, row, flow) {
  return (run?.processPulls || []).filter((p) => pullRowOf(p, flow)?.id === row.id);
}

async function openSourceBatches(sourceFlowId) {
  const open = (await openProcessRunsForFlow(sourceFlowId)).filter((item) => Number(item.remainingKg) > 0);
  return open.sort((a, b) => String(a.expiresAt || '9999').localeCompare(String(b.expiresAt || '9999'))
    || String(a.date || '').localeCompare(String(b.date || '')) || a.id - b.id);
}

/**
 * חומרים מהמתכון שנמשכים מתזרים אחר: כמה צריך לאצווה, כמה נמשך, וכמה נשאר במקרר לשימוש.
 */
export async function processRecipePulls(run) {
  const flow = run?.flowId ? await db.flows.get(Number(run.flowId)) : null;
  const rows = pulledRecipeRows(flow);
  if (!rows.length) return [];
  const multiplier = sanitizeRecipeMultiplier(run?.recipeMultiplier);
  // כמות לפי המתכון העדכני (אם השתנה אחרי בניית התזרים), אחרת לפי מה שנשמר בתזרים
  const recipe = await resolveRecipe(flow);
  const live = recipe ? await getRecipeCostingIngredients(recipe) : [];
  const out = [];
  for (const row of rows) {
    const ing = live.find((item) => row.recipeIngredientId && Number(item.id) === Number(row.recipeIngredientId))
      || live.find((item) => looseName(item.name) === looseName(row.name));
    const baseKg = ing ? ingredientKg(ing.quantity, ing.unit) : ingredientKg(row.quantity, row.unit);
    const open = await openSourceBatches(row.pullFlowId);
    const mine = pullsForRow(run, row, flow);
    const pulledKg = roundQty(sumKg(mine) || 0);
    const availableKg = roundQty(open.reduce((sum, item) => sum + Number(item.remainingKg || 0), 0));
    out.push({
      materialId: String(row.id),
      recipeIngredientId: ing?.id ?? row.recipeIngredientId ?? null,
      name: row.name,
      ingredientName: ing?.name || row.name,
      unit: ing?.unit || row.unit || '',
      baseKg: roundQty(baseKg),
      sourceFlowId: Number(row.pullFlowId),
      sourceFlowName: row.pullFlowName || '',
      neededKg: run?.recipeScaleAnchor && looseName(run.recipeScaleAnchor.name) === looseName(ing?.name || row.name)
        && Number(run.recipeScaleAnchor.quantity) > 0
        ? roundQty(ingredientKg(run.recipeScaleAnchor.quantity, run.recipeScaleAnchor.unit || ing?.unit || row.unit))
        : roundQty(baseKg * multiplier),
      pulled: mine.map((p) => ({ id: p.id, code: p.sourceCode, kg: p.kg })),
      pulledKg,
      availableKg,
      usableKg: roundQty(pulledKg + availableKg),
      openBatches: open.map((item) => ({ id: item.id, code: item.processBatchCode || item.batchNumber, remainingKg: item.remainingKg, expiresAt: item.expiresAt || null })),
    });
  }
  return out;
}

/**
 * מושך אוטומטית מהמקרר את הכמות שהמתכון צריך (לפי מספר המנות), מהאצווה שתוקפה הכי קרוב.
 * אם אין מספיק — שגיאה, ושום דבר לא משתנה.
 */
export async function syncRecipePulls(runId) {
  let run = await getProductionRun(runId, { normalize: false });
  if (!run || !isProcessRun(run)) throw new ValidationError('אצוות חומר לא נמצאה');
  const plans = await processRecipePulls(run);
  for (const plan of plans) {
    if (Math.abs(plan.pulledKg - plan.neededKg) <= 0.0005) continue;
    if (plan.neededKg > plan.usableKg + 0.0005) {
      throw new ValidationError(`במקרר יש רק ${plan.usableKg} ק״ג «${plan.sourceFlowName || plan.name}» — צריך ${plan.neededKg} ק״ג`);
    }
  }
  for (const plan of plans) {
    if (Math.abs(plan.pulledKg - plan.neededKg) <= 0.0005) continue;
    for (const p of plan.pulled) await removeProcessPull(run.id, p.id);
    let need = plan.neededKg;
    for (const batch of await openSourceBatches(plan.sourceFlowId)) {
      if (need <= 0.0005) break;
      const take = roundQty(Math.min(need, Number(batch.remainingKg)));
      if (!(take > 0)) continue;
      await pullProcessMaterial({ consumerRunId: run.id, sourceRunId: batch.id, kg: take, forMaterialId: plan.materialId });
      need = roundQty(need - take);
    }
    run = await getProductionRun(runId, { normalize: false });
  }
  return processRecipePulls(await getProductionRun(runId, { normalize: false }));
}

/**
 * שמירת מספר המנות לאצווה: מספר ישיר, או לפי כמות של חומר אחד מהמתכון (מחשבון יחס).
 * חומרים שנמשכים מתזרים אחר נמשכים אוטומטית לפי המנות.
 */
export async function saveProcessRecipeMultiplier(runId, { multiplier = null, ingredientKey = null, quantity = null } = {}) {
  const run = await getProductionRun(runId, { normalize: false });
  if (!run || !isProcessRun(run)) throw new ValidationError('אצוות חומר לא נמצאה');
  let next = null;
  let anchor = null;
  if (ingredientKey != null && ingredientKey !== '') {
    const scale = await processRecipeScale({ ...run, recipeMultiplier: 1 });
    const ing = scale?.ingredients.find((row) => row.key === String(ingredientKey));
    if (!ing) throw new ValidationError('בחר חומר מהמתכון');
    next = multiplierFromIngredient(ing.quantity, quantity);
    if (next == null) throw new ValidationError('רשום כמות גדולה מאפס');
    anchor = { name: ing.name, quantity: roundQty(Number(quantity)), unit: ing.unit };
  } else {
    const n = Number(multiplier);
    if (!(n > 0)) throw new ValidationError('רשום כמה מנות (מספר גדול מאפס)');
    next = sanitizeRecipeMultiplier(n);
  }
  const prev = { recipeMultiplier: run.recipeMultiplier ?? null, recipeScaleAnchor: run.recipeScaleAnchor ?? null };
  await db.productionRuns.update(run.id, { recipeMultiplier: next, recipeScaleAnchor: anchor });
  try {
    await syncRecipePulls(run.id);
  } catch (err) {
    await db.productionRuns.update(run.id, prev);
    throw err;
  }
  // משקל שכבר חושב לבד מתעדכן לפי המכפיל החדש (משקל שנרשם ביד לא משתנה, ואין משקל לפני הסוף)
  if (run.outputAuto) {
    try {
      await ensureProcessAutoWeight(run.id, { refresh: true });
    } catch (err) {
      console.warn('auto weight', err);
    }
  }
  return next;
}

/** כמה ק״ג ייצא לפי המתכון (כל המתכון × כמה פעמים + משיכות). null כשאין מתכון. */
export async function processAutoWeightKg(run) {
  if (!run || !isProcessRun(run) || run.openingStock || (run.mixedFrom || []).length) return null;
  if ((run.stepWeights || []).length) return null;
  const preview = await processEndQuantityPreview(run);
  if (!preview.fromRecipe) return null;
  const plan = resolveEndQuantities({
    fromRecipe: true,
    recipeKg: preview.recipeKg,
    materialUses: run.materialUses || [],
    pullKg: preview.pullKg,
    losesWeight: false,
    outputKg: null,
  });
  return plan.inputKg > 0 ? plan.inputKg : null;
}

/**
 * משקל אוטומטי בסוף התהליך: אם לא נרשם משקל — המתכון × כמה פעמים שעשו.
 * לא דורס משקל שנרשם ביד, ולא מקטין מתחת למה שכבר שויך למוצרים.
 * refresh: לעדכן משקל שכבר חושב לבד (למשל אחרי שינוי מכפיל).
 */
export async function ensureProcessAutoWeight(runId, { refresh = false } = {}) {
  const run = await getProductionRun(runId, { normalize: false });
  if (!run || !isProcessRun(run)) return null;
  const has = Number(run.outputKg) > 0;
  // מעדכנים רק משקל שחושב לבד ולא שונה מאז (גם לא ממכשיר בגרסה ישנה)
  const untouchedAuto = run.outputAuto && Math.abs(Number(run.outputKg) - Number(run.outputAutoKg)) <= 0.0005;
  if (has && !(refresh && untouchedAuto)) return null;
  const kg = await processAutoWeightKg(run);
  if (!(kg > 0)) return null;
  if (has && Math.abs(kg - Number(run.outputKg)) <= 0.0005) return null;
  const taken = (sumKg(run.processAllocations) || 0) + (sumKg(run.processWaste) || 0);
  if (kg + 0.0005 < taken) return null;
  return saveProcessWeights(run.id, { inputKg: kg, outputKg: kg, confirmed: true, auto: true });
}

export async function saveProcessEndQuantity(runId, {
  outputKg,
  materialUses = [],
  confirmed = false,
} = {}) {
  const run = await getProductionRun(runId, { normalize: false });
  if (!run || !isProcessRun(run)) throw new ValidationError('אצוות חומר לא נמצאה');
  const preview = await processEndQuantityPreview(run);
  const cleanUses = [];
  for (const row of materialUses) {
    const kg = Number(row?.kg);
    if (!(kg > 0)) continue;
    cleanUses.push({
      materialId: String(row?.materialId || ''),
      name: sanitizeName(row?.name, 80) || '',
      kg: roundQty(kg),
    });
  }
  const plan = resolveEndQuantities({
    fromRecipe: preview.fromRecipe,
    recipeKg: preview.recipeKg,
    materialUses: cleanUses,
    pullKg: preview.pullKg,
    losesWeight: preview.losesWeight,
    outputKg,
  });
  if (plan.error) throw new ValidationError(plan.error);
  const prevUses = run.materialUses || [];
  await db.productionRuns.update(run.id, { materialUses: cleanUses });
  try {
    await saveProcessWeights(runId, {
      inputKg: plan.inputKg,
      outputKg: plan.outputKg,
      confirmed,
    });
  } catch (err) {
    await db.productionRuns.update(run.id, { materialUses: prevUses });
    throw err;
  }
  return plan;
}

export async function saveProcessWeights(runId, {
  inputKg,
  outputKg,
  confirmed = false,
  supplierLots = null,
  expiresAt = null,
  auto = false,
} = {}) {
  const run = await getProductionRun(runId, { normalize: false });
  if (!run || !isProcessRun(run)) throw new ValidationError('אצוות חומר לא נמצאה');
  const allocated = (sumKg(run.processAllocations) || 0) + (sumKg(run.processWaste) || 0);
  const problem = validateProcessWeights({ inputKg, outputKg, allocatedKg: allocated });
  if (problem) throw new ValidationError(problem);
  const flow = run.flowId ? await db.flows.get(run.flowId) : null;
  const actual = yieldPercent(inputKg, outputKg);
  const carriedFlat = (run.openingStock || (run.mixedFrom || []).length > 0)
    && Math.abs(Number(inputKg) - Number(outputKg)) <= 0.0005;
  const loses = (await runStepStates(run.id)).some((step) => processStepLosesWeight(step.processType, step.tracksYield));
  const outside = !auto && !carriedFlat && loses && yieldOutsideBand(actual, flow?.expectedYieldPct);
  if (outside && !confirmed) {
    const err = new ValidationError(
      `תפוקה ${actual}% רחוקה מהרגיל ${flow.expectedYieldPct}%. אשר כדי לשמור`,
    );
    err.code = 'yield-confirm';
    throw err;
  }
  const cost = await combinedInputCost(flow, run, inputKg);
  const output = roundQty(outputKg);
  const patch = {
    inputKg: roundQty(inputKg),
    outputKg: output,
    // true = חושב לבד מהמתכון. משקל שנרשם ביד אף פעם לא נדרס.
    outputAuto: !!auto,
    outputAutoKg: auto ? output : null,
    yieldPct: actual,
    yieldOutside: outside,
    inputCost: cost,
    costPerKg: cost != null && output > 0 ? roundQty(cost / output, 2) : null,
  };
  if (supplierLots != null) patch.supplierLots = String(supplierLots || '').trim().slice(0, 500);
  if (expiresAt !== null && expiresAt !== undefined) patch.expiresAt = expiresAt || null;
  await db.productionRuns.update(run.id, patch);
  return patch;
}

export async function saveStepWeight(runId, stepIndex, { inputKg, outputKg, confirmed = false } = {}) {
  const run = await getProductionRun(runId, { normalize: false });
  if (!run || !isProcessRun(run)) throw new ValidationError('אצוות חומר לא נמצאה');
  const states = await runStepStates(run.id);
  const index = Number(stepIndex);
  const step = states[index];
  if (!step) throw new ValidationError('שלב לא נמצא');
  const loses = processStepLosesWeight(step.processType, step.tracksYield);
  const input = roundQty(inputKg);
  if (!(input > 0)) throw new ValidationError(loses ? 'משקל שנכנס חובה' : 'כמות חובה');
  const output = loses ? roundQty(outputKg) : input;
  if (loses && !(output > 0)) throw new ValidationError('משקל אחרי עיבוד חובה');
  if (loses && output > input + 0.0005) throw new ValidationError('אחרי עיבוד אי אפשר יותר ממה שנכנס');
  const weights = (run.stepWeights || []).filter((row) => Number(row.stepIndex) !== index);
  weights.push({ stepIndex: index, inputKg: input, outputKg: output });
  weights.sort((a, b) => a.stepIndex - b.stepIndex);
  const folded = foldStepWeights(states, weights);
  const flow = run.flowId ? await db.flows.get(run.flowId) : null;
  const stepYield = loses ? yieldPercent(input, output) : folded.yieldPct;
  const outside = loses && yieldOutsideBand(stepYield, flow?.expectedYieldPct);
  if (outside && !confirmed) {
    const err = new ValidationError(
      `תפוקה ${stepYield}% רחוקה מהרגיל ${flow.expectedYieldPct}%. אשר כדי לשמור`,
    );
    err.code = 'yield-confirm';
    throw err;
  }
  const cost = await combinedInputCost(flow, run, folded.inputKg);
  await db.productionRuns.update(run.id, {
    outputAuto: false,
    outputAutoKg: null,
    stepWeights: weights,
    inputKg: folded.inputKg,
    outputKg: folded.outputKg,
    yieldPct: stepYield,
    yieldOutside: outside,
    inputCost: cost,
    costPerKg: cost != null && folded.outputKg > 0 ? roundQty(cost / folded.outputKg, 2) : null,
  });
  return folded;
}

export async function saveMaterialLots(runId, materialId, lots = []) {
  const run = await getProductionRun(runId, { normalize: false });
  if (!run || !isProcessRun(run)) throw new ValidationError('אצוות חומר לא נמצאה');
  const clean = [];
  for (const lot of lots) {
    const code = String(lot?.code || '').trim().slice(0, 80);
    if (!code) continue;
    const kg = Number(lot?.kg);
    clean.push({
      id: String(lot?.id || newRowId()),
      code,
      kg: Number.isFinite(kg) && kg > 0 ? roundQty(kg) : null,
    });
  }
  const rest = (run.materialLots || []).filter((row) => String(row.materialId) !== String(materialId));
  const materialLots = [...rest, { materialId: String(materialId), lots: clean }];
  await db.productionRuns.update(run.id, { materialLots });
  return materialLots;
}

/** מספרי מנה של היצרן, לתזרים שאין בו רשימת חומרים */
export async function saveProcessSupplierLots(runId, text) {
  const run = await getProductionRun(runId, { normalize: false });
  if (!run || !isProcessRun(run)) throw new ValidationError('אצוות חומר לא נמצאה');
  await db.productionRuns.update(run.id, { supplierLots: String(text || '').trim().slice(0, 500) });
}

export async function updateProcessExpiry(runId, expiresAt) {
  const run = await getProductionRun(runId, { normalize: false });
  if (!run || !isProcessRun(run)) throw new ValidationError('אצוות חומר לא נמצאה');
  const value = String(expiresAt || '').trim();
  await db.productionRuns.update(run.id, { expiresAt: value || null });
}

/**
 * «🧊 הקפאתי»: התוקף עובר ליום ההקפאה + ימי תוקף בהקפאה (מבניית התזרים).
 * התוקף הקודם נשמר, כדי שביטול יחזיר אותו בדיוק.
 */
export async function freezeProcessBatch(runId, { date = null } = {}) {
  const run = await getProductionRun(runId, { normalize: false });
  if (!run || !isProcessRun(run)) throw new ValidationError('אצוות חומר לא נמצאה');
  if (run.frozenAt) throw new ValidationError('האצווה כבר מסומנת כקפואה');
  const flow = run.flowId ? await db.flows.get(Number(run.flowId)) : null;
  const days = Number(flow?.frozenShelfLifeDays);
  if (!(days > 0)) throw new ValidationError('לא הוגדרו «ימי תוקף בהקפאה» בבניית התזרים');
  const day = date || todayISO();
  const expiresAt = frozenExpiry(day, days, run.expiresAt || null);
  await db.productionRuns.update(run.id, {
    frozenAt: day,
    expiresAtBeforeFreeze: run.expiresAt || null,
    expiresAt,
  });
  return expiresAt;
}

export async function unfreezeProcessBatch(runId) {
  const run = await getProductionRun(runId, { normalize: false });
  if (!run || !isProcessRun(run)) throw new ValidationError('אצוות חומר לא נמצאה');
  if (!run.frozenAt) return run.expiresAt || null;
  const expiresAt = run.expiresAtBeforeFreeze ?? null;
  await db.productionRuns.update(run.id, { frozenAt: null, expiresAtBeforeFreeze: null, expiresAt });
  return expiresAt;
}

/** שמירת מספרי מנה לכמה חומרים בבת אחת — כתיבה אחת לאצווה */
export async function saveAllMaterialLots(runId, groups = []) {
  const run = await getProductionRun(runId, { normalize: false });
  if (!run || !isProcessRun(run)) throw new ValidationError('אצוות חומר לא נמצאה');
  const byId = new Map((run.materialLots || []).map((row) => [String(row.materialId), row]));
  for (const group of groups) {
    if (group?.materialId == null || group.materialId === '') continue;
    const clean = [];
    for (const lot of group.lots || []) {
      const code = String(lot?.code || '').trim().slice(0, 80);
      if (!code) continue;
      const kg = Number(lot?.kg);
      clean.push({ id: String(lot?.id || newRowId()), code, kg: Number.isFinite(kg) && kg > 0 ? roundQty(kg) : null });
    }
    byId.set(String(group.materialId), { materialId: String(group.materialId), lots: clean });
  }
  const materialLots = [...byId.values()];
  await db.productionRuns.update(run.id, { materialLots });
  return materialLots;
}

export async function closeProcessBatch(runId) {
  const run = await getProductionRun(runId, { normalize: false });
  if (!run || !isProcessRun(run)) throw new ValidationError('אצוות חומר לא נמצאה');
  if (!(Number(run.outputKg) > 0)) throw new ValidationError('קודם שומרים משקל אחרי העיבוד');
  await db.productionRuns.update(run.id, {
    closedManually: true,
    closedAt: new Date().toISOString(),
  });
}

function allocationRow(source, product, kg, pct) {
  return {
    id: newRowId(),
    productRunId: product?.id || null,
    productFlowId: product?.flowId || null,
    productBatchNumber: product?.batchNumber || '',
    productFlowName: product?.flowName || '',
    pct,
    kg,
    createdAt: new Date().toISOString(),
  };
}

/**
 * שיוך יחיד. נשמר על אצוות החומר, ועותק להצגה נשמר על תזרים המוצר.
 * אין ניפוק מלאי ואין מנת מתכון נוספת.
 */
export async function assignProcessUse({ sourceRunId, productRunId, pct = null, kg = null, portions = null } = {}) {
  const sourceId = sanitizeProductId(sourceRunId);
  const productId = sanitizeProductId(productRunId);
  if (!sourceId || !productId) throw new ValidationError('בחר אצווה ותזרים מוצר');
  let copy = null;
  await db.transaction('rw', db.productionRuns, async () => {
    const source = await db.productionRuns.get(sourceId);
    const product = await db.productionRuns.get(productId);
    if (!source || !isProcessRun(source)) throw new ValidationError('אצוות חומר לא נמצאה');
    if (!product || isProcessRun(product)) throw new ValidationError('בחר תזרים מוצר');
    const output = Number(source.outputKg);
    if (!(output > 0)) throw new ValidationError('קודם שומרים משקל אחרי עיבוד');
    let useKg = kg != null && kg !== '' ? Number(kg) : null;
    let usePct = pct != null && pct !== '' ? Number(pct) : null;
    if (usePct > 0) useKg = kgFromOutputPercent(output, usePct);
    else if (useKg > 0) usePct = percentFromKg(output, useKg);
    useKg = roundQty(useKg);
    usePct = roundQty(usePct, 1);
    if (!(useKg > 0)) throw new ValidationError('ציין אחוז או ק״ג');
    const left = processRemainingKg(source);
    if (useKg > left + 0.0005) {
      throw new ValidationError(`נשארו ${left} ק״ג באצווה ${source.processBatchCode || source.batchNumber}`);
    }
    const row = allocationRow(source, product, useKg, usePct);
    const portionCount = Number(portions) > 0 ? roundQty(Number(portions), 2) : null;
    if (portionCount) row.portions = portionCount;
    copy = {
      id: row.id,
      sourceRunId: source.id,
      sourceCode: source.processBatchCode || source.batchNumber,
      flowId: source.flowId,
      flowName: source.flowName || '',
      pct: usePct,
      kg: useKg,
      ...(portionCount ? { portions: portionCount } : {}),
      createdAt: row.createdAt,
    };
    await db.productionRuns.update(source.id, {
      processAllocations: [...(source.processAllocations || []), row],
    });
    await db.productionRuns.update(product.id, {
      processUseCopies: [...(product.processUseCopies || []), copy],
    });
  });
  return copy;
}

/**
 * מה אפשר לקחת מתזרימי חומרים לתזרים מוצר (בתוך «מנות»).
 * לכל תזרים חומר שמשויך: האצוות הפתוחות, כולל אצווה שעוד אין לה משקל אבל יש לה מתכון
 * (המשקל יחושב לבד מהמתכון ברגע השיוך).
 */
export async function listProductPortionSources(productFlowId) {
  const pid = Number(productFlowId);
  if (!pid) return [];
  const flows = (await listProcessFlows())
    .filter((flow) => (flow.linkedProductFlowIds || []).map(Number).includes(pid));
  const out = [];
  for (const flow of flows) {
    const recipe = await resolveRecipe(flow);
    const unitKg = Number(recipe?.portionWeightGrams) > 0 ? roundQty(Number(recipe.portionWeightGrams) / 1000) : null;
    const runs = (await listProcessRuns())
      .filter((run) => Number(run.flowId) === Number(flow.id) && !run.closedManually);
    const batches = [];
    for (const run of runs) {
      const left = processRemainingKg(run);
      if (left != null) {
        if (left > 0.0005) batches.push({ run, remainingKg: left, noWeight: false, estimateKg: null });
        continue;
      }
      batches.push({ run, remainingKg: null, noWeight: true, estimateKg: await processAutoWeightKg(run) });
    }
    batches.sort((a, b) => String(a.run.expiresAt || '9999').localeCompare(String(b.run.expiresAt || '9999'))
      || Number(a.run.id) - Number(b.run.id));
    out.push({
      flow,
      recipeId: recipe?.id || flow.recipeId || null,
      unitKg,
      batches: batches.map((b) => ({
        id: b.run.id,
        code: b.run.processBatchCode || b.run.batchNumber,
        expiresAt: b.run.expiresAt || null,
        status: b.run.status,
        remainingKg: b.remainingKg,
        noWeight: b.noWeight,
        estimateKg: b.estimateKg,
      })),
    });
  }
  return out;
}

/**
 * שיוך מתוך «מנות»: אותו רישום בדיוק כמו assignProcessUse (אין רישום שני → אין כפילות).
 * אצווה בלי משקל מקבלת קודם משקל אוטומטי מהמתכון.
 */
export async function assignProcessUseFromPortion({ sourceRunId, productRunId, kg = null, portions = null, unitKg = null } = {}) {
  let useKg = Number(kg) > 0 ? Number(kg) : null;
  if (!useKg && Number(portions) > 0 && Number(unitKg) > 0) useKg = roundQty(Number(portions) * Number(unitKg));
  if (!(useKg > 0)) throw new ValidationError('רשום כמה מנות או כמה ק״ג');
  const source = await getProductionRun(sourceRunId, { normalize: false });
  if (!source || !isProcessRun(source)) throw new ValidationError('אצוות חומר לא נמצאה');
  if (!(Number(source.outputKg) > 0)) {
    await ensureProcessAutoWeight(source.id);
    const fresh = await getProductionRun(source.id, { normalize: false });
    if (!(Number(fresh?.outputKg) > 0)) {
      throw new ValidationError(`לאצווה ${source.processBatchCode || source.batchNumber} אין משקל ואין מתכון לחשב ממנו. שוקלים אותה קודם`);
    }
  }
  return assignProcessUse({
    sourceRunId: source.id,
    productRunId,
    kg: useKg,
    portions: Number(portions) > 0 ? Number(portions) : null,
  });
}

export async function removeProcessUse(sourceRunId, allocationId) {
  const sourceId = sanitizeProductId(sourceRunId);
  if (!sourceId || !allocationId) throw new ValidationError('השיוך לא נמצא');
  await db.transaction('rw', db.productionRuns, async () => {
    const source = await db.productionRuns.get(sourceId);
    if (!source) throw new ValidationError('אצוות חומר לא נמצאה');
    const allocs = source.processAllocations || [];
    const row = allocs.find((item) => item.id === allocationId);
    if (!row) throw new ValidationError('השיוך לא נמצא');
    await db.productionRuns.update(source.id, {
      processAllocations: allocs.filter((item) => item.id !== allocationId),
    });
    if (row.productRunId) {
      const product = await db.productionRuns.get(row.productRunId);
      if (product) {
        await db.productionRuns.update(product.id, {
          processUseCopies: (product.processUseCopies || []).filter((item) => item.id !== allocationId),
        });
      }
    }
    if (row.consumerRunId) {
      const consumer = await db.productionRuns.get(row.consumerRunId);
      if (consumer) {
        await db.productionRuns.update(consumer.id, {
          processPulls: (consumer.processPulls || []).filter((item) => item.id !== allocationId),
        });
      }
    }
  });
}

export async function removeProcessPull(consumerRunId, pullId) {
  const consumer = await getProductionRun(consumerRunId, { normalize: false });
  const pull = (consumer?.processPulls || []).find((item) => item.id === pullId);
  if (!pull?.sourceRunId) throw new ValidationError('המשיכה לא נמצאה');
  await removeProcessUse(pull.sourceRunId, pullId);
}

export async function removeProcessUseFromProduct(productRunId, allocationId) {
  const product = await getProductionRun(productRunId, { normalize: false });
  if (!product) throw new ValidationError('תהליך לא נמצא');
  const copy = (product.processUseCopies || []).find((item) => item.id === allocationId);
  if (!copy?.sourceRunId) throw new ValidationError('השיוך לא נמצא');
  await removeProcessUse(copy.sourceRunId, allocationId);
}

export async function addProcessWaste(runId, { kg, reason = '' } = {}) {
  const run = await getProductionRun(runId, { normalize: false });
  if (!run || !isProcessRun(run)) throw new ValidationError('אצוות חומר לא נמצאה');
  const amount = roundQty(kg);
  if (!(amount > 0)) throw new ValidationError('כמות שנזרקה לא תקינה');
  const left = processRemainingKg(run);
  if (left == null) throw new ValidationError('קודם שומרים משקל אחרי עיבוד');
  if (amount > left + 0.0005) throw new ValidationError(`נשארו ${left} ק״ג`);
  const row = {
    id: newRowId(),
    kg: amount,
    reason: String(reason || '').trim().slice(0, 120),
    createdAt: new Date().toISOString(),
  };
  await db.productionRuns.update(run.id, {
    processWaste: [...(run.processWaste || []), row],
  });
  return row;
}

export async function getProcessRunDetail(runId) {
  const run = await getProductionRun(runId, { normalize: false });
  if (!run || !isProcessRun(run)) return null;
  const flow = run.flowId ? await db.flows.get(Number(run.flowId)) : null;
  const steps = await runStepStates(run.id);
  return { run, flow, steps };
}

export async function listProcessRuns() {
  const runs = await db.productionRuns.toArray();
  return runs
    .filter((run) => isProcessRun(run))
    .sort((a, b) => String(b.startedAt || b.date || '').localeCompare(String(a.startedAt || a.date || '')) || b.id - a.id);
}

export async function openProcessRunsForFlow(flowId) {
  const fid = Number(flowId);
  const runs = await listProcessRuns();
  return runs
    .filter((run) => Number(run.flowId) === fid)
    .map((run) => ({ ...run, remainingKg: processRemainingKg(run) }))
    .filter((run) => !run.closedManually && (run.remainingKg == null || run.remainingKg > 0));
}

export async function pullProcessMaterial({ consumerRunId, sourceRunId, kg, forMaterialId = null } = {}) {
  const consumerId = sanitizeProductId(consumerRunId);
  const sourceId = sanitizeProductId(sourceRunId);
  if (!consumerId || !sourceId || consumerId === sourceId) throw new ValidationError('בחר אצווה למשיכה');
  await db.transaction('rw', db.productionRuns, async () => {
    const source = await db.productionRuns.get(sourceId);
    const consumer = await db.productionRuns.get(consumerId);
    if (!source || !isProcessRun(source) || source.closedManually) throw new ValidationError('אצוות המקור לא פתוחה');
    if (!consumer || !isProcessRun(consumer)) throw new ValidationError('אצוות היעד לא נמצאה');
    if (Number(source.flowId) === Number(consumer.flowId)) {
      throw new ValidationError('לערבוב של אותו חומר משתמשים בערבוב אצוות');
    }
    const useKg = roundQty(kg);
    if (!(useKg > 0)) throw new ValidationError('כמה ק״ג למשוך');
    const left = processRemainingKg(source);
    if (!(left > 0) || useKg > left + 0.0005) {
      throw new ValidationError(`נשארו ${left ?? 0} ק״ג באצווה ${source.processBatchCode || source.batchNumber}`);
    }
    const row = allocationRow(source, consumer, useKg, percentFromKg(source.outputKg, useKg));
    row.kind = 'process';
    row.consumerRunId = consumer.id;
    row.productRunId = null;
    if (forMaterialId) row.forMaterialId = String(forMaterialId);
    const pull = {
      id: row.id,
      sourceRunId: source.id,
      sourceCode: source.processBatchCode || source.batchNumber,
      sourceFlowId: source.flowId,
      sourceFlowName: source.flowName || '',
      kg: useKg,
      createdAt: row.createdAt,
      ...(forMaterialId ? { forMaterialId: String(forMaterialId) } : {}),
    };
    await db.productionRuns.update(source.id, {
      processAllocations: [...(source.processAllocations || []), row],
    });
    await db.productionRuns.update(consumer.id, {
      processPulls: [...(consumer.processPulls || []), pull],
    });
  });
}

export async function flowRollingAverage(flowId) {
  const fid = Number(flowId);
  const runs = (await listProcessRuns()).filter((run) => Number(run.flowId) === fid);
  return rollingCostPerKg(runs, 8);
}

export async function listExpiryNotices(today = todayISO()) {
  const runs = await listProcessRuns();
  const notices = [];
  for (const run of runs) {
    const remaining = processRemainingKg(run);
    if (run.closedManually) continue;
    if (remaining != null && remaining <= 0) continue;
    if (!run.expiresAt) continue;
    const status = expiryStatus(run.expiresAt, today);
    if (!status || status === 'ok') continue;
    notices.push({
      runId: run.id,
      code: run.processBatchCode || run.batchNumber,
      name: run.flowName || 'חומר בתהליך',
      expiresAt: run.expiresAt,
      status,
      remainingKg: remaining,
    });
  }
  notices.sort((a, b) => a.expiresAt.localeCompare(b.expiresAt));
  return notices;
}

export async function mixProcessRuns(runIdA, runIdB) {
  const a = await getProductionRun(sanitizeProductId(runIdA), { normalize: false });
  const b = await getProductionRun(sanitizeProductId(runIdB), { normalize: false });
  if (!a || !b || !isProcessRun(a) || !isProcessRun(b)) throw new ValidationError('בחר שתי אצוות חומר');
  if (Number(a.flowId) !== Number(b.flowId)) throw new ValidationError('אפשר לערבב רק אצוות של אותו חומר');
  if (Number(a.id) === Number(b.id)) throw new ValidationError('בחר שתי אצוות שונות');
  const leftA = processRemainingKg(a);
  const leftB = processRemainingKg(b);
  if (!(leftA > 0) || !(leftB > 0)) throw new ValidationError('לשתי האצוות צריכה להיות יתרה');
  const newId = await startProcessRun({ flowId: a.flowId });
  try {
    await db.transaction('rw', db.productionRuns, async () => {
      const freshA = await db.productionRuns.get(a.id);
      const freshB = await db.productionRuns.get(b.id);
      const created = await db.productionRuns.get(newId);
      const remainA = processRemainingKg(freshA);
      const remainB = processRemainingKg(freshB);
      if (!(remainA > 0) || !(remainB > 0)) throw new ValidationError('לשתי האצוות צריכה להיות יתרה');
      const kg = roundQty(remainA + remainB);
      const priceA = Number(freshA.costPerKg);
      const priceB = Number(freshB.costPerKg);
      const bothPriced = priceA > 0 && priceB > 0;
      const cost = bothPriced ? roundQty(priceA * remainA + priceB * remainB, 2) : null;
      const expires = [freshA.expiresAt, freshB.expiresAt].filter(Boolean).sort()[0] || created?.expiresAt || null;
      const code = created?.processBatchCode || created?.batchNumber || '';
      await db.productionRuns.update(newId, {
        inputKg: kg,
        outputKg: kg,
        yieldPct: 100,
        inputCost: cost,
        costPerKg: cost != null ? roundQty(cost / kg, 2) : null,
        expiresAt: expires,
        supplierLots: [freshA.supplierLots, freshB.supplierLots].filter(Boolean).join('\n').slice(0, 500),
        mixedFrom: [freshA.processBatchCode || freshA.batchNumber, freshB.processBatchCode || freshB.batchNumber],
        openingStock: false,
      });
      const stamp = new Date().toISOString();
      await db.productionRuns.update(freshA.id, {
        processAllocations: [...(freshA.processAllocations || []), {
          id: newRowId(),
          mixTargetRunId: newId,
          mixTargetCode: code,
          productRunId: null,
          productFlowName: 'ערבוב',
          pct: percentFromKg(freshA.outputKg, remainA),
          kg: remainA,
          createdAt: stamp,
        }],
      });
      await db.productionRuns.update(freshB.id, {
        processAllocations: [...(freshB.processAllocations || []), {
          id: newRowId(),
          mixTargetRunId: newId,
          mixTargetCode: code,
          productRunId: null,
          productFlowName: 'ערבוב',
          pct: percentFromKg(freshB.outputKg, remainB),
          kg: remainB,
          createdAt: stamp,
        }],
      });
    });
  } catch (err) {
    await db.runStepStates.where('runId').equals(newId).delete();
    await db.productionRuns.delete(newId);
    throw err;
  }
  return newId;
}
