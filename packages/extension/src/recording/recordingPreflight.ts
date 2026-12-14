/**
 * Recording preflight — ONE checklist for every recording entry point.
 *
 * Replaces the old drip-feed of one-modal-at-a-time failures: every recording
 * command (Record Walkthrough, Render Narrated Video, manual session) gathers
 * the same checklist up front and fails BEFORE the show runs, with the full
 * list of gaps and a one-click fix. `deckPilot.checkRecordingSetup` displays
 * the checklist on demand.
 *
 * `buildRecordingChecklist()` / `formatChecklist()` are pure and unit-tested;
 * `gatherRecordingChecklist()` probes the environment (ffmpeg, srt-dubber,
 * narration project on disk).
 */

import * as cp from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { parseDeck } from '@cristianormazabal/deckpilot-core/parser/deckParser';
import { parseCues } from '@cristianormazabal/deckpilot-render';
import { getRecorderConfig, getBuiltInCaptureCommand } from './recorderOrchestrator';
import { loadDeckNarrationSetup, type DeckNarrationSetup } from '../dubbing/narrationProject';
import { resolveDubbingExecutable } from '../dubbing/dubbingDiscovery';

/** Narration facts derived from a single parse pass (reusable across the
 *  preflight checklist and the narration loading, so the deck is parsed once). */
export interface NarrationFacts {
  /** Parsed narration setup (undefined when the deck has no cues) */
  setup?: DeckNarrationSetup;
  cueCount: number;
  narrationProjectExists: boolean;
}

/**
 * Parse the deck ONCE and gather every narration fact the recording pipeline
 * needs. Never throws — cue-less or unparseable decks yield zeroed facts.
 */
export async function loadNarrationFacts(
  deckPath: string,
  content: string,
  recorderOutputDir = '',
): Promise<NarrationFacts> {
  try {
    const setup = await loadDeckNarrationSetup(deckPath, content, recorderOutputDir);
    return {
      setup,
      cueCount: setup.cues.length,
      narrationProjectExists: fs.existsSync(
        path.join(setup.narrationDirectory, 'narration-project.json'),
      ),
    };
  } catch {
    return { cueCount: 0, narrationProjectExists: false };
  }
}

export type ChecklistItemId = 'capture' | 'ffmpeg' | 'cues' | 'narration' | 'srt-dubber';

export interface RecordingChecklistItem {
  id: ChecklistItemId;
  label: string;
  ok: boolean;
  /** Required items block recording when missing; optional ones are advisory. */
  required: boolean;
  detail: string;
}

export interface RecordingChecklistInput {
  platform: NodeJS.Platform;
  /** Resolved capture start command (platform built-in default applied) */
  captureCommand: string;
  /** Configured capture screen (macOS built-in capture, e.g. "2:none") */
  captureScreen?: string;
  /** Whether `ffmpeg` was found on PATH (undefined when not applicable) */
  ffmpegAvailable: boolean | undefined;
  /** Number of narration cues authored in the deck */
  cueCount: number;
  /** Whether a narration project with recorded takes exists */
  narrationProjectExists: boolean;
  /** Whether srt-dubber resolves (undefined when not applicable) */
  srtDubberAvailable: boolean | undefined;
}

/**
 * Build the recording checklist from gathered facts. Pure.
 */
export function buildRecordingChecklist(input: RecordingChecklistInput): RecordingChecklistItem[] {
  const hasCapture = input.captureCommand.trim().length > 0;
  const usesFfmpeg = /\bffmpeg\b/.test(input.captureCommand);

  const items: RecordingChecklistItem[] = [
    {
      id: 'capture',
      label: 'Screen capture command',
      ok: hasCapture,
      required: true,
      detail: hasCapture
        ? `${input.captureCommand === getBuiltInCaptureCommand(input.platform) ? 'built-in capture' : 'custom command'} configured${input.captureScreen ? ` · screen ${input.captureScreen}` : ''}`
        : `no capture command configured (deckPilot.recording.startCommand)`,
    },
    {
      id: 'ffmpeg',
      label: 'ffmpeg',
      ok: usesFfmpeg ? input.ffmpegAvailable === true : true,
      required: usesFfmpeg,
      detail: !usesFfmpeg
        ? 'not required by the configured capture command'
        : input.ffmpegAvailable === true
          ? 'found on PATH'
          : input.ffmpegAvailable === undefined
            ? 'not checked'
            : 'not found on PATH — required by the built-in capture command',
    },
    {
      id: 'cues',
      label: 'Narration cues',
      ok: input.cueCount > 0,
      required: false,
      detail: input.cueCount > 0
        ? `${input.cueCount} cue(s) authored`
        : 'no cues authored (fine for Record Walkthrough; required for Render Narrated Video)',
    },
    {
      id: 'narration',
      label: 'Narration takes',
      ok: input.narrationProjectExists,
      required: false,
      detail: input.narrationProjectExists
        ? 'narration project with recorded takes found'
        : 'none processed yet (Render Narrated Video needs them; Record Walkthrough does not)',
    },
    {
      id: 'srt-dubber',
      label: 'srt-dubber',
      ok: input.srtDubberAvailable === undefined ? true : input.srtDubberAvailable,
      required: false,
      detail: input.srtDubberAvailable === false
        ? 'not found — only needed to record narration'
        : input.srtDubberAvailable === undefined
          ? 'not checked'
          : 'found',
    },
  ];

  return items;
}

/** True when a required checklist item is missing — recording must not start. */
export function hasBlockingGap(items: readonly RecordingChecklistItem[]): boolean {
  return items.some((item) => item.required && !item.ok);
}

/** Render the checklist as ✅/❌/⚠️ lines for a modal `detail` string. */
export function formatChecklist(items: readonly RecordingChecklistItem[]): string {
  return items
    .map((item) => {
      const mark = item.ok ? '✅' : item.required ? '❌' : '⚠️';
      return `${mark} ${item.label} — ${item.detail}`;
    })
    .join('\n');
}

async function checkFfmpeg(): Promise<boolean> {
  return new Promise((resolve) => {
    cp.execFile('ffmpeg', ['-version'], { timeout: 4000, windowsHide: true }, (error) => {
      resolve(!error);
    });
  });
}

/**
 * Probe the environment and gather the full checklist. Never throws.
 *
 * @param deckPath  Deck file to inspect for cues / narration project
 *                  (optional — capture checks run regardless).
 * @param facts     Precomputed narration facts (single-parse reuse); when
 *                  given, the deck is not parsed again.
 */
export async function gatherRecordingChecklist(
  deckPath?: string,
  content?: string,
  facts?: NarrationFacts,
): Promise<RecordingChecklistItem[]> {
  const config = getRecorderConfig();
  const usesFfmpeg = /\bffmpeg\b/.test(config.startCommand);
  const ffmpegAvailable = usesFfmpeg ? await checkFfmpeg() : undefined;

  let cueCount = facts?.cueCount ?? 0;
  let narrationProjectExists = facts?.narrationProjectExists ?? false;
  if (!facts && deckPath && content !== undefined) {
    try {
      const parsed = await parseDeck(content, deckPath);
      if (parsed.deck) {
        cueCount = parseCues(parsed.deck.slides).length;
      }
    } catch {
      // Unparseable deck — leave cues at 0; the deck commands report parse errors.
    }
    if (cueCount > 0) {
      try {
        const setup = await loadDeckNarrationSetup(deckPath, content, config.outputDir);
        narrationProjectExists = fs.existsSync(
          path.join(setup.narrationDirectory, 'narration-project.json'),
        );
      } catch {
        // loadDeckNarrationSetup throws when cues are absent or the deck is stale.
      }
    }
  }

  let srtDubberAvailable: boolean | undefined;
  try {
    const configured = vscode.workspace.getConfiguration('deckPilot.dubbing').get<string>('executable') ?? '';
    srtDubberAvailable = resolveDubbingExecutable(configured, path.dirname(deckPath ?? process.cwd())) !== undefined;
  } catch {
    srtDubberAvailable = undefined;
  }

  return buildRecordingChecklist({
    platform: process.platform,
    captureCommand: config.startCommand,
    captureScreen: config.screenDevice,
    ffmpegAvailable,
    cueCount,
    narrationProjectExists,
    srtDubberAvailable,
  });
}

/**
 * Blocking failure modal: the full checklist plus a one-click fix.
 * Returns true when recording may proceed.
 */
export async function enforceRecordingPreflight(
  deckPath?: string,
  content?: string,
  facts?: NarrationFacts,
): Promise<boolean> {
  const items = await gatherRecordingChecklist(deckPath, content, facts);
  if (!hasBlockingGap(items)) {
    return true;
  }
  const choice = await vscode.window.showErrorMessage(
    'Recording prerequisites are missing — nothing was recorded.',
    { modal: true, detail: formatChecklist(items) },
    'Open Recording Settings',
    'Check Recording Setup',
  );
  if (choice === 'Open Recording Settings') {
    await vscode.commands.executeCommand(
      'workbench.action.openSettings',
      'deckPilot.recording',
    );
  } else if (choice === 'Check Recording Setup') {
    await vscode.commands.executeCommand('deckPilot.checkRecordingSetup');
  }
  return false;
}
