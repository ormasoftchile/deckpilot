---
name: proof-video
description: 'Create a demo video mixing slide decks and Playwright recordings with highlighting rectangles and synchronized SRT subtitles for later voiceover with srt-dubber. Use for "make a video", "record a demo video", "turn this deck into a video", "mix slides and demos", "video and subtitles", proof videos, evidence videos, and verification demos. Works in Copilot CLI and VS Code agent chat.'
---

# Proof Video

## Ordinary demo requests: deliver the video

This workflow works in Copilot CLI and VS Code agent chat using terminal tools;
it does not require VS Code presentation commands. An ordinary demo does not
require a code change, branch diff, or bug fix. Do not send the user to the
interactive Auto-Record or Record Narration commands. No voice or narration recording is required.
Deliver a silent MP4 and one synchronized SRT for later voiceover in srt-dubber.

1. Use the supplied deck, app URL or launch command, prior conversation, and
  requested demonstration. Ask only for essential missing details: which app
  or deck if ambiguous, which workflow to demonstrate if not inferable, or
  access that genuinely blocks execution. Never request passwords or tokens
  in chat. Default to English, 1920x1080 at 30 fps, roughly 60-90 seconds,
  and concise explanatory slides. State assumptions and proceed; do not make
  the user design the pipeline or repeat information already supplied. For a
  long demo (several features, minutes rather than seconds), list the topics
  in order and agree on them before recording: a list is cheaper to change
  than a recording.
2. Plan one common narrative across explanation and demonstration. Preserve a
  supplied deck; choose its relevant slides without rewriting it unless asked.
  If no deck was supplied, author concise `.deck.md` slides. Use the adjacent
  `deckpilot-authoring` skill for syntax. Reuse supplied narration cues as the
  narrative source, mapping them into storyboard captions; the renderer does
  not automatically import sidecar narration. Keep subtitle prose natural to
  speak aloud, with enough reading and future voiceover time. Default to
  `meta.narration_words_per_second: 2.3`. The harness enforces full spoken
  time before the next step or recording stop. Actions inside `rec.step()`
  run during their caption; standalone `cap()` retains its paced behavior.
3. Use the existing Playwright demo workflow, not a mock UI. Reuse working
  scenarios when available. Bundle each recording and its segment-relative
  SRT as described in `references/storyboard-schema.md`. Use
  `templates/harness.mjs` when a recorder is needed: `rec.highlight()` paints
  rectangles inside the recorded page. Highlight the control or result being
  discussed, verify the expected visible result, then describe it. Never
  synthesize demo results or use slide screenshots as the app demonstration.
4. Interleave those packages and slide segments in `storyboard.yaml`, with
  slide captions anchored using `slide:`. Follow the workflow below to render
  and compose. Derive checks from the requested demo, not a branch diff; the
  diff-based step below applies only to proof-of-change requests. Run the
  actual commands, repair failures, and continue until outputs exist. Do not
  stop at a plan, sample prompt, or instructions for the user to run.
5. Inspect frames at slide, demo, highlight, and caption boundaries. Check the
  report, subtitle order and bounds, actual video duration, and visible
  caption/action agreement. Embedded-track/SRT equality alone does not prove
  agreement with UI actions. Deliver links to `proof.mp4`, `proof.srt`, the
  report, and the regeneration command. Leave captions removable, not burned
  in. The MP4 and SRT are the handoff to srt-dubber; dubbing is a later task
  unless explicitly requested. Report concrete blockers and failed checks.

## Proof-of-change requests

Turn a change into **claims + evidence + presentation**. The diff becomes
acceptance criteria (claims); executable scenarios exercise the REAL system and
record what happened (evidence); the video presents that evidence. The
trustworthy artifact is `evidence/` + raw recordings + re-runnable scenarios —
a reviewer can re-execute and get the same verdict. The MP4 is the presentation,
not the proof.

## Quickstart

```bash
# 1. what is installed / what is missing (exact install commands)
node proof/check-env.mjs                    # templates/check-env.mjs

# 2. wire the target repo
#    proof/build.mjs  proof/scenarios/  proof/slides/  proof/storyboard.yaml
#    (copy from templates/ — see "Deliverables" below)

# 3. verify without recording anything (CI-safe, needs no desktop)
node build.mjs --verify-only
node build.mjs --verify-only --only <name>  # one scenario, while you write it

# 4. make the video: record, compose, then run build.mjs's CHECKS
#    (check-timing.mjs, contact-sheets.mjs; check-frames.mjs, check-dub.mjs)
node build.mjs
#    or, if you already have segment packages:
npx @cristianormazabal/deckpilot-cli render video storyboard.yaml --out out/
```

Dependencies and per-surface extras: `references/setup.md`. If you do nothing
else, read that first — most "it doesn't work" reports are a missing ffmpeg,
Playwright Chromium, or the render surface.

**Which path you take depends entirely on what the app is** — see
`references/surfaces-map.md`. The short version: if it has a browser core
(web, Electron, a webview), Playwright drives and records it and `rec.highlight()`
paints into the video (a VS Code extension: in a real VS Code window, with
`templates/vscode.mjs`). If it does not (Win32/Qt/Java), use `winapp ui` to drive
and verify it, record with Windows Graphics Capture, and draw highlights at
compose time.

## Workflow

1. **Derive acceptance criteria from the change.** Inspect the branch diff vs
   base and the running app. Each AC must be objectively checkable — a file on
   disk, a DOM/terminal state, an exit code, an ffprobe measurement. Write them
   into the storyboard `meta`. If the repo has no pending changes, pick an
   existing feature and say so in the report.
2. **Pick the capture surface** for the app under test (see
   `references/surfaces-map.md` for Deckpilot's map; the same question applies
   to any app — a demo must record the surface the change actually affects).
   The capture **source** is part of that decision: Playwright's `recordVideo`
   records the page compositor, so anything painted outside a page - a native
   window, or an OS-level highlight overlay - is **invisible** to it. For a
   native GUI app use `winapp ui` to drive, verify and record: it captures with
   Windows Graphics Capture, which is occlusion-proof (a BitBlt screen scrape
   records whatever is on top instead of the app). The segment package contract
   is identical either way. For a VS Code extension use `templates/vscode.mjs`:
   a real VS Code on a throwaway profile, the extension loaded from source or a
   VSIX, recorded through Playwright's Electron support (see
   `references/surfaces-map.md` → "VS Code extensions";
   `examples/vscode-extension-video` in the Deckpilot repository runs it end to end).
3. **Write `storyboard.yaml`** (see `references/storyboard-schema.md`).
   Alternate explanation segments (Deckpilot slides) and demo segments (the app
   under test). The two MUST be visually unmistakable - Deckpilot slides look
   like Deckpilot slides; the demo shows the app's own UI.

   Two things get this wrong constantly:
   - **Anchor captions to slides** (`- slide: 1`), not timestamps. A hardcoded
     `at:` had to clear the worst-case reveal, so captions sat silent for ~3s
     after the content was already readable. `slide:` starts the cue when that
     slide actually settles.
   - **Slides are signposts.** The readability gate fails the build above 3.5
     words per settled second (~210 wpm). A 9s slide should carry ~15-20 words;
     the detail belongs in `evidence.json`/`README.md`.
4. **Write demo scenarios** from `templates/`. Each scenario runs the real app,
   establishes deterministic initial conditions, exercises the feature,
   asserts behavior (UI AND artifacts), records video, and emits a **segment
  package**. Use `await rec.step(text, async () => { ... })` for demo steps:
  it waits for previous speech, starts this caption, and runs its action at
  once. Assert the visible result inside the action. Use standalone `cap()`
  for result captions after assertions; it keeps its narration barrier. Write
  one whole-step prompt, not several tiny imperative cues. The caption stays
  through the action until the next caption (minus a 250ms gap); no five-second
  cap applies. Use the harness-returned page for raw Playwright interactions;
  its locators, keyboard, mouse, and frame actions share the narration queue.
  Do not add guessed sleeps to make speech fit: the harness handles pacing.
  After launch and an explicit ready-state assertion, call `await rec.startClock()`
  before the first caption or highlight. It removes the loading prefix from
  the video and shifts the SRT by the same amount, preserving the raw capture.
  `rec.launch({ url, setup, contextOptions })` runs
  `setup({ page, context })` before the first navigation; install routes there.
  Pass context options such as `storageState` for deterministic initial state.
  When a caption names a specific control or value, box it with `rec.highlight()` /
   `rec.highlightTerm()` — a caption alone does not direct the eye (see
   `references/surfaces-map.md`). For page highlights, use
   `labelPosition: 'inside' | 'below' | 'auto'` (default `auto`). Auto keeps
   the label within the viewport and away from other highlight boxes and
   labels; if no position fits, it hides the label rather than overlapping.
   Auto tries inside the box first, which covers a small target (a button, a
   status bar item): pass `'below'`, or no label. Keep results and labels
   above the bottom ~15% of the frame, where players draw subtitles.
   For a native window, drive it with
   `rec.uiAct(name, { action, expect, notAlready: true })` - it sends the input
   **and** blocks until the app's own state matches, then reads it back. Bare
   input is deliberately not exposed: an action and its expected effect are one
   step, or a demo plays correctly and proves nothing. Declare emphasis with
   `rec.addHighlight(...)`, drawn at COMPOSE time from the rect `winapp ui
   inspect` reported - do not paint a runtime overlay, which would cost you
   occlusion-proof capture.
5. **Run scenarios. Watch one raw recording** before composing. Fix brittleness
   against real output — never adjust expectations to match a wrong run.
   Explore before scripting: `node build.mjs --verify-only --only <name>` runs
   one scenario without recording, and a screenshot (`rec.windowShot()` in
   VS Code) shows what the app really drew. When the product itself misbehaves
   on camera, route the demo around it and list the defect in the report;
   never hide it.
6. **Compose**: `deckpilot render video storyboard.yaml` (from the Deckpilot
   repo: `node packages/cli/bin/deckpilot.js render video <storyboard>`, or the
   installed `deckpilot` on PATH). It renders Deckpilot segments headlessly,
   ingests demo packages, composes, embeds captions, validates. `build.mjs`
   then runs its `CHECKS` on the composed video: `check-timing.mjs` re-derives
   every segment and caption start from the outputs; `check-frames.mjs` fails
   frames that show a state that must not be on screen; `check-dub.mjs` proves
   dubbing keeps every frame.
7. **Watchability check — mandatory.** Extract frames at caption midpoints and
   action beats and LOOK at them (you can read images). Every automated
   invariant can pass while the video reads badly; the frame check is what
   catches caption/scene mismatches and stacking. `contact-sheets.mjs` stamps
   each caption on its midpoint frame, four to a sheet; add action beats with
   `--at <seconds,...>`, since menus and popups close before the midpoint.
8. **Report**: what worked, what failed (never concealed), workarounds used,
   product defects the demo routed around, and missing product capabilities
   surfaced.

## Hard rules (learned the hard way — see references/pitfalls.md)

- **Single caption layer.** Never burn captions into the picture AND ship an
  SRT beside the video — players auto-load the SRT and stack two layers.
- **Caption discipline.** Start prompts with their action using `rec.step()`; result captions
  only after the claimed state is asserted. Cues never overlap (overlapping
  SRT cues make libass stack them out of position). Keep prompts whole-step.
- **Narration fitness is not readability.** srt-dubber starts a take at the
  cue start and allows at most 8% speedup; overflow inserts frozen-frame holds
  and shifts later speech. Every cue must last at least
  `words / narration_words_per_second / 1.08`. Capture waits full spoken time,
  never the sped-up minimum. Slides must cover full speech plus measured reveal
  time; lengthen the slide when the CLI prints a required duration. Check every
  per-cue narration PASS/FAIL row and `validation.narration` in the report.
- **Assert artifacts, not pixels.** ffprobe the produced MP4, stat the files,
  check exit codes. UI text can lie; files don't.
- **Record provenance.** Synthesized test inputs (fixture audio, generated
  videos) are legitimate INPUTS — label them (e.g. `takeSource` in evidence).
  Never let a fixture masquerade as a real capture.
- **Measure, don't assume.** Probe durations after normalization; measure
  reveal step counts instead of counting DOM nodes; calibrate timing against
  the video clock when it matters.
- **Never conceal failures.** The summary (slide/report) is generated from
  actual results. A failed run must show FAILED, not a plausible story.
- **Deterministic initial conditions.** Reset workspaces between runs; stale
  state silently changes results.

## Deliverables (in the target repo)

```text
proof/
├── check-env.mjs        # reports missing deps + exact install commands
├── build.mjs            # the regeneration command: scenarios, compose, CHECKS
├── check-timing.mjs     # checks of the composed video (templates/): timing,
├── check-frames.mjs     #   a state that must not be on screen,
├── check-dub.mjs        #   dubbing keeps every frame (needs srt-dubber)
├── contact-sheets.mjs   # frames to look at: caption midpoints + action beats
├── storyboard.yaml      # segment order, slides, authored captions
├── slides/              # Deckpilot .deck.md sources (explanation)
├── scenarios/           # executable demo scenarios + harness (templates/)
│   └── lib/             # harness.mjs, term.mjs, winapp.mjs, vscode.mjs
├── segments/<id>/       # segment packages: <id>.webm|mp4 + <id>.srt + report.json
├── recordings/raw/      # untouched Playwright/winapp captures
├── subtitles/           # per-segment SRTs
├── proof.mp4            # the video (name is storyboard-scoped, see build.mjs)
├── proof.srt            # unified captions on the final timeline
├── evidence.json        # commit, assertions, failures, provenance, validation
└── README.md            # results, failures, limitations, regen command
```

The single regeneration command: `node build.mjs` (runs every scenario,
composes, then runs the checks). `node build.mjs --verify-only` runs every assertion and records
nothing - that is the CI-safe mode and the fastest way to prove the stack works;
add `--only <name>` for one scenario. `build.mjs` writes `evidence.json` on
passing and failing runs alike.
`--storyboard <file>` renders a second video from the same directory; outputs
are named after the storyboard so several can coexist.

## CI (after the first human-quality run)

Same command on every PR: copy `templates/ci-github.yml` or
`templates/ci-azure-pipelines.yml`, adjust the app-under-test build step, add
`templates/pr-comment.mjs`. Invariants (details in `references/ci.md`): full
checkout (evidence records the commit), **app built from the PR checkout** (or
the evidence is fiction), artifacts uploaded `if: always()`, fork-PR scenarios
treated as review-protected test code. Hosted runners have no microphone - gate
audio-dependent assertions on device presence and label stand-in inputs.

**On a hosted runner use `--verify-only`.** Recording needs a real desktop and
usually a GPU; asserting does not. `winapp`'s UIA verbs (`invoke`, `set-value`,
`get-value`, `wait-for`) are documented headless-safe, so the act-and-verify
half runs in CI. The video is then made on a desktop.
