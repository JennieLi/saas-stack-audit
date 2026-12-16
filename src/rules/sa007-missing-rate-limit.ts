import path from 'node:path';
import {
  Node,
  SyntaxKind,
  type CallExpression,
  type Node as TsNode,
  type SourceFile,
} from 'ts-morph';
import type { Finding, Rule, ScanContext } from '../types.js';

const ROUTE_FILE_PATTERN = /(^|\/)app\/(?:(?:\([^)]+\)|\[[^\]]+\])\/)*api\/(.+\/)?route\.(ts|tsx|js|jsx|mjs)$/;
const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function normalizeRelativePath(rootDir: string, filePath: string): string {
  return path.relative(rootDir, filePath).split(path.sep).join('/');
}

function isTargetRouteFile(normalizedPath: string): boolean {
  if (!ROUTE_FILE_PATTERN.test(normalizedPath)) {
    return false;
  }
  const segments = normalizedPath.split('/');
  if (segments.some((seg) => seg.toLowerCase().includes('webhook'))) {
    return false;
  }
  return true;
}

function findFirstMutatingHandlerLine(sourceFile: SourceFile): number | undefined {
  let earliestLine: number | undefined;

  const recordLine = (node: TsNode): void => {
    const line = node.getStartLineNumber();
    if (earliestLine === undefined || line < earliestLine) {
      earliestLine = line;
    }
  };

  for (const fn of sourceFile.getFunctions()) {
    if (!fn.isExported()) {
      continue;
    }
    const name = fn.getName();
    if (name && MUTATING_METHODS.has(name)) {
      recordLine(fn);
    }
  }

  for (const varStmt of sourceFile.getVariableStatements()) {
    if (!varStmt.isExported()) {
      continue;
    }
    for (const decl of varStmt.getDeclarations()) {
      const nameNode = decl.getNameNode();
      if (Node.isIdentifier(nameNode) && MUTATING_METHODS.has(nameNode.getText())) {
        recordLine(varStmt);
      }
    }
  }

  for (const exportDecl of sourceFile.getExportDeclarations()) {
    for (const namedExport of exportDecl.getNamedExports()) {
      const exportedName = namedExport.getAliasNode()?.getText() ?? namedExport.getName();
      if (MUTATING_METHODS.has(exportedName)) {
        recordLine(namedExport);
      }
    }
  }

  return earliestLine;
}

function hasLimitCall(call: CallExpression): boolean {
  const expr = call.getExpression();
  if (!Node.isPropertyAccessExpression(expr) || expr.getName() !== 'limit') {
    return false;
  }
  const receiver = expr.getExpression();
  if (Node.isIdentifier(receiver)) {
    return receiver.getText().toLowerCase().includes('limit');
  }
  if (Node.isPropertyAccessExpression(receiver)) {
    return receiver.getName().toLowerCase().includes('limit');
  }
  return false;
}

function hasRateLimitEvidence(sourceFile: SourceFile): boolean {
  for (const importDecl of sourceFile.getImportDeclarations()) {
    const specifier = importDecl.getModuleSpecifierValue().toLowerCase();
    if (specifier.includes('ratelimit') || specifier.includes('rate-limit')) {
      return true;
    }
  }

  for (const identifier of sourceFile.getDescendantsOfKind(SyntaxKind.Identifier)) {
    const lower = identifier.getText().toLowerCase();
    if (lower.includes('ratelimit') || lower.includes('limiter') || lower.includes('throttl')) {
      return true;
    }
  }

  for (const call of sourceFile.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    if (hasLimitCall(call)) {
      return true;
    }
  }

  for (const numLit of sourceFile.getDescendantsOfKind(SyntaxKind.NumericLiteral)) {
    if (numLit.getLiteralValue() === 429) {
      return true;
    }
  }

  for (const strLit of sourceFile.getDescendantsOfKind(SyntaxKind.StringLiteral)) {
    if (strLit.getLiteralValue().toLowerCase().includes('too many requests')) {
      return true;
    }
  }

  for (const noSubTpl of sourceFile.getDescendantsOfKind(
    SyntaxKind.NoSubstitutionTemplateLiteral,
  )) {
    if (noSubTpl.getLiteralValue().toLowerCase().includes('too many requests')) {
      return true;
    }
  }

  return false;
}

export const sa007MissingRateLimit: Rule = {
  id: 'SA007',
  category: 'Abuse Prevention',
  severity: 'High',
  description:
    'Public Next.js mutating route handlers missing rate limiting can be flooded by bots, authenticated users, or accidental client loops.',

  check(context: ScanContext): Finding[] {
    const findings: Finding[] = [];

    for (const sourceFile of context.sourceFiles) {
      const normalizedRelPath = normalizeRelativePath(context.rootDir, sourceFile.getFilePath());
      if (!isTargetRouteFile(normalizedRelPath)) {
        continue;
      }

      const handlerLine = findFirstMutatingHandlerLine(sourceFile);
      if (handlerLine === undefined) {
        continue;
      }

      if (hasRateLimitEvidence(sourceFile)) {
        continue;
      }

      findings.push({
        ruleId: 'SA007',
        severity: 'High',
        category: 'Abuse Prevention',
        file: path.relative(context.rootDir, sourceFile.getFilePath()),
        line: handlerLine,
        message:
          'Public mutating API route has no rate limiting; flooding or accidental client loops can exhaust downstream quota and serverless budget.',
        fix: 'Add a per-IP or per-user rate limiter (e.g. @upstash/ratelimit) before expensive work and return HTTP 429 with a Retry-After header; if rate limiting is enforced in middleware or at the edge, this finding can be suppressed.',
      });
    }

    return findings;
  },
};
