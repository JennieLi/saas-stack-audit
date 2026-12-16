import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { scanPath } from '../src/engine.js';
import { sa001MissingMaxTokens } from '../src/rules/sa001-missing-max-tokens.js';
import { sa002MissingTimeout } from '../src/rules/sa002-missing-timeout.js';
import { sa006UnauthenticatedLlmEndpoint } from '../src/rules/sa006-unauthenticated-llm-endpoint.js';
import { sa007MissingRateLimit } from '../src/rules/sa007-missing-rate-limit.js';

describe('coverage fixes from real-project testing', () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stack-audit-coverage-'));
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  function writeFixture(relPath: string, content: string): void {
    const fullPath = path.join(tempDir, relPath);
    fs.mkdirSync(path.dirname(fullPath), { recursive: true });
    fs.writeFileSync(fullPath, content, 'utf8');
  }

  it('SA007 flags a mutating route under a route group app/(chat)/api', () => {
    writeFixture(
      'app/(chat)/api/chat/route.ts',
      `export async function POST(req: Request) { return Response.json({}); }`,
    );
    const result = scanPath(tempDir, [sa007MissingRateLimit]);
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0].ruleId).toBe('SA007');
  });

  it('SA006 does not flag a route authenticated via getServerProfile helper', () => {
    writeFixture(
      'app/api/chat/openai/route.ts',
      `
      import OpenAI from 'openai';
      import { getServerProfile } from '@/lib/server/server-chat-helpers';
      const openai = new OpenAI();
      export async function POST(req: Request) {
        const profile = await getServerProfile();
        const res = await openai.chat.completions.create({
          model: 'gpt-4o', max_tokens: 100, messages: [],
        });
        return Response.json(res);
      }
      `,
    );
    const result = scanPath(tempDir, [sa006UnauthenticatedLlmEndpoint]);
    expect(result.findings).toHaveLength(0);
  });

  it('SA001 flags AI SDK streamText without maxOutputTokens', () => {
    writeFixture(
      'app/api/chat/route.ts',
      `
      import { streamText } from 'ai';
      export async function POST(req: Request) {
        const result = streamText({ model: 'gpt-4o', messages: [] });
        return result.toDataStreamResponse();
      }
      `,
    );
    const result = scanPath(tempDir, [sa001MissingMaxTokens]);
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0].ruleId).toBe('SA001');
  });

  it('SA001 does not flag AI SDK streamText with maxOutputTokens', () => {
    writeFixture(
      'app/api/chat/route.ts',
      `
      import { streamText } from 'ai';
      export async function POST(req: Request) {
        const result = streamText({ model: 'gpt-4o', maxOutputTokens: 500, messages: [] });
        return result.toDataStreamResponse();
      }
      `,
    );
    const result = scanPath(tempDir, [sa001MissingMaxTokens]);
    expect(result.findings).toHaveLength(0);
  });

  it('SA002 flags AI SDK generateText without abortSignal', () => {
    writeFixture(
      'lib/summarize.ts',
      `
      import { generateText } from 'ai';
      export async function summarize(text: string) {
        return generateText({ model: 'gpt-4o-mini', prompt: text, maxOutputTokens: 200 });
      }
      `,
    );
    const result = scanPath(tempDir, [sa002MissingTimeout]);
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0].ruleId).toBe('SA002');
  });

  it('SA006 flags an unauthenticated route group route using AI SDK streamText', () => {
    writeFixture(
      'app/(chat)/api/chat/route.ts',
      `
      import { streamText } from 'ai';
      export async function POST(req: Request) {
        const result = streamText({ model: 'gpt-4o', maxOutputTokens: 500, messages: [] });
        return result.toDataStreamResponse();
      }
      `,
    );
    const result = scanPath(tempDir, [sa006UnauthenticatedLlmEndpoint]);
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0].ruleId).toBe('SA006');
  });

  it('does not treat a same-named local function as AI SDK without the ai import', () => {
    writeFixture(
      'lib/local.ts',
      `
      function streamText(opts: unknown) { return opts; }
      export const x = streamText({ model: 'gpt-4o' });
      `,
    );
    const result = scanPath(tempDir, [sa001MissingMaxTokens, sa002MissingTimeout]);
    expect(result.findings).toHaveLength(0);
  });
});
