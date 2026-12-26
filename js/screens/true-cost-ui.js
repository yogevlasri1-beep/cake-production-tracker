/**
 * «עלות אמיתית ומחיר»: השורה האחרונה בעמדת הדוחות, סגורה בהתחלה. רק למורשי כספים.
 * קריאה בלבד. החישוב ב-true-cost.js.
 */
import { db } from '../db.js?v=803';
import { computeProductCompositionCostTotals } from '../kitchen-db.js?v=803';
import { summarizeFinanceByMonth, summarizePayrollByMonth } from '../finance-profit.js?v=803';
import { computeTrueCosts, DEFAULT_TARGET_PCT, MAX_MONTHS, PRACTICAL_SHARE } from '../true-cost.js?v=803';
import { lastMonths, shortMonth } from '../report-overview.js?v=803';
import { escapeHtml, formatMoney } from '../utils.js?v=803';
import { getCurrentUserRole, getCurrentWorkspaceAccess } from '../auth.js?v=803';
import { canAccessWorkspace } from '../permissions.js?v=803';
import { setupPartHTML } from './flow-setup.js?v=803';

const TOP = 10;
const STATUS = {
  red: ['מפסיד בכל מכירה', 'loss'],
  loss: ['מתחת לרצפה', 'loss'],
  low: ['מתחת ליעד', 'low'],
  ok: ['תקין', 'good'],
};
const ORDER = { red: 0, loss: 1, low: 2, ok: 3, missing: 4 };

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
  const [runs, flows, imports, lines, accounts, weights] = await Promise.all([
    db.productionRuns.toArray(), db.flows.toArray(), db.financeImports.toArray(), db.financeLines.toArray(), db.financeAccountMap.toArray(),
    loadUnitWeights(products),
  ]);
  const result = computeTrueCosts({
    products, entries, runs, flows, weights,
    finance: summarizeFinanceByMonth({ imports, lines, accounts }),
    payroll: summarizePayrollByMonth({ imports, lines }),
    fallbackMonths: lastMonths(today.slice(0, 7), MAX_MONTHS),
  });
  return { ...result, flows };
}

const sorted = (rows) => [...rows].sort((a, b) => ORDER[a.status] - ORDER[b.status]
  || (a.margin?.pct ?? 1e9) - (b.margin?.pct ?? 1e9)
  || (a.left == null) - (b.left == null)
  || (a.price ? a.left / a.price : 0) - (b.price ? b.left / b.price : 0)
  || a.name.localeCompare(b.name, 'he'));

const cell = (label, value, cls = '') => `<span class="tc-cell"><small>${label}</small><b class="${cls}">${value}</b></span>`;
const none = '<i class="tc-none">חסר</i>';
const share = (x, whole) => (whole > 0 ? `${Math.round((x / whole) * 100)}%` : '');

const MISSING_TEXT = {
  cost: 'עלות חומרים', packaging: 'אריזה', price: 'מחיר ללקוח', weight: 'משקל', production: 'לא יוצר בתקופה', minutes: 'דקות עבודה', reports: 'מאזן ודוח מעסיק',
};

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
    ${r.margin ? `<p class="rov-hint">במחיר של היום: ${r.margin.profit < 0 ? 'הפסד' : 'רווח'} <bdi>${formatMoney(Math.abs(r.margin.profit))}</bdi> (<bdi>${Math.abs(r.margin.pct)}%</bdi> מהמחיר). יעד: <bdi>${r.target}%</bdi>.</p>` : ''}
    ${r.missing.length ? `<p class="rov-hint">חסר: ${r.missing.map((k) => MISSING_TEXT[k]).join(' · ')}</p>` : ''}
    <div class="rov-detail-btns"><button type="button" class="btn btn-secondary btn-sm" data-ov-product="${r.id}">פתח מוצר</button></div>`;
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
    <div class="tc-item"${i >= TOP ? ' data-tc-extra hidden' : ''}>
      <button type="button" class="tc-row" data-tc-row aria-expanded="false">
        <span class="tc-name">${escapeHtml(r.name)}${text ? ` <span class="rov-badge rov-badge--${tone}">${text}</span>` : ''}</span>
        <span class="tc-cells">${cells}</span>
      </button>
      <div class="tc-detail" hidden>${detailHTML(r)}</div>
    </div>`;
}

function namesHTML(rows) {
  return rows.map((r) => `<button type="button" class="rov-chip" data-ov-product="${r.id}">${escapeHtml(r.name)}</button>`).join('');
}

/** מה חסר, ומאיפה ממלאים */
export function trueCostGaps(data) {
  const active = data.rows.filter((r) => r.product.active !== false);
  const by = (key) => active.filter((r) => r.missing.includes(key));
  return [
    { id: 'reports', title: 'מאזן בוחן ודוח מעסיק', why: 'בלעדיהם אין עבודה, הוצאות, רצפה ומחיר מומלץ', missing: !data.hasReports, go: 'finance', short: 'מאזן ושכר' },
    { id: 'work', title: `דקות עבודה · ${data.missingFlowIds.length} תזרימים`, why: 'כמה עובדים וכמה דקות לאצווה', missing: data.missingFlowIds.length > 0, go: 'work', short: 'דקות עבודה' },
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

function formulasHTML() {
  const p = Math.round(PRACTICAL_SHARE * 100);
  return `
    <ol class="tc-formulas">
      <li><b>חומרים ואריזה</b> = העלות שבכרטיס המוצר (מתכון × מחירי ספקים) + עלויות נוספות</li>
      <li><b>פחת</b> = עלות היחידות שנזרקו ÷ יחידות טובות</li>
      <li><b>דקות</b> = עובדים × דקות לאצווה בתזרים, ועוד החלק מתזרימי החומרים שנכנסו אליה. זמן המתנה לא נספר</li>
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
  const rows = sorted(data.rows);
  const notes = [];
  if (data.hasReports) {
    if (data.over) notes.push('הדקות שנרשמו בתזרימים גבוהות מהשעות ששולמו. כדאי לבדוק אותן.');
    if (data.noHours) notes.push('בדוח המעסיק חסרות שעות, ולכן כל השכר חולק לפי דקות.');
    if (data.unclassified) notes.push(`${data.unclassified} שורות במאזן בלי סיווג לא נכנסו לחישוב.`);
    if (data.laborReady && data.check && !data.check.ok) notes.push(`במאזן ובשכר ${formatMoney(data.check.expected)}, ולמוצרים חולקו ${formatMoney(data.check.spread)}. ההפרש נובע ממוצרים שחסר להם נתון.`);
  }
  if (data.looseRuns) notes.push(`${data.looseRuns === 1 ? 'אצוות חומר אחת' : `${data.looseRuns} אצוות חומר`} בלי שיוך למוצר. העבודה עליהן לא נכנסת לעלות של אף מוצר.`);
  const months = data.months.map(shortMonth).join(' · ');
  return `
    <p class="rov-hint">${data.hasReports ? `לפי ${months}. יעד רווח ${DEFAULT_TARGET_PCT}%.` : '«נשאר» = מה שנשאר מהמחיר לעבודה, להוצאות ולרווח. הרצפה והמחיר המומלץ יופיעו אחרי העלאת הדוחות.'}</p>
    ${notes.map((n) => `<p class="rov-note">${n}</p>`).join('')}
    <div class="tc-list">${rows.map((r, i) => rowHTML(r, i, data.hasReports)).join('')}</div>
    ${rows.length > TOP ? `<button type="button" class="rov-more" data-tc-all>הצג את כל ${rows.length} המוצרים</button>` : ''}
    <button type="button" class="rov-more" data-tc-go="work">⏱ דקות עבודה לתזרימים</button>
    <details class="tc-sub"><summary>מה חסר${gaps.length ? ` (${gaps.length})` : ''}</summary>${gapsHTML(gaps)}</details>
    <details class="tc-sub"><summary>איך חישבנו</summary>${formulasHTML()}</details>`;
}

export function trueCostValue(data) {
  const gaps = trueCostGaps(data);
  if (gaps.length) return `חסר: ${gaps.map((g) => g.short).join(', ')}`;
  const bad = data.rows.filter((r) => r.status === 'red' || r.status === 'loss').length;
  return bad ? `${bad} מתחת לרצפה` : 'תקין';
}

export async function renderTrueCostPart(args) {
  const data = await loadTrueCosts(args);
  return setupPartHTML('rov-truecost', 'עלות אמיתית ומחיר', trueCostValue(data), `<div class="tc">${trueCostHTML(data)}</div>`);
}

export function bindTrueCost(root, rerender) {
  const box = root.querySelector('[data-part="rov-truecost"] .tc');
  if (!box) return;
  box.addEventListener('click', async (e) => {
    const row = e.target.closest('[data-tc-row]');
    if (row) {
      const open = row.getAttribute('aria-expanded') !== 'true';
      row.setAttribute('aria-expanded', String(open));
      row.nextElementSibling.hidden = !open;
      return;
    }
    const all = e.target.closest('[data-tc-all]');
    if (all) {
      box.querySelectorAll('[data-tc-extra]').forEach((x) => { x.hidden = false; });
      all.remove();
      return;
    }
    if (e.target.closest('[data-tc-go="work"]')) {
      const { openFlowWork } = await import('./flow-work-ui.js?v=803');
      await openFlowWork({ onSaved: rerender });
      return;
    }
    if (e.target.closest('[data-tc-go="finance"]')) {
      const { navigateToWorkspace } = await import('../app.js?v=803');
      await navigateToWorkspace('finance', 'finance');
    }
  });
}
