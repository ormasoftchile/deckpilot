/**
 * diag-pty.mjs — feasibility check: does srt-dubber's real FTXUI TUI render
 * through a ConPTY (node-pty)? Captures raw output bytes and prints them with
 * ANSI stripped so the screen content can be read.
 */
// Must load before node-pty: see ./lib/quiet-conpty.mjs.
import './lib/quiet-conpty.mjs';
import pty from 'node-pty';
import { promises as fs } from 'node:fs';

const exe = 'P:\\Projects\\srt-dubber\\build\\Release\\srt-dubber.exe';
const fixtures = 'P:\\Projects\\srt-dubber\\tests\\fixtures';
const work = 'P:\\Projects\\deckpilot\\proof\\.pty-test';
await fs.rm(work, { recursive: true, force: true });
await fs.mkdir(work, { recursive: true });
await fs.copyFile(`${fixtures}\\minimal.srt`, `${work}\\demo.srt`);

const term = pty.spawn(exe, ['demo.srt'], {
  name: 'xterm-256color',
  cols: 120,
  rows: 35,
  cwd: work,
  env: { ...process.env, SRT_COUNTDOWN_MS: '0' },
});

let out = '';
term.onData((d) => { out += d; });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await sleep(2500);
// press 'q' to quit the session screen
term.write('q');
await sleep(1200);
try { term.kill(); } catch {}

await fs.writeFile(`${work}\\raw-output.txt`, out, 'utf8');

// crude ANSI strip for readability
const stripped = out
  .replace(/\x1b\][^\x07\x1b]*(\x07|\x1b\\)/g, '') // OSC
  .replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '')           // CSI
  .replace(/\x1b[()][0-9A-Za-z]/g, '')              // charset
  .replace(/\x1b[=>]/g, '')
  .replace(/\r/g, '')
  .replace(/\n{3,}/g, '\n\n');
console.log('--- stripped TUI output (last 3000 chars) ---');
console.log(stripped.slice(-3000));
console.log('--- bytes captured:', out.length, '---');
