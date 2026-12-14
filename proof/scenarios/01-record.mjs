/**
 * Scenario 01 — srt-dubber TUI: session screen and the record flow.
 *
 * The application under test is the REAL srt-dubber binary (C++ FTXUI TUI,
 * no web UI). It runs under a ConPTY and its genuine ANSI output is rendered
 * by xterm.js; Playwright drives the page with real keystrokes and records it
 * (see scenarios/lib/term.mjs for why this bridge exists).
 *
 * Acceptance criteria verified:
 *  AC1  The session screen parses the SRT into one slot per subtitle entry and
 *       shows take counters (3 entries, recorded: 0).
 *  AC2  The record flow (r record / s stop / n next) writes a real take per
 *       slot to takes/N.wav (48 kHz mono, non-empty audio) and the session
 *       counter advances to "recorded: 3".
 */
import path from 'node:path';
import { promises as fs } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ScenarioRunner } from './lib/harness.mjs';
import { ensureWorkspace } from './lib/fixtures.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(here, '..');

// The binary built from the verified commit (P:\Projects\srt-dubber @ 42c0b33).
export const SRT_DUBBER = process.env.SRT_DUBBER_EXE
  ?? 'P:\\Projects\\srt-dubber\\build\\Release\\srt-dubber.exe';

export async function run({ id = '01-record' } = {}) {
  const rec = new ScenarioRunner({ id, rootDir });
  const work = path.join(rootDir, 'scenarios', 'workspace');
  await ensureWorkspace(work); // fresh: empty takes/ - this scenario records them

  // CI device gate (references/ci.md): hosted runners have no microphone.
  // Probe capture devices ONCE and gate the record loop on it — session-screen
  // asserts always run; audio-dependent asserts run only with a device.
  // NOTE: --list-devices prints to STDERR, not stdout (learned the hard way).
  const devProbe = await rec.execFile(SRT_DUBBER, ['--list-devices']);
  const devText = `${devProbe.stdout}\n${devProbe.stderr}`;
  const devCount = /Capture devices \((\d+)\)/.exec(devText)?.[1];
  const hasCaptureDevice = devCount !== undefined && Number(devCount) > 0;
  rec.fact('captureDeviceProbe', {
    available: hasCaptureDevice,
    devices: devCount ?? '(no capture-device line found)',
    output: devText.trim().split('\n').slice(0, 3).join(' | '),
  });

  const page = await rec.launchTerm({
    cmd: SRT_DUBBER,
    // --device 0: the real capture device. --countdown-ms 0: deterministic
    // start (the countdown is a presentation nicety, not the feature).
    args: ['--countdown-ms', '0', '--device', '0', 'demo.srt', 'demo.mp4'],
    cwd: work,
    env: { SRT_COUNTDOWN_MS: '0' },
    fontSize: 22,
  });

  // --- Session screen ---
  await rec.pause(1000);
  await rec.expectTerm('AC1 session screen lists the slots', /3 entries/);
  rec.checkTrue('AC1 counters start empty', /recorded: 0/.test(await rec.termText()));
  rec.cap('The session screen lists every subtitle slot.');
  await rec.pause(2600);
  // Point the viewer at exactly the state the caption names. The highlight box
  // is pointer-events:none, so it cannot affect the TUI or any assertion.
  rec.cap('The recorded: counter starts at zero.');
  await rec.highlightTerm(/recorded:\s*\d+/, { hold: 2400, label: 'take counters' });
  await rec.pause(600);

  // --- Recording screen ---
  rec.cap('Press r to open the recording screen.');
  await rec.key('r');
  await rec.pause(800);
  await rec.expectTerm('AC2 recording screen shows caption 1/3', /Caption 1\/3/);
  await rec.pause(1500);

  rec.cap('One take per slot: record, stop, next.');
  if (hasCaptureDevice) {
    const stepPause = 800;
    for (let i = 0; i < 3; i++) {
      await rec.key('r'); // start recording
      await rec.pause(i === 0 ? 1500 : 1350);
      if (i === 0) {
        rec.checkTrue('AC2 recording indicator appears', /recording/.test(await rec.termText()));
      }
      await rec.key('s'); // stop
      await rec.pause(stepPause);
      await rec.key('n'); // next slot
      await rec.pause(stepPause);
    }
    await rec.pause(500);

    // Back to session screen with updated counters.
    await rec.key('q');
    await rec.pause(1000);
    await rec.expectTerm('AC2 session counter reaches recorded: 3', /recorded: 3/);
    rec.cap('Three real takes recorded in takes/.');
    await rec.pause(2600);
    // Same region, new state — the highlight tracks whatever is on screen.
    rec.cap('The counter now reads recorded: 3.');
    await rec.highlightTerm(/recorded:\s*\d+/, { hold: 2400, label: 'take counters' });
    await rec.pause(600);
    await rec.key('q'); // quit the app
    await rec.pause(800);
  } else {
    // No capture device (CI hosted runner): the record flow cannot run. Record
    // the gate as evidence rather than failing or faking — session-screen
    // asserts above already verified the TUI contract.
    rec.fact('recordFlowSkipped', 'no capture device on this machine (CI); record-flow assertions gated off');
    rec.cap('No capture device here (CI) — record flow gated; see report.');
    await rec.key('q'); // back to session
    await rec.pause(600);
    await rec.key('q'); // quit
    await rec.pause(600);
  }

  // --- Artifact verification (files on disk - independent of the UI) ---
  const takes = [];
  if (hasCaptureDevice) {
    for (let i = 1; i <= 3; i++) {
      const file = path.join(work, 'takes', `${i}.wav`);
      const st = await fs.stat(file).catch(() => null);
      const probe = st ? await rec.execFile('ffprobe', ['-v', 'error', '-show_entries',
        'format=duration:stream=sample_rate,channels', '-of', 'json', file]) : { code: -1, stdout: '' };
      let info = {};
      try { info = JSON.parse(probe.stdout); } catch {}
      // Measured loudness of what the mic actually captured (recorded as a fact -
      // an unattended run may have a quiet room; that is input, not app behavior).
      const vol = st ? await rec.execFile('ffmpeg', ['-hide_banner', '-i', file, '-af', 'volumedetect', '-f', 'null', '-']) : { stderr: '' };
      const dbMatch = String(vol.stderr ?? '').match(/max_volume:\s*(-?[\d.]+)\s*dB/);
      takes.push({
        file: `takes/${i}.wav`,
        size: st?.size ?? 0,
        durationSec: Number(info.format?.duration ?? 0),
        sampleRate: Number(info.streams?.[0]?.sample_rate ?? 0),
        channels: Number(info.streams?.[0]?.channels ?? 0),
        codec: info.streams?.[0]?.codec_name ?? '',
        maxVolumeDb: dbMatch ? Number(dbMatch[1]) : null,
      });
      rec.check(`AC2 take ${i} written with audio data`, true, !!st && st.size > 10000);
      rec.check(`AC2 take ${i} is 48kHz mono`, [48000, 1],
        [takes[i - 1].sampleRate, takes[i - 1].channels]);
      rec.checkTrue(`AC2 take ${i} duration is plausible (0.5-3.5s)`,
        takes[i - 1].durationSec > 0.5 && takes[i - 1].durationSec < 3.5,
        `${takes[i - 1].durationSec}s`);
    }
    rec.fact('takes', takes);
    rec.cap('Verified on disk: 48 kHz mono WAV takes written by the TUI.');
    await rec.pause(2100);
  }
  rec.checkTrue('AC1 project state file written', !!(await fs.stat(path.join(work, 'demo-project.json')).catch(() => null)));

  return rec.finish({
    note: 'srt-dubber TUI: session screen and record flow (real mic input)',
    takeSource: hasCaptureDevice ? 'tui-recording' : 'gated: no capture device (CI)',
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const report = await run();
  console.log(JSON.stringify(report, null, 2));
  // node-pty teardown agents can keep the event loop alive; the run is done.
  process.exit(0);
}
