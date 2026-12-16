/**
 * `deckpilot` CLI entry point.
 *
 * Commands:
 * - `deckpilot validate [--no-preflight] [--strict] [--json] <paths...>`
 *   Validate decks (and docs/markdown action blocks) headlessly. Prints
 *   `file:line:col: severity: message` diagnostics; exits non-zero on errors.
 * - `deckpilot schema actions [--json|--json-schema] [--write|--check] [--out <dir>]`
 *   Export the action schema registry as JSON / JSON Schema.
 * - `deckpilot docs actions [--write|--check] [--out <file>]`
 *   Generate the Action Reference doc from the registry.
 */

import * as fs from 'fs';
import * as path from 'path';
import {
  buildActionRegistryJson,
  buildActionJsonSchema,
  renderActionReference,
  ACTION_REFERENCE_PATH,
} from '@cristianormazabal/deckpilot-core/schema';
import {
  validateDeckText,
  documentFromText,
  formatDiagnostic,
  hasErrors,
  type DeckDiagnostic,
} from './validate';
import { runRenderVideo } from './render';
import { runSkillsInstall } from './skills';
import { validateSidecarSchema, SlideDiagnosticSeverity } from '@cristianormazabal/deckpilot-core/parser/deckValidator';
import { getDiagnostics, DiagnosticSeverity } from '@cristianormazabal/deckpilot-language';

const REGISTRY_FILE = 'action-registry.json';
const JSON_SCHEMA_FILE = 'action.schema.json';

function printUsage(): void {
  process.stdout.write(
    [
      'Deckpilot headless tooling',
      '',
      'Usage:',
      '  deckpilot skills install [workspace-directory]',
      '      Install authoring and video skills for Copilot CLI and VS Code agent',
      '      chat. Includes recording templates; never overwrites customized files.',
      '',
      '  deckpilot validate [--no-preflight] [--strict] [--json] <paths...>',
      '      Validate .deck.md / .deck.yaml decks and markdown docs (action blocks',
      '      and action: links). Prints file:line:col diagnostics. Exits 1 on errors',
      '      (with --strict also on warnings). --no-preflight skips environment checks',
      '      (files on disk, PATH commands, launch configs) — use for docs/examples.',
      '',
      '  deckpilot render video <storyboard.yaml> [--out <dir>]',
      '      Render a demo video headlessly: Deckpilot deck segments are rendered',
      '      through the real preview surface in Chromium, demo segment packages are',
      '      ingested, and everything is composed with a unified caption timeline',
      '      (embedded mov_text track + proof.srt; the picture is never modified).',
      '      Needs Playwright + Chromium (npm i -D playwright && npx playwright',
      '      install chromium) and ffmpeg on PATH. Exits 1 if validation fails.',
      '',
      '  deckpilot schema actions [--json|--json-schema] [--write|--check] [--out <dir>]',
      '      Print the action schema registry (--json, default) or a JSON Schema for',
      '      action mappings (--json-schema). --write/--check manage the checked-in',
      '      files schemas/action-registry.json and schemas/action.schema.json.',
      '',
      '  deckpilot docs actions [--write|--check] [--out <file>]',
      '      Generate the Action Reference markdown from the registry.',
      '      --write/--check manage ' + ACTION_REFERENCE_PATH + '.',
      '',
    ].join('\n'),
  );
}

/** Recursively collect markdown / deck files under a directory. */
function collectFiles(dir: string, out: string[]): void {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.') || entry.name === 'node_modules') {
      continue;
    }
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectFiles(full, out);
    } else if (entry.name.endsWith('.md') || entry.name.endsWith('.deck.yaml')) {
      out.push(full);
    }
  }
}

function expandPaths(paths: string[]): string[] {
  const files: string[] = [];
  for (const p of paths) {
    const stat = fs.statSync(p);
    if (stat.isDirectory()) {
      collectFiles(p, files);
    } else {
      files.push(p);
    }
  }
  return files.sort();
}

function isDeckFile(file: string): boolean {
  return file.endsWith('.deck.md') || file.endsWith('.deck.yaml');
}

/**
 * A `.deck.yaml` is a SIDEcar when a sibling `.deck.md` exists (the markdown
 * file is the deck); otherwise it is a YAML-primary deck with `content:`.
 */
function isSidecarFile(file: string): boolean {
  return file.endsWith('.deck.yaml') && fs.existsSync(file.replace(/\.deck\.yaml$/, '.deck.md'));
}

async function runValidate(args: string[]): Promise<number> {
  const flags = new Set(args.filter((a) => a.startsWith('--')));
  const paths = args.filter((a) => !a.startsWith('--'));
  if (paths.length === 0) {
    process.stderr.write('deckpilot validate: no input paths given\n');
    return 2;
  }

  const preflight = !flags.has('--no-preflight');
  const strict = flags.has('--strict');
  const json = flags.has('--json');

  const diagnostics: DeckDiagnostic[] = [];
  for (const file of expandPaths(paths)) {
    const content = fs.readFileSync(file, 'utf-8');
    if (isSidecarFile(file)) {
      // Sidecar overlay: validate its YAML structure and item IDs.
      for (const d of validateSidecarSchema(content)) {
        diagnostics.push({
          file,
          line: d.range.start.line + 1,
          column: d.range.start.character + 1,
          endLine: d.range.end.line + 1,
          endColumn: d.range.end.character + 1,
          severity:
            d.severity === SlideDiagnosticSeverity.Error
              ? 'error'
              : d.severity === SlideDiagnosticSeverity.Warning
                ? 'warning'
                : 'info',
          message: d.message,
          code: 'sidecar',
        });
      }
    } else if (isDeckFile(file)) {
      diagnostics.push(...(await validateDeckText(content, file, { preflight })));
    } else {
      // Docs mode: validate every fenced ```action block and action: link in
      // the markdown against the same schema registry the parser uses.
      for (const d of getDiagnostics(documentFromText(content))) {
        const deck: DeckDiagnostic = {
          file,
          line: d.range.start.line + 1,
          column: d.range.start.character + 1,
          endLine: d.range.end.line + 1,
          endColumn: d.range.end.character + 1,
          severity:
            d.severity === DiagnosticSeverity.Error
              ? 'error'
              : d.severity === DiagnosticSeverity.Warning
                ? 'warning'
                : 'info',
          message: d.message,
          code: d.code,
        };
        diagnostics.push(deck);
      }
    }
  }
  diagnostics.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.column - b.column);

  if (json) {
    process.stdout.write(JSON.stringify(diagnostics, null, 2) + '\n');
  } else {
    for (const d of diagnostics) {
      process.stdout.write(formatDiagnostic(d) + '\n');
    }
    const errors = diagnostics.filter((d) => d.severity === 'error').length;
    const warnings = diagnostics.filter((d) => d.severity === 'warning').length;
    process.stderr.write(
      `deckpilot validate: ${errors} error(s), ${warnings} warning(s) in ${new Set(diagnostics.map((d) => d.file)).size || expandPaths(paths).length} file(s)\n`,
    );
  }

  if (hasErrors(diagnostics)) {
    return 1;
  }
  if (strict && diagnostics.length > 0) {
    return 1;
  }
  return 0;
}

function normalizeEol(text: string): string {
  return text.replace(/\r\n/g, '\n');
}

function writeOrCheck(file: string, content: string, write: boolean, check: boolean): number {
  if (write) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content, 'utf-8');
    process.stderr.write(`wrote ${file}\n`);
    return 0;
  }
  if (check) {
    if (!fs.existsSync(file)) {
      process.stderr.write(`missing ${file} — run with --write to generate it\n`);
      return 1;
    }
    const existing = normalizeEol(fs.readFileSync(file, 'utf-8'));
    if (existing !== normalizeEol(content)) {
      process.stderr.write(
        `${file} is out of date with the action registry — run with --write to regenerate it\n`,
      );
      return 1;
    }
    process.stderr.write(`${file} is up to date\n`);
    return 0;
  }
  process.stdout.write(content);
  return 0;
}

function runSchemaActions(args: string[]): number {
  const flags = new Set(args.filter((a) => a.startsWith('--')));
  const values = args.filter((a) => !a.startsWith('--'));
  const outDir = values[0] ?? 'schemas';
  const write = flags.has('--write');
  const check = flags.has('--check');

  const registryContent = JSON.stringify(buildActionRegistryJson(), null, 2) + '\n';
  const schemaContent = JSON.stringify(buildActionJsonSchema(), null, 2) + '\n';

  if (write || check) {
    // Manage both checked-in files together so they cannot drift apart.
    let code = writeOrCheck(path.join(outDir, REGISTRY_FILE), registryContent, write, check);
    code = Math.max(code, writeOrCheck(path.join(outDir, JSON_SCHEMA_FILE), schemaContent, write, check));
    return code;
  }

  process.stdout.write(flags.has('--json-schema') ? schemaContent : registryContent);
  return 0;
}

function runDocsActions(args: string[]): number {
  const flags = new Set(args.filter((a) => a.startsWith('--')));
  const values = args.filter((a) => !a.startsWith('--'));
  const outFile = values[0] ?? ACTION_REFERENCE_PATH;
  return writeOrCheck(outFile, renderActionReference(), flags.has('--write'), flags.has('--check'));
}

/**
 * Run the CLI. Returns the process exit code.
 */
export async function run(argv: string[]): Promise<number> {
  const [command, ...rest] = argv;

  if (command === '--version' || command === '-v') {
    const metadata = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../package.json'), 'utf8')) as { version: string };
    process.stdout.write(metadata.version + '\n');
    return 0;
  }

  if (!command || argv.some(argument => ['help', '--help', '-h'].includes(argument))) {
    printUsage();
    return command ? 0 : 2;
  }

  switch (command) {
    case 'skills': {
      const [subcommand, ...args] = rest;
      if (subcommand !== 'install') {
        process.stderr.write("deckpilot skills: expected 'install'\n");
        return 2;
      }
      return runSkillsInstall(args);
    }
    case 'validate':
      return runValidate(rest);
    case 'render': {
      const [subcommand, ...args] = rest;
      if (subcommand !== 'video') {
        process.stderr.write(`deckpilot render: unknown subcommand '${subcommand ?? ''}' (expected 'video')\n`);
        return 2;
      }
      return runRenderVideo(args);
    }
    case 'schema': {
      const [subcommand, ...args] = rest;
      if (subcommand !== 'actions') {
        process.stderr.write(`deckpilot schema: unknown subcommand '${subcommand ?? ''}' (expected 'actions')\n`);
        return 2;
      }
      return runSchemaActions(args);
    }
    case 'docs': {
      const [subcommand, ...args] = rest;
      if (subcommand !== 'actions') {
        process.stderr.write(`deckpilot docs: unknown subcommand '${subcommand ?? ''}' (expected 'actions')\n`);
        return 2;
      }
      return runDocsActions(args);
    }
    default:
      process.stderr.write(`deckpilot: unknown command '${command}'\n`);
      printUsage();
      return 2;
  }
}
