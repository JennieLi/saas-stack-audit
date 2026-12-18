import type { Finding, ScanResult, Severity } from './types.js';

const SEVERITY_ORDER: readonly Severity[] = ['Critical', 'High', 'Medium', 'Low'];

const SEVERITY_RANK: Record<Severity, number> = {
  Critical: 0,
  High: 1,
  Medium: 2,
  Low: 3,
};

export interface ReportSummary {
  total: number;
  bySeverity: Record<Severity, number>;
  byRule: Record<string, number>;
}

interface RuleGroup {
  ruleId: string;
  highestSeverity: Severity;
  findings: Finding[];
}

export function summarize(result: ScanResult): ReportSummary {
  const bySeverity: Record<Severity, number> = {
    Critical: 0,
    High: 0,
    Medium: 0,
    Low: 0,
  };
  const byRule: Record<string, number> = {};

  for (const finding of result.findings) {
    bySeverity[finding.severity] += 1;
    byRule[finding.ruleId] = (byRule[finding.ruleId] ?? 0) + 1;
  }

  return {
    total: result.findings.length,
    bySeverity,
    byRule,
  };
}

export function sortFindings(findings: Finding[]): Finding[] {
  return [...findings].sort((a, b) => {
    const sevDiff = SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity];
    if (sevDiff !== 0) {
      return sevDiff;
    }

    const ruleDiff = a.ruleId.localeCompare(b.ruleId);
    if (ruleDiff !== 0) {
      return ruleDiff;
    }

    const fileDiff = a.file.localeCompare(b.file);
    if (fileDiff !== 0) {
      return fileDiff;
    }

    return a.line - b.line;
  });
}

function groupFindingsByRule(findings: Finding[]): RuleGroup[] {
  const sorted = sortFindings(findings);
  const groupMap = new Map<string, RuleGroup>();

  for (const finding of sorted) {
    const existing = groupMap.get(finding.ruleId);
    if (!existing) {
      groupMap.set(finding.ruleId, {
        ruleId: finding.ruleId,
        highestSeverity: finding.severity,
        findings: [finding],
      });
    } else {
      if (SEVERITY_RANK[finding.severity] < SEVERITY_RANK[existing.highestSeverity]) {
        existing.highestSeverity = finding.severity;
      }
      existing.findings.push(finding);
    }
  }

  return Array.from(groupMap.values()).sort((a, b) => {
    const sevDiff = SEVERITY_RANK[a.highestSeverity] - SEVERITY_RANK[b.highestSeverity];
    if (sevDiff !== 0) {
      return sevDiff;
    }

    const countDiff = b.findings.length - a.findings.length;
    if (countDiff !== 0) {
      return countDiff;
    }

    return a.ruleId.localeCompare(b.ruleId);
  });
}

export function formatTextReport(result: ScanResult): string {
  const lines: string[] = [`StackAudit scanned ${result.scannedFiles} file(s).`];
  if (result.suppressedCount > 0) {
    lines.push(`Suppressed findings: ${result.suppressedCount}`);
  }
  const summary = summarize(result);

  if (summary.total === 0) {
    lines.push('No cost amplification or abuse risks detected.');
  } else {
    const severityParts = SEVERITY_ORDER.filter((sev) => summary.bySeverity[sev] > 0).map(
      (sev) => `${summary.bySeverity[sev]} ${sev}`,
    );
    lines.push(`Found ${summary.total} issue(s): ${severityParts.join(', ')}`);

    const ruleParts = Object.entries(summary.byRule)
      .sort(([ruleA, countA], [ruleB, countB]) => {
        const countDiff = countB - countA;
        if (countDiff !== 0) {
          return countDiff;
        }
        return ruleA.localeCompare(ruleB);
      })
      .map(([ruleId, count]) => `${ruleId} x${count}`);
    lines.push(`By rule: ${ruleParts.join(', ')}`);

    const groups = groupFindingsByRule(result.findings);
    for (const group of groups) {
      const first = group.findings[0];
      lines.push('');
      lines.push(
        `[${group.highestSeverity}] ${group.ruleId} — ${group.findings.length} location(s)`,
      );
      lines.push(first.message);
      lines.push(`Fix: ${first.fix}`);
      for (const finding of group.findings) {
        lines.push(`  - ${finding.file}:${finding.line}`);
      }
    }
  }

  if (result.errors.length > 0) {
    lines.push('');
    for (const err of result.errors) {
      lines.push(`[Rule Error] ${err.ruleId}: ${err.error}`);
    }
  }

  return lines.join('\n');
}

export function formatJsonReport(result: ScanResult): string {
  const payload = {
    scannedFiles: result.scannedFiles,
    suppressedCount: result.suppressedCount,
    summary: summarize(result),
    findings: sortFindings(result.findings),
    errors: result.errors,
  };
  return JSON.stringify(payload, null, 2);
}

export function formatMarkdownReport(result: ScanResult): string {
  const lines: string[] = [
    '# StackAudit Report',
    '',
    `Scanned ${result.scannedFiles} file(s).`,
    ...(result.suppressedCount > 0 ? [`Suppressed findings: ${result.suppressedCount}`] : []),
    '',
  ];

  const summary = summarize(result);

  if (summary.total === 0) {
    lines.push('No cost amplification or abuse risks detected.');
  } else {
    lines.push('| Severity | Count |');
    lines.push('| --- | --- |');
    for (const sev of SEVERITY_ORDER) {
      const count = summary.bySeverity[sev];
      if (count > 0) {
        lines.push(`| ${sev} | ${count} |`);
      }
    }

    const groups = groupFindingsByRule(result.findings);
    for (const group of groups) {
      const first = group.findings[0];
      lines.push('');
      lines.push(`## [${group.highestSeverity}] ${group.ruleId} (${group.findings.length})`);
      lines.push('');
      lines.push(first.message);
      lines.push('');
      lines.push(`**Fix:** ${first.fix}`);
      lines.push('');
      for (const finding of group.findings) {
        lines.push(`- \`${finding.file}:${finding.line}\``);
      }
    }
  }

  if (result.errors.length > 0) {
    lines.push('');
    lines.push('## Rule Errors');
    lines.push('');
    for (const err of result.errors) {
      lines.push(`- **${err.ruleId}**: ${err.error}`);
    }
  }

  return lines.join('\n');
}
