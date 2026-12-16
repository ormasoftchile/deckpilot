import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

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
const demoDeck = '# Navigate a deck\n\nThis is the real Deckpilot viewer.\n\n# A visible result\n\nNavigation changes the displayed slide.\n';
await fs.writeFile(path.join(output, 'slides.deck.md'), '# Watch the workflow\n\nSlides introduce a real browser demo.\n\n# Ready for voiceover\n\nOne video. One subtitle narrative.\n');
const mime = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.woff': 'font/woff', '.woff2': 'font/woff2' };
const server = createServer(async (request, response) => {
  const pathname = new URL(request.url, 'http://localhost').pathname;
  if (pathname === '/demo.deck.md') {
    response.writeHead(200, { 'Content-Type': 'text/markdown' });
    response.end(demoDeck);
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
const recorder = new ScenarioRunner({ id: 'browser-demo', rootDir: output });
try {
  const page = await recorder.launch({ url: `${origin}/?url=${encodeURIComponent(origin + '/demo.deck.md')}` });
  await page.locator('.slides section.present').getByText('Navigate a deck', { exact: true }).waitFor();
  const firstBox = await recorder.highlight('.slides section.present h1', { hold: 0, label: 'Current slide' });
  assert.equal(await page.locator(`#${firstBox.id}`).evaluate(element => getComputedStyle(element).borderTopWidth), '3px');
  recorder.cap('Start with a deck in the browser viewer.');
  await page.screenshot({ path: path.join(output, 'demo-highlight.png') });
  await firstBox.clear();
  await page.locator('button[title="Next slide"]:visible').first().click();
  await page.locator('.slides section.present').getByText('A visible result', { exact: true }).waitFor();
  const resultBox = await recorder.highlight('.slides section.present h1', { hold: 0, label: 'Verified result' });
  recorder.cap('Advancing displays the next slide.');
  recorder.checkTrue('navigation changes the visible slide', await page.locator('.slides section.present').getByText('A visible result', { exact: true }).isVisible());
  await page.screenshot({ path: path.join(output, 'demo-result.png') });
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
for (const check of ['durationWithinTarget', 'resolutionOk', 'fpsOk', 'srtStructuralOk', 'pictureUnmodified', 'trackDefault', 'cueSync', 'readabilityOk', 'narration']) {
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
}
console.log(`PASS: real viewer recording with automatic speech holds, highlight pixels (${cyanPixels}), four narration-pass cues and CLI rows, silent MP4, embedded subtitles, and expected rejection of unfit speech. Outputs: ${final}`);