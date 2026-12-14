/**
 * term.mjs — browser terminal bridge for recording native TUI applications
 * with Playwright.
 *
 * WHY: srt-dubber is a native FTXUI terminal app with no web UI, so Playwright
 * cannot attach to it directly. This bridge runs the REAL binary under a real
 * ConPTY (node-pty) and renders its genuine ANSI output through xterm.js (the
 * same terminal emulator VS Code uses) in a plain page. Playwright then drives
 * the page with real keystrokes and records it. Nothing is simulated: every
 * pixel of application output comes from the real process; assertions read the
 * xterm buffer (what the app actually drew) plus real files on disk.
 */
import http from 'node:http';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
// Must load before node-pty: suppresses the noisy ConPTY teardown helper.
// See ./quiet-conpty.mjs for the full story.
import './quiet-conpty.mjs';
import pty from 'node-pty';

const here = path.dirname(fileURLToPath(import.meta.url));
const proofRoot = path.resolve(here, '..', '..');
const xtermRoot = path.join(proofRoot, 'node_modules', '@xterm', 'xterm');
const fitRoot = path.join(proofRoot, 'node_modules', '@xterm', 'addon-fit');

const PAGE = (fontSize) => `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<link rel="stylesheet" href="/xterm.css">
<style>
  html, body { margin: 0; padding: 0; background: #0c0c0c; height: 100vh; overflow: hidden;
    font-family: Consolas, 'Cascadia Mono', monospace; }
  #bar { height: 44px; background: #161616; color: #9aa0a6; display: flex; align-items: center;
    padding: 0 18px; font-size: 17px; letter-spacing: .3px; border-bottom: 1px solid #2a2a2a; }
  #bar b { color: #e8eaed; font-weight: 600; }
  #term { padding: 8px 10px; box-sizing: border-box; height: calc(100vh - 44px); }
  .xterm { height: 100%; }
  /* Keystroke highlight (the keyboard-driven equivalent of a mouse overlay). */
  #keys { position: fixed; top: 56px; right: 18px; display: flex; flex-direction: column;
    gap: 8px; z-index: 10; align-items: flex-end; }
  #keys kbd { background: rgba(28, 32, 44, .92); color: #7ec8ff; border: 1px solid #3a4666;
    border-radius: 8px; padding: 6px 14px; font: 600 17px Consolas, monospace;
    box-shadow: 0 3px 10px rgba(0,0,0,.45); animation: pop .18s ease-out; }
  @keyframes pop { from { transform: scale(.85); opacity: 0; } to { transform: scale(1); opacity: 1; } }
</style>
</head>
<body>
  <div id="bar"><b>srt-dubber</b>&nbsp;— voice-over session</div>
  <div id="term"></div>
  <div id="keys"></div>
  <script src="/xterm.js"></script>
  <script src="/xterm-addon-fit.js"></script>
  <script>
    const term = new Terminal({ fontSize: ${fontSize}, fontFamily: "Consolas, 'Cascadia Mono', monospace",
      cursorBlink: true, theme: { background: '#0c0c0c', foreground: '#e6e6e6', cursor: '#7ec8ff' },
      scrollback: 2000, convertEol: false });
    window.term = term;
    const fit = new FitAddon.FitAddon();
    term.loadAddon(fit);
    term.open(document.getElementById('term'));
    fit.fit();
    window.__fit = () => fit.fit();

    // Full terminal screen text — what the app actually drew.
    window.__termText = () => {
      const buf = term.buffer.active;
      const lines = [];
      for (let i = 0; i < buf.length; i++) lines.push((buf.getLine(i) || { translateToString: () => '' }).translateToString());
      return lines.join('\\n');
    };

    // Keystroke overlay: shows each key as it is typed (highlighting actions).
    const keys = document.getElementById('keys');
    document.addEventListener('keydown', (e) => {
      const el = document.createElement('kbd');
      let label = e.key;
      if (label === ' ') label = 'Space';
      else if (label === 'Enter') label = 'Enter ⏎';
      else if (label.length === 1) label = e.key.toUpperCase();
      el.textContent = label;
      keys.appendChild(el);
      setTimeout(() => el.remove(), 900);
    }, true);

    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(proto + '://' + location.host + '/ws');
    ws.onmessage = (e) => term.write(typeof e.data === 'string' ? e.data : new Uint8Array(e.data));
    term.onData((d) => ws.send(d));
    term.onResize(({ cols, rows }) => ws.send(JSON.stringify({ type: 'resize', cols, rows })));
    window.addEventListener('resize', () => { fit.fit(); });
    ws.onopen = () => { fit.fit(); ws.send(JSON.stringify({ type: 'resize', cols: term.cols, rows: term.rows })); };
  </script>
</body>
</html>`;

/**
 * Start a terminal bridge running one command under a ConPTY.
 * @returns {Promise<{ origin: string, pageUrl: string, close: () => Promise<void> }>}
 */
export async function startTerm({ cmd, args = [], cwd, env = {}, fontSize = 22 }) {
  const server = http.createServer(async (req, res) => {
    const url = (req.url ?? '/').split('?')[0];
    const routes = {
      '/': { body: PAGE(fontSize), type: 'text/html; charset=utf-8' },
      '/xterm.js': { file: path.join(xtermRoot, 'lib', 'xterm.js'), type: 'text/javascript' },
      '/xterm.css': { file: path.join(xtermRoot, 'css', 'xterm.css'), type: 'text/css' },
      '/xterm-addon-fit.js': { file: path.join(fitRoot, 'lib', 'addon-fit.js'), type: 'text/javascript' },
    };
    const route = routes[url];
    if (!route) { res.writeHead(404); res.end('not found'); return; }
    const body = route.body ?? await fs.readFile(route.file).catch(() => null);
    if (!body) { res.writeHead(404); res.end('not found'); return; }
    res.writeHead(200, { 'Content-Type': route.type, 'Cache-Control': 'no-store' });
    res.end(body);
  });

  const wss = new WebSocketServer({ server, path: '/ws' });
  let proc = null;
  let procExited = false;
  wss.on('connection', (ws) => {
    if (proc) { try { proc.kill(); } catch {} }
    proc = pty.spawn(cmd, args, {
      name: 'xterm-256color', cols: 140, rows: 36, cwd,
      env: { ...process.env, ...env },
    });
    procExited = false;
    proc.onExit(() => { procExited = true; });
    proc.onData((d) => { try { ws.send(d); } catch {} });
    ws.on('message', (m) => {
      const text = m.toString();
      if (text.startsWith('{')) {
        try {
          const msg = JSON.parse(text);
          if (msg.type === 'resize') { proc?.resize(Math.max(20, msg.cols | 0), Math.max(5, msg.rows | 0)); return; }
        } catch {}
      }
      proc?.write(text);
    });
    ws.on('close', () => {
      // Killing an already-exited ConPTY shell makes node-pty spawn a console
      // agent that errors ("AttachConsole failed") on our stderr. That output is
      // now suppressed by ./quiet-conpty.mjs; we still skip the kill when the
      // process is gone because there is nothing to clean up.
      if (!procExited) { try { proc?.kill(); } catch {} }
      proc = null;
    });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  return {
    origin: `http://127.0.0.1:${port}`,
    pageUrl: `http://127.0.0.1:${port}/`,
    close: () => new Promise((resolve) => {
      if (!procExited) { try { proc?.kill(); } catch {} }
      wss.close();
      server.close(() => resolve());
    }),
  };
}
