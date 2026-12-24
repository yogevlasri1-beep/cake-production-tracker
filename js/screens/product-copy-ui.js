/** ⧉ העתקה ממוצר דומה, בתוך «הזנת דאטה»: מאיזה מוצר, מה להעתיק, ולאילו מוצרים. */
import { COPY_FIELDS, copyPlan, copyToProducts, loadCopyProducts } from '../product-copy.js?v=792';
import { escapeAttr, escapeHtml, showToast } from '../utils.js?v=792';

export async function openProductCopy(container, { onExit }) {
  let products = await loadCopyProducts();
  let sourceId = '';
  let fields = new Set();
  let picked = new Set();
  let saving = false;

  const root = document.createElement('div');
  container.replaceChildren(root);
  container.scrollTop = 0;
  const source = () => products.find((p) => String(p.id) === sourceId);
  // קודם מוצרים מאותה קטגוריה
  const targets = () => products.map((p) => ({ p, plan: copyPlan(source(), p, [...fields]) })).filter((t) => t.plan.length)
    .sort((a, b) => Number(b.p.categoryId === source().categoryId) - Number(a.p.categoryId === source().categoryId));

  const draw = () => {
    const src = source();
    const useful = products.filter((p) => products.some((t) => copyPlan(p, t).length));
    const list = src ? targets() : [];
    const ready = list.filter((t) => picked.has(t.p.id));
    root.innerHTML = `
      <div class="pcopy" data-fill>
        <div class="run-top">
          <button type="button" class="run-icon-btn" data-pc="back" aria-label="חזרה להזנת דאטה">→</button>
          <div class="run-top-name"><h2>העתקה ממוצר דומה</h2><p>ממלא רק מה שחסר. מחיר ומשקל לא מועתקים</p></div>
        </div>
        <div class="card">
          <label for="pc-source"><b>מאיזה מוצר להעתיק?</b></label>
          <select id="pc-source"><option value="">בחר מוצר מלא…</option>${useful.map((p) => `<option value="${escapeAttr(p.id)}"${String(p.id) === sourceId ? ' selected' : ''}>${escapeHtml(p.name)}</option>`).join('')}</select>
          ${src ? `<div class="de-items pc-fields">${COPY_FIELDS.filter((f) => f.has(src)).map((f) => `<button type="button" class="stock-chip${fields.has(f.id) ? ' active' : ''}" data-field="${f.id}" aria-pressed="${fields.has(f.id)}">${fields.has(f.id) ? '✓ ' : ''}${escapeHtml(f.label)}: ${escapeHtml(f.show(src))}</button>`).join('')}</div>` : ''}
        </div>
        ${src ? `<div class="card pc-targets"><b>לאילו מוצרים?</b>
          ${list.map(({ p, plan }) => `<label class="pc-target"><input type="checkbox" data-target="${escapeAttr(p.id)}"${picked.has(p.id) ? ' checked' : ''}>
            <span><b>${escapeHtml(p.name)}</b><small>יתמלא: ${escapeHtml(plan.map((f) => f.label).join(' · '))}</small></span></label>`).join('')
            || `<p class="form-hint">${fields.size ? '✓ לאף מוצר לא חסר מה שבחרת' : 'לבחור למעלה מה להעתיק'}</p>`}</div>
        <div class="qf-save"><button type="button" class="btn btn-primary" data-pc="save" ${ready.length && !saving ? '' : 'disabled'}>${saving ? 'שומר…' : ready.length ? `💾 מלא ${ready.length === 1 ? 'מוצר אחד' : `${ready.length} מוצרים`}` : 'לא נבחר מוצר'}</button></div>` : ''}
      </div>`;
  };

  root.addEventListener('change', (e) => {
    if (saving) return;
    if (e.target.id === 'pc-source') {
      sourceId = e.target.value;
      picked = new Set();
      fields = new Set(source() ? COPY_FIELDS.filter((f) => f.has(source())).map((f) => f.id) : []);
      draw();
    } else if (e.target.dataset.target) {
      const id = Number(e.target.dataset.target);
      if (e.target.checked) picked.add(id); else picked.delete(id);
      const top = container.scrollTop;
      draw();
      container.scrollTop = top;
    }
  });
  root.addEventListener('click', async (e) => {
    const btn = e.target.closest('button');
    if (!btn || saving) return;
    if (btn.dataset.pc === 'back') { onExit(); return; }
    if (btn.dataset.field) {
      if (!fields.delete(btn.dataset.field)) fields.add(btn.dataset.field);
      draw();
      return;
    }
    if (btn.dataset.pc !== 'save') return;
    const ids = targets().filter((t) => picked.has(t.p.id)).map((t) => t.p.id);
    saving = true;
    draw();
    try {
      const n = await copyToProducts(sourceId, ids, [...fields]);
      showToast(n ? `✓ התמלאו ${n === 1 ? 'מוצר אחד' : `${n} מוצרים`}` : 'כבר מולא במקום אחר, לא שינינו');
      picked = new Set();
    } catch (err) { showToast(err.message || 'לא נשמר'); }
    products = await loadCopyProducts();
    saving = false;
    if (root.isConnected) draw();
  });
  draw();
}
