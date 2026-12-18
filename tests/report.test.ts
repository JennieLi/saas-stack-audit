import { describe, expect, it } from 'vitest';
import {
  formatJsonReport,
  formatMarkdownReport,
  formatTextReport,
  sortFindings,
  summarize,
} from '../src/report.js';
import type { Finding, ScanResult } from '../src/types.js';

function makeFinding(overrides: Partial<Finding> & Pick<Finding, 'ruleId' | 'severity' | 'file' | 'line'>): Finding {
  return {
    category: 'LLM Cost Amplification',
    message: `Default message for ${overrides.ruleId}`,
    fix: `Default fix for ${overrides.ruleId}`,
    ...overrides,
  };
}

describe('report v2', () => {
  it('summarize computes total, bySeverity, and byRule counts accurately', () => {
    const result: ScanResult = {
      scannedFiles: 12,
      suppressedCount: 0,
      findings: [
        makeFinding({ ruleId: 'SA001', severity: 'High', file: 'a.ts', line: 10 }),
        makeFinding({ ruleId: 'SA001', severity: 'High', file: 'b.ts', line: 20 }),
        makeFinding({ ruleId: 'SA002', severity: 'Medium', file: 'c.ts', line: 5 }),
        makeFinding({ ruleId: 'SA009', severity: 'Critical', file: 'd.ts', line: 1 }),
      ],
      errors: [],
    };
    expect(summarize(result)).toEqual({
      total: 4,
      bySeverity: { Critical: 1, High: 2, Medium: 1, Low: 0 },
      byRule: { SA001: 2, SA002: 1, SA009: 1 },
    });
  });

  it('sortFindings orders by severity, ruleId, file, and line without mutating input', () => {
    const original: Finding[] = [
      makeFinding({ ruleId: 'SA002', severity: 'Low', file: 'a.ts', line: 1 }),
      makeFinding({ ruleId: 'SA001', severity: 'High', file: 'b.ts', line: 20 }),
      makeFinding({ ruleId: 'SA001', severity: 'High', file: 'b.ts', line: 5 }),
      makeFinding({ ruleId: 'SA001', severity: 'High', file: 'a.ts', line: 50 }),
      makeFinding({ ruleId: 'SA003', severity: 'Medium', file: 'a.ts', line: 1 }),
      makeFinding({ ruleId: 'SA009', severity: 'Critical', file: 'z.ts', line: 99 }),
    ];
    const snapshot = original.map((f) => ({ ...f }));
    const sorted = sortFindings(original);
    expect(original).toEqual(snapshot);
    expect(sorted.map((f) => `${f.severity}:${f.ruleId}:${f.file}:${f.line}`)).toEqual([
      'Critical:SA009:z.ts:99',
      'High:SA001:a.ts:50',
      'High:SA001:b.ts:5',
      'High:SA001:b.ts:20',
      'Medium:SA003:a.ts:1',
      'Low:SA002:a.ts:1',
    ]);
  });

  it('formatTextReport formats clean scan results', () => {
    const text = formatTextReport({ scannedFiles: 7,
      suppressedCount: 0, findings: [], errors: [] });
    expect(text).toBe('StackAudit scanned 7 file(s).\nNo cost amplification or abuse risks detected.');
  });

  it('formatTextReport groups repeated rules, prints message/fix once, and shows summaries and errors', () => {
    const result: ScanResult = {
      scannedFiles: 15,
      suppressedCount: 0,
      findings: [
        makeFinding({ ruleId: 'SA002', severity: 'Medium', file: 'lib/fetch.ts', line: 14, message: 'Missing timeout on external call.', fix: 'Add AbortSignal.timeout(10000).' }),
        makeFinding({ ruleId: 'SA007', severity: 'High', file: 'app/api/b/route.ts', line: 22, message: 'Public route lacks rate limiting.', fix: 'Add @upstash/ratelimit before expensive work.' }),
        makeFinding({ ruleId: 'SA007', severity: 'High', file: 'app/api/a/route.ts', line: 8, message: 'Public route lacks rate limiting.', fix: 'Add @upstash/ratelimit before expensive work.' }),
      ],
      errors: [{ ruleId: 'SA004', error: 'Unexpected AST node' }],
    };
    const text = formatTextReport(result);
    expect(text).toContain('Found 3 issue(s): 2 High, 1 Medium');
    expect(text).toContain('By rule: SA007 x2, SA002 x1');
    expect(text).toContain('[High] SA007 — 2 location(s)');
    expect(text).toContain('  - app/api/a/route.ts:8');
    expect(text).toContain('[Rule Error] SA004: Unexpected AST node');
    expect(text.split('Public route lacks rate limiting.').length - 1).toBe(1);
    expect(text.split('Fix: Add @upstash/ratelimit before expensive work.').length - 1).toBe(1);
  });

  it('formatJsonReport outputs valid JSON with summary and sorted findings', () => {
    const result: ScanResult = {
      scannedFiles: 4,
      suppressedCount: 0,
      findings: [
        makeFinding({ ruleId: 'SA002', severity: 'Medium', file: 'b.ts', line: 10 }),
        makeFinding({ ruleId: 'SA001', severity: 'High', file: 'a.ts', line: 3 }),
      ],
      errors: [{ ruleId: 'SA005', error: 'Parse failure' }],
    };
    const parsed = JSON.parse(formatJsonReport(result));
    expect(parsed.scannedFiles).toBe(4);
    expect(parsed.summary.total).toBe(2);
    expect(parsed.summary.byRule).toEqual({ SA001: 1, SA002: 1 });
    expect(parsed.findings.map((f: Finding) => f.ruleId)).toEqual(['SA001', 'SA002']);
    expect(parsed.errors).toEqual([{ ruleId: 'SA005', error: 'Parse failure' }]);
  });

  it('formatMarkdownReport includes heading, severity table, and grouped sections', () => {
    const result: ScanResult = {
      scannedFiles: 9,
      suppressedCount: 0,
      findings: [
        makeFinding({ ruleId: 'SA001', severity: 'High', file: 'app/api/chat/route.ts', line: 12, message: 'Missing max_tokens.', fix: 'Set max_tokens: 1024.' }),
        makeFinding({ ruleId: 'SA001', severity: 'High', file: 'app/api/summarize/route.ts', line: 19, message: 'Missing max_tokens.', fix: 'Set max_tokens: 1024.' }),
      ],
      errors: [],
    };
    const md = formatMarkdownReport(result);
    expect(md).toContain('# StackAudit Report');
    expect(md).toContain('| High | 2 |');
    expect(md).not.toContain('| Low |');
    expect(md).toContain('## [High] SA001 (2)');
    expect(md).toContain('**Fix:** Set max_tokens: 1024.');
    expect(md).toContain('- `app/api/chat/route.ts:12`');
  });
});
