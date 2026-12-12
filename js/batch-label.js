/**
 * מדבקת אצווה 100×70 מ״מ: שם, תאריך ייצור / תפוגה, מספר אצווה, ברקוד QR לדף האצווה.
 * יצוא: תמונה (PNG, עובד בכל מדפסת) + קובץ ezpx לתוכנת GoLabel (GoDEX).
 */

export const LABEL_WIDTH_MM = 100;
export const LABEL_HEIGHT_MM = 70;
const DOTS_PER_MM = 8; // 203dpi — רזולוציה של מדפסות GoDEX רגילות

function pad2(n) {
  return String(n).padStart(2, '0');
}

/** YYYY-MM-DD → DD/MM/YYYY */
export function labelDate(iso) {
  const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
}

/** תאריך תפוגה לפי חיי מדף של המוצר ({value, unit: day|month|year}). */
export function labelExpiryISO(prodISO, shelf) {
  const m = String(prodISO || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  const value = Math.floor(Number(shelf?.value));
  if (!m || !(value > 0) || !['day', 'month', 'year'].includes(shelf?.unit)) return '';
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12);
  if (shelf.unit === 'day') d.setDate(d.getDate() + value);
  if (shelf.unit === 'month') d.setMonth(d.getMonth() + value);
  if (shelf.unit === 'year') d.setFullYear(d.getFullYear() + value);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

/**
 * פרטי המדבקות לאצווה: מדבקה לכל מוצר שנבחר, או אחת לחומר בתהליך / בלי מוצר.
 * @param {object} run
 * @param {{ products?: Array<{name:string, shelf?:{value:number,unit:string}, allergens?: string}>, url?: string, isProcess?: boolean }} opts
 */
export function buildBatchLabels(run, { products = [], url = '', isProcess = false } = {}) {
  const flowName = String(run?.flowName || (isProcess ? 'חומר בתהליך' : 'תזרים')).trim();
  const batch = String(run?.processBatchCode || run?.batchNumber || '').trim();
  const prodISO = String(run?.date || run?.startedAt || '').slice(0, 10);
  const base = { flowName, batch, prodDate: labelDate(prodISO), url };
  if (isProcess || !products.length) {
    return [{ ...base, title: flowName, subtitle: '', expiry: labelDate(String(run?.expiresAt || '').slice(0, 10)) }];
  }
  return products.map((p) => ({
    ...base,
    title: String(p.name || '').trim() || flowName,
    subtitle: flowName,
    expiry: labelDate(labelExpiryISO(prodISO, p.shelf)),
    allergens: String(p.allergens || '').trim(),
    mayContain: String(p.mayContain || '').trim(),
  }));
}

export function labelFileBase(label) {
  const safe = (s) => String(s || '').replace(/[\\/:*?"<>|\s]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
  return ['label', safe(label.batch), safe(label.title)].filter(Boolean).join('_').slice(0, 80);
}

function xmlEsc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

/**
 * קובץ ezpx (XML) למדבקה אחת — 100×70, טקסט בעברית מיושר לימין, QR בצד שמאל.
 * המבנה נבנה בלי תבנית רשמית של GoLabel; אחרי בדיקה מול GoLabel אמיתי
 * מעדכנים כאן לפי קובץ שנשמר בתוכנה.
 */
/** שורת האלרגנים ב-ezpx: עד 2 שורות קצרות כדי שלא תחרוג מהרוחב */
export function allergenEzpxLines(text, y0 = 37) {
  const t = String(text || '').trim();
  if (!t) return [];
  if (t.length <= 30) return [{ y: y0 + 1.5, size: 3, bold: true, text: t }];
  const words = t.split(/\s+/);
  let first = '';
  while (words.length && `${first} ${words[0]}`.trim().length <= 30) first = `${first} ${words.shift()}`.trim();
  return [
    { y: y0, size: 2.6, bold: true, text: first },
    { y: y0 + 3.3, size: 2.6, bold: true, text: words.join(' ') },
  ];
}

export function buildEzpx(label) {
  const mm = (v) => Math.round(v * DOTS_PER_MM);
  const lines = [
    { y: 6, size: 6, bold: true, text: label.title },
    label.subtitle ? { y: 15, size: 3.2, bold: false, text: label.subtitle } : null,
    { y: 24, size: 4, bold: false, text: `תאריך ייצור: ${label.prodDate || '—'}` },
    label.expiry ? { y: 32, size: 4, bold: true, text: `תאריך תפוגה: ${label.expiry}` } : null,
    ...allergenEzpxLines(label.allergens),
    ...allergenEzpxLines(label.mayContain, 43.6),
    { y: label.mayContain ? 51 : 44, size: 7, bold: true, text: `אצווה ${label.batch || '—'}` },
  ].filter(Boolean);
  const textObjects = lines.map((l, i) => `
      <Object Type="Text" Name="Text${i + 1}">
        <Position X="${mm(46)}" Y="${mm(l.y)}" Width="${mm(51)}" Height="${mm(l.size * 1.6)}" Rotation="0" />
        <Font Name="Arial" Height="${mm(l.size)}" Bold="${l.bold ? 'true' : 'false'}" />
        <Alignment Horizontal="Right" RightToLeft="true" />
        <Data>${xmlEsc(l.text)}</Data>
      </Object>`).join('');
  const qr = label.url ? `
      <Object Type="Barcode" Name="QRCode1">
        <Position X="${mm(4)}" Y="${mm(10)}" Width="${mm(38)}" Height="${mm(38)}" Rotation="0" />
        <Barcode Symbology="QRCode" ErrorCorrection="M" ModuleSize="4" />
        <Data>${xmlEsc(label.url)}</Data>
      </Object>
      <Object Type="Text" Name="QRCaption">
        <Position X="${mm(4)}" Y="${mm(50)}" Width="${mm(38)}" Height="${mm(5)}" Rotation="0" />
        <Font Name="Arial" Height="${mm(3)}" Bold="false" />
        <Alignment Horizontal="Center" RightToLeft="true" />
        <Data>סרקו לפרטי האצווה</Data>
      </Object>` : '';
  return `<?xml version="1.0" encoding="utf-8"?>
<GoLabel Version="2.0" Application="yitzur">
  <Label Name="${xmlEsc(labelFileBase(label))}">
    <Setup Unit="mm" Width="${LABEL_WIDTH_MM}" Height="${LABEL_HEIGHT_MM}" Dpi="203" Gap="3" Darkness="10" Speed="4" Copies="1" Orientation="Landscape" />
    <Objects>${textObjects}${qr}
    </Objects>
  </Label>
</GoLabel>
`;
}

function fitFont(ctx, text, maxWidth, size, weight) {
  let s = size;
  ctx.font = `${weight} ${s}px Arial, "Segoe UI", sans-serif`;
  while (s > 14 && ctx.measureText(text).width > maxWidth) {
    s -= 2;
    ctx.font = `${weight} ${s}px Arial, "Segoe UI", sans-serif`;
  }
  return s;
}

/** פיצול טקסט לשורות לפי רוחב */
function wrapText(ctx, text, maxWidth, size, weight) {
  ctx.font = `${weight} ${size}px Arial, "Segoe UI", sans-serif`;
  const words = String(text || '').split(/\s+/).filter(Boolean);
  const lines = [];
  let cur = '';
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w;
    if (cur && ctx.measureText(next).width > maxWidth) {
      lines.push(cur);
      cur = w;
    } else cur = next;
  }
  if (cur) lines.push(cur);
  return lines;
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('טעינת ברקוד נכשלה'));
    img.src = src;
  });
}

/** ציור המדבקה על canvas ב-203dpi (800×560 פיקסלים). */
export async function renderLabelCanvas(label, qrDataUrl = '') {
  const W = LABEL_WIDTH_MM * DOTS_PER_MM;
  const H = LABEL_HEIGHT_MM * DOTS_PER_MM;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#000';
  ctx.direction = 'rtl';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'top';

  const right = W - 28;
  const textWidth = qrDataUrl ? W - 28 - 360 : W - 56;
  let y = 30;
  const titleSize = fitFont(ctx, label.title, textWidth, 52, 'bold');
  ctx.fillText(label.title, right, y, textWidth);
  y += titleSize + 12;
  if (label.subtitle) {
    fitFont(ctx, label.subtitle, textWidth, 26, 'normal');
    ctx.fillText(label.subtitle, right, y, textWidth);
    y += 40;
  }
  y += 8;
  fitFont(ctx, `תאריך ייצור: ${label.prodDate || '—'}`, textWidth, 32, 'normal');
  ctx.fillText(`תאריך ייצור: ${label.prodDate || '—'}`, right, y, textWidth);
  y += 46;
  if (label.expiry) {
    fitFont(ctx, `תאריך תפוגה: ${label.expiry}`, textWidth, 32, 'bold');
    ctx.fillText(`תאריך תפוגה: ${label.expiry}`, right, y, textWidth);
    y += 46;
  }
  if (label.allergens) {
    y += 4;
    for (const line of wrapText(ctx, label.allergens, textWidth, 32, 'bold').slice(0, 2)) {
      ctx.fillText(line, right, y, textWidth);
      y += 40;
    }
  }
  if (label.mayContain) {
    y += 2;
    for (const line of wrapText(ctx, label.mayContain, textWidth, 28, 'bold').slice(0, 2)) {
      ctx.fillText(line, right, y, textWidth);
      y += 36;
    }
  }
  const batchText = `אצווה ${label.batch || '—'}`;
  fitFont(ctx, batchText, textWidth, 60, 'bold');
  ctx.fillText(batchText, right, H - 100, textWidth);

  if (qrDataUrl) {
    const img = await loadImage(qrDataUrl);
    const size = 312;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(img, 28, 40, size, size);
    ctx.textAlign = 'center';
    ctx.font = 'normal 22px Arial, sans-serif';
    ctx.fillText('סרקו לפרטי האצווה', 28 + size / 2, 40 + size + 12);
  }
  ctx.strokeStyle = '#000';
  ctx.lineWidth = 3;
  ctx.strokeRect(6, 6, W - 12, H - 12);
  return canvas;
}

export function canvasToPngBlob(canvas) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('יצירת תמונה נכשלה'))), 'image/png');
  });
}

/** שיתוף קבצים (וואטסאפ / מייל / AirDrop), ואם אין שיתוף במכשיר — הורדה. */
export async function shareOrDownloadFiles(files, { title = 'מדבקות אצווה' } = {}) {
  if (navigator.canShare && navigator.canShare({ files })) {
    try {
      await navigator.share({ files, title });
      return 'shared';
    } catch (err) {
      if (err?.name === 'AbortError') return 'cancelled';
    }
  }
  for (const file of files) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(file);
    a.download = file.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  return 'downloaded';
}

/** הדפסה ישירה בגודל 100×70 מ״מ (מדפסת מדבקות דרך מנהל ההתקן). */
export function printLabelImages(dataUrls) {
  const frame = document.createElement('iframe');
  frame.style.cssText = 'position:fixed;width:0;height:0;border:0;left:-9999px';
  document.body.appendChild(frame);
  const doc = frame.contentDocument;
  doc.open();
  doc.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><style>
    @page { size: ${LABEL_WIDTH_MM}mm ${LABEL_HEIGHT_MM}mm; margin: 0; }
    html, body { margin: 0; padding: 0; }
    img { display: block; width: ${LABEL_WIDTH_MM}mm; height: ${LABEL_HEIGHT_MM}mm; page-break-after: always; }
    img:last-child { page-break-after: auto; }
  </style></head><body>${dataUrls.map((u) => `<img src="${u}">`).join('')}</body></html>`);
  doc.close();
  const go = () => {
    frame.contentWindow.focus();
    frame.contentWindow.print();
    setTimeout(() => frame.remove(), 60000);
  };
  const imgs = [...doc.images];
  Promise.all(imgs.map((img) => (img.complete ? null : new Promise((r) => { img.onload = r; img.onerror = r; })))).then(go);
}
