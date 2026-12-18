# Setup — what to install

Run `templates/check-env.mjs` (copied into the target repo's `proof/`) first. It
prints every capability and the exact install command for whatever is missing:

```bash
node proof/check-env.mjs          # human report
node proof/check-env.mjs --json   # machine-readable
```

## Required for every proof video

| what | why | install |
|---|---|---|
| **Node 20+** | harness, CLI, Playwright | `nvm install 20` / the Windows installer |
| **git** | provenance in `evidence.json` | `winget install Git.Git` |
| **ffmpeg + ffprobe** | normalize/concat/caption embed, and every duration measurement | `winget install Gyan.FFmpeg` · `apt-get install ffmpeg` · `brew install ffmpeg` |
| **Playwright + Chromium** | drives web/Electron/TUI surfaces and records them | `npm i -D playwright && npx playwright install chromium` |
| **js-yaml** | the build template reads the storyboard narration rate before recording | `npm i -D js-yaml` |
| **Deckpilot CLI** | renders slide segments + composes the video | see below |

### The Deckpilot CLI

Either works:

```bash
npm i -D @cristianormazabal/deckpilot-cli     # from npm (published, tokenless via OIDC)
npx deckpilot render video storyboard.yaml --out out/
```

or from a checkout:

```bash
node <deckpilot>/packages/cli/bin/deckpilot.js render video storyboard.yaml
```

Install the agent workflow into the project (Copilot CLI and VS Code chat
both discover `.github/skills`):

```bash
npx deckpilot skills install
```

Run the same command after upgrading the CLI. Unchanged files installed by
Deckpilot are updated, including recognized 0.14.4 installs. User-edited or
unrecognized files are refused before any skill files are changed. Keep the
generated `.github/skills/.deckpilot-installed.json` ownership record.

The environment checker runs `--version` using `DECKPILOT_CLI`, the local CLI
package, then `deckpilot` on PATH. It does not infer availability from npm or
require registry access. For a checkout, set `DECKPILOT_CLI` to
`node <deckpilot>/packages/cli/bin/deckpilot.js` (quote paths containing spaces).

The CLI package includes the **render surface** and both agent skills with
their recording templates. Source checkouts can build the complete CLI bundle:

```bash
npm run build --workspace @cristianormazabal/deckpilot-cli
```

Resolution order: `DECKPILOT_RENDER_SURFACE` env var, packaged viewer,
`<repo>/apps/viewer/dist`, then walking up from the storyboard. Chromium and
ffmpeg/ffprobe are still external prerequisites. No srt-dubber installation or
voice recording is needed to produce the silent video and SRT. Only the
optional `check-dub.mjs` runs srt-dubber (`SRT_DUBBER_PATH`, or `srt-dubber` on
`PATH`); without it, that check is skipped.

## Per-surface extras

| if the app under test is… | also install |
|---|---|
| web app | nothing |
| Electron / webview "desktop" app | nothing (Playwright drives it) |
| **VS Code extension** | VS Code: installed, or `VSCODE_EXE`, or `npm i -D @vscode/test-electron` (downloads it); `xvfb-run` on a Linux runner |
| TUI / terminal app | `npm i node-pty ws @xterm/xterm @xterm/addon-fit` |
| **native GUI** (no browser core) | `winget install Microsoft.winappcli` |
| anything needing a live overlay | `highlight-cli` — optional, see below |

### `winapp` (native GUI apps)

```powershell
winget install Microsoft.winappcli
```

This is what makes non-browser desktop apps demoable: `winapp ui` drives them
through UI Automation and records with Windows Graphics Capture. Verified on
Notepad. See `references/surfaces-map.md` → "Native windows".

### `highlight-cli` (optional)

Built separately from `<path-to>/highlighter-cli`. **Not on the critical
path** — highlights are drawn at compose time now, so a recording never needs a
runtime overlay. Still useful for `dim`/`spotlight`, live demos, and screenshots.
Set `WINHIGHLIGHT_EXE` if it is not on PATH.

## Verify the stack works

The cheapest end-to-end check is a real run:

```bash
cd <target-repo>/proof
node build.mjs --verify-only      # runs every assertion, records nothing
```

`--verify-only` is the CI-safe mode: it needs no desktop and no GPU, only the
control/verification half of the stack. If that passes, a full run
(`node build.mjs`) is very likely to work too.

## Windows notes

- `npm` is `npm.cmd`; `execFile` needs the exact name **and** `shell: true`
  (Node 22+ refuses to spawn a `.cmd` otherwise).
- Vite binds `::1` (IPv6 loopback) by default — `127.0.0.1` is refused. Use
  `http://[::1]:PORT/` or `localhost`.
- `drawtext` needs an explicit `fontfile` (fontconfig has no config in a bare
  environment and aborts the whole encode), and a Windows path needs `C\:`
  escaping *and* quoting.
- Vite's `/@fs/` URLs need a separator after the prefix; an absolute POSIX path
  supplies it, a Windows drive path does not. The SPA fallback then returns
  `index.html` with a **200**, which looks like success while nothing loads.
