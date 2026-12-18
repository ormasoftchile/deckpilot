/**
 * 01-counter.mjs — the Counter Sample extension, recorded in a real VS Code window.
 *
 * Loads ../../extension from source (extensionDevelopmentPath) into a throwaway profile, runs its command from the
 * Command Palette, clicks the buttons in its webview, and reads every count back from the view and the status bar.
 */
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { VsCodeRunner, frameWith, highlightIn } from '../../../../.github/skills/proof-video/templates/vscode.mjs';

const PROOF = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EXTENSION = path.resolve(PROOF, '..', 'extension');
const COMMAND = 'Counter Sample: Open Counter';

export const CAPTIONS = [
  `Run ${COMMAND} from the Command Palette. The counter view opens at zero.`,
  'Click plus one three times. The count in the view goes up with every click.',
  'The status bar item from the same extension shows the same count.',
  'Reset sets the view and the status bar back to zero.',
];

export async function run({ id = 'seg-02-counter' } = {}) {
  const rec = new VsCodeRunner({ id, rootDir: PROOF });
  rec.fact('extension', { folder: path.relative(PROOF, EXTENSION), loadedWith: 'extensionDevelopmentPath' });
  const page = await rec.launchVsCode({ profileDir: path.join(PROOF, '.state', 'vscode-profile'), extensionDevelopmentPath: EXTENSION });

  // Before the clock starts: extensions done activating, no empty side bar on the right, pointer out of the way.
  await page.waitForFunction(() => !/Activating Extensions/i.test(document.querySelector('.part.statusbar')?.textContent ?? ''), null, { timeout: 90000 });
  rec.check('The window is 1600x900 CSS pixels: 1920x1080 at zoom level 1', { width: 1600, height: 900 },
    await page.evaluate(() => ({ width: innerWidth, height: innerHeight })));
  rec.check('The secondary side bar is hidden, so the editor gets the whole width', 0, await rec.hideSecondarySideBar());
  await page.mouse.move(960, 520);
  await rec.calibrate();
  await rec.startClock();

  const status = page.locator('.part.statusbar .statusbar-item', { hasText: 'Count: ' }).first();
  const statusText = async () => (await status.textContent()).trim();
  let counter;
  const count = async () => (await counter.locator('#count').textContent()).trim();
  const countIs = (n) => counter.waitForFunction((value) => document.getElementById('count')?.textContent === value, String(n));

  await rec.step(CAPTIONS[0], async () => {
    await page.keyboard.press('F1');
    await page.keyboard.type(COMMAND, { delay: 50 });
    const item = page.locator('.quick-input-list .monaco-list-row', { hasText: COMMAND }).first();
    await item.waitFor();
    await highlightIn(rec, item, { hold: 1200 });
    await page.keyboard.press('Enter');
    counter = await frameWith(page, '#count');
    await countIs(0);
    rec.check('The command opens the Counter view as the active editor', 1, await page.locator('.tabs-container .tab.active', { hasText: 'Counter' }).count());
    rec.check('The view starts at 0', '0', await count());
    rec.check('No notification covers the window', 0, await page.locator('.notification-toast').count());
    await highlightIn(rec, counter.locator('#count'), { hold: 1800 });
  });

  await rec.step(CAPTIONS[1], async () => {
    const increment = counter.locator('#increment');
    const box = await highlightIn(rec, increment, { hold: 0 });
    const seen = [];
    for (let n = 1; n <= 3; n++) {
      await increment.click();
      await countIs(n);
      seen.push(await count());
      await rec.pause(700);
    }
    await box.clear();
    rec.check('The view counts every click: 1, 2, 3', ['1', '2', '3'], seen);
    await highlightIn(rec, counter.locator('#count'), { hold: 1500 });
  });

  await rec.step(CAPTIONS[2], async () => {
    rec.check('The status bar item shows the same count', 'Count: 3', await statusText());
    // No label: inside the box it would cover the item, and below it there is no room.
    await highlightIn(rec, status, { hold: 2600 });
  });

  await rec.step(CAPTIONS[3], async () => {
    const reset = counter.locator('#reset');
    await highlightIn(rec, reset, { hold: 900 });
    await reset.click();
    await countIs(0);
    await page.locator('.part.statusbar .statusbar-item', { hasText: 'Count: 0' }).first().waitFor();
    rec.check('Reset sets the view back to 0', '0', await count());
    rec.check('Reset sets the status bar back to Count: 0', 'Count: 0', await statusText());
    rec.check('Still no notification covers the window', 0, await page.locator('.notification-toast').count());
    const a = await highlightIn(rec, counter.locator('#count'), { hold: 0 });
    const b = await highlightIn(rec, status, { hold: 0 });
    await rec.pause(2400);
    await a.clear();
    await b.clear();
  });

  return rec.finish({ note: 'VS Code recorded through Playwright Electron; extension loaded from source; clock calibrated per run.' });
}
