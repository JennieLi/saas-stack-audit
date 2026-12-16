import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { scanPath } from '../src/engine.js';
import { sa004UseEffectRefetchLoop } from '../src/rules/sa004-useeffect-refetch-loop.js';

const tempDirs: string[] = [];

async function createTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sa004-test-'));
  tempDirs.push(dir);
  return dir;
}

async function writeFixture(dir: string, filename: string, content: string): Promise<string> {
  const filePath = path.join(dir, filename);
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, content, 'utf8');
  return filePath;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await fs.rm(dir, { recursive: true, force: true });
    }
  }
});

describe('SA004: useEffect refetch loop', () => {
  it('flags useEffect containing fetch with missing dependency array', async () => {
    const dir = await createTempDir();
    await writeFixture(
      dir,
      'App.tsx',
      `
      import { useEffect } from 'react';
      export function App() {
        useEffect(() => {
          fetch('/api/data');
        });
        return null;
      }
      `,
    );

    const result = await scanPath(dir, [sa004UseEffectRefetchLoop]);
    expect(result.errors).toHaveLength(0);
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]).toMatchObject({
      ruleId: 'SA004',
      severity: 'High',
      category: 'Request Amplification',
      file: 'App.tsx',
    });
    expect(result.findings[0]?.message).toMatch(/without a dependency array/i);
  });

  it('flags useEffect with supabase call and inline object literal in dependency array', async () => {
    const dir = await createTempDir();
    await writeFixture(
      dir,
      'Items.tsx',
      `
      import { useEffect } from 'react';
      declare const supabase: any;
      export function Items({ userId }: { userId: string }) {
        useEffect(() => {
          supabase.from('items').select('*');
        }, [{ id: userId }]);
        return null;
      }
      `,
    );

    const result = await scanPath(dir, [sa004UseEffectRefetchLoop]);
    expect(result.errors).toHaveLength(0);
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]?.ruleId).toBe('SA004');
    expect(result.findings[0]?.severity).toBe('High');
    expect(result.findings[0]?.message).toMatch(/inline object or array/i);
  });

  it('flags React.useEffect with axios.get and inline array literal in dependency array', async () => {
    const dir = await createTempDir();
    await writeFixture(
      dir,
      'Users.tsx',
      `
      import React from 'react';
      declare const axios: any;
      export function Users({ userId }: { userId: string }) {
        React.useEffect(() => {
          axios.get('/api/users');
        }, [[userId]]);
        return null;
      }
      `,
    );

    const result = await scanPath(dir, [sa004UseEffectRefetchLoop]);
    expect(result.errors).toHaveLength(0);
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]?.ruleId).toBe('SA004');
    expect(result.findings[0]?.severity).toBe('High');
    expect(result.findings[0]?.message).toMatch(/inline object or array/i);
  });

  it('does not flag fetch inside useEffect with empty [] dependency array', async () => {
    const dir = await createTempDir();
    await writeFixture(
      dir,
      'MountFetch.tsx',
      `
      import { useEffect } from 'react';
      export function MountFetch() {
        useEffect(() => {
          fetch('/api/init');
        }, []);
        return null;
      }
      `,
    );

    const result = await scanPath(dir, [sa004UseEffectRefetchLoop]);
    expect(result.errors).toHaveLength(0);
    expect(result.findings).toHaveLength(0);
  });

  it('does not flag fetch inside useEffect with identifier dependency', async () => {
    const dir = await createTempDir();
    await writeFixture(
      dir,
      'UserFetch.tsx',
      `
      import { useEffect } from 'react';
      export function UserFetch({ userId }: { userId: string }) {
        useEffect(() => {
          fetch(\`/api/users/\${userId}\`);
        }, [userId]);
        return null;
      }
      `,
    );

    const result = await scanPath(dir, [sa004UseEffectRefetchLoop]);
    expect(result.errors).toHaveLength(0);
    expect(result.findings).toHaveLength(0);
  });

  it('does not flag useEffect without network calls even with no dependency array', async () => {
    const dir = await createTempDir();
    await writeFixture(
      dir,
      'TitleSync.tsx',
      `
      import { useEffect } from 'react';
      export function TitleSync({ title }: { title: string }) {
        useEffect(() => {
          document.title = title;
          console.log('Updated title');
        });
        return null;
      }
      `,
    );

    const result = await scanPath(dir, [sa004UseEffectRefetchLoop]);
    expect(result.errors).toHaveLength(0);
    expect(result.findings).toHaveLength(0);
  });

  it('does not flag when dependency array is a variable identifier', async () => {
    const dir = await createTempDir();
    await writeFixture(
      dir,
      'DynamicDeps.tsx',
      `
      import { useEffect } from 'react';
      export function DynamicDeps({ deps }: { deps: unknown[] }) {
        useEffect(() => {
          fetch('/api/data');
        }, deps);
        return null;
      }
      `,
    );

    const result = await scanPath(dir, [sa004UseEffectRefetchLoop]);
    expect(result.errors).toHaveLength(0);
    expect(result.findings).toHaveLength(0);
  });

  it('flags named same-file callback passed to useEffect with no dependency array', async () => {
    const dir = await createTempDir();
    await writeFixture(
      dir,
      'NamedCallback.tsx',
      `
      import { useEffect } from 'react';
      export function NamedCallback() {
        const load = async () => {
          await fetch('/api');
        };
        useEffect(load);
        return null;
      }
      `,
    );

    const result = await scanPath(dir, [sa004UseEffectRefetchLoop]);
    expect(result.errors).toHaveLength(0);
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]?.ruleId).toBe('SA004');
    expect(result.findings[0]?.severity).toBe('High');
  });
});
