# StackAudit Reporting (v2)

StackAudit supports three output formats via the `--format` flag on the `scan` command, enabling terminal triage, CI/CD automation, and pull-request or documentation summaries.

## Output Formats

| Format | Flag | Description |
| --- | --- | --- |
| **Plain Text** (default) | `--format text` (or omitted) | Human-readable terminal output with severity counts, rule breakdowns, and findings grouped by rule ID. |
| **JSON** | `--format json` | Structured, machine-readable JSON payload with 2-space indentation for CI pipelines, dashboards, and custom scripts. |
| **Markdown** | `--format md` | GitHub-flavored Markdown report with a severity summary table and per-rule sections suitable for PR comments or job summaries. |

### Example Commands

```bash
# Default plain text report on current directory
stackaudit scan

# Explicit plain text report on a target path
stackaudit scan --path ./src --format text

# Machine-readable JSON report redirected to a file
stackaudit scan -p . --format json > stackaudit-report.json

# Markdown report for CI job summaries or PR comments
stackaudit scan -p . --format md > stackaudit-report.md
```

## Summary & Rule Grouping

When issues are detected, StackAudit aggregates and sorts findings consistently across all formats:

- **Severity Summary:** Displays total finding counts broken down by severity in strict priority order (Critical > High > Medium > Low). In text and md formats, severities with 0 findings are omitted.
- **Rule Breakdown:** Summarizes finding counts per rule ID sorted by occurrence count descending, then alphabetically by ruleId.
- **Rule Grouping (text and md):** Findings sharing the same ruleId are grouped together so the shared rule explanation and remediation guidance (Fix:) are printed once, followed by every affected file:line location sorted by file path and line number. Groups are ordered by highest severity in the group, then location count descending, then ruleId.
- **Rule Errors:** Any non-fatal rule execution errors encountered during scanning are reported at the end of the output.

If no issues are detected, text and md reports output `No cost amplification or abuse risks detected.`

## JSON Schema (--format json)

The JSON output serializes a single object with the following top-level fields:

| Field | Type | Description |
| --- | --- | --- |
| scannedFiles | number | Total number of source files analyzed during the scan. |
| summary | object | Aggregated counts across all findings. |
| summary.total | number | Total number of findings detected. |
| summary.bySeverity | Record<Severity, number> | Counts keyed by "Critical", "High", "Medium", and "Low" (all four keys are always present, defaulting to 0). |
| summary.byRule | Record<string, number> | Counts keyed by rule ID (e.g. { "SA007": 2, "SA002": 1 }). |
| findings | Finding[] | All findings sorted by severity (Critical > High > Medium > Low), ruleId, file, and line. Each item contains ruleId, severity, category, file, line, message, and fix. |
| errors | Array<{ ruleId: string; error: string }> | List of any rule-level runtime errors encountered during the scan. |

## Exit Codes

| Exit Code | Meaning |
| --- | --- |
| 0 | Scan completed cleanly or detected only Medium and/or Low severity findings. |
| 1 | Scan detected one or more Critical or High severity findings (or failed due to an invalid scan path / runtime error). |
| 2 | Invalid CLI argument (such as an unsupported value passed to --format). |

## Example Plain Text Report

```plaintext
StackAudit scanned 15 file(s).
Found 3 issue(s): 2 High, 1 Medium
By rule: SA007 x2, SA002 x1

[High] SA007 — 2 location(s)
Public mutating API route has no rate limiting; flooding or accidental client loops can exhaust downstream quota and serverless budget.
Fix: Add a per-IP or per-user rate limiter (e.g. @upstash/ratelimit) before expensive work and return HTTP 429 with a Retry-After header; if rate limiting is enforced in middleware or at the edge, this finding can be suppressed.
  - app/api/chat/route.ts:8
  - app/api/generate/route.ts:12

[Medium] SA002 — 1 location(s)
External LLM API call lacks an explicit timeout or abort signal, risking hung execution and prolonged serverless billing.
Fix: Pass per-request options such as { timeout: 30000 } or { signal: AbortSignal.timeout(10000) } as the second argument, or configure timeout on the SDK client constructor.
  - lib/ai.ts:24
```
