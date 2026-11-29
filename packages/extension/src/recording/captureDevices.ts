/**
 * Capture screen discovery — enumerate the screens the built-in recorder
 * (avfoundation on macOS) can capture, with probed resolutions so the user
 * can pick the right display even though the device names are generic
 * ("Capture screen 0/1/2").
 */

import * as cp from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

export interface CaptureScreen {
  /** avfoundation device index */
  index: number;
  /** Device name as reported by ffmpeg (often "Capture screen N") */
  name: string;
  /** Probed resolution, e.g. "1920x1080" — omitted when probing fails */
  resolution?: string;
}

/** Parse `ffmpeg -f avfoundation -list_devices true -i ""` output. Pure. */
export function parseCaptureDevices(output: string): Array<{ index: number; name: string }> {
  const devices: Array<{ index: number; name: string }> = [];
  const section = /AVFoundation video devices:[\s\S]*?(?:AVFoundation audio devices:|$)/.exec(output);
  const body = section ? section[0] : output;
  for (const line of body.split('\n')) {
    const match = /\[(\d+)\]\s+(.+?)\s*$/.exec(line);
    if (match) {
      devices.push({ index: parseInt(match[1], 10), name: match[2] });
    }
  }
  return devices;
}

async function probeResolution(index: number): Promise<string | undefined> {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'deckpilot-screen-'));
  const frame = path.join(dir, 'probe.png');
  try {
    await new Promise<void>((resolve, reject) => {
      cp.execFile(
        'ffmpeg',
        ['-hide_banner', '-loglevel', 'error', '-f', 'avfoundation', '-capture_cursor', '0', '-i', `${index}:none`, '-frames:v', '1', '-y', frame],
        { timeout: 15_000, windowsHide: true },
        (error) => (error ? reject(error) : resolve()),
      );
    });
    const probe = await new Promise<string>((resolve, reject) => {
      cp.execFile(
        'ffprobe',
        ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', frame],
        { timeout: 10_000, windowsHide: true },
        (error, stdout) => {
          if (error) {
            reject(error);
          } else {
            resolve(stdout.trim().replace(',', 'x'));
          }
        },
      );
    });
    return probe || undefined;
  } catch {
    return undefined;
  } finally {
    await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

/**
 * List the capturable screens (non-camera video devices), each annotated
 * with its resolution. Slow-ish (one probe frame per screen) — cache the
 * result for the picker's lifetime via `cachedScreens`.
 */
export async function listCaptureScreens(): Promise<CaptureScreen[]> {
  const output = await new Promise<string>((resolve) => {
    // ffmpeg exits non-zero (there is no input); the device list is on stderr.
    cp.execFile(
      'ffmpeg',
      ['-f', 'avfoundation', '-list_devices', 'true', '-i', ''],
      { timeout: 10_000, windowsHide: true },
      (_error, _stdout, stderr) => resolve(stderr ?? ''),
    );
  });
  const devices = parseCaptureDevices(output);
  // Cameras are video devices too — they cannot be screen-captured by the
  // recorder; filter obvious camera names but keep unknowns visible.
  const screens = devices.filter((device) => !/camera|cam\b|iphone|ipad/i.test(device.name));
  return Promise.all(
    screens.map(async (screen) => ({
      ...screen,
      resolution: await probeResolution(screen.index),
    })),
  );
}
