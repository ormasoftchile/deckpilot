# Deck Format Reference

The full reference for `.deck.md` files. The parser in `@cristianormazabal/deckpilot-core/parser` is the final arbiter — when in doubt, run `Deckpilot: Validate Deck`.

## File anatomy

```markdown
---
title: "My Talk"           # required
basePath: ..                # optional — base for render:* and action paths (defaults to deck dir)
content: ./talk.md          # optional — import body from another file (overrides slides below)
scenes:                     # optional — named jump points
  - name: intro
    slide: 1
  - name: demo
    slide: 4
---

# Slide 1 Title

Slide 1 content

# Slide 2 Title

Slide 2 content
```

- **Slides are separated by headings.** Every `#` (h1) or `##` (h2) starts a new slide — this is the default (`slideBreak: heading`, levels 1–2). Do **not** put a `---` between slides: a bare `---` is a *deprecated* separator and the parser emits a warning (`The `---` slide separator is deprecated`). Just start the next slide with a heading.
- Frontmatter is YAML delimited by `---` fences (this is the one place `---` is correct — it opens and closes the frontmatter block, nothing else). `title` is required. All other fields optional.
- `content: <path>` imports body Markdown from another file. Use this for "wrapper decks" — keep the prose in a plain `.md` (whose own `##` headings already delimit the slides) and wrap with thin frontmatter.

## Slide ID anchors

Add a hidden anchor to reference a slide from a sidecar or scene. Place it **after** the slide's heading — anything above the heading belongs to the previous slide, so an anchor placed before the heading is orphaned onto the wrong slide:

```markdown
# Setup

<!-- id: setup -->

Install dependencies…
```

Slide IDs must be unique within a deck. They are referenced by `.deck.yaml` sidecar entries.

## Layout containers

Layouts are HTML comments that wrap a region of the slide. They nest.

| Layout | Purpose |
|--------|---------|
| `<!-- center -->...<!-- /center -->` | Centers a region vertically + horizontally within its available space. Does not include an earlier slide heading. |
| `<!-- columns -->` with `<!-- left -->` / `<!-- right -->` inside | Two-column layout. Pair code with explanation. |
| `<!-- advanced -->...<!-- /advanced -->` | Collapsed by default; audience clicks to expand. Use for optional deep-dives. |
| `<!-- optional -->...<!-- /optional -->` | Visible but visually marked as skippable. |
| `<!-- group -->...<!-- /group -->` | Keeps adjacent blocks together when fragments are on. |

> **Heading caveat:** A layout wrapper must **not** contain a slide-splitting heading (`#` or `##`). Those headings start a new slide, which splits the wrapper across two slides and orphans the opening comment. Inside a wrapper, use `###`+ (h3 and deeper) for headings. To give a slide a title, put the `#`/`##` heading first, then open the wrapper below it.

### Title slides and section dividers

Put `<!-- layout: center -->` after the slide heading to center the **whole slide**,
including the heading and subtitle. This is a slide-level directive, not a
container: it needs no closing comment and applies only to its own slide.

```markdown
# My Talk

<!-- layout: center -->

A short subtitle

# Next slide

Normal slide content
```

The heading and subtitle center together, including when the subtitle is inside
an optional `<!-- center -->...<!-- /center -->` region. Do not put the opening
directive before the heading: heading-based splitting would attach it to the
previous slide.

### Columns

```markdown
<!-- columns -->
<!-- left -->
### Source
```ts
console.log("hi");
```
<!-- /left -->
<!-- right -->
### What it does
Prints a greeting.
<!-- /right -->
<!-- /columns -->
```

## Heading style

Slide titles (`#` / `##`) render centered with a separator line under them,
like a section header. Control it with a `heading:` property block — deck-wide
in frontmatter, or per slide (the slide wins):

```yaml
---
heading:
  align: left     # center (default) | left
  rule: false     # true (default) — separator line under the title
---
```

Per slide, put the same block at the top of that slide:

```markdown
---
heading:
  align: left
---
# This title is left-aligned without a rule
```

Only the slide title is affected — `###`+ sub-headings (e.g. inside
`<!-- columns -->`) stay left-aligned. Workspace settings
`deckPilot.heading.align` / `deckPilot.heading.rule` change the default for
all decks; frontmatter overrides the settings.

## Deck frontmatter reference

```yaml
---
title: My Talk
author: Your Name
---
```

| Field | Purpose |
|-------|---------|
| `title` | Deck title (window, toolbar, exports). |
| `author` | Author name (metadata, export scripts). |
| `basePath` | Resolve relative action/render paths against this directory. |
| `content` | Import the slide body from an external markdown file. |
| `slideBreak` | How slides split: `blank` (2+ blank lines), `marker` (`<!-- slide -->`), `heading`/`h1`/`h2`… (default: `heading`, splits on `#`/`##`). |
| `heading` | Slide-title look: `{align: center\|left, rule: true\|false}`. |
| `listFragmentMode` | `all` (lists reveal as one block, default) or `each` (item by item). |
| `options` | Presentation options (next table). |
| `appearance` | Color/font overrides: `{style, mode: auto\|light\|dark, contrast: auto\|normal\|high}`. |
| `theme` | Diagram theme name. |
| `diagrams` | Deck-wide diagram defaults: `{theme: …}`; fence attributes override. |
| `scenes` | Named scene anchors: `- {name: proof, slide: 6}`. |
| `autoRecord` | Auto-recording pacing: `{wordsPerMinute, minDisplayMs, fileViewMs, actionDelayMs, postActionMs, initialDelayMs, finalDelayMs, narrationGapMs}`. |
| `recording` | `{maxDuration, windowScope, zenMode}` recording bounds, capture scope, and whether to stage a clean Zen Mode frame. |
| `export` | `{outputDir}` for exported artifacts. |
| `env` | Environment declarations (see `sidecar.md`). |

### `options:`

| Field | Purpose |
|-------|---------|
| `toolbar` | Floating toolbar: `false`, `true`, or a list of buttons (`sidebar`, `panel`, `terminal`, `activityBar`, `zenMode`). |
| `zenMode` | Enter Zen Mode when the presentation starts. |
| `showSlideNumbers` | Slide counter in the navigation bar. |
| `showProgress` | Progress bar. |
| `fontSize` | `small`, `medium` (default), or `large`. |
| `theme` | `dark` or `light`. |
| `transition` | `slide` or `fade`. |
| `mode` | `presentation` or `onboarding`. |

### Slide frontmatter

Placed at the top of a slide (or a frontmatter-only block above it):

| Field | Purpose |
|-------|---------|
| `id` | Stable slide id for sidecar references (overrides the heading slug). |
| `title` | Slide title metadata. |
| `notes` | Speaker notes. |
| `onEnter` | Actions to run automatically when the slide becomes active. |
| `checkpoint` | Named onboarding checkpoint. |
| `heading` | Per-slide slide-title override (wins over the deck's `heading:`). |

`onEnter` entries use the same flat YAML as an `action` block — copy a block in
and it fires when the slide is entered, with no button needed. A nested `params:`
mapping is accepted as well. Entries with an unknown or missing `type` are
skipped and reported as parse warnings. A `<!-- slide -->` marker in front of the
block keeps it from being read as a deprecated `---` slide separator.

```markdown
<!-- slide -->
---
onEnter:
  - type: editor.highlight
    path: examples/demo.deck.md
    lines: 20-46
    style: prominent
  - type: terminal.run
    name: demo
    command: node --version
notes: |
  Speaker notes for this slide.
---

# The slide these actions belong to
```

### Video items

A slide that is a `:::video` block carries:

| Field | Purpose |
|-------|---------|
| `id` | Item id (sidecar references). |
| `src` | Video file path. |
| `trimStartMs` / `trimEndMs` | Trim the clip to this range. |
| `audio` | `mute`, `preserve`, or `duck` (duck narration-friendly). |

## Fragments

**The slide title (`#`/`##` and deeper headings) is visible the moment the
slide appears** — it is the slide's anchor. To reveal a heading as a step
like other content, opt it in with `<!-- .fragment -->` on the heading.

Each **content block** (paragraph, list, blockquote, table, code block,
figure) reveals one step at a time as the presenter presses `→`. Use
`<!-- group -->` to reveal multiple blocks together.

A **bullet/numbered list reveals in one step** (the list is a single block). To make each item reveal on its own step, add `<!-- .fragment-each -->` anywhere in the list:

```markdown
- First <!-- .fragment-each -->
- Then
- Finally
```

To make **every list in the deck reveal item by item** — the deck-wide default, no per-list markers needed — set `listFragmentMode: each` in frontmatter (or `deck: {listFragmentMode: each}` in the sidecar):

```yaml
---
listFragmentMode: each
---
```

Under `listFragmentMode: each`, an individual list can still opt out (write it as
raw HTML with `data-no-fragment`), and `<!-- .fragment -->` on a single `<li>`
makes just that item a step.

### Reveal timing with narration

When a slide has sidecar cues, the reveals are timed **to the narration
itself**: each cue covers a slice of the slide's blocks and each block
appears at the moment the cue reaches its words. Author cues as a spoken
script — the timing is derived automatically. For exact choreography,
anchor a cue to an action with `autoRecord: {cue: N}` (see
`docs/auto-record-editor-demos.md`) or use `<!-- voiceN: -->` comments.

For finer control, put `<!-- .fragment -->` on individual items to fragment only those. Both accept an optional animation name, e.g. `<!-- .fragment-each slide-up -->`.

## Speaker notes

Use HTML comments at the bottom of a slide. They never render on the slide, but appear in the presenter view.

```markdown
# Setup

Install dependencies.

<!--
Mention the lockfile commit. Move quickly past this slide.
-->
```

## Render directives (live content)

Embed live files, diffs, or command output. Resolved at presentation time — no stale copy-paste.

| Directive | Example | Notes |
|-----------|---------|-------|
| `render:file` | `[](render:file?path=src/foo.ts&lines=1-20&format=typescript)` | Embeds file contents. `lines` and `format` optional. |
| `render:diff` | `[](render:diff?path=src/foo.ts&ref=HEAD~1)` | Shows git diff against `ref`. |
| `render:command` | `[](render:command?cmd=ls&args=-la)` | Runs command, embeds output. Use sparingly — runs every time the slide renders. |

Paths are resolved relative to `basePath` (frontmatter) or the deck file's directory.

## Scenes

Named jump points. Bound to `Cmd+R` in the presenter. Use for skipping ahead during Q&A or recovering from a derailed demo.

```yaml
scenes:
  - name: intro
    slide: 1
  - name: demo
    slide: 5
  - name: outro
    slide: 12
```

## Title slide convention

The first slide is just a leading heading. In the default heading mode the `#` starts slide 1 — don't wrap it in `<!-- center -->` (the heading would split out of the wrapper). Follow it with a subtitle and a call to advance:

```markdown
# Deckpilot

Live-code presentations inside VS Code.

Press **→** to start
```

## Anti-patterns

- Don't put YAML frontmatter on any slide except the first one.
- Don't put a `---` between slides — it's a deprecated separator that triggers a parser warning. Start the next slide with a `#`/`##` heading instead.
- Don't place `<!-- id: … -->` anchors or layout-open comments (`<!-- center -->`, `<!-- columns -->`, …) *above* a slide's heading. The heading starts a new slide and orphans them onto the previous slide — put them **after** the heading.
- Don't wrap a `#`/`##` heading inside a layout container — the heading splits the slide. Use `###`+ inside wrappers.
- Don't nest the same layout type (e.g. `<!-- center -->` inside `<!-- center -->`).
