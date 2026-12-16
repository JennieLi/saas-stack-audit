#!/usr/bin/env node
import chalk from 'chalk';
import { Command } from 'commander';
import { scanPath } from './engine.js';
import type { Severity } from './types.js';

function formatSeverity(severity: Severity): string {
  switch (severity) {
    case 'Critical':
      return chalk.bgRed.white.bold(` ${severity} `);
    case 'High':
      return chalk.red.bold(severity);
    case 'Medium':
      return chalk.yellow.bold(severity);
    case 'Low':
      return chalk.blue(severity);
  }
}

const program = new Command();

program
  .name('stackaudit')
  .description('Static analysis CLI for detecting cost amplification and abuse risks in Next.js + Supabase apps.')
  .version('0.1.0');

program
  .command('scan')
  .description('Scan a directory or file for cost amplification and abuse risks')
  .option('-p, --path <targetPath>', 'Path to project directory or file', '.')
  .action((options: { path: string }) => {
    try {
      const result = scanPath(options.path);
      console.log(chalk.bold(`\nStackAudit scanned ${result.scannedFiles} file(s).\n`));
      if (result.errors.length > 0) {
        for (const err of result.errors) {
          console.error(chalk.yellow(`[Rule Error] ${err.ruleId}: ${err.error}`));
        }
        console.log('');
      }
      if (result.findings.length === 0) {
        console.log(chalk.green('No cost amplification or abuse risks detected.'));
        process.exit(0);
      }
      for (const finding of result.findings) {
        console.log(
          `${formatSeverity(finding.severity)} ${chalk.bold(finding.ruleId)} ` +
          `${chalk.cyan(`${finding.file}:${finding.line}`)} - ${finding.message}`
        );
        console.log(`  ${chalk.gray('Fix:')} ${finding.fix}\n`);
      }
      const hasBlockingSeverity = result.findings.some(
        (f) => f.severity === 'Critical' || f.severity === 'High'
      );
      console.log(
        chalk.bold(`Found ${result.findings.length} issue(s).`) +
        (hasBlockingSeverity ? chalk.red(' Exiting with code 1 due to Critical/High findings.') : '')
      );
      process.exit(hasBlockingSeverity ? 1 : 0);
    } catch (err) {
      console.error(chalk.red(`Scan failed: ${err instanceof Error ? err.message : String(err)}`));
      process.exit(1);
    }
  });

program.parse(process.argv);
