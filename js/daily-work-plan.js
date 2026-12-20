// תוכנית עבודה יומית מפורטת — נבנית מהתזרימים הקיימים (חומרים + מוצר).
// לכל תזרים: עבודות (flow_preparation), שלבים (flow_step), ניקיונות (flow_cleaning).
// משתמש רק ברישום הקיים (managerPlanItems) — בלי טבלה חדשה ובלי שינוי סכמה/סנכרון.
import {
  getManagerPlanItems, addManagerPlanProductWithChecklists, addManagerPlanFlowChecklists,
  addManagerPlanFlowSteps, resolveFlowsForProduct, getFlowPreparations, getFlowCleaningTasks,
  getFlowStepsForFlow, updateManagerPlanItem, deleteManagerPlanItemsByKind, getFlow,
  addManagerPlanItem, getManagerPlan, deleteManagerPlanItem,
} from './db.js?v=725';
import { listProcessFlows } from './process-materials.js?v=725';
import { escapeHtml, addDaysISO } from './utils.js?v=725';

const WORK_KINDS = ['flow_preparation', 'flow_step', 'flow_cleaning'];
const FLOW_KINDS = [...WORK_KINDS, 'flow_ref'];

const sortItems = (a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || (a.id ?? 0) - (b.id ?? 0);

/** מפתח יציב לפריט עבודה בתזרים — כדי לזהות את אותה עבודה בין ימים */
function workKey(item) {
  const ref = item.flowPreparationId || item.flowStepId || item.flowCleaningTaskId || item.label;
  return `${item.itemKind}:${item.flowId}:${ref}`;
}

/** לכל מוצר: התזרימים שלו (מוצר) והתזרימים של חומרים המשויכים אליהם, עם ספירת עבודות/שלבים/ניקיונות */
export async function listFlowsForPlanProduct(productId) {
  const productFlows = await resolveFlowsForProduct(productId);
  const productFlowIds = new Set(productFlows.map((f) => Number(f.id)));
  const materialFlows = (await listProcessFlows())
    .filter((f) => (f.linkedProductFlowIds || []).map(Number).some((id) => productFlowIds.has(id)));
  const seen = new Set();
  const rows = [];
  for (const [flow, kind] of [
    ...materialFlows.map((f) => [f, 'material']),
    ...productFlows.map((f) => [f, f.flowKind === 'process' ? 'material' : 'product']),
  ]) {
    if (seen.has(Number(flow.id))) continue;
    seen.add(Number(flow.id));
    const [preps, steps, cleans] = await Promise.all([
      getFlowPreparations(flow.id),
      getFlowStepsForFlow(flow.id),
      getFlowCleaningTasks(flow.id),
    ]);
    rows.push({
      flowId: Number(flow.id), name: flow.name, kind,
      counts: { preps: preps.length, steps: steps.length, cleans: cleans.length },
    });
  }
  return rows;
}

/**
 * מוסיף מוצר לתוכנית היום + את התזרימים שלו שסומנו «לא מוכן».
 * תזרים שסומן «מוכן» לא נכנס (ואם כבר היה בתוכנית של אותו יום — יוצא ממנה).
 * תזרים שנמשך מאתמול (נשארו בו עבודות פתוחות): מה שכבר סומן אתמול נכנס מסומן.
 */
export async function addProductWorkToDailyPlan({
  anchorDate, dayOffset = 0, productId, quantity = null, flows = [],
}) {
  await addManagerPlanProductWithChecklists({
    planType: 'daily', anchorDate, dayOffset, productId, quantity, includeChecklists: false,
  });
  const yesterday = (await getManagerPlanItems('daily', addDaysISO(anchorDate, -1)))
    .filter((i) => (i.dayOffset ?? 0) === 0);
  let included = 0;
  let skipped = 0;
  for (const { flowId, ready } of flows) {
    const fid = Number(flowId);
    if (ready) {
      await deleteManagerPlanItemsByKind('daily', anchorDate, FLOW_KINDS, { dayOffset, flowId: fid });
      skipped += 1;
      continue;
    }
    const before = new Set((await getManagerPlanItems('daily', anchorDate)).map((i) => i.id));
    await addManagerPlanFlowChecklists({
      planType: 'daily', anchorDate, dayOffset, flowId: fid, includeFlowRef: true,
    });
    const steps = await getFlowStepsForFlow(fid);
    if (steps.length) {
      try {
        await addManagerPlanFlowSteps({
          planType: 'daily', anchorDate, dayOffset, flowId: fid, stepIds: steps.map((s) => s.id),
        });
      } catch { /* כל השלבים כבר בתוכנית */ }
    }
    // המשך מאתמול: רק אם נשארו בתזרים עבודות פתוחות
    const yFlow = yesterday.filter((i) => Number(i.flowId) === fid && WORK_KINDS.includes(i.itemKind));
    if (yFlow.some((i) => !i.done)) {
      const doneKeys = new Set(yFlow.filter((i) => i.done).map(workKey));
      const fresh = (await getManagerPlanItems('daily', anchorDate))
        .filter((i) => !before.has(i.id) && Number(i.flowId) === fid && WORK_KINDS.includes(i.itemKind));
      for (const item of fresh) {
        if (doneKeys.has(workKey(item))) await updateManagerPlanItem(item.id, { done: true });
      }
    }
    included += 1;
  }
  return { included, skipped };
}

/**
 * «העתק מהיום הקודם»: מעתיק ליום ריק את המוצרים, המנות, המשימות הידניות והתזרימים
 * של יום אחר — הכול לא מסומן. רק ליום ריק, כדי שלא ייווצר רישום כפול.
 */
export async function copyDailyPlanDay(fromDate, toDate) {
  const target = (await getManagerPlanItems('daily', toDate)).filter((i) => (i.dayOffset ?? 0) === 0);
  if (target.length) throw new Error('ביום הזה כבר יש תוכנית — ההעתקה רק ליום ריק');
  const source = (await getManagerPlanItems('daily', fromDate))
    .filter((i) => (i.dayOffset ?? 0) === 0)
    .sort(sortItems);
  if (!source.length) throw new Error('אין מה להעתיק — היום הקודם ריק');
  let rows = 0;
  for (const item of source) {
    if (!['product', 'portion', 'text'].includes(item.itemKind)) continue;
    await addManagerPlanItem({
      planType: 'daily', anchorDate: toDate, dayOffset: 0, itemKind: item.itemKind,
      productId: item.productId ?? null, categoryId: item.categoryId ?? null,
      label: item.label || '', quantity: item.quantity ?? null,
      portionPresetId: item.portionPresetId ?? null,
    });
    rows += 1;
  }
  const flowIds = [...new Set(source
    .filter((i) => FLOW_KINDS.includes(i.itemKind) && i.flowId)
    .map((i) => Number(i.flowId)))];
  for (const fid of flowIds) {
    const hadRef = source.some((i) => i.itemKind === 'flow_ref' && Number(i.flowId) === fid);
    await addManagerPlanFlowChecklists({
      planType: 'daily', anchorDate: toDate, dayOffset: 0, flowId: fid, includeFlowRef: hadRef,
    });
    const stepIds = source
      .filter((i) => i.itemKind === 'flow_step' && Number(i.flowId) === fid && i.flowStepId)
      .map((i) => i.flowStepId);
    if (stepIds.length) {
      try {
        await addManagerPlanFlowSteps({
          planType: 'daily', anchorDate: toDate, dayOffset: 0, flowId: fid, stepIds,
        });
      } catch { /* כבר בתוכנית */ }
    }
    // בדיוק מה שהיה ביום המקור: עבודה שהוסרה שם לא חוזרת כאן
    const keep = new Set(source
      .filter((i) => Number(i.flowId) === fid && WORK_KINDS.includes(i.itemKind))
      .map(workKey));
    const added = (await getManagerPlanItems('daily', toDate))
      .filter((i) => Number(i.flowId) === fid && WORK_KINDS.includes(i.itemKind));
    for (const item of added) {
      if (!keep.has(workKey(item))) await deleteManagerPlanItem(item.id);
    }
  }
  return { rows, flows: flowIds.length };
}

/**
 * השבוע = 7 התוכניות היומיות (אותו רישום בדיוק, בלי עותק שבועי).
 * «נשאר מאתמול» מוצג רק ביום של היום עצמו.
 */
export async function loadWeeklyWorkPlan(weekStart, todayIso) {
  const dates = Array.from({ length: 8 }, (_, i) => addDaysISO(weekStart, i - 1));
  const [itemsByDate, plans] = await Promise.all([
    Promise.all(dates.map((d) => getManagerPlanItems('daily', d))),
    Promise.all(dates.slice(1).map((d) => getManagerPlan('daily', d))),
  ]);
  const flowInfo = await loadFlowNamesById(itemsByDate.flat().map((i) => i.flowId).filter(Boolean));
  return dates.slice(1).map((date, i) => {
    const items = itemsByDate[i + 1];
    const prevItems = itemsByDate[i];
    const model = buildDailyWorkPlanModel(items, date === todayIso ? prevItems : [], flowInfo, { plan: plans[i] });
    return {
      date,
      items,
      prevHasItems: prevItems.some((it) => (it.dayOffset ?? 0) === 0),
      count: items.filter((it) => (it.dayOffset ?? 0) === 0 && it.itemKind !== 'flow_ref').length,
      model,
    };
  });
}

/** שמות תזרימים (כולל תזרימי חומרים) לפי מזהה */
export async function loadFlowNamesById(flowIds) {
  const names = new Map();
  for (const id of new Set(flowIds.map(Number).filter(Boolean))) {
    const flow = await getFlow(id);
    if (flow) names.set(id, { name: flow.name, kind: flow.flowKind === 'process' ? 'material' : 'product' });
  }
  return names;
}

function stepLabel(item, flowName) {
  const prefix = `${flowName} · `;
  return flowName && item.label?.startsWith(prefix) ? item.label.slice(prefix.length) : (item.label || '');
}

function groupByFlow(items, flowInfo) {
  const byFlow = new Map();
  for (const item of [...items].sort(sortItems)) {
    if (!WORK_KINDS.includes(item.itemKind) || !item.flowId) continue;
    const fid = Number(item.flowId);
    if (!byFlow.has(fid)) {
      const info = flowInfo.get(fid) || {};
      byFlow.set(fid, {
        flowId: fid, name: info.name || 'תזרים', kind: info.kind || 'product',
        refId: null, preps: [], steps: [], cleans: [],
      });
    }
    const g = byFlow.get(fid);
    const row = { id: item.id, done: !!item.done };
    if (item.itemKind === 'flow_preparation') g.preps.push({ ...row, label: item.label });
    else if (item.itemKind === 'flow_cleaning') g.cleans.push({ ...row, label: item.label });
    else g.steps.push({ ...row, label: stepLabel(item, g.name) });
  }
  for (const item of items) {
    if (item.itemKind === 'flow_ref' && byFlow.has(Number(item.flowId))) {
      byFlow.get(Number(item.flowId)).refId = item.id;
    }
  }
  // חומרים קודם (מכינים אותם לפני המוצר)
  return [...byFlow.values()].sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'material' ? -1 : 1));
}

/**
 * מודל הדף: «להיום» (תזרימים בתוכנית היום) ו«נשאר מאתמול» (עבודות פתוחות מאתמול
 * בתזרימים שלא נכנסו להיום). פונקציה טהורה.
 */
export function buildDailyWorkPlanModel(todayItems, yesterdayItems, flowInfo, { plan = null } = {}) {
  const today = todayItems.filter((i) => (i.dayOffset ?? 0) === 0);
  const yest = yesterdayItems.filter((i) => (i.dayOffset ?? 0) === 0);
  const todayFlowIds = new Set(today.filter((i) => WORK_KINDS.includes(i.itemKind)).map((i) => Number(i.flowId)));
  const leftoverItems = yest.filter((i) => (
    !i.done && !todayFlowIds.has(Number(i.flowId)) && WORK_KINDS.includes(i.itemKind)
  ));
  const leftoverText = yest.filter((i) => i.itemKind === 'text' && !i.done).sort(sortItems);
  const products = today.filter((i) => i.itemKind === 'product' || i.itemKind === 'portion')
    .sort(sortItems)
    .map((i) => ({
      label: i.itemKind === 'portion' ? `${i.label || ''} ${i.portionName || ''}`.trim() : (i.label || ''),
      quantity: i.quantity,
    }));
  return {
    products,
    today: groupByFlow(today, flowInfo),
    leftover: groupByFlow(leftoverItems, flowInfo),
    leftoverText: leftoverText.map((i) => ({ id: i.id, label: i.label, done: false })),
    extras: today.filter((i) => i.itemKind === 'text').sort(sortItems)
      .map((i) => ({ id: i.id, label: i.label, done: !!i.done })),
    notes: String(plan?.notes || '').split(/\n+/).map((l) => l.trim()).filter(Boolean),
  };
}

export async function loadDailyWorkPlanModel(date, todayItems, { plan = null } = {}) {
  const yesterdayItems = await getManagerPlanItems('daily', addDaysISO(date, -1));
  const flowIds = [...todayItems, ...yesterdayItems].map((i) => i.flowId).filter(Boolean);
  const flowInfo = await loadFlowNamesById(flowIds);
  return buildDailyWorkPlanModel(todayItems, yesterdayItems, flowInfo, { plan });
}

const KIND_LABEL = { material: 'חומר', product: 'מוצר' };

function flowBlocks(g) {
  return [['עבודות', g.preps], ['שלבים', g.steps], ['ניקיון', g.cleans]].filter(([, rows]) => rows.length);
}

function countRows(groups) {
  return groups.reduce((n, g) => n + flowBlocks(g).reduce((m, [, rows]) => m + rows.length + 1, 1), 0);
}

/** מסך: כרטיס «תוכנית מפורטת» עם ריבועי סימון (משתמש ב-.plan-item-done של bindPlanItems) */
export function renderDailyWorkPlanHTML(model, { embedded = false } = {}) {
  const rowHtml = (row) => `
    <label class="manager-plan-item work-plan-row" data-id="${row.id}" style="display:flex;gap:8px;align-items:flex-start;padding:4px 0">
      <input type="checkbox" class="plan-item-done"${row.done ? ' checked' : ''}>
      <span${row.done ? ' style="text-decoration:line-through;opacity:.65"' : ''}>${escapeHtml(row.label)}</span>
    </label>`;
  const flowHtml = (g, { removable }) => `
    <div class="work-plan-flow" style="border:1px solid var(--border,#cbd5e1);border-radius:10px;padding:8px 10px;margin-bottom:8px">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
        <strong>${g.kind === 'material' ? '🧪' : '🔄'} ${escapeHtml(g.name)}</strong>
        <span class="form-hint" style="margin:0">${KIND_LABEL[g.kind] || ''}</span>
        ${removable && g.refId ? `<button type="button" class="btn btn-danger btn-sm plan-item-del" data-id="${g.refId}" title="הסר תזרים מהתוכנית">🗑</button>` : ''}
      </div>
      ${flowBlocks(g).map(([title, rows]) => `
        <div class="form-hint" style="margin:6px 0 2px;font-weight:700">${title}</div>
        ${rows.map(rowHtml).join('')}`).join('')}
    </div>`;
  const leftoverCount = model.leftover.length + (model.leftoverText.length ? 1 : 0);
  const leftoverHtml = leftoverCount ? `
    <div class="card manager-plan-list-card">
      <div class="card-title">↩️ נשאר מאתמול</div>
      ${model.leftover.map((g) => flowHtml(g, { removable: false })).join('')}
      ${model.leftoverText.length ? `
        <div class="work-plan-flow" style="border:1px solid var(--border,#cbd5e1);border-radius:10px;padding:8px 10px">
          <strong>משימות נוספות</strong>${model.leftoverText.map(rowHtml).join('')}
        </div>` : ''}
      <p class="form-hint" style="margin-bottom:0">סימון כאן מעדכן את התוכנית של אתמול. כדי להמשיך תזרים היום — הוסף אותו שוב בבנייה (מה שסומן אתמול ייכנס מסומן).</p>
    </div>` : '';
  if (embedded) {
    // תצוגת שבוע: אותם כרטיסי תזרים, בלי כרטיס עוטף
    const prods = model.products.length ? `
      <div class="work-plan-week-products">${model.products.map((p) => `
        <span class="work-plan-week-product">📦 ${escapeHtml(p.label)}${p.quantity ? ` · ${escapeHtml(String(p.quantity))}` : ''}</span>`).join('')}
      </div>` : '';
    const extras = model.extras.length ? `
      <div class="work-plan-flow" style="border:1px solid var(--border,#cbd5e1);border-radius:10px;padding:8px 10px;margin-bottom:8px">
        <strong>📝 משימות נוספות</strong>${model.extras.map(rowHtml).join('')}
      </div>` : '';
    const leftover = leftoverCount ? `
      <div class="form-hint" style="margin:6px 0 4px;font-weight:700">↩️ נשאר מאתמול</div>
      ${model.leftover.map((g) => flowHtml(g, { removable: false })).join('')}
      ${model.leftoverText.length ? `
        <div class="work-plan-flow" style="border:1px solid var(--border,#cbd5e1);border-radius:10px;padding:8px 10px;margin-bottom:8px">
          <strong>משימות נוספות</strong>${model.leftoverText.map(rowHtml).join('')}
        </div>` : ''}` : '';
    return `${prods}${leftover}${model.today.map((g) => flowHtml(g, { removable: true })).join('')}${extras}`;
  }
  const todayHtml = `
    <div class="card manager-plan-list-card">
      <div class="card-title">📋 להיום — לפי תזרים</div>
      ${model.today.length
    ? model.today.map((g) => flowHtml(g, { removable: true })).join('')
    : '<p class="form-hint">אין תזרימים בתוכנית — בחר מוצר בבנייה ותזרימים «לא מוכן»</p>'}
    </div>`;
  return `${leftoverHtml}${todayHtml}`;
}

function printFlowCard(g, doneMark) {
  const blocks = flowBlocks(g).map(([title, rows]) => `
    <tr class="grp"><td colspan="3">${title}</td></tr>
    ${rows.map((r) => `
      <tr>
        <td class="box">${r.done ? doneMark : ''}</td>
        <td class="txt${r.done ? ' is-done' : ''}">${escapeHtml(r.label)}</td>
        <td class="note"></td>
      </tr>`).join('')}`).join('');
  return `
    <section class="flow">
      <h3>${escapeHtml(g.name)} <small>${KIND_LABEL[g.kind] || ''}</small></h3>
      <table>${blocks}</table>
    </section>`;
}

function printFontPt(model) {
  const rows = countRows(model.today) + countRows(model.leftover)
    + (model.extras.length ? model.extras.length + 2 : 0)
    + (model.leftoverText.length ? model.leftoverText.length + 2 : 0);
  return rows <= 30 ? 11 : rows <= 45 ? 10 : rows <= 65 ? 9 : rows <= 90 ? 8 : 7;
}

/** דף אחד (יום אחד) — הגודל של הכתב נקבע לפי כמות השורות באותו יום */
function printPageHtml({ dateLabel, model }) {
  const doneMark = '✔';
  const simpleCard = (title, list) => (list.length ? `
    <section class="flow">
      <h3>${title}</h3>
      <table>${list.map((r) => `
        <tr><td class="box">${r.done ? doneMark : ''}</td><td class="txt${r.done ? ' is-done' : ''}">${escapeHtml(r.label)}</td><td class="note"></td></tr>`).join('')}
      </table>
    </section>` : '');
  const productsLine = model.products.length
    ? `<p class="prods"><b>מוצרים:</b> ${model.products.map((p) => escapeHtml(
      p.quantity ? `${p.label} ×${p.quantity}` : p.label,
    )).join(' · ')}</p>` : '';
  const leftoverSection = (model.leftover.length || model.leftoverText.length) ? `
    <h2>נשאר מאתמול</h2>
    <div class="cols">
      ${model.leftover.map((g) => printFlowCard(g, doneMark)).join('')}
      ${simpleCard('משימות נוספות', model.leftoverText)}
    </div>` : '';
  const todaySection = `
    <h2>להיום</h2>
    <div class="cols">
      ${model.today.map((g) => printFlowCard(g, doneMark)).join('')}
      ${simpleCard('משימות נוספות', model.extras)}
    </div>`;
  const notes = model.notes.length
    ? `<p class="prods"><b>דגשים:</b> ${model.notes.map(escapeHtml).join(' · ')}</p>` : '';
  return `
  <div class="page" style="--fs:${printFontPt(model)}pt">
    <header><h1>תוכנית עבודה</h1><span>${escapeHtml(dateLabel)}</span></header>
    ${productsLine}${notes}
    ${leftoverSection}
    ${todaySection}
    <p class="foot">מעקב יצור · ${new Date().toLocaleString('he-IL')}</p>
  </div>`;
}

function printDocHtml(title, pages) {
  return `<!DOCTYPE html>
<html lang="he" dir="rtl">
<head>
<meta charset="UTF-8">
<title>${escapeHtml(title)}</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  @page { size: A4 portrait; margin: 7mm; }
  html, body { direction: rtl; font-family: "Arial Hebrew", Arial, sans-serif; color: #0f172a; background: #fff; }
  body { word-break: keep-all; overflow-wrap: normal; hyphens: none; }
  .page { font-size: var(--fs); line-height: 1.25; }
  .page + .page { break-before: page; page-break-before: always; }
  header { display: flex; justify-content: space-between; align-items: baseline; border-bottom: 2px solid #1d4ed8; padding-bottom: 3px; margin-bottom: 4px; }
  header h1 { font-size: calc(var(--fs) + 4pt); }
  header span { font-weight: 700; color: #1e40af; font-size: calc(var(--fs) + 2pt); }
  .prods { margin: 2px 0; }
  h2 { font-size: calc(var(--fs) + 2pt); background: #e2e8f0; padding: 1px 6px; margin: 5px 0 3px; border-right: 4px solid #1d4ed8; }
  .cols { column-count: 2; column-gap: 8px; }
  .flow { break-inside: avoid; border: 1px solid #64748b; margin-bottom: 5px; }
  .flow h3 { font-size: calc(var(--fs) + 0.5pt); background: #f1f5f9; padding: 1px 5px; border-bottom: 1px solid #64748b; }
  .flow h3 small { font-weight: 400; color: #475569; margin-right: 4px; }
  table { width: 100%; border-collapse: collapse; }
  td { border-bottom: 1px solid #cbd5e1; padding: 1px 3px; vertical-align: middle; }
  tr.grp td { background: #f8fafc; font-weight: 700; font-size: max(calc(var(--fs) - 1pt), 6pt); color: #334155; }
  td.box { width: 5mm; border-left: 1px solid #94a3b8; text-align: center; font-weight: 700; }
  td.note { width: 34%; border-right: 1px solid #94a3b8; }
  td.txt.is-done { color: #64748b; }
  .foot { margin-top: 4px; font-size: max(calc(var(--fs) - 2pt), 6pt); color: #64748b; text-align: center; }
</style>
</head>
<body>
${pages.join('')}
</body>
</html>`;
}

/** הדף לקיר: A4 אחד, צפוף, ריבועי סימון ועמודת הערות ביד */
export function buildDailyWorkPlanPrintHtml({ dateLabel, model }) {
  return printDocHtml(`תוכנית עבודה · ${dateLabel}`, [printPageHtml({ dateLabel, model })]);
}

/** תוכנית שבועית להדפסה: דף A4 לכל יום שיש בו תוכנית (ימים ריקים לא מודפסים) */
export function buildWeeklyWorkPlanPrintHtml({ weekLabel, days }) {
  const pages = days
    .filter((d) => d.model.products.length || d.model.today.length || d.model.extras.length
      || d.model.leftover.length || d.model.leftoverText.length)
    .map((d) => printPageHtml(d));
  return printDocHtml(`תוכנית עבודה שבועית · ${weekLabel}`, pages);
}
