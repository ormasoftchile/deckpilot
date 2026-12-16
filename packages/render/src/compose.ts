/**
 * Segment composition: the mechanical heart of `deckpilot render video`.
 *
 * Takes rendered segments (video + cues each) and produces the final MP4 +
 * unified SRT:
 *   1. normalize every segment (1920x1080, 30fps CFR, H.264)
 *   2. measure each normalized duration (post-rounding — planned durations
 *      drift by <=33ms per segment and must not be used for offsets)
 *   3. shift each segment's cues onto the final timeline
 *   4. concat segments, write unified SRT, embed as the single caption layer
 *   5. validate: picture unmodified, track default-on, cues synced, budget
 *
 * Ported from the proof-experiment compose block; timing contracts preserved.
 */
import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import {
  probe,
  normalize,
  concatSegments,
  embedSubtitles,
  videoStreamMd5,
  extractEmbeddedSrt,
  probeSubtitleStream,
  scanFrameParameters,
  type FrameParameterScan,
} from './ffmpeg';
import { buildSrt, parseSrt, shiftCues, type CaptionCue } from './srt';
import { measureNarration, DEFAULT_NARRATION_WORDS_PER_SECOND, type NarrationCue } from './narration';

/** A rendered segment ready to compose: video file + its own cues. */
export interface SegmentInput {
  id: string;
  /** Source video (any format ffmpeg reads; normalized on ingest). */
  video: string;
  /** Cues on THIS segment's timeline (ms from segment start). */
  cues: CaptionCue[];
  /** Provenance label for the report (e.g. 'deckpilot slides', 'playwright demo'). */
  kind: string;
}

export interface ComposeResult {
  videoFile: string;
  srtFile: string;
  timeline: Array<{ id: string; kind: string; startMs: number; durationMs: number }>;
  totalMs: number;
  narration: { wordsPerSecond: number; cues: NarrationCue[] };
  frameParameters: FrameParameterScan;
  validation: {
    durationWithinTarget: boolean;
    resolutionOk: boolean;
    fpsOk: boolean;
    frameParametersUniform: boolean;
    srtStructuralOk: boolean;
    pictureUnmodified: boolean;
    trackDefault: boolean;
    cueSync: boolean;
    narration: boolean;
    totalCues: number;
    maxSkewMs: number;
  };
}

export interface ComposeOptions {
  /** Directory for intermediates + outputs. */
  outDir: string;
  /** 60-90s target window for the finished video. */
  durationTargetSec?: [number, number];
  narrationWordsPerSecond?: number;
}

export async function composeSegments(
  segments: SegmentInput[],
  options: ComposeOptions,
): Promise<ComposeResult> {
  const { outDir } = options;
  const [minSec, maxSec] = options.durationTargetSec ?? [60, 90];
  const segDir = path.join(outDir, 'segments');
  await fs.mkdir(segDir, { recursive: true });

  // 1) + 2) normalize + measure.
  const normalized: Array<{ input: SegmentInput; file: string; durationMs: number }> = [];
  for (const seg of segments) {
    const file = path.join(segDir, `${seg.id}.mp4`);
    await normalize(seg.video, file);
    const info = await probe(file);
    normalized.push({ input: seg, file, durationMs: Math.round(info.durationSec * 1000) });
  }

  // 3) timeline + unified SRT.
  let offsetMs = 0;
  const timeline: ComposeResult['timeline'] = [];
  const allCues: CaptionCue[] = [];
  for (const n of normalized) {
    timeline.push({ id: n.input.id, kind: n.input.kind, startMs: offsetMs, durationMs: n.durationMs });
    const rel = n.input.cues.map((c) => ({ ...c, endMs: Math.min(c.endMs, n.durationMs) }));
    allCues.push(...shiftCues(rel, offsetMs, n.durationMs));
    offsetMs += n.durationMs;
  }
  allCues.sort((a, b) => a.startMs - b.startMs);
  const totalMs = offsetMs;
  const srtFile = path.join(outDir, 'proof.srt');
  await fs.writeFile(srtFile, buildSrt(allCues), 'utf8');

  // 4) concat + embed (single caption layer).
  const listFile = path.join(segDir, 'concat.txt');
  await fs.writeFile(
    listFile,
    normalized.map((n) => `file '${path.basename(n.file)}'`).join('\n'),
    'utf8',
  );
  const cleanFile = path.join(segDir, 'proof-uncaptioned.mp4');
  await concatSegments(listFile, cleanFile);
  const videoFile = path.join(outDir, 'proof.mp4');
  await embedSubtitles(cleanFile, srtFile, videoFile);

  // 5) validate.
  const finalInfo = await probe(videoFile);
  const frameParameters = await scanFrameParameters(videoFile);
  const md5Clean = await videoStreamMd5(cleanFile);
  const md5Final = await videoStreamMd5(videoFile);
  const pictureUnmodified = md5Clean === md5Final && md5Final.length > 0;

  const track = await probeSubtitleStream(videoFile);
  const trackDefault = track.codec === 'mov_text' && track.default === 1;

  const expected = parseSrt(await fs.readFile(srtFile, 'utf8'));
  const embedded = parseSrt(await extractEmbeddedSrt(videoFile));
  let maxSkewMs = 0;
  let mismatches = 0;
  for (let i = 0; i < Math.min(expected.length, embedded.length); i++) {
    const skew = Math.max(
      Math.abs(embedded[i].startMs - expected[i].startMs),
      Math.abs(embedded[i].endMs - expected[i].endMs),
    );
    maxSkewMs = Math.max(maxSkewMs, skew);
    if (skew > 120 || embedded[i].text !== expected[i].text) mismatches++;
  }
  const cueSync = mismatches === 0 && embedded.length === expected.length && expected.length > 0;
  const wordsPerSecond = options.narrationWordsPerSecond ?? DEFAULT_NARRATION_WORDS_PER_SECOND;
  const narrationCues = measureNarration(expected, wordsPerSecond);

  const srtStructuralOk = allCues.every(
    (c, i) => c.startMs < c.endMs && c.endMs <= totalMs + 250 && (i === 0 || c.startMs >= allCues[i - 1].endMs - 5),
  );

  return {
    videoFile,
    srtFile,
    timeline,
    totalMs,
    narration: { wordsPerSecond, cues: narrationCues },
    frameParameters,
    validation: {
      durationWithinTarget: finalInfo.durationSec >= minSec && finalInfo.durationSec <= maxSec,
      resolutionOk: finalInfo.width === 1920 && finalInfo.height === 1080,
      fpsOk: Math.abs(finalInfo.fps - 30) < 0.5,
      frameParametersUniform: frameParameters.uniform,
      srtStructuralOk,
      pictureUnmodified,
      trackDefault,
      cueSync,
      narration: narrationCues.every(cue => cue.pass),
      totalCues: allCues.length,
      maxSkewMs,
    },
  };
}
