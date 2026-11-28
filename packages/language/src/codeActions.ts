/**
 * ActionQuickFixProvider — schema-driven quick-fixes for action diagnostics.
 *
 * When the diagnostics "correct, not just reject", this module supplies the
 * correction: for `unknown parameter 'command' for vscode.command — did you
 * mean 'id'?` it yields a one-click `Rename 'command' → 'id'` edit.
 *
 * Framework-neutral: operates on the `TextDocument` duck type and returns
 * plain data. The VS Code extension maps it onto `vscode.CodeAction`; the web
 * editor can apply the edits directly.
 */

import type { DiagnosticResult, DiagnosticData } from './diagnostics';
import type { TextDocument, Position } from './textDocument';

/** A single text replacement (vscode.TextEdit-compatible). */
export interface TextEdit {
  range: {
    start: Position;
    end: Position;
  };
  newText: string;
}

/** A quick-fix code action (vscode.CodeAction-compatible subset). */
export interface QuickFixAction {
  /** User-visible title, e.g. `Rename 'command' → 'id'` */
  title: string;
  /** Always 'quickfix' */
  kind: 'quickfix';
  /** The diagnostic(s) this action corrects */
  diagnostics: DiagnosticResult[];
  /** Workspace edit: text replacements to apply */
  edit: {
    edits: TextEdit[];
  };
}

function rangesOverlap(
  a: DiagnosticResult['range'],
  b: { start: Position; end: Position },
): boolean {
  const aStart = a.start.line * 1e6 + a.start.character;
  const aEnd = a.end.line * 1e6 + a.end.character;
  const bStart = b.start.line * 1e6 + b.start.character;
  const bEnd = b.end.line * 1e6 + b.end.character;
  return aStart <= bEnd && bStart <= aEnd;
}

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Locate the precise range of a parameter key token on a document line.
 * Handles both plain `key: value` mappings and sequence entries `- key: value`.
 * Returns undefined when the key cannot be located.
 */
function findKeyTokenRange(
  document: TextDocument,
  line: number,
  key: string,
): { start: Position; end: Position } | undefined {
  if (line < 0 || line >= document.lineCount) {
    return undefined;
  }
  const text = document.lineAt(line).text;
  const match = new RegExp(`\\b${escapeRegex(key)}(?=\\s*:)`).exec(text);
  if (!match) {
    return undefined;
  }
  return {
    start: { line, character: match.index },
    end: { line, character: match.index + key.length },
  };
}

/**
 * Compute quick-fix actions for diagnostics intersecting `range`.
 *
 * Currently supplies rename corrections for unknown parameters
 * (`Rename 'command' → 'id'`) driven by the schema registry's suggestion
 * engine. Returns an empty array when nothing can be corrected.
 */
export function getCodeActions(
  document: TextDocument,
  diagnostics: DiagnosticResult[],
  range: { start: Position; end: Position },
): QuickFixAction[] {
  const actions: QuickFixAction[] = [];

  for (const diagnostic of diagnostics) {
    if (diagnostic.code !== 'action-unknown-param') {
      continue;
    }
    const data = diagnostic.data as DiagnosticData | undefined;
    if (!data?.key || !data.suggestion) {
      continue;
    }
    if (!rangesOverlap(diagnostic.range, range)) {
      continue;
    }

    // The diagnostic range already covers the key token for link params;
    // for YAML block/step keys, locate the token on the diagnostic's line.
    const editRange =
      data.context === 'link'
        ? { start: diagnostic.range.start, end: diagnostic.range.end }
        : findKeyTokenRange(document, diagnostic.range.start.line, data.key);
    if (!editRange) {
      continue;
    }

    actions.push({
      title: `Rename '${data.key}' → '${data.suggestion}'`,
      kind: 'quickfix',
      diagnostics: [diagnostic],
      edit: {
        edits: [
          {
            range: editRange,
            newText: data.suggestion,
          },
        ],
      },
    });
  }

  return actions;
}
