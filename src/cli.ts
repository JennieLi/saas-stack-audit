#!/usr/bin/env node
import { Command } from 'commander';
import { scanPath } from './engine.js';
import {
  formatJsonReport,
  formatMarkdownReport,
  formatTextReport,
} from './report.js';

type ReportFormat = 'text' | 'json' | 'md';

const VALID_FORMATS = new Set<string>(['text', 'json', 'md']);

function isReportFormat(value: string): value is ReportFormat {
  return VALID_FORMATS.has(value);
}

const program = new Command();

program
  .name('stackaudit')
  .description(
    'Static analysis CLI for detecting cost amplification and abuse risks in Next.js + Supabase apps.',
  )
  .version('0.1.0');

program
  .command('scan')
  .description('Scan a directory or file for cost amplification and abuse risks')
  .option('-p, --path <targetPath>', 'Path to project directory or file', '.')
  .option('--format <format>', 'Output format (text|json|md)', 'text')
  .action((options: { path: string; format: string }) => {
    if (!isReportFormat(options.format)) {
      console.error(
        `Invalid format "${options.format}". Expected one of: text, json, md.`,
      );
      process.exit(2);
    }

    try {
      const result = scanPath(options.path);

      let output: string;
      switch (options.format) {
        case 'json':
          output = formatJsonReport(result);
          break;
        case 'md':
          output = formatMarkdownReport(result);
          break;
        case 'text':
        default:
          output = formatTextReport(result);
          break;
      }

      console.log(output);

      const hasBlockingSeverity = result.findings.some(
        (f) => f.severity === 'Critical' || f.severity === 'High',
      );
      process.exit(hasBlockingSeverity ? 1 : 0);
    } catch (err) {
      console.error(
        `Scan failed: ${err instanceof Error ? err.message : String(err)}`,
      );
      process.exit(1);
    }
  });

program.parse(process.argv);
