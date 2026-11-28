/**
 * Recording preflight checklist tests — the single gate in front of every
 * recording entry point (Record Walkthrough, Render Narrated Video, manual).
 *
 * Pure builder only: environment probing lives in gatherRecordingChecklist.
 */

import { expect } from 'chai';
import {
  buildRecordingChecklist,
  hasBlockingGap,
  formatChecklist,
  RecordingChecklistInput,
} from '../../../packages/extension/src/recording/recordingPreflight';

const baseInput = (overrides: Partial<RecordingChecklistInput> = {}): RecordingChecklistInput => ({
  platform: 'darwin',
  captureCommand: 'ffmpeg -f avfoundation -i "{{screenDevice}}" "{{outputPath}}"',
  ffmpegAvailable: true,
  cueCount: 3,
  narrationProjectExists: true,
  srtDubberAvailable: true,
  ...overrides,
});

describe('recording preflight checklist', () => {
  it('reports ready when everything is in place', () => {
    const items = buildRecordingChecklist(baseInput());
    expect(hasBlockingGap(items)).to.equal(false);
    expect(items.every((i) => i.ok)).to.equal(true);
  });

  it('blocks when no capture command is configured (Linux without config)', () => {
    const items = buildRecordingChecklist(baseInput({ platform: 'linux', captureCommand: '' }));
    expect(hasBlockingGap(items)).to.equal(true);
    const capture = items.find((i) => i.id === 'capture')!;
    expect(capture.ok).to.equal(false);
    expect(capture.required).to.equal(true);
  });

  it('blocks when the capture command needs ffmpeg but it is missing', () => {
    const items = buildRecordingChecklist(baseInput({ ffmpegAvailable: false }));
    expect(hasBlockingGap(items)).to.equal(true);
    const ffmpeg = items.find((i) => i.id === 'ffmpeg')!;
    expect(ffmpeg.ok).to.equal(false);
    expect(ffmpeg.required).to.equal(true);
  });

  it('does not require ffmpeg for custom capture commands without it', () => {
    const items = buildRecordingChecklist(
      baseInput({ captureCommand: 'obs --startrecording', ffmpegAvailable: undefined }),
    );
    expect(hasBlockingGap(items)).to.equal(false);
    const ffmpeg = items.find((i) => i.id === 'ffmpeg')!;
    expect(ffmpeg.required).to.equal(false);
  });

  it('missing narration is advisory only (Record Walkthrough runs without it)', () => {
    const items = buildRecordingChecklist(
      baseInput({ cueCount: 0, narrationProjectExists: false, srtDubberAvailable: false }),
    );
    expect(hasBlockingGap(items)).to.equal(false);
    const narration = items.find((i) => i.id === 'narration')!;
    expect(narration.ok).to.equal(false);
    expect(narration.required).to.equal(false);
  });

  it('formats the checklist with ✅/❌/⚠️ marks', () => {
    const ready = formatChecklist(buildRecordingChecklist(baseInput()));
    expect(ready.split('\n')).to.have.length(5);
    expect(ready).to.not.contain('❌');

    const blocked = formatChecklist(
      buildRecordingChecklist(baseInput({ captureCommand: '', cueCount: 0, narrationProjectExists: false })),
    );
    expect(blocked).to.contain('❌ Screen capture command');
    expect(blocked).to.contain('⚠️ Narration cues');
    expect(blocked).to.contain('⚠️ Narration takes');
  });
});
