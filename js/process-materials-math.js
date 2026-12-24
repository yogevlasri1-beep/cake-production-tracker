/** חישובים טהורים לחומר גלם בתהליך. בלי גישה למסד. */

import { flowNameKey } from './sync/collections.js?v=788';

export function roundQty(n, digits = 3) {
  const x = Number(n);
  if (!Number.isFinite(x)) return null;
  const f = 10 ** digits;
  return Math.round(x * f) / f;
}

function calendarParts(date) {
  if (date instanceof Date) {
    if (Number.isNaN(date.getTime())) return null;
    return { y: date.getFullYear(), m: date.getMonth(), d: date.getDate() };
  }
  const match = String(date || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return null;
  return { y: Number(match[1]), m: Number(match[2]) - 1, d: Number(match[3]) };
}

/** יום יוליאני: שנה דו-ספרתית + יום בשנה (001–366). */
export function julianDayCode(date) {
  const parts = calendarParts(date);
  if (!parts?.y || !parts.d) return null;
  const day = Math.floor((Date.UTC(parts.y, parts.m, parts.d) - Date.UTC(parts.y, 0, 1)) / 86400000) + 1;
  return `${String(parts.y).slice(-2)}${String(day).padStart(3, '0')}`;
}

export function formatProcessBatchCode(date, seq) {
  const julian = julianDayCode(date);
  const n = Math.max(1, Math.floor(Number(seq) || 1));
  if (!julian) return '';
  return `P-${julian}-${String(n).padStart(2, '0')}`;
}

/** מספר אצוות מוצר: שנה(2) + יום בשנה(3) + מספר רץ יומי(2) — למשל 2634601. רק ספרות. */
export function formatProductBatchNumber(date, seq) {
  const julian = julianDayCode(date);
  const n = Math.max(1, Math.floor(Number(seq) || 1));
  if (!julian) return '';
  return `${julian}${String(n).padStart(2, '0')}`;
}

/** המספר הבא לאותו יום: אחרי הגבוה ביותר שכבר קיים עם אותה קידומת יום. */
export function nextProductBatchNumber(runs = [], date) {
  const julian = julianDayCode(date);
  if (!julian) return '';
  let max = 0;
  for (const run of runs || []) {
    const code = String(run?.batchNumber ?? '').trim();
    if (code.length < 7 || !/^\d+$/.test(code) || !code.startsWith(julian)) continue;
    const seq = Number(code.slice(julian.length));
    if (Number.isFinite(seq) && seq > max) max = seq;
  }
  return formatProductBatchNumber(date, max + 1);
}

export function isProcessBatchCode(value) {
  return /^P-\d{5}-\d{2,}$/i.test(String(value || '').trim());
}

export function isProcessRun(run) {
  return run?.flowKind === 'process' || isProcessBatchCode(run?.processBatchCode || run?.batchNumber);
}

export function isProcessFlow(flow) {
  return flow?.flowKind === 'process';
}

export const PROCESS_STEP_TYPES = [
  { id: 'cook', label: 'בישול', losesWeight: true },
  { id: 'bake', label: 'אפייה', losesWeight: true },
  { id: 'mix', label: 'מיקסר', losesWeight: false },
  { id: 'grind', label: 'טחינה', losesWeight: false },
  { id: 'plain', label: 'שלב', losesWeight: false },
];

export function processStepType(type) {
  return PROCESS_STEP_TYPES.find((item) => item.id === type) || null;
}

export function processStepLosesWeight(type, tracksYield = false) {
  const known = processStepType(type);
  if (known) return known.losesWeight;
  return !!tracksYield;
}

export function processStepLabel(type) {
  return processStepType(type)?.label || '';
}

/** שורה לפי מזהה רק כשהשם עדיין תואם. אחרי סנכרון המזהה המקומי יכול להצביע על רשומה אחרת. */
export function resolveNamedRow(rows, id, name) {
  const list = rows || [];
  const key = flowNameKey(name);
  const byId = list.find((row) => Number(row?.id) === Number(id));
  if (byId && (!key || flowNameKey(byId.name) === key)) return byId;
  if (key) {
    const byName = list.find((row) => flowNameKey(row?.name) === key);
    if (byName) return byName;
  }
  return byId || null;
}

/**
 * קטגוריות המתכונים לתזרימי חומר. «ראשי» מוצג בשם הקבוצה שלו; שם שחוזר בכמה קבוצות מקבל את שם הקבוצה.
 * @returns {Array<{id:number,label:string,name:string,group:string}>} לפי הסדר של מסך המתכונים
 */
export function recipeCategoryChoices(categories, groups) {
  const byId = new Map((groups || []).map((g) => [Number(g.id), g]));
  const order = (x) => Number(x?.sortOrder ?? 0);
  const rows = (categories || []).map((c) => {
    const g = byId.get(Number(c.groupId)) || null;
    const name = String(c.name || '').trim();
    const group = String(g?.name || '').trim();
    return { id: Number(c.id), name, group, label: name === 'ראשי' && group ? group : name, sort: [order(g), order(c), Number(c.id)] };
  }).sort((a, b) => a.sort[0] - b.sort[0] || a.sort[1] - b.sort[1] || a.sort[2] - b.sort[2]);
  const count = new Map();
  for (const r of rows) count.set(r.label, (count.get(r.label) || 0) + 1);
  return rows.map(({ sort, ...r }) => ({ ...r, label: count.get(r.label) > 1 && r.group && r.label !== r.group ? `${r.group} · ${r.label}` : r.label }));
}

/**
 * מתכונים לבחירה, כמו במסך המתכונים: לפי קטגוריה, בסדר שנקבע שם, ותוספת מיד אחרי המתכון שלה.
 * @returns {Array<{label:string,recipes:Array}>}
 */
export function groupRecipesForPick(recipes, choices) {
  const sorted = [...(recipes || [])].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.id - b.id);
  const ids = new Set(sorted.map((r) => Number(r.id)));
  const isSub = (r) => !!r.parentRecipeId && ids.has(Number(r.parentRecipeId));
  const buckets = new Map([...(choices || []), null].map((c) => [c?.id ?? 'none', { label: c?.label || 'בלי קטגוריה', recipes: [] }]));
  for (const r of sorted.filter((x) => !isSub(x))) {
    const bucket = buckets.get(Number(r.categoryId)) || buckets.get('none');
    bucket.recipes.push(r, ...sorted.filter((x) => isSub(x) && Number(x.parentRecipeId) === Number(r.id)));
  }
  return [...buckets.values()].filter((b) => b.recipes.length);
}

/**
 * הקטגוריה של תזרים חומר: של המתכון שלו. בלי מתכון — מה שנבחר לתזרים (נשמר לפי שם, כי מזהים שונים בין מכשירים).
 * @returns {{category: object|null, fromRecipe: boolean}}
 */
export function flowRecipeCategory(flow, recipes, choices) {
  const recipe = flow?.recipeId || flow?.recipeName ? resolveNamedRow(recipes, flow.recipeId, flow.recipeName) : null;
  const own = recipe ? (choices || []).find((c) => c.id === Number(recipe.categoryId)) : null;
  if (own) return { category: own, fromRecipe: true };
  const name = String(flow?.recipeCategoryName || '').trim();
  const same = name ? (choices || []).filter((c) => c.name === name) : [];
  const picked = same.find((c) => c.group === String(flow.recipeCategoryGroup || '').trim()) || (same.length === 1 ? same[0] : null);
  return { category: picked, fromRecipe: false };
}

export function foldStepWeights(steps, weights) {
  const rows = (steps || []).map((step, index) => {
    const saved = (weights || []).find((row) => Number(row?.stepIndex) === index) || {};
    const inputKg = Number(saved.inputKg);
    const loses = processStepLosesWeight(step?.processType, step?.tracksYield);
    const outputKg = loses ? Number(saved.outputKg) : inputKg;
    return { loses, inputKg, outputKg };
  }).filter((row) => row.inputKg > 0 && row.outputKg > 0);
  if (!rows.length) return { inputKg: null, outputKg: null, yieldPct: null, losesWeight: false };
  return {
    inputKg: roundQty(rows[0].inputKg),
    outputKg: roundQty(rows[rows.length - 1].outputKg),
    yieldPct: yieldPercent(rows[0].inputKg, rows[rows.length - 1].outputKg),
    losesWeight: rows.some((row) => row.loses),
  };
}

export function sumKg(rows, field = 'kg') {
  return roundQty((rows || []).reduce((sum, row) => sum + (Number(row?.[field]) || 0), 0)) || 0;
}

/** כמות בסוף האצווה: מתכון שלם, או סכום החומרים שהוזנו, ואחרי עיבוד רק באפייה או בישול. */
export function resolveEndQuantities({
  fromRecipe = false,
  recipeKg = null,
  materialUses = [],
  pullKg = 0,
  losesWeight = false,
  outputKg = null,
} = {}) {
  const recipe = fromRecipe && Number(recipeKg) > 0 ? Number(recipeKg) : 0;
  const entered = sumKg(materialUses);
  const pulls = Number(pullKg) > 0 ? Number(pullKg) : 0;
  const total = recipe + entered + pulls;
  const inputKg = total > 0 ? roundQty(total) : null;
  if (!(inputKg > 0)) return { inputKg: null, outputKg: null, error: 'כמות חומר גלם חובה' };
  if (!losesWeight) return { inputKg, outputKg: inputKg, error: '' };
  const output = Number(outputKg);
  if (!(output > 0)) return { inputKg, outputKg: null, error: 'כמות לאחר עיבוד חובה' };
  if (output > inputKg + 0.0005) {
    return { inputKg, outputKg: null, error: 'אחרי עיבוד אי אפשר יותר ממה שנכנס' };
  }
  return { inputKg, outputKg: roundQty(output), error: '' };
}

/** יתרה = משקל אחרי עיבוד פחות שיוכים פחות מה שנזרק. */
export function processRemainingKg(run) {
  const output = Number(run?.outputKg);
  if (!Number.isFinite(output) || output <= 0) return null;
  const used = sumKg(run?.processAllocations);
  const waste = sumKg(run?.processWaste);
  return roundQty(output - used - waste);
}

export function kgFromOutputPercent(outputKg, pct) {
  const output = Number(outputKg);
  const p = Number(pct);
  if (!(output > 0) || !(p > 0)) return null;
  return roundQty(output * p / 100);
}

export function percentFromKg(outputKg, kg) {
  const output = Number(outputKg);
  const used = Number(kg);
  if (!(output > 0) || !(used > 0)) return null;
  return roundQty(used / output * 100, 1);
}

export function yieldPercent(inputKg, outputKg) {
  const input = Number(inputKg);
  const output = Number(outputKg);
  if (!(input > 0) || !(output >= 0)) return null;
  return roundQty(output / input * 100, 1);
}

/** סטייה מעבר לפס הרגיל (ברירת מחדל 20 נקודות אחוז). */
export function yieldOutsideBand(actualPct, expectedPct, band = 20) {
  const actual = Number(actualPct);
  const expected = Number(expectedPct);
  if (!Number.isFinite(actual) || !(expected > 0)) return false;
  return Math.abs(actual - expected) > Number(band);
}

export function validateProcessWeights({ inputKg, outputKg, allocatedKg = 0 }) {
  const input = Number(inputKg);
  const output = Number(outputKg);
  if (!(input > 0)) return 'משקל שנכנס חובה';
  if (!(output > 0)) return 'משקל אחרי עיבוד חובה';
  if (output > input + 0.0005) return 'אחרי עיבוד אי אפשר יותר ממה שנכנס';
  if (output + 0.0005 < Number(allocatedKg || 0)) return 'המשקל קטן ממה שכבר שויך או נזרק';
  return '';
}

export function rollingCostPerKg(runs, limit = 8) {
  const rows = (runs || [])
    .filter((run) => Number(run?.costPerKg) > 0 && Number(run?.outputKg) > 0)
    .sort((a, b) => String(b.startedAt || b.date || '').localeCompare(String(a.startedAt || a.date || '')));
  const slice = rows.slice(0, limit);
  if (!slice.length) return null;
  const sum = slice.reduce((total, run) => total + Number(run.costPerKg), 0);
  return roundQty(sum / slice.length, 2);
}

export function addDaysToISO(isoDate, days) {
  const n = Math.floor(Number(days));
  if (!isoDate || !Number.isFinite(n) || n <= 0) return null;
  const d = new Date(`${isoDate}T12:00:00`);
  if (Number.isNaN(d.getTime())) return null;
  d.setDate(d.getDate() + n);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * כפילות תזרים חומר: אותו שם אחרי נרמול, או אותו מתכון.
 * exceptId הוא התזרים שנערך, כדי שלא ייחסם מול עצמו.
 * מחזיר 'name' | 'recipe' | ''.
 */
export function processFlowConflict(flows, { name, recipeId, exceptId = null } = {}) {
  const others = (flows || []).filter((flow) => exceptId == null || Number(flow.id) !== Number(exceptId));
  const key = flowNameKey(name);
  if (key && others.some((flow) => flowNameKey(flow.name) === key)) return 'name';
  const rid = Number(recipeId);
  if (Number.isInteger(rid) && rid > 0 && others.some((flow) => Number(flow.recipeId) === rid)) return 'recipe';
  return '';
}

export function processFlowConflictMessage(kind) {
  if (kind === 'name') return 'כבר יש תזרים בשם הזה';
  if (kind === 'recipe') return 'למתכון הזה כבר יש תזרים';
  return '';
}

/**
 * תוקף אחרי הקפאה: יום ההקפאה + ימי תוקף בהקפאה.
 * הקפאה לא מקצרת תוקף — אם התוקף הרגיל מאוחר יותר, הוא נשאר.
 */
export function frozenExpiry(freezeDate, frozenDays, currentExpiry = null) {
  const next = addDaysToISO(freezeDate, frozenDays);
  if (!next) return null;
  return currentExpiry && currentExpiry > next ? currentExpiry : next;
}

/** ימים שלמים בין שני תאריכי ISO (חיובי = עתיד) */
export function daysBetweenISO(fromIso, toIso) {
  if (!fromIso || !toIso) return null;
  const a = new Date(`${fromIso}T12:00:00`);
  const b = new Date(`${toIso}T12:00:00`);
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) return null;
  return Math.round((b - a) / 86400000);
}

export function expiryStatus(expiresAt, today) {
  if (!expiresAt || !today) return '';
  if (expiresAt < today) return 'expired';
  if (expiresAt === today) return 'today';
  const tomorrow = addDaysToISO(today, 1);
  if (expiresAt === tomorrow) return 'tomorrow';
  return 'ok';
}

/* ───── שלבי תזרים מתוך «דרך הכנה» של המתכון ───── */

/** שדות נוספים לשלב: זמן, טמפ׳, לחות */
export const PROCESS_STEP_PARAM_FIELDS = [
  { key: 'minutes', label: 'זמן', unit: 'דק׳', max: 2880 },
  { key: 'tempC', label: 'טמפ׳', unit: '°', max: 300 },
  { key: 'humidityPct', label: 'לחות', unit: '%', max: 100 },
  // מיקסר: זמן לכל מהירות (מוצג רק בשלב מיקסר)
  { key: 'slowMinutes', label: 'מיקסר איטי', unit: 'דק׳', max: 120, mixOnly: true },
  { key: 'fastMinutes', label: 'מיקסר מהיר', unit: 'דק׳', max: 120, mixOnly: true },
];

export function sanitizeStepParams(raw = {}) {
  const out = {};
  for (const f of PROCESS_STEP_PARAM_FIELDS) {
    const v = raw?.[f.key];
    if (v === '' || v == null) { out[f.key] = null; continue; }
    const n = Number(String(v).replace(',', '.'));
    out[f.key] = Number.isFinite(n) && n >= 0 && n <= f.max ? Math.round(n * 10) / 10 : null;
  }
  return out;
}

/** המכונה של השלב + ההגדרות שלה: שם המכונה ושורות «שם, ערך, טקסט להצגה» (עותק, כדי שאצווה ישנה לא תשתנה) */
export function sanitizeStepMachine(raw) {
  const machineName = String(raw?.machineName || '').trim().slice(0, 80) || null;
  const machineValues = machineName && Array.isArray(raw?.machineValues)
    ? raw.machineValues
      .filter((v) => v?.name && v.value != null && v.value !== '')
      .map((v) => ({ name: String(v.name), value: v.value, text: String(v.text ?? v.value) }))
    : [];
  return { machineName, machineValues };
}

/** «מיקסר גדול: לאט 4 דק׳ · מהר 11 דק׳» */
export function formatStepMachine(step) {
  const { machineName, machineValues } = sanitizeStepMachine(step);
  if (!machineName) return '';
  const values = machineValues.map((v) => `${v.name} ${v.text}`).join(' · ');
  return values ? `${machineName}: ${values}` : machineName;
}

/** «⏱ 8 דק׳ · 🌡 26° · 💧 80%» — לשלב בתזרים ובאצווה */
export function formatStepParams(step) {
  const p = sanitizeStepParams(step || {});
  const parts = [];
  if (p.minutes != null) parts.push(`⏱ ${p.minutes >= 60 && p.minutes % 30 === 0 ? `${p.minutes / 60} שע׳` : `${p.minutes} דק׳`}`);
  if (p.tempC != null) parts.push(`🌡 ${p.tempC}°`);
  if (p.humidityPct != null) parts.push(`💧 ${p.humidityPct}%`);
  if (p.slowMinutes != null) parts.push(`🐢 איטי ${p.slowMinutes} דק׳`);
  if (p.fastMinutes != null) parts.push(`⚡ מהיר ${p.fastMinutes} דק׳`);
  const machine = formatStepMachine(step);
  if (machine) parts.push(`⚙️ ${machine}`);
  return parts.join(' · ');
}

/** סוג שלב לפי הטקסט: אפייה / בישול / מיקסר / טחינה / שלב */
export function inferProcessStepType(text) {
  const t = String(text || '');
  if (/אפי|לאפות|תנור/.test(t)) return 'bake';
  if (/בישול|לבשל|להרתיח|רתיחה|מבושל/.test(t)) return 'cook';
  if (/טחינ|לטחון/.test(t)) return 'grind';
  if (/לוש|לישה|מיקסר|לערבב|ערבוב|להקציף|הקצפה/.test(t)) return 'mix';
  return 'plain';
}

/** שם קצר לשלב (עד 60 תווים, חיתוך בין מילים); הטקסט המלא נשמר בפירוט */
export function shortStepName(text, max = 60) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  const sp = cut.lastIndexOf(' ');
  return `${(sp > 20 ? cut.slice(0, sp) : cut).replace(/[\s,.;:—-]+$/, '')}…`;
}

/**
 * שלבי תזרים מתוך דרך ההכנה: כל שלב במתכון = שלב בתזרים.
 * הפרמטרים של המתכון נכנסים לשלבים המתאימים (לישה / מנוחה / התפחה).
 */
export function buildStepsFromRecipePrep(recipe) {
  const prep = Array.isArray(recipe?.prepSteps) ? recipe.prepSteps.filter((s) => String(s || '').trim()) : [];
  const params = recipe?.processParams || {};
  const steps = prep.map((text) => {
    const full = String(text).replace(/\s+/g, ' ').trim();
    const name = shortStepName(full);
    return {
      name,
      detail: name === full ? '' : full,
      processType: inferProcessStepType(full),
      minutes: null,
      tempC: null,
      humidityPct: null,
      slowMinutes: null,
      fastMinutes: null,
    };
  });
  const firstIdx = (re) => prep.findIndex((t) => re.test(String(t)));
  const mixIdx = steps.findIndex((s) => s.processType === 'mix');
  if (mixIdx >= 0) {
    if (params.mixMinutes != null) steps[mixIdx].minutes = Number(params.mixMinutes);
    if (params.doughTempC != null) steps[mixIdx].tempC = Number(params.doughTempC);
    if (params.mixSlowMinutes != null) steps[mixIdx].slowMinutes = Number(params.mixSlowMinutes);
    if (params.mixFastMinutes != null) steps[mixIdx].fastMinutes = Number(params.mixFastMinutes);
  }
  const restIdx = firstIdx(/מנוח|לנוח/);
  if (restIdx >= 0 && params.restMinutes != null) steps[restIdx].minutes = Number(params.restMinutes);
  const proofIdx = firstIdx(/התפח|להתפיח|תופח/);
  if (proofIdx >= 0) {
    if (params.proofMinutes != null) steps[proofIdx].minutes = Number(params.proofMinutes);
    if (params.proofTempC != null) steps[proofIdx].tempC = Number(params.proofTempC);
    if (params.proofHumidity != null) steps[proofIdx].humidityPct = Number(params.proofHumidity);
  }
  return steps;
}

/* ───── הכיוון ההפוך: «דרך הכנה» של המתכון מתוך שלבי התזרים ───── */

/** הטקסט של שלב: הפירוט, ולפניו שם השלב כשהפירוט לא כולל אותו */
function stepInstructionText(step) {
  const clean = (t) => String(t || '').replace(/\s+/g, ' ').trim();
  const name = clean(step?.name);
  const detail = clean(step?.detail);
  if (!detail || !name) return detail || name;
  return detail.startsWith(name.replace(/…$/, '')) ? detail : `${name}: ${detail}`;
}

/** הפרמטרים של המתכון שתזרים חומר יודע למלא */
const FLOW_PARAM_KEYS = ['mixMinutes', 'mixSlowMinutes', 'mixFastMinutes', 'doughTempC', 'restMinutes', 'proofMinutes', 'proofTempC', 'proofHumidity'];

/**
 * דרך ההכנה להצגה: כשתזרים חומר הוא המקור — השלבים נלקחים ממנו ישר, בלי עותק שמתיישן.
 * לא כותב כלום. הערכים של המתכון עצמו נשמרים ב-prepFromFlow.own.
 * מקור: תזרים שמסומן «המתכון לפי התזרים», או תזרים של המתכון כשבמתכון עצמו אין שלבים.
 */
export function overlayRecipePrep(recipe, flow, steps) {
  if (!recipe) return recipe;
  const own = recipe.prepFromFlow?.own || { prepSteps: recipe.prepSteps ?? null, processParams: recipe.processParams ?? null };
  const base = { ...recipe, ...own };
  delete base.prepFromFlow;
  const hasOwn = (own.prepSteps || []).some((t) => String(t || '').trim());
  if (!flow || flow.followRecipePrep || (!flow.pushToRecipePrep && hasOwn)) return base;
  const { prepSteps, params } = buildRecipePrepFromSteps(steps);
  if (!prepSteps.length) return base;
  const kept = { ...(own.processParams || {}) };
  if (flow.pushToRecipePrep) for (const k of FLOW_PARAM_KEYS) delete kept[k];
  const processParams = { ...kept, ...params };
  return {
    ...base,
    prepSteps,
    processParams: Object.values(processParams).some((v) => v != null) ? processParams : null,
    prepFromFlow: { id: flow.id, name: flow.name, always: !!flow.pushToRecipePrep, paramKeys: Object.keys(params), own },
  };
}

/**
 * שלבי תזרים → שלבי הכנה (טקסט) + פרמטרים למתכון.
 * זמן/טמפ׳ של שלב הלישה, המנוחה וההתפחה הולכים לפרמטרים של המתכון; כל השאר נכתב בסוגריים בטקסט.
 */
export function buildRecipePrepFromSteps(steps) {
  const list = (steps || []).filter((s) => String(s?.name || s?.detail || '').trim());
  const params = {};
  const used = list.map(() => new Set());
  const text = (s) => `${s.name || ''} ${s.detail || ''}`;
  const isMix = (s) => (s.processType || inferProcessStepType(text(s))) === 'mix';
  const mixIdx = list.findIndex(isMix);
  // כמה שלבי מיקסר (לאט ואז מהר) — הזמן נשאר ליד כל שלב, אחרת לא ברור לאיזה מהם הוא שייך
  if (mixIdx >= 0 && list.filter(isMix).length === 1) {
    const p = sanitizeStepParams(list[mixIdx]);
    if (p.minutes != null && p.minutes <= 120) { params.mixMinutes = p.minutes; used[mixIdx].add('minutes'); }
    if (p.tempC != null && p.tempC <= 60) { params.doughTempC = p.tempC; used[mixIdx].add('tempC'); }
    if (p.slowMinutes != null) { params.mixSlowMinutes = p.slowMinutes; used[mixIdx].add('slowMinutes'); }
    if (p.fastMinutes != null) { params.mixFastMinutes = p.fastMinutes; used[mixIdx].add('fastMinutes'); }
  }
  const restIdx = list.findIndex((s) => /מנוח|לנוח/.test(text(s)));
  if (restIdx >= 0) {
    const p = sanitizeStepParams(list[restIdx]);
    if (p.minutes != null) { params.restMinutes = p.minutes; used[restIdx].add('minutes'); }
  }
  const proofIdx = list.findIndex((s) => /התפח|להתפיח|תופח/.test(text(s)));
  if (proofIdx >= 0) {
    const p = sanitizeStepParams(list[proofIdx]);
    if (p.minutes != null) { params.proofMinutes = p.minutes; used[proofIdx].add('minutes'); }
    if (p.tempC != null && p.tempC <= 60) { params.proofTempC = p.tempC; used[proofIdx].add('tempC'); }
    if (p.humidityPct != null) { params.proofHumidity = p.humidityPct; used[proofIdx].add('humidityPct'); }
  }
  const prepSteps = list.map((s, i) => {
    const base = stepInstructionText(s);
    const rest = { ...sanitizeStepParams(s), ...sanitizeStepMachine(s) };
    for (const k of used[i]) rest[k] = null;
    const extra = formatStepParams(rest).replace(/(?:[⏱🌡💧🐢⚡]|⚙️)\s?/gu, '').replace(/([\d.]+)%/, 'לחות $1%');
    return extra ? `${base} (${extra})` : base;
  });
  return { prepSteps, params };
}

/* ── כמה מנות באצווה אחת (מכפיל מתכון) ── */

/** מכפיל המתכון לאצווה — 1 כברירת מחדל, בין 0.01 ל-100 */
export function sanitizeRecipeMultiplier(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return 1;
  return Math.min(100, Math.max(0.01, Math.round(n * 1000) / 1000));
}

/** מחשבון יחס: כמה פעמים המתכון לפי כמות של חומר אחד */
export function multiplierFromIngredient(baseQuantity, targetQuantity) {
  const base = Number(baseQuantity);
  const target = Number(targetQuantity);
  if (!(base > 0) || !(target > 0)) return null;
  return sanitizeRecipeMultiplier(target / base);
}

/** סיכום אצווה: מסה כוללת, כמה יחידות חלוקה, ומשקל אחרי אפייה */
export function recipeBatchSummary({ baseKg, multiplier = 1, portionWeightGrams = null, bakeLossPct = null } = {}) {
  const m = sanitizeRecipeMultiplier(multiplier);
  const base = Number(baseKg);
  const totalKg = base > 0 ? roundQty(base * m) : null;
  const unitKg = Number(portionWeightGrams) > 0 ? Number(portionWeightGrams) / 1000 : null;
  const portions = totalKg && unitKg ? Math.round((totalKg / unitKg) * 10) / 10 : null;
  const loss = Number(bakeLossPct);
  const afterBakeKg = totalKg && loss > 0 && loss < 100 ? roundQty(totalKg * (1 - loss / 100)) : null;
  return { multiplier: m, totalKg, unitKg, portions, afterBakeKg, bakeLossPct: loss > 0 ? loss : null };
}

/* ── חומר מתזרים אחר במקום חומר מהמתכון (תפוחים מבושלים במקום תפוחים) ── */

const pullName = (text) => String(text || '').replace(/["״׳'`]/g, '').replace(/[-–/(),]/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();

/**
 * איזה חומר מהמתכון מגיע מהתזרים הזה: אותו שם, השם שלו בתוך שם התזרים («תפוחים» ב«תפוחים מבושלים»),
 * או החומר היחיד שהתזרים עשוי ממנו. null = לא ברור, שואלים.
 */
export function suggestPullTarget(sourceFlow, materials) {
  const name = pullName(sourceFlow?.name);
  if (!name) return null;
  const rows = (materials || []).filter((m) => m.kind === 'recipe' && !(Number(m.pullFlowId) > 0) && pullName(m.name));
  const same = rows.find((m) => pullName(m.name) === name);
  if (same) return same;
  const words = new Set(name.split(' '));
  const inside = rows.filter((m) => pullName(m.name).split(' ').every((w) => words.has(w)))
    .sort((a, b) => pullName(b.name).length - pullName(a.name).length)[0];
  if (inside) return inside;
  const madeOf = sourceFlow.materials || [];
  return madeOf.length === 1 ? rows.find((m) => pullName(m.name) === pullName(madeOf[0].name)) || null : null;
}

/** חומרים שרשומים בתזרים פעמיים: פעם מהמתכון (יורד מהמלאי) ופעם כמשיכה מתזרים אחר. */
export function findPullDoubles(flow, flows) {
  const materials = flow?.materials || [];
  const out = [];
  for (const row of materials) {
    if (row.kind !== 'process' || row.asExtra) continue;
    const source = resolveNamedRow(flows, row.sourceFlowId, row.sourceFlowName || row.name);
    if (!source) continue;
    const target = materials.find((m) => m.kind === 'recipe' && Number(m.pullFlowId) === Number(source.id)) || suggestPullTarget(source, materials);
    if (target) out.push({ rowId: String(row.id), sourceFlowId: Number(source.id), sourceName: source.name, targetId: String(target.id), targetName: target.name });
  }
  return out;
}
