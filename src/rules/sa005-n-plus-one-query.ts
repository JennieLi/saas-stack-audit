import path from 'node:path';
import {
  Node,
  SyntaxKind,
  type CallExpression,
  type Expression,
  type SourceFile,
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

function isOutermostCallInChain(call: CallExpression): boolean {
  let current: Node = call;
  while (current.getParent()) {
    const parent = current.getParent()!;
    if (Node.isParenthesizedExpression(parent) || Node.isNonNullExpression(parent)) {
      current = parent;
      continue;
    }
    if (
      (Node.isPropertyAccessExpression(parent) || Node.isElementAccessExpression(parent)) &&
      parent.getExpression() === current
    ) {
      const grandParent = parent.getParent();
      if (grandParent && Node.isCallExpression(grandParent) && grandParent.getExpression() === parent) {
        return false;
      }
    }
    break;
  }
  return true;
}

function isMapCallback(fnNode: Node): boolean {
  const parent = fnNode.getParent();
  if (!parent || !Node.isCallExpression(parent)) {
    return false;
  }
  if (parent.getArguments()[0] !== fnNode) {
    return false;
  }
  const callee = parent.getExpression();
  return Node.isPropertyAccessExpression(callee) && callee.getName() === 'map';
}

function isFunctionBoundary(node: Node): boolean {
  return (
    Node.isArrowFunction(node) ||
    Node.isFunctionExpression(node) ||
    Node.isFunctionDeclaration(node) ||
    Node.isMethodDeclaration(node) ||
    Node.isGetAccessorDeclaration(node) ||
    Node.isSetAccessorDeclaration(node) ||
    Node.isConstructorDeclaration(node)
  );
}

function isLoopStatement(node: Node): boolean {
  return (
    Node.isForStatement(node) ||
    Node.isForOfStatement(node) ||
    Node.isForInStatement(node) ||
    Node.isWhileStatement(node) ||
    Node.isDoStatement(node)
  );
}

function isLexicallyInsideLoop(call: CallExpression): boolean {
  let current: Node | undefined = call.getParent();
  while (current) {
    if (isLoopStatement(current)) {
      return true;
    }
    if (isFunctionBoundary(current)) {
      if (isMapCallback(current)) {
        return true;
      }
      return false;
    }
    current = current.getParent();
  }
  return false;
}

function isMapCallExpression(call: CallExpression): boolean {
  const callee = call.getExpression();
  return Node.isPropertyAccessExpression(callee) && callee.getName() === 'map';
}

function collectSameFileFunctionsWithNetworkCalls(sourceFile: SourceFile): Set<string> {
  const fnBodies = new Map<string, Node>();

  for (const fnDecl of sourceFile.getFunctions()) {
    const name = fnDecl.getName();
    const body = fnDecl.getBody();
    if (name && body) {
      fnBodies.set(name, body);
    }
  }

  for (const varDecl of sourceFile.getDescendantsOfKind(SyntaxKind.VariableDeclaration)) {
    const nameNode = varDecl.getNameNode();
    if (!Node.isIdentifier(nameNode)) {
      continue;
    }
    const init = varDecl.getInitializer();
    if (init && (Node.isArrowFunction(init) || Node.isFunctionExpression(init))) {
      fnBodies.set(nameNode.getText(), init.getBody());
    }
  }

  const result = new Set<string>();

  for (const [name, body] of fnBodies) {
    const descendantCalls = body.getDescendantsOfKind(SyntaxKind.CallExpression);
    const hasDirectNetworkCall = descendantCalls.some((c) => {
      if (!isOutermostCallInChain(c) || !isNetworkCall(c)) {
        return false;
      }
      let ancestor: Node | undefined = c.getParent();
      while (ancestor && ancestor !== body) {
        if (isFunctionBoundary(ancestor)) {
          return false;
        }
        ancestor = ancestor.getParent();
      }
      return true;
    });

    if (hasDirectNetworkCall) {
      result.add(name);
    }
  }

  return result;
}

const MESSAGE =
  'N+1 query pattern detected: network or database call inside a loop executes once per item, causing request count, latency, and serverless execution cost to scale linearly with list size.';

const FIX =
  "Batch the operation into a single query outside the loop (e.g., Supabase `.in('id', ids)` or a relational join), or fetch all records once before the loop and index them by key in a `Map`. If per-item calls are unavoidable, bound concurrency (e.g., `p-limit`) and cache responses.";

export const sa005NPlusOneQuery: Rule = {
  id: 'SA005',
  category: 'Request Amplification',
  severity: 'High',
  description:
    'await calls to Supabase or external APIs inside for, while, or .map() blocks multiply database reads and serverless time linearly with list size.',

  check(context: ScanContext): Finding[] {
    const findings: Finding[] = [];

    for (const sourceFile of context.sourceFiles) {
      const relativeFile = path.relative(context.rootDir, sourceFile.getFilePath());
      const functionsWithNetworkCalls = collectSameFileFunctionsWithNetworkCalls(sourceFile);
      const calls = sourceFile.getDescendantsOfKind(SyntaxKind.CallExpression);

      for (const call of calls) {
        if (isOutermostCallInChain(call) && isNetworkCall(call) && isLexicallyInsideLoop(call)) {
          findings.push({
            ruleId: 'SA005',
            severity: 'High',
            category: 'Request Amplification',
            file: relativeFile,
            line: call.getStartLineNumber(),
            message: MESSAGE,
            fix: FIX,
          });
          continue;
        }

        if (isMapCallExpression(call)) {
          const firstArg = call.getArguments()[0];
          if (
            firstArg &&
            Node.isIdentifier(firstArg) &&
            functionsWithNetworkCalls.has(firstArg.getText())
          ) {
            findings.push({
              ruleId: 'SA005',
              severity: 'High',
              category: 'Request Amplification',
              file: relativeFile,
              line: call.getStartLineNumber(),
              message: MESSAGE,
              fix: FIX,
            });
          }
        }
      }
    }

    return findings;
  },
};
