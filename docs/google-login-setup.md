# הגדרת כניסה עם Google: מה יוגב עושה בעצמו

הסדר חשוב. אל תדלג על שלב 1.

## 1. גיבוי + מיגרציית הגנה (5 דק׳)

1. באפליקציה, במסך הגיבוי: «שמור נקודה טובה».
2. בטרמינל: `./scripts/backup-db.sh`
3. Supabase ← SQL Editor ← להדביק את `supabase/migrations/20261218120000_protect_owner_account.sql` ← Run.
4. לכתוב לClaude «החלתי». Claude בודק בקריאה בלבד שההגנה במקום.

## 2. Google Cloud Console (10 דק׳)

1. להיכנס ל-https://console.cloud.google.com עם yogev.lasri1@gmail.com, וליצור פרויקט חדש (למשל «מעקב יצור»).
2. APIs & Services ← OAuth consent screen:
   - User type: **External**
   - App name: «מעקב יצור», support email: המייל שלך
   - Scopes: להשאיר ברירת מחדל (email, profile, openid)
   - בסוף: **Publish app** (אחרת רק משתמשי «Test users» יוכלו להיכנס)
3. APIs & Services ← Credentials ← Create credentials ← **OAuth client ID**:
   - Application type: **Web application**
   - Authorized JavaScript origins: `https://yogevcakee.vercel.app`
   - Authorized redirect URIs: `https://ravhjceukjsjfigcqgob.supabase.co/auth/v1/callback`
   - Create. מופיעים **Client ID** ו-**Client secret**. לא לשלוח אותם לאף אחד, גם לא לClaude.

## 3. Supabase Dashboard (3 דק׳)

1. https://supabase.com/dashboard/project/ravhjceukjsjfigcqgob/auth/providers ← **Google** ← Enable.
2. להדביק את Client ID ואת Client secret מגוגל ← Save.
3. Authentication ← URL Configuration:
   - Site URL: `https://yogevcakee.vercel.app`
   - Redirect URLs ← Add: `https://yogevcakee.vercel.app/**`
4. Authentication ← Sign In / Providers: לוודא ש-«Allow new users to sign up» **דלוק**
   (אחרת עובד חדש לא יוכל להירשם עם Google. גם כשזה דלוק, הוא נשאר «ממתין» ולא רואה נתונים).

## 4. בדיקה (אחרי שה-PR עולה לאוויר)

1. במחשב: לפתוח את https://yogevcakee.vercel.app/?force-update=1 ← להתנתק ← «המשך עם Google» ← לבחור yogev.lasri1@gmail.com.
   אמור להיכנס כמנהל, עם כל העמדות.
2. Claude בודק בקריאה בלבד שגוגל התחבר **לאותו חשבון** (לא נוצר משתמש כפול).
3. עם מייל גוגל אחר: אמור להופיע «ממתין לאישור», ובעמדת «חשבונות» הוא מופיע ברשימת «ממתינים».
4. באייפון, באפליקציה המותקנת: לנסות כניסה עם Google. אם החזרה נפתחת ב-Safari ולא באפליקציה, באייפון ממשיכים עם סיסמה.

## אם משהו לא עובד

- **הסיסמה תמיד עובדת.** הכניסה עם אימייל וסיסמה לא השתנתה.
- כדי לכבות את Google: Supabase ← Providers ← Google ← Disable. הכפתור יחזיר הודעת שגיאה, והסיסמה ממשיכה לעבוד.
