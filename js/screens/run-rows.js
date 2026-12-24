/** שורות של אצוות — אותה תצוגה בתזרימי מוצר ובחומרים בתהליך. */
import { daysBetweenISO } from '../process-materials-math.js?v=786';
import { todayISO } from '../utils.js?v=786';

export const HISTORY_PAGE = 30;

export function runOpenDaysLabel(run, today = todayISO()) {
  const days = daysBetweenISO(run.date || String(run.startedAt || '').slice(0, 10), today);
  if (!days || days < 1) return 'מהיום';
  if (days === 1) return 'מאתמול';
  return days === 2 ? 'יומיים' : `${days} ימים`;
}

/** «פתוחה 3 ימים» — מודגש מיומיים ומעלה */
export function runOpenChipHTML(run, today = todayISO()) {
  const days = daysBetweenISO(run.date, today) || 0;
  return `<span class="run-open-chip${days >= 2 ? ' is-old' : ''}"><span>פתוחה</span> ${runOpenDaysLabel(run, today)}</span>`;
}

export function runsTableHTML(rows) {
  return `<table class="stock-table edit-table runs-table"><colgroup><col><col class="run-col-open"><col class="edit-col-more"></colgroup><tbody>${rows}</tbody></table>`;
}

export function groupRunsByDate(runs) {
  const groups = new Map();
  for (const run of runs) {
    const date = run.date || String(run.startedAt || '').slice(0, 10);
    if (!groups.has(date)) groups.set(date, { date, runs: [] });
    groups.get(date).runs.push(run);
  }
  return [...groups.values()];
}
