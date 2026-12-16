# AGENTS.md

Guidance for coding agents working in this repository.

## What this repo is

Deckpilot turns Markdown presentations (`.deck.md`) into executable narratives
with interactive code demos. It is an npm workspaces monorepo:

```
packages/core      parsing, models, rendering primitives
packages/language  grammar + language tooling
packages/render    headless deck capture + proof-video composition
packages/cli       `deckpilot` — validate decks, render proof videos
apps/              VS Code extension, web viewer, shortener
proof/             the proof-video pipeline (see below)
```

Published as `@cristianormazabal/deckpilot-{core,language,render,cli}`.

## Read these before changing anything

| file | what it is |
|---|---|
| `.github/copilot-instructions.md` | architecture, conventions, test commands |
| `.github/skills/proof-video/SKILL.md` | **how to make a proof video** — the full workflow |
| `proof/README.md` | the current generated report for this repo's own videos |

## Making a demo or proof video

Ordinary requests such as "make a video mixing slides and a highlighted
Playwright demo with SRT subtitles" use the same video skill below. In Copilot
CLI and VS Code agent chat, ask only for essential missing details and produce
the video and unified subtitles, not instructions for the user to do it.
Voiceover recording with srt-dubber is a later task, not a prerequisite.
Use the supplied deck and app context; a code change is not required.

This repo can produce an evidence-based demo video: Deckpilot slides + recorded
demo segments + captions. An agent can do this end to end.

**Start here:** `.github/skills/proof-video/SKILL.md` (Quickstart is at the top).

The shape of the thing:

```
storyboard.yaml   -> segment order, slides, captions
slides/*.deck.md  -> explanation (rendered headlessly by the CLI)
scenarios/*.mjs   -> executable demos that ASSERT, then record
     ↓
node build.mjs    -> proof.mp4 + proof.srt + evidence.json
```

The video is the presentation. `evidence.json` plus the re-runnable scenarios
are the proof — a reviewer re-executes and gets the same verdict.

**Which path you take depends on what the app is:**

| app | drive + verify | record | highlight |
|---|---|---|---|
| web app | Playwright | `recordVideo` | `rec.highlight()` in-page |
| Electron / webview | Playwright (`_electron`) | `recordVideo` | `rec.highlight()` in-page |
| TUI / terminal | ConPTY bridge (`term.mjs`) | `recordVideo` | `rec.highlightTerm()` in-page |
| native GUI (no browser core) | `winapp ui` (UI Automation) | Windows Graphics Capture | `rec.addHighlight()` at compose |

Details and pitfalls: `.github/skills/proof-video/references/surfaces-map.md`.

**Check what's installed first** — most failures are a missing dependency:

```bash
node proof/check-env.mjs
```

**CI-safe mode** — assertions only, no recording, no desktop needed:

```bash
node proof/build.mjs --verify-only
```

## Two rules that are not negotiable

- **An action and its expected effect are one step.** `rec.uiAct(name, {action,
  expect, notAlready: true})` sends input AND blocks until the app's own state
  matches, then reads it back. Never send input and move on.
- **Never conceal a failure.** The summary slides and `evidence.json` are
  generated from actual results. A failed run must say FAILED.

## Releases

A commit on `main` whose message carries `[version:patch|minor|major]` cuts a
release: npm packages (via OIDC trusted publishing), the VS Code Marketplace
extensions, and a GitHub Release. `gh workflow run release.yml -f level=patch`
does it manually. Details: the "Releasing" section in `README.md`.
