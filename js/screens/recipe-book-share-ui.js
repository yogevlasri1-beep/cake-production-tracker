/** עמודים משותפים בספר: רשימה לפי שם, והוספה / הסרה של מתכונים בכל עמוד. */
import { openModal, closeModal } from '../modal.js?v=808';
import { escapeHtml, showToast } from '../utils.js?v=808';
import {
  hasPrep, listSharedPages, sharedPageLead, sharedPageMembers, saveSharedPage, removeSharedPage,
} from '../recipe-book-share.js?v=808';

const recipesOf = (cats) => cats.flatMap((c) => c.recipes);

/** כל העמודים לפי שם. ids: מתכונים שמחכים להיכנס לעמוד שייבחר */
export function openSharedPagesList(opts) {
  const { cats, ids = [] } = opts;
  const all = recipesOf(cats);
  const adding = all.filter((r) => ids.map(Number).includes(Number(r.id)));
  const pages = listSharedPages(all);
  openModal({
    title: '📄 עמודים משותפים בספר',
    bodyHTML: `
      ${adding.length ? `<p class="form-hint">לאיזה עמוד להוסיף את <strong>${escapeHtml(adding.map((r) => r.name).join(', '))}</strong>?</p>` : ''}
      <div class="stock-menu bp-pages">
        ${pages.map((p) => `<button type="button" data-page="${escapeHtml(p.id)}"><strong>${escapeHtml(p.name)}</strong>
          <span class="stock-sub">${p.members.length} מתכונים: ${escapeHtml(p.members.map((r) => r.name).join(', '))}</span></button>`).join('')}
        <button type="button" data-page="">+ עמוד משותף חדש</button>
      </div>`,
    footerHTML: '<button type="button" class="btn btn-secondary modal-cancel">סגור</button>',
  });
  document.querySelector('.modal-cancel')?.addEventListener('click', closeModal);
  document.querySelector('.bp-pages').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-page]');
    if (btn) openSharedPageModal({ ...opts, pageId: btn.dataset.page || null });
  });
}

/** ברירת מחדל לעמוד חדש: ליותר ממתכון אחד יש הוראות → לכל מתכון ההוראות שלו */
export const suggestOwnPrep = (rows, prepIds = new Set()) => rows.filter((r) => hasPrep(r) || prepIds.has(Number(r.id))).length > 1;

const SMALL_PRINT_PT = 9.5;

/** plan: [{ entries, base, long }] לכל עמוד. מחזיר משפט אחד: נכנס או גולש */
export function describePlan(plan) {
  const count = plan.reduce((n, p) => n + (p.entries?.length || 1), 0);
  const nameOf = (p) => (p.entries || [p]).map((e) => e.name).join(', ');
  const long = plan.filter((p) => p.long);
  const notes = [];
  if (long.length) notes.push(`ארוך מדי לדף אחד, וימשיך לדף נוסף: ${long.map(nameOf).join(', ')}`);
  if (plan.some((p) => !p.long && p.base <= SMALL_PRINT_PT)) notes.push('הכתב יהיה קטן');
  const over = plan.length > 1 || long.length > 0;
  let text = `✓ ${count} מתכונים נכנסים לעמוד אחד`;
  if (plan.length > 1) text = `⚠️ גולש: ${count} מתכונים על ${plan.length} עמודים`;
  else if (long.length) text = '⚠️ גולש לדף נוסף';
  return { over, text: [text, ...notes].join('. ') };
}

/** מתכון שכבר בעמוד → העמוד שלו. אחרת, אם יש עמודים → בחירה מהרשימה; אם אין → עמוד חדש */
export function openSharedPageFor(opts) {
  const all = recipesOf(opts.cats);
  const picked = all.filter((r) => opts.ids.map(Number).includes(Number(r.id)));
  const own = [...new Set(picked.map((r) => r.bookPageId).filter(Boolean))];
  if (own.length === 1 && picked.length) return openSharedPageModal({ ...opts, pageId: own[0] });
  return listSharedPages(all).length ? openSharedPagesList(opts) : openSharedPageModal(opts);
}

/** עריכת עמוד אחד: שם, מתכונים בפנים, ואיפה נכתבות ההוראות */
export function openSharedPageModal({ cats, ids = [], pageId = null, prepIds = new Set(), plan: planPages, onDone }) {
  const all = recipesOf(cats);
  const pages = listSharedPages(all);
  const members = sharedPageMembers(all, pageId);
  const chosen = new Set([...members.map((r) => Number(r.id)), ...ids.map(Number).filter((id) => all.some((r) => Number(r.id) === id))]);
  const prep = (r) => hasPrep(r) || prepIds.has(Number(r.id));
  let leadId = Number(sharedPageLead(members)?.id) || null;
  const chosenRows = () => all.filter((r) => chosen.has(Number(r.id)));
  // null — עוד לא נבחר ביד, ולכן לפי המתכונים שסומנו
  let ownPick = pageId ? !!members[0]?.bookPageOwnPrep : null;
  const own = () => ownPick ?? suggestOwnPrep(chosenRows(), prepIds);
  let planRun = 0;

  openModal({
    title: pageId ? '📄 עמוד משותף בספר' : '📄 עמוד משותף חדש',
    bodyHTML: `
      <div class="form-group"><label for="bp-title">שם העמוד</label>
        <input type="text" id="bp-title" maxlength="80" placeholder="למשל: ממרחים עם קמח" autocomplete="off" value="${escapeHtml(members[0]?.bookPageTitle || '')}"></div>
      <p id="bp-fit" role="status" hidden></p>
      <div class="form-group"><label id="bp-mode-label">הוראות הכנה</label>
        <div class="stock-chips" id="bp-mode" role="group" aria-labelledby="bp-mode-label">
          <button type="button" class="stock-chip" data-own="1">לכל מתכון שלו</button>
          <button type="button" class="stock-chip" data-own="">אותן הוראות לכולם</button></div></div>
      <div class="bp-cat"><strong id="bp-count"></strong><div id="bp-in"></div></div>
      <div class="form-group" id="bp-lead-box"><label for="bp-lead">ההוראות נכתבות במתכון</label><select id="bp-lead"></select>
        <p class="form-hint" id="bp-warn"></p></div>
      <div class="bp-cat"><strong>הוספת מתכון</strong>
        <input type="search" id="bp-search" placeholder="חיפוש מתכון" autocomplete="off" aria-label="חיפוש מתכון להוספה">
        <div id="bp-out"></div></div>`,
    footerHTML: `
      ${pageId ? '<button type="button" class="btn btn-danger" id="bp-remove">פרק את העמוד</button>' : '<button type="button" class="btn btn-secondary modal-cancel">ביטול</button>'}
      <button type="button" class="btn btn-primary" id="bp-save"></button>`,
  });
  const $ = (s) => document.querySelector(s);
  const row = (r, act, label) => `<div class="bp-row"><span>${escapeHtml(r.name)}${r.bookHidden ? ' <small>(לא בספר)</small>' : ''}${act === 'add' && r.bookPageId && r.bookPageId !== pageId
    ? ` <small>(עכשיו ב«${escapeHtml(pages.find((p) => p.id === r.bookPageId)?.name || 'עמוד אחר')}»)</small>` : ''}</span>
    <button type="button" class="btn btn-secondary btn-sm" data-act="${act}" data-id="${r.id}" aria-label="${act === 'add' ? 'הוסף' : 'הסר'} ${escapeHtml(r.name)}">${label}</button></div>`;
  const paintOut = () => {
    const q = $('#bp-search').value.trim().toLowerCase();
    $('#bp-out').innerHTML = cats.map((c) => {
      const rows = c.recipes.filter((r) => !chosen.has(Number(r.id)) && (!q || `${r.name} ${c.name}`.toLowerCase().includes(q)));
      return rows.length ? `<p class="form-hint bp-cat-name">${escapeHtml(c.name)}</p>${rows.map((r) => row(r, 'add', '+ הוסף')).join('')}` : '';
    }).join('') || '<p class="form-hint">לא נמצא מתכון להוספה</p>';
  };
  const paintIn = (rows, plan) => {
    const byId = new Map(rows.map((r) => [Number(r.id), r]));
    const printed = new Set((plan || []).flatMap((p) => (p.entries || [p]).map((e) => Number(e.id))));
    const rest = rows.filter((r) => !printed.has(Number(r.id)));
    const split = (plan || []).length > 1;
    $('#bp-in').innerHTML = [
      ...(plan || []).map((p, i) => (split ? `<p class="bp-page-mark">עמוד ${i + 1}</p>` : '')
        + (p.entries || [p]).map((e) => byId.get(Number(e.id))).filter(Boolean).map((r) => row(r, 'drop', '✕ הסר')).join('')),
      rest.map((r) => row(r, 'drop', '✕ הסר')).join(''),
    ].join('') || '<p class="form-hint">עוד אין מתכונים בעמוד</p>';
  };
  /** בודק מה נכנס, בדיוק כמו בהדפסה. לחיצות מהירות — רק הבדיקה האחרונה מוצגת */
  const paintFit = async (rows) => {
    const mine = planRun += 1;
    const box = $('#bp-fit');
    box.hidden = rows.length < 2 || !planPages;
    if (box.hidden) return;
    box.className = '';
    box.textContent = 'בודק אם הכול נכנס…';
    let plan = null;
    try { plan = await planPages(rows.map((r) => r.id), { own: own(), leadId }); } catch { /* הבדיקה לא חוסמת שמירה */ }
    if (mine !== planRun || !box.isConnected) return;
    if (!plan?.length) { box.textContent = plan ? 'כל המתכונים כאן מסומנים «לא בספר»' : 'לא הצלחתי לבדוק אם הכול נכנס'; return; }
    const { over, text } = describePlan(plan);
    box.className = over ? 'is-over' : 'is-ok';
    box.textContent = text;
    paintIn(rows, plan);
  };
  const paint = () => {
    const rows = chosenRows();
    if (!chosen.has(leadId)) leadId = Number(rows.find(prep)?.id || rows[0]?.id) || null;
    $('#bp-count').textContent = `בעמוד (${rows.length})`;
    paintIn(rows);
    document.querySelectorAll('#bp-mode [data-own]').forEach((b) => {
      const on = !!b.dataset.own === own();
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', String(on));
    });
    $('#bp-lead-box').hidden = own();
    $('#bp-lead').innerHTML = rows.map((r) => `<option value="${r.id}"${Number(r.id) === leadId ? ' selected' : ''}>${escapeHtml(r.name)}${prep(r) ? '' : ' (אין עדיין הוראות)'}</option>`).join('');
    const ignored = rows.filter((r) => Number(r.id) !== leadId && prep(r)).map((r) => r.name);
    $('#bp-warn').textContent = ignored.length ? `ההוראות של ${ignored.join(', ')} לא יודפסו בעמוד הזה. הן נשארות שמורות במתכון.` : '';
    $('#bp-save').textContent = rows.length < 2 ? 'צריך לפחות 2 מתכונים' : 'שמור';
    $('#bp-save').disabled = rows.length < 2;
    paintOut();
    paintFit(rows);
  };
  const onRow = (e) => {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    if (btn.dataset.act === 'add') chosen.add(Number(btn.dataset.id)); else chosen.delete(Number(btn.dataset.id));
    paint();
  };
  $('#bp-in').addEventListener('click', onRow);
  $('#bp-out').addEventListener('click', onRow);
  $('#bp-mode').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-own]');
    if (btn) { ownPick = !!btn.dataset.own; paint(); }
  });
  $('#bp-lead').addEventListener('change', (e) => { leadId = Number(e.target.value); paint(); });
  $('#bp-search').addEventListener('input', paintOut);
  $('.modal-cancel')?.addEventListener('click', closeModal);
  const run = (sel, fn, msg) => $(sel)?.addEventListener('click', async (e) => {
    e.currentTarget.disabled = true;
    try {
      await fn();
      closeModal();
      showToast(msg);
      await onDone?.();
    } catch (err) {
      showToast(err.message || 'השמירה נכשלה');
      if ($('#bp-remove')) $('#bp-remove').disabled = false;
      if ($('#bp-save')) paint();
    }
  });
  run('#bp-save', () => saveSharedPage({ ids: [...chosen], leadId, title: $('#bp-title').value, pageId, own: own() }), 'העמוד המשותף נשמר ✓');
  run('#bp-remove', () => removeSharedPage(pageId), 'כל מתכון חזר לעמוד משלו ✓');
  paint();
}
