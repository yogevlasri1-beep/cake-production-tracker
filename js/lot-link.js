/**
 * קישור במדבקת חומר גלם: דף המפרט הציבורי + מספר המנה באותו ברקוד.
 * טלפון רגיל פותח את הדף; הסורק באפליקציה לוקח ממנו רק את מספר המנה.
 */
const MAX_LINK_BYTES = 84; // QR גרסה 5 — הכי גדול שנכנס למקום של הברקוד במדבקה

const shortId = (uuid) => btoa(String.fromCharCode(...uuid.replace(/-/g, '').match(/../g).map((h) => parseInt(h, 16))))
  .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** מנה בלי מספר נקראת לפי תאריך («תוקף 25.12.2026»). בברקוד כותבים אותה קצר, כי עברית בקישור ארוכה מדי */
const DATE_REF = /^(תוקף|ייצור) (\d{2})\.(\d{2})\.(\d{4})$/;
const packRef = (code) => code.replace(DATE_REF, (_, kind, d, m, y) => `~${kind === 'תוקף' ? 'e' : 'p'}${y}${m}${d}`);
const unpackRef = (code) => code.replace(/^~([ep])(\d{4})(\d{2})(\d{2})$/, (_, k, y, m, d) => `${k === 'e' ? 'תוקף' : 'ייצור'} ${d}.${m}.${y}`);

/** '' כשאין מזהה ענן, אין מספר מנה, או שהקישור ארוך מדי למדבקה — אז הברקוד נשאר מספר המנה בלבד */
export function materialPageUrl(baseUrl, syncId, lotCode) {
  const code = String(lotCode || '').trim();
  if (!code || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(String(syncId || ''))) return '';
  const url = `${baseUrl}m/${shortId(String(syncId))}?l=${encodeURIComponent(packRef(code))}`;
  return url.length <= MAX_LINK_BYTES ? url : '';
}

/** מה שנסרק → מספר המנה. קוד רגיל חוזר כמו שהוא. */
export function lotFromScan(text) {
  const raw = String(text ?? '').trim();
  const m = raw.match(/^https?:\/\/[^/\s]+\/m\/[\w-]{22}\?l=([^&#\s]+)$/i);
  if (!m) return raw;
  try { return unpackRef(decodeURIComponent(m[1]).trim()) || raw; } catch { return raw; }
}
