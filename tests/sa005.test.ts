import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { scanPath } from '../src/engine.js';
import { sa005NPlusOneQuery } from '../src/rules/sa005-n-plus-one-query.js';

describe('SA005: N+1 query pattern in loops', () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stack-audit-sa005-'));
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

  it('flags await supabase chained query inside a for loop with exactly 1 finding', () => {
    writeFixture(
      'supabase-for.ts',
      `
      declare const supabase: any;
      export async function loadItems(ids: string[]) {
        const results = [];
        for (let i = 0; i < ids.length; i++) {
          const { data } = await supabase.from('items').select('*').eq('id', ids[i]);
          results.push(data);
        }
        return results;
      }
      `,
    );

    const result = scanPath(tempDir, [sa005NPlusOneQuery]);
    expect(result.errors).toHaveLength(0);
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]).toMatchObject({
      ruleId: 'SA005',
      severity: 'High',
      category: 'Request Amplification',
      file: 'supabase-for.ts',
      line: 6,
    });
  });

  it('flags await fetch inside a for...of loop', () => {
    writeFixture(
      'fetch-for-of.ts',
      `
      export async function fetchUsers(urls: string[]) {
        for (const url of urls) {
          await fetch(url);
        }
      }
      `,
    );

    const result = scanPath(tempDir, [sa005NPlusOneQuery]);
    expect(result.errors).toHaveLength(0);
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]).toMatchObject({
      ruleId: 'SA005',
      severity: 'High',
      file: 'fetch-for-of.ts',
    });
  });

  it('flags await supabase query inside Promise.all(items.map(async (item) => ...))', () => {
    writeFixture(
      'promise-all-map.ts',
      `
      declare const supabase: any;
      export async function hydrate(items: Array<{ id: string }>) {
        return Promise.all(
          items.map(async (item) => {
            return supabase.from('profiles').select('*').eq('user_id', item.id);
          }),
        );
      }
      `,
    );

    const result = scanPath(tempDir, [sa005NPlusOneQuery]);
    expect(result.errors).toHaveLength(0);
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]).toMatchObject({
      ruleId: 'SA005',
      severity: 'High',
      file: 'promise-all-map.ts',
    });
  });

  it('flags await axios.get inside a while loop', () => {
    writeFixture(
      'axios-while.ts',
      `
      declare const axios: any;
      export async function poll(ids: string[]) {
        let idx = 0;
        while (idx < ids.length) {
          await axios.get(\`/api/items/\${ids[idx]}\`);
          idx++;
        }
      }
      `,
    );

    const result = scanPath(tempDir, [sa005NPlusOneQuery]);
    expect(result.errors).toHaveLength(0);
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]).toMatchObject({
      ruleId: 'SA005',
      severity: 'High',
      file: 'axios-while.ts',
    });
  });

  it('flags .map(identifier) when identifier resolves to a same-file function performing a network call', () => {
    writeFixture(
      'map-identifier.ts',
      `
      declare const supabase: any;
      async function fetchRow(id: string) {
        return supabase.from('items').select('*').eq('id', id);
      }
      export async function loadAll(ids: string[]) {
        return Promise.all(ids.map(fetchRow));
      }
      `,
    );

    const result = scanPath(tempDir, [sa005NPlusOneQuery]);
    expect(result.errors).toHaveLength(0);
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]).toMatchObject({
      ruleId: 'SA005',
      severity: 'High',
      file: 'map-identifier.ts',
      line: 7,
    });
  });

  it('does not flag a single supabase query outside any loop', () => {
    writeFixture(
      'single-query.ts',
      `
      declare const supabase: any;
      export async function getItems(ids: string[]) {
        return supabase.from('items').select('*').in('id', ids);
      }
      `,
    );

    const result = scanPath(tempDir, [sa005NPlusOneQuery]);
    expect(result.errors).toHaveLength(0);
    expect(result.findings).toHaveLength(0);
  });

  it('does not flag a for loop with no network call', () => {
    writeFixture(
      'loop-no-network.ts',
      `
      export function sum(nums: number[]) {
        let total = 0;
        for (const n of nums) {
          total += n;
        }
        return total;
      }
      `,
    );

    const result = scanPath(tempDir, [sa005NPlusOneQuery]);
    expect(result.errors).toHaveLength(0);
    expect(result.findings).toHaveLength(0);
  });

  it('does not flag items.map transform with no network call', () => {
    writeFixture(
      'map-no-network.ts',
      `
      export function extractIds(items: Array<{ id: string }>) {
        return items.map((item) => item.id);
      }
      `,
    );

    const result = scanPath(tempDir, [sa005NPlusOneQuery]);
    expect(result.errors).toHaveLength(0);
    expect(result.findings).toHaveLength(0);
  });

  it('produces exactly 1 finding for nested loops with one fetch call', () => {
    writeFixture(
      'nested-loops.ts',
      `
      export async function fetchMatrix(matrix: string[][]) {
        for (const row of matrix) {
          for (const cell of row) {
            await fetch(\`/api/cells/\${cell}\`);
          }
        }
      }
      `,
    );

    const result = scanPath(tempDir, [sa005NPlusOneQuery]);
    expect(result.errors).toHaveLength(0);
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]?.ruleId).toBe('SA005');
  });

  it('does not flag an async function defined inside a for loop without being called there', () => {
    writeFixture(
      'defined-not-called.ts',
      `
      export function buildFetchers(ids: string[]) {
        const tasks: Array<() => Promise<Response>> = [];
        for (const id of ids) {
          const fetcher = async () => {
            return fetch(\`/api/items/\${id}\`);
          };
          tasks.push(fetcher);
        }
        return tasks;
      }
      `,
    );

    const result = scanPath(tempDir, [sa005NPlusOneQuery]);
    expect(result.errors).toHaveLength(0);
    expect(result.findings).toHaveLength(0);
  });
});
