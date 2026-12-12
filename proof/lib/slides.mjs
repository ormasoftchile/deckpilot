/**
 * Deckpilot slide-segment renderer.
 *
 * WORKAROUND: Deckpilot has no headless slide-to-video renderer (its video
 * features screen-record the VS Code window with an external recorder). The
 * smallest practical workaround is to render each slide with Deckpilot's own
 * rendering pipeline — the real web viewer (apps/viewer + @deckpilot/preview)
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
  // reveal states: intermediate steps flash briefly (~600ms, slow enough to
  // see each block step in) while the final fully-revealed state holds the
  // remainder, so the complete slide stays readable and storyboard caption
  // offsets stay valid.
  const parts = [];
  let part = 0;
  for (const slideIndex of segment.slides) {
    const slideStates = states.filter((s) => s.slideIndex === slideIndex);
    const steps = Math.max(1, slideStates.length - 1);
    const revealMs = Math.min(600, ((segment.slide_duration - 1.2) * 1000) / steps);
    for (let i = 0; i < slideStates.length; i++) {
      const isFinal = i === slideStates.length - 1;
      const seconds = isFinal
        ? segment.slide_duration - (revealMs / 1000) * steps
        : revealMs / 1000;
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
  return { video: segmentVideo, durationSec: info.durationSec, states };
}
