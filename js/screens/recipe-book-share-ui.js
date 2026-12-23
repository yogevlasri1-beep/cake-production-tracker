/** חלון «עמוד משותף בספר»: אילו מתכונים, איפה נכתבות ההוראות, וכותרת לעמוד. */
import { openModal, closeModal } from '../modal.js?v=753';
import { escapeHtml, showToast } from '../utils.js?v=753';
import { hasPrep, sharedPageLead, sharedPageMembers, saveSharedPage, removeSharedPage } from '../recipe-book-share.js?v=753';

/** cats: הקטגוריות עם המתכונים. ids: מה שנבחר ברשימה, או מתכון אחד */
export function openSharedPageModal({ cats, ids, prepIds = new Set(), onDone }) {
  const all = cats.flatMap((c) => c.recipes);
  const start = all.filter((r) => ids.map(Number).includes(Number(r.id)));
  const pageId = start.find((r) => r.bookPageId)?.bookPageId || null;
  const members = sharedPageMembers(all, pageId);
  const chosen = new Set([...start, ...members].map((r) => Number(r.id)));
  const prep = (r) => hasPrep(r) || prepIds.has(Number(r.id));
  // קטגוריות עם מתכונים שנבחרו — ראשונות
  const sorted = [...cats].filter((c) => c.recipes.length)
    .sort((a, b) => b.recipes.some((r) => chosen.has(Number(r.id))) - a.recipes.some((r) => chosen.has(Number(r.id))));
  let leadId = Number(sharedPageLead(members)?.id || start.find(prep)?.id || start[0]?.id) || null;

  openModal({
    title: '📄 עמוד משותף בספר',
    bodyHTML: `
      <p class="form-hint">המתכונים יודפסו באותו עמוד, עם הוראות הכנה אחת. כמויות זהות = טבלה אחת, כמויות שונות = עמודה לכל מתכון (לפי גרסת ברירת המחדל).</p>
      <div class="form-group"><label for="bp-title">כותרת העמוד <span class="field-optional">(לא חובה)</span></label>
        <input type="text" id="bp-title" maxlength="80" placeholder="למשל: ממרחים עם קמח" value="${escapeHtml(members[0]?.bookPageTitle || '')}"></div>
      <div class="form-group"><label for="bp-lead">ההוראות נכתבות במתכון</label><select id="bp-lead"></select>
        <p class="form-hint" id="bp-warn"></p></div>
      <input type="search" id="bp-search" placeholder="חיפוש מתכון" autocomplete="off" aria-label="חיפוש מתכון">
      <div class="bp-list">${sorted.map((c) => `<div class="bp-cat"><strong>${escapeHtml(c.name)}</strong>
        ${c.recipes.map((r) => `<label class="bp-row"><input type="checkbox" value="${r.id}"${chosen.has(Number(r.id)) ? ' checked' : ''}>
          <span>${escapeHtml(r.name)}${r.bookPageId && r.bookPageId !== pageId ? ' <small>(בעמוד משותף אחר)</small>' : ''}${r.bookHidden ? ' <small>(לא בספר)</small>' : ''}</span></label>`).join('')}</div>`).join('')}</div>`,
    footerHTML: `
      ${pageId ? '<button type="button" class="btn btn-danger" id="bp-remove">פרק את העמוד</button>' : '<button type="button" class="btn btn-secondary modal-cancel">ביטול</button>'}
      <button type="button" class="btn btn-primary" id="bp-save"></button>`,
  });
  const $ = (s) => document.querySelector(s);
  const paint = () => {
    const rows = all.filter((r) => chosen.has(Number(r.id)));
    if (!chosen.has(leadId)) leadId = Number(rows.find(prep)?.id || rows[0]?.id) || null;
    $('#bp-lead').innerHTML = rows.map((r) => `<option value="${r.id}"${Number(r.id) === leadId ? ' selected' : ''}>${escapeHtml(r.name)}${prep(r) ? '' : ' (אין עדיין הוראות)'}</option>`).join('');
    const ignored = rows.filter((r) => Number(r.id) !== leadId && prep(r)).map((r) => r.name);
    $('#bp-warn').textContent = ignored.length ? `ההוראות של ${ignored.join(', ')} לא יודפסו בעמוד הזה. הן נשארות שמורות במתכון.` : '';
    $('#bp-save').textContent = rows.length < 2 ? 'בחר לפחות 2 מתכונים' : `שמור (${rows.length} מתכונים)`;
    $('#bp-save').disabled = rows.length < 2;
  };
  $('.bp-list').addEventListener('change', (e) => {
    if (e.target.checked) chosen.add(Number(e.target.value)); else chosen.delete(Number(e.target.value));
    paint();
  });
  $('#bp-lead').addEventListener('change', (e) => { leadId = Number(e.target.value); paint(); });
  $('#bp-search').addEventListener('input', (e) => {
    const q = e.target.value.trim().toLowerCase();
    document.querySelectorAll('.bp-cat').forEach((cat) => {
      let any = false;
      cat.querySelectorAll('.bp-row').forEach((row) => { row.hidden = !!q && !row.textContent.toLowerCase().includes(q); any ||= !row.hidden; });
      cat.hidden = !any;
    });
  });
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
      paint();
    }
  });
  run('#bp-save', () => saveSharedPage({ ids: [...chosen], leadId, title: $('#bp-title').value, pageId }), 'העמוד המשותף נשמר ✓');
  run('#bp-remove', () => removeSharedPage(pageId), 'כל מתכון חזר לעמוד משלו ✓');
  paint();
}
