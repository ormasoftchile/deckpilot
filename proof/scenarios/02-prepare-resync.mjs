/**
 * Scenario 02 — srt-dubber CLI: normalize takes, then re-sync after an edit.
 *
 * Real commands are typed into a real cmd.exe under a ConPTY and their genuine
 * output is recorded (see scenarios/lib/term.mjs). The SRT edit itself is a
 * user input (fixture), like a user saving their subtitle file in an editor.
 *
 * Acceptance criteria verified:
 *  AC3  `--prepare` trims/normalizes every take into processed/N.wav and
 *       reports the prepared count.
 *  AC4  `--resync` after an SRT edit preserves existing takes: cues match by
 *       normalized text first, then by index — nothing is lost (no orphans).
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

export async function run({ id = '02-prepare-resync' } = {}) {
  const rec = new ScenarioRunner({ id, rootDir });
  const work = path.join(rootDir, 'scenarios', 'workspace');
  // Deterministic start: canonical demo.srt + takes kept from scenario 01
  // (or synthesized stand-ins when run standalone — recorded as takeSource).
  await ensureWorkspace(work, { keepTakes: true });
  const takeSource = await ensureTakes(work);
  rec.fact('takeSource', takeSource);
  const takesAreStandsIn = String(takeSource.source).startsWith('stand-in');

  const page = await rec.launchTerm({
    // A real shell so the reviewer sees the exact commands and exit codes.
    cmd: process.env.ComSpec ?? 'cmd.exe',
    args: [],
    cwd: work,
    // Make `srt-dubber` resolve to the binary built from the verified commit.
    env: { PATH: `${SRT_DUBBER_DIR};${process.env.PATH}`, SRT_COUNTDOWN_MS: '0' },
    fontSize: 22,
  });
  await rec.pause(1000);

  rec.cap(takesAreStandsIn
    ? 'Prepare normalizes every take (stand-in takes: the room was silent).'
    : 'Prepare normalizes every take.');
  await rec.type('srt-dubber --prepare demo.srt');
  await rec.key('Enter');
  await rec.expectTerm('AC3 prepare reports the take count', /Prepared 3 narration take\(s\)\./);
  // Point at the result the caption above describes. Caption-dwell is already
  // running, so no extra caption is needed (and adding one would break the
  // >=2.5s cue spacing).
  await rec.highlightTerm(/Prepared \d+ narration take/, { hold: 2400, label: 'prepare output' });
  await rec.pause(400);

  // Independent verification: processed/ files on disk.
  const processed = [];
  for (let i = 1; i <= 3; i++) {
    const st = await fs.stat(path.join(work, 'processed', `${i}.wav`)).catch(() => null);
    processed.push(st?.size ?? 0);
    rec.check(`AC3 processed/${i}.wav written with data`, true, !!st && st.size > 1000);
  }
  rec.fact('processedSizes', processed);
  rec.cap('Processed takes land in processed/, trimmed and level-matched.');
  await rec.pause(2400);

  // --- The user edits the SRT (fixture input): cue 2 reworded, times shifted ---
  rec.cap('Now the SRT is edited: one cue reworded, all timings shift.');
  await rec.type('copy /y edited.srt demo.srt');
  await rec.key('Enter');
  await rec.expectTerm('SRT edit applied', /1 file\(s\) copied\./);
  await rec.pause(2300);

  rec.cap('Resync keeps every take matched by text, then index.');
  await rec.type('srt-dubber --resync demo.srt');
  await rec.key('Enter');
  await rec.expectTerm('AC4 resync completes', /Resync complete\./);
  await rec.highlightTerm(/Resync complete/, { hold: 2400, label: 'resync' });
  // Capture the exact report block as evidence (no assumptions about spacing).
  const resyncScreen = await rec.termText();
  rec.fact('resyncScreen', resyncScreen.split('\n').map((l) => l.trimEnd()).filter((l) => /Matched|New \(|Orphaned|Total:|Resync/.test(l)));
  const matchedText = resyncScreen.match(/Matched \(text\):\s+(\d+)/);
  const matchedIndex = resyncScreen.match(/Matched \(index\):\s+(\d+)/);
  const orphans = resyncScreen.match(/Orphaned takes:\s+(\d+)/);
  rec.check('AC4 text matches counted', '2', matchedText?.[1] ?? '(no match)');
  rec.check('AC4 index fallback counted', '1', matchedIndex?.[1] ?? '(no match)');
  rec.check('AC4 no orphaned takes', '0', orphans?.[1] ?? '(no match)');
  await rec.pause(1000);

  // Independent verification: project.json still references all three takes.
  const project = JSON.parse(await fs.readFile(path.join(work, 'demo-project.json'), 'utf8'));
  const kept = project.filter((e) => e.raw_take_path).length;
  rec.check('AC4 project keeps 3 takes after resync', 3, kept);
  rec.check('AC4 project now tracks 3 cues', 3, project.length);
  rec.fact('resyncProjectEntries', project.map((e) => ({ index: e.index, raw: e.raw_take_path, status: e.status })));
  rec.cap('Three cues, three takes preserved — nothing orphaned.');
  await rec.pause(2400);

  return rec.finish({ note: 'srt-dubber CLI: --prepare normalization and --resync take preservation' });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const report = await run();
  console.log(JSON.stringify(report, null, 2));
}
