/**
 * fixtures.mjs — deterministic workspace setup for the srt-dubber scenarios.
 *
 * Creates the demo inputs (subtitled video + SRT + optional stand-in takes)
 * with ffmpeg — test INPUTS only. Every application RESPONSE captured in the
 * video is produced by the real srt-dubber binary; nothing is mocked.
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const ex = promisify(execFile);

export const SRT = `1
00:00:00,500 --> 00:00:02,400
Welcome to the srt-dubber demo.

2
00:00:02,800 --> 00:00:05,200
Each subtitle slot gets its own voice take.

3
00:00:05,600 --> 00:00:07,800
Finally the takes are mixed into the video.
`;

/** The "user edit": cue 2 reworded, every timestamp shifted +100ms. */
export const EDITED_SRT = `1
00:00:00,600 --> 00:00:02,500
Welcome to the srt-dubber demo.

2
00:00:02,900 --> 00:00:05,300
Every subtitle slot gets its own voice take.

3
00:00:05,700 --> 00:00:07,900
Finally the takes are mixed into the video.
`;

/** Create/refresh the demo workspace: source video + SRT + edited SRT. */
export async function ensureWorkspace(workDir, { keepTakes = false } = {}) {
  if (keepTakes) {
    // Deterministic initial conditions EXCEPT takes/ (recorded by scenario 01):
    // stale project/processed/output state from earlier runs must not leak in.
    for (const f of ['demo.srt', 'edited.srt', 'demo-project.json']) {
      await fs.rm(path.join(workDir, f), { force: true });
    }
    for (const d of ['processed', 'output']) {
      await fs.rm(path.join(workDir, d), { recursive: true, force: true });
    }
    await fs.rm(path.join(workDir, 'demo.mp4'), { force: true });
  } else {
    await fs.rm(workDir, { recursive: true, force: true });
  }
  await fs.mkdir(path.join(workDir, 'takes'), { recursive: true });
  await ex('ffmpeg', ['-hide_banner', '-y',
    '-f', 'lavfi', '-i', 'testsrc2=duration=8:size=1280x720:rate=30',
    '-f', 'lavfi', '-i', 'sine=frequency=330:duration=8',
    '-c:v', 'libx264', '-preset', 'veryfast', '-c:a', 'aac',
    path.join(workDir, 'demo.mp4')]);
  await fs.writeFile(path.join(workDir, 'demo.srt'), SRT, 'utf8');
  await fs.writeFile(path.join(workDir, 'edited.srt'), EDITED_SRT, 'utf8');
}

/**
 * Ensure takes/ has AUDIBLE takes for the pipeline stages.
 *
 * Provenance is measured, not assumed: takes recorded by the TUI are checked
 * with ffmpeg volumedetect — if the environment had no audible input (e.g. a
 * quiet room during an unattended run), the silence-trim in --prepare would
 * empty them. In that case stand-in takes are synthesized with ffmpeg (test
 * INPUTS, exactly like the synthesized demo.mp4 demo.srt and like DeckPilot's
 * own e2e fixtures — application behavior stays 100% real) and the source is
 * recorded in evidence as takeSource.
 */
export async function ensureTakes(workDir) {
  const takesDir = path.join(workDir, 'takes');
  await fs.mkdir(takesDir, { recursive: true });
  const marker = path.join(takesDir, '.stand-in');
  const existing = (await fs.readdir(takesDir).catch(() => [])).filter((f) => f.endsWith('.wav'));

  // Provenance is tracked by marker, not re-inferred: stand-in takes are
  // legitimate audio and would measure "audible" on later scenarios.
  if (await fs.stat(marker).then(() => true).catch(() => false)) {
    return { source: 'stand-in (synthesized test input: environment had no audible voice)', marker: 'takes/.stand-in' };
  }

  async function loudness(file) {
    const p = path.join(takesDir, file);
    const st = await fs.stat(p).catch(() => null);
    if (!st || st.size < 1000) return null;
    try {
      const { stderr } = await ex('ffmpeg', ['-hide_banner', '-i', p, '-af', 'volumedetect', '-f', 'null', '-'],
        { maxBuffer: 1 << 24 }).catch((e) => ({ stderr: e.stderr ?? '' }));
      const m = String(stderr).match(/max_volume:\s*(-?[\d.]+)\s*dB/);
      return m ? Number(m[1]) : null;
    } catch { return null; }
  }

  const measured = [];
  let audible = 0;
  for (const f of ['1.wav', '2.wav', '3.wav']) {
    const db = existing.includes(f) ? await loudness(f) : null;
    measured.push({ file: f, maxVolumeDb: db });
    if (db !== null && db > -30) audible++;
  }

  if (audible >= 3) return { source: 'tui-recording', maxVolumesDb: measured };

  for (let i = 1; i <= 3; i++) {
    await ex('ffmpeg', ['-hide_banner', '-y', '-f', 'lavfi', '-i', `sine=frequency=${220 * i}:duration=1.2`,
      '-ar', '48000', '-ac', '1', '-c:a', 'pcm_s16le', path.join(takesDir, `${i}.wav`)]);
  }
  await fs.writeFile(marker, 'synthesized by proof/scenarios/lib/fixtures.mjs (no audible mic input)\n', 'utf8');
  return {
    source: 'stand-in (synthesized test input: environment had no audible voice)',
    measuredFromRecording: measured,
    marker: 'takes/.stand-in',
  };
}
