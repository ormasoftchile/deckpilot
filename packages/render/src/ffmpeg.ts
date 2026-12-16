/**
 * ffmpeg/ffprobe primitives for the render pipeline.
 *
 * Ported from the proven proof-experiment pipeline (proof/lib/ffmpeg.mjs).
 * Everything here is file-in/file-out; no vscode, no browser. Requires
 * `ffmpeg` + `ffprobe` on PATH (same contract as the extension's recorder).
 */
import { execFile, spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';

const ex = promisify(execFile);

async function ffmpeg(args: string[]): Promise<{ stdout: string; stderr: string }> {
  const { stdout, stderr } = await ex('ffmpeg', ['-hide_banner', '-y', ...args], {
    maxBuffer: 32 * 1024 * 1024,
    windowsHide: true,
  });
  return { stdout, stderr };
}

export interface ProbeInfo {
  durationSec: number;
  codec: string | null;
  width: number;
  height: number;
  fps: number;
}

export interface FrameParameterScan {
  uniform: boolean;
  frameCount: number;
  profiles: Array<{ parameters: Record<string, string>; frameCount: number; firstFrame: number }>;
}

export function scanFrameParameters(file: string): Promise<FrameParameterScan> {
  const fields = ['width', 'height', 'pix_fmt', 'sample_aspect_ratio', 'color_range',
    'color_space', 'color_transfer', 'color_primaries', 'chroma_location', 'alpha_mode'];
  return new Promise((resolve, reject) => {
    const child = spawn('ffprobe', ['-v', 'error', '-select_streams', 'v:0',
      '-show_entries', `frame=${fields.join(',')}:frame_side_data=`,
      '-of', 'compact=p=0:nk=0', file], { windowsHide: true });
    const lines = createInterface({ input: child.stdout });
    const profiles = new Map<string, FrameParameterScan['profiles'][number]>();
    let frameCount = 0;
    let stderr = '';
    child.stderr.on('data', chunk => { stderr = (stderr + String(chunk)).slice(-65536); });
    lines.on('line', line => {
      if (!line.trim()) return;
      const frame = Object.fromEntries(line.split('|').map(field => field.split('=')));
      const parameters = Object.fromEntries(fields.map(field => [field, frame[field] ?? 'unknown']));
      const signature = JSON.stringify(parameters);
      const profile = profiles.get(signature);
      if (profile) profile.frameCount++;
      else profiles.set(signature, { parameters, frameCount: 1, firstFrame: frameCount });
      frameCount++;
    });
    child.once('error', reject);
    child.once('close', code => {
      if (code !== 0 || stderr.trim()) {
        reject(new Error(`ffprobe frame scan failed (${code}): ${stderr}`));
        return;
      }
      resolve({ uniform: frameCount > 0 && profiles.size === 1, frameCount, profiles: [...profiles.values()] });
    });
  });
}

/** Probe the first video stream: duration, codec, size, frame rate. */
export async function probe(file: string): Promise<ProbeInfo> {
  const { stdout } = await ex('ffprobe', [
    '-v', 'error',
    '-select_streams', 'v:0',
    '-show_entries', 'stream=codec_name,width,height,avg_frame_rate',
    '-show_entries', 'format=duration',
    '-of', 'json', file,
  ], { windowsHide: true });
  const json = JSON.parse(stdout) as {
    streams?: Array<{ codec_name?: string; width?: number; height?: number; avg_frame_rate?: string }>;
    format?: { duration?: string };
  };
  const s = json.streams?.[0] ?? {};
  const [num, den] = String(s.avg_frame_rate ?? '0/1').split('/').map(Number);
  return {
    durationSec: Number(json.format?.duration ?? 0),
    codec: s.codec_name ?? null,
    width: s.width ?? 0,
    height: s.height ?? 0,
    fps: den ? num / den : 0,
  };
}

/**
 * Normalize a segment to the delivery spec: 1920x1080, 30fps CFR, H.264
 * yuv420p, left chroma, BT.709 limited range, no audio. Letterboxes anything
 * with a different aspect ratio.
 */
export async function normalize(input: string, output: string): Promise<void> {
  await ffmpeg([
    '-i', input,
    '-vf',
      'fps=30,scale=1920:1080:force_original_aspect_ratio=decrease:' +
      'out_color_matrix=bt709:out_range=tv:out_h_chr_pos=0:out_v_chr_pos=128,' +
      'pad=1920:1080:(ow-iw)/2:(oh-ih)/2,setsar=1,format=yuv420p',
    '-c:v', 'libx264', '-preset', 'medium', '-crf', '20',
    '-pix_fmt', 'yuv420p',
    '-chroma_sample_location', 'left',
    '-color_range', 'tv', '-colorspace', 'bt709',
    '-color_primaries', 'bt709', '-color_trc', 'bt709',
    '-an',
    output,
  ]);
}

/** Build a video from a numbered list of still PNGs with explicit durations. */
export async function concatStills(
  listFile: string,
  output: string,
): Promise<void> {
  await ffmpeg(['-f', 'concat', '-safe', '0', '-i', listFile, '-c', 'copy', output]);
}

/** Concat already-normalized segments (identical codec params), stream copy. */
export async function concatSegments(listFile: string, output: string): Promise<void> {
  await ffmpeg(['-f', 'concat', '-safe', '0', '-i', listFile, '-c', 'copy', output]);
}

/**
 * Embed captions as a subtitle track — the SINGLE caption layer. The video
 * stream is copied bit-for-bit (the picture is never modified; burned-in
 * captions plus an auto-loaded SRT stack two caption layers and read badly).
 */
export async function embedSubtitles(video: string, srtPath: string, output: string): Promise<void> {
  await ffmpeg([
    '-i', video,
    '-i', srtPath,
    '-map', '0:v:0',
    '-map', '1:0',
    '-c:v', 'copy',
    '-c:s', 'mov_text',
    '-metadata:s:s:0', 'language=eng',
    '-disposition:s:0', 'default',
    '-movflags', '+faststart',
    output,
  ]);
}

/** Decode-hash of the video stream (proves the picture was never altered). */
export async function videoStreamMd5(file: string): Promise<string> {
  const { stdout } = await ffmpeg(['-v', 'error', '-i', file, '-map', '0:v:0', '-f', 'md5', '-']);
  return stdout.trim();
}

/** Extract the embedded subtitle track as SRT text. */
export async function extractEmbeddedSrt(file: string): Promise<string> {
  const { stdout } = await ffmpeg(['-v', 'error', '-i', file, '-map', '0:s:0', '-c:s', 'srt', '-f', 'srt', '-']);
  return stdout;
}

/** ffprobe info for the subtitle stream (codec + default disposition). */
export async function probeSubtitleStream(file: string): Promise<{ codec: string | null; default: number }> {
  const { stdout } = await ex('ffprobe', [
    '-v', 'error', '-select_streams', 's:0',
    '-show_entries', 'stream=codec_name:disposition=default',
    '-of', 'json', file,
  ], { windowsHide: true });
  const json = JSON.parse(stdout) as {
    streams?: Array<{ codec_name?: string; disposition?: { default?: number } }>;
  };
  const s = json.streams?.[0] ?? {};
  return { codec: s.codec_name ?? null, default: s.disposition?.default ?? 0 };
}
