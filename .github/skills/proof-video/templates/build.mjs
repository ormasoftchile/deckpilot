/**
 * build.mjs — the single regeneration command for a proof video.
 *
 * TEMPLATE: copy into <target-repo>/proof/ and adjust the scenario list.
 * Runs every demo scenario (each emits a segment package), then composes via
 * `deckpilot render video`. Zero LLM involvement — this is pure execution.
 *
 *   node proof/build.mjs
 *
 * Exit code != 0 on any failure. The composed video and report land in
 * proof/proof/ (render output) and proof/segments/ (packages).
 */
import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import yaml from 'js-yaml';

const ex = promisify(execFile);
const here = path.dirname(fileURLToPath(import.meta.url));

// Scenario modules, in storyboard order. Each exports run({ id }).
const SCENARIOS = [
  { id: 'seg-02-record', module: './scenarios/01-record.mjs' },
  { id: 'seg-04-prepare-resync', module: './scenarios/02-prepare-resync.mjs' },
  { id: 'seg-06-assemble-error', module: './scenarios/03-assemble-error.mjs' },
];

// The compose entry: `deckpilot` on PATH, or the CLI bin from a Deckpilot checkout.
const DECKPILOT = process.env.DECKPILOT_CLI ?? 'deckpilot';

// --verify-only: run every assertion but record nothing and compose nothing.
// Recording needs a real desktop; asserting does not. This is what makes demos
// usable in CI — the act-and-verify half is headless-safe.
const VERIFY_ONLY = process.argv.includes('--verify-only');
if (VERIFY_ONLY) process.env.PROOF_VERIFY_ONLY = '1';

async function main() {
  const storyboard = yaml.load(await fs.readFile(path.join(here, 'storyboard.yaml'), 'utf8'));
  const narrationRate = storyboard?.meta?.narration_words_per_second ?? 2.3;
  if (typeof narrationRate !== 'number' || !Number.isFinite(narrationRate) || narrationRate <= 0) {
    throw new Error('meta.narration_words_per_second must be a positive finite number');
  }
  process.env.DECKPILOT_NARRATION_WORDS_PER_SECOND = String(narrationRate);
  console.log('[1/2] running demo scenarios');
  let failed = 0;
  for (const s of SCENARIOS) {
    try {
      const mod = await import(s.module);
      const report = await mod.run({ id: s.id });
      const bad = (report.assertions ?? []).filter((a) => !a.passed);
      console.log(`  ${s.id}: ${report.assertions.length - bad.length}/${report.assertions.length} assertions passed`);
      for (const a of bad) {
        failed++;
        console.log(`    FAIL ${a.name}: expected ${JSON.stringify(a.expected)}, got ${JSON.stringify(a.actual)}`);
      }
    } catch (err) {
      failed++;
      console.log(`  ${s.id}: SCENARIO ERROR — ${String(err && err.stack ? err.stack : err).split('\n')[0]}`);
    }
  }

  if (VERIFY_ONLY) {
    console.log('[verify-only] recording and composition skipped');
    console.log(failed === 0 ? '\nRESULT: PASSED (assertions only)' : `\nRESULT: FAILED (${failed} failure(s))`);
    process.exit(failed === 0 ? 0 : 1);
  }

  console.log('[2/2] composing (deckpilot render video)');
  try {
    const isScript = /\.[cm]?js$/i.test(DECKPILOT);
    const command = isScript ? process.execPath : DECKPILOT;
    const args = [...(isScript ? [DECKPILOT] : []), 'render', 'video', 'storyboard.yaml'];
    const { stdout } = await ex(command, args, {
      cwd: here, windowsHide: true, maxBuffer: 32 * 1024 * 1024,
      shell: process.platform === 'win32' && !isScript,
    });
    console.log(stdout);
  } catch (err) {
    failed++;
    console.log(err.stdout ?? '');
    console.log('compose FAILED:', String(err.stderr ?? err).slice(0, 500));
  }

  console.log(failed === 0 ? '\nDone. See proof/proof/ for outputs.' : `\nDone with ${failed} failure(s) — see above; nothing concealed.`);
  process.exit(failed === 0 ? 0 : 1);
}

await main();
