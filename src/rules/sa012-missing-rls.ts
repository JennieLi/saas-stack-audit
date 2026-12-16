import fs from 'node:fs';
import path from 'node:path';
import type { Finding, Rule, ScanContext } from '../types.js';

const IGNORED_SCHEMAS = new Set([
  'auth', 'storage', 'realtime', 'extensions', 'graphql_public', 'pg_catalog', 'information_schema',
]);

interface TableCreation { normalizedName: string; displayName: string; file: string; line: number; }

/** Blank out comments and dollar-quoted blocks, preserving newlines/offsets. */
function stripCommentsAndDollarQuotes(sql: string): string {
  const chars = sql.split('');
  const len = chars.length;
  let i = 0;
  const blank = (from: number, to: number): void => {
    for (let j = from; j < to; j += 1) if (chars[j] !== '\n') chars[j] = ' ';
  };
  while (i < len) {
    if (chars[i] === "'" || chars[i] === '"') {
      const quote = chars[i];
      i += 1;
      while (i < len) {
        if (chars[i] === quote) {
          if (chars[i + 1] === quote) { i += 2; continue; }
          i += 1; break;
        }
        i += 1;
      }
      continue;
    }
    if (chars[i] === '-' && chars[i + 1] === '-') {
      const start = i;
      while (i < len && chars[i] !== '\n') i += 1;
      blank(start, i);
      continue;
    }
    if (chars[i] === '/' && chars[i + 1] === '*') {
      const start = i;
      let depth = 1;
      i += 2;
      while (i < len && depth > 0) {
        if (chars[i] === '/' && chars[i + 1] === '*') { depth += 1; i += 2; }
        else if (chars[i] === '*' && chars[i + 1] === '/') { depth -= 1; i += 2; }
        else i += 1;
      }
      blank(start, i);
      continue;
    }
    if (chars[i] === '$') {
      const tagMatch = /^\$([A-Za-z_][A-Za-z0-9_]*)?\$/.exec(sql.slice(i));
      if (tagMatch) {
        const tag = tagMatch[0];
        const close = sql.indexOf(tag, i + tag.length);
        const end = close === -1 ? len : close + tag.length;
        blank(i, end);
        i = end;
        continue;
      }
    }
    i += 1;
  }
  return chars.join('');
}

function unquotePart(part: string): string {
  const trimmed = part.trim();
  if (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) {
    return trimmed.slice(1, -1).replace(/""/g, '"').toLowerCase();
  }
  return trimmed.toLowerCase();
}

function normalize(rawSchema: string | undefined, rawTable: string) {
  const schema = rawSchema ? unquotePart(rawSchema) : 'public';
  const table = unquotePart(rawTable);
  return { schema, normalizedName: `${schema}.${table}`, displayName: `${schema}.${table}` };
}

const IDENT = '(?:"(?:""|[^"])+"|[A-Za-z_][A-Za-z0-9_$]*)';
const QUALIFIED = `(?:(${IDENT})\\s*\\.\\s*)?(${IDENT})`;
const CREATE_RE = new RegExp(
  `\\bCREATE\\s+(?:(TEMP|TEMPORARY|UNLOGGED)\\s+)?TABLE\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?${QUALIFIED}(?=[\\s(;]|$)`,
  'gi',
);
const ENABLE_RE = new RegExp(
  `\\bALTER\\s+TABLE\\s+(?:IF\\s+EXISTS\\s+)?(?:ONLY\\s+)?${QUALIFIED}\\s+ENABLE\\s+ROW\\s+LEVEL\\s+SECURITY\\b`,
  'gi',
);

export const sa012MissingRls: Rule = {
  id: 'SA012',
  category: 'Data & Scaling',
  severity: 'High',
  description:
    'CREATE TABLE in supabase/migrations/*.sql lacking ALTER TABLE ... ENABLE ROW LEVEL SECURITY exposes rows via the public PostgREST API with the anon key.',
  check(context: ScanContext): Finding[] {
    const migrationsDir = path.join(context.rootDir, 'supabase', 'migrations');
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(migrationsDir, { withFileTypes: true });
    } catch {
      return [];
    }
    const sqlFiles = entries
      .filter((e) => e.isFile() && e.name.toLowerCase().endsWith('.sql'))
      .map((e) => e.name)
      .sort((a, b) => a.localeCompare(b));

    // Any ENABLE anywhere suppresses (RLS is often enabled in a later migration).
    const created = new Map<string, TableCreation>();
    const enabled = new Set<string>();

    for (const fileName of sqlFiles) {
      const fullPath = path.join(migrationsDir, fileName);
      let raw: string;
      try { raw = fs.readFileSync(fullPath, 'utf8'); } catch { continue; }
      const cleaned = stripCommentsAndDollarQuotes(raw);
      const relativeFile = path.relative(context.rootDir, fullPath);

      CREATE_RE.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = CREATE_RE.exec(cleaned)) !== null) {
        const modifier = m[1]?.toUpperCase();
        if (modifier === 'TEMP' || modifier === 'TEMPORARY') continue;
        if (!m[3]) continue;
        const n = normalize(m[2], m[3]);
        if (IGNORED_SCHEMAS.has(n.schema)) continue;
        const line = cleaned.slice(0, m.index).split('\n').length;
        created.set(n.normalizedName, { ...n, file: relativeFile, line });
      }
      ENABLE_RE.lastIndex = 0;
      while ((m = ENABLE_RE.exec(cleaned)) !== null) {
        if (!m[2]) continue;
        const n = normalize(m[1], m[2]);
        if (!IGNORED_SCHEMAS.has(n.schema)) enabled.add(n.normalizedName);
      }
    }

    return [...created.values()]
      .filter((t) => !enabled.has(t.normalizedName))
      .sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line)
      .map((t) => ({
        ruleId: 'SA012',
        severity: 'High' as const,
        category: 'Data & Scaling',
        file: t.file,
        line: t.line,
        message: `Table "${t.displayName}" is created without Row Level Security enabled, exposing all rows through Supabase's public PostgREST API using the anon key.`,
        fix: `Add \`ALTER TABLE ${t.displayName} ENABLE ROW LEVEL SECURITY;\` and define explicit CREATE POLICY rules restricting SELECT, INSERT, UPDATE, and DELETE access.`,
      }));
  },
};
