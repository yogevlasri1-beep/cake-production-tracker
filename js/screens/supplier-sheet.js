/**
 * טבלת ספקים בסגנון אקסל — למחשב, על כל המסך, להסתכלות בלבד.
 * לשונית לכל ספק (כמו גיליונות באקסל), שורה לכל מק״ט, מחיר לק״ג ותאריך שינוי מחיר.
 * בכל ספק — חלוקה לפי הקבוצות במחסן (קמחים, סוכרים, קרטון…), בסדר שנקבע ברשימת הקבוצות.
 * מתעדכנת לבד כשמשהו משתנה (גם מסנכרון ממכשיר אחר), ויש «הורד לאקסל».
 */
import { db } from '../db.js?v=742';
import {
  getSuppliers,
  getRawMaterials,
  getSupplierCategories,
  getMaterialSkuLines,
  computePricePerKg,
  isPackagingSupplierCategory,
  isCleaningSupplierCategory,
} from '../kitchen-db.js?v=742';
import { escapeHtml, formatMoney } from '../utils.js?v=742';
import { getMaterialGroups, orderMaterialGroups } from '../material-groups.js?v=742';

const ALL_TAB = 'all';
const NO_SUPPLIER = 'none';
const WATCH_TABLES = ['rawMaterials', 'suppliers', 'rawMaterialPriceHistory', 'supplierCategories', 'settings'];
const NO_GROUP_NAME = 'בלי קבוצה';

function isoDay(value) {
  const s = String(value || '');
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : '';
}

/** 2026-12-13 → 13.12.2026 */
export function formatSheetDate(iso) {
  const d = isoDay(iso);
  if (!d) return '';
  const [y, m, day] = d.split('-');
  return `${day}.${m}.${y}`;
}

/**
 * בונה את הלשוניות והשורות. פונקציה טהורה (לבדיקות).
 * @returns {{ tabs: Array<{ key: string, name: string, rows: object[] }>, updatedAt: string }}
 */
export function buildSupplierSheet({ materials = [], suppliers = [], categories = [], history = [], groups = [] } = {}) {
  const supById = new Map(suppliers.map((s) => [Number(s.id), s]));
  const catById = new Map(categories.map((c) => [Number(c.id), c]));
  const ordered = orderMaterialGroups(groups || []);
  const groupById = new Map(ordered.map((g, i) => [String(g.id), { ...g, order: i }]));
  // כל השורות של אותו חומר (אצל ספקים שונים) באותה קבוצה — שורה בלי groupId לוקחת מאחות באותו שם
  const nameKey = (n) => String(n || '').replace(/\s+/g, ' ').trim().toLocaleLowerCase('he');
  const groupByName = new Map();
  for (const m of materials) {
    if (m?.groupId && groupById.has(String(m.groupId)) && !groupByName.has(nameKey(m.name))) {
      groupByName.set(nameKey(m.name), String(m.groupId));
    }
  }
  const lastChange = new Map();
  for (const h of history) {
    const id = Number(h.rawMaterialId);
    const day = isoDay(h.effectiveDate);
    if (!id || !day) continue;
    if (!lastChange.has(id) || day > lastChange.get(id)) lastChange.set(id, day);
  }
  const bySupplier = new Map();
  for (const m of materials) {
    if (!m || m.active === false || !String(m.name || '').trim()) continue;
    const cat = catById.get(Number(m.supplierCategoryId)) || null;
    const perUnit = isPackagingSupplierCategory(cat) || isCleaningSupplierCategory(cat);
    const supKey = supById.has(Number(m.supplierId)) ? String(Number(m.supplierId)) : NO_SUPPLIER;
    const changed = lastChange.get(Number(m.id)) || isoDay(m.lastPurchaseAt) || isoDay(m.updatedAt) || '';
    const gid = m.groupId && groupById.has(String(m.groupId)) ? String(m.groupId) : groupByName.get(nameKey(m.name));
    const group = gid ? groupById.get(gid) : null;
    const lines = getMaterialSkuLines(m);
    for (const line of lines) {
      const price = Number(line.unitPrice) || 0;
      const pkg = Number(line.packageWeightGrams) || null;
      let perKg = null;
      if (!perUnit) perKg = computePricePerKg(price, pkg) ?? (price > 0 && !pkg ? price : null);
      const row = {
        materialId: m.id,
        sku: line.sku || '',
        name: m.name,
        category: cat?.name || '',
        group: group?.name || NO_GROUP_NAME,
        groupOrder: group ? group.order : 1e6,
        packageKg: !perUnit && pkg ? Math.round(pkg) / 1000 : null,
        packagePrice: price > 0 ? price : null,
        perKg,
        perUnit,
        unit: m.unit || '',
        changed: line.lastPurchaseAt && isoDay(line.lastPurchaseAt) > changed ? isoDay(line.lastPurchaseAt) : changed,
        extraSku: !line.primary,
      };
      if (!bySupplier.has(supKey)) bySupplier.set(supKey, []);
      bySupplier.get(supKey).push(row);
    }
  }
  const sortRows = (rows) => rows.sort((a, b) => a.name.localeCompare(b.name, 'he')
    || String(a.sku).localeCompare(String(b.sku), 'he', { numeric: true }));
  const tabs = [...bySupplier.entries()]
    .map(([key, rows]) => ({
      key,
      name: key === NO_SUPPLIER ? 'בלי ספק' : (supById.get(Number(key))?.name || 'ספק'),
      rows: sortRows(rows),
    }))
    .sort((a, b) => (a.key === NO_SUPPLIER) - (b.key === NO_SUPPLIER) || a.name.localeCompare(b.name, 'he'));
  const all = tabs.flatMap((tab, i) => tab.rows.map((row) => ({ ...row, supplier: tab.name, supplierOrder: i })));
  return { tabs: [{ key: ALL_TAB, name: 'הכל', rows: all }, ...tabs], updatedAt: new Date().toISOString() };
}

const COLUMNS = [
  { key: 'sku', label: 'מק״ט', cls: 'ss-sku' },
  { key: 'name', label: 'שם חומר גלם', cls: 'ss-name' },
  { key: 'supplier', label: 'ספק', cls: 'ss-sup', allOnly: true },
  { key: 'group', label: 'קבוצה', cls: 'ss-cat' },
  { key: 'packageKg', label: 'כמות באריזה (ק״ג)', cls: 'ss-num' },
  { key: 'packagePrice', label: 'מחיר לאריזה', cls: 'ss-num' },
  { key: 'perKg', label: 'מחיר לק״ג', cls: 'ss-num ss-strong' },
  { key: 'changed', label: 'תאריך שינוי מחיר', cls: 'ss-date' },
];

function columnsFor(tabKey) {
  return COLUMNS.filter((c) => !c.allOnly || tabKey === ALL_TAB);
}

function cellText(row, key) {
  const v = row[key];
  if (key === 'perKg') {
    if (row.perUnit) return row.packagePrice != null ? `${formatMoney(row.packagePrice)} ליח׳` : '—';
    return v != null ? formatMoney(v) : '—';
  }
  if (key === 'packagePrice') return v != null ? formatMoney(v) : '—';
  if (key === 'packageKg') return v != null ? String(v) : '—';
  if (key === 'changed') return formatSheetDate(v) || '—';
  return v == null || v === '' ? '—' : String(v);
}

function sortValue(row, key) {
  if (key === 'perKg') return row.perUnit ? row.packagePrice : row.perKg;
  return row[key];
}

export function filterSheetRows(rows, query) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return rows;
  return rows.filter((r) => [r.sku, r.name, r.group, r.category, r.supplier].some((v) => String(v || '').toLowerCase().includes(q)));
}

/**
 * שורות הטבלה עם כותרות: בלשונית «הכל» — ספק ואז קבוצות בתוכו; בלשונית ספק — קבוצות.
 * מיון לפי עמודה נעשה בתוך כל קבוצה (הכותרות נשארות). פונקציה טהורה (לבדיקות ולאקסל).
 * @returns {Array<{ type: 'supplier'|'group'|'row', name?: string, count?: number, row?: object }>}
 */
export function sheetSections(rows, { allTab = false, sort = null } = {}) {
  const out = [];
  const pushGroups = (list) => {
    const byGroup = new Map();
    for (const r of list) {
      const key = `${r.groupOrder}|${r.group}`;
      if (!byGroup.has(key)) byGroup.set(key, []);
      byGroup.get(key).push(r);
    }
    const keys = [...byGroup.keys()].sort((a, b) => Number(a.split('|')[0]) - Number(b.split('|')[0]));
    for (const key of keys) {
      const items = sortRows(byGroup.get(key), sort);
      out.push({ type: 'group', name: items[0].group, count: items.length });
      for (const row of items) out.push({ type: 'row', row });
    }
  };
  if (!allTab) {
    pushGroups(rows);
    return out;
  }
  const bySup = new Map();
  for (const r of rows) {
    const key = `${r.supplierOrder ?? 0}|${r.supplier || ''}`;
    if (!bySup.has(key)) bySup.set(key, []);
    bySup.get(key).push(r);
  }
  const keys = [...bySup.keys()].sort((a, b) => Number(a.split('|')[0]) - Number(b.split('|')[0]));
  for (const key of keys) {
    const list = bySup.get(key);
    out.push({ type: 'supplier', name: list[0].supplier, count: list.length });
    pushGroups(list);
  }
  return out;
}

function sortRows(rows, sort) {
  if (!sort?.key) return rows;
  const dir = sort.dir === 'desc' ? -1 : 1;
  return [...rows].sort((a, b) => {
    const va = sortValue(a, sort.key);
    const vb = sortValue(b, sort.key);
    const ea = va == null || va === '';
    const eb = vb == null || vb === '';
    if (ea || eb) return ea - eb;
    if (typeof va === 'number' && typeof vb === 'number') return (va - vb) * dir;
    return String(va).localeCompare(String(vb), 'he', { numeric: true }) * dir;
  });
}

const state = { el: null, sheet: null, tab: ALL_TAB, query: '', sort: null, hooks: [], timer: null, onKey: null };

function tableHTML(tab) {
  const cols = columnsFor(tab.key);
  const rows = filterSheetRows(tab.rows, state.query);
  const span = cols.length + 1;
  const head = cols.map((c) => {
    const active = state.sort?.key === c.key;
    const arrow = active ? (state.sort.dir === 'desc' ? ' ▼' : ' ▲') : '';
    return `<th scope="col" class="${c.cls}${active ? ' is-sorted' : ''}" data-sort="${c.key}">${c.label}${arrow}</th>`;
  }).join('');
  let n = 0;
  const body = rows.length
    ? sheetSections(rows, { allTab: tab.key === ALL_TAB, sort: state.sort }).map((item) => {
      if (item.type === 'supplier') {
        return `<tr class="ss-supplier-row"><td colspan="${span}">${escapeHtml(item.name)} <span class="ss-head-count">${item.count}</span></td></tr>`;
      }
      if (item.type === 'group') {
        return `<tr class="ss-group-row"><td colspan="${span}">${escapeHtml(item.name)} <span class="ss-head-count">· ${item.count}</span></td></tr>`;
      }
      const { row } = item;
      n += 1;
      return `<tr${row.extraSku ? ' class="ss-extra-sku"' : ''}>
        <td class="ss-rownum">${n}</td>
        ${cols.map((c) => `<td class="${c.cls}">${escapeHtml(cellText(row, c.key))}</td>`).join('')}
      </tr>`;
    }).join('')
    : `<tr><td class="ss-empty" colspan="${cols.length + 1}">${state.query ? 'אין תוצאות לחיפוש' : 'אין חומרי גלם בלשונית הזו'}</td></tr>`;
  return `
    <table class="ss-table">
      <thead><tr><th class="ss-rownum" scope="col"></th>${head}</tr></thead>
      <tbody>${body}</tbody>
    </table>`;
}

function render() {
  const { el, sheet } = state;
  if (!el || !sheet) return;
  const tab = sheet.tabs.find((t) => t.key === state.tab) || sheet.tabs[0];
  state.tab = tab.key;
  const scroller = el.querySelector('.ss-grid');
  const scrollTop = scroller?.scrollTop || 0;
  const shown = filterSheetRows(tab.rows, state.query).length;
  el.querySelector('.ss-grid').innerHTML = tableHTML(tab);
  el.querySelector('.ss-grid').scrollTop = scrollTop;
  el.querySelector('.ss-count').textContent = `${shown} שורות`;
  el.querySelector('.ss-updated').textContent = `עודכן ${new Date(sheet.updatedAt).toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`;
  el.querySelector('.ss-tabs').innerHTML = sheet.tabs.map((t) => `
    <button type="button" class="ss-tab${t.key === tab.key ? ' is-active' : ''}" data-tab="${escapeHtml(t.key)}" title="${escapeHtml(t.name)}">
      ${escapeHtml(t.name)} <span class="ss-tab-count">${t.rows.length}</span>
    </button>`).join('');
  el.querySelector('.ss-tabs .is-active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

async function loadSheet() {
  const [materials, suppliers, categories, history, groups] = await Promise.all([
    getRawMaterials(),
    getSuppliers(),
    getSupplierCategories(),
    db.rawMaterialPriceHistory ? db.rawMaterialPriceHistory.toArray() : [],
    getMaterialGroups().catch(() => null),
  ]);
  state.sheet = buildSupplierSheet({ materials, suppliers, categories, history, groups: groups || [] });
  render();
}

function scheduleReload() {
  clearTimeout(state.timer);
  // אחרי שהשינוי נשמר (ה-hook רץ לפני סיום הכתיבה)
  state.timer = setTimeout(() => { if (state.el) loadSheet().catch(() => {}); }, 500);
}

function watchChanges() {
  for (const name of WATCH_TABLES) {
    const table = db[name];
    if (!table?.hook) continue;
    for (const kind of ['creating', 'updating', 'deleting']) {
      // הגדרות: רק רשימת הקבוצות (שאר ההגדרות משתנות כל הזמן מהסנכרון)
      const fn = name === 'settings'
        ? function onSettingChange(a, b, c) {
          const key = kind === 'updating' ? b : a;
          const obj = kind === 'updating' ? c : b;
          if (String(key ?? obj?.key ?? '') === 'materialGroups') scheduleReload();
        }
        : function onChange() { scheduleReload(); };
      table.hook(kind, fn);
      state.hooks.push(() => table.hook(kind).unsubscribe(fn));
    }
  }
  window.addEventListener('focus', scheduleReload);
  state.hooks.push(() => window.removeEventListener('focus', scheduleReload));
}

function safeSheetName(name, used) {
  let base = String(name || 'ספק').replace(/[[\]:*?/\\]/g, ' ').trim().slice(0, 31) || 'ספק';
  let out = base;
  let n = 2;
  while (used.has(out)) { out = `${base.slice(0, 27)} (${n})`; n += 1; }
  used.add(out);
  return out;
}

async function exportExcel() {
  const { loadXLSX } = await import('../xlsx-loader.js?v=742');
  const { downloadBlob, toastAfterDownload } = await import('../download.js?v=742');
  const XLSX = await loadXLSX();
  const wb = XLSX.utils.book_new();
  const used = new Set();
  for (const tab of state.sheet.tabs) {
    const cols = columnsFor(tab.key);
    const aoa = [cols.map((c) => c.label)];
    const nameCol = Math.max(0, cols.findIndex((c) => c.key === 'name'));
    for (const item of sheetSections(tab.rows, { allTab: tab.key === ALL_TAB })) {
      if (item.type !== 'row') {
        // שורת כותרת: ספק (בלשונית «הכל») או קבוצה
        const line = cols.map(() => '');
        line[nameCol] = item.type === 'supplier' ? `■ ${item.name} (${item.count})` : `— ${item.name} (${item.count}) —`;
        aoa.push(line);
        continue;
      }
      const { row } = item;
      aoa.push(cols.map((c) => {
        if (c.key === 'perKg') return row.perUnit ? (row.packagePrice ?? '') : (row.perKg ?? '');
        if (c.key === 'changed') return formatSheetDate(row.changed);
        const v = row[c.key];
        return v == null ? '' : v;
      }));
    }
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws['!cols'] = cols.map((c) => ({ wch: c.key === 'name' ? 34 : (c.key === 'supplier' || c.key === 'group' ? 20 : 14) }));
    ws['!views'] = [{ rightToLeft: true, state: 'frozen', ySplit: 1 }];
    if (aoa.length > 1) ws['!autofilter'] = { ref: `A1:${XLSX.utils.encode_cell({ r: aoa.length - 1, c: cols.length - 1 })}` };
    XLSX.utils.book_append_sheet(wb, ws, safeSheetName(tab.name, used));
  }
  const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  const blob = new Blob([out], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const d = new Date();
  const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const method = await downloadBlob(blob, `ספקים-ומחירים-${stamp}.xlsx`, { shareText: 'ספקים ומחירים' });
  return toastAfterDownload(method, `הקובץ מוכן · ${state.sheet.tabs.length - 1} ספקים`);
}

export function closeSupplierSheet() {
  if (!state.el) return;
  state.hooks.forEach((off) => { try { off(); } catch { /* ignore */ } });
  state.hooks = [];
  clearTimeout(state.timer);
  document.removeEventListener('keydown', state.onKey);
  state.el.remove();
  state.el = null;
  document.documentElement.classList.remove('ss-open');
  const params = new URLSearchParams(location.search);
  if (params.get('sheet') === 'suppliers') {
    params.delete('sheet');
    const rest = params.toString();
    history.replaceState(null, '', `${location.pathname}${rest ? `?${rest}` : ''}${location.hash}`);
  }
}

export async function openSupplierSheet() {
  if (state.el) return;
  const el = document.createElement('div');
  el.className = 'supplier-sheet';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-label', 'טבלת ספקים');
  el.innerHTML = `
    <div class="ss-toolbar">
      <div class="ss-title">📊 טבלת ספקים ומחירים <span class="ss-live" title="מתעדכן לבד">● חי</span></div>
      <input type="search" class="ss-search" placeholder="🔍 חיפוש לפי מק״ט, שם או קבוצה…" autocomplete="off">
      <span class="ss-count"></span>
      <span class="ss-updated"></span>
      <button type="button" class="btn btn-secondary ss-link" title="להעתיק קישור קבוע לטבלה — לשמור במועדפים במחשב של המשרד">🔗 קישור קבוע</button>
      <button type="button" class="btn btn-secondary ss-export">⬇️ הורד לאקסל</button>
      <button type="button" class="btn btn-primary ss-close">✕ סגור</button>
    </div>
    <div class="ss-grid"><p class="ss-loading">טוען…</p></div>
    <div class="ss-tabs" role="tablist"></div>`;
  document.body.appendChild(el);
  document.documentElement.classList.add('ss-open');
  state.el = el;
  state.query = '';
  state.sort = null;

  const params = new URLSearchParams(location.search);
  if (params.get('sheet') !== 'suppliers') {
    params.set('sheet', 'suppliers');
    history.replaceState(null, '', `${location.pathname}?${params.toString()}${location.hash}`);
  }

  el.querySelector('.ss-close').addEventListener('click', closeSupplierSheet);
  el.querySelector('.ss-search').addEventListener('input', (e) => { state.query = e.target.value; render(); });
  el.querySelector('.ss-tabs').addEventListener('click', (e) => {
    const btn = e.target.closest('.ss-tab');
    if (!btn) return;
    state.tab = btn.dataset.tab;
    render();
    el.querySelector('.ss-grid').scrollTop = 0;
  });
  el.querySelector('.ss-grid').addEventListener('click', (e) => {
    const th = e.target.closest('th[data-sort]');
    if (!th) return;
    const key = th.dataset.sort;
    state.sort = state.sort?.key === key
      ? (state.sort.dir === 'asc' ? { key, dir: 'desc' } : null)
      : { key, dir: 'asc' };
    render();
  });
  el.querySelector('.ss-export').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    try { await exportExcel(); } catch (err) {
      const { showToast } = await import('../utils.js?v=742');
      showToast?.(err.message || 'שגיאה בהורדה');
    } finally { btn.disabled = false; }
  });
  el.querySelector('.ss-link').addEventListener('click', async () => {
    const url = `${location.origin}${location.pathname}?sheet=suppliers`;
    const { showToast } = await import('../utils.js?v=742');
    try {
      await navigator.clipboard.writeText(url);
      showToast?.('הקישור הועתק — הדבק אותו במועדפים בדפדפן של המשרד');
    } catch {
      prompt('העתק את הקישור:', url);
    }
  });
  state.onKey = (e) => { if (e.key === 'Escape' && !document.querySelector('.modal-overlay:not(.hidden)')) closeSupplierSheet(); };
  document.addEventListener('keydown', state.onKey);
  watchChanges();
  await loadSheet();
  el.querySelector('.ss-search').focus();
}
