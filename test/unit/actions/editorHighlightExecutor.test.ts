/**
 * Unit tests for EditorHighlightExecutor.
 *
 * vscode.window.showTextDocument is captured by swapping the mock's method
 * (same mutation pattern as getOrCreateBrowserPanel in browserOpenExecutor tests).
 *
 * Covers the placement contract that keeps a live presentation usable:
 * a highlight lands beside the deck, never moves an already-open tab, and
 * leaves keyboard focus with the presenter.
 */

import { expect } from 'chai';
import * as path from 'path';
import {
  EditorHighlightExecutor,
  clearAllDecorations,
} from '../../../packages/extension/src/actions/editorHighlightExecutor';
import { Action } from '../../../packages/core/src/models/action';
import { ExecutionContext } from '../../../packages/extension/src/actions/types';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const vscodeMock = require('vscode') as {
  window: {
    showTextDocument: (document: unknown, options?: Record<string, unknown>) => Promise<unknown>;
    visibleTextEditors: Array<{ document: { uri: { toString: () => string } }; viewColumn?: number }>;
    createTextEditorDecorationType: (options: unknown) => unknown;
  };
  ViewColumn: Record<string, number>;
  Uri: { file: (p: string) => { toString: () => string } };
};

// ── Helpers ────────────────────────────────────────────────────────────────────

function createAction(params: Record<string, unknown>): Action {
  return {
    id: 'action-test',
    type: 'editor.highlight',
    params,
    status: 'pending',
    slideIndex: 0,
  };
}

function createContext(overrides: Partial<ExecutionContext> = {}): ExecutionContext {
  return {
    workspaceRoot: '/test',
    basePath: '/test',
    deckFilePath: '/test/demo.deck.md',
    currentSlideIndex: 0,
    isWorkspaceTrusted: true,
    cancellationToken: { isCancellationRequested: false },
    outputChannel: { appendLine: (_msg: string) => undefined },
    ...overrides,
  } as ExecutionContext;
}

interface ShowCall {
  options: Record<string, unknown>;
}

// ── Test Suite ─────────────────────────────────────────────────────────────────

describe('EditorHighlightExecutor', () => {
  let executor: EditorHighlightExecutor;
  let savedShow: unknown;
  let savedVisible: unknown;
  let calls: ShowCall[];

  /** Path the executor resolves for a relative `path` param. */
  const resolvedPath = path.join('/test', 'src/app.ts');

  beforeEach(() => {
    executor = new EditorHighlightExecutor();
    savedShow = vscodeMock.window.showTextDocument;
    savedVisible = vscodeMock.window.visibleTextEditors;
    calls = [];

    vscodeMock.window.visibleTextEditors = [];
    vscodeMock.window.showTextDocument = async (document: unknown, options: Record<string, unknown> = {}) => {
      calls.push({ options });
      return {
        document,
        viewColumn: options.viewColumn,
        selection: undefined,
        revealRange: () => {},
        setDecorations: () => {},
      };
    };
  });

  afterEach(() => {
    vscodeMock.window.showTextDocument = savedShow as typeof vscodeMock.window.showTextDocument;
    vscodeMock.window.visibleTextEditors = savedVisible as typeof vscodeMock.window.visibleTextEditors;
    clearAllDecorations();
  });

  // ── Placement ─────────────────────────────────────────────────────────────────

  describe('placement', () => {
    it('opens beside the presentation by default', async () => {
      const result = await executor.execute(
        createAction({ path: 'src/app.ts', lines: '10-20' }),
        createContext()
      );

      expect(result.success).to.equal(true);
      expect(calls).to.have.lengthOf(1);
      expect(calls[0].options.viewColumn).to.equal(vscodeMock.ViewColumn.Beside);
    });

    it('honours an explicit viewColumn', async () => {
      await executor.execute(
        createAction({ path: 'src/app.ts', lines: '10-20', viewColumn: 2 }),
        createContext()
      );

      expect(calls[0].options.viewColumn).to.equal(2);
    });

    it('maps viewColumn -1 to Beside and -2 to Active', async () => {
      await executor.execute(
        createAction({ path: 'src/app.ts', lines: '1', viewColumn: -1 }),
        createContext()
      );
      await executor.execute(
        createAction({ path: 'src/app.ts', lines: '1', viewColumn: -2 }),
        createContext()
      );

      expect(calls[0].options.viewColumn).to.equal(vscodeMock.ViewColumn.Beside);
      expect(calls[1].options.viewColumn).to.equal(vscodeMock.ViewColumn.Active);
    });

    it('never moves a file that is already visible', async () => {
      vscodeMock.window.visibleTextEditors = [
        {
          document: { uri: vscodeMock.Uri.file(resolvedPath) },
          viewColumn: 3,
        },
      ];

      await executor.execute(
        createAction({ path: 'src/app.ts', lines: '10-20' }),
        createContext()
      );

      expect(calls).to.have.lengthOf(1);
      // Revealed in the column it already occupies, not moved.
      expect(calls[0].options.viewColumn).to.equal(3);
    });

    it('moves it when the action names a specific column', async () => {
      vscodeMock.window.visibleTextEditors = [
        {
          document: { uri: vscodeMock.Uri.file(resolvedPath) },
          viewColumn: 3,
        },
      ];

      await executor.execute(
        createAction({ path: 'src/app.ts', lines: '10-20', viewColumn: 1 }),
        createContext()
      );

      expect(calls[0].options.viewColumn).to.equal(1);
    });
  });

  // ── Focus ─────────────────────────────────────────────────────────────────────

  describe('focus', () => {
    it('leaves keyboard focus with the presentation by default', async () => {
      await executor.execute(
        createAction({ path: 'src/app.ts', lines: '10-20' }),
        createContext()
      );

      expect(calls[0].options.preserveFocus).to.equal(true);
    });

    it('hands focus to the editor when asked', async () => {
      await executor.execute(
        createAction({ path: 'src/app.ts', lines: '10-20', preserveFocus: false }),
        createContext()
      );

      expect(calls[0].options.preserveFocus).to.equal(false);
    });
  });

  // ── Auto-Pilot ────────────────────────────────────────────────────────────────

  describe('auto-pilot', () => {
    it('keeps the demo contract when the deck is quiet: beside the deck, focus untouched', async () => {
      await executor.execute(
        createAction({ path: 'src/app.ts', lines: '10-20' }),
        createContext({ autoPilotMode: true })
      );

      expect(calls).to.have.lengthOf(1);
      expect(calls[0].options.viewColumn).to.equal(vscodeMock.ViewColumn.Beside);
      expect(calls[0].options.preserveFocus).to.equal(true);
    });

    it('honours an explicit layout even while auto-recording', async () => {
      await executor.execute(
        createAction({ path: 'src/app.ts', lines: '10-20', viewColumn: 1, preserveFocus: false }),
        createContext({ autoPilotMode: true })
      );

      expect(calls[0].options.viewColumn).to.equal(1);
      expect(calls[0].options.preserveFocus).to.equal(false);
    });

    it('replaces the slide view in a takeover demo and hands over the keyboard', async () => {
      await executor.execute(
        createAction({ path: 'src/app.ts', lines: '10-20' }),
        createContext({ takeoverDemo: true })
      );

      expect(calls[0].options.viewColumn).to.equal(vscodeMock.ViewColumn.Active);
      expect(calls[0].options.preserveFocus).to.equal(false);
    });

    it('keeps an explicit viewColumn even in a takeover demo', async () => {
      await executor.execute(
        createAction({ path: 'src/app.ts', lines: '10-20', viewColumn: 2 }),
        createContext({ takeoverDemo: true })
      );

      expect(calls[0].options.viewColumn).to.equal(2);
    });
  });

  // ── Validation ────────────────────────────────────────────────────────────────

  describe('validation', () => {
    it('rejects a non-numeric viewColumn', async () => {
      const result = await executor.execute(
        createAction({ path: 'src/app.ts', lines: '10-20', viewColumn: 'two' }),
        createContext()
      );

      expect(result.success).to.equal(false);
      expect(result.error).to.contain('viewColumn');
    });

    it('rejects a non-boolean preserveFocus', async () => {
      const result = await executor.execute(
        createAction({ path: 'src/app.ts', lines: '10-20', preserveFocus: 'yes' }),
        createContext()
      );

      expect(result.success).to.equal(false);
      expect(result.error).to.contain('preserveFocus');
    });

    it('still rejects a malformed lines range', async () => {
      const result = await executor.execute(
        createAction({ path: 'src/app.ts', lines: 'ten-twenty' }),
        createContext()
      );

      expect(result.success).to.equal(false);
      expect(result.error).to.contain('lines');
    });
  });
});
