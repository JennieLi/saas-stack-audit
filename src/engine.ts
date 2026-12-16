import fs from 'node:fs';
import path from 'node:path';
import { Project } from 'ts-morph';
import { sa001MissingMaxTokens } from './rules/sa001-missing-max-tokens.js';
import { sa002MissingTimeout } from './rules/sa002-missing-timeout.js';
import { sa003UncachedSystemPrompt } from './rules/sa003-uncached-system-prompt.js';
import { sa004UseEffectRefetchLoop } from './rules/sa004-useeffect-refetch-loop.js';
import { sa005NPlusOneQuery } from './rules/sa005-n-plus-one-query.js';
import { sa006UnauthenticatedLlmEndpoint } from './rules/sa006-unauthenticated-llm-endpoint.js';
import { sa007MissingRateLimit } from './rules/sa007-missing-rate-limit.js';
import { sa008UnauthenticatedMessaging } from './rules/sa008-unauthenticated-messaging.js';
import { sa009StripeWebhookSignature } from './rules/sa009-stripe-webhook-signature.js';
import { sa010PaymentIdempotency } from './rules/sa010-payment-idempotency.js';
import { sa011UnboundedSelect } from './rules/sa011-unbounded-select.js';
import { sa012MissingRls } from './rules/sa012-missing-rls.js';
import { sa013ClientServiceRole } from './rules/sa013-client-service-role.js';
import { sa014MissingMaxDuration } from './rules/sa014-missing-max-duration.js';
import { sa015TenantBillingBoundary } from './rules/sa015-tenant-billing-boundary.js';
import type { Finding, Rule, RuleError, ScanContext, ScanResult } from './types.js';

const TARGET_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mts', '.cts']);
const IGNORED_DIRS = new Set([
  'node_modules',
  '.next',
  '.git',
  'dist',
  'build',
  'coverage',
  '.turbo',
]);

export const DEFAULT_RULES: Rule[] = [
  sa001MissingMaxTokens,
  sa002MissingTimeout,
  sa003UncachedSystemPrompt,
  sa004UseEffectRefetchLoop,
  sa005NPlusOneQuery,
  sa006UnauthenticatedLlmEndpoint,
  sa007MissingRateLimit,
  sa008UnauthenticatedMessaging,
  sa009StripeWebhookSignature,
  sa010PaymentIdempotency,
  sa011UnboundedSelect,
  sa012MissingRls,
  sa013ClientServiceRole,
  sa014MissingMaxDuration,
  sa015TenantBillingBoundary,
];

export function collectTargetFiles(targetPath: string): string[] {
  const resolved = path.resolve(targetPath);
  if (!fs.existsSync(resolved)) {
    throw new Error(`Target path does not exist: ${resolved}`);
  }
  const stat = fs.statSync(resolved);
  if (stat.isFile()) {
    return TARGET_EXTENSIONS.has(path.extname(resolved)) ? [resolved] : [];
  }
  const collected: string[] = [];
  function walk(dir: string): void {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (!IGNORED_DIRS.has(entry.name)) {
          walk(path.join(dir, entry.name));
        }
      } else if (entry.isFile() && TARGET_EXTENSIONS.has(path.extname(entry.name))) {
        collected.push(path.join(dir, entry.name));
      }
    }
  }
  walk(resolved);
  return collected;
}

export function scanFiles(
  filePaths: string[],
  rootDir: string = process.cwd(),
  rules: Rule[] = DEFAULT_RULES,
): ScanResult {
  const project = new Project({
    skipAddingFilesFromTsConfig: true,
    compilerOptions: {
      allowJs: true,
      checkJs: false,
    },
  });
  const sourceFiles = filePaths.map((fp) => project.addSourceFileAtPath(path.resolve(fp)));
  const context: ScanContext = {
    project,
    sourceFiles,
    rootDir: path.resolve(rootDir),
  };
  const findings: Finding[] = [];
  const errors: RuleError[] = [];
  for (const rule of rules) {
    try {
      const ruleFindings = rule.check(context);
      findings.push(...ruleFindings);
    } catch (err) {
      errors.push({
        ruleId: rule.id,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
  return {
    scannedFiles: sourceFiles.length,
    findings,
    errors,
  };
}

export function scanPath(targetPath: string, rules: Rule[] = DEFAULT_RULES): ScanResult {
  const resolvedRoot = path.resolve(targetPath);
  const rootDir = fs.existsSync(resolvedRoot) && fs.statSync(resolvedRoot).isFile()
    ? path.dirname(resolvedRoot)
    : resolvedRoot;
  const files = collectTargetFiles(resolvedRoot);
  return scanFiles(files, rootDir, rules);
}
