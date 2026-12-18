import { expect } from 'chai';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { execFileSync, spawnSync } from 'child_process';
import { pathToFileURL } from 'url';

const templates = path.resolve('.github/skills/proof-video/templates');
const hasFfmpeg = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status === 0;
const ffmpeg = (args: string[]): void => { execFileSync('ffmpeg', ['-v', 'error', '-y', ...args]); };
const node = (args: string[], cwd: string) => spawnSync(process.execPath, args, { cwd, encoding: 'utf8' });

describe('proof-video checks on synthetic videos', function () {
  this.timeout(60000);
  let directory = '';
  before(function () { if (!hasFfmpeg) this.skip(); });
  beforeEach(() => { directory = fs.mkdtempSync(path.join(os.tmpdir(), 'deckpilot-checks-')); });
  afterEach(() => { if (directory) fs.rmSync(directory, { recursive: true, force: true }); });

  it('counts a colour by its tint, not the grey around it, and accepts declared windows', () => {
    // VS Code's #1f1f1f editor grey; a #2a2614 box (20,000 px) from 2 s to 4 s.
    fs.mkdirSync(path.join(directory, 'proof'));
    fs.mkdirSync(path.join(directory, 'segments', 'seg-01-demo'), { recursive: true });
    ffmpeg(['-f', 'lavfi', '-i', 'color=c=0x1f1f1f:s=480x270:r=30:d=6', '-vf',
      "drawbox=x=40:y=40:w=200:h=100:color=0x2a2614:t=fill:enable='between(t,2,4)'",
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', path.join(directory, 'proof', 'proof.mp4')]);
    fs.writeFileSync(path.join(directory, 'proof', 'render-report.json'), JSON.stringify({
      segments: [{ id: 'seg-01-demo', kind: 'playwright demo', startMs: 0, durationMs: 6000 }],
      capture: [{ id: 'seg-01-demo', type: 'demo', package: 'segments/seg-01-demo' }],
    }));
    const check = () => node([path.join(templates, 'check-frames.mjs'), '--color', '2a2614'], directory);

    const shown = check();
    expect(shown.status, shown.stdout).to.equal(1);
    expect(shown.stdout).to.match(/FAIL: \d+ frame\(s\) over the limit/);

    fs.writeFileSync(path.join(directory, 'segments', 'seg-01-demo', 'report.json'),
      JSON.stringify({ facts: { frameCheckAllowSec: [[2, 4]] } }));
    const declared = check();
    expect(declared.status, declared.stdout).to.equal(0);
    expect(declared.stdout).to.match(/shown on purpose 1\.70-4\.80 s: \d+ frames, max \d{5} px/);
    expect(Number(/ max (\d+) px;/.exec(declared.stdout)?.[1])).to.be.below(100);
  });

  it('finds the first frame of the red calibration marker within the searched time', () => {
    const video = path.join(directory, 'marker.mp4');
    ffmpeg(['-f', 'lavfi', '-i', 'color=c=0x1f1f1f:s=320x180:r=25:d=3', '-vf',
      "drawbox=x=0:y=0:w=iw:h=ih:color=red:t=fill:enable='between(t,1.2,1.9)'",
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', video]);
    const url = pathToFileURL(path.join(templates, 'vscode.mjs')).href;
    const result = node(['--input-type=module', '-e', `import { firstRedFrameSec } from ${JSON.stringify(url)};
      console.log(JSON.stringify([firstRedFrameSec(${JSON.stringify(video)}, 3), firstRedFrameSec(${JSON.stringify(video)}, 1)]));`], directory);
    expect(result.status, result.stderr).to.equal(0);
    const [found, beforeMarker] = JSON.parse(result.stdout);
    expect(found).to.be.closeTo(1.2, 0.05);
    expect(beforeMarker).to.equal(null);
  });

  it('adds contact-sheet frames only for requested action beats', () => {
    const video = path.join(directory, 'proof.mp4');
    const srt = path.join(directory, 'proof.srt');
    ffmpeg(['-f', 'lavfi', '-i', 'testsrc=s=640x360:r=30:d=4', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', video]);
    fs.writeFileSync(srt, '1\n00:00:00,000 --> 00:00:01,500\nFirst caption.\n\n2\n00:00:02,000 --> 00:00:03,500\nSecond caption.\n');
    const sheets = (extra: string[]) => node([path.join(templates, 'contact-sheets.mjs'), '--video', video, '--srt', srt,
      '--out', path.join(directory, 'frames'), ...extra], directory);

    const captionsOnly = sheets([]);
    expect(captionsOnly.status, captionsOnly.stderr).to.equal(0);
    expect(captionsOnly.stdout).to.match(/2 frames \(2 captions, 0 beats\), 1 sheets/);
    const withBeat = sheets(['--at', '3.8']);
    expect(withBeat.status, withBeat.stderr).to.equal(0);
    expect(withBeat.stdout).to.match(/3 frames \(2 captions, 1 beats\), 1 sheets/);
    expect(fs.existsSync(path.join(directory, 'frames', 'sheet-1.png'))).to.equal(true);
  });
});
