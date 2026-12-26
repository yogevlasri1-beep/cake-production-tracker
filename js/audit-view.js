/** יומן ביקורת לתצוגה: מאחד פעולות שנעשו ברצף לשורה אחת. חישוב בלבד, הרישום עצמו לא משתנה. */
import { auditEntityLabel, formatAuditSnapshotSummary } from './audit.js?v=807';
import { userRoleLabel } from './auth.js?v=807';

const AREAS = [[/^haccp/, 'HACCP'], [/^inventory/, 'מלאי'], [/^recipe/, 'מתכונים'], [/^flow/, 'תזרימים'], [/^profiles$/, 'חשבונות']];
export const auditArea = (table) => AREAS.find(([re]) => re.test(String(table || '')))?.[1] || auditEntityLabel(table);

const WORDS = {
  issue: 'הוצאה', receive: 'קליטה', receipt: 'קליטה', adjust: 'התאמה', set: 'ספירה', return: 'החזרה', waste: 'פחת',
  draft: 'טיוטה', not_started: 'לא התחיל', in_progress: 'בתהליך', done: 'הושלם', approved: 'מאושר',
  active: 'פעיל', pending: 'ממתין', rejected: 'נדחה',
};
export const auditSummary = (snapshot) => formatAuditSnapshotSummary(snapshot).split(' · ')
  .map((part) => WORDS[part] || (['production', 'quality', 'manager', 'admin'].includes(part) ? userRoleLabel(part) : part)).join(' · ');

const VERB = { create: ['נוסף', 'נוספו'], update: ['עודכן', 'עודכנו'], delete: ['נמחק', 'נמחקו'] };

/**
 * אירועים מהחדש לישן → [{ day, groups: [{ area, user, from, to, events, text, hasDelete }] }].
 * קבוצה: אותו משתמש, אותו תחום, ועד 10 דקות בין פעולה לפעולה.
 */
export function groupAuditEvents(events = [], { gapMinutes = 10 } = {}) {
  const days = [];
  for (const ev of events) {
    const at = new Date(ev.at);
    const day = `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`;
    if (days.at(-1)?.day !== day) days.push({ day, groups: [] });
    const { groups } = days.at(-1);
    const area = auditArea(ev.entity_table);
    const user = ev.user_email || '';
    const last = groups.at(-1);
    if (last && last.area === area && last.user === user && last.from - at <= gapMinutes * 60000) {
      last.events.push(ev);
      last.from = at;
    } else groups.push({ area, user, from: at, to: at, events: [ev] });
  }
  for (const g of days.flatMap((d) => d.groups)) {
    const count = (a) => g.events.filter((e) => e.action === a).length;
    g.hasDelete = count('delete') > 0;
    g.text = Object.keys(VERB).filter(count).map((a) => (count(a) === 1 ? `${VERB[a][0]} 1` : `${VERB[a][1]} ${count(a)}`)).join(' · ');
  }
  return days;
}
