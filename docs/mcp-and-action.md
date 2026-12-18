# MCP Server & GitHub Action Integration

StackAudit ships a dedicated Model Context Protocol (MCP) server so AI coding agents can scan your codebase directly during development, as well as a GitHub Action for continuous integration.

> **Note:** StackAudit uses a separate `stackaudit-mcp` executable for the MCP server. There is **not** a `stackaudit mcp` CLI subcommand. The npm package exposes three bin entries: `stackaudit` and `saas-stack-audit` (CLI) and `stackaudit-mcp` (MCP stdio server).

## MCP Server

The MCP server exposes one tool:

- **`scan_path`** — Scans a file or directory and returns a StackAudit report.
  - `path` (string, default `"."`) — File or directory to scan.
  - `format` (enum: `"text" | "json" | "md"`, default `"text"`) — Report output format.

### Cursor Configuration

Add StackAudit to your Cursor MCP configuration (`.cursor/mcp.json` in your project, or global Cursor MCP settings):

```json
{
  "mcpServers": {
    "stackaudit": {
      "command": "npx",
      "args": ["-y", "--package=saas-stack-audit", "stackaudit-mcp"]
    }
  }
}
```

### Claude Code Configuration

Add the MCP server via the Claude Code CLI:

```bash
claude mcp add stackaudit -- npx -y --package=saas-stack-audit stackaudit-mcp
```

Or add the same configuration directly to `.mcp.json` in your repository root:

```json
{
  "mcpServers": {
    "stackaudit": {
      "command": "npx",
      "args": ["-y", "--package=saas-stack-audit", "stackaudit-mcp"]
    }
  }
}
```

### Example Agent Prompt

```plaintext
Run stackaudit's scan_path tool on "." with format "json", prioritize any Critical or High findings, explain the cost-amplification risk for each one, and propose concrete code fixes.
```

## GitHub Action (`JennieLi/saas-stack-audit@v1`)

Add StackAudit to your CI pipeline to block pull requests that introduce Critical or High cost-amplification risks.

### Example Workflow

Create `.github/workflows/stackaudit.yml`:

```yaml
name: StackAudit

on:
  pull_request:
  push:
    branches: [main]

jobs:
  audit:
    runs-on: ubuntu-latest
    steps:
      - name: Checkout repository
        uses: actions/checkout@v4

      - name: Run StackAudit
        uses: JennieLi/saas-stack-audit@v1
        with:
          path: '.'
          format: 'md'
```

### Inputs

| Input | Default | Description |
|---|---|---|
| `path` | `.` | File or directory path to scan relative to the repository root. |
| `format` | `md` | Report output format (`text`, `json`, or `md`). |

### Exit Code Behavior in CI

| Exit Code | Meaning | CI Job Result |
|---|---|---|
| `0` | Clean scan, or only Medium / Low severity findings detected. | Pass |
| `1` | One or more Critical or High severity findings detected, or scan execution failed. | Fail |
| `2` | Invalid CLI configuration or unsupported `--format` value. | Fail |
