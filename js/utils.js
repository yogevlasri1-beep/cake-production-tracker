import { pct, pctDisplay, progressClass, progressBadge } from './calc.js?v=747';

export function formatDate(iso) {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return '—';
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

/**
 * איך קוראים למנה ברישום: מספר המנה שעל האריזה, ואם אין — לפי התוקף (או תאריך הייצור).
 * כך גם חומר בלי מספר (למשל תפוחים) אפשר לבחור מהמחסן, ולמצוא אחר כך בעקיבות ובהורדה מהמלאי.
 */
export function stockLotRef(lot) {
  const code = String(lot?.packagingBatchNumber || '').trim();
  if (code) return code;
  const day = (iso) => String(iso).slice(0, 10).split('-').reverse().join('.');
  if (lot?.expiresAt) return `תוקף ${day(lot.expiresAt)}`;
  if (lot?.productionDate) return `ייצור ${day(lot.productionDate)}`;
  return '';
}

export function formatDateHebrew(iso) {
  const date = new Date(iso + 'T12:00:00');
  if (isNaN(date.getTime())) return '—';
  return date.toLocaleDateString('he-IL', { weekday: 'long', day: 'numeric', month: 'long' });
}

export function formatMoney(n) {
  const val = Number(n);
  if (!Number.isFinite(val)) return '₪0';
  return `₪${val.toLocaleString('he-IL', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
}

/** עיגול ל-3 ספרות אחרי הנקודה */
export function roundDecimal(n) {
  const num = Number(n);
  if (!Number.isFinite(num)) return NaN;
  return Math.round(num * 1000) / 1000;
}

/** תצוגה חכמה — עד 3 ספרות, בלי אפסים מיותרים בסוף */
export function formatDecimal(n) {
  const num = Number(n);
  if (!Number.isFinite(num)) return '—';
  const r = roundDecimal(num);
  if (Math.abs(r - Math.round(r * 100) / 100) > 0.0004) return r.toFixed(3);
  if (Math.abs(r - Math.round(r * 10) / 10) > 0.004) return r.toFixed(2);
  if (Math.abs(r - Math.round(r)) > 0.04) return r.toFixed(1);
  return String(Math.round(r));
}

export function formatPortionCount(n) {
  return formatDecimal(n);
}

export function formatPortionWeightKg(kg) {
  if (kg == null || !Number.isFinite(kg)) return '—';
  const rounded = Math.round(kg * 1000) / 1000;
  const text = Number.isInteger(rounded) ? String(rounded) : String(rounded).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
  return `${text} ק"ג`;
}

export function productUnitsFromKg(kgQty, product) {
  const uw = Number(product?.unitWeightKg) || 0;
  if (!uw || kgQty == null || kgQty === '') return null;
  const kg = Number(kgQty);
  if (!Number.isFinite(kg) || kg <= 0) return null;
  return roundDecimal(kg / uw);
}

export function productUnitLabel(product) {
  if (product?.priceUnit === 'kg' || product?.priceUnit === 'kg_with_units') return 'ק"ג';
  return "יח'";
}

export function productPriceUnitLabel(product) {
  if (product?.priceUnit === 'kg' || product?.priceUnit === 'kg_units' || product?.priceUnit === 'kg_with_units') {
    return '₪/ק"ג';
  }
  return '₪/יח\'';
}

export function productRecordUsesKg(product) {
  return product?.priceUnit === 'kg' || product?.priceUnit === 'kg_with_units';
}

export function formatProductQuantity(product, qty) {
  if (qty == null || qty === '') return '—';
  const formatted = formatDecimal(qty);
  if (product?.priceUnit === 'kg' || product?.priceUnit === 'kg_with_units') {
    const weight = `${formatted} ק"ג`;
    if (product?.priceUnit === 'kg_with_units') {
      const units = productUnitsFromKg(qty, product);
      if (units != null) return `${weight} (≈${formatDecimal(units)} יח')`;
    }
    return weight;
  }
  return `${formatted} יח'`;
}

/** משך זמן קריא (ms → "2 ימים 3 שע' 15 דק'") */
export function formatDuration(ms) {
  if (ms == null || !Number.isFinite(ms) || ms < 0) return '—';
  const totalMin = Math.round(ms / 60000);
  if (totalMin < 1) return 'פחות מדקה';

  const days = Math.floor(totalMin / 1440);
  const hours = Math.floor((totalMin % 1440) / 60);
  const mins = totalMin % 60;

  const parts = [];
  if (days > 0) parts.push(days === 1 ? '1 יום' : `${days} ימים`);
  if (hours > 0) parts.push(`${hours} שע'`);
  if (mins > 0) parts.push(`${mins} דק'`);
  if (!parts.length) return "0 דק'";

  return parts.join(' ');
}

/** סטופר — זמן רץ קדימה (ms → MM:SS או H:MM:SS) */
export function formatStopwatch(ms) {
  if (ms == null || !Number.isFinite(ms) || ms < 0) return '00:00';
  const totalSec = Math.floor(ms / 1000);
  const hours = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hours > 0) return `${hours}:${pad2(mins)}:${pad2(secs)}`;
  return `${pad2(mins)}:${pad2(secs)}`;
}

export function runDurationMs(run) {
  const start = run?.startedAt ? parseLocalDateTimeIso(run.startedAt).getTime() : NaN;
  if (!Number.isFinite(start)) return null;
  const end = run?.completedAt ? parseLocalDateTimeIso(run.completedAt).getTime() : Date.now();
  if (!Number.isFinite(end)) return null;
  return Math.max(0, end - start);
}

export function stepDurationMs(step, prevCompletedAt, runStartedAt) {
  if (!step?.completedAt) return null;
  const end = parseLocalDateTimeIso(step.completedAt).getTime();
  if (!Number.isFinite(end)) return null;
  let start = NaN;
  if (step.startedAt) {
    start = parseLocalDateTimeIso(step.startedAt).getTime();
  } else if (prevCompletedAt) {
    start = parseLocalDateTimeIso(prevCompletedAt).getTime();
  } else if (runStartedAt) {
    start = parseLocalDateTimeIso(runStartedAt).getTime();
  }
  if (!Number.isFinite(start)) return null;
  return Math.max(0, end - start);
}

export function getStepTimerElapsedMs(step, nowMs = Date.now()) {
  if (!step) return 0;
  let ms = Number(step.timerElapsedMs) || 0;
  if (step.timerState === 'running' && step.timerSegmentStartedAt) {
    const started = parseLocalDateTimeIso(step.timerSegmentStartedAt).getTime();
    if (Number.isFinite(started)) ms += Math.max(0, nowMs - started);
  }
  return ms;
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

/** תאריך מקומי YYYY-MM-DD */
export function localDateISO(d = new Date()) {
  const date = d instanceof Date ? d : new Date(d);
  if (Number.isNaN(date.getTime())) return '';
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

/** שעה מקומית HH:MM:SS */
export function localTimeHMS(d = new Date()) {
  const date = d instanceof Date ? d : new Date(d);
  if (Number.isNaN(date.getTime())) return '00:00:00';
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`;
}

/** תאריך+שעה מקומיים ללא אזור זמן (לשמירה במסד) */
export function localDateTimeISO(d = new Date()) {
  const date = localDateISO(d);
  if (!date) return '';
  return `${date}T${localTimeHMS(d)}`;
}

export function parseLocalDateTimeIso(iso) {
  if (!iso) return new Date(NaN);
  const text = String(iso).trim();
  const match = text.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?/);
  if (!match) return new Date(text);
  return new Date(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3]),
    Number(match[4]),
    Number(match[5]),
    Number(match[6] || 0),
  );
}

export function isoToDateInput(iso) {
  if (!iso) return '';
  if (iso instanceof Date) return localDateISO(iso);
  const local = parseLocalDateTimeIso(iso);
  if (!Number.isNaN(local.getTime())) return localDateISO(local);
  return String(iso).slice(0, 10);
}

export function isoToTimeInput(iso) {
  if (!iso) return '';
  const d = iso instanceof Date ? iso : parseLocalDateTimeIso(iso);
  if (Number.isNaN(d.getTime())) {
    const part = String(iso).slice(11, 16);
    return /^\d{2}:\d{2}$/.test(part) ? part : '';
  }
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

export function formatDateTime(iso) {
  if (!iso) return '—';
  const d = parseLocalDateTimeIso(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const date = d.toLocaleDateString('he-IL');
  const time = d.toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' });
  return `${date} · ${time}`;
}

export { pct, pctDisplay, progressClass, progressBadge };

export function progressBar(current, target, label) {
  const p = pct(current, target);
  const cls = progressClass(p);
  const tgt = Number(target) || 0;
  const numbers = tgt > 0
    ? `${formatDecimal(current)} / ${formatDecimal(target)} (${pctDisplay(current, target)})`
    : `${formatDecimal(current)} / —`;
  return `
    <div class="progress-item">
      <div class="progress-header">
        <span class="progress-name">${label}</span>
        <span class="progress-numbers">${numbers}</span>
      </div>
      <div class="progress-bar">
        <div class="progress-fill ${cls}" style="width:${Math.min(p, 100)}%"></div>
      </div>
    </div>`;
}

export function moneyProgressBar(current, target, label) {
  const cur = Number(current) || 0;
  const tgt = Number(target) || 0;
  const reached = tgt > 0 && cur >= tgt;
  const cls = tgt > 0 ? (reached ? 'good' : 'bad') : 'warn';
  const p = tgt > 0 ? Math.min(Math.round((cur / tgt) * 100), 100) : 0;
  const numbers = tgt > 0
    ? `${formatMoney(cur)} / ${formatMoney(tgt)}`
    : `${formatMoney(cur)} / —`;
  return `
    <div class="progress-item money-progress">
      <div class="progress-header">
        <span class="progress-name">${label}</span>
        <span class="progress-numbers ${tgt > 0 ? (reached ? 'money-good' : 'money-bad') : ''}">${numbers}</span>
      </div>
      <div class="progress-bar">
        <div class="progress-fill ${cls}" style="width:${tgt > 0 ? Math.min(p, 100) : 0}%"></div>
      </div>
    </div>`;
}

export function moneyProgressBadge(current, target) {
  const tgt = Number(target) || 0;
  if (tgt <= 0) return { cls: '', text: '' };
  const cur = Number(current) || 0;
  if (cur >= tgt) return { cls: 'badge-success', text: 'הושג' };
  return { cls: 'badge-danger', text: 'לא הושג' };
}

export function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

/** לתוך ערך של מאפיין HTML (value="..."): גם מרכאות — אחרת ק"ג נחתך ל«ק» */
export function escapeAttr(str) {
  return escapeHtml(str == null ? '' : String(str)).replace(/"/g, '&quot;');
}

export function showToast(msg) {
  const existing = document.querySelector('.toast');
  if (existing) existing.remove();
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = msg;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 2500);
}

export function currentMonth() {
  const d = new Date();
  return { year: d.getFullYear(), month: d.getMonth() + 1 };
}

export function monthLabel(year, month) {
  const d = new Date(year, month - 1, 1);
  return d.toLocaleDateString('he-IL', { month: 'long', year: 'numeric' });
}

export function todayISO() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** כפתור עגול קטן — מחזיר את שדה התאריך להיום */
export function todayDateButtonHTML() {
  return `<button type="button" class="date-today-btn" title="היום" aria-label="היום">
    <svg class="date-today-btn-icon" viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="2.2"></circle>
      <circle cx="12" cy="12" r="3.2" fill="currentColor"></circle>
    </svg>
  </button>`;
}

export function wrapDateInputWithToday(inputHtml, { compact = false } = {}) {
  return `<div class="date-input-row${compact ? ' date-input-row--compact' : ''}">${inputHtml}${todayDateButtonHTML()}</div>`;
}

export function bindTodayDateButtons(root) {
  const scope = root || document;
  scope.querySelectorAll('.date-today-btn').forEach((btn) => {
    if (btn.dataset.todayBound === '1') return;
    btn.dataset.todayBound = '1';
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const input = btn.closest('.date-input-row')?.querySelector('input[type="date"], input[type="month"]');
      if (!input || input.disabled) return;
      const next = input.type === 'month' ? todayISO().slice(0, 7) : todayISO();
      if (input.value === next) return;
      input.value = next;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
  });
}

/** תחילת שבוע (יום ראשון) לפי ISO date */
export function weekStartISO(iso) {
  const base = iso || todayISO();
  const d = new Date(`${base}T12:00:00`);
  d.setDate(d.getDate() - d.getDay());
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function weekDayLabels() {
  return ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
}

export function addDaysISO(iso, days) {
  const d = new Date(`${iso}T12:00:00`);
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
