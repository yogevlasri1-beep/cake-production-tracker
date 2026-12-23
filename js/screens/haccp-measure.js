/**
 * רישום מדידה בנקודת בקרה (מגרסה 712): נקודה, אצווה ומספר.
 * האפליקציה משווה לגבול שבתכנית. נשמר ליומן הניטור הקיים — רשומה לכל גבול שנמדד.
 */
import { db } from '../db.js?v=762';
import { escapeHtml, showToast, todayISO, addDaysISO } from '../utils.js?v=762';
import { openModal, closeModal } from '../modal.js?v=762';
import { getCurrentUserDisplayName, getCurrentUserEmail } from '../auth.js?v=762';
import {
  addHaccpMonitoringLog, evaluateCriticalLimit, getConfirmedHaccpCcps, getHaccpCriticalLimits, getHaccpMonitoring,
  haccpLimitParameterLabel, suggestCorrectiveNoteForDeviation,
} from '../haccp-db.js?v=762';

const RECENT_DAYS = 3;
const codeOf = (run) => String(run.processBatchCode || run.batchNumber || '');

/** אצוות פתוחות, ואלה של הימים האחרונים */
async function batchChoices() {
  const from = addDaysISO(todayISO(), -RECENT_DAYS);
  const runs = (await db.productionRuns.toArray()).filter((r) => codeOf(r) && (r.status === 'active' || (r.date || '') >= from));
  runs.sort((a, b) => Number(b.status === 'active') - Number(a.status === 'active') || String(b.date || '').localeCompare(String(a.date || '')));
  return runs.slice(0, 40).map((r) => ({ code: codeOf(r), label: `${codeOf(r)} · ${r.flowName || 'תזרים'}` }));
}

function limitText(l) {
  if (l.operator === 'text' || l.value == null || l.value === '') return l.valueText || l.limitStatement || '';
  const unit = l.unit ? ` ${l.unit}` : '';
  if (l.operator === 'between') return `בין ${l.value} ל־${l.valueMax ?? '—'}${unit}`;
  return `${{ gte: 'לפחות', lte: 'עד', eq: 'בדיוק' }[l.operator] || ''} ${l.value}${unit}`;
}

const isText = (l) => evaluateCriticalLimit(l, '0') == null;
/** במקלדת המספרים של האייפון אין מינוס — בקירור והקפאה פותחים מקלדת רגילה */
const needsMinus = (l) => ['storage_temp', 'cooling_temp'].includes(l.parameter) || Number(l.value) < 0;

const passFail = (key) => `
  <div class="hm-pick" data-hm-pass="${key}">
    <button type="button" data-v="ok" aria-pressed="false">✓ תקין</button>
    <button type="button" data-v="deviation" aria-pressed="false">✗ חריגה</button>
  </div>`;

function limitRowHTML(l) {
  const label = `<span><b>${escapeHtml(haccpLimitParameterLabel(l.parameter))}</b><small>${escapeHtml(limitText(l))}</small></span>`;
  if (isText(l)) return `<div class="hm-limit" data-hm-limit="${l.id}">${label}${passFail(l.id)}</div>`;
  return `
    <label class="hm-limit" data-hm-limit="${l.id}">${label}
      <span class="hm-value"><input type="text" inputmode="${needsMinus(l) ? 'text' : 'decimal'}" data-hm-value maxlength="12" autocomplete="off"><i>${escapeHtml(l.unit || '')}</i></span>
      <em data-hm-result></em>
    </label>`;
}

function nowLocal() {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

export async function openHaccpMeasurement(planId, { onSaved } = {}) {
  const [ccps, limits, monitoring, batches] = await Promise.all([
    getConfirmedHaccpCcps(planId), getHaccpCriticalLimits(planId), getHaccpMonitoring(planId), batchChoices(),
  ]);
  if (!ccps.length) {
    showToast('אין בתכנית נקודת בקרה מאושרת. קובעים אותה בשורה «סיכונים ונקודות בקרה»');
    return;
  }
  const who = getCurrentUserDisplayName() || getCurrentUserEmail() || '';
  let ccpId = Number(ccps[0].id);
  const savedLimits = new Set();

  openModal({
    title: 'רישום מדידה',
    bodyHTML: `
      <div class="hm">
        <div class="hm-ccps">${ccps.map((c) => `<button type="button" data-hm-ccp="${c.id}" aria-pressed="${Number(c.id) === ccpId}">${escapeHtml(c.name)}</button>`).join('')}</div>
        <select id="hm-batch" aria-label="אצווה">
          <option value="">בחר אצווה</option>
          ${batches.map((b) => `<option value="${escapeHtml(b.code)}">${escapeHtml(b.label)}</option>`).join('')}
          <option value="-">בלי אצווה</option>
        </select>
        <div id="hm-limits"></div>
        <div id="hm-fix" hidden>
          <label for="hm-note"><b>חריגה. מה עשיתם?</b></label>
          <textarea id="hm-note" rows="3" maxlength="2000"></textarea>
          <button type="button" class="btn btn-secondary btn-sm" id="hm-suggest">העתק מהנוהל</button>
        </div>
        <details class="hm-more"><summary>שעה, שם והערות</summary>
          <input type="datetime-local" id="hm-when" value="${nowLocal()}" aria-label="שעת המדידה">
          <input type="text" id="hm-who" maxlength="200" value="${escapeHtml(who)}" placeholder="מי מדד" aria-label="מי מדד">
          <input type="text" id="hm-notes" maxlength="2000" placeholder="הערות" aria-label="הערות">
        </details>
      </div>`,
    footerHTML: '<button type="button" class="btn btn-secondary modal-cancel">ביטול</button><button type="button" class="btn btn-primary" id="hm-save">שמור</button>',
  });

  const $ = (sel) => document.querySelector(`#modal-overlay ${sel}`);
  const limitsOf = () => limits.filter((l) => Number(l.ccpId) === ccpId);

  /** מה שמולא עד עכשיו: רשומה לכל גבול */
  const readings = () => {
    const out = [];
    for (const row of $('#hm-limits').querySelectorAll('[data-hm-limit]')) {
      const limit = limitsOf().find((l) => String(l.id) === row.dataset.hmLimit) || null;
      const input = row.querySelector('[data-hm-value]');
      const picked = row.querySelector('[data-hm-pass] [aria-pressed="true"]')?.dataset.v || '';
      const value = input ? input.value.trim() : '';
      if (limit && !isText(limit)) {
        if (value) out.push({ limit, value, unit: limit.unit || '', result: evaluateCriticalLimit(limit, value), row });
      } else if (picked) {
        out.push({ limit, value: value || (picked === 'ok' ? 'תקין' : 'לא תקין'), unit: '', result: picked, row });
      }
    }
    return out;
  };

  const refresh = () => {
    const list = readings();
    for (const row of $('#hm-limits').querySelectorAll('[data-hm-limit]')) {
      const el = row.querySelector('[data-hm-result]');
      if (!el) continue;
      const hit = list.find((r) => r.row === row);
      const state = hit ? (hit.result || 'bad') : '';
      el.className = state ? `is-${state}` : '';
      el.textContent = { ok: '✓ בתוך הגבול', deviation: '✗ חריגה מהגבול', bad: 'צריך מספר' }[state] || '';
    }
    $('#hm-fix').hidden = !list.some((r) => r.result === 'deviation');
  };

  const drawLimits = () => {
    const rows = limitsOf();
    $('#hm-limits').innerHTML = rows.length ? rows.map(limitRowHTML).join('') : `
      <div class="hm-limit" data-hm-limit="none"><span><b>מדידה</b><small>אין גבול מוגדר לנקודה הזו</small></span>
        <span class="hm-value"><input type="text" data-hm-value maxlength="80" autocomplete="off"></span>${passFail('none')}</div>`;
    $('#hm-limits').querySelectorAll('[data-hm-value]').forEach((el) => el.addEventListener('input', refresh));
    $('#hm-limits').querySelectorAll('[data-hm-pass] button').forEach((btn) => btn.addEventListener('click', () => {
      btn.parentElement.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
      refresh();
    }));
    refresh();
  };
  drawLimits();

  $('.hm-ccps').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-hm-ccp]');
    if (!btn) return;
    ccpId = Number(btn.dataset.hmCcp);
    $('.hm-ccps').querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
    drawLimits();
  });
  $('#hm-suggest').addEventListener('click', async () => {
    const text = await suggestCorrectiveNoteForDeviation(ccpId);
    if (text) $('#hm-note').value = text;
    else showToast('אין עדיין נוהל תיקון לנקודה הזו');
  });
  $('.modal-cancel').addEventListener('click', closeModal);

  $('#hm-save').addEventListener('click', async () => {
    const btn = $('#hm-save');
    if (btn.disabled) return;
    const batch = $('#hm-batch').value;
    const list = readings();
    if (!batch) return showToast('בחר אצווה, או «בלי אצווה»');
    if (!list.length) return showToast('רשום מדידה אחת לפחות');
    if (list.some((r) => !r.result)) return showToast('המדידה צריכה להיות מספר');
    const note = $('#hm-note').value.trim();
    if (list.some((r) => r.result === 'deviation') && !note) return showToast('יש חריגה. כתוב מה עשיתם');
    btn.disabled = true;
    try {
      for (const r of list) {
        const key = `${ccpId}/${r.limit?.id || 'none'}`;
        if (savedLimits.has(key)) continue; // נשמר כבר בניסיון קודם שנקטע
        const procs = monitoring.filter((m) => Number(m.ccpId) === ccpId);
        const proc = procs.find((m) => r.limit && Number(m.limitId) === Number(r.limit.id)) || (procs.length === 1 ? procs[0] : null);
        await addHaccpMonitoringLog(planId, {
          ccpId,
          limitId: r.limit?.id || null,
          monitoringId: proc?.id || null,
          recordedAt: $('#hm-when').value || nowLocal(),
          batchCode: batch === '-' ? '' : batch,
          value: r.value,
          unit: r.unit,
          result: r.result,
          recordedByRole: 'production',
          recordedByText: $('#hm-who').value,
          correctiveNote: r.result === 'deviation' ? note : '',
          notes: $('#hm-notes').value,
        });
        savedLimits.add(key);
      }
      closeModal();
      showToast(list.some((r) => r.result === 'deviation') ? 'החריגה נרשמה' : 'המדידה נשמרה ✓');
      await onSaved?.();
    } catch (err) {
      btn.disabled = false;
      showToast(err.message || 'שגיאה');
    }
  });
}
