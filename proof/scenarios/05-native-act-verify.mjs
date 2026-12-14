/**
 * Native act-and-verify demo.
 *
 * What this proves, on a real native app (no browser involved):
 *
 *   1. An action and its expected effect are ONE step — `uiAct` sends the input
 *      and blocks until the app's own state matches, then READS IT BACK.
 *   2. A stale post-condition cannot masquerade as success (`notAlready`).
 *   3. A missing effect fails loudly, with expected vs observed.
 *   4. The recording is WGC-clean, and the highlight is drawn at COMPOSE time
 *      from the rect `winapp ui inspect` reported — so it is deterministic and
 *      the footage stays occlusion-proof.
 *
 *   node scenarios/05-native-act-verify.mjs
 */
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ScenarioRunner } from './lib/harness.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(here, '..');
const NOTEPAD = process.env.NOTEPAD_EXE ?? 'notepad.exe';
const WIN = 'Notepad';
const EDITOR = 'Text editor';

export async function run({ id = '05-native-act-verify' } = {}) {
  const rec = new ScenarioRunner({ id, rootDir });
  const app = spawn(NOTEPAD, [], { stdio: 'ignore', windowsHide: false });

  try {
    await rec.pause(1500);

    // --- Discovery: the rect that the compose-time highlight will use. ---
    const probe = await rec.probeNative({ window: 'Notepad', where: 'ControlType=Document' });
    rec.checkTrue('AC0 UIA resolves the document area', probe.rect.width > 0, JSON.stringify(probe.rect));
    rec.fact('uia', { editorRect: probe.rect, window: probe.window?.title });

    await rec.startScreenCapture({ region: probe.window.rect, fps: 15 });

    // --- 1. The core primitive: act AND verify. ---
    rec.cap('An action is not complete until the app says so.');
    const a1 = await rec.uiAct('AC1 setting the text reaches the app', {
      window: WIN,
      action: { setValue: [EDITOR, 'hello from winapp'] },
      expect: { element: EDITOR, toBe: 'hello from winapp' },
      notAlready: true,
      timeoutMs: 6000,
    });
    // The rect is known, so the highlight is data — drawn at compose, not as a
    // window that would wreck occlusion-proofing.
    rec.addHighlight({
      x: probe.rect.x - probe.window.rect.x,
      y: probe.rect.y - probe.window.rect.y,
      width: probe.rect.width, height: probe.rect.height,
      start: 0.2, end: 4.0, label: 'status text', color: '38BDF8',
    });
    await rec.pause(2600);

    // --- 2. A stale post-condition must not read as success. ---
    rec.cap('A state that already held cannot be credited to the action.');
    const a2 = await rec.uiAct('AC2 stale post-condition is rejected', {
      window: WIN,
      action: { setValue: [EDITOR, 'hello from winapp'] },
      expect: { element: EDITOR, toBe: 'hello from winapp' },
      notAlready: true,
      timeoutMs: 3000,
    });
    await rec.pause(2200);

    // --- 3. A missing effect fails loudly. ---
    rec.cap('When the effect never happens, the step fails and says so.');
    const a3 = await rec.uiAct('AC3 an impossible effect is reported as FAILED', {
      window: WIN,
      action: { setValue: [EDITOR, 'changed'] },
      expect: { element: EDITOR, toBe: 'this never appears' },
      notAlready: true,
      timeoutMs: 2500,
    });
    await rec.pause(2200);

    // --- 4. Read the app's own state back for the record. ---
    const observed = await rec.uiRead({ selector: EDITOR, window: WIN });
    rec.checkTrue('AC4 the app reports the text we set', JSON.stringify(observed).includes('changed'),
      JSON.stringify(observed));
    rec.fact('uiActs', {
      ac1: { passed: a1.passed, actual: a1.actual },
      ac2: { passed: a2.passed, detail: a2.detail },
      ac3: { passed: a3.passed, detail: a3.detail },
    });

    return await rec.finish({ note: 'native act-and-verify demo (winapp ui + compose-time highlight)' });
  } finally {
    if (rec.screenCapture) await rec._stopScreenCapture().catch(() => {});
    await rec.clearNative().catch(() => {});
    try { app.kill(); } catch { /* already gone */ }
  }
}

if (process.argv[1]?.endsWith('05-native-act-verify.mjs')) {
  run()
    .then((r) => {
      console.log(`\nvideo:    ${r.videoFile}`);
      console.log(`capture:  ${r.captureSource}`);
      console.log(`duration: ${(r.videoDurationMs / 1000).toFixed(2)}s`);
      console.log(`highlights declared: ${r.highlights.length}`);
      for (const a of r.assertions) {
        console.log(`  ${a.passed ? 'PASS' : 'FAIL'}  ${a.name}`);
        if (!a.passed) console.log(`        expected: ${a.expected}\n        observed: ${a.actual}\n        ${a.detail}`);
      }
    })
    .catch((e) => { console.error(e); process.exitCode = 1; });
}
