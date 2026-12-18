/**
 * check-frames.mjs — no frame of a demo may show a UI state you never want on screen, except in the windows a
 * scenario declares.
 *
 * TEMPLATE: copy into <target-repo>/proof/ and run it there (the folder that holds storyboard.yaml), after composing.
 *
 *   node check-frames.mjs --color 2a2614 [--tolerance 12] [--limit 4000] [--allow-fact frameCheckAllowSec]
 *                         [--video proof/proof.mp4] [--report proof/render-report.json]
 *
 * A state you never want in a frame (an expanded error list, a modal, a toast) usually has a colour of its own. Every
 * demo segment of the composed video is decoded at 5 frames a second at 480x270, and each frame's pixels of that
 * colour are counted. A frame over `limit` fails. A pixel counts when every channel, and every difference between two
 * channels, is within `tolerance` of the colour's: the same tint, so a grey of similar brightness does not count.
 *
 * A scenario that shows the state on purpose records where, in seconds of its own segment:
 *   rec.fact('frameCheckAllowSec', [[start, end]]);
 * Those windows are widened by 0.3 s before and 0.8 s after, for the time the app takes to draw and remove the
 * state; their maximum is printed, not limited.
 *
 * Calibrate `limit` on a recording that shows the state and one that does not: SERIES=1 prints each second's maximum.
 * Example: a designer extension's problems box (#2a2614 on VS Code's #1f1f1f editor) measured at most 1,833 and
 * 3,148 pixels collapsed in two videos, and at least 6,470 expanded, so 4,000 separates them. Matching each channel
 * alone (without the tint) counted the grey editor too: up to 19,972 pixels with the box collapsed.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import * as path from 'node:path';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1] : fallback;
};
const hex = arg('color');
if (!/^#?[0-9a-f]{6}$/i.test(hex ?? '')) {
  console.error('usage: node check-frames.mjs --color rrggbb [--tolerance 12] [--limit 4000] [--allow-fact name] [--video file] [--report file]');
  process.exit(2);
}
const [R, G, B] = [0, 2, 4].map((i) => parseInt(hex.replace('#', '').slice(i, i + 2), 16));
const tolerance = Number(arg('tolerance', 12));
const limit = Number(arg('limit', 4000));
const allowFact = arg('allow-fact', 'frameCheckAllowSec');
const project = process.cwd();
const video = path.resolve(project, arg('video', path.join('proof', 'proof.mp4')));
const report = JSON.parse(readFileSync(path.resolve(project, arg('report', path.join('proof', 'render-report.json'))), 'utf8'));
const W = 480; const H = 270; const FPS = 5;

const near = (a, b) => Math.abs(a - b) <= tolerance;
const matches = (r, g, b) => near(r, R) && near(g, G) && near(b, B) && near(r - g, R - G) && near(g - b, G - B) && near(r - b, R - B);
// A fact may hold one window [start, end] or several [[start, end], ...].
const windowsOf = (value) => (!Array.isArray(value) ? [] : Array.isArray(value[0]) ? value : [value])
  .filter((w) => Array.isArray(w) && w.length === 2 && w.every(Number.isFinite));
// Deckpilot resolves a demo's package from the storyboard's folder (the render report keeps the storyboard's value).
const packageDir = (id) => path.resolve(project, report.capture?.find((c) => c.id === id)?.package ?? path.join('segments', id));

let failures = 0;
const demos = report.segments.filter((s) => s.kind.includes('demo'));
if (!demos.length) console.log('no demo segment in the report');
for (const demo of demos) {
  const startSec = demo.startMs / 1000; const durSec = demo.durationMs / 1000;
  const segmentReport = path.join(packageDir(demo.id), 'report.json');
  const declared = existsSync(segmentReport) ? windowsOf(JSON.parse(readFileSync(segmentReport, 'utf8')).facts?.[allowFact]) : [];
  const allowed = declared.map(([a, b]) => [startSec + a - 0.3, startSec + b + 0.8]);
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-ss', startSec.toFixed(3), '-t', durSec.toFixed(3), '-i', video,
    '-vf', `fps=${FPS},scale=${W}:${H},format=rgb24`, '-f', 'rawvideo', '-'], { maxBuffer: 1024 * 1024 * 1024 });
  const frameBytes = W * H * 3;
  const rows = [];
  for (let i = 0; (i + 1) * frameBytes <= raw.length; i++) {
    let count = 0;
    for (let p = i * frameBytes; p < (i + 1) * frameBytes; p += 3) if (matches(raw[p], raw[p + 1], raw[p + 2])) count++;
    const atSec = +(startSec + i / FPS).toFixed(2);
    rows.push({ atSec, count, onPurpose: allowed.some(([a, b]) => atSec >= a && atSec <= b) });
  }
  const checked = rows.filter((r) => !r.onPurpose);
  const over = checked.filter((r) => r.count > limit);
  const worst = [...checked].sort((a, b) => b.count - a.count).slice(0, 5);
  if (process.env.SERIES === '1') {
    for (let s = 0; s < rows.length; s += FPS) {
      const second = rows.slice(s, s + FPS);
      console.log(`${second[0].atSec.toFixed(1).padStart(7)} s  max ${String(Math.max(...second.map((r) => r.count))).padStart(6)}${second.some((r) => r.onPurpose) ? '  (on purpose)' : ''}`);
    }
  }
  console.log(`${demo.id} ${startSec.toFixed(2)}-${(startSec + durSec).toFixed(2)} s, ${rows.length} frames at ${FPS} fps, #${hex.replace('#', '')} ±${tolerance}, limit ${limit} px`);
  console.log(`  max ${worst[0]?.count ?? 0} px; worst frames: ${worst.map((r) => `${r.atSec}s=${r.count}`).join(', ')}`);
  for (const [a, b] of allowed) {
    const inside = rows.filter((r) => r.atSec >= a && r.atSec <= b);
    console.log(`  shown on purpose ${a.toFixed(2)}-${b.toFixed(2)} s: ${inside.length} frames, max ${Math.max(0, ...inside.map((r) => r.count))} px (not limited)`);
  }
  console.log(over.length === 0 ? '  PASS' : `  FAIL: ${over.length} frame(s) over the limit, first at ${over[0].atSec} s, last at ${over.at(-1).atSec} s`);
  if (over.length) failures++;
}
console.log(failures === 0 ? 'RESULT: PASS' : `RESULT: FAIL (${failures} demo segment(s))`);
process.exit(failures === 0 ? 0 : 1);
