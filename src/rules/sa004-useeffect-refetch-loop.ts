import * as path from 'node:path';
import {
  type CallExpression,
  type Expression,
  Node,
  type SourceFile,
  SyntaxKind,
} from 'ts-morph';
import type { Finding, Rule, ScanContext } from '../types.js';

const AXIOS_METHODS = new Set([
  'get',
  'post',
  'put',
  'patch',
  'delete',
  'head',
  'options',
  'request',
]);

function isUseEffectCall(call: CallExpression): boolean {
  const expr = call.getExpression();
  if (Node.isIdentifier(expr)) {
    return expr.getText() === 'useEffect';
  }
  if (Node.isPropertyAccessExpression(expr)) {
    const receiver = expr.getExpression();
    return (
      Node.isIdentifier(receiver) &&
      receiver.getText() === 'React' &&
      expr.getName() === 'useEffect'
    );
  }
  return false;
}

function resolveCallbackBody(
  arg: Expression | undefined,
  sourceFile: SourceFile,
): Node | undefined {
  if (!arg) {
    return undefined;
  }

  if (Node.isArrowFunction(arg) || Node.isFunctionExpression(arg)) {
    return arg.getBody();
  }

  if (Node.isIdentifier(arg)) {
    const name = arg.getText();

    for (const fnDecl of sourceFile.getFunctions()) {
      if (fnDecl.getName() === name) {
        return fnDecl.getBody();
      }
    }

    for (const varDecl of sourceFile.getDescendantsOfKind(SyntaxKind.VariableDeclaration)) {
      if (varDecl.getName() === name) {
        const init = varDecl.getInitializer();
        if (init && (Node.isArrowFunction(init) || Node.isFunctionExpression(init))) {
          return init.getBody();
        }
      }
    }
  }

  return undefined;
}

function getCalleeChainRoot(expr: Expression): string | undefined {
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

function isLlmCreateCall(expr: Expression): boolean {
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

function isNetworkCall(call: CallExpression): boolean {
  const expr = call.getExpression();

  if (Node.isIdentifier(expr)) {
    const name = expr.getText();
    if (name === 'fetch' || name === 'axios') {
      return true;
    }
  }

  if (Node.isPropertyAccessExpression(expr)) {
    const receiver = expr.getExpression();
    if (
      Node.isIdentifier(receiver) &&
      receiver.getText() === 'axios' &&
      AXIOS_METHODS.has(expr.getName())
    ) {
      return true;
    }
  }

  const root = getCalleeChainRoot(expr);
  if (root === 'supabase') {
    return true;
  }

  if (isLlmCreateCall(expr)) {
    return true;
  }

  return false;
}

function hasNetworkCall(body: Node): boolean {
  if (Node.isCallExpression(body) && isNetworkCall(body)) {
    return true;
  }
  const calls = body.getDescendantsOfKind(SyntaxKind.CallExpression);
  return calls.some(isNetworkCall);
}

type DependencyIssue = 'missing' | 'unstable';

function checkDependencyArray(depArg: Expression | undefined): DependencyIssue | undefined {
  if (!depArg) {
    return 'missing';
  }

  if (!Node.isArrayLiteralExpression(depArg)) {
    return undefined;
  }

  for (const element of depArg.getElements()) {
    if (
      Node.isObjectLiteralExpression(element) ||
      Node.isArrayLiteralExpression(element)
    ) {
      return 'unstable';
    }
  }

  return undefined;
}

export const sa004UseEffectRefetchLoop: Rule = {
  id: 'SA004',
  category: 'Request Amplification',
  severity: 'High',
  description:
    'React useEffect containing fetch / Supabase / API call with missing or unstable dependency array.',
  check(context: ScanContext): Finding[] {
    const findings: Finding[] = [];

    for (const sourceFile of context.sourceFiles) {
      const relativeFile = path.relative(context.rootDir, sourceFile.getFilePath());
      const calls = sourceFile.getDescendantsOfKind(SyntaxKind.CallExpression);

      for (const call of calls) {
        if (!isUseEffectCall(call)) {
          continue;
        }

        const args = call.getArguments();
        const firstArg = args[0];
        if (!firstArg || !Node.isExpression(firstArg)) {
          continue;
        }

        const secondArg = args[1];
        if (secondArg && !Node.isExpression(secondArg)) {
          continue;
        }

        const depIssue = checkDependencyArray(secondArg);
        if (!depIssue) {
          continue;
        }

        const body = resolveCallbackBody(firstArg, sourceFile);
        if (!body || !hasNetworkCall(body)) {
          continue;
        }

        const message =
          depIssue === 'missing'
            ? 'useEffect executes a network/API call without a dependency array, running on every render and risking an infinite refetch loop that exhausts API quotas.'
            : 'useEffect executes a network/API call with an inline object or array literal in its dependency array, creating a new reference on every render and risking an infinite refetch loop that exhausts API quotas.';

        findings.push({
          ruleId: 'SA004',
          severity: 'High',
          category: 'Request Amplification',
          file: relativeFile,
          line: call.getStartLineNumber(),
          message,
          fix: 'Add a stable dependency array (such as [] to run once on mount, or memoized/primitive values via useMemo/useCallback) and consider a data-fetching library with built-in caching.',
        });
      }
    }

    return findings;
  },
};
