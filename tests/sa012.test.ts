import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { scanPath } from '../src/engine.js';
import { sa012MissingRls } from '../src/rules/sa012-missing-rls.js';

describe('SA012: Missing RLS', () => {
  let tempDir: string;
  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stack-audit-sa012-'));
    writeFixture('src/index.ts', 'export const ok = true;\n');
  });
  afterEach(() => { fs.rmSync(tempDir, { recursive: true, force: true }); });
  function writeFixture(relPath: string, content: string): void {
    const fullPath = path.join(tempDir, relPath);
    fs.mkdirSync(path.dirname(fullPath), { recursive: true });
    fs.writeFileSync(fullPath, content, 'utf8');
  }
  function findings() {
    const result = scanPath(tempDir, [sa012MissingRls]);
    expect(result.errors).toHaveLength(0);
    return result.findings.filter((f) => f.ruleId === 'SA012');
  }
  const mig = (name: string, sql: string) => writeFixture(`supabase/migrations/${name}`, sql);

  it('flags create without RLS', () => {
    mig('001.sql', '-- posts\nCREATE TABLE posts (id uuid PRIMARY KEY);\n');
    const f = findings();
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ severity: 'High', line: 2 });
    expect(f[0].message).toContain('public.posts');
  });
  it('no flag enable same file', () => {
    mig('001.sql', 'CREATE TABLE profiles (id uuid);\nALTER TABLE profiles ENABLE ROW LEVEL SECURITY;\n');
    expect(findings()).toHaveLength(0);
  });
  it('no flag enable later migration', () => {
    mig('001.sql', 'CREATE TABLE orders (id uuid);\n');
    mig('002.sql', 'ALTER TABLE IF EXISTS ONLY orders ENABLE ROW LEVEL SECURITY;\n');
    expect(findings()).toHaveLength(0);
  });
  it('flags only unprotected of two', () => {
    mig('001.sql', 'CREATE TABLE a (id uuid);\nALTER TABLE a ENABLE ROW LEVEL SECURITY;\nCREATE UNLOGGED TABLE b (id uuid);\n');
    const f = findings();
    expect(f).toHaveLength(1);
    expect(f[0].message).toContain('public.b');
  });
  it('ignores commented creates', () => {
    mig('001.sql', '-- CREATE TABLE x (id int);\n/* CREATE TABLE y (id int); */\nSELECT 1;\n');
    expect(findings()).toHaveLength(0);
  });
  it('ignores auth/storage schemas', () => {
    mig('001.sql', 'CREATE TABLE auth.sessions (id uuid);\nCREATE TABLE storage.buckets (id text);\n');
    expect(findings()).toHaveLength(0);
  });
  it('quoted identifiers match', () => {
    mig('001.sql', 'CREATE TABLE "public"."UserSettings" (id uuid);\nALTER TABLE "UserSettings" ENABLE ROW LEVEL SECURITY;\n');
    expect(findings()).toHaveLength(0);
  });
  it('skips temp tables', () => {
    mig('001.sql', 'CREATE TEMP TABLE s (raw text);\nCREATE TEMPORARY TABLE IF NOT EXISTS t (id int);\n');
    expect(findings()).toHaveLength(0);
  });
  it('no migrations dir = clean', () => {
    expect(findings()).toHaveLength(0);
  });
  it('schema-qualified matches unqualified enable', () => {
    mig('001.sql', 'CREATE TABLE public.invoices (id uuid);\nALTER TABLE invoices ENABLE ROW LEVEL SECURITY;\n');
    expect(findings()).toHaveLength(0);
  });
});
