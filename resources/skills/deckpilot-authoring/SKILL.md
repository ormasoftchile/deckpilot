---
name: deckpilot-authoring
description: '**WORKFLOW SKILL** — Author Deckpilot presentations (`.deck.md` + optional `.deck.yaml` sidecar) for VS Code. USE FOR: creating a new deck from a topic/outline/description ("create a deck about X", "make slides for Y"); converting an existing Markdown file into a deck ("turn this README into a presentation"); enriching an existing deck with fragments, layouts, voice cues, narration, audio cues, executable actions, auto-run slide-entry actions, or a `.deck.yaml` sidecar ("add audio cues to this deck", "add narration to these slides", "add a demo step here", "wire this up to run npm test", "run this automatically when the slide opens", "highlight this code when we reach that slide", "show the slide source beside the presentation", "change the theme while presenting", "make it dark", "restyle the deck live", "extract metadata to a sidecar"). DO NOT USE FOR: producing videos or recording demos (use proof-video), live presenting (use Deckpilot extension commands), editing slide prose the user already wrote (just edit it), generating standalone slides for tools other than Deckpilot (use Slidev/Marp/Reveal docs instead).'
---

# Deckpilot Authoring

Deckpilot decks are Markdown files split into slides by `#` or `##` headings.

## Keep the task narrow

- Use the named or attached file. For "this deck", use the active editor. If none exists, ask once.
- A plain `.md` is a deck when the user says it is. Never choose another deck because it already has a sidecar.
- Read only the target deck, its companion sidecar when present, and files explicitly needed by requested actions.
- Do not inspect Deckpilot's source code, tests, `package.json`, settings, or Git history to learn the format. This skill and its references are complete. `references/actions.md` is generated from Deckpilot's action schema registry (`deckpilot docs actions`), and CI runs the real parser over every example in these references AND checks that every frontmatter/option field in Deckpilot's data model is documented here — so the field tables cannot drift from what the parser accepts, and no feature can ship undocumented.
- Do not run repository-wide searches. Make only the requested edits.

## Load only what the task needs

- Narration/audio cues: use the recipe below; no reference file is needed.
- Actions: read `references/actions.md`.
- Slide frontmatter (`onEnter` auto-run actions, speaker notes, `id`, `checkpoint`, `heading`): read `references/format.md`.
- Layouts, fragments, scenes, or render directives: read `references/format.md`.
- New deck: read `references/format.md` and `references/examples/basic.deck.md`.
- Markdown conversion: read `references/format.md` and the source document.

## Add narration or audio cues

"Audio cues" means spoken narration unless the user explicitly asks for sound effects or audio files.

1. Read the target deck and only its companion sidecar: both `talk.md` and `talk.deck.md` use `talk.deck.yaml`.
2. Create or merge the `.deck.yaml`. Preserve unrelated sidecar metadata and existing cues.
3. Add concise spoken cues using heading-derived IDs: lowercase the heading, replace spaces with hyphens, and remove other punctuation.

```yaml
items:
  - id: introduction
    cues:
      - Introduce the topic.
```

Do not edit the Markdown to add ID anchors. An explicit `<!-- id: ... -->` is needed only when there is no useful heading or the ID must survive a heading rename. Timed video cues use `{ at: 2s, text: Explain this moment. }`.

Verify directly that the sidecar parses as YAML, every sidecar item ID matches a slide or video item ID, requested cues exist, and unrelated metadata remains. Report only validation failures; do not invoke or search for extension commands.

## Run actions automatically on slide entry

`onEnter` actions fire when their slide becomes active — no button, no click. Use them to stage the IDE as the presenter advances: open a file beside the deck, highlight the lines this slide is about, start a command, split the window into source plus Deckpilot's live preview (`file.open` then `vscode.command id: deckPilot.openPreview`), or restyle the running deck (`vscode.command id: deckPilot.setAppearance` with `args: light|dark|auto|high|normal`).

1. Put a slide frontmatter block above the slide's heading, with `onEnter` entries in the same flat YAML as an `action` fence. A `<!-- slide -->` marker in front of the block keeps it from being read as a deprecated `---` slide separator.
2. Keep the presentation driving: `file.open` and `editor.highlight` already land beside the deck and leave keyboard focus with the slides. Reach for `preserveFocus: false` only when the presenter is meant to type in the opened file, and `viewColumn: <n>` to pin a specific editor group (`-1` Beside, `-2` Active).

```markdown
<!-- slide -->
---
onEnter:
  - type: editor.highlight
    path: src/conductor/conductor.ts
    lines: 40-96
    style: prominent
notes: |
  The dispatcher is already highlighted when this slide appears.
---

# The Dispatcher
```

Both parameter shapes work: flat keys as above, or `type:` with a nested `params:` mapping. An entry with an unknown or missing `type` is skipped and reported as a parse warning, so a typo never takes the slide's other actions down.

Verify directly that every `path` exists in the workspace and every `lines` range fits inside the file — the validator reports both, and `onEnter` actions are checked as strictly as buttons because they run unprompted.

## Other edits

- Create decks as `<topic>.deck.md`; keep slides concise and add actions only for real workspace files or commands.
- Convert well-structured Markdown with a wrapper deck containing `content: ./source.md`; copy and restructure only when requested.
- Use `[Label](action:<type>?<param>=<value>)` for simple actions and an `action` fence for complex actions. Both forms are validated against the action registry (`references/actions.md`); mistyped parameters are rejected with a "did you mean ...?" diagnostic.
- Preserve existing prose, order, and style unless the user asks to change them.

Write files directly, validate once, and report the changed paths.
