import * as path from 'node:path';
import {
  SyntaxKind,
  type CallExpression,
  type Node,
  type ObjectLiteralExpression,
  type PropertyAccessExpression,
} from 'ts-morph';
import type { Finding, Rule, ScanContext } from '../types.js';
import { aiSdkLocalNames, isAiSdkGenerationCall } from './ai-sdk.js';

function getPropertyName(prop: Node): string | undefined {
  if (
    prop.isKind(SyntaxKind.PropertyAssignment) ||
    prop.isKind(SyntaxKind.ShorthandPropertyAssignment) ||
    prop.isKind(SyntaxKind.MethodDeclaration)
  ) {
    return prop.getName();
  }
  return undefined;
}

function inspectObjectLiteral(
  obj: ObjectLiteralExpression,
  targetKeys: readonly string[],
): 'found' | 'spread' | 'missing' {
  let hasSpread = false;
  for (const prop of obj.getProperties()) {
    if (prop.isKind(SyntaxKind.SpreadAssignment)) {
      hasSpread = true;
      continue;
    }
    const name = getPropertyName(prop);
    if (name !== undefined && targetKeys.includes(name)) {
      return 'found';
    }
  }
  return hasSpread ? 'spread' : 'missing';
}

function getRootIdentifierName(expr: Node): string | undefined {
  let current: Node = expr;
  while (current.isKind(SyntaxKind.PropertyAccessExpression)) {
    current = current.getExpression();
  }
  if (current.isKind(SyntaxKind.Identifier)) {
    return current.getText();
  }
  return undefined;
}

function isLlmCreateCall(callExpr: CallExpression): boolean {
  const callee = callExpr.getExpression();
  if (!callee.isKind(SyntaxKind.PropertyAccessExpression)) {
    return false;
  }
  if (callee.getName() !== 'create') {
    return false;
  }

  const receiver = callee.getExpression();
  if (!receiver.isKind(SyntaxKind.PropertyAccessExpression)) {
    return false;
  }

  const receiverName = receiver.getName();
  if (receiverName === 'messages') {
    return true;
  }

  if (receiverName === 'completions') {
    const parent: Node = receiver.getExpression();
    if (
      parent.isKind(SyntaxKind.PropertyAccessExpression) &&
      (parent as PropertyAccessExpression).getName() === 'chat'
    ) {
      return true;
    }
  }

  return false;
}

function collectConstructorTimeouts(sourceFile: ScanContext['sourceFiles'][number]): Map<string, boolean> {
  const clientTimeouts = new Map<string, boolean>();
  const declarations = sourceFile.getDescendantsOfKind(SyntaxKind.VariableDeclaration);

  for (const decl of declarations) {
    const nameNode = decl.getNameNode();
    if (!nameNode.isKind(SyntaxKind.Identifier)) {
      continue;
    }
    const init = decl.getInitializer();
    if (!init || !init.isKind(SyntaxKind.NewExpression)) {
      continue;
    }

    const args = init.getArguments();
    const firstArg = args[0];
    let hasTimeout = false;

    if (firstArg && firstArg.isKind(SyntaxKind.ObjectLiteralExpression)) {
      const status = inspectObjectLiteral(firstArg, ['timeout']);
      if (status === 'found' || status === 'spread') {
        hasTimeout = true;
      }
    }

    clientTimeouts.set(nameNode.getText(), hasTimeout);
  }

  return clientTimeouts;
}

export const sa002MissingTimeout: Rule = {
  id: 'SA002',
  category: 'LLM Cost Amplification',
  severity: 'Medium',
  description: 'External LLM or HTTP calls missing explicit timeout',
  check(context: ScanContext): Finding[] {
    const findings: Finding[] = [];

    for (const sourceFile of context.sourceFiles) {
      const relFile = path.relative(context.rootDir, sourceFile.getFilePath());
      const clientTimeouts = collectConstructorTimeouts(sourceFile);
      const aiSdkNames = aiSdkLocalNames(sourceFile);
      const callExpressions = sourceFile.getDescendantsOfKind(SyntaxKind.CallExpression);

      for (const callExpr of callExpressions) {
        if (isLlmCreateCall(callExpr)) {
          const args = callExpr.getArguments();
          const firstArg = args[0];
          const secondArg = args[1];

          if (secondArg !== undefined) {
            if (!secondArg.isKind(SyntaxKind.ObjectLiteralExpression)) {
              continue;
            }
            const secondStatus = inspectObjectLiteral(secondArg, ['timeout', 'signal']);
            if (secondStatus === 'found' || secondStatus === 'spread') {
              continue;
            }
          }

          if (firstArg !== undefined && firstArg.isKind(SyntaxKind.ObjectLiteralExpression)) {
            const firstStatus = inspectObjectLiteral(firstArg, ['timeout', 'signal']);
            if (firstStatus === 'found') {
              continue;
            }
          }

          const callee = callExpr.getExpression();
          const rootName = getRootIdentifierName(callee);
          if (rootName !== undefined && clientTimeouts.get(rootName) === true) {
            continue;
          }

          findings.push({
            ruleId: 'SA002',
            severity: 'Medium',
            category: 'LLM Cost Amplification',
            file: relFile,
            line: callExpr.getStartLineNumber(),
            message:
              'External LLM API call lacks an explicit timeout or abort signal, risking hung execution and prolonged serverless billing.',
            fix: 'Pass per-request options such as { timeout: 30000 } or { signal: AbortSignal.timeout(10000) } as the second argument, or configure timeout on the SDK client constructor.',
          });
          continue;
        }

        if (isAiSdkGenerationCall(callExpr, aiSdkNames)) {
          const firstArg = callExpr.getArguments()[0];
          if (firstArg !== undefined && !firstArg.isKind(SyntaxKind.ObjectLiteralExpression)) {
            continue;
          }
          const status = firstArg
            ? inspectObjectLiteral(firstArg, ['abortSignal'])
            : 'missing';
          if (status === 'found' || status === 'spread') {
            continue;
          }
          findings.push({
            ruleId: 'SA002',
            severity: 'Medium',
            category: 'LLM Cost Amplification',
            file: relFile,
            line: callExpr.getStartLineNumber(),
            message:
              'AI SDK generation call lacks an explicit abortSignal timeout, risking hung execution and prolonged serverless billing.',
            fix: 'Pass abortSignal: AbortSignal.timeout(30000) in the AI SDK call options.',
          });
          continue;
        }

        const callee = callExpr.getExpression();
        if (callee.isKind(SyntaxKind.Identifier) && callee.getText() === 'fetch') {
          const args = callExpr.getArguments();
          const firstArg = args[0];
          if (!firstArg || !firstArg.isKind(SyntaxKind.StringLiteral)) {
            continue;
          }

          const url = firstArg.getLiteralValue();
          if (!url.startsWith('http://') && !url.startsWith('https://')) {
            continue;
          }

          const secondArg = args[1];
          if (secondArg !== undefined) {
            if (!secondArg.isKind(SyntaxKind.ObjectLiteralExpression)) {
              continue;
            }
            const status = inspectObjectLiteral(secondArg, ['signal']);
            if (status === 'found' || status === 'spread') {
              continue;
            }
          }

          findings.push({
            ruleId: 'SA002',
            severity: 'Medium',
            category: 'LLM Cost Amplification',
            file: relFile,
            line: callExpr.getStartLineNumber(),
            message:
              'Outbound HTTP fetch call lacks an explicit abort signal timeout, risking hung requests and prolonged execution duration.',
            fix: 'Pass { signal: AbortSignal.timeout(10000) } in the fetch options object.',
          });
        }
      }
    }

    return findings;
  },
};
