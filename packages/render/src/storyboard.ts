/**
 * Storyboard manifest types: the composition contract for
 * `deckpilot render video <storyboard.yaml>`.
 *
 * YAML parsing lives in the CLI (it already owns js-yaml); this module defines
 * the shape and validates it, so the render engine stays yaml-free.
 */
import type { CaptionCue } from './srt';

/** Authored caption on a segment: `at` seconds relative to segment start. */
export interface StoryboardCaption {
  at: number;
  text: string;
}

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
    duration_target_sec?: [number, number];
  };
  segments: StoryboardSegment[];
}

/** Convert authored storyboard captions into segment-relative cues. */
export function captionsToCues(captions: StoryboardCaption[] | undefined, segmentMs: number): CaptionCue[] {
  const caps = captions ?? [];
  return caps.map((c, i) => {
    const next = caps[i + 1];
    const startMs = Math.round(c.at * 1000);
    let endMs = next ? Math.round(next.at * 1000) - 250 : startMs + 5000;
    if (endMs - startMs < 2000) endMs = startMs + 2000; // readable floor
    endMs = Math.min(endMs, segmentMs);                 // never past the segment
    return { startMs, endMs, text: c.text };
  });
}

/** Validate a parsed manifest; returns error strings (empty = valid). */
export function validateManifest(m: unknown): string[] {
  const errors: string[] = [];
  const man = m as StoryboardManifest;
  if (!man || typeof man !== 'object') return ['storyboard must be a YAML object'];
  if (!man.meta?.title) errors.push('meta.title is required');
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
    } else if (seg.type === 'demo') {
      if (!seg.package) errors.push(`segment '${seg.id}': package is required`);
    } else {
      errors.push(`segment '${id}': unknown type '${(seg as { type?: string }).type}' (expected 'deckpilot' | 'demo')`);
    }
  }
  return errors;
}
