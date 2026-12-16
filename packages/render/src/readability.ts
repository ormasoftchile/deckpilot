/**
 * Slide readability measurement.
 *
 * WHY: a proof video can pass every automated invariant (duration, resolution,
 * caption sync, assertion counts) while the slides are unreadable. Measured on
 * a real render: 39-72 words per slide held for 1.7-2.7s, i.e. 650-2050 wpm
 * required against a comfortable 160-200 wpm. Nothing checked it.
 *
 * The metric is words per SETTLED second: only the time the fully revealed
 * slide is on screen counts, because during a reveal step the content is not
 * yet readable. Settle times are measured during capture and passed in — never
 * assumed from the storyboard.
 */

import { matter } from '@cristianormazabal/deckpilot-core/parser/frontmatter';
import { parseSlides } from '@cristianormazabal/deckpilot-core/parser/slideParser';
import { resolveSlideBreakConfig } from '@cristianormazabal/deckpilot-core/parser/slideBreakResolver';

/** Max words per second of settled slide time. 3.5 w/s == 210 wpm (brisk but readable). */
export const MAX_WORDS_PER_SETTLED_SEC = 3.5;

/**
 * Slides that must stay dense in the name of honesty (a verbatim failure list)
 * are measured and reported but not failed.
 */
const HONESTY_MARKER = 'Failures (verbatim)';

/** Split deck markdown into per-slide bodies, frontmatter removed. */
export function splitSlides(deckMarkdown: string): string[] {
  const { data, content } = matter(deckMarkdown);
  const config = resolveSlideBreakConfig(data.slideBreak ?? data.split);
  return parseSlides(content, { slideBreak: config.mode, headingLevels: config.headingLevels })
    .map(slide => slide.content.trim())
    .filter(slide => slide.replace(/<!--[\s\S]*?-->/g, '').trim().length > 0);
}

/**
 * Count readable words the way a viewer sees them. Heading markers, list
 * markers, emphasis markers and code ticks are decoration, not words — and
 * neither is a standalone punctuation token such as an em dash or slash.
 */
export function countWords(slideText: string): number {
  return slideText
    .replace(/^#+\s*/gm, '')
    .replace(/^\s*(?:[-*+]|\d+[.)])\s+/gm, '')
    .replace(/\*\*/g, '')
    .replace(/`/g, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .split(/\s+/)
    .filter((t) => /[A-Za-z0-9]/.test(t)).length;
}

export interface SlideReadability {
  slideIndex: number;
  order: number;
  words: number;
  settleSec: number;
  wordsPerSec: number;
  readable: boolean;
  /** Exempt because it is a verbatim failure list — measured, not failed. */
  exempt: boolean;
}

/** Measure one slide against its measured settled-on-screen time. */
export function measureSlide(opts: {
  text: string;
  settleSec: number;
  slideIndex: number;
  order: number;
}): SlideReadability {
  const words = countWords(opts.text);
  const wordsPerSec = opts.settleSec > 0 ? words / opts.settleSec : Number.POSITIVE_INFINITY;
  const exempt = opts.text.includes(HONESTY_MARKER);
  return {
    slideIndex: opts.slideIndex,
    order: opts.order,
    words,
    settleSec: opts.settleSec,
    wordsPerSec,
    readable: exempt || wordsPerSec <= MAX_WORDS_PER_SETTLED_SEC,
    exempt,
  };
}

/**
 * Measure every rendered slide of a deck.
 *
 * @param deckText deck markdown
 * @param slideTimings measured settle times, in the segment's slide order
 */
export function measureDeck(
  deckText: string,
  slideTimings: Array<{ slideIndex: number; order: number; settleSec: number }>,
): SlideReadability[] {
  const all = splitSlides(deckText);
  return slideTimings.map((t) =>
    measureSlide({
      text: all[t.slideIndex] ?? '',
      settleSec: t.settleSec,
      slideIndex: t.slideIndex,
      order: t.order,
    }),
  );
}

/** Human-readable one-liner for a measured slide. */
export function formatSlide(entry: SlideReadability): string {
  const flag = entry.exempt
    ? 'EXEMPT (honesty: failure list)'
    : entry.readable
      ? 'ok'
      : 'TOO FAST';
  return (
    `slide ${entry.slideIndex}: ` +
    `${String(entry.words).padStart(3)} words / ${entry.settleSec.toFixed(1)}s settled ` +
    `= ${entry.wordsPerSec === Number.POSITIVE_INFINITY ? 'inf' : entry.wordsPerSec.toFixed(2)} w/s ` +
    `(${Math.round(entry.wordsPerSec * 60)} wpm) — ${flag}`
  );
}
