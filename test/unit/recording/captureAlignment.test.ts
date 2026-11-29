/**
 * Capture-clock alignment — event/cue times are timeline-relative but the
 * video is capture-relative. The recorder spawns BEFORE the timeline clock
 * starts, so events must move LATER by that lead; failing to do so made the
 * narration audio play seconds before the content it narrates.
 */

import { expect } from 'chai';
import { alignRecordingSessionToCapture } from '../../../packages/extension/src/recording/videoCompositionPlan';
import type { RecordingSession } from '../../../packages/core/src/models/recording';

function makeSession(): RecordingSession {
  return {
    sessionId: 's',
    deckPath: '/d.deck.md',
    deckTitle: 'D',
    recordingStartTime: 100_000,
    recordingEndTime: 106_000,
    durationMs: 6000,
    events: [
      { id: 'e0', type: 'session.started', timestamp: 100_000, relativeTimeMs: 0, slideIndex: 0 },
      { id: 'e1', type: 'narration.cue.started', timestamp: 101_000, relativeTimeMs: 1000, slideIndex: 0 },
      { id: 'e2', type: 'slide.entered', timestamp: 105_000, relativeTimeMs: 5000, slideIndex: 1 },
      { id: 'e3', type: 'session.stopped', timestamp: 106_000, relativeTimeMs: 6000, slideIndex: 1 },
    ],
    segments: [{ startTimeMs: 1000, endTimeMs: 5000 }],
    ignoredIntervals: [],
    manualMarkers: [],
  } as unknown as RecordingSession;
}

describe('alignRecordingSessionToCapture', () => {
  it('moves events LATER by the measured capture lead (audio stops leading content)', () => {
    const session = makeSession();
    const lead = alignRecordingSessionToCapture(session, 7500, 1500);
    expect(lead).to.equal(-1500); // offset convention: negative = capture leads
    expect(session.events.map(e => e.relativeTimeMs)).to.deep.equal([1500, 2500, 6500, 7500]);
    expect(session.segments[0].startTimeMs).to.equal(2500);
    expect(session.durationMs).to.equal(7500);
    expect(session.recordingStartTime).to.equal(98_500);
  });

  it('falls back to duration-based lead when none was measured (clamp regression)', () => {
    const session = makeSession();
    // capture 7500 vs timeline 6000 → capture started ~1500ms earlier
    alignRecordingSessionToCapture(session, 7500);
    expect(session.events.map(e => e.relativeTimeMs)).to.deep.equal([1500, 2500, 6500, 7500]);
  });

  it('still trims events when the recorder stopped before the timeline ended', () => {
    const session = makeSession();
    // timeline 6000 but capture only 4000 → offset +2000, events shift earlier
    const offset = alignRecordingSessionToCapture(session, 4000);
    expect(offset).to.equal(2000);
    // events before the offset are dropped (except session.started)
    expect(session.events.map(e => e.id)).to.deep.equal(['e0', 'e2', 'e3']);
    expect(session.events.map(e => e.relativeTimeMs)).to.deep.equal([0, 3000, 4000]);
    expect(session.recordingStartTime).to.equal(102_000);
  });
});
