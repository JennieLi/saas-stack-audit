#!/usr/bin/env node
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { scanPath } from './engine.js';
import {
  formatJsonReport,
  formatMarkdownReport,
  formatTextReport,
} from './report.js';

const server = new McpServer({
  name: 'stackaudit',
  version: '0.1.3',
});

server.tool(
  'scan_path',
  'Scan a file or directory for cost amplification and abuse risks in Next.js + Supabase codebases.',
  {
    path: z
      .string()
      .default('.')
      .describe('File or directory path to scan. Defaults to current directory.'),
    format: z
      .enum(['text', 'json', 'md'])
      .default('text')
      .describe('Output report format: text, json, or md.'),
  },
  async ({ path, format }) => {
    try {
      const result = scanPath(path);
      let text: string;
      switch (format) {
        case 'json':
          text = formatJsonReport(result);
          break;
        case 'md':
          text = formatMarkdownReport(result);
          break;
        case 'text':
        default:
          text = formatTextReport(result);
          break;
      }
      return { content: [{ type: 'text' as const, text }] };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return {
        isError: true,
        content: [{ type: 'text' as const, text: `Error scanning path "${path}": ${message}` }],
      };
    }
  },
);

async function main(): Promise<void> {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`Fatal error starting StackAudit MCP server: ${message}`);
  process.exit(1);
});
