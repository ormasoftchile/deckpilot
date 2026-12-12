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
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { chromium } from 'playwright';
import { startServer } from './server.mjs';
import { startTerm } from './term.mjs';

const execFileAsync = promisify(execFile);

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
`;

const CURSOR_JS = `
  (() => {
    if (window.__pfCursorInstalled) return;
    window.__pfCursorInstalled = true;
    const install = () => {
      if (!document.documentElement || !document.body) return false;
      const style = document.createElement('style');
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
    await this.page.waitForTimeout(ms);
    return this;
  }

  /** Finish: stop recording, export captions + report. */
  async finish({ note, takeSource } = {}) {
    this.tEnd = Date.now();
    const video = this.page.video();
    await this.context.close();
    await this.browser.close();
    if (this.server) await this.server.close();
    if (this.term) await this.term.close();

    const videoPath = await video.path();
    const finalPath = path.join(this.rawDir, `${this.id}.webm`);
    await fs.rename(videoPath, finalPath);

    // The recording may end slightly after the last action (teardown frames).
    // Use the measured video duration so captions never overrun the media.
    const { probe } = await import('../../lib/ffmpeg.mjs');
    const info = await probe(path.relative(this.rootDir, finalPath).replace(/\\/g, '/'), { cwd: this.rootDir });
    const videoMs = Math.round(info.durationSec * 1000);

    // Captions: each cue runs to the next one (min 0.5s), never overlapping,
    // clamped to the recording so every cue is fully visible in the video.
    const cues = cuesFromEvents(this.captionEvents, videoMs);
    await fs.writeFile(path.join(this.subsDir, `${this.id}.srt`), buildSrt(cues), 'utf8');

    const report = {
      id: this.id,
      note,
      takeSource,
      recordingStartEpochMs: this.t0,
      recordingEndEpochMs: this.tEnd,
      recordedSpanMs: this.tEnd - this.t0,
      videoDurationMs: videoMs,
      captionEvents: this.captionEvents,
      assertions: this.assertions,
      facts: this.facts,
      consoleErrors: this.consoleErrors,
      videoFile: `recordings/raw/${this.id}.webm`,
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
