import { expect } from 'chai';
import { measureNarration, measureSlideNarration } from '../../../packages/render/src/narration';
import { captionsToCues, validateManifest } from '../../../packages/render/src/storyboard';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const text = (words: number): string => Array(words).fill('word').join(' ');
const harnessUrl = pathToFileURL(resolve('.github/skills/proof-video/templates/harness.mjs')).href;
const runHarness = (script: string): void => {
  execFileSync(process.execPath, ['--input-type=module', '-e',
    `import assert from 'node:assert/strict'; import { ScenarioRunner, cuesFromEvents } from ${JSON.stringify(harnessUrl)}; ${script}`,
  ], { encoding: 'utf8' });
};

describe('render narration fitness', () => {
  it('uses the 2.3 words/sec rate and only the dubber 8% allowance', () => {
    const [short, enough] = measureNarration([
      { startMs: 0, endMs: 7900, text: text(20) },
      { startMs: 8000, endMs: 16100, text: text(20) },
    ]);
    expect(short.spokenSec).to.be.closeTo(20 / 2.3, 0.00001);
    expect(short.minimumSec).to.be.closeTo(20 / 2.3 / 1.08, 0.00001);
    expect(short.pass).to.equal(false);
    expect(enough.pass).to.equal(true);
  });

  it('requires full speech time plus reveal time on slides', () => {
    const short = measureSlideNarration({ texts: [text(15), text(15)], durationSec: 13, revealSec: 0.5 });
    const enough = measureSlideNarration({ texts: [text(30)], durationSec: 13.6, revealSec: 0.5 });
    expect(short.requiredSec).to.be.closeTo(30 / 2.3 + 0.5, 0.00001);
    expect(short.pass).to.equal(false);
    expect(enough.pass).to.equal(true);
  });

  it('supports a custom positive finite storyboard narration rate', () => {
    expect(measureNarration([{ startMs: 0, endMs: 10000, text: text(20) }], 1)[0].pass).to.equal(false);
    for (const rate of [0, -1, NaN, Infinity, 'fast']) {
      expect(validateManifest({ meta: { title: 'Demo', narration_words_per_second: rate }, segments: [
        { id: 'demo', type: 'demo', package: 'demo' },
      ] }).join(' ')).to.include('narration_words_per_second');
    }
  });
});

describe('storyboard caption boundaries', () => {
  it('does not lengthen a short cue across the next caption', () => {
    const cues = captionsToCues([{ at: 0, text: text(20) }, { at: 1, text: 'Next step' }], 10000);
    expect(cues[0].endMs).to.equal(750);
    expect(cues[0].endMs).to.be.lessThan(cues[1].startMs);
    expect(measureNarration(cues)[0].pass).to.equal(false);
  });
});

describe('recording narration pacing', function () {
  this.timeout(30000);

  it('places automatic labels inside the viewport and off other highlighted boxes', () => {
    runHarness(`
      const { placeHighlightLabel } = await import(${JSON.stringify(harnessUrl)});
      const viewport = { width: 300, height: 200 };
      const label = { width: 100, height: 28 };
      for (const box of [{ x: 2, y: 2, width: 60, height: 30 }, { x: 260, y: 170, width: 30, height: 20 }]) {
        const obstacles = [{ x: 70, y: 0, width: 200, height: 80 }, { x: 180, y: 140, width: 80, height: 50 }];
        const point = placeHighlightLabel({ box, label, viewport, obstacles, position: 'auto' });
        assert.ok(point);
        assert.ok(point.x >= 0 && point.y >= 0 && point.x + label.width <= viewport.width && point.y + label.height <= viewport.height);
        for (const other of obstacles) assert.ok(point.x + label.width <= other.x || point.x >= other.x + other.width || point.y + label.height <= other.y || point.y >= other.y + other.height);
      }
      const box = { x: 20, y: 20, width: 100, height: 50 };
      assert.equal(placeHighlightLabel({ box, label, viewport, position: 'inside' }).y, 28);
      assert.equal(placeHighlightLabel({ box, label, viewport, position: 'below' }).y, 78);
    `);
  });

  it('starts a segment clock after readiness without losing caption alignment', () => {
    runHarness(`
      let now = 1000;
      const recorder = new ScenarioRunner({ id: 'ready', rootDir: '.', clock: { now: () => now, sleep: async ms => { now += ms; } } });
      recorder.t0 = now;
      recorder.page = {};
      now = 4000;
      await recorder.startClock();
      recorder.cap('Ready for the first demonstration');
      await recorder._waitForNarration();
      assert.equal(recorder.t0, 4000);
      assert.equal(recorder.captionEvents[0].atMs, 0);
      assert.equal(recorder.trimStartMs, 2880);
      await assert.rejects(() => recorder.startClock(), /before.*caption|already/i);
    `);
  });

  it('does not create video files in verify-only mode', () => {
    runHarness(`
      const fs = await import('node:fs/promises');
      const { tmpdir } = await import('node:os');
      const { join } = await import('node:path');
      const root = await fs.mkdtemp(join(tmpdir(), 'verify-recording-'));
      const recorder = new ScenarioRunner({ id: 'verify', rootDir: root });
      recorder.verifyOnly = true;
      recorder.clearNative = async () => {};
      try {
        const page = await recorder.launch({ url: 'data:text/html,<h1>Ready</h1>' });
        const recorded = page.video() !== null;
        await recorder.finish();
        assert.equal(recorded, false);
        assert.equal((await fs.readdir(recorder.segDir)).some(name => /\\.(webm|mp4)$/.test(name)), false);
      } finally {
        await recorder.context?.close().catch(() => {});
        await recorder.browser?.close();
        await fs.rm(root, { recursive: true, force: true });
      }
    `);
  });

  it('runs setup before the first request with context storage options applied', () => {
    runHarness(`
      const fs = await import('node:fs/promises');
      const { tmpdir } = await import('node:os');
      const { join } = await import('node:path');
      const root = await fs.mkdtemp(join(tmpdir(), 'setup-recording-'));
      const recorder = new ScenarioRunner({ id: 'setup', rootDir: root });
      recorder.verifyOnly = true;
      recorder.clearNative = async () => {};
      let requests = 0;
      try {
        const page = await recorder.launch({
          url: 'http://fixture.test/',
          contextOptions: { storageState: { cookies: [], origins: [{ origin: 'http://fixture.test', localStorage: [{ name: 'seed', value: 'ready' }] }] } },
          setup: async ({ page, context }) => {
            assert.equal(page.context(), context);
            await page.route('**/*', route => {
              requests++;
              return route.fulfill({ contentType: 'text/html', body: '<body><script>document.body.textContent=localStorage.getItem("seed")</script>' });
            });
          },
        });
        assert.equal(requests, 1);
        assert.equal(await page.locator('body').textContent(), 'ready');
        await recorder.finish();
      } finally {
        await recorder.context?.close().catch(() => {});
        await recorder.browser?.close();
        await fs.rm(root, { recursive: true, force: true });
      }
    `);
  });

  it('starts step actions with their caption and holds the following step for speech', () => {
    runHarness(`
      let now = 1000;
      const recorder = new ScenarioRunner({ id: 'steps', rootDir: '.', clock: { now: () => now, sleep: async ms => { now += ms; } } });
      recorder.t0 = now;
      const starts = [];
      const page = recorder._pacePage({ keyboard: { press: async () => { starts.push(now); } } });
      recorder.cap(${JSON.stringify(text(20))});
      await recorder.step('Open the next screen while explaining this action', async () => {
        await page.keyboard.press('Enter');
      });
      await recorder.step('The next step follows speech', async () => {
        await page.keyboard.press('Enter');
      });
      await recorder._waitForNarration();
      const events = recorder.captionEvents;
      assert.equal(events.length, 3);
      assert.ok(events[1].atMs - events[0].atMs >= 20000 / 2.3);
      assert.ok(events[2].atMs - events[1].atMs >= events[1].text.split(/\\s+/).length * 1000 / 2.3);
      starts.forEach((start, index) => assert.ok(Math.abs(start - recorder.t0 - events[index + 1].atMs) < 100));
      const cues = cuesFromEvents(events, now - recorder.t0);
      cues.forEach(cue => assert.ok(cue.endMs - cue.startMs >= cue.text.split(/\\s+/).length / 2.3 / 1.08 * 1000));
      assert.ok(cues[1].startMs - cues[0].endMs <= 250);
    `);
  });

  it('lets demo cues cover a twelve-second step without a five-second cap', () => {
    runHarness(`
      const cues = cuesFromEvents([{ atMs: 1000, text: 'first' }, { atMs: 13000, text: 'next' }], 20000);
      assert.equal(cues[0].endMs - cues[0].startMs, 11750);
      assert.equal(cues[1].endMs, 20000);
      assert.ok(cues[0].endMs <= cues[1].startMs);
    `);
  });

  it('paces raw locator actions, highlights, and captions with a fake clock', () => {
    runHarness(`
      let now = 1000;
      const clock = { now: () => now, sleep: async ms => { now += ms; } };
      const recorder = new ScenarioRunner({ id: 'paced', rootDir: '.', clock });
      recorder.t0 = now;
      const starts = [];
      const locator = { click: async () => { starts.push(now); } };
      recorder.page = recorder._pacePage({
        locator: () => locator,
        evaluate: async () => { starts.push(now); return { x: 1, y: 1, width: 10, height: 10 }; },
      });
      recorder.cap(${JSON.stringify(text(20))});
      await recorder.page.locator('#button').click();
      assert.ok(starts[0] - 1000 >= 20000 / 2.3);
      const next = now;
      recorder.cap(${JSON.stringify(text(20))});
      await recorder.highlight('#button', { hold: 0 });
      assert.ok(starts[1] - next >= 20000 / 2.3);
      recorder.cap(${JSON.stringify(text(20))});
      recorder.cap('result');
      await recorder._waitForNarration();
      const events = recorder.captionEvents;
      assert.ok(events[3].atMs - events[2].atMs >= 20000 / 2.3);
    `);
  });

  it('holds the final caption before recording stops', () => {
    runHarness(`
      const { mkdtemp, mkdir, rm } = await import('node:fs/promises');
      const { tmpdir } = await import('node:os');
      const { join } = await import('node:path');
      const root = await mkdtemp(join(tmpdir(), 'narration-finish-'));
      try {
        let now = 1000;
        const recorder = new ScenarioRunner({ id: 'last', rootDir: root, clock: { now: () => now, sleep: async ms => { now += ms; } } });
        recorder.verifyOnly = true;
        recorder.t0 = now;
        recorder.clearNative = async () => {};
        await mkdir(recorder.segDir, { recursive: true });
        recorder.cap(${JSON.stringify(text(20))});
        const report = await recorder.finish();
        assert.equal(report.recordingEndEpochMs, now);
        assert.ok(now - 1000 >= 20000 / 2.3);
        assert.ok(report.recordedSpanMs >= 20000 / 2.3);
      } finally { await rm(root, { recursive: true, force: true }); }
    `);
  });

  it('paces keyboard actions and locators returned in collections', () => {
    runHarness(`
      let now = 1000;
      const recorder = new ScenarioRunner({ id: 'collections', rootDir: '.', clock: { now: () => now, sleep: async ms => { now += ms; } } });
      const starts = [];
      const locator = { click: async () => { starts.push(now); }, all: async () => [locator] };
      const page = recorder._pacePage({ locator: () => locator, keyboard: { press: async () => { starts.push(now); } } });
      recorder.cap(${JSON.stringify(text(20))});
      await page.keyboard.press('Enter');
      assert.ok(starts[0] - 1000 >= 20000 / 2.3);
      const locators = await page.locator('button').all();
      const before = now;
      recorder.cap(${JSON.stringify(text(20))});
      await locators[0].click();
      assert.ok(starts[1] - before >= 20000 / 2.3);
    `);
  });

  it('propagates the YAML narration rate before the build template runs scenarios', () => {
    runHarness(`
      const fs = await import('node:fs/promises');
      const path = await import('node:path');
      const { execFileSync } = await import('node:child_process');
      const parent = path.resolve('test-results');
      await fs.mkdir(parent, { recursive: true });
      const directory = await fs.mkdtemp(path.join(parent, 'narration-config-'));
      try {
        await fs.copyFile(new URL('./build.mjs', ${JSON.stringify(harnessUrl)}), path.join(directory, 'build.mjs'));
        await fs.writeFile(path.join(directory, 'storyboard.yaml'), 'meta:\\n  title: Speech rate fixture\\n  narration_words_per_second: 1.5\\n');
        await fs.mkdir(path.join(directory, 'scenarios'));
        const scenario = 'export async function run() { if (process.env.DECKPILOT_NARRATION_WORDS_PER_SECOND !== "1.5") throw new Error("wrong rate"); return { assertions: [] }; }';
        for (const name of ['01-record', '02-prepare-resync', '03-assemble-error']) {
          await fs.writeFile(path.join(directory, 'scenarios', name + '.mjs'), scenario);
        }
        const output = execFileSync(process.execPath, [path.join(directory, 'build.mjs'), '--verify-only'], { encoding: 'utf8' });
        assert.match(output, /RESULT: PASSED/);
      } finally { await fs.rm(directory, { recursive: true, force: true }); }
    `);
  });
});