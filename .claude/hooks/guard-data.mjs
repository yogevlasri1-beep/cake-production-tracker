#!/usr/bin/env node
// PreToolUse guard: blocks commands/SQL that could destroy production data.
// Exit code 2 = block the tool call and show the reason to Claude.
import { readFileSync } from 'node:fs';

let input = {};
try { input = JSON.parse(readFileSync(0, 'utf8') || '{}'); } catch { process.exit(0); }

const tool = String(input.tool_name || '');
const ti = input.tool_input || {};
const text = [ti.command, ti.query, ti.sql, ti.statement, ti.name]
  .filter(Boolean).join('\n');
if (!text) process.exit(0);

const t = text.replace(/\s+/g, ' ');
const isSqlTool = /^mcp__.*supabase/i.test(tool);

// SQL rules apply to Supabase MCP calls and to shell commands that actually reach a database
// (psql, supabase CLI, curl to the REST API). Plain text such as commit messages or PR bodies
// is not checked for SQL keywords.
const reachesDb = isSqlTool || /\b(psql|pg_dump|pg_restore|supabase|sqlite3)\b|\.supabase\.co|\/rest\/v1\//i.test(t);

const sqlRules = [
  // ---- destructive SQL (Bash/psql or Supabase MCP) ----
  [/\bdrop\s+(table|schema|database|function|policy|trigger|view)\b/i, 'DROP של אובייקט במסד הנתונים'],
  [/\btruncate\b/i, 'TRUNCATE מוחק טבלה שלמה'],
  [/\bdelete\s+from\s+[\w."]+\s*(;|$|\)|returning)/i, 'DELETE בלי WHERE'],
  [/\bdelete\s+from\s+[\w."]*(sync_|app_backups|profiles|audit_log)/i, 'מחיקה מטבלאות סנכרון/גיבוי/משתמשים'],
  [/\bupdate\s+[\w."]+\s+set\b(?![^;]*\bwhere\b)/i, 'UPDATE בלי WHERE'],
  [/\balter\s+table\b[^;]*\bdrop\s+column\b/i, 'מחיקת עמודה'],
  [/\b(disable|no\s+force)\s+row\s+level\s+security\b/i, 'כיבוי RLS'],
  [/\bgrant\b[^;]*\bto\s+anon\b/i, 'מתן הרשאה ל-anon (משתמש לא מחובר)'],
];

const cliRules = [
  // ---- dangerous CLI ----
  [/\bsupabase\s+db\s+reset\b/i, 'supabase db reset מוחק את המסד'],
  [/\bsupabase\s+(db\s+push|migration\s+repair|projects\s+delete)\b/i, 'שינוי ישיר במסד הענן דרך CLI'],
  [/\bgit\s+push\b[^|;&]*(\s-f\b|--force)/i, 'git push --force'],
  [/\bgit\s+push\b[^|;&]*\b(origin\s+)?(HEAD:)?main\b/i, 'push ישיר ל-main = עלייה לפרודקשן'],
  [/publish-to-vercel\.sh|trigger-vercel-deploy\.sh/i, 'פרסום לפרודקשן'],
  [/\bvercel\b[^|;&]*(--prod\b|\bpromote\b|\brollback\b|\bremove\b|\brm\b|\benv\s+(rm|add|pull))/i, 'פעולת פרודקשן/סודות ב-Vercel'],
  [/\bgit\s+(reset\s+--hard|clean\s+-[a-z]*f|branch\s+-D)\b/i, 'פקודת git שמוחקת עבודה'],
  [/\brm\s+-[a-z]*r[a-z]*f?\b[^|;&]*(supabase|migrations|\.git\b|backups)/i, 'מחיקת תיקיות קריטיות'],
];

// Writes through the Supabase MCP are never allowed from Claude (read-only by design).
if (isSqlTool && /apply_migration|deploy_edge_function|create_branch|delete_branch|merge_branch|reset_branch|rebase_branch|pause_project|restore_project|create_project/i.test(tool)) {
  console.error(`חסום: ${tool} משנה את פרויקט ה-Supabase. Claude עובד מול Supabase בקריאה בלבד — כתוב קובץ migration ותן ליוגב להחיל אותו.`);
  process.exit(2);
}

const rules = reachesDb ? [...sqlRules, ...cliRules] : cliRules;
for (const [re, why] of rules) {
  if (re.test(t)) {
    console.error(`חסום ע"י guard-data: ${why}.\nאם זה באמת נחוץ — עצור, הסבר ליוגב מה ולמה, ותן לו להריץ את זה בעצמו אחרי גיבוי ("שמור נקודה טובה" + scripts/backup-db.sh).`);
    process.exit(2);
  }
}
process.exit(0);
