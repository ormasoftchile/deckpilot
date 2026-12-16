# Storyboard schema

`storyboard.yaml` is the composition manifest — the single input to
`deckpilot render video`. It declares WHAT to render, in what order, with which
captions. The composer never guesses: segment order, slide picks, and caption
timing all come from here.

```yaml
meta:
  title: srt-dubber — Feature Verification
  feature: Voice-over recording and dubbing for SRT-subtitled videos
  app_under_test: srt-dubber.exe — native FTXUI TUI + CLI
  resolution: 1920x1080
  fps: 30
  audio: none                        # narration/music excluded by design
  duration_target_sec: [60, 90]      # validated at compose time
  narration_words_per_second: 2.3   # positive finite number; default 2.3

segments:
  # --- Deckpilot slides: explanation (rendered headlessly) ---
  - id: seg-01-objectives
    type: deckpilot
    title: Feature verification — objectives
    deck: slides/01-objectives.deck.md   # path relative to the storyboard
    slides: [0, 1]                       # 0-based slide indices, in order
    slide_duration: 9                    # hold per slide (seconds) — see below
    theme: dark                          # dark | light (default dark)
    captions:
      - slide: 0                         # anchor to a slide, NOT a timestamp
        text: "Feature verification: srt-dubber voice-over dubbing."
      - slide: 1
        delay: 0.25                      # optional; default 0.25s after settling
        text: "Record, re-sync, assemble — asserted end to end."

  # --- Demo segment: the app under test, recorded by the harness ---
  - id: seg-02-record
    type: demo
    title: TUI session screen and the record flow
    package: segments/seg-02-record      # segment package directory
```

## Segment types

**`type: deckpilot`** — a slide slice rendered headlessly from a `.deck.md`
through the real `@deckpilot/preview` surface (Reveal.js + Triton diagrams).
Timing is *deterministic*: the renderer makes the storyboard timings true.

**`type: demo`** — an externally recorded application demonstration. The
recording harness (`templates/harness.mjs`) produces a **segment package**:

```text
segments/<id>/
├── <id>.webm|.mp4   the recording (Playwright, winapp, or screen capture)
├── <id>.srt         captions on THIS segment's video timeline
└── report.json      assertions, facts, provenance (takeSource, captureSource)
```

`.webm` comes from Playwright's `recordVideo`; `.mp4` from `winapp ui record`
or ffmpeg screen capture. All three are accepted.

Demo captions are *measured* at runtime (nobody can know when a click lands);
the SRT in the package is already on the video's timeline.

## Caption anchoring — use `slide:`, not `at:`

`captions[].slide` is the zero-based **position within this segment's `slides`
list**, not the slide index in the source deck. For example, render deck slide
2 alone but anchor its caption at segment position 0:

```yaml
slides: [2]
captions:
  - slide: 0
    text: "This caption belongs to deck slide two."
```

```yaml
captions:
  - slide: 1        # <- the slide this caption belongs to
    delay: 0.25     # <- seconds after that slide's reveal has settled
    text: "…"
  - at: 12.5        # absolute seconds from segment start; only for cues that
    text: "…"       #   are NOT tied to a slide
```

`slide:` starts the cue when that slide **actually settles** — measured during
render, not guessed. This is not cosmetic: a hardcoded `at: 3.5` was chosen to
clear the worst-case reveal, so on a slide that settled in 0.5s the caption sat
silent for 3 seconds. Anchored, the same cue starts at 0.75s.

A caption that names a slide that has no timing **throws** rather than guessing.
A cue runs until the next one takes over (or the segment ends), so it covers the
slide rather than clipping out early.

## `slide_duration` and readability

`slide_duration` is the hold per slide. Three constraints interact:

- **Reveal pacing** guarantees the fully-revealed state at least **65%** of it
  (`packages/render/src/capture.ts`, `SETTLE_FRACTION`). A slide with many
  fragment steps must not spend its whole life mid-reveal.
- **The readability gate** fails the build above **3.5 words per settled
  second** (~210 wpm), measured against the settle times the renderer actually
  produced.
- **The narration gate** requires full caption speech time plus measured
  reveal time: `sum(caption words) / narration_words_per_second + reveal_sec`.
  This applies to both slide-anchored and absolute captions on the slide.
  A 30-word caption at 2.3 words/sec with a 0.5s reveal needs 13.544s:
  13.0s fails, 13.6s passes. The CLI prints the required duration. Individual
  cues must also pass the speech budget below; a late caption delay can still
  leave insufficient time.

So the real budget is words vs `slide_duration`. A slide with 40 words needs
roughly 12s; a 9s slide should carry ~15-20 words. Slides are **signposts** —
the detail belongs in `evidence.json` and `README.md`, which the slide points at.

`meta.duration_target_sec` is the total-length target. `duration_target` is
accepted as an alias.

## Narration rate and dubbing

`meta.narration_words_per_second` defaults to **2.3**. The build template reads
the YAML before starting scenarios and sets
`DECKPILOT_NARRATION_WORDS_PER_SECOND` for the harness. Install `js-yaml` with
`npm i -D js-yaml` when using that template. Standalone scenarios can pass the
same value as `new ScenarioRunner({ id, rootDir, narrationWordsPerSecond: 2.3 })`;
keep it aligned with the storyboard.

srt-dubber starts each take at the cue's start and allows at most **8% speedup**.
Overflow inserts frozen-frame holds and shifts later speech. The narration
gate therefore requires cue length >= `words / rate / 1.08`. At 20 words and
2.3 words/sec, the minimum is 8.052s: 7.9s fails, 8.1s passes. Capture pacing
waits the **full** 8.696s, never the sped-up minimum, before the next step,
caption, or recording stop. `rec.step(text, action)` runs its action during
its own caption, after the previous caption has finished. Standalone `cap()`
still paces subsequent visual actions and highlights. The harness reserves the
250ms caption-cut gap. Normal raw locator, keyboard, mouse, and frame actions
on the returned page are paced automatically; do not bypass it with a separate
unpaced Playwright page. No author-chosen sleeps are required for speech.

## Timing contracts (do not re-derive)

- **Capture-side** (harness): wall-clock events → video-timeline cues via
  `cuesFromEvents()` with the measured clock offset. This is the only place
  capture-side sync can live — the recorder knows when things happened.
- **Compose-side** (CLI): each segment's cues are shifted by
  `Σ measured durations of preceding segments`. Durations are measured AFTER
  VFR→CFR normalization (rounding is ≤33ms per segment; planned durations drift
  cumulatively). Nothing else computes timing.
- **Caption discipline:** prompt captions just before their action; result
  captions only after the claimed state is on screen and asserted. Write one
  whole-step prompt instead of several tiny imperative cues. Each demo cue
  covers the entire step until the next caption minus 250ms; the final cue
  covers to recording end. There is no five-second cap or overlap-producing
  dwell floor. The narration queue enforces speech time automatically.

## Compose-time highlights

`rec.addHighlight({x, y, width, height, start, end, label})` declares a box to
be drawn **during composition** (`templates/highlight-compose.mjs`), from the
rect `winapp ui inspect` reported. Times are recording-relative.

This is deliberate: a runtime overlay is a separate topmost window and is
invisible to Windows Graphics Capture, so painting one forces a BitBlt screen
scrape — which loses occlusion-proofing exactly when you highlight. Composing
keeps the recording clean and makes the highlight deterministic.

The rect is in **capture** pixels, and the highlight is drawn before
normalization for exactly that reason.

## Validation (runs at compose; exits non-zero on failure)

- duration within `duration_target_sec`
- 1920x1080, 30fps
- picture unmodified (video stream md5 == pre-caption concat; single caption
  layer cannot regress into burn-in)
- subtitle track present, `mov_text`, default-on
- every embedded cue matches the unified SRT (count, timestamps ≤120ms skew,
  text) — the SRT timestamps are the sync contract
- SRT structure: cues ordered, non-overlapping, within bounds
- **slide readability** — words per settled second ≤ 3.5
- **narration** - every final composed cue lasts at least `words / rate / 1.08`,
  and every slide covers full speech plus measured reveal time. This gate is
  separate from readability. The CLI prints each cue's start/end, word count,
  spoken seconds, minimum seconds, and PASS/FAIL. `validation.narration` must
  be true; `narration.cues` and `narration.slides` retain all measurements.

`render-report.json` records all measurements; nothing is summarized away.
