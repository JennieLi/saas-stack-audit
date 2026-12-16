import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { scanPath } from '../src/engine.js';
import { sa011UnboundedSelect } from '../src/rules/sa011-unbounded-select.js';

describe('SA011: Unbounded Supabase select', () => {
  let tempDir: string;
  beforeEach(() => { tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stack-audit-sa011-')); });
  afterEach(() => { fs.rmSync(tempDir, { recursive: true, force: true }); });
  function writeFixture(relPath: string, content: string): void {
    const fullPath = path.join(tempDir, relPath);
    fs.mkdirSync(path.dirname(fullPath), { recursive: true });
    fs.writeFileSync(fullPath, content, 'utf8');
  }
  function findings() {
    const result = scanPath(tempDir, [sa011UnboundedSelect]);
    expect(result.errors).toHaveLength(0);
    return result.findings.filter((f) => f.ruleId === 'SA011');
  }
  const wrap = (body: string) => `declare const supabase: any;\nexport async function f() { ${body} }\n`;

  it('flags plain from().select()', () => {
    writeFixture('lib/a.ts', wrap(`return supabase.from('users').select('*');`));
    const f = findings();
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ severity: 'Medium', category: 'Data & Scaling' });
  });
  it('flags eq/order without limit', () => {
    writeFixture('lib/a.ts', wrap(`return supabase.from('posts').select('id').eq('org_id', '1').order('created_at');`));
    expect(findings()).toHaveLength(1);
  });
  it('no flag with limit', () => {
    writeFixture('lib/a.ts', wrap(`return supabase.from('posts').select('*').limit(25);`));
    expect(findings()).toHaveLength(0);
  });
  it('no flag with range', () => {
    writeFixture('lib/a.ts', wrap(`return supabase.from('posts').select('*').range(0, 9);`));
    expect(findings()).toHaveLength(0);
  });
  it('no flag with single/maybeSingle', () => {
    writeFixture('lib/a.ts', wrap(`await supabase.from('users').select('*').eq('id','1').single(); return supabase.from('p').select('*').maybeSingle();`));
    expect(findings()).toHaveLength(0);
  });
  it('no flag head count', () => {
    writeFixture('lib/a.ts', wrap(`return supabase.from('users').select('*', { count: 'exact', head: true });`));
    expect(findings()).toHaveLength(0);
  });
  it('no flag insert().select()', () => {
    writeFixture('lib/a.ts', wrap(`return supabase.from('items').insert({}).select();`));
    expect(findings()).toHaveLength(0);
  });
  it('no flag rpc/csv/standalone select', () => {
    writeFixture('lib/a.ts', `declare const supabase: any; declare const b: any;\nexport async function f(){ await supabase.rpc('x'); await supabase.from('logs').select('*').csv(); await b.select('*'); }`);
    expect(findings()).toHaveLength(0);
  });
  it('two queries = two findings', () => {
    writeFixture('lib/a.ts', wrap(`await supabase.from('users').select('id'); return supabase.from('invoices').select('*').eq('status','open');`));
    expect(findings()).toHaveLength(2);
  });
});
