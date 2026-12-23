/**
 * מספרים מקומיים בתוך רשימות (מנות, מספרי מנה, רישומי ייצור של שלב, שיוכי חומר בתהליך,
 * חומרים בתבנית תזרים) — הסנכרון לא תרגם אותם, ובמכשיר אחר הם הצביעו על פריט אחר.
 *
 * הפתרון — רק מוסיף, לא משנה שדה קיים:
 *  - בשליחה: ליד כל מספר שמאומת (שם / מספר אצווה / אצווה בעלת הרישום תואמים) נשמר
 *    גם המזהה הקבוע של הענן בשדה `<שדה>Sid`. מספר שלא מאומת (הגיע ממכשיר אחר) — לא נוגעים;
 *    אם כבר יש לו Sid מהענן, הוא נשאר.
 *  - בקבלה: Sid שמוכר במכשיר → המספר המקומי הנכון. לא מוכר — נשאר כמו שהיה (ההתאמה לפי שם
 *    שכבר קיימת ממשיכה לעבוד).
 * כך מכשיר עם גרסה ישנה, או דאטה ישן, לא נשבר — ולא נשלח מזהה שגוי לענן.
 *
 * טהור: הגישה למסד מוזרקת דרך `lookup`.
 */

export function normRefName(value) {
  return String(value || '').trim().toLocaleLowerCase('he').replace(/\s+/g, ' ');
}

function sameName(a, b) {
  const x = normRefName(a);
  return !!x && x === normRefName(b);
}

function nameOrSynonym(material, name) {
  if (!material) return false;
  if (sameName(material.name, name)) return true;
  return (material.synonyms || []).some((s) => sameName(s, name));
}

function codesOf(run) {
  return [run?.processBatchCode, run?.batchNumber].map((v) => String(v || '').trim()).filter(Boolean);
}

function codeMatches(run, code) {
  const c = String(code || '').trim();
  return !!c && codesOf(run).includes(c);
}

/** שדות מנה (runPortionLogs / portionBatches) — מאומתים לפי שם המנה. */
const PORTION_REFS = [
  {
    field: 'presetId',
    target: 'groupPortionPresets',
    verify: (item, preset) => sameName(preset?.name, item?.name),
  },
  {
    field: 'sourceRecipeId',
    target: 'recipes',
    verify: (item, recipe, ctx) => sameName(recipe?.name, item?.name)
      || (ctx.verified.presetId && Number(ctx.verified.presetId.sourceRecipeId) === Number(recipe?.id)),
  },
  {
    field: 'sourceRawMaterialId',
    target: 'rawMaterials',
    verify: (item, material, ctx) => nameOrSynonym(material, item?.name)
      || (ctx.verified.presetId && Number(ctx.verified.presetId.sourceRawMaterialId) === Number(material?.id)),
  },
];

const INGREDIENT_BATCH_REFS = [
  { field: 'rawMaterialId', target: 'rawMaterials', verify: (item, material) => nameOrSynonym(material, item?.name) },
];

/**
 * מפרט: לכל אוסף — רשימות פנימיות (path) ושדות המספר שבהן.
 * children: רשימה פנימית בתוך כל פריט (למשל ingredientBatches בתוך מנה).
 */
export const NESTED_REFS = {
  productionRuns: [
    { list: 'runPortionLogs', refs: PORTION_REFS, children: [{ list: 'ingredientBatches', refs: INGREDIENT_BATCH_REFS }] },
    {
      list: 'processAllocations',
      refs: [
        { field: 'productRunId', target: 'productionRuns', verify: (item, run) => codeMatches(run, item?.productBatchNumber) },
        { field: 'consumerRunId', target: 'productionRuns', verify: (item, run) => codeMatches(run, item?.productBatchNumber) },
        { field: 'mixTargetRunId', target: 'productionRuns', verify: (item, run) => codeMatches(run, item?.mixTargetCode) },
      ],
    },
    { list: 'processUseCopies', refs: [{ field: 'sourceRunId', target: 'productionRuns', verify: (item, run) => codeMatches(run, item?.sourceCode) }] },
    { list: 'processPulls', refs: [{ field: 'sourceRunId', target: 'productionRuns', verify: (item, run) => codeMatches(run, item?.sourceCode) }] },
  ],
  runStepStates: [
    { list: 'portionBatches', refs: PORTION_REFS, children: [{ list: 'ingredientBatches', refs: INGREDIENT_BATCH_REFS }] },
  ],
  flows: [
    {
      list: 'materials',
      refs: [
        { field: 'rawMaterialId', target: 'rawMaterials', verify: (item, material) => nameOrSynonym(material, item?.name) },
        { field: 'sourceFlowId', target: 'flows', verify: (item, flow) => sameName(flow?.name, item?.sourceFlowName || item?.name) },
        { field: 'pullFlowId', target: 'flows', verify: (item, flow) => sameName(flow?.name, item?.pullFlowName) },
      ],
    },
  ],
  products: [
    {
      list: 'packagingItems',
      refs: [{ field: 'materialId', target: 'rawMaterials', strict: true, byName: true, verify: (item, material) => nameOrSynonym(material, item?.name) }],
    },
  ],
};

/**
 * מספר מקומי בשורה עצמה (לא בתוך רשימה), שיש לידו שם או מספר אצווה.
 * strict: מקבלים Sid רק אם השם תואם — מכשיר בגרסה ישנה יכול לשנות את המספר בלי לעדכן את ה-Sid.
 * byName: כשהמספר לא תואם ואין Sid, מחפשים לפי השם — רק אם יש פריט אחד כזה.
 */
export const ROW_REFS = {
  flows: [
    { field: 'recipeId', target: 'recipes', strict: true, byName: true, verify: (row, recipe) => sameName(recipe?.name, row?.recipeName) },
  ],
  inventoryMovements: [
    { field: 'productionRunId', target: 'productionRuns', strict: true, byName: true, verify: (row, run) => codeMatches(run, row?.runBatchNumber) },
  ],
  activeLots: [
    { field: 'supplierId', target: 'suppliers', strict: true, byName: true, verify: (row, supplier) => sameName(supplier?.name, row?.supplierName) },
  ],
};

/** רשימת מספרים ברמת השורה (מקבילה: `<שדה>Sid`), מאומתת מול השורה עצמה. */
export const NESTED_ID_ARRAYS = {
  runStepStates: [
    {
      field: 'productionEntryIds',
      target: 'productionEntries',
      verify: (row, entry) => !!entry && Number(entry.runId) === Number(row?.runId),
    },
  ],
};

export const sidField = (field) => `${field}Sid`;

const isLocalNumber = (v) => v != null && v !== '' && /^\d+$/.test(String(v)) && Number(v) > 0;

async function itemToCloud(item, spec, lookup) {
  if (!item || typeof item !== 'object') return item;
  const out = { ...item };
  const ctx = { verified: {} };
  for (const ref of spec.refs || []) {
    const val = item[ref.field];
    if (!isLocalNumber(val)) continue;
    const target = await lookup.get(ref.target, Number(val));
    if (target && ref.verify(item, target, ctx)) {
      ctx.verified[ref.field] = target;
      const sid = await lookup.syncIdOf(ref.target, Number(val));
      if (sid) out[sidField(ref.field)] = sid;
    }
    // לא מאומת: לא ממציאים מזהה. Sid קיים (מהענן) נשאר כמו שהוא.
  }
  for (const child of spec.children || []) {
    if (Array.isArray(item[child.list])) {
      out[child.list] = await Promise.all(item[child.list].map((x) => itemToCloud(x, child, lookup)));
    }
  }
  return out;
}

async function itemToLocal(item, spec, lookup) {
  if (!item || typeof item !== 'object') return item;
  const out = { ...item };
  for (const ref of spec.refs || []) {
    const sid = item[sidField(ref.field)];
    if (!sid) continue;
    const local = await lookup.localIdOf(String(sid), ref.target);
    if (local == null) continue;
    if (ref.strict && !ref.verify(item, await lookup.get(ref.target, local), { verified: {} })) continue;
    out[ref.field] = local;
  }
  for (const child of spec.children || []) {
    if (Array.isArray(item[child.list])) {
      out[child.list] = await Promise.all(item[child.list].map((x) => itemToLocal(x, child, lookup)));
    }
  }
  return out;
}

/** לפני שליחה לענן: מוסיף `<שדה>Sid` למספרים מאומתים. row = השורה המקומית המקורית. */
export async function nestedRefsToCloud(collection, row, out, lookup) {
  const result = { ...out };
  if (ROW_REFS[collection] && row) {
    const refs = ROW_REFS[collection];
    const stamped = await itemToCloud(row, { refs }, lookup);
    for (const { field } of refs) if (stamped[sidField(field)]) result[sidField(field)] = stamped[sidField(field)];
  }
  for (const spec of NESTED_REFS[collection] || []) {
    if (Array.isArray(row?.[spec.list])) {
      result[spec.list] = await Promise.all(row[spec.list].map((item) => itemToCloud(item, spec, lookup)));
    }
  }
  for (const spec of NESTED_ID_ARRAYS[collection] || []) {
    const ids = row?.[spec.field];
    if (!Array.isArray(ids)) continue;
    const prev = Array.isArray(row?.[sidField(spec.field)]) ? row[sidField(spec.field)] : [];
    const sids = [];
    for (let i = 0; i < ids.length; i++) {
      const val = ids[i];
      let sid = null;
      if (isLocalNumber(val)) {
        const target = await lookup.get(spec.target, Number(val));
        if (spec.verify(row, target)) sid = await lookup.syncIdOf(spec.target, Number(val));
      }
      // מספר שלא מאומת כאן — שומרים את מה שהגיע מהענן לאותו מקום (אם יש)
      sids.push(sid || prev[i] || null);
    }
    result[sidField(spec.field)] = sids;
  }
  return result;
}

/** בקבלה מהענן: Sid מוכר → מספר מקומי. לא מוכר — נשאר. */
export async function nestedRefsToLocal(collection, payload, lookup) {
  const out = ROW_REFS[collection] ? await itemToLocal(payload, { refs: ROW_REFS[collection] }, lookup) : { ...payload };
  for (const spec of NESTED_REFS[collection] || []) {
    if (Array.isArray(out[spec.list])) {
      out[spec.list] = await Promise.all(out[spec.list].map((item) => itemToLocal(item, spec, lookup)));
    }
  }
  for (const spec of NESTED_ID_ARRAYS[collection] || []) {
    const ids = out[spec.field];
    const sids = out[sidField(spec.field)];
    if (!Array.isArray(ids) || !Array.isArray(sids)) continue;
    const mapped = [];
    for (let i = 0; i < ids.length; i++) {
      const sid = sids[i];
      const local = sid ? await lookup.localIdOf(String(sid), spec.target) : null;
      mapped.push(local != null ? local : ids[i]);
    }
    out[spec.field] = mapped;
  }
  return out;
}

/** אוספים שיש בהם מספרים מקומיים שכדאי לבדוק אחרי משיכה מהענן */
export const RELINK_COLLECTIONS = [...new Set([...Object.keys(ROW_REFS), ...Object.keys(NESTED_REFS), ...Object.keys(NESTED_ID_ARRAYS)])];

async function relinkItem(item, spec, lookup) {
  if (!item || typeof item !== 'object') return item;
  let out = item;
  const set = (field, value) => { if (out === item) out = { ...item }; out[field] = value; };
  const ctx = { verified: {} };
  for (const ref of spec.refs || []) {
    const val = item[ref.field];
    if (!isLocalNumber(val)) continue;
    const current = await lookup.get(ref.target, Number(val));
    if (current && ref.verify(item, current, ctx)) { ctx.verified[ref.field] = current; continue; }
    const sid = item[sidField(ref.field)];
    const sidLocal = sid ? await lookup.localIdOf(String(sid), ref.target) : null;
    let target = sidLocal != null ? await lookup.get(ref.target, sidLocal) : null;
    if (!(target && ref.verify(item, target, ctx)) && ref.byName) {
      const named = (await lookup.all(ref.target)).filter((row) => ref.verify(item, row, ctx));
      if (named.length === 1) [target] = named;
    }
    if (!target) continue;
    if (ref.verify(item, target, ctx)) ctx.verified[ref.field] = target;
    if (Number(target.id) !== Number(val)) set(ref.field, Number(target.id));
  }
  for (const child of spec.children || []) {
    if (!Array.isArray(item[child.list])) continue;
    const next = await Promise.all(item[child.list].map((x) => relinkItem(x, child, lookup)));
    if (next.some((x, i) => x !== item[child.list][i])) set(child.list, next);
  }
  return out;
}

/**
 * מספר מקומי שמצביע כאן על פריט אחר (הגיע ממכשיר אחר, או לפני שהפריט עצמו הגיע) → המספר הנכון.
 * מספר שהשם שלו תואם — לא נוגעים. לא מוצאים — נשאר כמו שהוא.
 * @returns {Promise<object|null>} רק השדות שהשתנו, או null
 */
export async function relinkRow(collection, row, lookup) {
  if (!row) return null;
  const patch = {};
  if (ROW_REFS[collection]) {
    const next = await relinkItem(row, { refs: ROW_REFS[collection] }, lookup);
    for (const { field } of ROW_REFS[collection]) if (next[field] !== row[field]) patch[field] = next[field];
  }
  for (const spec of NESTED_REFS[collection] || []) {
    const list = row[spec.list];
    if (!Array.isArray(list)) continue;
    const next = await Promise.all(list.map((item) => relinkItem(item, spec, lookup)));
    if (next.some((x, i) => x !== list[i])) patch[spec.list] = next;
  }
  for (const spec of NESTED_ID_ARRAYS[collection] || []) {
    const ids = row[spec.field];
    const sids = row[sidField(spec.field)];
    if (!Array.isArray(ids) || !Array.isArray(sids)) continue;
    const next = await Promise.all(ids.map(async (val, i) => {
      if (!sids[i] || (isLocalNumber(val) && spec.verify(row, await lookup.get(spec.target, Number(val))))) return val;
      return (await lookup.localIdOf(String(sids[i]), spec.target)) ?? val;
    }));
    if (next.some((x, i) => x !== ids[i])) patch[spec.field] = next;
  }
  return Object.keys(patch).length ? patch : null;
}
