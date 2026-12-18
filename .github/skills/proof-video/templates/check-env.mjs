/**
 * check-env.mjs — "what do I need to install?"
 *
 * Dependency-free (node builtins only) so it runs before anything is set up.
 * Reports every capability of the proof-video stack and prints the exact
 * install command for whatever is missing. Exit 0 when the required set is
 * present; exit 1 otherwise.
 *
 *   node check-env.mjs           # human report
 *   node check-env.mjs --json    # machine-readable
 *
 * Copy into <target-repo>/proof/ alongside build.mjs.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, delimiter } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const here = dirname(fileURLToPath(import.meta.url));
const json = process.argv.includes('--json');
const require = createRequire(import.meta.url);

const results = [];

function probe(name, { required, how, run }) {
  let ok = false;
  let detail = '';
  try {
    const out = run();
    ok = out.ok;
    detail = out.detail ?? '';
  } catch (err) {
    detail = String(err.message ?? err).split('\n')[0];
  }
  results.push({ name, required, ok, detail, how });
}

const tryExec = (cmd, args) => {
  // stdio must be piped: with the default inheritance a missing binary makes
  // the shell print "not recognized" straight to the report.
  const out = execFileSync(cmd, args, {
    encoding: 'utf8',
    windowsHide: true,
    shell: process.platform === 'win32' && cmd !== process.execPath,
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 5000,
  });
  return out.trim();
};

// ── required ────────────────────────────────────────────────────────────────
probe('node >= 20', {
  required: true,
  how: 'install Node 20+ (nvm install 20, or the Windows installer)',
  run: () => {
    const major = Number(process.versions.node.split('.')[0]);
    return { ok: major >= 20, detail: process.versions.node };
  },
});

probe('git', {
  required: true,
  how: 'winget install Git.Git   |   apt-get install git',
  run: () => ({ ok: !!tryExec('git', ['--version']), detail: tryExec('git', ['--version']) }),
});

probe('ffmpeg + ffprobe', {
  required: true,
  how: 'winget install Gyan.FFmpeg   |   apt-get install ffmpeg   |   brew install ffmpeg',
  run: () => {
    const a = tryExec('ffmpeg', ['-version']).split('\n')[0];
    const b = tryExec('ffprobe', ['-version']).split('\n')[0];
    return { ok: !!a && !!b, detail: a.slice(0, 60) };
  },
});

probe('playwright (chromium)', {
  required: true,
  how: 'npm i -D playwright && npx playwright install chromium',
  run: () => {
    // Resolvable from the proof workspace, or already on the module path.
    const p = join(here, 'node_modules', 'playwright');
    if (!existsSync(p)) return { ok: false, detail: 'not installed' };
    return { ok: true, detail: JSON.parse(readFileSync(join(p, 'package.json'), 'utf8')).version };
  },
});

probe('js-yaml (storyboard pacing)', {
  required: true,
  how: 'npm i -D js-yaml',
  run: () => ({ ok: true, detail: require.resolve('js-yaml') }),
});

// ── optional capabilities ───────────────────────────────────────────────────
probe('deckpilot CLI (compose)', {
  required: true,
  how: 'npm i -D @cristianormazabal/deckpilot-cli   |   use the repo: node <repo>/packages/cli/bin/deckpilot.js',
  run: () => {
    const candidates = [];
    if (process.env.DECKPILOT_CLI) candidates.push(() => execFileSync(`${process.env.DECKPILOT_CLI} --version`,
      { shell: true, encoding: 'utf8', windowsHide: true, timeout: 5000, stdio: ['ignore', 'pipe', 'pipe'] }).trim());
    try {
      const metadata = require.resolve('@cristianormazabal/deckpilot-cli/package.json');
      candidates.push(() => tryExec(process.execPath, [join(dirname(metadata), 'bin', 'deckpilot.js'), '--version']));
    } catch {
      try {
        const entry = require.resolve('@cristianormazabal/deckpilot-cli');
        candidates.push(() => tryExec(process.execPath, [join(dirname(entry), '..', 'bin', 'deckpilot.js'), '--version']));
      } catch { /* try PATH below */ }
    }
    candidates.push(() => tryExec('deckpilot', ['--version']));
    for (const candidate of candidates) {
      try {
        const version = candidate();
        if (/^\d+\.\d+\.\d+(?:[-+][\w.-]+)?$/.test(version)) return { ok: true, detail: version };
      } catch { /* try the next executable */ }
    }
    return { ok: false, detail: 'no runnable CLI in DECKPILOT_CLI, local dependencies, or PATH' };
  },
});

probe('winapp (native GUI apps)', {
  required: false,
  how: 'winget install Microsoft.winappcli',
  run: () => ({ ok: !!tryExec('winapp', ['--version']), detail: tryExec('winapp', ['--version']).split('\n').pop() }),
});

probe('node-pty + xterm (terminal/TUI apps)', {
  required: false,
  how: 'npm i node-pty ws @xterm/xterm @xterm/addon-fit',
  run: () => {
    const missing = ['node-pty', 'ws', '@xterm/xterm'].filter(
      (m) => !existsSync(join(here, 'node_modules', m)),
    );
    return { ok: missing.length === 0, detail: missing.length ? `missing: ${missing.join(', ')}` : 'present' };
  },
});

probe('highlight-cli (live overlays)', {
  required: false,
  how: 'build <path-to>/highlighter-cli, or skip it — highlights are drawn at compose time',
  run: () => {
    const p = process.env.WINHIGHLIGHT_EXE ?? 'highlight-cli';
    try {
      return { ok: !!tryExec(p, ['--help']), detail: p };
    } catch {
      return { ok: false, detail: 'not on PATH' };
    }
  },
});

// An executable on PATH (with PATHEXT on Windows), found without running anything.
const onPath = (name) => {
  const extensions = process.platform === 'win32' ? (process.env.PATHEXT ?? '.EXE;.CMD;.BAT').split(';').filter(Boolean) : [''];
  for (const dir of (process.env.PATH ?? '').split(delimiter).filter(Boolean)) {
    for (const extension of extensions) if (existsSync(join(dir, name + extension))) return join(dir, name + extension);
  }
  return null;
};

probe('VS Code (extension demos)', {
  required: false,
  how: 'install VS Code, or set VSCODE_EXE, or npm i -D @vscode/test-electron (downloads it; use xvfb-run on Linux CI)',
  run: () => {
    if (process.env.VSCODE_EXE) return { ok: existsSync(process.env.VSCODE_EXE), detail: `VSCODE_EXE=${process.env.VSCODE_EXE}` };
    // The same locations templates/vscode.mjs looks in.
    const installed = (process.platform === 'win32'
      ? [join(process.env.LOCALAPPDATA ?? '', 'Programs', 'Microsoft VS Code', 'Code.exe'),
        join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Microsoft VS Code', 'Code.exe')]
      : process.platform === 'darwin'
        ? ['/Applications/Visual Studio Code.app/Contents/MacOS/Electron']
        : ['/usr/share/code/code', '/snap/code/current/usr/share/code/code']).find((file) => existsSync(file));
    if (installed) return { ok: true, detail: installed };
    try {
      return { ok: true, detail: `downloaded on first use by ${require.resolve('@vscode/test-electron')}` };
    } catch {
      return { ok: false, detail: 'not installed' };
    }
  },
});

probe('srt-dubber (check-dub)', {
  required: false,
  how: 'build https://github.com/ormasoftchile/srt-dubber and set SRT_DUBBER_PATH, or put srt-dubber on PATH',
  run: () => {
    const file = process.env.SRT_DUBBER_PATH || onPath('srt-dubber');
    return { ok: !!file && existsSync(file), detail: file ?? 'not on PATH' };
  },
});

// ── report ──────────────────────────────────────────────────────────────────
const missingReq = results.filter((r) => r.required && !r.ok);
const missingOpt = results.filter((r) => !r.required && !r.ok);

if (json) {
  console.log(JSON.stringify({ results, ok: missingReq.length === 0 }, null, 2));
} else {
  for (const r of results) {
    const tag = r.ok ? 'ok  ' : r.required ? 'MISS' : 'opt ';
    console.log(`${tag} ${r.name.padEnd(34)} ${r.detail}`);
    if (!r.ok) console.log(`     install: ${r.how}`);
  }
  console.log('');
  if (missingReq.length) {
    console.log(`REQUIRED MISSING (${missingReq.length}): ${missingReq.map((r) => r.name).join(', ')}`);
    console.log('Fix those first - the pipeline cannot run without them.');
  } else {
    console.log('Required dependencies are present.');
  }
  if (missingOpt.length) {
    console.log(`Optional absent: ${missingOpt.map((r) => r.name).join(', ')} - only needed for those surfaces.`);
  }
}

process.exit(missingReq.length === 0 ? 0 : 1);
