/**
 * Contract test for the `winhighlight` integration.
 *
 * The native tool is built separately (C++26), so nothing here runs it. This
 * pins the ARGV CONTRACT between the harness and the tool — the part that can
 * be written, reviewed and locked down before the tool exists. If the tool's
 * CLI changes, this fails.
 *
 *   node scenarios/diag-native-contract.mjs
 */
import { nativeHighlightArgs } from './lib/harness.mjs';

let bad = 0;
const eq = (actual, expected, label) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) bad++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}`);
  if (!ok) console.log(`       expected ${JSON.stringify(expected)}\n       actual   ${JSON.stringify(actual)}`);
};
const ok = (cond, label) => {
  if (!cond) bad++;
  console.log(`${cond ? 'ok  ' : 'FAIL'} ${label}`);
};

// --- probe: resolve only, no drawing, no wait -----------------------------
eq(
  nativeHighlightArgs({ window: 'Visual Studio Code', where: '#workbench.parts.panel', probe: true, json: true, waitVisible: false }),
  ['--probe', '--json', '--window', 'Visual Studio Code', '--where', '#workbench.parts.panel'],
  'probe emits --probe --json with no duration and no --wait-visible',
);

// --- draw: blocking duration ---------------------------------------------
eq(
  nativeHighlightArgs({ window: 'Code', where: 'ControlType=Pane', style: 'glow', label: 'the panel', duration: 2400 }),
  ['--window', 'Code', '--where', 'ControlType=Pane', '--style', 'glow', '--label', 'the panel', '--wait-visible', '--duration', '2400'],
  'draw emits window/where/style/label + --wait-visible + --duration',
);

// --- non-blocking: duration 0 is preserved --------------------------------
eq(
  nativeHighlightArgs({ where: '#x', duration: 0 }),
  ['--where', '#x', '--wait-visible', '--duration', '0'],
  'duration 0 stays 0 (non-blocking handle mode)',
);

// --- clear is unambiguous --------------------------------------------------
eq(nativeHighlightArgs({ clear: true }), ['--clear'], '--clear is emitted alone');

// --- rect escape hatch ----------------------------------------------------
eq(
  nativeHighlightArgs({ rect: { x: 10.4, y: 20.6, width: 300.2, height: 40.9 }, duration: 500 }),
  ['--rect', '10,21,300,41', '--wait-visible', '--duration', '500'],
  '--rect is x,y,w,h rounded to integers (physical pixels)',
);

// --- colour normalisation -------------------------------------------------
eq(
  nativeHighlightArgs({ where: '#x', color: '#38bdf8', opacity: 0.8, noAnimation: true, duration: 100 }),
  ['--where', '#x', '--color', '38bdf8', '--opacity', '0.8', '--no-animation', '--wait-visible', '--duration', '100'],
  '--color strips a leading #; opacity and --no-animation pass through',
);

// --- duration clamping ----------------------------------------------------
ok(nativeHighlightArgs({ where: '#x', duration: -5 }).includes('-3') === false, 'negative duration is not emitted as-is');
eq(
  nativeHighlightArgs({ where: '#x', duration: -5 }).at(-1),
  '0',
  'negative duration clamps to 0',
);
eq(
  nativeHighlightArgs({ where: '#x', duration: 1234.7 }).at(-1),
  '1235',
  'fractional duration rounds to whole ms',
);

// --- no undefined / null leakage -----------------------------------------
const all = nativeHighlightArgs({ window: undefined, where: '#x', label: undefined, style: undefined });
ok(!all.some((a) => a === 'undefined' || a === 'null'), 'no undefined/null tokens leak into argv');
eq(all, ['--where', '#x', '--wait-visible'], 'omitted options produce no flags');

console.log(bad === 0
  ? '\nPASS: harness argv matches the winhighlight CLI contract'
  : `\nFAIL: ${bad} contract check(s) failed`);
if (bad) process.exitCode = 1;
