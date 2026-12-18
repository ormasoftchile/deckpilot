# Pitfalls — symptom → cause → fix

Every entry cost real debugging time in the proof-video experiments. Written
symptom-first: when something goes red or a human says "this looks wrong", find
the symptom here.

## Video looks wrong (caught by humans, not validators)

### Two caption layers stacked — unreadable
**Symptom:** subtitles appear twice, offset from each other.  
**Cause:** captions burned into the picture AND a `.srt` shipped next to the
video. VLC/mpv auto-load same-basename SRT files.  
**Fix:** single caption layer — embedded `mov_text` track (default-on) + the
SRT file; never burn text into the picture. Validate with a stream hash: the
final video stream must be bit-identical to the pre-caption concat.

### Captions overlap and jump out of position
**Symptom:** two captions visible at once; one renders higher than the other.  
**Cause:** overlapping SRT cues. libass stacks overlapping events vertically —
out of the styled position. The cue builder let `endMs` exceed the next cue's
`startMs` (`Math.max` used where `Math.min` belonged).  
**Fix:** cues never overlap: `endMs = nextStart - 250`, or the recording end
for the final cue. There is no maximum dwell or overlap-producing floor.
Structural check: every cue
`startMs >= previous.endMs`.

### Captions flash by unreadably quick
**Symptom:** 40-60 char cues visible < 1.5s.  
**Cause:** cue end was set to the next event minus a small cut; dense events
starve earlier cues.  
**Fix:** use whole-step captions and the harness narration queue, not fixed
caption spacing or guessed sleeps. Set `meta.narration_words_per_second`
(default 2.3); the build template propagates it to recording. The harness waits
full spoken time before following steps, captions, and the final recording
stop. Use `await rec.step(text, action)` to start an action with its caption;
standalone `cap()` still holds subsequent visual actions and highlights.
Cues last through their step, without a five-second
cap. Lengthen slides or recapture demos rather than shrinking text.

### SRT passes sync checks but dubbing freezes frames and shifts later speech
**Symptom:** timestamps match perfectly, but srt-dubber inserts holds and later
speech drifts from the original video.
**Cause:** subtitle delivery was validated without checking spoken duration.
srt-dubber starts each take at its cue start and permits at most 8% speedup;
speech longer than the cue even at that speed needs a frozen-frame hold.
**Fix:** the separate narration gate requires every cue to last at least
`words / narration_words_per_second / 1.08`. Recording must wait the full
`words / narration_words_per_second`, not the speedup allowance. Slide duration
must also cover full speech plus measured reveal time. Inspect the CLI's
per-cue start/end, word count, spoken time, minimum, and PASS/FAIL rows. Keep
readability and cue-sync checks: neither substitutes for narration fitness.

### Caption describes something not on screen ("too early")
**Symptom:** "diagrams compile to inline SVG" over an empty slide; "deep link
held" before the reload finishes.  
**Cause:** result captions fired before the action completed; deckpilot slide
captions were placed at fixed offsets that landed mid-reveal.  
**Fix:** use `rec.step(prompt, action)` to start prompt and action together;
result captions fire
ONLY after the claimed state is on screen and asserted. Slide captions go after
the reveal states settle.

### A verification pass said "OK" on a broken video
**Symptom:** all validators green; video still wrong.  
**Cause:** the check validated an implementation detail (burned text exists)
instead of the user-facing property (one readable caption layer).  
**Fix:** validate how the artifact is CONSUMED. A player renders video+SRT
together → validate that combination. If a defect only manifests at play time,
either automate that property or put "open it and look" in the checklist.

### Cross-machine pixel drift in slide frames
**Symptom:** frames differ run-to-run or across machines.  
**Cause:** system font stacks and VFR capture timing.  
**Fix:** slides use bundled fonts (Source Sans Pro) — verify with
`document.fonts` + computed styles. Pin viewport 1920x1080, DPR 1,
`reducedMotion`. Validation is behavioral + structural, never golden-image.

## Capture / recording

### Keystrokes silently do nothing in the terminal bridge
**Symptom:** TUI never reacts to typed keys; assertions on screen text fail.  
**Cause:** xterm.js captures keys in a hidden textarea; if it isn't focused the
keys never reach the PTY.  
**Fix:** `window.term.focus()` after page load AND before `type()`/`key()`.

### Recorded take files are empty (44-byte WAV headers)
**Symptom:** `--prepare` fails with "could not read duration"; takes ~44 bytes.  
**Cause A:** wrong key sequence — the session screen's `r` ENTERS the recording
screen; `r` again STARTS recording. A stray `s` stops nothing.  
**Cause B:** the environment has no audible input (quiet room / no mic).
Silence-trim empties inaudible takes downstream.  
**Fix:** measure take loudness (ffmpeg volumedetect) and record provenance; use
stand-in takes (ffmpeg sine — test INPUTS, like fixture videos) for pipeline
stages when input is inaudible, and say so in the report.

### Terminal app exits with console-agent noise
**Symptom:** `AttachConsole failed` stack trace from
`conpty_console_list_agent.js` at teardown.  
**Cause:** node-pty's kill spawns a console agent for an already-exited shell.  
**Fix:** track `onExit` and skip the kill when the process already exited.

### Recorded video timeline doesn't match wall clock
**Symptom:** captions land ~100-150ms off the action.  
**Cause:** Playwright's video clock ≠ `Date.now()`; capture starts at page
creation and frames carry their own timestamps.  
**Fix:** measure the skew once with a calibration flash (white page at known
wall times → find the flash in decoded frames; reference machine: −120ms) and
apply it in the cue builder. For exactness use raw CDP `Page.startScreencast`
(frames carry timestamps). Captions with ≥2s dwell absorb ±200ms.

### Duration drifts run-to-run; budget check flakes
**Symptom:** 60-90s budget fails at 95s on a slow runner.  
**Cause:** live interaction timing is machine-dependent.  
**Fix:** treat duration budget as tolerance-based; prefer measured values in
reports over planned ones.

## Rendering / composition

### Fragment stepping overshoots onto the next slide
**Symptom:** captured "slide 3 steps" that are actually slide 4.  
**Cause:** DOM `.fragment` count ≠ Reveal's step count — Triton reveal nests
`.fragment` on SVG `<g>` groups that Reveal steps with their parent. Also the
last slide never "overshoots" (nothing to advance to), so overshoot detection
alone never terminates.  
**Fix:** press ArrowRight until the slide index changes (then step back) OR
until a press reveals nothing new. Never count DOM nodes.

### Stop condition defeats itself; one state per slide
**Symptom:** capture loop ends after state 0 ("2 states for 2 slides").  
**Cause:** `if (revealed === step) break;` — a successful press always makes
revealed == step.  
**Fix:** compare against the PREVIOUS revealed count; break when unchanged.

### Layout directives render as literal text
**Symptom:** `:::columns` visible in output; no column layout.  
**Cause:** `:::name` syntax is dead — replaced by `<!-- name -->` comment
markers (layoutCommentProcessor). Only `:::video` remains live. Also: blank
lines between directive markers broke the comment form in one parser path.  
**Fix:** comment syntax; the validator now flags dead `:::` forms with the
replacement text (legacy-layout-directive lint).

### Columns parse but stack vertically
**Symptom:** `layout-columns` div present in DOM, `display: block`.  
**Cause:** the grid CSS lives only in one consumer's stylesheet; the shared
render surface never got it.  
**Fix:** layout styles belong in the shared preview surface (`--dp-*` tokens),
not per-host. Probe computed styles, not just DOM presence.

### Light theme shows white-on-white text
**Symptom:** background flips to white, text stays white.  
**Cause:** Reveal's theme hardcodes text colors; token swaps cover background
only.  
**Fix:** map theme colors onto the reveal surface explicitly (background AND
color for headings/paragraphs/lists/blockquotes).

### SRT embed fails with "Stream type specified multiple times"
**Symptom:** ffmpeg rejects the embed command.  
**Cause:** `-disposition:s:s:0` — invalid stream specifier form.  
**Fix:** `-disposition:s:0` (type `s`, index `0`).

### Validator output empty / null measurements
**Symptom:** `signalstats` metadata regex matches nothing.  
**Cause:** `metadata=print:file=-` writes to STDOUT, not stderr.  
**Fix:** parse stdout. (More generally: verify the measurement harness on a
known-positive sample before trusting a passing run.)

### "Permission denied" writing the output video
**Symptom:** ffmpeg can't open proof.mp4.  
**Cause:** a media player holds the previous file open (Windows).  
**Fix:** encode to a temp name, then rename with retries; report the lock
rather than crashing.

### Relative input paths break ffmpeg in a different cwd
**Symptom:** "No such file or directory" for a file that exists.  
**Cause:** relative paths resolved against the process cwd, not the output dir.  
**Fix:** pass absolute paths to ffmpeg, or run with an explicit cwd.

### Stills slideshow comes out longer than the sum of its durations
**Symptom:** a 4.5s slide segment measures 7.23s; total video overruns the
duration target even though every duration directive looks right.  
**Cause:** the concat demuxer + trailing bare `file` entry (the classic
slideshow recipe) double-displays the final still on a *filtered re-encode*:
the trailing entry's duration directive is ignored and the fps filter extends
it by the previous interval. Measured: 1+2s list encodes to 5.00s with
`fps=30` but 3.04s with `-c copy` — so the bug hides until you re-encode.
Adding an explicit `duration 0.040` to the trailing entry does NOT help.  
**Fix:** one command, N inputs, exact `-t` per still, concat filter:
`ffmpeg -loop 1 -t D0 -i s0.png -loop 1 -t D1 -i s1.png ... -filter_complex
"[0:v][1:v]...concat=n=N:v=1:a=0,fps=30,format=yuv420p"`. Verified exact.
Corollary: measure each assembled segment with ffprobe and compare against the
planned sum — do not trust the list arithmetic.

## VS Code (real VS Code window, `templates/vscode.mjs`)

### Captions drift from the actions by up to seconds
**Symptom:** a caption lands well before or after its action, by a different
amount each run.  
**Cause:** Electron's `recordVideo` starts at the first painted frame, which
came 130 ms to 2.75 s after launch in measured runs; no constant offset fits.  
**Fix:** `rec.calibrate()` before `rec.startClock()`. The red marker's first
frame in the recording fixes where the video starts; `finish()` trims from
that measurement and records it (`facts.videoClockCalibration`).

### An empty strip on the right of every frame
**Symptom:** about 300 CSS pixels of blank side bar squeeze the editor.  
**Cause:** the secondary side bar (where AI chat docks) opens empty, even with
AI features off.  
**Fix:** `workbench.secondarySideBar.defaultVisibility: hidden` (in
`RECORDING_SETTINGS`), then `rec.hideSecondarySideBar()` and assert width 0.

### A toast asks to open a git repository
**Symptom:** "A git repository was found in the parent folders…" sits in a
corner for many seconds.  
**Cause:** the throwaway profile lives inside the target repo (`.state/`), and
the git extension finds that repo.  
**Fix:** `git.openRepositoryInParentFolders: never` (in `RECORDING_SETTINGS`).
Assert `page.locator('.notification-toast').count()` is 0 in steps, so any
other notification fails the run instead of decorating it.

### A dialog or dropdown the scenario used is missing from the video
**Symptom:** a save dialog, a `<select>` list or a `<datalist>` was used, but
the recording never shows it.  
**Cause:** native dialogs and popups are drawn by the OS outside the page;
`recordVideo` records the page.  
**Fix:** `files.simpleDialog.enable: true` (in `RECORDING_SETTINGS`) for file
dialogs. Choose dropdown values by typing, or say in the report that the list
is not visible.

### Debug screenshots show only the top-left of the window
**Symptom:** `page.screenshot()` returns 1333x750 of a 1600x900 window, even
with `scale: 'css'`.  
**Cause:** at a zoom level above 0 (1.2 device pixels per CSS pixel), the
Electron screenshot crops.  
**Fix:** `rec.windowShot(file)`, which asks Electron for the whole window
(`webContents.capturePage()`).

### Locators find nothing inside a webview
**Cause:** a webview's content sits in a nested iframe, not in the page.  
**Fix:** `frameWith(page, selector)` returns the frame that has the selector.
Box its elements with `highlightIn(rec, locator)`: Playwright's bounding boxes
are in main-frame coordinates, which is what the overlay needs.

### A section the demo is not about fills the screen
**Symptom:** an expanded list (a problems box, say) covers what the caption
talks about; the app redraws it expanded on every tab switch.  
**Cause:** the app opens it by default. Clicking it closed after it appears is
too late: frames with it open are already recorded.  
**Fix:** `keepClosed(frame, selector)` closes it from a MutationObserver
callback, which runs before the next paint; call it again after the frame
reloads. Assert `openCount()` per step, and run `check-frames.mjs` on the
composed video with the section's colour. Match the tint, not only the
brightness: the editor's grey background is as dark as many accent colours.

### A highlight label covers the thing it points at
**Cause:** `labelPosition: 'auto'` tries inside the box first, which covers a
small target such as a button or a status bar item.  
**Fix:** `labelPosition: 'below'`; where there is no room below (the status
bar), no label, and let the caption name the target. Keep results and labels
above the bottom ~15% of the frame, where players draw subtitles.

### The frame review missed a menu that was on screen
**Cause:** frames were taken at caption midpoints only; menus, quick picks and
popups often close before the midpoint of their caption.  
**Fix:** `contact-sheets.mjs --at <seconds,...>` adds frames at action beats.

## Process / environment

### Windows: spawn npm fails (ENOENT / EINVAL)
**Cause:** npm is `npm.cmd`; Node ≥ 18.20 blocks `.cmd` spawns without a shell.  
**Fix:** `process.platform === 'win32' ? 'npm.cmd' : 'npm'` with
`{ shell: true }` for static args.

### Stale state changes results between runs
**Symptom:** second run of a scenario reports different match counts.  
**Cause:** workspace artifacts (project JSON, processed takes) leaked across
runs.  
**Fix:** reset the workspace to canonical inputs every run (keep only what a
scenario intentionally produces). Provenance markers (e.g. a `.stand-in` file)
beat re-inference from file properties.

### Expectations drifted from reality
**Symptom:** counts that "must be right" fail against actual output.  
**Fix:** capture the actual screen/output FIRST (dump it), write expectations
against the captured behavior, and keep the capture in the report as evidence
(`facts.resyncScreen`). Never adjust an expectation to match a wrong run without
understanding why the run was wrong.
