import { expect } from 'chai';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { scanFrameParameters } from '../../../packages/render/src/ffmpeg';

const childProcess = require('node:child_process') as typeof import('node:child_process');
const frame = {
  width: '1920', height: '1080', pix_fmt: 'yuv420p', sample_aspect_ratio: '1:1',
  color_range: 'tv', color_space: 'bt709', color_transfer: 'bt709',
  color_primaries: 'bt709', chroma_location: 'left', alpha_mode: 'unknown',
};

async function scan(frames: Array<Record<string, string>>, exitCode = 0, stderr = '') {
  const originalSpawn = childProcess.spawn;
  childProcess.spawn = (() => {
    const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough() });
    process.nextTick(() => {
      for (const parameters of frames) {
        const line = Object.entries(parameters).map(([key, value]) => `${key}=${value}`).join('|');
        child.stdout.write(line.slice(0, 7));
        child.stdout.write(line.slice(7) + '\n');
      }
      child.stdout.end();
      child.stderr.end(stderr);
      child.emit('close', exitCode);
    });
    return child;
  }) as unknown as typeof childProcess.spawn;
  try {
    return await scanFrameParameters('fixture with spaces.mp4');
  } finally {
    childProcess.spawn = originalSpawn;
  }
}

describe('render per-frame parameter validation', () => {
  it('counts every frame while grouping identical profiles across streamed chunks', async () => {
    const result = await scan([frame, frame, frame]);
    expect(result).to.deep.equal({
      uniform: true, frameCount: 3,
      profiles: [{ parameters: frame, frameCount: 3, firstFrame: 0 }],
    });
  });

  for (const [field, changed] of Object.entries({
    width: '1280', height: '720', pix_fmt: 'yuv444p', sample_aspect_ratio: '2:1',
    color_range: 'pc', color_space: 'bt470bg', color_transfer: 'smpte170m',
    color_primaries: 'bt470bg', chroma_location: 'center', alpha_mode: 'straight',
  })) {
    it(`rejects a ${field} change even when the stream returns to its first profile`, async () => {
      const result = await scan([frame, { ...frame, [field]: changed }, frame]);
      expect(result.uniform).to.equal(false);
      expect(result.frameCount).to.equal(3);
      expect(result.profiles.map(profile => [profile.frameCount, profile.firstFrame])).to.deep.equal([[2, 0], [1, 1]]);
    });
  }

  it('does not validate a video with no decoded frames', async () => {
    expect(await scan([])).to.deep.equal({ uniform: false, frameCount: 0, profiles: [] });
  });

  it('treats omitted properties as unknown and detects later known values', async () => {
    const unspecified: Record<string, string> = { ...frame };
    delete unspecified.color_range;
    expect((await scan([unspecified, unspecified])).uniform).to.equal(true);
    expect((await scan([unspecified, frame])).uniform).to.equal(false);
  });

  it('fails when ffprobe cannot finish scanning the video', async () => {
    try {
      await scan([frame], 1, 'Invalid data found');
      expect.fail('ffprobe failure must reject validation');
    } catch (error) {
      expect(String(error)).to.include('ffprobe frame scan failed').and.include('Invalid data found');
    }
  });

  it('fails on decoder errors even if ffprobe exits successfully', async () => {
    try {
      await scan([frame], 0, 'Error decoding frame');
      expect.fail('decoder errors must reject validation');
    } catch (error) {
      expect(String(error)).to.include('ffprobe frame scan failed').and.include('Error decoding frame');
    }
  });
});