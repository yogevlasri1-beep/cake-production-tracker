/**
 * «עלות אמיתית ומחיר»: השורה האחרונה בעמדת הדוחות, סגורה בהתחלה. רק למורשי כספים.
 * קריאה בלבד. החישוב ב-true-cost.js.
 */
import { db, getTargetPct, setTargetPct, updateProduct } from '../db.js?v=808';
import { compareCategoriesByCatalog, sortByCatalog } from '../catalog-order.js?v=808';
import { computeProductCompositionCostTotals } from '../kitchen-db.js?v=808';
import { FINANCE_CATEGORIES, isExpenseCategory, setFinanceAccountAssign } from '../finance-db.js?v=808';
import { summarizeFinanceByMonth, summarizePayrollByMonth } from '../finance-profit.js?v=808';
import {
  computeTrueCosts, DAY_END, DAY_START, DEFAULT_TARGET_PCT, DEFAULT_WORKERS, MAX_MONTHS, PRACTICAL_SHARE, profitAtPrice,
} from '../true-cost.js?v=808';
import { lastMonths, shortMonth } from '../report-overview.js?v=808';
import { escapeAttr, escapeHtml, formatMoney, showToast } from '../utils.js?v=808';
import { getCurrentUserRole, getCurrentWorkspaceAccess, isCurrentUserReadOnly } from '../auth.js?v=808';
import { canAccessWorkspace } from '../permissions.js?v=808';
import { setupPartHTML } from './flow-setup.js?v=808';

const TOP = 10;
const STATUS = {
  red: ['מפסיד בכל מכירה', 'loss'],
  loss: ['מתחת לרצפה', 'loss'],
  low: ['מתחת ליעד', 'low'],
  ok: ['תקין', 'good'],
};

export function canSeeTrueCost() {
  return canAccessWorkspace(getCurrentUserRole(), 'finance', getCurrentWorkspaceAccess());
}

/** משקל יחידה לפי ההרכב: מזהה מוצר ← ק״ג */
export async function loadUnitWeights(products) {
  const [recipes, portions] = await Promise.all([db.productRecipeComponents.toArray(), db.productPortionComponents.toArray()]);
  const grams = new Map();
  const whole = new Set();
  for (const c of [...recipes, ...portions]) {
    const id = Number(c.productId);
    const g = Number(c.weightGrams) || 0;
    // בלי משקל = כל המתכון נכנס למוצר. את זה מחשבת הפונקציה של כרטיס המוצר
    if (!(g > 0)) whole.add(id);
    grams.set(id, (grams.get(id) || 0) + g);
  }
  const known = new Set(products.map((p) => Number(p.id)));
  for (const id of whole) {
    if (known.has(id)) grams.set(id, (await computeProductCompositionCostTotals(id)).totalWeightGrams);
  }
  return new Map([...grams].map(([id, g]) => [id, g / 1000]));
}

export async function loadTrueCosts({ entries, products, today }) {
  const [runs, steps, flows, imports, lines, accounts, target, weights] = await Promise.all([
    db.productionRuns.toArray(), db.runStepStates.toArray(), db.flows.toArray(), db.financeImports.toArray(), db.financeLines.toArray(), db.financeAccountMap.toArray(), getTargetPct(),
    loadUnitWeights(products),
  ]);
  const targetPct = target ?? DEFAULT_TARGET_PCT;
  const result = computeTrueCosts({
    targetPct,
    products, entries, runs, steps, flows, weights,
    finance: summarizeFinanceByMonth({ imports, lines, accounts }),
    payroll: summarizePayrollByMonth({ imports, lines }),
    fallbackMonths: lastMonths(today.slice(0, 7), MAX_MONTHS),
  });
  const direct = [FINANCE_CATEGORIES.materials, FINANCE_CATEGORIES.packaging, FINANCE_CATEGORIES.payroll];
  return {
    ...result, rows: sortByCatalog(result.rows), targetPct, accounts: accounts.filter((a) => isExpenseCategory(a.category) && !direct.includes(a.category)),
  };
}

const cell = (label, value, cls = '') => `<span class="tc-cell"><small>${label}</small><b class="${cls}">${value}</b></span>`;
const none = '<i class="tc-none">חסר</i>';
const share = (x, whole) => (whole > 0 ? `${Math.round((x / whole) * 100)}%` : '');

const MISSING_TEXT = {
  cost: 'עלות חומרים', packaging: 'אריזה', price: 'מחיר ללקוח', weight: 'משקל', production: 'לא יוצר בתקופה', minutes: 'דקות עבודה', reports: 'מאזן ודוח מעסיק',
};

const readOnly = () => isCurrentUserReadOnly();

function detailHTML(r) {
  const line = (label, value, note = '') => `<li><span>${label}${note ? ` <small>${note}</small>` : ''}</span><b>${value == null ? none : formatMoney(value)}</b><i>${value == null ? '' : share(value, r.full)}</i></li>`;
  const hasRaw = r.raw > 0;
  return `
    <ul class="tc-lines">
      ${line('חומרי גלם', hasRaw ? r.raw : null)}
      ${line('אריזה', r.packaging > 0 ? r.packaging : null)}
      ${r.extra > 0 ? line('עלויות נוספות', r.extra) : ''}
      ${line('פחת', r.waste, r.waste > 0 ? '' : 'לא נרשם פחת')}
      ${line('עבודה', r.labor, r.minutes ? `${Math.round(r.minutes * 10) / 10} דקות` : '')}
      ${line('זמן לא מנוצל', r.idle)}
      ${line('הוצאות כלליות', r.overhead)}
      ${line('<strong>עלות מלאה = רצפה</strong>', r.full)}
    </ul>
    ${r.redLine != null ? `<p class="rov-hint">קו אדום: <bdi>${formatMoney(r.redLine)}</bdi>. מתחתיו כל מכירה מגדילה את ההפסד.</p>` : ''}
    ${r.margin ? `<p class="rov-hint">במחיר של היום: ${r.margin.profit < 0 ? 'הפסד' : 'רווח'} <bdi>${formatMoney(Math.abs(r.margin.profit))}</bdi> (<bdi>${Math.abs(r.margin.pct)}%</bdi> מהמחיר). </p>` : ''}
    <div class="tc-tools">
      <label>בדוק מחיר ללקוח<input type="number" inputmode="decimal" min="0" step="any" data-tc-price="${r.id}" placeholder="₪" autocomplete="off"></label>
      <label>יעד רווח %<input type="number" inputmode="decimal" min="0" max="80" step="any" data-tc-target="${r.id}" value="${escapeAttr(r.product.targetMarginPct ?? '')}" placeholder="${r.target}" autocomplete="off"${readOnly() ? ' disabled' : ''}></label>
    </div>
    <p class="tc-answer" data-tc-answer="${r.id}" aria-live="polite"></p>
    ${r.missing.length ? `<p class="rov-hint">חסר: ${r.missing.map((k) => MISSING_TEXT[k]).join(' · ')}</p>` : ''}
    <div class="rov-detail-btns"><button type="button" class="btn btn-secondary btn-sm" data-tc-product="${r.id}">פתח מוצר</button></div>`;
}

function rowHTML(r, i, hasReports) {
  const [text, tone] = STATUS[r.status] || [];
  const price = r.price > 0 ? formatMoney(r.price) : none;
  const cells = hasReports
    ? cell('רצפה', r.full == null ? none : formatMoney(r.full))
      + cell('מומלץ', r.recommended == null ? none : formatMoney(r.recommended))
      + cell('היום', price, tone === 'loss' ? 'rov-neg' : '')
    : cell('חומרים ואריזה', r.raw > 0 ? formatMoney(r.direct) : none)
      + cell('היום', price)
      + cell('נשאר', r.left == null ? none : formatMoney(r.left), r.left < 0 ? 'rov-neg' : '');
  return `
    <div class="tc-item" data-tc-id="${r.id}"${i >= TOP ? ' data-tc-extra hidden' : ''}>
      <button type="button" class="tc-row" data-tc-row aria-expanded="false">
        <span class="tc-name">${escapeHtml(r.name)}${text ? ` <span class="rov-badge rov-badge--${tone}">${text}</span>` : ''}</span>
        <span class="tc-cells">${cells}</span>
      </button>
      <div class="tc-detail" hidden>${detailHTML(r)}</div>
    </div>`;
}

/** הסדר של עמדת המוצרים, עם כותרת קטנה לכל קטגוריה */
function listHTML(rows, hasReports) {
  let category = null;
  return rows.map((r, i) => {
    const name = r.product.categoryName || 'ללא קטגוריה';
    const head = name === category ? '' : `<h4 class="tc-cat"${i >= TOP ? ' data-tc-extra hidden' : ''}>${escapeHtml(name)}</h4>`;
    category = name;
    return head + rowHTML(r, i, hasReports);
  }).join('');
}

function namesHTML(rows) {
  return rows.map((r) => `<button type="button" class="rov-chip" data-tc-product="${r.id}">${escapeHtml(r.name)}</button>`).join('');
}

/** מה חסר, ומאיפה ממלאים */
export function trueCostGaps(data) {
  const active = data.rows.filter((r) => r.product.active !== false);
  const by = (key) => active.filter((r) => r.missing.includes(key));
  return [
    { id: 'reports', title: 'מאזן בוחן ודוח מעסיק', why: 'בלעדיהם אין עבודה, הוצאות, רצפה ומחיר מומלץ', missing: !data.hasReports, go: 'finance', short: 'מאזן ושכר' },
    { id: 'work', title: `דקות עבודה · ${data.missingFlowIds.length} תזרימים`, why: 'אין בהם תאריכים, ולכן צריך לרשום דקות', missing: data.missingFlowIds.length > 0, go: 'work', short: 'דקות עבודה' },
    { id: 'cost', title: 'עלות חומרים (הרכב)', why: '', rows: by('cost'), short: 'עלות' },
    { id: 'packaging', title: 'אריזה', why: 'בלי אריזה הרצפה נמוכה מהאמת', rows: by('packaging'), short: 'אריזה' },
    { id: 'price', title: 'מחיר ללקוח', why: '', rows: by('price'), short: 'מחיר' },
    { id: 'weight', title: 'משקל', why: 'לפיו מתחלקות ההוצאות הכלליות', rows: by('weight'), short: 'משקל' },
  ].filter((g) => g.missing || g.rows?.length);
}

function gapsHTML(gaps) {
  if (!gaps.length) return '<p class="rov-ok">הכול מלא.</p>';
  return gaps.map((g) => `
    <div class="tc-gap">
      <p><strong>${g.title}</strong>${g.rows ? ` · ${g.rows.length}` : ''}${g.why ? `<br><small>${g.why}</small>` : ''}</p>
      ${g.go ? `<button type="button" class="btn btn-secondary btn-sm" data-tc-go="${g.go}">פתח</button>` : `<div class="rov-chips">${namesHTML(g.rows)}</div>`}
    </div>`).join('') + `
    <p class="rov-hint">כדאי לבדוק שבמאזן מופיעים גם שכר בעלים, פחת ציוד, ביטוח והנחות ללקוחות. פחת ייצור שלא נרשם מוריד את העלות מתחת לאמת.</p>`;
}

/** מה קורה במחיר מסוים. בלי עלות מלאה משווים רק לחומרים ואריזה, ואומרים את זה */
export function priceAnswer(r, price) {
  if (!(price > 0)) return '';
  if (r.full == null) {
    return r.left == null && !(r.raw > 0) ? 'חסרה עלות חומרים' : `נשאר ${formatMoney(profitAtPrice(price, r.direct).profit)} אחרי חומרים ואריזה. עבודה והוצאות עוד לא בפנים.`;
  }
  const { profit, pct } = profitAtPrice(price, r.full);
  if (price < r.redLine) return `הפסד ${formatMoney(-profit)}. מתחת לקו האדום, עדיף לא למכור.`;
  if (profit < 0) return `הפסד ${formatMoney(-profit)}. מתחת לרצפה, רק להזמנה חד־פעמית.`;
  return `רווח ${formatMoney(profit)} (${pct}% מהמחיר). ${pct < r.target ? 'מתחת ליעד.' : 'עומד ביעד.'}`;
}

function assignHTML(data) {
  if (!data.accounts.length) return '<p class="rov-hint">אחרי העלאת מאזן אפשר לשייך כאן הוצאה למוצר או לקטגוריה, למשל ציוד שמשמש רק מוצר אחד.</p>';
  const products = data.rows.filter((r) => r.product.active !== false).map((r) => r.name);
  const categories = [...new Set(data.rows.map((r) => r.product.categoryName).filter(Boolean))]
    .sort((a, b) => compareCategoriesByCatalog(a, b, { id: () => null, name: (x) => x }));
  const options = (type, names, a) => names.map((n) => `<option value="${type}:${escapeAttr(n)}"${a?.type === type && a.name === n ? ' selected' : ''}>${escapeHtml(n)}</option>`).join('');
  return `<p class="rov-hint">הוצאה ששויכה מתחלקת רק בין המוצרים שנבחרו. חומרים, אריזה ושכר לא כאן, כי הם כבר מחושבים לכל מוצר.</p>
    ${data.accounts.map((a) => `<label class="tc-assign"><span>${escapeHtml(a.accountName || a.accountCode)}</span>
      <select data-tc-assign="${escapeAttr(a.accountCode)}"${readOnly() ? ' disabled' : ''}><option value="">כל המוצרים</option>
        <optgroup label="קטגוריה">${options('category', categories, a.assignTo)}</optgroup><optgroup label="מוצר">${options('product', products, a.assignTo)}</optgroup></select></label>`).join('')}`;
}

function formulasHTML() {
  const p = Math.round(PRACTICAL_SHARE * 100);
  return `
    <ol class="tc-formulas">
      <li><b>חומרים ואריזה</b> = העלות שבכרטיס המוצר (מתכון × מחירי ספקים) + עלויות נוספות</li>
      <li><b>פחת</b> = עלות היחידות שנזרקו ÷ יחידות טובות</li>
      <li><b>דקות</b> = עובדים × זמן האצווה, ועוד החלק מתזרימי החומרים שנכנסו אליה. הזמן נלקח מהתזרים: רק ימים שנרשם בהם משהו, בין ${DAY_START}:00 ל־${DAY_END}:00 בלי הפסקה של 12:00–12:30, מחולק בין האצוות שפעילות באותה שעה. בלי רישום אחר: ${DEFAULT_WORKERS.product} עובדים למוצר, ${DEFAULT_WORKERS.process} לחומר</li>
      <li><b>עבודה</b> = דקות × עלות דקה. עלות דקה = עלות מעסיק ÷ (שעות × 60 × ${p}%)</li>
      <li><b>זמן לא מנוצל</b> = השכר שנשאר, מחולק לפי דקות</li>
      <li><b>הוצאות כלליות</b> = חשמל, שכירות, תחזוקה, הובלות, הנהלה ואחר, מחולק לפי ק״ג</li>
      <li><b>רצפה</b> = סכום 1 + 2 + 4 + 5 + 6. מתחתיה המוצר מפסיד</li>
      <li><b>קו אדום</b> = חומרים + אריזה + פחת + עבודה + הוצאות משתנות. בין הקו לרצפה: רק להזמנה חד־פעמית</li>
      <li><b>מחיר מומלץ</b> = רצפה ÷ (1 − יעד הרווח)</li>
    </ol>
    <p class="rov-hint">המחיר באפליקציה הוא ממוצע ולפני מע״מ. המומלץ הוא יעד לממוצע הלקוחות, והרצפה היא הגבול לכל לקוח.</p>`;
}

export function trueCostHTML(data) {
  const gaps = trueCostGaps(data);
  const { rows } = data;
  const notes = [];
  if (data.hasReports) {
    // הרשימה לפי סדר המוצרים, ולכן מי שמפסיד מוזכר כאן ולא מחכה ל«הצג הכול»
    const bad = rows.filter((r) => r.status === 'red' || r.status === 'loss');
    if (bad.length) notes.push(`מתחת לרצפה: ${bad.map((r) => escapeHtml(r.name)).join(', ')}.`);
    if (data.over) notes.push('זמן העבודה לפי התזרימים גבוה מהשעות ששולמו, ולכן חולק רק השכר ששולם בפועל.');
    if (data.noHours) notes.push('בדוח המעסיק חסרות שעות, ולכן כל השכר חולק לפי דקות.');
    if (data.lostAssign.length) notes.push(`${data.lostAssign.map(escapeHtml).join(', ')}: ההוצאה חולקה לכל המוצרים, כי מה ששויך אליו לא יוצר בתקופה או ששמו השתנה.`);
    if (data.unclassified) notes.push(`${data.unclassified} שורות במאזן בלי סיווג לא נכנסו לחישוב.`);
    if (data.laborReady && data.check && !data.check.ok) notes.push(`במאזן ובשכר ${formatMoney(data.check.expected)}, ולמוצרים חולקו ${formatMoney(data.check.spread)}. ההפרש נובע ממוצרים שחסר להם נתון.`);
  }
  if (data.looseRuns) notes.push(`${data.looseRuns === 1 ? 'אצוות חומר אחת' : `${data.looseRuns} אצוות חומר`} בלי שיוך למוצר. העבודה עליהן לא נכנסת לעלות של אף מוצר.`);
  const months = data.months.map(shortMonth).join(' · ');
  return `
    <p class="rov-hint">${data.hasReports ? `לפי ${months}.` : '«נשאר» = מה שנשאר מהמחיר לעבודה, להוצאות ולרווח. הרצפה והמחיר המומלץ יופיעו אחרי העלאת הדוחות.'}</p>
    ${notes.map((n) => `<p class="rov-note">${n}</p>`).join('')}
    <label class="tc-general">יעד רווח כללי %<input type="number" inputmode="decimal" min="0" max="80" step="any" data-tc-general value="${data.targetPct}" autocomplete="off"${readOnly() ? ' disabled' : ''}></label>
    ${data.utilization != null ? `<p class="rov-hint">${data.utilization}% מהשעות ששולמו נרשמו כדקות עבודה על מוצרים.</p>` : ''}
    <div class="tc-list">${listHTML(rows, data.hasReports)}</div>
    ${rows.length > TOP ? `<button type="button" class="rov-more" data-tc-all>הצג את כל ${rows.length} המוצרים</button>` : ''}
    <button type="button" class="rov-more" data-tc-go="work">⏱ דיוק עובדים ודקות (לא חובה)</button>
    <details class="tc-sub"><summary>מה חסר${gaps.length ? ` (${gaps.length})` : ''}</summary>${gapsHTML(gaps)}</details>
    <details class="tc-sub"><summary>שיוך הוצאות למוצר</summary>${assignHTML(data)}</details>
    <details class="tc-sub"><summary>איך חישבנו</summary>${formulasHTML()}</details>`;
}

export function trueCostValue(data) {
  const gaps = trueCostGaps(data);
  if (gaps.length) return gaps.length === 1 ? `חסר: ${gaps[0].short}` : `חסרים ${gaps.length} נתונים`;
  const bad = data.rows.filter((r) => r.status === 'red' || r.status === 'loss').length;
  return bad ? `${bad} מתחת לרצפה` : 'תקין';
}

let last = null; // { args, data } של מה שעל המסך

export async function renderTrueCostPart(args) {
  const data = await loadTrueCosts(args);
  last = { args, data };
  return setupPartHTML('rov-truecost', 'עלות אמיתית ומחיר', trueCostValue(data), `<div class="tc">${trueCostHTML(data)}</div>`);
}

/** אחרי שמירה: מחשב שוב רק את החלק הזה, ומשאיר פתוח את מה שהיה פתוח */
async function refresh(box) {
  const products = await db.products.toArray();
  const byId = new Map(products.map((p) => [Number(p.id), p]));
  const args = { ...last.args, products: last.args.products.map((p) => ({ ...p, ...byId.get(Number(p.id)) })) };
  const openRows = [...box.querySelectorAll('[data-tc-row][aria-expanded="true"]')].map((r) => r.parentElement.dataset.tcId);
  const openSubs = [...box.querySelectorAll('.tc-sub')].map((d) => d.open);
  const showAll = !box.querySelector('[data-tc-all]');
  last = { args, data: await loadTrueCosts(args) };
  box.innerHTML = trueCostHTML(last.data);
  box.closest('details').querySelector('.run-sec-value').textContent = trueCostValue(last.data);
  if (showAll) revealAll(box);
  box.querySelectorAll('.tc-sub').forEach((d, i) => { d.open = openSubs[i]; });
  for (const id of openRows) toggleRow(box.querySelector(`[data-tc-id="${id}"] [data-tc-row]`), true);
}

function revealAll(box) {
  box.querySelectorAll('[data-tc-extra]').forEach((x) => { x.hidden = false; });
  box.querySelector('[data-tc-all]')?.remove();
}

function toggleRow(row, open) {
  if (!row) return;
  row.setAttribute('aria-expanded', String(open));
  row.nextElementSibling.hidden = !open;
}

export function bindTrueCost(root) {
  const box = root.querySelector('[data-part="rov-truecost"] .tc');
  if (!box) return;
  box.addEventListener('click', async (e) => {
    const row = e.target.closest('[data-tc-row]');
    if (row) { toggleRow(row, row.getAttribute('aria-expanded') !== 'true'); return; }
    if (e.target.closest('[data-tc-all]')) { revealAll(box); return; }
    const go = e.target.closest('[data-tc-go]')?.dataset.tcGo;
    if (go === 'work') {
      const { openFlowWork } = await import('./flow-work-ui.js?v=808');
      await openFlowWork({ onSaved: () => refresh(box) });
    } else if (go === 'finance') {
      const { navigateToWorkspace } = await import('../app.js?v=808');
      await navigateToWorkspace('finance', 'finance');
    }
    const product = e.target.closest('[data-tc-product]');
    if (product) {
      try { sessionStorage.setItem('yitzur-products-open', product.dataset.tcProduct); } catch { /* ignore */ }
      const { navigate } = await import('../app.js?v=808');
      navigate('products');
    }
  });
  box.addEventListener('input', (e) => {
    const id = e.target.dataset.tcPrice;
    if (!id) return;
    const r = last.data.rows.find((x) => String(x.id) === id);
    box.querySelector(`[data-tc-answer="${id}"]`).textContent = priceAnswer(r, Number(e.target.value));
  });
  box.addEventListener('change', async (e) => {
    const { tcTarget, tcAssign } = e.target.dataset;
    const general = 'tcGeneral' in e.target.dataset;
    if (!tcTarget && !tcAssign && !general) return;
    try {
      if (general) await setTargetPct(e.target.value);
      else if (tcTarget) await updateProduct(Number(tcTarget), { targetMarginPct: e.target.value });
      else {
        const at = e.target.value.indexOf(':');
        await setFinanceAccountAssign(tcAssign, at > 0 ? { type: e.target.value.slice(0, at), name: e.target.value.slice(at + 1) } : null);
      }
      showToast('✓ נשמר');
    } catch (err) {
      showToast(err.message || 'לא נשמר');
    }
    await refresh(box);
  });
}
