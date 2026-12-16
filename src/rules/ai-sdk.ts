import { SyntaxKind, type CallExpression, type SourceFile } from 'ts-morph';

const AI_SDK_FUNCTIONS = new Set([
  'streamText',
  'generateText',
  'streamObject',
  'generateObject',
]);

/**
 * Returns the set of local identifier names bound to Vercel AI SDK
 * generation functions imported from the 'ai' package (aliases included).
 */
export function aiSdkLocalNames(sourceFile: SourceFile): Set<string> {
  const names = new Set<string>();
  for (const decl of sourceFile.getImportDeclarations()) {
    if (decl.getModuleSpecifierValue() !== 'ai') {
      continue;
    }
    for (const named of decl.getNamedImports()) {
      if (AI_SDK_FUNCTIONS.has(named.getName())) {
        names.add(named.getAliasNode()?.getText() ?? named.getName());
      }
    }
  }
  return names;
}

export function isAiSdkGenerationCall(
  callExpr: CallExpression,
  localNames: Set<string>,
): boolean {
  if (localNames.size === 0) {
    return false;
  }
  const expr = callExpr.getExpression();
  return expr.isKind(SyntaxKind.Identifier) && localNames.has(expr.getText());
}
