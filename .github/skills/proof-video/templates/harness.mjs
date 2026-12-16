/**
 * ScenarioRunner — the recording harness for proof-video demo scenarios.
 *
 * FROZEN TEMPLATE. Copy into <target-repo>/proof/scenarios/lib/ and treat as
 * validated infrastructure: fix bugs in a PR against the skill, not ad hoc in
 * a demo. It wraps Playwright with the pieces the video experiment needs:
 *
 *  - deterministic initial conditions (fresh context, fixed 1920x1080 viewport)
 *  - real recording via Playwright's recordVideo (in-browser screencast; works
 *    headless — frames come from the browser compositor, not a screen grab)
 *  - caption collection with recording-relative timestamps, exported as SRT on
 *    the VIDEO's timeline (the only place capture-side sync can live)
 *  - soft assertion collection (expected/actual recorded; failures are never
 *    swallowed or fabricated)
 *  - terminal scenarios: a real native app runs under a ConPTY and is
 *    rendered/driven through xterm.js (see term.mjs — native TUIs have no web
 *    UI; this is the smallest bridge that keeps pixels genuine)
 *
 * finish() emits a SEGMENT PACKAGE — the contract `deckpilot render video`
 * ingests:
 *   segments/<id>/<id>.webm   raw recording (preserved untouched)
 *   segments/<id>/<id>.srt    captions on the video timeline
 *   segments/<id>/report.json assertions, captions, timing, provenance
 */
import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { AsyncLocalStorage } from 'node:async_hooks';
import { chromium } from 'playwright';
import {
  actAndVerify, readElement, waitFor, exists as uiExistsProbe, runWinapp,
} from './winapp.mjs';

const execFileAsync = promisify(execFile);

/**
 * The native highlight tool (built separately — see references/surfaces-map.md).
 * Binary name is `highlight-cli`; override with WINHIGHLIGHT_EXE.
 */
const WINHIGHLIGHT = process.env.WINHIGHLIGHT_EXE ?? 'highlight-cli';
const FFMPEG = process.env.FFMPEG_EXE ?? 'ffmpeg';

/**
 * Build `highlight-cli` argv from a plain options object.
 *
 * Deliberately PURE and exported: the tool is built separately, so this is the
 * part that can be unit-tested and reviewed against its contract today. Every
 * flag here must exist in the tool.
 */
export function nativeHighlightArgs(opts = {}) {
  const {
    window: win, where, rect, style, label, color, opacity,
    duration, probe, json, noAnimation, waitVisible, clear,
  } = opts;
  const args = [];
  if (clear) return ['--clear'];
  if (probe) args.push('--probe');
  if (json) args.push('--json');
  if (win !== undefined) args.push('--window', String(win));
  if (where !== undefined) args.push('--where', String(where));
  // Escape hatch for surfaces UIA cannot see: explicit physical pixels.
  if (rect) args.push('--rect', `${Math.round(rect.x)},${Math.round(rect.y)},${Math.round(rect.width)},${Math.round(rect.height)}`);
  if (style) args.push('--style', String(style));
  if (label) args.push('--label', String(label));
  if (color) args.push('--color', String(color).replace(/^#/, ''));
  if (opacity !== undefined) args.push('--opacity', String(opacity));
  if (noAnimation) args.push('--no-animation');
  // Guarantee the overlay is on screen before the process exits, so a
  // non-blocking call cannot race the next screenshot. Required tool behaviour.
  if (waitVisible !== false) args.push('--wait-visible');
  if (duration !== undefined) args.push('--duration', String(Math.max(0, Math.round(duration))));
  return args;
}

export function placeHighlightLabel({ box, label, viewport, obstacles = [], position = 'auto' }) {
  if (!['inside', 'below', 'auto'].includes(position)) throw new Error('labelPosition must be inside, below, or auto');
  const inside = { x: box.x + 8, y: box.y + 8 };
  const below = { x: box.x, y: box.y + box.height + 8 };
  const clamp = point => ({
    x: Math.max(0, Math.min(point.x, viewport.width - label.width)),
    y: Math.max(0, Math.min(point.y, viewport.height - label.height)),
  });
  if (position !== 'auto') return clamp(position === 'inside' ? inside : below);
  if (label.width > viewport.width || label.height > viewport.height) return null;
  const candidates = [inside, below, { x: box.x, y: box.y - label.height - 8 }];
  const horizontal = [0, viewport.width - label.width, ...obstacles.flatMap(rect => [rect.x - label.width - 8, rect.x + rect.width + 8])];
  const vertical = [0, viewport.height - label.height, ...obstacles.flatMap(rect => [rect.y - label.height - 8, rect.y + rect.height + 8])];
  for (const y of vertical) for (const x of horizontal) candidates.push({ x, y });
  return candidates.map(clamp).find(point => obstacles.every(rect =>
    point.x + label.width <= rect.x || point.x >= rect.x + rect.width ||
    point.y + label.height <= rect.y || point.y >= rect.y + rect.height,
  )) ?? null;
}

const CURSOR_CSS = `
  .pf-cursor { position: fixed; left: 0; top: 0; width: 22px; height: 22px;
    border: 2.5px solid #38bdf8; border-radius: 50%; background: rgba(56,189,248,.18);
    transform: translate(-50%,-50%); pointer-events: none; z-index: 2147483647;
    box-shadow: 0 0 12px rgba(56,189,248,.55); }
  .pf-cursor.pf-down { width: 16px; height: 16px; background: rgba(56,189,248,.55); }
  .pf-ripple { position: fixed; border: 3px solid #38bdf8; border-radius: 50%;
    transform: translate(-50%,-50%); pointer-events: none; z-index: 2147483646;
    animation: pf-ripple .55s ease-out forwards; }
  @keyframes pf-ripple { from { width: 16px; height: 16px; opacity: .9; }
    to { width: 92px; height: 92px; opacity: 0; } }
  .pf-hovered { outline: 3px solid rgba(56,189,248,.85) !important; outline-offset: 2px; }
  .pf-region { position: fixed; border: 3px solid #38bdf8; border-radius: 8px;
    pointer-events: none; z-index: 2147483645; animation: pf-region-in .18s ease-out;
    box-shadow: 0 0 20px rgba(56,189,248,.5), inset 0 0 20px rgba(56,189,248,.1); }
  .pf-region.pf-region-pulse {
    animation: pf-region-in .18s ease-out, pf-region-pulse 1.6s ease-in-out infinite; }
  @keyframes pf-region-in { from { opacity: 0; transform: scale(.985); } to { opacity: 1; transform: scale(1); } }
  @keyframes pf-region-pulse {
    0%, 100% { box-shadow: 0 0 14px rgba(56,189,248,.4); }
    50%      { box-shadow: 0 0 30px rgba(56,189,248,.8); } }
  .pf-region-label { position: absolute; left: 0; top: -30px; padding: 3px 10px;
    border-radius: 6px; background: rgba(56,189,248,.92); color: #06202e;
    font: 600 15px/1.35 ui-sans-serif, system-ui, sans-serif;
    letter-spacing: .2px; width: max-content; max-width: calc(100vw - 16px);
    box-sizing: border-box; white-space: normal; overflow-wrap: anywhere; }
`;

const CURSOR_JS = `
  (() => {
    if (window.__pfCursorInstalled) return;
    window.__pfCursorInstalled = true;
    const install = () => {
      if (!document.documentElement || !document.body) return false;
      const style = document.createElement('style');
      style.id = 'pf-overlay-style';
      style.textContent = ${JSON.stringify(CURSOR_CSS)};
      document.documentElement.appendChild(style);
      const dot = document.createElement('div');
      dot.className = 'pf-cursor';
      document.documentElement.appendChild(dot);
      let hovered = null;
      const INTERACTIVE = 'button, a, input, select, textarea, summary, [role="button"]';
      document.addEventListener('mousemove', (e) => {
        dot.style.left = e.clientX + 'px';
        dot.style.top = e.clientY + 'px';
        const el = e.target && e.target.closest ? e.target.closest(INTERACTIVE) : null;
        if (hovered && hovered !== el) hovered.classList.remove('pf-hovered');
        if (el) el.classList.add('pf-hovered');
        hovered = el;
      }, { capture: true, passive: true });
      document.addEventListener('mousedown', (e) => {
        dot.classList.add('pf-down');
        const ring = document.createElement('div');
        ring.className = 'pf-ripple';
        ring.style.left = e.clientX + 'px';
        ring.style.top = e.clientY + 'px';
        document.documentElement.appendChild(ring);
        setTimeout(() => ring.remove(), 600);
      }, { capture: true, passive: true });
      document.addEventListener('mouseup', () => dot.classList.remove('pf-down'), { capture: true, passive: true });
      return true;
    };
    if (!install()) document.addEventListener('DOMContentLoaded', install, { once: true });
  })();
`;

/** Wrap caption text to ~42 chars per line. */
export function wrapCaption(text, width = 42) {
  const words = text.split(/\s+/);
  const lines = [];
  let line = '';
  for (const w of words) {
    if (line && (line + ' ' + w).length > width) { lines.push(line); line = w; }
    else line = line ? line + ' ' + w : w;
  }
  if (line) lines.push(line);
  return lines.join('\n');
}

/** Format milliseconds as an SRT timestamp HH:MM:SS,mmm. */
export function srtTime(ms) {
  const c = Math.max(0, Math.round(ms));
  const h = Math.floor(c / 3600000);
  const m = Math.floor((c % 3600000) / 60000);
  const s = Math.floor((c % 60000) / 1000);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(c % 1000).padStart(3, '0')}`;
}

/** Build SRT content from cues. */
export function buildSrt(cues) {
  return cues.map((c, i) => `${i + 1}\n${srtTime(c.startMs)} --> ${srtTime(c.endMs)}\n${wrapCaption(c.text)}\n`).join('\n');
}

/**
 * Caption clock calibration. Playwright's video clock and Date.now() are
 * different timelines (capture starts at page creation). MEASURED offset on
 * the reference machine: ~-120ms (a flash at wall-rel 873ms landed at video-rel
 * 760ms). For exactness, recalibrate per machine (see pitfalls.md) or record
 * via raw CDP screencast (frames carry timestamps).
 */
export const VIDEO_CLOCK_OFFSET_MS = -120;
const CUT_BEFORE_NEXT_MS = 250;

/** Wall-clock caption events -> video-timeline cues (never overlapping). */
export function cuesFromEvents(events, durationMs, clockOffsetMs = VIDEO_CLOCK_OFFSET_MS) {
  return events.map((c, i) => {
    const next = events[i + 1];
    const startMs = Math.max(0, Math.round(c.atMs + clockOffsetMs));
    const nextStartMs = next ? Math.max(0, Math.round(next.atMs + clockOffsetMs)) : durationMs;
    const endMs = Math.min(nextStartMs - (next ? CUT_BEFORE_NEXT_MS : 0), durationMs);
    if (endMs <= startMs) throw new Error('Caption events are too close; record with narration pacing enabled.');
    return { startMs, endMs, text: c.text };
  });
}

export class ScenarioRunner {
  constructor({ id, rootDir, narrationWordsPerSecond = Number(process.env.DECKPILOT_NARRATION_WORDS_PER_SECOND ?? 2.3), clock }) {
    if (!Number.isFinite(narrationWordsPerSecond) || narrationWordsPerSecond <= 0) {
      throw new Error('narrationWordsPerSecond must be a positive finite number');
    }
    this.narrationWordsPerSecond = narrationWordsPerSecond;
    this.clock = clock ?? { now: () => Date.now(), sleep: ms => new Promise(resolve => setTimeout(resolve, ms)) };
    this._narrationUntil = 0;
    this._queue = Promise.resolve();
    this._stepScope = new AsyncLocalStorage();
    this._pacedObjects = new WeakMap();
    this.id = id;
    this.rootDir = rootDir;
    this.segDir = path.join(rootDir, 'segments', id);
    this.assertions = [];
    this.captionEvents = [];
    this.facts = {};
    this.highlights = [];
    // CI mode: assertions without recording. Set by build.mjs --verify-only.
    this.verifyOnly = process.env.PROOF_VERIFY_ONLY === '1';
    this.server = null;
    this.term = null;
    this.t0 = 0;
    this.tEnd = 0;
    this.trimStartMs = 0;
    this._captionOffsetMs = VIDEO_CLOCK_OFFSET_MS;
  }

  /** Free-form observed facts preserved in the segment report. */
  fact(key, value) {
    this.facts[key] = value;
    return this;
  }

  /** Caption with recording-relative timestamp (from recording start). */
  cap(text) {
    if (this._stepScope.getStore()?.active) throw new Error('Use a separate step for another caption.');
    this._enqueue(() => this._beginCaption(text));
    return this;
  }

  _beginCaption(text) {
    const now = this.clock.now();
    const words = text.replace(/<!--[\s\S]*?-->/g, '').split(/\s+/).filter(word => /[A-Za-z0-9]/.test(word)).length;
    this.captionEvents.push({ atMs: now - this.t0, text });
    this._narrationUntil = now + Math.ceil(words / this.narrationWordsPerSecond * 1000) + CUT_BEFORE_NEXT_MS;
  }

  step(text, action) {
    if (this._stepScope.getStore()?.active) throw new Error('Steps cannot be nested.');
    return this._enqueue(async () => {
      this._beginCaption(text);
      const scope = { active: true };
      try {
        return await this._stepScope.run(scope, () => action(this.page));
      } finally {
        scope.active = false;
      }
    });
  }

  _enqueue(action) {
    if (this._stepScope.getStore()?.active) return Promise.resolve().then(action);
    const queued = this._queue.then(async () => {
      while (this.clock.now() < this._narrationUntil) {
        await this.clock.sleep(this._narrationUntil - this.clock.now());
      }
      return action();
    });
    this._queue = queued;
    return queued;
  }

  async _waitForNarration() {
    await this._enqueue(() => {});
  }

  async startClock() {
    return this._enqueue(() => {
      if (this.captionEvents.length || this.highlights.length || this._clockStarted) {
        throw new Error('Call startClock before any captions or highlights; the clock may already have started.');
      }
      if (!this.page && !this.screenCapture && !this.verifyOnly) throw new Error('Launch a recording before startClock.');
      const now = this.clock.now();
      const boundary = now - this.t0 + VIDEO_CLOCK_OFFSET_MS;
      this.trimStartMs = Math.max(0, boundary);
      this._captionOffsetMs = boundary - this.trimStartMs;
      this.t0 = now;
      this._clockStarted = true;
    });
  }

  _pacePage(object) {
    if (!object) return object;
    if (Array.isArray(object)) return object.map(item => this._pacePage(item));
    if (this._pacedObjects.has(object)) return this._pacedObjects.get(object);
    const actions = new Set([
      'goto', 'reload', 'goBack', 'goForward', 'setContent', 'click', 'dblclick', 'tap', 'fill',
      'type', 'press', 'pressSequentially', 'check', 'uncheck', 'setChecked', 'selectOption',
      'setInputFiles', 'clear', 'focus', 'blur', 'hover', 'dragTo', 'dragAndDrop', 'dispatchEvent',
      'evaluate', 'evaluateHandle', 'addScriptTag', 'addStyleTag', 'emulateMedia', 'setViewportSize',
      'bringToFront', 'close', 'down', 'up', 'move', 'wheel', 'insertText', 'touchStart', 'touchMove', 'touchEnd',
    ]);
    const builders = new Set([
      'locator', 'getByAltText', 'getByLabel', 'getByPlaceholder', 'getByRole', 'getByTestId',
      'getByText', 'getByTitle', 'first', 'last', 'nth', 'filter', 'and', 'or', 'frameLocator',
      'frame', 'mainFrame', 'frames', 'contentFrame', 'ownerFrame', '$', '$$', 'waitForSelector',
      'elementHandle', 'elementHandles', 'all', 'childFrames', 'page', 'asElement',
    ]);
    const proxy = new Proxy(object, {
      get: (target, property) => {
        const value = Reflect.get(target, property, target);
        if (['keyboard', 'mouse', 'touchscreen'].includes(property)) return this._pacePage(value);
        if (typeof value !== 'function') return value;
        if (actions.has(property)) return (...args) => this._enqueue(() => value.apply(target, args));
        return (...args) => {
          const result = value.apply(target, args);
          if (builders.has(property)) {
            return result?.then ? result.then(item => this._pacePage(item)) : this._pacePage(result);
          }
          return result === target ? proxy : result;
        };
      },
    });
    this._pacedObjects.set(object, proxy);
    return proxy;
  }

  /** Soft assertion: records expected/actual, never throws on mismatch. */
  check(name, expected, actual) {
    const passed = JSON.stringify(expected) === JSON.stringify(actual);
    this.assertions.push({ name, expected, actual, passed });
    return passed;
  }

  /** Soft boolean assertion with detail. */
  checkTrue(name, condition, detail) {
    const passed = !!condition;
    this.assertions.push({ name, expected: true, actual: passed, detail, passed });
    return passed;
  }

  /**
   * Draw a highlight border around a region of the recorded page.
   *
   * Use this to point the viewer at exactly the control or state a caption is
   * talking about. The box is `pointer-events: none`, so it can never affect
   * the interactions being driven or the DOM state being asserted on.
   *
   * Note the overlay lives INSIDE the Playwright page, so it can paint over a
   * web UI or over the xterm.js terminal page — but not over a native window
   * captured by an external recorder.
   *
   * @param {string|{x:number,y:number,width:number,height:number}} target
   *        CSS selector, or a viewport rect in CSS pixels.
   * @param {object}  [opts]
   * @param {number}  [opts.hold=2500]  ms to keep it visible (0 = return at once).
   * @param {string}  [opts.color]      border/accent colour (default theme blue).
  * @param {string}  [opts.label]      short chip associated with the box.
  * @param {'inside'|'below'|'auto'} [opts.labelPosition='auto'] viewport-safe placement.
   * @param {boolean} [opts.pulse=true] gently animate so the eye is drawn to it.
   * @returns {Promise<{ id: string, clear: () => Promise<void> }>}
   */
  /**
   * Install the overlay stylesheet if it is not already present.
   *
   * `launchTerm()` does not run CURSOR_JS (a keyboard-driven TUI needs no mouse
   * cursor), so the terminal page never gets the stylesheet that styles
   * `.pf-region`. Without it a highlight is created but renders as a
   * border-less, invisible div. Check the DOM rather than trusting a flag, so a
   * page navigation cannot leave us thinking styles are installed when they are
   * not.
   */
  async _ensureOverlayStyles() {
    await this.page.evaluate(`window.__pfPlaceHighlightLabel = ${placeHighlightLabel.toString()}; void 0;`);
    await this.page.evaluate((css) => {
      if (document.getElementById('pf-overlay-style')) return;
      const style = document.createElement('style');
      style.id = 'pf-overlay-style';
      style.textContent = css;
      document.documentElement.appendChild(style);
    }, CURSOR_CSS);
  }

  async highlight(target, { hold = 2500, color = '#38bdf8', label, labelPosition = 'auto', pulse = true } = {}) {
    if (!['inside', 'below', 'auto'].includes(labelPosition)) throw new Error('labelPosition must be inside, below, or auto');
    await this._ensureOverlayStyles();
    const rect = typeof target === 'string'
      ? await this.page.evaluate((sel) => {
          const el = document.querySelector(sel);
          if (!el) return null;
          const r = el.getBoundingClientRect();
          return { x: r.left, y: r.top, width: r.width, height: r.height };
        }, target)
      : target;
    if (!rect) throw new Error(`highlight: no element matches ${JSON.stringify(target)}`);
    const id = 'pfh-' + Math.random().toString(36).slice(2, 9);
    await this.page.evaluate(({ id, rect, color, label, labelPosition, pulse, selector }) => {
      const box = document.createElement('div');
      box.id = id;
      box.className = 'pf-region' + (pulse ? ' pf-region-pulse' : '');
      box.style.borderColor = color;
      box.style.left = `${rect.x - 6}px`;
      box.style.top = `${rect.y - 6}px`;
      box.style.width = `${rect.width + 12}px`;
      box.style.height = `${rect.height + 12}px`;
      let chip;
      if (label) {
        chip = document.createElement('div');
        chip.className = 'pf-region-label';
        chip.style.background = color;
        chip.textContent = label;
        box.appendChild(chip);
      }
      document.documentElement.appendChild(box);
      const follow = () => {
        if (!box.isConnected) return;
        if (selector) {
          const element = document.querySelector(selector);
          const bounds = element?.getBoundingClientRect();
          box.style.display = bounds?.width && bounds?.height ? '' : 'none';
          if (bounds) {
            box.style.left = `${bounds.left - 6}px`;
            box.style.top = `${bounds.top - 6}px`;
            box.style.width = `${bounds.width + 12}px`;
            box.style.height = `${bounds.height + 12}px`;
          }
        }
        if (chip) {
          const bounds = box.getBoundingClientRect();
          const size = chip.getBoundingClientRect();
          const obstacles = [...document.querySelectorAll('.pf-region, .pf-region-label')]
            .filter(element => element !== box && element !== chip && !box.contains(element))
            .map(element => element.getBoundingClientRect())
            .filter(bounds => bounds.width && bounds.height)
            .map(bounds => ({ x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height }));
          const point = window.__pfPlaceHighlightLabel({
            box: { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height },
            label: { width: size.width, height: size.height },
            viewport: { width: innerWidth, height: innerHeight }, obstacles, position: labelPosition,
          });
          chip.style.visibility = point ? 'visible' : 'hidden';
          if (point) {
            chip.style.left = `${point.x - bounds.x - box.clientLeft}px`;
            chip.style.top = `${point.y - bounds.y - box.clientTop}px`;
          }
        }
        requestAnimationFrame(follow);
      };
      follow();
    }, { id, rect, color, label, labelPosition, pulse, selector: typeof target === 'string' ? target : undefined });
    const clear = () => this.page.evaluate((i) => { document.getElementById(i)?.remove(); }, id);
    if (hold > 0) {
      await this.pause(hold);
      await clear();
    }
    return { id, clear };
  }

  /**
   * Highlight one line of the terminal screen by its text.
   *
   * xterm.js's DOM renderer gives one element per row, so a pattern becomes an
   * exact viewport rect. For a canvas/WebGL renderer (no row elements) this
   * falls back to mapping the matching line index onto the viewport grid.
   *
   * @param {RegExp|string} pattern matched against the row's text.
   * @param {object} [opts] same options as {@link ScenarioRunner#highlight}.
   */
  async highlightTerm(pattern, opts = {}) {
    const source = pattern instanceof RegExp ? pattern.source : String(pattern);
    const flags = pattern instanceof RegExp ? pattern.flags : '';
    const rect = await this.page.evaluate(({ source, flags }) => {
      const rx = new RegExp(source, flags);
      // xterm's DOM renderer emits plain <div> children of .xterm-rows (no
      // .xterm-row class), so match on structure and keep the class as a
      // fallback for other xterm versions.
      let rows = [...document.querySelectorAll('.xterm-rows > div')];
      if (rows.length === 0) rows = [...document.querySelectorAll('.xterm-row')];
      const hit = rows.find((r) => rx.test(r.textContent ?? ''));
      if (hit) {
        // Build a range over the MATCHED SUBSTRING, not the whole row. A
        // bordered TUI puts box-drawing characters (non-whitespace) at both
        // edges of every row, so trimming to "the row's non-blank text" still
        // spans the full terminal width. `highlightTerm(/recorded:\s*\d+/)`
        // should box `recorded: 3`, not the entire line.
        const walker = document.createTreeWalker(hit, NodeFilter.SHOW_TEXT);
        const nodes = [];
        let full = '';
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
          const t = n.textContent ?? '';
          nodes.push({ node: n, start: full.length, text: t });
          full += t;
        }
        const m = new RegExp(source, flags).exec(full);
        const locate = (global) => {
          for (const { node, start, text } of nodes) {
            if (global >= start && global <= start + text.length) {
              return { node, offset: Math.min(global - start, text.length) };
            }
          }
          return null;
        };
        if (m) {
          const s = locate(m.index);
          const e = locate(m.index + m[0].length);
          if (s && e) {
            const range = document.createRange();
            range.setStart(s.node, s.offset);
            range.setEnd(e.node, e.offset);
            const b = range.getBoundingClientRect();
            if (b.width > 0 && b.height > 0) {
              return { x: b.left, y: b.top, width: b.width, height: b.height };
            }
          }
        }
        const r = hit.getBoundingClientRect();
        return { x: r.left, y: r.top, width: r.width, height: r.height };
      }
      const text = window.__termText ? String(window.__termText()) : '';
      const lines = text.split('\n');
      const idx = lines.findIndex((l) => rx.test(l));
      const vp = document.querySelector('.xterm-viewport');
      if (idx < 0 || !vp) return null;
      const r = vp.getBoundingClientRect();
      const rowH = r.height / Math.max(1, lines.length);
      return { x: r.left, y: r.top + idx * rowH, width: r.width, height: rowH };
    }, { source, flags });
    if (!rect) throw new Error(`highlightTerm: no terminal line matches ${pattern}`);
    return this.highlight(rect, opts);
  }

  /** Run the native highlight tool, failing loud and informatively. */
  async _runNative(args) {
    await this._waitForNarration();
    try {
      const { stdout, stderr } = await execFileAsync(WINHIGHLIGHT, args, {
        windowsHide: true,
        maxBuffer: 8 * 1024 * 1024,
      });
      return { stdout, stderr };
    } catch (err) {
      if (err && err.code === 'ENOENT') {
        throw new Error(
          `highlight-cli not found (looked for ${JSON.stringify(WINHIGHLIGHT)}). ` +
            'It is built separately — set WINHIGHLIGHT_EXE or put it on PATH. ' +
            'Until then use rec.highlight()/rec.highlightTerm(), which cover the ' +
            'browser and terminal surfaces without any native tooling.',
        );
      }
      throw new Error(
        `highlight-cli ${args.join(' ')} failed (exit ${err.code}): ` +
          `${(err.stderr || err.stdout || err.message).toString().trim()}`,
      );
    }
  }

  /**
   * Resolve a native window + selector to a rectangle. Draws nothing.
   *
   * Assert this BEFORE pointing at it — same discipline as ffprobing an
   * artifact rather than trusting that the video "looks right". The tool's
   * exit codes distinguish "no window matched" (3) from "no element matched"
   * (4), which is most of the work in authoring a selector.
   */
  async probeNative({ window: win, where, rect } = {}) {
    const { stdout } = await this._runNative(
      nativeHighlightArgs({ window: win, where, rect, probe: true, json: true, waitVisible: false }),
    );
    return JSON.parse(stdout);
  }

  /**
   * Draw a highlight over an ARBITRARY native window — not a Playwright page.
   *
   * Requires the separate `highlight-cli` tool. This paints over the SCREEN, so
   * it is visible only to a screen recording: it will NOT appear in Playwright's
   * recordVideo output (that captures the page compositor, not the desktop).
   * Pair it with {@link startScreenCapture}, not with launch()/launchTerm().
   *
   * @param {object} opts
   * @param {string} [opts.window]  regex matched against window title/class.
   * @param {string} [opts.where]   UIA selector for the descendant to box.
   * @param {{x,y,width,height}} [opts.rect] explicit physical pixels (escape
   *        hatch for owner-drawn / DirectX surfaces UIA cannot see).
   * @param {number}  [opts.hold=2500] ms visible; `0` returns a handle now.
   * @param {string}  [opts.style='glow'] border | glow | dim | spotlight.
   * @param {string}  [opts.label]  chip drawn above the box.
   * @param {string}  [opts.color]  RRGGBB.
   * @param {number}  [opts.opacity] 0..1.
   * @param {boolean} [opts.noAnimation]
   * @returns {Promise<{ clear: () => Promise<void> }>}
   */
  async highlightNative({
    window: win, where, rect, hold = 2500, style = 'glow',
    label, color, opacity, noAnimation,
  } = {}) {
    const args = nativeHighlightArgs({
      window: win, where, rect, style, label, color, opacity, noAnimation,
      duration: hold,
    });
    if (hold > 0) {
      // Blocking: the tool runs its own message loop for the duration. Simple
      // and race-free — the highlight is up for exactly `hold` ms of recording.
      await this._runNative(args);
      return { clear: () => this.clearNative() };
    }
    // Non-blocking: hand back a handle. --wait-visible guarantees the overlay
    // is on screen before the tool exits, so the next step cannot race it.
    const running = this._runNative(args);
    running.catch(() => {}); // observed later, on clear()
    this._nativeOverlay = running;
    return {
      clear: async () => {
        await running.catch(() => {});
        await this.clearNative();
      },
    };
  }

  /**
   * Remove any native highlight this process is showing.
   *
   * Best-effort by design: cleanup must never be the reason a run fails, so a
   * tool that is missing or already gone is not an error here.
   */
  async clearNative() {
    await this._waitForNarration();
    this._nativeOverlay = null;
    try {
      await this._runNative(nativeHighlightArgs({ clear: true }));
    } catch {
      /* no overlay to clear, or the tool is unavailable */
    }
  }

  // ---------------------------------------------------------- native GUI (winapp ui)
  //
  // These close the gap the native path had: it could point at a window and
  // record it, but it could not DRIVE one or verify that an action did
  // anything. Every method here reads the app's own state back — nothing
  // reports success on the strength of input having been sent.

  /**
   * Perform an action AND verify its expected effect at the app level.
   *
   * This is the primitive. Bare input is not exposed: `action` and `expect`
   * travel together, so a step cannot "send input and forget". The expectation
   * is awaited with `wait-for`, then the state is READ BACK and recorded as the
   * assertion's `actual` — never "it passed".
   *
   * `notAlready: true` is the other half of the guarantee: if the expected
   * state already holds before acting, the action cannot be credited with
   * producing it, and the step fails. Without that a stale post-condition
   * passes instantly and proves nothing.
   *
   * Returns the result and RECORDS it, but does not throw by default — a failed
   * step must still leave a video and a report behind, or the failure is
   * undiagnosable. Pass `strict: true` when later steps are meaningless without
   * this one. Either way a failed assertion fails the build.
   *
   * @param {string} name  assertion name
   * @param {object} opts  { window, action, expect, notAlready, timeoutMs, strict }
   *        action: { invoke } | { click } | { setValue: [sel, text] } | { sendKeys: [sel, keys] }
   *        expect: { element: <sel>, toBe, contains?, property? } | { element } | { element, gone }
   */
  async uiAct(name, opts) {
    await this._waitForNarration();
    const result = await actAndVerify({ name, ...opts });
    this.assertions.push({
      name: result.name,
      expected: result.expected,
      actual: result.actual,
      detail: result.detail,
      passed: result.passed,
    });
    if (!result.passed && opts.strict) {
      throw new Error(`uiAct '${name}' FAILED: expected ${result.expected}; observed ${result.actual} (${result.detail})`);
    }
    return result;
  }

  /** Read an element's value/properties — the app's own state. */
  async uiRead({ selector, window, property }) {
    return readElement({ selector, window, property });
  }

  /** Block until an element appears / disappears / reaches a value. */
  async uiWait({ selector, window, expect, timeoutMs, contains, property, root, type }) {
    return waitFor({ selector, window, expect, timeoutMs, contains, property, root, type });
  }

  /** Does an element exist right now? Never throws. */
  async uiExists({ selector, window, root, type }) {
    return uiExistsProbe({ selector, window, root, type });
  }

  /** Inspect the app's UIA tree (selectors, types, names, values, states, rects). */
  async uiInspect({ window, selector }) {
    const r = await runWinapp('inspect', { selector, window, json: false });
    return r.stdout;
  }

  /**
   * Declare a highlight to be drawn at COMPOSE time.
   *
   * Deliberately NOT a runtime overlay: a topmost overlay window is invisible
   * to Windows Graphics Capture, so using one forces a BitBlt screen scrape and
   * you lose occlusion-proofing exactly when you highlight. Recording clean
   * with WGC and drawing the box during composition keeps both, and makes the
   * highlight deterministic (the rect comes from `winapp ui inspect`).
   *
   * Times are relative to this segment's recording.
   */
  addHighlight({ x, y, width, height, start, end, label, color, thickness, padding }) {
    this.highlights.push({ x, y, width, height, start, end, label, color, thickness, padding });
    return this;
  }

  /**
   * Record the SCREEN (or one window) instead of a page.
   *
   * Needed for native windows Playwright cannot see. Uses ffmpeg `gdigrab`,
   * which is a GDI screen scrape: it captures whatever is actually visible on
   * screen, so the target window must be foreground and unoccluded — a covered
   * region is captured as whatever covered it. For occlusion-free capture use a
   * Windows Graphics Capture source (OBS "Window Capture" with WGC) and point
   * the segment package at that file instead.
   *
   * @param {object} opts
   * @param {string} [opts.title] exact window title (resolve via probeNative);
   *        omit to capture the whole desktop.
   * @param {number} [opts.fps=30]
   * @param {{width,height}} [opts.size]
   */
  async startScreenCapture({ title, region, fps = 30, size = { width: 1920, height: 1080 } } = {}) {
    // --verify-only: assertions still run, nothing is recorded. This is what
    // makes the demos usable in CI, where there is no interactive desktop to
    // capture and no GPU for Windows Graphics Capture.
    if (this.verifyOnly) {
      if (!this.t0) this.t0 = this.clock.now();
      this.captureSource = 'none (--verify-only)';
      return null;
    }
    await fs.mkdir(this.segDir, { recursive: true });
    const out = path.join(this.segDir, `${this.id}.mp4`);
    const args = [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-f', 'gdigrab', '-framerate', String(fps),
    ];
    if (region) {
      // gdigrab rejects a capture area that starts outside the screen: a region
      // padded around a window near the edge goes negative and the whole
      // capture fails. Clamp the origin to the screen and shrink to fit, so the
      // region still ends at the same right/bottom edge.
      const rx = Math.round(region.x), ry = Math.round(region.y);
      const rw = Math.round(region.width), rh = Math.round(region.height);
      const x = Math.max(0, rx), y = Math.max(0, ry);
      // Even dimensions: libx264 cannot encode yuv420p at an odd size, and a
      // padded region is odd about half the time.
      const w = Math.max(2, rw - (x - rx)) & ~1;
      const h = Math.max(2, rh - (y - ry)) & ~1;
      args.push('-offset_x', String(x), '-offset_y', String(y), '-video_size', `${w}x${h}`);
    } else {
      args.push('-video_size', `${size.width}x${size.height}`);
    }
    args.push(
      '-i', title ? `title=${title}` : 'desktop',
      // ultrafast + low CRF: encoding must not steal the CPU the app needs.
      '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '16', '-pix_fmt', 'yuv420p',
      out,
    );
    const proc = spawn(FFMPEG, args, { windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] });
    let stderr = '';
    proc.stderr?.on('data', (d) => { stderr += d.toString(); });
    const exited = new Promise((resolve) => proc.on('exit', (code) => resolve(code)));
    this.screenCapture = { proc, out, exited, getStderr: () => stderr, title };
    // Start the caption clock: a native scenario never calls launch(), so without
    // this every caption would be timestamped against epoch 0.
    if (!this.t0) this.t0 = this.clock.now();
    // Let ffmpeg open the capture device before the scenario moves anything.
    await this.pause(400);
    // Fail loud on a capture that died immediately (bad device, bad region,
    // missing codec) rather than producing a segment with no video in it.
    if (proc.exitCode !== null) {
      throw new Error(
        `ffmpeg screen capture failed to start (exit ${proc.exitCode}): ${stderr.slice(-400)}`,
      );
    }
    return out;
  }

  /** Stop the screen capture and return the finished file. */
  async _stopScreenCapture() {
    const cap = this.screenCapture;
    if (!cap) return null;
    this.screenCapture = null;
    // 'q' finalises the muxer; killing the process truncates the file.
    try { cap.proc.stdin?.write('q'); } catch { /* already gone */ }
    const code = await Promise.race([
      cap.exited,
      new Promise((r) => setTimeout(() => r('timeout'), 8000)),
    ]);
    if (code === 'timeout') {
      try { cap.proc.kill(); } catch { /* already gone */ }
      throw new Error(`ffmpeg screen capture did not exit cleanly: ${cap.getStderr().slice(-400)}`);
    }
    if (code !== 0) {
      throw new Error(
        `ffmpeg screen capture exited with code ${code}: ${cap.getStderr().slice(-400)}`,
      );
    }
    return cap.out;
  }

  /**
   * Launch a WEB app scenario: static server + recorded Chromium page.
   * The server module is app-specific (see the Deckpilot skill's server.mjs).
   */
  async launch({ server, url, setup, contextOptions }) {
    await fs.mkdir(this.segDir, { recursive: true });
    this.server = server;
    await this._openPage(url ?? server.pageUrl ?? server.origin, { setup, contextOptions });
    return this.page;
  }

  /**
   * Launch a TERMINAL scenario: the real app binary under a ConPTY, its
   * genuine ANSI output rendered by xterm.js in the recorded page.
   */
  async launchTerm({ cmd, args = [], cwd, env = {}, fontSize = 22, url }) {
    const { startTerm } = await import('./term.mjs');
    await fs.mkdir(this.segDir, { recursive: true });
    this.term = await startTerm({ cmd, args, cwd, env, fontSize });
    await this._openPage(url ?? this.term.pageUrl);
    return this.page;
  }

  async _openPage(url, { setup, contextOptions = {} } = {}) {
    this.browser = await chromium.launch();
    this.context = await this.browser.newContext({
      ...contextOptions,
      viewport: { width: 1920, height: 1080 },
      recordVideo: this.verifyOnly ? undefined : { dir: this.segDir, size: { width: 1920, height: 1080 } },
    });
    // Caption clock starts an instant BEFORE the page exists: Playwright's
    // recording begins at page creation, so recording-relative caption times
    // line up with the video timeline within ~1 frame of page startup.
    this.t0 = this.clock.now();
    this.page = this._pacePage(await this.context.newPage());
    await this.page.addInitScript(CURSOR_JS);
    this.consoleErrors = [];
    this.page.on('console', (msg) => { if (msg.type() === 'error') this.consoleErrors.push(msg.text()); });
    this.page.on('pageerror', (err) => this.consoleErrors.push(`pageerror: ${err.message}`));
    if (setup) await setup({ page: this.page, context: this.context });
    if (!this.verifyOnly) await this.page.screenshot();
    await this.page.goto(url, { waitUntil: 'networkidle' });
    if (this.term) {
      // xterm.js captures keys in its hidden textarea — focus it or
      // keystrokes never reach the PTY. (Pitfall: silent no-op keys.)
      await this.page.waitForFunction(() => !!window.term, { timeout: 10000 });
      await this.page.evaluate(() => window.term.focus());
    }
  }

  /** Full terminal screen text — exactly what the app drew. */
  async termText() {
    return this.page.evaluate(() => window.__termText());
  }

  /** Type real keystrokes into the terminal (per-key delay). */
  async type(text, delayMs = 55) {
    await this.page.evaluate(() => window.term && window.term.focus());
    await this.page.keyboard.type(text, { delay: delayMs });
    return this;
  }

  /** Press a single key (Enter, arrows...). */
  async key(name) {
    await this.page.evaluate(() => window.term && window.term.focus());
    await this.page.keyboard.press(name);
    return this;
  }

  /** Wait until the terminal screen matches `pattern`, then soft-assert. */
  async expectTerm(name, pattern, timeoutMs = 8000) {
    const deadline = Date.now() + timeoutMs;
    let text = '';
    for (;;) {
      text = await this.termText();
      if (pattern.test(text) || Date.now() > deadline) break;
      await this.page.waitForTimeout(250);
    }
    return this.checkTrue(name, pattern.test(text), `pattern ${pattern} in terminal screen`);
  }

  /** Run a CLI command outside the UI; capture exit code + output. */
  async execFile(cmd, args, opts = {}) {
    await this._waitForNarration();
    try {
      const { stdout, stderr } = await execFileAsync(cmd, args, { windowsHide: true, maxBuffer: 32 * 1024 * 1024, ...opts });
      return { code: 0, stdout, stderr };
    } catch (err) {
      return { code: err.code ?? -1, stdout: err.stdout ?? '', stderr: err.stderr ?? '' };
    }
  }

  /** Pause for human comprehension; the video is for a reviewer. */
  async pause(ms) {
    await this.clock.sleep(ms);
    return this;
  }

  /**
   * Stop recording, emit the SEGMENT PACKAGE:
   *   <segDir>/<id>.webm (raw), <segDir>/<id>.srt (video-timeline cues),
   *   <segDir>/report.json (assertions + facts + provenance).
   */
  async finish({ note, takeSource } = {}) {
    await this._waitForNarration();
    this.tEnd = this.clock.now();
    // Never leave a native overlay behind, whatever the scenario did.
    await this.clearNative();

    // --verify-only: there is no recording, so there is no video to attribute.
    // The assertions are the whole point and they are all still recorded.
    let finalPath = null;
    let captureSource = this.captureSource ?? 'none (--verify-only)';
    if (this.verifyOnly) {
      // Still tear the browser down: a page scenario created one, and skipping
      // close() here leaks it and the process hangs.
      if (this.context) await this.context.close().catch(() => {});
      if (this.browser) await this.browser.close().catch(() => {});
    } else if (this.screenCapture) {
      captureSource = 'screen (ffmpeg gdigrab)';
      finalPath = await this._stopScreenCapture();
    } else {
      captureSource = 'page (Playwright recordVideo)';
      const video = this.page.video();
      await this.context.close();
      await this.browser.close();
      const videoPath = await video.path();
      finalPath = path.join(this.segDir, `${this.id}.webm`);
      await fs.rename(videoPath, finalPath);
    }
    if (this.server?.close) await this.server.close();
    if (this.term) await this.term.close();

    // Measure the video duration (ffprobe) - cue clamping must use the
    // video's own length, never the wall span. Without a recording the wall
    // span is the only duration we have.
    let videoMs = this.tEnd - this.t0;
    if (finalPath) {
      const { stdout: probeOut } = await execFileAsync('ffprobe', [
        '-v', 'error', '-show_entries', 'format=duration', '-of', 'json', finalPath,
      ], { windowsHide: true });
      videoMs = Math.round(Number(JSON.parse(probeOut).format?.duration ?? 0) * 1000);
    }
    const rawVideoDurationMs = videoMs;
    if (finalPath && this.trimStartMs > 0) {
      const rawDir = path.join(this.rootDir, 'recordings', 'raw');
      await fs.mkdir(rawDir, { recursive: true });
      const rawPath = path.join(rawDir, path.basename(finalPath));
      await fs.rename(finalPath, rawPath);
      const codec = path.extname(finalPath) === '.webm'
        ? ['-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '8', '-crf', '20', '-b:v', '0']
        : ['-c:v', 'libx264', '-preset', 'fast', '-crf', '18', '-pix_fmt', 'yuv420p'];
      await execFileAsync(FFMPEG, ['-v', 'error', '-y', '-ss', (this.trimStartMs / 1000).toFixed(3),
        '-i', rawPath, '-map', '0:v:0', '-an', ...codec, finalPath], { windowsHide: true });
      const { stdout } = await execFileAsync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'json', finalPath], { windowsHide: true });
      videoMs = Math.round(Number(JSON.parse(stdout).format.duration) * 1000);
    }
    const cues = cuesFromEvents(this.captionEvents, videoMs, this._captionOffsetMs);
    await fs.writeFile(path.join(this.segDir, `${this.id}.srt`), buildSrt(cues), 'utf8');

    const report = {
      id: this.id,
      note,
      takeSource,
      captureSource,
      verifyOnly: this.verifyOnly,
      // Compose-time highlights (drawn by build.mjs from rects recorded via
      // `winapp ui inspect`). Times are recording-relative.
      highlights: this.highlights,
      recordingStartEpochMs: this.t0,
      recordingEndEpochMs: this.tEnd,
      recordedSpanMs: this.tEnd - this.t0,
      videoDurationMs: videoMs,
      rawVideoDurationMs,
      trimStartMs: this.trimStartMs,
      captionEvents: this.captionEvents,
      narrationWordsPerSecond: this.narrationWordsPerSecond,
      assertions: this.assertions,
      facts: this.facts,
      consoleErrors: this.consoleErrors,
    };
    await fs.writeFile(path.join(this.segDir, 'report.json'), JSON.stringify(report, null, 2), 'utf8');
    return report;
  }
}
