/**
 * Headless frame capture: drives the REAL Deckpilot rendering surface
 * (apps/viewer mounting @cristianormazabal/deckpilot-preview -> Reveal.js + Triton diagrams) in
 * headless Chromium and produces one segment video per deck slice.
 *
 * Provenance: this is the productionized form of the WP0 spike
 * (spikes/headless-render/render-frames.mjs). Two fidelity lessons from the
 * spike are load-bearing here:
 *   1. DOM .fragment count != Reveal's step count (Triton nests .fragment on
 *      SVG groups; Reveal steps those with their parent). Steps are MEASURED:
 *      press ArrowRight until the slide advances or nothing new reveals.
 *   2. Theme support is a token swap PLUS reveal text-color mapping — the
 *      light theme injects both (Reveal's theme hardcodes text colors).
 *
 * Playwright is a dynamic import (optional dependency); a missing install
 * fails with guidance, like ffmpeg-on-PATH.
 */
import http from 'node:http';
import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import type { AddressInfo } from 'node:net';
import { probe } from './ffmpeg';
import { measureDeck, MAX_WORDS_PER_SETTLED_SEC, type SlideReadability } from './readability';

/**
 * Reveal pacing policy.
 *
 * SETTLE_FRACTION is the minimum share of `slide_duration` that the fully
 * revealed slide must remain on screen. MAX_STEP_MS caps how long any single
 * reveal step may flash. Together they guarantee content is readable even when
 * a slide has many fragment steps.
 */
export const SETTLE_FRACTION = 0.65;
export const MAX_STEP_MS = 500;

export interface CaptureRequest {
  /** Absolute path to the .deck.md to render. */
  deckPath: string;
  /** 0-based slide indices to render, in order. */
  slides: number[];
  /** Hold time per slide (seconds); fragment steps flash briefly inside it. */
  slideDurationSec: number;
  /** Where to write frames + the segment video. */
  outDir: string;
  /** Static dir hosting the render surface (built apps/viewer). */
  surfaceDir: string;
  theme?: 'dark' | 'light';
  /** Per-step reveal cap (default MAX_STEP_MS). */
  stepMs?: number;
}

/** Measured pacing for one rendered slide, in segment order. */
export interface SlideTiming {
  /** Deck slide index. */
  slideIndex: number;
  /** Position in the segment's `slides` list. */
  order: number;
  steps: number;
  revealMs: number;
  /** Seconds the fully revealed slide is on screen. */
  settleSec: number;
}

export interface CaptureResult {
  videoFile: string;
  durationSec: number;
  states: Array<{ slideIndex: number; step: number; file: string; durationMs: number }>;
  measurements: Array<{ slide: number; steps: number; domFragments: number; diagrams: number }>;
  /** Measured reveal/settle pacing per slide. */
  slides: SlideTiming[];
  /** Words per settled second per slide — see ./readability. */
  readability: SlideReadability[];
  maxWordsPerSettledSec: number;
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.md': 'text/markdown; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.eot': 'application/vnd.ms-fontobject',
  '.mmd': 'text/plain; charset=utf-8',
};

async function loadPlaywright(): Promise<typeof import('playwright')> {
  try {
    return await import('playwright');
  } catch {
    throw new Error(
      'deckpilot render video needs Playwright to drive the render surface headlessly.\n' +
      'Install it once:  npm i -D playwright && npx playwright install chromium',
    );
  }
}

async function startSurfaceServer(surfaceDir: string, deckPath: string): Promise<{
  origin: string;
  deckUrl: string;
  close: () => Promise<void>;
}> {
  const deckDir = path.dirname(deckPath);
  const server = http.createServer(async (req, res) => {
    const urlPath = decodeURIComponent((req.url ?? '/').split('?')[0]);
    let filePath: string;
    if (urlPath.startsWith('/deck/')) filePath = path.join(deckDir, urlPath.slice('/deck/'.length));
    else filePath = path.join(surfaceDir, urlPath === '/' ? 'index.html' : urlPath.slice(1));
    // Path traversal guard.
    const root = urlPath.startsWith('/deck/') ? deckDir : surfaceDir;
    if (!path.resolve(filePath).startsWith(path.resolve(root))) {
      res.writeHead(403); res.end(); return;
    }
    try {
      const data = await fs.readFile(filePath);
      res.writeHead(200, {
        'Content-Type': MIME[path.extname(filePath).toLowerCase()] ?? 'application/octet-stream',
        'Cache-Control': 'no-store',
      });
      res.end(data);
    } catch {
      res.writeHead(404); res.end('not found');
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  return {
    origin: `http://127.0.0.1:${port}`,
    deckUrl: `http://127.0.0.1:${port}/deck/${path.basename(deckPath)}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

/** Injected for the light theme: token swap + reveal text-color mapping. */
const LIGHT_THEME_CSS = `
:root, .reveal, .slides {
  --dp-bg: #ffffff; --dp-bg-elevated: #f4f5f7; --dp-bg-input: #eceef1;
  --dp-fg: #14161a; --dp-fg-muted: #4b5158; --dp-fg-dim: #6b7280;
  --dp-accent: #1456b8; --dp-border: #d4d8de;
}
.reveal-viewport, .reveal .slides section.present,
.reveal .slides section.present h1, .reveal .slides section.present h2,
.reveal .slides section.present p, .reveal .slides section.present li,
.reveal .slides section.present blockquote, .reveal .slides section.present strong,
.reveal .slides section.present em {
  background: var(--dp-bg) !important; color: var(--dp-fg) !important;
}
.reveal .slides section.present blockquote { border-color: var(--dp-border) !important; }
`;

export async function captureSegment(req: CaptureRequest): Promise<CaptureResult> {
  const playwright = await loadPlaywright();
  const stepMs = req.stepMs ?? 600;
  const theme = req.theme ?? 'dark';
  await fs.mkdir(req.outDir, { recursive: true });

  const surface = await startSurfaceServer(req.surfaceDir, req.deckPath);
  const browser = await playwright.chromium.launch();
  const states: CaptureResult['states'] = [];
  const measurements: CaptureResult['measurements'] = [];
  const slideTimings: SlideTiming[] = [];

  try {
    const context = await browser.newContext({
      viewport: { width: 1920, height: 1080 },
      deviceScaleFactor: 1,
      reducedMotion: 'reduce',
    });
    const page = await context.newPage();
    if (theme === 'light') {
      await page.addInitScript((css: string) => {
        const apply = (): void => {
          const s = document.createElement('style');
          s.textContent = css;
          document.documentElement.appendChild(s);
        };
        if (document.documentElement) apply();
        else document.addEventListener('DOMContentLoaded', apply, { once: true });
      }, LIGHT_THEME_CSS);
    }

    await page.goto(`${surface.origin}/?capture=1&url=${encodeURIComponent(surface.deckUrl)}`, {
      waitUntil: 'networkidle',
    });
    await page.waitForSelector('.slides section.present', { timeout: 20000 });

    for (const slideIndex of req.slides) {
      // Hash routing is the deterministic navigation path.
      await page.evaluate((n: number) => {
        history.replaceState(null, '', `${location.pathname}${location.search}#slide=${n}`);
        window.dispatchEvent(new HashChangeEvent('hashchange'));
      }, slideIndex + 1);
      await page.waitForFunction(
        (idx: number) => document.querySelector('.slides section.present')?.getAttribute('data-slide-index') === String(idx),
        slideIndex,
        { timeout: 10000 },
      );
      await page.waitForTimeout(600); // reveal sync + layout settle

      // Wait out async diagram resolution on this slide (recorded, not fatal).
      try {
        await page.waitForFunction(
          () => document.querySelectorAll('.slides section.present figure.diagram-block--loading').length === 0,
          { timeout: 15000 },
        );
      } catch { /* keep going; measurement records the timeout */ }

      const measure = await page.evaluate(() => {
        const present = document.querySelector('.slides section.present');
        return {
          domFragments: present ? present.querySelectorAll('.fragment').length : 0,
          diagrams: present ? present.querySelectorAll('figure.diagram-block svg').length : 0,
        };
      });

      // MEASURED stepping (spike lesson #1): never trust DOM fragment counts.
      // Stop when a press advances the slide (overshoot) or reveals nothing
      // new (end of steps — the last-slide case, where advancing is impossible).
      const slideStates: CaptureResult['states'] = [];
      let step = 0;
      let revealedBefore = 0;
      for (;;) {
        if (step > 0) {
          await page.keyboard.press('ArrowRight');
          await page.waitForTimeout(420);
          const idx = await page.evaluate(() =>
            document.querySelector('.slides section.present')?.getAttribute('data-slide-index'));
          if (idx !== String(slideIndex)) {
            // Overshot to the next slide: step back, this state was the last.
            await page.keyboard.press('ArrowLeft');
            await page.waitForTimeout(300);
            break;
          }
          const revealed = await page.evaluate(() => {
            const p = document.querySelector('.slides section.present');
            return p ? p.querySelectorAll('.fragment.visible').length : -1;
          });
          if (revealed === revealedBefore) break; // press revealed nothing — done
          revealedBefore = revealed;
        }
        const file = path.join(req.outDir, `s${String(slideIndex + 1).padStart(2, '0')}-step-${step}.png`);
        await page.screenshot({ path: file, animations: 'disabled' });
        slideStates.push({ slideIndex, step, file, durationMs: 0 }); // durations assigned below
        step++;
        if (step > 30) break;
      }

      // Duration policy: reveal steps must never eat the slide. The fully
      // revealed state is guaranteed at least SETTLE_FRACTION of
      // slide_duration, and the reveal is capped to whatever is left.
      //
      // (A previous policy reserved a flat 1.2s for the settled state and spent
      // the rest on steps of up to 600ms. On a 3.5s slide with 3 fragment steps
      // that left 1.7s of readable slide — measured 650-2050 wpm required. The
      // settle guarantee is what makes a slide readable at any step count.)
      const steps = Math.max(1, slideStates.length - 1);
      const totalMs = req.slideDurationSec * 1000;
      const maxStepMs = Math.min(stepMs, MAX_STEP_MS);
      const revealBudgetMs = Math.min(steps * maxStepMs, (1 - SETTLE_FRACTION) * totalMs);
      const revealMs = steps > 0 ? Math.floor(revealBudgetMs / steps) : 0;
      const settleMs = totalMs - revealMs * steps;
      slideStates.forEach((s, i) => {
        s.durationMs = i === slideStates.length - 1 ? settleMs : revealMs;
      });
      states.push(...slideStates);
      measurements.push({ slide: slideIndex, steps: slideStates.length - 1, domFragments: measure.domFragments, diagrams: measure.diagrams });
      slideTimings.push({ slideIndex, order: slideTimings.length, steps, revealMs, settleSec: settleMs / 1000 });
    }

    await context.close();
  } finally {
    await browser.close();
    await surface.close();
  }

  // Assemble the segment from stills + durations. One command, N inputs with
  // exact -t caps, concat filter. NOT the concat demuxer: its trailing-entry
  // duration is ignored and a filtered re-encode extends the last still by the
  // previous interval (measured: a 4.5s list produced 7.23s).
  const videoFile = path.join(req.outDir, 'segment.mp4');
  await encodeStillSequence(states, videoFile, req.outDir);
  const info = await probe(videoFile);
  // Readability is measured against the settle times actually produced above.
  const deckText = await fs.readFile(req.deckPath, 'utf8');
  const readability = measureDeck(deckText, slideTimings);
  return {
    videoFile,
    durationSec: info.durationSec,
    states,
    measurements,
    slides: slideTimings,
    readability,
    maxWordsPerSettledSec: MAX_WORDS_PER_SETTLED_SEC,
  };
}

/** Encode stills + per-still durations into a 30fps H.264 mp4 (exact timing). */
async function encodeStillSequence(states: Array<{ file: string; durationMs: number }>, output: string, cwd: string): Promise<void> {
  const { execFile } = await import('node:child_process');
  const { promisify } = await import('node:util');
  const ex = promisify(execFile);
  const args = ['-hide_banner', '-y'];
  for (const s of states) {
    args.push('-loop', '1', '-t', (s.durationMs / 1000).toFixed(3), '-i', path.basename(s.file));
  }
  const labels = states.map((_, i) => `[${i}:v]`).join('');
  args.push(
    '-filter_complex', `${labels}concat=n=${states.length}:v=1:a=0,fps=30,format=yuv420p`,
    '-c:v', 'libx264', '-preset', 'medium', '-crf', '20',
    path.basename(output),
  );
  await ex('ffmpeg', args, { cwd, windowsHide: true, maxBuffer: 32 * 1024 * 1024 });
}
