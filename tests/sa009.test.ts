import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { scanPath } from '../src/engine.js';
import { sa009StripeWebhookSignature } from '../src/rules/sa009-stripe-webhook-signature.js';

describe('SA009: Stripe webhook signature verification', () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stack-audit-sa009-'));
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

  it('flags POST webhook route with Stripe import and req.json() event without constructEvent', () => {
    writeFixture(
      'app/api/webhooks/stripe/route.ts',
      `
      import Stripe from 'stripe';

      export async function POST(req: Request) {
        const event = await req.json();
        switch (event.type) {
          case 'checkout.session.completed':
            break;
        }
        return Response.json({ received: true });
      }
      `,
    );

    const result = scanPath(tempDir, [sa009StripeWebhookSignature]);
    expect(result.errors).toHaveLength(0);
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]).toMatchObject({
      ruleId: 'SA009',
      severity: 'High',
      category: 'Abuse Prevention',
      file: path.join('app', 'api', 'webhooks', 'stripe', 'route.ts'),
      line: 4,
    });
  });

  it('does not flag POST webhook route using stripe.webhooks.constructEvent', () => {
    writeFixture(
      'app/api/webhooks/stripe/route.ts',
      `
      import Stripe from 'stripe';

      const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!);

      export async function POST(req: Request) {
        const body = await req.text();
        const sig = req.headers.get('stripe-signature')!;
        const secret = process.env.STRIPE_WEBHOOK_SECRET!;
        const event = stripe.webhooks.constructEvent(body, sig, secret);
        switch (event.type) {
          case 'checkout.session.completed':
            break;
        }
        return Response.json({ received: true });
      }
      `,
    );

    const result = scanPath(tempDir, [sa009StripeWebhookSignature]);
    expect(result.errors).toHaveLength(0);
    expect(result.findings).toHaveLength(0);
  });

  it('does not flag non-webhook Stripe checkout route', () => {
    writeFixture(
      'app/api/stripe/checkout/route.ts',
      `
      import Stripe from 'stripe';

      const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!);

      export async function POST(req: Request) {
        const { priceId } = await req.json();
        const session = await stripe.checkout.sessions.create({
          mode: 'payment',
          line_items: [{ price: priceId, quantity: 1 }],
        });
        return Response.json({ url: session.url });
      }
      `,
    );

    const result = scanPath(tempDir, [sa009StripeWebhookSignature]);
    expect(result.errors).toHaveLength(0);
    expect(result.findings).toHaveLength(0);
  });

  it('does not flag non-Stripe webhook route', () => {
    writeFixture(
      'app/api/webhooks/github/route.ts',
      `
      export async function POST(req: Request) {
        const payload = await req.json();
        return Response.json({ action: payload.action });
      }
      `,
    );

    const result = scanPath(tempDir, [sa009StripeWebhookSignature]);
    expect(result.errors).toHaveLength(0);
    expect(result.findings).toHaveLength(0);
  });

  it('does not flag POST Stripe webhook route using constructEventAsync', () => {
    writeFixture(
      'app/api/webhooks/stripe/route.ts',
      `
      import Stripe from 'stripe';

      const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!);

      export async function POST(req: Request) {
        const body = await req.text();
        const sig = req.headers.get('stripe-signature')!;
        const event = await stripe.webhooks.constructEventAsync(
          body,
          sig,
          process.env.STRIPE_WEBHOOK_SECRET!,
        );
        return Response.json({ type: event.type });
      }
      `,
    );

    const result = scanPath(tempDir, [sa009StripeWebhookSignature]);
    expect(result.errors).toHaveLength(0);
    expect(result.findings).toHaveLength(0);
  });

  it('flags POST webhook reading stripe-signature header without constructEvent and parsing req.json()', () => {
    writeFixture(
      'app/api/webhooks/payments/route.ts',
      `
      export async function POST(req: Request) {
        const signature = req.headers.get('stripe-signature');
        const event = await req.json();
        return Response.json({ signature, type: event.type });
      }
      `,
    );

    const result = scanPath(tempDir, [sa009StripeWebhookSignature]);
    expect(result.errors).toHaveLength(0);
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]).toMatchObject({
      ruleId: 'SA009',
      severity: 'High',
      category: 'Abuse Prevention',
      file: path.join('app', 'api', 'webhooks', 'payments', 'route.ts'),
      line: 2,
    });
  });

  it('does not flag helper file outside app/api route files', () => {
    writeFixture(
      'lib/stripe-webhook.ts',
      `
      import Stripe from 'stripe';

      export async function handleStripeWebhook(req: Request) {
        const event = await req.json();
        return event.type;
      }
      `,
    );

    const result = scanPath(tempDir, [sa009StripeWebhookSignature]);
    expect(result.errors).toHaveLength(0);
    expect(result.findings).toHaveLength(0);
  });

  it('does not flag GET-only webhook Stripe route', () => {
    writeFixture(
      'app/api/webhooks/stripe/route.ts',
      `
      import Stripe from 'stripe';

      export async function GET() {
        return Response.json({ status: 'ok', provider: Stripe.name });
      }
      `,
    );

    const result = scanPath(tempDir, [sa009StripeWebhookSignature]);
    expect(result.errors).toHaveLength(0);
    expect(result.findings).toHaveLength(0);
  });
});
