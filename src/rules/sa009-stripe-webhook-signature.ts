import path from 'node:path';
import {
  Node,
  SyntaxKind,
  type SourceFile,
} from 'ts-morph';
import type { Finding, Rule, ScanContext } from '../types.js';

const ROUTE_FILE_PATTERN = /(^|\/)app\/(?:(?:\([^)]+\)|\[[^\]]+\])\/)*api\/(.+\/)?route\.(ts|tsx|js|jsx|mjs)$/;

const STRIPE_EVENT_PREFIXES = [
  'stripe-signature',
  'checkout.session.',
  'invoice.',
  'customer.subscription.',
  'payment_intent.',
];

function isApiRouteFile(normalizedRelPath: string): boolean {
  return ROUTE_FILE_PATTERN.test(normalizedRelPath);
}

function hasWebhookSegment(normalizedRelPath: string): boolean {
  const segments = normalizedRelPath.split('/');
  return segments.some((seg) => seg.toLowerCase().includes('webhook'));
}

function findExportedPostHandlerLine(sourceFile: SourceFile): number | undefined {
  for (const fn of sourceFile.getFunctions()) {
    if (fn.isExported() && fn.getName() === 'POST') {
      return fn.getStartLineNumber();
    }
  }

  for (const varStmt of sourceFile.getVariableStatements()) {
    if (!varStmt.isExported()) {
      continue;
    }
    for (const decl of varStmt.getDeclarations()) {
      const nameNode = decl.getNameNode();
      if (Node.isIdentifier(nameNode) && nameNode.getText() === 'POST') {
        return varStmt.getStartLineNumber();
      }
    }
  }

  for (const exportDecl of sourceFile.getExportDeclarations()) {
    for (const namedExport of exportDecl.getNamedExports()) {
      const exportedName = namedExport.getAliasNode()?.getText() ?? namedExport.getName();
      if (exportedName === 'POST') {
        return namedExport.getStartLineNumber();
      }
    }
  }

  return undefined;
}

function hasStripeEvidence(sourceFile: SourceFile): boolean {
  for (const importDecl of sourceFile.getImportDeclarations()) {
    if (importDecl.getModuleSpecifierValue().toLowerCase().includes('stripe')) {
      return true;
    }
  }

  for (const identifier of sourceFile.getDescendantsOfKind(SyntaxKind.Identifier)) {
    if (identifier.getText().toLowerCase().includes('stripe')) {
      return true;
    }
  }

  for (const propAccess of sourceFile.getDescendantsOfKind(SyntaxKind.PropertyAccessExpression)) {
    if (propAccess.getName().toLowerCase().includes('stripe')) {
      return true;
    }
  }

  for (const strLit of sourceFile.getDescendantsOfKind(SyntaxKind.StringLiteral)) {
    const val = strLit.getLiteralValue().toLowerCase();
    if (STRIPE_EVENT_PREFIXES.some((prefix) => val.includes(prefix))) {
      return true;
    }
  }

  for (const noSubTpl of sourceFile.getDescendantsOfKind(
    SyntaxKind.NoSubstitutionTemplateLiteral,
  )) {
    const val = noSubTpl.getLiteralValue().toLowerCase();
    if (STRIPE_EVENT_PREFIXES.some((prefix) => val.includes(prefix))) {
      return true;
    }
  }

  return false;
}

function hasVerificationEvidence(sourceFile: SourceFile): boolean {
  for (const identifier of sourceFile.getDescendantsOfKind(SyntaxKind.Identifier)) {
    const text = identifier.getText();
    const lower = text.toLowerCase();
    if (
      text === 'constructEvent' ||
      text === 'constructEventAsync' ||
      lower.includes('verifywebhooksignature') ||
      lower.includes('verifystripesignature')
    ) {
      return true;
    }
  }

  for (const propAccess of sourceFile.getDescendantsOfKind(SyntaxKind.PropertyAccessExpression)) {
    const name = propAccess.getName();
    const lower = name.toLowerCase();
    if (
      name === 'constructEvent' ||
      name === 'constructEventAsync' ||
      lower.includes('verifywebhooksignature') ||
      lower.includes('verifystripesignature')
    ) {
      return true;
    }
  }

  return false;
}

export const sa009StripeWebhookSignature: Rule = {
  id: 'SA009',
  category: 'Abuse Prevention',
  severity: 'High',
  description:
    'Stripe webhook route handlers missing stripe.webhooks.constructEvent signature verification allow spoofed POSTs to trigger paid upgrades/fulfillment.',

  check(context: ScanContext): Finding[] {
    const findings: Finding[] = [];

    for (const sourceFile of context.sourceFiles) {
      const normalizedRelPath = path
        .relative(context.rootDir, sourceFile.getFilePath())
        .split(path.sep)
        .join('/');

      if (!isApiRouteFile(normalizedRelPath) || !hasWebhookSegment(normalizedRelPath)) {
        continue;
      }

      const postLine = findExportedPostHandlerLine(sourceFile);
      if (postLine === undefined) {
        continue;
      }

      if (!hasStripeEvidence(sourceFile)) {
        continue;
      }

      if (hasVerificationEvidence(sourceFile)) {
        continue;
      }

      findings.push({
        ruleId: 'SA009',
        severity: 'High',
        category: 'Abuse Prevention',
        file: path.relative(context.rootDir, sourceFile.getFilePath()),
        line: postLine,
        message:
          'Stripe webhook without signature verification, anyone can spoof payment events.',
        fix: 'Read raw body (req.text()), call stripe.webhooks.constructEvent(body, signature, webhookSecret), reject 400 on failure; never trust req.json() event payload directly.',
      });
    }

    return findings;
  },
};
