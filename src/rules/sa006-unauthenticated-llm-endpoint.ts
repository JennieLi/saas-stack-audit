import path from 'node:path';
import {
  Node,
  SyntaxKind,
  type CallExpression,
  type Expression,
  type SourceFile,
} from 'ts-morph';
import type { Finding, Rule, ScanContext } from '../types.js';
import { aiSdkLocalNames, isAiSdkGenerationCall } from './ai-sdk.js';

const ROUTE_FILE_PATTERN = /(^|\/)app\/(?:(?:\([^)]+\)|\[[^\]]+\])\/)*api\/(.+\/)?route\.(ts|tsx|js|jsx|mjs)$/;

const HTTP_METHODS = new Set([
  'GET',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
  'HEAD',
  'OPTIONS',
]);

const AUTH_CALL_IDENTIFIERS = new Set([
  'auth',
  'getServerSession',
  'getSession',
  'currentUser',
  'requireAuth',
  'requireUser',
  'verifyAuth',
  'verifySession',
  'validateSession',
  'checkAuth',
  'authenticate',
  'getServerProfile',
  'getProfile',
  'getCurrentUser',
  'getUser',
  'requireProfile',
]);

function normalizePath(filePath: string): string {
  return filePath.replace(/\\/g, '/');
}

function isApiRouteFile(relativePath: string): boolean {
  return ROUTE_FILE_PATTERN.test(normalizePath(relativePath));
}

function hasExportedHttpHandler(sourceFile: SourceFile): boolean {
  for (const fn of sourceFile.getFunctions()) {
    const name = fn.getName();
    if (name && HTTP_METHODS.has(name) && fn.isExported()) {
      return true;
    }
  }

  for (const varStmt of sourceFile.getVariableStatements()) {
    if (!varStmt.isExported()) {
      continue;
    }
    for (const decl of varStmt.getDeclarations()) {
      const nameNode = decl.getNameNode();
      if (Node.isIdentifier(nameNode) && HTTP_METHODS.has(nameNode.getText())) {
        return true;
      }
    }
  }

  for (const exportDecl of sourceFile.getExportDeclarations()) {
    for (const namedExport of exportDecl.getNamedExports()) {
      const exportedName = namedExport.getAliasNode()?.getText() ?? namedExport.getName();
      if (HTTP_METHODS.has(exportedName)) {
        return true;
      }
    }
  }

  return false;
}

function isLlmCreateCall(callExpr: CallExpression): boolean {
  const expr = callExpr.getExpression();
  if (!Node.isPropertyAccessExpression(expr) || expr.getName() !== 'create') {
    return false;
  }

  const receiver = expr.getExpression();
  if (!Node.isPropertyAccessExpression(receiver)) {
    return false;
  }

  const receiverName = receiver.getName();
  if (receiverName === 'messages') {
    return true;
  }

  if (receiverName === 'completions') {
    const parent = receiver.getExpression();
    return Node.isPropertyAccessExpression(parent) && parent.getName() === 'chat';
  }

  return false;
}

function hasAuthPropertyAccess(expr: Expression): boolean {
  let current: Expression = expr;
  while (true) {
    if (Node.isPropertyAccessExpression(current)) {
      if (current.getName() === 'auth') {
        return true;
      }
      current = current.getExpression();
    } else if (Node.isElementAccessExpression(current)) {
      current = current.getExpression();
    } else if (Node.isCallExpression(current)) {
      current = current.getExpression();
    } else if (Node.isNonNullExpression(current) || Node.isParenthesizedExpression(current)) {
      current = current.getExpression();
    } else {
      break;
    }
  }
  return false;
}

function isAuthorizationStringLiteral(node: Node): boolean {
  if (!Node.isStringLiteral(node) && !Node.isNoSubstitutionTemplateLiteral(node)) {
    return false;
  }
  if (node.getLiteralValue().toLowerCase() !== 'authorization') {
    return false;
  }

  const parent = node.getParent();
  if (!parent) {
    return false;
  }

  if (Node.isCallExpression(parent) && parent.getArguments().includes(node)) {
    return true;
  }

  if (Node.isPropertyAssignment(parent) && parent.getInitializer() === node) {
    return true;
  }

  return false;
}

function hasAuthEvidence(sourceFile: SourceFile): boolean {
  const calls = sourceFile.getDescendantsOfKind(SyntaxKind.CallExpression);
  for (const call of calls) {
    const callee = call.getExpression();
    if (Node.isIdentifier(callee) && AUTH_CALL_IDENTIFIERS.has(callee.getText())) {
      return true;
    }
    if (hasAuthPropertyAccess(callee)) {
      return true;
    }
  }

  const propAccesses = sourceFile.getDescendantsOfKind(SyntaxKind.PropertyAccessExpression);
  for (const propAccess of propAccesses) {
    if (propAccess.getName() === 'auth') {
      return true;
    }
  }

  const stringLiterals = sourceFile.getDescendantsOfKind(SyntaxKind.StringLiteral);
  for (const literal of stringLiterals) {
    if (isAuthorizationStringLiteral(literal)) {
      return true;
    }
  }

  const noSubTemplates = sourceFile.getDescendantsOfKind(
    SyntaxKind.NoSubstitutionTemplateLiteral,
  );
  for (const literal of noSubTemplates) {
    if (isAuthorizationStringLiteral(literal)) {
      return true;
    }
  }

  return false;
}

export const sa006UnauthenticatedLlmEndpoint: Rule = {
  id: 'SA006',
  category: 'Abuse Prevention',
  severity: 'High',
  description:
    'Public Next.js API route handler invoking paid LLM APIs without authentication verification allows bots or unauthenticated callers to exhaust API quotas and run up bills.',

  check(context: ScanContext): Finding[] {
    const findings: Finding[] = [];

    for (const sourceFile of context.sourceFiles) {
      const relativeFile = path.relative(context.rootDir, sourceFile.getFilePath());
      if (!isApiRouteFile(relativeFile)) {
        continue;
      }

      if (!hasExportedHttpHandler(sourceFile)) {
        continue;
      }

      const calls = sourceFile.getDescendantsOfKind(SyntaxKind.CallExpression);
      const aiSdkNames = aiSdkLocalNames(sourceFile);
      const firstLlmCall = calls.find(
        (call) => isLlmCreateCall(call) || isAiSdkGenerationCall(call, aiSdkNames),
      );
      if (!firstLlmCall) {
        continue;
      }

      if (hasAuthEvidence(sourceFile)) {
        continue;
      }

      findings.push({
        ruleId: 'SA006',
        severity: 'High',
        category: 'Abuse Prevention',
        file: relativeFile,
        line: firstLlmCall.getStartLineNumber(),
        message:
          'Unauthenticated Next.js API route invokes a paid LLM endpoint without session or token verification, allowing anyone or automated bots to call it repeatedly and drain API quota or run up unexpected bills.',
        fix: 'Verify the caller session before invoking the LLM (e.g., `await auth()`, `getServerSession()`, or `supabase.auth.getUser()`) and return a `401` response when absent. If this route is already protected by Next.js middleware, this finding can be safely suppressed or ignored.',
      });
    }

    return findings;
  },
};
