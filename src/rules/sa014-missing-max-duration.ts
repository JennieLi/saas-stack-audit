import path from 'node:path';
import { Node, SyntaxKind, type SourceFile } from 'ts-morph';
import type { Finding, Rule, ScanContext } from '../types.js';
import { aiSdkLocalNames, isAiSdkGenerationCall } from './ai-sdk.js';

const ROUTE_FILE_PATTERN =
  /(^|\/)app\/(?:(?:\([^)]+\)|\[[^\]]+\])\/)*api\/(.+\/)?route\.(ts|tsx|js|jsx|mjs)$/;
const HANDLERS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);
const FILE_PROCESSING_MODULES = ['sharp', 'pdf-parse', 'pdfjs', 'mammoth', 'ffmpeg', 'puppeteer', 'playwright', 'tesseract'];

function firstHandlerLine(sourceFile: SourceFile): number | undefined {
  let earliest: number | undefined;
  const record = (line: number): void => {
    if (earliest === undefined || line < earliest) earliest = line;
  };
  for (const fn of sourceFile.getFunctions()) {
    const name = fn.getName();
    if (fn.isExported() && name && HANDLERS.has(name)) record(fn.getStartLineNumber());
  }
  for (const varStmt of sourceFile.getVariableStatements()) {
    if (!varStmt.isExported()) continue;
    for (const decl of varStmt.getDeclarations()) {
      const nameNode = decl.getNameNode();
      if (Node.isIdentifier(nameNode) && HANDLERS.has(nameNode.getText())) {
        record(decl.getStartLineNumber());
      }
    }
  }
  return earliest;
}

function hasMaxDuration(sourceFile: SourceFile): boolean {
  for (const varStmt of sourceFile.getVariableStatements()) {
    if (!varStmt.isExported()) continue;
    for (const decl of varStmt.getDeclarations()) {
      const nameNode = decl.getNameNode();
      if (Node.isIdentifier(nameNode) && nameNode.getText() === 'maxDuration' && decl.getInitializer()) {
        return true;
      }
    }
  }
  return false;
}

function hasLongRunningEvidence(sourceFile: SourceFile): boolean {
  for (const importDecl of sourceFile.getImportDeclarations()) {
    const specifier = importDecl.getModuleSpecifierValue().toLowerCase();
    if (FILE_PROCESSING_MODULES.some((kw) => specifier.includes(kw))) return true;
  }
  const aiNames = aiSdkLocalNames(sourceFile);
  for (const call of sourceFile.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    if (isAiSdkGenerationCall(call, aiNames)) return true;
    const callee = call.getExpression();
    if (!Node.isPropertyAccessExpression(callee)) continue;
    const method = callee.getName();
    const receiver = callee.getExpression();
    if (!Node.isPropertyAccessExpression(receiver)) continue;
    const parentProp = receiver.getName();
    if (method === 'create' && (parentProp === 'messages' || parentProp === 'embeddings')) return true;
    if (method === 'generate' && parentProp === 'images') return true;
    if (method === 'create' && (parentProp === 'completions' || parentProp === 'transcriptions')) {
      const grand = receiver.getExpression();
      if (Node.isPropertyAccessExpression(grand) && (grand.getName() === 'chat' || grand.getName() === 'audio')) {
        return true;
      }
    }
  }
  return false;
}

export const sa014MissingMaxDuration: Rule = {
  id: 'SA014',
  category: 'Data & Scaling',
  severity: 'Low',
  description:
    'Long-running Next.js API routes calling LLMs or file processors without export const maxDuration rely on unpredictable default platform timeouts.',
  check(context: ScanContext): Finding[] {
    const findings: Finding[] = [];
    for (const sourceFile of context.sourceFiles) {
      const relativeFile = path.relative(context.rootDir, sourceFile.getFilePath());
      const normalized = relativeFile.split(path.sep).join('/');
      if (/\.(test|spec)\.[^.]+$/i.test(normalized)) continue;
      if (!ROUTE_FILE_PATTERN.test(normalized)) continue;
      const handlerLine = firstHandlerLine(sourceFile);
      if (handlerLine === undefined) continue;
      if (hasMaxDuration(sourceFile)) continue;
      if (!hasLongRunningEvidence(sourceFile)) continue;
      findings.push({
        ruleId: 'SA014',
        severity: 'Low',
        category: 'Data & Scaling',
        file: relativeFile,
        line: handlerLine,
        message:
          'Long-running API route invokes an LLM or heavy file/media processor without exporting maxDuration, relying on default serverless timeouts that may terminate requests prematurely.',
        fix: 'Export a route segment timeout sized to your workload (for example, `export const maxDuration = 60;`), keeping your hosting plan limits in mind.',
      });
    }
    return findings;
  },
};
