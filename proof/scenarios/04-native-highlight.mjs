/**
 * Native-window demo: record a screen-captured segment with `highlight-cli`
 * drawing over a real application window.
 *
 * This is the integration that Playwright's recordVideo cannot do — an overlay
 * painted over an arbitrary native window is invisible to a page recorder, so
 * the footage has to come from the SCREEN. Everything else (captions, report,
 * segment package) is the usual harness contract.
 *
 * It exercises, end to end:
 *   probeNative()        resolve a UIA element and assert its geometry
 *   startScreenCapture() ffmpeg gdigrab over a bounded desktop region
 *   highlightNative()    selector-resolved and --rect forms, all four styles
 *   clearNative()        non-blocking handle + explicit clear
 *
 *   node scenarios/04-native-highlight.mjs
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { ScenarioRunner } from './lib/harness.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(here, '..');
const NOTEPAD = process.env.NOTEPAD_EXE ?? 'notepad.exe';

export async function run({ id = '04-native-highlight' } = {}) {
  const rec = new ScenarioRunner({ id, rootDir });

  // A real application window to point at.
  const app = spawn(NOTEPAD, [], { detached: false, stdio: 'ignore', windowsHide: false });

  try {
    await rec.pause(1500);

    // --- Resolve BEFORE recording: assert the geometry, don't trust it. ---
    const probe = await rec.probeNative({ window: 'Notepad', where: 'ControlType=Document' });
    rec.checkTrue(
      'AC1 UIA resolves the document area of a real app',
      probe.rect && probe.rect.width > 0 && probe.rect.height > 0,
      JSON.stringify(probe.rect),
    );
    rec.fact('probe', { rect: probe.rect, window: probe.window?.title, selector: 'ControlType=Document' });

    // --- Record a bounded region of the desktop around that window. ---
    const win = probe.window.rect;
    const pad = 48;
    await rec.startScreenCapture({
      region: {
        x: win.x - pad,
        y: win.y - pad,
        width: win.width + pad * 2,
        height: win.height + pad * 2,
      },
      fps: 30,
    });

    // 1. The headline case: resolve by selector, box it, label it.
    rec.cap('highlight-cli resolves a UI element and draws a highlight around it.');
    await rec.highlightNative({
      window: 'Notepad', where: 'ControlType=Document',
      hold: 2600, style: 'glow', label: 'the editor',
    });
    await rec.pause(700);

    // 2. The escape hatch: an explicit rectangle, for surfaces UIA cannot see.
    rec.cap('An explicit rectangle works where UIA cannot see the surface.');
    await rec.highlightNative({
      rect: probe.rect, hold: 2400, style: 'spotlight', label: 'explicit --rect',
    });
    await rec.pause(700);

    // 3. dim: everything except the target is darkened.
    rec.cap('dim darkens the screen and leaves the target untouched.');
    await rec.highlightNative({ rect: probe.rect, hold: 2200, style: 'dim' });
    await rec.pause(700);

    // 4. Non-blocking: the highlight stays up until explicitly cleared.
    rec.cap('Non-blocking mode keeps the highlight up until --clear.');
    const held = await rec.highlightNative({
      rect: probe.rect, hold: 0, style: 'border', color: '#22cc88', label: 'until --clear',
    });
    await rec.pause(2000);
    await held.clear();
    await rec.pause(800);

    return await rec.finish({
      note: 'native-window highlight demo (screen capture + highlight-cli)',
    });
  } finally {
    // Never leak the target window or an overlay, whatever went wrong above.
    await rec.clearNative().catch(() => {});
    if (rec.screenCapture) await rec._stopScreenCapture().catch(() => {});
    try { app.kill(); } catch { /* already gone */ }
  }
}

// Allow running standalone.
if (process.argv[1] && process.argv[1].endsWith('04-native-highlight.mjs')) {
  run()
    .then((r) => {
      console.log(`\nvideo:    ${r.videoFile}`);
      console.log(`captions: ${r.subtitleFile}`);
      console.log(`capture:  ${r.captureSource}`);
      console.log(`duration: ${(r.videoDurationMs / 1000).toFixed(2)}s`);
      const failed = r.assertions.filter((a) => !a.passed);
      console.log(`assertions: ${r.assertions.length - failed.length}/${r.assertions.length} passed`);
      if (failed.length) {
        for (const f of failed) console.log(`  FAILED ${f.name}: ${JSON.stringify(f.actual)}`);
        process.exitCode = 1;
      }
    })
    .catch((err) => {
      console.error(err);
      process.exitCode = 1;
    });
}
