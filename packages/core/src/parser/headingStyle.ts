/**
 * Heading style — turns `heading:` frontmatter preferences into data
 * attributes on the slide's title headings (h1/h2).
 *
 * Resolved at parse time and written into the slide HTML itself, so every
 * render stack (presentation webview, live preview, web viewer) picks the
 * style up without host-specific plumbing — the CSS keys off
 * `data-heading-align` / `data-heading-rule`.
 *
 * Base look (no attributes): titles centered with a separator rule.
 *   frontmatter `heading: {align: left, rule: false}` opts out per deck;
 *   the same block in slide frontmatter opts out per slide (slide wins).
 */

import type { HeadingPreferences } from '../models/slide';

/**
 * Merge deck-level and slide-level heading preferences (slide wins).
 */
export function resolveHeadingPreferences(
  deck: HeadingPreferences | undefined,
  slide: HeadingPreferences | undefined,
): HeadingPreferences {
  return { ...deck, ...slide };
}

/**
 * Annotate every h1/h2 open tag in rendered slide HTML with the resolved
 * heading preferences. h3+ sub-headings (used inside layout containers) are
 * intentionally untouched. No-op when nothing is set — the CSS base look
 * already matches the defaults.
 */
export function annotateHeadingStyle(html: string, prefs: HeadingPreferences): string {
  if (prefs.align === undefined && prefs.rule === undefined) {
    return html;
  }
  const attrs =
    (prefs.align !== undefined ? ` data-heading-align="${prefs.align}"` : '') +
    (prefs.rule !== undefined ? ` data-heading-rule="${prefs.rule ? 'on' : 'off'}"` : '');
  return html.replace(/<h([12])((?:\s[^>]*)?)>/g, (_match, level: string, rest: string) => {
    return `<h${level}${rest ?? ''}${attrs}>`;
  });
}
