/**
 * Deckpilot slide-segment renderer.
 *
 * WORKAROUND: Deckpilot has no headless slide-to-video renderer (its video
 * features screen-record the VS Code window with an external recorder). The
 * smallest practical workaround is to render each slide with Deckpilot's own
 * rendering pipeline — the real web viewer (apps/viewer + @cristianormazabal/deckpilot-preview)
 * — capture the slide's reveal states as full-resolution stills, and assemble
 * them into a video with FFmpeg. Nothing is drawn or faked: the pixels come
 * straight from the real renderer.
 *
 * Per slide, the capture walks the slide's actual fragment-step count so the
 * segment shows content stepping in exactly the way Deckpilot reveals it.
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { startServer } from '../scenarios/lib/server.mjs';
import { stillToVideo, concat, probe } from './ffmpeg.mjs';

/**
 * Reveal pacing policy.
 *
 * SETTLE_FRACTION is the minimum share of `slide_duration` that the fully
 * revealed slide must remain on screen. MAX_STEP_MS caps how long any single
 * reveal step may flash. Together they guarantee the content is readable even
 * when a slide has many fragment steps.
 */
export const SETTLE_FRACTION = 0.65;
export const MAX_STEP_MS = 500;

/**
 * Render one deckpilot storyboard segment into a normalized MP4.
 *
 * @param {object} opts
 * @param {object} opts.segment    Storyboard segment (type: deckpilot).
 * @param {string} opts.rootDir    proof/ directory.
 * @param {string} opts.repoRoot   Repository root (contains apps/viewer/dist).
 * @returns {Promise<{ video: string, durationSec: number, states: object[] }>}
 */
export async function renderDeckSegment({ segment, rootDir, repoRoot }) {
  const slidesDir = path.join(rootDir, 'slides');
  const rawDir = path.join(rootDir, 'recordings', 'raw', segment.id);
  await fs.mkdir(rawDir, { recursive: true });

  const server = await startServer({
    viewerDist: path.join(repoRoot, 'apps', 'viewer', 'dist'),
    decksDir: path.join(rootDir, 'scenarios', 'decks'),
    slidesDir,
  });
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  const deckUrl = `${server.origin}/slides/${path.basename(segment.deck)}`;

  const states = [];
  try {
    for (const slideIndex of segment.slides) {
      await page.goto(`${server.origin}/?url=${encodeURIComponent(deckUrl)}#slide=${slideIndex + 1}`, {
        waitUntil: 'networkidle',
      });
      await page.waitForSelector('.slides section.present', { timeout: 15000 });
      // Wait for any diagram figure to resolve (svg or explicit error state).
      await page.waitForFunction(
        () => {
          const pending = document.querySelectorAll('.slides section.present figure.diagram-block--loading');
          return pending.length === 0;
        },
        { timeout: 15000 },
      );
      await page.waitForTimeout(700);

      const total = await page.evaluate(() => {
        const present = document.querySelector('.slides section.present');
        return present ? present.querySelectorAll('.fragment').length : 0;
      });

      // Capture state 0 (leading block only) and one still per fragment step.
      for (let step = 0; step <= total; step++) {
        if (step > 0) {
          await page.keyboard.press('ArrowRight');
          await page.waitForTimeout(420);
        }
        const file = path.join(rawDir, `slide-${slideIndex + 1}-step-${step}.png`);
        await page.screenshot({ path: file, animations: 'disabled' });
        states.push({ slideIndex, step, file });
      }
    }
  } finally {
    await browser.close();
    await server.close();
  }

  // Each slide's hold time (slide_duration seconds) is split across its
  // reveal states: intermediate steps flash briefly while the final
  // fully-revealed state holds the remainder.
  //
  // READABILITY FIX: a previous policy reserved a flat 1.2s for the settled
  // state and spent the rest on reveal steps at up to 600ms each. On a 3.5s
  // slide with 3 fragment steps that left 1.7s of readable slide — the content
  // was never on screen long enough to read (measured: 39-72 words per slide,
  // needing 650-2050 wpm). Now the settled state is GUARANTEED at least
  // SETTLE_FRACTION of the slide, and the reveal is capped to whatever is left.
  const parts = [];
  let part = 0;
  const slideTimings = [];
  for (const slideIndex of segment.slides) {
    const slideStates = states.filter((s) => s.slideIndex === slideIndex);
    const steps = Math.max(1, slideStates.length - 1);
    const totalMs = segment.slide_duration * 1000;
    const revealBudgetMs = Math.min(steps * MAX_STEP_MS, (1 - SETTLE_FRACTION) * totalMs);
    const revealMs = steps > 0 ? Math.floor(revealBudgetMs / steps) : 0;
    const settleMs = totalMs - revealMs * steps;
    slideTimings.push({ slideIndex, order: slideTimings.length, steps, revealMs, settleSec: settleMs / 1000 });
    for (let i = 0; i < slideStates.length; i++) {
      const isFinal = i === slideStates.length - 1;
      const seconds = isFinal ? settleMs / 1000 : revealMs / 1000;
      const out = path.join(rawDir, `part-${String(part++).padStart(2, '0')}.mp4`);
      await stillToVideo(slideStates[i].file, Math.max(0.2, seconds), out, { cwd: rootDir });
      parts.push(out);
    }
  }

  const listFile = path.join(rawDir, 'concat.txt');
  await fs.writeFile(listFile, parts.map((p) => `file '${path.relative(rawDir, p).replace(/\\/g, '/')}'`).join('\n'), 'utf8');
  // NOTE: written as .source.mp4 — lib/build.mjs normalizes into <id>.mp4.
  const segmentVideo = path.join(rootDir, 'recordings', 'segments', `${segment.id}.source.mp4`);
  await fs.mkdir(path.dirname(segmentVideo), { recursive: true });
  await concat(path.relative(rootDir, listFile).replace(/\\/g, '/'), path.relative(rootDir, segmentVideo).replace(/\\/g, '/'), { cwd: rootDir });
  const info = await probe(path.relative(rootDir, segmentVideo).replace(/\\/g, '/'), { cwd: rootDir });
  return { video: segmentVideo, durationSec: info.durationSec, states, slides: slideTimings };
}
