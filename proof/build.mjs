/**
 * build.mjs — regenerates the proof video end to end from source.
 *
 * Single entry point:   node proof/build.mjs
 *
 * Pipeline:
 *   1. Collect git/tooling metadata (commit under verification).
 *   2. Build the Deckpilot web viewer (the application under test) unless
 *      --skip-app-build is passed.
 *   3. Run the Playwright scenarios: real recordings + real assertions.
 *      Scenario failures are recorded, never concealed.
 *   4. Generate the verification-summary deck FROM the actual results.
 *   5. Render the Deckpilot explanatory segments (real Deckpilot rendering,
 *      captured per reveal state — see lib/slides.mjs for the workaround).
 *   6. Normalize every segment to 1920x1080 @ 30fps H.264, concatenate per
 *      the storyboard, shift captions to the final timeline, burn styled
 *      captions + mux a soft subtitle track -> proof.mp4, proof.srt.
 *   7. Validate duration, resolution, fps and subtitle synchronization
 *      (picture-unmodified hash, embedded-track presence, cue-by-cue sync
 *      against proof.srt), and write
 *      evidence.json + README.md.
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

import { ffmpeg, probe, normalize, concat, embedSubtitles, videoStreamMd5, extractEmbeddedSrt, probeSubtitleStream } from './lib/ffmpeg.mjs';
import { renderDeckSegment } from './lib/slides.mjs';
import { buildSummaryDeck } from './lib/summary.mjs';
import { checkDeck, formatSlide, MAX_WORDS_PER_SETTLED_SEC } from './lib/readability.mjs';
import { renderHighlights } from './lib/highlight-compose.mjs';
import { buildSrt, srtTime, cuesFromEvents } from './scenarios/lib/harness.mjs';

const execFileAsync = promisify(execFile);
const here = path.dirname(fileURLToPath(import.meta.url));
const rootDir = here;
const repoRoot = path.resolve(here, '..');
const require = createRequire(path.join(repoRoot, 'package.json'));
const yaml = require('js-yaml');

// On Windows, npm is npm.cmd - execFile needs the exact file name.
const NPM = process.platform === 'win32' ? 'npm.cmd' : 'npm';

const args = process.argv.slice(2);
const storyboardArgIndex = args.indexOf('--storyboard');
const storyboardFile = storyboardArgIndex >= 0 ? args[storyboardArgIndex + 1] : 'storyboard.yaml';
// Each storyboard produces its own set of top-level artifacts so several proof
// videos can coexist in one proof/ directory.
//   storyboard.yaml      -> proof.mp4    / proof.srt    / evidence.json
//   storyboard-web.yaml  -> proof-web.mp4 / proof-web.srt / evidence-web.json
const storyboardBase = path.basename(storyboardFile, path.extname(storyboardFile)).replace(/^storyboard-?/, '');
const outSfx = storyboardBase ? `-${storyboardBase}` : '';
const outName = `proof${outSfx}`;
// --verify-only: run every assertion but record nothing and compose nothing.
// This is what makes the demos usable in CI, where there is no interactive
// desktop to capture and no GPU for Windows Graphics Capture. The act-and-verify
// half (winapp ui invoke/set-value/wait-for/get-value) is headless-safe.
const verifyOnly = args.includes('--verify-only');
if (verifyOnly) process.env.PROOF_VERIFY_ONLY = '1';
const SKIP_APP_BUILD = args.includes('--skip-app-build');

async function run(cmd, cmdArgs, opts = {}) {
  const { stdout } = await execFileAsync(cmd, cmdArgs, { cwd: repoRoot, windowsHide: true, maxBuffer: 16 * 1024 * 1024, ...opts });
  return stdout.trim();
}

/**
 * Replace dest with src, retrying while dest is locked (e.g. an open media
 * player handle on Windows). Keeps the freshly encoded file as
 * `proof-new.mp4` and reports the lock instead of crashing the build.
 */
async function replaceWithRetry(src, dest, attempts = 6) {
  for (let i = 0; i < attempts; i++) {
    try {
      await fs.rm(dest, { force: true });
      await fs.rename(src, dest);
      return true;
    } catch (err) {
      if (i === attempts - 1) {
        console.log(`  ! could not replace ${path.basename(dest)}: ${err.message}`);
        console.log(`  ! the new encode is kept at ${path.basename(src)} — close whatever is playing ${path.basename(dest)} and re-run`);
        return false;
      }
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
  return false;
}

async function gitInfo() {
  const sha = await run('git', ['rev-parse', 'HEAD']);
  const branch = await run('git', ['rev-parse', '--abbrev-ref', 'HEAD']);
  const subject = await run('git', ['log', '-1', '--format=%s']);
  const status = await run('git', ['status', '--porcelain']);
  let baseRef = 'origin/main';
  try { await run('git', ['rev-parse', '--verify', 'origin/main']); } catch { baseRef = '(none)'; }

  // The FEATURE UNDER TEST is srt-dubber (see storyboard meta.app_under_test);
  // deckpilot is the slide renderer. Both commits are recorded, clearly labeled.
  let srtDubber = null;
  try {
    const repo = 'P:\\Projects\\srt-dubber';
    const runIn = (a) => execFileAsync('git', ['-C', repo, ...a], { windowsHide: true }).then((r) => r.stdout.trim());
    srtDubber = {
      repo,
      sha: await runIn(['rev-parse', 'HEAD']),
      branch: await runIn(['rev-parse', '--abbrev-ref', 'HEAD']),
      subject: await runIn(['log', '-1', '--format=%s']),
      treeClean: (await runIn(['status', '--porcelain'])).length === 0,
    };
  } catch (err) {
    srtDubber = { error: String(err) };
  }

  return {
    sha, branch, subject, baseRef, treeClean: status.length === 0, statusLines: status ? status.split('\n') : [],
    role: 'deckpilot (Deckpilot slide renderer for the explanatory segments)',
    featureUnderTest: srtDubber,
  };
}

async function toolingInfo() {
  const nodeVersion = process.version;
  const pw = require(path.join(rootDir, 'node_modules', 'playwright', 'package.json'));
  const ffmpegVersion = (await run('ffmpeg', ['-version'])).split('\n')[0];
  const chromiumVersion = await (async () => {
    try {
      const { chromium } = await import(pathToFileURL(path.join(rootDir, 'node_modules', 'playwright', 'index.mjs')).href);
      return chromium.executablePath();
    } catch { return 'unknown'; }
  })();
  return { node: nodeVersion, playwright: pw.version, ffmpeg: ffmpegVersion, chromiumExecutable: chromiumVersion };
}

/** Clamp and shift one segment's relative cues onto the final timeline. */
function shiftCues(cues, offsetMs, segmentMs) {
  return cues
    .map((c) => ({
      startMs: Math.min(Math.max(c.startMs, 0), Math.max(0, segmentMs - 300)),
      endMs: Math.min(Math.max(c.endMs, 300), segmentMs),
      text: c.text,
    }))
    .map((c) => ({ startMs: c.startMs + offsetMs, endMs: Math.min(c.endMs, segmentMs) + offsetMs, text: c.text }));
}

/**
 * Captions for a deckpilot segment come from the storyboard.
 *
 * A caption that names `slide` starts once that slide's reveal has settled —
 * the settle time is MEASURED during render and passed in as `slideTimings` —
 * plus a small `delay`. This is what stops the caption lagging the content:
 * a fixed `at` had to clear the worst-case reveal, so on slides that settled in
 * 0.5s the caption still waited 3.5s. The cue then runs until the next caption
 * (or the end of the segment), so it describes the slide for exactly as long as
 * the slide is on screen. `at` remains an absolute override.
 */
const CAPTION_DELAY_SEC = 0.25;

function cuesFromStoryboard(segment, slideTimings = [], segmentMs = Number.POSITIVE_INFINITY) {
  const caps = segment.captions ?? [];
  const startMsFor = (c) => {
    if (c.slide !== undefined) {
      // `settleSec` is how LONG the revealed slide stays up, so the moment it
      // settles is slide_duration - settleSec (= revealMs) after the slide
      // begins. The caption follows that moment by `delay`.
      const timing = slideTimings.find((t) => t.order === c.slide);
      if (!timing) {
        // Failing loud beats a caption that silently lands at the wrong moment.
        throw new Error(
          `caption "${c.text}" is anchored to slide ${c.slide}, but the render produced ` +
            `no timing for it (${slideTimings.length} slide timing(s): ` +
            `${slideTimings.map((t) => `order ${t.order}`).join(', ') || 'none'})`,
        );
      }
      const revealMs = Math.max(0, segment.slide_duration * 1000 - timing.settleSec * 1000);
      const delayMs = (c.delay ?? CAPTION_DELAY_SEC) * 1000;
      return Math.round(c.slide * segment.slide_duration * 1000 + revealMs + delayMs);
    }
    return Math.round((c.at ?? 0) * 1000);
  };
  return caps.map((c, i) => {
    const next = caps[i + 1];
    const startMs = startMsFor(c);
    // Hold the cue until the next one takes over; the last one runs to the end
    // of the segment so there is no trailing gap while the slide is still up.
    const rawEndMs = next ? startMsFor(next) - 250 : segmentMs;
    const endMs = Math.max(rawEndMs, startMs + 2000); // readable dwell floor
    return { startMs, endMs: Math.min(endMs, segmentMs), text: c.text };
  });
}

/**
 * Objective caption validation for a single-layer caption delivery:
 *  1. The picture is NEVER altered — the video stream of the final MP4 must
 *     hash identically to the pre-caption concat (captions are not burned in,
 *     so players that auto-load an adjacent SRT cannot stack two layers).
 *  2. The embedded subtitle track exists, is mov_text and default-on.
 *  3. Sync: the embedded track's cues must match proof.srt exactly — same
 *     count, same timestamps (within container rounding), same text. The SRT
 *     timestamps are the sync contract; the embedded track is what the player
 *     renders, so comparing them verifies captions land where promised.
 */
async function validateCaptions({ finalRel, cleanRel, proofSrt }) {
  const samples = [];
  let ok = true;
  const push = (s) => { samples.push(s); if (!s.pass) ok = false; };

  // 1) picture untouched.
  const md5Final = await videoStreamMd5(finalRel, { cwd: rootDir });
  const md5Clean = await videoStreamMd5(cleanRel, { cwd: rootDir });
  push({
    kind: 'picture-unmodified', md5Final, md5Clean,
    expected: 'video stream identical to pre-caption concat (no burn-in)',
    pass: md5Final === md5Clean && md5Final.length > 0,
  });

  // 2) track present + default.
  const track = await probeSubtitleStream(finalRel, { cwd: rootDir });
  push({
    kind: 'subtitle-track', codec: track.codec, defaultFlag: track.default,
    expected: 'mov_text track, default-on',
    pass: track.codec === 'mov_text' && track.default === 1,
  });

  // 3) cue-by-cue sync: embedded track vs proof.srt.
  const parseSrt = (text) => text.trim().split(/\n\n+/).map((block) => {
    const lines = block.split('\n');
    const m = lines[1].match(/(\d+):(\d+):(\d+),(\d+)\s*-->\s*(\d+):(\d+):(\d+),(\d+)/);
    const t = (h, mi, s, ms) => ((+h * 3600 + +mi * 60 + +s) * 1000 + +ms);
    return {
      startMs: t(m[1], m[2], m[3], m[4]),
      endMs: t(m[5], m[6], m[7], m[8]),
      text: lines.slice(2).join(' ').replace(/\s+/g, ' ').trim(),
    };
  });
  const expected = parseSrt(proofSrt);
  const embedded = parseSrt(await extractEmbeddedSrt(finalRel, { cwd: rootDir }));
  push({
    kind: 'cue-count', actual: embedded.length, expected: expected.length,
    pass: embedded.length === expected.length,
  });
  const TOLERANCE_MS = 120; // mov_text timescale rounding
  let maxSkewMs = 0;
  let mismatches = 0;
  for (let i = 0; i < Math.min(expected.length, embedded.length); i++) {
    const skew = Math.max(
      Math.abs(embedded[i].startMs - expected[i].startMs),
      Math.abs(embedded[i].endMs - expected[i].endMs),
    );
    maxSkewMs = Math.max(maxSkewMs, skew);
    const sameText = embedded[i].text === expected[i].text;
    if (skew > TOLERANCE_MS || !sameText) {
      mismatches++;
      push({
        kind: 'cue-mismatch', cue: i + 1, skewMs: skew,
        expected: `${expected[i].startMs}-->${expected[i].endMs} "${expected[i].text}"`,
        actual: `${embedded[i].startMs}-->${embedded[i].endMs} "${embedded[i].text}"`,
        pass: false,
      });
    }
  }
  push({
    kind: 'cue-sync', cues: expected.length, maxSkewMs, mismatches,
    expected: `every cue matches proof.srt within ${TOLERANCE_MS}ms`,
    pass: mismatches === 0 && expected.length > 0,
  });

  return {
    method: 'Single-layer captions: proof.mp4 carries the subtitles as an embedded mov_text track (default-on) and proof.srt beside it; players render exactly one source. Validation checks the picture is bit-identical to the pre-caption concat (no burn-in), the track exists, and every embedded cue matches proof.srt timestamps/text — the SRT timestamps are the sync contract.',
    samples,
    ok,
  };
}

// ---------------------------------------------------------------------------
async function main() {
  const startedAt = new Date().toISOString();
  const storyboardPath = path.join(rootDir, storyboardFile);
  const storyboard = yaml.load(await fs.readFile(storyboardPath, 'utf8'));
  const segments = storyboard.segments;

  console.log('[1/7] metadata');
  const commit = await gitInfo();
  const tooling = await toolingInfo();
  console.log(`      commit ${commit.sha.slice(0, 12)} (${commit.branch}) ${commit.treeClean ? 'clean' : 'dirty'}`);

  if (!SKIP_APP_BUILD) {
    console.log('[2/7] building the Deckpilot slide renderer (apps/viewer)');
    // The app under test is srt-dubber (external binary, see scenarios/); the
    // viewer build renders the Deckpilot explanatory slides.
    await run(NPM, ['run', '--workspace', '@cristianormazabal/deckpilot-viewer', 'build'], { shell: true });
  } else {
    console.log('[2/7] building the Deckpilot slide renderer — skipped (--skip-app-build)');
  }

  console.log('[3/7] running Playwright scenarios');
  const reports = [];
  const failures = [];
  for (const seg of segments.filter((s) => s.type === 'playwright')) {
    const modPath = pathToFileURL(path.join(rootDir, seg.scenario)).href;
    try {
      const mod = await import(modPath);
      const report = await mod.run({ id: seg.id });
      reports.push({ segmentId: seg.id, scenario: seg.scenario, ...report });
      const failed = report.assertions.filter((a) => !a.passed);
      console.log(`      ${seg.id}: ${report.assertions.length - failed.length}/${report.assertions.length} assertions passed, ${Math.round(report.videoDurationMs / 100) / 10}s recorded`);
      for (const f of failed) failures.push({ segmentId: seg.id, ...f });
    } catch (err) {
      const failure = { segmentId: seg.id, scenario: seg.scenario, error: String(err && err.stack ? err.stack : err) };
      failures.push(failure);
      reports.push({ segmentId: seg.id, scenario: seg.scenario, id: seg.id, error: failure.error, assertions: [], captionEvents: [], consoleErrors: [] });
      console.log(`      ${seg.id}: SCENARIO ERROR — ${failure.error.split('\n')[0]}`);
    }
  }

  // --verify-only: the assertions are the deliverable. Recording needs a real
  // desktop; asserting does not. Stop here and report.
  if (verifyOnly) {
    console.log('[verify-only] recording and composition skipped');
    const flat = reports.flatMap((r) =>
      (r.assertions ?? []).map((a) => ({ segmentId: r.segmentId ?? r.id, ...a })));
    const failed = flat.filter((a) => !a.passed);
    const scenarioErrors = reports.filter((r) => r.error);
    await fs.writeFile(
      path.join(rootDir, `evidence${outSfx}.json`),
      JSON.stringify({
        generatedAt: startedAt,
        mode: 'verify-only',
        note: 'assertions only — no video recorded (run without --verify-only for the proof video)',
        scenarios: reports.map((r) => ({
          id: r.segmentId ?? r.id, scenario: r.scenario, captureSource: r.captureSource,
          verifyOnly: true, assertionCount: (r.assertions ?? []).length,
          assertions: r.assertions ?? [], error: r.error,
        })),
        totals: {
          assertions: flat.length,
          passed: flat.length - failed.length,
          failed: failed.length,
        },
        failures,
      }, null, 2), 'utf8');
    console.log(`  assertions  ${flat.length - failed.length}/${flat.length} passed`);
    for (const f of failed) console.log(`  FAILED ${f.segmentId}: ${f.name} — observed ${JSON.stringify(f.actual)}`);
    for (const s of scenarioErrors) console.log(`  SCENARIO ERROR ${s.segmentId}: ${String(s.error).split('\n')[0]}`);
    const ok = failed.length === 0 && failures.length === 0 && scenarioErrors.length === 0;
    console.log(`  RESULT: ${ok ? 'PASSED' : 'FAILED'}`);
    console.log(`  report: evidence${outSfx}.json`);
    process.exit(ok ? 0 : 1);
  }

  console.log('[4/7] generating verification-summary deck from results');
  const summaryDeck = buildSummaryDeck(reports, { commit });
  const summaryDeckPath = path.join(rootDir, 'slides', `04-summary${outSfx}.deck.md`);
  await fs.writeFile(summaryDeckPath, summaryDeck, 'utf8');

  console.log('[5/7] rendering Deckpilot segments');
  const renderedSegments = [];
  const readabilitySlides = [];
  for (const seg of segments) {
    if (seg.type === 'deckpilot') {
      const { video, durationSec, slides: slideTimings } = await renderDeckSegment({ segment: seg, rootDir, repoRoot });
      renderedSegments.push({ seg, video, durationSec, cues: cuesFromStoryboard(seg, slideTimings, Math.round(durationSec * 1000)) });
      console.log(`      ${seg.id}: ${durationSec.toFixed(2)}s from ${seg.deck}`);

      // Slide readability gate. Uses the settle times the render ABOVE actually
      // produced — measured, not assumed. A slide that cannot be read in the
      // time it is held is a hard failure: an earlier cut of this video passed
      // every other invariant while being unreadable.
      const deckText = await fs.readFile(path.join(rootDir, seg.deck), 'utf8');
      const { slides: measured, violations } = checkDeck({
        deckText,
        deckPath: seg.deck,
        slideTimings,
        slideOrder: seg.slides,
      });
      for (const m of measured) {
        console.log(`        ${formatSlide(m)}`);
        readabilitySlides.push({ segmentId: seg.id, ...m });
      }
      for (const v of violations) {
        failures.push({
          segmentId: seg.id,
          name: `slide readability: ${seg.deck} slide ${v.slideIndex}`,
          expected: `<= ${MAX_WORDS_PER_SETTLED_SEC} words per settled second`,
          actual: `${v.wordsPerSec.toFixed(2)} w/s (${v.words} words in ${v.settleSec.toFixed(1)}s settled)`,
          detail: 'Slide content is too dense to read at the paced reveal/hold times.',
        });
      }
    }
  }

  console.log('[6/7] normalizing, concatenating, composing proof.mp4');
  const segDir = path.join(rootDir, 'recordings', 'segments');
  await fs.mkdir(segDir, { recursive: true });
  const normalized = [];
  for (const seg of segments) {
    let source;
    let cues;
    if (seg.type === 'playwright') {
      const report = reports.find((r) => r.segmentId === seg.id);
      if (!report || report.error || !report.videoFile) {
        console.log(`      ${seg.id}: MISSING recording — excluded from composition (see evidence.json failures)`);
        continue;
      }
      source = path.join(rootDir, report.videoFile);
      const videoMs = report.videoDurationMs ?? 0;
      cues = cuesFromEvents(report.captionEvents ?? [], videoMs);
    } else {
      const r = renderedSegments.find((x) => x.seg === seg);
      if (!r) continue;
      source = r.video;
      cues = r.cues;
    }
    const out = path.join(segDir, `${seg.id}.mp4`);
    // Compose-time highlights are drawn BEFORE normalization: the rects come
    // from `winapp ui inspect` and are in the CAPTURE's pixel space, so they
    // must be applied while the video still has that geometry. Drawing after
    // normalize() scales the footage to 1920x1080 but leaves the rects at
    // capture scale, and the box lands in the letterbox margin.
    // Note this deliberately modifies the picture; the caption layer still does
    // not (validated below against the pre-caption concat).
    const hlReport = reports.find((r) => (r.segmentId ?? r.id) === seg.id);
    const highlights = hlReport?.highlights ?? [];
    let toNormalize = source;
    if (highlights.length > 0) {
      const highlighted = path.join(segDir, `${seg.id}.highlighted.mp4`);
      await renderHighlights(source, highlighted, highlights);
      toNormalize = highlighted;
      console.log(`      ${seg.id}: ${highlights.length} compose-time highlight(s) applied`);
    }

    await normalize(path.relative(rootDir, toNormalize).replace(/\\/g, '/'), path.relative(rootDir, out).replace(/\\/g, '/'), { cwd: rootDir });
    const info = await probe(path.relative(rootDir, out).replace(/\\/g, '/'), { cwd: rootDir });
    normalized.push({ seg, file: out, durationSec: info.durationSec, cues, sourceRel: path.relative(rootDir, source).replace(/\\/g, '/') });
    console.log(`      ${seg.id}: normalized ${info.durationSec.toFixed(2)}s (${info.codec} ${info.width}x${info.height} @ ${info.fps}fps)`);
  }

  // Final timeline + unified SRT.
  let offsetMs = 0;
  const timeline = [];
  for (const n of normalized) {
    const segMs = Math.round(n.durationSec * 1000);
    timeline.push({ id: n.seg.id, type: n.seg.type, startMs: offsetMs, durationMs: segMs });
    n.startMs = offsetMs;
    offsetMs += segMs;
  }
  const totalMs = offsetMs;

  // Per-segment SRTs (recording-/segment-relative) + unified proof.srt.
  const allCues = [];
  for (const n of normalized) {
    const relCues = n.cues.map((c) => ({ ...c, endMs: Math.min(c.endMs, Math.round(n.durationSec * 1000)) }));
    await fs.writeFile(path.join(rootDir, 'subtitles', `${n.seg.id}.srt`), buildSrt(relCues), 'utf8');
    for (const c of shiftCues(relCues, n.startMs, Math.round(n.durationSec * 1000))) allCues.push(c);
  }
  allCues.sort((a, b) => a.startMs - b.startMs);
  await fs.writeFile(path.join(rootDir, outName + '.srt'), buildSrt(allCues), 'utf8');

  // Emit the demo segment packages the PRODUCT path consumes
  // (`deckpilot render video` expects <dir>/<id>.webm + <id>.srt + report.json).
  // Without this step proof/segments/ silently goes stale and the CLI renders
  // whatever was recorded the first time it was ever run.
  for (const n of normalized) {
    if (n.seg.type !== 'playwright') continue;
    const report = reports.find((r) => r.segmentId === n.seg.id);
    if (!report || report.error || !report.videoFile) continue;
    const pkgDir = path.join(rootDir, 'segments', n.seg.id);
    await fs.rm(pkgDir, { recursive: true, force: true });
    await fs.mkdir(pkgDir, { recursive: true });
    const ext = path.extname(report.videoFile) || '.webm';
    await fs.copyFile(path.join(rootDir, report.videoFile), path.join(pkgDir, `${n.seg.id}${ext}`));
    await fs.copyFile(path.join(rootDir, 'subtitles', `${n.seg.id}.srt`), path.join(pkgDir, `${n.seg.id}.srt`));
    await fs.writeFile(
      path.join(pkgDir, 'report.json'),
      JSON.stringify(
        {
          id: n.seg.id,
          scenario: report.scenario,
          generatedAt: startedAt,
          sourceRecording: report.videoFile,
          sourceSubtitles: `subtitles/${n.seg.id}.srt`,
          // Provenance is recorded in two places by the harness: as a top-level
          // field from `finish({ takeSource })` and under `facts` from
          // `rec.fact('takeSource', ...)`. Read BOTH — collapsing them to null
          // when only one is populated would erase real provenance.
          takeSource: report.facts?.takeSource ?? report.takeSource ?? null,
          assertionCount: (report.assertions ?? []).length,
          assertions: report.assertions ?? [],
          captions: report.captionEvents ?? [],
        },
        null,
        2,
      ),
      'utf8',
    );
    console.log(`      ${n.seg.id}: segment package -> segments/${n.seg.id}/`);
  }

  // Concat (identical codec params) then embed captions as the single
  // caption layer (never burned into the picture — see lib/ffmpeg.mjs).
  const listFile = path.join(segDir, 'concat.txt');
  await fs.writeFile(listFile, normalized.map((n) => `file '${path.basename(n.file).replace(/\\/g, '/')}'`).join('\n'), 'utf8');
  const cleanRel = 'recordings/segments/proof-uncaptioned.mp4';
  await concat('recordings/segments/concat.txt', cleanRel, { cwd: rootDir });
  // Encode to a temp name, then replace proof.mp4 with retries: on Windows an
  // open media-player handle on the previous proof.mp4 would otherwise fail
  // the whole build at the last step.
  const tmpOut = outName + '-new.mp4';
  await embedSubtitles(cleanRel, outName + '.srt', tmpOut, { cwd: rootDir });
  const replaced = await replaceWithRetry(path.join(rootDir, tmpOut), path.join(rootDir, outName + '.mp4'));
  // Validate the file that was actually produced (proof.mp4, or the kept
  // temp encode if proof.mp4 was locked by an external player).
  const finalRel = replaced ? outName + '.mp4' : tmpOut;

  console.log('[7/7] validating');
  const finalInfo = await probe(finalRel, { cwd: rootDir });
  // `duration_target_sec` is canonical (it is what `deckpilot render video`
  // validates); `duration_target` is accepted as an alias so a storyboard does
  // not have to know which composer is reading it.
  const [targetMinSec, targetMaxSec] =
    storyboard.meta.duration_target_sec ?? storyboard.meta.duration_target ?? [60, 90];
  const validation = {
    durationSec: finalInfo.durationSec,
    durationTargetSec: [targetMinSec, targetMaxSec],
    durationWithinTarget: finalInfo.durationSec >= targetMinSec && finalInfo.durationSec <= targetMaxSec,
    resolution: `${finalInfo.width}x${finalInfo.height}`,
    resolutionOk: finalInfo.width === 1920 && finalInfo.height === 1080,
    fps: finalInfo.fps,
    fpsOk: Math.abs(finalInfo.fps - 30) < 0.5,
    codec: finalInfo.codec,
  };

  // Caption validation: single layer, embedded track synced to proof.srt.
  const proofSrtText = await fs.readFile(path.join(rootDir, outName + '.srt'), 'utf8');
  const captions = await validateCaptions({ finalRel, cleanRel, proofSrt: proofSrtText });
  console.log(`      captions: ${captions.ok ? 'OK' : 'FAILED'} (picture unmodified, track default-on, cues synced)`);

  // SRT structural sanity.
  const srtOk = allCues.every((c, i) => c.startMs < c.endMs && c.endMs <= totalMs + 250 &&
    (i === 0 || c.startMs >= allCues[i - 1].endMs - 5));
  validation.srtStructuralOk = srtOk;
  validation.totalCues = allCues.length;

  // Evidence manifest.
  const assertionFlat = reports.flatMap((r) => (r.assertions ?? []).map((a) => ({ segmentId: r.segmentId, ...a })));
  const evidence = {
    generatedAt: startedAt,
    finishedAt: new Date().toISOString(),
    experiment: 'Agent-generated feature verification video for srt-dubber',
    commit,
    tooling,
    feature: storyboard.meta,
    storyboard: { file: 'storyboard.yaml', segments: segments.map((s) => ({ id: s.id, type: s.type, title: s.title })) },
    timeline,
    segments: normalized.map((n) => ({
      id: n.seg.id, type: n.seg.type, source: n.sourceRel,
      normalized: `recordings/segments/${n.seg.id}.mp4`,
      startMs: n.startMs, durationMs: Math.round(n.durationSec * 1000),
      subtitles: `subtitles/${n.seg.id}.srt`,
    })),
    scenarios: reports.map((r) => ({
      id: r.segmentId ?? r.id,
      scenario: r.scenario,
      note: r.note,
      // How the footage was made and what the test inputs were. Recorded by the
      // harness; surfaced here because a provenance field that never reaches
      // the artifact is the same as not recording it. `takeSource` lives in two
      // places (top-level from finish(), under facts from rec.fact()) — read
      // both rather than reporting null for one of them.
      captureSource: r.captureSource ?? null,
      takeSource: r.facts?.takeSource ?? r.takeSource ?? null,
      videoFile: r.videoFile,
      subtitleFile: r.subtitleFile,
      videoDurationMs: r.videoDurationMs,
      recordedSpanMs: r.recordedSpanMs,
      assertionCount: (r.assertions ?? []).length,
      assertions: r.assertions ?? [],
      captions: r.captionEvents ?? [],
      consoleErrors: r.consoleErrors ?? [],
      facts: r.facts ?? {},
      error: r.error,
    })),
    totals: {
      assertions: assertionFlat.length,
      passed: assertionFlat.filter((a) => a.passed).length,
      failed: assertionFlat.filter((a) => !a.passed).length,
    },
    failures,
    video: {
      file: finalRel,
      deliveredAs: outName + '.mp4',
      replaceSucceeded: replaced,
      ...validation,
      subtitleTrack: 'mov_text (eng, default-on) — the single caption layer; the picture is not modified',
      captionDelivery: 'embedded subtitle track + adjacent proof.srt; never burned in (players render exactly one source)',
      unifiedSrt: outName + '.srt',
    },
    captions,
    readability: {
      policy: 'words per second of SETTLED slide time — only fully-revealed time counts, because content is not readable mid-reveal',
      maxWordsPerSettledSec: MAX_WORDS_PER_SETTLED_SEC,
      settleFraction: 0.65,
      slides: readabilitySlides,
      violationCount: readabilitySlides.filter((s) => !s.readable).length,
    },
    limitations: [
      'srt-dubber is a native FTXUI terminal app with no web UI, so Playwright cannot attach to it directly. The demo bridge (scenarios/lib/term.mjs) runs the REAL binary under a real ConPTY (node-pty) and renders its genuine ANSI output through xterm.js; Playwright drives that page with real keystrokes and records it. Every pixel of application output comes from the real process.',
      'Deckpilot has no headless slide-to-video renderer (its video features screen-record the VS Code window via an external recorder). The Deckpilot segments use the smallest workaround: the real renderer (apps/viewer + @cristianormazabal/deckpilot-preview) is captured per reveal state and assembled with FFmpeg. No slide pixels are synthesized.',
      'Take provenance: scenario 01 records takes through the real TUI with the real microphone. When the environment has no audible input (an unattended run may have a quiet room; measured max volume is recorded per take in evidence), the pipeline stages use synthesized stand-in takes — the documented deterministic automation path (srt-dubber README; the same approach DeckPilot e2e uses). The stand-ins are test INPUTS; all application behavior is real. Provenance is recorded per scenario as takeSource.',
      "Playwright's recordVideo writes variable-frame-rate VP8 WebM; segments are normalized to CFR 30fps H.264, so segment lengths round to frame boundaries (<=33ms per segment).",
      'Caption timestamps are wall-clock recording-relative, corrected by a measured ~120ms offset between Date.now() and the video clock (scenarios/diag-timing.mjs).',
      'Caption delivery is single-layer by design: embedded mov_text track (default-on) + adjacent proof.srt, never burned into the picture. An earlier cut burned captions in AND shipped the SRT; players auto-loading the SRT stacked two caption layers and the result was unreadable. This was a real defect found by review, not by the validator — the validator now proves the picture is bit-identical to the pre-caption concat so it cannot regress.',
      'Mouse highlighting is n/a for a keyboard-driven TUI; keystrokes are highlighted in the terminal page instead (top-right key chips). The web-viewer cursor overlay is not used in these segments.',
      'No audio track: narration and music are excluded by design.',
    ],
  };
  await fs.writeFile(path.join(rootDir, 'evidence' + outSfx + '.json'), JSON.stringify(evidence, null, 2), 'utf8');

  // README (kept in sync with actual results by the build).
  const readme = renderReadme({ evidence, storyboard });
  await fs.writeFile(path.join(rootDir, 'README' + outSfx + '.md'), readme, 'utf8');

  console.log('\nDone.');
  console.log(`  proof.mp4   ${finalInfo.width}x${finalInfo.height} @ ${finalInfo.fps}fps, ${finalInfo.durationSec.toFixed(2)}s, ${finalInfo.codec}`);
  console.log(`  assertions  ${evidence.totals.passed}/${evidence.totals.assertions} passed`);
  console.log(`  failures    ${failures.length}`);
  const validationIssues = !validation.durationWithinTarget || !validation.resolutionOk || !validation.fpsOk || !captions.ok || !srtOk;
  if (validationIssues) {
    console.log('  VALIDATION ISSUES — see evidence.json');
  }
  // Never conceal failures: a failed assertion, a scenario error or an
  // unreadable slide must fail the run so CI and reviewers actually see it.
  const failed = failures.length > 0 || validationIssues;
  console.log(failed ? `  RESULT: FAILED (${failures.length} failure(s))` : '  RESULT: PASSED');
  // ConPTY teardown agents can keep the event loop alive; the pipeline is done.
  process.exit(failed ? 1 : 0);
}

function renderReadme({ evidence, storyboard }) {
  const v = evidence.video;
  const t = evidence.totals;
  const timelineRows = evidence.timeline
    .map((s) => `| ${s.id} | ${s.type} | ${(s.startMs / 1000).toFixed(2)}s | ${(s.durationMs / 1000).toFixed(2)}s |`)
    .join('\n');
  const scenarioRows = evidence.scenarios
    .map((s) => {
      const passed = (s.assertions ?? []).filter((a) => a.passed).length;
      const total = (s.assertions ?? []).length;
      return `| \`${s.scenario}\` | ${s.note ?? ''} | ${total ? `${passed}/${total}` : 'ERROR'} | \`${s.videoFile ?? '—'}\` |`;
    })
    .join('\n');
  const failureSection = evidence.failures.length
    ? `## Failures\n\n${evidence.failures.map((f) => `- **${f.segmentId}** — ${f.name ? `${f.name}: expected \`${JSON.stringify(f.expected)}\`, got \`${JSON.stringify(f.actual)}\`` : f.error}`).join('\n')}\n`
    : `## Failures\n\nNone. ${t.passed}/${t.assertions} assertions passed in this run.\n`;
  const syncSummary = `Captions: **${evidence.captions.ok ? 'validated' : 'FAILED'}** — single layer (embedded mov_text track + \`proof.srt\`), picture never modified. ${evidence.captions.samples.filter((s) => s.kind === 'cue-sync').map((s) => `${s.cues} cues synced to proof.srt, max skew ${s.maxSkewMs}ms`).join(' ')}`;
  const takeSources = evidence.scenarios
    .map((s) => {
      // `takeSource` is resolved in the evidence assembly (facts OR top-level);
      // read that rather than re-deriving and losing one of the two sources.
      const ts = s.takeSource;
      const desc = typeof ts === 'string' ? ts : (ts?.source ?? 'n/a (TUI record scenario)');
      const capture = s.captureSource ? ` — captured via ${s.captureSource}` : '';
      return `- \`${s.id}\`: ${desc}${capture}`;
    })
    .join('\n');

  return `# Proof — srt-dubber feature verification

Evidence-based PR review artifact: a ${Math.round(v.durationSec)}s video (${v.resolution} @ ${Math.round(v.fps)}fps) that demonstrates and objectively verifies **srt-dubber** (${evidence.feature.feature}) — record one voice take per subtitle slot, re-sync after SRT edits, assemble a dubbed MP4.

Verified commits:
- **Feature under test — srt-dubber**: \`${evidence.commit.featureUnderTest?.sha ?? '?'}\` (${evidence.commit.featureUnderTest?.branch ?? '?'}, ${evidence.commit.featureUnderTest?.treeClean ? 'clean tree' : 'dirty tree'}) — "${evidence.commit.featureUnderTest?.subject ?? '?'}"
- **Slide renderer — deckpilot**: \`${evidence.commit.sha}\` (${evidence.commit.branch}, ${evidence.commit.treeClean ? 'clean tree' : 'dirty tree'}) — "${evidence.commit.subject}"

Generated ${evidence.generatedAt} by \`node proof/build.mjs\`. Nothing in this folder was hand-edited after generation; every number below comes from the run that produced the video.

## Two visually distinct segment types

- **DeckPilot segments** — explanatory slides authored in Deckpilot \`.deck.md\` format, rendered by the real Deckpilot web viewer (Reveal.js).
- **Playwright segments** — the REAL \`srt-dubber\` binary (native FTXUI terminal app) driven with real keystrokes: the TUI record flow, and real CLI commands typed into a real shell. Since the app has no web UI, it runs under a ConPTY rendered by xterm.js (\`scenarios/lib/term.mjs\`); Playwright records and drives that page. Assertions read the terminal screen AND real files on disk (ffprobe on takes and the dubbed MP4).

## Feature & acceptance criteria

- **AC1** — the TUI session screen parses the SRT into one slot per subtitle entry and shows take counters.
- **AC2** — the record flow (\`r\` record / \`s\` stop / \`n\` next) writes a real take per slot to \`takes/N.wav\` (48 kHz mono, real audio data) and the session counter advances to \`recorded: 3\`.
- **AC3** — \`--prepare\` trims/normalizes every take into \`processed/N.wav\` and reports the prepared count.
- **AC4** — \`--resync\` after an SRT edit preserves existing takes: matched by normalized text first, then by index — nothing orphaned.
- **AC5** — \`--assemble-with-takes\` produces \`output/<stem>-dubbed.mp4\` with a video stream (h264) and the dubbed audio (aac), preserving the source duration, plus \`voiceover.wav\`.
- **AC6** — edge case: with a take missing, assembly fails loudly — explicit error naming the missing subtitle index and a non-zero exit code.

## Results of this run

${t.failed === 0 ? `**${t.passed}/${t.assertions} assertions passed.**` : `**${t.passed}/${t.assertions} assertions passed — ${t.failed} FAILED (never concealed, see below).**`}

${failureSection}
${syncSummary}

Duration/resolution check: **${v.durationSec.toFixed(2)}s** (target 60–90s: ${v.durationWithinTarget ? 'OK' : 'OUT OF RANGE'}), **${v.resolution}** (${v.resolutionOk ? 'OK' : 'WRONG'}), **${v.fps} fps** (${v.fpsOk ? 'OK' : 'WRONG'}), codec ${v.codec}. SRT structure: ${v.srtStructuralOk ? 'OK' : 'INVALID'} (${v.totalCues} cues).

### Take provenance (inputs, not app behavior)

${takeSources}

## Timeline

| segment | type | start | duration |
|---|---|---|---|
${timelineRows}

## Scenarios (executable, unattended)

| scenario | what it does | assertions | raw recording |
|---|---|---|---|
${scenarioRows}

Raw recordings (\`recordings/raw/*.webm\`, untouched Playwright output) are preserved independently of the edited video. Recording-relative captions are exported per segment in \`subtitles/\`; the final timeline captions are in \`proof.srt\`. Captions are delivered as an embedded \`mov_text\` track (default-on) plus the adjacent \`proof.srt\` — **never burned into the picture**, so a player auto-loading the SRT file cannot stack two caption layers.

## Layout

\`\`\`text
proof/
├── storyboard.yaml     # segment order, slide picks, deckpilot captions
├── slides/             # Deckpilot deck sources (*.deck.md, real deck format)
├── scenarios/          # executable Playwright scenarios + harness + terminal bridge
│   ├── lib/            # harness, ConPTY<->xterm bridge, fixtures
│   └── workspace/      # generated demo project (demo.mp4, demo.srt, takes/, output/)
├── recordings/
│   ├── raw/            # untouched Playwright .webm + per-scenario reports
│   ├── segments/       # normalized 1920x1080/30fps segments + concat
│   └── sync-check/     # frames extracted during subtitle-sync validation
├── subtitles/          # per-segment SRTs (recording-relative)
├── evidence.json       # commit, assertions, failures, limitations, validation
├── proof.srt           # unified SRT on the final timeline
├── proof.mp4           # final video (clean picture + embedded subtitle track)
└── README.md
\`\`\`

## Regenerate from source

\`\`\`bash
cd proof
npm install                # playwright + node-pty + xterm.js
npx playwright install chromium
node build.mjs             # full pipeline (builds the Deckpilot slide renderer first)
# node build.mjs --skip-app-build   # reuse an existing viewer build
\`\`\`

Prerequisites on PATH: Node 20+, git, FFmpeg (\`ffmpeg\` + \`ffprobe\`), and the srt-dubber binary at \`P:\\Projects\\srt-dubber\\build\\Release\\srt-dubber.exe\` (override with \`SRT_DUBBER_EXE\`). Everything runs unattended — no OBS, no manual editing, no extra LLM dependencies.

## Storyboard

${storyboard.segments.map((s) => `- **${s.id}** (${s.type}) — ${s.title}`).join('\n')}

## Limitations & workarounds

${evidence.limitations.map((l) => `- ${l}`).join('\n')}

## Missing Deckpilot capabilities this experiment surfaced

- **Headless slide-to-video rendering.** Deckpilot can only screen-record a live VS Code window with an external recorder. A deterministic "render this deck to MP4" (slides → frames → video, with SRT export) would replace the screenshot-stitching workaround used here.
- **First-class caption export tied to rendered output.** Deckpilot exports SRT for recorded walkthroughs, but not for a rendered slide video; caption timing for slide segments had to be authored in \`storyboard.yaml\`.
- **Programmatic render API.** \`@cristianormazabal/deckpilot-preview\` renders in-browser only; a headless render entry point (returning per-slide PNG/HTML) would make automated evidence generation like this trivial.
`;
}

await main();
