/** החלק של «כמה נכנס» בחלון הסיום של תזרים מוצר. החישוב והרישום: js/finish-materials.js */
import { applyFinishMaterials, applyFinishReady, splitAcross } from '../finish-materials.js?v=820';
import { escapeHtml, formatDecimal, todayISO } from '../utils.js?v=820';

const kgText = (n) => `${formatDecimal(n)} ק״ג`;

function calcText(m) {
  if (m.calc.kg == null) return `אי אפשר לפי המוצרים: ${escapeHtml(m.calc.why)}`;
  return `${m.calc.lines.map((l) => `${formatDecimal(l.qty)} ${escapeHtml(l.name)} × ${formatDecimal(Math.round(l.per * 1000) / 1000)}`).join(' + ')}${m.already ? ` פחות ${formatDecimal(m.already)} שכבר נרשמו` : ''}`;
}

export function finishMaterialsHTML(info) {
  if (!info) return '';
  const today = todayISO();
  const mats = info.materials.map((m) => {
    const mode = m.calc.kg != null ? 'calc' : '';
    const opt = (id, label, disabled = false) => `<label class="fm-opt"><input type="radio" name="fm-${escapeHtml(m.key)}" value="${id}"${mode === id ? ' checked' : ''}${disabled ? ' disabled' : ''}><span>${label}</span></label>`;
    return `
      <div class="fm-row" data-key="${escapeHtml(m.key)}">
        <div class="fm-head"><strong>🥣 ${escapeHtml(m.name)}</strong><small>${m.batches.map((b) => `<bdi>${escapeHtml(b.code)}</bdi>`).join(' + ') || 'האצווה נמחקה'} · יש ${kgText(m.left)}</small></div>
        <div class="fm-opts">${opt('all', 'הכל נגמר')}${opt('calc', 'לפי המוצרים', m.calc.kg == null)}${opt('manual', 'ידני')}</div>
        <input type="number" class="fm-kg" min="0" step="0.001" inputmode="decimal" placeholder="כמה ק״ג נכנסו" aria-label="ק״ג מ${escapeHtml(m.name)}" hidden>
        <p class="form-hint fm-note"></p>
      </div>`;
  }).join('');
  const ready = info.ready.map((r) => `
      <div class="fm-ready" data-id="${r.materialId}">
        <label class="fm-ready-name"><input type="checkbox" checked><span>${escapeHtml(r.name)}</span></label>
        <input type="number" class="fm-ready-kg" min="0.001" step="any" inputmode="decimal" value="${r.kg}" aria-label="ק״ג ${escapeHtml(r.name)}"><span>ק״ג</span>
        <small>${r.from === 'last' ? 'לפי האצווה הקודמת' : 'לפי הרכב המוצר'} · ${r.lots.length
    ? `מנה ${r.lots.map((l) => (l.expiresAt && l.expiresAt < today ? `<b class="pm-lot-bad">${escapeHtml(l.code)} ⛔ פג תוקף</b>` : `<bdi>${escapeHtml(l.code)}</bdi>`)).join(' + ')}`
    : 'בלי מנה במחסן'}${r.missing ? ` · <span class="pm-lot-bad">חסר ${kgText(r.missing)}</span>` : ''}</small>
      </div>`).join('');
  return `
    ${info.unlinked.length ? `<p class="stock-out" style="margin:4px 0">⚠ לא שויך: ${info.unlinked.map(escapeHtml).join(', ')}. משייכים ב«מנות» באצווה.</p>` : ''}
    ${mats ? `<div class="fm-box"><b class="fm-title">כמה נכנס למוצר?</b>${mats}</div>` : ''}
    ${ready ? `<div class="fm-box"><b class="fm-title">חומרים בלי מתכון · ירדו מהמלאי</b>${ready}</div>` : ''}`;
}

export function bindFinishMaterials(root, info) {
  if (!info) return;
  for (const m of info.materials) {
    const row = root.querySelector(`.fm-row[data-key="${CSS.escape(m.key)}"]`);
    const input = row.querySelector('.fm-kg');
    const note = row.querySelector('.fm-note');
    const paint = () => {
      const mode = row.querySelector('input[type="radio"]:checked')?.value || '';
      input.hidden = mode !== 'manual';
      const want = mode === 'all' ? m.left : (mode === 'calc' ? m.calc.kg : Number(input.value) || 0);
      const { short } = splitAcross(want, m.batches);
      const rest = Math.max(0, Math.round((m.left - want) * 1000) / 1000);
      const base = !mode || mode === 'calc' ? calcText(m) : '';
      note.innerHTML = [base, mode ? `${mode === 'calc' ? '= ' : ''}<b>${kgText(want)}</b>` : '',
        short ? `<span class="pm-lot-bad">יש רק ${kgText(m.left)}${mode === 'manual' ? '' : `, יירשמו ${kgText(m.left)}`}</span>` : (mode ? `יישאר ${kgText(rest)}` : '')].filter(Boolean).join(' · ').replace(' · = ', ' = ');
    };
    row.querySelectorAll('input[type="radio"]').forEach((r) => r.addEventListener('change', () => { paint(); if (r.value === 'manual') input.focus(); }));
    input.addEventListener('input', paint);
    paint();
  }
}

/** שומר את מה שנבחר. אפשר לקרוא שוב אחרי כישלון: מה שכבר נרשם לא נרשם שוב. */
export async function saveFinishMaterials(root, info) {
  if (!info) return;
  const ready = info.ready.map((r) => ({ r, row: root.querySelector(`.fm-ready[data-id="${r.materialId}"]`) }))
    .filter(({ r, row }) => !r.saved && row?.querySelector('input[type="checkbox"]').checked)
    .map(({ r, row }) => ({ r, kg: Number(row.querySelector('.fm-ready-kg').value) }));
  const bad = ready.find((x) => !(x.kg > 0));
  if (bad) throw new Error(`כמה ק״ג ${bad.r.name}?`);
  if (info.materials.length && !info.saved) {
    const choices = new Map();
    for (const m of info.materials) {
      const row = root.querySelector(`.fm-row[data-key="${CSS.escape(m.key)}"]`);
      const mode = row.querySelector('input[type="radio"]:checked')?.value;
      if (mode) choices.set(m.key, { mode, kg: row.querySelector('.fm-kg').value });
    }
    await applyFinishMaterials(info, choices);
    info.saved = true;
  }
  for (const { r, kg } of ready) {
    await applyFinishReady(info.runId, { materialId: r.materialId, kg });
    r.saved = true;
  }
}
