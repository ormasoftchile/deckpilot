---
description: Produce an evidence-based proof video (Deckpilot slides + recorded app demo + captions) for a feature or bug fix
mode: agent
---

Make a proof video for the change on this branch.

Read `.github/skills/proof-video/SKILL.md` first — Quickstart is at the top and
the full workflow follows. Do not improvise a new pipeline; the one in that
skill is tested and its pitfalls are documented.

Work in `proof/`. Then:

1. **Check what is installed.** `node proof/check-env.mjs` prints every
   dependency and the exact install command for what is missing. Most failures
   are a missing ffmpeg, Playwright Chromium, or the Deckpilot render surface.
2. **Derive acceptance criteria from the diff.** Each one objectively checkable:
   a file on disk, a UI/terminal state, an exit code, an ffprobe measurement.
   Write them into the storyboard `meta`.
3. **Pick the capture surface from what the app *is*.** If it has a browser core
   (web, Electron, webview) Playwright drives and records it and
   `rec.highlight()` paints into the video. If it does not (Win32/Qt/Java), use
   `winapp ui` to drive and verify, record with Windows Graphics Capture, and
   declare highlights with `rec.addHighlight()` — they are drawn at compose time
   from the rect `winapp ui inspect` reports. See
   `.github/skills/proof-video/references/surfaces-map.md`.
4. **Drive it with assertions, not input.** `rec.uiAct(name, {action, expect,
   notAlready: true})` sends the input AND blocks until the app's own state
   matches, then reads it back into the assertion. Bare input is deliberately
   not exposed — an action without its expected effect proves nothing.
5. **Slides are signposts.** The readability gate fails the build above 3.5
   words per settled second. A 9s slide carries ~15-20 words; detail belongs in
   `evidence.json` and `README.md`. Anchor captions to slides (`- slide: 1`),
   never to hardcoded timestamps.
6. **Run `node proof/build.mjs`** to produce `proof.mp4`, `proof.srt` and
   `evidence.json`. Use `--verify-only` first if you just want to prove the
   assertions pass without recording.
7. **Watch the frames.** Extract frames at caption midpoints and LOOK at them.
   Every automated invariant can pass while the video reads badly.
8. **Report honestly** — what worked, what failed, workarounds used. A failed
   run must say FAILED.

Deliverable: the video, `evidence.json`, the re-runnable scenarios, and a
README stating results, failures, limitations, and the regeneration command.
