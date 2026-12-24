import { db } from '../db.js?v=784';
import { COLLECTION_FKS, ARRAY_FKS, POLYMORPHIC_FKS, newSyncId } from './collections.js?v=784';
import { pickStableSyncId } from './catalog-identity.js?v=784';
import { nestedRefsToCloud, nestedRefsToLocal, relinkRow, RELINK_COLLECTIONS } from './nested-refs.js?v=784';

/** גישה למסד בשביל מספרים פנימיים ברשימות (nested-refs.js). */
const nestedLookup = {
  get: async (collection, id) => (db[collection] ? db[collection].get(Number(id)) : null),
  syncIdOf: (collection, id) => ensureSyncId(collection, id),
  localIdOf: async (syncId, collection) => {
    const meta = await getMetaBySyncId(syncId);
    if (!meta || meta.collection !== collection) return null;
    const n = Number(meta.localKey);
    return Number.isFinite(n) && n > 0 ? n : null;
  },
};

export function localKeyOf(collection, recordOrId) {
  if (collection === 'settings') {
    if (recordOrId && typeof recordOrId === 'object') return String(recordOrId.key || '');
    return String(recordOrId || '');
  }
  if (recordOrId && typeof recordOrId === 'object') return String(recordOrId.id ?? '');
  return String(recordOrId ?? '');
}

export async function getMetaByLocal(collection, localKey) {
  const key = String(localKey);
  if (!key) return null;
  return db.syncMeta.get([collection, key]);
}

export async function getMetaBySyncId(syncId) {
  if (!syncId) return null;
  return db.syncMeta.where('syncId').equals(syncId).first();
}

export async function ensureSyncId(collection, localKey, { updatedAt, reuseSyncId } = {}) {
  const key = String(localKey ?? '');
  if (!key || key === 'null' || key === 'undefined' || key === 'NaN') return null;
  const existing = await getMetaByLocal(collection, key);
  if (existing?.syncId) {
    if (updatedAt && updatedAt !== existing.updatedAt) {
      await db.syncMeta.put({ ...existing, updatedAt, deletedAt: null });
    }
    return existing.syncId;
  }
  const syncId = pickStableSyncId({ reuseSyncId }) || newSyncId();
  const now = updatedAt || new Date().toISOString();
  await db.syncMeta.put({
    collection,
    localKey: key,
    syncId,
    updatedAt: now,
    deletedAt: null,
  });
  return syncId;
}

export async function upsertMeta({ collection, localKey, syncId, updatedAt, deletedAt = null, base }) {
  await db.syncMeta.put({
    collection,
    localKey: String(localKey),
    syncId,
    updatedAt: updatedAt || new Date().toISOString(),
    deletedAt,
    // base: השורה כפי שהייתה בסנכרון האחרון (אצוות/שלבים) — למיזוג עריכה משני מכשירים
    ...(base !== undefined ? { base } : {}),
  });
}

export async function markMetaDeleted(collection, localKey, updatedAt) {
  const existing = await getMetaByLocal(collection, localKey);
  if (!existing) return null;
  const ts = updatedAt || new Date().toISOString();
  await db.syncMeta.put({ ...existing, updatedAt: ts, deletedAt: ts });
  return existing.syncId;
}

/** Replace numeric FK local ids with sync UUIDs for upload. */
export async function remapFksToSyncIds(collection, row) {
  const fks = COLLECTION_FKS[collection] || {};
  const out = { ...row };
  delete out.id;
  if (collection === 'settings') delete out.key;
  for (const [field, targetCollection] of Object.entries(fks)) {
    const val = out[field];
    if (val == null || val === '' || val === 0) {
      out[field] = null;
      continue;
    }
    // Already a sync UUID (e.g. unresolved FK kept on the local row) — pass through.
    if (typeof val === 'string' && !/^\d+$/.test(val)) {
      out[field] = val;
      continue;
    }
    // Only remap when the target record exists — otherwise ensureSyncId would
    // mint a phantom UUID and orphan the FK in the cloud.
    const target = db[targetCollection]
      ? await db[targetCollection].get(Number(val))
      : null;
    if (!target) {
      out[field] = null;
      continue;
    }
    const syncId = await ensureSyncId(targetCollection, val);
    out[field] = syncId || null;
  }
  const arrayFks = ARRAY_FKS[collection] || {};
  for (const [field, targetCollection] of Object.entries(arrayFks)) {
    const vals = out[field];
    if (!Array.isArray(vals) || !vals.length) continue;
    const mapped = [];
    for (const val of vals) {
      if (val == null || val === '') continue;
      // Already a sync UUID — pass through.
      if (typeof val === 'string' && !/^\d+$/.test(val)) {
        mapped.push(val);
        continue;
      }
      const target = db[targetCollection]
        ? await db[targetCollection].get(Number(val))
        : null;
      if (!target) continue;
      const syncId = await ensureSyncId(targetCollection, val);
      if (syncId) mapped.push(syncId);
    }
    out[field] = mapped;
  }
  const poly = POLYMORPHIC_FKS[collection];
  if (poly) {
    const targetCollection = poly.targets[out[poly.typeField]];
    const val = out[poly.idField];
    if (targetCollection && val != null && val !== '' && /^\d+$/.test(String(val))) {
      // Only remap when the target record actually exists locally — otherwise
      // keep the raw value instead of fabricating a syncId for a ghost record.
      const target = db[targetCollection] ? await db[targetCollection].get(Number(val)) : null;
      if (target) {
        const syncId = await ensureSyncId(targetCollection, val);
        if (syncId) out[poly.idField] = syncId;
      }
    }
  }
  return nestedRefsToCloud(collection, row, out, nestedLookup);
}

/**
 * Replace FK sync UUIDs with local ids for applying remote rows.
 * A UUID with no local mapping is reported in `unresolved` and left untouched —
 * nulling it would orphan the row (e.g. a flow step losing its flowId).
 */
export async function remapFksToLocalIds(collection, payload) {
  const fks = COLLECTION_FKS[collection] || {};
  const out = { ...payload };
  const unresolved = [];
  for (const [field, targetCollection] of Object.entries(fks)) {
    const val = out[field];
    if (val == null || val === '') {
      out[field] = null;
      continue;
    }
    if (typeof val === 'number' || (/^\d+$/.test(String(val)))) {
      // Coerce digit-strings to numbers so Dexie index equality matches local ids.
      out[field] = Number(val);
      continue;
    }
    const meta = await getMetaBySyncId(String(val));
    if (meta && meta.collection === targetCollection) {
      out[field] = collection === 'settings' ? meta.localKey : Number(meta.localKey) || meta.localKey;
    } else {
      unresolved.push(field);
    }
  }
  const arrayFks = ARRAY_FKS[collection] || {};
  for (const [field, targetCollection] of Object.entries(arrayFks)) {
    const vals = out[field];
    if (!Array.isArray(vals) || !vals.length) continue;
    const mapped = [];
    let missing = false;
    for (const val of vals) {
      if (val == null || val === '') continue;
      if (typeof val === 'number' || /^\d+$/.test(String(val))) {
        mapped.push(Number(val));
        continue;
      }
      const meta = await getMetaBySyncId(String(val));
      if (meta && meta.collection === targetCollection) {
        mapped.push(Number(meta.localKey) || meta.localKey);
      } else {
        // Keep the UUID so a later pass can still resolve it.
        mapped.push(val);
        missing = true;
      }
    }
    out[field] = mapped;
    if (missing) unresolved.push(field);
  }
  const poly = POLYMORPHIC_FKS[collection];
  if (poly) {
    const targetCollection = poly.targets[out[poly.typeField]];
    const val = out[poly.idField];
    if (targetCollection && typeof val === 'string' && !/^\d+$/.test(val)) {
      const meta = await getMetaBySyncId(val);
      if (meta && meta.collection === targetCollection) {
        out[poly.idField] = Number(meta.localKey) || meta.localKey;
      } else {
        unresolved.push(poly.idField);
      }
    }
  }
  // מספרים בתוך רשימות — לא חוסמים את השורה אם לא תורגמו (נשארים כמו שהגיעו)
  return { payload: await nestedRefsToLocal(collection, out, nestedLookup), unresolved };
}

/** גישה למסד לסריקה שלמה: כל טבלה נקראת פעם אחת. */
function scanLookup() {
  const tables = new Map();
  const sids = new Map();
  const table = (name) => {
    if (!tables.has(name)) {
      tables.set(name, db[name].toArray().then((rows) => ({ rows, byId: new Map(rows.map((r) => [Number(r.id), r])) })));
    }
    return tables.get(name);
  };
  return {
    all: async (name) => (await table(name)).rows,
    get: async (name, id) => (await table(name)).byId.get(Number(id)) || null,
    localIdOf: (sid, name) => {
      const key = `${name}|${sid}`;
      if (!sids.has(key)) sids.set(key, nestedLookup.localIdOf(sid, name));
      return sids.get(key);
    },
  };
}

/**
 * שורת ענן (אחרי תרגום מזהים) כפי שהיא נראית במכשיר הזה אחרי relinkLocalRefs — להשוואה מול השורה המקומית.
 * בלי זה, קישור שתוקן כאן נראה כמו שינוי שלא נשלח. קריאה בלבד.
 */
export function createCloudRowRelinker() {
  const lookup = scanLookup();
  return async (collection, remoteLocal) => ({ ...remoteLocal, ...(await relinkRow(collection, remoteLocal, lookup) || {}) });
}

/**
 * תיקון מקומי בלבד של מספרים שמצביעים על פריט לא נכון במכשיר הזה.
 * הקורא אחראי שהכתיבה לא תיכנס לתור השליחה (כמו כתיבה שהגיעה מהענן).
 * @returns {Promise<number>} כמה שורות תוקנו
 */
export async function relinkLocalRefs({ write = (fn) => fn() } = {}) {
  const lookup = scanLookup();
  let fixed = 0;
  for (const collection of RELINK_COLLECTIONS) {
    for (const row of await lookup.all(collection)) {
      const patch = await relinkRow(collection, row, lookup);
      if (!patch) continue;
      const meta = await getMetaByLocal(collection, row.id);
      // גם צילום הסנכרון האחרון — אחרת התיקון נראה כמו עריכה של המשתמש במיזוג הבא
      const basePatch = meta?.base ? await relinkRow(collection, meta.base, lookup) : null;
      const done = await write(() => db.transaction('rw', db[collection], db.syncMeta, async () => {
        const fresh = await db[collection].get(row.id);
        // נערך בינתיים — לא דורסים, הסריקה הבאה תטפל
        if (!fresh || Object.keys(patch).some((f) => JSON.stringify(fresh[f]) !== JSON.stringify(row[f]))) return false;
        await db[collection].update(row.id, patch);
        if (basePatch) {
          const now = await db.syncMeta.get([collection, String(row.id)]);
          if (now?.base && now.updatedAt === meta.updatedAt) await db.syncMeta.put({ ...now, base: { ...now.base, ...basePatch } });
        }
        return true;
      }));
      if (done) fixed += 1;
    }
  }
  return fixed;
}
