/**
 * Slide readability validation.
 *
 * WHY: an earlier proof video passed every automated invariant (duration,
 * resolution, caption sync, assertion counts) while the Deckpilot slides were
 * unreadable — 39-72 words per slide held for 1.7-2.7s, i.e. 650-2050 wpm
 * required against a comfortable 160-200 wpm. Nothing checked it. This module
 * makes that a hard, measured failure instead of a silent one.
 *
 * The metric is words per SETTLED second: only the time the fully revealed
 * slide is on screen counts, because during a reveal step the content is not
 * yet readable. Settle times are measured by lib/slides.mjs during render and
 * passed in — not assumed from the storyboard.
 */

/** Max words per second of settled slide time. 3.5 w/s == 210 wpm (brisk but readable). */
export const MAX_WORDS_PER_SETTLED_SEC = 3.5;

/** Slides that must stay dense in the name of honesty are measured but not failed. */
const HONESTY_MARKER = 'Failures (verbatim)';

/**
 * Split deck markdown into per-slide bodies, frontmatter removed.
 * Deckpilot decks separate slides with an explicit `<!-- slide -->` marker.
 *
 * @param {string} deckMarkdown
 * @returns {string[]}
 */
export function splitSlides(deckMarkdown) {
  const body = deckMarkdown.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '');
  return body.split(/<!--\s*slide\s*-->/).map((s) => s.trim());
}

/**
 * Count readable words the way a viewer sees them. Heading markers, list
 * markers, emphasis markers and code ticks are decoration, not words — and
 * neither is a standalone punctuation token such as an em dash or slash.
 *
 * @param {string} slideText
 * @returns {number}
 */
export function countWords(slideText) {
  return slideText
    .replace(/^#+\s*/gm, '')
    .replace(/^\s*(?:[-*+]|\d+[.)])\s+/gm, '')
    .replace(/\*\*/g, '')
    .replace(/`/g, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .split(/\s+/)
    .filter((t) => /[A-Za-z0-9]/.test(t)).length;
}

/**
 * Measure one slide against its measured settled-on-screen time.
 *
 * @param {object} opts
 * @param {string} opts.text      Slide markdown body.
 * @param {number} opts.settleSec Seconds the fully revealed slide is on screen.
 * @returns {{ words: number, settleSec: number, wordsPerSec: number, readable: boolean, exempt: boolean }}
 */
export function measureSlide({ text, settleSec }) {
  const words = countWords(text);
  const wordsPerSec = settleSec > 0 ? words / settleSec : Infinity;
  const exempt = text.includes(HONESTY_MARKER);
  return {
    words,
    settleSec,
    wordsPerSec,
    readable: exempt || wordsPerSec <= MAX_WORDS_PER_SETTLED_SEC,
    exempt,
  };
}

/**
 * Check every slide of a deck.
 *
 * @param {object} opts
 * @param {string} opts.deckText            Deck markdown.
 * @param {string} [opts.deckPath]          For error messages.
 * @param {Array<{slideIndex:number, settleSec:number}>} opts.slideTimings
 *        Measured settle times from lib/slides.mjs (slide indices match the
 *        storyboard's `slides:` pick list).
 * @param {number[]} opts.slideOrder        Storyboard `slides:` indices used.
 * @returns {{ slides: object[], violations: object[] }}
 */
export function checkDeck({ deckText, deckPath = '(deck)', slideTimings, slideOrder }) {
  const all = splitSlides(deckText);
  const slides = [];
  const violations = [];

  slideOrder.forEach((slideIndex, order) => {
    const text = all[slideIndex] ?? '';
    const timing = slideTimings.find((t) => t.slideIndex === slideIndex);
    const settleSec = timing ? timing.settleSec : 0;
    const measured = measureSlide({ text, settleSec });
    const entry = { deckPath, slideIndex, order, ...measured };
    slides.push(entry);
    if (!measured.readable) {
      violations.push(entry);
    }
  });

  return { slides, violations };
}

/** Human-readable one-liner for a measured slide. */
export function formatSlide(entry) {
  const flag = entry.exempt ? 'EXEMPT (honesty: failure list)' : entry.readable ? 'ok' : 'TOO FAST';
  return (
    `${entry.deckPath} slide ${entry.slideIndex}: ` +
    `${String(entry.words).padStart(3)} words / ${entry.settleSec.toFixed(1)}s settled ` +
    `= ${entry.wordsPerSec === Infinity ? 'inf' : entry.wordsPerSec.toFixed(2)} w/s ` +
    `(${Math.round(entry.wordsPerSec * 60)} wpm) — ${flag}`
  );
}
