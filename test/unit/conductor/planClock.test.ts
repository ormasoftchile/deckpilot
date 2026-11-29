/**
 * Plan-clock execution — drift from slow steps (advance round-trips, demo
 * cleanups, render lateness) must be absorbed by later waits, or every clip
 * after a slow step lands late and the gaps between narration grow.
 */

import { expect } from 'chai';
import { Conductor } from '../../../packages/extension/src/conductor/conductor';

describe('Conductor plan clock', () => {
  function makeConductor(): { conductor: any; waits: () => number[] } {
    const waits: number[] = [];
    const conductor = Object.create(Conductor.prototype) as any;
    Object.assign(conductor, {
      outputChannel: { appendLine: () => {} },
      recordingState: {
        getElapsedMs: () => 0,
        isRecording: () => false,
        recordEventAt: () => {},
      },
      delay: async (ms: number) => { waits.push(ms); },
    });
    return { conductor, waits: () => waits };
  }

  it('waits the full planned duration when the plan is on schedule', async () => {
    const { conductor, waits } = makeConductor();
    conductor.autoPilotPlanOriginMs = Date.now();
    await conductor.executeAutoPilotStep({ type: 'wait', durationMs: 1000, timelineStartMs: 0, slideIndex: 0, label: 'w' });
    expect(waits()[0]).to.be.at.most(1000);
    expect(waits()[0]).to.be.at.least(900);
  });

  it('absorbs drift from earlier steps', async () => {
    const { conductor, waits } = makeConductor();
    // The plan is already 600ms late at this step's start.
    conductor.autoPilotPlanOriginMs = Date.now() - 600;
    await conductor.executeAutoPilotStep({ type: 'wait', durationMs: 1000, timelineStartMs: 0, slideIndex: 0, label: 'w' });
    expect(waits()[0]).to.be.at.most(450);
    expect(waits()[0]).to.be.at.least(300);
  });

  it('never waits negative even when badly behind', async () => {
    const { conductor, waits } = makeConductor();
    conductor.autoPilotPlanOriginMs = Date.now() - 5000;
    await conductor.executeAutoPilotStep({ type: 'wait', durationMs: 1000, timelineStartMs: 0, slideIndex: 0, label: 'w' });
    expect(waits()[0]).to.equal(0);
  });

  it('waits the planned duration without a plan origin (legacy paths)', async () => {
    const { conductor, waits } = makeConductor();
    await conductor.executeAutoPilotStep({ type: 'wait', durationMs: 800, timelineStartMs: 0, slideIndex: 0, label: 'w' });
    expect(waits()[0]).to.equal(800);
  });

  it('holds narration markers until the previous clip finishes (no overlap possible)', async () => {
    const { conductor, waits } = makeConductor();
    conductor.narrationTimings = [];
    conductor.narrationClipEndWallMs = Date.now() + 300;
    await conductor.executeAutoPilotStep({
      type: 'wait',
      durationMs: 0,
      timelineStartMs: 0,
      slideIndex: 0,
      label: 'Cue 2',
      narrationCues: [{ cueIndex: 2, offsetMs: 0, durationMs: 1000 }],
    });
    // A wait covering the remaining previous clip…
    expect(waits().some(ms => ms > 150 && ms <= 320)).to.equal(true);
    // …and the clip's own end is now tracked for the NEXT marker.
    expect(conductor.narrationClipEndWallMs).to.be.at.least(Date.now() + 800);
  });

  it('records markers with no prior clip without holding', async () => {
    const { conductor } = makeConductor();
    conductor.narrationTimings = [{ cueIndex: 1, text: 'x', durationMs: 500 }];
    await conductor.executeAutoPilotStep({
      type: 'wait',
      durationMs: 0,
      timelineStartMs: 0,
      slideIndex: 0,
      label: 'Cue 1',
      narrationCues: [{ cueIndex: 1, offsetMs: 0, durationMs: 1000 }],
    });
    // measured timing wins over the plan estimate for the clip end
    expect(conductor.narrationClipEndWallMs).to.be.at.most(Date.now() + 520);
  });
});
