# Proof video of a VS Code extension

The proof-video skill's reference for extensions. `extension/` is a tiny extension, Counter Sample: one command opens
a counter view (a webview) with **+1** and **Reset**, and a status bar item shows the same count. `proof/` records it
in a real VS Code window between two Deckpilot slides, checks every step, composes a silent MP4 with one SRT for a
later voice-over, and checks the result.

## Run it

Prerequisites: Node 20+, ffmpeg and ffprobe on `PATH`, VS Code (or `@vscode/test-electron`, which downloads it), and
the Deckpilot CLI built from this repository. From the repository root:

```powershell
npm ci
npm run build --workspace @cristianormazabal/deckpilot-cli
cd examples/vscode-extension-video/proof
node build.mjs --verify-only   # every check in VS Code; nothing recorded or composed
node build.mjs                 # record, compose, check: proof/proof.mp4 and proof/proof.srt
```

A VS Code window opens on the desktop while the scenario runs. Set `SRT_DUBBER_PATH` (or put srt-dubber on `PATH`) to
also run the dubbing check; without it, that check is skipped.

## What it shows

- `scenarios/01-counter.mjs` uses the skill's `templates/vscode.mjs`: `launchVsCode()` with
  `extensionDevelopmentPath` (the extension runs from source; pass `vsix` to install a package instead) on a
  throwaway profile, `hideSecondarySideBar()`, `calibrate()` before `startClock()`, `frameWith()` to reach the
  webview, and `highlightIn()` to box elements inside it.
- Each caption's claim is checked inside its step: the count after every click, the status bar, Reset, a
  1600x900 CSS-pixel window (1920x1080 at zoom level 1) and no notification over the window.
- `build.mjs` is `templates/build.mjs` with its scenario list, `CHECKS_DIR` pointing at the skill's templates, the
  dubbing check enabled, and this repository's CLI as the default. After composing it runs `check-timing.mjs`,
  `check-dub.mjs` and `contact-sheets.mjs`, and writes `evidence.json`.

## The run made with this example

2026-12-18, Windows, VS Code 1.144.0, extension loaded from source:

| | result |
|---|---|
| scenario checks | 10 of 10 passed |
| video | 41.03 s at 1920x1080, 30 fps: 9.03 s slide, 23.97 s demo, 8.03 s slide; 6 captions |
| clock | recording started 865 ms after launch; the first 4.71 s (start-up) trimmed |
| Deckpilot validation | ALL PASS, narration PASS for every caption |
| check-timing | PASS: segment starts, caption starts and lengths |
| check-dub | PASS: 4 holds, 1,271 frames where 1,270.7 were expected |
| contact sheets | reviewed at every caption midpoint and at 4 action beats |

The first recording showed VS Code's prompt to open the git repository found in a parent folder: the throwaway
profile lives under `proof/.state/`, inside this repository. `templates/vscode.mjs` now sets
`git.openRepositoryInParentFolders` to `never`, and the scenario checks that no notification covers the window.
