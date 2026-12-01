/**
 * Action schema definitions for authoring providers and validation
 * Provides static metadata for all action types: required/optional params,
 * types, descriptions, and completionKind hints.
 *
 * Per data-model.md entity schema and spec.md US4.
 */

import { ActionType } from './action';

/**
 * Hint for completion provider behavior
 */
export type CompletionKind = 'file' | 'launchConfig' | 'enum' | 'text';

/**
 * Schema for a single action parameter
 */
export interface ActionParameterSchema {
  /** Parameter name (e.g., 'path', 'lines', 'command') */
  name: string;
  /** Parameter value type */
  type: 'string' | 'number' | 'boolean' | 'array' | 'object';
  /** Whether the parameter is required */
  required: boolean;
  /** Human-readable description for hover/completion docs */
  description: string;
  /** Default value applied by executors when the parameter is omitted */
  default?: string | number | boolean;
  /** Allowed values (for enumerated parameters like 'style') */
  enum?: string[];
  /** Hint for completion provider behavior */
  completionKind?: CompletionKind;
}

/**
 * Schema for an action type
 */
export interface ActionSchema {
  /** Action type identifier */
  type: ActionType;
  /** Human-readable description for hover docs */
  description: string;
  /** Whether the action requires Workspace Trust */
  requiresTrust: boolean;
  /** Parameter definitions */
  parameters: ActionParameterSchema[];
  /**
   * Minimal, valid YAML example for this action type (without the ```action
   * fence). This is the single source of truth for the examples shipped in the
   * generated Action Reference and is validated by CI against the real parser.
   */
  example: string;
}

/**
 * Static metadata map for all action types.
 * Built once at module load time; used by completion, hover, diagnostic providers
 * and by the action block parser for type/param validation.
 */
export const ACTION_SCHEMAS: ReadonlyMap<ActionType, ActionSchema> = new Map<ActionType, ActionSchema>([
  [
    'file.open',
    {
      type: 'file.open',
      description: 'Opens a file in the VS Code editor at an optional line and column.',
      requiresTrust: false,
      parameters: [
        {
          name: 'path',
          type: 'string',
          required: true,
          description: 'Workspace-relative file path to open.',
          completionKind: 'file',
        },
        {
          name: 'line',
          type: 'number',
          required: false,
          description: '1-based line number to reveal after opening.',
        },
        {
          name: 'column',
          type: 'number',
          required: false,
          description: '1-based column number to position the cursor.',
        },
        {
          name: 'range',
          type: 'string',
          required: false,
          description: 'Line range to select (e.g., "10-20").',
        },
        {
          name: 'viewColumn',
          type: 'number',
          required: false,
          description: 'Editor view column to open in (1 = first, 2 = second, etc.). Use -1 for Beside, -2 for Active. Default: -1 (beside the presentation).',
          default: -1,
        },
        {
          name: 'preview',
          type: 'boolean',
          required: false,
          description: 'Whether to open as a preview tab.',
          default: true,
        },
        {
          name: 'preserveFocus',
          type: 'boolean',
          required: false,
          description: 'Keep keyboard focus on the presentation (true) or hand it to the editor (false).',
          default: true,
        },
      ],
      example: 'type: file.open\npath: src/main.ts\nline: 42\nlabel: Open the entry point',
    },
  ],
  [
    'editor.highlight',
    {
      type: 'editor.highlight',
      description: 'Highlights a range of lines in an already-open file with a configurable style.',
      requiresTrust: false,
      parameters: [
        {
          name: 'path',
          type: 'string',
          required: true,
          description: 'Workspace-relative file path.',
          completionKind: 'file',
        },
        {
          name: 'lines',
          type: 'string',
          required: true,
          description: 'Line range to highlight (e.g., "10-20" or "10").',
        },
        {
          name: 'color',
          type: 'string',
          required: false,
          description: 'CSS color for the highlight decoration.',
        },
        {
          name: 'style',
          type: 'string',
          required: false,
          description: 'Highlight style.',
          enum: ['subtle', 'prominent'],
          completionKind: 'enum',
        },
        {
          name: 'duration',
          type: 'number',
          required: false,
          description: 'Duration in ms (0 = until slide exit).',
          default: 0,
        },
        {
          name: 'viewColumn',
          type: 'number',
          required: false,
          description: 'Editor view column to open in when the file is not already visible (1 = first, 2 = second, etc.). Use -1 for Beside, -2 for Active. Default: -1.',
          default: -1,
        },
        {
          name: 'preserveFocus',
          type: 'boolean',
          required: false,
          description: 'Keep keyboard focus on the presentation (true) or hand it to the editor (false).',
          default: true,
        },
      ],
      example: 'type: editor.highlight\npath: src/main.ts\nlines: 10-20\nlabel: The dispatcher',
    },
  ],
  [
    'terminal.run',
    {
      type: 'terminal.run',
      description: 'Runs a shell command in the integrated terminal.',
      requiresTrust: true,
      parameters: [
        {
          name: 'command',
          type: 'string',
          required: true,
          description: 'Command to execute in the terminal. Can be a plain string or a platform command map object with keys: macos, windows, linux, default. Example: { macos: "open .", windows: "explorer .", default: "xdg-open ." }. Supports placeholders: ${pathSep}, ${home}, ${shell}, ${pathDelimiter}. String params support `{{ENV_VAR}}` interpolation from env declarations.',
        },
        {
          name: 'name',
          type: 'string',
          required: false,
          description: 'Name for the terminal instance.',
        },
        {
          name: 'background',
          type: 'boolean',
          required: false,
          description: 'Run in background without waiting for completion.',
        },
        {
          name: 'timeout',
          type: 'number',
          required: false,
          description: 'Timeout in ms.',
          default: 30000,
        },
        {
          name: 'clear',
          type: 'boolean',
          required: false,
          description: 'Clear terminal before execution.',
        },
        {
          name: 'reveal',
          type: 'boolean',
          required: false,
          description: 'Show the terminal panel.',
        },
        {
          name: 'cwd',
          type: 'string',
          required: false,
          description: 'Working directory (workspace-relative). Supports `{{ENV_VAR}}` interpolation.',
          completionKind: 'file',
        },
      ],
      example: 'type: terminal.run\ncommand: npm test\nlabel: Run tests\nshowCommand: true',
    },
  ],
  [
    'debug.start',
    {
      type: 'debug.start',
      description: 'Starts a debug session using a named launch configuration.',
      requiresTrust: true,
      parameters: [
        {
          name: 'configName',
          type: 'string',
          required: true,
          description: 'Name of the launch configuration.',
          completionKind: 'launchConfig',
        },
        {
          name: 'workspaceFolder',
          type: 'string',
          required: false,
          description: 'Workspace folder for multi-root workspaces.',
        },
        {
          name: 'stopOnEntry',
          type: 'boolean',
          required: false,
          description: 'Stop at the entry point after launch.',
        },
      ],
      example: 'type: debug.start\nconfigName: Launch Extension\nlabel: Start debugging',
    },
  ],
  [
    'sequence',
    {
      type: 'sequence',
      description: 'Executes multiple actions in order with configurable delay between steps.',
      requiresTrust: false,
      parameters: [
        {
          name: 'steps',
          type: 'array',
          required: true,
          description: 'Non-empty array of action definitions to execute in order.',
        },
        {
          name: 'delay',
          type: 'number',
          required: false,
          description: 'Delay in ms between steps.',
          default: 500,
        },
        {
          name: 'stopOnError',
          type: 'boolean',
          required: false,
          description: 'Stop on first failure.',
          default: true,
        },
      ],
      example:
        'type: sequence\n' +
        'label: Walk the dispatcher\n' +
        'steps:\n' +
        '  - type: file.open\n' +
        '    path: src/conductor/conductor.ts\n' +
        '  - type: editor.highlight\n' +
        '    path: src/conductor/conductor.ts\n' +
        '    lines: 1-30',
    },
  ],
  [
    'vscode.command',
    {
      type: 'vscode.command',
      description: 'Executes an arbitrary VS Code command by ID.',
      requiresTrust: true,
      parameters: [
        {
          name: 'id',
          type: 'string',
          required: true,
          description: 'VS Code command ID (e.g., "workbench.action.openSettings"). Deckpilot\'s own commands are what make a deck demo itself: deckPilot.setAppearance (args: light|dark|auto|high|normal), deckPilot.chooseAppearance, deckPilot.openPreview, deckPilot.openPresentation.',
        },
        {
          name: 'args',
          type: 'array',
          required: false,
          description: 'Arguments to pass to the command. A string is JSON-parsed first (so args: \'{"mode":"dark"}\' passes an object), otherwise it is passed through as a single argument.',
        },
      ],
      example: 'type: vscode.command\nid: deckPilot.setAppearance\nargs: dark\nlabel: Dark',
    },
  ],
  [
    'wait.condition',
    {
      type: 'wait.condition',
      description: 'Waits until a condition is satisfied or timeout expires. Useful for installer and startup gates in auto-pilot flows.',
      requiresTrust: false,
      parameters: [
        {
          name: 'condition',
          type: 'string',
          required: true,
          description: 'Condition to poll until true.',
          enum: ['file.exists', 'port.open'],
          completionKind: 'enum',
        },
        {
          name: 'path',
          type: 'string',
          required: false,
          description: 'File path to check when condition=file.exists. Can be relative to workspace/basePath or absolute.',
          completionKind: 'file',
        },
        {
          name: 'port',
          type: 'number',
          required: false,
          description: 'TCP port to check when condition=port.open.',
        },
        {
          name: 'host',
          type: 'string',
          required: false,
          description: 'Host to check when condition=port.open.',
          default: 'localhost',
        },
        {
          name: 'message',
          type: 'string',
          required: false,
          description: 'Progress message logged while waiting.',
        },
        {
          name: 'timeoutMs',
          type: 'number',
          required: false,
          description: 'Maximum wait time in milliseconds.',
          default: 120000,
        },
        {
          name: 'pollIntervalMs',
          type: 'number',
          required: false,
          description: 'Polling interval in milliseconds.',
          default: 3000,
        },
      ],
      example: 'type: wait.condition\ncondition: port.open\nport: 3000\nlabel: Wait for the dev server',
    },
  ],
  [
    'validate.command',
    {
      type: 'validate.command',
      description: 'Runs a command and validates its exit code and optional output.',
      requiresTrust: true,
      parameters: [
        {
          name: 'command',
          type: 'string',
          required: true,
          description: 'Command to execute. Can be a plain string or a platform command map object.',
        },
        {
          name: 'expectOutput',
          type: 'string',
          required: false,
          description: 'Expected substring in command output.',
        },
        {
          name: 'timeout',
          type: 'number',
          required: false,
          description: 'Timeout in ms.',
          default: 30000,
        },
      ],
      example: 'type: validate.command\ncommand: docker --version\nexpectOutput: Docker',
    },
  ],
  [
    'validate.fileExists',
    {
      type: 'validate.fileExists',
      description: 'Validates that a file exists (or is absent).',
      requiresTrust: false,
      parameters: [
        {
          name: 'path',
          type: 'string',
          required: true,
          description: 'Workspace-relative file path to check.',
          completionKind: 'file',
        },
        {
          name: 'expectMissing',
          type: 'boolean',
          required: false,
          description: 'When true, expects the file to be absent.',
        },
      ],
      example: 'type: validate.fileExists\npath: package.json',
    },
  ],
  [
    'validate.port',
    {
      type: 'validate.port',
      description: 'Validates that a TCP port is open.',
      requiresTrust: false,
      parameters: [
        {
          name: 'port',
          type: 'number',
          required: true,
          description: 'TCP port number to check (1–65535).',
        },
        {
          name: 'host',
          type: 'string',
          required: false,
          description: 'Host to connect to.',
          default: 'localhost',
        },
        {
          name: 'timeout',
          type: 'number',
          required: false,
          description: 'Connection timeout in ms.',
          default: 5000,
        },
      ],
      example: 'type: validate.port\nport: 3000',
    },
  ],
  [
    'browser.open',
    {
      type: 'browser.open',
      description: 'Opens a URL in a side-by-side WebviewPanel browser.',
      requiresTrust: false,
      parameters: [
        {
          name: 'url',
          type: 'string',
          required: true,
          description: 'URL to open. Must be https://, http://localhost, or http://127.0.0.1.',
        },
        {
          name: 'title',
          type: 'string',
          required: false,
          description: 'Panel tab title.',
          default: 'Browser',
        },
        {
          name: 'column',
          type: 'number',
          required: false,
          description: 'VS Code ViewColumn to open in. Default: 2 (beside presentation). Use -1 for Beside.',
          default: 2,
        },
      ],
      example: 'type: browser.open\nurl: https://example.com\nlabel: Open docs',
    },
  ],
  [
    'browser.navigate',
    {
      type: 'browser.navigate',
      description: 'Navigates the open browser panel to a new URL. Opens panel if not already open.',
      requiresTrust: false,
      parameters: [
        {
          name: 'url',
          type: 'string',
          required: true,
          description: 'URL to navigate to. Must be https://, http://localhost, or http://127.0.0.1.',
        },
      ],
      example: 'type: browser.navigate\nurl: https://example.com/docs',
    },
  ],
]);

/**
 * Get the schema for a given action type.
 * Returns undefined for unrecognized types.
 */
export function getActionSchema(type: ActionType): ActionSchema | undefined {
  return ACTION_SCHEMAS.get(type);
}

/**
 * Get all known action type strings.
 */
export function getKnownActionTypes(): ActionType[] {
  return Array.from(ACTION_SCHEMAS.keys());
}

/**
 * Check if a string is a valid action type.
 */
export function isKnownActionType(type: string): type is ActionType {
  return ACTION_SCHEMAS.has(type as ActionType);
}

/**
 * Get required parameter names for an action type.
 */
export function getRequiredParams(type: ActionType): string[] {
  const schema = ACTION_SCHEMAS.get(type);
  if (!schema) {
    return [];
  }
  return schema.parameters.filter((p) => p.required).map((p) => p.name);
}

/**
 * Get all valid parameter names for an action type.
 */
export function getValidParamNames(type: ActionType): string[] {
  const schema = ACTION_SCHEMAS.get(type);
  if (!schema) {
    return [];
  }
  return schema.parameters.map((p) => p.name);
}

/**
 * Universal meta-fields accepted on every action block alongside the
 * type-specific parameters. `type`, `label`, `fragment` and `showCommand` are
 * stripped before execution; `autoRecord` rides along in the action params as
 * recording metadata read by the auto-pilot planner.
 */
export const COMMON_ACTION_FIELDS: ReadonlyArray<Omit<ActionParameterSchema, 'required'>> = [
  {
    name: 'label',
    type: 'string',
    description: 'Button text shown to the audience. Defaults to a sensible string per type.',
  },
  {
    name: 'showCommand',
    type: 'boolean',
    description: 'If true, the action shows what it will do before running (e.g. terminal commands appear pre-execution).',
    default: false,
  },
  {
    name: 'fragment',
    type: 'string',
    description: 'Reveal.js fragment animation on slide entry (true/false or a fragment class).',
  },
  {
    name: 'autoRecord',
    type: 'object',
    description:
      'Recording metadata for Record Walkthrough / Render Narrated Video. ' +
      'Options: `skip: true` never auto-fires this action; `returnToDeck: true` shows ' +
      'the result as a takeover demo and returns to the deck; `viewMs: <ms>` sets the ' +
      'hold time; `cue: <n>` plays the slide\'s n-th narration cue during the hold. ' +
      'Ignored during manual playback.',
  },
];

/**
 * Every key accepted on an action block / sequence step, beyond the
 * type-specific parameters. Used by the parser and diagnostics so a universal
 * field is never rejected as "unknown parameter".
 */
export const ACTION_META_FIELD_NAMES: ReadonlyArray<string> = [
  'type',
  'label',
  'fragment',
  'showCommand',
  'autoRecord',
];

/**
 * Options accepted inside the `autoRecord` recording-metadata object.
 */
export const AUTO_RECORD_OPTIONS: ReadonlyArray<Omit<ActionParameterSchema, 'required'>> = [
  {
    name: 'skip',
    type: 'boolean',
    description: 'Never auto-fire this action during auto-recording. Still clickable during manual playback.',
    default: false,
  },
  {
    name: 'returnToDeck',
    type: 'boolean',
    description: 'Show the result as a takeover demo (replacing the slide), then return to the deck.',
    default: false,
  },
  {
    name: 'viewMs',
    type: 'number',
    description: 'How long to hold the demo view before returning, in ms.',
  },
  {
    name: 'cue',
    type: 'number',
    description: "1-based slide-local narration cue index played during the hold (scheduled exactly once).",
  },
];

/**
 * Every parameter name accepted for an action type: the type-specific
 * parameters followed by the universal `label` and `showCommand` fields.
 * This is the list shown in "accepted parameters" error hints.
 */
export function getAcceptedParamNames(type: ActionType): string[] {
  return [...getValidParamNames(type), 'label', 'showCommand'];
}

/**
 * Words that authors commonly type when they mean a different parameter.
 * Used ONLY to suggest corrections in diagnostics — nothing is aliased or
 * silently accepted. Keys are compared case-insensitively.
 */
const PARAM_SYNONYMS: Readonly<Record<string, string[]>> = {
  command: ['id', 'command'],
  cmd: ['command', 'id'],
  commands: ['command', 'id'],
  id: ['id'],
  name: ['id', 'configName', 'label', 'title', 'name'],
  config: ['configName'],
  configname: ['configName'],
  launch: ['configName'],
  launchconfig: ['configName'],
  file: ['path'],
  filename: ['path'],
  filepath: ['path'],
  arguments: ['args'],
  params: ['args'],
  linerange: ['lines', 'range'],
  rows: ['lines'],
  portnumber: ['port'],
  host: ['host'],
  url: ['url'],
  uri: ['url'],
  title: ['title', 'label'],
  delayms: ['delay', 'timeoutMs'],
  timeoutms: ['timeoutMs', 'timeout'],
  timeout: ['timeout', 'timeoutMs'],
};

/**
 * Levenshtein edit distance between two strings (case-insensitive).
 */
function editDistance(a: string, b: string): number {
  const s = a.toLowerCase();
  const t = b.toLowerCase();
  const prev = new Array<number>(t.length + 1);
  const curr = new Array<number>(t.length + 1);
  for (let j = 0; j <= t.length; j++) {
    prev[j] = j;
  }
  for (let i = 1; i <= s.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= t.length; j++) {
      const cost = s[i - 1] === t[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= t.length; j++) {
      prev[j] = curr[j];
    }
  }
  return prev[t.length];
}

/**
 * Suggest the accepted parameter the author probably meant when typing
 * `unknownName` for `type`. Returns undefined when nothing is close enough.
 *
 * Matching order:
 * 1. Case-insensitive exact match (e.g. `Path` → `path`).
 * 2. Known authoring synonyms (e.g. `command` → `id` for vscode.command,
 *    `name` → `configName` for debug.start). Checked before edit distance so
 *    `cmd` maps to `command`, not to the nearer-but-wrong `cwd`.
 * 3. Edit distance ≤ 2 (e.g. `pth` → `path`).
 * 4. Parameter-description keyword match (the word appears in the
 *    parameter's description, earliest match wins).
 */
export function suggestParamName(type: ActionType, unknownName: string): string | undefined {
  const candidates = getAcceptedParamNames(type);
  const lower = unknownName.toLowerCase();

  // 1. Case-insensitive exact
  const exact = candidates.find((c) => c.toLowerCase() === lower);
  if (exact) {
    return exact;
  }

  // 2. Synonyms
  const synonyms = PARAM_SYNONYMS[lower] ?? [];
  for (const synonym of synonyms) {
    const match = candidates.find((c) => c.toLowerCase() === synonym.toLowerCase());
    if (match) {
      return match;
    }
  }

  // 3. Edit distance
  let best: string | undefined;
  let bestDistance = Infinity;
  for (const candidate of candidates) {
    const distance = editDistance(unknownName, candidate);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = candidate;
    }
  }
  if (best && bestDistance <= 2) {
    return best;
  }

  // 4. Description keyword match (word boundary, earliest occurrence wins)
  const word = new RegExp(`\\b${lower}\\b`, 'i');
  let descriptionMatch: string | undefined;
  let descriptionIndex = Infinity;
  for (const candidate of candidates) {
    const schema = ACTION_SCHEMAS.get(type);
    const param =
      schema?.parameters.find((p) => p.name === candidate) ??
      COMMON_ACTION_FIELDS.find((p) => p.name === candidate);
    if (!param) {
      continue;
    }
    const match = word.exec(param.description);
    if (match && match.index < descriptionIndex) {
      descriptionIndex = match.index;
      descriptionMatch = candidate;
    }
  }
  return descriptionMatch;
}

/**
 * Format the canonical unknown-parameter diagnostic message:
 *
 *   unknown parameter 'command' for vscode.command — did you mean 'id'?
 *   accepted parameters: id, args, label, showCommand
 *
 * The "did you mean" clause is omitted when no accepted parameter is close
 * enough to suggest.
 */
export function formatUnknownParameterMessage(type: ActionType, unknownName: string): string {
  const suggestion = suggestParamName(type, unknownName);
  const accepted = getAcceptedParamNames(type).join(', ');
  const hint = suggestion ? ` — did you mean '${suggestion}'? accepted parameters: ${accepted}` : ` — accepted parameters: ${accepted}`;
  return `unknown parameter '${unknownName}' for ${type}${hint}`;
}

/**
 * Format the canonical missing-required-parameter diagnostic message.
 */
export function formatMissingParameterMessage(type: ActionType, paramName: string): string {
  return `Action '${type}' requires parameter '${paramName}'`;
}

/**
 * Suggest the known action type the author probably meant when typing
 * `unknownType`. Returns undefined when nothing is close enough.
 */
export function suggestActionTypeName(unknownType: string): string | undefined {
  const candidates = getKnownActionTypes();
  const exact = candidates.find((c) => c.toLowerCase() === unknownType.toLowerCase());
  if (exact) {
    return exact;
  }
  let best: string | undefined;
  let bestDistance = Infinity;
  for (const candidate of candidates) {
    const distance = editDistance(unknownType, candidate);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = candidate;
    }
  }
  // Type names are longer; allow a slightly bigger distance for near-misses
  // like `vscode.commands` → `vscode.command`.
  const threshold = Math.max(2, Math.floor(unknownType.length / 3));
  return best && bestDistance <= threshold ? best : undefined;
}

/**
 * Format the canonical unknown-action-type diagnostic message.
 */
export function formatUnknownTypeMessage(unknownType: string, suggestion?: string): string {
  const didYouMean = suggestion ? ` — did you mean '${suggestion}'?` : '';
  return `Unknown action type: "${unknownType}"${didYouMean}`;
}

/**
 * Scan a TextDocument for fenced ``` action ``` blocks, returning their boundaries.
 * This operates on a VS Code TextDocument (for use by providers).
 * The parser module has its own regex-based variant for raw strings.
 */
export interface ActionBlockRange {
  /** Document line where ```action opens (0-based) */
  startLine: number;
  /** Document line where closing ``` is (0-based) */
  endLine: number;
  /** Raw YAML content between fences */
  content: string;
}

/**
 * Find all fenced action blocks in a TextDocument.
 * Used by completion, hover, and diagnostic providers.
 */
export function findActionBlocks(document: { lineCount: number; lineAt(line: number): { text: string } }): ActionBlockRange[] {
  const blocks: ActionBlockRange[] = [];
  let insideBlock = false;
  let blockStart = -1;
  let contentLines: string[] = [];

  for (let i = 0; i < document.lineCount; i++) {
    const lineText = document.lineAt(i).text;

    if (!insideBlock) {
      // Check for opening fence: ```action (with optional trailing whitespace)
      if (/^```action\s*$/.test(lineText)) {
        insideBlock = true;
        blockStart = i;
        contentLines = [];
      }
    } else {
      // Check for closing fence: ``` (alone on a line with optional whitespace)
      if (/^```\s*$/.test(lineText)) {
        blocks.push({
          startLine: blockStart,
          endLine: i,
          content: contentLines.join('\n'),
        });
        insideBlock = false;
        blockStart = -1;
        contentLines = [];
      } else {
        contentLines.push(lineText);
      }
    }
  }

  return blocks;
}

// ─────────────────────────────────────────────────
// Env Declaration Schema (Feature 006 — T043)
// ─────────────────────────────────────────────────

/**
 * Schema for an env declaration property (used by completion/hover providers).
 */
export interface EnvPropertySchema {
  /** Property name (e.g., 'name', 'required') */
  name: string;
  /** Value type */
  type: 'string' | 'boolean';
  /** Whether the property is required */
  required: boolean;
  /** Description for hover docs */
  description: string;
  /** Allowed values for enum-like properties */
  enum?: string[];
}

/**
 * Validation rules with descriptions for authoring assistance.
 */
export const VALIDATION_RULES: ReadonlyArray<{ name: string; description: string }> = [
  { name: 'directory', description: 'Verifies path exists and is a directory' },
  { name: 'file', description: 'Verifies path exists and is a file' },
  { name: 'command', description: 'Verifies command is available on PATH' },
  { name: 'url', description: 'Verifies value is a valid http/https URL' },
  { name: 'port', description: 'Verifies value is a valid port number (1–65535)' },
  { name: 'regex:', description: 'Verifies value matches the given regular expression (e.g., regex:^v\\d+)' },
];

/**
 * Static schema for env declaration properties in frontmatter.
 * Used by completion and hover providers.
 * Per data-model.md EnvDeclarationSchema.
 */
export const ENV_DECLARATION_SCHEMA: ReadonlyArray<EnvPropertySchema> = [
  {
    name: 'name',
    type: 'string',
    required: true,
    description: 'Unique variable name, referenced as `{{name}}` in action parameters.',
  },
  {
    name: 'description',
    type: 'string',
    required: false,
    description: 'Human-readable description shown during guided setup and in `.deck.env.example`.',
  },
  {
    name: 'required',
    type: 'boolean',
    required: false,
    description: 'Whether the variable must be present in `.deck.env`. Default: `false`. When `true`, preflight validation reports an error if the value is missing.',
  },
  {
    name: 'secret',
    type: 'boolean',
    required: false,
    description: 'When `true`, the value is masked in the webview (displayed as `•••••`) and scrubbed from error messages and streaming output. Default: `false`.',
  },
  {
    name: 'validate',
    type: 'string',
    required: false,
    description: 'Validation rule applied to the resolved value. Supported rules: `directory`, `file`, `command`, `url`, `port`, `regex:<pattern>`.',
    enum: ['directory', 'file', 'command', 'url', 'port', 'regex:'],
  },
  {
    name: 'default',
    type: 'string',
    required: false,
    description: 'Fallback value used when `.deck.env` does not provide a value for this variable.',
  },
];
