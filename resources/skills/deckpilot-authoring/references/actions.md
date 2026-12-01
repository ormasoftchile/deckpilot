<!-- GENERATED FILE — do not edit by hand.
     Generated from packages/core/src/models/actionSchema.ts by `deckpilot docs actions --write`.
     The field tables and examples below are derived from the action registry; CI fails
     if this file drifts from the registry or if any example stops parsing. -->

# Action Reference

Actions are executable steps embedded in slides. Two syntactic forms:

**Inline link** — single action, fits in prose:
```markdown
[Open entry point](action:file.open?path=src/index.ts)
```

**Fenced block** — multi-param or sequence:
````markdown
```action
type: terminal.run
command: npm test
label: Run tests
showCommand: true
```
````

Parameters not listed for an action type are rejected with a diagnostic
(`unknown parameter ... did you mean ...?`) — never silently ignored.

## Common options (all action types)

| Field | Type | Default | Purpose |
|-------|------|---------|---------|
| `label` | `string` | — | Button text shown to the audience. Defaults to a sensible string per type. |
| `showCommand` | `boolean` | `false` | If true, the action shows what it will do before running (e.g. terminal commands appear pre-execution). |
| `fragment` | `string` | — | Reveal.js fragment animation on slide entry (true/false or a fragment class). |
| `autoRecord` | `object` | — | Recording metadata for Record Walkthrough / Render Narrated Video. Options: `skip: true` never auto-fires this action; `returnToDeck: true` shows the result as a takeover demo and returns to the deck; `viewMs: <ms>` sets the hold time; `cue: <n>` plays the slide's n-th narration cue during the hold. Ignored during manual playback. |

`type` selects the action and is required on every block. `requiresTrust` is
read-only metadata: see the trust note on each action below.

## Action types

## file.open

Opens a file in the VS Code editor at an optional line and column.

Trust: **not required.**

| Field | Required | Type | Default | Notes |
|-------|----------|------|---------|-------|
| `path` | yes | `string` | — | Workspace-relative file path to open. |
| `line` | no | `number` | — | 1-based line number to reveal after opening. |
| `column` | no | `number` | — | 1-based column number to position the cursor. |
| `range` | no | `string` | — | Line range to select (e.g., "10-20"). |
| `viewColumn` | no | `number` | `-1` | Editor view column to open in (1 = first, 2 = second, etc.). Use -1 for Beside, -2 for Active. Default: -1 (beside the presentation). |
| `preview` | no | `boolean` | `true` | Whether to open as a preview tab. |
| `preserveFocus` | no | `boolean` | `true` | Keep keyboard focus on the presentation (true) or hand it to the editor (false). |

```action
type: file.open
path: src/main.ts
line: 42
label: Open the entry point
```

## editor.highlight

Highlights a range of lines in an already-open file with a configurable style.

Trust: **not required.**

| Field | Required | Type | Default | Notes |
|-------|----------|------|---------|-------|
| `path` | yes | `string` | — | Workspace-relative file path. |
| `lines` | yes | `string` | — | Line range to highlight (e.g., "10-20" or "10"). |
| `color` | no | `string` | — | CSS color for the highlight decoration. |
| `style` | no | `string` | — | Highlight style. One of: `subtle`, `prominent`. |
| `duration` | no | `number` | `0` | Duration in ms (0 = until slide exit). |
| `viewColumn` | no | `number` | `-1` | Editor view column to open in when the file is not already visible (1 = first, 2 = second, etc.). Use -1 for Beside, -2 for Active. Default: -1. |
| `preserveFocus` | no | `boolean` | `true` | Keep keyboard focus on the presentation (true) or hand it to the editor (false). |

```action
type: editor.highlight
path: src/main.ts
lines: 10-20
label: The dispatcher
```

## terminal.run

Runs a shell command in the integrated terminal.

Trust: **required.** Blocked in untrusted workspaces.

| Field | Required | Type | Default | Notes |
|-------|----------|------|---------|-------|
| `command` | yes | `string` | — | Command to execute in the terminal. Can be a plain string or a platform command map object with keys: macos, windows, linux, default. Example: { macos: "open .", windows: "explorer .", default: "xdg-open ." }. Supports placeholders: ${pathSep}, ${home}, ${shell}, ${pathDelimiter}. String params support `{{ENV_VAR}}` interpolation from env declarations. |
| `name` | no | `string` | — | Name for the terminal instance. |
| `background` | no | `boolean` | — | Run in background without waiting for completion. |
| `timeout` | no | `number` | `30000` | Timeout in ms. |
| `clear` | no | `boolean` | — | Clear terminal before execution. |
| `reveal` | no | `boolean` | — | Show the terminal panel. |
| `cwd` | no | `string` | — | Working directory (workspace-relative). Supports `{{ENV_VAR}}` interpolation. |

```action
type: terminal.run
command: npm test
label: Run tests
showCommand: true
```

## debug.start

Starts a debug session using a named launch configuration.

Trust: **required.** Blocked in untrusted workspaces.

| Field | Required | Type | Default | Notes |
|-------|----------|------|---------|-------|
| `configName` | yes | `string` | — | Name of the launch configuration. |
| `workspaceFolder` | no | `string` | — | Workspace folder for multi-root workspaces. |
| `stopOnEntry` | no | `boolean` | — | Stop at the entry point after launch. |

```action
type: debug.start
configName: Launch Extension
label: Start debugging
```

## sequence

Executes multiple actions in order with configurable delay between steps.

Trust: **not required.**

| Field | Required | Type | Default | Notes |
|-------|----------|------|---------|-------|
| `steps` | yes | `array` | — | Non-empty array of action definitions to execute in order. |
| `delay` | no | `number` | `500` | Delay in ms between steps. |
| `stopOnError` | no | `boolean` | `true` | Stop on first failure. |

```action
type: sequence
label: Walk the dispatcher
steps:
  - type: file.open
    path: src/conductor/conductor.ts
  - type: editor.highlight
    path: src/conductor/conductor.ts
    lines: 1-30
```

## vscode.command

Executes an arbitrary VS Code command by ID.

Trust: **required.** Blocked in untrusted workspaces.

| Field | Required | Type | Default | Notes |
|-------|----------|------|---------|-------|
| `id` | yes | `string` | — | VS Code command ID (e.g., "workbench.action.openSettings"). Deckpilot's own commands are what make a deck demo itself: deckPilot.setAppearance (args: light\|dark\|auto\|high\|normal), deckPilot.chooseAppearance, deckPilot.openPreview, deckPilot.openPresentation. |
| `args` | no | `array` | — | Arguments to pass to the command. A string is JSON-parsed first (so args: '{"mode":"dark"}' passes an object), otherwise it is passed through as a single argument. |

```action
type: vscode.command
id: deckPilot.setAppearance
args: dark
label: Dark
```

## wait.condition

Waits until a condition is satisfied or timeout expires. Useful for installer and startup gates in auto-pilot flows.

Trust: **not required.**

| Field | Required | Type | Default | Notes |
|-------|----------|------|---------|-------|
| `condition` | yes | `string` | — | Condition to poll until true. One of: `file.exists`, `port.open`. |
| `path` | no | `string` | — | File path to check when condition=file.exists. Can be relative to workspace/basePath or absolute. |
| `port` | no | `number` | — | TCP port to check when condition=port.open. |
| `host` | no | `string` | `"localhost"` | Host to check when condition=port.open. |
| `message` | no | `string` | — | Progress message logged while waiting. |
| `timeoutMs` | no | `number` | `120000` | Maximum wait time in milliseconds. |
| `pollIntervalMs` | no | `number` | `3000` | Polling interval in milliseconds. |

```action
type: wait.condition
condition: port.open
port: 3000
label: Wait for the dev server
```

## validate.command

Runs a command and validates its exit code and optional output.

Trust: **required.** Blocked in untrusted workspaces.

| Field | Required | Type | Default | Notes |
|-------|----------|------|---------|-------|
| `command` | yes | `string` | — | Command to execute. Can be a plain string or a platform command map object. |
| `expectOutput` | no | `string` | — | Expected substring in command output. |
| `timeout` | no | `number` | `30000` | Timeout in ms. |

```action
type: validate.command
command: docker --version
expectOutput: Docker
```

## validate.fileExists

Validates that a file exists (or is absent).

Trust: **not required.**

| Field | Required | Type | Default | Notes |
|-------|----------|------|---------|-------|
| `path` | yes | `string` | — | Workspace-relative file path to check. |
| `expectMissing` | no | `boolean` | — | When true, expects the file to be absent. |

```action
type: validate.fileExists
path: package.json
```

## validate.port

Validates that a TCP port is open.

Trust: **not required.**

| Field | Required | Type | Default | Notes |
|-------|----------|------|---------|-------|
| `port` | yes | `number` | — | TCP port number to check (1–65535). |
| `host` | no | `string` | `"localhost"` | Host to connect to. |
| `timeout` | no | `number` | `5000` | Connection timeout in ms. |

```action
type: validate.port
port: 3000
```

## browser.open

Opens a URL in a side-by-side WebviewPanel browser.

Trust: **not required.**

| Field | Required | Type | Default | Notes |
|-------|----------|------|---------|-------|
| `url` | yes | `string` | — | URL to open. Must be https://, http://localhost, or http://127.0.0.1. |
| `title` | no | `string` | `"Browser"` | Panel tab title. |
| `column` | no | `number` | `2` | VS Code ViewColumn to open in. Default: 2 (beside presentation). Use -1 for Beside. |

```action
type: browser.open
url: https://example.com
label: Open docs
```

## browser.navigate

Navigates the open browser panel to a new URL. Opens panel if not already open.

Trust: **not required.**

| Field | Required | Type | Default | Notes |
|-------|----------|------|---------|-------|
| `url` | yes | `string` | — | URL to navigate to. Must be https://, http://localhost, or http://127.0.0.1. |

```action
type: browser.navigate
url: https://example.com/docs
```

## When to use what

| Need | Use |
|------|-----|
| Show a file | `file.open` |
| Draw attention to lines | `editor.highlight` (often after `file.open`) |
| Run a command | `terminal.run` |
| Start a debug session | `debug.start` |
| Multi-step demo | `sequence` |
| Toggle a VS Code panel/setting | `vscode.command` |
| Gate a flow on the environment | `validate.*` (inside `sequence.steps`) |
| Pause until a condition holds | `wait.condition` |
| Show a web page beside the slides | `browser.open` / `browser.navigate` |
| Live file/diff/command output **inside the slide** (not a button) | `render:*` directives (see `format.md`) |
