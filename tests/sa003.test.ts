import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { scanPath } from '../src/engine.js';
import { sa003UncachedSystemPrompt } from '../src/rules/sa003-uncached-system-prompt.js';

describe('SA003: Uncached Static System Prompt', () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stack-audit-sa003-'));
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

  it('flags Anthropic messages.create with a 2100-char system string and no cache_control', () => {
    const longPrompt = 'a'.repeat(2100);
    writeFixture(
      'anthropic-uncached.ts',
      `
      import Anthropic from '@anthropic-ai/sdk';
      const client = new Anthropic();

      async function run() {
        await client.messages.create({
          model: 'claude-sonnet-4-20250514',
          max_tokens: 1024,
          system: '${longPrompt}',
          messages: [{ role: 'user', content: 'Hello' }],
        });
      }
      `,
    );

    const result = scanPath(tempDir, [sa003UncachedSystemPrompt]);
    expect(result.errors).toHaveLength(0);
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]).toMatchObject({
      ruleId: 'SA003',
      severity: 'Medium',
      category: 'LLM Cost Amplification',
      file: 'anthropic-uncached.ts',
    });
    expect(result.findings[0]?.message).toContain('2100');
  });

  it('does not flag Anthropic system as array of text blocks when cache_control is present', () => {
    const longPrompt = 'a'.repeat(2100);
    writeFixture(
      'anthropic-cached.ts',
      `
      import Anthropic from '@anthropic-ai/sdk';
      const client = new Anthropic();

      async function run() {
        await client.messages.create({
          model: 'claude-sonnet-4-20250514',
          max_tokens: 1024,
          system: [
            {
              type: 'text',
              text: '${longPrompt}',
              cache_control: { type: 'ephemeral' },
            },
          ],
          messages: [{ role: 'user', content: 'Hello' }],
        });
      }
      `,
    );

    const result = scanPath(tempDir, [sa003UncachedSystemPrompt]);
    expect(result.errors).toHaveLength(0);
    expect(result.findings).toHaveLength(0);
  });

  it('flags OpenAI chat.completions.create with a 2100-char system message and no caching keys', () => {
    const longPrompt = 'a'.repeat(2100);
    writeFixture(
      'openai-uncached.ts',
      `
      import OpenAI from 'openai';
      const openai = new OpenAI();

      async function run() {
        await openai.chat.completions.create({
          model: 'gpt-4o',
          messages: [
            { role: 'system', content: '${longPrompt}' },
            { role: 'user', content: 'Hello' },
          ],
        });
      }
      `,
    );

    const result = scanPath(tempDir, [sa003UncachedSystemPrompt]);
    expect(result.errors).toHaveLength(0);
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]).toMatchObject({
      ruleId: 'SA003',
      severity: 'Medium',
      file: 'openai-uncached.ts',
    });
  });

  it('does not flag OpenAI chat.completions.create when prompt_cache_key is provided', () => {
    const longPrompt = 'a'.repeat(2100);
    writeFixture(
      'openai-cached.ts',
      `
      import OpenAI from 'openai';
      const openai = new OpenAI();

      async function run() {
        await openai.chat.completions.create({
          model: 'gpt-4o',
          prompt_cache_key: 'my-app-v1',
          messages: [
            { role: 'system', content: '${longPrompt}' },
            { role: 'user', content: 'Hello' },
          ],
        });
      }
      `,
    );

    const result = scanPath(tempDir, [sa003UncachedSystemPrompt]);
    expect(result.errors).toHaveLength(0);
    expect(result.findings).toHaveLength(0);
  });

  it('does not flag a short system prompt (<= 2000 chars)', () => {
    const shortPrompt = 'a'.repeat(1500);
    writeFixture(
      'short-prompt.ts',
      `
      import Anthropic from '@anthropic-ai/sdk';
      const client = new Anthropic();

      async function run() {
        await client.messages.create({
          model: 'claude-sonnet-4-20250514',
          max_tokens: 1024,
          system: '${shortPrompt}',
          messages: [{ role: 'user', content: 'Hello' }],
        });
      }
      `,
    );

    const result = scanPath(tempDir, [sa003UncachedSystemPrompt]);
    expect(result.errors).toHaveLength(0);
    expect(result.findings).toHaveLength(0);
  });

  it('flags when system references a same-file const holding a 2100-char template literal', () => {
    const longPrompt = 'a'.repeat(2100);
    writeFixture(
      'const-ref.ts',
      `
      import Anthropic from '@anthropic-ai/sdk';
      const client = new Anthropic();
      const SYSTEM_PROMPT = \`${longPrompt}\`;

      async function run() {
        await client.messages.create({
          model: 'claude-sonnet-4-20250514',
          max_tokens: 1024,
          system: SYSTEM_PROMPT,
          messages: [{ role: 'user', content: 'Hello' }],
        });
      }
      `,
    );

    const result = scanPath(tempDir, [sa003UncachedSystemPrompt]);
    expect(result.errors).toHaveLength(0);
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]?.ruleId).toBe('SA003');
  });

  it('does not flag dynamic template literals with substitutions or unknown imported identifiers', () => {
    const longPrompt = 'a'.repeat(2100);
    writeFixture(
      'dynamic-and-imported.ts',
      `
      import Anthropic from '@anthropic-ai/sdk';
      import { importedPrompt } from './prompts.js';

      const client = new Anthropic();

      async function run(userId: string) {
        await client.messages.create({
          model: 'claude-sonnet-4-20250514',
          max_tokens: 1024,
          system: \`${longPrompt} User: \${userId}\`,
          messages: [{ role: 'user', content: 'Hello' }],
        });

        await client.messages.create({
          model: 'claude-sonnet-4-20250514',
          max_tokens: 1024,
          system: importedPrompt,
          messages: [{ role: 'user', content: 'Hello' }],
        });
      }
      `,
    );

    const result = scanPath(tempDir, [sa003UncachedSystemPrompt]);
    expect(result.errors).toHaveLength(0);
    expect(result.findings).toHaveLength(0);
  });
});
