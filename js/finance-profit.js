/**
 * רווחיות חודשית — מחבר בין הייצור באפליקציה לבין הדוחות מחשבשבת.
 *
 * מהאפליקציה (לכל חודש): כמה יוצר, כמה זה שווה ללקוח, וכמה חומרים/אריזה/עלויות נוספות
 * זה היה אמור לעלות לפי המוצרים והמתכונים («עלות תיאורטית»).
 * מחשבשבת (לכל חודש): הכנסות והוצאות בפועל לפי סיווג החשבונות.
 *
 * פונקציות טהורות — בלי גישה למסד (לבדיקות). הטעינה ב-loadMonthlyProfitability.
 */
import {
  mapGetById, productLineValue, entryQuantityForProduct, isWasteProductionRecord,
} from './calc.js?v=655';
import { roundMoney } from './validators.js?v=655';
import {
  FINANCE_CATEGORIES, FINANCE_CATEGORY_LABELS, isIncomeCategory, isExpenseCategory, isIgnoredCategory,
} from './finance-db.js?v=655';

/** קטגוריות הוצאה לפי סדר התצוגה בלוח */
export const PROFIT_EXPENSE_ORDER = [
  FINANCE_CATEGORIES.materials,
  FINANCE_CATEGORIES.packaging,
  FINANCE_CATEGORIES.payroll,
  FINANCE_CATEGORIES.energy,
  FINANCE_CATEGORIES.rent,
  FINANCE_CATEGORIES.freight,
  FINANCE_CATEGORIES.maintenance,
  FINANCE_CATEGORIES.admin,
  FINANCE_CATEGORIES.depreciation,
  FINANCE_CATEGORIES.other,
];

/** פער חומרים (בפועל מול תיאורטי) מעל האחוז הזה — מסומן */
export const MATERIALS_GAP_ALERT_PCT = 15;

const monthOf = (date) => String(date || '').slice(0, 7);

const blankProduction = () => ({
  units: 0,
  wasteUnits: 0,
  value: 0,
  materials: 0,
  packaging: 0,
  additional: 0,
  missingPrice: new Set(),
  missingCost: new Set(),
});

/**
 * ייצור לפי חודש.
 * פחת: לא נספר כערך ללקוח, אבל החומרים שלו כן נספרים כעלות (כמו בדוח הרווחיות).
 */
export function computeMonthlyProduction(entries, productMap) {
  const out = {};
  for (const e of entries || []) {
    const month = monthOf(e.date);
    if (!month) continue;
    const product = mapGetById(productMap, e.productId);
    if (!product) continue;
    const qty = entryQuantityForProduct(e.quantity, product);
    if (qty == null) continue;
    const m = (out[month] ||= blankProduction());
    m.materials += qty * (Number(product.rawMaterialsCost) || 0);
    m.packaging += qty * (Number(product.packagingCost) || 0);
    m.additional += qty * (Number(product.additionalCosts) || 0);
    if (!(Number(product.rawMaterialsCost) || 0)) m.missingCost.add(product.name || `#${product.id}`);
    if (isWasteProductionRecord(e, product)) {
      m.wasteUnits += qty;
      continue;
    }
    if (!(Number(product.unitPrice) || 0)) m.missingPrice.add(product.name || `#${product.id}`);
    m.units += qty;
    m.value += productLineValue(product, qty);
  }
  for (const m of Object.values(out)) {
    m.value = roundMoney(m.value);
    m.materials = roundMoney(m.materials);
    m.packaging = roundMoney(m.packaging);
    m.additional = roundMoney(m.additional);
    m.theoreticalCost = roundMoney(m.materials + m.packaging + m.additional);
    m.missingPrice = [...m.missingPrice];
    m.missingCost = [...m.missingCost];
  }
  return out;
}

/**
 * דוחות חשבשבת לפי חודש (רק מאזן בוחן; חודש = חודש תחילת התקופה).
 * שורות: { importId, accountCode, amount } כפי שנשמרו (הכנסה עם הסימן מהקובץ, הוצאה הפוכה).
 * הכנסות מוצגות כמספר חיובי (בחשבשבת הכנסה היא זכות — סימן שלילי בקובץ).
 */
export function summarizeFinanceByMonth({ imports = [], lines = [], accounts = [] } = {}) {
  const accountByCode = new Map(accounts.map((a) => [String(a.accountCode).trim(), a]));
  const importById = new Map(imports.map((imp) => [imp.id, imp]));
  const out = {};
  for (const line of lines) {
    const imp = importById.get(line.importId);
    if (!imp || imp.reportType !== 'trial_balance') continue;
    const month = monthOf(imp.periodStart);
    if (!month) continue;
    const m = (out[month] ||= {
      incomeSigned: 0, expenses: {}, unclassified: [], importIds: new Set(), fileNames: new Set(),
    });
    m.importIds.add(imp.id);
    if (imp.fileName) m.fileNames.add(imp.fileName);
    const account = accountByCode.get(String(line.accountCode).trim());
    const category = account?.category;
    const amount = Number(line.amount) || 0;
    if (!category) { m.unclassified.push(line.accountCode); continue; }
    if (isIgnoredCategory(category)) continue;
    if (isIncomeCategory(category)) m.incomeSigned += amount;
    else if (isExpenseCategory(category)) m.expenses[category] = (m.expenses[category] || 0) - amount;
  }
  for (const m of Object.values(out)) {
    m.revenue = roundMoney(Math.abs(m.incomeSigned));
    for (const k of Object.keys(m.expenses)) m.expenses[k] = roundMoney(m.expenses[k]);
    m.totalExpenses = roundMoney(Object.values(m.expenses).reduce((s, n) => s + n, 0));
    m.importIds = [...m.importIds];
    m.fileNames = [...m.fileNames];
  }
  return out;
}

const pct = (part, whole) => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : null);

/**
 * שורה לכל חודש שיש בו ייצור או דוחות, מהחדש לישן.
 * בלי דוחות: רק הצד של האפליקציה («רווח תיאורטי» = ערך ייצור − עלות תיאורטית).
 */
export function buildMonthlyProfitability(production = {}, finance = {}) {
  const months = [...new Set([...Object.keys(production), ...Object.keys(finance)])].sort().reverse();
  return months.map((month) => {
    const p = production[month] || { ...blankProduction(), theoreticalCost: 0, missingPrice: [], missingCost: [] };
    const f = finance[month] || null;
    const row = {
      month,
      units: p.units,
      wasteUnits: p.wasteUnits,
      productionValue: p.value,
      theoreticalMaterials: roundMoney(p.materials + p.packaging),
      theoreticalCost: p.theoreticalCost,
      theoreticalProfit: roundMoney(p.value - p.theoreticalCost),
      theoreticalMarginPct: pct(p.value - p.theoreticalCost, p.value),
      missingPrice: p.missingPrice,
      missingCost: p.missingCost,
      hasFinance: !!f,
    };
    if (!f) return row;
    const materialsActual = roundMoney((f.expenses.materials || 0) + (f.expenses.packaging || 0));
    const grossProfit = roundMoney(f.revenue - materialsActual);
    const operatingProfit = roundMoney(f.revenue - f.totalExpenses);
    Object.assign(row, {
      revenue: f.revenue,
      expenses: f.expenses,
      totalExpenses: f.totalExpenses,
      materialsActual,
      grossProfit,
      grossMarginPct: pct(grossProfit, f.revenue),
      operatingProfit,
      operatingMarginPct: pct(operatingProfit, f.revenue),
      materialsGap: roundMoney(materialsActual - row.theoreticalMaterials),
      materialsGapPct: pct(materialsActual - row.theoreticalMaterials, row.theoreticalMaterials),
      costPerUnit: p.units > 0 ? roundMoney(f.totalExpenses / p.units) : null,
      revenueVsValuePct: pct(f.revenue - p.value, p.value),
      unclassified: f.unclassified,
      fileNames: f.fileNames,
    });
    row.materialsGapAlert = row.materialsGapPct != null && Math.abs(row.materialsGapPct) >= MATERIALS_GAP_ALERT_PCT;
    return row;
  });
}

export function expenseCategoryLabel(category) {
  return FINANCE_CATEGORY_LABELS[category] || category;
}

/** טוען הכול מהמכשיר ומחזיר שורות חודשיות */
export async function loadMonthlyProfitability() {
  const { db } = await import('./db.js?v=655');
  const [entries, products, imports, lines, accounts] = await Promise.all([
    db.productionEntries.toArray(),
    db.products.toArray(),
    db.financeImports ? db.financeImports.toArray() : [],
    db.financeLines ? db.financeLines.toArray() : [],
    db.financeAccountMap ? db.financeAccountMap.toArray() : [],
  ]);
  const productMap = new Map(products.map((p) => [p.id, p]));
  const production = computeMonthlyProduction(entries, productMap);
  const finance = summarizeFinanceByMonth({ imports, lines, accounts });
  return buildMonthlyProfitability(production, finance);
}
