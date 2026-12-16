import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { scanPath } from '../src/engine.js';
import { sa001MissingMaxTokens } from '../src/rules/sa001-missing-max-tokens.js';

describe('SA001: Missing max_tokens in LLM calls', () => {
  let tempDir: string;
  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stackaudit-sa001-'));
  });
  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });
  function writeFixture(relPath: string, content: string): string {
    const fullPath = path.join(tempDir, relPath);
    fs.mkdirSync(path.dirname(fullPath), { recursive: true });
    fs.writeFileSync(fullPath, content, 'utf-8');
    return fullPath;
  }
  it('reports findings when OpenAI or Anthropic create calls omit token limits', () => {
    writeFixture(
      'app/api/chat/route.ts',
      `
      import OpenAI from 'openai';
      import Anthropic from '@anthropic-ai/sdk';
      const openai = new OpenAI();
      const anthropic = new Anthropic();
      export async function POST(req: Request) {
        const res1 = await openai.chat.completions.create({
          model: 'gpt-4o',
          messages: [{ role: 'user', content: 'Hello' }],
        });
        const res2 = await anthropic.messages.create({
          model: 'claude-3-5-sonnet-latest',
          messages: [{ role: 'user', content: 'Hello' }],
        });
        return Response.json({ res1, res2 });
      }
      `
    );
    const result = scanPath(tempDir, [sa001MissingMaxTokens]);
    expect(result.errors).toHaveLength(0);
    expect(result.scannedFiles).toBe(1);
    expect(result.findings).toHaveLength(2);
    expect(result.findings[0]).toMatchObject({
      ruleId: 'SA001',
      severity: 'High',
      file: path.join('app', 'api', 'chat', 'route.ts'),
    });
    expect(result.findings[1]).toMatchObject({
      ruleId: 'SA001',
      severity: 'High',
      file: path.join('app', 'api', 'chat', 'route.ts'),
    });
  });
  it('does not report when max_tokens, max_completion_tokens, or maxOutputTokens is set', () => {
    writeFixture(
      'app/api/bounded/route.ts',
      `
      import OpenAI from 'openai';
      import Anthropic from '@anthropic-ai/sdk';
      const openai = new OpenAI();
      const anthropic = new Anthropic();
      export async function run() {
        await openai.chat.completions.create({
          model: 'gpt-4o',
          messages: [{ role: 'user', content: 'Hi' }],
          max_tokens: 512,
        });
        await openai.chat.completions.create({
          model: 'o1',
          messages: [{ role: 'user', content: 'Hi' }],
          max_completion_tokens: 1024,
        });
        await anthropic.messages.create({
          model: 'claude-3-5-sonnet-latest',
          messages: [{ role: 'user', content: 'Hi' }],
          maxOutputTokens: 2048,
        });
      }
      `
    );
    const result = scanPath(tempDir, [sa001MissingMaxTokens]);
    expect(result.errors).toHaveLength(0);
    expect(result.findings).toHaveLength(0);
  });
  it('does not report on non-LLM create calls or files without LLM usage', () => {
    writeFixture(
      'lib/db.ts',
      `
      import { createClient } from '@supabase/supabase-js';
      const supabase = createClient('https://example.supabase.co', 'anon-key');
      export async function createRecord(payload: Record<string, unknown>) {
        const stripeLike = { customers: { create: async (x: unknown) => x } };
        await stripeLike.customers.create({ email: 'test@example.com' });
        return supabase.from('items').insert(payload);
      }
      `
    );
    const result = scanPath(tempDir, [sa001MissingMaxTokens]);
    expect(result.errors).toHaveLength(0);
    expect(result.scannedFiles).toBe(1);
    expect(result.findings).toHaveLength(0);
  });
});
