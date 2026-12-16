import path from 'node:path';
import { Node, SyntaxKind, type SourceFile } from 'ts-morph';
import type { Finding, Rule, ScanContext } from '../types.js';

const ROUTE_FILE_PATTERN =
  /(^|\/)app\/(?:(?:\([^)]+\)|\[[^\]]+\])\/)*api\/(.+\/)?route\.(ts|tsx|js|jsx|mjs)$/;

const TARGET_PAYMENT_EVENTS = new Set([
  'checkout.session.completed',
  'invoice.paid',
]);

const DEDUP_IDENTIFIER_KEYWORDS = [
  'idempot',
  'dedup',
  'processedevent',
  'processed_event',
  'webhookevent',
  'webhook_event',
  'eventprocessed',
  'alreadyprocessed',
];

const DEDUP_STRING_KEYWORDS = [
  'processed_events',
  'webhook_events',
  'stripe_events',
  'event_id',
  'stripe_event_id',
];

const EVENT_VARIABLE_NAMES = new Set(['event', 'stripeEvent', 'evt']);
const DB_ACCESS_IDENTIFIERS = new Set(['prisma', 'db']);
const DB_ACCESS_METHODS = new Set(['from', 'eq', 'insert', 'upsert']);

function normalizeRelativePath(rootDir: string, filePath: string): string {
  return path.relative(rootDir, filePath).split(path.sep).join('/');
}

function isWebhookRouteFile(normalizedPath: string): boolean {
  if (!ROUTE_FILE_PATTERN.test(normalizedPath)) return false;
  return normalizedPath
    .split('/')
    .some((segment) => segment.toLowerCase().includes('webhook'));
}

function hasExportedPostHandler(sourceFile: SourceFile): boolean {
  for (const fn of sourceFile.getFunctions()) {
    if (fn.isExported() && fn.getName() === 'POST') return true;
  }
  for (const varStmt of sourceFile.getVariableStatements()) {
    if (!varStmt.isExported()) continue;
    for (const decl of varStmt.getDeclarations()) {
      const nameNode = decl.getNameNode();
      if (Node.isIdentifier(nameNode) && nameNode.getText() === 'POST') return true;
    }
  }
  for (const exportDecl of sourceFile.getExportDeclarations()) {
    for (const namedExport of exportDecl.getNamedExports()) {
      const exportedName = namedExport.getAliasNode()?.getText() ?? namedExport.getName();
      if (exportedName === 'POST') return true;
    }
  }
  return false;
}

function findFirstPaymentEventLine(sourceFile: SourceFile): number | undefined {
  let earliest: number | undefined;
  const record = (node: Node): void => {
    const line = node.getStartLineNumber();
    if (earliest === undefined || line < earliest) earliest = line;
  };
  for (const lit of sourceFile.getDescendantsOfKind(SyntaxKind.StringLiteral)) {
    if (TARGET_PAYMENT_EVENTS.has(lit.getLiteralValue())) record(lit);
  }
  for (const tpl of sourceFile.getDescendantsOfKind(SyntaxKind.NoSubstitutionTemplateLiteral)) {
    if (TARGET_PAYMENT_EVENTS.has(tpl.getLiteralValue())) record(tpl);
  }
  return earliest;
}

function hasDatabaseAccess(sourceFile: SourceFile): boolean {
  for (const propAccess of sourceFile.getDescendantsOfKind(SyntaxKind.PropertyAccessExpression)) {
    const expr = propAccess.getExpression();
    if (Node.isIdentifier(expr) && DB_ACCESS_IDENTIFIERS.has(expr.getText())) return true;
    if (DB_ACCESS_METHODS.has(propAccess.getName())) {
      const parent = propAccess.getParent();
      if (parent && Node.isCallExpression(parent) && parent.getExpression() === propAccess) {
        return true;
      }
    }
  }
  return false;
}

function hasEventIdAccess(sourceFile: SourceFile): boolean {
  for (const propAccess of sourceFile.getDescendantsOfKind(SyntaxKind.PropertyAccessExpression)) {
    if (propAccess.getName() !== 'id') continue;
    const receiver = propAccess.getExpression();
    if (Node.isIdentifier(receiver) && EVENT_VARIABLE_NAMES.has(receiver.getText())) return true;
    if (Node.isPropertyAccessExpression(receiver) && EVENT_VARIABLE_NAMES.has(receiver.getName())) {
      return true;
    }
  }
  return false;
}

function hasDedupSetOrMap(sourceFile: SourceFile): boolean {
  for (const newExpr of sourceFile.getDescendantsOfKind(SyntaxKind.NewExpression)) {
    const expr = newExpr.getExpression();
    if (!Node.isIdentifier(expr)) continue;
    if (expr.getText() !== 'Set' && expr.getText() !== 'Map') continue;
    const varDecl = newExpr.getFirstAncestorByKind(SyntaxKind.VariableDeclaration);
    const name = varDecl?.getName().toLowerCase() ?? '';
    if (name.includes('processed') || name.includes('seen') || name.includes('event')) return true;
  }
  return false;
}

function hasDedupEvidence(sourceFile: SourceFile): boolean {
  for (const identifier of sourceFile.getDescendantsOfKind(SyntaxKind.Identifier)) {
    const lower = identifier.getText().toLowerCase();
    if (DEDUP_IDENTIFIER_KEYWORDS.some((kw) => lower.includes(kw))) return true;
  }
  for (const lit of [
    ...sourceFile.getDescendantsOfKind(SyntaxKind.StringLiteral),
    ...sourceFile.getDescendantsOfKind(SyntaxKind.NoSubstitutionTemplateLiteral),
  ]) {
    const lower = lit.getLiteralValue().toLowerCase();
    if (DEDUP_STRING_KEYWORDS.some((kw) => lower.includes(kw))) return true;
  }
  if (hasDedupSetOrMap(sourceFile)) return true;
  return hasEventIdAccess(sourceFile) && hasDatabaseAccess(sourceFile);
}

export const sa010PaymentIdempotency: Rule = {
  id: 'SA010',
  category: 'Abuse Prevention',
  severity: 'Medium',
  description:
    'Stripe checkout.session.completed or invoice.paid webhook handlers missing event.id deduplication can grant duplicate credits or fulfillment when Stripe retries unacknowledged webhooks.',
  check(context: ScanContext): Finding[] {
    const findings: Finding[] = [];
    for (const sourceFile of context.sourceFiles) {
      const normalizedRelPath = normalizeRelativePath(context.rootDir, sourceFile.getFilePath());
      if (!isWebhookRouteFile(normalizedRelPath)) continue;
      if (!hasExportedPostHandler(sourceFile)) continue;
      const eventLine = findFirstPaymentEventLine(sourceFile);
      if (eventLine === undefined) continue;
      if (hasDedupEvidence(sourceFile)) continue;
      findings.push({
        ruleId: 'SA010',
        severity: 'Medium',
        category: 'Abuse Prevention',
        file: path.relative(context.rootDir, sourceFile.getFilePath()),
        line: eventLine,
        message:
          'Stripe payment webhook handler processes checkout.session.completed or invoice.paid without event.id deduplication; Stripe retries unacknowledged deliveries for up to 72 hours, risking duplicate credit grants or fulfillment.',
        fix: 'Store event.id in a processed_events table with a unique constraint, check or insert the event ID before granting credits or fulfillment, and return HTTP 200 immediately for duplicate events.',
      });
    }
    return findings;
  },
};
