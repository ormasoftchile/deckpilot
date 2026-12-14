/**
 * Headless deck validation — the exported API behind `deckpilot validate`.
 *
 * `validateDeckText()` returns exactly the diagnostics of the VS Code
 * `Deckpilot: Validate Deck` command, with 1-based file:line:column
 * locations:
 *
 * - Schema diagnostics from `@cristianormazabal/deckpilot-language` (action blocks, inline
 *   `action:` links, env frontmatter) — the same engine the editor runs live,
 *   with "did you mean ...?" corrections.
 * - Parse errors from the real `@cristianormazabal/deckpilot-core` deck parser.
 * - Preflight checks (file paths, line ranges, command availability, debug
 *   configs, trust, env rules) from `@cristianormazabal/deckpilot-core/validation` — the SAME
 *   `PreflightValidator` the VS Code command runs, with shared line mapping.
 *
 * Authoring agents and CI can invoke this without a VS Code host.
 */

import * as path from 'path';
import { parseDeck } from '@cristianormazabal/deckpilot-core/parser/deckParser';
import { PreflightValidator, resolveIssueLine } from '@cristianormazabal/deckpilot-core/validation';
import { EnvFileLoader, EnvResolver } from '@cristianormazabal/deckpilot-core/env';
import { getDiagnostics, type DiagnosticResult, type TextDocument } from '@cristianormazabal/deckpilot-language';

/** Severity of a reported diagnostic. */
export type DiagnosticSeverityName = 'error' | 'warning' | 'info';

/**
 * A single validation diagnostic with a 1-based file:line:column location.
 */
export interface DeckDiagnostic {
  /** File the diagnostic belongs to (as passed to validateDeckText) */
  file: string;
  /** 1-based line */
  line: number;
  /** 1-based column */
  column: number;
  /** 1-based end line */
  endLine: number;
  /** 1-based end column */
  endColumn: number;
  severity: DiagnosticSeverityName;
  message: string;
  /** Stable code: schema codes from the language package, 'parse-error', or 'preflight:<source>' */
  code?: string;
}

/** Options for validateDeckText. */
export interface ValidateDeckOptions {
  /**
   * Run environment-dependent preflight checks (file paths on disk, commands
   * on PATH, .vscode/launch.json, .deck.env). Default: true. Use false for
   * validating docs/examples whose referenced files intentionally don't exist.
   */
  preflight?: boolean;
  /** Workspace root for resolving relative paths (default: the file's directory) */
  workspaceRoot?: string;
  /** Whether the workspace is trusted (default: true) */
  isTrusted?: boolean;
  /** Cancellation token (default: never cancelled) */
  cancellationToken?: { isCancellationRequested: boolean };
}

/**
 * Build a framework-neutral TextDocument from raw text (the same duck type the
 * language providers consume).
 */
export function documentFromText(text: string): TextDocument {
  const lines = text.split('\n').map((l) => (l.endsWith('\r') ? l.slice(0, -1) : l));
  return {
    lineCount: lines.length,
    lineAt(line: number) {
      return { text: lines[line] ?? '' };
    },
    getText() {
      return lines.join('\n');
    },
  };
}

function severityName(severity: number): DiagnosticSeverityName {
  return severity === 0 ? 'error' : severity === 1 ? 'warning' : 'info';
}

function languageDiagnosticToDeck(d: DiagnosticResult, file: string): DeckDiagnostic {
  return {
    file,
    line: d.range.start.line + 1,
    column: d.range.start.character + 1,
    endLine: d.range.end.line + 1,
    endColumn: d.range.end.character + 1,
    severity: severityName(d.severity),
    message: d.message,
    code: d.code,
  };
}

/**
 * Validate deck text and return diagnostics sorted by location.
 *
 * Severity mapping: schema/parse problems and preflight errors are `error`;
 * preflight warnings are `warning`. Use `hasErrors()` on the result to derive
 * a process exit code.
 */
export async function validateDeckText(
  content: string,
  filePath: string,
  options: ValidateDeckOptions = {},
): Promise<DeckDiagnostic[]> {
  const diagnostics: DeckDiagnostic[] = [];

  // 1. Schema diagnostics — action blocks, action links, env frontmatter
  const document = documentFromText(content);
  for (const d of getDiagnostics(document)) {
    diagnostics.push(languageDiagnosticToDeck(d, filePath));
  }

  // 2. Real parser + preflight (skipped for docs/snippets unless requested)
  const parseResult = await parseDeck(content, filePath);
  if (parseResult.error) {
    const line = parseResult.errorLine ?? 1;
    diagnostics.push({
      file: filePath,
      line,
      column: 1,
      endLine: line,
      endColumn: 1000,
      severity: 'error',
      message: parseResult.error,
      code: 'parse-error',
    });
    return sortDiagnostics(diagnostics);
  }

  if (parseResult.deck && options.preflight !== false) {
    const deck = parseResult.deck;
    const workspaceRoot = options.workspaceRoot ?? path.dirname(path.resolve(filePath));

    // Resolve .deck.env the same way the VS Code conductor does
    let resolvedEnv;
    if (deck.envDeclarations.length > 0) {
      try {
        const envFile = await new EnvFileLoader().loadEnvFile(path.resolve(filePath));
        resolvedEnv = new EnvResolver().resolveDeclarations(deck.envDeclarations, envFile);
      } catch {
        resolvedEnv = undefined;
      }
    }

    const report = await new PreflightValidator().validate({
      deck,
      workspaceRoot,
      isTrusted: options.isTrusted ?? true,
      cancellationToken: options.cancellationToken ?? { isCancellationRequested: false },
      envDeclarations: deck.envDeclarations,
      resolvedEnv,
    });

    for (const issue of report.issues) {
      const line = resolveIssueLine(issue, deck, content);
      diagnostics.push({
        file: filePath,
        line,
        column: issue.range?.start ?? 1,
        endLine: line,
        endColumn: (issue.range?.end ?? 1000),
        severity: issue.severity,
        message: issue.message,
        code: `preflight:${issue.source}`,
      });
    }
  }

  return sortDiagnostics(diagnostics);
}

function sortDiagnostics(diagnostics: DeckDiagnostic[]): DeckDiagnostic[] {
  return diagnostics.sort(
    (a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.column - b.column,
  );
}

/**
 * Format a diagnostic as `file:line:col: severity: message` (GCC style).
 */
export function formatDiagnostic(d: DeckDiagnostic): string {
  return `${d.file}:${d.line}:${d.column}: ${d.severity}: ${d.message}`;
}

/**
 * True when any diagnostic has error severity — the `deckpilot validate`
 * exit code predicate.
 */
export function hasErrors(diagnostics: DeckDiagnostic[]): boolean {
  return diagnostics.some((d) => d.severity === 'error');
}
