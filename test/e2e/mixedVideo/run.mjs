import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const output = path.join(root, 'test-results', 'mixed-video');
const cli = path.join(root, 'packages', 'cli', 'bin', 'deckpilot.js');
const surface = path.join(root, 'packages', 'cli', 'dist', 'viewer');
const invoke = args => {
  const stdout = execFileSync(process.execPath, [cli, ...args], { cwd: output, encoding: 'utf8' });
  process.stdout.write(stdout);
  return stdout;
};
await fs.mkdir(output, { recursive: true });
const skillsWorkspace = await fs.mkdtemp(path.join(output, 'skills-'));
invoke(['skills', 'install', skillsWorkspace]);
const { ScenarioRunner } = await import(pathToFileURL(path.join(
  skillsWorkspace, '.github', 'skills', 'proof-video', 'templates', 'harness.mjs',
)).href);
const { parseSrt } = await import(pathToFileURL(path.join(root, 'packages', 'render', 'dist', 'srt.js')).href);
const { captureSegment } = await import(pathToFileURL(path.join(root, 'packages', 'render', 'dist', 'capture.js')).href);
const { composeSegments } = await import(pathToFileURL(path.join(root, 'packages', 'render', 'dist', 'compose.js')).href);
const { scanFrameParameters } = await import(pathToFileURL(path.join(root, 'packages', 'render', 'dist', 'ffmpeg.js')).href);
const frameInfo = file => JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0',
  '-show_entries', 'frame=pix_fmt,width,height,sample_aspect_ratio,color_range,color_space,color_transfer,color_primaries,chroma_location,best_effort_timestamp_time,pkt_duration_time',
  '-of', 'json', file], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 })).frames;
const assertEditable = (file, startSec) => {
  const frames = frameInfo(file);
  const signatures = new Set(frames.map(({ best_effort_timestamp_time, pkt_duration_time, side_data_list, ...parameters }) => JSON.stringify(parameters)));
  assert.equal(signatures.size, 1, `frame parameters change within ${file}: ${[...signatures].join(', ')}`);
  const expected = frames.filter(frame => Number(frame.best_effort_timestamp_time) >= startSec - 0.000001).length;
  assert.ok(expected > 0);
  const cutFile = path.join(path.dirname(file), `${path.basename(file, '.mp4')}-trimmed.mp4`);
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', file,
    '-filter_complex', `[0:v]trim=start=${startSec},setpts=PTS-STARTPTS[v]`, '-map', '[v]',
    '-an', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '28', cutFile]);
  const cutFrames = frameInfo(cutFile);
  const actual = cutFrames.length;
  const endSec = Number(cutFrames.at(-1)?.best_effort_timestamp_time) + 1 / 30;
  assert.ok(Math.abs(actual - expected) <= 1, JSON.stringify({ file, startSec, expected, actual }));
  assert.ok(Math.abs(endSec - expected / 30) <= 1 / 30 + 0.000001, JSON.stringify({ file, endSec, expectedEndSec: expected / 30 }));
  return { frames: frames.length, expected, actual, endSec };
};
if (!process.argv.includes('--surface-only') && !process.argv.includes('--center-only') && !process.argv.includes('--harness-only')) {
  const repro = path.join(output, 'frame-parameters');
  await fs.mkdir(repro, { recursive: true });
  const segments = [];
  for (const [index, color] of ['red', 'green', 'blue'].entries()) {
    const video = path.join(repro, `input-${index}.mp4`);
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `color=c=${color}:s=320x180:r=30:d=1.2`,
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', ...(index === 1 ? ['-chroma_sample_location', 'center'] : []), video]);
    segments.push({ id: `synthetic-${index}`, kind: 'synthetic mixed-chroma regression input', video,
      cues: [{ startMs: 0, endMs: 1100, text: color }] });
  }
  const mixedList = path.join(repro, 'mixed.txt');
  const mixedVideo = path.join(repro, 'mixed.mp4');
  await fs.writeFile(mixedList, segments.map(segment => `file '${path.basename(segment.video)}'`).join('\n'));
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', mixedList, '-c', 'copy', mixedVideo]);
  const mixedScan = await scanFrameParameters(mixedVideo);
  assert.equal(mixedScan.uniform, false, 'validation must reject changing chroma location');
  assert.equal(mixedScan.frameCount, 108);
  assert.equal(mixedScan.profiles.length, 2);
  const composed = await composeSegments(segments, { outDir: path.join(repro, 'composed'), durationTargetSec: [3, 4] });
  assert.equal(composed.validation.frameParametersUniform, true);
  assert.equal(composed.frameParameters.frameCount, 108);
  const checked = assertEditable(composed.videoFile, 2.5);
  await fs.writeFile(path.join(repro, 'acceptance.json'), JSON.stringify(checked, null, 2));
  if (process.argv.includes('--frame-parameters-only')) {
    console.log(`PASS: synthetic mixed-chroma composition is uniform and trims correctly: ${JSON.stringify(checked)}`);
    process.exit(0);
  }
}
const demoDeck = '# Navigate a deck\n\nThis is the real Deckpilot viewer.\n\n# A visible result\n\nNavigation changes the displayed slide.\n';
await fs.writeFile(path.join(output, 'slides.deck.md'), '# Watch the workflow\n\nSlides introduce a real browser demo.\n\n# Ready for voiceover\n\nOne video. One subtitle narrative.\n');
await fs.writeFile(path.join(output, 'center.deck.md'), '---\ntitle: Center test\nslideBreak: marker\n---\n\n<!-- center -->\n\n# Centered content\n\n<!-- /center -->\n\n<!-- slide -->\n\n# Next slide\n');
await fs.writeFile(path.join(output, 'title.deck.md'), '---\ntitle: Title test\n---\n\n# Title\n\n<!-- layout: center -->\n\nA centered subtitle.\n\n# Wrapped title\n\n<!-- layout: center -->\n\n<!-- center -->\n\nA wrapped subtitle.\n\n<!-- /center -->\n');
const mime = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.woff': 'font/woff', '.woff2': 'font/woff2' };
const server = createServer(async (request, response) => {
  const pathname = new URL(request.url, 'http://localhost').pathname;
  if (pathname === '/demo.deck.md') {
    response.writeHead(200, { 'Content-Type': 'text/markdown' });
    response.end(demoDeck);
    return;
  }
  if (pathname === '/center.deck.md') {
    response.writeHead(200, { 'Content-Type': 'text/markdown' });
    response.end(await fs.readFile(path.join(output, 'center.deck.md')));
    return;
  }
  if (pathname === '/title.deck.md') {
    response.writeHead(200, { 'Content-Type': 'text/markdown' });
    response.end(await fs.readFile(path.join(output, 'title.deck.md')));
    return;
  }
  if (pathname.endsWith('.yaml') || pathname.endsWith('.env')) {
    response.writeHead(404);
    response.end();
    return;
  }
  const file = path.resolve(surface, '.' + (pathname === '/' ? '/index.html' : pathname));
  if (!file.startsWith(surface + path.sep)) {
    response.writeHead(403);
    response.end();
    return;
  }
  try {
    const body = await fs.readFile(file);
    response.writeHead(200, { 'Content-Type': mime[path.extname(file)] ?? 'application/octet-stream' });
    response.end(body);
  } catch {
    response.writeHead(404);
    response.end();
  }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
if (!process.argv.includes('--harness-only')) {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    for (const viewport of [{ width: 1920, height: 1080 }, { width: 390, height: 844 }]) {
      await page.setViewportSize(viewport);
      await page.goto(`${origin}/?capture=1&url=${encodeURIComponent(origin + '/center.deck.md')}`);
      await page.locator('.slides section.present .layout-center h1').waitFor();
      if (!process.argv.includes('--center-only')) {
        assert.equal(await page.locator('.dp-viewer-bar:visible, .dp-viewer-nav-overlay:visible, .reveal .progress:visible, .reveal .controls:visible').count(), 0);
      }
      const bounds = await page.locator('.slides section.present .layout-center h1').boundingBox();
      assert.ok(Math.abs(bounds.y + bounds.height / 2 - viewport.height / 2) < viewport.height * 0.1, JSON.stringify({ viewport, bounds }));
      await page.screenshot({ path: path.join(output, `center-${viewport.width}.png`) });
      await page.goto(`${origin}/?capture=1&url=${encodeURIComponent(origin + '/title.deck.md')}`, { waitUntil: 'networkidle' });
      for (const slide of [0, 1]) {
        await page.evaluate(index => {
          history.replaceState(null, '', `${location.pathname}${location.search}#slide=${index + 1}`);
          window.dispatchEvent(new HashChangeEvent('hashchange'));
        }, slide);
        await page.waitForFunction(index => document.querySelector('.slides section.present')?.getAttribute('data-slide-index') === String(index), slide);
        await page.keyboard.press('ArrowRight');
        await page.waitForFunction(() => {
          const paragraph = document.querySelector('.slides section.present p');
          return paragraph && Number(getComputedStyle(paragraph).opacity) === 1
            && document.getAnimations().every(animation => animation.playState !== 'running');
        });
        const section = page.locator('.slides section.present');
        await section.locator('h1').waitFor();
        assert.equal(await section.locator('h1').textContent(), slide === 0 ? 'Title' : 'Wrapped title');
        const heading = await section.locator('h1').boundingBox();
        const paragraph = await section.locator('p').boundingBox();
        const midpoint = (heading.y + paragraph.y + paragraph.height) / 2;
        assert.ok(Math.abs(midpoint - viewport.height / 2) < viewport.height * 0.1, JSON.stringify({ viewport, slide, heading, paragraph, midpoint }));
        await page.screenshot({ path: path.join(output, `title-${slide}-${viewport.width}.png`), animations: 'disabled' });
      }
    }
    const captured = await captureSegment({ deckPath: path.join(output, 'center.deck.md'), slides: [0], slideDurationSec: 2, outDir: path.join(output, 'capture-check'), surfaceDir: surface });
    for (const state of captured.states) {
      await page.setViewportSize({ width: 1920, height: 1080 });
      await page.goto(`${origin}/?capture=1&url=${encodeURIComponent(origin + '/center.deck.md')}`);
      await page.locator('.slides section.present .layout-center h1').waitFor();
      await page.addStyleTag({ content: '.dp-viewer-bar, .dp-viewer-nav-overlay, .reveal .progress { background: rgb(255, 0, 255) !important; }' });
      const expected = path.join(output, 'capture-check', 'expected.png');
      await page.screenshot({ path: expected, animations: 'disabled' });
      const scan = file => execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-frames:v', '1', '-pix_fmt', 'rgb24', '-f', 'rawvideo', 'pipe:1'], { maxBuffer: 16 * 1024 * 1024 });
      const picture = scan(state.file);
      const expectedPixels = scan(expected);
      assert.equal(picture.length, expectedPixels.length);
      let differences = 0;
      for (let index = 0; index < picture.length; index++) if (Math.abs(picture[index] - expectedPixels[index]) > 25) differences++;
      assert.ok(differences / picture.length < 0.01, `capture differs from chrome-free viewer: ${differences / picture.length}`);
    }
  } finally {
    await browser.close();
    if (process.argv.includes('--surface-only') || process.argv.includes('--center-only')) await new Promise(resolve => server.close(resolve));
  }
  if (process.argv.includes('--surface-only') || process.argv.includes('--center-only')) {
    console.log('PASS: chrome-free captured frames and vertically centered desktop/mobile slides');
    process.exit(0);
  }
}
for (const verifyOnly of [true, false]) {
  const lifecycle = new ScenarioRunner({ id: verifyOnly ? 'verify-ready' : 'trim-ready', rootDir: output });
  lifecycle.verifyOnly = verifyOnly;
  let requests = 0;
  try {
    const page = await lifecycle.launch({
      url: 'http://fixture.test/',
      contextOptions: { storageState: { cookies: [], origins: [{ origin: 'http://fixture.test', localStorage: [{ name: 'seed', value: 'ready' }] }] } },
      setup: async ({ page, context }) => {
        assert.equal(page.context(), context);
        await page.route('**/*', route => {
          requests++;
          return route.fulfill({ contentType: 'text/html', body: '<body style="margin:0;background:rgb(180,12,12)"><h1>Loading</h1><script>setTimeout(() => { document.querySelector("h1").textContent=localStorage.getItem("seed");document.body.style.background="rgb(12,180,60)"; }, 800)</script>' });
        });
      },
    });
    await page.getByText('ready', { exact: true }).waitFor();
    assert.equal(requests, 1);
    assert.equal(page.video() === null, verifyOnly);
    await lifecycle.startClock();
    await lifecycle.step('The ready application is shown', async () => {
      assert.equal(await page.getByText('ready', { exact: true }).isVisible(), true);
    });
    const recorded = await lifecycle.finish();
    const files = await fs.readdir(lifecycle.segDir);
    if (verifyOnly) {
      assert.equal(files.some(file => /\.(webm|mp4)$/.test(file)), false);
    } else {
      const sample = file => execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-frames:v', '1', '-vf', 'crop=16:16:100:100', '-pix_fmt', 'rgb24', '-f', 'rawvideo', 'pipe:1']);
      const trimmed = sample(path.join(lifecycle.segDir, `${lifecycle.id}.webm`));
      const raw = sample(path.join(output, 'recordings', 'raw', `${lifecycle.id}.webm`));
      const isReady = pixels => pixels[1] > 140 && pixels[0] < 60 && pixels[2] < 100;
      assert.equal(isReady(trimmed), true, `trim starts before ready: ${[...trimmed.subarray(0, 3)]}`);
      assert.equal(isReady(raw), false, 'raw recording must preserve the loading prefix');
      const shifted = parseSrt(await fs.readFile(path.join(lifecycle.segDir, `${lifecycle.id}.srt`), 'utf8'));
      assert.equal(shifted[0].startMs, 0);
      assert.equal(recorded.captionEvents[0].atMs, 0);
      assert.ok(Math.abs(recorded.rawVideoDurationMs - recorded.trimStartMs - recorded.videoDurationMs) <= 80);
      assert.ok(shifted[0].endMs <= recorded.videoDurationMs);
      await fs.copyFile(path.join(output, 'recordings', 'raw', `${lifecycle.id}.webm`), path.join(output, 'loading-prefix.webm'));
      execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', path.join(lifecycle.segDir, `${lifecycle.id}.webm`), '-frames:v', '1', path.join(output, 'ready-first-frame.png')]);
    }
  } finally {
    await lifecycle.context?.close().catch(() => {});
    await lifecycle.browser?.close().catch(() => {});
  }
}
if (process.argv.includes('--harness-only')) {
  await new Promise(resolve => server.close(resolve));
  console.log('PASS: setup, storage state, verify-only, and video/SRT readiness trimming');
  process.exit(0);
}
const recorder = new ScenarioRunner({ id: 'browser-demo', rootDir: output });
try {
  const page = await recorder.launch({ url: `${origin}/?url=${encodeURIComponent(origin + '/demo.deck.md')}` });
  await page.locator('.slides section.present').getByText('Navigate a deck', { exact: true }).waitFor();
  await recorder.startClock();
  let firstBox;
  await recorder.step('Start with a deck in the browser viewer.', async () => {
    firstBox = await recorder.highlight('.slides section.present h1', { hold: 0, label: 'Current slide' });
    assert.equal(await page.locator(`#${firstBox.id}`).evaluate(element => getComputedStyle(element).borderTopWidth), '3px');
    await page.screenshot({ path: path.join(output, 'demo-highlight.png') });
  });
  await recorder.step('Advancing displays the next slide.', async () => {
    await firstBox.clear();
    await page.locator('button[title="Next slide"]:visible').first().click();
    await page.locator('.slides section.present').getByText('A visible result', { exact: true }).waitFor();
    await recorder.highlight('.slides section.present h1', { hold: 0, label: 'Verified result' });
    recorder.checkTrue('navigation changes the visible slide', await page.locator('.slides section.present').getByText('A visible result', { exact: true }).isVisible());
    await page.screenshot({ path: path.join(output, 'demo-result.png') });
  });
  const recorded = await recorder.finish();
  assert.ok(recorded.assertions.every(check => check.passed));
  assert.ok(recorded.captionEvents[1].atMs - recorded.captionEvents[0].atMs >= 8000 / 2.3);
  assert.ok(recorded.recordedSpanMs - recorded.captionEvents[1].atMs >= 5000 / 2.3);
  const demoSrt = path.join(output, 'segments', 'browser-demo', 'browser-demo.srt');
  await fs.writeFile(demoSrt, (await fs.readFile(demoSrt, 'utf8')).replace(/\r?\n/g, '\r\n'));
} finally {
  if (recorder.context) await recorder.context.close().catch(() => {});
  if (recorder.browser) await recorder.browser.close().catch(() => {});
  await new Promise(resolve => server.close(resolve));
}
const storyboard = {
  meta: { title: 'Mixed slides and highlighted browser demo', duration_target_sec: [10, 60], audio: 'none', narration_words_per_second: 2.3 },
  segments: [
    { id: 'intro', type: 'deckpilot', deck: 'slides.deck.md', slides: [0], slide_duration: 5.5, captions: [{ slide: 0, text: 'Slides introduce the workflow before the real demo.' }] },
    { id: 'browser-demo', type: 'demo', package: 'segments/browser-demo' },
    { id: 'closing', type: 'deckpilot', deck: 'slides.deck.md', slides: [1], slide_duration: 5.5, captions: [{ slide: 0, text: 'The video and subtitles are ready for voiceover.' }] },
  ],
};
await fs.writeFile(path.join(output, 'storyboard.yaml'), JSON.stringify(storyboard, null, 2));
const cliOutput = invoke(['render', 'video', 'storyboard.yaml', '--out', 'video']);
const final = path.join(output, 'video');
const report = JSON.parse(await fs.readFile(path.join(final, 'render-report.json'), 'utf8'));
for (const check of ['durationWithinTarget', 'resolutionOk', 'fpsOk', 'frameParametersUniform', 'srtStructuralOk', 'pictureUnmodified', 'trackDefault', 'cueSync', 'readabilityOk', 'narration']) {
  assert.equal(report.validation[check], true, `${check}: ${JSON.stringify(report.validation)}`);
}
assert.equal(report.narration.wordsPerSecond, 2.3);
assert.equal(report.narration.cues.length, 4);
assert.ok(report.narration.cues.every(cue => cue.pass));
assert.ok(report.narration.slides.every(slide => slide.pass));
for (let index = 1; index <= 4; index++) {
  assert.match(cliOutput, new RegExp(`cue ${index}: .*words.*spoken.*minimum.*PASS`));
}
assert.match(cliOutput, /narration PASS/);
const cues = parseSrt(await fs.readFile(path.join(final, 'proof.srt'), 'utf8'));
assert.equal(cues.length, 4);
assert.match(cues[0].text, /Slides introduce/);
assert.match(cues[1].text, /Start with a deck/);
assert.match(cues[2].text, /Advancing displays/);
assert.match(cues[3].text, /ready for voiceover/);
const video = path.join(final, 'proof.mp4');
const sourceEdit = assertEditable(video, (report.segments[2].startMs + 500) / 1000);
assert.equal(report.video.frameParameters.frameCount, sourceEdit.frames);
assert.equal(report.video.frameParameters.profiles.length, 1);
const streams = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', video], { encoding: 'utf8' })).streams;
assert.ok(!streams.some(stream => stream.codec_type === 'audio'));
assert.ok(streams.some(stream => stream.codec_name === 'mov_text'));
const middle = (cues[2].startMs + cues[2].endMs) / 2000;
execFileSync('ffmpeg', ['-v', 'error', '-y', '-ss', String(middle), '-i', video, '-frames:v', '1', path.join(final, 'demo-frame.png')]);
const pixels = execFileSync('ffmpeg', ['-v', 'error', '-ss', String(middle), '-i', video, '-frames:v', '1', '-vf', 'crop=1520:240:200:70', '-pix_fmt', 'rgb24', '-f', 'rawvideo', 'pipe:1'], { maxBuffer: 16 * 1024 * 1024 });
let cyanPixels = 0;
for (let index = 0; index < pixels.length; index += 3) {
  if (pixels[index] < 120 && pixels[index + 1] > 140 && pixels[index + 2] > 180) cyanPixels++;
}
assert.ok(cyanPixels > 500, `expected highlight pixels, got ${cyanPixels}`);
await fs.writeFile(path.join(output, 'too-fast.yaml'), JSON.stringify({
  meta: { title: 'Expected narration rejection', narration_words_per_second: 0.5 },
  segments: [storyboard.segments[1]],
}));
assert.throws(() => invoke(['render', 'video', 'too-fast.yaml', '--out', 'rejected']), error => {
  assert.equal(error.status, 1);
  assert.match(error.stdout, /cue 1: .*FAIL/);
  assert.match(error.stdout, /narration FAIL/);
  return true;
});
const rejected = JSON.parse(await fs.readFile(path.join(output, 'rejected', 'render-report.json'), 'utf8'));
assert.equal(rejected.validation.narration, false);
assert.equal(rejected.validation.readabilityOk, true);
if (process.env.SRT_DUBBER_PATH) {
  const dubbing = await fs.mkdtemp(path.join(output, 'dubber-'));
  const takes = path.join(dubbing, 'tone-takes');
  await fs.mkdir(takes);
  const srt = path.join(dubbing, 'narration.srt');
  await fs.copyFile(path.join(final, 'proof.srt'), srt);
  for (const [index, cue] of report.narration.cues.entries()) {
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i',
      `sine=frequency=${440 + index * 110}:sample_rate=44100:duration=${cue.spokenSec}`,
      '-ac', '1', '-c:a', 'pcm_s16le', path.join(takes, `${index + 1}.wav`)]);
  }
  const dubberOutput = execFileSync(process.env.SRT_DUBBER_PATH, ['--assemble-with-takes', srt, video, takes], {
    encoding: 'utf8', maxBuffer: 16 * 1024 * 1024,
  });
  process.stdout.write(dubberOutput);
  const dubbedVideo = path.join(dubbing, 'output', 'narration-dubbed.mp4');
  const videoHash = file => execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-map', '0:v:0',
    '-c', 'copy', '-f', 'hash', '-hash', 'sha256', '-'], { encoding: 'utf8' }).trim();
  const sourceHash = videoHash(video);
  const dubbedHash = videoHash(dubbedVideo);
  assert.equal(dubbedHash, sourceHash, 'dubbing must not insert held frames or change the video stream');
  const dubbedMedia = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries',
    'format=duration:stream=codec_type,codec_name', '-of', 'json', dubbedVideo], { encoding: 'utf8' }));
  assert.ok(dubbedMedia.streams.some(stream => stream.codec_type === 'audio' && stream.codec_name === 'aac'));
  const dubbedDurationSec = Number(dubbedMedia.format.duration);
  assert.ok(Math.abs(dubbedDurationSec - report.video.durationSec) <= 0.1);
  await fs.writeFile(path.join(dubbing, 'acceptance.json'), JSON.stringify({
    takeSource: 'synthetic sine waves at full spoken duration, not microphone narration',
    wordsPerSecond: report.narration.wordsPerSecond,
    spokenSeconds: report.narration.cues.map(cue => cue.spokenSec),
    sourceHash, dubbedHash, dubbedDurationSec, insertedHolds: 0,
  }, null, 2));
  console.log(`PASS: srt-dubber imported full-duration tone takes with zero inserted holds. Evidence: ${dubbing}`);
  const overflow = path.join(dubbing, 'overflow');
  const overflowTakes = path.join(overflow, 'tone-takes');
  await fs.mkdir(overflowTakes, { recursive: true });
  const overflowSrt = path.join(overflow, 'narration.srt');
  await fs.copyFile(srt, overflowSrt);
  for (const [index, cue] of cues.entries()) {
    const durationSec = (cue.endMs - cue.startMs) / 1000 * 1.08 + 1.5;
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i',
      `sine=frequency=${440 + index * 110}:sample_rate=44100:duration=${durationSec}`,
      '-ac', '1', '-c:a', 'pcm_s16le', path.join(overflowTakes, `${index + 1}.wav`)]);
  }
  const overflowOutput = execFileSync(process.env.SRT_DUBBER_PATH,
    ['--assemble-with-takes', overflowSrt, video, overflowTakes], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  process.stdout.write(overflowOutput);
  const project = JSON.parse(await fs.readFile(path.join(overflow, 'narration-project.json'), 'utf8'));
  const holds = project.filter(entry => entry.processed_duration_ms > entry.slot_duration_ms).map(entry => ({
    atMs: entry.end_ms, durationMs: entry.processed_duration_ms - entry.slot_duration_ms,
  }));
  assert.ok(holds.length > 0, 'long takes must actually insert holds');
  const heldSec = holds.reduce((sum, hold) => sum + hold.durationMs, 0) / 1000;
  const overflowVideo = path.join(overflow, 'output', 'narration-dubbed.mp4');
  const extendedFrames = frameInfo(overflowVideo);
  const sourceFrames = frameInfo(video);
  const expectedFrames = sourceFrames.length + heldSec * 30;
  const expectedEndSec = Number(sourceFrames.at(-1).best_effort_timestamp_time) + 1 / 30 + heldSec;
  const actualEndSec = Number(extendedFrames.at(-1).best_effort_timestamp_time) + 1 / 30;
  assert.ok(Math.abs(extendedFrames.length - expectedFrames) <= 2,
    JSON.stringify({ actualFrames: extendedFrames.length, expectedFrames, holds }));
  assert.ok(Math.abs(actualEndSec - expectedEndSec) <= 0.1, JSON.stringify({ actualEndSec, expectedEndSec, holds }));
  await fs.writeFile(path.join(overflow, 'acceptance.json'), JSON.stringify({
    takeSource: 'synthetic sine waves deliberately longer than caption slots after the 8% speedup allowance',
    holds, sourceFrames: sourceFrames.length, expectedFrames, actualFrames: extendedFrames.length,
    expectedEndSec, actualEndSec,
  }, null, 2));
  console.log(`PASS: srt-dubber inserted ${holds.length} holds; ${extendedFrames.length} frames (expected ${expectedFrames.toFixed(2)}), video ends at ${actualEndSec.toFixed(3)}s (expected ${expectedEndSec.toFixed(3)}s). Evidence: ${overflow}`);
}
console.log(`PASS: real viewer recording with automatic speech holds, highlight pixels (${cyanPixels}), four narration-pass cues and CLI rows, silent MP4, embedded subtitles, and expected rejection of unfit speech. Outputs: ${final}`);