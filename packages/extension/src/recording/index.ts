/**
 * Recording module exports
 */

export { RecordingTimeline } from './recordingTimeline';
export { RecordingController } from './recordingController';
export { RecordingSerializer } from './recordingSerializer';
export { VoiceOverScriptGenerator } from './voiceOverScriptGenerator';
// Moved to @cristianormazabal/deckpilot-render (the vscode-free video engine); re-exported here
// so existing extension imports keep working.
export { CaptionsScaffoldGenerator, parseCues } from '@cristianormazabal/deckpilot-render';
export { RecorderOrchestrator, getRecorderConfig } from './recorderOrchestrator';
export { buildSegments } from './segmentBuilder';
export {
  createSessionStartedEvent,
  createSessionStoppedEvent,
  createSlideEnteredEvent,
  createSlideExitedEvent,
  createFragmentRevealedEvent,
  createActionTriggeredEvent,
  createActionCompletedEvent,
  createFileOpenedEvent,
  createEditorHighlightedEvent,
  createSceneRestoredEvent,
  createManualMarkerEvent,
  createTimingPausedEvent,
  createTimingResumedEvent,
  createRetakeMarkedEvent,
} from './recordingEventFactory';
