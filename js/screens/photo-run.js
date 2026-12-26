/** 📷 צילום תמונות ברצף בתוך «הזנת דאטה»: מוצר אחד על המסך, מצלמים, נשמר ועוברים לבא. */
import { db, setProductCatalogImage } from '../db.js?v=809';
import { compressImageForCatalog } from '../product-catalog.js?v=809';
import { setGapNotRelevant } from '../data-gaps.js?v=809';
import { escapeAttr, escapeHtml, showToast } from '../utils.js?v=809';

/** קטן מהרגיל: עשרות תמונות נכנסות לכל גיבוי */
const SIZE = { maxSide: 640, quality: 0.7 };

function photoRunHTML({ item, index, total, done, last }) {
  const pick = (capture, label, primary) => `<label class="btn ${primary ? 'btn-primary' : 'btn-secondary'}">${label}<input type="file" accept="image/*"${capture ? ' capture="environment"' : ''} data-photo hidden></label>`;
  return `
    <div class="photo-run" data-fill>
      <div class="run-top">
        <button type="button" class="run-icon-btn" data-pr="back" aria-label="חזרה להזנת דאטה">→</button>
        <div class="run-top-name"><h2>תמונות ברצף</h2><p>${item ? `${index + 1} מתוך ${total}` : 'סיימנו'}${done ? ` · נשמרו ${done}` : ''}</p></div>
      </div>
      ${last ? `<div class="card pr-last"><img src="${escapeAttr(last.src)}" alt=""><span><small>✓ נשמר</small><b>${escapeHtml(last.name)}</b></span>
        <button type="button" class="btn btn-secondary btn-sm" data-pr="redo">צלם שוב</button></div>` : ''}
      <div class="card pr-now">${item ? `
        <h3>${escapeHtml(item.label)}</h3>
        ${pick(true, '📷 צלם', true)}
        ${pick(false, 'בחר מהגלריה', false)}
        <div class="pr-row"><button type="button" class="btn btn-secondary btn-sm" data-pr="skip">דלג</button>
          <button type="button" class="btn btn-secondary btn-sm" data-pr="none">לא רלוונטי</button></div>` : `
        <h3>✓ זה היה האחרון</h3>
        <button type="button" class="btn btn-primary" data-pr="back">חזרה להזנת דאטה</button>`}
      </div>
    </div>`;
}

/** items: [{ id, label }] — מוצרים בלי תמונה */
export function openPhotoRun(container, { items, onExit }) {
  let index = 0;
  let done = 0;
  let last = null; // { index, name, src } — התמונה האחרונה, לצילום חוזר
  let redo = false;
  let busy = false;

  const draw = () => {
    container.innerHTML = photoRunHTML({ item: items[index], index, total: items.length, done, last });
    container.scrollTop = 0;
  };
  const alive = () => !!container.querySelector('.photo-run');

  async function save(file) {
    const at = index;
    const item = items[at];
    const src = await compressImageForCatalog(file, SIZE);
    const product = await db.products.get(Number(item.id));
    if (!product) throw new Error('המוצר לא נמצא');
    if (product.imageDataUrl && !redo) {
      showToast(`${item.label}: כבר יש תמונה, לא החלפנו`);
    } else {
      await setProductCatalogImage(product.id, src);
      if (!redo) done += 1;
      last = { index: at, name: item.label, src };
    }
    index = redo ? redo.next : at + 1;
    redo = false;
  }

  const run = async (fn) => {
    if (busy) return;
    busy = true;
    container.querySelectorAll('.photo-run button, .photo-run input').forEach((el) => { el.disabled = true; });
    try { await fn(); } catch (err) { showToast(err.message || 'לא נשמר, לנסות שוב'); }
    busy = false;
    if (alive()) draw();
  };

  const root = document.createElement('div');
  container.replaceChildren(root);
  const host = container;
  container = root;
  root.addEventListener('change', (e) => {
    const file = e.target.matches('[data-photo]') && e.target.files?.[0];
    if (file) run(() => save(file));
  });
  root.addEventListener('click', (e) => {
    const act = e.target.closest('[data-pr]')?.dataset.pr;
    if (!act || busy) return;
    if (act === 'back') { onExit(); return; }
    if (act === 'skip') { index = redo ? redo.next : index + 1; redo = false; draw(); }
    if (act === 'redo') { redo = { next: redo ? redo.next : index }; index = last.index; last = null; draw(); }
    if (act === 'none') {
      run(async () => {
        await setGapNotRelevant('product-image', [items[index].label], true);
        index = redo ? redo.next : index + 1;
        redo = false;
      });
    }
  });
  draw();
  host.scrollTop = 0;
}
