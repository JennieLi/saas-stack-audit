import path from 'node:path';
import {
  Node,
  SyntaxKind,
  type CallExpression,
  type Expression,
  type ObjectLiteralExpression,
  type PropertyAssignment,
} from 'ts-morph';
import type { Finding, Rule, ScanContext } from '../types.js';

const BOUNDING_METHODS = new Set(['limit', 'range', 'single', 'maybeSingle']);
const MUTATION_METHODS = new Set(['insert', 'update', 'upsert', 'delete']);

interface ChainStep {
  methodName: string;
  call: CallExpression;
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

function unwrapExpression(expr: Expression): Expression {
  let current = expr;
  while (Node.isParenthesizedExpression(current) || Node.isNonNullExpression(current)) {
    current = current.getExpression();
  }
  return current;
}

function collectCallChainSteps(outermostCall: CallExpression): ChainStep[] {
  const steps: ChainStep[] = [];
  let current: Expression = outermostCall;
  while (true) {
    const unwrapped = unwrapExpression(current);
    if (!Node.isCallExpression(unwrapped)) break;
    const callee = unwrapExpression(unwrapped.getExpression());
    if (!Node.isPropertyAccessExpression(callee)) break;
    steps.push({ methodName: callee.getName(), call: unwrapped });
    current = callee.getExpression();
  }
  steps.reverse();
  return steps;
}

function getPropertyName(prop: PropertyAssignment): string {
  const nameNode = prop.getNameNode();
  if (Node.isStringLiteral(nameNode) || Node.isNoSubstitutionTemplateLiteral(nameNode)) {
    return nameNode.getLiteralValue();
  }
  return nameNode.getText();
}

function isCountOnlySelect(selectCall: CallExpression): boolean {
  const secondArg = selectCall.getArguments()[1];
  if (!secondArg || !Node.isObjectLiteralExpression(secondArg)) return false;
  return (secondArg as ObjectLiteralExpression).getProperties().some(
    (prop) =>
      Node.isPropertyAssignment(prop) &&
      getPropertyName(prop) === 'head' &&
      prop.getInitializer() !== undefined &&
      Node.isTrueLiteral(prop.getInitializer()!),
  );
}

export const sa011UnboundedSelect: Rule = {
  id: 'SA011',
  category: 'Data & Scaling',
  severity: 'Medium',
  description:
    'Supabase .from(...).select(...) chains without .limit(), .range(), .single(), or .maybeSingle() fetch entire tables as rows grow.',
  check(context: ScanContext): Finding[] {
    const findings: Finding[] = [];
    for (const sourceFile of context.sourceFiles) {
      const relativeFile = path.relative(context.rootDir, sourceFile.getFilePath());
      for (const call of sourceFile.getDescendantsOfKind(SyntaxKind.CallExpression)) {
        if (!isOutermostCallInChain(call)) continue;
        const steps = collectCallChainSteps(call);
        if (steps.length < 2) continue;
        if (steps.some((s) => s.methodName === 'rpc')) continue;
        if (steps[steps.length - 1]?.methodName === 'csv') continue;
        const fromIndex = steps.findIndex((s) => s.methodName === 'from');
        if (fromIndex === -1) continue;
        const postFrom = steps.slice(fromIndex + 1);
        if (postFrom.some((s) => MUTATION_METHODS.has(s.methodName))) continue;
        const selectStep = postFrom.find((s) => s.methodName === 'select');
        if (!selectStep) continue;
        if (isCountOnlySelect(selectStep.call)) continue;
        if (postFrom.some((s) => BOUNDING_METHODS.has(s.methodName))) continue;
        findings.push({
          ruleId: 'SA011',
          severity: 'Medium',
          category: 'Data & Scaling',
          file: relativeFile,
          line: selectStep.call.getStartLineNumber(),
          message:
            'Unbounded Supabase select can fetch the entire table as row counts grow, causing memory spikes, slow responses, and bandwidth egress amplification.',
          fix: 'Add .limit(n) or .range(from, to) for pagination, or .single() / .maybeSingle() when querying a single row.',
        });
      }
    }
    return findings;
  },
};
