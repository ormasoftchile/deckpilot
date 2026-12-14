/**
 * Native app demo — real Notepad, driven and verified through UI Automation.
 *
 * The point of this segment: an action is not complete until the app says so.
 * Every step sends input AND blocks until the app's own state matches, then
 * reads it back into the evidence. Nothing here asserts on pixels.
 *
 * Requires: winget install Microsoft.winappcli
 *
 *   node scenarios/07-notepad-demo.mjs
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

export async function run({ id = '07-notepad-demo' } = {}) {
  const rec = new ScenarioRunner({ id, rootDir });
  const app = spawn(NOTEPAD, [], { stdio: 'ignore', windowsHide: false });

  try {
    await rec.pause(1600);

    // The rect that every highlight below is derived from. Resolved, not guessed.
    const probe = await rec.probeNative({ window: WIN, where: 'ControlType=Document' });
    rec.checkTrue('AC1 UIA resolves the editor', probe.rect.width > 0, JSON.stringify(probe.rect));
    rec.fact('uia', { editor: probe.rect, window: probe.window?.title });

    await rec.startScreenCapture({ region: probe.window.rect, fps: 15 });

    // Region of the window the highlight targets (window-relative).
    const hx = probe.rect.x - probe.window.rect.x;
    const hy = probe.rect.y - probe.window.rect.y;

    // --- 1. The empty editor. ---
    rec.cap('A native app, driven through UI Automation.');
    rec.addHighlight({ x: hx, y: hy, width: probe.rect.width, height: 70,
                       start: 0.2, end: 3.6, label: 'the editor' });
    await rec.pause(3600);

    // --- 2. Act and verify: text reaches the app. ---
    rec.cap('Send text, then read it back from the app.');
    const a1 = await rec.uiAct('AC2 text reaches the application', {
      window: WIN,
      action: { setValue: [EDITOR, 'Deckpilot was here'] },
      expect: { element: EDITOR, toBe: 'Deckpilot was here' },
      notAlready: true,
      timeoutMs: 6000,
      strict: true,
    });
    rec.addHighlight({ x: hx, y: hy, width: probe.rect.width, height: 70,
                       start: 4.0, end: 8.2, label: 'read back from the app' });
    await rec.pause(4200);

    // --- 3. Act and verify again: the state moves. ---
    rec.cap('The action is only done when the state changes.');
    const a2 = await rec.uiAct('AC3 the state actually moves', {
      window: WIN,
      action: { setValue: [EDITOR, 'three takes recorded'] },
      expect: { element: EDITOR, toBe: 'three takes recorded' },
      notAlready: true,
      timeoutMs: 6000,
      strict: true,
    });
    rec.addHighlight({ x: hx, y: hy, width: probe.rect.width, height: 70,
                       start: 8.4, end: 12.0, label: 'verified state' });
    await rec.pause(3800);

    rec.fact('uiActs', {
      a1: { expected: a1.expected, actual: a1.actual, passed: a1.passed },
      a2: { expected: a2.expected, actual: a2.actual, passed: a2.passed },
    });

    return await rec.finish({
      note: 'native app demo — Notepad driven and verified via UI Automation',
    });
  } finally {
    if (rec.screenCapture) await rec._stopScreenCapture().catch(() => {});
    await rec.clearNative().catch(() => {});
    try { app.kill(); } catch { /* already gone */ }
  }
}

if (process.argv[1]?.endsWith('07-notepad-demo.mjs')) {
  run()
    .then((r) => {
      console.log(`\nvideo:    ${r.videoFile}`);
      console.log(`capture:  ${r.captureSource}`);
      console.log(`duration: ${(r.videoDurationMs / 1000).toFixed(2)}s`);
      console.log(`highlights: ${r.highlights.length}`);
      for (const a of r.assertions) {
        console.log(`  ${a.passed ? 'PASS' : 'FAIL'}  ${a.name}`);
        if (!a.passed) console.log(`        expected ${a.expected}\n        observed ${a.actual}`);
      }
    })
    .catch((e) => { console.error(e); process.exitCode = 1; });
}
