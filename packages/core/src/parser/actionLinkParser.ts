/**
 * Action link parser for extracting interactive elements from Markdown
 * Parses [text](action:type?params) syntax
 */

import { InteractiveElement } from '../models/slide';
import { ActionType, createAction } from '../models/action';
import { isKnownActionType } from '../models/actionSchema';

/**
 * Pattern for action links: [label](action:type?param=value&param2=value2)
 * Captures: label, type, params (query string)
 *
 * The type group accepts any registry-style identifier (letters + dots, e.g.
 * `validate.fileExists`); validity is checked against the schema registry,
 * never by this pattern.
 */
const ACTION_LINK_PATTERN = /\[([^\]]+)\]\(action:([a-zA-Z.]+)(?:\?([^)]*))?\)/g;

/**
 * A single `key=value` pair inside an action link's query string, with the
 * absolute character offsets of the key so diagnostics can point at it and
 * quick-fixes can rename it.
 */
export interface ActionLinkParam {
  /** Raw (URI-encoded) key as written */
  key: string;
  /** Raw (URI-encoded) value as written */
  value: string;
  /** Absolute offset of the key's first character in the content */
  keyStart: number;
  /** Absolute offset just past the key's last character */
  keyEnd: number;
}

/**
 * An `[label](action:type?...)` link located in markdown content.
 */
export interface ActionLinkMatch {
  /** Full matched text, including the surrounding [](...) */
  fullMatch: string;
  /** Link label (the text between [ and ]) */
  label: string;
  /** Action type (the part after `action:`) */
  type: string;
  /** Raw query string (without the leading `?`), or undefined when absent */
  queryString: string | undefined;
  /** Query-string pairs with key offsets */
  params: ActionLinkParam[];
  /** Absolute offset of the match start in the content */
  start: number;
  /** Absolute offset just past the match end */
  end: number;
  /** 1-based line of the match start */
  line: number;
  /** 1-based column of the match start */
  column: number;
}

/**
 * Find all action links in markdown content, with positions and per-param
 * key offsets. Single source of truth for the `action:` link syntax — used by
 * the link parser, the diagnostics provider, and the docs validator.
 */
export function findActionLinks(content: string): ActionLinkMatch[] {
  const lines = content.split('\n');
  const matches: ActionLinkMatch[] = [];

  ACTION_LINK_PATTERN.lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = ACTION_LINK_PATTERN.exec(content)) !== null) {
    const [fullMatch, label, type, queryString] = match;
    const start = match.index;
    const { line, column } = findPosition(content, start, lines);

    // Parse the query string with absolute key offsets. `params` starts at
    // `?` + 1 within the match; the captured group is the query string itself.
    const params: ActionLinkParam[] = [];
    if (queryString !== undefined) {
      const queryStart = start + fullMatch.indexOf('?') + 1;
      let offset = 0;
      for (const pair of queryString.split('&')) {
        const eq = pair.indexOf('=');
        const key = eq >= 0 ? pair.slice(0, eq) : pair;
        const value = eq >= 0 ? pair.slice(eq + 1) : '';
        if (key) {
          params.push({
            key,
            value,
            keyStart: queryStart + offset,
            keyEnd: queryStart + offset + key.length,
          });
        }
        offset += pair.length + 1; // +1 for the '&'
      }
    }

    matches.push({
      fullMatch,
      label,
      type,
      queryString,
      params,
      start,
      end: start + fullMatch.length,
      line,
      column,
    });
  }

  return matches;
}

/**
 * Add data-action-id hooks to inline `[label](action:...)` anchors that lack
 * one (injected action-block buttons already carry it). Fragment mapping in
 * auto-pilot and the recording-layout preflight both key off this attribute —
 * without it an inline-link action is misclassified as a slide-entry action
 * and fires its demo before the slide's fragments are revealed.
 */
export function annotateInlineActionIds(html: string, elements: InteractiveElement[]): string {
  /** Normalize an href for matching: HTML entities first (&amp; → &), then
   *  URI decoding — markdown-it escapes attribute values, so an href written
   *  as `a?x=1&y=2` arrives as `a?x=1&amp;y=2`. */
  const normalizeHref = (href: string): string => {
    const unescaped = href
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'");
    try {
      return decodeURIComponent(unescaped);
    } catch {
      return unescaped;
    }
  };

  const queues = new Map<string, string[]>();
  for (const el of elements) {
    const hrefMatch = /\]\(([^)]+)\)/.exec(el.rawLink);
    if (!hrefMatch) {
      continue;
    }
    const href = normalizeHref(hrefMatch[1]);
    const queue = queues.get(href) ?? [];
    queue.push(el.action.id);
    queues.set(href, queue);
  }
  return html.replace(/<a\s([^>]*\bhref="action:[^"]*"[^>]*)>/g, (tag, attrs: string) => {
    if (/\bdata-action-id=/.test(tag)) {
      return tag;
    }
    const hrefMatch = /\bhref="([^"]*)"/.exec(attrs);
    const href = normalizeHref(hrefMatch?.[1] ?? '');
    const queue = queues.get(href);
    const id = queue?.shift();
    return id ? `<a ${attrs} data-action-id="${id}">` : tag;
  });
}

/**
 * Parse action links from Markdown content
 */
export function parseActionLinks(content: string, slideIndex: number): InteractiveElement[] {
  const elements: InteractiveElement[] = [];

  for (const link of findActionLinks(content)) {
    // Validate action type (source of truth: the action schema registry)
    if (!isKnownActionType(link.type)) {
      continue;
    }

    // Parse query string to params
    const params = parseQueryString(link.queryString || '');

    // Create action
    const action = createAction(link.type, params, slideIndex);

    // Create interactive element
    const element: InteractiveElement = {
      id: generateElementId(slideIndex, elements.length),
      label: link.label,
      action,
      position: { line: link.line, column: link.column },
      rawLink: link.fullMatch,
    };

    elements.push(element);
  }

  return elements;
}

/**
 * Parse URL query string to params object
 */
function parseQueryString(queryString: string): Record<string, unknown> {
  if (!queryString) {
    return {};
  }

  const params: Record<string, unknown> = {};
  const pairs = queryString.split('&');

  for (const pair of pairs) {
    const [key, value] = pair.split('=');
    if (key) {
      // Decode URI component and parse value
      const decodedKey = decodeURIComponent(key);
      const decodedValue = value ? decodeURIComponent(value) : '';

      // Try to parse as number or boolean
      params[decodedKey] = parseValue(decodedValue);
    }
  }

  return params;
}

/**
 * Parse string value to appropriate type
 */
function parseValue(value: string): unknown {
  // Boolean
  if (value === 'true') {
    return true;
  }
  if (value === 'false') {
    return false;
  }

  // Number
  const num = Number(value);
  if (!isNaN(num) && value !== '') {
    return num;
  }

  // String
  return value;
}

/**
 * Find line and column position of match
 */
function findPosition(
  _content: string,
  matchIndex: number,
  lines: string[]
): { line: number; column: number } {
  let charCount = 0;

  for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
    const lineLength = lines[lineIndex].length + 1; // +1 for newline

    if (charCount + lineLength > matchIndex) {
      return {
        line: lineIndex + 1, // 1-based
        column: matchIndex - charCount + 1, // 1-based
      };
    }

    charCount += lineLength;
  }

  return { line: 1, column: 1 };
}

/**
 * Generate unique element ID
 */
function generateElementId(slideIndex: number, elementIndex: number): string {
  return `element-${slideIndex}-${elementIndex}-${Math.random().toString(36).substring(2, 7)}`;
}

/**
 * Extract action type and params from an action URI
 * Format: action:type?param=value
 */
export function parseActionUri(uri: string): { type: ActionType; params: Record<string, unknown> } | null {
  const match = uri.match(/^action:([a-zA-Z.]+)(?:\?(.*))?$/);

  if (!match) {
    return null;
  }

  const [, type, queryString] = match;

  if (!isKnownActionType(type)) {
    return null;
  }

  return {
    type,
    params: parseQueryString(queryString || ''),
  };
}
