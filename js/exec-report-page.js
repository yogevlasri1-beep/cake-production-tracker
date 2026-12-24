/**
 * הדוח למנכ״ל כעמוד A4: ציור לקנבס, ומשם ל-PDF או להדפסה. בלי ספרייה חיצונית.
 * הכול סינכרוני, כדי שהשיתוף באייפון יקרה בתוך הלחיצה.
 */
import { formatMoney } from './utils.js?v=790';
import { numText } from './exec-report.js?v=790';

const RATIO = 297 / 210;
const FONT = '-apple-system, BlinkMacSystemFont, "Segoe UI", "Helvetica Neue", Arial, sans-serif';
const INK = '#0f172a';
const MUTED = '#526072';
const LINE = '#d8e0ea';
const BLUE = '#0b63b0';
const GOOD = '#0a7a4b';
const BAD = '#b42318';
const M = 70;

const money = (n) => formatMoney(Math.round(Number(n) || 0));

/** כיתוב אחד למסך ולקובץ */
export function execQtyText(r) {
  return [r.units > 0 ? `${numText(r.units)} יח׳` : '', r.kg > 0 ? `${numText(r.kg)} ק״ג` : ''].filter(Boolean).join(' + ') || '0';
}

export function execKpis(r) {
  const d = (n, invert) => (n == null ? null : { text: n === 0 ? 'ללא שינוי' : `${n > 0 ? '▲' : '▼'} ${Math.abs(n)}%`, tone: n === 0 || invert == null ? '' : ((n > 0) !== invert ? 'good' : 'bad') });
  const materialsPct = r.marginPct == null ? '' : ` · ${numText(100 - r.marginPct)}%`;
  return [
    { label: 'יוצר', value: execQtyText(r), delta: d(r.delta?.units, false) },
    { label: 'שווי ייצור', value: money(r.value), delta: d(r.delta?.value, false) },
    { label: 'חומרים ואריזה', value: `${money(r.cost)}${materialsPct}`, delta: d(r.delta?.cost) },
    { label: 'נשאר לפני שכר והוצאות', value: `${money(r.profit)}${r.marginPct == null ? '' : ` · ${numText(r.marginPct)}%`}`, delta: d(r.delta?.profit, false) },
  ];
}

export function execRealRows(real) {
  return real ? [
    ['הכנסות', money(real.revenue)], ['חומרים בפועל', money(real.materials)], ['שכר', money(real.payroll)],
    ['הוצאות אחרות', money(real.other)], ['רווח אמיתי', `${money(real.profit)}${real.pct == null ? '' : ` · ${numText(real.pct)}%`}`],
  ] : [];
}

export const materialLine = (m) => `${m.text} (▲ ${numText(m.pct)}%)${m.impact ? ` · כ-${money(m.impact)} לחודש` : ''}`;

function setFont(ctx, size, weight = 400) { ctx.font = `${weight} ${size}px ${FONT}`; }

function wrap(ctx, text, width) {
  const out = [];
  for (const para of String(text).split('\n')) {
    let line = '';
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word;
      if (line && ctx.measureText(next).width > width) { out.push(line); line = word; } else line = next;
    }
    if (line) out.push(line);
  }
  return out;
}

/** רשימת בלוקים: h = גובה, draw(y). R = הקצה הימני של העמוד */
function buildBlocks(ctx, W, r, { note, real }) {
  const R = W - M;
  const inner = W - 2 * M;
  const blocks = [];
  const text = (t, x, y, size, { weight = 400, color = INK, align = 'right', max } = {}) => {
    setFont(ctx, size, weight);
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.fillText(t, x, y, max);
  };
  const title = (t, x, y) => text(t, x, y + 26, 28, { weight: 700, color: BLUE });
  const add = (h, draw) => blocks.push({ h, draw });
  const paragraph = (heading, lines, { size = 27, color = INK, bullet = false } = {}) => {
    setFont(ctx, size);
    const wrapped = lines.flatMap((l) => wrap(ctx, l, inner - (bullet ? 26 : 0)).map((t, i) => ({ t, first: i === 0 })));
    const lh = Math.round(size * 1.42);
    const top = heading ? 42 : 0;
    add(top + wrapped.length * lh + 24, (y) => {
      if (heading) title(heading, R, y);
      wrapped.forEach((l, i) => {
        const ly = y + top + lh * i + size;
        if (bullet && l.first) text('•', R, ly, size, { color: BLUE, weight: 700 });
        text(l.t, R - (bullet ? 26 : 0), ly, size, { color });
      });
    });
  };

  add(104, (y) => {
    text(`${r.title} · ${r.label}`, R, y + 42, 44, { weight: 800 });
    text(r.partial ? 'דוח חלקי' : 'ייצור ועלויות', R, y + 78, 25, { color: MUTED });
    ctx.fillStyle = BLUE;
    ctx.fillRect(M, y + 92, inner, 4);
  });
  paragraph('', r.summary, { size: 29 });
  if (note) paragraph('הערה', [note]);

  const kpis = execKpis(r);
  add(158, (y) => {
    const gap = 16;
    const w = (inner - gap * 3) / 4;
    kpis.forEach((k, i) => {
      const x = R - i * (w + gap);
      ctx.fillStyle = '#eef4fb';
      ctx.fillRect(x - w, y, w, 134);
      text(k.label, x - 14, y + 34, 21, { color: MUTED, max: w - 28 });
      text(k.value, x - 14, y + 76, 28, { weight: 800, max: w - 28 });
      if (k.delta) text(`${k.delta.text}`, x - 14, y + 112, 21, { weight: 700, color: { good: GOOD, bad: BAD }[k.delta.tone] || MUTED, max: w - 28 });
    });
  });
  if (r.vs) add(34, (y) => text(`החצים: מול ${r.vs}`, R, y + 14, 20, { color: MUTED }));

  if (real) {
    const rows = execRealRows(real);
    add(136, (y) => {
      title('כולל שכר והוצאות', R, y);
      const w = inner / rows.length;
      rows.forEach(([label, value], i) => {
        const x = R - i * w;
        text(label, x, y + 72, 21, { color: MUTED, max: w - 12 });
        text(value, x, y + 104, 25, { weight: 700, color: i === 4 ? (real.profit < 0 ? BAD : GOOD) : INK, max: w - 12 });
      });
    });
  }

  // קטגוריות מימין, גרף משמאל
  const rowsH = Math.max(r.categories.length * 44, 220);
  add(42 + rowsH + 26, (y) => {
    const half = (inner - 44) / 2;
    title('שווי לפי קטגוריה', R, y);
    const maxCat = Math.max(1, ...r.categories.map((c) => c.value));
    r.categories.forEach((c, i) => {
      const cy = y + 46 + i * 44;
      text(c.name, R, cy + 22, 23, { max: half * 0.62 });
      text(money(c.value), R - half, cy + 22, 23, { weight: 700, align: 'left', max: half * 0.36 });
      ctx.fillStyle = '#e6edf5';
      ctx.fillRect(R - half, cy + 30, half, 7);
      ctx.fillStyle = BLUE;
      const bw = Math.max(3, half * (c.value / maxCat));
      ctx.fillRect(R - bw, cy + 30, bw, 7);
    });
    title(r.trendTitle, M + half, y);
    const max = Math.max(1, ...r.trend.map((t) => t.value));
    const step = half / r.trend.length;
    const base = y + 42 + rowsH - 30;
    const maxH = rowsH - 62;
    r.trend.forEach((t, i) => {
      const cx = M + half - step * (i + 0.5);
      const last = i === r.trend.length - 1 && r.type !== 'yearly';
      const h = t.value > 0 ? Math.max(3, maxH * (t.value / max)) : 0;
      ctx.fillStyle = last ? BLUE : '#a9c6e3';
      ctx.fillRect(cx - step * 0.32, base - h, step * 0.64, h);
      if (t.value > 0) text(t.value >= 1000 ? `${Math.round(t.value / 1000)}K` : String(Math.round(t.value)), cx, base - h - 6, 16, { align: 'center', color: MUTED });
      else text('—', cx, base - 6, 18, { align: 'center', color: MUTED });
      text(t.label.replace(/\/\d+$/, ''), cx, base + 24, 16, { align: 'center', color: MUTED, max: step - 2 });
    });
  });
  if (r.bestLine) paragraph('', [r.bestLine], { size: 24 });

  if (r.top.length) {
    add(80 + r.top.length * 40 + 22, (y) => {
      title(r.type === 'yearly' ? '10 המוצרים המובילים' : '5 המוצרים המובילים', R, y);
      const cols = [R, M + inner * 0.44, M + inner * 0.2, M];
      ['מוצר', 'כמות', 'שווי', 'נשאר'].forEach((h, i) => text(h, cols[i], y + 66, 21, { color: MUTED, align: i === 3 ? 'left' : 'right' }));
      r.top.forEach((p, i) => {
        const ry = y + 80 + i * 40;
        ctx.fillStyle = LINE;
        ctx.fillRect(M, ry, inner, 1);
        text(p.name, cols[0], ry + 28, 24, { max: inner * 0.54 });
        text(p.qty, cols[1], ry + 28, 24, { max: inner * 0.22 });
        text(money(p.value), cols[2], ry + 28, 24, { weight: 700 });
        text(p.pct == null ? '—' : `${p.pct}%`, cols[3], ry + 28, 24, { align: 'left' });
      });
    });
  }
  if (r.planLine) paragraph('מול התוכנית', [r.planLine], { size: 25 });
  const changed = [r.why, ...r.changes.map((c) => `${c.name}: ${c.text}`)].filter(Boolean);
  if (changed.length) paragraph('מה השתנה', changed, { size: 25, bullet: true });
  if (r.materials.length) paragraph('חומרים שהתייקרו', r.materials.map((m) => `${m.name}: ${materialLine(m)}`), { size: 25, bullet: true });
  if (r.decisions.length) paragraph('דורש החלטה', r.decisions, { size: 25, bullet: true });
  paragraph('', [...r.notes, 'שווי ייצור הוא לפי מחיר ללקוח, ולא לפי מכירות.'], { size: 20, color: MUTED });
  return blocks;
}

/** מצייר את הדוח. שבועי וחודשי: תמיד עמוד אחד (הכתב קטן מעט אם צריך). שנתי: עד שני עמודים. */
export function drawExecPages(report, { note = '', real = null } = {}) {
  const probe = document.createElement('canvas').getContext('2d');
  const pagesFor = (W) => {
    const limit = W * RATIO - 2 * 60;
    const pages = [[]];
    let used = 0;
    for (const b of buildBlocks(probe, W, report, { note, real })) {
      if (used + b.h > limit && pages.at(-1).length) { pages.push([]); used = 0; }
      pages.at(-1).push(b);
      used += b.h;
    }
    return pages.length;
  };
  const allowed = report.type === 'yearly' ? 2 : 1;
  let W = 1240;
  while (pagesFor(W) > allowed && W < 1900) W += 60;

  const OUT = 1654; // 200 נקודות לאינץ׳
  const scale = OUT / W;
  const canvases = [];
  const newPage = () => {
    const canvas = document.createElement('canvas');
    canvas.width = OUT;
    canvas.height = Math.round(OUT * RATIO);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.scale(scale, scale);
    ctx.direction = 'rtl';
    ctx.textBaseline = 'alphabetic';
    canvases.push(canvas);
    return ctx;
  };
  // הבלוקים מציירים דרך ctx אחד שמתחלף בין העמודים
  let ctx = newPage();
  const proxy = new Proxy({}, {
    get: (_, k) => (typeof ctx[k] === 'function' ? ctx[k].bind(ctx) : ctx[k]),
    set: (_, k, v) => { ctx[k] = v; return true; },
  });
  const limit = W * RATIO - 60;
  let y = 60;
  for (const b of buildBlocks(proxy, W, report, { note, real })) {
    if (y + b.h > limit && y > 60) { ctx = newPage(); y = 60; }
    b.draw(y);
    y += b.h;
  }
  return canvases;
}

const jpegBytes = (canvas) => Uint8Array.from(atob(canvas.toDataURL('image/jpeg', 0.92).split(',')[1]), (c) => c.charCodeAt(0));

/** PDF פשוט: תמונת JPEG אחת בכל עמוד A4 */
export function pdfFromJpegs(images) {
  const enc = new TextEncoder();
  const parts = [];
  const offsets = [];
  let size = 0;
  const push = (x) => { const b = typeof x === 'string' ? enc.encode(x) : x; parts.push(b); size += b.length; };
  const obj = (n, body) => { offsets[n] = size; push(`${n} 0 obj\n`); body(); push('\nendobj\n'); };
  const [w, h] = [595.28, 841.89];
  push('%PDF-1.4\n');
  obj(1, () => push('<< /Type /Catalog /Pages 2 0 R >>'));
  obj(2, () => push(`<< /Type /Pages /Count ${images.length} /Kids [${images.map((_, i) => `${3 + i * 3} 0 R`).join(' ')}] >>`));
  images.forEach((img, i) => {
    const n = 3 + i * 3;
    const draw = `q ${w} 0 0 ${h} 0 0 cm /Im0 Do Q`;
    obj(n, () => push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /Im0 ${n + 2} 0 R >> >> /Contents ${n + 1} 0 R >>`));
    obj(n + 1, () => push(`<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`));
    obj(n + 2, () => {
      push(`<< /Type /XObject /Subtype /Image /Width ${img.width} /Height ${img.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${img.bytes.length} >>\nstream\n`);
      push(img.bytes);
      push('\nendstream');
    });
  });
  const xref = size;
  const count = 3 + images.length * 3;
  push(`xref\n0 ${count}\n0000000000 65535 f \n${offsets.slice(1).map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`);
  push(`trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`);
  return new Blob(parts, { type: 'application/pdf' });
}

/** הקבצים לשליחה: PDF, ואם המכשיר לא משתף PDF — תמונות */
export function execFiles(report, opts) {
  const images = drawExecPages(report, opts).map((c) => ({ width: c.width, height: c.height, bytes: jpegBytes(c) }));
  const name = `${report.title} ${report.label}`.replace(/[\\/:*?"<>|]/g, '-');
  const pdf = [new File([pdfFromJpegs(images)], `${name}.pdf`, { type: 'application/pdf' })];
  const pics = images.map((x, i) => new File([x.bytes], `${name}${images.length > 1 ? ` ${i + 1}` : ''}.jpg`, { type: 'image/jpeg' }));
  return navigator.canShare && !navigator.canShare({ files: pdf }) && navigator.canShare({ files: pics }) ? pics : pdf;
}

export function execPrintHtml(report, opts) {
  const imgs = drawExecPages(report, opts).map((c) => `<img src="${c.toDataURL('image/jpeg', 0.92)}" alt="">`).join('');
  return `<!DOCTYPE html><html lang="he" dir="rtl"><head><meta charset="utf-8"><title>${report.title}</title><style>
    @page{size:A4;margin:0}html,body{margin:0;padding:0;background:#fff}img{display:block;width:210mm;height:296.5mm;break-after:page}img:last-child{break-after:auto}
  </style></head><body>${imgs}</body></html>`;
}
