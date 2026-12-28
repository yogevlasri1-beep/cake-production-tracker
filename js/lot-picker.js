import { escapeHtml, escapeAttr, formatDecimal, showToast, stockLotRef, todayISO } from './utils.js?v=818';
import { openBarcodeScanner } from './barcode-scan.js?v=818';
import { lotFromScan } from './lot-link.js?v=818';

let uid = 0;

/**
 * עוטף input קיים (מועבר כ-HTML מוכן, לא נבנה כאן) בכפתור סריקה, ואם יש rawMaterialId —
 * גם ב"בחר ממנות פעילות" (מאוכלס אח"כ ע"י bindLotPickerFields). לא נוגע בזהות/class/data של ה-input עצמו.
 * expiry — כפתור «תוקף» לחומר בלי מספר מנה: בוחרים תאריך ונרשם «תוקף 25.12.2026», בדיוק כמו במחסן.
 */
export function renderLotPickerFieldHTML({ inputHtml, rawMaterialId = null, materialName = '', suggestEarliest = false, expiry = false }) {
  const wid = `lot-picker-${++uid}`;
  return `
    <div class="lot-picker-field" data-lot-picker-id="${wid}" data-raw-material-id="${rawMaterialId ?? ''}" data-material-name="${escapeAttr(materialName || '')}"${suggestEarliest ? ' data-suggest-earliest="1"' : ''}>
      <div class="lot-picker-input-row">
        ${inputHtml}
        <button type="button" class="btn btn-secondary btn-sm btn-icon lot-picker-scan-btn" title="צלם או סרוק מספר מנה" aria-label="צלם או סרוק מספר מנה">📷</button>
        ${expiry ? `<span class="btn btn-secondary btn-sm btn-icon lot-picker-exp-btn" title="אין מספר מנה? רשום תוקף">📅<input type="date" class="lot-picker-exp-date" aria-label="תוקף במקום מספר מנה${materialName ? ` — ${escapeAttr(materialName)}` : ''}"></span>` : ''}
        <button type="button" class="btn btn-secondary btn-sm btn-icon lot-picker-label-btn" title="הדפס מדבקה לכלי" aria-label="הדפס מדבקה" hidden>🏷</button>
      </div>
      <div class="lot-picker-active-select-slot"></div>
      <div class="lot-picker-recent-slot"></div>
    </div>`;
}

function setInputValue(input, value) {
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

/** תאריך ← מה שנרשם בשדה המנה, ובחזרה (כדי שהלוח ייפתח על התוקף הרשום) */
const expiryOf = (text) => {
  const m = /^תוקף (\d{2})\.(\d{2})\.(\d{4})$/.exec(String(text || '').trim());
  return m ? `${m[3]}-${m[2]}-${m[1]}` : '';
};

function bindExpiryDate(wrap, input) {
  const date = wrap.querySelector('.lot-picker-exp-date');
  if (!date) return;
  let picked = '';
  date.addEventListener('focus', () => { date.value = expiryOf(input.value); picked = ''; });
  // במחשב לחיצה על התאריך לא פותחת לוח לבד
  date.addEventListener('click', () => { try { date.showPicker?.(); } catch { /* נפתח לבד באייפון */ } });
  ['input', 'change'].forEach((type) => date.addEventListener(type, (e) => {
    e.stopPropagation();
    if (!date.value || date.value === picked) return;
    // שנה שעדיין מוקלדת (0002) לא נרשמת
    if (Number(date.value.slice(0, 4)) < 2000) return;
    picked = date.value;
    setInputValue(input, stockLotRef({ expiresAt: picked }));
  }));
  date.addEventListener('blur', () => {
    if (picked && picked < todayISO()) showToast('שים לב: התוקף שנבחר כבר עבר');
  });
}

/** מחווט כפתורי סריקה + טוען מנות פעילות (אם יש rawMaterialId) לכל שדות lot-picker-field בתוך root */
export async function bindLotPickerFields(root) {
  const wrappers = [...root.querySelectorAll('.lot-picker-field')];
  if (!wrappers.length) return;

  let listLotsForMaterial = null;
  if (wrappers.some((w) => w.dataset.rawMaterialId || w.dataset.materialName)) {
    ({ listLotsForMaterial } = await import('./inventory-db.js?v=818'));
  }

  let recentIndex = null;
  try {
    const { loadRecentLots } = await import('./recent-lots.js?v=818');
    recentIndex = await loadRecentLots();
  } catch { recentIndex = null; }
  let recentLotsFor = null;
  if (recentIndex) ({ recentLotsFor } = await import('./recent-lots.js?v=818'));

  for (const wrap of wrappers) {
    const input = wrap.querySelector('input');
    if (!input) continue;
    if (wrap.dataset.lotPickerBound) continue;
    wrap.dataset.lotPickerBound = '1';

    const recentSlot = wrap.querySelector('.lot-picker-recent-slot');
    if (recentIndex && recentSlot) {
      const material = {
        rawMaterialId: wrap.dataset.rawMaterialId || null,
        name: wrap.dataset.materialName || input.getAttribute('aria-label')?.split(' — ')[1] || '',
      };
      const recent = recentLotsFor(recentIndex, material, 4);
      if (recent.length) {
        recentSlot.innerHTML = `
          <div class="lot-picker-recent">
            <span class="lot-picker-recent-label">אחרונים:</span>
            ${recent.map((r) => `<button type="button" class="lot-picker-chip" data-code="${escapeAttr(r.code)}" dir="ltr">${escapeHtml(r.code)}</button>`).join('')}
          </div>`;
        recentSlot.querySelectorAll('.lot-picker-chip').forEach((chip) => {
          chip.addEventListener('click', () => setInputValue(input, chip.dataset.code));
        });
      }
    }

    // 🏷 מופיע רק כשיש מספר מנה וחומר ידוע — ומדפיס בלי לשנות את הרישום
    const labelBtn = wrap.querySelector('.lot-picker-label-btn');
    // בטבלת התזרים הצפופה הכפתור יושב ליד הכמות, כדי לא לקצר את שדה המנה
    const lotCells = wrap.closest('.pm-lots-cells');
    const nameCell = lotCells?.parentElement?.querySelector('.pm-lots-name');
    if (labelBtn && nameCell && lotCells.querySelector('.lot-picker-field') === wrap) {
      nameCell.querySelector('.lot-picker-label-btn')?.remove();
      nameCell.appendChild(labelBtn);
    }
    const labelName = wrap.dataset.materialName || input.getAttribute('aria-label')?.split(' — ')[1] || '';
    const showLabelBtn = () => {
      if (labelBtn) labelBtn.hidden = !input.value.trim() || !(wrap.dataset.rawMaterialId || labelName);
    };
    input.addEventListener('input', showLabelBtn);
    // סורק ידני מקליד את כל הקישור שבמדבקה — נשאר רק מספר המנה, לפני שהשדה נשמר
    wrap.addEventListener('change', (e) => {
      if (e.target === input && lotFromScan(input.value) !== input.value.trim()) input.value = lotFromScan(input.value);
    }, true);
    showLabelBtn();
    let lotDates = new Map();
    const markExpired = () => {
      const code = input.value.trim();
      const day = expiryOf(code) || lotDates.get(code) || '';
      input.classList.toggle('lot-expired', !!day && day < todayISO());
      input.title = day && day < todayISO() ? 'פג תוקף' : '';
    };
    input.addEventListener('input', markExpired);
    markExpired();
    bindExpiryDate(wrap, input);
    labelBtn?.addEventListener('click', async () => {
      try {
        const { openMaterialLabel } = await import('./material-label.js?v=818');
        await openMaterialLabel({
          rawMaterialId: wrap.dataset.rawMaterialId || null, name: labelName, code: input.value.trim(),
        });
      } catch (err) { showToast(err.message || 'פתיחת המדבקה נכשלה'); }
    });

    wrap.querySelector('.lot-picker-scan-btn')?.addEventListener('click', () => {
      openBarcodeScanner({
        photo: { allowExpiry: !!wrap.querySelector('.lot-picker-exp-date') },
        onDecode: (text) => {
          if (!input.isConnected) { showToast(`המסך התרענן. מספר המנה: ${text} — סרוק שוב`); return; }
          setInputValue(input, text);
          showToast(`נרשם: ${text}`);
        },
      });
    });

    const rawMaterialId = wrap.dataset.rawMaterialId ? Number(wrap.dataset.rawMaterialId) : null;
    const slot = wrap.querySelector('.lot-picker-active-select-slot');
    if (!(rawMaterialId || wrap.dataset.materialName) || !slot || !listLotsForMaterial) continue;

    try {
      // מסודר לפי תוקף — הקרוב ביותר ראשון
      // חומר בלי מספר מנה מופיע לפי התוקף שלו («תוקף 25.12.2026»)
      const lots = (await listLotsForMaterial({ rawMaterialId, name: wrap.dataset.materialName }))
        .filter((l) => stockLotRef(l));
      lotDates = new Map(lots.filter((l) => l.expiresAt).map((l) => [stockLotRef(l), l.expiresAt]));
      markExpired();
      if (!lots.length) continue;
      const expLabel = (l) => (l.expiresAt && String(l.packagingBatchNumber || '').trim() ? ` · תוקף ${l.expiresAt.split('-').reverse().join('.')}` : '');
      const suggest = wrap.dataset.suggestEarliest === '1' && !String(input.value || '').trim() ? lots[0] : null;
      slot.innerHTML = `
        <select class="lot-picker-active-select">
          <option value="">בחר ממנות פעילות...</option>
          ${lots.map((l) => `<option value="${escapeAttr(stockLotRef(l))}" ${suggest === l ? 'selected' : ''}>${escapeHtml(stockLotRef(l))}${expLabel(l)} · נותרו ${formatDecimal(l.qtyOnHand)}${l.unit ? ` ${escapeHtml(l.unit)}` : ''}${l.supplierName ? ` · ${escapeHtml(l.supplierName)}` : ''}</option>`).join('')}
        </select>
        ${suggest ? '<p class="form-hint lot-picker-suggest-hint">הוצע אוטומטית: התוקף הקרוב ביותר</p>' : ''}`;
      if (suggest) {
        // ברירת מחדל בלי לשמור מיד: נשמר רק כששומרים את השלב
        input.value = stockLotRef(suggest);
        input.classList.add('lot-suggested');
        markExpired();
        showLabelBtn();
      }
      slot.querySelector('.lot-picker-active-select')?.addEventListener('change', (e) => {
        slot.querySelector('.lot-picker-suggest-hint')?.remove();
        input.classList.remove('lot-suggested');
        setInputValue(input, e.target.value);
      });
      input.addEventListener('input', () => {
        slot.querySelector('.lot-picker-suggest-hint')?.remove();
        input.classList.remove('lot-suggested');
      }, { once: true });
    } catch { /* best-effort — scan/manual entry still work */ }
  }
}
