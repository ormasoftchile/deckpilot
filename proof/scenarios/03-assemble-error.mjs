/**
 * Scenario 03 — srt-dubber CLI: assemble the dubbed video, then the failure
 * path when a take is missing.
 *
 * Acceptance criteria verified:
 *  AC5  `--assemble-with-takes` mixes the takes and the source video into
 *       output/<stem>-dubbed.mp4 with a real video stream (h264) and the
 *       dubbed audio track (aac), preserving the source duration.
 *  AC6  Edge case: with a take missing, assembly fails loudly — explicit
 *       error naming the missing subtitle index and a non-zero exit code.
 */
import path from 'node:path';
import { promises as fs } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ScenarioRunner } from './lib/harness.mjs';
import { ensureWorkspace, ensureTakes } from './lib/fixtures.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(here, '..');

export const SRT_DUBBER = process.env.SRT_DUBBER_EXE
  ?? 'P:\\Projects\\srt-dubber\\build\\Release\\srt-dubber.exe';
const SRT_DUBBER_DIR = path.dirname(SRT_DUBBER);

export async function run({ id = '03-assemble-error' } = {}) {
  const rec = new ScenarioRunner({ id, rootDir });
  const work = path.join(rootDir, 'scenarios', 'workspace');
  await ensureWorkspace(work, { keepTakes: true });
  const takeSource = await ensureTakes(work);
  rec.fact('takeSource', takeSource);
  const takesAreStandsIn = String(takeSource.source).startsWith('stand-in');

  const page = await rec.launchTerm({
    cmd: process.env.ComSpec ?? 'cmd.exe',
    args: [],
    cwd: work,
    env: { PATH: `${SRT_DUBBER_DIR};${process.env.PATH}`, SRT_COUNTDOWN_MS: '0' },
    fontSize: 22,
  });
  await rec.pause(1000);

  rec.cap(takesAreStandsIn
    ? 'Assemble mixes the takes into the source video (stand-in takes).'
    : 'Assemble mixes the takes into the source video.');
  await rec.type('srt-dubber --assemble-with-takes demo.srt demo.mp4 takes', 45);
  await rec.key('Enter');
  await rec.expectTerm('AC5 assembly reports the dubbed video', /Built: output\\demo-dubbed\.mp4/);
  await rec.highlightTerm(/demo-dubbed\.mp4/, { hold: 2400, label: 'dubbed output' });
  await rec.pause(1100);

  // Independent verification of the produced artifact (ffprobe, not the UI).
  const probe = await rec.execFile('ffprobe', ['-v', 'error', '-show_entries',
    'stream=codec_type,codec_name:format=duration', '-of', 'json',
    path.join(work, 'output', 'demo-dubbed.mp4')]);
  let info = {};
  try { info = JSON.parse(probe.stdout); } catch {}
  const streams = (info.streams ?? []).map((s) => `${s.codec_type}:${s.codec_name}`).sort();
  rec.check('AC5 dubbed mp4 has video+audio streams', ['audio:aac', 'video:h264'], streams);
  rec.checkTrue('AC5 duration preserved (8s source)', Math.abs(Number(info.format?.duration ?? 0) - 8) < 0.2,
    `${info.format?.duration}s`);
  const voiceover = await fs.stat(path.join(work, 'output', 'voiceover.wav')).catch(() => null);
  rec.check('AC5 voiceover.wav written', true, !!voiceover && voiceover.size > 1000);
  rec.fact('dubbedVideo', { streams, durationSec: Number(info.format?.duration ?? 0), voiceoverBytes: voiceover?.size ?? 0 });
  rec.cap('The dubbed MP4 keeps the video and carries the new audio.');
  await rec.pause(2400);

  // --- Edge case: a take is missing ---
  rec.cap('Edge case: delete one take and assemble again.');
  await rec.type('del takes\\2.wav');
  await rec.key('Enter');
  await rec.pause(800);
  rec.check('AC6 take 2 removed', false, await fs.stat(path.join(work, 'takes', '2.wav')).then(() => true).catch(() => false));
  await rec.pause(1100);

  rec.cap('Missing take must fail loudly, not silently.');
  await rec.type('srt-dubber --assemble-with-takes demo.srt demo.mp4 takes', 45);
  await rec.key('Enter');
  await rec.expectTerm('AC6 error names the missing subtitle', /take not found for subtitle 2/);
  await rec.highlightTerm(/take not found for subtitle \d+/, { hold: 2600, label: 'loud failure' });
  await rec.pause(1000);
  await rec.type('echo exit=%ERRORLEVEL%');
  await rec.key('Enter');
  await rec.expectTerm('AC6 non-zero exit code', /exit=1/);
  rec.cap('Explicit error and exit code 1 — the failure is unmissable.');
  await rec.pause(2400);

  return rec.finish({ note: 'srt-dubber CLI: assembly artifact + missing-take failure path' });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const report = await run();
  console.log(JSON.stringify(report, null, 2));
}
