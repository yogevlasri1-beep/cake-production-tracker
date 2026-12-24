/**
 * «תובנות» בעמדת הדוחות: למה השתנה, מפת מוצרים, מה אם, ואמינות הנתונים.
 * קריאה בלבד. «מה אם» לא משנה שום מחיר.
 */
import { db } from '../db.js?v=790';
import { computeHomeMaterialUsage } from '../kitchen-db.js?v=790';
import { escapeHtml, formatMoney } from '../utils.js?v=790';
import { loadDataGaps } from '../data-gaps.js?v=790';
import { addDays, entriesInRange, priceChangesInRange, summarizePeriod } from '../report-overview.js?v=790';
import {
  MAP_GROUPS, daysWithoutEntries, explainChange, productMapGroups, reliabilityRows, signed, whatIfItems, whatIfMaterial, whatIfProduct,
} from '../insights.js?v=790';
import { openParts, setPartOpen, setupPartHTML } from './flow-setup.js?v=790';

const WHY_CLOSED = 'ins-why:closed';
const MAP_SHOWN = 4;
const money = (n) => formatMoney(Math.round(Number(n) || 0));
const tone = (n) => (n < 0 ? 'rov-neg' : 'rov-pos');
const qtyText = (n, product) => `${(Number(n) || 0).toLocaleString('he-IL', { maximumFractionDigits: n < 10 ? 1 : 0 })} ${String(product?.priceUnit || '').startsWith('kg') && product.priceUnit !== 'kg_units' ? 'ק״ג' : 'יח׳'}`;

/** מה כל סיבה אומרת, במילים פשוטות */
const EFFECT_HINT = {
  quantity: (n) => (n < 0 ? 'יוצר פחות' : 'יוצר יותר'),
  mix: (n) => (n < 0 ? 'יותר ממוצרים שנשאר מהם פחות' : 'יותר ממוצרים שנשאר מהם הרבה'),
  price: (n) => (n < 0 ? 'המחיר ללקוח ירד' : 'המחיר ללקוח עלה'),
  cost: (n) => (n < 0 ? 'חומרים ואריזה התייקרו' : 'חומרים ואריזה הוזלו'),
  waste: (n) => (n < 0 ? 'נרשם יותר פחת' : 'נרשם פחות פחת'),
};

export function whyHTML(x, prevLabel, fewDays = '') {
  if (!x) return `<p class="rov-empty">אין מול מה להשוות: אין רישום ייצור בתקופה הקודמת (${escapeHtml(prevLabel)}).</p>`;
  const max = Math.max(1, ...x.effects.map((e) => Math.abs(e.amount)));
  return `
    ${fewDays ? `<p class="ins-warn">${escapeHtml(fewDays)}</p>` : ''}
    <p class="ins-lead">נשאר <bdi>${money(x.current)}</bdi>, לעומת <bdi>${money(x.base)}</bdi> (${escapeHtml(prevLabel)}). <strong class="${tone(x.total)}">${signed(x.total)}</strong></p>
    ${x.effects.length ? `<ul class="ins-effects">${x.effects.map((e) => `
      <li>
        <span><b>${e.label}</b> <small>${EFFECT_HINT[e.key](e.amount)}${e.top ? `. בעיקר ${escapeHtml(e.top)}` : ''}</small></span>
        <strong class="${tone(e.amount)}">${signed(e.amount)}</strong>
        <i class="${e.amount < 0 ? 'is-neg' : ''}" style="width:${Math.max(2, Math.round((Math.abs(e.amount) / max) * 100))}%"></i>
      </li>`).join('')}</ul>` : '<p class="rov-ok">✓ כמעט בלי שינוי</p>'}
    ${x.products.length ? `
      <h4 class="ins-h">המוצרים שהשפיעו הכי הרבה</h4>
      <ul class="ins-list">${x.products.map((p) => `
        <li><button type="button" data-ov-product="${p.productId}">${escapeHtml(p.name)}<small><bdi>${qtyText(p.qty, p.product)}</bdi> במקום <bdi>${qtyText(p.usual, p.product)}</bdi></small></button><strong class="${tone(p.diff)}">${signed(p.diff)}</strong></li>`).join('')}</ul>` : ''}
    <p class="rov-hint">«נשאר» = אחרי חומרים ואריזה, לפני שכר והוצאות. רק מוצרים שיש להם מחיר ועלות.</p>`;
}

export function mapHTML(map) {
  if (!map) return '<p class="rov-empty">צריך לפחות 4 מוצרים עם מחיר ועלות ב-3 החודשים האחרונים.</p>';
  const row = (p) => `<li><button type="button" data-ov-product="${p.productId}">${escapeHtml(p.name)}<small><bdi>${money(p.value)}</bdi></small></button><strong>${p.pct}%</strong></li>`;
  return `
    <div class="ins-map">${MAP_GROUPS.map((g) => {
    const list = map.groups[g.key];
    return `
      <section class="ins-group ins-group--${g.key}">
        <h4>${g.title} <span>${list.length}</span></h4>
        <p>${g.why}</p>
        ${list.length ? `<ul class="ins-list">${list.slice(0, MAP_SHOWN).map(row).join('')}</ul>` : ''}
        ${list.length > MAP_SHOWN ? `<details><summary>עוד ${list.length - MAP_SHOWN}</summary><ul class="ins-list">${list.slice(MAP_SHOWN).map(row).join('')}</ul></details>` : ''}
      </section>`;
  }).join('')}</div>
    <p class="rov-hint">לפי 3 החודשים האחרונים. האחוז = כמה נשאר אחרי חומרים; הממוצע ${map.avgPct}%. «הרבה» = שווי של לפחות ${money(map.minValue)}.${map.skipped ? ` ${map.skipped === 1 ? 'מוצר אחד' : `${map.skipped} מוצרים`} בלי מחיר או עלות תקינים לא כאן.` : ''} זו נקודת פתיחה לבדיקה, לא החלטה.</p>`;
}

export function whatIfHTML(items) {
  if (!items.materials.length && !items.products.length) return '<p class="rov-empty">אין ייצור או צריכת חומרים ב-30 הימים האחרונים.</p>';
  const group = (label, kind, list) => (list.length ? `<optgroup label="${label}">${list.map((x) => `<option value="${kind}:${x.id}">${escapeHtml(x.name)}</option>`).join('')}</optgroup>` : '');
  return `
    <div class="ins-if">
      <select id="ins-if-item" aria-label="מה משתנה">${group('חומרים', 'm', items.materials)}${group('מוצרים, מחיר ללקוח', 'p', items.products)}</select>
      <select id="ins-if-dir" aria-label="כיוון"><option value="1">עולה ב-</option><option value="-1">יורד ב-</option></select>
      <label><input id="ins-if-n" type="number" inputmode="decimal" min="0" step="any" value="10" aria-label="בכמה"><span id="ins-if-unit">%</span></label>
    </div>
    <div class="ins-if-out" id="ins-if-out" aria-live="polite"></div>
    <p class="rov-hint">לפי 30 הימים האחרונים, אם הכמויות לא ישתנו. חישוב בלבד, שום מחיר לא משתנה.</p>`;
}

/** התשובה של «מה אם» */
export function whatIfAnswer(items, key, dir, amount) {
  const [kind, id] = String(key).split(':');
  const n = Math.min(Math.abs(Number(amount) || 0), 100000) * (Number(dir) < 0 ? -1 : 1);
  const item = (kind === 'm' ? items.materials : items.products).find((x) => x.id === Number(id));
  if (!item) return '';
  if (kind === 'm') {
    if (n < -100) return '<p>חומר לא יכול לרדת ביותר מ-100%.</p>';
    const r = whatIfMaterial(item, n);
    return `<strong class="${r.effect ? tone(r.effect) : ''}">${r.effect ? `${signed(r.effect)} לחודש` : 'בלי שינוי'}</strong>
      <p><bdi>${formatMoney(Math.round(item.price * 100) / 100)}</bdi> ← <bdi>${formatMoney(r.newPrice)}</bdi> לק״ג. היום משלמים עליו כ-<bdi>${money(r.monthly)}</bdi> בחודש.</p>`;
  }
  const price = item.value / item.qty;
  if (price + n <= 0) return `<p>המחיר ללקוח היום הוא <bdi>${formatMoney(Math.round(price * 100) / 100)}</bdi>, אי אפשר להוריד כל כך.</p>`;
  const r = whatIfProduct(item, n);
  return `<strong class="${r.effect ? tone(r.effect) : ''}">${r.effect ? `${signed(r.effect)} לחודש` : 'בלי שינוי'}</strong>
    <p><bdi>${formatMoney(Math.round(price * 100) / 100)}</bdi> ← <bdi>${formatMoney(Math.round((price + n) * 100) / 100)}</bdi> ${item.unit === 'kg' ? 'לק״ג' : 'ליח׳'}. נשאר ${r.pctAfter}% במקום ${r.pctBefore}%.</p>`;
}

export function reliabilityHTML(rows) {
  const line = (r, i) => `
    <li class="${r.ok ? 'is-ok' : ''}">
      <span><b>${r.ok ? '✓ ' : ''}${escapeHtml(r.title)}</b>${r.ok ? '' : ` <small>${escapeHtml(r.text)}. ${escapeHtml(r.why)}.</small>`}</span>
      ${!r.ok && r.go ? `<button type="button" class="btn btn-secondary btn-sm rov-no-print" data-ins-fix="${i}">תקן</button>` : ''}
    </li>`;
  return `<ul class="ins-rel">${rows.map(line).join('')}</ul>`;
}

/** ימי ייצור בתקופה */
const daysOf = (entries) => new Set(entries.filter((e) => !e.isWaste).map((e) => String(e.date).slice(0, 10))).size;

let loaded = null; // הנתונים של המסך הפתוח, ל«מה אם» ול«תקן»

export async function renderInsightsHTML({ entries, productMap, range, months, today }) {
  const safe = (promise, label) => promise.catch((err) => { console.warn(label, err); return null; });
  const [materials, history, used, gaps] = await Promise.all([
    db.rawMaterials.toArray(), db.rawMaterialPriceHistory.toArray(),
    safe(computeHomeMaterialUsage({ from: addDays(today, -29), to: today }), 'insights usage'),
    safe(loadDataGaps(), 'insights gaps'),
  ]);
  const curEntries = entriesInRange(entries, range.from, range.to);
  const prevEntries = entriesInRange(entries, range.prevFrom, range.prevTo);
  const why = explainChange(summarizePeriod(curEntries, productMap).rows, summarizePeriod(prevEntries, productMap).rows);
  const [curDays, prevDays] = [daysOf(curEntries), daysOf(prevEntries)];
  const uneven = why && Math.min(curDays, prevDays) < Math.max(curDays, prevDays) * 0.7
    ? `ההשוואה לא מדויקת: ${curDays} ימי ייצור רשומים עכשיו, ${prevDays} בתקופה הקודמת.` : '';

  const map = productMapGroups(summarizePeriod(entriesInRange(entries, `${months.slice(-3)[0]}-01`, today), productMap).rows);
  const usage = new Map((used?.items || []).filter((i) => i.rawMaterialId && i.unitKind === 'kg').map((i) => [Number(i.rawMaterialId), Number(i.totalQty) || 0]));
  const items = whatIfItems({ materials, usage, rows: summarizePeriod(entriesInRange(entries, addDays(today, -29), today), productMap).rows });
  const { suspicious } = priceChangesInRange(history, materials, [range.from, addDays(today, -89)].sort()[0], today);
  const rows = reliabilityRows({ missingDays: daysWithoutEntries(entries, range.from, range.to, today), suspicious, gaps });
  const bad = rows.filter((r) => !r.ok).length;
  loaded = { items, rows };

  return `
    <div class="run-secs rov-secs">
      ${setupPartHTML('ins-why', 'למה השתנה', why ? signed(why.total) : 'אין השוואה', whyHTML(why, range.prevLabel, uneven), { open: !openParts().has(WHY_CLOSED) })}
      ${setupPartHTML('ins-map', 'מפת מוצרים', map ? (map.groups.price.length ? `${map.groups.price.length} לבדוק מחיר` : 'הכול טוב') : '', mapHTML(map))}
      ${setupPartHTML('ins-if', 'מה אם מחיר משתנה', '', whatIfHTML(items))}
      ${setupPartHTML('ins-rel', 'אפשר לסמוך על המספרים?', bad ? `${bad} לבדוק` : '✓ כן', reliabilityHTML(rows) + (gaps ? '' : '<p class="rov-empty">חלק מהבדיקות לא נטענו. נסה לרענן.</p>'), { warn: bad > 0 })}
    </div>`;
}

export function bindInsights(root) {
  root.querySelector('[data-part="ins-why"]')?.addEventListener('toggle', (e) => setPartOpen(WHY_CLOSED, !e.target.open));
  const { items, rows } = loaded || {};
  const item = root.querySelector('#ins-if-item');
  if (item && items) {
    const dir = root.querySelector('#ins-if-dir');
    const n = root.querySelector('#ins-if-n');
    let kind = 'm';
    const show = () => {
      const next = item.value.split(':')[0];
      // 10% לחומר, שקל אחד למוצר — רק כשעוברים בין הסוגים
      if (next !== kind) n.value = next === 'm' ? '10' : '1';
      kind = next;
      root.querySelector('#ins-if-unit').textContent = kind === 'm' ? '%' : '₪';
      root.querySelector('#ins-if-out').innerHTML = whatIfAnswer(items, item.value, dir.value, n.value);
    };
    item.addEventListener('change', show);
    dir.addEventListener('change', show);
    n.addEventListener('input', show);
    show();
  }
  root.querySelectorAll('[data-ins-fix]').forEach((btn) => btn.addEventListener('click', async () => {
    const { openTarget } = await import('./data-entry.js?v=790');
    await openTarget(rows[Number(btn.dataset.insFix)].go);
  }));
}
