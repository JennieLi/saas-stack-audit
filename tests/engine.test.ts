import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { collectTargetFiles, isTestFile } from '../src/engine.js';

describe('engine test-file exclusion', () => {
  let tempDir: string;
  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stack-audit-engine-'));
  });
  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });
  function writeFixture(relPath: string): string {
    const fullPath = path.join(tempDir, relPath);
    fs.mkdirSync(path.dirname(fullPath), { recursive: true });
    fs.writeFileSync(fullPath, 'export const ok = true;\n', 'utf8');
    return fullPath;
  }

  it.each([
    'a.test.ts', 'b.spec.tsx', 'lib/models.test.ts', 'lib/models.test.mts',
    'lib/models.test.cts', 'lib/models.test.js', 'lib/models.test.jsx',
    'lib/models.test.mjs', '__tests__/c.ts', 'src/__TESTS__/nested/file.ts',
    'fixtures/d.ts', '__fixtures__/e.ts',
    'C:\\repo\\lib\\models.test.ts', 'C:\\repo\\src\\__tests__\\c.ts',
  ])('isTestFile true for %s', (filePath) => {
    expect(isTestFile(filePath)).toBe(true);
  });

  it.each([
    'latest.ts', 'contest.ts', 'test-utils.ts', 'src/test/f.ts',
    'app/api/chat/route.ts', 'C:\\repo\\lib\\latest.ts',
  ])('isTestFile false for %s', (filePath) => {
    expect(isTestFile(filePath)).toBe(false);
  });

  it('collectTargetFiles excludes test/fixture files, keeps normal sources', () => {
    const excluded = [
      writeFixture('a.test.ts'), writeFixture('b.spec.tsx'),
      writeFixture('__tests__/c.ts'), writeFixture('fixtures/d.ts'),
      writeFixture('__fixtures__/e.ts'),
    ];
    const included = [
      writeFixture('latest.ts'), writeFixture('contest.ts'),
      writeFixture('test-utils.ts'), writeFixture('src/test/f.ts'),
      writeFixture('app/api/chat/route.ts'),
    ];
    const collected = collectTargetFiles(tempDir);
    for (const file of excluded) expect(collected).not.toContain(file);
    for (const file of included) expect(collected).toContain(file);
    expect(collected).toHaveLength(included.length);
  });

  it('returns [] when targetPath is a single test file', () => {
    expect(collectTargetFiles(writeFixture('lib/models.test.ts'))).toEqual([]);
  });
});
