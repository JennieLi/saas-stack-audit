import path from 'node:path';
import {
  Node,
  SyntaxKind,
  type CallExpression,
  type ObjectLiteralExpression,
  type PropertyAssignment,
  type SourceFile,
} from 'ts-morph';
import type { Finding, Rule, ScanContext } from '../types.js';

const CHAR_THRESHOLD = 2000;
const TOP_LEVEL_CACHE_KEYS = new Set([
  'cache_control',
  'prompt_cache_key',
  'prompt_cache_retention',
]);

type StaticEvalResult =
  | { kind: 'cached' }
  | { kind: 'static'; length: number }
  | { kind: 'unverifiable' };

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
    if (Node.isPropertyAccessExpression(parent) && parent.getName() === 'chat') {
      return true;
    }
  }

  return false;
}

function getPropertyName(prop: PropertyAssignment): string {
  const nameNode = prop.getNameNode();
  if (Node.isStringLiteral(nameNode) || Node.isNoSubstitutionTemplateLiteral(nameNode)) {
    return nameNode.getLiteralValue();
  }
  return nameNode.getText();
}

function getObjectProperty(
  obj: ObjectLiteralExpression,
  targetName: string,
): PropertyAssignment | undefined {
  for (const prop of obj.getProperties()) {
    if (Node.isPropertyAssignment(prop) && getPropertyName(prop) === targetName) {
      return prop;
    }
  }
  return undefined;
}

function hasObjectProperty(obj: ObjectLiteralExpression, targetName: string): boolean {
  for (const prop of obj.getProperties()) {
    if (Node.isPropertyAssignment(prop) && getPropertyName(prop) === targetName) {
      return true;
    }
    if (Node.isShorthandPropertyAssignment(prop) && prop.getName() === targetName) {
      return true;
    }
  }
  return false;
}

function collectConstStringLengths(sourceFile: SourceFile): Map<string, number> {
  const lengths = new Map<string, number>();
  const declarations = sourceFile.getDescendantsOfKind(SyntaxKind.VariableDeclaration);

  for (const decl of declarations) {
    const nameNode = decl.getNameNode();
    if (!Node.isIdentifier(nameNode)) {
      continue;
    }

    const varStmt = decl.getFirstAncestorByKind(SyntaxKind.VariableStatement);
    if (!varStmt || varStmt.getDeclarationKind() !== 'const') {
      continue;
    }

    const init = decl.getInitializer();
    if (!init) {
      continue;
    }

    if (Node.isStringLiteral(init) || Node.isNoSubstitutionTemplateLiteral(init)) {
      lengths.set(nameNode.getText(), init.getLiteralValue().length);
    }
  }

  return lengths;
}

function resolveStaticTextLength(
  node: Node | undefined,
  constLengths: Map<string, number>,
): number | undefined {
  if (!node) {
    return undefined;
  }

  if (Node.isStringLiteral(node) || Node.isNoSubstitutionTemplateLiteral(node)) {
    return node.getLiteralValue().length;
  }

  if (Node.isIdentifier(node)) {
    return constLengths.get(node.getText());
  }

  return undefined;
}

function resolveStaticStringValue(node: Node | undefined): string | undefined {
  if (!node) {
    return undefined;
  }
  if (Node.isStringLiteral(node) || Node.isNoSubstitutionTemplateLiteral(node)) {
    return node.getLiteralValue();
  }
  return undefined;
}

function evaluateContentBlocks(
  node: Node | undefined,
  constLengths: Map<string, number>,
): StaticEvalResult {
  if (!node) {
    return { kind: 'unverifiable' };
  }

  const directLen = resolveStaticTextLength(node, constLengths);
  if (directLen !== undefined) {
    return { kind: 'static', length: directLen };
  }

  if (!Node.isArrayLiteralExpression(node)) {
    return { kind: 'unverifiable' };
  }

  let totalLength = 0;

  for (const element of node.getElements()) {
    if (Node.isSpreadElement(element) || !Node.isObjectLiteralExpression(element)) {
      return { kind: 'unverifiable' };
    }

    if (hasObjectProperty(element, 'cache_control')) {
      return { kind: 'cached' };
    }

    const typeProp = getObjectProperty(element, 'type');
    const typeVal = resolveStaticStringValue(typeProp?.getInitializer());
    if (typeVal !== 'text') {
      continue;
    }

    const textProp = getObjectProperty(element, 'text');
    const textLen = resolveStaticTextLength(textProp?.getInitializer(), constLengths);
    if (textLen === undefined) {
      return { kind: 'unverifiable' };
    }

    totalLength += textLen;
  }

  return { kind: 'static', length: totalLength };
}

function evaluateOpenAiMessages(
  messagesNode: Node | undefined,
  constLengths: Map<string, number>,
): StaticEvalResult {
  if (!messagesNode || !Node.isArrayLiteralExpression(messagesNode)) {
    return { kind: 'unverifiable' };
  }

  let totalLength = 0;

  for (const element of messagesNode.getElements()) {
    if (Node.isSpreadElement(element) || !Node.isObjectLiteralExpression(element)) {
      continue;
    }

    const hasSpread = element.getProperties().some((prop) => Node.isSpreadAssignment(prop));
    if (hasSpread) {
      continue;
    }

    const roleProp = getObjectProperty(element, 'role');
    const roleVal = resolveStaticStringValue(roleProp?.getInitializer());
    if (roleVal !== 'system' && roleVal !== 'developer') {
      continue;
    }

    const contentProp = getObjectProperty(element, 'content');
    const contentEval = evaluateContentBlocks(contentProp?.getInitializer(), constLengths);

    if (contentEval.kind === 'cached') {
      return { kind: 'cached' };
    }
    if (contentEval.kind === 'static') {
      totalLength += contentEval.length;
    }
  }

  return { kind: 'static', length: totalLength };
}

export const sa003UncachedSystemPrompt: Rule = {
  id: 'SA003',
  category: 'LLM Cost Amplification',
  severity: 'Medium',
  description:
    'Static system prompt string literals exceeding 2,000 characters without Anthropic cache_control or provider caching structure.',

  check(context: ScanContext): Finding[] {
    const findings: Finding[] = [];

    for (const sourceFile of context.sourceFiles) {
      const constLengths = collectConstStringLengths(sourceFile);
      const callExpressions = sourceFile.getDescendantsOfKind(SyntaxKind.CallExpression);

      for (const callExpr of callExpressions) {
        if (!isLlmCreateCall(callExpr)) {
          continue;
        }

        const firstArg = callExpr.getArguments()[0];
        if (!firstArg || !Node.isObjectLiteralExpression(firstArg)) {
          continue;
        }

        const properties = firstArg.getProperties();
        if (properties.some((prop) => Node.isSpreadAssignment(prop))) {
          continue;
        }

        const hasTopLevelCache = properties.some((prop) => {
          if (Node.isPropertyAssignment(prop)) {
            return TOP_LEVEL_CACHE_KEYS.has(getPropertyName(prop));
          }
          if (Node.isShorthandPropertyAssignment(prop)) {
            return TOP_LEVEL_CACHE_KEYS.has(prop.getName());
          }
          return false;
        });

        if (hasTopLevelCache) {
          continue;
        }

        let totalSystemChars = 0;
        let isCached = false;

        const systemProp = getObjectProperty(firstArg, 'system');
        if (systemProp) {
          const systemEval = evaluateContentBlocks(systemProp.getInitializer(), constLengths);
          if (systemEval.kind === 'cached') {
            isCached = true;
          } else if (systemEval.kind === 'static') {
            totalSystemChars += systemEval.length;
          }
        }

        if (!isCached) {
          const messagesProp = getObjectProperty(firstArg, 'messages');
          if (messagesProp) {
            const messagesEval = evaluateOpenAiMessages(
              messagesProp.getInitializer(),
              constLengths,
            );
            if (messagesEval.kind === 'cached') {
              isCached = true;
            } else if (messagesEval.kind === 'static') {
              totalSystemChars += messagesEval.length;
            }
          }
        }

        if (!isCached && totalSystemChars > CHAR_THRESHOLD) {
          findings.push({
            ruleId: 'SA003',
            severity: 'Medium',
            category: 'LLM Cost Amplification',
            file: path.relative(context.rootDir, sourceFile.getFilePath()),
            line: callExpr.getStartLineNumber(),
            message: `Static system prompt (~${totalSystemChars} characters) exceeds 2,000 characters without prompt caching configured, billing full input token rates on every request.`,
            fix: "For Anthropic, pass system as a text block array with cache_control: { type: 'ephemeral' }; for OpenAI, set prompt_cache_key and keep the static system prefix stable.",
          });
        }
      }
    }

    return findings;
  },
};
