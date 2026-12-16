/**
 * @cristianormazabal/deckpilot-render - Deckpilot video engine.
 *
 * Slide pacing plans (autoPilot), cue parsing, narration segments, and the
 * SRT/VTT caption scaffold. Pure logic + node builtins (fs/path in the caption
 * scaffold only); depends only on @cristianormazabal/deckpilot-core. No vscode imports, ever.
 *
 * Consumed by the VS Code extension (recording workflows) and the deckpilot
 * CLI (`deckpilot render video`). Keeping this package vscode-free is what
 * makes the headless renderer possible.
 */

// Slide pacing / auto-record plan
export {
  buildAutoPilotPlan,
  calculateDisplayTime,
  computeFragmentRevealOffsets,
  markDeferredReturns,
  extractFragmentTexts,
  extractFragmentDiagramSet,
  extractSlideText,
  resolveAutoPilotConfig,
  AUTOPILOT_TRIGGER_COST_MS,
} from './autoPilot';
export type {
  AutoPilotConfig,
  AutoPilotStep,
  AutoPilotSlideLayout,
  NarrationTiming,
} from './autoPilot';

// Cue parsing (voice cue comments + sidecar cues)
export { parseCues } from './cueParser';

// Narration segments
export { buildNarrationSegments } from './narrationSegments';

// SRT/VTT caption generation
export { CaptionsScaffoldGenerator } from './captionsScaffoldGenerator';

// Render pipeline (deckpilot render video)
export { composeSegments } from './compose';
export type { SegmentInput, ComposeResult, ComposeOptions } from './compose';
export { captureSegment, SETTLE_FRACTION, MAX_STEP_MS } from './capture';
export type { CaptureRequest, CaptureResult, SlideTiming } from './capture';
export { captionsToCues, validateManifest, CAPTION_DELAY_SEC } from './storyboard';
export type { StoryboardManifest, StoryboardSegment, DeckpilotSegment, DemoSegment, StoryboardCaption, CaptionTiming } from './storyboard';
export {
  countWords,
  splitSlides,
  measureDeck,
  measureSlide,
  formatSlide,
  MAX_WORDS_PER_SETTLED_SEC,
} from './readability';
export type { SlideReadability } from './readability';
export { measureNarration, measureSlideNarration, formatNarrationCue, DEFAULT_NARRATION_WORDS_PER_SECOND, MAX_NARRATION_SPEEDUP } from './narration';
export type { NarrationCue, SlideNarration } from './narration';
export { buildSrt, parseSrt, shiftCues, wrapCaption, srtTime } from './srt';
export type { CaptionCue } from './srt';
export * as renderFfmpeg from './ffmpeg';
