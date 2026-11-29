/**
 * Take audio extents — edge-silence detection for narration takes.
 * Scheduling and staging use the AUDIBLE span, so takes' breathing room
 * never widens inter-clip gaps or drifts the word-tie.
 */

import { expect } from 'chai';
import { parseSilenceEdges } from '../../../packages/extension/src/dubbing/audible';

const DETECT = [
  '[Parsed_silencedetect_0 @ 0x1] silence_start: 0',
  '[Parsed_silencedetect_0 @ 0x1] silence_end: 0.42 | silence_duration: 0.42',
  '[Parsed_silencedetect_0 @ 0x1] silence_start: 3.85',
  '[Parsed_silensedetect_0 @ 0x1] silence_end: 4.19 | silence_duration: 0.34',
].join('\n');

describe('parseSilenceEdges', () => {
  it('detects leading and trailing silence', () => {
    const { leadMs, tailMs } = parseSilenceEdges(DETECT, 4191);
    expect(leadMs).to.equal(420);
    expect(tailMs).to.equal(341);
  });

  it('returns zero edges when the take is clean', () => {
    expect(parseSilenceEdges('', 4000)).to.deep.equal({ leadMs: 0, tailMs: 0 });
  });

  it('ignores interior silence', () => {
    const interior = [
      '[x] silence_start: 1.2',
      '[x] silence_end: 1.5 | silence_duration: 0.3',
    ].join('\n');
    expect(parseSilenceEdges(interior, 4000)).to.deep.equal({ leadMs: 0, tailMs: 0 });
  });
});
