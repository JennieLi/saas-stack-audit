# StackAudit

Deterministic static analysis for AI-assisted full-stack codebases. Catch hidden cost amplification traps, free-tier quota leaks, and scaling bottlenecks before deploying to production—without exposing cloud Billing API keys.

## Why StackAudit?

AI coding assistants (Cursor, Claude Code, Lovable, Bolt) optimize for working features on the happy path, often overlooking infrastructure guardrails. In multi-service stacks, minor code patterns can exhaust free tiers or trigger unexpected usage bills:

- Unauthenticated API routes calling paid LLM endpoints without rate limiting
- Missing `max_tokens`, request timeouts, or prompt caching on large system prompts
- Unbounded Supabase `.select()` queries missing pagination limits or Row Level Security (RLS)
- N+1 database queries inside loops and `useEffect` polling loops

StackAudit scans your repository locally in under 3 seconds using deterministic AST and configuration rules, outputting plain-English risk explanations alongside copy-pasteable fix prompts for your AI coding tool.

## V1 Supported Stack

- **Framework**: Next.js (App Router), React, TypeScript
- **Database & Auth**: Supabase (PostgreSQL, Migrations, Edge Functions)
- **Hosting, Models & Billing**: Vercel, Cloudflare, OpenAI, Anthropic, Stripe, Resend

## Quick Start

### Option A: CLI (Zero Config)

Run directly inside your project root:

```bash
npx stackaudit scan
```

Export findings as a Markdown report:

```bash
npx stackaudit scan --format markdown > audit-report.md
```

### Option B: Local MCP Server (Cursor / Claude Code)

Add StackAudit to your MCP configuration so your AI assistant can scan the repository directly:

```json
{
  "mcpServers": {
    "stackaudit": {
      "command": "npx",
      "args": ["-y", "stackaudit-mcp"]
    }
  }
}
```

Then ask your assistant: *"Run `scan_project_risks` on this repository and help me fix high-severity findings."*

## What It Checks

| Category | Focus Area | Example Checks |
| :--- | :--- | :--- |
| **A. Cost Amplification** | Token burn & unbounded loops | Missing `max_tokens`, missing request `timeout`, uncached long system prompts, N+1 DB queries in loops, `useEffect` fetch loops |
| **B. Abuse Surface** | Public exposure & webhook safety | Unauthenticated routes calling LLM/email APIs, missing rate limits, Stripe webhooks missing signature or idempotency checks |
| **C. Scaling Bottlenecks** | Quota limits & data isolation | Unpaginated `.select()` queries, tables missing `ENABLE ROW LEVEL SECURITY`, client-side `SERVICE_ROLE` leaks, unbounded `maxDuration` |

## Pre-Launch Architecture & Cost Review

Static analysis catches code-level anti-patterns, but cannot verify multi-tenant data isolation, payment state machines, or production environment boundaries. If you are preparing to launch a commercial application with real user data and Stripe billing, you can request a fixed-scope [Pre-Launch Architecture & Cost Audit](#).

## License

MIT

## Reports

StackAudit supports three report formats via `--format <text|json|md>` (default: `text`):

- **`text` (default):** Grouped terminal summary showing severity totals, rule counts, shared remediation advice, and affected `file:line` locations.
- **`json`:** Structured JSON output containing `scannedFiles`, `summary`, sorted `findings`, and `errors` for CI/CD integration.
- **`md`:** Markdown report with a severity summary table and per-rule sections for PR comments or GitHub Actions job summaries.

```bash
stackaudit scan                        # Default plain text report
stackaudit scan -p ./src --format json # JSON output for CI pipelines
stackaudit scan -p ./src --format md   # Markdown output for PRs/summaries
```

Exit codes: 0 when clean or only Medium/Low findings exist, 1 when any Critical or High finding is detected, and 2 for an invalid --format value. See docs/reporting.md for full details and schema documentation.

## Suppressing False Positives

StackAudit supports inline directives (`// stackaudit-disable-next-line SA011 -- reason`, `stackaudit-disable-line`, and SQL `--` comments), file-wide `stackaudit-disable` headers within the first 10 lines, and a root `.stackaudit.json` file with `ignoreRules` and `ignorePaths` globs. See [docs/suppression.md](docs/suppression.md) for examples and details.
