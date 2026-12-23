/**
 * מדבקת אצווה 100×80 מ״מ: שם ומשקל יחידה, ייצור / תוקף / הדפסה, אחסון, אלרגנים,
 * חומרים בתהליך משויכים, מספר אצווה וברקוד QR לדף האצווה.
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

/** משקל יחידה לתצוגה: 0.9 → «900 גרם», 1.2 → «1.2 ק״ג» */
export function labelUnitWeight(kg) {
  const n = Number(kg);
  if (!(n > 0)) return '';
  return n < 1 ? `${Math.round(n * 10000) / 10} גרם` : `${Math.round(n * 1000) / 1000} ק״ג`;
}

/** שעה מקומית YYYY-MM-DDTHH:MM:SS (כמו שאר הזמנים באצווה) */
export function localStamp(d = new Date()) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

function labelDateTime(stamp) {
  const time = String(stamp || '').match(/T(\d{2}:\d{2})/);
  return [labelDate(stamp), time?.[1]].filter(Boolean).join(' ');
}

/**
 * אצוות חומר בתהליך שנכנסו לאצווה (בלי כפילויות, לפי סדר השיוך).
 * @param {(sourceRunId:number) => object|undefined} findRun להשלמת תאריך הייצור של החומר
 */
export function linkedMaterialRuns(run, findRun = () => undefined) {
  const seen = new Map();
  for (const item of [...(run?.processUseCopies || []), ...(run?.processPulls || [])]) {
    const code = String(item.sourceCode || '').trim();
    if (!code || seen.has(code)) continue;
    const source = findRun(item.sourceRunId);
    const sameRun = source && String(source.processBatchCode || source.batchNumber || '') === code;
    seen.set(code, {
      code,
      name: String(item.flowName || item.sourceFlowName || (sameRun && source.flowName) || 'חומר בתהליך').trim(),
      date: sameRun ? labelDate(source.date || source.startedAt) : '',
    });
  }
  return [...seen.values()];
}

/**
 * פרטי המדבקות לאצווה: מדבקה לכל מוצר שנבחר, או אחת לחומר בתהליך / בלי מוצר.
 * @param {object} run
 * @param {{ products?: Array<{name:string, shelf?:{value:number,unit:string}, unitWeightKg?: number, storage?: string, allergens?: string, mayContain?: string}>,
 *   url?: string, isProcess?: boolean, linked?: Array<{name:string,code:string,date:string}>, printedAt?: string }} opts
 */
export function buildBatchLabels(run, { products = [], url = '', isProcess = false, linked = [], printedAt = '' } = {}) {
  const flowName = String(run?.flowName || (isProcess ? 'חומר בתהליך' : 'תזרים')).trim();
  const batch = String(run?.processBatchCode || run?.batchNumber || '').trim();
  const prodISO = String(run?.date || run?.startedAt || '').slice(0, 10);
  const base = {
    flowName, batch, prodDate: labelDate(prodISO), url, linked, printed: labelDateTime(printedAt),
    numberTitle: isProcess ? 'מספר מנה' : 'מספר עגלה',
  };
  if (isProcess || !products.length) {
    return [{
      ...base,
      title: flowName,
      subtitle: '',
      expiry: labelDate(String(run?.expiresAt || '').slice(0, 10)),
      ...(isProcess ? { allergens: String(products[0]?.allergens || '').trim(), mayContain: String(products[0]?.mayContain || '').trim() } : {}),
    }];
  }
  return products.map((p) => ({
    ...base,
    title: String(p.name || '').trim() || flowName,
    subtitle: flowName,
    unitWeight: labelUnitWeight(p.unitWeightKg),
    storage: String(p.storage || '').trim(),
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

/*
 * ezpx אמיתי של GoLabel (QLabelSDK) — לפי קובץ שנשמר בתוכנה אצל יוגב (מדפסת GoDEX ZX420i, 203dpi).
 * מבנה: <PrintJob><Label>…<qlabel> צורות GraphicShape </qlabel>…</Label><Setup …/>…</PrintJob>.
 * מיקומים ביחידות נקודה (8 לכל מ״מ). גופן David בעברית, כמו בתבנית שלו.
 * ברקוד QR (כתובת דף האצווה) — לפי קובץ דוגמה עם QR ששמר יוגב ב-GoLabel (15.12): צורה QRCode,
 * Multiple=5 → 185 נקודות. ממוקם משמאל; הטקסטים שלידו בתיבות צרות יותר, כדי שלא יעלה על טקסט.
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

const QR_SIZE = 185;
const MAX_LINKED_ROWS = 3;

/** כמה שורות הטקסט יתפוס (הערכה: רוחב אות ≈ חצי גובה הגופן) */
function estimateLines(text, width, pt) {
  const perLine = Math.max(1, Math.floor(width / (lineHeightDots(pt) * 0.5)));
  let lines = 1;
  let used = 0;
  for (const word of String(text).split(/\s+/)) {
    if (used && used + 1 + word.length > perLine) {
      lines += 1;
      used = word.length;
    } else used += (used ? 1 : 0) + word.length;
  }
  return lines;
}

/** הגופן הגדול ביותר שנכנס בתיבה. הטקסט עצמו לעולם לא נחתך (אלרגנים!). */
function fitText(text, width, maxHeight, sizes) {
  for (const pt of sizes) {
    const lines = estimateLines(text, width, pt);
    if (lineHeightDots(pt) * lines + 4 <= maxHeight) return { pt, lines };
  }
  const pt = sizes[sizes.length - 1];
  return { pt, lines: estimateLines(text, width, pt) };
}

/**
 * פריסת המדבקה בנקודות (800×640) — מקור אחד גם לתמונה וגם ל-ezpx.
 * @returns {{ texts: Array<{key:string,x:number,y:number,width:number,height:number,pt:number,bold:boolean,text:string,lines:number,align?:string}>,
 *   frames: Array<{x:number,y:number,width:number,height:number}>, qr: null|{x:number,y:number,size:number,data:string} }}
 */
export function labelLayout(label) {
  if (label.kind === 'material') return materialLabelLayout(label);
  const W = LABEL_WIDTH_MM * DOTS_PER_MM;
  const H = LABEL_HEIGHT_MM * DOTS_PER_MM;
  const left = 24;
  const right = W - 24;
  const texts = [];
  const frames = [];
  const add = (key, x, y, width, fit, bold, text, align) => {
    const height = lineHeightDots(fit.pt) * fit.lines + 4;
    texts.push({ key, x, y, width, height, pt: fit.pt, lines: fit.lines, bold, text, align });
    return y + height;
  };

  const weight = String(label.unitWeight || '').trim();
  const titleX = weight ? left + 170 : left;
  add('title', titleX, 18, right - titleX, fitText(label.title, right - titleX, 62, [20, 17, 15, 13, 11]), true, String(label.title || ''));
  if (weight) add('weight', left, 30, 160, { pt: 14, lines: 1 }, true, weight, 'left');

  const batchTop = H - 92;
  frames.push({ x: left, y: batchTop, width: right - left, height: 72 });
  add('batch', left + 8, batchTop + 3, right - left - 16, { pt: 22, lines: 1 }, true, `אצווה ${label.batch || '—'}`, 'center');

  let columnBottom = batchTop - 8;
  const linked = label.linked || [];
  if (linked.length) {
    const rows = linked.length > MAX_LINKED_ROWS ? linked.slice(0, MAX_LINKED_ROWS - 1) : linked;
    const more = linked.length - rows.length;
    const rowHeight = 32;
    const height = rowHeight * (rows.length + 1 + (more ? 1 : 0)) + 6;
    const top = batchTop - 8 - height;
    frames.push({ x: left, y: top, width: right - left, height });
    const small = { pt: 10, lines: 1 };
    let y = top + 3;
    add('linked-head', left + 8, y, right - left - 16, small, true, 'חומרים בתהליך');
    for (const row of rows) {
      y += rowHeight;
      add('linked-name', 400, y, right - 8 - 400, fitText(row.name, right - 8 - 400, rowHeight, [10, 9, 8]), false, row.name);
      add('linked-code', 196, y, 196, small, true, row.code);
      if (row.date) add('linked-date', left + 8, y, 156, small, false, row.date, 'left');
    }
    if (more) add('linked-more', left + 8, y + rowHeight, right - left - 16, small, false, `ועוד ${more} — בסריקת הברקוד`);
    columnBottom = top - 6;
  }

  const url = String(label.url || '').trim();
  const qr = url ? { x: left + 4, y: 92, size: QR_SIZE, data: url } : null;
  const numberTitle = String(label.numberTitle || '').trim();
  const colX = qr || numberTitle ? left + 4 + QR_SIZE + 16 : left;
  const colWidth = right - colX;
  // מספר עגלה / מנה: במקום הריק מתחת לברקוד, כך ששום דבר אחר לא זז. המספר בתיבה נפרדת — ממלאים אותו ב-GoLabel.
  if (numberTitle) {
    const width = QR_SIZE + 8;
    const top = 92 + QR_SIZE + 8;
    const bottom = add('number-title', left + 4, top + 2, width - 8, { pt: 11, lines: 1 }, true, numberTitle, 'center');
    const end = add('number', left + 4, bottom, width - 8, { pt: 20, lines: 1 }, true, '_____', 'center');
    frames.push({ x: left, y: top, width, height: end - top + 2 });
  }
  let y = 88;
  const line = (key, pt, bold, text) => {
    if (text) y = add(key, colX, y, colWidth, { pt, lines: 1 }, bold, text) + 2;
  };
  line('prod', 12, false, `ייצור: ${label.prodDate || '—'}`);
  line('expiry', 17, true, label.expiry ? `תוקף: ${label.expiry}` : '');
  line('printed', 12, false, label.printed ? `הודפס: ${label.printed}` : '');
  line('storage', 12, true, label.storage ? `אחסון: ${label.storage}` : '');
  const sizes = [13, 12, 11, 10, 9, 8, 7, 6];
  const free = columnBottom - y;
  if (label.allergens) {
    const share = label.mayContain ? Math.floor(free * 0.58) : free;
    y = add('allergens', colX, y, colWidth, fitText(label.allergens, colWidth, share, sizes), true, label.allergens);
  }
  if (label.mayContain) {
    add('may-contain', colX, y, colWidth, fitText(label.mayContain, colWidth, columnBottom - y, sizes.slice(1)), false, label.mayContain);
  }
  return { texts, frames, qr };
}

/** מדבקת חומר גלם: שם, תוקף גדול, פרטי קליטה, ומספר מנה במסגרת. ה-QR הוא מספר המנה עצמו. */
function materialLabelLayout(label) {
  const W = LABEL_WIDTH_MM * DOTS_PER_MM;
  const H = LABEL_HEIGHT_MM * DOTS_PER_MM;
  const left = 24;
  const right = W - 24;
  const full = right - left;
  const texts = [];
  const add = (key, x, y, width, fit, bold, text, align) => {
    const height = lineHeightDots(fit.pt) * fit.lines + 4;
    texts.push({ key, x, y, width, height, pt: fit.pt, lines: fit.lines, bold, text, align });
    return y + height;
  };
  let y = add('title', left, 16, full, fitText(label.title, full, 72, [24, 20, 17, 15, 13, 11]), true, label.title);
  if (label.subtitle) y = add('subtitle', left, y, full, fitText(label.subtitle, full, 40, [12, 11, 10, 9, 8]), false, label.subtitle);

  const lotTop = H - 130;
  const frames = [{ x: left, y: lotTop, width: full, height: 74 }];
  add('batch', left + 8, lotTop + 4, full - 16, fitText(label.batch, full - 16, 68, [22, 18, 15, 12, 10, 8]), true, label.batch, 'center');
  const foot = { pt: 10, lines: 1 };
  if (label.footer) add('footer', left + 230, H - 50, full - 230, fitText(label.footer, full - 230, 36, [10, 9, 8, 7]), false, label.footer);
  if (label.counter) add('counter', left, H - 50, 220, foot, true, label.counter, 'left');

  const top = y + 8;
  const url = String(label.url || '').trim();
  const qr = url ? { x: left + 4, y: top + 8, size: QR_SIZE, data: url } : null;
  const colX = qr ? qr.x + QR_SIZE + 16 : left;
  const colWidth = right - colX;
  const bottom = lotTop - 6;
  y = top;
  if (label.expiry) y = add('expiry', colX, y, colWidth, { pt: 20, lines: 1 }, true, `תוקף: ${label.expiry}`) + 2;
  for (const [key, text] of label.lines || []) y = add(key, colX, y, colWidth, { pt: 12, lines: 1 }, key === 'qty', text) + 2;
  if (label.allergens) {
    add('allergens', colX, y, colWidth, fitText(label.allergens, colWidth, bottom - y, [13, 12, 11, 10, 9, 8, 7, 6]), true, label.allergens);
  }
  return { texts, frames, qr };
}

export const MAX_BATCH_LABELS = 200;

/** כמה מדבקות להדפיס: מספר שלם בין 1 ל-200 */
export function labelCount(value) {
  return Math.min(MAX_BATCH_LABELS, Math.max(1, Math.floor(Number(value)) || 1));
}

/** קובץ ezpx למדבקה — 100×80 מ״מ, נפתח ב-GoLabel. count = כמות ההדפסה שתופיע שם. */
export function buildEzpx(label, { count = 1 } = {}) {
  const W = LABEL_WIDTH_MM * DOTS_PER_MM;
  const H = LABEL_HEIGHT_MM * DOTS_PER_MM;
  const { texts, frames, qr } = labelLayout(label);
  let id = 0;
  const shapes = [
    ezpxRectShape({ id: ++id, x: 8, y: 8, width: W - 16, height: H - 16, stroke: 4 }),
    ...frames.map((f) => ezpxRectShape({ id: ++id, ...f, stroke: 2 })),
    ...texts.map((t) => ezpxTextShape({ id: ++id, ...t })),
  ];
  if (qr) shapes.push(ezpxQrShape({ id: ++id, ...qr }));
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
    `  <Setup bInfinityPrint="false" LabelLength="${LABEL_HEIGHT_MM}" LabelWidth="${LABEL_WIDTH_MM}" LeftMargin="0" TopMargin="0" LabelType="0" GapLength="3" FeedLength="0" ZSign="45" BlackMark="0" Position="0" Speed="4" Copy="1" bCopyDataBase="false" CopyField="None" Stripper="0" LabelsPerCut="0" Rotate180="255" Stop="12" Darkness="8" Number="${labelCount(count)}" bBatchCut="false" bNumberDataBase="false" NumberField="None" PageDirection="Portrait" PrintMode="0" PowerRFID="0" LengthRFID="-1" RetryRFID="1" DrawMode="0">`,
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

const CANVAS_FONT = 'Arial, "Segoe UI", sans-serif';

/** פיצול טקסט לשורות לפי רוחב */
function wrapText(ctx, text, maxWidth, size, weight) {
  ctx.font = `${weight} ${size}px ${CANVAS_FONT}`;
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

/** ציור המדבקה על canvas ב-203dpi (800×640 פיקסלים), לפי אותה פריסה של ה-ezpx. */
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
  ctx.strokeStyle = '#000';
  ctx.direction = 'rtl';
  ctx.textBaseline = 'middle';
  const { texts, frames, qr } = labelLayout({ ...label, url: qrDataUrl ? label.url || 'qr' : '' });

  for (const t of texts) {
    const weight = t.bold ? 'bold' : 'normal';
    // מקטינים עד שכל הטקסט בתוך התיבה — לא חותכים שורות
    let size = Math.round(lineHeightDots(t.pt) * 0.92);
    let lines = wrapText(ctx, t.text, t.width, size, weight);
    while (size > 10 && (lines.length * size * 1.08 > t.height || lines.some((l) => ctx.measureText(l).width > t.width))) {
      size -= 1;
      lines = wrapText(ctx, t.text, t.width, size, weight);
    }
    const step = t.height / Math.max(lines.length, t.lines);
    const x = { left: t.x, center: t.x + t.width / 2 }[t.align] ?? t.x + t.width;
    ctx.textAlign = t.align || 'right';
    lines.forEach((l, i) => ctx.fillText(l, x, t.y + step * (i + 0.5), t.width));
  }
  if (qrDataUrl && qr) {
    const img = await loadImage(qrDataUrl);
    // בגודל הטבעי כל ריבוע הוא מספר שלם של נקודות — סריקה אמינה
    const size = img.naturalWidth <= 200 ? img.naturalWidth : qr.size;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(img, qr.x, qr.y, size, size);
  }
  ctx.lineWidth = 2;
  for (const f of frames) ctx.strokeRect(f.x, f.y, f.width, f.height);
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

/** הדפסה ישירה בגודל 100×80 מ״מ (מדפסת מדבקות דרך מנהל ההתקן). */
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
