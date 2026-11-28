/**
 * Action Reference documentation generator.
 *
 * Renders the entire `references/actions.md` of the deckpilot-authoring skill
 * from the `ACTION_SCHEMAS` registry — field tables, trust notes and minimal
 * examples are never hand-written. The examples come from each schema entry's
 * `example` field and are validated against the real parser by CI.
 *
 * Pure function: no filesystem access. The CLI owns writing/checking the file.
 */

import {
  ACTION_SCHEMAS,
  COMMON_ACTION_FIELDS,
  ActionParameterSchema,
  ActionSchema,
} from '../models/actionSchema';

/** Markdown file this generator produces (relative to the repo root). */
export const ACTION_REFERENCE_PATH = 'resources/skills/deckpilot-authoring/references/actions.md';

function formatDefault(value: string | number | boolean | undefined): string {
  if (value === undefined) {
    return '—';
  }
  if (typeof value === 'string') {
    return `\`"${value}"\``;
  }
  return `\`${String(value)}\``;
}

type FieldSchema = Omit<ActionParameterSchema, 'required'>;

function formatType(p: FieldSchema): string {
  return `\`${p.type}\``;
}

function formatNotes(p: FieldSchema): string {
  let notes = p.description;
  if (p.enum && p.enum.length > 0) {
    notes += ` One of: ${p.enum.map((v) => `\`${v}\``).join(', ')}.`;
  }
  return notes.replace(/\|/g, '\\|');
}

function renderParameterTable(schema: ActionSchema): string {
  const lines: string[] = [
    '| Field | Required | Type | Default | Notes |',
    '|-------|----------|------|---------|-------|',
  ];
  for (const p of schema.parameters) {
    lines.push(
      `| \`${p.name}\` | ${p.required ? 'yes' : 'no'} | ${formatType(p)} | ${formatDefault(p.default)} | ${formatNotes(p)} |`,
    );
  }
  return lines.join('\n');
}

function renderCommonTable(): string {
  const lines: string[] = [
    '| Field | Type | Default | Purpose |',
    '|-------|------|---------|---------|',
  ];
  for (const p of COMMON_ACTION_FIELDS) {
    lines.push(`| \`${p.name}\` | ${formatType(p)} | ${formatDefault(p.default)} | ${formatNotes(p)} |`);
  }
  return lines.join('\n');
}

/**
 * Render the complete Action Reference markdown document.
 * Deterministic: same registry → byte-identical output.
 */
export function renderActionReference(): string {
  const parts: string[] = [];

  parts.push(
    [
      '<!-- GENERATED FILE — do not edit by hand.',
      '     Generated from packages/core/src/models/actionSchema.ts by `deckpilot docs actions --write`.',
      '     The field tables and examples below are derived from the action registry; CI fails',
      '     if this file drifts from the registry or if any example stops parsing. -->',
      '',
      '# Action Reference',
      '',
      'Actions are executable steps embedded in slides. Two syntactic forms:',
      '',
      '**Inline link** — single action, fits in prose:',
      '```markdown',
      '[Open entry point](action:file.open?path=src/index.ts)',
      '```',
      '',
      '**Fenced block** — multi-param or sequence:',
      '````markdown',
      '```action',
      'type: terminal.run',
      'command: npm test',
      'label: Run tests',
      'showCommand: true',
      '```',
      '````',
      '',
      'Parameters not listed for an action type are rejected with a diagnostic',
      '(`unknown parameter ... did you mean ...?`) — never silently ignored.',
    ].join('\n'),
  );

  parts.push(
    [
      '## Common options (all action types)',
      '',
      renderCommonTable(),
      '',
      '`type` selects the action and is required on every block. `requiresTrust` is',
      'read-only metadata: see the trust note on each action below.',
    ].join('\n'),
  );

  parts.push('## Action types\n');

  for (const schema of ACTION_SCHEMAS.values()) {
    const trust = schema.requiresTrust
      ? 'Trust: **required.** Blocked in untrusted workspaces.'
      : 'Trust: **not required.**';
    parts.push(
      [
        `## ${schema.type}`,
        '',
        schema.description,
        '',
        trust,
        '',
        renderParameterTable(schema),
        '',
        '```action',
        schema.example,
        '```',
        '',
      ].join('\n'),
    );
  }

  parts.push(
    [
      '## When to use what',
      '',
      '| Need | Use |',
      '|------|-----|',
      '| Show a file | `file.open` |',
      '| Draw attention to lines | `editor.highlight` (often after `file.open`) |',
      '| Run a command | `terminal.run` |',
      '| Start a debug session | `debug.start` |',
      '| Multi-step demo | `sequence` |',
      '| Toggle a VS Code panel/setting | `vscode.command` |',
      '| Gate a flow on the environment | `validate.*` (inside `sequence.steps`) |',
      '| Pause until a condition holds | `wait.condition` |',
      '| Show a web page beside the slides | `browser.open` / `browser.navigate` |',
      '| Live file/diff/command output **inside the slide** (not a button) | `render:*` directives (see `format.md`) |',
      '',
    ].join('\n'),
  );

  return parts.join('\n\n').replace(/\n{3,}/g, '\n\n');
}
