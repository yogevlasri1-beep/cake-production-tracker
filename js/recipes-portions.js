import { compareProductsByCatalog } from './catalog-order.js?v=781';
import {
  getPortionPresetsCatalog, updatePortionPresetLink, setPortionPresetCatalogOrder,
  PORTION_LINK_PRODUCT, PORTION_LINK_CATEGORY, PORTION_LINK_GROUP,
} from './db.js?v=781';
import {
  formatRecipeQuantity, syncAllRecipePortionPresets, getRecipesCatalogLayout,
} from './kitchen-db.js?v=781';
import { escapeHtml, showToast } from './utils.js?v=781';
import { openModal, closeModal } from './modal.js?v=781';

function wirePortionIngredientsButtons(root, { onSaved } = {}) {
  import('./portion-ingredients.js?v=781').then(({ bindPortionIngredientsButtons }) => {
    bindPortionIngredientsButtons(root, { onSaved });
  }).catch((err) => {
    console.warn('portion-ingredients load failed', err);
  });
}

const PORTION_SOURCE_KEY = 'yitzurPortionSource';
const PORTION_SEARCH_KEY = 'yitzurPortionSearch';

function portionPresetLabel(p) {
  const extra = p.extra ? ` · ${p.extra}` : '';
  return `${p.name} (${p.weight} ק"ג${extra})`;
}

function collectProductLabelsFromCatalog(productCatalog) {
  const map = new Map();
  for (const group of productCatalog.groups || []) {
    for (const cat of group.categories || []) {
      for (const p of (cat.products || []).filter((prod) => prod.active !== false)) {
        map.set(Number(p.id), {
          name: p.name,
          path: `${group.name} › ${cat.name}`,
        });
      }
    }
  }
  for (const cat of productCatalog.ungrouped || []) {
    for (const p of (cat.products || []).filter((prod) => prod.active !== false)) {
      map.set(Number(p.id), {
        name: p.name,
        path: cat.name,
      });
    }
  }
  return map;
}

function buildSelectedProductsSummaryHTML(productCatalog, selectedIds = []) {
  const labels = collectProductLabelsFromCatalog(productCatalog);
  const ids = [...new Set((selectedIds || []).map(Number).filter(Boolean))];
  if (!ids.length) {
    return '<p class="form-hint portion-linked-products-empty">אין מוצרים משויכים</p>';
  }
  ids.sort((a, b) => compareProductsByCatalog(a, b, { id: (x) => x, name: (x) => labels.get(x)?.name || String(x) }));
  return `
    <ul class="portion-linked-products-list">
      ${ids.map((id) => {
    const info = labels.get(id);
    const name = info?.name || `#${id}`;
    const path = info?.path || '';
    return `
        <li class="portion-linked-products-item">
          <span class="portion-linked-products-name">${escapeHtml(name)}</span>
          ${path ? `<span class="portion-linked-products-path">${escapeHtml(path)}</span>` : ''}
        </li>`;
  }).join('')}
    </ul>`;
}

function buildGroupCheckboxesHTML(productCatalog, selectedIds = []) {
  const selected = new Set(selectedIds.map(Number));
  const groups = productCatalog.groups || [];
  if (!groups.length) return '<p class="form-hint">אין קטגוריות כלליות</p>';
  return `<div class="portion-link-checklist">${groups.map((group) => `
    <label class="checkbox-label portion-link-pick">
      <input type="checkbox" class="portion-link-cb" data-link-type="${PORTION_LINK_GROUP}" value="${group.id}"${selected.has(group.id) ? ' checked' : ''}>
      <span>${escapeHtml(group.name)}</span>
    </label>`).join('')}</div>`;
}

function buildCategoryCheckboxesHTML(productCatalog, selectedIds = []) {
  const selected = new Set(selectedIds.map(Number));
  const parts = [];
  for (const group of productCatalog.groups || []) {
    for (const cat of group.categories || []) {
      parts.push(`
        <label class="checkbox-label portion-link-pick">
          <input type="checkbox" class="portion-link-cb" data-link-type="${PORTION_LINK_CATEGORY}" value="${cat.id}"${selected.has(cat.id) ? ' checked' : ''}>
          <span>${escapeHtml(`${group.name} › ${cat.name}`)}</span>
        </label>`);
    }
  }
  for (const cat of productCatalog.ungrouped || []) {
    parts.push(`
      <label class="checkbox-label portion-link-pick">
        <input type="checkbox" class="portion-link-cb" data-link-type="${PORTION_LINK_CATEGORY}" value="${cat.id}"${selected.has(cat.id) ? ' checked' : ''}>
        <span>${escapeHtml(cat.name)}</span>
      </label>`);
  }
  return parts.length
    ? `<div class="portion-link-checklist">${parts.join('')}</div>`
    : '<p class="form-hint">אין קטגוריות</p>';
}

function buildProductCheckboxesHTML(productCatalog, selectedIds = []) {
  const selected = new Set(selectedIds.map(Number));
  const parts = [];
  for (const group of productCatalog.groups || []) {
    for (const cat of group.categories || []) {
      for (const p of (cat.products || []).filter((prod) => prod.active !== false)) {
        parts.push(`
          <label class="checkbox-label portion-link-pick portion-link-pick--product">
            <input type="checkbox" class="portion-link-cb" data-link-type="${PORTION_LINK_PRODUCT}" value="${p.id}"${selected.has(p.id) ? ' checked' : ''}>
            <span class="portion-link-pick-text">
              <span class="portion-link-pick-name">${escapeHtml(p.name)}</span>
              <span class="portion-link-pick-path">${escapeHtml(`${group.name} › ${cat.name}`)}</span>
            </span>
          </label>`);
      }
    }
  }
  for (const cat of productCatalog.ungrouped || []) {
    for (const p of (cat.products || []).filter((prod) => prod.active !== false)) {
      parts.push(`
        <label class="checkbox-label portion-link-pick portion-link-pick--product">
          <input type="checkbox" class="portion-link-cb" data-link-type="${PORTION_LINK_PRODUCT}" value="${p.id}"${selected.has(p.id) ? ' checked' : ''}>
          <span class="portion-link-pick-text">
            <span class="portion-link-pick-name">${escapeHtml(p.name)}</span>
            <span class="portion-link-pick-path">${escapeHtml(cat.name)}</span>
          </span>
        </label>`);
    }
  }
  return parts.length
    ? `<div class="portion-link-checklist portion-link-checklist--products">${parts.join('')}</div>`
    : '<p class="form-hint">אין מוצרים</p>';
}

function buildCustomLinkPickHTML(productCatalog, portion) {
  const selectedProductIds = portion.linkProductIds || [];
  return `
    <div class="portion-link-toolbar">
      <button type="button" class="btn btn-secondary btn-sm" id="portion-clear-link-selection">נקה בחירות</button>
    </div>
    <div class="portion-link-section">
      <div class="portion-link-section-title">קטגוריות כלליות</div>
      ${buildGroupCheckboxesHTML(productCatalog, portion.linkGroupIds)}
    </div>
    <div class="portion-link-section">
      <div class="portion-link-section-title">קטגוריות</div>
      ${buildCategoryCheckboxesHTML(productCatalog, portion.linkCategoryIds)}
    </div>
    <div class="portion-link-section">
      <div class="portion-link-section-title">מוצרים משויכים</div>
      <div id="portion-linked-products-summary" class="portion-linked-products-summary">
        ${buildSelectedProductsSummaryHTML(productCatalog, selectedProductIds)}
      </div>
      <div class="portion-link-section-title" style="margin-top:10px">בחירת מוצרים</div>
      ${buildProductCheckboxesHTML(productCatalog, selectedProductIds)}
    </div>`;
}

function readSelectedPortionLinks() {
  const productIds = [];
  const categoryIds = [];
  const groupIds = [];
  document.querySelectorAll('.portion-link-cb:checked').forEach((el) => {
    const id = Number(el.value);
    if (!id) return;
    if (el.dataset.linkType === PORTION_LINK_PRODUCT) productIds.push(id);
    else if (el.dataset.linkType === PORTION_LINK_CATEGORY) categoryIds.push(id);
    else if (el.dataset.linkType === PORTION_LINK_GROUP) groupIds.push(id);
  });
  return { productIds, categoryIds, groupIds };
}

function refreshPortionLinkedProductsSummary(productCatalog) {
  const host = document.getElementById('portion-linked-products-summary');
  if (!host) return;
  const { productIds } = readSelectedPortionLinks();
  host.innerHTML = buildSelectedProductsSummaryHTML(productCatalog, productIds);
}

function bindPortionLinkPickInteractions(productCatalog) {
  document.getElementById('portion-clear-link-selection')?.addEventListener('click', () => {
    document.querySelectorAll('.portion-link-cb').forEach((el) => {
      el.checked = false;
    });
    refreshPortionLinkedProductsSummary(productCatalog);
    showToast('הבחירות נוקו');
  });
  document.querySelectorAll('.portion-link-cb').forEach((el) => {
    el.addEventListener('change', () => refreshPortionLinkedProductsSummary(productCatalog));
  });
}

function openPortionLinkForm({ portion, productCatalog, onSaved }) {
  const hasCustom = !!portion.hasCustomLinks;
  const getLinkMode = () => document.querySelector('input[name="portion-link-mode"]:checked')?.value || 'default';

  openModal({
    title: 'שיוך מנה',
    bodyHTML: `
      <p class="form-hint" style="margin-top:0">${escapeHtml(portionPresetLabel(portion))}</p>
      <div class="form-group">
        <label>סוג שיוך</label>
        <div class="machine-measure-row">
          <label class="checkbox-label">
            <input type="radio" name="portion-link-mode" value="default" ${!hasCustom ? 'checked' : ''}>
            ברירת מחדל
          </label>
          <label class="checkbox-label">
            <input type="radio" name="portion-link-mode" value="custom" ${hasCustom ? 'checked' : ''}>
            שיוך מותאם
          </label>
        </div>
      </div>
      <div id="portion-link-pick"></div>
      <p class="form-hint" id="portion-link-hint"></p>`,
    footerHTML: `
      <button class="btn btn-secondary modal-cancel">ביטול</button>
      <button class="btn btn-primary" id="save-portion-link-form">שמור</button>`,
  });

  const updateHint = () => {
    const hint = document.getElementById('portion-link-hint');
    if (!hint) return;
    hint.textContent = getLinkMode() === 'custom'
      ? 'ניתן לבחור כמה קטגוריות וכמה מוצרים — המנה תופיע אם המוצר מתאים לאחד מהיעדים'
      : '';
  };

  const syncPick = () => {
    const mode = getLinkMode();
    const pick = document.getElementById('portion-link-pick');
    if (!pick) return;
    pick.innerHTML = mode === 'custom'
      ? buildCustomLinkPickHTML(productCatalog, portion)
      : `<p class="form-hint">${portion.sourceRecipeId
        ? 'המנה תוצג לפי שיוך המתכון למוצרים (במסך עריכת מתכון)'
        : `המנה תוצג לכל המוצרים בקבוצת התזרים «${escapeHtml(portion.homeGroupName || '')}»`}</p>`;
    if (mode === 'custom') bindPortionLinkPickInteractions(productCatalog);
    updateHint();
  };

  document.querySelectorAll('input[name="portion-link-mode"]').forEach((el) => {
    el.addEventListener('change', syncPick);
  });
  syncPick();

  document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);
  document.getElementById('save-portion-link-form')?.addEventListener('click', async () => {
    const mode = getLinkMode();
    try {
      if (mode === 'default') {
        await updatePortionPresetLink(portion.id, { useDefault: true });
      } else {
        const { productIds, categoryIds, groupIds } = readSelectedPortionLinks();
        await updatePortionPresetLink(portion.id, { productIds, categoryIds, groupIds });
      }
      closeModal();
      showToast('נשמר ✓');
      onSaved?.();
    } catch (err) {
      showToast(err.message || 'שגיאה');
    }
  });
}

/** מנה אחת לכל מתכון (אם יש כמה מפות לקבוצות — לוקחים את הראשונה בסדר) */
function indexPortionsByRecipeId(portions) {
  const map = new Map();
  const sorted = portions.slice().sort((a, b) =>
    (a.catalogSortOrder ?? a.sortOrder ?? 0) - (b.catalogSortOrder ?? b.sortOrder ?? 0)
    || a.id - b.id);
  for (const p of sorted) {
    const rid = Number(p.sourceRecipeId);
    if (!rid || map.has(rid)) continue;
    map.set(rid, p);
  }
  return map;
}

/**
 * שארית של מתכון שנמחק: מנה בלי מתכון ובלי משקל אמיתי.
 * רק לא מציגים אותה — הרשומה עצמה לא נמחקת.
 */
export function isLeftoverPortion(p) {
  if (p.sourceRecipeId) return !p.recipeName;
  return p.sourceKind === 'manual' && Number(p.weight) <= 0.001 && /ללא משקל/.test(p.extra || '');
}

function portionWeightText(p) {
  const kg = Number(p.weight);
  return kg > 0.001 ? `${formatRecipeQuantity(Math.round(kg * 10) / 10 || kg)} ק״ג` : '—';
}

function portionSubText(p, additionCount) {
  if (p.sourceKind === 'recipe') return additionCount ? (additionCount === 1 ? 'כולל תוספת' : `כולל ${additionCount} תוספות`) : '';
  return [p.sourceKind === 'material' ? 'חומר גלם' : p.homeGroupName, p.extra].filter(Boolean).join(' · ');
}

/** סדר המנות ממתכונים — כמו בעמדת המתכונים. מתכון בלי קטגוריה פעילה בסוף */
function recipePortionGroups(layout, portionByRecipeId) {
  const used = new Set();
  const groups = (layout.groups || []).flatMap((g) => g.categories || []).map((cat) => ({
    name: cat.name,
    rows: (cat.recipes || []).filter((r) => portionByRecipeId.has(Number(r.id))).map((r) => {
      used.add(Number(r.id));
      return { p: portionByRecipeId.get(Number(r.id)), additions: (r.subRecipes || []).length };
    }),
  }));
  const rest = [...portionByRecipeId].filter(([id]) => !used.has(id)).map(([, p]) => ({ p, additions: 0 }));
  return [...groups, { name: 'ללא קטגוריה', rows: rest }].filter((g) => g.rows.length);
}

export function portionTableHTML(groups, { openId = null, canOrder = false } = {}) {
  const total = groups.reduce((n, g) => n + g.rows.length, 0);
  let i = -1;
  return `
    <table class="stock-table edit-table portion-table">
      <thead><tr><th>מנה</th><th class="portion-col-kg">משקל</th><th class="portion-col-open"></th></tr></thead>
      <tbody>${groups.map((g) => `
        ${groups.length > 1 ? `<tr class="recipe-cat-row"><td colspan="3">${escapeHtml(g.name)}</td></tr>` : ''}
        ${g.rows.map(({ p, additions }) => {
    i += 1;
    const open = p.id === openId;
    const sub = portionSubText(p, additions);
    return `
        <tr class="stock-row${open ? ' is-open' : ''}" data-portion-id="${p.id}">
          <td><button type="button" class="edit-open" aria-expanded="${open}"><span class="stock-name">${escapeHtml(p.name || portionPresetLabel(p))}</span>${sub ? `<span class="stock-sub">${escapeHtml(sub)}</span>` : ''}</button></td>
          <td class="stock-num">${portionWeightText(p)}</td>
          <td class="portion-col-open" aria-hidden="true">${open ? '▾' : '◂'}</td>
        </tr>
        ${open ? `
        <tr class="stock-detail"><td colspan="3">
          <span class="stock-sub">${p.hasCustomLinks ? 'שיוך מותאם' : 'שיוך רגיל'}</span>
          <strong>${escapeHtml(p.linkLabel)}</strong>
          <div class="stock-actions">
            <button type="button" class="btn btn-secondary portion-edit-link" data-id="${p.id}">🔗 שינוי שיוך</button>
            ${p.sourceKind === 'recipe' ? `<button type="button" class="btn btn-secondary portion-ingredients-btn" data-id="${p.id}">📋 רכיבים</button>` : ''}
            ${canOrder ? `
            <button type="button" class="btn btn-secondary portion-move" data-dir="-1" aria-label="העלאה ברשימה"${i === 0 ? ' disabled' : ''}>↑</button>
            <button type="button" class="btn btn-secondary portion-move" data-dir="1" aria-label="הורדה ברשימה"${i === total - 1 ? ' disabled' : ''}>↓</button>` : ''}
          </div>
        </td></tr>` : ''}`;
  }).join('')}`).join('')}</tbody>
    </table>`;
}

export async function renderRecipesPortions(container, { productCatalog, openId = null, keepScroll = false }) {
  try {
    await syncAllRecipePortionPresets();
  } catch (err) {
    console.warn('syncAllRecipePortionPresets failed', err);
  }

  const [catalog, layout] = await Promise.all([getPortionPresetsCatalog(), getRecipesCatalogLayout()]);
  const portions = catalog.filter((p) => !isLeftoverPortion(p) && !p.isSubRecipe);
  const portionByRecipeId = indexPortionsByRecipeId(portions.filter((p) => p.sourceKind === 'recipe'));
  const flowPortions = portions.filter((p) => p.sourceKind !== 'recipe');
  const recipeGroups = recipePortionGroups(layout, portionByRecipeId);
  let source = sessionStorage.getItem(PORTION_SOURCE_KEY) === 'flow' ? 'flow' : 'recipe';
  let open = openId;
  const top = keepScroll ? container.scrollTop : 0;

  container.innerHTML = `
    <div class="card stock-card">
      <div class="stock-bar"><input type="search" id="portion-search" placeholder="חיפוש מנה" value="${escapeHtml(sessionStorage.getItem(PORTION_SEARCH_KEY) || '')}" autocomplete="off"></div>
      <div class="stock-chips" id="portion-sources"></div>
      <div id="portion-table-host"></div>
    </div>`;
  const host = container.querySelector('#portion-table-host');
  const chips = container.querySelector('#portion-sources');
  const search = container.querySelector('#portion-search');
  const rerender = () => renderRecipesPortions(container, { productCatalog, openId: open, keepScroll: true });

  const draw = () => {
    const q = search.value.trim().toLowerCase();
    const all = { recipe: recipeGroups, flow: flowPortions.length ? [{ name: '', rows: flowPortions.map((p) => ({ p, additions: 0 })) }] : [] };
    // חיפוש עובר גם על המנות ממתכונים וגם על המנות מתזרים
    const groups = q
      ? [...all.recipe, ...all.flow.map((g) => ({ ...g, name: 'מתזרים' }))]
        .map((g) => ({ ...g, rows: g.rows.filter(({ p }) => portionPresetLabel(p).toLowerCase().includes(q)) })).filter((g) => g.rows.length)
      : all[source];
    chips.innerHTML = [['recipe', 'ממתכונים', portionByRecipeId.size], ['flow', 'מתזרים', flowPortions.length]]
      .map(([id, label, n]) => `<button type="button" class="stock-chip${!q && id === source ? ' active' : ''}" data-source="${id}">${label} ${n}</button>`).join('');
    host.innerHTML = groups.length
      ? portionTableHTML(groups, { openId: open, canOrder: !q && source === 'flow' })
      : `<p class="stock-empty">${q ? 'לא נמצאו מנות לחיפוש הזה' : 'אין מנות'}</p>`;
    wirePortionIngredientsButtons(host, { onSaved: rerender });
  };

  search.addEventListener('input', () => {
    sessionStorage.setItem(PORTION_SEARCH_KEY, search.value);
    draw();
  });
  chips.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-source]');
    if (!btn) return;
    source = btn.dataset.source;
    sessionStorage.setItem(PORTION_SOURCE_KEY, source);
    search.value = '';
    sessionStorage.removeItem(PORTION_SEARCH_KEY);
    open = null;
    draw();
  });
  host.addEventListener('click', async (e) => {
    const link = e.target.closest('.portion-edit-link');
    if (link) {
      const portion = portions.find((p) => p.id === Number(link.dataset.id));
      if (portion) openPortionLinkForm({ portion, productCatalog, onSaved: rerender });
      return;
    }
    const move = e.target.closest('.portion-move');
    if (move) {
      const ids = flowPortions.map((p) => p.id);
      const from = ids.indexOf(open);
      const to = from + Number(move.dataset.dir);
      if (from < 0 || to < 0 || to >= ids.length) return;
      [ids[from], ids[to]] = [ids[to], ids[from]];
      host.querySelectorAll('.portion-move').forEach((b) => { b.disabled = true; });
      try {
        await setPortionPresetCatalogOrder([...[...portionByRecipeId.values()].map((p) => p.id), ...ids]);
        showToast('סדר עודכן ✓');
        rerender();
      } catch (err) {
        showToast(err.message || 'שגיאה');
      }
      return;
    }
    const row = e.target.closest('.stock-row');
    if (!row) return;
    const id = Number(row.dataset.portionId);
    open = open === id ? null : id;
    draw();
  });
  draw();
  container.scrollTop = top;
}
