# Deckpilot - GitHub Copilot Instructions

## Project Overview

Deckpilot is a VS Code extension that transforms Markdown-based presentations (`.deck.md` files) into executable narratives with interactive code demonstrations.

## Technology Stack

- **Language**: TypeScript 5.x (strict mode)
- **Platform**: VS Code Extension API 1.85+
- **Parser**: gray-matter (YAML frontmatter), markdown-it (Markdown rendering)
- **Testing**: @vscode/test-electron, Mocha
- **Architecture**: Three-Layer (Webview → Conductor → VS Code API)

## Core Architecture

```
Webview (Presentation UI)
    │ postMessage protocol
    ▼
Conductor Layer (Orchestration)
    │
    ├── Action Registry (executor dispatch)
    ├── State Stack (undo/redo, 50 max snapshots)
    └── Deck Parser (gray-matter + custom action links)
    │
    ▼
VS Code API Layer (window, workspace, debug, terminal)
```

## Repository Layout

This is an npm monorepo (workspaces). The VS Code extension and the web app share a `@cristianormazabal/deckpilot-core` package.

```
packages/
  core/        # @cristianormazabal/deckpilot-core — pure, platform-agnostic
    src/
      models/        # action, deck, slide, env, sidecar, recording, onboarding, snapshot, actionSchema
      parser/        # gray-matter / markdown-it parsing of .deck.md + sidecars
      env/           # env file loaders, resolver, scrubber, expander
      renderer/      # pure renderer pieces: renderDirectiveParser, blockElementRenderer
    dist/            # tsc output (referenced via package.json exports)
  extension/   # VS Code extension source (compiled to /out)
    src/
      extension.ts
      conductor/, actions/, browser/, chat/, commands/,
      providers/, recording/, renderer/ (vscode-coupled), validation/,
      webview/, utils/
  web/         # Vite-based public web app (work in progress)
    src/

test/          # unit + integration tests (stays at repo root)
out/           # compiled extension output (./out/packages/extension/src/extension.js)
```

The root `package.json` is the VS Code extension manifest; it depends on `@cristianormazabal/deckpilot-core` via npm workspaces. Extension code imports shared logic as:

```ts
import { parseDeck } from '@cristianormazabal/deckpilot-core/parser';
import type { Deck } from '@cristianormazabal/deckpilot-core/models/deck';
```

Core MUST NOT import from extension code. If a piece of logic needs `vscode`, `child_process`, or other VS Code-only APIs, it belongs in `packages/extension`.

## Demo and proof videos

For requests to make a video, record a Playwright demo with highlights, turn a
deck into a video, or mix slides and demos with subtitles, read
`.github/skills/proof-video/SKILL.md` and execute it. This applies in Copilot CLI
and VS Code agent chat. Ask only for essential missing details. Deliver MP4 plus
one synchronized SRT for later srt-dubber voiceover; do not require narration
recording, a branch diff, or interactive VS Code recording commands.

This repo can produce an evidence-based demo video — Deckpilot slides + recorded
demo segments + captions — and an agent can do it end to end. It is not covered
here; read `.github/skills/proof-video/SKILL.md` (Quickstart at the top), or ask
for it in chat with the `/proof-video` prompt.

Two entry points worth knowing before you start:

```bash
node proof/check-env.mjs        # what is installed / what is missing, and how to install it
node proof/build.mjs --verify-only   # run every assertion, record nothing (CI-safe)
```

The pipeline lives in `proof/`: `storyboard.yaml` (segment order, slides,
captions) + `slides/*.deck.md` (explanation) + `scenarios/*.mjs` (executable
demos that ASSERT and record) -> `proof.mp4`, `proof.srt`, `evidence.json`.

Outside this repository, `deckpilot skills install` installs the authoring and
video skills, references, and recording templates into `.github/skills`.
The CLI package includes the headless viewer; no sibling checkout is required.
Older generated reports in `proof/` describe historical limitations and are not
the current product capability reference.

Capture surface depends on what the app *is* — web/Electron/TUI are driven and
recorded by Playwright with in-page highlights; a native GUI needs `winapp ui`
(UI Automation) and Windows Graphics Capture. See
`.github/skills/proof-video/references/surfaces-map.md`.

## Key Files

- `packages/extension/src/extension.ts` - Extension entry point
- `packages/extension/src/conductor/conductor.ts` - Main orchestrator
- `packages/extension/src/conductor/stateStack.ts` - Undo/redo management
- `packages/extension/src/actions/registry.ts` - Action executor registry
- `packages/core/src/parser/deckParser.ts` - .deck.md file parser
- `packages/extension/src/webview/webviewProvider.ts` - Presentation UI

## Action Types

- `file.open` - Opens file in editor (no trust required)
- `editor.highlight` - Highlights lines (no trust required)
- `terminal.run` - Runs terminal command (requires Workspace Trust)
- `debug.start` - Starts debug session (requires Workspace Trust)
- `sequence` - Executes multiple actions in order

Actions also run unprompted from slide frontmatter: `onEnter: [...]` is parsed
into `Slide.onEnterActions` (see `core/src/parser/onEnterActions.ts`) and the
Conductor executes them once the slide is visible. Same action schema as buttons,
so they are validated identically by preflight.

## Presentation Commands

Slides drive these through `vscode.command`:

- `deckPilot.setAppearance` — one-click appearance change (args: `light`, `dark`,
  `auto`, `high`, `normal`, or `{style, mode, contrast}`); session-only
- `deckPilot.chooseAppearance` — the Appearance QuickPick
- `deckPilot.openPreview` — the render-only live preview beside the editor
- `deckPilot.openPresentation` — reveals a running deck **without restarting it**;
  `deckPilot.resetPresentation` is the explicit restart
- `deckPilot.closePresentation`, `deckPilot.nextSlide`, `deckPilot.previousSlide`

Editor placement matters while presenting: `file.open` and `editor.highlight`
open beside the deck and keep keyboard focus (`actions/editorPlacement.ts`).
A specific `viewColumn` is an order; the Beside default never moves a tab the
presenter placed.

## Coding Standards

1. **Three-Layer Architecture**: Webview communicates only via postMessage to Conductor
2. **Action Registry**: All actions must go through ActionRegistry, never call VS Code APIs directly from Webview
3. **Stateful Demo Management**: Every navigation/action must capture state snapshot before execution
4. **Test-First**: Write tests before implementation
5. **Presentation-First UX**: Never block presentation flow with modal dialogs

## Message Protocol

Webview → Extension Host:
- `navigate`, `executeAction`, `undo`, `redo`, `close`, `ready`

Extension Host → Webview:
- `slideChanged`, `actionStatusChanged`, `deckLoaded`, `error`, `trustStatusChanged`

## Security Model

- Actions with `requiresTrust: true` blocked in untrusted workspaces
- Use `vscode.workspace.isTrusted` to check trust status
- Show user-friendly error when trust blocks action

## File Conventions

- Presentation files: `*.deck.md`
- Slide delimiter: `---` (horizontal rule)
- Action links: `[Label](action:type?param=value)`
