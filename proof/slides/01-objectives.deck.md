---
title: Feature verification
author: Deckpilot Proof
theme: dark
slideBreak: marker
---

# Feature verification

## srt-dubber — voice-over dubbing

Record one take per subtitle slot, re-sync after edits, assemble
a dubbed MP4 — verified end to end.

Evidence in this video comes from **executable Playwright scenarios**
running the real `srt-dubber` binary (v0.2.0).

<!-- slide -->

# What this video verifies

1. **Record** — the TUI session writes one take per slot to `takes/`
2. **Adapt** — `--prepare` normalizes; `--resync` keeps takes across edits
3. **Deliver** — `--assemble-with-takes` builds the dubbed MP4;
   a missing take fails loudly with a non-zero exit

Every claim is an assertion in `proof/scenarios/`. Results land in
`evidence.json` — including failures.
