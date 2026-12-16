/**
 * Storyboard manifest types: the composition contract for
 * `deckpilot render video <storyboard.yaml>`.
 *
 * YAML parsing lives in the CLI (it already owns js-yaml); this module defines
 * the shape and validates it, so the render engine stays yaml-free.
 */
import type { CaptionCue } from './srt';

/**
 * Authored caption on a segment.
 *
 * Timing is anchored to what is actually on screen, not to a guessed number:
 * give `slide` and the cue starts once that slide's reveal has settled
 * (measured during capture) plus `delay`. A caption must not describe content
 * that is not yet readable — but it must not lag it either. `at` remains as an
 * absolute override for cues that are not tied to a slide.
 */
export interface StoryboardCaption {
  /** Absolute start, seconds relative to segment start. Ignored when `slide` is set. */
  at?: number;
  /** Index into the segment's `slides` list this caption belongs to. */
  slide?: number;
  /** Seconds after the slide settles before the cue appears. Default 0.25. */
  delay?: number;
  text: string;
}

/** Measured pacing used to anchor slide-relative captions. */
export interface CaptionTiming {
  slideDurationSec: number;
  /** Per-slide settle times, keyed by `order` in the segment's `slides` list. */
  slideTimings: Array<{ order: number; settleSec: number }>;
}

/** Default gap between a slide settling and its caption appearing. */
export const CAPTION_DELAY_SEC = 0.25;

/** A slice rendered headlessly from a Deckpilot deck. */
export interface DeckpilotSegment {
  id: string;
  type: 'deckpilot';
  title?: string;
  /** Path to the .deck.md, relative to the storyboard file. */
  deck: string;
  /** 0-based slide indices to render, in order. */
  slides: number[];
  /** Hold time per slide (seconds). */
  slide_duration: number;
  captions?: StoryboardCaption[];
  theme?: 'dark' | 'light';
}

/**
 * An externally recorded demo segment package (WP3 contract): the folder the
 * recording harness writes — video + segment-relative SRT + report.
 */
export interface DemoSegment {
  id: string;
  type: 'demo';
  title?: string;
  /** Directory containing <id>.webm|mp4 + <id>.srt (+ report.json). */
  package: string;
}

export type StoryboardSegment = DeckpilotSegment | DemoSegment;

export interface StoryboardManifest {
  meta: {
    title: string;
    feature?: string;
    app_under_test?: string;
    resolution?: string;
    fps?: number;
    audio?: string;
    narration_words_per_second?: number;
    duration_target_sec?: [number, number];
  };
  segments: StoryboardSegment[];
}

/**
 * Convert authored storyboard captions into segment-relative cues.
 *
 * Cue starts come from the measured settle time of the slide each caption
 * belongs to (see StoryboardCaption). Pass `timing` for slide-anchored cues;
 * captions using an absolute `at` work without it.
 */
export function captionsToCues(
  captions: StoryboardCaption[] | undefined,
  segmentMs: number,
  timing?: CaptionTiming,
): CaptionCue[] {
  const caps = captions ?? [];
  const startMsFor = (c: StoryboardCaption): number => {
    if (c.slide !== undefined) {
      // `settleSec` is how LONG the revealed slide stays up, so the moment it
      // settles is slideDurationSec - settleSec after the slide begins.
      const settle = timing?.slideTimings.find((s) => s.order === c.slide);
      if (!settle) {
        // Failing loud beats a caption that silently lands at the wrong moment.
        throw new Error(
          `caption "${c.text}" is anchored to slide ${c.slide}, but no settle timing was ` +
            `provided for it (pass CaptionTiming when a caption uses 'slide')`,
        );
      }
      const revealMs = Math.max(0, (timing?.slideDurationSec ?? 0) * 1000 - settle.settleSec * 1000);
      const delayMs = (c.delay ?? CAPTION_DELAY_SEC) * 1000;
      const slideStartMs = c.slide * (timing?.slideDurationSec ?? 0) * 1000;
      return Math.round(slideStartMs + revealMs + delayMs);
    }
    return Math.round((c.at ?? 0) * 1000);
  };
  return caps.map((c, i) => {
    const next = caps[i + 1];
    const startMs = startMsFor(c);
    // Hold the cue until the next one takes over; the last one runs to the end
    // of the segment so there is no trailing gap while the slide is still up.
    const rawEndMs = next ? startMsFor(next) - 250 : segmentMs;
    const endMs = Math.min(rawEndMs, segmentMs);
    if (endMs <= startMs) throw new Error(`caption "${c.text}" has no time before the next caption or segment end`);
    return { startMs, endMs, text: c.text };
  });
}

/** Validate a parsed manifest; returns error strings (empty = valid). */
export function validateManifest(m: unknown): string[] {
  const errors: string[] = [];
  const man = m as StoryboardManifest;
  if (!man || typeof man !== 'object') return ['storyboard must be a YAML object'];
  if (!man.meta?.title) errors.push('meta.title is required');
  const narrationRate = man.meta?.narration_words_per_second;
  if (narrationRate !== undefined && !(typeof narrationRate === 'number' && Number.isFinite(narrationRate) && narrationRate > 0)) {
    errors.push('meta.narration_words_per_second must be a positive finite number');
  }
  if (!Array.isArray(man.segments) || man.segments.length === 0) {
    errors.push('segments must be a non-empty array');
    return errors;
  }
  const ids = new Set<string>();
  for (const seg of man.segments) {
    const id = (seg as { id?: string }).id ?? '<missing>';
    if (!seg.id) errors.push('every segment needs an id');
    else if (ids.has(seg.id)) errors.push(`duplicate segment id '${seg.id}'`);
    else ids.add(seg.id);
    if (seg.type === 'deckpilot') {
      if (!seg.deck) errors.push(`segment '${seg.id}': deck is required`);
      if (!Array.isArray(seg.slides) || seg.slides.length === 0) errors.push(`segment '${seg.id}': slides must be a non-empty array`);
      if (!(typeof seg.slide_duration === 'number' && seg.slide_duration > 0)) errors.push(`segment '${seg.id}': slide_duration must be a positive number`);
      const slideCount = Array.isArray(seg.slides) ? seg.slides.length : 0;
      (seg.captions ?? []).forEach((c, i) => {
        const where = `segment '${seg.id}' caption ${i}`;
        if (c.slide !== undefined) {
          if (!Number.isInteger(c.slide) || c.slide < 0 || c.slide >= slideCount) {
            errors.push(`${where}: slide ${c.slide} is out of range (segment has ${slideCount} slide(s))`);
          }
          if (c.delay !== undefined && !(typeof c.delay === 'number' && c.delay >= 0)) {
            errors.push(`${where}: delay must be a non-negative number`);
          }
        } else if (typeof c.at !== 'number') {
          // Without either anchor there is no way to know when the cue belongs.
          errors.push(`${where}: needs 'slide' (anchor to when that slide settles) or 'at' (absolute seconds)`);
        }
        if (!c.text) errors.push(`${where}: text is required`);
      });
    } else if (seg.type === 'demo') {
      if (!seg.package) errors.push(`segment '${seg.id}': package is required`);
    } else {
      errors.push(`segment '${id}': unknown type '${(seg as { type?: string }).type}' (expected 'deckpilot' | 'demo')`);
    }
  }
  return errors;
}
