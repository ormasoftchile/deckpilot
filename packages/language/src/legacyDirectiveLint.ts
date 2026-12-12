/**
 * Legacy `:::directive` syntax lint.
 *
 * The `:::columns` / `:::group` / `:::center` ... container syntax was
 * replaced entirely by HTML-comment layout markers
 * (`<!-- columns --> ... <!-- /columns -->`, see core's layoutCommentProcessor).
 * The old syntax is DEAD: it is not parsed by any current code path and
 * silently renders as literal text in slides — a confusing failure that reads
 * like an app bug.
 *
 * `:::video` remains live syntax (parsed by slideParser.parseVideoBlock) and
 * is NOT flagged. Closing `:::` markers are ambiguous (both syntaxes use them)
 * and are NOT flagged; only opening `:::name` lines are.
 *
 * Lines inside fenced code blocks are skipped — decks legitimately show
 * directive examples as code.
 */
import type { TextDocument } from './textDocument';
import { DiagnosticSeverity, type DiagnosticResult } from './diagnostics';

/** Directives that still work as `:::name` fences. */
const LIVE_DIRECTIVES = new Set(['video']);

/** Replacement markers for the dead directives. */
const REPLACEMENT: Record<string, string> = {
  center: '<!-- center --> ... <!-- /center -->',
  columns: '<!-- columns --> ... <!-- /columns -->',
  left: '<!-- left --> ... <!-- /left -->',
  right: '<!-- right --> ... <!-- /right -->',
  group: '<!-- group --> ... <!-- /group -->',
  advanced: '<!-- advanced --> ... <!-- /advanced -->',
  optional: '<!-- optional --> ... <!-- /optional -->',
};

const OPEN_RE = /^(\s*):::([A-Za-z][\w-]*)/;

export function findLegacyDirectiveDiagnostics(document: TextDocument): DiagnosticResult[] {
  const diagnostics: DiagnosticResult[] = [];
  let inFence: string | null = null;

  for (let line = 0; line < document.lineCount; line++) {
    const text = document.lineAt(line).text;
    const fence = text.match(/^\s*(`{3,}|~{3,})/);
    if (fence) {
      if (!inFence) inFence = fence[1][0];
      else if (fence[1][0] === inFence) inFence = null;
      continue;
    }
    if (inFence) continue;

    const m = text.match(OPEN_RE);
    if (!m) continue;
    const name = m[2].toLowerCase();
    if (LIVE_DIRECTIVES.has(name)) continue;

    const startChar = m[1].length;
    const replacement = REPLACEMENT[name];
    const message = replacement
      ? `\`:::${name}\` is unsupported and renders as literal text. Use ${replacement} instead.`
      : `\`:::${name}\` is not a directive. Supported markers: \`<!-- columns -->\`, \`<!-- center -->\`, \`<!-- group -->\`, \`<!-- advanced -->\`, \`<!-- optional -->\`; \`:::video\` is the only live \`:::\` fence.`;

    diagnostics.push({
      range: {
        start: { line, character: startChar },
        end: { line, character: startChar + m[0].length },
      },
      message,
      severity: DiagnosticSeverity.Error,
      source: 'deckpilot',
      code: 'legacy-layout-directive',
    });
  }
  return diagnostics;
}
