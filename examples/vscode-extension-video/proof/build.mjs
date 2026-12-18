/**
 * build.mjs — the single regeneration command for the VS Code example video.
 *
 * templates/build.mjs with four changes: the scenario list, the checks (run from the skill's templates/), check-dub
 * enabled (skipped without srt-dubber), and the Deckpilot CLI of this repository as the default.
 * Runs every demo scenario (each emits a segment package), composes via
 * `deckpilot render video`, then runs the checks on the composed video. Zero LLM
 * involvement — this is pure execution.
 *
 *   node build.mjs
 *   node build.mjs --verify-only                  # every assertion, nothing recorded or composed
 *   node build.mjs --verify-only --only counter   # one scenario, by name, while you write it
 *
 * Exit code != 0 on any failure. The composed video and report land in
 * proof/ (render output) and segments/ (packages). evidence.json, next
 * to this file, records the commit, every assertion and fact, provenance, the
 * render validation and each check's verdict.
 */
import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import yaml from 'js-yaml';

const ex = promisify(execFile);
const here = path.dirname(fileURLToPath(import.meta.url));

// Scenario modules, in storyboard order. Each exports run({ id }). `name` selects one with --only.
const SCENARIOS = [
  { id: 'seg-02-counter', name: 'counter', module: './scenarios/01-counter.mjs' },
];

// Independent checks of the composed video, in order, once composing succeeds; a failing check fails the build.
// Copy the scripts from the skill's templates/ next to this file (or point CHECKS_DIR at them). Each runs from here.
const CHECKS_DIR = path.resolve(here, '..', '..', '..', '.github', 'skills', 'proof-video', 'templates');
const CHECKS = [
  // Segment starts, caption starts and caption lengths, by arithmetic on the outputs.
  { name: 'timing', script: 'check-timing.mjs', args: [] },
  // A colour that must never fill a demo frame (an expanded error list, a modal); calibrate it first, see the script.
  // { name: 'frames', script: 'check-frames.mjs', args: ['--color', '2a2614', '--limit', '4000'] },
  // The video survives dubbing (srt-dubber from SRT_DUBBER_PATH or PATH; skipped without it).
  { name: 'dub', script: 'check-dub.mjs', args: [] },
  // Not a check: one frame per caption, to LOOK at before calling the video done. Add action beats with --at.
  { name: 'contact sheets', script: 'contact-sheets.mjs', args: [] },
];

// The compose entry: DECKPILOT_CLI, else the CLI of this repository (npm run build --workspace @cristianormazabal/deckpilot-cli).
const DECKPILOT = process.env.DECKPILOT_CLI ?? path.resolve(here, '..', '..', '..', 'packages', 'cli', 'bin', 'deckpilot.js');

// --verify-only: run every assertion but record nothing and compose nothing.
// Recording needs a real desktop; asserting does not. This is what makes demos
// usable in CI — the act-and-verify half is headless-safe.
const VERIFY_ONLY = process.argv.includes('--verify-only');
if (VERIFY_ONLY) process.env.PROOF_VERIFY_ONLY = '1';
const onlyIndex = process.argv.indexOf('--only');
const ONLY = onlyIndex > 0 ? process.argv[onlyIndex + 1] : null;

/** The commit under verification; null outside a git checkout. */
function gitInfo() {
  const git = (...args) => execFileSync('git', args, { cwd: here, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  try {
    const info = { sha: git('rev-parse', 'HEAD'), branch: git('rev-parse', '--abbrev-ref', 'HEAD'), dirty: git('status', '--porcelain').length > 0 };
    try {
      info.baseRef = git('rev-parse', '--abbrev-ref', 'origin/HEAD');
      info.mergeBase = git('merge-base', 'HEAD', info.baseRef);
    } catch { /* no remote default branch */ }
    return info;
  } catch {
    return null;
  }
}

async function main() {
  const storyboard = yaml.load(await fs.readFile(path.join(here, 'storyboard.yaml'), 'utf8'));
  const narrationRate = storyboard?.meta?.narration_words_per_second ?? 2.3;
  if (typeof narrationRate !== 'number' || !Number.isFinite(narrationRate) || narrationRate <= 0) {
    throw new Error('meta.narration_words_per_second must be a positive finite number');
  }
  process.env.DECKPILOT_NARRATION_WORDS_PER_SECOND = String(narrationRate);
  const scenarios = SCENARIOS.filter((s) => !ONLY || s.name === ONLY);
  if (ONLY && !scenarios.length) throw new Error(`--only ${ONLY}: expected one of ${SCENARIOS.map((s) => s.name).join(', ')}`);
  if (ONLY && !VERIFY_ONLY) throw new Error('--only is for --verify-only runs: a video needs every demo');

  console.log('[1/3] running demo scenarios');
  let failed = 0;
  const evidence = { generatedAt: new Date().toISOString(), commit: gitInfo(), storyboard: 'storyboard.yaml', verifyOnly: VERIFY_ONLY, demos: {} };
  for (const s of scenarios) {
    try {
      const mod = await import(s.module);
      const report = await mod.run({ id: s.id });
      const assertions = report.assertions ?? [];
      evidence.demos[s.id] = { name: s.name, assertions, facts: report.facts ?? {}, captureSource: report.captureSource, takeSource: report.takeSource };
      const bad = assertions.filter((a) => !a.passed);
      console.log(`  ${s.id}: ${assertions.length - bad.length}/${assertions.length} assertions passed`);
      for (const a of bad) {
        failed++;
        console.log(`    FAIL ${a.name}: expected ${JSON.stringify(a.expected)}, got ${JSON.stringify(a.actual)}`);
      }
      if (report.facts?.videoClockCalibration) console.log(`    clock: ${JSON.stringify(report.facts.videoClockCalibration)}`);
    } catch (err) {
      failed++;
      evidence.demos[s.id] = { name: s.name, error: String(err && err.stack ? err.stack : err) };
      console.log(`  ${s.id}: SCENARIO ERROR — ${String(err && err.stack ? err.stack : err).split('\n')[0]}`);
    }
  }
  const finish = async (message) => {
    evidence.failures = failed;
    await fs.writeFile(path.join(here, 'evidence.json'), JSON.stringify(evidence, null, 2), 'utf8');
    console.log(message);
    process.exit(failed === 0 ? 0 : 1);
  };

  if (VERIFY_ONLY) {
    console.log('[verify-only] recording and composition skipped');
    await finish(failed === 0 ? '\nRESULT: PASSED (assertions only)' : `\nRESULT: FAILED (${failed} failure(s))`);
  }

  console.log('[2/3] composing (deckpilot render video)');
  evidence.compose = { ok: false };
  try {
    const isScript = /\.[cm]?js$/i.test(DECKPILOT);
    const command = isScript ? process.execPath : DECKPILOT;
    const args = [...(isScript ? [DECKPILOT] : []), 'render', 'video', 'storyboard.yaml'];
    const { stdout } = await ex(command, args, {
      cwd: here, windowsHide: true, maxBuffer: 32 * 1024 * 1024,
      shell: process.platform === 'win32' && !isScript,
    });
    console.log(stdout);
    evidence.compose = { ok: true, validation: JSON.parse(await fs.readFile(path.join(here, 'proof', 'render-report.json'), 'utf8')).validation };
  } catch (err) {
    failed++;
    console.log(err.stdout ?? '');
    console.log('compose FAILED:', String(err.stderr ?? err).slice(0, 500));
  }

  console.log('[3/3] checking the composed video');
  evidence.checks = [];
  if (!evidence.compose.ok) console.log('  skipped: nothing was composed');
  for (const check of evidence.compose.ok ? CHECKS : []) {
    let pass = true;
    try {
      const { stdout } = await ex(process.execPath, [path.join(CHECKS_DIR, check.script), ...check.args],
        { cwd: here, windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
      console.log(stdout.trim());
    } catch (err) {
      pass = false;
      failed++;
      console.log(String(err.stdout ?? '').trim());
      console.log(`  ${check.name} FAILED: ${String(err.stderr || err.message).trim().split('\n')[0]}`);
    }
    evidence.checks.push({ name: check.name, script: check.script, args: check.args, pass });
  }

  await finish(failed === 0
    ? '\nDone. See proof/proof/ for outputs, and look at every contact sheet before calling the video done.'
    : `\nDone with ${failed} failure(s) — see above; nothing concealed.`);
}

await main();
