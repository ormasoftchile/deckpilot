/**
 * Workflow-state recovery — the "already running" mutex must never be a
 * dead end. After an interrupted run (crash, export failure, closed window),
 * resetWorkflowState force-clears the recording/auto-pilot flags so a new
 * recording can start.
 */

import { expect } from 'chai';
import { Conductor } from '../../../packages/extension/src/conductor/conductor';

describe('Conductor workflow state recovery', () => {
  function makeConductor(): { conductor: any; forceStopped: () => number } {
    let stops = 0;
    let recording = true;
    const conductor = Object.create(Conductor.prototype) as any;
    Object.assign(conductor, {
      outputChannel: { appendLine: () => {} },
      pendingVideoNarrationCues: new Map(),
      pendingAdvance: undefined,
      statusListeners: [],
      autoPilotRunning: true,
      currentSlideIndex: 3,
      recordingState: {
        isRecording: () => recording,
        stopRecording: () => { stops++; recording = false; },
      },
      stopRecording: async () => { throw new Error('composition exploded'); },
    });
    return { conductor, forceStopped: () => stops };
  }

  it('clears a stuck auto-pilot flag and force-stops recording when the export fails', async () => {
    const { conductor, forceStopped } = makeConductor();
    await conductor.resetWorkflowState();
    expect(conductor.autoPilotRunning).to.equal(false);
    expect(forceStopped()).to.equal(1);
  });

  it('is safe to call repeatedly', async () => {
    const { conductor, forceStopped } = makeConductor();
    await conductor.resetWorkflowState();
    await conductor.resetWorkflowState();
    expect(forceStopped()).to.equal(1); // second call sees recording stopped
    expect(conductor.autoPilotRunning).to.equal(false);
  });
});
