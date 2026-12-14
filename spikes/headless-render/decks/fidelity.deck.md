---
title: Render fidelity test
author: deckpilot render spike
theme: dark
slideBreak: marker
diagrams:
  theme: auto
---

# Render fidelity test

## Fonts, lists, fragments

Body text in the sans stack: **bold**, *italic*, `inline code`.

- Bullet one with `code`
- Bullet two with a longer line to check wrapping behaviour at 1920x1080
- Bullet three

A trailing paragraph that should start hidden as a fragment step.

<!-- slide -->

# Code and fine-grained steps

```ts
import { parseDeck } from '@cristianormazabal/deckpilot-core/parser';

const result = await parseDeck(content, filePath);
console.log(result.deck?.slides.length);
```

Fenced code is always visible.

First stepped paragraph.

Second stepped paragraph.

- Alpha <!-- .fragment-each -->
- Beta
- Gamma

<!-- slide -->

# Diagrams render async

Text before the diagrams.

```diagram:mermaid {theme:minimal}
flowchart LR
  A[Deck fence] --> B[Triton compiler]
  B --> C[Sanitized SVG]
```

```diagram:triton {theme:minimal caption:"Triton list"}
list
  title Spike pipeline
  style tree
  Parse deck
  Render states
  Emit manifest
```

Trailing text after the diagrams.

<!-- slide -->

# Layout and long content

<!-- columns -->
<!-- left -->
Left column paragraph with enough text to wrap across multiple lines so column layout and text flow can be judged at full resolution.
<!-- /left -->
<!-- right -->
Right column paragraph with comparable length for symmetric wrapping assessment.
<!-- /right -->
<!-- /columns -->

> A blockquote that steps as its own block.

Closing paragraph.
