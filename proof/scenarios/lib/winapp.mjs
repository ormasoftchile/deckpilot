/**
 * `winapp ui` driver — Windows UI Automation for native GUI apps.
 *
 * Wraps Microsoft's WinApp CLI (`winget install Microsoft.winappcli`). This is
 * the missing half of the native demo path: the harness can point at a native
 * window (highlight-cli) and record it, but it could not DRIVE one or verify
 * that an action did anything.
 *
 * Design rule, and the reason this module exists at all:
 *
 *     AN ACTION AND ITS EXPECTED EFFECT ARE ONE PRIMITIVE.
 *
 * Bare "click" is not exposed at the harness level. `actAndVerify` performs the
 * input AND blocks until the expected app-level state is observed, then reads it
 * back. Sending input and hoping is how you get a demo that plays correctly and
 * proves nothing.
 *
 * Verified behaviour (v0.8.0, run against real apps before writing this):
 *   - selector comes BEFORE options: `winapp ui invoke <sel> -a <app> --json`
 *   - `wait-for` blocks and reports `Element found with value=... after Nms`
 *   - timeout exits 1 with `[ERROR] ... after Nms`
 *   - `get-value` returns the app's own text, not what we typed
 *   - a selector that matches nothing fails immediately (`element_not_found`)
 *   - input verbs need an interactive desktop (`no_interactive_desktop`);
 *     the UIA verbs (invoke, set-value, get-value, wait-for) work headless
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const WINAPP = process.env.WINAPP_EXE ?? 'winapp';

/** How long a single winapp call may take before we call it stuck. */
const CALL_TIMEOUT_MS = 30_000;

/**
 * Build `winapp ui <verb>` argv. PURE — unit-testable without winapp installed.
 *
 * Ordering matters: the selector is a positional that must precede the options.
 */
export function winappArgs(verb, { selector, value, window, json = true, extra = [] } = {}) {
  const args = ['ui', verb];
  if (selector !== undefined && selector !== null && selector !== '') {
    args.push(String(selector));
  }
  // Positional values go immediately after the selector, BEFORE any option, so
  // a value beginning with '-' cannot be mistaken for a flag.
  if (value !== undefined && value !== null) args.push(String(value));
  if (window !== undefined && window !== null && window !== '') {
    args.push('-a', String(window));
  }
  if (json) args.push('--json');
  args.push(...extra.map(String));
  return args;
}

/** Options for `wait-for`, expressed declaratively rather than as raw strings. */
export function waitArgs({ expect, timeoutMs = 8000, contains = false, property, root, type } = {}) {
  const extra = ['--timeout', String(Math.max(0, Math.round(timeoutMs)))];
  if (expect?.gone) extra.push('--gone');
  if (expect?.value !== undefined) extra.push('--value', String(expect.value));
  if (contains) extra.push('--contains');
  if (property) extra.push('--property', String(property));
  if (root) extra.push('--root', String(root));
  if (type) extra.push('--type', String(type));
  return extra;
}

/**
 * Run winapp and return parsed output. Fails loud and informatively.
 */
export async function runWinapp(verb, opts = {}) {
  const args = winappArgs(verb, opts);
  let stdout = '';
  let stderr = '';
  try {
    const r = await execFileAsync(WINAPP, args, {
      windowsHide: true,
      maxBuffer: 8 * 1024 * 1024,
      timeout: CALL_TIMEOUT_MS,
    });
    stdout = r.stdout;
    stderr = r.stderr;
    return { ok: true, code: 0, stdout, stderr, json: tryJson(stdout), args };
  } catch (err) {
    stdout = err.stdout ?? '';
    stderr = err.stderr ?? '';
    const code = err.code ?? -1;
    if (code === 'ENOENT') {
      throw new Error(
        `winapp not found (looked for ${JSON.stringify(WINAPP)}). ` +
          'Install it with: winget install Microsoft.winappcli',
      );
    }
    return {
      ok: false,
      code,
      stdout,
      stderr,
      json: tryJson(stdout),
      message: (stderr || stdout || err.message).toString().trim(),
      args,
    };
  }
}

function tryJson(text) {
  const s = String(text ?? '').trim();
  if (!s.startsWith('{') && !s.startsWith('[')) return null;
  try { return JSON.parse(s); } catch { return null; }
}

/**
 * Read an element's value/properties — the app's OWN state, not what we typed.
 */
export async function readElement({ selector, window, property }) {
  const verb = property ? 'get-property' : 'get-value';
  const extra = property ? ['--property', String(property)] : [];
  const r = await runWinapp(verb, { selector, window, extra });
  if (!r.ok) {
    throw new Error(`winapp ${verb} '${selector}' failed (exit ${r.code}): ${r.message}`);
  }
  return r.json ?? { raw: r.stdout.trim() };
}

/**
 * Block until an element appears / disappears / reaches a value.
 * Returns how long it took, so the caller can record the observed effect.
 */
export async function waitFor({ selector, window, expect, timeoutMs, contains, property, root, type }) {
  const r = await runWinapp('wait-for', {
    selector,
    window,
    extra: waitArgs({ expect, timeoutMs, contains, property, root, type }),
    json: true,
  });
  return r;
}

/** Does an element exist right now? Never throws — this is a probe. */
export async function exists({ selector, window, root, type }) {
  const r = await runWinapp('search', {
    selector,
    window,
    extra: [...(root ? ['--root', root] : []), ...(type ? ['--type', type] : [])],
  });
  return { exists: r.ok, code: r.code, detail: r.ok ? r.stdout.trim() : r.message };
}

/**
 * Perform an action against a resolved element.
 *
 * `action` is exactly one of: `invoke` | `click` | `setValue` | `sendKeys`.
 * This is deliberately NOT the thing you call directly — use `actAndVerify`,
 * which wraps it with the expected effect.
 */
export async function performAction({ selector, window, action }) {
  const kind = Object.keys(action ?? {})[0];
  switch (kind) {
    case 'invoke':
      return runWinapp('invoke', { selector: action.invoke ?? selector, window });
    case 'click':
      return runWinapp('click', { selector: action.click ?? selector, window });
    case 'setValue':
      // The text is a positional value, not an option — see winappArgs.
      return runWinapp('set-value', {
        selector: action.setValue[0] ?? selector,
        value: action.setValue[1] ?? '',
        window,
      });
    case 'sendKeys':
      return runWinapp('send-keys', {
        selector: action.sendKeys[0] ?? selector,
        value: action.sendKeys[1] ?? '',
        window,
        json: false,
      });
    default:
      throw new Error(`performAction: unknown action ${JSON.stringify(action)}`);
  }
}

/**
 * THE primitive: perform an action and verify its expected effect at the app
 * level. Returns a result the caller can turn into an assertion — it never
 * reports success without having observed the effect.
 *
 * @param {object} o
 * @param {string} o.name       assertion name (mirrors expectTerm/checkTrue)
 * @param {string} o.window     -a target (process name / title / PID)
 * @param {object} o.action     { invoke } | { click } | { setValue: [sel, text] } | { sendKeys: [sel, keys] }
 * @param {object} o.expect     { value, toBe, contains? } | { appears } | { gone }
 * @param {boolean} [o.notAlready] fail if the expectation already holds before acting
 * @param {number} [o.timeoutMs=8000]
 */
export async function actAndVerify({ name, window, action, expect, notAlready = false, timeoutMs = 8000 }) {
  const started = Date.now();
  const record = (passed, detail, observed) => ({
    name, passed, expected: describeExpect(expect), actual: observed, detail,
  });

  // 1. Precondition: a stale post-condition would make the action look like
  //    success while doing nothing at all.
  if (notAlready) {
    const before = await readExpectation({ window, expect });
    if (before.satisfied) {
      return record(false,
        'precondition failed: the expected state ALREADY held before the action, ' +
        'so the action cannot be credited with producing it',
        before.observed);
    }
  }

  // 2. Perform the action.
  const acted = await performAction({ window, action });
  if (!acted.ok) {
    return record(false, `action failed (exit ${acted.code}): ${acted.message}`, acted.message);
  }

  // 3. Block until the effect is observed.
  const selector = expectSelector(expect);
  const waited = await waitFor({
    selector,
    window,
    expect: { value: expect.toBe, gone: expect.gone },
    contains: expect.contains,
    property: expect.property,
    timeoutMs,
  });

  // 4. READ IT BACK. The assertion must contain what the app says, not what we
  //    sent it.
  let observed = waited.message;
  try {
    const read = await readElement({ selector, window, property: expect.property });
    observed = JSON.stringify(read);
  } catch { /* keep the wait message if the read-back fails */ }

  return record(waited.ok, `after ${Date.now() - started}ms`, observed);
}

function describeExpect(expect) {
  const el = expectSelector(expect);
  if (expect?.toBe !== undefined) {
    return `value of '${el}' ${expect.contains ? 'contains' : 'is'} ${JSON.stringify(expect.toBe)}`;
  }
  if (expect?.gone) return `'${el}' gone`;
  return `'${el}' appears`;
}

/**
 * The element an expectation is about.
 *
 * NOTE: deliberately `element`, not `value`. `expect.value` reads as "the value
 * to match", and probing for a field called `valueOf` on an object returns the
 * built-in Object.prototype.valueOf method — which is exactly how this once
 * produced a selector of "function valueOf() { [native code] }".
 */
function expectSelector(expect) {
  return expect?.element ?? expect?.selector ?? '';
}

async function readExpectation({ window, expect }) {
  const selector = expectSelector(expect);
  if (expect?.toBe === undefined) {
    const e = await exists({ selector, window });
    return { satisfied: expect?.gone ? !e.exists : e.exists, observed: e.detail };
  }
  try {
    const v = await readElement({ selector, window, property: expect.property });
    const text = v.text ?? v.value ?? JSON.stringify(v);
    const satisfied = expect.contains ? String(text).includes(expect.toBe) : String(text) === expect.toBe;
    return { satisfied, observed: text };
  } catch (err) {
    return { satisfied: false, observed: String(err.message) };
  }
}
