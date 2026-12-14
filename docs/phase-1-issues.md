# StackAudit — Phase 1 Issues & Tasks (Weeks 1–3)

## Issue 1: [Setup] Initialize TypeScript monorepo structure and CI pipeline
- **Labels**: `phase-1`, `setup`
- **Target**: Week 1

### Objective
Set up the base TypeScript monorepo structure so that both the CLI and MCP Server share the core parser, analyzer, and rule definitions.

### Acceptance Criteria
- [ ] Create directory layout for `core/`, `rules/`, `interfaces/cli/`, and `interfaces/mcp/`
- [ ] Configure TypeScript build, ESLint, and Vitest test runner
- [ ] Add GitHub Actions workflow to run typechecking and unit tests on pull requests

---

## Issue 2: [Core] Implement dependency and platform configuration scanner
- **Labels**: `phase-1`, `core`
- **Target**: Week 1

### Objective
Automatically detect third-party services and infrastructure configurations from repository files without requiring manual user input.

### Acceptance Criteria
- [ ] Parse `package.json` to identify Next.js, Supabase, OpenAI, Anthropic, Stripe, and Resend dependencies
- [ ] Parse `vercel.json` (extracting `crons` schedules and function configs) and `supabase/config.toml`
- [ ] Output a normalized `ProjectContext` object consumed by the rule engine

---

## Issue 3: [Core] Integrate deterministic AST matching engine and rule loader
- **Labels**: `phase-1`, `core`
- **Target**: Week 2

### Objective
Build a local, deterministic AST scanning engine using `ast-grep` or Tree-sitter that loads declarative rules and reports exact file and line locations.

### Acceptance Criteria
- [ ] Traverse `.ts` and `.tsx` source files while ignoring `node_modules`, `.next`, and build artifacts
- [ ] Return structured findings containing file path, line range, severity, explanation, and copy-pasteable AI fix prompt
- [ ] Complete full scan of a medium-sized repo (~100 source files) in under 2 seconds

---

## Issue 4: [Rules] Implement Category A rules (5): Unbounded AI calls and loop queries
- **Labels**: `phase-1`, `rules`
- **Target**: Week 2

### Objective
Implement 5 deterministic rules targeting token burn and request amplification defects common in AI-generated codebases.

### Acceptance Criteria
- [ ] Rule COST-A1: OpenAI / Anthropic SDK call missing explicit `max_tokens` limit
- [ ] Rule COST-A2: External LLM or third-party API call missing `timeout` configuration
- [ ] Rule COST-A3: Static system prompt (>2,000 chars) without Prompt Caching enabled
- [ ] Rule COST-A4: React `useEffect` missing dependency array or referencing unstable objects while calling `fetch`
- [ ] Rule COST-A5: Supabase or database query executed inside `for` or `.map()` loops (N+1 query pattern)
- [ ] Include plain-English rationale and an AI-ready fix prompt for each rule

---

## Issue 5: [Rules] Implement Category B rules (5): Public endpoint abuse and webhook idempotency
- **Labels**: `phase-1`, `rules`
- **Target**: Week 2

### Objective
Detect exposed API routes that allow automated scripts to drain free-tier quotas, plus unsafe payment webhook handlers.

### Acceptance Criteria
- [ ] Rule ABUSE-B1: Public Next.js route (`app/api/**/route.ts`) invoking paid LLM APIs without auth verification
- [ ] Rule ABUSE-B2: Public API route missing rate-limiting middleware or request throttling
- [ ] Rule ABUSE-B3: Transactional email/SMS dispatch (e.g., Resend) exposed in an unauthenticated route
- [ ] Rule ABUSE-B4: Stripe webhook route missing `constructEvent` signature verification
- [ ] Rule ABUSE-B5: Payment fulfillment handler missing event ID deduplication / idempotency check

---

## Issue 6: [Rules] Implement Category C rules (5): Pagination, RLS policies, and function timeouts
- **Labels**: `phase-1`, `rules`
- **Target**: Week 2

### Objective
Identify database and serverless configuration flaws that trigger quota overages, data exposure, or execution timeouts under modest traffic growth.

### Acceptance Criteria
- [ ] Rule SCALE-C1: Supabase `.select()` query missing `.limit()` or range pagination
- [ ] Rule SCALE-C2: SQL migration (`supabase/migrations/*.sql`) creating user tables without `ENABLE ROW LEVEL SECURITY`
- [ ] Rule SCALE-C3: Client-side component referencing environment variables matching `SERVICE_ROLE` patterns
- [ ] Rule SCALE-C4: Vercel Serverless route missing explicit `maxDuration` configuration
- [ ] Rule SCALE-C5: Trigger an architecture complexity triage notice when Stripe billing and multi-tenant schemas coexist in the repo

---

## Issue 7: [Interface] Build CLI reporter, local MCP Server, and fixture benchmark suite
- **Labels**: `phase-1`, `interface`
- **Target**: Week 3

### Objective
Expose the scanner via zero-config CLI and MCP Server interfaces, and validate accuracy against real-world repositories.

### Acceptance Criteria
- [ ] Implement CLI output supporting terminal summary view and `--format markdown` export
- [ ] Implement local MCP Server exposing the `scan_project_risks` tool for Cursor and Claude Code
- [ ] Create positive/negative test fixtures for all 15 rules and benchmark against 10 public Next.js + Supabase repos (<10% false-positive rate)
