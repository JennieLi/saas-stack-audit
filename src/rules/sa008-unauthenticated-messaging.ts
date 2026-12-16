import path from 'node:path';
import {
  Node,
  SyntaxKind,
  type CallExpression,
  type Expression,
  type SourceFile,
} from 'ts-morph';
import type { Finding, Rule, ScanContext } from '../types.js';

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

const DIRECT_MESSAGING_IDENTIFIERS = new Set([
  'sendEmail',
  'sendMail',
  'sendSms',
  'sendSMS',
]);

const EMAIL_PROVIDER_ROOT_KEYWORDS = [
  'resend',
  'sendgrid',
  'sgmail',
  'postmark',
  'mailgun',
];

const CAPTCHA_KEYWORDS = ['turnstile', 'recaptcha', 'hcaptcha', 'captcha'];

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

function hasTwilioImport(sourceFile: SourceFile): boolean {
  for (const importDecl of sourceFile.getImportDeclarations()) {
    const specifier = importDecl.getModuleSpecifierValue().toLowerCase();
    if (specifier.includes('twilio')) {
      return true;
    }
  }

  for (const call of sourceFile.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    const callee = call.getExpression();
    if (Node.isIdentifier(callee) && callee.getText() === 'require') {
      const firstArg = call.getArguments()[0];
      if (
        firstArg &&
        (Node.isStringLiteral(firstArg) || Node.isNoSubstitutionTemplateLiteral(firstArg)) &&
        firstArg.getLiteralValue().toLowerCase().includes('twilio')
      ) {
        return true;
      }
    }
  }

  return false;
}

function getChainRootIdentifierName(expr: Expression): string | undefined {
  let current: Expression = expr;
  while (true) {
    if (Node.isPropertyAccessExpression(current)) {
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
  return Node.isIdentifier(current) ? current.getText() : undefined;
}

function isMessagingDispatchCall(callExpr: CallExpression, importsTwilio: boolean): boolean {
  const callee = callExpr.getExpression();

  if (Node.isIdentifier(callee)) {
    return DIRECT_MESSAGING_IDENTIFIERS.has(callee.getText());
  }

  if (!Node.isPropertyAccessExpression(callee)) {
    return false;
  }

  const methodName = callee.getName();
  const receiver = callee.getExpression();

  if (methodName === 'sendMail') {
    return true;
  }

  if (
    methodName === 'send' &&
    Node.isPropertyAccessExpression(receiver) &&
    receiver.getName() === 'emails'
  ) {
    return true;
  }

  if (
    methodName === 'create' &&
    Node.isPropertyAccessExpression(receiver) &&
    receiver.getName() === 'messages'
  ) {
    return importsTwilio;
  }

  if (methodName === 'send') {
    const rootName = getChainRootIdentifierName(receiver);
    if (rootName) {
      const lowerRoot = rootName.toLowerCase();
      if (EMAIL_PROVIDER_ROOT_KEYWORDS.some((kw) => lowerRoot.includes(kw))) {
        return true;
      }
    }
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

function containsCaptchaKeyword(text: string): boolean {
  const lower = text.toLowerCase();
  return CAPTCHA_KEYWORDS.some((kw) => lower.includes(kw));
}

function hasCaptchaEvidence(sourceFile: SourceFile): boolean {
  const identifiers = sourceFile.getDescendantsOfKind(SyntaxKind.Identifier);
  for (const id of identifiers) {
    if (containsCaptchaKeyword(id.getText())) {
      return true;
    }
  }

  const stringLiterals = sourceFile.getDescendantsOfKind(SyntaxKind.StringLiteral);
  for (const literal of stringLiterals) {
    if (containsCaptchaKeyword(literal.getLiteralValue())) {
      return true;
    }
  }

  const noSubTemplates = sourceFile.getDescendantsOfKind(
    SyntaxKind.NoSubstitutionTemplateLiteral,
  );
  for (const literal of noSubTemplates) {
    if (containsCaptchaKeyword(literal.getLiteralValue())) {
      return true;
    }
  }

  return false;
}

export const sa008UnauthenticatedMessaging: Rule = {
  id: 'SA008',
  category: 'Abuse Prevention',
  severity: 'High',
  description:
    'Email or SMS SDK calls inside unauthenticated API routes expose transactional messaging quotas to spam abuse and domain reputation suspension.',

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

      const importsTwilio = hasTwilioImport(sourceFile);
      const calls = sourceFile.getDescendantsOfKind(SyntaxKind.CallExpression);
      const firstDispatchCall = calls.find((call) =>
        isMessagingDispatchCall(call, importsTwilio),
      );
      if (!firstDispatchCall) {
        continue;
      }

      if (hasAuthEvidence(sourceFile)) {
        continue;
      }

      if (hasCaptchaEvidence(sourceFile)) {
        continue;
      }

      findings.push({
        ruleId: 'SA008',
        severity: 'High',
        category: 'Abuse Prevention',
        file: relativeFile,
        line: firstDispatchCall.getStartLineNumber(),
        message:
          'Unauthenticated API route can send email or SMS messages without caller verification, allowing anyone to send spam, burn transactional messaging quota, and damage domain or sender reputation.',
        fix: 'Require authentication before dispatching email or SMS messages; for intentionally public forms, add CAPTCHA verification, per-IP/per-email rate limiting, and strict recipient restrictions.',
      });
    }

    return findings;
  },
};
