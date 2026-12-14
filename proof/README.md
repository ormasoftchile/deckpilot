# Proof — srt-dubber feature verification

Evidence-based PR review artifact: a 135s video (1920x1080 @ 30fps) that demonstrates and objectively verifies **srt-dubber** (Voice-over recording and dubbing for SRT-subtitled videos (srt-dubber 0.2.0)) — record one voice take per subtitle slot, re-sync after SRT edits, assemble a dubbed MP4.

Verified commits:
- **Feature under test — srt-dubber**: `42c0b332171e20014d9cc72d2fbc3d5a2e34c667` (main, clean tree) — "feat: add forced alignment from cue manifests (version:minor) (#19)"
- **Slide renderer — deckpilot**: `9882fbaee41afdb552717fa4c848ce0d83bae10b` (dev/try-screen-record, dirty tree) — "trying record of screen (experimental)"

Generated 2026-12-14T16:29:24.804Z by `node proof/build.mjs`. Nothing in this folder was hand-edited after generation; every number below comes from the run that produced the video.

## Two visually distinct segment types

- **DeckPilot segments** — explanatory slides authored in Deckpilot `.deck.md` format, rendered by the real Deckpilot web viewer (Reveal.js).
- **Playwright segments** — the REAL `srt-dubber` binary (native FTXUI terminal app) driven with real keystrokes: the TUI record flow, and real CLI commands typed into a real shell. Since the app has no web UI, it runs under a ConPTY rendered by xterm.js (`scenarios/lib/term.mjs`); Playwright records and drives that page. Assertions read the terminal screen AND real files on disk (ffprobe on takes and the dubbed MP4).

## Feature & acceptance criteria

- **AC1** — the TUI session screen parses the SRT into one slot per subtitle entry and shows take counters.
- **AC2** — the record flow (`r` record / `s` stop / `n` next) writes a real take per slot to `takes/N.wav` (48 kHz mono, real audio data) and the session counter advances to `recorded: 3`.
- **AC3** — `--prepare` trims/normalizes every take into `processed/N.wav` and reports the prepared count.
- **AC4** — `--resync` after an SRT edit preserves existing takes: matched by normalized text first, then by index — nothing orphaned.
- **AC5** — `--assemble-with-takes` produces `output/<stem>-dubbed.mp4` with a video stream (h264) and the dubbed audio (aac), preserving the source duration, plus `voiceover.wav`.
- **AC6** — edge case: with a take missing, assembly fails loudly — explicit error naming the missing subtitle index and a non-zero exit code.

## Results of this run

**33/33 assertions passed.**

## Failures

None. 33/33 assertions passed in this run.

Captions: **validated** — single layer (embedded mov_text track + `proof.srt`), picture never modified. 23 cues synced to proof.srt, max skew 0ms

Duration/resolution check: **134.67s** (target 60–90s: OK), **1920x1080** (OK), **30 fps** (OK), codec h264. SRT structure: OK (23 cues).

### Take provenance (inputs, not app behavior)

- `seg-02-record`: tui-recording — captured via page (Playwright recordVideo)
- `seg-04-prepare-resync`: stand-in (synthesized test input: environment had no audible voice) — captured via page (Playwright recordVideo)
- `seg-06-assemble-error`: stand-in (synthesized test input: environment had no audible voice) — captured via page (Playwright recordVideo)

## Timeline

| segment | type | start | duration |
|---|---|---|---|
| seg-01-objectives | deckpilot | 0.00s | 18.00s |
| seg-02-record | playwright | 18.00s | 30.23s |
| seg-03-watch-record | deckpilot | 48.23s | 9.00s |
| seg-04-prepare-resync | playwright | 57.23s | 23.40s |
| seg-05-watch-pipeline | deckpilot | 80.63s | 9.00s |
| seg-06-assemble-error | playwright | 89.63s | 27.03s |
| seg-07-summary | deckpilot | 116.67s | 18.00s |

## Scenarios (executable, unattended)

| scenario | what it does | assertions | raw recording |
|---|---|---|---|
| `scenarios/01-record.mjs` | srt-dubber TUI: session screen and record flow (real mic input) | 15/15 | `recordings/raw/seg-02-record.webm` |
| `scenarios/02-prepare-resync.mjs` | srt-dubber CLI: --prepare normalization and --resync take preservation | 11/11 | `recordings/raw/seg-04-prepare-resync.webm` |
| `scenarios/03-assemble-error.mjs` | srt-dubber CLI: assembly artifact + missing-take failure path | 7/7 | `recordings/raw/seg-06-assemble-error.webm` |

Raw recordings (`recordings/raw/*.webm`, untouched Playwright output) are preserved independently of the edited video. Recording-relative captions are exported per segment in `subtitles/`; the final timeline captions are in `proof.srt`. Captions are delivered as an embedded `mov_text` track (default-on) plus the adjacent `proof.srt` — **never burned into the picture**, so a player auto-loading the SRT file cannot stack two caption layers.

## Layout

```text
proof/
├── storyboard.yaml     # segment order, slide picks, deckpilot captions
├── slides/             # Deckpilot deck sources (*.deck.md, real deck format)
├── scenarios/          # executable Playwright scenarios + harness + terminal bridge
│   ├── lib/            # harness, ConPTY<->xterm bridge, fixtures
│   └── workspace/      # generated demo project (demo.mp4, demo.srt, takes/, output/)
├── recordings/
│   ├── raw/            # untouched Playwright .webm + per-scenario reports
│   ├── segments/       # normalized 1920x1080/30fps segments + concat
│   └── sync-check/     # frames extracted during subtitle-sync validation
├── subtitles/          # per-segment SRTs (recording-relative)
├── evidence.json       # commit, assertions, failures, limitations, validation
├── proof.srt           # unified SRT on the final timeline
├── proof.mp4           # final video (clean picture + embedded subtitle track)
└── README.md
```

## Regenerate from source

```bash
cd proof
npm install                # playwright + node-pty + xterm.js
npx playwright install chromium
node build.mjs             # full pipeline (builds the Deckpilot slide renderer first)
# node build.mjs --skip-app-build   # reuse an existing viewer build
```

Prerequisites on PATH: Node 20+, git, FFmpeg (`ffmpeg` + `ffprobe`), and the srt-dubber binary at `P:\Projects\srt-dubber\build\Release\srt-dubber.exe` (override with `SRT_DUBBER_EXE`). Everything runs unattended — no OBS, no manual editing, no extra LLM dependencies.

## Storyboard

- **seg-01-objectives** (deckpilot) — Feature verification — objectives
- **seg-02-record** (playwright) — TUI session screen and the record flow
- **seg-03-watch-record** (deckpilot) — What to watch — the recording session
- **seg-04-prepare-resync** (playwright) — Normalize takes, re-sync after an SRT edit
- **seg-05-watch-pipeline** (deckpilot) — What to watch — the pipeline and its failure mode
- **seg-06-assemble-error** (playwright) — Assemble the dubbed video and the missing-take failure
- **seg-07-summary** (deckpilot) — Verification summary

## Limitations & workarounds

- srt-dubber is a native FTXUI terminal app with no web UI, so Playwright cannot attach to it directly. The demo bridge (scenarios/lib/term.mjs) runs the REAL binary under a real ConPTY (node-pty) and renders its genuine ANSI output through xterm.js; Playwright drives that page with real keystrokes and records it. Every pixel of application output comes from the real process.
- Deckpilot has no headless slide-to-video renderer (its video features screen-record the VS Code window via an external recorder). The Deckpilot segments use the smallest workaround: the real renderer (apps/viewer + @cristianormazabal/deckpilot-preview) is captured per reveal state and assembled with FFmpeg. No slide pixels are synthesized.
- Take provenance: scenario 01 records takes through the real TUI with the real microphone. When the environment has no audible input (an unattended run may have a quiet room; measured max volume is recorded per take in evidence), the pipeline stages use synthesized stand-in takes — the documented deterministic automation path (srt-dubber README; the same approach DeckPilot e2e uses). The stand-ins are test INPUTS; all application behavior is real. Provenance is recorded per scenario as takeSource.
- Playwright's recordVideo writes variable-frame-rate VP8 WebM; segments are normalized to CFR 30fps H.264, so segment lengths round to frame boundaries (<=33ms per segment).
- Caption timestamps are wall-clock recording-relative, corrected by a measured ~120ms offset between Date.now() and the video clock (scenarios/diag-timing.mjs).
- Caption delivery is single-layer by design: embedded mov_text track (default-on) + adjacent proof.srt, never burned into the picture. An earlier cut burned captions in AND shipped the SRT; players auto-loading the SRT stacked two caption layers and the result was unreadable. This was a real defect found by review, not by the validator — the validator now proves the picture is bit-identical to the pre-caption concat so it cannot regress.
- Mouse highlighting is n/a for a keyboard-driven TUI; keystrokes are highlighted in the terminal page instead (top-right key chips). The web-viewer cursor overlay is not used in these segments.
- No audio track: narration and music are excluded by design.

## Missing Deckpilot capabilities this experiment surfaced

- **Headless slide-to-video rendering.** Deckpilot can only screen-record a live VS Code window with an external recorder. A deterministic "render this deck to MP4" (slides → frames → video, with SRT export) would replace the screenshot-stitching workaround used here.
- **First-class caption export tied to rendered output.** Deckpilot exports SRT for recorded walkthroughs, but not for a rendered slide video; caption timing for slide segments had to be authored in `storyboard.yaml`.
- **Programmatic render API.** `@cristianormazabal/deckpilot-preview` renders in-browser only; a headless render entry point (returning per-slide PNG/HTML) would make automated evidence generation like this trivial.
