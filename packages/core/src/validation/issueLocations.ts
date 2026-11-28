/**
 * Issue location resolution — maps preflight ValidationIssues (keyed by slide
 * index) to 1-based document line numbers.
 *
 * Shared by the VS Code `Deckpilot: Validate Deck` command and the headless
 * `deckpilot validate` CLI so both report IDENTICAL file:line locations.
 */

import { Deck } from '../models/deck';
import { ValidationIssue } from './types';

/**
 * Resolve the 1-based document line for a validation issue.
 *
 * Priority:
 * 1. `issue.line` when the check populated it.
 * 2. The first line of the slide's source range that contains the issue's
 *    `target` (e.g. the offending file path or command), when recognizable.
 * 3. The first line of the slide's source range.
 * 4. Line 1.
 */
export function resolveIssueLine(issue: ValidationIssue, deck: Deck, content: string): number {
  if (issue.line !== undefined && issue.line > 0) {
    return issue.line;
  }

  const slide = deck.slides[issue.slideIndex];
  const start = slide?.sourceRange?.start;
  if (start === undefined) {
    return 1;
  }
  const end = slide?.sourceRange?.end ?? start;

  if (issue.target) {
    const lines = content.split('\n');
    for (let i = start; i <= end && i < lines.length; i++) {
      if (lines[i].includes(issue.target)) {
        return i + 1;
      }
    }
  }

  return start + 1;
}
