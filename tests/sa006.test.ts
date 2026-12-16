import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { scanPath } from '../src/engine.js';
import { sa006UnauthenticatedLlmEndpoint } from '../src/rules/sa006-unauthenticated-llm-endpoint.js';

describe('SA006: Unauthenticated LLM endpoint', () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stack-audit-sa006-'));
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

  it('flags a POST route calling openai.chat.completions.create with no auth', () => {
    writeFixture(
      'app/api/chat/route.ts',
      `
      import OpenAI from 'openai';

      const openai = new OpenAI();

      export async function POST(req: Request) {
        const body = await req.json();
        const completion = await openai.chat.completions.create({
          model: 'gpt-4o',
          messages: body.messages,
        });
        return Response.json(completion);
      }
      `,
    );

    const result = scanPath(tempDir, [sa006UnauthenticatedLlmEndpoint]);
    expect(result.errors).toHaveLength(0);
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]).toMatchObject({
      ruleId: 'SA006',
      severity: 'High',
      category: 'Abuse Prevention',
      file: path.join('app', 'api', 'chat', 'route.ts'),
      line: 8,
    });
  });

  it('does not flag a POST route with const session = await auth() before create', () => {
    writeFixture(
      'app/api/chat/route.ts',
      `
      import OpenAI from 'openai';
      import { auth } from '@/auth';

      const openai = new OpenAI();

      export async function POST(req: Request) {
        const session = await auth();
        if (!session) {
          return new Response('Unauthorized', { status: 401 });
        }
        const completion = await openai.chat.completions.create({
          model: 'gpt-4o',
          messages: [{ role: 'user', content: 'Hello' }],
        });
        return Response.json(completion);
      }
      `,
    );

    const result = scanPath(tempDir, [sa006UnauthenticatedLlmEndpoint]);
    expect(result.errors).toHaveLength(0);
    expect(result.findings).toHaveLength(0);
  });

  it('does not flag a POST route checking supabase.auth.getUser()', () => {
    writeFixture(
      'app/api/chat/route.ts',
      `
      import OpenAI from 'openai';
      import { createClient } from '@/utils/supabase/server';

      const openai = new OpenAI();

      export async function POST(req: Request) {
        const supabase = createClient();
        const { data: { user } } = await supabase.auth.getUser();
        if (!user) {
          return new Response('Unauthorized', { status: 401 });
        }
        const completion = await openai.chat.completions.create({
          model: 'gpt-4o',
          messages: [{ role: 'user', content: 'Hello' }],
        });
        return Response.json(completion);
      }
      `,
    );

    const result = scanPath(tempDir, [sa006UnauthenticatedLlmEndpoint]);
    expect(result.errors).toHaveLength(0);
    expect(result.findings).toHaveLength(0);
  });

  it('does not flag a POST route calling getServerSession()', () => {
    writeFixture(
      'app/api/chat/route.ts',
      `
      import OpenAI from 'openai';
      import { getServerSession } from 'next-auth';

      const openai = new OpenAI();

      export async function POST(req: Request) {
        const session = await getServerSession();
        if (!session) {
          return new Response('Unauthorized', { status: 401 });
        }
        const completion = await openai.chat.completions.create({
          model: 'gpt-4o',
          messages: [{ role: 'user', content: 'Hello' }],
        });
        return Response.json(completion);
      }
      `,
    );

    const result = scanPath(tempDir, [sa006UnauthenticatedLlmEndpoint]);
    expect(result.errors).toHaveLength(0);
    expect(result.findings).toHaveLength(0);
  });

  it('does not flag a POST route calling a requireUser() helper', () => {
    writeFixture(
      'app/api/chat/route.ts',
      `
      import OpenAI from 'openai';
      import { requireUser } from '@/lib/session';

      const openai = new OpenAI();

      export async function POST(req: Request) {
        await requireUser(req);
        const completion = await openai.chat.completions.create({
          model: 'gpt-4o',
          messages: [{ role: 'user', content: 'Hello' }],
        });
        return Response.json(completion);
      }
      `,
    );

    const result = scanPath(tempDir, [sa006UnauthenticatedLlmEndpoint]);
    expect(result.errors).toHaveLength(0);
    expect(result.findings).toHaveLength(0);
  });

  it('does not flag a non-route helper file like lib/ai.ts with create and no auth', () => {
    writeFixture(
      'lib/ai.ts',
      `
      import OpenAI from 'openai';

      const openai = new OpenAI();

      export async function generateSummary(text: string) {
        return openai.chat.completions.create({
          model: 'gpt-4o',
          messages: [{ role: 'user', content: text }],
        });
      }
      `,
    );

    const result = scanPath(tempDir, [sa006UnauthenticatedLlmEndpoint]);
    expect(result.errors).toHaveLength(0);
    expect(result.findings).toHaveLength(0);
  });

  it('does not flag a POST route with no LLM call', () => {
    writeFixture(
      'app/api/health/route.ts',
      `
      export async function POST() {
        return Response.json({ ok: true });
      }
      `,
    );

    const result = scanPath(tempDir, [sa006UnauthenticatedLlmEndpoint]);
    expect(result.errors).toHaveLength(0);
    expect(result.findings).toHaveLength(0);
  });

  it('flags a GET route calling anthropic.messages.create with no auth', () => {
    writeFixture(
      'app/api/stream/route.ts',
      `
      import Anthropic from '@anthropic-ai/sdk';

      const anthropic = new Anthropic();

      export async function GET() {
        const msg = await anthropic.messages.create({
          model: 'claude-3-5-sonnet-latest',
          max_tokens: 1024,
          messages: [{ role: 'user', content: 'Hi' }],
        });
        return Response.json(msg);
      }
      `,
    );

    const result = scanPath(tempDir, [sa006UnauthenticatedLlmEndpoint]);
    expect(result.errors).toHaveLength(0);
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]).toMatchObject({
      ruleId: 'SA006',
      severity: 'High',
      category: 'Abuse Prevention',
      file: path.join('app', 'api', 'stream', 'route.ts'),
      line: 7,
    });
  });

  it('does not flag a route file with create when there is no exported HTTP handler', () => {
    writeFixture(
      'app/api/internal/route.ts',
      `
      import OpenAI from 'openai';

      const openai = new OpenAI();

      async function helper() {
        return openai.chat.completions.create({
          model: 'gpt-4o',
          messages: [{ role: 'user', content: 'Hi' }],
        });
      }
      `,
    );

    const result = scanPath(tempDir, [sa006UnauthenticatedLlmEndpoint]);
    expect(result.errors).toHaveLength(0);
    expect(result.findings).toHaveLength(0);
  });
});
