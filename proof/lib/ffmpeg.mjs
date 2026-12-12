/**
 * FFmpeg/ffprobe helpers for the proof pipeline.
 * All commands run with cwd = proof root and relative paths so the Windows
 * subtitles filter never has to deal with drive-letter colons.
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

/** Run ffmpeg with args (array form, no shell). */
export async function ffmpeg(args, { cwd } = {}) {
  const { stdout, stderr } = await execFileAsync('ffmpeg', ['-hide_banner', '-y', ...args], {
    cwd,
    maxBuffer: 32 * 1024 * 1024,
    windowsHide: true,
  });
  return { stdout, stderr };
}

/** Probe a media file: duration (s), video stream codec/size/fps. */
export async function probe(file, { cwd } = {}) {
  const { stdout } = await execFileAsync(
    'ffprobe',
    [
      '-v', 'error',
      '-select_streams', 'v:0',
      '-show_entries', 'stream=codec_name,width,height,r_frame_rate,avg_frame_rate',
      '-show_entries', 'format=duration',
      '-of', 'json',
      file,
    ],
    { cwd, windowsHide: true },
  );
  const json = JSON.parse(stdout);
  const stream = json.streams?.[0] ?? {};
  const [num, den] = String(stream.avg_frame_rate ?? stream.r_frame_rate ?? '0/1').split('/').map(Number);
  return {
    durationSec: Number(json.format?.duration ?? 0),
    codec: stream.codec_name ?? null,
    width: stream.width ?? 0,
    height: stream.height ?? 0,
    fps: den ? num / den : 0,
  };
}

/**
 * Normalize a segment to the delivery spec: 1920x1080, 30fps CFR, H.264,
 * yuv420p, no audio. Letterboxes anything with a different aspect ratio.
 */
export async function normalize(input, output, { cwd } = {}) {
  await ffmpeg(
    [
      '-i', input,
      '-vf',
        'fps=30,scale=1920:1080:force_original_aspect_ratio=decrease,' +
        'pad=1920:1080:(ow-iw)/2:(oh-ih)/2,setsar=1,format=yuv420p',
      '-c:v', 'libx264', '-preset', 'medium', '-crf', '20',
      '-pix_fmt', 'yuv420p',
      '-an',
      output,
    ],
    { cwd },
  );
}

/** Turn a still PNG into a constant-duration segment. */
export async function stillToVideo(png, seconds, output, { cwd } = {}) {
  await ffmpeg(
    [
      '-loop', '1',
      '-framerate', '30',
      '-t', String(seconds),
      '-i', png,
      '-vf', 'fps=30,scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2,setsar=1,format=yuv420p',
      '-c:v', 'libx264', '-preset', 'medium', '-crf', '20',
      '-pix_fmt', 'yuv420p',
      '-an',
      output,
    ],
    { cwd },
  );
}

/** Concat normalized segments (identical codec params) stream-copy. */
export async function concat(listFile, output, { cwd } = {}) {
  await ffmpeg(['-f', 'concat', '-safe', '0', '-i', listFile, '-c', 'copy', output], { cwd });
}

/**
 * Embed captions as a subtitle track (the ONLY caption layer).
 *
 * The picture is never modified — the video stream is copied bit-for-bit.
 * Captions are NOT burned in: players (VLC, mpv, ...) auto-load an adjacent
 * proof.srt by basename, and burned-in text plus a rendered subtitle file
 * stack two caption layers on top of each other — unreadable. A single
 * embedded track (default-on) + the external SRT guarantees exactly one
 * caption layer no matter which source the player picks.
 */
export async function embedSubtitles(video, srtPath, output, { cwd } = {}) {
  await ffmpeg(
    [
      '-i', video,
      '-i', srtPath,
      '-map', '0:v:0',
      '-map', '1:0',
      '-c:v', 'copy', // video untouched
      '-c:s', 'mov_text',
      '-metadata:s:s:0', 'language=eng',
      '-disposition:s:0', 'default',
      '-movflags', '+faststart',
      output,
    ],
    { cwd },
  );
}

/** Decode-hash of the video stream (proves the picture was never altered). */
export async function videoStreamMd5(file, { cwd } = {}) {
  const { stdout } = await ffmpeg(['-v', 'error', '-i', file, '-map', '0:v:0', '-f', 'md5', '-'], { cwd });
  return stdout.trim();
}

/** Extract the embedded subtitle track as SRT text. */
export async function extractEmbeddedSrt(file, { cwd } = {}) {
  const { stdout } = await ffmpeg(['-v', 'error', '-i', file, '-map', '0:s:0', '-c:s', 'srt', '-f', 'srt', '-'], { cwd });
  return stdout;
}

/** ffprobe info for the subtitle stream (codec + default disposition). */
export async function probeSubtitleStream(file, { cwd } = {}) {
  const { stdout } = await execFileAsync(
    'ffprobe',
    ['-v', 'error', '-select_streams', 's:0', '-show_entries',
      'stream=codec_name:disposition=default', '-of', 'json', file],
    { cwd, windowsHide: true },
  );
  const json = JSON.parse(stdout);
  const s = json.streams?.[0] ?? {};
  return { codec: s.codec_name ?? null, default: s.disposition?.default ?? 0 };
}

/** Extract one frame as PNG at time t (seconds). */
export async function extractFrame(video, t, output, { cwd } = {}) {
  await ffmpeg(['-ss', String(t), '-i', video, '-frames:v', '1', '-q:v', '2', output], { cwd });
}
