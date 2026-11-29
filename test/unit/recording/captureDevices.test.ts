/**
 * Capture screen discovery — avfoundation device enumeration parsing.
 * Device names are generic ("Capture screen 0/1/2"), so the picker shows
 * probed resolutions to identify the right display.
 */

import { expect } from 'chai';
import { parseCaptureDevices } from '../../../packages/extension/src/recording/captureDevices';

const LIST = [
  '[AVFoundation indev @ 0x1] AVFoundation video devices:',
  '[AVFoundation indev @ 0x1] [0] Elgato Virtual Camera',
  '[AVFoundation indev @ 0x1] [1] Capture screen 0',
  '[AVFoundation indev @ 0x1] [2] Capture screen 1',
  '[AVFoundation indev @ 0x1] [3] Capture screen 2',
  '[AVFoundation indev @ 0x1] AVFoundation audio devices:',
  '[AVFoundation indev @ 0x1] [0] ZoomAudioDevice',
].join('\n');

describe('parseCaptureDevices', () => {
  it('lists video devices and stops at the audio section', () => {
    expect(parseCaptureDevices(LIST)).to.deep.equal([
      { index: 0, name: 'Elgato Virtual Camera' },
      { index: 1, name: 'Capture screen 0' },
      { index: 2, name: 'Capture screen 1' },
      { index: 3, name: 'Capture screen 2' },
    ]);
  });

  it('returns empty for empty output', () => {
    expect(parseCaptureDevices('')).to.deep.equal([]);
  });
});
