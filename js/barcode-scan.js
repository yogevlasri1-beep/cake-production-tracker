import { lotFromScan } from './lot-link.js?v=802';
import { escapeAttr, escapeHtml, showToast, stockLotRef } from './utils.js?v=802';

let zxingLoadPromise = null;

export function loadZXing() {
  if (window.ZXing) return Promise.resolve(window.ZXing);
  if (!zxingLoadPromise) {
    zxingLoadPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = new URL('./vendor/zxing.min.js?v=802', import.meta.url).href;
      script.onload = () => (window.ZXing ? resolve(window.ZXing) : reject(new Error('ZXing לא נטען')));
      script.onerror = () => reject(new Error('טעינת ספריית הסריקה נכשלה'));
      document.head.appendChild(script);
    });
  }
  return zxingLoadPromise;
}

function stopStream(stream) {
  if (!stream) return;
  stream.getTracks().forEach((track) => {
    try { track.stop(); } catch { /* ignore */ }
  });
}

function cameraErrorMessage(err) {
  if (err?.name === 'NotAllowedError') return 'אין הרשאת מצלמה — אשר גישה בהגדרות הדפדפן';
  if (err?.name === 'NotFoundError') return 'לא נמצאה מצלמה במכשיר';
  return 'שגיאה בפתיחת המצלמה';
}

/** ברקוד מוצר (EAN / UPC) מזהה את המוצר ולא את המנה */
const isProductBarcode = (format) => /^(ean|upc)_/i.test(String(format || ''));

/** מה שנקרא מתמונת מדבקה → מה שנרשם בשדה המנה. allowExpiry: בלי מספר מנה נרשם התוקף, כמו במחסן */
export function lotFromLabel({ label = {}, barcodeFromImage = '' } = {}, { allowExpiry = false } = {}) {
  const linked = lotFromScan(barcodeFromImage);
  if (barcodeFromImage && linked !== barcodeFromImage) return linked; // המדבקה שלנו
  if (label.lot) return label.lot;
  return allowExpiry ? stockLotRef({ expiresAt: label.expiresAt, productionDate: label.productionDate }) : '';
}

/**
 * סורק במצלמה, בשכבה מעל המסך — הטופס שמתחת נשאר כמו שהוא.
 * ברקוד / QR נקלט לבד. עם photo יש גם «צלם»: קוראים את המדבקה, והעובד מאשר לפני שנרשם.
 * @param {object} [opts]
 * @param {(text: string) => void} [opts.onDecode] נקרא פעם אחת, אחרי שהסורק נסגר
 * @param {string} [opts.title]
 * @param {string} [opts.hint]
 * @param {{ allowExpiry?: boolean }|null} [opts.photo] צילום מדבקה למספר מנה
 */
export async function openBarcodeScanner({
  onDecode,
  title = '📷 סריקת מספר מנה',
  hint = 'כוון את המצלמה לקוד',
  photo = null,
} = {}) {
  if (document.querySelector('.barcode-scan-overlay')) return;
  let stream = null;
  let closed = false;
  let paused = false; // בזמן קריאת תמונה ואישור לא קולטים ברקוד חי
  let zxingReader = null;
  let photoUrl = '';

  const el = document.createElement('div');
  el.className = 'modal-overlay barcode-scan-overlay';
  el.innerHTML = `
    <div class="modal" role="dialog" aria-modal="true" aria-label="${escapeAttr(title)}">
      <div class="modal-header"><h2>${escapeHtml(title)}</h2><button type="button" class="modal-close" data-scan="close" aria-label="סגור">×</button></div>
      <div class="modal-body">
        <div class="barcode-scan-live">
          <div class="barcode-scan-video-wrap"><video autoplay playsinline muted></video></div>
          <p class="form-hint barcode-scan-status" role="status">מפעיל מצלמה...</p>
          ${photo ? `<button type="button" class="btn btn-primary" data-scan="shoot" disabled>📷 צלם מדבקה</button>
          <label class="btn btn-secondary">🖼 מצלמת הטלפון / גלריה<input type="file" accept="image/*" hidden></label>` : ''}
        </div>
        <div class="barcode-scan-result" hidden></div>
      </div>
      <div class="modal-footer"><button type="button" class="btn btn-secondary" data-scan="close">${photo ? 'סגור' : 'הקלד ידנית במקום'}</button></div>
    </div>`;
  document.body.append(el);
  const $ = (sel) => el.querySelector(sel);
  const video = $('video');
  const live = $('.barcode-scan-live');
  const result = $('.barcode-scan-result');
  const shoot = $('[data-scan="shoot"]');
  const setStatus = (text) => { $('.barcode-scan-status').textContent = text; };

  const close = () => {
    if (closed) return;
    closed = true;
    stopStream(stream);
    try { zxingReader?.reset(); } catch { /* ignore */ }
    if (photoUrl) URL.revokeObjectURL(photoUrl);
    window.removeEventListener('hashchange', close);
    window.removeEventListener('popstate', close);
    el.remove();
  };
  window.addEventListener('hashchange', close);
  window.addEventListener('popstate', close);

  const finish = (text) => {
    if (closed || !text) return;
    close();
    onDecode?.(text);
  };
  const onCode = (text, format) => {
    if (closed || paused || !text) return;
    if (photo && isProductBarcode(format)) {
      setStatus('זה ברקוד של המוצר, לא מספר מנה. צלם את המדבקה.');
      return;
    }
    finish(lotFromScan(text));
  };

  const backToLive = () => {
    paused = false;
    result.hidden = true;
    live.hidden = false;
    video.play?.().catch(() => {});
  };

  async function readPhoto(file) {
    if (closed || paused || !file) return;
    paused = true;
    if (photoUrl) URL.revokeObjectURL(photoUrl);
    photoUrl = URL.createObjectURL(file);
    live.hidden = true;
    result.hidden = false;
    result.innerHTML = `<img src="${photoUrl}" alt="המדבקה שצולמה"><p class="form-hint" role="status">קורא את המדבקה...</p>`;
    let read = {};
    try {
      const { readLabel } = await import('./label-scan.js?v=802');
      read = await readLabel(file);
    } catch (err) { read = { error: err.message || 'הקריאה נכשלה' }; }
    if (closed) return;
    const value = lotFromLabel(read, photo);
    const label = read.label || {};
    const facts = [label.productName && `על המדבקה: ${label.productName}`,
      label.expiresAt && `תוקף ${label.expiresAt.split('-').reverse().join('.')}`].filter(Boolean).join(' · ');
    let note = 'משווים למדבקה, ואז מאשרים.';
    if (!value) note = read.error ? `לא הצלחנו לקרוא (${read.error}). אפשר להקליד מהתמונה.` : 'לא נמצא מספר מנה. אפשר להקליד מהתמונה או לצלם מקרוב.';
    else if (/^(תוקף|ייצור) /.test(value)) note = 'לא נמצא מספר מנה, אז נרשם התאריך. משווים למדבקה, ואז מאשרים.';
    result.innerHTML = `
      <img src="${photoUrl}" alt="המדבקה שצולמה">
      ${facts ? `<p class="form-hint">${escapeHtml(facts)}</p>` : ''}
      <label class="form-group">מספר מנה<input type="text" maxlength="80" autocomplete="off" dir="auto" value="${escapeAttr(value)}"></label>
      <p class="form-hint">${escapeHtml(note)}</p>
      <div class="barcode-scan-actions">
        <button type="button" class="btn btn-primary" data-scan="use">✓ אשר</button>
        <button type="button" class="btn btn-secondary" data-scan="again">צלם שוב</button>
      </div>`;
  }

  el.addEventListener('click', (e) => {
    if (e.target === el) { close(); return; }
    const act = e.target.closest('[data-scan]')?.dataset.scan;
    if (act === 'close') close();
    if (act === 'again') backToLive();
    if (act === 'use') {
      const value = result.querySelector('input').value.trim();
      if (value) finish(lotFromScan(value));
      else showToast('הקלד מספר מנה');
    }
    if (act === 'shoot' && video.videoWidth) {
      const canvas = document.createElement('canvas');
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      canvas.getContext('2d').drawImage(video, 0, 0);
      canvas.toBlob((blob) => {
        if (blob) readPhoto(new File([blob], 'label.jpg', { type: 'image/jpeg' }));
        else showToast('הצילום נכשל, נסה שוב');
      }, 'image/jpeg', 0.92);
    }
  });
  $('input[type="file"]')?.addEventListener('change', (e) => {
    const [file] = e.target.files || [];
    e.target.value = '';
    readPhoto(file);
  });

  try {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('no-camera');
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
      audio: false,
    });
    if (closed) { stopStream(stream); return; } // נסגר בזמן בקשת ההרשאה
    video.srcObject = stream;
    await video.play();
  } catch (err) {
    if (closed) return;
    stopStream(stream);
    $('.barcode-scan-video-wrap').hidden = true;
    if (shoot) shoot.hidden = true;
    setStatus(photo ? `${cameraErrorMessage(err)}. אפשר לצלם בכפתור למטה.` : cameraErrorMessage(err));
    return;
  }
  if (closed) return;
  if (shoot) shoot.disabled = false;
  const ready = photo ? 'ברקוד או QR נקלט לבד. מדבקה עם טקסט: מצלמים.' : hint;

  if ('BarcodeDetector' in window) {
    try {
      const formats = await window.BarcodeDetector.getSupportedFormats();
      if (!formats.length) throw new Error('no-formats');
      const detector = new window.BarcodeDetector({ formats });
      setStatus(ready);
      const tick = async () => {
        if (closed) return;
        if (!paused) {
          try {
            const codes = await detector.detect(video);
            const code = codes.find((c) => !photo || !isProductBarcode(c.format)) || codes[0];
            if (code) onCode(code.rawValue, code.format);
          } catch { /* keep trying */ }
        }
        if (!closed) setTimeout(tick, 150);
      };
      tick();
      return;
    } catch { /* fall through to ZXing */ }
  }

  if (!photo) setStatus('טוען מנוע סריקה...');
  try {
    const ZXing = await loadZXing();
    if (closed) return;
    zxingReader = new ZXing.BrowserMultiFormatReader();
    zxingReader.timeBetweenDecodingAttempts = 150;
    setStatus(ready);
    // הווידאו כבר מנגן. decodeFromVideoElementContinuously מחכה לאירוע playing שכבר עבר, ואז לא סורק לעולם
    zxingReader.decodeContinuously(video, (res) => {
      if (res) onCode(res.getText(), ZXing.BarcodeFormat[res.getBarcodeFormat()]);
    });
  } catch {
    if (!closed) setStatus(photo ? 'ברקוד לא זמין כרגע. אפשר לצלם את המדבקה.' : 'טעינת מנוע הסריקה נכשלה — הקלד ידנית');
  }
}
