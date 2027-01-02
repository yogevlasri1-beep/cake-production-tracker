/** «כמה לכל מילוי?» — חומר שהסתיים מתחלק בין התזרימים שמשתמשים בו, והם נפתחים לבד. */
import { splitAmounts, splitMaterial, splitPlan } from '../auto-lots.js?v=822';
import { escapeHtml, formatDecimal, showToast } from '../utils.js?v=822';
import { openModal, closeModal } from '../modal.js?v=822';
import { showStartedMaterials } from './process-flow-workspace.js?v=822';

const show = (n) => formatDecimal(Math.round(n * 100) / 100);

/** מנות שלמות מהפעם הקודמת, אם יש מספיק. בלי פעם קודמת — חלוקה שווה בערך */
function firstCounts(plan) {
  let left = plan.left;
  return plan.targets.map((t, i) => {
    if (i === plan.rest) return 0;
    const fits = Math.floor(left / t.baseKg + 0.0005);
    const n = Math.min(fits, Math.round(t.last || plan.left / t.baseKg / plan.targets.length));
    left -= n * t.baseKg;
    return n;
  });
}

/** פותח את החלון אם יש מה לחלק. מחזיר אם נפתח. */
export async function openSplitMaterial(runId, onDone) {
  const plan = await splitPlan(runId);
  if (!plan) return false;
  let { rest } = plan;
  let counts = firstCounts(plan);
  let now;

  openModal({
    title: `${plan.name}: כמה לכל אחד?`,
    bodyHTML: `
      <p class="sp-left">יש לחלק <strong>${formatDecimal(plan.left)} ק״ג</strong></p>
      ${plan.targets.map((t, i) => `
      <div class="sp-row" data-i="${i}">
        <div class="sp-head"><strong>${escapeHtml(t.name)}</strong><button type="button" class="stock-chip sp-rest">כל השאר</button></div>
        <div class="pm-ask">
          <button type="button" class="btn btn-secondary" data-step="1" aria-label="עוד מנה">+</button>
          <input type="number" class="sp-count" min="0" step="any" inputmode="decimal" aria-label="כמה מנות ${escapeHtml(t.name)}">
          <button type="button" class="btn btn-secondary" data-step="-1" aria-label="פחות מנה">−</button>
        </div>
        <p class="sp-kg" role="status"></p>
      </div>`).join('')}
      <p class="sp-note" role="status"></p>`,
    footerHTML: `
      <button type="button" class="btn btn-secondary modal-cancel">לא עכשיו</button>
      <button type="button" class="btn btn-primary" id="sp-go"></button>`,
  });
  const body = document.getElementById('modal-body');
  const go = document.getElementById('sp-go');
  let busy = false;

  const draw = (typing = null) => {
    now = splitAmounts(plan, counts, rest);
    body.querySelectorAll('.sp-row').forEach((el, i) => {
      if (i !== typing) el.querySelector('.sp-count').value = i === rest ? Math.round(now.counts[i] * 100) / 100 : counts[i];
      el.querySelector('.sp-kg').textContent = now.kg[i] > 0 ? `${show(now.counts[i])} מנות = ${show(now.kg[i])} ק״ג` : 'לא ייפתח';
      const chip = el.querySelector('.sp-rest');
      chip.classList.toggle('active', i === rest);
      chip.setAttribute('aria-pressed', String(i === rest));
    });
    const note = body.querySelector('.sp-note');
    note.classList.toggle('stock-out', now.over > 0);
    note.textContent = now.over > 0 ? `חסרים ${show(now.over)} ק״ג` : now.stays > 0 ? `יישארו במקרר ${show(now.stays)} ק״ג` : 'הכול מחולק ✓';
    const n = now.kg.filter((x) => x > 0).length;
    go.textContent = n > 1 ? `▶ פתח ${n} תזרימים` : '▶ פתח תזרים';
    go.disabled = busy || !n || now.over > 0;
  };
  /** שינוי ביד של מי שקיבל «כל השאר» מעביר את השאר לאחר */
  const set = (i, value, typing) => {
    counts[i] = Math.max(0, value);
    if (rest === i) rest = plan.targets.findIndex((_, x) => x !== i);
    draw(typing ? i : null);
  };

  body.querySelectorAll('.sp-row').forEach((el) => {
    const i = Number(el.dataset.i);
    const input = el.querySelector('.sp-count');
    input.addEventListener('input', () => set(i, Number(input.value) || 0, true));
    input.addEventListener('focus', () => input.select());
    el.querySelectorAll('[data-step]').forEach((btn) => btn.addEventListener('click', () => {
      const have = now.counts[i];
      set(i, Number(btn.dataset.step) > 0 ? Math.floor(have) + 1 : Math.ceil(have) - 1);
    }));
    el.querySelector('.sp-rest').addEventListener('click', () => {
      counts = now.counts.map((n) => Math.round(n * 100) / 100);
      rest = rest === i ? null : i;
      // ביטול «כל השאר»: מנות שלמות, והיתר נשאר במקרר
      if (rest == null) counts[i] = Math.floor(now.counts[i] + 0.0005);
      draw();
    });
  });
  document.querySelector('#modal-footer .modal-cancel').addEventListener('click', closeModal);
  go.addEventListener('click', async () => {
    if (busy) return;
    busy = true;
    go.disabled = true;
    try {
      const { opened, failed } = await splitMaterial(plan.runId, plan.targets.map((t, i) => ({ flowId: t.flowId, kg: now.kg[i] })));
      const nameOf = (id) => plan.targets.find((t) => t.flowId === id)?.name || 'תזרים';
      if (failed.length) {
        openModal({
          title: 'לא הכול נפתח',
          bodyHTML: `${opened.length ? `<p>נפתח: ${opened.map((o) => escapeHtml(nameOf(o.flowId))).join(', ')}</p>` : ''}<ul>${failed.map((f) => `<li><strong>${escapeHtml(nameOf(f.flowId))}</strong>: ${escapeHtml(f.reason)}</li>`).join('')}</ul>`,
          footerHTML: '<button type="button" class="btn btn-primary modal-cancel">הבנתי</button>',
        });
        document.querySelector('#modal-footer .modal-cancel').addEventListener('click', closeModal);
      } else {
        closeModal();
        showToast(opened.length === 1 ? 'התזרים נפתח ✓' : `${opened.length} תזרימים נפתחו ✓`);
      }
      if (opened.length) {
        showStartedMaterials();
        onDone?.();
      }
    } catch (err) {
      busy = false;
      draw();
      showToast(err.message || 'שגיאה');
    }
  });
  draw();
  return true;
}
