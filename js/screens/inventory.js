import { openMaterialLabel } from '../material-label.js?v=797';
import { escapeHtml, escapeAttr, showToast, formatDate, formatDateTime, formatDecimal, stockLotRef, weekStartISO, todayISO } from '../utils.js?v=797';
import { openModal, closeModal } from '../modal.js?v=797';
import { requestAutoBackupNow } from '../backup-service.js?v=797';
import {
  getInventoryStockRows,
  getInventoryMovements,
  receiveInventoryLot, assignLooseStockLot,
  setInventoryMinQty,
  MIN_ONLY_REASON,
  convertStockToKg,
  findExpiringStockLots,
  addInventoryItemToShortages,
  inventoryMovementKindLabel,
  computeWeeklyInventoryGaps,
  formatWhatsAppGapOrderText,
  listActiveLots,
  applyStockCount,
} from '../inventory-db.js?v=797';
import { KG_UNIT, bindPackRow, isCountUnit, isKgUnit, packRowHTML, packsToKg, suggestedPackKg } from '../pack-weight.js?v=797';
import { findRawMaterialsByBarcode, getRawMaterials, clusterMaterialRows } from '../kitchen-db.js?v=797';
import { GROUP_ROLE_LABELS, getMaterialGroups, splitByMaterialGroups } from '../material-groups.js?v=797';
import { getCurrentUserRole } from '../auth.js?v=797';
import { canAdjustInventory, PERMISSION_DENIED_MESSAGE } from '../permissions.js?v=797';
import { openBarcodeScanner } from '../barcode-scan.js?v=797';

const TABS = [
  ['stock', 'מלאי', 'מה יש במחסן'],
  ['count', 'ספירה', 'ספירת מלאי'],
  ['gap', 'להזמין', 'מה חסר לתוכנית השבועית'],
  ['movements', 'יומן', 'כל מה שנכנס ויצא'],
];

export function inventoryMeta() {
  const tab = sessionStorage.getItem('yitzurInventoryTab') || 'stock';
  return { title: 'מלאי', subtitle: (TABS.find(([id]) => id === tab) || TABS[0])[2] };
}

function formatQty(n, unit) {
  const q = Number(n);
  const s = Number.isFinite(q) ? formatDecimal(q) : '0';
  return unit ? `${s} ${escapeHtml(unit)}` : s;
}

function formatDelta(delta, unit) {
  const d = Number(delta) || 0;
  return `<bdi dir="ltr">${d > 0 ? '+' : ''}${formatDecimal(d)}</bdi>${unit ? ` ${escapeHtml(unit)}` : ''}`;
}

const shortDate = (iso) => {
  const m = String(iso || '').match(/^\d{2}(\d{2})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}.${m[2]}.${m[1]}` : '';
};
const low = (v) => String(v ?? '').toLocaleLowerCase('he').trim();

function tabsHtml(active) {
  return `
    <div class="stock-tabs" role="tablist">
      ${TABS.map(([id, label]) => `
        <button type="button" role="tab" class="stock-tab${active === id ? ' active' : ''}" aria-selected="${active === id}" data-inv-tab="${id}">${label}</button>`).join('')}
    </div>`;
}

const STOCK_FILTERS = [['have', 'במלאי'], ['soon', 'תוקף קרוב'], ['low', 'חסר'], ['all', 'הכול']];

/** מכין שורה לטבלה: מנות פתוחות, תוקף קרוב ומה מחפשים בה */
export function prepareStockRow(row, lots = [], today = '') {
  const m = row.material;
  const open = lots.filter((l) => Number(l.rawMaterialId) === Number(m.id));
  const nearest = open.find((l) => l.expiresAt)?.expiresAt || '';
  const soon = findExpiringStockLots(open, today);
  return {
    ...row,
    lots: open,
    nearest,
    expiry: soon[0]?.status || '',
    have: row.qtyOnHand > 0 || open.length > 0,
    haystack: [m.name, m.sku, m.barcode, ...(Array.isArray(m.synonyms) ? m.synonyms : [m.synonyms]), row.supplierName, row.categoryName,
      ...open.flatMap((l) => [stockLotRef(l), l.invoiceNumber])].map(low).filter(Boolean).join(' | '),
  };
}

/** חיפוש מחפש בכל החומרים, גם מה שלא במלאי. התוקף הקרוב ראשון. */
export function filterStockRows(rows, { filter = 'have', search = '' } = {}) {
  const words = low(search).split(/\s+/).filter(Boolean);
  const keep = words.length
    ? (r) => words.every((w) => r.haystack.includes(w))
    : { have: (r) => r.have, soon: (r) => !!r.expiry, low: (r) => r.isLow, all: () => true }[filter] || (() => true);
  return rows.filter(keep).sort((a, b) => (b.have - a.have)
    || (a.nearest || '9999').localeCompare(b.nearest || '9999')
    || String(a.material.name || '').localeCompare(String(b.material.name || ''), 'he'));
}

/**
 * הקבוצות של המחסן (ספקים), לקריאה בלבד: אותן קבוצות, אותו סדר, ואותו איחוד של חומר משני ספקים.
 * @returns {{ groups: Array, membersOf: Function, canonicalOf: Function }}
 */
export function buildStockGrouper(materials, groups) {
  const byId = new Map();
  for (const c of clusterMaterialRows(materials)) for (const m of c.members) byId.set(Number(m.id), c);
  return {
    groups: groups || [],
    membersOf: (id) => byId.get(Number(id))?.members || [],
    canonicalOf: (id) => byId.get(Number(id))?.canonical?.id ?? null,
  };
}

async function loadStockGrouper() {
  const [materials, groups] = await Promise.all([getRawMaterials(), getMaterialGroups().catch(() => null)]);
  return buildStockGrouper(materials, groups);
}

/** חומר מכמה ספקים = שורה אחת: מה שיש ממנו (או חסר). אין בשום ספק — שורה אחת במקום כמה. */
export function collapseStockSiblings(rows, grouper, keep = (r) => r.have || r.isLow) {
  const kept = new Set();
  const shown = new Set();
  const keyOf = (r) => grouper.canonicalOf(r.material.id) ?? r.material.id;
  for (const r of rows) if (keep(r)) { kept.add(r); shown.add(keyOf(r)); }
  const spare = new Map();
  for (const r of rows) {
    const key = keyOf(r);
    if (shown.has(key)) continue;
    if (!spare.has(key) || Number(r.material.id) === Number(key)) spare.set(key, r);
  }
  const rest = new Set(spare.values());
  return rows.filter((r) => kept.has(r) || rest.has(r));
}

/** «חסר» נמדד על כל הספקים של החומר יחד: אם יש מספיק מספק אחר (באותה יחידה) — לא חסר. */
export function settleLowAcrossSuppliers(rows, grouper) {
  return rows.map((r) => {
    if (!r.isLow) return r;
    const ids = new Set(grouper.membersOf(r.material.id).map((m) => Number(m.id)));
    const sameUnit = (x) => low(x.unit) === low(r.unit) || (isKgUnit(x.unit) && isKgUnit(r.unit));
    const total = rows.filter((x) => (x === r || ids.has(Number(x.material.id))) && sameUnit(x)).reduce((n, x) => n + x.qtyOnHand, 0);
    return total > r.minQty ? { ...r, isLow: false } : r;
  });
}

/** חומר גלם שעוד אין ממנו מלאי נרשם בק״ג — כך גם קולטים אותו. אריזות, ניקיון, ליטר וגרם — ביחידה שלהם. */
export function minUnitOf(r) {
  const fresh = !(r.qtyOnHand > 0) && !r.lots?.length && r.minQty == null;
  return fresh && !r.isPackaging && !r.isCleaning && (!r.unit || isCountUnit(r.unit)) ? KG_UNIT : r.unit;
}

/** שורה אחת לכל חומר: זו שכבר יש לה מינימום, אחרת זו שיש ממנה הכי הרבה. מים (חינם) לא צריכים מינימום. */
export function minimumRows(rows, grouper) {
  const best = new Map();
  for (const r of rows) {
    if (r.material.isFree || r.minQty != null) continue;
    const key = grouper.canonicalOf(r.material.id) ?? r.material.id;
    const cur = best.get(key);
    if (!cur || r.qtyOnHand > cur.qtyOnHand || (r.qtyOnHand === cur.qtyOnHand && Number(r.material.id) === Number(key))) best.set(key, r);
  }
  const done = new Set(rows.filter((r) => r.minQty != null).map((r) => grouper.canonicalOf(r.material.id) ?? r.material.id));
  const keep = new Set([...best].filter(([key]) => !done.has(key)).map(([, r]) => r));
  return rows.filter((r) => r.minQty != null || keep.has(r));
}

/** מחלק לפי קבוצות המחסן ובסדר שלהן, ובתוך קבוצה לפי א׳-ב׳. עוד אין קבוצות — רשימה אחת בסדר שהתקבלה. */
export function stockSections(rows, grouper, { idOf = (r) => r.material.id, nameOf = (r) => r.material.name } = {}) {
  if (!grouper.groups.length) return rows.length ? [{ group: null, title: '', role: '', items: rows }] : [];
  let lastRole = 'raw';
  return splitByMaterialGroups(rows, grouper.groups, (r) => grouper.membersOf(idOf(r))).map(({ group, items }) => {
    const role = group && group.role !== lastRole ? GROUP_ROLE_LABELS[group.role] || '' : '';
    if (group) lastRole = group.role;
    return {
      group,
      title: group ? group.name : 'בלי קבוצה',
      role,
      items: [...items].sort((a, b) => String(nameOf(a) || '').localeCompare(String(nameOf(b) || ''), 'he')),
    };
  });
}

/** כותרת קבוצה דקה: שם, כמה חומרים, וסוג (אריזות / ניקיון) כשהוא מתחלף */
function groupTitleHtml(s) {
  return `${escapeHtml(s.title)} <span class="stock-group-count">${s.items.length}</span>${s.role ? `<span class="stock-group-role">${escapeHtml(s.role)}</span>` : ''}`;
}

function groupedBodiesHtml(sections, cols, rowHtml) {
  return sections.map((s) => `<tbody>${s.title ? `<tr class="stock-group${s.group ? '' : ' is-none'}"><th colspan="${cols}" scope="rowgroup">${groupTitleHtml(s)}</th></tr>` : ''}${s.items.map(rowHtml).join('')}</tbody>`).join('');
}

/** שמות שמופיעים יותר מפעם אחת ברשימה — רק להם מציגים ספק, כדי להבדיל */
function repeatedNames(rows) {
  const seen = new Set();
  const twice = new Set();
  for (const r of rows) { const n = low(r.material.name); if (seen.has(n)) twice.add(n); seen.add(n); }
  return twice;
}

function expiryHtml(iso, status) {
  if (!iso) return '<span class="stock-muted">—</span>';
  return `<span class="stock-exp${status ? ` is-${status}` : ''}">${shortDate(iso)}</span>`;
}

function stockRowHtml(r, openId, { full = false, twice = new Set() } = {}) {
  const m = r.material;
  // שורה אחת לחומר. מק״ט וספק — בפתיחה, בחיפוש, או כשאותו שם מופיע פעמיים
  const sub = [full && m.sku ? `מק״ט ${m.sku}` : '', full || twice.has(low(m.name)) ? r.supplierName : '', r.lots.length > 1 ? `${r.lots.length} מנות` : ''].filter(Boolean);
  const isOpen = Number(openId) === Number(m.id);
  return `
    <tr class="stock-row${isOpen ? ' is-open' : ''}${r.isLow ? ' is-low' : ''}${r.have ? '' : ' is-out'}" data-material-id="${m.id}" tabindex="0" role="button" aria-expanded="${isOpen}">
      <td><span class="stock-name">${escapeHtml(m.name)}</span>${sub.length ? `<span class="stock-sub">${sub.map((x) => `<bdi>${escapeHtml(x)}</bdi>`).join(' · ')}</span>` : ''}</td>
      <td class="stock-num">${r.have || r.balance ? formatQty(r.qtyOnHand, r.unit) : '<span class="stock-muted">—</span>'}${r.isLow ? '<span class="stock-lowtag">חסר</span>' : ''}</td>
      <td class="stock-num">${expiryHtml(r.nearest, r.expiry)}</td>
    </tr>${isOpen ? `<tr class="stock-detail"><td colspan="3">${stockDetailHtml(r)}</td></tr>` : ''}`;
}

/** חומר גלם שיש ממנו במלאי ונספר ביחידות (לא אריזות וניקיון — אותם סופרים) */
function canConvertToKg(r) {
  return r.qtyOnHand > 0 && !r.isPackaging && !r.isCleaning && isCountUnit(r.unit);
}

function stockDetailHtml(r) {
  const allowAdjust = canAdjustInventory(getCurrentUserRole());
  const m = r.material;
  const inLots = r.lots.reduce((sum, l) => sum + (Number(l.qtyOnHand) || 0), 0);
  const loose = Math.round((r.qtyOnHand - inLots) * 1000) / 1000;
  return `
    ${m.sku || r.supplierName ? `<p class="stock-sub">${[r.supplierName, m.sku ? `מק״ט ${m.sku}` : ''].filter(Boolean).map((x) => `<bdi>${escapeHtml(x)}</bdi>`).join(' · ')}</p>` : ''}
    <p class="stock-sub">מינימום: ${r.minQty != null ? formatQty(r.minQty, r.unit) : 'לא הוגדר'}${r.lastAdjustedAt ? ` · עודכן ${escapeHtml(formatDateTime(r.lastAdjustedAt))}` : ''}</p>
    ${r.lots.length ? `<ul class="stock-lot-list">${r.lots.map((l) => `
      <li>
        <span class="stock-lot-info"><bdi class="stock-lot-code">${escapeHtml(stockLotRef(l) || (l.invoiceNumber ? `חשבונית ${l.invoiceNumber}` : 'בלי מספר מנה'))}</bdi>
          <span class="stock-sub">${formatQty(l.qtyOnHand, l.unit)}${l.productionDate ? ` · ייצור ${shortDate(l.productionDate)}` : ''}${l.expiresAt && l.packagingBatchNumber ? ` · תוקף ${shortDate(l.expiresAt)}` : ''}</span></span>
        <button type="button" class="btn btn-secondary btn-sm material-label-btn" data-lot-id="${l.id}" title="הדפס מדבקה" aria-label="הדפס מדבקה">🏷</button>
        ${allowAdjust ? `<button type="button" class="btn btn-secondary btn-sm stock-finish" data-lot-id="${l.id}">נגמר</button>` : ''}
      </li>`).join('')}</ul>` : ''}
    ${loose > 0 ? `<p class="stock-sub stock-loose" data-material-id="${m.id}">${formatQty(loose, r.unit)} בלי תוקף ובלי מספר מנה${allowAdjust && !r.isPackaging && !r.isCleaning ? ` <button type="button" class="btn btn-secondary btn-sm" data-act="loose">＋ תוקף</button>` : ''}</p>` : ''}
    <div class="stock-actions" data-material-id="${m.id}">
      ${allowAdjust ? `
      <button type="button" class="btn btn-primary btn-sm" data-act="receive">＋ קליטה</button>
      <button type="button" class="btn btn-secondary btn-sm" data-act="fix">תיקון כמות</button>
      ${canConvertToKg(r) ? '<button type="button" class="btn btn-secondary btn-sm" data-act="kg">⚖️ העבר לק״ג</button>' : ''}
      <button type="button" class="btn btn-secondary btn-sm" data-act="min">מינימום</button>` : ''}
      <button type="button" class="btn btn-secondary btn-sm" data-act="order">להזמין</button>
      <button type="button" class="btn btn-secondary btn-sm" data-act="log">יומן</button>
    </div>`;
}

function stockTableHtml(rows, openId, { sections = null, full = false } = {}) {
  if (!rows.length) return '<p class="form-hint stock-empty">לא נמצא חומר.</p>';
  const opts = { full, twice: repeatedNames(rows) };
  return `
    <table class="stock-table stock-table--tight">
      <thead><tr><th>חומר</th><th>כמות</th><th>תוקף</th></tr></thead>
      ${groupedBodiesHtml(sections || [{ title: '', items: rows }], 3, (r) => stockRowHtml(r, openId, opts))}
    </table>`;
}

function movementRow(m) {
  const reason = String(m.reason || '');
  const bits = [inventoryMovementKindLabel(m.kind), m.packagingBatchNumber && !reason.includes(m.packagingBatchNumber) && `מנה ${m.packagingBatchNumber}`,
    m.runBatchNumber && !reason.includes(m.runBatchNumber) && `אצווה ${m.runBatchNumber}`, m.userName].filter(Boolean);
  const d = Number(m.delta) || 0;
  return `
    <tr>
      <td><span class="stock-name">${escapeHtml(m.materialName || `חומר #${m.rawMaterialId}`)}</span>
        <span class="stock-sub">${bits.map((x) => `<bdi>${escapeHtml(x)}</bdi>`).join(' · ')}</span>
        ${reason ? `<span class="stock-sub">${escapeHtml(reason)}</span>` : ''}</td>
      <td class="stock-num">${d ? `<strong class="${d > 0 ? 'stock-in' : 'stock-out'}">${formatDelta(d, m.unit)}</strong>` : ''}
        <span class="stock-sub">נשאר ${formatQty(m.qtyAfter)}</span></td>
      <td class="stock-num">${shortDate(m.at)}<span class="stock-sub">${escapeHtml(String(m.at || '').slice(11, 16))}</span></td>
    </tr>`;
}

function showModalError(err) {
  const el = document.querySelector('.stock-modal-error');
  if (!el) { showToast(err.message || 'שגיאה'); return; }
  el.textContent = err.message || 'שגיאה';
  el.hidden = false;
}

/** חלון קטן ששומר פעם אחת: לחיצה כפולה לא רושמת פעמיים */
function openStockModal({ title, bodyHTML, saveLabel, onSave, onDone }) {
  openModal({
    title,
    bodyHTML: `${bodyHTML}<p class="form-hint stock-modal-error" style="color:var(--danger)" hidden></p>`,
    footerHTML: `
      <button type="button" class="btn btn-secondary" id="stock-cancel">ביטול</button>
      <button type="button" class="btn btn-primary" id="stock-save">${saveLabel}</button>`,
  });
  document.getElementById('stock-cancel')?.addEventListener('click', () => closeModal());
  const save = document.getElementById('stock-save');
  save?.addEventListener('click', async () => {
    if (save.disabled) return;
    save.disabled = true;
    try {
      const message = await onSave();
      closeModal();
      showToast(message);
      requestAutoBackupNow();
      onDone?.();
    } catch (err) {
      save.disabled = false;
      showModalError(err);
    }
  });
}

/** קליטה: חומר, כמות, מנה ותוקף — במסך אחד. בלי חומר (הקלדה) — בוחרים אותו כאן. */
async function openReceiveModal({ material = null, unit = '', scannedBarcode = '', rows = [] }, onDone) {
  const { renderLotPickerFieldHTML, bindLotPickerFields } = await import('../lot-picker.js?v=797');
  let picked = material;
  let pickedUnit = unit || material?.unit || '';
  let packKg = null;
  let noLotOk = false;
  /** שורת «שקים × ק״ג»: כשהמלאי בק״ג, או כשאין עדיין מלאי שנספר ביחידות */
  const drawPacks = () => {
    const host = document.getElementById('rcv-packs');
    const row = picked && rows.find((r) => Number(r.material.id) === Number(picked.id));
    packKg = null;
    if (!host) return;
    if (!row || row.isPackaging || row.isCleaning || !(isKgUnit(pickedUnit) || isCountUnit(pickedUnit))) { host.innerHTML = ''; return; }
    if (canConvertToKg(row)) { host.innerHTML = '<p class="form-hint">נספר ביחידות. לקליטה בק״ג: קודם «⚖️ העבר לק״ג» בכרטיס החומר.</p>'; return; }
    host.innerHTML = packRowHTML({ kgEach: suggestedPackKg(row.material, row.balance) || '' });
    bindPackRow(host, (kg, { kgEach }) => {
      packKg = kgEach;
      pickedUnit = KG_UNIT;
      document.getElementById('rcv-qty').value = String(kg);
      document.getElementById('rcv-unit').textContent = `(${pickedUnit})`;
    });
  };
  openStockModal({
    title: material ? `קליטה — ${material.name}` : 'קליטה למחסן',
    saveLabel: 'קלוט',
    onDone,
    bodyHTML: `
      ${scannedBarcode ? `<p class="form-hint">ברקוד <bdi dir="ltr">${escapeHtml(scannedBarcode)}</bdi></p>` : ''}
      ${material ? '' : `
      <div class="form-group">
        <label for="rcv-material">חומר</label>
        <input type="search" id="rcv-material" autocomplete="off" placeholder="שם, מק״ט או ספק">
        <div class="stock-pick" id="rcv-results"></div>
      </div>`}
      <div class="stock-modal-grid">
        <div class="form-group">
          <label for="rcv-qty">כמות <span id="rcv-unit">${pickedUnit ? `(${escapeHtml(pickedUnit)})` : ''}</span></label>
          <input type="number" id="rcv-qty" min="0" step="any" inputmode="decimal" dir="ltr">
        </div>
        <div class="form-group">
          <label for="rcv-expiry">תוקף</label>
          <input type="date" id="rcv-expiry">
        </div>
      </div>
      <div id="rcv-packs"></div>
      <div class="form-group">
        <label for="rcv-lot">מספר מנה</label>
        ${renderLotPickerFieldHTML({ inputHtml: '<input type="text" id="rcv-lot" maxlength="80" autocomplete="off" placeholder="אין מספר? מספיק תוקף">' })}
      </div>`,
    onSave: async () => {
      if (!picked) throw new Error('בחר חומר מהרשימה');
      const qty = Number(document.getElementById('rcv-qty')?.value);
      if (!(qty > 0)) throw new Error('הזן כמות');
      const info = rows.find((r) => Number(r.material.id) === Number(picked.id));
      const known = document.getElementById('rcv-lot')?.value.trim() || document.getElementById('rcv-expiry')?.value;
      if (!known && !noLotOk && !info?.isPackaging && !info?.isCleaning) {
        noLotOk = true;
        document.getElementById('rcv-expiry')?.focus();
        throw new Error('חסר תוקף. אם אין מספר מנה, מזהים לפי התוקף. לקליטה בלי שניהם לחץ שוב «קלוט».');
      }
      await receiveInventoryLot({
        rawMaterialId: picked.id,
        qty,
        unit: pickedUnit,
        packagingBatchNumber: document.getElementById('rcv-lot')?.value || '',
        expiresAt: document.getElementById('rcv-expiry')?.value || null,
        supplierId: picked.supplierId || null,
        supplierName: rows.find((r) => Number(r.material.id) === Number(picked.id))?.supplierName || '',
        kgPerUnit: packKg,
        reason: scannedBarcode ? 'קליטה מסריקת ברקוד' : 'קליטה ידנית',
      });
      return `${picked.name}: נקלטו ${formatDecimal(qty)} ${pickedUnit} ✓`;
    },
  });
  bindLotPickerFields(document.getElementById('modal-body'));
  drawPacks();
  if (material) return;
  const input = document.getElementById('rcv-material');
  const results = document.getElementById('rcv-results');
  input?.addEventListener('input', () => {
    picked = null;
    const found = input.value.trim() ? filterStockRows(rows, { search: input.value }).slice(0, 6) : [];
    results.innerHTML = found.map((r) => `
      <button type="button" data-id="${r.material.id}"><span class="stock-name">${escapeHtml(r.material.name)}</span>
        <span class="stock-sub">${[r.material.sku ? `מק״ט ${r.material.sku}` : '', r.supplierName].filter(Boolean).map(escapeHtml).join(' · ')}</span></button>`).join('');
  });
  results?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-id]');
    const row = btn && rows.find((r) => String(r.material.id) === btn.dataset.id);
    if (!row) return;
    picked = row.material;
    pickedUnit = row.unit || '';
    input.value = picked.name;
    results.innerHTML = '';
    document.getElementById('rcv-unit').textContent = pickedUnit ? `(${pickedUnit})` : '';
    drawPacks();
    document.getElementById('rcv-qty')?.focus();
  });
}

function scanBarcodeToReceive(rows, onDone) {
  openBarcodeScanner({
    onDecode: async (text) => {
      try {
        const [mat] = await findRawMaterialsByBarcode(text);
        if (!mat) { showToast('לא נמצא חומר עם הברקוד הזה'); return; }
        const row = rows.find((r) => Number(r.material.id) === Number(mat.id));
        await openReceiveModal({ material: mat, unit: row?.unit, scannedBarcode: text, rows }, onDone);
      } catch (err) {
        showToast(err.message || 'שגיאה בסריקה');
      }
    },
  });
}

function openFixQtyModal(row, onDone) {
  const m = row.material;
  openStockModal({
    title: `תיקון כמות — ${m.name}`,
    saveLabel: 'שמור',
    onDone,
    bodyHTML: `
      <p class="form-hint">רשום עכשיו: <strong>${formatQty(row.qtyOnHand, row.unit)}</strong></p>
      <div class="form-group">
        <label for="fix-qty">כמה יש בפועל${row.unit ? ` (${escapeHtml(row.unit)})` : ''}</label>
        <input type="number" id="fix-qty" min="0" step="any" inputmode="decimal" dir="ltr">
      </div>
      <div class="form-group">
        <label for="fix-reason">סיבה (לא חובה)</label>
        <input type="text" id="fix-reason" maxlength="150">
      </div>
      <p class="form-hint">אם הכמות קטנה יותר, ההפרש יורד מהמנה עם התוקף הקרוב.</p>`,
    onSave: async () => {
      const val = document.getElementById('fix-qty')?.value ?? '';
      if (val === '') throw new Error('הזן כמות');
      const note = document.getElementById('fix-reason')?.value.trim();
      await applyStockCount({ rawMaterialId: m.id, countedQty: val, unit: row.unit, reason: note ? `תיקון כמות · ${note}` : 'תיקון כמות' });
      return 'הכמות עודכנה ✓';
    },
  });
}

function openConvertKgModal(row, onDone) {
  openStockModal({
    title: `העבר לק״ג — ${row.material.name}`,
    saveLabel: 'שמור',
    onDone,
    bodyHTML: `
      <p class="form-hint">רשום עכשיו: <strong>${formatQty(row.qtyOnHand, row.unit)}</strong></p>
      <div class="form-group">
        <label for="kg-each">כמה ק״ג שוקלת כל יחידה</label>
        <input type="number" id="kg-each" min="0" step="any" inputmode="decimal" dir="ltr" value="${escapeAttr(String(suggestedPackKg(row.material, row.balance) || ''))}">
      </div>
      <p class="stock-kg-total" id="kg-total"></p>
      <p class="form-hint">המנות, התוקף והמחיר לא משתנים. המשקל נזכר לקליטה הבאה.</p>`,
    onSave: async () => {
      const res = await convertStockToKg(row.material.id, document.getElementById('kg-each')?.value);
      return `${row.material.name}: ${formatDecimal(res.kg)} ק״ג ✓`;
    },
  });
  const input = document.getElementById('kg-each');
  const draw = () => {
    const kg = packsToKg(row.qtyOnHand, input.value);
    document.getElementById('kg-total').textContent = kg ? `${formatDecimal(row.qtyOnHand)} × ${formatDecimal(input.value)} = ${formatDecimal(kg)} ק״ג` : '';
  };
  input?.addEventListener('input', draw);
  draw();
}

/** מלאי שנקלט בלי תוקף ובלי מספר מנה — משלימים כאן, והכמות לא משתנה */
function openLooseLotModal(row, onDone) {
  openStockModal({
    title: `תוקף — ${row.material.name}`,
    saveLabel: 'שמור',
    onDone,
    bodyHTML: `
      <div class="stock-modal-grid">
        <div class="form-group"><label for="loose-expiry">תוקף</label><input type="date" id="loose-expiry"></div>
        <div class="form-group"><label for="loose-lot">מספר מנה (אם יש)</label><input type="text" id="loose-lot" maxlength="80" autocomplete="off"></div>
      </div>
      <p class="form-hint">הכמות במלאי לא משתנה.</p>`,
    onSave: async () => {
      const { qty } = await assignLooseStockLot(row.material.id, {
        packagingBatchNumber: document.getElementById('loose-lot')?.value || '',
        expiresAt: document.getElementById('loose-expiry')?.value || null,
      });
      return `${row.material.name}: נרשם ל-${formatDecimal(qty)} ${row.unit} ✓`;
    },
  });
}

function openMinModal(row, onDone) {
  openStockModal({
    title: `מינימום — ${row.material.name}`,
    saveLabel: 'שמור',
    onDone,
    bodyHTML: `
      <div class="form-group">
        <label for="min-qty">התראה כשנשאר עד${minUnitOf(row) ? ` (${escapeHtml(minUnitOf(row))})` : ''}</label>
        <input type="number" id="min-qty" min="0" step="any" inputmode="decimal" dir="ltr" value="${row.minQty != null ? escapeAttr(String(row.minQty)) : ''}">
      </div>
      <p class="form-hint">ריק = בלי התראה. הכמות במלאי לא משתנה.</p>`,
    onSave: async () => {
      await setInventoryMinQty(row.material.id, document.getElementById('min-qty')?.value ?? '', { unit: minUnitOf(row) });
      return 'המינימום נשמר ✓';
    },
  });
}

/** מה שמוצג במסך: כמו filterStockRows, וב«הכול» חומר מכמה ספקים מופיע פעם אחת. חיפוש מראה את כולם. */
function visibleStockRows(rows, grouper, opts) {
  const found = filterStockRows(rows, opts);
  return opts.filter === 'all' && !low(opts.search) ? collapseStockSiblings(found, grouper) : found;
}

async function renderStockTab() {
  const [base, lots, grouper] = await Promise.all([getInventoryStockRows(), listActiveLots(), loadStockGrouper()]);
  const rows = settleLowAcrossSuppliers(base.map((r) => prepareStockRow(r, lots, todayISO())), grouper);
  const allowAdjust = canAdjustInventory(getCurrentUserRole());
  return {
    rows,
    grouper,
    html: `
      <div class="card stock-card">
        <div class="stock-bar">
          <input type="search" id="stock-search" autocomplete="off" placeholder="שם, מק״ט, מנה או ספק">
          ${allowAdjust ? '<button type="button" class="btn btn-primary" id="stock-receive" aria-expanded="false">＋ קליטה</button>' : ''}
        </div>
        ${allowAdjust ? `
        <div class="stock-menu" id="stock-menu" hidden>
          <button type="button" data-receive="labels">📷 סריקת מדבקות, כמה ברצף</button>
          <button type="button" data-receive="barcode">▥ סריקת ברקוד</button>
          <button type="button" data-receive="manual">✏️ הקלדה: חומר, כמות, מנה, תוקף</button>
        </div>` : ''}
        <div class="stock-chips">
          ${STOCK_FILTERS.map(([id, label]) => `<button type="button" class="stock-chip" data-filter="${id}">${label} <b>${visibleStockRows(rows, grouper, { filter: id }).length}</b></button>`).join('')}
        </div>
        ${allowAdjust ? '<div class="stock-actions" id="stock-min-open" hidden><button type="button" class="btn btn-secondary btn-sm" data-min-all>✏️ מינימום לכל החומרים</button></div>' : ''}
        <div id="stock-list"></div>
      </div>`,
  };
}

function minRowHtml(r, twice) {
  const m = r.material;
  const unit = minUnitOf(r);
  const value = r.minQty != null ? String(r.minQty) : '';
  const sub = [twice.has(low(m.name)) ? r.supplierName : '', r.have ? `יש ${formatDecimal(r.qtyOnHand)} ${r.unit}` : 'אין במלאי'].filter(Boolean);
  return `
    <div class="count-row min-row" data-name="${escapeAttr(low(`${m.name} ${m.sku || ''}`))}">
      <div class="count-row-head">
        <div class="count-row-main"><span class="stock-name">${escapeHtml(m.name)}</span>
          <span class="stock-sub">${sub.map((x) => `<bdi>${escapeHtml(x)}</bdi>`).join(' · ')}</span></div>
        <div class="count-input-wrap">
          <input type="number" class="min-qty" data-material-id="${m.id}" data-unit="${escapeAttr(unit)}" data-was="${escapeAttr(value)}" value="${escapeAttr(value)}" min="0" step="any" inputmode="decimal" enterkeyhint="next" placeholder="—" aria-label="מינימום ${escapeAttr(m.name)}">
          <span class="form-hint">${escapeHtml(unit || '')}</span>
        </div>
      </div>
    </div>`;
}

/** מינימום לכל החומרים ברצף. נכתב לאותו מקום בדיוק כמו «מינימום» בכרטיס החומר. */
async function renderMinimumsTab() {
  const [base, lots, grouper] = await Promise.all([getInventoryStockRows(), listActiveLots(), loadStockGrouper()]);
  const rows = minimumRows(base.map((r) => prepareStockRow(r, lots, todayISO())), grouper);
  const twice = repeatedNames(rows);
  const set = rows.filter((r) => r.minQty != null).length;
  return {
    html: `
      <div class="card stock-card">
        <div class="stock-bar">
          <button type="button" class="btn btn-secondary" id="min-back">→ חזרה</button>
          <input type="search" id="count-search" autocomplete="off" placeholder="חיפוש חומר או מק״ט">
        </div>
        <p class="stock-sub">מה שהגיע למינימום או פחות מופיע ב«חסר». ריק = בלי התראה. הוגדר ל־${set} מתוך ${rows.length}.</p>
        <div class="count-list">
          ${stockSections(rows, grouper).map((s) => `<section class="count-group">
            ${s.title ? `<h3 class="stock-group-head${s.group ? '' : ' is-none'}">${groupTitleHtml(s)}</h3>` : ''}
            ${s.items.map((r) => minRowHtml(r, twice)).join('')}</section>`).join('') || '<p class="form-hint">אין עדיין חומרים.</p>'}
        </div>
        <div class="count-save-bar"><button type="button" class="btn btn-primary" id="min-save" style="width:100%">שמור מינימום</button></div>
      </div>`,
  };
}

function bindMinimumsTab(container) {
  bindGroupedSearch(container);
  const inputs = [...container.querySelectorAll('.min-qty')];
  const changed = () => inputs.filter((i) => i.value.trim() !== i.dataset.was || i.validity.badInput);
  const save = container.querySelector('#min-save');
  const mark = () => { const n = changed().length; save.textContent = n ? `שמור מינימום ל־${n} חומרים` : 'שמור מינימום'; };
  const leave = (filter) => {
    container.dataset.invTab = 'stock';
    if (filter) container.dataset.invFilter = filter;
    renderInventory(container);
  };
  inputs.forEach((input) => {
    input.addEventListener('input', mark);
    input.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      const seen = inputs.filter((i) => i.offsetParent);
      seen[seen.indexOf(input) + 1]?.focus();
    });
  });
  const okToLeave = () => !changed().length || confirm(`יש ${changed().length} שינויים שלא נשמרו. לצאת בלי לשמור?`);
  container.querySelector('#min-back')?.addEventListener('click', () => { if (okToLeave()) leave(); });
  // מעבר ללשונית אחרת עם שינויים שלא נשמרו — שואלים קודם
  container.querySelector('.stock-tabs')?.addEventListener('click', (e) => {
    if (e.target.closest('[data-inv-tab]') && !okToLeave()) e.stopPropagation();
  }, true);
  save?.addEventListener('click', async () => {
    if (save.disabled) return;
    if (!canAdjustInventory(getCurrentUserRole())) { showToast(PERMISSION_DENIED_MESSAGE); return; }
    const todo = changed();
    if (!todo.length) { showToast('לא שינית כלום'); return; }
    const bad = todo.find((i) => i.validity.badInput || Number(i.value) < 0);
    if (bad) { showToast('יש מינימום לא תקין'); bad.focus(); return; }
    save.disabled = true;
    try {
      for (const input of todo) {
        await setInventoryMinQty(Number(input.dataset.materialId), input.value.trim(), { unit: input.dataset.unit });
        input.dataset.was = input.value.trim();
      }
      requestAutoBackupNow();
      showToast(`נשמר מינימום ל־${todo.length} חומרים ✓`);
      leave('low');
    } catch (err) {
      save.disabled = false;
      mark();
      showToast(err.message || 'השמירה נכשלה');
    }
  });
}

function bindStockTab(container, rows, grouper) {
  const reload = () => renderInventory(container);
  const list = container.querySelector('#stock-list');
  const input = container.querySelector('#stock-search');
  input.value = container.dataset.invSearch || '';
  if (!container.dataset.invFilter) container.dataset.invFilter = rows.some((r) => r.have) ? 'have' : 'all';

  const draw = () => {
    const search = container.dataset.invSearch || '';
    const filter = container.dataset.invFilter;
    container.querySelectorAll('.stock-chip').forEach((c) => c.classList.toggle('active', !search.trim() && c.dataset.filter === filter));
    const shown = visibleStockRows(rows, grouper, { filter, search });
    const minOpen = container.querySelector('#stock-min-open');
    if (minOpen) minOpen.hidden = filter !== 'low' || !!search.trim();
    // «תוקף קרוב» נשאר לפי תאריך — שם חשוב מה פג ראשון
    const byDate = filter === 'soon' && !search.trim();
    list.innerHTML = filter === 'low' && !shown.length && !search.trim()
      ? `<p class="form-hint stock-empty">${rows.some((r) => r.minQty != null) ? 'אין כרגע חומר שהגיע למינימום.' : 'עוד לא הוגדר מינימום לאף חומר.'}</p>`
      : stockTableHtml(shown, container.dataset.invOpen, { sections: byDate ? null : stockSections(shown, grouper), full: !!search.trim() });
  };
  draw();

  input.addEventListener('input', () => { container.dataset.invSearch = input.value; draw(); });
  container.querySelectorAll('.stock-chip').forEach((c) => c.addEventListener('click', () => {
    container.dataset.invFilter = c.dataset.filter;
    container.dataset.invSearch = '';
    input.value = '';
    draw();
  }));

  container.querySelector('[data-min-all]')?.addEventListener('click', () => { container.dataset.invTab = 'min'; renderInventory(container); });

  const menu = container.querySelector('#stock-menu');
  const menuBtn = container.querySelector('#stock-receive');
  const toggleMenu = (open) => { menu.hidden = !open; menuBtn.setAttribute('aria-expanded', String(open)); };
  menuBtn?.addEventListener('click', () => toggleMenu(menu.hidden));
  menu?.addEventListener('click', async (e) => {
    const kind = e.target.closest('[data-receive]')?.dataset.receive;
    if (!kind) return;
    toggleMenu(false);
    if (kind === 'labels') {
      const { openLabelBurstScanner } = await import('./label-burst.js?v=797');
      openLabelBurstScanner({ onDone: reload });
    } else if (kind === 'barcode') scanBarcodeToReceive(rows, reload);
    else openReceiveModal({ rows }, reload).catch((err) => showToast(err.message || 'שגיאה'));
  });

  const toggleRow = (tr) => {
    const id = tr.dataset.materialId;
    container.dataset.invOpen = container.dataset.invOpen === id ? '' : id;
    draw();
    list.querySelector(`.stock-row[data-material-id="${id}"]`)?.focus({ preventScroll: true });
  };
  list.addEventListener('keydown', (e) => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('.stock-row')) { e.preventDefault(); toggleRow(e.target); }
  });
  list.addEventListener('click', async (e) => {
    const label = e.target.closest('.material-label-btn');
    const finish = e.target.closest('.stock-finish');
    const act = e.target.closest('[data-act]');
    try {
      if (label) await openMaterialLabel({ lotId: label.dataset.lotId });
      else if (finish) {
        const { openFinishLotDialog } = await import('./home-cards.js?v=797');
        await openFinishLotDialog(finish.dataset.lotId, { onDone: reload });
      } else if (act) {
        const id = act.closest('[data-material-id]').dataset.materialId;
        const row = rows.find((r) => String(r.material.id) === id);
        if (act.dataset.act === 'receive') await openReceiveModal({ material: row.material, unit: row.unit, rows }, reload);
        else if (act.dataset.act === 'fix') openFixQtyModal(row, reload);
        else if (act.dataset.act === 'kg') openConvertKgModal(row, reload);
        else if (act.dataset.act === 'loose') openLooseLotModal(row, reload);
        else if (act.dataset.act === 'min') openMinModal(row, reload);
        else if (act.dataset.act === 'log') {
          container.dataset.invMoveMaterial = id;
          container.dataset.invTab = 'movements';
          reload();
        } else {
          act.disabled = true;
          await addInventoryItemToShortages(Number(id));
          showToast('נוסף לרשימת החוסרים ✓');
          requestAutoBackupNow();
        }
      } else {
        const tr = e.target.closest('.stock-row');
        if (tr) toggleRow(tr);
      }
    } catch (err) {
      showToast(err.message || 'שגיאה');
    }
  });
}

async function renderMovementsTab(container) {
  const search = container.dataset.invMoveSearch || '';
  const materialId = container.dataset.invMoveMaterial || '';
  let moves = [];
  try {
    moves = await getInventoryMovements({
      rawMaterialId: materialId || null,
      search,
      limit: 250,
    });
  } catch (err) {
    return {
      html: `
        <div class="card" style="border:2px solid var(--danger)">
          <div class="card-title">שגיאה בטעינת יומן</div>
          <p>${escapeHtml(err.message || err)}</p>
        </div>`,
    };
  }

  const only = materialId ? (moves[0]?.materialName || 'חומר אחד') : '';
  return {
    html: `
      <div class="card stock-card">
        <form id="inv-move-filter" class="stock-bar">
          <input type="search" id="inv-move-search" value="${escapeAttr(search)}" placeholder="חומר, מנה, סיבה או עובד">
          <button type="submit" class="btn btn-secondary">חפש</button>
        </form>
        ${materialId ? `<div class="stock-chips"><button type="button" class="stock-chip active" id="inv-clear-mat-filter">${escapeHtml(only)} ✕</button></div>` : ''}
        ${moves.length ? `<table class="stock-table">
          <thead><tr><th>חומר</th><th>שינוי</th><th>מתי</th></tr></thead>
          <tbody>${moves.map(movementRow).join('')}</tbody></table>` : '<p class="form-hint stock-empty">אין תנועות להצגה.</p>'}
      </div>`,
  };
}

async function renderGapTab(container) {
  const weekStart = container.dataset.invGapWeek || weekStartISO(todayISO());
  const showAll = container.dataset.invGapShowAll === '1';
  let result;
  try {
    result = await computeWeeklyInventoryGaps(weekStart, { onlyShortage: !showAll });
  } catch (err) {
    return {
      html: `
        <div class="card" style="border:2px solid var(--danger)">
          <div class="card-title">שגיאה בחישוב פער</div>
          <p>${escapeHtml(err.message || err)}</p>
        </div>`,
      rows: [],
      weekStart,
      waText: '',
    };
  }

  const waText = formatWhatsAppGapOrderText({ weekStart, rows: result.allRows });
  const rows = result.rows;
  const sections = stockSections(rows, await loadStockGrouper(), { idOf: (r) => r.rawMaterialId, nameOf: (r) => r.name });

  return {
    weekStart,
    rows,
    waText,
    html: `
      <div class="card stock-card">
        <form id="inv-gap-filter" class="stock-bar">
          <label class="stock-bar-label" for="inv-gap-week">שבוע מ־</label>
          <input type="date" id="inv-gap-week" value="${escapeHtml(weekStart)}">
          <label class="stock-check"><input type="checkbox" id="inv-gap-show-all" ${showAll ? 'checked' : ''}> גם מה שמספיק</label>
        </form>
        ${result.allRows.length ? `<p class="form-hint">לפי «מנהל ← תוכנית שבועית», ${formatDate(result.from)} עד ${formatDate(result.weekEnd)}${result.from !== weekStart ? ' (מהיום, בלי מה שסומן כבוצע)' : ''}</p>` : ''}
        ${result.skipped.length ? `<p class="form-hint">⚠️ לא חושב, אין מתכון: ${escapeHtml(result.skipped.join(', '))}</p>` : ''}
        ${result.shortageCount ? `
        <div class="stock-actions">
          <button type="button" class="btn btn-primary btn-sm" id="inv-gap-add-all">הוסף ${result.shortageCount} לחוסרים</button>
          <button type="button" class="btn btn-secondary btn-sm" id="inv-gap-copy">העתק לוואטסאפ</button>
        </div>` : ''}
        ${rows.length ? `<table class="stock-table stock-table--gap">
          <thead><tr><th>חומר</th><th>צריך</th><th>יש</th><th>חסר</th></tr></thead>
          ${groupedBodiesHtml(sections, 4, gapRow)}</table>`
    : `<p class="form-hint stock-empty">${gapEmptyText(result)}</p>`}
      </div>
      <textarea id="inv-gap-wa-text" class="hidden" aria-hidden="true">${escapeHtml(waText)}</textarea>
    `,
  };
}

function gapEmptyText(result) {
  if (result.allRows.length) return 'המלאי מספיק לתוכנית.';
  if (result.skipped.length) return 'אין מה לחשב.';
  if (result.planItems && !result.plannedCount) return 'יש תוכנית לשבוע הזה, אבל בלי כמויות. רושמים כמות ב«מנהל ← תוכנית שבועית».';
  return 'אין תוכנית לימים שנשארו בשבוע הזה. מוסיפים מוצרים וכמויות ב«מנהל ← תוכנית שבועית».';
}

function gapRow(row) {
  const missing = row.gap > 0;
  const canAdd = missing && row.rawMaterialId && row.supplierId;
  const sub = [row.unit, row.products?.map((p) => p.name).join(', '), row.stockNote || (row.hasBalance ? '' : 'לא רשום במלאי'), missing && row.rawMaterialId && !row.supplierId ? 'אין ספק' : ''].filter(Boolean);
  return `
    <tr>
      <td><span class="stock-name">${escapeHtml(row.name)}</span><span class="stock-sub">${escapeHtml(sub.join(' · '))}</span></td>
      <td class="stock-num">${formatQty(row.needed)}</td>
      <td class="stock-num">${row.hasBalance ? formatQty(row.qtyOnHand) : '0'}</td>
      <td class="stock-num">${missing ? `<strong class="stock-out">${formatQty(row.gap)}</strong>` : '<span class="stock-in">✓</span>'}
        ${canAdd ? `<button type="button" class="btn btn-secondary btn-sm inventory-gap-to-shortage" data-material-id="${row.rawMaterialId}" data-order-qty="${row.orderQty}" aria-label="הוסף ${escapeAttr(row.name)} לחוסרים">＋</button>` : ''}</td>
    </tr>`;
}

function countRowHtml(row, lots, twice) {
  const m = row.material;
  const last = row.balance?.lastCountedAt;
  return `
    <div class="count-row" data-material-id="${m.id}" data-name="${escapeAttr(low(`${m.name} ${m.sku || ''}`))}">
      <div class="count-row-head">
        <div class="count-row-main">
          <span class="stock-name">${escapeHtml(m.name)}</span>
          <p class="stock-sub">${twice.has(low(m.name)) && row.supplierName ? `<bdi>${escapeHtml(row.supplierName)}</bdi> · ` : ''}רשום: ${formatQty(row.qtyOnHand, row.unit)}${last ? ` · נספר ${shortDate(last)}` : ''}</p>
        </div>
        <div class="count-input-wrap">
          <input type="number" class="count-qty" data-material-id="${m.id}" data-unit="${escapeAttr(row.unit)}" min="0" step="0.001" inputmode="decimal" placeholder="בפועל">
          <span class="form-hint">${escapeHtml(row.unit || '')}</span>
        </div>
      </div>
      ${lots.length ? `
      <div class="count-lots">
        ${lots.map((l) => `
          <label class="form-hint count-lot">
            <input type="checkbox" class="count-lot-close" data-material-id="${m.id}" value="${l.id}">
            <span>נגמר: <bdi>${escapeHtml(stockLotRef(l) || (l.invoiceNumber ? `חשבונית ${l.invoiceNumber}` : 'בלי מספר מנה'))}</bdi> · ${formatQty(l.qtyOnHand, l.unit)}${l.expiresAt ? ` · תוקף ${shortDate(l.expiresAt)}` : ''}</span>
          </label>`).join('')}
      </div>` : ''}
    </div>`;
}

async function renderCountTab(container) {
  const showAll = container.dataset.invCountAll === '1';
  const [rows, lots, grouper] = await Promise.all([getInventoryStockRows({}), listActiveLots(), loadStockGrouper()]);
  const lotsByMat = new Map();
  for (const l of lots) {
    const k = Number(l.rawMaterialId);
    if (!lotsByMat.has(k)) lotsByMat.set(k, []);
    lotsByMat.get(k).push(l);
  }
  // רק מינימום, בלי שנספר או נקלט — לא נכנס לרשימת הספירה
  const minOnly = (b) => !(Number(b.qtyOnHand) > 0) && !b.lastCountedAt && b.lastAdjustmentReason === MIN_ONLY_REASON;
  const counted = (r) => (!!r.balance && !minOnly(r.balance)) || lotsByMat.has(Number(r.material.id));
  const shown = showAll ? collapseStockSiblings(rows, grouper, counted) : rows.filter(counted);
  const twice = repeatedNames(shown);
  return {
    html: `
      <div class="card">
        <div class="stock-bar">
          <input type="search" id="count-search" placeholder="חיפוש חומר או מק״ט">
          <label class="stock-check"><input type="checkbox" id="count-show-all" ${showAll ? 'checked' : ''}> כל החומרים</label>
        </div>
        <p class="stock-sub">רושמים כמה יש בפועל. מתעדכן רק מה שמילאת. מנה שנגמרה — מסמנים «נגמר».</p>
        <div class="count-list">
          ${shown.length ? stockSections(shown, grouper).map((s) => `<section class="count-group">
            ${s.title ? `<h3 class="stock-group-head${s.group ? '' : ' is-none'}">${groupTitleHtml(s)}</h3>` : ''}
            ${s.items.map((r) => countRowHtml(r, lotsByMat.get(Number(r.material.id)) || [], twice)).join('')}</section>`).join('')
    : '<p class="form-hint">אין עדיין חומרים עם מלאי. סמן «כל החומרים» כדי לספור מאפס.</p>'}
        </div>
        <div class="count-save-bar">
          <button type="button" class="btn btn-primary" id="count-save" style="width:100%">שמור ספירה</button>
        </div>
      </div>`,
  };
}

/** חיפוש ברשימה מקובצת: קטגוריה בלי תוצאות נעלמת. מה שכבר הוקלד נשאר. */
function bindGroupedSearch(container) {
  container.querySelector('#count-search')?.addEventListener('input', (e) => {
    const q = String(e.target.value || '').trim().toLocaleLowerCase('he');
    container.querySelectorAll('.count-row').forEach((row) => {
      row.hidden = !!q && !String(row.dataset.name || '').includes(q);
    });
    container.querySelectorAll('.count-group').forEach((g) => { g.hidden = !g.querySelector('.count-row:not([hidden])'); });
  });
}

function bindCountTab(container) {
  bindGroupedSearch(container);
  container.querySelector('#count-show-all')?.addEventListener('change', (e) => {
    container.dataset.invCountAll = e.target.checked ? '1' : '0';
    renderInventory(container);
  });
  const done = new Set();
  container.querySelector('#count-save')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    if (btn.disabled) return;
    if (!canAdjustInventory(getCurrentUserRole())) {
      showToast(PERMISSION_DENIED_MESSAGE);
      return;
    }
    const entries = [];
    container.querySelectorAll('.count-row').forEach((row) => {
      const mid = Number(row.dataset.materialId);
      if (done.has(mid)) return;
      const input = row.querySelector('.count-qty');
      const raw = String(input?.value ?? '').trim();
      const closeLotIds = [...row.querySelectorAll('.count-lot-close:checked')].map((c) => Number(c.value));
      if (raw === '' && !closeLotIds.length) return;
      entries.push({ mid, raw, unit: input?.dataset.unit || '', closeLotIds, row });
    });
    if (!entries.length) {
      showToast('לא מילאת אף שורה');
      return;
    }
    btn.disabled = true;
    try {
      for (const en of entries) {
        if (en.raw === '') {
          // סומן «נגמר» בלי כמות — מה שנשאר ב-lot יורד מהמלאי
          const { finishStockLot } = await import('../inventory-db.js?v=797');
          for (const id of en.closeLotIds) await finishStockLot(id, { note: 'ספירת מלאי' });
        } else {
          await applyStockCount({
            rawMaterialId: en.mid, countedQty: en.raw, unit: en.unit, closeLotIds: en.closeLotIds,
          });
        }
        done.add(en.mid);
        en.row.classList.add('is-counted');
      }
      requestAutoBackupNow();
      showToast(`נשמרה ספירה ל-${entries.length} חומרים`);
      renderInventory(container);
    } catch (err) {
      btn.disabled = false;
      showToast(err.message || 'שמירת הספירה נכשלה');
    }
  });
}

export async function renderInventory(container) {
  const tab = container.dataset.invTab || sessionStorage.getItem('yitzurInventoryTab') || 'stock';
  container.dataset.invTab = tab;
  // «מינימום» הוא מסך בתוך «מלאי» — בכניסה הבאה חוזרים למלאי
  sessionStorage.setItem('yitzurInventoryTab', tab === 'min' ? 'stock' : tab);
  if (tab === 'min') container.dataset.invTab = 'stock';

  container.innerHTML = `<div class="card"><p class="form-hint">טוען מלאי...</p></div>`;

  let body = '';
  let stockRows = [];
  let stockGrouper = null;
  let gapRows = [];
  if (tab === 'movements') {
    const res = await renderMovementsTab(container);
    body = res.html;
  } else if (tab === 'count') {
    const res = await renderCountTab(container);
    body = res.html;
  } else if (tab === 'min') {
    body = (await renderMinimumsTab()).html;
  } else if (tab === 'gap') {
    const res = await renderGapTab(container);
    body = res.html;
    gapRows = res.rows || [];
  } else {
    const res = await renderStockTab();
    body = res.html;
    stockRows = res.rows || [];
    stockGrouper = res.grouper;
  }

  const titleEl = document.getElementById('page-subtitle');
  if (titleEl) titleEl.textContent = inventoryMeta().subtitle;

  container.innerHTML = `
    ${tabsHtml(tab === 'min' ? 'stock' : tab)}
    ${body}
  `;

  container.querySelectorAll('[data-inv-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      container.dataset.invTab = btn.dataset.invTab;
      sessionStorage.setItem('yitzurInventoryTab', btn.dataset.invTab);
      renderInventory(container);
    });
  });

  if (tab === 'count') bindCountTab(container);
  if (tab === 'min') bindMinimumsTab(container);
  if (tab === 'stock') bindStockTab(container, stockRows, stockGrouper);

  container.querySelector('#inv-move-filter')?.addEventListener('submit', (e) => {
    e.preventDefault();
    container.dataset.invMoveSearch = container.querySelector('#inv-move-search')?.value || '';
    renderInventory(container);
  });

  container.querySelector('#inv-clear-mat-filter')?.addEventListener('click', () => {
    delete container.dataset.invMoveMaterial;
    renderInventory(container);
  });

  container.querySelector('#inv-gap-filter')?.addEventListener('submit', (e) => e.preventDefault());
  container.querySelector('#inv-gap-filter')?.addEventListener('change', () => {
    const raw = container.querySelector('#inv-gap-week')?.value || todayISO();
    container.dataset.invGapWeek = weekStartISO(raw);
    container.dataset.invGapShowAll = container.querySelector('#inv-gap-show-all')?.checked ? '1' : '0';
    renderInventory(container);
  });

  container.querySelector('#inv-gap-copy')?.addEventListener('click', async () => {
    const text = container.querySelector('#inv-gap-wa-text')?.value || '';
    try {
      await navigator.clipboard.writeText(text);
      showToast('הועתק ללוח');
    } catch {
      showToast('לא ניתן להעתיק — העתק ידנית מהטקסט');
    }
  });

  container.querySelector('#inv-gap-add-all')?.addEventListener('click', async () => {
    const shortages = gapRows.filter((r) => r.gap > 0 && r.rawMaterialId && r.supplierId);
    if (!shortages.length) return showToast('אין פריטים להוספה');
    if (!confirm(`להוסיף ${shortages.length} פריטים לחוסרים?`)) return;
    let ok = 0;
    let skipped = 0;
    for (const row of shortages) {
      try {
        await addInventoryItemToShortages(row.rawMaterialId, row.orderQty);
        ok++;
      } catch {
        skipped++;
      }
    }
    requestAutoBackupNow();
    showToast(skipped ? `נוספו ${ok}, דולגו ${skipped} (כבר ברשימה / שגיאה)` : `נוספו ${ok} לחוסרים`);
  });

  container.querySelectorAll('.inventory-gap-to-shortage').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        await addInventoryItemToShortages(Number(btn.dataset.materialId), btn.dataset.orderQty);
        showToast('נוסף לחוסרים');
        requestAutoBackupNow();
      } catch (err) {
        showToast(err.message || 'שגיאה');
      }
    });
  });
}
