/**
 * contact-sheets.mjs — the frames to look at before calling a video done: one per caption, at its midpoint, with the
 * caption stamped on, four to a sheet. Add frames at action beats with --at: a menu or popup can close before its
 * caption's midpoint, so the midpoint alone can miss what the caption talks about.
 *
 * TEMPLATE: copy into <target-repo>/proof/ and run it from there, after composing.
 *
 *   node contact-sheets.mjs [--video proof/proof.mp4] [--srt proof/proof.srt] [--out proof/frames] [--at 12.5,30.1]
 *
 * The stamped text needs a font file: CONTACT_SHEET_FONT, else Segoe UI (Windows), Arial (macOS) or DejaVu Sans
 * (Linux). Without one, the frames are written without text.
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
const outDir = path.resolve(project, arg('out', path.join(path.dirname(video), 'frames')));
const beats = arg('at', '').split(',').filter((t) => t.trim() !== '').map(Number).filter((t) => Number.isFinite(t) && t >= 0);

const font = [process.env.CONTACT_SHEET_FONT, 'C:/Windows/Fonts/segoeui.ttf', '/System/Library/Fonts/Supplemental/Arial.ttf',
  '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', '/usr/share/fonts/TTF/DejaVuSans.ttf'].find((file) => file && fs.existsSync(file));
if (!font) console.log('no font file found (set CONTACT_SHEET_FONT): frames are written without text');
const fontArg = font ? font.replace(/\\/g, '/').replace(/:/g, '\\:') : '';
const esc = (s) => s.replace(/\\/g, '\\\\\\\\').replace(/:/g, '\\:').replace(/'/g, '\u2019').replace(/%/g, '\\%');

fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });
const ms = (h, m, s, f) => ((+h * 60 + +m) * 60 + +s) * 1000 + +f;
const cues = fs.readFileSync(srt, 'utf8').replace(/\r/g, '').trim().split(/\n\s*\n/).map((block) => {
  const lines = block.split('\n');
  const t = /(\d+):(\d+):(\d+),(\d+)\s*-->\s*(\d+):(\d+):(\d+),(\d+)/.exec(lines[1]);
  return { start: ms(t[1], t[2], t[3], t[4]), end: ms(t[5], t[6], t[7], t[8]), text: lines.slice(2).join(' ') };
});
const frames = [
  ...cues.map((cue, i) => ({ at: (cue.start + (cue.end - cue.start) / 2) / 1000, label: `#${i + 1}`, text: cue.text })),
  ...beats.map((at) => ({ at, label: 'beat', text: (cues.find((c) => at * 1000 >= c.start && at * 1000 <= c.end) ?? { text: '' }).text })),
].sort((a, b) => a.at - b.at);
frames.forEach((frame, i) => {
  const lines = [];
  let line = '';
  for (const w of `${frame.label} @${frame.at.toFixed(1)}s  ${frame.text}`.split(' ')) {
    if ((line + ' ' + w).length > 58) { lines.push(line); line = w; } else line = line ? `${line} ${w}` : w;
  }
  lines.push(line);
  const draw = font ? ',' + lines.map((l, k) => `drawtext=fontfile='${fontArg}':text='${esc(l)}':x=12:y=${430 + k * 34 - (lines.length - 1) * 34}:fontsize=26:fontcolor=yellow:box=1:boxcolor=black@0.75:boxborderw=6`).join(',') : '';
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-ss', frame.at.toFixed(3), '-i', video, '-frames:v', '1', '-vf', `scale=960:540${draw}`,
    path.join(outDir, `f${String(i + 1).padStart(2, '0')}.png`)]);
});
const files = fs.readdirSync(outDir).filter((f) => /^f\d+\.png$/.test(f)).sort();
for (let s = 0; s * 4 < files.length; s++) {
  const group = files.slice(s * 4, s * 4 + 4);
  const pads = Array.from({ length: 4 - group.length }, (_, k) => `color=c=black:s=960x540[p${k}]`).join(';');
  const labels = [...group.map((_, k) => `[${k}:v]`), ...Array.from({ length: 4 - group.length }, (_, k) => `[p${k}]`)].join('');
  const filter = `${pads ? pads + ';' : ''}${labels}xstack=inputs=4:layout=0_0|w0_0|0_h0|w0_h0[out]`;
  execFileSync('ffmpeg', ['-v', 'error', '-y', ...group.flatMap((f) => ['-i', path.join(outDir, f)]), '-filter_complex', filter,
    '-map', '[out]', '-frames:v', '1', path.join(outDir, `sheet-${s + 1}.png`)]);
}
console.log(`${frames.length} frames (${cues.length} captions, ${beats.length} beats), ${Math.ceil(files.length / 4)} sheets in ${outDir}`);
