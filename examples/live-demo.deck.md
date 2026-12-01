---
title: "Live demo: Deckpilot driving VS Code"
basePath: ..
---

# Deckpilot, demoed by Deckpilot

This deck **is** the demo — the slides below drive your editor.

**Set-up.** Run `deckPilot.openPresentation`, then drag the presentation tab
into a second editor group so this file stays visible beside it. Now arrow
through the deck: each slide lights up its own source as you reach it, runs
commands, and changes how the window looks.

Nothing steals keyboard focus, so `→` keeps advancing the deck throughout.

<!-- slide -->
---
onEnter:
  - type: editor.highlight
    path: examples/live-demo.deck.md
    lines: 18-56
    style: prominent
notes: |
  The source sits beside the presentation and this slide's own markdown is
  highlighted. Nothing was clicked: the onEnter block above fired when the
  slide became active.
---

# 1 · The source beside the slides

The markdown for **this slide** is highlighted beside you, and you never
clicked anything: that is the `onEnter` block visible in the source above.
It fires when the slide becomes active.

Here is the same highlight, as a button you can press again:

```action
type: editor.highlight
path: examples/live-demo.deck.md
lines: 18-56
style: prominent
label: Re-highlight this slide's source
```

Prefer to open the source yourself? `file.open` already lands beside the deck
and leaves the keyboard with the slides — the two params below just spell that
out:

```action
type: file.open
path: examples/live-demo.deck.md
viewColumn: 2
preserveFocus: true
label: Open the deck source beside
```

<!-- slide -->
---
onEnter:
  - type: editor.highlight
    path: examples/live-demo.deck.md
    lines: 59-94
    style: prominent
notes: |
  Two commands. The second is a sequence: it runs git status, waits 2.5 seconds
  for the audience to read it, then hides the terminal panel again.
---

# 2 · A terminal that gets out of the way

`terminal.run` opens a named, reusable terminal and sends it a command.

```action
type: terminal.run
name: live-demo
command: node --version
label: Run node --version
```

And the trick for a clean stage: run the command, let the audience read it,
then hide the panel again — one sequence, no clicking twice.

```action
type: sequence
delay: 2500
label: Run, then hide the terminal
steps:
  - type: terminal.run
    name: live-demo
    command: git status --short
  - type: vscode.command
    id: workbench.action.terminal.toggleTerminal
```

<!-- slide -->
---
onEnter:
  - type: editor.highlight
    path: examples/live-demo.deck.md
    lines: 97-149
    style: prominent
notes: |
  Appearance is a session-level choice and never edits the deck. Changing the
  VS Code color theme repalettes the deck live.
---

# 3 · Change the theme mid-presentation

The deck restyles itself live. These change the look of the *running* deck with
one click each — session only, the file is never edited:

```action
type: vscode.command
id: deckPilot.setAppearance
args: light
label: Light
```

```action
type: vscode.command
id: deckPilot.setAppearance
args: dark
label: Dark
```

```action
type: vscode.command
id: deckPilot.setAppearance
args: high
label: High contrast
```

Want the full menu instead? Same result, more choices:

```action
type: vscode.command
id: deckPilot.chooseAppearance
label: Open the appearance menu
```

Or change the **VS Code** color theme — the deck follows along, because it
tracks `onDidChangeActiveColorTheme` and repalettes on the fly:

```action
type: vscode.command
id: workbench.action.selectTheme
label: Change the VS Code theme
```

<!-- slide -->
---
onEnter:
  - type: editor.highlight
    path: examples/live-demo.deck.md
    lines: 152-177
    style: prominent
notes: |
  render:command runs outside the terminal, so the output lands on the slide.
  The first block falls back gracefully when gh is not authenticated.
---

# 4 · Real command output, rendered on the slide

`render:command` runs headlessly — not in a terminal — and drops the output
straight onto the slide as a code block. Here is the project's own GitHub
state, fetched when this slide was rendered:

**Open pull requests:**

[](render:command?cmd=gh%20pr%20list%20--limit%205&onError=fallback&fallback=gh%20is%20not%20available%20or%20authenticated%20here)

**Last five commits:**

[](render:command?cmd=git%20log%20--oneline%20-5)

Output is a snapshot per slide render — perfect for "and here is the proof".

<!-- slide -->
---
onEnter:
  - type: editor.highlight
    path: examples/live-demo.deck.md
    lines: 180-220
    style: prominent
notes: |
  Press the button: the deck's markdown takes the left column, the live preview
  takes the right. Move the cursor in the source and the preview follows; edit
  it and the preview re-renders. To return, click the Deckpilot tab beside the
  preview — Start Presentation also brings the deck back without restarting.
---

# 5 · The live preview, beside the source

`deckPilot.openPreview` renders the deck live beside your editor — without
executing any actions. The button below puts the markdown in the left column
and the preview in the right:

```action
type: sequence
delay: 500
label: Markdown left, live preview right
steps:
  - type: file.open
    path: examples/live-demo.deck.md
    viewColumn: 1
    preserveFocus: false
  - type: vscode.command
    id: deckPilot.openPreview
```

The preview follows your cursor through the source, and re-renders as you type.
Click the **Deckpilot** tab beside it to come back here — or run *Start
Presentation*, which returns to this slide instead of restarting the deck:

```action
type: vscode.command
id: deckPilot.openPresentation
label: Back to the deck
```

<!-- slide -->
---
onEnter:
  - type: editor.highlight
    path: examples/live-demo.deck.md
    lines: 223-243
    style: prominent
notes: |
  Recap: everything you just saw is plain YAML in this file.
---

# What you just saw

| Feature | How |
|---------|-----|
| Source beside the slides | `onEnter: editor.highlight` + `file.open` with `viewColumn: 2` |
| Terminal that disappears | `terminal.run` + `vscode.command` in a `sequence` |
| Live theming | `deckPilot.setAppearance` in one click, or `deckPilot.chooseAppearance` |
| Command output on a slide | `render:command` with `onError=fallback` |
| Live preview beside the source | `file.open` + `deckPilot.openPreview` in a `sequence` |

Every action above is plain YAML in this file — no plugin code, no scripting.
