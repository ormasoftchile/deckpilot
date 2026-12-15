/**
 * Scenario harness for the proof pipeline.
 *
 * Wraps Playwright with the pieces the video experiment needs:
 *  - deterministic initial conditions (fresh context, clean localStorage,
 *    fixed 1920x1080 viewport, explicit waits on DOM state)
 *  - real recording via Playwright's recordVideo (webm screencast)
 *  - a visible mouse cursor + click ripple + hover highlight, injected as
 *    pointer-events:none overlay (Playwright itself does not render a cursor)
 *  - caption collection with recording-relative timestamps, exported as SRT
 *  - soft assertion collection (expected/actual recorded; failures are never
 *    swallowed or fabricated)
 *  - terminal scenarios: the real native app runs under a ConPTY and is
 *    rendered/driven through xterm.js (see lib/term.mjs)
 *
 * Every scenario receives a fresh ScenarioRunner and writes:
 *   recordings/raw/<id>.webm   (untouched Playwright recording)
 *   subtitles/<id>.srt         (recording-relative captions)
 *   recordings/raw/<id>.report.json (assertions, captions, timing metadata)
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { chromium } from 'playwright';
import { startServer } from './server.mjs';
import { startTerm } from './term.mjs';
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


const CURSOR_CSS = `
  .pf-cursor {
    position: fixed; left: 0; top: 0; width: 22px; height: 22px;
    border: 2.5px solid #38bdf8; border-radius: 50%;
    background: rgba(56, 189, 248, 0.18);
    transform: translate(-50%, -50%);
    pointer-events: none; z-index: 2147483647;
    transition: width .12s ease, height .12s ease, background .12s ease;
    box-shadow: 0 0 12px rgba(56, 189, 248, 0.55);
  }
  .pf-cursor.pf-down { width: 16px; height: 16px; background: rgba(56,189,248,.55); }
  .pf-ripple {
    position: fixed; border: 3px solid #38bdf8; border-radius: 50%;
    transform: translate(-50%, -50%); pointer-events: none; z-index: 2147483646;
    animation: pf-ripple .55s ease-out forwards;
  }
  @keyframes pf-ripple {
    from { width: 16px; height: 16px; opacity: .9; }
    to   { width: 92px; height: 92px; opacity: 0; }
  }
  .pf-hovered { outline: 3px solid rgba(56, 189, 248, 0.85) !important; outline-offset: 2px; }
  .pf-region {
    position: fixed; border: 3px solid #38bdf8; border-radius: 8px;
    pointer-events: none; z-index: 2147483645;
    animation: pf-region-in .18s ease-out;
    box-shadow: 0 0 20px rgba(56, 189, 248, 0.5), inset 0 0 20px rgba(56, 189, 248, 0.1);
  }
  .pf-region.pf-region-pulse {
    animation: pf-region-in .18s ease-out, pf-region-pulse 1.6s ease-in-out infinite;
  }
  @keyframes pf-region-in { from { opacity: 0; transform: scale(.985); } to { opacity: 1; transform: scale(1); } }
  @keyframes pf-region-pulse {
    0%, 100% { box-shadow: 0 0 14px rgba(56, 189, 248, 0.4); }
    50%      { box-shadow: 0 0 30px rgba(56, 189, 248, 0.8); }
  }
  .pf-region-label {
    position: absolute; left: 0; top: -30px;
    padding: 3px 10px; border-radius: 6px;
    background: rgba(56, 189, 248, 0.92); color: #06202e;
    font: 600 15px/1.35 ui-sans-serif, system-ui, sans-serif;
    letter-spacing: .2px; white-space: nowrap;
  }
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
    // init scripts can run before the DOM root exists - retry on DOMContentLoaded.
    if (!install()) document.addEventListener('DOMContentLoaded', install, { once: true });
  })();
`;

/** Wrap caption text to ~42 chars per SRT line (matches Deckpilot's SRT style). */
function wrapCaption(text, width = 42) {
  const words = text.split(/\s+/);
  const lines = [];
  let line = '';
  for (const w of words) {
    if (line && (line + ' ' + w).length > width) {
      lines.push(line);
      line = w;
    } else {
      line = line ? line + ' ' + w : w;
    }
  }
  if (line) lines.push(line);
  return lines.join('\n');
}

/** Format milliseconds as SRT timestamp HH:MM:SS,mmm */
export function srtTime(ms) {
  const clamped = Math.max(0, Math.round(ms));
  const h = Math.floor(clamped / 3600000);
  const m = Math.floor((clamped % 3600000) / 60000);
  const s = Math.floor((clamped % 60000) / 1000);
  const millis = clamped % 1000;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(millis).padStart(3, '0')}`;
}

/** Build SRT content from [{startMs, endMs, text}] cues. */
export function buildSrt(cues) {
  return cues
    .map((c, i) => `${i + 1}\n${srtTime(c.startMs)} --> ${srtTime(c.endMs)}\n${wrapCaption(c.text)}\n`)
    .join('\n');
}

/**
 * Turn timestamped caption events into display cues.
 *
 * Timing model (measured, see scenarios/diag-timing.mjs):
 *  - Playwright's video clock runs ~120ms AHEAD of Date.now()-relative time
 *    (a flash at wall-rel 873ms lands at video-rel 760ms). Caption events are
 *    corrected by VIDEO_CLOCK_OFFSET_MS so captions track the on-screen action.
 *  - A cue lasts until the next event minus a small cut (so the next caption
 *    is not pre-empted), with a 2s floor and a 5s ceiling for readability.
 */
export const VIDEO_CLOCK_OFFSET_MS = -120;
const MIN_DWELL_MS = 2000;
const CUT_BEFORE_NEXT_MS = 250;
const MAX_DWELL_MS = 5000;

export function cuesFromEvents(events, durationMs) {
  return events.map((c, i) => {
    const next = events[i + 1];
    const startMs = Math.max(0, Math.round(c.atMs + VIDEO_CLOCK_OFFSET_MS));
    const nextStartMs = next ? Math.max(0, Math.round(next.atMs + VIDEO_CLOCK_OFFSET_MS)) : durationMs;
    const ceiling = Math.min(startMs + MAX_DWELL_MS, durationMs);
    let endMs = Math.min(nextStartMs - CUT_BEFORE_NEXT_MS, ceiling);
    // Floor only up to the next cue's start - never overlap (libass stacks
    // overlapping cues vertically, out of their styled position).
    if (endMs - startMs < MIN_DWELL_MS) endMs = Math.min(startMs + MIN_DWELL_MS, nextStartMs - 50, durationMs);
    return { startMs, endMs: Math.max(Math.min(endMs, durationMs), startMs + 300), text: c.text };
  });
}

export class ScenarioRunner {
  constructor({ id, rootDir }) {
    this.id = id;
    this.rootDir = rootDir;
    this.rawDir = path.join(rootDir, 'recordings', 'raw');
    this.subsDir = path.join(rootDir, 'subtitles');
    this.assertions = [];
    this.captionEvents = [];
    this.facts = {};
    this.highlights = [];
    // CI mode: run the act-and-verify assertions without needing a desktop to
    // record on. Set by build.mjs --verify-only. Scenarios are unchanged — the
    // recording calls become no-ops.
    this.verifyOnly = process.env.PROOF_VERIFY_ONLY === '1';
    this.server = null;
    this.term = null;
    this.t0 = 0;
    this.tEnd = 0;
  }

  /** Free-form observed facts preserved in the evidence manifest. */
  fact(key, value) {
    this.facts[key] = value;
    return this;
  }

  /** Caption with recording-relative timestamp (ms from recording start). */
  cap(text) {
    this.captionEvents.push({ atMs: Date.now() - this.t0, text });
    return this;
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
   * @param {string}  [opts.label]      short chip drawn just above the box.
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
    await this.page.evaluate((css) => {
      if (document.getElementById('pf-overlay-style')) return;
      const style = document.createElement('style');
      style.id = 'pf-overlay-style';
      style.textContent = css;
      document.documentElement.appendChild(style);
    }, CURSOR_CSS);
  }

  async highlight(target, { hold = 2500, color = '#38bdf8', label, pulse = true } = {}) {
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
    await this.page.evaluate(({ id, rect, color, label, pulse }) => {
      const box = document.createElement('div');
      box.id = id;
      box.className = 'pf-region' + (pulse ? ' pf-region-pulse' : '');
      box.style.borderColor = color;
      box.style.left = `${rect.x - 6}px`;
      box.style.top = `${rect.y - 6}px`;
      box.style.width = `${rect.width + 12}px`;
      box.style.height = `${rect.height + 12}px`;
      if (label) {
        const chip = document.createElement('div');
        chip.className = 'pf-region-label';
        chip.style.background = color;
        chip.textContent = label;
        box.appendChild(chip);
      }
      document.documentElement.appendChild(box);
    }, { id, rect, color, label, pulse });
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
   * This is the primitive. Bare input is not exposed: `do` and `expect` travel
   * together, so a step cannot "send input and forget". The expectation is
   * awaited with `wait-for`, then the state is READ BACK and recorded as the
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
   *        expect: { value: <sel>, toBe, contains? , property? } | { appears: <sel> } | { gone: <sel> }
   */
  async uiAct(name, opts) {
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
   * you lose occlusion-proofing exactly when you highlight. Recording clean with
   * WGC and drawing the box during composition keeps both, and makes the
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
   * @param {{x,y,width,height}} [opts.region] capture only this desktop
   *        rectangle (much smaller files than the full virtual screen).
   * @param {number} [opts.fps=30]
   * @param {{width,height}} [opts.size] used only when no region is given.
   */
  async startScreenCapture({ title, region, fps = 30, size = { width: 1920, height: 1080 } } = {}) {
    // --verify-only: assertions still run, nothing is recorded. This is what
    // makes the demos usable in CI, where there is no interactive desktop to
    // capture and no GPU for Windows Graphics Capture.
    if (this.verifyOnly) {
      // Start the clock anyway: without it `tEnd - t0` is an epoch-sized number
      // and the report claims a recording of ~57 years.
      if (!this.t0) this.t0 = Date.now();
      this.captureSource = 'none (--verify-only)';
      return null;
    }
    await fs.mkdir(this.rawDir, { recursive: true });
    const out = path.join(this.rawDir, `${this.id}.mp4`);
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
    if (!this.t0) this.t0 = Date.now();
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
   * Start the app server, launch Chromium and open a recorded page.
   * Recording starts at page creation; caption clock starts there too.
   */
  async launch({ viewerDist, decksDir, slidesDir, url }) {
    await fs.mkdir(this.rawDir, { recursive: true });
    await fs.mkdir(this.subsDir, { recursive: true });
    this.server = await startServer({ viewerDist, decksDir, slidesDir });
    this.browser = await chromium.launch();
    this.context = await this.browser.newContext({
      viewport: { width: 1920, height: 1080 },
      recordVideo: { dir: this.rawDir, size: { width: 1920, height: 1080 } },
    });
    // Caption clock starts an instant BEFORE the page exists: Playwright's
    // recording begins at page creation, so recording-relative caption times
    // line up with the video timeline within ~1 frame of page startup.
    this.t0 = Date.now();
    this.page = await this.context.newPage();
    await this.page.addInitScript(CURSOR_JS);
    this.consoleErrors = [];
    this.page.on('console', (msg) => {
      if (msg.type() === 'error') this.consoleErrors.push(msg.text());
    });
    this.page.on('pageerror', (err) => this.consoleErrors.push(`pageerror: ${err.message}`));
    if (url) await this.page.goto(url, { waitUntil: 'networkidle' });
    return this.page;
  }

  /**
   * Launch a TERMINAL scenario: the real app binary runs under a ConPTY and
   * its genuine output is rendered by xterm.js in the recorded page.
   */
  async launchTerm({ cmd, args = [], cwd, env = {}, fontSize = 22, url }) {
    await fs.mkdir(this.rawDir, { recursive: true });
    await fs.mkdir(this.subsDir, { recursive: true });
    this.term = await startTerm({ cmd, args, cwd, env, fontSize });
    this.browser = await chromium.launch();
    this.context = await this.browser.newContext({
      viewport: { width: 1920, height: 1080 },
      recordVideo: { dir: this.rawDir, size: { width: 1920, height: 1080 } },
    });
    this.t0 = Date.now();
    this.page = await this.context.newPage();
    this.consoleErrors = [];
    this.page.on('console', (msg) => {
      if (msg.type() === 'error') this.consoleErrors.push(msg.text());
    });
    this.page.on('pageerror', (err) => this.consoleErrors.push(`pageerror: ${err.message}`));
    await this.page.goto(url ?? this.term.pageUrl, { waitUntil: 'networkidle' });
    // xterm.js captures keys in its hidden textarea — focus it or keystrokes
    // never reach the PTY.
    await this.page.waitForFunction(() => !!window.term, { timeout: 10000 });
    await this.page.evaluate(() => window.term.focus());
    return this.page;
  }

  /** Full terminal screen text — exactly what the app drew. */
  async termText() {
    return this.page.evaluate(() => window.__termText());
  }

  /** Type real keystrokes into the terminal (with per-key delay). */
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

  /**
   * Wait until the terminal screen matches `pattern`, then soft-assert the
   * match. Records expected/actual evidence; returns whether it matched.
   */
  async expectTerm(name, pattern, timeoutMs = 8000) {
    const deadline = Date.now() + timeoutMs;
    let text = '';
    for (;;) {
      text = await this.termText();
      if (pattern.test(text)) break;
      if (Date.now() > deadline) break;
      await this.page.waitForTimeout(250);
    }
    return this.checkTrue(name, pattern.test(text), `pattern ${pattern} in terminal screen`);
  }

  /** Run a CLI command outside the UI and capture its exit code + output. */
  async execFile(cmd, args, opts = {}) {
    try {
      const { stdout, stderr } = await execFileAsync(cmd, args, { windowsHide: true, maxBuffer: 32 * 1024 * 1024, ...opts });
      return { code: 0, stdout, stderr };
    } catch (err) {
      return { code: err.code ?? -1, stdout: err.stdout ?? '', stderr: err.stderr ?? '' };
    }
  }

  /** Navigate and wait for the deck stage to be live. */
  async openDeck(url) {
    await this.page.goto(url, { waitUntil: 'networkidle' });
    await this.page.waitForSelector('.slides section.present', { timeout: 15000 });
    await this.page.waitForTimeout(600);
    return this.page;
  }

  /** Read observable viewer state scoped to the present slide. */
  async viewerState() {
    return this.page.evaluate(() => {
      const present = document.querySelector('.slides section.present');
      const frags = present ? [...present.querySelectorAll('.fragment')] : [];
      return {
        counter: document.querySelector('.dp-viewer-nav-header .dp-nav-position')?.textContent?.trim() ?? null,
        hash: location.hash,
        presentIndex: present?.getAttribute('data-slide-index') ?? null,
        totalSections: document.querySelectorAll('.slides section').length,
        totalFragments: frags.length,
        visibleFragments: frags.filter((f) => f.classList.contains('visible')).length,
        visibleFragmentTexts: frags
          .filter((f) => f.classList.contains('visible'))
          .map((f) => (f.textContent || '').trim().slice(0, 60)),
        errorVisible: !!document.querySelector('.dp-error'),
        landingVisible: !!document.querySelector('.dp-landing'),
      };
    });
  }

  /** Pause for human comprehension; the video is for a reviewer. */
  async pause(ms) {
    // Native-window scenarios have no Playwright page — fall back to a timer so
    // the same scenario code works for both capture paths.
    if (this.page) await this.page.waitForTimeout(ms);
    else await new Promise((r) => setTimeout(r, ms));
    return this;
  }

  /** Finish: stop recording, export captions + report. */
  async finish({ note, takeSource } = {}) {
    this.tEnd = Date.now();
    // Never leave a native overlay behind, whatever the scenario did.
    await this.clearNative();

    // --verify-only: there is no recording, so there is no video to attribute.
    // The assertions are the whole point and they are all still recorded.
    let finalPath = null;
    let captureSource = this.captureSource ?? 'none (--verify-only)';
    if (this.verifyOnly) {
      finalPath = null;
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
      finalPath = path.join(this.rawDir, `${this.id}.webm`);
      await fs.rename(videoPath, finalPath);
    }
    if (this.server) await this.server.close();
    if (this.term) await this.term.close();

    // Without a recording the wall span is the only duration we have.
    const videoMs = finalPath
      ? Math.round((await (await import('../../lib/ffmpeg.mjs')).probe(
          path.relative(this.rootDir, finalPath).replace(/\\/g, '/'), { cwd: this.rootDir },
        )).durationSec * 1000)
      : this.tEnd - this.t0;

    // Captions: each cue runs to the next one (min 0.5s), never overlapping,
    // clamped to the recording so every cue is fully visible in the video.
    await fs.mkdir(this.subsDir, { recursive: true });
    const cues = cuesFromEvents(this.captionEvents, videoMs);
    await fs.writeFile(path.join(this.subsDir, `${this.id}.srt`), buildSrt(cues), 'utf8');

    const report = {
      id: this.id,
      note,
      takeSource,
      captureSource,
      verifyOnly: this.verifyOnly,
      // Compose-time highlights (drawn by build.mjs from the rects recorded via
      // `winapp ui inspect`). Times are recording-relative.
      highlights: this.highlights,
      recordingStartEpochMs: this.t0,
      recordingEndEpochMs: this.tEnd,
      recordedSpanMs: this.tEnd - this.t0,
      videoDurationMs: videoMs,
      captionEvents: this.captionEvents,
      assertions: this.assertions,
      facts: this.facts,
      consoleErrors: this.consoleErrors,
      videoFile: finalPath ? `recordings/raw/${path.basename(finalPath)}` : null,
      subtitleFile: `subtitles/${this.id}.srt`,
    };
    await fs.writeFile(
      path.join(this.rawDir, `${this.id}.report.json`),
      JSON.stringify(report, null, 2),
      'utf8',
    );
    return report;
  }
}
