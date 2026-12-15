/**
 * מדבקת אצווה 100×80 מ״מ: שם, תאריך ייצור / תפוגה, מספר אצווה, ברקוד QR לדף האצווה.
 * יצוא: תמונה (PNG, עובד בכל מדפסת) + קובץ ezpx לתוכנת GoLabel (GoDEX).
 */

export const LABEL_WIDTH_MM = 100;
export const LABEL_HEIGHT_MM = 80; // גליל המדבקות אצל יוגב: 100×80 (לפי GoLabel)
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

/** שורת האלרגנים בתמונה/ezpx: עד 2 שורות קצרות כדי שלא תחרוג מהרוחב */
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

/*
 * ezpx אמיתי של GoLabel (QLabelSDK) — לפי קובץ שנשמר בתוכנה אצל יוגב (מדפסת GoDEX ZX420i, 203dpi).
 * מבנה: <PrintJob><Label>…<qlabel> צורות GraphicShape </qlabel>…</Label><Setup …/>…</PrintJob>.
 * מיקומים ביחידות נקודה (8 לכל מ״מ). גופן David בעברית, כמו בתבנית שלו.
 * ברקוד QR (כתובת דף האצווה) — לפי קובץ דוגמה עם QR ששמר יוגב ב-GoLabel (15.12): צורה QRCode,
 * Multiple=5 → 185 נקודות. ממוקם משמאל, ברווח הריק שבין הטקסטים לשורת האצווה, כדי שלא יעלה על טקסט.
 */
const CRLF = '\r\n';

function nilList(tag, count, inner) {
  return `      <${tag}>${CRLF}${Array.from({ length: count }, () => `        ${inner}`).join(CRLF)}${CRLF}      </${tag}>`;
}

/** גובה שורה בנקודות לפי גודל גופן (כמו ב-GoLabel: David 9→20, 18→51, 20→57) */
function lineHeightDots(pt) {
  return Math.round(pt * 2.83);
}

function ezpxTextShape({ id, x, y, width, lines = 1, pt, bold, text }) {
  const font = `David,${pt}${bold ? ',B' : ''}&#xD;&#xA;`;
  const lh = lineHeightDots(pt);
  const height = lh * lines + 4;
  const t = xmlEsc(text);
  return [
    `      <GraphicShape xsi:type="WindowTextBox" Style="Cross" IsPrint="true" PageAlignment="None" Locked="false" bStroke="true" bFill="true" Direction="Angle0" X="${x}" Y="${y}" Alignment="Left" AlignPointX="${x}" AlignPointY="${y}" FontScript="Hebrew" FontCmd="${font}" LineSpacing="Single" LineHeight="${lh}" Multiple="10" DotBeforePara="0" DotAfterPara="0" FontWidth="24" BTrueType="true" GFontCmd="${font}">`,
    '        <qHitOnCircumferance>false</qHitOnCircumferance>',
    '        <Selected>false</Selected>',
    '        <iBackground_color>4294967295</iBackground_color>',
    `        <Id>${id}</Id>`,
    `        <ItemLabel>WindowTe${String(id).padStart(5, '0')}</ItemLabel>`,
    '        <ObjectDrawMode>FW</ObjectDrawMode>',
    '        <Name>W</Name>',
    '        <ReplaceInfoItems />',
    '        <FormatType>None</FormatType>',
    '        <P1 />',
    '        <P2 />',
    '        <P3 />',
    '        <P4 />',
    '        <DataField>None</DataField>',
    '        <Prompt>None</Prompt>',
    `        <BoundRectWidth>${width}</BoundRectWidth>`,
    `        <DispData>${t}</DispData>`,
    '        <bRemovePreZeroAndEmpty>false</bRemovePreZeroAndEmpty>',
    `        <Data>${t}</Data>`,
    `        <BoundRectHeight>${height}</BoundRectHeight>`,
    '        <BoundRect>',
    '          <Location>',
    `            <X>${x}</X>`,
    `            <Y>${y}</Y>`,
    '          </Location>',
    '          <Size>',
    `            <Width>${width}</Width>`,
    `            <Height>${height}</Height>`,
    '          </Size>',
    `          <X>${x}</X>`,
    `          <Y>${y}</Y>`,
    `          <Width>${width}</Width>`,
    `          <Height>${height}</Height>`,
    '        </BoundRect>',
    '        <SplitDataByAI>false</SplitDataByAI>',
    '        <WrapMode>WordWrap</WrapMode>',
    '        <TextSpace>0</TextSpace>',
    '      </GraphicShape>',
  ].join(CRLF);
}

function ezpxRectShape({ id, x, y, width, height, stroke = 4 }) {
  return [
    `      <GraphicShape xsi:type="QRectangle" Style="Cross" IsPrint="true" PageAlignment="None" Locked="false" bStroke="true" bFill="true" Direction="Angle0" X="${x}" Y="${y}" Alignment="Left" AlignPointX="${x}" AlignPointY="${y}">`,
    '        <qHitOnCircumferance>false</qHitOnCircumferance>',
    '        <Selected>false</Selected>',
    '        <iBackground_color>4294967295</iBackground_color>',
    `        <Id>${id}</Id>`,
    `        <ItemLabel>None${id}</ItemLabel>`,
    '        <ObjectDrawMode>FW</ObjectDrawMode>',
    '        <Name>R</Name>',
    `        <Height>${height}</Height>`,
    `        <HStroke>${stroke}</HStroke>`,
    `        <VStroke>${stroke}</VStroke>`,
    `        <Width>${width}</Width>`,
    '      </GraphicShape>',
  ].join(CRLF);
}

/** ברקוד QR כמו שנשמר ב-GoLabel (QLabelSDK), כולל MultiLineCaption מוסתר (CaptionAlignment="None") */
function ezpxQrShape({ id, x, y, size, data }) {
  const d = xmlEsc(data);
  const rect = (pad, w, h, px, py) => [
    `${pad}<BoundRect>`,
    `${pad}  <Location>`,
    `${pad}    <X>${px}</X>`,
    `${pad}    <Y>${py}</Y>`,
    `${pad}  </Location>`,
    `${pad}  <Size>`,
    `${pad}    <Width>${w}</Width>`,
    `${pad}    <Height>${h}</Height>`,
    `${pad}  </Size>`,
    `${pad}  <X>${px}</X>`,
    `${pad}  <Y>${py}</Y>`,
    `${pad}  <Width>${w}</Width>`,
    `${pad}  <Height>${h}</Height>`,
    `${pad}</BoundRect>`,
  ];
  return [
    `      <GraphicShape xsi:type="QRCode" Style="Cross" IsPrint="true" PageAlignment="None" Locked="false" bStroke="true" bFill="true" Direction="Angle0" X="${x}" Y="${y}" Alignment="Center" AlignPointX="${x}" AlignPointY="${y}" FontScript="Default" bSingleLine="false" CaptionWidth="150" bGS1="false" CaptionAlignment="None" FontCmd="Arial,12&#xD;&#xA;" Mode="Auto" Type="2" ErrorCorrectionLevel="77" QrcodeVersion="0" Mask="8" Multiple="5" IsUTF8="true" CodePage="0">`,
    '        <qHitOnCircumferance>false</qHitOnCircumferance>',
    '        <Selected>false</Selected>',
    '        <iBackground_color>4294967295</iBackground_color>',
    `        <Id>${id}</Id>`,
    `        <ItemLabel>QRCode_${id}</ItemLabel>`,
    '        <ObjectDrawMode>FW</ObjectDrawMode>',
    '        <Name>W</Name>',
    '        <ReplaceInfoItems />',
    '        <FormatType>None</FormatType>',
    '        <P1 />',
    '        <P2 />',
    '        <P3 />',
    '        <P4 />',
    '        <DataField>None</DataField>',
    '        <Prompt>None</Prompt>',
    `        <BoundRectWidth>${size}</BoundRectWidth>`,
    `        <DispData>${d}</DispData>`,
    '        <bRemovePreZeroAndEmpty>false</bRemovePreZeroAndEmpty>',
    `        <Data>${d}</Data>`,
    `        <BoundRectHeight>${size}</BoundRectHeight>`,
    ...rect('        ', size, size, x, y),
    '        <BLegacy>true</BLegacy>',
    '        <MultiLineCaption Style="Cross" IsPrint="true" PageAlignment="None" Locked="false" bStroke="true" bFill="true" Direction="Angle0" Alignment="Left" AlignPointX="0" AlignPointY="0" FontScript="Default" FontCmd="Microsoft Sans Serif,24&#xD;&#xA;" LineSpacing="Single" LineHeight="0" Multiple="10" DotBeforePara="0" DotAfterPara="0" FontWidth="24" BTrueType="true">',
    '          <qHitOnCircumferance>false</qHitOnCircumferance>',
    '          <Selected>false</Selected>',
    '          <iBackground_color>4294967295</iBackground_color>',
    `          <Id>${id + 1}</Id>`,
    `          <ItemLabel>W${id + 1}</ItemLabel>`,
    '          <ObjectDrawMode>FW</ObjectDrawMode>',
    '          <Name>W</Name>',
    '          <ReplaceInfoItems />',
    '          <FormatType>None</FormatType>',
    '          <P1 />',
    '          <P2 />',
    '          <P3 />',
    '          <P4 />',
    '          <DataField>None</DataField>',
    '          <Prompt>None</Prompt>',
    '          <BoundRectWidth>100.1</BoundRectWidth>',
    `          <DispData>${d}</DispData>`,
    '          <bRemovePreZeroAndEmpty>false</bRemovePreZeroAndEmpty>',
    `          <Data>${d}</Data>`,
    '          <BoundRectHeight>100.3</BoundRectHeight>',
    ...rect('          ', 100.1, 100.3, 0, 0),
    '          <SplitDataByAI>false</SplitDataByAI>',
    '          <WrapMode>WordWrap</WrapMode>',
    '          <TextSpace>0</TextSpace>',
    '        </MultiLineCaption>',
    '        <bWrapBarCodeWidth>false</bWrapBarCodeWidth>',
    '      </GraphicShape>',
  ].join(CRLF);
}

/** גובה תיבת טקסט בנקודות (כמו ב-ezpxTextShape) */
function ezpxTextHeight(t) {
  return lineHeightDots(t.pt) * (t.lines || 1) + 4;
}

/**
 * מיקום ה-QR ב-ezpx (נקודות): משמאל, באמצע הרווח שבין הטקסט האחרון לשורת האצווה.
 * גם במדבקה הכי מלאה (תפוגה + 2 שורות אלרגנים + 2 שורות «עלול להכיל») נשאר רווח של ~198 נקודות.
 * בלי כתובת (האצווה עוד לא בענן) — אין QR.
 */
export function ezpxQrLayout(label) {
  if (!String(label?.url || '').trim()) return null;
  const size = 185;
  const items = ezpxTextLayout(label);
  const batch = items[items.length - 1];
  const rest = items.slice(0, -1);
  const top = rest.length ? Math.max(...rest.map((t) => t.y + ezpxTextHeight(t))) : 22;
  const y = top + Math.max(4, Math.floor((batch.y - top - size) / 2));
  return { x: 32, y, size, data: String(label.url).trim() };
}

/** רשימת הטקסטים במדבקה (משותף ל-ezpx ולבדיקות) — y ו-pt ביחידות GoLabel */
export function ezpxTextLayout(label) {
  const W = LABEL_WIDTH_MM * DOTS_PER_MM;
  const H = LABEL_HEIGHT_MM * DOTS_PER_MM;
  const x = 24;
  const width = W - 48;
  const items = [];
  let y = 22;
  const push = (pt, bold, text, lines = 1, gap = 8) => {
    if (!String(text || '').trim()) return;
    items.push({ x, y, width, pt, bold, text: String(text).trim(), lines });
    y += lineHeightDots(pt) * lines + gap;
  };
  push(20, true, label.title, 1, 6);
  push(11, false, label.subtitle, 1, 14);
  push(12, false, `תאריך ייצור: ${label.prodDate || '—'}`);
  push(12, true, label.expiry ? `תאריך תפוגה: ${label.expiry}` : '', 1, 14);
  push(10, true, label.allergens, String(label.allergens || '').length > 70 ? 2 : 1, 4);
  push(10, true, label.mayContain, String(label.mayContain || '').length > 70 ? 2 : 1, 4);
  const batchPt = 22;
  items.push({ x, y: Math.max(y + 10, H - 40 - lineHeightDots(batchPt)), width, pt: batchPt, bold: true, text: `אצווה ${label.batch || '—'}`, lines: 1 });
  return items;
}

/** קובץ ezpx למדבקה אחת — 100×80 מ״מ, נפתח ב-GoLabel. */
export function buildEzpx(label) {
  const W = LABEL_WIDTH_MM * DOTS_PER_MM;
  const H = LABEL_HEIGHT_MM * DOTS_PER_MM;
  const shapes = [
    ezpxRectShape({ id: 1, x: 8, y: 8, width: W - 16, height: H - 16, stroke: 4 }),
    ...ezpxTextLayout(label).map((t, i) => ezpxTextShape({ id: i + 2, ...t })),
  ];
  const qr = ezpxQrLayout(label);
  if (qr) shapes.push(ezpxQrShape({ id: shapes.length + 1, ...qr }));
  return [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<PrintJob xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema">',
    '  <QLabelSDKVersion>1.5.7681.30635</QLabelSDKVersion>',
    '  <GoLabelZoomFactor>1.1</GoLabelZoomFactor>',
    '  <Label>',
    nilList('SerialFormat', 100, '<string xsi:nil="true" />'),
    nilList('SerialLeadingCode', 100, '<int>0</int>'),
    nilList('SerialCustomSequence', 100, '<string xsi:nil="true" />'),
    nilList('VariableFormat', 40, '<string xsi:nil="true" />'),
    '    <qlabel>',
    ...shapes,
    '    </qlabel>',
    '    <VariableOpFormat />',
    '    <VariableOption />',
    '    <DateFormat>y2-me-dd</DateFormat>',
    '    <TimeFormat>h:m:s</TimeFormat>',
    '    <DataBaseFormat>None</DataBaseFormat>',
    '    <DataBaseFilePath />',
    '    <DataBaseSelection />',
    '    <UserID />',
    '    <Password />',
    '    <EncryptPwd>false</EncryptPwd>',
    '    <ServerName />',
    '    <IntegratedSecurity>false</IntegratedSecurity>',
    '    <RowIndex>0</RowIndex>',
    '  </Label>',
    `  <Setup bInfinityPrint="false" LabelLength="${LABEL_HEIGHT_MM}" LabelWidth="${LABEL_WIDTH_MM}" LeftMargin="0" TopMargin="0" LabelType="0" GapLength="3" FeedLength="0" ZSign="45" BlackMark="0" Position="0" Speed="4" Copy="1" bCopyDataBase="false" CopyField="None" Stripper="0" LabelsPerCut="0" Rotate180="255" Stop="12" Darkness="8" Number="1" bBatchCut="false" bNumberDataBase="false" NumberField="None" PageDirection="Portrait" PrintMode="0" PowerRFID="0" LengthRFID="-1" RetryRFID="1" DrawMode="0">`,
    '    <Layout Shape="0" AcrossType="Copied" PageDirection="Portrait" HorAcross="1" VerAcross="1" HorGap="0" VerGap="0" HorAcrossMode1="1" VerAcrossMode1="1" LabelMode="0" HorGapMode1="0" VerGapMode1="0" BottomMargin="0" RightMargin="0" />',
    '    <Description />',
    '    <UnitType>Mm</UnitType>',
    `    <Dpi>${DOTS_PER_MM === 8 ? 203 : 300}</Dpi>`,
    '  </Setup>',
    '  <DriverName />',
    '  <PrinterModel>ZX420i</PrinterModel>',
    '  <PrinterLanguage>EZPL</PrinterLanguage>',
    '  <USBName />',
    '  <COMName />',
    '  <CommunicationType>USB</CommunicationType>',
    '  <NetworkIPAddress>0</NetworkIPAddress>',
    '  <NetworkPort>9100</NetworkPort>',
    '  <BaudRate>9600</BaudRate>',
    '  <ComSettings>N81</ComSettings>',
    '  <StandaloneDbSearchKey />',
    '  <StandaloneDbEnable>false</StandaloneDbEnable>',
    '</PrintJob>',
    '',
  ].join(CRLF);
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
