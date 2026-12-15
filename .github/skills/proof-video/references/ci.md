# CI integration

The pipeline runs unattended on every PR: scenarios execute, the video
composes, evidence lands as artifacts, and the summary posts as a PR comment.
Token cost after authoring: **zero** — CI runs the same `node proof/build.mjs`.

## The job shape (both providers, see templates/)

1. **checkout with full history** (`fetch-depth: 0`) — `evidence.json` /
   `render-report.json` record the verified commit and base ref; shallow clones
   make that metadata wrong.
2. **ffmpeg + Playwright/Chromium + harness deps** — three installs.
3. **Build the app under test FROM THE PR CHECKOUT** — the one step that makes
   or breaks evidence honesty (below).
4. **`node proof/build.mjs`** — scenarios + compose + validation, one command.
5. **Upload artifacts `if: always()`** — a FAILED run is exactly when the PR
   needs the evidence. Never gate artifact upload on success.
6. **PR comment** from `render-report.json` (templates/pr-comment.mjs) — also
   `if: always()`.

## The rule that keeps evidence honest

The app under test must be **built from the PR checkout**. If the job runs
scenarios against a prebuilt binary or a released build, the "verified commit"
in the report is fiction — you recorded old code and called it PR evidence.
This was a real near-miss in the planning of this very workflow (the srt-dubber
job almost grabbed the installed binary instead of building `42c0b33`).

Corollary: the *render surface* (Deckpilot viewer for slide segments) and the
*app under test* (whatever the demos drive) are different things. Both come
from the checkout; the report labels which is which.

## Hosted runners have no microphone

Record-scenario assertions that need live audio must gate on device presence
(`--list-devices` / loudness measurement) and degrade to stand-in inputs with
provenance recorded (`takeSource` in the segment report) — the same
`ensureTakes()` pattern used in the reference pipeline. If the mic path itself
must be exercised in CI, that job goes on a **self-hosted** runner.

Browser demos (the common case) run fine on `ubuntu-latest`; TUI/ConPTY demos
wants `windows-latest` for dev-machine parity (ConPTY is a Windows API — the
bridge uses node-pty which also supports POSIX, but parity matters).

## Security

Scenario code is test code and executes on the runner. On `pull_request` from
forks, that is arbitrary code execution. Same rule as any CI test: trigger only
on trusted branches, or require approval for fork PRs
(`pull_request_target` is NOT the fix — it hands secrets to fork code).
Treat `proof/scenarios/` as review-protected as `test/`.

## What CI proves

The render report is machine-readable: duration, resolution, fps, SRT
structure, picture-hash integrity, caption-track state, cue sync — all checked
at compose time, all posted in the comment. Scenario assertions (per segment
`report.json`) back every claim in the video. A reviewer who wants to re-verify
checks out the PR and runs one command.

## Timing on shared runners

Duration budgets are tolerance-based (live interaction timing varies with
runner load; 60-90s can stretch to ~95s on a slow runner). Treat an
out-of-target duration as a warning in CI, not a hard failure — the hard
failures are picture integrity, cue sync, and failed assertions.
