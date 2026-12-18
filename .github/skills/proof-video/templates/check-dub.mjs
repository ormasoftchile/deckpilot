/**
 * check-dub.mjs — proves a composed video survives dubbing: srt-dubber may freeze frames to fit long takes, but it
 * must never lose one.
 *
 * TEMPLATE: copy into <target-repo>/proof/ and run it from there, after composing. Needs srt-dubber: SRT_DUBBER_PATH,
 * or srt-dubber on PATH. Without it, the check prints SKIP and exits 0; a SRT_DUBBER_PATH that does not exist fails.
 *
 *   node check-dub.mjs [--wps 2.0] [--work proof/dub-check] [--video proof/proof.mp4] [--srt proof/proof.srt]
 *                      [--report proof/render-report.json]
 *
 * 1. Every frame has the same frame parameters (size, pixel format, colour properties, chroma location). Mixed
 *    parameters make filters reinitialize mid-stream, and later tools drop frames.
 * 2. Cutting at a segment boundary keeps the expected number of frames.
 * 3. Tone takes at `wps` words a second (slower than the captions are paced, so some takes overflow) are assembled by
 *    srt-dubber: the result must hold every source frame plus the held frames, and end where the holds say.
 *
 * Writes <work>/dub-check.json and exits 1 if a check fails.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1] : fallback;
};
const project = process.cwd();
const video = path.resolve(project, arg('video', path.join('proof', 'proof.mp4')));
const srt = path.resolve(project, arg('srt', path.join('proof', 'proof.srt')));
const report = JSON.parse(fs.readFileSync(path.resolve(project, arg('report', path.join('proof', 'render-report.json'))), 'utf8'));
const workDir = path.resolve(project, arg('work', path.join(path.dirname(video), 'dub-check')));
const wps = Number(arg('wps', 2.0));

/** An executable on PATH (with PATHEXT on Windows), found without running anything. */
function onPath(name) {
  const extensions = process.platform === 'win32' ? (process.env.PATHEXT ?? '.EXE;.CMD;.BAT').split(';').filter(Boolean) : [''];
  for (const dir of (process.env.PATH ?? '').split(path.delimiter).filter(Boolean)) {
    for (const extension of extensions) {
      const file = path.join(dir, name + extension);
      if (fs.existsSync(file)) return file;
    }
  }
  return null;
}
if (process.env.SRT_DUBBER_PATH && !fs.existsSync(process.env.SRT_DUBBER_PATH)) {
  console.log(`FAIL check-dub: SRT_DUBBER_PATH is ${process.env.SRT_DUBBER_PATH}, which does not exist`);
  process.exit(1);
}
const dubber = process.env.SRT_DUBBER_PATH || onPath('srt-dubber');
if (!dubber) {
  console.log('SKIP check-dub: srt-dubber not found (set SRT_DUBBER_PATH or put srt-dubber on PATH)');
  process.exit(0);
}

fs.rmSync(workDir, { recursive: true, force: true });
fs.mkdirSync(path.join(workDir, 'takes'), { recursive: true });
const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...opts });
const packets = (file) => run('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'packet=pts_time',
  '-of', 'csv=p=0', file]).trim().split(/\r?\n/).map(Number).filter(Number.isFinite).sort((a, b) => a - b);
const results = [];
const check = (name, pass, detail) => { results.push({ name, pass, ...detail }); console.log(`${pass ? 'PASS' : 'FAIL'} ${name} ${JSON.stringify(detail)}`); };

// 1. Uniform frame parameters.
const params = run('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries',
  'frame=width,height,pix_fmt,sample_aspect_ratio,color_range,color_space,color_transfer,color_primaries,chroma_location',
  '-of', 'csv=p=0', video]).trim().split(/\r?\n/);
const profiles = {};
for (const line of params) profiles[line] = (profiles[line] ?? 0) + 1;
check('uniform frame parameters', Object.keys(profiles).length === 1, { frames: params.length, profiles });

// 2. A cut at a segment boundary (the third segment's start, or the second's in a two-segment video).
const source = packets(video);
const boundary = report.segments[Math.min(2, report.segments.length - 1)];
if (report.segments.length > 1) {
  const cutStart = (boundary.startMs + 500) / 1000;
  const expectedCut = source.filter((t) => t >= cutStart - 1e-6).length;
  const cutFile = path.join(workDir, 'cut.mp4');
  run('ffmpeg', ['-v', 'error', '-y', '-i', video, '-filter_complex', `[0:v]trim=start=${cutStart},setpts=PTS-STARTPTS[v]`,
    '-map', '[v]', '-an', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '28', cutFile]);
  const cut = packets(cutFile);
  check(`cut inside ${boundary.id}`, Math.abs(cut.length - expectedCut) <= 1,
    { cutStartSec: cutStart, expectedFrames: expectedCut, actualFrames: cut.length });
}

// 3. Dub with tone takes at `wps`.
const cues = fs.readFileSync(srt, 'utf8').replace(/\r/g, '').trim().split(/\n\n+/).map((block) => block.split('\n').slice(2).join(' '));
cues.forEach((text, index) => {
  const words = text.split(/\s+/).filter(Boolean).length;
  run('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `sine=frequency=${440 + (index % 8) * 55}:sample_rate=44100:duration=${(words / wps).toFixed(3)}`,
    '-ac', '1', '-c:a', 'pcm_s16le', path.join(workDir, 'takes', `${index + 1}.wav`)]);
});
fs.copyFileSync(srt, path.join(workDir, 'narration.srt'));
fs.copyFileSync(video, path.join(workDir, 'video.mp4'));
run(dubber, ['--assemble-with-takes', 'narration.srt', 'video.mp4', 'takes'], { cwd: workDir });
const projectFile = [path.join(workDir, 'narration-project.json'), path.join(workDir, 'output', 'narration-project.json')]
  .find((file) => fs.existsSync(file));
const entries = JSON.parse(fs.readFileSync(projectFile, 'utf8'));
const holds = entries.filter((e) => e.processed_duration_ms > e.slot_duration_ms)
  .map((e) => ({ atMs: e.end_ms, ms: e.processed_duration_ms - e.slot_duration_ms }));
const heldSec = holds.reduce((sum, h) => sum + h.ms, 0) / 1000;
const fps = (() => { const [n, d] = run('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=r_frame_rate', '-of', 'csv=p=0', video]).trim().split('/').map(Number); return n / (d || 1); })();
const dubbed = packets(path.join(workDir, 'output', 'narration-dubbed.mp4'));
const expectedFrames = source.length + heldSec * fps;
const expectedEnd = source.at(-1) + 1 / fps + heldSec;
const actualEnd = dubbed.at(-1) + 1 / fps;
check('dub keeps every frame', Math.abs(dubbed.length - expectedFrames) <= 2 && Math.abs(actualEnd - expectedEnd) <= 0.1, {
  wps, holds: holds.length, heldSec, sourceFrames: source.length, expectedFrames: +expectedFrames.toFixed(1),
  actualFrames: dubbed.length, expectedEndSec: +expectedEnd.toFixed(3), actualEndSec: +actualEnd.toFixed(3),
});
fs.writeFileSync(path.join(workDir, 'dub-check.json'), JSON.stringify(results, null, 2));
console.log(results.every((r) => r.pass) ? 'RESULT: PASS' : 'RESULT: FAIL');
process.exit(results.every((r) => r.pass) ? 0 : 1);
