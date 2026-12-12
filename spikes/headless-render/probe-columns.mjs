/**
 * Quick probe: is .layout-columns in the DOM but unstyled in the preview surface?
 */
import { chromium } from 'playwright';
import { startServer } from '../../proof/scenarios/lib/server.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..', '..');
const server = await startServer({
  viewerDist: path.join(repoRoot, 'apps', 'viewer', 'dist'),
  decksDir: path.join(here, 'decks'),
});
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
await page.goto(`${server.origin}/?url=${encodeURIComponent(`${server.origin}/decks/fidelity.deck.md`)}#slide=4`, { waitUntil: 'networkidle' });
await page.waitForSelector('.slides section.present', { timeout: 15000 });
await page.waitForTimeout(1500);
const probe = await page.evaluate(() => {
  const present = document.querySelector('.slides section.present');
  const cols = present?.querySelector('.layout-columns');
  const left = present?.querySelector('.layout-left');
  return {
    columnsInDom: !!cols,
    leftInDom: !!left,
    columnsHtml: cols ? cols.outerHTML.slice(0, 200) : null,
    columnsDisplay: cols ? getComputedStyle(cols).display : null,
    columnsGridTemplate: cols ? getComputedStyle(cols).gridTemplateColumns : null,
    leftRect: left ? { w: Math.round(left.getBoundingClientRect().width), x: Math.round(left.getBoundingClientRect().x) } : null,
  };
});
console.log(JSON.stringify(probe, null, 2));
await browser.close();
await server.close();
