---
name: ship-to-kitchen
description: Safely publish a finished app change to production (yogevcakee.vercel.app). Use when Yogev says to publish / upload / ship / "תעלה" / "תפרסם" a change.
---

# פרסום בטוח לפרודקשן

push ל-`main` = האפליקציה במטבח מתעדכנת מיד. לכן:

1. ודא שאתה ב-branch (לא `main`) ושכל השינויים ב-commit.
2. `npm test` — חייב לעבור. אם נכשל, עצור ודווח.
3. אם השינוי נוגע בסנכרון/דאטה — ודא שעברו את `safe-db-change`, ושנשמרה «נקודה טובה».
4. `./scripts/bump-version.sh` ו-commit.
5. `git push -u origin <branch>` ופתח PR עם `gh pr create` — תיאור בעברית: מה השתנה, איך לבדוק, סיכונים.
6. **שאל את יוגב** אם למזג. רק אחרי "כן" מפורש: `gh pr merge --squash`.
7. אחרי ~2 דקות: `./scripts/verify-deploy.sh`. תגיד ליוגב לפתוח `https://yogevcakee.vercel.app/?force-update=1`.
8. אם משהו נשבר — `gh pr` revert (PR חדש שמבטל), לא force push.
