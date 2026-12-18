# Suppressing False Positives

StackAudit supports three mechanisms to suppress intentional exceptions or false positives: inline comments, file-wide comments, and project configuration via `.stackaudit.json`. We strongly recommend adding a short reason after `--` on every suppression so reviewers understand why the finding is accepted. Reports show how many findings were suppressed.

## 1. Inline comments

Use `stackaudit-disable-next-line` or `stackaudit-disable-line` inside `//`, `/* ... */`, or SQL `--` comments. Specify one or more rule IDs (space- or comma-separated), or omit IDs to suppress all rules on that line. Append `-- <reason>` to document the rationale.

```ts
// stackaudit-disable-next-line SA011 -- admin export is capped by a date filter upstream
const { data } = await supabase.from('invoices').select('*');

// stackaudit-disable-next-line SA011, SA014 -- internal migration script
export async function POST() {}

/* stackaudit-disable-next-line -- generated wrapper */
callExternalApi();

const res = await fetch('https://example.com'); // stackaudit-disable-line SA002 -- local healthcheck
```

In SQL migration files:

```sql
-- stackaudit-disable-next-line SA012 -- internal lookup table without tenant data
CREATE TABLE app_versions (version text primary key);
```

## 2. File-wide comments

Use `stackaudit-disable` (without `-line` or `-next-line`) within the first 10 lines of a file to suppress specific rules or all rules across the file. Directives after line 10 are ignored.

```ts
/* stackaudit-disable SA014 -- route runs with the platform default duration */
export async function POST(req: Request) {}
```

## 3. Project configuration (`.stackaudit.json`)

Create `.stackaudit.json` in the project root to ignore rules globally or exclude paths with simple globs (`**`, `*`, `?`). Paths are matched relative to the project root using forward slashes.

```json
{
  "ignoreRules": ["SA014"],
  "ignorePaths": ["app/api/legacy/**", "src/generated/*.ts"]
}
```

Invalid JSON or wrong field types do not crash the scan; the file is ignored and a `{ "ruleId": "config", "error": "..." }` entry is recorded in `ScanResult.errors`.
