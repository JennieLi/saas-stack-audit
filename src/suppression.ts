import fs from 'node:fs';
import path from 'node:path';
import type { Finding } from './types.js';

export type RuleSuppression = Set<string> | 'all';

export interface ParsedSuppressions {
  nextLine: Map<number, RuleSuppression>;
  sameLine: Map<number, RuleSuppression>;
  fileWide: RuleSuppression | null;
}

export interface StackAuditConfig {
  ignoreRules: string[];
  ignorePaths: string[];
}

export interface ConfigLoadResult {
  config: StackAuditConfig;
  error?: { ruleId: string; error: string };
}

const DEFAULT_CONFIG: StackAuditConfig = {
  ignoreRules: [],
  ignorePaths: [],
};

const DIRECTIVE_REGEX =
  /stackaudit-disable(-next-line|-line)?(?![-\w])(?:\s+([^*]*?))?(?=\s*--|\s*\*\/|$)/gi;

function parseRuleList(rawArgs: string | undefined): RuleSuppression {
  if (!rawArgs) {
    return 'all';
  }
  const beforeReason = rawArgs.split('--')[0]?.trim() ?? '';
  if (beforeReason.length === 0) {
    return 'all';
  }
  const tokens = beforeReason
    .split(/[\s,]+/)
    .map((t) => t.trim())
    .filter((t) => t.length > 0);
  if (tokens.length === 0) {
    return 'all';
  }
  return new Set(tokens);
}

function mergeSuppression(
  existing: RuleSuppression | undefined,
  incoming: RuleSuppression,
): RuleSuppression {
  if (existing === 'all' || incoming === 'all') {
    return 'all';
  }
  if (!existing) {
    return new Set(incoming);
  }
  const merged = new Set(existing);
  for (const ruleId of incoming) {
    merged.add(ruleId);
  }
  return merged;
}

function matchesRule(suppression: RuleSuppression | null | undefined, ruleId: string): boolean {
  if (!suppression) {
    return false;
  }
  return suppression === 'all' || suppression.has(ruleId);
}

function extractCommentText(line: string): string {
  const parts: string[] = [];
  const doubleSlashIdx = line.indexOf('//');
  if (doubleSlashIdx !== -1) {
    parts.push(line.slice(doubleSlashIdx + 2));
  }
  const sqlDashIdx = line.indexOf('--');
  if (sqlDashIdx !== -1) {
    parts.push(line.slice(sqlDashIdx + 2));
  }
  const blockRegex = /\/\*([\s\S]*?)(?:\*\/|$)/g;
  let match: RegExpExecArray | null;
  while ((match = blockRegex.exec(line)) !== null) {
    parts.push(match[1] ?? '');
  }
  return parts.join(' ');
}

export function parseSuppressionComments(fileText: string): ParsedSuppressions {
  const nextLine = new Map<number, RuleSuppression>();
  const sameLine = new Map<number, RuleSuppression>();
  let fileWide: RuleSuppression | null = null;
  const lines = fileText.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const lineNumber = i + 1;
    const rawLine = lines[i] ?? '';
    if (!rawLine.includes('stackaudit-disable')) {
      continue;
    }
    const commentText = extractCommentText(rawLine);
    if (!commentText.includes('stackaudit-disable')) {
      continue;
    }
    DIRECTIVE_REGEX.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = DIRECTIVE_REGEX.exec(commentText)) !== null) {
      const modifier = match[1]?.toLowerCase();
      const rules = parseRuleList(match[2]);
      if (modifier === '-next-line') {
        const targetLine = lineNumber + 1;
        nextLine.set(targetLine, mergeSuppression(nextLine.get(targetLine), rules));
      } else if (modifier === '-line') {
        sameLine.set(lineNumber, mergeSuppression(sameLine.get(lineNumber), rules));
      } else if (lineNumber <= 10) {
        fileWide = mergeSuppression(fileWide ?? undefined, rules);
      }
    }
  }
  return { nextLine, sameLine, fileWide };
}

export function isSuppressed(finding: Finding, parsed: ParsedSuppressions): boolean {
  if (matchesRule(parsed.fileWide, finding.ruleId)) {
    return true;
  }
  if (matchesRule(parsed.sameLine.get(finding.line), finding.ruleId)) {
    return true;
  }
  if (matchesRule(parsed.nextLine.get(finding.line), finding.ruleId)) {
    return true;
  }
  return false;
}

function globToRegExp(pattern: string): RegExp {
  const normalizedPattern = pattern.replace(/\\/g, '/').replace(/^\.\//, '');
  let regexStr = '^';
  for (let i = 0; i < normalizedPattern.length; i++) {
    const char = normalizedPattern[i]!;
    const nextChar = normalizedPattern[i + 1];
    if (char === '*' && nextChar === '*') {
      if (normalizedPattern[i + 2] === '/') {
        regexStr += '(?:.*/)?';
        i += 2;
      } else {
        regexStr += '.*';
        i += 1;
      }
    } else if (char === '*') {
      regexStr += '[^/]*';
    } else if (char === '?') {
      regexStr += '[^/]';
    } else if (/[.+^${}()|[\]\\]/.test(char)) {
      regexStr += `\\${char}`;
    } else {
      regexStr += char;
    }
  }
  regexStr += '$';
  return new RegExp(regexStr);
}

export function matchesIgnorePath(relativePosixPath: string, patterns: string[]): boolean {
  if (patterns.length === 0) {
    return false;
  }
  const normalizedPath = relativePosixPath.replace(/\\/g, '/').replace(/^\.\//, '');
  return patterns.some((pattern) => globToRegExp(pattern).test(normalizedPath));
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

export function loadConfigWithError(rootDir: string): ConfigLoadResult {
  const configPath = path.join(path.resolve(rootDir), '.stackaudit.json');
  if (!fs.existsSync(configPath)) {
    return { config: { ...DEFAULT_CONFIG } };
  }
  let raw: string;
  try {
    raw = fs.readFileSync(configPath, 'utf8');
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      config: { ...DEFAULT_CONFIG },
      error: { ruleId: 'config', error: `Failed to read .stackaudit.json: ${message}` },
    };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      config: { ...DEFAULT_CONFIG },
      error: { ruleId: 'config', error: `Invalid JSON in .stackaudit.json: ${message}` },
    };
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      config: { ...DEFAULT_CONFIG },
      error: { ruleId: 'config', error: '.stackaudit.json must be a JSON object.' },
    };
  }
  const record = parsed as Record<string, unknown>;
  const ignoreRules = record.ignoreRules;
  const ignorePaths = record.ignorePaths;
  if (ignoreRules !== undefined && !isStringArray(ignoreRules)) {
    return {
      config: { ...DEFAULT_CONFIG },
      error: { ruleId: 'config', error: '.stackaudit.json "ignoreRules" must be an array of strings.' },
    };
  }
  if (ignorePaths !== undefined && !isStringArray(ignorePaths)) {
    return {
      config: { ...DEFAULT_CONFIG },
      error: { ruleId: 'config', error: '.stackaudit.json "ignorePaths" must be an array of strings.' },
    };
  }
  return {
    config: {
      ignoreRules: ignoreRules ?? [],
      ignorePaths: ignorePaths ?? [],
    },
  };
}

export function loadConfig(rootDir: string): StackAuditConfig {
  return loadConfigWithError(rootDir).config;
}
