#!/usr/bin/env node
/**
 * בונה את css/theme-night.css: גרסה כהה לכל כלל צבע ב-styles.css וב-theme-sky.css.
 * רץ אוטומטית מ-bump-version.sh. לא עורכים את theme-night.css ביד — תיקונים ידניים ב-theme-line.css.
 *
 * איך: כל הצהרת צבע (רקע, כתב, מסגרת, צל) נכתבת שוב תחת :where(html.look-on[data-look="night"]).
 * :where לא מוסיף עדיפות, ולכן הסדר בין הכללים נשאר בדיוק כמו במקור.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SOURCES = ['css/styles.css', 'css/theme-sky.css'];
const OUT = 'css/theme-night.css';
const CARD = [29, 45, 68];
const COLOR_PROP = /^(background(-.*)?|color|border(?!.*(radius|collapse|spacing|image)).*|outline(-color)?|box-shadow|fill|stroke|accent-color|caret-color|text-decoration-color)$/;
// נייר נשאר לבן: מדבקות, קודי QR ותצוגה מקדימה של דף מודפס
const PAPER = /label-img|label-burst-(thumb|card-img)|run-qr|a4-preview|report-print-root/;

// ── צבעים ──
const clamp = (n, a, b) => Math.min(b, Math.max(a, n));
export function parseColor(text) {
  const t = text.trim().toLowerCase();
  let m = t.match(/^#([0-9a-f]{3,8})$/);
  if (m) {
    let h = m[1];
    if (h.length < 6) h = [...h].map((c) => c + c).join('');
    const v = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
    return { rgb: v, a: h.length === 8 ? parseInt(h.slice(6), 16) / 255 : 1 };
  }
  m = t.match(/^rgba?\(([^)]*)\)$/);
  if (!m) return null;
  const p = m[1].split(/[\s,/]+/).filter(Boolean).map(parseFloat);
  return p.length < 3 || p.some(Number.isNaN) ? null : { rgb: p.slice(0, 3), a: p[3] ?? 1 };
}
function toHsl([r, g, b]) {
  const [x, y, z] = [r, g, b].map((n) => n / 255);
  const max = Math.max(x, y, z); const min = Math.min(x, y, z); const d = max - min;
  const l = (max + min) / 2;
  if (!d) return { h: 215, s: 0, l, c: 0 };
  const s = d / (1 - Math.abs(2 * l - 1));
  let h = max === x ? ((y - z) / d) % 6 : max === y ? (z - x) / d + 2 : (x - y) / d + 4;
  h = (h * 60 + 360) % 360;
  return { h, s, l, c: d };
}
function fromHsl(h, s, l) {
  const f = (n) => { const k = (n + h / 30) % 12; return l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)); };
  return [f(0), f(8), f(4)].map((n) => Math.round(clamp(n, 0, 1) * 255));
}
const lum = (rgb) => {
  const [r, g, b] = rgb.map((n) => { const v = n / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
export const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const out = (rgb, a = 1) => (a >= 1 ? `#${rgb.map((n) => Math.round(n).toString(16).padStart(2, '0')).join('')}` : `rgba(${rgb.map(Math.round).join(', ')}, ${a})`);
const neutral = (c) => c.c < 0.09 || (c.s < 0.3 && c.c < 0.16);

const warm = (c) => !neutral(c) && c.h > 14 && c.h < 66;

function nightBg({ rgb, a }) {
  const c = toHsl(rgb);
  if (a < 1) {
    if (c.l > 0.85) return { rgb: a > 0.3 ? CARD : [255, 255, 255], a: a > 0.3 ? a : a * 0.4 };
    if (c.l < 0.25 && a < 0.25) return { rgb: [255, 255, 255], a: Math.min(0.12, a * 1.2) };
    return { rgb, a };
  }
  if (c.l >= 0.985) return { rgb: CARD, a };
  // כחול של כפתור / לשונית פעילה → הגוון העמוק של המראה החדש (כתב לבן נקרא עליו)
  if (c.h > 193 && c.h < 246 && c.c > 0.35 && c.l > 0.3 && c.l < 0.62) return { rgb: [11, 114, 133], a };
  if (c.l < 0.62) return { rgb, a };
  if (warm(c)) return { rgb: [43, 64, 94], a }; // בלי רקעים חומים / כתומים — ההדגשה בכתב
  if (neutral(c)) return { rgb: c.l > 0.93 ? [34, 52, 78] : c.l > 0.86 ? [43, 64, 94] : [58, 83, 117], a };
  return { rgb: fromHsl(c.h, clamp(c.s, 0.3, 0.5), clamp(0.24 + (1 - c.l) * 0.4, 0.24, 0.36)), a };
}
function nightBorder({ rgb, a }) {
  const c = toHsl(rgb);
  if (a < 1) return c.l < 0.3 ? { rgb: [160, 185, 215], a: Math.min(0.3, a * 1.5) } : { rgb, a };
  if (neutral(c)) return { rgb: c.l > 0.8 ? [74, 100, 133] : c.l > 0.5 ? [98, 128, 165] : [125, 152, 185], a };
  if (warm(c)) return { rgb: [125, 152, 185], a };
  if (c.l > 0.62) return { rgb: fromHsl(c.h, Math.min(c.s, 0.45), 0.48), a };
  return { rgb: c.l < 0.35 ? fromHsl(c.h, Math.min(c.s, 0.7), 0.6) : rgb, a };
}
function nightText({ rgb, a }, bg) {
  const c = toHsl(rgb);
  if (a < 1 || contrast(rgb, bg) >= 4.6) return { rgb, a };
  if (lum(bg) > 0.2) return { rgb, a }; // רקע בהיר שנשאר — הכתב הכהה המקורי מתאים
  if (neutral(c)) {
    const steps = c.l < 0.27 ? [[255, 255, 255]] : c.l < 0.42 ? [[220, 230, 241], [255, 255, 255]] : [[195, 210, 227], [220, 230, 241], [255, 255, 255]];
    return { rgb: steps.find((s) => contrast(s, bg) >= 4.6) || steps.at(-1), a };
  }
  for (let l = Math.max(c.l, 0.55); l <= 0.95; l += 0.02) {
    const next = warm(c) ? fromHsl(44, 0.68, l) : fromHsl(c.h, Math.min(c.s, 0.85), l);
    if (contrast(next, bg) >= 5.8) return { rgb: next, a };
  }
  return { rgb: [255, 255, 255], a };
}

// ── ערכים ──
const HARD = /#[0-9a-fA-F]{3,8}\b|rgba?\([^()]*\)/g;
const SOLID = { primary: '#0b7285', 'primary-light': '#0e8197', 'primary-dark': '#095c6c', accent: '#0b7285', danger: '#b3264f', success: '#0f7a5a', warning: '#8a5a12', text: '#2b3f5c', 'text-muted': '#3e5575' };
const swap = (value, fn) => value.replace(HARD, (hit) => { const p = parseColor(hit); if (!p) return hit; const n = fn(p); return out(n.rgb, Math.round(n.a * 100) / 100); });

/** רקע מלא של var(--primary) וכו׳ — גוון עמוק שכתב לבן נקרא עליו. בתוך color-mix נשאר הגוון הבהיר. */
function solidVars(value) {
  if (/color-mix/.test(value)) return value.replace(/\bwhite\b/g, 'var(--surface)');
  return value.replace(/var\(--([a-z-]+)(,[^()]*(\([^()]*\))?[^()]*)?\)/g, (hit, name) => SOLID[name] || hit);
}
function bgValue(value) { return swap(solidVars(value).replace(/\bwhite\b/g, 'var(--surface)'), nightBg); }
function ruleBg(decls) {
  const d = decls.filter((x) => /^background(-color)?$/.test(x.prop)).at(-1);
  if (!d) return CARD;
  const v = bgValue(d.value);
  const hits = (v.match(HARD) || []).map(parseColor).filter((p) => p && p.a > 0.6);
  return hits.length ? hits.map((p) => p.rgb).sort((a, b) => lum(b) - lum(a))[0] : CARD;
}
export function nightDecl({ prop, value }, bg) {
  if (/^background/.test(prop)) return bgValue(value);
  if (/^(border|outline)/.test(prop)) return swap(value, nightBorder).replace(/\bwhite\b/g, 'var(--surface)');
  if (prop === 'box-shadow') return swap(value, (p) => (p.a < 1 ? { rgb: toHsl(p.rgb).l < 0.35 ? [0, 0, 0] : p.rgb, a: p.a } : nightBorder(p)));
  if (/^(fill|stroke)$/.test(prop)) return swap(value, (p) => nightText(p, CARD));
  return swap(value, (p) => nightText(p, bg));
}

// ── פירוק CSS ──
export function parseCss(css) {
  const src = css.replace(/\/\*[\s\S]*?\*\//g, '');
  let i = 0;
  const block = () => {
    const nodes = []; let buf = '';
    while (i < src.length) {
      const ch = src[i++];
      if (ch === '{') { const head = buf.trim(); buf = ''; nodes.push({ head, ...block() }); }
      else if (ch === '}') { return { nodes, body: buf }; }
      else if (ch === '"' || ch === "'") { const end = src.indexOf(ch, i); buf += src.slice(i - 1, end + 1); i = end + 1; }
      else buf += ch;
    }
    return { nodes, body: buf };
  };
  const all = [];
  while (i < src.length) all.push(...block().nodes); // סוגר מיותר באמצע הקובץ לא עוצר את הקריאה
  return all;
}
const splitTop = (text, sep) => {
  const parts = []; let depth = 0; let cur = '';
  for (const ch of text) {
    if (ch === '(' || ch === '[') depth += 1;
    if (ch === ')' || ch === ']') depth -= 1;
    if (ch === sep && !depth) { parts.push(cur); cur = ''; } else cur += ch;
  }
  return [...parts, cur].map((s) => s.trim()).filter(Boolean);
};
const SCOPE = ':where(html.look-on[data-look="night"])';
function emit(nodes, pad = '') {
  let text = '';
  for (const n of nodes) {
    if (/^@(media|supports)/.test(n.head)) {
      if (/\bprint\b/.test(n.head)) continue;
      const inner = emit(n.nodes, `${pad}  `);
      if (inner) text += `${pad}${n.head} {\n${inner}${pad}}\n`;
      continue;
    }
    if (n.head.startsWith('@') || /data-theme/.test(n.head)) continue;
    const selectors = splitTop(n.head.replace(/\s+/g, ' '), ',').filter((s) => !/^(html|:root)/.test(s) && !PAPER.test(s));
    if (!selectors.length) continue;
    const decls = splitTop(n.body, ';').map((d) => { const k = d.indexOf(':'); return { prop: d.slice(0, k).trim().toLowerCase(), value: d.slice(k + 1).trim().replace(/\s+/g, ' ') }; });
    const bg = ruleBg(decls);
    const lines = decls.filter((d) => COLOR_PROP.test(d.prop)).map((d) => `${d.prop}: ${nightDecl(d, bg)};`);
    if (lines.length) text += `${pad}${selectors.map((s) => `${SCOPE} ${s}`).join(`,\n${pad}`)} { ${lines.join(' ')} }\n`;
  }
  return text;
}

export function buildNightCss(sources) {
  return `/* נוצר אוטומטית ב-scripts/build-night-css.mjs — לא לערוך ביד. תיקונים: css/theme-line.css */\n@media screen {\n${sources.map((css) => emit(parseCss(css), '  ')).join('')}}\n`;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const css = buildNightCss(SOURCES.map((f) => fs.readFileSync(path.join(ROOT, f), 'utf8')));
  fs.writeFileSync(path.join(ROOT, OUT), css);
  console.log(`✅ ${OUT}: ${(css.length / 1024).toFixed(0)}KB`);
}
