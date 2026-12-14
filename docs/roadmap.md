# StackAudit — 12-Week Execution & Consulting Conversion Plan

## 1. Strategic Objective

Build and release `StackAudit` as a lightweight, open-source developer tool to establish technical authority in AI-assisted full-stack architecture, then convert commercial builders into fixed-scope consulting engagements without maintaining a heavy multi-tenant SaaS backend.

---

## 2. Phase-by-Phase Execution Schedule

### Phase 1: Core Engine & Initial Rules (Weeks 1–3)
- **Objective**: Ship a working CLI and local MCP Server covering the 15 V1 rules with low false positives.
- **Weekly Breakdown**:
  - **Week 1**: Initialize TypeScript monorepo, configure Vitest + GitHub Actions CI, and implement `context-detector.ts` (`package.json`, `vercel.json`, `supabase/config.toml`).
  - **Week 2**: Integrate `ast-grep` / Tree-sitter scanner and implement all 15 rules across Categories A, B, and C with positive/negative test fixtures.
  - **Week 3**: Build Terminal, Markdown, and JSON reporters, wrap the scanner in a local MCP Server (`scan_project_risks`), and benchmark against 10 public Next.js + Supabase starter repos.
- **Exit Criteria**:
  - Single scan completes in `< 3 seconds` on a ~100-file repository.
  - False-positive rate `< 10%` across the 10 benchmark repositories.

### Phase 2: Open-Source Launch & Empirical Benchmark Report (Weeks 4–6)
- **Objective**: Acquire initial users and generate inbound visibility among indie founders preparing to launch.
- **Weekly Breakdown**:
  - **Week 4**: Publish repository under the MIT license, publish npm packages (`stackaudit` and `stackaudit-mcp`), and submit to MCP server directories.
  - **Week 5**: Collect 100–150 public AI-generated full-stack repositories on GitHub (created with Cursor, Lovable, or Bolt templates) and run batch scans.
  - **Week 6**: Publish an empirical breakdown (*"7 Hidden Cost & Scaling Traps Found Across 150 AI-Generated Full-Stack Apps"*) on Hacker News, Reddit (`r/nextjs`, `r/Supabase`, `r/SideProject`), and X.
- **Exit Criteria**:
  - `150+` GitHub Stars or `100+` unique CLI/MCP executions.
  - `10+` rule refinements derived from real repository edge cases.

### Phase 3: Consulting Funnel & Pilot Audits (Weeks 7–10)
- **Objective**: Validate demand and pricing for fixed-scope architecture and cost hardening services.
- **Weekly Breakdown**:
  - **Week 7**: Deploy a single-page consulting service page and link it in `README.md`, scan report triage footers, and the benchmark article.
  - **Week 8–9**: Conduct discovery calls with founders opening complex architecture issues and deliver initial paid audits.
  - **Week 10**: Refine audit deliverables and pricing based on pilot feedback.
- **Consulting Offers (Fixed-Scope)**:
  - **Tier 1 — Pre-Launch Architecture & Cost Audit ($250–$400)**:
    - *Scope*: Full manual review of repository architecture, Supabase RLS policies, database indexes, API rate limits, and third-party spend caps.
    - *Deliverable*: Written remediation blueprint + 45-minute walkthrough call within 48 hours.
  - **Tier 2 — Production Hardening Implementation ($1,500–$3,500)**:
    - *Scope*: Hands-on implementation of dev/prod environment separation, RLS policy enforcement, endpoint rate limiting, webhook idempotency, and platform hard spend caps.
    - *Deliverable*: Pull requests merged to production + verification checklist within 5–7 business days.
- **Exit Criteria**:
  - Close `2–3` paid Tier 1 or Tier 2 engagements.

### Phase 4: Standardization & Expansion Evaluation (Weeks 11–12)
- **Objective**: Reduce manual audit delivery time and decide whether to build team/agency features.
- **Weekly Breakdown**:
  - **Week 11**: Extract recurring remediation patterns from pilot clients into reusable code snippets and a standardized audit checklist.
  - **Week 12**: Review client composition (solo founders vs. dev agencies) to decide whether V2 should expand into multi-repo agency reporting or remain focused on single-repo rules + consulting.
- **Exit Criteria**:
  - Manual Tier 1 audit preparation time reduced to `3–4 hours` per client.

---

## 3. Operations & Management Workflow

- **In-Repo Specs (`docs/`)**: Keep `design.md` and `roadmap.md` versioned alongside source code so AI coding tools inherit architectural constraints automatically.
- **Task Tracking (`GitHub Projects`)**: Maintain a 4-column board (`Backlog`, `This Week`, `In Progress`, `Done`). Cap `This Week` at `3–5` concrete tasks.
- **Private Client Vault (`Obsidian`)**: Store all client repository notes, non-public security/cost findings, and pricing retrospectives locally in private Markdown files—never in public GitHub issues or commits.
