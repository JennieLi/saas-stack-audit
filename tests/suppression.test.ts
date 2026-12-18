import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { scanFiles } from '../src/engine.js';
import type { Finding, Rule } from '../src/types.js';

function makeFakeRule(findings: Finding[]): Rule {
  return {
    id: 'FAKE',
    category: 'Test',
    severity: 'High',
    description: 'Fake rule returning fixed findings for suppression tests',
    check() {
      return findings;
    },
  };
}

describe('suppression post-filter', () => {
  let tempDir: string;
  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stack-audit-suppression-'));
  });
  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  function writeFixture(relPath: string, content: string): string {
    const fullPath = path.join(tempDir, relPath);
    fs.mkdirSync(path.dirname(fullPath), { recursive: true });
    fs.writeFileSync(fullPath, content, 'utf8');
    return fullPath;
  }
  function finding(file: string, line: number, ruleId = 'SA011'): Finding {
    return { ruleId, severity: 'Medium', category: 'Data & Scaling', file, line, message: `Issue ${ruleId}`, fix: 'Fix it' };
  }

  it('suppresses a specific rule with stackaudit-disable-next-line', () => {
    const file = writeFixture('src/query.ts', '// stackaudit-disable-next-line SA011 -- intentional admin export\nexport const run = () => {};\n');
    const result = scanFiles([file], tempDir, [makeFakeRule([finding(file, 2, 'SA011'), finding(file, 2, 'SA014')])]);
    expect(result.errors).toHaveLength(0);
    expect(result.suppressedCount).toBe(1);
    expect(result.findings[0]?.ruleId).toBe('SA014');
  });

  it('suppresses all rules with stackaudit-disable-next-line without IDs', () => {
    const file = writeFixture('src/all.ts', '/* stackaudit-disable-next-line -- legacy code */\nexport const run = () => {};\n');
    const result = scanFiles([file], tempDir, [makeFakeRule([finding(file, 2, 'SA011'), finding(file, 2, 'SA014')])]);
    expect(result.suppressedCount).toBe(2);
    expect(result.findings).toHaveLength(0);
  });

  it('suppresses findings on the same line with stackaudit-disable-line', () => {
    const file = writeFixture('src/same.ts', 'export const a = 1; // stackaudit-disable-line SA002 -- short call\nexport const b = 2;\n');
    const result = scanFiles([file], tempDir, [makeFakeRule([finding(file, 1, 'SA002'), finding(file, 2, 'SA002')])]);
    expect(result.suppressedCount).toBe(1);
    expect(result.findings[0]?.line).toBe(2);
  });

  it('applies file-wide stackaudit-disable within the first 10 lines', () => {
    const file = writeFixture('src/file-wide.ts', '\n'.repeat(9) + '/* stackaudit-disable SA014 -- generated file */\nexport const handler = () => {};\n');
    const result = scanFiles([file], tempDir, [makeFakeRule([finding(file, 11, 'SA014'), finding(file, 11, 'SA001')])]);
    expect(result.suppressedCount).toBe(1);
    expect(result.findings[0]?.ruleId).toBe('SA001');
  });

  it('does NOT apply file-wide stackaudit-disable after line 10', () => {
    const file = writeFixture('src/too-late.ts', '\n'.repeat(10) + '// stackaudit-disable SA014\nexport const handler = () => {};\n');
    const result = scanFiles([file], tempDir, [makeFakeRule([finding(file, 12, 'SA014')])]);
    expect(result.suppressedCount).toBe(0);
    expect(result.findings).toHaveLength(1);
  });

  it('supports SQL -- comment suppression', () => {
    const file = writeFixture('supabase/migrations/001_init.sql', '-- stackaudit-disable-next-line SA012 -- internal lookup table\nCREATE TABLE audit_meta (id uuid primary key);\n');
    const result = scanFiles([], tempDir, [makeFakeRule([finding(file, 2, 'SA012')])]);
    expect(result.suppressedCount).toBe(1);
    expect(result.findings).toHaveLength(0);
  });

  it('suppresses rules listed in .stackaudit.json ignoreRules', () => {
    writeFixture('.stackaudit.json', JSON.stringify({ ignoreRules: ['SA014'] }));
    const file = writeFixture('src/app.ts', 'export const x = 1;\n');
    const result = scanFiles([file], tempDir, [makeFakeRule([finding(file, 1, 'SA014'), finding(file, 1, 'SA001')])]);
    expect(result.suppressedCount).toBe(1);
    expect(result.findings[0]?.ruleId).toBe('SA001');
  });

  it('suppresses files matching .stackaudit.json ignorePaths with ** and * globs', () => {
    writeFixture('.stackaudit.json', JSON.stringify({ ignorePaths: ['app/api/legacy/**', 'src/generated/*.ts'] }));
    const legacyFile = writeFixture('app/api/legacy/v1/route.ts', 'export const a = 1;\n');
    const genFile = writeFixture('src/generated/types.ts', 'export const b = 2;\n');
    const keepFile = writeFixture('src/app.ts', 'export const c = 3;\n');
    const result = scanFiles([legacyFile, genFile, keepFile], tempDir, [makeFakeRule([finding(legacyFile, 1, 'SA001'), finding(genFile, 1, 'SA002'), finding(keepFile, 1, 'SA003')])]);
    expect(result.suppressedCount).toBe(2);
    expect(result.findings[0]?.ruleId).toBe('SA003');
  });

  it('surfaces a config error and still completes on invalid .stackaudit.json', () => {
    writeFixture('.stackaudit.json', '{ invalid json');
    const file = writeFixture('src/app.ts', 'export const x = 1;\n');
    const result = scanFiles([file], tempDir, [makeFakeRule([finding(file, 1, 'SA001')])]);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]?.ruleId).toBe('config');
    expect(result.findings).toHaveLength(1);
  });

  it('does not crash when a finding references a missing file', () => {
    const missingFile = path.join(tempDir, 'does-not-exist.ts');
    const result = scanFiles([], tempDir, [makeFakeRule([finding(missingFile, 1, 'SA001')])]);
    expect(result.errors).toHaveLength(0);
    expect(result.findings).toHaveLength(1);
  });
});
