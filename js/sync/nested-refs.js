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
      ],
    },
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
    if (local != null) out[ref.field] = local;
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
  const out = { ...payload };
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
