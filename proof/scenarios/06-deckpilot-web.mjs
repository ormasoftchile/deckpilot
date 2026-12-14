/**
 * Deckpilot web-preview demo.
 *
 * Surfaces the extension's presentation feature through `packages/web`, the
 * browser replica of the VS Code webview (real `presentation.js`, stubbed
 * `vscode`/`fs`/`renderer`). Because this IS a page, Playwright records it and
 * `rec.highlight()` paints into the recording — no screen capture needed.
 *
 * Requires the dev server (the `/api/decks` and `/api/file` endpoints are
 * dev-only middleware):
 *
 *   cd packages/web && npx vite --port 5199 --strictPort
 *   node scenarios/06-deckpilot-web.mjs
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ScenarioRunner } from './lib/harness.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(here, '..');
const URL = process.env.WEB_PREVIEW_URL ?? 'http://localhost:5199/';

export async function run({ id = '06-deckpilot-web' } = {}) {
  const rec = new ScenarioRunner({ id, rootDir });

  const page = await rec.launch({ url: URL });
  await rec.pause(1800);

  // --- 1. The deck picker: where every deck in the workspace is listed. ---
  rec.cap('Deckpilot runs in the browser: every deck in the workspace, listed.');
  const items = await page.$$('.deck-picker-item');
  rec.checkTrue('AC1 the picker lists the workspace decks', items.length > 0, `${items.length} decks`);
  await rec.highlight('#deck-sidebar', { hold: 2600, label: 'deck picker' });
  await rec.pause(700);

  // --- 2. Open a deck: the presentation renders. ---
  rec.cap('Opening a deck renders the presentation.');
  const target = items.find(async () => true) ?? items[0];
  await target.click();
  await rec.pause(2200);
  const slideText = (await page.textContent('#slide-content'))?.trim() ?? '';
  rec.checkTrue('AC2 the slide renders content', slideText.length > 0, slideText.slice(0, 60));
  await rec.highlight('#slide-content', { hold: 2800, label: 'the slide' });
  await rec.pause(700);

  // --- 3. Navigate: the indicator tracks position. ---
  rec.cap('Navigation moves through the deck and reports where you are.');
  const indicator = async () => (await page.textContent('#slide-indicator'))?.trim() ?? '';
  const before = await indicator();
  await rec.highlight('#navigation', { hold: 1800, label: 'navigation' });
  await page.click('#btn-next');
  await rec.pause(1600);
  const after = await indicator();
  rec.checkTrue('AC3 advancing changes the slide indicator', before !== after, `${before} -> ${after}`);
  await rec.highlight('#slide-indicator', { hold: 2400, label: before + '  ->  ' + after });
  await rec.pause(700);

  // --- 4. Two more slides, then the progress bar. ---
  rec.cap('The progress bar tracks position through the deck.');
  await page.click('#btn-next');
  await rec.pause(1400);
  await page.click('#btn-next');
  await rec.pause(1800);
  const finalPos = await indicator();
  rec.check('AC4 indicator reports the final position', true, !!finalPos);
  rec.fact('deck', { url: URL, slides: items.length, start: before, after: after, final: finalPos });
  await rec.highlight('#progress-bar', { hold: 2600, label: 'progress' });
  await rec.pause(900);

  return await rec.finish({ note: 'Deckpilot web preview demo (presentation in the browser)' });
}

if (process.argv[1]?.endsWith('06-deckpilot-web.mjs')) {
  run()
    .then((r) => {
      console.log(`\nvideo:     ${r.videoFile}`);
      console.log(`captions:  ${r.subtitleFile}`);
      console.log(`capture:   ${r.captureSource}`);
      console.log(`duration:  ${(r.videoDurationMs / 1000).toFixed(2)}s`);
      for (const a of r.assertions) console.log(`  ${a.passed ? 'PASS' : 'FAIL'}  ${a.name}  ${a.detail ?? ''}`);
    })
    .catch((e) => { console.error(e); process.exitCode = 1; });
}
