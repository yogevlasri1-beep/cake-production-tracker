/**
 * נהלי עבודה (מגרסה 671) — דוח מסודר בעמדת המנהל.
 *
 * כלל נגד כפילויות: כל נוהל נשמר ברשומת «תכניות קדם (PRP)» של HACCP לאותו נושא
 * (`haccpPrpControls`) — אותה רשומה שרואים ועורכים בעמדת HACCP. אין טבלה חדשה.
 * אם יש תכנית HACCP — עובדים על הרשומות שלה (הראשונה); אם אין — על רשומות כלליות בלי תכנית.
 * כל עוד נוהל לא נשמר — מוצג טקסט מוצע בלבד (לא נכתב כלום למסד).
 */
import { INK_SAVER_CSS } from './print-ink.js?v=800';
import { db } from './db.js?v=800';
import {
  HACCP_PRP_TOPICS, HACCP_PRP_STATUSES, haccpPrpStatusLabel, haccpRoleLabel, updateHaccpPrpControl,
} from './haccp-db.js?v=800';
import { escapeHtml, todayISO, formatDateHebrew } from './utils.js?v=800';
import { APP_VERSION } from './version.js?v=800';

export const WORK_PROCEDURES = [
  {
    topicId: 'cleaning',
    icon: '🧹',
    title: 'ניקיון וחיטוי',
    defaults: {
      responsibleRole: 'production',
      responsibleText: 'אחראי משמרת; כל עובד — העמדה שלו',
      procedureSummary: [
        'מטרה: למנוע זיהום של המוצרים משאריות מזון, לכלוך, חיידקים ושאריות של חומרי ניקוי.',
        '',
        'מתי:',
        '• בסוף כל תהליך ייצור ובמעבר בין מוצרים — ובמיוחד בין מוצר עם אלרגן למוצר בלעדיו.',
        '• בסוף כל יום עבודה — כל המשטחים, הכלים, המכונות והרצפה.',
        '• פעם בשבוע — ניקיון יסודי: מקררים, מקפיאים, מדפים, קירות ליד עמדות העבודה ותנורים.',
        '',
        'שלבים:',
        '1. מפנים חומרי גלם ומוצרים מהעמדה ומנתקים מכונות מחשמל.',
        '2. מסירים שאריות בצק, קרם ופירורים (גירוד / מברשת יבשה).',
        '3. שוטפים במים חמים עם חומר ניקוי לפי הוראות היצרן.',
        '4. שוטפים במים נקיים עד שלא נשאר חומר ניקוי.',
        '5. מחטאים משטחים שבאים במגע עם מזון בחומר חיטוי מאושר למזון, וממתינים את זמן המגע שעל התווית.',
        '6. מייבשים באוויר או במגבת חד-פעמית. כלים נקיים מאחסנים במקום סגור ויבש.',
        '',
        'חומרי ניקוי וחיטוי מאוחסנים בארון נפרד, מסומנים, ורחוק ממזון ומאריזות.',
      ].join('\n'),
      monitoringMethod: [
        'בדיקה: אחראי המשמרת עובר בסוף היום ומסמן ברשימת הניקוי שכל משימה בוצעה (בדיקה בעין ובמגע).',
        'חריגה: משטח או כלי לא נקי — מנקים שוב לפני שמתחילים לעבוד עליו. אם יש חשש שמוצר נגע במשטח מלוכלך — מפרידים את המוצר ומדווחים למנהל.',
      ].join('\n'),
      records: 'רשימות הניקוי בתזרימי הייצור (✅ בכל תזרים) ובעמדת המנהל → «ניקוי מחלקות».',
    },
  },
  {
    topicId: 'raw_materials',
    icon: '📦',
    title: 'קבלת סחורה',
    defaults: {
      responsibleRole: 'purchasing',
      responsibleText: 'מי שמקבל את המשלוח',
      procedureSummary: [
        'מטרה: לוודא שכל חומר גלם ואריזה שנכנסים למפעל תקינים, בטמפרטורה הנכונה ומספק מאושר.',
        '',
        'שלבים:',
        '1. בודקים שהספק מופיע ברשימת הספקים באפליקציה, ושהמשלוח תואם להזמנה ולחשבונית.',
        '2. בודקים את הרכב: נקי, סגור, ומקרר מקרר (בסחורה בקירור).',
        '3. מודדים טמפרטורה לסחורה בקירור או בהקפאה:',
        '   • קירור (חלב, שמנת, גבינות, ביצים): עד 5°C.',
        '   • הקפאה: ‎-18°C או קר יותר, בלי סימני הפשרה.',
        '4. בודקים אריזות: שלמות, נקיות, בלי חורים, נפיחות או סימני מזיקים.',
        '5. בודקים תוקף: לא מקבלים סחורה שפג תוקפה או שהתוקף שלה קצר מדי לשימוש.',
        '6. בודקים סימון: שם המוצר, יצרן, אצווה / תאריך ייצור, תוקף, אלרגנים וכשרות.',
        '7. מכניסים מיד למקום האחסון: קירור והקפאה קודם, אחר כך יבש. סחורה ישנה קדימה (FIFO).',
        '8. סורקים את החשבונית באפליקציה כדי לעדכן מחירים ולרשום את האצווה של הספק.',
      ].join('\n'),
      monitoringMethod: [
        'בדיקה: בכל משלוח, לפני חתימה על תעודת המשלוח.',
        'חריגה: טמפרטורה גבוהה מדי, אריזה פגומה, תוקף לא תקין או חוסר סימון — לא מקבלים (או מפרידים ומסמנים «לא לשימוש»), רושמים על תעודת המשלוח ומעדכנים את הספק ואת המנהל.',
      ].join('\n'),
      records: 'תעודת משלוח / חשבונית חתומה; סריקת החשבונית באפליקציה (מחירים ואצוות ספק).',
    },
  },
  {
    topicId: 'env_temp',
    icon: '🌡',
    title: 'בקרת טמפרטורות',
    defaults: {
      responsibleRole: 'production',
      responsibleText: 'אחראי משמרת',
      procedureSummary: [
        'מטרה: לשמור חומרי גלם ומוצרים בטמפרטורה בטוחה, כדי למנוע התפתחות חיידקים.',
        '',
        'גבולות:',
        '• מקררים: 0–5°C.',
        '• מקפיאים: ‎-18°C או קר יותר.',
        '• קירור מוצר אחרי אפייה או בישול: להגיע מתחת ל-5°C תוך 6 שעות לכל היותר (מוצרים עם קרם, גבינה או ביצים).',
        '• מוצרים עם קרם, גבינה או שמנת לא נשארים בטמפרטורת החדר יותר מהזמן הדרוש לעבודה עליהם.',
        '',
        'שלבים:',
        '1. בתחילת כל יום עבודה ובסופו קוראים את המדחום בכל מקרר ומקפיא.',
        '2. לא מעמיסים מקררים יותר מדי ולא משאירים דלתות פתוחות.',
        '3. מוצרים חמים מקררים במגשים רדודים ולא בכמויות גדולות בכלי אחד.',
      ].join('\n'),
      monitoringMethod: [
        'בדיקה: קריאת מדחום פעמיים ביום; מדחום ידני לבדיקת מוצרים ולכיול חד-חודשי מול מים עם קרח (0°C).',
        'חריגה: מקרר מעל 5°C או מקפיא חם מ-‎-15°C — מעבירים את הסחורה למקרר / מקפיא תקין, בודקים כמה זמן הייתה בחריגה ומה הטמפרטורה של המוצר. מוצר רגיש שהיה מעל 5°C יותר מכמה שעות — לא משתמשים, ומדווחים למנהל. מזמינים טכנאי.',
      ].join('\n'),
      records: 'יומן טמפרטורות מקררים ומקפיאים (יומי); רישום חריגות ב«שיפור המפעל» → «שיפורים/תקלות».',
    },
  },
  {
    topicId: 'hygiene',
    icon: '🧼',
    title: 'היגיינת עובדים',
    defaults: {
      responsibleRole: 'production',
      responsibleText: 'כל עובד; אחראי המשמרת מוודא',
      procedureSummary: [
        'מטרה: למנוע מעבר זיהום מהעובדים למוצרים.',
        '',
        'כללים:',
        '1. בגדי עבודה נקיים, כיסוי ראש שמכסה את כל השיער, וכיסוי זקן לפי הצורך.',
        '2. בלי תכשיטים, שעונים ולק בזמן העבודה (מותרת טבעת נישואין חלקה).',
        '3. ציפורניים קצרות ונקיות.',
        '4. שטיפת ידיים במים וסבון ונגב חד-פעמי:',
        '   • בכניסה לאזור הייצור ואחרי הפסקה.',
        '   • אחרי שירותים, עישון, אוכל או שתייה.',
        '   • אחרי מגע בביצים לא מבושלות, באשפה, בכסף או בטלפון.',
        '   • במעבר בין עבודה עם מוצר גולמי לעבודה עם מוצר מוכן.',
        '5. פצע ביד — מכסים בפלסטר כחול ובכפפה.',
        '6. אוכל, שתייה ועישון — רק באזור ההפסקות, לא באזור הייצור.',
        '7. עובד עם שלשול, הקאות, חום או זיהום בעור — מודיע למנהל ולא עובד עם מזון עד שמחלים.',
        '',
        'עובד חדש מקבל הדרכה על הנוהל הזה לפני היום הראשון בייצור.',
      ].join('\n'),
      monitoringMethod: [
        'בדיקה: אחראי המשמרת בודק בתחילת המשמרת לבוש וכיסוי ראש, ושיש סבון ונייר בכיורים.',
        'חריגה: עובד שלא עומד בכללים — מתקן לפני שנכנס לעבודה. עובד חולה — לא עובד עם מזון.',
      ].join('\n'),
      records: 'רישום הדרכת עובדים (תאריך וחתימה); הערות בעמדת המנהל → «משמרות».',
    },
  },
  {
    topicId: 'allergens',
    icon: '⚠️',
    title: 'טיפול באלרגנים',
    defaults: {
      responsibleRole: 'quality',
      responsibleText: 'מנהל הייצור',
      procedureSummary: [
        'מטרה: למנוע מגע לא מכוון של אלרגנים במוצרים שלא אמורים להכיל אותם, ולסמן נכון כל מוצר.',
        '',
        'אלרגנים עיקריים במפעל: גלוטן (חיטה), ביצים, חלב, סויה, שומשום, אגוזים ובוטנים.',
        '',
        'שלבים:',
        '1. כל חומר גלם עם אלרגן מאוחסן סגור ומסומן, ובמדף נפרד או מתחת לחומרים בלי אלרגנים (שלא ייפול עליהם).',
        '2. מתכננים את סדר הייצור: קודם מוצרים בלי אלרגן, אחר כך מוצרים עם אלרגן.',
        '3. במעבר ממוצר עם אלרגן למוצר בלעדיו — ניקיון מלא של המשטח, הכלים והמכונה לפני שמתחילים.',
        '4. כלים מיוחדים (כפות, מרית, שקי זילוף) לאגוזים ולשומשום — מסומנים בצבע.',
        '5. כל מתכון מעודכן באפליקציה עם החומרים המדויקים. אין להחליף חומר גלם בלי לעדכן את המתכון ואת התווית.',
        '6. תווית המוצר מפרטת את כל האלרגנים, וגם «עלול להכיל» לפי מה שנעשה באותו קו.',
      ].join('\n'),
      monitoringMethod: [
        'בדיקה: לפני הדפסת מדבקות — השוואת רשימת האלרגנים בתווית מול המתכון. בדיקת ניקיון בעין אחרי מעבר בין מוצרים.',
        'חריגה: מוצר שאולי נחשף לאלרגן שלא מופיע בתווית — מפרידים את האצווה, לא משווקים, ומדווחים למנהל. תווית שגויה — עוצרים הדפסה ומתקנים.',
      ].join('\n'),
      records: 'מתכונים באפליקציה; רשימות ניקוי בתזרימים; אישור תווית לכל מוצר חדש או שינוי במתכון.',
    },
  },
  {
    topicId: 'traceability',
    icon: '🔎',
    title: 'עקיבות ואצוות',
    defaults: {
      responsibleRole: 'production',
      responsibleText: 'אחראי משמרת; המנהל בודק',
      procedureSummary: [
        'מטרה: לדעת לכל מוצר מאיזה חומרי גלם (וממאיזו אצווה של הספק) הוא יוצר, ולהפך — כדי שאם יש בעיה בחומר גלם אפשר לאתר מהר את כל המוצרים והאצוות שנפגעו.',
        '',
        'שלבים:',
        '1. בקבלת סחורה — סורקים את החשבונית באפליקציה, ונרשמת אצווה של הספק.',
        '2. בכל ייצור — פותחים תזרים באפליקציה. כל אצווה מקבלת מספר אצווה (lot) ותאריך.',
        '3. בכל מנה — רושמים איזה מתכון ואיזו כמות; חומרים בתהליך (בצק, מלית) משויכים לאצוות המוצר.',
        '4. על כל מוצר מודבקת מדבקה עם מספר האצווה, תאריך הייצור והתוקף (וקוד QR לאצווה).',
        '5. שומרים את הרישומים לפחות עד סוף חיי המדף של המוצר ועוד שנה.',
        '',
        'איך מאתרים: עמדת «מעקב אצוות» → מחפשים חומר גלם או מספר אצווה → מקבלים את כל האצוות והמוצרים הקשורים.',
      ].join('\n'),
      monitoringMethod: [
        'בדיקה: פעם בחצי שנה — תרגיל עקיבות: בוחרים חומר גלם אחד ומוודאים שמוצאים את כל האצוות שלו תוך פחות משעה.',
        'חריגה: אצווה בלי רישום או מדבקה — מעכבים את השיווק עד שמשלימים את הרישום. אם יש בעיה בחומר גלם — מאתרים את האצוות, עוצרים שיווק, ומודיעים ללקוחות לפי הצורך.',
      ].join('\n'),
      records: 'תזרימי ייצור ומעקב אצוות באפליקציה; חשבוניות סרוקות; תוצאות תרגיל העקיבות.',
    },
  },
];

const PROCEDURE_FIELDS = ['procedureSummary', 'monitoringMethod', 'records', 'responsibleRole', 'responsibleText'];

/** התכנית שהנהלים שייכים אליה: התכנית הראשונה אם יש, אחרת null (נהלים כלליים) */
export async function resolveProceduresPlanId() {
  const plans = await db.haccpPlans.toArray();
  if (!plans.length) return null;
  plans.sort((a, b) => Number(a.id) - Number(b.id));
  return Number(plans[0].id);
}

function rowHasContent(row) {
  return !!(row && (String(row.procedureSummary || '').trim() || String(row.monitoringMethod || '').trim()));
}

/** הרשומה הקיימת לנושא (בתכנית או כללית). כשיש כמה — זו עם תוכן, אחרת הוותיקה. */
async function findProcedureRow(topicId, planId) {
  const all = await db.haccpPrpControls.toArray();
  const rows = all.filter((r) => r.topicId === topicId && (planId
    ? Number(r.planId) === Number(planId)
    : !r.planId));
  if (!rows.length) return null;
  rows.sort((a, b) => Number(rowHasContent(b)) - Number(rowHasContent(a)) || Number(a.id) - Number(b.id));
  return rows[0];
}

/** כל הנהלים לדוח: מה שנשמר, או הטקסט המוצע (לא נשמר) */
export async function loadWorkProcedures() {
  const planId = await resolveProceduresPlanId();
  const out = [];
  for (const def of WORK_PROCEDURES) {
    const row = await findProcedureRow(def.topicId, planId);
    const saved = rowHasContent(row);
    const fields = {};
    for (const f of PROCEDURE_FIELDS) {
      const v = saved ? row[f] : '';
      fields[f] = saved && v ? v : def.defaults[f];
    }
    out.push({
      ...def,
      rowId: row?.id || null,
      saved,
      status: saved ? (row.status || 'in_progress') : 'not_started',
      lastReviewedAt: saved ? (row.lastReviewedAt || '') : '',
      fields,
    });
  }
  return { planId, procedures: out };
}

/** שמירת נוהל — לאותה רשומת PRP שמופיעה בעמדת HACCP */
export async function saveWorkProcedure(topicId, fields = {}, { status = '' } = {}) {
  const def = WORK_PROCEDURES.find((d) => d.topicId === topicId);
  if (!def) throw new Error('נוהל לא מוכר');
  const planId = await resolveProceduresPlanId();
  const row = await findProcedureRow(topicId, planId);
  const nextStatus = HACCP_PRP_STATUSES.some((s) => s.id === status)
    ? status
    : (row?.status && row.status !== 'not_started' ? row.status : 'implemented');
  const patch = {
    procedureSummary: String(fields.procedureSummary ?? '').trim(),
    monitoringMethod: String(fields.monitoringMethod ?? '').trim(),
    records: String(fields.records ?? '').trim(),
    responsibleText: String(fields.responsibleText ?? '').trim(),
    responsibleRole: fields.responsibleRole || def.defaults.responsibleRole,
    status: nextStatus,
    lastReviewedAt: todayISO(),
  };
  if (!patch.procedureSummary) throw new Error('הנוהל ריק — כתוב את השלבים');
  if (row) {
    await updateHaccpPrpControl(row.id, patch);
    return row.id;
  }
  return db.haccpPrpControls.add({
    planId: planId || null,
    topicId,
    notes: '',
    sortOrder: HACCP_PRP_TOPICS.findIndex((t) => t.id === topicId) + 1,
    ...patch,
  });
}

/** משימות ניקוי מתזרימי הייצור — לצרף לנוהל הניקיון */
export async function loadCleaningTasksByFlow() {
  const [tasks, flows] = await Promise.all([db.flowCleaningTasks.toArray(), db.flows.toArray()]);
  const flowName = new Map(flows.map((f) => [Number(f.id), f.name]));
  const byFlow = new Map();
  for (const t of tasks) {
    const name = flowName.get(Number(t.flowId));
    if (!name || !String(t.name || '').trim()) continue;
    if (!byFlow.has(name)) byFlow.set(name, []);
    byFlow.get(name).push(t);
  }
  return [...byFlow.entries()]
    .map(([flow, list]) => ({
      flow,
      tasks: list.sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.id - b.id).map((t) => t.name),
    }))
    .sort((a, b) => a.flow.localeCompare(b.flow, 'he'));
}

function textBlock(text) {
  return escapeHtml(String(text || '').trim()).replace(/\n/g, '<br>');
}

export const PROCEDURE_PRINT_CSS = `
  .proc { page-break-before: always; break-before: page; }
  .proc-head { border-bottom: 2px solid #111; margin-bottom: 8px; padding-bottom: 6px; }
  .proc-head h2 { margin: 0 0 4px; font-size: 19px; }
  .meta { display: flex; flex-wrap: wrap; gap: 4px 16px; color: #444; font-size: 11.5px; }
  h3 { font-size: 13.5px; margin: 12px 0 4px; background: #f1f5f9; padding: 3px 6px; border-radius: 4px; }
  p { margin: 0 0 4px; }
  table { width: 100%; border-collapse: collapse; margin-top: 4px; font-size: 11.5px; }
  th, td { border: 1px solid #999; padding: 4px 6px; text-align: right; vertical-align: top; }
  th { background: #f1f5f9; }
  .sign { display: flex; flex-wrap: wrap; gap: 10px 24px; margin-top: 22px; padding-top: 10px; border-top: 1px solid #999; }`;

/** כל נוהל בעמוד משלו */
export function workProcedurePagesHTML(procedures, cleaningByFlow = []) {
  return procedures.map((p) => {
    const cleaning = p.topicId === 'cleaning' && cleaningByFlow.length
      ? `<h3>משימות ניקוי לפי תזרים ייצור</h3>
        <table><thead><tr><th>תזרים</th><th>משימות</th></tr></thead><tbody>
        ${cleaningByFlow.map((c) => `<tr><td>${escapeHtml(c.flow)}</td><td>${c.tasks.map(escapeHtml).join(' · ')}</td></tr>`).join('')}
        </tbody></table>`
      : '';
    return `
    <section class="proc">
      <header class="proc-head">
        <h2>${p.icon} נוהל ${escapeHtml(p.title)}</h2>
        <div class="meta">
          <span>אחראי: ${escapeHtml(p.fields.responsibleText || haccpRoleLabel(p.fields.responsibleRole))}</span>
          <span>סטטוס: ${escapeHtml(p.saved ? haccpPrpStatusLabel(p.status) : 'טיוטה — לא נשמר')}</span>
          <span>עודכן: ${p.lastReviewedAt ? escapeHtml(formatDateHebrew(p.lastReviewedAt)) : '—'}</span>
        </div>
      </header>
      <h3>הנוהל</h3>
      <p>${textBlock(p.fields.procedureSummary)}</p>
      <h3>בדיקה ופעולה בחריגה</h3>
      <p>${textBlock(p.fields.monitoringMethod)}</p>
      <h3>רישום</h3>
      <p>${textBlock(p.fields.records)}</p>
      ${cleaning}
      <div class="sign">
        <span>אושר ע״י: ____________________</span>
        <span>חתימה: ____________________</span>
        <span>תאריך: ____________</span>
      </div>
    </section>`;
  }).join('');
}

/** HTML להדפסה / PDF — כל הנהלים, עם שער ורשימה */
export function buildWorkProceduresPrintHtml(procedures, { cleaningByFlow = [], date = todayISO() } = {}) {
  return `<!DOCTYPE html>
<html lang="he" dir="rtl">
<head>
<meta charset="utf-8">
<title>נהלי עבודה — ${escapeHtml(formatDateHebrew(date))}</title>
<style>
  @page { size: A4; margin: 14mm 12mm; }
  * { box-sizing: border-box; }
  body { font-family: "Heebo", "Rubik", Arial, sans-serif; color: #111; font-size: 12.5px; line-height: 1.5; margin: 0; }
  .cover { text-align: center; padding: 30px 0 18px; border-bottom: 2px solid #111; margin-bottom: 14px; }
  .cover h1 { margin: 0 0 6px; font-size: 24px; }
  .toc { margin: 0 0 6px; padding: 0; list-style: none; }
  .toc li { padding: 3px 0; border-bottom: 1px dotted #bbb; }
  ${PROCEDURE_PRINT_CSS}
  @media screen { body { padding: 16px; max-width: 820px; margin: 0 auto; } }
  .footer { margin-top: 18px; font-size: 10px; color: #666; text-align: center; }
  @media print { ${INK_SAVER_CSS} }
</style>
</head>
<body>
  <div class="cover">
    <h1>נהלי עבודה</h1>
    <div>הודפס: ${escapeHtml(formatDateHebrew(date))}</div>
  </div>
  <ol class="toc">
    ${procedures.map((p) => `<li>${p.icon} ${escapeHtml(p.title)} — ${escapeHtml(p.saved ? haccpPrpStatusLabel(p.status) : 'טיוטה')}</li>`).join('')}
  </ol>
  ${workProcedurePagesHTML(procedures, cleaningByFlow)}
  <div class="footer">מעקב יצור · נהלי עבודה · גרסה ${escapeHtml(APP_VERSION)}</div>
</body>
</html>`;
}
