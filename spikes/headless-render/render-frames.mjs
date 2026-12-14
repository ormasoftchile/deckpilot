/**
 * render-frames.mjs — WP0 spike: headless frame producer for Deckpilot decks.
 *
 * Drives the REAL Deckpilot rendering surface (apps/viewer → @cristianormazabal/deckpilot-preview
 * → Reveal.js + Triton diagrams) in headless Chromium at a pinned 1920x1080 /
 * DPR-1 viewport, steps through every slide state (slide × fragment step),
 * and emits:
 *   out/<deck>-s<NN>-<step>.png   per-state frames
 *   out/plan.json                 state → durationMs (what the video step consumes)
 *   out/report.json               fidelity measurements (fonts, diagrams, timing)
 *
 * The spike answers the fidelity questions BEFORE the CLI design is committed:
 *   - fonts: computed font-family + document.fonts status (determinism)
 *   - diagrams: Triton/mermaid SVG presence + async settle time
 *   - fragments: step counts vs. what the DOM actually holds
 *   - themes: whether --dp-* token overrides reach the preview
 */
import http from 'node:http';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { chromium } from 'playwright';

const ex = promisify(execFile);
const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..', '..');

const VIEWER_DIST = path.join(repoRoot, 'apps', 'viewer', 'dist');
const DECKS_DIR = path.join(here, 'decks');
const OUT_DIR = path.join(here, 'out');

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.md': 'text/markdown', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf',
};

async function startServer() {
  const server = http.createServer(async (req, res) => {
    const urlPath = decodeURIComponent((req.url ?? '/').split('?')[0]);
    let filePath;
    if (urlPath.startsWith('/decks/')) filePath = path.join(DECKS_DIR, urlPath.slice(7));
    else filePath = path.join(VIEWER_DIST, urlPath === '/' ? 'index.html' : urlPath.slice(1));
    try {
      const data = await fs.readFile(filePath);
      res.writeHead(200, { 'Content-Type': MIME[path.extname(filePath)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' });
      res.end(data);
    } catch {
      res.writeHead(404); res.end('not found');
    }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { origin: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((r) => server.close(r)) };
}

// Plan policy (placeholder for autoPilot's real pacing in WP2):
const BASE_MS = 3000;      // per-slide display once settled
const STEP_MS = 800;       // per fragment step

async function renderDeck(page, origin, deckName, theme) {
  const deckUrl = `${origin}/decks/${deckName}`;
  const frames = [];
  const report = { deck: deckName, theme, slides: [], errors: [] };

  await page.goto(`${origin}/?url=${encodeURIComponent(deckUrl)}`, { waitUntil: 'networkidle' });
  await page.waitForSelector('.slides section.present', { timeout: 20000 });

  const totalSlides = await page.evaluate(() => document.querySelectorAll('.slides section').length);

  for (let i = 0; i < totalSlides; i++) {
    if (i > 0) {
      // Deep-link navigation is the deterministic path (hash routing).
      await page.evaluate((n) => {
        history.replaceState(null, '', `${location.pathname}${location.search}#slide=${n}`);
      }, i + 1);
      // hashchange fires the router; fall back to reload semantics if not.
      await page.evaluate(() => window.dispatchEvent(new HashChangeEvent('hashchange')));
      await page.waitForFunction(
        (idx) => document.querySelector('.slides section.present')?.getAttribute('data-slide-index') === String(idx),
        i,
        { timeout: 10000 },
      );
    }
    await page.waitForTimeout(600); // reveal sync + layout settle

    // Wait for async diagram resolution on THIS slide (or timeout = recorded).
    const t0 = Date.now();
    let diagramWaitMs = 0;
    try {
      await page.waitForFunction(
        () => document.querySelectorAll('.slides section.present figure.diagram-block--loading').length === 0,
        { timeout: 15000 },
      );
      diagramWaitMs = Date.now() - t0;
    } catch {
      report.errors.push(`slide ${i + 1}: diagram settle timeout`);
    }

    // --- Fidelity measurements (this slide) ---
    const measure = await page.evaluate(() => {
      const present = document.querySelector('.slides section.present');
      const frags = present ? [...present.querySelectorAll('.fragment')] : [];
      const svg = present ? present.querySelectorAll('figure.diagram-block svg') : [];
      const probe = (sel) => {
        const el = present?.querySelector(sel);
        return el ? getComputedStyle(el).fontFamily : null;
      };
      return {
        headingFont: probe('h1, h2'),
        bodyFont: probe('p, li'),
        codeFont: probe('code, pre'),
        fontsStatus: document.fonts.status,
        fontsReady: document.fonts.size,
        fragmentCount: frags.length,
        diagramSvgs: svg.length,
        diagramViewBoxes: [...svg].map((s) => s.getAttribute('viewBox') ?? ''),
        bg: getComputedStyle(present ?? document.body).backgroundColor,
      };
    });

    // --- Capture states: state 0 (settled) + one per ACTUAL Reveal step ---
    // BUG FOUND BY THIS SPIKE: DOM .fragment count ≠ Reveal step count —
    // tritonRevealRuntime nests .fragment groups inside SVG figures, and
    // Reveal steps those with their parent. Counting DOM fragments and
    // pressing ArrowRight that many times overshoots onto the next slide.
    // Correct approach: step until the slide index changes, then undo.
    const states = [];
    let step = 0;
    let overshot = false;
    let visibleCount = 0;
    for (;;) {
      if (step > 0) {
        await page.keyboard.press('ArrowRight');
        await page.waitForTimeout(420);
        const idx = await page.evaluate(() =>
          document.querySelector('.slides section.present')?.getAttribute('data-slide-index'));
        if (idx !== String(i)) {
          // Overshot: step back and stop — the previous state was the last.
          overshot = true;
          await page.keyboard.press('ArrowLeft');
          await page.waitForTimeout(300);
          break;
        }
        // Last-slide edge case (found by this spike): ArrowRight cannot advance
        // past the final slide, so the overshoot detector never fires. Detect
        // "nothing more was revealed" instead.
        const visibleNow = await page.evaluate(() => {
          const p = document.querySelector('.slides section.present');
          return p ? p.querySelectorAll('.fragment.visible').length : -1;
        });
        if (visibleNow === visibleCount) break; // press revealed nothing — done
        visibleCount = visibleNow;
      }
      const file = `${theme}-${deckName.replace(/\.deck\.md$/, '')}-s${String(i + 1).padStart(2, '0')}-step-${step}.png`;
      await page.screenshot({ path: path.join(OUT_DIR, file), animations: 'disabled' });
      const durationMs = step === 0 ? BASE_MS : STEP_MS;
      frames.push({ slideIndex: i, step, file, durationMs });
      states.push({ step, file, durationMs });
      step++;
      if (step > 30) break; // hard safety bound
    }

    report.slides.push({
      slide: i + 1,
      diagramWaitMs,
      measuredSteps: states.length - 1,
      domFragmentCount: measure.fragmentCount,
      stepCountMismatch: measure.fragmentCount !== states.length - 1,
      overshotOnLastProbe: overshot,
      ...measure,
      states,
    });
    console.log(`  slide ${i + 1}/${totalSlides}: ${states.length - 1} steps + settled state (DOM frags ${measure.fragmentCount}${measure.fragmentCount !== states.length - 1 ? ' — nested/merged steps' : ''}), ${measure.diagramSvgs} diagrams, fonts=${measure.fontsStatus}`);
  }
  return { frames, report };
}

async function main() {
  await fs.rm(OUT_DIR, { recursive: true, force: true });
  await fs.mkdir(OUT_DIR, { recursive: true });

  // Verify apps/viewer is built (the real render surface).
  try { await fs.access(path.join(VIEWER_DIST, 'index.html')); }
  catch {
    console.error('apps/viewer/dist missing — run: npm run --workspace @cristianormazabal/deckpilot-viewer build');
    process.exit(1);
  }

  const server = await startServer();
  const browser = await chromium.launch();
  const reports = [];
  const allFrames = [];

  for (const theme of ['dark', 'light']) {
    console.log(`\n=== theme: ${theme} ===`);
    const context = await browser.newContext({
      viewport: { width: 1920, height: 1080 },
      deviceScaleFactor: 1,
      reducedMotion: 'reduce',
    });
    const page = await context.newPage();

    // Light theme: swap the --dp-* tokens the preview consumes (and reveal vars).
    if (theme === 'light') {
      await page.addInitScript(() => {
        const apply = () => {
          const s = document.createElement('style');
          s.textContent = `
            :root, .reveal, .slides {
              --dp-bg: #ffffff; --dp-bg-elevated: #f4f5f7; --dp-bg-input: #eceef1;
              --dp-fg: #14161a; --dp-fg-muted: #4b5158; --dp-fg-dim: #6b7280;
              --dp-accent: #1456b8; --dp-border: #d4d8de;
              --dp-mono: ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace;
              --dp-sans: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
            }
            /* BUG FOUND BY THIS SPIKE: Reveal's theme hardcodes text colors —
               token swaps alone leave white-on-white text. WP2 must map theme
               colors onto the reveal surface too. */
            .reveal-viewport, .reveal .slides section.present,
            .reveal .slides section.present h1,
            .reveal .slides section.present h2,
            .reveal .slides section.present p,
            .reveal .slides section.present li,
            .reveal .slides section.present blockquote,
            .reveal .slides section.present strong,
            .reveal .slides section.present em {
              background: var(--dp-bg) !important; color: var(--dp-fg) !important;
            }
            .reveal .slides section.present blockquote { border-color: var(--dp-border) !important; }
          `;
          document.documentElement.appendChild(s);
        };
        if (document.documentElement) apply();
        else document.addEventListener('DOMContentLoaded', apply, { once: true });
      });
    }

    const { frames, report } = await renderDeck(page, server.origin, 'fidelity.deck.md', theme);
    reports.push(report);
    for (const f of frames) allFrames.push({ ...f, theme });
    await context.close();
  }

  await browser.close();
  await server.close();

  // Manifest: exactly what the video step consumes (per-state PNG + duration).
  const plan = { generatedAt: new Date().toISOString(), viewport: '1920x1080', dpr: 1, states: allFrames };
  await fs.writeFile(path.join(OUT_DIR, 'plan.json'), JSON.stringify(plan, null, 2));
  await fs.writeFile(path.join(OUT_DIR, 'report.json'), JSON.stringify(reports, null, 2));

  // Prove the manifest is consumable: PNGs + durations → mp4 via ffmpeg.
  const lines = allFrames.map((f) => `file '${f.file}'\nduration ${(f.durationMs / 1000).toFixed(3)}`);
  lines.push(`file '${allFrames[allFrames.length - 1].file}'`); // concat demuxer quirk
  await fs.writeFile(path.join(OUT_DIR, 'concat.txt'), lines.join('\n'));
  await ex('ffmpeg', ['-hide_banner', '-y', '-f', 'concat', '-safe', '0', '-i', 'concat.txt',
    '-vf', 'fps=30,format=yuv420p', '-c:v', 'libx264', '-preset', 'veryfast', 'spike-preview.mp4'], { cwd: OUT_DIR });
  const probe = JSON.parse((await ex('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'json', 'spike-preview.mp4'], { cwd: OUT_DIR })).stdout);

  console.log(`\nframes: ${allFrames.length} → ${path.join('spikes', 'headless-render', 'out')}`);
  console.log(`plan.json + report.json written; spike-preview.mp4 = ${probe.format.duration}s`);
  console.log('\n--- fidelity verdict ---');
  for (const r of reports) {
    const s = r.slides[0];
    console.log(`${r.theme}: headingFont=${(s?.headingFont ?? '').slice(0, 40)}`);
    console.log(`       fonts status=${s?.fontsStatus} loaded=${s?.fontsReady} bg=${s?.bg}`);
    console.log(`       fragments=${r.slides.reduce((a, x) => a + x.fragmentCount, 0)} diagrams=${r.slides.reduce((a, x) => a + x.diagramSvgs, 0)} errors=${r.errors.length}`);
  }
}

await main();
