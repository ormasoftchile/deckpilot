---
title: What to watch — the pipeline and its failure mode
author: Deckpilot Proof
theme: dark
slideBreak: marker
---

# What to watch

**The pipeline and its failure mode** (real CLI commands in a real shell).

- `--prepare` normalizes every take into `processed/`
- Editing the SRT must not lose takes: `--resync` matches by text,
  then falls back to index
- A missing take must fail loudly: explicit error, non-zero exit code

If a stage succeeds without its artifact on disk, the check fails —
and the failure is reported, not hidden.
