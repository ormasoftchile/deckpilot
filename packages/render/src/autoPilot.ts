/**
 * AutoPilot — drives a presentation using measured narration timing,
 * with cue text length as a fallback when no recording is available.
 *
 * Used with recording mode to produce a hands-free screen capture
 * with properly timed captions.
 */

import { Slide } from '@cristianormazabal/deckpilot-core/models/slide';
import { VoiceOverCue } from '@cristianormazabal/deckpilot-core/models/recording';
import { parseCues } from './cueParser';

/**
 * Configuration for auto-pilot pacing.
 */
export interface AutoPilotConfig {
  /** Words per minute for reading pace (default: 150) */
  wordsPerMinute: number;
  /** Minimum display time per slide/fragment in ms (default: 2500) */
  minDisplayMs: number;
  /** Extra delay after an action executes in ms (default: 1500) */
  actionDelayMs: number;
  /** Breathing room after measured narration in ms (default: 400) */
  narrationGapMs: number;
  /** Time to show a file/editor before returning to the deck in ms (default: 3000) */
  fileViewMs: number;
  /** Delay before first slide in ms (default: 1000) */
  initialDelayMs: number;
  /** Delay after last slide before stopping in ms (default: 2000) */
  finalDelayMs: number;
  /** Settle time after an action executes in ms (default: 1200) */
  postActionMs: number;
}

const DEFAULT_CONFIG: AutoPilotConfig = {
  wordsPerMinute: 150,
  minDisplayMs: 2500,
  actionDelayMs: 1500,
  narrationGapMs: 400,
  fileViewMs: 3000,
  initialDelayMs: 1000,
  finalDelayMs: 2000,
  postActionMs: 1200,
};

/**
 * A single step in the auto-pilot execution plan.
 */
export interface AutoPilotStep {
  /** What to do */
  type: 'advance' | 'trigger-action' | 'wait' | 'close-panel' | 'refocus' | 'restore-editors' | 'play-video';
  /** How long to wait after this step (ms) */
  durationMs: number;
  /** Slide index this step belongs to */
  slideIndex: number;
  /** Fragment index, if this step reveals a fragment */
  fragmentIndex?: number;
  /** Action ID, if this step triggers an action */
  actionId?: string;
  restoreEditors?: boolean;
  /** Description for logging */
  label: string;
  /** Intentional start on the published presentation timeline. */
  timelineStartMs?: number;
  /**
   * Narration cues starting during this step, relative to its start.
   * durationMs is the clip's span — the runtime clamps later markers so a
   * clip can never start before the previous clip's audio ends.
   */
  narrationCues?: Array<{ cueIndex: number; offsetMs: number; durationMs?: number }>;
  /**
   * When true, the step's demo cleanup (close file/panel, reveal the deck)
   * is deferred until after the next slide advance lands — so the outgoing
   * slide never flashes between the demo and the transition.
   */
  deferReturn?: boolean;}

export interface NarrationTiming {
  /** 1-based cue index matching the narration project/SRT entry. */
  cueIndex: number;
  /** Cue text used to guard against stale or reordered timing data. */
  text: string;
  /** Measured duration of the processed narration take. */
  durationMs: number;
}

export interface AutoPilotSlideLayout {
  fragmentCount: number;
  actionFragments: Record<string, number>;
}

/**
 * Resolve a partial config against built-in defaults.
 */
export function resolveAutoPilotConfig(config: Partial<AutoPilotConfig> = {}): AutoPilotConfig {
  return { ...DEFAULT_CONFIG, ...config };
}

/**
 * Build a complete execution plan for auto-piloting a deck.
 * The plan is a sequence of steps with calculated durations.
 */
export function buildAutoPilotPlan(
  slides: Slide[],
  config: Partial<AutoPilotConfig> = {},
  narrationTimings: readonly NarrationTiming[] = [],
  videoDurations: ReadonlyMap<number, number> = new Map(),
  renderedLayouts: readonly AutoPilotSlideLayout[] = [],
): AutoPilotStep[] {
  const cfg = resolveAutoPilotConfig(config);
  const cues = parseCues(slides);
  const measuredDurations = buildMeasuredDurationMap(cues, narrationTimings);
  const steps: AutoPilotStep[] = [];

  // Initial wait
  steps.push({
    type: 'wait',
    durationMs: cfg.initialDelayMs,
    slideIndex: 0,
    label: 'Initial delay',
  });

  for (let si = 0; si < slides.length; si++) {
    const layout = renderedLayouts[si];
    const slide = layout ? { ...slides[si], fragmentCount: layout.fragmentCount } : slides[si];

    if (si > 0) {
      // Advance to this slide
      steps.push({
        type: 'advance',
        durationMs: 0,
        slideIndex: si,
        label: `Advance to slide ${si + 1}`,
      });
    }

    if (slide.video) {
      const videoCues = cues.filter(cue => cue.slideIndex === si);
      const narrationSchedule = buildVideoNarrationSchedule(
        videoCues,
        measuredDurations,
        cfg.narrationGapMs,
      );
      steps.push({
        type: 'play-video',
        durationMs: Math.max(
          videoDurations.get(si) ?? 0,
          narrationSchedule.reduce(
            (latest, item) => Math.max(
              latest,
              item.offsetMs + item.durationMs + Math.max(0, cfg.narrationGapMs),
            ),
            0,
          ),
        ),
        slideIndex: si,
        label: `Play video: ${slide.video.id}`,
        narrationCues: narrationSchedule.map(item => ({
          cueIndex: cues.indexOf(item.cue) + 1,
          offsetMs: item.offsetMs,
        })),
      });
      continue;
    }

    const allSlideCues = cues.filter(cue => cue.slideIndex === si && cue.offsetMs === undefined);
    // `autoRecord: {skip: true}` opts an action out of auto-firing entirely:
    // no trigger step, and it never reserves a narration cue.
    const activeElements = slide.interactiveElements.filter(el => !isAutoRecordSkipped(el));
    const actionCues = new Map<string, VoiceOverCue>();
    const assignedCues = new Set<VoiceOverCue>();
    for (const element of activeElements) {
      const reference = (element.action.params?.autoRecord as { cue?: unknown } | undefined)?.cue;
      if (reference === undefined) {
        continue;
      }
      if (typeof reference !== 'number' || !Number.isInteger(reference) || reference < 1 || reference > allSlideCues.length) {
        throw new Error(`Slide ${si + 1}: autoRecord.cue must reference an existing cue by its 1-based slide-local index.`);
      }
      const cue = allSlideCues[reference - 1];
      if (assignedCues.has(cue)) {
        throw new Error(`Slide ${si + 1}: autoRecord.cue ${reference} is already assigned to another action.`);
      }
      actionCues.set(element.action.id, cue);
      assignedCues.add(cue);
    }
    const unassignedCues = cues.filter(cue => !assignedCues.has(cue));
    const slideCues = allSlideCues.filter(cue => !assignedCues.has(cue));
    const sequenceCuesAfterReveals = slide.fragmentCount > 0 &&
      slideCues.length > 0 &&
      slideCues.every(cue => cue.source !== 'comment');
    const sequenceStaticCues = slide.fragmentCount === 0 &&
      slideCues.length > 0 &&
      slideCues.every(cue => cue.source !== 'comment');
    if (sequenceStaticCues) {
      for (const cue of slideCues) {
        const cueMs = Math.round(calculateDisplayTime(cue.text, cfg, measuredDurations.get(cue)));
        steps.push({
          type: 'wait',
          durationMs: cueMs,
          slideIndex: si,
          label: `Slide ${si + 1}: "${truncate(cue.text, 40)}"`,
          narrationCues: [{ cueIndex: cues.indexOf(cue) + 1, offsetMs: 0, durationMs: cueMs }],
        });
      }
    } else if (!sequenceCuesAfterReveals) {
      const slideCue = findCue(unassignedCues, si, undefined);
      // Fall back to the slide's OWN visible text when there is no cue, so
      // cue-less slides get reading-pace display time instead of a flat
      // minimum that flashes by before any action demo.
      const slideText = slideCue?.text ?? extractSlideText(slides[si].content ?? '');
      const slideWait = Math.min(
        calculateDisplayTime(
          slideText,
          cfg,
          slideCue ? measuredDurations.get(slideCue) : undefined,
        ),
        MAX_SLIDE_DISPLAY_MS,
      );
      steps.push({
        type: 'wait',
        durationMs: slideWait,
        slideIndex: si,
        label: slideCue
          ? `Slide ${si + 1}: "${truncate(slideCue.text, 40)}"`
          : `Slide ${si + 1}: display`,
        ...(slideCue ? {
          narrationCues: [{
            cueIndex: cues.indexOf(slideCue) + 1,
            offsetMs: 0,
            durationMs: Math.round(calculateDisplayTime(slideCue.text, cfg, measuredDurations.get(slideCue))),
          }],
        } : {}),
      });
    }

    // Track ordinal of notable events on this slide (fragment reveals and
    // action result events), matching the same ordinal scheme used by
    // segmentBuilder so that voice[N] cues time both correctly.
    let notableOrdinal = 0;

    if (slide.fragmentCount > 0) {
      // Slide has fragments — advance through them one at a time.
      // Use the rendered HTML to determine each interactive element's exact
      // data-fragment index so that trigger-action steps fire only after the
      // element's containing fragment is revealed, not based on array position.
      const allElements = [...activeElements].sort(
        (a, b) => a.position.line - b.position.line,
      );

      // Map action.id → data-fragment index as assigned by processFragments.
      // Elements with data-no-fragment (fragment: false) are absent from the map
      // and will be triggered at slide-entry level (already visible on load).
      const fragMap = layout
        ? new Map(Object.entries(layout.actionFragments))
        : extractElementFragmentMap(slide.html);

      // Visible text per fragment, for reading-pace fallback timing.
      const fragmentTexts = extractFragmentTexts(slide.html);
      // Diagram fragments get view time, not reading time.
      const diagramFragments = extractFragmentDiagramSet(slide.html);

      // Elements not enclosed in any fragment → fire after slide-level wait
      const entryElements = allElements.filter(el => !fragMap.has(el.action.id));
      for (const el of entryElements) {
        notableOrdinal++;
        const actionCue = actionCues.get(el.action.id) ?? (sequenceCuesAfterReveals
          ? undefined
          : findCue(unassignedCues, si, notableOrdinal));
        addActionSteps(
          steps,
          el,
          si,
          undefined,
          cfg,
          actionCue?.text,
          actionCue ? measuredDurations.get(actionCue) : undefined,
          actionCue ? cues.indexOf(actionCue) + 1 : undefined,
        );
      }

      // Fragment/cue scheduling.
      //
      // Sidecar cues are a per-slide narration SCRIPT (2–3 sentences) while
      // fragments are content blocks — the counts rarely match 1:1. Mapping
      // cue N to fragment N made narration play over content it does not
      // describe yet ("the audio is visibly before the content"). For script
      // cues, each cue covers a proportional slice of the fragments: reveal
      // the whole slice first (quick beats), then play the cue with its
      // content on screen. Actions inside the slice fire after their cue.
      // Script cues pace the slide: with cues present, reveals spread INSIDE
      // the clips (see the cueDriven branch below).
      const cueDriven = sequenceCuesAfterReveals;

      // Fire the actions whose button lives in fragment fi (after a minimum
      // on-screen beat when no narration covers them).
      const triggerForFragment = (fi: number, coveredByCue: boolean): void => {
        const fragElements = allElements.filter(el => fragMap.get(el.action.id) === fi);
        if (fragElements.length > 0 && !coveredByCue) {
          steps.push({
            type: 'wait',
            durationMs: cfg.minDisplayMs,
            slideIndex: si,
            fragmentIndex: fi,
            label: `Fragment ${fi}: display`,
          });
        }
        for (const el of fragElements) {
          notableOrdinal++;
          const actionCue = actionCues.get(el.action.id) ?? (sequenceCuesAfterReveals
            ? undefined
            : findCue(unassignedCues, si, notableOrdinal));
          addActionSteps(
            steps,
            el,
            si,
            fi,
            cfg,
            actionCue?.text,
            actionCue ? measuredDurations.get(actionCue) : undefined,
            actionCue ? cues.indexOf(actionCue) + 1 : undefined,
          );
        }
      };

      if (cueDriven) {
        let covered = 0;
        for (let ci = 0; ci < slideCues.length; ci++) {
          const boundary = Math.ceil(((ci + 1) * slide.fragmentCount) / slideCues.length);
          const slice: number[] = [];
          for (let fi = covered + 1; fi <= boundary; fi++) {
            slice.push(fi);
          }
          const cue = slideCues[ci];
          const cueMs = Math.round(Math.min(
            calculateDisplayTime(cue.text, cfg, measuredDurations.get(cue)),
            MAX_SLIDE_DISPLAY_MS,
          ));
          if (slice.length === 0) {
            // More cues than fragments: the clip still plays (over the
            // already-visible content) — cues are never dropped from the
            // timeline or the assembled audio.
            notableOrdinal++;
            steps.push({
              type: 'wait',
              durationMs: cueMs,
              slideIndex: si,
              fragmentIndex: slide.fragmentCount,
              label: `Cue ${cues.indexOf(cue) + 1}: "${truncate(cue.text, 40)}"`,
              narrationCues: [{ cueIndex: cues.indexOf(cue) + 1, offsetMs: 0, durationMs: cueMs }],
            });
            continue;
          }
          // Tight coupling: the narration clip IS the timeline. Each fragment
          // reveals at the moment the clip reaches its words (word-position
          // matching against the cue text) — no flat beats before the clip,
          // and the next clip starts as this one ends: no dead air between
          // cues, bullets exactly when spoken.
          const revealOffsets = computeFragmentRevealOffsets(
            slice.map(fi => fragmentTexts.get(fi) ?? ''),
            cue.text,
            cueMs,
          );
          const demoReturns: Array<{ el: (typeof allElements)[number]; triggerOffset: number }> = [];
          const cueNumber = cues.indexOf(cue) + 1;
          let last = 0;
          // When the slice's single fragment is mentioned mid-clip, the clip
          // starts over the previous state and the reveal lands at its words.
          // The narration marker always sits at the clip's start.
          if (revealOffsets[0] > 0) {
            steps.push({
              type: 'wait',
              durationMs: revealOffsets[0],
              slideIndex: si,
              fragmentIndex: slice[0],
              label: `Cue ${cueNumber}: "${truncate(cue.text, 40)}"`,
              narrationCues: [{ cueIndex: cueNumber, offsetMs: 0, durationMs: cueMs }],
            });
            last = revealOffsets[0];
          }
          for (let j = 0; j < slice.length; j++) {
            const fi = slice[j];
            notableOrdinal++;
            steps.push({
              type: 'advance',
              durationMs: 0,
              slideIndex: si,
              fragmentIndex: fi,
              label: `Reveal fragment ${fi} on slide ${si + 1}`,
            });
            // Plain demos fire WITH their narration — at the moment their
            // fragment appears inside the clip. The clip continues over the
            // demo view; the (trimmed) return step closes it afterwards.
            if (revealOffsets[0] === 0 && j === 0) {
              // Clip starts exactly at this reveal: a zero-length marked wait
              // anchors the narration at the reveal, BEFORE any trigger cost.
              steps.push({
                type: 'wait',
                durationMs: 0,
                slideIndex: si,
                fragmentIndex: fi,
                label: `Cue ${cueNumber}: "${truncate(cue.text, 40)}"`,
                narrationCues: [{ cueIndex: cueNumber, offsetMs: 0, durationMs: cueMs }],
              });
            }
            for (const el of allElements.filter(el => fragMap.get(el.action.id) === fi)) {
              if (actionCues.has(el.action.id)) {
                continue; // explicit choreography keeps its post-clip hold
              }
              notableOrdinal++;
              const restoreEditors = (el.action.params?.autoRecord as { returnToDeck?: boolean } | undefined)?.returnToDeck === true;
              steps.push({
                type: 'trigger-action',
                durationMs: 0,
                slideIndex: si,
                fragmentIndex: fi,
                actionId: el.action.id,
                ...(restoreEditors ? { restoreEditors: true } : {}),
                label: `Execute action: ${el.label}`,
              });
              demoReturns.push({ el, triggerOffset: last });
            }
            const until = j + 1 < slice.length ? revealOffsets[j + 1] : cueMs;
            // NOTE: trigger-action's real cost (UI settle + post-action pause)
            // is absorbed at RUNTIME by the conductor's plan clock — do not
            // subtract it here too or the clip ends early and the next
            // narration slot overlaps this one ("invalid timing").
            steps.push({
              type: 'wait',
              durationMs: Math.max(0, until - last),
              slideIndex: si,
              fragmentIndex: fi,
              label: `Cue ${cueNumber} continues`,
            });
            last = until;
          }
          // Explicitly cued demos (autoRecord: {cue: N}) keep their post-clip
          // choreography: the reserved cue plays over the demo hold.
          for (const fi of slice) {
            for (const el of allElements.filter(el => fragMap.get(el.action.id) === fi)) {
              const cued = actionCues.get(el.action.id);
              if (!cued) {
                continue;
              }
              notableOrdinal++;
              addActionSteps(
                steps, el, si, fi, cfg, cued.text, measuredDurations.get(cued),
                cues.indexOf(cued) + 1,
              );
            }
          }
          // The clip tail already covered part of each demo's view hold.
          for (const { el, triggerOffset } of demoReturns) {
            pushDemoReturn(steps, el, si, cfg, cueMs - triggerOffset);
          }
          covered = boundary;
        }
      } else {
      for (let fi = 1; fi <= slide.fragmentCount; fi++) {
        // Advance (reveals next fragment) — counts as a notable event
        notableOrdinal++;
        steps.push({
          type: 'advance',
          durationMs: 0,
          slideIndex: si,
          fragmentIndex: fi,
          label: `Reveal fragment ${fi} on slide ${si + 1}`,
        });

        // Fragment cue wait — looked up by ordinal, not by fi
        const fragCue = sequenceCuesAfterReveals
          ? slideCues.length > 1 ? slideCues[fi - 1] : undefined
          : findCue(unassignedCues, si, notableOrdinal);
        // Fragments without narration get reading-pace display time from their
        // own visible text — a flat minimum flashes the slide's content by and
        // fires actions before the audience can read anything. Diagram
        // fragments get view time instead of reading time.
        const fragText = fragCue?.text ?? fragmentTexts.get(fi);
        const diagramViewMs = !fragCue && !fragText && diagramFragments.has(fi)
          ? cfg.fileViewMs
          : undefined;
        const fragWait = Math.min(
          diagramViewMs ?? calculateDisplayTime(
            fragText,
            cfg,
            fragCue ? measuredDurations.get(fragCue) : undefined,
          ),
          MAX_SLIDE_DISPLAY_MS,
        );
        if (fragCue || !sequenceCuesAfterReveals) {
          steps.push({
            type: 'wait',
            durationMs: fragWait,
            slideIndex: si,
            fragmentIndex: fi,
            label: fragCue
              ? `Fragment ${fi}: "${truncate(fragCue.text, 40)}"`
              : `Fragment ${fi}: display`,
            ...(fragCue ? {
              narrationCues: [{
                cueIndex: cues.indexOf(fragCue) + 1,
                offsetMs: 0,
                durationMs: Math.round(calculateDisplayTime(fragCue.text, cfg, measuredDurations.get(fragCue))),
              }],
            } : {}),
          });
        }

        // Fire all elements whose button is inside this specific fragment
        triggerForFragment(fi, fragCue !== undefined);
      }
      }
    } else {
      // No fragments — trigger all interactive elements on slide load
      // (skipped elements excluded above).
      for (const el of activeElements) {
        notableOrdinal++;
        const actionCue = actionCues.get(el.action.id) ?? (sequenceStaticCues ? undefined : findCue(unassignedCues, si, notableOrdinal));
        addActionSteps(
          steps,
          el,
          si,
          undefined,
          cfg,
          actionCue?.text,
          actionCue ? measuredDurations.get(actionCue) : undefined,
          actionCue ? cues.indexOf(actionCue) + 1 : undefined,
        );
      }
    }
  }

  // Final wait
  steps.push({
    type: 'wait',
    durationMs: cfg.finalDelayMs,
    slideIndex: slides.length - 1,
    label: 'Final delay',
  });

  // Mark demo returns whose cleanup must wait for the next slide: closing the
  // demo AFTER the advance lands means the outgoing slide never flashes
  // between the demo and the transition.
  markDeferredReturns(steps);

  let timelineStartMs = 0;
  for (const step of steps) {
    step.timelineStartMs = timelineStartMs;
    timelineStartMs += step.durationMs;
  }
  return steps;
}

/**
 * Compute when each fragment of a cue's slice should reveal, relative to the
 * cue's clip (0 = clip start, cueMs = clip end). Tightly ties bullets to the
 * narrated audio: a fragment reveals when the clip REACHES ITS WORDS — the
 * first occurrence of any of its significant words in the cue text — falling
 * back to an even split when nothing matches. Always monotonic, first
 * fragment at 0.
 */
export function computeFragmentRevealOffsets(
  fragmentTexts: readonly string[],
  cueText: string,
  cueMs: number,
): number[] {
  const n = fragmentTexts.length;
  const offsets = new Array<number>(n).fill(0);
  if (n === 0 || cueMs <= 0) {
    return offsets;
  }
  const words = (text: string): string[] =>
    text.toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length > 0);
  const cueWords = words(cueText);

  for (let j = 0; j < n; j++) {
    // Multi-fragment slices anchor their first fragment at clip start (the
    // slide's new content begins with the narration); single-fragment slices
    // follow their words wherever they fall mid-clip.
    if (j === 0 && n > 1) {
      continue;
    }
    // Even-split slot as the default target for this fragment.
    let target = Math.round((cueMs * j) / n);
    const stem = (w: string): string => (w.length > 3 && w.endsWith('s') ? w.slice(0, -1) : w);
    const fragWords = words(fragmentTexts[j] ?? '');
    let found = -1;
    for (const word of fragWords) {
      if (word.length < 3) {
        continue;
      }
      const idx = cueWords.findIndex(cw => stem(cw) === stem(word));
      if (idx !== -1 && (found === -1 || idx < found)) {
        found = idx;
      }
    }
    if (found !== -1 && cueWords.length > 0) {
      target = Math.round((found / cueWords.length) * cueMs);
    }
    offsets[j] = target;
  }

  // Monotonic: every reveal lands, strictly after the previous one.
  for (let j = 1; j < n; j++) {
    offsets[j] = Math.min(cueMs, Math.max(offsets[j], offsets[j - 1] + 1));
  }
  return offsets;
}

/**
 * Mark demo-return steps whose cleanup defers to the next slide advance.
 * A return immediately followed by a slide-level advance closes its demo
 * AFTER the advance lands (see conductor's pendingDemoCleanup) — otherwise
 * the outgoing slide flashes full-screen between the demo and the
 * transition. Fragment reveals and mid-slide waits do NOT defer: the demo
 * must close before same-slide content continues.
 */
export function markDeferredReturns(steps: AutoPilotStep[]): void {
  for (let i = 0; i < steps.length - 1; i++) {
    const step = steps[i];
    const next = steps[i + 1];
    if (
      (step.type === 'refocus' || step.type === 'restore-editors' || step.type === 'close-panel') &&
      next.type === 'advance' &&
      next.fragmentIndex === undefined
    ) {
      step.deferReturn = true;
    }
  }
}

/**
 * Extract the visible text of each fragment (data-fragment="N") from the
 * slide's rendered HTML, for reading-pace fallback timing. Tagged elements
 * contribute their inner text; multiple elements per fragment concatenate.
 * Diagram internals (rendered SVG, source-fallback code, script/style) are
 * not prose — the audience views the picture, so they don't count.
 */
export function extractFragmentTexts(html: string): Map<number, string> {
  return extractFragmentContent(html).texts;
}

/**
 * Fragments that contain a diagram block (whose dwell should be view time,
 * not reading time).
 */
export function extractFragmentDiagramSet(html: string): Set<number> {
  return extractFragmentContent(html).diagrams;
}

function extractFragmentContent(html: string): { texts: Map<number, string>; diagrams: Set<number> } {
  const texts = new Map<number, string>();
  const diagrams = new Set<number>();
  const tagPattern = /<(\w+)((?:[^>"']|"[^"]*"|'[^']*')*data-fragment="(\d+)"(?:[^>"']|"[^"]*"|'[^']*')*)>([\s\S]*?)<\/\1>/g;
  let match: RegExpExecArray | null;
  while ((match = tagPattern.exec(html)) !== null) {
    const fragmentIndex = parseInt(match[3], 10);
    const elementHtml = match[0];
    if (/class="[^"]*diagram-block/.test(elementHtml) || /<svg[\s\S]*?<\/svg>/.test(elementHtml)) {
      diagrams.add(fragmentIndex);
    }
    const inner = match[4]
      .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<pre[^>]*diagram-block__source-fallback[^>]*>[\s\S]*?<\/pre>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&[a-z#0-9]+;/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!inner) {
      continue;
    }
    texts.set(fragmentIndex, (texts.get(fragmentIndex) ? texts.get(fragmentIndex) + ' ' : '') + inner);
  }
  return { texts, diagrams };
}

/**
 * Whether an interactive element opted out of auto-firing via
 * `autoRecord: {skip: true}`.
 */
function isAutoRecordSkipped(el: { action: { params?: Record<string, unknown> } }): boolean {
  return (el.action.params?.autoRecord as { skip?: unknown } | undefined)?.skip === true;
}

/**
 * Extract a map of Action.id → data-fragment index from the slide's
 * rendered HTML.  The HTML produced by the parser has each interactive
 * button's wrapping <p> annotated with data-fragment="N" by processFragments.
 * We scan for data-action-id occurrences and look backwards to find the
 * nearest data-fragment attribute — that attribute belongs to the element's
 * enclosing fragment container.
 *
 * Keys are Action.id values (from data-action-id attribute), not
 * InteractiveElement.id values — callers must use el.action.id for lookups.
 *
 * Elements that are not inside any fragment (data-no-fragment or not wrapped
 * by a fragment element) will be absent from the returned map.
 */
function extractElementFragmentMap(html: string): Map<string, number> {
  const map = new Map<string, number>();
  const actionIdRegex = /data-action-id="([^"]+)"/g;
  let match: RegExpExecArray | null;
  while ((match = actionIdRegex.exec(html)) !== null) {
    const actionId = match[1];
    const before = html.slice(0, match.index);
    // Find the last data-fragment="N" that appears before this data-action-id
    const lastFragPos = before.lastIndexOf('data-fragment="');
    if (lastFragPos !== -1) {
      const fragStr = before.slice(lastFragPos + 'data-fragment="'.length);
      const fragNumEnd = fragStr.indexOf('"');
      if (fragNumEnd !== -1) {
        const fragNum = parseInt(fragStr.slice(0, fragNumEnd), 10);
        if (!isNaN(fragNum)) {
          map.set(actionId, fragNum);
        }
      }
    }
  }
  return map;
}

/**
 * Push the demo-return steps (view hold + cleanup) for an action whose demo
 * already ran during a narration clip. The clip's tail covered part of the
 * hold, so the return duration is trimmed by clipTailMs — no dead air after
 * the narration ends.
 */
/**
 * Which surfaces an action can leave open: a terminal panel and/or a file or
 * highlight demo.
 *
 * A `sequence` runs its steps through the same executors, so a `terminal.run`
 * buried in one shows a panel exactly like a standalone action. The follow-up
 * cleanup has to look inside sequences too, or recordings end with stray
 * terminals and open files. Depth-limited because YAML aliases could nest.
 */
function actionSurfaces(
  action: { type: string; params?: Record<string, unknown> },
  depth = 0,
): { terminal: boolean; file: boolean } {
  if (action.type === 'terminal.run') {
    return { terminal: true, file: false };
  }
  if (action.type === 'file.open' || action.type === 'editor.highlight') {
    return { terminal: false, file: true };
  }
  if (action.type !== 'sequence' || depth > 5) {
    return { terminal: false, file: false };
  }

  const rawSteps = action.params?.steps;
  const steps = Array.isArray(rawSteps) ? rawSteps as Array<Record<string, unknown>> : [];
  const surfaces = { terminal: false, file: false };
  for (const step of steps) {
    if (!step || typeof step.type !== 'string') {
      continue;
    }
    // Steps arrive nested (`params: {...}`) or flat (parameter keys next to type).
    const nested = step.params && typeof step.params === 'object' && !Array.isArray(step.params)
      ? step.params as Record<string, unknown>
      : step;
    const inner = actionSurfaces({ type: step.type, params: nested }, depth + 1);
    surfaces.terminal = surfaces.terminal || inner.terminal;
    surfaces.file = surfaces.file || inner.file;
  }
  return surfaces;
}

function pushDemoReturn(
  steps: AutoPilotStep[],
  el: { action: { id: string; type: string; params?: Record<string, unknown> }; label: string },
  slideIndex: number,
  cfg: AutoPilotConfig,
  clipTailMs: number,
): void {
  const editorDemo = el.action.params?.autoRecord as { viewMs?: number; returnToDeck?: boolean } | undefined;
  const restoreEditors = editorDemo?.returnToDeck === true;
  const surfaces = actionSurfaces(el.action);
  const trim = (ms: number): number => Math.max(0, ms - clipTailMs);
  if (restoreEditors) {
    const requestedMs = typeof editorDemo?.viewMs === 'number' && Number.isFinite(editorDemo.viewMs) && editorDemo.viewMs >= 0
      ? editorDemo.viewMs : cfg.fileViewMs;
    steps.push({
      type: 'restore-editors',
      durationMs: trim(requestedMs),
      slideIndex,
      label: `View demo (${el.label}) then return to deck`,
    });
  } else if (surfaces.terminal) {
    steps.push({
      type: 'wait',
      durationMs: trim(cfg.fileViewMs),
      slideIndex,
      label: `View terminal output (${el.label})`,
    });
    steps.push({
      type: 'close-panel',
      durationMs: 0,
      slideIndex,
      label: 'Close terminal panel',
    });
    if (surfaces.file) {
      steps.push({
        type: 'refocus',
        durationMs: 0,
        slideIndex,
        label: `Close demo files (${el.label})`,
      });
    }
  } else if (surfaces.file) {
    steps.push({
      type: 'refocus',
      durationMs: trim(cfg.fileViewMs),
      slideIndex,
      label: `View file (${el.label}) then return to deck`,
    });
  }
}

/**
 * Add action trigger + follow-up steps (refocus / close-panel) for one element.
 */
function addActionSteps(
  steps: AutoPilotStep[],
  el: { action: { id: string; type: string; params?: Record<string, unknown> }; label: string },
  slideIndex: number,
  fragmentIndex: number | undefined,
  cfg: AutoPilotConfig,
  cueText?: string,
  measuredDurationMs?: number,
  cueIndex?: number,
): void {
  const editorDemo = el.action.params?.autoRecord as { viewMs?: number; returnToDeck?: boolean } | undefined;
  const restoreEditors = editorDemo?.returnToDeck === true;
  const surfaces = actionSurfaces(el.action);
  steps.push({
    type: 'trigger-action',
    durationMs: 0,
    slideIndex,
    fragmentIndex,
    actionId: el.action.id,
    ...(restoreEditors ? { restoreEditors: true } : {}),
    label: `Execute action: ${el.label}`,
  });

  // Wait at least as long as it takes to read the voice cue.
  // For actions that open a panel or file, also respect fileViewMs.
  const cueMs = calculateDisplayTime(cueText, cfg, measuredDurationMs);
  const viewMs = Math.max(cfg.fileViewMs, cueMs);
  const narrationCues = cueIndex !== undefined
    ? [{ cueIndex, offsetMs: 0, durationMs: Math.round(cueMs) }]
    : undefined;

  if (restoreEditors) {
    const requestedMs = typeof editorDemo?.viewMs === 'number' && Number.isFinite(editorDemo.viewMs) && editorDemo.viewMs >= 0
      ? editorDemo.viewMs : cfg.fileViewMs;
    steps.push({
      type: 'restore-editors',
      durationMs: Math.max(requestedMs, cueMs),
      slideIndex,
      label: `View demo (${el.label}) then return to deck`,
      narrationCues,
    });
  } else if (surfaces.terminal) {
    // Let the terminal command execute and output be visible
    steps.push({
      type: 'wait',
      durationMs: viewMs,
      slideIndex,
      label: `View terminal output (${el.label})`,
      narrationCues,
    });
    steps.push({
      type: 'close-panel',
      durationMs: 0,
      slideIndex,
      label: 'Close terminal panel',
    });
    if (surfaces.file) {
      steps.push({
        type: 'refocus',
        durationMs: 0,
        slideIndex,
        label: `Close demo files (${el.label})`,
      });
    }
  } else if (surfaces.file) {
    steps.push({
      type: 'refocus',
      durationMs: viewMs,
      slideIndex,
      label: `View file (${el.label}) then return to deck`,
      narrationCues,
    });
  } else {
    // debug.start, vscode.command, sequence, etc. — no panel to view,
    // but still wait for the voice cue to finish before advancing.
    steps.push({
      type: 'wait',
      durationMs: cueMs,
      slideIndex,
      label: `Post-action pause (${el.label})`,
      narrationCues,
    });
  }
}

/**
 * Extract the visible reading text from raw slide markdown — used as the
 * reading-pace fallback when a slide has no narration cue. Strips markup,
 * code fences, comments and media, keeps link labels (visible text).
 */
export function extractSlideText(content: string): string {
  return content
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, ' ')
    .replace(/^\s*[-*+>]\s+/gm, ' ')
    .replace(/[*_`~]+/g, ' ')
    .replace(/\|/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Upper bound for a cue-less slide's reading-pace display time. */
const MAX_SLIDE_DISPLAY_MS = 30_000;

/**
 * UI-settle pause the executor waits before firing an action in auto-pilot
 * mode (see conductor's executeAction). Its wall time — like any step
 * overrun — is absorbed by the conductor's plan clock at RUNTIME; the plan
 * builder must not pre-subtract it.
 */
export const AUTOPILOT_TRIGGER_COST_MS = 300;

/**
 * Calculate display time for a text based on word count and WPM.
 */
export function calculateDisplayTime(
  text: string | undefined,
  config: AutoPilotConfig = DEFAULT_CONFIG,
  measuredDurationMs?: number,
): number {
  if (measuredDurationMs !== undefined) {
    return measuredDurationMs + Math.max(0, config.narrationGapMs);
  }
  if (!text || text.trim().length === 0) {
    return config.minDisplayMs;
  }
  const words = text.trim().split(/\s+/).length;
  const readingMs = (words / config.wordsPerMinute) * 60 * 1000;
  return Math.max(readingMs, config.minDisplayMs);
}

function buildMeasuredDurationMap(
  cues: VoiceOverCue[],
  narrationTimings: readonly NarrationTiming[],
): Map<VoiceOverCue, number> {
  const measuredDurations = new Map<VoiceOverCue, number>();
  for (const timing of narrationTimings) {
    const cue = cues[timing.cueIndex - 1];
    if (!cue || normalizeCueText(cue.text) !== normalizeCueText(timing.text)) {
      continue;
    }
    if (!Number.isFinite(timing.durationMs) || timing.durationMs <= 0) {
      continue;
    }
    measuredDurations.set(cue, Math.round(timing.durationMs));
  }
  return measuredDurations;
}

function normalizeCueText(text: string): string {
  return text.trim().replace(/\s+/g, ' ').toLowerCase();
}

function buildVideoNarrationSchedule(
  cues: VoiceOverCue[],
  measuredDurations: ReadonlyMap<VoiceOverCue, number>,
  narrationGapMs: number,
): Array<{ cue: VoiceOverCue; offsetMs: number; durationMs: number }> {
  const schedule: Array<{ cue: VoiceOverCue; offsetMs: number; durationMs: number }> = [];
  let latestEndMs = 0;
  for (const cue of cues) {
    const durationMs = measuredDurations.get(cue);
    if (durationMs === undefined) {
      continue;
    }
    const startMs = cue.offsetMs ?? latestEndMs;
    schedule.push({ cue, offsetMs: startMs, durationMs });
    latestEndMs = Math.max(
      latestEndMs,
      startMs + durationMs + Math.max(0, narrationGapMs),
    );
  }
  return schedule;
}

/**
 * Find a cue for a specific slide and optional fragment.
 */
function findCue(
  cues: VoiceOverCue[],
  slideIndex: number,
  fragmentIndex: number | undefined,
): VoiceOverCue | undefined {
  if (fragmentIndex !== undefined) {
    return cues.find(c => c.slideIndex === slideIndex && c.fragmentIndex === fragmentIndex);
  }
  return cues.find(c => c.slideIndex === slideIndex && c.fragmentIndex === undefined);
}

function truncate(text: string, maxLen: number): string {
  return text.length > maxLen ? text.substring(0, maxLen) + '...' : text;
}
