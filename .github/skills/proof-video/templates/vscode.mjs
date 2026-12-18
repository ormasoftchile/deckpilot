/**
 * vscode.mjs — record a real VS Code window, with your extension loaded, through the proof-video harness.
 *
 * TEMPLATE: copy into <target-repo>/proof/scenarios/lib/, next to harness.mjs.
 *
 * VsCodeRunner extends ScenarioRunner without changing it:
 *  - launchVsCode(): a throwaway profile (user data, extensions, a workspace folder), your extension loaded from its
 *    source folder (`extensionDevelopmentPath`) or installed from a VSIX, RECORDING_SETTINGS, and VS Code driven by
 *    Playwright's Electron support, recorded at 1920x1080.
 *  - calibrate(): Electron's recording starts at the first painted frame, which varies by seconds between runs
 *    (measured 130-2,753 ms after the window appears). A red full-window marker is shown at a known wall time before
 *    startClock(); after recording, its first frame fixes where the video starts. The trim point and the caption offset
 *    come from that measurement, never from a constant.
 *  - hideSecondarySideBar(): with AI features off, the secondary side bar (where Copilot Chat docks) can still open as
 *    an empty strip on the right. Returns its width afterwards, so the scenario can assert 0.
 *  - windowShot(): a debug screenshot of the whole window. In Electron, page.screenshot() at a zoom level above 0
 *    keeps only the top-left part of the window; capturePage() does not.
 *
 * Helpers: frameWith() finds the frame (webviews are nested iframes) that has a selector; highlightIn() boxes an
 * element from its bounding box, in main-frame CSS pixels; keepClosed()/allowOpen()/openCount() close noisy sections
 * (anything with an `open` property, such as <details>) the moment they open, before the next paint.
 *
 * Which VS Code: VSCODE_EXE; else the usual install locations; else @vscode/test-electron, when installed, downloads
 * VSCODE_VERSION (default 'stable') into .vscode-test (use this in CI, under xvfb-run on Linux).
 */
import { _electron as electron } from 'playwright';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, promises as fs } from 'node:fs';
import * as path from 'node:path';
import { ScenarioRunner } from './harness.mjs';

const MARKER_MS = 700;

/**
 * Settings that keep a recording about your extension: no welcome page, tips, telemetry or update prompts; no prompt
 * to open the git repository the throwaway profile sits in (it usually lives inside the target repo); no AI chat
 * side bar; VS Code's own file dialogs instead of native ones (a native dialog is a separate window the recording
 * cannot see); text readable at 1080p (zoom level 1 on a 1920x1080 window gives 1600x900 CSS pixels).
 */
export const RECORDING_SETTINGS = {
  'workbench.startupEditor': 'none',
  'security.workspace.trust.enabled': false,
  'telemetry.telemetryLevel': 'off',
  'update.mode': 'none',
  'extensions.autoCheckUpdates': false,
  'extensions.autoUpdate': false,
  'extensions.ignoreRecommendations': true,
  'workbench.tips.enabled': false,
  'workbench.enableExperiments': false,
  'git.openRepositoryInParentFolders': 'never',
  'chat.disableAIFeatures': true,
  'workbench.secondarySideBar.defaultVisibility': 'hidden',
  'workbench.layoutControl.enabled': false,
  'files.simpleDialog.enable': true,
  'window.zoomLevel': 1,
  'editor.minimap.enabled': false,
  'breadcrumbs.enabled': false,
};

/** The VS Code executable: VSCODE_EXE, an installed VS Code, or a @vscode/test-electron download. */
export async function resolveVsCode() {
  if (process.env.VSCODE_EXE) return process.env.VSCODE_EXE;
  const candidates = process.platform === 'win32'
    ? [path.join(process.env.LOCALAPPDATA ?? '', 'Programs', 'Microsoft VS Code', 'Code.exe'),
      path.join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Microsoft VS Code', 'Code.exe')]
    : process.platform === 'darwin'
      ? ['/Applications/Visual Studio Code.app/Contents/MacOS/Electron']
      : ['/usr/share/code/code', '/snap/code/current/usr/share/code/code'];
  const installed = candidates.find((candidate) => existsSync(candidate));
  if (installed) return installed;
  try {
    const { downloadAndUnzipVSCode } = await import('@vscode/test-electron');
    return await downloadAndUnzipVSCode(process.env.VSCODE_VERSION ?? 'stable');
  } catch (err) {
    throw new Error(`No VS Code found. Set VSCODE_EXE, install VS Code, or npm i -D @vscode/test-electron (${err.message})`);
  }
}

/** The `code` command line next to an executable (Windows and Linux: bin/code; macOS: Contents/Resources/app/bin/code). */
function codeCli(executable) {
  const dir = path.dirname(executable);
  const candidates = process.platform === 'win32' ? [path.join(dir, 'bin', 'code.cmd')]
    : process.platform === 'darwin' ? [path.join(dir, '..', 'Resources', 'app', 'bin', 'code')]
      : [path.join(dir, 'bin', 'code')];
  return candidates.find((candidate) => existsSync(candidate)) ?? 'code';
}

/** Install a VSIX into a profile's extensions folder, through the `code` command line. */
export function installVsix(executable, vsix, userData, extensions) {
  const cli = codeCli(executable);
  const args = [`--user-data-dir=${userData}`, `--extensions-dir=${extensions}`, '--install-extension', vsix];
  let output;
  if (process.platform === 'win32') {
    // code.cmd needs cmd.exe; with spaces in its path and its arguments, quote the whole line verbatim.
    const line = [cli, ...args].map((part) => `"${part}"`).join(' ');
    output = execFileSync('cmd.exe', ['/d', '/s', '/c', `"${line}"`], { encoding: 'utf8', windowsHide: true, windowsVerbatimArguments: true });
  } else {
    const result = spawnSync(cli, args, { encoding: 'utf8' });
    output = `${result.stdout}${result.stderr}`;
  }
  if (!/successfully installed/i.test(output)) throw new Error(`VSIX install failed: ${output}`);
}

export class VsCodeRunner extends ScenarioRunner {
  /**
   * @param {object} o
   * @param {string} o.profileDir                 deleted and recreated: user data, extensions, workspace
   * @param {object} [o.settings]                 user settings, merged over RECORDING_SETTINGS
   * @param {string} [o.extensionDevelopmentPath] your extension's folder, loaded without packaging
   * @param {string} [o.vsix]                     or a VSIX, installed into the profile
   * @param {string} [o.workspaceName]            the workspace folder's name (it shows in the window title)
   * @param {{width:number,height:number}} [o.window]
   * @param {string[]} [o.args]                   more VS Code command-line arguments
   */
  async launchVsCode({ profileDir, settings = {}, extensionDevelopmentPath, vsix, workspaceName = 'workspace',
    window = { width: 1920, height: 1080 }, args = [] }) {
    const executable = await resolveVsCode();
    const userData = path.join(profileDir, 'user-data');
    const extensions = path.join(profileDir, 'extensions');
    const workspace = path.join(profileDir, workspaceName);
    await fs.rm(profileDir, { recursive: true, force: true });
    await fs.mkdir(path.join(userData, 'User'), { recursive: true });
    await fs.mkdir(extensions, { recursive: true });
    await fs.mkdir(workspace, { recursive: true });
    await fs.writeFile(path.join(userData, 'User', 'settings.json'), JSON.stringify({ ...RECORDING_SETTINGS, ...settings }, null, 2));
    if (vsix) installVsix(executable, vsix, userData, extensions);
    this.profile = { executable, userData, extensions, workspace };
    await fs.mkdir(this.segDir, { recursive: true });
    this.launchedAt = this.clock.now();
    this.t0 = this.launchedAt;
    this.electronApp = await electron.launch({
      executablePath: executable,
      args: [`--user-data-dir=${userData}`, `--extensions-dir=${extensions}`, '--disable-workspace-trust', '--skip-welcome',
        '--skip-release-notes', '--disable-telemetry', '--new-window',
        ...(extensionDevelopmentPath ? [`--extensionDevelopmentPath=${path.resolve(extensionDevelopmentPath)}`] : []),
        ...args, workspace],
      recordVideo: this.verifyOnly ? undefined : { dir: this.segDir, size: { width: 1920, height: 1080 } },
      timeout: 90000,
    });
    this.rawPage = await this.electronApp.firstWindow();
    this.page = this._pacePage(this.rawPage);
    this.consoleErrors = [];
    // finish() closes "context" and "browser": for Electron both mean closing the app, then calibrating.
    this.context = { close: () => this._closeAndCalibrate() };
    this.browser = { close: async () => {} };
    await this.electronApp.evaluate(({ BrowserWindow }, size) => {
      const w = BrowserWindow.getAllWindows()[0];
      w.unmaximize();
      w.setBounds({ x: 40, y: 40, width: size.width, height: size.height });
    }, window);
    await this.rawPage.waitForSelector('.monaco-workbench', { timeout: 90000 });
    const viewport = await this.rawPage.evaluate(() => ({ width: innerWidth, height: innerHeight, dpr: devicePixelRatio }));
    this.fact('vscode', { executable, version: await this.electronApp.evaluate(({ app }) => app.getVersion()) });
    this.fact('vscodeWindow', { ...window, cssViewport: viewport });
    // Like launch(): the page whose actions, locators, keyboard, mouse and frames share the narration queue.
    return this.page;
  }

  /** Hide the secondary side bar if it is open; returns its width afterwards (0 when hidden). */
  async hideSecondarySideBar() {
    const width = () => this.rawPage.evaluate(() => Math.round(document.querySelector('.part.auxiliarybar')?.getBoundingClientRect().width ?? 0));
    if (await width() > 0) {
      await this.rawPage.keyboard.press('F1');
      await this.rawPage.keyboard.type('View: Hide Secondary Side Bar', { delay: 20 });
      await this.rawPage.waitForTimeout(600);
      await this.rawPage.keyboard.press('Enter');
      await this.rawPage.waitForTimeout(1200);
    }
    return width();
  }

  /** A PNG of the whole window, for debugging. */
  async windowShot(file) {
    const png = await this.electronApp.evaluate(async ({ BrowserWindow }) =>
      (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64'));
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, Buffer.from(png, 'base64'));
  }

  /** Show the red marker at a known wall time. Call once the window is painted and before startClock(). */
  async calibrate() {
    if (this.verifyOnly) return;
    this.markWall = await this.rawPage.evaluate(() => {
      const d = document.createElement('div');
      d.id = 'pf-calibration';
      d.style.cssText = 'position:fixed;inset:0;background:#ff0000;z-index:2147483647;pointer-events:none';
      document.documentElement.appendChild(d);
      return Date.now();
    });
    await this.clock.sleep(MARKER_MS);
    await this.rawPage.evaluate(() => document.getElementById('pf-calibration')?.remove());
    await this.clock.sleep(800);
  }

  async _closeAndCalibrate() {
    const video = this.rawPage.video();
    await this.electronApp.close();
    if (this.verifyOnly || !video) return;
    if (this.markWall === undefined) throw new Error('calibrate() was not called before startClock()');
    const file = await video.path();
    const searchSec = (this.markWall - this.launchedAt) / 1000 + 5;
    const markFrameSec = firstRedFrameSec(file, searchSec);
    if (markFrameSec === null) throw new Error(`calibration marker not found in the first ${searchSec.toFixed(1)} s of ${file}`);
    const videoStartWall = this.markWall - markFrameSec * 1000;
    const boundary = this.t0 - videoStartWall; // this.t0 = the wall time of startClock()
    this.trimStartMs = Math.max(0, Math.round(boundary));
    this._captionOffsetMs = Math.round(boundary) - this.trimStartMs;
    this.fact('videoClockCalibration', {
      method: 'red full-window marker shown before startClock; first marker frame located in the raw recording',
      markerShownAfterLaunchMs: this.markWall - this.launchedAt,
      markerFirstFrameSec: markFrameSec,
      videoStartAfterLaunchMs: Math.round(videoStartWall - this.launchedAt),
      startClockAfterVideoStartMs: Math.round(boundary),
      trimStartMs: this.trimStartMs,
    });
  }
}

/** First frame (seconds, from the container's timestamps) whose 8x8 thumbnail is at least 3/4 pure red. */
export function firstRedFrameSec(file, maxSec) {
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-t', maxSec.toFixed(3), '-i', file, '-fps_mode', 'passthrough',
    '-vf', 'scale=8:8,format=rgb24', '-f', 'rawvideo', '-'], { maxBuffer: 256 * 1024 * 1024 });
  const pts = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-read_intervals', `%+${maxSec.toFixed(3)}`,
    '-show_entries', 'frame=best_effort_timestamp_time', '-of', 'csv=p=0', file], { encoding: 'utf8' })
    .trim().split(/\r?\n/).map(Number);
  for (let i = 0; i * 192 < raw.length && i < pts.length; i++) {
    let red = 0;
    for (let p = 0; p < 64; p++) {
      const o = i * 192 + p * 3;
      if (raw[o] > 200 && raw[o + 1] < 60 && raw[o + 2] < 60) red++;
    }
    if (red >= 48) return pts[i];
  }
  return null;
}

/** The first frame (webviews included) that has `selector`. */
export async function frameWith(page, selector, timeoutMs = 60000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    for (const f of page.frames()) {
      try { if (await f.$(selector)) return f; } catch { /* frame detached while probing */ }
    }
    await page.waitForTimeout(200);
  }
  throw new Error(`no frame has ${selector} after ${timeoutMs} ms`);
}

/** Box a locator (any frame) in the recording. */
export async function highlightIn(rec, locator, opts = {}) {
  await locator.scrollIntoViewIfNeeded().catch(() => {});
  const box = await locator.boundingBox();
  if (!box) throw new Error(`highlight: ${locator} has no bounding box`);
  return rec.highlight({ x: box.x, y: box.y, width: box.width, height: box.height }, opts);
}

/**
 * Close every element matching `selector` (e.g. 'details.problems[open]') the moment it opens, as a user would by
 * clicking its header. MutationObserver callbacks run before the next paint, so an open section never reaches a frame.
 * Call it again after the frame reloads. allowOpen(frame, true) lifts it for a deliberate look; record that window
 * with rec.fact('frameCheckAllowSec', [[start, end]]) so check-frames.mjs does not count it.
 */
export async function keepClosed(frame, selector) {
  await frame.evaluate((sel) => {
    const state = (window.__pfKeepClosed ??= { selectors: [], allow: false, observer: null });
    if (!state.selectors.includes(sel)) state.selectors.push(sel);
    const close = () => {
      if (state.allow) return;
      for (const s of state.selectors) for (const el of document.querySelectorAll(s)) if ('open' in el) el.open = false;
    };
    if (!state.observer) {
      state.observer = new MutationObserver(close);
      state.observer.observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['open'] });
    }
    close();
  }, selector);
}

/** Lift (true) or restore (false) keepClosed(); restoring closes whatever is open. */
export async function allowOpen(frame, allow) {
  await frame.evaluate((a) => {
    const state = (window.__pfKeepClosed ??= { selectors: [], allow: false, observer: null });
    state.allow = a;
    if (!a) for (const s of state.selectors) for (const el of document.querySelectorAll(s)) if ('open' in el) el.open = false;
  }, allow);
}

/** How many elements matching `selector` are open now, for a per-step assertion. */
export const openCount = (frame, selector) => frame.evaluate((sel) => [...document.querySelectorAll(sel)].filter((el) => el.open).length, selector);
