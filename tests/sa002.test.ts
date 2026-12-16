import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { scanPath } from '../src/engine.js';
import { sa002MissingTimeout } from '../src/rules/sa002-missing-timeout.js';

describe('SA002: missing explicit timeout', () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stack-audit-sa002-'));
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  function writeFixture(relPath: string, content: string): void {
    const fullPath = path.join(tempDir, relPath);
    fs.mkdirSync(path.dirname(fullPath), { recursive: true });
    fs.writeFileSync(fullPath, content, 'utf8');
  }

  it('flags OpenAI and Anthropic create calls with no timeout anywhere', () => {
    writeFixture(
      'llm.ts',
      `
      import OpenAI from 'openai';
      import Anthropic from '@anthropic-ai/sdk';

      const openai = new OpenAI({ apiKey: 'test' });
      const anthropic = new Anthropic({ apiKey: 'test' });

      export async function run() {
        await openai.chat.completions.create({
          model: 'gpt-4o',
          messages: [{ role: 'user', content: 'hi' }],
        });

        await anthropic.messages.create({
          model: 'claude-3-5-sonnet-latest',
          max_tokens: 1024,
          messages: [{ role: 'user', content: 'hi' }],
        });
      }
      `,
    );

    const result = scanPath(tempDir, [sa002MissingTimeout]);
    expect(result.errors).toHaveLength(0);
    expect(result.findings).toHaveLength(2);
    for (const finding of result.findings) {
      expect(finding.ruleId).toBe('SA002');
      expect(finding.severity).toBe('Medium');
    }
  });

  it('does not flag when clients are constructed with { timeout: 30000 } in the same file', () => {
    writeFixture(
      'configured-clients.ts',
      `
      import OpenAI from 'openai';
      import Anthropic from '@anthropic-ai/sdk';

      const openai = new OpenAI({ apiKey: 'test', timeout: 30000 });
      const anthropic = new Anthropic({ apiKey: 'test', timeout: 30000 });

      export async function run() {
        await openai.chat.completions.create({
          model: 'gpt-4o',
          messages: [{ role: 'user', content: 'hi' }],
        });

        await anthropic.messages.create({
          model: 'claude-3-5-sonnet-latest',
          max_tokens: 1024,
          messages: [{ role: 'user', content: 'hi' }],
        });
      }
      `,
    );

    const result = scanPath(tempDir, [sa002MissingTimeout]);
    expect(result.errors).toHaveLength(0);
    expect(result.findings).toHaveLength(0);
  });

  it('does not flag per-request options { timeout: 30000 } and { signal: AbortSignal.timeout(10000) }', () => {
    writeFixture(
      'per-request.ts',
      `
      import OpenAI from 'openai';
      import Anthropic from '@anthropic-ai/sdk';

      const openai = new OpenAI();
      const anthropic = new Anthropic();

      export async function run() {
        await openai.chat.completions.create(
          { model: 'gpt-4o', messages: [{ role: 'user', content: 'hi' }] },
          { timeout: 30000 },
        );

        await anthropic.messages.create(
          { model: 'claude-3-5-sonnet-latest', max_tokens: 512, messages: [{ role: 'user', content: 'hi' }] },
          { signal: AbortSignal.timeout(10000) },
        );
      }
      `,
    );

    const result = scanPath(tempDir, [sa002MissingTimeout]);
    expect(result.errors).toHaveLength(0);
    expect(result.findings).toHaveLength(0);
  });

  it('flags external fetch without signal, skips fetch with signal and relative fetch', () => {
    writeFixture(
      'http-calls.ts',
      `
      export async function calls() {
        await fetch('https://api.example.com/v1/data');
        await fetch('https://api.example.com/v1/data', { signal: AbortSignal.timeout(10000) });
        await fetch('/api/local-endpoint');
      }
      `,
    );

    const result = scanPath(tempDir, [sa002MissingTimeout]);
    expect(result.errors).toHaveLength(0);
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]?.ruleId).toBe('SA002');
    expect(result.findings[0]?.severity).toBe('Medium');
    expect(result.findings[0]?.line).toBe(3);
  });

  it('does not flag when per-request options are passed as a variable', () => {
    writeFixture(
      'dynamic-options.ts',
      `
      import OpenAI from 'openai';

      const openai = new OpenAI();

      export async function run(reqOpts: { timeout?: number }, fetchOpts: RequestInit) {
        await openai.chat.completions.create(
          { model: 'gpt-4o', messages: [{ role: 'user', content: 'hi' }] },
          reqOpts,
        );

        await fetch('https://api.example.com/v1/data', fetchOpts);
      }
      `,
    );

    const result = scanPath(tempDir, [sa002MissingTimeout]);
    expect(result.errors).toHaveLength(0);
    expect(result.findings).toHaveLength(0);
  });
});
