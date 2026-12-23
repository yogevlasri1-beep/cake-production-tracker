/**
 * Vercel serverless: פענוח חשבונית עם Gemini / OpenAI.
 * מפתח: GEMINI_API_KEY או OPENAI_API_KEY בהגדרות הפרויקט ב-Vercel.
 */

const GEMINI_INVOICE_MODELS = [
  'gemini-3.8-flash',
  'gemini-3.6-flash',
  'gemini-3.5-flash-lite',
];
const GEMINI_TIMEOUT_MS = 12000;

const PROMPT = `אתה מפענח חשבוניות ספקים בעברית למאפייה.
חלץ JSON בלבד, בלי markdown.
חשוב:
- כל ספק כותב אחרת: מחיר לק״ג / מחיר לאריזה / כמות בתוך שם החומר / עמודה נפרדת.
- אם כתוב «קמח 25 קג» אז packageWeightKg=25.
- אריזות (קרטונים, קופסאות, שקיות): אם כתוב כמה יחידות בתוך האריזה/הקרטון («400 יח' בקרטון», «קרטון 1000 יח'») → unitsPerPackage=400. אחרת null.
- priceBasis: per_kg | per_package | per_unit.
- unitPrice לפי priceBasis, לא סכום השורה.
- אל תמציא שורות.
- חלץ פרטי ספק שמופיעים בחשבונית בלבד: שם, ח.פ./ע.מ., טלפון, כתובת, אימייל.
מבנה:
{"supplierName":"","supplierVatId":"","supplierPhone":"","supplierAddress":"","supplierEmail":"","invoiceNumber":"","invoiceDate":"YYYY-MM-DD","currency":"ILS","notes":"","lines":[{"name":"","sku":"","quantity":0,"unit":"","packageWeightKg":null,"unitsPerPackage":null,"unitPrice":0,"lineTotal":0,"priceBasis":"per_kg","synonymHint":"","notes":""}]}`;

const LABEL_PROMPT = `אתה קורא מדבקה או הדפסה על אריזת חומר גלם במאפייה (שק, קרטון, דלי, בקבוק).
המדבקות שונות מאוד: לפעמים מדבקה מודפסת, לפעמים הטבעה/הדפסת דיו על האריזה עצמה.
חלץ JSON בלבד, בלי markdown:
{"productName":"","supplierName":"","sku":"","barcode":"","lot":"","expiresAt":"YYYY-MM-DD","productionDate":"YYYY-MM-DD","packageWeightKg":null,"confidence":"high|medium|low","notes":""}
חשוב:
- lot: מספר אצווה/מנה. מופיע כ-LOT, L, Lot No, Batch, אצווה, מנה, או רצף ליד תאריך. העתק בדיוק, כולל אותיות.
- expiresAt: תאריך תפוגה (EXP, BBE, Best before, יפוג, ת.תפוגה, לשימוש עד, בתוקף עד). המר ל-YYYY-MM-DD.
  אם יש רק חודש ושנה — היום האחרון בחודש. תאריך ייצור (PROD, MFG, ת.ייצור) נכנס ל-productionDate, לא לתוקף.
  פורמט ישראלי/אירופי: יום/חודש/שנה.
- barcode: רק ספרות שמופיעות מתחת לברקוד (EAN/UPC), אם קריאות.
- sku: מק״ט/קוד פריט של הספק אם כתוב.
- אל תמציא. שדה לא קריא — מחרוזת ריקה. ציין ב-notes מה לא היה ברור.`;

// חייב להיות זהה ל-payrollParsePrompt() ב-js/payroll-import.js (מגרסה 672)
const PAYROLL_PROMPT = `אתה קורא «דוח מעסיק» חודשי מתוכנת שכר ישראלית (שיקלולית או דומה) — טבלה של עובדים.
חלץ JSON בלבד, בלי markdown:
{"companyName":"","month":"YYYY-MM","employees":[{"employeeNo":"","lastName":"","firstName":"","gross":0,"nationalInsurance":0,"healthTax":0,"incomeTax":0,"pension":0,"netPay":0,"employerCost":0,"hoursActual":0,"hoursPaid":0,"daysPaid":0,"daysActual":0}],"totals":{"employeeCount":0,"gross":0,"netPay":0,"employerCost":0,"hoursActual":0,"hoursPaid":0},"notes":""}
עמודות נפוצות: מספר עובד, שם משפחה, שם פרטי, ברוטו, ב.ל. (=nationalInsurance), דמי בריאות (=healthTax), מס הכנסה (=incomeTax), גמל+קה״ל (=pension), נטו לתשלום (=netPay), עלות מעסיק (=employerCost), שעות בפועל (=hoursActual), שעות משולמות (=hoursPaid), ימים משולמים, ימים בפועל.
חשוב:
- שורה לכל עובד בדיוק כמו בטבלה. אל תמציא ואל תדלג. שורת «סה״כ» נכנסת ל-totals, לא ל-employees.
- מספרים בלי פסיקים ובלי ₪. תא ריק = 0.
- month: מכותרת הדוח («דוח מעסיק לחודש 11/2026» → "2026-11"), לא מתאריך ההפקה.
- הדוח בעברית מימין לשמאל: שים לב שכל מספר נכנס לעמודה הנכונה לפי הכותרת שמעליו.
- אם משהו לא קריא — כתוב ב-notes.`;

// חייב להיות זהה ל-trialBalanceParsePrompt() ב-js/trial-balance-import.js (מגרסה 673)
const TRIAL_BALANCE_PROMPT = `אתה קורא «מאזן בוחן» חודשי מחשבשבת (עברית). העמודות: מיון, חשבון, שם חשבון, חובה, זכות, הפרש.
צריך רק את חלק רווח והפסד: חשבונות שמספר המיון שלהם 700 ומעלה (הכנסות, קניות, הוצאות רכב, הנהלה וכלליות, מימון וכו').
אל תחזיר חשבונות מאזן (מיון מתחת ל-700: קופות, בנקים, לקוחות, ספקים, מע״מ, עובדים, רכוש קבוע).
חלץ JSON בלבד, בלי markdown:
{"companyName":"","periodStart":"YYYY-MM-DD","periodEnd":"YYYY-MM-DD","accounts":[{"sortCode":"","accountCode":"","accountName":"","debit":0,"credit":0}],"groupTotals":[{"sortCode":"","debit":0,"credit":0}],"plTotal":{"debit":0,"credit":0},"notes":""}
חשוב:
- periodStart/periodEnd: מ«ת.אסמכתא: מ- 01/11/26 עד- 30/11/26» (יום/חודש/שנה) → "2026-11-01" / "2026-11-30".
- debit = עמודת חובה, credit = עמודת זכות. תא ריק = 0. מספרים בלי פסיקים.
- groupTotals: שורות «סה״כ לקבוצה: <מיון>» רק כשהמיון הוא 3 ספרות (למשל 700, 710, 740, 750) ומ-700 ומעלה.
- plTotal: שורת «סה״כ לקבוצה: **7» (סה״כ כל רווח והפסד).
- שורה לכל חשבון בדיוק כמו בדוח. אל תמציא ואל תדלג. אם משהו לא קריא — כתוב ב-notes.`;

// חייב להיות זהה ל-specParsePrompt() ב-js/spec-scan.js
const SPEC_PROMPT = `אתה קורא «מפרט מוצר» (מפרט טכני / Product Specification / תעודת מוצר) של חומר גלם שמגיע מספק למאפייה.
המפרט יכול להיות בעברית או בשפה אחרת, ב-PDF, תמונה, Word או אקסל. התשובה תמיד בעברית: אם המפרט בשפה אחרת — תרגם.
חלץ JSON בלבד, בלי markdown:
{"language":"he|en|...","productName":"","productNameOriginal":"","legalName":"","sku":"","barcode":"","manufacturer":"","contains":[],"mayContain":[],"ingredients":"","ingredientsOriginal":"","kosher":"","diet":"","gmo":"","origin":"","storage":"","storageOpened":"","shelfLife":"","microbiology":"","nutrition":{"energyKcal":null,"fat":null,"saturatedFat":null,"carbs":null,"sugars":null,"fiber":null,"protein":null,"sodiumMg":null,"saltG":null},"specDate":"YYYY-MM-DD","specVersion":"","confidence":"high|medium|low","notes":""}
contains = אלרגנים שהמוצר מכיל (Contains / מכיל / מרכיבים אלרגניים).
mayContain = אלרגנים שהמוצר עלול להכיל (May contain / Traces of / עלול להכיל / עקבות / מיוצר במפעל שמייצר גם / קו ייצור משותף).
ערכים מותרים בלבד ל-contains ול-mayContain:
gluten (גלוטן, חיטה, שעורה, שיפון, שיבולת שועל), milk (חלב, לקטוז, חמאה, אבקת חלב), eggs (ביצים), peanuts (בוטנים), tree_nuts (אגוזים: שקדים, לוז, קשיו, פקאן, פיסטוק, מלך וכו'), sesame (שומשום), soy (סויה), mustard (חרדל), celery (סלרי), lupin (תורמוס), fish (דגים), crustaceans (סרטנאים), molluscs (רכיכות), sulphites (סולפיטים, גופרית דו-חמצנית).
חשוב:
- אם המפרט כותב במפורש «לא מכיל» / «free from» / «—» ליד אלרגן — אל תכניס אותו.
- אלרגן שמופיע גם במכיל וגם בעלול להכיל — רק ב-contains.
- ingredients: כל הרכיבים בעברית, בשורה אחת, באותו סדר כמו במפרט. רכיב שמורכב מכמה רכיבים — הפירוט שלו בסוגריים. אחוזים ומספרי E — רק אם כתובים.
- אם המפרט לא בעברית: ingredientsOriginal ו-productNameOriginal = הטקסט המקורי בדיוק כפי שכתוב. בעברית — מחרוזת ריקה.
- legalName: השם החוקי / תיאור המוצר (למשל «שוקולד מריר 55% מוצקי קקאו»), אם כתוב.
- kosher: גוף הכשרות וסוג (פרווה/חלבי) כפי שכתוב.
- diet: צמחוני / טבעוני / לא מתאים, רק אם כתוב. gmo: מה שכתוב על הנדסה גנטית.
- shelfLife: חיי מדף כפי שכתוב (למשל «12 חודשים»). storage: תנאי אחסון. storageOpened: אחסון ותוקף אחרי פתיחה.
- microbiology: ערכי בדיקות מיקרוביולוגיה בשורה אחת (למשל «ספירה כללית עד 10,000; סלמונלה: שלילי ב-25 ג׳»).
- nutrition: מספרים ל-100 גרם או 100 מ״ל בלבד. אם הטבלה היא למנה ולא ל-100 — השאר null וכתוב ב-notes. מה שלא כתוב = null.
- specDate: תאריך המפרט/הגרסה אם מופיע. specVersion: מספר גרסה / מהדורה. אחרת מחרוזת ריקה.
- sku: מק״ט/קוד פריט של הספק אם כתוב. barcode: ספרות הברקוד אם כתובות.
- אם יש במסמך כמה מוצרים — קרא רק את הראשון, וכתוב ב-notes שיש עוד.
- אל תמציא. שדה שלא כתוב — מחרוזת ריקה או מערך ריק. ציין ב-notes מה לא היה ברור.`;

// חייב להיות זהה ל-recipeParsePrompt() ב-js/recipe-scan.js (מגרסה 757)
const RECIPE_PROMPT = `אתה קורא מתכונים של מאפייה וקונדיטוריה: קובץ מודפס, טבלה, צילום או כתב יד. התשובה תמיד בעברית: אם המתכון בשפה אחרת — תרגם.
חלץ JSON בלבד, בלי markdown:
{"recipes":[{"title":"","category":"","ingredients":[{"name":"","quantity":null,"unit":"kg|g|l|ml|other","unitText":"","material":""}],"writtenTotalKg":null,"steps":[],"notes":"","portionWeightGrams":null,"params":{"mixMinutes":null,"mixSlowMinutes":null,"mixFastMinutes":null,"doughTempC":null,"restMinutes":null,"proofMinutes":null,"proofTempC":null,"proofHumidity":null,"bakeLossPct":null},"bake":{"tempC":null,"minutes":null,"steamSeconds":null},"unclear":""}]}
חשוב:
- אם יש במסמך כמה מתכונים — החזר את כולם, כל אחד בנפרד. חלק עם רשימת חומרים משלו (בצק, מלית, ציפוי) הוא מתכון נפרד, עם שם ברור.
- ingredients: שורה לכל חומר, באותו סדר כמו במתכון. אל תדלג ואל תמציא. שורת סה״כ היא לא חומר: היא נכנסת ל-writtenTotalKg בק״ג.
- name: שם החומר בדיוק כמו שכתוב (מתורגם לעברית אם צריך), בלי הכמות ובלי היחידה.
- quantity: מספר בלבד. שבר הופך לעשרוני (חצי = 0.5). אל תמיר בין יחידות ואל תחשב. כמות לא קריאה או לא כתובה = null.
- unit: רק אם כתוב ק״ג, גרם, ליטר או מ״ל. כל דבר אחר (יחידות, כפות, כוסות, אחוזים) = other, והיחידה כפי שכתובה נכנסת ל-unitText.
- אם יש כמה עמודות כמות (כמה גדלים) — קח את העמודה הראשונה וכתוב ב-unclear אילו עמודות יש עוד.
- material: אם בקטלוג המקומי (materials) יש חומר שהוא אותו דבר — השם שלו בדיוק כמו בקטלוג. אם לא בטוח — מחרוזת ריקה.
- category: אם אחת מ-recipeCategories בקטלוג מתאימה — העתק אותה בדיוק. אחרת מחרוזת ריקה.
- steps: שלבי ההכנה לפי הסדר, כל שלב בנפרד, בלי מספור. notes: כל מה שכתוב ולא נכנס למקום אחר.
- portionWeightGrams: משקל יחידה / כדור / תבנית בגרם, רק אם כתוב.
- params: זמני לישה, מנוחה והתפחה בדקות, טמפרטורות במעלות. bake: אפייה. רק מה שכתוב, אחרת null.
- unclear: מה לא היה קריא או לא ברור, במילים פשוטות. אם הכול ברור — מחרוזת ריקה.`;

// ציבוריים ממילא (נמצאים גם בקוד הלקוח, js/supabase-backup.js) — משמשים רק לאימות המשתמש.
const SUPABASE_URL = process.env.SUPABASE_URL || 'https://ravhjceukjsjfigcqgob.supabase.co';
const SUPABASE_PUBLISHABLE_KEY = process.env.SUPABASE_PUBLISHABLE_KEY || 'sb_publishable_sqjU-cQOQnQiqh7-_5Fi4g_6azXKnad';
const AUTH_TIMEOUT_MS = 6000;

function json(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

/** רק משתמש מחובר ופעיל (profiles.status = active) יכול להפעיל סריקת AI על חשבון המפעל. */
async function requireActiveUser(req) {
  const header = String(req.headers?.authorization || '');
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!token || token === SUPABASE_PUBLISHABLE_KEY) return null;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), AUTH_TIMEOUT_MS);
  try {
    const headers = { apikey: SUPABASE_PUBLISHABLE_KEY, Authorization: `Bearer ${token}` };
    const userRes = await fetch(`${SUPABASE_URL}/auth/v1/user`, { headers, signal: ctrl.signal });
    if (!userRes.ok) return null;
    const user = await userRes.json().catch(() => null);
    if (!user?.id) return null;
    const profRes = await fetch(
      `${SUPABASE_URL}/rest/v1/profiles?id=eq.${encodeURIComponent(user.id)}&select=status`,
      { headers, signal: ctrl.signal },
    );
    if (!profRes.ok) return null;
    const rows = await profRes.json().catch(() => []);
    return Array.isArray(rows) && rows[0]?.status === 'active' ? user : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function parseModelJson(text) {
  const raw = String(text || '').trim();
  const fence = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const body = fence ? fence[1] : raw;
  const start = body.indexOf('{');
  const end = body.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('ה-AI לא החזיר חשבונית מובנית');
  return JSON.parse(body.slice(start, end + 1));
}

function splitDataUrl(dataUrl) {
  const m = String(dataUrl || '').match(/^data:([^;]+);base64,(.+)$/);
  if (!m) return null;
  return { mimeType: m[1], base64: m[2] };
}

function isCapacityError(raw, status) {
  const code = Number(status);
  if (code === 503 || code === 429) return true;
  return /high demand|unavailable|overloaded|resource exhausted|rate limit|quota|try again later|UNAVAILABLE|no longer available|not found|NOT_FOUND/i.test(String(raw || ''));
}

function hebrewGeminiError(raw, status) {
  const text = String(raw || '').trim();
  if (/api key not valid|invalid api key|api_key_invalid/i.test(text)) {
    return 'מפתח ה-AI לא תקין. צרו מפתח חדש ב-Google AI Studio.';
  }
  if (isCapacityError(text, status)) {
    return 'הסריקה עמוסה אצל Google כרגע. נסו שוב בעוד כמה שניות.';
  }
  return text || 'Gemini נכשל';
}

async function fetchGeminiModel(apiKey, model, parts, timeoutMs = GEMINI_TIMEOUT_MS) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts }],
          generationConfig: { responseMimeType: 'application/json' },
        }),
        signal: ctrl.signal,
      },
    );
    const data = await res.json().catch(() => ({}));
    return { res, data };
  } finally {
    clearTimeout(timer);
  }
}

async function parseGemini(files, catalog, apiKey, prompt = PROMPT, timeoutMs = GEMINI_TIMEOUT_MS) {
  const parts = [
    { text: prompt },
    { text: `קטלוג מקומי לעזרה:\n${JSON.stringify(catalog || {}).slice(0, 12000)}` },
  ];
  for (const file of files || []) {
    if (file?.text) {
      parts.push({ text: String(file.text).slice(0, 20000) });
      continue;
    }
    const split = splitDataUrl(file.dataUrl);
    if (!split) continue;
    if (split.mimeType === 'text/plain') {
      try {
        parts.push({ text: Buffer.from(split.base64, 'base64').toString('utf8').slice(0, 20000) });
      } catch { /* skip */ }
      continue;
    }
    parts.push({ inline_data: { mime_type: split.mimeType, data: split.base64 } });
  }
  let lastErr = null;
  for (const model of GEMINI_INVOICE_MODELS) {
    try {
      const { res, data } = await fetchGeminiModel(apiKey, model, parts, timeoutMs);
      if (!res.ok) {
        const raw = data?.error?.message || '';
        lastErr = new Error(hebrewGeminiError(raw, res.status));
        lastErr.code = isCapacityError(raw, res.status) ? 'capacity' : 'gemini';
        if (lastErr.code === 'capacity' || res.status === 404) continue;
        throw lastErr;
      }
      const text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text).join('\n') || '';
      try {
        return parseModelJson(text);
      } catch (parseErr) {
        lastErr = parseErr;
        continue;
      }
    } catch (err) {
      if (err?.code === 'capacity' || err?.name === 'AbortError' || /timeout/i.test(err?.message || '')) {
        lastErr = err.code === 'capacity'
          ? err
          : new Error('הסריקה עמוסה אצל Google כרגע. נסו שוב בעוד כמה שניות.');
        continue;
      }
      throw err;
    }
  }
  throw lastErr || new Error('הסריקה עמוסה אצל Google כרגע. נסו שוב בעוד כמה שניות.');
}

async function parseOpenAi(files, catalog, apiKey, prompt = PROMPT) {
  const content = [
    { type: 'text', text: prompt },
    { type: 'text', text: `קטלוג מקומי לעזרה:\n${JSON.stringify(catalog || {}).slice(0, 12000)}` },
  ];
  for (const file of files || []) {
    if (file?.text) {
      content.push({ type: 'text', text: String(file.text).slice(0, 20000) });
      continue;
    }
    if (!file?.dataUrl) continue;
    if (String(file.mimeType || '').includes('pdf')) {
      content.push({ type: 'text', text: `קובץ PDF: ${file.name || ''}` });
      continue;
    }
    content.push({ type: 'image_url', image_url: { url: file.dataUrl } });
  }
  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: 'gpt-4o-mini',
      temperature: 0.1,
      response_format: { type: 'json_object' },
      messages: [{ role: 'user', content }],
    }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data?.error?.message || 'OpenAI נכשל');
  return parseModelJson(data?.choices?.[0]?.message?.content || '');
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    json(res, 405, { error: 'POST only' });
    return;
  }
  const user = await requireActiveUser(req);
  if (!user) {
    json(res, 401, { error: 'צריך להתחבר לאפליקציה כדי לסרוק חשבונית', code: 'auth' });
    return;
  }
  const geminiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || '';
  const openAiKey = process.env.OPENAI_API_KEY || '';
  if (!geminiKey && !openAiKey) {
    json(res, 501, { error: 'חסר מפתח AI בשרת', code: 'missing-key' });
    return;
  }
  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    const files = Array.isArray(body.files) ? body.files.slice(0, 6) : [];
    if (!files.length) {
      json(res, 400, { error: 'לא נשלח מסמך' });
      return;
    }
    const isLabel = body.mode === 'label';
    const isPayroll = body.mode === 'payroll';
    const isTrialBalance = body.mode === 'trial_balance';
    const isSpec = body.mode === 'spec';
    const isRecipe = body.mode === 'recipe';
    const prompt = isRecipe ? RECIPE_PROMPT : isSpec ? SPEC_PROMPT : isTrialBalance ? TRIAL_BALANCE_PROMPT : isPayroll ? PAYROLL_PROMPT : isLabel ? LABEL_PROMPT : PROMPT;
    // מאזן בוחן / מפרט / מתכונים = כמה עמודים → יותר זמן לדגם (מגבלת הפונקציה 30 שנ׳)
    const timeoutMs = (isTrialBalance || isSpec || isRecipe) ? 25000 : GEMINI_TIMEOUT_MS;
    const result = geminiKey
      ? await parseGemini(files, body.catalog, geminiKey, prompt, timeoutMs)
      : await parseOpenAi(files, body.catalog, openAiKey, prompt);
    const source = geminiKey ? 'gemini' : 'openai';
    if (isPayroll) {
      json(res, 200, { payroll: result, source });
      return;
    }
    if (isTrialBalance) {
      json(res, 200, { trialBalance: result, source });
      return;
    }
    if (isSpec) {
      json(res, 200, { spec: result, source });
      return;
    }
    if (isRecipe) {
      json(res, 200, { recipe: result, source });
      return;
    }
    json(res, 200, isLabel
      ? { label: result, source: geminiKey ? 'gemini' : 'openai' }
      : { invoice: result, source: geminiKey ? 'gemini' : 'openai' });
  } catch (err) {
    json(res, 500, {
      error: err.message || 'פענוח נכשל',
      code: err.code || 'server',
    });
  }
}
