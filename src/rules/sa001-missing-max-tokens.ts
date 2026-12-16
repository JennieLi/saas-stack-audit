import path from 'node:path';
import { SyntaxKind, type CallExpression, type ObjectLiteralExpression } from 'ts-morph';
import type { Finding, Rule, ScanContext } from '../types.js';
import { aiSdkLocalNames, isAiSdkGenerationCall } from './ai-sdk.js';

const TOKEN_LIMIT_KEYS = new Set([
  'max_tokens',
  'max_completion_tokens',
  'maxTokens',
  'maxOutputTokens',
]);

function isTargetLlmCreateCall(callExpr: CallExpression): boolean {
  const expr = callExpr.getExpression();
  if (!expr.isKind(SyntaxKind.PropertyAccessExpression)) {
    return false;
  }
  if (expr.getName() !== 'create') {
    return false;
  }
  const receiver = expr.getExpression();
  if (!receiver.isKind(SyntaxKind.PropertyAccessExpression)) {
    return false;
  }
  const namespaceName = receiver.getName();
  if (namespaceName === 'completions') {
    const parent = receiver.getExpression();
    return parent.isKind(SyntaxKind.PropertyAccessExpression) && parent.getName() === 'chat';
  }
  if (namespaceName === 'messages') {
    return true;
  }
  return false;
}

function hasExplicitTokenLimit(objLiteral: ObjectLiteralExpression): boolean {
  for (const prop of objLiteral.getProperties()) {
    if (prop.isKind(SyntaxKind.PropertyAssignment) || prop.isKind(SyntaxKind.ShorthandPropertyAssignment)) {
      const rawName = prop.getName().replace(/^['"]|['"]$/g, '');
      if (TOKEN_LIMIT_KEYS.has(rawName)) {
        return true;
      }
    }
  }
  return false;
}

export const sa001MissingMaxTokens: Rule = {
  id: 'SA001',
  category: 'LLM Cost Amplification',
  severity: 'High',
  description: 'LLM completion/message calls without an explicit output token limit can generate unbounded responses and unexpected token bills.',
  check(context: ScanContext): Finding[] {
    const findings: Finding[] = [];
    for (const sourceFile of context.sourceFiles) {
      const aiSdkNames = aiSdkLocalNames(sourceFile);
      const callExpressions = sourceFile.getDescendantsOfKind(SyntaxKind.CallExpression);
      for (const callExpr of callExpressions) {
        if (!isTargetLlmCreateCall(callExpr) && !isAiSdkGenerationCall(callExpr, aiSdkNames)) {
          continue;
        }
        const args = callExpr.getArguments();
        const firstArg = args[0];
        if (firstArg && !firstArg.isKind(SyntaxKind.ObjectLiteralExpression)) {
          continue;
        }
        const missingLimit = !firstArg || !hasExplicitTokenLimit(firstArg);
        if (missingLimit) {
          const relFile = path.relative(context.rootDir, sourceFile.getFilePath()) || sourceFile.getFilePath();
          findings.push({
            ruleId: this.id,
            severity: this.severity,
            category: this.category,
            file: relFile,
            line: callExpr.getStartLineNumber(),
            message: 'LLM `.create()` call is missing an explicit output token cap (`max_tokens`, `max_completion_tokens`, or `maxOutputTokens`).',
            fix: 'Add an explicit token ceiling to the request payload, e.g. `max_tokens: 1024`.',
          });
        }
      }
    }
    return findings;
  },
};
