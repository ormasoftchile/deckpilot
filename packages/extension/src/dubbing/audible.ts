/**
 * Take audio extents — the audible span of a narration take.
 *
 * Recorded takes carry breathing room at their edges. Scheduling by the raw
 * file duration spaces clips on the wrong clock: every inter-clip gap grows
 * by the takes' trailing/leading silence and the word-tie drifts by the
 * lead-in. Measuring the AUDIBLE extent lets the planner schedule speech
 * exactly and lets staging trim the edges from the copies the assembler
 * reads (originals are never modified).
 */

import * as cp from 'child_process';

export interface TakeAudioExtent {
  /** Raw media duration of the take file */
  durationMs: number;
  /** Silence before the speech starts */
  leadMs: number;
  /** Silence after the speech ends */
  tailMs: number;
  /** durationMs - leadMs - tailMs — the spoken span */
  audibleMs: number;
}

const SILENCE_THRESHOLD_DB = -40;
const SILENCE_MIN_MS = 80;

/** Parse silencedetect output into edge silences. Pure — unit-tested. */
export function parseSilenceEdges(
  silencedetectOutput: string,
  durationMs: number,
): { leadMs: number; tailMs: number } {
  const starts: number[] = [];
  const ends: number[] = [];
  for (const line of silencedetectOutput.split('\n')) {
    const start = /silence_start:\s*(-?[0-9.]+)/.exec(line);
    if (start) {
      starts.push(parseFloat(start[1]));
    }
    const end = /silence_end:\s*([0-9.]+)/.exec(line);
    if (end) {
      ends.push(parseFloat(end[1]));
    }
  }
  const toMs = (seconds: number): number => Math.round(seconds * 1000);
  // Leading silence: a silence interval that starts at (or before) 0.
  const leadMs = starts.length > 0 && starts[0] <= 0.05 ? toMs(ends[0] ?? 0) : 0;
  // Trailing silence: a silence interval that runs to the end.
  const tailStart = starts.length > 0 ? starts[starts.length - 1] : undefined;
  const tailEnd = ends.length > 0 ? ends[ends.length - 1] : undefined;
  const tailMs = tailStart !== undefined && tailEnd !== undefined && tailEnd >= durationMs / 1000 - 0.05
    ? toMs(durationMs / 1000 - tailStart)
    : 0;
  return { leadMs, tailMs };
}

const extentCache = new Map<string, TakeAudioExtent>();

/**
 * Measure a take's audible extent with ffmpeg (cached per file+mtime).
 * Returns undefined when the probe fails — callers fall back to the raw
 * duration.
 */
export async function measureTakeAudio(filePath: string): Promise<TakeAudioExtent | undefined> {
  try {
    const stat = await import('fs').then(fs => fs.promises.stat(filePath));
    const cacheKey = `${filePath}:${stat.mtimeMs}:${stat.size}`;
    const cached = extentCache.get(cacheKey);
    if (cached) {
      return cached;
    }

    const probe = await new Promise<{ durationMs: number; output: string }>((resolve, reject) => {
      cp.execFile(
        'ffmpeg',
        ['-hide_banner', '-i', filePath, '-af', `silencedetect=n=${SILENCE_THRESHOLD_DB}dB:d=${SILENCE_MIN_MS / 1000}`, '-f', 'null', '-'],
        { timeout: 15_000, windowsHide: true },
        (_error, _stdout, stderr) => {
          const duration = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(stderr);
          if (!duration) {
            reject(new Error('no duration in ffmpeg output'));
            return;
          }
          const durationMs = Math.round(
            (parseInt(duration[1], 10) * 3600 + parseInt(duration[2], 10) * 60 + parseFloat(duration[3])) * 1000,
          );
          resolve({ durationMs, output: stderr });
        },
      );
    });

    const { leadMs, tailMs } = parseSilenceEdges(probe.output, probe.durationMs);
    const extent: TakeAudioExtent = {
      durationMs: probe.durationMs,
      leadMs,
      tailMs,
      audibleMs: Math.max(1, probe.durationMs - leadMs - tailMs),
    };
    extentCache.set(cacheKey, extent);
    return extent;
  } catch {
    return undefined;
  }
}

/**
 * Copy a take with its edge silence trimmed (source is never modified).
 * Returns false when the trim fails — callers keep the original.
 */
export async function trimTakeAudio(
  sourcePath: string,
  destPath: string,
  extent: TakeAudioExtent,
): Promise<boolean> {
  try {
    const startSec = extent.leadMs / 1000;
    const endSec = (extent.durationMs - extent.tailMs) / 1000;
    await new Promise<void>((resolve, reject) => {
      cp.execFile(
        'ffmpeg',
        [
          '-hide_banner', '-loglevel', 'error', '-y',
          '-i', sourcePath,
          '-af', `atrim=start=${startSec.toFixed(3)}:end=${endSec.toFixed(3)},asetpts=PTS-STARTPTS`,
          destPath,
        ],
        { timeout: 30_000, windowsHide: true },
        (error) => (error ? reject(error) : resolve()),
      );
    });
    return true;
  } catch {
    return false;
  }
}
