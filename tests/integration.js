/**
 * בדיקת אינטגרציה אמיתית: Dexie/IndexedDB אמיתיים (לא mock) בדפדפן.
 * מריצה תרחיש איחוד חומרי גלם מקצה לקצה ובודקת שהמתכונים/הסינכרון לא נפגעים.
 * מריצים דרך tests/integration.html (כרום headless / דפדפן רגיל) — לעולם לא מול production.
 */
import {
  test, testAsync, assertEqual, assertOk, flushTests,
} from './runner.js?v=822';
import {
  db, initDB, addCategory, addProduct, addProductionEntry,
  getAllFlowsOverview, getFlowsForCategory, getFlowAliasLookup,
  canonicalFlowIdForRun, flowIdsForCanonical, getProductsCatalogLayout,
  completeAllRunSteps as completeAllRunStepsForTest,
  getRunProductionEntries as getRunProductionEntriesForTest,
  deleteProductionRun as deleteProductionRunForTest,
} from '../js/db.js?v=822';
import {
  addSupplierCategory, addSupplier, addRawMaterial, updateRawMaterial, getRawMaterials, getSupplierCategories,
  findRawMaterialsByBarcode, getMaterialBarcodes,
  addRecipeCategory, addRecipe, addRecipeIngredient,
  addRecipeVersion, getRecipe, listRecipeVersions,
  repairSplitDoubledRecipeVersionIngredients,
  setRawMaterialRecipeDefault, mergeSelectedRawMaterials, absorbMaterialsIntoDefault,
  getMaterialCleanupCandidates, deleteRawMaterialsKeepRecipes,
  getMaterialSkuLines,
  normalizeMaterialKey, getMaterialSynonyms, buildMaterialsByNameKey,
  resolveRecipeIngredientMaterial, getSimilarMaterialNameGroups,
  findRawMaterialsByName, computeWeeklyMaterialNeeds, getPlannedProduction,
  computeProductionMaterialUsage, addProductRecipeComponent,
  computePortionMaterialUsage, collectPortionRecordsInRange, computeHomeMaterialUsage,
  getSuppliersBrowseLayout, coerceSupplierNumericFks, reconcileRawMaterialPricesFromHistory,
  getSuppliers, setRawMaterialPrice, getPriceHistory, getCombinedPriceHistory,
  materialLastUpdatedAt,
  getMaterialsWithSameName, deleteRawMaterial, computePricePerKg, packageWeightGramsFromKg,
  assignMaterialToSupplier, findRawMaterialBySupplierAndName,
  syncProductCostFromComposition,
} from '../js/kitchen-db.js?v=822';
import { getProductDetail as getProductDetailForTest, resolveBakingProfileForProduct as resolveBakingForTest } from '../js/kitchen-db.js?v=822';
import { getMetaByLocal, upsertMeta, remapFksToSyncIds, remapFksToLocalIds, relinkLocalRefs, createCloudRowRelinker } from '../js/sync/id-map.js?v=822';
import { updateProduct as updateProductForTest } from '../js/db.js?v=822';
import {
  applyInvoiceLine as applyInvoiceLineForTest, saveInvoiceScan as saveInvoiceScanForTest, getInvoiceScan as getInvoiceScanForTest,
  updateInvoiceScan as updateInvoiceScanForTest, detachInvoiceNameFromMaterial as detachInvoiceNameForTest,
  setInvoiceScanReceiveStatus as setScanReceiveStatusForTest, markInvoiceScanLineReceived as markScanLineReceivedForTest,
  listInvoiceScanReceiveLines as listScanReceiveLinesForTest,
} from '../js/invoice-scan-db.js?v=822';
import { shouldApplyRemote } from '../js/sync/collections.js?v=822';
import {
  installLiveSyncMiddleware, ensureLiveSyncMiddlewareActive, diagnoseLocalLeftovers, pushLocalLeftovers, findLocalByFingerprint, repairOrphanSupplierCategoryLinks,
  flushSyncQueue, pullAllCollections, pullCatchUp, repairMissingCloudRuns, diagnoseCloudRuns, sendRunToCloud, withSyncEnqueuePaused as withSyncEnqueuePausedForTest, withRemoteApplyForTest, isApplyingRemoteSync, getLiveSyncSettings as getLiveSyncSettingsForTest, saveLiveSyncSettings, getServerClockOffsetMs, noteServerClock,
} from '../js/supabase-sync.js?v=822';
import { addCategoryGroup } from '../js/db.js?v=822';

function wait(ms) {
  return new Promise((resolve) => { setTimeout(resolve, ms); });
}

async function resetDatabase() {
  if (db.isOpen()) db.close();
  await new Promise((resolve, reject) => {
    const req = indexedDB.deleteDatabase('CakeProduction');
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
    req.onblocked = () => resolve();
  });
}

/**
 * ענן מדומה ל-PostgREST (טבלאות sync_* בזיכרון) — מספיק לבדוק דחיפה/משיכה מקצה לקצה
 * בלי לגעת ב-Supabase האמיתי. clockOffsetMs = שעון השרת פחות שעון המכשיר.
 */
function installMockCloud({ clockOffsetMs = 0 } = {}) {
  const tables = new Map();
  const posts = [];
  const originalFetch = window.fetch;
  const tableOf = (name) => {
    if (!tables.has(name)) tables.set(name, new Map());
    return tables.get(name);
  };
  const cloud = {
    clockOffsetMs,
    posts,
    tableOf,
    serverNowISO: () => new Date(Date.now() + cloud.clockOffsetMs).toISOString(),
    restore: () => { window.fetch = originalFetch; },
  };
  window.fetch = async (input, opts = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.url);
    if (!url.pathname.includes('/rest/v1/')) return originalFetch(input, opts);
    const name = url.pathname.split('/').pop();
    const table = tableOf(name);
    const headers = new Headers({
      Date: new Date(Date.now() + cloud.clockOffsetMs).toUTCString(),
      'Content-Type': 'application/json',
    });
    const method = (opts.method || 'GET').toUpperCase();
    if (method === 'POST') {
      const body = JSON.parse(opts.body);
      const rows = Array.isArray(body) ? body : [body];
      posts.push({ table: name, count: rows.length });
      for (const row of rows) {
        const prev = table.get(row.id);
        // כמו ההגנה בענן (20261212120000): כתיבה ישנה לא דורסת שורה חדשה יותר
        if (prev?.updated_at && row.updated_at && Date.parse(row.updated_at) < Date.parse(prev.updated_at)) continue;
        table.set(row.id, { ...(prev || {}), ...row });
      }
      return new Response(null, { status: 201, headers });
    }
    let rows = [...table.values()];
    const idEq = url.searchParams.get('id');
    if (idEq?.startsWith('eq.')) rows = rows.filter((r) => `eq.${r.id}` === idEq);
    if (idEq?.startsWith('gt.')) rows = rows.filter((r) => r.id > idEq.slice(3));
    for (const [key, val] of url.searchParams) {
      if (!key.startsWith('payload->>') || !val.startsWith('eq.')) continue;
      const field = key.slice('payload->>'.length);
      rows = rows.filter((r) => String(r.payload?.[field] ?? '') === val.slice(3));
    }
    if (url.searchParams.get('order') === 'id.asc') {
      rows.sort((a, b) => (a.id < b.id ? -1 : 1));
      return new Response(JSON.stringify(rows.slice(0, Number(url.searchParams.get('limit') || 1000))), { status: 200, headers });
    }
    const since = url.searchParams.get('updated_at');
    if (since) rows = rows.filter((r) => Date.parse(r.updated_at) > Date.parse(since.replace(/^gt\./, '')));
    const or = url.searchParams.get('or');
    if (or) {
      const m = or.match(/updated_at\.gt\."([^"]+)".*id\.gt\.([0-9a-fA-F-]+)/);
      const t = Date.parse(m[1]);
      rows = rows.filter((r) => Date.parse(r.updated_at) > t || (Date.parse(r.updated_at) === t && r.id > m[2]));
    }
    rows.sort((a, b) => Date.parse(a.updated_at) - Date.parse(b.updated_at) || (a.id < b.id ? -1 : 1));
    const offset = Number(url.searchParams.get('offset') || 0);
    const limit = Number(url.searchParams.get('limit') || 1000);
    return new Response(JSON.stringify(rows.slice(offset, offset + limit)), { status: 200, headers });
  };
  return cloud;
}

/** בדיקות האינטגרציה לעולם לא פונות ל-Supabase האמיתי: כל קריאת REST נכשלת כ"אין רשת". */
function installOfflineCloud() {
  const originalFetch = window.fetch;
  window.fetch = async (input, opts) => {
    const url = String(typeof input === 'string' ? input : input?.url || '');
    // כל פנייה ל-Supabase (REST, Auth, Storage, Functions, Realtime) או ל-API של חשבוניות נחסמת.
    if (/\/rest\/v1\/|\/auth\/v1\/|\/storage\/v1\/|\/functions\/v1\/|supabase\.co|\/api\/(parse-invoice|insights-ai)/.test(url)) {
      throw new TypeError('Failed to fetch');
    }
    return originalFetch(input, opts);
  };
}

export async function runIntegrationTests() {
  installOfflineCloud();
  await resetDatabase();
  // כמו באפליקציה עצמה (js/app.js): ה-middleware חייב להיות מותקן לפני פתיחת ה-DB.
  installLiveSyncMiddleware();
  await initDB();

  await testAsync('mergeSelectedRawMaterials — קישור בלי מחיקה: שמות נשארים, הכוכב קובע מחיר', async () => {
    const catId = await addSupplierCategory('חומרי גלם בדיקה');
    const supA = await addSupplier({ categoryId: catId, name: 'ספק A בדיקה' });
    const supB = await addSupplier({ categoryId: catId, name: 'ספק B בדיקה' });

    const keepId = await addRawMaterial({
      supplierCategoryId: catId, name: 'סוכר', unit: 'ק"ג', unitPrice: 5, supplierId: supA,
    });
    const variant1Id = await addRawMaterial({
      supplierCategoryId: catId, name: 'סוכר לבן', unit: 'ק"ג', unitPrice: 6, supplierId: supB,
    });
    const variant2Id = await addRawMaterial({
      supplierCategoryId: catId, name: 'סכר', unit: 'ק"ג', unitPrice: 0,
    });

    // ברירת מחדל למתכונים על הצעת ספק B — חייבת לשרוד אחרי איחוד
    await setRawMaterialRecipeDefault(variant1Id, true);

    // מתכון עם 2 מרכיבים — אחד תואם ליעד, אחד תואם לחומר שנספג (בלי ספק)
    const recCatId = await addRecipeCategory('מתכוני בדיקה');
    const recipeId = await addRecipe({ categoryId: recCatId, name: 'עוגת בדיקה' });
    await addRecipeIngredient(recipeId, { name: 'סוכר', quantity: 100, unitKind: 'g' });
    await addRecipeIngredient(recipeId, { name: 'סכר', quantity: 50, unitKind: 'g' });

    // גם syncMeta קיים (כאילו כבר סונכרן לענן) — כדי לבדוק שהאיחוד יוצר tombstone אמיתי
    await upsertMeta({
      collection: 'rawMaterials',
      localKey: String(variant2Id),
      syncId: 'test-sync-id-variant2',
      updatedAt: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
    });

    const before = await getRawMaterials(catId);
    assertEqual(before.length, 3, 'לפני איחוד: 3 שורות');

    const ingsBefore = await db.recipeIngredients.where('recipeId').equals(recipeId).toArray();
    assertEqual(ingsBefore.length, 2, 'לפני איחוד: 2 מרכיבים במתכון');

    const result = await mergeSelectedRawMaterials(keepId, [variant1Id, variant2Id]);
    assertOk(result?.preservedOfferIds?.includes(variant1Id), 'הצעת ספק B נשמרה כהצעה נפרדת');

    // תן לתור הסינכרון (middleware) לרשום את הפעולה אחרי commit הטרנזקציה
    await wait(50);

    const after = await getRawMaterials(catId);
    assertEqual(after.length, 2, 'אחרי קישור: ספק אחר נשאר, השורה הריקה (בלי ספק ובלי מחיר) נספגה');

    const afterIds = new Set(after.map((m) => m.id));
    assertOk(afterIds.has(keepId), 'רשומת היעד קיימת');
    assertOk(afterIds.has(variant1Id), 'הצעת ספק B נשארת');
    assertOk(!afterIds.has(variant2Id), 'שורה ריקה נספגה');

    const variant1 = after.find((m) => m.id === variant1Id);
    assertEqual(normalizeMaterialKey(variant1.name), normalizeMaterialKey('סוכר לבן'), 'שם ספק B לא נדרס');

    const keepMat = await db.rawMaterials.get(keepId);
    const syns = getMaterialSynonyms(keepMat).map((s) => normalizeMaterialKey(s));
    assertOk(syns.includes(normalizeMaterialKey('סוכר לבן')), 'מילה נרדפת: סוכר לבן');
    assertOk(syns.includes(normalizeMaterialKey('סכר')), 'מילה נרדפת: סכר');

    // ברירת מחדל למתכונים נשארה על הצעת ספק B ששרדה
    const offerMat = await db.rawMaterials.get(variant1Id);
    assertOk(offerMat.isRecipeDefault, 'ברירת המחדל למתכונים נשמרה על ההצעה ששרדה');

    // המתכון: עדיין 2 שורות — לא נמחקו/לא נוספו מרכיבים
    const ingsAfter = await db.recipeIngredients.where('recipeId').equals(recipeId).toArray();
    assertEqual(ingsAfter.length, 2, 'אחרי איחוד: עדיין 2 מרכיבים במתכון (לא נמחק כפילות)');
    assertOk(ingsAfter.some((i) => normalizeMaterialKey(i.name) === normalizeMaterialKey('סכר')), 'שם המרכיב במתכון לא נדרס');

    // ברירת המחדל למתכון עדיין קובעת מחיר: resolveRecipeIngredientMaterial מוצא הצעה עם מחיר
    const byNameKey = buildMaterialsByNameKey(after);
    const matById = new Map(after.map((m) => [m.id, m]));
    for (const ing of ingsAfter) {
      const { mat } = resolveRecipeIngredientMaterial(ing, { matById, byNameKey });
      assertOk(mat, `נמצא חומר להתאמת מרכיב "${ing.name}"`);
      assertOk((Number(mat.unitPrice) || 0) > 0, `למרכיב "${ing.name}" יש מחיר אחרי איחוד`);
    }
    const flourIng = ingsAfter.find((i) => normalizeMaterialKey(i.name) === normalizeMaterialKey('סוכר'));
    const { mat: resolvedDefault } = resolveRecipeIngredientMaterial(flourIng, { matById, byNameKey });
    assertEqual(resolvedDefault.id, variant1Id, 'ברירת המחדל למתכונים (הצעת ספק B) קובעת את המחיר');

    const meta = await getMetaByLocal('rawMaterials', variant2Id);
    assertOk(meta?.deletedAt, 'השורה הריקה שנספגה סומנה כמחוקה לענן');
  });

  await testAsync('deleteRawMaterialsKeepRecipes — מחיקה מהמחסן לא שוברת מתכון; אצווה חוסמת', async () => {
    await wait(100);
    await resetDatabase();
    installLiveSyncMiddleware();
    await initDB();
    const catId = await addSupplierCategory('ניקוי בדיקה');
    const junkId = await addRawMaterial({ supplierCategoryId: catId, name: 'מנוחה', unit: 'ק"ג', unitPrice: 0 });
    const waterId = await addRawMaterial({ supplierCategoryId: catId, name: 'מים', unit: 'ק"ג', unitPrice: 0 });
    const recCatId = await addRecipeCategory('מתכוני ניקוי');
    const recipeId = await addRecipe({ categoryId: recCatId, name: 'בצק' });
    await addRecipeIngredient(recipeId, { name: 'מים', quantity: 10, unitKind: 'kg' });
    const ing = (await db.recipeIngredients.where('recipeId').equals(recipeId).toArray())[0];
    await db.recipeIngredients.update(ing.id, { rawMaterialId: waterId });

    const cands = await getMaterialCleanupCandidates();
    const junk = cands.find((c) => c.id === junkId);
    const water = cands.find((c) => c.id === waterId);
    assertOk(junk?.textLike, '«מנוחה» מסומן מראש');
    assertOk(water && !water.likelyJunk && water.recipeNames.includes('בצק'), '«מים» מופיע במתכון ולא מסומן מראש');

    await upsertMeta({
      collection: 'rawMaterials',
      localKey: String(junkId),
      syncId: 'test-sync-id-junk',
      updatedAt: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
    });
    const res = await deleteRawMaterialsKeepRecipes([junkId, waterId]);
    await wait(50);
    assertEqual(res.deleted.length, 2);
    assertEqual(await db.rawMaterials.count(), 0);
    const ingsAfter = await db.recipeIngredients.where('recipeId').equals(recipeId).toArray();
    assertEqual(ingsAfter.length, 1, 'שורת המרכיב נשארה במתכון');
    assertEqual(ingsAfter[0].name, 'מים');
    assertEqual(Number(ingsAfter[0].quantity), 10);
    assertOk(!ingsAfter[0].rawMaterialId, 'הקישור לשורת המחסן התנתק');
    const meta = await getMetaByLocal('rawMaterials', junkId);
    assertOk(meta?.deletedAt, 'מחיקה סומנה לענן');

    const lotMatId = await addRawMaterial({ supplierCategoryId: catId, name: 'קמח בדיקה', unit: 'ק"ג', unitPrice: 0 });
    if (db.activeLots) {
      await db.activeLots.add({ rawMaterialId: lotMatId, lotNumber: 'L-1', createdAt: new Date().toISOString() });
      const res2 = await deleteRawMaterialsKeepRecipes([lotMatId]);
      assertEqual(res2.deleted.length, 0, 'חומר עם אצווה לא נמחק (עקיבות)');
      assertEqual(res2.skipped.length, 1);
    }
  });

  await testAsync('מסד שנפתח בלי middleware — נפתח מחדש והשמירות נכנסות לתור (18.12)', async () => {
    await wait(100);
    await resetDatabase();
    installLiveSyncMiddleware();
    await initDB();
    // מדמים: המסד פתוח אבל ה-core נבנה בלי ה-middleware
    db._liveSyncActive = false;
    const res = await ensureLiveSyncMiddlewareActive();
    assertEqual(res.reopened, true, 'נפתח מחדש');
    assertEqual(res.active, true, 'ה-middleware פעיל אחרי הפתיחה');
    const before = await db.syncQueue.count();
    await addSupplierCategory('אחרי פתיחה מחדש');
    await wait(50);
    assertOk((await db.syncQueue.count()) > before, 'השמירה נכנסה לתור');
    const again = await ensureLiveSyncMiddlewareActive();
    assertEqual(again.reopened, false, 'כשהכל תקין — לא פותח שוב');
  });

  await testAsync('דגל «משיכה מהענן» לא נתקע כששתי פעולות חופפות (18.12: שמירות לא נשלחו)', async () => {
    await wait(100);
    await resetDatabase();
    installLiveSyncMiddleware();
    await initDB();
    // א׳ מתחילה, ב׳ מתחילה באמצע, א׳ מסתיימת ראשונה — פעם זה השאיר את הדגל דלוק לתמיד
    const a = withRemoteApplyForTest(() => wait(20));
    await wait(5);
    const b = withRemoteApplyForTest(() => wait(60));
    await a;
    assertEqual(isApplyingRemoteSync(), true, 'ב׳ עדיין רצה');
    await b;
    assertEqual(isApplyingRemoteSync(), false, 'אחרי ששתיהן הסתיימו — כבוי');
    const before = await db.syncQueue.count();
    await addSupplierCategory('אחרי חפיפה');
    await wait(50);
    assertOk((await db.syncQueue.count()) > before, 'שמירה רגילה נכנסת לתור');
  });

  await testAsync('תיקון קישורים אחרי משיכה — מקומי בלבד, כולל צילום הסנכרון, בלי לשלוח לענן (מגרסה 746)', async () => {
    await wait(100);
    await resetDatabase();
    installLiveSyncMiddleware();
    await initDB();
    const wrong = await db.recipes.add({ name: 'מילוי 746' });
    const right = await db.recipes.add({ name: 'בצק 746' });
    const product = await db.productionRuns.add({ date: '2026-12-20', batchNumber: '746-1', status: 'active' });
    const alloc = { id: 'x1', kg: 5, productRunId: 99999, productRunIdSid: 'sid-746-1', productBatchNumber: '746-1' };
    const source = await db.productionRuns.add({ date: '2026-12-20', batchNumber: 'P-746', processBatchCode: 'P-746', status: 'completed', processAllocations: [alloc] });
    const flow = await db.flows.add({ name: 'בצק 746', flowKind: 'process', recipeId: wrong, recipeName: 'בצק 746', updatedAt: '2026-12-01T00:00:00' });
    await wait(80);
    const stamp = '2026-12-20T10:00:00.000Z';
    await upsertMeta({ collection: 'productionRuns', localKey: product, syncId: 'sid-746-1', updatedAt: stamp });
    await upsertMeta({ collection: 'productionRuns', localKey: source, syncId: 'sid-746-2', updatedAt: stamp, base: { batchNumber: 'P-746', processAllocations: [alloc] } });
    const queued = JSON.stringify(await db.syncQueue.toArray());
    const write = (fn) => withRemoteApplyForTest(fn);
    assertEqual(await relinkLocalRefs({ write }), 2, 'תזרים + אצווה');
    const f = await db.flows.get(flow);
    assertEqual(`${f.recipeId}|${f.updatedAt}`, `${right}|2026-12-01T00:00:00`, 'המתכון הנכון, וזמן העדכון לא זז');
    assertEqual((await db.productionRuns.get(source)).processAllocations[0].productRunId, product);
    const meta = await getMetaByLocal('productionRuns', source);
    assertEqual(`${meta.base.processAllocations[0].productRunId}|${meta.updatedAt}`, `${product}|${stamp}`, 'גם צילום הסנכרון');
    await wait(80);
    assertEqual(JSON.stringify(await db.syncQueue.toArray()), queued, 'שום דבר לא נכנס לתור השליחה');
    assertEqual(await relinkLocalRefs({ write }), 0, 'פעם שנייה — אין מה לתקן');
    // ההשוואה מול הענן: שם עדיין המספר של המכשיר השני — זה לא «שינוי שנשאר במכשיר»
    const { diffLocalToCloud } = await import('../js/sync/leftovers.js?v=822');
    const relinkCloud = createCloudRowRelinker();
    const cloudFlow = { name: 'בצק 746', flowKind: 'process', recipeId: wrong, recipeName: 'בצק 746' };
    assertEqual(diffLocalToCloud(f, cloudFlow).join(), 'recipeId', 'בלי התיקון — אזעקת שווא');
    assertEqual(diffLocalToCloud(f, await relinkCloud('flows', cloudFlow)).join(), '', 'קישור שתוקן כאן — לא שינוי');
    assertEqual(diffLocalToCloud(f, await relinkCloud('flows', { ...cloudFlow, name: 'אחר' })).join(), 'name', 'שינוי אמיתי עדיין מדווח');
  });

  await testAsync('צפייה בלבד — שמירה אחרי לחיצה נחסמת ולא נכנסת לתור; משתמש רגיל שומר', async () => {
    await wait(100);
    await resetDatabase();
    installLiveSyncMiddleware();
    await initDB();
    const prevSession = localStorage.getItem('authSession');
    try {
      localStorage.setItem('authSession', JSON.stringify({ role: 'production', status: 'active', read_only: true }));
      const before = await db.syncQueue.count();
      window.dispatchEvent(new Event('pointerdown'));
      let blocked = null;
      try {
        await addSupplierCategory('צפייה בדיקה');
      } catch (err) {
        blocked = err;
      }
      assertOk(blocked && String(blocked.message).startsWith('👁'), 'השמירה נחסמה עם הודעת צפייה');
      assertEqual(await db.supplierCategories.where('name').equals('צפייה בדיקה').count(), 0, 'לא נשמר במכשיר');
      await wait(50);
      assertEqual(await db.syncQueue.count(), before, 'שום דבר לא נכנס לתור');

      localStorage.setItem('authSession', JSON.stringify({ role: 'manager', status: 'active', read_only: false }));
      window.dispatchEvent(new Event('pointerdown'));
      await addSupplierCategory('כותב בדיקה');
      assertEqual(await db.supplierCategories.where('name').equals('כותב בדיקה').count(), 1, 'משתמש רגיל שומר כרגיל');
    } finally {
      if (prevSession == null) localStorage.removeItem('authSession');
      else localStorage.setItem('authSession', prevSession);
    }
  });

  await testAsync('mergeSelectedRawMaterials — אותו ספק ואותו מק״ט נספג עם tombstone, השם במתכון נשאר', async () => {
    await wait(100);
    await resetDatabase();
    installLiveSyncMiddleware();
    await initDB();

    const catId = await addSupplierCategory('חומרי גלם בדיקה ספיגה');
    const supA = await addSupplier({ categoryId: catId, name: 'ספק יחיד' });
    const keepId = await addRawMaterial({
      supplierCategoryId: catId, name: 'חמאה', unit: 'ק"ג', unitPrice: 10, supplierId: supA, sku: 'BT-1',
    });
    const dupId = await addRawMaterial({
      supplierCategoryId: catId, name: 'חמאה 200', unit: 'ק"ג', unitPrice: 12, supplierId: supA, sku: 'BT-1',
    });
    const recCatId = await addRecipeCategory('מתכוני ספיגה');
    const recipeId = await addRecipe({ categoryId: recCatId, name: 'עוגה' });
    await addRecipeIngredient(recipeId, { name: 'חמאה 200', quantity: 100, unitKind: 'g' });
    await upsertMeta({
      collection: 'rawMaterials',
      localKey: String(dupId),
      syncId: 'test-sync-id-dup-sku',
      updatedAt: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
    });

    const result = await mergeSelectedRawMaterials(keepId, [dupId]);
    await wait(50);
    assertOk(result?.absorbedIds?.includes(dupId), 'הכפילות נספגה');
    const left = await getRawMaterials(catId);
    assertEqual(left.length, 1, 'נשארה שורה אחת');
    const keepMat = await db.rawMaterials.get(keepId);
    assertOk(getMaterialSynonyms(keepMat).some((s) => normalizeMaterialKey(s) === normalizeMaterialKey('חמאה 200')));
    const ings = await db.recipeIngredients.where('recipeId').equals(recipeId).toArray();
    assertEqual(normalizeMaterialKey(ings[0].name), normalizeMaterialKey('חמאה 200'), 'שם המתכון נשאר');
    const byNameKey = buildMaterialsByNameKey(left);
    const matById = new Map(left.map((m) => [m.id, m]));
    const { mat } = resolveRecipeIngredientMaterial(ings[0], { matById, byNameKey });
    assertEqual(mat.id, keepId, 'המתכון מוצא את היעד דרך המילה הנרדפת');
    const meta = await getMetaByLocal('rawMaterials', dupId);
    assertOk(meta && meta.deletedAt, 'השורה שנמחקה סומנה לענן');
    const pendingDelete = await db.syncQueue
      .where('collection').equals('rawMaterials')
      .filter((op) => op.type === 'delete' && String(op.localKey) === String(dupId))
      .first();
    assertOk(pendingDelete, 'נרשמה מחיקה לסנכרון');
  });

  await testAsync('absorbMaterialsIntoDefault — מוציא מהמחסן לתוך ברירת המחדל בלי להחליף את המחיר', async () => {
    await wait(100);
    await resetDatabase();
    installLiveSyncMiddleware();
    await initDB();

    const catId = await addSupplierCategory('קיפול AI');
    const supA = await addSupplier({ categoryId: catId, name: 'ספק ברירת מחדל' });
    const supB = await addSupplier({ categoryId: catId, name: 'ספק אחר' });
    const keepId = await addRawMaterial({
      supplierCategoryId: catId, name: 'תפוח', unit: 'ק"ג', unitPrice: 10,
      supplierId: supA, sku: 'AP-1', packageWeightGrams: 1000, processedPricePerKg: 18,
    });
    const otherId = await addRawMaterial({
      supplierCategoryId: catId, name: 'תפוח עץ', unit: 'ק"ג', unitPrice: 30,
      supplierId: supB, sku: 'AP-9', packageWeightGrams: 5000,
    });
    const recCatId = await addRecipeCategory('מתכוני קיפול');
    const recipeId = await addRecipe({ categoryId: recCatId, name: 'עוגת תפוח' });
    await addRecipeIngredient(recipeId, { name: 'תפוח עץ', quantity: 200, unitKind: 'g' });
    await upsertMeta({
      collection: 'rawMaterials',
      localKey: String(otherId),
      syncId: 'test-sync-fold-other',
      updatedAt: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
    });

    await absorbMaterialsIntoDefault(keepId, [otherId]);
    await wait(50);

    const left = await getRawMaterials(catId);
    assertEqual(left.length, 1, 'נשארה רק ברירת המחדל');
    const keep = await db.rawMaterials.get(keepId);
    assertEqual(keep.unitPrice, 10, 'מחיר ברירת המחדל לא הוחלף');
    assertEqual(Number(keep.supplierId), Number(supA), 'הספק של ברירת המחדל נשאר');
    assertEqual(keep.processedPricePerKg, 18, 'מחיר לאחר עיבוד נשאר');
    assertOk(getMaterialSynonyms(keep).some((s) => normalizeMaterialKey(s) === normalizeMaterialKey('תפוח עץ')));
    assertOk(getMaterialSkuLines(keep).some((line) => line.sku === 'AP-9'), 'המק״ט של השורה שהוסרה נשמר על ברירת המחדל');
    assertOk(keep.isRecipeDefault, 'הכוכב על ברירת המחדל');
    const ings = await db.recipeIngredients.where('recipeId').equals(recipeId).toArray();
    assertEqual(normalizeMaterialKey(ings[0].name), normalizeMaterialKey('תפוח עץ'), 'שם המתכון לא נדרס');
    const byNameKey = buildMaterialsByNameKey(left);
    const matById = new Map(left.map((m) => [m.id, m]));
    const { mat } = resolveRecipeIngredientMaterial(ings[0], { matById, byNameKey });
    assertEqual(mat.id, keepId, 'המתכון מוצא את ברירת המחדל');
    const meta = await getMetaByLocal('rawMaterials', otherId);
    assertOk(meta && meta.deletedAt, 'השורה שהוסרה מסומנת לענן');
  });

  await testAsync('getSimilarMaterialNameGroups — מקבץ שמות דומים, לא מציע לא-קשורים', async () => {
    await wait(100); // מוודא שתורי sync מהבדיקה הקודמת התרוקנו לפני שסוגרים/מוחקים את ה-DB
    await resetDatabase();
    installLiveSyncMiddleware();
    await initDB();

    const catId = await addSupplierCategory('חומרי גלם בדיקה 2');
    const sugarId = await addRawMaterial({ supplierCategoryId: catId, name: 'סוכר', unit: 'ק"ג', unitPrice: 5 });
    const sugarWhiteId = await addRawMaterial({
      supplierCategoryId: catId, name: 'סוכר לבן', unit: 'ק"ג', unitPrice: 6,
    });
    const sugarTypoId = await addRawMaterial({ supplierCategoryId: catId, name: 'סכר', unit: 'ק"ג', unitPrice: 0 });
    const powderedId = await addRawMaterial({ supplierCategoryId: catId, name: 'אבקת סוכר', unit: 'ק"ג', unitPrice: 8 });
    const flourId = await addRawMaterial({ supplierCategoryId: catId, name: 'קמח לבן', unit: 'ק"ג', unitPrice: 4 });
    await addRawMaterial({ supplierCategoryId: catId, name: 'שמרים', unit: 'ק"ג', unitPrice: 8 });

    const groups = await getSimilarMaterialNameGroups({ minGroupSize: 2 });
    const sugarGroup = groups.find((g) => g.materials.some((m) => m.id === sugarId));
    assertOk(sugarGroup, 'נמצאה קבוצה עם "סוכר"');
    const sugarGroupIds = new Set(sugarGroup.materials.map((m) => m.id));
    assertOk(!sugarGroupIds.has(sugarWhiteId), 'סוכר לבן לא נכנס אוטומטית — מילה נוספת');
    assertOk(!sugarGroupIds.has(powderedId), 'אבקת סוכר לא נכנסת לקבוצת הסוכר');
    assertOk(sugarGroupIds.has(sugarTypoId), 'סכר (טעות כתיב) נכנס לאותה קבוצה (Levenshtein)');
    assertOk(!sugarGroupIds.has(flourId), '"קמח לבן" לא נכנס לקבוצת הסוכר (לא דומה מספיק)');
    assertOk(sugarGroup.suggestedTargetId, 'יש הצעת יעד לקבוצה');

    const flourGroup = groups.find((g) => g.materials.some((m) => m.id === flourId));
    assertOk(!flourGroup, '"קמח לבן" לבד לא יוצר קבוצה (אין עוד שם דומה)');
  });

  await testAsync('getSimilarMaterialNameGroups — יעיל על כמות גדולה (bucket, לא O(n²) איטי)', async () => {
    await wait(100); // מוודא שתורי sync מהבדיקה הקודמת התרוקנו לפני שסוגרים/מוחקים את ה-DB
    await resetDatabase();
    installLiveSyncMiddleware();
    await initDB();

    const catId = await addSupplierCategory('חומרי גלם בדיקה 3');
    const bases = ['שוקולד', 'קמח', 'סוכר', 'חמאה', 'ביצים', 'שמרים', 'מלח', 'וניל', 'קקאו', 'דבש'];
    for (let i = 0; i < 300; i++) {
      const base = bases[i % bases.length];
      // eslint-disable-next-line no-await-in-loop
      await addRawMaterial({
        supplierCategoryId: catId, name: `${base} ${i}`, unit: 'ק"ג', unitPrice: 1,
      });
    }
    const start = Date.now();
    const groups = await getSimilarMaterialNameGroups({ minGroupSize: 2 });
    const elapsed = Date.now() - start;
    assertOk(groups.length >= bases.length, `קובץ לפי בסיס משותף: ${groups.length} קבוצות`);
    assertOk(elapsed < 5000, `זמן ריצה סביר על 300 פריטים: ${elapsed}ms`);
  });

  await testAsync('findRawMaterialsByName — מוצא כפילות שם חוצה קטגוריה/ספק (לאזהרה בהוספה)', async () => {
    await wait(100);
    await resetDatabase();
    installLiveSyncMiddleware();
    await initDB();

    const catA = await addSupplierCategory('חומרי גלם בדיקה 4');
    const catB = await addSupplierCategory('חומרי גלם בדיקה 5');
    const supA = await addSupplier({ categoryId: catA, name: 'ספק A בדיקה 2' });

    const first = await addRawMaterial({
      supplierCategoryId: catA, name: 'קמח לבן', unit: 'ק"ג', unitPrice: 4, supplierId: supA,
    });

    const noneYet = await findRawMaterialsByName('שמרים טריים');
    assertEqual(noneYet.length, 0, 'שם חדש לגמרי — אין כפילות');

    const exactMatch = await findRawMaterialsByName('קמח לבן');
    assertEqual(exactMatch.length, 1, 'נמצאה שורה קיימת באותו שם');
    assertEqual(exactMatch[0].id, first, 'זו אותה שורה שנוצרה');

    // אותו שם, קטגוריה אחרת (בדיוק התרחיש שיוצר כפילויות בין ספק/מכשירים) — עדיין נמצא
    const second = await addRawMaterial({
      supplierCategoryId: catB, name: 'קמח לבן', unit: 'ק"ג', unitPrice: 0,
    });
    const bothMatches = await findRawMaterialsByName('  קמח לבן  ');
    assertEqual(bothMatches.length, 2, 'התאמה גם עם רווחים מיותרים, גם מכל הקטגוריות');
    assertOk(bothMatches.some((m) => m.id === second), 'החומר השני מהקטגוריה השנייה מופיע');

    const excluded = await findRawMaterialsByName('קמח לבן', { excludeId: second });
    assertEqual(excluded.length, 1, 'excludeId מסנן את עצמו — לשימוש בזמן עריכה');
    assertEqual(excluded[0].id, first);
  });

  await testAsync('findLocalByFingerprint — משתמש שני יוצר קטגוריה זהה: לא כפילות (מחוץ לספקים)', async () => {
    await wait(100);
    await resetDatabase();
    installLiveSyncMiddleware();
    await initDB();

    // מכשיר A כבר יצר "עוגות" ומסונכרן (יש syncMeta עם syncId משלו).
    const catId = await addCategory('עוגות');
    await upsertMeta({
      collection: 'categories',
      localKey: String(catId),
      syncId: 'sync-id-device-a',
      updatedAt: new Date(Date.now() - 60_000).toISOString(),
    });
    await wait(50);

    // מכשיר B יצר את אותה קטגוריה באופן עצמאי (לפני שסונכרן) — לענן מגיעה שורה עם syncId אחר.
    const incoming = { name: 'עוגות', groupId: null };
    const match = await findLocalByFingerprint('categories', incoming, { syncId: 'sync-id-device-b' });

    assertOk(match, 'נמצאה התאמה מקומית לפי fingerprint גם כשהיא כבר משויכת ל-syncId אחר');
    assertEqual(match.id, catId, 'ההתאמה היא הקטגוריה הקיימת, לא שורה חדשה');
    assertOk(match.__cloudDuplicateOf, 'מסומן ככפילות ענן — הקורא צריך לעשות tombstone ולא ליצור שורה חדשה');

    const allCats = await db.categories.where('name').equals('עוגות').toArray();
    assertEqual(allCats.length, 1, 'עדיין קטגוריה אחת בלבד מקומית — לא נוצרה כפילות');
  });

  await testAsync('findLocalByFingerprint — תזרים אחרי שחזור לפי שם קטגוריה', async () => {
    await wait(100);
    await resetDatabase();
    installLiveSyncMiddleware();
    await initDB();
    const oldGroup = await addCategoryGroup('מאפים');
    const newGroup = await addCategoryGroup('מאפים');
    const oldCat = await db.categories.add({ name: 'שטרודל', groupId: oldGroup, sortOrder: 1 });
    const newCat = await db.categories.add({ name: 'שטרודל', groupId: newGroup, sortOrder: 2 });
    const localFlow = await db.flows.add({
      name: 'שטרודל תפוחים', categoryId: oldCat, categoryGroupId: null, sortOrder: 1,
    });
    await upsertMeta({
      collection: 'flows',
      localKey: String(localFlow),
      syncId: 'flow-old-iphone',
      updatedAt: new Date(Date.now() - 60_000).toISOString(),
    });
    const match = await findLocalByFingerprint('flows', {
      name: 'שטרודל תפוחים',
      categoryId: newCat,
      categoryGroupId: null,
    }, { syncId: 'flow-restored-mac' });
    assertOk(match, 'נמצא התזרים המקומי לפי שם הקטגוריה');
    assertEqual(Number(match.id), Number(localFlow));
    const other = await findLocalByFingerprint('flows', {
      name: 'ברירת מחדל',
      categoryId: newCat,
    }, { syncId: 'flow-other' });
    assertEqual(other, null, 'תזרים בשם אחר לא מתאחד בטעות');
  });

  await testAsync('findLocalByFingerprint — מחיר ממשתמש משני על חומר כפול מתמזג ל-survivor', async () => {
    await wait(100);
    await resetDatabase();
    installLiveSyncMiddleware();
    await initDB();

    const catId = await addSupplierCategory('חומרי גלם');
    const matId = await addRawMaterial({
      supplierCategoryId: catId,
      name: 'סוכר בדיקת סנכרון',
      unit: 'ק"ג',
      unitPrice: 0,
      packageWeightGrams: 1000,
    });
    await upsertMeta({
      collection: 'rawMaterials',
      localKey: String(matId),
      syncId: 'mat-sync-main',
      updatedAt: new Date(Date.now() - 60_000).toISOString(),
    });

    // משתמש משני יצר כפילות עם אותו שם והזין מחיר — מגיע עם syncId אחר.
    const incoming = {
      name: 'סוכר בדיקת סנכרון',
      supplierCategoryId: catId,
      supplierId: null,
      unitPrice: 12.5,
      packageWeightGrams: 1000,
      unit: 'ק"ג',
    };
    const match = await findLocalByFingerprint('rawMaterials', incoming, { syncId: 'mat-sync-secondary' });
    assertOk(match?.__cloudDuplicateOf, 'כפילות ענן מסומנת — לא יוצרים שורה שנייה');
    assertEqual(match.id, matId);

    // כמו applyRemoteRow: ממזגים מחיר ל-survivor
    const before = await db.rawMaterials.get(matId);
    assertEqual(Number(before.unitPrice) || 0, 0);
    if (!(Number(before.unitPrice) > 0) && Number(incoming.unitPrice) > 0) {
      await db.rawMaterials.update(matId, { unitPrice: incoming.unitPrice });
    }
    const after = await db.rawMaterials.get(matId);
    assertEqual(Number(after.unitPrice), 12.5, 'המחיר מהמשתמש המשני מופיע על החומר של הראשי');
    const all = await db.rawMaterials.where('name').equals('סוכר בדיקת סנכרון').toArray();
    assertEqual(all.length, 1, 'אין כפילות מקומית של החומר');
  });

  await testAsync('מדבקה — משקל יחידה נשמר גם במחיר ליחידה, ושעת ההדפסה נשמרת באצווה', async () => {
    await wait(100);
    await resetDatabase();
    installLiveSyncMiddleware();
    await initDB();
    const D = await import('../js/db.js?v=822');
    const id = await addProduct({ categoryId: await addCategory('שטרודל'), name: 'שטרודל תפוח 30', priceUnit: 'unit', unitPrice: 25 });
    await D.updateProduct(id, { priceUnit: 'unit', unitWeightKg: '0.9' });
    assertEqual((await D.db.products.get(id)).unitWeightKg, 0.9, 'נשמר');
    await D.updateProduct(id, { priceUnit: 'kg' });
    assertEqual((await D.db.products.get(id)).unitWeightKg, null, 'מחיר לק״ג — בלי משקל יחידה');

    const uses = [{ id: 'a', sourceCode: 'P-1', kg: 5 }];
    const runId = await D.db.productionRuns.add({ batchNumber: '2634703', date: '2026-12-13', status: 'active', processUseCopies: uses });
    await D.saveRunLabelInfo(runId, { printedAt: '2026-12-18T08:00:00', products: [{ name: 'א', allergens: 'מכיל: חלב' }] });
    await D.saveRunLabelInfo(runId, { printedAt: '2026-12-19T13:40:00', products: [{ name: 'ב' }] });
    const run = await D.db.productionRuns.get(runId);
    assertEqual(run.labelInfo.printedAt, '2026-12-19T13:40:00', 'ההדפסה האחרונה');
    assertEqual(run.labelInfo.products.map((p) => `${p.name}:${p.allergens}`).join('|'), 'א:מכיל: חלב|ב:', 'מדבקות קודמות נשמרות');
    assertEqual(JSON.stringify(run.processUseCopies), JSON.stringify(uses), 'השיוכים לא השתנו');
  });

  await testAsync(
    'computeWeeklyMaterialNeeds — מקפיץ לפי יחס יחידות/מנה, לא לפי כמות המנות ישירות',
    async () => {
      await wait(100);
      await resetDatabase();
      installLiveSyncMiddleware();
      await initDB();

      // מתכון: 1000 גרם קמח לעוגה אחת (משקל יחידת חלוקה 100 גרם) → 10 יחידות מוצר לאצווה.
      const prodCatId = await addCategory('עוגות בדיקה');
      const productId = await addProduct({ categoryId: prodCatId, name: 'עוגת שוקולד בדיקה' });
      const recCatId = await addRecipeCategory('מתכוני בדיקה שבועי');
      const recipeId = await addRecipe({
        categoryId: recCatId,
        name: 'עוגת שוקולד בדיקה',
        linkedProductId: productId,
        portionWeightGrams: 100,
      });
      await addRecipeIngredient(recipeId, { name: 'קמח בדיקה', quantity: 1000, unitKind: 'g' });

      // תוכנית: 25 ביום ראשון ו-15 בשלישי = 40 יחידות (= 4 אצוות, לא 40)
      const weekStart = '2026-08-09';
      const plan = (anchorDate, extra) => db.managerPlanItems.add({ planType: 'daily', anchorDate, dayOffset: 0, itemKind: 'product', productId, label: 'עוגת שוקולד בדיקה', done: false, ...extra });
      const sunday = await plan('2026-08-09', { quantity: 25 });
      await plan('2026-08-11', { quantity: 15 });
      await plan('2026-08-11', { quantity: null });
      await plan('2026-08-16', { quantity: 500 }); // שבוע הבא
      const need = async (today) => (await computeWeeklyMaterialNeeds(weekStart, { today })).allNeeds.find((n) => n.name === 'קמח בדיקה')?.totalQty;
      assertEqual(await need('2026-08-01'), 4, '4 אצוות × 1 ק״ג');
      assertEqual(await need('2026-08-11'), 1.5, 'באמצע השבוע — רק מהיום והלאה');
      await db.managerPlanItems.update(sunday, { done: true });
      assertEqual(await need('2026-08-09'), 1.5, 'מה שסומן כבוצע לא נספר');
      assertEqual((await getPlannedProduction(weekStart, '2026-08-15')).products.get(productId), 40, 'לדוח השבועי — כל מה שתוכנן');

      // מלאי: אותו חומר משני ספקים, אחד בק״ג ואחד בקרטונים
      const I = await import('../js/inventory-db.js?v=822');
      const flour = await db.rawMaterials.add({ name: 'קמח בדיקה', supplierId: 1, processedYieldPct: 50, unitPrice: 2, packageWeightGrams: 1000 });
      const flour2 = await db.rawMaterials.add({ name: 'קמח בדיקה', supplierId: 2 });
      await db.recipeIngredients.where('recipeId').equals(recipeId).modify({ rawMaterialId: flour });
      await db.inventoryBalances.bulkAdd([{ rawMaterialId: flour, qtyOnHand: 0.4, unit: 'ק"ג' }, { rawMaterialId: flour2, qtyOnHand: 600, unit: 'גרם' }]);
      const gaps = async () => (await I.computeWeeklyInventoryGaps(weekStart, { today: '2026-08-11' }));
      let row = (await gaps()).rows[0];
      assertEqual([row.needed, row.qtyOnHand, row.gap, row.unit].join('|'), '3|1|2|ק"ג', '1.5 נקי = 3 לפני ניקוי; 0.4 ק״ג + 600 גרם');
      await db.inventoryBalances.where('rawMaterialId').equals(flour2).modify({ unit: 'קרטונים', qtyOnHand: 2 });
      row = (await gaps()).rows[0];
      assertEqual(`${row.gap}|${row.stockNote}`, '2.6|במלאי גם 2 קרטונים', 'קרטונים לא נספרים כק״ג');
      // המסך עצמו נפתח ומציג את השורה (בגרסה 748 נתקע על «טוען מלאי»)
      const { renderInventory } = await import('../js/screens/inventory.js?v=822');
      const box = document.createElement('div');
      document.body.appendChild(box);
      try {
        box.dataset.invTab = 'gap';
        box.dataset.invGapWeek = weekStart;
        await renderInventory(box);
        assertOk(box.querySelector('.stock-table--gap')?.innerText.includes('קמח בדיקה'), 'טבלת «להזמין» מוצגת');
      } finally { box.remove(); }
      await db.rawMaterials.where('id').anyOf([flour, flour2]).modify({ isFree: true });
      assertEqual((await gaps()).allRows.length, 0, 'מים לא מזמינים');
    },
  );

  await testAsync(
    'computeProductionMaterialUsage — יום לפי מתכון, חודש מסכם ימים, פחת לא נספר',
    async () => {
      await wait(100);
      await resetDatabase();
      installLiveSyncMiddleware();
      await initDB();

      const prodCatId = await addCategory('עוגות שימוש');
      const productId = await addProduct({ categoryId: prodCatId, name: 'עוגת שימוש' });
      const recCatId = await addRecipeCategory('מתכוני שימוש');
      const recipeId = await addRecipe({
        categoryId: recCatId,
        name: 'עוגת שימוש',
        linkedProductId: productId,
        portionWeightGrams: 100,
      });
      await addRecipeIngredient(recipeId, { name: 'קמח שימוש', quantity: 1000, unitKind: 'g' });

      await addProductionEntry({ date: '2026-08-02', productId, quantity: 20 });
      await addProductionEntry({ date: '2026-08-15', productId, quantity: 20 });
      await addProductionEntry({ date: '2026-08-15', productId, quantity: 10, isWaste: true });

      const dayEntries = await db.productionEntries.where('date').equals('2026-08-02').toArray();
      const dayUsage = await computeProductionMaterialUsage(dayEntries);
      const dayFlour = dayUsage.items.find((n) => n.name === 'קמח שימוש');
      assertOk(dayFlour, 'נמצא קמח ביום');
      // 20 יחידות / 10 יחידות-לאצווה = 2 אצוות; 2 * 1000 גרם = 2 ק"ג
      assertEqual(dayFlour.totalQty, 2, 'קמח יומי: 2 ק"ג');
      assertEqual(dayFlour.unitKind, 'kg');

      const monthEntries = await db.productionEntries
        .where('date')
        .between('2026-08-01', '2026-08-31', true, true)
        .toArray();
      const monthUsage = await computeProductionMaterialUsage(monthEntries);
      const monthFlour = monthUsage.items.find((n) => n.name === 'קמח שימוש');
      assertOk(monthFlour, 'נמצא קמח בחודש');
      // 40 יחידות ייצור (בלי פחת) = 4 אצוות * 1000 גרם = 4 ק"ג
      assertEqual(monthFlour.totalQty, 4, 'קמח חודשי: 4 ק"ג מכל הימים, בלי פחת');
    },
  );

  await testAsync(
    'computeProductionMaterialUsage — הרכב באצווה מלאה לא מכפיל אצווה × יחידות',
    async () => {
      await wait(100);
      await resetDatabase();
      installLiveSyncMiddleware();
      await initDB();

      const prodCatId = await addCategory('עוגות הרכב');
      const productId = await addProduct({ categoryId: prodCatId, name: 'עוגת הרכב' });
      const recCatId = await addRecipeCategory('מתכוני הרכב');
      const recipeId = await addRecipe({
        categoryId: recCatId,
        name: 'עוגת הרכב',
        linkedProductId: productId,
        portionWeightGrams: 100,
      });
      await addRecipeIngredient(recipeId, { name: 'קמח הרכב', quantity: 1000, unitKind: 'g' });
      await addProductRecipeComponent({
        productId,
        recipeId,
        weightGrams: 1000,
      });

      await addProductionEntry({ date: '2026-09-07', productId, quantity: 20 });
      const dayEntries = await db.productionEntries.where('date').equals('2026-09-07').toArray();
      const dayUsage = await computeProductionMaterialUsage(dayEntries);
      const dayFlour = dayUsage.items.find((n) => n.name === 'קמח הרכב');
      assertOk(dayFlour, 'נמצא קמח');
      // 20 יחידות × 100 גרם = 2 ק"ג, לא 20 × 1000 גרם
      assertEqual(dayFlour.totalQty, 2, 'קמח יומי לפי יחידת חלוקה, לא אצווה מלאה');
    },
  );

  await testAsync(
    'computeProductionMaterialUsage — רישום בק"ג מקפיץ למתכון לפי משקל ולא לפי יחידות',
    async () => {
      await wait(100);
      await resetDatabase();
      installLiveSyncMiddleware();
      await initDB();

      const prodCatId = await addCategory('בצקים בקילו');
      const productId = await addProduct({
        categoryId: prodCatId,
        name: 'בצק פריך',
        priceUnit: 'kg',
      });
      const recCatId = await addRecipeCategory('מתכוני בצק');
      const recipeId = await addRecipe({
        categoryId: recCatId,
        name: 'בצק פריך',
        linkedProductId: productId,
      });
      await addRecipeIngredient(recipeId, { name: 'קמח בצק', quantity: 5, unitKind: 'kg' });

      await addProductionEntry({ date: '2026-09-07', productId, quantity: 2 });
      const dayEntries = await db.productionEntries.where('date').equals('2026-09-07').toArray();
      const dayUsage = await computeProductionMaterialUsage(dayEntries);
      const dayFlour = dayUsage.items.find((n) => n.name === 'קמח בצק');
      assertOk(dayFlour, 'נמצא קמח');
      // 2 ק"ג ייצור מתוך אצווה 5 ק"ג → 2 ק"ג קמח, לא 10
      assertEqual(dayFlour.totalQty, 2, 'קמח לפי משקל הייצור בק"ג');
    },
  );

  await testAsync(
    'computeProductionMaterialUsage — בלי יחידת חלוקה לא מכפיל אצווה במספר מוצרים',
    async () => {
      await wait(100);
      await resetDatabase();
      installLiveSyncMiddleware();
      await initDB();

      const prodCatId = await addCategory('עוגות בלי חלוקה');
      const productId = await addProduct({ categoryId: prodCatId, name: 'עוגה בלי חלוקה' });
      const recCatId = await addRecipeCategory('מתכונים בלי חלוקה');
      const recipeId = await addRecipe({
        categoryId: recCatId,
        name: 'עוגה בלי חלוקה',
        linkedProductId: productId,
      });
      await addRecipeIngredient(recipeId, { name: 'קמח בלי חלוקה', quantity: 1000, unitKind: 'g' });

      await addProductionEntry({ date: '2026-09-07', productId, quantity: 20 });
      const dayEntries = await db.productionEntries.where('date').equals('2026-09-07').toArray();
      const dayUsage = await computeProductionMaterialUsage(dayEntries);
      assertEqual(dayUsage.items.length, 0, 'אין שימוש מנופח בלי יחידת חלוקה');
      assertEqual(dayUsage.skippedProducts.length, 1, 'המוצר מסומן כלא ניתן לחשב');
    },
  );

  await testAsync(
    'computePortionMaterialUsage — כמות מנות × כמויות המתכון',
    async () => {
      await wait(100);
      await resetDatabase();
      installLiveSyncMiddleware();
      await initDB();

      const recCatId = await addRecipeCategory('מתכוני מנות בית');
      const recipeId = await addRecipe({
        categoryId: recCatId,
        name: 'בצק מנות',
      });
      await addRecipeIngredient(recipeId, { name: 'קמח מנות', quantity: 10, unitKind: 'kg' });
      await addRecipeIngredient(recipeId, { name: 'מים מנות', quantity: 6, unitKind: 'l' });

      const usage = await computePortionMaterialUsage([
        { name: 'בצק מנות', count: 2.5, sourceRecipeId: recipeId },
      ]);
      const flour = usage.items.find((n) => n.name === 'קמח מנות');
      const water = usage.items.find((n) => n.name === 'מים מנות');
      assertOk(flour, 'נמצא קמח');
      assertOk(water, 'נמצאו מים');
      assertEqual(flour.totalQty, 25, '2.5 מנות × 10 ק"ג קמח');
      assertEqual(water.totalQty, 15, '2.5 מנות × 6 ליטר מים');
      assertEqual(water.unitKind, 'l');
    },
  );

  await testAsync(
    'computeHomeMaterialUsage — רק מנות בתאריך, לא רשומות מיום אחר',
    async () => {
      await wait(100);
      await resetDatabase();
      installLiveSyncMiddleware();
      await initDB();

      const recCatId = await addRecipeCategory('מתכוני סינון תאריך');
      const recipeId = await addRecipe({
        categoryId: recCatId,
        name: 'קרם סינון',
      });
      await addRecipeIngredient(recipeId, { name: 'סוכר סינון', quantity: 4, unitKind: 'kg' });

      const runId = await db.productionRuns.add({
        date: '2026-09-06',
        status: 'completed',
        runPortionLogs: [{
          id: 1,
          name: 'קרם אתמול',
          count: 1,
          date: '2026-09-06',
          sourceRecipeId: recipeId,
        }],
      });
      await db.runStepStates.add({
        runId,
        stepIndex: 0,
        tracksPortions: true,
        portionCount: 3,
        portionBatches: [{
          name: 'קרם היום',
          count: 3,
          date: '2026-09-07',
          sourceRecipeId: recipeId,
        }],
      });

      const dayRecords = await collectPortionRecordsInRange('2026-09-07', '2026-09-07');
      assertEqual(dayRecords.length, 1, 'רק מנת היום');
      assertEqual(dayRecords[0].count, 3);

      const dayUsage = await computeHomeMaterialUsage({ from: '2026-09-07', to: '2026-09-07' });
      const sugar = dayUsage.items.find((n) => n.name === 'סוכר סינון');
      assertOk(sugar, 'נמצא סוכר');
      assertEqual(sugar.totalQty, 12, '3 מנות × 4 ק"ג, בלי מנת אתמול');
    },
  );

  
  await testAsync('repairOrphanSupplierCategoryLinks — ספק יתום חוזר לחומ״ג', async () => {
    await wait(100);
    await resetDatabase();
    installLiveSyncMiddleware();
    await initDB();

    const rawId = await addSupplierCategory('חומרי גלם');
    const ghostId = await addSupplierCategory('חומרי גלם יבשים');
    const supId = await addSupplier({ categoryId: ghostId, name: 'ספק יתום בדיקה' });
    // מדמים מחיקת הקטגוריה בלי retarget (כמו tombstone מהענן)
    await db.supplierCategories.delete(ghostId);

    const before = await db.suppliers.get(supId);
    assertOk(!await db.supplierCategories.get(Number(before.categoryId)), 'הקטגוריה נמחקה — הספק יתום');

    const fixed = await repairOrphanSupplierCategoryLinks();
    assertOk(fixed >= 1, 'תוקן לפחות ספק אחד');
    const after = await db.suppliers.get(supId);
    assertEqual(Number(after.categoryId), Number(rawId), 'הספק שויך חזרה לחומרי גלם');
  });

  await testAsync('repairOrphanSupplierCategoryLinks — מוציא חומ״ג ששויכו בטעות לאריזות', async () => {
    await wait(100);
    await resetDatabase();
    installLiveSyncMiddleware();
    await initDB();

    const rawId = await addSupplierCategory('חומרי גלם');
    const packId = await addSupplierCategory('אריזות', { isPackaging: true });
    const cleanId = await addSupplierCategory('חומרי ניקיון', { isCleaning: true });

    const flourSup = await addSupplier({ categoryId: packId, name: 'ספק קמח שגוי' });
    const boxSup = await addSupplier({ categoryId: packId, name: 'ספק אריזות' });
    const soapSup = await addSupplier({ categoryId: packId, name: 'ספק ניקיון שגוי' });

    const flourId = await addRawMaterial({
      supplierCategoryId: packId, supplierId: flourSup, name: 'קמח תופח', unit: 'ק"ג', unitPrice: 5,
    });
    const boxId = await addRawMaterial({
      supplierCategoryId: packId, supplierId: boxSup, name: 'קופסת קרטון', unit: 'יח׳', unitPrice: 2,
      packagingKind: 'carton', packUnitsCount: 1,
    });
    const soapId = await addRawMaterial({
      supplierCategoryId: packId, supplierId: soapSup, name: 'סבון כלים', unit: 'יח׳', unitPrice: 8,
    });

    const fixed = await repairOrphanSupplierCategoryLinks();
    assertOk(fixed >= 1, 'תוקנו שיוכים שגויים');

    assertEqual(Number((await db.rawMaterials.get(flourId)).supplierCategoryId), Number(rawId), 'קמח → חומ״ג');
    assertEqual(Number((await db.rawMaterials.get(boxId)).supplierCategoryId), Number(packId), 'קרטון נשאר באריזות');
    assertEqual(Number((await db.rawMaterials.get(soapId)).supplierCategoryId), Number(cleanId), 'סבון → ניקיון');

    assertEqual(Number((await db.suppliers.get(flourSup)).categoryId), Number(rawId), 'ספק קמח → חומ״ג');
    assertEqual(Number((await db.suppliers.get(boxSup)).categoryId), Number(packId), 'ספק אריזות נשאר');
    assertEqual(Number((await db.suppliers.get(soapSup)).categoryId), Number(cleanId), 'ספק ניקיון → ניקיון');
  });

  await testAsync('addRawMaterial — מק״ט / הערות / MOQ נשמרים ומסונכרנים ל-payload', async () => {
    await wait(100);
    await resetDatabase();
    installLiveSyncMiddleware();
    await initDB();

    const catId = await addSupplierCategory('חומרי גלם');
    const supId = await addSupplier({ categoryId: catId, name: 'ספק מק״ט' });
    const matId = await addRawMaterial({
      supplierCategoryId: catId,
      supplierId: supId,
      name: 'חמאה בדיקת מקט',
      unit: 'ק"ג',
      unitPrice: 28,
      packageWeightGrams: 1000,
      sku: 'BUT-1KG',
      notes: 'שמור בקירור',
      minOrderQty: 4,
    });
    const mat = await db.rawMaterials.get(matId);
    assertEqual(mat.sku, 'BUT-1KG');
    assertEqual(mat.notes, 'שמור בקירור');
    assertEqual(mat.minOrderQty, 4);
    assertEqual(Number(mat.supplierId), Number(supId));

    await wait(50);
    const queue = await db.syncQueue.toArray();
    const matPush = queue.find((q) => q.collection === 'rawMaterials' && String(q.localKey) === String(matId));
    assertOk(matPush, 'נוסף ל-syncQueue');
  });

  await testAsync('addRawMaterial — ברקודים מרובים + פעיל כברירת מחדל', async () => {
    await wait(100);
    await resetDatabase();
    await initDB();
    const catId = await addSupplierCategory('חומרי גלם');
    const matId = await addRawMaterial({
      supplierCategoryId: catId,
      name: 'סוכר ברקודים',
      unit: 'ק"ג',
      unitPrice: 5,
      barcodes: ['111111', '222222'],
    });
    const mat = await db.rawMaterials.get(matId);
    assertEqual(mat.active, true);
    assertEqual(mat.barcode, '111111');
    assertEqual(getMaterialBarcodes(mat).join(','), '111111,222222');
    const hit = await findRawMaterialsByBarcode('222222');
    assertEqual(hit.length, 1);
    assertEqual(hit[0].id, matId);
    await updateRawMaterial(matId, { active: false });
    assertEqual((await db.rawMaterials.get(matId)).active, false);
  });

  await testAsync('coerceSupplierNumericFks + browse — חומר עם supplierId מחרוזת מופיע תחת הספק', async () => {
    await wait(100);
    await resetDatabase();
    installLiveSyncMiddleware();
    await initDB();

    const catId = await addSupplierCategory('חומרי גלם');
    const supId = await addSupplier({ categoryId: catId, name: 'ספק מחרוזת' });
    const matId = await addRawMaterial({
      supplierCategoryId: catId,
      supplierId: supId,
      name: 'קמח מחרוזת',
      unit: 'ק"ג',
      unitPrice: 4,
    });
    await db.rawMaterials.update(matId, { supplierId: String(supId), supplierCategoryId: String(catId) });
    await db.suppliers.update(supId, { categoryId: String(catId) });

    const before = await getSuppliersBrowseLayout();
    const catBefore = before.categories.find((c) => Number(c.id) === Number(catId));
    const supBefore = catBefore?.suppliers.find((s) => Number(s.id) === Number(supId));
    assertOk(supBefore, 'הספק מופיע בצפייה גם עם categoryId מחרוזת');
    assertOk(
      (supBefore.materials || []).some((m) => Number(m.id) === Number(matId)),
      'החומר משויך לספק גם כש-supplierId מחרוזת',
    );

    const coerced = await coerceSupplierNumericFks();
    assertOk(coerced >= 1, 'תוקנו FKs מחרוזת');
    const mat = await db.rawMaterials.get(matId);
    assertEqual(typeof mat.supplierId, 'number');
    const sup = await db.suppliers.get(supId);
    assertEqual(typeof sup.categoryId, 'number');
    const listed = await getSuppliers(catId);
    assertEqual(listed.length, 1);
  });

  await testAsync('reconcileRawMaterialPricesFromHistory — unitPrice מיושר להיסטוריה', async () => {
    await wait(100);
    await resetDatabase();
    installLiveSyncMiddleware();
    await initDB();

    const catId = await addSupplierCategory('חומרי גלם');
    const matId = await addRawMaterial({
      supplierCategoryId: catId,
      name: 'סוכר היסטוריה',
      unit: 'ק"ג',
      unitPrice: 5,
    });
    await db.rawMaterials.update(matId, { unitPrice: 5 });
    await db.rawMaterialPriceHistory.add({
      rawMaterialId: matId,
      price: 9.5,
      effectiveDate: '2099-12-31',
      createdAt: new Date().toISOString(),
    });
    const n = await reconcileRawMaterialPricesFromHistory();
    assertOk(n >= 1, 'תוקן מחיר');
    const after = await db.rawMaterials.get(matId);
    assertEqual(Number(after.unitPrice), 9.5);
  });

  await testAsync('getSuppliersBrowseLayout — חומר בלי ספק מופיע תחת «ללא ספק»', async () => {
    await wait(100);
    await resetDatabase();
    installLiveSyncMiddleware();
    await initDB();

    const catId = await addSupplierCategory('חומרי גלם');
    await addSupplier({ categoryId: catId, name: 'ספק רגיל' });
    const matId = await addRawMaterial({
      supplierCategoryId: catId,
      name: 'בלי ספק',
      unit: 'ק"ג',
      unitPrice: 2,
    });
    const layout = await getSuppliersBrowseLayout();
    const cat = layout.categories.find((c) => Number(c.id) === Number(catId));
    const unassigned = cat?.suppliers.find((s) => s.isUnassigned);
    assertOk(unassigned, 'יש בלוק ללא ספק');
    assertOk(
      (unassigned.materials || []).some((m) => Number(m.id) === Number(matId)),
      'החומר מופיע תחת ללא ספק',
    );
  });

  await testAsync('getSuppliersBrowseLayout — ספק חומ״ג עם אריזה מופיע גם באריזות', async () => {
    await wait(100);
    await resetDatabase();
    installLiveSyncMiddleware();
    await initDB();

    const rawId = await addSupplierCategory('חומרי גלם');
    const packId = await addSupplierCategory('אריזות', { isPackaging: true });
    const cleanId = await addSupplierCategory('חומרי ניקיון', { isCleaning: true });
    const supId = await addSupplier({ categoryId: rawId, name: 'אביב שוקולד' });
    const butterId = await addRawMaterial({
      supplierCategoryId: rawId,
      supplierId: supId,
      name: 'חמאה',
      unit: 'ק"ג',
      unitPrice: 340,
      packageWeightGrams: 10000,
    });
    const boxId = await addRawMaterial({
      supplierCategoryId: packId,
      supplierId: supId,
      name: 'קופסת קרטון',
      unit: 'יח\'',
      unitPrice: 5,
      packagingKind: 'carton',
    });
    const soapId = await addRawMaterial({
      supplierCategoryId: cleanId,
      supplierId: supId,
      name: 'סבון',
      unit: 'יח\'',
      unitPrice: 12,
    });

    const layout = await getSuppliersBrowseLayout();
    const raw = layout.categories.find((c) => Number(c.id) === Number(rawId));
    const pack = layout.categories.find((c) => Number(c.id) === Number(packId));
    const clean = layout.categories.find((c) => Number(c.id) === Number(cleanId));
    const inRaw = raw?.suppliers.find((s) => Number(s.id) === Number(supId));
    const inPack = pack?.suppliers.find((s) => Number(s.id) === Number(supId));
    const inClean = clean?.suppliers.find((s) => Number(s.id) === Number(supId));
    assertOk(inRaw, 'מופיע בחומרי גלם');
    assertOk(inPack, 'מופיע גם באריזות');
    assertOk(inClean, 'מופיע גם בניקיון');
    assertEqual(inPack.crossCategory, true);
    assertEqual(inClean.crossCategory, true);
    assertOk(inRaw.materials.some((m) => Number(m.id) === Number(butterId)));
    assertOk(!inRaw.materials.some((m) => Number(m.id) === Number(boxId)));
    assertOk(inPack.materials.some((m) => Number(m.id) === Number(boxId)));
    assertOk(!inPack.materials.some((m) => Number(m.id) === Number(butterId)));
    assertOk(inClean.materials.some((m) => Number(m.id) === Number(soapId)));
  });

  await testAsync('getSuppliersBrowseLayout — קטגוריות UUID נשארות חומ״ג / אריזות / ניקיון', async () => {
    await wait(100);
    await resetDatabase();
    installLiveSyncMiddleware();
    await initDB();

    const rawId = '29e3d28b-0cf8-4a47-9bd4-77a478a0a783';
    const packId = '78122065-1d0b-47e7-83de-3732ddb23b7c';
    const cleanId = '995e159b-676c-40c7-8785-7a1e95b15692';
    await db.supplierCategories.clear();
    await db.supplierCategories.bulkPut([
      { id: rawId, name: 'חומרי גלם', sortOrder: 1, isPackaging: false, isCleaning: false },
      { id: packId, name: 'אריזות', sortOrder: 2, isPackaging: true, isCleaning: false },
      { id: cleanId, name: 'חומרי ניקיון', sortOrder: 3, isPackaging: false, isCleaning: true },
    ]);
    await db.suppliers.clear();
    await db.suppliers.bulkPut([
      { id: 's-raw', categoryId: rawId, name: 'פוליבה', sortOrder: 1 },
      { id: 's-pack', categoryId: packId, name: 'פלסטווק', sortOrder: 1 },
      { id: 's-clean', categoryId: cleanId, name: 'מ.ר כלים', sortOrder: 1 },
    ]);
    await db.rawMaterials.clear();
    await db.rawMaterials.bulkPut([
      {
        id: 'm-raw', supplierCategoryId: rawId, supplierId: 's-raw',
        name: 'קמח תופח', unit: 'ק"ג', unitPrice: 4, active: true,
      },
      {
        id: 'm-pack', supplierCategoryId: packId, supplierId: 's-pack',
        name: 'קופסת קרטון', unit: 'יח׳', unitPrice: 2, packagingKind: 'carton', active: true,
      },
      {
        id: 'm-clean', supplierCategoryId: cleanId, supplierId: 's-clean',
        name: 'סבון כלים', unit: 'יח׳', unitPrice: 8, active: true,
      },
    ]);

    const layout = await getSuppliersBrowseLayout();
    const byName = Object.fromEntries((layout.categories || []).map((c) => [c.name, c]));
    assertEqual(byName['חומרי גלם']?.suppliers?.[0]?.name, 'פוליבה');
    assertEqual(byName['אריזות']?.suppliers?.[0]?.name, 'פלסטווק');
    assertEqual(byName['חומרי ניקיון']?.suppliers?.[0]?.name, 'מ.ר כלים');
    assertOk(
      !(layout.categories || []).some((c) => c.id === 'orphan' || c.name === 'ללא קטגוריה'),
      'לא נשפך לללא קטגוריה',
    );

    const fixed = await repairOrphanSupplierCategoryLinks();
    assertEqual(fixed, 0, 'שיוך UUID תקין לא מתוקן מחדש');
    assertEqual(String((await db.suppliers.get('s-pack')).categoryId), packId);
    assertEqual(String((await db.rawMaterials.get('m-clean')).supplierCategoryId), cleanId);
  });

  await testAsync('עוגת דבש — כפילות בגרסה 2 מתפצלת חזרה לגרסה 1', async () => {
    await wait(100);
    await resetDatabase();
    installLiveSyncMiddleware();
    await initDB();

    const recCatId = await addRecipeCategory('מתכוני דבש בדיקה');
    const recipeId = await addRecipe({ categoryId: recCatId, name: 'עוגת דבש' });
    await addRecipeIngredient(recipeId, { name: 'קמח', quantity: 12, unitKind: 'kg' });
    await addRecipeIngredient(recipeId, { name: 'סוכר', quantity: 7.5, unitKind: 'kg' });
    await addRecipeIngredient(recipeId, { name: 'דבש טבעי', quantity: 500, unitKind: 'g' });

    const v1 = await getRecipe(recipeId);
    assertEqual((v1.ingredients || []).length, 3, 'גרסה 1: 3 חומרים');
    const v2id = await addRecipeVersion(recipeId, {
      name: 'גרסה 2',
      copyFromVersionId: v1.activeVersionId,
    });
    const versions = await listRecipeVersions(recipeId);
    assertEqual(versions.length, 2);

    // מדמה את הבאג: כל חומרי גרסה 1 עברו לגרסה 2 — שם הכל כפול, גרסה 1 ריקה
    const allIngs = await db.recipeIngredients.where('recipeId').equals(recipeId).toArray();
    for (const ing of allIngs) {
      await db.recipeIngredients.update(ing.id, { recipeVersionId: v2id });
    }

    const brokenV2 = await getRecipe(recipeId, { versionId: v2id, useDefaultVersion: false });
    // getRecipe מפעיל תיקון אוטומטי — אחרי המעבר המדומה הפתיחה עצמה אמורה לפצל
    const repairedV1 = await getRecipe(recipeId, { versionId: versions[0].id, useDefaultVersion: false });
    const repairedV2 = await getRecipe(recipeId, { versionId: v2id, useDefaultVersion: false });
    assertEqual((repairedV1.ingredients || []).length, 3, 'גרסה 1 חזרה ל-3 חומרים');
    assertEqual((repairedV2.ingredients || []).length, 3, 'גרסה 2 נשארת עם 3 חומרים');
    const names1 = repairedV1.ingredients.map((i) => i.name).sort().join(',');
    const names2 = repairedV2.ingredients.map((i) => i.name).sort().join(',');
    assertEqual(names1, names2);
    assertOk(brokenV2, 'גרסה 2 קיימת אחרי התיקון');

    const again = await repairSplitDoubledRecipeVersionIngredients();
    assertEqual(again.moves, 0, 'תיקון חוזר לא מזיז שוב');
    assertEqual(again.deletes, 0, 'תיקון חוזר לא מוחק שוב');
  });

  await testAsync('עוגת דבש — גרסה 2 כפולה כשגרסה 1 עדיין מלאה מנקה כפילות', async () => {
    await wait(100);
    await resetDatabase();
    installLiveSyncMiddleware();
    await initDB();

    const recCatId = await addRecipeCategory('מתכוני דבש בדיקה 2');
    const recipeId = await addRecipe({ categoryId: recCatId, name: 'עוגת דבש' });
    await addRecipeIngredient(recipeId, { name: 'קמח', quantity: 12, unitKind: 'kg' });
    await addRecipeIngredient(recipeId, { name: 'סוכר', quantity: 7.5, unitKind: 'kg' });

    const v1 = await getRecipe(recipeId);
    const v2id = await addRecipeVersion(recipeId, {
      name: 'גרסה 2',
      copyFromVersionId: v1.activeVersionId,
    });
    // מדמה העתקה כפולה לגרסה 2 בזמן שגרסה 1 נשארה מלאה
    const v2ings = (await db.recipeIngredients.where('recipeId').equals(recipeId).toArray())
      .filter((i) => Number(i.recipeVersionId) === Number(v2id));
    for (const ing of v2ings) {
      await db.recipeIngredients.add({
        recipeId,
        recipeVersionId: v2id,
        name: ing.name,
        quantity: ing.quantity,
        unit: ing.unit,
        unitKind: ing.unitKind,
        sortOrder: (ing.sortOrder || 0) + 10,
        priceSource: 'max',
      });
    }

    const repairedV2 = await getRecipe(recipeId, { versionId: v2id, useDefaultVersion: false });
    const repairedV1 = await getRecipe(recipeId, { versionId: v1.activeVersionId, useDefaultVersion: false });
    assertEqual((repairedV1.ingredients || []).length, 2, 'גרסה 1 נשארת עם 2 חומרים');
    assertEqual((repairedV2.ingredients || []).length, 2, 'גרסה 2 ירדה מ-4 ל-2 חומרים');
    assertEqual(
      repairedV2.ingredients.map((i) => i.name).sort().join(','),
      ['קמח', 'סוכר'].sort().join(','),
    );
  });

  await testAsync('setRawMaterialPrice — עדכון נשמר בהיסטוריה של אותו ספק בלבד', async () => {
    await wait(100);
    await resetDatabase();
    installLiveSyncMiddleware();
    await initDB();

    const catId = await addSupplierCategory('חומרי גלם');
    const supA = await addSupplier({ categoryId: catId, name: 'ספק א' });
    const supB = await addSupplier({ categoryId: catId, name: 'ספק ב' });
    const pkgGrams = packageWeightGramsFromKg(1);
    const matA = await addRawMaterial({
      supplierCategoryId: catId,
      supplierId: supA,
      name: 'קמח לחם',
      unit: 'ק"ג',
      unitPrice: 4,
      packageWeightGrams: pkgGrams,
    });
    const matB = await addRawMaterial({
      supplierCategoryId: catId,
      supplierId: supB,
      name: 'קמח לחם',
      unit: 'ק"ג',
      unitPrice: 5,
      packageWeightGrams: pkgGrams,
    });

    const siblings = await getMaterialsWithSameName(matA);
    assertEqual(siblings.length, 2, 'שני ספקים לאותו חומר');

    const today = new Date().toISOString().slice(0, 10);
    await setRawMaterialPrice(matA, 6.5, today);
    const histA = await getPriceHistory(matA);
    const histB = await getPriceHistory(matB);
    assertOk(histA.some((h) => Number(h.price) === 6.5), 'מחיר חדש בהיסטוריה של ספק א');
    assertEqual(histB.some((h) => Number(h.price) === 6.5), false, 'ספק ב לא קיבל את העדכון');

    const afterA = await db.rawMaterials.get(matA);
    assertEqual(Number(afterA.unitPrice), 6.5);
    const afterB = await db.rawMaterials.get(matB);
    assertEqual(Number(afterB.unitPrice), 5);

    const combined = await getCombinedPriceHistory(matA);
    assertOk(combined.some((h) => h.supplierName === 'ספק א' && Number(h.price) === 6.5));
    assertOk(combined.some((h) => h.supplierName === 'ספק ב'));
    assertEqual(computePricePerKg(6.5, pkgGrams), 6.5);

    await setRawMaterialRecipeDefault(matB, true);
    const aAfterDefault = await db.rawMaterials.get(matA);
    const bAfterDefault = await db.rawMaterials.get(matB);
    assertEqual(!!aAfterDefault.isRecipeDefault, false);
    assertEqual(!!bAfterDefault.isRecipeDefault, true);

    await deleteRawMaterial(matA);
    const left = await getMaterialsWithSameName(matB);
    assertEqual(left.length, 1);
    assertEqual(Number(left[0].id), Number(matB));
  });

  await testAsync('assignMaterialToSupplier — מוסיף ספק שני עם מחיר להיסטוריה', async () => {
    await wait(100);
    await resetDatabase();
    installLiveSyncMiddleware();
    await initDB();

    const catId = await addSupplierCategory('חומרי גלם');
    const supA = await addSupplier({ categoryId: catId, name: 'ספק א' });
    const supB = await addSupplier({ categoryId: catId, name: 'ספק ב' });
    const pkgGrams = packageWeightGramsFromKg(1);
    const matA = await addRawMaterial({
      supplierCategoryId: catId,
      supplierId: supA,
      name: 'סוכר לבן',
      unit: 'ק"ג',
      unitPrice: 4,
      packageWeightGrams: pkgGrams,
    });

    const idB = await assignMaterialToSupplier({
      name: 'סוכר לבן',
      supplierCategoryId: catId,
      supplierId: supB,
      unitPrice: 7.25,
      packageWeightGrams: pkgGrams,
      unit: 'ק"ג',
    });
    assertOk(idB, 'נוצרה הצעה לספק ב');
    assertEqual(Number(idB) === Number(matA), false, 'הצעה נפרדת');

    const siblings = await getMaterialsWithSameName(matA);
    assertEqual(siblings.length, 2, 'שני ספקים לאותו חומר');
    const found = await findRawMaterialBySupplierAndName(supB, 'סוכר לבן');
    assertEqual(Number(found?.id), Number(idB));

    const histB = await getPriceHistory(idB);
    assertOk(histB.some((h) => Number(h.price) === 7.25), 'מחיר חדש בהיסטוריה של ספק ב');
    const histA = await getPriceHistory(matA);
    assertEqual(histA.some((h) => Number(h.price) === 7.25), false, 'ספק א לא קיבל את המחיר החדש');

    const combined = await getCombinedPriceHistory(matA);
    assertOk(combined.some((h) => h.supplierName === 'ספק ב' && Number(h.price) === 7.25));
  });

  await testAsync('ימי התראה לאצווה פתוחה — נשמרים בהגדרות', async () => {
    await wait(100);
    await resetDatabase();
    await initDB();
    const D = await import('../js/db.js?v=822');
    let d = await D.getStaleAlertDays();
    assertEqual(`${d.productDays}/${d.processDays}`, '6/2', 'ברירת מחדל');
    await D.setRunSettings({ staleProductDays: 5, staleProcessDays: 6 });
    d = await D.getStaleAlertDays();
    assertEqual(`${d.productDays}/${d.processDays}`, '5/6');
    assertEqual((await D.getRunSettings()).autoBatchEnabled, true, 'הגדרות אחרות נשמרות');
  });

  await testAsync('אלרגנים: חומר לא נבדק → המדבקה בלי שורה; אחרי אישור → «מכיל»', async () => {
    await wait(100);
    await resetDatabase();
    installLiveSyncMiddleware();
    await initDB();
    const K = await import('../js/kitchen-db.js?v=822');
    const supCat = await addSupplierCategory('אלרגנים');
    const flour = await addRawMaterial({ supplierCategoryId: supCat, name: 'קמח אלרגן', unit: 'ק"ג', unitPrice: 5 });
    const nut = await addRawMaterial({ supplierCategoryId: supCat, name: 'מלית פרלין', unit: 'ק"ג', unitPrice: 30 });
    const cat = await addCategory('אלרגנים מוצרים');
    const prod = await addProduct({ categoryId: cat, name: 'קראנץ אלרגן', unitPrice: 20 });
    const rc = await addRecipeCategory('אלרגנים מתכונים');
    const r = await addRecipe({ categoryId: rc, name: 'בצק אלרגן' });
    await addRecipeIngredient(r, { name: 'קמח אלרגן', quantity: 1, unitKind: 'kg' });
    await addRecipeIngredient(r, { name: 'מלית פרלין', quantity: 1, unitKind: 'kg' });
    await addProductRecipeComponent({ productId: prod, recipeId: r, weightGrams: 1000 });
    const p = await db.products.get(prod);
    let computed = await K.computeProductAllergensFromComposition(prod);
    assertEqual(computed.unreviewed.length, 2);
    assertEqual(K.resolveLabelAllergens(p, computed).ok, false);
    await K.updateRawMaterial(flour, { allergens: ['gluten'], allergensReviewedAt: new Date().toISOString() });
    await K.updateRawMaterial(nut, { allergens: ['tree_nuts', 'milk'], allergensReviewedAt: new Date().toISOString() });
    computed = await K.computeProductAllergensFromComposition(prod);
    const res = K.resolveLabelAllergens(p, computed);
    assertEqual(res.ok, true);
    assertEqual(res.line, 'מכיל: גלוטן (חיטה), חלב, אגוזים', 'הפרלין לא מזוהה בשם — רק מהסימון');
    // חומר שנבדק בלי אלרגנים גובר על ניחוש לפי השם
    const butterish = await addRawMaterial({ supplierCategoryId: supCat, name: 'חמאה צמחית אלרגן', unit: 'ק"ג', unitPrice: 10 });
    await addRecipeIngredient(r, { name: 'חמאה צמחית אלרגן', quantity: 1, unitKind: 'kg' });
    computed = await K.computeProductAllergensFromComposition(prod);
    assertOk(computed.allergenIds.includes('milk'));
    await K.updateRawMaterial(nut, { allergens: ['tree_nuts'], allergensReviewedAt: new Date().toISOString() });
    await K.updateRawMaterial(butterish, { allergens: [], allergensReviewedAt: new Date().toISOString() });
    computed = await K.computeProductAllergensFromComposition(prod);
    assertEqual(computed.allergenIds.includes('milk'), false, 'סימון ידני «אין אלרגנים» גובר על השם');
  });

  await testAsync('סריקת כמה מפרטים — בדיקה, החלפת חומר ואישור; לא נשמר בלי אישור', async () => {
    const B = await import('../js/screens/spec-batch.js?v=822');
    const cat = await addSupplierCategory('מפרטים ברצף');
    const one = await addRawMaterial({ supplierCategoryId: cat, name: 'מרגרינה ברצף', unit: 'ק"ג', unitPrice: 9, sku: 'MG-77' });
    const two = await addRawMaterial({ supplierCategoryId: cat, name: 'אבקת אפייה ברצף', unit: 'ק"ג', unitPrice: 9 });
    const shell = document.createElement('div');
    if (!document.getElementById('modal-overlay')) {
      shell.innerHTML = '<div id="modal-overlay" class="hidden"><div class="modal"><h2 id="modal-title"></h2><div id="modal-body"></div><div id="modal-footer"></div></div></div>';
      document.body.append(shell);
    }
    const realFetch = window.fetch;
    const answers = {
      'one.pdf': { productName: 'מרגרינה', sku: 'mg77', contains: ['milk'], mayContain: ['soy'], ingredients: 'שומן צמחי, מים' },
      'two.pdf': { language: 'en', productName: 'חומר זר לגמרי', ingredients: 'קמח', ingredientsOriginal: 'Flour', contains: ['gluten'] },
    };
    window.fetch = async (url, opt) => {
      if (!String(url).includes('/api/parse-invoice')) return realFetch(url, opt);
      const name = Object.keys(answers).find((n) => String(opt.body).includes(n));
      return new Response(JSON.stringify({ spec: answers[name] }), { status: 200 });
    };
    const until = async (fn) => { for (let i = 0; i < 100; i += 1) { if (fn()) return; await wait(50); } throw new Error(`לא הגיע: ${fn}`); };
    const $ = (sel) => document.querySelector(sel);
    try {
      localStorage.removeItem(B.SPEC_DRAFTS_KEY);
      await B.openSpecBatch();
      const dt = new DataTransfer();
      for (const n of Object.keys(answers)) dt.items.add(new File(['%PDF'], n, { type: 'application/pdf' }));
      $('#spec-files').files = dt.files;
      $('#spec-files').dispatchEvent(new Event('change'));
      await until(() => document.querySelectorAll('[data-open]').length === 2);
      assertEqual(JSON.parse(localStorage.getItem(B.SPEC_DRAFTS_KEY)).length, 2, 'הסריקות נשמרות במכשיר עד האישור');
      assertOk(!(await db.rawMaterials.get(one)).spec, 'לא נשמר לפני אישור');
      [...document.querySelectorAll('[data-open]')].find((b) => b.textContent.includes('MG-77')).click();
      await until(() => $('#spec-ok'));
      assertOk($('.spec-target').textContent.includes('שויך לפי מק״ט'));
      $('#skp-spec-f-kosher').value = 'פרווה';
      $('.skp-spec-contains[value="soy"]').click();
      assertEqual($('.skp-spec-may[value="soy"]').checked, false, 'מכיל מבטל עלול להכיל');
      $('#spec-ok').click();
      await until(() => $('#skp-spec-f-ingredients')?.value === 'קמח');
      const saved = await db.rawMaterials.get(one);
      assertEqual(`${saved.allergens.join()}|${saved.mayContain.join()}|${saved.spec.kosher}`, 'milk,soy||פרווה');
      assertEqual(saved.unitPrice, 9, 'שאר החומר לא השתנה');
      assertEqual($('#spec-ok').disabled, true, 'בלי חומר אי אפשר לאשר');
      $('#spec-search').value = 'אפייה ברצף';
      $('#spec-search').dispatchEvent(new Event('input'));
      $(`#spec-target-list [data-id="${two}"]`).click();
      await until(() => $('#spec-ok')?.disabled === false);
      $('#spec-ok').click();
      await until(() => $('#spec-pick') && !document.querySelector('[data-open]'));
      const second = await db.rawMaterials.get(two);
      assertEqual(`${second.allergens.join()}|${second.spec.ingredientsOriginal}`, 'gluten|Flour');
      assertEqual(localStorage.getItem(B.SPEC_DRAFTS_KEY), null);
    } finally {
      window.fetch = realFetch;
      localStorage.removeItem(B.SPEC_DRAFTS_KEY);
      (await import('../js/modal.js?v=822')).closeModal();
      shell.remove();
    }
  });

  await testAsync('סריקת מתכונים — כמה מתכונים בקובץ, שיוך, חומר חדש ושמירה; לא נשמר בלי אישור', async () => {
    const U = await import('../js/screens/recipe-scan-ui.js?v=822');
    const S = await import('../js/recipe-scan.js?v=822');
    const K = await import('../js/kitchen-db.js?v=822');
    const supCat = await addSupplierCategory('סריקת מתכון');
    await addRawMaterial({ supplierCategoryId: supCat, name: 'קמח סריקה', unit: 'ק"ג', unitPrice: 4 });
    await addRawMaterial({ supplierCategoryId: supCat, name: 'סוכר סריקה', unit: 'ק"ג', unitPrice: 5 });
    const cat = await K.addRecipeCategory('סריקה 757');
    const shell = document.createElement('div');
    if (!document.getElementById('modal-overlay')) {
      shell.innerHTML = '<div id="modal-overlay" class="hidden"><div class="modal"><h2 id="modal-title"></h2><div id="modal-body"></div><div id="modal-footer"></div></div></div>';
      document.body.append(shell);
    }
    const realFetch = window.fetch;
    let sent = null;
    window.fetch = async (url, opt) => {
      if (!String(url).includes('/api/parse-invoice')) return realFetch(url, opt);
      sent = JSON.parse(opt.body);
      return new Response(JSON.stringify({ recipe: { recipes: [
        { title: 'בצק סריקה', steps: ['ללוש', 'לקרר'], params: { mixMinutes: 8 }, bake: { tempC: 180, minutes: 20 }, ingredients: [
          { name: 'קמח סריקה', quantity: 10, unit: 'kg' }, { name: 'סוכר סריקהה', quantity: 800, unit: 'g' }, { name: 'יוזו מיוחד', quantity: 3, unit: 'other', unitText: 'כפות' }] },
        { title: 'קרם סריקה', ingredients: [{ name: 'סוכר סריקה', quantity: 1, unit: 'kg' }] },
      ] } }), { status: 200 });
    };
    const until = async (fn) => { for (let i = 0; i < 100; i += 1) { if (fn()) return; await wait(50); } throw new Error(`לא הגיע: ${fn}`); };
    const $ = (sel) => document.querySelector(sel);
    const mine = async () => (await db.recipes.toArray()).filter((r) => ['בצק סריקה', 'קרם סריקה'].includes(r.name));
    const type = (sel, value) => { $(sel).value = value; $(sel).dispatchEvent(new Event('input', { bubbles: true })); };
    try {
      localStorage.removeItem(U.RECIPE_DRAFTS_KEY);
      await U.openRecipeScan();
      const dt = new DataTransfer();
      dt.items.add(new File(['%PDF'], 'recipes.pdf', { type: 'application/pdf' }));
      $('#rs-files').files = dt.files;
      $('#rs-files').dispatchEvent(new Event('change'));
      await until(() => document.querySelectorAll('[data-open]').length === 2);
      assertEqual(sent.mode, 'recipe');
      assertOk(sent.catalog.materials.includes('קמח סריקה'));
      assertEqual(JSON.parse(localStorage.getItem(U.RECIPE_DRAFTS_KEY)).length, 2, 'נשמר במכשיר עד האישור');
      assertEqual((await mine()).length, 0, 'לא נשמר לפני אישור');
      $('#rs-start').click();
      await until(() => $('#rs-ok'));
      assertEqual($('#rs-ok').disabled, true);
      $('[data-link="סוכר סריקה"]').click();
      await until(() => !$('.rs-line.is-check'));
      const groupOfCat = (await db.recipeCategories.get(cat)).groupId;
      $('#rs-group').value = String(groupOfCat);
      $('#rs-group').dispatchEvent(new Event('change', { bubbles: true }));
      await until(() => $('#rs-sub') && !$('#rs-sub').disabled && $('#rs-group').value === String(groupOfCat));
      $('#rs-sub').value = String(cat);
      $('#rs-sub').dispatchEvent(new Event('change', { bubbles: true }));
      await until(() => $('#rs-sub')?.value === String(cat));
      assertOk($('#rs-problems').textContent.includes('יוזו מיוחד') && $('#rs-ok').disabled, 'כפות — צריך לבחור יחידה');
      type('[data-line="2"] .rs-qty', '45');
      type('[data-line="2"] .rs-unit', 'g');
      assertEqual($('#rs-ok').disabled, false, $('#rs-problems').textContent);
      assertOk($('#rs-problems').textContent.includes('ייווצרו 1 חומרים חדשים'));
      $('#rs-ok').click();
      $('#rs-ok').click();
      await until(() => $('#rs-title')?.value === 'קרם סריקה');
      const [one] = await mine();
      const full = await K.getRecipe(one.id);
      assertEqual(full.ingredients.map((x) => `${x.name}:${x.quantity}${x.unitKind}`).join('|'), 'קמח סריקה:10kg|סוכר סריקה:800g|יוזו מיוחד:45g');
      assertEqual(`${one.categoryId === cat}|${one.prepSteps.join()}|${one.processParams.mixMinutes}|${one.bakeTempC}|${one.bakeTimeMinutes}`, 'true|ללוש,לקרר|8|180|20');
      assertEqual((await db.rawMaterials.toArray()).filter((m) => m.name === 'יוזו מיוחד').length, 1);
      assertEqual((await db.rawMaterials.toArray()).filter((m) => m.name.startsWith('סוכר סריקה')).length, 1, 'שם דומה לא יצר חומר כפול');
      assertEqual($('#rs-sub').value, String(cat), 'הקטגוריה האחרונה נבחרת למתכון הבא');
      type('#rs-title', 'בצק סריקה');
      assertOk($('#rs-ok').disabled && $('#rs-problems').textContent.includes('כבר יש מתכון'), 'שם שקיים נחסם');
      type('#rs-title', 'קרם סריקה');
      $('#rs-ok').click();
      await until(() => $('#rs-pick') && !document.querySelector('[data-open]'));
      assertEqual((await mine()).length, 2);
      assertEqual(localStorage.getItem(U.RECIPE_DRAFTS_KEY), null);
      let msg = '';
      try { await S.saveScannedRecipe({ title: 'קרם סריקה', categoryId: cat, ingredients: [{ name: 'סוכר סריקה', link: 'סוכר סריקה', quantity: 1, unitKind: 'kg', state: 'same' }] }); } catch (e) { msg = e.message; }
      assertOk(msg.includes('כבר יש מתכון'), 'גם השמירה עצמה חוסמת כפילות');
    } finally {
      window.fetch = realFetch;
      localStorage.removeItem(U.RECIPE_DRAFTS_KEY);
      (await import('../js/modal.js?v=822')).closeModal();
      shell.remove();
      for (const r of await mine()) await K.deleteRecipe(r.id);
    }
  });

  await testAsync('מפרט למק״ט — «מכיל» ו«עלול להכיל» עוברים לחומר ולמוצר', async () => {
    const K = await import('../js/kitchen-db.js?v=822');
    const supCat = await addSupplierCategory('מפרטים');
    const choc = await addRawMaterial({
      supplierCategoryId: supCat, name: 'שוקולד מפרט', unit: 'ק"ג', unitPrice: 40, sku: 'CH-1', packageWeightGrams: 5000,
    });
    await K.updateRawMaterial(choc, { skuVariants: [{ sku: 'CH-2', packageWeightGrams: 1000, unitPrice: 10 }] });
    const cat = await addCategory('מפרט מוצרים');
    const prod = await addProduct({ categoryId: cat, name: 'עוגת מפרט', unitPrice: 20 });
    const rc = await addRecipeCategory('מפרט מתכונים');
    const r = await addRecipe({ categoryId: rc, name: 'ציפוי מפרט' });
    await addRecipeIngredient(r, { name: 'שוקולד מפרט', quantity: 1, unitKind: 'kg' });
    await addProductRecipeComponent({ productId: prod, recipeId: r, weightGrams: 1000 });

    // מק״ט ראשי: מכיל חלב וסויה, עלול להכיל אגוזים
    await K.saveMaterialSkuSpec(choc, -1, { contains: ['milk', 'soy'], mayContain: ['tree_nuts', 'milk'], kosher: 'בד״ץ חלבי', specSku: 'CH-1' });
    let mat = await db.rawMaterials.get(choc);
    assertEqual(mat.spec.contains.join(','), 'milk,soy');
    assertEqual(mat.spec.mayContain.join(','), 'tree_nuts', 'מה שכבר ב«מכיל» לא נכנס ל«עלול להכיל»');
    assertEqual(mat.allergens.join(','), 'milk,soy');
    assertEqual(mat.mayContain.join(','), 'tree_nuts');
    assertOk(!mat.allergensReviewedAt, 'רק אחד משני מק״טים נסרק — עוד לא נבדק');

    // מק״ט נוסף: עלול להכיל בוטנים — מצטרף
    await K.saveMaterialSkuSpec(choc, 0, { contains: ['milk'], mayContain: ['peanuts'] });
    mat = await db.rawMaterials.get(choc);
    assertEqual(mat.skuVariants[0].spec.mayContain.join(','), 'peanuts', 'המפרט נשמר על המק״ט הנוסף');
    assertEqual(K.summarizeMaterialSpecs(mat).complete, true);
    assertOk(mat.allergensReviewedAt, 'לכל המק״טים יש מפרט — נבדק');
    assertEqual(mat.allergens.join(','), 'milk,soy');
    assertEqual(mat.mayContain.join(','), 'peanuts,tree_nuts');

    // עריכת מק״ט נוסף בפרופיל לא מוחקת את המפרט
    await K.saveMaterialSkuLine(choc, 0, { sku: 'CH-2', unitPrice: 11, packageWeightGrams: 1000 });
    mat = await db.rawMaterials.get(choc);
    assertOk(mat.skuVariants[0].spec, 'המפרט נשאר אחרי שמירת המק״ט');

    // הפיכה לראשי — המפרטים עוברים יחד עם המק״טים
    await K.promoteSkuVariantToPrimary(choc, 0);
    mat = await db.rawMaterials.get(choc);
    assertEqual(mat.sku, 'CH-2');
    assertEqual(mat.spec.mayContain.join(','), 'peanuts', 'המפרט של CH-2 עבר לראשי');
    const old = K.sanitizeSkuVariants(mat.skuVariants).find((v) => v.sku === 'CH-1');
    assertEqual(old.spec.contains.join(','), 'milk,soy', 'המפרט של CH-1 עבר לרשימת הנוספים');

    const computed = await K.computeProductAllergensFromComposition(prod);
    assertEqual(computed.allergenIds.join(','), 'milk,soy');
    assertEqual(computed.mayContainIds.join(','), 'peanuts,tree_nuts');
    assertEqual(computed.maySources[0].name, 'שוקולד מפרט');
    const p = await db.products.get(prod);
    const res = K.resolveLabelAllergens(p, computed);
    assertEqual(res.ok, true);
    assertEqual(K.formatMayContainLine(['sesame', ...computed.mayContainIds], res.ids), 'עלול להכיל: בוטנים, אגוזים, שומשום');
  });

  await testAsync('עלות מוצר מתעדכנת מיד כשמשנים משקל אריזה / מחיר אחרי עיבוד / שם נרדף של חומר גלם', async () => {
    await wait(100);
    await resetDatabase();
    installLiveSyncMiddleware();
    await initDB();

    const supCat = await addSupplierCategory('חומרי גלם עלות');
    const supId = await addSupplier({ categoryId: supCat, name: 'ספק תפוחים' });
    const appleId = await addRawMaterial({
      supplierCategoryId: supCat, supplierId: supId, name: 'תפוחים עלות', unit: 'ארגז', unitPrice: 100,
    });
    const cheeseId = await addRawMaterial({
      supplierCategoryId: supCat, supplierId: supId, name: 'גבינה עלות', unit: 'ק"ג', unitPrice: 20,
      packageWeightGrams: 1000,
    });

    const prodCat = await addCategory('שטרודלים עלות');
    const appleProduct = await addProduct({ categoryId: prodCat, name: 'שטרודל תפוח עלות', unitPrice: 22 });
    const cheeseProduct = await addProduct({ categoryId: prodCat, name: 'שטרודל גבינה עלות', unitPrice: 22 });
    const recCat = await addRecipeCategory('מילויים עלות');
    const appleFill = await addRecipe({ categoryId: recCat, name: 'מילוי תפוח עלות' });
    await addRecipeIngredient(appleFill, { name: 'תפוחים עלות', quantity: 10, unitKind: 'kg' });
    const cheeseFill = await addRecipe({ categoryId: recCat, name: 'מילוי גבינה עלות' });
    await addRecipeIngredient(cheeseFill, { name: 'גבינה לבנה עלות', quantity: 10, unitKind: 'kg' });
    await addProductRecipeComponent({ productId: appleProduct, recipeId: appleFill, weightGrams: 1000 });
    await addProductRecipeComponent({ productId: cheeseProduct, recipeId: cheeseFill, weightGrams: 1000 });

    // מצב 23.11: ארגז 100 ₪ בלי משקל → נחשב 100 ₪ לק"ג
    await syncProductCostFromComposition(appleProduct, { setSource: true });
    await syncProductCostFromComposition(cheeseProduct, { setSource: true });
    assertEqual((await db.products.get(appleProduct)).rawMaterialsCost, 100, 'לפני: 100 ₪ לק"ג');
    assertEqual((await db.products.get(cheeseProduct)).rawMaterialsCost, 0, 'לפני: הגבינה לא מזוהה בשם אחר');

    await updateRawMaterial(appleId, { packageWeightGrams: 10000 });
    assertEqual((await db.products.get(appleProduct)).rawMaterialsCost, 10, 'ארגז 10 ק"ג → 10 ₪ לק"ג');

    await updateRawMaterial(appleId, { processedPricePerKg: 18 });
    assertEqual((await db.products.get(appleProduct)).rawMaterialsCost, 18, 'מחיר אחרי בישול 18 ₪ לק"ג');

    await updateRawMaterial(cheeseId, { synonyms: ['גבינה לבנה עלות'] });
    assertEqual((await db.products.get(cheeseProduct)).rawMaterialsCost, 20, 'שם נרדף → הגבינה מתומחרת');
  });

  await testAsync('סיום אצווה בלחיצה — כל השלבים נסגרים בשעת הסיום האמיתית', async () => {
    await wait(100);
    await resetDatabase();
    installLiveSyncMiddleware();
    await initDB();
    const runId = await db.productionRuns.add({
      date: '2026-11-05', batchNumber: '918', status: 'active', startedAt: '2026-11-05T13:15:00', currentStepIndex: 0,
    });
    await db.runStepStates.bulkAdd([
      { runId, stepIndex: 0, stepName: 'בצק', status: 'active', startedAt: '2026-11-05T13:15:00' },
      { runId, stepIndex: 1, stepName: 'אפייה', status: 'pending', startedAt: null },
    ]);
    let err = '';
    try { await completeAllRunStepsForTest(runId, { completedDate: '2026-11-04', completedTime: '10:00' }); } catch (e) { err = e.message; }
    assertEqual(err, 'שעת הסיום לפני שעת ההתחלה', 'לא לפני ההתחלה');
    await completeAllRunStepsForTest(runId, { completedDate: '2026-11-05', completedTime: '18:30' });
    const run = await db.productionRuns.get(runId);
    assertEqual(`${run.status}|${run.completedAt}`, 'completed|2026-11-05T18:30:00', 'האצווה נסגרה ב-18:30, לא היום');
    const steps = await db.runStepStates.where('runId').equals(runId).sortBy('stepIndex');
    assertEqual(steps.map((s) => `${s.status}:${s.startedAt}>${s.completedAt}`).join(' | '),
      'completed:2026-11-05T13:15:00>2026-11-05T18:30:00 | completed:2026-11-05T13:15:00>2026-11-05T18:30:00', 'שלבים');
  });

  await testAsync('«✓ סיים» ממסך הבית — אותו חלון סיום, האצווה נסגרת פעם אחת', async () => {
    await wait(100);
    await resetDatabase();
    installLiveSyncMiddleware();
    await initDB();
    const runId = await db.productionRuns.add({
      date: '2026-11-05', batchNumber: '919', status: 'active', startedAt: '2026-11-05T08:00:00', currentStepIndex: 0,
    });
    await db.runStepStates.bulkAdd([
      { runId, stepIndex: 0, stepName: 'בצק', status: 'active', startedAt: '2026-11-05T08:00:00' },
      { runId, stepIndex: 1, stepName: 'אפייה', status: 'pending', startedAt: null },
    ]);
    const cleanFlow = await db.flows.add({ name: 'ניקיון 810', sortOrder: 1 });
    await db.productionRuns.update(runId, { flowId: cleanFlow });
    const checkId = await db.runCleaningChecks.add({ runId, flowCleaningTaskId: 1, name: 'שטיפת מיקסר', sortOrder: 0, checked: false, checkedAt: null });
    if (!document.getElementById('modal-overlay')) {
      const shell = document.createElement('div');
      shell.innerHTML = '<div id="modal-overlay" class="hidden" hidden><div class="modal"><h2 id="modal-title"></h2><div id="modal-body"></div><div id="modal-footer"></div></div></div>';
      document.body.appendChild(shell.firstChild);
    }
    const { openFinishBatchForRun } = await import('../js/screens/process.js?v=822');
    let done = 0;
    await openFinishBatchForRun(runId, () => { done += 1; });
    assertOk(document.getElementById('run-finish-confirm'), 'נפתח חלון «סיום אצווה»');
    // גם אצווה ישנה: מוצעת השעה הנוכחית, והפעולה האחרונה בלחיצה
    const pad = (n) => String(n).padStart(2, '0');
    const now = new Date();
    assertEqual(document.getElementById('run-finish-date').value, `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`, 'התאריך של היום');
    document.getElementById('run-finish-last').click();
    assertEqual(`${document.getElementById('run-finish-date').value} ${document.getElementById('run-finish-time').value}`, '2026-11-05 08:00', 'הפעולה האחרונה');
    assertEqual((await db.runCleaningChecks.get(checkId)).checked, false, 'ניקיון לא מסומן לבד');
    document.getElementById('run-finish-checks-all').click();
    document.getElementById('run-finish-date').value = '2026-11-05';
    document.getElementById('run-finish-time').value = '16:00';
    document.getElementById('run-finish-confirm').click();
    for (let i = 0; i < 40 && !done; i++) await wait(50);
    const run = await db.productionRuns.get(runId);
    assertEqual(`${run.status}|${run.completedAt}|${done}`, 'completed|2026-11-05T16:00:00|1', 'נסגרה בשעה שנבחרה');
    assertEqual((await db.runCleaningChecks.where('runId').equals(runId).toArray()).every((x) => x.checked), true, 'הניקיון סומן בלחיצה אחת');
    assertEqual(await db.productionRuns.count(), 1, 'לא נוצרה אצווה נוספת');
    // לחיצה שנייה על «סיים» (כרטיס ישן) — לא פותחת שוב
    await openFinishBatchForRun(runId, () => { done += 1; });
    assertEqual(done, 2, 'אצווה שהסתיימה — רק מרענן את הבית');
    document.getElementById('modal-overlay')?.remove();
  });

  await testAsync('אצווה מציגה ומוחקת רק רישומי ייצור שלה (מספר מקומי ממכשיר אחר)', async () => {
    await wait(100);
    await resetDatabase();
    installLiveSyncMiddleware();
    await initDB();
    const runA = await db.productionRuns.add({ date: '2026-07-01', batchNumber: '10', status: 'completed', currentStepIndex: 1 });
    const runB = await db.productionRuns.add({ date: '2026-07-01', batchNumber: '11', status: 'completed', currentStepIndex: 1 });
    const eA = await db.productionEntries.add({ date: '2026-07-01', productId: 1, quantity: 96, runId: runA });
    const eB = await db.productionEntries.add({ date: '2026-07-01', productId: 1, quantity: 113, runId: runB });
    // השלב של אצווה A נרשם במכשיר אחר — המספר eB שם היה רישום של A, כאן הוא של B
    await db.runStepStates.add({ runId: runA, stepIndex: 0, stepName: 'תיעוד ייצור', status: 'completed', tracksProduction: true, productionEntryIds: [eA, eB, 99999] });
    await db.runStepStates.add({ runId: runB, stepIndex: 0, stepName: 'תיעוד ייצור', status: 'completed', tracksProduction: true, productionEntryIds: [eB] });
    const listA = await getRunProductionEntriesForTest(runA);
    assertEqual(listA.map((e) => e.quantity).join(','), '96', 'A מציגה רק את שלה');
    await deleteProductionRunForTest(runA);
    assertEqual(!!(await db.productionEntries.get(eB)), true, 'מחיקת A לא מחקה את הרישום של B');
    assertEqual(!!(await db.productionEntries.get(eA)), false, 'הרישום של A נמחק');
  });

  await testAsync('סנכרון — אצווה שנשמרה במכשיר ולא עלתה לענן נשלחת (בלי כפילות)', async () => {
    await wait(500);
    const cloud = installMockCloud();
    try {
      await flushSyncQueue();
      await db.syncQueue.clear();
      await saveLiveSyncSettings({ enabled: true, lastPullAt: null, lastError: null, missingRunsRepairVersion: 0 });
      // אצווה תקינה שכבר בענן
      const okRun = await db.productionRuns.add({ date: '2026-12-08', batchNumber: '130', status: 'completed', currentStepIndex: 0 });
      await wait(60);
      await flushSyncQueue();
      // אצווה 129 + שלב + רישום — נכתבו בלי להיכנס לתור (כמו שקרה באייפון)
      const before = cloud.posts.length;
      await withSyncEnqueuePausedForTest(async () => {
        const id = await db.productionRuns.add({ date: '2026-12-07', batchNumber: '129', flowName: 'פרסבורגר', status: 'active', currentStepIndex: 0 });
        await db.runStepStates.add({ runId: id, stepIndex: 0, stepName: 'ערבוב', status: 'active' });
        await db.productionEntries.add({ date: '2026-12-07', productId: 1, quantity: 10, runId: id });
        // אצווה ישנה שהענן כבר מחזיק במזהה אחר (אותו מספר ותאריך) — לא נשלחת שוב
        await db.productionRuns.add({ date: '2026-12-08', batchNumber: '130', status: 'completed', currentStepIndex: 0 });
      });
      assertEqual(cloud.posts.length, before, 'לא נשלח כלום מעצמו');
      const res = await repairMissingCloudRuns();
      assertEqual(res.runs.join(','), '129', 'רק 129 חסרה');
      const runs = [...cloud.tableOf('sync_production_runs').values()];
      assertEqual(runs.filter((r) => r.payload.batchNumber === '129').length, 1, '129 בענן');
      assertEqual(runs.filter((r) => r.payload.batchNumber === '130').length, 1, '130 לא שוכפלה');
      const run129 = runs.find((r) => r.payload.batchNumber === '129');
      const steps = [...cloud.tableOf('sync_run_step_states').values()].filter((r) => r.payload.runId === run129.id);
      const entries = [...cloud.tableOf('sync_production_entries').values()].filter((r) => r.payload.runId === run129.id);
      assertEqual(`${steps.length}|${entries.length}`, '1|1', 'השלב והרישום עלו ומקושרים לאצווה');
      // פעם אחת בלבד
      const again = await repairMissingCloudRuns();
      assertOk(again.skipped, 'לא רץ שוב');
      const forced = await repairMissingCloudRuns({ force: true });
      assertEqual(forced.runs.length, 0, 'אחרי התיקון — אין חסרות');
      void okRun;

      // מזהה שתפוס בענן ע״י אצווה אחרת: הבדיקה מראה, והשליחה נותנת מזהה חדש בלי לדרוס
      const clash = await withSyncEnqueuePausedForTest(async () => db.productionRuns.add({
        date: '2026-12-09', batchNumber: '131', flowName: 'מאפינס', status: 'active', currentStepIndex: 0,
      }));
      const run130Sid = [...cloud.tableOf('sync_production_runs').values()].find((r) => r.payload.batchNumber === '130').id;
      await upsertMeta({ collection: 'productionRuns', localKey: String(clash), syncId: run130Sid, updatedAt: new Date().toISOString() });
      const diag = await diagnoseCloudRuns();
      const p131 = diag.problems.find((p) => p.batch === '131');
      assertEqual(`${p131?.reason}|${p131?.sendable}`, 'id-used-by-other|true', 'הבדיקה מזהה מזהה תפוס');
      const sent = await sendRunToCloud(clash);
      assertOk(sent.sent, 'נשלחה');
      const all = [...cloud.tableOf('sync_production_runs').values()];
      assertEqual(all.find((r) => r.id === run130Sid).payload.batchNumber, '130', '130 בענן לא נדרסה');
      assertEqual(all.filter((r) => r.payload.batchNumber === '131').length, 1, '131 בענן במזהה חדש');
      assertEqual((await diagnoseCloudRuns()).problems.filter((p) => p.sendable).length, 0, 'אחרי השליחה — הכל תקין');
    } finally {
      cloud.restore();
      noteServerClock(new Date().toUTCString());
      await saveLiveSyncSettings({ lastPullAt: null });
    }
  });

  await testAsync('שינויים שנשארו רק במכשיר — נמצאים, נשלחים, וענן חדש יותר לא נדרס', async () => {
    await wait(300);
    const cloud = installMockCloud();
    try {
      await flushSyncQueue();
      await db.syncQueue.clear();
      await saveLiveSyncSettings({ enabled: true, lastPullAt: null, lastError: null });
      const synced = await addSupplierCategory('שאריות מסונכרן');
      const other = await addSupplierCategory('שאריות ענן חדש');
      await wait(60);
      await flushSyncQueue();
      const table = cloud.tableOf('sync_supplier_categories');
      const metaSynced = await getMetaByLocal('supplierCategories', String(synced));
      const metaOther = await getMetaByLocal('supplierCategories', String(other));
      assertOk(table.get(metaSynced?.syncId), 'הראשון בענן');

      // שמירות שלא נכנסו לתור (כמו באייפון לפני 688)
      let fresh;
      await withSyncEnqueuePausedForTest(async () => {
        await db.supplierCategories.update(synced, { name: 'שאריות שונה במכשיר' });
        await db.supplierCategories.update(other, { name: 'שאריות מקומי ישן' });
        fresh = await db.supplierCategories.add({ name: 'שאריות חדש לגמרי', sortOrder: 99 });
      });
      // בענן מישהו עדכן את השני אחרי הסנכרון האחרון — לא נוגעים
      const cloudOther = table.get(metaOther.syncId);
      table.set(metaOther.syncId, { ...cloudOther, payload: { ...cloudOther.payload, name: 'שאריות ענן עדכני' }, updated_at: new Date(Date.now() + 60000).toISOString() });

      const before = cloud.posts.length;
      const d = await diagnoseLocalLeftovers();
      assertEqual(cloud.posts.length, before, 'הבדיקה לא שולחת כלום');
      const mine = d.items.filter((it) => it.collection === 'supplierCategories');
      const kindOf = (id) => mine.find((it) => it.localKey === String(id))?.kind || '';
      assertEqual(kindOf(synced), 'changed', 'שונה במכשיר');
      assertEqual(kindOf(fresh), 'new', 'חדש שלא הגיע');
      assertEqual(kindOf(other), '', 'ענן חדש יותר — לא מוצע');
      assertOk(d.cloudNewer >= 1, 'נספר כ«ענן חדש יותר»');

      const res = await pushLocalLeftovers(mine);
      assertEqual(res.queued, mine.length);
      assertEqual(table.get(metaSynced.syncId).payload.name, 'שאריות שונה במכשיר', 'השינוי עלה (גם עם זמן ישן)');
      assertEqual(table.get(metaOther.syncId).payload.name, 'שאריות ענן עדכני', 'הענן העדכני לא נדרס');
      const freshMeta = await getMetaByLocal('supplierCategories', String(fresh));
      assertEqual(table.get(freshMeta?.syncId)?.payload?.name, 'שאריות חדש לגמרי', 'החדש עלה');
      const again = await diagnoseLocalLeftovers();
      assertEqual(again.items.filter((it) => it.collection === 'supplierCategories').length, 0, 'אחרי השליחה — אין שאריות');
    } finally {
      cloud.restore();
      noteServerClock(new Date().toUTCString());
      await saveLiveSyncSettings({ lastPullAt: null });
    }
  });

  await testAsync('סנכרון — שני מכשירים רושמים על אותה אצווה באותו זמן: שום רישום לא נעלם', async () => {
    await wait(500);
    const cloud = installMockCloud();
    try {
      await flushSyncQueue();
      await db.syncQueue.clear();
      await saveLiveSyncSettings({ enabled: true, lastPullAt: null, lastError: null });
      const runId = await db.productionRuns.add({ date: '2026-12-12', batchNumber: '900', status: 'active', currentStepIndex: 0,
        runPortionLogs: [
          { id: 'p1', name: 'מי סוכר', count: 1, recordedAt: '2026-12-12T08:00:00Z' },
          { id: 'p2', name: 'בצק', count: 2, recordedAt: '2026-12-12T08:01:00Z' },
        ] });
      await wait(60);
      await flushSyncQueue();
      const meta = await getMetaByLocal('productionRuns', String(runId));
      assertOk(meta?.base, 'אחרי שליחה נשמרת נקודת ההתחלה');
      // הטלפון (מכשיר אחר): מוסיף מנה p3, מוחק את p2, ומקדם שלב — ושולח לענן
      const row = cloud.tableOf('sync_production_runs').get(meta.syncId);
      const phoneLogs = row.payload.runPortionLogs.filter((l) => l.id !== 'p2')
        .concat([{ id: 'p3', name: 'קרם', count: 3, recordedAt: '2026-12-12T08:02:00Z' }]);
      cloud.tableOf('sync_production_runs').set(meta.syncId, {
        ...row, payload: { ...row.payload, runPortionLogs: phoneLogs, currentStepIndex: 1 },
        updated_at: new Date(Date.now() + 1000).toISOString(), device_id: 'phone',
      });
      // הטאבלט (המכשיר הזה), לפני שראה את זה: מוסיף מנה p4 ומשנה הערה
      const local = await db.productionRuns.get(runId);
      await db.productionRuns.update(runId, {
        runPortionLogs: [...local.runPortionLogs, { id: 'p4', name: 'שוקולד', count: 4, recordedAt: '2026-12-12T08:03:00Z' }],
        note: 'מהטאבלט',
      });
      await wait(60);
      await flushSyncQueue();
      const inCloud = cloud.tableOf('sync_production_runs').get(meta.syncId).payload;
      const ids = (inCloud.runPortionLogs || []).map((l) => l.id).sort().join(',');
      assertEqual(ids, 'p1,p3,p4', 'בענן: המנה של הטלפון + המנה של הטאבלט, והמחיקה של הטלפון נשמרה');
      assertEqual(inCloud.currentStepIndex, 1, 'השלב שהטלפון קידם נשמר');
      assertEqual(inCloud.note, 'מהטאבלט', 'ההערה של הטאבלט נשמרה');
      const after = await db.productionRuns.get(runId);
      assertEqual(after.runPortionLogs.map((l) => l.id).sort().join(','), 'p1,p3,p4', 'גם בטאבלט רואים את התוצאה הממוזגת');
      assertEqual(after.currentStepIndex, 1);
      assertEqual(await db.syncQueue.where('status').anyOf('pending', 'error').count(), 0, 'המיזוג לא יצר שליחה נוספת');

      // הטאבלט מוחק את p1 — הטלפון לא נגע בה — נשארת מחוקה גם אחרי עוד שינוי מהטלפון
      const meta2 = await getMetaByLocal('productionRuns', String(runId));
      const row2 = cloud.tableOf('sync_production_runs').get(meta2.syncId);
      cloud.tableOf('sync_production_runs').set(meta2.syncId, {
        ...row2, payload: { ...row2.payload, status: 'active', supplierLots: 'L-55' },
        updated_at: new Date(Date.parse(row2.updated_at) + 1000).toISOString(), device_id: 'phone',
      });
      const cur = await db.productionRuns.get(runId);
      await db.productionRuns.update(runId, { runPortionLogs: cur.runPortionLogs.filter((l) => l.id !== 'p1') });
      await wait(60);
      await flushSyncQueue();
      const inCloud2 = cloud.tableOf('sync_production_runs').get(meta2.syncId).payload;
      assertEqual(inCloud2.runPortionLogs.map((l) => l.id).sort().join(','), 'p3,p4', 'מחיקה מקומית לא חוזרת');
      assertEqual(inCloud2.supplierLots, 'L-55', 'שינוי של הטלפון בשדה אחר נשמר');
    } finally {
      cloud.restore();
      noteServerClock(new Date().toUTCString());
      await saveLiveSyncSettings({ lastPullAt: null });
    }
  });

  await testAsync('סנכרון — שינוי בקטלוג שנשלח באיחור מגיע בבדיקת ההשלמה', async () => {
    await wait(500);
    const cloud = installMockCloud();
    try {
      await flushSyncQueue();
      await db.syncQueue.clear();
      await saveLiveSyncSettings({ enabled: true, lastPullAt: null, lastError: null });
      await pullAllCollections({ full: true });
      await pullAllCollections({ full: false });
      const cursorBefore = (await getLiveSyncSettingsForTest()).lastPullAt;
      // טלפון ערך לפני שעה בלי רשת, ושלח עכשיו — החותמת היא שעת העריכה
      const lateId = crypto.randomUUID();
      cloud.tableOf('sync_category_groups').set(lateId, {
        id: lateId, kitchen_id: 'yitzur', payload: { name: 'נשלח באיחור', sortOrder: 98 },
        updated_at: new Date(Date.now() - 60 * 60 * 1000).toISOString(), deleted_at: null, device_id: 'phone',
      });
      await pullAllCollections({ full: false });
      assertEqual(await db.categoryGroups.filter((g) => g.name === 'נשלח באיחור').count(), 0, 'הבדיקה הרגילה מפספסת (זו הבעיה)');
      const res = await pullCatchUp(new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString());
      assertOk(!res.skipped, 'ההשלמה רצה');
      assertEqual(await db.categoryGroups.filter((g) => g.name === 'נשלח באיחור').count(), 1, 'ההשלמה מביאה את השורה, פעם אחת');
      const again = await pullCatchUp(new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString());
      assertEqual(again.applied, 0, 'השלמה חוזרת לא מחילה שוב');
      assertOk(Date.parse((await getLiveSyncSettingsForTest()).lastPullAt) >= Date.parse(cursorBefore), 'סמן המשיכה הרגיל לא זז אחורה');
    } finally {
      cloud.restore();
      noteServerClock(new Date().toUTCString());
      await saveLiveSyncSettings({ lastPullAt: null });
    }
  });

  await testAsync('פרופיל מוצר נפתח גם כשפרופיל האפייה שלו נמחק (שיוך יתום)', async () => {
    await wait(100);
    await resetDatabase();
    await initDB();
    const catId = await addCategory('שטרודל 30 סמ');
    const productId = await addProduct({ categoryId: catId, name: 'שטרודל תפוח 30' });
    // כמו בדאטה האמיתי: השיוך נשאר, הפרופיל נמחק — bakingProfileId חסר
    await db.bakingProfileProducts.add({ productId, sortOrder: 1 });
    await db.bakingProfileScopes.add({ scopeType: 'category', scopeId: catId, sortOrder: 1, bakingProfileId: null });
    assertEqual(await resolveBakingForTest(productId), null, 'אין פרופיל — בלי קריסה');
    const detail = await getProductDetailForTest(productId);
    assertEqual(detail?.product?.name || detail?.name, 'שטרודל תפוח 30', 'הפרופיל של המוצר נפתח');
  });

  await testAsync('סנכרון — מנה ורישום שלב מגיעים ממכשיר עם מספור אחר ומתורגמים נכון', async () => {
    await wait(100);
    await resetDatabase();
    installLiveSyncMiddleware();
    await initDB();
    const syrup = await db.groupPortionPresets.add({ name: 'מי סוכר', weight: 1 });
    const dough = await db.groupPortionPresets.add({ name: 'בצק עלים', weight: 2 });
    const runId = await db.productionRuns.add({ date: '2026-12-01', batchNumber: '200', status: 'active', currentStepIndex: 0,
      runPortionLogs: [{ id: 1, name: 'מי סוכר', presetId: syrup, count: 1 }] });
    const entryId = await db.productionEntries.add({ date: '2026-12-01', productId: 1, quantity: 5, runId });
    const stepId = await db.runStepStates.add({ runId, stepIndex: 0, stepName: 'תיעוד ייצור', status: 'active', productionEntryIds: [entryId] });
    // שליחה מהמכשיר הזה
    const runCloud = await remapFksToSyncIds('productionRuns', await db.productionRuns.get(runId));
    const syrupSid = (await getMetaByLocal('groupPortionPresets', String(syrup)))?.syncId;
    assertEqual(runCloud.runPortionLogs[0].presetIdSid, syrupSid, 'מזהה קבוע נשלח');
    assertEqual(runCloud.runPortionLogs[0].presetId, syrup, 'המספר המקומי לא השתנה');
    const stepCloud = await remapFksToSyncIds('runStepStates', await db.runStepStates.get(stepId));
    assertEqual(stepCloud.productionEntryIdsSid.length, 1, 'רישום השלב קיבל מזהה');
    // מכשיר אחר שלח את אותה שורה, אבל אצלו המספר של «מי סוכר» הוא המספר של «בצק עלים» כאן
    const foreign = { ...runCloud, runPortionLogs: [{ ...runCloud.runPortionLogs[0], presetId: dough }] };
    const { payload } = await remapFksToLocalIds('productionRuns', foreign);
    assertEqual(payload.runPortionLogs[0].presetId, syrup, 'מתורגם למספר הנכון כאן');
    const foreignStep = { ...stepCloud, productionEntryIds: [999] };
    const stepLocal = await remapFksToLocalIds('runStepStates', foreignStep);
    assertEqual(JSON.stringify(stepLocal.payload.productionEntryIds), JSON.stringify([entryId]), 'רישום השלב מתורגם');
    // שורה ישנה בלי מזהים — נשארת בדיוק כמו שהגיעה
    const old = await remapFksToLocalIds('productionRuns', { ...foreign, runPortionLogs: [{ name: 'מי סוכר', presetId: dough }] });
    assertEqual(old.payload.runPortionLogs[0].presetId, dough, 'דאטה ישן לא משתנה');
  });

  await testAsync('updateRawMaterial — שינוי ספק ומחיר נכנס ל-syncQueue', async () => {
    await wait(100);
    await resetDatabase();
    installLiveSyncMiddleware();
    await initDB();

    const catId = await addSupplierCategory('חומרי גלם');
    const supA = await addSupplier({ categoryId: catId, name: 'ספק א' });
    const supB = await addSupplier({ categoryId: catId, name: 'פוליבה' });
    const matId = await addRawMaterial({
      supplierCategoryId: catId,
      supplierId: supA,
      name: 'א.קרם פטיסייר',
      unit: 'ק"ג',
      unitPrice: 10,
    });
    await wait(80);
    await db.syncQueue.clear();

    await updateRawMaterial(matId, { supplierId: supB, unitPrice: 17 });
    await wait(80);

    const after = await db.rawMaterials.get(matId);
    assertEqual(Number(after.supplierId), Number(supB), 'ספק עודכן מקומית');
    assertEqual(Number(after.unitPrice), 17, 'מחיר עודכן מקומית');

    const queue = await db.syncQueue.toArray();
    const matPush = queue.find((q) => (
      q.collection === 'rawMaterials'
      && String(q.localKey) === String(matId)
      && q.type === 'upsert'
    ));
    assertOk(matPush, 'עדכון חומר (update) נכנס ל-syncQueue');
    const histPush = queue.find((q) => q.collection === 'rawMaterialPriceHistory' && q.type === 'upsert');
    assertOk(histPush, 'היסטוריית מחיר נכנסה ל-syncQueue');
  });

  await testAsync('addProductionEntry — שומר שם מוצר כדי שהמחשב יקשר מנה מהאייפון', async () => {
    await wait(100);
    await resetDatabase();
    await initDB();
    const catId = await addCategory('שטרודל 30 סמ');
    const productId = await addProduct({ categoryId: catId, name: 'שטרודל גבינה' });
    const entryId = await addProductionEntry({ date: '2026-10-19', productId, quantity: 12 });
    const entry = await db.productionEntries.get(entryId);
    assertEqual(entry.productName, 'שטרודל גבינה');
    assertEqual(entry.categoryName, 'שטרודל 30 סמ');
    assertOk(entry.updatedAt, 'מנה מקבלת חותמת זמן');
  });

  await testAsync('add/updateRawMaterial — נשמר updatedAt ומופיע בפריסת ספקים', async () => {
    await wait(100);
    await resetDatabase();
    installLiveSyncMiddleware();
    await initDB();

    const catId = await addSupplierCategory('חומרי גלם');
    const supId = await addSupplier({ categoryId: catId, name: 'פוליבה' });
    const matId = await addRawMaterial({
      supplierCategoryId: catId,
      supplierId: supId,
      name: 'א.קרם פטיסייר',
      unit: 'ק"ג',
      unitPrice: 10,
    });
    const created = await db.rawMaterials.get(matId);
    assertOk(created.updatedAt, 'חומר חדש מקבל updatedAt');
    await updateRawMaterial(matId, { unitPrice: 17 });
    const after = await db.rawMaterials.get(matId);
    assertOk(after.updatedAt, 'עדכון חומר שומר updatedAt');
    assertEqual(Number(after.unitPrice), 17);

    const layout = await getSuppliersBrowseLayout();
    const listed = (layout.allMaterials || []).find((m) => Number(m.id) === Number(matId));
    assertOk(listed, 'החומר בפריסת ספקים');
    assertOk(materialLastUpdatedAt(listed), 'יש תאריך עדכון לתצוגה');
  });

  await testAsync('מוצר — עריכת מחיר / יח׳ בקרטון / חיי מדף לא חוזרת אחורה, ושינוי ממכשיר אחר נקלט', async () => {
    await wait(500);
    const cloud = installMockCloud();
    try {
      await flushSyncQueue();
      await db.syncQueue.clear();
      await saveLiveSyncSettings({ enabled: true, cloudFirst: true, lastPullAt: null, lastError: null });
      const catId = await db.categories.add({ name: 'קטגוריית שמירה', sortOrder: 900, color: '#38bdf8' });
      const pid = await db.products.add({
        categoryId: catId, name: 'מוצר שמירה', unitPrice: 10, priceUnit: 'unit', unitsPerCarton: 6, active: true, sortOrder: 1,
      });
      await wait(80);
      await flushSyncQueue();
      const table = cloud.tableOf('sync_products');
      const sid = (await getMetaByLocal('products', String(pid))).syncId;
      const old = '2026-11-16T18:30:31.227Z';
      table.set(sid, { ...table.get(sid), updated_at: old });
      // מצב אמיתי באייפון: השורה המקומית קיבלה במשיכה את הזמן הישן של הענן
      await withRemoteApplyForTest(async () => {
        await db.products.update(pid, { updatedAt: old });
        await upsertMeta({ collection: 'products', localKey: String(pid), syncId: sid, updatedAt: old });
      });

      await updateProductForTest(pid, { unitPrice: 14, unitsPerCarton: 12, shelfLife: '5 ימים', shelfLifeValue: 5, shelfLifeUnit: 'day', storageConditionId: 'cool' });
      await wait(80);
      await flushSyncQueue();
      const sent = table.get(sid);
      assertEqual(`${sent.payload.unitPrice}|${sent.payload.unitsPerCarton}|${sent.payload.shelfLifeValue}`, '14|12|5', 'הענן קיבל את העריכה');
      assertOk(Date.parse(sent.updated_at) > Date.now() - 60000, 'זמן עדכני — כדי שמכשירים אחרים ימשכו');
      await pullAllCollections({ full: true });
      let local = await db.products.get(pid);
      assertEqual(`${local.unitPrice}|${local.unitsPerCarton}|${local.shelfLifeValue}|${local.storageConditionId}`, '14|12|5|cool', 'אחרי משיכה מלאה נשאר');

      // מזהה מהמסך מגיע כטקסט — חייב להישמר; מוצר שלא קיים — שגיאה ולא «נשמר» שקט
      let missing = '';
      try { await updateProductForTest('999999', { unitPrice: 1 }); } catch (err) { missing = err.message; }
      assertOk(missing.includes('לא נשמר'), 'מוצר חסר — שגיאה');

      // עריכה שנייה (חיי מדף כבר מלא) — גם היא נשמרת
      await updateProductForTest(String(pid), { shelfLife: '7 ימים', shelfLifeValue: 7 });
      await wait(80);
      await flushSyncQueue();
      assertEqual(table.get(sid).payload.shelfLifeValue, 7, 'עריכה שנייה בענן');

      // מכשיר אחר שינה מחיר, ואצלנו אין שינוי ממתין — השינוי הראשון חייב להיקלט
      await withRemoteApplyForTest(async () => { await db.products.where('id').equals(pid).modify((r) => { delete r.updatedAt; }); });
      table.set(sid, { ...table.get(sid), payload: { ...table.get(sid).payload, unitPrice: 20 }, updated_at: new Date(Date.now() + 2000).toISOString() });
      // ההגנה על שמירות בזמן משיכה רושמת לפעמים שליחה על העריכה שלמעלה; אז השינוי נקלט בסנכרון הבא, כמו במכשיר
      for (let i = 0; i < 5; i += 1) {
        await pullAllCollections({ full: true });
        local = await db.products.get(pid);
        if (local.unitPrice === 20) break;
        await flushSyncQueue();
      }
      assertEqual(`${local.unitPrice}|${local.shelfLifeValue}`, '20|7', 'שינוי מהענן נקלט בלי לאבד את השאר');

      // שינוי מהענן שהגיע כשיש אצלנו שליחה ממתינה — נדחה לרגע, ונקלט בשליחה הבאה
      table.set(sid, { ...table.get(sid), payload: { ...table.get(sid).payload, unitPrice: 22 }, updated_at: new Date(Date.now() + 3000).toISOString() });
      await db.syncQueue.add({ type: 'upsert', collection: 'products', localKey: String(pid), createdAt: new Date().toISOString(), status: 'pending' });
      await pullAllCollections({ full: true });
      await flushSyncQueue();
      await pullAllCollections({});
      local = await db.products.get(pid);
      assertEqual(`${local.unitPrice}|${local.shelfLifeValue}|${table.get(sid).payload.unitPrice}`, '22|7|22', 'השינוי לא אבד');

      // שני מכשירים שינו שדות שונים — שני השינויים נשארים
      table.set(sid, { ...table.get(sid), payload: { ...table.get(sid).payload, unitsPerCarton: 24 }, updated_at: new Date(Date.now() + 4000).toISOString() });
      await updateProductForTest(pid, { unitPrice: 21 });
      await wait(80);
      await flushSyncQueue();
      assertEqual(`${table.get(sid).payload.unitPrice}|${table.get(sid).payload.unitsPerCarton}`, '21|24', 'שני השינויים בענן');
    } finally {
      cloud.restore();
      noteServerClock(new Date().toUTCString());
      await saveLiveSyncSettings({ lastPullAt: null, cloudFirst: false });
    }
  });

  await testAsync('סנכרון חי — דחיפה באצווה, משיכה עם שעון מכשיר מוקדם, בלי כפילויות', async () => {
    await wait(500); // טיימרים של תור הסנכרון מבדיקות קודמות מסתיימים
    const cloud = installMockCloud();
    try {
      await flushSyncQueue();
      await db.syncQueue.clear();
      await saveLiveSyncSettings({ enabled: true, lastPullAt: null, lastError: null });

      // 1) שלוש קבוצות + שתי עריכות לאותה שורה → POST אחד עם 3 שורות
      const ids = [];
      for (const n of ['סנכ א', 'סנכ ב', 'סנכ ג']) ids.push(await addCategoryGroup(n));
      await db.categoryGroups.update(ids[0], { name: 'סנכ א1' });
      await db.categoryGroups.update(ids[0], { name: 'סנכ א2' });
      await wait(60);
      const pushed = await flushSyncQueue();
      await flushSyncQueue();
      const groupPosts = cloud.posts.filter((p) => p.table === 'sync_category_groups');
      assertEqual(groupPosts.length, 1, 'בקשה אחת לטבלה');
      assertEqual(groupPosts[0].count, 3, 'שורה אחת לכל קבוצה');
      assertEqual(pushed.flushed, 3);
      const cloudRows = [...cloud.tableOf('sync_category_groups').values()];
      assertOk(cloudRows.some((r) => r.payload.name === 'סנכ א2'), 'הגרסה האחרונה בענן');
      assertEqual(await db.syncQueue.where('status').anyOf('pending', 'error').count(), 0);

      // 2) הד של הדחיפה לא נחשב כשינוי במשיכה מצטברת
      await pullAllCollections({ full: true });
      const echo = await pullAllCollections({ full: false });
      assertEqual(echo.applied, 0, 'הד לא מוחל שוב');

      // 3) שעון המכשיר מקדים ב-10 דקות: שורה ממכשיר אחר עדיין מגיעה
      cloud.clockOffsetMs = -10 * 60 * 1000;
      await pullAllCollections({ full: false });
      assertOk(Math.abs(getServerClockOffsetMs() + 600000) <= 2000, 'היסט שעון נמדד');
      const remoteId = crypto.randomUUID();
      cloud.tableOf('sync_category_groups').set(remoteId, {
        id: remoteId, kitchen_id: 'yitzur', payload: { name: 'ממכשיר אחר', sortOrder: 99 },
        updated_at: cloud.serverNowISO(), deleted_at: null, device_id: 'other',
      });
      // שתי משיכות במקביל (טיימר + מיקוד חלון) — לא יוצרות כפילות
      await Promise.all([pullAllCollections({ full: false }), pullAllCollections({ full: false })]);
      const arrived = await db.categoryGroups.filter((g) => g.name === 'ממכשיר אחר').toArray();
      assertEqual(arrived.length, 1, 'השורה מהמכשיר האחר הגיעה פעם אחת');

      // 4) עריכה מקומית שעוד לא נדחפה לא נדרסת ע״י הענן
      // השעון חוזר להיות רגיל: עם שעון שמקדים, שורת הענן נראתה ישנה מהשורה כאן ונדחתה
      // רק לפי הזמן — וההגנה על עריכה שמחכה בתור בכלל לא נבדקה.
      cloud.clockOffsetMs = 0;
      noteServerClock(new Date().toUTCString());
      await wait(5);
      const meta = await getMetaByLocal('categoryGroups', String(ids[1]));
      const row = cloud.tableOf('sync_category_groups').get(meta.syncId);
      const oldInCloud = { ...row, payload: { ...row.payload, name: 'ישן מהענן' }, updated_at: cloud.serverNowISO() };
      assertOk(shouldApplyRemote(meta.updatedAt, oldInCloud.updated_at), 'שורת הענן חדשה מהסנכרון האחרון כאן');
      // קודם הענן ואחר כך העריכה: הדחיפה ברקע (200ms) יכולה לרוץ לפני המשיכה בשרת איטי.
      // בסדר הזה העריכה תמיד מאוחרת יותר, ולכן היא חייבת לנצח בכל תזמון.
      cloud.tableOf('sync_category_groups').set(meta.syncId, oldInCloud);
      await wait(5);
      await db.categoryGroups.update(ids[1], { name: 'עריכה מקומית' });
      // העריכה נכנסת לתור דרך טיימר + IndexedDB. או שהיא מחכה בתור, או שכבר נדחפה.
      for (let i = 0; i < 100; i++) {
        const queued = await db.syncQueue.where('status').equals('pending')
          .filter((op) => op.collection === 'categoryGroups' && String(op.localKey) === String(ids[1]))
          .count();
        if (queued || cloud.tableOf('sync_category_groups').get(meta.syncId).payload.name === 'עריכה מקומית') break;
        await wait(20);
      }
      await pullAllCollections({ full: true });
      await flushSyncQueue();
      assertEqual((await db.categoryGroups.get(ids[1])).name, 'עריכה מקומית');
      assertEqual(cloud.tableOf('sync_category_groups').get(meta.syncId).payload.name, 'עריכה מקומית');
    } finally {
      cloud.restore();
      noteServerClock(new Date().toUTCString());
      await saveLiveSyncSettings({ lastPullAt: null });
    }
  });

  await testAsync('getAllFlowsOverview — אחרי שחזור אותו תזרים עם מזהה קטגוריה שונה מופיע פעם אחת', async () => {
    await resetDatabase();
    await initDB();
    const oldCat = await db.categories.add({ name: 'שטרודל', sortOrder: 1 });
    const newCat = await db.categories.add({ name: 'שטרודל', sortOrder: 2 });
    const oldFlow = await db.flows.add({
      name: 'שטרודל תפוחים', categoryId: oldCat, categoryGroupId: null, sortOrder: 1,
    });
    const newFlow = await db.flows.add({
      name: 'שטרודל תפוחים', categoryId: newCat, categoryGroupId: null, sortOrder: 1, isDefault: true,
    });
    await db.flowSteps.bulkAdd([
      { flowId: oldFlow, name: 'לישה', sortOrder: 1 },
      { flowId: oldFlow, name: 'אפייה', sortOrder: 2 },
      { flowId: newFlow, name: 'לישה', sortOrder: 1 },
      { flowId: newFlow, name: 'מילוי', sortOrder: 2 },
      { flowId: newFlow, name: 'אפייה', sortOrder: 3 },
      { flowId: newFlow, name: 'צינון', sortOrder: 4 },
      { flowId: newFlow, name: 'ארוז', sortOrder: 5 },
      { flowId: newFlow, name: 'תיעוד ייצור', sortOrder: 6 },
    ]);

    const named = (await getAllFlowsOverview()).filter((f) => f.name === 'שטרודל תפוחים');
    assertEqual(named.length, 1, 'תזרים אחד ברשימה');
    assertEqual(Number(named[0].id), Number(newFlow), 'נשמר העותק עם יותר שלבים');
    const remaining = (await db.flows.toArray()).filter((f) => f.name === 'שטרודל תפוחים');
    assertEqual(remaining.length, 1, 'במכשיר נשאר תזרים אחד');

    const forOld = await getFlowsForCategory(oldCat);
    const forNew = await getFlowsForCategory(newCat);
    assertEqual(forOld.length, 1);
    assertEqual(forNew.length, 1);
    assertEqual(Number(forOld[0].id), Number(newFlow));
    assertEqual(Number(forNew[0].id), Number(newFlow));

    const lookup = await getFlowAliasLookup();
    assertEqual(Number(canonicalFlowIdForRun({ flowId: newFlow }, lookup)), Number(newFlow));
  });

  await testAsync('getProductsCatalogLayout — אחרי שחזור קבוצה/קטגוריה/מוצר מופיעים פעם אחת', async () => {
    await resetDatabase();
    await initDB();
    const oldGroup = await db.categoryGroups.add({ name: 'מאפים', sortOrder: 2 });
    const newGroup = await db.categoryGroups.add({ name: 'מאפים', sortOrder: 1 });
    const oldCat = await db.categories.add({ name: 'שטרודל', groupId: oldGroup, sortOrder: 2 });
    const newCat = await db.categories.add({ name: 'שטרודל', groupId: newGroup, sortOrder: 1 });
    await db.products.bulkAdd([
      { name: 'שטרודל תפוחים 30', categoryId: oldCat, active: true, sortOrder: 2 },
      { name: 'שטרודל תפוחים 30', categoryId: newCat, active: true, sortOrder: 1 },
      { name: 'שטרודל תפוחים 50', categoryId: newCat, active: true, sortOrder: 2 },
    ]);
    const layout = await getProductsCatalogLayout();
    assertEqual(layout.groups.length, 1, 'קבוצה אחת');
    assertEqual(Number(layout.groups[0].id), Number(newGroup));
    assertEqual(layout.groups[0].categories.length, 1, 'קטגוריה אחת');
    assertEqual(Number(layout.groups[0].categories[0].id), Number(newCat));
    const names = layout.groups[0].categories[0].products.map((p) => p.name).sort();
    assertEqual(names.join(','), 'שטרודל תפוחים 30,שטרודל תפוחים 50');
  });

  await testAsync('מחסן — לחיצה על הכל מציגה חומרים מכל הקטגוריות', async () => {
    await resetDatabase();
    await initDB();
    const dryId = await addSupplierCategory('יבש');
    const packId = await addSupplierCategory('אריזות', { isPackaging: true });
    await addRawMaterial({ supplierCategoryId: dryId, name: 'קמח לחם', unit: 'ק"ג', unitPrice: 10 });
    await addRawMaterial({ supplierCategoryId: packId, name: 'קרטון עוגה', unit: 'חבילה', unitPrice: 2 });
    const { renderSuppliers } = await import('../js/screens/suppliers.js?v=822');
    const subtitle = document.createElement('p');
    subtitle.id = 'page-subtitle';
    document.body.appendChild(subtitle);
    const container = document.createElement('div');
    container.id = 'main-content';
    container.dataset.supplierTab = 'catalog';
    container.dataset.matCat = String(dryId);
    document.body.appendChild(container);
    try {
      await renderSuppliers(container);
      const rowsBefore = [...container.querySelectorAll('.catalog-material-row')].map((el) => el.textContent);
      assertOk(rowsBefore.some((t) => t.includes('קמח לחם')), 'מקטגוריה יבש');
      assertOk(!rowsBefore.some((t) => t.includes('קרטון עוגה')), 'אריזות מוסתרות לפני הכל');
      const allBtn = container.querySelector('[data-catalog-cat="all"]');
      assertOk(allBtn, 'כפתור הכל');
      allBtn.click();
      for (let i = 0; i < 40; i++) {
        if (container.querySelector('[data-catalog-cat="all"]')?.classList.contains('active')) break;
        await wait(50);
      }
      assertEqual(container.dataset.matCat, 'all');
      assertOk(container.querySelector('[data-catalog-cat="all"]')?.classList.contains('active'), 'הכל מסומן');
      const rowsAfter = [...container.querySelectorAll('.catalog-material-row')].map((el) => el.textContent);
      assertOk(rowsAfter.some((t) => t.includes('קמח לחם')));
      assertOk(rowsAfter.some((t) => t.includes('קרטון עוגה')), 'אחרי הכל רואים גם אריזות');
    } finally {
      container.remove();
      subtitle.remove();
    }
  });

  await testAsync('סריקת חשבונית — «קמח 25 ק״ג» לשק: האריזה מתעדכנת ל-25 ק״ג, המחיר לק״ג נשאר נכון', async () => {
    const catId = await addSupplierCategory('חשבונית ק״ג בדיקה');
    const supId = await addSupplier({ categoryId: catId, name: 'טחנה' });
    const flourId = await addRawMaterial({ supplierCategoryId: catId, name: 'קמח לבן', unit: 'ק"ג', unitPrice: 3, packageWeightGrams: 1000, supplierId: supId });
    await applyInvoiceLineForTest(
      { action: 'link', materialId: flourId, name: 'קמח 25 ק״ג', unit: 'שק', quantity: 2, unitPrice: 100, priceBasis: 'per_package' },
      { supplierId: supId, supplierCategoryId: catId, updatePrice: true },
    );
    const flour = await db.rawMaterials.get(flourId);
    assertEqual(flour.packageWeightGrams, 25000, 'האריזה לפי החשבונית');
    assertEqual(flour.unitPrice, 100, '₪100 לשק של 25 ק״ג = ₪4 לק״ג (ולא ₪100 לק״ג)');
  });

  await testAsync('סריקה ישנה — תיקון שיוך: השם יורד מהחומר הקודם, נכנס לחדש, והסריקה מתעדכנת', async () => {
    const catId = await addSupplierCategory('תיקון סריקה בדיקה');
    const supId = await addSupplier({ categoryId: catId, name: 'ספק תיקון' });
    const wrongId = await addRawMaterial({ supplierCategoryId: catId, name: 'סוכר בדיקת תיקון', unit: 'ק"ג', unitPrice: 5, supplierId: supId });
    const rightId = await addRawMaterial({ supplierCategoryId: catId, name: 'סוכר חום בדיקת תיקון', unit: 'ק"ג', unitPrice: 0 });
    const line = { action: 'link', materialId: wrongId, name: 'סוכר חום 1 ק״ג', unit: 'יח', quantity: 2, unitPrice: 9, priceBasis: 'per_package', packageWeightKg: 1 };
    await applyInvoiceLineForTest(line, { supplierId: supId, supplierCategoryId: catId });
    const scanId = await saveInvoiceScanForTest({ supplierId: supId, supplierName: 'ספק תיקון', invoiceNumber: 'T1', lines: [line] });
    let wrong = await db.rawMaterials.get(wrongId);
    assertOk((wrong.synonyms || []).includes('סוכר חום 1 ק״ג'), 'בסריקה השגויה השם נוסף לחומר הלא נכון');

    const scan = await getInvoiceScanForTest(scanId);
    const fixed = { ...line, materialId: rightId, savedLineId: scan.lines[0].id };
    assertOk(await detachInvoiceNameForTest(wrongId, line.name), 'השם הוסר מהחומר הקודם');
    await applyInvoiceLineForTest(fixed, { supplierId: supId, supplierCategoryId: catId });
    await updateInvoiceScanForTest(scanId, { supplierId: supId, supplierName: 'ספק תיקון', lines: [fixed] });

    wrong = await db.rawMaterials.get(wrongId);
    assertOk(!(wrong.synonyms || []).includes('סוכר חום 1 ק״ג'));
    assertEqual(wrong.unitPrice, 5, 'מחיר החומר הקודם לא נגע');
    const right = await db.rawMaterials.get(rightId);
    assertEqual(right.unitPrice, 9, 'החומר הנכון קיבל מחיר מהחשבונית');
    const after = await getInvoiceScanForTest(scanId);
    assertEqual(after.lines.length, 1, 'לא נוספו שורות');
    assertEqual(Number(after.lines[0].materialId), Number(rightId), 'הסריקה זוכרת את השיוך המתוקן');
    assertOk(after.editedAt, 'סומן שתוקן');
  });

  await testAsync('סריקה שמורה — קליטה למחסן אחר כך: ממתינה, תאריך ייצור נשמר, ושורה שנקלטה לא נקלטת שוב', async () => {
    const inv = await import('../js/inventory-db.js?v=822');
    const catId = await addSupplierCategory('קליטה מאוחרת בדיקה');
    const supId = await addSupplier({ categoryId: catId, name: 'ספק קליטה מאוחרת' });
    const flourId = await addRawMaterial({ supplierCategoryId: catId, name: 'קמח קליטה מאוחרת', unit: 'ק"ג', unitPrice: 4, supplierId: supId });
    const oilId = await addRawMaterial({ supplierCategoryId: catId, name: 'שמן קליטה מאוחרת', unit: 'ק"ג', unitPrice: 9, supplierId: supId });
    const lines = [
      { action: 'link', materialId: flourId, name: 'קמח 25 ק״ג', unit: 'יח', quantity: 2, unitPrice: 100, priceBasis: 'per_package', packageWeightKg: 25 },
      { action: 'link', materialId: oilId, name: 'שמן 10 ק״ג', unit: 'יח', quantity: 1, unitPrice: 90, priceBasis: 'per_package', packageWeightKg: 10 },
      { action: 'skip', name: 'הובלה', unit: '', quantity: 1, unitPrice: 50 },
    ];
    const scanId = await saveInvoiceScanForTest({ supplierId: supId, supplierName: 'ספק קליטה מאוחרת', invoiceNumber: 'R77', lines });
    await setScanReceiveStatusForTest(scanId, 'pending');
    let info = await listScanReceiveLinesForTest(scanId);
    assertEqual(info.scan.receiveStatus, 'pending', 'הסריקה זוכרת שממתינה לקליטה');
    assertEqual(info.items.length, 2, 'שורה שדולגה לא מוצעת לקליטה');
    assertOk(info.items.every((x) => !x.received));

    const res = await inv.receiveInventoryLot({
      rawMaterialId: flourId, qty: 50, unit: 'ק"ג', packagingBatchNumber: 'F-9',
      productionDate: '2026-12-01', expiresAt: '2027-06-01', supplierId: supId, invoiceNumber: 'R77',
      reason: 'קליטה מחשבונית R77',
    });
    await markScanLineReceivedForTest(info.items[0].lineId, { qty: 50, unit: 'ק"ג', lotId: res.lotId });
    const lot = await db.activeLots.get(res.lotId);
    assertEqual(`${lot.productionDate}|${lot.expiresAt}`, '2026-12-01|2027-06-01', 'תאריך ייצור נשמר לצד התוקף');

    info = await listScanReceiveLinesForTest(scanId);
    assertEqual(info.items.filter((x) => x.received).length, 1, 'רק הקמח סומן כנקלט');
    assertEqual(Number(info.items.find((x) => x.received).materialId), Number(flourId));
    await setScanReceiveStatusForTest(scanId, 'done');
    assertEqual((await getInvoiceScanForTest(scanId)).receiveStatus, 'done');

    // תאריך ייצור בלבד, בלי lot ובלי תוקף — עדיין נשמר על מנה
    const onlyProd = await inv.receiveInventoryLot({ rawMaterialId: oilId, qty: 10, unit: 'ק"ג', productionDate: '2026-11-30' });
    assertEqual((await db.activeLots.get(onlyProd.lotId)).productionDate, '2026-11-30');
  });

  await testAsync('סריקה ישנה (לפני הסימון) — קליטה קודמת מזוהה לפי תנועת המלאי של החשבונית', async () => {
    const inv = await import('../js/inventory-db.js?v=822');
    const catId = await addSupplierCategory('קליטה ישנה בדיקה');
    const supId = await addSupplier({ categoryId: catId, name: 'ספק קליטה ישנה' });
    const sugarId = await addRawMaterial({ supplierCategoryId: catId, name: 'סוכר קליטה ישנה', unit: 'ק"ג', unitPrice: 4, supplierId: supId });
    const line = { action: 'link', materialId: sugarId, name: 'סוכר', unit: 'ק"ג', quantity: 25, unitPrice: 4 };
    const scanId = await saveInvoiceScanForTest({ supplierId: supId, supplierName: 'ספק קליטה ישנה', invoiceNumber: 'OLD5', lines: [line] });
    await inv.receiveInventoryLot({ rawMaterialId: sugarId, qty: 25, unit: 'ק"ג', reason: 'קליטה מחשבונית OLD5' });
    const info = await listScanReceiveLinesForTest(scanId);
    assertOk(info.items[0].received?.legacy, 'הקליטה הישנה מזוהה — לא מוצע לקלוט שוב');
  });

  await testAsync('סריקת חשבונית — שיוך לחומר בלי מחיר (מייבוא מתכון) ממלא את המחיר', async () => {
    const catId = await addSupplierCategory('חשבונית בלי מחיר בדיקה');
    const supId = await addSupplier({ categoryId: catId, name: 'ספק תמציות' });
    const id = await addRawMaterial({ supplierCategoryId: catId, name: 'תמצית וניל בדיקה', unit: 'ק"ג', unitPrice: 0 });
    await applyInvoiceLineForTest(
      { action: 'link', materialId: id, name: 'תמצית וניל 1 ק״ג', unit: 'יח', quantity: 3, unitPrice: 40, priceBasis: 'per_package', packageWeightKg: 1 },
      { supplierId: supId, supplierCategoryId: catId, updatePrice: false },
    );
    const m = await db.rawMaterials.get(id);
    assertEqual(m.unitPrice, 40, 'המחיר מהחשבונית נכנס');
    assertEqual(Number(m.supplierId), Number(supId), 'הספק שויך');
  });

  await testAsync('מק״טים — חשבונית עם מק״ט נוסף מעדכנת רק אותו, ואפשר להפוך לראשי', async () => {
    const km = await import('../js/kitchen-db.js?v=822');
    const catId = await addSupplierCategory('מק״טים בדיקה');
    const supId = await addSupplier({ categoryId: catId, name: 'ספק מק״טים' });
    const id = await addRawMaterial({
      supplierCategoryId: catId, name: 'סוכר בדיקה', unit: 'ק"ג', unitPrice: 100, packageWeightGrams: 25000, supplierId: supId, sku: 'S25',
    });
    await updateRawMaterial(id, { skuVariants: [{ sku: 'S1', packageWeightGrams: 1000, unitPrice: 5 }] });
    await applyInvoiceLineForTest(
      { action: 'link', materialId: id, sku: 'S1', name: 'סוכר לבן 1 ק״ג', unit: 'יח', unitPrice: 6, priceBasis: 'per_package' },
      { supplierId: supId, supplierCategoryId: catId, updatePrice: true, invoiceDate: '2026-12-10', invoiceNumber: 'A77' },
    );
    let m = await db.rawMaterials.get(id);
    assertEqual(m.unitPrice, 100, 'המחיר שבמתכונים לא השתנה');
    assertEqual(m.skuVariants[0].unitPrice, 6, 'המק״ט הנוסף עודכן');
    assertEqual(m.skuVariants[0].invoiceName, 'סוכר לבן 1 ק״ג');
    assertEqual(m.skuVariants[0].lastPurchaseAt, '2026-12-10');
    assertEqual(m.skuVariants[0].lastInvoiceNumber, 'A77');
    await km.promoteSkuVariantToPrimary(id, 0);
    m = await db.rawMaterials.get(id);
    assertEqual(m.sku, 'S1');
    assertEqual(m.unitPrice, 6);
    assertEqual(m.packageWeightGrams, 1000);
    assertEqual(m.lastPurchaseAt, '2026-12-10');
    assertEqual(m.skuVariants.length, 1);
    assertEqual(m.skuVariants[0].sku, 'S25', 'הראשי הקודם עבר לנוספים');
    assertEqual(m.skuVariants[0].unitPrice, 100);
  });

  await testAsync('מק״טים — מק״ט חדש בחשבונית נוסף לחומר קיים בלי לשנות את מחיר המתכונים', async () => {
    const catId = await addSupplierCategory('מק״ט חדש בדיקה');
    const supId = await addSupplier({ categoryId: catId, name: 'ספק מק״ט חדש' });
    const id = await addRawMaterial({
      supplierCategoryId: catId, name: 'קמח בדיקה', unit: 'ק"ג', unitPrice: 100, packageWeightGrams: 25000, supplierId: supId, sku: 'F25',
    });
    await applyInvoiceLineForTest(
      { action: 'link', materialId: id, sku: 'F10', name: 'קמח 10 ק״ג', unit: 'שק', unitPrice: 45, priceBasis: 'per_package', price: { status: 'mismatch' } },
      { supplierId: supId, supplierCategoryId: catId, updatePrice: true, invoiceDate: '2026-12-12', invoiceNumber: 'B9' },
    );
    const m = await db.rawMaterials.get(id);
    assertEqual(m.sku, 'F25');
    assertEqual(m.unitPrice, 100, 'מחיר המתכונים לא השתנה');
    assertEqual(m.skuVariants.length, 1);
    assertEqual(m.skuVariants[0].sku, 'F10');
    assertEqual(m.skuVariants[0].packageWeightGrams, 10000);
    assertEqual(m.skuVariants[0].unitPrice, 45);
    assertEqual(m.skuVariants[0].invoiceName, 'קמח 10 ק״ג');
    assertEqual(m.skuVariants[0].lastPurchaseAt, '2026-12-12');
    assertEqual(m.skuVariants[0].lastInvoiceNumber, 'B9');
  });

  await testAsync('מק״טים — מק״ט זהה: הכמות באריזה מהחשבונית נשמרת (ראשי ונוסף), המחיר לק״ג נשמר', async () => {
    const catId = await addSupplierCategory('אריזה מחשבונית בדיקה');
    const supId = await addSupplier({ categoryId: catId, name: 'ספק אריזות בדיקה' });
    // ראשי: אותו מחיר לק״ג, אריזה אחרת — בלי סימון «עדכן מחיר»
    const a = await addRawMaterial({
      supplierCategoryId: catId, name: 'שקדים בדיקה', unit: 'ק"ג', unitPrice: 150, packageWeightGrams: 10000, supplierId: supId, sku: 'PK10',
    });
    const resA = await applyInvoiceLineForTest(
      { action: 'link', materialId: a, sku: 'PK10', name: 'שקדים 25 ק״ג', unit: 'ק"ג', quantity: 25, unitPrice: 15, priceBasis: 'per_kg', packageWeightKg: 25, price: { status: 'match' } },
      { supplierId: supId, supplierCategoryId: catId, updatePrice: false },
    );
    let m = await db.rawMaterials.get(a);
    assertEqual(m.packageWeightGrams, 25000, 'האריזה מהחשבונית');
    assertEqual(m.unitPrice, 375, '₪15 × 25 ק״ג');
    assertOk(resA.packUpdated?.primary, 'מדווח שהאריזה עודכנה');

    // מחיר לא תואם ובחרו לא לעדכן מחיר → האריזה מתעדכנת, המחיר לק״ג השמור לא משתנה
    const b = await addRawMaterial({
      supplierCategoryId: catId, name: 'אגוזים בדיקה', unit: 'ק"ג', unitPrice: 150, packageWeightGrams: 10000, supplierId: supId, sku: 'NT10',
    });
    await applyInvoiceLineForTest(
      { action: 'link', materialId: b, sku: 'NT10', name: 'אגוזים 25 ק״ג', unit: 'שק', quantity: 1, unitPrice: 500, priceBasis: 'per_package', packageWeightKg: 25, price: { status: 'mismatch' } },
      { supplierId: supId, supplierCategoryId: catId, updatePrice: false },
    );
    m = await db.rawMaterials.get(b);
    assertEqual(`${m.packageWeightGrams}/${m.unitPrice}`, '25000/375', '₪15 לק״ג נשאר');

    // מק״ט נוסף זהה → רק השורה שלו מתעדכנת
    const c = await addRawMaterial({
      supplierCategoryId: catId, name: 'צימוקים בדיקה', unit: 'ק"ג', unitPrice: 100, packageWeightGrams: 10000, supplierId: supId, sku: 'RS10',
    });
    await updateRawMaterial(c, { skuVariants: [{ sku: 'RS1', packageWeightGrams: 1000, unitPrice: 12 }] });
    await applyInvoiceLineForTest(
      { action: 'link', materialId: c, sku: 'RS1', name: 'צימוקים 2 ק״ג', unit: 'יח', quantity: 3, unitPrice: 22, priceBasis: 'per_package', packageWeightKg: 2, price: { status: 'mismatch' } },
      { supplierId: supId, supplierCategoryId: catId, updatePrice: true },
    );
    m = await db.rawMaterials.get(c);
    assertEqual(`${m.packageWeightGrams}/${m.unitPrice}`, '10000/100', 'הראשי לא השתנה');
    assertEqual(`${m.skuVariants[0].packageWeightGrams}/${m.skuVariants[0].unitPrice}`, '2000/22', 'המק״ט הנוסף לפי החשבונית');
    assertEqual(m.skuVariants.length, 1, 'לא נפתחה שורה נוספת');
  });

  await testAsync('אריזות — יח׳ בקרטון מהחשבונית נשמרות (מק״ט זהה), המחיר ליחידה נשאר נכון; חדש נפתח עם יח׳ בקרטון', async () => {
    const M = await import('../js/invoice-match.js?v=822');
    const packCat = await addSupplierCategory('אריזות יח׳ בדיקה', { isPackaging: true });
    const supId = await addSupplier({ categoryId: packCat, name: 'ספק קופסאות בדיקה' });
    const cats = await getSupplierCategories();
    const id = await addRawMaterial({
      supplierCategoryId: packCat, name: 'קופסת בדיקה', unit: 'קרטון', unitPrice: 105, packUnitsCount: 300, supplierId: supId, sku: 'BX1',
    });
    const line = { action: 'link', materialId: id, sku: 'BX1', name: 'קופסת בדיקה 400 יח׳ בקרטון', unit: 'יח', quantity: 800, unitPrice: 0.35, priceBasis: 'per_unit', unitsPerPackage: 400, materialKind: 'packaging' };
    const cmp = M.compareInvoicePrice(line, await db.rawMaterials.get(id));
    assertEqual(cmp.status, 'match', '0.35 ליחידה = ₪105 ÷ 300');
    const res = await applyInvoiceLineForTest({ ...line, price: cmp }, { supplierId: supId, categories: cats, updatePrice: false });
    let m = await db.rawMaterials.get(id);
    assertEqual(`${m.packUnitsCount}/${m.unitPrice}`, '400/140', '400 יח׳ × ₪0.35 = ₪140 לקרטון');
    assertOk(res.packUpdated?.packUnitsCount === 400);
    // עליית מחיר ליחידה מזוהה (אגורות)
    assertEqual(M.compareInvoicePrice({ ...line, unitPrice: 0.42 }, m).status, 'mismatch');

    const created = await applyInvoiceLineForTest(
      { action: 'create', name: 'מכסה בדיקה', sku: 'LD1', unit: 'קרטון', quantity: 2, unitPrice: 250, priceBasis: 'per_package', unitsPerPackage: 1000, materialKind: 'packaging', supplierCategoryId: packCat },
      { supplierId: supId, categories: cats },
    );
    m = await db.rawMaterials.get(created.materialId);
    assertEqual(`${m.packUnitsCount}/${m.unitPrice}`, '1000/250');
  });

  await testAsync('פרופיל מק״ט — עריכת ראשי (מחיר להיסטוריה), נוסף, חדש, כפול נחסם, מחיקה; אריזה עם יח׳ בקרטון לכל מק״ט', async () => {
    const km = await import('../js/kitchen-db.js?v=822');
    const catId = await addSupplierCategory('פרופיל מק״ט בדיקה');
    const supId = await addSupplier({ categoryId: catId, name: 'ספק פרופיל מק״ט' });
    const id = await addRawMaterial({ supplierCategoryId: catId, name: 'סולת בדיקה', unit: 'ק"ג', unitPrice: 100, packageWeightGrams: 25000, supplierId: supId, sku: 'SL25' });
    await km.saveMaterialSkuLine(id, -1, { sku: 'SL25', invoiceName: 'סולת דורום 25', packageWeightGrams: 25000, unitPrice: 110 });
    let m = await db.rawMaterials.get(id);
    assertEqual(`${m.unitPrice}|${m.invoiceName}`, '110|סולת דורום 25', 'ראשי: מחיר ושם מסחרי');
    const hist = await db.rawMaterialPriceHistory.where('rawMaterialId').equals(id).toArray();
    assertOk(hist.some((h) => Number(h.price) === 110), 'המחיר נרשם בהיסטוריה');
    await km.saveMaterialSkuLine(id, null, { sku: 'SL1', invoiceName: 'סולת 1 ק״ג', packageWeightGrams: 1000, unitPrice: 7 });
    m = await db.rawMaterials.get(id);
    assertEqual(m.skuVariants.length, 1);
    assertEqual(`${m.skuVariants[0].sku}|${m.skuVariants[0].packageWeightGrams}|${m.skuVariants[0].unitPrice}`, 'SL1|1000|7');
    let blocked = false;
    try { await km.saveMaterialSkuLine(id, null, { sku: 'SL25', unitPrice: 1 }); } catch { blocked = true; }
    assertOk(blocked, 'מק״ט קיים לא נוסף פעמיים');
    await km.saveMaterialSkuLine(id, 0, { sku: 'SL1', invoiceName: 'סולת 1 ק״ג', packageWeightGrams: 1000, unitPrice: 8 });
    m = await db.rawMaterials.get(id);
    assertEqual(`${m.unitPrice}/${m.skuVariants[0].unitPrice}`, '110/8', 'מק״ט נוסף לא נוגע במחיר הראשי');
    await km.removeMaterialSkuVariant(id, 0);
    m = await db.rawMaterials.get(id);
    assertEqual((m.skuVariants || []).length, 0, 'נמחק');

    // אריזה: יח׳ בקרטון לכל מק״ט, «לראשי» לוקח את היחידות שלו
    const packCat = await addSupplierCategory('אריזות פרופיל בדיקה', { isPackaging: true });
    const pid = await addRawMaterial({ supplierCategoryId: packCat, name: 'כוס בדיקה', unit: 'קרטון', unitPrice: 100, packUnitsCount: 500, supplierId: supId, sku: 'CP5' });
    await km.saveMaterialSkuLine(pid, null, { sku: 'CP10', packUnitsCount: 1000, unitPrice: 180 });
    m = await db.rawMaterials.get(pid);
    assertEqual(m.skuVariants[0].packUnitsCount, 1000, 'יח׳ בקרטון במק״ט נוסף');
    assertEqual(km.getMaterialSkuLines(m)[0].packUnitsCount, 500, 'יח׳ בקרטון בראשי');
    await km.promoteSkuVariantToPrimary(pid, 0);
    m = await db.rawMaterials.get(pid);
    assertEqual(`${m.sku}|${m.packUnitsCount}|${m.unitPrice}`, 'CP10|1000|180');
    assertEqual(`${m.skuVariants[0].sku}|${m.skuVariants[0].packUnitsCount}`, 'CP5|500', 'הראשי הקודם עבר לנוספים עם היחידות שלו');

    // חשבונית על מק״ט נוסף של אריזה → היחידות והמחיר שלו בלבד
    const cats = await getSupplierCategories();
    await applyInvoiceLineForTest(
      { action: 'link', materialId: pid, sku: 'CP5', name: 'כוס 600 יח׳', unit: 'קרטון', quantity: 1, unitPrice: 120, priceBasis: 'per_package', unitsPerPackage: 600, materialKind: 'packaging', price: { status: 'unknown' } },
      { supplierId: supId, categories: cats },
    );
    m = await db.rawMaterials.get(pid);
    assertEqual(`${m.skuVariants[0].packUnitsCount}|${m.skuVariants[0].unitPrice}`, '600|120', 'המק״ט הנוסף עודכן');
    assertEqual(`${m.packUnitsCount}|${m.unitPrice}`, '1000|180', 'הראשי לא השתנה');
  });

  await testAsync('בדיקה מול החשבוניות — «תקן» מעדכן את המק״ט ומוחק כפול; אריזה ישנה בלי packagingKind מקבלת יח׳ בקרטון', async () => {
    const A = await import('../js/invoice-scan-audit.js?v=822');
    const catId = await addSupplierCategory('בדיקה מול חשבוניות');
    const packCat = await addSupplierCategory('אריזות בדיקה מול חשבוניות', { isPackaging: true });
    const supId = await addSupplier({ categoryId: catId, name: 'ספק בדיקה מול חשבוניות' });
    const egg = await addRawMaterial({ supplierCategoryId: catId, name: 'ביצי בדיקה מול', unit: 'ק"ג', unitPrice: 155, packageWeightGrams: 10000, supplierId: supId, sku: 'E52' });
    await updateRawMaterial(egg, { skuVariants: [{ sku: 'E52', packageWeightGrams: 2000, unitPrice: 31 }] });
    const paper = await addRawMaterial({ supplierCategoryId: packCat, name: 'נייר בדיקה מול', unit: 'קרטון', unitPrice: 0.13, supplierId: supId });
    await db.rawMaterials.update(paper, { packagingKind: null, packUnitsCount: null });
    const scanId = await saveInvoiceScanForTest({ supplierId: supId, supplierName: 'ספק בדיקה מול חשבוניות', invoiceNumber: 'Z1', invoiceDate: '2026-12-10', lines: [
      { action: 'link', materialId: egg, sku: 'E52', name: 'מעורב 2 ק״ג', packageWeightKg: 2, unitPrice: 15.5, priceBasis: 'per_kg' },
      { action: 'link', materialId: paper, sku: 'NP1', name: 'נייר (א.1000)', unitPrice: 0.14, priceBasis: 'per_unit' },
    ] });
    assertOk(scanId);
    let issues = (await A.loadScanAudit()).filter((x) => [egg, paper].includes(x.materialId));
    assertEqual(issues.length, 2);
    for (const it of issues) await A.applyScanAuditIssue(it);
    const e = await db.rawMaterials.get(egg);
    assertEqual(`${e.sku}|${e.packageWeightGrams}|${e.unitPrice}|${(e.skuVariants || []).length}`, 'E52|2000|31|0');
    const p = await db.rawMaterials.get(paper);
    assertEqual(`${p.sku}|${p.packUnitsCount}|${p.unitPrice}`, 'NP1|1000|140');
    issues = (await A.loadScanAudit()).filter((x) => [egg, paper].includes(x.materialId));
    assertEqual(issues.length, 0, 'אחרי התיקון — הכל תואם');
  });

  await testAsync('מתכון — שתי ברירות מחדל שנשארו מהסנכרון: מוצגת אחת, והבחירה מתקנת', async () => {
    const K = await import('../js/kitchen-db.js?v=822');
    const rid = await db.recipes.add({ name: 'מי סוכר 701', sortOrder: 1 });
    const v1 = await db.recipeVersions.add({ recipeId: rid, name: 'גרסה 1', sortOrder: 1, isDefault: true, createdAt: '2026-08-06T00:00:00Z' });
    const v2 = await db.recipeVersions.add({ recipeId: rid, name: 'גרסה 2', sortOrder: 2, isDefault: true, createdAt: '2026-12-13T00:00:00Z' });
    await db.recipeIngredients.add({ recipeId: rid, recipeVersionId: v1, name: 'סוכר', quantity: 1, unit: 'ק"ג' });
    await db.recipeIngredients.add({ recipeId: rid, recipeVersionId: v2, name: 'סוכר', quantity: 1.5, unit: 'ק"ג' });
    const recipe = await K.getRecipe(rid);
    assertEqual(recipe.ingredients[0].quantity, 1.5, 'הייצור לפי החדשה');
    assertEqual(recipe.versions.filter((v) => v.isDefault).length, 1, 'כוכב אחד');
    await K.setDefaultRecipeVersion(rid, v1);
    assertEqual((await K.getRecipe(rid)).activeVersionId, v1, 'אפשר לחזור לישנה');
    const raw = await db.recipeVersions.where('recipeId').equals(rid).toArray();
    assertEqual(raw.filter((v) => v.isDefault).map((v) => v.id).join(), String(v1), 'גם הרישום עצמו תוקן');
    // הסימון הכפול חוזר מהענן — הבחירה האחרונה עדיין קובעת
    await db.recipeVersions.update(v2, { isDefault: true });
    assertEqual((await K.getRecipe(rid)).activeVersionId, v1);
    assertEqual(v2 > 0, true);
  });

  await testAsync('ספקים — «ייבוא ממתכונים»: החומרים עוברים, הפרטים והקישור למתכון נשארים', async () => {
    const G = await import('../js/material-groups.js?v=822');
    const K = await import('../js/kitchen-db.js?v=822');
    const imp = await K.findOrCreateImportMaterialsCategory();
    const sup = await db.suppliers.add({ name: 'ספק 701' });
    const a = await db.rawMaterials.add({ name: 'ביצים 701', supplierCategoryId: imp, supplierId: sup, unitPrice: 31, groupId: 'raw-dairy', groupRole: 'raw' });
    const b = await db.rawMaterials.add({ name: 'קרטון 701', supplierCategoryId: imp, unitPrice: 2, groupRole: 'packaging' });
    const c = await db.rawMaterials.add({ name: 'תמצית 701', supplierCategoryId: imp });
    assertOk(await G.moveImportedMaterials() >= 3);
    const cats = new Map((await db.supplierCategories.toArray()).map((x) => [x.id, x]));
    const catOf = async (id) => cats.get((await db.rawMaterials.get(id)).supplierCategoryId);
    assertOk(/^חומרי גלם/.test((await catOf(a)).name), 'חומר גלם');
    assertOk((await catOf(b)).isPackaging, 'אריזה לאריזות');
    assertOk(/^חומרי גלם/.test((await catOf(c)).name), 'בלי קבוצה — חומרי גלם');
    const row = await db.rawMaterials.get(a);
    assertEqual(`${row.unitPrice}|${row.supplierId}|${row.groupId}`, `31|${sup}|raw-dairy`);
    assertEqual(await G.moveImportedMaterials(), 0, 'לחיצה שנייה לא עושה כלום');
    await db.rawMaterials.update(c, { supplierCategoryId: imp });
    await G.ensureMaterialGroups();
    await G.assignMaterialGroup(c, (await G.getMaterialGroups()).find((g) => g.role === 'raw').id);
    assertOk(/^חומרי גלם/.test((await catOf(c)).name), 'שיוך לקבוצה מוציא מהייבוא');
  });

  await testAsync('תזרים חומר — תוספת של מתכון (מרגרינה) נכנסת, והקיים לא משתנה', async () => {
    const PM = await import('../js/process-materials.js?v=822');
    const rid = await db.recipes.add({ name: 'בצק 701', sortOrder: 1 });
    await db.recipeIngredients.add({ recipeId: rid, name: 'קמח 701', quantity: 50, unit: 'ק"ג' });
    const flowId = await PM.createProcessFlow({ name: 'תזרים בצק 701', recipeId: rid });
    const before = (await db.flows.get(flowId)).materials;
    assertEqual(before.length, 1);
    const add = await db.recipes.add({ name: 'תוספת מרגרינה 701', parentRecipeId: rid, sortOrder: 1 });
    await db.recipeIngredients.add({ recipeId: add, name: 'מרגרינה 701', quantity: 22, unit: 'ק"ג' });
    assertOk(await PM.refreshFlowMaterials(flowId), 'יש מה לעדכן');
    const after = (await db.flows.get(flowId)).materials;
    assertEqual(after[0].id, before[0].id, 'מספרי המנה של הקיים נשמרים');
    assertEqual(`${after[1].name}|${after[1].quantity}|${after[1].kind}`, 'מרגרינה 701|22|recipe');
    assertOk(!(await PM.refreshFlowMaterials(flowId)), 'לא מוסיף פעמיים');
    const fresh = await PM.materialsFromRecipe(rid);
    assertEqual(fresh.length, 2, 'תזרים חדש מקבל את שניהם');
    const run = await db.productionRuns.add({ flowId, flowKind: 'process', processBatchCode: 'P-26353-99', status: 'active' });
    const pre = await PM.processEndQuantityPreview(await db.productionRuns.get(run));
    assertEqual(pre.recipeKg, 72, 'המרגרינה נספרת פעם אחת');
    assertEqual(pre.materials.length, 0, 'ולא מבקשים ק״ג נוסף');
    await db.productionRuns.delete(run);
    await PM.deleteProcessFlow(flowId);
  });

  await testAsync('815: תזרים חומר עובד לפי גרסת ברירת המחדל של המתכון, ומספרי מנה ישנים נשמרים', async () => {
    const PM = await import('../js/process-materials.js?v=822');
    const K = await import('../js/kitchen-db.js?v=822');
    const A = await import('../js/auto-lots.js?v=822');
    const T = await import('../js/trace-chain.js?v=822');
    const rid = await db.recipes.add({ name: 'סולת 815', sortOrder: 1 });
    for (const [name, quantity] of [['קמח 815', 6], ['שקדים 815', 1], ['תמצית 815', 11]]) await db.recipeIngredients.add({ recipeId: rid, name, quantity, unit: 'ק"ג' });
    const flowId = await PM.createProcessFlow({ name: 'תזרים סולת 815', recipeId: rid });
    const supplier = { id: 'sup815', kind: 'supplier', name: 'קישוט 815', quantity: null, unit: '' };
    const start = await db.flows.get(flowId);
    await db.flows.update(flowId, { materials: [...start.materials.map((m) => (m.name === 'תמצית 815' ? { ...m, pullFlowId: 99815, pullFlowName: 'מקור 815' } : m)), supplier] });
    await PM.addProcessStep(flowId, { name: 'מיקסר', processType: 'plain' });
    const idOf = (flow, name) => flow.materials.find((m) => m.name === name)?.id;
    const almond = idOf(start, 'שקדים 815');
    const oldRun = await db.productionRuns.add({ flowId, flowKind: 'process', date: '2026-12-01', processBatchCode: 'P-26335-81', status: 'completed', materialLots: [{ materialId: almond, lots: [{ id: 'x', code: 'ALM-815' }] }] });

    const list = (flow) => flow.materials.map((m) => `${m.name}:${m.quantity ?? ''}`).join('|');
    const v2 = [{ name: 'קמח 815', quantity: 7, unit: 'ק"ג' }, { name: 'מים 815', quantity: 5, unit: 'ליטר' }, { name: 'תמצית 815', quantity: 0.2, unit: 'ק"ג' }];
    await K.addRecipeVersion(rid, { name: 'חדש', ingredients: v2, setAsDefault: false });
    await PM.refreshFlowMaterials(flowId);
    assertEqual(list(await db.flows.get(flowId)), 'קמח 815:6|שקדים 815:1|תמצית 815:11|קישוט 815:', 'גרסה שאינה ברירת מחדל לא משפיעה');
    const [v1, second] = await K.listRecipeVersions(rid);
    await K.setDefaultRecipeVersion(rid, second.id);
    const flow = await db.flows.get(flowId);
    assertEqual(list(flow), 'קמח 815:7|מים 815:5|תמצית 815:0.2|קישוט 815:', 'קביעת ברירת מחדל מעדכנת את התזרים מיד');
    assertEqual(idOf(flow, 'קמח 815'), idOf(start, 'קמח 815'), 'אותו מזהה שורה');
    assertEqual(flow.materials[2].pullFlowId, 99815, 'משיכה מתזרים אחר נשמרת');
    const run = await db.productionRuns.get(oldRun);
    assertEqual(PM.runMaterials(flow, run).find((m) => m.id === almond)?.name, 'שקדים 815', 'האצווה הישנה מציגה את החומר שירד');
    assertEqual(T.supplierLotsOfRun(run, { flow }).map((l) => `${l.code}:${l.material}`).join(), 'ALM-815:שקדים 815', 'והעקיבות יודעת של מי מספר המנה');
    assertOk(!PM.runMaterials(flow, { materialLots: [] }).some((m) => m.past), 'באצווה חדשה החומר הישן לא מופיע');

    // תזרים שנשאר עם הרשימה הישנה (כמו פלטה סולת): מתעדכן בהתחלה
    await db.flows.update(flowId, { materials: start.materials, pastMaterials: [] });
    const id = await A.startMaterialRun(flowId);
    assertEqual(list(await db.flows.get(flowId)), 'קמח 815:7|מים 815:5|תמצית 815:0.2', 'התחלה לפי ברירת המחדל');
    await db.productionRuns.delete(id);
    await K.setDefaultRecipeVersion(rid, v1.id);
    assertEqual(idOf(await db.flows.get(flowId), 'שקדים 815'), almond, 'חזרה לגרסה הקודמת מחזירה את אותו מזהה');
    assertEqual(PM.planFlowMaterials({ materials: [supplier] }, []), null, 'בלי מתכון אין שינוי');
    await db.productionRuns.delete(oldRun);
    await PM.deleteProcessFlow(flowId);
  });

  await testAsync('איחוד שני עמילנים עם אותו מק״ט — המלאי, המנות והשם הישן נשמרים', async () => {
    const K = await import('../js/kitchen-db.js?v=822');
    const I = await import('../js/inventory-db.js?v=822');
    const sup = await db.suppliers.add({ name: 'ספק 702' });
    const base = { supplierId: sup, sku: '609702', unit: 'ק"ג', supplierCategoryId: 1 };
    const keep = await db.rawMaterials.add({ ...base, name: 'עמילן 100 702', unitPrice: 300, packageWeightGrams: 20000, isRecipeDefault: true, active: true });
    const drop = await db.rawMaterials.add({ ...base, name: 'עמילן נמס 702', unitPrice: 15, packageWeightGrams: 1000, active: false });
    await I.receiveInventoryLot({ rawMaterialId: keep, qty: 20, unit: 'ק"ג', packagingBatchNumber: 'PS702', expiresAt: '2027-09-26' });
    await I.receiveInventoryLot({ rawMaterialId: drop, qty: 40, unit: 'ק"ג', packagingBatchNumber: 'ES702', expiresAt: '2027-09-30' });
    await K.mergeSelectedRawMaterials(keep, [drop]);
    const row = await db.rawMaterials.get(keep);
    assertEqual(`${row.name}|${row.unitPrice}|${row.packageWeightGrams}`, 'עמילן 100 702|300|20000');
    assertOk(row.synonyms.includes('עמילן נמס 702'), 'מילה נרדפת');
    assertEqual(await db.rawMaterials.get(drop), undefined);
    assertEqual((await I.getInventoryBalanceForMaterial(keep)).qtyOnHand, 60);
    assertEqual((await I.listActiveLots({ rawMaterialId: keep })).map((l) => l.packagingBatchNumber).join(), 'PS702,ES702');
  });

  await testAsync('מחסן — מינימום לבד נשמר, ותיקון כמות מוריד מהמנה הקרובה', async () => {
    const I = await import('../js/inventory-db.js?v=822');
    const mid = await db.rawMaterials.add({ name: 'מחמאה 702', unit: 'ק"ג' });
    await I.setInventoryMinQty(mid, '5');
    assertEqual((await I.getInventoryStockRows({ search: 'מחמאה 702' }))[0].isLow, true, 'אין מלאי ויש מינימום — חסר');
    await I.receiveInventoryLot({ rawMaterialId: mid, qty: 10, packagingBatchNumber: 'A1', expiresAt: '2027-01-01' });
    await I.receiveInventoryLot({ rawMaterialId: mid, qty: 10, packagingBatchNumber: 'A2', expiresAt: '2027-02-01' });
    await I.applyStockCount({ rawMaterialId: mid, countedQty: 16, reason: 'תיקון כמות · נשפך' });
    const bal = await I.getInventoryBalanceForMaterial(mid);
    assertEqual(`${bal.qtyOnHand}|${bal.minQty}`, '16|5');
    assertEqual((await I.listActiveLots({ rawMaterialId: mid })).map((l) => l.qtyOnHand).join(), '6,10');
    const [move] = (await db.inventoryMovements.where('rawMaterialId').equals(mid).toArray()).slice(-1);
    assertEqual(`${move.delta}|${move.reason}`, '-4|תיקון כמות · נשפך');
  });

  await testAsync('מחסן — קליטה עם lot ותוקף, ניפוק מהתוקף הקרוב', async () => {
    const inv = await import('../js/inventory-db.js?v=822');
    const catId = await addSupplierCategory('מחסן בדיקה');
    const id = await addRawMaterial({ supplierCategoryId: catId, name: 'חמאה בדיקה', unit: 'ק"ג', unitPrice: 30 });
    const got = await inv.receiveInventoryLot({ rawMaterialId: id, qty: 10, unit: 'ק"ג', packagingBatchNumber: 'L-LATE', expiresAt: '2027-02-01', supplierName: 'ספק', invoiceNumber: 'C1' });
    await inv.receiveInventoryLot({ rawMaterialId: id, qty: 5, unit: 'ק"ג', packagingBatchNumber: 'L-SOON', expiresAt: '2026-12-25', supplierId: 3 });
    await inv.receiveInventoryLot({ rawMaterialId: id, qty: 2, unit: 'ק"ג', expiresAt: '2027-03-01' });
    assertEqual((await db.activeLots.get(got.lotId)).packagingBatchNumber, 'L-LATE', 'הקליטה מחזירה את המנה, למדבקה');
    const bal = await inv.getInventoryBalanceForMaterial(id);
    assertEqual(bal.qtyOnHand, 17);
    let lots = await inv.listActiveLots({ rawMaterialId: id });
    assertEqual(lots.map((l) => l.packagingBatchNumber).join(','), 'L-SOON,L-LATE,', 'מסודר לפי תוקף; lot בלי מספר עם תוקף נשמר');
    assertEqual(lots[1].invoiceNumber, 'C1');
    assertEqual(lots[0].supplierId, 3);
    await inv.adjustInventoryStock({ rawMaterialId: id, delta: -6, unit: 'ק"ג' });
    lots = await inv.listActiveLots({ rawMaterialId: id, includeClosed: true });
    const soon = lots.find((l) => l.packagingBatchNumber === 'L-SOON');
    const late = lots.find((l) => l.packagingBatchNumber === 'L-LATE');
    assertEqual(soon.status, 'closed', 'התוקף הקרוב נוצל קודם');
    assertEqual(late.qtyOnHand, 9);
  });

  await testAsync('מחסן — ספירת מלאי מעדכנת כמות וסוגרת lot שנגמר', async () => {
    const inv = await import('../js/inventory-db.js?v=822');
    const catId = await addSupplierCategory('ספירה בדיקה');
    const id = await addRawMaterial({ supplierCategoryId: catId, name: 'סוכר ספירה', unit: 'ק"ג', unitPrice: 4 });
    await inv.receiveInventoryLot({ rawMaterialId: id, qty: 25, unit: 'ק"ג', packagingBatchNumber: 'A', expiresAt: '2027-01-01' });
    await inv.receiveInventoryLot({ rawMaterialId: id, qty: 25, unit: 'ק"ג', packagingBatchNumber: 'B', expiresAt: '2027-06-01' });
    const r = await inv.applyStockCount({ rawMaterialId: id, countedQty: 30, unit: 'ק"ג' });
    assertEqual(r.delta, -20);
    let bal = await inv.getInventoryBalanceForMaterial(id);
    assertEqual(bal.qtyOnHand, 30);
    assertOk(bal.lastCountedAt, 'נשמר תאריך ספירה');
    let lots = await inv.listActiveLots({ rawMaterialId: id, includeClosed: true });
    assertEqual(lots.find((l) => l.packagingBatchNumber === 'A').qtyOnHand, 5, 'ירד מהתוקף הקרוב');
    const a = lots.find((l) => l.packagingBatchNumber === 'A');
    await inv.applyStockCount({ rawMaterialId: id, countedQty: 25, unit: 'ק"ג', closeLotIds: [a.id] });
    lots = await inv.listActiveLots({ rawMaterialId: id });
    assertEqual(lots.map((l) => l.packagingBatchNumber).join(','), 'B');
    bal = await inv.getInventoryBalanceForMaterial(id);
    assertEqual(bal.qtyOnHand, 25);
    // ספירה של 0 לחומר בלי מלאי
    const id2 = await addRawMaterial({ supplierCategoryId: catId, name: 'מלח ספירה', unit: 'ק"ג', unitPrice: 1 });
    await inv.applyStockCount({ rawMaterialId: id2, countedQty: 0, unit: 'ק"ג' });
    const b2 = await inv.getInventoryBalanceForMaterial(id2);
    assertEqual(b2.qtyOnHand, 0);
    assertOk(b2.lastCountedAt);
  });

  await testAsync('מחסן — «סיימתי» סוגר את המנה ומוריד מהמלאי פעם אחת בלבד', async () => {
    const inv = await import('../js/inventory-db.js?v=822');
    const dbm = await import('../js/db.js?v=822');
    const catId = await addSupplierCategory('סיימתי בדיקה');
    const id = await addRawMaterial({ supplierCategoryId: catId, name: 'ביצים סיימתי', unit: 'ק"ג', unitPrice: 9 });
    await inv.receiveInventoryLot({ rawMaterialId: id, qty: 8, unit: 'ק"ג', expiresAt: '2026-12-18', invoiceNumber: 'C77' });
    await inv.receiveInventoryLot({ rawMaterialId: id, qty: 160, unit: 'ק"ג', packagingBatchNumber: 'E2', expiresAt: '2026-12-30' });
    const lots = await inv.listActiveLots({ rawMaterialId: id });
    // לחיצה כפולה באותו רגע
    const [a, b] = await Promise.all([
      inv.finishStockLot(lots[0].id, { outcome: 'waste' }), inv.finishStockLot(String(lots[0].id), { outcome: 'waste' }),
    ]);
    assertEqual(a.qty + b.qty, 8, 'ירד פעם אחת');
    assertEqual((await inv.getInventoryBalanceForMaterial(id)).qtyOnHand, 160);
    const open = await inv.listActiveLots({ rawMaterialId: id });
    assertEqual(open.map((l) => `${l.packagingBatchNumber}:${l.qtyOnHand}`).join(','), 'E2:160', 'המנה השנייה לא נגעה');
    const moves = (await dbm.db.inventoryMovements.where('rawMaterialId').equals(Number(id)).toArray()).filter((m) => m.delta < 0);
    assertEqual(moves.length, 1);
    assertEqual(`${moves[0].lotOutcome}|${moves[0].reason}`, 'waste|נזרק · חשבונית C77');
    assertEqual(inv.findExpiringStockLots(await dbm.db.activeLots.where('rawMaterialId').equals(Number(id)).toArray(), '2026-12-19').length, 1);
  });

  await testAsync('בית — כל אצווה פתוחה מופיעה פעם אחת, ותמיד עם מספר', async () => {
    const cards = await import('../js/screens/home-cards.js?v=822');
    const steps = [{ stepName: 'לישה', status: 'completed' }, { stepName: 'אפייה', status: 'active' }, { stepName: 'אריזה', status: 'pending' }];
    const runs = [
      { id: 1, batchNumber: '2634704', flowName: 'שטרודל פרג', status: 'active', date: '2026-12-13', startedAt: '2026-12-13T08:00:00', steps },
      { id: 2, batchNumber: '2635101', flowName: 'בסבוסה', status: 'active', date: '2026-12-17', startedAt: '2026-12-17T08:00:00', steps },
      { id: 3, processBatchCode: 'P-26351-01', flowKind: 'process', flowName: 'בצק', status: 'active', date: '2026-12-17', startedAt: '2026-12-17T08:00:00' },
      { id: 4, processBatchCode: 'P-26350-01', flowKind: 'process', flowName: 'בצק', status: 'active', date: '2026-12-16', startedAt: '2026-12-16T08:00:00', outputKg: 162.8 },
      { id: 5, processBatchCode: 'P-26351-02', flowKind: 'process', flowName: 'סוכר', status: 'active', date: '2026-12-17', startedAt: '2026-12-17T08:00:00', outputKg: 10, processAllocations: [{ kg: 10 }] },
    ];
    const g = cards.groupOpenRuns([...runs].reverse());
    assertEqual(g.products.map((r) => r.id).join(','), '1,2', 'הישן למעלה');
    assertEqual(g.materials.map((r) => r.id).join(','), '4,3', 'הישן למעלה, וחומר שנוצל עד הסוף לא מופיע');
    const html = cards.openBatchesCardHTML(g, { titleOf: (r) => r.flowName });
    assertOk(html.indexOf('תזרימי מוצר') < html.indexOf('תזרימי חומרים'), 'מוצרים מעל חומרים');
    assertOk(!html.includes('אצוות פתוחות'));
    assertEqual(cards.openBatchesCardHTML(cards.groupOpenRuns([]), { titleOf: String }).trim(), '');
    for (const code of ['2634704', '2635101', 'P-26351-01', 'P-26350-01']) assertEqual(html.split(`>${code}<`).length - 1, 1, code);
    // בחירת יוגב (מגרסה 732): רק שם ומספר — בלי שלב, משקל או מה שמשויך
    assertOk(!/שלב|הבא|נשאר|נשקל/.test(html), 'שורה אחת לאצווה');
    assertOk(!/ימים|home-stale/.test(html), 'בלי התראה על אצווה שפתוחה הרבה ימים');
    const { homeRunTitle } = await import('../js/screens/home.js?v=822');
    const cats = new Map([[7, 'שטרודל 30 סמ'], [8, 'שטרודל 50']]);
    assertEqual(homeRunTitle({ flowName: 'שטרודל פרג', categoryIds: [7, 8] }, cats, new Map(), new Map()), 'שטרודל פרג');
    assertEqual(homeRunTitle({ categoryIds: [7, 8] }, cats, new Map(), new Map()), 'שטרודל 30 סמ', 'בלי שם תזרים — לא שורה ריקה');
    assertEqual(cards.stockLotIdText({ invoiceNumber: '400' }, { sku: '52' }).value, '400');
    assertEqual(cards.stockLotIdText({}, { sku: '52' }).label, 'מק״ט');
    assertEqual(cards.daysLeftText(-1), 'פג אתמול');
  });

  await testAsync('התראת הדוח למנכ״ל — ✕ מסיר רק אותה, ונשמר (מגרסה 798)', async () => {
    const { db } = await import('../js/db.js?v=822');
    const { todayISO } = await import('../js/utils.js?v=822');
    const X = await import('../js/exec-report.js?v=822');
    const { showExecDue } = await import('../js/screens/exec-report-ui.js?v=822');
    const saved = localStorage.getItem('authSession');
    const slot = document.createElement('div');
    document.body.append(slot);
    const before = new Set((await X.loadExecRecords()).keys());
    const ends = ['weekly', 'monthly', 'yearly'].map((t) => X.lastEnded(t, todayISO()));
    const productId = await db.products.add({ name: 'מוצר 798', active: true, unitPrice: 5 });
    const ids = [];
    try {
      localStorage.setItem('authSession', JSON.stringify({ role: 'manager', status: 'active', read_only: false }));
      for (const date of ends) ids.push(await db.productionEntries.add({ date, productId, quantity: 3 }));
      await showExecDue(slot);
      const n = slot.querySelectorAll('[data-exr-x]').length;
      assertOk(n >= 1, 'יש התראה עם ✕');
      slot.querySelector('[data-exr-x]').click();
      for (let i = 0; i < 100 && slot.querySelectorAll('[data-exr-x]').length === n; i += 1) await new Promise((r) => { setTimeout(r, 20); });
      assertEqual(slot.querySelectorAll('[data-exr-x]').length, n - 1, 'רק אחת ירדה');
      const added = [...(await X.loadExecRecords())].filter(([k]) => !before.has(k));
      assertEqual(added.map(([, v]) => v.status).join(), 'dismissed');
      await showExecDue(slot);
      assertEqual(slot.querySelectorAll('[data-exr-x]').length, n - 1, 'לא חוזרת ברענון');
    } finally {
      for (const k of (await X.loadExecRecords()).keys()) if (!before.has(k)) await db.settings.delete(k);
      await db.productionEntries.bulkDelete(ids);
      await db.products.delete(productId);
      slot.remove();
      if (saved == null) localStorage.removeItem('authSession'); else localStorage.setItem('authSession', saved);
    }
  });

  await testAsync('בית — הוספה ל«שיפור המפעל» נכנסת לאותו רישום, פעם אחת, וטיוטה לא נמחקת ברענון', async () => {
    const H = await import('../js/screens/home-plant.js?v=822');
    const P = await import('../js/plant-db.js?v=822');
    const saved = await db.settings.where('key').equals(P.PLANT_SETTING_KEY).toArray();
    const box = document.createElement('div');
    document.body.append(box);
    const draw = async () => {
      const focus = H.homePlantFocus();
      box.innerHTML = await H.homePlantHTML(new Set(['plant']));
      H.bindHomePlant(box, { rerender: draw, focus });
    };
    const type = (name, value, event = 'input') => {
      const el = box.querySelector(`[name="${name}"]`);
      el.value = value;
      el.dispatchEvent(new Event(event, { bubbles: true }));
    };
    try {
      await db.settings.where('key').equals(P.PLANT_SETTING_KEY).delete();
      await draw();
      assertEqual(await db.settings.where('key').equals(P.PLANT_SETTING_KEY).count(), 0, 'הצגה לא יוצרת רישום');
      type('departmentId', 'seed-6');
      type('title', 'ידית שבורה');
      type('lane', 'red');
      await draw();
      assertEqual(box.querySelector('[name="title"]').value, 'ידית שבורה', 'הטיוטה נשארה');
      box.querySelector('.btn').click();
      box.querySelector('.btn').click();
      for (let i = 0; i < 100 && !box.querySelector('.home-plant-items li'); i += 1) await new Promise((r) => { setTimeout(r, 20); });
      const plant = await P.loadPlant();
      assertEqual(plant.improvements.map((x) => `${x.departmentId}:${x.title}:${x.lane}`).join('|'), 'seed-6:ידית שבורה:red');
      assertEqual(box.querySelector('.home-plant-dept').textContent, '6 · אפייה');
      const settle = async (fn) => { for (let i = 0; i < 100 && !fn(); i += 1) await new Promise((r) => { setTimeout(r, 20); }); assertOk(fn()); };
      box.querySelector('[data-plant-done="1"]').click();
      await settle(() => !box.querySelector('.home-plant-dept') && box.querySelector('.is-done li')?.textContent.includes('ידית שבורה'));
      assertOk((await P.loadPlant()).improvements[0].doneAt, 'אותו סימון של העמדה');
      box.querySelector('[data-plant-done="0"]').click();
      await settle(() => box.querySelector('.home-plant-dept') && !box.querySelector('.is-done'));
      assertEqual(box.querySelector('[name="title"]').value, '');
    } finally {
      await db.settings.where('key').equals(P.PLANT_SETTING_KEY).delete();
      if (saved.length) await db.settings.bulkPut(saved);
      box.remove();
    }
  });

  await testAsync('העברה מעמדת מנהל ל«שיפור המפעל» — רק מה שפתוח, פעם אחת, והרישום הישן לא משתנה', async () => {
    const I = await import('../js/plant-import.js?v=822');
    const P = await import('../js/plant-db.js?v=822');
    const tables = ['managerTasks', 'managerIncidents', 'purchaseItems', 'settings'];
    const saved = await Promise.all(tables.map((t) => db[t].toArray()));
    try {
      for (const t of tables) await db[t].clear();
      await db.managerTasks.bulkAdd([
        { kind: 'improvement', status: 'open', department: 'sales', title: 'מיתוג', urgencyColor: 'green', createdAt: '2026-01-01' },
        { kind: 'improvement', status: 'done', department: 'sales', title: 'הושלם', createdAt: '2026-01-01' },
        { kind: 'task', status: 'open', department: 'sales', title: 'משימה נשארת', createdAt: '2026-01-01' },
      ]);
      await db.managerIncidents.bulkAdd([{ status: 'open', department: 'general', title: 'נזילה', occurredAt: '2026-01-01' }, { status: 'resolved', department: 'general', title: 'טופל', occurredAt: '2026-01-01' }]);
      await db.purchaseItems.bulkAdd([
        { name: 'תא תפיחה', categoryId: null, status: 'needed', active: true },
        { name: 'תא  תפיחה', categoryId: 5, status: 'needed', active: true },
        { name: 'סכין', categoryId: 5, status: 'ordered', active: true, quantity: 2, unit: "יח'", unitPrice: 10, supplier: 'ספק א' },
        { name: 'הגיע', categoryId: 5, status: 'received', active: true },
      ]);
      const before = JSON.stringify(await Promise.all(tables.slice(0, 3).map((t) => db[t].toArray())));
      const list = await I.loadPendingManagerItems();
      assertEqual(list.map((x) => x.title).sort().join('|'), ['מיתוג', 'נזילה', 'סכין', 'תא תפיחה'].sort().join('|'));
      const knife = list.find((x) => x.title === 'סכין');
      assertEqual(await I.moveManagerItems({ [knife.id]: 'seed-8' }), 4);
      assertEqual(await I.moveManagerItems(), 0, 'לחיצה שנייה לא מכפילה');
      const plant = await P.loadPlant();
      assertEqual(plant.improvements.map((x) => `${x.title}:${x.lane}`).sort().join('|'), ['מיתוג:green', 'נזילה:red'].sort().join('|'));
      assertEqual(plant.investments.find((x) => x.title === 'תא תפיחה').cost, null, 'בלי מחיר זה לא 0');
      const moved = plant.investments.find((x) => x.title === 'סכין');
      assertEqual([moved.departmentId, moved.status, moved.cost, moved.benefit].join('/'), "seed-8/approved/20/כמות: 2 יח' · ספק: ספק א");
      assertEqual(JSON.stringify(await Promise.all(tables.slice(0, 3).map((t) => db[t].toArray()))), before, 'הרישום הישן לא השתנה');
      // נמחק בשיפור המפעל: לא חוזר, גם אחרי שהסימון של המחיקה נוקה
      const item = plant.investments.find((x) => x.title === 'תא תפיחה');
      item.deletedAt = new Date().toISOString();
      item.updatedAt = new Date(Date.now() + 1000).toISOString();
      await P.savePlant(plant);
      assertEqual((await I.loadPendingManagerItems()).length, 0);
      const purchases = await db.purchaseItems.toArray();
      const at = '2026-01-01T00:00:00.000Z';
      assertEqual(I.pendingManagerItems({ purchases }, P.emptyPlant(), { [item.id]: at }, Date.parse('2026-06-01')).map((x) => x.title).join(), 'סכין');
      assertEqual(I.pendingManagerItems({ purchases }, P.emptyPlant(), { [item.id]: at }, Date.parse('2026-01-05')).length, 2, 'אבד בסנכרון: מוצע שוב');
    } finally {
      for (let i = 0; i < tables.length; i += 1) {
        await db[tables[i]].clear();
        if (saved[i].length) await db[tables[i]].bulkPut(saved[i]);
      }
    }
  });

  await testAsync('מראה האפליקציה — כהה / בהיר / קודם', async () => {
    const look = await import('../js/look.js?v=822');
    const root = document.documentElement;
    const state = () => `${root.dataset.look}|${root.classList.contains('look-on')}`;
    const before = localStorage.getItem(look.LOOK_KEY);
    try {
      localStorage.removeItem(look.LOOK_KEY);
      look.applyLook();
      assertEqual(state(), 'night|true');
      look.setLook('classic');
      assertEqual(state(), 'classic|false', 'חזרה למראה הקודם');
      look.setLook('day');
      look.setLook('שטות');
      assertEqual(state(), 'day|true');
      const nav = document.createElement('div');
      nav.innerHTML = '<span class="workspace-menu-icon">🚚</span><span class="workspace-menu-icon">??</span>';
      look.decorateNavIcons(nav);
      look.decorateNavIcons(nav);
      assertEqual(nav.querySelectorAll('svg').length, 1, 'אייקון אחד, גם בקריאה שנייה');
      assertEqual(nav.textContent, '🚚??', 'האימוג׳י נשאר בשביל «קודם»');
    } finally {
      if (before == null) localStorage.removeItem(look.LOOK_KEY); else localStorage.setItem(look.LOOK_KEY, before);
      delete root.dataset.look;
      root.classList.remove('look-on');
    }
  });

  await testAsync('גרסה כהה — נגזרת מהעיצוב העדכני, ובלי לשנות את «קודם»', async () => {
    const css = await (await fetch('../css/theme-night.css')).text();
    const rules = css.split('\n').filter((l) => /\{ .*\}$/.test(l));
    assertOk(rules.length > 1200, `כללים: ${rules.length}`);
    const outside = css.split('\n').filter((l) => /^\s+[.#a-z:]/.test(l) && !l.includes(':where(html.look-on[data-look="night"])'));
    assertEqual(outside.length, 0, outside[0] || '');
  });

  await testAsync('הדפסה חסכונית בדיו — העיצוב נוסף פעם אחת והתוכן לא משתנה', async () => {
    const { withInkSaver } = await import('../js/print-ink.js?v=822');
    const src = '<html><head><style>th{background:#2563eb;color:#fff}</style></head><body><table><tr><th>חומר $1</th></tr></table></body></html>';
    const out = withInkSaver(src);
    assertEqual(withInkSaver(out), out, 'לא נוסף פעמיים');
    assertEqual(out.replace(/<style data-ink-saver>[\s\S]*?<\/style>/, ''), src);
    const frame = document.createElement('iframe');
    document.body.appendChild(frame);
    frame.contentDocument.open(); frame.contentDocument.write(out); frame.contentDocument.close();
    const css = frame.contentWindow.getComputedStyle(frame.contentDocument.querySelector('th'));
    const got = `${css.backgroundColor}|${css.color}`;
    frame.remove();
    assertEqual(got, 'rgba(0, 0, 0, 0)|rgb(17, 17, 17)');
  });

  await testAsync('אצווה חדשה — מספר שנה+יום+רץ, ומספר ידני נשמר כמו שהוא', async () => {
    const dbm = await import('../js/db.js?v=822');
    const math = await import('../js/process-materials-math.js?v=822');
    const gid = await dbm.addCategoryGroup('אצוות יוליאני בדיקה');
    const cid = await dbm.addCategory('שטרודל בדיקה', null, gid);
    const fid = await dbm.createFlow({ categoryId: cid, name: 'תזרים מספור', withDefaults: false });
    await dbm.addFlowStepToFlow(fid, 'לישה');
    await dbm.setRunSettings({ autoBatchEnabled: true });
    const today = new Date();
    const before = await dbm.resolveNextJulianBatchNumber(today);
    const id1 = await dbm.startProductionRun({ categoryId: cid, flowId: fid, scopeMode: 'category' });
    const id2 = await dbm.startProductionRun({ categoryId: cid, flowId: fid, scopeMode: 'category' });
    const r1 = await db.productionRuns.get(id1);
    const r2 = await db.productionRuns.get(id2);
    assertEqual(r1.batchNumber, before, 'כמו שהוצג במסך');
    assertOk(/^\d{7}$/.test(r1.batchNumber), `7 ספרות: ${r1.batchNumber}`);
    assertEqual(r1.batchNumber.slice(0, 5), math.julianDayCode(r1.date));
    assertEqual(Number(r2.batchNumber), Number(r1.batchNumber) + 1, 'השנייה באותו יום');
    const id3 = await dbm.startProductionRun({ categoryId: cid, flowId: fid, scopeMode: 'category', batchNumber: 'X-7' });
    assertEqual((await db.productionRuns.get(id3)).batchNumber, 'X-7', 'מספר ידני');
    for (const id of [id1, id2, id3]) await db.productionRuns.update(id, { status: 'completed' });
  });

  await testAsync('סנכרון — שמירה בזמן משיכה מהענן לא הולכת לאיבוד (אצוות 120–129)', async () => {
    await wait(300);
    await saveLiveSyncSettings({ enabled: true, lastError: null });
    // אצווה מקושרת לענן, עם base זהה לשורה
    const linkedId = await db.productionRuns.add({ date: '2026-12-10', batchNumber: '140', status: 'active', currentStepIndex: 0 });
    await wait(60);
    const linkedRow = await db.productionRuns.get(linkedId);
    const { id: _l, ...linkedBase } = linkedRow;
    await upsertMeta({ collection: 'productionRuns', localKey: String(linkedId), syncId: 'race-linked', updatedAt: new Date().toISOString(), base: linkedBase });
    await db.syncQueue.clear();

    let remoteId = null;
    let newLocalId = null;
    await withRemoteApplyForTest(async () => {
      // מה שהמשיכה עצמה כותבת — מגיע עם meta ו-base
      remoteId = await db.productionRuns.add({ date: '2026-12-11', batchNumber: '141', status: 'active', currentStepIndex: 0 });
      const remoteRow = await db.productionRuns.get(remoteId);
      const { id: _r, ...remoteBase } = remoteRow;
      await upsertMeta({ collection: 'productionRuns', localKey: String(remoteId), syncId: 'race-remote', updatedAt: new Date().toISOString(), base: remoteBase });
      // באותו זמן המשתמש מתחיל אצווה חדשה ומעדכן שלב באצווה קיימת
      newLocalId = await db.productionRuns.add({ date: '2026-12-11', batchNumber: '142', status: 'active', currentStepIndex: 0 });
      await db.productionRuns.update(linkedId, { currentStepIndex: 2 });
      await wait(400); // המשיכה עדיין רצה — עוד לא בודקים
    });
    let keys = [];
    for (let i = 0; i < 40; i++) {
      keys = (await db.syncQueue.where('collection').equals('productionRuns').toArray()).map((op) => String(op.localKey));
      if (keys.includes(String(newLocalId)) && keys.includes(String(linkedId))) break;
      await wait(50);
    }
    assertOk(keys.includes(String(newLocalId)), 'אצווה חדשה שנשמרה בזמן משיכה נכנסה לתור');
    assertOk(keys.includes(String(linkedId)), 'שינוי באצווה קיימת בזמן משיכה נכנס לתור');
    assertOk(!keys.includes(String(remoteId)), 'שורה שהגיעה מהענן לא נשלחת בחזרה');

    // שחזור גיבוי — עדיין לא שולחים כלום
    await db.syncQueue.clear();
    let restoredId = null;
    await withSyncEnqueuePausedForTest(async () => {
      restoredId = await db.productionRuns.add({ date: '2026-12-01', batchNumber: '143', status: 'completed', currentStepIndex: 0 });
    });
    await wait(900);
    const afterRestore = (await db.syncQueue.toArray()).map((op) => String(op.localKey));
    assertOk(!afterRestore.includes(String(restoredId)), 'בשחזור לא נשלח כלום');
  });

  await testAsync('סנכרון — מחיר שנשמר בזמן משיכה נכנס לתור; שורה מהענן ועדכון קטלוג לא חוזרים (מגרסה 661)', async () => {
    await wait(300);
    await saveLiveSyncSettings({ enabled: true, lastError: null });
    const matId = await db.rawMaterials.add({ name: 'חומר מירוץ 661', unitPrice: 10 });
    await wait(80);
    await upsertMeta({ collection: 'rawMaterials', localKey: String(matId), syncId: 'race-mat-661', updatedAt: new Date().toISOString() });
    await db.syncQueue.clear();
    let userHist = null;
    let remoteHist = null;
    await withRemoteApplyForTest(async () => {
      // המשיכה מוסיפה שורת היסטוריה שהגיעה מהענן — עם meta
      remoteHist = await db.rawMaterialPriceHistory.add({ rawMaterialId: matId, price: 9, effectiveDate: '2026-12-01', createdAt: new Date().toISOString() });
      await upsertMeta({ collection: 'rawMaterialPriceHistory', localKey: String(remoteHist), syncId: 'race-hist-remote', updatedAt: new Date().toISOString() });
      // באותו רגע סריקת חשבונית שומרת מחיר חדש ומעדכנת את החומר
      userHist = await db.rawMaterialPriceHistory.add({ rawMaterialId: matId, price: 360, effectiveDate: '2026-12-02', createdAt: new Date().toISOString() });
      await db.rawMaterials.update(matId, { unitPrice: 12 });
      await wait(400);
    });
    let keys = [];
    for (let i = 0; i < 40; i++) {
      keys = (await db.syncQueue.where('collection').equals('rawMaterialPriceHistory').toArray()).map((op) => String(op.localKey));
      if (keys.includes(String(userHist))) break;
      await wait(50);
    }
    assertOk(keys.includes(String(userHist)), 'מחיר חדש שנשמר בזמן משיכה נכנס לתור');
    assertOk(!keys.includes(String(remoteHist)), 'שורה שהגיעה מהענן לא נשלחת בחזרה');
    const matOps = await db.syncQueue.where('collection').equals('rawMaterials').count();
    assertEqual(matOps, 0, 'עדכון שורת קטלוג קיימת בזמן משיכה — כמו קודם (לא נשלח)');
    await db.syncQueue.clear();
    await db.rawMaterialPriceHistory.bulkDelete([userHist, remoteHist]);
    await db.rawMaterials.delete(matId);
    await db.syncQueue.clear();
  });

  await testAsync('סריקת חשבונית — כש-3.8 עמוס נופלים ל-3.6 ומציגים בדיקה', async () => {
    await resetDatabase();
    await initDB();
    const catId = await addSupplierCategory('יבש');
    await addSupplier({ categoryId: catId, name: 'השחר' });
    await addRawMaterial({
      supplierCategoryId: catId,
      name: 'קמח',
      unit: 'ק"ג',
      unitPrice: 80,
      packageWeightGrams: 25000,
    });
    const { setInvoiceAiKey, parseInvoiceFiles } = await import('../js/invoice-ai.js?v=822');
    const { renderInvoiceScan } = await import('../js/screens/invoice-scan.js?v=822');
    await setInvoiceAiKey('test-key');
    const originalFetch = window.fetch;
    const calls = [];
    window.fetch = async (url, opts = {}) => {
      const href = String(url);
      calls.push(href);
      if (href.includes('/api/parse-invoice')) {
        return {
          ok: false,
          status: 503,
          json: async () => ({ error: 'This model is currently experiencing high demand. Spikes in demand are usually temporary. Please try again later.' }),
        };
      }
      if (href.includes('generativelanguage.googleapis.com') && href.includes('gemini-3.8-flash')) {
        return {
          ok: false,
          status: 503,
          json: async () => ({ error: { message: 'This model is currently experiencing high demand. Spikes in demand are usually temporary. Please try again later.' } }),
        };
      }
      if (href.includes('generativelanguage.googleapis.com')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            candidates: [{
              content: {
                parts: [{
                  text: JSON.stringify({
                    supplierName: 'השחר',
                    invoiceNumber: '123',
                    invoiceDate: '2026-11-24',
                    lines: [{
                      name: 'קמח לחם 25 קג',
                      quantity: 2,
                      unit: 'שק',
                      unitPrice: 80,
                      lineTotal: 160,
                      priceBasis: 'per_package',
                      packageWeightKg: 25,
                    }],
                  }),
                }],
              },
            }],
          }),
        };
      }
      return originalFetch(url, opts);
    };
    const host = document.createElement('div');
    host.id = 'invoice-scan-host';
    document.body.appendChild(host);
    const overlay = document.createElement('div');
    overlay.id = 'modal-overlay';
    overlay.className = 'modal-overlay hidden';
    overlay.innerHTML = '<div class="modal"><h2 id="modal-title"></h2><div id="modal-body"></div><div id="modal-footer"></div></div>';
    document.body.appendChild(overlay);
    try {
      const parsed = await parseInvoiceFiles(
        [new File(['קמח לחם 25 קג'], 'invoice.txt', { type: 'text/plain' })],
        { suppliers: await getSuppliers(), materials: await getRawMaterials() },
      );
      assertEqual(parsed.supplierName, 'השחר');
      assertEqual(parsed.lines[0].name, 'קמח לחם 25 קג');
      assertOk(calls.some((u) => u.includes('/api/parse-invoice')), 'קודם מנסים שרת');
      assertOk(calls.some((u) => u.includes('gemini-3.8-flash')), 'אחר כך 3.8');
      assertOk(calls.some((u) => u.includes('gemini-3.6-flash')), 'ואז נופלים ל-3.6');

      await renderInvoiceScan(host);
      assertOk(host.querySelector('#invoice-parse-btn'), 'כפתור חילוץ');
      assertOk(host.querySelector('#invoice-paste-btn'), 'כפתור הדבקה');
      host.querySelector('#invoice-paste-btn').click();
      const paste = document.getElementById('invoice-paste-text');
      const go = document.getElementById('invoice-paste-go');
      assertOk(paste && go, 'מודאל הדבקה');
      paste.value = 'קמח לחם 25 קג';
      go.click();
      let saved = false;
      for (let i = 0; i < 40; i++) {
        if (host.querySelector('#invoice-save')) {
          saved = true;
          break;
        }
        await wait(50);
      }
      assertOk(saved, 'מסך בדיקה אחרי חילוץ');
      assertOk(host.textContent.includes('קמח לחם 25 קג'));
      assertOk(!host.textContent.includes('high demand'));
    } finally {
      window.fetch = originalFetch;
      host.remove();
      overlay.remove();
    }
  });

  await testAsync('סריקת חשבונית — שואל ויוצר ספק חדש עם פרטי החשבונית לעריכה', async () => {
    await resetDatabase();
    await initDB();
    const catId = await addSupplierCategory('חומרי גלם סריקה חדשה');
    await addSupplier({ categoryId: catId, name: 'כפר תבור' });
    const { renderInvoiceReview } = await import('../js/screens/invoice-scan.js?v=822');
    const parsed = {
      supplierName: 'אביב שוקולד בע"מ',
      supplierVatId: '514123456',
      supplierPhone: '03-1234567',
      supplierAddress: 'ההגנה 12 תל אביב',
      supplierEmail: 'info@aviv.example',
      invoiceNumber: '68551',
      invoiceDate: '2026-12-01',
      notes: '',
      lines: [{
        name: 'חמאה 82.5% בלוק 20 ק״ג',
        sku: '33-001',
        quantity: 1,
        unit: 'אריזה',
        packageWeightKg: 20,
        unitPrice: 440,
        lineTotal: 440,
        priceBasis: 'per_package',
        synonymHint: '',
        notes: '',
      }],
    };
    const host = document.createElement('div');
    host.id = 'invoice-review-host';
    document.body.appendChild(host);
    try {
      const suppliers = await getSuppliers();
      const materials = await getRawMaterials();
      const categories = [{ id: catId, name: 'חומרי גלם סריקה חדשה' }];
      const drafts = parsed.lines.map((line) => ({
        ...line,
        matches: [],
        materialId: null,
        action: 'review',
        firstScan: true,
        price: { status: 'unknown' },
        updatePrice: false,
        supplierId: null,
      }));
      await renderInvoiceReview(host, {
        parsed, drafts, suppliers, materials, categories, supplierId: null, files: [],
      });
      assertOk(host.textContent.includes('ליצור ספק חדש'), 'שואל אם ליצור ספק');
      assertOk(host.querySelector('#new-sup-name'), 'אפשר לערוך שם');
      assertOk(host.querySelector('#wiz-sku'), 'אפשר לערוך מק״ט מהחשבונית');
      assertOk(host.querySelector('#wiz-price-basis'), 'בחירת בסיס מחיר');
      assertOk(host.querySelector('#wiz-material-kind'), 'בחירת סוג פריט');
      assertEqual(host.querySelector('#new-sup-name').value, 'אביב שוקולד בע"מ');
      assertEqual(host.querySelector('#new-sup-vat').value, '514123456');
      assertEqual(host.querySelector('#new-sup-phone').value, '03-1234567');
      assertEqual(host.querySelector('#new-sup-address').value, 'ההגנה 12 תל אביב');
      assertEqual(host.querySelector('#wiz-sku').value, '33-001');
      assertOk(host.textContent.includes('מחיר אמיתי לק״ג') || host.textContent.includes('/ק״ג'), 'מציג חישוב לק״ג');
      host.querySelector('#new-sup-name').value = 'אביב שוקולד';
      host.querySelector('#new-sup-phone').value = '050-1112233';
      host.querySelector('#new-sup-create').click();
      let created = false;
      for (let i = 0; i < 40; i++) {
        if (host.textContent.includes('נוצר ספק חדש')) {
          created = true;
          break;
        }
        await wait(50);
      }
      assertOk(created, 'הספק נוצר אחרי אישור');
      const all = await getSuppliers();
      const aviv = all.find((s) => s.name === 'אביב שוקולד');
      assertOk(aviv, 'נשמר במסד');
      assertEqual(aviv.vatId, '514123456');
      assertEqual(aviv.phone, '050-1112233');
      assertEqual(aviv.address, 'ההגנה 12 תל אביב');
      assertEqual(aviv.email, 'info@aviv.example');
      assertOk(String(aviv.notes || '').includes('68551'), 'הערות כוללות מספר חשבונית');
      assertEqual(String(host.querySelector('#invoice-supplier')?.value), String(aviv.id));
      assertOk(!host.querySelector('#new-sup-create'), 'טופס היצירה נסגר אחרי אישור');
    } finally {
      host.remove();
    }
  });

  await testAsync('סריקת חשבונית — סירוב ליצירת ספק משאיר בחירה ידנית ואפשר לחזור', async () => {
    await resetDatabase();
    await initDB();
    const catId = await addSupplierCategory('חומרי גלם סריקה סירוב');
    await addSupplier({ categoryId: catId, name: 'כפר תבור' });
    const { renderInvoiceReview } = await import('../js/screens/invoice-scan.js?v=822');
    const parsed = {
      supplierName: 'אביב שוקולד בע"מ',
      invoiceNumber: '1',
      invoiceDate: '2026-12-01',
      lines: [{ name: 'חמאה', sku: '', quantity: 1, unit: 'ק״ג', packageWeightKg: 20, unitPrice: 10, priceBasis: 'per_kg' }],
    };
    const host = document.createElement('div');
    host.id = 'invoice-review-host';
    document.body.appendChild(host);
    try {
      await renderInvoiceReview(host, {
        parsed,
        drafts: [{ ...parsed.lines[0], matches: [], materialId: null, action: 'review', firstScan: true, price: { status: 'unknown' }, updatePrice: false, supplierId: null }],
        suppliers: await getSuppliers(),
        materials: await getRawMaterials(),
        categories: [{ id: catId, name: 'חומרי גלם סריקה סירוב' }],
        supplierId: null,
        files: [],
      });
      assertOk(host.querySelector('#new-sup-skip'));
      host.querySelector('#new-sup-skip').click();
      let skipped = false;
      for (let i = 0; i < 40; i++) {
        if (!host.querySelector('#new-sup-create') && host.querySelector('#new-sup-reopen')) {
          skipped = true;
          break;
        }
        await wait(50);
      }
      assertOk(skipped, 'טופס היצירה נסגר ואפשר לחזור');
      host.querySelector('#new-sup-reopen').click();
      let reopened = false;
      for (let i = 0; i < 40; i++) {
        if (host.querySelector('#new-sup-create')) {
          reopened = true;
          break;
        }
        await wait(50);
      }
      assertOk(reopened, 'הטופס חזר');
    } finally {
      host.remove();
    }
  });

await testAsync('עגלת אפייה — נכנסת לבד, שעה המתנה, הקפאה, ועריכת הזמן', async () => {
    await resetDatabase();
    await initDB();
    const T = await import('../js/trolleys.js?v=822');
    const K = await import('../js/kitchen-db.js?v=822');
    const { localDateTimeISO, todayISO } = await import('../js/utils.js?v=822');
    const ago = (min) => localDateTimeISO(new Date(Date.now() - min * 60000));
    const cat = await addCategory('אפייה אוטומטית');
    const pid = await addProduct({ name: 'קראנץ בדיקה', categoryId: cat, unitPrice: 1, trolleyBakeUnits: 60, trolleyFrozenUnits: 90 });
    const bare = await addProduct({ name: 'בלי זמן', categoryId: cat, unitPrice: 1, trolleyBakeUnits: 10 });
    const profile = await K.addBakingProfile({
      name: 'קראנץ', ovenLargeEnabled: true, ovenSmallEnabled: true, largeBakeTimeMinutes: 28, smallBakeTimeMinutes: 25,
    });
    await K.linkProductToBakingProfile(profile?.id ?? profile, pid);
    assertEqual((await T.productBakeTimes(pid)).map((t) => t.minutes).join(), '28,25');
    assertEqual((await T.bakeTimesForProducts(await db.products.toArray())).get(String(bare)).length, 0);
    const runId = await db.productionRuns.add({ date: todayISO(), status: 'active', currentStepIndex: 0, batchNumber: 'B2', startedAt: ago(300) });
    await db.runStepStates.add({ runId, stepIndex: 0, stepName: 'תיעוד ייצור', tracksProduction: true, status: 'active', productionEntryIds: [] });
    const raw = async (id) => (await db.productionRuns.get(runId)).trolleys.find((t) => t.id === id);
    const live = async (id) => T.liveTrolleys(await db.productionRuns.get(runId)).find((t) => t.id === id);

    const t = await T.addTrolley(runId, { productId: pid, kind: 'bake', units: 60 });
    assertEqual([t.stage, t.bakeMinutes].join(), 'baking,28', 'הזמן מ«אפיות»');
    assertEqual((await T.addTrolley(runId, { productId: pid, kind: 'bake', units: 60, bakeMinutes: 25 })).bakeMinutes, 25, 'תנור קטן');
    const frozen = await T.addTrolley(runId, { productId: pid, kind: 'frozen', units: 90 });
    assertEqual([frozen.stage, T.nextAutoStage(frozen)].join(), 'made,', 'עגלת קפוא לא באוטומציה');

    const at = (min) => T.withAutoStages({ ...t, log: [{ stage: 'baking', at: ago(min) }] });
    assertEqual([27, 29, 87, 89].map((m) => at(m).stage).join(), 'baking,rest,rest,freezer');
    assertEqual(T.trolleyHistory(at(100)).map((h) => `${h.stage}:${h.minutes}:${h.auto}`).join(), 'baking:28:false,rest:60:true,freezer:12:true');

    // נרשמה באיחור: מתקנים את שעת הכניסה. המעבר מחושב ולא נכתב
    await T.editTrolley(runId, t.id, { bakeStart: ago(40).slice(0, 16) });
    assertEqual([(await live(t.id)).stage, (await raw(t.id)).stage].join(), 'rest,baking');
    await T.editTrolley(runId, t.id, { bakeMinutes: 55 });
    assertEqual((await live(t.id)).stage, 'baking', 'האפייה התארכה — חוזרת לתנור');
    await T.editTrolley(runId, t.id, { bakeMinutes: 28 });
    let future = '';
    await T.editTrolley(runId, t.id, { bakeStart: ago(-30) }).catch((e) => { future = e.message; });
    assertOk(future.includes('לא הגיעה'));

    // מחיקת מעבר אוטומטי לא חוזרת מיד, והעברה ביד שומרת את כל היומן
    await T.undoTrolleyStage(runId, t.id);
    assertEqual((await live(t.id)).stage, 'baking', 'נשארת בתנור אחרי ביטול');
    await T.editTrolley(runId, t.id, { bakeStart: ago(120) });
    assertEqual(await T.moveTrolley(runId, t.id, 'baking', 'packed'), false, 'המסך היה ישן');
    assertEqual(await T.moveTrolley(runId, t.id, 'freezer', 'packed'), true);
    assertEqual((await raw(t.id)).log.map((l) => l.stage).join(), 'made,baking,rest,freezer,packed');
    assertEqual(T.editableBakeIndex(await live(t.id)), -1, 'אחרי העברה ביד לא משנים אפייה');

    // בלי זמן — מחכה, ורישום הזמן מפעיל
    const none = await T.addTrolley(runId, { productId: bare, kind: 'bake', units: 10 });
    assertEqual([none.stage, T.nextAutoStage(none)].join(), 'baking,');
    await T.editTrolley(runId, none.id, { bakeMinutes: 15 });
    assertEqual(T.nextAutoStage(await live(none.id)).stage, 'rest');
    await resetDatabase();
  });

await testAsync('עגלות — שתי עגלות זהות, מעבר שלבים, ביטול, ורישום ממכשיר אחר', async () => {
    await resetDatabase();
    await initDB();
    const T = await import('../js/trolleys.js?v=822');
    const D = await import('../js/db.js?v=822');
    const cat = await addCategory('עגלות');
    const pid = await addProduct({ name: 'שטרודל 30', categoryId: cat, unitPrice: 1, trolleyBakeUnits: 120, trolleyFrozenUnits: '250' });
    const kg = await addProduct({ name: 'קראנץ גדול', categoryId: cat, unitPrice: 1, priceUnit: 'kg' });
    const product = await db.products.get(pid);
    assertEqual(T.productTrolleyKinds(product).map((k) => k.units).join(), '120,250');
    assertEqual(T.productTrolleyKinds({ ...product, priceUnit: 'kg' }).length, 0, 'ק״ג — בלי עגלות');
    const date = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    const runId = await db.productionRuns.add({ date, status: 'active', currentStepIndex: 0, batchNumber: 'B1', startedAt: `${date}T06:00:00` });
    await db.runStepStates.add({ runId, stepIndex: 0, stepName: 'תיעוד ייצור', tracksProduction: true, status: 'active', productionEntryIds: [] });
    await db.runStepStates.add({ runId, stepIndex: 1, stepName: 'הקפאה', status: 'pending' });
    const total = async () => (await db.productionEntries.toArray()).map((e) => e.quantity).join();
    const run = () => db.productionRuns.get(runId);

    // שתי לחיצות מהירות על אותה עגלה מלאה = שתי עגלות, רישום יומי אחד
    const [a, b] = await Promise.all([
      T.addTrolley(runId, { productId: pid, kind: 'frozen', units: 250 }),
      T.addTrolley(runId, { productId: pid, kind: 'frozen', units: 250 }),
    ]);
    assertEqual(await total(), '500', 'שתי עגלות של 250 לא מתמזגות');
    const c = await T.addTrolley(runId, { productId: pid, kind: 'bake', units: 100 });
    assertEqual(await total(), '600');
    assertEqual((await getRunProductionEntriesForTest(runId)).length, 1);
    assertEqual([...T.trolleyNumbers(await run()).values()].sort().join(), '1,2,3');

    // אפייה ← מקרר ← נארז, לחיצה כפולה לא קופצת שלב
    assertEqual((await run()).trolleys.find((t) => t.id === c.id).stage, 'baking', 'עגלת אפייה נכנסת לתנור ברישום');
    assertEqual(await T.moveTrolley(runId, c.id, 'baking', 'made'), true);
    assertEqual(await T.moveTrolley(runId, c.id, 'made', 'baking'), true);
    assertEqual(await T.moveTrolley(runId, c.id, 'made', 'baking'), false);
    assertEqual(await T.moveTrolley(runId, c.id, 'baking', 'nowhere'), false);
    await T.moveTrolley(runId, c.id, 'baking', 'fridge');
    await T.moveTrolley(runId, c.id, 'fridge', 'packed');
    assertEqual(T.openTrolleys(await run()).length, 2, 'עגלה שנארזה יורדת מהרשימה');
    await T.undoTrolleyStage(runId, c.id);
    assertEqual((await run()).trolleys.find((t) => t.id === c.id).stage, 'fridge');
    await T.moveTrolley(runId, a.id, 'made', 'freezer');
    // תיעוד: כל מקום נשמר עם שעה ומשך
    const history = T.trolleyHistory({ log: [
      { stage: 'made', at: '2026-12-19T08:00:00' }, { stage: 'baking', at: '2026-12-19T08:10:00' },
      { stage: 'freezer', at: '2026-12-19T09:00:00' }, { stage: 'packed', at: '2026-12-20T09:00:00' },
    ] });
    assertEqual(history.map((h) => `${h.stage}:${h.minutes}`).join(), 'made:10,baking:50,freezer:1440,packed:null');
    assertEqual((await run()).trolleys.find((t) => t.id === a.id).log.map((l) => l.stage).join(), 'made,freezer');
    assertEqual(JSON.stringify(T.trolleysForStepName(await run(), 'הקפאה')), '{"count":1,"units":250,"packed":false}');

    // רישום ידני נפרד לגמרי; תיקון וביטול עגלה לא נוגעים בו
    const step = (await D.getProductionRun(runId)).steps.findIndex((s) => s.tracksProduction);
    const manualId = await D.addRunStepProductionEntry(runId, step, { date, productId: pid, quantity: 30 });
    await T.editTrolley(runId, b.id, { units: 200 });
    assertEqual(await total(), '550,30');
    const entry = (await db.productionEntries.toArray()).find((e) => e.trolleyIds);
    for (const work of [() => D.deleteProductionEntryFully(entry.id), () => D.deleteProductionEntry(entry.id), () => D.updateProductionEntry(entry.id, { quantity: 5 })]) {
      let blocked = '';
      await work().catch((e) => { blocked = e.message; });
      assertOk(blocked.includes('מעגלות'), 'רישום מעגלות משתנה רק דרך העגלות');
    }
    // ייבוא / צירוף כמות — נכנס לרישום הידני ולא לרישום העגלות
    await D.addProductionEntry({ date, productId: pid, quantity: 10 }, { merge: true });
    assertEqual(await total(), '550,40');
    await D.updateProductionEntry(manualId, { quantity: 550 });
    assertEqual((await getRunProductionEntriesForTest(runId)).length, 2, 'ידני ועגלות באותה כמות — שניהם מוצגים');

    // הכל תחת עגלה אחת: הכמות כבר רשומה ביד — לא נספרת פעמיים
    const all = await T.addTrolley(runId, { productId: pid, kind: 'frozen', units: 540, fromManual: true });
    assertEqual(await total(), '550,550');
    let over = '';
    await T.addTrolley(runId, { productId: pid, kind: 'frozen', units: 11, fromManual: true }).catch((e) => { over = e.message; });
    assertOk(over.includes('10'), 'אי אפשר לשייך יותר ממה שרשום');
    await T.cancelTrolley(runId, all.id);
    assertEqual(await total(), '550,550', 'ביטול השיוך לא מוריד ייצור');
    await D.updateProductionEntry(manualId, { quantity: 30 });

    // מכשיר אחר רשם עגלה ופתח רישום משלו לאותו יום
    const other = { ...a, id: 'tother', at: `${date}T23:00:00`, units: 70 };
    await db.productionRuns.update(runId, { trolleys: [...(await run()).trolleys, other] });
    const { id: _entryId, ...copy } = entry;
    await db.productionEntries.add({ ...copy, quantity: 70, trolleyIds: ['tother'] });
    await T.reconcileTrolleyEntries(runId);
    const sum = async () => (await db.productionEntries.toArray()).map((e) => e.quantity).sort((x, y) => x - y).join();
    assertEqual(await sum(), '30,620');
    assertEqual(await T.reconcileTrolleyEntries(runId), 0, 'בלי שינוי — לא כותבים שוב');

    // רישום עם עגלה שעוד לא הגיעה — לא נוגעים
    const now = (await db.productionEntries.toArray()).find((e) => e.trolleyIds);
    await db.productionEntries.update(now.id, { trolleyIds: [...now.trolleyIds, 'zz-missing'], quantity: 900 });
    await T.reconcileTrolleyEntries(runId);
    assertEqual(await sum(), '30,900');
    await db.productionEntries.update(now.id, { trolleyIds: now.trolleyIds });

    const numberBefore = T.trolleyNumbers(await run()).get('tother');
    for (const id of [a.id, b.id, c.id]) await T.cancelTrolley(runId, id);
    assertEqual(await sum(), '30,70');
    assertEqual(T.trolleyNumbers(await run()).get('tother'), numberBefore, 'ביטול לא משנה מספר של עגלה אחרת');
    await T.cancelTrolley(runId, 'tother');
    assertEqual(await sum(), '30', 'אחרי ביטול הכל נשאר רק מה שנרשם ביד');

    // אצווה ישנה לפי כמות — היישור לא נוגע בה
    const oldRun = await db.productionRuns.add({ date: '2026-11-02', status: 'completed', batchNumber: 'OLD', startedAt: '2026-11-02T06:00:00' });
    await db.productionEntries.add({ date: '2026-11-02', productId: pid, productName: 'שטרודל 30', quantity: 900, isWaste: false, runId: oldRun, updatedAt: '2026-11-02T10:00:00Z' });
    const snapshot = JSON.stringify(await db.productionEntries.where('runId').equals(oldRun).toArray());
    await T.reconcileTrolleyEntries(oldRun);
    await T.reconcileRecentTrolleys(400);
    assertEqual(JSON.stringify(await db.productionEntries.where('runId').equals(oldRun).toArray()), snapshot, 'אצווה ישנה לא השתנתה');
    let kgError = '';
    await T.addTrolley(runId, { productId: kg, kind: 'bake', units: 5 }).catch((e) => { kgError = e.message; });
    assertOk(kgError, 'מוצר בק״ג — בלי עגלה');
  });

await testAsync('עגלות — שני מכשירים רושמים ומעבירים עגלות באותו זמן', async () => {
    await wait(500);
    const cloud = installMockCloud();
    try {
      await flushSyncQueue();
      await db.syncQueue.clear();
      await saveLiveSyncSettings({ enabled: true, lastPullAt: null, lastError: null });
      const T = await import('../js/trolleys.js?v=822');
      const cat = await addCategory('עגלות משותפות');
      const pid = await addProduct({ name: 'שטרודל משותף', categoryId: cat, unitPrice: 1, trolleyFrozenUnits: 250 });
      const date = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
      const runId = await db.productionRuns.add({ date, status: 'active', currentStepIndex: 0, batchNumber: 'SH1', startedAt: `${date}T06:00:00` });
      await db.runStepStates.add({ runId, stepIndex: 0, stepName: 'תיעוד ייצור', tracksProduction: true, status: 'active', productionEntryIds: [] });
      const t1 = await T.addTrolley(runId, { productId: pid, kind: 'frozen', units: 250 });
      await wait(60);
      await flushSyncQueue();
      const meta = await getMetaByLocal('productionRuns', String(runId));
      const row = cloud.tableOf('sync_production_runs').get(meta.syncId);
      assertEqual(row.payload.trolleys.length, 1, 'העגלה עלתה לענן');
      const entryRow = [...cloud.tableOf('sync_production_entries').values()].find((r) => r.payload.trolleyIds?.includes(t1.id));
      assertEqual(entryRow.payload.quantity, 250, 'הכמות עלתה לענן');
      // הטלפון: הוסיף עגלה של 100 והעביר את הראשונה להקפאה; הרישום שלו לא מכיר את העגלה של הטאבלט
      const later = new Date(Date.now() + 1000).toISOString();
      const moved = { ...t1, stage: 'freezer', log: [...t1.log, { stage: 'freezer', at: `${date}T09:00:00` }] };
      const t2 = { ...t1, id: 'phone-t2', units: 100, at: `${date}T09:01:00` };
      cloud.tableOf('sync_production_runs').set(row.id, { ...row, payload: { ...row.payload, trolleys: [moved, t2] }, updated_at: later, device_id: 'phone' });
      cloud.tableOf('sync_production_entries').set(entryRow.id, {
        ...entryRow, payload: { ...entryRow.payload, quantity: 350, trolleyIds: [t1.id, t2.id].sort(), updatedAt: later }, updated_at: later, device_id: 'phone',
      });
      // הטאבלט, לפני שראה: מוסיף עגלה משלו ורישום ידני
      const t3 = await T.addTrolley(runId, { productId: pid, kind: 'frozen', units: 250 });
      const { addRunStepProductionEntry } = await import('../js/db.js?v=822');
      await addRunStepProductionEntry(runId, 0, { date, productId: pid, quantity: 40 });
      await wait(60);
      for (let i = 0; i < 3; i++) {
        await flushSyncQueue();
        await pullAllCollections({ force: true });
        await T.reconcileTrolleyEntries(runId);
        await wait(60);
      }
      await flushSyncQueue();
      const run = await db.productionRuns.get(runId);
      assertEqual(run.trolleys.map((t) => t.id).sort().join(), [t1.id, t2.id, t3.id].sort().join(), 'כל העגלות משני המכשירים');
      assertEqual(run.trolleys.find((t) => t.id === t1.id).stage, 'freezer', 'המעבר מהטלפון נשמר');
      const local = (await db.productionEntries.where('runId').equals(runId).toArray()).map((e) => e.quantity).sort((x, y) => x - y).join();
      assertEqual(local, '40,600', 'סכום העגלות נכון והרישום הידני נשמר');
      const alive = [...cloud.tableOf('sync_production_entries').values()].filter((r) => !r.deleted_at && r.payload.date === date && r.payload.productName === 'שטרודל משותף');
      assertEqual(alive.map((r) => r.payload.quantity).sort((x, y) => x - y).join(), '40,600', 'גם בענן');
    } finally {
      cloud.restore();
      noteServerClock(new Date().toUTCString());
      await saveLiveSyncSettings({ lastPullAt: null });
    }
  });

await testAsync('סנכרון — רישום ייצור ידני שעוד לא נשלח לא נדרס על ידי רישום ממכשיר אחר', async () => {
    await wait(500);
    const cloud = installMockCloud();
    try {
      await flushSyncQueue();
      await db.syncQueue.clear();
      await saveLiveSyncSettings({ enabled: true, lastPullAt: null, lastError: null });
      const { addRunStepProductionEntry } = await import('../js/db.js?v=822');
      const cat = await addCategory('רישום משותף');
      const pid = await addProduct({ name: 'קראנץ משותף', categoryId: cat, unitPrice: 1 });
      const date = '2026-12-19';
      const runId = await db.productionRuns.add({ date, status: 'active', currentStepIndex: 0, batchNumber: 'SH2', startedAt: `${date}T06:00:00` });
      await db.runStepStates.add({ runId, stepIndex: 0, stepName: 'תיעוד ייצור', tracksProduction: true, status: 'active', productionEntryIds: [] });
      await wait(60);
      await flushSyncQueue();
      const runSid = (await getMetaByLocal('productionRuns', String(runId))).syncId;
      const productSid = (await getMetaByLocal('products', String(pid))).syncId;
      const fromPhone = (id, quantity, extra = {}) => {
        const at = new Date().toISOString();
        cloud.tableOf('sync_production_entries').set(id, {
          id, kitchen_id: 'yitzur', device_id: 'phone', deleted_at: null, updated_at: at,
          payload: { date, productId: productSid, runId: runSid, productName: 'קראנץ משותף', quantity, isWaste: false, stepIndex: 0, updatedAt: at, ...extra },
        });
      };
      const mine = async () => (await db.productionEntries.where('runId').equals(runId).toArray()).map((e) => e.quantity).sort((x, y) => x - y).join();
      const inCloud = () => [...cloud.tableOf('sync_production_entries').values()]
        .filter((r) => !r.deleted_at && r.payload.productName === 'קראנץ משותף').map((r) => r.payload.quantity).sort((x, y) => x - y).join();

      // הטלפון רשם 100 ושלח; כאן נרשמו 40 ועוד לא נשלחו
      fromPhone('11111111-aaaa-4aaa-8aaa-000000000001', 100);
      const id = await addRunStepProductionEntry(runId, 0, { date, productId: pid, quantity: 40 });
      await pullAllCollections({ force: true });
      assertEqual((await db.productionEntries.get(id))?.quantity, 40, 'הרישום שלי נשאר שלי');
      await wait(60);
      await flushSyncQueue();
      assertEqual(await mine(), '40,100', 'שני הרישומים במכשיר');
      assertEqual(inCloud(), '40,100', 'שני הרישומים בענן');

      // אותה כמות בדיוק — נחשב אותו רישום, כמו תמיד (בלי כפילות)
      fromPhone('11111111-aaaa-4aaa-8aaa-000000000002', 55);
      await addRunStepProductionEntry(runId, 0, { date, productId: pid, quantity: 55 });
      await pullAllCollections({ force: true });
      await wait(60);
      await flushSyncQueue();
      assertEqual(await mine(), '40,55,100');
      assertEqual(inCloud(), '40,55,100');

      // נרשם בלי אינטרנט לפני שעות ועדיין ממתין בתור — גם הוא לא נדרס
      const waitingId = await db.productionEntries.add({ date: '2026-12-02', productId: pid, productName: 'קראנץ משותף', runId, quantity: 12, isWaste: false, updatedAt: '2026-12-02T08:00:00.000Z' });
      await wait(60);
      assertOk(await db.syncQueue.where('collection').equals('productionEntries').filter((op) => String(op.localKey) === String(waitingId)).first(), 'ממתין בתור');
      fromPhone('11111111-aaaa-4aaa-8aaa-000000000004', 20, { date: '2026-12-02' });
      await pullAllCollections({ force: true });
      assertEqual((await db.productionEntries.where('date').equals('2026-12-02').toArray()).filter((e) => e.runId === runId).map((e) => e.quantity).sort((x, y) => x - y).join(), '12,20', 'רישום ממתין נשמר');
      await flushSyncQueue();

      // עותק ישן בלי קישור לענן (אחרי שחזור) — הענן מעדכן אותו ולא נוצרת כפילות
      const oldId = await db.productionEntries.add({ date: '2026-12-01', productId: pid, productName: 'קראנץ משותף', runId, quantity: 7, isWaste: false, updatedAt: '2026-12-01T08:00:00.000Z' });
      await wait(60);
      await db.syncQueue.clear();
      await db.syncMeta.where('[collection+localKey]').equals(['productionEntries', String(oldId)]).delete();
      fromPhone('11111111-aaaa-4aaa-8aaa-000000000003', 9, { date: '2026-12-01' });
      await pullAllCollections({ force: true });
      assertEqual((await db.productionEntries.where('date').equals('2026-12-01').toArray()).filter((e) => e.runId === runId).map((e) => e.quantity).join(), '9', 'שחזור — בלי כפילות');
    } finally {
      cloud.restore();
      noteServerClock(new Date().toUTCString());
      await saveLiveSyncSettings({ lastPullAt: null });
    }
  });

  await testAsync('עריכת ספקים — העברת כמה חומרים, וספק שעובר קטגוריה לא קופץ חזרה (מגרסה 703)', async () => {
    const G = await import('../js/material-groups.js?v=822');
    const K = await import('../js/kitchen-db.js?v=822');
    const { repairOrphanSupplierCategoryLinks } = await import('../js/supabase-sync.js?v=822');
    const { filterEditMaterials, editMaterialPriceLabel } = await import('../js/screens/suppliers.js?v=822');
    const { db } = await import('../js/db.js?v=822');
    const tables = ['settings', 'rawMaterials', 'suppliers', 'supplierCategories'];
    const before = {};
    for (const t of tables) before[t] = await db[t].toArray();
    try {
      await db.settings.delete(G.MATERIAL_GROUPS_KEY);
      await db.rawMaterials.clear(); await db.suppliers.clear();
      const roles = await K.ensureRoleSupplierCategories();
      const [raw, pack, clean] = ['raw', 'packaging', 'cleaning'].map((r) => roles.get(r).id);
      const s1 = await db.suppliers.add({ name: 'ספק א 703', categoryId: raw });
      const s2 = await db.suppliers.add({ name: 'ספק ב 703', categoryId: raw });
      const base = { supplierCategoryId: raw, groupId: 'raw-fats', groupRole: 'raw', updatedAt: '2020-01-01T00:00:00', packageWeightGrams: 10000, unitPrice: 50 };
      const a1 = await db.rawMaterials.add({ ...base, name: 'נייר מיוחד 703', supplierId: s1 });
      const a2 = await db.rawMaterials.add({ ...base, name: 'נייר מיוחד 703', supplierId: s2 });
      const b = await db.rawMaterials.add({ ...base, name: 'סבון 703', supplierId: s2, sku: '703703' });
      const other = await db.rawMaterials.add({ ...base, name: 'קמח 703', supplierId: s1 });

      assertEqual(await G.moveMaterials([a1, b], { role: 'cleaning' }), 3, 'גם השורה אצל הספק השני');
      for (const id of [a1, a2, b]) {
        const m = await db.rawMaterials.get(id);
        assertEqual(`${m.supplierCategoryId}|${m.groupRole}|${m.groupId}|${m.unitPrice}`, `${clean}|cleaning|null|50`);
        assertOk(m.updatedAt > '2025', 'נשלח לענן עם זמן חדש');
      }
      assertEqual((await db.rawMaterials.get(other)).supplierCategoryId, raw, 'מי שלא סומן לא זז');
      await G.moveMaterials([a1], { groupId: 'pkg-paper' });
      assertEqual((await db.rawMaterials.get(a2)).supplierCategoryId, pack, 'קבוצה של אריזות מעבירה לאריזות');
      assertEqual((await db.rawMaterials.get(a2)).groupId, 'pkg-paper');
      let failed = false;
      try { await G.moveMaterials([b], { groupId: 'אין-כזאת' }); } catch { failed = true; }
      assertOk(failed && (await db.rawMaterials.get(b)).supplierCategoryId === clean, 'קבוצה לא קיימת — כלום לא זז');

      // ספק שעובר קטגוריה נשאר בה גם אחרי התיקון האוטומטי של הסנכרון
      await K.updateSupplier(s1, { categoryId: clean });
      await repairOrphanSupplierCategoryLinks();
      assertEqual((await db.suppliers.get(s1)).categoryId, clean, 'הספק נשאר');
      assertEqual((await db.rawMaterials.get(other)).supplierCategoryId, clean, 'החומר נשאר');

      const list = await db.rawMaterials.toArray();
      assertEqual(filterEditMaterials(list, { categoryId: pack }).map((m) => m.id).join(), String(a2), 'בלי חיפוש — הקטגוריה');
      assertEqual(filterEditMaterials(list, { search: '703703', categoryId: pack }).map((m) => m.id).join(), String(b), 'חיפוש — בכל הקטגוריות');
      assertOk(editMaterialPriceLabel({ ...base }).includes('5') && !editMaterialPriceLabel({ ...base }).includes('50'), 'מחיר לק״ג');
      assertOk(editMaterialPriceLabel({ ...base }, { perUnit: true }).includes('50'), 'אריזה — מחיר ליחידה');
      assertEqual(editMaterialPriceLabel({ name: 'x' }), '');
    } finally {
      for (const t of tables) { await db[t].clear(); await db[t].bulkPut(before[t]); }
    }
  });

  await testAsync('תוספת בהרכב מוצר — חלק מהמסה הכוללת, בלי ספירה כפולה (מגרסה 739)', async () => {
    const { db } = await import('../js/db.js?v=822');
    const K = await import('../js/kitchen-db.js?v=822');
    const S = await import('../js/product-sheet.js?v=822');
    const kg = 'ק"ג';
    for (const [name, price] of [['קמח 739', 2], ['מרגרינה 739', 10]]) await db.rawMaterials.add({ name, unit: kg, unitPrice: price, packageWeightGrams: 1000, active: true });
    const base = await db.recipes.add({ name: 'בצק 739', categoryId: 1, prepSteps: ['ללוש 739'] });
    const add = await db.recipes.add({ name: 'בצק 739 — תוספת', categoryId: 1, parentRecipeId: base });
    await db.recipeIngredients.bulkAdd([{ recipeId: base, name: 'קמח 739', quantity: 80, unit: kg, sortOrder: 1 }, { recipeId: add, name: 'מרגרינה 739', quantity: 20, unit: kg, sortOrder: 1 }]);
    const catId = await db.categories.add({ name: 'קראנץ 739', sortOrder: 1 });
    const product = async (name, comps) => {
      const pid = await db.products.add({ name, categoryId: catId, unitPrice: 20, priceUnit: 'unit', active: true });
      for (const [recipeId, weightGrams] of comps) await K.addProductRecipeComponent({ productId: pid, recipeId, weightGrams });
      return pid;
    };
    const split = async (pid) => {
      const t = await K.computeProductCompositionCostTotals(pid);
      const sum = {};
      for (const i of t.components.flatMap((c) => c.scaledIngredients)) sum[i.name] = Math.round(((sum[i.name] || 0) + i.scaledQuantity) * 1000);
      return `${sum['קמח 739']}+${sum['מרגרינה 739']}=${t.totalWeightGrams} ₪${t.recommendedCost}`;
    };
    const onlyAddition = await product('תוספת 739', [[add, 300]]);
    assertEqual(await split(onlyAddition), '240+60=300 ₪1.08', 'רק התוספת: 300 גרם = בצק + מרגרינה');
    assertEqual(await split(await product('בצק 739', [[base, 300]])), '240+60=300 ₪1.08', 'הבצק עצמו — אותה תוצאה');
    assertEqual(await split(await product('שניהם 739', [[base, 240], [add, 60]])), '240+60=300 ₪1.08', 'חלוקה ידנית — בלי כפילות');
    const data = await S.loadProductSheet(onlyAddition);
    assertEqual(data.recipes.map((x) => x.name).join('|'), 'בצק 739|בצק 739 — תוספת');
    assertOk(S.productSheetHTML(data, {}).includes('ללוש 739'), 'דרך ההכנה של הבצק מופיעה');
    // המתכון של התוספת עצמו (ומנה שלה בתזרים) נשאר רק מרגרינה
    assertEqual((await K.getRecipeCostingIngredients(await K.getRecipe(add))).length, 1);
  });

  await testAsync('אוגדן — חיפוש, מה חסר, ובלי שום שמירה (מגרסה 740)', async () => {
    const { db } = await import('../js/db.js?v=822');
    const K = await import('../js/kitchen-db.js?v=822');
    const B = await import('../js/binder.js?v=822');
    const UI = await import('../js/screens/binder.js?v=822');
    const S = await import('../js/product-sheet.js?v=822');
    const catId = await db.categories.add({ name: 'קראנץ 740', sortOrder: 1 });
    const rid = await db.recipes.add({ name: 'בצק 740', categoryId: 1, prepSteps: ['ללוש 740'] });
    const sub = await db.recipes.add({ name: 'תוספת 740', categoryId: 1, parentRecipeId: rid });
    await db.recipeIngredients.bulkAdd([{ recipeId: rid, name: 'קמח 740', quantity: 3, unit: 'ק"ג', sortOrder: 1 }, { recipeId: sub, name: 'חמאה 740', quantity: 1, unit: 'ק"ג', sortOrder: 1 }]);
    const base = { categoryId: catId, unitPrice: 77, priceUnit: 'unit', active: true };
    const full = await db.products.add({ ...base, name: 'מלא <740>', allergens: ['milk'], allergensMode: 'auto', rawMaterialsCost: 13, rawMaterialsCostSource: 'recipes', shelfLife: 'שבוע' });
    await K.addProductRecipeComponent({ productId: full, recipeId: sub, weightGrams: 400 });
    await db.products.update(full, { allergens: ['milk'], allergensMode: 'auto', rawMaterialsCost: 13, rawMaterialsCostSource: 'recipes' });
    await db.products.add({ ...base, name: 'ריק 740' });
    await db.products.add({ ...base, name: 'לא פעיל 740', active: false });
    const before = JSON.stringify(await db.products.toArray());
    const prpBefore = await db.haccpPrpControls.count();

    const data = await B.loadBinder();
    const group = data.groups.find((g) => g.name === 'קראנץ 740');
    assertEqual(group.products.map((p) => `${p.name}:${p.missing.join(',')}`).sort().join('|'), 'מלא <740>:אפייה|ריק 740:הרכב,אפייה,אלרגנים,חיי מדף');
    assertEqual(data.procedures.length, 6);
    assertEqual(B.filterBinder(data, 'ריק 740').groups.flatMap((g) => g.products).length, 1);
    assertEqual(B.filterBinder(data, 'קראנץ 740 מלא').groups[0].products[0].id, Number(full));
    assertEqual(B.filterBinder(data, 'חיטוי').procedures[0].topicId, 'cleaning');
    assertOk(UI.binderListHTML(data, 'מלא').includes('מלא &lt;740&gt;') && UI.binderListHTML(data, 'אין כזה').includes('לא נמצא'));

    const html = S.productSheetHTML(await S.loadProductSheet(full, { persist: false }), null);
    assertOk(html.includes('ללוש 740') && html.includes('קמח 740') && !/₪|77|מחיר|עלות|רווח/.test(html), 'דף באוגדן בלי כסף');
    const V = await import('../js/binder-print.js?v=822');
    const steps = [];
    const volume = await V.prepareBinderVolume({ groups: [group], procedures: data.procedures, onProgress: (n, t) => steps.push(`${n}/${t}`) });
    const doc = new DOMParser().parseFromString(volume, 'text/html');
    assertEqual(steps.join(), '1/2,2/2');
    assertEqual(doc.querySelectorAll('.vol-page').length, 2, 'דף לכל מוצר');
    assertEqual(doc.querySelectorAll('.proc').length, 6, 'דף לכל נוהל');
    const tocRows = [...doc.querySelectorAll('.vol-toc li')].map((li) => `${li.querySelector('b').textContent}:${li.querySelector('span').textContent}`);
    assertEqual(tocRows.length, 8);
    const heads = [...doc.querySelectorAll('.vol-page > header, .proc > header')].map((x) => x.querySelector('.vol-no').textContent);
    assertEqual(heads.join(), '1,2,3,4,5,6,7,8', 'המספר בראש הדף זהה לתוכן העניינים');
    assertOk(doc.querySelector('.vol-page').textContent.includes(tocRows[0].slice(2)), 'השם בתוכן מתאים לדף');
    assertOk(volume.includes('ללוש 740') && !/₪|77|מחיר|עלות|רווח/.test(doc.querySelector('.vol-page').textContent + doc.querySelectorAll('.vol-page')[1].textContent), 'הכרך בלי כסף');
    assertEqual([...doc.querySelectorAll('.vol-page')].filter((x) => x.textContent.includes('עוד לא הוזנו פרטים')).length, 1, 'מוצר ריק לא יוצא דף לבן');
    assertEqual(await V.prepareBinderVolume({ groups: [group], isStopped: () => true }), '', 'סגירה באמצע עוצרת');
    assertEqual(JSON.stringify(await db.products.toArray()), before, 'האוגדן לא משנה מוצרים');
    assertEqual(await db.haccpPrpControls.count(), prpBefore, 'ולא נהלים');
  });

  await testAsync('עמוד מוצר — הכול בדף אחד, והדפסה בלי כסף (מגרסה 738)', async () => {
    const { db } = await import('../js/db.js?v=822');
    const K = await import('../js/kitchen-db.js?v=822');
    const S = await import('../js/product-sheet.js?v=822');
    const kg = 'ק"ג';
    const catId = await db.categories.add({ name: 'שמרים 738', sortOrder: 1 });
    const pid = await db.products.add({ name: 'קראנץ <738>', categoryId: catId, unitPrice: 77, priceUnit: 'unit', rawMaterialsCost: 13, rawMaterialsCostSource: 'manual', packagingCost: 0, additionalCosts: 0, unitsPerCarton: 12, active: true });
    await db.rawMaterials.add({ name: 'שוקולד 738', unit: kg, active: true, isPortion: true, portionProductIds: [pid], portionWeightKg: 1 });
    const rid = await db.recipes.add({ name: 'בצק 738', categoryId: 1, prepSteps: ['ללוש 738'], notes: 'הערה 738' });
    await db.recipeIngredients.bulkAdd([{ recipeId: rid, name: 'קמח 738', quantity: 3, unit: kg, sortOrder: 1 }, { recipeId: rid, name: 'חמאה 738', quantity: 1, unit: kg, sortOrder: 2 }]);
    await K.addProductRecipeComponent({ productId: pid, recipeId: rid, weightGrams: 400 });
    const flowId = await db.flows.add({ name: 'תזרים 738', active: true });
    const { setProductFlowLinks } = await import('../js/db.js?v=822');
    await setProductFlowLinks(pid, [flowId]);
    await db.productionRuns.add({ flowId, status: 'completed', date: '2026-12-20', runPortionLogs: [{ id: 1, readyMaterial: true, name: 'ביצים 738', count: 1, weight: 1 }] });

    const data = await S.loadProductSheet(pid);
    const html = S.productSheetHTML(data, { price: 77, cost: 13, profit: 64 });
    const print = S.buildProductSheetPrintHtml(data);
    for (const text of ['קמח 738 <b>300 גרם</b>', 'חמאה 738 <b>100 גרם</b>', 'ללוש 738', 'הערה 738', 'תזרים 738', 'שוקולד 738', 'ביצים 738', '12 יח׳', 'קראנץ &lt;738&gt;']) {
      assertOk(html.includes(text), `בדף: ${text}`);
      assertOk(print.includes(text), `בהדפסה: ${text}`);
    }
    assertOk(html.includes('77') && html.includes('ps-edit') && data.missing.includes('פרופיל אפייה'));
    assertOk(!/₪|77|מחיר|עלות|רווח/.test(print) && !print.includes('ערוך'), 'בהדפסה אין כסף ואין כפתורים');
    assertOk(!print.includes('לא שויך פרופיל אפייה'), 'חלק ריק לא מודפס');
  });

  await testAsync('חומרים מוכנים בתזרים מוצר — רישום, מחסן, אצווה, עריכה ומחיקה (מגרסה 737)', async () => {
    const { db, collectRunIngredientBatchTracking } = await import('../js/db.js?v=822');
    const R = await import('../js/ready-materials.js?v=822');
    const K = await import('../js/kitchen-db.js?v=822');
    const I = await import('../js/inventory-db.js?v=822');
    const kg = 'ק"ג';
    const add = (name, extra = {}) => db.rawMaterials.add({ name, unit: kg, unitPrice: 1, active: true, ...extra });
    const choc = await add('שוקולד 737'); const eggs = await add('ביצים 737'); const box = await add('קוקוס 737');
    await I.receiveInventoryLot({ rawMaterialId: choc, qty: 5, unit: kg, packagingBatchNumber: 'CH-1', expiresAt: '2027-01-01' });
    await I.receiveInventoryLot({ rawMaterialId: choc, qty: 5, unit: kg, packagingBatchNumber: 'CH-2', expiresAt: '2028-01-01' });
    await I.receiveInventoryLot({ rawMaterialId: eggs, qty: 360, unit: "יח'", packagingBatchNumber: 'EG-1' });
    // מנה בפרופיל החומר בלי שיוך למוצר
    await K.setRawMaterialAsPortion(eggs, { enabled: true, productIds: [], weightKg: 0.05 });
    assertEqual((await db.rawMaterials.get(eggs)).isPortion, true);
    assertEqual(await db.groupPortionPresets.where('sourceRawMaterialId').equals(eggs).count(), 0);

    const flowId = await db.flows.add({ name: 'קראנץ 737', active: true });
    const run = await db.productionRuns.add({ flowId, status: 'active', date: '2026-12-21', batchNumber: 'B737', runPortionLogs: [] });
    const bal = async (id) => (await db.inventoryBalances.where('rawMaterialId').equals(id).first()).qtyOnHand;
    const lots = async () => (await db.activeLots.where('rawMaterialId').equals(choc).toArray()).map((l) => `${l.packagingBatchNumber}:${l.qtyOnHand}`).join();
    const logs = async () => (await db.productionRuns.get(run)).runPortionLogs;

    const a = await R.addReadyMaterial(run, { materialId: choc, amount: '4.5', byKg: true });
    assertEqual(await bal(choc), 5.5); assertEqual(await lots(), 'CH-1:0.5,CH-2:5');
    assertEqual(collectRunIngredientBatchTracking(await db.productionRuns.get(run)).map((x) => x.packagingBatchNumber).join(), 'CH-1');
    await R.updateReadyMaterial(run, a.id, { amount: 2 });
    assertEqual(await bal(choc), 8); assertEqual(await lots(), 'CH-1:3,CH-2:5');
    await R.updateReadyMaterial(run, a.id, { lotCode: 'CH-2' });
    assertEqual(await lots(), 'CH-1:5,CH-2:3', 'אצווה שנבחרה ביד');

    // אצווה שלא במחסן — בעקיבות רק מה שהעובד רשם
    const other = await R.updateReadyMaterial(run, a.id, { lotCode: 'X-9' });
    assertEqual(other.ingredientBatches.map((b) => b.packagingBatchNumber).join(), 'X-9');
    assertEqual(other.stockNote, 'מאצווה CH-1'); assertEqual(await bal(choc), 8);

    // ביצים במלאי ביחידות והמנה בק״ג — נרשם, והמלאי לא משתנה
    const e = await R.addReadyMaterial(run, { materialId: eggs, amount: 12 });
    assertEqual(e.inventoryIssued, false); assertOk(e.stockNote.includes('יחידה')); assertEqual(await bal(eggs), 360);
    assertEqual([e.count, e.weight, e.kgOnly].join(), '12,0.05,false');
    // לא במלאי
    assertEqual((await R.addReadyMaterial(run, { materialId: box, amount: 1, byKg: true })).stockNote, 'לא במלאי');
    // כמות לא תקינה — שום דבר לא נכתב
    const before = JSON.stringify([await logs(), await lots()]);
    for (const amount of ['', 0, -1, 'x']) {
      let failed = false;
      try { await R.addReadyMaterial(run, { materialId: choc, amount, byKg: true }); } catch { failed = true; }
      assertOk(failed, `כמות ${amount}`);
    }
    assertEqual(JSON.stringify([await logs(), await lots()]), before);

    const { computeRunMetrics } = await import('../js/db.js?v=822');
    assertEqual(computeRunMetrics(await db.productionRuns.get(run)).portionCount, 12, 'ק״ג לא נספר כמנה');

    // באצווה הבאה: מה שנרשם מופיע ראשון עם הכמות הקודמת
    const run2 = await db.productionRuns.add({ flowId, status: 'active', date: '2026-12-22', batchNumber: 'B738', runPortionLogs: [] });
    const options = await R.loadReadyMaterialOptions(await db.productionRuns.get(run2));
    assertEqual(R.searchReadyMaterials(options, '').map((o) => `${o.name}:${o.last.amount}`).sort().join(), 'ביצים 737:12,קוקוס 737:1,שוקולד 737:2');
    assertEqual(R.searchReadyMaterials(options, 'שוקולד 737').length, 1);

    await R.removeReadyMaterial(run, a.id);
    assertEqual(await bal(choc), 10); assertEqual(await lots(), 'CH-1:5,CH-2:5'); assertEqual((await logs()).length, 2);
  });

  await testAsync('תזרים חומרים — הורדה מהמלאי: כמות, מנה, חסר, ביטול, מחיקה ובלי כפילות (מגרסה 704)', async () => {
    const { db, completeAllRunSteps, deleteProductionRun } = await import('../js/db.js?v=822');
    const P = await import('../js/process-materials.js?v=822');
    const PS = await import('../js/process-stock.js?v=822');
    const I = await import('../js/inventory-db.js?v=822');
    const UI = await import('../js/screens/process-materials-ui.js?v=822');
    assertEqual(PS.stockUnitFactor('גרם', 'ק"ג'), 0.001);
    assertEqual(PS.stockUnitFactor('ליטר', 'ק״ג', 0.92), 0.92);
    assertEqual(PS.stockUnitFactor('ליטר', 'ק"ג'), 1);
    assertEqual(PS.stockUnitFactor('ק"ג', 'קרטונים'), null);

    const mats = {};
    const add = async (name, extra = {}) => { mats[name] = await db.rawMaterials.add({ name, unit: 'ק"ג', unitPrice: 1, active: true, ...extra }); return mats[name]; };
    const oil = await add('שמן 704'); const salt = await add('מלח 704'); const flour = await add('קמח 704', { synonyms: ['קמח לבן 704'] });
    const marg = await add('מרגרינה 704'); const paper = await add('נייר 704'); await add('סוכר 704');
    const stock = (id, qty, code, expiresAt, unit = 'ק"ג') => I.receiveInventoryLot({ rawMaterialId: id, qty, unit, packagingBatchNumber: code, expiresAt });
    await stock(oil, 3, 'OIL-LATE', '2028-01-01'); await stock(oil, 4, 'OIL-SOON', '2027-01-01');
    await stock(salt, 1, 'SALT-1', '2028-01-01'); await stock(flour, 60, 'FL-1', '2027-05-01'); await stock(flour, 50, 'FL-2', '2027-09-01');
    await stock(marg, 30, 'MG-1', '2027-05-01'); await stock(paper, 2, 'PP-1', null, 'קרטונים');
    const rid = await db.recipes.add({ name: 'בצק 704', categoryId: 1 });
    await db.recipeIngredients.bulkAdd([['קמח לבן 704', 50, 'ק"ג'], ['שמן 704', 5, 'ליטר'], ['מלח 704', 400, 'גרם'], ['סוכר 704', 2, 'ק"ג'], ['מים 704', 20, 'ליטר'], ['נייר 704', 1, 'ק"ג'], ['תפוחים 704', 9, 'ק"ג']]
      .map(([name, quantity, unit], sortOrder) => ({ recipeId: rid, name, quantity, unit, sortOrder })));
    const fid = await P.createProcessFlow({ name: 'בצק 704', recipeId: rid });
    if (!(await db.flowSteps.where('flowId').equals(fid).count())) await P.addProcessStep(fid, { name: 'ללוש', processType: 'mix' });
    const srcFlow = await P.createProcessFlow({ name: 'תפוחים מבושלים 704' });
    await P.addProcessMaterial(fid, { kind: 'supplier', name: 'מרגרינה 704', rawMaterialId: marg });
    let flow = await db.flows.get(fid);
    const matId = (name) => flow.materials.find((m) => m.name === name).id;
    const run = await P.startProcessRun({ flowId: fid });
    await P.saveProcessRecipeMultiplier(run, { multiplier: 2 });
    // «תפוחים» מגיע מתזרים אחר — ירד שם, לא כאן
    await P.setProcessMaterialPull(fid, matId('תפוחים 704'), srcFlow); flow = await db.flows.get(fid);
    await P.saveAllMaterialLots(run, [
      { materialId: matId('קמח לבן 704'), lots: [{ code: 'fl 2', kg: 45 }] },
      { materialId: matId('מרגרינה 704'), lots: [{ code: 'MG-1', kg: 22 }] },
    ]);
    const snap = async () => JSON.stringify([
      (await db.inventoryBalances.toArray()).filter((b) => Object.values(mats).includes(b.rawMaterialId)).map((b) => [b.rawMaterialId, b.qtyOnHand]),
      (await db.activeLots.toArray()).filter((l) => Object.values(mats).includes(l.rawMaterialId)).map((l) => [l.packagingBatchNumber, l.qtyOnHand, l.status]),
    ]);
    const before = await snap();
    assertEqual(PS.runCanIssueStock(await db.productionRuns.get(run)), false, 'לפני הסיום — לא מציעים');
    await completeAllRunSteps(run);
    assertOk(PS.runCanIssueStock(await db.productionRuns.get(run)));
    const plan = await PS.previewProcessStock(run);
    assertEqual(await snap(), before, 'תצוגה לא משנה כלום');
    assertEqual(plan.rows.map((r) => `${r.name}:${r.qty}:${r.missing}:${r.codes.join('+')}`).join('|'),
      'קמח לבן 704:100:0:FL-2+FL-1|שמן 704:7:3:OIL-SOON+OIL-LATE|מלח 704:0.8:0:SALT-1|מרגרינה 704:22:0:MG-1');
    assertEqual(plan.skipped.map((s) => `${s.name}:${s.why}`).join('|'), 'סוכר 704:לא במלאי|מים 704:לא מקושר לחומר גלם|נייר 704:היחידה במלאי שונה (קרטונים)');

    // לחיצה כפולה — יורד פעם אחת
    const twice = await Promise.allSettled([PS.issueProcessStock(run), PS.issueProcessStock(run)]);
    assertEqual(twice.filter((r) => r.status === 'fulfilled').length, 1, 'פעם אחת בלבד');
    const qty = async (id) => (await I.getInventoryBalanceForMaterial(id)).qtyOnHand;
    assertEqual([await qty(flour), await qty(oil), await qty(salt), await qty(marg), await qty(paper)].join(), '10,0,0.2,8,2');
    const lot = async (code) => { const l = (await db.activeLots.toArray()).find((x) => x.packagingBatchNumber === code); return `${l.qtyOnHand}/${l.status}`; };
    assertEqual([await lot('FL-2'), await lot('FL-1'), await lot('OIL-SOON'), await lot('MG-1')].join(), '5/open,5/open,0/closed,8/open', '45 ק״ג מהמנה שנרשמה, השאר לפי תוקף');
    let saved = await db.productionRuns.get(run);
    assertEqual(saved.stockIssue.short.map((s) => `${s.name} ${s.qty} ${s.unit}`).join(), 'שמן 704 3 ליטר', 'החסר נרשם על האצווה');
    const moves = (await db.inventoryMovements.toArray()).filter((m) => m.productionRunId === run);
    assertEqual(moves.length, 4); assertOk(moves.every((m) => m.kind === 'issue' && m.reason.includes(saved.processBatchCode)), 'עקיבות ביומן');

    // שינוי אחרי ההורדה מוצג, ביטול מחזיר בדיוק
    assertOk(!UI.processStockSectionHTML(saved).includes('pm-stock-update'));
    await db.productionRuns.update(run, { recipeMultiplier: 1 });
    assertOk(UI.processStockSectionHTML(await db.productionRuns.get(run)).includes('pm-stock-update'), 'מציע לעדכן');
    await PS.reverseProcessStock(run); await PS.reverseProcessStock(run);
    assertEqual(await snap(), before, 'החזרה מדויקת, גם בלחיצה כפולה');
    assertEqual((await db.productionRuns.get(run)).stockIssue, null);

    // מחיקת אצווה מחזירה; ספירה אחרי הייצור — לא יורד שוב
    await PS.issueProcessStock(run);
    assertEqual(await qty(flour), 60, 'מנה אחת — 50 ק״ג');
    await deleteProductionRun(run);
    assertEqual(await snap(), before, 'מחיקה החזירה למלאי');
    const run2 = await P.startProcessRun({ flowId: fid });
    await completeAllRunSteps(run2);
    await db.inventoryBalances.where('rawMaterialId').equals(flour).modify({ lastCountedAt: '2099-01-01T00:00:00' });
    assertOk((await PS.previewProcessStock(run2)).skipped.some((s) => s.name === 'קמח לבן 704' && s.why === 'נספר אחרי הייצור'));
    assertEqual(PS.runCanIssueStock({ ...(await db.productionRuns.get(run2)), completedAt: '2020-01-01T10:00:00' }), false, 'אצווה ישנה');
    assertEqual(`${await PS.recipeIssuedInFlow(rid)}/${await PS.recipeIssuedInFlow(999999)}`, 'true/false', 'המנה במוצר לא מורידה שוב');
    await deleteProductionRun(run2);
  });

  await testAsync('תוקף במקום מספר מנה, ושינוי שם חומר בלי לנתק מתכונים (מגרסה 759)', async () => {
    const { db } = await import('../js/db.js?v=822');
    const I = await import('../js/inventory-db.js?v=822');
    const K = await import('../js/kitchen-db.js?v=822');
    const kg = 'ק"ג';
    const a = await db.rawMaterials.add({ name: 'שמן סויה 759', unit: kg, unitPrice: 6, active: true, synonyms: ['שמן 759'] });
    const b = await db.rawMaterials.add({ name: 'שמן סויה 759', unit: kg, unitPrice: 7, active: true, isRecipeDefault: true });
    const mk = async (name, lines) => {
      const id = await db.recipes.add({ name, categoryId: 1 });
      for (const [n, q] of lines) await db.recipeIngredients.add({ recipeId: id, name: n, quantity: q, unit: kg, priceSource: 'max' });
      return id;
    };
    const r1 = await mk('מתכון 759', [['שמן סויה 759', 5]]);
    const r2 = await mk('מתכון כפול 759', [['שמן סויה 759', 5], ['שמן 759', 2]]);

    // נקלט בלי כלום, ואחר כך משלימים תוקף — הכמות לא זזה
    await I.receiveInventoryLot({ rawMaterialId: a, qty: 480, unit: kg });
    const moves = await db.inventoryMovements.count();
    assertEqual((await I.assignLooseStockLot(a, { expiresAt: '2027-06-01' })).qty, 480);
    assertEqual((await I.getInventoryBalanceForMaterial(a)).qtyOnHand, 480);
    assertEqual(await db.inventoryMovements.count(), moves);
    let refused = '';
    try { await I.assignLooseStockLot(a, { expiresAt: '2027-06-01' }); } catch (e) { refused = e.message; }
    assertEqual(refused, 'אין מלאי בלי מנה', 'לחיצה שנייה לא מכפילה');
    await I.receiveInventoryLot({ rawMaterialId: b, qty: 16, unit: kg, expiresAt: '2027-05-01' });
    assertEqual((await db.inventoryMovements.where('rawMaterialId').equals(b).last()).packagingBatchNumber, 'תוקף 01.05.2027', 'התוקף נרשם ביומן');

    // שינוי שם
    await K.updateRawMaterial(a, { name: 'שמן 759' });
    assertEqual(await K.renameMaterialInRecipes('שמן סויה 759', 'שמן 759'), 0, 'עוד חומר נקרא בשם הישן — לא נוגעים');
    await K.updateRawMaterial(b, { name: 'שמן 759' });
    assertEqual((await db.rawMaterials.get(a)).synonyms.join(), 'שמן סויה 759', 'השם הישן נשאר ככינוי, השם החדש לא כינוי של עצמו');
    assertEqual(await K.renameMaterialInRecipes('שמן סויה 759', 'שמן 759'), 1);
    const lines = async (id) => (await db.recipeIngredients.where('recipeId').equals(id).toArray()).map((x) => `${x.name}:${x.quantity}`).join('|');
    assertEqual(await lines(r1), 'שמן 759:5');
    assertEqual(await lines(r2), 'שמן סויה 759:5|שמן 759:2', 'מתכון שיש בו כבר השם החדש לא משתנה');
    const mats = await db.rawMaterials.toArray();
    const hit = K.resolveRecipeIngredientMaterial({ name: 'שמן סויה 759', priceSource: 'max' }, { matById: new Map(mats.map((m) => [m.id, m])), byNameKey: K.buildMaterialsByNameKey(mats) });
    assertEqual(hit.mat?.id, b, 'השם הישן עדיין מוצא את החומר');
    assertEqual((await I.listLotsForMaterial({ name: 'שמן סויה 759' })).length, 2, 'והמנות שלו');
    const { materialAllergenDraft } = await import('../js/screens/material-allergens-ui.js?v=822');
    assertOk(materialAllergenDraft(await db.rawMaterials.get(b)).ids.includes('soy'), 'הצעת הסויה לא נעלמת');
  });

  await testAsync('טבלה מהירה — שומרת לאותו מקום, לא דורסת, ובודקת לפני שמירה (מגרסה 764)', async () => {
    const { db } = await import('../js/db.js?v=822');
    const Q = await import('../js/quick-fill.js?v=822');
    const UI = await import('../js/screens/quick-fill-ui.js?v=822');
    const { buildDataGaps } = await import('../js/data-gaps.js?v=822');
    const add = (name, more = {}) => db.products.add({ name, active: true, categoryId: 1, unitPrice: 0, priceUnit: 'unit', ...more });
    const a = await add('מוצר א 764'); const b = await add('מוצר ב 764'); const c = await add('מוצר ג 764', { unitPrice: 9 });

    // בדיקות לפני שמירה
    const state = (t, v) => Q.checkFillRow(t, v).state;
    assertEqual([state('product-price', { price: '' }), state('product-price', { price: '0' }), state('product-price', { price: '12.5' })].join(), 'empty,error,ready');
    assertEqual([state('product-weight', { kg: '900' }), state('product-weight', { kg: '0.9' })].join(), 'error,ready', 'גרמים במקום ק״ג נעצר');
    assertEqual([state('product-shelf', { value: '3', unit: '' }), state('product-shelf', { value: '', unit: 'day' }), state('product-shelf', { value: '3', unit: 'month' })].join(), 'error,empty,ready');
    assertEqual([state('product-trolley', { bake: '', frozen: '200' }), state('flow-shelf', { days: '', frozen: '30' }), state('product-carton', { units: '1.5' })].join(), 'ready,error,error');

    // המסך: שורות רק למה שחסר, שמירה בלחיצה אחת, שורה שגויה נשארת
    const box = document.createElement('div');
    document.body.append(box);
    let exits = 0;
    await UI.openQuickFill(box, { taskId: 'product-price', title: 'מחיר', ids: [a, b, c], onExit: () => { exits += 1; } });
    const row = (id) => box.querySelector(`.qf-row[data-id="${id}"]`);
    assertOk(row(a) && row(b) && !row(c), 'מי שכבר מלא לא מופיע');
    const type = (id, v) => { const i = row(id).querySelector('input'); i.value = v; i.dispatchEvent(new Event('input', { bubbles: true })); };
    const btn = box.querySelector('[data-qf="save"]');
    const wait = async (f) => { for (let i = 0; i < 60 && !f(); i += 1) await new Promise((r) => { setTimeout(r, 25); }); assertOk(f()); };
    assertOk(btn.disabled);
    type(a, '12.5'); type(b, '0'); btn.click();
    await wait(() => row(a).classList.contains('is-saved'));
    assertEqual((await db.products.get(a)).unitPrice, 12.5);
    assertOk(row(b).classList.contains('is-error') && exits === 0, 'השורה השגויה נשארת');
    // מכשיר אחר מילא בינתיים — לא דורסים
    await db.products.update(b, { unitPrice: 7 });
    type(b, '99'); btn.click();
    await wait(() => exits === 1);
    assertEqual((await db.products.get(b)).unitPrice, 7);
    box.remove();

    // חיי מדף ואחסון נשמרים כמו בפרופיל המוצר
    await Q.saveFillRow('product-shelf', a, { value: '3', unit: 'month' });
    await Q.saveFillRow('product-storage', a, { id: 'frozen' });
    const p = await db.products.get(a);
    assertEqual([p.shelfLife, p.shelfLifeValue, p.shelfLifeUnit, p.storageConditions, p.storageConditionId].join('|'), '3 חודשים|3|month|הקפאה|frozen');

    // מחיר לק״ג: חומר באריזה של 13 ק״ג נשמר כמחיר אריזה, עם היסטוריה
    const { getMaterialEffectivePricePerKg } = await import('../js/kitchen-db.js?v=822');
    const m = await db.rawMaterials.add({ name: 'שבבים 764', unit: 'ק"ג', active: true, unitPrice: 0, packageWeightGrams: 13000 });
    await Q.saveFillRow('material-price', m, { perKg: '10' });
    const mat = await db.rawMaterials.get(m);
    assertEqual(`${mat.unitPrice}/${getMaterialEffectivePricePerKg(mat)}`, '130/10');
    assertEqual(await db.rawMaterialPriceHistory.where('rawMaterialId').equals(m).count(), 1);
    assertEqual(await Q.saveFillRow('material-price', m, { perKg: '20' }), 'filled');

    const s = await db.suppliers.add({ name: 'ספק 764' });
    await Q.saveFillRow('supplier-phone', s, { phone: '050-1234567' });
    await Q.saveFillRow('material-supplier', m, { id: String(s) });
    assertEqual(`${(await db.suppliers.get(s)).whatsapp}/${(await db.rawMaterials.get(m)).supplierId}`, `050-1234567/${s}`);

    const g = buildDataGaps({ products: [{ id: 1, name: 'לפי ק״ג', priceUnit: 'kg' }, { id: 2, name: 'לפי יחידה', priceUnit: 'unit' }] });
    assertEqual(g.stations[0].tasks.find((t) => t.id === 'product-weight').missing.map((x) => x.label).join(), 'לפי יחידה', 'מוצר שנמכר בק״ג לא צריך משקל ליחידה');
  });

  await testAsync('מסך גיבוי — שישה כפתורים למעלה, הפעולות שבשימוש קיימות, ומה שהוסר לא חזר (מגרסה 763)', async () => {
    const B = await import('../js/screens/backup.js?v=822');
    const saved = localStorage.getItem('authSession');
    localStorage.setItem('authSession', JSON.stringify({ role: 'manager', status: 'active', read_only: false }));
    const box = document.createElement('div');
    document.body.append(box);
    try {
      await B.renderBackup(box, { navigate() {} });
      assertEqual(box.querySelectorAll('.bk-tiles button').length, 6);
      ['live-sync-now', 'save-good-point-btn', 'backup-history-btn', 'backup-export-tables', 'backup-restore-file', 'prune-old-backups',
        'live-sync-runs-check', 'live-sync-entries-check', 'live-sync-leftovers-check', 'backup-auto-enabled', 'backup-auto-hours',
        'supabase-primary-device', 'choose-default-folder', 'check-app-update', 'force-app-update', 'supabase-enabled',
        'supabase-test', 'live-sync-reseed', 'live-sync-dedupe', 'live-sync-reset'].forEach((id) => assertEqual(box.querySelectorAll(`[id="${id}"]`).length, 1, id));
      ['supabase-url', 'supabase-anon-key', 'supabase-save-config', 'live-sync-probe-send', 'cloud-cutover-btn', 'cloud-production-btn',
        'repair-supplier-links-btn', 'open-finance-import', 'wipe-cloud-btn'].forEach((id) => assertOk(!box.querySelector(`[id="${id}"]`), id));
      assertOk(box.querySelector('[data-backup-section="advanced"]').classList.contains('is-collapsed'), 'פעולות מסוכנות סגורות');
    } finally {
      box.remove();
      if (saved == null) localStorage.removeItem('authSession'); else localStorage.setItem('authSession', saved);
    }
  });

  await testAsync('הזנת דאטה — מה חסר לפי עמדה, ולאן כל שורה פותחת; בלי לכתוב כלום (מגרסה 761)', async () => {
    const { db } = await import('../js/db.js?v=822');
    const { buildDataGaps, loadDataGaps, materialHasPrice } = await import('../js/data-gaps.js?v=822');
    const { dataEntryHTML } = await import('../js/screens/data-entry.js?v=822');
    const task = (g, id) => g.stations.flatMap((s) => s.tasks).find((t) => t.id === id);

    const g = buildDataGaps({
      products: [
        { id: 1, name: 'ב', unitPrice: 10, categoryId: 5, unitsPerCarton: 4, shelfLifeValue: 5, shelfLifeUnit: 'days' },
        { id: 2, name: 'א', unitPrice: 0, categoryId: 6 }, { id: 3, name: 'ישן', active: false },
      ],
      categories: [{ id: 5, groupId: 1 }, { id: 6, groupId: 2 }],
      binder: new Map([[1, []], [2, ['הרכב', 'אפייה']]]),
      flows: [{ id: 1, name: 'תזרים', categoryGroupId: 1 }, { id: 2, name: 'בצק', flowKind: 'process', shelfLifeDays: 3 }],
      flowSteps: [{ flowId: 1 }],
      usedMaterials: [{ id: 1, name: 'מים', isFree: true }, { id: 2, name: 'סוכר', unitPrice: 3 }, { id: 3, name: 'קמח' }],
      materials: [{ id: 2, name: 'סוכר' }, { id: 3, name: 'קמח' }],
      lots: [{ id: 1, rawMaterialId: 2, qtyOnHand: 5 }, { id: 2, rawMaterialId: 3, qtyOnHand: 5, expiresAt: '2027-01-01' }, { id: 3, rawMaterialId: 3, qtyOnHand: 0 }],
    });
    const names = (id) => task(g, id).missing.map((m) => m.label).join('|');
    assertEqual(names('product-price'), 'א', 'מוצר לא פעיל לא נספר');
    assertEqual(names('composition'), 'א');
    assertEqual(JSON.stringify(task(g, 'product-price').missing[0].go), JSON.stringify({ to: 'product', id: 2, sec: 'sell' }));
    assertEqual(names('product-flow'), 'א', 'שיוך דרך הקטגוריה הכללית נחשב');
    assertEqual(names('flow-steps') || 'מלא', 'מלא');
    assertEqual(names('flow-recipe'), 'בצק');
    assertEqual(names('material-price'), 'קמח', 'מים בחינם לא חסר מחיר');
    assertEqual(names('lot-ref'), 'סוכר', 'תוקף מספיק, ומנה ריקה לא נספרת');
    assertEqual(g.first[0].id, 'material-price', 'קודם מה שמשפיע על העלות');
    assertOk(materialHasPrice({ isFree: true }) && !materialHasPrice({}));
    assertEqual(g.stations.reduce((n, s) => n + s.missing, 0), g.missing);
    const html = dataEntryHTML(g, { open: new Set(['de-s-materials']) });
    assertOk(html.indexOf('>מוצרים</h4>') < html.indexOf('>תזרימים</h4>') && g.stations[0].title === 'תיעוד יצור', 'מוצרים ותזרימים בתוך תיעוד יצור');
    assertOk(html.includes('חסר 1 מתוך 2') && html.includes('data-bulk="allergens"'));

    const count = async () => JSON.stringify((await Promise.all(['products', 'rawMaterials', 'recipes', 'recipeVersions', 'flows', 'settings', 'haccpPrpControls'].map((t) => db[t].toArray()))).map((rows) => rows.filter((r) => r.key !== 'liveSync')));
    const id = await db.rawMaterials.add({ name: 'חומר בלי מחיר 761', unit: 'ק"ג', active: true });
    const { addRecipe, addRecipeCategory, addRecipeIngredient } = await import('../js/kitchen-db.js?v=822');
    const rid = await addRecipe({ categoryId: await addRecipeCategory('קטגוריה 761'), name: 'מתכון 761' });
    await addRecipeIngredient(rid, { name: 'חומר בלי מחיר 761', quantity: 1, unit: 'ק"ג', rawMaterialId: id });
    const before = await count();
    const live = await loadDataGaps();
    assertOk(task(live, 'material-price').missing.some((m) => m.label === 'חומר בלי מחיר 761'), 'חומר שבמתכון נספר');
    assertOk(task(live, 'recipe-prep').missing.some((m) => m.label === 'מתכון 761'));
    assertOk((await count()) === before, 'קריאה בלבד');
  });

  await testAsync('הזנת דאטה — «לא רלוונטי» לא נספר, אפשר להחזיר, ובטיחות נשארת חובה (מגרסה 765)', async () => {
    const { db, getSetting } = await import('../js/db.js?v=822');
    const G = await import('../js/data-gaps.js?v=822');
    const { renderDataEntry, dataEntryHTML } = await import('../js/screens/data-entry.js?v=822');
    const task = (g, id) => g.stations.flatMap((s) => s.tasks).find((t) => t.id === id);
    const src = {
      products: [{ id: 1, name: 'א' }, { id: 2, name: 'ב' }],
      usedMaterials: [{ id: 3, name: 'קמח' }],
      notRelevant: { 'product-image': ['א'], 'product-trolley': ['א', 'ב'], 'material-allergens': ['קמח'], employees: ['רשימת עובדים'] },
    };
    const g = G.buildDataGaps(src);
    const plain = G.buildDataGaps({ ...src, notRelevant: {} });
    const img = task(g, 'product-image');
    assertEqual([img.missing.map((m) => m.label), img.total, img.skipped.length].join('/'), 'ב/1/1');
    assertOk(!img.single, 'נשארה רשימה, גם כשנשאר פריט אחד');
    assertOk(task(g, 'product-trolley').skipped.length === 2 && task(g, 'employees').single, 'נושא שכולו לא רלוונטי עדיין מוצג, כדי שאפשר יהיה להחזיר');
    assertEqual(task(g, 'material-allergens').missing.length, 1, 'אלרגנים תמיד חובה');
    assertEqual(plain.missing - g.missing, 4);
    assertEqual(g.skipped, 4);
    assertOk(!dataEntryHTML(g).includes('data-mark="material-allergens"') && dataEntryHTML(g).includes('data-mark="product-image"'));
    let blocked = false;
    try { await G.setGapNotRelevant('lot-ref', ['קמח'], true); } catch { blocked = true; }
    assertOk(blocked);

    // המסך: סימון, שמירה והחזרה. הנתון של המוצר לא משתנה
    const id = await db.products.add({ name: 'מוצר 765 "מיוחד"', active: true, categoryId: 1, unitPrice: 5 });
    const row = JSON.stringify(await db.products.get(id));
    const box = document.createElement('div');
    box.dataset.screen = 'dataEntry';
    document.body.append(box);
    const wait = async (f) => { for (let i = 0; i < 100 && !f(); i += 1) await new Promise((r) => { setTimeout(r, 30); }); assertOk(f()); };
    const find = (attr, name) => [...box.querySelectorAll(`[${attr}]`)].find((b) => (b.dataset.pick || b.dataset.name) === name);
    await renderDataEntry(box);
    box.querySelector('[data-mark="product-image"]').click();
    assertOk(box.querySelector('[data-mark-save]').disabled);
    find('data-pick', 'מוצר 765 "מיוחד"').click();
    await renderDataEntry(box);
    assertEqual(find('data-pick', 'מוצר 765 "מיוחד"').getAttribute('aria-pressed'), 'true', 'רענון באמצע לא מוחק את הבחירה');
    box.querySelector('[data-mark-save]').click();
    await wait(() => find('data-unskip', 'מוצר 765 "מיוחד"'));
    assertEqual((await getSetting('dataNotRelevant.product-image')).join(), 'מוצר 765 "מיוחד"');
    assertEqual(JSON.stringify(await db.products.get(id)), row);
    find('data-unskip', 'מוצר 765 "מיוחד"').click();
    await wait(() => !box.querySelector('[data-unskip]'));
    assertEqual((await getSetting('dataNotRelevant.product-image')).length, 0);
    box.remove();
  });

  await testAsync('תמונות ברצף — נשמר ועובר לבא, צילום חוזר, ולא מחליף תמונה קיימת (מגרסה 766)', async () => {
    const { db, getSetting } = await import('../js/db.js?v=822');
    const { openPhotoRun } = await import('../js/screens/photo-run.js?v=822');
    const ids = [];
    for (const n of ['א', 'ב', 'ג', 'ד']) ids.push(await db.products.add({ name: `תמונה ${n} 766`, active: true, categoryId: 1, unitPrice: 5 }));
    const photo = async (color) => {
      const c = document.createElement('canvas'); c.width = 1600; c.height = 1200;
      const x = c.getContext('2d'); x.fillStyle = color; x.fillRect(0, 0, 1600, 1200);
      return new File([await new Promise((r) => { c.toBlob(r, 'image/jpeg'); })], 'p.jpg', { type: 'image/jpeg' });
    };
    const box = document.createElement('div');
    document.body.append(box);
    let exits = 0;
    openPhotoRun(box, { items: ids.map((id, i) => ({ id, label: `תמונה ${'אבגד'[i]} 766` })), onExit: () => { exits += 1; } });
    const now = () => box.querySelector('.pr-now h3').textContent;
    const wait = async (f) => { for (let i = 0; i < 100 && !f(); i += 1) await new Promise((r) => { setTimeout(r, 30); }); assertOk(f(), now()); };
    const shoot = async (color, file) => {
      const input = box.querySelector('[data-photo][capture]');
      const dt = new DataTransfer(); dt.items.add(file || await photo(color));
      input.files = dt.files; input.dispatchEvent(new Event('change', { bubbles: true }));
    };
    const click = (act) => box.querySelector(`[data-pr="${act}"]`).click();
    const image = async (i) => (await db.products.get(ids[i])).imageDataUrl;

    await shoot('red');
    await wait(() => now() === 'תמונה ב 766');
    const first = await image(0);
    const bmp = new Image(); bmp.src = first; await bmp.decode();
    assertEqual(`${bmp.width}x${bmp.height}`, '640x480', 'מוקטן כדי לא לנפח את הגיבוי');
    assertEqual((await db.products.get(ids[0])).unitPrice, 5);

    // צילום חוזר מחליף, וחוזרים למקום שהיינו בו
    click('redo');
    assertEqual(now(), 'תמונה א 766');
    await shoot('blue');
    await wait(() => now() === 'תמונה ב 766');
    assertOk(await image(0) !== first);

    // קובץ שאינו תמונה: נשארים באותו מוצר
    await shoot('', new File(['x'], 'x.txt', { type: 'text/plain' }));
    await wait(() => !box.querySelector('[data-pr="skip"]').disabled);
    assertOk(now() === 'תמונה ב 766' && !(await image(1)));

    // תמונה שנוספה בינתיים במכשיר אחר לא מוחלפת
    await db.products.update(ids[1], { imageDataUrl: first });
    await shoot('green');
    await wait(() => now() === 'תמונה ג 766');
    assertOk(await image(1) === first);
    click('none');
    await wait(() => now() === 'תמונה ד 766');
    assertOk((await getSetting('dataNotRelevant.product-image')).includes('תמונה ג 766'));
    click('skip');
    assertOk(now().includes('האחרון') && !(await image(3)));
    click('back');
    assertEqual(exits, 1);
    box.remove();
  });

  await testAsync('תזכורת גיבוי — רק אחרי יומיים בלי גיבוי בענן, ורק במכשיר שמגבה (מגרסה 766)', async () => {
    const { backupReminder } = await import('../js/backup-reminder.js?v=822');
    const now = Date.parse('2026-12-23T12:00:00Z');
    const at = (h) => new Date(now - h * 3600000).toISOString();
    assertEqual(backupReminder({ lastSyncAt: at(47) }, now), null);
    assertEqual(backupReminder({ lastSyncAt: at(49) }, now).days, 2);
    assertEqual(backupReminder({ lastSyncAt: at(200), primaryDevice: false }, now), null);
    assertEqual(backupReminder({}, now), null, 'מכשיר חדש');
    assertEqual(backupReminder({ lastSyncError: 'אין רשת' }, now).days, null);
  });

  await testAsync('העתקה ממוצר דומה — רק מה שחסר, בלי מחיר ומשקל (מגרסה 767)', async () => {
    const { db } = await import('../js/db.js?v=822');
    const C = await import('../js/product-copy.js?v=822');
    const box767 = await db.rawMaterials.add({ name: 'קרטון 767', unit: 'יחידה', active: true, unitPrice: 4, packUnitsCount: 1 });
    const src = await db.products.add({
      name: 'מקור 767', active: true, categoryId: 1, unitPrice: 20, priceUnit: 'unit', unitWeightKg: 0.9, unitsPerCarton: 8, trolleyFrozenUnits: 200,
      shelfLife: '3 חודשים', shelfLifeValue: 3, shelfLifeUnit: 'month', storageConditionId: 'frozen', storageConditions: 'הקפאה',
      packagingItems: [{ materialId: box767, productsPer: 8, name: 'קרטון 767' }], packagingCost: 0.5,
    });
    const empty = await db.products.add({ name: 'ריק 767', active: true, categoryId: 1, unitPrice: 0, priceUnit: 'unit' });
    const part = await db.products.add({ name: 'חלקי 767', active: true, categoryId: 1, unitPrice: 7, priceUnit: 'unit', unitsPerCarton: 12, packagingCost: 1.1 });
    const get = (id) => db.products.get(id);
    const ids = (plan) => plan.map((f) => f.id).join();
    assertEqual(ids(C.copyPlan(await get(src), await get(empty))), 'carton,frozen,shelf,storage,packaging');
    assertEqual(ids(C.copyPlan(await get(src), await get(part))), 'frozen,shelf,storage', 'עלות אריזה שנרשמה ביד נשארת');
    assertEqual(ids(C.copyPlan(await get(src), await get(src))), '');

    // דרך המסך
    const { openProductCopy } = await import('../js/screens/product-copy-ui.js?v=822');
    const box = document.createElement('div');
    document.body.append(box);
    let exits = 0;
    await openProductCopy(box, { onExit: () => { exits += 1; } });
    const sel = box.querySelector('#pc-source');
    sel.value = String(src); sel.dispatchEvent(new Event('change', { bubbles: true }));
    box.querySelector('[data-field="storage"]').click();
    for (const id of [empty, part]) box.querySelector(`[data-target="${id}"]`).click();
    box.querySelector('[data-pc="save"]').click();
    for (let i = 0; i < 100 && !(await get(empty)).packagingItems?.length; i += 1) await new Promise((r) => { setTimeout(r, 30); });
    for (let i = 0; i < 100 && box.querySelector(`[data-target="${empty}"]`); i += 1) await new Promise((r) => { setTimeout(r, 30); });
    const e = await get(empty); const p = await get(part);
    assertEqual([e.unitsPerCarton, e.trolleyFrozenUnits, e.shelfLife, e.packagingItems[0].materialId === box767, e.packagingCost].join('|'), '8|200|3 חודשים|true|0.5');
    assertOk(!e.storageConditionId, 'מה שלא נבחר לא הועתק');
    assertOk(!(e.unitPrice > 0) && !(e.unitWeightKg > 0), 'מחיר ומשקל לא מועתקים');
    assertEqual([p.unitsPerCarton, p.packagingCost, p.unitPrice, p.trolleyFrozenUnits].join('|'), '12|1.1|7|200');
    box.querySelector('[data-pc="back"]').click();
    assertEqual(exits, 1);
    box.remove();
  });

  await testAsync('צ׳קליסט הכנות שנמחק חוזר מהאצווה האחרונה, וקישור לא נמחק כשהמשימה עוד לא ירדה (מגרסה 779)', async () => {
    const DB = await import('../js/db.js?v=822');
    const { db } = DB;
    const C = await import('../js/screens/flow-checklists.js?v=822');
    const until = async (ok, msg) => { for (let i = 0; i < 150; i += 1) { const v = await ok(); if (v) return v; await wait(20); } throw new Error(`לא קרה: ${msg}`); };
    const group = await db.categoryGroups.add({ name: 'קבוצה 779', sortOrder: 1 });
    const flow = await db.flows.add({ name: 'תזרים 779', categoryGroupId: group, categoryId: null });
    const run = async (date, names) => {
      const id = await db.productionRuns.add({ flowId: flow, flowName: 'תזרים 779', date, status: 'completed' });
      for (const [i, name] of names.entries()) await db.runPreparationChecks.add({ runId: id, flowPreparationId: null, name, sortOrder: i, checked: true });
      return id;
    };
    const runs = [await run('2026-11-05', ['ישן']), await run('2026-11-24', ['קמח', 'ניילונים', 'שמן']), await run('2026-12-13', [])];
    const names = async () => (await DB.getFlowPreparations(flow, { pruneDuplicates: true })).map((p) => p.name).join();
    const row = { id: flow, name: 'תזרים 779' };

    const missing = await C.flowsMissingPreps([row]);
    assertEqual(missing[0].names.join(), 'קמח,ניילונים,שמן', 'מהאצווה האחרונה שהיה בה צ׳קליסט');
    const box = document.createElement('div');
    document.body.appendChild(box);
    box.innerHTML = C.missingPrepsHTML(missing);
    let done = 0;
    C.bindMissingPreps(box, missing, () => { done += 1; });
    box.querySelector('[data-restore-preps]').click();
    await until(() => done, 'הוחזר');
    assertEqual(await names(), 'קמח,ניילונים,שמן');
    assertEqual((await C.flowsMissingPreps([row])).length, 0, 'ההודעה נעלמת');
    assertEqual((await C.prepsFromLastRun(flow)).names.length, 0, 'לא מציע מאצוות ישנות יותר');
    assertEqual((await db.runPreparationChecks.where('runId').equals(runs[1]).count()), 3, 'האצווה הישנה לא השתנתה');

    // בעריכת התזרים: משימה שהוסרה מוצעת להחזרה בלחיצה
    await DB.deleteFlowPreparation((await DB.getFlowPreparations(flow))[1].id);
    box.innerHTML = await C.flowChecklistsManageHTML(flow, { kinds: ['prep'] });
    C.bindFlowChecklistsManage(box, flow, { kinds: ['prep'] });
    assertEqual(box.querySelectorAll('.fcl-past').length, 1);
    assertOk(![...box.querySelectorAll('.fcl-lib')].some((b) => b.textContent.includes('ניילונים')), 'לא מוצעת פעמיים');
    box.querySelector('.fcl-past').click();
    await until(async () => (await names()).includes('ניילונים'), 'חזרה');

    // המשימה עוד לא ירדה מהענן: הקישור נשאר, והרשימה חוזרת כשהיא מגיעה
    const link = (await db.flowChecklistItems.where('flowId').equals(flow).toArray())[0];
    const task = await db.checklistTasks.get(link.checklistTaskId);
    await db.checklistTasks.delete(task.id);
    assertOk(!(await names()).includes(task.name));
    await db.checklistTasks.put(task);
    assertOk((await names()).includes(task.name), 'הקישור לא נמחק בינתיים');

    box.remove();
    await db.flowChecklistItems.where('flowId').equals(flow).delete();
    await db.checklistTasks.where('categoryGroupId').equals(group).delete();
    for (const id of runs) { await db.runPreparationChecks.where('runId').equals(id).delete(); await db.productionRuns.delete(id); }
    await db.flows.delete(flow);
    await db.categoryGroups.delete(group);
  });

  await testAsync('סנכרון: ניקוי כפילויות לא מוחק משימת צ׳קליסט שעוד לא ירדה מהענן (מגרסה 780)', async () => {
    const { db } = await import('../js/db.js?v=822');
    const S = await import('../js/supabase-sync.js?v=822');
    const { rowFingerprint, rowDedupeFingerprint } = await import('../js/sync/collections.js?v=822');
    const flow = await db.flows.add({ name: 'תזרים 780', categoryGroupId: 1, categoryId: null });
    const tasks = [];
    for (const name of ['קמח 780', 'קמח 780', 'שמן 780']) tasks.push(await db.checklistTasks.add({ name, categoryGroupId: 1, categoryId: null, sortOrder: 1 }));
    const link = (checklistTaskId, sortOrder) => db.flowChecklistItems.add({ flowId: flow, checklistTaskId, sortOrder });
    const [first, twin, other] = [await link(tasks[0], 1), await link(tasks[1], 2), await link(tasks[2], 3)];
    const waiting = [await link(987654, 4), await link(null, 5), await link(undefined, 6)];
    try {
      await S.dedupeFlowChecklistLinksByName();
      const left = (await db.flowChecklistItems.where('flowId').equals(flow).toArray()).map((l) => l.id);
      assertEqual(left.sort((x, y) => x - y).join(), [first, other, ...waiting].join(), 'רק הכפילות האמיתית נמחקה');
      assertOk(!left.includes(twin));
      for (const fp of [rowFingerprint, rowDedupeFingerprint]) {
        assertEqual(fp('flowChecklistItems', { flowId: flow, checklistTaskId: null }), '', 'קישורים בלי משימה אינם כפילויות זה של זה');
        assertOk(fp('flowChecklistItems', { flowId: flow, checklistTaskId: 5 }) !== fp('flowChecklistItems', { flowId: flow, checklistTaskId: 6 }));
      }
    } finally {
      await db.flowChecklistItems.where('flowId').equals(flow).delete();
      for (const id of tasks) await db.checklistTasks.delete(id);
      await db.flows.delete(flow);
    }
  });

  await testAsync('הוראות הכנה — פרופיל אפייה והגדרות מכונה מתחת לשלב, מהמקום שבו הם רשומים (מגרסה 778)', async () => {
    const { db } = await import('../js/db.js?v=822');
    const K = await import('../js/kitchen-db.js?v=822');
    const P = await import('../js/prep-guides.js?v=822');
    const UI = await import('../js/screens/prep-guides-ui.js?v=822');
    const until = async (ok, msg) => { for (let i = 0; i < 150; i += 1) { const v = await ok(); if (v) return v; await wait(20); } throw new Error(`לא קרה: ${msg}`); };
    const cat = await db.categories.add({ name: 'מכונות 778', sortOrder: 1 });
    const add = (name) => db.products.add({ name, active: true, categoryId: cat, unitPrice: 5, priceUnit: 'unit' });
    const [a, b] = [await add('א 778'), await add('ב 778')];
    const machine = await db.productionMachines.add({ name: 'מרדד 778', sortOrder: 1 });
    const field = await db.productionMachineFields.add({ machineId: machine, name: 'עובי', measureKind: 'length', unit: 'mm', sortOrder: 1 });
    const setup = async (target, value) => {
      const id = await db.productionMachineProducts.add({ machineId: machine, productId: null, categoryId: null, recipeId: null, categoryGroupId: null, sortOrder: 1, ...target });
      return { id, valueId: await db.productionMachineProductValues.add({ assignmentId: id, fieldId: field, value }) };
    };
    const forA = await setup({ targetType: 'product', productId: a }, 3);
    const forCat = await setup({ targetType: 'category', categoryId: cat }, 9);
    const profile = await K.addBakingProfile({ name: 'פרופיל 778', ovenLargeEnabled: true, largeBakeTempC: 210, largeBakeTimeMinutes: 17 });
    const profileId = Number(profile?.id ?? profile);

    const g = await P.createPrepGuide('מכונות 778', [{ name: 'רידוד', machineName: 'מרדד 778' }, { name: 'ציפוי' }]);
    await P.assignPrepGuide(g.id, [a, b], true);
    const setupOf = async (id, i) => P.prepStepSetup((await P.loadProductPrep(id)).steps[i]).join('|');
    assertOk((await setupOf(a, 0)).includes('עובי 3'), 'ההגדרה של המוצר');
    assertOk((await setupOf(b, 0)).includes('עובי 9'), 'אין למוצר — של הקטגוריה');
    assertEqual(P.prepStepParams((await P.loadProductPrep(a)).steps[0]), '', 'שם המכונה פעם אחת, מתחת לשלב');

    // בטופס: בוחרים הגדרה ופרופיל, ורואים את הפרמטרים לפני השמירה
    if (!document.getElementById('modal-overlay')) document.body.insertAdjacentHTML('beforeend', '<div id="modal-overlay" class="hidden"><div class="modal"><h2 id="modal-title"></h2><div id="modal-body"></div><div id="modal-footer"></div></div></div>');
    const pick = (id, label) => {
      const sel = document.getElementById(id);
      sel.value = [...sel.options].find((o) => o.textContent === label).value;
      sel.dispatchEvent(new Event('input', { bubbles: true }));
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    };
    await UI.openProductPrep(a, { stepId: g.steps[0].id });
    assertOk(document.getElementById('pg-set-text').textContent.includes('עובי 3'));
    pick('pg-set', 'קטגוריה מכונות 778');
    assertOk(document.getElementById('pg-set-text').textContent.includes('עובי 9'));
    document.querySelector('[data-save="one"]').click();
    await until(async () => (await setupOf(a, 0)).includes('עובי 9'), 'ההגדרה שנבחרה');
    await UI.openProductPrep(a, { stepId: g.steps[1].id });
    pick('pg-profile', 'פרופיל 778');
    assertOk(document.getElementById('pg-profile-text').textContent.includes('210'));
    document.querySelector('[data-save="all"]').click();
    await until(async () => (await setupOf(b, 1)).includes('210'), 'הפרופיל אצל כל המוצרים');

    // נשמר קישור ולא מספרים: שינוי ברישום המכונה מגיע לשלב, והעותק שבאצווה לא משתנה
    const { groupSamePrep } = P;
    const before = (await P.loadProductPrep(b)).steps;
    await db.productionMachineProductValues.update(forCat.valueId, { value: 12 });
    assertOk((await setupOf(b, 0)).includes('עובי 12'));
    assertEqual(groupSamePrep([{ steps: before }, { steps: (await P.loadProductPrep(b)).steps }]).length, 2, 'האצווה תציע לעדכן');
    // ההגדרה שנבחרה נמחקה: חוזרים לזו של המוצר
    await db.productionMachineProducts.delete(forCat.id);
    assertOk((await setupOf(a, 0)).includes('עובי 3'));
    assertEqual(await setupOf(b, 0), '⚙️ מרדד 778', 'בלי הגדרות — שם המכונה');

    document.querySelector('#modal-footer .modal-cancel')?.click();
    await wait(100);
    document.querySelector('#modal-footer .modal-cancel')?.click();
    for (const x of [forA, forCat]) await db.productionMachineProductValues.delete(x.valueId);
    await db.productionMachineProducts.delete(forA.id);
    await db.productionMachineFields.delete(field);
    await db.productionMachines.delete(machine);
    await db.bakingProfiles.delete(profileId);
    await db.settings.delete(`prepGuide.${g.id}`);
    for (const id of [a, b]) await db.products.delete(id);
    await db.categories.delete(cat);
  });

  await testAsync('הוראות הכנה — משיכה מהתזרים: דף אחד לתזרים, בלי כפילות ובלי לגעת בתזרים (מגרסה 777)', async () => {
    const { db } = await import('../js/db.js?v=822');
    const P = await import('../js/prep-guides.js?v=822');
    const UI = await import('../js/screens/prep-guides-ui.js?v=822');
    const until = async (ok, msg) => { for (let i = 0; i < 150; i += 1) { const v = await ok(); if (v) return v; await wait(20); } throw new Error(`לא קרה: ${msg}`); };
    const cat = await db.categories.add({ name: 'משיכה 777', sortOrder: 1 });
    const add = (name) => db.products.add({ name, active: true, categoryId: cat, unitPrice: 5, priceUnit: 'unit' });
    const [a, b, c, d] = [await add('וניל 777'), await add('תפוז 777'), await add('שוקולד 777'), await add('כתוב 777')];
    const flow = async (name, steps, ids) => {
      const id = await db.flows.add({ name, categoryId: null, isDefault: false });
      for (const [i, n] of steps.entries()) await db.flowSteps.add({ flowId: id, name: n, sortOrder: i });
      for (const p of ids) await db.productFlowLinks.add({ productId: p, flowId: id });
      return id;
    };
    const f1 = await flow('מאפינס 777', ['שקילה', 'מילוי', 'אפייה'], [a, b, c, d]);
    const f2 = await flow('קראנץ 777', ['קיפול', 'תפיחה'], [c]);
    const get = (id) => db.products.get(id);
    const own = await P.createPrepGuide('ביד 777', [{ name: 'שלי' }]);
    await P.assignPrepGuide(own.id, [d], true);

    // לחיצה כפולה ושני מוצרים יחד: דף אחד
    const [r1, r2] = await Promise.all([P.pullFromFlow(f1, [a]), P.pullFromFlow(f1, [b, d])]);
    assertOk(r1.created && !r2.created && r1.guide.id === r2.guide.id);
    assertEqual(r2.count, 1, 'מוצר עם הוראות לא נספר');
    assertEqual((await get(d)).prepGuideId, own.id, 'ההוראות שנכתבו ביד נשארו');
    assertEqual(r1.guide.steps.map((s) => s.name).join(), 'שקילה,מילוי,אפייה');
    await P.renamePrepGuide(r1.guide.id, 'שם אחר 777');
    await P.deletePrepStep(r1.guide.id, r1.guide.steps[0].id);
    assertEqual((await P.stepsFromFlow(f1)).length, 3, 'התזרים לא השתנה');

    // מסך כל התזרימים: מוצר עם שני תזרימים מחכה לבחירה, ומצטרף לדף שכבר נמשך גם אחרי שינוי שם
    const all = await Promise.all([a, b, c, d].map(get));
    const plan = await P.loadPullPlan(all);
    assertEqual(plan.done, 3);
    assertEqual(plan.rows.map((r) => r.flowIds.length).join(), '2');
    assertEqual(plan.flows.find((f) => f.id === f1).guideName, 'שם אחר 777');
    const box = document.createElement('div');
    document.body.appendChild(box);
    UI.resetPrepGuides();
    const draw = () => UI.renderPrepGuides(box, { rerender: draw, onExit() {} });
    await draw();
    box.querySelector('#pg-pull').click();
    const sel = await until(() => box.querySelector(`[data-product="${c}"]`), 'בחירת תזרים למוצר');
    assertEqual(sel.value, '0');
    // רק המוצרים של הבדיקה הזו
    box.querySelectorAll('[data-flow]').forEach((x) => { if (![f1, f2].includes(Number(x.dataset.flow)) && x.checked) x.click(); });
    assertOk(box.querySelector('#pg-pull-go').disabled, 'בלי בחירה אין מה למשוך');
    sel.value = String(f2);
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    box.querySelector('#pg-pull-go').click();
    await until(async () => (await get(c)).prepGuideId, 'המוצר שויך');
    assertEqual((await P.getPrepGuide((await get(c)).prepGuideId)).name, 'קראנץ 777');

    // ✕ והחזרה בדף
    await until(() => box.querySelector('#pg-new'), 'חזרה לרשימת הדפים');
    UI.resetPrepGuides(r1.guide.id);
    await draw();
    box.querySelector('.pg-x').click();
    (await until(() => box.querySelector('#pg-undo'), 'נמחק')).click();
    await until(async () => (await P.getPrepGuide(r1.guide.id)).steps.length === 2, 'הוחזר');
    assertEqual((await P.getPrepGuide(r1.guide.id)).steps[0].name, 'מילוי');

    // ✕ בחלון של מוצר: בדף משותף יורד רק ממנו, בדף של מוצר אחד נמחק ואפשר להחזיר
    const names = async (id) => (await P.loadProductPrep(id)).steps.map((s) => s.name).join();
    if (!document.getElementById('modal-overlay')) document.body.insertAdjacentHTML('beforeend', '<div id="modal-overlay" class="hidden"><div class="modal"><h2 id="modal-title"></h2><div id="modal-body"></div><div id="modal-footer"></div></div></div>');
    await UI.openProductPrep(a);
    document.querySelector('#modal-body .pg-x').click();
    await until(async () => (await names(a)) === 'אפייה', 'ירד מהמוצר');
    assertEqual(await names(b), 'מילוי,אפייה');
    await until(() => document.querySelector('.pp-show'), 'אפשר להחזיר');
    await UI.openProductPrep(c);
    document.querySelector('#modal-body .pg-x').click();
    await until(async () => (await names(c)) === 'תפיחה', 'נמחק מהדף');
    (await until(() => document.getElementById('pp-undo'), 'כפתור החזרה')).click();
    await until(async () => (await names(c)) === 'קיפול,תפיחה', 'הוחזר למקום');

    document.querySelector('#modal-footer .modal-cancel')?.click();
    UI.resetPrepGuides();
    box.remove();
    for (const f of [f1, f2]) {
      await db.flowSteps.where('flowId').equals(f).delete();
      await db.flows.delete(f);
    }
    for (const id of [a, b, c, d]) {
      await db.settings.delete(`prepGuide.${(await get(id)).prepGuideId}`);
      await db.productFlowLinks.where('productId').equals(id).delete();
      await db.products.delete(id);
    }
    await db.categories.delete(cat);
  });

  await testAsync('הוראות הכנה — דף אחד לכמה מוצרים, תיקון בדף לא דורס שינוי במוצר (מגרסה 772)', async () => {
    const { db } = await import('../js/db.js?v=822');
    const P = await import('../js/prep-guides.js?v=822');
    const fail = async (fn) => { try { await fn(); return ''; } catch (e) { return e.message; } };
    const add = (name) => db.products.add({ name, active: true, categoryId: 1, unitPrice: 5, priceUnit: 'unit' });
    const [a, b, c] = [await add('וניל 772'), await add('תפוז 772'), await add('שוקולד 772')];
    const get = (id) => db.products.get(id);

    const g = await P.createPrepGuide('בחושות 772', [{ name: 'מילוי', detail: '70 גרם' }, { name: 'אפייה', tempC: 165, minutes: '40' }, { name: 'קירור' }]);
    assertOk((await fail(() => P.createPrepGuide('בחושות 772'))).includes('כבר יש'));
    assertOk((await fail(() => P.savePrepStep(g.id, { name: 'אפייה', tempC: 900 }))).includes('300'));
    await P.assignPrepGuide(g.id, [a, b, c], true);
    assertOk((await fail(() => P.deletePrepGuide(g.id))).includes('3'), 'דף בשימוש לא נמחק');
    assertEqual((await get(a)).unitPrice, 5, 'השיוך לא נוגע במחיר');

    const [fill, bake, cool] = g.steps;
    await db.products.update(c, { prepChanges: { guideId: g.id, edited: { [bake.id]: { minutes: 35 } }, hidden: [cool.id], added: [{ id: 'x', name: 'ציפוי', after: cool.id }] } });
    const names = async (id) => P.resolvePrepSteps(await P.getPrepGuide(g.id), await get(id)).map((s) => `${s.name}${s.minutes || ''}`).join();
    assertEqual(await names(a), 'מילוי,אפייה40,קירור');
    assertEqual(await names(c), 'מילוי,אפייה35,ציפוי');
    // תיקון בדף: החום מתעדכן גם במוצר ששינה רק את הזמן
    await P.savePrepStep(g.id, { ...bake, tempC: 170, minutes: 42 });
    const own = P.resolvePrepSteps(await P.getPrepGuide(g.id), await get(c)).find((s) => s.id === bake.id);
    assertEqual([own.tempC, own.minutes, own.changed.join()].join('|'), '170|35|minutes');

    const rows = await Promise.all([a, b, c].map(async (id) => ({ name: (await get(id)).name, steps: P.resolvePrepSteps(await P.getPrepGuide(g.id), await get(id)) })));
    assertEqual(P.groupSamePrep(rows).map((x) => x.rows.length).join(), '2,1', 'מוצרים זהים מתאחדים');

    await P.orderPrepSteps(g.id, [cool.id, fill.id]);
    assertEqual((await P.getPrepGuide(g.id)).steps.map((s) => s.name).join(), 'קירור,מילוי,אפייה', 'שלב שלא היה על המסך לא נעלם');

    // הסרה וסימון חוזר שומרים את השינוי; שינוי של דף אחר לא חל
    await P.assignPrepGuide(g.id, [c], false);
    await P.assignPrepGuide(g.id, [c], true);
    assertOk((await names(c)).includes('אפייה35'));
    const other = await P.createPrepGuide('אחר 772', g.steps);
    await P.assignPrepGuide(other.id, [c], true);
    assertEqual(await names(a), 'קירור,מילוי,אפייה42');
    assertEqual(P.resolvePrepSteps(other, await get(c)).map((s) => s.name).join(), 'מילוי,אפייה,קירור');

    const { exportAllData } = await import('../js/db.js?v=822');
    assertOk((await exportAllData()).settings.some((r) => r.key === `prepGuide.${g.id}`), 'הדפים נכנסים לגיבוי');

    // דרך המסך
    const UI = await import('../js/screens/prep-guides-ui.js?v=822');
    const box = document.createElement('div');
    document.body.append(box);
    UI.resetPrepGuides();
    let draws = 0;
    const draw = async () => { await UI.renderPrepGuides(box, { rerender: draw, onExit: () => {} }); draws += 1; };
    const until = async (ok) => { for (let i = 0; i < 150 && !(await ok()); i += 1) await new Promise((r) => { setTimeout(r, 20); }); return ok(); };
    await draw();
    box.querySelector(`tr[data-guide="${g.id}"]`).click();
    assertOk(await until(() => box.querySelector('#pg-add-name')));
    box.querySelector('#pg-add-name').value = 'אריזה';
    box.querySelector('#pg-add').click();
    assertOk(await until(() => box.querySelectorAll('.fs-step').length === 4), 'שלב נוסף מהמסך');
    box.querySelector(`.pg-product[value="${b}"]`).click();
    assertOk(await until(async () => !(await get(b)).prepGuideId), 'הורדת סימון נשמרת מיד');
    box.remove();
  });

  await testAsync('הוראות הכנה — שינוי במוצר אחד או בכולם, הסתרה, שלב נוסף וחזרה (מגרסה 773)', async () => {
    const { db } = await import('../js/db.js?v=822');
    const P = await import('../js/prep-guides.js?v=822');
    const add = (name) => db.products.add({ name, active: true, categoryId: 1, unitPrice: 5, priceUnit: 'unit' });
    const [a, c] = [await add('וניל 773'), await add('שוקולד 773')];
    const g = await P.createPrepGuide('בחושות 773', [{ name: 'מילוי' }, { name: 'אפייה', tempC: 165, minutes: 40 }, { name: 'קירור' }]);
    await P.assignPrepGuide(g.id, [a, c], true);
    const [fill, bake, cool] = g.steps;
    const line = async (id) => (await P.loadProductPrep(id)).steps.map((s) => `${s.name}${s.minutes || ''}`).join();

    await P.saveProductStep(c, { ...bake, minutes: 35 });
    assertEqual(`${await line(a)}|${await line(c)}`, 'מילוי,אפייה40,קירור|מילוי,אפייה35,קירור');
    await P.saveSharedStep(a, g.id, { ...bake, tempC: 170, minutes: 40 });
    const own = (await P.loadProductPrep(c)).steps[1];
    assertEqual([own.tempC, own.minutes].join(), '170,35', 'שינוי לכולם לא דורס את המוצר ששונה');
    await P.saveProductStep(c, { ...bake, tempC: 170, minutes: 40 });
    assertEqual(Object.keys((await db.products.get(c)).prepChanges.edited).length, 0, 'ערך זהה לדף לא נשמר כשינוי');

    await P.saveProductStep(c, { name: 'צ׳יפס' }, fill.id);
    await P.saveProductStep(c, { name: 'קמח' }, 'first');
    await P.hideProductStep(c, cool.id, true);
    assertEqual(await line(c), 'קמח,מילוי,צ׳יפס,אפייה40');
    const chips = (await P.loadProductPrep(c)).steps[2];
    assertOk(chips.own);
    await P.saveProductStep(c, chips, bake.id);
    assertEqual(await line(c), 'קמח,מילוי,אפייה40,צ׳יפס', 'הזזת שלב של המוצר');
    await P.resetProductStep(c, chips.id);
    await P.hideProductStep(c, cool.id, false);
    assertEqual(await line(c), 'קמח,מילוי,אפייה40,קירור');
    assertEqual(await line(a), 'מילוי,אפייה40,קירור');

    const baked = P.withBakingText([{ name: 'אפייה' }, { name: 'אפייה', tempC: 180 }, { name: 'קירור' }], 'תנור: 165°').map((s) => [P.prepStepParams(s), ...P.prepStepSetup(s)].filter(Boolean).join());
    assertOk(baked[0] === '🔥 תנור: 165°' && baked[1].includes('180') && !baked[2], 'פרופיל האפייה רק כשאין חום וזמן');

    // דרך החלון: «רק למוצר הזה»
    if (!document.getElementById('modal-overlay')) document.body.insertAdjacentHTML('beforeend', '<div id="modal-overlay" class="hidden"><div class="modal"><h2 id="modal-title"></h2><div id="modal-body"></div><div id="modal-footer"></div></div></div>');
    const { openProductPrep } = await import('../js/screens/prep-guides-ui.js?v=822');
    const { closeModal } = await import('../js/modal.js?v=822');
    const until = async (ok) => { for (let i = 0; i < 150 && !(await ok()); i += 1) await new Promise((r) => { setTimeout(r, 20); }); return ok(); };
    let done = 0;
    await openProductPrep(a, { onDone: () => { done += 1; } });
    document.querySelector(`#modal-body .pg-step-open[data-id="${bake.id}"]`).click();
    assertOk(await until(() => document.getElementById('pg-min')));
    document.getElementById('pg-min').value = '50';
    document.querySelector('[data-save="one"]').click();
    assertOk(await until(async () => (await line(a)).includes('אפייה50')));
    assertOk((await line(c)).includes('אפייה40'));
    assertOk(await until(() => document.getElementById('pp-guide')), 'חוזרים לרשימת ההוראות');
    closeModal();
    assertEqual(done, 1);

    const { loadProductSheet, productSheetPrintBody } = await import('../js/product-sheet.js?v=822');
    assertOk(productSheetPrintBody(await loadProductSheet(a, { persist: false })).includes('50 דק'), 'ההוראות בדף המודפס');
  });

  await testAsync('שכפול דף הוראות: שם, שיוך למוצר, ומה ששונה במוצר נכנס לעותק (מגרסה 797)', async () => {
    const P = await import('../js/prep-guides.js?v=822');
    const UI = await import('../js/screens/prep-guides-ui.js?v=822');
    const { closeModal } = await import('../js/modal.js?v=822');
    const { db, getProductsCatalogLayout } = await import('../js/db.js?v=822');
    const until = async (ok, msg) => { for (let i = 0; i < 150; i += 1) { if (await ok()) return; await new Promise((r) => { setTimeout(r, 20); }); } throw new Error(msg); };
    const $ = (q) => document.querySelector(q);
    if (!$('#modal-overlay')) document.body.insertAdjacentHTML('beforeend', '<div id="modal-overlay" class="hidden"><div class="modal"><h2 id="modal-title"></h2><div id="modal-body"></div><div id="modal-footer"></div></div></div>');
    const categoryId = await db.categories.add({ name: 'קטגוריה 797', sortOrder: 1 });
    const ids = [];
    for (const n of ['א', 'ב', 'ג']) ids.push(await db.products.add({ name: `מוצר ${n} 797`, categoryId, active: true }));
    const [a, b, c] = ids;
    const get = (id) => db.products.get(id);
    assertOk(JSON.stringify(await getProductsCatalogLayout()).includes('מוצר ב 797'));
    const g = await P.createPrepGuide('דף 797', [{ name: 'מילוי' }, { name: 'אפייה', minutes: 40 }]);
    await P.assignPrepGuide(g.id, [a, c], true);
    await P.saveProductStep(a, { ...g.steps[1], minutes: 35 });

    // מהמוצר: שם
    let done = 0;
    await UI.openProductPrep(a, { onDone: () => { done += 1; } });
    $('#modal-body [data-guide-do="rename"]').click();
    $('#pp-name').value = 'דף חדש 797';
    $('#pp-name-save').click();
    await until(async () => (await P.getPrepGuide(g.id)).name === 'דף חדש 797' && $('#pp-guide'), 'השם נשמר וחוזרים להוראות');

    // מהמוצר: שכפול. השם מוצע לפי המוצר שנבחר
    $('#modal-body [data-guide-do="copy"]').click();
    await until(() => $('#pg-copy-name'), 'חלון השכפול');
    assertEqual($('#pg-copy-name').value, 'דף חדש 797 (עותק)');
    $(`#modal-body .pg-product[value="${b}"]`).click();
    assertEqual($('#pg-copy-name').value, 'מוצר ב 797');
    $('#pg-copy-save').click();
    $('#pg-copy-save').click();
    await until(() => $('#modal-title').textContent.includes('מוצר ב 797') && $('#pp-guide'), 'נפתח המוצר שקיבל את העותק');
    const copy = await P.getPrepGuide((await get(b)).prepGuideId);
    assertEqual(copy.name, 'מוצר ב 797');
    assertEqual(copy.steps.map((s) => `${s.name}${s.minutes || ''}`).join(), 'מילוי,אפייה35', 'כולל מה ששונה במוצר');
    assertOk(copy.steps.every((s) => !g.steps.some((x) => x.id === s.id)), 'שלבים עצמאיים');
    assertEqual((await P.loadPrepGuides()).filter((x) => x.name.includes('מוצר ב 797')).length, 1, 'לחיצה כפולה לא יוצרת שניים');
    assertEqual((await P.getPrepGuide(g.id)).steps[1].minutes, 40, 'המקור לא השתנה');
    assertEqual((await get(a)).prepGuideId, g.id);
    assertEqual(done, 0);
    closeModal();
    assertEqual(done, 1);

    // מהדף: שם שהוקלד נשאר, ומוצר מדף אחר עובר רק אחרי אישור
    const box = document.createElement('div');
    document.body.append(box);
    const realConfirm = window.confirm;
    let answer = false;
    window.confirm = () => answer;
    try {
      UI.resetPrepGuides(g.id);
      const draw = () => UI.renderPrepGuides(box, { rerender: draw, onExit() {} });
      await draw();
      box.querySelector('[data-guide-do="copy"]').click();
      await until(() => $('#pg-copy-name'), 'חלון השכפול מהדף');
      $('#pg-copy-name').value = 'שלי 797';
      $('#pg-copy-name').dispatchEvent(new Event('input'));
      $(`#modal-body .pg-product[value="${c}"]`).click();
      assertEqual($('#pg-copy-name').value, 'שלי 797');
      $('#pg-copy-save').click();
      assertEqual((await get(c)).prepGuideId, g.id, 'בלי אישור לא עובר');
      answer = true;
      $('#pg-copy-save').click();
      await until(() => box.querySelector('h2')?.textContent === 'שלי 797', 'העותק נפתח לעריכה');
      assertOk((await get(c)).prepGuideId !== g.id);
      assertOk($('#modal-overlay').classList.contains('hidden'));
    } finally {
      window.confirm = realConfirm;
      box.remove();
      UI.resetPrepGuides();
      for (const x of await P.loadPrepGuides()) if (x.name.includes('797')) await db.settings.delete(`prepGuide.${x.id}`);
      await db.products.bulkDelete(ids);
      await db.categories.delete(categoryId);
    }
  });

  await testAsync('מייצרים — סימון מוצרים באצווה, עותק של ההוראות, איחוד זהים ועדכון (מגרסה 774)', async () => {
    const { db, createFlow, addFlowStepToFlow, setFlowProductLinks, startProductionRun, getProductionRun } = await import('../js/db.js?v=822');
    const P = await import('../js/prep-guides.js?v=822');
    const R = await import('../js/run-plan.js?v=822');
    const UI = await import('../js/screens/run-plan-ui.js?v=822');
    const { mergeConcurrentRow } = await import('../js/sync/merge-concurrent.js?v=822');
    const cat = await db.categories.add({ name: 'בחושות 774', sortOrder: 99 });
    const add = (name) => db.products.add({ name, active: true, categoryId: cat, unitPrice: 5, priceUnit: 'unit' });
    const [a, b, c, d] = [await add('וניל 774'), await add('תפוז 774'), await add('שוקולד 774'), await add('בלי 774')];
    const g = await P.createPrepGuide('בחושות 774', [{ name: 'מילוי' }, { name: 'אפייה', tempC: 165, minutes: 40 }]);
    await P.assignPrepGuide(g.id, [a, b, c], true);
    await P.saveProductStep(c, { ...g.steps[1], minutes: 35 });
    const flow = await createFlow({ categoryId: cat, name: 'תזרים 774' });
    await addFlowStepToFlow(flow, 'שלב כללי 774');
    await setFlowProductLinks(flow, [a, b, c, d]);
    const runId = await startProductionRun({ categoryId: cat, flowId: flow, scopeMode: 'category' });
    const plan = async () => R.loadRunPlan(await getProductionRun(runId));
    assertEqual((await plan()).length, 0, 'בלי סימון — כמו היום');
    assertOk(UI.needsFlowSteps([], []));

    await Promise.all([R.changeRunPlan(runId, { add: [a, b] }), R.changeRunPlan(runId, { add: [b, c] })]);
    let now = await plan();
    assertEqual(now.map((x) => x.productName).sort().join(), 'וניל 774,שוקולד 774,תפוז 774', 'סימון כפול לא מכפיל');
    const box = document.createElement('div');
    box.innerHTML = UI.planBodyHTML(now, { canEdit: true });
    assertEqual(box.querySelectorAll('.rp-card').length, 2, 'וניל ותפוז בכרטיס אחד');
    assertOk(!UI.needsFlowSteps(now, []), 'לכולם יש הוראות — שלבי התזרים לא מוצגים');

    // תיקון בדף לא משנה את העותק עד שלוחצים עדכון
    await P.savePrepStep(g.id, { ...g.steps[0], detail: '70 גרם' });
    now = await plan();
    assertOk(now.every((x) => x.stale && !x.steps[0].detail));
    await R.refreshRunPlan(runId, [a, b, c]);
    now = await plan();
    assertOk(now.every((x) => !x.stale && x.steps[0].detail === '70 גרם'));

    await R.changeRunPlan(runId, { add: [d], remove: [now.find((x) => x.product.id === a).id] });
    now = await plan();
    assertOk(now.length === 3 && UI.needsFlowSteps(now, []), 'מוצר בלי הוראות — שלבי התזרים חוזרים');

    // שני מכשירים מוסיפים יחד: שניהם נשמרים
    const row = await db.productionRuns.get(runId);
    const one = { ...row, plannedProducts: [...row.plannedProducts, { id: 'n1', productName: 'x', steps: [] }] };
    const two = { ...row, plannedProducts: [...row.plannedProducts, { id: 'n2', productName: 'y', steps: [] }] };
    assertEqual(mergeConcurrentRow(one, two, row).plannedProducts.length, 5);

    // אצווה שהסתיימה לא משתנה ולא מציעה עדכון
    await P.savePrepStep(g.id, { ...g.steps[0], detail: '80 גרם' });
    assertOk((await R.loadRunPlan({ ...(await getProductionRun(runId)), status: 'completed' })).every((x) => !x.stale));

    // המסך עצמו
    const { renderProcess } = await import('../js/screens/process.js?v=822');
    const main = document.createElement('div');
    document.body.append(main);
    main.dataset.view = 'run';
    main.dataset.runId = String(runId);
    await renderProcess(main);
    assertOk(main.querySelectorAll('.rp-chip').length === 3 && main.querySelector('.rp-card') && main.querySelector('[data-rp="refresh"]'), 'שורת מייצרים וכרטיסים במסך');
    assertOk(main.textContent.includes('שלב כללי 774'));
    main.dataset.view = 'start';
    main.dataset.selectedFlowId = String(flow);
    main.dataset.quickStart = '1';
    await renderProcess(main);
    assertEqual(main.querySelectorAll('#start-plan .rp-product').length, 4, 'סימון במסך ההתחלה');
    // מסך התחלה קצר (816): רק התזרים וכפתור אחד, והשאר מקופל ונשאר פתוח אחרי בחירה
    const startMore = () => main.querySelector('#start-more');
    assertOk(!startMore().open && startMore().contains(main.querySelector('#start-group')) && startMore().contains(main.querySelector('#auto-batch-enabled')), 'הפרטים מקופלים');
    assertOk(!startMore().contains(main.querySelector('#quick-start-run-btn')) && main.querySelector('#start-run-btn').hidden && !startMore().contains(main.querySelector('#start-run-btn')), 'כפתור התחלה אחד');
    assertOk(!main.querySelector('#start-date') && main.querySelector('.pf-quick-summary-meta').textContent.includes('היום'), 'בלי שדה תאריך שלא משפיע');
    startMore().open = true;
    await new Promise((r) => { setTimeout(r, 50); });
    await renderProcess(main);
    assertOk(startMore().open, 'נשאר פתוח אחרי ציור מחדש');
    main.dataset.quickStart = '';
    await renderProcess(main);
    assertOk(!startMore() && main.querySelector('#start-date') && !main.querySelector('#start-run-btn').hidden, 'בלי בחירה מהירה: המסך המלא');
    main.remove();
  });

  await testAsync('מייצרים — המסומנים ראשונים ברישום, מוצר שנרשם מצטרף, וההוראות בדוח (מגרסה 775)', async () => {
    const { db, createFlow, addFlowStepToFlow, setFlowProductLinks, startProductionRun } = await import('../js/db.js?v=822');
    const P = await import('../js/prep-guides.js?v=822');
    const R = await import('../js/run-plan.js?v=822');
    const { renderProcess } = await import('../js/screens/process.js?v=822');
    const { addTrolley } = await import('../js/trolleys.js?v=822');
    const cat = await db.categories.add({ name: 'בחושות 775', sortOrder: 99 });
    const add = (name) => db.products.add({ name, active: true, categoryId: cat, unitPrice: 5, priceUnit: 'unit', trolleyBakeUnits: 100 });
    const [a, b, c] = [await add('א 775'), await add('ב 775'), await add('ג 775')];
    const g = await P.createPrepGuide('דף 775', [{ name: 'אפייה', tempC: 165, detail: 'פירוט 775' }]);
    await P.assignPrepGuide(g.id, [c], true);
    const flow = await createFlow({ categoryId: cat, name: 'תזרים 775' });
    await addFlowStepToFlow(flow, 'שלב');
    await setFlowProductLinks(flow, [a, b, c]);
    const start = () => startProductionRun({ categoryId: cat, flowId: flow, scopeMode: 'category' });
    const planned = async (id) => ((await db.productionRuns.get(id)).plannedProducts || []).map((x) => x.productName).sort().join();
    const runId = await start();
    await R.changeRunPlan(runId, { add: [c] });

    const main = document.createElement('div');
    document.body.append(main);
    const until = async (ok) => { for (let i = 0; i < 150 && !(await ok()); i += 1) await new Promise((r) => { setTimeout(r, 20); }); return ok(); };
    Object.assign(main.dataset, { view: 'run', runId: String(runId) });
    await renderProcess(main);
    for (const sel of ['select.trolley-product', 'select.flow-prod-product']) {
      const groups = [...main.querySelector(sel).querySelectorAll('optgroup')];
      assertOk(groups[0]?.label === 'מייצרים' && groups[0].children.length === 1 && Number(groups[0].children[0].value) === c, sel);
      assertOk(groups[1].children.length >= 2, 'שום מוצר לא נחסם');
    }
    assertEqual(main.querySelector('select.trolley-product').value, String(c), 'ברירת המחדל היא המוצר שמייצרים');

    // רישום לפי כמות למוצר שלא סומן
    main.querySelector('.flow-prod-product').value = String(a);
    main.querySelector('.flow-prod-qty').value = '30';
    main.querySelector('.flow-production-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    assertOk(await until(async () => (await planned(runId)) === 'א 775,ג 775'), 'מצטרף לבד');
    assertEqual((await db.productionEntries.where('date').above('2000').toArray()).filter((e) => Number(e.runId) === runId).length, 1);

    const { renderBatchReportHTML } = await import('../js/screens/trace-report.js?v=822');
    const { batchReport } = await import('../js/trace-chain.js?v=822');
    const { loadTraceGraph } = await import('../js/lot-trace.js?v=822');
    const html = renderBatchReportHTML(batchReport(await loadTraceGraph(), runId), { planned: (await db.productionRuns.get(runId)).plannedProducts });
    assertOk(html.includes('הוראות הכנה') && html.includes('פירוט 775') && html.includes('rp-full'));

    // אצווה בלי סימון: הכל כמו היום
    const plain = await start();
    await addTrolley(plain, { productId: a, kind: 'bake', units: 5 }).catch(() => {});
    await R.joinRunPlan(plain, a);
    assertEqual(await planned(plain), '');
    main.dataset.runId = String(plain);
    await renderProcess(main);
    assertEqual(main.querySelectorAll('optgroup').length, 0);
    main.remove();
  });

  await testAsync('חשבונות — רשימה קצרה עם כל הפעולות, ויומן שמאחד פעולות רצופות (מגרסה 767)', async () => {
    const A = await import('../js/screens/accounts.js?v=822');
    const V = await import('../js/audit-view.js?v=822');
    const box = document.createElement('div');
    box.innerHTML = A.usersTabHtml([
      { id: 'me', email: 'me@x.test', role: 'manager', status: 'active' },
      { id: 'a', email: 'a@x.test', role: 'quality', status: 'active', display_name: '<b>דנה</b>', read_only: true, workspace_access: ['recipes'] },
      { id: 'p', email: 'p@x.test', role: 'production', status: 'pending' }, { id: 'r', email: 'r@x.test', role: 'production', status: 'rejected' },
    ], 'me');
    const card = (id) => box.querySelector(`.accounts-card[data-user-id="${id}"]`);
    assertOk(card('me').querySelector('.accounts-name') && !card('me').querySelector('.accounts-role, .accounts-reject') && box.textContent.includes('(אתה)'), 'בחשבון שלך משנים רק שם');
    for (const c of ['accounts-readonly-check', 'accounts-role', 'accounts-ws', 'accounts-unlock-login', 'accounts-reject', 'accounts-save-perms', 'accounts-reset-perms']) assertOk(card('a').querySelector(`.${c}`), c);
    assertOk(card('p').open && card('p').querySelector('.accounts-approve') && !card('a').open, 'ממתין לאישור פתוח');
    assertOk(!card('r').querySelector('.accounts-reject') && card('r').querySelector('.accounts-approve'));
    assertOk(!card('a').querySelector('.acc-who b b'), 'שם מוצג כטקסט');
    for (const id of ['accounts-create-submit', 'accounts-create-email', 'accounts-create-password', 'accounts-create-name', 'accounts-create-role', 'accounts-app-qr', 'accounts-refresh']) assertOk(box.querySelector(`#${id}`), id);

    const at = (m) => new Date(2026, 11, 22, 16, m).toISOString();
    const ev = (m, table, action = 'create', user = 'u@x.test', snapshot = null) => ({ at: at(m), entity_table: table, action, user_email: user, snapshot });
    const days = V.groupAuditEvents([
      ev(40, 'inventoryMovements', 'create', 'u@x.test', { materialName: 'קמח', kind: 'issue', delta: -50, unit: 'ק"ג' }),
      ev(24, 'haccpHazards'), ev(24, 'haccpPlans'), ev(20, 'haccpHazards', 'delete'), ev(5, 'haccpHazards'), ev(4, 'haccpHazards', 'create', 'w@x.test'),
      { ...ev(0, 'recipes'), at: new Date(2026, 11, 21, 9).toISOString() },
    ]);
    assertEqual(days.map((d) => d.groups.map((g) => `${g.area}:${g.text}`).join(' | ')).join(' // '),
      'מלאי:נוסף 1 | HACCP:נוספו 2 · נמחק 1 | HACCP:נוסף 1 | HACCP:נוסף 1 // מתכונים:נוסף 1');
    assertEqual(V.auditSummary({ materialName: 'קמח', kind: 'issue', delta: -50, unit: 'ק"ג' }), 'קמח · הוצאה · -50 ק"ג');
    box.innerHTML = A.auditDaysHtml(days.flatMap((d) => d.groups.flatMap((g) => g.events)));
    assertEqual(box.querySelectorAll('.acc-events li').length, 7, 'שום פעולה לא נעלמת');
  });

  await testAsync('חשבונות — עריכת שם: נשלח רק השם, וסימונים שלא נשמרו נשארים (מגרסה 768)', async () => {
    const A = await import('../js/screens/accounts.js?v=822');
    const rows = [
      { id: 'me', email: 'me@x.test', role: 'manager', status: 'active' },
      { id: 'a', email: 'a@x.test', role: 'quality', status: 'active', workspace_access: ['recipes'], display_name: 'ד"ר דנה' },
    ];
    const box = document.createElement('div');
    document.body.append(box);
    box.innerHTML = A.usersTabHtml(rows, 'me');
    A.wireUsersHandlers(box);
    const card = (id) => box.querySelector(`.accounts-card[data-user-id="${id}"]`);
    const type = (id, v) => { const i = card(id).querySelector('.accounts-name'); i.value = v; i.dispatchEvent(new Event('input', { bubbles: true })); };
    const btn = (id) => card(id).querySelector('.accounts-save-name');
    assertEqual(card('a').querySelector('.accounts-name').value, 'ד"ר דנה', 'גרשיים בשם לא נחתכים');
    assertOk(btn('a').disabled);

    const realFetch = window.fetch;
    const savedSession = localStorage.getItem('authSession');
    const sent = [];
    let fail = false;
    try {
      localStorage.setItem('authSession', JSON.stringify({ access_token: 't', refresh_token: 'r', expires_at: Date.now() + 9e9, user: { id: 'me', email: 'me@x.test' }, role: 'manager', status: 'active' }));
      window.fetch = async (url, opts = {}) => {
        if (opts.method !== 'PATCH' || !String(url).includes('/profiles')) return new Response('[]', { status: 200 });
        const body = JSON.parse(opts.body);
        sent.push(body);
        if (fail) return new Response('[]', { status: 200 });
        const row = rows.find((r) => String(url).includes(`id=eq.${r.id}`));
        return new Response(JSON.stringify([{ ...row, ...body }]), { status: 200 });
      };
      const wait = async (f) => { for (let i = 0; i < 80 && !f(); i += 1) await new Promise((r) => { setTimeout(r, 25); }); assertOk(f()); };
      const box1 = card('a').querySelector('.accounts-ws[value="lots"]');
      box1.checked = true;
      type('a', '  דנה לוי ');
      btn('a').click();
      await wait(() => card('a').querySelector('.acc-who b').textContent === 'דנה לוי');
      assertEqual(Object.keys(sent[0]).sort().join(), 'display_name,updated_at', 'תפקיד והרשאות לא נשלחים');
      assertEqual(sent[0].display_name, 'דנה לוי');
      assertOk(box1.checked && btn('a').disabled);

      type('me', 'יוגב'); btn('me').click();
      await wait(() => card('me').querySelector('.acc-who b').textContent === 'יוגב (אתה)');

      fail = true;
      type('a', 'אחר'); btn('a').click();
      await wait(() => sent.length === 3 && !btn('a').disabled);
      assertEqual(card('a').querySelector('.acc-who b').textContent, 'דנה לוי', 'לא נשמר — השם ברשימה לא משתנה');
    } finally {
      window.fetch = realFetch;
      if (savedSession == null) localStorage.removeItem('authSession'); else localStorage.setItem('authSession', savedSession);
      box.remove();
    }
  });

  await testAsync('לוגו — כל האייקונים קיימים, ובגודל שהוצהר (מגרסה 770)', async () => {
    const list = (await (await fetch('/manifest.json')).json()).icons.map((i) => [i.src, i.sizes]);
    const doc = new DOMParser().parseFromString(await (await fetch('/index.html')).text(), 'text/html');
    list.push([doc.querySelector('link[rel="apple-touch-icon"]').getAttribute('href'), '180x180'], [doc.querySelector('link[rel="icon"]').getAttribute('href'), '192x192']);
    const sw = await (await fetch('/sw.js')).text();
    for (const [src, size] of list) {
      const img = new Image(); img.src = `/${src}`; await img.decode();
      assertEqual(`${img.naturalWidth}x${img.naturalHeight}`, size, src);
      assertOk(sw.includes(`./${src}`), `${src} נשמר לעבודה בלי אינטרנט`);
    }
  });

  await testAsync('תפריט צדדי — חשבונות בניהול האפליקציה (מגרסה 767)', async () => {
    const html = await (await fetch('/index.html')).text();
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const menu = [...doc.querySelectorAll('.workspace-menu-item')].map((b) => b.dataset.workspace || b.id);
    assertEqual(menu.slice(-3).join(), 'workspace-menu-data,accounts,workspace-menu-backup', 'חשבונות בניהול האפליקציה');
    assertEqual(menu.filter((m) => m === 'accounts').length, 1);
  });

  await testAsync('צילום מדבקה בשדה מנה: ברקוד חי, צילום ואישור, והטופס שמתחת נשמר (מגרסה 796)', async () => {
    const LP = await import('../js/lot-picker.js?v=822');
    const { loadZXing, openBarcodeScanner } = await import('../js/barcode-scan.js?v=822');
    const { openModal, closeModal } = await import('../js/modal.js?v=822');
    const ZXing = await loadZXing();
    const until = async (fn, what) => {
      for (let i = 0; i < 60; i += 1) { const v = fn(); if (v) return v; await new Promise((r) => setTimeout(r, 100)); }
      throw new Error(`לא קרה: ${what}`);
    };
    const canvas = document.createElement('canvas'); canvas.width = 640; canvas.height = 480;
    const ctx = canvas.getContext('2d');
    let matrix = null;
    const paint = () => {
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, 640, 480); ctx.fillStyle = '#000';
      if (matrix) for (let y = 0; y < matrix.getHeight(); y += 1) for (let x = 0; x < matrix.getWidth(); x += 1) if (matrix.get(x, y)) ctx.fillRect(170 + x, 90 + y, 1, 1);
    };
    const timer = setInterval(paint, 50);
    const media = navigator.mediaDevices;
    const Detector = window.BarcodeDetector;
    const realFetch = window.fetch;
    const streams = [];
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: async () => { const s = canvas.captureStream(20); streams.push(s); return s; } } });
    delete window.BarcodeDetector; // כמו באייפון
    try {
      openModal({ title: 'מנות', bodyHTML: `<input id="keep-796" value="">${LP.renderLotPickerFieldHTML({ inputHtml: '<input type="text" id="lot-796">', expiry: true })}` });
      await LP.bindLotPickerFields(document.getElementById('modal-body'));
      document.getElementById('keep-796').value = 'הוקלד קודם';
      const lot = document.getElementById('lot-796');
      const open = () => document.querySelector('.lot-picker-scan-btn').click();
      const scan = (sel) => document.querySelector(`.barcode-scan-overlay ${sel}`);

      matrix = new ZXing.QRCodeWriter().encode('LOT-796', ZXing.BarcodeFormat.QR_CODE, 300, 300, null);
      open();
      await until(() => lot.value === 'LOT-796', 'ברקוד חי נקלט');
      assertOk(!scan('*') && lot.isConnected, 'הסורק נסגר והטופס נשאר');
      assertEqual(document.getElementById('keep-796').value, 'הוקלד קודם');
      assertOk(streams[0].getTracks().every((t) => t.readyState === 'ended'), 'המצלמה כבתה');

      // מדבקה עם טקסט בלבד: מצלמים, ורק אישור רושם
      matrix = null;
      let label = { lot: 'B-77', productName: 'חומר 796', expiresAt: '2031-02-03' };
      window.fetch = (url, opts) => (String(url).includes('/api/parse-invoice')
        ? Promise.resolve(new Response(JSON.stringify({ label }), { status: 200 })) : realFetch(url, opts));
      open();
      (await until(() => scan('[data-scan="shoot"]:not([disabled])'), 'כפתור צילום פעיל')).click();
      const use = await until(() => scan('[data-scan="use"]'), 'המדבקה נקראה');
      assertEqual(scan('.barcode-scan-result input').value, 'B-77');
      assertEqual(lot.value, 'LOT-796', 'לא נרשם לפני אישור');
      use.click();
      assertEqual(lot.value, 'B-77');

      label = { lot: '', expiresAt: '2031-02-03' };
      open();
      (await until(() => scan('[data-scan="shoot"]:not([disabled])'), 'צילום שני')).click();
      await until(() => scan('[data-scan="use"]'), 'קריאה שנייה');
      assertEqual(scan('.barcode-scan-result input').value, 'תוקף 03.02.2031', 'בלי מספר — תוקף, כמו במחסן');
      scan('[data-scan="close"]').click();
      assertEqual(lot.value, 'B-77', 'סגירה לא משנה');

      // אין הרשאת מצלמה: עדיין אפשר לצלם דרך הטלפון
      navigator.mediaDevices.getUserMedia = async () => { throw new DOMException('x', 'NotAllowedError'); };
      await openBarcodeScanner({ photo: { allowExpiry: true } });
      assertOk(scan('input[type="file"]') && scan('[data-scan="shoot"]').hidden);
      scan('[data-scan="close"]').click();
    } finally {
      clearInterval(timer);
      document.querySelector('.barcode-scan-overlay [data-scan="close"]')?.click();
      closeModal();
      window.fetch = realFetch;
      if (Detector) window.BarcodeDetector = Detector;
      delete navigator.mediaDevices;
      if (navigator.mediaDevices !== media) Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: media });
    }
  });

  await testAsync('שיוך חומר בלי מספר מנה — נבחר לפי התוקף, יורד מהמנה הנכונה (מגרסה 729)', async () => {
    const { db, completeAllRunSteps, deleteProductionRun } = await import('../js/db.js?v=822');
    const P = await import('../js/process-materials.js?v=822');
    const PS = await import('../js/process-stock.js?v=822');
    const I = await import('../js/inventory-db.js?v=822');
    const LP = await import('../js/lot-picker.js?v=822');
    const { stockLotRef } = await import('../js/utils.js?v=822');
    assertEqual(stockLotRef({ packagingBatchNumber: ' A1 ', expiresAt: '2027-01-01' }), 'A1', 'יש מספר — המספר');
    assertEqual(stockLotRef({ packagingBatchNumber: '', productionDate: '2027-01-02' }), 'ייצור 02.01.2027');
    assertEqual(stockLotRef({}), '');

    // אותו חומר אצל שני ספקים; המלאי אצל השני, התזרים מקושר לראשון
    const linked = await db.rawMaterials.add({ name: 'תפוחים 729', unit: 'ק"ג', active: true });
    const other = await db.rawMaterials.add({ name: 'תפוחים 729', unit: 'ק"ג', active: true });
    const pear = await db.rawMaterials.add({ name: 'אגסים 729', unit: 'ק"ג', active: true });
    const soon = (await I.receiveInventoryLot({ rawMaterialId: other, qty: 10, unit: 'ק"ג', expiresAt: '2027-02-01' })).lotId;
    const late = (await I.receiveInventoryLot({ rawMaterialId: other, qty: 10, unit: 'ק"ג', expiresAt: '2027-03-01' })).lotId;
    await I.receiveInventoryLot({ rawMaterialId: pear, qty: 5, unit: 'ק"ג', expiresAt: '2027-01-01' });

    const box = document.createElement('div');
    box.innerHTML = LP.renderLotPickerFieldHTML({ inputHtml: '<input type="text">', rawMaterialId: linked, materialName: 'תפוחים 729', suggestEarliest: true });
    document.body.append(box);
    await LP.bindLotPickerFields(box);
    const sel = box.querySelector('.lot-picker-active-select');
    assertEqual([...sel.options].slice(1).map((o) => o.value).join('|'), 'תוקף 01.02.2027|תוקף 01.03.2027', 'מופיע גם בלי מספר, ובלי חומר אחר');
    assertEqual(box.querySelector('input').value, 'תוקף 01.02.2027', 'הוצע הקרוב');
    sel.value = 'תוקף 01.03.2027'; sel.dispatchEvent(new Event('change', { bubbles: true }));
    const code = box.querySelector('input').value;
    box.remove();

    // הזנת תוקף ידנית (מגרסה 760): נרשם בדיוק כמו במחסן, ושדה בלי הבקשה — בלי הכפתור
    const manual = document.createElement('div');
    let saved = 0;
    manual.addEventListener('change', () => { saved += 1; });
    manual.innerHTML = LP.renderLotPickerFieldHTML({ inputHtml: '<input type="text">', materialName: 'חומר שלא במלאי 760', expiry: true });
    document.body.append(manual);
    await LP.bindLotPickerFields(manual);
    const date = manual.querySelector('.lot-picker-exp-date');
    date.value = '0002-03-01'; date.dispatchEvent(new Event('input', { bubbles: true }));
    assertEqual(manual.querySelector('input').value, '', 'שנה באמצע הקלדה לא נרשמת');
    date.value = '2027-03-01'; date.dispatchEvent(new Event('input', { bubbles: true })); date.dispatchEvent(new Event('change', { bubbles: true }));
    assertEqual(manual.querySelector('input').value, 'תוקף 01.03.2027', 'אותו רישום כמו במחסן');
    assertEqual(saved, 1, 'נשמר פעם אחת');
    date.dispatchEvent(new Event('focus'));
    assertEqual(date.value, '2027-03-01', 'הלוח נפתח על התוקף הרשום');
    manual.remove();
    assertOk(!LP.renderLotPickerFieldHTML({ inputHtml: '<input>' }).includes('lot-picker-exp-date'), 'בקליטה יש שדה תוקף נפרד');

    const fid = await P.createProcessFlow({ name: 'תפוחים מבושלים 729' });
    if (!(await db.flowSteps.where('flowId').equals(fid).count())) await P.addProcessStep(fid, { name: 'בישול', processType: 'mix' });
    await P.addProcessMaterial(fid, { kind: 'supplier', name: 'תפוחים 729', rawMaterialId: linked });
    const row = (await db.flows.get(fid)).materials.find((m) => m.name === 'תפוחים 729');
    const run = await P.startProcessRun({ flowId: fid });
    await P.saveAllMaterialLots(run, [{ materialId: row.id, lots: [{ code, kg: 4 }] }]);
    await completeAllRunSteps(run);
    await PS.issueProcessStock(run);
    assertEqual(`${(await db.activeLots.get(soon)).qtyOnHand}/${(await db.activeLots.get(late)).qtyOnHand}`, '10/6', 'ירד מהמנה שנבחרה, לא מהקרובה');
    assertEqual((await db.productionRuns.get(run)).stockIssue.lines[0].lots[0].ref, 'תוקף 01.03.2027', 'נשמר לעקיבות');
    await deleteProductionRun(run);
    assertEqual((await db.activeLots.get(late)).qtyOnHand, 10, 'מחיקה מחזירה');
  });

  await testAsync('מתכונים — שינוי שם וקבוצה של קטגוריה לא מעלים אותה מהרשימה', async () => {
    const { db } = await import('../js/db.js?v=822');
    const K = await import('../js/kitchen-db.js?v=822');
    const g1 = await K.addRecipeGroup({ name: 'קבוצה 817' });
    const g2 = await K.addRecipeGroup({ name: 'מפעל 817' });
    const cat = await K.addRecipeSubCategory({ groupId: g1, name: 'ראשי' });
    const ids = [];
    try {
      for (const name of ['עוגת דבש 817', 'בחושה תפוז 817']) ids.push(await K.addRecipe({ name, categoryId: cat }));
      await K.updateRecipeSubCategory(cat, { name: 'בחושות', groupId: g2 });
      const { groups, allSubCategories } = await K.getRecipesCatalogLayout();
      const home = groups.find((g) => g.id === g2).categories;
      assertEqual(home.map((c) => `${c.id}:${c.name}:${c.recipes.length}`).join(), `${cat}:בחושות:2`);
      assertEqual(groups.find((g) => g.id === g1).categories.length, 0, 'לא נשאר עותק במקום הישן');
      assertOk(allSubCategories.some((c) => c.id === cat));
    } finally {
      for (const id of ids) await db.recipes.delete(id);
      await db.recipeCategories.delete(cat);
      for (const id of [g1, g2]) await db.recipeGroups.delete(id);
    }
  });

  await testAsync('סנכרון — תיקון קטלוג המתכונים לא דורס סדר, קבוצה, שם וקטגוריה חדשה', async () => {
    const { db } = await import('../js/db.js?v=822');
    const S = await import('../js/supabase-sync.js?v=822');
    const M = await import('../js/sync/id-map.js?v=822');
    const G1 = '9d3bb784-1661-4f22-a514-68b78ca1a707';
    const G2 = '832dbe68-98bb-440c-bd96-f334496dc724';
    const DOUGH = '35b6399a-d7e9-4b1b-927d-1723c558e271';
    const FILL = '6fd155e3-b8f6-4bc3-b2eb-5ec1d227c406';
    await wait(100); // שמירות של הבדיקה הקודמת מסיימות להיכנס לתור
    const stores = [db.recipeGroups, db.recipeCategories, db.recipes, db.syncMeta, db.syncQueue];
    const before = await Promise.all(stores.map((t) => t.toArray()));
    const T1 = '2026-12-28T08:00:00.000Z';
    const T2 = '2026-12-28T09:00:00.000Z';
    try {
      await S.withRemoteApplyForTest(async () => {
        for (const t of stores) await t.clear();
        await db.recipeGroups.bulkAdd([{ id: 1, name: 'מפעל', sortOrder: 2 }, { id: 2, name: 'שטרודל', sortOrder: 1 }]);
        await db.recipeCategories.bulkAdd([
          { id: 1, name: 'בצק', groupId: 2, sortOrder: 9 }, { id: 2, name: 'מילית', groupId: 1, sortOrder: 2 },
          { id: 3, name: 'פחזניות', groupId: 1, sortOrder: 3 }, { id: 4, name: 'קרם', groupId: 1, sortOrder: 4 },
        ]);
        await db.recipes.bulkAdd([{ id: 1, name: 'בצק עלים', categoryId: 3 }, { id: 2, name: 'מילוי פרג- עם סוכר', categoryId: 1 }, { id: 3, name: 'בורקיטס', categoryId: 77 }]);
        const meta = (collection, localKey, syncId, updatedAt = T1) => M.upsertMeta({ collection, localKey: String(localKey), syncId, updatedAt, deletedAt: null });
        await meta('recipeGroups', 1, G1); await meta('recipeGroups', 2, G2);
        await meta('recipeCategories', 1, DOUGH, T2); await meta('recipeCategories', 2, FILL);
        await meta('recipeCategories', 4, 'cream-817');
        await meta('recipes', 1, 'r1-817'); await meta('recipes', 2, 'r2-817');
        await db.syncQueue.add({ type: 'upsert', collection: 'recipes', localKey: '1', status: 'pending', createdAt: T2 });
      });
      const row = (id, payload, updated_at = T1) => ({ id, payload, updated_at, deleted_at: null });
      const cloud = {
        cloudGroups: [row(G1, { name: 'מפעל', sortOrder: 2 }), row(G2, { name: 'שטרודל', sortOrder: 1 })],
        cloudCategories: [
          row(DOUGH, { name: 'בצק', groupId: G1, sortOrder: 1 }), // בענן עוד המיקום הישן
          row(FILL, { name: 'מליות', groupId: G2, sortOrder: 8 }, T2), // שונה במכשיר אחר
          row('cream-817', { name: 'קרם', groupId: G1, sortOrder: 4 }),
        ],
        cloudRecipes: [row('r1-817', { name: 'בצק עלים', categoryId: DOUGH }), row('r2-817', { name: 'מילוי פרג- עם סוכר', categoryId: DOUGH })],
      };
      const look = async () => [
        (await db.recipeGroups.toArray()).map((g) => `${g.id}:${g.sortOrder}`).join(),
        (await db.recipeCategories.toArray()).map((c) => `${c.name}:${c.groupId}:${c.sortOrder}`).join(),
        (await db.recipes.toArray()).map((r) => r.categoryId).join(),
      ].join(' | ');
      const want = '1:2,2:1 | בצק:2:9,מליות:2:8,פחזניות:1:3,קרם:1:4 | 3,1,1';
      await S.applyRecipeCatalogRepair(cloud);
      assertEqual(await look(), want);
      await S.applyRecipeCatalogRepair(cloud);
      assertEqual(await look(), want, 'הרצה שנייה לא משנה כלום');
      assertEqual((await db.syncQueue.toArray()).filter((q) => q.collection.startsWith('recipe')).map((q) => `${q.type}:${q.collection}:${q.localKey}:${q.status}`).join(), 'upsert:recipes:1:pending', 'שום דבר לא נשלח לענן');
    } finally {
      await S.withRemoteApplyForTest(async () => {
        for (let i = 0; i < stores.length; i += 1) { await stores[i].clear(); await stores[i].bulkPut(before[i]); }
      });
    }
  });

  await testAsync('חלוקת חומר שהסתיים בין שני תזרימים — מנות לאחד והשאר לשני (גרסה 821)', async () => {
    const D = await import('../js/db.js?v=822');
    const PM = await import('../js/process-materials.js?v=822');
    const A = await import('../js/auto-lots.js?v=822');
    const U = await import('../js/screens/split-material-ui.js?v=822');
    const M = await import('../js/process-materials-math.js?v=822');
    const { db } = D;
    const until = async (fn, msg) => { for (let i = 0; i < 120; i += 1) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 30)); } throw new Error(`לא קרה: ${msg}`); };
    const two = { left: 917.6, targets: [{ baseKg: 103.6 }, { baseKg: 103.6 }] };
    assertEqual(JSON.stringify(A.splitAmounts(two, [0, 6], 0)), '{"kg":[296,621.6],"counts":[2.857,6],"over":0,"stays":0}');
    assertEqual(A.splitAmounts(two, [0, 9], 0).over, 14.8);
    assertEqual(A.splitAmounts(two, [2, 6], null).stays, 88.8);
    const recipe = async (name, rows) => {
      const id = await db.recipes.add({ name, sortOrder: 1 });
      for (const [n, q] of rows) await db.recipeIngredients.add({ recipeId: id, name: n, quantity: q, unit: 'ק"ג', sortOrder: 0 });
      return id;
    };
    const flows = []; const recipes = [];
    const apple = await PM.createProcessFlow({ name: 'תפוח 821' }); flows.push(apple);
    await PM.addProcessStep(apple, { name: 'בישול' });
    for (const name of ['מלית סוכר 821', 'מלית ללא 821']) {
      const rid = await recipe(name, [['תפוח 821', 103.6], [`קינמון ${name}`, 2]]); recipes.push(rid);
      const f = await PM.createProcessFlow({ name, recipeId: rid }); flows.push(f);
      await PM.addProcessStep(f, { name: 'ערבוב' });
      const row = (await db.flows.get(f)).materials.find((m) => m.name === 'תפוח 821');
      await PM.setProcessMaterialPull(f, row.id, apple);
    }
    const [, sugar, plain] = flows;
    const mine = async (f) => (await db.productionRuns.where('flowId').equals(Number(f)).toArray());
    const shell = document.createElement('div');
    document.getElementById('modal-overlay')?.remove();
    shell.innerHTML = '<div id="modal-overlay" class="modal-overlay hidden"><div class="modal"><h2 id="modal-title"></h2><div id="modal-body"></div><div id="modal-footer"></div></div></div>';
    document.body.append(shell);
    try {
      const batch = async (kg) => Number(await PM.startProcessRun({ flowId: apple, opening: true, outputKg: kg }));
      const older = await batch(50); // אצווה ישנה שנשארה — החלוקה לוקחת רק מהאצווה שהסתיימה
      const run = await batch(917.6);
      await db.productionRuns.update(run, { status: 'completed' });
      await db.productionRuns.update(older, { status: 'completed' });
      // ללא סוכר כבר נפתח ומחכה לתפוחים
      const waiting = Number(await PM.startProcessRun({ flowId: plain }));
      let done = 0;
      assertEqual(await U.openSplitMaterial(run, () => { done += 1; }), true);
      const rows = () => [...shell.querySelectorAll('.sp-row')];
      const plus = (i) => rows()[i].querySelector('[data-step="1"]').click();
      const vals = () => rows().map((r) => r.querySelector('.sp-count').value).join('/');
      const iSugar = rows().findIndex((r) => r.textContent.includes('סוכר 821'));
      const iPlain = 1 - iSugar;
      const input = rows()[iPlain].querySelector('.sp-count');
      if (rows()[iPlain].querySelector('.sp-rest').classList.contains('active')) plus(iPlain);
      input.value = '9'; input.dispatchEvent(new Event('input'));
      assertEqual(shell.querySelector('#sp-go').disabled, true, 'יותר ממה שיש');
      input.value = '6'; input.dispatchEvent(new Event('input'));
      assertEqual(rows()[iSugar].querySelector('.sp-count').value, '2.86', vals());
      shell.querySelector('#sp-go').click(); shell.querySelector('#sp-go').click();
      await until(() => done === 1, 'נפתחו');
      const [a] = await mine(sugar); const b = await mine(plain);
      assertEqual(b.length, 1, 'האצווה שחיכתה קיבלה את החומר, ולא נפתחה שנייה');
      assertEqual(`${b[0].id === waiting}/${b[0].recipeMultiplier}/${b[0].processPulls.map((p) => `${p.sourceRunId === run}:${p.kg}`)}`, 'true/6/true:621.6');
      assertEqual(`${a.recipeMultiplier}/${a.recipeScaleAnchor?.quantity}/${a.processPulls.map((p) => `${p.sourceRunId === run}:${p.kg}`)}`, '2.857/296/true:296');
      const src = await db.productionRuns.get(run);
      assertEqual(`${M.processRemainingKg(src)}/${src.processAllocations.length}/${M.processRemainingKg(await db.productionRuns.get(older))}`, '0/2/50');
      assertEqual(await U.openSplitMaterial(run), false, 'אין מה לחלק שוב');
      let msg = '';
      try { await A.splitMaterial(older, [{ flowId: sugar, kg: 60 }]); } catch (err) { msg = err.message; }
      assertOk(msg.includes('השתנתה'), 'יותר ממה שנשאר נחסם');
      // תזרים שנכשל: לא נשארת אצווה ריקה, והחומר חוזר
      const res = await A.splitMaterial(older, [{ flowId: sugar, kg: 10 }, { flowId: 999999, kg: 5 }]);
      assertEqual(`${res.opened.length}/${res.failed.length}/${M.processRemainingKg(await db.productionRuns.get(older))}`, '1/1/40');
    } finally {
      shell.remove();
      for (const f of flows) { for (const r of await mine(f)) await db.productionRuns.delete(r.id); }
      for (const f of flows) await PM.deleteProcessFlow(f);
      for (const r of recipes) { await db.recipeIngredients.where('recipeId').equals(r).delete(); await db.recipes.delete(r); }
    }
  });

  await testAsync('מתכונים — סידור בלחיצות ו«העבר ל…», עם ביטול', async () => {
    const { db } = await import('../js/db.js?v=822');
    const K = await import('../js/kitchen-db.js?v=822');
    const O = await import('../js/screens/recipe-order.js?v=822');
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const until = async (fn, msg) => { for (let i = 0; i < 100; i += 1) { const v = await fn(); if (v) return v; await wait(30); } throw new Error(`לא קרה: ${msg}`); };
    assertEqual(O.tapOrder([1, 2, 3, 4], [3, 1]).join(), '3,1,2,4');
    assertEqual(`${O.placeAfter([1, 2, 3], 3, null)} ${O.placeAfter([1, 2, 3], 1, 3)} ${O.placeAfter([1, 2, 3], 9, 1)}`, '3,1,2 2,3,1 1,9,2,3');
    document.getElementById('modal-overlay')?.remove();
    const shell = document.createElement('div');
    shell.innerHTML = '<div id="modal-overlay" class="modal-overlay hidden"><div class="modal"><h2 id="modal-title"></h2><div id="modal-body"></div><div id="modal-footer"></div></div></div><main></main>';
    document.body.append(shell);
    const main = shell.querySelector('main');
    const gid = await K.addRecipeGroup({ name: 'קבוצה 819' });
    const gid2 = await K.addRecipeGroup({ name: 'קבוצה ב 819' });
    const cats = [];
    const ids = [];
    try {
      for (const n of ['א 819', 'ב 819', 'ג 819']) cats.push(await K.addRecipeSubCategory({ groupId: gid, name: n }));
      for (const n of ['ר1 819', 'ר2 819', 'ר3 819', 'ר4 819']) ids.push(await K.addRecipe({ name: n, categoryId: cats[0] }));
      const layout = () => K.getRecipesCatalogLayout();
      const catNames = async () => (await layout()).groups.find((g) => g.id === gid).categories.map((x) => x.name[0]).join('');
      const recNames = async (cid) => (await layout()).allSubCategories.find((x) => x.id === cid).recipes.map((r) => r.name[1]).join('');
      let done = 0;
      const refresh = async () => O.renderRecipeOrder(main, { layout: await layout(), refresh, onDone: () => { done += 1; } });
      const tap = (id) => main.querySelector(`.ro-row[data-id="${id}"] .ro-pick`).click();
      const save = () => main.querySelector('#ro-save').click();

      O.openOrderAt(`cat:${gid}`);
      await refresh();
      tap(cats[2]); tap(cats[1]); tap(cats[1]); tap(cats[0]);
      assertEqual([...main.querySelectorAll('.ro-num')].map((x) => x.textContent || '-').join(''), '2-1', 'לחיצה שנייה מבטלת סימון');
      save();
      await until(async () => (await catNames()) === 'גאב', 'סדר קטגוריות');
      await until(() => !main.querySelector('#ro-undo').hidden, 'כפתור ביטול');
      main.querySelector('#ro-undo').click();
      await until(async () => (await catNames()) === 'אבג', 'ביטול');

      // מעבר לרשימה אחרת שומר את מה שסומן
      tap(cats[1]);
      main.querySelector(`[data-scope="recipe:${cats[0]}"]`).click();
      await until(async () => (await catNames()) === 'באג' && main.querySelector(`.ro-row[data-id="${ids[0]}"]`), 'שמירה במעבר');
      tap(ids[3]); save();
      await until(async () => (await recNames(cats[0])) === '4123', 'מתכון אחד לראש');

      // «העבר ל…»: אחרי מתכון מסוים, ואז לקטגוריה אחרת
      await until(() => !main.querySelector('#ro-save').disabled && main.querySelector('#ro-save').textContent === 'סיום', 'רענון');
      main.querySelector(`.ro-row[data-id="${ids[3]}"] .ro-move`).click();
      shell.querySelector(`#ro-places [data-after="${ids[1]}"]`).click();
      await until(async () => (await recNames(cats[0])) === '1243', 'אחרי מתכון 2');
      const presses = async (id) => O.openPlaceModal({ layout: await layout(), kind: 'recipe', id, onDone: refresh });
      await presses(ids[0]);
      const sel = shell.querySelector('#ro-home');
      sel.value = String(cats[1]);
      sel.dispatchEvent(new Event('change'));
      shell.querySelector('#ro-places [data-after=""]').click();
      await until(async () => (await recNames(cats[1])) === '1' && (await recNames(cats[0])) === '243', 'עבר קטגוריה');
      await O.undoOrder();
      assertEqual(await recNames(cats[0]), '1243', 'ביטול מחזיר גם לקטגוריה');

      // שינוי ממקום אחר לא נדרס בביטול
      await O.saveOrder('recipe', [ids[1], ids[0], ids[3], ids[2]]);
      await db.recipes.update(ids[0], { sortOrder: 77 });
      let msg = '';
      try { await O.undoOrder(); } catch (err) { msg = err.message; }
      assertOk(msg.includes('השתנה') && (await db.recipes.get(ids[0])).sortOrder === 77, 'ביטול ישן נחסם');

      await O.saveOrder('cat', [cats[2]], { move: cats[2], parentId: gid2 });
      assertEqual((await db.recipeCategories.get(cats[2])).groupId, gid2, 'קטגוריה עוברת קבוצה');
      await refresh();
      save();
      assertEqual(done, 1, '«סיום» סוגר');
    } finally {
      for (const id of ids) await db.recipes.delete(id);
      for (const id of cats) await db.recipeCategories.delete(id);
      for (const id of [gid, gid2]) await db.recipeGroups.delete(id);
      shell.remove();
    }
  });

  await testAsync('מתכונים — רשימה צפופה, עריכה עם תוספת באותו עמוד, ומנות (מגרסה 705)', async () => {
    const { db } = await import('../js/db.js?v=822');
    const K = await import('../js/kitchen-db.js?v=822');
    const R = await import('../js/screens/recipes.js?v=822');
    const RP = await import('../js/recipes-portions.js?v=822');
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const until = async (fn, msg) => { for (let i = 0; i < 100; i += 1) { const v = await fn(); if (v) return v; await wait(40); } throw new Error(`לא קרה: ${msg}`); };
    document.getElementById('modal-overlay')?.remove();
    const shell = document.createElement('div');
    shell.innerHTML = '<div id="modal-overlay" class="modal-overlay hidden"><div class="modal"><h2 id="modal-title"></h2><div id="modal-body"></div><div id="modal-footer"></div></div></div><main></main>';
    document.body.append(shell);
    const main = shell.querySelector('main');
    const $ = (sel) => shell.querySelector(sel);
    const oldTab = sessionStorage.getItem('yitzurRecipeTab');
    const confirmWas = window.confirm;
    window.confirm = () => true;
    try {
      const cat = await K.addRecipeCategory('בצקים 705');
      const cat2 = await K.addRecipeCategory('מילוי 705');
      await db.rawMaterials.add({ name: 'קמח 705', unit: 'ק"ג', unitPrice: 4, packageWeightGrams: 1000, active: true });
      const rid = await K.addRecipe({ name: 'בצק 705', categoryId: cat });
      const other = await K.addRecipe({ name: 'מילוי תפוח 705', categoryId: cat2 });
      await K.addRecipeIngredient(rid, { name: 'קמח 705', quantity: 10, unitKind: 'kg' });
      await K.addRecipeIngredient(rid, { name: 'מים', quantity: 5, unitKind: 'liter' });

      // רשימה: משקל ומחיר לק״ג; מים לא נחשבים «חסר מחיר»
      const layout = await K.getRecipesCatalogLayout();
      layout.stats = await R.loadRecipeListStats(layout);
      const st = layout.stats.get(rid);
      assertEqual(`${st.kg}/${st.perKg}/${st.missing}`, '15/2.67/0');

      const row = (id) => $(`.edit-row[data-recipe-id="${id}"]`);
      sessionStorage.removeItem('yitzurRecipeEditSearch');
      sessionStorage.removeItem('yitzurRecipeListCat');
      sessionStorage.setItem('yitzurRecipeTab', 'edit');
      main.dataset.recipeTab = 'edit';
      await R.renderRecipes(main);
      assertOk(row(rid) && row(other), 'שני המתכונים ברשימה');
      const search = $('#recipe-search');
      search.value = 'קמח 705';
      search.dispatchEvent(new Event('input'));
      assertOk(row(rid) && !row(other), 'חיפוש לפי חומר גלם');
      assertOk($('#recipe-search') === search, 'שדה החיפוש לא מוחלף בזמן הקלדה');
      search.value = '';
      search.dispatchEvent(new Event('input'));

      // עריכה: שינוי כמות נשמר, שדה ריק לא מוחק כמות
      row(rid).querySelector('.edit-open').click();
      await until(() => $('.ing-row'), 'טופס העריכה נפתח');
      assertEqual(shell.querySelectorAll('.ing-row').length, 2);
      const ings = async (id) => (await db.recipeIngredients.where('recipeId').equals(id).toArray()).map((i) => `${i.name} ${i.quantity}`).sort().join('|');
      const qty = $('.ing-row .ing-qty');
      qty.value = '';
      qty.dispatchEvent(new Event('change'));
      assertEqual(qty.value, '10', 'ריק חוזר לקודם');
      qty.value = '20';
      qty.dispatchEvent(new Event('change'));
      await until(async () => (await ings(rid)).includes('קמח 705 20'), 'הכמות נשמרה');

      // תוספת: נוצרת פעם אחת גם בלחיצה כפולה, באותו עמוד, ושומרת שם שעוד לא נשמר
      $('#recipe-name').value = 'בצק 705 חדש';
      const addBtn = $('#recipe-form-add-sub');
      addBtn.click(); addBtn.click();
      const box = await until(() => $('.recipe-addition .recipe-add-ing:not([hidden])'), 'טבלת התוספת נפתחה');
      const subs = await K.getRecipeSubRecipes(rid);
      assertEqual(subs.length, 1);
      assertEqual($('#recipe-name').value, 'בצק 705 חדש', 'השם שהוקלד נשאר');
      box.querySelector('.add-ing-search').value = 'מרגרינה 705';
      box.querySelector('.add-ing-qty').value = '5';
      box.querySelector('.add-ing-save').click(); box.querySelector('.add-ing-save').click();
      await until(() => $('.recipe-addition .ing-row'), 'החומר בתוספת');
      assertEqual(await ings(subs[0].id), 'מרגרינה 705 5', 'פעם אחת, ורק בתוספת');
      assertEqual(await ings(rid), 'מים 5|קמח 705 20', 'המתכון עצמו לא השתנה');
      assertOk($('#recipe-ing-total').textContent.includes('כולל תוספת') && $('#recipe-ing-total').textContent.includes('30'), 'סה״כ משותף');
      $('#save-recipe').click();
      await until(async () => (await db.recipes.get(rid)).name === 'בצק 705 חדש', 'נשמר');
      await until(() => row(rid)?.textContent.includes('כולל תוספת') && row(rid).textContent.includes('30'), 'הרשימה התעדכנה');
      assertEqual((await db.recipes.get(rid)).categoryId, cat, 'הקטגוריה נשארה');

      // מחיקת התוספת מהעמוד
      row(rid).querySelector('.edit-open').click();
      await until(() => $('.addition-menu'), 'נפתח שוב');
      $('.addition-menu [data-do="delete"]').click();
      await until(async () => !(await K.getRecipeSubRecipes(rid)).length, 'התוספת נמחקה');
      assertEqual(await ings(rid), 'מים 5|קמח 705 20');
      await until(() => $('#recipe-form-add-sub')?.textContent.includes('+ תוספת למתכון'), 'הטופס התרענן');
      $('.modal-cancel').click();

      // מנות: שאריות של מתכונים שנמחקו לא מוצגות, אבל לא נמחקות
      await wait(300);
      const ghost = await db.groupPortionPresets.add({ name: 'רפאים 705', weight: 0.001, extra: 'ללא משקל מחושב', sourceRecipeId: null, categoryGroupId: null });
      sessionStorage.removeItem('yitzurPortionSearch');
      sessionStorage.removeItem('yitzurPortionSource');
      await RP.renderRecipesPortions(main, { productCatalog: [] });
      assertOk(main.textContent.includes('בצק 705 חדש'));
      main.querySelector('[data-source="flow"]').click();
      assertOk(!main.textContent.includes('רפאים 705'), 'לא מוצג');
      assertOk(await db.groupPortionPresets.get(ghost), 'הרשומה נשארה');
      main.querySelector('[data-source="recipe"]').click();
      const preset = (await db.groupPortionPresets.toArray()).find((x) => x.sourceRecipeId === rid);
      main.querySelector(`.stock-row[data-portion-id="${preset.id}"] .edit-open`).click();
      assertEqual(main.querySelectorAll('.stock-detail .portion-edit-link').length, 1, 'השיוך נפתח בלחיצה');
      await wait(200);
      main.querySelector('.portion-ingredients-btn').click();
      await until(() => !$('#modal-overlay').classList.contains('hidden') && $('#modal-body').textContent.includes('קמח 705'), 'כפתור «רכיבים» פותח חלון');
      await db.groupPortionPresets.delete(ghost);
      await K.deleteRecipe(rid);
      await K.deleteRecipe(other);
    } finally {
      window.confirm = confirmWas;
      if (oldTab == null) sessionStorage.removeItem('yitzurRecipeTab'); else sessionStorage.setItem('yitzurRecipeTab', oldTab);
      shell.remove();
    }
  });

  await testAsync('תנורים במכונות = פרופילי האפייה עצמם: עריכה כותבת לפרופיל, «גם בתנור הזה», בלי תבנית כפולה (גרסה 727)', async () => {
    const K = await import('../js/kitchen-db.js?v=822');
    const M = await import('../js/recipes-machines.js?v=822');
    const until = async (fn, msg) => { for (let i = 0; i < 100; i += 1) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 40)); } throw new Error(`לא קרה: ${msg}`); };
    const main = document.createElement('main');
    document.body.append(main);
    let pid;
    try {
      pid = await K.addBakingProfile({ name: 'פרופיל תנור 727', ovenLargeEnabled: true, ovenSmallEnabled: false, largeBakeTempC: 180, largeBakeTimeMinutes: 30 });
      const draw = () => M.renderRecipesMachines(main, { productCatalog: { groups: [], ungrouped: [], allCategories: [] } });
      await draw();
      assertOk(main.querySelector('[data-oven="small"]') && main.querySelector('[data-oven="large"]'), 'שני התנורים ברשימה');
      assertOk(!main.querySelector('[data-act="template"][data-name="תנור מקאדמס"]'), 'אין תבנית כפולה לתנור');
      main.querySelector('[data-oven="large"] [data-act="open-oven"]').click();
      const temp = await until(() => main.querySelector(`.machine-val[data-profile="${pid}"][data-key="largeBakeTempC"]`), 'טבלת התנור נפתחה');
      assertEqual(temp.value, '180');
      temp.value = '190'; temp.dispatchEvent(new Event('change', { bubbles: true }));
      await until(async () => (await K.getBakingProfile(pid)).largeBakeTempC === 190, 'נשמר בפרופיל');
      const bad = main.querySelector(`.machine-val[data-profile="${pid}"][data-key="largeBakeTimeMinutes"]`);
      bad.value = 'אבג'; bad.dispatchEvent(new Event('change', { bubbles: true }));
      assertEqual(bad.value, '30', 'לא מספר — חוזר לקודם');
      assertEqual((await K.getBakingProfile(pid)).largeBakeTimeMinutes, 30);
      main.querySelector('[data-act="back"]').click();
      await until(() => main.querySelector('[data-oven="small"]'), 'חזרה לרשימה');
      main.querySelector('[data-oven="small"] [data-act="open-oven"]').click();
      const enable = await until(() => main.querySelector(`[data-act="enable"][data-id="${pid}"]`), 'שורה כבויה בתנור הקטן');
      enable.click();
      await until(async () => (await K.getBakingProfile(pid)).ovenSmallEnabled === true, 'הודלק בתנור הקטן');
      const p = await K.getBakingProfile(pid);
      assertEqual(p.largeBakeTempC, 190, 'התנור הגדול לא נפגע');
    } finally {
      if (pid) await K.deleteBakingProfile(pid);
      main.remove();
    }
  });

  await testAsync('מכונות — רשימה, ערכים ישר בטבלה, וסעיף במתכון ובמוצר על אותו רישום (מגרסה 706)', async () => {
    const { db } = await import('../js/db.js?v=822');
    const K = await import('../js/kitchen-db.js?v=822');
    const M = await import('../js/recipes-machines.js?v=822');
    const B = await import('../js/recipe-book-a4.js?v=822');
    const until = async (fn, msg) => { for (let i = 0; i < 100; i += 1) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 40)); } throw new Error(`לא קרה: ${msg}`); };
    for (const m of await K.getProductionMachines()) await K.deleteProductionMachine(m.id);
    const main = document.createElement('main');
    const host = document.createElement('div');
    document.body.append(main, host);
    const confirmWas = window.confirm;
    window.confirm = () => true;
    let cat; let group; let product; let recipe; let other;
    try {
      group = await db.categoryGroups.add({ name: 'קבוצה 706', sortOrder: 1 });
      cat = await db.categories.add({ name: 'קטגוריה 706', groupId: group, sortOrder: 1 });
      product = await db.products.add({ name: 'שטרודל 706', categoryId: cat, active: true, sortOrder: 1 });
      recipe = await K.addRecipe({ name: 'בצק 706', categoryId: 1 });
      other = await K.addRecipe({ name: 'בצק אחר 706', categoryId: 1 });
      await db.recipeProductLinks.add({ recipeId: recipe, productId: product });
      const productCatalog = { groups: [{ id: group, name: 'קבוצה 706', categories: [{ id: cat, name: 'קטגוריה 706', groupId: group, products: [{ id: product, name: 'שטרודל 706', active: true }] }] }], ungrouped: [], allCategories: [{ id: cat, groupId: group }] };
      const draw = () => M.renderRecipesMachines(main, { productCatalog });

      // מכונה מוכנה בלחיצה אחת, גם כשלוחצים פעמיים
      await draw();
      const tpl = main.querySelector('[data-act="template"][data-name="רונדו ליין"]');
      tpl.click(); tpl.click();
      await until(() => main.querySelector('.machine-detail .machine-target'), 'מסך המכונה נפתח');
      const rondo = (await K.getProductionMachines())[0];
      assertEqual((await K.getProductionMachines()).length, 1);
      assertEqual((await K.getProductionMachineFields(rondo.id)).map((f) => f.name).join('|'), 'עובי|מהירות');

      // שיוך בבחירה אחת, הקלדה ישר בטבלה
      const choose = async (value) => {
        main.querySelector('[data-act="target-open"]').click();
        const sel = main.querySelector('.machine-target');
        sel.value = value; sel.dispatchEvent(new Event('change', { bubbles: true }));
      };
      const type = (input, v) => { input.value = v; input.dispatchEvent(new Event('change', { bubbles: true })); };
      await choose(`category:${cat}`);
      await until(() => main.querySelector('.machine-col .machine-val'), 'השורה נוספה');
      assertOk(main.querySelector('.machine-grid-scroll .machine-grid'), 'תמיד טבלה צפופה');
      assertEqual(main.querySelectorAll('.machine-grid td.is-empty').length, 2, 'משבצות ריקות מסומנות');
      assertOk(main.querySelector('.machine-grid-empty-count')?.textContent.includes('2'), 'ספירת ריקים');
      type(main.querySelectorAll('.machine-col .machine-val')[0], '4');
      type(main.querySelectorAll('.machine-col .machine-val')[1], '5,5');
      await until(async () => (await K.getMachineSettingsForRecipe(recipe))[0]?.fields.length === 2, 'הערכים נשמרו');
      assertEqual((await K.getMachineSettingsForRecipe(recipe))[0].fields.map((f) => f.valueText).join('|'), '4 מ"מ|מדרגה 5.5');
      const bad = main.querySelector('.machine-col .machine-val');
      type(bad, 'אבג');
      await until(() => bad.value === '4', 'ערך לא תקין חוזר לקודם');
      assertOk(!main.querySelector('.machine-target').innerHTML.includes(`category:${cat}"`), 'מה שכבר רשום לא מוצע שוב');

      // במתכון: מגיע מהקטגוריה לקריאה, «ערכים אחרים» יוצר רישום למתכון בלי לשנות את הקטגוריה
      await M.renderMachineSection(host, { targetType: 'recipe', id: recipe });
      assertOk(host.textContent.includes('לפי קטגוריה קטגוריה 706') && !host.querySelector('.machine-val'));
      host.querySelector('[data-act="own"]').click();
      const thick = await until(() => host.querySelector('.machine-val'), 'ערכים למתכון');
      assertEqual(thick.value, '4', 'מתחיל מהערכים שחלו');
      type(thick, '3');
      await until(async () => (await K.getMachineSettingsForRecipe(recipe))[0].fields[0].value === 3, 'נשמר למתכון');
      const rows = await K.getProductionMachineAssignments(rondo.id, { productCatalog });
      assertEqual(rows.map((r) => `${r.targetType} ${r.fields[0].value}`).join('|'), 'category 4|recipe 3');

      // מוצר: רואה את מה שקובע המתכון; מכונה אחרת נוספת למוצר עצמו
      await M.renderMachineSection(host, { targetType: 'product', id: product });
      assertOk(host.textContent.includes('לפי מתכון בצק 706') && host.textContent.includes('עובי 3'));
      const cut = host.querySelector('[data-act="template"][data-name="חותכת"]');
      cut.click(); cut.click();
      await until(() => host.querySelector('.machine-val'), 'חותכת נוספה למוצר');
      type(host.querySelector('.machine-val'), '12');
      await until(async () => (await K.getMachineSettingsForRecipe(recipe)).length === 2, 'מגיע גם למתכון');
      assertEqual((await K.getMachineSettingsForRecipe(other)).length, 0, 'מתכון אחר לא מושפע');
      assertEqual((await db.productionMachineProducts.toArray()).length, 3, 'בלי כפילויות');

      // רשימה: כמה מתכונים
      delete main.dataset.machineDetailId;
      await draw();
      assertEqual([...main.querySelectorAll('.machine-table .stock-num')].map((x) => x.textContent.trim()).join('|'), '1|1');

      // ספר המתכונים: שורה למכונה, ובלי לחזור על מה שכבר כתוב בשלבים
      const set = await until(async () => { const x = await K.getMachineSettingsForRecipe(recipe); return x[1].fields.length && x; }, 'אורך החיתוך');
      const lines = K.machineLinesForPrep(set);
      assertEqual(lines[0].text, 'עובי 3 מ"מ · מהירות מדרגה 5.5');
      assertEqual(K.machineLinesForPrep(set, ['רידוד (רונדו ליין: עובי 3)']).map((l) => l.name).join(), 'חותכת');
      const pages = await B.collectRecipeBookPages({ recipes: [await db.recipes.get(recipe)], getRecipe: K.getRecipe, listRecipeVersions: K.listRecipeVersions, machinesFor: async () => lines });
      assertOk(B.renderRecipePageHTML(pages[0]).includes('<strong>רונדו ליין</strong>: עובי 3'));

      // הסרה מהמתכון מחזירה את הערכים של הקטגוריה
      await M.renderMachineSection(host, { targetType: 'recipe', id: recipe });
      host.querySelector('[data-act="remove"]').click();
      await until(async () => (await K.getMachineSettingsForRecipe(recipe))[0].fields[0].value === 4, 'חזר לקטגוריה');
    } finally {
      window.confirm = confirmWas;
      for (const m of await K.getProductionMachines()) await K.deleteProductionMachine(m.id);
      for (const r of [recipe, other]) if (r) await K.deleteRecipe(r);
      if (product) await db.products.delete(product);
      if (cat) await db.categories.delete(cat);
      if (group) await db.categoryGroups.delete(group);
      main.remove(); host.remove();
    }
  });

  await testAsync('מכונות — שלבי ערבול (מהירות וזמן בכל שורה) ותבנית מיקסר אשר (גרסה 717)', async () => {
    const K = await import('../js/kitchen-db.js?v=822');
    const M = await import('../js/recipes-machines.js?v=822');
    const until = async (fn, msg) => { for (let i = 0; i < 100; i += 1) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 40)); } throw new Error(`לא קרה: ${msg}`); };

    // שמירה והצגה של שלבים
    const stepsField = { measureKind: K.MACHINE_MEASURE_STEPS, unit: 'min' };
    assertEqual(K.formatMachineValue(stepsField, '1:3|3:5'), 'מהירות 1: 3 דקות, מהירות 3: 5 דקות (סה״כ 8 דקות)');
    assertEqual(K.formatMachineValue(stepsField, 'איטי:4'), 'איטי: 4 דקות');
    assertEqual(K.machineValueForStep({ name: 'שלבי ערבול', ...stepsField }, '1:2,5').value, '1:2.5');
    let threw = false;
    try { K.machineValueForStep({ name: 'שלבי ערבול', ...stepsField }, '1:abc'); } catch { threw = true; }
    assertOk(threw, 'זמן שאינו מספר נעצר');

    for (const m of await K.getProductionMachines()) await K.deleteProductionMachine(m.id);
    const main = document.createElement('main');
    document.body.append(main);
    const confirmWas = window.confirm;
    window.confirm = () => true;
    let recipe;
    try {
      recipe = await K.addRecipe({ name: 'מסת עוגה 717', categoryId: 1 });
      const productCatalog = { groups: [], ungrouped: [], allCategories: [] };
      await M.renderRecipesMachines(main, { productCatalog });
      main.querySelector('[data-act="template"][data-name="מיקסר אשר"]').click();
      await until(() => main.querySelector('.machine-detail .machine-target'), 'מסך המכונה נפתח');
      const escher = (await K.getProductionMachines())[0];
      assertOk(String(escher.notes || '').includes('Escher'), 'ההערות נכנסו מהתבנית');
      assertEqual((await K.getProductionMachineFields(escher.id)).map((f) => f.name).join('|'), 'שלבי ערבול|משקל בקערה');

      main.querySelector('[data-act="target-open"]').click();
      const sel = main.querySelector('.machine-target');
      sel.value = `recipe:${recipe}`; sel.dispatchEvent(new Event('change', { bubbles: true }));
      const box = await until(() => main.querySelector('.machine-steps'), 'עורך השלבים');
      const type = (input, v) => { input.value = v; input.dispatchEvent(new Event('change', { bubbles: true })); };
      box.querySelector('.machine-step-speed').value = '1';
      type(box.querySelector('.machine-step-time'), '3');
      box.querySelector('[data-step-act="add"]').click();
      const rows = box.querySelectorAll('.machine-step-row');
      assertEqual(rows.length, 2, 'שורה חדשה נוספה');
      rows[1].querySelector('.machine-step-speed').value = '3';
      type(rows[1].querySelector('.machine-step-time'), '5');
      await until(async () => (await K.getMachineSettingsForRecipe(recipe))[0]?.fields[0]?.value === '1:3|3:5', 'השלבים נשמרו לפי הסדר');
      rows[0].querySelector('[data-step-act="del"]').click();
      await until(async () => (await K.getMachineSettingsForRecipe(recipe))[0]?.fields[0]?.value === '3:5', 'שלב נמחק');
    } finally {
      window.confirm = confirmWas;
      for (const m of await K.getProductionMachines()) await K.deleteProductionMachine(m.id);
      if (recipe) await K.deleteRecipe(recipe);
      main.remove();
    }
  });

  await testAsync('עמדת מוצרים (707): רשימה צפופה, חסר נתון, מוצר חדש בקטגוריה הנכונה ופרופיל מקוצר', async () => {
    const P = await import('../js/screens/products.js?v=822');
    const until = async (fn, msg) => { for (let i = 0; i < 100; i += 1) { const v = await fn(); if (v) return v; await wait(40); } throw new Error(`לא קרה: ${msg}`); };

    // רווח לפי יחידת הרישום, כמו בדוחות
    assertEqual(P.productNumbers({ unitPrice: 22, rawMaterialsCost: 4.72, packagingCost: 1 }).profit, 16.28);
    assertEqual(P.productNumbers({ unitPrice: 20, rawMaterialsCost: 5, priceUnit: 'kg_units', unitWeightKg: 0.5 }).profit, 5);
    assertEqual(P.productNumbers({ unitPrice: 20, rawMaterialsCost: 5, priceUnit: 'kg_units' }).profit, null);
    assertEqual(P.productNumbers({ unitPrice: 18, rawMaterialsCost: 0, packagingCost: 2 }).missing, true, 'אריזה לבד היא לא עלות מלאה');

    const main = document.createElement('main');
    document.body.appendChild(main);
    const overlay = document.createElement('div');
    if (!document.getElementById('modal-overlay')) {
      overlay.innerHTML = '<div id="modal-overlay" class="hidden"><div class="modal"><h3 id="modal-title"></h3><div id="modal-body"></div><div id="modal-footer"></div></div></div>';
      document.body.appendChild(overlay);
    }
    const body = document.getElementById('modal-body');
    const ids = [];
    const cats = [];
    try {
      cats.push(await addCategory('א קטגוריה 707'), await addCategory('ב קטגוריה 707'));
      const base = { categoryId: cats[1], priceUnit: 'unit', rawMaterialsCostSource: 'manual' };
      ids.push(await addProduct({ ...base, name: 'שלם 707', unitPrice: 20, rawMaterialsCost: 6 }));
      ids.push(await addProduct({ ...base, name: 'בלי עלות 707', unitPrice: 20, rawMaterialsCost: 0 }));
      await P.renderProducts(main);
      const row = (id) => main.querySelector(`.edit-row[data-product-id="${id}"]`);
      assertEqual([...row(ids[0]).querySelectorAll('.stock-num')].map((x) => x.textContent.trim()).join('|'), '20|6|14');
      assertOk(row(ids[1]).textContent.includes('חסרה עלות'));
      main.querySelector('[data-cat="missing"]').click();
      assertOk(!row(ids[0]) && row(ids[1]), 'סינון «חסר נתון»');

      // חיפוש עובר על הכול גם כשיש סינון
      const search = main.querySelector('#products-search');
      search.value = 'שלם 707';
      search.dispatchEvent(new Event('input'));
      assertEqual(main.querySelectorAll('.edit-row').length, 1);
      assertOk(row(ids[0]));

      // מוצר חדש מתוך קטגוריה: הקטגוריה שלה מסומנת (קודם תמיד סומנה הראשונה)
      main.querySelector(`[data-cat-id="${cats[1]}"] .cat-more`).click();
      body.querySelector('[data-do="add"]').click();
      const sel = await until(() => document.getElementById('prod-cat'), 'טופס מוצר');
      assertEqual(sel.value, String(cats[1]));
      document.getElementById('prod-name').value = 'חדש 707';
      document.getElementById('save-prod').click();
      const added = await until(async () => (await db.products.toArray()).find((p) => p.name === 'חדש 707'), 'המוצר נשמר');
      ids.push(added.id);
      assertEqual(added.categoryId, cats[1]);
      await until(() => row(added.id), 'המוצר החדש ברשימה');

      // כפתור כללי: בלי קטגוריה לא נשמר
      main.querySelector('[data-cat=""]').click();
      main.querySelector('#new-product-btn').click();
      await until(() => document.getElementById('modal-title').textContent === 'מוצר חדש', 'טופס ריק');
      assertEqual(document.getElementById('prod-cat').value, '', 'בלי קטגוריה שנבחרה לבד');
      document.getElementById('prod-name').value = 'לא נשמר 707';
      document.getElementById('save-prod').click();
      await wait(200);
      assertOk(!(await db.products.toArray()).some((p) => p.name === 'לא נשמר 707'), 'בלי קטגוריה לא נשמר');
      document.querySelector('#modal-footer .modal-cancel').click();

      // פרופיל: סעיפים סגורים, שמירה משאירה את הסעיף פתוח ולא מוחקת סעיף אחר
      row(ids[0]).querySelector('.edit-open').click();
      await until(() => body.querySelector('.profile-head'), 'פרופיל');
      assertEqual(body.querySelectorAll('details[data-sec]').length, 10);
      assertEqual(body.querySelectorAll('details[data-sec][open]').length, 0);
      body.querySelector('[data-open-sec="shelf"]').click();
      assertOk(body.querySelector('details[data-sec="shelf"]').open);
      body.querySelector('#prod-price').value = '25';
      body.querySelector('#product-detail-save-shelf').click();
      await until(async () => (await db.products.get(ids[0])).unitPrice === 25, 'המחיר נשמר');
      await until(() => body.querySelector('.profile-nums')?.textContent.includes('19'), 'הרווח התעדכן');
      assertOk(body.querySelector('details[data-sec="shelf"]').open, 'הסעיף נשאר פתוח');
      await until(() => row(ids[0])?.textContent.includes('19'), 'הרשימה התעדכנה');

      // הוראות הכנה בפרופיל: לחיצה על שלב פותחת אותו, וסגירה חוזרת לפרופיל עם מה שהוקלד
      const Prep = await import('../js/prep-guides.js?v=822');
      const g = await Prep.createPrepGuide('דף 776', [{ name: 'מילוי' }, { name: 'קירור' }]);
      await Prep.assignPrepGuide(g.id, [ids[0]], true);
      row(ids[0]).querySelector('.edit-open').click();
      const prepSec = () => body.querySelector('details[data-sec="prep"]');
      await until(() => prepSec()?.querySelectorAll('.pg-step-open').length === 2, 'השלבים בפרופיל');
      body.querySelector('#prod-price').value = '27';
      prepSec().querySelectorAll('.pg-step-open')[1].click();
      (await until(() => document.getElementById('pg-min'), 'השלב נפתח')).value = '30';
      document.querySelector('[data-save]').click();
      await until(() => document.getElementById('pp-guide'), 'חזרה לרשימת ההוראות');
      document.querySelector('#modal-footer .modal-cancel').click();
      await until(() => prepSec()?.open && prepSec().textContent.includes('30 דק'), 'הפרופיל חזר עם השינוי');
      assertEqual(body.querySelector('#prod-price').value, '27', 'מה שהוקלד לא אבד');
      await db.settings.delete(`prepGuide.${g.id}`);
    } finally {
      document.querySelector('#modal-footer .modal-cancel')?.click();
      await wait(300);
      for (const id of ids) await db.products.delete(id);
      for (const id of cats) await db.categories.delete(id);
      main.remove();
      overlay.remove();
    }
  });

  await testAsync('תזרימי מוצר (708): שורה לאצווה, פחת לא נרשם כייצור, שלבים לקריאה, והיסטוריה', async () => {
    const until = async (fn, msg) => { for (let i = 0; i < 100; i += 1) { const v = await fn(); if (v) return v; await wait(40); } throw new Error(`לא קרה: ${msg}`); };
    const dbm = await import('../js/db.js?v=822');
    const S = await import('../js/screens/process.js?v=822');
    const main = document.createElement('main');
    document.body.appendChild(main);
    const overlay = document.createElement('div');
    if (!document.getElementById('modal-overlay')) {
      overlay.innerHTML = '<div id="modal-overlay" class="hidden"><div class="modal"><h3 id="modal-title"></h3><div id="modal-body"></div><div id="modal-footer"></div></div></div>';
      document.body.appendChild(overlay);
    }
    const savedMode = sessionStorage.getItem('yitzurProcessListMode');
    sessionStorage.setItem('yitzurProcessListMode', 'active');
    const gid = await dbm.addCategoryGroup('קבוצה 708');
    const cid = await addCategory('קטגוריה 708', null, gid);
    const pid = await addProduct({ categoryId: cid, name: 'מוצר 708', unitPrice: 10, priceUnit: 'unit' });
    const fid = await dbm.createFlow({ categoryId: cid, name: 'תזרים 708', withDefaults: false });
    await dbm.addFlowStepToFlow(fid, 'לישה');
    await dbm.addFlowStepToFlow(fid, 'אפייה');
    const runId = await dbm.startProductionRun({ categoryId: cid, flowId: fid, scopeMode: 'category', batchNumber: 'T-708' });
    const q = (sel) => main.querySelector(sel);
    const row = () => q(`tr[data-run-id="${runId}"]`);
    const entries = async () => (await dbm.getRunProductionEntries(runId)).map((e) => `${e.quantity}${e.isWaste ? '-פחת' : ''}`).sort().join('|');
    const record = async (kind, qty) => {
      // אין await בין מילוי הטופס לשליחה, ובסוף מחכים לטופס החדש: אחרי כל רישום המסך
      // מתרענן ברקע, ובשרת איטי הרענון החליף את הטופס באמצע — והרישום הבא נשלח ריק.
      const before = await entries();
      q(`[data-run-add="${kind}"]`).click();
      const form = q('.flow-production-form');
      q('.flow-prod-product').value = String(pid);
      q('.flow-prod-qty').value = qty;
      if (kind === 'waste') {
        assertOk(getComputedStyle(q('.flow-prod-submit')).display === 'none' && q('.flow-prod-reasons').offsetParent, 'בפחת בוחרים סיבה');
        form.requestSubmit(q('.flow-prod-submit')); // Enter במקלדת: בלי סיבה לא נרשם
        const btn = q('.flow-prod-reasons button[value="נשרף"]');
        btn.click();
        btn.click(); // לחיצה כפולה לא רושמת פעמיים
      } else q('.flow-prod-submit').click();
      await until(async () => (await entries()) !== before, `נרשם ${kind}`);
      await until(() => q('.flow-production-form') && q('.flow-production-form') !== form, `המסך התרענן אחרי ${kind}`);
    };
    try {
      await S.renderProductFlowsScreen(main);
      assertOk(row().textContent.includes('T-708') && row().textContent.includes('מהיום'), 'מספר אצווה וכמה זמן פתוחה');
      row().click();
      await until(() => q('.run-station'), 'מסך האצווה');
      assertOk([...main.querySelectorAll('.run-sec, .run-checklist')].every((d) => !d.open), 'הכול סגור בכניסה');

      q('[data-run-add="waste"]').click();
      await S.renderProductFlowsScreen(main);
      assertEqual(q('.flow-prod-waste').checked, true, 'פחת נשאר מסומן אחרי רענון');
      await record('waste', '5');
      await record('production', '40');
      assertEqual(await entries(), '40|5-פחת');
      assertEqual((await dbm.getRunProductionEntries(runId)).map((e) => e.wasteReason || '-').sort().join('|'), '-|נשרף');
      assertOk(q('.flow-production-entry--waste').textContent.includes('נשרף'), 'הסיבה ברשימה');
      const nums = () => [...main.querySelectorAll('.run-num b')].map((b) => b.textContent.replace(/[^\d.−]/g, '')).join('|');
      // הרישום נשמר לפני שהמסך מתרענן — מחכים לרענון
      await until(() => nums() === '40|0|−5|400', `המספרים מתעדכנים (${nums()})`);

      // רענון ישן שנתקע ומסיים אחרי רענון חדש — לא דורס את המסך
      const realGet = db.runStepStates.where;
      let slow = true;
      db.runStepStates.where = function where(...args) {
        const out = realGet.apply(this, args);
        if (!slow) return out;
        slow = false;
        const realEquals = out.equals.bind(out);
        out.equals = (v) => {
          const col = realEquals(v);
          for (const name of ['toArray', 'sortBy']) {
            const real = col[name].bind(col);
            col[name] = async (...x) => { const rows = await real(...x); await wait(700); return rows; };
          }
          return col;
        };
        return out;
      };
      try {
        const old = S.renderProductFlowsScreen(main);
        await until(() => !slow, 'הרענון הישן נתקע');
        await S.renderProductFlowsScreen(main);
        const marker = q('.run-station');
        assertOk(marker, 'הרענון החדש הוצג');
        await old;
        assertOk(q('.run-station') === marker, 'הרענון הישן לא דרס את החדש');
      } finally {
        db.runStepStates.where = realGet;
      }

      // מגרסה 734 השלבים לקריאה בלבד: הסעיף סגור, ואין בו סימון
      assertEqual(q('.run-sec[data-run-collapse="steps"] .run-sec-value').textContent, '2 שלבים');
      assertEqual(q('.run-sec[data-run-collapse="steps"]').open, false, 'הרשימה לא נפתחה');
      assertEqual(q('.run-step-done, .flow-step-complete-btn'), null, 'אין ✓ לשלב');

      main.dataset.view = 'list';
      sessionStorage.setItem('yitzurProcessListMode', 'history');
      await S.renderProductFlowsScreen(main);
      assertOk(row().textContent.includes('40 יח׳'), 'היסטוריה עם הכמות, בלי הפחת');
    } finally {
      if (savedMode) sessionStorage.setItem('yitzurProcessListMode', savedMode); else sessionStorage.removeItem('yitzurProcessListMode');
      await dbm.deleteProductionRun(runId);
      await db.products.delete(pid);
      main.remove();
      overlay.remove();
    }
  });

  await testAsync('מספרי מנה לבד 811 — אצוות חומר, שינוי כמות, רישום ידני, ומנה בתזרים מוצר', async () => {
    const D = await import('../js/db.js?v=822');
    const PM = await import('../js/process-materials.js?v=822');
    const ST = await import('../js/process-stock.js?v=822');
    const I = await import('../js/inventory-db.js?v=822');
    const A = await import('../js/auto-lots.js?v=822');
    const { db } = D;
    const KG = 'ק"ג';
    const flour = await db.rawMaterials.add({ name: 'קמח 811', unit: KG, unitPrice: 4, packageWeightGrams: 1000, active: true });
    await I.receiveInventoryLot({ rawMaterialId: flour, qty: 30, unit: KG, packagingBatchNumber: 'OLD', expiresAt: '2020-01-01' });
    await I.receiveInventoryLot({ rawMaterialId: flour, qty: 100, unit: KG, packagingBatchNumber: 'NEW', expiresAt: '2031-01-01' });
    const recipeId = await db.recipes.add({ name: 'בצק 811', sortOrder: 1 });
    await db.recipeIngredients.add({ recipeId, name: 'קמח 811', quantity: 20, unit: KG, rawMaterialId: flour, sortOrder: 0 });
    const flowId = await PM.createProcessFlow({ name: 'בצק 811', recipeId, shelfLifeDays: 3 });
    await PM.addProcessStep(flowId, { name: 'לישה' });
    const get = (id) => db.productionRuns.get(id);
    const show = (r) => (r.materialLots || []).map((g) => `${g.auto ? 'auto ' : ''}${g.lots.map((l) => `${l.code}:${l.kg ?? '-'}`).join('+')}`).join('|');
    const stock = async () => (await db.inventoryBalances.where('rawMaterialId').equals(flour).first()).qtyOnHand;
    const lotLeft = async (code) => (await db.activeLots.where('rawMaterialId').equals(flour).toArray()).find((l) => l.packagingBatchNumber === code)?.qtyOnHand;
    const made = [];
    // מנה ממתכון שאין לו תזרים חומרים
    const syrup = await db.recipes.add({ name: 'קרם 811', sortOrder: 2 });
    const ing = await db.recipeIngredients.add({ recipeId: syrup, name: 'קמח 811', quantity: 5, unit: KG, rawMaterialId: flour, sortOrder: 0 });
    const presetId = await db.groupPortionPresets.add({ name: 'קרם 811', sourceRecipeId: syrup, sortOrder: 1 });
    try {
      const a = Number(await A.startMaterialRun(flowId)); made.push(a);
      assertEqual(show(await get(a)), 'auto OLD:-', 'נשמר מיד בפתיחה');
      const b = Number(await A.startMaterialRun(flowId)); made.push(b);
      assertEqual(show(await get(b)), 'auto OLD:10+NEW:-', 'האצווה הראשונה תפסה 20 מהישנה');
      await PM.saveProcessRecipeMultiplier(a, { multiplier: 2 });
      await A.fillAutoLots(a);
      // באצווה השנייה רשומים 10 מהישנה, ולכן לראשונה נשארו 20
      assertEqual(show(await get(a)), 'auto OLD:20+NEW:-', 'התעדכן עם הכמות');
      const mat = (await get(a)).materialLots[0].materialId;
      await PM.saveAllMaterialLots(a, [{ materialId: mat, lots: [{ code: 'NEW' }] }]);
      await PM.saveProcessRecipeMultiplier(a, { multiplier: 1 });
      await A.fillAutoLots(a);
      assertEqual(show(await get(a)), 'NEW:-', 'רישום ידני לא נדרס');
      await D.completeAllRunSteps(b, {});
      await ST.issueProcessStock(b);
      assertEqual([await stock(), await lotLeft('OLD'), await lotLeft('NEW')].join('/'), '110/20/90', 'המלאי ירד בדיוק מהמנות שנרשמו');
      const old = Number(await PM.startProcessRun({ flowId })); made.push(old);
      await A.fillAutoLots(old);
      assertEqual(show(await get(old)), '', 'אצווה שנפתחה בלי מילוי לא משתנה');
      await D.deleteProductionRun(old); made.pop();

      const pr = await db.productionRuns.add({ date: '2026-12-28', batchNumber: '811', status: 'active', startedAt: '2026-12-28T08:00:00', currentStepIndex: 0, runPortionLogs: [
        { id: 1, name: 'קרם 811', count: 5, date: '2026-12-28', presetId, sourceRecipeId: syrup, fromRecipe: true, ingredientBatches: [] },
      ] });
      made.push(pr);
      const find = (l) => l.id === 1;
      const log = async () => (await get(pr)).runPortionLogs[0];
      const res = await A.syncPortionStock(pr, { find });
      assertEqual((await log()).ingredientBatches.map((x) => `${x.packagingBatchNumber}${x.auto ? '*' : ''}`).join('+'), 'OLD*+NEW*', 'שתי מנות נרשמו לבד');
      assertEqual([res.count, (await log()).inventoryIssued, await stock(), (await lotLeft('OLD')) || 0].join('/'), '1/true/85/0', 'ירד 25 בלי שאלה');
      await db.productionRuns.update(pr, { runPortionLogs: [{ ...(await log()), count: 1 }] });
      await A.syncPortionStock(pr, { find });
      assertEqual([await stock(), await lotLeft('OLD'), (await log()).ingredientBatches.length].join('/'), '105/15/1', 'שינוי כמות מחזיר ומוריד מחדש');
      await D.saveRunPortionIngredientBatches(pr, 1, [{ recipeIngredientId: ing, name: 'קמח 811', packagingBatchNumbers: ['NEW'], rawMaterialId: flour }]);
      await A.syncPortionStock(pr, { find });
      assertEqual([await lotLeft('OLD'), await lotLeft('NEW')].join('/'), '20/85', 'מנה שנבחרה ביד — ממנה ירד');
      await A.syncPortionStock(pr, { find, issue: false });
      await A.syncPortionStock(pr, { find, issue: false });
      assertEqual([await stock(), (await log()).inventoryIssued].join('/'), '110/false', 'החזרה למלאי, פעם אחת');
    } finally {
      for (const id of made) await D.deleteProductionRun(id);
      await db.flowSteps.where('flowId').equals(flowId).delete();
      await db.flows.delete(flowId);
      await db.groupPortionPresets.delete(presetId);
      await db.recipeIngredients.where('recipeId').anyOf([recipeId, syrup]).delete();
      await db.recipes.bulkDelete([recipeId, syrup]);
      for (const t of ['activeLots', 'inventoryBalances', 'inventoryMovements']) await db[t].filter((x) => x.rawMaterialId === flour).delete();
      await db.rawMaterials.delete(flour);
    }
  });

  await testAsync('מה מייצרים היום 813 — החלון פותח את המסומנים, כמות כמו בפעם הקודמת, והמשך למוצר', async () => {
    const D = await import('../js/db.js?v=822');
    const PM = await import('../js/process-materials.js?v=822');
    const A = await import('../js/auto-lots.js?v=822');
    const DM = await import('../js/day-materials.js?v=822');
    const S = await import('../js/screens/process.js?v=822');
    const UI = await import('../js/screens/process-materials-ui.js?v=822');
    const { db } = D;
    const recipe = async (name) => {
      const id = await db.recipes.add({ name, sortOrder: 1 });
      await db.recipeIngredients.add({ recipeId: id, name: `חומר של ${name}`, quantity: 10, unit: 'ק"ג', sortOrder: 0 });
      return id;
    };
    const r1 = await recipe('תפוח 813'); const r2 = await recipe('מלית 813'); const r3 = await recipe('בצק 813');
    await db.recipeIngredients.add({ recipeId: r2, name: 'תפוח 813', quantity: 5, unit: 'ק"ג', sortOrder: 1 });
    const cat = await addCategory('עוגה 813', null, null);
    const pid = await addProduct({ categoryId: cat, name: 'פאי 813', unitPrice: 20, priceUnit: 'unit' });
    const flowId = await db.flows.add({ name: 'פאי 813', categoryId: cat, sortOrder: 1 });
    await db.flowSteps.add({ flowId, name: 'הכנה', sortOrder: 1 });
    const apple = await PM.createProcessFlow({ name: 'תפוח 813', recipeId: r1 });
    const fill = await PM.createProcessFlow({ name: 'מלית 813', recipeId: r2, linkedProductFlowIds: [flowId] });
    const dough = await PM.createProcessFlow({ name: 'בצק 813', recipeId: r3, linkedProductFlowIds: [flowId] });
    for (const f of [apple, fill, dough]) await PM.addProcessStep(f, { name: 'הכנה' });
    const row = (await db.flows.get(fill)).materials.find((m) => m.name === 'תפוח 813');
    await PM.setProcessMaterialPull(fill, row.id, apple);
    const mine = () => db.productionRuns.filter((r) => [apple, fill, dough, flowId].map(Number).includes(Number(r.flowId))).toArray();
    try {
      const found = (await DM.productsWithMaterials()).find((x) => Number(x.product.id) === Number(pid));
      assertEqual(found.flowIds.length, 2, 'שני חומרים משויכים למוצר');
      // בצק מוכן במקרר
      await PM.startProcessRun({ flowId: dough, opening: true, outputKg: 12 });
      const list = await DM.dayMaterials(found.flowIds);
      assertEqual(list.map((r) => `${r.flow.name}${r.checked ? '+' : '-'}`).join('|'), 'תפוח 813+|מלית 813+|בצק 813-');
      const ids = list.filter((r) => r.checked).map((r) => r.flow.id);
      const [a, b] = await Promise.all([DM.startDayMaterials([...ids, 999999]), DM.startDayMaterials(ids)]);
      assertEqual([a.opened.length, a.failed.length, a === b, (await mine()).length].join('/'), '2/1/true/3', 'לחיצה כפולה לא פותחת פעמיים, וכישלון לא עוצר');
      assertEqual((await DM.dayMaterials(found.flowIds)).map((r) => r.state.kind).join(), 'working,working,ready');

      // כמות כמו בפעם הקודמת
      const appleRun = a.opened[0].runId;
      assertEqual((await db.productionRuns.get(appleRun)).lastMultiplier, undefined, 'אין אצווה קודמת');
      await PM.saveProcessRecipeMultiplier(appleRun, { multiplier: 3 });
      await D.completeAllRunSteps(appleRun, {});
      await PM.ensureProcessAutoWeight(appleRun);
      const again = await db.productionRuns.get(Number(await A.startMaterialRun(apple)));
      assertEqual([again.recipeMultiplier, again.lastMultiplier.value].join('/'), '3/3');
      assertOk(UI.lastMultiplierHTML(again).includes('כמו בפעם הקודמת') && UI.lastMultiplierHTML(again).includes('data-mult="1"'));
      assertOk(UI.lastMultiplierHTML({ ...again, recipeMultiplier: 1 }).includes('data-mult="3"'), 'אפשר לחזור');
      assertEqual(UI.lastMultiplierHTML({ ...again, recipeMultiplier: 2 }), '');
      // מלית ×20 צריכה 100 ק״ג תפוחים, ויש 30
      const fillRun = a.opened[1].runId;
      await db.productionRuns.update(fillRun, { recipeMultiplier: 20 });
      await D.completeAllRunSteps(fillRun, {});
      const short = await db.productionRuns.get(Number(await A.startMaterialRun(fill)));
      assertEqual([Number(short.recipeMultiplier) || 1, short.lastMultiplier.value, (short.processPulls || []).length].join('/'), '1/20/1', 'אין מספיק ל-×20: נשאר ×1 ונמשך ל-×1');
      assertOk(UI.lastMultiplierHTML(short).includes('30'), 'הסיבה מוצגת');

      // 820: ההפעלה שואלת כמה מנות
      const until = async (fn, msg) => { for (let i = 0; i < 100; i += 1) { const v = await fn(); if (v) return v; await wait(30); } throw new Error(`לא קרה: ${msg}`); };
      const plan = await A.materialStartPlan(fill);
      assertEqual(`${plan.last}/${plan.baseKg}/${plan.pulls[0].baseKg}`, '20/15/5');
      assertEqual(UI.startPortionsNote(plan, 2).text, 'סה״כ 30 ק״ג לפי המתכון');
      assertEqual(`${UI.startPortionsNote(plan, 2).short.length}/${UI.startPortionsNote(plan, 20).short.length}/${UI.startPortionsNote(plan, 0).ok}/${UI.startPortionsNote(plan, 101).ok}`, '0/1/false/false');
      document.getElementById('modal-overlay')?.remove();
      const shell = document.createElement('div');
      shell.innerHTML = `<div id="modal-overlay" class="modal-overlay hidden"><div class="modal"><h2 id="modal-title"></h2><div id="modal-body"></div><div id="modal-footer"></div></div></div><main><button class="pm-start" data-flow-id="${apple}"></button></main>`;
      document.body.append(shell);
      const main = shell.querySelector('main');
      const $ = (sel) => shell.querySelector(sel);
      let opened = 0;
      try {
        UI.bindMaterialsWorkspace(main, () => { opened += 1; });
        const count = async () => (await db.productionRuns.toArray()).length;
        const before = await count();
        $('.pm-start').click();
        await until(() => $('#pm-ask-count'), 'החלון נפתח');
        assertEqual(`${$('#pm-ask-count').value}/${await count() - before}`, '3/0', 'הכמות הקודמת, ועוד לא נפתחה אצווה');
        $('.pm-ask [data-step="1"]').click();
        assertEqual($('#pm-ask-count').value, '4');
        $('#pm-ask-start').click(); $('#pm-ask-start').click();
        await until(() => opened === 1, 'התחיל');
        const four = await db.productionRuns.get(Number(main.dataset.runId));
        assertEqual(`${four.recipeMultiplier}/${four.lastMultiplier}/${await count() - before}`, '4/undefined/1', 'המספר שנבחר, ואצווה אחת');
        await until(() => !$('.pm-start').disabled, 'הכפתור חזר');
        $('.pm-start').click();
        await until(() => !$('#modal-overlay').classList.contains('hidden'), 'נפתח שוב');
        $('#pm-ask-skip').click();
        await until(() => opened === 2, 'דילוג');
        const skipped = await db.productionRuns.get(Number(main.dataset.runId));
        assertEqual(`${skipped.recipeMultiplier || 1}/${skipped.lastMultiplier.value}`, '1/3', 'עוד לא יודע: ×1 עם תזכורת');
      } finally {
        shell.remove();
      }
      // נבחר ×20 ויש פחות תפוחים: המספר נשאר, ולא נמשך כלום
      const wanted = await db.productionRuns.get(Number(await A.startMaterialRun(fill, { multiplier: 20 })));
      assertEqual(`${wanted.recipeMultiplier}/${(wanted.processPulls || []).length}`, '20/0');

      // אחרי סיום חומר: כפתור לתזרים המוצר
      const ready = (await mine()).find((r) => Number(r.flowId) === Number(dough));
      const box = document.createElement('div');
      document.body.appendChild(box);
      try {
        UI.showFinishedMaterial(ready.id);
        await S.renderMaterialFlowsScreen(box);
        assertEqual(box.querySelector('.pm-to-product')?.dataset.code, ready.processBatchCode);
        assertOk(box.querySelector('.day-materials-open'), 'הכפתור בראש מסך החומרים');
        await S.renderProductFlowsScreen(box);
        assertOk(box.querySelector('.day-materials-open'), 'הכפתור בראש מסך המוצרים');
      } finally { box.remove(); }
    } finally {
      for (const r of (await mine()).sort((x, y) => y.id - x.id)) await D.deleteProductionRun(r.id);
      for (const f of [apple, fill, dough, flowId]) { await db.flowSteps.where('flowId').equals(Number(f)).delete(); await db.flows.delete(Number(f)); }
      await db.recipeIngredients.where('recipeId').anyOf([r1, r2, r3]).delete();
      await db.recipes.bulkDelete([r1, r2, r3]);
      await db.products.delete(Number(pid));
      await db.categories.delete(Number(cat));
    }
  });

  await testAsync('ייצור אחרי סיום 815 — «לעדכן גם את החומרים?»: מוסיף, מחזיר, מכבד רישום ידני, ולא רושם פעמיים', async () => {
    const D = await import('../js/db.js?v=822');
    const PM = await import('../js/process-materials.js?v=822');
    const L = await import('../js/late-materials.js?v=822');
    const UI = await import('../js/screens/late-materials-ui.js?v=822');
    const I = await import('../js/inventory-db.js?v=822');
    const RM = await import('../js/ready-materials.js?v=822');
    const { db } = D;
    const KG = 'ק"ג';
    const overlay = document.createElement('div');
    overlay.id = 'modal-overlay';
    overlay.className = 'hidden';
    overlay.innerHTML = '<div class="modal"><h2 id="modal-title"></h2><div id="modal-body"></div><div id="modal-footer"></div></div>';
    document.body.appendChild(overlay);
    const until = async (fn, what) => { for (let i = 0; i < 100; i += 1) { if (await fn()) return; await wait(30); } throw new Error(`לא קרה: ${what}`); };
    const egg = await db.rawMaterials.add({ name: 'ביצה 815', unit: KG, unitPrice: 6, packageWeightGrams: 1000, active: true });
    await I.receiveInventoryLot({ rawMaterialId: egg, qty: 10, unit: KG, packagingBatchNumber: 'E815', expiresAt: '2031-01-01' });
    const recipeId = await db.recipes.add({ name: 'בצק 815', sortOrder: 1 });
    const catId = await db.categories.add({ name: 'קטגוריה 815', sortOrder: 1 });
    const pid = await db.products.add({ name: 'קראנץ 815', categoryId: catId, price: 10, active: true });
    await db.productRecipeComponents.add({ productId: pid, recipeId, weightGrams: 400, sortOrder: 0 });
    await db.productPortionComponents.add({ productId: pid, rawMaterialId: egg, weightGrams: 20, sortOrder: 1 });
    const flow = await PM.createProcessFlow({ name: 'בצק 815', recipeId });
    const src = await db.productionRuns.add({ date: '2026-12-28', processBatchCode: 'P-815', batchNumber: 'P-815', flowKind: 'process', flowId: flow, flowName: 'בצק 815', status: 'completed', outputKg: 20, expiresAt: '2030-01-01', processAllocations: [] });
    const run = await db.productionRuns.add({ date: '2026-12-28', batchNumber: '815', status: 'completed', startedAt: '2026-12-28T08:00:00', completedAt: '2026-12-28T10:00:00', runPortionLogs: [], processUseCopies: [] });
    const add = (quantity) => D.addProductionEntry({ date: '2026-12-28', productId: pid, quantity, runId: run, stepIndex: 0 });
    const state = async () => {
      const r = await db.productionRuns.get(run);
      const s = await db.productionRuns.get(src);
      const sum = (list) => Math.round(list.reduce((t, x) => t + x.kg, 0) * 1000) / 1000;
      return [sum(r.processUseCopies), sum(s.processAllocations), Math.round((await db.inventoryBalances.where('rawMaterialId').equals(egg).first()).qtyOnHand * 1000) / 1000].join('/');
    };
    const ask = async (before) => { UI.askLateMaterials(run, before); await until(() => !overlay.classList.contains('hidden'), 'השאלה'); };
    const answered = () => until(() => overlay.classList.contains('hidden'), 'השמירה');
    try {
      const comp = await (await import('../js/kitchen-db.js?v=822')).computeProductCompositionCostTotals(pid);
      assertEqual(comp.components.length, 2, 'הרכב הבדיקה נקרא');
      await add(20);
      await PM.assignProcessUse({ sourceRunId: src, productRunId: run, kg: 9 }); // בסיום נרשם ביד 9 ולא 8
      await RM.addReadyMaterial(run, { materialId: egg, amount: 0.4, byKg: true });
      assertEqual(await state(), '9/9/9.6');

      let before = await L.productionSnapshot(run);
      const late = await add(10);
      await ask(before);
      assertEqual(document.getElementById('modal-title').textContent, 'לעדכן גם את החומרים?');
      const save = document.getElementById('late-materials-save');
      save.click(); save.click();
      await answered();
      assertEqual(await state(), '13/13/9.4', 'רק ההפרש נוסף, פעם אחת, והרישום הידני נשמר');

      before = await L.productionSnapshot(run);
      await D.deleteProductionEntryFully(late);
      await ask(before);
      document.getElementById('late-materials-save').click();
      await answered();
      assertEqual(await state(), '9/9/9.6', 'מחיקה מחזירה לאצוות החומר ולמלאי');

      before = await L.productionSnapshot(run);
      await add(100);
      await ask(before);
      assertOk(document.getElementById('modal-body').textContent.includes('נשאר 11'), 'חוסר מוצג');
      document.querySelector('#modal-overlay .modal-cancel').click();
      await wait(50);
      assertEqual(await state(), '9/9/9.6', '«לא, רק הייצור» לא משנה חומרים');

      assertEqual(await L.lateMaterialsInfo(run, await L.productionSnapshot(run)), null, 'בלי שינוי אין שאלה');
      await db.productionRuns.update(run, { status: 'active' });
      assertEqual(await L.productionSnapshot(run), null, 'אצווה פתוחה: החומרים נקבעים בסיום');
    } finally {
      await D.deleteProductionRun(run);
      await D.deleteProductionRun(src);
      await db.productionEntries.where('productId').equals(pid).delete();
      for (const t of ['productRecipeComponents', 'productPortionComponents']) await db[t].where('productId').equals(pid).delete();
      await db.products.delete(pid);
      await db.categories.delete(catId);
      await db.flows.delete(Number(flow));
      await db.recipes.delete(recipeId);
      for (const t of ['activeLots', 'inventoryBalances', 'inventoryMovements']) await db[t].filter((x) => x.rawMaterialId === egg).delete();
      await db.rawMaterials.delete(egg);
      overlay.remove();
    }
  });

  await testAsync('סימולציה 814 — מחיקה מחזירה מלאי ומשיכות, משיכה לבד, ומספר מנה = מה שירד', async () => {
    const D = await import('../js/db.js?v=822');
    const PM = await import('../js/process-materials.js?v=822');
    const ST = await import('../js/process-stock.js?v=822');
    const I = await import('../js/inventory-db.js?v=822');
    const A = await import('../js/auto-lots.js?v=822');
    const RM = await import('../js/ready-materials.js?v=822');
    const S = await import('../js/screens/process.js?v=822');
    const { db } = D;
    const KG = 'ק"ג';
    const overlay = document.createElement('div');
    overlay.id = 'modal-overlay';
    overlay.innerHTML = '<div class="modal"><h2 id="modal-title"></h2><div id="modal-body"></div><div id="modal-footer"></div></div>';
    document.body.appendChild(overlay);
    const until = async (fn, what) => { for (let i = 0; i < 100; i += 1) { if (await fn()) return; await wait(30); } throw new Error(`לא קרה: ${what}`); };
    const raw = await db.rawMaterials.add({ name: 'תפוח 814', unit: KG, unitPrice: 6, packageWeightGrams: 1000, active: true });
    await I.receiveInventoryLot({ rawMaterialId: raw, qty: 30, unit: KG, packagingBatchNumber: 'A1', expiresAt: '2030-01-01' });
    await I.receiveInventoryLot({ rawMaterialId: raw, qty: 70, unit: KG, packagingBatchNumber: 'A2', expiresAt: '2031-01-01' });
    const r1 = await db.recipes.add({ name: 'מבושל 814', sortOrder: 1 });
    await db.recipeIngredients.add({ recipeId: r1, name: 'תפוח 814', quantity: 10, unit: KG, rawMaterialId: raw, sortOrder: 0 });
    const r2 = await db.recipes.add({ name: 'מלית 814', sortOrder: 1 });
    await db.recipeIngredients.add({ recipeId: r2, name: 'מבושל 814', quantity: 5, unit: KG, sortOrder: 0 });
    await db.recipeIngredients.add({ recipeId: r2, name: 'חסר 814', quantity: 1, unit: KG, sortOrder: 1 });
    const none = await db.rawMaterials.add({ name: 'חסר 814', unit: KG, unitPrice: 6, packageWeightGrams: 1000, active: true });
    const src = await PM.createProcessFlow({ name: 'מבושל 814', recipeId: r1 });
    const fill = await PM.createProcessFlow({ name: 'מלית 814', recipeId: r2 });
    for (const f of [src, fill]) await PM.addProcessStep(f, { name: 'הכנה' });
    await PM.setProcessMaterialPull(fill, (await db.flows.get(fill)).materials.find((m) => m.name === 'מבושל 814').id, src);
    const get = (id) => db.productionRuns.get(id);
    const left = async (id) => PM.processRemainingKg(await get(id));
    const stock = async () => (await db.inventoryBalances.where('rawMaterialId').equals(raw).first()).qtyOnHand;
    const made = [];
    const finish = async (id, check) => {
      await S.openFinishBatchForRun(id, () => {});
      check?.(document.getElementById('modal-body'));
      document.getElementById('run-finish-confirm').click();
      await until(async () => (await get(id)).status === 'completed' && (await get(id)).outputKg > 0, 'הסיום');
      await wait(150);
    };
    try {
      const a = Number(await A.startMaterialRun(src)); made.push(a);
      const early = Number(await A.startMaterialRun(fill)); made.push(early); // נפתחו יחד: עוד אין מה למשוך
      assertEqual((await get(early)).processPulls.length, 0);
      // המנה שנרשמה בפתיחה אזלה עד הסיום
      const lot = (await db.activeLots.where('rawMaterialId').equals(raw).toArray()).find((l) => l.packagingBatchNumber === 'A1');
      await db.activeLots.update(lot.id, { qtyOnHand: 0, status: 'closed' });
      await db.inventoryBalances.where('rawMaterialId').equals(raw).modify({ qtyOnHand: 70 });
      await finish(a);
      const codes = (r) => [r.materialLots.flatMap((g) => g.lots.map((l) => l.code)).join(), r.stockIssue.lines[0].lots.map((l) => l.code).join()].join('/');
      assertEqual(codes(await get(a)), 'A2/A2', 'מספר המנה שנרשם הוא מה שירד');

      await finish(early, (body) => {
        assertOk(body.querySelector('#run-finish-pull')?.checked, 'מוצע לקחת מהאצווה המוכנה');
        assertOk(body.textContent.includes('לא במלאי, ולכן לא יורד: חסר 814'), 'חומר שלא במלאי מוזכר');
      });
      assertEqual([await left(a), (await get(early)).processPulls.length].join('/'), '5/1', 'נמשכו 5 בסיום');
      const late = Number(await A.startMaterialRun(fill)); made.push(late);
      assertEqual([await left(a), (await get(late)).processPulls.length].join('/'), '0/1', 'יש מספיק: נמשך כבר בפתיחה');
      await D.deleteProductionRun(late); made.pop();
      assertEqual(await left(a), 5, 'מחיקת הצרכן מחזירה לאצוות המקור');
      const cancel = Number(await A.startMaterialRun(fill)); made.push(cancel);
      await PM.removeProcessPull(cancel, (await get(cancel)).processPulls[0].id);
      await finish(cancel, (body) => { body.querySelector('#run-finish-pull').checked = false; });
      assertEqual(await left(a), 5, 'הורידו את הסימון: לא נמשך');

      const before = await stock();
      const pr = await db.productionRuns.add({ date: '2026-12-28', batchNumber: '814', status: 'active', startedAt: '2026-12-28T08:00:00', flowId: null, runPortionLogs: [] });
      await RM.addReadyMaterial(pr, { materialId: raw, amount: 3, byKg: true });
      const issued = (await get(pr)).runPortionLogs[0];
      await db.productionRuns.update(pr, { runPortionLogs: [] });
      await db.runStepStates.add({ runId: pr, stepIndex: 0, stepName: 'x', status: 'active', portionBatches: [issued] });
      await RM.addReadyMaterial(pr, { materialId: raw, amount: 2, byKg: true });
      assertEqual(await stock(), before - 5);
      assertEqual([await ST.returnRunPortionStock(pr), await ST.returnRunPortionStock(pr), await stock()].join('/'), `2/0/${before}`, 'מוחזר פעם אחת, גם משלבים');
      await RM.addReadyMaterial(pr, { materialId: raw, amount: 4, byKg: true });
      await D.deleteProductionRun(pr);
      assertEqual(await stock(), before, 'מחיקת תזרים מוצר מחזירה למלאי');
    } finally {
      for (const id of made.reverse()) await D.deleteProductionRun(id);
      for (const f of [src, fill]) { await db.flowSteps.where('flowId').equals(Number(f)).delete(); await db.flows.delete(Number(f)); }
      await db.recipeIngredients.where('recipeId').anyOf([r1, r2]).delete();
      await db.recipes.bulkDelete([r1, r2]);
      for (const t of ['activeLots', 'inventoryBalances', 'inventoryMovements']) await db[t].filter((x) => x.rawMaterialId === raw).delete();
      await db.rawMaterials.bulkDelete([raw, none]);
      overlay.remove();
    }
  });

  await testAsync('תזרים מוצר 812 — שיוך בלי כמות, «לפי המוצרים» בסיום, וחומר בלי מתכון שיורד מהמלאי', async () => {
    const D = await import('../js/db.js?v=822');
    const PM = await import('../js/process-materials.js?v=822');
    const I = await import('../js/inventory-db.js?v=822');
    const PL = await import('../js/planned-materials.js?v=822');
    const F = await import('../js/finish-materials.js?v=822');
    const S = await import('../js/screens/process.js?v=822');
    const T = await import('../js/trace-chain.js?v=822');
    const { db } = D;
    const KG = 'ק"ג';
    const overlay = document.createElement('div');
    overlay.id = 'modal-overlay';
    overlay.innerHTML = '<div class="modal"><h2 id="modal-title"></h2><div id="modal-body"></div><div id="modal-footer"></div></div>';
    document.body.appendChild(overlay);
    const until = async (fn, what) => { for (let i = 0; i < 100; i += 1) { if (await fn()) return; await wait(30); } throw new Error(`לא קרה: ${what}`); };
    const egg = await db.rawMaterials.add({ name: 'ביצה 812', unit: KG, unitPrice: 4, packageWeightGrams: 1000, active: true, isPortion: true });
    await I.receiveInventoryLot({ rawMaterialId: egg, qty: 1, unit: KG, packagingBatchNumber: 'E1', expiresAt: '2030-01-01' });
    await I.receiveInventoryLot({ rawMaterialId: egg, qty: 9, unit: KG, packagingBatchNumber: 'E2', expiresAt: '2031-01-01' });
    const recipeId = await db.recipes.add({ name: 'בצק 812', sortOrder: 1 });
    const cat = await addCategory('עוגה 812', null, null);
    const pid = await addProduct({ categoryId: cat, name: 'קראנץ 812', unitPrice: 20, priceUnit: 'unit' });
    await db.productRecipeComponents.add({ productId: pid, recipeId, weightGrams: 400, sortOrder: 0 });
    await db.productPortionComponents.add({ productId: pid, rawMaterialId: egg, weightGrams: 50, sortOrder: 1 });
    const flowId = await db.flows.add({ name: 'קראנץ 812', categoryId: cat, sortOrder: 1 });
    await db.flowSteps.add({ flowId, name: 'הכנה', sortOrder: 1 });
    const dough = await PM.createProcessFlow({ name: 'בצק 812', recipeId, linkedProductFlowIds: [flowId] });
    await PM.addProcessStep(dough, { name: 'לישה' });
    const src = [];
    for (const [kg, exp] of [[30, '2031-05-01'], [10, '2031-01-01']]) src.push(Number(await PM.startProcessRun({ flowId: dough, opening: true, outputKg: kg, expiresAt: exp })));
    const runId = Number(await D.startProductionRun({ categoryId: cat, flowId }));
    const run = () => db.productionRuns.get(runId);
    const code = async (id) => (await db.productionRuns.get(id)).processBatchCode;
    const left = async (id) => { const r = await db.productionRuns.get(id); return r.outputKg - (r.processAllocations || []).reduce((s, a) => s + a.kg, 0); };
    try {
      const [sug] = await PL.suggestedMaterials(flowId);
      assertEqual(sug.batches[0].code, await code(src[1]), 'התוקף הישן ראשון');
      const items = await Promise.all(src.map(async (id) => ({ code: await code(id), flowName: 'בצק 812' })));
      await PL.planMaterials(runId, items);
      await PL.planMaterials(runId, items);
      assertEqual((await run()).plannedMaterials.length, 2, 'לחיצה כפולה לא מכפילה');
      assertEqual([await left(src[0]), await left(src[1])].join('/'), '30/10', 'בלי כמות עד הסיום');
      const graph = T.buildTraceGraph ? T.buildTraceGraph({ runs: await db.productionRuns.toArray() }) : null;
      if (graph) assertOk(graph.nodes.get(src[1]).out.some((e) => e.to === runId), 'כבר בעקיבות');

      await D.addProductionEntry({ date: (await run()).date, productId: pid, quantity: 40, runId, stepIndex: 0 });
      await S.openFinishBatchForRun(runId, () => {});
      const body = document.getElementById('modal-body');
      assertEqual(body.querySelector('.fm-row input:checked').value, 'calc', 'ברירת מחדל: לפי המוצרים');
      assertOk(body.querySelector('.fm-note').textContent.includes('16 ק״ג') && body.querySelector('.fm-note').textContent.includes('יישאר 24 ק״ג'), body.querySelector('.fm-note').textContent);
      assertEqual(body.querySelector('.fm-ready-kg').value, '2', 'ביצה: 40 × 50 גרם');
      assertOk(body.querySelector('.fm-ready').textContent.includes('E1 + E2'), 'מנה ישנה ואז חדשה');
      const btn = document.getElementById('run-finish-confirm');
      btn.click(); btn.click();
      await until(async () => (await run()).status === 'completed', 'האצווה נסגרה');
      const done = await run();
      assertEqual([await left(src[1]), await left(src[0]), done.plannedMaterials.length, done.processUseCopies.length].join('/'), '0/24/0/2', 'הישנה נגמרה, ומהשנייה 6');
      const logs = done.runPortionLogs;
      assertEqual([logs.length, logs[0].weight, logs[0].inventoryIssued, logs[0].ingredientBatches.map((b) => b.packagingBatchNumber).join('+')].join('/'), '1/2/true/E1+E2');
      assertEqual((await db.inventoryBalances.where('rawMaterialId').equals(egg).first()).qtyOnHand, 8, 'ירד מהמלאי פעם אחת');
      const again = await F.finishMaterialsInfo(runId);
      assertEqual(`${again.materials.length}/${again.ready.length}`, '0/0', 'מה שנרשם לא מוצע שוב');

      // «הכל» ו«ידני», וחריגה שלא רושמת כלום
      const second = Number(await D.startProductionRun({ categoryId: cat, flowId }));
      await PL.planMaterials(second, [items[0]]);
      const info = await F.finishMaterialsInfo(second);
      assertEqual(info.materials[0].calc.why, 'לא נרשם ייצור');
      const key = info.materials[0].key;
      let err = '';
      try { await F.applyFinishMaterials(info, new Map([[key, { mode: 'manual', kg: 25 }]])); } catch (e) { err = e.message; }
      assertOk(err.includes('24') && (await db.productionRuns.get(second)).plannedMaterials.length === 1, 'יותר ממה שיש: שום דבר לא נרשם');
      await F.applyFinishMaterials(info, new Map([[key, { mode: 'all' }]]));
      await F.applyFinishMaterials(info, new Map([[key, { mode: 'all' }]]));
      assertEqual([await left(src[0]), (await db.productionRuns.get(second)).processUseCopies.length].join('/'), '0/1', 'הכל נגמר, פעם אחת');
      await D.deleteProductionRun(second);
      assertEqual(await left(src[0]), 24, 'מחיקת האצווה מחזירה');
    } finally {
      await D.deleteProductionRun(runId);
      for (const id of src) await D.deleteProductionRun(id);
      await db.flowSteps.where('flowId').anyOf([flowId, dough]).delete();
      await db.flows.bulkDelete([flowId, dough]);
      await db.productRecipeComponents.where('productId').equals(pid).delete();
      await db.productPortionComponents.where('productId').equals(pid).delete();
      await db.products.delete(pid);
      await db.categories.delete(cat);
      await db.recipes.delete(recipeId);
      for (const t of ['activeLots', 'inventoryBalances', 'inventoryMovements']) await db[t].filter((x) => x.rawMaterialId === egg).delete();
      await db.rawMaterials.delete(egg);
      overlay.remove();
    }
  });

  await testAsync('חומרים בתהליך 709 — שורות, «חסר תוקף», וסיום אחד ששומר משקל, תוקף ומלאי', async () => {
    const S = await import('../js/screens/process.js?v=822');
    const dbm = await import('../js/db.js?v=822');
    const PM = await import('../js/process-materials.js?v=822');
    const I = await import('../js/inventory-db.js?v=822');
    const UI = await import('../js/screens/process-materials-ui.js?v=822');
    const { db } = dbm;
    const main = document.createElement('div');
    main.id = 'main-content';
    document.body.appendChild(main);
    const overlay = document.createElement('div');
    overlay.id = 'modal-overlay';
    overlay.innerHTML = '<div><h2 id="modal-title"></h2><div id="modal-body"></div><div id="modal-footer"></div></div>';
    document.body.appendChild(overlay);
    const q = (sel) => main.querySelector(sel);
    const until = async (fn, what) => {
      for (let i = 0; i < 100; i += 1) {
        if (await fn()) return;
        await new Promise((r) => { setTimeout(r, 50); });
      }
      throw new Error(`לא קרה: ${what}`);
    };
    const realConfirm = window.confirm;
    window.confirm = () => true;
    const rawId = await db.rawMaterials.add({ name: 'קמח 709', unit: 'ק"ג', unitPrice: 4, packageWeightGrams: 1000, active: true });
    await I.receiveInventoryLot({ rawMaterialId: rawId, qty: 200, unit: 'ק"ג', packagingBatchNumber: 'L709', expiresAt: '2030-01-01' });
    const recipeId = await db.recipes.add({ name: 'בצק 709', sortOrder: 1 });
    await db.recipeIngredients.add({ recipeId, name: 'קמח 709', quantity: 50, unit: 'ק"ג', rawMaterialId: rawId, sortOrder: 0 });
    const flowId = await PM.createProcessFlow({ name: 'בצק 709', recipeId, shelfLifeDays: 3 });
    await PM.addProcessStep(flowId, { name: 'לישה' });
    const started = await PM.startProcessRun({ flowId });
    const runId = Number(started?.id || started);
    await db.productionRuns.update(runId, { expiresAt: null });
    const run = () => db.productionRuns.get(runId);
    const stock = async () => (await db.inventoryBalances.where('rawMaterialId').equals(rawId).first()).qtyOnHand;
    const row = () => q(`tr[data-run-id="${runId}"]`);
    try {
      UI.setMaterialMode('materials');
      main.dataset.screen = 'materials';
      main.dataset.view = 'list';
      await S.renderProcess(main);
      assertOk(row().textContent.includes((await run()).processBatchCode) && row().textContent.includes('50 ק״ג'), 'מספר אצווה וכמות מתוכננת');
      row().click();
      await until(() => q('.pm-station'), 'מסך האצווה');
      assertOk([...main.querySelectorAll('.run-sec')].every((d) => !d.open), 'הכול סגור בכניסה');
      assertOk(q('.run-num.is-warn').textContent.includes('חסר'), 'תוקף חסר מודגש');

      q('#run-finish-batch').click();
      const field = (id) => document.getElementById(id);
      await until(() => field('run-finish-stock'), 'חלון הסיום עם המלאי');
      assertEqual(field('run-finish-kg').value, '50', 'המשקל מהמתכון מוכן מראש');
      assertOk(field('run-finish-expires').value > (await run()).date, 'התוקף מהתזרים מוכן מראש');
      field('run-finish-kg').value = '48';
      const ok = field('run-finish-confirm');
      ok.click();
      ok.click();
      await until(async () => (await run()).stockIssue?.lines?.length, 'המלאי ירד');
      const done = await run();
      assertEqual([done.status, done.outputKg, !!done.expiresAt].join('|'), 'completed|48|true');
      assertEqual(await stock(), 150, 'ירד פעם אחת, גם בלחיצה כפולה');

      await until(() => q('.pm-active-head') && row(), 'אחרי סיום נפתחת רשימת החומרים הפעילים');
      assertOk(q('.pm-active-head').textContent.includes('סה״כ 48 ק״ג'), 'סה״כ לחומר');
      for (const text of ['הסתיים עכשיו', '48 ק״ג', 'עוד לא נכנס למוצר', 'בתוקף עד']) assertOk(row().textContent.includes(text), text);
      await db.productionRuns.update(runId, { processAllocations: [{ id: 'a10', kg: 40 }] });
      await S.renderProcess(main);
      assertOk(row().textContent.includes('נשאר 8 מתוך 48 ק״ג') && q('.pm-active-head').textContent.includes('סה״כ 8 ק״ג'), 'נלקח חלק');
      await db.productionRuns.update(runId, { processAllocations: [{ id: 'a10', kg: 48 }] });
      await S.renderProcess(main);
      assertOk(!row(), 'אצווה שנגמרה יורדת מהרשימה');
      await db.productionRuns.update(runId, { processAllocations: [] });
      await S.renderProcess(main);
      await db.productionRuns.update(runId, { expiresAt: null });
      await S.renderProcess(main);
      assertOk(row().textContent.includes('חסר תוקף'));
      q('[data-pm-screen="history"]').click();
      await until(() => q('#pm-history-flow') && row(), 'היסטוריה');
      assertOk(row().textContent.includes('לא נלקח'));
    } finally {
      window.confirm = realConfirm;
      sessionStorage.removeItem('yitzur-pm-screen');
      await dbm.deleteProductionRun(runId);
      await db.flowSteps.where('flowId').equals(flowId).delete();
      await db.flows.delete(flowId);
      await db.recipeIngredients.where('recipeId').equals(recipeId).delete();
      await db.recipes.delete(recipeId);
      for (const t of ['activeLots', 'inventoryBalances', 'inventoryMovements']) await db[t].filter((x) => x.rawMaterialId === rawId).delete();
      await db.rawMaterials.delete(rawId);
      main.remove();
      overlay.remove();
    }
  });

  await testAsync('מחיקת תזרים 736 — השיוכים עוברים לתזרים שמכסה את המוצרים, והאצוות נשארות', async () => {
    const D = await import('../js/db.js?v=822');
    const PM = await import('../js/process-materials.js?v=822');
    const { db } = D;
    const num = (x) => Number(x?.id || x);
    const throws = async (fn) => { try { await fn(); return ''; } catch (err) { return err.message; } };
    const gid = await D.addCategoryGroup('קבוצה 736');
    const small = await addCategory('עוגה 736', null, gid);
    const big = await addCategory('עוגה 736 גדול', null, gid);
    const other = await addCategory('מאפה 736', null, gid);
    const pSmall = await addProduct({ categoryId: small, name: 'שוקולד 736', unitPrice: 16, priceUnit: 'unit' });
    const pBig = await addProduct({ categoryId: big, name: 'שוקולד גדול 736', unitPrice: 18.5, priceUnit: 'kg' });
    const pOther = await addProduct({ categoryId: other, name: 'בורקס 736', unitPrice: 5, priceUnit: 'unit' });
    const keep = num(await D.createFlow({ categoryId: small, name: 'עוגה 736' }));
    const gone = num(await D.createFlow({ categoryGroupId: gid, name: 'עוגה קטן גדול 736' }));
    for (const flowId of [keep, gone]) await db.flowSteps.add({ flowId, name: 'הכנה', sortOrder: 1 });
    await D.setProductFlowLinks(pSmall, [keep, gone]);
    await D.setProductFlowLinks(pBig, [gone]);
    await D.setProductFlowLinks(pOther, [gone]);
    const dough = num(await PM.createProcessFlow({ name: 'בצק 736', linkedProductFlowIds: [keep, gone] }));
    const date = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    const runId = num(await D.startProductionRun({ date, batchNumber: 'T736', categoryId: small, categoryGroupId: gid, flowId: gone }));
    await D.addProductionEntry({ date, productId: pBig, quantity: 89.1, runId, stepIndex: 0 });
    try {
      assertOk((await throws(() => D.deleteFlow(gone))).includes('האחרון'), 'מוצר שאף תזרים אחר לא מכסה — המחיקה חסומה');
      await D.setProductFlowLinks(pOther, []);
      assertOk((await throws(() => D.deleteFlow(gone))).includes('פתוחה'), 'אצווה פתוחה — המחיקה חסומה');
      assertOk(await db.flows.get(gone), 'שום דבר לא נמחק');
      await D.completeAllRunSteps(runId);
      const plan = await D.flowDeletePlan(gone);
      assertEqual([plan.moveTo.id, plan.movingCount, plan.runsCount].join('|'), `${keep}|1|1`);
      await D.deleteFlow(gone);
      assertOk(!(await db.flows.get(gone)), 'התזרים נמחק');
      for (const pid of [pSmall, pBig]) {
        assertEqual((await D.getProductFlowLinkRows(pid)).map((row) => row.flowId).join(), String(keep), 'שיוך אחד, לתזרים שנשאר');
      }
      assertEqual((await db.flows.get(dough)).linkedProductFlowIds.join(), String(keep), 'תזרים החומרים מקושר רק לתזרים שנשאר');
      const run = await D.getProductionRun(runId);
      const entries = await db.productionEntries.where('runId').equals(runId).toArray();
      assertEqual([run.status, run.flowName, entries.map((e) => e.quantity).join()].join('|'), 'completed|עוגה קטן גדול 736|89.1');
    } finally {
      await D.deleteProductionRun(runId);
      for (const pid of [pSmall, pBig, pOther]) { await D.setProductFlowLinks(pid, []); await db.products.delete(pid); }
      for (const fid of [keep, gone, dough]) { await db.flowSteps.where('flowId').equals(fid).delete(); await db.flows.delete(fid); }
      for (const cid of [small, big, other]) await db.categories.delete(cid);
      await db.categoryGroups.delete(gid);
    }
  });

  await testAsync('הגדרת תזרימים 710 — בלי שלב «תיעוד ייצור», והרישומים באצוות ישנות וחדשות נשמרים', async () => {
    const D = await import('../js/db.js?v=822');
    const PROD = 'תיעוד ייצור';
    const gid = await D.addCategoryGroup('קבוצה 710');
    const cid = await addCategory('קטגוריה 710', null, gid);
    const pid = await addProduct({ categoryId: cid, name: 'מוצר 710', unitPrice: 10, priceUnit: 'unit' });
    const date = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    const fid = await D.createFlow({ categoryId: cid, name: 'תזרים 710', withDefaults: false });
    const raw = () => db.flowSteps.where('flowId').equals(fid).toArray();
    const names = async (id) => (await D.getProductionRun(id)).steps.filter((s) => s.stepName !== PROD).map((s) => `${s.stepName}=${s.status}`).join('|');
    let newRun; let oldRun;
    try {
      assertEqual((await raw()).length, 0, 'תזרים חדש נולד בלי השלב');
      const first = await D.addFlowStepToFlow(fid, 'לישה');
      // תזרים קיים: השלב הישן עדיין שמור במסד
      await db.flowSteps.add({ flowId: fid, name: PROD, sortOrder: 2, tracksProduction: true });
      await D.addFlowStepToFlow(fid, 'אפייה');
      await D.addFlowStepToFlow(fid, 'אריזה');
      assertEqual((await D.getFlowStepsForFlow(fid)).map((s) => s.name).join(), 'לישה,אפייה,אריזה');
      assertEqual((await D.getAllFlowsOverview()).find((f) => f.id === fid).stepCount, 3, 'לא נספר');
      let blocked = '';
      await D.addFlowStepToFlow(fid, PROD).catch((e) => { blocked = e.message; });
      assertOk(blocked.includes('אין צורך'), 'לא מוסיפים אותו שוב');

      // אצווה חדשה: רושמים ייצור, ומסיימים רק לפי שלבי העבודה
      newRun = await D.startProductionRun({ categoryId: cid, flowId: fid, scopeMode: 'category', batchNumber: 'T-710' });
      let run = await D.getProductionRun(newRun);
      const at = run.steps.findIndex((s) => s.tracksProduction);
      await D.addRunStepProductionEntry(newRun, at, { date, productId: pid, quantity: 40 });
      await D.completeRunStep(newRun, 0);
      await D.completeRunStep(newRun, 1);
      assertEqual(await names(newRun), 'לישה=completed|אפייה=completed|אריזה=active');
      assertEqual((await D.getProductionRun(newRun)).status, 'active', 'לא נסגרה לפני השלב האחרון');
      await D.completeRunStep(newRun, 2);
      run = await D.getProductionRun(newRun);
      assertEqual(`${run.status}|${(await D.getRunProductionEntries(newRun)).map((e) => e.quantity).join()}`, 'completed|40');

      // אצווה פתוחה מלפני השינוי: השלב באמצע, עם רישום
      oldRun = await db.productionRuns.add({ date, status: 'active', currentStepIndex: 0, batchNumber: 'T-710-ישנה', flowId: fid, categoryId: cid, startedAt: `${date}T00:00:00` });
      const old = [['לישה', 'active'], [PROD, 'pending'], ['אפייה', 'pending'], ['אריזה', 'pending']];
      for (const [stepIndex, [stepName, status]] of old.entries()) {
        await db.runStepStates.add({ runId: oldRun, stepIndex, stepName, status, tracksProduction: stepName === PROD, productionEntryIds: [] });
      }
      await D.addRunStepProductionEntry(oldRun, 1, { date, productId: pid, quantity: 7 });
      await D.completeRunStep(oldRun, 0);
      assertEqual(await names(oldRun), 'לישה=completed|אפייה=active|אריזה=pending', 'מדלגים על השלב הפנימי');

      // שינוי ההגדרות בזמן שאצווה פתוחה: שמות השלבים שלה לא מתחלפים
      await D.deleteFlowStep(first);
      await D.addFlowStepToFlow(fid, 'קישוט');
      await D.syncProductionRunWithFlow(oldRun);
      assertEqual(await names(oldRun), 'לישה=completed|אפייה=active|אריזה=pending', 'האצווה שומרת את השלבים שלה');
      const pack = (await D.getFlowStepsForFlow(fid)).find((s) => s.name === 'אריזה');
      assertEqual(D.matchRunStepsToTemplate(
        [{ stepIndex: 0, stepName: 'א' }, { stepIndex: 1, stepName: 'ב' }], [{ name: 'א' }, { name: 'ב חדש' }],
      ).map(([s, t]) => `${s.stepName}>${t.name}`).join(), 'א>א,ב>ב חדש', 'שינוי שם כן עובר');
      await D.updateFlowStep(pack.id, { tracksPortions: true });
      await D.syncProductionRunWithFlow(oldRun);
      assertEqual((await D.getProductionRun(oldRun)).steps.find((s) => s.stepName === 'אריזה').tracksPortions, true);
      await D.completeRunStep(oldRun, 2);
      await D.completeRunStep(oldRun, 3);
      run = await D.getProductionRun(oldRun);
      assertEqual(`${run.status}|${(await D.getRunProductionEntries(oldRun)).map((e) => e.quantity).join()}`, 'completed|7');
    } finally {
      if (newRun) await D.deleteProductionRun(newRun);
      if (oldRun) await D.deleteProductionRun(oldRun);
      await db.flowSteps.where('flowId').equals(fid).delete();
      await db.flows.delete(fid);
      await db.products.delete(pid);
    }
  });

  await testAsync('הגדרת תזרימים 710 — רשימה, מסך עריכה: הוספה, מחיקה והחזרה של שלב, סימון מוצר', async () => {
    const until = async (fn, msg) => { for (let i = 0; i < 100; i += 1) { const v = await fn(); if (v) return v; await wait(40); } throw new Error(`לא קרה: ${msg}`); };
    const D = await import('../js/db.js?v=822');
    const S = await import('../js/screens/process.js?v=822');
    const main = document.createElement('main');
    document.body.appendChild(main);
    const overlay = document.createElement('div');
    if (!document.getElementById('modal-overlay')) {
      overlay.innerHTML = '<div id="modal-overlay" class="hidden"><div class="modal"><h3 id="modal-title"></h3><div id="modal-body"></div><div id="modal-footer"></div></div></div>';
      document.body.appendChild(overlay);
    }
    const savedMode = sessionStorage.getItem('yitzurProcessListMode');
    sessionStorage.setItem('yitzurProcessListMode', 'build');
    const gid = await D.addCategoryGroup('קבוצה 710ב');
    const cid = await addCategory('קטגוריה 710ב', null, gid);
    const pid = await addProduct({ categoryId: cid, name: 'מוצר 710ב', unitPrice: 10, priceUnit: 'unit' });
    const fid = await D.createFlow({ categoryId: cid, name: 'תזרים 710ב', withDefaults: false });
    for (const name of ['א', 'ב', 'ג']) await D.addFlowStepToFlow(fid, name);
    const q = (sel) => main.querySelector(sel);
    const shown = () => [...main.querySelectorAll('.fs-step-open > span')].map((el) => el.textContent).join('');
    const saved = async () => (await D.getFlowStepsForFlow(fid)).map((s) => s.name).join('');
    try {
      await S.renderProductFlowsScreen(main);
      assertOk(q(`[data-setup-flow="${fid}"]`).textContent.includes('3 שלבים'), 'שורה עם מספר השלבים');
      q(`[data-setup-flow="${fid}"]`).click();
      await until(() => shown() === 'אבג', 'לחיצה אחת — ישר לעריכה');
      q('#fs-new-step').value = 'ד';
      q('#fs-add-step').click();
      q('#fs-add-step').click();
      await until(() => shown() === 'אבגד', 'שלב נוסף');
      assertEqual(await saved(), 'אבגד', 'לחיצה כפולה — שלב אחד');
      main.querySelectorAll('.fs-step-open')[1].click();
      document.getElementById('fs-step-delete').click();
      await until(() => shown() === 'אגד', 'נמחק');
      q('#fs-undo').click();
      await until(() => shown() === 'אבגד', 'חזר למקומו');
      assertEqual(await saved(), 'אבגד');
      const linked = async () => (await D.getLinkedProductsForFlow(fid)).some((r) => Number(r.product.id) === Number(pid));
      const before = await linked();
      q(`.fs-product[value="${pid}"]`).click();
      await until(async () => (await linked()) !== before, 'סימון מוצר נשמר לבד');
      q('[data-setup-back]').click();
      await until(() => q('[data-setup-search]'), 'חזרה לרשימה');
      q('[data-setup-search]').value = 'אין כזה';
      q('[data-setup-search]').dispatchEvent(new Event('input'));
      assertOk(q(`[data-setup-flow="${fid}"]`).classList.contains('hidden') && !q('[data-setup-none]').classList.contains('hidden'), 'חיפוש');
    } finally {
      if (savedMode) sessionStorage.setItem('yitzurProcessListMode', savedMode); else sessionStorage.removeItem('yitzurProcessListMode');
      await db.flowSteps.where('flowId').equals(fid).delete();
      await db.flows.delete(fid);
      await db.products.delete(pid);
      main.remove();
      overlay.remove();
    }
  });

  await testAsync('דוחות וכספים 711 — רווח רק ממוצרים עם עלות, אותו מספר בכל המסכים', async () => {
    const D = await import('../js/db.js?v=822');
    const R = await import('../js/screens/reports.js?v=822');
    const F = await import('../js/screens/finance.js?v=822');
    const H = await import('../js/screens/home.js?v=822');
    const { loadMonthlyProfitability } = await import('../js/finance-profit.js?v=822');
    const until = async (fn, msg) => { for (let i = 0; i < 150; i += 1) { const v = await fn(); if (v) return v; await wait(40); } throw new Error(`לא קרה: ${msg}`); };
    const main = document.createElement('main');
    document.body.appendChild(main);
    const gid = await D.addCategoryGroup('קבוצה 711');
    const cid = await addCategory('קטגוריה 711', null, gid);
    const full = await addProduct({ categoryId: cid, name: 'עם עלות 711', unitPrice: 20, priceUnit: 'unit', rawMaterialsCost: 5 });
    const none = await addProduct({ categoryId: cid, name: 'בלי עלות 711', unitPrice: 30, priceUnit: 'unit', packagingCost: 2 });
    const month = '2019-03';
    const ids = [];
    for (const [productId, quantity] of [[full, 100], [none, 10]]) ids.push(await db.productionEntries.add({ date: `${month}-05`, productId, quantity, createdAt: `${month}-05T08:00:00` }));
    try {
      const made = { [full]: 100, [none]: 10 };
      const home = H.computeHomeProfit(await db.products.bulkGet([full, none]), made);
      assertEqual(`${home.profit}/${home.uncounted}/${home.missing.length}`, '1500/300/1', 'בית: אריזה לבדה אינה עלות');
      const row = (await loadMonthlyProfitability()).find((r) => r.month === month);
      assertEqual(`${row.theoreticalProfit}/${row.uncountedValue}/${row.theoreticalMarginPct}`, '1500/300/75', 'כספים');
      const html = F.renderFinanceMonthHTML(row);
      assertOk(html.includes('לפי האפליקציה') && html.includes('1,500') && html.includes('חסר'), 'טבלת החודש');

      main.dataset.ovPeriod = 'range';
      main.dataset.ovFrom = `${month}-01`;
      main.dataset.ovTo = `${month}-31`;
      await R.renderReports(main);
      const nums = await until(() => main.querySelector('.rov-nums'), 'ארבעת המספרים');
      assertEqual([...nums.querySelectorAll('strong')].map((e) => e.textContent.replace(/[^\d.]/g, '')).join('/'), '2300/500/1500/75', 'דוחות');
      assertOk(main.querySelector('[data-ov-fix]').textContent.includes('300'), 'השורה הצהובה');
      assertEqual(main.querySelectorAll('#report-type option').length, 26, 'כל הדוחות המפורטים נשארו');
      const pick = main.querySelector('#report-type');
      pick.value = 'pnl-monthly';
      pick.dispatchEvent(new Event('change'));
      await until(() => main.querySelector('#report-type')?.value === 'pnl-monthly' && main.querySelector('#rov-root'), 'החלפת דוח');
    } finally {
      await db.productionEntries.bulkDelete(ids);
      await db.products.bulkDelete([full, none]);
      main.remove();
    }
  });

  await testAsync('מנהל ו-HACCP 712 — «דורש טיפול», מסכים פנימיים, ורישום מדידה שלא נשמר פעמיים', async () => {
    const { buildManagerAttention } = await import('../js/manager-attention.js?v=822');
    const HD = await import('../js/haccp-db.js?v=822');
    const D = await import('../js/db.js?v=822');
    const M = await import('../js/screens/manager.js?v=822');
    const H = await import('../js/screens/haccp.js?v=822');
    const until = async (fn, msg) => { for (let i = 0; i < 150; i += 1) { const v = await fn(); if (v) return v; await wait(40); } throw new Error(`לא קרה: ${msg}`); };

    const today = '2026-12-19';
    const nowMs = Date.parse('2026-12-19T12:00:00');
    const runs = [
      { id: 1, status: 'active', date: '2026-12-10', startedAt: '2026-12-10T08:00:00', batchNumber: '2634401' },
      { id: 2, status: 'completed', date: '2026-12-18', batchNumber: '2635201' },
      { id: 3, status: 'completed', date: '2026-11-01', batchNumber: '2630501' },
    ];
    const list = buildManagerAttention({
      runs, today, nowMs,
      cleaningChecks: [{ runId: 1 }, { runId: 2 }, { runId: 2, checked: true }, { runId: 3 }],
      products: [{ id: 1, packagingCost: 2 }, { id: 2, rawMaterialsCost: 3 }, { id: 3, active: false }],
      tasks: [{ kind: 'task', status: 'open', priority: 'high', title: 'א' }, { kind: 'task', status: 'done', priority: 'high' }, { kind: 'improvement', status: 'open', priority: 'high' }],
      plantUrgent: [{ title: 'ידית שבורה' }],
    });
    assertEqual(list.shift().title, 'שיפור המפעל: דבר דחוף אחד');
    assertEqual(list.map((a) => `${a.key}:${a.title}`).join('|'), 'tasks:משימה דחופה|stale:אצווה פתוחה יותר מדי זמן|cleaning:ניקיון אחד לא סומן|cost:מוצר אחד בלי עלות', 'מה דורש טיפול');
    assertOk(list[1].sub.includes('2634401') && list[2].sub.includes('2635201'), 'מספרי אצווה');
    assertEqual(buildManagerAttention({ today, nowMs }).length, 0, 'אין מה לטפל');

    const ev = HD.evaluateCriticalLimit;
    assertEqual([ev({ operator: 'gte', value: '75' }, '75'), ev({ operator: 'gte', value: '75' }, '74,9'), ev({ operator: 'lte', value: '-18' }, '-20'), ev({ operator: 'lte', value: '5' }, '6'),
      ev({ operator: 'between', value: '2', valueMax: '4' }, '4'), ev({ operator: 'between', value: '2', valueMax: '4' }, '5'), ev({ operator: 'gte', value: '75' }, 'חם'), ev({ operator: 'gte', value: '75' }, ''), ev({ operator: 'text' }, '5')].join('/'),
    'ok/deviation/ok/deviation/ok/deviation///', 'השוואה לגבול');

    const savedStep = sessionStorage.getItem('yitzurHaccpStep');
    const savedAuth = localStorage.getItem('authSession');
    const main = document.createElement('main');
    const overlay = document.createElement('div');
    overlay.id = 'modal-overlay';
    overlay.className = 'hidden';
    overlay.innerHTML = '<div class="modal"><h2 id="modal-title"></h2><button id="modal-close"></button><div id="modal-body"></div><div id="modal-footer"></div></div>';
    const hadOverlay = document.getElementById('modal-overlay');
    if (hadOverlay) hadOverlay.id = 'modal-overlay-saved';
    document.body.append(main, overlay);
    const q = (s) => main.querySelector(s);
    const m = (s) => overlay.querySelector(s);
    const type = (el, v) => { el.value = v; el.dispatchEvent(new Event('input')); };
    const runId = await db.productionRuns.add({ date: '2019-03-05', status: 'active', batchNumber: '1906401', flowName: 'בדיקה 712' });
    const gid = await D.addCategoryGroup('קבוצה 712');
    let planId = null;
    try {
      localStorage.setItem('authSession', JSON.stringify({ role: 'manager', status: 'active', read_only: false }));
      main.dataset.managerTab = 'overview';
      await M.renderManager(main);
      assertEqual(main.querySelectorAll('.mg-row[data-mg-tab]').length, 8, 'שמונה שורות');
      q('[data-mg-tab="tasks"]').click();
      await until(() => q('#add-task-btn'), 'משימות');
      assertOk(!q('[data-mg-tab="incidents"]'), 'אין מקום שני לתקלות');
      q('[data-mg-tab="overview"]').click();
      await until(() => q('#mg-add'), 'חזרה');

      await HD.createHaccpPlanFromBakeryTemplate(gid, { templateId: 'cakes' });
      planId = await HD.getActiveHaccpPlanId();
      main.dataset.haccpStep = 'overview';
      await H.renderHaccp(main);
      assertEqual(new Set([...main.querySelectorAll('[data-haccp-step]')].map((b) => b.dataset.haccpStep)).size, 14, 'כל השלבים נגישים');
      q('[data-haccp-measure]').click();
      await until(() => m('#hm-save'), 'חלון המדידה');
      assertOk([...m('#hm-batch').options].some((o) => o.value === '1906401' && o.text.includes('בדיקה 712')), 'אצווה פתוחה ברשימה');
      m('#hm-batch').value = '1906401';
      type(m('[data-hm-value]'), '60');
      assertOk(!m('#hm-fix').hidden, 'חריגה מזוהה לבד');
      m('#hm-save').click();
      await wait(80);
      const logs = () => db.haccpMonitoringLogs.where('planId').equals(planId).toArray();
      assertEqual((await logs()).length, 0, 'חריגה בלי הסבר לא נשמרת');
      m('#hm-note').value = 'הוחזר לתנור';
      m('#hm-save').click();
      m('#hm-save').click();
      await until(() => overlay.classList.contains('hidden'), 'נשמר');
      const saved = await logs();
      assertEqual(saved.map((l) => [l.batchCode, l.value, l.result, l.correctiveNote].join('/')).join('|'), '1906401/60/deviation/הוחזר לתנור', 'רשומה אחת ביומן הקיים');
      await until(() => main.textContent.includes('חריגה אחת'), 'מוצג במסך הראשי');
    } finally {
      if (planId) await HD.deleteHaccpPlan(planId);
      if (savedAuth == null) localStorage.removeItem('authSession'); else localStorage.setItem('authSession', savedAuth);
      if (savedStep) sessionStorage.setItem('yitzurHaccpStep', savedStep); else sessionStorage.removeItem('yitzurHaccpStep');
      await db.productionRuns.delete(runId);
      await db.categoryGroups.delete(gid);
      main.remove();
      overlay.remove();
      if (hadOverlay) hadOverlay.id = 'modal-overlay';
    }
  });

  await testAsync('תיעוד ייצור 713 — סכום כמו בבית, פחת בחוץ, מספר אצווה, תיקון ומחיקה של אותו רישום', async () => {
    const D = await import('../js/db.js?v=822');
    const Home = await import('../js/screens/home.js?v=822');
    const until = async (fn, msg) => { for (let i = 0; i < 150; i += 1) { const v = await fn(); if (v) return v; await wait(40); } throw new Error(`לא קרה: ${msg}`); };
    const day = '2019-04-10';
    const gid = await D.addCategoryGroup('קבוצה 713');
    const cid = await addCategory('קטגוריה 713', null, gid);
    const pid = await addProduct({ categoryId: cid, name: 'מוצר 713', unitPrice: 10, priceUnit: 'unit', rawMaterialsCost: 4 });
    const runId = await db.productionRuns.add({ date: day, status: 'completed', batchNumber: '1910001', flowName: 'תזרים 713' });
    const add = (quantity, extra) => db.productionEntries.add({ date: day, productId: pid, runId, quantity, ...extra });
    const main = document.createElement('main');
    const overlay = document.createElement('div');
    overlay.id = 'modal-overlay';
    overlay.className = 'hidden';
    overlay.innerHTML = '<div class="modal"><h2 id="modal-title"></h2><button id="modal-close"></button><div id="modal-body"></div><div id="modal-footer"></div></div>';
    const added = [['h1', 'page-title'], ['p', 'page-subtitle']].filter(([, id]) => !document.getElementById(id)).map(([tag, id]) => Object.assign(document.createElement(tag), { id }));
    const hadOverlay = document.getElementById('modal-overlay');
    if (hadOverlay) hadOverlay.id = 'modal-overlay-saved';
    document.body.append(...added, main, overlay);
    const realConfirm = window.confirm;
    window.confirm = () => true;
    const row = (id) => main.querySelector(`[data-log-entry="${id}"]`);
    const sum = () => main.querySelector('.plog-sum')?.textContent.replace(/\s+/g, ' ') || '';
    const act = async (id, name) => {
      row(id).click();
      const btn = overlay.querySelector(`[data-do="${name}"]`);
      if (!btn) return false;
      btn.click();
      await wait(40);
      return true;
    };
    try {
      const made = await add(100);
      const waste = await add(7, { isWaste: true });
      const trolley = await add(1200, { trolleyIds: ['x'] });
      main.dataset.homeViewMode = 'day';
      main.dataset.homeDay = day;
      await Home.renderHome(main);
      const homeUnits = main.querySelector('.home-stat-num').textContent;
      const openRun = await db.productionRuns.add({ date: day, status: 'active', batchNumber: '1910002', flowName: 'תזרים פתוח 771', items: [] });
      await Home.renderHome(main);
      const top = (sel) => main.querySelector(sel).getBoundingClientRect().top;
      const inOrder = top('.home-stats') < top('.home-cats-card') && top('.home-cats-card') < top('.home-open-batches');
      await db.productionRuns.delete(openRun);
      await Home.renderHome(main);
      assertOk(inOrder, 'פירוט המוצרים מעל האצוות הפתוחות (מגרסה 771)');
      main.querySelector('#home-open-prod-list').click();
      await until(() => row(made), 'רשימה');
      assertEqual(Number(homeUnits.replace(/\D/g, '')), 1300, 'בית');
      assertOk(sum().includes('1,300') && sum().includes('13,000') && sum().includes('פחת 7'), `אותו סכום: ${sum()}`);
      assertOk(row(waste).classList.contains('is-waste') && row(made).textContent.includes('1910001'), 'פחת ואצווה');

      assertEqual(await act(trolley, 'edit'), false, 'עגלות מתקנים רק באצווה');
      overlay.querySelector('.modal-cancel').click();

      await act(made, 'edit');
      overlay.querySelector('#entry-edit-qty').value = '150';
      overlay.querySelector('#entry-edit-save').click();
      overlay.querySelector('#entry-edit-save').click();
      await until(() => sum().includes('1,350'), 'תיקון');
      assertEqual((await db.productionEntries.get(made)).quantity, 150, 'אותו רישום');
      assertEqual(await db.productionEntries.where('date').equals(day).count(), 3, 'לא נוצר רישום נוסף');

      main.querySelector('[data-view="month"]').click();
      const line = await until(() => main.querySelector(`[data-log-day="${day}"]`), 'חודש');
      assertOk(!line.open && line.textContent.includes('3 רישומים') && line.textContent.includes('1,350'), 'שורה ליום');
      line.querySelector('summary').click();
      await until(() => main.dataset.homeLogDays === day, 'היום נפתח');
      await act(waste, 'delete');
      await until(() => main.querySelector('.plog-sum') && !sum().includes('פחת'), 'מחיקה');
      assertOk(await db.productionEntries.get(waste), 'עד סוף הזמן שום דבר לא נמחק');
      document.querySelector('#undo-bar button').click();
      await until(() => sum().includes('פחת 7') && row(waste), '«בטל» מחזיר');
      await act(waste, 'delete');
      await until(() => !sum().includes('פחת'), 'מחיקה שנייה');
      assertOk(main.querySelector(`[data-log-day="${day}"]`).open, 'נשאר פתוח אחרי עדכון');
      main.querySelector('[data-log-back]').click();
      await until(() => main.querySelector('#home-open-prod-list'), 'חזרה לבית');
      assertEqual(await db.productionEntries.get(waste), undefined, 'יציאה מהמסך מבצעת את המחיקה');
      assertEqual(document.getElementById('undo-bar'), null, 'הסרגל נסגר');
    } finally {
      window.confirm = realConfirm;
      await db.productionEntries.where('date').equals(day).delete();
      await db.productionRuns.delete(runId);
      await db.products.delete(pid);
      await db.categories.delete(cid);
      await db.categoryGroups.delete(gid);
      main.remove();
      overlay.remove();
      added.forEach((el) => el.remove());
      if (hadOverlay) hadOverlay.id = 'modal-overlay';
    }
  });

  await testAsync('«בטל» אחרי מחיקה 714 — מתבצע רק בסוף הזמן, לא מוחק הקלדה, ומחיקה שנייה לא מאבדת את הראשונה', async () => {
    const { deleteWithUndo, finishDeleteIfLeft, finishDeleteNow } = await import('../js/undo-delete.js?v=822');
    const root = document.createElement('main');
    const log = [];
    let refreshed = 0;
    const draw = () => { root.innerHTML = `<input id="t714">${['a', 'b'].filter((k) => !log.includes(k)).map((k) => `<p data-t714="${k}">${k}</p>`).join('')}`; };
    const shown = (k) => { const el = root.querySelector(`[data-t714="${k}"]`); return !!el && getComputedStyle(el).display !== 'none'; };
    const del = (k, ms, extra) => deleteWithUndo({
      text: k, row: `[data-t714="${k}"]`, root, ms, commit: async () => { log.push(k); }, refresh: () => { refreshed += 1; draw(); }, ...extra,
    });
    const bar = () => document.getElementById('undo-bar');
    document.body.append(root);
    try {
      draw();
      await del('a', 60);
      assertOk(!shown('a') && !log.length, 'נעלם, עוד לא נמחק');
      draw();
      assertOk(!shown('a'), 'נשאר מוסתר גם אם המסך נבנה מחדש');
      bar().querySelector('button').click();
      await wait(120);
      assertOk(shown('a') && !log.length && !bar(), 'בוטל ולא נמחק');

      root.querySelector('#t714').value = 'הקלדה';
      await del('a', 40);
      await wait(150);
      assertEqual(log.join(), 'a', 'נמחק בסוף הזמן');
      assertEqual(refreshed, 0, 'לא מרעננים באמצע הקלדה');
      assertOk(root.querySelector('#t714').value === 'הקלדה' && !shown('a'), 'ההקלדה נשמרה');
      root.querySelector('#t714').value = '';
      await wait(600);
      assertEqual(refreshed, 1, 'רענון אחרי שסיימו');

      log.length = 0;
      draw();
      await del('a', 5000);
      await del('b', 5000);
      assertEqual(log.join(), 'a', 'מחיקה שנייה מבצעת את הראשונה');
      assertOk(!shown('a') && !shown('b'), 'שתיהן מוסתרות');
      await finishDeleteIfLeft();
      assertEqual(log.join(), 'a', 'באותו מסך ממשיכים לחכות');
      root.dataset.view = 'other';
      await finishDeleteIfLeft();
      assertEqual(log.join(), 'a,b', 'יציאה מהמסך מבצעת');

      log.length = 0;
      draw();
      await wait(1100);
      await del('a', 20, { commit: async () => { throw new Error('נכשל 714'); } });
      await wait(120);
      assertOk(shown('a'), 'מחיקה שנכשלה מחזירה את השורה');
    } finally {
      await finishDeleteNow();
      root.remove();
      bar()?.remove();
    }
  });

  await testAsync('ספר מתכונים — הסתרה ועמוד משותף עם הוראות אחת', async () => {
    const K = await import('../js/kitchen-db.js?v=822');
    const B = await import('../js/recipe-book-a4.js?v=822');
    const H = await import('../js/recipe-book-share.js?v=822');
    const mk = async (name, rows, extra = {}) => {
      const id = await db.recipes.add({ name, categoryId: 1, sortOrder: 1, ...extra });
      await db.recipeIngredients.bulkAdd(rows.map(([n, quantity], sortOrder) => ({ recipeId: id, name: n, quantity, unit: 'ק"ג', sortOrder })));
      return id;
    };
    const a = await mk('פיסטוק 753', [['ממרח פיסטוק', 10], ['קמח', 1]], { prepSteps: ['לערבב'] });
    const b = await mk('שוקולד 753', [['ממרח שוקולד', 10], ['קמח', 1]], { notes: 'הוראה ישנה' });
    const c = await mk('לוטוס 753', [['ממרח לוטוס', 10], ['קמח', 1]]);
    const d = await mk('אחר 753', [['ממרח אחר', 8], ['קמח', 2]]);
    const ids = [a, b, c, d];
    const rows = async () => (await db.recipes.bulkGet(ids)).filter(Boolean);
    const collect = async (extra = {}) => B.collectRecipeBookPages({ recipes: await rows(), skipHidden: true, getRecipe: K.getRecipe, listRecipeVersions: K.listRecipeVersions, ...extra });
    try {
      assertEqual((await collect()).length, 4, 'בלי סימון — כמו קודם');
      await H.saveSharedPage({ ids: [a, b, c], leadId: a, title: 'ממרחים עם קמח' });
      let pages = await collect();
      assertEqual(pages.map((p) => `${p.number}:${p.name}`).join('|'), '1:ממרחים עם קמח|2:אחר 753');
      const cardsOf = (p) => p.cards.map((x) => `${x.name}:${x.matrix.rows.map((y) => `${y.name}=${y.cells[0].quantity}`).join(',')}`).join('|');
      assertEqual(cardsOf(pages[0]), 'פיסטוק 753:ממרח פיסטוק=10,קמח=1|שוקולד 753:ממרח שוקולד=10,קמח=1|לוטוס 753:ממרח לוטוס=10,קמח=1', 'טבלה מלאה לכל מתכון');
      assertEqual(`${pages[0].steps.join()}|${pages[0].notes}`, 'לערבב|', 'הוראות פעם אחת');
      const html = B.buildRecipeBookA4Document(pages, { title: 'x' });
      assertEqual(html.split('class="rb-card"').length - 1, 3);
      assertEqual(html.split('לערבב').length - 1, 1, 'ההוראות מודפסות פעם אחת');
      for (const n of ['פיסטוק 753', 'שוקולד 753', 'לוטוס 753']) assertOk(new RegExp(`<span>${n}</span><b>1</b>`).test(html), `${n} בתוכן העניינים`);
      assertEqual((await db.recipes.get(b)).notes, 'הוראה ישנה', 'ההוראות הקודמות לא נמחקו');
      assertEqual((await H.sharedPrepFor(await K.getRecipe(c))).prepSteps.join(), 'לערבב', 'מוצג גם במתכון ובמטבח');
      assertEqual(await H.sharedPrepFor(await K.getRecipe(b)), null, 'מתכון עם הוראות משלו');
      const solo = await collect({ recipes: [await db.recipes.get(c)], all: await rows(), skipHidden: false });
      assertEqual(`${solo[0].name}|${solo[0].steps.join()}`, 'לוטוס 753|לערבב', 'הדפסת מתכון אחד');

      const pageId = (await db.recipes.get(a)).bookPageId;
      await H.saveSharedPage({ ids: [a, b, d], leadId: a, title: 'שם חדש', pageId });
      pages = await collect();
      const shared = pages.find((p) => p.entries);
      assertEqual(shared.name, 'שם חדש');
      assertEqual(H.listSharedPages(await rows()).map((p) => `${p.name}:${p.members.length}`).join(), 'שם חדש:3');
      for (const bad of [{ title: ' ' }, { title: 'שם חדש' }]) {
        let msg = '';
        try { await H.saveSharedPage({ ids: [c, d], ...bad }); } catch (e) { msg = e.message; }
        assertOk(/שם/.test(msg), 'בלי שם או שם כפול — לא נשמר');
      }
      assertEqual((await db.recipes.get(c)).bookPageId, null);
      assertOk(cardsOf(shared).endsWith('אחר 753:ממרח אחר=8,קמח=2'), 'כמויות שונות');
      assertEqual((await db.recipes.get(c)).bookPageId, null, 'מי שהוסר חוזר לעמוד משלו');

      await H.setBookHidden([a], true);
      pages = await collect();
      assertOk(!pages.some((p) => (p.entries || [p]).some((e) => e.name === 'פיסטוק 753')), 'מוסתר');
      assertEqual(pages.find((p) => p.entries).steps.join(), 'לערבב', 'המוביל מוסתר — ההוראות נשארות');
      assertEqual((await collect({ recipes: [await db.recipes.get(a)], skipHidden: false })).length, 1, 'מוסתר עדיין נפתח ומודפס לבד');
      await H.setBookHidden([a], false);

      await H.saveSharedPage({ ids: [c, d], leadId: c, title: 'שני' });
      assertEqual((await rows()).filter((x) => x.bookPageId === pageId).length, 2, 'אחד עבר, השניים נשארו');
      await H.saveSharedPage({ ids: [b, c, d], leadId: c, title: 'שני', pageId: (await db.recipes.get(c)).bookPageId });
      assertEqual((await db.recipes.get(a)).bookPageId, null, 'עמוד עם מתכון אחד מתפרק');
      await H.removeSharedPage((await db.recipes.get(c)).bookPageId);
      assertEqual((await collect()).length, 4);
      let failed = false;
      try { await H.saveSharedPage({ ids: [a, a], title: 'x' }); } catch { failed = true; }
      assertOk(failed, 'מתכון אחד פעמיים לא מספיק');
      await db.recipes.update(b, { bookPageId: null });
      await H.saveSharedPage({ ids: [a, b, c], leadId: a, title: 'רגילים', own: true });
      const [own] = await collect();
      assertEqual(own.cards.map((x) => `${x.name}:${x.steps.join()}:${x.notes}`).join('|'), 'פיסטוק 753:לערבב:|שוקולד 753::הוראה ישנה|לוטוס 753::', 'לכל מתכון ההוראות שלו');
      assertEqual(`${own.steps.length}|${own.notes}`, '0|', 'אין הוראות כלליות');
      const ownHtml = B.buildRecipeBookA4Document([own], { title: 'x' });
      assertEqual(`${ownHtml.split('לערבב').length - 1}|${ownHtml.split('הוראה ישנה').length - 1}`, '1|1');
      assertEqual(await H.sharedPrepFor(await K.getRecipe(c)), null, 'מתכון רגיל לא מקבל הוראות של אחר');
      const ownSolo = await collect({ recipes: [await db.recipes.get(c)], all: await rows(), skipHidden: false });
      assertEqual(ownSolo[0].steps.length, 0);
      await H.saveSharedPage({ ids: [a, b, c], leadId: a, title: 'רגילים', pageId: (await db.recipes.get(a)).bookPageId });
      assertEqual((await collect())[0].steps.join(), 'לערבב', 'חזרה להוראות משותפות');
      const longText = (n) => Array.from({ length: n }, (_, i) => `שלב ${i} עם הסבר ארוך למדי על מה שצריך לעשות בו`);
      const mkCard = (id, n) => ({ id, name: `ר${id}`, info: [], allergens: '', machines: [], params: [], notes: '', steps: longText(n), subs: [], group: '', sub: '', category: '', column: { name: '', ingredients: [{ name: 'קמח', quantity: 1, unit: 'ק"ג' }] } });
      const planOf = async (counts) => {
        const pages2 = B.mergeSharedPage(counts.map((n, i) => mkCard(i + 1, n)), null, 'ת', { own: true });
        const m = await B.measureRecipeBookPages(pages2);
        return pages2.map((p, i) => ({ ...p, ...m[i] }));
      };
      const U = await import('../js/screens/recipe-book-share-ui.js?v=822');
      const one = await planOf([3, 3, 3]);
      assertEqual(`${one.length}|${one[0].long}`, '1|false');
      assertOk(U.describePlan(one).text.startsWith('✓ 3 מתכונים נכנסים לעמוד אחד') && !U.describePlan(one).over);
      const over = await planOf([14, 14, 14, 14]);
      assertOk(over.length > 1 && over.every((p) => !p.long), 'גולש לעמוד המשך, וכל עמוד נכנס בדף');
      assertOk(U.describePlan(over).over && U.describePlan(over).text.includes(`4 מתכונים על ${over.length} עמודים`));
      const huge = U.describePlan(await planOf([90, 2]));
      assertOk(huge.over && huge.text.includes('ארוך מדי לדף אחד') && huge.text.includes('ר1'), 'מתכון שלא נכנס גם לבד');
      assertOk(!document.querySelector('iframe[style*="1160px"]'), 'מסגרת המדידה נמחקת');
      assertEqual(H.cardColumns([20, 8, 9, 4]).map((x) => x.cards.join()).join('|'), '0|1,2,3', 'טבלה קצרה ממלאת את המקום הפנוי');
      assertEqual(H.splitCards([36, 10, 10], 3, { alwaysPair: false }).map((x) => x.length).join('+'), '1+2', 'חלוקה לא שווה כשהיא חוסכת עמוד');
      const split = (n, size, extra = 5) => H.splitCards(Array(n).fill(size), extra).map((x) => x.length).join('+');
      assertEqual([split(3, 6), split(8, 6), split(9, 6), split(17, 6)].join(' '), '3 8 5+4 6+6+5', 'עד 8 בעמוד, מחולק שווה');
      assertEqual([split(4, 18), split(2, 40), split(4, 40)].join(' '), '2+2 2 2+2', 'מתכונים ארוכים — פחות בעמוד');
      const many = Array.from({ length: 9 }, (_, i) => ({ id: i, name: `מ${i}`, info: [{ label: 'x', value: 'זהה' }, { label: 'y', value: String(i) }], allergens: i ? 'מכיל: חלב' : '', machines: [], subs: [], group: 'ק', sub: '', category: 'ק', column: { name: '', ingredients: [{ name: 'קמח', quantity: 1, unit: 'ק"ג' }] } }));
      const two = B.mergeSharedPage(many, { ...many[0], steps: ['שלב'], notes: '' }, 'שם');
      assertEqual(two.map((p) => `${p.name}:${p.cards.length}:${p.steps.length}`).join('|'), 'שם (1 מתוך 2):5:1|שם (2 מתוך 2):4:1', 'עמוד המשך עם ההוראות');
      assertEqual(`${two[0].info.length}|${two[0].cards[1].info[0].value}|${two[0].cards[0].allergens}|${two[0].cards[1].allergens}`, '1|1|אלרגנים לא נבדקו|מכיל: חלב');
    } finally {
      await db.recipeIngredients.where('recipeId').anyOf(ids).delete();
      await db.recipes.bulkDelete(ids);
    }
  });

  await testAsync('תזרים חומרים — אלרגנים ורכיבים גם ממה שמגיע מתזרים אחר', async () => {
    const P = await import('../js/process-materials.js?v=822');
    const K = await import('../js/kitchen-db.js?v=822');
    const S = await import('../js/product-spec.js?v=822');
    const D = await import('../js/db.js?v=822');
    const mk = (name, allergens, mayContain = []) => db.rawMaterials.add({ name, unitPrice: 1, active: true, allergens, mayContain, allergensReviewedAt: '2026-12-23T00:00:00Z' });
    const flour = await mk('קמח 752', ['gluten']); await mk('חמאה 752', ['milk'], ['tree_nuts']); const nuts = await mk('פקאן 752', ['tree_nuts']);
    const recipe = async (name, rows) => {
      const id = await db.recipes.add({ name, sortOrder: 1 });
      await db.recipeIngredients.bulkAdd(rows.map(([n, quantity, unit], sortOrder) => ({ recipeId: id, name: n, quantity, unit, sortOrder })));
      return id;
    };
    const src = await P.createProcessFlow({ name: 'קרם 752', recipeId: await recipe('קרם 752', [['חמאה 752', 2, 'ק"ג']]) });
    const fid = await P.createProcessFlow({ name: 'בצק 752', recipeId: await recipe('בצק 752', [['קרם 752', 500, 'גרם'], ['קמח 752', 1, 'ק"ג']]) });
    const row = (await db.flows.get(fid)).materials.find((m) => m.name === 'קרם 752');
    await P.setProcessMaterialPull(fid, row.id, src);
    await P.addProcessMaterial(fid, { kind: 'supplier', name: 'פקאן 752', rawMaterialId: nuts });
    const before = JSON.stringify([await db.recipes.toArray(), await db.recipeIngredients.toArray(), await db.flows.toArray()]);
    const lines = await P.processFlowComposition(await db.flows.get(fid));
    assertEqual(lines.map((l) => `${l.name}:${l.grams}`).join(), 'חמאה 752:500,קמח 752:1000,פקאן 752:0');
    const mats = await K.getRawMaterials();
    const got = K.computeIngredientsAllergens(lines, mats);
    assertEqual(`${got.allergenIds.join()}|${got.mayContainIds.join()}|${got.unreviewed.length}`, 'gluten,milk,tree_nuts||0');
    assertEqual(S.buildIngredientSpec(lines, mats).text, '*קמח 752*, *חמאה 752*, *פקאן 752*');
    await db.rawMaterials.update(flour, { allergensReviewedAt: null });
    assertEqual(K.computeIngredientsAllergens(lines, await K.getRawMaterials()).unreviewed.join(), 'קמח 752', 'חומר שלא נבדק חוסם את השורה במדבקה');
    assertEqual(JSON.stringify([await db.recipes.toArray(), await db.recipeIngredients.toArray(), await db.flows.toArray()]), before, 'קריאה בלבד');
    // שני תזרימים שמושכים זה מזה — לא נתקע, ולא מוצג כבדוק
    await db.flows.update(src, { materials: [{ id: 'x1', kind: 'process', name: 'בצק 752', sourceFlowId: fid }] });
    const loop = await P.processFlowComposition(await db.flows.get(fid));
    assertOk(K.computeIngredientsAllergens(loop, mats).unreviewed.length > 0, 'מעגל');
    const run = await db.productionRuns.add({ flowId: fid, flowKind: 'process', processBatchCode: 'P-26357-99', status: 'active' });
    await D.saveRunLabelInfo(run, { printedAt: 'x', products: [{ name: 'בצק 752', allergens: 'א', mayContain: '', ingredients: '*קמח*' }] });
    assertEqual((await db.productionRuns.get(run)).labelInfo.products[0].ingredients, '*קמח*');
    await db.productionRuns.delete(run);
    await P.deleteProcessFlow(fid);
    await P.deleteProcessFlow(src);
  });

  await testAsync('חלון המדבקה — הכמות שנבחרה עוברת לקובץ GoLabel ולהדפסה, עם מספר עגלה', async () => {
    const until = async (fn, msg) => { for (let i = 0; i < 100; i += 1) { const v = await fn(); if (v) return v; await wait(40); } throw new Error(`לא קרה: ${msg}`); };
    const D = await import('../js/db.js?v=822');
    const { renderProcess } = await import('../js/screens/process.js?v=822');
    const gid = await D.addCategoryGroup('קבוצה 733');
    const cid = await addCategory('קטגוריה 733', null, gid);
    const pid = await addProduct({ categoryId: cid, name: 'מוצר 733', unitPrice: 10, priceUnit: 'unit' });
    const fid = await D.createFlow({ categoryId: cid, name: 'תזרים 733', withDefaults: false });
    await D.addFlowStepToFlow(fid, 'לישה');
    const runId = await D.startProductionRun({ categoryId: cid, flowId: fid, scopeMode: 'category', batchNumber: '7330001' });
    const main = document.createElement('main');
    const overlay = document.createElement('div');
    if (!document.getElementById('modal-overlay')) {
      overlay.innerHTML = '<div id="modal-overlay" class="hidden"><div class="modal"><h3 id="modal-title"></h3><div id="modal-body"></div><div id="modal-footer"></div></div></div>';
    }
    document.body.append(main, overlay);
    const shared = [];
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: () => true });
    Object.defineProperty(navigator, 'share', { configurable: true, value: async ({ files }) => { shared.push(...files); } });
    const $ = (id) => document.getElementById(id);
    let frame = null;
    const append = document.body.appendChild;
    try {
      main.dataset.view = 'run';
      main.dataset.runId = String(runId);
      await renderProcess(main);
      (await until(() => $('run-label'), 'כפתור מדבקה')).click();
      await until(() => document.querySelector('.run-label-img'), 'תצוגת מדבקה');
      assertEqual($('run-label-count').value, '1');
      $('run-label-less').click();
      assertEqual($('run-label-count').value, '1', 'לא יורד מתחת ל-1');
      $('run-label-more').click(); $('run-label-more').click();
      assertEqual($('run-label-count').value, '3');
      $('run-label-share-ezpx').click();
      await until(() => shared.length && !$('run-label-print').disabled, 'שיתוף');
      assertEqual(shared.length, 1, 'קובץ אחד ולא שלושה');
      const xml = await shared[0].text();
      assertOk(xml.includes(' Number="3"') && xml.includes('מספר עגלה'));
      document.body.appendChild = function (el) {
        const out = append.call(this, el);
        if (el.tagName === 'IFRAME') { frame = el; el.contentWindow.print = () => {}; }
        return out;
      };
      $('run-label-print').click();
      await until(() => frame?.contentDocument?.images.length, 'הדפסה');
      assertEqual(frame.contentDocument.images.length, 3, 'שלוש מדבקות');
      await wait(100);
    } finally {
      document.body.appendChild = append;
      delete navigator.canShare; delete navigator.share;
      frame?.remove(); main.remove();
      $('modal-overlay')?.classList.add('hidden');
      overlay.remove();
      await D.deleteProductionRun?.(runId);
      await db.flowSteps.where('flowId').equals(fid).delete();
      await db.flows.delete(fid);
      await db.products.delete(pid);
      await db.categories.delete(cid);
      await db.categoryGroups.delete(gid);
    }
  });

  await testAsync('שלבי הכנה — רשימה לקריאה בלבד, ו«סיימתי את האצווה» סוגר הכול בלי לסמן שלבים', async () => {
    const until = async (fn, msg) => { for (let i = 0; i < 100; i += 1) { const v = await fn(); if (v) return v; await wait(40); } throw new Error(`לא קרה: ${msg}`); };
    const D = await import('../js/db.js?v=822');
    const { renderProcess } = await import('../js/screens/process.js?v=822');
    const gid = await D.addCategoryGroup('קבוצה 734');
    const cid = await addCategory('קטגוריה 734', null, gid);
    const fid = await D.createFlow({ categoryId: cid, name: 'תזרים 734', withDefaults: false });
    for (const n of ['לישה', 'אפייה', 'אריזה']) await D.addFlowStepToFlow(fid, n);
    const start = (batchNumber) => D.startProductionRun({ categoryId: cid, flowId: fid, scopeMode: 'category', batchNumber });
    const runId = await start('7340001');
    const half = await start('7340002');
    const overlay = document.createElement('div');
    if (!document.getElementById('modal-overlay')) {
      overlay.innerHTML = '<div id="modal-overlay" class="hidden"><div class="modal"><h3 id="modal-title"></h3><div id="modal-body"></div><div id="modal-footer"></div></div></div>';
    }
    const main = document.createElement('main');
    document.body.append(main, overlay);
    const open = async (id) => { main.dataset.view = 'run'; main.dataset.runId = String(id); await renderProcess(main); };
    const steps = async (id) => (await D.getProductionRun(id)).steps;
    try {
      await open(runId);
      const sec = main.querySelector('[data-run-collapse="steps"]');
      assertOk(!sec.open, 'סגור בכניסה, כמו כל הסעיפים');
      const shown = [...sec.querySelectorAll('.prep-step-name')].map((e) => e.textContent);
      const real = (await steps(runId)).map((s) => s.stepName).filter((n) => n !== 'תיעוד ייצור');
      assertEqual(shown.join('|'), real.join('|'), 'כל השלבים לפי הסדר');
      assertEqual(sec.querySelectorAll('button, input, textarea').length, 0, 'אין מה ללחוץ בשלבים');
      assertOk(!/\d+\/\d+/.test(sec.querySelector('summary').textContent), 'בלי ספירת סימונים');
      const before = JSON.stringify((await steps(runId)).map((s) => s.status));
      await open(runId);
      assertEqual(JSON.stringify((await steps(runId)).map((s) => s.status)), before, 'פתיחה לא משנה סימון');
      // אצווה שסומנה חלקית בגרסה קודמת: הסימון והזמן נשמרים, והערה ישנה עדיין מוצגת
      await D.completeRunStep(half, 0, { notes: 'הערה ישנה' });
      const kept = (await steps(half))[0].completedAt;
      await open(half);
      assertOk(main.querySelector('.prep-steps').textContent.includes('הערה ישנה'));
      document.getElementById('run-finish-batch').click();
      (await until(() => document.getElementById('run-finish-confirm'), 'חלון סיום')).click();
      await until(async () => (await D.getProductionRun(half)).status === 'completed', 'סיום');
      assertOk((await steps(half)).every((s) => s.status === 'completed'));
      assertEqual((await steps(half))[0].completedAt, kept, 'זמן שנרשם לא נדרס');
    } finally {
      main.remove();
      document.getElementById('modal-overlay')?.classList.add('hidden');
      overlay.remove();
      await D.deleteProductionRun?.(runId);
      await D.deleteProductionRun?.(half);
      await db.flowSteps.where('flowId').equals(fid).delete();
      await db.flows.delete(fid);
      await db.categories.delete(cid);
      await db.categoryGroups.delete(gid);
    }
  });

  await testAsync('«בטל» 714 — רישום מנות בשלב: נמחקת הרשומה הנכונה גם כששם המנה עם גרשיים', async () => {
    const D = await import('../js/db.js?v=822');
    const { renderProcess } = await import('../js/screens/process.js?v=822');
    const { finishDeleteNow } = await import('../js/undo-delete.js?v=822');
    const gid = await D.addCategoryGroup('קבוצה 714');
    const cid = await addCategory('קטגוריה 714', null, gid);
    const pid = await addProduct({ categoryId: cid, name: 'מוצר 714', unitPrice: 10, priceUnit: 'unit', rawMaterialsCost: 4 });
    const flow = await D.createFlow({ categoryId: cid, categoryGroupId: gid, name: 'תזרים 714', withDefaults: true });
    const flowId = flow?.id || flow;
    for (const s of await db.flowSteps.where('flowId').equals(flowId).toArray()) await db.flowSteps.update(s.id, { tracksPortions: true });
    const started = await D.startProductionRun({ categoryGroupId: gid, categoryId: cid, categoryIds: [cid], scopeMode: 'categories', flowId, productId: pid, batchNumber: '7140001' });
    const runId = started?.id || started;
    const batches = async () => (await D.getProductionRun(runId)).steps[0].portionBatches.map((b) => b.count).join();
    const main = document.createElement('main');
    document.body.append(main);
    try {
      const at = (h) => `2026-12-19T0${h}:00:00.000Z`;
      await db.runStepStates.update((await D.getProductionRun(runId)).steps[0].id, {
        portionBatches: [{ name: 'בצק 5 ק"ג', count: 2, date: '2026-12-19', recordedAt: at(8) }, { name: 'בצק 5 ק"ג', count: 4, date: '2026-12-19', recordedAt: at(9) }],
      });
      main.dataset.view = 'run';
      main.dataset.runId = String(runId);
      await renderProcess(main);
      const dels = main.querySelectorAll('.flow-portion-batch-del');
      assertEqual(dels.length, 2, 'שתי רשומות');
      dels[0].click();
      await wait(60);
      const visible = [...main.querySelectorAll('.flow-portion-batch-item:has(.flow-portion-batch-del)')].filter((el) => getComputedStyle(el).display !== 'none');
      assertEqual(visible.length, 1, 'רק הרשומה שנמחקה מוסתרת');
      assertEqual(await batches(), '2,4', 'עוד לא נמחק');
      await finishDeleteNow();
      assertEqual(await batches(), '4', 'נמחקה הרשומה הנכונה');
    } finally {
      await finishDeleteNow();
      main.remove();
      await D.deleteProductionRun?.(runId);
      await db.flowSteps.where('flowId').equals(flowId).delete();
      await db.flows.delete(flowId);
      await db.products.delete(pid);
      await db.categories.delete(cid);
      await db.categoryGroups.delete(gid);
    }
  });

  await testAsync('קליטה למחסן מסריקה שמורה — מה שהוקלד חוזר במלואו (גם גרשיים), ולחיצה כפולה לא קולטת פעמיים', async () => {
    const { renderReceivePanel } = await import('../js/screens/invoice-scan.js?v=822');
    const catId = await addSupplierCategory('קליטה מסך');
    const supId = await addSupplier({ categoryId: catId, name: 'ספק מסך' });
    const matId = await addRawMaterial({ supplierCategoryId: catId, name: 'סוכר מסך', unit: 'ק"ג', unitPrice: 4, supplierId: supId });
    const scanId = await saveInvoiceScanForTest({
      supplierId: supId, supplierName: 'ספק מסך', invoiceNumber: 'UI-1',
      lines: [{ action: 'link', materialId: matId, name: 'סוכר', unit: 'ק"ג', quantity: 10, unitPrice: 4 }],
    });
    await setScanReceiveStatusForTest(scanId, 'pending');
    const host = document.createElement('div');
    document.body.append(host);
    const until = async (fn) => { for (let i = 0; i < 100; i += 1) { if (await fn()) return true; await wait(30); } return false; };
    let done = 0;
    const open = () => renderReceivePanel(host, { scanId, onDone: async () => { done += 1; } });
    try {
      await open();
      const fill = (cls, value) => { const el = host.querySelector(cls); el.value = value; el.dispatchEvent(new Event('change')); };
      host.querySelector('.receive-on').checked = true;
      fill('.receive-qty', '10');
      fill('.receive-lot', 'מנה "5"');
      fill('.receive-prod', '2026-12-01');
      host.innerHTML = '';
      await open();
      assertEqual(host.querySelector('.receive-lot').value, 'מנה "5"', 'lot עם גרשיים חוזר שלם');
      assertEqual(host.querySelector('.receive-prod').value, '2026-12-01');
      const save = host.querySelector('#receive-save');
      save.click();
      save.click();
      assertOk(await until(() => done), 'הקליטה הסתיימה');
      await wait(60);
      const moves = await db.inventoryMovements.where('rawMaterialId').equals(Number(matId)).toArray();
      assertEqual(moves.length, 1, 'נקלט פעם אחת');
      await open();
      assertEqual(host.querySelector('#receive-save'), null, 'אין מה לקלוט שוב');
    } finally {
      host.remove();
    }
  });

  await testAsync('קליטה למחסן — הכמות השנייה בלחיצה, נשמרת בטיוטה ונקלטת (מגרסה 730)', async () => {
    const { renderReceivePanel } = await import('../js/screens/invoice-scan.js?v=822');
    const catId = await addSupplierCategory('קליטה 730');
    const supId = await addSupplier({ categoryId: catId, name: 'ספק 730' });
    const matId = await addRawMaterial({ supplierCategoryId: catId, name: 'מעורב 730', unit: 'ק"ג', unitPrice: 4, supplierId: supId });
    const scanId = await saveInvoiceScanForTest({
      supplierId: supId, supplierName: 'ספק 730', invoiceNumber: 'UI-730',
      lines: [{ action: 'link', materialId: matId, name: 'מעורב', unit: 'ק"ג', quantity: 36, packageWeightKg: 2, unitPrice: 0 }],
    });
    await setScanReceiveStatusForTest(scanId, 'pending');
    const host = document.createElement('div');
    document.body.append(host);
    let done = 0;
    const open = () => renderReceivePanel(host, { scanId, onDone: async () => { done += 1; } });
    const qty = () => host.querySelector('.receive-qty').value;
    try {
      await open();
      assertEqual(qty(), '36');
      host.querySelector('.receive-alt').click();
      assertEqual(qty(), '72');
      host.querySelector('.receive-alt').click();
      assertEqual(qty(), '36', 'לחיצה נוספת מחזירה');
      host.querySelector('.receive-alt').click();
      host.innerHTML = '';
      await open();
      assertEqual(qty(), '72', 'הבחירה נשמרה');
      assertOk(host.querySelector('.receive-calc').textContent.includes('או 36'), 'הכפתור מציע את השנייה');
      host.querySelector('#receive-save').click();
      assertEqual(host.querySelector('#receive-save').textContent, 'קלוט בכל זאת בלי תוקף', 'בלי תוקף ובלי מנה — שואלים פעם אחת');
      assertEqual(await db.inventoryBalances.where('rawMaterialId').equals(Number(matId)).count(), 0, 'ועוד לא נקלט');
      host.querySelector('#receive-save').click();
      for (let i = 0; i < 100 && !done; i += 1) await wait(30);
      const bal = await db.inventoryBalances.where('rawMaterialId').equals(Number(matId)).first();
      assertEqual(bal.qtyOnHand, 72);
    } finally {
      host.remove();
    }
  });

  await testAsync('מלאי — מינימום לכל החומרים ברצף (מגרסה 786)', async () => {
    const I = await import('../js/inventory-db.js?v=822');
    const S = await import('../js/screens/inventory.js?v=822');
    const [a, a2, b, c] = await Promise.all([
      db.rawMaterials.add({ name: 'קמח 786', unit: 'ק"ג', supplierId: 1 }), db.rawMaterials.add({ name: 'קמח 786', unit: 'ק"ג', supplierId: 2 }),
      db.rawMaterials.add({ name: 'שמרים 786', unit: 'חבילה' }), db.rawMaterials.add({ name: 'סוכר 786', unit: 'ק"ג' })]);
    await I.receiveInventoryLot({ rawMaterialId: a2, qty: 50, unit: 'ק"ג', expiresAt: '2027-05-01' });
    await I.receiveInventoryLot({ rawMaterialId: c, qty: 7, unit: 'ק"ג', expiresAt: '2027-05-01' });
    const moves = await db.inventoryMovements.count();
    const box = document.createElement('div');
    document.body.appendChild(box);
    const until = async (fn) => { for (let i = 0; i < 60 && !fn(); i += 1) await new Promise((r) => setTimeout(r, 50)); };
    try {
      box.dataset.invTab = 'min';
      await S.renderInventory(box);
      const field = (id) => box.querySelector(`.min-qty[data-material-id="${id}"]`);
      assertOk(!field(a) && field(a2), 'חומר משני ספקים — פעם אחת, מהספק שיש ממנו');
      assertEqual(field(b).dataset.unit, 'ק"ג', 'חומר גלם בלי מלאי — בק״ג');
      field(a2).value = '20'; field(b).value = '2.5'; field(c).value = '10';
      field(c).dispatchEvent(new Event('input'));
      assertOk(box.querySelector('#min-save').textContent.includes('3'), 'כמה ישמרו');
      box.querySelector('#min-save').click();
      box.querySelector('#min-save').click();
      await until(() => box.querySelector('#stock-list .stock-row'));
      const names = [...box.querySelectorAll('.stock-row .stock-name')].map((n) => n.textContent).filter((n) => n.includes('786'));
      assertEqual(names.sort().join(), 'סוכר 786,שמרים 786', 'חוזר ל«חסר» עם מה שמתחת למינימום');
      const bal = async (id) => { const x = await I.getInventoryBalanceForMaterial(id); return x && `${x.qtyOnHand}|${x.minQty}|${x.unit}`; };
      assertEqual([await bal(a2), await bal(b), await bal(c), String(await bal(a))].join(), '50|20|ק"ג,0|2.5|ק"ג,7|10|ק"ג,null', 'הכמויות לא השתנו');
      assertEqual(await db.inventoryMovements.count(), moves, 'אין רישום ביומן התנועות');
      box.dataset.invTab = 'count';
      await S.renderInventory(box);
      assertOk(!box.querySelector(`.count-row[data-material-id="${b}"]`) && box.querySelector(`.count-row[data-material-id="${c}"]`), 'מינימום לבד לא ממלא את רשימת הספירה');
    } finally { box.remove(); sessionStorage.removeItem('yitzurInventoryTab'); }
    // מינימום על ספק אחד, והמלאי מהספק השני — לא «חסר»
    const g = S.buildStockGrouper([{ id: 1, name: 'קמח' }, { id: 2, name: 'קמח' }], null);
    const row = (id, qtyOnHand, minQty, unit = 'ק"ג') => ({ material: { id }, qtyOnHand, minQty, unit, isLow: minQty != null && qtyOnHand <= minQty });
    assertEqual(S.settleLowAcrossSuppliers([row(1, 0, 20), row(2, 50, null)], g)[0].isLow, false);
    assertEqual(S.settleLowAcrossSuppliers([row(1, 0, 20), row(2, 10, null)], g)[0].isLow, true);
    assertEqual(S.settleLowAcrossSuppliers([row(1, 0, 20), row(2, 50, null, 'שקים')], g)[0].isLow, true, 'יחידה אחרת לא נספרת');
  });

  await testAsync('מחסן — «העבר לק״ג» וקליטה שקים × משקל (מגרסה 731)', async () => {
    const I = await import('../js/inventory-db.js?v=822');
    const PS = await import('../js/process-stock.js?v=822');
    const { renderReceivePanel, stockReceivePlan } = await import('../js/screens/invoice-scan.js?v=822');
    const kg = 'ק"ג';
    const catId = await addSupplierCategory('ק״ג 731');
    const supId = await addSupplier({ categoryId: catId, name: 'ספק 731' });
    const id = await addRawMaterial({ supplierCategoryId: catId, name: 'תפוחים 731', unit: 'י"ח', unitPrice: 10, supplierId: supId });
    await db.rawMaterials.update(id, { packageWeightGrams: 1000 });
    const priceBefore = JSON.stringify(await db.rawMaterials.get(id));
    const { lotId } = await I.receiveInventoryLot({ rawMaterialId: id, qty: 150, unit: "יח'", expiresAt: '2027-01-02' });
    await I.setInventoryMinQty(id, 20);
    const bal = () => I.getInventoryBalanceForMaterial(id);
    const show = async () => { const b = await bal(); const l = await db.activeLots.get(lotId); return [b.qtyOnHand, b.unit, b.minQty, b.unitKg, l.qtyOnHand, l.qtyReceived, l.unit, l.expiresAt].join('|'); };

    let failed = 0;
    for (const bad of ['', 0, -3, 'x']) await I.convertStockToKg(id, bad).catch(() => { failed += 1; });
    assertEqual(failed, 4, 'בלי משקל תקין — לא קורה כלום');
    // לחיצה כפולה — מוכפל פעם אחת
    const twice = await Promise.allSettled([I.convertStockToKg(id, 10), I.convertStockToKg(id, 10)]);
    assertEqual(twice.filter((r) => r.status === 'fulfilled').length, 1);
    assertEqual(await show(), `1500|${kg}|200|10|1500|1500|${kg}|2027-01-02`);
    const moves = (await db.inventoryMovements.where('rawMaterialId').equals(id).toArray());
    assertEqual(moves.at(-1).reason, "העברה לק״ג: 150 יח' × 10 ק״ג = 1500 ק״ג");
    assertEqual(JSON.stringify(await db.rawMaterials.get(id)), priceBefore, 'החומר והמחיר לא השתנו');

    // מתכון בק״ג יורד עכשיו; ניפוק עם יחידת הקנייה לא מחזיר את המלאי ליחידות
    const plan = PS.planStockTake({ needs: [{ name: 'תפוחים 731', rawMaterialId: id, qty: 40, unit: kg }], materials: await db.rawMaterials.toArray(), balances: [await bal()], lots: [await db.activeLots.get(lotId)] });
    assertEqual(plan.rows[0].qty, 40);
    await I.adjustInventoryStock({ rawMaterialId: id, delta: -40, unit: 'י"ח', reason: 'ניפוק' });
    assertEqual(`${(await bal()).qtyOnHand}${(await bal()).unit}`, `1460${kg}`);
    // קליטה ביחידות למלאי בק״ג — לפי המשקל שנשמר
    await I.receiveInventoryLot({ rawMaterialId: id, qty: 2, unit: "יח'" });
    assertEqual((await bal()).qtyOnHand, 1480);

    // חשבונית «1500 יח׳» לחומר בק״ג: לפי היחידה שבמחיר, והשנייה לפי השק
    const p = stockReceivePlan({ name: 'תפוחים', quantity: 1500, unit: "יח'" }, await db.rawMaterials.get(id), await bal());
    assertEqual(`${p.qty}${p.unit}/${p.alt.qty}`, `1500${kg}/15000`);

    // אצווה שירדה ביחידות לפני ההעברה חוזרת בק״ג
    const runId = await db.productionRuns.add({ date: '2026-12-01', flowKind: 'process', stockIssue: { lines: [{ rawMaterialId: id, name: 'תפוחים 731', unit: "יח'", qty: 3, lots: [] }] } });
    await PS.reverseProcessStock(runId);
    assertEqual((await bal()).qtyOnHand, 1510);
    await db.productionRuns.delete(runId);

    // חומר חדש מחשבונית ביחידות: שקים × ק״ג, הטיוטה נשמרת, ונקלט בק״ג
    const id2 = await addRawMaterial({ supplierCategoryId: catId, name: 'אגסים 731', unit: 'י"ח', unitPrice: 10, supplierId: supId });
    const scanId = await saveInvoiceScanForTest({
      supplierId: supId, supplierName: 'ספק 731', invoiceNumber: 'UI-731',
      lines: [{ action: 'link', materialId: id2, name: 'אגסים', unit: "יח'", quantity: 1500, unitPrice: 0 }],
    });
    await setScanReceiveStatusForTest(scanId, 'pending');
    const host = document.createElement('div');
    document.body.append(host);
    let done = 0;
    const open = () => renderReceivePanel(host, { scanId, onDone: async () => { done += 1; } });
    const type = (cls, v) => { const el = host.querySelector(cls); el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); };
    try {
      await open();
      type('.pack-count', '150'); type('.pack-kg', '10');
      host.innerHTML = '';
      await open();
      assertEqual([host.querySelector('.receive-qty').value, host.querySelector('.receive-unit').textContent, host.querySelector('.pack-count').value].join('|'), `1500|${kg}|150`);
      host.querySelector('#receive-save').click();
      host.querySelector('#receive-save').click();
      for (let i = 0; i < 100 && !done; i += 1) await wait(30);
      const b2 = await I.getInventoryBalanceForMaterial(id2);
      assertEqual([b2.qtyOnHand, b2.unit, b2.unitKg].join('|'), `1500|${kg}|10`);
    } finally {
      host.remove();
    }
  });

  await testAsync('מפרט — גרשיים בכשרות לא נחתכים, ואזהרה על אלרגן שמסומן היום וחסר במפרט', async () => {
    const { specReviewHTML } = await import('../js/screens/spec-ui.js?v=822');
    const box = document.createElement('div');
    box.innerHTML = specReviewHTML({ contains: ['milk'], mayContain: [], kosher: 'בד"ץ חלבי' }, { offer: { allergens: ['milk', 'gluten'] } });
    assertEqual(box.querySelector('#skp-spec-f-kosher').value, 'בד"ץ חלבי');
    assertOk(box.querySelector('#skp-spec-missing')?.textContent.includes('גלוטן'), 'אזהרה');
    box.innerHTML = specReviewHTML({ contains: ['milk', 'gluten'], mayContain: [] }, { offer: { allergens: ['milk'] } });
    assertEqual(box.querySelector('#skp-spec-missing'), null);
  });

  await testAsync('מחיר לפי תאריך — מהמסך: מחיר חדש מהיום, תיקון טעות, ומחיקת מחיר קודם', async () => {
    const D = await import('../js/db.js?v=822');
    const P = await import('../js/screens/products.js?v=822');
    const K = await import('../js/kitchen-db.js?v=822');
    const C = await import('../js/calc.js?v=822');
    const { exportAllData } = D;
    const until = async (fn, msg) => { for (let i = 0; i < 150; i += 1) { const v = await fn(); if (v) return v; await wait(30); } throw new Error(`לא קרה: ${msg}`); };
    let shell = null;
    if (!document.getElementById('modal-overlay')) {
      shell = document.createElement('div');
      shell.innerHTML = '<div id="modal-overlay" class="hidden" hidden><div class="modal"><h2 id="modal-title"></h2><div id="modal-body"></div><div id="modal-footer"></div></div></div>';
      document.body.appendChild(shell);
    }
    const main = document.createElement('main');
    document.body.appendChild(main);
    const cid = await addCategory('מחיר לפי תאריך');
    const pid = await addProduct({ categoryId: cid, name: 'עוגת תאריך', unitPrice: 10, priceUnit: 'unit', rawMaterialsCost: 4, rawMaterialsCostSource: 'manual' });
    const old = await db.productionEntries.add({ date: '2026-01-05', productId: pid, quantity: 10 });
    const oldValue = async () => C.computeProductionTotals([await db.productionEntries.get(old)], C.buildProductMap([await db.products.get(pid)])).totalValue;
    const type = (v) => { const el = document.querySelector('#prod-price'); el.value = v; el.dispatchEvent(new Event('input')); };
    const openProfile = async () => {
      [...main.querySelectorAll('.edit-row')].find((r) => r.dataset.productId === String(pid)).querySelector('.edit-main, button, span').click();
      await until(() => document.querySelector('#product-detail-save-sell'), 'פרופיל');
      await wait(60);
    };
    try {
      await P.renderProducts(main);
      await openProfile();
      assertEqual(document.querySelector('.price-when'), null, 'בלי שינוי — אין שאלה');
      type('12');
      assertOk(document.querySelector('.price-when'), 'השאלה מופיעה');
      type('10');
      assertEqual(document.querySelector('.price-when'), null, 'חזרה לאותו מחיר');
      type('12');
      document.querySelector('#product-detail-save-sell').click();
      await until(async () => (await db.products.get(pid)).unitPrice === 12, 'נשמר');
      assertEqual(await oldValue(), 100, 'ברירת מחדל: העבר לא משתנה');
      const list = await until(() => document.querySelector('.price-hist-row'), 'מחירים קודמים');
      assertOk(list.textContent.includes('10'));
      await wait(60);

      type('15');
      document.querySelector('input[name="price-when"][value="fix"]').click();
      document.querySelector('#product-detail-save-sell').click();
      await until(async () => (await db.products.get(pid)).unitPrice === 15, 'תיקון נשמר');
      assertEqual(await oldValue(), 100, 'תיקון המחיר של היום לא דורס מחיר ישן אמיתי');
      await wait(80);

      const dump = await exportAllData();
      assertEqual(dump.products.find((x) => x.id === pid).priceHistory.length, 1, 'ההיסטוריה נכנסת לגיבוי');

      const del = document.querySelector('.price-hist-del');
      del.click();
      assertEqual((await db.products.get(pid)).priceHistory.length, 1, 'לחיצה אחת לא מוחקת');
      del.click();
      await until(async () => !(await db.products.get(pid)).priceHistory.length, 'נמחק');
      assertEqual(await oldValue(), 150);

      await db.products.update(pid, { rawMaterialsCostSource: 'recipes' });
      await K.syncProductCostFromComposition(pid);
      const p = await db.products.get(pid);
      assertEqual(`${p.rawMaterialsCost}/${C.productAtDate(p, '2026-01-05').rawMaterialsCost}`, '0/4', 'עלות מהמתכון משתנה מהיום');
      await D.setCategoryUnitPrice(cid, 20, 'unit', { priceMode: 'fix' });
      assertEqual(await oldValue(), 200, 'מחיר אחיד כתיקון');
      await D.setCategoryUnitPrice(cid, 25, 'unit');
      assertEqual(await oldValue(), 200, 'מחיר אחיד מהיום');
    } finally {
      document.querySelector('.modal-cancel')?.click();
      await wait(150);
      main.remove();
      shell?.remove();
      await db.productionEntries.delete(old);
      await db.products.delete(pid);
      await db.categories.delete(cid);
    }
  });

  await testAsync('צ׳קליסט הכנות צמוד מעל הניקיון באצווה, והוספת מוצר לתוכנית מכניסה הכנות וניקיון גם ליום, לשבוע ולדף (781)', async () => {
    const D = await import('../js/db.js?v=822');
    const S = await import('../js/screens/process.js?v=822');
    const M = await import('../js/screens/manager.js?v=822');
    const W = await import('../js/daily-work-plan.js?v=822');
    const until = async (fn, msg) => { for (let i = 0; i < 150; i += 1) { const v = await fn(); if (v) return v; await wait(30); } throw new Error(`לא קרה: ${msg}`); };
    const main = document.createElement('main');
    document.body.appendChild(main);
    const day = '2099-03-04';
    const gid = await D.addCategoryGroup('קבוצה 781');
    const cid = await addCategory('קטגוריה 781', null, gid);
    const pid = await addProduct({ categoryId: cid, name: 'מוצר 781', unitPrice: 10, priceUnit: 'unit' });
    const fid = await D.createFlow({ categoryId: cid, name: 'תזרים 781', withDefaults: false });
    await D.addFlowStepToFlow(fid, 'אפייה');
    await D.addFlowPreparation(fid, 'הכנת תבניות');
    await D.addFlowCleaningTask(fid, 'ניקוי שולחן');
    const runId = await D.startProductionRun({ categoryId: cid, flowId: fid, scopeMode: 'category', batchNumber: 'T-781' });
    try {
      main.dataset.view = 'run';
      main.dataset.runId = String(runId);
      await S.renderProductFlowsScreen(main);
      const clean = await until(() => main.querySelector('#run-checklist-clean'), 'ניקיון באצווה');
      assertEqual(clean.previousElementSibling?.id, 'run-checklist-prep', 'הכנות צמוד מעל הניקיון');
      assertEqual(main.querySelectorAll('#run-checklist-prep').length, 1, 'פעם אחת בלבד');

      for (const k of Object.keys(main.dataset)) delete main.dataset[k];
      Object.assign(main.dataset, { managerTab: 'daily', planDate: day, dailyPlanMode: 'build' });
      await M.renderManager(main);
      const pick = await until(() => main.querySelector('#plan-product'), 'בניית יום');
      const add = async () => {
        main.querySelector('#plan-product').value = String(pid);
        main.querySelector('#add-plan-product').click();
      };
      assertOk(pick && main.querySelector('#plan-product-include-checklists').checked, 'מסומן מראש');
      await add();
      const kinds = async () => (await D.getManagerPlanItems('daily', day)).map((i) => i.itemKind).sort().join();
      await until(async () => (await kinds()) === 'flow_cleaning,flow_preparation,product', 'הכנות וניקיון נכנסו');
      await until(() => main.querySelector('#plan-product') && main.querySelector('#plan-product') !== pick, 'המסך התרענן');
      await add();
      await wait(300);
      assertEqual(await kinds(), 'flow_cleaning,flow_preparation,product', 'הוספה שנייה לא מכפילה');

      const heads = () => [...main.querySelectorAll('.work-plan-flow')].map((x) => x.textContent.replace(/\s+/g, ' ')).join();
      main.dataset.dailyPlanMode = 'ready';
      await M.renderManager(main);
      await until(() => /הכנות.*הכנת תבניות.*ניקיון.*ניקוי שולחן/.test(heads()), 'תוכנית יומית');
      Object.assign(main.dataset, { managerTab: 'weekly', weekStart: day });
      await M.renderManager(main);
      await until(() => main.querySelector('#week-start') && /הכנות.*הכנת תבניות.*ניקיון.*ניקוי שולחן/.test(heads()), 'תוכנית שבועית');
      const model = await W.loadDailyWorkPlanModel(day, await D.getManagerPlanItems('daily', day));
      const html = W.buildDailyWorkPlanPrintHtml({ dateLabel: 'יום', model });
      assertOk(html.indexOf('הכנת תבניות') > 0 && html.indexOf('הכנת תבניות') < html.indexOf('ניקוי שולחן'), 'גם בדף לקיר');
    } finally {
      await D.clearManagerPlanItems('daily', day);
      await D.deleteProductionRun(runId);
      await db.products.delete(pid);
      main.remove();
    }
  });

  await testAsync('תזרים חומרים — שכפול מה-⋯: הכול מועתק, המתכון נבחר, העותק נפתח לעריכה והמקור לא משתנה (782)', async () => {
    const until = async (fn, msg) => { for (let i = 0; i < 150; i += 1) { const v = await fn(); if (v) return v; await wait(30); } throw new Error(`לא קרה: ${msg}`); };
    const D = await import('../js/db.js?v=822');
    const P = await import('../js/process-materials.js?v=822');
    const W = await import('../js/screens/process-flow-workspace.js?v=822');
    const recipe = async (name, rows) => {
      const id = await db.recipes.add({ name, sortOrder: 1 });
      await db.recipeIngredients.bulkAdd(rows.map(([n, quantity], sortOrder) => ({ recipeId: id, name: n, quantity, unit: 'ק"ג', sortOrder })));
      return id;
    };
    const gid = await D.addCategoryGroup('קבוצה 782');
    const r1 = await recipe('בצק 782', [['קמח 782', 5], ['תפוחים 782', 2]]);
    const r2 = await recipe('בצק כוסמין 782', [['כוסמין 782', 5], ['תפוחים 782', 3]]);
    const raw = await db.rawMaterials.add({ name: 'מרגרינה 782', unitPrice: 1, active: true });
    const pull = await P.createProcessFlow({ name: 'תפוחים מבושלים 782' });
    const src = await P.createProcessFlow({ name: 'בצק 782', recipeId: r1, categoryGroupId: gid, shelfLifeDays: 7, frozenShelfLifeDays: 30, expectedYieldPct: 60, linkedProductFlowIds: [901, 902] });
    await P.setProcessMaterialPull(src, (await db.flows.get(src)).materials.find((m) => m.name === 'תפוחים 782').id, pull);
    await P.addProcessMaterial(src, { kind: 'supplier', name: 'מרגרינה 782', rawMaterialId: raw });
    const step = await P.addProcessStep(src, { name: 'לישה', processType: 'mix' });
    await P.updateProcessStep(step, { detail: 'לאט', minutes: 8, tempC: 24 });
    await db.flowSteps.update(step, { machineName: 'מיקסר 782', machineValues: [{ name: 'מהירות', value: '2' }] });
    await P.addProcessStep(src, { name: 'קירור' });
    await D.addFlowPreparation(src, 'לשקול קמח');
    await D.addFlowCleaningTask(src, 'לנקות מיקסר');
    const snap = async () => JSON.stringify([
      await db.flows.get(src), await db.recipes.get(r1),
      await db.flowSteps.where('flowId').equals(src).toArray(),
      await db.flowCleaningTasks.where('flowId').equals(src).toArray(),
      await db.flowChecklistItems.where('flowId').equals(src).toArray(),
      await db.checklistTasks.toArray(),
    ]);
    const before = await snap();
    const main = document.createElement('main');
    const shell = document.createElement('div');
    if (!document.getElementById('modal-overlay')) shell.innerHTML = '<div id="modal-overlay" class="hidden"><div class="modal"><h2 id="modal-title"></h2><div id="modal-body"></div><div id="modal-footer"></div></div></div>';
    document.body.append(main, shell);
    const render = async () => { main.innerHTML = await W.renderProcessWorkspaceHTML('build'); W.bindProcessFlowBuilder(main, render); };
    let copy = null;
    try {
      W.setOpenProcessEdit(src);
      await render();
      main.querySelector('[data-setup-menu]').click();
      document.querySelector('#modal-body [data-do="copy"]').click();
      const pick = await until(() => document.getElementById('pm-dup-recipe'), 'חלון שכפול');
      const ids = [...pick.options].map((o) => Number(o.value));
      assertOk(!ids.includes(r1) && ids.includes(r2), 'רק מתכונים בלי תזרים');
      assertOk(pick.querySelector('optgroup'), 'מסודר לפי קטגוריות');
      assertEqual(document.getElementById('pm-dup-name').value, 'בצק 782 (עותק)');
      pick.value = String(r2);
      pick.dispatchEvent(new Event('change'));
      assertEqual(document.getElementById('pm-dup-name').value, 'בצק כוסמין 782', 'השם מתמלא מהמתכון');
      const save = document.getElementById('pm-dup-save');
      save.click(); save.click();
      await until(() => main.querySelector('.run-top h2')?.textContent.includes('בצק כוסמין 782'), 'העותק נפתח לעריכה');
      const made = (await P.listProcessFlows()).filter((f) => Number(f.recipeId) === r2);
      assertEqual(made.length, 1, 'לחיצה כפולה יוצרת אחד');
      const f = made[0]; copy = f.id;
      assertEqual([f.shelfLifeDays, f.frozenShelfLifeDays, f.expectedYieldPct, f.linkedProductFlowIds.join('+'), f.categoryGroupId === gid].join(), '7,30,60,901+902,true');
      assertEqual(f.materials.map((m) => `${m.name}:${m.pullFlowId === pull}`).join(), 'כוסמין 782:false,תפוחים 782:true,מרגרינה 782:false');
      const strip = async (id) => JSON.stringify((await D.getFlowStepsForFlow(id)).map(({ id: _i, flowId: _f, updatedAt: _u, ...x }) => Object.entries(x).sort()));
      assertEqual(await strip(copy), await strip(src), 'שלבים, הגדרות ומכונות זהים');
      assertEqual((await D.getFlowPreparations(copy)).map((x) => x.name).join(), 'לשקול קמח');
      assertEqual((await D.getFlowCleaningTasks(copy)).map((x) => x.name).join(), 'לנקות מיקסר');
      assertEqual(await snap(), before, 'השכפול לא שינה את המקור');

      const [first] = await D.getFlowStepsForFlow(copy);
      await P.updateProcessStep(first.id, { name: 'לישה ארוכה', minutes: 20 });
      await P.updateProcessFlow(copy, { shelfLifeDays: 3, linkedProductFlowIds: [] });
      await D.deleteFlowPreparation((await D.getFlowPreparations(copy))[0].id);
      await D.deleteFlowCleaningTask((await D.getFlowCleaningTasks(copy))[0].id);
      assertEqual(await snap(), before, 'עריכת העותק לא נוגעת במקור ובמתכון שלו');
      const fails = async (opts) => { try { await P.duplicateProcessFlow(src, opts); return ''; } catch (err) { return err.message; } };
      assertEqual(await fails({ name: 'בצק 782' }), 'כבר יש תזרים בשם הזה');
      assertEqual(await fails({ name: 'אחר 782', recipeId: r1 }), 'למתכון הזה כבר יש תזרים');
    } finally {
      document.querySelector('.modal-cancel')?.click();
      W.setOpenProcessEdit('');
      for (const id of [copy, src, pull].filter(Boolean)) await P.deleteProcessFlow(id);
      await db.rawMaterials.delete(raw);
      main.remove();
      shell.remove();
    }
  });

  await testAsync('תזרים חומרים — קטגוריה לפי המתכון, ובלי מתכון בחירה או קטגוריה חדשה (783)', async () => {
    const until = async (fn, msg) => { for (let i = 0; i < 150; i += 1) { const v = await fn(); if (v) return v; await wait(30); } throw new Error(`לא קרה: ${msg}`); };
    const D = await import('../js/db.js?v=822');
    const K = await import('../js/kitchen-db.js?v=822');
    const P = await import('../js/process-materials.js?v=822');
    const X = await import('../js/process-materials-math.js?v=822');
    const W = await import('../js/screens/process-flow-workspace.js?v=822');
    const UI = await import('../js/screens/process-materials-ui.js?v=822');
    const g1 = await K.addRecipeGroup({ name: 'מפעל 783' });
    const g2 = await K.addRecipeGroup({ name: 'בחושות 783' });
    const dough = await K.addRecipeSubCategory({ groupId: g1, name: 'בצק 783' });
    const fill = await K.addRecipeSubCategory({ groupId: g1, name: 'מילית 783' });
    const main1 = await K.addRecipeSubCategory({ groupId: g2, name: 'ראשי' });
    const r1 = await db.recipes.add({ name: 'בצק א 783', categoryId: dough, sortOrder: 1 });
    const r2 = await db.recipes.add({ name: 'מאפינס 783', categoryId: main1, sortOrder: 2 });
    const pg = await D.addCategoryGroup('קבוצת מוצר 783');
    const f1 = await P.createProcessFlow({ name: 'בצק א 783', recipeId: r1, categoryGroupId: pg });
    const f2 = await P.createProcessFlow({ name: 'מאפינס 783', recipeId: r2 });
    const f3 = await P.createProcessFlow({ name: 'תפוחים 783' });
    const flowsBefore = JSON.stringify(await db.flows.toArray());
    const catOf = async (id) => {
      const r = X.flowRecipeCategory(await db.flows.get(id), await K.getRecipes(), await P.listFlowCategories());
      return `${r.category?.label || '-'}:${r.fromRecipe}`;
    };
    const main = document.createElement('main');
    const shell = document.createElement('div');
    if (!document.getElementById('modal-overlay')) shell.innerHTML = '<div id="modal-overlay" class="hidden"><div class="modal"><h2 id="modal-title"></h2><div id="modal-body"></div><div id="modal-footer"></div></div></div>';
    document.body.append(main, shell);
    const render = async () => { main.innerHTML = await W.renderProcessWorkspaceHTML('build'); UI.bindMaterialsWorkspace(main, render); };
    const extra = [];
    try {
      assertEqual([await catOf(f1), await catOf(f2), await catOf(f3)].join(), 'בצק 783:true,בחושות 783:true,-:false', 'לפי המתכון; «ראשי» בשם הקבוצה');
      await render();
      const heads = [...main.querySelectorAll('.recipe-cat-row')].map((x) => x.textContent.trim());
      assertOk(heads.includes('בצק 783') && heads.includes('בחושות 783') && heads.includes('בלי קטגוריה') && !heads.includes('קבוצת מוצר 783'), heads.join());
      assertEqual(JSON.stringify(await db.flows.toArray()), flowsBefore, 'התצוגה לא כותבת כלום');
      const shown = [...main.querySelectorAll('#pm-new-recipe optgroup')].filter((g) => g.label.includes('783')).map((g) => `${g.label}:${[...g.children].map((o) => o.textContent).join('+')}`);
      assertEqual(shown.join(), 'בצק 783:בצק א 783,בחושות 783:מאפינס 783', 'רשימת המתכונים לפי קטגוריה');
      const order = X.groupRecipesForPick(
        [{ id: 1, name: 'ב', categoryId: 5, sortOrder: 2 }, { id: 2, name: 'א', categoryId: 5, sortOrder: 1 }, { id: 3, name: 'א תוספת', parentRecipeId: 2, sortOrder: 9 }, { id: 4, name: 'ג', categoryId: 6, sortOrder: 0 }, { id: 5, name: 'ד', categoryId: 77 }],
        [{ id: 5, label: 'בצק' }, { id: 6, label: 'מילית' }, { id: 7, label: 'ריקה' }],
      );
      assertEqual(order.map((g) => `${g.label}:${g.recipes.map((r) => r.name).join('+')}`).join('|'), 'בצק:א+א תוספת+ב|מילית:ג|בלי קטגוריה:ד', 'סדר המתכונים, ואף אחד לא נעלם');
      await db.recipes.update(r1, { categoryId: fill });
      assertEqual(await catOf(f1), 'מילית 783:true', 'המתכון עבר קטגוריה — גם התזרים');

      W.setOpenProcessEdit(f1);
      await render();
      assertEqual(main.querySelector('.pm-edit-category'), null, 'עם מתכון אין בחירה');
      W.setOpenProcessEdit(f3);
      await render();
      const pick = main.querySelector('.pm-edit-category');
      pick.value = String(dough);
      pick.dispatchEvent(new Event('change'));
      await until(async () => (await catOf(f3)) === 'בצק 783:false', 'נבחרה קטגוריה');
      const sel = await until(() => { const x = main.querySelector('.pm-edit-category'); return x && x !== pick && x; }, 'רענון');
      sel.value = '__new';
      sel.dispatchEvent(new Event('change'));
      assertEqual(sel.value, String(dough), 'ביטול משאיר את הקודמת');
      document.getElementById('fs-name').value = 'פירות 783';
      document.getElementById('fs-name-save').click();
      await until(async () => (await catOf(f3)) === 'פירות 783:false', 'קטגוריה חדשה');
      const made = (await db.recipeCategories.toArray()).filter((c) => c.name === 'פירות 783');
      assertEqual(made.length, 1, 'נוצרה פעם אחת, במתכונים');
      extra.push(made[0].id);

      await K.updateRecipeSubCategory(made[0].id, { name: 'פרי 783' });
      assertEqual(await catOf(f3), 'פרי 783:false', 'שינוי שם עובר לתזרים');
      await P.updateProcessFlow(f2, { recipeId: null });
      assertEqual(await catOf(f2), 'בחושות 783:false', 'הורדת מתכון משאירה את הקטגוריה');
      await K.updateRecipeGroup(g2, { name: 'עוגות 783' });
      assertEqual(await catOf(f2), 'עוגות 783:false');
      const copy = await P.duplicateProcessFlow(f1, { name: 'עותק 783' });
      extra.copy = copy;
      assertEqual(await catOf(copy), 'מילית 783:false', 'שכפול בלי מתכון שומר קטגוריה');
      await D.addFlowPreparation(copy, 'לשקול 783');
      assertEqual((await D.getFlowPreparations(copy)).length, 1, 'הכנות עובדות בלי קטגוריית מוצר');
      const dup = X.recipeCategoryChoices([{ id: 1, name: 'קרם', groupId: 1 }, { id: 2, name: 'קרם', groupId: 2 }], [{ id: 1, name: 'א', sortOrder: 2 }, { id: 2, name: 'ב', sortOrder: 1 }]);
      assertEqual(dup.map((c) => c.label).join(), 'ב · קרם,א · קרם', 'שם כפול מקבל קבוצה');
    } finally {
      document.querySelector('.modal-cancel')?.click();
      W.setOpenProcessEdit('');
      for (const id of [f1, f2, f3, extra.copy].filter(Boolean)) await P.deleteProcessFlow(id);
      for (const id of [r1, r2]) await db.recipes.delete(id);
      for (const id of [dough, fill, main1, ...extra]) await db.recipeCategories.delete(id);
      for (const id of [g1, g2]) await db.recipeGroups.delete(id);
      main.remove();
      shell.remove();
    }
  });

  await testAsync('דוחות: «עלות אמיתית ומחיר» סגור, אחרון, ונפתח עם פירוט', async () => {
    const R = await import('../js/screens/reports.js?v=822');
    const until = async (fn, msg) => { for (let i = 0; i < 150; i += 1) { const v = await fn(); if (v) return v; await wait(40); } throw new Error(`לא קרה: ${msg}`); };
    const main = document.createElement('main');
    document.body.appendChild(main);
    const cid = await addCategory('קטגוריה 802');
    const pid = await addProduct({ categoryId: cid, name: 'עוגה 802', unitPrice: 20, priceUnit: 'unit', rawMaterialsCost: 5, packagingCost: 1 });
    try {
      await R.renderReports(main);
      const part = await until(() => main.querySelector('[data-part="rov-truecost"]'), 'השורה');
      assertOk(!part.open, 'סגור בהתחלה');
      assertEqual(main.querySelector('.rov-secs').lastElementChild, part, 'אחרון');
      const row = [...part.querySelectorAll('.tc-item')].find((x) => x.textContent.includes('עוגה 802'));
      assertOk(row.textContent.includes('נשאר') && row.textContent.includes('14') && !row.textContent.includes('מומלץ'), 'בלי דוחות אין רצפה');
      row.querySelector('[data-tc-row]').click();
      assertOk(!row.querySelector('.tc-detail').hidden, 'פירוט נפתח');
    } finally {
      await db.products.delete(pid);
      await db.categories.delete(cid);
      main.remove();
    }
  });

  await testAsync('דקות עבודה לתזרים: שמירה מהטבלה, בדיקת ערכים, העתקה, גיבוי וסנכרון', async () => {
    const D = await import('../js/db.js?v=822');
    const W = await import('../js/screens/flow-work-ui.js?v=822');
    const B = await import('../js/backup.js?v=822');
    const { remapFksToSyncIds } = await import('../js/sync/id-map.js?v=822');
    const cid = await addCategory('קטגוריה 803');
    const fid = await D.createFlow({ categoryId: cid, name: 'תזרים 803' });
    let copy;
    const host = document.createElement('div');
    const hasModal = !!document.getElementById('modal-overlay');
    if (!hasModal) {
      host.innerHTML = '<div id="modal-overlay" class="hidden"><div class="modal"><h2 id="modal-title"></h2><div id="modal-body"></div><div id="modal-footer"></div></div></div>';
      document.body.appendChild(host);
    }
    try {
      let saved = 0;
      await W.openFlowWork({ onSaved: () => { saved += 1; } });
      const row = document.querySelector(`[data-flow="${fid}"]`);
      const type = (key, v) => { const i = row.querySelector(`[data-key="${key}"]`); i.value = v; i.dispatchEvent(new Event('input', { bubbles: true })); };
      assertEqual(row.querySelector('[data-key="workers"]').placeholder, '5', 'ברירת מחדל לתזרים מוצר');
      type('workers', '-2');
      document.getElementById('flow-work-save').click();
      for (let i = 0; i < 50 && row.querySelector('.qf-error').hidden; i += 1) await wait(20);
      assertOk(!row.querySelector('.qf-error').hidden && saved === 0, 'ערך שגוי לא נשמר');
      type('workers', '2');
      type('workMinutes', '90');
      document.getElementById('flow-work-save').click();
      for (let i = 0; i < 50 && !saved; i += 1) await wait(20);
      const flow = await db.flows.get(fid);
      assertEqual(`${flow.workers}/${flow.workMinutes}/${flow.name}`, '2/90/תזרים 803');
      copy = await D.duplicateFlow(fid, { name: 'עותק 803' });
      assertEqual((await db.flows.get(copy)).workMinutes, 90, 'העתקה');
      assertEqual(B.normalizeBackupFlow(flow, 0).workers, 2, 'גיבוי');
      assertEqual((await remapFksToSyncIds('flows', flow)).workMinutes, 90, 'סנכרון');
      await D.updateFlow(fid, { name: 'תזרים 803 ב' });
      assertEqual((await db.flows.get(fid)).workMinutes, 90, 'שינוי שם לא מוחק');
      let failed = '';
      await D.setFlowWork(fid, { workers: -1, workMinutes: 5 }).catch((e) => { failed = e.message; });
      assertOk(failed, 'ערך שלילי נדחה');
      await D.setFlowWork(fid, { workers: 3, workMinutes: '' });
      assertEqual((await db.flows.get(fid)).workers, 3, 'אפשר לרשום רק עובדים');
      await D.setFlowWork(fid, { workers: '', workMinutes: '' });
      assertEqual((await db.flows.get(fid)).workers, null, 'ריקון');
    } finally {
      for (const id of [fid, copy].filter(Boolean)) { await db.flowSteps.where('flowId').equals(id).delete(); await db.flows.delete(id); }
      await db.categories.delete(cid);
      document.getElementById('modal-overlay')?.classList.add('hidden');
      host.remove();
    }
  });

  await testAsync('עלות אמיתית: ממאזן ודוח מעסיק עד רצפה, שיוך הוצאה, יעד אישי ובדיקת מחיר', async () => {
    const D = await import('../js/db.js?v=822');
    const FD = await import('../js/finance-db.js?v=822');
    const P = await import('../js/payroll-import.js?v=822');
    const U = await import('../js/screens/true-cost-ui.js?v=822');
    const { remapFksToSyncIds } = await import('../js/sync/id-map.js?v=822');
    const until = async (fn, msg) => { for (let i = 0; i < 150; i += 1) { const v = await fn(); if (v) return v; await wait(30); } throw new Error(`לא קרה: ${msg}`); };
    // הכול מומצא. חודש רחוק, כדי לא להתנגש בבדיקות אחרות
    const month = '2018-04';
    const cid = await addCategory('קטגוריה 804');
    const a = await addProduct({ categoryId: cid, name: 'עוגה 804', unitPrice: 30, priceUnit: 'unit', rawMaterialsCost: 9, packagingCost: 1 });
    const b = await addProduct({ categoryId: cid, name: 'פלטה 804', unitPrice: 40, priceUnit: 'kg', rawMaterialsCost: 5, packagingCost: 1 });
    await db.products.update(a, { unitWeightKg: 1 });
    const fid = await D.createFlow({ categoryId: cid, name: 'תזרים 804' });
    await D.setFlowWork(fid, { workers: 2, workMinutes: 60 });
    const run = await db.productionRuns.add({ flowId: fid, date: `${month}-05`, status: 'completed' });
    const entries = [{ productId: a, quantity: 100, runId: run, date: `${month}-05` }, { productId: b, quantity: 100, runId: run, date: `${month}-05` }];
    const codes = ['804-1', '804-2', '804-3'];
    const imports = [];
    const box = document.createElement('div');
    document.body.appendChild(box);
    const oldTarget = await D.getTargetPct();
    try {
      for (const [i, category] of ['rent', 'energy', 'materials'].entries()) await FD.upsertFinanceAccount({ accountCode: codes[i], accountName: `חשבון ${i}`, category, behavior: i ? 'variable' : 'fixed' });
      imports.push((await FD.replaceFinanceImportBatch({ source: 'hashavshevet', reportType: 'trial_balance', periodStart: `${month}-01`, periodEnd: `${month}-30`,
        lines: codes.map((accountCode, i) => ({ accountCode, category: ['rent', 'energy', 'materials'][i], amount: [600, 400, 5000][i] })) })).importId);
      imports.push((await P.savePayrollImport({ employees: [{ employeeNo: '1', employerCost: 1000, hoursActual: 5 }] }, { month })).importId);

      const products = (await db.products.bulkGet([a, b])).map((p) => ({ ...p, categoryName: 'קטגוריה 804' }));
      const args = { entries, products, today: `${month}-30` };
      const show = async () => { box.innerHTML = await U.renderTrueCostPart(args); U.bindTrueCost(box); };
      let data = await U.loadTrueCosts(args);
      // עבודה 1000 ÷ 200 = 5, הוצאות 1000 ÷ 200 = 5
      assertEqual(data.rows.map((r) => r.full).join('/'), '20/16', 'רצפה');
      assertOk(data.check.ok && data.hasReports && data.utilization === 40, 'מתאזן מול הדוחות');

      // הסדר לפי עמדת המוצרים (כאן הפלטה לפני העוגה), עם כותרת לכל קטגוריה
      const C = await import('../js/catalog-order.js?v=822');
      const oldOrder = C.getCatalogOrder();
      try {
        C.setCatalogOrderForTests(C.buildCatalogOrder({ groups: [], allCategories: [{ id: 2, name: 'ב 804', products: [{ id: b, name: 'פלטה 804' }] }, { id: 1, name: 'א 804', products: [{ id: a, name: 'עוגה 804' }] }] }));
        const host = document.createElement('div');
        host.innerHTML = await U.renderTrueCostPart({ ...args, products: products.map((p) => ({ ...p, categoryName: p.id === b ? 'ב 804' : 'א 804' })) });
        assertEqual([...host.querySelectorAll('.tc-cat, .tc-item')].map((x) => x.dataset.tcId || x.textContent).join('|'), `ב 804|${b}|א 804|${a}`, 'סדר וכותרות');
      } finally {
        C.setCatalogOrderForTests(oldOrder);
      }
      await D.setTargetPct(15);
      await show();
      const item = () => box.querySelector(`[data-tc-id="${a}"]`);
      assertOk(item().textContent.includes('23.53'), 'מחיר מומלץ');
      item().querySelector('[data-tc-row]').click();
      const price = item().querySelector('[data-tc-price]');
      const ask = (v) => { price.value = v; price.dispatchEvent(new Event('input', { bubbles: true })); return item().querySelector('[data-tc-answer]').textContent; };
      assertOk(ask('25').includes('עומד ביעד') && ask('21').includes('מתחת ליעד') && ask('19').includes('מתחת לרצפה') && ask('12').includes('קו האדום'), 'בדיקת מחיר');

      const change = (el, v) => { el.value = v; el.dispatchEvent(new Event('change', { bubbles: true })); };
      change(item().querySelector('[data-tc-target]'), '20');
      await until(() => item().textContent.includes('₪25'), 'יעד אישי');
      assertEqual((await db.products.get(a)).targetMarginPct, 20);
      assertEqual((await db.products.get(a)).unitPrice, 30, 'המחיר לא השתנה');
      assertOk(!item().querySelector('.tc-detail').hidden, 'השורה נשארה פתוחה');

      assertEqual(box.querySelectorAll('[data-tc-assign]').length >= 2 && !box.querySelector('[data-tc-assign="804-3"]'), true, 'חומרים לא לשיוך');
      change(box.querySelector('[data-tc-assign="804-1"]'), 'product:פלטה 804');
      await until(async () => (await U.loadTrueCosts(args)).rows[1].full === 19, 'השכירות רק על הפלטה');
      data = await U.loadTrueCosts(args);
      assertEqual(data.rows[0].full, 17);
      assertOk(data.check.ok, 'עדיין מתאזן');
      const account = await db.financeAccountMap.where('accountCode').equals('804-1').first();
      assertEqual((await remapFksToSyncIds('financeAccountMap', account)).assignTo.name, 'פלטה 804', 'השיוך עובר בסנכרון לפי שם');
      await FD.upsertFinanceAccount({ accountCode: '804-1', accountName: 'חשבון', category: 'rent', behavior: 'fixed' });
      assertEqual((await db.financeAccountMap.get(account.id)).assignTo.name, 'פלטה 804', 'ייבוא נוסף לא מוחק שיוך');
      await wait(100);
    } finally {
      await D.setTargetPct(oldTarget);
      for (const id of imports) { await db.financeLines.where('importId').equals(id).delete(); await db.financeImports.delete(id); }
      await db.financeAccountMap.where('accountCode').anyOf(codes).delete();
      await db.productionRuns.delete(run);
      await db.flows.delete(fid);
      await db.products.bulkDelete([a, b]);
      await db.categories.delete(cid);
      box.remove();
    }
  });

  await testAsync('עמדת ספירת מלאי — רישום, סגירה ופתיחה, בלי לגעת במלאי', async () => {
    const C = await import('../js/stock-count.js?v=822');
    const U = await import('../js/screens/stock-count.js?v=822');
    const X = await import('../js/stock-count-export.js?v=822');
    const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
    const until = async (fn, what) => { for (let i = 0; i < 100; i += 1) { if (await fn()) return; await wait(50); } throw new Error(`לא קרה: ${what}`); };
    const box = document.createElement('div');
    document.body.appendChild(box);
    const cid = await db.categories.add({ name: 'קטגוריה 816', sortOrder: 990 });
    const pid = await db.products.add({ categoryId: cid, name: 'עוגה 816', unitPrice: 30, rawMaterialsCost: 10, packagingCost: 0, additionalCosts: 0, unitsPerCarton: 6, active: true, sortOrder: 1 });
    const mid = await db.rawMaterials.add({ name: 'קמח 816', unit: 'ק"ג', unitPrice: 100, packageWeightGrams: 25000, groupRole: 'raw', sortOrder: 1 });
    const stock = async () => JSON.stringify([await db.inventoryBalances.toArray(), await db.inventoryMovements.toArray(), await db.activeLots.toArray()]);
    const before = await stock();
    const oldConfirm = window.confirm;
    try {
      const head = await C.createStockCount({ name: 'בדיקה 816', date: '2026-12-31' });
      await U.renderStockCount(box);
      await until(() => box.querySelector('.sc-card'), 'מסך הספירה');
      box.querySelector('[data-cat$="קטגוריה 816"] [data-act=cat]')?.click();
      const row = () => [...box.querySelectorAll('.sc-row')].find((r) => r.textContent.includes('816'));
      await until(row, 'שורת המוצר');
      const type = (key, v) => { const i = row().querySelector(`[data-key=${key}]`); i.focus(); i.value = v; i.dispatchEvent(new Event('input', { bubbles: true })); return i; };
      const input = type('packs', '2+1');
      assertOk(row().querySelector('.sc-total').textContent.includes('18'), 'סה״כ מיד');
      type('open', '4');
      await until(async () => (await C.getCountItems(head.id)).some((i) => i.packs === '2+1' && i.open === '4'), 'שמירה אוטומטית');
      assertOk(input.isConnected, 'השדה לא צויר מחדש');
      type('open', '1,5');
      await wait(800);
      assertEqual((await C.getCountItems(head.id))[0].open, '4', 'קלט שגוי לא נשמר');
      document.activeElement.blur();

      const mat = (await C.loadCountCatalog()).find((d) => d.name === 'קמח 816');
      await C.saveCountItem(head.id, mat, { packs: '4' });
      await C.saveCustomItem(head.id, { name: 'נרות 816', section: 'other', unit: 'חבילה', qty: '3', price: '5' });
      const counted = async () => (await C.loadCountRows(await C.getStockCount(head.id), { details: true })).filter((r) => r.counted);
      assertEqual((await counted()).map((r) => `${r.name}:${r.total}:${r.value}`).join('|'), 'עוגה 816:22:220|קמח 816:100:400|נרות 816:3:15');

      // דף הבדיקות יושב ב-tests/, ולכן הספרייה נטענת מכאן ולא דרך loadXLSX
      if (!window.XLSX) await new Promise((ok, bad) => { const t = document.createElement('script'); t.src = '../js/vendor/xlsx.full.min.js'; t.onload = ok; t.onerror = bad; document.head.appendChild(t); });
      const { XLSX } = window;
      const spec = X.buildCountWorkbookSpec(head, await counted(), null);
      const wb = XLSX.read(XLSX.write(X.buildCountWorkbook(XLSX, spec), { bookType: 'xlsx', type: 'array' }), { type: 'array', cellFormula: true });
      assertEqual(wb.SheetNames.join('|'), 'סיכום|מוצרים|חומרי גלם|אחר');
      assertEqual(wb.Workbook.Views[0].RTL, true, 'מימין לשמאל');
      assertEqual(wb.Sheets['סיכום'].C8.v, 635, 'סה״כ בסיכום');

      await C.closeStockCount(head.id);
      await db.products.update(pid, { rawMaterialsCost: 99 });
      assertEqual((await counted())[0].value, 220, 'המחיר קפא בסגירה');
      let blocked = '';
      try { await C.saveCountItem(head.id, mat, { packs: '9' }); } catch (err) { blocked = err.message; }
      assertOk(blocked.includes('נסגרה'), 'ספירה סגורה לא משתנה');
      const next = await C.createStockCount({ name: 'הבאה 816', date: '2027-12-31' });
      assertEqual((await C.getCountItems(next.id)).map((i) => `${i.name}:${i.open || ''}`).join('|'), 'נרות 816:', 'פריט ידני חוזר בלי כמות');
      await C.deleteStockCount(next.id);
      await C.reopenStockCount(head.id);
      assertEqual((await counted())[0].value, 2178, 'אחרי פתיחה: מחיר עדכני');
      assertEqual(await stock(), before, 'המלאי לא השתנה');
    } finally {
      window.confirm = oldConfirm;
      box.remove();
      await wait(300);
      await db.settings.where('key').startsWith('stockCount.').delete();
      await db.products.delete(pid); await db.rawMaterials.delete(mid); await db.categories.delete(cid);
    }
  });

  await flushTests();
}
