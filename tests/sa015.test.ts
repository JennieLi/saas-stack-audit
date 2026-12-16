import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { scanPath } from '../src/engine.js';
import { sa015TenantBillingBoundary } from '../src/rules/sa015-tenant-billing-boundary.js';

describe('SA015: Tenant/billing boundary triage', () => {
  let tempDir: string;
  beforeEach(() => { tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stack-audit-sa015-')); });
  afterEach(() => { fs.rmSync(tempDir, { recursive: true, force: true }); });
  function writeFixture(relPath: string, content: string): void {
    const fullPath = path.join(tempDir, relPath);
    fs.mkdirSync(path.dirname(fullPath), { recursive: true });
    fs.writeFileSync(fullPath, content, 'utf8');
  }
  function findings() {
    const result = scanPath(tempDir, [sa015TenantBillingBoundary]);
    expect(result.errors).toHaveLength(0);
    return result.findings.filter((f) => f.ruleId === 'SA015');
  }

  it('flags stripe + organization_id without policy', () => {
    writeFixture('lib/billing.ts', `import Stripe from 'stripe';\nexport const stripe = new Stripe('sk');\n`);
    writeFixture('lib/projects.ts', `export interface P { id: string; organization_id: string; }\n`);
    const f = findings();
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ severity: 'Medium', file: path.join('lib', 'projects.ts') });
    expect(f[0].message).toMatch(/manual review/i);
  });
  it('no flag stripe only', () => {
    writeFixture('lib/billing.ts', `import Stripe from 'stripe';\nexport const t = 'checkout.session.completed';\n`);
    expect(findings()).toHaveLength(0);
  });
  it('no flag tenant only', () => {
    writeFixture('lib/m.ts', `export interface M { organization_id: string; team_id: string; }\n`);
    expect(findings()).toHaveLength(0);
  });
  it('no flag with requireOrgAccess', () => {
    writeFixture('lib/billing.ts', `import Stripe from 'stripe';\nexport const stripe = new Stripe('sk');\n`);
    writeFixture('lib/w.ts', `export type W = { org_id: string };\n`);
    writeFixture('lib/auth.ts', `export async function requireOrgAccess(u: string, o: string) { return Boolean(u && o); }\n`);
    expect(findings()).toHaveLength(0);
  });
  it('no flag policy file with tenant check', () => {
    writeFixture('lib/billing.ts', `export const t = 'invoice.paid';\n`);
    writeFixture('lib/t.ts', `export interface T { tenant_id: string; }\n`);
    writeFixture('src/policies/access.ts', `export function canManage(u: string, tenantId: string) { return Boolean(u && tenantId); }\n`);
    expect(findings()).toHaveLength(0);
  });
  it('flags camelCase teamId + stripe-js', () => {
    writeFixture('src/client.ts', `import { loadStripe } from '@stripe/stripe-js';\nexport const c = loadStripe('pk');\n`);
    writeFixture('src/invites.ts', `export function invite(teamId: string) { return teamId; }\n`);
    expect(findings()).toHaveLength(1);
  });
  it('one finding, earliest tenant evidence', () => {
    writeFixture('src/z.ts', `export const stripeCustomerId = 'cus';\n`);
    writeFixture('src/b.ts', `export const a = 'organization_id';\n`);
    writeFixture('src/a.ts', `export const pad = 1;\nexport const b = 'org_id';\n`);
    const f = findings();
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ file: path.join('src', 'a.ts'), line: 2 });
  });
  it('ignores test/fixture evidence', () => {
    writeFixture('tests/billing.test.ts', `import Stripe from 'stripe';\nexport const stripe = new Stripe('sk');\n`);
    writeFixture('fixtures/seed.ts', `export const row = { organization_id: 'o' };\n`);
    expect(findings()).toHaveLength(0);
  });
});
