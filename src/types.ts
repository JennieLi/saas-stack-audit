import type { Project, SourceFile } from 'ts-morph';

export type Severity = 'Critical' | 'High' | 'Medium' | 'Low';

export interface Finding {
  ruleId: string;
  severity: Severity;
  category: string;
  file: string;
  line: number;
  message: string;
  fix: string;
}

export interface ScanContext {
  project: Project;
  sourceFiles: SourceFile[];
  rootDir: string;
}

export interface Rule {
  id: string;
  category: string;
  severity: Severity;
  description: string;
  check(context: ScanContext): Finding[];
}

export interface RuleError {
  ruleId: string;
  error: string;
}

export interface ScanResult {
  scannedFiles: number;
  findings: Finding[];
  errors: RuleError[];
  suppressedCount: number;
}
