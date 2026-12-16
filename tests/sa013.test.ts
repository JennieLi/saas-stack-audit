import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { scanPath } from '../src/engine.js';
import { sa013ClientServiceRole } from '../src/rules/sa013-client-service-role.js';

describe('SA013: Client service-role exposure', () => {
  let tempDir: string;
  beforeEach(() => { tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stack-audit-sa013-')); });
  afterEach(() => { fs.rmSync(tempDir, { recursive: true, force: true }); });
  function writeFixture(relPath: string, content: string): void {
    const fullPath = path.join(tempDir, relPath);
    fs.mkdirSync(path.dirname(fullPath), { recursive: true });
    fs.writeFileSync(fullPath, content, 'utf8');
  }
  function findings() {
    const result = scanPath(tempDir, [sa013ClientServiceRole]);
    expect(result.errors).toHaveLength(0);
    return result.findings.filter((f) => f.ruleId === 'SA013');
  }

  it('flags use client + SERVICE_ROLE env once', () => {
    writeFixture('components/Admin.tsx', `'use client';\nexport const k = process.env.SUPABASE_SERVICE_ROLE_KEY;\n`);
    const f = findings();
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ severity: 'High', line: 2 });
  });
  it('flags NEXT_PUBLIC secret in server file', () => {
    writeFixture('app/api/route.ts', `export const a = process.env.NEXT_PUBLIC_STRIPE_SECRET_KEY;\nexport const b = process.env['NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY'];\n`);
    expect(findings()).toHaveLength(2);
  });
  it('no flag server service role', () => {
    writeFixture('lib/admin.ts', `export const k = process.env.SUPABASE_SERVICE_ROLE_KEY;\n`);
    expect(findings()).toHaveLength(0);
  });
  it('no flag client anon/publishable', () => {
    writeFixture('components/C.tsx', `'use client';\nexport const a = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;\nexport const b = process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY;\n`);
    expect(findings()).toHaveLength(0);
  });
  it('flags import.meta.env private key in client', () => {
    writeFixture('components/V.tsx', `'use client';\nexport const k = import.meta.env.VITE_SIGNING_PRIVATE_KEY;\n`);
    expect(findings()).toHaveLength(1);
  });
  it('flags destructured secret and serviceRoleKey identifier', () => {
    writeFixture('components/D.tsx', `'use client';\nconst { API_SECRET } = process.env;\nconst serviceRoleKey = 'x';\nexport { API_SECRET, serviceRoleKey };\n`);
    expect(findings()).toHaveLength(2);
  });
  it('flags admin imports in client', () => {
    writeFixture('components/Dash.tsx', `'use client';\nimport { supabaseAdmin } from '@/lib/supabase-admin';\nimport { c } from '../server/service-role';\nexport { supabaseAdmin, c };\n`);
    expect(findings()).toHaveLength(2);
  });
  it('no flag comments', () => {
    writeFixture('components/C.tsx', `'use client';\n// Never use SUPABASE_SERVICE_ROLE_KEY here\nexport const x = 1;\n`);
    expect(findings()).toHaveLength(0);
  });
  it('skips test/fixture files', () => {
    writeFixture('components/A.test.tsx', `'use client';\nexport const k = process.env.SUPABASE_SERVICE_ROLE_KEY;\n`);
    writeFixture('fixtures/b.tsx', `'use client';\nexport const k = process.env.SUPABASE_SERVICE_ROLE_KEY;\n`);
    expect(findings()).toHaveLength(0);
  });
  it('use client not first = server; leading comment ok', () => {
    writeFixture('lib/not-client.tsx', `import x from 'y';\n'use client';\nexport const k = process.env.SUPABASE_SERVICE_ROLE_KEY;\n`);
    writeFixture('components/Lead.tsx', `// comment\n'use client';\nexport const k = process.env.SUPABASE_SERVICE_ROLE_KEY;\n`);
    const f = findings();
    expect(f).toHaveLength(1);
    expect(f[0].file).toContain('Lead');
  });
});
