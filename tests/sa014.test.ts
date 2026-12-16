import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { scanPath } from '../src/engine.js';
import { sa014MissingMaxDuration } from '../src/rules/sa014-missing-max-duration.js';

describe('SA014: Missing maxDuration', () => {
  let tempDir: string;
  beforeEach(() => { tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stack-audit-sa014-')); });
  afterEach(() => { fs.rmSync(tempDir, { recursive: true, force: true }); });
  function writeFixture(relPath: string, content: string): void {
    const fullPath = path.join(tempDir, relPath);
    fs.mkdirSync(path.dirname(fullPath), { recursive: true });
    fs.writeFileSync(fullPath, content, 'utf8');
  }
  function findings() {
    const result = scanPath(tempDir, [sa014MissingMaxDuration]);
    expect(result.errors).toHaveLength(0);
    return result.findings.filter((f) => f.ruleId === 'SA014');
  }

  it('flags LLM route without maxDuration', () => {
    writeFixture('app/api/chat/route.ts', `declare const openai: any;\nexport async function POST() { return openai.chat.completions.create({}); }\n`);
    const f = findings();
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ severity: 'Low', line: 2 });
  });
  it('no flag with maxDuration', () => {
    writeFixture('app/api/chat/route.ts', `export const maxDuration = 60;\ndeclare const openai: any;\nexport async function POST() { return openai.chat.completions.create({}); }\n`);
    expect(findings()).toHaveLength(0);
  });
  it('flags AI SDK streamText route', () => {
    writeFixture('app/api/stream/route.ts', `import { streamText } from 'ai';\nexport const POST = async () => streamText({} as never);\n`);
    expect(findings()).toHaveLength(1);
  });
  it('flags sharp route', () => {
    writeFixture('app/api/img/route.ts', `import sharp from 'sharp';\nexport async function POST(req: Request) { return sharp(Buffer.from(await req.arrayBuffer())); }\n`);
    expect(findings()).toHaveLength(1);
  });
  it('no flag plain CRUD', () => {
    writeFixture('app/api/todos/route.ts', `declare const db: any;\nexport async function GET() { return Response.json(await db.todos.findMany()); }\n`);
    expect(findings()).toHaveLength(0);
  });
  it('no flag non-route LLM lib', () => {
    writeFixture('lib/ai.ts', `declare const anthropic: any;\nexport async function f() { return anthropic.messages.create({}); }\n`);
    expect(findings()).toHaveLength(0);
  });
  it('flags embeddings route', () => {
    writeFixture('app/api/embed/route.ts', `declare const openai: any;\nexport async function POST() { return openai.embeddings.create({}); }\n`);
    expect(findings()).toHaveLength(1);
  });
  it('flags route-group path', () => {
    writeFixture('app/(dash)/api/ai/route.ts', `import { generateText } from 'ai';\nexport async function POST() { return generateText({} as never); }\n`);
    expect(findings()).toHaveLength(1);
  });
  it('non-numeric maxDuration suppresses; test files skipped', () => {
    writeFixture('app/api/pdf/route.ts', `import pdfParse from 'pdf-parse';\nexport const maxDuration = Number(process.env.X ?? 120);\nexport async function POST() { return pdfParse(Buffer.alloc(0)); }\n`);
    writeFixture('app/api/pdf/route.test.ts', `import pdfParse from 'pdf-parse';\nexport async function POST() { return pdfParse(Buffer.alloc(0)); }\n`);
    expect(findings()).toHaveLength(0);
  });
});
