# Deckpilot CLI

Create videos mixing Deckpilot slides and recorded application demos, with one
synchronized SRT narrative for later voiceover using srt-dubber.

## Agent setup

Install `@cristianormazabal/deckpilot-cli` in your project, then run:

```bash
npx deckpilot skills install
```

This installs authoring and video skills, references, and recording templates in
`.github/skills`, discoverable by Copilot CLI and VS Code agent chat. Existing
customized files are never overwritten. An optional directory argument installs
into another workspace. The extension's Install Authoring Skills command also
installs both workflows.

Ask your agent normally:

> Make a video mixing this deck with a Playwright demo of the app. Highlight the
> relevant controls and results. Deliver a video and one coherent SRT narrative
> so I can do the voiceover later with srt-dubber.

The agent asks only for essential missing details, records and checks the demo,
renders slides, composes, and validates. No branch diff or narration recording
is required. Voice recording and dubbing remain a separate later step.

## Direct rendering

```bash
deckpilot render video storyboard.yaml --out output/
```

Outputs are `proof.mp4`, `proof.srt`, and `render-report.json`. The picture is
clean with removable embedded subtitles; captions are not burned in. Storyboards
mix `deckpilot` segments (deck path, slide indices, captions) and `demo` packages
(matching-ID video and segment-relative SRT). See the installed video skill's
`references/storyboard-schema.md` and `references/setup.md` for the contracts.

Composition normalizes every segment to 1920x1080 at 30 fps, H.264 yuv420p,
left-sited chroma, and BT.709 limited range. Validation scans every decoded
frame for changes in size, pixel format, aspect ratio, color properties, chroma
location, and alpha mode; any change fails the command. The report's
`video.frameParameters` records the frame count and each distinct profile,
including its zero-based first frame.

The npm package includes the slide viewer. Install Playwright/Chromium and put
ffmpeg/ffprobe on PATH. `DECKPILOT_RENDER_SURFACE` optionally overrides the viewer.

For source development, run `npm run build --workspace @cristianormazabal/deckpilot-cli`
from the repository root; the build compiles
the CLI and prepares its skill and viewer assets. Older generated proof reports
may describe limitations predating this renderer.