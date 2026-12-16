import type { CaptionCue } from './srt';
import { countWords } from './readability';

export const DEFAULT_NARRATION_WORDS_PER_SECOND = 2.3;
export const MAX_NARRATION_SPEEDUP = 1.08;

export interface NarrationCue {
  startMs: number;
  endMs: number;
  words: number;
  spokenSec: number;
  minimumSec: number;
  durationSec: number;
  pass: boolean;
}

export interface SlideNarration {
  words: number;
  durationSec: number;
  revealSec: number;
  requiredSec: number;
  pass: boolean;
}

export function measureNarration(
  cues: CaptionCue[],
  wordsPerSecond = DEFAULT_NARRATION_WORDS_PER_SECOND,
): NarrationCue[] {
  return cues.map(cue => {
    const words = countWords(cue.text);
    const spokenSec = words / wordsPerSecond;
    const minimumSec = spokenSec / MAX_NARRATION_SPEEDUP;
    const durationSec = (cue.endMs - cue.startMs) / 1000;
    return { startMs: cue.startMs, endMs: cue.endMs, words, spokenSec, minimumSec, durationSec, pass: durationSec >= minimumSec };
  });
}

export function measureSlideNarration(opts: {
  texts: string[];
  durationSec: number;
  revealSec: number;
  wordsPerSecond?: number;
}): SlideNarration {
  const words = opts.texts.reduce((total, text) => total + countWords(text), 0);
  const requiredSec = words / (opts.wordsPerSecond ?? DEFAULT_NARRATION_WORDS_PER_SECOND) + opts.revealSec;
  return { words, durationSec: opts.durationSec, revealSec: opts.revealSec, requiredSec, pass: opts.durationSec >= requiredSec };
}

export function formatNarrationCue(cue: NarrationCue, index: number): string {
  return `cue ${index + 1}: ${(cue.startMs / 1000).toFixed(3)}s -> ${(cue.endMs / 1000).toFixed(3)}s | ` +
    `${cue.words} words | spoken ${cue.spokenSec.toFixed(3)}s | minimum ${cue.minimumSec.toFixed(3)}s | ${cue.pass ? 'PASS' : 'FAIL'}`;
}