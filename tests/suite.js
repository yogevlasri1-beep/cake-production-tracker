import * as StockCount from '../js/stock-count.js?v=820';
import { buildCountWorkbookSpec, sanitizeExportPrefs } from '../js/stock-count-export.js?v=820';
import { suggestCount } from '../js/screens/stock-count.js?v=820';
import { test, testAsync, assertEqual, assertOk, assertApprox, flushTests } from './runner.js?v=820';
import {
  isValidISODate, sanitizeQuantity, sanitizeMoney, sanitizeName, sanitizeRecipeQuantity, roundMoney,
  sanitizeProductId,
} from '../js/validators.js?v=820';
import {
  pct, pctDisplay, computeProductionTotals, computeReportRows,
  computeProcessSummary, weekRange, monthRange, sumEntryQuantities,
  qtyForCategoryOnDate, addDaysISO, simulateMergeEntries, sumEntriesForProducts,
  auditProductionData, sumCategoryTotals, buildProductMap, sortProductsForReport,
  isWasteProductionRecord, metricsProductionValueBreakdown, productLineValue,
  computeProductProfitability, LOW_MARGIN_PCT, findStaleOpenRuns, suggestRunFinishTime,
} from '../js/calc.js?v=820';
import {
  errorMessageOf, shouldIgnoreClientError, clientErrorFingerprint, buildClientErrorRow, groupClientErrors,
} from '../js/error-reporter.js?v=820';
import { parseDate, parseQuantity, detectAndParse, parseImportFile } from '../js/import.js?v=820';
import { enrichBackupData, summarizeBackupData, formatBackupSummary, countBackupRuns, describeBackupRestorePreview } from '../js/backup.js?v=820';
import {
  UNAMBIGUOUS_SUPPLIER_LINKS,
  planSupplierLinkRepair,
  applySupplierLinkRepair,
  hasNumericSupplierId,
} from '../js/repair-supplier-links.js?v=820';
import {
  buildSupabaseRestUrl,
  buildSupabaseHeaders,
  parseSupabaseBackupRow,
  normalizeSupabaseUrl,
  isPrimaryBackupDevice,
  canUploadToSupabase,
} from '../js/supabase-backup.js?v=820';
import { isAutoBackupDue, shouldSaveLastLocalCopy } from '../js/backup-service.js?v=820';
import {
  backupKindLabel,
  catalogDriftWarning,
  catalogHealthFromCounts,
  isPinnedBackupKind,
  isProtectedBackupFileName,
  isProtectedBackupKind,
  mergeRestorePoints,
  protectedBackupFileName,
  safetyKindForAction,
  selectBackupsToPrune,
} from '../js/backup-guard.js?v=820';
import { inspectCatalogDuplicates, formatCatalogDuplicateWarning, isCatalogUnsafe } from '../js/data-health.js?v=820';
import {
  pickStableSyncId,
  buildStableIdIndexFromCloud,
  lookupStableCloudId,
  claimStableCloudId,
  catalogRowsFromCloud,
} from '../js/sync/catalog-identity.js?v=820';
import {
  inferCategoryGroupName,
  planMissingCategoryGroupRestore,
  planKnownCategoryGroupRenames,
  localCategoriesForGroupChildren,
  shouldReplaceGroupName,
} from '../js/sync/category-groups-repair.js?v=820';
import {
  inferRecipeCategoryName, canonicalRecipeCategoryId, categoryNameForRecipe,
  planMissingRecipeCategoryRestore, planMissingRecipeGroupRestore,
  planRecipeCategoryTwinRetarget, planEnsureLiveRestoredRecipeCatalog,
  planRecipeLocalCategoryRemap, planAssignLocalRecipesToRestoredCategories,
  assignOrphanRecipesToCategories, filterRestoredRecipeCatalogLayout,
  planExtraLocalRecipeCatalogRows, canonicalUserCategoryName,
  buildRecipesCatalogLayout, countLayoutRecipes, planRecipeCategoryHomeRemap,
} from '../js/sync/recipe-catalog-repair.js?v=820';
import {
  RESTORE_LOCK_KEY,
  RESTORE_LOCK_TTL_MS,
  OTHER_DEVICE_STALE_MS,
  deviceHeartbeatKey,
  restoreLockIsActive,
  isRestoreLockHolder,
  planRestoreLockAcquire,
  planRestoreLockRelease,
  planLiveSyncDuringRestoreLock,
  otherDeviceWroteAfterLock,
  latestOtherDeviceAt,
  formatRestoreModeWarning,
  cloudTableWipePath,
} from '../js/sync/restore-lock.js?v=820';
import { shouldBlockViewerWrite, VIEWER_USER_INPUT_WINDOW_MS } from '../js/sync/viewer-mode.js?v=820';
import { diffLocalToCloud, classifyLeftover } from '../js/sync/leftovers.js?v=820';
import { shouldRescueDeferredUpsert, uniqueDeferredOps, shouldDeferRemoteRaceOp, shouldRepushUnsyncedLogRow, shouldRunProductionSelfCheck, PRODUCTION_SELF_CHECK_INTERVAL_MS } from '../js/sync/remote-race.js?v=820';
import { normalizeRecipeImportKey, resolveRecipeBaking, normalizeBakingProfileFields, computePricePerKg, computePackagePrice, packageWeightKgFromGrams, packageWeightGramsFromKg, rawMaterialPricingFromPerKg, normalizeMaterialKey, pickHighestPricedMaterial, pickRecipeDefaultMaterial, buildMaterialsByNameKey, resolveRecipeIngredientMaterial, computeIngredientLineCost, computeRecipeMaterialsCostFiltered, getIngredientPriceSource, isProductRecipesCostSource, getMaterialPurchasePricePerKg, getMaterialEffectivePricePerKg, isFreeMaterial, getRecipeProductYieldInfo, scaleRecipeIngredientsForProductCount, recipeScaleRatioForProductCount, scaleRecipeIngredients, scaleIngredientsToTargetGrams, recipeTotalWeightGrams, buildRecipePortionPresetFields, formatSubdivisionWeight, gramsFromSubdivisionKg, buildMergedMaterialSynonyms, materialFieldFillPatch, shouldPreserveMaterialAsSupplierOffer, classifyMaterialsForMerge, pickMergeRecipeDefaultId, getMaterialPortionProductIds, buildProductProfileCompleteness, inferAllergensFromName, sanitizeProductAllergenIds, sanitizeProductAllergensMode, productAllergenLabel, formatProductShelfLife, resolveProductShelfLifeFields, resolveProductStorageConditionId, productStorageConditionLabel, inferRawMaterialSupplierRole, sanitizeSku, sanitizeMaterialNotes, sanitizeMinOrderQty, materialMatchesSearch, sanitizeBarcode, sanitizeMaterialBarcodes, getMaterialBarcodes, sameNumericId, compareSupplierCategories, isUntaggedRecipeVersionId, sameRecipeVersionId, homeRecipeVersionId, ingredientBelongsToRecipeVersion, planRecipeVersionIngredientRepair, addMaterialUsageToMap, formatMaterialUsageQty, groupMaterialUsageByCategory, isFullRecipeCompositionWeight, resolveRecipeUsagePerUnitGrams } from '../js/kitchen-db.js?v=820';
import { materialLastUpdatedAt, packUnitsFromUsageQty, pickDefaultSupplierOffer, buildSupplierUsageOrderRows, formatWhatsAppUsageOrderText, normalizeWhatsAppPhone, buildWhatsAppSendUrl, listSupplierWhatsAppContacts, planMaterialMerge, isEmptyMaterialRow, looksLikeRecipeTextNotMaterial, clusterMaterialRows, sanitizeSkuVariants, getMaterialSkuLines, sanitizeKgPerLiter, getMaterialPricePerLiter, pricePerKgFromPerLiter, OIL_KG_PER_LITER } from '../js/kitchen-db.js?v=820';
import { formatDateTime, formatDate, todayISO, todayDateButtonHTML, wrapDateInputWithToday, bindTodayDateButtons } from '../js/utils.js?v=820';
import { shouldApplyRemote, orderedCollections, COLLECTION_TABLE, SYNC_ORDER, isSyncCollection, rowFingerprint, rowDedupeFingerprint, catalogMatchKey, buildCatalogNameMaps, POLYMORPHIC_FKS, ARRAY_FKS, OWNED_CHILD_COLLECTIONS, FLOW_TEMPLATE_PURGE_COLLECTIONS, shouldRetargetChildOnParentDedupe } from '../js/sync/collections.js?v=820';
import { applyCloudFirstToCloudRow, canUploadLocalDatabase, CLOUD_CUTOVER_KEY, CLOUD_RESTORE_PULL_VERSION, cloudCutoverMarkerPresent, cloudRestoreMarkerPresent, cutoverRowUpdatedAt, entriesWithLocalProducts, isCloudFirstEnabled, localDatabaseHasRecords, mergeCatalogRecord, pickProductionProductId, planAdoptCloudFirst, planAppendOnlyPush, planCloudFirstCutover, planCloudJoin, planRestoreJoin, planCutoverSnapshot, planCloudFirstWrite, planDemoteForeignCutover, planLiveSyncAlwaysOn, planLiveSyncTick, planRestoreBackupReplaceCloud, planManualLiveSync, planPullToRefresh, planPullToRefreshGesture, pullToRefreshRubberPx, PULL_TO_REFRESH_THRESHOLD_PX, formatManualLiveSyncToast, planReleaseStaleHoldPulls, FULL_PULL_INTERVAL_MS, HIDDEN_PULL_INTERVAL_MS, PRODUCTION_PULL_INTERVAL_MS, planProductionHistoryPull, planProductionHistoryUpload, planProductionLabelPush, PRODUCTION_HISTORY_COLLECTIONS, PRODUCTION_LABEL_VERSION, PRODUCTION_PULL_VERSION, PRODUCTION_REPUSH_VERSION, cloudUpdatedAtForSentHistory, localISODate, planRecentProductionRepush, recentProductionDateFloor, recentProductionPullSince, shouldRepushRecentProductionRow, toCloudUpdatedAt, planReaderSync, planReaderQueueSend, planReaderCloudWrite, formatReaderSyncStatus, planReaderBlockedDanger } from '../js/sync/cloud-first.js?v=820';
import { nestedScrollTopBetween, eventClientPoint, shouldIgnorePtrTarget, planPtrFingerMove, PTR_PULL_START_PX } from '../js/pull-to-refresh.js?v=820';
import { CATALOG_ALL_CAT, isCatalogAllCat, resolveSupplierMatCat, catalogFilterCatId, catalogItemMissingPrice } from '../js/screens/suppliers.js?v=820';
import { supplierCategoryRoleKey, classifyLiveSyncError, formatLiveSyncErrorForUi, isCloudWipeAllowed, PULL_PAGE_SIZE, buildCollectionPullPath, PULL_OVERLAP_MS, PULL_UNMEASURED_OVERLAP_MS, incrementalPullSince, noteServerClock, getServerClockOffsetMs, syncNowISO, collapseQueueItems, isLocalOnlySetting } from '../js/supabase-sync.js?v=820';
import {
  AUTH_RECONNECT_MESSAGE,
  jwtExpiryMs,
  sessionNeedsRefresh,
  isTransientAuthError,
  canOpenAppWithStoredSession,
  parseOAuthRedirect,
  buildGoogleAuthorizeUrl,
  oauthRedirectUrl,
} from '../js/auth.js?v=820';
import {
  fetchWithTimeout,
  AUTH_FETCH_TIMEOUT_MS,
  SYNC_FETCH_TIMEOUT_MS,
} from '../js/fetch-timeout.js?v=820';
import {
  parsePackageWeightGrams, isSkipSheetName, detectSupplierSheetFormat, parseSupplierSheetRows,
  parseQuantityUnit, detectHeaderlessPriceListFormat, parseHeaderlessPriceListRows,
  detectImportPriceBasis, applyImportPriceBasis, previewImportPriceBasis,
  analyzeImportPriceBasis, flagImportEntriesForReview,
  PRICE_BASIS_PACKAGE, PRICE_BASIS_PER_KG,
} from '../js/supplier-import.js?v=820';
import { parseRecipesFromDocumentXml } from '../js/recipe-import.js?v=820';
import { normalizeImportUnit } from '../js/recipe-import.js?v=820';
import { normalizeRecipeUnitKind, buildRecipeLayout } from '../js/kitchen-db.js?v=820';
import { productUnitCost, productProductionCost } from '../js/calc.js?v=820';
import {
  looseInvoiceName, normalizeSku, guessPriceBasis, extractPackageKgFromName,
  invoiceComparablePrices, compareInvoicePrice, scoreMaterialMatch,
  suggestMaterialMatches, suggestSupplierMatches, planMaterialUpgrade,
  isFirstMaterialScan, buildReviewedLine,
  isUnknownInvoiceSupplier, proposeSupplierFromInvoice, buildSupplierNotesFromInvoice,
  collectMaterialUpgradeFromLine, findExistingSupplierForInvoice,
  computeInvoicePricePreview, guessMaterialKindFromLine, resolveInvoiceCategoryId,
  priceBasisLabel, materialKindLabel, planInvoicePriceUpdate, isNewSkuForMaterial, invoiceLineReceiveQty, invoiceReceivePlan,
  findDuplicateInvoiceScan,
} from '../js/invoice-match.js?v=820';
import { catalogForAi, invoiceParsePrompt, GEMINI_INVOICE_MODEL, GEMINI_INVOICE_FALLBACK_MODELS, geminiGenerateContentUrl, formatGeminiInvoiceError, isGeminiCapacityError, shouldTryNextGeminiModel, generateGeminiInvoiceJson, parseMaterialGroupResponse, suggestMaterialGroups, normalizeParsedInvoice } from '../js/invoice-ai.js?v=820';
import { isFlowsReportType, isManagerReportType, normalizeReportType, groupRunsByFlow, filterProductionHistoryEntries, productIdsForHistoryScope, sortProductionHistoryEntries, managerRecordInDateRange, filterManagerTasksByRange, buildPnlDailyRows, sumProcessSummaryQty } from '../js/screens/reports.js?v=820';
import { runStepsAllCompleted, findNextIncompleteStepIndex, parseNumericBatchNumber, computeNextBatchNumber, isProductWasteCategory, isWasteProductionEntry, computeRunMetrics, PRODUCT_WASTE_CATEGORY_NAME, uniqueProductsByName, uniqueFlowsByName, productsForFlowRun, categoryIdsForFlowRun, relatedSizeCategories, categoriesForFlowLayout, productMatchesFlowName, productsMatchingFlowName, idsEqual, idKey, mapGetById, buildFlowAliasLookup, canonicalFlowIdForRun, flowIdsForCanonical, buildProductsCatalogLayout, findLayoutCategory, overviewFlowsFromRows, uniqueHistoryFlowOptions } from '../js/db.js?v=820';
import {
  formatProcessBatchCode, isProcessBatchCode, julianDayCode, processRemainingKg,
  foldStepWeights, processFlowConflict, processStepLosesWeight, resolveEndQuantities, resolveNamedRow,
  validateProcessWeights, yieldOutsideBand, yieldPercent, rollingCostPerKg, kgFromOutputPercent,
} from '../js/process-materials-math.js?v=820';
import { resolvePortionRefs } from '../js/portion-resolve.js?v=820';
import { portionProductPickerItems, portionProductMatches } from '../js/portion-product-picker.js?v=820';
import { collectRecentLots, recentLotsFor } from '../js/recent-lots.js?v=820';
import { buildTraceGraph, traceQuery, batchReport, splitLotText, supplierLotsOfRun } from '../js/trace-chain.js?v=820';
import { haccpRoleLabel, HACCP_STEPS, evaluateCcpDecisionTree, formatCriticalLimit, haccpMonitorMethodLabel, haccpMonitorFrequencyLabel, haccpProductDispositionLabel, haccpVerificationMethodLabel, haccpVerificationFrequencyLabel, haccpDocKindLabel, haccpDocFormatLabel, haccpPrpTopicLabel, haccpPrpStatusLabel, HACCP_PRP_TOPICS, haccpMonitorLogResultLabel, buildHaccpTeamRoleCoverage } from '../js/haccp-db.js?v=820';
import { buildHaccpPlanPrintHtml } from '../js/haccp-print.js?v=820';
import { WORKSPACES } from '../js/workspaces.js?v=820';
import {
  emptyPlant,
  seedDepartments,
  mergePlant,
  shiftDepartment,
  placeDepartment,
  addPlantItem,
  setPlantItemDone,
  donePlantItems,
  openPlantByDepartment,
  activeItems,
  departmentOrder,
  maintenanceUrgency,
  completeMaintenance,
  summarizePlant,
  menuHintFromSummary,
  normalizePlant,
  intervalLabel,
} from '../js/plant-db.js?v=820';
import { userRoleLabel, userStatusLabel } from '../js/auth.js?v=820';
import { sanitizeAuditPayload, auditActionLabel, auditEntityLabel, formatAuditSnapshotSummary } from '../js/audit.js?v=820';
import {
  serializeCell, rowsToAoa, uniqueSheetName, listDataTables, buildDataTablesWorkbookSpec, DATA_TABLE_LABELS,
} from '../js/data-tables-export.js?v=820';
import { resolveDownloadFilename } from '../js/download.js?v=820';
import {
  allowedWorkspaces, canAccessWorkspace, canAccessScreen, canAccessHaccpStep, canAccessRecipeTab, canAccessBackupFull, canManageAccounts,
  canEditRecipes, canManageFlows, canAdjustInventory,
  sanitizeWorkspaceAccess, defaultWorkspacesForRole, workspaceLabel,
} from '../js/permissions.js?v=820';
import { lotTraceEmptyHint } from '../js/lot-trace.js?v=820';
import { pendingAccountsHint, applyPendingAccountsBadge } from '../js/pending-accounts.js?v=820';
import {
  signedAmountForCategory,
  requireManualPeriod,
  assertImportLineBudget,
  backupHasFinanceTables,
  parseFinanceAmount,
  incomeTotal,
  expenseTotal,
  profitTotal,
  confirmFinanceRestoreWipe,
  FINANCE_BACKUP_KEYS,
  FINANCE_IMPORT_HARD_MAX_LINES,
  FINANCE_CATEGORIES,
  FINANCE_RESTORE_WIPE_QUESTION,
} from '../js/finance-db.js?v=820';
import {
  detectCsvEncoding,
  parseCsvText,
  guessColumnMapping,
  extractMappedLines,
  uniqueAccountsFromLines,
  mappingHasRequiredRoles,
  mergeColumnMappingByReportType,
  FINANCE_COLUMN_ROLES,
  FINANCE_ENCODINGS,
} from '../js/finance-import.js?v=820';

export async function runAllTests() {
  /* validators */
  /* שיוך מנה למוצרים — חיפוש בכל המוצרים */
  test('שיוך מנה — כל המוצרים ברשימה, המסומנים למעלה', () => {
    const products = [
      { id: 1, name: 'שטרודל פרג 30 סמ', categoryId: 10, active: true },
      { id: 2, name: 'מאפינס שוקולד', categoryId: 11, active: true },
      { id: 3, name: 'קראנץ שוקולד', categoryId: 12, active: true },
      { id: 4, name: 'עוגה ישנה', categoryId: 12, active: false },
      { id: 5, name: 'בורקס ישן', categoryId: 12, active: false },
    ];
    const items = portionProductPickerItems(products, {
      selectedIds: [3, 5],
      categories: [{ id: 10, name: 'שטרודל 30' }, { id: 11, name: 'מאפינס' }, { id: 12, name: 'קראנץ' }],
    });
    assertEqual(items.map((i) => i.id).join(','), '5,3,2,1', 'מסומנים קודם, ואז לפי א״ב; לא פעיל שלא סומן לא מוצג');
    assertOk(items[0].inactive && items[0].checked, 'מוצר לא פעיל שכבר משויך נשאר ברשימה');
    assertEqual(items.find((i) => i.id === 2).categoryName, 'מאפינס');
  });
  test('שיוך מנה — חיפוש לפי כמה מילים, שם וקטגוריה', () => {
    assertOk(portionProductMatches('שטרודל גבינה 30 שטרודל 30', 'שטרודל 30'));
    assertOk(portionProductMatches('קראנץ שוקולד קראנץ', 'שוקולד'));
    assertOk(!portionProductMatches('מאפינס תפוז מאפינס', 'שוקולד'));
    assertOk(portionProductMatches('מאפינס תפוז', '  '), 'חיפוש ריק מציג הכל');
    assertOk(portionProductMatches('קראנץ מנגט', 'קראנץ" מנגט'), 'מתעלם מגרשיים');
  });
  test('isValidISODate — תקין', () => assertOk(isValidISODate('2026-06-11')));
  test('isValidISODate — לא תקין', () => assertOk(!isValidISODate('2026-13-01')));
  // ---- שינויים שנשארו רק במכשיר ----
  test('diffLocalToCloud — שדה ששונה', () => assertEqual(diffLocalToCloud({ id: 1, name: 'א', updatedAt: 'x' }, { name: 'ב', updatedAt: 'y' }).join(), 'name'));
  test('diffLocalToCloud — null מול ריק מול חסר = זהה', () => assertEqual(diffLocalToCloud({ note: null, tag: '' }, { tag: null }).length, 0));
  test('diffLocalToCloud — תווית שקיימת רק בענן לא נחשבת', () => assertEqual(diffLocalToCloud({ qty: 2 }, { qty: 2, productName: 'עוגה' }).length, 0));
  test('diffLocalToCloud — מזהה שלא תורגם לא נחשב', () => assertEqual(diffLocalToCloud({ runId: 5 }, { runId: 'uuid' }, ['runId']).length, 0));
  test('diffLocalToCloud — שדות עזר ו-null בתוך רשימה לא נחשבים', () => assertEqual(diffLocalToCloud(
    { materials: [{ id: 'a', name: 'קמח', rawMaterialId: 184, quantity: 50 }] },
    { materials: [{ id: 'a', name: 'קמח', rawMaterialId: 184, quantity: 50, rawMaterialIdSid: 'uuid', pullFlowId: null, sourceFlowName: null }] },
  ).length, 0));
  test('diffLocalToCloud — שינוי כמות בתוך רשימה כן נחשב', () => assertEqual(diffLocalToCloud(
    { materials: [{ id: 'a', quantity: 40 }] }, { materials: [{ id: 'a', quantity: 50, rawMaterialIdSid: 'u' }] },
  ).join(), 'materials'));
  test('classifyLeftover — בלי מזהה ענן = חדש', () => assertEqual(classifyLeftover({ meta: null }), 'new'));
  test('classifyLeftover — חסר בענן', () => assertEqual(classifyLeftover({ meta: { syncId: 's' }, cloud: null }), 'missing'));
  test('classifyLeftover — נמחק בענן לא מוחזר', () => assertEqual(classifyLeftover({ meta: { syncId: 's' }, cloud: { deleted_at: 'x' }, diffFields: ['a'] }), null));
  test('classifyLeftover — ענן לא השתנה מאז = שונה במכשיר', () => assertEqual(classifyLeftover({ meta: { syncId: 's', updatedAt: '2026-12-18T10:00:00Z' }, cloud: { updated_at: '2026-12-18T10:00:00Z' }, diffFields: ['a'] }), 'changed'));
  test('classifyLeftover — ענן עודכן אחרי = לא נוגעים', () => assertEqual(classifyLeftover({ meta: { syncId: 's', updatedAt: '2026-12-18T10:00:00Z' }, cloud: { updated_at: '2026-12-18T11:00:00Z' }, diffFields: ['a'] }), 'cloud-newer'));

  // ---- צפייה בלבד ----
  test('shouldBlockViewerWrite — צופה אחרי לחיצה נחסם', () => assertEqual(shouldBlockViewerWrite({ readOnly: true, collection: 'products', lastUserInputAt: 1000, now: 2000 }), true));
  test('shouldBlockViewerWrite — משתמש רגיל לא נחסם', () => assertEqual(shouldBlockViewerWrite({ readOnly: false, collection: 'products', lastUserInputAt: 1000, now: 2000 }), false));
  test('shouldBlockViewerWrite — כתיבה מהענן לא נחסמת', () => assertEqual(shouldBlockViewerWrite({ readOnly: true, applyingRemote: true, collection: 'products', lastUserInputAt: 1000, now: 2000 }), false));
  test('shouldBlockViewerWrite — תיקון אוטומטי בלי לחיצה לא נחסם', () => assertEqual(shouldBlockViewerWrite({ readOnly: true, collection: 'products', lastUserInputAt: 1000, now: 1000 + VIEWER_USER_INPUT_WINDOW_MS + 1 }), false));
  test('shouldBlockViewerWrite — הגדרות מקומיות לא נחסמות', () => assertEqual(shouldBlockViewerWrite({ readOnly: true, collection: 'settings', lastUserInputAt: 1000, now: 1500 }), false));

  // ---- בדיקה עצמית של הסנכרון: בפתיחה ובכל חזרה, לא יותר מפעם ב-10 דקות ----
  test('shouldRunProductionSelfCheck — פעם ראשונה רצה', () => assertEqual(shouldRunProductionSelfCheck({ lastAt: 0, now: 1000 }), true));
  test('shouldRunProductionSelfCheck — באמצע ריצה לא רצה שוב', () => assertEqual(shouldRunProductionSelfCheck({ running: true, lastAt: 0 }), false));
  test('shouldRunProductionSelfCheck — אחרי 5 דקות לא', () => assertEqual(shouldRunProductionSelfCheck({ lastAt: 1000, now: 1000 + 5 * 60000 }), false));
  test('shouldRunProductionSelfCheck — אחרי 10 דקות כן', () => assertEqual(shouldRunProductionSelfCheck({ lastAt: 1000, now: 1000 + PRODUCTION_SELF_CHECK_INTERVAL_MS }), true));

  // ---- התראה על חשבונות ממתינים (רק למנהל) ----
  test('pendingAccountsHint — 0 → טקסט רגיל', () => assertEqual(pendingAccountsHint(0), 'יצירת חשבונות והרשאות עמדות'));
  test('pendingAccountsHint — 1', () => assertEqual(pendingAccountsHint(1), 'עובד 1 ממתין לאישור'));
  test('pendingAccountsHint — 3', () => assertEqual(pendingAccountsHint(3), '3 עובדים ממתינים לאישור'));
  test('applyPendingAccountsBadge — מופיע ונעלם', () => {
    const doc = document.implementation.createHTMLDocument('t');
    doc.body.innerHTML = `<button id="workspace-menu-btn">☰</button>
      <button class="workspace-menu-item" data-workspace="accounts"><small class="workspace-menu-hint">x</small></button>`;
    applyPendingAccountsBadge(2, doc);
    assertEqual(doc.querySelector('.menu-pending-badge')?.textContent, '2');
    assertOk(doc.querySelector('.workspace-menu-hint').classList.contains('workspace-menu-hint--alert'));
    applyPendingAccountsBadge(12, doc);
    assertEqual(doc.querySelectorAll('.menu-pending-badge').length, 1);
    assertEqual(doc.querySelector('.menu-pending-badge').textContent, '9+');
    applyPendingAccountsBadge(0, doc);
    assertEqual(doc.querySelector('.menu-pending-badge'), null);
    assertEqual(doc.querySelector('.workspace-menu-hint').textContent, 'יצירת חשבונות והרשאות עמדות');
    assertOk(!doc.querySelector('.workspace-menu-hint').classList.contains('workspace-menu-hint--alert'));
  });
  test('sanitizeQuantity — שלם חיובי', () => assertEqual(sanitizeQuantity('50'), 50));
  test('sanitizeQuantity — דוחה 0', () => assertEqual(sanitizeQuantity('0'), null));
  test('sanitizeQuantity — דוחה שלילי', () => assertEqual(sanitizeQuantity('-3'), null));
  test('sanitizeQuantity — מעגל', () => assertEqual(sanitizeQuantity('12.7'), 13));
  test('sanitizeMoney — שלילי → 0', () => assertEqual(sanitizeMoney(-5), 0));
  test('sanitizeMoney — עיגול', () => assertApprox(sanitizeMoney('10.556'), 10.56));
  test('sanitizeName — ריק', () => assertEqual(sanitizeName('   '), null));
  test('sanitizeName — תקין', () => assertEqual(sanitizeName('  שטרודל  '), 'שטרודל'));

  test('isProductRecipesCostSource — manual/recipes', () => {
    assertOk(isProductRecipesCostSource({}));
    assertOk(!isProductRecipesCostSource({ rawMaterialsCostSource: 'manual' }));
    assertOk(isProductRecipesCostSource({ rawMaterialsCostSource: 'recipes' }));
    assertOk(isProductRecipesCostSource({ rawMaterialsCostSource: 'invalid' }));
  });

  test('buildProductProfileCompleteness — חובה מול רשות', () => {
    const empty = buildProductProfileCompleteness({
      product: { unitPrice: 0, priceUnit: 'unit' },
      components: [],
      linkedRecipes: [],
      bakingProfile: null,
      totalWeightGrams: 0,
      portionPresets: [],
      linkedFlows: [],
    });
    assertOk(empty.percent < 100);
    assertOk(empty.missingRequired.some((i) => i.id === 'composition'));
    assertOk(empty.missingRequired.some((i) => i.id === 'price'));
    assertOk(empty.missingRequired.some((i) => i.id === 'baking'));
    assertOk(!empty.missingRequired.some((i) => i.id === 'packaging'));
    assertOk(!empty.missingRequired.some((i) => i.id === 'allergens'));
    assertOk(!empty.missingRequired.some((i) => i.id === 'shelf_life'));

    const ready = buildProductProfileCompleteness({
      product: {
        unitPrice: 25,
        priceUnit: 'kg_units',
        unitWeightKg: 0.8,
        packagingMaterialId: 1,
        unitsPerCarton: 12,
        shelfLife: '5 ימים',
        storageConditions: 'קירור',
      },
      components: [{ kind: 'recipe', recipeId: 1 }],
      linkedRecipes: [{ id: 1, name: 'בצק' }],
      bakingProfile: { id: 2, name: 'תנור 180' },
      totalWeightGrams: 800,
      portionPresets: [{ id: 9, name: 'מנת קרם' }],
      linkedFlows: [{ flow: { id: 3 } }],
      allergenIds: ['gluten', 'eggs'],
    });
    assertEqual(ready.percent, 100);
    assertOk(ready.ready);
    assertEqual(ready.missingRequired.length, 0);
    assertOk(ready.items.find((i) => i.id === 'portion_presets')?.done);
    assertOk(ready.items.find((i) => i.id === 'allergens')?.done);
    assertOk(ready.items.find((i) => i.id === 'shelf_life')?.done);
  });

  test('inferAllergensFromName — רמזי עברית', () => {
    assertOk(inferAllergensFromName('קמח חיטה').includes('gluten'));
    assertOk(inferAllergensFromName('חמאה 82%').includes('milk'));
    assertOk(inferAllergensFromName('ביצים גדולות').includes('eggs'));
    assertOk(inferAllergensFromName('טחינה גולמית').includes('sesame'));
    assertEqual(inferAllergensFromName('סוכר לבן').length, 0);
    assertEqual(inferAllergensFromName('מרגרינה מחמאה').includes('milk'), false, 'מחמאה אינה חמאה');
    assertEqual(inferAllergensFromName('ממרח חלבה').includes('milk'), false, 'חלבה אינה חלב');
    assertEqual(inferAllergensFromName('אבקת חלבון ביצה').includes('milk'), false, 'חלבון אינו חלב');
    assertOk(inferAllergensFromName('אבקת חלבון ביצה').includes('eggs'));
    assertOk(inferAllergensFromName('אבקת חלב').includes('milk'));
    assertOk(inferAllergensFromName('חלבה עם חמאה').includes('milk'));
  });

  test('sanitizeProductAllergenIds / mode / label', () => {
    assertEqual(
      sanitizeProductAllergenIds(['gluten', 'eggs', 'bogus', 'gluten']).join(','),
      'gluten,eggs',
    );
    assertEqual(sanitizeProductAllergensMode('manual'), 'manual');
    assertEqual(sanitizeProductAllergensMode('anything'), 'auto');
    assertOk(productAllergenLabel('milk').includes('חלב'));
  });

  test('חיי מדף ותנאי אחסון — פורמט ופירוש', () => {
    assertEqual(formatProductShelfLife(5, 'day'), '5 ימים');
    assertEqual(formatProductShelfLife(1, 'day'), '1 יום');
    assertEqual(formatProductShelfLife(3, 'month'), '3 חודשים');
    assertEqual(formatProductShelfLife(1, 'year'), '1 שנה');
    assertEqual(formatProductShelfLife('', 'day'), '');
    assertEqual(productStorageConditionLabel('cool'), 'קירור');

    const fromStructured = resolveProductShelfLifeFields({
      shelfLifeValue: 7, shelfLifeUnit: 'day', shelfLife: 'ignore',
    });
    assertEqual(fromStructured.value, 7);
    assertEqual(fromStructured.unit, 'day');

    const fromText = resolveProductShelfLifeFields({ shelfLife: '14 ימים בקירור' });
    assertEqual(fromText.value, 14);
    assertEqual(fromText.unit, 'day');

    assertEqual(resolveProductStorageConditionId({ storageConditionId: 'frozen' }), 'frozen');
    assertEqual(resolveProductStorageConditionId({ storageConditions: 'קירור' }), 'cool');
    assertEqual(resolveProductStorageConditionId({ storageConditions: 'הקפאה עמוקה' }), 'frozen');
  });

  test('computePricePerKg — 1kg package', () => assertApprox(computePricePerKg(25, 1000), 25));
  test('computePricePerKg — 500g package', () => assertApprox(computePricePerKg(10, 500), 20));
  test('computePricePerKg — missing weight', () => assertEqual(computePricePerKg(10, null), null));

  test('computePackagePrice — 25/kg × 1kg', () => assertApprox(computePackagePrice(25, 1), 25));
  test('computePackagePrice — 20/kg × 0.5kg', () => assertApprox(computePackagePrice(20, 0.5), 10));
  test('computePackagePrice — missing qty', () => assertEqual(computePackagePrice(20, null), null));

  test('packageWeightKgFromGrams — 1000g', () => assertApprox(packageWeightKgFromGrams(1000), 1));
  test('packageWeightGramsFromKg — 2.5kg', () => assertApprox(packageWeightGramsFromKg(2.5), 2500));

  test('packUnitsFromUsageQty — עיגול כלפי מעלה להזמנה', () => {
    assertEqual(packUnitsFromUsageQty(100, 25000), 4);
    assertEqual(packUnitsFromUsageQty(50, 25000), 2);
    assertEqual(packUnitsFromUsageQty(90, 25000), 4);
    assertEqual(packUnitsFromUsageQty(1, 25000), 1);
    assertEqual(packUnitsFromUsageQty(100, null), null);
  });

  test('buildSupplierUsageOrderRows — ספק ברירת מחדל ויח\' אריזה', () => {
    const rows = buildSupplierUsageOrderRows(
      [{ name: 'קמח', totalQty: 100, unitKind: 'kg', rawMaterialId: 2 }],
      {
        materials: [
          { id: 1, name: 'קמח', supplierId: 10, packageWeightGrams: 25000, unitPrice: 50, isRecipeDefault: false },
          { id: 2, name: 'קמח', supplierId: 11, packageWeightGrams: 25000, unitPrice: 75, isRecipeDefault: true },
        ],
        suppliers: [
          { id: 10, name: 'ספק א' },
          { id: 11, name: 'ספק ב' },
        ],
      },
    );
    assertEqual(rows.length, 1);
    assertEqual(rows[0].defaultSupplierName, 'ספק ב');
    assertEqual(rows[0].packUnits, 4);
    assertEqual(rows[0].packKg, 25);
    const wa = formatWhatsAppUsageOrderText({ periodLabel: 'השבוע', rows, greeting: 'week' });
    assertOk(wa.includes('קמח'));
    assertOk(wa.includes('שבוע טוב'));
    assertOk(wa.includes('תודה רבה'));
    assertOk(wa.includes('4 יח'));
    const picked = pickDefaultSupplierOffer([
      { id: 1, supplierId: 10, isRecipeDefault: false },
      { id: 2, supplierId: 11, isRecipeDefault: true },
    ]);
    assertEqual(picked.id, 2);
  });

  test('normalizeWhatsAppPhone וקישור שליחה', () => {
    assertEqual(normalizeWhatsAppPhone('050-1234567'), '972501234567');
    assertEqual(normalizeWhatsAppPhone('+972 50-123-4567'), '972501234567');
    assertEqual(normalizeWhatsAppPhone(''), '');
    const withPhone = buildWhatsAppSendUrl('0501234567', 'שלום');
    assertOk(withPhone.startsWith('https://wa.me/972501234567?text='));
    assertOk(buildWhatsAppSendUrl('', 'hi').startsWith('https://wa.me/?text='));
    const contacts = listSupplierWhatsAppContacts([
      { id: 1, name: 'ספק א', whatsapp: '050-1111111' },
      { id: 2, name: 'בלי מספר' },
    ]);
    assertEqual(contacts.length, 1);
    assertEqual(contacts[0].normalized, '972501111111');
  });

  test('rawMaterialPricingFromPerKg — converts to storage fields', () => {
    const pricing = rawMaterialPricingFromPerKg({ pricePerKg: 30, packageWeightKg: 2 });
    assertApprox(pricing.unitPrice, 60);
    assertApprox(pricing.packageWeightGrams, 2000);
  });

  test('getRecipeProductYieldInfo — 10kg recipe, 100g unit → 100 products', () => {
    const recipe = { portionWeightGrams: 100, yieldPortions: 1 };
    const ingredients = [{ name: 'קמח', quantity: 10, unitKind: 'kg', unit: 'ק"ג' }];
    const info = getRecipeProductYieldInfo(recipe, ingredients);
    assertOk(info.units);
    assertApprox(info.units.totalUnits, 100);
    assertApprox(info.units.unitsPerPortion, 100);
    assertEqual(info.yieldP, 1);
  });

  test('getRecipeProductYieldInfo — 70kg recipe, 3kg subdivision', () => {
    const recipe = { portionWeightGrams: gramsFromSubdivisionKg(3), yieldPortions: 5 };
    const ingredients = [{ name: 'בצק', quantity: 70, unitKind: 'kg', unit: 'ק"ג' }];
    const info = getRecipeProductYieldInfo(recipe, ingredients);
    assertOk(info.units);
    assertApprox(info.units.totalUnits, 70000 / 3000);
    assertEqual(info.yieldP, 1);
  });

  test('formatSubdivisionWeight — kg and grams', () => {
    assertEqual(formatSubdivisionWeight(3000), '3 ק"ג');
    assertEqual(formatSubdivisionWeight(250), '250 גרם');
  });

  test('buildRecipePortionPresetFields — whole recipe as portion with subdivision', () => {
    const recipe = { name: 'בצק', portionWeightGrams: 3000, yieldPortions: 4 };
    const ingredients = [{ name: 'קמח', quantity: 70, unitKind: 'kg', unit: 'ק"ג' }];
    const preset = buildRecipePortionPresetFields(recipe, ingredients);
    assertOk(preset);
    assertApprox(preset.weight, 70);
    assertOk(preset.extra.includes('יחידות × 3 ק"ג'));
  });

  test('scaleRecipeIngredientsForProductCount — doubles qty for 2× products', () => {
    const recipe = { portionWeightGrams: 100, yieldPortions: 1 };
    const ingredients = [{ name: 'קמח', quantity: 5, unitKind: 'kg', unit: 'ק"ג' }];
    const scaled = scaleRecipeIngredientsForProductCount(ingredients, recipe, 100);
    assertOk(scaled);
    assertApprox(scaled[0].scaledQuantity, 10);
  });

  test('scaleRecipeIngredients — anchor 50→65 scales all ingredients', () => {
    const ingredients = [
      { id: 1, name: 'קמח', quantity: 50, unitKind: 'kg', unit: 'ק"ג' },
      { id: 2, name: 'סוכר', quantity: 10, unitKind: 'kg', unit: 'ק"ג' },
    ];
    const scaled = scaleRecipeIngredients(ingredients, 1, 65);
    assertApprox(scaled[0].scaledQuantity, 65);
    assertApprox(scaled[1].scaledQuantity, 13);
  });

  test('scaleIngredientsToTargetGrams — 10 units × 3kg from 70kg recipe', () => {
    const recipe = { portionWeightGrams: gramsFromSubdivisionKg(3) };
    const ingredients = [
      { name: 'קמח', quantity: 50, unitKind: 'kg', unit: 'ק"ג' },
      { name: 'מים', quantity: 20, unitKind: 'l', unit: 'ליטר' },
    ];
    const targetG = 10 * recipe.portionWeightGrams;
    const scaled = scaleIngredientsToTargetGrams(ingredients, targetG);
    assertApprox(recipeTotalWeightGrams(scaled, { useScaled: true }), targetG);
    assertApprox(scaled[0].scaledQuantity, 50 * (targetG / 70000));
  });

  test('addMaterialUsageToMap — combines grams and kg of the same material', () => {
    const map = new Map();
    addMaterialUsageToMap(map, { name: 'קמח', quantity: 500, unitKind: 'g', rawMaterialId: 7 });
    addMaterialUsageToMap(map, { name: 'קמח', scaledQuantity: 2, unitKind: 'kg', rawMaterialId: 7 });
    const row = map.get('id:7:kg');
    assertOk(row);
    assertApprox(row.totalQty, 2.5);
    assertEqual(row.unitKind, 'kg');
    assertEqual(formatMaterialUsageQty(row.totalQty, row.unitKind), '2.5 ק"ג');
  });

  test('addMaterialUsageToMap — liters stay separate from weight', () => {
    const map = new Map();
    addMaterialUsageToMap(map, { name: 'מים', quantity: 2, unitKind: 'l' });
    addMaterialUsageToMap(map, { name: 'מים', quantity: 1, unitKind: 'kg' });
    assertEqual(map.size, 2);
    const water = [...map.values()].find((r) => r.unitKind === 'l');
    assertEqual(formatMaterialUsageQty(water.totalQty, 'l'), '2 ליטר');
  });

  test('groupMaterialUsageByCategory — sorts categories and items in Hebrew', () => {
    const grouped = groupMaterialUsageByCategory([
      { name: 'סוכר', supplierCategoryId: 2, supplierCategoryName: 'יבשים', totalQty: 1, unitKind: 'kg' },
      { name: 'קמח', supplierCategoryId: 2, supplierCategoryName: 'יבשים', totalQty: 3, unitKind: 'kg' },
      { name: 'חלב', supplierCategoryId: 1, supplierCategoryName: 'חלב', totalQty: 4, unitKind: 'l' },
    ]);
    assertEqual(grouped.length, 2);
    assertEqual(grouped[0].categoryName, 'חלב');
    assertEqual(grouped[1].items[0].name, 'סוכר');
    assertEqual(grouped[1].items[1].name, 'קמח');
  });

  test('resolveRecipeUsagePerUnitGrams — אצווה כברירת מחדל → יחידת חלוקה', () => {
    assertOk(isFullRecipeCompositionWeight(70000, 70000));
    assertOk(!isFullRecipeCompositionWeight(3000, 70000));
    assertEqual(resolveRecipeUsagePerUnitGrams({
      weightGrams: 70000,
      recipeTotalG: 70000,
      portionWeightGrams: 3000,
    }), 3000);
    assertEqual(resolveRecipeUsagePerUnitGrams({
      weightGrams: 480,
      recipeTotalG: 70000,
      portionWeightGrams: 3000,
    }), 480);
    assertEqual(resolveRecipeUsagePerUnitGrams({
      recipeTotalG: 70000,
      portionWeightGrams: 0,
      productUnitWeightKg: 3,
      soleComponent: true,
    }), 3000);
  });

  test('recipeScaleRatioForProductCount — 70kg / 3kg unit, target 10 units', () => {
    const recipe = { portionWeightGrams: gramsFromSubdivisionKg(3) };
    const ingredients = [{ name: 'בצק', quantity: 70, unitKind: 'kg', unit: 'ק"ג' }];
    const ratio = recipeScaleRatioForProductCount(recipe, ingredients, 10);
    assertApprox(ratio, 10 / (70000 / 3000));
    const scaled = scaleRecipeIngredientsForProductCount(ingredients, recipe, 10);
    assertApprox(scaled[0].scaledQuantity, 30);
  });

  test('buildRecipePortionPresetFields — מנה = משקל מתכון מלא', () => {
    const recipe = { name: 'בצק', portionWeightGrams: 3000 };
    const ingredients = [{ name: 'קמח', quantity: 70, unitKind: 'kg', unit: 'ק"ג' }];
    const preset = buildRecipePortionPresetFields(recipe, ingredients);
    assertOk(preset);
    assertApprox(preset.weight, 70);
    assertOk(preset.extra.includes('3 ק"ג'));
  });

  test('buildRecipePortionPresetFields — עוגת דבש mixed kg/g/l matches recipe total', () => {
    const recipe = { name: 'עוגת דבש', yieldPortions: 1 };
    const ingredients = [
      { name: 'מתק', quantity: 4.5, unitKind: 'kg' },
      { name: 'סוכר', quantity: 7.5, unitKind: 'kg' },
      { name: 'קמח', quantity: 12, unitKind: 'kg' },
      { name: 'מים', quantity: 6, unitKind: 'l' },
      { name: 'ביצים', quantity: 6, unitKind: 'l' },
      { name: 'שמן סויה', quantity: 7, unitKind: 'l' },
      { name: 'סודה לשתיה', quantity: 420, unitKind: 'g' },
      { name: 'ציפורן', quantity: 50, unitKind: 'g' },
      { name: 'קינמון', quantity: 100, unitKind: 'g' },
      { name: 'דבש טבעי', quantity: 500, unitKind: 'g' },
      { name: 'ריבה', quantity: 2, unitKind: 'kg' },
      { name: 'פוטסיום סורבט', quantity: 200, unitKind: 'g' },
      { name: 'גליצרין', quantity: 400, unitKind: 'g' },
    ];
    const expectedKg = recipeTotalWeightGrams(ingredients) / 1000;
    assertApprox(expectedKg, 46.67);
    const preset = buildRecipePortionPresetFields(recipe, ingredients);
    assertOk(preset);
    assertApprox(preset.weight, expectedKg);
    assertOk(preset.weight < 100, 'portion weight must be recipe kg, not stale inflated value');
  });

  test('ingredientBelongsToRecipeVersion — untagged goes to first version, not current default', () => {
    const versions = [
      { id: 1, name: 'גרסה 1', sortOrder: 1, isDefault: false },
      { id: 2, name: 'גרסה 2', sortOrder: 2, isDefault: true },
    ];
    const untagged = { id: 10, name: 'קמח', recipeVersionId: null };
    const v2ing = { id: 11, name: 'קמח', recipeVersionId: 2 };
    assertEqual(homeRecipeVersionId(versions), 1);
    assertOk(ingredientBelongsToRecipeVersion(untagged, versions[0], versions));
    assertOk(!ingredientBelongsToRecipeVersion(untagged, versions[1], versions));
    assertOk(ingredientBelongsToRecipeVersion(v2ing, versions[1], versions));
    assertOk(!ingredientBelongsToRecipeVersion(v2ing, versions[0], versions));
    assertOk(isUntaggedRecipeVersionId(null));
    assertOk(isUntaggedRecipeVersionId(''));
    assertOk(sameRecipeVersionId(2, '2'));
    assertOk(!sameRecipeVersionId(1, 2));
  });

  test('planRecipeVersionIngredientRepair — doubled v2 + empty v1 splits one copy back', () => {
    const versions = [
      { id: 1, name: 'גרסה 1', sortOrder: 1, isDefault: false },
      { id: 2, name: 'גרסה 2', sortOrder: 2, isDefault: true },
    ];
    const ingredients = [
      { id: 101, name: 'קמח', quantity: 12, recipeVersionId: 2, sortOrder: 1 },
      { id: 102, name: 'סוכר', quantity: 7.5, recipeVersionId: 2, sortOrder: 2 },
      { id: 103, name: 'דבש טבעי', quantity: 500, recipeVersionId: 2, sortOrder: 3 },
      { id: 201, name: 'קמח', quantity: 10, recipeVersionId: 2, sortOrder: 4 },
      { id: 202, name: 'סוכר', quantity: 6, recipeVersionId: 2, sortOrder: 5 },
      { id: 203, name: 'דבש טבעי', quantity: 400, recipeVersionId: 2, sortOrder: 6 },
    ];
    const plan = planRecipeVersionIngredientRepair(versions, ingredients);
    assertEqual(plan.retags.length, 0);
    assertEqual(plan.moves.length, 3);
    const dests = new Set(plan.moves.map((m) => m.toVersionId));
    assertEqual(dests.size, 1);
    assertEqual([...dests][0], 1);
    const movedIds = plan.moves.map((m) => m.ingredientId).sort((a, b) => a - b);
    assertEqual(movedIds.join(','), '201,202,203');
    assertEqual((plan.deletes || []).length, 0);
  });

  test('planRecipeVersionIngredientRepair — untagged leftovers retag to version 1', () => {
    const versions = [
      { id: 1, name: 'גרסה 1', sortOrder: 1, isDefault: false },
      { id: 2, name: 'גרסה 2', sortOrder: 2, isDefault: true },
    ];
    const ingredients = [
      { id: 1, name: 'קמח', recipeVersionId: null, sortOrder: 1 },
      { id: 2, name: 'סוכר', recipeVersionId: '', sortOrder: 2 },
      { id: 3, name: 'קמח', recipeVersionId: 2, sortOrder: 1 },
      { id: 4, name: 'סוכר', recipeVersionId: 2, sortOrder: 2 },
    ];
    const plan = planRecipeVersionIngredientRepair(versions, ingredients);
    assertEqual(plan.retags.length, 2);
    assertOk(plan.retags.every((r) => r.toVersionId === 1));
    assertEqual(plan.moves.length, 0, 'after treating untagged as v1 there is no leftover duplicate to move');
    assertEqual((plan.deletes || []).length, 0);
  });

  test('planRecipeVersionIngredientRepair — same names on both versions stay put', () => {
    const versions = [
      { id: 1, name: 'גרסה 1', sortOrder: 1, isDefault: true },
      { id: 2, name: 'גרסה 2', sortOrder: 2, isDefault: false },
    ];
    const ingredients = [
      { id: 1, name: 'קמח', quantity: 12, recipeVersionId: 1, sortOrder: 1 },
      { id: 2, name: 'קמח', quantity: 10, recipeVersionId: 2, sortOrder: 1 },
    ];
    const plan = planRecipeVersionIngredientRepair(versions, ingredients);
    assertEqual(plan.retags.length, 0);
    assertEqual(plan.moves.length, 0);
    assertEqual((plan.deletes || []).length, 0);
  });

  test('planRecipeVersionIngredientRepair — v2 doubled while v1 still full deletes extras', () => {
    const versions = [
      { id: 1, name: 'גרסה 1', sortOrder: 1, isDefault: true },
      { id: 2, name: 'גרסה 2', sortOrder: 2, isDefault: false },
    ];
    const ingredients = [
      { id: 1, name: 'קמח', quantity: 12, unitKind: 'kg', recipeVersionId: 1, sortOrder: 1 },
      { id: 2, name: 'סוכר', quantity: 7.5, unitKind: 'kg', recipeVersionId: 1, sortOrder: 2 },
      { id: 11, name: 'קמח', quantity: 12, unitKind: 'kg', recipeVersionId: 2, sortOrder: 1 },
      { id: 12, name: 'סוכר', quantity: 7.5, unitKind: 'kg', recipeVersionId: 2, sortOrder: 2 },
      { id: 21, name: 'קמח', quantity: 12, unitKind: 'kg', recipeVersionId: 2, sortOrder: 3 },
      { id: 22, name: 'סוכר', quantity: 7.5, unitKind: 'kg', recipeVersionId: 2, sortOrder: 4 },
    ];
    const plan = planRecipeVersionIngredientRepair(versions, ingredients);
    assertEqual(plan.moves.length, 0);
    assertEqual(plan.deletes.sort((a, b) => a - b).join(','), '21,22');
  });

  test('planRecipeVersionIngredientRepair — v2 has copy of v1 plus different qty keeps unique line', () => {
    const versions = [
      { id: 1, name: 'גרסה 1', sortOrder: 1, isDefault: true },
      { id: 2, name: 'גרסה 2', sortOrder: 2, isDefault: false },
    ];
    const ingredients = [
      { id: 1, name: 'קמח', quantity: 12, unitKind: 'kg', recipeVersionId: 1, sortOrder: 1 },
      { id: 11, name: 'קמח', quantity: 12, unitKind: 'kg', recipeVersionId: 2, sortOrder: 1 },
      { id: 12, name: 'קמח', quantity: 10, unitKind: 'kg', recipeVersionId: 2, sortOrder: 2 },
    ];
    const plan = planRecipeVersionIngredientRepair(versions, ingredients);
    assertEqual(plan.moves.length, 0);
    assertEqual(plan.deletes.join(','), '11');
  });


  test('getMaterialEffectivePricePerKg — processed overrides purchase', () => {
    const mat = { unitPrice: 50, packageWeightGrams: 1000, processedPricePerKg: 60 };
    assertApprox(getMaterialPurchasePricePerKg(mat), 50);
    assertApprox(getMaterialEffectivePricePerKg(mat), 60);
  });

  test('normalizeMaterialKey — dedupe logic', () => {
    const mats = [
      { id: 1, name: 'קמח', supplierId: 1 },
      { id: 2, name: '  קמח ', supplierId: 2 },
      { id: 3, name: 'סוכר', supplierId: 1 },
    ];
    const byKey = new Map();
    for (const m of mats) {
      const key = normalizeMaterialKey(m.name);
      if (!byKey.has(key)) byKey.set(key, []);
      byKey.get(key).push(m);
    }
    assertEqual(byKey.size, 2);
    assertEqual(byKey.get(normalizeMaterialKey('קמח')).length, 2);
  });

  test('parsePackageWeightGrams — kg', () => assertEqual(parsePackageWeightGrams('1 ק"ג'), 1000));
  test('parsePackageWeightGrams — grams', () => assertEqual(parsePackageWeightGrams('250 גרם'), 250));

  test('isSkipSheetName — skips default sheets', () => {
    assertOk(isSkipSheetName('גיליון1'));
    assertOk(isSkipSheetName('Sheet1'));
    assertOk(!isSkipSheetName('פוליבה'));
  });

  test('detectSupplierSheetFormat — finds מוצר header', () => {
    const rows = [['מוצר', 'כמות שבועית', 'פוליבה'], ['אגוז מלך', 'ק"ג 1', '21']];
    const meta = detectSupplierSheetFormat(rows);
    assertOk(meta);
    assertEqual(meta.headerRowIndex, 0);
  });

  test('detectSupplierSheetFormat — חומר גלם alias + title rows', () => {
    const rows = [
      ['רשימת מחירים'],
      ['חומר גלם', 'כמות', 'ספק א'],
      ['קמח', '1 ק"ג', '5'],
    ];
    const meta = detectSupplierSheetFormat(rows);
    assertOk(meta);
    assertEqual(meta.headerRowIndex, 1);
  });

  test('parseSupplierSheetRows — current + history', () => {
    const rows = [
      ['מוצר', 'כמות שבועית', 'פוליבה', 'מחיר', 'עודכן בתאריך', 'מחיר', 'עודכן בתאריך'],
      ['אגוז מלך', 'ק"ג 1', '21', '15', '24/2/22', '18.5', '6/12/23'],
    ];
    const meta = detectSupplierSheetFormat(rows);
    const entries = parseSupplierSheetRows(rows, 'פוליבה', meta);
    assertEqual(entries.length, 3);
    assertEqual(entries[0].materialName, 'אגוז מלך');
    assertEqual(entries[0].supplierName, 'פוליבה');
    assertEqual(entries[0].price, 21);
    assertEqual(entries[1].price, 15);
    assertEqual(entries[1].effectiveDate, '2022-02-24');
    assertEqual(entries[2].price, 18.5);
    assertEqual(entries[2].effectiveDate, '2023-12-06');
  });

  test('parseSupplierSheetRows — material without price still imported', () => {
    const rows = [
      ['מוצר', 'כמות שבועית', 'ספק'],
      ['שמן', 'ליטר', ''],
    ];
    const meta = detectSupplierSheetFormat(rows);
    const entries = parseSupplierSheetRows(rows, 'ספק', meta);
    assertEqual(entries.length, 1);
    assertEqual(entries[0].materialName, 'שמן');
    assertEqual(entries[0].price, null);
  });

  test('parseSupplierSheetRows — history without date uses today', () => {
    const rows = [
      ['מוצר', 'כמות', 'ספק'],
      ['חמאה', 'ק"ג', '', '12', ''],
    ];
    const meta = detectSupplierSheetFormat(rows);
    const entries = parseSupplierSheetRows(rows, 'ספק', meta);
    assertEqual(entries.length, 2);
    assertEqual(entries[0].price, 12);
    assertEqual(entries[1].price, 12);
  });

  test('parseSupplierSheetRows — empty current price uses latest history', () => {
    const rows = [
      ['מוצר', 'כמות', 'ספק', 'מחיר', 'תאריך'],
      ['סוכר', 'ק"ג', '', '10', '1/1/24', '12', '1/6/24'],
    ];
    const meta = detectSupplierSheetFormat(rows);
    const entries = parseSupplierSheetRows(rows, 'ספק', meta);
    const current = entries.find((e) => e.effectiveDate === new Date().toISOString().slice(0, 10));
    assertOk(current);
    assertEqual(current.price, 12);
  });

  test('parseQuantityUnit — carton and bag', () => {
    assertEqual(parseQuantityUnit('קרטון 1').unit, 'קרטון');
    assertEqual(parseQuantityUnit('שק 1').unit, 'שק');
    assertEqual(parseQuantityUnit('ק"ג 1').packageWeightGrams, 1000);
  });

  test('detectHeaderlessPriceListFormat — no headers, name col B', () => {
    const rows = [
      ['', '11/5/25'],
      ['', 'סוכר', '3.1', '2.7'],
      ['', 'שמן לליטר', '6.14'],
      ['', 'אגוזי מלך', '27'],
    ];
    const meta = detectHeaderlessPriceListFormat(rows);
    assertOk(meta);
    assertEqual(meta.nameCol, 1);
    assertEqual(meta.priceStartCol, 2);
    assertEqual(meta.sheetDate, '2025-05-11');
  });

  test('parseHeaderlessPriceListRows — per kg + dual prices', () => {
    const rows = [
      ['', '11/5/25'],
      ['', 'סוכר', '3.1', '2.7'],
      ['', 'גלוטן', '6'],
    ];
    const meta = detectHeaderlessPriceListFormat(rows);
    const entries = parseHeaderlessPriceListRows(rows, 'פוליבה', meta);
    assertEqual(entries.filter((e) => e.materialName === 'סוכר').length, 2);
    const sugarCurrent = entries.find((e) => e.materialName === 'סוכר' && e.price === 3.1);
    assertOk(sugarCurrent);
    assertEqual(sugarCurrent.unit, 'ק"ג');
    assertEqual(sugarCurrent.packageWeightGrams, 1000);
    assertEqual(sugarCurrent.supplierName, 'פוליבה');
    const sugarOld = entries.find((e) => e.materialName === 'סוכר' && e.price === 2.7);
    assertOk(sugarOld);
    assertEqual(sugarOld.effectiveDate, '2025-05-11');
  });

  test('pickHighestPricedMaterial — recipe pricing', () => {
    const offers = [
      { id: 1, name: 'סוכר', unitPrice: 3, packageWeightGrams: 1000, supplierId: 1 },
      { id: 2, name: 'סוכר', unitPrice: 5, packageWeightGrams: 1000, supplierId: 2 },
    ];
    const best = pickHighestPricedMaterial(offers);
    assertEqual(best.id, 2);
    const byName = buildMaterialsByNameKey(offers);
    const matById = new Map(offers.map((m) => [m.id, m]));
    const ing = { name: 'סוכר', quantity: 2, unitKind: 'kg', priceSource: 'max' };
    const { mat, priceSource } = resolveRecipeIngredientMaterial(ing, { matById, byNameKey: byName });
    assertEqual(priceSource, 'max');
    assertEqual(mat.id, 2);
    assertEqual(computeIngredientLineCost(ing, mat), 10);
    assertEqual(getIngredientPriceSource({ priceSource: 'supplier', rawMaterialId: 1 }), 'supplier');
  });

  test('pickRecipeDefaultMaterial — ברירת מחדל לספק במתכונים', () => {
    const offers = [
      { id: 1, name: 'סוכר', unitPrice: 3, packageWeightGrams: 1000, supplierId: 1, isRecipeDefault: true },
      { id: 2, name: 'סוכר', unitPrice: 5, packageWeightGrams: 1000, supplierId: 2 },
    ];
    assertEqual(pickRecipeDefaultMaterial(offers).id, 1);
    const byName = buildMaterialsByNameKey(offers);
    const matById = new Map(offers.map((m) => [m.id, m]));
    const auto = resolveRecipeIngredientMaterial(
      { name: 'סוכר', quantity: 1, unitKind: 'kg', priceSource: 'max' },
      { matById, byNameKey: byName },
    );
    assertEqual(auto.mat.id, 1);
    assertEqual(auto.usedRecipeDefault, true);
    assertEqual(computeIngredientLineCost({ name: 'סוכר', quantity: 2, unitKind: 'kg' }, auto.mat), 6);
    const pinned = resolveRecipeIngredientMaterial(
      { name: 'סוכר', quantity: 1, unitKind: 'kg', priceSource: 'supplier', rawMaterialId: 2 },
      { matById, byNameKey: byName },
    );
    assertEqual(pinned.mat.id, 2);
    assertEqual(pinned.priceSource, 'supplier');
  });

  await testAsync(
    'computeRecipeMaterialsCostFiltered — עלות מומלצת לא מתאפסת/חלקית כשאין חומר מסומן "ספק"',
    async () => {
      // תרחיש: שני מרכיבים נוספו בזרימה הרגילה (priceSource:'max', rawMaterialId:null —
      // כמו js/screens/recipes.js add-ingredient) בלי סימון ספק ידני לאף אחד מהם.
      const materials = [
        { id: 1, name: 'קמח', unitPrice: 4.5, packageWeightGrams: 1000 },
        { id: 2, name: 'קמח', unitPrice: 5.2, packageWeightGrams: 1000 },
        { id: 3, name: 'סוכר', unitPrice: 6, packageWeightGrams: 1000 },
      ];
      const ingredients = [
        { name: 'קמח', quantity: 1000, unitKind: 'g', priceSource: 'max', rawMaterialId: null },
        { name: 'סוכר', quantity: 500, unitKind: 'g', priceSource: 'max', rawMaterialId: null },
      ];
      const fullCost = await computeRecipeMaterialsCostFiltered(ingredients, materials, { supplierOnly: false });
      const recommendedCost = await computeRecipeMaterialsCostFiltered(ingredients, materials, { supplierOnly: true });
      assertEqual(fullCost, 8.2, 'עלות מלאה: (1kg*5.2) + (0.5kg*6) = 8.2');
      assertEqual(
        recommendedCost,
        fullCost,
        'עלות מומלצת לא נופלת ל-0/חלקית כשאין סימון ספק ידני — משתמשת באותו מחיר אוטומטי',
      );

      // מרכיב אחד מוצמד ידנית לספק זול יותר — שתי הצורות מכבדות את ההצמדה (כמו
      // resolveRecipeIngredientMaterial בכל מקום אחר באפליקציה), ולכן שוות זו לזו.
      const pinnedIngredients = [
        { name: 'קמח', quantity: 1000, unitKind: 'g', priceSource: 'supplier', rawMaterialId: 1 },
        { name: 'סוכר', quantity: 500, unitKind: 'g', priceSource: 'max', rawMaterialId: null },
      ];
      const fullCostPinned = await computeRecipeMaterialsCostFiltered(pinnedIngredients, materials, { supplierOnly: false });
      const recommendedCostPinned = await computeRecipeMaterialsCostFiltered(pinnedIngredients, materials, { supplierOnly: true });
      assertEqual(fullCostPinned, 7.5, 'עלות מלאה: (1kg*4.5 מהצעה מוצמדת) + (0.5kg*6) = 7.5');
      assertEqual(recommendedCostPinned, 7.5, 'עלות מומלצת זהה לעלות המלאה');
    },
  );

  test('detectImportPriceBasis — מזהה מחירון שרשם מחיר לק"ג', () => {
    // מחירון 28.6: מספרים קטנים מול אריזות גדולות, ולכן המחיר לק"ג יוצא אגורות
    const perKgSheet = [
      { materialName: 'מלח', price: 1.8, packageWeightGrams: 12000 },
      { materialName: 'שומן קוקוס', price: 11, packageWeightGrams: 25000 },
      { materialName: 'עמילן נמס', price: 15, packageWeightGrams: 15000 },
      { materialName: 'קרם פטסייר', price: 17.9, packageWeightGrams: 8000 },
    ];
    assertEqual(detectImportPriceBasis(perKgSheet), PRICE_BASIS_PER_KG);

    const packageSheet = [
      { materialName: 'ביצים מעורב', price: 277.5, packageWeightGrams: 15000 },
      { materialName: 'סולת', price: 132.5, packageWeightGrams: 25000 },
      { materialName: 'קוקוס', price: 635.6, packageWeightGrams: 45400 },
      { materialName: 'מחית תפוחים', price: 136, packageWeightGrams: 17000 },
    ];
    assertEqual(detectImportPriceBasis(packageSheet), PRICE_BASIS_PACKAGE);

    // בלי מספיק שורות משמעותיות נשארים בהתנהגות הקיימת
    assertEqual(detectImportPriceBasis([{ materialName: 'סוכר', price: 2.7 }]), PRICE_BASIS_PACKAGE);
    assertEqual(detectImportPriceBasis([]), PRICE_BASIS_PACKAGE);

    const analysis = analyzeImportPriceBasis(perKgSheet);
    assertEqual(analysis.basis, PRICE_BASIS_PER_KG);
    assertOk(['high', 'medium', 'low'].includes(analysis.confidence));
  });

  test('flagImportEntriesForReview — מסמן שורות בלי משקל או חריגות', () => {
    const entries = [
      { materialName: 'קמח', supplierName: 'א', price: 50, packageWeightGrams: 25000 },
      { materialName: 'בלי משקל', supplierName: 'א', price: 12, packageWeightGrams: null },
      { materialName: 'יקר מוזר', supplierName: 'ב', price: 9000, packageWeightGrams: 1000 },
    ];
    const flagged = flagImportEntriesForReview(entries, PRICE_BASIS_PACKAGE);
    assertOk(flagged.some((f) => f.materialName === 'בלי משקל'));
    assertOk(flagged.some((f) => f.materialName === 'יקר מוזר'));
  });

  test('classifyLiveSyncError — מבחין RLS מממתין ומבעיית רשת', () => {
    assertEqual(classifyLiveSyncError('new row violates row-level security policy').kind, 'rls');
    assertEqual(classifyLiveSyncError('Failed to fetch').kind, 'network');
    assertEqual(classifyLiveSyncError('החשבון ממתין לאישור מנהל').kind, 'pending');
    assertOk(classifyLiveSyncError('Supabase: weird').message);
  });

  test('classifyLiveSyncError — 401 ו-jwt expired הם התחברות מחדש, לא RLS', () => {
    const rlsMsg = classifyLiveSyncError('row-level security').message;
    assertEqual(classifyLiveSyncError('JWT expired').kind, 'auth');
    assertEqual(classifyLiveSyncError('JWT expired').message, AUTH_RECONNECT_MESSAGE);
    assertEqual(classifyLiveSyncError('Supabase sync: 401').kind, 'auth');
    assertEqual(classifyLiveSyncError('Supabase sync: 401').message, AUTH_RECONNECT_MESSAGE);
    assertEqual(classifyLiveSyncError('invalid JWT').kind, 'auth');
    assertEqual(classifyLiveSyncError('PGRST301').kind, 'auth');
    assertEqual(classifyLiveSyncError('new row violates row-level security policy').kind, 'rls');
    assertOk(classifyLiveSyncError('JWT expired').message !== rlsMsg);
    assertOk(!String(classifyLiveSyncError('JWT expired').message).includes('אישור מנהל'));
    assertEqual(formatLiveSyncErrorForUi({ lastErrorKind: 'auth', lastError: 'JWT expired' }), AUTH_RECONNECT_MESSAGE);
    assertEqual(classifyLiveSyncError('אין חיבור').kind, 'network');
    assertOk(!String(classifyLiveSyncError('Failed to fetch').message).includes('אישור מנהל'));
  });

  test('כניסה עם Google — קריאת החזרה וכתובת ההפניה', () => {
    // אין חזרה מגוגל → null (גם ?code בלי verifier שמור — לא שלנו)
    assertEqual(parseOAuthRedirect('?recipe=abc', ''), null);
    assertEqual(parseOAuthRedirect('?code=xyz', '', { hasVerifier: false }), null);
    const ok = parseOAuthRedirect('?code=xyz&recipe=abc', '', { hasVerifier: true });
    assertEqual(ok.code, 'xyz');
    assertEqual(ok.cleanSearch, 'recipe=abc');
    const err = parseOAuthRedirect('?error=access_denied&error_description=User+denied', '');
    assertOk(err.error.includes('בוטלה'));
    assertEqual(err.cleanSearch, '');
    const hashErr = parseOAuthRedirect('', '#error=server_error&error_description=Signups+not+allowed+for+this+instance');
    assertOk(hashErr.error.includes('סגורה'));
    assertEqual(hashErr.clearHash, true);
    const url = new URL(buildGoogleAuthorizeUrl('https://x.supabase.co', 'https://app.test/', 'CH'));
    assertEqual(url.pathname, '/auth/v1/authorize');
    assertEqual(url.searchParams.get('provider'), 'google');
    assertEqual(url.searchParams.get('redirect_to'), 'https://app.test/');
    assertEqual(url.searchParams.get('code_challenge_method'), 's256');
    assertEqual(oauthRedirectUrl({ origin: 'https://a.b', pathname: '/' }), 'https://a.b/');
  });

  test('sessionNeedsRefresh — קורא exp מה-JWT ולא רק expires_at מקומי', () => {
    const encode = (obj) => {
      const json = JSON.stringify(obj);
      return btoa(json).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    };
    const jwt = (exp) => `${encode({ alg: 'none' })}.${encode({ exp })}.sig`;
    const now = 1_700_000_000_000;
    const futureLocal = now + 3_600_000;
    assertEqual(sessionNeedsRefresh({
      access_token: jwt(Math.floor((now - 120_000) / 1000)),
      expires_at: futureLocal,
    }, now), true);
    assertEqual(sessionNeedsRefresh({
      access_token: jwt(Math.floor((now + 3_600_000) / 1000)),
      expires_at: futureLocal,
    }, now), false);
    assertOk(jwtExpiryMs(jwt(1_700_000_123)) === 1_700_000_123_000);
    assertEqual(isTransientAuthError({ kind: 'network', message: 'Failed to fetch' }), true);
    assertEqual(isTransientAuthError({ kind: 'revoked', message: AUTH_RECONNECT_MESSAGE }), false);
    assertEqual(isTransientAuthError({ name: 'AbortError', message: 'timeout' }), true);
    assertOk(AUTH_FETCH_TIMEOUT_MS <= 10_000);
    assertOk(SYNC_FETCH_TIMEOUT_MS <= 15_000);
    const expired = { access_token: 'x', status: 'active', expires_at: 1 };
    assertEqual(canOpenAppWithStoredSession(expired, { allowStale: false, now: 100_000 }), false);
    assertEqual(canOpenAppWithStoredSession(expired, { allowStale: true, now: 100_000 }), true);
    assertEqual(canOpenAppWithStoredSession({ access_token: 'x', status: 'pending' }, { allowStale: true }), false);
    assertEqual(canOpenAppWithStoredSession(null, { allowStale: true }), false);
  });

  await testAsync('fetchWithTimeout — מבטל בקשה תקועה ולא מחכה לנצח', async () => {
    const original = globalThis.fetch;
    globalThis.fetch = (_url, opts) => new Promise((_, reject) => {
      opts.signal.addEventListener('abort', () => {
        const err = new Error('The operation was aborted');
        err.name = 'AbortError';
        reject(err);
      });
    });
    const started = Date.now();
    let caught = null;
    try {
      await fetchWithTimeout('https://example.invalid/hang', {}, 40);
    } catch (err) {
      caught = err;
    } finally {
      globalThis.fetch = original;
    }
    assertOk(caught, 'חייב לזרוק אחרי timeout');
    assertEqual(caught.kind, 'network');
    assertEqual(caught.name, 'AbortError');
    assertOk(/timeout/i.test(caught.message));
    assertOk(Date.now() - started < 1500, 'timeout חייב להיות מהיר ולא hang של הדפדפן');
  });

  test('applyImportPriceBasis — מחיר לק"ג הופך למחיר אריזה', () => {
    const entries = [
      { materialName: 'מלח', price: 1.8, packageWeightGrams: 12000 },
      { materialName: 'מרגרינה', price: 6.9, packageWeightGrams: null },
      { materialName: 'ריק', price: null, packageWeightGrams: 5000 },
    ];
    const converted = applyImportPriceBasis(entries, PRICE_BASIS_PER_KG);
    assertEqual(converted[0].price, 21.6);
    assertEqual(converted[1].price, 6.9);
    assertEqual(converted[2].price, null);
    assertEqual(applyImportPriceBasis(entries, PRICE_BASIS_PACKAGE)[0].price, 1.8);

    const sample = previewImportPriceBasis(entries, PRICE_BASIS_PER_KG)[0];
    assertEqual(sample.pricePerKg, 1.8);
    assertEqual(sample.packagePrice, 21.6);
    assertEqual(previewImportPriceBasis(entries, PRICE_BASIS_PACKAGE)[0].pricePerKg, 0.15);
  });

  test('computeIngredientLineCost — שורה בליטרים מתומחרת לפי המחיר לק"ג', () => {
    const mat = { id: 1, name: 'ביצים מעורב', unitPrice: 277.5, packageWeightGrams: 15000 };
    assertEqual(computeIngredientLineCost({ quantity: 6, unitKind: 'l' }, mat), 111);
    assertEqual(computeIngredientLineCost({ quantity: 6, unit: 'ליטר' }, mat), 111);
    assertEqual(computeIngredientLineCost({ quantity: 1.5, unitKind: 'kg' }, mat), 27.75);
    assertEqual(computeIngredientLineCost({ quantity: 500, unitKind: 'g' }, mat), 9.25);
    const noPackage = { id: 2, name: 'מרגרינה', unitPrice: 6.9, packageWeightGrams: null };
    assertEqual(computeIngredientLineCost({ quantity: 2, unitKind: 'l' }, noPackage), 13.8);
  });

  test('isFreeMaterial — מים וקרח הם עלות אפס ולא מחיר חסר', () => {
    const water = { id: 1, name: 'מים', unitPrice: 0, isFree: true };
    assertOk(isFreeMaterial(water));
    assertEqual(getMaterialEffectivePricePerKg(water), 0);
    assertEqual(computeIngredientLineCost({ quantity: 20, unitKind: 'l' }, water), 0);
    const missing = { id: 2, name: 'גזר', unitPrice: 0 };
    assertOk(!isFreeMaterial(missing));
    assertEqual(getMaterialEffectivePricePerKg(missing), null);
    const priced = { id: 3, name: 'סוכר', unitPrice: 67.5, packageWeightGrams: 25000, isFree: true };
    assertEqual(getMaterialEffectivePricePerKg(priced), 0);
  });

  test('מחסן — טקסט מהמתכון לא נכנס כחומר; «חסר מחיר»', () => {
    for (const t of ['תנור גדול:/40', 'משקל עוגה:', 'מנוחה', 'טבלת אפיות', 'ולהוריד קמח', 'לחמם ב-מעלות בלבד.']) {
      assertOk(looksLikeRecipeTextNotMaterial(t), t);
    }
    for (const t of ['וניל', 'קמח לבן', 'מים', 'תמצית וניל', 'שמנת מתוקה', 'מרגרינה']) {
      assertOk(!looksLikeRecipeTextNotMaterial(t), t);
    }
    assertOk(catalogItemMissingPrice({ offers: [{ unitPrice: 0 }, { unitPrice: '' }] }));
    assertOk(!catalogItemMissingPrice({ offers: [{ unitPrice: 0 }, { unitPrice: 12 }] }));
    assertOk(!catalogItemMissingPrice({ offers: [{ unitPrice: 0, isFree: true }] }), 'חינם — לא חסר');
    assertOk(!catalogItemMissingPrice({ offers: [{ unitPrice: 0, processedPricePerKg: 8 }] }));
  });

  test('planMaterialMerge — מוחק רק אותו ספק ואותו מק״ט', () => {
    const keep = { id: 1, name: 'חמאה', supplierId: 10, sku: 'A', unitPrice: 10 };
    const otherSupplier = { id: 2, name: 'חמאה 200', supplierId: 20, sku: 'B', unitPrice: 12 };
    const otherSku = { id: 3, name: 'חמאה שק', supplierId: 10, sku: 'C', unitPrice: 11 };
    const same = { id: 4, name: 'חמאה כפולה', supplierId: 10, sku: 'A', unitPrice: 9 };
    const noSupplier = { id: 5, name: 'חמאה מתכון', supplierId: null, sku: '', unitPrice: 0 };
    const plan = planMaterialMerge(keep, [otherSupplier, otherSku, same, noSupplier]);
    // שורה ריקה (בלי ספק/מחיר/מק״ט) נספגת — השם נשמר כמילה נרדפת
    assertEqual(plan.absorb.map((m) => m.id).join(','), '4,5');
    assertEqual(plan.link.map((m) => m.id).join(','), '2,3');
    const noSupplierPriced = { id: 6, name: 'חמאה בית', supplierId: null, unitPrice: 8 };
    assertEqual(planMaterialMerge(keep, [noSupplierPriced]).link.length, 1, 'שורה בלי ספק אבל עם מחיר — נשארת');
    assertOk(isEmptyMaterialRow({ id: 7, name: 'מנוחה' }));
    assertOk(!isEmptyMaterialRow({ id: 8, name: 'קמח', barcode: '729000' }));
    assertOk(!isEmptyMaterialRow({ id: 9, name: 'קמח', supplierId: 3 }));
  });

  test('clusterMaterialRows — מילה נרדפת מחברת שמות שונים לכותרת אחת', () => {
    const rows = [
      { id: 1, name: 'חמאה', supplierId: 10, unitPrice: 10, synonyms: ['חמאה 200'] },
      { id: 2, name: 'חמאה 200', supplierId: 20, unitPrice: 12, synonyms: [] },
      { id: 3, name: 'סוכר', supplierId: 10, unitPrice: 5, synonyms: [] },
    ];
    const clusters = clusterMaterialRows(rows);
    assertEqual(clusters.length, 2);
    const butter = clusters.find((c) => c.members.some((m) => m.id === 1));
    assertEqual(butter.members.length, 2);
    assertEqual(butter.canonical.id, 1);
  });

  test('sanitizeSkuVariants — שומר מק״ט, משקל ומחיר על אותה שורה', () => {
    const rows = sanitizeSkuVariants([
      { sku: '  BT-2 ', packageWeightGrams: 5000, unitPrice: 50, processedPricePerKg: 18 },
      { sku: 'BT-2', packageWeightGrams: 5000, unitPrice: 50 },
      { sku: '', packageWeightGrams: null, unitPrice: 0 },
    ]);
    assertEqual(rows.length, 1);
    assertEqual(rows[0].sku, 'BT-2');
    assertEqual(rows[0].processedPricePerKg, 18);
    const lines = getMaterialSkuLines({ sku: 'BT-1', packageWeightGrams: 1000, unitPrice: 10, skuVariants: rows });
    assertEqual(lines.length, 2);
    assertEqual(lines[0].primary, true);
    assertEqual(lines[1].sku, 'BT-2');
  });

  test('suggestMaterialGroups — עובר על כל השמות, לא רק על אצווה אחת', async () => {
    const items = [];
    for (let i = 1; i <= 90; i += 1) items.push({ id: i, name: `חומר ${String(i).padStart(3, '0')}` });
    let calls = 0;
    const groups = await suggestMaterialGroups(items, {
      apiKey: 'test-key',
      fetchImpl: async (_url, init) => {
        calls += 1;
        const body = JSON.parse(init.body);
        const text = body.contents[0].parts[0].text;
        const ids = [...text.matchAll(/^(\d+)\t/gm)].map((m) => Number(m[1]));
        const payload = ids.length >= 2
          ? { groups: [{ ids: [ids[0], ids[1]], reason: 'אותו חומר' }] }
          : { groups: [] };
        return {
          ok: true,
          status: 200,
          json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(payload) }] } }] }),
        };
      },
    });
    assertEqual(calls, 2);
    assertEqual(groups.length, 2);
  });

  test('parseMaterialGroupResponse — מתעלם מקבוצה בלי שני מזהים מוכרים', () => {
    const groups = parseMaterialGroupResponse(JSON.stringify({
      groups: [
        { ids: [1, 2], reason: 'אותו חומר' },
        { ids: [9], reason: 'בודד' },
        { ids: [3, 4], reason: 'לא ברשימה' },
      ],
    }), [1, 2, 3]);
    assertEqual(groups.length, 1);
    assertEqual(groups[0].ids.join(','), '1,2');
  });

  test('buildMergedMaterialSynonyms — שמות שונים הופכים למילים נרדפות', () => {
    const keep = { id: 1, name: 'סוכר', synonyms: ['סכר'] };
    const others = [
      { id: 2, name: 'סוכר לבן', synonyms: ['white sugar'] },
      { id: 3, name: 'סוכר', synonyms: [] },
    ];
    const syns = buildMergedMaterialSynonyms(keep, others);
    assertOk(syns.includes('סוכר לבן'));
    assertOk(syns.includes('סכר'));
    assertOk(syns.includes('white sugar'));
    assertOk(!syns.some((s) => normalizeMaterialKey(s) === 'סוכר'));
    const bySyn = buildMaterialsByNameKey([
      { id: 1, name: 'סוכר', unitPrice: 4, packageWeightGrams: 1000, synonyms: ['סוכר לבן'] },
    ]);
    assertEqual(bySyn.get('סוכר לבן')?.[0]?.id, 1);
  });

  test('shouldPreserveMaterialAsSupplierOffer — רק ספק אחר עם מחיר כשיש ליעד ספק', () => {
    const keep = { id: 1, name: 'סוכר', supplierId: 10, unitPrice: 20, packageWeightGrams: 1000 };
    assertOk(shouldPreserveMaterialAsSupplierOffer(keep, {
      id: 2, name: 'סוכר לבן', supplierId: 20, unitPrice: 18, packageWeightGrams: 25000,
    }));
    assertOk(!shouldPreserveMaterialAsSupplierOffer(keep, {
      id: 3, name: 'סוכר בלי מחיר', supplierId: 20, unitPrice: 0,
    }));
    assertOk(!shouldPreserveMaterialAsSupplierOffer(keep, {
      id: 4, name: 'סוכר אותו ספק', supplierId: 10, unitPrice: 22,
    }));
    assertOk(!shouldPreserveMaterialAsSupplierOffer(keep, {
      id: 5, name: 'סוכר בלי ספק', supplierId: null, unitPrice: 15,
    }));
    // בלי ספק ביעד — קודם סופגים ליעד (לא משאירים הכל כהצעות)
    assertOk(!shouldPreserveMaterialAsSupplierOffer(
      { id: 1, name: 'סוכר', supplierId: null, unitPrice: 0 },
      { id: 6, name: 'סוכר פוליבה', supplierId: 30, unitPrice: 12, packageWeightGrams: 5000 },
    ));
  });

  test('classifyMaterialsForMerge — יעד בלי ספק סופג הצעה ראשונה ואז שומר ספקים אחרים', () => {
    const keep = { id: 1, name: 'סוכר', supplierId: null, unitPrice: 0 };
    const a = { id: 2, name: 'סוכר א', supplierId: 10, unitPrice: 12, packageWeightGrams: 1000 };
    const b = { id: 3, name: 'סוכר ב', supplierId: 20, unitPrice: 15, packageWeightGrams: 5000 };
    const c = { id: 4, name: 'סוכר ג', supplierId: 20, unitPrice: 14, packageWeightGrams: 5000 };
    const d = { id: 5, name: 'בלי מחיר', supplierId: 30, unitPrice: 0 };
    const { absorbIntoKeep, preserve, absorbIntoOffer } = classifyMaterialsForMerge(keep, [a, b, c, d]);
    assertOk(absorbIntoKeep.some((m) => m.id === 2), 'ההצעה הראשונה נספגת ליעד');
    assertOk(absorbIntoKeep.some((m) => m.id === 5), 'בלי מחיר נספג');
    assertEqual(preserve.length, 1);
    assertEqual(preserve[0].id, 3);
    assertEqual(absorbIntoOffer.length, 1);
    assertEqual(absorbIntoOffer[0].mat.id, 4);
    assertEqual(absorbIntoOffer[0].target.id, 3);
  });

  test('materialFieldFillPatch — לא דורס יעד ולא מעתיק אריזה מספק אחר כששומרים הצעות', () => {
    const keep = {
      id: 1, name: 'סוכר', supplierId: 10, unitPrice: 20, packageWeightGrams: 1000, unit: 'ק"ג',
    };
    const others = [
      { id: 2, name: 'סוכר לבן', supplierId: 20, unitPrice: 50, packageWeightGrams: 25000, unit: 'שק' },
      { id: 3, name: 'סוכר כפול', supplierId: 10, unitPrice: 0, packageWeightGrams: null, processedPricePerKg: 8 },
    ];
    const preserved = materialFieldFillPatch(keep, others, { preserveCrossSupplierOffers: true });
    assertOk(preserved.unitPrice == null, 'לא לדרוס מחיר יעד ממחיר ספק אחר');
    assertOk(preserved.packageWeightGrams == null, 'לא להעתיק אריזה מספק אחר כשיש ליעד');
    assertEqual(preserved.processedPricePerKg, 8);

    const emptyKeep = { id: 1, name: 'סוכר', supplierId: 10, unitPrice: 0, packageWeightGrams: null };
    const fill = materialFieldFillPatch(emptyKeep, [
      { id: 2, supplierId: 10, unitPrice: 14, packageWeightGrams: 5000 },
      { id: 3, supplierId: 20, unitPrice: 99, packageWeightGrams: 99999 },
    ], { preserveCrossSupplierOffers: true });
    assertEqual(fill.unitPrice, 14);
    assertEqual(fill.packageWeightGrams, 5000);
  });

  test('materialLastUpdatedAt — בוחר את התאריך החדש ביותר', () => {
    assertEqual(materialLastUpdatedAt(null), null);
    assertEqual(materialLastUpdatedAt({}), null);
    assertEqual(
      materialLastUpdatedAt({ updatedAt: '2026-10-03T13:51:00' }),
      '2026-10-03T13:51:00',
    );
    assertEqual(
      materialLastUpdatedAt({
        createdAt: '2026-09-01T08:00:00',
        lastUpdatedAt: '2026-10-01T10:00:00',
        updatedAt: '2026-10-03T13:51:00',
      }),
      '2026-10-03T13:51:00',
    );
    assertEqual(
      materialLastUpdatedAt({
        priceUpdatedAt: '2026-10-02',
        createdAt: '2026-01-01T00:00:00',
      }),
      '2026-10-02',
    );
    const stamped = formatDateTime('2026-10-03T13:51:00');
    assertOk(stamped.includes('2026') || stamped.includes('26'), 'formatDateTime מחזיר תאריך');
    assertOk(stamped.includes('13:51'), 'formatDateTime מחזיר שעה');
    assertEqual(formatDate('2026-10-02').length > 0, true);
  });

  test('כפתור היום — מעדכן שדה תאריך להיום', () => {
    assertOk(todayDateButtonHTML().includes('date-today-btn'));
    assertOk(wrapDateInputWithToday('<input type="date">').includes('date-input-row'));
    const wrap = document.createElement('div');
    wrap.innerHTML = wrapDateInputWithToday('<input type="date" value="2020-01-01">');
    document.body.appendChild(wrap);
    let changed = false;
    wrap.querySelector('input').addEventListener('change', () => { changed = true; });
    bindTodayDateButtons(wrap);
    wrap.querySelector('.date-today-btn').click();
    assertEqual(wrap.querySelector('input').value, todayISO());
    assertEqual(changed, true);
    wrap.remove();
  });

  test('sanitizeSku / notes / MOQ — פרופיל חומר', () => {
    assertEqual(sanitizeSku('  FLR-25  '), 'FLR-25');
    assertEqual(sanitizeSku('   '), null);
    assertEqual(sanitizeMaterialNotes('  הערה  '), 'הערה');
    assertEqual(sanitizeMaterialNotes(''), null);
    assertEqual(sanitizeMinOrderQty('2.5'), 2.5);
    assertEqual(sanitizeMinOrderQty(0), null);
    assertEqual(sanitizeMinOrderQty(-1), null);
  });

  test('materialMatchesSearch — מק״ט והערות', () => {
    const mat = { name: 'קמח', sku: 'FLR-01', notes: 'שק 25', barcode: '7290001' };
    assertOk(materialMatchesSearch(mat, 'flr'));
    assertOk(materialMatchesSearch(mat, 'שק'));
    assertOk(materialMatchesSearch(mat, '729'));
    assertOk(!materialMatchesSearch(mat, 'סוכר'));
  });

  test('sanitizeMaterialBarcodes / getMaterialBarcodes — כמה ברקודים לחומר', () => {
    assertEqual(sanitizeBarcode('  7290001  '), '7290001');
    const codes = sanitizeMaterialBarcodes(['7290001', '7290001', '  7290002 ', '', '7290002']);
    assertEqual(codes.join(','), '7290001,7290002');
    const mat = { barcode: '111', barcodes: ['222', '111', '333'] };
    assertEqual(getMaterialBarcodes(mat).join(','), '111,222,333');
    const extra = { name: 'קמח', barcode: '111', barcodes: ['999888'] };
    assertOk(materialMatchesSearch(extra, '999'));
    assertOk(!materialMatchesSearch(extra, '8888'));
  });

  test('materialFieldFillPatch — ממלא מק״ט/הערות/MOQ חסרים', () => {
    const keep = { id: 1, name: 'קמח', sku: null, notes: null, minOrderQty: null };
    const patch = materialFieldFillPatch(keep, [
      { id: 2, sku: 'K-1', notes: 'קר', minOrderQty: 5 },
    ]);
    assertEqual(patch.sku, 'K-1');
    assertEqual(patch.notes, 'קר');
    assertEqual(patch.minOrderQty, 5);
  });

  test('pickMergeRecipeDefaultId — ברירת מחדל נשארת על ההצעה ששרדה', () => {
    const keep = { id: 1, name: 'סוכר', isRecipeDefault: false };
    const offerDefault = { id: 2, name: 'סוכר לבן', isRecipeDefault: true, supplierId: 20, unitPrice: 10 };
    const absorbed = { id: 3, name: 'סכר', isRecipeDefault: false };
    assertEqual(
      pickMergeRecipeDefaultId(keep, [offerDefault, absorbed], { preservedIds: [2] }),
      2,
    );
    assertEqual(
      pickMergeRecipeDefaultId({ ...keep, isRecipeDefault: true }, [offerDefault], { preservedIds: [2] }),
      1,
    );
    assertEqual(
      pickMergeRecipeDefaultId(keep, [{ ...offerDefault, id: 3, isRecipeDefault: true }], { preservedIds: [] }),
      1,
      'ברירת מחדל שנספגה → עוברת ליעד',
    );
  });

  test('resolveRecipeIngredientMaterial — אחרי איחוד ברירת מחדל מופיעה במתכון', () => {
    const offers = [
      { id: 1, name: 'סוכר', unitPrice: 10, packageWeightGrams: 1000, synonyms: ['סוכר לבן'], isRecipeDefault: false },
      { id: 2, name: 'סוכר', unitPrice: 7, packageWeightGrams: 1000, synonyms: ['סוכר לבן'], isRecipeDefault: true },
    ];
    const matById = new Map(offers.map((m) => [m.id, m]));
    const byNameKey = buildMaterialsByNameKey(offers);
    const resolved = resolveRecipeIngredientMaterial(
      { name: 'סוכר לבן', quantity: 1, unit: 'ק"ג', priceSource: 'max' },
      { matById, byNameKey },
    );
    assertEqual(resolved.mat?.id, 2, 'ברירת מחדל גוברת על מחיר גבוה יותר');
    assertOk(resolved.usedRecipeDefault);
  });

  test('getMaterialPortionProductIds — מערך מוצרים עם נפילה לשדה הישן', () => {
    assertEqual(getMaterialPortionProductIds(null).length, 0);
    assertEqual(getMaterialPortionProductIds({ portionProductId: 7 }).join(','), '7');
    assertEqual(getMaterialPortionProductIds({ portionProductIds: [3, 5, 3], portionProductId: 7 }).join(','), '3,5');
    assertEqual(getMaterialPortionProductIds({ portionProductIds: [], portionProductId: 9 }).join(','), '9');
    assertEqual(getMaterialPortionProductIds({ portionProductIds: [null, 'x', 4] }).join(','), '4');
  });

  test('rowFingerprint — מרכיב מתכון כולל חומר גלם (למניעת מיזוג ב-pull)', () => {
    const a = rowFingerprint('recipeIngredients', { recipeId: 5, name: 'קמח', sortOrder: 1, rawMaterialId: 10 });
    const b = rowFingerprint('recipeIngredients', { recipeId: 5, name: 'קמח', sortOrder: 1, rawMaterialId: 99 });
    assertOk(a !== b, 'different material must not match during pull');
  });

  test('ARRAY_FKS — categoryIds של תהליך ממופים לקטגוריות', () => {
    assertEqual(ARRAY_FKS.productionRuns?.categoryIds, 'categories');
  });

  test('uniqueProductsByName — תיעוד ייצור לא מציג אותו מוצר פעמיים', () => {
    const out = uniqueProductsByName([
      { id: 10, name: 'פלטת בסבוסה' },
      { id: 3, name: 'פלטת בסבוסה' },
      { id: 4, name: 'פלטת גזר' },
    ], { preferIds: [10] });
    assertEqual(out.length, 2);
    assertEqual(out[0].id, 10);
    assertEqual(out[1].id, 4);
    const linkedOnly = productsForFlowRun({
      linkedProducts: [{ id: 3, name: 'שטרודל תפוחים 30' }, { id: 8, name: 'שטרודל תפוחים 50' }],
      categoryProducts: [{ id: 1, name: 'עוגת גבינה' }, { id: 3, name: 'שטרודל תפוחים 30' }],
      wasteProducts: [{ id: 99, name: 'פחת' }],
    });
    assertEqual(linkedOnly.map((p) => p.id).sort().join(','), '3,8,99');
    const noLinks = productsForFlowRun({
      linkedProducts: [],
      categoryProducts: [{ id: 3, name: 'שטרודל תפוחים 30' }],
      wasteProducts: [{ id: 99, name: 'פחת' }],
    });
    assertEqual(noLinks.length, 1);
    assertEqual(noLinks[0].id, 3);
    const empty = productsForFlowRun({
      linkedProducts: [],
      categoryProducts: [],
      wasteProducts: [],
    });
    assertEqual(empty.length, 0);
    const cats = [
      { id: 5, name: 'שטרודל תפוחים', groupId: 2 },
      { id: 9, name: 'עוגות', groupId: 3 },
    ];
    const prods = [
      { id: 3, name: 'שטרודל תפוחים 30', categoryId: 5 },
      { id: 8, name: 'עוגת גבינה', categoryId: 9 },
    ];
    assertEqual(categoryIdsForFlowRun(
      { categoryIds: [99] },
      { categoryId: 5 },
      cats,
      prods,
    ).join(','), '5');
    assertEqual(categoryIdsForFlowRun(
      {},
      { categoryGroupId: 2 },
      cats,
      prods,
    ).join(','), '5');
    assertEqual(categoryIdsForFlowRun(
      { categoryIds: [5] },
      { categoryId: 9 },
      cats,
      prods,
    ).join(','), '5');
  });

  test('sanitizeProductId מקבל מספר ו-UUID', () => {
    assertEqual(sanitizeProductId(12), 12);
    assertEqual(sanitizeProductId('12'), 12);
    assertEqual(sanitizeProductId('3fc57122-44cf-4db5-9866-f24a3e9cec9b'), '3fc57122-44cf-4db5-9866-f24a3e9cec9b');
    assertEqual(sanitizeProductId('not-an-id'), null);
    assertEqual(sanitizeProductId(NaN), null);
  });

  test('שטרודל גבינה אוכמניות 30 מופיע בתזרים שטרודל גבינה גם בלי שיוך מפורש', () => {
    assertEqual(productMatchesFlowName('שטרודל גבינה אוכמניות 30', 'שטרודל גבינה'), true);
    assertEqual(productMatchesFlowName('שטורדל גבינה שוקולד 30', 'שטרודל גבינה'), true);
    assertEqual(productMatchesFlowName('שטרודל תפוח 30', 'שטרודל תפוחים'), true);
    assertEqual(productMatchesFlowName('שטרודל פרג 30', 'שטרודל גבינה'), false);
    const cheeseFlow = { id: 'c1c0b9e4-03d7-4628-aabd-8c464cebc40a', name: 'שטרודל גבינה' };
    const blueberry = { id: '3fc57122-44cf-4db5-9866-f24a3e9cec9b', name: 'שטרודל גבינה אוכמניות 30' };
    const apple = { id: 'aa', name: 'שטרודל תפוח 30' };
    const named = productsMatchingFlowName([blueberry, apple], cheeseFlow);
    assertEqual(named.map((p) => p.name).join(','), 'שטרודל גבינה אוכמניות 30');
    const out = productsForFlowRun({
      linkedProducts: [
        { id: '02f26a70-0382-4793-a2b2-a8f3ab7bf4c2', name: 'שטרודל גבינה 30' },
        { id: '821d2e1b-8aab-4f68-b1bc-525a0ee199e3', name: 'שטרודל גבינה אוכמניות 40' },
      ],
      categoryProducts: [blueberry, apple, { id: '02f26a70-0382-4793-a2b2-a8f3ab7bf4c2', name: 'שטרודל גבינה 30' }],
      relatedNameProducts: named,
      wasteProducts: [],
    });
    assertOk(out.some((p) => p.name === 'שטרודל גבינה אוכמניות 30'), 'אוכמניות 30 נכנס לתיעוד');
    assertEqual(out.some((p) => p.name === 'שטרודל תפוח 30'), false);
    const uuidKeep = uniqueProductsByName([
      { id: '3fc57122-44cf-4db5-9866-f24a3e9cec9b', name: 'שטרודל גבינה אוכמניות 30' },
      { id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', name: 'שטרודל גבינה אוכמניות 30' },
    ], { preferIds: ['3fc57122-44cf-4db5-9866-f24a3e9cec9b'] });
    assertEqual(uuidKeep.length, 1);
    assertEqual(uuidKeep[0].id, '3fc57122-44cf-4db5-9866-f24a3e9cec9b');
    assertEqual(idKey('3fc57122-44cf-4db5-9866-f24a3e9cec9b'), '3fc57122-44cf-4db5-9866-f24a3e9cec9b');
    assertEqual(idsEqual('3fc57122-44cf-4db5-9866-f24a3e9cec9b', '3fc57122-44cf-4db5-9866-f24a3e9cec9b'), true);
    const pmap = new Map([['3fc57122-44cf-4db5-9866-f24a3e9cec9b', blueberry]]);
    assertEqual(mapGetById(pmap, '3fc57122-44cf-4db5-9866-f24a3e9cec9b')?.name, 'שטרודל גבינה אוכמניות 30');
  });

  test('קראנץ גדול מופיע בתזרים קראנץ ובתזרים קראנץ קטן גדול', () => {
    const groups = [{ id: 10, name: 'רונדו ליין', sortOrder: 1 }];
    const categories = [
      { id: 7, name: 'קראנץ', groupId: 10, sortOrder: 1 },
      { id: 8, name: 'קראנץ גדול', groupId: 10, sortOrder: 2 },
      { id: 9, name: 'קראנץ מנגט', groupId: 10, sortOrder: 3 },
      { id: 11, name: 'בורקס', groupId: 10, sortOrder: 4 },
    ];
    const products = [
      { id: 1, name: 'קראנץ שוקולד', categoryId: 7, active: true },
      { id: 2, name: 'קראנץ שוקולד גדול', categoryId: 8, active: true },
      { id: 3, name: 'קראנץ קינמון גדול', categoryId: 8, active: true },
      { id: 4, name: 'קראנץ מנגאט שוקולד', categoryId: 9, active: true },
    ];
    const related = relatedSizeCategories(categories, categories[0]);
    assertEqual(related.map((c) => c.name).join(','), 'קראנץ גדול');
    const layout = buildProductsCatalogLayout(groups, categories, products);
    const crunchFlow = { id: 21, name: 'קראנץ', categoryId: 7, targetType: 'category', targetLabel: 'קראנץ' };
    const comboFlow = {
      id: 22, name: 'קראנץ קטן גדול', categoryId: null, categoryGroupId: 10,
      targetType: 'group', targetLabel: 'רונדו ליין', groupId: 10, groupName: 'רונדו ליין',
    };
    const crunchCats = categoriesForFlowLayout(crunchFlow, layout).map((c) => c.name).sort();
    assertOk(crunchCats.includes('קראנץ'), 'תזרים קראנץ כולל את הקטגוריה עצמה');
    assertOk(crunchCats.includes('קראנץ גדול'), 'תזרים קראנץ כולל קראנץ גדול');
    assertEqual(crunchCats.includes('קראנץ מנגט'), false);
    const comboCats = categoriesForFlowLayout(comboFlow, layout).map((c) => c.name);
    assertOk(comboCats.includes('קראנץ גדול'), 'תזרים קראנץ קטן גדול כולל קראנץ גדול');
    assertOk(comboCats.includes('קראנץ'), 'תזרים קראנץ קטן גדול כולל קראנץ');
    const withLinks = productsForFlowRun({
      linkedProducts: [{ id: 1, name: 'קראנץ שוקולד' }],
      categoryProducts: [{ id: 1, name: 'קראנץ שוקולד' }],
      relatedSizeProducts: [
        { id: 2, name: 'קראנץ שוקולד גדול' },
        { id: 3, name: 'קראנץ קינמון גדול' },
      ],
      wasteProducts: [],
    });
    assertEqual(withLinks.map((p) => p.name).sort((a, b) => a.localeCompare(b, 'he')).join(','), 'קראנץ קינמון גדול,קראנץ שוקולד,קראנץ שוקולד גדול');
    const fromRun = categoryIdsForFlowRun(
      { categoryIds: [7] },
      crunchFlow,
      categories,
      products,
    );
    assertOk(fromRun.some((id) => Number(id) === 7));
    assertOk(fromRun.some((id) => Number(id) === 8), 'תיעוד ייצור מוסיף את קטגוריית קראנץ גדול');
  });

  test('buildProductsCatalogLayout — אחרי שחזור הקטלוג מופיע פעם אחת', () => {
    const layout = buildProductsCatalogLayout(
      [
        { id: 1, name: 'מאפים', sortOrder: 2 },
        { id: 10, name: 'מאפים', sortOrder: 1 },
      ],
      [
        { id: 5, name: 'שטרודל', groupId: 1, sortOrder: 2 },
        { id: 40, name: 'שטרודל', groupId: 10, sortOrder: 1 },
        { id: 7, name: 'עוגות', groupId: 10, sortOrder: 2 },
      ],
      [
        { id: 119, name: 'שטרודל תפוחים 30', categoryId: 5, sortOrder: 2 },
        { id: 4, name: 'שטרודל תפוחים 30', categoryId: 40, sortOrder: 1 },
        { id: 8, name: 'שטרודל תפוחים 50', categoryId: 40, sortOrder: 2 },
        { id: 9, name: 'עוגת גבינה', categoryId: 7, sortOrder: 1 },
      ],
    );
    assertEqual(layout.groups.length, 1);
    assertEqual(layout.groups[0].id, 10);
    assertEqual(layout.groups[0].categories.length, 2);
    const strudel = layout.groups[0].categories.find((c) => c.name === 'שטרודל');
    assertEqual(Number(strudel.id), 40);
    assertEqual(strudel.products.map((p) => p.name).sort().join(','), 'שטרודל תפוחים 30,שטרודל תפוחים 50');
    assertEqual(strudel.products.find((p) => p.name === 'שטרודל תפוחים 30').id, 4);
    assertEqual(layout.ungrouped.length, 0);
    const ungroupedCopy = buildProductsCatalogLayout(
      [{ id: 10, name: 'מאפים', sortOrder: 1 }],
      [
        { id: 5, name: 'שטרודל', groupId: null, sortOrder: 2 },
        { id: 40, name: 'שטרודל', groupId: 10, sortOrder: 1 },
      ],
      [
        { id: 119, name: 'שטרודל תפוחים 30', categoryId: 5 },
        { id: 4, name: 'שטרודל תפוחים 30', categoryId: 40 },
        { id: 8, name: 'שטרודל תפוחים 50', categoryId: 5 },
      ],
    );
    assertEqual(ungroupedCopy.groups.length, 1);
    assertEqual(ungroupedCopy.ungrouped.length, 0);
    assertEqual(ungroupedCopy.groups[0].categories.length, 1);
    assertEqual(
      ungroupedCopy.groups[0].categories[0].products.map((p) => p.name).sort().join(','),
      'שטרודל תפוחים 30,שטרודל תפוחים 50',
    );
    const split = buildProductsCatalogLayout(
      [
        { id: 1, name: 'מאפים' },
        { id: 2, name: 'עוגות' },
      ],
      [
        { id: 5, name: 'ברירת מחדל', groupId: 1 },
        { id: 6, name: 'ברירת מחדל', groupId: 2 },
      ],
      [],
    );
    assertEqual(split.groups.length, 2);
    assertEqual(split.groups.reduce((n, g) => n + g.categories.length, 0), 2);
    const found = findLayoutCategory(ungroupedCopy, { categoryId: 5, categoryName: 'שטרודל' });
    assertEqual(Number(found.id), 40);
    const foundByOldId = findLayoutCategory(ungroupedCopy, { categoryId: 5 });
    assertEqual(Number(foundByOldId.id), 40);
    const missingCategoryTwin = buildProductsCatalogLayout(
      [{ id: 10, name: 'מאפים', sortOrder: 1 }],
      [{ id: 40, name: 'שטרודל', groupId: 10, sortOrder: 1 }],
      [
        { id: 4, name: 'שטרודל תפוחים 30', categoryId: 40 },
        { id: 119, name: 'שטרודל תפוחים 30', categoryId: 5 },
        { id: 200, name: 'מוצר בודד', categoryId: 99 },
      ],
    );
    assertEqual(missingCategoryTwin.groups[0].categories[0].products.length, 1);
    assertEqual(missingCategoryTwin.ungrouped.length, 1);
    assertEqual(missingCategoryTwin.ungrouped[0].id, 'orphans');
    assertEqual(missingCategoryTwin.ungrouped[0].products.map((p) => p.name).join(','), 'מוצר בודד');
  });

  test('שמן — נקנה לפי ליטר, מחושב בק״ג', () => {
    assertEqual(OIL_KG_PER_LITER, 0.92);
    assertEqual(sanitizeKgPerLiter('0,92'), 0.92);
    assertEqual(sanitizeKgPerLiter(''), null);
    assertEqual(sanitizeKgPerLiter(5), null, 'ערך לא הגיוני');
    // שמן סויה: 6.68 ₪ לליטר (אריזה של ליטר)
    const oil = { name: 'שמן סויה', unitPrice: 6.68, packageWeightGrams: 1000, kgPerLiter: 0.92 };
    assertEqual(getMaterialPricePerLiter(oil), 6.68);
    assertEqual(getMaterialPurchasePricePerKg(oil), 6.68, 'מחיר הרכישה נשאר כמו שהוזן (לליטר)');
    assertEqual(getMaterialEffectivePricePerKg(oil), 7.26, 'לחישוב: 6.68 ÷ 0.92');
    assertEqual(pricePerKgFromPerLiter(6.68, 0.92), 7.26);
    // מתכון בק״ג: 10 ק״ג × 7.26
    assertEqual(computeIngredientLineCost({ name: 'שמן סויה', quantity: 10, unitKind: 'kg' }, oil), 72.6);
    // מתכון בליטר: 5 ליטר × 0.92 × 7.26 ≈ 5 × 6.68
    assertEqual(computeIngredientLineCost({ name: 'שמן סויה', quantity: 5, unitKind: 'l' }, oil), 33.4);
    // אריזה של 18 ליטר ב-120 ₪
    const jerry = { unitPrice: 120, packageWeightGrams: 18000, kgPerLiter: 0.92 };
    assertEqual(getMaterialPricePerLiter(jerry), 6.67);
    assertEqual(getMaterialEffectivePricePerKg(jerry), 7.25);
    // חומר רגיל — בלי שינוי
    const flour = { unitPrice: 50, packageWeightGrams: 25000 };
    assertEqual(getMaterialEffectivePricePerKg(flour), 2);
    assertEqual(getMaterialPricePerLiter(flour), null);
    assertEqual(computeIngredientLineCost({ name: 'קמח', quantity: 2, unitKind: 'l' }, flour), 4, 'ליטר נספר כק״ג כמו קודם');
  });

  test('remote-race — אילו שמירות בזמן משיכה נשלחות לענן', () => {
    const row = { id: 5, batchNumber: '142', currentStepIndex: 1 };
    assertEqual(shouldRescueDeferredUpsert({ row, meta: null }), true, 'שורה חדשה בלי meta');
    assertEqual(shouldRescueDeferredUpsert({ row, meta: { syncId: '' } }), true, 'meta בלי syncId');
    assertEqual(shouldRescueDeferredUpsert({ row: null, meta: null }), false, 'שורה שנמחקה');
    assertEqual(shouldRescueDeferredUpsert({ row, meta: { syncId: 'a', deletedAt: 'x' } }), false, 'נמחקה בענן');
    assertEqual(shouldRescueDeferredUpsert({ row, meta: { syncId: 'a', base: { batchNumber: '142', currentStepIndex: 1 } } }), false, 'זהה ל-base — הגיעה מהענן');
    assertEqual(shouldRescueDeferredUpsert({ row, meta: { syncId: 'a', base: { batchNumber: '142', currentStepIndex: 0 } } }), true, 'השתנתה מאז הסנכרון');
    assertEqual(shouldRescueDeferredUpsert({ row, meta: { syncId: 'a' } }), false, 'מקושרת בלי base — כמו קודם');
    const prod = ['productionRuns'];
    assertEqual(shouldDeferRemoteRaceOp({ collection: 'rawMaterialPriceHistory', type: 'add', productionCollections: prod }), true, 'מחיר חדש בזמן משיכה');
    assertEqual(shouldDeferRemoteRaceOp({ collection: 'rawMaterials', type: 'update', productionCollections: prod }), false, 'עדכון קטלוג — לא (משיכה מלאה מעדכנת אלפי שורות)');
    assertEqual(shouldDeferRemoteRaceOp({ collection: 'productionRuns', type: 'update', productionCollections: prod }), true, 'ייצור — גם עדכון');
    assertEqual(shouldDeferRemoteRaceOp({ collection: 'rawMaterialPriceHistory', type: 'add', productionCollections: prod, paused: true }), false, 'שחזור — לא');
    assertEqual(shouldDeferRemoteRaceOp({ collection: 'settings', type: 'put', productionCollections: prod }), false, 'הגדרות — לא');
    assertEqual(shouldRepushUnsyncedLogRow({ row: { price: 360 }, meta: null }), true, 'שורת יומן בלי מזהה ענן — נשלחת');
    assertEqual(shouldRepushUnsyncedLogRow({ row: { price: 360 }, meta: { syncId: 'x' } }), false, 'כבר בענן');
    assertEqual(shouldRepushUnsyncedLogRow({ row: null, meta: null }), false, 'שורה שנמחקה');
    const ops = uniqueDeferredOps([
      { collection: 'productionRuns', localKey: '1' }, { collection: 'productionRuns', localKey: '1' },
      { collection: 'runStepStates', localKey: '1' }, { collection: 'productionRuns', localKey: '' }, null,
    ]);
    assertEqual(ops.length, 2);
  });

  test('overviewFlowsFromRows — תזרים ישן משויך לקטגוריה הייחודית', () => {
    const overview = overviewFlowsFromRows(
      [
        { id: 119, name: 'שטרודל תפוחים', categoryId: 5 },
        { id: 4, name: 'שטרודל תפוחים', categoryId: 40 },
        { id: 8, name: 'קראנץ׳', categoryId: 7 },
      ],
      [
        { flowId: 4 }, { flowId: 4 }, { flowId: 4 },
        { flowId: 119 }, { flowId: 119 },
        { flowId: 8 }, { flowId: 8 }, { flowId: 8 },
      ],
      [
        { id: 5, name: 'שטרודל', groupId: 1 },
        { id: 40, name: 'שטרודל', groupId: 10 },
        { id: 7, name: 'קראנץ׳', groupId: 10 },
      ],
      [
        { id: 1, name: 'מאפים' },
        { id: 10, name: 'מאפים' },
      ],
    );
    assertEqual(overview.length, 2);
    const strudel = overview.find((f) => f.name === 'שטרודל תפוחים');
    assertEqual(strudel.id, 4);
    assertEqual(Number(strudel.categoryId), 40);
    assertEqual(strudel.targetLabel, 'שטרודל');
    assertEqual(strudel.stepCount, 3, 'מספר שלבים אמיתי — לא כפול');
    assertEqual(overview.find((f) => f.name === 'קראנץ׳').stepCount, 3);
    assertEqual(overview.filter((f) => f.name === 'שטרודל תפוחים').length, 1);
    const dangling = overviewFlowsFromRows(
      [
        { id: 119, name: 'שטרודל תפוחים', categoryId: 5 },
        { id: 4, name: 'שטרודל תפוחים', categoryId: 40 },
      ],
      [],
      [{ id: 40, name: 'שטרודל', groupId: 10 }],
      [{ id: 10, name: 'מאפים' }],
    );
    assertEqual(dangling.length, 1);
    assertEqual(dangling[0].id, 4);
    assertEqual(Number(dangling[0].categoryId), 40);
    const remapped = overviewFlowsFromRows(
      [
        { id: 119, name: 'שטרודל תפוחים', categoryId: 5 },
        { id: 4, name: 'שטרודל תפוחים', categoryId: 99 },
      ],
      [
        { flowId: 4 }, { flowId: 4 }, { flowId: 4 }, { flowId: 4 }, { flowId: 4 }, { flowId: 4 },
        { flowId: 119 }, { flowId: 119 },
      ],
      [
        { id: 5, name: 'שטרודל', groupId: 1 },
        { id: 99, name: 'אחר', groupId: 2 },
      ],
      [
        { id: 1, name: 'מאפים' },
        { id: 2, name: 'כללי' },
      ],
    );
    assertEqual(remapped.filter((f) => f.name === 'שטרודל תפוחים').length, 1);
    assertEqual(remapped.find((f) => f.name === 'שטרודל תפוחים').id, 4);
  });

  test('uniqueFlowsByName — אותו תזרים לא מופיע פעמיים', () => {
    const out = uniqueFlowsByName([
      { id: 20, name: 'שטרודל תפוחים', categoryId: 5, categoryGroupId: null, stepCount: 0 },
      { id: 4, name: 'שטרודל תפוחים', categoryId: 5, categoryGroupId: null, stepCount: 6 },
      { id: 8, name: 'קראנץ׳', categoryId: 7, categoryGroupId: null, stepCount: 3 },
      { id: 9, name: 'קראנץ׳', categoryId: 7, categoryGroupId: null, stepCount: 3, isDefault: true },
    ]);
    assertEqual(out.length, 2);
    assertEqual(out.find((f) => f.name === 'שטרודל תפוחים').id, 4);
    assertEqual(out.find((f) => f.name === 'קראנץ׳').id, 9);
    const differentTargets = uniqueFlowsByName([
      { id: 1, name: 'ברירת מחדל', categoryId: 5, categoryGroupId: null },
      { id: 2, name: 'ברירת מחדל', categoryId: null, categoryGroupId: 3 },
    ]);
    assertEqual(differentTargets.length, 2);
    const restoredCopy = uniqueFlowsByName([
      { id: 119, name: 'שטרודל תפוחים', categoryId: 5, targetLabel: 'שטרודל', stepCount: 2 },
      { id: 4, name: 'שטרודל תפוחים', categoryId: 40, targetLabel: 'שטרודל', stepCount: 6 },
    ]);
    assertEqual(restoredCopy.length, 1);
    assertEqual(restoredCopy[0].id, 4);
    const restoredByCategoryName = uniqueFlowsByName([
      { id: 119, name: 'שטרודל תפוחים', categoryId: 5, categoryName: 'שטרודל', stepCount: 2 },
      { id: 4, name: 'שטרודל תפוחים', categoryId: 40, categoryName: 'שטרודל', stepCount: 6 },
    ]);
    assertEqual(restoredByCategoryName.length, 1);
    assertEqual(restoredByCategoryName[0].id, 4);
    const remappedCategory = uniqueFlowsByName([
      { id: 119, name: 'שטרודל תפוחים', categoryId: 5, targetLabel: 'שטרודל', stepCount: 2 },
      { id: 4, name: 'שטרודל תפוחים', categoryId: 99, targetLabel: 'אחר', stepCount: 6 },
    ]);
    assertEqual(remappedCategory.length, 1, 'אותו שם אחרי שחזור — גם אם הקטגוריה נהייתה אחר');
    assertEqual(remappedCategory[0].id, 4);
    const geresh = uniqueFlowsByName([
      { id: 8, name: 'קראנץ׳', categoryId: 7, stepCount: 2 },
      { id: 9, name: 'קראנץ', categoryId: 8, stepCount: 5 },
    ]);
    assertEqual(geresh.length, 1, 'קראנץ וקראנץ׳ הם אותו תזרים');
    assertEqual(geresh[0].id, 9);
  });

  test('buildFlowAliasLookup — היסטוריה מאחדת תזרים כפול אחרי שחזור', () => {
    const raw = [
      { id: 119, name: 'שטרודל תפוחים', categoryId: 5, categoryGroupId: null, stepCount: 2 },
      { id: 4, name: 'שטרודל תפוחים', categoryId: 5, categoryGroupId: null, stepCount: 6 },
      { id: 8, name: 'קראנץ׳', categoryId: 7, categoryGroupId: null, stepCount: 3 },
    ];
    const lookup = buildFlowAliasLookup(raw);
    assertEqual(canonicalFlowIdForRun({ flowId: 119 }, lookup), 4);
    assertEqual(canonicalFlowIdForRun({ flowId: 4 }, lookup), 4);
    assertEqual(canonicalFlowIdForRun({ flowId: 99, flowName: 'שטרודל תפוחים' }, lookup), 4);
    const ids = flowIdsForCanonical(4, lookup).sort((a, b) => a - b);
    assertEqual(ids.join(','), '4,119');
    assertEqual(canonicalFlowIdForRun({ flowId: 8 }, lookup), 8);
    const splitIds = buildFlowAliasLookup([
      { id: 119, name: 'שטרודל תפוחים', categoryId: 5, targetLabel: 'שטרודל', stepCount: 2 },
      { id: 4, name: 'שטרודל תפוחים', categoryId: 40, targetLabel: 'שטרודל', stepCount: 6 },
    ]);
    assertEqual(canonicalFlowIdForRun({ flowId: 119 }, splitIds), 4);
    assertEqual(flowIdsForCanonical(4, splitIds).sort((a, b) => a - b).join(','), '4,119');
    const incompleteCopy = buildFlowAliasLookup([
      { id: 119, name: 'שטרודל תפוחים', categoryId: 5, targetLabel: '', stepCount: 2 },
      { id: 4, name: 'שטרודל תפוחים', categoryId: 40, targetLabel: 'שטרודל', stepCount: 6 },
    ]);
    assertEqual(canonicalFlowIdForRun({ flowId: 119 }, incompleteCopy), 4);
    assertEqual(incompleteCopy.unique.length, 1);
    assertEqual(incompleteCopy.unique[0].id, 4);
    const missingRow = buildFlowAliasLookup(
      [{ id: 4, name: 'שטרודל תפוחים', categoryId: 40, targetLabel: 'שטרודל', stepCount: 6 }],
      { runs: [{ flowId: 119, flowName: 'שטרודל תפוחים' }] },
    );
    assertEqual(canonicalFlowIdForRun({ flowId: 119, flowName: 'שטרודל תפוחים' }, missingRow), 4);
    assertEqual(flowIdsForCanonical(4, missingRow).sort((a, b) => a - b).join(','), '4,119');
    const fuller = uniqueFlowsByName([
      { id: 119, name: 'שטרודל תפוחים', targetLabel: 'שטרודל', stepCount: 2 },
      { id: 4, name: 'שטרודל תפוחים', targetLabel: 'שטרודל', stepCount: 6 },
    ], { runCounts: new Map([[119, 40], [4, 1]]) });
    assertEqual(fuller.length, 1);
    assertEqual(fuller[0].id, 4);
  });

  test('uniqueHistoryFlowOptions — 235 מזהים ישנים מתאחדים למספר התזרים המלא', () => {
    const live = [
      { id: 4, name: 'שטרודל תפוחים' },
      { id: 8, name: 'קראנץ׳' },
    ];
    const runs = [
      { flowId: 4, flowName: 'שטרודל תפוחים' },
      { flowId: 119, flowName: 'שטרודל תפוחים' },
      { flowId: 200, flowName: 'שטרודל תפוחים' },
      { flowId: 8, flowName: 'קראנץ׳' },
      { flowId: 88, flowName: 'קראנץ׳' },
    ];
    const lookup = buildFlowAliasLookup([
      { id: 4, name: 'שטרודל תפוחים', targetLabel: 'שטרודל', stepCount: 6 },
      { id: 8, name: 'קראנץ׳', targetLabel: 'קראנץ׳', stepCount: 3 },
    ], { runs });
    const options = uniqueHistoryFlowOptions(live, runs, lookup);
    assertEqual(options.length, 2);
    assertEqual(options.filter((f) => f.deleted).length, 0);
    assertEqual(options.map((f) => f.id).sort((a, b) => a - b).join(','), '4,8');
    const defaultLookup = buildFlowAliasLookup([
      { id: 1, name: 'ברירת מחדל', categoryId: 10, targetType: 'category', targetLabel: 'שטרודל', stepCount: 6 },
      { id: 2, name: 'ברירת מחדל', categoryId: 20, targetType: 'category', targetLabel: 'קראנץ׳', stepCount: 4 },
    ], {
      runs: Array.from({ length: 80 }, (_, i) => ({
        flowId: 300 + i,
        flowName: 'ברירת מחדל',
        categoryId: i % 2 ? 10 : 20,
      })),
    });
    const defaultOptions = uniqueHistoryFlowOptions(defaultLookup.unique, [
      { flowId: 1, flowName: 'ברירת מחדל' },
      ...Array.from({ length: 80 }, (_, i) => ({ flowId: 300 + i, flowName: 'ברירת מחדל' })),
    ], defaultLookup);
    assertEqual(defaultOptions.length, 2);
    assertEqual(defaultOptions.filter((f) => f.deleted).length, 0);
    const catAndGroup = buildFlowAliasLookup([
      { id: 4, name: 'שטרודל תפוחים', categoryId: 40, targetType: 'category', targetLabel: 'שטרודל', groupId: 10, stepCount: 6 },
      { id: 90, name: 'שטרודל תפוחים', categoryId: null, categoryGroupId: 10, targetType: 'group', targetLabel: 'מאפים', groupId: 10, stepCount: 2 },
    ]);
    assertEqual(catAndGroup.unique.length, 1);
    assertEqual(catAndGroup.unique[0].id, 4);
    assertEqual(canonicalFlowIdForRun({ flowId: 90, flowName: 'שטרודל תפוחים' }, catAndGroup), 4);
  });

  test('shouldRetargetChildOnParentDedupe — תזרים כפול לא בולע שלבים וקישורים', () => {
    assertEqual(shouldRetargetChildOnParentDedupe('flows', 'flowSteps'), false);
    assertEqual(shouldRetargetChildOnParentDedupe('flows', 'productFlowLinks'), false);
    assertEqual(shouldRetargetChildOnParentDedupe('flows', 'flowChecklistItems'), false);
    assertEqual(shouldRetargetChildOnParentDedupe('flows', 'flowCleaningTasks'), false);
    assertEqual(shouldRetargetChildOnParentDedupe('flows', 'flowPortionPresets'), false);
    assertEqual(shouldRetargetChildOnParentDedupe('flows', 'productionRuns'), true);
    assertEqual(shouldRetargetChildOnParentDedupe('products', 'productionEntries'), true);
    assertOk(OWNED_CHILD_COLLECTIONS.flows.includes('flowSteps'));
    assertOk(FLOW_TEMPLATE_PURGE_COLLECTIONS.includes('productFlowLinks'));
    assertOk(FLOW_TEMPLATE_PURGE_COLLECTIONS.includes('groupPortionPresets'));
  });

  test('rowDedupeFingerprint — מרכיב מתכון מתעלם מחומר גלם', () => {
    const a = rowDedupeFingerprint('recipeIngredients', { recipeId: 5, name: 'קמח', sortOrder: 1, rawMaterialId: 10 });
    const b = rowDedupeFingerprint('recipeIngredients', { recipeId: 5, name: 'קמח', sortOrder: 1, rawMaterialId: 99 });
    assertEqual(a, b, 'same line with different material must be a duplicate for dedupe');
    const c = rowDedupeFingerprint('recipeIngredients', { recipeId: 5, name: 'קמח', sortOrder: 2, rawMaterialId: 10 });
    assertOk(a !== c, 'different sortOrder is a different line');
  });

  test('supplierCategoryRoleKey — אריזות/ניקיון/חומ״ג גם בשם שונה', () => {
    assertEqual(supplierCategoryRoleKey({ name: 'אריזה', isPackaging: false }), 'packaging');
    assertEqual(supplierCategoryRoleKey({ name: 'אריזות', isPackaging: true }), 'packaging');
    assertEqual(supplierCategoryRoleKey({ name: 'חומרי ניקיון' }), 'cleaning');
    assertEqual(supplierCategoryRoleKey({ name: 'ניקיון מטבח', isCleaning: false }), 'cleaning');
    assertEqual(supplierCategoryRoleKey({ name: 'חומרי גלם' }), 'raw');
    assertEqual(supplierCategoryRoleKey({ name: 'חומרי גלם יבשים' }), 'raw');
    assertEqual(supplierCategoryRoleKey({ name: 'ייבוא ממתכונים' }), 'import');
    assertEqual(supplierCategoryRoleKey({ name: 'יבוא ממתכון' }), 'import');
    assertEqual(supplierCategoryRoleKey({ name: 'חלב ומוצריו' }), null);
  });

  test('inferRawMaterialSupplierRole — אריזות רק עם packagingKind, אחרת חומ״ג', () => {
    const packCat = new Map([[9, { id: 9, name: 'אריזות', isPackaging: true }]]);
    assertEqual(inferRawMaterialSupplierRole({ name: 'קמח', supplierCategoryId: 9 }, packCat), 'raw');
    assertEqual(
      inferRawMaterialSupplierRole({ name: 'קמח', packagingKind: 'carton', supplierCategoryId: 9 }, packCat),
      'raw',
      'packagingKind אוטומטי על שם מזון → חומ״ג',
    );
    assertEqual(
      inferRawMaterialSupplierRole({ name: 'קופסת קרטון', packagingKind: 'carton', supplierCategoryId: 9 }, packCat),
      'packaging',
    );
    assertEqual(inferRawMaterialSupplierRole({ name: 'סבון כלים', supplierCategoryId: 9 }, packCat), 'cleaning');
  });

  test('compareSupplierCategories — חומרי גלם, אריזות, חומרי ניקיון', () => {
    const cats = [
      { id: 3, name: 'חומרי ניקיון', isCleaning: true, sortOrder: 1 },
      { id: 2, name: 'אריזות', isPackaging: true, sortOrder: 2 },
      { id: 1, name: 'חומרי גלם', sortOrder: 9 },
      { id: 4, name: 'חלב ומוצריו', sortOrder: 3 },
      { id: 5, name: 'ייבוא ממתכונים', sortOrder: 1 },
    ];
    cats.sort(compareSupplierCategories);
    assertEqual(
      cats.map((c) => c.name).join('|'),
      'חומרי גלם|אריזות|חומרי ניקיון|ייבוא ממתכונים|חלב ומוצריו',
    );
  });

  test('rowDedupeFingerprint — חומר גלם מתעלם מקטגוריית ספק', () => {
    const a = rowDedupeFingerprint('rawMaterials', {
      name: 'קמח', supplierId: 3, supplierCategoryId: 1,
    });
    const b = rowDedupeFingerprint('rawMaterials', {
      name: 'קמח', supplierId: 3, supplierCategoryId: 99,
    });
    assertEqual(a, b, 'same name+supplier under different categories is a duplicate');
    const c = rowDedupeFingerprint('rawMaterials', {
      name: 'קמח', supplierId: 4, supplierCategoryId: 1,
    });
    assertOk(a !== c, 'different supplier is a different material');
    // pull-match עדיין מבחין לפי קטגוריה
    const pullA = rowFingerprint('rawMaterials', {
      name: 'קמח', supplierId: 3, supplierCategoryId: 1,
    });
    const pullB = rowFingerprint('rawMaterials', {
      name: 'קמח', supplierId: 3, supplierCategoryId: 99,
    });
    assertOk(pullA !== pullB, 'pull fingerprint still includes category');
  });

  test('sameNumericId — מחרוזת מול מספר אחרי סנכרון', () => {
    assertOk(sameNumericId('12', 12));
    assertOk(sameNumericId(12, 12));
    assertOk(!sameNumericId('12', 13));
    assertOk(!sameNumericId(null, 1));
    assertOk(!sameNumericId('', 1));
    assertOk(sameNumericId('29e3d28b-0cf8-4a47-9bd4-77a478a0a783', '29e3d28b-0cf8-4a47-9bd4-77a478a0a783'));
    assertOk(!sameNumericId('29e3d28b-0cf8-4a47-9bd4-77a478a0a783', '78122065-1d0b-47e7-83de-3732ddb23b7c'));
  });

  test('rowFingerprint — מזהי ספק/קטגוריה כמחרוזת מתלכדים למספר', () => {
    const a = rowFingerprint('rawMaterials', {
      name: 'קמח', supplierId: '3', supplierCategoryId: '1',
    });
    const b = rowFingerprint('rawMaterials', {
      name: 'קמח', supplierId: 3, supplierCategoryId: 1,
    });
    assertEqual(a, b);
    const sa = rowFingerprint('suppliers', { name: 'מאפיית על', categoryId: '9' });
    const sb = rowFingerprint('suppliers', { name: 'מאפיית על', categoryId: 9 });
    assertEqual(sa, sb);
    const ua = rowFingerprint('suppliers', {
      name: 'פלסטווק', categoryId: '78122065-1d0b-47e7-83de-3732ddb23b7c',
    });
    const ub = rowFingerprint('suppliers', {
      name: 'פלסטווק', categoryId: '29e3d28b-0cf8-4a47-9bd4-77a478a0a783',
    });
    assertOk(ua !== ub, 'UUID categories stay distinct in supplier fingerprint');
    assertOk(!ua.includes('NaN'), 'UUID category fingerprint is not NaN');
  });

  test('rowDedupeFingerprint — בלי ספק לא ממזגים בין קטגוריות', () => {
    const a = rowDedupeFingerprint('rawMaterials', {
      name: 'שמן', supplierId: null, supplierCategoryId: 1,
    });
    const b = rowDedupeFingerprint('rawMaterials', {
      name: 'שמן', supplierId: null, supplierCategoryId: 2,
    });
    assertOk(a !== b, 'שני שמנים בלי ספק בקטגוריות שונות נשארים נפרדים');
    const c = rowDedupeFingerprint('rawMaterials', {
      name: 'שמן', supplierId: '', supplierCategoryId: 1,
    });
    assertEqual(a, c);
  });

  test('rowDedupeFingerprint — קטגוריית ספק לפי תפקיד (אריזה/ניקיון/חומ״ג) גם בשם שונה', () => {
    const a = rowDedupeFingerprint('supplierCategories', { name: 'אריזה', isPackaging: true });
    const b = rowDedupeFingerprint('supplierCategories', { name: 'אריזות', isPackaging: false });
    assertEqual(a, b, 'same packaging role under different names is a duplicate');
    const cleaning = rowDedupeFingerprint('supplierCategories', { name: 'חומרי ניקיון', isCleaning: true });
    assertOk(a !== cleaning, 'packaging and cleaning roles must not collapse');
    // חומ״ג — גם seed «יבשים» מתמזג עם «חומרי גלם»
    const rawA = rowDedupeFingerprint('supplierCategories', { name: 'חומרי גלם' });
    const rawB = rowDedupeFingerprint('supplierCategories', { name: 'חומרי גלם יבשים' });
    assertEqual(rawA, rawB, 'raw materials category variants must merge');
    const dairy = rowDedupeFingerprint('supplierCategories', { name: 'חלב ומוצריו' });
    assertOk(rawA !== dairy, 'other categories still require an exact name match');
    const importA = rowDedupeFingerprint('supplierCategories', { name: 'ייבוא ממתכונים' });
    const importB = rowDedupeFingerprint('supplierCategories', { name: 'יבוא ממתכון' });
    assertEqual(importA, importB, 'import-from-recipes variants must merge');
    assertOk(importA !== rawA, 'import role must not collapse into raw');
    // pull-match (rowFingerprint) עדיין מבחין לפי שם מדויק
    const pullA = rowFingerprint('supplierCategories', { name: 'אריזה' });
    const pullB = rowFingerprint('supplierCategories', { name: 'אריזות' });
    assertOk(pullA !== pullB, 'strict pull fingerprint still distinguishes by exact name');
  });

  test('rowFingerprint — קישורי מנות וסקופים של אפייה', () => {
    assertEqual(
      rowFingerprint('portionPresetLinks', { portionPresetId: 3, linkType: 'product', targetId: 42 }),
      'portionPresetLinks|3|product|42',
    );
    assertEqual(
      rowFingerprint('bakingProfileScopes', { bakingProfileId: 2, scopeType: 'category', scopeId: 7 }),
      'bakingProfileScopes|2|category|7',
    );
    assertEqual(rowFingerprint('portionPresetLinks', { linkType: 'product', targetId: 42 }), '');
  });

  test('catalogMatchKey — תזרים אחרי שחזור לפי שם קטגוריה לא לפי מזהה', () => {
    const maps = buildCatalogNameMaps(
      [
        { id: 5, name: 'שטרודל', groupId: 1 },
        { id: 40, name: 'שטרודל', groupId: 10 },
        { id: 7, name: 'קראנץ׳', groupId: 10 },
      ],
      [
        { id: 1, name: 'מאפים' },
        { id: 10, name: 'מאפים' },
      ],
    );
    assertEqual(
      catalogMatchKey('flows', { name: 'שטרודל תפוחים', categoryId: 5 }, maps),
      catalogMatchKey('flows', { name: 'שטרודל תפוחים', categoryId: 40 }, maps),
    );
    assertEqual(
      catalogMatchKey('flows', { name: 'שטרודל תפוחים', categoryId: 5 }, maps),
      catalogMatchKey('flows', { name: 'שטרודל תפוחים', categoryId: 7 }, maps),
    );
    assertEqual(
      catalogMatchKey('flows', { name: 'קראנץ', categoryId: 5 }, maps),
      catalogMatchKey('flows', { name: 'קראנץ׳', categoryId: 7 }, maps),
    );
    assertOk(
      catalogMatchKey('flows', { name: 'ברירת מחדל', categoryId: 5 }, maps)
        !== catalogMatchKey('flows', { name: 'ברירת מחדל', categoryId: 7 }, maps),
    );
    assertEqual(
      catalogMatchKey('categories', { name: 'שטרודל', groupId: 1 }, maps),
      catalogMatchKey('categories', { name: 'שטרודל', groupId: 10 }, maps),
    );
  });

  test('rowFingerprint — שיוך מוצר לתזרים מנרמל id מספרי', () => {
    assertEqual(
      rowFingerprint('productFlowLinks', { productId: 5, flowId: 3 }),
      'productFlowLinks|5|3',
    );
    assertEqual(
      rowFingerprint('productFlowLinks', { productId: '5', flowId: '3' }),
      rowFingerprint('productFlowLinks', { productId: 5, flowId: 3 }),
    );
    assertOk(
      rowFingerprint('productFlowLinks', {
        productId: 'bffb36b0-e9d0-4190-8e6c-c9eaba9e94e1',
        flowId: '23131037-b142-4bcd-ac82-08d42c6d4569',
      }) !== rowFingerprint('productFlowLinks', {
        productId: '87291611-6584-4726-b101-235e0b4b3bcf',
        flowId: '23131037-b142-4bcd-ac82-08d42c6d4569',
      }),
    );
  });

  test('rowFingerprint — לכל טבלת קישור יש מזהה השוואה', () => {
    const rows = {
      targets: { scope: 'product', scopeId: 4, period: '2026-07' },
      processLogs: { date: '2026-07-21', categoryId: 2, activity: 'ניקיון' },
      activityPresets: { name: 'שטיפה', categoryId: 2 },
      flowPortionPresets: { flowId: 3, name: 'מנה', sortOrder: 1 },
      groupPortionPresets: { name: 'מנה', categoryGroupId: 1, sourceRecipeId: 8 },
      groupPreparations: { name: 'הכנה', categoryGroupId: 1, categoryId: 2 },
      checklistTasks: { name: 'בדיקה', categoryGroupId: 1, categoryId: 2 },
      flowChecklistItems: { flowId: 3, checklistTaskId: 9 },
      flowCleaningTasks: { flowId: 3, name: 'ניקוי תנור' },
      productPreparations: { productId: 5, name: 'הפשרה' },
      bakingProfileProducts: { bakingProfileId: 2, productId: 5 },
      productionMachineFields: { machineId: 1, name: 'טמפרטורה' },
      productionMachineProducts: { machineId: 1, targetType: 'product', productId: 5 },
      productionMachineProductValues: { assignmentId: 4, fieldId: 6 },
      supplierShortages: { supplierId: 2, rawMaterialId: 11 },
      weeklyProductionPlanItems: { planId: 3, productId: 5 },
      managerPlans: { planType: 'weekly', anchorDate: '2026-07-20' },
      managerPlanItems: {
        planType: 'weekly', anchorDate: '2026-07-20', dayOffset: 1, itemKind: 'text', label: 'לבדוק מלאי',
      },
      managerTasks: { createdAt: '2026-07-21T08:00:00', department: 'bakery', title: 'לתקן מיקסר' },
      managerIncidents: { createdAt: '2026-07-21T08:00:00', department: 'bakery', title: 'תקלה' },
      managerShiftNotes: { createdAt: '2026-07-21T08:00:00', date: '2026-07-21', department: 'bakery' },
      managerEmployees: { name: 'דנה', responsibilityAreaId: 3 },
      departmentCleaningTasks: { listId: 2, name: 'רצפה' },
      purchaseItems: { name: 'שקיות', categoryId: 4 },
    };
    for (const [collection, row] of Object.entries(rows)) {
      assertOk(isSyncCollection(collection), `${collection} אמור להיות בטבלאות הסנכרון`);
      assertOk(rowFingerprint(collection, row), `${collection} חייב מזהה השוואה`);
    }
  });

  test('rowFingerprint — טבלאות ניהול מפרידות בין שורות שונות', () => {
    const task = { createdAt: '2026-07-21T08:00:00', department: 'bakery', title: 'לתקן מיקסר' };
    assertOk(
      rowFingerprint('managerTasks', task)
        !== rowFingerprint('managerTasks', { ...task, createdAt: '2026-07-21T09:00:00' }),
      'שתי משימות בשעות שונות אינן אותה שורה',
    );
    assertOk(
      rowFingerprint('managerTasks', task) !== rowFingerprint('managerIncidents', task),
      'משימה ותקלה לא מתמזגות',
    );
    const item = {
      planType: 'weekly', anchorDate: '2026-07-20', dayOffset: 1, itemKind: 'text', label: 'לבדוק מלאי',
    };
    assertOk(
      rowFingerprint('managerPlanItems', item)
        !== rowFingerprint('managerPlanItems', { ...item, dayOffset: 2 }),
      'אותו טקסט ביום אחר אינו אותה שורה',
    );
    assertEqual(rowFingerprint('managerTasks', { department: 'bakery', title: 'ללא זמן' }), '');
  });

  test('rowDedupeFingerprint — משימות צ׳קליסט לפי שם+קבוצה+קטגוריה', () => {
    const a = rowDedupeFingerprint('checklistTasks', {
      name: 'הכנת בצק', categoryGroupId: 1, categoryId: 5,
    });
    const b = rowDedupeFingerprint('checklistTasks', {
      name: ' הכנת בצק ', categoryGroupId: 1, categoryId: 5,
    });
    assertEqual(a, b);
    assertOk(
      rowDedupeFingerprint('checklistTasks', {
        name: 'הכנת בצק', categoryGroupId: 1, categoryId: 5,
      }) !== rowDedupeFingerprint('checklistTasks', {
        name: 'הכנת בצק', categoryGroupId: 1, categoryId: 9,
      }),
    );
  });

  test('rowDedupeFingerprint — צ׳קליסט ריצה לפי שם ולא לפי id משימה', () => {
    const a = rowDedupeFingerprint('runPreparationChecks', {
      runId: 3, flowPreparationId: 10, name: 'הכנת בצק',
    });
    const b = rowDedupeFingerprint('runPreparationChecks', {
      runId: 3, flowPreparationId: 99, name: 'הכנת בצק',
    });
    assertEqual(a, b);
  });

  test('rowDedupeFingerprint — רישומי ייצור מתעלמים מ-runId', () => {
    const withRun = rowDedupeFingerprint('productionEntries', {
      date: '2026-07-21', productId: 5, quantity: 1050, runId: 9,
    });
    const nullRun = rowDedupeFingerprint('productionEntries', {
      date: '2026-07-21', productId: 5, quantity: 1050, runId: null,
    });
    assertEqual(withRun, nullRun);
    assertEqual(withRun, 'productionEntries|2026-07-21|5|1050|0');
    assertEqual(
      rowDedupeFingerprint('productionEntries', {
        date: '2026-07-21', productId: 5, quantity: '1050', runId: null,
      }),
      withRun,
    );
    assertOk(
      rowFingerprint('productionEntries', {
        date: '2026-07-21', productId: 5, quantity: 1050, runId: 9,
      }) !== rowFingerprint('productionEntries', {
        date: '2026-07-21', productId: 5, quantity: 1050, runId: null,
      }),
      'pull-match fingerprint still distinguishes runId',
    );
    assertEqual(
      rowDedupeFingerprint('productionEntries', {
        date: '2026-07-21', productId: 5, quantity: 1050, productName: 'שטרודל תפוח 30',
      }),
      rowDedupeFingerprint('productionEntries', {
        date: '2026-07-21', productId: 99, quantity: 1050, productName: 'שטרודל תפוח 30',
      }),
      'same name leftover product ids collapse',
    );
    assertOk(
      rowDedupeFingerprint('productionEntries', {
        date: '2026-07-21', productId: 5, quantity: 1050, isWaste: true,
      }) !== rowDedupeFingerprint('productionEntries', {
        date: '2026-07-21', productId: 5, quantity: 1050, isWaste: false,
      }),
      'good and waste entries do not collapse',
    );
  });

  test('isValidISODate — סינון חודש דורש תאריך מלא', () => {
    assertOk(isValidISODate('2026-07-01'));
    assertOk(!isValidISODate('2026-07'));
    assertOk(!isValidISODate('2026-07-1'));
    const prefix = '2026-07';
    const dates = ['2026-07-01', '2026-06-30', '2026-07', 'bad'];
    const filtered = dates.filter((d) => isValidISODate(d) && d.startsWith(prefix));
    assertEqual(filtered.join(','), '2026-07-01');
  });

  test('POLYMORPHIC_FKS — מיפוי יעדים לפי סוג', () => {
    assertEqual(POLYMORPHIC_FKS.portionPresetLinks.targets.product, 'products');
    assertEqual(POLYMORPHIC_FKS.portionPresetLinks.targets.category, 'categories');
    assertEqual(POLYMORPHIC_FKS.portionPresetLinks.targets.group, 'categoryGroups');
    assertEqual(POLYMORPHIC_FKS.bakingProfileScopes.idField, 'scopeId');
    assertEqual(POLYMORPHIC_FKS.bakingProfileScopes.typeField, 'scopeType');
  });

  test('shouldApplyRemote — last-write-wins', () => {
    assertOk(shouldApplyRemote(null, '2026-07-24T10:00:00.000Z'));
    assertOk(shouldApplyRemote('2026-07-24T09:00:00.000Z', '2026-07-24T10:00:00.000Z'));
    assertOk(!shouldApplyRemote('2026-07-24T11:00:00.000Z', '2026-07-24T10:00:00.000Z'));
    assertOk(shouldApplyRemote('2026-07-24T10:00:00.000Z', '2026-07-24T10:00:00.000Z'));
  });

  test('sync collections registry — כל האוספים ממופים לטבלה', () => {
    const ordered = orderedCollections();
    assertOk(ordered.length >= 40);
    assertOk(isSyncCollection('rawMaterials'));
    assertOk(isSyncCollection('products'));
    assertEqual(COLLECTION_TABLE.rawMaterials, 'sync_raw_materials');
    assertEqual(COLLECTION_TABLE.settings, 'sync_app_settings');
    for (const c of ordered) {
      assertOk(!!COLLECTION_TABLE[c], `missing table for ${c}`);
    }
  });

  test('HACCP — workspace מלא כולל PRP ויומן ניטור', () => {
    assertEqual(WORKSPACES.haccp?.defaultScreen, 'haccp');
    assertOk(HACCP_STEPS.some((s) => s.id === 'prp' && s.status === 'available'));
    assertOk(HACCP_STEPS.some((s) => s.id === 'hazard' && s.status === 'available'));
    assertOk(HACCP_STEPS.some((s) => s.id === 'ccp' && s.status === 'available'));
    assertOk(HACCP_STEPS.some((s) => s.id === 'limits' && s.status === 'available'));
    assertOk(HACCP_STEPS.some((s) => s.id === 'monitoring' && s.status === 'available'));
    assertOk(HACCP_STEPS.some((s) => s.id === 'monitor_log' && s.status === 'available'));
    assertOk(HACCP_STEPS.some((s) => s.id === 'corrective' && s.status === 'available'));
    assertOk(HACCP_STEPS.some((s) => s.id === 'verification' && s.status === 'available'));
    assertOk(HACCP_STEPS.some((s) => s.id === 'documentation' && s.status === 'available'));
    assertOk(HACCP_PRP_TOPICS.length >= 10);
    assertOk(HACCP_PRP_TOPICS.every((t) => t.id && t.label));
    assertOk(isSyncCollection('haccpHazards'));
    assertOk(isSyncCollection('haccpCcps'));
    assertOk(isSyncCollection('haccpCriticalLimits'));
    assertOk(isSyncCollection('haccpMonitoring'));
    assertOk(isSyncCollection('haccpMonitoringLogs'));
    assertOk(isSyncCollection('haccpCorrectiveActions'));
    assertOk(isSyncCollection('haccpVerificationProcs'));
    assertOk(isSyncCollection('haccpDocuments'));
    assertOk(isSyncCollection('haccpPrpControls'));
    assertEqual(COLLECTION_TABLE.haccpCcps, 'sync_haccp_ccps');
    assertEqual(COLLECTION_TABLE.haccpCriticalLimits, 'sync_haccp_critical_limits');
    assertEqual(COLLECTION_TABLE.haccpMonitoring, 'sync_haccp_monitoring');
    assertEqual(COLLECTION_TABLE.haccpMonitoringLogs, 'sync_haccp_monitoring_logs');
    assertEqual(COLLECTION_TABLE.haccpCorrectiveActions, 'sync_haccp_corrective_actions');
    assertEqual(COLLECTION_TABLE.haccpVerificationProcs, 'sync_haccp_verification_procs');
    assertEqual(COLLECTION_TABLE.haccpDocuments, 'sync_haccp_documents');
    assertEqual(COLLECTION_TABLE.haccpPrpControls, 'sync_haccp_prp_controls');
    assertEqual(
      rowFingerprint('haccpCcps', {
        planId: 7,
        flowStepId: 3,
        name: 'אפייה',
        code: 'CCP-1',
        decision: 'ccp',
        hazardId: 9,
      }),
      'haccpCcps|7|3|CCP-1|ccp|9',
    );
    assertEqual(
      rowFingerprint('haccpCriticalLimits', {
        planId: 7,
        ccpId: 2,
        parameter: 'core_temp',
        operator: 'gte',
        value: '75',
        valueText: '',
      }),
      'haccpCriticalLimits|7|2|core_temp|gte|75|',
    );
    assertEqual(
      rowFingerprint('haccpMonitoring', {
        planId: 7,
        ccpId: 2,
        limitId: 5,
        what: 'טמפרטורת ליבה',
        method: 'thermometer',
        frequency: 'every_batch',
      }),
      'haccpMonitoring|7|2|5|טמפרטורת ליבה|thermometer|every_batch',
    );
    assertEqual(
      rowFingerprint('haccpMonitoringLogs', {
        planId: 7,
        ccpId: 2,
        recordedAt: '2026-08-04T10:30',
        result: 'ok',
        value: '76',
        batchCode: 'A1',
      }),
      'haccpMonitoringLogs|7|2|2026-08-04T10:30|ok|76|a1',
    );
    assertEqual(
      rowFingerprint('haccpCorrectiveActions', {
        planId: 7,
        ccpId: 2,
        limitId: 5,
        deviation: 'חריגה מטמפרטורה',
        immediateAction: 'עצירת תהליך',
        productDisposition: 'hold_evaluate',
      }),
      'haccpCorrectiveActions|7|2|5|חריגה מטמפרטורה|עצירת תהליך|hold_evaluate',
    );
    assertEqual(
      rowFingerprint('haccpVerificationProcs', {
        planId: 7,
        ccpId: null,
        method: 'records_review',
        activity: 'סקירת רשומות ניטור',
        frequency: 'weekly',
      }),
      'haccpVerificationProcs|7||records_review|סקירת רשומות ניטור|weekly',
    );
    assertEqual(
      rowFingerprint('haccpDocuments', {
        planId: 7,
        docKind: 'monitoring',
        title: 'טופס ניטור CCP',
        retentionYears: 2,
      }),
      'haccpDocuments|7|monitoring|טופס ניטור ccp|2',
    );
    assertEqual(
      rowFingerprint('haccpPrpControls', {
        planId: 7,
        topicId: 'hygiene',
        status: 'implemented',
        procedureSummary: 'הדרכת היגיינה וצ׳קליסט כניסה',
      }),
      'haccpPrpControls|7|hygiene|implemented|הדרכת היגיינה וצ׳קליסט כניסה',
    );
    assertEqual(
      formatCriticalLimit({ parameter: 'core_temp', operator: 'gte', value: '75', unit: '°C' }),
      'טמפרטורת ליבה: ≥ 75 °C',
    );
    assertEqual(haccpMonitorMethodLabel('thermometer'), 'מדידת טמפרטורה (מדחום / גשוש)');
    assertEqual(haccpMonitorFrequencyLabel('every_batch'), 'כל אצווה / כל ייצור');
    assertEqual(haccpProductDispositionLabel('hold_evaluate'), 'החזקה / הערכה (מעוכב)');
    assertEqual(haccpVerificationMethodLabel('observation'), 'תצפית ישירה');
    assertEqual(haccpVerificationFrequencyLabel('after_deviation'), 'בעקבות חריגה / פעולה מתקנת');
    assertEqual(haccpDocKindLabel('calibration'), 'יומן כיול ציוד מדידה');
    assertEqual(haccpDocFormatLabel('both'), 'נייר + דיגיטלי');
    assertEqual(haccpMonitorLogResultLabel('deviation'), 'חריגה');
    assertEqual(haccpPrpTopicLabel('allergens'), 'ניהול אלרגנים');
    assertEqual(haccpPrpStatusLabel('implemented'), 'מיושם');
  });

  test('userRoleLabel — תרגום תפקידים לעברית', () => {
    assertEqual(userRoleLabel('production'), 'ייצור');
    assertEqual(userRoleLabel('quality'), 'איכות');
    assertEqual(userRoleLabel('manager'), 'מנהל');
    assertEqual(userRoleLabel('admin'), 'מנהל מערכת');
    assertEqual(userRoleLabel('unknown'), 'ייצור');
  });

  test('userStatusLabel — סטטוס חשבון', () => {
    assertEqual(userStatusLabel('pending'), 'ממתין לאישור');
    assertEqual(userStatusLabel('active'), 'פעיל');
    assertEqual(userStatusLabel('rejected'), 'נדחה');
  });

  test('ספירת מלאי — חיבור בתוך השדה', () => {
    const P = StockCount.parseCountInput;
    assertEqual(P('12+5+3'), 20);
    assertEqual(P(' 2.5 + 0.25 + '), 2.75);
    assertEqual([P(''), P('+'), P('0')].join('|'), '||0');
    for (const bad of ['1,250', '5-2', '3*4', '1++2', 'abc', '1.2.3', '9999999']) assertOk(Number.isNaN(P(bad)), bad);
  });

  test('ספירת מלאי — קרטונים + יחידות, אריזות × משקל', () => {
    const T = StockCount.countTotals;
    const p = StockCount.productCountDef({ name: 'עוגה', unitPrice: 30, rawMaterialsCost: 10, packagingCost: 1, unitsPerCarton: 6 });
    assertEqual(T(p, { packs: '10+2', open: '5' }).total, 77);
    assertOk(T({ ...p, packSize: null }, { packs: '2' }).missingSize, 'לא ידוע כמה בקרטון');
    assertEqual(T({ ...p, packSize: null }, { packs: '2', packSize: 8 }).total, 16, 'גודל שנרשם בספירה');
    assertEqual(T(p, { packs: '0', open: '' }).counted, false, '0 לא נחשב');
    const m = StockCount.materialCountDef({ name: 'קמח', unit: 'שק', unitPrice: 100, packageWeightGrams: 25000 }, 'raw');
    assertEqual([T(m, { packs: '4', open: '12.5' }).total, m.price].join('|'), '112.5|4');
    assertEqual(StockCount.materialCountDef({ name: 'א', unit: 'שק', unitPrice: 100 }, 'raw').price, null, 'מחיר של שק בלי משקל לא ברור');
    assertEqual(StockCount.materialCountDef({ name: 'מים', isFree: true }, 'raw').price, 0);
    const pack = StockCount.materialCountDef({ name: 'כוסות', unit: 'חבילה', unitPrice: 50, packUnitsCount: 100 }, 'packaging');
    assertEqual([pack.price, T(pack, { packs: '2', open: '30' }).total].join('|'), '0.5|230');
    const kg = StockCount.productCountDef({ name: 'עוגיות', priceUnit: 'kg', unitPrice: 40, rawMaterialsCost: 12 });
    assertEqual([kg.unit, kg.packLabel, kg.price, kg.salePrice].join('|'), 'ק״ג||12|40');
    const kgUnit = StockCount.productCountDef({ name: 'פלטה', priceUnit: 'kg', unitPrice: 40, rawMaterialsCost: 12, unitWeightKg: 0.5 });
    assertEqual([kgUnit.unit, kgUnit.price, kgUnit.salePrice].join('|'), 'יח׳|6|20', 'עלות ק״ג הופכת לעלות ליחידה');
  });

  test('ספירת מלאי — אקסל: רק מה שנספר, לפי הסדר והבחירה', () => {
    const def = (section, cat, name, price) => ({ section, cat, name, ref: name, refs: [name], kind: 'material', packLabel: '', unit: 'יח׳', price });
    const rows = StockCount.buildCountRows([
      def('raw', 'קמחים', 'קמח', 4), def('raw', 'קמחים', 'סולת', 5), def('raw', 'שומנים', 'שמן', null),
      def('products', 'עוגות', 'עוגה', 10), def('packaging', 'קרטון', 'קרטון', 2),
      { ...def('raw', 'קמחים', 'מאוחד', 3), refs: ['מאוחד', 'ישן'] }, { ...def('raw', 'קמחים', 'לא פעיל', 3), inactive: true },
    ], [
      { ref: 'קמח', open: '10' }, { ref: 'סולת', open: '0' }, { ref: 'שמן', open: '3' }, { ref: 'עוגה', open: '2' }, { ref: 'קרטון', open: '7' },
      { ref: 'ישן', open: '4' }, { ref: 'custom:1', kind: 'custom', section: 'other', name: 'נרות', unit: 'חבילה', open: '6', price: 3 },
      { ref: 'custom:2', kind: 'custom', section: 'other', name: 'הוסר', open: '6', removed: true }, { ref: 'נמחק', kind: 'material', section: 'raw', name: 'חומר שנמחק', open: '1' },
    ]);
    assertOk(!rows.some((r) => r.name === 'לא פעיל' || r.name === 'הוסר'));
    const spec = (prefs) => buildCountWorkbookSpec({ name: 'סוף שנה', date: '2026-12-31', status: 'open' }, rows, prefs);
    const all = spec(null);
    assertEqual(all.sheets.map((s) => s.name).join('|'), 'מוצרים|חומרי גלם|אריזות|אחר');
    const col = (s, label) => s.body.map((r) => r[s.head.indexOf(label)]);
    assertEqual(col(all.sheets[1], 'שם').join('|'), 'קמח|שמן|מאוחד|חומר שנמחק', 'בלי סולת (0)');
    assertEqual(col(all.sheets[1], 'שווי ₪')[1], null, 'בלי מחיר: ריק ולא 0');
    assertEqual(all.total, 20 + 40 + 14 + 12 + 18);
    const some = spec({ offSections: ['packaging'], offCats: ['raw|שומנים'], cols: { material: ['total'] } });
    assertEqual(some.sheets.map((s) => s.name).join('|'), 'מוצרים|חומרי גלם|אחר');
    assertEqual(some.sheets[1].head.join('|'), 'שם|סה״כ');
    assertOk(!col(some.sheets[1], 'שם').includes('שמן'));
    assertOk(!sanitizeExportPrefs({ cols: { product: ['bogus'] } }).cols.product.includes('bogus'));
  });

  test('ספירת מלאי — הצעת שם ותאריך', () => {
    assertEqual(Object.values(suggestCount('2026-12-28')).join('|'), 'סוף שנה 2026|2026-12-31');
    assertEqual(Object.values(suggestCount('2027-01-03')).join('|'), 'סוף שנה 2026|2026-12-31');
    assertEqual(suggestCount('2027-05-10').date, '2027-05-10');
  });

  test('permissions — allowedWorkspaces לפי תפקיד + עמדת חשבונות', () => {
    assertEqual(allowedWorkspaces('production').sort().join(','), 'binder,haccp,lots,productCatalog,production,recipes');
    assertEqual(allowedWorkspaces('quality').sort().join(','), 'binder,haccp,inventory,lots,productCatalog,production,recipes,suppliers');
    assertEqual(allowedWorkspaces('manager').sort().join(','), 'accounts,binder,finance,haccp,inventory,lots,manager,plant,productCatalog,production,recipes,stockCount,suppliers');
    assertEqual(allowedWorkspaces('admin').sort().join(','), 'accounts,binder,finance,haccp,inventory,lots,manager,plant,productCatalog,production,recipes,stockCount,suppliers');
    assertEqual(allowedWorkspaces('unknown-role').sort().join(','), 'binder,haccp,lots,productCatalog,production,recipes');
  });

  test('permissions — workspace_access מותאם גובר על תפקיד', () => {
    assertEqual(
      allowedWorkspaces('production', ['inventory', 'suppliers', 'bogus']).sort().join(','),
      'inventory,suppliers',
    );
    assertOk(canAccessWorkspace('production', 'inventory', ['inventory', 'production']));
    assertOk(!canAccessWorkspace('production', 'recipes', ['inventory', 'production']));
    assertOk(canAccessWorkspace('production', 'recipes', null));
  });

  test('permissions — sanitizeWorkspaceAccess', () => {
    assertEqual(sanitizeWorkspaceAccess(null), null);
    assertEqual(sanitizeWorkspaceAccess([]), null);
    assertEqual(sanitizeWorkspaceAccess(['production', 'production', 'nope']).join(','), 'production');
    assertEqual(defaultWorkspacesForRole('quality').includes('inventory'), true);
    assertEqual(workspaceLabel('haccp'), 'HACCP');
  });

  test('permissions — canAccessWorkspace וחשבונות למנהל בלבד', () => {
    assertOk(canAccessWorkspace('production', 'production'));
    assertOk(canAccessWorkspace('production', 'recipes'));
    assertOk(canAccessWorkspace('production', 'haccp'));
    assertOk(canAccessWorkspace('production', 'lots'));
    assertOk(!canAccessWorkspace('production', 'inventory'));
    assertOk(!canAccessWorkspace('production', 'suppliers'));
    assertOk(!canAccessWorkspace('production', 'manager'));
    assertOk(!canAccessWorkspace('production', 'accounts'));
    assertOk(!canAccessWorkspace('production', 'finance'));
    assertOk(!canAccessWorkspace('production', 'plant'));
    assertOk(!canAccessWorkspace('quality', 'plant'));

    assertOk(canAccessWorkspace('quality', 'suppliers'));
    assertOk(canAccessWorkspace('quality', 'lots'));
    assertOk(canAccessWorkspace('quality', 'inventory'));
    assertOk(!canAccessWorkspace('quality', 'manager'));
    assertOk(!canAccessWorkspace('quality', 'accounts'));
    assertOk(!canAccessWorkspace('quality', 'finance'));

    assertOk(canAccessWorkspace('manager', 'manager'));
    assertOk(canAccessWorkspace('manager', 'suppliers'));
    assertOk(canAccessWorkspace('manager', 'accounts'));
    assertOk(canAccessWorkspace('manager', 'finance'));
    assertOk(canAccessWorkspace('manager', 'plant'));
    assertOk(canAccessWorkspace('admin', 'plant'));
    assertOk(canAccessWorkspace('manager', 'lots'));
    assertOk(canAccessWorkspace('manager', 'inventory'));
    assertOk(canAccessWorkspace('admin', 'accounts'));
  });

  test('permissions — canManageAccounts', () => {
    assertOk(!canManageAccounts('production'));
    assertOk(!canManageAccounts('quality'));
    assertOk(canManageAccounts('manager'));
    assertOk(canManageAccounts('admin'));
  });

  test('workspaces — עמדת accounts ו-lots ו-inventory קיימות', () => {
    assertEqual(WORKSPACES.accounts?.defaultScreen, 'accounts');
    assertEqual(WORKSPACES.accounts?.label, 'חשבונות');
    assertEqual(WORKSPACES.lots?.defaultScreen, 'lots');
    assertEqual(WORKSPACES.lots?.label, 'מעקב אצוות');
    assertEqual(WORKSPACES.inventory?.defaultScreen, 'inventory');
    assertEqual(WORKSPACES.inventory?.label, 'מלאי');
    assertEqual(WORKSPACES.finance?.defaultScreen, 'finance');
    assertEqual(WORKSPACES.finance?.label, 'כספים');
    assertEqual(workspaceLabel('finance'), 'כספים');
    assertEqual(WORKSPACES.binder?.defaultScreen, 'binder');
    assertEqual(workspaceLabel('binder'), 'אוגדן');
    assertEqual(WORKSPACES.plant?.defaultScreen, 'plant');
    assertEqual(WORKSPACES.plant?.label, 'שיפור המפעל');
    assertEqual(workspaceLabel('plant'), 'שיפור המפעל');
  });

  test('plant — סכמה התחלתית, דחיפות, ומיזוג', () => {
    const seeds = seedDepartments('2026-01-01T00:00:00.000Z');
    assertEqual(seeds[0].id, 'seed-1');
    assertEqual(seeds[0].name, 'כניסה');
    assertEqual(seeds[seeds.length - 1].name, 'יציאה');
    assertEqual(seeds.map((dept) => dept.id).join(','), seeds.map((_, i) => `seed-${i + 1}`).join(','));

    const moved = shiftDepartment(seeds, 'seed-2', -1, '2026-01-02T00:00:00.000Z');
    assertEqual(departmentOrder(moved).slice(0, 3).map((dept) => dept.id).join(','), 'seed-2,seed-1,seed-3');

    const today = '2026-06-10';
    assertEqual(maintenanceUrgency({ nextDue: '2026-06-09', deletedAt: null }, today), 'overdue');
    assertEqual(maintenanceUrgency({ nextDue: '2026-06-10', deletedAt: null }, today), 'today');
    assertEqual(maintenanceUrgency({ nextDue: '2026-06-12', deletedAt: null }, today), 'later');
    const done = completeMaintenance({ everyDays: 7, nextDue: '2026-06-01', title: 'ניקוי' }, today, '2026-06-10T08:00:00.000Z');
    assertEqual(done.lastDone, today);
    assertEqual(done.nextDue, '2026-06-17');
    assertEqual(intervalLabel(1), 'כל יום');
    assertEqual(intervalLabel(14), 'כל 14 ימים');

    const base = emptyPlant();
    base.improvements.push({
      id: 'a', title: 'ישן', note: '', lane: 'red', departmentId: '', doneAt: null,
      updatedAt: '2026-01-01T00:00:00.000Z', deletedAt: null,
    });
    base.improvements.push({
      id: 'b', title: 'נשאר', note: '', lane: 'green', departmentId: '', doneAt: null,
      updatedAt: '2026-01-02T00:00:00.000Z', deletedAt: null,
    });
    const incoming = emptyPlant();
    incoming.improvements.push({
      id: 'a', title: 'ישן', note: '', lane: 'red', departmentId: '', doneAt: null,
      updatedAt: '2026-01-03T00:00:00.000Z', deletedAt: '2026-01-03T00:00:00.000Z',
    });
    incoming.improvements.push({
      id: 'c', title: 'חדש', note: '', lane: 'yellow', departmentId: '', doneAt: null,
      updatedAt: '2026-01-03T00:00:00.000Z', deletedAt: null,
    });
    const merged = mergePlant(base, incoming);
    assertEqual(merged.improvements.filter((item) => !item.deletedAt).map((item) => item.id).sort().join(','), 'b,c');

    const summary = summarizePlant(normalizePlant({
      improvements: [
        { id: 'r', title: 'אדום', lane: 'red', doneAt: null, updatedAt: '2026-01-01T00:00:00.000Z' },
        { id: 'y', title: 'צהוב', lane: 'yellow', doneAt: null, updatedAt: '2026-01-01T00:00:00.000Z' },
      ],
      maintenance: [
        { id: 'm', title: 'סינון', everyDays: 7, nextDue: '2026-06-10', updatedAt: '2026-01-01T00:00:00.000Z' },
      ],
    }), today);
    assertEqual(summary.red, 1);
    assertEqual(summary.due, 1);
    assertEqual(menuHintFromSummary(summary), '2 להיום');
    assertEqual(menuHintFromSummary({ due: 0, red: 0 }), 'מפה, שיפורים/תקלות, תחזוקה להיום');
  });

  test('plant — מספר תפוס דוחף את השאר קדימה, והבית מסודר לפי המפה', () => {
    const now = '2026-02-01T00:00:00.000Z';
    const show = (list) => departmentOrder(activeItems(list)).map((d) => `${d.number}${d.id}`).join(' ');
    const make = (...nums) => nums.map((n, i) => ({ id: 'abcdefg'[i], number: String(n), name: 'x', row: 0, col: i, categories: [], updatedAt: '', deletedAt: null }));
    const add = (list, n) => placeDepartment([...list, { id: 'N', number: '', name: 'חדש', row: 0, col: 99, deletedAt: null }], 'N', n, now);
    assertEqual(show(add(make(1, 2, 3, 4), 2)), '1a 2N 3b 4c 5d');
    assertEqual(show(add(make(1, 2, 3), 4)), '1a 2b 3c 4N');
    const gap = add(make(1, 2, 5), 2);
    assertEqual(show(gap), '1a 2N 3b 5c', 'עוצר במקום הפנוי');
    assertEqual(gap.find((d) => d.id === 'c').updatedAt, '', 'מי שלא זז לא נוגעים בו');
    assertEqual(show(placeDepartment(make(1, 2, 3, 4, 5), 'e', 2, now)), '1a 2e 3b 4c 5d', 'קיימת אחורה');
    assertEqual(show(placeDepartment(make(1, 2, 3, 4, 5), 'b', 4, now)), '1a 2c 3d 4b 5e', 'קיימת קדימה בלי חור');
    const removed = make(1, 2, 3);
    removed[1].deletedAt = now;
    assertEqual(show(add(removed, 2)), '1a 2N 3c', 'מחלקה שנמחקה לא תופסת מספר');
    assertEqual(show(placeDepartment(make(1, 2), 'a', 0, now)), '1a 2b', 'מספר לא תקין לא משנה');

    const data = emptyPlant();
    data.departments = make(1, 2);
    addPlantItem(data, 'improve', { departmentId: 'b', title: 'ידית שבורה', lane: 'red' }, now);
    addPlantItem(data, 'invest', { departmentId: 'a', title: 'מיקסר', cost: 100 }, now);
    addPlantItem(data, 'maintain', { departmentId: 'a', title: 'פילטר', everyDays: 7, nextDue: '2026-01-31' }, now);
    addPlantItem(data, 'improve', { departmentId: 'נמחקה', title: 'שלט' }, now);
    const groups = openPlantByDepartment(normalizePlant(data), '2026-02-01');
    assertEqual(groups.map((g) => `${g.label}:${g.items.map((i) => i.title).join('+')}`).join(' | '), '1 · x:פילטר+מיקסר | 2 · x:ידית שבורה | כללי:שלט');
  });

  test('plant — בוצע והחזרה לכל סוג פריט', () => {
    const day = '2026-02-01';
    const now = '2026-02-01T10:00:00.000Z';
    let data = emptyPlant();
    const ids = {
      improve: addPlantItem(data, 'improve', { title: 'ידית' }, now).id,
      maintain: addPlantItem(data, 'maintain', { title: 'פילטר', everyDays: 7, nextDue: day }, now).id,
      invest: addPlantItem(data, 'invest', { title: 'מיקסר' }, now).id,
    };
    data.investments[0].status = 'approved';
    const open = () => openPlantByDepartment(data, day).flatMap((g) => g.items).length;
    const mark = (done) => {
      for (const kind of Object.keys(ids)) assertOk(setPlantItemDone(data, kind, ids[kind], done, day, now));
      data = normalizePlant(data);
    };
    assertEqual(open(), 3);
    mark(true);
    assertEqual(open(), 0);
    assertEqual(donePlantItems(data, day).length, 3);
    assertEqual(donePlantItems(data, '2026-02-02').length, 0);
    assertEqual(data.maintenance[0].nextDue, '2026-02-08');
    assertEqual(openPlantByDepartment(data, '2026-02-08')[0].items[0].title, 'פילטר', 'תחזוקה חוזרת ביום שלה');
    mark(false);
    assertEqual(open(), 3);
    assertEqual(donePlantItems(data, day).length, 0);
    assertEqual([data.investments[0].status, data.maintenance[0].nextDue].join(), 'approved,2026-02-01', 'חוזר למצב הקודם');
    assertOk(!setPlantItemDone(data, 'improve', 'אין', true, day, now));
  });

  test('lotTraceEmptyHint — טקסט הדרכה', () => {
    assertOk(lotTraceEmptyHint().includes('אצווה'));
  });

  test('sync — inventoryBalances במפה', () => {
    assertEqual(COLLECTION_TABLE.inventoryBalances, 'sync_inventory_balances');
    assertEqual(COLLECTION_TABLE.inventoryMovements, 'sync_inventory_movements');
    assertOk(SYNC_ORDER.includes('inventoryBalances'));
    assertOk(SYNC_ORDER.includes('inventoryMovements'));
  });

  test('inventoryMovementKindLabel', async () => {
    const { inventoryMovementKindLabel, formatWhatsAppGapOrderText } = await import('../js/inventory-db.js?v=820');
    assertEqual(inventoryMovementKindLabel('receive'), 'קבלה');
    assertEqual(inventoryMovementKindLabel('issue'), 'ניפוק');
    assertEqual(inventoryMovementKindLabel('set'), 'הגדרה');
    const text = formatWhatsAppGapOrderText({
      weekStart: '2026-08-02',
      rows: [{ name: 'קמח', gap: 3, orderQty: 3, unit: 'ק\"ג', needed: 10, qtyOnHand: 7, supplierCategoryName: 'יבשים' }],
    });
    assertOk(text.includes('קמח'));
    assertOk(text.includes('להזמין 3'));
  });

  test('receiveShortageToInventory — דורש מזהה', async () => {
    const { receiveShortageToInventory } = await import('../js/inventory-db.js?v=820');
    let threw = false;
    try {
      await receiveShortageToInventory(null);
    } catch (e) {
      threw = true;
      assertOk(String(e.message || e).includes('לא תקין') || String(e.message || e).includes('חוסר'));
    }
    assertOk(threw);
  });

  test('previewProductionStockIssue — דורש מספר מנות', async () => {
    const { previewProductionStockIssue, formatProductionIssueConfirm } = await import('../js/inventory-db.js?v=820');
    let threw = false;
    try {
      await previewProductionStockIssue({ portionCount: 0 });
    } catch (e) {
      threw = true;
      assertOk(String(e.message || e).includes('מנות'));
    }
    assertOk(threw);
    const empty = await previewProductionStockIssue({ portionCount: 2, recipeId: null });
    assertEqual(empty.lines.length, 0);
    const text = formatProductionIssueConfirm({
      lines: [{ name: 'קמח', qty: 2, unit: 'ק"ג', qtyOnHand: 5, shortfall: 0 }],
      skipped: [],
      hasShortfall: false,
    });
    assertOk(text.includes('קמח'));
    assertOk(text.includes('לנפק'));
  });

  test('permissions — canAccessHaccpStep: production רק overview + monitor_log', () => {
    assertOk(canAccessHaccpStep('production', 'overview'));
    assertOk(canAccessHaccpStep('production', 'monitor_log'));
    for (const stepId of ['prp', 'team', 'product', 'intended_use', 'flow', 'flow_verify', 'hazard', 'ccp', 'limits', 'monitoring', 'corrective', 'verification', 'documentation']) {
      assertOk(!canAccessHaccpStep('production', stepId), `production should not access ${stepId}`);
    }
    for (const role of ['quality', 'manager', 'admin']) {
      for (const step of HACCP_STEPS) {
        assertOk(canAccessHaccpStep(role, step.id), `${role} should access ${step.id}`);
      }
    }
  });

  test('permissions — canAccessScreen משלב workspace + haccp step', () => {
    assertOk(canAccessScreen('production', 'haccp', 'overview'));
    assertOk(canAccessScreen('production', 'haccp', 'monitor_log'));
    assertOk(!canAccessScreen('production', 'haccp', 'ccp'));
    assertOk(!canAccessScreen('production', 'suppliers', 'suppliers'));
    assertOk(canAccessScreen('quality', 'haccp', 'ccp'));
    assertOk(canAccessScreen('manager', 'manager', 'manager'));
    assertOk(canAccessScreen('manager', 'accounts', 'accounts'));
    assertOk(!canAccessScreen('quality', 'accounts', 'accounts'));
  });

  test('permissions — canAccessRecipeTab: production ללא עריכה', () => {
    assertOk(canAccessRecipeTab('production', 'browse'));
    assertOk(canAccessRecipeTab('production', 'baking'));
    assertOk(canAccessRecipeTab('production', 'ratio'));
    assertOk(canAccessRecipeTab('production', 'machines'));
    assertOk(canAccessRecipeTab('production', 'portions'));
    assertOk(!canAccessRecipeTab('production', 'edit'));
    assertOk(canAccessRecipeTab('quality', 'edit'));
    assertOk(canAccessRecipeTab('manager', 'edit'));
    assertOk(canAccessRecipeTab('admin', 'edit'));
  });

  test('permissions — canAccessBackupFull: manager/admin בלבד', () => {
    assertOk(!canAccessBackupFull('production'));
    assertOk(!canAccessBackupFull('quality'));
    assertOk(canAccessBackupFull('manager'));
    assertOk(canAccessBackupFull('admin'));
  });

  test('permissions — canEditRecipes / canManageFlows / canAdjustInventory', () => {
    assertOk(!canEditRecipes('production'));
    assertOk(canEditRecipes('quality'));
    assertOk(canEditRecipes('manager'));
    assertOk(canEditRecipes('admin'));
    assertOk(!canManageFlows('production'));
    assertOk(canManageFlows('quality'));
    assertOk(canManageFlows('manager'));
    assertOk(!canAdjustInventory('production'));
    assertOk(canAdjustInventory('quality'));
    assertOk(canAdjustInventory('admin'));
  });

  test('audit — תוויות ישות למתכונים ותזרימים', () => {
    assertEqual(auditEntityLabel('recipes'), 'מתכונים');
    assertEqual(auditEntityLabel('flows'), 'תזרימים');
    assertEqual(auditEntityLabel('recipeVersions'), 'גרסאות מתכון');
  });

  test('HACCP — דוח הדפסת תכנית', () => {
    const html = buildHaccpPlanPrintHtml({
      plan: { id: 1, name: 'עוגות', status: 'in_progress' },
      familyName: 'עוגות',
      members: [{ name: 'דני', role: 'quality', isLeader: true, authorityNotes: '' }],
      product: { composition: 'קמח סוכר ביצים' },
      intendedUse: { targetAudience: 'כללי' },
      flowSteps: [{ id: 10, name: 'אפייה', stepKind: 'baking', description: '' }],
      flowVerifications: [],
      hazards: [],
      ccps: [{ id: 2, code: 'CCP-1', name: 'אפייה', flowStepId: 10, decision: 'ccp', hazardDescription: 'חיידקים' }],
      limits: [{ ccpId: 2, parameter: 'core_temp', operator: 'gte', value: '75', unit: '°C' }],
      monitoring: [{ ccpId: 2, what: 'טמפ׳ ליבה', method: 'thermometer', frequency: 'every_batch', responsibleRole: 'production' }],
      monitoringLogs: [{
        ccpId: 2,
        recordedAt: '2026-08-04T10:30',
        value: '76',
        unit: '°C',
        result: 'ok',
        batchCode: 'B12',
        recordedByRole: 'production',
      }],
      corrective: [],
      verification: [],
      documents: [],
      prpControls: [{ topicId: 'hygiene', status: 'implemented', procedureSummary: 'צ׳קליסט', responsibleRole: 'quality' }],
      printedAt: '2026-08-04T12:00:00',
    });
    assertOk(html.includes('תכנית HACCP — עוגות'));
    assertOk(html.includes('CCP-1'));
    assertOk(html.includes('5.3 גבולות בקרה קריטיים'));
    assertOk(html.includes('5.4+ יומן ניטור'));
    assertOk(html.includes('76'));
    assertOk(html.includes('בתוך הגבול'));
    assertOk(html.includes('ניהול אלרגנים') === false); // not in this snapshot
    assertOk(html.includes('היגיינת עובדים'));
    assertOk(html.includes('<!DOCTYPE html>'));
  });

  test('HACCP — עץ החלטות Codex ל-CCP', () => {
    assertEqual(evaluateCcpDecisionTree({ q1: 'yes' }), 'prp');
    assertEqual(evaluateCcpDecisionTree({ q1: 'no', q2: 'no' }), 'modify_process');
    assertEqual(evaluateCcpDecisionTree({ q1: 'no', q2: 'yes', q3: 'yes' }), 'later_step');
    assertEqual(evaluateCcpDecisionTree({ q1: 'no', q2: 'yes', q3: 'no', q4: 'yes' }), 'ccp');
    assertEqual(evaluateCcpDecisionTree({ q1: 'no', q2: 'yes', q3: 'no', q4: 'no' }), 'modify_process');
    assertEqual(evaluateCcpDecisionTree({ q1: 'no', q2: 'yes' }), 'incomplete');
  });

  test('buildHaccpTeamRoleCoverage — ירוק/אדום לפי עמדות', () => {
    const empty = buildHaccpTeamRoleCoverage([]);
    assertOk(empty.slots.length >= 2);
    assertOk(empty.slots.every((s) => !s.done));
    assertOk(!empty.requiredDone);

    const filled = buildHaccpTeamRoleCoverage([
      { name: 'יוגב', role: 'quality', isLeader: true, active: true },
      { name: 'דני', role: 'production', isLeader: false, active: true },
    ]);
    assertOk(filled.slots.find((s) => s.id === 'leader')?.done);
    assertOk(filled.slots.find((s) => s.id === 'quality')?.done);
    assertOk(filled.slots.find((s) => s.id === 'production')?.done);
    assertOk(filled.requiredDone);
    assertOk(!filled.slots.find((s) => s.id === 'maintenance')?.done);
    assertEqual(filled.slots.find((s) => s.id === 'quality')?.names.join(','), 'יוגב');
  });

  test('HACCP — כלי בניית תכנית מיוצאים', async () => {
    const mod = await import('../js/haccp-db.js?v=820');
    assertOk(typeof mod.buildHaccpPlanDraft === 'function');
    assertOk(typeof mod.getHaccpPlanReadiness === 'function');
    assertOk(typeof mod.cloneHaccpPlan === 'function');
    assertOk(typeof mod.suggestCorrectiveNoteForDeviation === 'function');
    assertOk(typeof mod.getHaccpWizardState === 'function');
    assertOk(typeof mod.createHaccpPlanFromBakeryTemplate === 'function');
    assertOk(typeof mod.seedBakeryTeamDefaults === 'function');
    assertOk(typeof mod.seedBakeryIntendedUse === 'function');
    assertOk(typeof mod.buildHaccpDeviationDashboard === 'function');
    assertOk(typeof mod.getHaccpDeviationDashboard === 'function');
    assertOk(typeof mod.ensureCorrectiveProcedureForCcp === 'function');
    assertOk(typeof mod.seedBakeryProductDefaults === 'function');
    assertOk(typeof mod.seedBakeryTemplateFlow === 'function');
    assertOk(typeof mod.getHaccpBakeryTemplate === 'function');
    assertOk(Array.isArray(mod.HACCP_WIZARD_STEPS));
    assertOk(Array.isArray(mod.HACCP_BAKERY_TEMPLATES));
    assertOk(mod.HACCP_BAKERY_TEMPLATES.length >= 4);
    assertEqual(mod.getHaccpBakeryTemplate('cakes').id, 'cakes');
    assertOk(mod.getHaccpBakeryTemplate('creams').flowSteps.length > 0);
    assertOk(mod.HACCP_WIZARD_STEPS.includes('team'));
    assertOk(mod.HACCP_WIZARD_STEPS.includes('documentation'));
    assertOk(!mod.HACCP_WIZARD_STEPS.includes('overview'));
    assertOk(!mod.HACCP_WIZARD_STEPS.includes('monitor_log'));
  });

  test('HACCP — תבניות מאפייה לפי סוג', async () => {
    const mod = await import('../js/haccp-db.js?v=820');
    const ids = mod.HACCP_BAKERY_TEMPLATES.map((t) => t.id).sort().join(',');
    assertEqual(ids, 'cakes,creams,doughs,general');
    for (const t of mod.HACCP_BAKERY_TEMPLATES) {
      assertOk(!!t.label);
      assertOk(!!t.intendedUse?.targetAudience);
      assertOk(!!t.productDefaults);
    }
    assertEqual(mod.haccpBakeryTemplateLabel('doughs'), 'לחמים ובצקים');
    assertEqual(mod.getHaccpBakeryTemplate('missing').id, 'general');
  });

  test('HACCP — דשבורד חריגות מסנן וממיין', async () => {
    const mod = await import('../js/haccp-db.js?v=820');
    const now = Date.parse('2026-08-06T12:00:00');
    const dash = mod.buildHaccpDeviationDashboard([
      {
        id: 1, planId: 10, ccpId: 100, result: 'ok', value: '76',
        recordedAt: '2026-08-05T10:00', correctiveNote: '',
      },
      {
        id: 2, planId: 10, ccpId: 100, result: 'deviation', value: '60', unit: '°C',
        recordedAt: '2026-08-05T11:00', correctiveNote: '', batchCode: 'B1',
      },
      {
        id: 3, planId: 11, ccpId: 101, result: 'deviation', value: '4',
        recordedAt: '2026-07-01T09:00', correctiveNote: 'הושלך',
      },
      {
        id: 4, planId: 11, ccpId: 101, result: 'deviation', value: '5',
        recordedAt: '2026-08-01T09:00', correctiveNote: 'הוחזק לבדיקה',
      },
    ], {
      plans: [{ id: 10, name: 'עוגות' }, { id: 11, name: 'לחמים' }],
      ccps: [
        { id: 100, code: 'CCP-1', name: 'אפייה' },
        { id: 101, code: 'CCP-2', name: 'קירור' },
      ],
      days: 30,
      nowMs: now,
      limit: 50,
    });
    assertEqual(dash.total, 2);
    assertEqual(dash.openWithoutCorrective, 1);
    assertEqual(dash.items[0].id, 2);
    assertEqual(dash.items[0].planName, 'עוגות');
    assertEqual(dash.items[0].ccpCode, 'CCP-1');
    assertOk(!dash.items[0].hasCorrective);
    assertEqual(dash.items[1].id, 4);
    assertOk(dash.items[1].hasCorrective);
  });

  test('HACCP — אשף נועל שלבים לפי מוכנות', async () => {
    const mod = await import('../js/haccp-db.js?v=820');
    const emptyReady = {
      items: mod.HACCP_WIZARD_STEPS.map((stepId) => ({
        stepId,
        done: false,
        label: stepId,
      })),
    };
    const empty = await mod.getHaccpWizardState(null, emptyReady);
    assertOk(empty.isUnlocked('team'));
    assertOk(empty.isUnlocked('overview'));
    assertOk(empty.isUnlocked('monitor_log'));
    assertOk(!empty.isUnlocked('prp'));
    assertOk(!empty.isUnlocked('hazard'));
    assertEqual(empty.firstIncomplete, 'team');
    assertEqual(empty.nextStepId('team'), null);

    const midReady = {
      items: mod.HACCP_WIZARD_STEPS.map((stepId) => ({
        stepId,
        done: ['team', 'prp', 'product'].includes(stepId),
        label: stepId,
      })),
    };
    const mid = await mod.getHaccpWizardState(null, midReady);
    assertOk(mid.isUnlocked('intended_use'));
    assertOk(!mid.isUnlocked('flow'));
    assertEqual(mid.firstIncomplete, 'intended_use');
    assertEqual(mid.nextStepId('product'), 'intended_use');
    assertEqual(mid.nextStepId('intended_use'), null);

    // flow_verify לא חוסם את המשך האשף
    const afterFlow = {
      items: mod.HACCP_WIZARD_STEPS.map((stepId) => ({
        stepId,
        done: ['team', 'prp', 'product', 'intended_use', 'flow'].includes(stepId),
        label: stepId,
      })),
    };
    const flowState = await mod.getHaccpWizardState(null, afterFlow);
    assertOk(flowState.isUnlocked('flow_verify'));
    assertOk(flowState.isUnlocked('hazard'));
    assertEqual(flowState.firstIncomplete, 'flow_verify');
  });

  /* pct */
  test('pct — רגיל', () => assertEqual(pct(50, 100), 50));
  test('pct — יעד 0 = 0%', () => assertEqual(pct(50, 0), 0));
  test('pct — מעל 100%', () => assertEqual(pct(150, 100), 150));
  test('pctDisplay — ללא יעד', () => assertEqual(pctDisplay(10, 0), '—'));

  /* production totals */
  test('computeProductionTotals — סכום וערך', () => {
    const productMap = new Map([[1, { id: 1, categoryId: 10, unitPrice: 5 }]]);
    const entries = [
      { productId: 1, quantity: 10, date: '2026-06-01' },
      { productId: 1, quantity: 5, date: '2026-06-02' },
    ];
    const t = computeProductionTotals(entries, productMap);
    assertEqual(t.total, 15);
    assertApprox(t.totalValue, 75);
    assertEqual(t.byCategory[10], 15);
    assertApprox(t.byCategoryValue[10], 75);
  });

  test('computeProductionTotals — מדלג מוצר חסר', () => {
    const t = computeProductionTotals([{ productId: 99, quantity: 5 }], new Map());
    assertEqual(t.total, 0);
    assertEqual(t.skipped, 1);
  });

  test('computeProductionTotals — מדלג כמות לא תקינה', () => {
    const productMap = new Map([[1, { id: 1, categoryId: 1, unitPrice: 0 }]]);
    const t = computeProductionTotals([{ productId: 1, quantity: 0 }], productMap);
    assertEqual(t.total, 0);
  });

  test('isWasteProductionRecord / isProductWasteCategory', () => {
    assertOk(isProductWasteCategory({ name: PRODUCT_WASTE_CATEGORY_NAME, isProductWaste: true }));
    assertOk(isProductWasteCategory({ name: 'פחת מוצר' }));
    assertOk(!isProductWasteCategory({ name: 'שטרודל' }));
    assertOk(isWasteProductionRecord({ isWaste: true }, { id: 1 }));
    assertOk(!isWasteProductionRecord({ quantity: 5 }, { id: 1 }));
    assertOk(isWasteProductionEntry({ isWaste: true }));
    assertOk(isWasteProductionEntry({}, { categoryId: 9 }, { id: 9, name: 'פחת מוצר' }));
    assertOk(!isWasteProductionEntry({ quantity: 4 }, { name: 'פרג' }, { name: 'שטרודל' }));
  });

  test('computeProductionTotals — פחת לא נספר במכירה אבל עלות נשארת', () => {
    const productMap = new Map([[1, { id: 1, categoryId: 10, unitPrice: 8, rawMaterialsCost: 3 }]]);
    const t = computeProductionTotals([
      { productId: 1, quantity: 10 },
      { productId: 1, quantity: 2, isWaste: true },
    ], productMap);
    assertEqual(t.total, 10);
    assertApprox(t.totalValue, 80);
    assertEqual(t.wasteQty, 2);
    assertApprox(t.wasteCost, 6);
    assertApprox(t.totalCost, 36);
  });

  test('computeRunMetrics — שיוך מתזרים חומרים נספר במנות', () => {
    const m = computeRunMetrics({
      steps: [], status: 'active',
      runPortionLogs: [{ id: 1, name: 'מלית', count: 1, weight: 5 }],
      processUseCopies: [{ id: 'a', kg: 6, portions: 2 }, { id: 'b', kg: 4.5 }],
    }, []);
    assertEqual(`${m.portionCount}/${m.portionWeightKg}/${m.portionKgOnly}`, '3/15.5/4.5');
    const kgOnly = computeRunMetrics({ steps: [], processUseCopies: [{ id: 'b', kg: 4.5 }] }, []);
    assertEqual(`${kgOnly.portionCount}/${kgOnly.portionWeightKg}/${kgOnly.portionKgOnly}`, 'null/4.5/4.5', 'בלי מספר מנות — לא ממציאים');
    const none = computeRunMetrics({ steps: [] }, []);
    assertEqual(`${none.portionCount}/${none.portionWeightKg}/${none.portionKgOnly}`, 'null/null/0');
  });

  test('computeRunMetrics — ייצור נטו אחרי פחת', () => {
    const m = computeRunMetrics({ steps: [], status: 'completed' }, [
      { productId: 1, quantity: 20 },
      { productId: 1, quantity: 5, isWaste: true },
    ]);
    assertEqual(m.productionQty, 20);
    assertEqual(m.wasteQty, 5);
    assertEqual(m.grossProductionQty, 25);
    assertEqual(m.productionByProduct.get(1), 20);
    assertEqual(m.wasteByProduct.get(1), 5);
  });

  test('metricsProductionValueBreakdown — ערך לפי מוצר בלי פחת', () => {
    const productMap = buildProductMap([
      { id: 1, name: 'פרג', unitPrice: 10 },
      { id: 2, name: 'גבינה', unitPrice: 8 },
    ]);
    const metrics = computeRunMetrics({ steps: [], status: 'completed' }, [
      { productId: 1, quantity: 3 },
      { productId: 2, quantity: 5 },
      { productId: 1, quantity: 2, isWaste: true },
    ]);
    const r = metricsProductionValueBreakdown(metrics, productMap);
    assertEqual(r.rows.length, 2);
    assertApprox(r.rows.find((x) => x.productId === 1).value, 30);
    assertApprox(r.rows.find((x) => x.productId === 2).value, 40);
    assertApprox(r.totalValue, 70);
  });

  test('metricsProductionValueBreakdown — מחיר לק״ג יחידות', () => {
    const productMap = buildProductMap([
      { id: 9, name: 'לחמניה', unitPrice: 20, priceUnit: 'kg_units', unitWeightKg: 0.5 },
    ]);
    const metrics = { productionByProduct: new Map([[9, 4]]) };
    const r = metricsProductionValueBreakdown(metrics, productMap);
    assertApprox(productLineValue(productMap.get(9), 4), 40);
    assertApprox(r.totalValue, 40);
  });

  test('auditProductionData — ייצור ופחת באותו יום אינם כפילות', () => {
    const products = [{ id: 1, categoryId: 1, name: 'פרג', unitPrice: 5, rawMaterialsCost: 1 }];
    const entries = [
      { id: 1, date: '2026-06-01', productId: 1, quantity: 10 },
      { id: 2, date: '2026-06-01', productId: 1, quantity: 2, isWaste: true },
    ];
    const audit = auditProductionData(products, entries, [{ id: 1, name: 'שטרודל' }]);
    assertOk(!audit.issues.some((i) => i.kind === 'duplicate_date_product'));
    assertOk(!audit.issues.some((i) => i.kind === 'raw_qty_mismatch'));
  });

  test('sumEntryQuantities', () => {
    assertEqual(sumEntryQuantities([{ quantity: 3 }, { quantity: 7 }]), 10);
  });

  /* report rows */
  test('computeReportRows — סיכום', () => {
    const categories = [{ id: 1, name: 'שטרודל' }];
    const products = [{ id: 1, categoryId: 1, name: 'פרג 30', unitPrice: 10 }];
    const productMap = new Map([[1, products[0]]]);
    const catMap = new Map([[1, 'שטרודל']]);
    const entries = [{ date: '2026-06-01', productId: 1, quantity: 4 }];
    const r = computeReportRows(entries, categories, products, productMap, catMap);
    assertEqual(r.totalQty, 4);
    assertApprox(r.totalVal, 40);
    assertEqual(r.summaryRows.length, 1);
    assertEqual(r.summaryRows[0][1], 4);
    assertApprox(r.summaryRows[0][2], 40);
  });

  /* process summary */
  test('computeProcessSummary', () => {
    const catMap = new Map([[1, 'מאפינס']]);
    const rows = computeProcessSummary([
      { categoryId: 1, activity: 'אפייה', quantity: 5 },
      { categoryId: 1, activity: 'אפייה', quantity: 3 },
    ], catMap);
    assertEqual(rows.length, 1);
    assertEqual(rows[0].qty, 8);
    assertEqual(rows[0].count, 2);
  });

  test('sumProcessSummaryQty — תואם את שורות הפירוט (לא סכימה גולמית)', () => {
    const catMap = new Map([[1, 'מאפינס']]);
    // כמות שלילית (0 אחרי computeProcessSummary) + כמות עם שבר (מעוגלת) — הסכום הראשי
    // חייב להתאים לטבלת הפירוט מתחתיו, לא לסכום הגולמי של processLogs.
    const rows = computeProcessSummary([
      { categoryId: 1, activity: 'עיבוד', quantity: -4 },
      { categoryId: 1, activity: 'עיבוד', quantity: 15.6 },
    ], catMap);
    assertEqual(sumProcessSummaryQty(rows), 16, '0 (מ־-4) + 16 (עיגול 15.6) = 16');
  });

  test('buildPnlDailyRows — ערך הכנסה נכון למוצר kg_units (לא מתעלם ממשקל יחידה)', () => {
    const productMap = buildProductMap([
      {
        id: 1, name: 'עוגת גבינה', categoryId: 1,
        priceUnit: 'kg_units', unitWeightKg: 1.2, unitPrice: 45,
        rawMaterialsCost: 10, packagingCost: 2, additionalCosts: 0,
      },
    ]);
    const rows = buildPnlDailyRows([
      { date: '2026-08-10', productId: 1, quantity: 8 },
    ], productMap);
    assertEqual(rows.length, 1);
    assertEqual(rows[0].qty, 8);
    // 8 יח' * 1.2 ק"ג/יח' * 45 ₪/ק"ג = 432, לא 45*8=360
    assertEqual(rows[0].value, 432, 'הכנסה כוללת משקל יחידה, לא רק unitPrice*qty');
    assertEqual(rows[0].cost, 96, 'עלות: 8 * (10+2)');
    assertEqual(rows[0].margin, 336);
  });

  /* date ranges */
  test('weekRange — ראשון עד שבת', () => {
    const w = weekRange('2026-06-11');
    assertEqual(w.dates.length, 7);
    assertEqual(w.from, '2026-06-07');
    assertEqual(w.to, '2026-06-13');
  });

  test('monthRange — יוני 2026', () => {
    const m = monthRange(2026, 6);
    assertEqual(m.from, '2026-06-01');
    assertEqual(m.to, '2026-06-30');
  });

  test('addDaysISO', () => assertEqual(addDaysISO('2026-06-01', 1), '2026-06-02'));

  test('qtyForCategoryOnDate', () => {
    const productMap = new Map([[1, { categoryId: 5 }], [2, { categoryId: 6 }]]);
    const entries = [
      { date: '2026-06-01', productId: 1, quantity: 10 },
      { date: '2026-06-01', productId: 2, quantity: 3 },
    ];
    assertEqual(qtyForCategoryOnDate(entries, productMap, 5, '2026-06-01'), 10);
  });

  /* merge — שמירת כמויות */
  test('simulateMergeEntries — מאחד באותו יום', () => {
    const entries = [
      { id: 1, productId: 1, date: '2026-06-01', quantity: 10 },
      { id: 2, productId: 2, date: '2026-06-01', quantity: 5 },
      { id: 3, productId: 2, date: '2026-06-02', quantity: 7 },
    ];
    const before = sumEntryQuantities(entries);
    const after = simulateMergeEntries(entries, 1, [2]);
    assertEqual(sumEntryQuantities(after), before);
    assertEqual(after.filter((e) => e.productId === 2).length, 0);
    assertEqual(after.find((e) => e.id === 1).quantity, 15);
    assertEqual(after.find((e) => e.id === 3).productId, 1);
  });

  test('simulateMergeEntries — שלושה מוצרים שונים', () => {
    const entries = [
      { id: 1, productId: 10, date: '2026-06-01', quantity: 4 },
      { id: 2, productId: 11, date: '2026-06-01', quantity: 6 },
      { id: 3, productId: 12, date: '2026-06-03', quantity: 8 },
      { id: 4, productId: 11, date: '2026-06-03', quantity: 2 },
    ];
    const before = sumEntryQuantities(entries);
    const after = simulateMergeEntries(entries, 10, [11, 12]);
    assertEqual(sumEntryQuantities(after), before);
    assertEqual(after.length, 2);
    assertEqual(after.find((e) => e.date === '2026-06-01').quantity, 10);
    assertEqual(after.find((e) => e.date === '2026-06-03').quantity, 10);
  });

  test('sumEntriesForProducts — לפני ואחרי איחוד', () => {
    const entries = [
      { id: 1, productId: 1, date: '2026-06-01', quantity: 10 },
      { id: 2, productId: 2, date: '2026-06-02', quantity: 5 },
    ];
    const before = sumEntriesForProducts(entries, [1, 2]);
    const after = simulateMergeEntries(entries, 1, [2]);
    assertEqual(sumEntriesForProducts(after, [1]), before);
  });

  test('auditProductionData — נתונים תקינים', () => {
    const categories = [{ id: 1, name: 'עוגות' }];
    const products = [
      { id: 1, categoryId: 1, name: 'שוקולד', unitPrice: 20 },
      { id: 2, categoryId: 1, name: 'וניל', unitPrice: 15 },
    ];
    const entries = [
      { id: 1, productId: 1, date: '2026-06-01', quantity: 10 },
      { id: 2, productId: 2, date: '2026-06-02', quantity: 5 },
    ];
    const audit = auditProductionData(products, entries, categories);
    assertOk(audit.ok, audit.issues.map((i) => i.kind).join(', '));
    assertEqual(audit.totals.total, 15);
    assertApprox(audit.totals.totalValue, 275);
  });

  test('auditProductionData — מזהה רישום יתום', () => {
    const products = [{ id: 1, categoryId: 1, name: 'א', unitPrice: 10 }];
    const entries = [{ id: 1, productId: 99, date: '2026-06-01', quantity: 5 }];
    const audit = auditProductionData(products, entries, []);
    assertOk(!audit.ok);
    assertEqual(audit.issues[0].kind, 'orphan_entry');
  });

  test('auditProductionData — מזהה כפילות יום+מוצר', () => {
    const products = [{ id: 1, categoryId: 1, name: 'א', unitPrice: 10 }];
    const entries = [
      { id: 1, productId: 1, date: '2026-06-01', quantity: 5 },
      { id: 2, productId: 1, date: '2026-06-01', quantity: 3 },
    ];
    const audit = auditProductionData(products, entries, []);
    assertOk(!audit.ok);
    assertOk(audit.issues.some((i) => i.kind === 'duplicate_date_product'));
  });

  test('auditProductionData — אחרי איחוד אין כפילויות', () => {
    const products = [{ id: 1, categoryId: 1, name: 'מאוחד', unitPrice: 10 }];
    const before = [
      { id: 1, productId: 1, date: '2026-06-01', quantity: 10 },
      { id: 2, productId: 2, date: '2026-06-01', quantity: 5 },
      { id: 3, productId: 2, date: '2026-06-02', quantity: 7 },
    ];
    const merged = simulateMergeEntries(before, 1, [2]);
    const audit = auditProductionData(products, merged, [{ id: 1, name: 'ק' }]);
    assertOk(audit.ok);
    assertEqual(audit.totals.total, 22);
  });

  test('computeProductionTotals — ערך אחרי איחוד (מחיר יחיד)', () => {
    const products = [{ id: 1, categoryId: 1, name: 'מאוחד', unitPrice: 10 }];
    const merged = simulateMergeEntries([
      { id: 1, productId: 1, date: '2026-06-01', quantity: 10 },
      { id: 2, productId: 2, date: '2026-06-01', quantity: 5 },
    ], 1, [2]);
    const productMap = new Map(products.map((p) => [p.id, p]));
    const t = computeProductionTotals(merged, productMap);
    assertEqual(t.total, 15);
    assertApprox(t.totalValue, 150);
  });

  /* import parsing */
  test('parseDate — DD/MM/YY', () => assertEqual(parseDate('29/04/25'), '2025-04-29'));
  test('parseDate — ISO', () => assertEqual(parseDate('2026-06-11'), '2026-06-11'));
  test('parseQuantity — פסיקים', () => assertEqual(parseQuantity('1,234'), 1234));
  test('parseQuantity — ריק', () => assertEqual(parseQuantity(''), 0));

  test('detectAndParse — פורמט שטרודל (כמות|מוצר|תאריך)', () => {
    const grid = [
      ['כמות', 'מוצר: 30 ס"מ', 'תאריך', '', '', 'כמות', 'מוצר: 40 ס"מ', 'תאריך'],
      ['120', 'שטרודל פרג 30', '29/04/25', '', '', '29', 'שטרודל פרג 40', '29/04/25'],
    ];
    const parsed = detectAndParse(grid, 'שטרודל');
    assertOk(parsed && parsed.rows.length >= 2, 'should parse rows');
    assertEqual(parsed.rows[0].category, 'שטרודל');
    assertEqual(parsed.rows[0].quantity, 120);
    assertOk(parsed.rows[0].date);
  });

  test('sumCategoryTotals — כמות וערך', () => {
    const products = [
      { id: 1, categoryId: 10, unitPrice: 5 },
      { id: 2, categoryId: 10, unitPrice: 20 },
      { id: 3, categoryId: 11, unitPrice: 10 },
    ];
    const byProduct = { 1: 4, 2: 1, 3: 2 };
    const cat10 = sumCategoryTotals(10, products, byProduct);
    assertEqual(cat10.qty, 5);
    assertApprox(cat10.value, 40);
    const cat11 = sumCategoryTotals(11, products, byProduct);
    assertEqual(cat11.qty, 2);
    assertApprox(cat11.value, 20);
  });

  test('computeProductionTotals — productId כמחרוזת', () => {
    const productMap = buildProductMap([{ id: 1, categoryId: 10, unitPrice: 8 }]);
    const t = computeProductionTotals([{ productId: '1', quantity: 3 }], productMap);
    assertEqual(t.total, 3);
    assertApprox(t.totalValue, 24);
    assertApprox(t.byCategoryValue[10], 24);
  });

  test('enrichBackupData — קטלוג מלא וערך ייצור', () => {
    const enriched = enrichBackupData({
      categories: [{ id: 1, name: 'שטרודל', sortOrder: 2 }],
      products: [{
        id: 10,
        categoryId: 1,
        name: 'פרג 30',
        unitPrice: 12.5,
        rawMaterialsCost: 3,
        rawMaterialsCostSource: 'manual',
        packagingCost: 1,
        sortOrder: 1,
      }],
      productionEntries: [{ productId: 10, quantity: 4, date: '2026-06-01' }],
      targets: [],
      processLogs: [],
      activityPresets: [],
    });
    assertEqual(enriched.categories[0].color.startsWith('#'), true);
    assertEqual(enriched.products[0].unitPrice, 12.5);
    assertEqual(enriched.products[0].rawMaterialsCostSource, 'manual');
    assertEqual(enriched.products[0].sortOrder, 1);
    assertEqual(enriched.products[0].categoryName, 'שטרודל');
    assertEqual(enriched.products[0].productionQty, 4);
    assertApprox(enriched.products[0].productionValue, 50);
  });

  test('enrichBackupData — הגיבוי שומר את כל השדות של מוצר / תזרים / שלב, וגם אצוות חומר פעילות', () => {
    const d = enrichBackupData({
      categories: [{ id: 1, name: 'א', extra: 'x' }],
      products: [{
        id: 10, categoryId: 1, name: 'מ', unitPrice: 5, unitsPerCarton: 12, shelfLifeValue: 5, shelfLifeUnit: 'day',
        storageConditionId: 'cool', allergens: ['gluten'], packagingItems: [{ materialId: 3, productsPer: 6 }],
      }],
      flows: [{ id: 2, name: 'בצק', flowKind: 'process', shelfLifeDays: 3, materials: [{ id: 'a', quantity: 2 }], linkedProductFlowIds: [7] }],
      flowSteps: [{ id: 4, flowId: 2, name: 'ערבוב', notes: 'הערה' }],
      activeLots: [{ id: 1, rawMaterialId: 3 }],
    });
    const p = d.products[0];
    assertEqual(`${p.unitsPerCarton}|${p.shelfLifeValue}|${p.storageConditionId}|${p.allergens}|${p.packagingItems.length}`, '12|5|cool|gluten|1');
    const f = d.flows[0];
    assertEqual(`${f.flowKind}|${f.shelfLifeDays}|${f.materials.length}|${f.linkedProductFlowIds}`, 'process|3|1|7');
    assertEqual(d.flowSteps[0].notes, 'הערה');
    assertEqual(d.activeLots.length, 1);
  });

  test('computeReportRows — מוצר לפי ק"ג', () => {
    const categories = [{ id: 1, name: 'בצק' }];
    const products = [{ id: 1, categoryId: 1, name: 'בצק פריך', unitPrice: 20, priceUnit: 'kg' }];
    const productMap = buildProductMap(products);
    const catMap = new Map([[1, 'בצק']]);
    const entries = [{ date: '2026-06-01', productId: 1, quantity: 2.5 }];
    const r = computeReportRows(entries, categories, products, productMap, catMap);
    assertEqual(r.totalQty, 2.5);
    assertApprox(r.totalVal, 50);
  });

  test('summarizeBackupData — כולל כל טבלאות הגיבוי', () => {
    const data = enrichBackupData({
      categories: [{ id: 1, name: 'א' }],
      categoryGroups: [],
      products: [],
      productionEntries: [],
      targets: [],
      processLogs: [],
      activityPresets: [],
      flows: [{ id: 1 }],
      flowSteps: [{ id: 1 }],
      flowPreparations: [{ id: 1 }, { id: 2 }],
      groupPreparations: [{ id: 1 }, { id: 2 }],
      productPreparations: [{ id: 1 }],
      runPreparationChecks: [{ id: 1 }],
      productionRuns: [{ id: 1 }],
      runStepStates: [{ id: 1 }],
      recipeGroups: [],
      recipeCategories: [],
      recipes: [{ id: 1 }],
      recipeIngredients: [{ id: 1 }, { id: 2 }, { id: 3 }],
      recipeProductLinks: [{ id: 1 }],
      recipeProductCategoryLinks: [{ id: 1 }],
      recipeProductGroupLinks: [{ id: 1 }],
      supplierCategories: [{ id: 1 }],
      suppliers: [{ id: 1 }],
      rawMaterials: [{ id: 1 }],
      rawMaterialPriceHistory: [{ id: 1 }, { id: 2 }],
      weeklyProductionPlans: [{ id: 1 }],
      weeklyProductionPlanItems: [{ id: 1 }, { id: 2 }],
    });
    const counts = summarizeBackupData(data);
    assertEqual(counts.groupPreparations, 2);
    assertEqual(counts.flowPreparations, 2);
    assertEqual(counts.productPreparations, 1);
    assertEqual(counts.runPreparationChecks, 1);
    assertEqual(counts.recipeIngredients, 3);
    assertEqual(counts.recipeProductLinks, 1);
    assertEqual(counts.recipeProductCategoryLinks, 1);
    assertEqual(counts.recipeProductGroupLinks, 1);
    assertEqual(counts.supplierCategories, 1);
    assertEqual(counts.rawMaterialPriceHistory, 2);
    assertEqual(counts.weeklyProductionPlans, 1);
    assertEqual(counts.weeklyProductionPlanItems, 2);
    const summary = formatBackupSummary(counts);
    assertOk(summary.includes('הכנות תזרים'));
    assertOk(summary.includes('היסטוריית מחירים'));
  });

  test('enrichBackupData — כולל נתוני מנהל', () => {
    const raw = {
      categories: [{ id: 1, name: 'א' }],
      categoryGroups: [],
      products: [],
      productionEntries: [],
      targets: [],
      processLogs: [],
      activityPresets: [],
      flows: [],
      flowSteps: [],
      managerPlans: [{ id: 1 }],
      managerTasks: [{ id: 1 }, { id: 2 }],
    };
    const d = enrichBackupData(raw);
    assertEqual(d.managerPlans.length, 1);
    assertEqual(d.managerTasks.length, 2);
  });

  test('buildSupabaseRestUrl — מנרמל כתובת', () => {
    assertEqual(
      buildSupabaseRestUrl('https://abc.supabase.co/', '/app_backups'),
      'https://abc.supabase.co/rest/v1/app_backups',
    );
    assertEqual(normalizeSupabaseUrl('https://abc.supabase.co///'), 'https://abc.supabase.co');
  });

  test('buildSupabaseHeaders — כולל apikey ו-Authorization', () => {
    const h = buildSupabaseHeaders('test-key');
    assertEqual(h.apikey, 'test-key');
    assertEqual(h.Authorization, 'Bearer test-key');
  });

  test('buildSupabaseHeaders — JWT משתמש גובר על anon', () => {
    const h = buildSupabaseHeaders('anon-key', { accessToken: 'user-jwt' });
    assertEqual(h.apikey, 'anon-key');
    assertEqual(h.Authorization, 'Bearer user-jwt');
    assertEqual(h.accessToken, undefined);
  });

  test('parseSupabaseBackupRow — ממפה שדות', () => {
    const row = parseSupabaseBackupRow({
      id: 'uuid-1',
      device_id: 'dev-1',
      kind: 'auto',
      exported_at: '2026-07-02T12:00:00.000Z',
      summary: '1 קטגוריות',
    });
    assertEqual(row.id, 'uuid-1');
    assertEqual(row.deviceId, 'dev-1');
    assertEqual(row.kind, 'auto');
    assertEqual(row.exportedAt, '2026-07-02T12:00:00.000Z');
  });

  test('isAutoBackupDue — פעם ביום', () => {
    const morning = new Date('2026-07-02T08:00:00').getTime();
    const evening = new Date('2026-07-02T20:00:00').getTime();
    const nextDay = new Date('2026-07-03T09:00:00').getTime();
    const settings = { autoEnabled: true, autoIntervalHours: 24, lastAutoAt: new Date(morning).toISOString() };
    assertEqual(isAutoBackupDue(settings, evening), false);
    assertEqual(isAutoBackupDue(settings, nextDay), true);
    assertEqual(isAutoBackupDue({ autoEnabled: false, lastAutoAt: null }, nextDay), false);
    assertEqual(shouldSaveLastLocalCopy([]), true);
    assertEqual(shouldSaveLastLocalCopy(null), true);
    assertEqual(shouldSaveLastLocalCopy([{ id: 1 }]), false);
    assertEqual(shouldSaveLastLocalCopy([{ id: 2, kind: 'good' }]), true);
    assertEqual(shouldSaveLastLocalCopy([{ id: 2, kind: 'good' }, { id: 3, kind: 'manual' }]), false);
  });

  test('selectBackupsToPrune — נקודה טובה לא נמחקת', () => {
    const drop = selectBackupsToPrune([
      { id: 'g1', kind: 'good', exportedAt: '2026-11-09T00:00:00.000Z' },
      { id: 'g2', kind: 'good', exportedAt: '2026-11-16T00:00:00.000Z' },
      { id: 'a1', kind: 'auto', exportedAt: '2026-11-16T01:00:00.000Z' },
      { id: 'a2', kind: 'auto', exportedAt: '2026-11-15T01:00:00.000Z' },
      { id: 's1', kind: 'safety-restore', exportedAt: '2026-11-16T02:00:00.000Z' },
    ], { maxPinned: 20, maxSafety: 5, maxRotating: 1 });
    assertEqual(drop.join(','), 'a2');
    assertOk(isPinnedBackupKind('good'));
    assertOk(isProtectedBackupKind('safety-wipe'));
    assertOk(!isProtectedBackupKind('manual'));
    assertEqual(backupKindLabel('good'), 'נקודה טובה');
    assertEqual(safetyKindForAction('dedupe'), 'safety-dedupe');
    assertEqual(protectedBackupFileName('good', new Date(2026, 10, 16, 21, 5, 0)), 'yitzur-nekuda-2026-11-16-2105.json');
    assertOk(isProtectedBackupFileName('yitzur-nekuda-2026-11-16-2105.json'));
    assertOk(!isProtectedBackupFileName('yitzur-gibuy-2026-11-16-2105.json'));
  });

  test('catalogDriftWarning — כפילויות או רשימה ריקה', () => {
    const good = catalogHealthFromCounts({ products: 40, flows: 12, categories: 8, productionEntries: 100 });
    assertEqual(catalogDriftWarning({ products: 40, flows: 24, categories: 8, productionEntries: 100 }, good).includes('כפילויות'), true);
    assertEqual(catalogDriftWarning({ products: 0, flows: 12, categories: 8, productionEntries: 100 }, good).includes('אין מוצרים'), true);
    assertEqual(catalogDriftWarning({ products: 40, flows: 12, categories: 8, productionEntries: 110 }, good), null);
  });

  test('inspectCatalogDuplicates — תזרים כפול לפי שם', () => {
    const report = inspectCatalogDuplicates({
      flows: [
        { id: 1, name: "שטרודל תפוחים'", categoryId: 10 },
        { id: 2, name: 'שטרודל תפוחים', categoryId: 99 },
      ],
      categories: [
        { id: 10, name: 'שטרודלים' },
        { id: 99, name: 'אחר' },
      ],
    });
    assertEqual(report.ok, false);
    assertEqual(report.duplicateFlows.length, 1);
    assertEqual(report.extraFlowCopies, 1);
    const warning = formatCatalogDuplicateWarning(report);
    assertOk(warning.includes('תזרימים כפולים'));
    assertOk(warning.includes('אל תלחץ'));
  });

  test('inspectCatalogDuplicates — ברירת מחדל בשתי קטגוריות זה תקין', () => {
    const report = inspectCatalogDuplicates({
      flows: [
        { id: 1, name: 'ברירת מחדל', categoryId: 10 },
        { id: 2, name: 'ברירת מחדל', categoryId: 11 },
      ],
      categories: [
        { id: 10, name: 'עוגות' },
        { id: 11, name: 'שטרודלים' },
      ],
    });
    assertEqual(report.ok, true);
    assertEqual(formatCatalogDuplicateWarning(report), null);
  });

  test('מצב שחזור — נעילה פעילה לפי תוקף', () => {
    const now = Date.parse('2026-11-17T19:00:00.000Z');
    const lock = {
      at: '2026-11-17T18:50:00.000Z',
      until: '2026-11-17T19:10:00.000Z',
      deviceId: 'mac',
      status: 'active',
    };
    assertEqual(restoreLockIsActive(lock, { now }), true);
    assertEqual(restoreLockIsActive({ ...lock, status: 'done' }, { now }), false);
    assertEqual(restoreLockIsActive(lock, { now: now + RESTORE_LOCK_TTL_MS }), false);
    assertEqual(isRestoreLockHolder(lock, 'mac'), true);
    assertEqual(isRestoreLockHolder(lock, 'iphone'), false);
    assertOk(formatRestoreModeWarning(lock, { now }).includes('מצב שחזור'));
    assertEqual(formatRestoreModeWarning({ ...lock, status: 'done' }, { now }), null);
    assertEqual(deviceHeartbeatKey('abc'), 'deviceHeartbeat:abc');
    assertEqual(RESTORE_LOCK_KEY, 'restoreLock');
  });

  test('מצב שחזור — חוסם אם מכשיר אחר פעיל או נעול', () => {
    const now = Date.parse('2026-11-17T19:00:00.000Z');
    const held = planRestoreLockAcquire({
      existingLock: {
        at: '2026-11-17T18:55:00.000Z',
        until: '2026-11-17T19:15:00.000Z',
        deviceId: 'mac',
        status: 'active',
      },
      deviceId: 'iphone',
      now,
    });
    assertEqual(held.ok, false);
    assertEqual(held.reason, 'lock-held');
    const recent = planRestoreLockAcquire({
      deviceId: 'mac',
      otherDeviceSeenAt: new Date(now - 30 * 1000).toISOString(),
      now,
      staleMs: OTHER_DEVICE_STALE_MS,
    });
    assertEqual(recent.ok, false);
    assertEqual(recent.reason, 'other-device-active');
    assertOk(recent.message.includes('האייפון'));
    const ok = planRestoreLockAcquire({
      deviceId: 'mac',
      otherDeviceSeenAt: new Date(now - 10 * 60 * 1000).toISOString(),
      now,
    });
    assertEqual(ok.ok, true);
    assertEqual(ok.lock.status, 'active');
    assertEqual(ok.lock.deviceId, 'mac');
  });

  test('מצב שחזור — מכשיר אחר קופא, המחזיק לא', () => {
    const now = Date.parse('2026-11-17T19:00:00.000Z');
    const lock = {
      at: '2026-11-17T18:50:00.000Z',
      until: '2026-11-17T19:10:00.000Z',
      deviceId: 'mac',
      status: 'active',
    };
    assertEqual(planLiveSyncDuringRestoreLock({ lock, deviceId: 'iphone', now }).frozen, true);
    assertEqual(planLiveSyncDuringRestoreLock({ lock, deviceId: 'mac', now }).frozen, false);
    assertEqual(planLiveSyncDuringRestoreLock({ lock: { ...lock, status: 'done' }, deviceId: 'iphone', now }).frozen, false);
    assertEqual(planLiveSyncTick({
      now: 10000, lastFullPullAt: 0, hidden: false, restoreFrozen: true,
    }).flush, false);
    assertEqual(planLiveSyncTick({
      now: 10000, lastFullPullAt: 0, hidden: false, restoreFrozen: true,
    }).pullCatalog, false);
    assertEqual(planLiveSyncTick({
      now: 10000, lastFullPullAt: 0, hidden: true, restoreFrozen: true,
    }).flush, false);
  });

  test('מצב שחזור — כתיבה אחרי נעילה ושחרור', () => {
    const lockAt = '2026-11-17T19:00:00.000Z';
    assertEqual(otherDeviceWroteAfterLock({
      lockAt,
      deviceId: 'mac',
      heartbeats: [{ deviceId: 'iphone', at: '2026-11-17T19:00:05.000Z' }],
    }), true);
    assertEqual(otherDeviceWroteAfterLock({
      lockAt,
      deviceId: 'mac',
      heartbeats: [{ deviceId: 'iphone', at: '2026-11-17T18:59:00.000Z' }],
    }), false);
    assertEqual(otherDeviceWroteAfterLock({
      lockAt,
      deviceId: 'mac',
      writeHits: [{ id: 1 }],
    }), true);
    assertEqual(latestOtherDeviceAt([
      { deviceId: 'mac', at: '2026-11-17T19:01:00.000Z' },
      { deviceId: 'iphone', at: '2026-11-17T18:50:00.000Z' },
    ], 'mac'), Date.parse('2026-11-17T18:50:00.000Z'));
    const released = planRestoreLockRelease({
      deviceId: 'mac', status: 'active', at: lockAt,
    }, 'mac', { now: Date.parse('2026-11-17T19:05:00.000Z') });
    assertEqual(released.ok, true);
    assertEqual(released.lock.status, 'done');
    assertEqual(cloudTableWipePath('sync_flows', 'yitzur', { preserveRestoreLock: true }), '/sync_flows?kitchen_id=eq.yitzur');
    assertOk(cloudTableWipePath('sync_app_settings', 'yitzur', { preserveRestoreLock: true }).includes('neq.restoreLock'));
    assertEqual(cloudTableWipePath('sync_app_settings', 'yitzur', { preserveRestoreLock: false }), '/sync_app_settings?kitchen_id=eq.yitzur');
  });

  test('inspectCatalogDuplicates — מוצר כפול באותה קטגוריה', () => {
    const report = inspectCatalogDuplicates({
      products: [
        { id: 1, name: 'תפוח', categoryId: 10 },
        { id: 2, name: 'תפוח', categoryId: 10 },
      ],
      categories: [{ id: 10, name: 'עוגות' }],
    });
    assertEqual(report.ok, false);
    assertEqual(report.extraProductCopies, 1);
    assertEqual(isCatalogUnsafe(report), true);
    assertOk(formatCatalogDuplicateWarning(report).includes('מוצרים כפולים'));
  });

  test('inspectCatalogDuplicates — קבוצות חסרות זה אזהרה לא חסימה', () => {
    const report = inspectCatalogDuplicates({
      categories: [{ id: 10, name: 'עוגות', groupId: 1 }],
      groups: [],
      products: [{ id: 1, name: 'תפוח', categoryId: 99 }],
    });
    assertEqual(report.ok, true);
    assertEqual(report.missingGroups, true);
    assertEqual(report.orphanProductCount, 1);
    assertEqual(isCatalogUnsafe(report), false);
    const warning = formatCatalogDuplicateWarning(report);
    assertOk(warning.includes('שימו לב'));
    assertOk(warning.includes('קבוצות'));
  });

  test('planMissingCategoryGroupRestore — מחזיר קבוצות שנמחקו לפי תת-קטגוריות', () => {
    assertEqual(inferCategoryGroupName(['מאפינס', 'פלטות'], '264f7960-59db-4c33-a104-eafcfabd5777'), 'בחושות');
    assertEqual(inferCategoryGroupName(['בורקס', 'קראנץ'], 'ebd40187-297c-4d50-a44d-30ac747f6b1d'), 'רונדו ליין');
    assertEqual(inferCategoryGroupName(['שטרודל 30 סמ', 'שטרודל 40 סמ'], '83a4516b-5ede-4a9c-8232-0ceb437888fa'), 'שטרודל');
    const plan = planMissingCategoryGroupRestore({
      cloudGroups: [
        { id: 'g-strudel', deleted_at: '2026-11-16T19:21:00Z', payload: {} },
        { id: 'g-live', deleted_at: null, payload: { name: 'חי' } },
      ],
      cloudCategories: [
        { id: 'c1', deleted_at: null, payload: { name: 'שטרודל 30 סמ', groupId: 'g-strudel' } },
        { id: 'c2', deleted_at: null, payload: { name: 'שטרודל 40 סמ', groupId: 'g-strudel' } },
        { id: 'c3', deleted_at: null, payload: { name: 'מאפים', groupId: 'g-live' } },
        { id: 'c4', deleted_at: '2026-11-16T19:21:00Z', payload: { name: 'ישן', groupId: 'g-strudel' } },
        { id: 'c5', deleted_at: null, payload: { name: 'פחת מוצר', groupId: null } },
      ],
    });
    assertEqual(plan.length, 1);
    assertEqual(plan[0].groupId, 'g-strudel');
    assertEqual(plan[0].inferredName, 'שטרודל');
    assertEqual(
      localCategoriesForGroupChildren(
        [{ id: 1, name: 'שטרודל 30 סמ' }, { id: 2, name: 'אחר' }],
        plan[0].childNames,
      ).map((cat) => cat.id).join(','),
      '1',
    );
    const none = planMissingCategoryGroupRestore({
      cloudGroups: [{ id: 'g-live', deleted_at: null, payload: { name: 'חי' } }],
      cloudCategories: [{ id: 'c3', deleted_at: null, payload: { name: 'מאפים', groupId: 'g-live' } }],
    });
    assertEqual(none.length, 0);
    const renames = planKnownCategoryGroupRenames([
      { id: '264f7960-59db-4c33-a104-eafcfabd5777', deleted_at: null, payload: { name: 'עוגות' } },
      { id: 'ebd40187-297c-4d50-a44d-30ac747f6b1d', deleted_at: null, payload: { name: 'רונדו ליין' } },
      { id: 'other', deleted_at: null, payload: { name: 'עוגות' } },
    ]);
    assertEqual(renames.length, 1);
    assertEqual(renames[0].inferredName, 'בחושות');
    assertEqual(shouldReplaceGroupName('עוגות שמרים', 'רונדו ליין'), true);
    assertEqual(shouldReplaceGroupName('רונדו ליין', 'רונדו ליין'), false);
    assertEqual(shouldReplaceGroupName('שם שהמשתמש בחר', 'רונדו ליין'), false);
  });

  test('מתכונים — קטגוריה מוצגת בכל שם ובכל קבוצה, ושום מתכון לא נעלם', () => {
    const layout = buildRecipeLayout({
      groups: [{ id: 1, name: 'מפעל', sortOrder: 1 }, { id: 2, name: 'שם חופשי', sortOrder: 2 }],
      categories: [
        { id: 4, name: 'בצק', groupId: 1, sortOrder: 2, recipes: [{ id: 1, name: 'לקח לבן' }] },
        { id: 6, name: 'בחושות', groupId: 1, sortOrder: 1, recipes: [{ id: 2, name: 'עוגת דבש' }, { id: 3, name: 'בחושה תפוז' }] },
        { id: 7, name: 'קינוחים', groupId: 2, recipes: [{ id: 4, name: 'מוס' }] },
        { id: 8, name: 'אבודה', groupId: 99, recipes: [{ id: 5, name: 'קרם' }] },
        { id: 9, name: 'ריקה', groupId: 99, recipes: [] },
      ],
      orphans: [{ id: 6, name: 'בלי קטגוריה' }],
    });
    assertEqual(
      layout.map((g) => `${g.name}: ${g.categories.map((c) => `${c.name}=${c.recipes.map((r) => r.id).join('+')}`).join(', ')}`).join(' | '),
      'מפעל: בחושות=3+2, בצק=1 | שם חופשי: קינוחים=4 | ללא קבוצה: אבודה=5, ללא קטגוריה=6',
    );
  });

  test('שחזור קטלוג מתכונים — קטגוריה שנמחקה לפי מתכונים חיים', () => {
    assertEqual(inferRecipeCategoryName(['בצק שטרודל', 'בצק עלים']), 'בצק');
    assertEqual(inferRecipeCategoryName(['מילוי פרג- עם סוכר']), 'מילית');
    assertEqual(inferRecipeCategoryName(['מאפינס וניל', 'פלטת גזר']), 'ראשי');
    assertEqual(
      canonicalRecipeCategoryId('784c148c-78ff-4d35-aeb6-ad1130b58dda'),
      '35b6399a-d7e9-4b1b-927d-1723c558e271',
    );
    const cats = planMissingRecipeCategoryRestore({
      cloudCategories: [
        { id: '35b6399a-d7e9-4b1b-927d-1723c558e271', deleted_at: '2026-11-16T19:22:00Z', payload: {} },
        { id: 'live', deleted_at: null, payload: { name: 'ללא סיווג' } },
      ],
      cloudRecipes: [
        { id: 'r1', deleted_at: null, payload: { name: 'בצק שטרודל', categoryId: '35b6399a-d7e9-4b1b-927d-1723c558e271' } },
        { id: 'r2', deleted_at: null, payload: { name: 'בצק בייגל אמריקאי:', categoryId: '784c148c-78ff-4d35-aeb6-ad1130b58dda' } },
        { id: 'r3', deleted_at: null, payload: { name: 'לקח לבן', categoryId: 'live' } },
      ],
    });
    assertEqual(cats.length, 1);
    assertEqual(cats[0].categoryId, '35b6399a-d7e9-4b1b-927d-1723c558e271');
    assertEqual(cats[0].inferredName, 'בצק');
    const groups = planMissingRecipeGroupRestore({
      cloudGroups: [
        { id: '9d3bb784-1661-4f22-a514-68b78ca1a707', deleted_at: '2026-11-16T19:22:00Z', payload: {} },
      ],
      restoredCategories: cats,
    });
    assertEqual(groups.some((g) => g.inferredName === 'מפעל'), true);
    const twins = planRecipeCategoryTwinRetarget([
      { id: 'r2', deleted_at: null, payload: { categoryId: '784c148c-78ff-4d35-aeb6-ad1130b58dda' } },
    ]);
    assertEqual(twins[0].toCategoryId, '35b6399a-d7e9-4b1b-927d-1723c558e271');
    const live = planEnsureLiveRestoredRecipeCatalog({
      cloudGroups: [
        { id: '9d3bb784-1661-4f22-a514-68b78ca1a707', deleted_at: null, payload: { name: 'מפעל' } },
      ],
      cloudCategories: [
        { id: '35b6399a-d7e9-4b1b-927d-1723c558e271', deleted_at: null, payload: { name: 'בצק', groupId: '9d3bb784-1661-4f22-a514-68b78ca1a707' } },
      ],
    });
    assertEqual(live.groups[0].inferredName, 'מפעל');
    assertEqual(live.cats.length, 1, 'רק מה שחי בענן');
    const renamed = planMissingRecipeCategoryRestore({
      cloudCategories: [{ id: '61083dba-a181-4125-bd99-85ad5830f496', deleted_at: '2026-12-28T10:00:00Z', payload: { name: 'בחושות', sortOrder: 7, groupId: 'g-x' } }],
      cloudRecipes: [{ id: 'r9', deleted_at: null, payload: { name: 'עוגת דבש', categoryId: '61083dba-a181-4125-bd99-85ad5830f496' } }],
    });
    assertEqual(`${renamed[0].inferredName}/${renamed[0].sortOrder}/${renamed[0].groupId}`, 'בחושות/7/g-x', 'חוזרת בשם ובמקום האחרונים');
    assertEqual(live.cats[0].inferredName, 'בצק');
    const remaps = planRecipeLocalCategoryRemap([
      { id: 'r2', deleted_at: null, payload: { categoryId: '784c148c-78ff-4d35-aeb6-ad1130b58dda' } },
    ]);
    assertEqual(remaps[0].categoryId, '35b6399a-d7e9-4b1b-927d-1723c558e271');
    assertEqual(categoryNameForRecipe('בורקיטס'), 'בצק');
    assertEqual(categoryNameForRecipe('רוגלך פלטת שוקולד'), 'תוספות');
    assertEqual(categoryNameForRecipe('בצק בייגל אמריקאי:'), 'בצק');
    const dough = { id: 3, name: 'בצק', groupId: 9, recipes: [] };
    const defaultDough = { id: 13, name: 'בצק', groupId: 1, recipes: [] };
    const leftover = assignOrphanRecipesToCategories(
      [{ id: 100, name: 'בורקיטס' }],
      [{ id: 1, name: 'סידור' }, { id: 9, name: 'מפעל' }],
      [defaultDough, dough],
    );
    assertEqual(leftover.length, 0);
    assertEqual(dough.recipes.map((r) => r.name).join(','), 'בורקיטס');
    const assigned = planAssignLocalRecipesToRestoredCategories({
      localRecipes: [{ id: 100, name: 'בורקיטס' }, { id: 101, name: 'מאפינס וניל' }],
      cloudRecipes: [
        { id: 'c1', deleted_at: null, payload: { name: 'בורקיטס', categoryId: '35b6399a-d7e9-4b1b-927d-1723c558e271' } },
      ],
    });
    assertEqual(assigned.find((row) => row.localRecipeId === 100).categoryId, '35b6399a-d7e9-4b1b-927d-1723c558e271');
    assertEqual(assigned.find((row) => row.localRecipeId === 101).categoryId, '61083dba-a181-4125-bd99-85ad5830f496');
    const filtered = filterRestoredRecipeCatalogLayout([
      { id: 1, name: 'סידור', categories: [{ name: 'קרם', recipes: [] }, { name: 'בצק', recipes: [] }] },
      { id: 9, name: 'מפעל', categories: [{ name: 'בצק', recipes: [{ name: 'בורקיטס' }] }, { name: 'קרם', recipes: [] }] },
    ]);
    assertEqual(filtered.some((g) => g.name === 'סידור'), false);
    assertEqual(filtered.some((g) => g.name === 'מפעל'), true);
    assertEqual(filtered.find((g) => g.name === 'מפעל').categories.some((c) => c.name === 'קרם'), false);
    const fallback = filterRestoredRecipeCatalogLayout([
      { id: 1, name: 'סידור', categories: [{ name: 'קרם', recipes: [] }, { name: 'בצק', recipes: [{ name: 'בורקיטס' }] }] },
    ]);
    assertEqual(fallback.length, 1);
    assertEqual(fallback[0].name, 'סידור');
    assertEqual(fallback[0].categories.map((c) => c.name).join(','), 'בצק');
    const extra = planExtraLocalRecipeCatalogRows({
      localGroups: [{ id: 1, name: 'סידור' }, { id: 9, name: 'מפעל' }],
      localCategories: [{ id: 2, name: 'קרם', groupId: 1 }, { id: 3, name: 'בצק', groupId: 9 }],
      recipes: [{ id: 100, categoryId: 3 }],
    });
    assertEqual(extra.extraGroups.map((g) => g.name).join(','), 'סידור');
    assertEqual(extra.extraCats.map((c) => c.name).join(','), 'קרם');
    assertEqual(canonicalUserCategoryName('תוספת'), 'תוספת לשטרודל');
    const folded = filterRestoredRecipeCatalogLayout([
      {
        id: 1,
        name: 'סידור',
        categories: [
          { id: 2, name: 'בצק', groupId: 1, recipes: [{ id: 100, name: 'בורקיטס', sortOrder: 6 }] },
          { id: 4, name: 'תוספת', groupId: 1, recipes: [{ id: 101, name: 'לקח לבן', sortOrder: 1 }] },
        ],
      },
      {
        id: 9,
        name: 'מפעל',
        categories: [
          { id: 35, name: 'בצק', groupId: 9, recipes: [] },
          { id: 38, name: 'תוספת לשטרודל', groupId: 9, recipes: [] },
          { id: 34, name: 'מילית', groupId: 9, recipes: [] },
        ],
      },
    ]);
    assertEqual(folded.some((g) => g.name === 'סידור'), false);
    assertEqual(folded.find((g) => g.name === 'מפעל').categories.find((c) => c.name === 'בצק').recipes.map((r) => r.name).join(','), 'בורקיטס');
    assertEqual(folded.find((g) => g.name === 'מפעל').categories.find((c) => c.name === 'תוספת לשטרודל').recipes.map((r) => r.name).join(','), 'לקח לבן');
    assertEqual(folded.find((g) => g.name === 'מפעל').categories.some((c) => c.name === 'מילית'), true);
    const uuidExtra = planExtraLocalRecipeCatalogRows({
      localGroups: [{ id: 'g1', name: 'סידור' }],
      localCategories: [{ id: 'cat-uuid', name: 'קרם', groupId: 'g1' }],
      recipes: [{ id: 100, categoryId: 'cat-uuid' }],
    });
    assertEqual(uuidExtra.extraCats.length, 0);
    const backupLike = buildRecipesCatalogLayout({
      groups: [
        { id: 9, name: 'מפעל', sortOrder: 1 },
        { id: 28, name: 'שטרודל', sortOrder: 2 },
        { id: 29, name: 'רונדו ליין', sortOrder: 3 },
        { id: 30, name: 'בחושות', sortOrder: 4 },
        { id: 32, name: 'ייבוא Word', sortOrder: 2 },
      ],
      categories: [
        { id: 35, name: 'בצק', groupId: 9, recipes: [{ id: 72, name: 'בצק שטרודל', sortOrder: 1 }, { id: 92, name: 'בצק פרסבורגר', sortOrder: 2 }] },
        { id: 56, name: 'בצק', groupId: null, recipes: [{ id: 165, name: 'בצק שטרודל' }] },
        { id: 34, name: 'מילית', groupId: 9, recipes: [{ id: 82, name: 'מילוי תפוחים- עם סוכר' }] },
        { id: 38, name: 'תוספת לשטרודל', groupId: 9, recipes: [{ id: 74, name: 'לקח לבן' }] },
        { id: 39, name: 'תוספות', groupId: 9, recipes: [{ id: 104, name: 'שטרוייזל' }] },
        { id: 54, name: 'ראשי', groupId: 30, recipes: [{ id: 100, name: 'מאפינס וניל' }] },
        { id: 60, name: 'ללא סיווג', groupId: 32, recipes: [] },
        { id: 61, name: 'בחושות', groupId: 9, recipes: [] },
      ],
    });
    assertEqual(backupLike.find((g) => g.name === 'מפעל').categories.find((c) => c.name === 'בצק').recipes.map((r) => r.name).join(','), 'בצק שטרודל,בצק פרסבורגר');
    const factoryCatNames = backupLike.find((g) => g.name === 'מפעל').categories.map((c) => c.name);
    assertEqual(['בצק', 'מילית', 'תוספת לשטרודל', 'תוספות'].every((name) => factoryCatNames.includes(name)), true);
    assertEqual(factoryCatNames.includes('בחושות'), false);
    assertEqual(backupLike.find((g) => g.name === 'בחושות').categories[0].recipes[0].name, 'מאפינס וניל');
    const uuidCats = buildRecipesCatalogLayout({
      groups: [
        { id: 1, name: 'מפעל' },
        { id: 4, name: 'בחושות' },
      ],
      categories: [
        { id: 'cat-uuid', name: 'בצק', groupId: 'cloud-group-uuid', recipes: [{ id: 1, name: 'בורקיטס' }, { id: 2, name: 'בצק עלים' }] },
        { id: 'cat-main', name: 'ראשי', groupId: 'other-uuid', recipes: [{ id: 3, name: 'עוגת דבש' }] },
      ],
    });
    assertEqual(countLayoutRecipes(uuidCats), 3);
    assertEqual(uuidCats.find((g) => g.name === 'מפעל').categories[0].recipes.map((r) => r.name).join(','), 'בורקיטס,בצק עלים');
    assertEqual(uuidCats.find((g) => g.name === 'בחושות').categories[0].recipes[0].name, 'עוגת דבש');
    // מה שהמשתמש בחר נשאר
    assertEqual(planRecipeCategoryHomeRemap({
      localGroups: [{ id: 9, name: 'מפעל' }, { id: 28, name: 'שטרודל' }],
      localCategories: [{ id: 35, name: 'בצק', groupId: 28 }],
    }).length, 0, 'קטגוריה שהועברה לקבוצה אחרת נשארת בה');
    const mine = {
      localGroups: [{ id: 1, name: 'סידור' }, { id: 2, name: 'קינוחים' }],
      localCategories: [{ id: 5, name: 'קרם', groupId: 1 }, { id: 6, name: 'פחזניות', groupId: 2 }],
    };
    const drop = planExtraLocalRecipeCatalogRows(mine);
    assertEqual(`${drop.extraCats.map((c) => c.id)}|${drop.extraGroups.map((g) => g.id)}`, '5|1', 'ריקה שהמשתמש יצר לא נמחקת');
    const kept = planExtraLocalRecipeCatalogRows({ ...mine, keepCategoryIds: new Set(['5']), keepGroupIds: new Set(['1']) });
    assertEqual(kept.extraCats.length + kept.extraGroups.length, 0, 'מה ששמור בענן לא נמחק');
    const homes = planRecipeCategoryHomeRemap({
      localGroups: [{ id: 9, name: 'מפעל' }, { id: 30, name: 'בחושות' }],
      localCategories: [
        { id: 35, name: 'בצק', groupId: 'cloud-group-uuid' },
        { id: 54, name: 'ראשי', groupId: 30 },
      ],
    });
    assertEqual(homes.find((row) => row.categoryName === 'בצק').groupId, 9);
    assertEqual(homes.some((row) => row.categoryName === 'ראשי'), false);
    const onlyTwo = buildRecipesCatalogLayout({
      groups: [{ id: 9, name: 'מפעל' }],
      categories: [
        {
          id: 35, name: 'בצק', groupId: 9, recipes: [
            { id: 1, name: 'בורקיטס' },
            { id: 2, name: 'לקח לבן' },
            { id: 3, name: 'שטרוייזל' },
            { id: 4, name: 'מאפינס וניל' },
          ],
        },
        { id: 34, name: 'מילית', groupId: 9, recipes: [{ id: 5, name: 'גבינה מלוח' }] },
      ],
    });
    const factory = onlyTwo.find((group) => group.name === 'מפעל');
    const batter = onlyTwo.find((group) => group.name === 'בחושות');
    assertEqual(factory.categories.map((cat) => cat.name).includes('תוספת לשטרודל'), true);
    assertEqual(factory.categories.map((cat) => cat.name).includes('תוספות'), true);
    assertEqual(factory.categories.find((cat) => cat.name === 'תוספת לשטרודל').recipes[0].name, 'לקח לבן');
    assertEqual(factory.categories.find((cat) => cat.name === 'תוספות').recipes[0].name, 'שטרוייזל');
    assertEqual(batter.categories[0].name, 'ראשי');
    assertEqual(batter.categories[0].recipes[0].name, 'מאפינס וניל');
  });

  await testAsync('גיבוי 9.11 — כל המתכונים עם רכיבים מופיעים בפריסה', async () => {
    const data = await fetch('./fixtures/nov9-recipe-layout.json').then((res) => {
      if (!res.ok) throw new Error('חסר fixture של גיבוי 9.11');
      return res.json();
    });
    const layout = buildRecipesCatalogLayout(data);
    const names = layout.flatMap((group) => (
      (group.categories || []).flatMap((cat) => (cat.recipes || []).map((recipe) => recipe.name))
    ));
    const missing = data.uniqueWithIngs.filter((name) => !names.includes(name));
    assertEqual(missing.join(','), '');
    assertEqual(names.length, data.uniqueWithIngs.length);
    const factoryNames = layout.find((group) => group.name === 'מפעל').categories.map((cat) => cat.name);
    assertEqual(['בצק', 'מילית', 'תוספת לשטרודל', 'תוספות'].every((name) => factoryNames.includes(name)), true);
    assertEqual(layout.find((group) => group.name === 'בחושות').categories[0].name, 'ראשי');
  });

  test('buildProductsCatalogLayout — בלי קבוצה תת-הקטגוריות בודדות', () => {
    const cats = [
      { id: 1, name: 'שטרודל 30 סמ', groupId: 9 },
      { id: 2, name: 'שטרודל 40 סמ', groupId: 9 },
    ];
    const products = [
      { id: 11, name: 'שטרודל תפוחים', categoryId: 1, active: true },
    ];
    const broken = buildProductsCatalogLayout([], cats, products);
    assertEqual(broken.groups.length, 0);
    assertEqual(broken.ungrouped.filter((cat) => !cat.synthetic).length, 2);
    const fixed = buildProductsCatalogLayout([{ id: 9, name: 'שטרודלים' }], cats, products);
    assertEqual(fixed.groups.length, 1);
    assertEqual(fixed.groups[0].name, 'שטרודלים');
    assertEqual(fixed.groups[0].categories.length, 2);
    assertEqual(fixed.ungrouped.filter((cat) => !cat.synthetic).length, 0);
  });

  test('מזהה קטלוג יציב — אחרי שחזור נשאר אותו UUID לפי שם', () => {
    assertEqual(pickStableSyncId({ existingSyncId: 'old', reuseSyncId: 'reuse' }), 'old');
    assertEqual(pickStableSyncId({ reuseSyncId: 'reuse' }), 'reuse');
    assertEqual(pickStableSyncId({}), null);
    const used = new Set();
    assertEqual(claimStableCloudId(used, 'aaa-1'), 'aaa-1');
    assertEqual(claimStableCloudId(used, 'aaa-1'), null);
    const cloudCats = [{
      id: 'cat-uuid', deleted_at: null,
      payload: { name: 'שטרודלים', groupId: 'g-uuid' },
    }];
    const cloudGroups = [{
      id: 'g-uuid', deleted_at: null, payload: { name: 'מאפים' },
    }];
    const cloudFlows = [{
      id: 'flow-uuid', deleted_at: null, payload: { name: 'שטרודל תפוחים', categoryId: 'cat-uuid' },
    }];
    const cloudProducts = [{
      id: 'prod-uuid', deleted_at: null, payload: { name: 'שטרודל תפוחים', categoryId: 'cat-uuid' },
    }];
    const index = buildStableIdIndexFromCloud({
      groups: cloudGroups, categories: cloudCats, products: cloudProducts, flows: cloudFlows,
    });
    const maps = buildCatalogNameMaps(
      [{ id: 40, name: 'שטרודלים', groupId: 2 }],
      [{ id: 2, name: 'מאפים' }],
    );
    assertEqual(lookupStableCloudId(index, 'flows', { name: 'שטרודל תפוחים', categoryId: 40 }, maps), 'flow-uuid');
    assertEqual(lookupStableCloudId(index, 'products', { name: 'שטרודל תפוחים', categoryId: 40 }, maps), 'prod-uuid');
    assertEqual(lookupStableCloudId(index, 'categories', { name: 'שטרודלים', groupId: 2 }, maps), 'cat-uuid');
    assertEqual(catalogRowsFromCloud(cloudFlows)[0].name, 'שטרודל תפוחים');
  });

  test('mergeRestorePoints — ענן גובר על אותו זמן מקומי', () => {
    const merged = mergeRestorePoints(
      [{ id: 1, kind: 'good', createdAt: '2026-11-09T02:52:00.000Z', summary: 'מקומי', products: 40, flows: 12 }],
      [{ id: 'cloud-1', kind: 'good', exportedAt: '2026-11-09T02:52:00.000Z', summary: 'ענן' }],
    );
    assertEqual(merged.goods.length, 1);
    assertEqual(merged.goods[0].source, 'supabase');
    assertEqual(merged.goods[0].id, 'cloud-1');
    assertEqual(merged.goods[0].localId, 1);
    assertEqual(merged.goods[0].products, 40);
  });

  test('getBackupScopeId — מזהה קבוע לשחזור אחרי מחיקה', async () => {
    const { getBackupScopeId, BACKUP_SCOPE_ID } = await import('../js/supabase-backup.js?v=820');
    assertEqual(getBackupScopeId(), BACKUP_SCOPE_ID);
    assertEqual(BACKUP_SCOPE_ID, 'yitzur');
  });

  test('isPrimaryBackupDevice — ברירת מחדל ומכשיר משני', () => {
    assertOk(isPrimaryBackupDevice({}));
    assertOk(isPrimaryBackupDevice({ primaryDevice: true }));
    assertOk(!isPrimaryBackupDevice({ primaryDevice: false }));
  });

  test('canUploadToSupabase — רק מכשיר ראשי מעלה', () => {
    const base = { enabled: true, supabaseUrl: 'https://x.supabase.co', anonKey: 'k' };
    assertOk(canUploadToSupabase(base));
    assertOk(!canUploadToSupabase({ ...base, primaryDevice: false }));
    assertOk(!canUploadToSupabase({ ...base, enabled: false }));
  });

  test('sortProductsForReport — סדר קטגוריה ומוצר', () => {
    const categories = [
      { id: 2, name: 'ב', sortOrder: 2 },
      { id: 1, name: 'א', sortOrder: 1 },
    ];
    const products = [
      { id: 3, categoryId: 2, name: 'ג', sortOrder: 2 },
      { id: 1, categoryId: 1, name: 'א1', sortOrder: 2 },
      { id: 2, categoryId: 1, name: 'א2', sortOrder: 1 },
      { id: 4, categoryId: 2, name: 'ד', sortOrder: 1 },
    ];
    const sorted = sortProductsForReport(products, categories).map((p) => p.id);
    assertEqual(sorted.join(','), '2,1,4,3');
  });

  await testAsync('parseImportFile — CSV', async () => {
    const csv = 'כמות,מוצר,תאריך\n50,מאפין,01/06/2026\n';
    const file = new File([csv], 't.csv', { type: 'text/csv' });
    const parsed = await parseImportFile(file);
    assertOk(parsed.rows.length >= 1);
    assertEqual(parsed.rows[0].quantity, 50);
  });

  test('normalizeRecipeImportKey — ריק לא זורק', () => {
    assertEqual(normalizeRecipeImportKey(''), '');
    assertEqual(normalizeRecipeImportKey('   '), '');
  });

  test('normalizeRecipeImportKey — מפתח עקבי', () => {
    assertEqual(normalizeRecipeImportKey('  מילוי תפוחים '), normalizeRecipeImportKey('מילוי תפוחים'));
  });

  test('sanitizeRecipeQuantity — שברים', () => {
    assertEqual(sanitizeRecipeQuantity('1.150'), 1.15);
    assertEqual(sanitizeRecipeQuantity('103.6'), 103.6);
    assertEqual(sanitizeRecipeQuantity('0.001'), 0.001);
  });

  test('sanitizeRecipeQuantity — לא מעגל לשלם', () => {
    assertEqual(sanitizeRecipeQuantity('15.5'), 15.5);
    assertEqual(sanitizeRecipeQuantity('15'), 15);
  });

  test('resolveRecipeBaking — פרופיל מחליף שדות inline', () => {
    const profile = {
      id: 1,
      name: 'בצק חמאה',
      bakeOvenType: 'large',
      bakeTempC: 180,
      bakeTimeMinutes: 25,
      bakeSteamSeconds: 30,
      bakeDryMinutes: 10,
    };
    const recipe = {
      hasBaking: true,
      bakingProfileId: 1,
      bakeTempC: 999,
      bakeTimeMinutes: 99,
    };
    const baking = resolveRecipeBaking(recipe, profile);
    assertOk(baking.hasBaking);
    assertEqual(baking.profileName, 'בצק חמאה');
    assertEqual(baking.bakeTempC, 180);
    assertEqual(baking.bakeTimeMinutes, 25);
  });

  test('normalizeBakingProfileFields — שם וטמפ׳', () => {
    const profile = normalizeBakingProfileFields({
      name: '  תנור קטן  ',
      bakeOvenType: 'small',
      bakeTempC: '170',
      bakeTimeMinutes: '20',
    });
    assertEqual(profile.name, 'תנור קטן');
    assertEqual(profile.bakeOvenType, 'small');
    assertEqual(profile.bakeTempC, 170);
    assertEqual(profile.bakeTimeMinutes, 20);
  });

  test('parseRecipesFromDocumentXml — כותרת וחומרים', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:body>
<w:p><w:r><w:t>מילוי תפוחים- עם סוכר</w:t></w:r></w:p>
<w:tbl>
<w:tr><w:tc><w:p><w:r><w:t>103.6 ק"ג</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>תפוחים</w:t></w:r></w:p></w:tc></w:tr>
<w:tr><w:tc><w:p><w:r><w:t>15 ק"ג</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>סוכר</w:t></w:r></w:p></w:tc></w:tr>
</w:tbl>
</w:body>
</w:document>`;
    const recipes = parseRecipesFromDocumentXml(xml);
    assertEqual(recipes.length, 1);
    assertEqual(recipes[0].title, 'מילוי תפוחים- עם סוכר');
    assertEqual(recipes[0].ingredients.length, 2);
    assertEqual(recipes[0].ingredients[0].name, 'תפוחים');
  });

  test('parseRecipesFromDocumentXml — כמה מתכונים בטבלה אחת', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:body>
<w:tbl>
<w:tr><w:tc><w:p><w:r><w:t>מתכון א</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t></w:t></w:r></w:p></w:tc></w:tr>
<w:tr><w:tc><w:p><w:r><w:t>5 ק"ג</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>קמח</w:t></w:r></w:p></w:tc></w:tr>
<w:tr><w:tc><w:p><w:r><w:t>מתכון ב</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t></w:t></w:r></w:p></w:tc></w:tr>
<w:tr><w:tc><w:p><w:r><w:t>2 ק"ג</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>סוכר</w:t></w:r></w:p></w:tc></w:tr>
<w:tr><w:tc><w:p><w:r><w:t>מתכון ג</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t></w:t></w:r></w:p></w:tc></w:tr>
<w:tr><w:tc><w:p><w:r><w:t>1 ק"ג</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>חמאה</w:t></w:r></w:p></w:tc></w:tr>
</w:tbl>
</w:body>
</w:document>`;
    const recipes = parseRecipesFromDocumentXml(xml);
    assertEqual(recipes.length, 3);
    assertEqual(recipes[0].title, 'מתכון א');
    assertEqual(recipes[1].title, 'מתכון ב');
    assertEqual(recipes[2].title, 'מתכון ג');
  });

  test('parseRecipesFromDocumentXml — כותרת Word Heading לפני טבלה', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:body>
<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>בצק חמאה</w:t></w:r></w:p>
<w:tbl>
<w:tr><w:tc><w:p><w:r><w:t>5 ק"ג</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>קמח</w:t></w:r></w:p></w:tc></w:tr>
</w:tbl>
</w:body>
</w:document>`;
    const recipes = parseRecipesFromDocumentXml(xml);
    assertEqual(recipes.length, 1);
    assertEqual(recipes[0].title, 'בצק חמאה');
    assertEqual(recipes[0].ingredients.length, 1);
    assertEqual(recipes[0].ingredients[0].name, 'קמח');
  });

  test('parseRecipesFromDocumentXml — כותרת בעמודת שם בטבלה', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:body>
<w:tbl>
<w:tr><w:tc><w:p><w:r><w:t></w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>קרם וניל</w:t></w:r></w:p></w:tc></w:tr>
<w:tr><w:tc><w:p><w:r><w:t>3 ק"ג</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>חלב</w:t></w:r></w:p></w:tc></w:tr>
<w:tr><w:tc><w:p><w:r><w:t>1 ק"ג</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>סוכר</w:t></w:r></w:p></w:tc></w:tr>
</w:tbl>
</w:body>
</w:document>`;
    const recipes = parseRecipesFromDocumentXml(xml);
    assertEqual(recipes.length, 1);
    assertEqual(recipes[0].title, 'קרם וניל');
    assertEqual(recipes[0].ingredients[0].name, 'חלב');
    assertEqual(recipes[0].ingredients[1].name, 'סוכר');
  });

  test('parseRecipesFromDocumentXml — כותרת עם שורת חומר גלם לפני טבלה', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:body>
<w:p><w:r><w:t>עוגת שוקולד</w:t></w:r></w:p>
<w:p><w:r><w:t>חומר גלם:</w:t></w:r></w:p>
<w:tbl>
<w:tr><w:tc><w:p><w:r><w:t>10 ק"ג</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>קמח</w:t></w:r></w:p></w:tc></w:tr>
</w:tbl>
<w:p><w:r><w:t>עוגת וניל</w:t></w:r></w:p>
<w:p><w:r><w:t>חומר גלם</w:t></w:r></w:p>
<w:tbl>
<w:tr><w:tc><w:p><w:r><w:t>8 ק"ג</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>קמח</w:t></w:r></w:p></w:tc></w:tr>
</w:tbl>
</w:body>
</w:document>`;
    const recipes = parseRecipesFromDocumentXml(xml);
    assertEqual(recipes.length, 2);
    assertEqual(recipes[0].title, 'עוגת שוקולד');
    assertEqual(recipes[1].title, 'עוגת וניל');
  });

  test('reports flows — normalizeReportType ממפה flows ישן לסיכום', () => {
    assertEqual(normalizeReportType('flows'), 'flows-summary');
    assertEqual(normalizeReportType('flows-detail'), 'flows-detail');
    assertEqual(normalizeReportType(undefined), 'day');
  });

  test('reports flows — isFlowsReportType מזהה סיכום, מפורט וחיזוי', () => {
    assertOk(isFlowsReportType('flows-detail'));
    assertOk(isFlowsReportType('flows-summary'));
    assertOk(isFlowsReportType('flows'));
    assertOk(isFlowsReportType('flows-forecast-summary'));
    assertOk(isFlowsReportType('flows-forecast-detail'));
    assertOk(!isFlowsReportType('day'));
  });

  test('reports flows — groupRunsByFlow מקבץ לפי flowId', () => {
    const runs = [
      { id: 1, flowId: 10 },
      { id: 2, flowId: 10 },
      { id: 3, flowId: 20 },
      { id: 4 },
    ];
    const { byFlow, noFlowRuns } = groupRunsByFlow(runs);
    assertEqual(byFlow.get(10).length, 2);
    assertEqual(byFlow.get(20).length, 1);
    assertEqual(noFlowRuns.length, 1);
    assertEqual(noFlowRuns[0].id, 4);
  });

  test('reports history — productIdsForHistoryScope לפי מוצר/קטגוריה/קבוצה', () => {
    const products = [
      { id: 1, categoryId: 10 },
      { id: 2, categoryId: 10 },
      { id: 3, categoryId: 20 },
    ];
    const categories = [
      { id: 10, groupId: 100 },
      { id: 20, groupId: 200 },
    ];
    assertOk(productIdsForHistoryScope('product', 2, products, categories).has(2));
    assertEqual(productIdsForHistoryScope('category', 10, products, categories).size, 2);
    assertEqual(productIdsForHistoryScope('group', 100, products, categories).size, 2);
    assertEqual(productIdsForHistoryScope('group', 999, products, categories).size, 0);
  });

  test('reports history — filterProductionHistoryEntries מסנן תאריך וסקופ', () => {
    const products = [{ id: 1, categoryId: 10 }, { id: 2, categoryId: 10 }];
    const categories = [{ id: 10, groupId: 100 }];
    const entries = [
      { id: 1, productId: 1, date: '2026-01-01', quantity: 5 },
      { id: 2, productId: 2, date: '2026-02-01', quantity: 3 },
      { id: 3, productId: 1, date: '2025-12-01', quantity: 1 },
    ];
    const all = filterProductionHistoryEntries(entries, {
      scopeType: 'category', scopeId: 10, products, categories, allTime: true,
    });
    assertEqual(all.length, 3);
    const ranged = filterProductionHistoryEntries(entries, {
      scopeType: 'product', scopeId: 1, products, categories,
      from: '2026-01-01', to: '2026-02-28', allTime: false,
    });
    assertEqual(ranged.length, 1);
    assertEqual(ranged[0].quantity, 5);
  });

  test('reports history — sortProductionHistoryEntries לפי תאריך יורד', () => {
    const products = [{ id: 1, name: 'א', categoryId: 10, sortOrder: 1 }];
    const categories = [{ id: 10, sortOrder: 1 }];
    const productMap = buildProductMap(products);
    const sorted = sortProductionHistoryEntries([
      { productId: 1, date: '2026-01-01', quantity: 1 },
      { productId: 1, date: '2026-03-01', quantity: 2 },
    ], productMap, categories);
    assertEqual(sorted[0].date, '2026-03-01');
  });

  test('reports manager — managerRecordInDateRange וסינון משימות', () => {
    assertOk(isManagerReportType('manager'));
    assertOk(managerRecordInDateRange('2026-02-15T10:00:00', '2026-02-01', '2026-02-28'));
    assertOk(!managerRecordInDateRange('2026-03-01', '2026-02-01', '2026-02-28'));
    const tasks = [
      { id: 1, createdAt: '2026-02-10', dueDate: null, completedAt: null },
      { id: 2, createdAt: '2026-01-01', dueDate: '2026-02-20', completedAt: null },
      { id: 3, createdAt: '2026-01-01', dueDate: null, completedAt: '2026-03-01' },
    ];
    const filtered = filterManagerTasksByRange(tasks, '2026-02-01', '2026-02-28');
    assertEqual(filtered.length, 2);
    assertEqual(filtered.map((t) => t.id).join(','), '1,2');
  });

  test('runStepsAllCompleted — כל השלבים הושלמו', () => {
    assertOk(runStepsAllCompleted([
      { status: 'completed' },
      { status: 'completed' },
    ]));
    assertOk(!runStepsAllCompleted([
      { status: 'completed' },
      { status: 'pending' },
    ]));
    assertOk(!runStepsAllCompleted([]));
  });

  test('findNextIncompleteStepIndex — מדלג על הושלמו ומוצא תקועים', () => {
    const steps = [
      { status: 'pending' },
      { status: 'completed' },
      { status: 'active' },
      { status: 'pending' },
    ];
    assertEqual(findNextIncompleteStepIndex(steps, 2), 3);
    assertEqual(findNextIncompleteStepIndex(steps, 3), 0);
    assertEqual(findNextIncompleteStepIndex([
      { status: 'completed' },
      { status: 'completed' },
    ], 0), -1);
  });

  test('parseNumericBatchNumber — מספרים וטקסט מעורב', () => {
    assertEqual(parseNumericBatchNumber('55'), 55);
    assertEqual(parseNumericBatchNumber(' 56 '), 56);
    assertEqual(parseNumericBatchNumber('אצווה 55'), 55);
    assertEqual(parseNumericBatchNumber(''), null);
    assertEqual(parseNumericBatchNumber('abc'), null);
  });

  test('rowFingerprint — תזרים חומר לא מתמזג עם תזרים מוצר באותו שם', () => {
    const product = rowFingerprint('flows', { name: 'מילוי תפוחים', categoryId: 4, categoryGroupId: null });
    const process = rowFingerprint('flows', { name: 'מילוי תפוחים', flowKind: 'process', categoryId: null, categoryGroupId: null });
    assertOk(product && process);
    assertOk(product !== process);
    assertOk(process.includes('|process|'));
  });

  test('תזרים חומר — שלב בישול מבקש משקל, מיקסר שומר כמות', () => {
    assertEqual(processStepLosesWeight('cook'), true);
    assertEqual(processStepLosesWeight('bake'), true);
    assertEqual(processStepLosesWeight('mix'), false);
    assertEqual(processStepLosesWeight('grind'), false);
    const folded = foldStepWeights(
      [{ processType: 'cook' }, { processType: 'mix' }],
      [{ stepIndex: 0, inputKg: 10, outputKg: 6 }, { stepIndex: 1, inputKg: 8, outputKg: 8 }],
    );
    assertEqual(folded.inputKg, 10);
    assertEqual(folded.outputKg, 8);
    assertEqual(folded.yieldPct, 80);
    assertEqual(folded.losesWeight, true);
    const kept = foldStepWeights([{ processType: 'mix' }], [{ stepIndex: 0, inputKg: 4, outputKg: 9 }]);
    assertEqual(kept.outputKg, 4);
    const rows = [{ id: 3, name: 'מילוי תפוחים' }, { id: 9, name: 'בצק' }];
    assertEqual(resolveNamedRow(rows, 3, 'מילוי תפוחים')?.id, 3);
    assertEqual(resolveNamedRow(rows, 3, 'בצק')?.id, 9);
  });

  test('תזרים חומר — כמות בסוף: מתכון, חומרים בודדים, ואחרי עיבוד', () => {
    const recipe = resolveEndQuantities({
      fromRecipe: true,
      recipeKg: 2.5,
      losesWeight: true,
      outputKg: 1.8,
    });
    assertEqual(recipe.inputKg, 2.5);
    assertEqual(recipe.outputKg, 1.8);
    assertEqual(recipe.error, '');
    const parts = resolveEndQuantities({
      materialUses: [{ kg: 1.5 }, { kg: 0.5 }],
      pullKg: 1,
      losesWeight: false,
    });
    assertEqual(parts.inputKg, 3);
    assertEqual(parts.outputKg, 3);
    const missing = resolveEndQuantities({ losesWeight: true, materialUses: [{ kg: 4 }] });
    assertEqual(missing.error, 'כמות לאחר עיבוד חובה');
    const tooMuch = resolveEndQuantities({
      fromRecipe: true,
      recipeKg: 2,
      losesWeight: true,
      outputKg: 3,
    });
    assertOk(tooMuch.error.includes('אחרי עיבוד'));
  });

  test('תזרים חומר — כמות בסוף מוצגת אחרי השלבים', async () => {
    const { processEndQuantityHTML } = await import('../js/screens/process-materials-ui.js?v=820');
    const recipeHtml = processEndQuantityHTML({
      fromRecipe: true,
      recipeKg: 4.2,
      recipeLines: [{ name: 'תפוחים', quantity: 3, unit: 'ק״ג' }],
      losesWeight: true,
      outputKg: '',
    });
    assertOk(recipeHtml.includes('משקל המתכון כולו'));
    assertOk(recipeHtml.includes('כמות לאחר עיבוד'));
    const mixHtml = processEndQuantityHTML({
      materials: [{ id: 'a', name: 'סוכר', kg: 2 }, { id: 'b', name: 'חמאה', kg: 1 }],
      losesWeight: false,
    });
    assertOk(mixHtml.includes('סוכר'));
    assertOk(mixHtml.includes('חמאה'));
    assertOk(mixHtml.includes('הכמות נשארת'));
    assertOk(!mixHtml.includes('כמות לאחר עיבוד'));
  });

  test('תזרים חומר — מסך הבנייה כולל קטגוריה והיסטוריה', async () => {
    const { renderProcessWorkspaceHTML, supplierSearchHits } = await import('../js/screens/process-flow-workspace.js?v=820');
    const html = await renderProcessWorkspaceHTML('build');
    assertOk(html.includes('id="pm-new-category"') || html.includes('pm-new-category'));
    assertOk(html.includes('היסטוריה'));
    assertOk(html.includes('תזרים חדש'));
    assertOk(!html.includes('process-kind-tab'), 'בלי לשוניות מוצרים/חומרים — עמדה נפרדת');
    assertOk(html.includes('קטגוריה חדשה'), 'קטגוריות של מתכונים');
    const hits = supplierSearchHits([
      { id: 1, name: 'סוכר', supplierName: 'אפייה' },
      { id: 2, name: 'קמח', supplierName: 'טחנות' },
    ], 'סוכ');
    assertEqual(hits.length, 1);
    assertEqual(hits[0].id, 1);
    assertEqual(supplierSearchHits([{ id: 3, name: 'סוכר' }], '').length, 0);
  });

  test('עמדת חומרים — שלוש לשוניות כמו במוצרים, הפעלה מהירה כברירת מחדל', async () => {
    const { renderProcessWorkspaceHTML } = await import('../js/screens/process-flow-workspace.js?v=820');
    try { sessionStorage.removeItem('yitzur-pm-screen'); } catch { /* ignore */ }
    const html = await renderProcessWorkspaceHTML();
    for (const id of ['start', 'build', 'history']) assertOk(html.includes(`data-pm-screen="${id}"`), id);
    assertOk(html.includes('pm-screen active" data-pm-screen="start"'), 'הפעלה היא ברירת המחדל');
    assertOk(!html.includes('id="pm-new-category"'), 'טופס הבנייה לא במסך ההפעלה');
    try { sessionStorage.setItem('yitzur-pm-screen', 'list'); } catch { /* ignore */ }
    const legacy = await renderProcessWorkspaceHTML();
    assertOk(legacy.includes('pm-screen active" data-pm-screen="start"'), 'ערך ישן חוזר להפעלה');
    try { sessionStorage.removeItem('yitzur-pm-screen'); } catch { /* ignore */ }
    const stock = await renderProcessWorkspaceHTML('stock');
    assertOk(stock.includes('pm-screen active" data-pm-screen="start"'), 'המלאי המוכן נמצא עכשיו בהפעלה');
  });

  test('תזרים חומר — שם מתכון לא נשמר פעמיים', () => {
    const flows = [{ id: 1, name: 'מילוי תפוחים', recipeId: 7 }];
    assertEqual(processFlowConflict(flows, { name: 'מילוי תפוחים', recipeId: 8 }), 'name');
    assertEqual(processFlowConflict(flows, { name: 'מילוי  תפוחים׳', recipeId: null }), 'name');
    assertEqual(processFlowConflict(flows, { name: 'בצק', recipeId: 7 }), 'recipe');
    assertEqual(processFlowConflict(flows, { name: 'מילוי תפוחים', recipeId: 7, exceptId: 1 }), '');
    assertEqual(processFlowConflict(flows, { name: 'בצק פריך', recipeId: null }), '');
  });

  test('אצוות חומר בתהליך — קוד יוליאני נפרד ממספר מוצר', () => {
    assertEqual(julianDayCode('2026-11-25'), '26329');
    assertEqual(formatProcessBatchCode('2026-11-25', 1), 'P-26329-01');
    assertEqual(isProcessBatchCode('P-26329-01'), true);
    assertEqual(isProcessBatchCode('55'), false);
    assertEqual(parseNumericBatchNumber('55'), 55);
    assertEqual(kgFromOutputPercent(500, 70), 350);
    assertEqual(yieldPercent(1000, 500), 50);
    assertEqual(yieldOutsideBand(50, 50), false);
    assertEqual(yieldOutsideBand(28, 50), true);
    assertEqual(validateProcessWeights({ inputKg: 1000, outputKg: 500 }), '');
    assertEqual(validateProcessWeights({ inputKg: 1000, outputKg: 1200 }), 'אחרי עיבוד אי אפשר יותר ממה שנכנס');
    const left = processRemainingKg({
      outputKg: 500,
      processAllocations: [{ kg: 350 }],
      processWaste: [{ kg: 20 }],
    });
    assertEqual(left, 130);
    assertEqual(rollingCostPerKg([
      { outputKg: 1, costPerKg: 20, startedAt: '2026-11-25' },
      { outputKg: 1, costPerKg: 24, startedAt: '2026-11-24' },
    ]), 22);
  });

  test('computeNextBatchNumber — אחרי האצווה האחרונה', () => {
    assertEqual(computeNextBatchNumber(55, 1), 56);
    assertEqual(computeNextBatchNumber(55, 56), 56);
    assertEqual(computeNextBatchNumber(55, 60), 60);
    assertEqual(computeNextBatchNumber(0, 1), 1);
    assertEqual(computeNextBatchNumber(null, 1), 1);
  });

  test('sanitizeAuditPayload — מוודא שדות חובה ומנקה entityId', () => {
    const ok = sanitizeAuditPayload({ entityTable: 'haccpCcps', entityId: 5, action: 'create', snapshot: { a: 1 } });
    assertEqual(ok.entityTable, 'haccpCcps');
    assertEqual(ok.entityId, '5');
    assertEqual(ok.action, 'create');
    assertEqual(ok.snapshot.a, 1);
  });

  test('sanitizeAuditPayload — דוחה action לא חוקי או entityTable חסר', () => {
    assertEqual(sanitizeAuditPayload({ entityTable: 'x', action: 'oops' }), null);
    assertEqual(sanitizeAuditPayload({ entityTable: '', action: 'create' }), null);
    assertEqual(sanitizeAuditPayload({ entityTable: 'haccpCcps', action: 'delete', entityId: null }).entityId, null);
  });

  test('audit labels + snapshot summary', () => {
    assertEqual(auditActionLabel('create'), 'יצירה');
    assertEqual(auditActionLabel('delete'), 'מחיקה');
    assertEqual(auditEntityLabel('haccpCcps'), 'נקודות בקרה (CCP)');
    assertEqual(auditEntityLabel('haccpHazards'), 'סיכונים');
    assertEqual(auditEntityLabel('haccpPrpControls'), 'תכניות קדם (PRP)');
    assertEqual(auditEntityLabel('haccpTeamMembers'), 'צוות HACCP');
    assertEqual(auditEntityLabel('haccpCorrectiveActions'), 'פעולות מתקנות');
    assertEqual(auditEntityLabel('inventoryMovements'), 'תנועות מלאי');
    assertEqual(auditEntityLabel('profiles'), 'חשבונות');
    assertEqual(auditEntityLabel('unknownTable'), 'unknownTable');
    assertOk(formatAuditSnapshotSummary({ name: 'CCP קירור', status: 'active' }).includes('CCP קירור'));
    const inv = formatAuditSnapshotSummary({
      materialName: 'קמח', kind: 'receive', delta: 2, unit: 'ק"ג', reason: 'קבלה',
    });
    assertOk(inv.includes('קמח'));
    assertOk(inv.includes('+2'));
    const acct = formatAuditSnapshotSummary({ email: 'a@b.com', role: 'manager', status: 'active' });
    assertOk(acct.includes('a@b.com'));
    assertOk(acct.includes('manager'));
    assertEqual(formatAuditSnapshotSummary(null), '');
  });

  test('resolveDownloadFilename — שומר סיומת קיימת', () => {
    assertEqual(resolveDownloadFilename('yitzur-tables-2026-08-18.xlsx'), 'yitzur-tables-2026-08-18.xlsx');
    assertEqual(resolveDownloadFilename('yitzur-gibuy-2026-08-18.json'), 'yitzur-gibuy-2026-08-18.json');
    assertEqual(resolveDownloadFilename('dugma-yitzur.csv'), 'dugma-yitzur.csv');
  });

  test('resolveDownloadFilename — מוסיף סיומת לפי סוג הקובץ', () => {
    assertEqual(resolveDownloadFilename('yitzur-gibuy'), 'yitzur-gibuy.json');
    assertEqual(
      resolveDownloadFilename('yitzur-tables', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
      'yitzur-tables.xlsx',
    );
  });

  test('serializeCell — ערכים פשוטים ומקוננים', () => {
    assertEqual(serializeCell(null), '');
    assertEqual(serializeCell(true), 'כן');
    assertEqual(serializeCell(false), 'לא');
    assertEqual(serializeCell(12.5), 12.5);
    assertEqual(serializeCell('שטרודל'), 'שטרודל');
    assertEqual(serializeCell({ a: 1 }), '{"a":1}');
    assertEqual(serializeCell(['x', 'y']), '["x","y"]');
    assertEqual(serializeCell('data:image/png;base64,AAA', 'imageDataUrl'), 'כן');
  });

  test('rowsToAoa — כותרות, שורות ואיחוד מפתחות', () => {
    const aoa = rowsToAoa([
      { id: 1, name: 'פרג' },
      { id: 2, name: 'גבינה', active: true },
    ]);
    assertEqual(aoa[0].join(','), 'id,name,active');
    assertEqual(aoa[1][0], 1);
    assertEqual(aoa[1][1], 'פרג');
    assertEqual(aoa[1][2], '');
    assertEqual(aoa[2][2], 'כן');
    assertEqual(rowsToAoa([])[0][0], 'אין שורות בטבלה זו');
  });

  test('uniqueSheetName — חיתוך לייחודיות עד 31 תווים', () => {
    const used = new Set();
    const a = uniqueSheetName('קבוצות קטגוריה', used);
    const b = uniqueSheetName('קבוצות קטגוריה', used);
    assertEqual(a, 'קבוצות קטגוריה');
    assertEqual(b, 'קבוצות קטגוריה 2');
    const long = uniqueSheetName('א'.repeat(40), new Set());
    assertEqual(long.length, 31);
  });

  test('buildDataTablesWorkbookSpec — תוכן עניינים + גיליון לכל טבלה', () => {
    const specs = buildDataTablesWorkbookSpec({
      products: [{ id: 1, name: 'פרג 30' }],
      categories: [],
    }, { exportedAt: '18.8.2026', appVersion: 'test' });
    assertEqual(specs[0].sheetName, 'תוכן עניינים');
    assertEqual(specs[0].aoa[1][1], 'test');
    const productSheet = specs.find((s) => s.key === 'products');
    const categorySheet = specs.find((s) => s.key === 'categories');
    assertOk(productSheet);
    assertOk(categorySheet);
    assertEqual(productSheet.rowCount, 1);
    assertEqual(categorySheet.rowCount, 0);
    assertEqual(productSheet.aoa[1][1], 'פרג 30');
    assertEqual(listDataTables({}).length, Object.keys(DATA_TABLE_LABELS).length);
    assertOk(specs.length === Object.keys(DATA_TABLE_LABELS).length + 1);
  });

  test('finance — כלל סימן: הקטגוריה קובעת כיוון, לא מוחקת סימן', () => {
    assertEqual(signedAmountForCategory(FINANCE_CATEGORIES.income, '1,234.50'), 1234.5);
    assertEqual(signedAmountForCategory(FINANCE_CATEGORIES.income, -1200), -1200);
    assertEqual(signedAmountForCategory(FINANCE_CATEGORIES.materials, 80), -80);
    assertEqual(signedAmountForCategory(FINANCE_CATEGORIES.ignore, 10), null);
    assertEqual(parseFinanceAmount('1.234,56'), 1234.56);
  });

  test('finance — שורת זיכוי מקטינה הוצאות ולא מתהפכת לערך מוחלט', () => {
    assertEqual(signedAmountForCategory(FINANCE_CATEGORIES.materials, -5000), 5000);
    assertEqual(signedAmountForCategory(FINANCE_CATEGORIES.payroll, '-90,5'), 90.5);
    const lines = [
      { category: FINANCE_CATEGORIES.income, amount: 10000 },
      { category: FINANCE_CATEGORIES.materials, amount: -8000 },
      { category: FINANCE_CATEGORIES.materials, amount: 5000 },
    ];
    assertEqual(incomeTotal(lines), 10000);
    assertEqual(expenseTotal(lines), 3000);
    assertEqual(profitTotal(lines), 7000);
  });

  test('finance — תקופה רק מבורר ידני, לא מקובץ', () => {
    const period = requireManualPeriod('2026-07-01', '2026-07-31');
    assertEqual(period.periodStart, '2026-07-01');
    assertEqual(period.periodEnd, '2026-07-31');
    let threw = false;
    try { requireManualPeriod('', '2026-07-31'); } catch { threw = true; }
    assertEqual(threw, true);
    threw = false;
    try { requireManualPeriod('2026-08-01', '2026-07-31'); } catch { threw = true; }
    assertEqual(threw, true);
  });

  test('finance — ייבוא ברמת מאזן בוחן, לא תנועות', () => {
    assertEqual(assertImportLineBudget(300), 300);
    let threw = false;
    try { assertImportLineBudget(FINANCE_IMPORT_HARD_MAX_LINES + 1); } catch { threw = true; }
    assertEqual(threw, true);
  });

  test('finance — גיבוי JSON חייב לכלול את שלוש הטבלאות', () => {
    const enrichedMissing = enrichBackupData({
      categories: [{ id: 1, name: 'א' }],
      products: [],
      productionEntries: [],
      targets: [],
      processLogs: [],
      activityPresets: [],
    });
    assertEqual(enrichedMissing.__financeBackupPresent, false);
    assertEqual(Array.isArray(enrichedMissing.financeAccountMap), true);
    assertEqual(Array.isArray(enrichedMissing.financeImports), true);
    assertEqual(Array.isArray(enrichedMissing.financeLines), true);
    assertEqual(backupHasFinanceTables(enrichedMissing), false);
    const enrichedTwice = enrichBackupData(enrichedMissing);
    assertEqual(enrichedTwice.__financeBackupPresent, false);
    assertEqual(backupHasFinanceTables(enrichedTwice), false);

    const enrichedPresent = enrichBackupData({
      categories: [{ id: 1, name: 'א' }],
      products: [],
      productionEntries: [],
      targets: [],
      processLogs: [],
      activityPresets: [],
      financeAccountMap: [{ id: 1, accountCode: '6000', category: 'materials' }],
      financeImports: [{ id: 1, reportType: 'trial_balance' }],
      financeLines: [{ id: 1, importId: 1, amount: -10 }],
    });
    assertEqual(enrichedPresent.__financeBackupPresent, true);
    assertEqual(backupHasFinanceTables(enrichedPresent), true);
    assertEqual(enrichedPresent.financeLines.length, 1);
    const counts = summarizeBackupData(enrichedPresent);
    assertEqual(counts.financeAccountMap, 1);
    assertEqual(counts.financeImports, 1);
    assertEqual(counts.financeLines, 1);
    assertOk(formatBackupSummary(counts).includes('שורות כספים'));
    assertEqual(FINANCE_BACKUP_KEYS.join(','), 'financeAccountMap,financeImports,financeLines');
    assertEqual(DATA_TABLE_LABELS.financeLines, 'שורות כספים');
    // שלב א׳ (13.12): כספים מסונכרנים לענן — הורה לפני ילד
    assertEqual(COLLECTION_TABLE.financeLines, 'sync_finance_lines');
    assertEqual(COLLECTION_TABLE.financeImports, 'sync_finance_imports');
    assertEqual(COLLECTION_TABLE.financeAccountMap, 'sync_finance_account_map');
    assertOk(SYNC_ORDER.indexOf('financeImports') < SYNC_ORDER.indexOf('financeLines'));
  });

  test('סריקות חשבונית — מסונכרנות לענן (סריקה לפני שורות, ספק וחומר לפני שניהם)', () => {
    assertEqual(COLLECTION_TABLE.invoiceScans, 'sync_invoice_scans');
    assertEqual(COLLECTION_TABLE.invoiceScanLines, 'sync_invoice_scan_lines');
    const order = orderedCollections();
    assertOk(order.indexOf('invoiceScans') < order.indexOf('invoiceScanLines'));
    assertOk(order.indexOf('suppliers') < order.indexOf('invoiceScans'));
    assertOk(order.indexOf('rawMaterials') < order.indexOf('invoiceScanLines'));
    assertOk(isSyncCollection('invoiceScanLines'));
    const a = rowFingerprint('invoiceScanLines', { scanId: 3, sortOrder: 1, name: 'קמח' });
    const b = rowFingerprint('invoiceScanLines', { scanId: 3, sortOrder: 2, name: 'קמח' });
    assertOk(a && b && a !== b, 'שתי שורות עם אותו שם בחשבונית לא מתמזגות');
    assertOk(rowFingerprint('invoiceScans', { scannedAt: '2026-12-14T10:00:00Z', invoiceNumber: 'A1', supplierName: 'פוליבה' }));
  });

  test('finance — שחזור גיבוי ישן שואל ולא חוסם אוטומטית', () => {
    assertOk(FINANCE_RESTORE_WIPE_QUESTION.includes('לא מכיל נתוני כספים'));
    assertEqual(confirmFinanceRestoreWipe(() => true), true);
    assertEqual(confirmFinanceRestoreWipe(() => false), false);
  });

  test('finance — אשף: קידוד, מיפוי עמודות וחילוץ שורות', () => {
    const winBytes = new Uint8Array([0xE0, 0xE1, 0xE2, 0x2C, 0x31]);
    assertEqual(detectCsvEncoding(winBytes), FINANCE_ENCODINGS.windows1255);
    const utfBytes = new TextEncoder().encode('קוד,סכום\n6000,10');
    assertEqual(detectCsvEncoding(utfBytes), FINANCE_ENCODINGS.utf8);

    const rows = parseCsvText('קוד חשבון,שם,סכום\n6000,קמח,8000\n6000,קמח,-5000\n');
    const mapping = guessColumnMapping(rows[0]);
    assertEqual(mapping[0], FINANCE_COLUMN_ROLES.accountCode);
    assertEqual(mapping[2], FINANCE_COLUMN_ROLES.amount);
    assertEqual(mappingHasRequiredRoles(mapping), true);
    const lines = extractMappedLines(rows, 1, mapping);
    assertEqual(lines.length, 2);
    assertEqual(lines[0].accountCode, '6000');
    assertEqual(uniqueAccountsFromLines(lines).length, 1);
    const merged = mergeColumnMappingByReportType({}, 'trial_balance', mapping);
    assertEqual(merged.trial_balance[0], FINANCE_COLUMN_ROLES.accountCode);
  });

  test('קישור ספקים — 92 שמות ברשימה, בלי ממרח שוקולד הריק', () => {
    assertEqual(Object.keys(UNAMBIGUOUS_SUPPLIER_LINKS).length, 92);
    assertOk(!UNAMBIGUOUS_SUPPLIER_LINKS['ממרח בטעם שוקולד']);
    assertEqual(UNAMBIGUOUS_SUPPLIER_LINKS['מלח']?.supplierId, 40);
    assertEqual(UNAMBIGUOUS_SUPPLIER_LINKS['שמן סויה']?.supplierId, 43);
    assertEqual(UNAMBIGUOUS_SUPPLIER_LINKS['קמח']?.supplierId, 41);
  });

  test('קישור ספקים — מתכנן רק שורות בלי ספק מספרי', () => {
    const suppliers = [
      { id: 41, name: 'מזרחי' },
      { id: 39, name: 'פוליבה' },
      { id: 40, name: 'השלושה' },
    ];
    const plan = planSupplierLinkRepair([
      { id: 1, name: 'קמח', supplierId: null, unitPrice: 62.5 },
      { id: 2, name: 'קמח', supplierId: 41, unitPrice: 70 },
      { id: 3, name: 'מלח', supplierId: null, unitPrice: 1.59 },
      { id: 4, name: 'אבקת סוכר', supplierId: '', unitPrice: 8 },
    ], suppliers);
    assertEqual(plan.linkCount, 3);
    assertEqual(plan.toFix[0].id, 1);
    assertEqual(plan.toFix[0].supplierId, 41);
    assertEqual(plan.toFix[1].id, 3);
    assertEqual(plan.toFix[1].supplierId, 40);
    assertEqual(plan.toFix[2].id, 4);
    assertEqual(plan.toFix[2].supplierId, 39);
    assertOk(!('unitPrice' in plan.toFix[0]));
    assertOk(hasNumericSupplierId(41));
    assertOk(!hasNumericSupplierId('abc-uuid'));
  });

  test('ריקון ענן — מותר רק כשסנכרון כבוי', () => {
    assertEqual(isCloudWipeAllowed({ enabled: false }), true);
    assertEqual(isCloudWipeAllowed({ enabled: true }), false);
    assertEqual(isCloudWipeAllowed({}), false);
    assertEqual(isCloudWipeAllowed(null), false);
    assertEqual(isCloudWipeAllowed({ enabled: true }, { replaceCloudRestore: true }), true);
    assertEqual(isCloudWipeAllowed({ enabled: false }, { replaceCloudRestore: true }), true);
  });

  test('שחזור גיבוי — מחליף ענן רק כשיש חיבור', () => {
    assertEqual(planRestoreBackupReplaceCloud({
      supabaseConfigured: true, online: true,
    }).replaceCloud, true);
    assertEqual(planRestoreBackupReplaceCloud({
      supabaseConfigured: false, online: true,
    }).replaceCloud, false);
    assertEqual(planRestoreBackupReplaceCloud({
      supabaseConfigured: true, online: false,
    }).reason, 'offline');
  });

  test('תצוגת גיבוי לפני שחזור — ריצות בלי לפתוח JSON ידנית', () => {
    const none = countBackupRuns({ productionRuns: [] });
    assertEqual(none.total, 0);
    assertEqual(none.active, 0);
    const mixed = countBackupRuns({
      productionRuns: [
        { id: 1, status: 'active', flowName: 'עוגות', batchNumber: '12', date: '2026-11-08' },
        { id: 2, status: 'completed' },
        { id: 3, status: 'active', flowName: 'לחם', batchNumber: '3', date: '2026-11-09' },
      ],
    });
    assertEqual(mixed.total, 3);
    assertEqual(mixed.active, 2);
    assertEqual(mixed.labels.length, 2);
    assertOk(mixed.labels[0].includes('עוגות'));
    assertOk(mixed.labels[0].includes('12'));
    assertOk(mixed.labels[0].includes('8.11.2026'));
    const previewEmpty = describeBackupRestorePreview({
      exportedAt: '2026-11-09T02:52:00.000Z',
      appVersion: '500',
      counts: { flows: 4, productionEntries: 12, products: 8, productionRuns: 0 },
      runs: { total: 0, active: 0 },
    });
    assertOk(previewEmpty.includes('אין ריצות בגיבוי'));
    assertOk(previewEmpty.includes('4 תזרימים'));
    assertOk(previewEmpty.includes('12 רישומי ייצור'));
    const previewActive = describeBackupRestorePreview({
      counts: { flows: 1, productionEntries: 0, products: 0 },
      runs: { total: 2, active: 1, labels: ['עוגות · אצווה 12 · 8.11.2026'] },
    });
    assertOk(previewActive.includes('1 ריצות פתוחות'));
    assertOk(previewActive.includes('עוגות · אצווה 12 · 8.11.2026'));
    assertOk(previewActive.includes('כולל שהושלמו'));
  });

  test('משיכת סנכרון — דפדוף מעבר ל-1000 שורות', () => {
    assertEqual(PULL_PAGE_SIZE, 1000);
    const first = buildCollectionPullPath('rawMaterials');
    assertOk(first.includes('/sync_raw_materials?'));
    assertOk(first.includes('limit=1000'));
    assertOk(first.includes('offset=0'));
    assertOk(first.includes('order=updated_at.asc,id.asc'));
    const page2 = buildCollectionPullPath('rawMaterials', { offset: 1000, since: '2026-10-03T10:00:00.000Z' });
    assertOk(page2.includes('offset=1000'));
    assertOk(page2.includes('updated_at=gt.'));
    assertOk(!buildCollectionPullPath('suppliers', { offset: 0 }).includes('updated_at=gt.'));
  });

  test('משיכת סנכרון — דפדוף keyset לפי השורה האחרונה (לא offset)', () => {
    const path = buildCollectionPullPath('rawMaterials', {
      since: '2026-10-03T10:00:00.000Z',
      after: { updatedAt: '2026-10-03T10:05:00.123456+00:00', id: '0b9d7c1e-2a3b-4c5d-8e9f-0123456789ab' },
    });
    assertOk(!path.includes('offset='));
    const or = decodeURIComponent(path.split('&or=')[1].split('&')[0]);
    assertEqual(or, '(updated_at.gt."2026-10-03T10:05:00.123456+00:00",and(updated_at.eq."2026-10-03T10:05:00.123456+00:00",id.gt.0b9d7c1e-2a3b-4c5d-8e9f-0123456789ab))');
    // "+" בזמן חייב להיות מקודד, אחרת השרת קורא אותו כרווח
    assertOk(!path.split('&or=')[1].includes('+'));
    assertOk(path.includes('updated_at=gt.'));
  });

  test('משיכה מצטברת — חלון חפיפה, וסמן עתידי גורם למשיכה מלאה', () => {
    const now = Date.parse('2026-10-16T12:00:00.000Z');
    assertEqual(incrementalPullSince(null, now), null);
    assertEqual(
      incrementalPullSince('2026-10-16T11:59:00.000Z', now),
      new Date(Date.parse('2026-10-16T11:59:00.000Z') - PULL_OVERLAP_MS).toISOString(),
    );
    // נשמר כששעון המכשיר הקדים בשעה — לא לבקש "רק מה שאחרי העתיד"
    assertEqual(incrementalPullSince('2026-10-16T13:00:00.000Z', now), null);
    assertEqual(
      incrementalPullSince('2026-10-16T11:59:00.000Z', now, false),
      new Date(Date.parse('2026-10-16T11:59:00.000Z') - PULL_UNMEASURED_OVERLAP_MS).toISOString(),
    );
  });

  test('חותמת ענן — זמן העריכה המקומית, לא רגע הדחיפה', () => {
    assertEqual(toCloudUpdatedAt('2026-10-19T09:05:00.000Z', '2026-10-19T12:00:00.000Z'), '2026-10-19T09:05:00.000Z');
    const naive = '2026-10-19T12:30:00';
    assertEqual(toCloudUpdatedAt(naive, '2026-10-19T12:00:00.000Z'), new Date(2026, 9, 19, 12, 30, 0).toISOString());
    assertEqual(toCloudUpdatedAt('', '2026-10-19T12:00:00.000Z'), '2026-10-19T12:00:00.000Z');
    const staleLocal = {
      id: 'mat',
      payload: { name: 'אבקת פטייסיר', unitPrice: 17 },
      updated_at: '2026-10-19T08:00:00.000Z',
    };
    const newerRemote = {
      id: 'mat',
      payload: { name: 'אבקת פטייסיר', unitPrice: 17.1 },
      updated_at: '2026-10-19T09:10:00.000Z',
    };
    const kept = applyCloudFirstToCloudRow('rawMaterials', staleLocal, newerRemote);
    assertEqual(kept.send, true);
    assertEqual(kept.cloudRow.payload.unitPrice, 17.1);
    assertEqual(applyCloudFirstToCloudRow('productionEntries', {
      id: 'e1', payload: { quantity: 1 }, updated_at: '2026-10-19T08:00:00.000Z',
    }, {
      id: 'e1', payload: { quantity: 12 }, updated_at: '2026-10-19T09:10:00.000Z',
    }).send, false);
    const realEdit = {
      ...staleLocal,
      payload: { name: 'אבקת פטייסיר', unitPrice: 17.1 },
      updated_at: '2026-10-19T09:12:00.000Z',
    };
    const sent = applyCloudFirstToCloudRow('rawMaterials', realEdit, {
      ...newerRemote,
      payload: { name: 'אבקת פטייסיר', unitPrice: 17 },
      updated_at: '2026-10-19T08:00:00.000Z',
    });
    assertEqual(sent.send, true);
    assertEqual(sent.cloudRow.payload.unitPrice, 17.1);
  });

  test('סנכרון ידני — גם מחשב קורא דוחף שינויים חיים', () => {
    const reader = planManualLiveSync({ cloudFirst: true, cutoverDevice: false });
    assertEqual(reader.reader, true);
    assertEqual(reader.flushFirst, true);
    assertEqual(reader.pullFull, true);
    const phone = planManualLiveSync({ cloudFirst: true, cutoverDevice: true });
    assertEqual(phone.reader, false);
    assertEqual(phone.flushFirst, true);
    assertEqual(planProductionLabelPush({ cutoverDevice: true, labelVersion: 0 }).push, true);
    assertEqual(planProductionLabelPush({
      cutoverDevice: true, labelVersion: PRODUCTION_LABEL_VERSION,
    }).push, false);
    assertEqual(planProductionLabelPush({ cutoverDevice: false, labelVersion: 0 }).push, false);
  });

  test('גלילה לרענון — דחיפה ואז משיכה, בלי העלאת כל הדאטה', () => {
    const ok = planPullToRefresh({ online: true, supabaseConfigured: true });
    assertEqual(ok.run, true);
    assertEqual(ok.reseed, false);
    assertEqual(ok.flushFirst, true);
    assertEqual(ok.pullFull, true);
    const offline = planPullToRefresh({ online: false });
    assertEqual(offline.run, false);
    assertEqual(offline.reason, 'offline');
    assertEqual(offline.reseed, false);
    const restoring = planPullToRefresh({ restoreFrozen: true });
    assertEqual(restoring.run, false);
    assertEqual(restoring.reason, 'restore');
    const held = planPullToRefresh({ holdPulls: true });
    assertEqual(held.run, false);
    assertEqual(held.reason, 'hold');
    const busy = planPullToRefresh({ busy: true });
    assertEqual(busy.run, false);
    assertEqual(planPullToRefresh({ supabaseConfigured: false }).reason, 'no-supabase');
    assertEqual(formatManualLiveSyncToast({ pushed: 3, pulled: 11 }), 'סונכרן ✓ · נדחפו 3 · התקבלו 11');
  });

  test('גלילה לרענון — רק מלמעלה ומספיק משיכה', () => {
    const idle = planPullToRefreshGesture({ scrollTop: 0, nestedScrollTop: 0, tracking: false });
    assertEqual(idle.armed, true);
    assertEqual(idle.release, false);
    const midList = planPullToRefreshGesture({ scrollTop: 80, dy: 120, tracking: true });
    assertEqual(midList.armed, false);
    assertEqual(midList.release, false);
    const nested = planPullToRefreshGesture({ scrollTop: 0, nestedScrollTop: 40, dy: 120, tracking: true });
    assertEqual(nested.armed, false);
    const short = planPullToRefreshGesture({ scrollTop: 0, dy: 20, tracking: true });
    assertEqual(short.armed, true);
    assertEqual(short.release, false);
    const enough = planPullToRefreshGesture({
      scrollTop: 0, dy: PULL_TO_REFRESH_THRESHOLD_PX, tracking: true,
    });
    assertEqual(enough.release, true);
    assertEqual(enough.pullPx > 0, true);
    assertEqual(planPullToRefreshGesture({ scrollTop: 0, dy: 90, tracking: true, modalOpen: true }).armed, false);
    assertEqual(planPullToRefreshGesture({ scrollTop: 0, dy: 90, tracking: true, drawerOpen: true }).armed, false);
    assertEqual(planPullToRefreshGesture({ scrollTop: 0, dy: 90, tracking: true, inputFocused: true }).armed, false);
    assertEqual(pullToRefreshRubberPx(200) <= 112, true);
    const root = { id: 'root' };
    const inner = { parentElement: root, scrollHeight: 400, clientHeight: 100, scrollTop: 50 };
    const leaf = { parentElement: inner };
    assertEqual(nestedScrollTopBetween(leaf, root), 50);
    assertEqual(nestedScrollTopBetween({ parentElement: root, scrollTop: 0 }, root), 0);
    const touch = eventClientPoint({ touches: [{ clientX: 10, clientY: 40 }] });
    assertEqual(touch.y, 40);
    assertEqual(shouldIgnorePtrTarget({ closest: (sel) => sel.includes('.bottom-nav') }), true);
    assertEqual(shouldIgnorePtrTarget({ closest: (sel) => sel.includes('button') }), true);
    assertEqual(shouldIgnorePtrTarget({ closest: (sel) => sel.includes('.workspace-chip') }), true);
    assertEqual(shouldIgnorePtrTarget({ closest: () => null }), false);
    assertEqual(planPtrFingerMove({ dy: -40, atTop: true }).action, 'scroll');
    assertEqual(planPtrFingerMove({ dy: 4, atTop: true }).action, 'wait');
    assertEqual(planPtrFingerMove({ dy: PTR_PULL_START_PX, atTop: true }).action, 'pull');
    assertEqual(planPtrFingerMove({ dy: 80, atTop: false, pulling: false }).action, 'scroll');
    assertEqual(planPtrFingerMove({ dy: 20, dx: 40, atTop: true }).action, 'cancel');
  });

  test('מחסן — לחיצה על הכל לא קופצת לקטגוריה הראשונה', () => {
    assertEqual(CATALOG_ALL_CAT, 'all');
    assertOk(isCatalogAllCat(''));
    assertOk(isCatalogAllCat('all'));
    assertOk(!isCatalogAllCat('12'));
    assertEqual(resolveSupplierMatCat('', { tab: 'catalog', fallbackId: 7 }), 'all');
    assertEqual(resolveSupplierMatCat('all', { tab: 'catalog', fallbackId: 7 }), 'all');
    assertEqual(resolveSupplierMatCat('12', { tab: 'catalog', fallbackId: 7 }), '12');
    assertEqual(resolveSupplierMatCat('all', { tab: 'edit', fallbackId: 7 }), '7');
    assertEqual(resolveSupplierMatCat('', { tab: 'edit', fallbackId: 7 }), '7');
    assertEqual(resolveSupplierMatCat('12', { tab: 'edit', fallbackId: 7 }), '12');
    assertEqual(catalogFilterCatId('all'), null);
    assertEqual(catalogFilterCatId(''), null);
    assertEqual(catalogFilterCatId('12'), 12);
    assertEqual(catalogFilterCatId('all'), null);
  });

  test('הסנכרון מושהה — דגל תקוע משתחרר, לא נמשך מהענן', () => {
    assertEqual(isLocalOnlySetting('liveSync'), true);
    assertEqual(isLocalOnlySetting('deviceId'), true);
    assertEqual(isLocalOnlySetting('syncProbe'), false);
    assertEqual(planReleaseStaleHoldPulls({ holdPulls: false }).release, false);
    assertEqual(planReleaseStaleHoldPulls({ holdPulls: true, isLockHolder: true }).release, false);
    assertEqual(planReleaseStaleHoldPulls({ holdPulls: true, isLockHolder: true }).reason, 'restoring');
    const stale = planReleaseStaleHoldPulls({ holdPulls: true, isLockHolder: false });
    assertEqual(stale.release, true);
    assertEqual(stale.reason, 'stale');
    assertEqual(planPullToRefresh({ online: true, supabaseConfigured: true, holdPulls: false }).run, true);
  });

  test('ענן כמקור — רק מכשיר הגיבוי מעלה', () => {
    assertEqual(canUploadLocalDatabase({ cloudHasData: true, isCutoverDevice: true }), true);
    assertEqual(canUploadLocalDatabase({ cloudHasData: true, isCutoverDevice: false }), false);
    assertEqual(canUploadLocalDatabase({ cloudHasData: false, isCutoverDevice: false }), false);
    const blocked = planCloudFirstCutover({ confirmed: false, online: true, hasLocalData: true });
    assertEqual(blocked.ready, false);
    const ready = planCloudFirstCutover({ confirmed: true, online: true, hasLocalData: true });
    assertEqual(ready.ready, true);
    assertEqual(ready.blockers.length, 0);
    assertEqual(localDatabaseHasRecords({ products: 0, rawMaterials: 2 }), true);
    assertEqual(localDatabaseHasRecords({ products: 0, recipes: 0 }), false);
    const stopped = planCutoverSnapshot({ confirm: false, online: true, hasLocalData: true });
    assertEqual(stopped.action, 'stop');
    assertEqual(stopped.push, false);
    assertEqual(stopped.setFlags, false);
    const go = planCutoverSnapshot({ confirm: true, online: true, hasLocalData: true });
    assertEqual(go.action, 'push');
    assertEqual(go.push, true);
    const now = '2026-10-18T12:00:00.000Z';
    assertEqual(cutoverRowUpdatedAt('rawMaterials', null, now), now);
    assertEqual(cutoverRowUpdatedAt('productionEntries', null, now), null);
    assertEqual(cutoverRowUpdatedAt('productionEntries', '2026-10-01T00:00:00.000Z', now), '2026-10-01T00:00:00.000Z');
    assertEqual(CLOUD_CUTOVER_KEY, 'cloudCutover');
    assertEqual(cloudCutoverMarkerPresent(null), false);
    assertEqual(cloudCutoverMarkerPresent({ at: now }), true);
    assertEqual(planAdoptCloudFirst({ cutoverDevice: false, cloudFirst: false, markerPresent: true }).adopt, true);
    assertEqual(planAdoptCloudFirst({ cutoverDevice: true, cloudFirst: true, markerPresent: true }).adopt, false);
    assertEqual(planAdoptCloudFirst({ cutoverDevice: false, cloudFirst: false, markerPresent: false }).adopt, false);
    const join = planCloudJoin({ cloudFirst: true, cutoverDevice: false, joinPullDone: false });
    assertEqual(join.pullFull, true);
    assertEqual(join.dropQueue, true);
    assertEqual(planCloudJoin({ cloudFirst: true, cutoverDevice: true, joinPullDone: false }).pullFull, false);
    assertEqual(planCloudJoin({ cloudFirst: true, cutoverDevice: false, joinPullDone: true }).pullFull, false);
    assertEqual(planCloudJoin({ cloudFirst: false, cutoverDevice: false, joinPullDone: false }).pullFull, false);
    assertEqual(planReaderSync({ role: 'manager' }).reader, false);
    assertEqual(planReaderSync({ role: 'admin' }).reader, false);
    assertEqual(planReaderSync({}).reader, false);
    assertEqual(planReaderSync({ role: 'quality' }).reader, true);
    assertEqual(planReaderSync({ role: 'production' }).pullBeforePush, true);
    assertEqual(planReaderQueueSend({ reader: false, pullOk: false, collection: 'products', type: 'delete' }).send, true);
    assertEqual(planReaderQueueSend({ reader: true, pullOk: false, collection: 'productionEntries', type: 'upsert' }).reason, 'pull-first');
    assertEqual(planReaderQueueSend({ reader: true, pullOk: true, collection: 'products', type: 'upsert' }).reason, 'catalog-blocked');
    assertEqual(planReaderQueueSend({ reader: true, pullOk: true, collection: 'checklistTasks', type: 'delete' }).reason, 'no-delete');
    assertEqual(planReaderQueueSend({ reader: true, pullOk: true, collection: 'productionEntries', type: 'upsert' }).send, true);
    assertEqual(planReaderCloudWrite({
      collection: 'productionEntries', type: 'upsert', remoteExists: false,
    }).reason, 'new-record');
    assertEqual(planReaderCloudWrite({
      collection: 'productionEntries', type: 'upsert', remoteExists: true,
      remoteUpdatedAt: '2026-11-23T18:16:00.000Z', incomingUpdatedAt: '2026-10-19T05:36:00.000Z',
    }).reason, 'keep-cloud');
    assertEqual(planReaderCloudWrite({
      collection: 'productionEntries', type: 'upsert', remoteExists: true,
      remoteUpdatedAt: '2026-11-23T18:16:00.000Z', incomingUpdatedAt: '2026-11-28T10:00:00.000Z',
    }).reason, 'newer-edit');
    assertEqual(planReaderCloudWrite({
      collection: 'products', type: 'delete', remoteExists: true,
    }).send, false);
    assertEqual(formatReaderSyncStatus('pulling').includes('מושך'), true);
    assertEqual(formatReaderSyncStatus('failed').includes('לא נשלח'), true);
    assertEqual(planReaderBlockedDanger({ reader: true }).blocked, true);
    assertEqual(planReaderBlockedDanger({ reader: false }).blocked, false);
    assertEqual(CLOUD_RESTORE_PULL_VERSION, 5);
    assertEqual(cloudRestoreMarkerPresent(null), false);
    assertEqual(cloudRestoreMarkerPresent({ at: now }), true);
    assertEqual(planRestoreJoin({
      restorePullVersion: 0, neededVersion: 1, localDeviceId: 'iphone', restoreDeviceId: 'mac',
    }).join, true);
    assertEqual(planRestoreJoin({
      restorePullVersion: 0, neededVersion: 1, localDeviceId: 'iphone', restoreDeviceId: 'mac',
    }).dropQueue, true);
    assertEqual(planRestoreJoin({
      restorePullVersion: 0, neededVersion: 1, localDeviceId: 'mac', restoreDeviceId: 'mac',
    }).join, false);
    assertEqual(planRestoreJoin({
      restorePullVersion: 0, neededVersion: 1, localDeviceId: 'mac', restoreDeviceId: 'mac',
    }).stamp, true);
    assertEqual(planRestoreJoin({
      restorePullVersion: 1, neededVersion: 1,
      restoreMarkerAt: '2026-11-16T10:00:00.000Z', appliedRestoreAt: '',
      localDeviceId: 'iphone', restoreDeviceId: 'mac',
    }).join, true);
    assertEqual(planRestoreJoin({
      restorePullVersion: 1, neededVersion: 1,
      restoreMarkerAt: '2026-11-16T10:00:00.000Z', appliedRestoreAt: '2026-11-16T10:00:00.000Z',
      localDeviceId: 'iphone', restoreDeviceId: 'mac',
    }).join, false);
    assertEqual(planRestoreJoin({ restorePullVersion: 0, neededVersion: 1 }).join, true);
    assertEqual(planRestoreJoin({ restorePullVersion: 1, neededVersion: 1 }).join, false);
    assertEqual(planRestoreJoin({
      restorePullVersion: 1, neededVersion: 2,
      localDeviceId: 'iphone', restoreDeviceId: 'nov9-catalog-restore',
    }).join, true);
    assertEqual(planRestoreJoin({
      restorePullVersion: 2, neededVersion: 3,
      localDeviceId: 'iphone', restoreDeviceId: 'nov9-catalog-restore',
    }).join, true);
    assertEqual(planRestoreJoin({
      restorePullVersion: 3, neededVersion: 4,
      localDeviceId: 'iphone', restoreDeviceId: 'nov9-catalog-restore',
    }).join, true);
    assertEqual(PRODUCTION_HISTORY_COLLECTIONS.includes('productionEntries'), true);
    const history = planProductionHistoryUpload({ confirm: true, cutoverDevice: true, online: true });
    assertEqual(history.ready, true);
    assertEqual(planProductionHistoryUpload({ confirm: true, cutoverDevice: false, online: true }).ready, false);
    assertEqual(planProductionHistoryUpload({ confirm: false, cutoverDevice: true, online: true }).ready, false);
    const pull = planProductionHistoryPull({
      cloudFirst: true, cutoverDevice: false, markerAt: '2026-10-18T18:00:00.000Z', pulledAt: '', entries: 120,
    });
    assertEqual(pull.pullFull, true);
    assertEqual(planProductionHistoryPull({
      cloudFirst: true, cutoverDevice: true, markerAt: '2026-10-18T18:00:00.000Z', pulledAt: '', entries: 120,
    }).pullFull, false);
    assertEqual(planProductionHistoryPull({
      cloudFirst: true, cutoverDevice: false, markerAt: '2026-10-18T18:00:00.000Z', pulledAt: '2026-10-18T18:00:00.000Z', entries: 120,
    }).pullFull, false);
    assertEqual(planProductionHistoryPull({
      cloudFirst: true, cutoverDevice: false, markerAt: '', pulledAt: '', entries: 0,
    }).pullFull, true);
    assertEqual(planProductionHistoryPull({
      cloudFirst: true, cutoverDevice: false, markerAt: '2026-10-18T18:00:00.000Z', pulledAt: 'local-repair', entries: 120,
    }).pullFull, true);
    assertEqual(planProductionHistoryPull({
      cloudFirst: true, cutoverDevice: false, markerAt: '', pulledAt: 'local-repair', entries: 0,
    }).pullFull, false);
    assertEqual(PRODUCTION_PULL_VERSION >= 3, true);
    assertEqual(planProductionHistoryPull({
      cloudFirst: true,
      cutoverDevice: false,
      markerAt: '2026-10-18T18:00:00.000Z',
      pulledAt: '2026-10-18T18:00:00.000Z',
      entries: 647,
      pullVersion: 1,
      neededVersion: PRODUCTION_PULL_VERSION,
    }).pullFull, true);
    assertEqual(planProductionHistoryPull({
      cloudFirst: true,
      cutoverDevice: false,
      markerAt: '2026-10-18T18:00:00.000Z',
      pulledAt: '2026-10-18T18:00:00.000Z',
      entries: 647,
      pullVersion: PRODUCTION_PULL_VERSION,
      neededVersion: PRODUCTION_PULL_VERSION,
    }).pullFull, false);
    assertEqual(planProductionHistoryPull({
      cloudFirst: true,
      cutoverDevice: true,
      markerAt: '2026-10-18T18:00:00.000Z',
      pulledAt: '',
      entries: 647,
      pullVersion: 0,
      neededVersion: PRODUCTION_PULL_VERSION,
    }).pullFull, false);
    assertEqual(planDemoteForeignCutover({
      cutoverDevice: true, localDeviceId: 'mac', markerDeviceId: 'iphone',
    }).demote, true);
    assertEqual(planDemoteForeignCutover({
      cutoverDevice: true, localDeviceId: 'iphone', markerDeviceId: 'iphone',
    }).demote, false);
    assertEqual(planDemoteForeignCutover({
      cutoverDevice: false, localDeviceId: 'mac', markerDeviceId: 'iphone',
    }).demote, false);
    assertEqual(planDemoteForeignCutover({
      cutoverDevice: true, localDeviceId: 'mac', markerDeviceId: '',
    }).demote, false);
    assertEqual(planLiveSyncAlwaysOn(false).enabled, true);
    assertEqual(planLiveSyncAlwaysOn(false).restore, true);
    assertEqual(planLiveSyncAlwaysOn(true).restore, false);
    assertEqual(planLiveSyncAlwaysOn(undefined).restore, true);
    assertEqual(PRODUCTION_PULL_INTERVAL_MS, 5000);
    assertEqual(FULL_PULL_INTERVAL_MS, 45000);
    assertEqual(HIDDEN_PULL_INTERVAL_MS, 180000);
    assertEqual(PRODUCTION_PULL_INTERVAL_MS < FULL_PULL_INTERVAL_MS, true);
    assertEqual(planLiveSyncTick({
      now: 10000, lastFullPullAt: 0, hidden: false,
    }).pullProduction, true);
    assertEqual(planLiveSyncTick({
      now: 10000, lastFullPullAt: 0, hidden: false,
    }).pullCatalog, true);
    assertEqual(planLiveSyncTick({
      now: 20000, lastFullPullAt: 10000, hidden: false, fullInterval: 15000,
    }).pullCatalog, false);
    assertEqual(planLiveSyncTick({
      now: 20000, lastFullPullAt: 10000, hidden: false, fullInterval: 15000,
    }).pullProduction, true);
    assertEqual(planLiveSyncTick({
      now: 30000, lastFullPullAt: 10000, hidden: false, fullInterval: 15000,
    }).pullCatalog, true);
    assertEqual(planLiveSyncTick({
      now: 40000, lastFullPullAt: 10000, hidden: false,
    }).pullCatalog, false);
    assertEqual(planLiveSyncTick({
      now: 56000, lastFullPullAt: 10000, hidden: false,
    }).pullCatalog, true);
    assertEqual(planLiveSyncTick({
      now: 5000, lastFullPullAt: 0, hidden: true, lastHiddenPullAt: 4000, hiddenInterval: 120000,
    }).pullProduction, false);
    assertEqual(planLiveSyncTick({
      now: 130000, lastFullPullAt: 0, hidden: true, lastHiddenPullAt: 0, hiddenInterval: 120000,
    }).pullProduction, true);
    assertEqual(planLiveSyncTick({
      now: 5000, lastFullPullAt: 0, hidden: true, lastHiddenPullAt: 4000,
    }).pullProduction, false);
    assertEqual(planLiveSyncTick({
      now: 190000, lastFullPullAt: 0, hidden: true, lastHiddenPullAt: 0,
    }).pullProduction, true);
    assertEqual(planLiveSyncTick({
      now: 10000, lastFullPullAt: 0, hidden: false, holdPulls: true,
    }).pullProduction, false);
    assertEqual(planLiveSyncTick({
      now: 10000, lastFullPullAt: 0, hidden: false, holdPulls: true,
    }).pullCatalog, false);
    assertEqual(planLiveSyncTick({
      now: 10000, lastFullPullAt: 0, hidden: false, online: false,
    }).flush, false);
    assertEqual(planLiveSyncTick({
      now: 10000, lastFullPullAt: 0, hidden: false, online: false,
    }).pullProduction, false);
    assertEqual(planLiveSyncTick({
      now: 10000, lastFullPullAt: 0, hidden: false, online: false,
    }).pullCatalog, false);
    assertEqual(planRecentProductionRepush({ version: 0 }).push, true);
    assertEqual(planRecentProductionRepush({
      version: PRODUCTION_REPUSH_VERSION,
    }).push, false);
    const todayAt = new Date(2026, 9, 19, 16, 43, 0);
    const midnight = new Date(2026, 9, 19, 0, 0, 0, 0);
    assertEqual(
      Date.parse(recentProductionPullSince(todayAt)),
      midnight.getTime() - 3 * 60 * 60 * 1000,
    );
    assertEqual(recentProductionDateFloor(todayAt), '2026-10-18');
    assertEqual(localISODate(todayAt), '2026-10-19');
    assertEqual(shouldRepushRecentProductionRow({
      date: '2026-10-19', today: '2026-10-19', floor: '2026-10-18', hasSyncId: true,
    }), true);
    assertEqual(shouldRepushRecentProductionRow({
      date: '2026-10-18', today: '2026-10-19', floor: '2026-10-18', hasSyncId: true,
    }), false);
    assertEqual(shouldRepushRecentProductionRow({
      date: '2026-10-18', today: '2026-10-19', floor: '2026-10-18', hasSyncId: false,
    }), true);
    assertEqual(shouldRepushRecentProductionRow({
      date: '2026-10-02', today: '2026-10-19', floor: '2026-10-18', hasSyncId: false,
    }), false);
    assertEqual(
      cloudUpdatedAtForSentHistory('productionEntries', '2026-10-19T16:43:00.000Z', '2026-10-19T16:30:00.000Z'),
      '2026-10-19T16:43:00.000Z',
    );
    assertEqual(
      cloudUpdatedAtForSentHistory('processLogs', '2026-10-19T16:43:00.000Z', ''),
      '2026-10-19T16:43:00.000Z',
    );
    assertEqual(
      cloudUpdatedAtForSentHistory('products', '2026-10-19T16:43:00.000Z', '2026-10-19T09:00:00.000Z'),
      '2026-10-19T09:00:00.000Z',
    );
    assertEqual(planAppendOnlyPush({
      collection: 'productionEntries', cutoverDevice: false, remoteExists: true,
    }).send, true);
    assertEqual(planAppendOnlyPush({
      collection: 'productionEntries', cutoverDevice: false, remoteExists: true,
    }).reason, 'any-device');
    assertEqual(planAppendOnlyPush({
      collection: 'processLogs', cutoverDevice: false, remoteExists: true,
    }).send, true);
    assertEqual(planAppendOnlyPush({
      collection: 'productionEntries', cutoverDevice: false, remoteExists: false,
    }).send, true);
    assertEqual(planAppendOnlyPush({
      collection: 'productionEntries', cutoverDevice: true, remoteExists: true, replace: true,
    }).send, true);
    assertEqual(planAppendOnlyPush({
      collection: 'products', cutoverDevice: false, remoteExists: true,
    }).send, true);
    assertEqual(planAppendOnlyPush({
      collection: 'inventoryMovements', cutoverDevice: false, remoteExists: true,
    }).send, true);
    const products = [
      { id: 3, name: 'שטרודל גבינה', categoryName: 'שטרודל 30 סמ' },
      { id: 9, name: 'שטרודל תפוח', categoryName: 'שטרודל 30 סמ' },
      { id: 4, name: 'שטרודל גבינה', categoryName: 'שטרודל 40 סמ' },
    ];
    assertEqual(pickProductionProductId(products, {
      productId: 9, productName: 'שטרודל גבינה', categoryName: 'שטרודל 30 סמ',
    }), 3);
    assertEqual(pickProductionProductId(products, {
      productId: 'not-a-local-id', productName: 'שטרודל תפוח', categoryName: 'שטרודל 30 סמ',
    }), 9);
    assertEqual(pickProductionProductId(products, {
      productId: 3, productName: 'שטרודל גבינה', categoryName: 'שטרודל 30 סמ',
    }), 3);
    assertEqual(pickProductionProductId(products, {
      productId: 9, productName: 'שטרודל גבינה', categoryName: '',
    }), 9);
    assertEqual(pickProductionProductId(products, {
      productId: 'uuid', productName: 'שטרודל גבינה', categoryName: 'שטרודל 30 ס״מ',
    }), 3);
    const linked = entriesWithLocalProducts([
      { date: '2026-10-02', productId: 'uuid-apple', productName: 'שטרודל תפוח', categoryName: 'שטרודל 30 סמ', quantity: 449 },
      { date: '2026-10-02', productId: 3, productName: 'שטרודל גבינה', categoryName: 'שטרודל 30 סמ', quantity: 365 },
    ], products);
    assertEqual(linked[0].productId, 9);
    assertEqual(linked[1].productId, 3);
    const map = buildProductMap([
      { id: 3, name: 'שטרודל גבינה', categoryId: 1, unitPrice: 22, active: true },
      { id: 9, name: 'שטרודל תפוח', categoryId: 1, unitPrice: 22, active: true },
    ]);
    assertEqual(computeProductionTotals(linked, map).total, 814);
  });

  test('ענן כמקור — שדה ריק לא מוחק ספק, ומכשיר ישן לא דורס מנה', () => {
    const merged = mergeCatalogRecord(
      { name: 'קמח', supplierId: 11, packageWeightGrams: 25000 },
      { name: 'קמח', supplierId: null, packageWeightGrams: 25000 },
      { remoteUpdatedAt: '2026-10-18T10:00:00.000Z', incomingUpdatedAt: '2026-10-18T11:00:00.000Z' },
    );
    assertEqual(merged.supplierId, 11);

    const olderPortion = planCloudFirstWrite({
      online: true,
      collection: 'productionEntries',
      remoteExists: true,
      remoteUpdatedAt: '2026-10-18T12:00:00.000Z',
      incomingUpdatedAt: '2026-10-18T09:00:00.000Z',
    });
    assertEqual(olderPortion.action, 'keep-remote');

    const unstamped = planCloudFirstWrite({
      online: true,
      collection: 'productionEntries',
      remoteExists: true,
      remoteUpdatedAt: '2026-10-18T12:00:00.000Z',
      incomingUpdatedAt: null,
      remote: { quantity: 365, date: '2026-10-18' },
      incoming: { quantity: 475, date: '2026-10-18', productName: 'שטרודל גבינה' },
    });
    assertEqual(unstamped.action, 'merge');
    assertEqual(unstamped.row.quantity, 475);
    assertEqual(unstamped.row.productName, 'שטרודל גבינה');

    const offline = planCloudFirstWrite({ online: false, collection: 'rawMaterials' });
    assertEqual(offline.action, 'queue');
    assertEqual(isCloudFirstEnabled({}), false);
    assertEqual(isCloudFirstEnabled({ cloudFirst: true }), true);
  });

  test('ענן כמקור — שליחה לא מוחקת ספק מלא ולא דורסת מנה חדשה', () => {
    const local = {
      id: 'abc',
      payload: { name: 'קמח', supplierId: null },
      updated_at: '2026-10-18T11:00:00.000Z',
    };
    const remote = {
      id: 'abc',
      payload: { name: 'קמח', supplierId: 'sup-11' },
      updated_at: '2026-10-18T10:00:00.000Z',
    };
    const merged = applyCloudFirstToCloudRow('rawMaterials', local, remote);
    assertEqual(merged.send, true);
    assertEqual(merged.cloudRow.payload.supplierId, 'sup-11');

    const older = applyCloudFirstToCloudRow('productionEntries', {
      id: 'row',
      payload: { quantity: 1 },
      updated_at: '2026-10-18T09:00:00.000Z',
    }, {
      id: 'row',
      payload: { quantity: 4 },
      updated_at: '2026-10-18T12:00:00.000Z',
    });
    assertEqual(older.send, false);

    const fresh = applyCloudFirstToCloudRow('rawMaterials', local, null);
    assertEqual(fresh.send, true);
    assertEqual(fresh.cloudRow.payload.supplierId, null);
  });

  test('שעון שרת — היסט נמדד מכותרת Date ומתוקן בחותמות', () => {
    const local = Date.parse('2026-10-16T12:00:00.000Z');
    try {
      assertEqual(noteServerClock('Fri, 16 Oct 2026 12:00:01 GMT', local), 0); // רעש — מתעלמים
      assertEqual(noteServerClock('Fri, 16 Oct 2026 11:50:00 GMT', local), -600000);
      assertEqual(getServerClockOffsetMs(), -600000);
      const drift = Date.now() - 600000 - Date.parse(syncNowISO());
      assertOk(Math.abs(drift) < 1000);
      assertEqual(noteServerClock('לא תאריך', local), -600000); // כותרת פגומה לא משנה
    } finally {
      noteServerClock(new Date().toUTCString());
    }
    assertEqual(getServerClockOffsetMs(), 0);
  });

  test('תור סנכרון — רק הפעולה האחרונה לכל שורה נשלחת', () => {
    const items = [
      { id: 1, collection: 'products', localKey: '5', type: 'upsert' },
      { id: 2, collection: 'products', localKey: '6', type: 'upsert' },
      { id: 3, collection: 'products', localKey: '5', type: 'upsert' },
      { id: 4, collection: 'rawMaterials', localKey: '5', type: 'upsert' },
      { id: 5, collection: 'products', localKey: '6', type: 'delete' },
    ];
    const { latest, superseded } = collapseQueueItems(items);
    assertEqual(latest.map((i) => i.id).join(','), '3,4,5');
    assertEqual(superseded.map((i) => i.id).join(','), '1,2');
  });

  testAsync('קישור ספקים — עוצר כשסנכרון חי דלוק', async () => {
    const result = await applySupplierLinkRepair({
      db: { rawMaterials: { toArray: async () => [], update: async () => { throw new Error('לא אמור לכתוב'); } } },
      getLiveSyncSettings: async () => ({ enabled: true }),
    });
    assertEqual(result.ok, false);
    assertEqual(result.reason, 'live-sync-on');
    assertEqual(result.linked, 0);
  });

  test('חשבונית — מנרמל שם ומק״ט', () => {
    assertEqual(looseInvoiceName('  קמח־חיטה  "25"  '), 'קמח חיטה 25');
    assertEqual(normalizeSku('A-12_3'), 'a123');
  });

  test('חשבונית — כמות באריזה מתוך השם', () => {
    assertEqual(extractPackageKgFromName('קמח לחם 25 קג'), 25);
    assertEqual(extractPackageKgFromName('סוכר 12.5 ק"ג'), 12.5);
    assertEqual(extractPackageKgFromName('שמן'), null);
    assertEqual(extractPackageKgFromName('שוקולד מריר 500 גרם'), 0.5);
    assertEqual(extractPackageKgFromName('אגוזים 250 גר'), 0.25);
    assertEqual(extractPackageKgFromName('שמן סויה 18 ליטר'), 18, 'ליטר — לשמן');
    assertEqual(extractPackageKgFromName('קמח 25 קג 1 גרם'), 25, 'ק״ג קודם');
  });

  test('חשבונית — כמה קבצים: חשבוניות נפרדות או עמודים של אחת', async () => {
    const { buildInvoiceQueue } = await import('../js/screens/invoice-scan.js?v=820');
    const f = (n) => ({ name: n });
    assertEqual(buildInvoiceQueue([f('a'), f('b'), f('c')]).length, 3);
    assertEqual(buildInvoiceQueue([f('a'), f('b')], { separate: false }).length, 1);
    assertEqual(buildInvoiceQueue([f('a'), f('b')], { separate: false })[0].length, 2);
    assertEqual(buildInvoiceQueue([]).length, 0);
  });

  test('חשבונית — כמה נכנס למחסן', () => {
    assertEqual(JSON.stringify(invoiceLineReceiveQty({ name: 'קמח 25 ק״ג', unit: 'שק', quantity: 2 })), JSON.stringify({ qty: 50, unit: 'ק"ג' }));
    assertEqual(JSON.stringify(invoiceLineReceiveQty({ name: 'סוכר', unit: 'ק"ג', quantity: 12.5 })), JSON.stringify({ qty: 12.5, unit: 'ק"ג' }));
    assertEqual(invoiceLineReceiveQty({ name: 'תבנית', unit: 'יח', quantity: 30 }).qty, 30);
    assertEqual(invoiceLineReceiveQty({ name: 'קמח', quantity: '' }), null);
  });

  test('חשבונית — ק״ג או מספר אריזות: המחיר והסה״כ מכריעים (מגרסה 730)', () => {
    const q = (quantity, unit, packageWeightKg, unitPrice, lineTotal, priceBasis) => {
      const p = invoiceReceivePlan({ name: 'חומר', quantity, unit, packageWeightKg, unitPrice, lineTotal, priceBasis });
      return `${p.qty}${p.alt ? `/${p.alt.qty}` : ''}`;
    };
    const kg = 'ק"ג';
    // שורות מחשבוניות אמיתיות
    assertEqual(q(3, kg, 13, 225, 675, 'per_package'), '39', '3 דליים שנקראו «3 ק״ג»');
    assertEqual(q(110, kg, 22, 8.2, 902, 'per_kg'), '110');
    assertEqual(q(4, 'שק', 25, 387.5, 1550, 'per_package'), '100');
    assertEqual(q(6, 'קרטונים', 12, 7.3, 525.6, 'per_kg'), '72');
    assertEqual(q(96, 'יחידה', 5, 30.74, 2951.04, 'per_unit'), '480');
    // הכמות כבר בק״ג, אבל היחידה נקראה «שק»
    assertEqual(q(100, 'שק', 25, 4, 400, 'per_kg'), '100');
    // בלי מחיר, או סוג מחיר מפוקפק — ההצעה הרגילה, והשנייה בלחיצה
    assertEqual(q(36, kg, 2, 0, 0, 'per_kg'), '36/72');
    assertEqual(q(30, 'יחידה', 2, 15.5, 0, 'per_kg'), '60/30');
    assertEqual(q(102, kg, 17, 8, 816, 'per_package'), '102/1734');
    assertEqual(q(5, kg, 1, 0, 0, 'per_kg'), '5', 'אריזה של 1 ק״ג — אין הבדל');
  });

  test('מחסן — lot לפי תוקף קרוב קודם', async () => {
    const { compareLotsByExpiry, sanitizeExpiryDate } = await import('../js/inventory-db.js?v=820');
    const lots = [
      { id: 1, receivedAt: '2026-12-01', expiresAt: null },
      { id: 2, receivedAt: '2026-12-05', expiresAt: '2027-01-10' },
      { id: 3, receivedAt: '2026-12-09', expiresAt: '2026-12-20' },
    ].sort(compareLotsByExpiry);
    assertEqual(lots.map((l) => l.id).join(','), '3,2,1');
    assertEqual(sanitizeExpiryDate('2026-1-1'), null);
  });

  test('מדבקה — קריאה, שיוך לחומר וכמות', async () => {
    const ls = await import('../js/label-scan.js?v=820');
    const n = ls.normalizeLabelResult({ lot: ' L2634 ', expiresAt: '15/03/2027', barcode: '729-0001 234567', packageWeightKg: '25', confidence: 'x' });
    assertEqual(n.lot, 'L2634');
    assertEqual(n.expiresAt, '2027-03-15', 'תאריך ישראלי');
    assertEqual(n.barcode, '7290001234567');
    assertEqual(n.packageWeightKg, 25);
    assertEqual(n.confidence, 'low');
    assertEqual(ls.normalizeLabelResult({ expiresAt: '1.2.27' }).expiresAt, '2027-02-01');
    const mats = [
      { id: 1, name: 'קמח לבן', sku: 'F25', barcode: '7290001234567', packageWeightGrams: 25000 },
      { id: 2, name: 'סוכר לבן', sku: 'S25', skuVariants: [{ sku: 'S1', packageWeightGrams: 1000 }] },
      { id: 3, name: 'מלח', sku: '' },
    ];
    assertEqual(ls.matchLabelToMaterial({ barcode: '7290001234567' }, mats).material.id, 1);
    assertEqual(ls.matchLabelToMaterial({ barcode: '7290001234567' }, mats).reason, 'ברקוד זהה');
    assertEqual(ls.matchLabelToMaterial({ sku: 's-1' }, mats).material.id, 2, 'מק״ט נוסף');
    assertEqual(ls.matchLabelToMaterial({ productName: 'מלח' }, mats).material.id, 3);
    assertEqual(ls.matchLabelToMaterial({ productName: 'שוקולד' }, mats).material, null);
    assertEqual(ls.defaultLabelReceiveQty({}, mats[0]).qty, 25);
    assertEqual(ls.defaultLabelReceiveQty({ packageWeightKg: 10 }, mats[0]).qty, 10);
    assertEqual(ls.defaultLabelReceiveQty({}, mats[2]).qty, 1);
  });

  test('אלרגנים במדבקה — רק כשמאושרים', async () => {
    const K = await import('../js/kitchen-db.js?v=820');
    assertEqual(K.formatAllergenLabelLine(['soy', 'gluten', 'milk']), 'מכיל: גלוטן (חיטה), חלב, סויה');
    assertEqual(K.formatAllergenLabelLine([]), '');
    const manual = K.resolveLabelAllergens({ allergensMode: 'manual', allergens: ['eggs'] }, null);
    assertEqual(manual.ok, true);
    assertEqual(manual.line, 'מכיל: ביצים');
    const noRecipe = K.resolveLabelAllergens({ allergensMode: 'auto' }, { allergenIds: [], ingredientCount: 0, unreviewed: [] });
    assertEqual(noRecipe.ok, false);
    assertEqual(noRecipe.line, '');
    const open = K.resolveLabelAllergens({}, { allergenIds: ['gluten'], ingredientCount: 3, unreviewed: ['קמח'] });
    assertEqual(open.ok, false, 'חומר לא נבדק → בלי שורה');
    const good = K.resolveLabelAllergens({}, { allergenIds: ['gluten', 'tree_nuts'], ingredientCount: 3, unreviewed: [] });
    assertEqual(good.ok, true);
    assertEqual(good.line, 'מכיל: גלוטן (חיטה), אגוזים');
    const L = await import('../js/batch-label.js?v=820');
    const labels = L.buildBatchLabels({ batchNumber: '2634601', date: '2026-12-12', flowName: 'שטרודל' }, { products: [{ name: 'שטרודל אגוזים', allergens: 'מכיל: אגוזים' }] });
    assertEqual(labels[0].allergens, 'מכיל: אגוזים');
    assertOk(L.buildEzpx(labels[0]).includes('מכיל: אגוזים'));
  });

  test('סריקת מתכון — יחידות, שיוך לפי שם, כפילות וסה״כ', async () => {
    const S = await import('../js/recipe-scan.js?v=820');
    const api = await (await fetch('/api/parse-invoice.js')).text();
    assertOk(api.includes(S.recipeParsePrompt()), 'ההנחיה בשרת זהה ללקוח');
    const materials = [{ name: 'סוכר' }, { name: 'אבקת סוכר' }, { name: 'קמח לבן', synonyms: ['קמח 80%'] }, { name: 'קמח לבן' }, { name: 'קרטון סוכר', packagingKind: 'box' }];
    const line = (name, quantity, unit, extra = {}) => ({ name, quantity, unit, ...extra });
    const [d, empty] = S.normalizeRecipeScan({ recipes: [{
      title: ' בצק  שטרודל ', category: 'בצקים › מתוק', writtenTotalKg: 13, steps: ['1. ללוש', ' '], portionWeightGrams: 80,
      params: { mixMinutes: 8, doughTempC: 900 }, bake: { tempC: '180' },
      ingredients: [line('קמח 80%', '10', 'kg'), line('סוכר', '1,5', 'kg'), line('אבקת סוכר דקה', 500, 'g'), line('מים', 750, 'ml'), line('ביצים', 5, 'other', { unitText: 'יח׳' }), line('', 1, 'kg')],
    }, {}] }, { materials, categories: [{ id: 7, path: 'בצקים › מתוק' }] });
    assertEqual(empty, undefined);
    assertEqual(`${d.title}|${d.categoryId}|${d.portionKg}|${d.steps.join()}|${JSON.stringify(d.params)}|${d.bake.tempC}`, 'בצק שטרודל|7|0.08|ללוש|{"mixMinutes":8}|180');
    assertEqual(d.ingredients.map((l) => `${l.link || l.name}:${l.quantity}${l.unitKind}:${l.state}`).join('|'), 'קמח לבן:10kg:same|סוכר:1.5kg:same|אבקת סוכר דקה:500g:check|מים:0.75l:new|ביצים:5:new');
    assertOk(d.ingredients[2].suggest.includes('אבקת סוכר') && !d.ingredients[2].suggest.includes('קרטון סוכר'));
    const problems = S.scanProblems(d).join('|');
    assertOk(problems.includes('חומר אחד מחכה לשיוך') && problems.includes('ביצים'), 'יחידות לא נשמרות בטעות כק״ג');
    Object.assign(d.ingredients[2], { link: 'סוכר', state: 'hand' });
    Object.assign(d.ingredients[4], { quantity: 0.25, unitKind: 'kg' });
    assertEqual(S.scanProblems(d).length, 0);
    assertEqual(S.mergeScanLines(d.ingredients).map((l) => `${l.name}:${l.quantity}${l.unitKind}`).join('|'), 'קמח לבן:10kg|סוכר:2kg|מים:0.75l|ביצים:0.25kg', 'אותו חומר פעמיים — סכום');
    assertEqual(S.scanTotalMismatch(d), false);
    assertEqual(S.scanTotalMismatch({ ...d, writtenTotalKg: 14 }), true);
    d.ingredients.push({ name: 'מים', link: '', quantity: 1, unitKind: 'kg', state: 'new' });
    assertOk(S.scanProblems(d)[0].includes('פעם בליטר ופעם במשקל'));
    const ai = S.matchScanLine('sugar', S.scanMaterials(materials), 'סוכר');
    assertEqual(`${ai.state}|${ai.suggest[0]}|${ai.link}`, 'check|סוכר|', 'הצעה של ה-AI לא משויכת בלי אישור');
  });

  test('סריקת מפרט — אלרגנים מה-AI בעברית/אנגלית, אזהרת מק״ט, ושמירה רק של מפרט מאושר', async () => {
    const S = await import('../js/spec-scan.js?v=820');
    const K = await import('../js/kitchen-db.js?v=820');
    assertEqual(S.normalizeSpecAllergenList(['milk', 'Soya lecithin', 'שומשום']).join(','), 'milk,sesame,soy');
    assertEqual(S.normalizeSpecAllergenList(['goat cheese powder']).join(','), 'milk', 'goat ≠ oat');
    assertEqual(S.normalizeSpecAllergenList(['peanuts']).join(','), 'peanuts', 'peanuts ≠ tree nuts');
    assertEqual(S.normalizeSpecAllergenList('hazelnut, wheat flour').join(','), 'gluten,tree_nuts');
    const d = S.normalizeSpecResult({
      contains: ['milk'], mayContain: ['tree_nuts', 'milk'], sku: ' CH-1 ', specDate: '2026-03-01', confidence: 'high', kosher: ' בד״ץ ',
    }, { fileName: 'spec.pdf' });
    assertEqual(d.contains.join(','), 'milk');
    assertEqual(d.mayContain.join(','), 'tree_nuts', 'מכיל גובר על עלול להכיל');
    assertEqual(d.specSku, 'CH-1');
    assertEqual(d.kosher, 'בד״ץ');
    assertEqual(d.fileName, 'spec.pdf');
    assertEqual(S.specSkuMismatch('CH-1', 'ch 1'), false);
    assertEqual(S.specSkuMismatch('CH-1', 'CH-2'), true);
    assertEqual(S.specSkuMismatch('', 'CH-2'), false);
    assertOk(S.specParsePrompt().includes('mayContain'));
    assertEqual(K.sanitizeMaterialSpec(d), null, 'בלי אישור לא נשמר');
    const saved = K.sanitizeMaterialSpec({ ...d, confirmedAt: '2026-12-20T10:00:00Z' });
    assertEqual(saved.mayContain.join(','), 'tree_nuts');
    const rows = K.sanitizeSkuVariants([{ sku: 'A', unitPrice: 5, spec: { ...d, confirmedAt: '2026-12-20T10:00:00Z' } }, { sku: 'B', unitPrice: 6 }]);
    assertOk(rows[0].spec, 'מפרט נשמר על מק״ט נוסף');
    assertEqual('spec' in rows[1], false);
    const mat = { sku: 'P', unitPrice: 1, allergens: ['eggs'], mayContain: ['sesame'], skuVariants: rows };
    const partial = K.materialAllergensAfterSpec(mat);
    assertEqual(partial.complete, false);
    assertEqual(partial.allergens.join(','), 'milk,eggs', 'כשלא לכל המק״טים יש מפרט — לא מוחקים סימון קודם');
    assertEqual(partial.mayContain.join(','), 'tree_nuts,sesame');
    const full = K.materialAllergensAfterSpec({ ...mat, spec: saved, skuVariants: [rows[0]] });
    assertEqual(full.complete, true);
    assertEqual(full.allergens.join(','), 'milk', 'כשלכל המק״טים יש מפרט — רק מה שבמפרטים');
  });

  test('סריקת מפרטים — שיוך לפי מק״ט / ברקוד / שם, שדות נוספים ותרגום', async () => {
    const S = await import('../js/spec-scan.js?v=820');
    const K = await import('../js/kitchen-db.js?v=820');
    const mats = [
      { id: 1, name: 'קמח לבן', sku: 'A-10', barcode: '7290000000017' },
      { id: 2, name: 'שוקולד מריר', sku: 'CH-1', skuVariants: [{ sku: 'CH 2', unitPrice: 5 }] },
      { id: 3, name: 'שוקולד חלב', sku: 'A10' },
      { id: 4, name: 'קרטון', sku: 'BOX', packagingKind: 'carton' },
    ];
    const hit = (draft) => { const r = S.matchSpecTarget(draft, mats); return `${r.target?.material.id ?? '-'}|${r.target?.index ?? '-'}|${r.by}`; };
    assertEqual(hit({ specSku: 'ch-2' }), '2|0|sku', 'מק״ט נוסף');
    assertEqual(hit({ specSku: 'a10', productName: 'שוקולד חלב' }), '3|-1|check', 'אותו מק״ט בשני חומרים — לפי השם, עם אזהרה');
    assertEqual(hit({ barcode: '7290000000017' }), '1|-1|barcode');
    assertEqual(hit({ specSku: 'ZZ', productName: 'שוקולד מריר' }), '2|-1|name');
    assertEqual(hit({ specSku: 'BOX' }), '-|-|', 'אריזות לא נכנסות');
    assertEqual(hit({}), '-|-|');

    const raw = { language: 'en', productName: 'אבקת חלב', productNameOriginal: 'Milk powder', ingredients: 'חלב', ingredientsOriginal: 'Milk', nutrition: { energyKcal: '496', fat: 26.5, protein: 130, saltG: 1 }, diet: 'צמחוני' };
    const d = S.normalizeSpecResult(raw);
    assertEqual(d.ingredientsOriginal, 'Milk');
    assertEqual(S.normalizeSpecResult({ ...raw, language: 'he' }).ingredientsOriginal, '', 'בעברית אין מקור נפרד');
    assertEqual(JSON.stringify(d.nutrition), '{"energyKcal":496,"fat":26.5,"sodiumMg":400}', 'מעל 100 ג׳ נזרק, מלח → נתרן');
    const saved = K.sanitizeMaterialSpec({ ...d, confirmedAt: '2026-12-23T10:00:00Z' });
    assertEqual(saved.diet, 'צמחוני');
    assertEqual(saved.nutrition.fat, 26.5);
    assertEqual('gmo' in saved, false, 'שדה ריק לא נשמר');
  });

  test('סדר הקטלוג — מוצרים, קטגוריות, תזרימים ומתכונים לפי הסדר שנקבע', async () => {
    const C = await import('../js/catalog-order.js?v=820');
    const layout = {
      groups: [{ id: 1, name: 'מאפים', categories: [{ id: 10 }] }, { id: 2, name: 'עוגות', categories: [{ id: 20 }] }],
      allCategories: [
        { id: 10, name: 'שטרודל', products: [{ id: 101, name: 'שטרודל תפוח 30' }, { id: 102, name: 'שטרודל תפוח ללס 30' }, { id: 103, name: 'שטרודל אגוזים' }] },
        { id: 20, name: 'בחושות', products: [{ id: 201, name: 'מאפינס' }] },
      ],
      categoryByAnyId: new Map([['10', { id: 10 }], ['11', { id: 10 }], ['20', { id: 20 }]]),
      groupByAnyId: new Map([['1', { id: 1 }], ['2', { id: 2 }]]),
    };
    const order = C.buildCatalogOrder(layout, [{ id: 999, name: 'שטרודל תפוח ללס 30', categoryId: 10 }, { id: 555, name: 'ישן', categoryId: 20, sortOrder: 3 }]);
    const prev = C.getCatalogOrder();
    C.setCatalogOrderForTests(order, C.buildRecipeOrder(
      [{ id: 1, sortOrder: 2 }, { id: 2, sortOrder: 1 }],
      [{ id: 5, groupId: 1, sortOrder: 1 }, { id: 6, groupId: 2, sortOrder: 1 }],
      [{ id: 50, categoryId: 5, sortOrder: 1, name: 'א' }, { id: 60, categoryId: 6, sortOrder: 2, name: 'ב' }, { id: 61, categoryId: 6, sortOrder: 1, name: 'ג' }],
    ));
    try {
      const prods = [{ id: 201, name: 'מאפינס' }, { id: 103, name: 'שטרודל אגוזים' }, { id: 102, name: 'שטרודל תפוח ללס 30' }, { id: 101, name: 'שטרודל תפוח 30' }];
      assertEqual(C.sortByCatalog(prods.slice()).map((p) => p.id).join(','), '101,102,103,201');
      // כפילות עם מזהה אחר — לפי השם; מוצר שלא בפריסה — אחרי מוצרי הפריסה
      assertOk(C.compareProductsByCatalog({ id: 999 }, { id: 103, name: 'שטרודל אגוזים' }) < 0);
      assertOk(C.compareProductsByCatalog({ id: 201 }, { id: 555 }) < 0);
      // לא מוכר בכלל → א״ב
      assertOk(C.compareProductsByCatalog({ id: 7, name: 'א' }, { id: 8, name: 'ב' }) < 0);
      assertOk(C.compareCategoriesByCatalog({ id: 20, name: 'בחושות' }, { id: 11, name: 'שטרודל' }) > 0);
      assertOk(C.compareCategoriesByCatalog({ name: 'שטרודל' }, { name: 'בחושות' }) < 0, 'לפי שם כשאין מזהה');
      const flows = [
        { id: 3, name: 'א תזרים מאפינס', categoryId: 20 },
        { id: 2, name: 'ת שטרודל', categoryId: 10, sortOrder: 2 },
        { id: 1, name: 'ב שטרודל', categoryId: 11, sortOrder: 1 },
        { id: 4, name: 'כל המאפים', categoryGroupId: 1 },
      ];
      assertEqual(flows.slice().sort((a, b) => C.compareFlowsByCatalog(a, b)).map((f) => f.id).join(','), '1,2,4,3', 'תזרים של כל הקבוצה — אחרי הקטגוריות שלה');
      assertEqual(C.flowCatalogRank({ targetLabel: 'בחושות' }), 1);
      const recipes = [{ id: 50, name: 'א' }, { id: 60, name: 'ב' }, { id: 61, name: 'ג' }];
      assertEqual(recipes.sort((a, b) => C.compareRecipesByCatalog(a, b)).map((r) => r.id).join(','), '61,60,50');
    } finally {
      C.setCatalogOrderForTests(prev);
    }
  });

  test('תזרימים — הזזה למעלה/למטה בתוך אותה קטגוריה', async () => {
    const { db, moveFlowOrder, getFlowsForCategory } = await import('../js/db.js?v=820');
    const catId = await db.categories.add({ name: 'קטגוריית בדיקת סדר', sortOrder: 999 });
    const ids = [];
    for (const [i, name] of ['תזרים א', 'תזרים ב', 'תזרים ג'].entries()) ids.push(await db.flows.add({ name, categoryId: catId, sortOrder: i + 1 }));
    try {
      assertEqual(await moveFlowOrder(ids[2], -1), true);
      assertEqual((await getFlowsForCategory(catId)).map((f) => f.name).join(','), 'תזרים א,תזרים ג,תזרים ב');
      assertEqual(await moveFlowOrder(ids[0], -1), false, 'הראשון לא זז למעלה');
      await moveFlowOrder(ids[0], 1);
      assertEqual((await getFlowsForCategory(catId)).map((f) => f.name).join(','), 'תזרים ג,תזרים א,תזרים ב');
    } finally {
      await db.flows.bulkDelete(ids);
      await db.categories.delete(catId);
    }
  });

  test('שמירה: מסכים לא חוזרים למיין מוצרים/תזרימים/מתכונים לפי א״ב', async () => {
    const files = ['js/screens/process.js', 'js/screens/reports.js', 'js/calc.js', 'js/screens/process-flow-workspace.js',
      'js/screens/products.js', 'js/screens/recipes.js', 'js/recipes-portions.js', 'js/screens/recipe-kitchen.js', 'js/db.js'];
    const bad = [
      /\(a\.product\?\.name \|\| ''\)\.localeCompare/,
      /flows\.sort\(\(a, b\) => String\(a\.name \|\| ''\)\.localeCompare/,
      /a\.recipe\.name\.localeCompare/,
      /\(a\.meta\?\.name \|\| ''\)\.localeCompare/,
      /forecasts\.sort\(\(a, b\) => a\.flowName\.localeCompare/,
      /rows\.sort\(\(a, b\) => a\.name\.localeCompare\(b\.name, 'he'\) \|\| a\.productId - b\.productId\)/,
    ];
    for (const f of files) {
      const src = await (await fetch(`../${f}?t=${Date.now()}`)).text();
      for (const re of bad) assertOk(!re.test(src), `${f}: מיון לפי א״ב (${re})`);
    }
  });

  test('מתכונים — מצב מטבח, הקפצה, איבוד באפייה ודף ליקוט', async () => {
    const K = await import('../js/kitchen-db.js?v=820');
    const ings = [{ name: 'קמח', quantity: 10, unit: 'ק"ג' }, { name: 'קמח מלא', quantity: 2000, unit: 'גרם' }, { name: 'מים', quantity: 7, unit: 'ליטר' }];
    assertEqual(K.scaleFactorFromFlour(ings, '18'), 1.5);
    assertEqual(K.scaleFactorFromFlour(ings, ''), null);
    assertEqual(K.scaleFactorFromFlour([{ name: 'סוכר', quantity: 1, unit: 'ק"ג' }], 5), null);
    assertEqual(K.weightAfterBakeKg(10, 12), 8.8);
    assertEqual(K.weightAfterBakeKg(10, 0), null);
    assertEqual(K.sanitizeProcessParams({ bakeLossPct: '12' }).bakeLossPct, 12);
    assertEqual(K.formatProcessParams({ bakeLossPct: 12 })[0].value, '12%');
    const recs = K.pickListRecords({ 5: 2, 6: 0, 7: 1.5, 99: 3 }, [{ id: 5, name: 'א' }, { id: 6, name: 'ב' }, { id: 7, name: 'ג' }]);
    assertEqual(recs.map((r) => `${r.sourceRecipeId}:${r.count}`).join(','), '5:2,7:1.5');

    const { formatScaledQty } = await import('../js/screens/recipe-kitchen.js?v=820');
    assertEqual(JSON.stringify(formatScaledQty(600, 'גרם', 2)), JSON.stringify({ qty: '1.2', unit: 'ק"ג' }));
    assertEqual(formatScaledQty(3, 'ק"ג', 1.5).qty, '4.5');
    assertEqual(formatScaledQty(350, 'גרם', 1).unit, 'גרם');
  });

  test('מתכונים — שלבי הכנה, פרמטרים ומחשבון מים', async () => {
    const K = await import('../js/kitchen-db.js?v=820');
    assertEqual(K.sanitizePrepSteps(['1. ללוש 8 דק׳', '  ', '2) לנוח']).join('|'), 'ללוש 8 דק׳|לנוח');
    assertEqual(K.sanitizePrepSteps('א\nב\n\nג').length, 3);
    assertEqual(K.sanitizePrepSteps(['', ' ']), null);
    const p = K.sanitizeProcessParams({ mixMinutes: '8', doughTempC: '26,5', proofHumidity: 150, restMinutes: '', junk: 3 });
    assertEqual(JSON.stringify(p), JSON.stringify({ mixMinutes: 8, doughTempC: 26.5 }));
    assertEqual(K.sanitizeProcessParams({ mixMinutes: '' }), null);
    const chips = K.formatProcessParams({ mixMinutes: 8, proofMinutes: 90, proofTempC: 32 });
    assertEqual(chips.map((c) => c.value).join(','), '8 דק׳,1.5 שע׳,32°');
    assertEqual(K.computeWaterTemp({ doughTempC: 26, flourC: 24, roomC: 25, frictionC: 12 }), 17);
    assertEqual(K.computeWaterTemp({ doughTempC: 26, flourC: 24, roomC: 25, frictionC: 12, prefermentC: 20 }), 23);
    assertEqual(K.computeWaterTemp({ doughTempC: '', flourC: 24, roomC: 25 }), null);
    const ice = K.computeIceSplit({ totalWaterKg: 10, waterC: 2, tapC: 22 });
    assertEqual(ice.iceKg, 1.96);
    assertEqual(ice.waterKg, 8.04);
    assertEqual(K.computeIceSplit({ totalWaterKg: 10, waterC: 25, tapC: 22 }), null);
    assertEqual(K.recipeWaterKg([{ name: 'מים', quantity: 3, unit: 'ליטר' }, { name: 'קרח', quantity: 500, unit: 'גרם' }, { name: 'קמח', quantity: 5, unit: 'ק"ג' }]), 3.5);

    const { db } = await import('../js/db.js?v=820');
    const id = await db.recipes.add({ name: 'בדיקת שלבים', categoryId: 1 });
    try {
      await K.updateRecipe(id, { prepSteps: ['ללוש', ''], processParams: { mixMinutes: 6, proofTempC: 'x' } });
      const r = await K.getRecipe(id);
      assertEqual(r.prepSteps.join('|'), 'ללוש');
      assertEqual(JSON.stringify(r.processParams), '{"mixMinutes":6}');
    } finally {
      await db.recipes.delete(id);
    }

    const B = await import('../js/recipe-book-a4.js?v=820');
    const html = B.renderRecipePageHTML({ number: 1, name: 'בצק', matrix: B.buildVersionMatrix([]), params: chips, steps: ['ללוש', 'לנוח'] });
    assertOk(html.includes('שלבי הכנה') && html.includes('<li><span class="rb-check"></span>לנוח</li>'));
    assertOk(html.includes('1.5 שע׳'));
  });

  test('מיקסר — זמן איטי וזמן מהיר: מתכון ↔ תזרים', async () => {
    const M = await import('../js/process-materials-math.js?v=820');
    const K = await import('../js/kitchen-db.js?v=820');
    assertEqual(JSON.stringify(K.sanitizeProcessParams({ mixSlowMinutes: '4', mixFastMinutes: 6 })), '{"mixSlowMinutes":4,"mixFastMinutes":6}');
    assertOk(K.formatProcessParams({ mixSlowMinutes: 4 }).some((c) => c.label === 'מיקסר איטי' && c.value === '4 דק׳'));
    const steps = M.buildStepsFromRecipePrep({ prepSteps: ['ללוש במיקסר', 'מנוחה'], processParams: { mixSlowMinutes: 4, mixFastMinutes: 6 } });
    assertEqual(`${steps[0].slowMinutes}/${steps[0].fastMinutes}`, '4/6');
    assertEqual(steps[1].slowMinutes, null);
    assertEqual(M.formatStepParams(steps[0]), '🐢 איטי 4 דק׳ · ⚡ מהיר 6 דק׳');
    const back = M.buildRecipePrepFromSteps([{ name: 'לישה', processType: 'mix', slowMinutes: 3, fastMinutes: 8 }, { name: 'לקרר', processType: 'plain', slowMinutes: 2 }]);
    assertEqual(`${back.params.mixSlowMinutes}/${back.params.mixFastMinutes}`, '3/8');
    assertEqual(back.prepSteps.join('|'), 'לישה|לקרר (איטי 2 דק׳)');

    const { db } = await import('../js/db.js?v=820');
    const P = await import('../js/process-materials.js?v=820');
    const fid = await P.createProcessFlow({ name: 'בדיקת מיקסר מהירויות' });
    try {
      const sid = await P.addProcessStep(fid, { name: 'לישה', processType: 'mix' });
      await P.updateProcessStep(sid, { slowMinutes: '5', fastMinutes: '7', minutes: '' });
      let step = await db.flowSteps.get(sid);
      assertEqual(`${step.slowMinutes}/${step.fastMinutes}/${step.minutes}`, '5/7/null');
      await P.updateProcessStep(sid, { name: 'לישה ארוכה' });
      step = await db.flowSteps.get(sid);
      assertEqual(`${step.slowMinutes}/${step.fastMinutes}`, '5/7', 'שמירת שם לא מוחקת זמנים');
      const runId = await P.startProcessRun({ flowId: fid });
      const runStep = (await db.runStepStates.where('runId').equals(runId).toArray())[0];
      assertEqual(`${runStep.slowMinutes}/${runStep.fastMinutes}`, '5/7', 'הזמנים עוברים לאצווה');
      await db.runStepStates.where('runId').equals(runId).delete();
      await db.productionRuns.delete(runId);
    } finally {
      await db.flowSteps.where('flowId').equals(fid).delete();
      await db.flows.delete(fid);
    }
  });

  test('עדכון גרסה מחכה לסוף ההקלדה', async () => {
    const Q = await import('../js/update-quiet.js?v=820');
    const t0 = Date.now();
    const box = document.createElement('div');
    box.innerHTML = '<input type="text" id="q-text"><input type="search" id="q-search">';
    document.body.append(box);
    const overlay = document.createElement('div');
    const later = t0 + Q.QUIET_AFTER_MS + 1;
    try {
      Q.markFieldsSaved();
      Q.noteTouch(t0);
      assertEqual(Q.canUpdateNow(t0 + 5000), false, 'נגיעה לפני רגע');
      assertEqual(Q.canUpdateNow(later), true, 'דקה בלי נגיעה');
      Q.noteTyping(box.querySelector('#q-search'));
      assertEqual(Q.canUpdateNow(later), true, 'חיפוש לא מעכב');
      Q.noteTyping(box.querySelector('#q-text'));
      assertEqual(Q.canUpdateNow(later), false, 'הקלדה שלא נשמרה');
      assertEqual(Q.canUpdateNow(t0 + Q.ABANDONED_AFTER_MS), true, 'ננטש חצי שעה');
      Q.markFieldsSaved(box);
      assertEqual(Q.canUpdateNow(later), true, 'נשמר לבד');
      Q.noteTyping(box.querySelector('#q-text'));
      box.remove();
      assertEqual(Q.canUpdateNow(later), true, 'המסך נסגר');
      if (!document.getElementById('modal-overlay')) {
        overlay.id = 'modal-overlay';
        document.body.append(overlay);
        assertEqual(Q.canUpdateNow(later), false, 'חלון פתוח');
        overlay.className = 'hidden';
        assertEqual(Q.canUpdateNow(later), true, 'חלון נסגר');
      }
    } finally {
      box.remove();
      overlay.remove();
      Q.noteTouch(0);
    }
  });

  test('תזרים חומר — מכונה בשלב: הגדרות, אצווה, שינוי שם ודרך הכנה', async () => {
    const { db } = await import('../js/db.js?v=820');
    const K = await import('../js/kitchen-db.js?v=820');
    const P = await import('../js/process-materials.js?v=820');
    const M = await import('../js/process-materials-math.js?v=820');
    const { renderProcessWorkspaceHTML, setOpenProcessEdit } = await import('../js/screens/process-flow-workspace.js?v=820');
    const mid = await K.addProductionMachine({ name: 'מיקסר בדיקה' });
    const fid = await P.createProcessFlow({ name: 'בצק עם מכונה' });
    let runId = null;
    const fails = async (work, text) => {
      let msg = '';
      try { await work(); } catch (err) { msg = err.message; }
      assertOk(msg.includes(text), `${text} / ${msg}`);
    };
    try {
      const slow = await K.addProductionMachineField(mid, { name: 'לאט', measureKind: 'time', unit: 'min' });
      await K.addProductionMachineField(mid, { name: 'מהר', measureKind: 'time', unit: 'min' });
      const bowl = await K.addProductionMachineField(mid, { name: 'קערה', measureKind: 'text' });
      await fails(() => K.addProductionMachine({ name: 'מיקסר בדיקה' }), 'כבר יש מכונה');
      await fails(() => K.addProductionMachineField(mid, { name: 'לאט' }), 'כבר יש למכונה');

      const sid = await P.addProcessStep(fid, { name: 'לישה', processType: 'mix' });
      await P.updateProcessStep(sid, { machineName: 'מיקסר בדיקה' });
      await P.updateProcessStep(sid, { machineValues: { לאט: '4' } });
      await P.updateProcessStep(sid, { machineValues: { מהר: '11', קערה: 'גדולה' } });
      const text = async () => M.formatStepMachine(await db.flowSteps.get(sid));
      assertEqual(await text(), 'מיקסר בדיקה: לאט 4 דק׳ · מהר 11 דק׳ · קערה גדולה', 'שמירת הגדרה אחת לא מוחקת את האחרות');
      await P.updateProcessStep(sid, { name: 'לישה ארוכה', tempC: 24 });
      assertOk((await text()).includes('לאט 4'), 'שמירת שם לא מוחקת מכונה');
      await fails(() => P.updateProcessStep(sid, { machineValues: { לאט: 'אבג' } }), 'ערך לא תקין');
      await fails(() => P.updateProcessStep(sid, { machineName: 'לא קיימת' }), 'לא נמצאה');

      const prep = M.buildRecipePrepFromSteps([await db.flowSteps.get(sid)]).prepSteps[0];
      assertEqual(prep, 'לישה ארוכה (מיקסר בדיקה: לאט 4 דק׳ · מהר 11 דק׳ · קערה גדולה)', 'מופיע בדרך ההכנה');
      setOpenProcessEdit(fid);
      const html = await renderProcessWorkspaceHTML('build');
      setOpenProcessEdit('');
      assertOk(html.includes('pm-supplier-catalog'), 'חיפוש חומר מהספק במסך העריכה');
      assertOk(!(await renderProcessWorkspaceHTML('build')).includes('pm-step-machine'), 'ברשימה אין טופס עריכה');
      assertOk(html.includes('pm-step-machine') && html.includes('data-field="לאט"') && !html.includes('שמור שלב') && !html.includes('pm-save"'));

      runId = await P.startProcessRun({ flowId: fid });
      await K.updateProductionMachine(mid, { name: 'מיקסר חדש' });
      await K.updateProductionMachineField(slow, { name: 'איטי' });
      await K.deleteProductionMachineField(bowl);
      assertEqual(await text(), 'מיקסר חדש: איטי 4 דק׳ · מהר 11 דק׳', 'שינוי ברשימת המכונות מגיע לשלב');
      const runStep = (await db.runStepStates.where('runId').equals(runId).toArray())[0];
      assertEqual(M.formatStepMachine(runStep), 'מיקסר בדיקה: לאט 4 דק׳ · מהר 11 דק׳ · קערה גדולה', 'אצווה שהתחילה שומרת את מה שהיה');

      await K.deleteProductionMachine(mid);
      await P.updateProcessStep(sid, { machineName: 'מיקסר חדש', minutes: 3 });
      assertEqual(await text(), 'מיקסר חדש: איטי 4 דק׳ · מהר 11 דק׳', 'מכונה שנמחקה — השלב לא מאבד את הרשום');
      await P.updateProcessStep(sid, { machineName: '' });
      assertEqual(await text(), '');
    } finally {
      if (runId) {
        await db.runStepStates.where('runId').equals(runId).delete();
        await db.productionRuns.delete(runId);
      }
      await K.deleteProductionMachine(mid);
      await db.flowSteps.where('flowId').equals(fid).delete();
      await db.flows.delete(fid);
    }
  });

  test('תזרים חומר — תוקף בהקפאה: חישוב, «🧊 הקפאתי» וביטול', async () => {
    const M = await import('../js/process-materials-math.js?v=820');
    assertEqual(M.frozenExpiry('2026-12-16', 30), '2027-01-15');
    assertEqual(M.frozenExpiry('2026-12-16', 2, '2026-12-20'), '2026-12-20', 'הקפאה לא מקצרת תוקף');
    assertEqual(M.frozenExpiry('2026-12-16', 0), null);
    const { db } = await import('../js/db.js?v=820');
    const P = await import('../js/process-materials.js?v=820');
    const fid = await P.createProcessFlow({ name: 'בדיקת בצק קפוא', shelfLifeDays: 7, frozenShelfLifeDays: 30 });
    let runId = null;
    try {
      let flow = await db.flows.get(fid);
      assertEqual(`${flow.shelfLifeDays}/${flow.frozenShelfLifeDays}`, '7/30');
      await P.updateProcessFlow(fid, { frozenShelfLifeDays: '45' });
      flow = await db.flows.get(fid);
      assertEqual(flow.frozenShelfLifeDays, 45);
      await P.addProcessStep(fid, { name: 'לישה', processType: 'mix' });
      runId = await P.startProcessRun({ flowId: fid });
      let run = await db.productionRuns.get(runId);
      const fresh = run.expiresAt;
      assertEqual(fresh, M.addDaysToISO(run.date, 7), 'תוקף רגיל מהתזרים');
      const to = await P.freezeProcessBatch(runId, { date: run.date });
      run = await db.productionRuns.get(runId);
      assertEqual(run.expiresAt, M.addDaysToISO(run.date, 45));
      assertEqual(to, run.expiresAt);
      assertEqual(run.frozenAt, run.date);
      let threw = false;
      try { await P.freezeProcessBatch(runId); } catch { threw = true; }
      assertOk(threw, 'אי אפשר להקפיא פעמיים');
      await P.unfreezeProcessBatch(runId);
      run = await db.productionRuns.get(runId);
      assertEqual(run.expiresAt, fresh, 'ביטול מחזיר את התוקף הקודם');
      assertEqual(run.frozenAt, null);
    } finally {
      if (runId) {
        await db.runStepStates.where('runId').equals(runId).delete();
        await db.productionRuns.delete(runId);
      }
      await db.flowSteps.where('flowId').equals(fid).delete();
      await db.flows.delete(fid);
    }
  });

  test('תזרים חומר — טבלת מספרי מנה צפופה ושמירה אחת לכולם', async () => {
    const UI = await import('../js/screens/process-materials-ui.js?v=820');
    const materials = [
      { id: 'm1', name: 'קמח', kind: 'raw', quantity: 10, unit: 'ק״ג' },
      { id: 'm2', name: 'שמן', kind: 'raw', quantity: 2, unit: 'ליטר' },
      { id: 'p1', name: 'מילוי', kind: 'process' },
    ];
    const run = { materialLots: [{ materialId: 'm1', lots: [{ code: 'L-1', kg: 20 }] }] };
    const html = UI.materialLotsTableHTML(run, materials, 2);
    assertEqual((html.match(/class="pm-material-lots pm-lots-tr/g) || []).length, 2, 'שורה לכל חומר גלם, בלי משיכות');
    assertOk(html.includes('חסרים 1/2') && html.includes('20 ק״ג') && html.includes('L-1'));
    assertEqual((html.match(/placeholder="הכול"/g) || []).length, 2, 'ק״ג ריק = הכול');
    assertOk(!UI.materialLotsTableHTML({}, [{ id: 'x', name: 'תפוחים', kind: 'supplier' }]).includes('הכול'), 'בלי כמות במתכון — צריך לרשום');
    assertOk(html.includes('id="pm-save-all-lots"') && !html.includes('pm-save-lots'), 'כפתור שמירה אחד');
    const flow = { shelfLifeDays: 7, frozenShelfLifeDays: 30 };
    const line = UI.processExpiryLineHTML({ date: '2026-12-16', expiresAt: '2026-12-23' }, flow, '2026-12-16');
    assertOk(line.includes('7 ימים מהתזרים') && line.includes('🧊 הקפאתי') && line.includes('type="date"'));
    const frozen = UI.processExpiryLineHTML({ date: '2026-12-16', expiresAt: '2027-01-15', frozenAt: '2026-12-16' }, flow, '2026-12-16');
    assertOk(frozen.includes('קפוא מ') && frozen.includes('בטל הקפאה') && !frozen.includes('🧊 הקפאתי'));
    const none = UI.processExpiryLineHTML({ date: '2026-12-16', expiresAt: null }, {}, '2026-12-16');
    assertOk(none.includes('בלי תוקף') && none.includes('ב«בנייה»') && !none.includes('הקפאתי'));

    const { db } = await import('../js/db.js?v=820');
    const P = await import('../js/process-materials.js?v=820');
    const fid = await P.createProcessFlow({ name: 'בדיקת שמירת מנות' });
    let runId = null;
    try {
      await P.addProcessStep(fid, { name: 'לישה', processType: 'mix' });
      runId = await P.startProcessRun({ flowId: fid });
      await P.saveMaterialLots(runId, 'm9', [{ code: 'KEEP', kg: 1 }]);
      await P.saveAllMaterialLots(runId, [
        { materialId: 'm1', lots: [{ code: 'A-1', kg: '3' }, { code: ' ', kg: '' }] },
        { materialId: 'm2', lots: [{ code: '', kg: '' }] },
      ]);
      const saved = (await db.productionRuns.get(runId)).materialLots;
      const by = Object.fromEntries(saved.map((g) => [g.materialId, g.lots.map((l) => `${l.code}:${l.kg}`).join(',')]));
      assertEqual(by.m1, 'A-1:3');
      assertEqual(by.m2, '');
      assertEqual(by.m9, 'KEEP:1', 'חומר שלא בטבלה לא נמחק');
    } finally {
      if (runId) {
        await db.runStepStates.where('runId').equals(runId).delete();
        await db.productionRuns.delete(runId);
      }
      await db.flowSteps.where('flowId').equals(fid).delete();
      await db.flows.delete(fid);
    }
  });

  test('תובנות — למה השתנה: הסיבות מסתכמות בדיוק להפרש (מגרסה 790)', async () => {
    const I = await import('../js/insights.js?v=820');
    const { summarizePeriod } = await import('../js/report-overview.js?v=820');
    const P = (id, unitPrice, rawMaterialsCost, more = {}) => ({ id, name: `מ${id}`, unitPrice, rawMaterialsCost, priceUnit: 'unit', ...more });
    const rowsOf = (products, list) => summarizePeriod(
      list.map(([productId, quantity, isWaste]) => ({ date: '2031-01-05', productId, quantity, isWaste: !!isWaste })),
      new Map(products.map((p) => [p.id, p])),
    ).rows;
    const base = [P(1, 10, 4), P(2, 20, 15), P(3, 9, 0)];
    const was = rowsOf(base, [[1, 100], [2, 50], [3, 40]]); // נשאר 600 + 250 = 850
    const eff = (x) => Object.fromEntries(x.effects.map((e) => [e.key, e.amount]));
    const adds = (x) => assertOk(Math.abs(x.effects.reduce((t, e) => t + e.amount, 0) - x.total) <= 2, JSON.stringify(x));

    // הכול פי 2 = רק כמות. מוצר בלי עלות לא נכנס
    let x = I.explainChange(rowsOf(base, [[1, 200], [2, 100], [3, 900]]), was);
    assertEqual(`${x.base}|${x.current}|${x.total}|${x.pct}|${JSON.stringify(eff(x))}`, '850|1700|850|100|{"quantity":850}');
    // אותו שווי, מוצרים אחרים = רק סוג המוצרים
    x = I.explainChange(rowsOf(base, [[1, 0.0001], [2, 100]]), was);
    assertEqual(JSON.stringify(eff(x)), '{"mix":-350}');
    // מחיר ועלות, בנפרד, עם שם המוצר
    x = I.explainChange(rowsOf([P(1, 12, 5), P(2, 20, 15)], [[1, 100], [2, 50]]), was);
    assertEqual(JSON.stringify(eff(x)), '{"price":200,"cost":-100}');
    assertEqual(x.effects[0].top, 'מ1');
    // פחת בלבד: העלות של מה שנזרק
    x = I.explainChange(rowsOf(base, [[1, 100], [2, 50], [1, 10, true]]), was);
    assertEqual(JSON.stringify(eff(x)), '{"waste":-40}');
    // הכול ביחד, מוצר חדש ומוצר שהופסק, והבסיס הוא ממוצע של 2 שבועות עם פחת
    x = I.explainChange(rowsOf([P(1, 11, 5), P(4, 30, 11)], [[1, 70], [4, 33], [1, 6, true]]), [...was, ...rowsOf(base, [[1, 60], [1, 5, true]])], 2);
    adds(x);
    assertEqual(x.base, Math.round((850 + 360 - 20) / 2));
    assertOk(x.products.some((p) => p.name === 'מ2' && p.qty === 0) && x.products.some((p) => p.name === 'מ4' && p.usual === 0));
    assertOk(I.whyText(x).startsWith('נשאר ') && I.whyText(x).includes('בעיקר: '));
    assertEqual(I.explainChange(was, []), null);
    assertEqual(I.explainChange(was, rowsOf(base, [[3, 5]])), null, 'בסיס רק ממוצר בלי עלות');
    assertEqual(I.whyText(I.explainChange(was, was)), '', 'בלי שינוי, בלי משפט');
  });

  test('תובנות — מפת מוצרים, מה אם, ימים בלי רישום ואמינות (מגרסה 790)', async () => {
    const I = await import('../js/insights.js?v=820');
    const UI = await import('../js/screens/insights-ui.js?v=820');
    const row = (productId, value, profit, more = {}) => ({ productId, name: `מוצר ${productId}`, value, profit, qty: value / 10, complete: true, status: 'ok', product: { priceUnit: 'unit' }, ...more });
    const rows = [row(1, 1000, 700), row(2, 1000, 300), row(3, 100, 80), row(4, 100, 20), row(5, 900, 890, { status: 'suspect' }), row(6, 500, 0, { complete: false })];
    const map = I.productMapGroups(rows);
    assertEqual(I.MAP_GROUPS.map((g) => map.groups[g.key].map((p) => p.productId)).join('|'), '1|2|3|4');
    assertEqual(`${map.avgPct}|${map.skipped}`, '50|2');
    assertEqual(I.productMapGroups(rows.slice(0, 3)), null);

    const items = I.whatIfItems({
      materials: [{ id: 1, name: 'חמאה', unitPrice: 400, packageWeightGrams: 10000 }, { id: 2, name: 'לא נצרך', unitPrice: 5 }],
      usage: new Map([[1, 50]]), rows,
    });
    assertEqual(`${items.materials.length}|${items.products.length}`, '1|5');
    assertEqual(JSON.stringify(I.whatIfMaterial(items.materials[0], 10)), JSON.stringify({ monthly: 2000, effect: -200, newPrice: 44 }));
    assertEqual(JSON.stringify(I.whatIfProduct(items.products.find((p) => p.id === 2), 1)), JSON.stringify({ effect: 100, pctBefore: 30, pctAfter: 36 }));
    assertOk(UI.whatIfAnswer(items, 'm:1', 1, 10).includes('−\u2060₪200'));
    assertOk(UI.whatIfAnswer(items, 'm:1', -1, 10).includes('+\u2060₪200'));
    assertOk(UI.whatIfAnswer(items, 'p:2', -1, 50).includes('אי אפשר'));
    assertOk(UI.whatIfAnswer(items, 'p:2', 1, '').includes('בלי שינוי'));

    // 2026-12-20 = ראשון. שישי ושבת לא נספרים, והיום עוד לא נגמר
    assertEqual(I.daysWithoutEntries([{ date: '2026-12-20' }], '2026-12-18', '2026-12-24', '2026-12-23').join(), '2026-12-21,2026-12-22');
    const rel = I.reliabilityRows({
      missingDays: ['2026-12-21'], suspicious: [],
      gaps: { stations: [{ tasks: [{ id: 'product-price', title: 'x', missing: [{ label: 'בורקס', go: { to: 'product', id: 7 } }] }, { id: 'finance-tb', title: 'מאזן בוחן · נובמבר', missing: [] }, { id: 'employees', missing: [{}] }] }] },
    });
    assertEqual(rel.map((r) => `${r.title}:${r.ok}`).join('|'), 'רישום ייצור:false|מחיר ללקוח:false|מחירי חומרים לא הגיוניים:true|מאזן בוחן · נובמבר:true');
    assertEqual(rel[1].go.id, 7);
  });

  test('עוזר AI — סכומים לא יוצאים, ומספר זר פוסל את התשובה (מגרסה 791)', async () => {
    const A = await import('../js/ai-insights.js?v=820');
    const { explainChange } = await import('../js/insights.js?v=820');
    const throws = (fn, part) => { let msg = ''; try { fn(); } catch (e) { msg = e.message; } assertOk(msg.includes(part), `ציפינו ל«${part}», קיבלנו «${msg}»`); };
    const report = {
      title: 'דוח שבועי', label: '3.1 עד 9.1.2031', vs: 'ממוצע 7 שבועות', value: 30384, marginPct: 70.5, cost: 1, profit: 2, units: 1170,
      delta: { value: -4, profit: -6 }, why: 'נשאר פחות ב-₪1,300. בעיקר: כמות הייצור \u2066−\u2060₪1,100\u2069.',
      changes: [{ name: 'שטרודל 30', diff: -900, text: 'לא יוצר (במקום 1,207 יח׳ בממוצע)' }, { name: 'רוגלך', diff: 80, text: '14.5 ק״ג במקום 3 ק״ג בממוצע' }],
      materials: [{ name: 'מחית', text: '₪12.6 ← ₪17.31', pct: 37.4, impact: 565 }], decisions: ['מחית התייקר ב-37.4%, כ-₪565 לחודש.'], notes: ['למוצרים בשווי ₪\u200e-1,760 חסרה עלות'],
      top: [{ name: 'קראנץ' }], checks: [{ text: 'סוד פנימי' }], real: { payroll: 777 },
    };
    const sheet = A.reportFacts(report);
    const sent = sheet.lines.join('\n');
    ['₪', '30,384', '1,300', '1,100', '1,207', '14.5', '565', '1,760', '12.6', 'סוד', '777'].forEach((x) => assertOk(!sent.includes(x), `נשלח בטעות: ${x}`));
    assertOk(!sheet.values.some((v) => v.startsWith('-')), 'המקף של «ב-» לא נדבק לסכום');
    assertOk(sent.includes('שטרודל 30') && sent.includes('4% פחות') && sent.includes('37.4%'), sent);
    const token = `[[${sheet.values.indexOf('₪30,384') + 1}]]`;
    assertEqual(A.fillAnswer(`יוצר בשווי ${token}, 4% פחות. שטרודל 30 לא יוצר.`, sheet), 'יוצר בשווי ₪30,384, 4% פחות. שטרודל 30 לא יוצר.');
    throws(() => A.fillAnswer('ירידה של 12%', sheet), 'נפסלה');
    throws(() => A.fillAnswer('ירידה של 30%', sheet), 'נפסלה'); // 30 מופיע רק בשם המוצר
    throws(() => A.fillAnswer('יוצר ב-₪4', sheet), 'נפסלה');
    throws(() => A.fillAnswer('יוצר ב-[[99]]', sheet), 'נפסלה');
    throws(() => A.fillAnswer('  ', sheet), 'לא החזיר');
    assertEqual(A.readReasons({ reasons: [{ reason: 'אולי 4% פחות', check: '' }] }, sheet).length, 1);
    throws(() => A.readReasons({}, sheet), 'לא מצא');

    const row = (id, qty, value, cost) => ({ productId: id, name: `מוצר ${id}`, product: {}, complete: true, qty, wasteQty: 0, value, cost });
    const facts = A.changeFacts(explainChange([row(1, 851, 8510, 3000), row(2, 77, 770, 100)], [row(1, 2495, 24950, 9000)]), { label: 'ינואר 2031', prevLabel: 'דצמבר 2030', missingDays: 2, rises: [{ name: 'חמאה', changePct: 10 }] }).lines.join('\n');
    assertOk(!/851|2,?495|8,?510|24,?950|₪/.test(facts) && facts.includes('66% פחות') && facts.includes('תקופה: 2'), facts);
  });

  test('עוזר AI — שאלות: רק חישובים מהרשימה, והתשובה מחושבת כאן (מגרסה 791)', async () => {
    const A = await import('../js/ai-insights.js?v=820');
    const lists = { today: '2031-01-20', products: ['שטרודל', 'עוגה'], categories: ['מאפים'], materials: ['חמאה'] };
    const ask = (x) => A.checkSpec({ calc: 'total', metric: 'all', subjectKind: 'all', subject: '', from: '2031-01-01', to: '2031-01-31', ...x }, lists);
    assertEqual(ask({}).to, '2031-01-20', 'לא אחרי היום');
    assertEqual(ask({ calc: 'none' }), null);
    assertEqual(ask({ calc: 'delete' }), null);
    assertEqual(ask({ subjectKind: 'product', subject: 'לא קיים' }), null);
    assertEqual(ask({ from: '2031-02-31' }), null);
    assertEqual(ask({ from: '2031-01-25' }), null, 'תקופה עתידית');
    assertEqual(ask({ metric: 'constructor' }).metric, 'all');
    const why = ask({ calc: 'why', from: '2031-01-08', to: '2031-01-14' });
    assertEqual(`${why.compareFrom}|${why.compareTo}`, '2031-01-01|2031-01-07');

    const products = [{ id: 1, name: 'שטרודל', categoryName: 'מאפים', unitPrice: 20, rawMaterialsCost: 5, priceUnit: 'unit' }, { id: 2, name: 'עוגה', categoryName: 'עוגות', unitPrice: 50, rawMaterialsCost: 40, priceUnit: 'kg' }];
    const e = (date, productId, quantity) => ({ date, productId, quantity });
    const ctx = {
      productMap: new Map(products.map((p) => [p.id, p])), entries: [e('2031-01-02', 1, 100), e('2031-01-03', 2, 4), e('2030-12-05', 1, 50)],
      materials: [{ id: 9, name: 'חמאה', unitPrice: 400, packageWeightGrams: 10000 }], history: [], usage: new Map([[9, 12]]),
    };
    let a = A.answerSpec(ask({ compareFrom: '2030-12-01', compareTo: '2030-12-31' }), ctx);
    assertEqual(a.lines.slice(0, 2).join('|'), 'כמות: 100 יח׳ + 4 ק״ג, לעומת 50 יח׳|שווי ייצור: ₪2,200, לעומת ₪1,000 (120% יותר)');
    a = A.answerSpec(ask({ metric: 'qty', subjectKind: 'product', subject: 'עוגה' }), ctx);
    assertEqual(a.lines.join(), 'כמות: 4 ק״ג');
    assertOk(a.title.includes('עוגה') && a.title.includes('1.1.31 עד 20.1.31'), 'רואים מה חושב');
    a = A.answerSpec(ask({ calc: 'bottom', metric: 'margin' }), ctx);
    assertEqual(a.lines[0], '1. עוגה: 20%');
    a = A.answerSpec(ask({ from: '2030-06-01', to: '2030-06-30' }), ctx);
    assertOk(a.lines[0].includes('אין רישום') && a.note.includes('לא נרשם'));
    a = A.answerSpec(ask({ calc: 'material', subject: 'חמאה' }), ctx);
    assertEqual(a.lines[0], 'המחיר היום: ₪40 לק״ג');
    A.readyQuestions('2031-01-20').forEach((q) => {
      assertEqual(JSON.stringify(A.checkSpec(q.spec, lists)), JSON.stringify(Object.fromEntries(['calc', 'metric', 'subjectKind', 'subject', 'from', 'to', 'compareFrom', 'compareTo'].map((k) => [k, q.spec[k]]))), q.label);
      assertOk(A.answerSpec(q.spec, ctx).lines.length > 0);
    });
  });

  test('עוזר AI — השרת: מנהל פעיל בלבד, בלי סכומים, ומתג כיבוי (מגרסה 791)', async () => {
    const realFetch = window.fetch;
    const hadProcess = window.process;
    window.process = { env: { GEMINI_API_KEY: 'k' } };
    const { db } = await import('../js/db.js?v=820');
    const A = await import('../js/ai-insights.js?v=820');
    let profile = { status: 'active', role: 'manager' };
    let google = 0;
    try {
      const { default: handler, buildInput } = await import('/api/insights-ai.js');
      assertEqual(buildInput({ mode: 'summary', facts: ['שווי ₪5'] }), null, 'סכום לא עובר');
      assertEqual(buildInput({ mode: 'other', facts: ['א'] }), null);
      assertEqual(buildInput({ mode: 'question', question: 'כמה', entries: [1], today: '2031-01-01' }).includes('entries'), false, 'רק שדות מותרים');
      window.fetch = async (url, opt = {}) => {
        const u = String(url);
        const ok = (x) => new Response(JSON.stringify(x), { status: 200 });
        if (u.includes('/auth/v1/user')) return ok({ id: 'u1' });
        if (u.includes('/rest/v1/profiles')) return ok([profile]);
        if (u.includes('generativelanguage')) {
          google += 1;
          assertOk(!u.includes('key=') && opt.headers['x-goog-api-key'] === 'k', 'המפתח לא בכתובת');
          return google === 1 ? new Response('{}', { status: 503 }) : ok({ candidates: [{ content: { parts: [{ text: '```json\n{"text":"טוב"}\n```' }] } }] });
        }
        return realFetch(url, opt); // בדיקות אחרות רצות במקביל
      };
      const call = async (more = {}) => {
        const res = { setHeader() {}, end(b) { this.body = JSON.parse(b); } };
        await handler({ method: 'POST', headers: { authorization: 'Bearer t' }, body: { mode: 'summary', facts: ['א'] }, ...more }, res);
        return res;
      };
      const good = await call();
      assertEqual(`${good.statusCode}|${good.body.result?.text}|${google}`, '200|טוב|2', 'עמוס → הדגם הבא');
      assertEqual((await call({ headers: {} })).statusCode, 401);
      assertEqual((await call({ body: { mode: 'status' } })).body.result.ready, true);
      window.process.env = {};
      assertEqual((await call({ body: { mode: 'status' } })).body.result.ready, false, 'אין מפתח');
      assertEqual((await call()).statusCode, 501);
      window.process.env = { GEMINI_API_KEY: 'k' };
      assertEqual((await call({ method: 'GET' })).statusCode, 405);
      profile = { status: 'active', role: 'production' };
      assertEqual((await call()).statusCode, 401, 'עובד');
      profile = { status: 'pending', role: 'manager' };
      assertEqual((await call()).statusCode, 401, 'לא פעיל');
      profile = { status: 'active', role: 'manager' };
      let last;
      for (let i = 0; i < 45; i += 1) last = await call();
      assertEqual(last.statusCode, 429, 'מגבלה יומית');

      // בלי מפתח בשרת הכפתורים לא מוצגים; כשהמפתח נוסף הם מופיעים, פעם אחת
      const wasReady = localStorage.getItem('yitzur-ai-ready');
      let ready = false;
      let changed = 0;
      window.fetch = async (url, opt) => (String(url).includes('insights-ai') ? new Response(JSON.stringify({ result: { ready } })) : realFetch(url, opt));
      await A.refreshAiReady();
      assertEqual(A.aiReady(), false);
      ready = true;
      await A.refreshAiReady(() => { changed += 1; });
      await A.refreshAiReady(() => { changed += 1; });
      assertOk(A.aiReady() && changed === 1);
      if (wasReady == null) localStorage.removeItem('yitzur-ai-ready'); else localStorage.setItem('yitzur-ai-ready', wasReady);

      // מתג כבוי: שום פנייה לא יוצאת
      let out = 0;
      window.fetch = async (url, opt) => { if (!String(url).includes('insights-ai')) return realFetch(url, opt); out += 1; throw new TypeError('x'); };
      await A.setAiFeature('summary', false);
      let msg = '';
      try { await A.askAi('summary', { facts: ['א'] }); } catch (err) { msg = err.message; }
      assertOk(msg.includes('כבויה') && out === 0, msg);
      await A.setAiFeature('summary', true);
      assertEqual((await A.loadAiOff()).size, 0);
    } finally {
      window.fetch = realFetch;
      if (hadProcess === undefined) delete window.process; else window.process = hadProcess;
      await db.settings.delete(A.AI_SETTING);
    }
  });

  test('הצע תוכנית — לפי הקצב והכמות הרגילה של כל מוצר (מגרסה 793)', async () => {
    const W = await import('../js/week-fill.js?v=820');
    const today = '2031-03-06'; // חמישי
    const products = [1, 2, 3, 4, 5, 6].map((id) => ({ id, name: `מוצר ${id}`, active: id !== 5 }));
    const e = (date, productId, quantity, more) => ({ date, productId, quantity, ...more });
    const entries = [
      // כל שבוע, ראשון ושלישי. בשבוע הנוכחי רשום רק חלק
      ...['2031-02-09', '2031-02-16', '2031-02-23'].flatMap((d) => [e(d, 1, 60), e(d.replace(/..$/, (x) => String(Number(x) + 2).padStart(2, '0')), 1, 40)]),
      e('2031-03-02', 1, 7),
      // כל שבועיים, לאחרונה לפני שבועיים
      e('2031-02-10', 2, 500), e('2031-02-24', 2, 700),
      // כל שבועיים, יוצר השבוע: עוד לא הגיע הזמן
      e('2031-02-18', 3, 90), e('2031-03-04', 3, 90),
      e('2031-02-12', 4, 50), e('2031-02-12', 5, 50), e('2031-02-19', 5, 50),
      e('2031-02-20', 6, 9, { isWaste: true }), e('2030-11-01', 6, 9),
    ];
    const got = W.suggestWeek({ entries, products, targetWeek: '2031-03-09', today });
    assertEqual(got.map((r) => `${r.productId}:${r.qty}:${r.due ? 1 : 0}:${r.every}`).join(' '), '1:100:1:1 2:600:1:2 3:90:0:2 4:50:0:null');
    assertEqual(JSON.stringify(W.splitQty(got[0].qty, got[0].days)).includes('"day":2'), true);
    assertEqual(got[1].last, '2031-02-24');
    assertEqual(W.suggestWeek({ entries, products, targetWeek: '2031-03-09', today, skip: new Set([1, 2]) }).length, 2);
    assertEqual(W.suggestWeek({ entries: [], products, targetWeek: '2031-03-09', today }).length, 0);

    for (const q of [1, 7, 100, 2104]) {
      const parts = W.splitQty(q, [{ day: 0, share: 1 }, { day: 2, share: 1 }, { day: 4, share: 1 }]);
      assertEqual(parts.reduce((t, x) => t + x.qty, 0), q, 'הסכום נשמר');
      assertOk(parts.every((x) => Number.isInteger(x.qty) && x.qty > 0));
    }
    assertEqual(W.splitQty('', [{ day: 0, share: 1 }]).length, 0);
    assertEqual(W.fillTargetWeek('2031-03-02', today), '2031-03-09', 'אמצע שבוע: לשבוע הבא');
    assertEqual(W.fillTargetWeek('2031-03-02', '2031-03-02'), '2031-03-02');
    assertEqual(W.fillTargetWeek('2031-03-16', today), '2031-03-16');
  });

  test('הצע תוכנית — נשמר ליומיות, בלי כפילות, וביטול מסיר רק את ההצעה (מגרסה 793)', async () => {
    const { db } = await import('../js/db.js?v=820');
    const W = await import('../js/week-fill.js?v=820');
    const { getPlannedProduction } = await import('../js/kitchen-db.js?v=820');
    const week = '2093-03-01';
    const ids = await db.products.bulkAdd(['א793', 'ב793'].map((name) => ({ name, active: true, unitPrice: 1, priceUnit: 'unit' })), { allKeys: true });
    const own = await db.managerPlanItems.add({ planType: 'daily', anchorDate: week, dayOffset: 0, itemKind: 'product', productId: ids[1], label: 'ב793', quantity: 5, done: false, sortOrder: 3 });
    const picks = [{ productId: ids[0], qty: 101, days: [{ day: 0, share: 1 }, { day: 3, share: 1 }] }, { productId: ids[1], qty: 50, days: [{ day: 1, share: 1 }] }];
    try {
      const both = await Promise.all([W.saveWeekFill(week, picks), W.saveWeekFill(week, picks)]);
      assertEqual(both.sort().join(), '0,1', 'פעמיים ביחד: נוסף פעם אחת, ומה שכבר בתוכנית לא נוגעים בו');
      let plan = await getPlannedProduction(week, '2093-03-07');
      assertEqual(`${plan.products.get(ids[0])}|${plan.products.get(ids[1])}`, '101|5');
      const rows = (await db.managerPlanItems.toArray()).filter((i) => i.productId === ids[0]);
      assertEqual(rows.map((r) => r.anchorDate).sort().join(), '2093-03-01,2093-03-04');
      await db.managerPlanItems.update(rows.find((r) => r.anchorDate === '2093-03-04').id, { done: true });
      assertEqual(await W.undoWeekFill(week), 1);
      plan = await getPlannedProduction(week, '2093-03-07');
      assertOk(plan.products.has(ids[0]) && await db.managerPlanItems.get(own), 'מה שבוצע ומה שנרשם ביד נשאר');
    } finally {
      await db.managerPlanItems.filter((i) => ids.includes(i.productId)).delete();
      await db.managerPlans.filter((x) => String(x.anchorDate).startsWith('2093-03')).delete();
      await db.products.bulkDelete(ids);
    }
  });

  test('סיבת פחת — נשמרת, מתנקה כשזה לא פחת, ומופיעה בדוח (מגרסה 793)', async () => {
    const D = await import('../js/db.js?v=820');
    const X = await import('../js/exec-report.js?v=820');
    const pid = await D.db.products.add({ name: 'פחת793', active: true, unitPrice: 1, priceUnit: 'unit' });
    const add = (more) => D.addProductionEntry({ date: '2093-04-01', productId: pid, quantity: 3, ...more });
    const ids = [];
    try {
      ids.push(await add({ isWaste: true, wasteReason: 'נשבר' }), await add({ isWaste: true, wasteReason: '<b>' }), await add({ wasteReason: 'נשרף' }));
      const get = async (i) => (await D.db.productionEntries.get(ids[i])).wasteReason;
      assertEqual(`${await get(0)}|${await get(1)}|${await get(2)}`, 'נשבר|undefined|undefined');
      await D.updateProductionEntry(ids[0], { isWaste: true, wasteReason: 'משקל' });
      assertEqual(await get(0), 'משקל');
      await D.updateProductionEntry(ids[0], { isWaste: false, wasteReason: 'משקל' });
      assertEqual(await get(0), '');
      await D.updateProductionEntry(ids[2], { quantity: 4, isWaste: false, wasteReason: '' });
      assertEqual(await get(2), undefined);
    } finally {
      await D.db.productionEntries.bulkDelete(ids);
      await D.db.products.delete(pid);
    }
    const w = (wasteReason, quantity) => ({ isWaste: true, wasteReason, quantity });
    assertEqual(X.wasteReasonsText([w('נשבר', 2), w('נשרף', 5), w('נשבר', 1), w('', 9), { quantity: 4 }]), ' (נשרף 5, נשבר 3)');
    assertEqual(X.wasteReasonsText([w('', 9)]), '');
  });

  test('דוח למנכ״ל — תקופות, השוואה הוגנת, חורים ברישום ובלי אפסים מטעים (מגרסה 789)', async () => {
    const X = await import('../js/exec-report.js?v=820');
    const { summarizePeriod, addDays } = await import('../js/report-overview.js?v=820');
    // 31.12.2026 = חמישי, סוף חודש וסוף שנה
    assertEqual(X.lastEnded('weekly', '2026-12-31') + X.lastEnded('monthly', '2026-12-31') + X.lastEnded('yearly', '2026-12-31'), '2026-12-31'.repeat(3));
    assertEqual(X.lastEnded('weekly', '2026-12-30'), '2026-12-24');
    assertEqual(X.lastEnded('monthly', '2027-03-01'), '2027-02-28');
    assertEqual(X.lastEnded('monthly', '2028-03-05'), '2028-02-29');
    assertEqual(X.execPeriod('weekly', '2026-12-31').from, '2026-12-25', 'שישי עד חמישי');

    const products = [
      { id: 1, name: 'שטרודל', categoryName: 'שטרודל', priceUnit: 'unit', unitPrice: 20, rawMaterialsCost: 6 },
      { id: 2, name: 'עוגיות', categoryName: 'יבש', priceUnit: 'kg', unitPrice: 50, rawMaterialsCost: 10 },
      { id: 3, name: 'בלי עלות', categoryName: 'יבש', priceUnit: 'unit', unitPrice: 10 },
    ];
    const productMap = new Map(products.map((p) => [p.id, p]));
    const entries = [];
    const add = (date, productId, quantity, extra = {}) => entries.push({ date, productId, quantity, ...extra });
    // 8 שבועות קודמים: רק ב-4 מהם יש רישום, 100 בכל אחד
    [1, 2, 4, 5].forEach((i) => add(addDays('2026-12-28', -7 * i), 1, 100));
    add('2026-12-25', 1, 30); // שישי
    add('2026-12-28', 1, 120);
    add('2026-12-28', 2, 2.5);
    add('2026-12-29', 3, 4);
    const build = (type, end, today = '2026-12-31', more = {}) => X.buildExecReport({ type, end, today, entries, productMap, ...more });
    const w = build('weekly', '2026-12-31');
    assertEqual(`${w.units}|${w.kg}|${w.value}|${w.cost}`, '154|2.5|3165|925', 'שישי נספר; יחידות וק״ג בנפרד');
    assertEqual(w.vs, 'ממוצע 4 שבועות', 'שבוע בלי רישום לא מוריד את הממוצע');
    assertEqual(w.delta.value, 58);
    assertEqual(w.changes[0].name, 'שטרודל');
    assertOk(w.changes[0].text.includes('150 יח׳') && w.changes[0].text.includes('100 יח׳'));
    assertEqual(w.value, summarizePeriod(entries.filter((e) => e.date >= '2026-12-25'), productMap).value, 'כמו בעמדת הדוחות');
    assertOk(w.checks.some((c) => c.text.includes('30.12') && c.text.includes('31.12') && !c.text.includes('28.12')), 'ימים בלי רישום');
    assertOk(w.checks.some((c) => c.text.includes('בלי עלות') && c.fix), 'חסרה עלות');
    assertOk(w.notes.some((n) => n.includes('₪40')), 'השווי בלי עלות נכתב');
    assertOk(!JSON.stringify(w).includes('פחת'), 'אין פחת רשום — לא כותבים 0');
    add('2026-12-30', 1, 5, { isWaste: true });
    assertOk(build('weekly', '2026-12-31').notes.some((n) => n.includes('נרשם פחת: 5')));
    assertEqual(X.buildExecReport({ type: 'weekly', end: '2026-12-31', today: '2026-12-29', entries, productMap }).vs, '', 'באמצע השבוע לא משווים');

    // חודש: מעט ימים בחודש הקודם = אין השוואה; שבוע בלי רישום נכתב
    const m = build('monthly', '2026-12-31');
    assertEqual(m.vs, '');
    assertOk(m.notes.some((n) => n.includes('אין רישום ייצור בשבוע') && n.includes('6.12 עד 10.12')), JSON.stringify(m.notes));
    for (let d = 1; d <= 9; d += 1) { add(`2026-05-0${d}`, 1, 10); add(`2025-05-0${d}`, 1, 5); add(`2026-04-0${d}`, 1, 10); }
    assertEqual(build('monthly', '2026-05-31').vs, 'אפריל 2026');
    const y = build('yearly', '2026-12-31');
    assertEqual(y.delta.value, 100, 'רק חודשים שיש בשתי השנים');
    assertOk(y.notes.some((n) => n.includes('ינואר')) && y.notes.some((n) => n.includes('מאי')));
    assertEqual(y.trend.length, 12);

    // מה מחכה לשליחה
    const due = (today, keys = []) => X.dueReports(today, entries, new Set(keys)).map((d) => d.type).join();
    assertEqual(due('2026-12-31'), 'weekly,monthly,yearly');
    assertEqual(due('2026-12-31', ['execReport.weekly.2026-12-31']), 'monthly,yearly');
    assertEqual(due('2026-12-24'), 'weekly');
    assertEqual(due('2026-12-10'), 'monthly', 'שבוע בלי ייצור לא מוצע; נובמבר עוד מחכה');

    // רווח אמיתי — רק כשיש מאזן וגם שכר לכל החודשים
    const fin = (month, extra) => ({ month, units: 5, hasFinance: true, revenue: 1000, materialsActual: 300, totalExpenses: 800, operatingProfit: 200, expenses: { payroll: 400 }, ...extra });
    const P = X.execPeriod('monthly', '2026-11-30');
    assertEqual(JSON.stringify(X.realProfitOf(P, [fin('2026-11')])), JSON.stringify({ revenue: 1000, materials: 300, payroll: 400, other: 100, profit: 200, pct: 20 }));
    assertEqual(X.realProfitOf(P, [fin('2026-11', { expenses: {} })]), null);
    assertEqual(X.realProfitOf(P, [fin('2026-10')]), null);
    assertEqual(X.realProfitOf(X.execPeriod('yearly', '2026-12-31'), [fin('2026-11'), fin('2026-10', { hasFinance: false })]), null);
    assertEqual(X.realProfitOf(X.execPeriod('weekly', '2026-12-31'), [fin('2026-12')]), null);
  });

  test('דוח למנכ״ל — עמוד A4 אחד, PDF תקין, עותק נשמר בלי שכר (מגרסה 789)', async () => {
    const X = await import('../js/exec-report.js?v=820');
    const G = await import('../js/exec-report-page.js?v=820');
    const UI = await import('../js/screens/exec-report-ui.js?v=820');
    const { db } = await import('../js/db.js?v=820');
    const long = 'מוצר לדוגמה עם שם ארוך במיוחד 30';
    const r = {
      type: 'monthly', from: '2031-01-01', end: '2031-01-31', title: 'דוח חודשי', label: 'ינואר 2031', units: 5000, kg: 10, value: 100000, cost: 30000, profit: 70000, marginPct: 70,
      vs: 'דצמבר 2030', delta: { units: 5, value: 0, cost: -10, profit: 5 }, summary: Array(4).fill(`${long} ${long} ${long}`), trendTitle: 'שווי', trend: Array.from({ length: 12 }, (_, i) => ({ label: `${i}`, value: i * 9000 })),
      categories: Array.from({ length: 6 }, () => ({ name: long, value: 500 })), top: Array.from({ length: 5 }, () => ({ name: long, qty: '4,000 יח׳', value: 2000, pct: 60 })),
      why: `${long} ${long} ${long}`, changes: Array(3).fill({ name: long, text: `${long} ${long}` }), materials: Array(3).fill({ name: long, text: 'א', pct: 37, impact: 900 }), decisions: Array(3).fill(`${long} ${long}`), notes: [long, long], checks: [{ text: 'סוד' }],
    };
    const real = { revenue: 1, materials: 1, payroll: 777, other: 1, profit: 1, pct: 5 };
    assertEqual(G.drawExecPages(r, { note: `${long} ${long} ${long}`, real }).length, 1, 'חודשי תמיד עמוד אחד');
    assertOk(G.drawExecPages({ ...r, type: 'yearly', top: Array(10).fill(r.top[0]) }, { real }).length <= 2);
    const files = G.execFiles(r, {});
    const bytes = new Uint8Array(await files[0].arrayBuffer());
    const txt = new TextDecoder('latin1').decode(bytes);
    assertOk(files[0].name.endsWith('.pdf') && txt.startsWith('%PDF-1.4') && txt.endsWith('%%EOF'));
    const xref = Number(txt.match(/startxref\n(\d+)/)[1]);
    assertEqual(txt.slice(xref, xref + 4), 'xref');
    [...txt.slice(xref).matchAll(/(\d{10}) 00000 n/g)].forEach((m, i) => assertOk(txt.slice(Number(m[1])).startsWith(`${i + 1} 0 obj`), `אובייקט ${i + 1}`));
    const html = UI.execReportHTML(r, null);
    assertOk(html.includes('נשאר לפני שכר והוצאות') && !html.includes('סוד') && !html.includes('כולל שכר'));
    assertOk(UI.execReportHTML(r, real).includes('777'));
    const key = X.execKey(r.type, r.end);
    try {
      await X.saveExecSent({ ...r, real }, 'שלום');
      const saved = (await X.loadExecRecords()).get(key);
      assertOk(saved.status === 'sent' && saved.note === 'שלום' && saved.report.value === 100000);
      assertOk(!JSON.stringify(saved).includes('777') && !JSON.stringify(saved).includes('סוד'), 'שכר ובדיקות לא נשמרים');
      await X.dismissExecReport(r.type, r.end);
      assertEqual((await X.loadExecRecords()).get(key).status, 'sent', 'סגירה לא דורסת דוח שנשלח');
      assertOk(X.execChanged(saved.report, { ...r, value: 100009 }) && !X.execChanged(saved.report, r));
    } finally {
      await db.settings.delete(key);
    }
  });

  test('מלאי — מנה בלי ק״ג מקבלת את כל הכמות, או את מה שנשאר (מגרסה 788)', async () => {
    const { planStockTake } = await import('../js/process-stock.js?v=820');
    const u = 'ק"ג';
    const take = (lots, qty = 60) => planStockTake({
      needs: [{ name: 'קמח', rawMaterialId: 1, qty, unit: u, lots }],
      materials: [{ id: 1, name: 'קמח' }],
      balances: [{ id: 1, rawMaterialId: 1, qtyOnHand: 300, unit: u }],
      lots: [['A', '2027-03-01'], ['B', '2027-02-01'], ['C', '2027-01-01']].map(([c, expiresAt], i) => ({ id: i + 1, rawMaterialId: 1, packagingBatchNumber: c, expiresAt, qtyOnHand: 100, unit: u })),
    }).lines[0].lots.map((l) => `${l.code}${l.qty}`).sort().join();
    assertEqual(take([{ code: 'A' }]), 'A60', 'ריק — הכול מהמנה שנרשמה, גם אם יש תוקף קרוב יותר');
    assertEqual(take([{ code: 'A', kg: null }, { code: 'B', kg: 20 }]), 'A40,B20', 'ריק — מה שנשאר אחרי 20');
    assertEqual(take([{ code: 'B', kg: 20 }, { code: 'A' }]), 'A40,B20');
    assertEqual(take([{ code: 'A' }], 130), 'A100,C30', 'אין מספיק במנה — ממשיך לתוקף הקרוב');
  });

  test('תזרים חומר — כמה מנות, מחשבון יחס לפי חומר, סיכום וצ׳קליסטים', async () => {
    const M = await import('../js/process-materials-math.js?v=820');
    assertEqual(M.sanitizeRecipeMultiplier(''), 1);
    assertEqual(M.sanitizeRecipeMultiplier(2.5), 2.5);
    assertEqual(M.multiplierFromIngredient(50, 75), 1.5);
    assertEqual(M.multiplierFromIngredient(0, 75), null);
    const sum = M.recipeBatchSummary({ baseKg: 81.4, multiplier: 2, portionWeightGrams: 3600, bakeLossPct: 10 });
    assertEqual(`${sum.totalKg}/${sum.portions}/${sum.afterBakeKg}`, '162.8/45.2/146.52');

    const { db, ensureRunPreparationChecks, ensureRunCleaningChecks, addFlowPreparation, addFlowCleaningTask } = await import('../js/db.js?v=820');
    const P = await import('../js/process-materials.js?v=820');
    const UI = await import('../js/screens/process-materials-ui.js?v=820');
    const C = await import('../js/screens/flow-checklists.js?v=820');
    const gid = await db.categoryGroups.add({ name: 'קבוצת בדיקת מנות', sortOrder: 99 });
    const rid = await db.recipes.add({ name: 'בצק בדיקת מנות', categoryId: 1, portionWeightGrams: 3000 });
    await db.recipeIngredients.bulkAdd([
      { recipeId: rid, name: 'קמח', quantity: 10, unit: 'ק"ג', sortOrder: 1 },
      { recipeId: rid, name: 'מים', quantity: 5, unit: 'ליטר', sortOrder: 2 },
    ]);
    let fid = null;
    let runId = null;
    try {
      fid = await P.createProcessFlow({ name: 'תזרים בדיקת מנות', recipeId: rid, categoryGroupId: gid });
      if (!(await db.flowSteps.where('flowId').equals(fid).count())) await P.addProcessStep(fid, { name: 'ללוש', processType: 'mix' });
      await addFlowPreparation(fid, 'להוציא חמאה');
      await addFlowPreparation(fid, 'לשקול קמח');
      await addFlowCleaningTask(fid, 'ניקוי מיקסר');
      runId = await P.startProcessRun({ flowId: fid });

      let run = await db.productionRuns.get(runId);
      let scale = await P.processRecipeScale(run);
      assertEqual(scale.multiplier, 1);
      assertEqual(scale.summary.totalKg, 15);
      assertEqual(scale.summary.portions, 5, '15 ק״ג ÷ 3 ק״ג');

      await P.saveProcessRecipeMultiplier(runId, { multiplier: 2 });
      run = await db.productionRuns.get(runId);
      scale = await P.processRecipeScale(run);
      assertEqual(scale.ingredients.map((i) => i.scaled).join(','), '20,10');
      assertEqual(scale.summary.totalKg, 30);
      assertEqual((await P.processEndQuantityPreview(run)).recipeKg, 30, 'הכמות בסוף לפי המנות');

      const flourKey = scale.ingredients.find((i) => i.name === 'קמח').key;
      assertEqual(await P.saveProcessRecipeMultiplier(runId, { ingredientKey: flourKey, quantity: 15 }), 1.5, '15 ק״ג קמח = ×1.5');
      run = await db.productionRuns.get(runId);
      scale = await P.processRecipeScale(run);
      assertEqual(scale.ingredients.find((i) => i.name === 'מים').scaled, 7.5);
      assertEqual(run.recipeScaleAnchor.name, 'קמח');
      const card = UI.processScaleCardHTML(scale);
      assertOk(card.includes('לפי קמח') && card.includes('class="is-anchor"'));
      assertEqual(scale.summary.totalKg, 22.5);

      const prep = await ensureRunPreparationChecks(runId);
      const clean = await ensureRunCleaningChecks(runId);
      assertEqual(prep.map((c) => c.name).join(','), 'להוציא חמאה,לשקול קמח', 'הצ׳קליסט מוכן מראש מהתזרים');
      const html = C.runChecklistHTML('prep', [{ ...prep[0], checked: true, checkedAt: new Date().toISOString() }, prep[1]]);
      assertOk(html.includes('run-checklist-count">1/2') && html.includes('run-check-item is-checked'));
      assertOk(C.runChecklistHTML('clean', clean).includes('ניקוי מיקסר'));
      const manage = await C.flowChecklistsManageHTML(fid);
      assertOk(manage.includes('לשקול קמח') && manage.includes('ניקוי מיקסר'));
    } finally {
      if (runId) {
        await db.runPreparationChecks.where('runId').equals(runId).delete();
        await db.runCleaningChecks.where('runId').equals(runId).delete();
        await db.runStepStates.where('runId').equals(runId).delete();
        await db.productionRuns.delete(runId);
      }
      if (fid) {
        await db.flowChecklistItems.where('flowId').equals(fid).delete();
        await db.flowCleaningTasks.where('flowId').equals(fid).delete();
        await db.flowSteps.where('flowId').equals(fid).delete();
        await db.flows.delete(fid);
      }
      await db.checklistTasks.where('categoryGroupId').equals(gid).delete();
      await db.recipeIngredients.where('recipeId').equals(rid).delete();
      await db.recipes.delete(rid);
      await db.categoryGroups.delete(gid);
    }
  });

  test('טבלת ספקים — לשוניות לפי ספק, שורה לכל מק״ט, מחיר לק״ג ותאריך שינוי', async () => {
    const S = await import('../js/screens/supplier-sheet.js?v=820');
    const sheet = S.buildSupplierSheet({
      suppliers: [{ id: 1, name: 'טחנות' }, { id: 2, name: 'פלחפוח' }],
      categories: [{ id: 10, name: 'קמחים' }],
      materials: [
        { id: 100, name: 'קמח לבן', supplierId: 1, supplierCategoryId: 10, sku: '111', unitPrice: 100, packageWeightGrams: 25000,
          skuVariants: [{ sku: '112', packageWeightGrams: 1000, unitPrice: 6 }] },
        { id: 101, name: 'תפוחים', supplierId: 2, supplierCategoryId: 10, unitPrice: 100, packageWeightGrams: 10000 },
        { id: 102, name: 'ישן', supplierId: 2, active: false, unitPrice: 5 },
        { id: 103, name: 'מים', unitPrice: 0 },
      ],
      history: [
        { rawMaterialId: 100, effectiveDate: '2026-11-01' },
        { rawMaterialId: 100, effectiveDate: '2026-12-10' },
      ],
    });
    assertEqual(sheet.tabs.map((t) => t.name).join(','), 'הכל,טחנות,פלחפוח,בלי ספק', 'לשונית לכל ספק, «בלי ספק» בסוף');
    const flour = sheet.tabs[1].rows;
    assertEqual(flour.length, 2, 'שורה לכל מק״ט');
    assertEqual(flour.map((r) => `${r.sku}:${r.perKg}`).join(','), '111:4,112:6');
    assertEqual(flour[0].changed, '2026-12-10', 'תאריך שינוי מחיר אחרון');
    assertEqual(S.formatSheetDate(flour[0].changed), '10.12.2026');
    assertEqual(sheet.tabs[2].rows.length, 1, 'חומר לא פעיל לא מופיע');
    assertEqual(sheet.tabs[0].rows.length, 4);
    assertEqual(S.filterSheetRows(sheet.tabs[0].rows, '112').length, 1, 'חיפוש לפי מק״ט');
  });

  test('טבלת ספקים — בתוך כל ספק חלוקה לפי הקבוצות (בסדר הקבוצות), «בלי קבוצה» בסוף; «הכל» — ספק ואז קבוצות', async () => {
    const S = await import('../js/screens/supplier-sheet.js?v=820');
    const groups = [
      { id: 'g-sugar', role: 'raw', name: 'סוכרים', sortOrder: 2 },
      { id: 'g-flour', role: 'raw', name: 'קמחים', sortOrder: 1 },
      { id: 'g-box', role: 'packaging', name: 'קרטון', sortOrder: 1 },
    ];
    const sheet = S.buildSupplierSheet({
      groups,
      suppliers: [{ id: 1, name: 'א ספק' }, { id: 2, name: 'ב ספק' }],
      materials: [
        { id: 1, name: 'סוכר לבן', supplierId: 1, groupId: 'g-sugar', unitPrice: 5 },
        { id: 2, name: 'קמח מלא', supplierId: 1, groupId: 'g-flour', unitPrice: 4 },
        { id: 3, name: 'קמח לבן', supplierId: 1, groupId: 'g-flour', unitPrice: 9 },
        { id: 4, name: 'קופסה', supplierId: 1, groupId: 'g-box', unitPrice: 1 },
        { id: 5, name: 'משהו', supplierId: 1, unitPrice: 1 },
        { id: 6, name: 'סוכר לבן', supplierId: 2, unitPrice: 6 },
      ],
    });
    const tabA = sheet.tabs.find((t) => t.name === 'א ספק');
    const sec = S.sheetSections(tabA.rows).map((x) => (x.type === 'row' ? x.row.name : `[${x.name}·${x.count}]`)).join(',');
    assertEqual(sec, '[קמחים·2],קמח לבן,קמח מלא,[סוכרים·1],סוכר לבן,[קרטון·1],קופסה,[בלי קבוצה·1],משהו');
    const sorted = S.sheetSections(tabA.rows, { sort: { key: 'packagePrice', dir: 'asc' } }).filter((x) => x.type === 'row').map((x) => x.row.name);
    assertEqual(sorted.slice(0, 2).join(','), 'קמח מלא,קמח לבן', 'מיון בתוך הקבוצה');
    const tabB = sheet.tabs.find((t) => t.name === 'ב ספק');
    assertEqual(tabB.rows[0].group, 'סוכרים', 'שורה בלי קבוצה לוקחת מאותו חומר אצל ספק אחר');
    const all = S.sheetSections(sheet.tabs[0].rows, { allTab: true }).filter((x) => x.type !== 'row').map((x) => `${x.type === 'supplier' ? '#' : ''}${x.name}`).join(',');
    assertEqual(all, '#א ספק,קמחים,סוכרים,קרטון,בלי קבוצה,#ב ספק,סוכרים');
    assertEqual(S.filterSheetRows(tabA.rows, 'קרטון').length, 1, 'חיפוש לפי קבוצה');
  });

  test('בדיקה מול החשבוניות — אריזה שגויה, מק״ט כפול, מק״ט חסר, אריזות ביח׳, כפילות חומר; תואם = אין הערה', async () => {
    const A = await import('../js/invoice-scan-audit.js?v=820');
    const categories = [{ id: 1, name: 'חומרי גלם' }, { id: 2, name: 'אריזות', isPackaging: true }];
    const suppliers = [{ id: 7, name: 'ספק א' }];
    const materials = [
      { id: 10, name: 'אבקה', supplierId: 7, supplierCategoryId: 1, sku: 'P1', packageWeightGrams: 1000, unitPrice: 11 },
      { id: 11, name: 'ביצים', supplierId: 7, supplierCategoryId: 1, sku: '52', packageWeightGrams: 10000, unitPrice: 155,
        skuVariants: [{ sku: '52', packageWeightGrams: 2000, unitPrice: 31 }] },
      { id: 12, name: 'נייר', supplierId: 7, supplierCategoryId: 2, sku: '', packageWeightGrams: 1000, unitPrice: 0.13 },
      { id: 13, name: 'סוכר', supplierId: 7, supplierCategoryId: 1, sku: 'S25', packageWeightGrams: 25000, unitPrice: 76.25 },
      { id: 14, name: 'עמילן', supplierId: 7, supplierCategoryId: 1, sku: 'E9', packageWeightGrams: 20000, unitPrice: 300 },
      { id: 15, name: 'עמילן כפול', supplierId: 7, supplierCategoryId: 1, sku: 'E9', packageWeightGrams: 20000, unitPrice: 300 },
    ];
    const scans = [{ id: 1, invoiceDate: '2026-12-01', invoiceNumber: 'A1' }, { id: 2, invoiceDate: '2026-12-09', invoiceNumber: 'A2' }];
    const L = (o) => ({ status: 'applied', scanId: 2, ...o });
    const lines = [
      L({ materialId: 10, sku: 'P1', name: 'אבקה (15X1)', packageWeightKg: 15, unitPrice: 11, priceBasis: 'per_kg' }),
      L({ materialId: 10, sku: 'P1', name: 'אבקה ישן', packageWeightKg: 1, unitPrice: 9, priceBasis: 'per_kg', scanId: 1 }),
      L({ materialId: 11, sku: '52', name: 'מעורב 2 ק״ג', packageWeightKg: 2, unitPrice: 15.5, priceBasis: 'per_kg' }),
      L({ materialId: 11, sku: '46', name: 'מעורב 10 ק״ג', packageWeightKg: 10, unitPrice: 15.5, priceBasis: 'per_kg' }),
      L({ materialId: 12, sku: '616433', name: 'נייר אפייה (40/60) (א.1000)', unitPrice: 0.14, priceBasis: 'per_unit' }),
      L({ materialId: 13, sku: 'S25', name: 'סוכר בשק', packageWeightKg: 25, unitPrice: 3.05, priceBasis: 'per_kg' }),
      L({ materialId: 13, sku: 'X1', name: 'דילוג', status: 'skipped' }),
    ];
    const issues = A.auditScansAgainstMaterials({ scans, lines, materials, categories, suppliers });
    const by = (id, kind) => issues.find((x) => x.materialId === id && (!kind || x.kind === kind));
    const p = by(10);
    assertEqual(`${p.kind}|${p.index}|${p.data.packageWeightGrams}|${p.data.unitPrice}`, 'fix|-1|15000|165', 'החשבונית האחרונה: 15 ק״ג × ₪11');
    const egg = by(11, 'fix');
    assertEqual(`${egg.data.packageWeightGrams}|${egg.data.unitPrice}|${egg.removeDupIndexes.join()}`, '2000|31|0', 'מק״ט 52 = 2 ק״ג, השורה הכפולה נמחקת');
    const egg46 = by(11, 'add-sku');
    assertOk(egg46 && egg46.needsDecision && egg46.data.packageWeightGrams === 10000, 'מק״ט 46 — הצעה להוסיף');
    const paper = by(12);
    assertEqual(`${paper.kind}|${paper.data.sku}|${paper.data.packUnitsCount}|${paper.data.unitPrice}`, 'fill-sku|616433|1000|140', 'נייר: מק״ט, 1000 יח׳, ₪140 לקרטון');
    assertOk(!by(13), 'סוכר תואם — אין הערה');
    assertOk(by(14, 'dup-material'), 'שני חומרים עם אותו מק״ט אצל אותו ספק');
    assertEqual(A.invoiceLineUnits({ name: 'נייר אפיה סיליקון(60/60)(500X)' }), 500);
  });

  test('מתכון — מחיר לק״ג', async () => {
    const R = await import('../js/screens/recipes.js?v=820');
    assertEqual(R.recipeCostPerKg(2041.21, 143.55), 14.22);
    assertEqual(R.recipeCostPerKg(0, 10), null);
    assertEqual(R.recipeCostPerKg(100, 0), null);
  });

  test('איחוד «רק שם» — שם נרדף, מתכון עובר, המחיר לא עובר (מגרסה 662)', async () => {
    const K = await import('../js/kitchen-db.js?v=820');
    const { db } = await import('../js/db.js?v=820');
    const sup = await db.suppliers.add({ name: 'ספק איחוד 662' });
    const keep = await db.rawMaterials.add({ name: 'מחית תפוחים 662', supplierId: sup, unitPrice: 80, packageWeightGrams: 10000, synonyms: [], updatedAt: '2020-01-01T00:00:00' });
    const drop = await db.rawMaterials.add({ name: 'רסק תפוח 662', unitPrice: 3, synonyms: ['תפוח טחון 662'] });
    const h = await db.rawMaterialPriceHistory.add({ rawMaterialId: drop, price: 3, effectiveDate: '2099-01-01', createdAt: new Date().toISOString() });
    const rec = await db.recipes.add({ name: 'מתכון איחוד 662' });
    const ing = await db.recipeIngredients.add({ recipeId: rec, name: 'רסק תפוח 662', rawMaterialId: drop, quantity: 100, unit: 'g' });
    try {
      await K.absorbMaterialsAsSynonyms(keep, [drop]);
      const k = await db.rawMaterials.get(keep);
      assertEqual(await db.rawMaterials.get(drop), undefined, 'השורה נמחקה');
      assertEqual(Number(k.unitPrice), 80, 'המחיר של הראשי לא השתנה');
      assertEqual(Number(k.packageWeightGrams), 10000);
      assertOk(String(k.updatedAt) > '2025', 'updatedAt של הראשי התעדכן');
      assertOk(k.synonyms.includes('רסק תפוח 662') && k.synonyms.includes('תפוח טחון 662'), 'השמות נכנסו כמילים נרדפות');
      assertEqual(Number((await db.recipeIngredients.get(ing)).rawMaterialId), Number(keep), 'המתכון עבר לראשי');
      assertEqual(Number((await db.rawMaterialPriceHistory.get(h)).rawMaterialId), Number(drop), 'היסטוריית המחיר לא עברה');
      assertEqual((await db.rawMaterialPriceHistory.where('rawMaterialId').equals(keep).count()), 0);
    } finally {
      await db.recipeIngredients.delete(ing);
      await db.recipes.delete(rec);
      await db.rawMaterialPriceHistory.delete(h);
      await db.rawMaterials.bulkDelete([keep, drop]);
      await db.suppliers.delete(sup);
    }
  });

  test('מחשבון יחס — שמור כמתכון חדש: כמויות מחושבות, אפייה, בלי קישור למוצרים (מגרסה 670)', async () => {
    const K = await import('../js/kitchen-db.js?v=820');
    const { db } = await import('../js/db.js?v=820');
    const groupId = await K.addRecipeGroup({ name: 'קבוצה 669', linkedCategoryGroupId: null });
    const catId = await K.addRecipeSubCategory({ groupId, name: 'קטגוריה 669', linkedCategoryId: null });
    const srcId = await K.addRecipe({ categoryId: catId, name: 'בצק 669', hasBaking: true, bakeTempC: 180, bakeTimeMinutes: 25 });
    await K.addRecipeIngredient(srcId, { name: 'קמח 669', quantity: 1000, unit: 'גרם' });
    await K.addRecipeIngredient(srcId, { name: 'סוכר 669', quantity: 200, unit: 'גרם' });
    const prod = await db.products.add({ name: 'מוצר 669', categoryId: 1 });
    await K.setRecipeProductLinks(srcId, [prod]);
    let newId = null;
    try {
      const src = await K.getRecipe(srcId);
      const flour = src.ingredients.find((i) => i.name === 'קמח 669');
      const scaled = K.scaleRecipeIngredients(src.ingredients, flour.id, 500);
      assertOk(await K.recipeNameExists('בצק 669'), 'שם קיים מזוהה');
      assertOk(!(await K.recipeNameExists('בצק חדש 669')));
      newId = await K.createRecipeFromScaled(srcId, scaled, { name: 'בצק חדש 669' });
      const r = await K.getRecipe(newId);
      assertEqual(r.name, 'בצק חדש 669');
      assertEqual(Number(r.categoryId), Number(catId), 'אותה קטגוריה');
      assertEqual(r.ingredients.map((i) => `${i.name}:${i.quantity}`).sort().join(','), 'סוכר 669:100,קמח 669:500', 'הכמויות המחושבות');
      assertEqual(Number(r.bakeTempC), 180, 'פרטי האפייה עברו');
      assertEqual((await db.recipeProductLinks.where('recipeId').equals(newId).count()), 0, 'לא מקושר למוצרים');
      const orig = await K.getRecipe(srcId);
      assertEqual(orig.ingredients.map((i) => i.quantity).sort((a, b) => a - b).join(','), '200,1000', 'המקורי לא השתנה');
    } finally {
      for (const rid of [srcId, newId].filter(Boolean)) {
        await db.recipeIngredients.where('recipeId').equals(rid).delete();
        await db.recipeVersions.where('recipeId').equals(rid).delete();
        await db.recipeProductLinks.where('recipeId').equals(rid).delete();
        await db.recipes.delete(rid);
      }
      await db.products.delete(prod);
      await K.deleteRecipeSubCategory?.(catId).catch?.(() => {});
      await K.deleteRecipeGroup?.(groupId).catch?.(() => {});
    }
  });

  test('מאזן בוחן מ-PDF — רק רווח והפסד, בדיקה מול סה״כ קבוצות, סיווג אוטומטי, שמירה ורווחיות (מגרסה 673)', async () => {
    const T = await import('../js/trial-balance-import.js?v=820');
    const F = await import('../js/finance-profit.js?v=820');
    const { db } = await import('../js/db.js?v=820');
    // נתונים מומצאים (הריפו ציבורי)
    const raw = {
      periodStart: '01/11/31', periodEnd: '30/11/31',
      accounts: [
        { sortCode: '110', accountCode: '119901', accountName: 'בנק בדיקה', debit: 0, credit: 5000 },
        { sortCode: '700', accountCode: '799001', accountName: 'הכנסות ממכירות בדיקה', debit: 1000, credit: 0 },
        { sortCode: '700', accountCode: '799002', accountName: 'הכנסות ממכירת עוגות בדיקה', debit: 0, credit: '101,000.00' },
        { sortCode: '710', accountCode: '799101', accountName: 'קניות', debit: 30000, credit: 0 },
        { sortCode: '710', accountCode: '799104', accountName: 'הוצאות אריזה', debit: 4000, credit: 0 },
        { sortCode: '721', accountCode: '799201', accountName: 'הוצאות רכב כללי', debit: 2000, credit: 0 },
        { sortCode: '740', accountCode: '799301', accountName: 'שכ"ד', debit: 8000, credit: 0 },
        { sortCode: '740', accountCode: '799302', accountName: 'אחזקת ציוד', debit: 5000, credit: 0 },
        { sortCode: '740', accountCode: '799303', accountName: 'פלאפונים', debit: 500, credit: 0 },
        { sortCode: '750', accountCode: '799401', accountName: 'עמלות בנק', debit: 300, credit: 0.1 },
      ],
      groupTotals: [
        { sortCode: '700', debit: 1000, credit: 101000 }, { sortCode: '710', debit: 34000, credit: 0 },
        { sortCode: '740', debit: 13500, credit: 0 }, { sortCode: '750', debit: 300, credit: 0.1 }, { sortCode: '110', debit: 0, credit: 5000 },
      ],
      plTotal: { debit: 50800, credit: 101000.1 },
    };
    const tb = T.normalizeTrialBalanceResult(raw);
    assertEqual(tb.periodStart, '2031-11-01');
    assertEqual(tb.periodEnd, '2031-11-30');
    assertEqual(tb.accounts.length, 9, 'חשבון מאזן (110) לא נכנס');
    assertEqual(tb.groupTotals.length, 4);
    const ok = T.validateTrialBalance(tb);
    assertOk(ok.ok, ok.warnings.join(' | '));
    const broken = T.normalizeTrialBalanceResult({ ...raw, accounts: raw.accounts.map((a) => (a.accountCode === '799302' ? { ...a, debit: 500 } : a)) });
    assertOk(T.validateTrialBalance(broken).warnings.some((w) => w.includes('740')), 'טעות קריאה בקבוצה נתפסת');

    const sug = Object.fromEntries(tb.accounts.map((a) => [a.accountCode, T.suggestFinanceCategory(a)]));
    assertEqual(sug['799001'], 'income');
    assertEqual(sug['799101'], 'materials');
    assertEqual(sug['799104'], 'packaging');
    assertEqual(sug['799201'], 'freight');
    assertEqual(sug['799301'], 'rent');
    assertEqual(sug['799302'], 'maintenance');
    assertEqual(sug['799303'], 'admin');
    assertEqual(sug['799401'], 'other');

    const beforeImports = new Set((await db.financeImports.toArray()).map((i) => i.id));
    const beforeAcc = new Set((await db.financeAccountMap.toArray()).map((a) => a.id));
    try {
      let cls = await T.classifyTrialBalanceAccounts(tb.accounts);
      assertOk(Object.values(cls).every((c) => !c.saved), 'חשבונות חדשים');
      cls['799303'] = { ...cls['799303'], category: 'other' };
      await T.saveTrialBalanceImport(tb, { periodStart: tb.periodStart, periodEnd: tb.periodEnd, classifications: cls });
      cls = await T.classifyTrialBalanceAccounts(tb.accounts);
      assertOk(Object.values(cls).every((c) => c.saved), 'הסיווג נזכר');
      assertEqual(cls['799303'].category, 'other', 'שינוי ידני נשמר');
      await T.saveTrialBalanceImport(tb, { periodStart: tb.periodStart, periodEnd: tb.periodEnd, classifications: cls });
      const imports = (await db.financeImports.toArray()).filter((i) => !beforeImports.has(i.id));
      assertEqual(imports.length, 1, 'ייבוא חוזר מחליף');

      const lines = await db.financeLines.where('importId').equals(imports[0].id).toArray();
      const accounts = await db.financeAccountMap.toArray();
      const fin = F.summarizeFinanceByMonth({ imports, lines, accounts });
      const m = fin['2031-11'];
      assertEqual(m.revenue, 100000, 'הכנסות = זכות פחות חובה');
      assertEqual(m.expenses.materials, 30000);
      assertEqual(m.expenses.packaging, 4000);
      assertEqual(m.expenses.rent, 8000);
      assertEqual(m.totalExpenses, 49799.9);
      const pay = { '2031-11': { employerCost: 20000, hours: 400, costPerHour: 50, employees: 3 } };
      const [row] = F.buildMonthlyProfitability({}, fin, pay);
      assertEqual(row.expenses.payroll, 20000, 'אין שכר במאזן — מדוח המעסיק');
      assertApprox(row.operatingProfit, 30200.1, 0.001);
    } finally {
      for (const imp of await db.financeImports.toArray()) {
        if (beforeImports.has(imp.id)) continue;
        await db.financeLines.where('importId').equals(imp.id).delete();
        await db.financeImports.delete(imp.id);
      }
      for (const a of await db.financeAccountMap.toArray()) if (!beforeAcc.has(a.id)) await db.financeAccountMap.delete(a.id);
    }
  });

  test('דוח מעסיק — ניקוי, בדיקה מול סה״כ, עלות לשעה, שמירה והחלפה, ושכר ברווחיות בלי כפילות (מגרסה 672)', async () => {
    const P = await import('../js/payroll-import.js?v=820');
    const F = await import('../js/finance-profit.js?v=820');
    const { db } = await import('../js/db.js?v=820');
    // נתונים מומצאים (לא שכר אמיתי — הריפו ציבורי): [מספר עובד, עלות מעסיק, שעות בפועל]
    const rows = [[1,10000,160],[2,8000,160],[3,12000,150],[4,6000,100],[5,2000,10]];
    const raw = {
      month: '11/2026', companyName: 'בדיקה',
      employees: rows.map(([no, cost, h]) => ({ employeeNo: String(no), firstName: `ע${no}`, lastName: 'בדיקה', employerCost: `${cost.toLocaleString('en-US')}`, hoursActual: h, gross: Math.round(cost * 0.87) })),
      totals: { employeeCount: 5, employerCost: 38000, hoursActual: 580 },
    };
    const r = P.normalizePayrollResult(raw);
    assertEqual(r.month, '2026-11', 'חודש מהכותרת');
    assertEqual(r.employees[0].employerCost, 10000, 'מספר עם פסיק');
    const check = P.validatePayroll(r);
    assertOk(check.ok, `תואם לסה״כ: ${check.warnings.join(' | ')}`);
    const bad = P.normalizePayrollResult({ ...raw, employees: raw.employees.map((e, i) => (i === 3 ? { ...e, employerCost: 9999 } : e)) });
    assertOk(P.validatePayroll(bad).warnings.some((w) => w.includes('עלות מעסיק')), 'טעות קריאה נתפסת');
    const sum = P.computePayrollSummary(r.employees);
    assertEqual(sum.employerCost, 38000);
    assertEqual(sum.costPerHour, 65.52, 'עלות לשעה כללית');
    assertEqual(sum.employees.find((e) => e.employeeNo === '5').flag, 'מעט שעות — לבדוק');

    const before = new Set((await db.financeImports.toArray()).map((i) => i.id));
    try {
      await P.savePayrollImport(r, { month: '2031-11', fileName: 'בדיקה.pdf' });
      let byMonth = await P.loadPayrollByMonth();
      assertEqual(byMonth['2031-11'].summary.employerCost, 38000, 'נשמר ונטען');
      assertEqual(byMonth['2031-11'].summary.costPerHour, 65.52);
      const smaller = { ...r, employees: r.employees.slice(0, 2) };
      await P.savePayrollImport(smaller, { month: '2031-11' });
      const imports = (await db.financeImports.toArray()).filter((i) => !before.has(i.id));
      assertEqual(imports.length, 1, 'ייבוא חוזר מחליף ולא מכפיל');
      byMonth = await P.loadPayrollByMonth();
      assertEqual(byMonth['2031-11'].summary.employeeCount, 2);

      const lines = await db.financeLines.where('importId').equals(imports[0].id).toArray();
      const pay = F.summarizePayrollByMonth({ imports, lines });
      assertEqual(pay['2031-11'].employerCost, 18000);
      const production = { '2031-11': { units: 1000, wasteUnits: 0, value: 100000, materials: 30000, packaging: 5000, additional: 0, theoreticalCost: 35000, missingPrice: [], missingCost: [] } };
      const [noTb] = F.buildMonthlyProfitability(production, {}, pay);
      assertEqual(noTb.profitAfterLabor, 100000 - 35000 - 18000, 'רווח אחרי שכר');
      assertEqual(noTb.laborPctOfValue, 18);
      const tbNoPay = { '2031-11': { revenue: 120000, expenses: { materials: 30000 }, totalExpenses: 30000, unclassified: [], fileNames: [] } };
      const [a] = F.buildMonthlyProfitability(production, tbNoPay, pay);
      assertEqual(a.expenses.payroll, 18000, 'בלי שכר במאזן — לוקחים מדוח המעסיק');
      assertEqual(a.totalExpenses, 48000);
      assertOk(a.payrollFromReport);
      const tbWithPay = { '2031-11': { revenue: 120000, expenses: { materials: 30000, payroll: 25000 }, totalExpenses: 55000, unclassified: [], fileNames: [] } };
      const [b] = F.buildMonthlyProfitability(production, tbWithPay, pay);
      assertEqual(b.totalExpenses, 55000, 'שכר במאזן — לא נספר פעמיים');
      assertOk(!b.payrollFromReport);
    } finally {
      for (const imp of await db.financeImports.toArray()) {
        if (before.has(imp.id)) continue;
        await db.financeLines.where('importId').equals(imp.id).delete();
        await db.financeImports.delete(imp.id);
      }
    }
  });

  test('נהלי עבודה — טקסט מוצע בלי כתיבה, שמירה לרשומת PRP אחת, הדפסה, והצטרפות לתכנית HACCP (מגרסה 671)', async () => {
    const W = await import('../js/work-procedures.js?v=820');
    const H = await import('../js/haccp-db.js?v=820');
    const { db } = await import('../js/db.js?v=820');
    const before = (await db.haccpPrpControls.toArray()).map((r) => r.id);
    const plansBefore = (await db.haccpPlans.toArray()).map((p) => p.id);
    let planId = null;
    try {
      const { procedures } = await W.loadWorkProcedures();
      assertEqual(procedures.length, 6, 'שישה נהלים');
      assertEqual((await db.haccpPrpControls.count()), before.length, 'טעינה לא כותבת כלום');
      const clean = procedures.find((p) => p.topicId === 'cleaning');
      assertOk(clean.fields.procedureSummary.includes('מחטאים'), 'טקסט מוצע לניקיון');

      const id1 = await W.saveWorkProcedure('allergens', { procedureSummary: 'נוהל בדיקה 671', monitoringMethod: 'בודקים', records: 'יומן', responsibleText: 'יוגב', responsibleRole: 'quality' });
      const id2 = await W.saveWorkProcedure('allergens', { procedureSummary: 'נוהל בדיקה 671 — עודכן', monitoringMethod: 'בודקים', records: 'יומן', responsibleText: 'יוגב' });
      assertEqual(id2, id1, 'שמירה שנייה מעדכנת את אותה רשומה (בלי כפילות)');
      const row = await db.haccpPrpControls.get(id1);
      assertEqual(row.procedureSummary, 'נוהל בדיקה 671 — עודכן');
      assertEqual(row.topicId, 'allergens');
      const again = (await W.loadWorkProcedures()).procedures.find((p) => p.topicId === 'allergens');
      assertOk(again.saved, 'מסומן כנשמר');

      const html = W.buildWorkProceduresPrintHtml((await W.loadWorkProcedures()).procedures, { cleaningByFlow: [{ flow: 'תזרים 671', tasks: ['שטיפת קערה'] }] });
      assertEqual((html.match(/class="proc"/g) || []).length, 6, '6 עמודים');
      assertOk(html.includes('שטיפת קערה') && html.includes('נוהל בדיקה 671 — עודכן'));

      if (!plansBefore.length) {
        planId = await db.haccpPlans.add({ name: 'תכנית 671', status: 'draft', currentStep: 'overview' });
        await H.seedHaccpPrpControls(planId);
        const allergenRows = (await H.getHaccpPrpControls(planId)).filter((r) => r.topicId === 'allergens');
        assertEqual(allergenRows.length, 1, 'נושא אחד בתכנית');
        assertEqual(allergenRows[0].id, id1, 'הנוהל הכללי הצטרף לתכנית ולא שוכפל');
        const viaReport = (await W.loadWorkProcedures()).procedures.find((p) => p.topicId === 'allergens');
        assertEqual(viaReport.rowId, id1, 'הדוח ממשיך לקרוא את אותה רשומה');
      }
    } finally {
      for (const r of await db.haccpPrpControls.toArray()) if (!before.includes(r.id)) await db.haccpPrpControls.delete(r.id);
      if (planId) await db.haccpPlans.delete(planId);
    }
  });

  test('מוצר בק״ג — העלות מההרכב נשמרת לק״ג ולא ליחידה שלמה, והטעות מתוקנת גם אחורה (מגרסה 745)', async () => {
    const K = await import('../js/kitchen-db.js?v=820');
    const H = await import('../js/product-price-history.js?v=820');
    const { db } = await import('../js/db.js?v=820');
    const mat = await db.rawMaterials.add({ name: 'ממרח 745', unitPrice: 6, packageWeightGrams: 1000 });
    const cat = await db.categories.add({ name: 'קטגוריה 745' });
    const base = { categoryId: cat, unitPrice: 18.5, packagingCost: 0, rawMaterialsCostSource: 'recipes', rawMaterialsCost: 9 };
    const kg = await db.products.add({ ...base, name: 'גדול 745', priceUnit: 'kg' });
    const unit = await db.products.add({ ...base, name: 'יחידה 745', priceUnit: 'unit' });
    const was = await db.products.add({ ...base, name: 'עבר לק״ג 745', priceUnit: 'kg', priceHistory: [{ until: '2026-06-01', unitPrice: 25, priceUnit: 'unit', rawMaterialsCost: 9 }] });
    const ids = [kg, unit, was];
    for (const productId of ids) await db.productPortionComponents.add({ productId, rawMaterialId: mat, weightGrams: 1500, sortOrder: 1 });
    try {
      const totals = await K.computeProductCompositionCostTotals(kg);
      assertEqual(totals.unitCost, 9, 'יחידה שלמה 1.5 ק״ג × ₪6');
      assertEqual(totals.recommendedCost, 6, 'לק״ג אחד');
      assertEqual((await K.computeProductCompositionCostTotals(unit)).recommendedCost, 9, 'מוצר ביחידות — בלי שינוי');
      for (const id of ids) await K.syncProductCostFromComposition(id);
      const fixed = await db.products.get(kg);
      assertEqual(fixed.rawMaterialsCost, 6);
      assertEqual(H.productAtDate(fixed, '2026-06-01').rawMaterialsCost, 6, 'תיקון טעות — גם החודשים שעברו');
      assertEqual((await db.products.get(unit)).rawMaterialsCost, 9);
      const moved = await db.products.get(was);
      assertEqual(moved.rawMaterialsCost, 6);
      assertEqual(H.productAtDate(moved, '2026-05-01').rawMaterialsCost, 9, 'כשנרשם ביחידות העלות הייתה נכונה — לא נוגעים');
      // מחיר שעלה אחר כך הוא שינוי רגיל: העבר נשאר
      await db.rawMaterials.update(mat, { unitPrice: 7 });
      await K.syncProductCostFromComposition(kg);
      const later = await db.products.get(kg);
      assertEqual(later.rawMaterialsCost, 7);
      assertEqual(H.productAtDate(later, '2026-06-01').rawMaterialsCost, 6, 'העבר לא השתנה');
    } finally {
      await db.productPortionComponents.where('productId').anyOf(ids).delete();
      await db.products.bulkDelete(ids);
      await db.rawMaterials.delete(mat);
      await db.categories.delete(cat);
    }
  });

  test('קישורים בין מכשירים — מספר שמצביע כאן על פריט אחר מתוקן לפי Sid או שם יחיד (מגרסה 746)', async () => {
    const { relinkRow, nestedRefsToCloud, nestedRefsToLocal } = await import('../js/sync/nested-refs.js?v=820');
    const lookupOf = (tables, sids) => ({
      all: async (t) => tables[t] || [],
      get: async (t, id) => (tables[t] || []).find((r) => r.id === Number(id)) || null,
      localIdOf: async (sid, t) => sids[`${t}|${sid}`] ?? null,
      syncIdOf: async (t, id) => Object.keys(sids).find((k) => k.startsWith(`${t}|`) && sids[k] === Number(id))?.split('|')[1] || null,
    });
    const here = lookupOf({
      recipes: [{ id: 1, name: 'מילוי גבינה' }, { id: 15, name: 'בצק שטרודל' }, { id: 20, name: 'כפול' }, { id: 21, name: 'כפול' }],
      suppliers: [{ id: 3, name: 'אביב' }, { id: 9, name: 'פוליבה' }],
      productionRuns: [{ id: 142, processBatchCode: 'P-1' }, { id: 144, batchNumber: '2635401' }],
      rawMaterials: [{ id: 5, name: 'קרטון' }, { id: 6, name: 'קמח' }],
      productionEntries: [{ id: 70, runId: 8 }, { id: 71, runId: 9 }],
    }, { 'productionRuns|R1': 144, 'rawMaterials|M5': 5, 'recipes|C1': 1, 'recipes|C15': 15, 'productionEntries|E70': 70 });

    const flow = await relinkRow('flows', { recipeId: 1, recipeName: 'בצק שטרודל' }, here);
    assertEqual(flow.recipeId, 15, 'תזרים חומר חוזר למתכון שלו לפי השם');
    assertEqual(await relinkRow('flows', { recipeId: 15, recipeName: 'בצק שטרודל', recipeIdSid: 'C1' }, here), null, 'השם תואם — Sid ישן לא דורס בחירה של המשתמש');
    assertEqual(await relinkRow('flows', { recipeId: 1, recipeName: 'כפול' }, here), null, 'שני מתכונים באותו שם — לא מנחשים');
    assertEqual((await relinkRow('activeLots', { supplierId: 3, supplierName: 'פוליבה' }, here)).supplierId, 9);
    assertEqual((await relinkRow('inventoryMovements', { productionRunId: 7, runBatchNumber: 'P-1' }, here)).productionRunId, 142);
    const run = { processAllocations: [{ id: 'a', productRunId: 142, productRunIdSid: 'R1', productBatchNumber: '2635401', kg: 5 }] };
    const fixed = await relinkRow('productionRuns', run, here);
    assertEqual(JSON.stringify(fixed.processAllocations), JSON.stringify([{ ...run.processAllocations[0], productRunId: 144 }]), 'שיוך שהגיע לפני האצווה — רק המספר משתנה');
    assertEqual(run.processAllocations[0].productRunId, 142, 'המקור לא השתנה');
    assertEqual((await relinkRow('runStepStates', { runId: 8, productionEntryIds: [71], productionEntryIdsSid: ['E70'] }, here)).productionEntryIds[0], 70);
    assertEqual((await relinkRow('products', { packagingItems: [{ materialId: 264, productsPer: 4, name: 'קרטון' }] }, here)).packagingItems[0].materialId, 5);
    assertEqual(await relinkRow('products', { packagingItems: [{ materialId: 264, productsPer: 4 }] }, here), null, 'בלי שם ובלי Sid — לא נוגעים');

    // הלוך ושוב
    const sent = await nestedRefsToCloud('flows', { recipeId: 15, recipeName: 'בצק שטרודל' }, { recipeId: 15, recipeName: 'בצק שטרודל' }, here);
    assertEqual(`${sent.recipeIdSid}|${sent.recipeId}`, 'C15|15', 'המספר נשאר למכשירים בגרסה ישנה');
    const got = await nestedRefsToLocal('flows', { recipeId: 88, recipeName: 'בצק שטרודל', recipeIdSid: 'C15' }, here);
    assertEqual(got.recipeId, 15);
    const old = await nestedRefsToLocal('flows', { recipeId: 88, recipeName: 'בצק שטרודל', recipeIdSid: 'C1' }, here);
    assertEqual(old.recipeId, 88, 'Sid שלא תואם לשם (עריכה בגרסה ישנה) — לא מתקבל');
  });

  test('רשימת אריזה שלא מזוהה במכשיר — לא מאפסת עלות, ושם הפריט נשמר (מגרסה 746)', async () => {
    const P = await import('../js/product-packaging.js?v=820');
    const { db } = await import('../js/db.js?v=820');
    const mat = await db.rawMaterials.add({ name: 'קרטון 746', unitPrice: 2.21 });
    const gone = mat + 100000;
    const add = (name, packagingCost, packagingItems) => db.products.add({ name, packagingCost, packagingItems });
    const ok = await add('תקין 746', 0.55, [{ materialId: mat, productsPer: 4 }]);
    const off = await add('סכום אחר 746', 2.02, [{ materialId: mat, productsPer: 4 }]);
    const broken = await add('שבור 746', 2.76, [{ materialId: mat, productsPer: 4 }, { materialId: gone, productsPer: 1 }]);
    try {
      let failed = '';
      try { await P.setProductsPackagingItems([broken], [{ materialId: gone }]); } catch (err) { failed = err.message; }
      assertOk(failed.includes('לא נמצא במכשיר'), 'שמירה נחסמת עם הסבר');
      await db.rawMaterials.update(mat, { unitPrice: 4 });
      await P.syncProductsPackagingForMaterial(mat);
      assertEqual((await db.products.get(broken)).packagingCost, 2.76, 'העלות השמורה לא נדרסה');
      assertEqual((await db.products.get(ok)).packagingCost, 1);
      await db.products.update(off, { packagingCost: 2.02 });
      await P.stampPackagingNames();
      assertEqual((await db.products.get(ok)).packagingItems[0].name, 'קרטון 746');
      assertEqual((await db.products.get(off)).packagingItems[0].name, undefined, 'הסכום לא תואם — לא מנחשים');
      assertEqual((await db.products.get(broken)).packagingItems[0].name, undefined);
    } finally {
      await db.products.bulkDelete([ok, off, broken]);
      await db.rawMaterials.delete(mat);
    }
  });

  test('אריזה של מוצר בק״ג — רושמים 4 יחידות בקרטון, והעלות נשמרת לק״ג (מגרסה 748)', async () => {
    const P = await import('../js/product-packaging.js?v=820');
    const H = await import('../js/product-price-history.js?v=820');
    const { db } = await import('../js/db.js?v=820');
    const carton = await db.rawMaterials.add({ name: 'קרטון 748', unitPrice: 2.4 });
    const mat = await db.rawMaterials.add({ name: 'ממרח 748', unitPrice: 6, packageWeightGrams: 1000 });
    const items = [{ materialId: carton, productsPer: 4 }];
    const old = await db.products.add({ name: 'גדול 748', priceUnit: 'kg', packagingCost: 0.6, packagingItems: items });
    const other = await db.products.add({ name: 'יחידה 748', priceUnit: 'unit', packagingCost: 0.6, packagingItems: items });
    for (const productId of [old, other]) await db.productPortionComponents.add({ productId, rawMaterialId: mat, weightGrams: 1500, sortOrder: 1 });
    const cost = async (id) => (await db.products.get(id)).packagingCost;
    try {
      await P.stampPackagingNames();
      assertEqual(`${await cost(old)}|${await cost(other)}`, '0.4|0.6', '0.60 ליחידה של 1.5 ק״ג = 0.40 לק״ג');
      const p = await db.products.get(old);
      assertEqual(`${p.packagingItems[0].name}|${p.packagingItems[0].productsPer}`, 'קרטון 748|4');
      assertEqual(H.productAtDate(p, '2026-01-01').packagingCost, 0.4, 'תיקון טעות — גם אחורה');
      const stampedAt = p.updatedAt;
      await P.stampPackagingNames();
      assertEqual(`${await cost(old)}|${(await db.products.get(old)).updatedAt}`, `0.4|${stampedAt}`, 'לא מתקן פעמיים');
      await db.rawMaterials.update(carton, { unitPrice: 4.8 });
      await P.syncProductsPackagingForMaterial(carton);
      assertEqual(`${await cost(old)}|${await cost(other)}`, '0.8|1.2', 'מחיר הקרטון השתנה');
      await P.setProductsPackagingItems([old, other], [{ materialId: carton, productsPer: 8 }]);
      assertEqual(`${await cost(old)}|${await cost(other)}`, '0.4|0.6', 'שמירה לכמה מוצרים — כל אחד לפי היחידה שלו');
    } finally {
      await db.productPortionComponents.where('productId').anyOf([old, other]).delete();
      await db.products.bulkDelete([old, other]);
      await db.rawMaterials.bulkDelete([carton, mat]);
    }
  });

  test('אריזה למוצר — כמה פריטים, קרטון ל-10, מתעדכן כשמחיר משתנה (מגרסה 668)', async () => {
    const P = await import('../js/product-packaging.js?v=820');
    const K = await import('../js/kitchen-db.js?v=820');
    const { db } = await import('../js/db.js?v=820');
    const base = await db.rawMaterials.add({ name: 'תחתית 668', unitPrice: 0.73 });
    const lid = await db.rawMaterials.add({ name: 'מכסה 668', unitPrice: 1.29 });
    const carton = await db.rawMaterials.add({ name: 'קרטון 668', unitPrice: 3 });
    const cat = await db.categories.add({ name: 'קטגוריה 668' });
    const p1 = await db.products.add({ name: 'מוצר א 668', categoryId: cat, packagingCost: 0, updatedAt: '2020-01-01T00:00:00' });
    const p2 = await db.products.add({ name: 'מוצר ב 668', categoryId: cat, packagingCost: 0 });
    try {
      assertEqual(P.sanitizePackagingItems([{ materialId: base }, { materialId: base, productsPer: 3 }, { materialId: 'x' }]).length, 1, 'בלי כפולים ובלי שורות לא תקינות');
      assertEqual(P.sanitizePackagingItems([{ materialId: base }])[0].productsPer, 1, 'ברירת מחדל 1');
      const items = [{ materialId: base, productsPer: 1 }, { materialId: lid }, { materialId: carton, productsPer: 10 }];
      const res = await P.setProductsPackagingItems([p1, p2], items);
      assertEqual(res.total, 2.32, '0.73 + 1.29 + 3÷10');
      for (const id of [p1, p2]) {
        const p = await db.products.get(id);
        assertEqual(Number(p.packagingCost), 2.32);
        assertEqual(p.packagingItems.length, 3);
      }
      assertOk(String((await db.products.get(p1)).updatedAt) > '2025', 'updatedAt — מגיע לכל המכשירים');
      // מחיר הקרטון עולה → כל המוצרים מתעדכנים
      await K.setRawMaterialPrice(carton, 5, '2099-01-01');
      assertEqual(Number((await db.products.get(p1)).packagingCost), 2.52, 'קרטון ₪5 ÷ 10');
      assertEqual(Number((await db.products.get(p2)).packagingCost), 2.52);
      // רשימה ריקה — עלות ידנית לא נמחקת
      await db.products.update(p2, { packagingCost: 9 });
      await P.setProductsPackagingItems([p2], []);
      assertEqual(Number((await db.products.get(p2)).packagingCost), 9, 'ניקוי רשימה לא מוחק עלות ידנית');
    } finally {
      await db.rawMaterialPriceHistory.where('rawMaterialId').anyOf([base, lid, carton]).delete();
      await db.rawMaterials.bulkDelete([base, lid, carton]);
      await db.products.bulkDelete([p1, p2]);
      await db.categories.delete(cat);
    }
  });

  test('סריקה — מק״ט אחר נכנס כשורה נפרדת, אותו מק״ט רק מתעדכן (מגרסה 667)', async () => {
    const S = await import('../js/invoice-scan-db.js?v=820');
    const M = await import('../js/invoice-match.js?v=820');
    const { db } = await import('../js/db.js?v=820');
    const sup = await db.suppliers.add({ name: 'ספק מק״טים 667' });
    const scat = await db.supplierCategories.add({ name: 'גלם בדיקה 667' });
    const id = await db.rawMaterials.add({ name: 'קמח 667', supplierId: sup, supplierCategoryId: scat, sku: 'A1', unitPrice: 100, packageWeightGrams: 10000, synonyms: [], updatedAt: '2020-01-01T00:00:00' });
    try {
      // מק״ט חדש — שורה נוספת עם משקל, שם ומחיר משלה; הראשי לא משתנה
      const b1 = { action: 'link', materialId: id, supplierCategoryId: scat, name: 'קמח מיוחד 5 ק״ג', sku: 'B2', unitPrice: 60, priceBasis: 'per_package', packageWeightKg: 5 };
      await S.applyInvoiceLine(b1, { supplierId: sup });
      let m = await db.rawMaterials.get(id);
      assertEqual(Number(m.unitPrice), 100, 'המחיר הראשי לא השתנה');
      assertEqual(m.skuVariants.length, 1);
      assertEqual(`${m.skuVariants[0].sku}|${m.skuVariants[0].packageWeightGrams}|${m.skuVariants[0].unitPrice}`, 'B2|5000|60');
      assertOk(String(m.skuVariants[0].invoiceName).includes('קמח מיוחד'), 'שם מסחרי נשמר');
      assertOk(String(m.updatedAt) > '2025', 'updatedAt התעדכן');
      // אותו מק״ט, מחיר חדש — ההשוואה מול המק״ט עצמו, והוא מתעדכן
      const b2 = { ...b1, unitPrice: 70 };
      const cmp = M.compareInvoicePrice(b2, m);
      assertEqual(cmp.status, 'mismatch', 'השוואה מול 60 של המק״ט');
      assertEqual(M.compareInvoicePrice(b1, m).status, 'match', '60 מול 60 — תואם');
      await db.rawMaterials.update(id, { updatedAt: '2020-01-01T00:00:00' });
      await S.applyInvoiceLine({ ...b2, price: cmp }, { supplierId: sup, updatePrice: true });
      m = await db.rawMaterials.get(id);
      assertEqual(m.skuVariants.length, 1, 'לא נוספה שורה כפולה');
      assertEqual(Number(m.skuVariants[0].unitPrice), 70, 'מחיר המק״ט עודכן');
      assertEqual(Number(m.unitPrice), 100, 'הראשי עדיין 100');
      assertOk(String(m.updatedAt) > '2025', 'עדכון מק״ט מגיע לכל המכשירים');
    } finally {
      await db.rawMaterialPriceHistory.where('rawMaterialId').equals(id).delete();
      await db.rawMaterials.delete(id);
      await db.suppliers.delete(sup);
      await db.supplierCategories.delete(scat);
    }
  });

  test('סריקה — חומר חדש עם מחיר לק״ג בלי אריזה נשמר עם המחיר, לא ₪0 (מגרסה 666)', async () => {
    const S = await import('../js/invoice-scan-db.js?v=820');
    const K = await import('../js/kitchen-db.js?v=820');
    const { db } = await import('../js/db.js?v=820');
    const sup = await db.suppliers.add({ name: 'ספק תמציות 666' });
    let id = null;
    try {
      const res = await S.applyInvoiceLine({ action: 'create', name: 'ארומה בדיקה 666', unit: 'ק"ג', unitPrice: 105, priceBasis: 'per_kg', packageWeightKg: null }, { supplierId: sup });
      id = res.materialId;
      const m = await db.rawMaterials.get(id);
      assertEqual(Number(m.unitPrice), 105, 'המחיר מהסריקה נשמר');
      assertEqual(K.getMaterialPurchasePricePerKg(m), 105, '₪105 לק״ג');
    } finally {
      if (id) {
        await db.rawMaterialPriceHistory.where('rawMaterialId').equals(id).delete();
        await db.rawMaterials.delete(id);
      }
      await db.suppliers.delete(sup);
    }
  });

  test('איחוד — מחיר מאריזה בגודל אחר מומר לאריזה של הראשי (מגרסה 665)', async () => {
    const K = await import('../js/kitchen-db.js?v=820');
    const { db } = await import('../js/db.js?v=820');
    const sup = await db.suppliers.add({ name: 'ספק ביצים 665' });
    const keep = await db.rawMaterials.add({ name: 'ביצים 665', supplierId: sup, unitPrice: 31, packageWeightGrams: 2000, synonyms: [] });
    const drop = await db.rawMaterials.add({ name: 'ביצים 10 קג 665', supplierId: sup, unitPrice: 155, packageWeightGrams: 10000, synonyms: [] });
    const h = await db.rawMaterialPriceHistory.add({ rawMaterialId: drop, price: 145, effectiveDate: '2026-01-01', createdAt: new Date().toISOString() });
    try {
      await K.mergeSelectedRawMaterials(keep, [drop]);
      const k = await db.rawMaterials.get(keep);
      assertEqual(Number(k.packageWeightGrams), 2000, 'האריזה של הראשי נשארת');
      assertEqual(K.getMaterialPurchasePricePerKg(k), 15.5, 'מחיר לק״ג נשאר נכון');
      const hist = await db.rawMaterialPriceHistory.where('rawMaterialId').equals(keep).toArray();
      assertOk(hist.every((x) => Number(x.price) < 40), `כל ההיסטוריה בגודל האריזה של הראשי: ${hist.map((x) => x.price).join(',')}`);
      assertOk(hist.some((x) => Number(x.price) === 29), 'היסטוריה ישנה הומרה (145 ל-10 ק״ג → 29 ל-2 ק״ג)');
    } finally {
      await db.rawMaterialPriceHistory.where('rawMaterialId').anyOf([keep, drop]).delete();
      await db.rawMaterials.bulkDelete([keep, drop]);
      await db.suppliers.delete(sup);
    }
  });

  test('קבוצות במחסן — הצעה, שיוך, עריכה (מגרסה 662)', async () => {
    const G = await import('../js/material-groups.js?v=820');
    const { db } = await import('../js/db.js?v=820');
    const groups = G.defaultMaterialGroups();
    const sug = (n, o) => G.suggestMaterialGroup(n, groups, o)?.name || null;
    assertEqual(sug('ממרח שוקולד'), 'ממרחים');
    assertEqual(sug('מזרה סוכריות ארוך מקרונים'), 'שוקולד וקישוטים');
    assertEqual(sug('שמנת מתוקה'), 'חלב וביצים');
    assertEqual(sug('מחית תפוח ללא סוכר'), 'מליות, ריבות וקרמים');
    assertEqual(sug('פרימקס'), 'מוצרים מוכנים ותערובות');
    assertEqual(sug('אבלט'), 'משפרים ותוספי אפייה');
    assertEqual(sug('נייר אפיה 60/40'), 'נייר אפייה');
    assertEqual(sug('שק זילוף'), 'חד-פעמי וכפפות');
    assertEqual(sug('ברקת נקקה רצפות', { roles: ['cleaning'] }), 'חומרי ניקוי');
    assertEqual(sug('סוכר וניל'), 'סוכרים וממתיקים');
    // ניקוי רשימה: שם ריק נזרק, מזהה כפול מקבל חדש, סדר רציף לכל סוג
    const clean = G.sanitizeMaterialGroups([
      { id: 'a', name: 'ב', role: 'raw', sortOrder: 5 }, { id: 'a', name: 'א', role: 'raw', sortOrder: 1 },
      { id: 'c', name: '  ', role: 'raw' }, { id: 'd', name: 'קרטון', role: 'packaging', sortOrder: 9 },
    ]);
    assertEqual(clean.map((g) => `${g.name}:${g.sortOrder}`).join(','), 'א:1,ב:2,קרטון:1');
    assertOk(new Set(clean.map((g) => g.id)).size === 3, 'מזהים ייחודיים');

    const before = await db.settings.get(G.MATERIAL_GROUPS_KEY);
    // השיוך האוטומטי עובר על כל המחסן — שומרים את המצב של כל החומרים ומחזירים בסוף
    const PACK_KEYS = ['packagingKind', 'packUnitsCount', 'packProductsPerUnit', 'packLinkedProductId', 'packLinkedCategoryId'];
    const matsBefore = (await db.rawMaterials.toArray()).map((m) => ({
      id: m.id, groupId: m.groupId, groupRole: m.groupRole, supplierCategoryId: m.supplierCategoryId,
      ...Object.fromEntries(PACK_KEYS.map((k) => [k, m[k]])),
    }));
    const catsBefore = new Set((await db.supplierCategories.toArray()).map((c) => c.id));
    const cat = await db.supplierCategories.add({ name: 'חומרי גלם בדיקה 662', sortOrder: 99 });
    const s1 = await db.suppliers.add({ name: 'ספק א 662' });
    const s2 = await db.suppliers.add({ name: 'ספק ב 662' });
    const m1 = await db.rawMaterials.add({ name: 'נייר אפיה 662', supplierId: s1, supplierCategoryId: cat, unitPrice: 1 });
    const m1b = await db.rawMaterials.add({ name: 'נייר אפיה 662', supplierId: s2, supplierCategoryId: cat, unitPrice: 1 });
    const m2 = await db.rawMaterials.add({ name: 'חומר מוזר 662', supplierCategoryId: cat, updatedAt: '2020-01-01T00:00:00' });
    try {
      await db.settings.delete(G.MATERIAL_GROUPS_KEY);
      const list = await G.ensureMaterialGroups();
      assertOk(list.length >= 20, 'רשימת ברירת מחדל נוצרה');
      const res = await G.autoAssignMaterialGroups();
      assertOk(res.assigned >= 1);
      const a = await db.rawMaterials.get(m1);
      const b = await db.rawMaterials.get(m1b);
      assertEqual(`${a.groupId}|${b.groupId}`, 'pkg-paper|pkg-paper', 'כל השורות של החומר באותה קבוצה');
      const pkgCat = (await db.supplierCategories.toArray()).find((c) => c.isPackaging);
      assertEqual(String(a.supplierCategoryId), String(pkgCat.id), 'עבר גם לאריזות');
      const K = await import('../js/kitchen-db.js?v=820');
      const catById = new Map((await db.supplierCategories.toArray()).map((c) => [String(c.id), c]));
      assertEqual(K.inferRawMaterialSupplierRole(a, catById), 'packaging', 'התיקון אחרי סנכרון לא מחזיר לחומרי גלם');
      assertEqual(K.inferRawMaterialSupplierRole({ name: 'שק זילוף', groupRole: 'cleaning' }, catById), 'cleaning');
      assertEqual(K.inferRawMaterialSupplierRole({ name: 'סבון כלים', groupRole: 'raw' }, catById), 'raw');
      assertEqual((await db.rawMaterials.get(m2)).groupId ?? null, null, 'בלי התאמה — נשאר בלי קבוצה');
      // העברה ידנית
      await G.assignMaterialGroup(m2, 'raw-spices');
      assertEqual((await db.rawMaterials.get(m2)).groupId, 'raw-spices');
      // חותמת זמן חדשה — אחרת הענן מקבל את הזמן הישן ומכשירים אחרים לא רואים את השינוי (תיקון 664)
      assertOk(String((await db.rawMaterials.get(m2)).updatedAt) > '2025', 'updatedAt התעדכן');
      // מחיקת קבוצה בעריכה — החומר חוזר ל«בלי קבוצה»
      const edited = list.filter((g) => g.id !== 'raw-spices').map((g) => (g.id === 'raw-flour' ? { ...g, name: 'קמחים' } : g));
      const saved = await G.saveMaterialGroups(edited);
      assertEqual(saved.cleared >= 1, true);
      assertEqual((await db.rawMaterials.get(m2)).groupId ?? null, null);
      assertEqual((await G.getMaterialGroups()).find((g) => g.id === 'raw-flour').name, 'קמחים');
      // קבוצה שעוברת סוג — החומרים שלה עוברים איתה
      const toRaw = saved.groups.map((g) => (g.id === 'pkg-paper' ? { ...g, role: 'raw' } : g));
      await G.saveMaterialGroups(toRaw);
      const a2 = await db.rawMaterials.get(m1);
      assertEqual(a2.groupRole, 'raw');
      assertOk(String(a2.supplierCategoryId) !== String(pkgCat.id), 'יצא מאריזות');
      // חלוקה לתצוגה — «בלי קבוצה» ראשון
      const split = G.splitByMaterialGroups([{ groupId: 'pkg-paper' }, {}], saved.groups);
      assertEqual(split.map((x) => x.group?.id || 'none').join(','), 'none,pkg-paper');
    } finally {
      if (before) await db.settings.put(before); else await db.settings.delete(G.MATERIAL_GROUPS_KEY);
      await db.rawMaterials.bulkDelete([m1, m1b, m2]);
      for (const { id, ...rest } of matsBefore) await db.rawMaterials.update(id, rest);
      const extraCats = (await db.supplierCategories.toArray()).filter((c) => !catsBefore.has(c.id) && c.id !== cat).map((c) => c.id);
      if (extraCats.length) await db.supplierCategories.bulkDelete(extraCats);
      await db.suppliers.bulkDelete([s1, s2]);
      await db.supplierCategories.delete(cat);
    }
  });

  test('ספקים — חומרים ואצוות בלי ספק: רשימה ושיוך (מגרסה 660)', async () => {
    const K = await import('../js/kitchen-db.js?v=820');
    const { db } = await import('../js/db.js?v=820');
    const cat = await db.supplierCategories.add({ name: 'בדיקת-יתומים-660', sortOrder: 999 });
    const sup = await db.suppliers.add({ name: 'ספק בדיקה 660', categoryId: cat });
    const ghost = 987654;
    const m1 = await db.rawMaterials.add({ name: 'אריזה יתומה 660', supplierId: ghost, supplierCategoryId: cat, unitPrice: 1 });
    const m2 = await db.rawMaterials.add({ name: 'ביצים בלי ספק 660', supplierId: null, supplierCategoryId: cat, unitPrice: 155 });
    const m3 = await db.rawMaterials.add({ name: 'מים 660', supplierId: null, supplierCategoryId: cat, unitPrice: 0 });
    const m4 = await db.rawMaterials.add({ name: 'ביצים בלי ספק 660', supplierId: sup, supplierCategoryId: cat, unitPrice: 150 });
    const lot = await db.activeLots.add({ supplierId: ghost, supplierName: 'ספק בדיקה 660', rawMaterialId: m1 });
    try {
      const r = await K.listItemsWithoutSupplier();
      const names = r.materials.map((m) => m.name);
      assertOk(names.includes('אריזה יתומה 660') && names.includes('ביצים בלי ספק 660'));
      assertOk(!names.includes('מים 660'), 'חומר בלי מחיר ובלי ספק (מים) לא מוצג');
      assertOk(r.lots.some((l) => l.id === lot));
      await K.assignMaterialSupplier(m1, sup);
      assertEqual((await db.rawMaterials.get(m1)).supplierId, sup);
      let err = '';
      try { await K.assignMaterialSupplier(m2, sup); } catch (e) { err = e.message; }
      assertOk(err.includes('כבר יש'), 'לא יוצר שני חומרים באותו שם אצל אותו ספק');
      await K.assignLotSupplier(lot, sup);
      assertEqual(`${(await db.activeLots.get(lot)).supplierId}|${(await db.activeLots.get(lot)).supplierName}`, `${sup}|ספק בדיקה 660`);
      const after = await K.listItemsWithoutSupplier();
      assertOk(!after.materials.some((m) => m.id === m1) && !after.lots.some((l) => l.id === lot));
    } finally {
      await db.activeLots.delete(lot);
      await db.rawMaterials.bulkDelete([m1, m2, m3, m4]);
      await db.suppliers.delete(sup);
      await db.supplierCategories.delete(cat);
    }
  });

  test('ספקים וסריקה — זיהוי ספק, מיזוג כפולים, חומר מספק אחר, משקל אריזה (מגרסה 658)', async () => {
    const M = await import('../js/invoice-match.js?v=820');
    const K = await import('../js/kitchen-db.js?v=820');
    const S = await import('../js/invoice-scan-db.js?v=820');
    const { db } = await import('../js/db.js?v=820');
    // זיהוי: בע״מ, מקף, שנה בסוגריים, אות אחת
    const sups = [{ id: 1, name: 'פלחפוח' }, { id: 2, name: 'פלסטווק' }, { id: 3, name: 'מים' }];
    assertEqual(M.suggestSupplierMatches('פלפוח בע״מ', sups)[0]?.supplier.id, 1);
    assertEqual(M.suggestSupplierMatches('פלסטו-ווק (1990) בע״מ', sups)[0]?.supplier.id, 2);
    assertEqual(M.suggestSupplierMatches('חומרים כימיים', sups).length, 0, 'שם קצר לא נתפס בתוך מילה');
    assertEqual(M.suggestSupplierMatches('קפה עלית', [{ id: 9, name: 'שטראוס', synonyms: ['קפה עלית'] }])[0]?.supplier.id, 9, 'כינוי');
    const plan = M.planSupplierUpdateFromInvoice({ name: 'פלחפוח', phone: '050' }, { name: 'פלפוח בע״מ', vatId: '512218710', phone: '03' });
    assertEqual(`${plan.name}|${plan.synonyms.join()}|${plan.vatId}|${plan.phone ?? ''}`, 'פלפוח בע״מ|פלחפוח|512218710|', 'שם מקצועי, השם הקודם ככינוי, טלפון קיים לא נדרס');
    assertEqual(M.findDuplicateSupplierPairs([{ id: 7, name: 'פלחפוח' }, { id: 21, name: 'פלפוח בע״מ', vatId: '1' }, { id: 5, name: 'לויאני' }]).map((p) => `${p.keep.id}>${p.drop.id}`).join(), '7>21');
    // ברירת מחדל לעדכון מחיר
    assertEqual(M.defaultInvoicePriceUpdate({ status: 'mismatch', invoicePerKg: 15.5, storedPerKg: 14.5 }).updatePrice, true);
    assertEqual(M.defaultInvoicePriceUpdate({ status: 'mismatch', invoicePerKg: 15.5, storedPerKg: 77.5 }).suspicious, true);

    const cat = await db.supplierCategories.add({ name: 'בדיקת-ספקים-658', sortOrder: 999 });
    const a = await db.suppliers.add({ name: 'בדיקה פלחפוח', categoryId: cat, phone: '050' });
    const b = await db.suppliers.add({ name: 'בדיקה פלפוח בע״מ', categoryId: cat, vatId: '512218710', phone: '03' });
    const matIds = [];
    const scanIds = [];
    try {
      // אריזה אחרת בחשבונית → האריזה מתעדכנת יחד עם המחיר, המחיר לק״ג נשאר
      const egg = await K.addRawMaterial({ supplierCategoryId: cat, name: 'ביצי בדיקה 658', unitPrice: 155, packageWeightGrams: 10000, supplierId: a });
      matIds.push(egg);
      await S.applyInvoiceLine({ action: 'link', materialId: egg, name: 'מעורב 2 ק״ג', unitPrice: 15.5, priceBasis: 'per_kg', packageWeightKg: 2, upgrade: { packageWeightGrams: 2000 } }, { supplierId: a, categories: [] });
      let m = await db.rawMaterials.get(egg);
      assertEqual(`${m.unitPrice}/${m.packageWeightGrams}`, '31/2000', 'המחיר לק״ג נשאר 15.5');
      assertEqual(M.planInvoicePackUpdate({ packageWeightKg: 2, unitPrice: 15.5, priceBasis: 'per_kg' }, { packageWeightGrams: 2000, unitPrice: 31 }), null, 'אותה אריזה — אין שינוי');
      assertEqual(M.planInvoicePackUpdate({ packageWeightKg: 25, unitPrice: 15.5, priceBasis: 'per_kg' }, { unitPrice: 31 }), null, 'בלי אריזה שמורה — המילוי הרגיל');
      assertEqual(M.extractUnitsPerPackageFromName("קופסה 400 יח' בקרטון"), 400);
      assertEqual(M.extractUnitsPerPackageFromName('שקית 30X40'), null, 'מידות — לא יחידות');
      assertEqual(M.planInvoiceUnitsUpdate({ unitsPerPackage: 300, unitPrice: 105, priceBasis: 'per_package' }, { packUnitsCount: 300, unitPrice: 105 }), null, 'אותה כמות — אין שינוי');
      assertEqual(M.planInvoiceUnitsUpdate({ unitsPerPackage: 400, unitPrice: 200, priceBasis: 'per_package', price: { status: 'mismatch' } }, { packUnitsCount: 300, unitPrice: 105 }, { usePrice: false }).unitPrice, 140, 'בלי עדכון מחיר — המחיר ליחידה נשמר');
      // חשבונית של ספק ב׳ על חומר של ספק א׳ → שורה חדשה לספק ב׳, המחיר של א׳ לא נדרס
      const res = await S.applyInvoiceLine({ action: 'link', materialId: egg, name: 'מעורב 10 ק״ג', unitPrice: 16, priceBasis: 'per_kg', packageWeightKg: 10, updatePrice: true, price: { status: 'mismatch' } }, { supplierId: b, categories: [], updatePrice: true, invoiceDate: '2026-12-10' });
      matIds.push(res.materialId);
      assertOk(res.materialId !== egg && res.movedToSupplierOffer?.created, 'נפתחה שורה לספק ב׳');
      const offer = await db.rawMaterials.get(res.materialId);
      assertEqual(`${offer.name}|${offer.supplierId}|${offer.unitPrice}|${offer.packageWeightGrams}`, `ביצי בדיקה 658|${b}|160|10000`);
      assertEqual((await db.rawMaterials.get(egg)).unitPrice, 31, 'המחיר של ספק א׳ לא השתנה');
      assertEqual((await db.rawMaterialPriceHistory.where('rawMaterialId').equals(offer.id).first()).effectiveDate, '2026-12-10');
      const again = await S.applyInvoiceLine({ action: 'link', materialId: egg, name: 'מעורב 10 ק״ג', unitPrice: 16, priceBasis: 'per_kg', packageWeightKg: 10 }, { supplierId: b, categories: [] });
      assertEqual(again.materialId, offer.id, 'בפעם השנייה — אותה שורה, בלי כפילות');
      // תיקון שיוך ישן
      const scan = await db.invoiceScans.add({ supplierId: b, supplierName: 'פלפוח', invoiceDate: '2026-11-30', invoiceNumber: 'T1' });
      scanIds.push(scan);
      const sugar = await K.addRawMaterial({ supplierCategoryId: cat, name: 'סוכר בדיקה 658', unitPrice: 76.25, packageWeightGrams: 25000, supplierId: a });
      matIds.push(sugar);
      const lineId = await db.invoiceScanLines.add({ scanId: scan, materialId: sugar, name: 'סוכר בשק', unitPrice: 3.2, priceBasis: 'per_kg', packageWeightKg: 25, action: 'link', status: 'applied' });
      const cross = (await S.listCrossSupplierScanLines()).filter((c) => c.lineId === lineId);
      assertEqual(cross.length, 1);
      const moved = await S.moveScanLineToSupplierOffer(lineId);
      matIds.push(moved.offerId);
      assertEqual((await db.invoiceScanLines.get(lineId)).materialId, moved.offerId);
      assertEqual(`${(await db.rawMaterials.get(moved.offerId)).unitPrice}/${(await db.rawMaterials.get(sugar)).unitPrice}`, '80/76.25');
      assertEqual((await S.listCrossSupplierScanLines()).filter((c) => c.lineId === lineId).length, 0);
      // מיזוג: א׳ נשאר (מזהה), שם מקצועי מב׳, השם הקודם ככינוי, חומרים וסריקות עוברים
      const r = await K.mergeSuppliers(a, b);
      const kept = await db.suppliers.get(a);
      assertEqual(`${kept.name}|${kept.synonyms.join()}|${kept.vatId}|${kept.phone}`, 'בדיקה פלפוח בע״מ|בדיקה פלחפוח|512218710|050');
      assertEqual(await db.suppliers.get(b), undefined, 'הכפול נמחק');
      assertEqual((await db.invoiceScans.get(scan)).supplierId, a);
      assertEqual((await db.rawMaterials.get(offer.id)).supplierId, a);
      assertOk(r.materials >= 2 && r.scans === 1);
      await db.invoiceScanLines.delete(lineId);
    } finally {
      for (const id of matIds) {
        await db.rawMaterialPriceHistory.where('rawMaterialId').equals(id).delete();
        await db.rawMaterials.delete(id);
      }
      for (const id of scanIds) await db.invoiceScans.delete(id);
      await db.suppliers.bulkDelete([a, b]);
      await db.supplierCategories.delete(cat);
    }
  });

  test('היסטוריית מחירים — מחיקת מחיר שגוי לא משנה את מחיר החומר (מגרסה 657)', async () => {
    const K = await import('../js/kitchen-db.js?v=820');
    const { db } = await import('../js/db.js?v=820');
    const id = await db.rawMaterials.add({ name: 'גבינת בדיקת היסטוריה', unitPrice: 0, packageWeightGrams: 10000 });
    try {
      await K.addRawMaterialPriceEntry(id, { price: 160, effectiveDate: '2026-10-01' });
      const bad = await K.addRawMaterialPriceEntry(id, { price: 1741, effectiveDate: '2026-11-24' });
      const cur = await K.addRawMaterialPriceEntry(id, { price: 174.1, effectiveDate: '2026-12-14' });
      assertEqual((await db.rawMaterials.get(id)).unitPrice, 174.1);
      await K.deletePriceHistoryEntry(bad);
      const left = (await K.getPriceHistory(id)).map((h) => h.price).join();
      assertEqual(left, '174.1,160', 'רק המחיר השגוי נמחק');
      assertEqual((await db.rawMaterials.get(id)).unitPrice, 174.1, 'מחיר החומר לא השתנה');
      let err = '';
      try { await K.deletePriceHistoryEntry(cur); } catch (e) { err = e.message; }
      assertOk(err.includes('המחיר הנוכחי'), 'אי אפשר למחוק את המחיר הנוכחי');
      err = '';
      try { await K.deletePriceHistoryEntry(bad); } catch (e) { err = e.message; }
      assertOk(err.includes('כבר נמחק'), 'מחיקה כפולה נחסמת');
      assertEqual((await K.getPriceHistory(id)).length, 2);
    } finally {
      await db.rawMaterialPriceHistory.where('rawMaterialId').equals(id).delete();
      await db.rawMaterials.delete(id);
    }
  });

  test('חומר גלם — מחיר לאחר עיבוד ⇄ אחוז ומשקל שאבדו; שינוי מחיר קנייה שומר על היחס', async () => {
    const K = await import('../js/kitchen-db.js?v=820');
    const { db } = await import('../js/db.js?v=820');
    const loss = K.materialProcessingLoss({ unitPrice: 100, packageWeightGrams: 10000, processedPricePerKg: 17.65 });
    assertEqual(`${loss.yieldPct}/${loss.lossPct}/${loss.keptGramsPerKg}/${loss.lostGramsPerKg}`, '56.66/43.34/567/433');
    const id = await db.rawMaterials.add({ name: 'תפוחי בדיקת עיבוד', unitPrice: 100, packageWeightGrams: 10000 });
    try {
      await K.updateRawMaterial(id, { processedPricePerKg: 17.65 });
      let m = await db.rawMaterials.get(id);
      assertEqual(m.processedYieldPct, 56.66, 'נשמר יחס');
      assertEqual(K.getMaterialProcessedPricePerKg(m), 17.65);
      assertEqual(K.getMaterialEffectivePricePerKg(m), 17.65, 'המתכון לוקח מחיר אחרי עיבוד');
      // מחיר קנייה עולה ל-₪12 לק״ג — היחס נשאר, המחיר לאחר עיבוד עולה
      await db.rawMaterials.update(id, { unitPrice: 120 });
      m = await db.rawMaterials.get(id);
      assertEqual(K.getMaterialProcessedPricePerKg(m), 21.18);
      assertEqual(K.materialProcessingLoss(m).lossPct, 43.34);
      // דרך טופס: מחיר קנייה השתנה ומחיר העיבוד נשאר כמו שהוצג → היחס נשמר
      await K.updateRawMaterial(id, { unitPrice: 150, packageWeightGrams: 10000, processedPricePerKg: 21.18 });
      m = await db.rawMaterials.get(id);
      assertEqual(m.processedYieldPct, 56.66);
      assertEqual(K.getMaterialProcessedPricePerKg(m), 26.47, '₪15 ÷ 56.66%');
      // מחיר קנייה ומחיר עיבוד משתנים יחד → היחס לפי המחיר החדש
      await K.updateRawMaterial(id, { unitPrice: 200, packageWeightGrams: 10000, processedPricePerKg: 40 });
      assertEqual((await db.rawMaterials.get(id)).processedYieldPct, 50, '₪20 ÷ ₪40');
      await K.updateRawMaterial(id, { unitPrice: 150, packageWeightGrams: 10000, processedPricePerKg: 30 });
      // שינוי מחיר לאחר עיבוד → יחס חדש
      await K.updateRawMaterial(id, { processedPricePerKg: 30 });
      m = await db.rawMaterials.get(id);
      assertEqual(m.processedYieldPct, 50, '₪15 ÷ ₪30 = 50%');
      assertEqual(K.materialProcessingLoss(m).lostGramsPerKg, 500);
      await K.updateRawMaterial(id, { processedPricePerKg: '' });
      m = await db.rawMaterials.get(id);
      assertEqual(`${m.processedYieldPct}/${m.processedPricePerKg}`, 'null/null', 'מחיקה מנקה את שניהם');
    } finally {
      await db.rawMaterialPriceHistory?.where?.('rawMaterialId')?.equals?.(id)?.delete?.();
      await db.rawMaterials.delete(id);
    }
  });

  test('תזרים חומר — תפוחים מבושלים במקום התפוחים שבמתכון (מגרסה 787)', async () => {
    const { db } = await import('../js/db.js?v=820');
    const P = await import('../js/process-materials.js?v=820');
    const X = await import('../js/process-materials-math.js?v=820');
    const UI = await import('../js/screens/process-materials-ui.js?v=820');
    const rec = (id, name) => ({ id, name, kind: 'recipe' });
    const pick = (name, rows, materials = []) => X.suggestPullTarget({ id: 9, name, materials }, rows)?.name ?? null;
    assertEqual(pick('תפוחים מבושלים', [rec('a', 'מלית תפוחים'), rec('b', 'מחית תפוח'), rec('c', 'תפוחים')]), 'תפוחים');
    assertEqual(pick('פירה', [rec('a', 'תפו"א'), rec('b', 'מלח')], [{ name: 'תפו״א' }]), 'תפו"א', 'לפי החומר היחיד בתזרים');
    assertEqual(pick('בצק עלים', [rec('a', 'קמח'), rec('b', 'מלח')], [{ name: 'קמח' }, { name: 'מלח' }]), null, 'לא ברור — שואלים');

    const gid = await db.categoryGroups.add({ name: 'קבוצת 787', sortOrder: 99 });
    const rid = await db.recipes.add({ name: 'מילוי 787', categoryId: 1 });
    await db.recipeIngredients.bulkAdd([
      { recipeId: rid, name: 'תפוחים787', quantity: 103.6, unit: 'ק"ג', sortOrder: 1 },
      { recipeId: rid, name: 'סוכר787', quantity: 15, unit: 'ק"ג', sortOrder: 2 },
    ]);
    const flowIds = []; const runIds = [];
    try {
      const cooked = await P.createProcessFlow({ name: 'תפוחים787 מבושלים', categoryGroupId: gid });
      const fill = await P.createProcessFlow({ name: 'מילוי 787', recipeId: rid, categoryGroupId: gid });
      flowIds.push(cooked, fill);
      await P.addProcessStep(cooked, { name: 'ערבוב', processType: 'mix' });
      await P.addProcessStep(fill, { name: 'ערבוב', processType: 'mix' });
      const src = await P.startProcessRun({ flowId: cooked });
      const run = await P.startProcessRun({ flowId: fill });
      runIds.push(src, run);
      await P.saveProcessWeights(src, { inputKg: 917.6, outputKg: 917.6, confirmed: true });
      // בדיוק המצב של יוגב: שורה נפרדת ומשיכה ידנית
      await P.addProcessMaterial(fill, { kind: 'process', name: 'תפוחים787 מבושלים', sourceFlowId: cooked, sourceFlowName: 'תפוחים787 מבושלים' });
      await P.pullProcessMaterial({ consumerRunId: run, sourceRunId: src, kg: 621.6 });
      const get = (id) => db.productionRuns.get(id);
      const needs = async () => (await P.processStockNeeds(await get(run))).map((n) => `${n.name}:${n.qty}`).join();
      assertEqual(await needs(), 'תפוחים787:103.6,סוכר787:15', 'לפני: התפוחים יורדים שוב');
      const flows = await P.listProcessFlows();
      const [double] = X.findPullDoubles(await db.flows.get(fill), flows);
      assertEqual(double?.targetName, 'תפוחים787', 'הכפילות מזוהה');
      assertOk((await UI.processStationParts(await get(run))).sections[0].body.includes('pm-run-fix-double'), 'אפשר לתקן מתוך האצווה');

      await P.setProcessMaterialPull(fill, double.targetId, double.sourceFlowId);
      const flow = await db.flows.get(fill);
      assertEqual(flow.materials.filter((m) => m.kind === 'process').length, 0, 'נשארה שורה אחת');
      assertEqual(X.findPullDoubles(flow, flows).length, 0);
      let r = await get(run);
      assertEqual(`${r.recipeMultiplier}|${r.processPulls.length}|${P.processRemainingKg(await get(src))}`, '6|1|296', 'המשיכה נשמרה ו-6 מנות חושבו');
      assertEqual(await needs(), 'סוכר787:90', 'רק הסוכר יורד, ×6');
      assertEqual(await P.processAutoWeightKg(r), 711.6, '6 × 118.6 — התפוחים נספרים פעם אחת');
      let [plan] = await P.processRecipePulls(r);
      assertEqual(`${plan.neededKg}/${plan.pulledKg}/${plan.usableKg}`, '621.6/621.6/917.6');
      const card = UI.processScaleCardHTML(await P.processRecipeScale(r), [plan]);
      assertOk(card.includes('6 מנות') && card.includes('296 ק״ג'), 'ק״ג ← מנות ומה שנשאר');
      const station = await UI.processStationParts(r);
      assertOk(!station.sections[0].body.includes('תפוחים787'), 'לא מבקשים מספר מנה לתפוחים');

      // שינוי הכמות: אותה משיכה מתעדכנת
      await P.saveProcessRecipeMultiplier(run, { ingredientKey: plan.recipeIngredientId, quantity: 640 });
      r = await get(run);
      [plan] = await P.processRecipePulls(r);
      assertEqual(`${plan.pulledKg}|${r.processPulls.length}|${P.processRemainingKg(await get(src))}`, '640|1|277.6');
      assertOk(Math.abs(r.recipeMultiplier - 6.178) < 0.001);

      // «שניהם נכנסים» — בלי אזהרה
      await P.setProcessMaterialPull(fill, double.targetId, null);
      await P.addProcessMaterial(fill, { kind: 'process', asExtra: true, name: 'תפוחים787 מבושלים', sourceFlowId: cooked, sourceFlowName: 'תפוחים787 מבושלים' });
      assertEqual(X.findPullDoubles(await db.flows.get(fill), flows).length, 0);
    } finally {
      for (const id of runIds) { await db.runStepStates.where('runId').equals(id).delete(); await db.productionRuns.delete(id); }
      for (const id of flowIds) { await db.flowSteps.where('flowId').equals(id).delete(); await db.flows.delete(id); }
      await db.recipeIngredients.where('recipeId').equals(rid).delete();
      await db.recipes.delete(rid);
      await db.categoryGroups.delete(gid);
    }
  });

  test('תזרים חומר — תפוחים מבושלים: עלות מספק, משיכה לפי מחשבון יחס ושארית', async () => {
    const { db, completeRunStep } = await import('../js/db.js?v=820');
    const P = await import('../js/process-materials.js?v=820');
    const UI = await import('../js/screens/process-materials-ui.js?v=820');
    const gid = await db.categoryGroups.add({ name: 'קבוצת בדיקת תפוחים', sortOrder: 99 });
    const cocoa = await db.rawMaterials.add({ name: 'קקאו בדיקה', unitPrice: 50, packageWeightGrams: 1000 });
    const apple = await db.rawMaterials.add({ name: 'תפוחי בדיקה', unitPrice: 100, packageWeightGrams: 10000 });
    const ridA = await db.recipes.add({ name: 'מלית בדיקה עם סוכר', categoryId: 1 });
    const ridB = await db.recipes.add({ name: 'מלית בדיקה בלי סוכר', categoryId: 1 });
    await db.recipeIngredients.bulkAdd([
      { recipeId: ridA, name: 'תפוחי בדיקה', quantity: 100, unit: 'ק"ג', sortOrder: 1 },
      { recipeId: ridA, name: 'סוכר', quantity: 20, unit: 'ק"ג', sortOrder: 2 },
      { recipeId: ridB, name: 'תפוחי בדיקה', quantity: 100, unit: 'ק"ג', sortOrder: 1 },
      { recipeId: ridB, name: 'קינמון', quantity: 500, unit: 'גרם', sortOrder: 2 },
    ]);
    const flowIds = [];
    const runIds = [];
    try {
      const cooked = await P.createProcessFlow({ name: 'תפוחים מבושלים בדיקה', categoryGroupId: gid });
      flowIds.push(cooked);
      await P.addProcessStep(cooked, { name: 'בישול', processType: 'cook' });
      // קישור שגוי (כמו «תפוחים» ← «קקאו») מתוקן לפי השם
      await P.addProcessMaterial(cooked, { kind: 'supplier', name: 'תפוחי בדיקה', rawMaterialId: cocoa });
      // מסך שנפתח בבדיקה אחרת עלול לתקן ברקע רגע קודם — לכן בודקים את התוצאה ולא כמה תוקנו
      await P.repairProcessMaterialLinks();
      assertEqual((await db.flows.get(cooked)).materials[0].rawMaterialId, apple, 'מקושר לתפוחים');

      const src = await P.startProcessRun({ flowId: cooked });
      runIds.push(src);
      // ✓ על שלב עם שעה בדקות (בלי שניות) לא נחסם
      const r0 = await db.productionRuns.get(src);
      const hhmm = String(r0.startedAt).slice(11, 16);
      await completeRunStep(src, 0, { startedDate: String(r0.startedAt).slice(0, 10), startedTime: hhmm });
      const matId = (await db.flows.get(cooked)).materials[0].id;
      await P.saveProcessEndQuantity(src, { outputKg: 827, materialUses: [{ materialId: matId, name: 'תפוחי בדיקה', kg: 1500 }], confirmed: true });
      const srcRun = await db.productionRuns.get(src);
      assertEqual(srcRun.inputCost, 15000, '1500 ק״ג × ₪10');
      assertEqual(P.processRemainingKg(srcRun), 827);

      const fillA = await P.createProcessFlow({ name: 'מלית בדיקה א', recipeId: ridA, categoryGroupId: gid });
      const fillB = await P.createProcessFlow({ name: 'מלית בדיקה ב', recipeId: ridB, categoryGroupId: gid });
      flowIds.push(fillA, fillB);
      await P.addProcessStep(fillA, { name: 'ערבוב', processType: 'mix' });
      await P.addProcessStep(fillB, { name: 'ערבוב', processType: 'mix' });
      const appleRowA = (await db.flows.get(fillA)).materials.find((m) => m.name === 'תפוחי בדיקה');
      const appleRowB = (await db.flows.get(fillB)).materials.find((m) => m.name === 'תפוחי בדיקה');
      await P.setProcessMaterialPull(fillA, appleRowA.id, cooked);
      await P.setProcessMaterialPull(fillB, appleRowB.id, cooked);
      assertEqual((await db.flows.get(fillA)).materials.find((m) => m.id === appleRowA.id).pullFlowName, 'תפוחים מבושלים בדיקה');

      const runA = await P.startProcessRun({ flowId: fillA });
      runIds.push(runA);
      let scale = await P.processRecipeScale(await db.productionRuns.get(runA));
      const keyA = scale.ingredients.find((i) => i.name === 'תפוחי בדיקה').key;
      assertEqual(await P.saveProcessRecipeMultiplier(runA, { ingredientKey: keyA, quantity: 527 }), 5.27);
      let pulls = await P.processRecipePulls(await db.productionRuns.get(runA));
      assertEqual(`${pulls[0].pulledKg}/${pulls[0].availableKg}`, '527/300', 'נמשכו 527, נשארו 300');
      assertEqual(P.processRemainingKg(await db.productionRuns.get(src)), 300);
      scale = await P.processRecipeScale(await db.productionRuns.get(runA));
      const card = UI.processScaleCardHTML(scale, pulls);
      assertOk(card.includes('נשארו לך עוד') && card.includes('300 ק״ג'), 'מוצג כמה נשאר');

      // שינוי המנות — המשיכה מתעדכנת, לא נוספת
      await P.saveProcessRecipeMultiplier(runA, { ingredientKey: keyA, quantity: 500 });
      pulls = await P.processRecipePulls(await db.productionRuns.get(runA));
      assertEqual(`${pulls[0].pulledKg}/${pulls[0].availableKg}`, '500/327');
      await P.saveProcessRecipeMultiplier(runA, { ingredientKey: keyA, quantity: 527 });

      // יותר ממה שיש — נחסם ושום דבר לא משתנה
      const runB = await P.startProcessRun({ flowId: fillB });
      runIds.push(runB);
      const keyB = (await P.processRecipeScale(await db.productionRuns.get(runB))).ingredients.find((i) => i.name === 'תפוחי בדיקה').key;
      let blocked = false;
      try { await P.saveProcessRecipeMultiplier(runB, { ingredientKey: keyB, quantity: 400 }); } catch (e) { blocked = /במקרר יש רק 300/.test(e.message); }
      assertOk(blocked, 'אי אפשר למשוך יותר ממה שנשאר');
      assertEqual(P.processRemainingKg(await db.productionRuns.get(src)), 300);

      // «כל מה שנשאר»
      const cardB = UI.processScaleCardHTML(await P.processRecipeScale(await db.productionRuns.get(runB)), await P.processRecipePulls(await db.productionRuns.get(runB)));
      assertOk(cardB.includes('pm-pull-all') && cardB.includes('data-qty="300"'), 'כפתור «הכול»');
      assertEqual(await P.saveProcessRecipeMultiplier(runB, { ingredientKey: keyB, quantity: 300 }), 3);
      assertEqual(P.processRemainingKg(await db.productionRuns.get(src)), 0, 'התפוחים המבושלים נגמרו');
      const runBRow = await db.productionRuns.get(runB);
      assertEqual(runBRow.processPulls.length, 1);
      assertEqual((await P.processEndQuantityPreview(runBRow)).pullKg, 0, 'המשיכה כבר בתוך משקל המתכון');
    } finally {
      for (const id of runIds) {
        await db.runStepStates.where('runId').equals(id).delete();
        await db.productionRuns.delete(id);
      }
      for (const id of flowIds) {
        await db.flowSteps.where('flowId').equals(id).delete();
        await db.flows.delete(id);
      }
      await db.recipeIngredients.where('recipeId').anyOf([ridA, ridB]).delete();
      await db.recipes.bulkDelete([ridA, ridB]);
      await db.rawMaterials.bulkDelete([cocoa, apple]);
      await db.categoryGroups.delete(gid);
    }
  });

  test('תזרים חומר — משקל אוטומטי בסוף + שיוך מתוך «מנות» בלי כפילויות (מגרסה 650)', async () => {
    const { db, completeAllRunSteps } = await import('../js/db.js?v=820');
    const P = await import('../js/process-materials.js?v=820');
    const UI = await import('../js/screens/process-materials-ui.js?v=820');
    const gid = await db.categoryGroups.add({ name: 'קבוצת בדיקת 🥣', sortOrder: 99 });
    const rid = await db.recipes.add({ name: 'בצק בדיקת 🥣', categoryId: 1, portionWeightGrams: 3000 });
    await db.recipeIngredients.bulkAdd([
      { recipeId: rid, name: 'קמח', quantity: 10, unit: 'ק"ג', sortOrder: 1 },
      { recipeId: rid, name: 'מים', quantity: 5, unit: 'ליטר', sortOrder: 2 },
    ]);
    const productFlow = await db.flows.add({ name: 'מאפה בדיקת 🥣', categoryGroupId: gid });
    const presetId = await db.groupPortionPresets.add({ categoryGroupId: gid, name: 'בצק בדיקת 🥣', weight: 15, sourceRecipeId: rid });
    let fid = null;
    const runIds = [];
    try {
      fid = await P.createProcessFlow({ name: 'בצק בדיקת 🥣', recipeId: rid, categoryGroupId: gid });
      if (!(await db.flowSteps.where('flowId').equals(fid).count())) await P.addProcessStep(fid, { name: 'ללוש', processType: 'mix' });
      await P.updateProcessFlow(fid, { linkedProductFlowIds: [productFlow] });

      // 1) אצווה בלי משקל: שינוי מכפיל באמצע לא רושם משקל
      const doughA = await P.startProcessRun({ flowId: fid });
      runIds.push(doughA);
      await P.saveProcessRecipeMultiplier(doughA, { multiplier: 2 });
      assertEqual((await db.productionRuns.get(doughA)).outputKg, null, 'אין משקל לפני הסוף');

      // 2) סוף התהליך — משקל לבד: 15 ק״ג × 2 = 30
      await completeAllRunSteps(doughA);
      const saved = await UI.autoWeightIfProcessDone(doughA);
      let a = await db.productionRuns.get(doughA);
      assertEqual(`${a.inputKg}/${a.outputKg}/${a.outputAuto}`, '30/30/true', 'המתכון × 2');
      assertEqual(saved.outputKg, 30);
      assertEqual(await UI.autoWeightIfProcessDone(doughA), null, 'פעם שנייה לא משנה כלום');

      // 3) משקל שנרשם ביד לא נדרס
      const doughB = await P.startProcessRun({ flowId: fid });
      runIds.push(doughB);
      await P.saveProcessWeights(doughB, { inputKg: 15, outputKg: 14, confirmed: true });
      await completeAllRunSteps(doughB);
      await UI.autoWeightIfProcessDone(doughB);
      let b = await db.productionRuns.get(doughB);
      assertEqual(`${b.outputKg}/${b.outputAuto}`, '14/false', 'המשקל של העובד נשאר');

      // 4) מוצר: לוקחים מ«מנות» — אותו רישום בדיוק משני הצדדים
      const productRun = await db.productionRuns.add({
        flowId: productFlow, flowName: 'מאפה בדיקת 🥣', batchNumber: 'T-PU-1', status: 'active',
        date: '2026-12-14', runPortionLogs: [], processUseCopies: [],
      });
      runIds.push(productRun);
      const sources = await P.listProductPortionSources(productFlow);
      assertEqual(sources.length, 1);
      assertEqual(sources[0].unitKg, 3, 'מנה = 3 ק״ג מהמתכון');
      assertEqual(sources[0].batches.map((x) => x.id).join(','), `${doughA},${doughB}`);

      const copy = await P.assignProcessUseFromPortion({ sourceRunId: doughA, productRunId: productRun, portions: 2, unitKg: 3 });
      assertEqual(`${copy.kg}/${copy.portions}`, '6/2', '2 מנות × 3 ק״ג');
      a = await db.productionRuns.get(doughA);
      let p = await db.productionRuns.get(productRun);
      assertEqual(a.processAllocations.length, 1);
      assertEqual(p.processUseCopies.length, 1);
      assertEqual(a.processAllocations[0].id, p.processUseCopies[0].id, 'אותו מזהה בשני הצדדים');
      assertEqual(P.processRemainingKg(a), 24);

      // 5) יותר ממה שנשאר — נחסם, ושום דבר לא נכתב
      let blocked = false;
      try { await P.assignProcessUseFromPortion({ sourceRunId: doughA, productRunId: productRun, kg: 25 }); } catch (e) { blocked = /נשארו 24/.test(e.message); }
      assertOk(blocked, 'לא לוקחים יותר ממה שיש');
      assertEqual((await db.productionRuns.get(doughA)).processAllocations.length, 1);
      assertEqual((await db.productionRuns.get(productRun)).processUseCopies.length, 1);

      // 6) אצווה עוד פתוחה בלי משקל: בשיוך היא מקבלת משקל מהמתכון
      const doughC = await P.startProcessRun({ flowId: fid });
      runIds.push(doughC);
      const listed = (await P.listProductPortionSources(productFlow))[0].batches.find((x) => x.id === doughC);
      assertEqual(`${listed.noWeight}/${listed.estimateKg}`, 'true/15');
      await P.assignProcessUseFromPortion({ sourceRunId: doughC, productRunId: productRun, kg: 4.5 });
      const c = await db.productionRuns.get(doughC);
      assertEqual(`${c.outputKg}/${c.outputAuto}/${P.processRemainingKg(c)}`, '15/true/10.5');
      // שינוי מכפיל אחרי משקל אוטומטי — המשקל מתעדכן, השיוך נשמר
      await P.saveProcessRecipeMultiplier(doughC, { multiplier: 2 });
      assertEqual(P.processRemainingKg(await db.productionRuns.get(doughC)), 25.5, '30 − 4.5');
      // משקל ששונה בלי לעדכן את הסימון (מכשיר בגרסה ישנה) — לא נדרס בשינוי מכפיל
      await db.productionRuns.update(doughC, { outputKg: 28, inputKg: 28 });
      await P.saveProcessRecipeMultiplier(doughC, { multiplier: 3 });
      assertEqual((await db.productionRuns.get(doughC)).outputKg, 28, 'משקל שמישהו שינה נשאר');

      // 7) תצוגה: מודגש 🥣, ומנה רגילה של אותו בצק מזוהה ככפילות
      await db.productionRuns.update(productRun, { runPortionLogs: [{ id: 1, name: 'בצק בדיקת 🥣', count: 1, presetId, sourceRecipeId: rid }] });
      const html = await UI.renderProductPortionUseHTML(await db.productionRuns.get(productRun));
      assertOk(html.includes('pm-portion-use') && html.includes('🥣 מתזרים חומרים (2)'), 'חלק מודגש עם שני שיוכים');
      assertOk(html.includes('pm-pu-warning'), 'אזהרת כפילות כשיש גם מנה רגילה');
      assertOk(html.includes('pm-pu-all') && html.includes('יח׳ · 3 ק״ג'), 'כפתור «כל המנה» ותווית יח׳');
      assertOk(html.includes('2 מנות · 6 ק״ג'));
      assertOk(html.includes('נשאר 28') === false && html.includes('נשאר 23.5'), 'יתרה אחרי השיוך: 28 − 4.5');
      assertEqual(await UI.processStationParts(await db.productionRuns.get(productRun)), null, 'אין כרטיס שני לאותו דבר');

      // 8) מחיקה מהמנות — הק״ג חוזרים לאצווה, משני הצדדים
      await P.removeProcessUseFromProduct(productRun, copy.id);
      assertEqual(P.processRemainingKg(await db.productionRuns.get(doughA)), 30);
      p = await db.productionRuns.get(productRun);
      assertEqual(p.processUseCopies.length, 1, 'נשאר רק השיוך השני');
      assertEqual(p.processUseCopies[0].sourceRunId, doughC);

      // 8ב) «כל המנה»: לוקחים בדיוק את מה שנשאר — האצווה מתרוקנת ויורדת מהרשימה
      const whole = (await P.listProductPortionSources(productFlow))[0].batches.find((x) => x.id === doughA);
      await P.assignProcessUseFromPortion({ sourceRunId: doughA, productRunId: productRun, kg: whole.remainingKg });
      assertEqual(P.processRemainingKg(await db.productionRuns.get(doughA)), 0, 'כל ה־30 ק״ג שויכו');
      assertOk(!(await P.listProductPortionSources(productFlow))[0].batches.some((x) => x.id === doughA), 'אצווה ריקה לא מוצעת שוב');
      let twice = false;
      try { await P.assignProcessUseFromPortion({ sourceRunId: doughA, productRunId: productRun, kg: whole.remainingKg }); } catch (e) { twice = /נשארו 0/.test(e.message); }
      assertOk(twice, 'לחיצה שנייה על «כל המנה» לא משייכת שוב');
      await P.removeProcessUseFromProduct(productRun, (await db.productionRuns.get(productRun)).processUseCopies.find((x) => x.sourceRunId === doughA).id);

      // 9) אי אפשר להקטין משקל ידני מתחת למה שכבר שויך
      let small = false;
      try { await P.saveProcessWeights(doughC, { inputKg: 3, outputKg: 3, confirmed: true }); } catch (e) { small = /קטן ממה שכבר שויך/.test(e.message); }
      assertOk(small);
    } finally {
      for (const id of runIds) {
        await db.runStepStates.where('runId').equals(id).delete();
        await db.productionRuns.delete(id);
      }
      if (fid) {
        await db.flowSteps.where('flowId').equals(fid).delete();
        await db.flows.delete(fid);
      }
      await db.flows.delete(productFlow);
      await db.groupPortionPresets.delete(presetId);
      await db.recipeIngredients.where('recipeId').equals(rid).delete();
      await db.recipes.delete(rid);
      await db.categoryGroups.delete(gid);
    }
  });

  test('דוחות שלב א׳ — תקופות, השוואה, רווחיות ומגמה (מגרסה 652)', async () => {
    const R = await import('../js/report-overview.js?v=820');
    // תקופות
    let r = R.overviewPeriodRange('month', '2026-12-14');
    assertEqual(`${r.from}|${r.to}|${r.prevFrom}|${r.prevTo}`, '2026-12-01|2026-12-14|2026-11-01|2026-11-14', 'החודש מול אותם ימים בחודש שעבר');
    r = R.overviewPeriodRange('month', '2026-03-31');
    assertEqual(r.prevTo, '2026-02-28', 'פברואר קצר — עד סוף החודש');
    r = R.overviewPeriodRange('prev-month', '2026-01-10');
    assertEqual(`${r.from}|${r.to}|${r.prevFrom}|${r.prevTo}`, '2025-12-01|2025-12-31|2025-11-01|2025-11-30', 'מעבר שנה');
    r = R.overviewPeriodRange('week', '2026-12-16'); // יום רביעי
    assertEqual(`${r.from}|${r.prevFrom}|${r.prevTo}`, '2026-12-13|2026-12-06|2026-12-09', 'שבוע מיום ראשון');
    r = R.overviewPeriodRange('day', '2026-03-01');
    assertEqual(r.prevFrom, '2026-02-28');
    r = R.overviewPeriodRange('range', '2026-12-14', { from: '2026-12-01', to: '2026-12-10' });
    assertEqual(`${r.prevFrom}|${r.prevTo}`, '2026-11-21|2026-11-30', '10 הימים שלפני');
    assertEqual(R.overviewPeriodRange('range', '2026-12-14', { from: '2026-12-10', to: '2026-12-01' }).key, 'month', 'טווח הפוך → ברירת מחדל');
    assertEqual(R.lastMonths('2026-02', 3).join(','), '2025-12,2026-01,2026-02');
    assertEqual(R.changePct(120, 100), 20);
    assertEqual(R.changePct(5, 0), null, 'אין השוואה מול אפס');

    // סיכום: השווי כולל הכול; עלות, רווח ואחוז רק ממוצרים שיש להם מחיר ועלות (711)
    const products = [
      { id: 1, name: 'שטרודל', unitPrice: 20, rawMaterialsCost: 5, categoryId: 1 },
      { id: 2, name: 'עוגה', unitPrice: 50, rawMaterialsCost: 0, categoryId: 2 },
      { id: 3, name: 'מאפה', unitPrice: 10, rawMaterialsCost: 12, categoryId: 1 },
      { id: 4, name: 'בלי מחיר', unitPrice: 0, rawMaterialsCost: 3, categoryId: 2 },
    ];
    const map = new Map(products.flatMap((p) => [[p.id, p], [String(p.id), p]]));
    const entries = [
      { date: '2026-12-02', productId: 1, quantity: 100 },
      { date: '2026-12-03', productId: 2, quantity: 10 },
      { date: '2026-12-03', productId: 3, quantity: 10 },
      { date: '2026-12-04', productId: 4, quantity: 5 },
      { date: '2026-11-05', productId: 1, quantity: 50 },
    ];
    const cur = R.summarizePeriod(R.entriesInRange(entries, '2026-12-01', '2026-12-14'), map);
    assertEqual(cur.value, 2600, '2000 + 500 + 100 + 0');
    assertEqual(cur.cost, 620, '500 + 120, בלי «בלי מחיר»');
    assertEqual(cur.profit, 1480, '2100 פחות 620 — העוגה בלי העלות לא נחשבת רווח');
    assertEqual(cur.uncounted, 500, 'השווי שלא נכנס לרווח');
    assertEqual(cur.marginPct, 70.5);
    r = R.overviewPeriodRange('2026-11', '2026-12-14');
    assertEqual(`${r.from}|${r.to}|${r.prevFrom}|${r.prevTo}`, '2026-11-01|2026-11-30|2026-10-01|2026-10-31', 'חודש מסוים מהרשימה');
    assertEqual(R.overviewPeriodRange('2026-12', '2026-12-14').to, '2026-12-14', 'החודש הנוכחי עד היום');
    assertEqual(cur.missingCost.map((x) => x.name).join(), 'עוגה');
    assertEqual(cur.missingPrice.map((x) => x.name).join(), 'בלי מחיר');
    assertEqual(cur.losing.map((x) => x.name).join(), 'מאפה');
    assertEqual(R.sortProfitRows(cur.rows, 'profit')[0].name, 'שטרודל');
    assertEqual(R.sortProfitRows(cur.rows, 'qty')[0].name, 'שטרודל');
    assertEqual(R.sortProfitRows(cur.rows, 'value')[1].name, 'עוגה');
    // «חסר נתון»: קודם מהתקופה, ואז פעילים שלא יוצרו; לא פעיל ומלא לא נכנסים
    const missing = R.missingDataRows(cur.rows, [
      { id: 901, name: 'לא יוצר בלי עלות', active: true, unitPrice: 10 },
      { id: 902, name: 'לא פעיל', active: false },
      { id: 903, name: 'מלא', active: true, unitPrice: 10, rawMaterialsCost: 3 },
    ]);
    assertEqual(missing.filter((r) => r.idle).map((r) => `${r.name}:${r.status}`).join(), 'לא יוצר בלי עלות:missing-cost');
    assertEqual(missing.length, cur.missingCost.length + cur.missingPrice.length + 1);

    // מגמה: חודש בלי ייצור = אפסים, סינון קטגוריה
    const trend = R.monthlyTrend(entries, map, ['2026-10', '2026-11', '2026-12']);
    assertEqual(trend.map((t) => t.value).join(','), '0,1000,2600');
    assertEqual(trend[2].missingCost, 1);
    const cat1 = R.monthlyTrend(entries, map, ['2026-12'], { categoryId: 1 });
    assertEqual(`${cat1[0].value}/${cat1[0].cost}`, '2100/620', 'רק שטרודל + מאפה');

    // מסך: נבנה בלי שגיאות ובלי לכתוב כלום
    const UI = await import('../js/screens/reports-overview.js?v=820');
    const box = document.createElement('div');
    box.innerHTML = await UI.renderReportsOverviewHTML(box);
    assertEqual(box.querySelectorAll('.rov-secs > details').length, 6, 'שש שורות');
    assertEqual(box.querySelectorAll('#rov-period option').length, 15, 'היום, השבוע, 12 חודשים, טווח');
    assertOk(box.querySelector('#rov-period').selectedOptions[0].value === 'month' && box.querySelector('#rov-menu'), 'החודש נבחר');
  });

  test('דוחות שלב ב׳ — שינויי מחיר, זמני תזרים, השבוע מול הרגיל (מגרסה 654)', async () => {
    const R = await import('../js/report-overview.js?v=820');
    // מחירים: היסטוריה מעורבת — מחיר לק״ג ומחיר לשק 25 ק״ג, וגם טעות (185)
    const materials = [
      { id: 1, name: 'קמח', packageWeightGrams: 25000, unitPrice: 69.38 },
      { id: 2, name: 'סוכר', packageWeightGrams: 25000, unitPrice: 76.25 },
      { id: 3, name: 'שמן', packageWeightGrams: 1000, unitPrice: 12 },
      { id: 4, name: 'מלח', packageWeightGrams: 1000, unitPrice: 2 },
      { id: 5, name: 'כפפות', packageWeightGrams: null, unitPrice: 13.7 },
    ];
    const history = [
      { rawMaterialId: 1, price: 2.8, effectiveDate: '2026-06-28' },
      { rawMaterialId: 1, price: 62.5, effectiveDate: '2026-07-20' },
      { rawMaterialId: 1, price: 69.38, effectiveDate: '2026-12-14' },
      { rawMaterialId: 2, price: 2.7, effectiveDate: '2026-06-28' },
      { rawMaterialId: 2, price: 67.5, effectiveDate: '2026-07-21' },
      { rawMaterialId: 2, price: 185, effectiveDate: '2026-12-02' },
      { rawMaterialId: 2, price: 76.25, effectiveDate: '2026-12-14' },
      { rawMaterialId: 3, price: 10, effectiveDate: '2026-12-01' },
      { rawMaterialId: 3, price: 12, effectiveDate: '2026-12-10' },
      { rawMaterialId: 4, price: 2, effectiveDate: '2026-12-20' }, // אחרי הטווח
      { rawMaterialId: 5, price: 17.1, effectiveDate: '2026-07-16' },
      { rawMaterialId: 5, price: 13.7, effectiveDate: '2026-12-14' },
    ];
    assertEqual(R.historyPricePerKg(62.5, materials[0]).value, 2.5, 'מחיר שק → לק״ג');
    assertEqual(R.historyPricePerKg(2.8, materials[0]).value, 2.8, 'מחיר ק״ג נשאר');
    const res = R.priceChangesInRange(history, materials, '2026-12-01', '2026-12-14');
    const byName = Object.fromEntries(res.changes.map((c) => [c.name, c]));
    assertEqual(`${byName['קמח'].oldPrice}/${byName['קמח'].newPrice}/${byName['קמח'].changePct}`, '2.5/2.78/11', 'קמח לק״ג: 2.5 → 2.775');
    assertEqual(`${byName['סוכר'].oldPrice}/${byName['סוכר'].newPrice}`, '2.7/3.05', 'סוכר: 185 לא נספר, 76.25 לשק = 3.05 לק״ג');
    assertEqual(res.suspicious.map((x) => x.name).join(), 'סוכר', '185 מסומן לבדיקה');
    assertEqual(byName['שמן'].oldPrice, 10, 'שני מחירים בתוך הטווח — הראשון הוא הבסיס');
    assertOk(!byName['מלח'], 'מחיר אחרי סוף הטווח לא נספר');
    assertEqual(`${byName['כפפות'].changePct}/${byName['כפפות'].perKg}`, '-19.9/false');
    assertEqual(R.monthlyPriceImpact(byName['סוכר'], 1000), 350, '0.35 לק״ג × 1000 ק״ג');
    assertEqual(R.monthlyPriceImpact(byName['כפפות'], 100), null, 'לא לק״ג — בלי השפעה בשקלים');
    // מעבר אמיתי לרמה חדשה (שני מחירים מאשרים) — לא נספר כהתייקרות, ולא חשוד
    const rebase = R.priceChangesInRange([
      { rawMaterialId: 5, price: 10, effectiveDate: '2026-11-01' },
      { rawMaterialId: 5, price: 40, effectiveDate: '2026-12-02' },
      { rawMaterialId: 5, price: 42, effectiveDate: '2026-12-09' },
    ], materials, '2026-12-01', '2026-12-14');
    assertEqual(rebase.changes.map((c) => `${c.oldPrice}→${c.newPrice}`).join(), '40→42');
    assertEqual(rebase.suspicious.length, 0);
    // המחיר הנכון במחסן מכריע: 1741 (טעות נקודה) חשוד, 174.1 תקין — גם כשהטעות הייתה ראשונה
    const cheese = R.priceChangesInRange([
      { rawMaterialId: 9, price: 1741, effectiveDate: '2026-12-02' },
      { rawMaterialId: 9, price: 174.1, effectiveDate: '2026-12-10' },
    ], [{ id: 9, name: 'גבינה', packageWeightGrams: 10000, unitPrice: 174.1 }], '2026-12-01', '2026-12-14');
    assertEqual(cheese.suspicious.map((x) => x.prices.map((p) => p.price).join()).join(), '1741');
    assertEqual(cheese.changes.length, 0);

    // זמני תזרים: חציון, האחרונה איטית
    const H = 3600000;
    const runs = [1, 2, 3, 4].map((i) => ({ status: 'completed', flowName: 'שטרודל', completedAt: `2026-12-0${i}T15:00:00`, batchNumber: `B${i}`, ms: i === 4 ? 12 * H : (i === 2 ? 100 * H : 6 * H) }));
    runs.push({ status: 'completed', flowName: 'שטרודל', completedAt: '2026-11-01T10:00:00', ms: H });
    runs.push({ status: 'active', flowName: 'שטרודל', ms: 5 * H });
    const fd = R.flowDurations(runs, '2026-12-01', '2026-12-14', (r) => r.ms);
    assertEqual(fd.length, 1);
    assertEqual(fd[0].count, 4, 'רק אצוות שהסתיימו בטווח');
    assertEqual(fd[0].usualMs, 9 * H, 'חציון של 6,6,12,100 = 9 — לא מושפע מ-100');
    assertEqual(`${fd[0].lastBatch}/${fd[0].slower}`, 'B4/true', '12 שעות > 9 × 1.3');

    // השבוע מול הרגיל
    const map = new Map([[1, { id: 1, name: 'שטרודל' }], [2, { id: 2, name: 'עוגה' }], [3, { id: 3, name: 'מאפה' }]]);
    const entries = [];
    for (let w = 1; w <= 8; w += 1) {
      const d = R.addDays('2026-12-13', -7 * w + 1);
      entries.push({ date: d, productId: 1, quantity: 100 });
      entries.push({ date: d, productId: 2, quantity: 50 });
    }
    entries.push({ date: '2026-12-14', productId: 1, quantity: 90 });
    entries.push({ date: '2026-12-15', productId: 3, quantity: 5 });
    let wk = R.weekVsUsual(entries, map, '2026-12-13', '2026-12-17');
    const row = (name) => wk.rows.find((r) => r.name === name);
    // שבוע מלא (א׳–ה׳): 90 מול רגיל 100 — בטווח; עוגה קבועה ולא יוצרה; מאפה חדש
    assertEqual(`${row('שטרודל').week}/${row('שטרודל').usual}/${row('שטרודל').flag}`, '90/100/');
    assertEqual(row('עוגה').flag, 'missing', 'מוצר קבוע שלא יוצר השבוע');
    assertEqual(`${row('מאפה').week}/${row('מאפה').flag}`, '5/');
    assertEqual(wk.hasPlan, false);
    // אמצע שבוע (ב׳): צפוי עד עכשיו 40% מהרגיל — 90 זה «יותר מהרגיל», ועוד מוקדם להגיד שעוגה חסרה
    wk = R.weekVsUsual(entries, map, '2026-12-13', '2026-12-14');
    assertEqual(`${row('שטרודל').expected}/${row('שטרודל').flag}`, '40/up');
    assertEqual(row('עוגה').flag, '', 'ביום השני לא מסמנים «לא יוצר»');
    assertEqual(wk.fullWeek, false);
    // עם תוכנית
    wk = R.weekVsUsual(entries, map, '2026-12-13', '2026-12-17', [{ productId: 2, plannedPortions: 60 }, { productId: 1, plannedPortions: 80 }]);
    assertEqual(`${row('עוגה').plan}/${row('עוגה').flag}`, '60/plan-short');
    assertEqual(row('שטרודל').flag, 'plan-ok');
    assertEqual(wk.hasPlan, true);
  });

  test('תזרים חומר — שלבים מתוך «דרך הכנה» של המתכון', async () => {
    const M = await import('../js/process-materials-math.js?v=820');
    const built = M.buildStepsFromRecipePrep({
      prepSteps: ['ללוש במיקסר במהירות נמוכה ואחר כך במהירות גבוהה עד שהבצק חלק ומבריק ונפרד מהדפנות', 'מנוחה מכוסה', 'להתפיח', 'לאפות', ''],
      processParams: { mixMinutes: 8, doughTempC: 26, restMinutes: 20, proofMinutes: 60, proofTempC: 32, proofHumidity: 80 },
    });
    assertEqual(built.length, 4);
    assertEqual(built.map((s) => s.processType).join(','), 'mix,plain,plain,bake');
    assertOk(built[0].name.endsWith('…') && built[0].name.length <= 61 && built[0].detail.includes('ונפרד מהדפנות'));
    assertEqual(`${built[0].minutes}/${built[0].tempC}`, '8/26');
    assertEqual(built[1].minutes, 20);
    assertEqual(`${built[2].minutes}/${built[2].tempC}/${built[2].humidityPct}`, '60/32/80');
    assertEqual(M.formatStepParams(built[2]), '⏱ 1 שע׳ · 🌡 32° · 💧 80%');
    assertEqual(M.formatStepParams({ minutes: 45 }), '⏱ 45 דק׳');
    assertEqual(JSON.stringify(M.sanitizeStepParams({ minutes: '7,5', tempC: 'x', humidityPct: 150 })), '{"minutes":7.5,"tempC":null,"humidityPct":null,"slowMinutes":null,"fastMinutes":null}');

    const { db, getFlowStepsForFlow } = await import('../js/db.js?v=820');
    const K = await import('../js/kitchen-db.js?v=820');
    const P = await import('../js/process-materials.js?v=820');
    const rid = await db.recipes.add({ name: 'בדיקת תזרים מהכנה', categoryId: 1, prepSteps: ['לבשל', 'לקרר'], processParams: { bakeLossPct: 20 } });
    let fid = null;
    const runIds = [];
    try {
      fid = await P.createProcessFlow({ name: 'בדיקת תזרים מהכנה', recipeId: rid });
      let flow = await db.flows.get(fid);
      assertEqual(flow.followRecipePrep, true, 'מתכון עם דרך הכנה — מסומן מראש');
      assertEqual(flow.expectedYieldPct, 80, 'תפוקה מאיבוד באפייה');
      let steps = await getFlowStepsForFlow(fid);
      assertEqual(steps.map((s) => `${s.name}:${s.processType}`).join(','), 'לבשל:cook,לקרר:plain');
      runIds.push(await P.startProcessRun({ flowId: fid }));

      await K.updateRecipe(rid, { prepSteps: ['לבשל', 'להוסיף חמאה', 'לקרר'] });
      assertEqual(await P.syncProcessFlowsForRecipe(rid), 1);
      steps = await getFlowStepsForFlow(fid);
      assertEqual(steps.map((s) => s.name).join(','), 'לבשל,להוסיף חמאה,לקרר');
      const oldRunSteps = await db.runStepStates.where('runId').equals(runIds[0]).toArray();
      assertEqual(oldRunSteps.length, 2, 'אצווה שכבר התחילה לא משתנה');

      await K.updateRecipe(rid, { prepSteps: ['לבשל'] });
      await P.syncProcessFlowsForRecipe(rid);
      assertEqual((await getFlowStepsForFlow(fid)).length, 1, 'שלבים עודפים יורדים');

      await P.updateProcessFlow(fid, { followRecipePrep: false });
      await K.updateRecipe(rid, { prepSteps: ['א', 'ב', 'ג'] });
      assertEqual(await P.syncProcessFlowsForRecipe(rid), 0, 'בלי סימון — לא נוגע');
      const [only] = await getFlowStepsForFlow(fid);
      await P.updateProcessStep(only.id, { minutes: 15, tempC: 90, detail: 'על אש קטנה' });
      runIds.push(await P.startProcessRun({ flowId: fid }));
      const [rs] = await db.runStepStates.where('runId').equals(runIds[1]).toArray();
      assertEqual(`${rs.minutes}/${rs.tempC}/${rs.stepDetail}`, '15/90/על אש קטנה', 'האצווה מקבלת זמן/טמפ׳/פירוט');

      await P.updateProcessFlow(fid, { followRecipePrep: true });
      assertEqual((await getFlowStepsForFlow(fid)).map((s) => s.name).join(','), 'א,ב,ג', 'סימון מחדש — נטען מהמתכון');
      await P.updateProcessFlow(fid, { recipeId: '' });
      assertEqual((await db.flows.get(fid)).followRecipePrep, false, 'בלי מתכון — בלי סימון');
    } finally {
      for (const id of runIds) {
        await db.runStepStates.where('runId').equals(id).delete();
        await db.productionRuns.delete(id);
      }
      if (fid) {
        await db.flowSteps.where('flowId').equals(fid).delete();
        await db.flows.delete(fid);
      }
      await db.recipes.delete(rid);
    }
  });

  test('תזרים חומר → «דרך הכנה» של המתכון (הכיוון ההפוך)', async () => {
    const M = await import('../js/process-materials-math.js?v=820');
    const out = M.buildRecipePrepFromSteps([
      { name: 'ללוש', processType: 'mix', minutes: 8, tempC: 26 },
      { name: 'מנוחה', processType: 'plain', minutes: 20 },
      { name: 'להתפיח', processType: 'plain', minutes: 60, tempC: 32, humidityPct: 80 },
      { name: 'לבשל', detail: 'לבשל על אש קטנה', processType: 'cook', minutes: 15, tempC: 90 },
      { name: 'לקרר', processType: 'plain', humidityPct: 70 },
    ]);
    assertEqual(out.prepSteps.join('|'), 'ללוש|מנוחה|להתפיח|לבשל על אש קטנה (15 דק׳ · 90°)|לקרר (לחות 70%)');
    assertEqual(JSON.stringify(out.params), '{"mixMinutes":8,"doughTempC":26,"restMinutes":20,"proofMinutes":60,"proofTempC":32,"proofHumidity":80}');
    // הלוך-חזור: מהטקסט והפרמטרים חוזרים אותם זמנים
    const back = M.buildStepsFromRecipePrep({ prepSteps: out.prepSteps, processParams: out.params });
    assertEqual(`${back[0].minutes}/${back[0].tempC}/${back[2].humidityPct}`, '8/26/80');

    const { db, getFlowStepsForFlow } = await import('../js/db.js?v=820');
    const K = await import('../js/kitchen-db.js?v=820');
    const P = await import('../js/process-materials.js?v=820');
    const rid = await db.recipes.add({ name: 'בדיקת מתכון מתזרים', categoryId: 1, processParams: { bakeLossPct: 12 } });
    const ids = [];
    try {
      const fid = await P.createProcessFlow({ name: 'בדיקת מתכון מתזרים', recipeId: rid });
      ids.push(fid);
      assertEqual((await db.flows.get(fid)).followRecipePrep, false, 'בלי דרך הכנה — לא מסומן');
      await P.addProcessStep(fid, { name: 'לבשל', processType: 'cook' });
      await P.updateProcessFlow(fid, { pushToRecipePrep: true });
      let r = await K.getRecipe(rid);
      assertEqual(r.prepSteps.join('|'), 'לבשל', 'הסימון מעביר את השלבים');
      const s2 = await P.addProcessStep(fid, { name: 'לקרר', processType: 'plain' });
      await P.updateProcessStep(s2, { minutes: 30, tempC: 4 });
      r = await K.getRecipe(rid);
      assertEqual(r.prepSteps.join('|'), 'לבשל|לקרר (30 דק׳ · 4°)');
      assertEqual(r.processParams.bakeLossPct, 12, 'איבוד באפייה נשמר');
      assertEqual((await P.processFlowFeedingRecipe(rid))?.id, fid);
      assertEqual((await getFlowStepsForFlow(fid)).length, 2, 'השלבים בתזרים נשארים כמו שבנית');
      await P.moveProcessStep(s2, -1);
      assertEqual((await K.getRecipe(rid)).prepSteps[0], 'לקרר (30 דק׳ · 4°)');
      let threw = false;
      try { await P.updateProcessFlow(fid, { followRecipePrep: true, pushToRecipePrep: true }); } catch { threw = true; }
      assertOk(threw, 'שני הכיוונים יחד — שגיאה');
      await P.updateProcessFlow(fid, { followRecipePrep: true });
      assertEqual((await db.flows.get(fid)).pushToRecipePrep, false, 'סימון כיוון אחד מוריד את השני');
    } finally {
      for (const id of ids) {
        await db.flowSteps.where('flowId').equals(id).delete();
        await db.flows.delete(id);
      }
      await db.recipes.delete(rid);
    }
  });

  test('דרך ההכנה נקראת ישר מהתזרים — גם בספר המתכונים, בלי עותק ישן', async () => {
    const M = await import('../js/process-materials-math.js?v=820');
    // כמה שלבי מיקסר — הזמן נשאר ליד השלב שלו
    const two = M.buildRecipePrepFromSteps([
      { name: 'מיקסר לאט', processType: 'mix', minutes: 4 },
      { name: 'מיקסר מהר', processType: 'mix', minutes: 11 },
      { name: 'חלוקה', detail: 'מנות של 3.6 ק״ג', processType: 'plain' },
    ]);
    assertEqual(two.prepSteps.join('|'), 'מיקסר לאט (4 דק׳)|מיקסר מהר (11 דק׳)|חלוקה: מנות של 3.6 ק״ג');
    assertEqual(JSON.stringify(two.params), '{}');

    const { db, getFlowStepsForFlow } = await import('../js/db.js?v=820');
    const K = await import('../js/kitchen-db.js?v=820');
    const P = await import('../js/process-materials.js?v=820');
    const B = await import('../js/recipe-book-a4.js?v=820');
    const rid = await db.recipes.add({ name: 'מי סוכר בדיקה', categoryId: 1, processParams: { mixMinutes: 15, bakeLossPct: 12 } });
    let fid = null;
    try {
      fid = await P.createProcessFlow({ name: 'מי סוכר בדיקה', recipeId: rid });
      assertEqual((await db.flows.get(fid)).pushToRecipePrep, true, 'מתכון בלי דרך הכנה — מחובר מראש');
      // כמו התזרימים הישנים: בלי סימון, והמתכון ריק
      await db.flows.update(fid, { pushToRecipePrep: false });
      const a = await P.addProcessStep(fid, { name: 'שקילה' });
      const b = await P.addProcessStep(fid, { name: 'בישול', processType: 'cook' });
      const c = await P.addProcessStep(fid, { name: 'קירור' });
      await P.updateProcessStep(b, { minutes: 90 });
      const raw = await K.getRecipe(rid);
      assertOk(!raw.prepSteps?.length, 'במתכון עצמו לא נכתב כלום');
      let [r] = await P.withFlowPrep([raw]);
      assertEqual(r.prepSteps.join('|'), 'שקילה|בישול (1.5 שע׳)|קירור');
      assertEqual(r.processParams.bakeLossPct, 12);
      assertOk((await P.recipeIdsWithFlowPrep()).has(rid));
      const pages = await B.collectRecipeBookPages({ recipes: [r], getRecipe: K.getRecipe, listRecipeVersions: K.listRecipeVersions });
      assertEqual(pages[0].steps.length, 3, 'השלבים בעמוד המודפס');
      assertOk(B.buildRecipeBookA4Document(pages, { title: 'x' }).includes('בישול (1.5 שע׳)'));

      // שלבים משלו במתכון, והתזרים לא מסומן — המתכון קובע
      await K.updateRecipe(rid, { prepSteps: ['שלי'] });
      [r] = await P.withFlowPrep([await K.getRecipe(rid)]);
      assertEqual(r.prepSteps.join('|'), 'שלי');
      // התזרים מסומן כמקור, ובמתכון נשאר עותק ישן — מוצג התזרים, וזמן לישה ישן לא מופיע
      await db.flows.update(fid, { pushToRecipePrep: true });
      [r] = await P.withFlowPrep([await K.getRecipe(rid)]);
      assertEqual(r.prepSteps.length, 3);
      assertOk(r.processParams.mixMinutes == null && r.processParams.bakeLossPct === 12);
      assertEqual((await P.withFlowPrep([r]))[0].prepFromFlow.own.prepSteps.join('|'), 'שלי', 'הערך המקורי נשמר');

      // מספרים כפולים בסדר — הזזה מסדרת את כולם
      for (const id of [a, b, c]) await db.flowSteps.update(id, { sortOrder: 2 });
      await P.moveProcessStep(c, -1);
      const steps = await getFlowStepsForFlow(fid);
      assertEqual(steps.map((s) => `${s.sortOrder}:${s.name}`).join('|'), '1:שקילה|2:קירור|3:בישול');
    } finally {
      if (fid) { await db.flowSteps.where('flowId').equals(fid).delete(); await db.flows.delete(fid); }
      await db.recipes.delete(rid);
    }
  });

  test('אפיות לפי קטגוריות — מוצר עם פרופיל משלו מופיע מתחת לקטגוריה ומנצח', async () => {
    const { db } = await import('../js/db.js?v=820');
    const K = await import('../js/kitchen-db.js?v=820');
    const R = await import('../js/screens/recipes.js?v=820');
    const g = await db.categoryGroups.add({ name: 'קבוצת אפייה', sortOrder: 1 });
    const c = await db.categories.add({ name: 'שטרודל טסט', groupId: g, sortOrder: 1 });
    const c2 = await db.categories.add({ name: 'קטגוריה בלי פרופיל', groupId: g, sortOrder: 2 });
    const p1 = await db.products.add({ name: 'שטרודל רגיל', categoryId: c, active: true, sortOrder: 1 });
    const p2 = await db.products.add({ name: 'שטרודל מיוחד', categoryId: c, active: true, sortOrder: 2 });
    const p3 = await db.products.add({ name: 'מוצר בודד', categoryId: c2, active: true, sortOrder: 1 });
    const catProf = await K.addBakingProfile({ name: 'פרופיל קטגוריה', ovenLargeEnabled: true, ovenSmallEnabled: false, largeBakeTempC: 180, largeBakeTimeMinutes: 30 });
    const prodProf = await K.addBakingProfile({ name: 'פרופיל מוצר', ovenLargeEnabled: true, ovenSmallEnabled: false, largeBakeTempC: 200, largeBakeTimeMinutes: 20 });
    await K.linkBakingProfileScope(catProf, 'category', c);
    await db.bakingProfileProducts.bulkAdd([{ productId: p2, bakingProfileId: prodProf }, { productId: p3, bakingProfileId: prodProf }]);
    const layout = { groups: [{ id: g, name: 'קבוצת אפייה', categories: [
      { id: c, name: 'שטרודל טסט', products: [{ id: p1, name: 'שטרודל רגיל' }, { id: p2, name: 'שטרודל מיוחד' }] },
      { id: c2, name: 'קטגוריה בלי פרופיל', products: [{ id: p3, name: 'מוצר בודד' }] },
    ] }], ungrouped: [] };
    const html = await R.buildBakingA4Html(layout, 'category');
    const names = [...html.matchAll(/<td class="ba-name">([^<]*)<\/td>/g)].map((m) => m[1].trim());
    assertEqual(names.join('|'), 'שטרודל טסט|↳ שטרודל מיוחד|↳ מוצר בודד', 'קטגוריה, ואז רק המוצרים עם פרופיל משלהם');
    assertOk(html.includes('<td class="ba-profile">פרופיל מוצר</td>') && html.includes('<td class="ba-num">200</td>'));
    assertOk(!html.includes('שטרודל רגיל'), 'מוצר שיורש מהקטגוריה לא מקבל שורה');
    const idx = await K.buildProductBakingIndex();
    assertEqual(idx.byProductId.get(p2).profile.name, 'פרופיל מוצר', 'המוצר מנצח את הקטגוריה');
    assertEqual(idx.byProductId.get(p1).profile.name, 'פרופיל קטגוריה');
  });

  test('סריקת חשבוניות — שיוך: כל החומרים לפי קטגוריה + חיפוש', async () => {
    const S = await import('../js/screens/invoice-scan.js?v=820');
    const cats = [{ id: 1, name: 'חומרי גלם' }, { id: 2, name: 'אריזות' }, { id: 3, name: 'ניקיון' }];
    const mats = [];
    for (let i = 1; i <= 60; i++) mats.push({ id: i, name: `חומר ${i}`, supplierCategoryId: 1 });
    mats.push({ id: 101, name: 'קופסת עוגה 30', sku: 'BX30', supplierCategoryId: 2 });
    mats.push({ id: 102, name: 'אקונומיקה', supplierCategoryId: 3 });
    const line = { name: 'קמח', action: 'link', materialId: 5, matches: [{ material: mats[4], reason: 'שם דומה' }] };
    const all = S.renderMatchOptions(line, mats, cats);
    assertEqual((all.match(/<option value="\d+"/g) || []).length, 62, 'כל החומרים, לא רק 40');
    assertOk(all.includes('label="התאמות מומלצות"') && all.includes('label="אריזות"') && all.includes('label="ניקיון"'));
    assertOk(/value="5" selected/.test(all), 'הבחירה הנוכחית מסומנת');
    const box = S.renderMatchOptions(line, mats, cats, 'bx30');
    assertEqual((box.match(/<option value="\d+"/g) || []).length, 1, 'חיפוש לפי מק״ט');
    assertOk(box.includes('קופסת עוגה 30') && box.includes('<option value="" selected>🔍 1 תוצאות'));
    assertOk(S.renderMatchOptions(line, mats, cats, 'ניקיון').includes('אקונומיקה'), 'חיפוש לפי שם קטגוריה');
    assertOk(S.renderMatchOptions(line, mats, cats, 'zzz').includes('לא נמצא'));
    assertOk(S.materialMatchesSearch({ name: 'קופסת עוגה 30' }, 'עוגה קופסת'), 'כל המילים, בכל סדר');
  });

  test('גרפים בבית — טווחים, השוואה לתקופה קודמת, ובלי פחת', async () => {
    const C = await import('../js/chart-data.js?v=820');
    const today = '2026-12-23';
    const r = (p, a) => { const x = C.chartRange(p, a, today); return `${x.from}|${x.to}|${x.prev ? `${x.prev.from}|${x.prev.to}` : ''}`; };
    assertEqual(r('week', today), '2026-12-17|2026-12-23|2026-12-10|2026-12-16');
    assertEqual(r('month', today), '2026-12-01|2026-12-23|2026-11-01|2026-11-23', 'חודש חלקי מול אותם ימים');
    assertEqual(r('month', '2026-03-31'), '2026-03-01|2026-03-31|2026-02-01|2026-02-28', 'חודש מלא מול חודש מלא');
    assertEqual(r('month', '2026-02-28'), '2026-02-01|2026-02-28|2026-01-01|2026-01-31');
    assertEqual(r('year', today), '2026-01-01|2026-12-23|2025-01-01|2025-12-23');
    assertEqual(C.shiftAnchor('month', '2026-12-23', -1, today), '2026-11-30');
    assertEqual(C.shiftAnchor('month', '2026-11-30', 1, today), today, 'לא עוברים את היום');
    assertEqual(C.shiftAnchor('week', today, -1, today), '2026-12-16');

    const productMap = new Map([[1, { id: 1, name: 'א', categoryId: 10, unitPrice: 2 }], [2, { id: 2, name: 'ב', categoryId: 20, unitPrice: 5 }]]);
    const categories = [{ id: 10, name: 'שטרודל' }, { id: 20, name: 'קראנץ' }, { id: 30, name: 'ריקה' }];
    const entries = [
      { date: '2026-12-21', productId: 1, quantity: 100 },
      { date: '2026-12-22', productId: 2, quantity: 10 },
      { date: '2026-12-22', productId: 2, quantity: 11 },
      { date: '2026-12-22', productId: 1, quantity: 7, isWaste: true },
      { date: '2026-12-12', productId: 1, quantity: 50 },
    ];
    const range = C.chartRange('week', today, today);
    const m = C.buildChartModel({ period: 'week', range, entries, productMap, categories });
    assertEqual(m.total, 121, 'פחת לא נספר');
    assertEqual(m.categories.map((c) => c.cat.id).join(), '10,20', 'בלי קטגוריות ריקות');
    assertEqual(`${m.slots.length}|${m.days}|${m.prevTotal}`, '7|2|50');
    assertEqual(m.slots[4].byCategory[10], 100);
    const v = C.buildChartModel({ period: 'week', range, entries, productMap, categories, metric: 'value' });
    assertEqual(v.total, 305, 'ערך = כמות × מחיר');
    const day = C.buildChartModel({ period: 'day', range: C.chartRange('day', '2026-12-22', today), prevRange: { from: '2026-12-21', to: '2026-12-21' }, entries, productMap, categories });
    assertEqual(day.rows.length, 1, 'עמודה לכל מוצר');
    assertEqual(day.prevTotal, 100);
    const y = C.buildChartModel({ period: 'year', range: C.chartRange('year', today, today), entries, productMap, categories });
    assertEqual(`${y.slots.length}|${y.slots[11].drill.period}`, '12|month');
    assertEqual(`${C.changePct(120, 100)}|${C.changePct(5, 0)}`, '20|null');
    const { chartColors } = await import('../js/chart.js?v=820');
    const same = [{ id: 1, color: '#c0392b' }, { id: 2, color: '#c0392b' }];
    assertEqual(new Set(chartColors(same, same, '#121e31').values()).size, 2, 'שתי קטגוריות באותו צבע נבדלות');
  });

  test('דף אפיות A4 — תנור גדול ותנור קטן, כל אחד בעמוד A4 נפרד', async () => {
    const B = await import('../js/baking-a4.js?v=820');
    const item = (name, group, temp) => ({ categoryName: name, groupName: group, baking: { profileName: 'פרופיל', bakeTempC: temp, bakeTimeMinutes: 30, bakeSteamSeconds: '', bakeDryMinutes: 5 } });
    const html = B.buildBakingA4Document({
      viewMode: 'category',
      largeItems: [item('שטרודל 30 סמ', 'שטרודל', 180), item('קראנץ', 'רונדו ליין', 190)],
      smallItems: [],
      printedAt: '12.12.2026',
    });
    assertOk(html.includes('<h1>אפיות</h1>'));
    assertOk(html.includes('תנור גדול') && html.includes('תנור קטן'));
    assertEqual((html.match(/class="ba-group"/g) || []).length, 2, 'שורת קבוצה לכל קבוצה');
    assertOk(html.includes('אין אפיות לתנור הזה'), 'תנור ריק — הודעה');
    assertOk(html.includes('<td class="ba-num">180</td>') && html.includes('<td class="ba-num">—</td>'));
    assertOk(html.includes('@page { size: A4; margin: 0; }'));
    assertEqual((html.match(/<div class="ba-page /g) || []).length, 2, 'שני עמודים — אחד לכל תנור');
    assertOk(html.indexOf('class="ba-page ba-page--large') < html.indexOf('class="ba-page ba-page--small'), 'קודם התנור הגדול');
    assertOk(/\.ba-page \{[^}]*break-after: page/.test(html), 'מעבר עמוד אחרי כל תנור');
    assertOk(/td\.ba-num \{[^}]*white-space: nowrap/.test(html), 'מספרים לא נשברים');
    assertEqual(B.groupBakingRows([{ categoryPath: 'א › ב' }, { categoryPath: 'א › ב' }, { categoryPath: 'ג' }], 'product').map((g) => g.rows.length).join(','), '2,1');
  });

  test('הדפסת פרופילי אפייה בלבד — אותה טבלה, בלי מוצרים וקטגוריות', async () => {
    const R = await import('../js/screens/recipes.js?v=820');
    const html = await R.buildBakingProfilesA4Html([
      { id: 1, name: 'שטרודל', notes: 'להכניס קפוא\n<בלי ביצה>', ovenLargeEnabled: true, ovenSmallEnabled: true, largeBakeTempC: 250, largeBakeTimeMinutes: 16, smallBakeTempC: 220, smallBakeTimeMinutes: 15 },
      { id: 2, name: 'בחושות', notes: '', ovenLargeEnabled: true, ovenSmallEnabled: false, largeBakeTempC: 165, largeBakeTimeMinutes: 40 },
    ]);
    const [large, small] = html.split('ba-page ba-page--small');
    const names = (h) => [...h.matchAll(/<td class="ba-name">([^<]*)</g)].map((m) => m[1]).join('|');
    assertEqual(names(large), 'שטרודל|בחושות');
    assertEqual(names(small), 'שטרודל', 'רק פרופיל שמסומן לתנור הקטן');
    assertOk(large.includes('>250<') && !large.includes('>220<') && small.includes('>220<'), 'כל תנור עם הטמפרטורה שלו');
    assertOk(html.includes('&lt;בלי ביצה&gt;'), 'הערות מוצגות כטקסט');
    assertOk(!html.includes('class="ba-group"') && !html.includes('<th>מוצר</th>') && !html.includes('<th>קטגוריה</th>'));
    assertEqual(await R.buildBakingProfilesA4Html([]), null);
  });

  test('מתכונים — אחוזי אופה, בדיקת תקינות ואלרגנים', async () => {
    const K = await import('../js/kitchen-db.js?v=820');
    const ings = [
      { name: 'קמח', quantity: 40, unit: 'ק"ג' }, { name: 'קמח מלא', quantity: 10, unit: 'ק"ג' },
      { name: 'מים', quantity: 30, unit: 'ליטר' }, { name: 'מלח', quantity: 900, unit: 'גרם' },
    ];
    const p = K.computeBakerPercents(ings);
    assertEqual(Math.round(K.bakerPercentFor(p, 'קמח')), 80);
    assertEqual(K.formatBakerPercent(K.bakerPercentFor(p, 'מים')), '60%');
    assertEqual(K.formatBakerPercent(K.bakerPercentFor(p, ' מלח ')), '1.8%');
    assertEqual(K.computeBakerPercents([{ name: 'סוכר', quantity: 1, unit: 'ק"ג' }]), null, 'בלי קמח — בלי אחוזים');

    const mats = [
      { id: 1, name: 'קמח', unitPrice: 4, allergens: ['gluten'], allergensReviewedAt: '2026-12-13T08:00:00Z' },
      { id: 2, name: 'מלח', unitPrice: 0 },
    ];
    const audit = K.auditRecipes([
      { id: 10, name: 'בצק', ingredients: [{ name: 'קמח', quantity: 5 }, { name: 'מלח', quantity: 1 }, { name: 'שמרים', quantity: 0 }, { name: 'קמח', quantity: 1 }] },
      { id: 11, name: 'ריק', ingredients: [] },
      { id: 12, name: 'תקין', ingredients: [{ name: 'קמח', quantity: 1 }] },
    ], mats);
    assertEqual(audit.length, 2);
    const kinds = audit.find((r) => r.recipeId === 10).issues.map((i) => i.kind).sort().join(',');
    assertEqual(kinds, 'dup,no-price,qty,unlinked');
    assertEqual(audit.find((r) => r.recipeId === 11).issues[0].kind, 'empty');

    const al = K.computeIngredientsAllergens([{ name: 'קמח', quantity: 1 }, { name: 'מלח', quantity: 1 }], mats);
    assertEqual(al.allergenIds.join(','), 'gluten');
    assertEqual(al.unreviewed.join(','), 'מלח');
    assertOk(K.recipeAppUrl('abc-1').endsWith('?recipe=abc-1'));

    const B = await import('../js/recipe-book-a4.js?v=820');
    const m = B.buildVersionMatrix([{ name: '', ingredients: ings }]);
    assertEqual(Math.round(m.rows[2].cells[0].pct), 60);
    const html = B.renderRecipePageHTML({ number: 1, name: 'בצק', matrix: m, qr: 'data:image/png;base64,AAA', allergens: 'מכיל: גלוטן (חיטה)' });
    assertOk(html.includes('rb-pct') && html.includes('60%'));
    assertOk(html.includes('rb-qr') && html.includes('מכיל: גלוטן'));
  });

  test('ספר מתכונים A4 — טבלת גרסאות: עמודה לכל גרסה, משבצת ריקה, כוכב', async () => {
    const B = await import('../js/recipe-book-a4.js?v=820');
    const m = B.buildVersionMatrix([
      { name: 'גרסה 1', ingredients: [{ name: 'קמח', quantity: 12, unit: 'ק"ג' }, { name: 'סוכר', quantity: 7.5, unit: 'ק"ג' }], total: '19.5 ק"ג' },
      { name: '120 עוגות', isDefault: true, ingredients: [{ name: ' קמח ', quantity: 17, unit: 'ק"ג' }, { name: 'דבש', quantity: 700, unit: 'גרם' }] },
    ]);
    assertEqual(m.columns.length, 2);
    assertEqual(m.rows.map((r) => r.name).join(','), 'קמח,סוכר,דבש');
    assertEqual(m.rows[0].cells[1].quantity, 17, 'אותו חומר בשם עם רווחים — אותה שורה');
    assertEqual(m.rows[1].cells[1], null, 'חסר בגרסה — משבצת ריקה');
    assertEqual(m.rows[2].cells[0], null);
    const html = B.renderRecipePageHTML({ number: 7, name: 'עוגת דבש', category: 'בחושות', matrix: m, subs: [], info: [{ label: 'אפייה', value: '170°C' }] });
    assertOk(html.includes('★ 120 עוגות'));
    assertOk(html.includes('rb-empty'));
    assertOk(html.includes('19.5 ק&quot;ג'));
    assertEqual(B.recipePageFontTier(10).base, 16);
    assertEqual(B.recipePageFontTier(40).base, 9.5);
    const one = B.renderRecipePageHTML({ number: 1, name: 'בצק', matrix: B.buildVersionMatrix([{ name: '', ingredients: [{ name: 'מים', quantity: 4, unit: 'ליטר' }] }]) });
    assertOk(one.includes('>כמות<'), 'גרסה אחת — עמודת «כמות»');
    const doc = B.buildRecipeBookA4Document([{ number: 1, name: 'א', group: 'מפעל', sub: 'בצק', matrix: m }, { number: 2, name: 'ב', group: 'מפעל', sub: 'בצק', matrix: m }]);
    assertOk(doc.includes('size: A4'));
    assertOk(doc.includes('rb-toc'));
  });

  test('ימי התראה לאצווה פתוחה — ערך תקין או ברירת מחדל', async () => {
    const { sanitizeStaleDays } = await import('../js/db.js?v=820');
    assertEqual(sanitizeStaleDays('4', 6), 4);
    assertEqual(sanitizeStaleDays(0, 6), 6);
    assertEqual(sanitizeStaleDays(99, 2), 2);
    assertEqual(sanitizeStaleDays('', 2), 2);
    assertEqual(sanitizeStaleDays('abc', null), null);
    assertEqual(sanitizeStaleDays(3.6, 2), 4);
  });

  test('עלול להכיל — בלי כפילות עם «מכיל», ומקום במדבקה', async () => {
    const K = await import('../js/kitchen-db.js?v=820');
    assertEqual(K.formatMayContainLine(['sesame', 'tree_nuts'], ['tree_nuts']), 'עלול להכיל: שומשום');
    assertEqual(K.formatMayContainLine(['tree_nuts'], ['tree_nuts']), '');
    assertEqual(K.formatMayContainLine([], []), '');
    assertEqual(K.resolveLabelAllergens({ allergensMode: 'manual', allergens: ['eggs'] }, null).ids.join(','), 'eggs');
    const L = await import('../js/batch-label.js?v=820');
    const [lab] = L.buildBatchLabels({ batchNumber: '2634601', date: '2026-12-12' }, { products: [{ name: 'קראנץ', allergens: 'מכיל: גלוטן (חיטה)', mayContain: 'עלול להכיל: אגוזים, שומשום' }] });
    assertEqual(lab.mayContain, 'עלול להכיל: אגוזים, שומשום');
    const x = L.buildEzpx(lab);
    assertOk(x.includes('עלול להכיל: אגוזים, שומשום'));
    const batchY = (lab2) => L.labelLayout(lab2).texts.find((t) => t.text.startsWith('אצווה')).y;
    const mayY = L.labelLayout(lab).texts.find((t) => t.text.startsWith('עלול')).y;
    assertOk(batchY(lab) > mayY, 'האצווה מתחת ל«עלול להכיל»');
    assertOk(batchY(lab) + 62 <= 640, 'נכנס במדבקה 100×80');
  });

  test('אלרגנים בחומר גלם — הצעה לפי שם רק כשלא נבדק', async () => {
    const { materialAllergenDraft } = await import('../js/screens/material-allergens-ui.js?v=820');
    const sug = materialAllergenDraft({ name: 'קמח לבן' });
    assertEqual(sug.ids.join(','), 'gluten');
    assertEqual(sug.suggested, true);
    const done = materialAllergenDraft({ name: 'קמח לבן', allergens: [], allergensReviewedAt: '2026-12-12T10:00:00Z' });
    assertEqual(done.ids.length, 0, 'מה שאושר קובע, גם ריק');
  });

  test('צילום מדבקה — מה נרשם בשדה המנה (מגרסה 796)', async () => {
    const { lotFromLabel } = await import('../js/barcode-scan.js?v=820');
    const label = { lot: 'A1', expiresAt: '2031-02-03' };
    assertEqual(lotFromLabel({ label, barcodeFromImage: '7290000000008' }), 'A1', 'ברקוד מוצר אינו מנה');
    assertEqual(lotFromLabel({ label, barcodeFromImage: 'https://x.co/m/AAAAAAAAAAAAAAAAAAAAAA?l=Z9' }), 'Z9', 'המדבקה שלנו קודמת');
    assertEqual(lotFromLabel({ label: { expiresAt: '2031-02-03' } }), '', 'שדה תוקף נפרד');
    assertEqual(lotFromLabel({ label: { expiresAt: '2031-02-03' } }, { allowExpiry: true }), 'תוקף 03.02.2031');
    assertEqual(lotFromLabel({}, { allowExpiry: true }), '');
  });

  test('אלרגנים — מפרט סרוק קודם לכל הצעה, והצעה רק כשאין (מגרסה 794)', async () => {
    const { materialAllergenDraft: draft, allergenCheckHint } = await import('../js/screens/material-allergens-ui.js?v=820');
    const spec = (contains, mayContain = []) => ({ contains, mayContain, confirmedAt: '2031-01-01T00:00:00.000Z' });
    let d = draft({ name: 'מרגרינה חמאה', synonyms: ['סויה'], allergens: ['eggs'], spec: spec(['milk'], ['tree_nuts']) });
    assertEqual(`${d.ids}|${d.source}|${d.suggested}|${d.locked}|${d.spec.mayContain}`, 'milk|spec|false|milk|tree_nuts', 'מפרט מלא: בלי ניחוש ובלי סימון ישן');
    assertEqual(draft({ name: 'קמח', spec: spec([]) }).ids.length, 0, 'גם כשהמפרט אומר שאין');
    d = draft({ name: 'קמח', skuVariants: [{ sku: 'B2', spec: spec(['soy']) }] });
    assertEqual(`${[...d.ids].sort()}|${d.source}|${d.locked}`, 'gluten,soy|part|soy', 'מפרט חלקי: גם ההצעה, ולא נעלם מה שבמפרט');
    assertEqual(draft({ name: 'WHOLE EGG POWDER' }).ids.join(), 'eggs');
    assertEqual(draft({ name: 'אגוז מוסקט' }).ids.length, 0);
    assertEqual(draft({ name: 'מלח' }).source, 'name');
    assertOk(allergenCheckHint('עמילן 100') && allergenCheckHint('מחית תפוח') && allergenCheckHint('מרגרינה רכה') && !allergenCheckHint('מלח') && !allergenCheckHint('סוכר לבן'));
  });

  test('תוקף במחסן — פג ומתקרב, בלי סגורים/ריקים/רחוקים', async () => {
    const { findExpiringStockLots } = await import('../js/inventory-db.js?v=820');
    const r = findExpiringStockLots([
      { id: 1, qtyOnHand: 5, expiresAt: '2026-12-10' },
      { id: 2, qtyOnHand: 5, expiresAt: '2026-12-20' },
      { id: 3, qtyOnHand: 5, expiresAt: '2027-03-01' },
      { id: 4, qtyOnHand: 0, expiresAt: '2026-12-13' },
      { id: 5, qtyOnHand: 5, expiresAt: '2026-12-13', status: 'closed' },
      { id: 6, qtyOnHand: 5, expiresAt: null },
      { id: 7, qtyOnHand: 2, expiresAt: '2026-12-12' },
    ], '2026-12-12');
    assertEqual(r.map((x) => x.lot.id).join(','), '1,7,2');
    assertEqual(r[0].status, 'expired');
    assertEqual(r[0].daysLeft, -2);
    assertEqual(r[1].daysLeft, 0);
  });

  test('ריקול מדומה — סיכום: אצוות, מוצרים, כמה מאותר וזמן', async () => {
    const m = await import('../js/mock-recall.js?v=820');
    const traceLots = [{
      code: 'L77', material: 'קמח', supplier: 'טחנה',
      direct: [{ runId: 1, kg: 30 }, { runId: 2, kg: 15 }],
      chain: [{ node: { runId: 1 } }, { node: { runId: 2 } }, { node: { runId: 3 } }],
      products: [{ name: 'שטרודל', qty: 120, runs: ['2634601'] }, { name: 'עוגה', qty: 40, runs: ['2634602'] }],
    }];
    const receipts = [{ qtyReceived: 50, qtyOnHand: 5, unit: 'ק"ג', status: 'open', receivedAt: '2026-12-01T08:00', invoiceNumber: 'C1' }];
    const s = m.summarizeMockRecall({
      lotCode: 'l77', traceLots, receipts, startedAt: '2026-12-12T10:00:00Z', finishedAt: '2026-12-12T10:04:30Z',
    });
    assertEqual(s.runCount, 3);
    assertEqual(s.directRunCount, 2);
    assertEqual(s.products.length, 2);
    assertEqual(s.receivedKg, 50);
    assertEqual(s.usedKg, 45);
    assertEqual(s.onHandKg, 5);
    assertEqual(s.accountedPct, 100);
    assertEqual(s.minutes, 4.5);
    assertEqual(s.material, 'קמח');
    const none = m.summarizeMockRecall({ lotCode: 'X', traceLots: [], receipts: [], startedAt: '2026-12-12T10:00:00Z' });
    assertEqual(none.accountedPct, null);
    assertEqual(none.runCount, 0);
    const known = m.listKnownLots({
      activeLots: [{ packagingBatchNumber: 'L77', rawMaterialId: 3, supplierName: 'טחנה', receivedAt: '2026-12-01' }],
      graphLots: [{ code: 'l77 ', material: 'קמח' }, { code: 'B2', material: 'סוכר' }],
      materialNames: new Map([[3, 'קמח לבן']]),
    });
    assertEqual(known.length, 2, 'אותה מנה פעם אחת');
    assertEqual(known[0].code, 'L77');
    assertEqual(known[0].material, 'קמח לבן');
  });

  test('escapeAttr — מרכאות בתוך ערך מאפיין', async () => {
    const { escapeAttr } = await import('../js/utils.js?v=820');
    const div = document.createElement('div');
    div.innerHTML = `<input data-unit="${escapeAttr('ק"ג')}" value="${escapeAttr('<a>"x"')}">`;
    assertEqual(div.firstChild.dataset.unit, 'ק"ג');
    assertEqual(div.firstChild.value, '<a>"x"');
  });

  test('חשבונית — זיהוי חשבונית שכבר נסרקה', () => {
    const scans = [
      { id: 1, supplierId: 5, supplierName: 'טחנת הגליל', invoiceNumber: '00123', scannedAt: '2026-12-01' },
      { id: 2, supplierId: null, supplierName: 'שטראוס', invoiceNumber: 'A-77', scannedAt: '2026-12-02' },
    ];
    assertEqual(findDuplicateInvoiceScan(scans, { supplierId: 5, invoiceNumber: '123' })?.id, 1, 'אפסים מובילים');
    assertEqual(findDuplicateInvoiceScan(scans, { supplierId: 6, invoiceNumber: '123' }), null, 'ספק אחר');
    assertEqual(findDuplicateInvoiceScan(scans, { supplierName: 'שטראוס', invoiceNumber: 'a77' })?.id, 2);
    assertEqual(findDuplicateInvoiceScan(scans, { supplierId: 5, invoiceNumber: '' }), null);
  });

  test('חשבונית — מק״ט חדש לחומר קיים', () => {
    const mat = { name: 'סוכר', sku: 'S25', skuVariants: [{ sku: 'S1' }] };
    assertEqual(isNewSkuForMaterial({ sku: 'S10' }, mat), true);
    assertEqual(isNewSkuForMaterial({ sku: 's-25' }, mat), false, 'הראשי');
    assertEqual(isNewSkuForMaterial({ sku: 'S1' }, mat), false, 'כבר נוסף');
    assertEqual(isNewSkuForMaterial({ sku: '' }, mat), false);
    assertEqual(isNewSkuForMaterial({ sku: 'X' }, { name: 'קמח' }), false, 'לחומר בלי מק״ט — המק״ט נכנס כראשי');
    assertEqual(scoreMaterialMatch({ sku: 'S1', name: 'משהו אחר' }, mat).score, 100, 'מק״ט נוסף מזוהה');
  });

  test('חשבונית — עדכון מחיר שומר מחיר לק״ג נכון גם כשהאריזה שונה', () => {
    // קמח ששמור באריזה של 1 ק״ג ב-₪3; חשבונית: «קמח 25 ק״ג» ₪100 לשק
    const flour = { unitPrice: 3, packageWeightGrams: 1000 };
    const line = { name: 'קמח 25 ק״ג', unit: 'שק', unitPrice: 100, priceBasis: 'per_package' };
    const plan = planInvoicePriceUpdate(line, flour);
    assertEqual(plan.perKg, 4);
    assertEqual(plan.unitPrice, 4, 'לאריזה של 1 ק״ג — לא ₪100');
    assertEqual(plan.packageWeightGrams, undefined, 'האריזה השמורה לא משתנה');
    assertEqual(plan.explain, '100 ÷ 25');
    // חומר בלי אריזה שמורה — לוקח את האריזה מהחשבונית
    const plan2 = planInvoicePriceUpdate(line, { unitPrice: 0 });
    assertEqual(plan2.unitPrice, 100);
    assertEqual(plan2.packageWeightGrams, 25000);
    // מחיר לק״ג בחשבונית, אריזה שמורה של 25 ק״ג
    const plan3 = planInvoicePriceUpdate({ name: 'סוכר', unit: 'ק"ג', unitPrice: 4.2, priceBasis: 'per_kg' }, { unitPrice: 100, packageWeightGrams: 25000 });
    assertEqual(plan3.unitPrice, 105);
    assertEqual(plan3.perKg, 4.2);
    // אין משקל אריזה בכלל — מחיר כמו שהוא
    const plan4 = planInvoicePriceUpdate({ name: 'תבנית', unit: 'יח', unitPrice: 12, priceBasis: 'per_package' }, { unitPrice: 10 });
    assertEqual(plan4.unitPrice, 12);
    assertEqual(plan4.perKg, null);
  });

  test('חשבונית — בסיס מחיר לפי יחידה או שם', () => {
    assertEqual(guessPriceBasis({ unit: 'ק"ג', unitPrice: 4 }), 'per_kg');
    assertEqual(guessPriceBasis({ unit: 'שק', packageWeightKg: 25, unitPrice: 80 }), 'per_package');
    assertEqual(guessPriceBasis({ name: 'חמאה לקג', unitPrice: 32 }), 'per_kg');
  });

  test('חשבונית — משווה מחיר לק״ג מול מחיר אריזה', () => {
    const line = { name: 'קמח 25 קג', unitPrice: 3.2, priceBasis: 'per_kg', packageWeightKg: 25 };
    const mat = { unitPrice: 80, packageWeightGrams: 25000 };
    const cmp = compareInvoicePrice(line, mat);
    assertEqual(cmp.status, 'match');
    assertApprox(invoiceComparablePrices(line, mat).invoicePackage, 80);
  });

  test('חשבונית — עליית מחיר באדום', () => {
    const line = { name: 'קמח', unitPrice: 90, priceBasis: 'per_package', packageWeightKg: 25 };
    const mat = { unitPrice: 80, packageWeightGrams: 25000 };
    const cmp = compareInvoicePrice(line, mat);
    assertEqual(cmp.status, 'mismatch');
    assertEqual(cmp.direction, 'up');
  });

  test('חשבונית — התאמה לפי מק״ט, שם, נרדפת ודמיון', () => {
    const materials = [
      { id: 1, name: 'קמח לחם', sku: 'FL-25', synonyms: ['קמח אפייה'] },
      { id: 2, name: 'סוכר', sku: 'SG-1' },
      { id: 3, name: 'חמאה 82%', sku: '' },
    ];
    assertEqual(scoreMaterialMatch({ name: 'אחר', sku: 'FL-25' }, materials[0]).reason, 'מק״ט זהה');
    assertEqual(scoreMaterialMatch({ name: 'קמח אפייה' }, materials[0]).reason, 'מילה נרדפת');
    const hits = suggestMaterialMatches({ name: 'קמח לחם 25 קג' }, materials);
    assertEqual(hits[0].material.id, 1);
    assertOk(hits[0].score >= 78);
    const weak = suggestMaterialMatches({ name: 'מלח הימלאיה ורוד' }, materials);
    assertEqual(weak.length, 0);
  });

  test('חשבונית — מזהה ספק לפי שם', () => {
    const hits = suggestSupplierMatches('מאפיית השחר בע״מ', [
      { id: 9, name: 'השחר' },
      { id: 8, name: 'תנובה' },
    ]);
    assertEqual(hits[0].supplier.id, 9);
  });

  test('חשבונית — ספק חדש מוצע עם פרטים לעריכה ולא נוצר אוטומטית', () => {
    const parsed = {
      supplierName: 'אביב שוקולד בע"מ',
      supplierVatId: '514123456',
      supplierPhone: '03-1234567',
      supplierAddress: 'ההגנה 12 תל אביב',
      supplierEmail: 'info@aviv.example',
      invoiceNumber: '68551',
      invoiceDate: '2026-12-01',
      lines: [{ name: 'חמאה 82.5% בלוק 20 ק״ג' }],
    };
    const suppliers = [{ id: 42, name: 'כפר תבור' }];
    assertOk(isUnknownInvoiceSupplier(parsed, suppliers));
    assertEqual(findExistingSupplierForInvoice(parsed, suppliers), null);
    const proposal = proposeSupplierFromInvoice(parsed, {
      categories: [
        { id: 7, name: 'אריזות', isPackaging: true },
        { id: 3, name: 'חומרי גלם' },
      ],
    });
    assertEqual(proposal.name, 'אביב שוקולד בע"מ');
    assertEqual(proposal.vatId, '514123456');
    assertEqual(proposal.phone, '03-1234567');
    assertEqual(proposal.address, 'ההגנה 12 תל אביב');
    assertEqual(proposal.email, 'info@aviv.example');
    assertEqual(proposal.categoryId, 3);
    assertOk(proposal.notes.includes('68551'));
    assertOk(proposal.notes.includes('חמאה'));
    assertOk(buildSupplierNotesFromInvoice(parsed).includes('נוצר מסריקת חשבונית'));
    const vatHit = suggestSupplierMatches('שם אחר', [{ id: 1, name: 'ישן', vatId: '514-123456' }], { vatId: '514123456' });
    assertEqual(vatHit[0].supplier.id, 1);
    assertEqual(vatHit[0].reason, 'ח.פ. זהה');
    const known = { supplierName: 'כפר תבור בע"מ' };
    assertOk(!isUnknownInvoiceSupplier(known, suppliers));
  });

  test('חשבונית — חילוץ שומר טלפון כתובת ואימייל של הספק', () => {
    const parsed = normalizeParsedInvoice({
      supplierName: 'אביב שוקולד בע"מ',
      supplierVatId: '514123456',
      supplierPhone: '03-1234567',
      supplierAddress: 'ההגנה 12',
      supplierEmail: 'a@b.c',
      lines: [{ name: 'חמאה', sku: '33-001', packageWeightKg: 20, unitPrice: 440 }],
    });
    assertEqual(parsed.supplierPhone, '03-1234567');
    assertEqual(parsed.supplierAddress, 'ההגנה 12');
    assertEqual(parsed.supplierEmail, 'a@b.c');
    const upgrade = collectMaterialUpgradeFromLine(parsed.lines[0]);
    assertEqual(upgrade.sku, '33-001');
    assertEqual(upgrade.packageWeightGrams, 20000);
    assertOk(invoiceParsePrompt().includes('supplierPhone'));
  });

  test('חשבונית — מחיר לאריזה מחולק למשקל ונותן מחיר אמיתי לק״ג', () => {
    const line = {
      name: 'חמאה פלטות 10 ק״ג',
      unitPrice: 340,
      priceBasis: 'per_package',
      packageWeightKg: 10,
    };
    const preview = computeInvoicePricePreview(line);
    assertEqual(preview.basis, 'per_package');
    assertEqual(preview.packagePrice, 340);
    assertEqual(preview.perKg, 34);
    assertEqual(priceBasisLabel('per_package'), 'מחיר לאריזה');
    assertEqual(priceBasisLabel('per_kg'), 'מחיר לק״ג');
    assertEqual(guessMaterialKindFromLine({ name: 'קופסת קרטון' }), 'packaging');
    assertEqual(guessMaterialKindFromLine({ name: 'סבון כלים' }), 'cleaning');
    assertEqual(guessMaterialKindFromLine({ name: 'חמאה' }), 'raw');
    assertEqual(materialKindLabel('cleaning'), 'ניקיון ותחזוקה');
    const cats = [
      { id: 1, name: 'חומרי גלם' },
      { id: 2, name: 'אריזות', isPackaging: true },
      { id: 3, name: 'חומרי ניקיון', isCleaning: true },
    ];
    assertEqual(resolveInvoiceCategoryId(cats, 'packaging'), 2);
    assertEqual(resolveInvoiceCategoryId(cats, 'cleaning'), 3);
    assertEqual(resolveInvoiceCategoryId(cats, 'raw'), 1);
  });

  test('חשבונית — משדרג פרופיל בלי ליצור כפילות ובלי לדרוס מחיר', () => {
    const patch = planMaterialUpgrade(
      { name: 'קמח', sku: '', packageWeightGrams: null, synonyms: [], unit: '' },
      { name: 'קמח לחם 25 קג', sku: 'FL25', packageWeightKg: 25, unit: 'שק', unitPrice: 99 },
    );
    assertEqual(patch.sku, 'FL25');
    assertEqual(patch.packageWeightGrams, 25000);
    assertOk(patch.synonyms.includes('קמח לחם 25 קג'));
    assertEqual(patch.unit, 'שק');
    assertEqual(Object.prototype.hasOwnProperty.call(patch, 'unitPrice'), false);
    assertOk(isFirstMaterialScan({ name: 'קמח' }));
    assertOk(!isFirstMaterialScan({ invoiceScannedAt: '2026-11-17T10:00:00.000Z' }));
  });

  test('חשבונית — סריקות בגיבוי ובענן (מגרסה 649)', () => {
    const counts = summarizeBackupData(enrichBackupData({
      invoiceScans: [{ id: 1 }],
      invoiceScanLines: [{ id: 1 }, { id: 2 }],
    }));
    assertEqual(counts.invoiceScans, 1);
    assertEqual(counts.invoiceScanLines, 2);
    assertOk(formatBackupSummary(counts).includes('סריקות חשבונית'));
    assertEqual(COLLECTION_TABLE.invoiceScans, 'sync_invoice_scans');
    assertEqual(SYNC_ORDER.includes('invoiceScans'), true);
  });

  test('חשבונית — קטלוג ל-AI כולל ספקים וחומרים', () => {
    const cat = catalogForAi({
      suppliers: [{ id: 1, name: 'השחר' }],
      materials: [{ id: 2, name: 'קמח', sku: 'X', synonyms: ['קמח לחם'], supplierId: 1, unit: 'קג', packageWeightGrams: 25000, unitPrice: 80 }],
    });
    assertEqual(cat.suppliers[0].name, 'השחר');
    assertEqual(cat.materials[0].sku, 'X');
    assertOk(invoiceParsePrompt().includes('priceBasis'));
    assertEqual(GEMINI_INVOICE_MODEL, 'gemini-3.8-flash');
    assertOk(geminiGenerateContentUrl('abc').includes('gemini-3.8-flash'));
    assertOk(!geminiGenerateContentUrl('abc').includes('gemini-2.0-flash'));
    assertOk(GEMINI_INVOICE_FALLBACK_MODELS.includes('gemini-3.6-flash'));
    assertOk(GEMINI_INVOICE_FALLBACK_MODELS.includes('gemini-3.5-flash-lite'));
    assertOk(!GEMINI_INVOICE_FALLBACK_MODELS.includes('gemini-3.7-flash'));
    assertOk(!GEMINI_INVOICE_FALLBACK_MODELS.includes('gemini-2.0-flash'));
    assertOk(formatGeminiInvoiceError('This model models/gemini-2.0-flash is no longer available').includes('מודל הסריקה התחלף'));
    const busy = 'This model is currently experiencing high demand. Spikes in demand are usually temporary. Please try again later.';
    assertOk(isGeminiCapacityError(busy, 503));
    assertOk(shouldTryNextGeminiModel(busy, 503));
    assertOk(formatGeminiInvoiceError(busy, 503).includes('עמוסה'));
    assertOk(!formatGeminiInvoiceError(busy, 503).includes('high demand'));
    assertOk(!shouldTryNextGeminiModel('API key not valid. Please pass a valid API key.', 400));
  });

  await testAsync('חשבונית — כש-3.8 עמוס נופלים למודל הבא', async () => {
    const calls = [];
    const fetchImpl = async (url) => {
      calls.push(url);
      if (String(url).includes('gemini-3.8-flash')) {
        return {
          ok: false,
          status: 503,
          json: async () => ({ error: { message: 'This model is currently experiencing high demand. Spikes in demand are usually temporary. Please try again later.' } }),
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          candidates: [{ content: { parts: [{ text: '{"supplierName":"השחר","lines":[{"name":"קמח"}]}' }] } }],
        }),
      };
    };
    const parsed = await generateGeminiInvoiceJson('key', { contents: [] }, { fetchImpl, timeoutMs: 500 });
    assertEqual(parsed.supplierName, 'השחר');
    assertEqual(parsed.lines[0].name, 'קמח');
    assertOk(calls[0].includes('gemini-3.8-flash'));
    assertOk(calls[1].includes('gemini-3.6-flash'));
    assertEqual(calls.length, 2);
  });

  await testAsync('מה מייצרים היום 813 — מזין קודם, מוכן ובעבודה לא מסומנים, ופג תוקף מסומן', async () => {
    const { buildDayList, materialState } = await import('../js/day-materials.js?v=820');
    const day = '2026-12-28';
    const run = (o) => ({ status: 'completed', outputKg: 10, processAllocations: [], ...o });
    assertEqual(JSON.stringify(materialState([run({ expiresAt: '2026-12-30' }), run({ outputKg: 2, expiresAt: '2026-12-29' }), run({ expiresAt: '2026-12-01' })], day)), '{"kind":"ready","kg":12,"expiresAt":"2026-12-29"}');
    assertEqual(materialState([run({ outputKg: null, status: 'active' })], day).kind, 'working');
    assertEqual(materialState([run({ outputKg: null })], day).kind, 'ready', 'הסתיימה בלי משקל');
    assertEqual(materialState([run({ expiresAt: '2026-12-27' })], day).kind, 'expired');
    assertEqual(materialState([run({ closedManually: true })], day).kind, 'none');
    const row = (id, kind, from = []) => ({ flow: { id, name: `f${id}`, materials: from.map((f) => ({ pullFlowId: f })) }, state: { kind }, hasSteps: true });
    const show = (rows, ids) => buildDayList(rows, ids).map((r) => `${r.flow.id}${r.checked ? '+' : '-'}`).join(' ');
    assertEqual(show([row(1, 'none', [2]), row(2, 'none', [3]), row(3, 'none'), row(9, 'none')], [1]), '3+ 2+ 1+', 'שרשרת שלמה, בלי תזרים שלא קשור');
    assertEqual(show([row(1, 'ready', [2]), row(2, 'none')], [1]), '2- 1-', 'המוצר של המזין כבר מוכן');
    assertEqual(show([row(1, 'ready', [2]), row(2, 'none')], [1, 2]), '2+ 1-', 'המזין משויך גם ישירות');
    assertEqual(show([row(1, 'expired', [2]), row(2, 'working')], [1]), '2- 1+');
    assertEqual(show([row(1, 'none', [2]), row(2, 'none', [1])], [1]), '2+ 1+', 'מעגל לא נתקע');
    assertEqual(show([{ ...row(1, 'none'), hasSteps: false }], [1]), '1-', 'בלי שלבים אי אפשר להפעיל');
  });

  await testAsync('חשבונית — מפתח לא תקין לא עובר למודל הבא', async () => {
    const calls = [];
    const fetchImpl = async (url) => {
      calls.push(url);
      return {
        ok: false,
        status: 400,
        json: async () => ({ error: { message: 'API key not valid. Please pass a valid API key.' } }),
      };
    };
    let caught = null;
    try {
      await generateGeminiInvoiceJson('bad', { contents: [] }, { fetchImpl, timeoutMs: 500 });
    } catch (err) {
      caught = err;
    }
    assertOk(caught, 'חייב להיכשל על מפתח לא תקין');
    assertOk(caught.message.includes('מפתח'));
    assertEqual(calls.length, 1);
  });

  test('חשבונית — שורת בדיקה שומרת שיוך ולא יוצרת אוטומטית', () => {
    const line = buildReviewedLine({
      line: { name: 'קמח', unitPrice: 80, priceBasis: 'per_package' },
      material: { id: 4, name: 'קמח', unitPrice: 80, packageWeightGrams: 25000 },
      action: 'link',
    });
    assertEqual(line.action, 'link');
    assertEqual(line.materialId, 4);
    assertEqual(line.price.status, 'match');
  });

  test('sync — recipeVersions באוסף וטביעת אצבע כוללת גרסה', () => {
    assertEqual(COLLECTION_TABLE.recipeVersions, 'sync_recipe_versions');
    assertOk(SYNC_ORDER.indexOf('recipeVersions') > SYNC_ORDER.indexOf('recipes'));
    assertOk(SYNC_ORDER.indexOf('recipeVersions') < SYNC_ORDER.indexOf('recipeIngredients'));
    const fp = rowFingerprint('recipeIngredients', {
      recipeId: 1, recipeVersionId: 9, name: 'קמח', rawMaterialId: 3, sortOrder: 1,
    });
    assertOk(fp.includes('|9|'));
  });


  // ---- חישובי כסף ויחידות (נעילת התנהגות) ----
  test('יחידות מתכון — כל הכתיבים של גרם ומ"ל מזוהים כגרם', () => {
    for (const u of ['גרם', 'גרמים', 'גר', "גר'", 'גר׳', 'ג', "ג'", 'g', 'gr', 'grams', 'מ"ל', 'מ״ל', 'מל', 'ml', 'מיליליטר']) {
      assertEqual(normalizeRecipeUnitKind(u), 'g', `normalizeRecipeUnitKind(${u})`);
      assertEqual(normalizeImportUnit(u), 'g', `normalizeImportUnit(${u})`);
    }
  });

  test('יחידות מתכון — ק"ג וליטר לא משתנים, ומילים דומות לא נתפסות כגרם', () => {
    for (const u of ['ק"ג', 'ק״ג', 'קג', 'kg', 'קילו']) assertEqual(normalizeRecipeUnitKind(u), 'kg', u);
    for (const u of ['ליטר', "ל'", 'ל׳']) assertEqual(normalizeRecipeUnitKind(u), 'l', u);
    for (const u of ['גרעינים', 'גבינה', 'גלידה']) assertOk(normalizeRecipeUnitKind(u) !== 'g', u);
  });

  test('עלות שורת מתכון — גרם, ק"ג וליטר לפי מחיר לק"ג', () => {
    const mat = { unitPrice: 40, packageWeightGrams: 1000 }; // 40 ₪ לק"ג
    assertApprox(computeIngredientLineCost({ quantity: 250, unitKind: 'g' }, mat), 10);
    assertApprox(computeIngredientLineCost({ quantity: 2, unitKind: 'kg' }, mat), 80);
    assertApprox(computeIngredientLineCost({ quantity: 0.5, unitKind: 'l' }, mat), 20);
    assertApprox(computeIngredientLineCost({ quantity: 200, unit: 'גר' }, mat), 8);
    assertEqual(computeIngredientLineCost({ quantity: 0, unitKind: 'kg' }, mat), 0);
    assertEqual(computeIngredientLineCost({ quantity: 1, unitKind: 'kg' }, null), 0);
  });

  test('מחיר לק"ג מאריזה', () => {
    assertApprox(computePricePerKg(125, 25000), 5);   // שק קמח 25 ק"ג ב-125 ₪
    assertApprox(computePricePerKg(18, 500), 36);     // 500 גרם ב-18 ₪
    assertEqual(computePricePerKg(10, 0), null);
    assertEqual(computePricePerKg(0, 1000), null);
  });

  test('ערך ועלות ייצור למוצר', () => {
    const unitProduct = { id: 1, unitPrice: 30, priceUnit: 'unit', rawMaterialsCost: 8, packagingCost: 1.5, additionalCosts: 0.5 };
    assertApprox(productUnitCost(unitProduct), 10);
    assertApprox(productLineValue(unitProduct, 4), 120);
    const cost = productProductionCost(unitProduct, { 1: 4 });
    assertApprox(cost.cost, 40);
    assertApprox(cost.costRaw, 32);
    const kgProduct = { id: 2, unitPrice: 80, priceUnit: 'kg' };
    assertApprox(productLineValue(kgProduct, 2.5), 200);
    const kgUnits = { id: 3, unitPrice: 100, priceUnit: 'kg_units', unitWeightKg: 0.25 };
    assertApprox(productLineValue(kgUnits, 8), 200); // 8 יחידות × 0.25 ק"ג × 100 ₪
  });


  test('מעקב שגיאות — טקסט הודעה וסינון רעש', () => {
    assertEqual(errorMessageOf(new TypeError('x is undefined')), 'TypeError: x is undefined');
    assertEqual(errorMessageOf(new Error('בדיקה')), 'בדיקה');
    assertEqual(errorMessageOf('טקסט'), 'טקסט');
    assertEqual(errorMessageOf(null), '');
    assertOk(shouldIgnoreClientError('TypeError: Failed to fetch'));
    assertOk(shouldIgnoreClientError('ResizeObserver loop limit exceeded'));
    assertOk(shouldIgnoreClientError('Script error.'));
    assertOk(shouldIgnoreClientError(''));
    assertOk(!shouldIgnoreClientError('TypeError: Cannot read properties of undefined'));
  });

  test('מעקב שגיאות — שגיאה זהה מזוהה גם בגרסה אחרת, ושורה נחתכת לגבולות', () => {
    const a = clientErrorFingerprint('boom', 'Error: boom\n    at f (https://x/js/db.js?v=820:10:5)');
    const b = clientErrorFingerprint('boom', 'Error: boom\n    at f (https://x/js/db.js?v=820:10:5)');
    const c = clientErrorFingerprint('boom', 'Error: boom\n    at g (https://x/js/calc.js?v=820:3:1)');
    assertEqual(a, b);
    assertOk(a !== c);
    const row = buildClientErrorRow({ message: 'x'.repeat(5000), stack: 's'.repeat(9000), repeatCount: 0 });
    assertEqual(row.message.length, 2000);
    assertEqual(row.stack.length, 8000);
    assertEqual(row.repeat_count, 1);
    assertOk(!('user_id' in row));
  });

  test('מעקב שגיאות — קיבוץ שגיאות זהות במסך המנהל', () => {
    const rows = [
      { message: 'boom', stack: 'Error: boom\n at f (a.js:1)', created_at: '2026-12-10T10:00:00Z', app_version: '573', user_agent: 'iPhone', repeat_count: 3 },
      { message: 'boom', stack: 'Error: boom\n at f (a.js:1)', created_at: '2026-12-11T10:00:00Z', app_version: '574', user_agent: 'Macintosh' },
      { message: 'other', stack: '', created_at: '2026-12-09T10:00:00Z' },
    ];
    const g = groupClientErrors(rows);
    assertEqual(g.length, 2);
    assertEqual(g[0].message, 'boom');
    assertEqual(g[0].count, 4);
    assertEqual(g[0].lastAt, '2026-12-11T10:00:00Z');
    assertEqual(g[0].firstAt, '2026-12-10T10:00:00Z');
    assertEqual([...g[0].versions].sort().join(','), '573,574');
  });

  test('רווחיות לפי מוצר — רווח, אחוז, מיון, חודשים ופחת', () => {
    const products = [
      { id: 1, name: 'עוגה', unitPrice: 50, priceUnit: 'unit', rawMaterialsCost: 20 },          // 60%
      { id: 2, name: 'מאפה', unitPrice: 10, priceUnit: 'unit', rawMaterialsCost: 9 },            // 10% — נמוך
      { id: 3, name: 'מפסיד', unitPrice: 10, priceUnit: 'unit', rawMaterialsCost: 12 },          // הפסד
      { id: 4, name: 'בלי עלות', unitPrice: 30, priceUnit: 'unit' },
      { id: 5, name: 'בלי מחיר', unitPrice: 0, priceUnit: 'unit', rawMaterialsCost: 5 },
      { id: 6, name: 'לפי קילו', unitPrice: 80, priceUnit: 'kg', rawMaterialsCost: 30, packagingCost: 2 },
      { id: 7, name: 'עלות חשודה', unitPrice: 22, priceUnit: 'unit', rawMaterialsCost: 0.11 },
    ];
    const map = buildProductMap(products);
    const r = computeProductProfitability([
      { productId: 1, quantity: 10, date: '2026-11-03' },
      { productId: 1, quantity: 5, date: '2026-12-01' },
      { productId: 1, quantity: 1, date: '2026-12-02', isWaste: true },
      { productId: 2, quantity: 10, date: '2026-12-01' },
      { productId: 3, quantity: 10, date: '2026-12-01' },
      { productId: 4, quantity: 10, date: '2026-12-01' },
      { productId: 5, quantity: 10, date: '2026-12-01' },
      { productId: 6, quantity: 2.5, date: '2026-12-01' },
      { productId: 7, quantity: 10, date: '2026-12-01' },
      { productId: 99, quantity: 3, date: '2026-12-01' },
    ], map);
    const cake = r.rows.find((x) => x.productId === 1);
    assertEqual(cake.qty, 15);
    assertEqual(cake.wasteQty, 1);
    assertApprox(cake.value, 750);
    assertApprox(cake.cost, 320);           // 16 × 20 — הפחת עולה כסף
    assertApprox(cake.profit, 430);
    assertApprox(cake.marginPct, 57.3);
    assertApprox(cake.months['2026-11'].profit, 300);
    assertApprox(cake.months['2026-12'].profit, 130);
    assertEqual(r.months.join(','), '2026-11,2026-12');
    const kg = r.rows.find((x) => x.productId === 6);
    assertApprox(kg.value, 200);
    assertApprox(kg.cost, 80);
    assertEqual(r.rows.find((x) => x.productId === 2).status, 'low');
    assertEqual(r.rows.find((x) => x.productId === 3).status, 'loss');
    assertEqual(r.rows.find((x) => x.productId === 4).status, 'missing-cost');
    assertEqual(r.rows.find((x) => x.productId === 5).status, 'missing-price');
    assertEqual(r.rows[0].productId, 1);                       // הכי רווחי ראשון
    assertEqual(r.rows.slice(-2).every((x) => !x.complete), true); // חסרי נתונים בסוף
    assertEqual(r.incomplete.length, 2);
    assertEqual(r.losing.length, 1);
    assertEqual(r.rows.find((x) => x.productId === 7).status, 'suspect');
    assertEqual(r.suspect.length, 1);
    assertApprox(r.totals.value, 750 + 100 + 100 + 200 + 220); // בלי 4 ו-5
    assertApprox(r.totals.profit, 430 + 10 - 20 + 120 + 218.9);
    assertOk(LOW_MARGIN_PCT > 0);
  });
  test('שרשרת עקיבות — מנת ספק → בישול → משיכה → ערבוב → מוצר, בשני הכיוונים', () => {
    const flows = [{ id: 1, flowKind: 'process', name: 'תפוחים מבושלים', materials: [{ id: 'm1', name: 'תפוח עץ' }, { id: 'm2', name: 'סוכר' }] }];
    const runs = [
      { id: 10, flowId: 1, flowKind: 'process', processBatchCode: 'P-26335-01', date: '2026-12-01', inputKg: 1500, outputKg: 800, costPerKg: 18.75,
        materialLots: [{ materialId: 'm1', lots: [{ code: 'APL-77', kg: 1500 }] }, { materialId: 'm2', lots: [{ code: 'SUG-1' }] }],
        processAllocations: [
          { id: 'a1', productRunId: 30, kg: 300 },
          { id: 'a2', consumerRunId: 20, kg: 100 },
          { id: 'a3', mixTargetRunId: 40, kg: 50 },
        ],
        processWaste: [{ kg: 10, reason: 'נשפך' }] },
      { id: 20, flowId: 2, flowKind: 'process', processBatchCode: 'P-26336-01', date: '2026-12-02', outputKg: 120,
        supplierLots: 'CIN-5', processPulls: [{ id: 'a2', sourceRunId: 10, kg: 100 }],
        processAllocations: [{ id: 'b1', productRunId: 31, kg: 120 }] },
      { id: 40, flowId: 1, flowKind: 'process', processBatchCode: 'P-26340-01', mixedFrom: ['P-26335-01'], outputKg: 50 },
      { id: 30, flowName: 'שטרודל תפוח', batchNumber: '56', date: '2026-12-03', processUseCopies: [{ id: 'a1', sourceRunId: 10, kg: 300 }] },
      { id: 31, flowName: 'שטרודל קינמון', batchNumber: '57', date: '2026-12-04' },
      { id: 32, flowName: 'עוגת גבינה', batchNumber: '58', date: '2026-12-04' },
    ];
    const entriesByRun = new Map([
      [30, [{ productId: 1, quantity: 200 }, { productId: 1, quantity: 40 }, { productId: 9, quantity: 5, isWaste: true }]],
      [31, [{ productId: 2, quantity: 90 }]],
      [32, [{ productId: 3, quantity: 30 }]],
    ]);
    const productMap = new Map([[1, { name: 'שטרודל תפוח 30' }], [2, { name: 'שטרודל קינמון' }], [3, { name: 'עוגת גבינה' }]]);
    const ingredientBatchesByRun = new Map([[32, [{ packagingBatchNumber: 'CHS-9', ingredientName: 'גבינה', supplierName: 'תנובה' }]]]);
    const graph = buildTraceGraph({ runs, flows, entriesByRun, productMap, ingredientBatchesByRun });

    // קדימה: מנת תפוחים של הספק
    const fwd = traceQuery(graph, 'apl-77');
    assertEqual(fwd.lots.length, 1, 'מנה אחת');
    assertEqual(fwd.lots[0].material, 'תפוח עץ', 'שם החומר מהתזרים');
    assertEqual(fwd.lots[0].chain.map((c) => c.node.runId).sort().join(','), '10,20,30,31,40', 'כל השרשרת, בלי עוגת הגבינה');
    assertEqual(fwd.lots[0].products.map((p) => `${p.name}:${p.qty}`).join('|'), 'שטרודל תפוח 30:240|שטרודל קינמון:90', 'מוצרים, בלי פחת');

    // אחורה: אצוות מוצר 57 → קינמון + תפוחים
    const back = traceQuery(graph, '57');
    assertEqual(back.runs.length, 1, 'אצווה 57');
    assertEqual(back.runs[0].lots.map((l) => l.code).sort().join(','), 'APL-77,CIN-5,SUG-1', 'כל מנות הספק');
    assertEqual(back.runs[0].lots.length, 3, 'בלי כפילויות');

    // מנה שנרשמה ישירות במוצר
    assertEqual(traceQuery(graph, 'CHS-9').lots[0].products[0].name, 'עוגת גבינה', 'מנת גבינה → עוגת גבינה');

    // התאמה מדויקת קודמת לחלקית
    assertEqual(traceQuery(graph, '5').runs.length, 4, 'בלי התאמה מדויקת — חלקית (56, 57, 58 ו-P-26335-01)');
  });

  test('דוח אצווה — יתרה, פחת, לאן הלך', () => {
    const graph = buildTraceGraph({ runs: [
      { id: 1, flowKind: 'process', processBatchCode: 'P-26001-01', outputKg: 800, processWaste: [{ kg: 10 }],
        processAllocations: [{ id: 'x', productRunId: 2, kg: 300 }] },
      { id: 2, batchNumber: '70' },
    ] });
    const rep = batchReport(graph, 1);
    assertEqual(rep.usedKg, 300, 'שויך');
    assertEqual(rep.wasteKg, 10, 'פחת');
    assertEqual(rep.remainingKg, 490, 'יתרה');
    assertEqual(rep.targets[0].node.code, '70', 'הלך לאצווה 70');
    assertEqual(batchReport(graph, 2).sources[0].node.code, 'P-26001-01', 'אצווה 70 קיבלה מהבישול');
    assertEqual(splitLotText('A1, B2\nC3;').join('|'), 'A1|B2|C3', 'פיצול טקסט מנות');
    assertEqual(supplierLotsOfRun({ supplierLots: 'A1\nA1' }).length, 1, 'בלי כפילויות');
  });

  test('מנות אחרונות — לפי חומר, מהחדש לישן, מתזרים חומר ומתזרים מוצר', () => {
    const flows = [{ id: 1, materials: [{ id: 'm1', name: 'תפוח עץ', rawMaterialId: 5 }, { id: 'm2', name: 'סוכר' }] }];
    const runs = [
      { id: 1, flowId: 1, date: '2026-11-01', materialLots: [{ materialId: 'm1', lots: [{ code: 'APL-1' }] }, { materialId: 'm2', lots: [{ code: 'SUG-1' }] }] },
      { id: 2, flowId: 1, date: '2026-12-01', materialLots: [{ materialId: 'm1', lots: [{ code: 'APL-2' }] }] },
      { id: 3, date: '2026-11-15', runPortionLogs: [{ ingredientBatches: [{ name: 'סוכר', packagingBatchNumber: 'SUG-2', supplierName: 'סוגת' }] }] },
      { id: 4, date: '2026-12-05', steps: [{ portionBatches: [{ ingredientBatches: [{ rawMaterialId: 5, name: 'תפוחים', packagingBatchNumber: 'APL-3', recordedAt: '2026-12-05T08:00' }] }] }] },
    ];
    const idx = collectRecentLots(runs, flows);
    assertEqual(recentLotsFor(idx, { rawMaterialId: 5, name: 'תפוח עץ' }).map((r) => r.code).join(','), 'APL-3,APL-2,APL-1', 'תפוח לפי מזהה ושם');
    assertEqual(recentLotsFor(idx, { name: ' סוכר ' }).map((r) => r.code).join(','), 'SUG-2,SUG-1', 'סוכר לפי שם');
    assertEqual(recentLotsFor(idx, { name: 'סוכר' })[0].supplier, 'סוגת', 'שם ספק נשמר');
    assertEqual(recentLotsFor(idx, { rawMaterialId: 5 }, 1).length, 1, 'מגבלה');
    assertEqual(recentLotsFor(idx, { name: 'קמח' }).length, 0, 'חומר בלי רישום');
  });

  test('אצוות פתוחות יותר מיומיים — מוצר פעיל, וחומר בתהליך בלי משקל יציאה', () => {
    const now = Date.parse('2026-12-11T12:00:00Z');
    const r = findStaleOpenRuns([
      { id: 1, status: 'active', batchNumber: '118', startedAt: '2026-11-05T08:00:00Z' },
      { id: 2, status: 'active', batchNumber: '128', startedAt: '2026-12-10T08:00:00Z' },
      { id: 3, status: 'completed', batchNumber: '119', startedAt: '2026-11-16T08:00:00Z' },
      { id: 4, flowKind: 'process', status: 'active', processBatchCode: 'P-26335-01', startedAt: '2026-11-30T21:28:00Z' },
      { id: 5, flowKind: 'process', status: 'active', processBatchCode: 'P-26330-01', startedAt: '2026-11-26T08:00:00Z', outputKg: 800 },
      { id: 6, flowKind: 'process', status: 'active', processBatchCode: 'P-26320-01', date: '2026-11-16', closedManually: true },
    ], now);
    assertEqual(r.map((x) => x.run.id).join(','), '1,4', 'רק 118 והתפוחים');
    assertEqual(r[0].days, 36, '36 ימים');
    assertEqual(r[1].isProcess, true, 'חומר בתהליך');
  });

  test('אצווה תקועה — מוצר אחרי 6 ימים, חומר בתהליך אחרי יומיים', () => {
    const now = Date.parse('2026-12-12T12:00:00Z');
    const r = findStaleOpenRuns([
      { id: 1, status: 'active', batchNumber: '2634101', startedAt: '2026-12-07T08:00:00Z' }, // 5 ימים
      { id: 2, status: 'active', batchNumber: '2633901', startedAt: '2026-12-05T08:00:00Z' }, // 7 ימים
      { id: 3, flowKind: 'process', status: 'active', processBatchCode: 'P-26343-01', startedAt: '2026-12-09T08:00:00Z' }, // 3 ימים
    ], now);
    assertEqual(r.map((x) => x.run.id).join(','), '2,3');
  });

  test('מספר אצווה — שנה + יום בשנה + מספר רץ יומי', async () => {
    const m = await import('../js/process-materials-math.js?v=820');
    assertEqual(m.formatProductBatchNumber('2026-12-12', 1), '2634601');
    assertEqual(m.formatProductBatchNumber('2027-01-01', 12), '2700112');
    assertEqual(m.formatProductBatchNumber('2028-12-31', 3), '2836603', 'שנה מעוברת — יום 366');
    const runs = [
      { batchNumber: '130' }, { batchNumber: '2634601' }, { batchNumber: '2634603' },
      { batchNumber: '2634501' }, { batchNumber: 'P-26346-01' }, { batchNumber: 'A-2026-042' },
    ];
    assertEqual(m.nextProductBatchNumber(runs, '2026-12-12'), '2634604', 'אחרי הגבוה של היום');
    assertEqual(m.nextProductBatchNumber(runs, '2026-12-13'), '2634701', 'יום חדש מתחיל מ-01');
    assertEqual(m.nextProductBatchNumber([], '2026-12-12'), '2634601');
  });

  test('מנה בתזרים — מספרים ממכשיר אחר: מוצאים לפי שם', () => {
    const presets = [
      { id: 25, name: 'מי סוכר', sourceRecipeId: 19, weight: 55.15 },
      { id: 26, name: 'מי סוכר', sourceRecipeId: 19, weight: 55.15 },
      { id: 84, name: 'מי סוכר', weight: 0.001 },
      { id: 27, name: 'מאפינס שוקולד', sourceRecipeId: 40 },
      { id: 29, name: 'פלטה סולת', sourceRecipeId: 25, weight: 67.04 },
      { id: 31, name: 'פלטת גזר', sourceRecipeId: 50 },
      { id: 60, name: 'שקדים', sourceRawMaterialId: 7, weight: 1 },
    ];
    const recipes = [{ id: 19, name: 'מי סוכר' }, { id: 25, name: 'פלטה סולת' }, { id: 29, name: 'מילוי פרג- עם סוכר' }, { id: 40, name: 'מאפינס שוקולד' }, { id: 50, name: 'עוגת גזר' }];
    const materials = [{ id: 7, name: 'שקדים' }, { id: 8, name: 'פרג' }];
    const cat = { presets, recipes, materials };
    // אצווה 127: «מי סוכר» עם preset 27 ומתכון 29 (של מכשיר אחר)
    const a = resolvePortionRefs({ name: 'מי סוכר', presetId: 27, sourceRecipeId: 29, weight: 55.15 }, cat);
    assertEqual(`${a.presetId}/${a.recipeId}/${a.byName}`, '25/19/true', 'מי סוכר → מתכון מי סוכר');
    // «פלטה סולת» עם preset 31 (פלטת גזר) אבל מתכון 25 נכון
    const b = resolvePortionRefs({ name: 'פלטה סולת', presetId: 31, sourceRecipeId: 25 }, cat);
    assertEqual(`${b.presetId}/${b.recipeId}`, '29/25', 'פלטה סולת נשאר נכון');
    // מספרים תואמים — לא נוגעים
    const c = resolvePortionRefs({ name: 'פלטת גזר', presetId: 31, sourceRecipeId: 50 }, cat);
    assertEqual(`${c.presetId}/${c.recipeId}/${c.byName}`, '31/50/false', 'שם שונה ממתכון אבל מקושר במנה');
    // בלי שם — כמו פעם
    assertEqual(resolvePortionRefs({ presetId: 27 }, cat).recipeId, 40, 'בלי שם: לפי מספר');
    // חומר גלם ישיר
    const d = resolvePortionRefs({ name: 'שקדים', presetId: 27, sourceRawMaterialId: 8, weight: 2 }, cat);
    assertEqual(`${d.presetId}/${d.recipeId}/${d.rawMaterialId}/${d.weightKg}`, '60/null/7/2', 'שקדים → חומר שקדים');
    // שם שלא קיים בכלל — נופל למספר
    const e = resolvePortionRefs({ name: 'תפוחים מבושלים', presetId: 27, sourceRecipeId: 29 }, cat);
    assertEqual(`${e.presetId}/${e.recipeId}/${e.rawMaterialId}`, 'null/null/null', 'בלי התאמה בשם — לא ידוע, לא מנה שגויה');
    assertEqual(resolvePortionRefs({ name: 'פרג', presetId: 27 }, cat).rawMaterialId, 8, 'שם של חומר גלם');
  });

  test('מספרי מנה לבד — מהישן לחדש, פיצול, פג תוקף, מנה תפוסה וחוסר', async () => {
    const { planAutoLots, lotExpired } = await import('../js/auto-lots.js?v=820');
    const KG = 'ק"ג';
    const materials = [{ id: 1, name: 'קמח', unit: KG, active: true }, { id: 2, name: 'סוכר', unit: KG, active: true }];
    const balances = [{ rawMaterialId: 1, qtyOnHand: 60, unit: KG }, { rawMaterialId: 2, qtyOnHand: 5, unit: KG }];
    const lots = [
      { id: 12, rawMaterialId: 1, qtyOnHand: 30, unit: KG, packagingBatchNumber: 'C', expiresAt: '2027-03-01', status: 'open' },
      { id: 10, rawMaterialId: 1, qtyOnHand: 10, unit: KG, packagingBatchNumber: 'A', expiresAt: '2026-12-01', status: 'open' },
      { id: 11, rawMaterialId: 1, qtyOnHand: 20, unit: KG, packagingBatchNumber: '', expiresAt: '2027-01-15', status: 'open' },
      { id: 20, rawMaterialId: 2, qtyOnHand: 5, unit: KG, packagingBatchNumber: 'S1', expiresAt: '2027-05-01', status: 'open' },
    ];
    const need = (name, rawMaterialId, qty, unit = KG) => ({ name, rawMaterialId, qty, unit });
    const show = (needs, held) => planAutoLots({ needs, held, materials, balances, lots })
      .map((p) => `${p.lots.map((l) => `${l.code}:${l.kg ?? 'היתר'}`).join('+')}${p.missing ? ` חסר ${p.missing}` : ''}`).join(' | ');
    assertEqual(show([need('קמח', 1, 8)]), 'A:היתר', 'מנה אחת מספיקה');
    assertEqual(show([need('קמח', 1, 35)]), 'A:10+תוקף 15.01.2027:20+C:היתר', 'שלוש מנות, הישנה קודם');
    assertEqual(show([need('קמח', 1, 8000, 'גרם')]), 'A:היתר', 'גרם מול ק״ג');
    assertEqual(show([need('קמח', 1, 8)], [need('קמח', 1, 6)]), 'A:4+תוקף 15.01.2027:היתר', 'אצווה פתוחה אחרת תפסה 6');
    assertEqual(show([need('סוכר', 2, 7)]), 'S1:היתר חסר 2', 'אין מספיק');
    assertEqual(show([need('סוכר', 2, 0), need('מלח', 3, 1)]), 'S1:היתר | ', 'בלי כמות: המנה הראשונה; לא במלאי: ריק');
    const [first] = planAutoLots({ needs: [need('קמח', 1, 8)], materials, balances, lots });
    assertEqual(`${lotExpired(first.lots[0], '2026-12-28')}/${lotExpired(first.lots[0], '2026-11-01')}`, 'true/false', 'פג תוקף ביום הייצור');
  });

  test('כמה נכנס — לפי הרכב המוצר, מוצר בק״ג, הרכב חסר, וחלוקה בין אצוות', async () => {
    const { materialByProducts, splitAcross } = await import('../js/finish-materials.js?v=820');
    const recipe = (id, grams) => ({ kind: 'recipe', recipeId: id, recipe: { id }, effectiveWeightGrams: grams, recipeTotalGrams: 1000, scaledIngredients: [] });
    const unit = { usesKg: false, totalWeightGrams: 500, components: [recipe(7, 350), recipe(8, 150)] };
    const byKg = { usesKg: true, totalWeightGrams: 2000, components: [recipe(7, 1500), recipe(8, 500)] };
    const none = { usesKg: false, totalWeightGrams: 0, components: [] };
    const run = (made, m = { recipeId: 7 }) => { const r = materialByProducts(made, m); return r.kg ?? r.why; };
    assertEqual(run([{ name: 'קטן', qty: 120, comp: unit }]), 42, '120 × 0.35');
    assertEqual(run([{ name: 'קטן', qty: 120, comp: unit }, { name: 'גדול', qty: 40, comp: byKg }]), 72, 'ועוד 40 ק״ג × 75%');
    assertEqual(run([{ name: 'קטן', qty: 1, comp: unit }, { name: 'חדש', qty: 5, comp: none }]), 'חסר הרכב: חדש');
    assertEqual(run([]), 'לא נרשם ייצור');
    assertEqual(run([{ name: 'קטן', qty: 1, comp: unit }], { recipeId: 99, names: ['אין'] }), 'החומר לא בהרכב המוצרים');
    const split = (kg) => { const r = splitAcross(kg, [{ id: 1, left: 10 }, { id: 2, left: 0 }, { id: 3, left: 5 }]); return `${r.takes.map((t) => `${t.id}:${t.kg}`).join('+')}/${r.short}`; };
    assertEqual([split(4), split(12), split(20)].join(' '), '1:4/0 1:10+3:2/0 1:10+3:5/5');
  });

  test('שעת סיום מוצעת — תמיד עכשיו; נשכחה: גם הפעולה האחרונה', () => {
    const now = new Date(2026, 11, 11, 15, 0).getTime();
    const fresh = suggestRunFinishTime({ startedAt: '2026-12-11T08:00:00' }, { nowMs: now });
    assertEqual(`${fresh.lastAt}/${fresh.at.getTime() === now}`, 'null/true', 'טרייה');
    const old = suggestRunFinishTime({
      startedAt: '2026-12-03T15:03:00',
      runPortionLogs: [{ recordedAt: '2026-12-03T16:30:00' }],
      steps: [{ startedAt: '2026-12-03T15:03:00', completedAt: null, portionBatches: [{ recordedAt: '2026-12-04T10:00:00.000Z' }] }],
    }, { entries: [{ createdAt: '2026-12-03T18:45:00' }], nowMs: now });
    assertEqual(old.at.getTime(), now, 'נשכחה');
    assertEqual(old.lastAt.toISOString(), '2026-12-04T10:00:00.000Z', 'הפעולה האחרונה (כולל שעה עם Z)');
    const bare = suggestRunFinishTime({ startedAt: '2026-11-05T13:15:32' }, { nowMs: now });
    assertEqual(bare.lastAt.getTime(), new Date(2026, 10, 5, 13, 15, 32).getTime(), 'בלי פעולות — שעת ההתחלה');
  });

  test('דף אצווה ציבורי — תצוגה, מספרי מנה, בלי מחירים, בריחה מ-HTML', async () => {
    const { renderBatchPageHTML, collectBatchLots, isBatchId, batchAuthHeaders } = await import('../api/batch.js?v=820');
    assertEqual(Object.keys(batchAuthHeaders('sb_secret_x')).sort().join(','), 'Accept,apikey', 'מפתח חדש — בלי Authorization');
    assertEqual(batchAuthHeaders('eyJabc').Authorization, 'Bearer eyJabc', 'מפתח ישן');
    assertEqual(isBatchId('0b6f1c9e-2d3a-4c5b-8e7f-1a2b3c4d5e6f'), true, 'uuid');
    assertEqual(isBatchId('127'), false, 'מספר מקומי לא עובר');
    assertEqual(isBatchId("x' or 1=1"), false, 'קלט זדוני');
    const run = {
      batchNumber: '127', flowName: 'פלטות <b>בסבוסה</b>', status: 'active', productId: 'p-uuid',
      startedAt: '2026-12-03T15:03:00', inputCost: 999, costPerKg: 77,
      runPortionLogs: [{ ingredientBatches: [
        { name: 'סוכר', supplierName: 'לויאני', packagingBatchNumber: '53583' },
        { name: 'סוכר', packagingBatchNumber: '53583' },
        { name: 'קמח', packagingBatchNumber: '' },
      ] }],
    };
    const steps = [
      { stepIndex: 1, stepName: 'אפייה', status: 'pending' },
      { stepIndex: 0, stepName: 'בצק', status: 'completed', completedAt: '2026-12-03T16:00:00',
        portionBatches: [{ ingredientBatches: [{ name: 'סולת', packagingBatchNumber: 'S-9' }] }] },
    ];
    const lots = collectBatchLots(run, steps);
    assertEqual(lots.map((l) => `${l.name}:${l.codes.join('+')}`).join(' | '), 'סוכר:53583 | סולת:S-9', 'מספרי מנה בלי כפילויות');
    const html = renderBatchPageHTML({ run, steps, entries: [{ productId: 'p-uuid', quantity: 192 }], productNames: new Map([['p-uuid', 'פלטה סולת']]) });
    assertOk(html.includes('פלטות &lt;b&gt;בסבוסה&lt;/b&gt;'), 'HTML מוברח');
    assertOk(html.includes('תצוגה בלבד'), 'תצוגה בלבד');
    assertOk(html.includes('בעבודה · 1/2 שלבים'), 'סטטוס');
    assertOk(html.indexOf('בצק') < html.indexOf('אפייה'), 'שלבים לפי סדר');
    assertOk(html.includes('פלטה סולת') && html.includes('192'), 'ייצור');
    assertOk(!html.includes('999') && !html.includes('77') && !html.includes('₪'), 'בלי מחירים ועלויות');
    assertOk(html.includes('noindex'), 'לא באינדקס של גוגל');
  });

  test('דף הסריקה — פרטי מוצר וחומרים בתהליך משויכים, בלי מחירים', async () => {
    const B = await import('../api/batch.js?v=820');
    const sid = '0b6f1c9e-2d3a-4c5b-8e7f-1a2b3c4d5e6f';
    const run = { batchNumber: '2634703', flowName: 'שטרודל תפוחים', date: '2026-12-13', status: 'active',
      labelInfo: { printedAt: '2026-12-19T13:40:00', products: [{ name: 'שטרודל תפוח 30', allergens: 'מכיל: גלוטן (חיטה)', mayContain: 'עלול להכיל: אגוזים' }] },
      processUseCopies: [{ sourceCode: 'P-26348-01', flowName: 'בצק שטרודל', kg: 100, sourceRunIdSid: sid }, { sourceCode: 'P-26348-01', flowName: 'בצק שטרודל', kg: 62.8, sourceRunIdSid: sid }] };
    const source = { processBatchCode: 'P-26348-01', date: '2026-12-14', outputKg: 162.8, inputCost: 777, materialLots: [{ materialName: 'קמח', lots: [{ code: 'L-55' }] }] };
    const products = [{ name: 'שטרודל תפוח 30', unitWeightKg: '0.9', priceUnit: 'unit', shelfLifeValue: '1', shelfLifeUnit: 'year', storageConditions: 'הקפאה' }];
    const linked = B.linkedSources(run).map((x) => ({ ...x, run: source, steps: [{ stepIndex: 0, stepName: 'לישה', status: 'completed', completedAt: '2026-12-14T09:00:00' }] }));
    assertEqual(linked.length, 1, 'אותה אצווה פעמיים — שורה אחת');
    const html = B.renderBatchPageHTML({ run, products, linked });
    for (const t of ['900 גרם', '13/12/2027', 'הקפאה', 'גלוטן (חיטה)', 'אגוזים', '19/12/2026 13:40', 'P-26348-01', '162.8', 'לישה', 'L-55', `/b/${sid}`]) assertOk(html.includes(t), t);
    assertOk(!html.includes('777'), 'בלי עלויות');
    const wrong = B.renderBatchPageHTML({ run, linked: linked.map((x) => ({ ...x, run: { ...source, processBatchCode: 'P-9' } })) });
    assertOk(!wrong.includes('L-55'), 'אצווה שהקוד שלה לא תואם — בלי פרטים');
    const plain = B.renderBatchPageHTML({ run: { ...run, labelInfo: undefined, processUseCopies: [] }, products });
    assertOk(!plain.includes('חומרים בתהליך שנכנסו') && plain.includes('לא אושר במדבקה'), 'בלי תזרים משויך / בלי מדבקה');
  });

  test('מפרט מוצר — מהכבד לקל, רכיבי משנה מהמפרט, אלרגנים מודגשים', async () => {
    const S = await import('../js/product-spec.js?v=820');
    const spec = (ingredients) => ({ ingredients, contains: [], mayContain: [], confirmedAt: '2026-12-23T08:00:00Z' });
    const mats = [
      { id: 1, name: 'קמח לבן', allergens: ['gluten'], allergensReviewedAt: 'x', spec: spec('קמח חיטה') },
      { id: 2, name: 'שוקולד', allergens: ['soy'], allergensReviewedAt: 'x', skuVariants: [{ sku: '77', spec: spec('עיסת קקאו, סוכר, לציטין סויה (E322).') }] },
      { id: 3, name: 'מלח', allergens: [], allergensReviewedAt: 'x' },
      { id: 4, name: 'ביצים', allergens: ['eggs'], allergensReviewedAt: 'x' },
    ];
    const lines = S.compositionLines([
      { kind: 'recipe', recipeTotalGrams: 1510, effectiveWeightGrams: 151, scaledIngredients: [
        { name: 'מלח', quantity: 10, unit: 'גרם' }, { name: 'קמח לבן', quantity: 1, unit: 'ק"ג' }, { name: 'ביצים', quantity: 0, unit: 'ק"ג' }, { name: 'שוקולד', quantity: 500, unit: 'גרם' }] },
      { kind: 'portion', material: mats[1], effectiveWeightGrams: 80 },
    ]);
    const out = S.buildIngredientSpec(lines, mats);
    assertEqual(out.text, '*שוקולד* (עיסת קקאו, סוכר, *לציטין סויה* (E322)), *קמח לבן* (*קמח חיטה*), מלח, *ביצים*');
    assertEqual(out.missingSpec.join(), 'מלח,ביצים');
    assertEqual(out.noWeight.join(), 'ביצים', 'בלי משקל — בסוף ומדווח');
    assertEqual(S.ingredientSpecHTML('*א<b*, ב'), '<b>א&lt;b</b>, ב', 'HTML מוברח');
    assertEqual(S.buildIngredientSpec([], mats).text, '');
  });

  test('אלרגנים ידניים — הבדל מהחומרים', async () => {
    const { manualAllergenDiff: diff, manualAllergenDiffText: text } = await import('../js/kitchen-db.js?v=820');
    const computed = { allergenIds: ['gluten', 'milk'], ingredientCount: 3, unreviewed: [] };
    const manual = (allergens) => ({ allergensMode: 'manual', allergens });
    assertEqual(diff({ allergensMode: 'auto', allergens: [] }, computed), null);
    assertEqual(diff(manual(['milk', 'gluten']), computed), null);
    assertEqual(diff(manual([]), { ...computed, ingredientCount: 0 }), null, 'בלי מתכון אין מול מה להשוות');
    assertEqual(text(diff(manual(['gluten', 'soy']), computed)), 'חסר בסימון: חלב ומוצריו · מסומן ולא נמצא בחומרים: סויה');
    assertEqual(diff(manual(['gluten', 'milk', 'soy']), { ...computed, unreviewed: ['x'] }), null, 'חומר שלא נבדק — לא טוענים שמיותר');
  });

  test('ברקוד חומר גלם — קישור לדף, והסורק באפליקציה מקבל מספר מנה', async () => {
    const K = await import('../js/lot-link.js?v=820');
    const B = await import('../api/batch.js?v=820');
    const id = '0b6f1c9e-2d3a-4c5b-8e7f-1a2b3c4d5e6f';
    const base = 'https://yogevcakee.vercel.app/';
    const url = K.materialPageUrl(base, id, 'L/88 213');
    assertOk(url.startsWith(`${base}m/`) && url.length <= 84, url);
    assertEqual(K.lotFromScan(url), 'L/88 213');
    for (const plain of ['26011347', ' LOT-5 ', 'https://example.com/x', `${base}b/${id}`]) assertEqual(K.lotFromScan(plain), plain.trim(), 'קוד רגיל לא משתנה');
    assertEqual(K.materialPageUrl(base, id, 'X'.repeat(40)), '', 'ארוך מדי — נשאר הברקוד הישן');
    assertEqual(K.materialPageUrl(base, '', '5'), '');
    // בלי מספר מנה: התוקף בברקוד, קצר מספיק למדבקה, והסורק מחזיר בדיוק את מה שרשום במלאי
    for (const ref of ['תוקף 25.12.2026', 'ייצור 02.01.2027']) {
      const link = K.materialPageUrl(base, id, ref);
      assertOk(link && link.length <= 84, link);
      assertEqual(K.lotFromScan(link), ref);
    }
    const { buildMaterialLabels } = await import('../js/material-label.js?v=820');
    const [lb] = buildMaterialLabels({ material: { name: 'שמן' }, lot: { packagingBatchNumber: '', expiresAt: '2026-12-25', invoiceNumber: '9' } });
    assertEqual(`${lb.batch}|${lb.url}|${lb.footer}`, 'תוקף 25.12.2026|תוקף 25.12.2026|חשבונית 9');
    const { listKnownLots } = await import('../js/mock-recall.js?v=820');
    const known = listKnownLots({ activeLots: [
      { rawMaterialId: 1, expiresAt: '2026-12-25' }, { rawMaterialId: 2, expiresAt: '2026-12-25' }, { rawMaterialId: 1, packagingBatchNumber: 'A1' }, { rawMaterialId: 1 },
    ], graphLots: [{ code: 'תוקף 25.12.2026', material: 'שמן' }], materialNames: new Map([[1, 'שמן'], [2, 'ביצים']]) });
    assertEqual(known.map((l) => `${l.material}:${l.code}`).sort().join('|'), 'ביצים:תוקף 25.12.2026|שמן:A1|שמן:תוקף 25.12.2026', 'אותו תוקף בשני חומרים — לא מתערבב');
    assertEqual(K.materialPageUrl(base, id, ''), '');
    if (typeof Buffer !== 'undefined') {
      assertEqual(B.expandId(url.split('/m/')[1].split('?')[0]), id);
      assertEqual(B.expandId('../../x'), '');
    }
    const M = await import('../js/material-label.js?v=820');
    const lot = { packagingBatchNumber: '55' };
    assertEqual(M.buildMaterialLabels({ material: { name: 'א' }, lot, pageUrl: url })[0].url, url);
    assertEqual(M.buildMaterialLabels({ material: { name: 'א' }, lot })[0].url, '55', 'מנה שלא בענן');
  });

  test('דפי הברקוד — מפרט מוצר, תזרים חומרים וחומר גלם, בלי מחירים', async () => {
    const B = await import('../api/batch.js?v=820');
    const { PRODUCT_ALLERGENS } = await import('../js/kitchen-db.js?v=820');
    assertEqual(JSON.stringify(B.ALLERGEN_LABELS), JSON.stringify(Object.fromEntries(PRODUCT_ALLERGENS.map((a) => [a.id, a.label]))), 'אותן תוויות');
    const spec = { ingredients: 'עיסת <i>קקאו</i>', kosher: 'OU Dairy', contains: ['soy'], mayContain: ['tree_nuts'], nutrition: { fat: 36 }, fileName: 'סודי.pdf', confirmedAt: 'x' };
    const choc = { name: 'שוקולד', supplierName: 'ספק א', allergens: ['soy'], mayContain: ['tree_nuts'], allergensReviewedAt: 'x', sku: '7', spec, unitPrice: 8765, skuVariants: [{ sku: '8', unitPrice: 4321 }] };
    const other = { ...choc, supplierName: 'ספק ב', spec: { ...spec, kosher: 'בד"ץ אחר' } };
    const label = { printedAt: '2026-12-23T10:00', products: [{ name: 'קראנץ', ingredients: '*קמח <חיטה>*, מלח', allergens: 'מכיל: גלוטן', mayContain: '' }] };
    const run = { batchNumber: '1', labelInfo: label, runPortionLogs: [{ ingredientBatches: [{ name: 'שוקולד', supplierName: 'ספק א', packagingBatchNumber: 'L-1' }] }] };
    const html = B.renderBatchPageHTML({ run, products: [{ name: 'קראנץ' }], materials: [choc, other] });
    for (const t of ['<b>קמח &lt;חיטה&gt;</b>, מלח', 'עיסת &lt;i&gt;קקאו', 'OU Dairy', 'אגוזים', 'שומן 36', 'L-1']) assertOk(html.includes(t), t);
    for (const t of ['אחר', '8765', '4321', 'סודי']) assertOk(!html.includes(t), `לא מוצג: ${t}`);
    assertEqual(B.materialsForLot({ name: 'שוקולד', supplier: '' }, [choc, other]).length, 2, 'ספק לא ידוע — כולם');
    const process = B.renderBatchPageHTML({ run: { flowKind: 'process', processBatchCode: 'P-26357-01', labelInfo: label } });
    assertOk(process.includes('<h2>מפרט</h2>') && process.includes('גלוטן'), 'תזרים חומרים');
    const page = B.renderMaterialPageHTML({ lot: { packagingBatchNumber: 'L-1', expiresAt: '2027-08-02' }, material: choc });
    for (const t of ['L-1', '02/08/2027', 'סויה', 'OU Dairy', 'noindex']) assertOk(page.includes(t), t);
    for (const t of ['8765', '4321', 'סודי', 'ספק א']) assertOk(!page.includes(t), `לא מוצג: ${t}`);
    assertOk(B.renderMaterialPageHTML({ lot: {}, material: { name: 'א' } }).includes('לא נבדק'), 'חומר שלא נבדק לא נראה בטוח');
  });

  test('גרסת מתכון — שתיים מסומנות ברירת מחדל: האחרונה שנבחרה', async () => {
    const { pickDefaultRecipeVersion: pick } = await import('../js/kitchen-db.js?v=820');
    const v1 = { id: 1, sortOrder: 1, isDefault: true, createdAt: '2026-08-06T15:52:47Z' };
    const v2 = { id: 2, sortOrder: 2, isDefault: true, createdAt: '2026-12-13T10:44:50Z' };
    assertEqual(pick([v1, v2]).id, 2, 'בלי תאריך בחירה — החדשה');
    assertEqual(pick([{ ...v1, defaultSetAt: '2026-12-20T08:00:00Z' }, v2]).id, 1, 'חזרו לישנה אחרי זה');
    assertEqual(pick([v1, { ...v2, isDefault: false }]).id, 1);
    assertEqual(pick([{ ...v1, isDefault: false }]), null);
    assertEqual(pick([]), null);
  });

  test('מחסן — טבלה: תוקף קרוב ראשון, וחיפוש מוצא גם מה שלא במלאי', async () => {
    const { prepareStockRow, filterStockRows } = await import('../js/screens/inventory.js?v=820');
    const mk = (id, name, qty, extra = {}) => ({ material: { id, name, ...extra }, qtyOnHand: qty, isLow: false, supplierName: 'פוליבה', categoryName: 'חומרי גלם' });
    const lots = [
      { id: 1, rawMaterialId: 1, packagingBatchNumber: 'PS 26', qtyOnHand: 20, expiresAt: '2027-09-26' },
      { id: 2, rawMaterialId: 2, invoiceNumber: '4000', qtyOnHand: 160, expiresAt: '2026-12-30' },
    ];
    const rows = [mk(1, 'עמילן 100', 20, { sku: '609093', synonyms: ['עמילן נמס'] }), mk(2, 'ביצים', 160), mk(3, 'אגוז', 0), mk(4, 'מלח', 5)]
      .map((r) => prepareStockRow(r, lots, '2026-12-19'));
    const ids = (o) => filterStockRows(rows, o).map((r) => r.material.id).join();
    assertEqual(ids({}), '2,1,4', 'לפי תוקף, בלי תוקף בסוף, ובלי מה שאין');
    assertEqual(ids({ filter: 'soon' }), '2');
    assertEqual(ids({ filter: 'all' }), '2,1,4,3');
    assertEqual(ids({ search: 'אגוז' }), '3');
    assertEqual(ids({ search: '609093' }), '1', 'מק״ט');
    assertEqual(ids({ search: 'ps 26' }), '1', 'מספר מנה');
    assertEqual(ids({ search: 'נמס פוליבה' }), '1', 'מילה נרדפת + ספק');
    assertEqual(ids({ search: '4000' }), '2', 'חשבונית');
  });

  test('מלאי — לפי קבוצות המחסן ובסדר שלהן, וחומר משני ספקים פעם אחת', async () => {
    const { buildStockGrouper, stockSections, collapseStockSiblings } = await import('../js/screens/inventory.js?v=820');
    const groups = [
      { id: 'p', role: 'packaging', name: 'קרטון', sortOrder: 1 },
      { id: 'b', role: 'raw', name: 'סוכרים', sortOrder: 1 },
      { id: 'a', role: 'raw', name: 'קמחים', sortOrder: 2 },
    ];
    const mats = [
      { id: 1, name: 'קמח', groupId: 'a', supplierId: 1 }, { id: 2, name: 'קמח', supplierId: 2 },
      { id: 3, name: 'סולת', groupId: 'a' }, { id: 4, name: 'סוכר', groupId: 'b' },
      { id: 5, name: 'קופסה', groupId: 'p' }, { id: 6, name: 'חדש' },
    ];
    const g = buildStockGrouper(mats, groups);
    const rows = mats.map((material) => ({ material, have: material.id === 2, isLow: false }));
    const show = (list, gr = g) => stockSections(list, gr).map((s) => `${s.title}${s.role ? `(${s.role})` : ''}:${s.items.map((r) => r.material.id)}`).join(' ');
    assertEqual(show(rows), 'בלי קבוצה:6 סוכרים:4 קמחים:3,1,2 קרטון(אריזות):5', 'סדר המחסן; ספק שני בקבוצה של החומר');
    const one = collapseStockSiblings(rows, g);
    assertEqual(one.map((r) => r.material.id).join(), '2,3,4,5,6', 'נשארת השורה שיש ממנה במלאי');
    const both = rows.map((r) => ({ ...r, have: r.material.id <= 2 }));
    assertEqual(collapseStockSiblings(both, g).length, 6, 'יש משני הספקים — שתי השורות נשארות');
    assertEqual(collapseStockSiblings(rows.map((r) => ({ ...r, have: false })), g).length, 5, 'אין בכלל — פעם אחת');
    assertEqual(show(rows, buildStockGrouper(mats, null)), ':1,2,3,4,5,6', 'בלי קבוצות — כמו קודם');
  });

  test('מדבקת חומר גלם — כל הפרטים, QR = מספר המנה, והכול בתוך המדבקה', async () => {
    const L = await import('../js/batch-label.js?v=820');
    const M = await import('../js/material-label.js?v=820');
    const material = { id: 4, name: 'פוטסיום סורבט', sku: '10452', unit: 'ק"ג', barcode: '7290001234567' };
    const lot = { id: 9, rawMaterialId: 4, packagingBatchNumber: '26011347', invoiceNumber: 'PD11.26037753', supplierName: 'פוליבה בע"מ', expiresAt: '2027-10-19', receivedAt: '2026-12-16T13:28:46', unit: 'ק"ג' };
    const labels = M.buildMaterialLabels({ material, lot, allergens: 'מכיל: דגנים המכילים גלוטן', count: 4, qtyEach: 2.5, openedAt: '2026-12-19T10:00:00' });
    assertEqual(labels.length, 4);
    assertEqual(labels[3].counter, '4 מתוך 4');
    assertEqual(labels[0].url, '26011347', 'ה-QR ממלא את שדה המנה');
    const all = L.labelLayout(labels[0]).texts.map((t) => t.text).join('|');
    for (const t of ['פוטסיום סורבט', '10452', 'פוליבה', '19/10/2027', '16/12/2026', '19/12/2026', '2.5 ק"ג', 'גלוטן', 'LOT 26011347', 'PD11.26037753', '7290001234567', '1 מתוך 4']) assertOk(all.includes(t), t);

    const hard = M.buildMaterialLabels({
      material: { ...material, name: 'תערובת מיוחדת לעוגות בחושות בטעם וניל ושוקולד עם שמות ארוכים במיוחד', sku: 'AB-1234567890' },
      lot: { ...lot, supplierName: 'ספק עם שם ארוך מאוד ייצור ושיווק בע"מ', packagingBatchNumber: 'ABC-2026-11-30-LONG-LOT-NUMBER-778899' },
      allergens: 'מכיל: דגנים המכילים גלוטן, חלב ומוצריו, ביצים, בוטנים, אגוזים, שומשום, סויה, חרדל, סלרי, תורמוס', count: 30, qtyEach: 12.5, openedAt: '2026-12-19',
    })[0];
    for (const lab of [labels[0], hard]) {
      const { texts, frames, qr } = L.labelLayout(lab);
      for (const t of texts) assertOk(t.x >= 8 && t.x + t.width <= 792 && t.y >= 8 && t.y + t.height <= 632, `${t.key} בתוך המדבקה`);
      const frame = frames[0];
      for (const t of texts.filter((x) => !['batch', 'footer', 'counter'].includes(x.key))) assertOk(t.y + t.height <= frame.y, `${t.key} לא על המסגרת`);
      assertOk(qr.y + qr.size <= frame.y, 'QR מעל המסגרת');
    }
    assertOk(L.buildEzpx(labels[0]).includes('LOT 26011347'), 'GoLabel');

    const bare = M.buildMaterialLabels({ material: { name: 'ביצים' }, lot: { invoiceNumber: '400006836' } });
    assertEqual(bare.length, 1);
    assertEqual(bare[0].batch, 'חשבונית 400006836', 'בלי lot — מספר החשבונית');
    assertEqual(L.labelLayout(bare[0]).qr, null);
    assertEqual(M.buildMaterialLabels({ count: 500 }).length, M.MAX_MATERIAL_LABELS);
    assertEqual(M.buildMaterialLabels({ count: 'x' }).length, 1);
  });

  test('מדבקת חומר גלם — מוצאת את המנה הנכונה, ולא מנה של חומר אחר', async () => {
    const { findLabelLot } = await import('../js/material-label.js?v=820');
    const materials = [{ id: 1, name: 'סוכר' }, { id: 2, name: 'סוכר ' }, { id: 3, name: 'קמח' }];
    const lots = [
      { id: 10, rawMaterialId: 1, packagingBatchNumber: 'A1', status: 'closed' },
      { id: 11, rawMaterialId: 2, packagingBatchNumber: 'a1', status: 'open' },
      { id: 12, rawMaterialId: 3, packagingBatchNumber: 'A1', status: 'open' },
    ];
    assertEqual(findLabelLot({ rawMaterialId: 1, code: 'A1' }, lots, materials).id, 11, 'פתוחה אצל ספק אחר באותו שם');
    assertEqual(findLabelLot({ name: 'קמח', code: 'A1' }, lots, materials).id, 12, 'לפי שם');
    assertEqual(findLabelLot({ name: 'מלח', code: 'A1' }, lots, materials), null, 'חומר אחר — לא מנחשים');
    assertEqual(findLabelLot({ rawMaterialId: 1, code: 'ZZ' }, lots, materials), null);
    assertEqual(findLabelLot({ lotId: '10' }, lots, materials).id, 10);
  });

  test('מדבקת אצווה — מוצר לכל מדבקה, תפוגה לפי חיי מדף, ezpx תקין', async () => {
    const { buildBatchLabels, labelExpiryISO, buildEzpx, labelFileBase } = await import('../js/batch-label.js?v=820');
    assertEqual(labelExpiryISO('2026-12-03', { value: 3, unit: 'month' }), '2027-03-03', 'חודשים');
    assertEqual(labelExpiryISO('2026-12-30', { value: 5, unit: 'day' }), '2027-01-04', 'ימים');
    assertEqual(labelExpiryISO('2026-12-03', null), '', 'בלי חיי מדף');
    const run = { flowName: 'פלטות בסבוסה', batchNumber: '127', date: '2026-12-03' };
    const labels = buildBatchLabels(run, {
      url: 'https://x/b/1',
      products: [{ name: 'פלטה סולת', shelf: { value: 6, unit: 'month' } }, { name: 'פלטה קוקוס' }],
    });
    assertEqual(labels.map((l) => `${l.title}|${l.subtitle}|${l.prodDate}|${l.expiry}|${l.batch}`).join(' ; '),
      'פלטה סולת|פלטות בסבוסה|03/12/2026|03/06/2027|127 ; פלטה קוקוס|פלטות בסבוסה|03/12/2026||127', 'שתי מדבקות');
    const proc = buildBatchLabels({ flowName: 'תפוחים מבושלים', processBatchCode: 'P-26335-01', date: '2026-12-01', expiresAt: '2026-12-08' }, { isProcess: true });
    assertEqual(`${proc.length}|${proc[0].title}|${proc[0].batch}|${proc[0].expiry}`, '1|תפוחים מבושלים|P-26335-01|08/12/2026', 'חומר בתהליך');
    const xml = buildEzpx({ ...labels[0], title: 'עוגה <גבינה> & "פרג"' });
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    assertEqual(doc.getElementsByTagName('parsererror').length, 0, 'XML תקין');
    // מבנה GoLabel אמיתי (לפי קובץ ששמר יוגב): PrintJob → Label → qlabel → GraphicShape, Setup 100×80
    assertEqual(doc.documentElement.nodeName, 'PrintJob');
    assertOk(xml.includes('LabelLength="80" LabelWidth="100"'), '100×80');
    assertOk(xml.includes('xsi:type="WindowTextBox"') && xml.includes('FontScript="Hebrew"') && xml.includes('David,20,B'), 'טקסט עברי בגופן David');
    assertOk(xml.includes('<Data>עוגה &lt;גבינה&gt; &amp; &quot;פרג&quot;</Data>'), 'תווים מיוחדים מוגנים');
    assertEqual(doc.getElementsByTagName('SerialFormat')[0].getElementsByTagName('string').length, 100);
    assertOk(xml.includes('\r\n') && !xml.includes('<GoLabel '), 'שורות CRLF כמו GoLabel');
    assertEqual(labelFileBase(labels[0]), 'label_127_פלטה-סולת', 'שם קובץ');
  });

  test('תוכנית עבודה מפורטת — «להיום» / «נשאר מאתמול» וה-A4 המודפס', async () => {
    const { buildDailyWorkPlanModel, buildDailyWorkPlanPrintHtml } = await import('../js/daily-work-plan.js?v=820');
    const info = new Map([[1, { name: 'בצק שמרים', kind: 'material' }], [2, { name: 'קראנץ', kind: 'product' }], [3, { name: 'קרם', kind: 'material' }]]);
    const today = [
      { id: 1, itemKind: 'product', label: 'עוגת קראנץ', quantity: 4, sortOrder: 1 },
      { id: 2, itemKind: 'flow_preparation', flowId: 2, label: 'להוציא ביצים', sortOrder: 2, done: true },
      { id: 3, itemKind: 'flow_step', flowId: 2, label: 'קראנץ · אפייה', sortOrder: 3 },
      { id: 4, itemKind: 'flow_cleaning', flowId: 2, label: 'שטיפת תבניות', sortOrder: 4 },
      { id: 5, itemKind: 'flow_ref', flowId: 2, label: 'קראנץ', sortOrder: 5 },
      { id: 6, itemKind: 'flow_preparation', flowId: 1, label: 'שמרים', sortOrder: 6 },
    ];
    const yesterday = [
      { id: 10, itemKind: 'flow_preparation', flowId: 1, label: 'שמרים', done: false },
      { id: 11, itemKind: 'flow_step', flowId: 3, label: 'קרם · בישול', done: false },
      { id: 12, itemKind: 'flow_step', flowId: 3, label: 'קרם · קירור', done: true },
    ];
    const model = buildDailyWorkPlanModel(today, yesterday, info);
    assertEqual(model.today.map((g) => g.name).join(), 'בצק שמרים,קראנץ', 'חומרים לפני מוצר');
    assertEqual(model.today[1].steps[0].label, 'אפייה', 'שם שלב בלי שם התזרים');
    assertEqual(model.today[1].preps[0].done, true, 'מסומן נשאר מסומן');
    assertEqual(model.leftover.length, 1, 'נשאר מאתמול: רק תזרים שלא נכנס להיום');
    assertEqual(model.leftover[0].steps.length, 1, 'רק מה שפתוח');
    const html = buildDailyWorkPlanPrintHtml({ dateLabel: 'יום א׳', model });
    assertOk(html.includes('נשאר מאתמול') && html.includes('להיום') && html.includes('class="note"'), 'כותרות ועמודת הערות');
    assertOk(html.includes('word-break: keep-all'), 'בלי שבירת מילים');
  });

  test('תוכנית שבועית — דף A4 לכל יום, ימים ריקים לא מודפסים, «העתק מהיום הקודם» רק ליום ריק', async () => {
    const { buildDailyWorkPlanModel, buildWeeklyWorkPlanPrintHtml, copyDailyPlanDay } = await import('../js/daily-work-plan.js?v=820');
    const { addManagerPlanItem, getManagerPlanItems, clearManagerPlanItems } = await import('../js/db.js?v=820');
    const info = new Map([[2, { name: 'קראנץ', kind: 'product' }]]);
    const full = buildDailyWorkPlanModel([
      { id: 1, itemKind: 'product', label: 'עוגת קראנץ', quantity: 4 },
      { id: 2, itemKind: 'flow_preparation', flowId: 2, label: 'להוציא ביצים' },
    ], [], info);
    const empty = buildDailyWorkPlanModel([], [], info);
    const html = buildWeeklyWorkPlanPrintHtml({
      weekLabel: 'שבוע',
      days: [{ dateLabel: 'יום א׳', model: full }, { dateLabel: 'יום ב׳', model: empty }, { dateLabel: 'יום ג׳', model: full }],
    });
    assertEqual((html.match(/class="page"/g) || []).length, 2, 'רק ימים עם תוכנית');
    assertOk(html.includes('break-before: page') && html.includes('יום ג׳') && !html.includes('יום ב׳'), 'דף לכל יום');

    const from = '2099-03-01';
    const to = '2099-03-02';
    await clearManagerPlanItems('daily', from);
    await clearManagerPlanItems('daily', to);
    try {
      await addManagerPlanItem({ planType: 'daily', anchorDate: from, itemKind: 'text', label: 'לנקות מקרר' });
      const res = await copyDailyPlanDay(from, to);
      assertEqual(res.rows, 1);
      const copied = await getManagerPlanItems('daily', to);
      assertEqual(copied.length, 1);
      assertEqual(copied[0].label, 'לנקות מקרר');
      assertEqual(!!copied[0].done, false, 'מועתק לא מסומן');
      let blocked = false;
      try { await copyDailyPlanDay(from, to); } catch { blocked = true; }
      assertOk(blocked, 'לא מעתיקים פעמיים לאותו יום');
    } finally {
      await clearManagerPlanItems('daily', from);
      await clearManagerPlanItems('daily', to);
    }
  });

  test('הדפסה (מחשבון יחס, תוכנית יומית, HACCP) — דרך iframe ולא נחסמת כחלון קופץ', async () => {
    const { buildRatioPrintHtml, printRatioHtml } = await import('../js/ratio-print.js?v=820');
    const { printDailyPlanHtml } = await import('../js/daily-plan-export.js?v=820');
    const { printHaccpHtml } = await import('../js/haccp-print.js?v=820');
    const html = buildRatioPrintHtml({
      recipeName: 'בצק פריך', anchorName: 'קמח', anchorUnit: 'ק״ג', baseQty: 1, targetQty: 2, ratioFactor: 2,
      rows: [{ name: 'קמח', origQty: '1', scaledQty: '2', unit: 'ק״ג', isAnchor: true }], printedAt: '20/12/2026',
    });
    let printed = 0;
    let opened = 0;
    const origAppend = document.body.appendChild;
    const origOpen = window.open;
    window.open = () => { opened += 1; return null; };
    document.body.appendChild = function (node) {
      const res = origAppend.call(this, node);
      if (/-print-frame$/.test(node.id || '')) node.contentWindow.print = () => { printed += 1; };
      return res;
    };
    try {
      assertOk(printRatioHtml(html), 'מחזיר הצלחה');
      assertOk(printRatioHtml(html), 'גם בלחיצה שנייה');
      assertOk(printDailyPlanHtml('<!DOCTYPE html><html><body>תוכנית</body></html>'), 'תוכנית יומית');
      assertOk(printHaccpHtml('<!DOCTYPE html><html><body>HACCP</body></html>'), 'HACCP');
    } finally {
      document.body.appendChild = origAppend;
      window.open = origOpen;
    }
    await new Promise((r) => setTimeout(r, 50));
    const frames = document.querySelectorAll('#ratio-print-frame');
    assertEqual(frames.length, 1, 'iframe אחד בלבד — הקודם נמחק');
    assertOk(frames[0].contentDocument.body.textContent.includes('בצק פריך'), 'התוכן בתוך ה-iframe');
    assertEqual(printed, 4, 'הודפס בכל לחיצה');
    assertEqual(opened, 0, 'לא פותח חלון חדש');
    frames[0].remove();
    document.querySelectorAll('#daily-plan-print-frame, #haccp-print-frame').forEach((f) => f.remove());
  });

  test('מדבקת אצווה — QR בקובץ ezpx לפי הדוגמה מ-GoLabel, בלי לעלות על טקסט', async () => {
    const L = await import('../js/batch-label.js?v=820');
    const url = 'https://yogevcakee.vercel.app/b/bf1bad96-5dc8-48a6-8f35-012d3395f866';
    const long = 'מכיל: גלוטן (חיטה), ביצים, חלב, סויה, שומשום, אגוזי לוז, שקדים, בוטנים ועוד';
    const base = { title: 'שטרודל תפוח ללס 40', subtitle: 'שטרודל תפוחים', prodDate: '13/12/2026', batch: '2634703', url };
    const xml = L.buildEzpx(base);
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    assertEqual(doc.getElementsByTagName('parsererror').length, 0, 'XML תקין');
    const qr = [...doc.getElementsByTagName('GraphicShape')].find((g) => g.getAttribute('xsi:type') === 'QRCode');
    assertOk(qr, 'יש QR');
    assertEqual(qr.getElementsByTagName('Data')[0].textContent, url, 'הכתובת של האצווה');
    assertEqual(`${qr.getAttribute('ErrorCorrectionLevel')}|${qr.getAttribute('Multiple')}|${qr.getAttribute('CaptionAlignment')}`, '77|5|None', 'כמו בדוגמה');
    assertEqual(qr.getElementsByTagName('MultiLineCaption').length, 1, 'MultiLineCaption כמו ב-GoLabel');
    const linked = (n) => Array.from({ length: n }, (_, i) => ({ name: 'בצק שטרודל', code: `P-2634${i}-01`, date: '14/12/2026' }));
    const hit = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
    const full = { ...base, unitWeight: '900 גרם', expiry: '13/03/2027', printed: '19/12/2026 13:40', storage: 'הקפאה', allergens: `${long}, ${long}`, mayContain: long };
    for (const lab of [base, full, { ...full, linked: linked(1) }, { ...full, linked: linked(3) }, { ...full, linked: linked(7) }, { ...full, url: '', linked: linked(3) }]) {
      const { texts, qr: q } = L.labelLayout(lab);
      const boxes = [...texts, ...(q ? [{ ...q, width: q.size, height: q.size, text: 'QR' }] : [])];
      for (const [i, a] of boxes.entries()) {
        assertOk(a.x >= 16 && a.y >= 12 && a.x + a.width <= 784 && a.y + a.height <= 628, `בתוך המסגרת: ${a.text}`);
        for (const b of boxes.slice(i + 1)) assertOk(!hit(a, b), `«${a.text}» לא עולה על «${b.text}»`);
      }
    }
    assertEqual(L.labelLayout(base).texts.some((t) => t.key.startsWith('linked')), false, 'בלי תזרים משויך — בלי החלק');
    assertOk(L.labelLayout({ ...base, linked: linked(7) }).texts.some((t) => t.text.includes('ועוד 5')), 'הרבה חומרים — סיכום');
    const run = { batchNumber: '2634703', date: '2026-12-13', processUseCopies: [
      { sourceRunId: 1, sourceCode: 'P-1', flowName: 'בצק', kg: 10 }, { sourceRunId: 1, sourceCode: 'P-1', flowName: 'בצק', kg: 5 }, { sourceRunId: 2, sourceCode: 'P-2', flowName: 'מילוי', kg: 5 }] };
    const runs = { 1: { processBatchCode: 'P-1', date: '2026-12-14' }, 2: { processBatchCode: 'P-999', date: '2026-01-01' } };
    const links = L.linkedMaterialRuns(run, (id) => runs[id]);
    assertEqual(links.map((x) => `${x.code}|${x.name}|${x.date}`).join(' ; '), 'P-1|בצק|14/12/2026 ; P-2|מילוי|', 'בלי כפילות, ובלי תאריך של אצווה אחרת');
    const [made] = L.buildBatchLabels(run, { products: [{ name: 'שטרודל', unitWeightKg: 0.9, storage: 'הקפאה', shelf: { value: 1, unit: 'year' } }], linked: links, printedAt: '2026-12-19T13:40:22' });
    assertEqual(`${made.unitWeight}|${made.expiry}|${made.printed}|${made.storage}`, '900 גרם|13/12/2027|19/12/2026 13:40|הקפאה');
    assertEqual(`${L.labelUnitWeight(1.25)}|${L.labelUnitWeight(null)}`, '1.25 ק״ג|');
    assertEqual(L.labelLayout({ ...base, url: '' }).qr, null, 'בלי ענן — בלי QR');
    assertOk(!L.buildEzpx({ ...base, url: '' }).includes('QRCode'));
  });

  test('מדבקת אצווה — מספר עגלה / מנה נוסף בלי להזיז כלום, וכמות הדפסה ל-GoLabel', async () => {
    const L = await import('../js/batch-label.js?v=820');
    const run = { batchNumber: '2634703', processBatchCode: 'P-26355-01', date: '2026-12-13', flowName: 'תפוחים' };
    const url = 'https://yogevcakee.vercel.app/b/bf1bad96-5dc8-48a6-8f35-012d3395f866';
    const long = 'מכיל: גלוטן (חיטה), ביצים, חלב, סויה, שומשום, אגוזי לוז, שקדים, בוטנים ועוד';
    const linked = Array.from({ length: 7 }, (_, i) => ({ name: 'בצק שטרודל', code: `P-2634${i}-01`, date: '14/12/2026' }));
    const products = [{ name: 'שטרודל', unitWeightKg: 0.9, storage: 'הקפאה', shelf: { value: 1, unit: 'year' }, allergens: long, mayContain: long }];
    const printedAt = '2026-12-19T13:40:22';
    const [cart] = L.buildBatchLabels(run, { products, url, printedAt });
    const [lot] = L.buildBatchLabels(run, { isProcess: true, url, printedAt });
    assertEqual(`${cart.numberTitle}|${lot.numberTitle}`, 'מספר עגלה|מספר מנה');
    const isNew = (t) => t.key.startsWith('number');
    const hit = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
    for (const lab of [cart, lot, { ...cart, linked: linked.slice(0, 3) }, { ...cart, linked }]) {
      const now = L.labelLayout(lab);
      const before = L.labelLayout({ ...lab, numberTitle: '' });
      assertEqual(JSON.stringify(now.texts.filter((t) => !isNew(t))), JSON.stringify(before.texts), 'שום טקסט קיים לא זז');
      assertEqual(JSON.stringify(now.qr), JSON.stringify(before.qr));
      const frame = now.frames.find((f) => !before.frames.some((b) => JSON.stringify(b) === JSON.stringify(f)));
      assertEqual(now.frames.length, before.frames.length + 1);
      const others = [...before.texts, ...before.frames, { ...now.qr, width: now.qr.size, height: now.qr.size }];
      for (const o of others) assertOk(!hit(frame, o), `המסגרת לא עולה על «${o.text || o.y}»`);
    }
    const noQr = L.labelLayout({ ...cart, url: '' });
    const box = noQr.frames[noQr.frames.length - 1];
    for (const t of noQr.texts.filter((x) => !isNew(x))) assertOk(!hit(box, t), `בלי ברקוד: ${t.text}`);
    const doc = new DOMParser().parseFromString(L.buildEzpx(cart, { count: 12 }), 'application/xml');
    assertEqual(doc.getElementsByTagName('parsererror').length, 0);
    const setup = doc.getElementsByTagName('Setup')[0];
    assertEqual(`${setup.getAttribute('Number')}|${setup.getAttribute('Copy')}`, '12|1');
    const datas = [...doc.getElementsByTagName('Data')].map((d) => d.textContent);
    assertOk(datas.includes('מספר עגלה') && datas.includes('_____'), 'המספר בתיבה נפרדת');
    assertOk(L.buildEzpx(cart).includes(' Number="1"'), 'ברירת מחדל: אחת');
    assertEqual([0, '', 'x', 3.7, 999].map(L.labelCount).join(','), '1,1,1,3,200');
  });

  test('פעמון realtime — מצטרף, מצלצל רק על מכשיר אחר, נופל לבדיקה רגילה', async () => {
    const { createRealtimeDoorbell, realtimeSocketUrl } = await import('../js/sync/realtime.js?v=820');
    const { planLiveSyncTick } = await import('../js/sync/cloud-first.js?v=820');
    assertEqual(realtimeSocketUrl('https://x.supabase.co/', 'k'), 'wss://x.supabase.co/realtime/v1/websocket?apikey=k&vsn=1.0.0');
    const sockets = [];
    class FakeWS {
      constructor(url) { this.url = url; this.readyState = 1; this.sent = []; sockets.push(this); }
      send(m) { this.sent.push(JSON.parse(m)); }
      close() { this.readyState = 3; }
    }
    const timers = [];
    const repeats = [];
    const rings = [];
    let reconnects = 0;
    const bell = createRealtimeDoorbell({
      supabaseUrl: 'https://x.supabase.co', apiKey: 'anon', getToken: async () => 'jwt1',
      tables: ['sync_production_runs', 'sync_run_step_states'], kitchenId: 'yitzur', deviceId: 'me',
      onChange: (t) => rings.push(t), onReconnect: () => { reconnects++; },
      WebSocketImpl: FakeWS,
      setTimer: (fn) => { timers.push(fn); return timers.length; }, clearTimer: () => {},
      setRepeat: (fn) => { repeats.push(fn); return repeats.length; }, clearRepeat: () => {},
    });
    bell.start();
    await new Promise((r) => setTimeout(r, 0));
    const ws = sockets[0];
    ws.onopen();
    const join = ws.sent[0];
    assertEqual(join.event, 'phx_join');
    assertEqual(join.payload.access_token, 'jwt1', 'מתחבר עם המשתמש המחובר');
    assertEqual(join.payload.config.postgres_changes.map((c) => `${c.table}|${c.filter}`).join(','),
      'sync_production_runs|kitchen_id=eq.yitzur,sync_run_step_states|kitchen_id=eq.yitzur');
    assertEqual(bell.isHealthy(), false, 'לפני אישור — לא סומכים');
    ws.onmessage({ data: JSON.stringify({ topic: join.topic, event: 'phx_reply', ref: join.ref, payload: { status: 'ok', response: { postgres_changes: [{ id: 1 }] } } }) });
    assertEqual(bell.isHealthy(), true, 'מחובר');
    const change = (dev) => ({ data: JSON.stringify({ topic: join.topic, event: 'postgres_changes', payload: { data: { table: 'sync_run_step_states', type: 'UPDATE', record: { device_id: dev } } } }) });
    ws.onmessage(change('me'));
    ws.onmessage(change('tablet'));
    assertEqual(rings.join(','), 'sync_run_step_states', 'מצלצל רק על שינוי ממכשיר אחר');
    // דופק בלי תשובה → חיבור מחדש, ובינתיים לא בריא
    repeats[0]();
    repeats[0]();
    assertEqual(bell.isHealthy(), false, 'דופק שלא נענה — נופלים לבדיקה הרגילה');
    timers.at(-1)();
    await new Promise((r) => setTimeout(r, 0));
    const ws2 = sockets[1];
    ws2.onopen();
    const join2 = ws2.sent[0];
    ws2.onmessage({ data: JSON.stringify({ topic: join2.topic, event: 'phx_reply', ref: join2.ref, payload: { status: 'ok', response: { postgres_changes: [] } } }) });
    assertEqual(`${bell.isHealthy()}|${reconnects}`, 'true|1', 'אחרי חיבור מחדש — מושכים פעם אחת את מה שפוספס');
    bell.stop();
    assertEqual(bell.isHealthy(), false);

    // בדיקה רגילה: עם פעמון חי — רק כל 30 שניות; בלי — כל בדיקה
    const now = 1_000_000;
    assertEqual(planLiveSyncTick({ now, lastFullPullAt: now, realtimeHealthy: true, lastProductionPullAt: now - 5000 }).pullProduction, false);
    assertEqual(planLiveSyncTick({ now, lastFullPullAt: now, realtimeHealthy: true, lastProductionPullAt: now - 31000 }).pullProduction, true);
    assertEqual(planLiveSyncTick({ now, lastFullPullAt: now, realtimeHealthy: false, lastProductionPullAt: now - 5000 }).pullProduction, true);
  });

  test('מיזוג עריכה משני מכשירים — אצווה ושלב', async () => {
    const { mergeConcurrentRow, mergeList } = await import('../js/sync/merge-concurrent.js?v=820');
    const base = { status: 'active', currentStepIndex: 0, note: '', runPortionLogs: [{ id: 1, n: 'a' }, { id: 2, n: 'b' }] };
    const local = { status: 'active', currentStepIndex: 0, note: 'שלי', runPortionLogs: [{ id: 1, n: 'a' }, { id: 2, n: 'b' }, { id: 4, n: 'd' }] };
    const remote = { status: 'active', currentStepIndex: 2, note: '', runPortionLogs: [{ id: 1, n: 'a-edited' }, { id: 3, n: 'c' }] };
    const m = mergeConcurrentRow(local, remote, base);
    assertEqual(m.runPortionLogs.map((x) => `${x.id}${x.n}`).join(','), '1a-edited,4d,3c', 'עריכה ומחיקה מרחוק + הוספה מקומית');
    assertEqual(`${m.currentStepIndex}|${m.note}`, '2|שלי', 'שדה ששינינו — שלנו; שלא שינינו — מהענן');
    // שני הצדדים ערכו אותו פריט — שלנו (העריכה האחרונה כאן)
    assertEqual(mergeList([{ id: 1, n: 'L' }], [{ id: 1, n: 'R' }], [{ id: 1, n: 'B' }])[0].n, 'L');
    // מחקנו כאן, אבל בענן ערכו אותו — לא מאבדים
    assertEqual(mergeList([], [{ id: 1, n: 'R' }], [{ id: 1, n: 'B' }]).length, 1);
    // פריט בלי מפתח — אי אפשר למזג פריט-פריט
    assertEqual(mergeList([{ x: 1 }], [], []), null);
    // שלב: מספרי רישומי ייצור + מזהי הענן שלהם נשארים מיושרים
    const step = mergeConcurrentRow(
      { productionEntryIds: [7, 8], productionEntryIdsSid: ['E7', 'E8'], portionBatches: [{ recordedAt: 't1', name: 'x' }] },
      { productionEntryIds: [7, 9], productionEntryIdsSid: ['E7', 'E9'], portionBatches: [{ recordedAt: 't1', name: 'x' }, { recordedAt: 't2', name: 'y' }] },
      { productionEntryIds: [7], productionEntryIdsSid: ['E7'], portionBatches: [{ recordedAt: 't1', name: 'x' }] },
    );
    assertEqual(JSON.stringify([step.productionEntryIds, step.productionEntryIdsSid]), '[[7,8,9],["E7","E8","E9"]]', 'רישומים משני הצדדים');
    assertEqual(step.portionBatches.length, 2, 'מספרי מנה משני הצדדים');
  });

  test('בדיקת השלמה — מתי ומאיזה זמן', async () => {
    const { planCatchUpPull, CATCH_UP_INTERVAL_MS } = await import('../js/sync/cloud-first.js?v=820');
    const now = Date.parse('2026-12-12T10:00:00Z');
    const first = planCatchUpPull({ now, lastCatchUpAt: 0 });
    assertEqual(first.since, '2026-12-05T10:00:00.000Z', 'בפתיחה — שבוע אחורה');
    assertEqual(planCatchUpPull({ now, lastCatchUpAt: now - 60000 }), null, 'לא כל דקה');
    assertEqual(planCatchUpPull({ now, lastCatchUpAt: now - CATCH_UP_INTERVAL_MS }).since, '2026-12-11T10:00:00.000Z', 'אחר כך — יום אחורה');
    assertEqual(planCatchUpPull({ now, hidden: true }), null, 'לא ברקע');
    assertEqual(planCatchUpPull({ now, frozen: true }), null, 'לא בזמן שחזור');
  });

  test('סנכרון מספרים פנימיים — שני מכשירים עם מספור שונה', async () => {
    const { nestedRefsToCloud, nestedRefsToLocal } = await import('../js/sync/nested-refs.js?v=820');
    // מכשיר: אוספים לפי מספר מקומי + מיפוי מספר↔מזהה ענן
    const device = (tables) => {
      const bySid = new Map();
      for (const [c, rows] of Object.entries(tables)) for (const r of rows) bySid.set(r.sid, { c, id: r.id });
      return {
        get: async (c, id) => (tables[c] || []).find((r) => r.id === Number(id)) || null,
        syncIdOf: async (c, id) => (tables[c] || []).find((r) => r.id === Number(id))?.sid || null,
        localIdOf: async (sid, c) => (bySid.get(sid)?.c === c ? bySid.get(sid).id : null),
      };
    };
    const A = device({
      groupPortionPresets: [{ id: 31, sid: 'P-syrup', name: 'מי סוכר', sourceRecipeId: 82 }, { id: 26, sid: 'P-other', name: 'בצק שמרים' }],
      recipes: [{ id: 82, sid: 'R-syrup', name: 'מי סוכר' }],
      rawMaterials: [{ id: 229, sid: 'M-sugar', name: 'סוכר' }, { id: 107, sid: 'M-x', name: 'פרג' }],
      productionEntries: [{ id: 414, sid: 'E-414', runId: 10 }, { id: 415, sid: 'E-415', runId: 11 }],
      productionRuns: [{ id: 50, sid: 'RUN-strudel', batchNumber: '130' }],
    });
    const B = device({
      groupPortionPresets: [{ id: 5, sid: 'P-syrup', name: 'מי סוכר' }, { id: 31, sid: 'P-dough', name: 'בצק עלים' }],
      recipes: [{ id: 3, sid: 'R-syrup', name: 'מי סוכר' }],
      rawMaterials: [{ id: 12, sid: 'M-sugar', name: 'סוכר' }, { id: 229, sid: 'M-flour', name: 'קמח' }],
      productionEntries: [{ id: 7, sid: 'E-414', runId: 2 }],
      productionRuns: [{ id: 9, sid: 'RUN-strudel', batchNumber: '130' }],
    });
    // A רשם אצווה
    const runA = {
      runPortionLogs: [{ name: 'מי סוכר', presetId: 31, sourceRecipeId: 82, ingredientBatches: [{ name: 'סוכר', rawMaterialId: 229, packagingBatchNumber: '53583' }] }],
      processAllocations: [{ id: 'a1', productRunId: 50, productBatchNumber: '130', kg: 20 }],
    };
    const cloud = await nestedRefsToCloud('productionRuns', runA, { ...runA }, A);
    assertEqual(`${cloud.runPortionLogs[0].presetIdSid}|${cloud.runPortionLogs[0].sourceRecipeIdSid}|${cloud.runPortionLogs[0].ingredientBatches[0].rawMaterialIdSid}|${cloud.processAllocations[0].productRunIdSid}`,
      'P-syrup|R-syrup|M-sugar|RUN-strudel', 'A מצרף מזהים קבועים');
    assertEqual(cloud.runPortionLogs[0].presetId, 31, 'המספר המקורי נשאר');
    // B מקבל — המספרים שלו
    const onB = await nestedRefsToLocal('productionRuns', cloud, B);
    assertEqual(`${onB.runPortionLogs[0].presetId}|${onB.runPortionLogs[0].sourceRecipeId}|${onB.runPortionLogs[0].ingredientBatches[0].rawMaterialId}|${onB.processAllocations[0].productRunId}`,
      '5|3|12|9', 'B מתרגם למספרים שלו (בלי זה: 31=בצק עלים, 229=קמח)');
    // B שולח חזרה (אחרי עריכה) — אותם מזהים, A מקבל את המספרים המקוריים
    const backCloud = await nestedRefsToCloud('productionRuns', onB, { ...onB }, B);
    const backA = await nestedRefsToLocal('productionRuns', backCloud, A);
    assertEqual(`${backA.runPortionLogs[0].presetId}|${backA.runPortionLogs[0].ingredientBatches[0].rawMaterialId}|${backA.processAllocations[0].productRunId}`, '31|229|50', 'הלוך-חזור');

    // דאטה ישן (בלי מזהים) שהגיע ל-B: 31 אצל B = «בצק עלים» — השם לא תואם, לא שולחים מזהה שגוי
    const legacyOnB = { runPortionLogs: [{ name: 'מי סוכר', presetId: 31, ingredientBatches: [{ name: 'סוכר', rawMaterialId: 229 }] }] };
    const legacyCloud = await nestedRefsToCloud('productionRuns', legacyOnB, { ...legacyOnB }, B);
    assertEqual(`${legacyCloud.runPortionLogs[0].presetIdSid}|${legacyCloud.runPortionLogs[0].ingredientBatches[0].rawMaterialIdSid}|${legacyCloud.runPortionLogs[0].presetId}`,
      'undefined|undefined|31', 'מספר זר לא מקבל מזהה, ונשאר כמו שהיה');
    const legacyBackA = await nestedRefsToLocal('productionRuns', legacyCloud, A);
    assertEqual(legacyBackA.runPortionLogs[0].presetId, 31, 'A לא נפגע מהשליחה של B');

    // רישומי ייצור של שלב: רק רישום ששייך לאצווה של השלב מקבל מזהה
    const stepA = { runId: 10, productionEntryIds: [414, 415] };
    const stepCloud = await nestedRefsToCloud('runStepStates', stepA, { ...stepA }, A);
    assertEqual(JSON.stringify(stepCloud.productionEntryIdsSid), '["E-414",null]', 'רק רישום של אותה אצווה');
    const stepB = await nestedRefsToLocal('runStepStates', stepCloud, B);
    assertEqual(JSON.stringify(stepB.productionEntryIds), '[7,415]', 'B: 414→7, 415 נשאר (לא מוכר)');
    // B שולח חזרה: 415 לא מאומת אצלו — ה-Sid הקודם (null) נשמר, לא מומצא
    const stepBack = await nestedRefsToCloud('runStepStates', { ...stepB, runId: 2 }, { ...stepB }, B);
    assertEqual(JSON.stringify(stepBack.productionEntryIdsSid), '["E-414",null]', 'B לא ממציא מזהה');
  });

  test('כספים — רווחיות חודשית: ייצור מול חשבשבת', async () => {
    const F = await import('../js/finance-profit.js?v=820');
    const V = await import('../js/screens/finance.js?v=820');
    const products = new Map([
      [1, { id: 1, name: 'שטרודל', unitPrice: 20, rawMaterialsCost: 6, packagingCost: 1, additionalCosts: 1 }],
      [2, { id: 2, name: 'בלי מחיר', unitPrice: 0, rawMaterialsCost: 3 }],
    ]);
    const entries = [
      { date: '2026-11-03', productId: 1, quantity: 100 },
      { date: '2026-11-20', productId: 1, quantity: 10, isWaste: true },
      { date: '2026-11-21', productId: 2, quantity: 5 },
      { date: '2026-12-01', productId: 1, quantity: 50 },
      { date: '2026-12-02', productId: 99, quantity: 50 },
    ];
    const prod = F.computeMonthlyProduction(entries, products);
    assertEqual(prod['2026-11'].units, 105);
    assertEqual(prod['2026-11'].wasteUnits, 10);
    assertEqual(prod['2026-11'].value, 2000, 'פחת ומוצר בלי מחיר לא שווים ללקוח');
    assertEqual(prod['2026-11'].materials, 6 * 110 + 15, 'חומרים כוללים פחת');
    assertEqual(prod['2026-11'].theoreticalCost, 675 + 110 + 110);
    assertEqual(prod['2026-11'].missingPrice.join(), 'בלי מחיר');

    const accounts = [
      { accountCode: '4000', category: 'income' },
      { accountCode: '6100', category: 'materials' },
      { accountCode: '6200', category: 'payroll' },
      { accountCode: '6300', category: 'rent' },
      { accountCode: '9000', category: 'ignore' },
    ];
    const imports = [
      { id: 7, reportType: 'trial_balance', periodStart: '2026-11-01', periodEnd: '2026-11-30', fileName: 'nov.xlsx' },
      { id: 8, reportType: 'payroll', periodStart: '2026-11-01', periodEnd: '2026-11-30' },
    ];
    const lines = [
      { importId: 7, accountCode: '4000', amount: -2500 }, // הכנסה = זכות
      { importId: 7, accountCode: '6100', amount: -1000 }, // הוצאה נשמרת שלילית
      { importId: 7, accountCode: '6200', amount: -600 },
      { importId: 7, accountCode: '6300', amount: -200 },
      { importId: 7, accountCode: '9000', amount: -99999 },
      { importId: 7, accountCode: '5555', amount: -50 },
      { importId: 8, accountCode: '6200', amount: -12345 },
    ];
    const fin = F.summarizeFinanceByMonth({ imports, lines, accounts });
    assertEqual(fin['2026-11'].revenue, 2500);
    assertEqual(fin['2026-11'].expenses.materials, 1000);
    assertEqual(fin['2026-11'].totalExpenses, 1800, 'רק מאזן בוחן; «התעלם» לא נספר');
    assertEqual(fin['2026-11'].unclassified.join(), '5555');

    const rows = F.buildMonthlyProfitability(prod, fin);
    assertEqual(rows.map((r) => r.month).join(), '2026-12,2026-11', 'מהחדש לישן');
    const nov = rows[1];
    assertEqual(nov.operatingProfit, 700);
    assertEqual(nov.operatingMarginPct, 28);
    assertEqual(nov.grossProfit, 1500);
    assertEqual(nov.materialsActual, 1000);
    assertEqual(nov.theoreticalMaterials, 675 + 110);
    assertEqual(nov.materialsGap, 215);
    assertOk(nov.materialsGapAlert, '27% פער → התראה');
    assertEqual(nov.costPerUnit, 17.14);
    assertEqual(rows[0].hasFinance, false);
    assertEqual(rows[0].theoreticalProfit, 1000 - 400);

    const month = V.renderFinanceMonthHTML(nov);
    assertOk(month.includes('לפי האפליקציה') && month.includes('₪700') && month.includes('28%') && month.includes('₪2,500'));
    assertEqual(V.defaultFinanceMonth(rows, '2026-12-19'), '2026-11', 'נפתח על החודש האחרון עם דוח');
    const html = V.renderProfitDashboardHTML(rows);
    assertOk(html.includes('<span class="fin-missing">חסר</span>'), 'דצמבר בלי דוח');
    assertOk(html.includes('שכר') && html.includes('שכירות'));
    assertOk(V.renderProfitDashboardHTML([]).includes('עוד אין'));
    assertEqual(V.formatFinanceMonth('2026-02'), 'פברואר 2026');
  });

  test('סנכרון — רישומי ייצור שלא בענן: סיווג', async () => {
    const S = await import('../js/supabase-sync.js?v=820');
    const e = { id: 1, date: '2026-12-13', productName: 'פרסבורגר', quantity: 740, isWaste: false, updatedAt: '2026-12-13T10:00:00Z' };
    const key = S.productionEntryCloudKey(e);
    assertEqual(key, '2026-12-13|פרסבורגר|740|0|2026-12-13T10:00:00Z');
    const empty = { cloudById: new Map(), cloudKeys: new Set() };
    assertEqual(S.classifyLocalProductionEntry({ entry: e, meta: null, ...empty }).reason, 'never-queued');
    assertOk(S.classifyLocalProductionEntry({ entry: e, meta: null, ...empty }).sendable);
    assertEqual(S.classifyLocalProductionEntry({ entry: e, meta: { syncId: 'A' }, ...empty }).reason, 'missing-in-cloud', 'מזהה ענן שאין בענן');
    const alive = new Map([['A', { id: 'A', deleted_at: null }]]);
    assertEqual(S.classifyLocalProductionEntry({ entry: e, meta: { syncId: 'A' }, cloudById: alive, cloudKeys: new Set() }), null, 'בענן — תקין');
    const dead = new Map([['A', { id: 'A', deleted_at: '2026-12-13' }]]);
    const del = S.classifyLocalProductionEntry({ entry: e, meta: { syncId: 'A' }, cloudById: dead, cloudKeys: new Set() });
    assertEqual(`${del.reason}|${del.sendable}`, 'deleted-in-cloud|false', 'לא מחיים מחיקה');
    const same = S.classifyLocalProductionEntry({ entry: e, meta: null, cloudById: new Map(), cloudKeys: new Set([key]) });
    assertEqual(`${same.reason}|${same.sendable}`, 'same-in-cloud|false', 'לא משכפלים');
    assertEqual(S.classifyLocalProductionEntry({ entry: e, meta: { syncId: 'B', deletedAt: 'x' }, ...empty }), null, 'נמחק במכשיר');
    const old = S.classifyLocalProductionEntry({ entry: { ...e, date: '2026-11-01' }, meta: null, ...empty, floorDate: '2026-11-20' });
    assertEqual(`${old.reason}|${old.sendable}`, 'before-restore|false');
  });

  test('מכונות — סוגי נתונים חדשים, העתקת פרמטרים ופרופיל למתכון/מוצר/קטגוריה', async () => {
    const { db } = await import('../js/db.js?v=820');
    const K = await import('../js/kitchen-db.js?v=820');
    const R = await import('../js/screens/recipes.js?v=820');
    assertEqual(K.formatMachineValue({ measureKind: 'length', unit: 'mm' }, 2.5), '2.5 מ"מ');
    assertEqual(K.formatMachineValue({ measureKind: 'speed', unit: 'level' }, 4), 'מדרגה 4');
    assertEqual(K.formatMachineValue({ measureKind: 'speed', unit: 'm_min' }, 12), '12 מטר לדקה');
    assertEqual(K.formatMachineValue({ measureKind: 'bool', unit: 'yesno' }, 1), 'כן');
    assertEqual(K.formatMachineValue({ measureKind: 'number', unit: 'num' }, 7), '7');
    assertEqual(K.formatMachineValue({ measureKind: 'temp', unit: 'c' }, 4), '4 °C');
    assertEqual(K.formatMachineValue({ measureKind: 'length', unit: 'mm' }, null), '—');

    const g = await db.categoryGroups.add({ name: 'קבוצת מכונות', sortOrder: 1 });
    const c = await db.categories.add({ name: 'שטרודל מכונות', groupId: g, sortOrder: 1 });
    const p1 = await db.products.add({ name: 'שטרודל מכונה', categoryId: c, active: true, sortOrder: 1 });
    const r1 = await db.recipes.add({ name: 'בצק מכונה', categoryId: 1 });
    const r2 = await db.recipes.add({ name: 'בצק אחר', categoryId: 1 });
    await db.recipeProductLinks.add({ recipeId: r1, productId: p1 });

    const m1 = await K.addProductionMachine({ name: 'מרדד בדיקה' });
    const fThick = await K.addProductionMachineField(m1, { name: 'עובי רידוד', measureKind: 'length', unit: 'mm' });
    const fLevel = await K.addProductionMachineField(m1, { name: 'מדרגת רידוד', measureKind: 'speed', unit: 'level' });
    const fKnife = await K.addProductionMachineField(m1, { name: 'סכין', measureKind: 'text', unit: 'text' });
    const fFlour = await K.addProductionMachineField(m1, { name: 'קמח פיזור', measureKind: 'bool', unit: 'xx' });
    const fields = await K.getProductionMachineFields(m1);
    assertEqual(fields.find((f) => f.id === fFlour).unit, 'yesno', 'יחידה לא חוקית → ברירת מחדל');

    await K.addProductionMachineAssignment(m1, { targetType: 'category', categoryId: c }, { [fThick]: '3', [fLevel]: '5' });
    let settings = await K.getMachineSettingsForRecipe(r1);
    assertEqual(settings.length, 1);
    assertEqual(settings[0].scopeKind, 'category', 'דרך המוצר של המתכון → הקטגוריה');
    assertEqual(settings[0].fields.map((f) => f.valueText).join('|'), '3 מ"מ|מדרגה 5');

    await K.addProductionMachineAssignment(m1, { targetType: 'product', productId: p1 }, { [fThick]: '2.5' });
    settings = await K.getMachineSettingsForRecipe(r1);
    assertEqual(settings[0].scopeKind, 'product', 'מוצר גובר על קטגוריה');

    await K.addProductionMachineAssignment(m1, { targetType: 'recipe', recipeId: r1 }, { [fThick]: '2', [fKnife]: '  סכין   משוננת ', [fFlour]: 'כן' });
    settings = await K.getMachineSettingsForRecipe(r1);
    assertEqual(settings[0].scopeKind, 'recipe', 'מתכון גובר על מוצר');
    assertEqual(settings[0].fields.map((f) => `${f.name}=${f.valueText}`).join('|'), 'עובי רידוד=2 מ"מ|סכין=סכין משוננת|קמח פיזור=כן');
    let dup = null;
    try { await K.addProductionMachineAssignment(m1, { targetType: 'recipe', recipeId: r1 }, {}); } catch (e) { dup = e; }
    assertOk(dup, 'אותו מתכון פעמיים — שגיאה');
    assertEqual((await K.getMachineSettingsForRecipe(r2)).length, 0, 'מתכון בלי שיוך — אין הגדרות');

    const rows = await K.getProductionMachineAssignments(m1);
    const recRow = rows.find((x) => x.targetType === 'recipe');
    assertEqual(recRow.targetLabel, 'בצק מכונה');
    assertEqual(recRow.targetKindLabel, 'מתכון');

    const html = R.recipeMachineSettingsHTML(settings);
    assertOk(html.includes('הגדרות מכונה') && html.includes('מרדד בדיקה') && html.includes('2 מ"מ'));
    assertEqual(R.recipeMachineSettingsHTML([]), '');

    const m2 = await K.addProductionMachine({ name: 'מרדד שני' });
    await K.addProductionMachineField(m2, { name: 'עובי רידוד', measureKind: 'length', unit: 'cm' });
    const added = await K.copyProductionMachineFields(m2, m1);
    assertEqual(added, 3, 'רק פרמטרים שאין בשם הזה');
    const f2 = await K.getProductionMachineFields(m2);
    assertEqual(f2.map((f) => f.name).join('|'), 'עובי רידוד|מדרגת רידוד|סכין|קמח פיזור');
    assertEqual(f2[0].unit, 'cm', 'שדה קיים לא נדרס');

    await K.deleteProductionMachine(m1);
    await K.deleteProductionMachine(m2);
    await db.recipeProductLinks.where('recipeId').equals(r1).delete();
    await db.recipes.bulkDelete([r1, r2]);
    await db.products.delete(p1);
    await db.categories.delete(c);
    await db.categoryGroups.delete(g);
  });

  await testAsync('מחיר לפי תאריך — כללי ההיסטוריה', async () => {
    const H = await import('../js/product-price-history.js?v=820');
    const base = { id: 1, unitPrice: 10, priceUnit: 'unit', rawMaterialsCost: 4, packagingCost: 1, additionalCosts: 0 };
    const apply = (p, patch, opts) => ({ ...p, ...H.withPriceHistory(p, patch, opts) });
    const price = (p, d) => H.productAtDate(p, d).unitPrice;

    assertEqual('priceHistory' in apply(base, { name: 'x' }, { today: '2026-12-20' }), false, 'שינוי שם לא יוצר היסטוריה');
    let p = apply(base, { unitPrice: 12 }, { today: '2026-12-20' });
    assertEqual([price(p, '2026-12-19'), price(p, '2026-12-20'), price(p, '2027-01-01')].join(), '10,12,12');
    p = apply(p, { unitPrice: 13 }, { today: '2026-12-20' });
    assertEqual(`${p.priceHistory.length}/${price(p, '2026-12-19')}/${price(p, '2026-12-20')}`, '1/10/13', 'שורה אחת ביום');
    p = apply(p, { rawMaterialsCost: 5 }, { today: '2026-12-25' });
    assertEqual(`${p.priceHistory.length}/${price(p, '2026-12-22')}/${H.productAtDate(p, '2026-12-22').rawMaterialsCost}`, '2/13/4');
    const fixed = apply(p, { unitPrice: 14 }, { mode: 'fix', today: '2026-12-28' });
    assertEqual([price(fixed, '2026-12-19'), price(fixed, '2026-12-22'), price(fixed, '2026-12-26')].join(), '10,14,14', 'תיקון: רק הרצף השגוי, מחיר ישן אמיתי נשאר');
    const back = apply(apply(base, { unitPrice: 12 }, { today: '2026-12-20' }), { unitPrice: 10 }, { today: '2026-12-20' });
    assertEqual(back.priceHistory.length, 0, 'חזרה לאותו מחיר באותו יום — אין היסטוריה');

    const empty = { id: 2, unitPrice: 0, priceUnit: 'unit', rawMaterialsCost: 0 };
    const filled = apply(empty, { unitPrice: 20, rawMaterialsCost: 6 }, { today: '2026-12-20' });
    assertEqual(`${price(filled, '2026-01-01')}/${'priceHistory' in filled}`, '20/false', 'מחיר שהיה חסר חל גם אחורה');
    const mixed = apply({ ...base, rawMaterialsCost: 0 }, { unitPrice: 11, rawMaterialsCost: 3 }, { today: '2026-12-20' });
    const old = H.productAtDate(mixed, '2026-12-01');
    assertEqual(`${old.unitPrice}/${old.rawMaterialsCost}`, '10/3', 'עלות חסרה ממולאת אחורה, המחיר הישן נשאר');
    assertEqual(H.withoutPriceRow(p, '2026-12-20').length, 1);
    assertEqual(price({ ...p, priceHistory: H.withoutPriceRow(p, '2026-12-20') }, '2026-12-01'), 13, 'מחיקת שורה — לפי המחיר שאחריה');
  });

  await testAsync('מחיר לפי תאריך — סיכומים, רווחיות וערך אצווה', async () => {
    const C = await import('../js/calc.js?v=820');
    const F = await import('../js/finance-profit.js?v=820');
    const p = { id: 1, categoryId: 5, name: 'עוגה', unitPrice: 2, priceUnit: 'kg', rawMaterialsCost: 1,
      priceHistory: [{ until: '2026-12-10', unitPrice: 20, priceUnit: 'unit', rawMaterialsCost: 5 }] };
    const map = C.buildProductMap([p]);
    const entries = [
      { id: 1, productId: 1, date: '2026-12-09', quantity: 10 },
      { id: 2, productId: 1, date: '2026-12-10', quantity: 10.5 },
      { id: 3, productId: 1, date: '2026-12-09', quantity: 2, isWaste: true },
    ];
    const t = C.computeProductionTotals(entries, map);
    assertEqual(`${t.totalValue}/${t.totalCost}/${t.wasteCost}`, '221/70.5/10');
    assertEqual(C.sumCategoryTotals(5, [p], t.byProduct, t.money).value, 221);
    assertEqual(C.productProductionCost(p, t.byProduct, t.money).cost, 60.5);
    const r = C.computeReportRows(entries, [{ id: 5, name: 'ק' }], [p], map, new Map([[5, 'ק']]));
    assertEqual(`${r.totalVal}/${r.summaryRows[0][2]}/${r.productSummary[0].val}`, '221/221/221');
    assertEqual(C.computeProductProfitability(entries, map).totals.value, 221);
    const m = F.computeMonthlyProduction(entries, map)['2026-12'];
    assertEqual(`${m.value}/${m.countedCost}`, '221/70.5');
    const metrics = { productionByProduct: new Map([[1, 20.5]]), productionByDay: new Map([['1|2026-12-09', 10], ['1|2026-12-10', 10.5]]) };
    assertEqual(C.metricsProductionValueBreakdown(metrics, map).totalValue, 221);
  });

  await testAsync('עלות אמיתית — דקות, חומר שהתחלק, הוצאות, רצפה, קו אדום ומומלץ', async () => {
    const T = await import('../js/true-cost.js?v=820');
    // כל המספרים מומצאים
    const products = [
      { id: 1, name: 'א', categoryId: 1, unitPrice: 30, priceUnit: 'unit', rawMaterialsCost: 9, packagingCost: 1 },
      { id: 2, name: 'ב', categoryId: 2, unitPrice: 50, priceUnit: 'kg', rawMaterialsCost: 3, packagingCost: 1 },
    ];
    const month = '2019-05';
    const entries = [[1, 60, 11], [2, 40, 11], [1, 100, 12]].map(([productId, quantity, runId]) => ({ productId, quantity, runId, date: `${month}-07` }));
    const flows = [{ id: 1, workers: 2, workMinutes: 60 }, { id: 2, flowKind: 'process', workers: 1, workMinutes: 50 }];
    const runs = [
      { id: 11, flowId: 1 }, { id: 12, flowId: 1 },
      { id: 21, flowId: 2, outputKg: 100, processAllocations: [{ kg: 60, productRunId: 11 }, { kg: 20, productRunId: 12 }] },
    ];
    const account = (category, behavior, amount, assignTo = null) => ({ category, behavior, amount, assignTo });
    const finance = { [month]: { expenses: {}, accounts: [account('rent', 'fixed', 1000), account('energy', 'variable', 1000), account('materials', 'variable', 7777)] } };
    const payroll = { [month]: { employerCost: 2800, hours: 10 } };
    const input = { products, entries, flows, runs, weights: new Map([[1, 1]]), finance, payroll };
    const r = T.computeTrueCosts(input);
    const [a, b] = r.rows;
    assertEqual(`${a.minutes}/${b.minutes}`, '1.375/1.5', 'דקות ליחידה, כולל חלק מהחומר');
    assertEqual(`${a.full}/${b.full}`, '33.75/29', 'עלות מלאה');
    assertEqual(a.redLine, 23.02, 'קו אדום');
    assertEqual(a.recommended, 39.71, 'מחיר מומלץ: רווח מהמחיר');
    assertEqual(`${a.status}/${b.status}`, 'loss/ok');
    assertOk(r.check.ok && r.check.expected === 4800 && r.check.spread === 4800, 'הסכומים מתאזנים');
    assertEqual(r.utilization, 47);

    const withTb = T.computeTrueCosts({ ...input, finance: { [month]: { ...finance[month], expenses: { payroll: 2800 } } } });
    assertEqual(withTb.rows[0].full, 33.75, 'שכר בשני הדוחות נספר פעם אחת');
    const special = T.computeTrueCosts({ ...input, finance: { [month]: { expenses: {}, accounts: [account('rent', 'fixed', 1000, { type: 'product', name: 'ב' }), account('energy', 'variable', 1000, { type: 'category', name: 'אין כזו' })] } } });
    assertEqual(special.rows.map((x) => x.overhead).join('/'), '5/30', 'חשבון ששויך למוצר; שיוך למי שלא יוצר חוזר לכולם');
    assertOk(special.check.ok && special.lostAssign.length === 1);
    const busy = T.computeTrueCosts({ ...input, payroll: { [month]: { employerCost: 2800, hours: 2 } } });
    assertOk(busy.over && busy.rows[0].idle === 0 && busy.check.ok, 'יותר דקות משעות: לא עוברים את השכר');

    const gap = T.computeTrueCosts({ ...input, flows: [flows[0], { id: 2 }] });
    assertEqual(`${gap.missingFlowIds}/${gap.rows[0].full}/${gap.rows[0].recommended}`, '2/null/null', 'חסרות דקות: אין מספר חלקי');
    const early = T.computeTrueCosts({ ...input, finance: {}, payroll: {}, fallbackMonths: [month] });
    assertEqual(`${early.hasReports}/${early.rows[0].left}/${early.rows[0].full}`, 'false/20/null', 'לפני הדוחות');
    const waste = T.computeTrueCosts({ ...input, entries: [...entries, { productId: 1, quantity: 16, runId: 12, date: `${month}-07`, isWaste: true }] });
    assertEqual(waste.rows[0].waste, 1, 'פחת');
    assertOk(waste.check.ok, 'פחת לא שובר את ההתאמה');
    const empty = T.computeTrueCosts({ products });
    assertEqual(empty.rows[0].full, null, 'בלי ייצור');
    const pulled = T.runMinutesCalculator([
      { id: 1, flowId: 1 }, { id: 2, flowId: 2, processAllocations: [{ kg: 10, productRunId: 1 }] },
      { id: 3, flowId: 2, processAllocations: [{ kg: 5, consumerRunId: 2, kind: 'process' }] },
    ], flows);
    assertEqual(pulled({ id: 1, flowId: 1 }).minutes, 220, 'חומר שנכנס לחומר אחר');
  });

  await testAsync('זמן עבודה מהתזרימים — יום 6–16, חלוקה בין אצוות, סגירה עוצרת, ימי המתנה לא נספרים', async () => {
    const T = await import('../js/true-cost.js?v=820');
    const run = (id, startedAt, completedAt = null, flowId = 1) => ({ id, flowId, startedAt, completedAt });
    const get = (runs, steps, entries) => { const m = T.autoRunMinutes(runs, steps, entries); return runs.map((r) => Math.round(m.get(r.id) || 0)).join('/'); };
    assertEqual(get([run(1, '2026-11-01T06:00:00', '2026-11-01T10:00:00')]), '240', 'נסגר ב-10');
    assertEqual(get([run(1, '2026-11-01T06:00:00', '2026-11-05T08:00:00')]), '690', 'פתוח 5 ימים: רק יום הפתיחה ויום הסגירה');
    assertEqual(get([run(1, '2026-11-01T06:00:00')], [{ runId: 1, completedAt: '2026-11-03T09:00:00' }]), '1140', 'יום שנסגר בו שלב נספר');
    assertEqual(get([run(1, '2026-11-01T06:00:00', '2026-11-01T10:00:00'), run(2, '2026-11-01T08:00:00', '2026-11-01T16:00:00')]), '180/390', 'חפיפה מתחלקת');
    assertEqual(get([run(1, '2026-11-01T11:00:00', '2026-11-01T12:15:00')]), '60', 'נסגר באמצע ההפסקה');
    assertEqual(get([run(1, '2026-11-01T12:10:00', '2026-11-01T13:00:00')]), '30', 'נפתח באמצע ההפסקה');
    assertEqual(get([run(1, '2026-11-01T15:00:00', '2026-11-01T15:05:00')]), '570', 'תועד בדיעבד: כל היום');
    assertEqual(get([run(1, '2026-11-01T18:00:00')]), '0', 'אחרי שעות העבודה');
    assertEqual(get([run(1, null)], [], [{ runId: 1, date: '2026-11-02' }]), '570', 'רישום ייצור');
    const runs = [run(1, '2026-11-01T06:00:00', '2026-11-01T07:00:00'), run(2, '2026-11-02T06:00:00', '2026-11-02T07:00:00', 2)];
    const clock = T.autoRunMinutes(runs);
    const of = (flows) => { const f = T.runMinutesCalculator(runs, flows, clock); return runs.map((r) => f(r).minutes).join('/'); };
    assertEqual(of([{ id: 1 }, { id: 2, flowKind: 'process' }]), '300/120', '5 עובדים למוצר, 2 לחומר');
    assertEqual(of([{ id: 1, workers: 3 }, { id: 2, flowKind: 'process', workMinutes: 10 }]), '180/20', 'מה שנרשם ביד קודם');
  });

  await testAsync('סדר הקטלוג בכל הרשימות: קבוצה ← קטגוריה ← מוצר, לא א״ב ולא מספר פנימי', async () => {
    const C = await import('../js/catalog-order.js?v=820');
    const D = await import('../js/db.js?v=820');
    const G = await import('../js/data-gaps.js?v=820');
    const R = await import('../js/report-overview.js?v=820');
    const groups = [{ id: 1, name: 'קו א', sortOrder: 1 }, { id: 2, name: 'קו ב', sortOrder: 2 }];
    // «אבנים» ראשונה בא״ב ובמספר הסדר שלה, אבל הקבוצה שלה שנייה
    const cats = [{ id: 1, name: 'אבנים', groupId: 2, sortOrder: 1 }, { id: 9, name: 'תמרים', groupId: 1, sortOrder: 5 }, { id: 5, name: 'שקדים', groupId: 1, sortOrder: 8 }];
    const products = [
      { id: 1, name: 'א', categoryId: 1, sortOrder: 1, active: true }, { id: 2, name: 'ב', categoryId: 5, sortOrder: 1, active: true },
      { id: 3, name: 'ג', categoryId: 9, sortOrder: 2, active: true }, { id: 4, name: 'ד', categoryId: 9, sortOrder: 1, active: true },
    ];
    const prev = C.getCatalogOrder();
    try {
      C.setCatalogOrderForTests(C.buildCatalogOrder(D.buildProductsCatalogLayout(groups, cats, products), products));
      assertEqual(C.sortCategoriesByCatalog([...cats]).map((c) => c.name).join(), 'תמרים,שקדים,אבנים', 'קטגוריות');
      assertEqual(C.sortByCatalog([...products]).map((x) => x.id).join(), '4,3,2,1', 'מוצרים');
      assertEqual(portionProductPickerItems(products, { categories: cats, selectedIds: [1] }).map((x) => x.id).join(), '1,4,3,2', 'ספקים: המסומן למעלה');
      assertEqual(R.missingDataRows([], products).map((x) => x.productId).join(), '4,3,2,1', 'חסר נתון');
      const price = G.buildDataGaps({ products, categories: cats }).stations.flatMap((x) => x.tasks).find((x) => x.id === 'product-price');
      assertEqual(price.missing.map((x) => x.id).join(), '4,3,2,1', 'הזנת דאטה');
    } finally {
      C.setCatalogOrderForTests(prev);
    }
  });

  await flushTests();
}
