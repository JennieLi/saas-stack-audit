import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { scanPath } from '../src/engine.js';
import { sa010PaymentIdempotency } from '../src/rules/sa010-payment-idempotency.js';

describe('SA010: Stripe payment webhook missing idempotency', () => {
  let tempDir: string;
  beforeEach(() => { tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stack-audit-sa010-')); });
  afterEach(() => { fs.rmSync(tempDir, { recursive: true, force: true }); });
  function writeFixture(relPath: string, content: string): void {
    const fullPath = path.join(tempDir, relPath);
    fs.mkdirSync(path.dirname(fullPath), { recursive: true });
    fs.writeFileSync(fullPath, content, 'utf8');
  }
  function findings() {
    const result = scanPath(tempDir, [sa010PaymentIdempotency]);
    expect(result.errors).toHaveLength(0);
    return result.findings.filter((f) => f.ruleId === 'SA010');
  }

  it('flags checkout.session.completed without dedup', () => {
    writeFixture('app/api/webhooks/stripe/route.ts', `
      export async function POST(req: Request) {
        const event = await req.json();
        if (event.type === 'checkout.session.completed') { await grant(event.data.object); }
        return Response.json({ received: true });
      }
      async function grant(_o: unknown) {}
    `);
    const f = findings();
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ severity: 'Medium', category: 'Abuse Prevention' });
  });

  it('flags invoice.paid switch without dedup', () => {
    writeFixture('app/api/webhooks/billing/route.ts', `
      export const POST = async (req: Request) => {
        const evt = await req.json();
        switch (evt.type) { case 'invoice.paid': await add(evt.data.object); break; }
        return new Response('ok');
      };
      async function add(_o: unknown) {}
    `);
    expect(findings()).toHaveLength(1);
  });

  it('no flag with processed_events lookup', () => {
    writeFixture('app/api/webhooks/stripe/route.ts', `
      declare const supabase: any;
      export async function POST(req: Request) {
        const event = await req.json();
        if (event.type === 'checkout.session.completed') {
          const { data } = await supabase.from('processed_events').select('id').eq('id', event.id).single();
          if (data) return Response.json({ duplicate: true });
          await grant(event.data.object);
        }
        return Response.json({ received: true });
      }
      async function grant(_o: unknown) {}
    `);
    expect(findings()).toHaveLength(0);
  });

  it('no flag with idempotency helper', () => {
    writeFixture('app/api/webhooks/stripe/route.ts', `
      import { ensureIdempotentEvent } from '@/lib/webhooks';
      export async function POST(req: Request) {
        const event = await req.json();
        if (event.type === 'invoice.paid') {
          if (!(await ensureIdempotentEvent(event))) return Response.json({ ok: true });
          await fulfill(event.data.object);
        }
        return Response.json({ received: true });
      }
      async function fulfill(_o: unknown) {}
    `);
    expect(findings()).toHaveLength(0);
  });

  it('no flag when event.id stored via supabase insert', () => {
    writeFixture('app/api/webhooks/stripe/route.ts', `
      declare const supabase: any;
      export async function POST(req: Request) {
        const event = await req.json();
        if (event.type === 'checkout.session.completed') {
          const { error } = await supabase.from('billing_audit').insert({ id: event.id });
          if (error) return Response.json({ duplicate: true });
          await grant(event.data.object);
        }
        return Response.json({ received: true });
      }
      async function grant(_o: unknown) {}
    `);
    expect(findings()).toHaveLength(0);
  });

  it('no flag for subscription.deleted only', () => {
    writeFixture('app/api/webhooks/stripe/route.ts', `
      export async function POST(req: Request) {
        const event = await req.json();
        if (event.type === 'customer.subscription.deleted') { await revoke(event.data.object); }
        return Response.json({ received: true });
      }
      async function revoke(_o: unknown) {}
    `);
    expect(findings()).toHaveLength(0);
  });

  it('no flag non-webhook route', () => {
    writeFixture('app/api/billing/status/route.ts', `
      export async function POST(req: Request) {
        const body = await req.json();
        return Response.json({ active: body.lastEvent === 'checkout.session.completed' });
      }
    `);
    expect(findings()).toHaveLength(0);
  });

  it('route-group webhook: flags without dedup, clean with dedup set', () => {
    writeFixture('app/(marketing)/api/webhooks/stripe/route.ts', `
      export async function POST(req: Request) {
        const event = await req.json();
        if (event.type === 'checkout.session.completed') { await grant(event.data.object); }
        return Response.json({ ok: true });
      }
      async function grant(_o: unknown) {}
    `);
    writeFixture('app/(billing)/api/webhooks/stripe/route.ts', `
      const processedEvents = new Set<string>();
      export async function POST(req: Request) {
        const event = await req.json();
        if (event.type === 'checkout.session.completed') {
          if (processedEvents.has(event.id)) return Response.json({ ok: true });
          processedEvents.add(event.id);
          await grant(event.data.object);
        }
        return Response.json({ ok: true });
      }
      async function grant(_o: unknown) {}
    `);
    const f = findings();
    expect(f).toHaveLength(1);
    expect(f[0].file).toContain('(marketing)');
  });
});
