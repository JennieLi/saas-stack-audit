# StackAudit — Detailed Architecture & Rule Design

## 1. Design Principles & Boundaries

1. **Zero Credential Exposure**: Never require users to supply cloud Billing API keys, provider admin tokens, or read-only IAM credentials. All analysis operates strictly on local repository files.
2. **Deterministic Execution (No Runtime LLM Calls)**: Static checks use AST pattern matching and configuration parsers rather than LLM inference. Scans must complete in under 3 seconds for a typical 100-file repository with reproducible output.
3. **Actionable Output for Non-Infra Builders**: Every finding must include a concise risk mechanism explanation and a structured remediation prompt that users can paste directly into Cursor or Claude Code.
4. **V1 Scope Constraints**:
   - **Included**: Next.js (App Router), React, TypeScript, Supabase, Vercel, OpenAI, Anthropic, Stripe, Resend.
   - **Excluded in V1**: Runtime cloud spend ingestion, multi-cloud billing reconciliation, Python/Go backends, and automated code auto-patching.

---

## 2. Repository Directory Structure

```text
stackaudit/
├── docs/
│   ├── design.md               # System architecture and rule specifications
│   └── roadmap.md              # 12-week execution and consulting conversion plan
├── rules/
│   ├── providers/              # Reference free-tier thresholds (YAML)
│   │   ├── vercel.yaml
│   │   ├── supabase.yaml
│   │   └── openai.yaml
│   └── patterns/               # Declarative rule definitions (YAML)
│       ├── category-a-cost.yaml
│       ├── category-b-abuse.yaml
│       └── category-c-scaling.yaml
├── core/
│   ├── parser/
│   │   ├── context-detector.ts # Parses package.json, vercel.json, supabase/config.toml
│   │   └── ast-scanner.ts      # ast-grep / Tree-sitter traversal engine
│   ├── analyzer/
│   │   ├── rule-engine.ts      # Matches AST/config nodes against rule specs
│   │   └── triage-scorer.ts    # Evaluates architectural complexity for consulting hook
│   └── reporter/
│       ├── terminal.ts         # Colored CLI summary formatter
│       ├── markdown.ts         # Structured audit report + AI fix prompts
│       └── json.ts             # Machine-readable output for MCP / CI
├── interfaces/
│   ├── cli/
│   │   └── index.ts            # CLI entry point (`stackaudit scan`)
│   └── mcp/
│       └── server.ts           # MCP Server exposing `scan_project_risks`
└── tests/
    └── fixtures/               # Positive and negative test cases per rule
```

---

## 3. Core Data Models (`core/types.ts`)

```typescript
export type Severity = 'high' | 'medium' | 'low';
export type RuleCategory = 'cost-amplification' | 'abuse-surface' | 'scaling-bottleneck';

export interface ProjectContext {
  rootDir: string;
  detectedFrameworks: string[];      // e.g., ['nextjs-app-router', 'react']
  detectedProviders: string[];       // e.g., ['supabase', 'openai', 'stripe', 'vercel']
  hasPaymentIntegration: boolean;
  hasMultiTenantSchema: boolean;
  hasCronJobs: boolean;
  cronSchedules: string[];
}

export interface RuleSpec {
  id: string;                        // e.g., 'COST-A1'
  title: string;
  category: RuleCategory;
  severity: Severity;
  requiredProviders: string[];       // Skip rule if provider is absent in ProjectContext
  targetGlob: string[];              // e.g., ['app/api/**/route.ts']
  riskMechanism: string;             // Plain-English explanation of how this drains quota/money
  remediationPrompt: string;         // Copy-pasteable prompt for Cursor / Claude Code
}

export interface ScanFinding {
  ruleId: string;
  title: string;
  category: RuleCategory;
  severity: Severity;
  filePath: string;
  startLine: number;
  endLine: number;
  codeSnippet: string;
  riskMechanism: string;
  remediationPrompt: string;
}

export interface TriageAssessment {
  complexityLevel: 'standard' | 'elevated' | 'commercial-critical';
  triggers: string[];                // e.g., ['stripe-webhooks', 'multi-tenant-tables']
  recommendation: string;            // Keep / Fix / Human Review guidance
}

export interface ScanReport {
  timestamp: string;
  context: ProjectContext;
  findings: ScanFinding[];
  triage: TriageAssessment;
  durationMs: number;
}
```

---

## 4. Parsing & Analysis Pipeline

1. **Context Detection (`context-detector.ts`)**:
   - Reads `package.json` dependencies (`next`, `@supabase/supabase-js`, `openai`, `@anthropic-ai/sdk`, `stripe`, `resend`).
   - Inspects `vercel.json` for `crons` arrays and `functions` memory/duration overrides.
   - Scans `supabase/migrations/*.sql` for table definitions (`CREATE TABLE`), RLS statements, and multi-tenant indicators (`organization_id`, `team_id`, `workspace_id`).
2. **Rule Filtering & AST Matching (`ast-scanner.ts` & `rule-engine.ts`)**:
   - Filters active rules based on `ProjectContext.detectedProviders` to avoid irrelevant warnings.
   - Executes `ast-grep` structural patterns over `.ts`, `.tsx`, and `.sql` files, ignoring `node_modules`, `.next`, `dist`, and `.git`.
   - Deduplicates findings by `(ruleId, filePath, startLine)`.
3. **Architecture Complexity Triage (`triage-scorer.ts`)**:
   - Evaluates whether the codebase crosses from a simple single-user prototype into a commercial system requiring manual review.
   - **Trigger Condition**: `hasPaymentIntegration === true` AND (`hasMultiTenantSchema === true` OR `highSeverityFindings >= 3`).
   - Appends a structured triage notice explaining why automated AI refactoring carries state-consistency risks for billing and tenant isolation.

---

## 5. V1 Rule Specifications (15 Core Rules)

### Category A: Cost Amplification & Unbounded Loops

| Rule ID | Target & Detection Logic | Severity | Risk Mechanism |
| :--- | :--- | :--- | :--- |
| **COST-A1** | `openai.chat.completions.create` or `anthropic.messages.create` calls missing `max_tokens` / `max_completion_tokens`. | **High** | Runaway model generations or prompt injection can consume maximum context output tokens on a single request. |
| **COST-A2** | External LLM or HTTP SDK calls missing an explicit `timeout` or `AbortSignal.timeout`. | **Medium** | Hanging upstream API connections keep serverless functions alive until platform timeout limits, burning GB-seconds. |
| **COST-A3** | Static system prompt string literals exceeding 2,000 characters without Anthropic `cache_control` or provider caching structure. | **Medium** | Repeatedly sending large static instructions bills full input token rates on every turn instead of discounted cache reads. |
| **COST-A4** | React `useEffect` hooks containing `fetch` or Supabase client calls without a dependency array or with inline object/array dependencies. | **High** | Triggers continuous re-render polling loops in user browsers, rapidly exhausting API rate limits and database read quotas. |
| **COST-A5** | `await` calls to Supabase or external APIs inside `for`, `while`, or `.map()` blocks. | **High** | N+1 query pattern multiplies database row reads and serverless execution time linearly with list size. |

### Category B: Exposure Surface & Abuse Prevention

| Rule ID | Target & Detection Logic | Severity | Risk Mechanism |
| :--- | :--- | :--- | :--- |
| **ABUSE-B1** | Next.js `app/api/**/route.ts` handlers invoking OpenAI/Anthropic SDKs without `getUser()`, `auth()`, or session verification calls. | **High** | Publicly accessible AI endpoints can be discovered and scripted by bots to drain API credits within hours. |
| **ABUSE-B2** | Public `app/api/**/route.ts` handlers missing rate-limiting imports/calls (e.g., `@upstash/ratelimit` or custom limiter middleware). | **High** | Even authenticated users or accidental client loops can flood endpoints without per-IP or per-user throttling. |
| **ABUSE-B3** | Email/SMS SDK calls (`resend.emails.send`, Twilio) inside unauthenticated API routes. | **High** | Exposes transactional messaging quotas to spam abuse and domain reputation suspension. |
| **ABUSE-B4** | Stripe webhook route handlers missing `stripe.webhooks.constructEvent`. | **High** | Allows spoofed POST requests to trigger paid account upgrades or downstream fulfillment workflows. |
| **ABUSE-B5** | Stripe `checkout.session.completed` or `invoice.paid` handlers missing database lookups/inserts for `event.id` deduplication. | **Medium** | Stripe retries unacknowledged webhooks for up to 72 hours, causing duplicate credit grants or recursive external API calls. |

### Category C: Data & Scaling Bottlenecks

| Rule ID | Target & Detection Logic | Severity | Risk Mechanism |
| :--- | :--- | :--- | :--- |
| **SCALE-C1** | Supabase `.from(...).select(...)` chains without `.limit()`, `.range()`, or `.single()` / `.maybeSingle()`. | **Medium** | Fetches entire tables into serverless memory as row counts grow, exhausting Supabase egress bandwidth and function RAM. |
| **SCALE-C2** | `CREATE TABLE` statements in `supabase/migrations/*.sql` lacking a corresponding `ALTER TABLE ... ENABLE ROW LEVEL SECURITY`. | **High** | Exposes table rows directly through Supabase's public PostgREST API using the anonymous client key. |
| **SCALE-C3** | Client components (`'use client'`) or `NEXT_PUBLIC_*` variables referencing `SERVICE_ROLE` or secret key patterns. | **High** | Bypasses all database RLS policies and exposes full administrative privileges in browser bundles. |
| **SCALE-C4** | Long-running API routes (calling LLMs or file processors) missing `export const maxDuration = ...` in Next.js App Router. | **Low** | Relies on unpredictable default platform timeouts and obscures execution cost bounds. |
| **SCALE-C5** | Coexistence of Stripe billing code and multi-tenant schema columns (`organization_id`, `team_id`) without centralized policy checks. | **Medium** | Flags architectural boundary risk where cross-tenant data leakage or seat-billing desync requires manual review. |

---

## 6. Remediation Prompt Template Format

Each rule outputs a deterministic prompt formatted for direct use in AI IDEs:

```text
[StackAudit Fix — {RULE_ID}: {TITLE}]
File: {FILE_PATH} (Lines {START_LINE}-{END_LINE})
Issue: {RISK_MECHANISM}

Task: Refactor the code in {FILE_PATH} to resolve this risk while preserving existing functionality:
1. {SPECIFIC_CONSTRAINT_1}
2. {SPECIFIC_CONSTRAINT_2}
3. Do not alter unrelated API response schemas or frontend interfaces.
```
