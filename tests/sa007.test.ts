import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { scanPath } from '../src/engine.js';
import { sa007MissingRateLimit } from '../src/rules/sa007-missing-rate-limit.js';

describe('SA007: Missing rate limit on mutating API routes', () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stack-audit-sa007-'));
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

  it('flags a POST route handler with no rate limiter', () => {
    writeFixture(
      'app/api/chat/route.ts',
      `
      export async function POST(req: Request) {
        const body = await req.json();
        return Response.json({ received: body });
      }
      `,
    );

    const result = scanPath(tempDir, [sa007MissingRateLimit]);
    expect(result.errors).toHaveLength(0);
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]).toMatchObject({
      ruleId: 'SA007',
      severity: 'High',
      category: 'Abuse Prevention',
      file: path.join('app', 'api', 'chat', 'route.ts'),
      line: 2,
    });
  });

  it('does not flag a POST route using @upstash/ratelimit and ratelimit.limit(id)', () => {
    writeFixture(
      'app/api/chat/route.ts',
      `
      import { Ratelimit } from '@upstash/ratelimit';
      import { Redis } from '@upstash/redis';

      const ratelimit = new Ratelimit({
        redis: Redis.fromEnv(),
        limiter: Ratelimit.slidingWindow(10, '10 s'),
      });

      export async function POST(req: Request) {
        const ip = req.headers.get('x-forwarded-for') ?? '127.0.0.1';
        const { success } = await ratelimit.limit(ip);
        if (!success) {
          return new Response('Rate limited', { status: 429 });
        }
        return Response.json({ ok: true });
      }
      `,
    );

    const result = scanPath(tempDir, [sa007MissingRateLimit]);
    expect(result.errors).toHaveLength(0);
    expect(result.findings).toHaveLength(0);
  });

  it('does not flag a POST route calling a checkRateLimit(req) helper', () => {
    writeFixture(
      'app/api/chat/route.ts',
      `
      import { checkRateLimit } from '@/lib/limits';

      export async function POST(req: Request) {
        await checkRateLimit(req);
        return Response.json({ ok: true });
      }
      `,
    );

    const result = scanPath(tempDir, [sa007MissingRateLimit]);
    expect(result.errors).toHaveLength(0);
    expect(result.findings).toHaveLength(0);
  });

  it('does not flag a GET-only route', () => {
    writeFixture(
      'app/api/items/route.ts',
      `
      export async function GET() {
        return Response.json({ items: [] });
      }
      `,
    );

    const result = scanPath(tempDir, [sa007MissingRateLimit]);
    expect(result.errors).toHaveLength(0);
    expect(result.findings).toHaveLength(0);
  });

  it('does not flag a POST webhook route without rate limiting', () => {
    writeFixture(
      'app/api/webhooks/stripe/route.ts',
      `
      export async function POST(req: Request) {
        const payload = await req.text();
        return Response.json({ received: payload.length });
      }
      `,
    );

    const result = scanPath(tempDir, [sa007MissingRateLimit]);
    expect(result.errors).toHaveLength(0);
    expect(result.findings).toHaveLength(0);
  });

  it('does not flag a POST handler returning status 429 in a branch', () => {
    writeFixture(
      'app/api/generate/route.ts',
      `
      export async function POST(req: Request) {
        const allowed = await checkQuota(req);
        if (!allowed) {
          return new Response('Quota exceeded', { status: 429 });
        }
        return Response.json({ ok: true });
      }

      async function checkQuota(_req: Request) {
        return true;
      }
      `,
    );

    const result = scanPath(tempDir, [sa007MissingRateLimit]);
    expect(result.errors).toHaveLength(0);
    expect(result.findings).toHaveLength(0);
  });

  it('flags a DELETE route with no rate limiter', () => {
    writeFixture(
      'app/api/account/route.ts',
      `
      export async function DELETE(req: Request) {
        const { userId } = await req.json();
        return Response.json({ deleted: userId });
      }
      `,
    );

    const result = scanPath(tempDir, [sa007MissingRateLimit]);
    expect(result.errors).toHaveLength(0);
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]).toMatchObject({
      ruleId: 'SA007',
      severity: 'High',
      category: 'Abuse Prevention',
      file: path.join('app', 'api', 'account', 'route.ts'),
      line: 2,
    });
  });

  it('does not flag a non-route helper file like lib/handler.ts exporting POST', () => {
    writeFixture(
      'lib/handler.ts',
      `
      export async function POST(req: Request) {
        return Response.json({ url: req.url });
      }
      `,
    );

    const result = scanPath(tempDir, [sa007MissingRateLimit]);
    expect(result.errors).toHaveLength(0);
    expect(result.findings).toHaveLength(0);
  });

  it('does not flag a POST route calling a throttleByUser(req) helper', () => {
    writeFixture(
      'app/api/messages/route.ts',
      `
      import { throttleByUser } from '@/lib/throttle';

      export async function POST(req: Request) {
        await throttleByUser(req);
        return Response.json({ sent: true });
      }
      `,
    );

    const result = scanPath(tempDir, [sa007MissingRateLimit]);
    expect(result.errors).toHaveLength(0);
    expect(result.findings).toHaveLength(0);
  });
});
