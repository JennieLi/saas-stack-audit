import path from 'node:path';
import { Node, SyntaxKind, type SourceFile } from 'ts-morph';
import type { Finding, Rule, ScanContext } from '../types.js';

interface Evidence { file: string; line: number; }

const STRIPE_EVENT_STRINGS = ['checkout.session.', 'customer.subscription.', 'invoice.paid'];
const STRIPE_IDENTIFIERS = new Set(['stripeCustomerId', 'stripe_subscription_id']);
const TENANT_SNAKE = /^(organization_id|organisation_id|team_id|org_id|tenant_id)$/;
const TENANT_CAMEL = new Set(['organizationId', 'teamId', 'orgId', 'tenantId']);
const POLICY_FRAGMENTS = [
  'requireorgaccess', 'assertorgaccess', 'checkorgaccess', 'verifyorgmembership',
  'requireteamaccess', 'asserttenantaccess', 'withorgauth', 'orgguard', 'tenantguard',
  'policycheck', 'checkpolicy', 'authorizeorg', 'ensureorgmember',
];
const POLICY_PATH = /(^|\/)(policies|policy|authorization|guards)\//i;

function isTestOrFixture(normalized: string): boolean {
  const segments = normalized.split('/');
  if (segments.some((s) => s === '__tests__' || s === 'fixtures' || s === '__fixtures__')) return true;
  return /\.(test|spec)\.[jt]sx?$/i.test(segments[segments.length - 1] ?? '');
}

function earlier(current: Evidence | undefined, candidate: Evidence): Evidence {
  if (!current) return candidate;
  const diff = candidate.file.localeCompare(current.file);
  if (diff < 0 || (diff === 0 && candidate.line < current.line)) return candidate;
  return current;
}

function stripeEvidenceLine(sourceFile: SourceFile): number | undefined {
  let earliest: number | undefined;
  const update = (line: number): void => {
    if (earliest === undefined || line < earliest) earliest = line;
  };
  for (const importDecl of sourceFile.getImportDeclarations()) {
    const spec = importDecl.getModuleSpecifierValue();
    if (spec === 'stripe' || spec.startsWith('@stripe/')) update(importDecl.getStartLineNumber());
  }
  for (const lit of [
    ...sourceFile.getDescendantsOfKind(SyntaxKind.StringLiteral),
    ...sourceFile.getDescendantsOfKind(SyntaxKind.NoSubstitutionTemplateLiteral),
  ]) {
    if (STRIPE_EVENT_STRINGS.some((t) => lit.getLiteralValue().includes(t))) {
      update(lit.getStartLineNumber());
    }
  }
  for (const id of sourceFile.getDescendantsOfKind(SyntaxKind.Identifier)) {
    if (STRIPE_IDENTIFIERS.has(id.getText())) update(id.getStartLineNumber());
  }
  return earliest;
}

function tenantEvidenceLine(sourceFile: SourceFile): number | undefined {
  let earliest: number | undefined;
  const update = (line: number): void => {
    if (earliest === undefined || line < earliest) earliest = line;
  };
  for (const id of sourceFile.getDescendantsOfKind(SyntaxKind.Identifier)) {
    const text = id.getText();
    if (TENANT_SNAKE.test(text) || TENANT_CAMEL.has(text)) update(id.getStartLineNumber());
  }
  for (const lit of [
    ...sourceFile.getDescendantsOfKind(SyntaxKind.StringLiteral),
    ...sourceFile.getDescendantsOfKind(SyntaxKind.NoSubstitutionTemplateLiteral),
  ]) {
    if (TENANT_SNAKE.test(lit.getLiteralValue())) update(lit.getStartLineNumber());
  }
  return earliest;
}

function hasPolicyEvidence(sourceFile: SourceFile, normalized: string): boolean {
  const policyPath = POLICY_PATH.test(normalized);
  for (const id of sourceFile.getDescendantsOfKind(SyntaxKind.Identifier)) {
    const lower = id.getText().toLowerCase();
    if (POLICY_FRAGMENTS.some((f) => lower.includes(f))) return true;
    if (policyPath && /(org|tenant|team)/i.test(id.getText())) return true;
  }
  return false;
}

export const sa015TenantBillingBoundary: Rule = {
  id: 'SA015',
  category: 'Data & Scaling',
  severity: 'Medium',
  description:
    'Stripe billing coexisting with multi-tenant organization/team columns without centralized tenant policy checks is an architectural boundary risk requiring manual review.',
  check(context: ScanContext): Finding[] {
    let stripe: Evidence | undefined;
    let tenant: Evidence | undefined;
    for (const sourceFile of context.sourceFiles) {
      const relativeFile = path.relative(context.rootDir, sourceFile.getFilePath());
      const normalized = relativeFile.replace(/\\/g, '/');
      if (isTestOrFixture(normalized)) continue;
      if (hasPolicyEvidence(sourceFile, normalized)) return [];
      const sLine = stripeEvidenceLine(sourceFile);
      if (sLine !== undefined) stripe = earlier(stripe, { file: relativeFile, line: sLine });
      const tLine = tenantEvidenceLine(sourceFile);
      if (tLine !== undefined) tenant = earlier(tenant, { file: relativeFile, line: tLine });
    }
    if (!stripe || !tenant) return [];
    return [{
      ruleId: 'SA015',
      severity: 'Medium',
      category: 'Data & Scaling',
      file: tenant.file,
      line: tenant.line,
      message: `Triage notice (manual review required, not a confirmed defect): multi-tenant scoping fields coexist with Stripe billing (${stripe.file}:${stripe.line}) without detectable centralized tenant policy guards, risking cross-tenant data leakage or seat-billing desynchronization.`,
      fix: 'Centralize organization/team membership and role checks in a shared authorization/policy module, enforce tenant isolation via RLS and server-side guards, and reconcile member counts with Stripe subscription quantities.',
    }];
  },
};
