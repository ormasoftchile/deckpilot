# Capture surfaces map (Deckpilot)

The trap this map prevents: recording the WRONG surface. A beautiful video
exercising a code path the change doesn't touch verifies nothing. The change's
location decides the demo's capture surface.

| change lives in | record via | notes |
|---|---|---|
| `packages/preview`, `apps/viewer` | web viewer capture — Playwright drives the built `apps/viewer` (the real `@deckpilot/preview` → Reveal.js + Triton surface) | proven in the WP0 spike; `packages/render/src/capture.ts` is the production loop |
| `packages/extension/src/webview/*` (VS Code presentation webview) | `packages/web` — a browser replica of the VS Code webview reusing `presentation.js` | the viewer is a DIFFERENT codepath; don't demo webview changes on the viewer |
| `packages/core` parser/renderer | either surface (both consume core) | pick the one users see for the affected feature |
| extension host / commands / webviews (the VS Code extension) | a real VS Code window — `templates/vscode.mjs` drives and records it through Playwright's Electron support, with the extension loaded from source or a VSIX | see "VS Code extensions" below; verified on `examples/vscode-extension-video`, not yet on Deckpilot's own extension |
| recorder (`recording/*`, gdigrab pipeline) | not capturable by Playwright today | it captures the screen itself; drive it through the extension above or a CLI entry, and state what was not shown |
| `packages/cli` / `packages/render` | terminal bridge (templates/term.mjs) — drive the CLI in a real ConPTY shell | same path as native TUI apps |

## The render surface for `deckpilot render video`

The headless slide renderer (`packages/render/src/capture.ts`) drives the built
`apps/viewer` (its `dist/`). Resolution order:

1. `DECKPILOT_RENDER_SURFACE` env var
2. `<repo>/apps/viewer/dist` (monorepo layout, resolved from the CLI package)
3. walk up from the storyboard directory looking for `apps/viewer/dist`

Build it first: `npm run --workspace @deckpilot/viewer build`. The command
fails with guidance when the surface is missing — same contract as
ffmpeg-on-PATH.

## Native TUI apps (the srt-dubber case)

A native terminal app has no web UI; Playwright cannot attach. The bridge
(`templates/term.mjs`) runs the real binary under a real ConPTY (node-pty) and
renders its genuine ANSI output through xterm.js; Playwright drives the page
with real keystrokes and records it. Assertions read the xterm buffer (what the
app actually drew) PLUS real files on disk. Every pixel of application output
comes from the real process.

Dependencies: `npm i ws node-pty @xterm/xterm @xterm/addon-fit` in the target
repo. node-pty builds natively (VS Build Tools on Windows, gcc on Linux).

## VS Code extensions (a real VS Code window)

An extension's UI (commands, webviews, tree views, the status bar) exists only
inside VS Code, so record it there. VS Code is an Electron app: Playwright's
`_electron` drives and records the real window, and `rec.highlight()` paints
into it like any page. `templates/vscode.mjs` (copy it into `scenarios/lib/`,
next to `harness.mjs`) adds what VS Code needs:

```js
import { VsCodeRunner, frameWith, highlightIn } from './lib/vscode.mjs';

const rec = new VsCodeRunner({ id, rootDir: PROOF });
const page = await rec.launchVsCode({
  profileDir: path.join(PROOF, '.state', 'vscode-profile'), // deleted and recreated
  extensionDevelopmentPath: EXTENSION,                      // or vsix: 'my-extension.vsix'
});
rec.check('No empty side bar on the right', 0, await rec.hideSecondarySideBar());
await rec.calibrate();     // before startClock(): fixes where the recording starts
await rec.startClock();
await rec.step('Open the counter view.', async () => {
  // ... run the command ...
  const view = await frameWith(page, '#count');      // webviews are nested iframes
  await highlightIn(rec, view.locator('#count'));    // boxed in main-frame pixels
});
```

- **Which VS Code:** `VSCODE_EXE`, else an installed VS Code, else
  `@vscode/test-electron` downloads `VSCODE_VERSION` (default `stable`). On a
  Linux runner, run the build under `xvfb-run`.
- **Window:** 1920x1080 at `window.zoomLevel: 1` gives 1600x900 CSS pixels,
  1.2 device pixels each: text stays readable at 1080p. The example asserts the
  CSS viewport before recording.
- **`RECORDING_SETTINGS`** (your `settings` are merged over them): no welcome
  page, tips, telemetry, update or git-repository prompts, no AI chat side bar,
  and VS Code's own file dialogs, because a native dialog is a separate window
  the recording does not see.
- **Clock:** Electron's recording starts at the first painted frame, which
  varied from 130 ms to 2.75 s after launch. `calibrate()` shows a red marker at
  a known time; `finish()` finds it in the recording and trims from that
  measurement.
- **Sections that open by default** (a problems list, say): `keepClosed(frame,
  selector)` closes them before they are painted; `allowOpen(frame, true)` for
  a deliberate look, declared with `rec.fact('frameCheckAllowSec', [[start,
  end]])` so `check-frames.mjs` accepts those frames.
- **Debugging:** `rec.windowShot(file)` saves the whole window;
  `page.screenshot()` keeps only its top-left part at zoom levels above 0.

Verified on VS Code 1.144 on Windows: `examples/vscode-extension-video` (an
extension loaded from source) and a webview-based designer installed from a
VSIX. Pitfalls: `references/pitfalls.md` → "VS Code".

## Pointing the viewer at the right thing (highlights)

A caption saying "watch the counter" is not enough — the viewer has to find it.
The harness can draw a highlight border over the recorded page:

```js
await rec.cap('The recorded: counter starts at zero.');   // caption BEFORE the beat
await rec.highlightTerm(/recorded:\s*\d+/, { hold: 2400, label: 'take counters' });
```

- `rec.highlight(target, opts)` — `target` is a CSS selector or a `{x,y,width,height}`
  viewport rect. Use for web UIs.
- `rec.highlightTerm(pattern, opts)` — matches a run of terminal text and boxes
  exactly that substring. Use for TUI apps driven through `term.mjs`.
- `opts`: `hold` (ms visible, default 2500; `0` returns immediately with a
  `clear()` handle), `color`, `label` (chip above the box), `pulse`.

The box is `pointer-events: none`, so it cannot affect the interactions being
driven or the DOM state being asserted on — that is what makes it safe in a
*proof* scenario and not just a demo.

Two pitfalls, both hit in practice:

1. **The stylesheet is not installed on the terminal path.** `launch()` runs
   `CURSOR_JS` (cursor + ripple + hover) but `launchTerm()` deliberately does
   not — a keyboard-driven TUI needs no mouse cursor. Any CSS-class overlay is
   therefore invisible on terminal segments unless the styles are injected
   separately. `highlight()` calls `_ensureOverlayStyles()` itself; do the same
   for any new overlay.
2. **Box the match, not the row.** A bordered TUI has box-drawing characters
   (non-whitespace) at both edges of every line, so "trim to the row's
   non-blank text" still spans the full terminal width. Resolve the matched
   substring to a DOM range and use its rect.

Scenarios/diag-highlight.mjs asserts both (box visible, box narrower than 40%
of the terminal). Run it after touching the harness.

**Constraint:** the overlay lives inside the Playwright page, so it paints over
web UIs and over the xterm.js terminal page — but not over a native window
captured by an external recorder (e.g. screen-recording VS Code itself). For
those, highlights must be composited in FFmpeg during the edit.

## Native windows (what Playwright cannot see)

Playwright only reaches web content it owns. A Win32/Qt/Java window has no page
to inject into, so the in-page overlay above cannot paint on it, and
`recordVideo` cannot see it at all.

For those, use Microsoft's **`winapp ui`** for control, verification and
capture, and draw emphasis at COMPOSE time.

| target | drive + verify | record | highlight |
|---|---|---|---|
| web page | Playwright | `recordVideo` | `rec.highlight()` in-page |
| xterm terminal | `type`/`key`/`expectTerm` | `recordVideo` | `rec.highlightTerm()` in-page |
| Electron (VS Code) | Playwright `_electron` / CDP (`templates/vscode.mjs`) | `recordVideo` | `rec.highlight()` in-page |
| **native GUI** | **`rec.uiAct()` (winapp)** | **`winapp ui record` (WGC)** | **`rec.addHighlight()` at compose** |

### Control and verification: `winapp ui`

`winget install Microsoft.winappcli`. `winapp ui` drives Windows UI Automation
from the command line: `inspect`/`search` give a real UIA tree (selectors,
control types, names, values, states, rects); `invoke`/`set-value`/`click`/
`send-keys` drive it; `get-value`/`get-property`/`wait-for` read and await it.

The rule that matters: **an action and its expected effect are one primitive.**

```js
await rec.uiAct('AC2 Save commits the take', {
  window: 'MyApp',
  action: { invoke: 'Name=Save' },
  expect: { element: 'Status', toBe: '3 takes recorded' },
  notAlready: true,
  timeoutMs: 8000,
});
```

- `action` is `{ invoke } | { click } | { setValue: [sel, text] } |
  { sendKeys: [sel, keys] }`.
- `expect` is `{ element, toBe, contains?, property? } | { element } |
  { element, gone }`.
- The expectation is awaited with `wait-for`, then the state is **read back** and
  recorded as the assertion's `actual` — never "it passed".
- `notAlready: true` is not optional in a demo. If the expected state already
  holds before acting, the action cannot be credited with producing it — a stale
  post-condition otherwise passes instantly and proves nothing.
- It records the assertion and continues by default, because a failed step must
  still leave a video and a report behind. `strict: true` throws instead.

Also `rec.uiRead()`, `rec.uiWait()`, `rec.uiExists()`, `rec.uiInspect()`.

### Capture: `winapp ui record`, and why not a runtime overlay

`winapp ui record <selector> -a <app> --frames --json --output x.mp4` records a
window or an element region with **Windows Graphics Capture** — occlusion-proof,
unlike a BitBlt screen scrape. `--frames` writes `x.frames/` with `manifest.json`
and `frames.ndjson` (every sample indexed with `elapsedMs`/`mediaTimeMs`, images
deduped via a `changed` flag).

A selector that matches nothing fails immediately (`element_not_found`) rather
than silently recording the whole window.

**Do not paint a highlight as a runtime overlay window.** A topmost overlay is
invisible to WGC, so getting it into the footage forces `--capture-screen`
(BitBlt) — which throws away occlusion-proofing exactly when you highlight.
Verified both ways: with `--capture-screen` the overlay appears but so does
whatever window is parked on top; without it the overlay is absent entirely.

### Highlight at compose instead

`winapp ui inspect` gives the exact rect, so the highlight becomes data:

```js
rec.addHighlight({ x, y, width, height, start: 0.2, end: 4.0,
                   label: 'status text', color: '38BDF8' });
```

`build.mjs` draws it during composition (`lib/highlight-compose.mjs`). That keeps
the recording occlusion-proof, makes the highlight deterministic across runs, and
lets the storyboard carry the beats instead of racing an overlay's timing.

The trade: highlights cannot react to live state. For a scripted demo you know
the beats in advance — and `wait-for` tells you *when* a state changed, so you
can place the highlight at the measured timestamp rather than guessing.

`highlight-cli` stays available for surfaces `winapp` does not cover and for
`dim`/`spotlight`. It is not on the native path's critical chain.

### Gotchas (all hit in practice)

1. **Selector goes BEFORE options**: `winapp ui invoke <sel> -a <app> --json`.
   Placed after `--output` it silently records the whole window instead of failing.
2. **Never truncate winapp's stdout** (`Select-Object -First`, `head`). It kills
   the process mid-recording and looks like a tool failure.
3. **Existing output files are rejected** — use fresh names or `--overwrite`.
4. **`search` matches names, not control types**; use `--type Document`.
5. **Input verbs need an interactive desktop** (`no_interactive_desktop`); the UIA
   verbs (`invoke`, `set-value`, `get-value`, `wait-for`) work headless — prefer
   them in CI.
6. `wait-for` **polls at 100ms**. Persistent end states are safe; a transient
   effect can be missed.
7. `drawtext` needs an explicit `fontfile` (fontconfig has no config in a bare
   environment and aborts the whole encode), and a Windows path needs `C\:`
   escaping *and* quoting or ffmpeg's filter parser rejects it.


## What "the demo must show" means

The demo segment must show the app's own UI as a user sees it — its chrome, its
fonts, its colors. If the demo could be mistaken for the explanation slides,
the alternation is pointless (this was the first experiment's failure: both
segment types rendered through DeckPilot chrome and the storyboard's rhythm
became invisible).
