/**
 * `deckpilot render video <storyboard.yaml>` — headless video rendering.
 *
 * Renders Deckpilot deck segments headlessly (the REAL @cristianormazabal/deckpilot-preview
 * surface in Chromium), ingests externally recorded demo segment packages,
 * composes them with the unified caption timeline, and validates the result.
 *
 * Output in --out (default: <storyboard dir>/proof/):
 *   proof.mp4      clean picture + embedded mov_text caption track
 *   proof.srt      unified captions on the final timeline
 *   render-report.json  segments, timeline, validation measurements
 */
import * as fsp from 'fs/promises';
import * as fs from 'fs';
import * as path from 'path';
import * as yaml from 'js-yaml';
import {
  captureSegment,
  composeSegments,
  captionsToCues,
  validateManifest,
  parseSrt,
  formatSlide,
  MAX_WORDS_PER_SETTLED_SEC,
  DEFAULT_NARRATION_WORDS_PER_SECOND,
  MAX_NARRATION_SPEEDUP,
  measureSlideNarration,
  formatNarrationCue,
  type SlideNarration,
  type SegmentInput,
  type SlideReadability,
  type StoryboardManifest,
  type StoryboardSegment,
} from '@cristianormazabal/deckpilot-render';

function log(msg: string): void {
  process.stdout.write(msg + '\n');
}

/** Locate the render surface (built apps/viewer) or fail with guidance. */
function resolveSurfaceDir(storyboardDir: string): string {
  const env = process.env.DECKPILOT_RENDER_SURFACE;
  if (env) return env;
  const bundled = path.join(__dirname, 'viewer');
  if (fs.existsSync(path.join(bundled, 'index.html'))) return bundled;
  // Monorepo layout: <repo>/packages/cli -> <repo>/apps/viewer/dist
  const fromPkg = path.resolve(__dirname, '..', '..', '..', 'apps', 'viewer', 'dist');
  if (fs.existsSync(path.join(fromPkg, 'index.html'))) return fromPkg;
  // Walk up from the storyboard as a fallback.
  let dir = storyboardDir;
  for (let i = 0; i < 6; i++) {
    const candidate = path.join(dir, 'apps', 'viewer', 'dist');
    if (fs.existsSync(path.join(candidate, 'index.html'))) return candidate;
    dir = path.dirname(dir);
  }
  throw new Error(
    'deckpilot render video needs the bundled render surface. Reinstall the CLI or build from source.\n' +
    'Build it:  npm run --workspace @cristianormazabal/deckpilot-viewer build\n' +
    'Or point DECKPILOT_RENDER_SURFACE at a built viewer directory.',
  );
}

/** Load a demo segment package: <dir>/<id>.webm|mp4 + <id>.srt. */
async function loadDemoSegment(seg: StoryboardSegment & { type: 'demo' }, storyboardDir: string): Promise<SegmentInput> {
  const pkgDir = path.resolve(storyboardDir, seg.package);
  const videoCandidates = ['.webm', '.mp4', '.mkv'].map((e) => path.join(pkgDir, `${seg.id}${e}`));
  const video = videoCandidates.find((f) => fs.existsSync(f));
  if (!video) {
    throw new Error(`segment '${seg.id}': no ${seg.id}.{webm,mp4} found in ${pkgDir}`);
  }
  const srtFile = path.join(pkgDir, `${seg.id}.srt`);
  if (!fs.existsSync(srtFile)) {
    throw new Error(`segment '${seg.id}': missing ${seg.id}.srt in ${pkgDir}`);
  }
  return {
    id: seg.id,
    video,
    cues: parseSrt(fs.readFileSync(srtFile, 'utf8')),
    kind: 'playwright demo',
  };
}

export async function runRenderVideo(args: string[]): Promise<number> {
  const flags = new Set(args.filter((a) => a.startsWith('--')));
  const values = args.filter((a) => !a.startsWith('--'));
  const manifestPath = values[0];
  if (!manifestPath) {
    process.stderr.write('deckpilot render video: missing <storyboard.yaml>\n');
    return 2;
  }
  const storyboardPath = path.resolve(manifestPath);
  if (!fs.existsSync(storyboardPath)) {
    process.stderr.write(`deckpilot render video: file not found: ${storyboardPath}\n`);
    return 2;
  }
  const storyboardDir = path.dirname(storyboardPath);
  const outIdx = args.indexOf('--out');
  const outDir = outIdx >= 0 && args[outIdx + 1]
    ? path.resolve(args[outIdx + 1])
    : path.join(storyboardDir, 'proof');

  // 1) Parse + validate the manifest.
  const manifest = yaml.load(fs.readFileSync(storyboardPath, 'utf8')) as StoryboardManifest;
  const errors = validateManifest(manifest);
  if (errors.length > 0) {
    for (const e of errors) process.stderr.write(`deckpilot render video: ${e}\n`);
    return 2;
  }
  log(`storyboard: ${manifest.meta.title} — ${manifest.segments.length} segment(s)`);
  await fsp.mkdir(outDir, { recursive: true });

  // 2) Produce each segment (headless capture or demo package ingest).
  const segmentInputs: SegmentInput[] = [];
  const captureReport: unknown[] = [];
  const readabilityViolations: Array<SlideReadability & { segment: string }> = [];
  const narrationRate = manifest.meta.narration_words_per_second ?? DEFAULT_NARRATION_WORDS_PER_SECOND;
  const slideNarration: Array<SlideNarration & { segment: string; slide: number }> = [];
  for (const seg of manifest.segments) {
    if (seg.type === 'demo') {
      const input = await loadDemoSegment(seg, storyboardDir);
      segmentInputs.push(input);
      log(`  ${seg.id}: demo package ${seg.package} (${input.cues.length} cues)`);
      captureReport.push({ id: seg.id, type: 'demo', package: seg.package, cues: input.cues.length });
      continue;
    }
    const deckPath = path.resolve(storyboardDir, seg.deck);
    if (!fs.existsSync(deckPath)) {
      process.stderr.write(`deckpilot render video: segment '${seg.id}': deck not found: ${deckPath}\n`);
      return 2;
    }
    const segOut = path.join(outDir, 'frames', seg.id);
    log(`  ${seg.id}: rendering ${seg.deck} [${seg.slides.join(', ')}]...`);
    const cap = await captureSegment({
      deckPath,
      slides: seg.slides,
      slideDurationSec: seg.slide_duration,
      outDir: segOut,
      surfaceDir: resolveSurfaceDir(storyboardDir),
      theme: seg.theme,
    });
    // Demo-package contract: <id>.srt alongside the video. Deckpilot segments
    // carry authored captions from the storyboard, anchored to the MEASURED
    // settle time of the slide each caption belongs to.
    segmentInputs.push({
      id: seg.id,
      video: cap.videoFile,
      cues: captionsToCues(seg.captions, Math.round(cap.durationSec * 1000), {
        slideDurationSec: seg.slide_duration,
        slideTimings: cap.slides.map((s) => ({ order: s.order, settleSec: s.settleSec })),
      }),
      kind: 'deckpilot slides',
    });
    for (const s of cap.readability) {
      log(`    ${formatSlide(s)}`);
      if (!s.readable) readabilityViolations.push({ segment: seg.id, ...s });
    }
    for (const slide of cap.slides) {
      const texts = (seg.captions ?? []).filter(caption => caption.slide === slide.order ||
        (caption.slide === undefined && (caption.at ?? 0) >= slide.order * seg.slide_duration &&
          (caption.at ?? 0) < (slide.order + 1) * seg.slide_duration)).map(caption => caption.text);
      const entry = measureSlideNarration({ texts, durationSec: seg.slide_duration, revealSec: slide.revealMs / 1000, wordsPerSecond: narrationRate });
      slideNarration.push({ segment: seg.id, slide: slide.slideIndex, ...entry });
      log(`    slide ${slide.slideIndex}: narration ${entry.pass ? 'PASS' : 'FAIL'} | needs ${entry.requiredSec.toFixed(3)}s including reveal | has ${entry.durationSec.toFixed(3)}s`);
    }
    log(`  ${seg.id}: ${cap.states.length} states, ${cap.durationSec.toFixed(2)}s`);
    captureReport.push({ id: seg.id, type: 'deckpilot', deck: seg.deck, ...cap, videoFile: path.relative(outDir, cap.videoFile) });
  }

  // 3) Compose + validate.
  log('composing...');
  const result = await composeSegments(segmentInputs, {
    outDir,
    durationTargetSec: manifest.meta.duration_target_sec,
    narrationWordsPerSecond: narrationRate,
  });

  const v = result.validation;
  const readabilityOk = readabilityViolations.length === 0;
  const narrationOk = v.narration && slideNarration.every(slide => slide.pass);
  const ok = v.durationWithinTarget && v.resolutionOk && v.fpsOk && v.srtStructuralOk &&
    v.frameParametersUniform && v.pictureUnmodified && v.trackDefault && v.cueSync && readabilityOk && narrationOk;
  for (const [index, cue] of result.narration.cues.entries()) log(`  ${formatNarrationCue(cue, index)}`);
  const report = {
    generatedAt: new Date().toISOString(),
    storyboard: path.relative(process.cwd(), storyboardPath),
    meta: manifest.meta,
    segments: result.timeline,
    capture: captureReport,
    narration: { ...result.narration, maxSpeedup: MAX_NARRATION_SPEEDUP, slides: slideNarration, ok: narrationOk },
    readability: {
      policy: 'words per second of SETTLED slide time — only fully-revealed time counts',
      maxWordsPerSettledSec: MAX_WORDS_PER_SETTLED_SEC,
      violations: readabilityViolations,
      ok: readabilityOk,
    },
    video: {
      file: 'proof.mp4',
      srtFile: 'proof.srt',
      durationSec: result.totalMs / 1000,
      frameParameters: result.frameParameters,
      ...v,
    },
    validation: {
      ...v,
      readabilityOk,
      narration: narrationOk,
      captionDelivery: 'embedded mov_text track (default-on) + adjacent proof.srt; picture never modified',
    },
  };
  await fsp.writeFile(path.join(outDir, 'render-report.json'), JSON.stringify(report, null, 2), 'utf8');

  log('');
  log(`proof.mp4  ${(result.totalMs / 1000).toFixed(2)}s  ${v.resolutionOk ? '1920x1080' : 'WRONG SIZE'}  ${v.fpsOk ? '30fps' : 'WRONG FPS'}`);
  log(`proof.srt  ${v.totalCues} cues  maxSkew ${v.maxSkewMs}ms`);
  log(`frame parameters: ${v.frameParametersUniform ? 'uniform' : 'CHANGED'} | ${result.frameParameters.frameCount} frames | ${result.frameParameters.profiles.length} profile(s)`);
  log(`validation: ${ok ? 'ALL PASS' : 'FAILED'} (duration ${v.durationWithinTarget ? 'ok' : 'OUT OF TARGET'} | picture ${v.pictureUnmodified ? 'unmodified' : 'MODIFIED'} | track ${v.trackDefault ? 'default' : 'NOT DEFAULT'} | cueSync ${v.cueSync ? 'ok' : 'MISMATCH'} | readability ${readabilityOk ? 'ok' : `${readabilityViolations.length} SLIDE(S) TOO DENSE`} | narration ${narrationOk ? 'PASS' : 'FAIL'})`);
  for (const r of readabilityViolations) {
    log(`  UNREADABLE ${r.segment} ${formatSlide(r)}`);
  }
  log(`report: ${path.join(outDir, 'render-report.json')}`);
  void flags;
  return ok ? 0 : 1;
}
