# StackAudit

Deterministic static-analysis CLI for Next.js + Supabase codebases that catches cost-amplification, abuse, and scaling risks generic linters and SAST tools miss.

## Why StackAudit

Generic linters and SAST tools catch syntax issues and classic vulnerabilities, not the failure modes that drain an AI-built SaaS as usage grows. That gap is where the money leaks:

- An LLM endpoint with no output token cap or rate limit gets looped by a bot and burns your API credits overnight.
- A React `useEffect` with missing or unstable dependencies silently refetches Supabase on every render.
- A Stripe webhook accepts `req.json()` without signature verification, letting anyone spoof payment events.
- A migration creates a public table in `supabase/migrations/` without enabling Row Level Security.

StackAudit runs **fully locally** on TypeScript/Node.js (`>=18`). It never executes your code, makes no API calls, collects no telemetry, and never sends source files off your machine.

## Quick start

Run directly with `npx`:

```bash
npx saas-stack-audit scan --path .
```

Or install it as a dev dependency (npm package `saas-stack-audit`, CLI binary `stackaudit`):

```bash
npm install -D saas-stack-audit
npx stackaudit scan
```

### CLI options

- `-p, --path <targetPath>` — Directory or file to scan (default: `.`)
- `--format <text|json|md>` — Output format (default: `text`)

### Exit codes

- `0` — Clean scan, or only `Medium` / `Low` findings
- `1` — One or more `Critical` or `High` findings detected (or a scan failure)
- `2` — Invalid `--format` value

## What it catches

StackAudit ships with 15 deterministic AST and SQL-migration rules:

| ID | Severity | What it catches |
|---|---|---|
| SA001 | High | LLM call missing output token cap (OpenAI / Anthropic / Vercel AI SDK) |
| SA002 | Medium | LLM/HTTP call missing timeout or abort signal |
| SA003 | Medium | Large static system prompt without prompt caching |
| SA004 | High | React useEffect refetch loop (missing or unstable dependencies) |
| SA005 | High | N+1 query: network or DB call inside a loop or .map() |
| SA006 | High | Unauthenticated API route invoking paid LLM APIs |
| SA007 | High | Mutating API route without rate limiting |
| SA008 | High | Unauthenticated email/SMS dispatch route |
| SA009 | High | Stripe webhook without signature verification |
| SA010 | Medium | Stripe payment webhook without idempotency/dedup |
| SA011 | Medium | Unbounded Supabase select (no limit / range / single) |
| SA012 | High | Table created in supabase/migrations without Row Level Security enabled |
| SA013 | High | Service-role or secret key exposed to client components or NEXT_PUBLIC_ vars |
| SA014 | Low | Long-running route (LLM or file processing) without maxDuration |
| SA015 | Medium | Stripe billing + multi-tenant columns without centralized tenant policy (manual-review triage) |

## Sample output

```plaintext
StackAudit scanned 155 file(s).
Found 25 issue(s): 15 High, 10 Medium
By rule: SA002 x10, SA001 x9, SA007 x5, SA005 x1

[High] SA001 — 9 location(s)
LLM `.create()` call is missing an explicit output token cap (`max_tokens`, `max_completion_tokens`, or `maxOutputTokens`).
Fix: Add an explicit token ceiling to the request payload, e.g. `max_tokens: 1024`.
  - app/(chat)/api/chat/route.ts:269
  - artifacts/code/server.ts:18
  - lib/ai/generate-title.ts:16
  - ...
```

Reports group findings by rule with shared fix guidance and every affected `file:line` location, available in `text`, `json`, and `md` formats. See [docs/reporting.md](docs/reporting.md) for the full report schema and formatting details.

## Real-world validation

In December 2026, StackAudit was run read-only against three public open-source repositories:

| Repository | Files scanned | Findings | Breakdown |
|---|---|---|---|
| `vercel/nextjs-subscription-payments` | 57 | 1 | 1 Medium |
| `vercel/ai-chatbot` | 155 | 25 | 15 High, 10 Medium (`SA001` x9, `SA002` x10, `SA007` x5, `SA005` x1) |
| `mckaywrigley/chatbot-ui` | 261 | 57 | 26 High, 18 Medium, 13 Low |

These are static findings to review, not confirmed vulnerabilities. Results were spot-checked against the source code to verify rule accuracy.

## CI, MCP server, and GitHub Action

- **CI gate:** `stackaudit scan` exits `1` when any `Critical` or `High` finding is present, `0` otherwise, and `2` on an invalid `--format`. Pair with `--format json` or `--format md` for pipeline artifacts or PR summaries.
- **MCP server (`stackaudit-mcp`):** Local stdio server for Cursor and Claude Code so your coding agent can run scans and address findings directly in context. Listed on Glama: [![JennieLi/saas-stack-audit MCP server](https://glama.ai/mcp/servers/JennieLi/saas-stack-audit/badges/score.svg)](https://glama.ai/mcp/servers/JennieLi/saas-stack-audit) — browse its tools and quality score there, or test it online with the [MCP Inspector](https://glama.ai/mcp/inspector).
- **GitHub Action:** Ready-to-use workflow integration for automated pull request checks.

See [docs/mcp-and-action.md](docs/mcp-and-action.md) for setup instructions and examples.

## Feedback from real projects

Tried StackAudit on your own project? The most useful thing you can share is what it got right and wrong: open a [scan feedback issue](https://github.com/JennieLi/saas-stack-audit/issues/new/choose) with your finding counts, false positives, or risks it missed. "Zero findings" on a real project is useful signal too. Questions and rule ideas are welcome in [Discussions](https://github.com/JennieLi/saas-stack-audit/discussions).

## Suppressing false positives

StackAudit supports three suppression mechanisms:

- **Inline directive:** `// stackaudit-disable-next-line SA011 -- reason` (also works with `/* */` and SQL `--` comments)
- **File-wide header:** `// stackaudit-disable` at the top of a file (within the first 10 lines)
- **Config file (`.stackaudit.json`):** `ignoreRules` and `ignorePaths` glob patterns at the repository root

See [docs/suppression.md](docs/suppression.md) for full syntax, scoping rules, and examples.

## Limitations

- **Static analysis only:** StackAudit parses TypeScript/JavaScript ASTs and SQL migrations without executing code. It cannot catch runtime-only behavior, dynamic imports, or issues hidden behind complex runtime abstractions.
- **Heuristic detection:** Rules intentionally skip dynamic or unverifiable shapes to keep noise low, and some findings may still be false positives in context. Use suppression directives where a finding is an intentional, reviewed trade-off.
- **Test files excluded:** Test and fixture files (`*.test.*`, `*.spec.*`, `__tests__/`, `fixtures/`) are excluded from scanning.
- **No money impact estimate:** Because StackAudit has no access to runtime traffic, token usage, or provider billing data, it cannot estimate the dollar cost of any finding. It flags cost-amplification and abuse vectors; pricing them requires your own usage data.

## License

[MIT](LICENSE)
