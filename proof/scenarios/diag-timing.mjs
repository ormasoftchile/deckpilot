/**
 * diag-timing.mjs — measure the ACTUAL offset between Date.now() caption
 * timestamps and the Playwright recordVideo timeline.
 *
 * Method: record a page that starts pure black, then at a KNOWN epoch flashes
 * white for 500ms. Decode the webm, get per-frame timestamps + mean luminance,
 * and find where the flash appears. If the flash's video time differs from
 * (flashEpoch - t0), captions anchored to Date.now() are skewed by that amount.
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { chromium } from 'playwright';

const ex = promisify(execFile);
const here = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(here, '..');

const OUT = path.join(rootDir, 'recordings', 'raw');
await fs.mkdir(OUT, { recursive: true });

const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: { width: 1920, height: 1080 },
  recordVideo: { dir: OUT, size: { width: 1920, height: 1080 } },
});
const t0 = Date.now();
const page = await context.newPage();
const tPage = Date.now();

// Pure black stage.
await page.goto('about:blank');
await page.evaluate(() => {
  document.body.style.cssText = 'margin:0;background:#000;width:100vw;height:100vh';
});
await page.waitForTimeout(800);

// Flash white for 500ms at a known epoch.
const flashStartEpoch = Date.now();
await page.evaluate(() => {
  document.body.style.background = '#fff';
  window.__flashOff = new Promise((r) => setTimeout(() => {
    document.body.style.background = '#000';
    r();
  }, 500));
});
await page.evaluate(() => window.__flashOff);
const flashEndEpoch = Date.now();
await page.waitForTimeout(800);

const tEnd = Date.now();
const video = page.video();
await context.close();
await browser.close();
const videoPath = await video.path();
const finalPath = path.join(OUT, 'diag-timing.webm');
await fs.rename(videoPath, finalPath);

// Per-frame timestamps.
const { stdout: frameTs } = await ex('ffprobe', [
  '-v', 'error', '-select_streams', 'v:0',
  '-show_entries', 'frame=best_effort_timestamp_time',
  '-of', 'csv=p=0', finalPath,
]);
const times = frameTs.trim().split('\n').map((l) => parseFloat(l.replace(',', ''))).filter((n) => Number.isFinite(n));

// Per-frame mean luminance (8x8 gray raw, decode order == ffprobe order).
const { stdout: raw } = await ex('ffmpeg', [
  '-hide_banner', '-i', finalPath,
  '-vf', 'scale=8:8,format=gray', '-f', 'rawvideo', '-',
], { maxBuffer: 64 * 1024 * 1024, encoding: 'buffer' });
const buf = Buffer.from(raw);
const lum = [];
for (let i = 0; i + 64 <= buf.length; i += 64) {
  let s = 0;
  for (let j = 0; j < 64; j++) s += buf[i + j];
  lum.push(s / 64);
}

// Find flash edges.
const n = Math.min(times.length, lum.length);
let upAt = null, downAt = null;
for (let i = 1; i < n; i++) {
  if (upAt === null && lum[i] > 128 && lum[i - 1] <= 128) upAt = times[i];
  if (upAt !== null && downAt === null && lum[i] <= 128 && lum[i - 1] > 128) downAt = times[i];
}

const report = {
  t0, tPage, pageCreationMs: tPage - t0, flashStartEpoch, flashEndEpoch, tEnd,
  wallSpanMs: tEnd - t0,
  videoFrames: n,
  videoDurationSec: times[n - 1],
  flashUpVideoSec: upAt,
  flashDownVideoSec: downAt,
  expectedFlashUpSec: (flashStartEpoch - t0) / 1000,
  expectedFlashDownSec: (flashEndEpoch - t0) / 1000,
  offsetAtStartMs: upAt !== null ? (upAt - (flashStartEpoch - t0) / 1000) * 1000 : null,
  flashWidthVideoMs: upAt !== null && downAt !== null ? (downAt - upAt) * 1000 : null,
  flashWidthWallMs: flashEndEpoch - flashStartEpoch,
};
console.log(JSON.stringify(report, null, 2));
