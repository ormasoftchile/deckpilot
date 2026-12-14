/**
 * Diagnostic: does `highlight()` actually render on the TERMINAL path, and does
 * it hug the matched text?
 *
 * Regression guards for two real bugs found the hard way:
 *
 *  1. `launchTerm()` never installs the overlay stylesheet (only `launch()`
 *     runs CURSOR_JS), so `.pf-region` was created as a border-less, invisible
 *     div. The highlight ran, the box was appended and removed on schedule, and
 *     the video showed nothing at all.
 *  2. Highlighting the matched ROW spanned the full terminal width — a bordered
 *     TUI has box-drawing characters (non-whitespace) at both edges of every
 *     row, so "trim to the row's text" was never going to narrow it. The box
 *     must cover the matched SUBSTRING.
 *
 * Asserts on the computed style and the box geometry so "the element exists" can
 * never be mistaken for "the highlight is visible and correctly sized".
 *
 *   node scenarios/diag-highlight.mjs
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ScenarioRunner } from './lib/harness.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(here, '..');
const SRT_DUBBER = process.env.SRT_DUBBER_EXE ?? 'P:\\Projects\\srt-dubber\\build\\Release\\srt-dubber.exe';

const rec = new ScenarioRunner({ id: 'diag-highlight', rootDir });
const work = path.join(rootDir, 'scenarios', 'workspace');
const outDir = path.join(rootDir, 'recordings', 'raw', 'diag-highlight');

const page = await rec.launchTerm({
  cmd: SRT_DUBBER,
  args: ['--countdown-ms', '0', '--device', '0', 'demo.srt', 'demo.mp4'],
  cwd: work,
  env: { SRT_COUNTDOWN_MS: '0' },
  fontSize: 22,
});
await rec.pause(1500);

const before = await page.screenshot({ path: path.join(outDir, 'before.png') });

// /recorded:\s*\d+/ matches a few characters — the box must be that wide, not
// the terminal's. A generous ceiling keeps this a shape check, not a pixel test.
const handle = await rec.highlightTerm(/recorded:\s*\d+/, { hold: 0, label: 'take counters' });
await page.waitForTimeout(400); // let the intro animation settle
const after = await page.screenshot({ path: path.join(outDir, 'after.png') });

const box = await page.evaluate(() => {
  const el = document.querySelector('.pf-region');
  const stylesInstalled = !!document.getElementById('pf-overlay-style');
  const term = document.querySelector('.xterm-screen');
  const termW = term ? term.getBoundingClientRect().width : 0;
  if (!el) return { present: false, stylesInstalled, termW };
  const cs = getComputedStyle(el);
  const r = el.getBoundingClientRect();
  return {
    present: true,
    stylesInstalled,
    borderStyle: cs.borderStyle,
    borderWidth: cs.borderWidth,
    borderColor: cs.borderColor,
    pointerEvents: cs.pointerEvents,
    zIndex: cs.zIndex,
    hasLabel: !!el.querySelector('.pf-region-label'),
    termW: Math.round(termW),
    rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) },
  };
});

await handle.clear();

console.log('overlay box:', JSON.stringify(box, null, 2));
console.log(`before: ${before.length} bytes   after: ${after.length} bytes`);

const results = [];
const check = (cond, label) => {
  results.push({ label, ok: !!cond });
  console.log(`  ${cond ? 'PASS' : 'FAIL'}  ${label}`);
};

check(box.present, 'box is in the DOM');
check(box.stylesInstalled, 'overlay stylesheet is installed (launchTerm never runs CURSOR_JS)');
check(box.borderStyle === 'solid' && parseFloat(box.borderWidth) > 0, `border is drawn (${box.borderStyle} ${box.borderWidth})`);
check(box.pointerEvents === 'none', 'pointer-events:none — cannot disturb the interactions being asserted');
check(!!box.zIndex, 'z-index is set so it composites above the app');
check(box.hasLabel, 'label chip rendered');
check(box.rect.w > 0 && box.rect.h > 0, 'box has non-zero size');
// The bug this guards against: 1917px wide (the whole terminal row).
check(box.rect.w > 0 && box.rect.w < box.termW * 0.4,
  `box hugs the match, not the row (${box.rect.w}px of ${box.termW}px terminal)`);
check(after.length !== before.length, 'pixels changed between before/after');

const failed = results.filter((r) => !r.ok);
console.log(failed.length === 0
  ? 'PASS: highlight renders tightly on the terminal path'
  : `FAIL: ${failed.length} check(s) failed`);

await page.context().browser().close();
process.exit(failed.length === 0 ? 0 : 1);
