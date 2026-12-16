import path from 'node:path';
import { Node, SyntaxKind, type Expression, type SourceFile } from 'ts-morph';
import type { Finding, Rule, ScanContext } from '../types.js';

const SENSITIVE_ENV = /SERVICE_ROLE|SECRET|PRIVATE_KEY/;
const PUBLIC_SENSITIVE_ENV = /^NEXT_PUBLIC_.*(SERVICE_ROLE|SECRET|PRIVATE)/;
const ADMIN_IMPORT = /(service[-_]?role|supabase[-_]?admin|admin[-_]?client)/i;

const MESSAGE =
  'Privileged service-role or secret key exposed to the client bundle: referencing admin keys or server-only admin modules in client code or NEXT_PUBLIC_* variables bypasses Row Level Security and leaks administrative credentials to the browser.';
const FIX =
  'Move privileged operations into a server-only module, Server Action, or API Route Handler using non-public environment variables, and use the public anon/publishable key with strict RLS policies on the client.';

function isSkipped(relativePath: string): boolean {
  const normalized = relativePath.replace(/\\/g, '/');
  if (/\.(test|spec)\.[^.]+$/i.test(normalized)) return true;
  const segments = normalized.split('/');
  return segments.includes('__tests__') || segments.includes('fixtures');
}

function isUseClientFile(sourceFile: SourceFile): boolean {
  const first = sourceFile.getStatements()[0];
  if (!first || !Node.isExpressionStatement(first)) return false;
  const expr = first.getExpression();
  return Node.isStringLiteral(expr) && expr.getLiteralValue() === 'use client';
}

function unwrap(expr: Expression): Expression {
  let current = expr;
  while (Node.isParenthesizedExpression(current) || Node.isNonNullExpression(current)) {
    current = current.getExpression();
  }
  return current;
}

function isEnvContainer(expr: Expression): boolean {
  const current = unwrap(expr);
  if (!Node.isPropertyAccessExpression(current) || current.getName() !== 'env') return false;
  const root = current.getExpression();
  if (Node.isIdentifier(root) && root.getText() === 'process') return true;
  return Node.isMetaProperty(root) && root.getKeywordToken() === SyntaxKind.ImportKeyword;
}

interface EnvAccess { name: string; line: number; }

function collectEnvAccesses(sourceFile: SourceFile): EnvAccess[] {
  const accesses: EnvAccess[] = [];
  for (const prop of sourceFile.getDescendantsOfKind(SyntaxKind.PropertyAccessExpression)) {
    if (isEnvContainer(prop.getExpression())) {
      accesses.push({ name: prop.getName(), line: prop.getStartLineNumber() });
    }
  }
  for (const elem of sourceFile.getDescendantsOfKind(SyntaxKind.ElementAccessExpression)) {
    if (!isEnvContainer(elem.getExpression())) continue;
    const arg = elem.getArgumentExpression();
    if (arg && (Node.isStringLiteral(arg) || Node.isNoSubstitutionTemplateLiteral(arg))) {
      accesses.push({ name: arg.getLiteralValue(), line: elem.getStartLineNumber() });
    }
  }
  for (const decl of sourceFile.getDescendantsOfKind(SyntaxKind.VariableDeclaration)) {
    const init = decl.getInitializer();
    if (!init || !isEnvContainer(init)) continue;
    const nameNode = decl.getNameNode();
    if (!Node.isObjectBindingPattern(nameNode)) continue;
    for (const element of nameNode.getElements()) {
      if (element.getDotDotDotToken()) continue;
      const propName = element.getPropertyNameNode();
      const envName = propName
        ? Node.isStringLiteral(propName) ? propName.getLiteralValue() : propName.getText()
        : element.getNameNode().getText();
      accesses.push({ name: envName, line: element.getStartLineNumber() });
    }
  }
  return accesses;
}

export const sa013ClientServiceRole: Rule = {
  id: 'SA013',
  category: 'Data & Scaling',
  severity: 'High',
  description:
    'Client components ("use client") or NEXT_PUBLIC_* variables referencing service-role or secret keys bypass RLS and leak admin privileges into browser bundles.',
  check(context: ScanContext): Finding[] {
    const findings: Finding[] = [];
    for (const sourceFile of context.sourceFiles) {
      const relativeFile = path.relative(context.rootDir, sourceFile.getFilePath());
      if (isSkipped(relativeFile)) continue;
      const clientFile = isUseClientFile(sourceFile);
      const seen = new Set<string>();
      const seenLines = new Set<number>();
      const record = (key: string, line: number): void => {
        if (seen.has(key) || seenLines.has(line)) return;
        seen.add(key);
        seenLines.add(line);
        findings.push({
          ruleId: 'SA013', severity: 'High', category: 'Data & Scaling',
          file: relativeFile, line, message: MESSAGE, fix: FIX,
        });
      };

      for (const access of collectEnvAccesses(sourceFile)) {
        if (PUBLIC_SENSITIVE_ENV.test(access.name)) {
          record(`line:${access.line}`, access.line);
        } else if (clientFile && (SENSITIVE_ENV.test(access.name) || access.name.toLowerCase().includes('service_role'))) {
          record(`line:${access.line}`, access.line);
        }
      }

      if (clientFile) {
        for (const identifier of sourceFile.getDescendantsOfKind(SyntaxKind.Identifier)) {
          const lower = identifier.getText().toLowerCase();
          if (lower.includes('service_role') || lower.includes('servicerole')) {
            const line = identifier.getStartLineNumber();
            record(`id:${identifier.getText()}`, line);
          }
        }
        for (const importDecl of sourceFile.getImportDeclarations()) {
          const specifier = importDecl.getModuleSpecifierValue();
          if (ADMIN_IMPORT.test(specifier)) {
            const line = importDecl.getStartLineNumber();
            record(`import:${line}:${specifier}`, line);
          }
        }
      }
    }
    return findings;
  },
};
