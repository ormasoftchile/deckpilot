/**
 * Silence node-pty's ConPTY teardown helper.
 *
 * THE PROBLEM (node-pty 1.1.0, src/windowsPtyAgent.ts):
 *
 *   kill() {
 *     ...
 *     this._getConsoleProcessList().then(...)   // spawns a helper process
 *     (this._ptyNative).kill(this._pty, ...)    // ...and destroys the pty
 *   }
 *
 * `_getConsoleProcessList()` forks `conpty_console_list_agent`, whose job is to
 * `AttachConsole(shellPid)` and enumerate the console process list. But the pty
 * is killed on the very next line, and the helper takes ~100ms just to boot
 * Node — so by the time it calls `AttachConsole` the console is already gone:
 *
 *   var consoleProcessList = getConsoleProcessList(shellPid);
 *   Error: AttachConsole failed
 *
 * The helper then throws and exits without replying. node-pty handles this
 * correctly (its 5s timeout falls back to the shell PID), so nothing is broken
 * — but the helper's stderr is INHERITED from this process, so the stack trace
 * lands on our stderr and looks like our pipeline is failing. It also keeps the
 * event loop alive for the full 5s timeout, which is why callers end with
 * `process.exit()`.
 *
 * THE FIX: tell that one fork to use piped stdio instead of inherited. The IPC
 * channel that node-pty actually listens on is untouched, so its logic runs
 * exactly as before — the helper's stderr just never reaches ours. Every other
 * `child_process.fork` in the process is passed through untouched.
 *
 * Import this module before spawning any pty. It patches a shared module
 * singleton, which is the same object node-pty's `require('child_process')`
 * returns, so the patch is visible to node-pty.
 */
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const childProcess = require('node:child_process');

const CONSOLE_LIST_AGENT = 'conpty_console_list_agent';

const originalFork = childProcess.fork;

childProcess.fork = function patchedFork(modulePath, args, options) {
  const isConsoleListAgent =
    typeof modulePath === 'string' && modulePath.includes(CONSOLE_LIST_AGENT);
  if (!isConsoleListAgent) {
    return originalFork.call(this, modulePath, args, options);
  }
  // silent: pipe stdio instead of inheriting it.
  const child = originalFork.call(this, modulePath, args, { ...(options ?? {}), silent: true });
  // Drain the pipes so the helper can never block on a full buffer, and swallow
  // its 'error' — we only care that node-pty's fallback behaves normally.
  child.stdout?.resume();
  child.stderr?.resume();
  child.on('error', () => {});
  return child;
};

export const consoleListAgentSuppressed = true;
