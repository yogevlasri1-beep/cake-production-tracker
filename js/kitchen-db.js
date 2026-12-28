import { resolvePortionRefs } from './portion-resolve.js?v=820';
import { db, ValidationError, sanitizeRawMaterialsCostSource, pickDbTables, isWasteProductionEntry, getStepPortionBatches, getRunPortionLogs, lookupRecord, idsEqual, idKey, mapGetById } from './db.js?v=820';
import {
  sanitizeName, sanitizeProductId, sanitizeMoney, sanitizeQuantity, sanitizeRecipeQuantity,
  sanitizePortionSize, sanitizePortionCount,
} from './validators.js?v=820';
import { costPerEntryUnit, recipeCostChangeMode, withPriceHistory } from './product-price-history.js?v=820';
import { weekStartISO, addDaysISO, todayISO, localDateTimeISO, roundDecimal, formatDecimal, productRecordUsesKg } from './utils.js?v=820';
import { logAuditEvent } from './audit.js?v=820';
import { markMetaDeleted } from './sync/id-map.js?v=820';
import { syncProductsPackagingForMaterial } from './product-packaging.js?v=820';
import {
  assignOrphanRecipesToCategories,
  dedupeLayoutRecipes,
} from './sync/recipe-catalog-repair.js?v=820';

const DEFAULT_RECIPE_YIELD = 1;

export const RECIPE_WEIGHT_UNITS = [
  { id: 'kg', label: 'ק"ג' },
  { id: 'g', label: 'גרם' },
  { id: 'l', label: 'ליטר' },
];

function roundQty(n) {
  return roundDecimal(n);
}

export function formatRecipeQuantity(qty) {
  return formatDecimal(qty);
}

/** משקל רכיב בק״ג (ליטר נספר כק״ג, כמו בשאר חישובי המתכון) */
export function recipeIngredientKg(ing) {
  const q = Number(ing?.scaledQuantity ?? ing?.quantity) || 0;
  const kind = ing?.unitKind || normalizeRecipeUnitKind(ing?.unit);
  return kind === 'g' ? q / 1000 : q;
}

function bakerKey(name) {
  return String(name || '').trim().replace(/\s+/g, ' ').toLocaleLowerCase('he');
}

/**
 * אחוזי אופה: סך הקמח = 100%, כל רכיב ביחס אליו.
 * @returns {Map<string, number>|null} לפי שם (מנורמל), או null כשאין קמח במתכון
 */
export function computeBakerPercents(ingredients = []) {
  const flourKg = (ingredients || [])
    .filter((ing) => /קמח/.test(String(ing?.name || '')))
    .reduce((s, ing) => s + recipeIngredientKg(ing), 0);
  if (!(flourKg > 0)) return null;
  const out = new Map();
  for (const ing of ingredients || []) {
    const key = bakerKey(ing?.name);
    if (!key) continue;
    out.set(key, (out.get(key) || 0) + (recipeIngredientKg(ing) / flourKg) * 100);
  }
  return out;
}

/** פרמטרים של תהליך — מספרים בלבד, נשמרים על המתכון */
export const RECIPE_PROCESS_FIELDS = [
  { key: 'mixMinutes', label: 'זמן לישה', unit: 'דק׳', max: 120 },
  { key: 'mixSlowMinutes', label: 'מיקסר איטי', unit: 'דק׳', max: 120 },
  { key: 'mixFastMinutes', label: 'מיקסר מהיר', unit: 'דק׳', max: 120 },
  { key: 'doughTempC', label: 'טמפ׳ בצק רצויה', unit: '°', max: 60 },
  { key: 'restMinutes', label: 'מנוחה', unit: 'דק׳', max: 2880 },
  { key: 'proofMinutes', label: 'התפחה', unit: 'דק׳', max: 2880 },
  { key: 'proofTempC', label: 'טמפ׳ התפחה', unit: '°', max: 60 },
  { key: 'proofHumidity', label: 'לחות התפחה', unit: '%', max: 100 },
  { key: 'bakeLossPct', label: 'איבוד באפייה', unit: '%', max: 60 },
];

/** פי כמה להכפיל את המתכון לפי כמות הקמח שיש (ק״ג) */
export function scaleFactorFromFlour(ingredients, flourKg) {
  const have = Number(String(flourKg ?? '').replace(',', '.'));
  if (!(have > 0)) return null;
  const inRecipe = (ingredients || [])
    .filter((ing) => /קמח/.test(String(ing?.name || '')))
    .reduce((s, ing) => s + recipeIngredientKg(ing), 0);
  return inRecipe > 0 ? have / inRecipe : null;
}

/** משקל אחרי אפייה (ק״ג) לפי אחוז האיבוד */
export function weightAfterBakeKg(totalKg, lossPct) {
  const t = Number(totalKg);
  const l = Number(lossPct);
  if (!(t > 0) || !(l > 0) || l >= 100) return null;
  return Math.round(t * (1 - l / 100) * 100) / 100;
}

/**
 * דף ליקוט: { recipeId: מנות } → רשומות לחישוב שימוש חומרי הגלם הקיים (מנות × מתכון)
 */
export function pickListRecords(counts = {}, recipes = []) {
  const byId = new Map((recipes || []).map((r) => [Number(r.id), r]));
  return Object.entries(counts || {})
    .map(([id, n]) => ({ id: Number(id), n: Number(n) }))
    .filter(({ id, n }) => id && n > 0 && byId.has(id))
    .map(({ id, n }) => ({ name: byId.get(id).name, count: n, sourceRecipeId: id, presetId: null, sourceRawMaterialId: null, weight: null, date: '' }));
}

export function sanitizeProcessParams(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const out = {};
  for (const f of RECIPE_PROCESS_FIELDS) {
    const v = raw[f.key];
    if (v === '' || v == null) continue;
    const n = Number(String(v).replace(',', '.'));
    if (!Number.isFinite(n) || n < 0 || n > f.max) continue;
    out[f.key] = Math.round(n * 10) / 10;
  }
  return Object.keys(out).length ? out : null;
}

/** שלבי הכנה: מערך טקסטים (או טקסט עם שורה לכל שלב) → עד 40 שלבים, 300 תווים כל אחד */
export function sanitizePrepSteps(raw) {
  const list = Array.isArray(raw) ? raw : String(raw || '').split(/\r?\n/);
  const out = list
    .map((x) => String(x ?? '').replace(/^\s*\d+[.)]\s*/, '').replace(/\s+/g, ' ').trim().slice(0, 300))
    .filter(Boolean)
    .slice(0, 40);
  return out.length ? out : null;
}

/** צ'יפים להצגה: [{ label, value }] */
export function formatProcessParams(params) {
  const p = sanitizeProcessParams(params);
  if (!p) return [];
  const minutes = (m) => (m >= 60 && m % 30 === 0 ? `${m / 60} שע׳` : `${m} דק׳`);
  return RECIPE_PROCESS_FIELDS.filter((f) => p[f.key] != null).map((f) => ({
    key: f.key,
    label: f.label,
    value: f.unit === 'דק׳' ? minutes(p[f.key]) : `${p[f.key]}${f.unit}`,
  }));
}

/**
 * טמפ׳ מים לבצק: טמפ׳ רצויה × מספר הגורמים − קמח − חדר − חיכוך (− מחמצת אם יש).
 * @returns {number|null}
 */
export function computeWaterTemp({ doughTempC, flourC, roomC, frictionC = 0, prefermentC = null }) {
  const raw = [doughTempC, flourC, roomC];
  if (raw.some((v) => v == null || String(v).trim() === '')) return null;
  const nums = raw.map(Number);
  if (nums.some((n) => !Number.isFinite(n))) return null;
  const hasPre = prefermentC !== null && prefermentC !== '' && Number.isFinite(Number(prefermentC));
  const factor = hasPre ? 4 : 3;
  const w = nums[0] * factor - nums[1] - nums[2] - (Number(frictionC) || 0) - (hasPre ? Number(prefermentC) : 0);
  return Math.round(w * 10) / 10;
}

/**
 * כשהמים צריכים להיות קרים מהברז — כמה קרח להחליף: קרח = מים × (ברז − רצוי) / (ברז + 80)
 * @returns {{ iceKg:number, waterKg:number }|null}
 */
export function computeIceSplit({ totalWaterKg, waterC, tapC }) {
  const total = Number(totalWaterKg);
  const target = Number(waterC);
  const tap = Number(tapC);
  if (!(total > 0) || !Number.isFinite(target) || !Number.isFinite(tap) || target >= tap) return null;
  const ice = Math.min(total, (total * (tap - Math.max(target, 0))) / (tap + 80));
  const r = (x) => Math.round(x * 100) / 100;
  return { iceKg: r(ice), waterKg: r(total - ice) };
}

/** סך המים והקרח במתכון בק״ג */
export function recipeWaterKg(ingredients = []) {
  return (ingredients || [])
    .filter((ing) => /^(מים|קרח)/.test(String(ing?.name || '').trim()))
    .reduce((s, ing) => s + recipeIngredientKg(ing), 0);
}

/** קישור שפותח מתכון באפליקציה (לפי מזהה הענן, זהה בכל המכשירים) */
export function recipeAppUrl(syncId) {
  return `https://yogevcakee.vercel.app/?recipe=${encodeURIComponent(syncId)}`;
}

/** תצוגת אחוז אופה: מתחת ל-10 עם ספרה אחרי הנקודה */
export function formatBakerPercent(pct) {
  if (pct == null || !Number.isFinite(pct)) return '';
  const v = pct < 10 ? Math.round(pct * 10) / 10 : Math.round(pct);
  return `${v}%`;
}

export function bakerPercentFor(map, name) {
  return map ? map.get(bakerKey(name)) ?? null : null;
}

// גרם: גרם/גרמים/גר/גר'/ג/ג' + g/gr/gram(s). מ"ל נספר כגרם (כמו שליטר נספר כק"ג).
const RECIPE_UNIT_G_RE = /^(g|gr|grs?|grams?|גר(ם|מים)?|גר['׳]|ג['׳]?|מ["״']?ל|ml|מיליליטר|מיליליטרים)\.?$/;

export function normalizeRecipeUnitKind(unit) {
  const u = String(unit || '').trim().toLowerCase();
  if (RECIPE_UNIT_G_RE.test(u)) return 'g';
  if (u === 'l' || u.includes('ליטר') || u === "ל'" || u === 'ל׳') return 'l';
  if (u === 'kg' || u.includes('ק') || u.includes('קג')) return 'kg';
  return 'kg';
}

export function formatRecipeUnitKind(kind) {
  if (kind === 'g') return 'גרם';
  if (kind === 'l') return 'ליטר';
  return 'ק"ג';
}

export const IMPORT_WORD_GROUP = 'ייבוא Word';
export const IMPORT_WORD_SUB = 'ללא סיווג';
export const IMPORT_MATERIALS_CAT = 'ייבוא ממתכונים';
export const RECIPE_SORT_GROUP_DEFAULT = 'סידור';
export const DEFAULT_RECIPE_TYPES = ['מילית', 'בצק', 'קרם', 'רטבים', 'תוספת', 'אחר'];

export const RECIPE_OVEN_TYPES = {
  large: 'תנור גדול',
  small: 'תנור קטן',
};

export function getRecipeOvenLabel(type) {
  if (!type) return 'ללא סוג תנור';
  return RECIPE_OVEN_TYPES[type] || type;
}

function sanitizeBakeParamTemp(raw) {
  return raw != null && raw !== ''
    ? sanitizeQuantity(raw, { min: 1, max: 500 })
    : null;
}

function sanitizeBakeParamMinutes(raw) {
  return raw != null && raw !== ''
    ? sanitizeQuantity(raw, { allowZero: true, max: 10_000 })
    : null;
}

function sanitizeBakeParamSeconds(raw) {
  return raw != null && raw !== ''
    ? sanitizeQuantity(raw, { allowZero: true, max: 86_400 })
    : null;
}

function readOvenBakeParams(raw, prefix, useLegacyFallback = false) {
  const pick = (field, legacyField) => {
    const dualKey = `${prefix}${field}`;
    if (raw[dualKey] != null && raw[dualKey] !== '') return raw[dualKey];
    if (useLegacyFallback && legacyField && raw[legacyField] != null && raw[legacyField] !== '') {
      return raw[legacyField];
    }
    return null;
  };
  return {
    bakeTempC: sanitizeBakeParamTemp(pick('BakeTempC', 'bakeTempC')),
    bakeTimeMinutes: sanitizeBakeParamMinutes(pick('BakeTimeMinutes', 'bakeTimeMinutes')),
    bakeSteamSeconds: sanitizeBakeParamSeconds(pick('BakeSteamSeconds', 'bakeSteamSeconds')),
    bakeDryMinutes: sanitizeBakeParamMinutes(pick('BakeDryMinutes', 'bakeDryMinutes')),
  };
}

function profileHasDualOvenFields(raw) {
  if (!raw) return false;
  return raw.ovenLargeEnabled != null
    || raw.ovenSmallEnabled != null
    || raw.largeBakeTempC != null
    || raw.smallBakeTempC != null
    || raw.largeBakeTimeMinutes != null
    || raw.smallBakeTimeMinutes != null;
}

/** Normalize profile storage: optional large + small ovens with separate params. */
export function normalizeBakingProfileFields(raw) {
  const name = sanitizeName(raw.name, 60);
  if (!name) throw new ValidationError('שם פרופיל לא תקין');

  let ovenLargeEnabled;
  let ovenSmallEnabled;
  let legacyFallbackLarge = false;
  let legacyFallbackSmall = false;

  if (profileHasDualOvenFields(raw)) {
    ovenLargeEnabled = !!raw.ovenLargeEnabled;
    ovenSmallEnabled = !!raw.ovenSmallEnabled;
  } else {
    // Migrate legacy single-oven profile
    if (raw.bakeOvenType === 'small') {
      ovenLargeEnabled = false;
      ovenSmallEnabled = true;
      legacyFallbackSmall = true;
    } else {
      ovenLargeEnabled = true;
      ovenSmallEnabled = false;
      legacyFallbackLarge = true;
    }
  }

  if (!ovenLargeEnabled && !ovenSmallEnabled) {
    throw new ValidationError('יש לבחור לפחות תנור אחד (גדול או קטן)');
  }

  const large = ovenLargeEnabled
    ? readOvenBakeParams(raw, 'large', legacyFallbackLarge)
    : { bakeTempC: null, bakeTimeMinutes: null, bakeSteamSeconds: null, bakeDryMinutes: null };
  const small = ovenSmallEnabled
    ? readOvenBakeParams(raw, 'small', legacyFallbackSmall)
    : { bakeTempC: null, bakeTimeMinutes: null, bakeSteamSeconds: null, bakeDryMinutes: null };

  // Legacy flat fields for older UI paths — prefer large when both enabled
  const primary = ovenLargeEnabled ? { ovenType: 'large', ...large } : { ovenType: 'small', ...small };

  return {
    name,
    notes: String(raw.notes || '').trim().slice(0, 500),
    ovenLargeEnabled,
    ovenSmallEnabled,
    largeBakeTempC: large.bakeTempC,
    largeBakeTimeMinutes: large.bakeTimeMinutes,
    largeBakeSteamSeconds: large.bakeSteamSeconds,
    largeBakeDryMinutes: large.bakeDryMinutes,
    smallBakeTempC: small.bakeTempC,
    smallBakeTimeMinutes: small.bakeTimeMinutes,
    smallBakeSteamSeconds: small.bakeSteamSeconds,
    smallBakeDryMinutes: small.bakeDryMinutes,
    bakeOvenType: primary.ovenType,
    bakeTempC: primary.bakeTempC,
    bakeTimeMinutes: primary.bakeTimeMinutes,
    bakeSteamSeconds: primary.bakeSteamSeconds,
    bakeDryMinutes: primary.bakeDryMinutes,
  };
}

/** Hydrate a stored profile (incl. legacy) into dual-oven shape without writing. */
export function ensureDualOvenProfile(profile) {
  if (!profile) return null;
  try {
    const normalized = normalizeBakingProfileFields(profile);
    return { ...profile, ...normalized };
  } catch {
    return {
      ...profile,
      ovenLargeEnabled: true,
      ovenSmallEnabled: false,
      largeBakeTempC: profile.bakeTempC ?? null,
      largeBakeTimeMinutes: profile.bakeTimeMinutes ?? null,
      largeBakeSteamSeconds: profile.bakeSteamSeconds ?? null,
      largeBakeDryMinutes: profile.bakeDryMinutes ?? null,
      smallBakeTempC: null,
      smallBakeTimeMinutes: null,
      smallBakeSteamSeconds: null,
      smallBakeDryMinutes: null,
    };
  }
}

export function getEnabledBakingOvens(profile) {
  const p = ensureDualOvenProfile(profile);
  if (!p) return [];
  const ovens = [];
  if (p.ovenLargeEnabled) {
    ovens.push({
      ovenType: 'large',
      label: RECIPE_OVEN_TYPES.large,
      bakeTempC: p.largeBakeTempC,
      bakeTimeMinutes: p.largeBakeTimeMinutes,
      bakeSteamSeconds: p.largeBakeSteamSeconds,
      bakeDryMinutes: p.largeBakeDryMinutes,
    });
  }
  if (p.ovenSmallEnabled) {
    ovens.push({
      ovenType: 'small',
      label: RECIPE_OVEN_TYPES.small,
      bakeTempC: p.smallBakeTempC,
      bakeTimeMinutes: p.smallBakeTimeMinutes,
      bakeSteamSeconds: p.smallBakeSteamSeconds,
      bakeDryMinutes: p.smallBakeDryMinutes,
    });
  }
  return ovens;
}

export function formatOvenBakeParamsLine(oven) {
  if (!oven) return '';
  const parts = [];
  if (oven.bakeTempC) parts.push(`${oven.bakeTempC}°C`);
  if (oven.bakeTimeMinutes != null && oven.bakeTimeMinutes !== '') {
    parts.push(`${oven.bakeTimeMinutes} דק׳`);
  }
  if (oven.bakeSteamSeconds != null && oven.bakeSteamSeconds !== '') {
    parts.push(`קיטור ${oven.bakeSteamSeconds} שנ׳`);
  }
  if (oven.bakeDryMinutes != null && oven.bakeDryMinutes !== '') {
    parts.push(`יבוש ${oven.bakeDryMinutes} דק׳`);
  }
  return parts.join(' · ') || 'ללא פרטים';
}

export function formatBakingProfileOvensSummary(profile) {
  const ovens = getEnabledBakingOvens(profile);
  if (!ovens.length) return 'ללא תנור';
  return ovens.map((o) => `${o.label}: ${formatOvenBakeParamsLine(o)}`).join(' · ');
}

export function formatRecipeBakingParamsLine(recipe, profileOrMap) {
  const baking = resolveRecipeBaking(recipe, profileOrMap);
  if (!baking.hasBaking) return '';
  if (baking.ovens?.length) {
    return baking.ovens.map((o) => `${o.label}: ${formatOvenBakeParamsLine(o)}`).join(' · ');
  }
  return formatOvenBakeParamsLine(baking) || 'ללא פרטים';
}

export function resolveRecipeBaking(recipe, profileOrMap) {
  if (!recipe) return normalizeRecipeBakingFields({ hasBaking: false, bakingProfileId: null });

  let profile = null;
  if (profileOrMap) {
    if (profileOrMap instanceof Map) {
      profile = recipe.bakingProfileId ? profileOrMap.get(Number(recipe.bakingProfileId)) : null;
    } else {
      profile = profileOrMap;
    }
  }

  if (profile) {
    const hydrated = ensureDualOvenProfile(profile);
    const ovens = getEnabledBakingOvens(hydrated);
    const primary = ovens[0] || {};
    return {
      hasBaking: true,
      bakingProfileId: Number(recipe.bakingProfileId) || null,
      profileName: hydrated.name,
      bakeOvenType: primary.ovenType ?? hydrated.bakeOvenType ?? null,
      bakeTempC: primary.bakeTempC ?? null,
      bakeTimeMinutes: primary.bakeTimeMinutes ?? null,
      bakeSteamSeconds: primary.bakeSteamSeconds ?? null,
      bakeDryMinutes: primary.bakeDryMinutes ?? null,
      profileNotes: hydrated.notes || '',
      ovens,
      ovenLargeEnabled: !!hydrated.ovenLargeEnabled,
      ovenSmallEnabled: !!hydrated.ovenSmallEnabled,
    };
  }

  return {
    ...normalizeRecipeBakingFields(recipe),
    bakingProfileId: recipe.bakingProfileId ? Number(recipe.bakingProfileId) : null,
    ovens: [],
  };
}

export const BAKING_SCOPE_GROUP = 'group';
export const BAKING_SCOPE_CATEGORY = 'category';

export async function getBakingProfiles() {
  const rows = await db.bakingProfiles.toArray();
  rows.sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.id - b.id);
  return rows.map((p) => ensureDualOvenProfile(p));
}

export async function getBakingProfile(id) {
  const pid = sanitizeProductId(id);
  if (!pid) return null;
  const row = await db.bakingProfiles.get(pid);
  return row ? ensureDualOvenProfile(row) : null;
}

export async function addBakingProfile(fields) {
  const data = normalizeBakingProfileFields(fields);
  const existing = await getBakingProfiles();
  if (existing.some((p) => p.name === data.name)) throw new ValidationError('פרופיל בשם זה כבר קיים');
  const maxOrder = existing.reduce((m, p) => Math.max(m, p.sortOrder ?? 0), 0);
  return db.bakingProfiles.add({ ...data, sortOrder: maxOrder + 1 });
}

export async function updateBakingProfile(id, patch) {
  const pid = sanitizeProductId(id);
  if (!pid) throw new ValidationError('פרופיל לא תקין');
  const current = await db.bakingProfiles.get(pid);
  if (!current) throw new ValidationError('פרופיל לא נמצא');
  const merged = normalizeBakingProfileFields({ ...current, ...patch });
  if (merged.name !== current.name) {
    const existing = await getBakingProfiles();
    if (existing.some((p) => p.id !== pid && p.name === merged.name)) {
      throw new ValidationError('פרופיל בשם זה כבר קיים');
    }
  }
  await db.bakingProfiles.update(pid, merged);
}

export async function deleteBakingProfile(id) {
  const pid = sanitizeProductId(id);
  if (!pid) return;
  await db.transaction('rw', ...pickDbTables('bakingProfiles', 'bakingProfileProducts', 'bakingProfileScopes', 'recipes'), async () => {
    await db.bakingProfileProducts.where('bakingProfileId').equals(pid).delete();
    await db.bakingProfileScopes.where('bakingProfileId').equals(pid).delete();
    const recipes = await db.recipes.filter((r) => Number(r.bakingProfileId) === pid).toArray();
    for (const recipe of recipes) {
      await db.recipes.update(recipe.id, normalizeRecipeBakingFields({ hasBaking: false }));
    }
    await db.bakingProfiles.delete(pid);
  });
}

export async function setBakingProfileOrder(orderedIds) {
  await db.transaction('rw', ...pickDbTables('bakingProfiles'), async () => {
    for (let i = 0; i < orderedIds.length; i++) {
      await db.bakingProfiles.update(Number(orderedIds[i]), { sortOrder: i + 1 });
    }
  });
}

export async function countRecipesUsingBakingProfile(profileId) {
  const pid = sanitizeProductId(profileId);
  if (!pid) return 0;
  const recipes = await db.recipes.toArray();
  return recipes.filter((r) => Number(r.bakingProfileId) === pid).length;
}

export async function countProductsUsingBakingProfile(profileId) {
  const pid = sanitizeProductId(profileId);
  if (!pid) return 0;
  const { countByProfileId } = await buildProductBakingIndex();
  return countByProfileId.get(pid) || 0;
}

/** Resolve baking for all active products in one pass (product → category → group). */
export async function buildProductBakingIndex() {
  const [products, profiles, productLinks, scopes, categories, groups] = await Promise.all([
    db.products.toArray(),
    db.bakingProfiles.toArray(),
    db.bakingProfileProducts.toArray(),
    db.bakingProfileScopes.toArray(),
    db.categories.toArray(),
    db.categoryGroups.toArray(),
  ]);
  const profileMap = new Map(profiles.map((p) => {
    const hydrated = ensureDualOvenProfile(p);
    return [Number(hydrated.id), hydrated];
  }));
  const directByProduct = new Map();
  for (const link of productLinks) {
    directByProduct.set(Number(link.productId), link);
  }
  const catById = new Map(categories.map((c) => [Number(c.id), c]));
  const groupById = new Map(groups.map((g) => [Number(g.id), g]));

  const byProductId = new Map();
  const byCategoryId = new Map();
  const byGroupId = new Map();
  const countByProfileId = new Map();

  for (const scope of scopes) {
    const profile = profileMap.get(Number(scope.bakingProfileId));
    if (!profile) continue;
    if (scope.scopeType === BAKING_SCOPE_CATEGORY) {
      const category = catById.get(Number(scope.scopeId));
      byCategoryId.set(Number(scope.scopeId), {
        profile,
        source: 'category',
        scopeType: BAKING_SCOPE_CATEGORY,
        scopeId: Number(scope.scopeId),
        scopeName: category?.name || null,
      });
    } else if (scope.scopeType === BAKING_SCOPE_GROUP) {
      const group = groupById.get(Number(scope.scopeId));
      byGroupId.set(Number(scope.scopeId), {
        profile,
        source: 'group',
        scopeType: BAKING_SCOPE_GROUP,
        scopeId: Number(scope.scopeId),
        scopeName: group?.name || null,
      });
    }
  }

  for (const product of products) {
    if (product.active === false) continue;
    let resolved = null;

    const direct = directByProduct.get(Number(product.id));
    if (direct) {
      const profile = profileMap.get(Number(direct.bakingProfileId));
      if (profile) {
        resolved = {
          profile,
          source: 'product',
          scopeType: null,
          scopeId: null,
          scopeName: null,
        };
      }
    }

    if (!resolved) {
      const catResolved = byCategoryId.get(Number(product.categoryId));
      if (catResolved) resolved = { ...catResolved };
    }

    if (!resolved) {
      const category = catById.get(Number(product.categoryId));
      if (category?.groupId) {
        const groupResolved = byGroupId.get(Number(category.groupId));
        if (groupResolved) resolved = { ...groupResolved };
      }
    }

    if (!resolved) continue;
    byProductId.set(Number(product.id), { product, ...resolved });
    const pid = Number(resolved.profile.id);
    countByProfileId.set(pid, (countByProfileId.get(pid) || 0) + 1);
  }

  return { byProductId, byCategoryId, byGroupId, countByProfileId, profileMap };
}

export async function getBakingProfileScopes(profileId) {
  const pid = sanitizeProductId(profileId);
  if (!pid) return { groups: [], categories: [] };
  const scopes = await db.bakingProfileScopes.where('bakingProfileId').equals(pid).toArray();
  scopes.sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.id - b.id);
  const groups = [];
  const categories = [];
  for (const scope of scopes) {
    if (scope.scopeType === BAKING_SCOPE_GROUP) {
      const group = await db.categoryGroups.get(Number(scope.scopeId));
      if (group) groups.push({ ...scope, group });
    } else if (scope.scopeType === BAKING_SCOPE_CATEGORY) {
      const category = await db.categories.get(Number(scope.scopeId));
      if (category) categories.push({ ...scope, category });
    }
  }
  return { groups, categories };
}

export async function linkBakingProfileScope(profileId, scopeType, scopeId) {
  const pid = sanitizeProductId(profileId);
  const sid = sanitizeProductId(scopeId);
  if (!pid || !sid) throw new ValidationError('שיוך לא תקין');
  if (scopeType !== BAKING_SCOPE_GROUP && scopeType !== BAKING_SCOPE_CATEGORY) {
    throw new ValidationError('סוג טווח לא תקין');
  }
  const profile = await db.bakingProfiles.get(pid);
  if (!profile) throw new ValidationError('פרופיל לא נמצא');
  if (scopeType === BAKING_SCOPE_GROUP) {
    const group = await db.categoryGroups.get(sid);
    if (!group) throw new ValidationError('קבוצה לא נמצאה');
  } else {
    const category = await db.categories.get(sid);
    if (!category) throw new ValidationError('קטגוריה לא נמצאה');
  }
  const existing = await db.bakingProfileScopes
    .where('[bakingProfileId+scopeType+scopeId]')
    .equals([pid, scopeType, sid])
    .first();
  if (existing) return existing.id;
  await db.bakingProfileScopes.where('[scopeType+scopeId]').equals([scopeType, sid]).delete();
  const all = await db.bakingProfileScopes.where('bakingProfileId').equals(pid).toArray();
  const maxOrder = all.reduce((m, row) => Math.max(m, row.sortOrder ?? 0), 0);
  return db.bakingProfileScopes.add({
    bakingProfileId: pid,
    scopeType,
    scopeId: sid,
    sortOrder: maxOrder + 1,
  });
}

export async function unlinkBakingProfileScope(profileId, scopeType, scopeId) {
  const pid = sanitizeProductId(profileId);
  const sid = sanitizeProductId(scopeId);
  if (!pid || !sid) return;
  await db.bakingProfileScopes
    .where('[bakingProfileId+scopeType+scopeId]')
    .equals([pid, scopeType, sid])
    .delete();
}

/** שיוך שמצביע על פרופיל אפייה שנמחק (או מזהה שלא תורגם) — מדלגים, לא קורסים. */
async function bakingProfileOfLink(link) {
  const pid = sanitizeProductId(link?.bakingProfileId);
  return pid ? db.bakingProfiles.get(pid) : null;
}

export async function resolveBakingProfileForProduct(productId) {
  const pid = sanitizeProductId(productId);
  if (!pid) return null;

  const directLink = await db.bakingProfileProducts.where('productId').equals(pid).first();
  if (directLink) {
    const profile = await bakingProfileOfLink(directLink);
    if (profile) {
      return {
        profile,
        source: 'product',
        scopeType: null,
        scopeId: null,
        scopeName: null,
        link: directLink,
      };
    }
  }

  const product = await db.products.get(pid);
  if (!product) return null;

  const catScope = await db.bakingProfileScopes
    .where('[scopeType+scopeId]')
    .equals([BAKING_SCOPE_CATEGORY, product.categoryId])
    .first();
  if (catScope) {
    const profile = await bakingProfileOfLink(catScope);
    const category = await db.categories.get(product.categoryId);
    if (profile) {
      return {
        profile,
        source: 'category',
        scopeType: BAKING_SCOPE_CATEGORY,
        scopeId: product.categoryId,
        scopeName: category?.name || null,
        link: null,
      };
    }
  }

  const category = await db.categories.get(product.categoryId);
  if (category?.groupId) {
    const groupScope = await db.bakingProfileScopes
      .where('[scopeType+scopeId]')
      .equals([BAKING_SCOPE_GROUP, category.groupId])
      .first();
    if (groupScope) {
      const profile = await bakingProfileOfLink(groupScope);
      const group = await db.categoryGroups.get(category.groupId);
      if (profile) {
        return {
          profile,
          source: 'group',
          scopeType: BAKING_SCOPE_GROUP,
          scopeId: category.groupId,
          scopeName: group?.name || null,
          link: null,
        };
      }
    }
  }

  return null;
}

export async function getProductsForBakingProfile(profileId) {
  const pid = sanitizeProductId(profileId);
  if (!pid) return [];
  const links = await db.bakingProfileProducts.where('bakingProfileId').equals(pid).toArray();
  links.sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.id - b.id);
  const products = [];
  for (const link of links) {
    const product = await db.products.get(Number(link.productId));
    if (product) products.push({ ...product, linkId: link.id });
  }
  return products;
}

export async function getRecipesForBakingProfile(profileId) {
  const pid = sanitizeProductId(profileId);
  if (!pid) return [];
  const recipes = await db.recipes.filter((r) => Number(r.bakingProfileId) === pid).toArray();
  return recipes.sort((a, b) => a.name.localeCompare(b.name, 'he'));
}

export async function linkProductToBakingProfile(profileId, productId) {
  const pid = sanitizeProductId(profileId);
  const prodId = sanitizeProductId(productId);
  if (!pid || !prodId) throw new ValidationError('שיוך לא תקין');
  const profile = await db.bakingProfiles.get(pid);
  if (!profile) throw new ValidationError('פרופיל לא נמצא');
  const product = await db.products.get(prodId);
  if (!product) throw new ValidationError('מוצר לא נמצא');
  const existing = await db.bakingProfileProducts
    .where('[bakingProfileId+productId]')
    .equals([pid, prodId])
    .first();
  if (existing) return existing.id;
  await db.bakingProfileProducts.where('productId').equals(prodId).delete();
  const all = await db.bakingProfileProducts.where('bakingProfileId').equals(pid).toArray();
  const maxOrder = all.reduce((m, row) => Math.max(m, row.sortOrder ?? 0), 0);
  return db.bakingProfileProducts.add({
    bakingProfileId: pid,
    productId: prodId,
    sortOrder: maxOrder + 1,
  });
}

export async function unlinkProductFromBakingProfile(profileId, productId) {
  const pid = sanitizeProductId(profileId);
  const prodId = sanitizeProductId(productId);
  if (!pid || !prodId) return;
  await db.bakingProfileProducts.where('[bakingProfileId+productId]').equals([pid, prodId]).delete();
}

export async function linkRecipeToBakingProfile(profileId, recipeId) {
  const pid = sanitizeProductId(profileId);
  const rid = sanitizeProductId(recipeId);
  if (!pid || !rid) throw new ValidationError('שיוך לא תקין');
  const profile = await db.bakingProfiles.get(pid);
  if (!profile) throw new ValidationError('פרופיל לא נמצא');
  const recipe = await db.recipes.get(rid);
  if (!recipe) throw new ValidationError('מתכון לא נמצא');
  await db.recipes.update(rid, normalizeRecipeBakingFields({ hasBaking: true, bakingProfileId: pid }));
}

export async function unlinkRecipeFromBakingProfile(recipeId) {
  const rid = sanitizeProductId(recipeId);
  if (!rid) return;
  await db.recipes.update(rid, normalizeRecipeBakingFields({ hasBaking: false }));
}

function normalizeBakeOvenType(raw) {
  if (raw == null || raw === '') return null;
  const t = String(raw).trim();
  if (t === 'large' || t === 'small') return t;
  return sanitizeName(t, 40) || null;
}

export function normalizeRecipeBakingFields(raw) {
  const profileId = raw.bakingProfileId != null && raw.bakingProfileId !== ''
    ? sanitizeProductId(raw.bakingProfileId)
    : null;
  const hasBaking = !!raw.hasBaking || !!profileId;
  if (!hasBaking) {
    return {
      hasBaking: false,
      bakingProfileId: null,
      bakeTempC: null,
      bakeTimeMinutes: null,
      bakeSteamSeconds: null,
      bakeDryMinutes: null,
      bakeOvenType: null,
    };
  }
  if (profileId) {
    return {
      hasBaking: true,
      bakingProfileId: profileId,
      bakeTempC: null,
      bakeTimeMinutes: null,
      bakeSteamSeconds: null,
      bakeDryMinutes: null,
      bakeOvenType: null,
    };
  }
  const oven = normalizeBakeOvenType(raw.bakeOvenType);
  const temp = raw.bakeTempC != null && raw.bakeTempC !== ''
    ? sanitizeQuantity(raw.bakeTempC, { min: 1, max: 500 })
    : null;
  const bakeMin = raw.bakeTimeMinutes != null && raw.bakeTimeMinutes !== ''
    ? sanitizeQuantity(raw.bakeTimeMinutes, { allowZero: true, max: 10_000 })
    : null;
  const steamSec = raw.bakeSteamSeconds != null && raw.bakeSteamSeconds !== ''
    ? sanitizeQuantity(raw.bakeSteamSeconds, { allowZero: true, max: 86_400 })
    : null;
  const dryMin = raw.bakeDryMinutes != null && raw.bakeDryMinutes !== ''
    ? sanitizeQuantity(raw.bakeDryMinutes, { allowZero: true, max: 10_000 })
    : null;
  return {
    hasBaking: true,
    bakingProfileId: null,
    bakeTempC: temp,
    bakeTimeMinutes: bakeMin,
    bakeSteamSeconds: steamSec,
    bakeDryMinutes: dryMin,
    bakeOvenType: oven,
  };
}

/* ── קטגוריות כלליות (קבוצות) ── */

export async function getRecipeGroups() {
  const rows = await db.recipeGroups.toArray();
  rows.sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.id - b.id);
  return rows;
}

export async function addRecipeGroup({ name, linkedCategoryGroupId }) {
  const trimmed = sanitizeName(name, 40);
  if (!trimmed) throw new ValidationError('שם קטגוריה לא תקין');
  const existing = await getRecipeGroups();
  if (existing.some((g) => g.name === trimmed)) throw new ValidationError('קטגוריה כבר קיימת');
  const maxOrder = existing.reduce((m, g) => Math.max(m, g.sortOrder ?? 0), 0);
  const linkId = linkedCategoryGroupId ? sanitizeProductId(linkedCategoryGroupId) : null;
  const groupId = await db.recipeGroups.add({
    name: trimmed,
    sortOrder: maxOrder + 1,
    linkedCategoryGroupId: linkId,
  });
  return groupId;
}

/** תזרימי חומר בלי מתכון שומרים את הקטגוריה לפי שם — שינוי השם עובר גם אליהם */
async function renameFlowCategory(matches, patch) {
  for (const flow of await db.flows.toArray()) {
    if (flow.recipeCategoryName && matches(flow)) await db.flows.update(flow.id, patch);
  }
}

export async function updateRecipeGroup(id, patch) {
  const gid = sanitizeProductId(id);
  if (!gid) return;
  const data = { ...patch };
  if ('name' in data) {
    data.name = sanitizeName(data.name, 40);
    if (!data.name) throw new ValidationError('שם לא תקין');
  }
  if (!Object.keys(data).length) return;
  const before = data.name ? await db.recipeGroups.get(gid) : null;
  await db.recipeGroups.update(gid, data);
  if (before && before.name !== data.name) await renameFlowCategory((f) => f.recipeCategoryGroup === before.name, { recipeCategoryGroup: data.name });
}

export async function updateRecipeSubCategory(id, patch) {
  const cid = sanitizeProductId(id);
  if (!cid) return;
  const data = { ...patch };
  if ('name' in data) {
    data.name = sanitizeName(data.name, 40);
    if (!data.name) throw new ValidationError('שם קטגוריה לא תקין');
  }
  if ('groupId' in data) {
    data.groupId = sanitizeProductId(data.groupId);
    if (!data.groupId) throw new ValidationError('קבוצת סידור לא תקינה');
  }
  if (!Object.keys(data).length) return;
  const before = await db.recipeCategories.get(cid);
  const oldGroup = before ? await db.recipeGroups.get(before.groupId) : null;
  await db.recipeCategories.update(cid, data);
  const newName = data.name || before?.name;
  const newGroup = data.groupId ? await db.recipeGroups.get(data.groupId) : oldGroup;
  if (before && (newName !== before.name || newGroup?.id !== oldGroup?.id)) {
    await renameFlowCategory((f) => f.recipeCategoryName === before.name && (f.recipeCategoryGroup || null) === (oldGroup?.name || null),
      { recipeCategoryName: newName, recipeCategoryGroup: newGroup?.name || null });
  }
}

export async function importRecipeGroupsFromProducts() {
  const productGroups = await db.categoryGroups.toArray();
  productGroups.sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.id - b.id);
  const existing = await getRecipeGroups();
  const linked = new Set(existing.map((g) => g.linkedCategoryGroupId).filter(Boolean));
  const names = new Set(existing.map((g) => g.name));
  let added = 0;

  for (const pg of productGroups) {
    if (linked.has(pg.id) || names.has(pg.name)) continue;
    await addRecipeGroup({ name: pg.name, linkedCategoryGroupId: pg.id });
    names.add(pg.name);
    added++;
  }
  return added;
}

export async function setRecipeGroupOrder(orderedIds) {
  await db.transaction('rw', db.recipeGroups, async () => {
    for (let i = 0; i < orderedIds.length; i++) {
      await db.recipeGroups.update(Number(orderedIds[i]), { sortOrder: i + 1 });
    }
  });
}

export async function deleteRecipeGroup(id) {
  const gid = sanitizeProductId(id);
  if (!gid) return;
  const subs = await db.recipeCategories.where('groupId').equals(gid).toArray();
  for (const sub of subs) {
    const count = await db.recipes.where('categoryId').equals(sub.id).count();
    if (count > 0) throw new ValidationError('יש מתכונים בקטגוריה — העבר או מחק אותם קודם');
  }
  await db.transaction('rw', db.recipeGroups, db.recipeCategories, async () => {
    for (const sub of subs) await db.recipeCategories.delete(sub.id);
    await db.recipeGroups.delete(gid);
  });
}

/* ── תת-קטגוריות מתכונים ── */

export async function getRecipeSubCategories(groupId) {
  let rows = await db.recipeCategories.toArray();
  if (groupId) rows = rows.filter((c) => c.groupId === Number(groupId));
  rows.sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.id - b.id);
  return rows;
}

/** @deprecated use getRecipeSubCategories */
export async function getRecipeCategories(groupId) {
  return getRecipeSubCategories(groupId);
}

export async function addRecipeSubCategory({ groupId, name, linkedCategoryId }) {
  const gid = sanitizeProductId(groupId);
  const trimmed = sanitizeName(name, 40);
  if (!gid) throw new ValidationError('קבוצת סידור לא תקינה');
  if (!trimmed) throw new ValidationError('שם תת-קטגוריה לא תקין');
  const existing = await getRecipeSubCategories(gid);
  if (existing.some((c) => c.name === trimmed)) throw new ValidationError('תת-קטגוריה כבר קיימת');
  const maxOrder = existing.reduce((m, c) => Math.max(m, c.sortOrder ?? 0), 0);
  const linkId = linkedCategoryId ? sanitizeProductId(linkedCategoryId) : null;
  return db.recipeCategories.add({
    groupId: gid,
    name: trimmed,
    sortOrder: maxOrder + 1,
    linkedCategoryId: linkId,
  });
}

/** @deprecated */
export async function addRecipeCategory(name) {
  const groups = await getRecipeGroups();
  let groupId = groups[0]?.id;
  if (!groupId) groupId = await addRecipeGroup({ name, linkedCategoryGroupId: null });
  return addRecipeSubCategory({ groupId, name, linkedCategoryId: null });
}

function resolveRecipeGroupForSub(sub, groups, groupByName, productGroups, productCats) {
  const trimmed = sub.name.trim();
  if (trimmed && trimmed !== 'ראשי') {
    const byName = groupByName.get(trimmed);
    if (byName) return byName;
  }
  let productCat = sub.linkedCategoryId
    ? productCats.find((c) => c.id === sub.linkedCategoryId)
    : null;
  if (!productCat && trimmed !== 'ראשי') {
    productCat = productCats.find((c) => c.name === trimmed);
  }
  if (productCat?.groupId) {
    const pg = productGroups.find((g) => g.id === productCat.groupId);
    if (pg) {
      return groupByName.get(pg.name) || groups.find((g) => g.linkedCategoryGroupId === pg.id) || null;
    }
  }
  return null;
}

async function mergeSubIntoTarget(misplacedSub, targetGroupId, subsInTx) {
  const destSubs = subsInTx.filter((s) => Number(s.groupId) === Number(targetGroupId));
  let destSub = destSubs.find((s) => s.name === misplacedSub.name && s.id !== misplacedSub.id)
    || destSubs.find((s) => s.name === 'ראשי');
  if (!destSub) {
    const newId = await db.recipeCategories.add({
      groupId: targetGroupId,
      name: 'ראשי',
      sortOrder: 1,
      linkedCategoryId: misplacedSub.linkedCategoryId || null,
    });
    destSub = { id: newId, groupId: targetGroupId, name: 'ראשי' };
    subsInTx.push(destSub);
  }
  const recipes = await db.recipes.where('categoryId').equals(misplacedSub.id).toArray();
  for (const r of recipes) {
    await db.recipes.update(r.id, { categoryId: destSub.id });
  }
  const remaining = await db.recipes.where('categoryId').equals(misplacedSub.id).count();
  if (remaining > 0) {
    await db.recipeCategories.update(misplacedSub.id, { groupId: targetGroupId });
    return true;
  }
  const siblingCount = await db.recipeCategories.where('groupId').equals(misplacedSub.groupId).count();
  if (siblingCount > 1) {
    await db.recipeCategories.delete(misplacedSub.id);
    const idx = subsInTx.findIndex((s) => s.id === misplacedSub.id);
    if (idx >= 0) subsInTx.splice(idx, 1);
  } else {
    await db.recipeCategories.update(misplacedSub.id, { groupId: targetGroupId });
  }
  return true;
}

/** מעבר למבנה: קבוצות סידור + קטגוריות חופשיות (מילית, בצק...) */
export async function migrateToRecipeTypeCatalog() {
  const flag = await db.settings.get('recipeCatalogV29');
  if (flag?.value === 'done') return false;

  const recipes = await db.recipes.toArray();
  const oldSubs = await db.recipeCategories.toArray();
  const oldSubById = new Map(oldSubs.map((s) => [s.id, s]));

  await db.transaction('rw', db.recipeGroups, db.recipeCategories, db.recipes, db.settings, async () => {
    await db.recipeCategories.clear();
    await db.recipeGroups.clear();

    const groupId = await db.recipeGroups.add({
      name: RECIPE_SORT_GROUP_DEFAULT,
      sortOrder: 1,
      linkedCategoryGroupId: null,
    });

    const typeIds = new Map();
    for (let i = 0; i < DEFAULT_RECIPE_TYPES.length; i++) {
      const typeName = DEFAULT_RECIPE_TYPES[i];
      const id = await db.recipeCategories.add({
        groupId,
        name: typeName,
        sortOrder: i + 1,
        linkedCategoryId: null,
      });
      typeIds.set(typeName, id);
    }

    const fallbackId = typeIds.get('אחר');

    for (const recipe of recipes) {
      const oldSub = oldSubById.get(recipe.categoryId);
      let targetId = fallbackId;
      if (oldSub) {
        const name = oldSub.name.trim();
        if (typeIds.has(name)) targetId = typeIds.get(name);
        else if (/מיל/i.test(name)) targetId = typeIds.get('מילית') || fallbackId;
        else if (/בצק/i.test(name)) targetId = typeIds.get('בצק') || fallbackId;
        else if (/קרם/i.test(name)) targetId = typeIds.get('קרם') || fallbackId;
        else if (/רטב|רוטב/i.test(name)) targetId = typeIds.get('רטבים') || fallbackId;
      }
      await db.recipes.update(recipe.id, { categoryId: targetId });
    }

    await db.settings.put({ key: 'recipeCatalogV29', value: 'done' });
  });
  return true;
}

export async function ensureRecipeTypeCatalog() {
  return false;
}

/** @deprecated — לא מייבאים קטגוריות מוצרים למתכונים. */
export async function repairRecipeCategoryPlacement() {
  return 0;
}

export async function importRecipeSubCategoriesFromProducts(groupId) {
  const gid = sanitizeProductId(groupId);
  if (!gid) throw new ValidationError('קטגוריה לא תקינה');
  const group = await db.recipeGroups.get(gid);
  if (!group) throw new ValidationError('קטגוריה לא נמצאה');

  let productCats = await db.categories.toArray();
  if (group.linkedCategoryGroupId) {
    productCats = productCats.filter((c) => c.groupId === group.linkedCategoryGroupId);
  }
  productCats.sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.id - b.id);

  const existing = await getRecipeSubCategories(gid);
  const linked = new Set(existing.map((c) => c.linkedCategoryId).filter(Boolean));
  const names = new Set(existing.map((c) => c.name));
  let added = 0;

  for (const pc of productCats) {
    if (linked.has(pc.id) || names.has(pc.name)) continue;
    await addRecipeSubCategory({ groupId: gid, name: pc.name, linkedCategoryId: pc.id });
    names.add(pc.name);
    added++;
  }
  return added;
}

export async function setRecipeSubCategoryOrder(groupId, orderedIds) {
  const gid = sanitizeProductId(groupId);
  await db.transaction('rw', db.recipeCategories, async () => {
    for (let i = 0; i < orderedIds.length; i++) {
      await db.recipeCategories.update(Number(orderedIds[i]), { sortOrder: i + 1, groupId: gid });
    }
  });
}

export async function deleteRecipeSubCategory(id) {
  const cid = sanitizeProductId(id);
  if (!cid) return;
  const recipes = await db.recipes.where('categoryId').equals(cid).count();
  if (recipes > 0) throw new ValidationError('יש מתכונים בקטגוריה — העבר או מחק אותם קודם');
  const total = await db.recipeCategories.count();
  if (total <= 1) throw new ValidationError('חייבת להישאר לפחות קטגוריה אחת');
  await db.recipeCategories.delete(cid);
}

/** @deprecated */
export async function deleteRecipeCategory(id) {
  return deleteRecipeSubCategory(id);
}

export async function findOrCreateRecipeGroup(name) {
  const trimmed = sanitizeName(name, 40);
  if (!trimmed) {
    const groups = await getRecipeGroups();
    if (groups[0]?.id) return groups[0].id;
    return addRecipeGroup({ name: 'כללי', linkedCategoryGroupId: null });
  }
  const groups = await getRecipeGroups();
  const found = groups.find((g) => g.name === trimmed);
  if (found) return found.id;
  return addRecipeGroup({ name: trimmed, linkedCategoryGroupId: null });
}

export async function findOrCreateRecipeSubCategory(groupId, name) {
  const gid = sanitizeProductId(groupId);
  const trimmed = sanitizeName(name, 40) || 'ראשי';
  const subs = await getRecipeSubCategories(gid);
  const found = subs.find((s) => s.name === trimmed);
  if (found) return found.id;
  return addRecipeSubCategory({ groupId: gid, name: trimmed, linkedCategoryId: null });
}

/* ── מתכונים ── */

/**
 * קבוצות ← קטגוריות ← מתכונים, בדיוק כפי שהן שמורות: כל שם וכל מיקום שהמשתמש בחר.
 * לא מסננים לפי שם — קטגוריה ששמה שונה נעלמה כך מהמסך עם המתכונים שלה.
 */
export function buildRecipeLayout({ groups = [], categories = [], orphans = [] } = {}) {
  const bySort = (a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0)
    || String(a.name || '').localeCompare(String(b.name || ''), 'he');
  const out = groups.map((g) => ({ ...g, categories: [] }));
  const byId = new Map(out.map((g) => [String(g.id), g]));
  const homeless = [];
  for (const cat of categories) {
    const list = byId.get(String(cat.groupId))?.categories || homeless;
    const same = list.find((c) => String(c.name || '').trim() === String(cat.name || '').trim());
    if (same) same.recipes = [...same.recipes, ...(cat.recipes || [])];
    else list.push({ ...cat, recipes: [...(cat.recipes || [])] });
  }
  if (orphans.length) homeless.push({ id: '__none', name: 'ללא קטגוריה', sortOrder: 9999, recipes: [...orphans] });
  // קטגוריה שהקבוצה שלה חסרה עדיין מוצגת, אם יש בה מתכונים
  const lost = homeless.filter((c) => c.recipes.length);
  if (lost.length) out.push({ id: '__none', name: 'ללא קבוצה', sortOrder: 9999, categories: lost });
  for (const g of out) {
    g.categories.sort(bySort);
    for (const c of g.categories) c.recipes = dedupeLayoutRecipes(c.recipes).sort(bySort);
  }
  return out;
}

export async function getRecipesCatalogLayout() {
  const [groups, subCats, allRecipes, allLinks, allCatLinks, allGroupLinks] = await Promise.all([
    getRecipeGroups(),
    getRecipeSubCategories(null),
    db.recipes.toArray(),
    db.recipeProductLinks.toArray(),
    db.recipeProductCategoryLinks?.toArray?.() ?? Promise.resolve([]),
    db.recipeProductGroupLinks?.toArray?.() ?? Promise.resolve([]),
  ]);
  const linksByRecipe = new Map();
  for (const link of allLinks) {
    if (!linksByRecipe.has(link.recipeId)) linksByRecipe.set(link.recipeId, []);
    linksByRecipe.get(link.recipeId).push(link.productId);
  }
  const catLinksByRecipe = new Map();
  for (const link of allCatLinks) {
    if (!catLinksByRecipe.has(link.recipeId)) catLinksByRecipe.set(link.recipeId, []);
    catLinksByRecipe.get(link.recipeId).push(link.categoryId);
  }
  const groupLinksByRecipe = new Map();
  for (const link of allGroupLinks) {
    if (!groupLinksByRecipe.has(link.recipeId)) groupLinksByRecipe.set(link.recipeId, []);
    groupLinksByRecipe.get(link.recipeId).push(link.groupId);
  }
  const map = new Map(subCats.map((s) => [s.id, { ...s, recipes: [] }]));
  const subRecipesByParent = new Map();
  const enrichRecipeRow = (r) => ({
    ...r,
    linkedProductIds: linksByRecipe.get(r.id) || (r.linkedProductId ? [r.linkedProductId] : []),
    linkedProductCategoryIds: catLinksByRecipe.get(r.id) || (r.linkedProductCategoryId ? [r.linkedProductCategoryId] : []),
    linkedProductGroupIds: groupLinksByRecipe.get(r.id) || (r.linkedProductGroupId ? [r.linkedProductGroupId] : []),
  });
  for (const r of allRecipes) {
    if (r.parentRecipeId) {
      const parentId = String(r.parentRecipeId);
      if (!subRecipesByParent.has(parentId)) subRecipesByParent.set(parentId, []);
      subRecipesByParent.get(parentId).push(enrichRecipeRow(r));
    }
  }
  const orphans = [];
  const attachSubRecipes = (entry) => {
    entry.subRecipes = (subRecipesByParent.get(String(entry.id)) || [])
      .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || String(a.id).localeCompare(String(b.id), 'he'));
    return entry;
  };
  for (const r of allRecipes) {
    if (r.parentRecipeId) continue;
    const sub = map.get(r.categoryId)
      || map.get(Number(r.categoryId))
      || [...map.values()].find((s) => String(s.id) === String(r.categoryId));
    if (sub) {
      sub.recipes.push(attachSubRecipes(enrichRecipeRow(r)));
    } else {
      orphans.push(attachSubRecipes(enrichRecipeRow(r)));
    }
  }
  const placedSubs = [...map.values()];
  const unplaced = assignOrphanRecipesToCategories(orphans, groups, placedSubs);
  for (const sub of placedSubs) {
    sub.recipes.sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.id - b.id);
  }
  const allSubCategories = subCats.map((s) => map.get(s.id)).filter(Boolean);
  const grouped = buildRecipeLayout({ groups, categories: allSubCategories, orphans: unplaced });
  return {
    groups: grouped,
    allSubCategories: grouped.flatMap((group) => group.categories),
  };
}

export async function getRecipeSubRecipes(parentRecipeId) {
  const pid = sanitizeProductId(parentRecipeId);
  if (!pid || !db.recipes) return [];
  const rows = await db.recipes.where('parentRecipeId').equals(pid).toArray();
  return rows.sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.id - b.id);
}

async function copyRecipeProductScopeFromParent(childId, parent) {
  const cid = sanitizeProductId(childId);
  if (!cid || !parent) return;
  const pids = parent.linkedProductIds?.length
    ? parent.linkedProductIds
    : (parent.linkedProductId ? [parent.linkedProductId] : []);
  const catIds = parent.linkedProductCategoryIds?.length
    ? parent.linkedProductCategoryIds
    : (parent.linkedProductCategoryId ? [parent.linkedProductCategoryId] : []);
  const groupIds = parent.linkedProductGroupIds?.length
    ? parent.linkedProductGroupIds
    : (parent.linkedProductGroupId ? [parent.linkedProductGroupId] : []);
  if (pids.length) await setRecipeProductLinks(cid, pids);
  else await setRecipeProductLinks(cid, []);
  if (catIds.length) await setRecipeProductCategoryLinks(cid, catIds);
  else await setRecipeProductCategoryLinks(cid, []);
  if (groupIds.length) await setRecipeProductGroupLinks(cid, groupIds);
  else await setRecipeProductGroupLinks(cid, []);
}

export async function syncSubRecipesProductLinks(parentRecipeId) {
  const parent = await getRecipe(parentRecipeId);
  if (!parent) return;
  const subs = await getRecipeSubRecipes(parentRecipeId);
  for (const sub of subs) {
    await copyRecipeProductScopeFromParent(sub.id, parent);
  }
}

export async function addSubRecipe(parentRecipeId, { name } = {}) {
  const parent = await getRecipe(parentRecipeId);
  if (!parent) throw new ValidationError('מתכון לא נמצא');
  if (parent.parentRecipeId) throw new ValidationError('לא ניתן להוסיף תוספת לאחר הכנה לתוספת אחרת');
  const subs = await getRecipeSubRecipes(parentRecipeId);
  const trimmed = sanitizeName(name, 80) || `${parent.name} — תוספת`;
  const recipeId = await db.recipes.add({
    categoryId: parent.categoryId,
    parentRecipeId: parent.id,
    name: trimmed,
    linkedProductId: null,
    linkedProductCategoryId: null,
    linkedProductGroupId: null,
    yieldPortions: DEFAULT_RECIPE_YIELD,
    portionWeightGrams: null,
    showTotalAsPortions: false,
    notes: '',
    sortOrder: subs.length + 1,
    hasBaking: false,
    bakingProfileId: null,
    bakeTempC: null,
    bakeTimeMinutes: null,
    bakeSteamSeconds: null,
    bakeDryMinutes: null,
    bakeOvenType: null,
  });
  await copyRecipeProductScopeFromParent(recipeId, parent);
  // התוספת נכללת במנת המתכון הראשי — לא יוצרים מנה נפרדת
  await syncRecipePortionPresets(parent.id);
  return recipeId;
}

function uniqueCatalogIds(values) {
  const seen = new Set();
  const out = [];
  for (const raw of values || []) {
    const sid = sanitizeProductId(raw);
    if (sid == null || sid === '') continue;
    const key = String(sid);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(sid);
  }
  return out;
}

export async function getRecipeProductLinks(recipeId) {
  const rid = sanitizeProductId(recipeId);
  if (!rid) return [];
  const links = await db.recipeProductLinks.where('recipeId').equals(rid).toArray();
  return uniqueCatalogIds(links.map((l) => l.productId));
}

/** מוודא שיוך מתכון↔מוצר (בלי למחוק שיוכים קיימים) */
export async function ensureRecipeProductLink(recipeId, productId, { syncPortions = true } = {}) {
  const rid = sanitizeProductId(recipeId);
  const pid = sanitizeProductId(productId);
  if (!rid || !pid || !db.recipeProductLinks) return false;
  const existing = await db.recipeProductLinks.where('[recipeId+productId]').equals([rid, pid]).first();
  if (existing) return false;
  const siblings = await db.recipeProductLinks.where('recipeId').equals(rid).toArray();
  if (siblings.some((l) => Number(l.productId) === pid)) return false;
  await db.recipeProductLinks.add({ recipeId: rid, productId: pid });
  const recipe = await db.recipes.get(rid);
  if (recipe && !recipe.linkedProductId) {
    await db.recipes.update(rid, { linkedProductId: pid });
  }
  if (syncPortions) await syncRecipePortionPresets(rid);
  return true;
}

/**
 * משחזר שיוכי recipeProductLinks מתוך הרכב מוצר (productRecipeComponents)
 * לרשומות ישנות שנשמרו רק בהרכב.
 */
export async function repairRecipeProductLinksFromComposition() {
  if (!db.productRecipeComponents || !db.recipeProductLinks) return { added: 0 };
  const rows = await db.productRecipeComponents.toArray();
  let added = 0;
  const touchedRecipes = new Set();
  for (const row of rows) {
    const rid = sanitizeProductId(row.recipeId);
    const pid = sanitizeProductId(row.productId);
    if (!rid || !pid) continue;
    // Normalize string FKs left by older sync pulls
    if (Number(row.recipeId) !== rid || Number(row.productId) !== pid) {
      await db.productRecipeComponents.update(row.id, { recipeId: rid, productId: pid });
    }
    const created = await ensureRecipeProductLink(rid, pid, { syncPortions: false });
    if (created) {
      added++;
      touchedRecipes.add(rid);
    }
  }
  for (const rid of touchedRecipes) {
    await syncRecipePortionPresets(rid);
  }
  return { added };
}

export async function setRecipeProductLinks(recipeId, productIds) {
  const rid = sanitizeProductId(recipeId);
  if (!rid) throw new ValidationError('מתכון לא תקין');
  const ids = [...new Set((productIds || []).map((id) => sanitizeProductId(id)).filter(Boolean))];
  await db.transaction('rw', db.recipeProductLinks, db.recipes, async () => {
    await db.recipeProductLinks.where('recipeId').equals(rid).delete();
    for (const pid of ids) {
      await db.recipeProductLinks.add({ recipeId: rid, productId: pid });
    }
    await db.recipes.update(rid, { linkedProductId: ids[0] || null });
  });
  await syncRecipePortionPresets(rid);
  await syncSubRecipesProductLinks(rid);
}

export async function getRecipeProductCategoryLinks(recipeId) {
  const rid = sanitizeProductId(recipeId);
  if (!rid) return [];
  const links = await db.recipeProductCategoryLinks.where('recipeId').equals(rid).toArray();
  return links.map((l) => l.categoryId);
}

export async function setRecipeProductCategoryLinks(recipeId, categoryIds) {
  const rid = sanitizeProductId(recipeId);
  if (!rid) throw new ValidationError('מתכון לא תקין');
  const ids = [...new Set((categoryIds || []).map((id) => sanitizeProductId(id)).filter(Boolean))];
  await db.transaction('rw', db.recipeProductCategoryLinks, db.recipes, async () => {
    await db.recipeProductCategoryLinks.where('recipeId').equals(rid).delete();
    for (const cid of ids) {
      await db.recipeProductCategoryLinks.add({ recipeId: rid, categoryId: cid });
    }
    await db.recipes.update(rid, { linkedProductCategoryId: null });
  });
  await syncRecipePortionPresets(rid);
  await syncSubRecipesProductLinks(rid);
}

export async function getRecipeProductGroupLinks(recipeId) {
  const rid = sanitizeProductId(recipeId);
  if (!rid) return [];
  const links = await db.recipeProductGroupLinks.where('recipeId').equals(rid).toArray();
  return links.map((l) => l.groupId);
}

export async function setRecipeProductGroupLinks(recipeId, groupIds) {
  const rid = sanitizeProductId(recipeId);
  if (!rid) throw new ValidationError('מתכון לא תקין');
  const ids = [...new Set((groupIds || []).map((id) => sanitizeProductId(id)).filter(Boolean))];
  await db.transaction('rw', db.recipeProductGroupLinks, db.recipes, async () => {
    await db.recipeProductGroupLinks.where('recipeId').equals(rid).delete();
    for (const gid of ids) {
      await db.recipeProductGroupLinks.add({ recipeId: rid, groupId: gid });
    }
    await db.recipes.update(rid, { linkedProductGroupId: null });
  });
  await syncRecipePortionPresets(rid);
  await syncSubRecipesProductLinks(rid);
}

export async function getRecipes(categoryId) {
  let rows = await db.recipes.toArray();
  if (categoryId) {
    rows = rows.filter((r) => r.categoryId === Number(categoryId));
  }
  rows.sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.id - b.id);
  return rows;
}

export function isUntaggedRecipeVersionId(vid) {
  return vid == null || vid === '' || vid === 0 || vid === '0';
}

export function sameRecipeVersionId(a, b) {
  if (isUntaggedRecipeVersionId(a) || isUntaggedRecipeVersionId(b)) return false;
  if (sameNumericId(a, b)) return true;
  return String(a) === String(b);
}

export function homeRecipeVersionId(versions) {
  if (!versions?.length) return null;
  const sorted = [...versions].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.id - b.id);
  return sorted[0]?.id ?? null;
}

export function findRecipeVersionById(versions, versionId) {
  if (!versions?.length || isUntaggedRecipeVersionId(versionId)) return null;
  return versions.find((v) => sameRecipeVersionId(v.id, versionId)) || null;
}

/**
 * חומר בלי recipeVersionId שייך לגרסה הראשונה (לא לברירת המחדל הנוכחית).
 * אחרת כשגרסה 2 נקבעת למנות, חומרי גרסה 1 הלא-משויכים מופיעים שם ויוצרים כפילות.
 */
export function ingredientBelongsToRecipeVersion(ing, version, versions) {
  if (!ing || !version) return false;
  if (isUntaggedRecipeVersionId(ing.recipeVersionId)) {
    return sameRecipeVersionId(version.id, homeRecipeVersionId(versions));
  }
  return sameRecipeVersionId(ing.recipeVersionId, version.id);
}

function recipeVersionBucketId(ing, versions) {
  const homeId = homeRecipeVersionId(versions);
  if (isUntaggedRecipeVersionId(ing?.recipeVersionId)) return homeId;
  const match = findRecipeVersionById(versions, ing.recipeVersionId);
  return match?.id ?? homeId;
}

export function uniqueRecipeIngredientsByName(ingredients) {
  const seen = new Set();
  const out = [];
  for (const ing of ingredients || []) {
    const key = normalizeMaterialKey(ing.name);
    if (key && seen.has(key)) continue;
    if (key) seen.add(key);
    out.push(ing);
  }
  return out;
}

function ingredientQtyKey(ing) {
  const kind = ing.unitKind || normalizeRecipeUnitKind(ing.unit);
  return `${Number(ing.quantity)}|${kind}`;
}

function findIngredientOnOtherVersions(byVersion, versions, selfId, nameKey) {
  for (const v of versions) {
    if (sameRecipeVersionId(v.id, selfId)) continue;
    for (const ing of byVersion.get(v.id) || []) {
      if (normalizeMaterialKey(ing.name) === nameKey) return ing;
    }
  }
  return null;
}

/**
 * מתקן לשוניות גרסה: חומרים שכפלו על גרסה אחת במקום להישאר גרסאות נפרדות.
 * עותק עודף עובר לגרסה שחסר בה החומר; אם הגרסה האחרת כבר מלאה —
 * נשמר הקו הייחודי לכל גרסה ונמחק העותק הכפול.
 */
export function planRecipeVersionIngredientRepair(versions, ingredients) {
  const retags = [];
  const moves = [];
  const deletes = [];
  const sortedVersions = [...(versions || [])].sort(
    (a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.id - b.id,
  );
  const ings = [...(ingredients || [])].sort(
    (a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.id - b.id,
  );
  const homeId = sortedVersions[0]?.id ?? null;
  if (!sortedVersions.length) return { retags, moves, deletes };

  for (const ing of ings) {
    if (ing?.id == null) continue;
    if (isUntaggedRecipeVersionId(ing.recipeVersionId) && homeId != null) {
      retags.push({ ingredientId: ing.id, toVersionId: homeId });
    }
  }

  if (sortedVersions.length < 2) return { retags, moves, deletes };

  const byVersion = new Map(sortedVersions.map((v) => [v.id, []]));
  for (const ing of ings) {
    const vid = recipeVersionBucketId(ing, sortedVersions);
    if (vid == null) continue;
    if (!byVersion.has(vid)) byVersion.set(vid, []);
    byVersion.get(vid).push(ing);
  }

  const namesOnVersion = new Map();
  for (const v of sortedVersions) {
    const names = new Set();
    for (const ing of byVersion.get(v.id) || []) {
      const key = normalizeMaterialKey(ing.name);
      if (key) names.add(key);
    }
    namesOnVersion.set(v.id, names);
  }

  for (const v of sortedVersions) {
    const groups = new Map();
    for (const ing of byVersion.get(v.id) || []) {
      const key = normalizeMaterialKey(ing.name);
      if (!key) continue;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(ing);
    }
    for (const [key, group] of groups) {
      if (group.length < 2) continue;
      const dest = sortedVersions.find((other) => {
        if (sameRecipeVersionId(other.id, v.id)) return false;
        return !namesOnVersion.get(other.id)?.has(key);
      });
      if (dest) {
        for (let i = 1; i < group.length; i++) {
          const extra = group[i];
          if (extra?.id == null) continue;
          moves.push({ ingredientId: extra.id, toVersionId: dest.id });
          namesOnVersion.get(dest.id).add(key);
        }
        continue;
      }
      const otherIng = findIngredientOnOtherVersions(byVersion, sortedVersions, v.id, key);
      const first = group[0];
      for (let i = 1; i < group.length; i++) {
        const extra = group[i];
        if (extra?.id == null) continue;
        const extraDupOfFirst = ingredientQtyKey(extra) === ingredientQtyKey(first);
        const firstMatchesOther = otherIng && ingredientQtyKey(first) === ingredientQtyKey(otherIng);
        const extraMatchesOther = otherIng && ingredientQtyKey(extra) === ingredientQtyKey(otherIng);
        if (extraDupOfFirst || extraMatchesOther || !firstMatchesOther) {
          deletes.push(extra.id);
        } else {
          deletes.push(first.id);
        }
      }
    }
  }

  return { retags, moves, deletes: [...new Set(deletes)] };
}

async function applyRecipeVersionIngredientRepair(recipeId, versions) {
  const ings = await db.recipeIngredients.where('recipeId').equals(Number(recipeId)).toArray();
  const plan = planRecipeVersionIngredientRepair(versions, ings);
  if (!plan.retags.length && !plan.moves.length && !plan.deletes.length) return plan;
  for (const row of plan.retags) {
    await db.recipeIngredients.update(row.ingredientId, { recipeVersionId: row.toVersionId });
  }
  for (const row of plan.moves) {
    await db.recipeIngredients.update(row.ingredientId, { recipeVersionId: row.toVersionId });
  }
  for (const id of plan.deletes) {
    await db.recipeIngredients.delete(id);
  }
  return plan;
}

export async function repairSplitDoubledRecipeVersionIngredients() {
  if (!db.recipeVersions) return { recipes: 0, retags: 0, moves: 0, deletes: 0 };
  const recipes = await db.recipes.toArray();
  let retagCount = 0;
  let moveCount = 0;
  let deleteCount = 0;
  let recipeCount = 0;
  const touched = [];
  for (const recipe of recipes) {
    if (recipe.parentRecipeId) continue;
    const versions = await listRecipeVersions(recipe.id);
    if (!versions.length) continue;
    const plan = await applyRecipeVersionIngredientRepair(recipe.id, versions);
    if (!plan.retags.length && !plan.moves.length && !plan.deletes.length) continue;
    retagCount += plan.retags.length;
    moveCount += plan.moves.length;
    deleteCount += plan.deletes.length;
    recipeCount += 1;
    touched.push(recipe.id);
  }
  for (const rid of touched) {
    try {
      await syncRecipePortionPresets(rid);
    } catch {
      /* מנה לא חובה לתיקון השיוך */
    }
  }
  return { recipes: recipeCount, retags: retagCount, moves: moveCount, deletes: deleteCount };
}

export async function getRecipe(id, { versionId = null, useDefaultVersion = true } = {}) {
  const recipe = await lookupRecord(db.recipes, id);
  if (!recipe) return null;

  let versions = [];
  let activeVersion = null;
  if (db.recipeVersions) {
    if (!recipe.parentRecipeId) {
      await ensureDefaultRecipeVersion(recipe.id);
    }
    versions = await listRecipeVersions(recipe.id);
    if (versionId) {
      activeVersion = findRecipeVersionById(versions, versionId)
        || (useDefaultVersion ? (versions.find((v) => v.isDefault) || versions[0] || null) : null);
    } else if (useDefaultVersion) {
      activeVersion = versions.find((v) => v.isDefault) || versions[0] || null;
    }
    if (!activeVersion && versions.length && useDefaultVersion) {
      activeVersion = versions[0];
    }
  }

  const allIngredients = await db.recipeIngredients.where('recipeId').equals(recipe.id).toArray();
  let ingredients = allIngredients;
  if (activeVersion && versions.length) {
    ingredients = allIngredients.filter((ing) =>
      ingredientBelongsToRecipeVersion(ing, activeVersion, versions));
  } else if (versions.length && versionId && !useDefaultVersion) {
    ingredients = [];
  }
  ingredients.sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.id - b.id);

  const [linkedProductIds, linkedProductCategoryIds, linkedProductGroupIds, compositionRows] = await Promise.all([
    getRecipeProductLinks(recipe.id),
    getRecipeProductCategoryLinks(recipe.id),
    getRecipeProductGroupLinks(recipe.id),
    db.productRecipeComponents
      ? db.productRecipeComponents.where('recipeId').equals(recipe.id).toArray()
      : Promise.resolve([]),
  ]);
  const fromComposition = (compositionRows || []).map((c) => c.productId);
  const mergedProductIds = uniqueCatalogIds([
    ...linkedProductIds,
    ...(recipe.linkedProductId ? [recipe.linkedProductId] : []),
    ...fromComposition,
  ]);
  return {
    ...recipe,
    ingredients,
    versions,
    activeVersionId: activeVersion?.id || null,
    activeVersion,
    linkedProductIds: mergedProductIds,
    linkedProductCategoryIds: linkedProductCategoryIds.length
      ? uniqueCatalogIds(linkedProductCategoryIds)
      : uniqueCatalogIds(recipe.linkedProductCategoryId ? [recipe.linkedProductCategoryId] : []),
    linkedProductGroupIds: linkedProductGroupIds.length
      ? uniqueCatalogIds(linkedProductGroupIds)
      : uniqueCatalogIds(recipe.linkedProductGroupId ? [recipe.linkedProductGroupId] : []),
  };
}

/**
 * גרסת ברירת המחדל היחידה. אם שתיים מסומנות (סימון ישן שלא ירד בסנכרון) — זו שנבחרה אחרונה,
 * ובלי תאריך בחירה — החדשה יותר: גרסה חדשה מסומנת רק כשבוחרים בה.
 */
export function pickDefaultRecipeVersion(versions = []) {
  const flagged = versions.filter((v) => v.isDefault);
  if (flagged.length <= 1) return flagged[0] || null;
  const stamp = (v) => Date.parse(v.defaultSetAt || v.createdAt || '') || 0;
  return [...flagged].sort((a, b) => stamp(b) - stamp(a) || (b.sortOrder ?? 0) - (a.sortOrder ?? 0) || b.id - a.id)[0];
}

export async function listRecipeVersions(recipeId) {
  const rid = Number(recipeId);
  if (!rid || !db.recipeVersions) return [];
  const rows = await db.recipeVersions.where('recipeId').equals(rid).toArray();
  rows.sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.id - b.id);
  const picked = pickDefaultRecipeVersion(rows);
  return picked ? rows.map((v) => ({ ...v, isDefault: v.id === picked.id })) : rows;
}

export async function ensureDefaultRecipeVersion(recipeId) {
  const rid = Number(recipeId);
  if (!rid || !db.recipeVersions) return null;
  const existing = await listRecipeVersions(rid);
  if (existing.length) {
    await applyRecipeVersionIngredientRepair(rid, existing);
    return existing.find((v) => v.isDefault) || existing[0];
  }

  const verId = await db.recipeVersions.add({
    recipeId: rid,
    name: 'גרסה 1',
    sortOrder: 1,
    isDefault: true,
    createdAt: new Date().toISOString(),
  });
  const ings = await db.recipeIngredients.where('recipeId').equals(rid).toArray();
  for (const ing of ings) {
    if (isUntaggedRecipeVersionId(ing.recipeVersionId)) {
      await db.recipeIngredients.update(ing.id, { recipeVersionId: verId });
    }
  }
  return db.recipeVersions.get(verId);
}

export async function setDefaultRecipeVersion(recipeId, versionId) {
  const rid = Number(recipeId);
  const vid = Number(versionId);
  if (!rid || !vid) throw new ValidationError('גרסת מתכון לא תקינה');
  const versions = await listRecipeVersions(rid);
  if (!versions.some((v) => Number(v.id) === vid)) {
    throw new ValidationError('גרסה לא נמצאה במתכון');
  }
  const prevDefault = versions.find((v) => v.isDefault) || versions[0] || null;
  await db.transaction('rw', db.recipeVersions, async () => {
    for (const v of versions) {
      const on = Number(v.id) === vid;
      await db.recipeVersions.update(v.id, on ? { isDefault: true, defaultSetAt: new Date().toISOString() } : { isDefault: false });
    }
  });
  if (prevDefault && Number(prevDefault.id) !== vid) {
    await remapPortionPresetSettingsByIngredientName(rid, prevDefault.id, vid);
  }
  await syncRecipePortionPresets(rid);
  try {
    await (await import('./auto-lots.js?v=820')).followDefaultRecipe(rid);
  } catch (err) {
    // לא חוסם: התזרים מתעדכן שוב בכל התחלה
    console.warn('עדכון תזרימי החומרים לפי המתכון נכשל', err);
  }
  logAuditEvent({
    entityTable: 'recipeVersions',
    entityId: vid,
    action: 'update',
    snapshot: { recipeId: rid, name: versions.find((v) => Number(v.id) === vid)?.name, isDefault: true },
  });
  return listRecipeVersions(rid);
}

/**
 * מעתיק הגדרות אריזה/ספק לפי שם רכיב כשעוברים לגרסת ברירת מחדל אחרת.
 */
export async function remapPortionPresetSettingsByIngredientName(recipeId, fromVersionId, toVersionId) {
  const rid = Number(recipeId);
  const fromId = Number(fromVersionId);
  const toId = Number(toVersionId);
  if (!rid || !fromId || !toId || fromId === toId || !db.portionPresetIngredientSettings) return 0;

  const [fromRecipe, toRecipe] = await Promise.all([
    getRecipe(rid, { versionId: fromId, useDefaultVersion: false }),
    getRecipe(rid, { versionId: toId, useDefaultVersion: false }),
  ]);
  const nameToNewId = new Map();
  for (const ing of toRecipe?.ingredients || []) {
    const key = normalizeMaterialKey(ing.name);
    if (key && !nameToNewId.has(key)) nameToNewId.set(key, Number(ing.id));
  }
  const oldIdToName = new Map(
    (fromRecipe?.ingredients || []).map((ing) => [Number(ing.id), normalizeMaterialKey(ing.name)]),
  );

  const presets = await db.groupPortionPresets.filter((p) => Number(p.sourceRecipeId) === rid).toArray();
  let remapped = 0;
  for (const preset of presets) {
    const settings = await db.portionPresetIngredientSettings
      .where('portionPresetId').equals(preset.id).toArray();
    if (!settings.length) continue;
    const nextRows = [];
    for (const s of settings) {
      const key = oldIdToName.get(Number(s.recipeIngredientId));
      const newIngId = key ? nameToNewId.get(key) : null;
      if (!newIngId) continue;
      nextRows.push({
        recipeIngredientId: newIngId,
        packagingPortionCount: s.packagingPortionCount ?? null,
        rawMaterialId: s.rawMaterialId ?? null,
      });
    }
    if (!nextRows.length) continue;
    await savePortionPresetIngredientSettings(preset.id, nextRows);
    remapped += nextRows.length;
  }
  return remapped;
}

/** השוואת שתי גרסאות מתכון לפי שם רכיב */
export async function compareRecipeVersions(recipeId, versionIdA, versionIdB) {
  const rid = Number(recipeId);
  const aId = Number(versionIdA);
  const bId = Number(versionIdB);
  if (!rid || !aId || !bId) throw new ValidationError('גרסאות להשוואה לא תקינות');
  const [left, right, versions] = await Promise.all([
    getRecipe(rid, { versionId: aId, useDefaultVersion: false }),
    getRecipe(rid, { versionId: bId, useDefaultVersion: false }),
    listRecipeVersions(rid),
  ]);
  if (!left || !right) throw new ValidationError('גרסה לא נמצאה');

  const leftMap = new Map();
  for (const ing of left.ingredients || []) {
    const key = normalizeMaterialKey(ing.name) || String(ing.id);
    leftMap.set(key, ing);
  }
  const rightMap = new Map();
  for (const ing of right.ingredients || []) {
    const key = normalizeMaterialKey(ing.name) || String(ing.id);
    rightMap.set(key, ing);
  }
  const keys = [...new Set([...leftMap.keys(), ...rightMap.keys()])];
  const rows = keys.map((key) => {
    const a = leftMap.get(key);
    const b = rightMap.get(key);
    const qtyA = a != null ? Number(a.quantity) : null;
    const qtyB = b != null ? Number(b.quantity) : null;
    let status = 'same';
    if (a && !b) status = 'removed';
    else if (!a && b) status = 'added';
    else if (qtyA !== qtyB || String(a?.unit || '') !== String(b?.unit || '')) status = 'changed';
    return {
      name: a?.name || b?.name || key,
      qtyA,
      unitA: a?.unit || '',
      qtyB,
      unitB: b?.unit || '',
      status,
    };
  }).sort((x, y) => x.name.localeCompare(y.name, 'he'));

  return {
    recipeId: rid,
    left: {
      versionId: aId,
      name: versions.find((v) => Number(v.id) === aId)?.name || left.activeVersion?.name || 'גרסה א',
    },
    right: {
      versionId: bId,
      name: versions.find((v) => Number(v.id) === bId)?.name || right.activeVersion?.name || 'גרסה ב',
    },
    rows,
  };
}

export async function renameRecipeVersion(versionId, name) {
  const vid = Number(versionId);
  const trimmed = sanitizeName(name, 40);
  if (!vid) throw new ValidationError('גרסה לא תקינה');
  if (!trimmed) throw new ValidationError('שם גרסה לא תקין');
  await db.recipeVersions.update(vid, { name: trimmed });
  return db.recipeVersions.get(vid);
}

export async function addRecipeVersion(recipeId, {
  name = '',
  copyFromVersionId = null,
  ingredients = null,
  setAsDefault = false,
} = {}) {
  const rid = Number(recipeId);
  if (!rid) throw new ValidationError('מתכון לא תקין');
  const recipe = await db.recipes.get(rid);
  if (!recipe) throw new ValidationError('מתכון לא נמצא');
  if (recipe.parentRecipeId) throw new ValidationError('לא ניתן ליצור גרסאות לתוספת לאחר הכנה');

  await ensureDefaultRecipeVersion(rid);
  const versions = await listRecipeVersions(rid);
  const nextOrder = versions.reduce((m, v) => Math.max(m, v.sortOrder ?? 0), 0) + 1;
  const label = sanitizeName(name, 40) || `גרסה ${nextOrder}`;

  const verId = await db.recipeVersions.add({
    recipeId: rid,
    name: label,
    sortOrder: nextOrder,
    isDefault: false,
    createdAt: new Date().toISOString(),
  });

  let sourceIngs = ingredients;
  if (!sourceIngs && copyFromVersionId) {
    const src = await getRecipe(rid, { versionId: copyFromVersionId, useDefaultVersion: false });
    sourceIngs = src?.activeVersion ? (src.ingredients || []) : [];
  } else if (!sourceIngs) {
    const def = await getRecipe(rid);
    sourceIngs = def?.ingredients || [];
  }
  sourceIngs = uniqueRecipeIngredientsByName(sourceIngs);

  let order = 0;
  for (const ing of sourceIngs) {
    const qty = ing.scaledQuantity != null ? Number(ing.scaledQuantity) : Number(ing.quantity);
    if (!Number.isFinite(qty) || qty <= 0) continue;
    order += 1;
    const kind = ing.unitKind || normalizeRecipeUnitKind(ing.unit);
    await db.recipeIngredients.add({
      recipeId: rid,
      recipeVersionId: verId,
      rawMaterialId: ing.rawMaterialId || null,
      name: sanitizeName(ing.name, 80) || 'חומר',
      quantity: roundQty(qty),
      unit: formatRecipeUnitKind(kind),
      unitKind: kind,
      sortOrder: order,
      priceSource: ing.priceSource === 'supplier' ? 'supplier' : 'max',
    });
  }

  if (setAsDefault) {
    await setDefaultRecipeVersion(rid, verId);
  }
  logAuditEvent({
    entityTable: 'recipeVersions',
    entityId: verId,
    action: 'create',
    snapshot: { recipeId: rid, name: label, setAsDefault: !!setAsDefault },
  });
  return verId;
}

/** שמירת כמויות מחושבות ממחשבון יחס כגרסה חדשה (הגרסה הישנה נשארת) */
export async function createRecipeVersionFromScaled(recipeId, scaledIngredients, {
  name = '',
  setAsDefault = false,
} = {}) {
  if (!scaledIngredients?.length) throw new ValidationError('אין חומרים לשמירה');
  return addRecipeVersion(recipeId, {
    name,
    ingredients: scaledIngredients,
    setAsDefault,
  });
}

/**
 * «שמור כמתכון חדש» ממחשבון היחס (מגרסה 670): מתכון נפרד עם הכמויות המחושבות,
 * באותה קטגוריה (או אחרת) ועם פרטי האפייה של המקורי. לא מקושר למוצרים של המקורי —
 * כדי שעלות מוצר לא תיספר פעמיים. המתכון המקורי לא משתנה.
 * @returns {Promise<number>} מזהה המתכון החדש
 */
export async function createRecipeFromScaled(sourceRecipeId, scaledIngredients, { name = '', categoryId = null } = {}) {
  const src = await db.recipes.get(Number(sourceRecipeId));
  if (!src) throw new ValidationError('המתכון המקורי לא נמצא');
  const rows = uniqueRecipeIngredientsByName(scaledIngredients || []).filter((ing) => {
    const qty = ing.scaledQuantity != null ? Number(ing.scaledQuantity) : Number(ing.quantity);
    return Number.isFinite(qty) && qty > 0;
  });
  if (!rows.length) throw new ValidationError('אין חומרים לשמירה');
  const recipeId = await addRecipe({
    categoryId: categoryId || src.categoryId,
    name,
    portionWeightGrams: src.portionWeightGrams ?? null,
    notes: src.notes || '',
    hasBaking: src.hasBaking,
    bakingProfileId: src.bakingProfileId,
    bakeTempC: src.bakeTempC,
    bakeTimeMinutes: src.bakeTimeMinutes,
    bakeSteamSeconds: src.bakeSteamSeconds,
    bakeDryMinutes: src.bakeDryMinutes,
    bakeOvenType: src.bakeOvenType,
  });
  const def = await ensureDefaultRecipeVersion(recipeId);
  let order = 0;
  for (const ing of rows) {
    order += 1;
    const qty = ing.scaledQuantity != null ? Number(ing.scaledQuantity) : Number(ing.quantity);
    const kind = ing.unitKind || normalizeRecipeUnitKind(ing.unit);
    await db.recipeIngredients.add({
      recipeId,
      recipeVersionId: def?.id || null,
      rawMaterialId: ing.rawMaterialId || null,
      name: sanitizeName(ing.name, 80) || 'חומר',
      quantity: roundQty(qty),
      unit: formatRecipeUnitKind(kind),
      unitKind: kind,
      sortOrder: order,
      priceSource: ing.priceSource === 'supplier' ? 'supplier' : 'max',
    });
  }
  await syncRecipePortionPresets(recipeId);
  await syncRawMaterialsActiveFromRecipes();
  return recipeId;
}

/** יש כבר מתכון בשם הזה? (להזהרה לפני שמירה) */
export async function recipeNameExists(name) {
  const key = String(name || '').trim().toLocaleLowerCase('he');
  if (!key) return false;
  return (await db.recipes.toArray()).some((r) => String(r.name || '').trim().toLocaleLowerCase('he') === key);
}

export async function deleteRecipeVersion(recipeId, versionId) {
  const rid = Number(recipeId);
  const vid = Number(versionId);
  const versions = await listRecipeVersions(rid);
  if (versions.length <= 1) throw new ValidationError('לא ניתן למחוק את הגרסה היחידה');
  const target = versions.find((v) => Number(v.id) === vid);
  if (!target) throw new ValidationError('גרסה לא נמצאה');

  await db.transaction('rw', db.recipeVersions, db.recipeIngredients, async () => {
    const ings = await db.recipeIngredients
      .where('recipeId').equals(rid)
      .filter((i) => Number(i.recipeVersionId) === vid)
      .toArray();
    for (const ing of ings) await db.recipeIngredients.delete(ing.id);
    await db.recipeVersions.delete(vid);
  });

  if (target.isDefault) {
    const remaining = await listRecipeVersions(rid);
    if (remaining[0]) await setDefaultRecipeVersion(rid, remaining[0].id);
  } else {
    await syncRecipePortionPresets(rid);
  }
}

export async function getRecipeForProduct(productId) {
  const pid = sanitizeProductId(productId);
  if (!pid) return null;
  const link = await db.recipeProductLinks.where('productId').equals(pid).first();
  if (link) return getRecipe(link.recipeId);
  const legacy = await db.recipes.where('linkedProductId').equals(pid).first();
  if (!legacy) return null;
  return getRecipe(legacy.id);
}

export async function addRecipe({
  categoryId, name, linkedProductId, linkedProductIds, linkedProductCategoryId, linkedProductCategoryIds,
  linkedProductGroupId, linkedProductGroupIds,
  yieldPortions, portionWeightGrams, showTotalAsPortions, notes,
  hasBaking, bakingProfileId, bakeTempC, bakeTimeMinutes, bakeSteamSeconds, bakeDryMinutes, bakeOvenType,
}) {
  const cid = sanitizeProductId(categoryId);
  const trimmed = sanitizeName(name, 80);
  if (!cid) throw new ValidationError('קטגוריה לא תקינה');
  if (!trimmed) throw new ValidationError('שם מתכון לא תקין');
  const inCat = await getRecipes(cid);
  const maxOrder = inCat.reduce((m, r) => Math.max(m, r.sortOrder ?? 0), 0);
  const portionG = portionWeightGrams != null && portionWeightGrams !== ''
    ? sanitizeQuantity(portionWeightGrams, { allowZero: false })
    : null;
  const baking = normalizeRecipeBakingFields({
    hasBaking, bakingProfileId, bakeTempC, bakeTimeMinutes, bakeSteamSeconds, bakeDryMinutes, bakeOvenType,
  });
  const recipeId = await db.recipes.add({
    categoryId: cid,
    name: trimmed,
    linkedProductId: null,
    linkedProductCategoryId: null,
    linkedProductGroupId: null,
    yieldPortions: DEFAULT_RECIPE_YIELD,
    portionWeightGrams: portionG,
    showTotalAsPortions: false,
    notes: String(notes || '').trim().slice(0, 4000),
    sortOrder: maxOrder + 1,
    ...baking,
  });
  const catIds = linkedProductCategoryIds?.length
    ? linkedProductCategoryIds
    : (linkedProductCategoryId ? [linkedProductCategoryId] : []);
  const groupIds = linkedProductGroupIds?.length
    ? linkedProductGroupIds
    : (linkedProductGroupId ? [linkedProductGroupId] : []);
  const pids = linkedProductIds?.length
    ? linkedProductIds
    : (linkedProductId ? [linkedProductId] : []);
  if (catIds.length) await setRecipeProductCategoryLinks(recipeId, catIds);
  if (groupIds.length) await setRecipeProductGroupLinks(recipeId, groupIds);
  if (pids.length) await setRecipeProductLinks(recipeId, pids);
  await ensureDefaultRecipeVersion(recipeId);
  await syncRecipePortionPresets(recipeId);
  logAuditEvent({
    entityTable: 'recipes',
    entityId: recipeId,
    action: 'create',
    snapshot: { name: trimmed, categoryId: cid },
  });
  return recipeId;
}

export async function updateRecipe(id, patch) {
  const rid = sanitizeProductId(id);
  if (!rid) throw new ValidationError('מתכון לא תקין');
  const data = { ...patch };
  if ('name' in data) {
    data.name = sanitizeName(data.name, 80);
    if (!data.name) throw new ValidationError('שם מתכון לא תקין');
  }
  if ('categoryId' in data) {
    data.categoryId = sanitizeProductId(data.categoryId);
    if (!data.categoryId) throw new ValidationError('קטגוריה לא תקינה');
  }
  if ('linkedProductId' in data) {
    data.linkedProductId = data.linkedProductId ? sanitizeProductId(data.linkedProductId) : null;
  }
  if ('linkedProductIds' in data) {
    await setRecipeProductLinks(rid, data.linkedProductIds);
    delete data.linkedProductIds;
  }
  if ('linkedProductCategoryIds' in data) {
    await setRecipeProductCategoryLinks(rid, data.linkedProductCategoryIds);
    delete data.linkedProductCategoryIds;
    data.linkedProductCategoryId = null;
  } else if ('linkedProductCategoryId' in data) {
    data.linkedProductCategoryId = data.linkedProductCategoryId
      ? sanitizeProductId(data.linkedProductCategoryId)
      : null;
  }
  if ('linkedProductGroupIds' in data) {
    await setRecipeProductGroupLinks(rid, data.linkedProductGroupIds);
    delete data.linkedProductGroupIds;
    data.linkedProductGroupId = null;
  } else if ('linkedProductGroupId' in data) {
    data.linkedProductGroupId = data.linkedProductGroupId
      ? sanitizeProductId(data.linkedProductGroupId)
      : null;
  }
  if ('portionWeightGrams' in data) {
    data.portionWeightGrams = data.portionWeightGrams != null && data.portionWeightGrams !== ''
      ? sanitizeQuantity(data.portionWeightGrams, { allowZero: false })
      : null;
  }
  data.yieldPortions = DEFAULT_RECIPE_YIELD;
  data.showTotalAsPortions = false;
  if ('hasBaking' in data || 'bakingProfileId' in data) {
    Object.assign(data, normalizeRecipeBakingFields(data));
  }
  if ('notes' in data) data.notes = String(data.notes || '').trim().slice(0, 4000);
  if ('prepSteps' in data) data.prepSteps = sanitizePrepSteps(data.prepSteps);
  if ('processParams' in data) data.processParams = sanitizeProcessParams(data.processParams);
  if (Object.keys(data).length) await db.recipes.update(rid, data);
  await syncRecipePortionPresets(rid);
  const next = await db.recipes.get(rid);
  logAuditEvent({
    entityTable: 'recipes',
    entityId: rid,
    action: 'update',
    snapshot: { name: next?.name, categoryId: next?.categoryId },
  });
}

export async function setRecipeOrder(categoryId, orderedIds) {
  const cid = sanitizeProductId(categoryId);
  await db.transaction('rw', db.recipes, async () => {
    for (let i = 0; i < orderedIds.length; i++) {
      await db.recipes.update(Number(orderedIds[i]), { sortOrder: i + 1, categoryId: cid });
    }
  });
}

export async function setRecipeIngredientOrder(recipeId, orderedIds) {
  const rid = sanitizeProductId(recipeId);
  await db.transaction('rw', db.recipeIngredients, async () => {
    for (let i = 0; i < orderedIds.length; i++) {
      await db.recipeIngredients.update(Number(orderedIds[i]), { sortOrder: i + 1, recipeId: rid });
    }
  });
}

export function scaleRecipeIngredients(ingredients, anchorIngredientId, targetQuantity) {
  const anchor = ingredients.find((i) => i.id === Number(anchorIngredientId));
  if (!anchor) throw new ValidationError('חומר בסיס לא נמצא');
  const baseQty = Number(anchor.quantity);
  const target = Number(targetQuantity);
  if (!baseQty || baseQty <= 0) throw new ValidationError('כמות בסיס לא תקינה');
  if (!target || target <= 0) throw new ValidationError('כמות יעד לא תקינה');
  const ratio = target / baseQty;
  return ingredients.map((ing) => ({
    ...ing,
    scaledQuantity: roundQty(Number(ing.quantity) * ratio),
  }));
}

/** @returns {{ totalKg: number, totalLiters: number }} */
export function computeRecipeIngredientsTotal(ingredients, { useScaled = false } = {}) {
  let totalKg = 0;
  let totalLiters = 0;
  for (const ing of ingredients || []) {
    const kind = ing.unitKind || normalizeRecipeUnitKind(ing.unit);
    const rawQty = useScaled && ing.scaledQuantity != null ? ing.scaledQuantity : ing.quantity;
    const qty = Number(rawQty);
    if (!qty || qty <= 0) continue;
    if (kind === 'g') totalKg += qty / 1000;
    else if (kind === 'l') totalLiters += qty;
    else totalKg += qty;
  }
  return { totalKg: roundQty(totalKg), totalLiters: roundQty(totalLiters) };
}

export function formatKgWeight(kg) {
  if (!kg || kg <= 0) return '';
  if (kg >= 1) return `${roundQty(kg)} ק"ג`;
  return `${Math.round(kg * 1000)} גרם`;
}

/** תצוגת כמות חומר גלם בשימוש — ק"ג/גרם או ליטר */
export function formatMaterialUsageQty(qty, unitKind) {
  const n = Number(qty);
  if (!Number.isFinite(n) || n <= 0) return '';
  if (unitKind === 'l') return `${formatDecimal(n)} ליטר`;
  return formatKgWeight(n) || `${formatDecimal(n)} ק"ג`;
}

function materialUsageDimension(unitKind) {
  return unitKind === 'l' ? 'l' : 'kg';
}

function canonicalMaterialUsageQty(qty, unitKind) {
  const n = Number(qty);
  if (!Number.isFinite(n) || n <= 0) return 0;
  if (unitKind === 'g') return n / 1000;
  return n;
}

/** מאחד שורת חומר גלם למפת שימוש (גרם+ק"ג לאותו חומר) */
export function addMaterialUsageToMap(map, line, ctx = null) {
  if (!map) return null;
  const rawQty = line?.scaledQuantity != null ? line.scaledQuantity : line?.quantity;
  const unitKind = line?.unitKind || normalizeRecipeUnitKind(line?.unit);
  const qty = roundQty(canonicalMaterialUsageQty(rawQty, unitKind));
  if (!(qty > 0)) return null;

  const resolved = ctx ? resolveRecipeIngredientMaterial(line, ctx) : { mat: null };
  const mat = resolved?.mat || null;
  const name = mat?.name || line?.name || 'חומר גלם';
  const rawMaterialId = mat?.id || (line?.rawMaterialId ? Number(line.rawMaterialId) : null);
  const dim = materialUsageDimension(unitKind);
  const key = rawMaterialId
    ? `id:${rawMaterialId}:${dim}`
    : `name:${normalizeMaterialKey(name)}:${dim}`;

  const prev = map.get(key);
  if (prev) {
    prev.totalQty = roundQty(prev.totalQty + qty);
    return prev;
  }

  const supplierCategoryId = mat?.supplierCategoryId || line?.supplierCategoryId || 0;
  const row = {
    key,
    rawMaterialId: rawMaterialId || null,
    name,
    unitKind: dim,
    unit: dim === 'l' ? 'ליטר' : 'ק"ג',
    totalQty: qty,
    supplierCategoryId,
    supplierCategoryName: line?.supplierCategoryName || 'ללא קטגוריה',
  };
  map.set(key, row);
  return row;
}

export function groupMaterialUsageByCategory(items) {
  const byCategory = new Map();
  for (const item of items || []) {
    const ck = item.supplierCategoryId || 0;
    if (!byCategory.has(ck)) {
      byCategory.set(ck, {
        categoryId: ck,
        categoryName: item.supplierCategoryName || 'ללא קטגוריה',
        items: [],
      });
    }
    byCategory.get(ck).items.push(item);
  }
  const categories = [...byCategory.values()].sort(
    (a, b) => a.categoryName.localeCompare(b.categoryName, 'he'),
  );
  for (const cat of categories) {
    cat.items.sort((a, b) => a.name.localeCompare(b.name, 'he'));
  }
  return categories;
}

/** תצוגת משקל יחידת חלוקה — ק"ג מעל 1 ק"ג, אחרת גרם */
export function formatSubdivisionWeight(grams) {
  const g = Number(grams) || 0;
  if (g <= 0) return '';
  if (g >= 1000) return `${roundQty(g / 1000)} ק"ג`;
  return `${Math.round(g)} גרם`;
}

/** המרת משקל חלוקה מק"ג לשמירה בגרמים */
export function gramsFromSubdivisionKg(kg) {
  const n = Number(kg);
  if (!n || n <= 0) return null;
  return sanitizeQuantity(n * 1000, { allowZero: false });
}

/** סיכום משקל: כולל (יבשים+נוזלים כק"ג), פירוט יבש/נוזל */
export function getRecipeWeightSummary(ingredients, options = {}) {
  const { totalKg, totalLiters } = computeRecipeIngredientsTotal(ingredients, options);
  const totalRecipeKg = roundQty(totalKg + totalLiters);
  const recipe = options.recipe;
  const weightText = totalRecipeKg > 0 ? formatKgWeight(totalRecipeKg) : '';
  const mainText = weightText
    ? (recipe ? `מנה אחת — ${weightText}` : weightText)
    : '';
  const breakdownParts = [];
  if (totalKg > 0) breakdownParts.push(`יבשים: ${formatKgWeight(totalKg)}`);
  if (totalLiters > 0) breakdownParts.push(`נוזלים: ${roundQty(totalLiters)} ליטר`);
  const breakdownText = breakdownParts.length ? `(${breakdownParts.join(' · ')})` : '';
  return {
    mainText,
    breakdownText,
    totalRecipeKg,
    dryKg: totalKg,
    liquidLiters: totalLiters,
  };
}

/** כמה יחידות חלוקה יוצאות ממנה אחת — לפי משקל יחידה */
export function computeRecipeProductUnits(totalRecipeKg, yieldPortions, unitWeightGrams) {
  const totalG = (Number(totalRecipeKg) || 0) * 1000;
  const unitG = Number(unitWeightGrams) || 0;
  const yieldP = Number(yieldPortions) || 1;
  if (totalG <= 0 || unitG <= 0 || yieldP <= 0) return null;
  const totalUnits = totalG / unitG;
  return {
    totalUnits: roundQty(totalUnits),
    unitsPerPortion: roundQty(totalUnits / yieldP),
  };
}

/** תשואת חלוקה למתכון — מנה אחת (משקל כולל) ויחידות לפי portionWeightGrams */
export function getRecipeProductYieldInfo(recipe, ingredients) {
  const summary = getRecipeWeightSummary(ingredients, { recipe });
  const unitG = Number(recipe?.portionWeightGrams) || 0;
  const yieldP = 1;
  const units = unitG > 0 && summary.totalRecipeKg > 0
    ? computeRecipeProductUnits(summary.totalRecipeKg, yieldP, unitG)
    : null;
  return { summary, unitG, yieldP, units };
}

/** יחס הקפצה לפי מספר יחידות חלוקה רצוי (בלי עיגול ביניים של totalUnits) */
export function recipeScaleRatioForProductCount(recipe, ingredients, targetProductCount) {
  const unitG = Number(recipe?.portionWeightGrams) || 0;
  const target = Number(targetProductCount);
  const totalG = recipeTotalWeightGrams(ingredients);
  if (!unitG || !Number.isFinite(target) || target <= 0 || totalG <= 0) return null;
  const exactTotalUnits = totalG / unitG;
  if (!Number.isFinite(exactTotalUnits) || exactTotalUnits <= 0) return null;
  const ratio = target / exactTotalUnits;
  return Number.isFinite(ratio) && ratio > 0 ? ratio : null;
}

/** הקפצת כמויות חומרי גלם לפי מספר מוצרים רצוי */
export function scaleRecipeIngredientsForProductCount(ingredients, recipe, targetProductCount) {
  const ratio = recipeScaleRatioForProductCount(recipe, ingredients, targetProductCount);
  if (ratio == null) return null;
  return (ingredients || []).map((ing) => ({
    ...ing,
    scaledQuantity: roundQty(Number(ing.quantity) * ratio),
  }));
}

export function formatRecipeIngredientsTotal(ingredients, options) {
  const { mainText, breakdownText } = getRecipeWeightSummary(ingredients, options);
  if (!mainText) return '';
  return breakdownText ? `${mainText} ${breakdownText}` : mainText;
}

export async function findOrCreateWordImportCategory() {
  const groups = await getRecipeGroups();
  let group = groups.find((g) => g.name === IMPORT_WORD_GROUP);
  if (!group) {
    const groupId = await addRecipeGroup({ name: IMPORT_WORD_GROUP, linkedCategoryGroupId: null });
    group = { id: groupId };
  }
  const subs = await getRecipeSubCategories(group.id);
  let sub = subs.find((s) => s.name === IMPORT_WORD_SUB);
  if (!sub) {
    const subId = await addRecipeSubCategory({
      groupId: group.id,
      name: IMPORT_WORD_SUB,
      linkedCategoryId: null,
    });
    sub = { id: subId };
  }
  return { groupId: group.id, subCategoryId: sub.id };
}

export async function findOrCreateImportMaterialsCategory() {
  const cats = await getSupplierCategories();
  const exact = cats.find((c) => String(c.name || '').trim() === IMPORT_MATERIALS_CAT);
  if (exact) return exact.id;
  // כפילות בשם דומה («יבוא ממתכון») — לא ליצור שורה חדשה
  const loose = cats.find((c) => {
    const n = String(c.name || '').trim();
    return /יי?בוא/.test(n) && /מתכו/.test(n);
  });
  if (loose) {
    if (String(loose.name || '').trim() !== IMPORT_MATERIALS_CAT) {
      await db.supplierCategories.update(loose.id, { name: IMPORT_MATERIALS_CAT });
    }
    return loose.id;
  }
  return addSupplierCategory(IMPORT_MATERIALS_CAT);
}

export async function ensureRawMaterialByName(name, { supplierCategoryId, unit }) {
  const trimmed = sanitizeName(name, 80);
  if (!trimmed) return null;
  const all = await db.rawMaterials.toArray();
  const key = normalizeMaterialKey(trimmed);
  const found = all.find((m) => normalizeMaterialKey(m.name) === key)
    || all.find((m) => getMaterialSynonyms(m).some((s) => normalizeMaterialKey(s) === key));
  if (found) return found.id;
  return addRawMaterial({
    supplierCategoryId,
    name: trimmed,
    unit: String(unit || 'ק"ג').trim().slice(0, 20),
    unitPrice: 0,
    supplierId: null,
  });
}

export function normalizeRecipeImportKey(name) {
  const s = sanitizeName(name, 80);
  return s ? s.toLocaleLowerCase('he') : '';
}

export async function getExistingRecipeNameKeys() {
  const rows = await db.recipes.toArray();
  return new Set(rows.map((r) => normalizeRecipeImportKey(r.name)).filter(Boolean));
}

export async function findRecipeByImportName(title) {
  const key = normalizeRecipeImportKey(title);
  if (!key) return null;
  const rows = await db.recipes.toArray();
  return rows.find((r) => normalizeRecipeImportKey(r.name) === key) || null;
}

export async function updateRecipeQuantitiesFromParsed(item) {
  const recipe = await findRecipeByImportName(item.title);
  if (!recipe) return { recipeId: null, ingredientsUpdated: 0, ingredientsAdded: 0 };
  const existing = await db.recipeIngredients.where('recipeId').equals(recipe.id).toArray();
  let ingredientsUpdated = 0;
  let ingredientsAdded = 0;
  for (const parsedIng of item.ingredients || []) {
    const key = normalizeMaterialKey(parsedIng.name);
    if (!key) continue;
    const match = existing.find((e) => normalizeMaterialKey(e.name) === key);
    const unitKind = parsedIng.unitKind || normalizeRecipeUnitKind(parsedIng.unit);
    const qty = sanitizeRecipeQuantity(parsedIng.quantity, { allowZero: false });
    if (qty == null) continue;
    if (match) {
      const patch = { quantity: qty };
      if (parsedIng.unitKind || parsedIng.unit) {
        patch.unitKind = unitKind;
        patch.unit = parsedIng.unit || formatRecipeUnitKind(unitKind);
      }
      await updateRecipeIngredient(match.id, patch);
      ingredientsUpdated += 1;
    } else {
      await addRecipeIngredient(recipe.id, {
        name: parsedIng.name,
        quantity: qty,
        unitKind,
        unit: parsedIng.unit,
      });
      ingredientsAdded += 1;
    }
  }
  return { recipeId: recipe.id, ingredientsUpdated, ingredientsAdded };
}

export async function importParsedRecipes(parsedRecipes, {
  groupId, subCategoryId, addRawMaterials = true, skipDuplicates = true,
  updateExistingQuantities = false,
} = {}) {
  let materialsCategoryId = null;
  if (addRawMaterials) {
    materialsCategoryId = await findOrCreateImportMaterialsCategory();
  }

  const wordLoc = await findOrCreateWordImportCategory();
  let imported = 0;
  let skipped = 0;
  let skippedDuplicate = 0;
  let quantitiesUpdated = 0;
  let failed = 0;
  let rawMaterialsAdded = 0;
  const existingMaterials = addRawMaterials ? await db.rawMaterials.toArray() : [];
  const materialNames = new Set(existingMaterials.map((m) => m.name));
  const dbExistingKeys = skipDuplicates ? await getExistingRecipeNameKeys() : new Set();
  const batchNameKeys = new Set();

  const resolveImportRecipeName = (rawTitle) => {
    let base = sanitizeName(rawTitle, 80) || 'מתכון ללא שם';
    let candidate = base;
    let key = normalizeRecipeImportKey(candidate);
    let n = 2;
    while (batchNameKeys.has(key)) {
      const suffix = ` (${n})`;
      const maxBase = Math.max(1, 80 - suffix.length);
      base = (sanitizeName(rawTitle, maxBase) || 'מתכון ללא שם').slice(0, maxBase);
      candidate = `${base}${suffix}`;
      key = normalizeRecipeImportKey(candidate);
      n += 1;
    }
    batchNameKeys.add(key);
    return candidate;
  };

  for (const item of parsedRecipes) {
    try {
      const nameKey = normalizeRecipeImportKey(item.title);
      const existsInDb = nameKey && dbExistingKeys.has(nameKey);
      if (existsInDb && updateExistingQuantities) {
        const result = await updateRecipeQuantitiesFromParsed(item);
        if (result.ingredientsUpdated + result.ingredientsAdded > 0) quantitiesUpdated += 1;
        else skipped += 1;
        continue;
      }
      if (skipDuplicates && existsInDb) {
        skippedDuplicate += 1;
        continue;
      }

      let gid = item.groupName
        ? await findOrCreateRecipeGroup(item.groupName)
        : (groupId || wordLoc.groupId);
      let subId = item.subName
        ? await findOrCreateRecipeSubCategory(gid, item.subName)
        : (subCategoryId || wordLoc.subCategoryId);
      if (!gid) gid = wordLoc.groupId;
      if (!subId) {
        const subs = await getRecipeSubCategories(gid);
        subId = subs[0]?.id || wordLoc.subCategoryId;
      }

      const recipeName = resolveImportRecipeName(item.title);
      const recipeId = await addRecipe({
        categoryId: subId,
        name: recipeName,
        notes: item.notes || '',
      });
      for (let ingIdx = 0; ingIdx < (item.ingredients || []).length; ingIdx++) {
        const ing = item.ingredients[ingIdx];
        const unitKind = ing.unitKind || normalizeRecipeUnitKind(ing.unit);
        let rawMaterialId = null;
        // שורת טקסט מהמתכון («תנור:», «משקל עוגה:», «מנוחה») — נשארת במתכון, לא נכנסת למחסן
        if (addRawMaterials && materialsCategoryId && !looksLikeRecipeTextNotMaterial(ing.name)) {
          const isNew = !materialNames.has(ing.name);
          rawMaterialId = await ensureRawMaterialByName(ing.name, {
            supplierCategoryId: materialsCategoryId,
            unit: ing.unit || formatRecipeUnitKind(unitKind),
          });
          if (isNew && rawMaterialId) {
            materialNames.add(ing.name);
            rawMaterialsAdded += 1;
          }
        }
        await addRecipeIngredient(recipeId, {
          rawMaterialId,
          name: ing.name,
          quantity: ing.quantity,
          unit: ing.unit || formatRecipeUnitKind(unitKind),
          unitKind,
          sortOrder: ingIdx + 1,
        });
      }
      imported += 1;
    } catch (err) {
      failed += 1;
      console.error('importParsedRecipes item failed:', item?.title, err);
    }
  }
  return { imported, skipped, skippedDuplicate, rawMaterialsAdded, quantitiesUpdated, failed };
}

export async function moveRecipesToCategory(recipeIds, categoryId) {
  const cid = sanitizeProductId(categoryId);
  if (!cid) throw new ValidationError('קטגוריה לא תקינה');
  const ids = [...new Set((recipeIds || []).map((id) => sanitizeProductId(id)).filter(Boolean))];
  if (!ids.length) throw new ValidationError('לא נבחרו מתכונים');
  await db.transaction('rw', db.recipes, async () => {
    const inCat = await getRecipes(cid);
    let maxOrder = inCat.reduce((m, r) => Math.max(m, r.sortOrder ?? 0), 0);
    for (const id of ids) {
      maxOrder += 1;
      await db.recipes.update(id, { categoryId: cid, sortOrder: maxOrder });
    }
  });
  return ids.length;
}

export async function deleteRecipe(id) {
  const rid = sanitizeProductId(id);
  if (!rid) return;
  const recipe = await db.recipes.get(rid);
  const parentId = recipe?.parentRecipeId ? Number(recipe.parentRecipeId) : null;
  const childRecipes = await getRecipeSubRecipes(rid);
  for (const child of childRecipes) {
    await deleteRecipe(child.id);
  }
  const recipePresets = await db.groupPortionPresets.filter((p) => p.sourceRecipeId === rid).toArray();
  await db.transaction(
    'rw',
    db.recipes,
    db.recipeIngredients,
    db.recipeVersions,
    db.recipeProductLinks,
    db.recipeProductCategoryLinks,
    db.recipeProductGroupLinks,
    db.groupPortionPresets,
    db.portionPresetIngredientSettings,
    async () => {
    await db.recipeIngredients.where('recipeId').equals(rid).delete();
    if (db.recipeVersions) await db.recipeVersions.where('recipeId').equals(rid).delete();
    await db.recipeProductLinks.where('recipeId').equals(rid).delete();
    await db.recipeProductCategoryLinks.where('recipeId').equals(rid).delete();
    await db.recipeProductGroupLinks.where('recipeId').equals(rid).delete();
    for (const p of recipePresets) {
      if (db.portionPresetIngredientSettings) {
        await db.portionPresetIngredientSettings.where('portionPresetId').equals(p.id).delete();
      }
      await db.groupPortionPresets.delete(p.id);
    }
    await db.recipes.delete(rid);
  });
  await syncRawMaterialsActiveFromRecipes();
  // אחרי מחיקת תוספת — מעדכנים את מנת המתכון הראשי
  if (parentId) await syncRecipePortionPresets(parentId);
  logAuditEvent({
    entityTable: 'recipes',
    entityId: rid,
    action: 'delete',
    snapshot: { name: recipe?.name || null },
  });
}

/** מוחק את כל המתכונים (רכיבים וקישורים) — קטגוריות וקבוצות נשארות */
export async function deleteAllRecipes() {
  await db.transaction('rw', db.recipes, db.recipeVersions, db.recipeIngredients, db.recipeProductLinks, db.recipeProductCategoryLinks, db.recipeProductGroupLinks, async () => {
    await db.recipeIngredients.clear();
    await db.recipeVersions?.clear?.();
    await db.recipeProductLinks.clear();
    await db.recipeProductCategoryLinks.clear();
    await db.recipeProductGroupLinks.clear();
    await db.recipes.clear();
  });
  await syncRawMaterialsActiveFromRecipes();
}

export async function updateRecipeIngredient(id, patch) {
  const iid = sanitizeProductId(id);
  if (!iid) return;
  const data = { ...patch };
  if ('name' in data) data.name = sanitizeName(data.name, 80);
  if ('quantity' in data) data.quantity = sanitizeRecipeQuantity(data.quantity, { allowZero: false });
  if ('unitKind' in data) {
    data.unitKind = normalizeRecipeUnitKind(data.unitKind);
    data.unit = formatRecipeUnitKind(data.unitKind);
  }
  if ('unit' in data && !('unitKind' in data)) {
    data.unitKind = normalizeRecipeUnitKind(data.unit);
    data.unit = formatRecipeUnitKind(data.unitKind);
  }
  if ('priceSource' in data) {
    data.priceSource = data.priceSource === 'supplier' ? 'supplier' : 'max';
    if (data.priceSource === 'max') data.rawMaterialId = null;
  }
  if ('rawMaterialId' in data) {
    data.rawMaterialId = data.rawMaterialId ? sanitizeProductId(data.rawMaterialId) : null;
  }
  await db.recipeIngredients.update(iid, data);
  const ing = await db.recipeIngredients.get(iid);
  if (ing?.recipeId) {
    await syncRecipePortionPresets(ing.recipeId);
    try {
      await syncProductCostFromRecipe(ing.recipeId);
    } catch {
      /* המתכון אינו משמש בהרכב מוצר */
    }
  }
  await syncRawMaterialsActiveFromRecipes();
}

export function getIngredientPriceSource(ing) {
  if (ing?.priceSource === 'max' || ing?.priceSource === 'supplier') return ing.priceSource;
  return ing?.rawMaterialId ? 'supplier' : 'max';
}

export function buildMaterialsByNameKey(materials) {
  const map = new Map();
  const add = (key, m) => {
    if (!key) return;
    if (!map.has(key)) map.set(key, []);
    const list = map.get(key);
    if (!list.some((x) => x.id === m.id)) list.push(m);
  };
  for (const m of materials || []) {
    add(normalizeMaterialKey(m.name), m);
    for (const syn of getMaterialSynonyms(m)) {
      add(normalizeMaterialKey(syn), m);
    }
  }
  // כרטיס אחד: כל השמות והכינויים בקבוצה רואים את כל השורות, כדי שהכוכב יקבע מחיר
  for (const { members } of clusterMaterialRows(materials)) {
    if (!members || members.length < 2) continue;
    const keys = new Set();
    for (const m of members) {
      const key = normalizeMaterialKey(m.name);
      if (key) keys.add(key);
      for (const syn of getMaterialSynonyms(m)) {
        const sk = normalizeMaterialKey(syn);
        if (sk) keys.add(sk);
      }
    }
    for (const key of keys) {
      for (const m of members) add(key, m);
    }
  }
  return map;
}

/** מזהי חומרי גלם שמופיעים במתכונים (לפי שיוך ישיר או התאמת שם) */
export async function getRecipeLinkedRawMaterialIds() {
  const [ings, materials] = await Promise.all([
    db.recipeIngredients.toArray(),
    db.rawMaterials.toArray(),
  ]);
  const byNameKey = buildMaterialsByNameKey(materials);
  const ids = new Set();
  for (const ing of ings) {
    if (ing.rawMaterialId) ids.add(Number(ing.rawMaterialId));
    const key = normalizeMaterialKey(ing.name);
    if (!key) continue;
    for (const m of byNameKey.get(key) || []) ids.add(m.id);
  }
  return ids;
}

/**
 * אריזות וחומרי ניקיון תמיד פעילים.
 * חומר גלם — המתג במסך העריכה; לא דורסים לפי שימוש במתכונים.
 */
export async function syncRawMaterialsActiveFromRecipes() {
  const [materials, categories] = await Promise.all([
    db.rawMaterials.toArray(),
    getSupplierCategories(),
  ]);
  const alwaysActiveCatIds = new Set(
    categories.filter((c) => isNonRecipeSupplierCategory(c)).map((c) => Number(c.id)),
  );
  const updates = [];
  for (const m of materials) {
    const alwaysActive = alwaysActiveCatIds.has(Number(m.supplierCategoryId)) || !!m.packagingKind;
    if (alwaysActive && m.active !== true) {
      updates.push(db.rawMaterials.update(m.id, { active: true }));
    }
  }
  if (updates.length) await Promise.all(updates);
}

export function sanitizeProcessedPricePerKg(value) {
  if (value == null || value === '') return null;
  const n = sanitizeMoney(value);
  return n > 0 ? n : null;
}

/** תפוקה אחרי עיבוד באחוזים (כמה ק״ג נשאר מכל 100 ק״ג שנקנו). 1–500 */
export function sanitizeProcessedYieldPct(value) {
  if (value == null || value === '') return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0 || n > 500) return null;
  return Math.round(n * 100) / 100;
}

/** שמן משקל של ליטר אחד (ברירת מחדל לשמן צמחי) */
export const OIL_KG_PER_LITER = 0.92;

/**
 * כמה ק"ג שוקל ליטר אחד של החומר — רק לחומר שנקנה לפי ליטר (שמן).
 * null = החומר נמדד בק"ג (ליטר נספר כק"ג, כמו קודם).
 */
export function sanitizeKgPerLiter(value) {
  if (value == null || value === '') return null;
  const n = Number(String(value).replace(',', '.'));
  if (!Number.isFinite(n) || n < 0.3 || n > 2) return null;
  return Math.round(n * 1000) / 1000;
}

/** מחיר לליטר לפי החשבונית — רק לחומר שנקנה לפי ליטר (האריזה בליטרים). */
export function getMaterialPricePerLiter(mat) {
  if (sanitizeKgPerLiter(mat?.kgPerLiter) == null) return null;
  // באריזה של חומר לפי ליטר, packageWeightGrams = ליטרים × 1000 (מ"ל)
  const perLiter = computePricePerKg(mat?.unitPrice, mat?.packageWeightGrams);
  if (perLiter != null) return perLiter;
  const unitPrice = Number(mat?.unitPrice) || 0;
  return unitPrice > 0 ? unitPrice : null;
}

/** ליטר → ק"ג: מחיר לק"ג = מחיר לליטר ÷ משקל ליטר */
export function pricePerKgFromPerLiter(perLiter, kgPerLiter) {
  const p = Number(perLiter);
  const d = sanitizeKgPerLiter(kgPerLiter);
  if (!d || !Number.isFinite(p) || p <= 0) return null;
  return Math.round((p / d) * 100) / 100;
}

/**
 * מחיר הרכישה ליחידת משקל, כמו שהוזן (לחומר לפי ליטר — מחיר לליטר).
 * להמרה לק"ג לחישוב עלות: getMaterialEffectivePricePerKg.
 */
export function getMaterialPurchasePricePerKg(mat) {
  const ppk = computePricePerKg(mat?.unitPrice, mat?.packageWeightGrams);
  if (ppk != null) return ppk;
  const unitPrice = Number(mat?.unitPrice) || 0;
  return unitPrice > 0 ? unitPrice : null;
}

/** חומרים כמו מים וקרח — עלות אפס אמיתית, לא מחיר חסר */
export function isFreeMaterial(mat) {
  return !!mat?.isFree;
}

/** מחיר קנייה לק״ג אמיתי (גם לחומר שנקנה לפי ליטר) */
function purchasePricePerRealKg(mat) {
  const ppk = getMaterialPurchasePricePerKg(mat);
  const kgPerLiter = sanitizeKgPerLiter(mat?.kgPerLiter);
  return kgPerLiter != null ? pricePerKgFromPerLiter(ppk, kgPerLiter) : ppk;
}

/**
 * מחיר לאחר עיבוד. כשיש יחס (תפוקה %) — נגזר ממחיר הקנייה, כך ששינוי מחיר קנייה
 * משנה את מחיר העיבוד ולא את היחס. בלי יחס — המחיר שנרשם ידנית.
 */
export function getMaterialProcessedPricePerKg(mat) {
  const yieldPct = sanitizeProcessedYieldPct(mat?.processedYieldPct);
  const purchase = purchasePricePerRealKg(mat);
  if (yieldPct != null && purchase > 0) return Math.round((purchase / (yieldPct / 100)) * 100) / 100;
  return sanitizeProcessedPricePerKg(mat?.processedPricePerKg);
}

/** כמה אבד בעיבוד: אחוז, ומשקל מכל ק״ג שנקנה. null כשאין מחיר עיבוד */
export function materialProcessingLoss(mat) {
  const processed = getMaterialProcessedPricePerKg(mat);
  const purchase = purchasePricePerRealKg(mat);
  if (!(processed > 0) || !(purchase > 0)) return null;
  const yieldPct = sanitizeProcessedYieldPct(mat?.processedYieldPct) ?? Math.round((purchase / processed) * 10000) / 100;
  const lossPct = Math.round((100 - yieldPct) * 100) / 100;
  return {
    yieldPct,
    lossPct,
    keptGramsPerKg: Math.round(yieldPct * 10),
    lostGramsPerKg: Math.round(lossPct * 10),
  };
}

export function getMaterialEffectivePricePerKg(mat) {
  if (isFreeMaterial(mat)) return 0;
  const processed = getMaterialProcessedPricePerKg(mat);
  if (processed != null) return processed;
  const kgPerLiter = sanitizeKgPerLiter(mat?.kgPerLiter);
  if (kgPerLiter != null) return pricePerKgFromPerLiter(getMaterialPricePerLiter(mat), kgPerLiter);
  return getMaterialPurchasePricePerKg(mat);
}

function materialComparisonPrice(mat) {
  return getMaterialEffectivePricePerKg(mat) ?? 0;
}

export function pickHighestPricedMaterial(offers) {
  if (!offers?.length) return null;
  return offers.reduce((best, m) => (
    materialComparisonPrice(m) > materialComparisonPrice(best) ? m : best
  ), offers[0]);
}

/** הצעת ספק שמסומנת כברירת מחדל למתכונים */
export function pickRecipeDefaultMaterial(offers) {
  if (!offers?.length) return null;
  return offers.find((m) => m.isRecipeDefault) || null;
}

/**
 * פותר חומר גלם לשורת מתכון.
 * priceSource=max → ברירת מחדל לספק אם סומנה, אחרת המחיר הגבוה ביותר.
 * priceSource=supplier → הצעה ספציפית (עקיפה במתכון).
 */
export function resolveRecipeIngredientMaterial(ing, { matById, byNameKey }) {
  const source = getIngredientPriceSource(ing);
  if (source === 'supplier' && ing.rawMaterialId) {
    const mat = matById.get(Number(ing.rawMaterialId));
    if (mat) return { mat, priceSource: 'supplier' };
  }
  const key = normalizeMaterialKey(ing.name);
  const offers = byNameKey.get(key) || [];
  const preferred = pickRecipeDefaultMaterial(offers);
  let mat = preferred || pickHighestPricedMaterial(offers);
  if (!mat && ing.rawMaterialId) mat = matById.get(Number(ing.rawMaterialId)) || null;
  return {
    mat,
    priceSource: 'max',
    usedRecipeDefault: !!preferred && mat && preferred.id === mat.id,
  };
}

/**
 * אלרגנים של רשימת רכיבים (מתכון) — מהסימון בחומרי הגלם. unreviewed = חומרים שעוד לא נבדקו.
 */
export function computeIngredientsAllergens(ingredients = [], materials = []) {
  const matById = new Map((materials || []).map((m) => [Number(m.id), m]));
  const byNameKey = buildMaterialsByNameKey(materials);
  const found = new Set();
  const mayFound = new Set();
  const unreviewed = new Set();
  for (const ing of ingredients || []) {
    const { mat } = resolveRecipeIngredientMaterial(ing, { matById, byNameKey });
    if (!mat?.allergensReviewedAt) unreviewed.add(String(mat?.name || ing?.name || '?'));
    for (const id of sanitizeProductAllergenIds(mat?.allergens)) found.add(id);
    for (const id of sanitizeProductAllergenIds(mat?.mayContain)) mayFound.add(id);
  }
  return {
    allergenIds: PRODUCT_ALLERGENS.map((a) => a.id).filter((id) => found.has(id)),
    mayContainIds: PRODUCT_ALLERGENS.map((a) => a.id).filter((id) => mayFound.has(id) && !found.has(id)),
    unreviewed: [...unreviewed],
    count: (ingredients || []).length,
  };
}

/** חומרים בלי מחיר — פעם אחת לכל חומר, עם מספר המתכונים שהוא בהם */
export function summarizeNoPriceMaterials(audit = []) {
  const map = new Map();
  for (const r of audit || []) {
    for (const i of r.issues || []) {
      if (i.kind !== 'no-price') continue;
      const row = map.get(i.materialId) || { materialId: i.materialId, name: i.materialName, recipes: [] };
      if (!row.recipes.includes(r.name)) row.recipes.push(r.name);
      map.set(i.materialId, row);
    }
  }
  return [...map.values()].sort((a, b) => b.recipes.length - a.recipes.length || a.name.localeCompare(b.name, 'he'));
}

/**
 * בדיקת תקינות מתכונים: רכיב בלי חומר גלם, חומר בלי מחיר, כמות 0, רכיב כפול, מתכון ריק.
 * @param {Array<{ id:number, name:string, ingredients:Array }>} recipes
 * @returns {Array<{ recipeId:number, name:string, issues:Array<{kind:string, text:string}> }>}
 */
export function auditRecipes(recipes = [], materials = []) {
  const matById = new Map((materials || []).map((m) => [Number(m.id), m]));
  const byNameKey = buildMaterialsByNameKey(materials);
  const out = [];
  for (const r of recipes || []) {
    const issues = [];
    const ings = r.ingredients || [];
    if (!ings.length) issues.push({ kind: 'empty', text: 'אין חומרי גלם במתכון' });
    const seen = new Map();
    for (const ing of ings) {
      const name = String(ing.name || '').trim();
      const key = normalizeMaterialKey(name);
      seen.set(key, (seen.get(key) || 0) + 1);
      if (!(Number(ing.quantity) > 0)) issues.push({ kind: 'qty', text: `«${name}» — בלי כמות` });
      const { mat } = resolveRecipeIngredientMaterial(ing, { matById, byNameKey });
      if (!mat) {
        issues.push({ kind: 'unlinked', text: `«${name}» — לא משויך לחומר גלם אצל ספק (העלות שלו 0)` });
      } else if (!isFreeMaterial(mat) && !((getMaterialEffectivePricePerKg(mat) || 0) > 0) && !(Number(mat.unitPrice) > 0)) {
        issues.push({ kind: 'no-price', text: `«${name}» — לחומר «${mat.name}» אין מחיר`, materialId: mat.id, materialName: mat.name });
      }
    }
    for (const [key, n] of seen) {
      if (key && n > 1) {
        const name = ings.find((i) => normalizeMaterialKey(i.name) === key)?.name || key;
        issues.push({ kind: 'dup', text: `«${name}» מופיע ${n} פעמים` });
      }
    }
    if (issues.length) out.push({ recipeId: r.id, name: r.name, issues });
  }
  return out.sort((a, b) => b.issues.length - a.issues.length || a.name.localeCompare(b.name, 'he'));
}

/** מסמן / מבטל הצעת ספק כברירת מחדל למתכונים (רק אחת לכל שם חומר) */
export async function setRawMaterialRecipeDefault(materialId, enabled = true) {
  const mid = sanitizeProductId(materialId);
  if (!mid) throw new ValidationError('חומר לא תקין');
  const mat = await db.rawMaterials.get(mid);
  if (!mat) throw new ValidationError('חומר לא נמצא');

  const all = await db.rawMaterials.toArray();
  const cluster = clusterMaterialRows(all).find((c) => c.members.some((m) => Number(m.id) === Number(mid)));
  const siblings = cluster?.members?.length ? cluster.members : [mat];

  await db.transaction('rw', db.rawMaterials, async () => {
    for (const sibling of siblings) {
      const next = enabled && sibling.id === mid;
      if (!!sibling.isRecipeDefault !== next) {
        await db.rawMaterials.update(sibling.id, { isRecipeDefault: next, updatedAt: localDateTimeISO() });
      }
    }
  });
  return mid;
}

export function computeIngredientLineCost(ing, mat) {
  const qty = Number(ing?.quantity) || 0;
  if (!mat || qty <= 0) return 0;
  const kind = ing.unitKind || normalizeRecipeUnitKind(ing.unit);
  // A litre is billed as a kilo — unless the material is bought by the litre (oil),
  // then litres are converted to kg by its weight per litre.
  const rate = getMaterialEffectivePricePerKg(mat) ?? (Number(mat.unitPrice) || 0);
  if (kind === 'l') {
    const kgPerLiter = sanitizeKgPerLiter(mat?.kgPerLiter);
    if (kgPerLiter != null) {
      // בלי מחיר עיבוד — מחיר הליטר מהחשבונית ישירות (בלי עיגול כפול)
      const processed = getMaterialProcessedPricePerKg(mat);
      const perLiter = processed == null && !isFreeMaterial(mat) ? getMaterialPricePerLiter(mat) : null;
      return roundQty(perLiter != null ? qty * perLiter : qty * kgPerLiter * rate);
    }
  }
  return roundQty(kind === 'g' ? (qty / 1000) * rate : qty * rate);
}

export async function computeRecipeMaterialsCost(ingredients, materials) {
  const mats = materials || await getRawMaterials();
  const matById = new Map(mats.map((m) => [m.id, m]));
  const byNameKey = buildMaterialsByNameKey(mats);
  let total = 0;
  for (const ing of ingredients || []) {
    const { mat } = resolveRecipeIngredientMaterial(ing, { matById, byNameKey });
    total += computeIngredientLineCost(ing, mat);
  }
  return roundQty(total);
}

export async function getMaterialsByIngredientName(name) {
  const key = normalizeMaterialKey(name);
  if (!key) return [];
  const all = await db.rawMaterials.toArray();
  return all.filter((m) => {
    if (normalizeMaterialKey(m.name) === key) return true;
    return getMaterialSynonyms(m).some((s) => normalizeMaterialKey(s) === key);
  });
}

async function syncRecipesAffectedByMaterial(materialId) {
  const mat = await db.rawMaterials.get(Number(materialId));
  if (!mat) return;
  // פריט אריזה — עלות האריזה של המוצרים שמשתמשים בו
  try {
    await syncProductsPackagingForMaterial(materialId);
  } catch { /* לא מפיל עדכון מחיר */ }
  // שם החומר + שמות נרדפים: שורת מתכון "גבינה לבנה 9%" מתומחרת לפי "גבינה 9%" דרך synonyms
  const keys = new Set([mat.name, ...(Array.isArray(mat.synonyms) ? mat.synonyms : [])]
    .map((n) => normalizeMaterialKey(n))
    .filter(Boolean));
  const allIngs = await db.recipeIngredients.toArray();
  const recipeIds = new Set();
  for (const ing of allIngs) {
    if (Number(ing.rawMaterialId) === Number(materialId)) recipeIds.add(ing.recipeId);
    else if (getIngredientPriceSource(ing) === 'max' && keys.has(normalizeMaterialKey(ing.name))) {
      recipeIds.add(ing.recipeId);
    }
  }
  // תוספת (תת-מתכון) נכללת בעלות של מתכון האב — לעדכן גם את מוצרי האב
  for (const rid of [...recipeIds]) {
    const r = await db.recipes.get(rid);
    if (r?.parentRecipeId) recipeIds.add(r.parentRecipeId);
  }
  for (const rid of recipeIds) {
    try {
      await syncProductCostFromRecipe(rid);
    } catch {
      /* no linked products */
    }
  }
  const affectedProductIds = new Set();
  const components = await db.productRecipeComponents.toArray();
  for (const comp of components) {
    if (recipeIds.has(comp.recipeId)) affectedProductIds.add(comp.productId);
  }
  // מוצרים שהחומר נכנס אליהם ישירות כמנה (בלי מתכון)
  if (db.productPortionComponents) {
    const portions = await db.productPortionComponents.toArray();
    for (const comp of portions) {
      if (Number(comp.rawMaterialId) === Number(materialId)) affectedProductIds.add(comp.productId);
    }
  }
  for (const pid of affectedProductIds) {
    try {
      await syncProductCostIfRecipesMode(pid);
    } catch {
      /* no product */
    }
  }
}

export async function addRecipeIngredient(recipeId, {
  rawMaterialId, name, quantity, unit, unitKind, sortOrder, priceSource, recipeVersionId = null,
}) {
  const rid = sanitizeProductId(recipeId);
  const trimmed = sanitizeName(name, 80);
  if (!rid) throw new ValidationError('מתכון לא תקין');
  if (!trimmed) throw new ValidationError('שם חומר לא תקין');
  const qty = sanitizeRecipeQuantity(quantity, { allowZero: false });
  let verId = recipeVersionId ? Number(recipeVersionId) : null;
  if (!verId) {
    const def = await ensureDefaultRecipeVersion(rid);
    verId = def?.id || null;
  }
  const existing = await db.recipeIngredients.where('recipeId').equals(rid).toArray();
  const inVersion = verId
    ? existing.filter((r) => Number(r.recipeVersionId) === Number(verId))
    : existing;
  const maxOrder = inVersion.reduce((m, r) => Math.max(m, r.sortOrder ?? 0), 0);
  const matId = rawMaterialId ? sanitizeProductId(rawMaterialId) : null;
  const kind = unitKind ? normalizeRecipeUnitKind(unitKind) : normalizeRecipeUnitKind(unit);
  const order = Number.isFinite(sortOrder) && sortOrder > 0 ? sortOrder : maxOrder + 1;
  const src = priceSource === 'supplier' ? 'supplier' : 'max';
  const ingId = await db.recipeIngredients.add({
    recipeId: rid,
    recipeVersionId: verId,
    rawMaterialId: src === 'supplier' && matId ? matId : null,
    name: trimmed,
    quantity: qty,
    unit: formatRecipeUnitKind(kind),
    unitKind: kind,
    sortOrder: order,
    priceSource: src,
  });
  await syncRecipePortionPresets(rid);
  try {
    await syncProductCostFromRecipe(rid);
  } catch {
    /* המתכון אינו משמש בהרכב מוצר */
  }
  await syncRawMaterialsActiveFromRecipes();
  return ingId;
}

export async function deleteRecipeIngredient(id) {
  const iid = sanitizeProductId(id);
  if (!iid) return;
  const ing = await db.recipeIngredients.get(iid);
  await db.recipeIngredients.delete(iid);
  if (ing?.recipeId) {
    await syncRecipePortionPresets(ing.recipeId);
    try {
      await syncProductCostFromRecipe(ing.recipeId);
    } catch {
      /* המתכון אינו משמש בהרכב מוצר */
    }
  }
  await syncRawMaterialsActiveFromRecipes();
}

/** מנה בקטלוג בלבד — מתכון בלי שיוך לקבוצת מוצרים (לא מופיע בתזרים לפי קבוצה) */
export const PORTION_CATALOG_ONLY_GROUP_ID = 0;

/** קבוצות מוצרים (קטגוריות כלליות) המושפעות משיוך מתכון למוצרים / קטגוריית מתכון */
export async function resolveCategoryGroupIdsForRecipe(recipe) {
  if (!recipe) return [];
  const groupIds = new Set();

  const directGroupIds = recipe.linkedProductGroupIds?.length
    ? recipe.linkedProductGroupIds
    : (recipe.linkedProductGroupId ? [recipe.linkedProductGroupId] : []);
  for (const gid of directGroupIds) {
    const n = Number(gid);
    if (n) groupIds.add(n);
  }

  const catIds = recipe.linkedProductCategoryIds?.length
    ? recipe.linkedProductCategoryIds
    : (recipe.linkedProductCategoryId ? [recipe.linkedProductCategoryId] : []);
  for (const cid of catIds) {
    const cat = await db.categories.get(Number(cid));
    if (cat?.groupId) groupIds.add(Number(cat.groupId));
  }

  const productIds = recipe.linkedProductIds?.length
    ? recipe.linkedProductIds
    : (recipe.linkedProductId ? [recipe.linkedProductId] : []);
  for (const pid of productIds) {
    const prod = await db.products.get(Number(pid));
    if (!prod?.categoryId) continue;
    const cat = await db.categories.get(prod.categoryId);
    if (cat?.groupId) groupIds.add(Number(cat.groupId));
  }

  // נפילה לקטגוריית המתכון עצמה (קישור לקבוצת מוצרים / קטגוריית מוצר)
  if (recipe.categoryId) {
    const recipeCat = await db.recipeCategories.get(Number(recipe.categoryId));
    if (recipeCat) {
      if (recipeCat.linkedCategoryId) {
        const productCat = await db.categories.get(Number(recipeCat.linkedCategoryId));
        if (productCat?.groupId) groupIds.add(Number(productCat.groupId));
      }
      if (recipeCat.groupId) {
        const recipeGroup = await db.recipeGroups.get(Number(recipeCat.groupId));
        if (recipeGroup?.linkedCategoryGroupId) {
          groupIds.add(Number(recipeGroup.linkedCategoryGroupId));
        }
      }
    }
  }

  return [...groupIds];
}

/** בניית שדות מנה לתזרים ממתכון — המתכון + תוספות לאחר הכנה = מנה אחת */
export function buildRecipePortionPresetFields(recipe, ingredients = [], { hasAdditions = false } = {}) {
  if (!recipe) return null;
  const totalG = recipeTotalWeightGrams(ingredients);
  let weightKg = totalG > 0 ? sanitizePortionSize(totalG / 1000) : null;
  if (weightKg == null) weightKg = 0.001;
  const unitG = Number(recipe.portionWeightGrams) || 0;
  let extra = hasAdditions ? 'מנה אחת · כולל תוספת לאחר הכנה' : 'מנה אחת';
  if (totalG <= 0) {
    extra = hasAdditions ? 'מנה אחת · כולל תוספת · ללא משקל' : 'ללא משקל מחושב';
  } else if (unitG > 0) {
    const units = computeRecipeProductUnits(weightKg, 1, unitG);
    const countStr = units
      ? formatRecipeQuantity(units.totalUnits)
      : formatRecipeQuantity(totalG / unitG);
    const unitPart = `${countStr} יחידות × ${formatSubdivisionWeight(unitG)}`;
    extra = hasAdditions ? `מנה אחת · כולל תוספת · ${unitPart}` : unitPart;
  }
  return {
    name: recipe.name,
    weight: weightKg,
    extra,
  };
}

async function clearRecipePortionPresets(recipeId) {
  const rid = sanitizeProductId(recipeId);
  if (!rid) return;
  const existing = await db.groupPortionPresets
    .filter((p) => Number(p.sourceRecipeId) === rid)
    .toArray();
  for (const row of existing) {
    await deletePortionPresetIngredientSettings(row.id);
    if (db.portionPresetLinks) {
      await db.portionPresetLinks.where('portionPresetId').equals(row.id).delete();
    }
    await db.groupPortionPresets.delete(row.id);
  }
}

/** סנכרון מנות מתכון לרשימת המנות — מתכון ראשי + תוספות = מנה אחת */
export async function syncRecipePortionPresets(recipeId) {
  const rid = sanitizeProductId(recipeId);
  if (!rid) return;
  const recipe = await getRecipe(rid);
  if (!recipe) return;

  // תוספת לאחר הכנה אינה מנה נפרדת — נכללת במנת המתכון הראשי
  if (recipe.parentRecipeId) {
    await clearRecipePortionPresets(rid);
    await syncRecipePortionPresets(recipe.parentRecipeId);
    return;
  }

  const additions = await getRecipeSubRecipes(rid);
  const costingIngredients = await getRecipeCostingIngredients(recipe);
  const groupIds = await resolveCategoryGroupIdsForRecipe(recipe);
  const presetData = buildRecipePortionPresetFields(recipe, costingIngredients, {
    hasAdditions: additions.length > 0,
  });
  if (!presetData) return;

  const existing = await db.groupPortionPresets.filter((p) => p.sourceRecipeId === rid).toArray();
  const targetGroups = groupIds.length
    ? new Set(groupIds)
    : new Set([PORTION_CATALOG_ONLY_GROUP_ID]);

  for (const row of existing) {
    if (!targetGroups.has(Number(row.categoryGroupId))) {
      await deletePortionPresetIngredientSettings(row.id);
      if (db.portionPresetLinks) {
        await db.portionPresetLinks.where('portionPresetId').equals(row.id).delete();
      }
      await db.groupPortionPresets.delete(row.id);
    }
  }

  const freshExisting = await db.groupPortionPresets.filter((p) => p.sourceRecipeId === rid).toArray();
  for (const gid of targetGroups) {
    const row = freshExisting.find((p) => Number(p.categoryGroupId) === Number(gid));
    if (row) {
      await db.groupPortionPresets.update(row.id, { ...presetData, sourceRecipeId: rid });
    } else {
      const groupPresets = await db.groupPortionPresets
        .where('categoryGroupId')
        .equals(gid)
        .toArray();
      const maxOrder = groupPresets.reduce((m, p) => Math.max(m, p.sortOrder ?? 0), 0);
      await db.groupPortionPresets.add({
        categoryGroupId: gid,
        ...presetData,
        sourceRecipeId: rid,
        sortOrder: maxOrder + 1,
      });
    }
  }
}

/** סנכרון כל המתכונים — לשדרוג / תיקון נתונים */
export async function syncAllRecipePortionPresets() {
  const recipes = await db.recipes.toArray();
  // קודם מנקים מנות נפרדות של תוספות, ואז מסנכרנים רק מתכונים ראשיים
  for (const r of recipes) {
    if (r.parentRecipeId) await clearRecipePortionPresets(r.id);
  }
  for (const r of recipes) {
    if (!r.parentRecipeId) await syncRecipePortionPresets(r.id);
  }
}

export async function deletePortionPresetIngredientSettings(portionPresetId) {
  const pid = Number(portionPresetId);
  if (!pid || !db.portionPresetIngredientSettings) return;
  await db.portionPresetIngredientSettings.where('portionPresetId').equals(pid).delete();
}

/** נתוני טופס רכיבי מנה — רכיבי מתכון (כולל תוספות לאחר הכנה) + ספקים + הגדרות */
export async function getPortionPresetIngredientsFormData(portionPresetId) {
  const preset = await db.groupPortionPresets.get(Number(portionPresetId));
  if (!preset?.sourceRecipeId) throw new ValidationError('מנה לא מקושרת למתכון');

  const rid = Number(preset.sourceRecipeId);
  const recipe = await getRecipe(rid);
  const costingIngredients = recipe
    ? await getRecipeCostingIngredients(recipe)
    : await db.recipeIngredients.where('recipeId').equals(rid).toArray();
  const [materials, suppliers, existingSettings] = await Promise.all([
    getRawMaterials(),
    getSuppliers(),
    db.portionPresetIngredientSettings
      ? db.portionPresetIngredientSettings.where('portionPresetId').equals(preset.id).toArray()
      : Promise.resolve([]),
  ]);

  const ingredients = costingIngredients.slice().sort((a, b) =>
    (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.id - b.id);
  const supMap = new Map(suppliers.map((s) => [s.id, s.name]));
  const byNameKey = buildMaterialsByNameKey(materials);
  const settingsMap = new Map(existingSettings.map((s) => [Number(s.recipeIngredientId), s]));

  return {
    presetName: preset.name,
    rows: ingredients.map((ing) => {
    const key = normalizeMaterialKey(ing.name);
    const offers = (byNameKey.get(key) || [])
      .filter((m) => m.active !== false)
      .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.id - b.id);
    const setting = settingsMap.get(ing.id) || {};
    const supplierOptions = offers.map((m) => ({
      id: m.id,
      supplierId: m.supplierId,
      supplierName: supMap.get(m.supplierId) || 'ללא ספק',
      label: `${supMap.get(m.supplierId) || 'ללא ספק'} — ${m.name}`,
    }));
    let rawMaterialId = setting.rawMaterialId ? Number(setting.rawMaterialId) : null;
    if (rawMaterialId && !offers.some((m) => m.id === rawMaterialId)) rawMaterialId = null;
    if (!rawMaterialId && ing.rawMaterialId && offers.some((m) => m.id === Number(ing.rawMaterialId))) {
      rawMaterialId = Number(ing.rawMaterialId);
    }
    if (!rawMaterialId && offers.length === 1) rawMaterialId = offers[0].id;
    return {
      recipeIngredientId: ing.id,
      name: ing.name,
      quantity: ing.quantity,
      unit: ing.unit || '',
      packagingPortionCount: setting.packagingPortionCount ?? '',
      rawMaterialId,
      supplierOptions,
    };
  }),
  };
}

export async function savePortionPresetIngredientSettings(portionPresetId, rows) {
  const pid = Number(portionPresetId);
  const preset = await db.groupPortionPresets.get(pid);
  if (!preset?.sourceRecipeId) throw new ValidationError('מנה לא מקושרת למתכון');
  if (!db.portionPresetIngredientSettings) return;

  const recipe = await getRecipe(Number(preset.sourceRecipeId));
  const costingIngredients = recipe
    ? await getRecipeCostingIngredients(recipe)
    : await db.recipeIngredients.where('recipeId').equals(Number(preset.sourceRecipeId)).toArray();
  const validIngredientIds = new Set(costingIngredients.map((i) => i.id));
  const materials = await getRawMaterials();
  const matIds = new Set(materials.map((m) => m.id));

  await db.transaction('rw', db.portionPresetIngredientSettings, async () => {
    await db.portionPresetIngredientSettings.where('portionPresetId').equals(pid).delete();
    for (const row of rows || []) {
      const recipeIngredientId = Number(row.recipeIngredientId);
      if (!validIngredientIds.has(recipeIngredientId)) continue;
      const packagingRaw = row.packagingPortionCount;
      const packagingPortionCount = packagingRaw === '' || packagingRaw == null
        ? null
        : sanitizePortionCount(packagingRaw, { min: 0.1 });
      let rawMaterialId = row.rawMaterialId ? Number(row.rawMaterialId) : null;
      if (rawMaterialId && !matIds.has(rawMaterialId)) rawMaterialId = null;
      if (packagingPortionCount == null && !rawMaterialId) continue;
      await db.portionPresetIngredientSettings.add({
        portionPresetId: pid,
        recipeIngredientId,
        packagingPortionCount,
        rawMaterialId,
      });
    }
  });
}

/** מזהי מוצרים המקושרים למתכון — לפי קבוצה / קטגוריה / מוצרים ספציפיים */
export async function resolveRecipeLinkedProductIds(recipe, productCatalog = null) {
  if (!recipe) return [];
  const groupIds = recipe.linkedProductGroupIds?.length
    ? recipe.linkedProductGroupIds
    : (recipe.linkedProductGroupId ? [recipe.linkedProductGroupId] : []);
  if (groupIds.length) {
    const ids = new Set();
    for (const gid of groupIds) {
      if (productCatalog) {
        collectProductIdsFromCatalogScope(productCatalog, { groupId: gid }).forEach((id) => ids.add(id));
      } else {
        const categories = await db.categories.where('groupId').equals(Number(gid)).toArray();
        for (const cat of categories) {
          const prods = await db.products.where('categoryId').equals(cat.id).toArray();
          for (const p of prods) {
            if (p.active !== false) ids.add(p.id);
          }
        }
      }
    }
    return [...ids];
  }
  const catIds = recipe.linkedProductCategoryIds?.length
    ? recipe.linkedProductCategoryIds
    : (recipe.linkedProductCategoryId ? [recipe.linkedProductCategoryId] : []);
  if (catIds.length) {
    const ids = new Set();
    for (const cid of catIds) {
      if (productCatalog) {
        collectProductIdsFromCatalogScope(productCatalog, { categoryId: cid }).forEach((id) => ids.add(id));
      } else {
        const prods = await db.products.where('categoryId').equals(Number(cid)).toArray();
        for (const p of prods) {
          if (p.active !== false) ids.add(p.id);
        }
      }
    }
    return [...ids];
  }
  const links = recipe.linkedProductIds?.length
    ? recipe.linkedProductIds
    : (recipe.linkedProductId ? [recipe.linkedProductId] : []);
  return links.map(Number).filter(Boolean);
}

export function collectProductIdsFromCatalogScope(productCatalog, { groupId, categoryId } = {}) {
  const ids = [];
  const pushCat = (cat) => {
    if (categoryId && Number(cat.id) !== Number(categoryId)) return;
    for (const p of cat.products || []) ids.push(p.id);
  };
  if (groupId) {
    const group = productCatalog.groups.find((g) => Number(g.id) === Number(groupId));
    if (group) for (const cat of group.categories) pushCat(cat);
    return ids;
  }
  if (categoryId) {
    for (const group of productCatalog.groups) {
      for (const cat of group.categories) pushCat(cat);
    }
    for (const cat of productCatalog.ungrouped || []) pushCat(cat);
  }
  return ids;
}

export function inferRecipeProductLinkScope(recipe) {
  if (recipe?.linkedProductGroupIds?.length) return 'group';
  if (recipe?.linkedProductCategoryIds?.length) return 'category';
  if (recipe?.linkedProductIds?.length) return 'product';
  if (recipe?.linkedProductGroupId) return 'group';
  if (recipe?.linkedProductCategoryId) return 'category';
  return '';
}

export function isProductRecipesCostSource(product) {
  return sanitizeRawMaterialsCostSource(product?.rawMaterialsCostSource) === 'recipes';
}

/**
 * מסנכרן מוצרים שמשתמשים במתכון לפי הרכב המוצר ומשקל הרכיב.
 * אין לשמור את עלות המתכון המלאה ישירות במוצר: אותו מתכון עשוי להיכלל
 * במוצר בכמות חלקית, ולעיתים המוצר מורכב מכמה מתכונים.
 */
export async function syncProductCostFromRecipe(recipeId) {
  const recipe = await getRecipe(recipeId);
  if (!recipe) throw new ValidationError('מתכון לא נמצא');
  const productIds = new Set(await resolveRecipeLinkedProductIds(recipe));
  const components = await db.productRecipeComponents.where('recipeId').equals(recipe.id).toArray();
  for (const component of components) productIds.add(component.productId);
  if (!productIds.size) throw new ValidationError('אין מוצרים מקושרים');

  let lastCost = 0;
  for (const pid of productIds) {
    const product = await db.products.get(pid);
    if (!isProductRecipesCostSource(product)) continue;
    lastCost = await syncProductCostFromComposition(pid);
  }
  return lastCost;
}

/** משקל כולל של מתכון בגרמים (יבשים + נוזלים כק"ג) */
export function recipeTotalWeightGrams(ingredients, { useScaled = false } = {}) {
  const { totalKg, totalLiters } = computeRecipeIngredientsTotal(ingredients, { useScaled });
  return Math.round((totalKg + totalLiters) * 1000);
}

/** משקל הרכב ששווה לאצווה השלמה (ברירת המחדל במסך המוצר), לא כמות ליחידה */
export function isFullRecipeCompositionWeight(weightGrams, recipeTotalG) {
  const w = Number(weightGrams);
  const total = Number(recipeTotalG);
  if (!(w > 0) || !(total > 0)) return false;
  const tol = Math.max(2, total * 0.02);
  return Math.abs(w - total) <= tol;
}

/**
 * משקל המתכון ליחידת מוצר אחת (גרם) בחישוב שימוש בחומרי גלם.
 * משקל הרכב מותאם אישית גובר; ברירת מחדל של אצווה שלמה עוברת ליחידת חלוקה
 * או למשקל יחידת המוצר — כדי לא להכפיל אצווה × מספר עוגות.
 */
export function resolveRecipeUsagePerUnitGrams({
  weightGrams,
  recipeTotalG,
  portionWeightGrams,
  productUnitWeightKg = 0,
  soleComponent = false,
} = {}) {
  const stored = Number(weightGrams);
  const total = Number(recipeTotalG) || 0;
  const portionG = Number(portionWeightGrams) || 0;
  const productUnitG = soleComponent && Number(productUnitWeightKg) > 0
    ? Number(productUnitWeightKg) * 1000
    : 0;
  const hasStored = Number.isFinite(stored) && stored > 0;
  const fullBatch = !hasStored || isFullRecipeCompositionWeight(stored, total);

  if (hasStored && !fullBatch) return stored;
  if (portionG > 0) return portionG;
  if (productUnitG > 0) return productUnitG;
  if (hasStored) return stored;
  return total > 0 ? total : 0;
}

/** קנה מידה לרכיבי מתכון לפי משקל יעד בגרמים */
export function scaleIngredientsToTargetGrams(ingredients, targetGrams) {
  const totalG = recipeTotalWeightGrams(ingredients);
  if (!totalG || !targetGrams || targetGrams <= 0) {
    return (ingredients || []).map((ing) => ({ ...ing, scaledQuantity: ing.quantity }));
  }
  const ratio = targetGrams / totalG;
  return (ingredients || []).map((ing) => ({
    ...ing,
    scaledQuantity: roundQty(Number(ing.quantity) * ratio),
  }));
}

function ingredientsWithScaledQuantity(ingredients) {
  return (ingredients || []).map((ing) => (
    ing.scaledQuantity != null ? { ...ing, quantity: ing.scaledQuantity } : ing
  ));
}

/** חומרי המתכון לחישוב משקל/עלות, כולל תוספות לאחר הכנה. */
export async function getRecipeCostingIngredients(recipe) {
  const ingredients = [...(recipe?.ingredients || [])];
  if (!recipe?.id || recipe.parentRecipeId) return ingredients;
  const additions = await getRecipeSubRecipes(recipe.id);
  for (const addition of additions) {
    const fullAddition = await getRecipe(addition.id);
    ingredients.push(...(fullAddition?.ingredients || []));
  }
  return ingredients;
}

/**
 * חומרי מתכון כרכיב בהרכב מוצר, כשהמשקל שנרשם הוא המסה הכוללת.
 * - תוספת (מרגרינה שנכנסת אחרי המיקסר) היא חלק מהבצק: תוספת לבדה = מתכון הבסיס + התוספת.
 * - שניהם רשומים בהרכב = חלוקה ידנית: כל אחד רק החומרים שלו, בלי לספור את התוספת פעמיים.
 * @param {number[]} recipeIds כל המתכונים שבהרכב של אותו מוצר
 */
export async function getCompositionIngredients(recipe, recipeIds = []) {
  if (!recipe) return [];
  const inProduct = new Set(recipeIds.map(Number));
  if (recipe.parentRecipeId) {
    const own = [...(recipe.ingredients || [])];
    if (inProduct.has(Number(recipe.parentRecipeId))) return own;
    const base = await getRecipe(recipe.parentRecipeId);
    return [...(base?.ingredients || []), ...own];
  }
  const ingredients = [...(recipe.ingredients || [])];
  for (const addition of await getRecipeSubRecipes(recipe.id)) {
    if (inProduct.has(Number(addition.id))) continue;
    ingredients.push(...((await getRecipe(addition.id))?.ingredients || []));
  }
  return ingredients;
}

/** עלות חומרי גלם — אופציונלית רק מחירי ספק */
export async function computeRecipeMaterialsCostFiltered(ingredients, materials, { supplierOnly = false } = {}) {
  const mats = materials || await getRawMaterials();
  const matById = new Map(mats.map((m) => [m.id, m]));
  const byNameKey = buildMaterialsByNameKey(mats);
  let total = 0;
  for (const ing of ingredientsWithScaledQuantity(ingredients)) {
    const { mat } = resolveRecipeIngredientMaterial(ing, { matById, byNameKey });
    // supplierOnly used to skip any line whose ingredient wasn't explicitly pinned to a
    // specific supplier offer (priceSource==='supplier') — but ingredients are added
    // without pinning a supplier by default (js/screens/recipes.js add-ingredient flow
    // always saves priceSource:'max', rawMaterialId:null), so this silently zeroed or
    // partially-omitted the "recommended cost" for nearly every recipe. That total is
    // written straight into product.rawMaterialsCost by the "apply recommended cost"
    // button, so it understated real material cost / overstated margin. Use the same
    // auto-selected material price as the full cost for any unpinned line instead of
    // dropping it — recommended cost now only differs from full cost when a line's
    // manually pinned supplier price differs from the auto-selected one.
    if (!mat) continue;
    total += computeIngredientLineCost(ing, mat);
  }
  return roundQty(total);
}

export async function getProductRecipeComponents(productId) {
  const pid = sanitizeProductId(productId);
  if (!pid) return [];
  const rows = await db.productRecipeComponents.where('productId').equals(pid).toArray();
  rows.sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.id - b.id);
  return rows;
}

export async function addProductRecipeComponent({ productId, recipeId, weightGrams, notes }) {
  const pid = sanitizeProductId(productId);
  const rid = sanitizeProductId(recipeId);
  if (!pid || !rid) throw new ValidationError('שיוך לא תקין');
  const recipe = await db.recipes.get(rid);
  if (!recipe) throw new ValidationError('מתכון לא נמצא');
  const dup = await db.productRecipeComponents
    .where('[productId+recipeId]')
    .equals([pid, rid])
    .first();
  if (dup) throw new ValidationError('מתכון כבר ברכיבי המוצר');
  const maxOrder = await nextProductCompositionSortOrder(pid);
  const wg = weightGrams != null && weightGrams !== ''
    ? sanitizeQuantity(weightGrams, { allowZero: false })
    : null;
  const id = await db.productRecipeComponents.add({
    productId: pid,
    recipeId: rid,
    weightGrams: wg,
    notes: String(notes || '').trim().slice(0, 500),
    sortOrder: maxOrder,
  });
  // Keep recipe↔product association in sync so links show in recipes / portions / flows
  await ensureRecipeProductLink(rid, pid);
  return id;
}

export async function updateProductRecipeComponent(id, patch) {
  const cid = sanitizeProductId(id);
  if (!cid) return;
  const data = { ...patch };
  if ('weightGrams' in data) {
    data.weightGrams = data.weightGrams != null && data.weightGrams !== ''
      ? sanitizeQuantity(data.weightGrams, { allowZero: false })
      : null;
  }
  if ('notes' in data) data.notes = String(data.notes || '').trim().slice(0, 500);
  if (Object.keys(data).length) await db.productRecipeComponents.update(cid, data);
}

export async function deleteProductRecipeComponent(id) {
  const cid = sanitizeProductId(id);
  if (cid) await db.productRecipeComponents.delete(cid);
}

export async function getProductPortionComponents(productId) {
  const pid = sanitizeProductId(productId);
  if (!pid || !db.productPortionComponents) return [];
  const rows = await db.productPortionComponents.where('productId').equals(pid).toArray();
  rows.sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.id - b.id);
  return rows;
}

async function nextProductCompositionSortOrder(productId) {
  const [recipes, portions] = await Promise.all([
    getProductRecipeComponents(productId),
    getProductPortionComponents(productId),
  ]);
  return Math.max(
    0,
    ...recipes.map((r) => r.sortOrder ?? 0),
    ...portions.map((r) => r.sortOrder ?? 0),
  ) + 1;
}

export function portionMaterialDefaultWeightGrams(mat) {
  const kg = Number(mat?.portionWeightKg);
  if (!Number.isFinite(kg) || kg <= 0) return null;
  return Math.round(kg * 1000);
}

export function computePortionComponentCost(mat, weightGrams) {
  const grams = Number(weightGrams) || 0;
  if (grams <= 0 || !mat) return 0;
  const perKg = getMaterialEffectivePricePerKg(mat);
  if (perKg == null) return 0;
  return roundQty((grams / 1000) * perKg);
}

export async function addProductPortionComponent({ productId, rawMaterialId, weightGrams, notes }) {
  const pid = sanitizeProductId(productId);
  const mid = sanitizeProductId(rawMaterialId);
  if (!pid || !mid) throw new ValidationError('שיוך לא תקין');
  if (!db.productPortionComponents) throw new ValidationError('טבלת מנות לא זמינה — רענן את האפליקציה');
  const mat = await db.rawMaterials.get(mid);
  if (!mat) throw new ValidationError('חומר גלם לא נמצא');
  if (!mat.isPortion) throw new ValidationError('החומר אינו מסומן כמנה');
  const dup = await db.productPortionComponents
    .where('[productId+rawMaterialId]')
    .equals([pid, mid])
    .first();
  if (dup) throw new ValidationError('מנה כבר ברכיבי המוצר');
  const defaultG = portionMaterialDefaultWeightGrams(mat);
  const wg = weightGrams != null && weightGrams !== ''
    ? sanitizeQuantity(weightGrams, { allowZero: false })
    : defaultG;
  if (wg == null || wg <= 0) throw new ValidationError('הגדר משקל מנה (גרם או ק"ג)');
  const sortOrder = await nextProductCompositionSortOrder(pid);
  return db.productPortionComponents.add({
    productId: pid,
    rawMaterialId: mid,
    weightGrams: wg,
    notes: String(notes || '').trim().slice(0, 500),
    sortOrder,
  });
}

export async function updateProductPortionComponent(id, patch) {
  const cid = sanitizeProductId(id);
  if (!cid || !db.productPortionComponents) return;
  const data = { ...patch };
  if ('weightGrams' in data) {
    data.weightGrams = data.weightGrams != null && data.weightGrams !== ''
      ? sanitizeQuantity(data.weightGrams, { allowZero: false })
      : null;
    if (data.weightGrams == null) throw new ValidationError('הגדר משקל מנה (ק"ג)');
  }
  if ('notes' in data) data.notes = String(data.notes || '').trim().slice(0, 500);
  if (Object.keys(data).length) await db.productPortionComponents.update(cid, data);
}

export async function deleteProductPortionComponent(id) {
  const cid = sanitizeProductId(id);
  if (cid && db.productPortionComponents) await db.productPortionComponents.delete(cid);
}

export async function getRecipesForProduct(productId) {
  const pid = sanitizeProductId(productId);
  if (!pid) return [];
  const recipeIds = [];
  const links = await db.recipeProductLinks.where('productId').equals(pid).toArray();
  for (const l of links) recipeIds.push(l.recipeId);
  const legacy = await db.recipes.where('linkedProductId').equals(pid).toArray();
  for (const r of legacy) recipeIds.push(r.id);

  if (db.productRecipeComponents) {
    const comps = await db.productRecipeComponents.where('productId').equals(pid).toArray();
    for (const c of comps) recipeIds.push(c.recipeId);
  }

  const product = await lookupRecord(db.products, pid);
  if (product?.categoryId) {
    const catLinks = await db.recipeProductCategoryLinks.where('categoryId').equals(product.categoryId).toArray();
    for (const l of catLinks) recipeIds.push(l.recipeId);
    const catRecipes = await db.recipes.where('linkedProductCategoryId').equals(product.categoryId).toArray();
    for (const r of catRecipes) recipeIds.push(r.id);
    const cat = await lookupRecord(db.categories, product.categoryId);
    if (cat?.groupId) {
      const groupLinks = await db.recipeProductGroupLinks.where('groupId').equals(cat.groupId).toArray();
      for (const l of groupLinks) recipeIds.push(l.recipeId);
      const groupRecipes = await db.recipes.where('linkedProductGroupId').equals(cat.groupId).toArray();
      for (const r of groupRecipes) recipeIds.push(r.id);
    }
  }

  const recipes = [];
  for (const rid of uniqueCatalogIds(recipeIds)) {
    const recipe = await getRecipe(rid);
    if (recipe) recipes.push(recipe);
  }
  recipes.sort((a, b) => String(a?.name || '').localeCompare(String(b?.name || ''), 'he'));
  return recipes;
}

export async function getProductBakingProfileLink(productId) {
  const resolved = await resolveBakingProfileForProduct(productId);
  if (!resolved?.profile) return null;
  const { profile, source, scopeType, scopeId, scopeName, link } = resolved;
  if (source === 'product' && link) {
    return { ...link, profile, source, scopeType, scopeId, scopeName };
  }
  return {
    bakingProfileId: profile.id,
    productId: sanitizeProductId(productId),
    profile,
    source,
    scopeType,
    scopeId,
    scopeName,
  };
}

/** אלרגנים למוצר — אותם מזהים כמו ב-HACCP (נספח סימון) */
export const PRODUCT_ALLERGENS = [
  { id: 'gluten', label: 'דגנים המכילים גלוטן' },
  { id: 'milk', label: 'חלב ומוצריו' },
  { id: 'eggs', label: 'ביצים' },
  { id: 'peanuts', label: 'בוטנים' },
  { id: 'tree_nuts', label: 'אגוזים' },
  { id: 'sesame', label: 'שומשום' },
  { id: 'soy', label: 'סויה' },
  { id: 'mustard', label: 'חרדל' },
  { id: 'celery', label: 'סלרי' },
  { id: 'lupin', label: 'תורמוס' },
  { id: 'fish', label: 'דגים' },
  { id: 'crustaceans', label: 'סרטנים' },
  { id: 'molluscs', label: 'רכיכות' },
  { id: 'sulphites', label: 'סולפיטים' },
];

/** תנאי אחסון למוצר — בחירה מרשימה בפרופיל */
export const PRODUCT_STORAGE_CONDITIONS = [
  { id: 'room', label: 'טמפרטורת חדר' },
  { id: 'cool', label: 'קירור' },
  { id: 'frozen', label: 'הקפאה' },
  { id: 'dry', label: 'מקום יבש' },
  { id: 'cool_dry', label: 'קירור ומקום יבש' },
  { id: 'room_dry', label: 'טמפרטורת חדר · יבש' },
];

/** יחידות חיי מדף */
export const PRODUCT_SHELF_LIFE_UNITS = [
  { id: 'day', label: 'ימים' },
  { id: 'month', label: 'חודשים' },
  { id: 'year', label: 'שנים' },
];

export function productStorageConditionLabel(id) {
  return PRODUCT_STORAGE_CONDITIONS.find((c) => c.id === id)?.label || '';
}

export function sanitizeProductStorageConditionId(raw) {
  const id = String(raw || '').trim();
  if (!id) return '';
  return PRODUCT_STORAGE_CONDITIONS.some((c) => c.id === id) ? id : '';
}

export function sanitizeProductShelfLifeUnit(raw) {
  const id = String(raw || '').trim();
  return PRODUCT_SHELF_LIFE_UNITS.some((u) => u.id === id) ? id : '';
}

export function sanitizeProductShelfLifeValue(raw) {
  if (raw == null || raw === '') return null;
  const n = Math.floor(Number(raw));
  if (!Number.isFinite(n) || n < 1) return null;
  return Math.min(n, 9999);
}

export function shelfLifeUnitWord(unit, value) {
  const n = Number(value) || 0;
  if (unit === 'day') return n === 1 ? 'יום' : 'ימים';
  if (unit === 'month') return n === 1 ? 'חודש' : 'חודשים';
  if (unit === 'year') return n === 1 ? 'שנה' : 'שנים';
  return '';
}

/** מחרוזת תצוגה לחיי מדף (לקטלוג / ייצוא / השלמת פרופיל) */
export function formatProductShelfLife(value, unit) {
  const n = sanitizeProductShelfLifeValue(value);
  const u = sanitizeProductShelfLifeUnit(unit);
  if (!n || !u) return '';
  return `${n} ${shelfLifeUnitWord(u, n)}`;
}

/**
 * מחלץ ערך+יחידה ממוצר — מעדיף שדות מובנים, ואם חסר מנסה לפרסר shelfLife ישן.
 */
export function resolveProductShelfLifeFields(product) {
  const structuredValue = sanitizeProductShelfLifeValue(product?.shelfLifeValue);
  const structuredUnit = sanitizeProductShelfLifeUnit(product?.shelfLifeUnit);
  if (structuredValue && structuredUnit) {
    return { value: structuredValue, unit: structuredUnit };
  }
  const text = String(product?.shelfLife || '').trim();
  const m = text.match(/(\d+)\s*(ימים|יום|חודשים|חודש|שנים|שנה)/);
  if (!m) return { value: null, unit: '' };
  const value = sanitizeProductShelfLifeValue(m[1]);
  const word = m[2];
  let unit = '';
  if (word === 'יום' || word === 'ימים') unit = 'day';
  else if (word === 'חודש' || word === 'חודשים') unit = 'month';
  else if (word === 'שנה' || word === 'שנים') unit = 'year';
  return { value, unit };
}

/**
 * מזהה תנאי אחסון — מעדיף storageConditionId, אחרת התאמה לתווית/טקסט קיים.
 */
export function resolveProductStorageConditionId(product) {
  const byId = sanitizeProductStorageConditionId(product?.storageConditionId);
  if (byId) return byId;
  const text = String(product?.storageConditions || '').trim().toLocaleLowerCase('he');
  if (!text) return '';
  const exact = PRODUCT_STORAGE_CONDITIONS.find((c) => c.label.toLocaleLowerCase('he') === text);
  if (exact) return exact.id;
  // התאמות נפוצות מטקסט חופשי ישן
  if (text.includes('הקפא')) return 'frozen';
  if (text.includes('קירור') && text.includes('יבש')) return 'cool_dry';
  if (text.includes('קירור') || text.includes('מקרר')) return 'cool';
  if (text.includes('יבש')) return 'dry';
  if (text.includes('חדר') || text.includes('סביבה')) return 'room';
  return '';
}

/** רמזי שם בעברית לזיהוי אלרגן מחומר/רכיב */
export const ALLERGEN_NAME_HINTS = {
  gluten: ['קמח', 'גלוטן', 'חיטה', 'שיפון', 'שעורה', 'כוסמין', 'סולת', 'פירורי', 'בצק', 'ביסקוויט', 'ביסקויט', 'לתת'],
  milk: ['חלב', 'חמאה', 'שמנת', 'גבינה', 'קוטג', 'ריקוטה', 'יוגורט', 'מארגרין'],
  eggs: ['ביצ', 'חלמון', 'חלבון ביצה'],
  peanuts: ['בוטן', 'בוטנים', 'חמאת בוטנים'],
  tree_nuts: ['אגוז', 'שקדים', 'שקדי', 'לוז', 'פקאן', 'קשיו', 'פיסטוק', 'מקדמיה'],
  sesame: ['שומשום', 'טחינה', 'חלבה'],
  soy: ['סויה', 'טופו', 'לציטין'],
  mustard: ['חרדל'],
  celery: ['סלרי'],
  lupin: ['תורמוס'],
  fish: ['דגים', 'טונה', 'סלמון', 'אנשובי'],
  crustaceans: ['סרטן', 'שרימפ', 'חסילון'],
  molluscs: ['קלמרי', 'צדפה', 'רכיכ'],
  sulphites: ['סולפיט', 'גופרית'],
};

/** שמות קצרים למדבקה (לפי הנוהג בישראל: «מכיל: ...») */
const ALLERGEN_LABEL_SHORT = {
  gluten: 'גלוטן (חיטה)', milk: 'חלב', eggs: 'ביצים', peanuts: 'בוטנים', tree_nuts: 'אגוזים',
  sesame: 'שומשום', soy: 'סויה', mustard: 'חרדל', celery: 'סלרי', lupin: 'תורמוס',
  fish: 'דגים', crustaceans: 'סרטנים', molluscs: 'רכיכות', sulphites: 'סולפיטים',
};

/** שורת «מכיל:» למדבקה, או '' אם אין אלרגנים */
export function formatAllergenLabelLine(ids) {
  const list = sanitizeProductAllergenIds(ids);
  const order = PRODUCT_ALLERGENS.map((a) => a.id).filter((id) => list.includes(id));
  return order.length ? `מכיל: ${order.map((id) => ALLERGEN_LABEL_SHORT[id] || productAllergenLabel(id)).join(', ')}` : '';
}

/**
 * שורת «עלול להכיל:» (הגדרה כללית למפעל), בלי מה שכבר מופיע ב«מכיל».
 */
export function formatMayContainLine(mayIds, containIds = []) {
  const contains = new Set(sanitizeProductAllergenIds(containIds));
  const list = sanitizeProductAllergenIds(mayIds).filter((id) => !contains.has(id));
  const order = PRODUCT_ALLERGENS.map((a) => a.id).filter((id) => list.includes(id));
  return order.length ? `עלול להכיל: ${order.map((id) => ALLERGEN_LABEL_SHORT[id] || productAllergenLabel(id)).join(', ')}` : '';
}

/**
 * אלרגנים למדבקה של מוצר — רק כשהם מאושרים:
 * ידני (סומן במוצר), או אוטומטי כשכל חומרי הגלם ברכב המוצר נבדקו.
 * @returns {{ ok: boolean, line: string, reason: string, unreviewed: string[] }}
 */
export function resolveLabelAllergens(product, computed) {
  const mode = sanitizeProductAllergensMode(product?.allergensMode);
  if (mode === 'manual') {
    const ids = sanitizeProductAllergenIds(product?.allergens);
    return { ok: true, line: formatAllergenLabelLine(ids), ids, reason: '', unreviewed: [] };
  }
  if (!computed || !(computed.ingredientCount > 0)) {
    return { ok: false, line: '', reason: 'אין מתכון מקושר למוצר', unreviewed: [] };
  }
  if (computed.unreviewed?.length) {
    return { ok: false, line: '', reason: `${computed.unreviewed.length} חומרי גלם בלי סימון אלרגנים`, unreviewed: computed.unreviewed };
  }
  return { ok: true, line: formatAllergenLabelLine(computed.allergenIds), ids: sanitizeProductAllergenIds(computed.allergenIds), reason: '', unreviewed: [] };
}

/** מוצר בסימון ידני שלא תואם לחומרי הגלם שלו. null כשאין הבדל או שאין מה להשוות. */
export function manualAllergenDiff(product, computed) {
  if (sanitizeProductAllergensMode(product?.allergensMode) !== 'manual' || !(computed?.ingredientCount > 0)) return null;
  const marked = sanitizeProductAllergenIds(product.allergens);
  const found = sanitizeProductAllergenIds(computed.allergenIds);
  const missing = found.filter((id) => !marked.includes(id));
  const unreviewed = computed.unreviewed?.length || 0;
  // כל עוד יש חומרים שלא נבדקו, «מיותר» הוא רק ניחוש
  const extra = unreviewed ? [] : marked.filter((id) => !found.includes(id));
  return missing.length || extra.length ? { missing, extra, unreviewed } : null;
}

export function manualAllergenDiffText(diff) {
  const names = (ids) => ids.map((id) => productAllergenLabel(id)).join(', ');
  return [diff.missing.length && `חסר בסימון: ${names(diff.missing)}`, diff.extra.length && `מסומן ולא נמצא בחומרים: ${names(diff.extra)}`]
    .filter(Boolean).join(' · ');
}

export function productAllergenLabel(id) {
  return PRODUCT_ALLERGENS.find((a) => a.id === id)?.label || id || '—';
}

export function sanitizeProductAllergenIds(raw) {
  const allowed = new Set(PRODUCT_ALLERGENS.map((a) => a.id));
  const list = Array.isArray(raw) ? raw : [];
  return [...new Set(list.map((x) => String(x || '').trim()).filter((id) => allowed.has(id)))];
}

export function sanitizeProductAllergensMode(raw) {
  return String(raw || '').trim() === 'manual' ? 'manual' : 'auto';
}

/**
 * מילים שמכילות רמז אלרגן בתוכן אבל אינן האלרגן — מוסרות מהשם לפני הזיהוי.
 * «מחמאה» (שם מרגרינה) מכיל «חמאה», «חלבה» ו«חלבון» מכילים «חלב».
 */
export const ALLERGEN_NAME_HINT_EXCLUDES = {
  milk: ['מחמאה', 'חלבה', 'חלבון'],
  // אגוז מוסקט הוא תבלין, «צלולוז» מכיל «לוז»
  tree_nuts: ['אגוז מוסקט', 'אגוזי מוסקט', 'צלולוז'],
};

/** זיהוי אלרגנים משם חומר/רכיב */
export function inferAllergensFromName(name) {
  const n = String(name || '').trim().toLowerCase();
  if (!n) return [];
  const hits = [];
  for (const [id, hints] of Object.entries(ALLERGEN_NAME_HINTS)) {
    let text = n;
    for (const ex of ALLERGEN_NAME_HINT_EXCLUDES[id] || []) {
      text = text.split(String(ex).toLowerCase()).join(' ');
    }
    if (hints.some((h) => text.includes(String(h).toLowerCase()))) hits.push(id);
  }
  return hits;
}

/**
 * איחוד אלרגנים מהרכב מוצר:
 * חומרי גלם משויכים (שדה allergens) + זיהוי לפי שם רכיב/חומר.
 */
export async function computeProductAllergensFromComposition(productId) {
  const pid = sanitizeProductId(productId);
  if (!pid) return { allergenIds: [], mayContainIds: [], maySources: [], sources: [] };

  const [recipeComps, portionComps, materials] = await Promise.all([
    getProductRecipeComponents(pid),
    getProductPortionComponents(pid),
    getRawMaterials(),
  ]);
  const matById = new Map(materials.map((m) => [m.id, m]));
  const byNameKey = buildMaterialsByNameKey(materials);
  const found = new Set();
  const sources = [];
  const unreviewed = new Set();
  const mayFound = new Set();
  const maySources = [];
  let ingredientCount = 0;
  const noteReview = (mat, name) => {
    ingredientCount += 1;
    if (!mat?.allergensReviewedAt) unreviewed.add(String(mat?.name || name || '?'));
    // «עלול להכיל» מהמפרט של החומר
    const may = sanitizeProductAllergenIds(mat?.mayContain);
    if (may.length) {
      for (const id of may) mayFound.add(id);
      if (!maySources.some((s) => s.name === mat.name)) maySources.push({ name: mat.name, allergenIds: may });
    }
  };

  // חומר שנבדק (allergensReviewedAt) — רק מה שסומן בו נחשב, בלי ניחוש לפי השם
  const addFromName = (label, name, extraIds = [], { reviewed = false, aliases = [] } = {}) => {
    const inferred = [...new Set([
      ...sanitizeProductAllergenIds(extraIds),
      ...(reviewed ? [] : [name, ...aliases].flatMap((n) => inferAllergensFromName(n))),
    ])];
    if (!inferred.length) return;
    for (const id of inferred) found.add(id);
    sources.push({ label, name: name || label, allergenIds: inferred });
  };

  for (const comp of recipeComps) {
    const recipe = await getRecipe(comp.recipeId);
    if (!recipe) continue;
    const ings = await getCompositionIngredients(recipe, recipeComps.map((c) => c.recipeId));
    for (const ing of ings) {
      const { mat } = resolveRecipeIngredientMaterial(ing, { matById, byNameKey });
      noteReview(mat, ing.name);
      const matAllergens = sanitizeProductAllergenIds(mat?.allergens);
      addFromName(recipe.name, ing.name || mat?.name, matAllergens, { reviewed: !!mat?.allergensReviewedAt, aliases: getMaterialSynonyms(mat) });
    }
  }

  for (const comp of portionComps) {
    const mat = matById.get(Number(comp.rawMaterialId));
    if (!mat) continue;
    noteReview(mat, mat.name);
    addFromName(mat.name, mat.name, sanitizeProductAllergenIds(mat.allergens), { reviewed: !!mat.allergensReviewedAt });
  }

  return {
    allergenIds: PRODUCT_ALLERGENS.map((a) => a.id).filter((id) => found.has(id)),
    // «עלול להכיל» מחומרי הגלם, בלי מה שהמוצר כבר מכיל
    mayContainIds: PRODUCT_ALLERGENS.map((a) => a.id).filter((id) => mayFound.has(id) && !found.has(id)),
    maySources,
    sources,
    ingredientCount,
    unreviewed: [...unreviewed],
  };
}

/**
 * ציון השלמות לפרופיל מוצר — מתכונים, מנות, מחיר, אפייה, משקל (+ תזרים/אריזה).
 * פונקציה טהורה לבדיקות + UI.
 */
export function buildProductProfileCompleteness({
  product = null,
  components = [],
  linkedRecipes = [],
  bakingProfile = null,
  totalWeightGrams = 0,
  portionPresets = [],
  linkedFlows = [],
  allergenIds = null,
} = {}) {
  const comps = components || [];
  const recipeComps = comps.filter((c) => c.kind !== 'portion');
  const portionComps = comps.filter((c) => c.kind === 'portion');
  const priceUnit = product?.priceUnit || 'unit';
  const needsUnitWeight = priceUnit === 'kg_units' || priceUnit === 'kg_with_units';
  const unitWeightKg = Number(product?.unitWeightKg) || 0;
  const unitPrice = Number(product?.unitPrice) || 0;
  const compositionKg = (Number(totalWeightGrams) || 0) / 1000;
  const allergens = allergenIds != null
    ? sanitizeProductAllergenIds(allergenIds)
    : sanitizeProductAllergenIds(product?.allergens);

  const items = [
    {
      id: 'composition',
      label: 'הרכב מוצר',
      done: recipeComps.length > 0 || portionComps.length > 0,
      detail: recipeComps.length || portionComps.length
        ? `${recipeComps.length} מתכונים · ${portionComps.length} מנות הרכב`
        : 'חסר מתכון או מנה בהרכב',
      required: true,
    },
    {
      id: 'recipes',
      label: 'שיוך למתכונים',
      done: (linkedRecipes || []).length > 0 || recipeComps.length > 0,
      detail: (linkedRecipes || []).length
        ? `${linkedRecipes.length} מקושרים`
        : (recipeComps.length ? 'דרך הרכב' : 'אין שיוך'),
      required: true,
    },
    {
      id: 'weight',
      label: 'משקל הרכב',
      done: compositionKg > 0,
      detail: compositionKg > 0 ? `${formatKgWeight(compositionKg)}` : 'אין משקל בהרכב',
      required: true,
    },
    {
      id: 'price',
      label: 'מחיר ללקוח',
      done: unitPrice > 0,
      detail: unitPrice > 0 ? `${unitPrice} ₪` : 'לא הוגדר',
      required: true,
    },
    {
      id: 'sell_weight',
      label: 'משקל ליחידה (מכירה)',
      done: !needsUnitWeight || unitWeightKg > 0,
      detail: needsUnitWeight
        ? (unitWeightKg > 0 ? `${unitWeightKg} ק"ג/יח'` : 'נדרש למצב תמחור זה')
        : 'לא נדרש במצב תמחור הנוכחי',
      required: needsUnitWeight,
    },
    {
      id: 'baking',
      label: 'פרופיל אפייה',
      done: !!bakingProfile,
      detail: bakingProfile?.name || 'לא שויך',
      required: true,
    },
    {
      id: 'portion_presets',
      label: 'מנות מתכון / תזרים',
      done: (portionPresets || []).length > 0 || portionComps.length > 0,
      detail: (portionPresets || []).length
        ? `${portionPresets.length} מנות משויכות`
        : (portionComps.length ? 'יש מנות בהרכב' : 'אופציונלי'),
      required: false,
    },
    {
      id: 'flows',
      label: 'תזרים ייצור',
      done: (linkedFlows || []).length > 0,
      detail: (linkedFlows || []).length
        ? `${linkedFlows.length} תזרימים`
        : 'אופציונלי — אפשר גם לפי קטגוריה',
      required: false,
    },
    {
      id: 'allergens',
      label: 'אלרגנים',
      done: allergens.length > 0,
      detail: allergens.length
        ? `${allergens.length} סומנו`
        : 'אופציונלי — ניתן לחשב מהרכב',
      required: false,
    },
    {
      id: 'shelf_life',
      label: 'חיי מדף / אחסון',
      done: !!(String(product?.shelfLife || '').trim() || String(product?.storageConditions || '').trim()
        || product?.shelfLifeValue || product?.storageConditionId),
      detail: [
        formatProductShelfLife(product?.shelfLifeValue, product?.shelfLifeUnit) || String(product?.shelfLife || '').trim(),
        productStorageConditionLabel(product?.storageConditionId) || String(product?.storageConditions || '').trim(),
      ].filter(Boolean).join(' · ') || 'אופציונלי',
      required: false,
    },
    {
      id: 'packaging',
      label: 'אריזה',
      done: !!product?.packagingMaterialId || Number(product?.packagingCost) > 0 || Number(product?.unitsPerCarton) > 0,
      detail: product?.unitsPerCarton
        ? `${product.unitsPerCarton} יח'/קרטון`
        : (product?.packagingMaterialId ? 'חומר אריזה משויך' : 'אופציונלי'),
      required: false,
    },
  ];

  const required = items.filter((i) => i.required);
  const doneRequired = required.filter((i) => i.done).length;
  const doneAll = items.filter((i) => i.done).length;
  const percent = required.length ? Math.round((doneRequired / required.length) * 100) : 0;

  return {
    percent,
    doneRequired,
    totalRequired: required.length,
    doneAll,
    totalAll: items.length,
    items,
    missingRequired: required.filter((i) => !i.done),
    ready: doneRequired === required.length,
  };
}

/** persist: false — קריאה בלבד, בלי לשמור עלות / אלרגנים מחושבים */
export async function getProductDetail(productId, { persist = true } = {}) {
  const pid = sanitizeProductId(productId);
  if (!pid) throw new ValidationError('מוצר לא תקין');
  const product = await lookupRecord(db.products, pid);
  if (!product) throw new ValidationError('מוצר לא נמצא');
  const resolvedId = product.id;

  const [totals, linkedRecipes, bakingLink, profiles, category, computedAllergens] = await Promise.all([
    computeProductCompositionCostTotals(resolvedId),
    getRecipesForProduct(resolvedId),
    getProductBakingProfileLink(resolvedId),
    getBakingProfiles(),
    lookupRecord(db.categories, product.categoryId),
    computeProductAllergensFromComposition(resolvedId),
  ]);
  const profileMap = new Map(profiles.map((p) => [p.id, p]));

  const enrichedComponents = totals.components.map((comp) => {
    if (comp.kind === 'portion') return comp;
    return {
      ...comp,
      bakingLine: formatRecipeBakingParamsLine(comp.recipe, profileMap),
    };
  });

  const recommendedCost = sanitizeMoney(totals.recommendedCost);
  const fullCost = sanitizeMoney(totals.fullCost);
  const rawMaterialsCostSource = sanitizeRawMaterialsCostSource(product.rawMaterialsCostSource);

  // Keep stored cost aligned with live composition so the product list matches detail.
  if (rawMaterialsCostSource === 'recipes') {
    const stored = sanitizeMoney(product.rawMaterialsCost);
    if (stored !== recommendedCost) {
      const dated = withPriceHistory(product, { rawMaterialsCost: recommendedCost }, {
        today: todayISO(),
        mode: recipeCostChangeMode(product, totals),
      });
      if (persist) await db.products.update(resolvedId, dated);
      Object.assign(product, dated);
    }
  }

  const allergensMode = sanitizeProductAllergensMode(product.allergensMode);
  let allergenIds = sanitizeProductAllergenIds(product.allergens);
  if (allergensMode === 'auto') {
    allergenIds = computedAllergens.allergenIds;
    // שמירה שקטה של תוצאת auto כדי שהרשימה/HACCP יוכלו להיעזר
    const prev = sanitizeProductAllergenIds(product.allergens).join(',');
    const next = allergenIds.join(',');
    if (prev !== next) {
      if (persist) await db.products.update(resolvedId, { allergens: allergenIds, allergensMode: 'auto' });
      product.allergens = allergenIds;
      product.allergensMode = 'auto';
    }
  }

  const effectiveRawCost = rawMaterialsCostSource === 'recipes'
    ? recommendedCost
    : sanitizeMoney(product.rawMaterialsCost);
  const packagingCost = sanitizeMoney(product.packagingCost);
  const additionalCosts = sanitizeMoney(product.additionalCosts);
  const totalCost = sanitizeMoney(effectiveRawCost + packagingCost + additionalCosts);
  const unitPrice = sanitizeMoney(product.unitPrice);

  return {
    product,
    category,
    components: enrichedComponents,
    linkedRecipes,
    bakingProfileLink: bakingLink,
    bakingProfile: bakingLink?.profile || null,
    totalWeightGrams: totals.totalWeightGrams,
    recommendedCost,
    fullCost,
    unitCost: totals.unitCost,
    usesKg: totals.usesKg,
    currentCosts: {
      rawMaterialsCost: effectiveRawCost,
      rawMaterialsCostSource,
      packagingCost,
      additionalCosts,
      unitPrice,
      totalCost,
    },
    margin: unitPrice > 0 ? sanitizeMoney(unitPrice - totalCost) : null,
    allergensMode,
    allergenIds,
    computedAllergens,
  };
}

/** מחשב עלות/משקל מהרכב המוצר (מתכונים + מנות) — מקור אמת יחיד לרשימה ולפרופיל */
export async function computeProductCompositionCostTotals(productId) {
  const pid = sanitizeProductId(productId);
  if (!pid) {
    return { recommendedCost: 0, fullCost: 0, unitCost: 0, usesKg: false, totalWeightGrams: 0, components: [] };
  }

  const [recipeComponents, portionComponents, materials, product] = await Promise.all([
    getProductRecipeComponents(pid),
    getProductPortionComponents(pid),
    getRawMaterials(),
    db.products.get(pid),
  ]);
  const matById = new Map(materials.map((m) => [m.id, m]));

  let totalWeightGrams = 0;
  let recommendedCost = 0;
  let fullCost = 0;
  const components = [];

  for (const comp of recipeComponents) {
    const recipe = await getRecipe(comp.recipeId);
    if (!recipe) continue;
    const costingIngredients = await getCompositionIngredients(recipe, recipeComponents.map((c) => c.recipeId));
    const recipeTotalG = recipeTotalWeightGrams(costingIngredients);
    const targetG = comp.weightGrams != null && comp.weightGrams > 0 ? comp.weightGrams : recipeTotalG;
    const scaledIngredients = targetG > 0 && recipeTotalG > 0
      ? scaleIngredientsToTargetGrams(costingIngredients, targetG)
      : costingIngredients;

    const lineSupplierCost = await computeRecipeMaterialsCostFiltered(
      scaledIngredients, materials, { supplierOnly: true },
    );
    const lineFullCost = await computeRecipeMaterialsCost(
      ingredientsWithScaledQuantity(scaledIngredients), materials,
    );

    totalWeightGrams += targetG || 0;
    recommendedCost += lineSupplierCost;
    fullCost += lineFullCost;

    components.push({
      ...comp,
      kind: 'recipe',
      recipe,
      recipeTotalGrams: recipeTotalG,
      effectiveWeightGrams: targetG,
      scaledIngredients,
      supplierCost: sanitizeMoney(lineSupplierCost),
      fullCost: sanitizeMoney(lineFullCost),
    });
  }

  for (const comp of portionComponents) {
    const mat = matById.get(Number(comp.rawMaterialId));
    if (!mat) continue;
    const defaultG = portionMaterialDefaultWeightGrams(mat) || 0;
    const targetG = comp.weightGrams != null && comp.weightGrams > 0 ? comp.weightGrams : defaultG;
    const lineCost = computePortionComponentCost(mat, targetG);
    totalWeightGrams += targetG || 0;
    recommendedCost += lineCost;
    fullCost += lineCost;
    components.push({
      ...comp,
      kind: 'portion',
      material: mat,
      portionDefaultGrams: defaultG,
      effectiveWeightGrams: targetG,
      supplierCost: sanitizeMoney(lineCost),
      fullCost: sanitizeMoney(lineCost),
    });
  }

  components.sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.id - b.id);

  // מוצר שנרשם בק״ג — העלות לק״ג אחד, לא ליחידה שלמה (unitCost = ליחידה שלמה)
  const usesKg = productRecordUsesKg(product) && totalWeightGrams > 0;
  return {
    recommendedCost: sanitizeMoney(costPerEntryUnit(recommendedCost, totalWeightGrams, usesKg)),
    fullCost: sanitizeMoney(costPerEntryUnit(fullCost, totalWeightGrams, usesKg)),
    unitCost: sanitizeMoney(recommendedCost),
    usesKg,
    totalWeightGrams,
    components,
  };
}

/** סנכרון עלות חומרי גלם במוצר מסכום הרכיבים (מחירי ספק) */
export async function syncProductCostFromComposition(productId, { setSource = false } = {}) {
  const pid = sanitizeProductId(productId);
  if (!pid) throw new ValidationError('מוצר לא תקין');
  const product = await db.products.get(pid);
  if (!product) throw new ValidationError('מוצר לא נמצא');

  const totals = await computeProductCompositionCostTotals(pid);
  const cost = sanitizeMoney(totals.recommendedCost);
  const patch = { rawMaterialsCost: cost };
  if (setSource) patch.rawMaterialsCostSource = 'recipes';
  const storedCost = sanitizeMoney(product.rawMaterialsCost);
  const sourceChanged = setSource && product.rawMaterialsCostSource !== 'recipes';
  if (storedCost !== cost || sourceChanged) {
    await db.products.update(pid, withPriceHistory(product, patch, { today: todayISO(), mode: recipeCostChangeMode(product, totals) }));
  }
  return cost;
}

/** סנכרון עלות מרכיבים רק כשמקור העלות הוא מתכונים */
export async function syncProductCostIfRecipesMode(productId) {
  const pid = sanitizeProductId(productId);
  if (!pid) return null;
  const product = await db.products.get(pid);
  if (!isProductRecipesCostSource(product)) return null;
  return syncProductCostFromComposition(pid);
}

/** סנכרון עלות חומ״ג ממתכונים לכל המוצרים במצב recipes */
export async function syncAllProductsCostFromRecipes() {
  const products = await db.products.toArray();
  let synced = 0;
  for (const p of products) {
    if (!isProductRecipesCostSource(p)) continue;
    try {
      await syncProductCostFromComposition(p.id);
      synced += 1;
    } catch {
      /* מוצר בלי הרכב / שגיאה נקודתית */
    }
  }
  return synced;
}

/* ── קטגוריות ספקים / אריזות ── */

export const PACKAGING_KIND_CARTON = 'carton';
export const PACKAGING_KIND_PLASTIC = 'plastic';

export function getPackagingKindLabel(kind) {
  if (kind === PACKAGING_KIND_CARTON) return 'קרטון';
  if (kind === PACKAGING_KIND_PLASTIC) return 'פלסטיק';
  return '';
}

export function isPackagingSupplierCategory(cat) {
  return !!cat?.isPackaging;
}

/** קטגוריית חומרי ניקיון — לא קשורה למתכונים, מחיר פשוט ליחידה */
export function isCleaningSupplierCategory(cat) {
  return !!cat?.isCleaning;
}

/**
 * סדר תצוגה קבוע בעמדת ספקים:
 * חומרי גלם → אריזות → חומרי ניקיון → ייבוא ממתכונים → שאר הקטגוריות.
 */
export function supplierCategoryDisplayRank(cat) {
  if (!cat) return 99;
  const name = String(cat.name || '').trim();
  if (cat.isCleaning || /ניקיון/.test(name)) return 3;
  if (cat.isPackaging || /^אריז/.test(name)) return 2;
  if (/^חומרי\s*גלם/.test(name)) return 1;
  if (/יי?בוא/.test(name) && /מתכו/.test(name)) return 4;
  if (cat.id === 'orphan' || name === 'ללא קטגוריה') return 90;
  return 10;
}

export function compareSupplierCategories(a, b) {
  const ra = supplierCategoryDisplayRank(a);
  const rb = supplierCategoryDisplayRank(b);
  if (ra !== rb) return ra - rb;
  return (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || (Number(a.id) || 0) - (Number(b.id) || 0);
}

/** קטגוריה שאינה חומרי גלם למתכונים (אריזות / חומרי ניקיון) — החומרים בה תמיד פעילים */
export function isNonRecipeSupplierCategory(cat) {
  return isPackagingSupplierCategory(cat) || isCleaningSupplierCategory(cat);
}

function sanitizePackagingKind(value) {
  if (value === PACKAGING_KIND_CARTON || value === PACKAGING_KIND_PLASTIC) return value;
  return null;
}

function sanitizePackCount(value, { defaultValue = 1 } = {}) {
  const n = Math.floor(Number(value));
  if (!Number.isFinite(n) || n < 1) return defaultValue;
  return Math.min(n, 100000);
}

export function computePackagingCostPerProduct(material) {
  if (!material?.packagingKind) return null;
  const price = Number(material.unitPrice) || 0;
  if (price <= 0) return null;
  const unitsInPack = sanitizePackCount(material.packUnitsCount);
  const pricePerUnit = price / unitsInPack;
  if (material.packagingKind === PACKAGING_KIND_CARTON) {
    const productsPerUnit = sanitizePackCount(material.packProductsPerUnit);
    return Math.round((pricePerUnit / productsPerUnit) * 100) / 100;
  }
  return Math.round(pricePerUnit * 100) / 100;
}

function normalizePackagingFields(raw, { categoryIsPackaging = false } = {}) {
  if (!categoryIsPackaging && !raw?.packagingKind) {
    return {
      packagingKind: null,
      packUnitsCount: null,
      packProductsPerUnit: null,
      packLinkedProductId: null,
      packLinkedCategoryId: null,
    };
  }
  const kind = sanitizePackagingKind(raw?.packagingKind) || PACKAGING_KIND_CARTON;
  const packUnitsCount = sanitizePackCount(raw?.packUnitsCount);
  const packProductsPerUnit = kind === PACKAGING_KIND_CARTON
    ? sanitizePackCount(raw?.packProductsPerUnit)
    : null;
  const linkedProductId = sanitizeProductId(raw?.packLinkedProductId) || null;
  const linkedCategoryId = linkedProductId
    ? null
    : (sanitizeProductId(raw?.packLinkedCategoryId) || null);
  return {
    packagingKind: kind,
    packUnitsCount,
    packProductsPerUnit,
    packLinkedProductId: linkedProductId,
    packLinkedCategoryId: linkedCategoryId,
  };
}

/** חומרי גלם מסוג אריזה (קטגוריית אריזות או packagingKind) */
export async function getPackagingMaterials() {
  const [mats, cats] = await Promise.all([getRawMaterials(), getSupplierCategories()]);
  const packCatIds = new Set(
    (cats || []).filter((c) => isPackagingSupplierCategory(c)).map((c) => idKey(c.id)).filter(Boolean),
  );
  return (mats || [])
    .filter((m) => m.packagingKind || packCatIds.has(idKey(m.supplierCategoryId)))
    .sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'he'));
}

/**
 * אחרי שמירת אריזה — מסנכרן שיוך למוצר/קטגוריה וכמות בקרטון למוצר המשויך.
 */
export async function applyPackagingLinks(materialId, {
  linkedProductId = null,
  linkedCategoryId = null,
  productsPerCarton = null,
  syncProductCost = true,
} = {}) {
  const mid = sanitizeProductId(materialId);
  if (!mid) return;
  const mat = await db.rawMaterials.get(mid);
  if (!mat) return;

  const pid = sanitizeProductId(linkedProductId) || null;
  const cid = pid ? null : (sanitizeProductId(linkedCategoryId) || null);
  let qty = null;
  if (mat.packagingKind === PACKAGING_KIND_CARTON) {
    const raw = productsPerCarton ?? mat.packProductsPerUnit;
    if (raw != null && raw !== '') qty = sanitizePackCount(raw);
  }

  await db.rawMaterials.update(mid, {
    packLinkedProductId: pid,
    packLinkedCategoryId: cid,
    ...(qty != null ? { packProductsPerUnit: qty } : {}),
  });

  if (pid) {
    const patch = {
      packagingMaterialId: mid,
      ...(qty != null ? { unitsPerCarton: qty } : {}),
    };
    if (syncProductCost) {
      const cost = computePackagingCostPerProduct({
        ...mat,
        packProductsPerUnit: qty ?? mat.packProductsPerUnit,
      });
      if (cost != null) patch.packagingCost = cost;
    }
    await db.products.update(pid, withPriceHistory(await db.products.get(pid), patch, { today: todayISO() }));
  }
}

/**
 * אחרי שמירת מוצר — מסנכרן כמות בקרטון לאריזה המשויכת (אם קרטון).
 */
export async function syncProductPackagingToMaterial(productId, {
  packagingMaterialId = null,
  unitsPerCarton = null,
  syncCost = false,
} = {}) {
  const pid = sanitizeProductId(productId);
  if (!pid) return;
  const mid = sanitizeProductId(packagingMaterialId) || null;
  if (!mid) return;

  const mat = await db.rawMaterials.get(mid);
  if (!mat) return;

  const patch = {};
  if (mat.packagingKind === PACKAGING_KIND_CARTON
    && unitsPerCarton != null && unitsPerCarton !== '') {
    patch.packProductsPerUnit = sanitizePackCount(unitsPerCarton);
  }
  if (!mat.packLinkedProductId && !mat.packLinkedCategoryId) {
    patch.packLinkedProductId = pid;
    patch.packLinkedCategoryId = null;
  }
  if (Object.keys(patch).length) await db.rawMaterials.update(mid, patch);

  if (syncCost) {
    const cost = computePackagingCostPerProduct({
      ...mat,
      ...patch,
    });
    if (cost != null) {
      await db.products.update(pid, withPriceHistory(await db.products.get(pid), { packagingCost: cost }, { today: todayISO() }));
    }
  }
}

export async function getSupplierCategories() {
  const rows = await db.supplierCategories.toArray();
  rows.sort(compareSupplierCategories);
  return rows;
}

export async function addSupplierCategory(name, { isPackaging = false, isCleaning = false } = {}) {
  const trimmed = sanitizeName(name, 40);
  if (!trimmed) throw new ValidationError('שם קטגוריה לא תקין');
  const existing = await getSupplierCategories();
  if (existing.some((c) => c.name === trimmed)) throw new ValidationError('קטגוריה כבר קיימת');
  const maxOrder = existing.reduce((m, c) => Math.max(m, c.sortOrder ?? 0), 0);
  return db.supplierCategories.add({
    name: trimmed,
    sortOrder: maxOrder + 1,
    isPackaging: !!isPackaging && !isCleaning,
    isCleaning: !!isCleaning,
  });
}

export async function updateSupplierCategory(id, patch) {
  const cid = sanitizeProductId(id);
  if (!cid) return;
  const data = { ...patch };
  if ('name' in data) {
    data.name = sanitizeName(data.name, 40);
    if (!data.name) throw new ValidationError('שם קטגוריה לא תקין');
    const existing = await getSupplierCategories();
    if (existing.some((c) => c.id !== cid && c.name === data.name)) {
      throw new ValidationError('קטגוריה כבר קיימת');
    }
  }
  if ('isPackaging' in data) data.isPackaging = !!data.isPackaging;
  if ('isCleaning' in data) data.isCleaning = !!data.isCleaning;
  if (data.isCleaning) data.isPackaging = false;
  if (Object.keys(data).length) await db.supplierCategories.update(cid, data);
  if ('isPackaging' in data || 'isCleaning' in data) await syncRawMaterialsActiveFromRecipes();
}

/**
 * מוודא שקיימת קטגוריית חומרי ניקיון 🧹 — יוצר אחת אם אין,
 * או מסמן קטגוריה קיימת בשם/דגל ניקיון.
 * לא יוצר כפילות אם כבר יש isCleaning או שם עם «ניקיון».
 */
export async function ensureCleaningSupplierCategory() {
  const cats = await getSupplierCategories();
  if (cats.some((c) => isCleaningSupplierCategory(c))) return;
  const byName = cats.find((c) => {
    const n = String(c.name || '').trim();
    return n === 'חומרי ניקיון' || /ניקיון/.test(n);
  });
  if (byName) {
    await db.supplierCategories.update(byName.id, { isCleaning: true, isPackaging: false });
    return;
  }
  await addSupplierCategory('חומרי ניקיון', { isCleaning: true });
}

/**
 * מוודא שקיימות קטגוריות התפקיד: חומרי גלם / אריזות / חומרי ניקיון.
 * מחזיר Map role → category row.
 */
export async function ensureRoleSupplierCategories() {
  await ensureCleaningSupplierCategory();
  let cats = await getSupplierCategories();

  let packaging = cats.find((c) => isPackagingSupplierCategory(c) || /^אריז/.test(String(c.name || '').trim()));
  if (!packaging) {
    await addSupplierCategory('אריזות', { isPackaging: true });
  } else if (!packaging.isPackaging || packaging.isCleaning) {
    await db.supplierCategories.update(packaging.id, {
      isPackaging: true,
      isCleaning: false,
      name: String(packaging.name || '').trim() === 'אריזה' ? 'אריזות' : (packaging.name || 'אריזות'),
    });
  }

  cats = await getSupplierCategories();
  let raw = cats.find((c) => /^חומרי\s*גלם/.test(String(c.name || '').trim()));
  if (!raw) {
    await addSupplierCategory('חומרי גלם');
  } else if (raw.isPackaging || raw.isCleaning) {
    await db.supplierCategories.update(raw.id, {
      isPackaging: false,
      isCleaning: false,
    });
  } else if (String(raw.name || '').trim() === 'חומרי גלם יבשים') {
    await db.supplierCategories.update(raw.id, { name: 'חומרי גלם' });
  }

  cats = await getSupplierCategories();
  const cleaning = cats.find((c) => isCleaningSupplierCategory(c) || /ניקיון/.test(String(c.name || '')));
  packaging = cats.find((c) => isPackagingSupplierCategory(c) || /^אריז/.test(String(c.name || '').trim()));
  raw = cats.find((c) => /^חומרי\s*גלם/.test(String(c.name || '').trim()))
    || cats.find((c) => !c.isPackaging && !c.isCleaning
      && !/^אריז/.test(String(c.name || ''))
      && !/ניקיון/.test(String(c.name || '')));

  const byRole = new Map();
  if (raw) byRole.set('raw', raw);
  if (packaging) byRole.set('packaging', packaging);
  if (cleaning) byRole.set('cleaning', cleaning);

  const desiredOrder = [
    [raw, 1],
    [packaging, 2],
    [cleaning, 3],
  ];
  for (const [cat, order] of desiredOrder) {
    if (cat && Number(cat.sortOrder) !== order) {
      await db.supplierCategories.update(cat.id, { sortOrder: order });
      cat.sortOrder = order;
    }
  }

  return byRole;
}

/**
 * מסיק תפקיד לחומר.
 * חשוב: הוספה לקטגוריית אריזות ממלאת packagingKind=carton אוטומטית —
 * לכן לא סומכים על packagingKind לבד; דורשים גם שם שנראה כמו אריזה,
 * אחרת מחזירים לחומ״ג (או ניקיון לפי שם).
 */
export function inferRawMaterialSupplierRole(material, catById = null) {
  if (!material) return 'raw';
  // המשתמש שייך לקבוצה במחסן — ההחלטה שלו קובעת (מגרסה 662)
  if (material.groupRole === 'packaging' || material.groupRole === 'cleaning') return material.groupRole;
  if (material.groupRole === 'raw') {
    const c = mapGetById(catById, material.supplierCategoryId);
    const cn = String(c?.name || '');
    return /יי?בוא/.test(cn) && /מתכו/.test(cn) ? 'import' : 'raw';
  }
  const name = String(material.name || '');
  if (/ניקיון|אקונומיק|סבון|דטרגנט|מחטא|כלור|אקונומיה|ממחטות|מגבונ/.test(name)) {
    return 'cleaning';
  }
  const packagingName = /קרטון|קופס|מגש|שקית|ניילון|מדבק|סרט הדב|לוגו|מכסה|אלומינ|כפפ|מנשא|מיכל|תבנית|אריז|פלסטיק|פואל|פויל|רדיד/
    .test(name);
  if (material.packagingKind && packagingName) return 'packaging';
  if (material.packagingKind && !packagingName) {
    // packagingKind אוטומטי מקטגוריה — לא אריזה אמיתית
    return 'raw';
  }
  const cat = mapGetById(catById, material.supplierCategoryId);
  if (cat?.isCleaning || /ניקיון/.test(String(cat?.name || ''))) return 'cleaning';
  if (cat?.isPackaging || /^אריז/.test(String(cat?.name || '').trim())) return 'raw';
  if (/^חומרי\s*גלם/.test(String(cat?.name || ''))) return 'raw';
  if (/יי?בוא/.test(String(cat?.name || '')) && /מתכו/.test(String(cat?.name || ''))) return 'import';
  return 'raw';
}

export async function setSupplierCategoryOrder(orderedIds) {
  await db.transaction('rw', db.supplierCategories, async () => {
    for (let i = 0; i < orderedIds.length; i++) {
      const cid = sanitizeProductId(orderedIds[i]);
      if (!cid) continue;
      await db.supplierCategories.update(cid, { sortOrder: i + 1 });
    }
  });
}

export async function deleteSupplierCategory(id) {
  const cid = sanitizeProductId(id);
  if (!cid) return;
  const mats = await db.rawMaterials.where('supplierCategoryId').equals(cid).count();
  const sups = await db.suppliers.where('categoryId').equals(cid).count();
  if (mats > 0 || sups > 0) throw new ValidationError('יש נתונים בקטגוריה — העבר או מחק קודם');
  await db.supplierCategories.delete(cid);
}

/* ── ספקים ── */

/** השוואת מזהים אחרי סנכרון — מספר, מחרוזת מספר, או UUID */
export function sameNumericId(a, b) {
  return idsEqual(a, b);
}

function numericFkPatch(val) {
  if (val == null || val === '') return { changed: false, value: val == null ? null : val };
  if (typeof val === 'number' && Number.isFinite(val)) return { changed: false, value: val };
  if (typeof val === 'string' && /^\d+$/.test(val.trim())) {
    return { changed: true, value: Number(val.trim()) };
  }
  return { changed: false, value: val };
}

/**
 * מתקן FKs שנשמרו כמחרוזות אחרי גיבוי/סנכרון ישן —
 * אחרת סינון Dexie ו-Map של צפייה מפספסים ספקים/חומרים.
 */
export async function coerceSupplierNumericFks() {
  if (!db.suppliers || !db.rawMaterials) return 0;
  let fixed = 0;
  const suppliers = await db.suppliers.toArray();
  for (const s of suppliers) {
    const cat = numericFkPatch(s.categoryId);
    if (!cat.changed) continue;
    await db.suppliers.update(s.id, { categoryId: cat.value });
    fixed += 1;
  }
  const materials = await db.rawMaterials.toArray();
  for (const m of materials) {
    const patch = {};
    const cat = numericFkPatch(m.supplierCategoryId);
    if (cat.changed) patch.supplierCategoryId = cat.value;
    if (m.supplierId != null && m.supplierId !== '') {
      const sid = numericFkPatch(m.supplierId);
      if (sid.changed) patch.supplierId = sid.value;
    }
    if (!Object.keys(patch).length) continue;
    await db.rawMaterials.update(m.id, patch);
    fixed += 1;
  }
  if (db.rawMaterialPriceHistory) {
    const hist = await db.rawMaterialPriceHistory.toArray();
    for (const h of hist) {
      const mid = numericFkPatch(h.rawMaterialId);
      if (!mid.changed) continue;
      await db.rawMaterialPriceHistory.update(h.id, { rawMaterialId: mid.value });
      fixed += 1;
    }
  }
  return fixed;
}

/**
 * מיישר unitPrice לפי שורת ההיסטוריה האחרונה — אחרי pull המחיר בטבלת החומר
 * יכול להישאר ישן בזמן שההיסטוריה כבר עודכנה (או להפך).
 */
export async function reconcileRawMaterialPricesFromHistory() {
  if (!db.rawMaterials || !db.rawMaterialPriceHistory) return 0;
  const [mats, hist] = await Promise.all([
    db.rawMaterials.toArray(),
    db.rawMaterialPriceHistory.toArray(),
  ]);
  if (!hist.length) return 0;
  const latestByMat = new Map();
  for (const h of hist) {
    const mid = Number(h.rawMaterialId);
    if (!mid) continue;
    const cur = latestByMat.get(mid);
    if (!cur) {
      latestByMat.set(mid, h);
      continue;
    }
    const d = String(h.effectiveDate || '').localeCompare(String(cur.effectiveDate || ''));
    if (d > 0 || (d === 0 && String(h.createdAt || '') > String(cur.createdAt || ''))) {
      latestByMat.set(mid, h);
    }
  }
  let fixed = 0;
  for (const m of mats) {
    const latest = latestByMat.get(Number(m.id));
    if (!latest) continue;
    const hp = sanitizeMoney(latest.price);
    const up = sanitizeMoney(m.unitPrice);
    if (hp === up) continue;
    await db.rawMaterials.update(m.id, { unitPrice: hp });
    fixed += 1;
  }
  return fixed;
}

export async function getSuppliers(categoryId) {
  let rows = await db.suppliers.toArray();
  if (categoryId) rows = rows.filter((s) => sameNumericId(s.categoryId, categoryId));
  rows.sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.id - b.id);
  return rows;
}

export function sanitizeSupplierVatId(value) {
  return String(value || '').replace(/[^\dA-Za-z]/g, '').slice(0, 20);
}

export function sanitizeSupplierAddress(value) {
  return String(value || '').trim().replace(/\s+/g, ' ').slice(0, 200);
}

export function sanitizeSupplierEmail(value) {
  return String(value || '').trim().slice(0, 80);
}

export async function addSupplier({ categoryId, name, phone, whatsapp, notes, vatId, address, email }) {
  const cid = sanitizeProductId(categoryId);
  const trimmed = sanitizeName(name, 60);
  if (!cid) throw new ValidationError('קטגוריה לא תקינה');
  if (!trimmed) throw new ValidationError('שם ספק לא תקין');
  const inCat = await getSuppliers(cid);
  const maxOrder = inCat.reduce((m, s) => Math.max(m, s.sortOrder ?? 0), 0);
  return db.suppliers.add({
    categoryId: cid,
    name: trimmed,
    phone: String(phone || '').trim().slice(0, 30),
    whatsapp: String(whatsapp || phone || '').trim().slice(0, 30),
    notes: String(notes || '').trim().slice(0, 500),
    vatId: sanitizeSupplierVatId(vatId),
    address: sanitizeSupplierAddress(address),
    email: sanitizeSupplierEmail(email),
    sortOrder: maxOrder + 1,
  });
}

export async function updateSupplier(id, patch) {
  const sid = sanitizeProductId(id);
  if (!sid) return;
  const data = { ...patch };
  if ('name' in data) data.name = sanitizeName(data.name, 60);
  if ('categoryId' in data) data.categoryId = sanitizeProductId(data.categoryId);
  if ('phone' in data) data.phone = String(data.phone || '').trim().slice(0, 30);
  if ('whatsapp' in data) data.whatsapp = String(data.whatsapp || '').trim().slice(0, 30);
  if ('notes' in data) data.notes = String(data.notes || '').trim().slice(0, 500);
  if ('vatId' in data) data.vatId = sanitizeSupplierVatId(data.vatId);
  if ('address' in data) data.address = sanitizeSupplierAddress(data.address);
  if ('email' in data) data.email = sanitizeSupplierEmail(data.email);
  if ('synonyms' in data) data.synonyms = sanitizeSupplierSynonyms(data.synonyms, data.name);
  const prev = await db.suppliers.get(sid);
  await db.suppliers.update(sid, data);
  if (prev && 'categoryId' in data && data.categoryId && data.categoryId !== prev.categoryId) {
    const newCat = await db.supplierCategories.get(data.categoryId);
    const isPack = isPackagingSupplierCategory(newCat);
    const isClean = isCleaningSupplierCategory(newCat);
    const mats = (await db.rawMaterials.toArray())
      .filter((m) => sameNumericId(m.supplierId, sid));
    for (const m of mats) {
      // groupRole = הבחירה של המשתמש. בלעדיו התיקון אחרי סנכרון החזיר את החומרים והספק לקטגוריה הקודמת
      const groupRole = isClean ? 'cleaning' : (isPack ? 'packaging' : 'raw');
      const patch = { supplierCategoryId: data.categoryId, groupRole, updatedAt: localDateTimeISO() };
      if (m.groupId && m.groupRole !== groupRole) patch.groupId = null;
      if (!isPack) {
        patch.packagingKind = null;
        patch.packUnitsCount = null;
        patch.packProductsPerUnit = null;
        patch.packLinkedProductId = null;
        patch.packLinkedCategoryId = null;
      } else {
        Object.assign(patch, normalizePackagingFields(m, { categoryIsPackaging: true }));
      }
      if (isClean && m.packagingKind) {
        patch.packagingKind = null;
      }
      await db.rawMaterials.update(m.id, patch);
    }
  }
}

/** כינויים של ספק (שמות נוספים) — מחרוזות קצרות, בלי כפולים ובלי השם עצמו */
export function sanitizeSupplierSynonyms(list, ownName = '') {
  const raw = Array.isArray(list) ? list : String(list || '').split(/[,\n]/);
  const own = String(ownName || '').trim().toLocaleLowerCase('he');
  const out = [];
  for (const item of raw) {
    const v = String(item || '').trim().slice(0, 60);
    const k = v.toLocaleLowerCase('he');
    if (!v || k === own || out.some((x) => x.toLocaleLowerCase('he') === k)) continue;
    out.push(v);
  }
  return out.slice(0, 12);
}

/**
 * מיזוג ספק כפול לתוך ספק קיים: החומרים, הסריקות, האצוות והחוסרים עוברים לספק שנשאר,
 * הפרטים החסרים מתמלאים, והכפול נמחק. השם המקצועי (של הספק עם ח.פ. מהחשבונית) נשאר שם הספק,
 * והשם השני נשמר ככינוי. המזהה של הספק שנשאר לא משתנה.
 */
export async function mergeSuppliers(keepId, dropId) {
  const kid = sanitizeProductId(keepId);
  const did = sanitizeProductId(dropId);
  if (!kid || !did || sameNumericId(kid, did)) throw new ValidationError('בחר שני ספקים שונים');
  return db.transaction('rw', [db.suppliers, db.rawMaterials, db.invoiceScans, db.activeLots, db.supplierShortages], async () => {
    const keep = await db.suppliers.get(kid);
    const drop = await db.suppliers.get(did);
    if (!keep || !drop) throw new ValidationError('אחד הספקים כבר לא קיים');
    const dropIsPro = !!String(drop.vatId || '').trim() && !String(keep.vatId || '').trim();
    const name = sanitizeName(dropIsPro ? drop.name : keep.name, 60) || keep.name;
    const otherName = dropIsPro ? keep.name : drop.name;
    const patch = {
      name,
      synonyms: sanitizeSupplierSynonyms([
        ...(Array.isArray(keep.synonyms) ? keep.synonyms : []),
        ...(Array.isArray(drop.synonyms) ? drop.synonyms : []),
        otherName,
      ], name),
    };
    for (const f of ['vatId', 'address', 'email', 'phone', 'whatsapp']) {
      if (!String(keep[f] || '').trim() && String(drop[f] || '').trim()) patch[f] = drop[f];
    }
    const dropNotes = String(drop.notes || '').trim();
    if (dropNotes && !String(keep.notes || '').includes(dropNotes)) {
      patch.notes = [String(keep.notes || '').trim(), dropNotes].filter(Boolean).join('\n').slice(0, 500);
    }
    const counts = { materials: 0, scans: 0, lots: 0, shortages: 0 };
    for (const m of await db.rawMaterials.toArray()) {
      if (!sameNumericId(m.supplierId, did)) continue;
      await db.rawMaterials.update(m.id, { supplierId: kid });
      counts.materials += 1;
    }
    for (const sc of await db.invoiceScans.toArray()) {
      if (!sameNumericId(sc.supplierId, did)) continue;
      await db.invoiceScans.update(sc.id, { supplierId: kid });
      counts.scans += 1;
    }
    for (const lot of await db.activeLots.toArray()) {
      if (!sameNumericId(lot.supplierId, did)) continue;
      await db.activeLots.update(lot.id, { supplierId: kid, supplierName: name });
      counts.lots += 1;
    }
    for (const sh of await db.supplierShortages.toArray()) {
      if (!sameNumericId(sh.supplierId, did)) continue;
      await db.supplierShortages.update(sh.id, { supplierId: kid });
      counts.shortages += 1;
    }
    await db.suppliers.update(kid, patch);
    await db.suppliers.delete(did);
    return { ...counts, name };
  });
}

/**
 * חומרים ואצוות שמצביעים על ספק שלא קיים (למשל אחרי מיזוג/מחיקה), וחומרים עם מחיר בלי ספק.
 * @returns {Promise<{ materials: Array, lots: Array }>}
 */
export async function listItemsWithoutSupplier() {
  const [sups, mats, lots, lines, scans] = await Promise.all([
    db.suppliers.toArray(), db.rawMaterials.toArray(), db.activeLots.toArray(),
    db.invoiceScanLines.toArray(), db.invoiceScans.toArray(),
  ]);
  const exists = (id) => id != null && id !== '' && sups.some((x) => sameNumericId(x.id, id));
  const materials = [];
  for (const m of mats) {
    const dangling = m.supplierId != null && m.supplierId !== '' && !exists(m.supplierId);
    const pricedNoSupplier = (m.supplierId == null || m.supplierId === '') && Number(m.unitPrice) > 0 && !m.isFree;
    if (!dangling && !pricedNoSupplier) continue;
    // ספק מוצע: הספק של החשבונית האחרונה שבה החומר נסרק
    const scanIds = lines.filter((l) => sameNumericId(l.materialId, m.id)).map((l) => l.scanId);
    const scan = scans.filter((x) => scanIds.some((id) => sameNumericId(id, x.id)) && exists(x.supplierId))
      .sort((a, b) => String(b.invoiceDate || '').localeCompare(String(a.invoiceDate || '')))[0];
    materials.push({ id: m.id, name: m.name, dangling, suggestedSupplierId: scan?.supplierId ?? null });
  }
  const outLots = lots
    .filter((l) => l.supplierId != null && l.supplierId !== '' && !exists(l.supplierId))
    .map((l) => ({ id: l.id, supplierName: l.supplierName || '', lotCode: l.lotCode || l.code || l.supplierLot || '' }));
  materials.sort((a, b) => Number(b.dangling) - Number(a.dangling) || String(a.name).localeCompare(String(b.name), 'he'));
  return { materials, lots: outLots };
}

/** שיוך חומר לספק. לא יוצר שני חומרים באותו שם אצל אותו ספק. */
export async function assignMaterialSupplier(materialId, supplierId) {
  const mid = sanitizeProductId(materialId);
  const sid = sanitizeProductId(supplierId);
  if (!mid || !sid) throw new ValidationError('בחר ספק');
  const mat = await db.rawMaterials.get(mid);
  const sup = await db.suppliers.get(sid);
  if (!mat || !sup) throw new ValidationError('החומר או הספק לא נמצאו');
  const clash = (await db.rawMaterials.toArray()).find((m) => m.id !== mid && sameNumericId(m.supplierId, sid)
    && normalizeMaterialKey(m.name) === normalizeMaterialKey(mat.name));
  if (clash) throw new ValidationError(`כבר יש «${mat.name}» אצל ${sup.name}`);
  await db.rawMaterials.update(mid, { supplierId: sid, updatedAt: localDateTimeISO() });
  return true;
}

/** שיוך אצווה במלאי לספק קיים (שם הספק באצווה מתעדכן) */
export async function assignLotSupplier(lotId, supplierId) {
  const lid = sanitizeProductId(lotId);
  const sid = sanitizeProductId(supplierId);
  if (!lid || !sid) throw new ValidationError('בחר ספק');
  const sup = await db.suppliers.get(sid);
  if (!sup) throw new ValidationError('הספק לא נמצא');
  await db.activeLots.update(lid, { supplierId: sid, supplierName: sup.name });
  return true;
}

export async function deleteSupplier(id) {
  const sid = sanitizeProductId(id);
  if (!sid) return;
  await db.suppliers.delete(sid);
}

export async function setSupplierOrder(categoryId, orderedIds) {
  const cid = sanitizeProductId(categoryId);
  await db.transaction('rw', db.suppliers, async () => {
    for (let i = 0; i < orderedIds.length; i++) {
      const sid = sanitizeProductId(orderedIds[i]);
      if (!sid) continue;
      await db.suppliers.update(sid, { sortOrder: i + 1, categoryId: cid });
    }
  });
}

export async function setRawMaterialOrder(categoryId, orderedIds) {
  const cid = sanitizeProductId(categoryId);
  await db.transaction('rw', db.rawMaterials, async () => {
    for (let i = 0; i < orderedIds.length; i++) {
      const mid = sanitizeProductId(orderedIds[i]);
      if (!mid) continue;
      await db.rawMaterials.update(mid, { sortOrder: i + 1, supplierCategoryId: cid });
    }
  });
}

/* ── חומרי גלם ── */

export async function getRawMaterials(supplierCategoryId) {
  let rows = await db.rawMaterials.toArray();
  if (supplierCategoryId) {
    rows = rows.filter((m) => sameNumericId(m.supplierCategoryId, supplierCategoryId));
  }
  rows.sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.id - b.id);
  return rows;
}

function sanitizePackageWeightGrams(val) {
  if (val == null || val === '') return null;
  const n = Number(val);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.round(n * 100) / 100;
}

export function computePricePerKg(unitPrice, packageWeightGrams) {
  const price = sanitizeMoney(unitPrice);
  const grams = sanitizePackageWeightGrams(packageWeightGrams);
  if (!grams || price <= 0) return null;
  return Math.round((price / (grams / 1000)) * 100) / 100;
}

export function packageWeightKgFromGrams(packageWeightGrams) {
  const grams = sanitizePackageWeightGrams(packageWeightGrams);
  if (!grams) return null;
  return Math.round((grams / 1000) * 1000) / 1000;
}

/** כמה יחידות אריזה להזמין — עיגול כלפי מעלה (90 ק"ג ÷ שק 25 ק"ג = 4) */
export function packUnitsFromUsageQty(qty, packageWeightGrams) {
  const packKg = packageWeightKgFromGrams(packageWeightGrams);
  const used = Number(qty);
  if (!(packKg > 0) || !(used > 0)) return null;
  return Math.ceil((used / packKg) - 1e-9);
}

/** ספק ברירת מחדל לחומר — סימון מתכון, אחרת ההצעה הראשונה עם ספק */
export function pickDefaultSupplierOffer(offers) {
  if (!offers?.length) return null;
  return pickRecipeDefaultMaterial(offers)
    || offers.find((o) => o.supplierId)
    || offers[0]
    || null;
}

/**
 * שורות שימוש להזמנה: משקל, יח' אריזה, ספק ברירת מחדל, עלות משוערת.
 */
export function buildSupplierUsageOrderRows(usageItems, { materials = [], suppliers = [] } = {}) {
  const byName = buildMaterialsByNameKey(materials);
  const matById = new Map((materials || []).map((m) => [Number(m.id), m]));
  const supMap = new Map((suppliers || []).map((s) => [Number(s.id), s]));

  return (usageItems || []).map((item) => {
    const mat = item.rawMaterialId ? matById.get(Number(item.rawMaterialId)) : null;
    const key = normalizeMaterialKey(mat?.name || item.name || '');
    const offers = (key && byName.get(key)) || (mat ? [mat] : []);
    const defaultOffer = pickDefaultSupplierOffer(offers) || mat || null;
    const packGrams = defaultOffer?.packageWeightGrams ?? mat?.packageWeightGrams ?? null;
    const packKg = packageWeightKgFromGrams(packGrams);
    const packUnits = packUnitsFromUsageQty(item.totalQty, packGrams);
    const literKg = item.unitKind === 'l' ? sanitizeKgPerLiter(defaultOffer?.kgPerLiter) : null;
    const perKg = defaultOffer && (item.unitKind !== 'l' || literKg != null)
      ? (literKg != null
        ? Math.round((getMaterialEffectivePricePerKg(defaultOffer) ?? 0) * literKg * 100) / 100 // ₪ לליטר
        : getMaterialEffectivePricePerKg(defaultOffer))
      : null;
    const estimatedCost = perKg != null && Number(item.totalQty) > 0
      ? Math.round(perKg * Number(item.totalQty) * 100) / 100
      : null;
    const supplierIds = [...new Set(offers.map((o) => Number(o.supplierId)).filter(Boolean))];
    const defaultSupplierId = defaultOffer?.supplierId ? Number(defaultOffer.supplierId) : null;
    return {
      ...item,
      defaultMaterialId: defaultOffer?.id || mat?.id || null,
      defaultSupplierId,
      defaultSupplierName: defaultSupplierId
        ? (supMap.get(defaultSupplierId)?.name || 'ספק')
        : 'ללא ספק',
      packKg,
      packUnits,
      estimatedCost,
      supplierIds,
      offerIds: offers.map((o) => Number(o.id)).filter(Boolean),
    };
  }).sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'he'));
}

export function formatWhatsAppUsageOrderText({ periodLabel, rows, greeting } = {}) {
  const greetLine = greeting === 'month' ? 'חודש טוב.' : 'שבוע טוב.';
  const lines = [
    'שלום רב,',
    greetLine,
    '',
    `להלן הזמנת חומרי הגלם לתקופה ${periodLabel || ''}.`,
    'אבקש להכין את ההזמנה לפי הרשימה הבאה:',
    '',
  ];
  if (!rows?.length) {
    lines.push('אין פריטים להזמנה בתקופה זו.');
  } else {
    for (const row of rows) {
      const qty = formatMaterialUsageQty(row.totalQty, row.unitKind) || `${row.totalQty}`;
      const packs = row.packUnits != null ? ` · ${formatDecimal(row.packUnits)} יח'` : '';
      const packSize = row.packKg != null ? ` (אריזה ${formatDecimal(row.packKg)} ק"ג)` : '';
      lines.push(`• ${row.name}: ${qty}${packs}${packSize}`);
    }
  }
  lines.push('');
  lines.push('תודה רבה על השירות ועל הטיפול המהיר.');
  lines.push('אשמח לאישור קבלת ההזמנה.');
  lines.push('בברכה.');
  return lines.join('\n').trim();
}

/** טלפון ישראלי לוואטסאפ: 050-1234567 → 972501234567 */
export function normalizeWhatsAppPhone(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('972')) return digits;
  if (digits.startsWith('0') && digits.length >= 9) return `972${digits.slice(1)}`;
  if (digits.length === 9) return `972${digits}`;
  return digits;
}

export function buildWhatsAppSendUrl(phone, text) {
  const msg = encodeURIComponent(text || '');
  const num = normalizeWhatsAppPhone(phone);
  return num ? `https://wa.me/${num}?text=${msg}` : `https://wa.me/?text=${msg}`;
}

export function listSupplierWhatsAppContacts(suppliers = []) {
  return (suppliers || [])
    .map((s) => {
      const phone = String(s.whatsapp || s.phone || '').trim();
      const normalized = normalizeWhatsAppPhone(phone);
      if (!normalized) return null;
      return {
        supplierId: Number(s.id) || null,
        name: s.name || 'ספק',
        phone,
        normalized,
      };
    })
    .filter(Boolean)
    .sort((a, b) => String(a.name).localeCompare(String(b.name), 'he'));
}

export function packageWeightGramsFromKg(packageWeightKg) {
  if (packageWeightKg == null || packageWeightKg === '') return null;
  const kg = Number(packageWeightKg);
  if (!Number.isFinite(kg) || kg <= 0) return null;
  return sanitizePackageWeightGrams(kg * 1000);
}

export function computePackagePrice(pricePerKg, packageWeightKg) {
  const perKg = sanitizeMoney(pricePerKg);
  const kg = Number(packageWeightKg);
  if (!Number.isFinite(kg) || kg <= 0 || perKg <= 0) return null;
  return Math.round(perKg * kg * 100) / 100;
}

export function rawMaterialPricingFromPerKg({ pricePerKg, packageWeightKg } = {}) {
  const perKg = sanitizeMoney(pricePerKg);
  const grams = packageWeightGramsFromKg(packageWeightKg);
  const unitPrice = grams != null
    ? (computePackagePrice(perKg, packageWeightKg) ?? 0)
    : perKg;
  return { unitPrice, packageWeightGrams: grams };
}

/** ברקוד מוצר/אריזה (EAN וכו') — מחרוזת קצרה או null לניקוי */
export function sanitizeBarcode(value) {
  const s = String(value ?? '').trim();
  if (!s) return null;
  return s.slice(0, 64);
}

const MAX_MATERIAL_BARCODES = 16;

/** רשימת ברקודים לחומר — ייחודיים, עד 16 */
export function sanitizeMaterialBarcodes(raw) {
  const list = Array.isArray(raw) ? raw : (raw ? [raw] : []);
  const seen = new Set();
  const out = [];
  for (const item of list) {
    const code = sanitizeBarcode(item);
    if (!code) continue;
    const key = code.toLocaleLowerCase('he');
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(code);
    if (out.length >= MAX_MATERIAL_BARCODES) break;
  }
  return out;
}

/** ברקוד ראשי + barcodes[] — תאימות לאחור */
export function getMaterialBarcodes(material) {
  return sanitizeMaterialBarcodes([
    material?.barcode,
    ...(Array.isArray(material?.barcodes) ? material.barcodes : []),
  ]);
}

/** מק״ט / קוד פריט ספק — מחרוזת קצרה או null */
export function sanitizeSku(value) {
  const s = String(value ?? '').trim().replace(/\s+/g, ' ');
  if (!s) return null;
  return s.slice(0, 64);
}

export function materialSkuKey(sku) {
  const s = sanitizeSku(sku);
  return s ? s.toLocaleLowerCase('he') : '';
}

/** מק״טים נוספים על אותה שורת ספק — משקל ומחיר יכולים להיות שונים. לא שורה נפרדת. */
/** פרטי קנייה אחרונה לשורת מק״ט (מסריקת חשבונית) */
export function sanitizeSkuPurchaseInfo(item = {}) {
  const invoiceName = String(item?.invoiceName ?? '').trim().slice(0, 120) || null;
  const d = String(item?.lastPurchaseAt ?? '').trim().slice(0, 10);
  const lastPurchaseAt = /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : null;
  const lastInvoiceNumber = String(item?.lastInvoiceNumber ?? '').trim().slice(0, 40) || null;
  return { invoiceName, lastPurchaseAt, lastInvoiceNumber };
}

/** יחידות בקרטון של מק״ט (אריזות) — מספר שלם 2..100000, אחרת null */
export function sanitizeSkuPackUnits(value) {
  const n = Math.floor(Number(value));
  return Number.isFinite(n) && n > 1 ? Math.min(n, 100000) : null;
}

/** שדות הטקסט במפרט חומר גלם ואורך מרבי */
export const MATERIAL_SPEC_TEXTS = [
  ['ingredients', 1500], ['legalName', 160], ['manufacturer', 120], ['kosher', 120], ['diet', 80], ['gmo', 120],
  ['storage', 200], ['storageOpened', 200], ['shelfLife', 80], ['origin', 80], ['microbiology', 600],
  ['specVersion', 40], ['productNameOriginal', 120], ['ingredientsOriginal', 1500],
];
const SPEC_BASE_KEYS = new Set(['ingredients', 'manufacturer', 'kosher', 'origin', 'storage', 'shelfLife']);

/** ערכים תזונתיים ל-100 גרם: [מזהה, כיתוב, יחידה, מקסימום] */
export const SPEC_NUTRITION = [
  ['energyKcal', 'אנרגיה', 'קל׳', 950], ['fat', 'שומן', 'ג׳', 100], ['saturatedFat', 'שומן רווי', 'ג׳', 100],
  ['carbs', 'פחמימות', 'ג׳', 100], ['sugars', 'סוכרים', 'ג׳', 100], ['fiber', 'סיבים', 'ג׳', 100],
  ['protein', 'חלבון', 'ג׳', 100], ['sodiumMg', 'נתרן', 'מ״ג', 40000],
];

/** מספר לא הגיוני (שלילי / מעל 100 ג׳) נזרק. מלח בגרמים הופך לנתרן במ״ג (× 400). */
export function sanitizeSpecNutrition(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const num = (v) => (v === '' || v == null ? NaN : Number(String(v).replace(',', '.')));
  const out = {};
  for (const [key, , , max] of SPEC_NUTRITION) {
    const n = key === 'sodiumMg' && !Number.isFinite(num(raw.sodiumMg)) ? num(raw.saltG) * 400 : num(raw[key]);
    if (Number.isFinite(n) && n >= 0 && n <= max) out[key] = Math.round(n * 100) / 100;
  }
  return Object.keys(out).length ? out : null;
}

/**
 * מפרט חומר גלם (סריקת AI מאושרת) — נשמר על שורת המק״ט: הראשית ב-rawMaterial.spec,
 * מק״ט נוסף ב-skuVariants[i].spec. רק מפרט מאושר (confirmedAt) נשמר.
 */
export function sanitizeMaterialSpec(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const iso = (v) => {
    const t = Date.parse(v || '');
    return Number.isFinite(t) ? new Date(t).toISOString() : null;
  };
  const confirmedAt = iso(raw.confirmedAt);
  if (!confirmedAt) return null;
  const txt = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
  const d = String(raw.specDate ?? '').trim().slice(0, 10);
  const contains = sanitizeProductAllergenIds(raw.contains);
  const containSet = new Set(contains);
  return {
    contains,
    mayContain: sanitizeProductAllergenIds(raw.mayContain).filter((id) => !containSet.has(id)),
    productName: txt(raw.productName, 120),
    specSku: txt(raw.specSku, 40),
    ...Object.fromEntries(MATERIAL_SPEC_TEXTS.map(([key, max]) => [key, txt(raw[key], max)]).filter(([key, v]) => v || SPEC_BASE_KEYS.has(key))),
    ...(sanitizeSpecNutrition(raw.nutrition) ? { nutrition: sanitizeSpecNutrition(raw.nutrition) } : {}),
    specDate: /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : '',
    fileName: txt(raw.fileName, 120),
    scannedAt: iso(raw.scannedAt),
    confirmedAt,
  };
}

/**
 * סיכום המפרטים של שורת ספק (כל המק״טים שלה): איחוד «מכיל» ו«עלול להכיל».
 * complete = לכל המק״טים יש מפרט מאושר.
 */
export function summarizeMaterialSpecs(material) {
  const lines = getMaterialSkuLines(material);
  const withSpec = lines.filter((l) => l.spec);
  const contains = new Set();
  const may = new Set();
  for (const l of withSpec) {
    for (const id of l.spec.contains || []) contains.add(id);
    for (const id of l.spec.mayContain || []) may.add(id);
  }
  const order = PRODUCT_ALLERGENS.map((a) => a.id);
  return {
    lineCount: lines.length,
    specCount: withSpec.length,
    complete: lines.length > 0 && withSpec.length === lines.length,
    contains: order.filter((id) => contains.has(id)),
    mayContain: order.filter((id) => may.has(id) && !contains.has(id)),
  };
}

/**
 * אלרגנים של החומר אחרי מפרט: כשלכל המק״טים יש מפרט — רק מה שבמפרטים;
 * אחרת מוסיפים למה שכבר היה מסומן (לא מוחקים סימון של מק״ט שעוד לא נסרק).
 */
export function materialAllergensAfterSpec(material) {
  const sum = summarizeMaterialSpecs(material);
  const prevContains = sanitizeProductAllergenIds(material?.allergens);
  const prevMay = sanitizeProductAllergenIds(material?.mayContain);
  const order = PRODUCT_ALLERGENS.map((a) => a.id);
  const contains = new Set(sum.complete ? sum.contains : [...prevContains, ...sum.contains]);
  const may = new Set(sum.complete ? sum.mayContain : [...prevMay, ...sum.mayContain]);
  return {
    allergens: order.filter((id) => contains.has(id)),
    mayContain: order.filter((id) => may.has(id) && !contains.has(id)),
    complete: sum.complete,
  };
}

export function sanitizeSkuVariants(raw) {
  const list = Array.isArray(raw) ? raw : [];
  const seen = new Set();
  const out = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const sku = sanitizeSku(item.sku);
    const packageWeightGrams = item.packageWeightGrams != null && item.packageWeightGrams !== ''
      ? sanitizePackageWeightGrams(item.packageWeightGrams)
      : null;
    const unitPrice = sanitizeMoney(item.unitPrice || 0);
    const processedPricePerKg = sanitizeProcessedPricePerKg(item.processedPricePerKg);
    const barcode = sanitizeBarcode(item.barcode) || null;
    // אריזות: כמה יחידות בקרטון של המק״ט הזה (400 יח׳). אין = null
    const packUnitsCount = sanitizeSkuPackUnits(item.packUnitsCount);
    if (!sku && !packageWeightGrams && !(unitPrice > 0)) continue;
    const key = `${materialSkuKey(sku)}|${packageWeightGrams || ''}|${barcode || ''}|${packUnitsCount || ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const spec = sanitizeMaterialSpec(item.spec);
    out.push({ sku, packageWeightGrams, packUnitsCount, unitPrice, processedPricePerKg, barcode, ...sanitizeSkuPurchaseInfo(item), ...(spec ? { spec } : {}) });
    if (out.length >= 12) break;
  }
  return out;
}

/** השורה הראשית (המחיר למתכון) ואחריה מק״טים נוספים של אותו ספק */
export function getMaterialSkuLines(material) {
  const primary = {
    sku: sanitizeSku(material?.sku),
    packageWeightGrams: material?.packageWeightGrams ?? null,
    packUnitsCount: sanitizeSkuPackUnits(material?.packUnitsCount),
    unitPrice: Number(material?.unitPrice) || 0,
    processedPricePerKg: sanitizeProcessedPricePerKg(material?.processedPricePerKg),
    barcode: sanitizeBarcode(material?.barcode) || null,
    ...sanitizeSkuPurchaseInfo(material),
    ...(sanitizeMaterialSpec(material?.spec) ? { spec: sanitizeMaterialSpec(material.spec) } : {}),
    primary: true,
  };
  const primaryKey = `${materialSkuKey(primary.sku)}|${primary.packageWeightGrams || ''}`;
  const extras = sanitizeSkuVariants(material?.skuVariants)
    .filter((v) => `${materialSkuKey(v.sku)}|${v.packageWeightGrams || ''}` !== primaryKey)
    .map((v) => ({ ...v, primary: false }));
  return [primary, ...extras];
}

/**
 * איחוד בטוח: מוחקים שורה רק כשאותו ספק ואותו מק״ט.
 * ספק אחר, או מק״ט אחר, נשארים שורה חיה והשם הופך למילה נרדפת.
 * שורה בלי ספק (ייבוא מתכון) לא נמחקת.
 */
/** שם שנראה כמו הוראה/טקסט מהמתכון ולא כמו חומר גלם («תנור גדול:/40», «משקל עוגה:», «מנוחה») */
export function looksLikeRecipeTextNotMaterial(name) {
  const n = String(name || '').trim();
  if (!n) return true;
  return /[:/]|^ול|להוסיף|לחמם|מעלות|^משקל|מידות|טבלת|תנור|^מנוחה|כמות ל|כדור בצק/.test(n);
}

/** שורת חומר גלם בלי שום מידע מספק — רק שם (בדרך כלל נוצרה מייבוא מתכון) */
export function isEmptyMaterialRow(m) {
  if (!m) return false;
  if (Number(m.supplierId) > 0) return false;
  if ((Number(m.unitPrice) || 0) > 0) return false;
  if (sanitizeProcessedPricePerKg(m.processedPricePerKg) != null) return false;
  if (String(m.sku || '').trim()) return false;
  if (getMaterialBarcodes(m).length) return false;
  if (Array.isArray(m.skuVariants) && m.skuVariants.length) return false;
  if (m.isFree || m.packagingKind || m.isPortion) return false;
  return true;
}

export function planMaterialMerge(keep, others = []) {
  const absorb = [];
  const link = [];
  if (!keep) return { absorb, link };
  const keepSup = Number(keep.supplierId) || 0;
  const keepSku = materialSkuKey(keep.sku);
  for (const other of others || []) {
    if (!other || other.id === keep.id) continue;
    const otherSup = Number(other.supplierId) || 0;
    const sameSupplier = keepSup > 0 && otherSup === keepSup;
    const sameSku = materialSkuKey(other.sku) === keepSku;
    // שורה ריקה (בלי ספק, מחיר, מק״ט או ברקוד) — אין בה מידע, נספגת והשם נשמר כמילה נרדפת
    if ((sameSupplier && sameSku) || isEmptyMaterialRow(other)) absorb.push(other);
    else link.push(other);
  }
  return { absorb, link };
}

export function chooseMaterialCanonical(members) {
  return [...(members || [])].sort((a, b) => {
    const owns = (m) => (members || []).some((o) => (
      o.id !== m.id
      && getMaterialSynonyms(m).some((s) => normalizeMaterialKey(s) === normalizeMaterialKey(o.name))
    ));
    const score = (m) => (owns(m) ? 4 : 0)
      + (m.isRecipeDefault ? 2 : 0)
      + ((Number(m.unitPrice) || 0) > 0 || sanitizeProcessedPricePerKg(m.processedPricePerKg) != null ? 1 : 0);
    const d = score(b) - score(a);
    if (d) return d;
    return Number(a.id) - Number(b.id);
  })[0] || null;
}

/** שם זהה או מילה נרדפת שמצביעה על שם של שורה אחרת — כרטיס אחד */
export function clusterMaterialRows(rows) {
  const list = (rows || []).filter((m) => m && m.id != null);
  const parent = new Map(list.map((m) => [m.id, m.id]));
  function find(id) {
    let x = id;
    while (parent.get(x) !== x) {
      parent.set(x, parent.get(parent.get(x)));
      x = parent.get(x);
    }
    return x;
  }
  function union(a, b) {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(ra, rb);
  }
  const byName = new Map();
  for (const m of list) {
    const key = normalizeMaterialKey(m.name);
    if (!key) continue;
    if (!byName.has(key)) byName.set(key, []);
    byName.get(key).push(m);
  }
  for (const group of byName.values()) {
    for (let i = 1; i < group.length; i += 1) union(group[0].id, group[i].id);
  }
  for (const m of list) {
    for (const syn of getMaterialSynonyms(m)) {
      const key = normalizeMaterialKey(syn);
      if (!key) continue;
      for (const other of byName.get(key) || []) {
        if (other.id !== m.id) union(m.id, other.id);
      }
    }
  }
  const groups = new Map();
  for (const m of list) {
    const root = find(m.id);
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root).push(m);
  }
  return [...groups.values()].map((members) => ({
    canonical: chooseMaterialCanonical(members),
    members,
  }));
}

/** הערות חומר גלם */
export function sanitizeMaterialNotes(value) {
  const s = String(value ?? '').trim();
  if (!s) return null;
  return s.slice(0, 500);
}

/** כמות הזמנה מינימלית (MOQ) — מספר חיובי או null */
export function sanitizeMinOrderQty(value) {
  if (value == null || value === '') return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.round(n * 1000) / 1000;
}

export async function findRawMaterialsByBarcode(barcode, { excludeId = null } = {}) {
  const code = sanitizeBarcode(barcode);
  if (!code) return [];
  const exclude = excludeId ? Number(excludeId) : null;
  const key = code.toLocaleLowerCase('he');
  const rows = (await db.rawMaterials.toArray()).filter((m) =>
    getMaterialBarcodes(m).some((c) => c.toLocaleLowerCase('he') === key));
  return exclude ? rows.filter((m) => Number(m.id) !== exclude) : rows;
}

/**
 * חומרים קיימים באותו שם (מכל קטגוריה/ספק) — לאזהרת כפילות לפני יצירת חומר חדש.
 * לא חוסם יצירה (ראה openDuplicateMaterialModal), רק מציע להשתמש בקיים.
 */
export async function findRawMaterialsByName(name, { excludeId = null } = {}) {
  const key = normalizeMaterialKey(name);
  if (!key) return [];
  const exclude = excludeId ? Number(excludeId) : null;
  const rows = (await db.rawMaterials.toArray())
    .filter((m) => normalizeMaterialKey(m.name) === key && (!exclude || Number(m.id) !== exclude));
  rows.sort((a, b) => a.id - b.id);
  return rows;
}

export async function addRawMaterial({
  supplierCategoryId, name, unit, unitPrice, supplierId, packageWeightGrams,
  processedPricePerKg, isFree, kgPerLiter,
  packagingKind, packUnitsCount, packProductsPerUnit,
  packLinkedProductId, packLinkedCategoryId,
  synonyms,
  allergens,
  barcode,
  barcodes,
  sku,
  skuVariants,
  notes,
  minOrderQty,
  active,
}) {
  const cid = sanitizeProductId(supplierCategoryId);
  const trimmed = sanitizeName(name, 80);
  if (!cid) throw new ValidationError('קטגוריה לא תקינה');
  if (!trimmed) throw new ValidationError('שם חומר לא תקין');
  const category = await db.supplierCategories.get(cid);
  const isPack = isPackagingSupplierCategory(category);
  const isClean = isCleaningSupplierCategory(category);
  const simplePricing = isPack || isClean; // בלי משקל אריזה / מחיר לק"ג
  const inCat = await getRawMaterials(cid);
  const maxOrder = inCat.reduce((m, r) => Math.max(m, r.sortOrder ?? 0), 0);
  const price = sanitizeMoney(unitPrice);
  const sid = supplierId ? sanitizeProductId(supplierId) : null;
  const pkg = sanitizePackageWeightGrams(packageWeightGrams);
  const packaging = normalizePackagingFields(
    {
      packagingKind, packUnitsCount, packProductsPerUnit,
      packLinkedProductId, packLinkedCategoryId,
    },
    { categoryIsPackaging: isPack },
  );
  const codes = sanitizeMaterialBarcodes([barcode, ...(Array.isArray(barcodes) ? barcodes : [])]);
  for (const code of codes) {
    const conflicts = await findRawMaterialsByBarcode(code);
    if (conflicts.length) {
      throw new ValidationError(`הברקוד כבר משויך ל«${conflicts[0].name}»`);
    }
  }
  const id = await db.rawMaterials.add({
    supplierCategoryId: cid,
    name: trimmed,
    unit: String(unit || (isPack ? 'חבילה' : (isClean ? 'יח\'' : 'ק"ג'))).trim().slice(0, 20),
    unitPrice: price,
    supplierId: sid,
    packageWeightGrams: simplePricing ? null : pkg,
    processedPricePerKg: simplePricing
      ? null
      : sanitizeProcessedPricePerKg(processedPricePerKg),
    isFree: !simplePricing && !!isFree,
    kgPerLiter: simplePricing ? null : sanitizeKgPerLiter(kgPerLiter),
    synonyms: sanitizeMaterialSynonyms(synonyms),
    allergens: sanitizeProductAllergenIds(allergens),
    barcode: codes[0] || null,
    barcodes: codes,
    sku: sanitizeSku(sku),
    skuVariants: sanitizeSkuVariants(skuVariants),
    notes: sanitizeMaterialNotes(notes),
    minOrderQty: sanitizeMinOrderQty(minOrderQty),
    ...packaging,
    active: simplePricing ? true : active !== false,
    sortOrder: maxOrder + 1,
    createdAt: localDateTimeISO(),
    updatedAt: localDateTimeISO(),
  });
  if (price > 0) {
    await db.rawMaterialPriceHistory.add({
      rawMaterialId: id,
      price,
      effectiveDate: todayISO(),
      createdAt: new Date().toISOString(),
    });
  }
  return id;
}

const COST_AFFECTING_MATERIAL_FIELDS = [
  'unitPrice', 'packageWeightGrams', 'processedPricePerKg', 'processedYieldPct', 'isFree', 'kgPerLiter', 'name', 'synonyms', 'active', 'packUnitsCount',
];

export async function updateRawMaterial(id, patch) {
  const mid = sanitizeProductId(id);
  if (!mid) return;
  const data = { ...patch };
  // מצב לפני השינוי — למחיר לאחר עיבוד (מחיר הקנייה נכתב להיסטוריה לפני כן)
  const beforeUpdate = 'processedPricePerKg' in data ? await db.rawMaterials.get(mid) : null;
  const incomingUnitPrice = 'unitPrice' in data ? sanitizeMoney(data.unitPrice) : null;
  if ('name' in data) data.name = sanitizeName(data.name, 80);
  if ('supplierCategoryId' in data) data.supplierCategoryId = sanitizeProductId(data.supplierCategoryId);
  if ('unitPrice' in data) {
    const newPrice = sanitizeMoney(data.unitPrice);
    const current = await db.rawMaterials.get(mid);
    if (current && newPrice !== sanitizeMoney(current.unitPrice)) {
      await addRawMaterialPriceEntry(mid, { price: newPrice, effectiveDate: todayISO() });
      delete data.unitPrice;
    } else {
      data.unitPrice = newPrice;
    }
  }
  if ('supplierId' in data) data.supplierId = data.supplierId ? sanitizeProductId(data.supplierId) : null;
  if ('unit' in data) data.unit = String(data.unit || '').trim().slice(0, 20);
  if ('packageWeightGrams' in data) data.packageWeightGrams = sanitizePackageWeightGrams(data.packageWeightGrams);
  if ('processedPricePerKg' in data) {
    // מחיר לאחר עיבוד ⇄ יחס: מחיר עיבוד שהשתנה קובע יחס חדש; מחיר קנייה שהשתנה שומר על היחס
    const current = beforeUpdate;
    const typed = sanitizeProcessedPricePerKg(data.processedPricePerKg);
    const after = {
      ...current,
      ...(incomingUnitPrice != null ? { unitPrice: incomingUnitPrice } : {}),
      ...('packageWeightGrams' in data ? { packageWeightGrams: sanitizePackageWeightGrams(data.packageWeightGrams) } : {}),
      ...('kgPerLiter' in data ? { kgPerLiter: sanitizeKgPerLiter(data.kgPerLiter) } : {}),
    };
    const newPurchase = purchasePricePerRealKg(after);
    const shown = current ? getMaterialProcessedPricePerKg(current) : null;
    const keptYield = sanitizeProcessedYieldPct(current?.processedYieldPct);
    if (typed == null) {
      data.processedPricePerKg = null;
      data.processedYieldPct = null;
    } else if (keptYield != null && shown != null && Math.abs(typed - shown) < 0.005) {
      data.processedYieldPct = keptYield;
      data.processedPricePerKg = newPurchase > 0
        ? Math.round((newPurchase / (keptYield / 100)) * 100) / 100
        : typed;
    } else {
      data.processedPricePerKg = typed;
      data.processedYieldPct = newPurchase > 0 ? sanitizeProcessedYieldPct((newPurchase / typed) * 100) : null;
    }
  } else if ('processedYieldPct' in data) {
    data.processedYieldPct = sanitizeProcessedYieldPct(data.processedYieldPct);
  }
  if ('isFree' in data) data.isFree = !!data.isFree;
  if ('kgPerLiter' in data) data.kgPerLiter = sanitizeKgPerLiter(data.kgPerLiter);
  if ('synonyms' in data) data.synonyms = sanitizeMaterialSynonyms(data.synonyms);
  if ('allergens' in data) data.allergens = sanitizeProductAllergenIds(data.allergens);
  if ('mayContain' in data) data.mayContain = sanitizeProductAllergenIds(data.mayContain);
  if ('spec' in data) data.spec = sanitizeMaterialSpec(data.spec);
  if ('allergensReviewedAt' in data) {
    const t = Date.parse(data.allergensReviewedAt || '');
    data.allergensReviewedAt = Number.isFinite(t) ? new Date(t).toISOString() : null;
  }
  if ('barcodes' in data || 'barcode' in data) {
    const current = await db.rawMaterials.get(mid);
    if ('barcodes' in data) {
      const only = sanitizeMaterialBarcodes(data.barcodes);
      for (const code of only) {
        const conflicts = await findRawMaterialsByBarcode(code, { excludeId: mid });
        if (conflicts.length) {
          throw new ValidationError(`הברקוד כבר משויך ל«${conflicts[0].name}»`);
        }
      }
      data.barcodes = only;
      data.barcode = only[0] || null;
    } else {
      const code = sanitizeBarcode(data.barcode);
      if (!code) {
        data.barcode = null;
        data.barcodes = [];
      } else {
        const conflicts = await findRawMaterialsByBarcode(code, { excludeId: mid });
        if (conflicts.length) {
          throw new ValidationError(`הברקוד כבר משויך ל«${conflicts[0].name}»`);
        }
        const next = sanitizeMaterialBarcodes([...(current ? getMaterialBarcodes(current) : []), code]);
        data.barcode = next[0] || null;
        data.barcodes = next;
      }
    }
  }
  if ('active' in data) data.active = !!data.active;
  if ('sku' in data) data.sku = sanitizeSku(data.sku);
  if ('skuVariants' in data) data.skuVariants = sanitizeSkuVariants(data.skuVariants);
  if ('invoiceName' in data || 'lastPurchaseAt' in data || 'lastInvoiceNumber' in data) {
    const info = sanitizeSkuPurchaseInfo(data);
    for (const k of ['invoiceName', 'lastPurchaseAt', 'lastInvoiceNumber']) if (k in data) data[k] = info[k];
  }
  if ('notes' in data) data.notes = sanitizeMaterialNotes(data.notes);
  if ('minOrderQty' in data) data.minOrderQty = sanitizeMinOrderQty(data.minOrderQty);
  if ('packagingKind' in data || 'packUnitsCount' in data || 'packProductsPerUnit' in data
    || 'packLinkedProductId' in data || 'packLinkedCategoryId' in data) {
    const current = await db.rawMaterials.get(mid);
    const category = current
      ? await db.supplierCategories.get(current.supplierCategoryId)
      : null;
    const packaging = normalizePackagingFields(
      {
        packagingKind: 'packagingKind' in data ? data.packagingKind : current?.packagingKind,
        packUnitsCount: 'packUnitsCount' in data ? data.packUnitsCount : current?.packUnitsCount,
        packProductsPerUnit: 'packProductsPerUnit' in data ? data.packProductsPerUnit : current?.packProductsPerUnit,
        packLinkedProductId: 'packLinkedProductId' in data ? data.packLinkedProductId : current?.packLinkedProductId,
        packLinkedCategoryId: 'packLinkedCategoryId' in data ? data.packLinkedCategoryId : current?.packLinkedCategoryId,
      },
      { categoryIsPackaging: isPackagingSupplierCategory(category) },
    );
    Object.assign(data, packaging);
  }
  if ('name' in data && data.name) {
    // שינוי שם: השם הישן נשאר ככינוי, כדי שמתכונים, מלאי וחשבוניות שרשום בהם השם הישן לא יתנתקו
    const current = await db.rawMaterials.get(mid);
    const was = sanitizeName(current?.name || '', 80);
    if (was && normalizeMaterialKey(was) !== normalizeMaterialKey(data.name)) {
      data.synonyms = sanitizeMaterialSynonyms([was, ...(data.synonyms || getMaterialSynonyms(current))])
        .filter((s) => normalizeMaterialKey(s) !== normalizeMaterialKey(data.name));
    }
  }
  data.updatedAt = localDateTimeISO();
  if (Object.keys(data).length) {
    await db.rawMaterials.update(mid, data);
    // מחיר אריזה / משקל אריזה / מחיר אחרי עיבוד / "חינם" / שמות — משנים את עלות המוצרים מהמתכונים.
    // (שינוי unitPrice עובר דרך היסטוריית המחירים, שכבר מעדכנת בעצמה.)
    if (COST_AFFECTING_MATERIAL_FIELDS.some((k) => k in data)) {
      await syncRecipesAffectedByMaterial(mid);
    }
    if ('name' in data) await syncRawMaterialsActiveFromRecipes();
    const after = await db.rawMaterials.get(mid);
    if (after?.isPortion) await syncRawMaterialPortionPreset(mid);
  }
}

/**
 * אחרי שינוי שם חומר: גם שורות המתכון שכתוב בהן השם הישן מקבלות את החדש. הכמויות לא משתנות.
 * לא נוגעים אם עוד חומר נקרא בשם הישן, או במתכון שכבר יש בו שורה בשם החדש (היו נראות ככפילות).
 */
export async function renameMaterialInRecipes(oldName, newName) {
  const from = normalizeMaterialKey(oldName);
  const to = normalizeMaterialKey(newName);
  const name = sanitizeName(newName, 80);
  if (!from || !to || from === to || !name) return 0;
  let count = 0;
  await db.transaction('rw', db.rawMaterials, db.recipeIngredients, async () => {
    if ((await db.rawMaterials.toArray()).some((m) => normalizeMaterialKey(m.name) === from)) return;
    const rows = await db.recipeIngredients.toArray();
    const taken = new Set(rows.filter((r) => normalizeMaterialKey(r.name) === to).map((r) => Number(r.recipeId)));
    for (const row of rows) {
      if (normalizeMaterialKey(row.name) !== from || taken.has(Number(row.recipeId))) continue;
      await db.recipeIngredients.update(row.id, { name });
      count += 1;
    }
  });
  return count;
}

export async function deleteRawMaterial(id) {
  const mid = sanitizeProductId(id);
  if (!mid) return;
  await clearRawMaterialPortionPresets(mid);
  if (db.productPortionComponents) {
    await db.productPortionComponents.where('rawMaterialId').equals(mid).delete();
  }
  await db.rawMaterialPriceHistory.where('rawMaterialId').equals(mid).delete();
  await db.rawMaterials.delete(mid);
  try {
    await markMetaDeleted('rawMaterials', mid, new Date().toISOString());
  } catch { /* syncMeta optional in older DBs */ }
  await syncRawMaterialsActiveFromRecipes();
}

/**
 * מה מונע מחיקה של חומר גלם, חוץ ממתכונים: מלאי, אצוות (עקיבות), חוסרים, מנות, אריזת מוצר.
 * המתכון לא חוסם — שורת המרכיב נשארת עם השם והכמות.
 */
export async function materialDeleteBlockers(materialId) {
  const impact = await assessMaterialImpact([materialId]);
  const bits = [];
  if (impact.inventoryQty) bits.push(`יש מלאי (${impact.inventoryQty})`);
  if (impact.lotCount) bits.push(`יש אצוות (${impact.lotCount}) — נחוץ לעקיבות`);
  if (impact.shortageCount) bits.push(`ברשימת חוסרים (${impact.shortageCount})`);
  if (impact.portionCount) bits.push(`מסומן כמנה (${impact.portionCount})`);
  if (impact.packagingCount) bits.push(`אריזה של ${impact.packagingCount} מוצרים`);
  return { blockers: bits, recipes: impact.recipes };
}

/**
 * מחיקת חומרי גלם בלי לשבור מתכונים: שורות המרכיב במתכון נשארות (שם + כמות),
 * רק הקישור לשורת המחסן מתנתק. חומר עם מלאי/אצוות/חוסרים/מנות/אריזה — לא נמחק.
 */
export async function deleteRawMaterialsKeepRecipes(ids) {
  const deleted = [];
  const skipped = [];
  for (const raw of ids || []) {
    const mid = sanitizeProductId(raw);
    if (!mid) continue;
    const mat = await db.rawMaterials.get(mid);
    if (!mat) continue;
    const { blockers } = await materialDeleteBlockers(mid);
    if (blockers.length) {
      skipped.push({ id: mid, name: mat.name, reason: blockers.join(' · ') });
      continue;
    }
    const ings = await db.recipeIngredients.where('rawMaterialId').equals(mid).toArray();
    for (const ing of ings) {
      await db.recipeIngredients.update(ing.id, { rawMaterialId: null });
    }
    await deleteRawMaterial(mid);
    deleted.push({ id: mid, name: mat.name, hadPrice: (Number(mat.unitPrice) || 0) > 0 });
  }
  return { deleted, skipped };
}

/**
 * מועמדים לניקוי: שורות ריקות (בלי ספק/מחיר/מק״ט). לכל אחת — באילו מתכונים השם מופיע.
 * likelyJunk: לא מופיע באף מתכון, או נראה כמו טקסט ולא חומר (נקודתיים, לוכסן, «להוסיף»...).
 */
export async function getMaterialCleanupCandidates() {
  const [mats, ings, recipes, cats] = await Promise.all([
    db.rawMaterials.toArray(),
    db.recipeIngredients.toArray(),
    db.recipes.toArray(),
    db.supplierCategories.toArray(),
  ]);
  const recipeName = new Map(recipes.map((r) => [Number(r.id), r.name]));
  const catName = new Map(cats.map((c) => [Number(c.id), c.name]));
  const out = [];
  for (const m of mats) {
    if (!isEmptyMaterialRow(m)) continue;
    const keys = new Set([normalizeMaterialKey(m.name), ...getMaterialSynonyms(m).map(normalizeMaterialKey)].filter(Boolean));
    const recipeNames = [...new Set(ings
      .filter((i) => Number(i.rawMaterialId) === Number(m.id) || keys.has(normalizeMaterialKey(i.name)))
      .map((i) => recipeName.get(Number(i.recipeId)) || 'מתכון'))];
    out.push({
      id: m.id,
      name: m.name,
      categoryName: catName.get(Number(m.supplierCategoryId)) || 'ללא קטגוריה',
      recipeNames,
      textLike: looksLikeRecipeTextNotMaterial(m.name),
      likelyJunk: !recipeNames.length || looksLikeRecipeTextNotMaterial(m.name),
    });
  }
  out.sort((a, b) => (Number(b.likelyJunk) - Number(a.likelyJunk)) || a.name.localeCompare(b.name, 'he'));
  return out;
}

async function clearRawMaterialPortionPresets(materialId) {
  const mid = Number(materialId);
  if (!mid) return;
  const existing = await db.groupPortionPresets
    .where('sourceRawMaterialId')
    .equals(mid)
    .toArray();
  for (const row of existing) {
    await deletePortionPresetIngredientSettings(row.id);
    if (db.portionPresetLinks) {
      await db.portionPresetLinks.where('portionPresetId').equals(row.id).delete();
    }
    await db.groupPortionPresets.delete(row.id);
  }
}

/** מזהי המוצרים המשויכים לחומר גלם שמסומן כמנה (תומך גם בשדה הישן היחיד) */
export function getMaterialPortionProductIds(mat) {
  const raw = Array.isArray(mat?.portionProductIds) && mat.portionProductIds.length
    ? mat.portionProductIds
    : (mat?.portionProductId ? [mat.portionProductId] : []);
  return [...new Set(raw.map(sanitizeProductId).filter(Boolean))];
}

/** סימון חומר גלם כמנה + שיוך למוצר אחד או יותר (לתזרים) + משקל מנה בק"ג */
export async function setRawMaterialAsPortion(materialId, {
  enabled = false,
  productId = null,
  productIds = null,
  weightKg = null,
} = {}) {
  const mid = sanitizeProductId(materialId);
  if (!mid) throw new ValidationError('חומר גלם לא תקין');
  const mat = await db.rawMaterials.get(mid);
  if (!mat) throw new ValidationError('חומר גלם לא נמצא');

  if (!enabled) {
    await db.rawMaterials.update(mid, {
      isPortion: false,
      portionProductId: null,
      portionProductIds: [],
      portionWeightKg: null,
    });
    await clearRawMaterialPortionPresets(mid);
    return;
  }

  const rawIds = Array.isArray(productIds) && productIds.length ? productIds : [productId];
  const pids = [...new Set(rawIds.map(sanitizeProductId).filter(Boolean))];
  // בלי מוצרים = זמין בכל התזרימים (נרשם דרך «חומרים מוכנים»)
  for (const pid of pids) {
    const product = await db.products.get(pid);
    if (!product) throw new ValidationError('מוצר לא נמצא');
  }

  const w = sanitizePortionSize(weightKg);
  if (w == null) throw new ValidationError('הגדר משקל מנה (ק"ג)');

  await db.rawMaterials.update(mid, {
    isPortion: true,
    portionProductId: pids[0] ?? null,
    portionProductIds: pids,
    portionWeightKg: w,
  });
  await syncRawMaterialPortionPreset(mid);
}

/** סנכרון מנה מתזרים מחומר גלם שמסומן כמנה — מנה לכל קבוצת קטגוריה של המוצרים */
export async function syncRawMaterialPortionPreset(materialId) {
  const mid = sanitizeProductId(materialId);
  if (!mid) return;
  const mat = await db.rawMaterials.get(mid);
  if (!mat?.isPortion) {
    await clearRawMaterialPortionPresets(mid);
    return;
  }

  const pids = getMaterialPortionProductIds(mat);
  const w = sanitizePortionSize(mat.portionWeightKg);
  if (!pids.length || w == null) {
    await clearRawMaterialPortionPresets(mid);
    return;
  }

  const productsByGroup = new Map();
  for (const pid of pids) {
    const product = await db.products.get(pid);
    if (!product) continue;
    let categoryGroupId = PORTION_CATALOG_ONLY_GROUP_ID;
    if (product.categoryId) {
      const cat = await db.categories.get(product.categoryId);
      if (cat?.groupId) categoryGroupId = Number(cat.groupId);
    }
    if (!productsByGroup.has(categoryGroupId)) productsByGroup.set(categoryGroupId, []);
    productsByGroup.get(categoryGroupId).push(pid);
  }
  if (!productsByGroup.size) {
    await clearRawMaterialPortionPresets(mid);
    return;
  }

  const presetData = {
    name: mat.name,
    weight: w,
    extra: 'חומר גלם · מנה',
    sourceRawMaterialId: mid,
    sourceRecipeId: null,
  };

  const existing = await db.groupPortionPresets
    .where('sourceRawMaterialId')
    .equals(mid)
    .toArray();

  for (const row of existing) {
    if (!productsByGroup.has(Number(row.categoryGroupId))) {
      await deletePortionPresetIngredientSettings(row.id);
      if (db.portionPresetLinks) {
        await db.portionPresetLinks.where('portionPresetId').equals(row.id).delete();
      }
      await db.groupPortionPresets.delete(row.id);
    }
  }

  const fresh = await db.groupPortionPresets
    .where('sourceRawMaterialId')
    .equals(mid)
    .toArray();

  for (const [categoryGroupId, groupPids] of productsByGroup.entries()) {
    let presetId = fresh.find((p) => Number(p.categoryGroupId) === Number(categoryGroupId))?.id;

    if (presetId) {
      await db.groupPortionPresets.update(presetId, presetData);
    } else {
      const groupPresets = await db.groupPortionPresets
        .where('categoryGroupId')
        .equals(categoryGroupId)
        .toArray();
      const maxOrder = groupPresets.reduce((m, p) => Math.max(m, p.sortOrder ?? 0), 0);
      const catalogMax = (await db.groupPortionPresets.toArray())
        .reduce((m, p) => Math.max(m, p.catalogSortOrder ?? 0), 0);
      presetId = await db.groupPortionPresets.add({
        categoryGroupId,
        ...presetData,
        sortOrder: maxOrder + 1,
        catalogSortOrder: catalogMax + 1,
      });
    }

    if (db.portionPresetLinks) {
      await db.portionPresetLinks.where('portionPresetId').equals(presetId).delete();
      let order = 1;
      for (const pid of groupPids) {
        await db.portionPresetLinks.add({
          portionPresetId: presetId,
          linkType: 'product',
          targetId: pid,
          sortOrder: order,
        });
        order += 1;
      }
    }
  }
}

export function sanitizeMaterialSynonyms(raw) {
  const list = Array.isArray(raw) ? raw : [];
  const seen = new Set();
  const out = [];
  for (const item of list) {
    const s = sanitizeName(String(item || ''), 80);
    if (!s) continue;
    const key = s.toLocaleLowerCase('he');
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(s);
    if (out.length >= 24) break;
  }
  return out;
}

export function getMaterialSynonyms(material) {
  return sanitizeMaterialSynonyms(material?.synonyms);
}

/** חיפוש חומר גלם לפי שם, מילים נרדפות, ברקוד, מק״ט או שם ספק */
export function materialMatchesSearch(material, query, { supplierName = '' } = {}) {
  const q = String(query || '').trim().toLocaleLowerCase('he');
  if (!q) return true;
  const name = String(material?.name || '').toLocaleLowerCase('he');
  if (name.includes(q)) return true;
  if (getMaterialBarcodes(material).some((c) => c.toLocaleLowerCase('he').includes(q))) return true;
  const sku = String(material?.sku || '').toLocaleLowerCase('he');
  if (sku && sku.includes(q)) return true;
  const notes = String(material?.notes || '').toLocaleLowerCase('he');
  if (notes && notes.includes(q)) return true;
  const sup = String(supplierName || '').toLocaleLowerCase('he');
  if (sup && sup.includes(q)) return true;
  return getMaterialSynonyms(material).some((s) => s.toLocaleLowerCase('he').includes(q));
}

export function normalizeMaterialKey(name) {
  const s = sanitizeName(name, 80);
  return s ? s.toLocaleLowerCase('he') : '';
}

async function priceHistoryEntryExists(rawMaterialId, effectiveDate, price) {
  const rows = await db.rawMaterialPriceHistory
    .where('[rawMaterialId+effectiveDate]')
    .equals([rawMaterialId, effectiveDate])
    .toArray();
  const p = sanitizeMoney(price);
  return rows.some((r) => sanitizeMoney(r.price) === p);
}

export async function getMasterMaterialsList(supplierCategoryId) {
  let rows = await db.rawMaterials.toArray();
  const cid = supplierCategoryId ? sanitizeProductId(supplierCategoryId) : null;
  if (cid) rows = rows.filter((m) => sameNumericId(m.supplierCategoryId, cid));

  const list = [];
  for (const { canonical, members } of clusterMaterialRows(rows)) {
    if (!canonical) continue;
    const key = normalizeMaterialKey(canonical.name);
    if (!key) continue;
    const offers = [...members].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.id - b.id);
    const supplierIds = new Set(offers.filter((o) => o.supplierId).map((o) => o.supplierId));
    const recipeDefault = offers.find((o) => o.isRecipeDefault) || null;
    list.push({
      key,
      name: canonical.name,
      supplierCategoryId: canonical.supplierCategoryId,
      offers,
      primaryId: canonical.id,
      supplierCount: supplierIds.size,
      recipeDefaultId: recipeDefault?.id || null,
      recipeDefaultSupplierId: recipeDefault?.supplierId || null,
    });
  }
  list.sort((a, b) => a.name.localeCompare(b.name, 'he'));
  return list;
}

/**
 * מחיקת מחיר שגוי אחד מהיסטוריית המחירים (טעות הקלדה/סריקה).
 * המחיר האחרון של החומר הוא המחיר הנוכחי שלו — אותו לא מוחקים (משנים בעריכת החומר),
 * כך שהמחיקה לעולם לא משנה את מחיר החומר או את עלות המתכונים.
 */
export async function deletePriceHistoryEntry(historyId) {
  const hid = sanitizeProductId(historyId);
  if (!hid) throw new ValidationError('רשומה לא תקינה');
  return db.transaction('rw', db.rawMaterialPriceHistory, async () => {
    const row = await db.rawMaterialPriceHistory.get(hid);
    if (!row) throw new ValidationError('המחיר כבר נמחק');
    const history = await getPriceHistory(row.rawMaterialId);
    if (history.length && Number(history[0].id) === hid) {
      throw new ValidationError('זה המחיר הנוכחי של החומר — משנים אותו ב«עריכה», לא במחיקה');
    }
    await db.rawMaterialPriceHistory.delete(hid);
    return row;
  });
}

export async function getCombinedPriceHistory(materialId) {
  const mats = await getMaterialCluster(materialId);
  if (!mats.length) return [];
  const suppliers = await getSuppliers();
  const supMap = new Map(suppliers.map((s) => [s.id, s.name]));
  const matById = new Map(mats.map((m) => [m.id, m]));

  const rows = [];
  for (const mat of mats) {
    const history = await getPriceHistory(mat.id);
    for (const h of history) {
      rows.push({
        ...h,
        rawMaterialId: mat.id,
        supplierName: mat.supplierId ? supMap.get(mat.supplierId) || '' : '',
        pricePerKg: computePricePerKg(h.price, mat.packageWeightGrams),
      });
    }
  }
  rows.sort((a, b) => {
    const d = b.effectiveDate.localeCompare(a.effectiveDate);
    if (d !== 0) return d;
    const c = (b.createdAt || '').localeCompare(a.createdAt || '');
    if (c !== 0) return c;
    // אותו תאריך ואותה מילישנייה (יצירה + עדכון מחיר מיידי, למשל בייבוא) — הרשומה שנשמרה אחרונה קובעת
    return (Number(b.id) || 0) - (Number(a.id) || 0);
  });
  return rows;
}

export async function assignMaterialToSupplier({
  name, supplierCategoryId, supplierId, unitPrice, packageWeightGrams, unit,
}) {
  const trimmed = sanitizeName(name, 80);
  const cid = sanitizeProductId(supplierCategoryId);
  const sid = sanitizeProductId(supplierId);
  if (!trimmed) throw new ValidationError('שם חומר לא תקין');
  if (!cid) throw new ValidationError('קטגוריה לא תקינה');
  if (!sid) throw new ValidationError('ספק לא תקין');

  const all = await db.rawMaterials.toArray();
  const key = normalizeMaterialKey(trimmed);
  const sameKey = all.filter((m) => normalizeMaterialKey(m.name) === key);
  const canonicalName = sameKey.length ? sameKey[0].name : trimmed;

  let mat = await findRawMaterialBySupplierAndName(sid, canonicalName);
  if (mat) {
    const patch = {};
    if (unit) patch.unit = unit;
    if (packageWeightGrams != null && packageWeightGrams !== '') {
      patch.packageWeightGrams = packageWeightGrams;
    }
    if (Object.keys(patch).length) await updateRawMaterial(mat.id, patch);
    if (unitPrice != null && unitPrice !== '') {
      const price = sanitizeMoney(unitPrice);
      if (price >= 0) {
        await addRawMaterialPriceEntry(mat.id, { price, effectiveDate: todayISO() }, { skipDuplicate: true });
      }
    }
    return mat.id;
  }

  return addRawMaterial({
    supplierCategoryId: cid,
    name: canonicalName,
    unit: unit || 'ק"ג',
    unitPrice: unitPrice ?? 0,
    supplierId: sid,
    packageWeightGrams,
  });
}

export async function getDuplicateMaterialGroups() {
  const all = await db.rawMaterials.toArray();
  const byKey = new Map();
  for (const m of all) {
    const key = normalizeMaterialKey(m.name);
    if (!key) continue;
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key).push(m);
  }
  return Array.from(byKey.entries())
    .filter(([, mats]) => mats.length > 1)
    .map(([key, materials]) => ({
      key,
      name: materials[0].name,
      materials: materials.sort((a, b) => a.id - b.id),
    }))
    .sort((a, b) => a.name.localeCompare(b.name, 'he'));
}

function stripHebrewNiqqud(s) {
  return s.replace(/[\u0591-\u05C7]/g, '');
}

/** נרמול «רך» להשוואת דמיון שמות — חזק יותר מ-normalizeMaterialKey: מסיר ניקוד, גרשיים/מקף עברי, רווחים כפולים */
function looseNameKey(name) {
  let s = stripHebrewNiqqud(String(name || ''));
  s = s.replace(/[׳״"'‘’“”]/g, '');
  s = s.replace(/[־\-_]/g, ' ');
  s = s.replace(/\s+/g, ' ').trim();
  return s.toLocaleLowerCase('he');
}

function nameTokens(looseKey) {
  return looseKey.split(' ').filter(Boolean);
}

/** מרחק Levenshtein — נקרא רק על מחרוזות קצרות שכבר עברו סינון bucket, אז ה-O(n*m) זניח */
function levenshteinDistance(a, b) {
  const m = a.length;
  const n = b.length;
  if (!m) return n;
  if (!n) return m;
  const dp = new Array(n + 1);
  for (let j = 0; j <= n; j++) dp[j] = j;
  for (let i = 1; i <= m; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= n; j++) {
      const tmp = dp[j];
      dp[j] = a[i - 1] === b[j - 1] ? prev : 1 + Math.min(prev, dp[j], dp[j - 1]);
      prev = tmp;
    }
  }
  return dp[n];
}

const NAME_FILLER_TOKENS = new Set([
  'קג', 'קילו', 'גרם', 'גר', 'ליטר', 'מל', 'יח', 'שק', 'קרטון', 'חבילה', 'יחידה',
]);

function isNameFillerToken(token) {
  if (/^\d+([.,]\d+)?$/.test(token)) return true;
  return NAME_FILLER_TOKENS.has(token);
}

/**
 * הצעת דמיון בלבד. מילה נוספת (סוכר / אבקת סוכר, חלב / חלב מרוכז) היא מוצר אחר.
 * נשארים: טעות כתיב קצרה, ואותו שם עם מספר או יחידת מידה.
 */
function looseNamesAreSimilar(a, b) {
  if (!a || !b || a === b) return false;
  const minLen = Math.min(a.length, b.length);
  if (minLen < 2) return false;

  const aCore = nameTokens(a).filter((t) => !isNameFillerToken(t));
  const bCore = nameTokens(b).filter((t) => !isNameFillerToken(t));
  if (aCore.length && bCore.length && aCore.length === bCore.length) {
    const bSet = new Set(bCore);
    if (aCore.every((t) => bSet.has(t))) return true;
  }

  if (Math.max(a.length, b.length) <= 14) {
    const ratio = 1 - levenshteinDistance(a, b) / Math.max(a.length, b.length);
    if (ratio >= 0.72) return true;
  }
  return false;
}

/**
 * מקבץ חומרי גלם לפי דמיון שמות (לא רק זהות מדויקת) — להצעה בלבד, בלי איחוד אוטומטי.
 * יעיל על כמויות גדולות: משווה רק בתוך "דליים" (אותה מילה ראשונה / אותה אות ראשונה)
 * במקום O(n²) על כל הזוגות. אות ראשונה (לא 2) כי טעויות/חסרות אות תנועה מוקדמת
 * (למשל «סכר» מול «סוכר») כבר משנות את התו השני.
 */
export async function getSimilarMaterialNameGroups({ minGroupSize = 2 } = {}) {
  const all = await db.rawMaterials.toArray();
  const byKey = new Map(); // normalizeMaterialKey → materials[] (שם זהה — לא חלק מהתכונה הזו)
  for (const m of all) {
    const key = normalizeMaterialKey(m.name);
    if (!key) continue;
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key).push(m);
  }

  const entries = [...byKey.entries()].map(([key, materials]) => ({
    key,
    loose: looseNameKey(materials[0].name),
    materials,
  })).filter((e) => e.loose);

  // דליים: מילה ראשונה + אות ראשונה — מגבילים השוואות לזוגות שסביר שדומים
  const byFirstToken = new Map();
  const byPrefix = new Map();
  for (const e of entries) {
    const tokens = nameTokens(e.loose);
    const firstToken = tokens[0] || '';
    if (firstToken) {
      if (!byFirstToken.has(firstToken)) byFirstToken.set(firstToken, []);
      byFirstToken.get(firstToken).push(e);
    }
    const prefix = e.loose.slice(0, 1);
    if (prefix) {
      if (!byPrefix.has(prefix)) byPrefix.set(prefix, []);
      byPrefix.get(prefix).push(e);
    }
  }

  const parent = new Map(entries.map((e) => [e.key, e.key]));
  function find(k) {
    while (parent.get(k) !== k) {
      parent.set(k, parent.get(parent.get(k)));
      k = parent.get(k);
    }
    return k;
  }
  function union(a, b) {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(ra, rb);
  }

  for (const e of entries) {
    const tokens = nameTokens(e.loose);
    const candidates = new Set([
      ...(byFirstToken.get(tokens[0] || '') || []),
      ...(byPrefix.get(e.loose.slice(0, 1)) || []),
    ]);
    for (const other of candidates) {
      if (other.key === e.key) continue;
      if (looseNamesAreSimilar(e.loose, other.loose)) union(e.key, other.key);
    }
  }

  const clusters = new Map();
  for (const e of entries) {
    const root = find(e.key);
    if (!clusters.has(root)) clusters.set(root, []);
    clusters.get(root).push(e);
  }

  const groups = [];
  for (const members of clusters.values()) {
    if (members.length < minGroupSize) continue;
    const materials = members.flatMap((e) => e.materials).sort((a, b) => a.id - b.id);
    const names = [...new Set(members.map((e) => e.materials[0].name))];
    const suggestedTargetId = [...members]
      .sort((a, b) => (
        b.materials.length - a.materials.length
        || b.materials[0].name.length - a.materials[0].name.length
        || a.materials[0].id - b.materials[0].id
      ))[0].materials[0].id;
    groups.push({
      id: members.map((e) => e.key).sort().join('|'),
      names,
      materials,
      suggestedTargetId,
    });
  }
  groups.sort((a, b) => a.names[0].localeCompare(b.names[0], 'he'));
  return groups;
}

/** בונה מילים נרדפות לאיחוד — שמות/מילים נרדפות של הרשומות המאוחדות (בלי שם היעד) */
export function buildMergedMaterialSynonyms(keep, others = []) {
  if (!keep) return [];
  const keepKey = normalizeMaterialKey(keep.name);
  const collected = [...getMaterialSynonyms(keep)];
  for (const m of others || []) {
    if (!m) continue;
    const nameKey = normalizeMaterialKey(m.name);
    if (nameKey && nameKey !== keepKey) collected.push(m.name);
    collected.push(...getMaterialSynonyms(m));
  }
  return sanitizeMaterialSynonyms(
    collected.filter((s) => normalizeMaterialKey(s) !== keepKey),
  );
}

/** ממלא שדות חסרים ביעד מתוך רשומות מאוחדות — לא דורס ערכים קיימים ביעד */
export function materialFieldFillPatch(keep, others, { preserveCrossSupplierOffers = false } = {}) {
  const patch = {};
  const keepSup = Number(keep.supplierId) || 0;
  // כששומרים הצעות ספק נפרדות — ממלאים מחיר/אריזה/ספק רק מאותו ספק של היעד
  const sameSupplierOthers = (others || []).filter((o) => (Number(o.supplierId) || 0) === keepSup);
  const fillOthers = preserveCrossSupplierOffers ? sameSupplierOthers : (others || []);
  const fieldSources = fillOthers;

  if (!keep.packageWeightGrams) {
    const from = fieldSources.find((o) => o.packageWeightGrams);
    if (from) patch.packageWeightGrams = from.packageWeightGrams;
  }
  if (sanitizeProcessedPricePerKg(keep.processedPricePerKg) == null) {
    const from = fieldSources.find((o) => sanitizeProcessedPricePerKg(o.processedPricePerKg) != null);
    if (from) patch.processedPricePerKg = from.processedPricePerKg;
  }
  // אל תעתיק ספק מהצעה אחרת כששומרים הצעות ספקים נפרדות
  if (!keep.supplierId && !preserveCrossSupplierOffers) {
    const from = fillOthers.find((o) => o.supplierId);
    if (from) patch.supplierId = from.supplierId;
  }
  if (!String(keep.unit || '').trim()) {
    const from = fieldSources.find((o) => String(o.unit || '').trim());
    if (from) patch.unit = from.unit;
  }
  if (!keep.supplierCategoryId) {
    const from = (others || []).find((o) => o.supplierCategoryId) || fieldSources.find((o) => o.supplierCategoryId);
    if (from) patch.supplierCategoryId = from.supplierCategoryId;
  }
  if (!getMaterialBarcodes(keep).length) {
    const from = fieldSources.find((o) => getMaterialBarcodes(o).length);
    if (from) {
      const codes = getMaterialBarcodes(from);
      patch.barcode = codes[0] || null;
      patch.barcodes = codes;
    }
  }
  if (!sanitizeSku(keep.sku)) {
    const from = fieldSources.find((o) => sanitizeSku(o.sku));
    if (from) patch.sku = sanitizeSku(from.sku);
  }
  if (!sanitizeMaterialNotes(keep.notes)) {
    const from = fieldSources.find((o) => sanitizeMaterialNotes(o.notes));
    if (from) patch.notes = sanitizeMaterialNotes(from.notes);
  }
  if (sanitizeMinOrderQty(keep.minOrderQty) == null) {
    const from = fieldSources.find((o) => sanitizeMinOrderQty(o.minOrderQty) != null);
    if (from) patch.minOrderQty = sanitizeMinOrderQty(from.minOrderQty);
  }
  {
    const mergedAllergens = sanitizeProductAllergenIds([
      ...(keep.allergens || []),
      ...(others || []).flatMap((o) => o.allergens || []),
    ]);
    const keepAllergens = sanitizeProductAllergenIds(keep.allergens);
    if (mergedAllergens.length && mergedAllergens.join(',') !== keepAllergens.join(',')) {
      patch.allergens = mergedAllergens;
    }
  }
  if ((Number(keep.unitPrice) || 0) <= 0) {
    // מחיר חי של יעד — רק מאותו ספק (או ממיזוג מלא), לא מהצעת ספק אחר
    const from = fillOthers.find((o) => (Number(o.unitPrice) || 0) > 0);
    if (from) patch.unitPrice = from.unitPrice;
  }
  if (!keep.packagingKind) {
    const from = fieldSources.find((o) => o.packagingKind);
    if (from) {
      patch.packagingKind = from.packagingKind;
      if (from.packUnitsCount != null) patch.packUnitsCount = from.packUnitsCount;
      if (from.packProductsPerUnit != null) patch.packProductsPerUnit = from.packProductsPerUnit;
      if (from.packLinkedProductId) patch.packLinkedProductId = from.packLinkedProductId;
      if (from.packLinkedCategoryId) patch.packLinkedCategoryId = from.packLinkedCategoryId;
    }
  } else {
    if (keep.packUnitsCount == null) {
      const from = fieldSources.find((o) => o.packUnitsCount != null);
      if (from) patch.packUnitsCount = from.packUnitsCount;
    }
    if (keep.packProductsPerUnit == null) {
      const from = fieldSources.find((o) => o.packProductsPerUnit != null);
      if (from) patch.packProductsPerUnit = from.packProductsPerUnit;
    }
    if (!keep.packLinkedProductId && !keep.packLinkedCategoryId) {
      const from = fieldSources.find((o) => o.packLinkedProductId || o.packLinkedCategoryId);
      if (from?.packLinkedProductId) patch.packLinkedProductId = from.packLinkedProductId;
      else if (from?.packLinkedCategoryId) patch.packLinkedCategoryId = from.packLinkedCategoryId;
    }
  }
  if (!keep.isPortion) {
    const from = fieldSources.find((o) => o.isPortion && getMaterialPortionProductIds(o).length);
    if (from) {
      const fromPids = getMaterialPortionProductIds(from);
      patch.isPortion = true;
      patch.portionProductId = fromPids[0];
      patch.portionProductIds = fromPids;
      if (from.portionWeightKg != null) patch.portionWeightKg = from.portionWeightKg;
    }
  } else if (keep.portionWeightKg == null) {
    const from = fieldSources.find((o) => o.portionWeightKg != null);
    if (from) patch.portionWeightKg = from.portionWeightKg;
  }
  return patch;
}

/**
 * האם רשומה שאינה יעד צריכה להישאר כהצעת ספק נפרדת תחת שם היעד.
 * רק כשיש ספק שונה מהיעד + מחיר — בלי מחיר אין טעם בהצעה נפרדת.
 * אם ליעד אין ספק — לא משאירים הצעות בנפרד בהתחלה (קודם סופגים ליעד כדי לצמצם כפילויות).
 */
export function shouldPreserveMaterialAsSupplierOffer(keep, other) {
  if (!keep || !other || keep.id === other.id) return false;
  const keepSup = Number(keep.supplierId) || 0;
  if (!keepSup) return false;
  const otherSup = Number(other.supplierId) || 0;
  if (!otherSup) return false;
  if ((Number(other.unitPrice) || 0) <= 0) return false;
  if (otherSup === keepSup) return false;
  return true;
}

/**
 * ממיין חומרים לאיחוד: ספיגה ליעד / הצעת ספק אחת לכל ספק אחר / ספיגה להצעה קיימת.
 * אם ליעד אין ספק — סופגים קודם את ההצעה הראשונה עם מחיר (היעד מקבל ספק+מחיר), והשאר לפי הכלל הרגיל.
 */
export function classifyMaterialsForMerge(keep, others = [], { existingOffers = [] } = {}) {
  const absorbIntoKeep = [];
  const preserve = [];
  const absorbIntoOffer = []; // { target, mat }
  if (!keep) return { absorbIntoKeep, preserve, absorbIntoOffer };

  let workingKeep = keep;
  const queue = [...(others || [])];

  // יעד בלי ספק: קודם סופגים הצעה אחת עם מחיר כדי שהיעד יהפוך לרשומה «אמיתית»
  if (!(Number(workingKeep.supplierId) || 0)) {
    const idx = queue.findIndex((m) => (Number(m.supplierId) || 0) > 0 && (Number(m.unitPrice) || 0) > 0);
    if (idx >= 0) {
      const [first] = queue.splice(idx, 1);
      absorbIntoKeep.push(first);
      workingKeep = {
        ...workingKeep,
        supplierId: first.supplierId,
        unitPrice: first.unitPrice || workingKeep.unitPrice,
      };
    }
  }

  const offerBySupplier = new Map();
  const keepSup = Number(workingKeep.supplierId) || 0;
  if (keepSup) offerBySupplier.set(keepSup, workingKeep);
  // הצעות שכבר תחת אותו שם במחסן (ספקים אחרים) — כדי לא ליצור כפילות ספק אחרי איחוד
  for (const offer of existingOffers || []) {
    if (!offer || offer.id === workingKeep.id) continue;
    const sup = Number(offer.supplierId) || 0;
    if (sup && !offerBySupplier.has(sup)) offerBySupplier.set(sup, offer);
  }

  for (const mat of queue) {
    if (!shouldPreserveMaterialAsSupplierOffer(workingKeep, mat)) {
      absorbIntoKeep.push(mat);
      continue;
    }
    const sup = Number(mat.supplierId);
    if (offerBySupplier.has(sup)) {
      const target = offerBySupplier.get(sup);
      if (target.id === workingKeep.id) absorbIntoKeep.push(mat);
      else absorbIntoOffer.push({ target, mat });
    } else {
      offerBySupplier.set(sup, mat);
      preserve.push(mat);
    }
  }

  return { absorbIntoKeep, preserve, absorbIntoOffer, workingKeep };
}

/** איזו רשומה תשמש ברירת מחדל למתכונים אחרי איחוד (מבין היעד + הצעות שנשמרו) */
export function pickMergeRecipeDefaultId(keep, others, { preservedIds = [] } = {}) {
  if (!keep) return null;
  const preserved = new Set((preservedIds || []).map(Number));
  if (keep.isRecipeDefault) return keep.id;
  for (const m of others || []) {
    if (m?.isRecipeDefault && preserved.has(Number(m.id))) return m.id;
  }
  if ((others || []).some((m) => m?.isRecipeDefault)) return keep.id;
  return null;
}

async function retargetMaterialRefs(fromId, toId, { productsCache } = {}) {
  if (!fromId || !toId || fromId === toId) return;
  if (db.products) {
    const products = productsCache || await db.products.toArray();
    for (const p of products) {
      if (Number(p.packagingMaterialId) === fromId) {
        await db.products.update(p.id, { packagingMaterialId: toId });
      }
    }
  }
  if (db.supplierShortages) {
    const shortages = await db.supplierShortages.where('rawMaterialId').equals(fromId).toArray();
    for (const row of shortages) {
      await db.supplierShortages.update(row.id, { rawMaterialId: toId });
    }
  }
  if (db.groupPortionPresets) {
    const presets = await db.groupPortionPresets.where('sourceRawMaterialId').equals(fromId).toArray();
    for (const row of presets) {
      await db.groupPortionPresets.update(row.id, { sourceRawMaterialId: toId });
    }
  }
  if (db.productPortionComponents) {
    const rows = await db.productPortionComponents.where('rawMaterialId').equals(fromId).toArray();
    for (const row of rows) {
      const dup = await db.productPortionComponents
        .where('[productId+rawMaterialId]')
        .equals([row.productId, toId])
        .first();
      if (dup) {
        await db.productPortionComponents.delete(row.id);
      } else {
        await db.productPortionComponents.update(row.id, { rawMaterialId: toId });
      }
    }
  }
  if (db.inventoryBalances) {
    const fromBal = await db.inventoryBalances.where('rawMaterialId').equals(fromId).first();
    if (fromBal) {
      const toBal = await db.inventoryBalances.where('rawMaterialId').equals(toId).first();
      if (toBal) {
        const qty = (Number(toBal.qtyOnHand) || 0) + (Number(fromBal.qtyOnHand) || 0);
        const minQty = toBal.minQty != null ? toBal.minQty : fromBal.minQty;
        await db.inventoryBalances.update(toBal.id, {
          qtyOnHand: qty,
          ...(minQty != null ? { minQty } : {}),
        });
        await db.inventoryBalances.delete(fromBal.id);
      } else {
        await db.inventoryBalances.update(fromBal.id, { rawMaterialId: toId });
      }
    }
  }
  if (db.inventoryMovements) {
    const moves = await db.inventoryMovements.where('rawMaterialId').equals(fromId).toArray();
    for (const row of moves) {
      await db.inventoryMovements.update(row.id, { rawMaterialId: toId });
    }
  }
  if (db.activeLots) {
    const lots = await db.activeLots.where('rawMaterialId').equals(fromId).toArray();
    for (const row of lots) {
      await db.activeLots.update(row.id, { rawMaterialId: toId });
    }
  }
}

/** טבלאות שנכתבות בזמן איחוד חומרי גלם — חייבות להיות באותה טרנזקציה */
function materialMergeTxTables() {
  const tables = [db.rawMaterials, db.rawMaterialPriceHistory, db.recipeIngredients];
  if (db.products) tables.push(db.products);
  if (db.supplierShortages) tables.push(db.supplierShortages);
  if (db.groupPortionPresets) tables.push(db.groupPortionPresets);
  if (db.productPortionComponents) tables.push(db.productPortionComponents);
  if (db.inventoryBalances) tables.push(db.inventoryBalances);
  if (db.inventoryMovements) tables.push(db.inventoryMovements);
  if (db.activeLots) tables.push(db.activeLots);
  if (db.syncMeta) tables.push(db.syncMeta);
  return tables;
}

export async function mergeDuplicateMaterials(keepId, mergeIds) {
  const keep = sanitizeProductId(keepId);
  if (!keep) throw new ValidationError('חומר לא תקין');
  const ids = (mergeIds || []).map(sanitizeProductId).filter((id) => id && id !== keep);
  if (!ids.length) return;

  await db.transaction('rw', ...materialMergeTxTables(), async () => {
    const productsCache = db.products ? await db.products.toArray() : null;
    for (const mid of ids) {
      await mergeMaterialIntoKeep(keep, mid, { productsCache });
    }
  });
  await syncRawMaterialLatestPrice(keep);
  await syncRawMaterialsActiveFromRecipes();
}

async function foldSkuVariantsInto(keepId, fromMat) {
  const keepRow = await db.rawMaterials.get(keepId);
  if (!keepRow || !fromMat) return;
  const primaryKey = `${materialSkuKey(keepRow.sku)}|${keepRow.packageWeightGrams || ''}`;
  const seen = new Set([primaryKey]);
  const variants = [];
  const addLine = (line) => {
    const sku = sanitizeSku(line?.sku);
    const grams = line?.packageWeightGrams != null && line.packageWeightGrams !== ''
      ? sanitizePackageWeightGrams(line.packageWeightGrams)
      : null;
    const key = `${materialSkuKey(sku)}|${grams || ''}`;
    if (seen.has(key)) return;
    seen.add(key);
    if (!sku && !grams && !(Number(line?.unitPrice) > 0)) return;
    variants.push({
      sku,
      packageWeightGrams: grams,
      unitPrice: sanitizeMoney(line?.unitPrice || 0),
      processedPricePerKg: sanitizeProcessedPricePerKg(line?.processedPricePerKg),
      barcode: sanitizeBarcode(line?.barcode) || null,
    });
  };
  for (const line of getMaterialSkuLines(keepRow)) {
    if (!line.primary) addLine(line);
  }
  for (const line of getMaterialSkuLines(fromMat)) addLine(line);
  await db.rawMaterials.update(keepId, { skuVariants: sanitizeSkuVariants(variants) });
}

/**
 * סופג רשומה ליעד: מעביר קישורים והיסטוריית מחיר, בלי לשנות את שם המרכיב במתכון.
 */
async function mergeMaterialIntoKeep(keep, mid, { productsCache, skipCurrentPrice = false, keepOwnHistory = false } = {}) {
  if (!keep || !mid || keep === mid) return;
  const fromMat = await db.rawMaterials.get(mid);
  if (!fromMat) return;
  await foldSkuVariantsInto(keep, fromMat);

  const ings = await db.recipeIngredients.where('rawMaterialId').equals(mid).toArray();
  for (const ing of ings) {
    await db.recipeIngredients.update(ing.id, { rawMaterialId: keep });
  }

  // מחיר משורה עם אריזה בגודל אחר מומר לגודל האריזה של היעד (₪155 ל-10 ק״ג → ₪31 ל-2 ק״ג),
  // אחרת המחיר לק״ג של היעד משתבש
  const keepMat = await db.rawMaterials.get(keep);
  const keepGrams = Number(keepMat?.packageWeightGrams) || 0;
  const fromGrams = Number(fromMat.packageWeightGrams) || 0;
  const ratio = keepGrams > 0 && fromGrams > 0 && keepGrams !== fromGrams ? keepGrams / fromGrams : 1;
  const convert = (p) => (ratio === 1 ? p : Math.round(Number(p) * ratio * 100) / 100);

  const price = convert(Number(fromMat.unitPrice) || 0);
  if (!skipCurrentPrice && !keepOwnHistory && price > 0) {
    const date = todayISO();
    if (!(await priceHistoryEntryExists(keep, date, price))) {
      await db.rawMaterialPriceHistory.add({
        rawMaterialId: keep,
        price: sanitizeMoney(price),
        effectiveDate: date,
        createdAt: new Date().toISOString(),
      });
    }
  }

  // keepOwnHistory: המחיר של השורה הנספגת לא עובר (היסטוריה נשארת עליה, לא נמחקת)
  const history = keepOwnHistory ? [] : await db.rawMaterialPriceHistory.where('rawMaterialId').equals(mid).toArray();
  for (const h of history) {
    const hPrice = convert(h.price);
    const exists = await priceHistoryEntryExists(keep, h.effectiveDate, hPrice);
    if (exists) {
      await db.rawMaterialPriceHistory.delete(h.id);
    } else {
      await db.rawMaterialPriceHistory.update(h.id, { rawMaterialId: keep, price: sanitizeMoney(hPrice) });
    }
  }

  await retargetMaterialRefs(mid, keep, { productsCache });
  await db.rawMaterials.delete(mid);
  // Tombstone immediately so a live-sync pull can't resurrect the absorbed row
  // before pushDelete runs.
  try {
    await markMetaDeleted('rawMaterials', mid, new Date().toISOString());
  } catch { /* syncMeta optional in older DBs */ }
}

/**
 * איחוד ידני. שם המתכון לא נדרס.
 * - כל שם מאוחד נרשם כמילה נרדפת על היעד.
 * - ספק אחר, מק״ט אחר, או שורה בלי ספק — נשארים שורה חיה תחת אותה כותרת.
 * - אותו ספק ואותו מק״ט — נספג (השורה נמחקת, עם סימון מחיקה לענן).
 */
export async function mergeSelectedRawMaterials(keepId, mergeIds) {
  const keep = sanitizeProductId(keepId);
  if (!keep) throw new ValidationError('חומר לא תקין');
  const ids = [...new Set((mergeIds || []).map(sanitizeProductId).filter((id) => id && id !== keep))];
  if (!ids.length) throw new ValidationError('בחר לפחות חומר נוסף לאיחוד');

  const keepMat = await db.rawMaterials.get(keep);
  if (!keepMat) throw new ValidationError('חומר היעד לא נמצא');
  const others = [];
  for (const mid of ids) {
    const mat = await db.rawMaterials.get(mid);
    if (mat) others.push(mat);
  }
  if (!others.length) throw new ValidationError('לא נמצאו חומרים לאיחוד');

  const { absorb, link } = planMaterialMerge(keepMat, others);
  const synonyms = buildMergedMaterialSynonyms(keepMat, others);
  const fillPatch = materialFieldFillPatch(keepMat, absorb, { preserveCrossSupplierOffers: false });
  delete fillPatch.isRecipeDefault;
  const preferredUnitPrice = fillPatch.unitPrice != null
    ? fillPatch.unitPrice
    : ((Number(keepMat.unitPrice) || 0) > 0 ? keepMat.unitPrice : null);
  const linkedIds = link.map((m) => m.id);
  const defaultId = pickMergeRecipeDefaultId(keepMat, others, { preservedIds: linkedIds });

  await db.transaction('rw', ...materialMergeTxTables(), async () => {
    const productsCache = db.products ? await db.products.toArray() : null;
    for (const mat of absorb) {
      await mergeMaterialIntoKeep(keep, mat.id, { productsCache });
    }
    const patch = { ...fillPatch, synonyms, updatedAt: localDateTimeISO() };
    if (Object.keys(patch).length) {
      await db.rawMaterials.update(keep, patch);
    }
    // שורות שנשארות (ספק אחר) עוברות לקטגוריה של היעד — כדי שיופיעו בכרטיס אחד ולא בקטגוריה אחרת
    const keepCat = sanitizeProductId(keepMat.supplierCategoryId);
    if (keepCat) {
      for (const mat of link) {
        if (!sameNumericId(mat.supplierCategoryId, keepCat)) {
          await db.rawMaterials.update(mat.id, { supplierCategoryId: keepCat, updatedAt: localDateTimeISO() });
        }
      }
    }
  });

  if (defaultId) {
    const stillThere = await db.rawMaterials.get(defaultId);
    await setRawMaterialRecipeDefault(stillThere ? defaultId : keep, true);
  }
  if (absorb.length) await syncRawMaterialLatestPrice(keep);
  if (preferredUnitPrice != null && absorb.length) {
    await db.rawMaterials.update(keep, { unitPrice: preferredUnitPrice });
  }
  if (fillPatch.isPortion) await syncRawMaterialPortionPreset(keep);
  await syncRawMaterialsActiveFromRecipes();
  await syncRecipesAffectedByMaterial(keep);
  for (const oid of linkedIds) {
    await syncRecipesAffectedByMaterial(oid);
  }
  return { keepId: keep, preservedOfferIds: linkedIds, absorbedIds: absorb.map((m) => m.id) };
}

/**
 * איחוד «רק שם» (מגרסה 662): השורה הנספגת היא כפילות בלי ספק / עם מחיר לא נכון.
 * השם שלה (והמילים הנרדפות שלה) נכנסים כמילה נרדפת לחומר הראשי, מתכונים ואצוות עוברים אליו,
 * והשורה נמחקת. המחיר שלה לא עובר — לא כמחיר נוכחי ולא כהיסטוריה (שנשארת רשומה על השורה שנמחקה).
 * המחיר, הספק, המשקל וברירת המחדל של הראשי לא משתנים.
 */
export async function absorbMaterialsAsSynonyms(keepId, dropIds) {
  const keep = sanitizeProductId(keepId);
  if (!keep) throw new ValidationError('חומר לא תקין');
  const keepMat = await db.rawMaterials.get(keep);
  if (!keepMat) throw new ValidationError('חומר היעד לא נמצא');
  const ids = [...new Set((dropIds || []).map(sanitizeProductId).filter((id) => id && id !== keep))];
  const others = [];
  for (const mid of ids) {
    const mat = await db.rawMaterials.get(mid);
    if (mat) others.push(mat);
  }
  if (!others.length) throw new ValidationError('לא נמצאו חומרים לאיחוד');
  const synonyms = buildMergedMaterialSynonyms(keepMat, others);
  const kept = {
    unitPrice: keepMat.unitPrice,
    supplierId: keepMat.supplierId ?? null,
    packageWeightGrams: keepMat.packageWeightGrams ?? null,
  };
  const hadDefault = others.some((m) => m.isRecipeDefault);
  await db.transaction('rw', ...materialMergeTxTables(), async () => {
    const productsCache = db.products ? await db.products.toArray() : null;
    for (const mat of others) {
      await mergeMaterialIntoKeep(keep, mat.id, { productsCache, skipCurrentPrice: true, keepOwnHistory: true });
    }
    await db.rawMaterials.update(keep, { ...kept, synonyms, updatedAt: localDateTimeISO() });
  });
  if (hadDefault && !keepMat.isRecipeDefault) await setRawMaterialRecipeDefault(keep, true);
  await syncRecipesAffectedByMaterial(keep);
  return { keepId: keep, absorbedIds: others.map((m) => m.id) };
}

/**
 * קישור מהצעת AI: ברירת המחדל נשארת השורה במחסן.
 * השאר נמחקות ונכנסות לתוכה כמילה נרדפת וכמק״ט. המחיר, הספק והמשקל שלה לא מתחלפים.
 * שם המרכיב במתכון לא נדרס. מלאי, אצוות וקישורים עוברים אליה, והשורה שנמחקה מסומנת לענן.
 */
export async function absorbMaterialsIntoDefault(keepId, otherIds) {
  const keep = sanitizeProductId(keepId);
  if (!keep) throw new ValidationError('חומר לא תקין');
  const keepMat = await db.rawMaterials.get(keep);
  if (!keepMat) throw new ValidationError('חומר היעד לא נמצא');
  const ids = [...new Set((otherIds || []).map(sanitizeProductId).filter((id) => id && id !== keep))];
  if (!ids.length) throw new ValidationError('בחר לפחות חומר נוסף לקישור');
  const others = [];
  for (const mid of ids) {
    const mat = await db.rawMaterials.get(mid);
    if (mat) others.push(mat);
  }
  if (!others.length) throw new ValidationError('לא נמצאו חומרים לקישור');

  const kept = {
    name: keepMat.name,
    unitPrice: keepMat.unitPrice,
    supplierId: keepMat.supplierId ?? null,
    processedPricePerKg: keepMat.processedPricePerKg ?? null,
    packageWeightGrams: keepMat.packageWeightGrams ?? null,
    sku: sanitizeSku(keepMat.sku),
  };
  const synonyms = buildMergedMaterialSynonyms(keepMat, others);
  const extraCodes = [];
  for (const mat of others) extraCodes.push(...getMaterialBarcodes(mat));

  await db.transaction('rw', ...materialMergeTxTables(), async () => {
    const productsCache = db.products ? await db.products.toArray() : null;
    for (const mat of others) {
      await mergeMaterialIntoKeep(keep, mat.id, { productsCache, skipCurrentPrice: true });
    }
    const fresh = await db.rawMaterials.get(keep);
    const surviving = await db.rawMaterials.toArray();
    const taken = new Set();
    for (const row of surviving) {
      if (Number(row.id) === Number(keep)) continue;
      for (const code of getMaterialBarcodes(row)) taken.add(code.toLocaleLowerCase('he'));
    }
    const barcodes = sanitizeMaterialBarcodes([
      ...getMaterialBarcodes(fresh || keepMat),
      ...extraCodes.filter((code) => !taken.has(String(code).toLocaleLowerCase('he'))),
    ]);
    await db.rawMaterials.update(keep, {
      ...kept,
      synonyms,
      barcode: barcodes[0] || null,
      barcodes,
      updatedAt: localDateTimeISO(),
    });
  });

  await setRawMaterialRecipeDefault(keep, true);
  await syncRecipesAffectedByMaterial(keep);
  return { keepId: keep, absorbedIds: others.map((m) => m.id) };
}

/** שומר מספר רשומות (ספקים) — לא מסומנות מאוחדות לרשומת יעד מתאימה */
export async function mergeDuplicateMaterialsKeeping(keepIds, mergeIds) {
  const keeps = [...new Set((keepIds || []).map(sanitizeProductId).filter(Boolean))];
  if (!keeps.length) throw new ValidationError('סמן לפחות רשומה אחת לשמירה');
  const primary = keeps[0];
  const ids = (mergeIds || []).map(sanitizeProductId).filter((id) => id && !keeps.includes(id));
  if (!ids.length) throw new ValidationError('אין רשומות לאיחוד');

  const keepMats = (await Promise.all(keeps.map((id) => db.rawMaterials.get(id)))).filter(Boolean);
  const keepBySupplier = new Map();
  for (const m of keepMats) {
    if (m.supplierId && !keepBySupplier.has(m.supplierId)) keepBySupplier.set(m.supplierId, m.id);
  }

  const primaryMat = keepMats.find((m) => m.id === primary) || keepMats[0];
  const absorbMats = [];
  for (const mid of ids) {
    const mat = await db.rawMaterials.get(mid);
    if (mat) absorbMats.push(mat);
  }
  const synonymsByKeep = new Map();
  if (primaryMat && absorbMats.length) {
    synonymsByKeep.set(primary, buildMergedMaterialSynonyms(primaryMat, absorbMats));
  }

  const touched = new Set();
  await db.transaction('rw', ...materialMergeTxTables(), async () => {
    const productsCache = db.products ? await db.products.toArray() : null;
    for (const mat of absorbMats) {
      let target = mat.supplierId ? keepBySupplier.get(mat.supplierId) : null;
      if (!target || !keeps.includes(target)) target = primary;
      await mergeMaterialIntoKeep(target, mat.id, { productsCache });
      touched.add(target);
    }
    for (const [kid, syns] of synonymsByKeep) {
      if (syns?.length) await db.rawMaterials.update(kid, { synonyms: syns });
    }
  });
  for (const kid of touched) {
    await syncRawMaterialLatestPrice(kid);
  }
  await syncRawMaterialsActiveFromRecipes();
}

export async function getPriceHistory(rawMaterialId) {
  const mid = sanitizeProductId(rawMaterialId);
  if (!mid) return [];
  let rows = [];
  try {
    rows = await db.rawMaterialPriceHistory.where('rawMaterialId').equals(mid).toArray();
  } catch {
    rows = [];
  }
  if (!rows.length) {
    const all = await db.rawMaterialPriceHistory.toArray();
    rows = all.filter((r) => sameNumericId(r.rawMaterialId, mid));
  }
  rows.sort((a, b) => {
    const d = b.effectiveDate.localeCompare(a.effectiveDate);
    if (d !== 0) return d;
    const c = (b.createdAt || '').localeCompare(a.createdAt || '');
    if (c !== 0) return c;
    // אותו תאריך ואותה מילישנייה (יצירה + עדכון מחיר מיידי, למשל בייבוא) — הרשומה שנשמרה אחרונה קובעת
    return (Number(b.id) || 0) - (Number(a.id) || 0);
  });
  return rows;
}

async function syncRawMaterialLatestPrice(rawMaterialId) {
  const history = await getPriceHistory(rawMaterialId);
  if (!history.length) return;
  await db.rawMaterials.update(rawMaterialId, {
    unitPrice: history[0].price,
    updatedAt: localDateTimeISO(),
  });
  await syncRecipesAffectedByMaterial(rawMaterialId);
}

/** תאריך-שעה האחרון שבו החומר עודכן — לשורה הקטנה במסך ספקים */
export function materialLastUpdatedAt(m) {
  if (!m) return null;
  let best = null;
  let bestMs = -1;
  for (const raw of [m.updatedAt, m.priceUpdatedAt, m.lastUpdatedAt, m.createdAt]) {
    if (!raw) continue;
    const ms = Date.parse(raw);
    if (!Number.isFinite(ms) || ms <= bestMs) continue;
    best = String(raw);
    bestMs = ms;
  }
  return best;
}

export async function stampMaterialsLastUpdated(materials) {
  if (!materials?.length) return materials;
  const [history, metas] = await Promise.all([
    db.rawMaterialPriceHistory ? db.rawMaterialPriceHistory.toArray() : [],
    db.syncMeta ? db.syncMeta.where('collection').equals('rawMaterials').toArray() : [],
  ]);
  const latestHist = new Map();
  for (const h of history) {
    const id = Number(h.rawMaterialId);
    const ts = h.createdAt || (h.effectiveDate ? `${h.effectiveDate}T00:00:00` : null);
    if (!id || !ts) continue;
    const prev = latestHist.get(id);
    if (!prev || String(ts) > String(prev)) latestHist.set(id, ts);
  }
  const metaByKey = new Map();
  for (const meta of metas) {
    if (meta?.updatedAt) metaByKey.set(String(meta.localKey), meta.updatedAt);
  }
  for (const m of materials) {
    m.lastUpdatedAt = materialLastUpdatedAt({
      ...m,
      lastUpdatedAt: latestHist.get(Number(m.id)) || metaByKey.get(String(m.id)) || m.lastUpdatedAt || null,
    });
  }
  return materials;
}

export async function addRawMaterialPriceEntry(rawMaterialId, { price, effectiveDate } = {}, { skipDuplicate } = {}) {
  const mid = sanitizeProductId(rawMaterialId);
  if (!mid) throw new ValidationError('חומר לא תקין');
  const p = sanitizeMoney(price);
  const date = effectiveDate && /^\d{4}-\d{2}-\d{2}$/.test(String(effectiveDate))
    ? String(effectiveDate)
    : todayISO();
  if (skipDuplicate && await priceHistoryEntryExists(mid, date, p)) return null;
  const id = await db.rawMaterialPriceHistory.add({
    rawMaterialId: mid,
    price: p,
    effectiveDate: date,
    createdAt: new Date().toISOString(),
  });
  await syncRawMaterialLatestPrice(mid);
  return id;
}

/**
 * איזו שורת מק״ט של החומר מתאימה לשורת חשבונית: מק״ט זהה, אחרת השורה הראשית.
 * @returns {{ primary: boolean, index: number }} index = מיקום ב-skuVariants (‎-1 לראשית)
 */
export function findMaterialSkuLineForInvoice(material, { sku } = {}) {
  const key = materialSkuKey(sku);
  if (key) {
    if (materialSkuKey(material?.sku) === key) return { primary: true, index: -1 };
    const variants = sanitizeSkuVariants(material?.skuVariants);
    const idx = variants.findIndex((v) => materialSkuKey(v.sku) === key);
    if (idx >= 0) return { primary: false, index: idx };
  }
  return { primary: true, index: -1 };
}

/** רושם על שורת המק״ט את השם בחשבונית, תאריך ומספר חשבונית אחרונים. */
export async function recordInvoicePurchaseOnMaterial(materialId, { sku, invoiceName, date, invoiceNumber } = {}) {
  const mid = sanitizeProductId(materialId);
  if (!mid) return null;
  const mat = await db.rawMaterials.get(mid);
  if (!mat) return null;
  const info = sanitizeSkuPurchaseInfo({ invoiceName, lastPurchaseAt: date || todayISO(), lastInvoiceNumber: invoiceNumber });
  const hit = findMaterialSkuLineForInvoice(mat, { sku });
  if (hit.primary) {
    const patch = {};
    for (const [k, v] of Object.entries(info)) if (v != null) patch[k] = v;
    if (Object.keys(patch).length) await db.rawMaterials.update(mid, { ...patch, updatedAt: localDateTimeISO() });
    return { primary: true, index: -1 };
  }
  const variants = sanitizeSkuVariants(mat.skuVariants);
  const cur = variants[hit.index];
  variants[hit.index] = { ...cur, ...Object.fromEntries(Object.entries(info).filter(([, v]) => v != null)) };
  await db.rawMaterials.update(mid, { skuVariants: sanitizeSkuVariants(variants), updatedAt: localDateTimeISO() });
  return { primary: false, index: hit.index };
}

/** עדכון מחיר של מק״ט נוסף (לא הראשי) — בלי לגעת במחיר שבמתכונים. */
export async function setSkuVariantPrice(materialId, index, unitPrice, { packageWeightGrams = null, replaceWeight = false, packUnitsCount = null } = {}) {
  const mid = sanitizeProductId(materialId);
  const mat = mid ? await db.rawMaterials.get(mid) : null;
  if (!mat) return false;
  const variants = sanitizeSkuVariants(mat.skuVariants);
  if (!variants[index]) return false;
  const next = { ...variants[index], unitPrice: sanitizeMoney(unitPrice) };
  // משקל אריזה של המק״ט — רק כשעוד לא נרשם, או כשהחשבונית של אותו מק״ט קובעת (replaceWeight)
  if ((replaceWeight || !(Number(next.packageWeightGrams) > 0)) && Number(packageWeightGrams) > 0) {
    next.packageWeightGrams = Math.round(Number(packageWeightGrams));
  }
  if (sanitizeSkuPackUnits(packUnitsCount)) next.packUnitsCount = sanitizeSkuPackUnits(packUnitsCount);
  variants[index] = next;
  await db.rawMaterials.update(mid, { skuVariants: sanitizeSkuVariants(variants), updatedAt: localDateTimeISO() });
  return true;
}

/**
 * הופך מק״ט נוסף לראשי (המחיר שבמתכונים); הראשי הקודם עובר לרשימת הנוספים.
 * שינוי המחיר נרשם בהיסטוריה כמו כל עדכון מחיר.
 */
export async function promoteSkuVariantToPrimary(materialId, index) {
  const mid = sanitizeProductId(materialId);
  const mat = mid ? await db.rawMaterials.get(mid) : null;
  if (!mat) throw new ValidationError('חומר לא נמצא');
  const variants = sanitizeSkuVariants(mat.skuVariants);
  const chosen = variants[index];
  if (!chosen) throw new ValidationError('מק״ט לא נמצא');
  const previous = getMaterialSkuLines(mat)[0];
  const { primary: _p, ...prevLine } = previous;
  const rest = variants.filter((_, i) => i !== index);
  await updateRawMaterial(mid, {
    sku: chosen.sku || '',
    packageWeightGrams: chosen.packageWeightGrams,
    ...(mat.packagingKind || chosen.packUnitsCount ? { packUnitsCount: chosen.packUnitsCount || 1 } : {}),
    processedPricePerKg: chosen.processedPricePerKg,
    invoiceName: chosen.invoiceName,
    lastPurchaseAt: chosen.lastPurchaseAt,
    lastInvoiceNumber: chosen.lastInvoiceNumber,
    spec: chosen.spec || null,
    skuVariants: [...rest, prevLine],
    unitPrice: chosen.unitPrice,
  });
  return true;
}

/**
 * פרופיל מק״ט: שמירת שורת מק״ט של ספק — הראשית (index -1), מק״ט נוסף (index ≥ 0) או חדש (index null).
 * מחיר של השורה הראשית נרשם בהיסטוריית המחירים (ומשם למתכונים); מחיר של מק״ט נוסף — רק עליו.
 * @param {{ sku?: string, invoiceName?: string, packageWeightGrams?: number|null, packUnitsCount?: number|null, unitPrice?: number }} data
 * @returns {Promise<{ index: number }>}
 */
export async function saveMaterialSkuLine(materialId, index, data = {}) {
  const mid = sanitizeProductId(materialId);
  const mat = mid ? await db.rawMaterials.get(mid) : null;
  if (!mat) throw new ValidationError('חומר לא נמצא');
  const sku = sanitizeSku(data.sku);
  const invoiceName = String(data.invoiceName ?? '').trim().slice(0, 120) || null;
  const grams = data.packageWeightGrams != null && data.packageWeightGrams !== ''
    ? sanitizePackageWeightGrams(data.packageWeightGrams) : null;
  const units = sanitizeSkuPackUnits(data.packUnitsCount);
  const price = sanitizeMoney(data.unitPrice || 0);
  const variants = sanitizeSkuVariants(mat.skuVariants);
  const isPrimary = index === -1;
  if (sku) {
    const key = materialSkuKey(sku);
    const clash = (!isPrimary && materialSkuKey(mat.sku) === key)
      || variants.some((v, i) => i !== index && materialSkuKey(v.sku) === key);
    if (clash) throw new ValidationError('המק״ט הזה כבר קיים בחומר');
  }
  if (isPrimary) {
    const patch = { sku, invoiceName };
    if ('packageWeightGrams' in data) patch.packageWeightGrams = grams;
    if ('packUnitsCount' in data) {
      const cat = await db.supplierCategories.get(mat.supplierCategoryId);
      if (mat.packagingKind || isPackagingSupplierCategory(cat)) patch.packUnitsCount = units || 1;
    }
    await updateRawMaterial(mid, patch);
    if (price > 0 && Math.abs(price - (Number(mat.unitPrice) || 0)) > 0.0049) {
      await setRawMaterialPrice(mid, price, todayISO());
    }
    return { index: -1 };
  }
  if (!sku && !grams && !(price > 0)) throw new ValidationError('צריך מק״ט, משקל או מחיר');
  const line = { sku, packageWeightGrams: grams, packUnitsCount: units, unitPrice: price, invoiceName };
  if (index == null) {
    variants.push(line);
    await updateRawMaterial(mid, { skuVariants: variants });
    return { index: variants.length - 1 };
  }
  if (!variants[index]) throw new ValidationError('מק״ט לא נמצא');
  variants[index] = { ...variants[index], ...line };
  await updateRawMaterial(mid, { skuVariants: variants });
  return { index };
}

/** מחיקת מק״ט נוסף (לא הראשי) מהחומר */
/**
 * שמירת מפרט מאושר על שורת מק״ט (‎-1 = הראשית) + עדכון «מכיל» ו«עלול להכיל» של החומר.
 * החומר נחשב «נבדק» (allergensReviewedAt) רק כשלכל המק״טים יש מפרט, או אם כבר נבדק קודם —
 * אחרת אלרגן של מק״ט שלא נסרק היה נעלם מהמדבקה בלי אזהרה.
 */
export async function saveMaterialSkuSpec(materialId, index, rawSpec) {
  const mid = sanitizeProductId(materialId);
  const mat = mid ? await db.rawMaterials.get(mid) : null;
  if (!mat) throw new ValidationError('חומר לא נמצא');
  const spec = sanitizeMaterialSpec({ ...rawSpec, confirmedAt: rawSpec?.confirmedAt || new Date().toISOString() });
  if (!spec) throw new ValidationError('מפרט לא תקין');
  const patch = {};
  if (index === -1) {
    patch.spec = spec;
  } else {
    const variants = sanitizeSkuVariants(mat.skuVariants);
    if (!variants[index]) throw new ValidationError('מק״ט לא נמצא');
    variants[index] = { ...variants[index], spec };
    patch.skuVariants = variants;
  }
  const after = materialAllergensAfterSpec({ ...mat, ...patch });
  await updateRawMaterial(mid, {
    ...patch,
    allergens: after.allergens,
    mayContain: after.mayContain,
    ...(after.complete || mat.allergensReviewedAt ? { allergensReviewedAt: new Date().toISOString() } : {}),
  });
  const { specCount, lineCount } = summarizeMaterialSpecs({ ...mat, ...patch });
  return { spec, ...after, specCount, lineCount };
}

export async function removeMaterialSkuVariant(materialId, index) {
  const mid = sanitizeProductId(materialId);
  const mat = mid ? await db.rawMaterials.get(mid) : null;
  if (!mat) throw new ValidationError('חומר לא נמצא');
  const variants = sanitizeSkuVariants(mat.skuVariants);
  if (!variants[index]) throw new ValidationError('מק״ט לא נמצא');
  variants.splice(index, 1);
  await updateRawMaterial(mid, { skuVariants: variants });
  return true;
}

export async function setRawMaterialPrice(rawMaterialId, price, effectiveDate) {
  await addRawMaterialPriceEntry(rawMaterialId, { price, effectiveDate });
}

export async function findRawMaterialBySupplierAndName(supplierId, name) {
  const sid = sanitizeProductId(supplierId);
  const key = normalizeMaterialKey(name);
  if (!sid || !key) return null;
  const mats = await db.rawMaterials.toArray();
  const exact = mats.find((m) => sameNumericId(m.supplierId, sid) && normalizeMaterialKey(m.name) === key);
  if (exact) return exact;
  return mats.find((m) => (
    sameNumericId(m.supplierId, sid)
    && getMaterialSynonyms(m).some((s) => normalizeMaterialKey(s) === key)
  )) || null;
}

export async function getMaterialsWithSameName(materialId) {
  const mat = await lookupRecord(db.rawMaterials, materialId);
  if (!mat) return [];
  const key = normalizeMaterialKey(mat.name);
  const all = await db.rawMaterials.toArray();
  return all.filter((m) => normalizeMaterialKey(m.name) === key);
}

/** הכרטיס במחסן: אותו שם, או שורות שחוברו במילה נרדפת */
export async function getMaterialCluster(materialId) {
  const id = sanitizeProductId(materialId);
  if (!id) return [];
  const all = await db.rawMaterials.toArray();
  const found = clusterMaterialRows(all).find((c) => c.members.some((m) => idsEqual(m.id, id)));
  return found?.members || [];
}

export async function findRawMaterialsByAlias(name, { excludeId = null } = {}) {
  const key = normalizeMaterialKey(name);
  if (!key) return [];
  const exclude = excludeId ? Number(excludeId) : null;
  const rows = (await db.rawMaterials.toArray()).filter((m) => {
    if (exclude && Number(m.id) === exclude) return false;
    if (normalizeMaterialKey(m.name) === key) return true;
    return getMaterialSynonyms(m).some((s) => normalizeMaterialKey(s) === key);
  });
  rows.sort((a, b) => a.id - b.id);
  return rows;
}

export async function unlinkMaterialSynonym(canonicalId, aliasName) {
  const id = sanitizeProductId(canonicalId);
  const key = normalizeMaterialKey(aliasName);
  if (!id || !key) throw new ValidationError('כינוי לא תקין');
  const members = await getMaterialCluster(id);
  if (!members.length) throw new ValidationError('חומר לא נמצא');
  const aliasRows = members.filter((m) => normalizeMaterialKey(m.name) === key);
  const others = members.filter((m) => normalizeMaterialKey(m.name) !== key);
  const otherNames = new Set(others.map((m) => normalizeMaterialKey(m.name)).filter(Boolean));
  let changed = 0;
  for (const mat of others) {
    const syns = getMaterialSynonyms(mat);
    const next = syns.filter((s) => normalizeMaterialKey(s) !== key);
    if (next.length !== syns.length) {
      await updateRawMaterial(mat.id, { synonyms: next });
      changed += 1;
    }
  }
  for (const mat of aliasRows) {
    const syns = getMaterialSynonyms(mat);
    const next = syns.filter((s) => !otherNames.has(normalizeMaterialKey(s)));
    if (next.length !== syns.length) {
      await updateRawMaterial(mat.id, { synonyms: next });
      changed += 1;
    }
  }
  if (!changed) throw new ValidationError('הכינוי לא נמצא על הכרטיס');
}

export async function assessMaterialImpact(materialIds) {
  const ids = new Set((materialIds || []).map((id) => Number(id)).filter(Boolean));
  const mats = [];
  if (db.rawMaterials) {
    const all = await db.rawMaterials.toArray();
    for (const m of all) {
      if (ids.has(Number(m.id))) mats.push(m);
    }
  }
  const names = new Set();
  for (const m of mats) {
    const key = normalizeMaterialKey(m.name);
    if (key) names.add(key);
    for (const syn of getMaterialSynonyms(m)) {
      const sk = normalizeMaterialKey(syn);
      if (sk) names.add(sk);
    }
  }
  const recipes = db.recipes ? await db.recipes.toArray() : [];
  const recipeName = new Map(recipes.map((r) => [Number(r.id), r.name]));
  const ings = db.recipeIngredients ? await db.recipeIngredients.toArray() : [];
  const recipeHits = [];
  for (const ing of ings) {
    const byId = ids.has(Number(ing.rawMaterialId));
    const byName = names.has(normalizeMaterialKey(ing.name));
    if (!byId && !byName) continue;
    recipeHits.push({
      recipeId: ing.recipeId,
      recipeName: recipeName.get(Number(ing.recipeId)) || 'מתכון',
      ingredientName: ing.name,
    });
  }
  let inventoryQty = 0;
  if (db.inventoryBalances) {
    for (const id of ids) {
      const bal = await db.inventoryBalances.where('rawMaterialId').equals(id).first();
      if (bal) inventoryQty += Math.abs(Number(bal.qtyOnHand) || 0);
    }
  }
  let lotCount = 0;
  if (db.activeLots) {
    for (const id of ids) lotCount += await db.activeLots.where('rawMaterialId').equals(id).count();
  }
  let shortageCount = 0;
  if (db.supplierShortages) {
    for (const id of ids) shortageCount += await db.supplierShortages.where('rawMaterialId').equals(id).count();
  }
  let portionCount = 0;
  if (db.groupPortionPresets) {
    for (const id of ids) portionCount += await db.groupPortionPresets.where('sourceRawMaterialId').equals(id).count();
  }
  let packagingCount = 0;
  if (db.products) {
    const products = await db.products.toArray();
    packagingCount = products.filter((p) => ids.has(Number(p.packagingMaterialId))).length;
  }
  const blocked = recipeHits.length > 0 || inventoryQty > 0 || lotCount > 0
    || shortageCount > 0 || portionCount > 0 || packagingCount > 0;
  return {
    recipes: recipeHits,
    inventoryQty,
    lotCount,
    shortageCount,
    portionCount,
    packagingCount,
    blocked,
  };
}

export async function findOrCreateSupplierCategory(name) {
  const trimmed = sanitizeName(name, 40);
  if (!trimmed) throw new ValidationError('שם קטגוריה לא תקין');
  const existing = (await getSupplierCategories()).find((c) => c.name === trimmed);
  if (existing) return existing.id;
  return addSupplierCategory(trimmed);
}

export async function findOrCreateSupplier(categoryId, name) {
  const cid = sanitizeProductId(categoryId);
  const trimmed = sanitizeName(name, 60);
  if (!cid || !trimmed) throw new ValidationError('ספק לא תקין');
  const inCat = await getSuppliers(cid);
  const found = inCat.find((s) => s.name === trimmed);
  if (found) return found.id;
  return addSupplier({ categoryId: cid, name: trimmed });
}

export async function getSuppliersBrowseLayout() {
  await syncRawMaterialsActiveFromRecipes();
  const [categories, suppliers, materials] = await Promise.all([
    getSupplierCategories(),
    getSuppliers(),
    db.rawMaterials.toArray(),
  ]);
  await stampMaterialsLastUpdated(materials);
  const catIds = new Set(categories.map((c) => idKey(c.id)).filter(Boolean));
  const matsBySupplier = new Map();
  const matsByCatAndSupplier = new Map();
  const unassignedByCat = new Map();
  for (const m of materials) {
    const sid = idKey(m.supplierId);
    const cid = idKey(m.supplierCategoryId) || '0';
    if (sid) {
      if (!matsBySupplier.has(sid)) matsBySupplier.set(sid, []);
      matsBySupplier.get(sid).push(m);
      const key = `${cid}|${sid}`;
      if (!matsByCatAndSupplier.has(key)) matsByCatAndSupplier.set(key, []);
      matsByCatAndSupplier.get(key).push(m);
      continue;
    }
    if (!unassignedByCat.has(cid)) unassignedByCat.set(cid, []);
    unassignedByCat.get(cid).push(m);
  }
  const sortMats = (list) => {
    list.sort((a, b) => {
      const aActive = a.active === true;
      const bActive = b.active === true;
      if (aActive !== bActive) return aActive ? -1 : 1;
      const order = (a.sortOrder ?? 0) - (b.sortOrder ?? 0);
      if (order) return order;
      const na = Number(a.id);
      const nb = Number(b.id);
      if (Number.isFinite(na) && Number.isFinite(nb)) return na - nb;
      return idKey(a.id).localeCompare(idKey(b.id));
    });
  };
  for (const list of matsBySupplier.values()) sortMats(list);
  for (const list of matsByCatAndSupplier.values()) sortMats(list);
  for (const list of unassignedByCat.values()) sortMats(list);
  const supplierById = new Map(suppliers.map((s) => [idKey(s.id), s]));
  const attachForCategory = (s, cat, { crossCategory = false } = {}) => ({
    ...s,
    materials: matsByCatAndSupplier.get(`${idKey(cat.id)}|${idKey(s.id)}`) || [],
    crossCategory: !!crossCategory,
    homeCategoryId: s.categoryId,
  });
  const grouped = categories.map((cat) => {
    const seen = new Set();
    const suppliersForCat = [];
    for (const s of suppliers.filter((row) => idsEqual(row.categoryId, cat.id))) {
      seen.add(idKey(s.id));
      suppliersForCat.push(attachForCategory(s, cat, { crossCategory: false }));
    }
    // ספק שקטגוריית הבית שלו אחרת, אבל יש לו חומר בקטגוריה הזו —
    // מופיע גם כאן, ורק עם החומרים של הקטגוריה הזו.
    for (const [key, mats] of matsByCatAndSupplier) {
      const [cid, sid] = key.split('|');
      if (cid !== idKey(cat.id) || !sid || seen.has(sid) || !mats.length) continue;
      const supplier = supplierById.get(sid);
      if (!supplier) continue;
      seen.add(sid);
      suppliersForCat.push(attachForCategory(supplier, cat, { crossCategory: true }));
    }
    const orphansMats = unassignedByCat.get(idKey(cat.id)) || [];
    if (orphansMats.length) {
      suppliersForCat.push({
        id: `none-${cat.id}`,
        name: 'ללא ספק',
        isUnassigned: true,
        materials: orphansMats,
      });
    }
    return { ...cat, suppliers: suppliersForCat };
  });
  // ספקים שקטגוריה שלהם נמחקה/לא קיימת — אחרת נעלמים מטאב «ספקים»
  const orphans = suppliers
    .filter((s) => {
      const cid = idKey(s.categoryId);
      return !cid || !catIds.has(cid);
    })
    .map((s) => ({
      ...s,
      materials: matsBySupplier.get(idKey(s.id)) || [],
    }));
  const leftoverUnassigned = [];
  for (const [cid, list] of unassignedByCat) {
    if (!cid || !catIds.has(cid)) leftoverUnassigned.push(...list);
  }
  if (leftoverUnassigned.length) {
    orphans.push({
      id: 'none-orphan',
      name: 'ללא ספק',
      isUnassigned: true,
      materials: leftoverUnassigned,
    });
  }
  if (orphans.length) {
    grouped.push({
      id: 'orphan',
      name: 'ללא קטגוריה',
      isPackaging: false,
      isCleaning: false,
      suppliers: orphans,
    });
  }
  return { categories: grouped, allMaterials: materials };
}

export async function importSupplierExcelEntries(entries, { defaultCategoryId, fileHint } = {}) {
  if (!entries?.length) throw new ValidationError('אין נתונים לייבוא');
  let defaultCatId = sanitizeProductId(defaultCategoryId);
  if (!defaultCatId) {
    const cats = await getSupplierCategories();
    defaultCatId = cats[0]?.id;
    if (!defaultCatId) defaultCatId = await addSupplierCategory('ייבוא Excel');
  }

  const stats = { suppliersAdded: 0, materialsAdded: 0, priceEntries: 0 };
  const undo = {
    importId: `sup-${Date.now()}`,
    createdAt: new Date().toISOString(),
    fileHint: fileHint || '',
    priceHistoryIds: [],
    createdMaterialIds: [],
    createdSupplierIds: [],
    createdCategoryIds: [],
    materialPatches: [],
  };
  const supplierCache = new Map();
  const existingCategoryIds = new Set((await getSupplierCategories()).map((c) => c.id));
  const patchedMaterialIds = new Set();

  for (const entry of entries) {
    const materialName = sanitizeName(entry.materialName, 80);
    const supplierName = sanitizeName(entry.supplierName, 60);
    if (!materialName || !supplierName) continue;

    let catId = defaultCatId;
    if (entry.categoryName) {
      const beforeCats = await getSupplierCategories();
      catId = await findOrCreateSupplierCategory(entry.categoryName);
      if (!existingCategoryIds.has(catId)) {
        const wasNew = !beforeCats.some((c) => c.id === catId);
        if (wasNew) {
          undo.createdCategoryIds.push(catId);
          existingCategoryIds.add(catId);
        }
      }
    }

    const supKey = `${catId}|${supplierName.toLocaleLowerCase('he')}`;
    let supplierId = supplierCache.get(supKey);
    if (!supplierId) {
      const inCat = await getSuppliers(catId);
      const existing = inCat.find((s) => s.name === supplierName);
      if (existing) {
        supplierId = existing.id;
      } else {
        supplierId = await addSupplier({ categoryId: catId, name: supplierName });
        stats.suppliersAdded += 1;
        undo.createdSupplierIds.push(supplierId);
      }
      supplierCache.set(supKey, supplierId);
    }

    const hadMat = await findRawMaterialBySupplierAndName(supplierId, materialName);
    const existingMat = hadMat ? await db.rawMaterials.get(hadMat.id) : null;
    if (existingMat && !patchedMaterialIds.has(existingMat.id)) {
      patchedMaterialIds.add(existingMat.id);
      undo.materialPatches.push({
        id: existingMat.id,
        unitPrice: existingMat.unitPrice,
        packageWeightGrams: existingMat.packageWeightGrams ?? null,
        unit: existingMat.unit,
      });
    }

    const mid = await assignMaterialToSupplier({
      name: materialName,
      supplierCategoryId: catId,
      supplierId,
      unit: entry.unit || 'ק"ג',
      packageWeightGrams: entry.packageWeightGrams,
    });
    const mat = await db.rawMaterials.get(mid);
    if (!hadMat && mat) {
      stats.materialsAdded += 1;
      undo.createdMaterialIds.push(mat.id);
    }
    if (entry.unit && mat && entry.unit !== mat.unit) {
      await updateRawMaterial(mat.id, { unit: entry.unit });
    }
    if (entry.packageWeightGrams != null && mat) {
      await updateRawMaterial(mat.id, { packageWeightGrams: entry.packageWeightGrams });
    }

    const price = entry.price != null ? sanitizeMoney(entry.price) : null;
    if (price != null && price >= 0 && mat) {
      const effDate = entry.effectiveDate || todayISO();
      const histId = await addRawMaterialPriceEntry(mat.id, {
        price,
        effectiveDate: effDate,
      }, { skipDuplicate: true });
      if (histId) {
        stats.priceEntries += 1;
        undo.priceHistoryIds.push(histId);
      }
    }
  }

  await saveSupplierImportUndo(undo);
  await syncRawMaterialsActiveFromRecipes();
  return { stats, undo };
}

const SUPPLIER_IMPORT_UNDO_KEY = 'supplierImportUndo';

export async function saveSupplierImportUndo(undo) {
  await db.settings.put({ key: SUPPLIER_IMPORT_UNDO_KEY, value: undo });
}

export async function getSupplierImportUndo() {
  const row = await db.settings.get(SUPPLIER_IMPORT_UNDO_KEY);
  return row?.value || null;
}

export async function clearSupplierImportUndo() {
  await db.settings.delete(SUPPLIER_IMPORT_UNDO_KEY);
}

/** ביטול ייבוא אחרון — לא מוחק חומרים שמקושרים למתכונים */
export async function undoSupplierImport() {
  const undo = await getSupplierImportUndo();
  if (!undo) throw new ValidationError('אין ייבוא לביטול');

  let keptForRecipes = 0;

  await db.transaction(
    'rw',
    db.rawMaterials,
    db.rawMaterialPriceHistory,
    db.suppliers,
    db.supplierCategories,
    db.recipeIngredients,
    async () => {
      for (const hid of undo.priceHistoryIds || []) {
        await db.rawMaterialPriceHistory.delete(hid);
      }

      const patchedIds = new Set();
      for (const patch of undo.materialPatches || []) {
        if (patchedIds.has(patch.id)) continue;
        patchedIds.add(patch.id);
        const updates = {};
        if ('unitPrice' in patch) updates.unitPrice = patch.unitPrice;
        if ('packageWeightGrams' in patch) updates.packageWeightGrams = patch.packageWeightGrams;
        if ('unit' in patch) updates.unit = patch.unit;
        await db.rawMaterials.update(patch.id, updates);
        await syncRawMaterialLatestPrice(patch.id);
      }

      for (const mid of undo.createdMaterialIds || []) {
        const linked = await db.recipeIngredients.where('rawMaterialId').equals(mid).count();
        if (linked > 0) {
          keptForRecipes += 1;
          await syncRawMaterialLatestPrice(mid);
          continue;
        }
        await db.rawMaterialPriceHistory.where('rawMaterialId').equals(mid).delete();
        await db.rawMaterials.delete(mid);
      }

      for (const sid of undo.createdSupplierIds || []) {
        const mats = await db.rawMaterials.where('supplierId').equals(sid).count();
        if (mats === 0) await db.suppliers.delete(sid);
      }

      for (const cid of undo.createdCategoryIds || []) {
        const mats = await db.rawMaterials.where('supplierCategoryId').equals(cid).count();
        const sups = await db.suppliers.where('categoryId').equals(cid).count();
        if (mats === 0 && sups === 0) await db.supplierCategories.delete(cid);
      }
    },
  );

  await clearSupplierImportUndo();
  return { keptForRecipes };
}

export async function backfillRawMaterialPriceHistory() {
  const count = await db.rawMaterialPriceHistory.count();
  if (count > 0) return;
  const mats = await db.rawMaterials.toArray();
  const today = todayISO();
  const now = new Date().toISOString();
  for (const m of mats) {
    if ((m.unitPrice || 0) <= 0) continue;
    await db.rawMaterialPriceHistory.add({
      rawMaterialId: m.id,
      price: m.unitPrice,
      effectiveDate: today,
      createdAt: now,
      source: 'migration',
    });
  }
}

/* ── תחזית רכש שבועית: מה צריך לפי התוכנית (מנהל ← תוכנית יומית / שבועית) ── */

/**
 * מה מתוכנן בטווח תאריכים, מתוך התוכניות היומיות — המקום היחיד שבו רושמים תוכנית.
 * שורת מוצר בלי מנה = כמות מוצרים. שורה עם מנה = כמה מנות. יש למוצר באותו יום גם וגם — המוצרים קובעים.
 * @returns {Promise<{ products: Map<number, number>, portions: Array, items: number }>}
 */
export async function getPlannedProduction(from, to, { skipDone = false } = {}) {
  const [items, products] = await Promise.all([
    db.managerPlanItems.where('[planType+anchorDate]').between(['daily', from], ['daily', to], true, true).toArray(),
    db.products.toArray(),
  ]);
  const idsByName = new Map();
  for (const p of products) {
    const k = normalizeMaterialKey(p.name);
    idsByName.set(k, idsByName.has(k) ? null : Number(p.id));
  }
  const known = new Set(products.map((p) => Number(p.id)));
  const rows = items
    .filter((i) => ['product', 'portion'].includes(i.itemKind) && (i.dayOffset ?? 0) === 0 && !(skipDone && i.done))
    .map((i) => ({
      ...i,
      productId: known.has(Number(i.productId)) ? Number(i.productId)
        : (i.itemKind === 'product' ? idsByName.get(normalizeMaterialKey(i.label)) || null : null),
    }));
  const isUnits = (i) => i.itemKind === 'product' && !i.portionPresetId && !i.portionName;
  const withQty = rows.filter((i) => Number(i.quantity) > 0);
  const unitDays = new Set(withQty.filter((i) => isUnits(i) && i.productId).map((i) => `${i.anchorDate}|${i.productId}`));
  const planned = new Map();
  const portions = [];
  for (const i of withQty) {
    if (isUnits(i)) {
      if (i.productId) planned.set(i.productId, roundQty((planned.get(i.productId) || 0) + Number(i.quantity)));
    } else if (!unitDays.has(`${i.anchorDate}|${i.productId}`)) {
      portions.push({ name: i.portionName, presetId: i.portionPresetId || null, weight: i.portionWeight ?? null, count: Number(i.quantity) });
    }
  }
  return { products: planned, portions, items: rows.length };
}

/** חומרי הגלם שצריך לתוכנית של השבוע. בשבוע הנוכחי — מהיום והלאה, בלי מה שכבר סומן כבוצע. */
export async function computeWeeklyMaterialNeeds(weekStart, { today = todayISO() } = {}) {
  const ws = weekStart || weekStartISO();
  const weekEnd = addDaysISO(ws, 6);
  const current = today >= ws && today <= weekEnd;
  const from = current ? today : ws;
  const plan = await getPlannedProduction(from, weekEnd, { skipDone: current });
  const [products, categories] = await Promise.all([db.products.toArray(), db.categories.toArray()]);
  const nameOf = new Map(products.map((p) => [Number(p.id), p.name]));
  const needs = new Map();
  const skipped = new Set();
  const add = (usage, label) => {
    for (const s of [...(usage.skippedProducts || [])]) skipped.add(s.name);
    for (const item of usage.items) {
      const row = needs.get(item.key) || { ...item, totalQty: 0, products: [] };
      row.totalQty = roundQty(row.totalQty + item.totalQty);
      if (!row.products.some((p) => p.name === label)) row.products.push({ name: label });
      needs.set(item.key, row);
    }
  };
  for (const [productId, quantity] of plan.products) {
    add(await computeProductionMaterialUsage([{ productId, quantity }], { products, categories }), nameOf.get(productId));
  }
  for (const rec of plan.portions) add(await computePortionMaterialUsage([rec]), rec.name);
  return {
    from,
    weekEnd,
    planItems: plan.items,
    plannedCount: plan.products.size + plan.portions.length,
    skipped: [...skipped],
    allNeeds: [...needs.values()],
  };
}

async function loadCostingIngredientsCached(recipe, cache) {
  if (!recipe?.id) return recipe?.ingredients || [];
  const key = Number(recipe.id);
  if (cache.costing.has(key)) return cache.costing.get(key);
  const ings = await getRecipeCostingIngredients(recipe);
  cache.costing.set(key, ings);
  return ings;
}

async function collectProductUsageIngredients(productId, qty, cache, product = null) {
  const lines = [];
  const pid = Number(productId);
  if (!pid || !(qty > 0)) return lines;
  const usesKg = productRecordUsesKg(product);

  let recipeComps = cache.recipeComps.get(pid);
  if (recipeComps === undefined) {
    recipeComps = await getProductRecipeComponents(pid);
    cache.recipeComps.set(pid, recipeComps);
  }
  let portionComps = cache.portionComps.get(pid);
  if (portionComps === undefined) {
    portionComps = await getProductPortionComponents(pid);
    cache.portionComps.set(pid, portionComps);
  }

  if (recipeComps.length || portionComps.length) {
    const soleComponent = (recipeComps.length + portionComps.length) === 1;
    const prepared = [];
    let perUnitTotalG = 0;

    for (const comp of recipeComps) {
      let recipe = cache.recipes.get(Number(comp.recipeId));
      if (recipe === undefined) {
        recipe = await getRecipe(comp.recipeId);
        cache.recipes.set(Number(comp.recipeId), recipe || null);
      }
      if (!recipe) continue;
      const ings = await getCompositionIngredients(recipe, recipeComps.map((c) => c.recipeId));
      if (!ings.length) continue;
      const recipeTotalG = recipeTotalWeightGrams(ings);
      const perUnitG = resolveRecipeUsagePerUnitGrams({
        weightGrams: comp.weightGrams,
        recipeTotalG,
        portionWeightGrams: recipe.portionWeightGrams,
        productUnitWeightKg: product?.unitWeightKg,
        soleComponent,
      });
      if (!(perUnitG > 0)) continue;
      prepared.push({ kind: 'recipe', ings, perUnitG, recipeTotalG });
      perUnitTotalG += perUnitG;
    }
    for (const comp of portionComps) {
      const mat = cache.matById.get(Number(comp.rawMaterialId));
      const grams = comp.weightGrams != null && comp.weightGrams > 0
        ? Number(comp.weightGrams)
        : (portionMaterialDefaultWeightGrams(mat) || 0);
      if (!(grams > 0)) continue;
      prepared.push({
        kind: 'portion',
        mat,
        rawMaterialId: Number(comp.rawMaterialId) || null,
        perUnitG: grams,
      });
      perUnitTotalG += grams;
    }

    if (!prepared.length || !(perUnitTotalG > 0)) return lines;
    const targetTotalG = usesKg ? (qty * 1000) : (perUnitTotalG * qty);
    const factor = targetTotalG / perUnitTotalG;

    for (const item of prepared) {
      const targetG = item.perUnitG * factor;
      if (item.kind === 'recipe') {
        if (targetG > 0 && item.recipeTotalG > 0) {
          lines.push(...scaleIngredientsToTargetGrams(item.ings, targetG));
        }
        continue;
      }
      lines.push({
        name: item.mat?.name || 'מנה',
        rawMaterialId: item.rawMaterialId,
        quantity: targetG / 1000,
        scaledQuantity: roundQty(targetG / 1000),
        unitKind: 'kg',
        unit: 'ק"ג',
      });
    }
    return lines;
  }

  let recipe = cache.recipeByProduct.get(pid);
  if (recipe === undefined) {
    recipe = await getRecipeForProduct(pid);
    cache.recipeByProduct.set(pid, recipe || null);
  }
  if (!recipe) return lines;
  const ings = await loadCostingIngredientsCached(recipe, cache);
  if (!ings.length) return lines;

  if (usesKg) {
    const targetG = qty * 1000;
    const recipeTotalG = recipeTotalWeightGrams(ings);
    if (targetG > 0 && recipeTotalG > 0) {
      return scaleIngredientsToTargetGrams(ings, targetG);
    }
    return lines;
  }

  const ratio = recipeScaleRatioForProductCount(recipe, ings, qty);
  if (ratio != null) {
    for (const ing of ings) {
      lines.push({
        ...ing,
        scaledQuantity: roundQty(Number(ing.quantity) * ratio),
      });
    }
    return lines;
  }

  const unitKg = Number(product?.unitWeightKg);
  if (unitKg > 0) {
    const targetG = unitKg * 1000 * qty;
    const recipeTotalG = recipeTotalWeightGrams(ings);
    if (targetG > 0 && recipeTotalG > 0) {
      return scaleIngredientsToTargetGrams(ings, targetG);
    }
  }

  // בלי יחידת חלוקה / משקל יחידה — לא מכפילים אצווה במספר מוצרים
  return lines;
}

/**
 * כמויות חומרי גלם לפי רישומי ייצור בפועל (יום / חודש במסך הבית).
 * הרכב מוצר אם קיים, אחרת מתכון מקושר.
 * כמות ביחידות מוקפצת לפי יחידת חלוקה / משקל יחידה — לא אצווה × מספר עוגות.
 * רישום בק"ג מקפיץ את המתכון למשקל הייצור.
 */
export async function computeProductionMaterialUsage(entries, {
  products = null,
  categories = null,
} = {}) {
  const productList = products || await db.products.toArray();
  const categoryList = categories || await db.categories.toArray();
  const productMap = new Map(productList.map((p) => [Number(p.id), p]));
  const categoryMap = new Map(categoryList.map((c) => [Number(c.id), c]));

  const qtyByProduct = new Map();
  for (const entry of entries || []) {
    const product = productMap.get(Number(entry.productId));
    const category = product ? categoryMap.get(Number(product.categoryId)) : null;
    if (isWasteProductionEntry(entry, product, category)) continue;
    const qty = Number(entry.quantity);
    if (!Number.isFinite(qty) || qty <= 0) continue;
    if (!product) continue;
    const pid = Number(product.id);
    qtyByProduct.set(pid, roundQty((qtyByProduct.get(pid) || 0) + qty));
  }

  const [materials, supplierCats] = await Promise.all([
    getRawMaterials(),
    getSupplierCategories(),
  ]);
  const matById = new Map(materials.map((m) => [m.id, m]));
  const byNameKey = buildMaterialsByNameKey(materials);
  const supplierCatById = new Map(supplierCats.map((c) => [c.id, c]));
  const ctx = { matById, byNameKey };
  const cache = {
    matById,
    recipes: new Map(),
    recipeByProduct: new Map(),
    recipeComps: new Map(),
    portionComps: new Map(),
    costing: new Map(),
  };

  const usageMap = new Map();
  const skippedProducts = [];

  for (const [pid, qty] of qtyByProduct) {
    const product = productMap.get(pid);
    const lines = await collectProductUsageIngredients(pid, qty, cache, product);
    if (!lines.length) {
      skippedProducts.push({ id: pid, name: product?.name || 'מוצר' });
      continue;
    }
    for (const line of lines) {
      const row = addMaterialUsageToMap(usageMap, line, ctx);
      if (!row) continue;
      const mat = row.rawMaterialId ? matById.get(row.rawMaterialId) : null;
      const catId = mat?.supplierCategoryId || 0;
      row.supplierCategoryId = catId;
      row.supplierCategoryName = supplierCatById.get(catId)?.name || 'ללא קטגוריה';
    }
  }

  const items = [...usageMap.values()].sort((a, b) => a.name.localeCompare(b.name, 'he'));
  return {
    items,
    categories: groupMaterialUsageByCategory(items),
    skippedProducts,
  };
}

function isoDateInRange(date, from, to) {
  const d = String(date || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
  if (from && d < from) return false;
  if (to && d > to) return false;
  return true;
}

function pushPortionUsageRecord(records, entry) {
  const count = Number(entry?.count);
  if (!(count > 0)) return;
  records.push({
    date: String(entry.date || '').slice(0, 10),
    name: entry.name || 'מנה',
    count,
    presetId: entry.presetId ? Number(entry.presetId) : null,
    sourceRecipeId: entry.sourceRecipeId ? Number(entry.sourceRecipeId) : null,
    sourceRawMaterialId: entry.sourceRawMaterialId ? Number(entry.sourceRawMaterialId) : null,
    weight: entry.weight != null ? Number(entry.weight) : null,
  });
}

/** רשומות מנות שתועדו בתאריכים — שלבי תזרים + יומן מנות של התהליך */
export async function collectPortionRecordsInRange(from, to) {
  const [runs, steps] = await Promise.all([
    db.productionRuns.toArray(),
    db.runStepStates.toArray(),
  ]);
  const records = [];
  for (const step of steps) {
    if (!step.tracksPortions) continue;
    for (const batch of getStepPortionBatches(step)) {
      if (!isoDateInRange(batch.date, from, to)) continue;
      pushPortionUsageRecord(records, batch);
    }
  }
  for (const run of runs) {
    for (const log of getRunPortionLogs(run)) {
      if (!isoDateInRange(log.date, from, to)) continue;
      pushPortionUsageRecord(records, log);
    }
  }
  return records;
}

/** קטלוג מנות/מתכונים/חומרים להתאמה לפי שם (ראו portion-resolve.js). */
export async function loadPortionCatalog() {
  const [presets, recipes, materials] = await Promise.all([
    db.groupPortionPresets.toArray(),
    db.recipes.toArray(),
    db.rawMaterials.toArray(),
  ]);
  return { presets, recipes, materials };
}

/** מנה מתזרים → מנה / מתכון / חומר נכונים במכשיר הזה. */
export async function resolvePortionEntry(entry, catalog = null) {
  return resolvePortionRefs(entry, catalog || await loadPortionCatalog());
}

async function collectPortionUsageIngredients(rec, cache) {
  const count = Number(rec?.count);
  if (!(count > 0)) return [];

  if (!cache.catalog) cache.catalog = await loadPortionCatalog();
  const refs = resolvePortionRefs(rec, cache.catalog);
  const recipeId = refs.recipeId || 0;
  const rawMaterialId = refs.rawMaterialId || 0;
  const weightKg = refs.weightKg;

  if (recipeId) {
    let recipe = cache.recipes.get(recipeId);
    if (recipe === undefined) {
      recipe = await getRecipe(recipeId);
      cache.recipes.set(recipeId, recipe || null);
    }
    if (!recipe) return [];
    const ings = await loadCostingIngredientsCached(recipe, cache);
    return ings.map((ing) => ({
      ...ing,
      scaledQuantity: roundQty(Number(ing.quantity) * count),
    }));
  }

  if (rawMaterialId && weightKg > 0) {
    const mat = cache.matById.get(rawMaterialId);
    return [{
      name: mat?.name || rec.name || 'מנה',
      rawMaterialId,
      quantity: weightKg * count,
      scaledQuantity: roundQty(weightKg * count),
      unitKind: 'kg',
      unit: 'ק"ג',
    }];
  }

  return [];
}

/**
 * חומרי גלם לפי מנות שתועדו: כמות המנות × כמויות המתכון למנה אחת.
 */
export async function computePortionMaterialUsage(records) {
  const [materials, supplierCats] = await Promise.all([
    getRawMaterials(),
    getSupplierCategories(),
  ]);
  const matById = new Map(materials.map((m) => [m.id, m]));
  const byNameKey = buildMaterialsByNameKey(materials);
  const supplierCatById = new Map(supplierCats.map((c) => [c.id, c]));
  const ctx = { matById, byNameKey };
  const cache = {
    matById,
    recipes: new Map(),
    costing: new Map(),
    presets: new Map(),
  };

  const usageMap = new Map();
  const skippedPortions = [];

  for (const rec of records || []) {
    const lines = await collectPortionUsageIngredients(rec, cache);
    if (!lines.length) {
      skippedPortions.push({ name: rec?.name || 'מנה' });
      continue;
    }
    for (const line of lines) {
      const row = addMaterialUsageToMap(usageMap, line, ctx);
      if (!row) continue;
      const mat = row.rawMaterialId ? matById.get(row.rawMaterialId) : null;
      const catId = mat?.supplierCategoryId || 0;
      row.supplierCategoryId = catId;
      row.supplierCategoryName = supplierCatById.get(catId)?.name || 'ללא קטגוריה';
    }
  }

  const items = [...usageMap.values()].sort((a, b) => a.name.localeCompare(b.name, 'he'));
  return {
    items,
    categories: groupMaterialUsageByCategory(items),
    skippedPortions,
    skippedProducts: skippedPortions,
  };
}

/** חומרי גלם של אצווה אחת — לפי המנות שתועדו בה × כמויות המתכון */
export async function computeRunMaterialUsage(runId) {
  const rid = Number(runId);
  const [run, steps] = await Promise.all([
    db.productionRuns.get(rid),
    db.runStepStates.where('runId').equals(rid).toArray(),
  ]);
  if (!run) return { items: [], categories: [], skippedPortions: [] };
  const records = [];
  for (const step of steps) {
    if (!step.tracksPortions) continue;
    for (const batch of getStepPortionBatches(step)) pushPortionUsageRecord(records, batch);
  }
  for (const log of getRunPortionLogs(run)) pushPortionUsageRecord(records, log);
  return computePortionMaterialUsage(records);
}

/** שימוש יומי/חודשי במסך הבית — לפי תיעוד מנות, לא לפי יחידות מוצר */
export async function computeHomeMaterialUsage({ from, to } = {}) {
  const records = await collectPortionRecordsInRange(from, to);
  return computePortionMaterialUsage(records);
}

export function formatWhatsAppOrderText({ weekStart, categories }) {
  const lines = [`📋 הזמנת חומרי גלם — שבוע ${weekStart}`, ''];
  if (!categories.length) {
    lines.push('אין פריטים — הגדר תוכנית ייצור ומתכונים מקושרים למוצרים.');
    return lines.join('\n');
  }
  for (const cat of categories) {
    lines.push(`*${cat.categoryName}*`);
    for (const item of cat.items) {
      lines.push(`• ${item.name}: ${item.totalQty} ${item.unit}`);
    }
    lines.push('');
  }
  lines.push('_נוצר מאפליקציית מעקב יצור_');
  return lines.join('\n');
}

/* ── חוסרים לפי ספק ── */

export async function getSupplierShortages() {
  const rows = await db.supplierShortages.toArray();
  rows.sort((a, b) => (a.supplierId - b.supplierId)
    || (a.sortOrder ?? 0) - (b.sortOrder ?? 0)
    || a.id - b.id);
  return rows;
}

export async function getSupplierShortagesGrouped() {
  const [items, suppliers, materials] = await Promise.all([
    getSupplierShortages(),
    getSuppliers(),
    getRawMaterials(),
  ]);
  const supMap = new Map(suppliers.map((s) => [s.id, s]));
  const matMap = new Map(materials.map((m) => [m.id, m]));
  const groups = new Map();

  for (const item of items) {
    if (!groups.has(item.supplierId)) {
      groups.set(item.supplierId, {
        supplier: supMap.get(item.supplierId) || null,
        items: [],
      });
    }
    const mat = item.rawMaterialId ? matMap.get(item.rawMaterialId) : null;
    groups.get(item.supplierId).items.push({
      ...item,
      displayName: mat?.name || item.name || '—',
      unit: item.unit || mat?.unit || '',
    });
  }

  return [...groups.values()].sort((a, b) =>
    (a.supplier?.name || '').localeCompare(b.supplier?.name || '', 'he'));
}

export async function addSupplierShortage({
  supplierId, rawMaterialId, name, orderQuantity, unit, notes,
}) {
  const sid = sanitizeProductId(supplierId);
  if (!sid) throw new ValidationError('בחר ספק');
  const sup = await db.suppliers.get(sid);
  if (!sup) throw new ValidationError('ספק לא נמצא');

  let matId = rawMaterialId ? Number(rawMaterialId) : null;
  let label = sanitizeName(name, 80);
  if (matId) {
    const mat = await db.rawMaterials.get(matId);
    if (!mat) throw new ValidationError('חומר גלם לא נמצא');
    label = mat.name;
  } else if (!label) {
    throw new ValidationError('הזן שם חומר או בחר מהמחסן');
  }

  const inSupplier = (await getSupplierShortages()).filter((i) => i.supplierId === sid);
  const dup = inSupplier.some((i) =>
    (matId && i.rawMaterialId === matId) || (!matId && i.name === label));
  if (dup) throw new ValidationError('פריט זה כבר ברשימה');

  const maxOrder = inSupplier.reduce((m, i) => Math.max(m, i.sortOrder ?? 0), 0);
  let qty = null;
  if (orderQuantity !== '' && orderQuantity != null) {
    qty = sanitizeQuantity(orderQuantity, { allowZero: false });
    if (qty == null) throw new ValidationError('כמות הזמנה לא תקינה');
  }

  return db.supplierShortages.add({
    supplierId: sid,
    rawMaterialId: matId,
    name: label,
    orderQuantity: qty,
    unit: unit ? String(unit).trim().slice(0, 24) : '',
    notes: notes ? String(notes).trim().slice(0, 200) : '',
    done: false,
    sortOrder: maxOrder + 1,
  });
}

export async function updateSupplierShortage(id, patch) {
  const rowId = sanitizeProductId(id);
  if (!rowId) throw new ValidationError('פריט לא תקין');
  const row = await db.supplierShortages.get(rowId);
  if (!row) throw new ValidationError('פריט לא נמצא');
  const next = {};
  if (patch.orderQuantity !== undefined) {
    next.orderQuantity = patch.orderQuantity === '' || patch.orderQuantity == null
      ? null
      : sanitizeQuantity(patch.orderQuantity, { allowZero: false });
  }
  if (patch.unit !== undefined) next.unit = String(patch.unit || '').trim().slice(0, 24);
  if (patch.notes !== undefined) next.notes = String(patch.notes || '').trim().slice(0, 200);
  if (patch.done !== undefined) next.done = !!patch.done;
  if (!Object.keys(next).length) return;
  await db.supplierShortages.update(rowId, next);
}

export async function deleteSupplierShortage(id) {
  const rowId = sanitizeProductId(id);
  if (!rowId) return;
  await db.supplierShortages.delete(rowId);
}

export async function clearDoneSupplierShortages() {
  const done = await db.supplierShortages.filter((i) => i.done).toArray();
  await db.transaction('rw', db.supplierShortages, async () => {
    for (const row of done) await db.supplierShortages.delete(row.id);
  });
  return done.length;
}

export function formatSupplierShortagesText(grouped, { includeDone = false } = {}) {
  const lines = ['*רשימת חוסרים*', ''];
  let hasAny = false;
  for (const { supplier, items } of grouped) {
    const active = includeDone ? items : items.filter((i) => !i.done);
    if (!active.length) continue;
    hasAny = true;
    lines.push(`*${supplier?.name || 'ספק'}*`);
    for (const item of active) {
      const qtyPart = item.orderQuantity != null
        ? ` — ${formatDecimal(item.orderQuantity)}${item.unit ? ` ${item.unit}` : ''}`
        : '';
      lines.push(`• ${item.displayName}${qtyPart}`);
      if (item.notes) lines.push(`  _${item.notes}_`);
    }
    lines.push('');
  }
  if (!hasAny) return 'אין חוסרים ברשימה';
  lines.push('_נוצר מאפליקציית מעקב יצור_');
  return lines.join('\n').trim();
}

export const MACHINE_MEASURE_WEIGHT = 'weight';
export const MACHINE_MEASURE_LENGTH = 'length';
export const MACHINE_MEASURE_SPEED = 'speed';
export const MACHINE_MEASURE_TIME = 'time';
export const MACHINE_MEASURE_TEMP = 'temp';
export const MACHINE_MEASURE_NUMBER = 'number';
export const MACHINE_MEASURE_TEXT = 'text';
export const MACHINE_MEASURE_BOOL = 'bool';
/** שלבים לפי הסדר: בכל שלב מהירות וזמן (נשמר כ-«1:3|3:5») */
export const MACHINE_MEASURE_STEPS = 'steps';
export const MACHINE_STEPS_MAX = 12;

export const MACHINE_TARGET_PRODUCT = 'product';
export const MACHINE_TARGET_CATEGORY = 'category';
export const MACHINE_TARGET_GROUP = 'group';
export const MACHINE_TARGET_RECIPE = 'recipe';

export const MACHINE_UNIT_OPTIONS = {
  [MACHINE_MEASURE_WEIGHT]: [
    { id: 'kg', label: 'ק"ג' },
    { id: 'g', label: 'גרם' },
  ],
  [MACHINE_MEASURE_LENGTH]: [
    { id: 'mm', label: 'מ"מ' },
    { id: 'cm', label: 'ס"מ' },
    { id: 'm', label: 'מטר' },
  ],
  [MACHINE_MEASURE_SPEED]: [
    { id: 'level', label: 'מדרגה' },
    { id: 'rpm', label: 'סל"ד' },
    { id: 'm_min', label: 'מטר לדקה' },
    { id: 'u_min', label: 'יחידות לדקה' },
    { id: 'pct', label: '%' },
    { id: 's', label: 'שניות' },
    { id: 'ms', label: 'מילי-שניות' },
  ],
  [MACHINE_MEASURE_TIME]: [
    { id: 's', label: 'שניות' },
    { id: 'min', label: 'דקות' },
  ],
  [MACHINE_MEASURE_TEMP]: [
    { id: 'c', label: '°C' },
  ],
  [MACHINE_MEASURE_NUMBER]: [
    { id: 'num', label: 'מספר' },
    { id: 'level', label: 'מדרגה' },
    { id: 'units', label: 'יחידות' },
    { id: 'pct', label: '%' },
  ],
  [MACHINE_MEASURE_TEXT]: [
    { id: 'text', label: 'טקסט' },
  ],
  [MACHINE_MEASURE_BOOL]: [
    { id: 'yesno', label: 'כן / לא' },
  ],
  [MACHINE_MEASURE_STEPS]: [
    { id: 'min', label: 'דקות' },
    { id: 's', label: 'שניות' },
  ],
};

/** סוגי נתונים לשדה מכונה — לפי הסדר שמוצג בבחירה */
export const MACHINE_MEASURE_KINDS = [
  { id: MACHINE_MEASURE_LENGTH, label: 'אורך / עובי / רוחב' },
  { id: MACHINE_MEASURE_SPEED, label: 'מהירות' },
  { id: MACHINE_MEASURE_NUMBER, label: 'מספר / מדרגה / כמות' },
  { id: MACHINE_MEASURE_WEIGHT, label: 'משקל' },
  { id: MACHINE_MEASURE_TIME, label: 'זמן' },
  { id: MACHINE_MEASURE_TEMP, label: 'טמפרטורה' },
  { id: MACHINE_MEASURE_TEXT, label: 'טקסט חופשי' },
  { id: MACHINE_MEASURE_BOOL, label: 'כן / לא' },
  { id: MACHINE_MEASURE_STEPS, label: 'שלבים (מהירות + זמן)' },
];

export function getMachineMeasureLabel(measureKind) {
  if (measureKind === MACHINE_MEASURE_LENGTH) return 'אורך';
  if (measureKind === MACHINE_MEASURE_SPEED) return 'מהירות';
  if (measureKind === MACHINE_MEASURE_TIME) return 'זמן';
  if (measureKind === MACHINE_MEASURE_TEMP) return 'טמפרטורה';
  if (measureKind === MACHINE_MEASURE_NUMBER) return 'מספר';
  if (measureKind === MACHINE_MEASURE_TEXT) return 'טקסט';
  if (measureKind === MACHINE_MEASURE_BOOL) return 'כן/לא';
  if (measureKind === MACHINE_MEASURE_STEPS) return 'שלבים';
  return 'משקל';
}

/** ערך להצגה: «2.5 מ"מ», «כן», «סכין משוננת» */
export function formatMachineValue(field, value) {
  if (value == null || value === '') return '—';
  if (field?.measureKind === MACHINE_MEASURE_BOOL) return Number(value) ? 'כן' : 'לא';
  if (field?.measureKind === MACHINE_MEASURE_TEXT) return String(value);
  if (field?.measureKind === MACHINE_MEASURE_STEPS) return formatMachineSteps(field, value);
  const unit = getMachineUnitLabel(field?.measureKind, field?.unit);
  if (field?.unit === 'num' || !unit) return String(value);
  if (field?.unit === 'level') return `מדרגה ${value}`;
  return `${value} ${unit}`;
}

export function getMachineUnitLabel(measureKind, unit) {
  const opts = MACHINE_UNIT_OPTIONS[measureKind] || MACHINE_UNIT_OPTIONS[MACHINE_MEASURE_WEIGHT];
  return opts.find((o) => o.id === unit)?.label || unit || '';
}

/** «1:3|3:5» → [{ speed: '1', time: 3 }, { speed: '3', time: 5 }]. שלב בלי זמן נשמר עם time=null */
export function parseMachineSteps(value) {
  if (value == null || value === '') return [];
  return String(value).split('|').map((part) => {
    const i = part.lastIndexOf(':');
    const speed = (i < 0 ? part : part.slice(0, i)).trim();
    const t = i < 0 ? '' : part.slice(i + 1).trim();
    // זמן שאינו מספר נשאר NaN — השמירה עוצרת עליו, וההצגה מדלגת עליו
    return { speed, time: t === '' ? null : Number(t.replace(',', '.')) };
  }).filter((s) => s.speed || s.time != null);
}

/** «מהירות 1: 3 דקות, מהירות 3: 5 דקות (סה״כ 8 דקות)» */
function formatMachineSteps(field, value) {
  const steps = parseMachineSteps(value);
  if (!steps.length) return '—';
  const unit = getMachineUnitLabel(MACHINE_MEASURE_STEPS, field?.unit) || 'דקות';
  const parts = steps.map((s) => {
    const sp = s.speed ? (/^\d+([.,]\d+)?$/.test(s.speed) ? `מהירות ${s.speed}` : s.speed) : 'שלב';
    return Number.isFinite(s.time) ? `${sp}: ${s.time} ${unit}` : sp;
  });
  const total = steps.reduce((a, s) => a + (Number.isFinite(s.time) ? s.time : 0), 0);
  const withTime = steps.filter((s) => Number.isFinite(s.time)).length;
  return parts.join(', ') + (withTime > 1 ? ` (סה״כ ${Math.round(total * 1000) / 1000} ${unit})` : '');
}

function sanitizeMachineSteps(raw) {
  const steps = parseMachineSteps(raw);
  if (steps.length > MACHINE_STEPS_MAX) throw new ValidationError(`עד ${MACHINE_STEPS_MAX} שלבים`);
  const clean = steps.map((s) => {
    const speed = s.speed.replace(/[|:]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 20);
    if (s.time != null && !(s.time >= 0 && s.time <= 100000)) throw new ValidationError('זמן לא תקין');
    const time = s.time == null ? '' : String(Math.round(s.time * 1000) / 1000);
    return `${speed}:${time}`;
  });
  return clean.length ? clean.join('|') : null;
}

function normalizeMachineMeasureKind(measureKind) {
  return MACHINE_MEASURE_KINDS.some((k) => k.id === measureKind) ? measureKind : MACHINE_MEASURE_WEIGHT;
}

function normalizeMachineFieldInput({ name, measureKind, unit }) {
  const cleanName = sanitizeName(name, 80);
  if (!cleanName) throw new ValidationError('שם פרמטר לא תקין');
  const kind = normalizeMachineMeasureKind(measureKind);
  const allowed = (MACHINE_UNIT_OPTIONS[kind] || []).map((o) => o.id);
  const u = allowed.includes(unit) ? unit : allowed[0];
  return { name: cleanName, measureKind: kind, unit: u };
}

function sanitizeMachineValue(raw, field = null) {
  if (raw == null || raw === '') return null;
  if (field?.measureKind === MACHINE_MEASURE_TEXT) {
    const t = String(raw).replace(/\s+/g, ' ').trim().slice(0, 120);
    return t || null;
  }
  if (field?.measureKind === MACHINE_MEASURE_BOOL) {
    const v = String(raw).trim();
    return ['1', 'true', 'כן', 'yes'].includes(v) ? 1 : 0;
  }
  if (field?.measureKind === MACHINE_MEASURE_STEPS) return sanitizeMachineSteps(raw);
  const n = Number(String(raw).replace(',', '.'));
  if (!Number.isFinite(n)) throw new ValidationError('ערך לא תקין');
  return Math.round(n * 1000) / 1000;
}

function normalizeMachineTargetInput(raw = {}) {
  if (raw.targetType === MACHINE_TARGET_RECIPE) {
    const recipeId = Number(raw.recipeId);
    if (!recipeId) throw new ValidationError('בחר מתכון');
    return { targetType: MACHINE_TARGET_RECIPE, productId: null, categoryId: null, categoryGroupId: null, recipeId };
  }
  const targetType = raw.targetType === MACHINE_TARGET_CATEGORY
    ? MACHINE_TARGET_CATEGORY
    : raw.targetType === MACHINE_TARGET_GROUP
      ? MACHINE_TARGET_GROUP
      : MACHINE_TARGET_PRODUCT;
  if (targetType === MACHINE_TARGET_GROUP) {
    const categoryGroupId = Number(raw.categoryGroupId);
    if (!categoryGroupId) throw new ValidationError('בחר קטגוריה כללית');
    return { targetType, productId: null, categoryId: null, categoryGroupId, recipeId: null };
  }
  if (targetType === MACHINE_TARGET_CATEGORY) {
    const categoryId = Number(raw.categoryId);
    if (!categoryId) throw new ValidationError('בחר קטגוריה');
    return { targetType, productId: null, categoryId, categoryGroupId: null, recipeId: null };
  }
  const productId = Number(raw.productId);
  if (!productId) throw new ValidationError('בחר מוצר');
  return { targetType, productId, categoryId: null, categoryGroupId: null, recipeId: null };
}

function inferMachineTargetType(row) {
  if (row?.targetType === MACHINE_TARGET_CATEGORY || row?.targetType === MACHINE_TARGET_GROUP
    || row?.targetType === MACHINE_TARGET_RECIPE) {
    return row.targetType;
  }
  return MACHINE_TARGET_PRODUCT;
}

async function findDuplicateMachineAssignment(machineId, target) {
  const mid = Number(machineId);
  if (target.targetType === MACHINE_TARGET_RECIPE) {
    const rows = await db.productionMachineProducts.where('machineId').equals(mid).toArray();
    return rows.find((r) => r.targetType === MACHINE_TARGET_RECIPE && Number(r.recipeId) === Number(target.recipeId));
  }
  if (target.targetType === MACHINE_TARGET_GROUP) {
    return db.productionMachineProducts
      .where('[machineId+targetType+categoryGroupId]')
      .equals([mid, MACHINE_TARGET_GROUP, target.categoryGroupId])
      .first();
  }
  if (target.targetType === MACHINE_TARGET_CATEGORY) {
    return db.productionMachineProducts
      .where('[machineId+targetType+categoryId]')
      .equals([mid, MACHINE_TARGET_CATEGORY, target.categoryId])
      .first();
  }
  return db.productionMachineProducts
    .where('[machineId+targetType+productId]')
    .equals([mid, MACHINE_TARGET_PRODUCT, target.productId])
    .first();
}

export function getMachineTargetKindLabel(targetType) {
  if (targetType === MACHINE_TARGET_RECIPE) return 'מתכון';
  if (targetType === MACHINE_TARGET_GROUP) return 'קטגוריה כללית';
  if (targetType === MACHINE_TARGET_CATEGORY) return 'קטגוריה';
  return 'מוצר';
}

export function collectProductsForMachineAssignment(rule, products, productCatalog) {
  const active = (products || []).filter((p) => p.active !== false);
  const targetType = inferMachineTargetType(rule);
  if (targetType === MACHINE_TARGET_RECIPE) return [];
  if (targetType === MACHINE_TARGET_PRODUCT) {
    const pid = Number(rule.productId);
    return pid ? active.filter((p) => p.id === pid) : [];
  }
  if (targetType === MACHINE_TARGET_CATEGORY) {
    const cid = Number(rule.categoryId);
    return cid ? active.filter((p) => p.categoryId === cid) : [];
  }
  const gid = Number(rule.categoryGroupId);
  if (!gid) return [];
  const catIds = new Set(
    (productCatalog?.allCategories || [])
      .filter((c) => Number(c.groupId) === gid)
      .map((c) => c.id),
  );
  return active.filter((p) => catIds.has(p.categoryId));
}

/** ערך של הגדרת מכונה לשמירה בשלב: הערך עצמו + הטקסט להצגה («4 דק׳») */
export function machineValueForStep(field, raw) {
  const value = sanitizeMachineValue(raw, field);
  return { name: field.name, value, text: value == null ? '' : formatMachineValue(field, value).replace(/ דקות$/, ' דק׳') };
}

/** שינוי שם / יחידה במכונה — מתעדכן גם בשלבי התזרימים. אצוות שכבר התחילו שומרות את מה שהיה. */
async function updateStepsWithMachine(machineName, change) {
  const steps = await db.flowSteps.filter((s) => s.machineName === machineName).toArray();
  for (const step of steps) await db.flowSteps.update(step.id, change(step));
}

async function assertMachineNameFree(name, exceptId = null) {
  const taken = (await db.productionMachines.toArray())
    .some((m) => Number(m.id) !== Number(exceptId) && m.name === name);
  if (taken) throw new ValidationError(`כבר יש מכונה בשם «${name}»`);
}

async function assertMachineFieldNameFree(machineId, name, exceptId = null) {
  const taken = (await getProductionMachineFields(machineId))
    .some((f) => Number(f.id) !== Number(exceptId) && f.name === name);
  if (taken) throw new ValidationError(`כבר יש למכונה הגדרה בשם «${name}»`);
}

export async function getProductionMachines() {
  const rows = await db.productionMachines.toArray();
  rows.sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.id - b.id);
  return rows;
}

export async function getProductionMachine(id) {
  const mid = Number(id);
  if (!mid) return null;
  return db.productionMachines.get(mid);
}

export async function addProductionMachine({ name, notes } = {}) {
  const cleanName = sanitizeName(name, 80);
  if (!cleanName) throw new ValidationError('שם מכונה לא תקין');
  await assertMachineNameFree(cleanName);
  const existing = await getProductionMachines();
  const maxOrder = existing.reduce((m, row) => Math.max(m, row.sortOrder ?? 0), 0);
  return db.productionMachines.add({
    name: cleanName,
    notes: String(notes || '').trim().slice(0, 500),
    sortOrder: maxOrder + 1,
  });
}

export async function updateProductionMachine(id, { name, notes } = {}) {
  const mid = Number(id);
  const current = await db.productionMachines.get(mid);
  if (!current) throw new ValidationError('מכונה לא נמצאה');
  const patch = {};
  if (name != null) {
    const cleanName = sanitizeName(name, 80);
    if (!cleanName) throw new ValidationError('שם מכונה לא תקין');
    if (cleanName !== current.name) await assertMachineNameFree(cleanName, mid);
    patch.name = cleanName;
  }
  if (notes !== undefined) patch.notes = String(notes || '').trim().slice(0, 500);
  if (!Object.keys(patch).length) return;
  await db.productionMachines.update(mid, patch);
  if (patch.name && patch.name !== current.name) await updateStepsWithMachine(current.name, () => ({ machineName: patch.name }));
}

export async function deleteProductionMachine(id) {
  const mid = Number(id);
  if (!mid) return;
  await db.transaction('rw', ...pickDbTables(
    'productionMachines', 'productionMachineFields', 'productionMachineProducts', 'productionMachineProductValues',
  ), async () => {
    const assignments = await db.productionMachineProducts.where('machineId').equals(mid).toArray();
    for (const a of assignments) {
      await db.productionMachineProductValues.where('assignmentId').equals(a.id).delete();
    }
    await db.productionMachineProducts.where('machineId').equals(mid).delete();
    await db.productionMachineFields.where('machineId').equals(mid).delete();
    await db.productionMachines.delete(mid);
  });
}

export async function getProductionMachineFields(machineId) {
  const mid = Number(machineId);
  if (!mid) return [];
  const rows = await db.productionMachineFields.where('machineId').equals(mid).toArray();
  rows.sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.id - b.id);
  return rows;
}

export async function addProductionMachineField(machineId, { name, measureKind, unit } = {}) {
  const mid = Number(machineId);
  const machine = await db.productionMachines.get(mid);
  if (!machine) throw new ValidationError('מכונה לא נמצאה');
  const field = normalizeMachineFieldInput({ name, measureKind, unit });
  await assertMachineFieldNameFree(mid, field.name);
  const existing = await getProductionMachineFields(mid);
  const maxOrder = existing.reduce((m, row) => Math.max(m, row.sortOrder ?? 0), 0);
  return db.productionMachineFields.add({ machineId: mid, ...field, sortOrder: maxOrder + 1 });
}

export async function updateProductionMachineField(id, { name, measureKind, unit } = {}) {
  const fid = Number(id);
  const current = await db.productionMachineFields.get(fid);
  if (!current) throw new ValidationError('פרמטר לא נמצא');
  const patch = {};
  if (name != null) {
    const cleanName = sanitizeName(name, 80);
    if (!cleanName) throw new ValidationError('שם פרמטר לא תקין');
    if (cleanName !== current.name) await assertMachineFieldNameFree(current.machineId, cleanName, fid);
    patch.name = cleanName;
  }
  if (measureKind != null || unit != null) {
    const merged = normalizeMachineFieldInput({
      name: patch.name ?? current.name,
      measureKind: measureKind ?? current.measureKind,
      unit: unit ?? current.unit,
    });
    patch.measureKind = merged.measureKind;
    patch.unit = merged.unit;
  }
  if (!Object.keys(patch).length) return;
  await db.productionMachineFields.update(fid, patch);
  const machine = await db.productionMachines.get(current.machineId);
  const field = { ...current, ...patch };
  if (machine) {
    await updateStepsWithMachine(machine.name, (step) => ({
      machineValues: (step.machineValues || []).map((v) => {
        if (v.name !== current.name) return v;
        try {
          return machineValueForStep(field, v.value);
        } catch {
          return { name: field.name, value: null, text: '' }; // טקסט שהפך למספר — אין ערך
        }
      }).filter((v) => v.value != null),
    }));
  }
}

export async function deleteProductionMachineField(id) {
  const fid = Number(id);
  if (!fid) return;
  const gone = await db.productionMachineFields.get(fid);
  const machine = gone ? await db.productionMachines.get(gone.machineId) : null;
  if (machine) {
    await updateStepsWithMachine(machine.name, (step) => ({
      machineValues: (step.machineValues || []).filter((v) => v.name !== gone.name),
    }));
  }
  await db.transaction('rw', ...pickDbTables('productionMachineFields', 'productionMachineProductValues'), async () => {
    const values = await db.productionMachineProductValues.where('fieldId').equals(fid).toArray();
    for (const v of values) await db.productionMachineProductValues.delete(v.id);
    await db.productionMachineFields.delete(fid);
  });
}

async function resolveRecipeIdForProduct(productId) {
  const recipe = await getRecipeForProduct(productId);
  return recipe?.id ?? null;
}

export async function getProductionMachineAssignments(machineId, { productCatalog } = {}) {
  const mid = Number(machineId);
  if (!mid) return [];
  const [assignments, fields, products, recipes, categories, groups] = await Promise.all([
    db.productionMachineProducts.where('machineId').equals(mid).toArray(),
    getProductionMachineFields(mid),
    db.products.toArray(),
    db.recipes.toArray(),
    db.categories.toArray(),
    db.categoryGroups.toArray(),
  ]);
  assignments.sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.id - b.id);
  const productMap = new Map(products.map((p) => [p.id, p]));
  const recipeMap = new Map(recipes.map((r) => [r.id, r]));
  const categoryMap = new Map(categories.map((c) => [c.id, c]));
  const groupMap = new Map(groups.map((g) => [g.id, g]));

  const result = [];
  for (const row of assignments) {
    const values = await db.productionMachineProductValues.where('assignmentId').equals(row.id).toArray();
    const valueMap = new Map(values.map((v) => [v.fieldId, v.value]));
    const targetType = inferMachineTargetType(row);
    let targetLabel = '';
    let targetPath = '';
    let productCount = 0;
    if (targetType === MACHINE_TARGET_RECIPE) {
      targetLabel = recipeMap.get(Number(row.recipeId))?.name || '';
      targetPath = 'מתכון';
    } else if (targetType === MACHINE_TARGET_GROUP) {
      const group = groupMap.get(Number(row.categoryGroupId));
      targetLabel = group?.name || '';
      targetPath = 'כל המוצרים בקטגוריה כללית';
      productCount = collectProductsForMachineAssignment(row, products, productCatalog).length;
    } else if (targetType === MACHINE_TARGET_CATEGORY) {
      const category = categoryMap.get(Number(row.categoryId));
      targetLabel = category?.name || '';
      const group = category?.groupId ? groupMap.get(Number(category.groupId)) : null;
      targetPath = group ? `${group.name} › ${category?.name || ''}` : (category?.name || 'כל המוצרים בקטגוריה');
      productCount = collectProductsForMachineAssignment(row, products, productCatalog).length;
    } else {
      const product = productMap.get(Number(row.productId));
      targetLabel = product?.name || '';
      const category = product ? categoryMap.get(product.categoryId) : null;
      const group = category?.groupId ? groupMap.get(Number(category.groupId)) : null;
      targetPath = group && category
        ? `${group.name} › ${category.name}`
        : (category?.name || '');
      productCount = product ? 1 : 0;
    }
    result.push({
      ...row,
      targetType,
      targetLabel,
      targetPath,
      targetKindLabel: getMachineTargetKindLabel(targetType),
      productCount,
      productName: targetType === MACHINE_TARGET_PRODUCT ? targetLabel : '',
      recipeName: targetType === MACHINE_TARGET_PRODUCT && row.recipeId
        ? (recipeMap.get(row.recipeId)?.name || '')
        : '',
      fields: fields.map((f) => ({
        ...f,
        value: valueMap.get(f.id) ?? null,
        valueText: formatMachineValue(f, valueMap.get(f.id) ?? null),
        unitLabel: getMachineUnitLabel(f.measureKind, f.unit),
        measureLabel: getMachineMeasureLabel(f.measureKind),
      })),
    });
  }
  return result;
}

export async function addProductionMachineAssignment(machineId, targetOrProductId, values = {}) {
  const mid = Number(machineId);
  if (!mid) throw new ValidationError('מכונה לא תקינה');
  const machine = await db.productionMachines.get(mid);
  if (!machine) throw new ValidationError('מכונה לא נמצאה');

  const rawTarget = typeof targetOrProductId === 'object'
    ? targetOrProductId
    : { targetType: MACHINE_TARGET_PRODUCT, productId: targetOrProductId };
  let target = normalizeMachineTargetInput(rawTarget);

  if (target.targetType === MACHINE_TARGET_RECIPE) {
    const recipe = await db.recipes.get(target.recipeId);
    if (!recipe) throw new ValidationError('מתכון לא נמצא');
  } else if (target.targetType === MACHINE_TARGET_PRODUCT) {
    const product = await db.products.get(target.productId);
    if (!product) throw new ValidationError('מוצר לא נמצא');
    target = { ...target, recipeId: await resolveRecipeIdForProduct(target.productId) };
  } else if (target.targetType === MACHINE_TARGET_CATEGORY) {
    const category = await db.categories.get(target.categoryId);
    if (!category) throw new ValidationError('קטגוריה לא נמצאה');
  } else {
    const group = await db.categoryGroups.get(target.categoryGroupId);
    if (!group) throw new ValidationError('קטגוריה כללית לא נמצאה');
  }

  const existing = await findDuplicateMachineAssignment(mid, target);
  if (existing) throw new ValidationError('שיוך זה כבר קיים למכונה');

  const fields = await getProductionMachineFields(mid);
  const existingRows = await db.productionMachineProducts.where('machineId').equals(mid).toArray();
  const maxOrder = existingRows.reduce((m, row) => Math.max(m, row.sortOrder ?? 0), 0);

  return db.transaction('rw', ...pickDbTables('productionMachineProducts', 'productionMachineProductValues'), async () => {
    const assignmentId = await db.productionMachineProducts.add({
      machineId: mid,
      ...target,
      sortOrder: maxOrder + 1,
    });
    for (const field of fields) {
      const val = sanitizeMachineValue(values[field.id], field);
      if (val == null) continue;
      await db.productionMachineProductValues.add({
        assignmentId,
        fieldId: field.id,
        value: val,
      });
    }
    return assignmentId;
  });
}

export async function updateProductionMachineAssignment(id, { target, productId, values } = {}) {
  const aid = Number(id);
  const row = await db.productionMachineProducts.get(aid);
  if (!row) throw new ValidationError('שיוך לא נמצא');
  const patch = {};

  if (target || productId != null) {
    const rawTarget = target || { targetType: MACHINE_TARGET_PRODUCT, productId };
    let normalized = normalizeMachineTargetInput({
      targetType: rawTarget.targetType ?? inferMachineTargetType(row),
      productId: rawTarget.productId ?? productId ?? row.productId,
      categoryId: rawTarget.categoryId ?? row.categoryId,
      categoryGroupId: rawTarget.categoryGroupId ?? row.categoryGroupId,
      recipeId: rawTarget.recipeId ?? row.recipeId,
    });

    if (normalized.targetType === MACHINE_TARGET_RECIPE) {
      const recipe = await db.recipes.get(normalized.recipeId);
      if (!recipe) throw new ValidationError('מתכון לא נמצא');
    } else if (normalized.targetType === MACHINE_TARGET_PRODUCT) {
      const product = await db.products.get(normalized.productId);
      if (!product) throw new ValidationError('מוצר לא נמצא');
      normalized = { ...normalized, recipeId: await resolveRecipeIdForProduct(normalized.productId) };
    } else if (normalized.targetType === MACHINE_TARGET_CATEGORY) {
      const category = await db.categories.get(normalized.categoryId);
      if (!category) throw new ValidationError('קטגוריה לא נמצאה');
      normalized.recipeId = null;
    } else {
      const group = await db.categoryGroups.get(normalized.categoryGroupId);
      if (!group) throw new ValidationError('קטגוריה כללית לא נמצאה');
      normalized.recipeId = null;
    }

    const dup = await findDuplicateMachineAssignment(row.machineId, normalized);
    if (dup && dup.id !== aid) throw new ValidationError('שיוך זה כבר קיים למכונה');
    Object.assign(patch, normalized);
  }

  // נקרא לפני הטרנזקציה: טבלת ההגדרות לא חלק ממנה, ולכן קריאה בתוכה נכשלת
  const fields = values ? await getProductionMachineFields(row.machineId) : [];
  await db.transaction('rw', ...pickDbTables('productionMachineProducts', 'productionMachineProductValues'), async () => {
    if (Object.keys(patch).length) await db.productionMachineProducts.update(aid, patch);
    if (values && typeof values === 'object') {
      for (const field of fields) {
        if (!(field.id in values)) continue;
        const val = sanitizeMachineValue(values[field.id], field);
        const existing = await db.productionMachineProductValues
          .where('[assignmentId+fieldId]')
          .equals([aid, field.id])
          .first();
        if (val == null) {
          if (existing) await db.productionMachineProductValues.delete(existing.id);
        } else if (existing) {
          await db.productionMachineProductValues.update(existing.id, { value: val });
        } else {
          await db.productionMachineProductValues.add({ assignmentId: aid, fieldId: field.id, value: val });
        }
      }
    }
  });
}

export async function deleteProductionMachineAssignment(id) {
  const aid = Number(id);
  if (!aid) return;
  await db.transaction('rw', ...pickDbTables('productionMachineProducts', 'productionMachineProductValues'), async () => {
    await db.productionMachineProductValues.where('assignmentId').equals(aid).delete();
    await db.productionMachineProducts.delete(aid);
  });
}

/** העתקת שדות ממכונה אחרת — רק שדות שעוד אין בשם הזה. מחזיר כמה נוספו. */
export async function copyProductionMachineFields(targetMachineId, sourceMachineId) {
  const tid = Number(targetMachineId);
  const sid = Number(sourceMachineId);
  if (!tid || !sid || tid === sid) throw new ValidationError('בחר מכונה אחרת');
  const [source, existing] = await Promise.all([getProductionMachineFields(sid), getProductionMachineFields(tid)]);
  const names = new Set(existing.map((f) => f.name.trim()));
  let added = 0;
  for (const f of source) {
    if (names.has(f.name.trim())) continue;
    await addProductionMachineField(tid, { name: f.name, measureKind: f.measureKind, unit: f.unit });
    names.add(f.name.trim());
    added += 1;
  }
  return added;
}

/** כל הטבלאות שצריך כדי לדעת אילו מכונות חלות על מתכון או מוצר — קריאה אחת לכל המתכונים */
export async function loadMachineContext() {
  const all = (name) => db[name]?.toArray?.() ?? [];
  const [machines, fields, rows, values, products, categories, groups, recipes, links, catLinks, groupLinks] = await Promise.all([
    getProductionMachines(), all('productionMachineFields'), all('productionMachineProducts'), all('productionMachineProductValues'),
    all('products'), all('categories'), all('categoryGroups'), all('recipes'),
    all('recipeProductLinks'), all('recipeProductCategoryLinks'), all('recipeProductGroupLinks'),
  ]);
  return { machines, fields, rows, values, products, categories, groups, recipes, links, catLinks, groupLinks };
}

/** רישום אחד של מכונה (למתכון / מוצר / קטגוריה) עם הערכים שלו */
function machineSetup(ctx, machine, row, scopeLabel) {
  const vmap = new Map(ctx.values.filter((v) => Number(v.assignmentId) === Number(row.id)).map((v) => [Number(v.fieldId), v.value]));
  const allFields = ctx.fields
    .filter((f) => Number(f.machineId) === Number(machine.id))
    .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.id - b.id)
    .map((f) => ({ ...f, value: vmap.get(Number(f.id)) ?? null, valueText: formatMachineValue(f, vmap.get(Number(f.id)) ?? null) }));
  return {
    machineId: machine.id,
    machineName: machine.name,
    assignmentId: row.id,
    scopeLabel,
    scopeKind: inferMachineTargetType(row),
    allFields,
    fields: allFields.filter((f) => f.valueText !== '—').map(({ name, value, valueText }) => ({ name, value, valueText })),
  };
}

/**
 * לכל מכונה — הרישום הכי ספציפי שחל על המתכון או המוצר.
 * match מחזיר { rank, label } לרישום שחל, אחרת null.
 */
function pickMachineSettings(ctx, match) {
  const out = [];
  for (const machine of ctx.machines) {
    const best = ctx.rows
      .filter((r) => Number(r.machineId) === Number(machine.id))
      .map((r) => ({ r, ...(match(r, inferMachineTargetType(r)) || { rank: 0 }) }))
      .filter((x) => x.rank)
      .sort((a, b) => b.rank - a.rank || (a.r.sortOrder ?? 0) - (b.r.sortOrder ?? 0))[0];
    if (!best) continue;
    out.push(machineSetup(ctx, machine, best.r, best.label));
  }
  return out;
}

const machineNameOf = (rows, id, prefix = '') => `${prefix} ${rows.find((x) => Number(x.id) === Number(id))?.name || ''}`.trim();

/**
 * הגדרות המכונות שחלות על מתכון: מתכון ישיר > מוצר שמשויך למתכון > קטגוריה > קטגוריה כללית.
 * @returns {Promise<Array<{ machineId, machineName, assignmentId, scopeLabel, scopeKind, allFields, fields: Array<{ name, valueText }> }>>}
 */
export async function getMachineSettingsForRecipe(recipeId, ctx = null) {
  const rid = Number(recipeId);
  if (!rid) return [];
  const c = ctx || await loadMachineContext();
  const mine = (l) => Number(l.recipeId) === rid;
  const productIds = new Set(c.links.filter(mine).map((l) => Number(l.productId)));
  const categoryIds = new Set(c.catLinks.filter(mine).map((l) => Number(l.categoryId)));
  for (const p of c.products) if (productIds.has(p.id) && p.categoryId) categoryIds.add(Number(p.categoryId));
  const groupIds = new Set(c.groupLinks.filter(mine).map((l) => Number(l.groupId)));
  for (const cat of c.categories) if (categoryIds.has(cat.id) && cat.groupId) groupIds.add(Number(cat.groupId));
  return pickMachineSettings(c, (r, t) => {
    if (t === MACHINE_TARGET_RECIPE) return Number(r.recipeId) === rid ? { rank: 4, label: 'המתכון הזה' } : null;
    if (t === MACHINE_TARGET_PRODUCT) return productIds.has(Number(r.productId)) ? { rank: 3, label: machineNameOf(c.products, r.productId) || 'מוצר' } : null;
    if (t === MACHINE_TARGET_CATEGORY) return categoryIds.has(Number(r.categoryId)) ? { rank: 2, label: machineNameOf(c.categories, r.categoryId, 'קטגוריה') } : null;
    return groupIds.has(Number(r.categoryGroupId)) ? { rank: 1, label: machineNameOf(c.groups, r.categoryGroupId, 'קטגוריה כללית') } : null;
  });
}

/** המכונות של מוצר: מה שרשום במתכון שלו קובע, אחריו המוצר עצמו, הקטגוריה והקטגוריה הכללית */
export async function getMachineSettingsForProduct(productId, ctx = null) {
  const pid = Number(productId);
  const c = ctx || await loadMachineContext();
  const product = c.products.find((p) => p.id === pid);
  if (!product) return [];
  const recipe = await getRecipeForProduct(pid);
  const groupId = c.categories.find((x) => x.id === Number(product.categoryId))?.groupId;
  return pickMachineSettings(c, (r, t) => {
    if (t === MACHINE_TARGET_RECIPE) return recipe && Number(r.recipeId) === Number(recipe.id) ? { rank: 4, label: `מתכון ${recipe.name}` } : null;
    if (t === MACHINE_TARGET_PRODUCT) return Number(r.productId) === pid ? { rank: 3, label: 'המוצר הזה' } : null;
    if (t === MACHINE_TARGET_CATEGORY) return product.categoryId && Number(r.categoryId) === Number(product.categoryId) ? { rank: 2, label: machineNameOf(c.categories, r.categoryId, 'קטגוריה') } : null;
    return groupId && Number(r.categoryGroupId) === Number(groupId) ? { rank: 1, label: machineNameOf(c.groups, r.categoryGroupId, 'קטגוריה כללית') } : null;
  });
}

/** כל ההגדרות שרשומות לכל המכונות, לבחירה בשלב הכנה. רישום בלי ערכים לא מופיע */
export function listMachineSetups(ctx) {
  const label = (r) => {
    const t = inferMachineTargetType(r);
    if (t === MACHINE_TARGET_RECIPE) return machineNameOf(ctx.recipes, r.recipeId, 'מתכון');
    if (t === MACHINE_TARGET_PRODUCT) return machineNameOf(ctx.products, r.productId, 'מוצר');
    if (t === MACHINE_TARGET_CATEGORY) return machineNameOf(ctx.categories, r.categoryId, 'קטגוריה');
    return machineNameOf(ctx.groups, r.categoryGroupId, 'קטגוריה כללית');
  };
  return ctx.machines.flatMap((m) => ctx.rows
    .filter((r) => Number(r.machineId) === Number(m.id))
    .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))
    .map((r) => machineSetup(ctx, m, r, label(r)))).filter((s) => s.fields.length);
}

/** «עובי 5 מ"מ · חום 180°C» — סימן המעלות נשאר צמוד למספר גם בשורה בעברית */
export function machineFieldsText(fields) {
  return fields.map((f) => `${f.name} ${f.valueText.replace(/^(-?[\d.]+) °C$/, '\u200e$1°C\u200e')}`).join(' · ');
}

/** שורות מכונה לספר המתכונים ולמצב מטבח. מכונה שכבר כתובה עם הערכים בשלבי ההכנה לא חוזרת פעמיים */
export function machineLinesForPrep(settings, steps = []) {
  return (settings || [])
    .filter((m) => !(steps || []).some((t) => String(t).includes(`${m.machineName}: `)))
    .map((m) => ({ name: m.machineName, text: machineFieldsText(m.fields) }));
}

export async function exportKitchenTables() {
  const [
    recipeGroups, recipeCategories, recipes, recipeIngredients, recipeProductLinks,
    recipeProductCategoryLinks, recipeProductGroupLinks,
    productRecipeComponents, productPortionComponents,
    productionMachines, productionMachineFields, productionMachineProducts, productionMachineProductValues,
    bakingProfiles, bakingProfileProducts, bakingProfileScopes,
    supplierCategories, suppliers, rawMaterials, rawMaterialPriceHistory, supplierShortages,
    weeklyProductionPlans, weeklyProductionPlanItems,
  ] = await Promise.all([
    db.recipeGroups.toArray(),
    db.recipeCategories.toArray(),
    db.recipes.toArray(),
    db.recipeIngredients.toArray(),
    db.recipeProductLinks.toArray(),
    db.recipeProductCategoryLinks?.toArray?.() ?? Promise.resolve([]),
    db.recipeProductGroupLinks?.toArray?.() ?? Promise.resolve([]),
    db.productRecipeComponents?.toArray?.() ?? Promise.resolve([]),
    db.productPortionComponents?.toArray?.() ?? Promise.resolve([]),
    db.productionMachines?.toArray?.() ?? Promise.resolve([]),
    db.productionMachineFields?.toArray?.() ?? Promise.resolve([]),
    db.productionMachineProducts?.toArray?.() ?? Promise.resolve([]),
    db.productionMachineProductValues?.toArray?.() ?? Promise.resolve([]),
    db.bakingProfiles.toArray(),
    db.bakingProfileProducts?.toArray?.() ?? Promise.resolve([]),
    db.bakingProfileScopes?.toArray?.() ?? Promise.resolve([]),
    db.supplierCategories.toArray(),
    db.suppliers.toArray(),
    db.rawMaterials.toArray(),
    db.rawMaterialPriceHistory.toArray(),
    db.supplierShortages?.toArray?.() ?? Promise.resolve([]),
    db.weeklyProductionPlans.toArray(),
    db.weeklyProductionPlanItems.toArray(),
  ]);
  return {
    recipeGroups,
    recipeCategories,
    recipes,
    recipeIngredients,
    recipeProductLinks,
    recipeProductCategoryLinks,
    recipeProductGroupLinks,
    productRecipeComponents,
    productPortionComponents,
    productionMachines,
    productionMachineFields,
    productionMachineProducts,
    productionMachineProductValues,
    bakingProfiles,
    bakingProfileProducts,
    bakingProfileScopes,
    supplierCategories,
    suppliers,
    rawMaterials,
    rawMaterialPriceHistory,
    supplierShortages,
    weeklyProductionPlans,
    weeklyProductionPlanItems,
  };
}

export async function importKitchenTables(payload) {
  const tables = [
    'recipeGroups', 'recipeCategories', 'recipes', 'recipeIngredients', 'recipeProductLinks',
    'recipeProductCategoryLinks', 'recipeProductGroupLinks',
    'productRecipeComponents', 'productPortionComponents',
    'productionMachines', 'productionMachineFields', 'productionMachineProducts', 'productionMachineProductValues',
    'bakingProfiles', 'bakingProfileProducts', 'bakingProfileScopes',
    'supplierCategories', 'suppliers', 'rawMaterials', 'rawMaterialPriceHistory', 'supplierShortages',
    'weeklyProductionPlans', 'weeklyProductionPlanItems',
  ];
  const stores = tables.map((t) => db[t]).filter(Boolean);
  if (!stores.length) return;
  await db.transaction('rw', ...stores, async () => {
    for (const t of tables) {
      await db[t].clear();
      const rows = payload[t];
      if (Array.isArray(rows) && rows.length) await db[t].bulkPut(rows);
    }
    await ensureRecipeHierarchyInTx(db);
    for (const r of await db.recipes.toArray()) {
      const patch = {};
      if (r.linkedProductCategoryId) {
        const existing = await db.recipeProductCategoryLinks
          .where('[recipeId+categoryId]')
          .equals([r.id, r.linkedProductCategoryId])
          .first();
        if (!existing) {
          await db.recipeProductCategoryLinks.add({ recipeId: r.id, categoryId: r.linkedProductCategoryId });
        }
        patch.linkedProductCategoryId = null;
      }
      if (r.linkedProductGroupId) {
        const existing = await db.recipeProductGroupLinks
          .where('[recipeId+groupId]')
          .equals([r.id, r.linkedProductGroupId])
          .first();
        if (!existing) {
          await db.recipeProductGroupLinks.add({ recipeId: r.id, groupId: r.linkedProductGroupId });
        }
        patch.linkedProductGroupId = null;
      }
      if (Object.keys(patch).length) await db.recipes.update(r.id, patch);
    }
  });
}

async function ensureRecipeHierarchyInTx(dbRef) {
  const groups = await dbRef.recipeGroups.count();
  if (groups > 0) return;
  const olds = await dbRef.recipeCategories.toArray();
  if (!olds.length || olds[0].groupId != null) return;
  const recipes = await dbRef.recipes.toArray();
  const catMap = new Map();
  await dbRef.recipeCategories.clear();
  for (const old of olds.sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.id - b.id)) {
    const groupId = await dbRef.recipeGroups.add({
      name: old.name,
      sortOrder: old.sortOrder ?? 0,
      linkedCategoryGroupId: null,
    });
    const subId = await dbRef.recipeCategories.add({
      groupId,
      name: 'ראשי',
      sortOrder: 1,
      linkedCategoryId: null,
    });
    catMap.set(old.id, subId);
  }
  for (const recipe of recipes) {
    const newCatId = catMap.get(recipe.categoryId);
    if (newCatId) await dbRef.recipes.update(recipe.id, { categoryId: newCatId });
  }
}

export async function clearKitchenTables() {
  const tableNames = [
    'recipeGroups', 'recipeCategories', 'recipes', 'recipeIngredients', 'recipeProductLinks',
    'productRecipeComponents',
    'productionMachines', 'productionMachineFields', 'productionMachineProducts', 'productionMachineProductValues',
    'bakingProfiles', 'bakingProfileProducts', 'bakingProfileScopes',
    'supplierCategories', 'suppliers', 'rawMaterials', 'rawMaterialPriceHistory', 'supplierShortages',
    'weeklyProductionPlans', 'weeklyProductionPlanItems',
  ];
  const stores = tableNames.map((t) => db[t]).filter(Boolean);
  if (!stores.length) return;
  await db.transaction('rw', ...stores, async () => {
      await db.weeklyProductionPlanItems.clear();
      await db.weeklyProductionPlans.clear();
      await db.recipeIngredients.clear();
      await db.recipeProductLinks.clear();
      await db.productRecipeComponents.clear();
      await db.productionMachineProductValues?.clear?.();
      await db.productionMachineProducts?.clear?.();
      await db.productionMachineFields?.clear?.();
      await db.productionMachines?.clear?.();
      await db.recipes.clear();
      await db.recipeCategories.clear();
      await db.recipeGroups.clear();
      await db.bakingProfileProducts?.clear?.();
      await db.bakingProfileScopes?.clear?.();
      if (db.bakingProfiles) await db.bakingProfiles.clear();
      await db.rawMaterialPriceHistory.clear();
      await db.supplierShortages?.clear?.();
      await db.rawMaterials.clear();
      await db.suppliers.clear();
      await db.supplierCategories.clear();
    });
}
