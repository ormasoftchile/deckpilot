/**
 * Slide `onEnter` actions — the actions that run automatically when a slide
 * becomes active (SlideFrontmatter.onEnter → Slide.onEnterActions).
 *
 * Entries use the same flat YAML shape as ` ```action ` blocks, so an author can
 * copy an action block under `onEnter` and have it fire on slide entry:
 *
 *   onEnter:
 *     - type: editor.highlight
 *       path: src/main.ts
 *       lines: 10-20
 *
 * The nested form declared by ActionDefinition (`params: {…}`) is accepted too.
 *
 * Presentation-only keys (`label`, `fragment`, `showCommand`) are dropped from
 * params exactly as actionBlockParser does — `onEnter` has no button to label.
 * Entries that are not objects, lack a `type`, or name an unknown action type
 * are skipped and reported as parse warnings: a bad entry must never throw or
 * take the slide's other actions down with it.
 */

import { Action, createAction } from '../models/action';
import { isKnownActionType } from '../models/actionSchema';
import type { SlideFrontmatter } from '../models/slide';

/**
 * Keys that are not action parameters. `params` is the nested parameter object;
 * the rest describe the rendered button and never reach the executor.
 */
const NON_PARAM_KEYS: ReadonlySet<string> = new Set([
  'type',
  'params',
  'label',
  'fragment',
  'showCommand',
]);

export interface OnEnterBuildResult {
  /** Actions to execute when the slide becomes active. */
  actions: Action[];
  /** Human-readable notes about entries that could not be used. */
  warnings: string[];
}

/**
 * Build the runtime actions declared by a slide's `onEnter` frontmatter.
 */
export function buildOnEnterActions(
  frontmatter: SlideFrontmatter | undefined,
  slideIndex: number
): OnEnterBuildResult {
  const entries = frontmatter?.onEnter;
  if (!Array.isArray(entries)) {
    return { actions: [], warnings: [] };
  }

  const actions: Action[] = [];
  const warnings: string[] = [];
  entries.forEach((entry, position) => {
    const action = toAction(entry, slideIndex);
    if (action) {
      actions.push(action);
    } else {
      warnings.push(
        `Slide ${slideIndex + 1}: ignoring onEnter entry #${position + 1} — expected {type: <action>, …} with a known action type.`
      );
    }
  });

  return { actions, warnings };
}

/**
 * Normalise one `onEnter` entry into an Action, or undefined if unusable.
 */
function toAction(entry: unknown, slideIndex: number): Action | undefined {
  if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
    return undefined;
  }

  const record = entry as Record<string, unknown>;
  const type = record.type;
  if (typeof type !== 'string' || !isKnownActionType(type)) {
    return undefined;
  }

  const params: Record<string, unknown> = {};

  // Nested form: `- type: x` followed by a `params:` mapping.
  const nested = record.params;
  if (typeof nested === 'object' && nested !== null && !Array.isArray(nested)) {
    Object.assign(params, nested);
  }

  // Flat form (same as an action block): every other key is a parameter.
  for (const [key, value] of Object.entries(record)) {
    if (!NON_PARAM_KEYS.has(key)) {
      params[key] = value;
    }
  }

  return createAction(type, params, slideIndex);
}
