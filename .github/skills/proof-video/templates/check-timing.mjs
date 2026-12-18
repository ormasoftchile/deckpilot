/**
 * check-timing.mjs — checks the composed video's timing by arithmetic, independently of Deckpilot's own validation.
 *
 * TEMPLATE: copy into <target-repo>/proof/ and run it from there, after composing.
 *
 *   node check-timing.mjs [--video proof/proof.mp4] [--srt proof/proof.srt] [--report proof/render-report.json]
 *                         [--storyboard storyboard.yaml]
 *
 * 1. Segment starts: each segment starts where the earlier ones end. The durations are measured from the normalized
 *    segment files Deckpilot joined (<output>/segments), and the final MP4 must be as long as their sum. A demo
 *    recording may differ from its normalized segment by at most one source frame plus one output frame.
 * 2. Caption starts: each demo caption in the composed SRT starts at its segment's start plus its start in that
 *    segment's own SRT (within 0.2 s). Each slide caption lies inside its slide segment.
 * 3. Caption lengths: each caption lasts at least words ÷ rate ÷ 1.08. srt-dubber starts each take at its caption's
 *    start and speeds it up by at most 8%; a longer take freezes the picture.
 *
 * Prints one row per caption and exits 1 if any check fails.
 */
import { promises as fs, existsSync } from 'node:fs';
import * as path from 'node:path';
import { execFileSync } from 'node:child_process';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1] : fallback;
};
const project = process.cwd();
const videoFile = path.resolve(project, arg('video', path.join('proof', 'proof.mp4')));
const srtFile = path.resolve(project, arg('srt', path.join('proof', 'proof.srt')));
const reportFile = path.resolve(project, arg('report', path.join('proof', 'render-report.json')));
const outDir = path.dirname(reportFile);
const START_TOLERANCE_MS = 200;
const DURATION_TOLERANCE_MS = 50;
const TOTAL_TOLERANCE_MS = 100;
const MAX_SPEEDUP = 1.08;

const storyboardFile = path.resolve(project, arg('storyboard', 'storyboard.yaml'));
const storyboard = await fs.readFile(storyboardFile, 'utf8');
const rate = Number((/^\s*narration_words_per_second:\s*([\d.]+)\s*$/m.exec(storyboard) ?? [])[1] ?? 2.3);
const report = JSON.parse(await fs.readFile(reportFile, 'utf8'));
// Deckpilot resolves a demo's package from the storyboard's folder (the render report keeps the storyboard's value).
const packageDir = (id) => path.resolve(path.dirname(storyboardFile), report.capture?.find((c) => c.id === id)?.package ?? path.join('segments', id));

const words = (text) => text.replace(/<!--[\s\S]*?-->/g, '').split(/\s+/).filter((token) => /[A-Za-z0-9]/.test(token)).length;
const ms = (h, m, s, f) => ((Number(h) * 60 + Number(m)) * 60 + Number(s)) * 1000 + Number(f);
async function readSrt(file) {
  const blocks = (await fs.readFile(file, 'utf8')).replace(/\r/g, '').split(/\n\s*\n/).map((b) => b.trim()).filter(Boolean);
  return blocks.map((block) => {
    const lines = block.split('\n');
    const t = /(\d+):(\d+):(\d+),(\d+)\s*-->\s*(\d+):(\d+):(\d+),(\d+)/.exec(lines[1]);
    if (!t) throw new Error(`bad SRT block in ${file}: ${lines[1]}`);
    return { startMs: ms(t[1], t[2], t[3], t[4]), endMs: ms(t[5], t[6], t[7], t[8]), text: lines.slice(2).join(' ') };
  });
}
const probeMs = (file) => Math.round(Number(execFileSync('ffprobe',
  ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { encoding: 'utf8' }).trim()) * 1000);
const frameRate = (file) => {
  const [num, den] = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=r_frame_rate',
    '-of', 'csv=p=0', file], { encoding: 'utf8' }).trim().split('/').map(Number);
  return num / (den || 1);
};
const s = (value) => (value / 1000).toFixed(3);

let failures = 0;
const fail = (message) => { failures++; console.log(`FAIL ${message}`); };

// 1. Segment starts are the sum of the measured durations before them. A demo package is resampled from its
// recording rate to 30 fps, which can drop up to one source frame plus one output frame at its end.
console.log('Segments (start = sum of earlier measured durations of the joined, normalized files):');
let sum = 0;
for (const segment of report.segments) {
  const joined = path.join(outDir, 'segments', `${segment.id}.mp4`);
  const measured = probeMs(joined);
  const durationOk = Math.abs(measured - segment.durationMs) <= DURATION_TOLERANCE_MS;
  const startOk = Math.abs(segment.startMs - sum) <= DURATION_TOLERANCE_MS;
  let resample = '';
  if (segment.kind.includes('demo')) {
    const source = ['webm', 'mp4', 'mkv'].map((ext) => path.join(packageDir(segment.id), `${segment.id}.${ext}`)).find(existsSync);
    if (!source) fail(`${segment.id}: no recording in ${packageDir(segment.id)}`);
    else {
      const sourceMs = probeMs(source);
      const boundMs = Math.ceil(1000 / frameRate(source) + 1000 / frameRate(joined));
      const resampleOk = Math.abs(sourceMs - measured) <= boundMs;
      resample = ` | recording ${s(sourceMs)} -> ${s(measured)} (bound ${boundMs} ms) ${resampleOk ? 'PASS' : 'FAIL'}`;
      if (!resampleOk) fail(`${segment.id}: the recording is ${s(sourceMs)} s but its normalized segment is ${s(measured)} s, more than ${boundMs} ms apart`);
    }
  }
  console.log(`  ${segment.id.padEnd(22)} start ${s(segment.startMs)} (sum ${s(sum)}) ${startOk ? 'PASS' : 'FAIL'} | ` +
    `duration ${s(segment.durationMs)} (file ${s(measured)}) ${durationOk ? 'PASS' : 'FAIL'}${resample}`);
  if (!startOk) fail(`${segment.id} starts at ${s(segment.startMs)} s, but the earlier segments add up to ${s(sum)} s`);
  if (!durationOk) fail(`${segment.id} is ${s(segment.durationMs)} s in the timeline, but its file measures ${s(measured)} s`);
  sum += measured;
}
const total = probeMs(videoFile);
const totalOk = Math.abs(total - sum) <= TOTAL_TOLERANCE_MS;
console.log(`  ${path.basename(videoFile)} ${s(total)} s, segments add up to ${s(sum)} s ${totalOk ? 'PASS' : 'FAIL'}`);
if (!totalOk) fail(`${path.basename(videoFile)} is ${s(total)} s, the segments add up to ${s(sum)} s`);

// 2 and 3. Every caption: where it starts, and whether it is long enough to be spoken.
const cues = await readSrt(srtFile);
console.log(`\nCaptions at ${rate} words/s (minimum length = words ÷ ${rate} ÷ ${MAX_SPEEDUP}):`);
console.log('   #  segment                start     end   length  words  spoken  minimum  expected start  result');
let index = 0;
for (const segment of report.segments) {
  const endMs = segment.startMs + segment.durationMs;
  const own = cues.filter((cue) => cue.startMs >= segment.startMs - START_TOLERANCE_MS && cue.startMs < endMs);
  let expected = null;
  if (segment.kind.includes('demo')) {
    expected = (await readSrt(path.join(packageDir(segment.id), `${segment.id}.srt`)))
      .map((cue) => ({ ...cue, startMs: cue.startMs + segment.startMs, endMs: cue.endMs + segment.startMs }));
    if (expected.length !== own.length) fail(`${segment.id}: ${own.length} captions in the composed SRT, ${expected.length} in its own SRT`);
  } else if (own.length === 0) {
    fail(`${segment.id}: no caption on this slide segment`);
  }
  own.forEach((cue, i) => {
    index++;
    const n = words(cue.text);
    const spoken = n / rate * 1000;
    const minimum = spoken / MAX_SPEEDUP;
    const length = cue.endMs - cue.startMs;
    const lengthOk = length >= minimum;
    const want = expected?.[i];
    const startOk = want ? Math.abs(cue.startMs - want.startMs) <= START_TOLERANCE_MS && want.text === cue.text
      : cue.startMs >= segment.startMs && cue.endMs <= endMs + 250;
    const ok = lengthOk && startOk;
    if (!lengthOk) fail(`caption ${index} lasts ${s(length)} s; it needs ${s(minimum)} s to be spoken: "${cue.text}"`);
    if (!startOk) fail(want ? `caption ${index} starts at ${s(cue.startMs)} s; its segment puts it at ${s(want.startMs)} s`
      : `caption ${index} is not inside its slide segment ${segment.id}`);
    console.log(`  ${String(index).padStart(2)}  ${segment.id.padEnd(21)} ${s(cue.startMs).padStart(7)} ${s(cue.endMs).padStart(7)} ` +
      `${s(length).padStart(7)} ${String(n).padStart(6)} ${s(spoken).padStart(7)} ${s(minimum).padStart(8)} ` +
      `${(want ? s(want.startMs) : 'in segment').padStart(15)}  ${ok ? 'PASS' : 'FAIL'}`);
  });
}
if (index !== cues.length) fail(`${cues.length - index} caption(s) in the composed SRT fall outside every segment`);
for (let i = 1; i < cues.length; i++) {
  if (cues[i].startMs < cues[i - 1].endMs) fail(`captions ${i} and ${i + 1} overlap`);
}

console.log(failures === 0 ? `\nRESULT: PASS (${cues.length} captions, ${report.segments.length} segments)` : `\nRESULT: FAIL (${failures})`);
process.exit(failures === 0 ? 0 : 1);
