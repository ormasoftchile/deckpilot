/**
 * Unit tests for FileOpenExecutor.
 *
 * vscode.window.showTextDocument is captured by swapping the mock's method
 * (same mutation pattern as editorHighlightExecutor.test.ts).
 *
 * Locks down the placement contract that keeps a live presentation usable:
 * a file opens BESIDE the deck — never in the deck's own group, where it would
 * cover the slides — and keyboard focus stays with the presenter.
 */

import { expect } from 'chai';
import * as path from 'path';
import { FileOpenExecutor } from '../../../packages/extension/src/actions/fileOpenExecutor';
import { Action } from '../../../packages/core/src/models/action';
import { ExecutionContext } from '../../../packages/extension/src/actions/types';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const vscodeMock = require('vscode') as {
  window: {
    showTextDocument: (document: unknown, options?: Record<string, unknown>) => Promise<unknown>;
    visibleTextEditors: Array<{ document: { uri: { toString: () => string } }; viewColumn?: number }>;
  };
  workspace: {
    openTextDocument: (uri: unknown) => Promise<{ uri: unknown; lineCount: number; getText: () => string }>;
    fs: { stat: (uri: unknown) => Promise<unknown> };
  };
  ViewColumn: Record<string, number>;
  Uri: { file: (p: string) => { toString: () => string } };
};

// ── Helpers ────────────────────────────────────────────────────────────────────

function createAction(params: Record<string, unknown>): Action {
  return {
    id: 'action-test',
    type: 'file.open',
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

describe('FileOpenExecutor', () => {
  let executor: FileOpenExecutor;
  let savedShow: unknown;
  let savedVisible: unknown;
  let savedStat: unknown;
  let calls: ShowCall[];

  const resolvedPath = path.join('/test', 'src/app.ts');

  beforeEach(() => {
    executor = new FileOpenExecutor();
    savedShow = vscodeMock.window.showTextDocument;
    savedVisible = vscodeMock.window.visibleTextEditors;
    savedStat = vscodeMock.workspace.fs.stat;
    calls = [];

    vscodeMock.window.visibleTextEditors = [];
    vscodeMock.workspace.fs.stat = async () => ({ type: 1, size: 0 });
    vscodeMock.window.showTextDocument = async (document: unknown, options: Record<string, unknown> = {}) => {
      calls.push({ options });
      return {
        document,
        viewColumn: options.viewColumn,
        selection: undefined,
        revealRange: () => {},
      };
    };
  });

  afterEach(() => {
    vscodeMock.window.showTextDocument = savedShow as typeof vscodeMock.window.showTextDocument;
    vscodeMock.window.visibleTextEditors = savedVisible as typeof vscodeMock.window.visibleTextEditors;
    vscodeMock.workspace.fs.stat = savedStat as typeof vscodeMock.workspace.fs.stat;
  });

  // ── Placement ─────────────────────────────────────────────────────────────────

  describe('placement', () => {
    it('opens beside the presentation by default', async () => {
      const result = await executor.execute(createAction({ path: 'src/app.ts' }), createContext());

      expect(result.success).to.equal(true);
      expect(calls).to.have.lengthOf(1);
      expect(calls[0].options.viewColumn).to.equal(vscodeMock.ViewColumn.Beside);
    });

    it('honours an explicit viewColumn', async () => {
      await executor.execute(createAction({ path: 'src/app.ts', viewColumn: 2 }), createContext());
      await executor.execute(createAction({ path: 'src/app.ts', viewColumn: -1 }), createContext());
      await executor.execute(createAction({ path: 'src/app.ts', viewColumn: -2 }), createContext());

      expect(calls[0].options.viewColumn).to.equal(2);
      expect(calls[1].options.viewColumn).to.equal(vscodeMock.ViewColumn.Beside);
      expect(calls[2].options.viewColumn).to.equal(vscodeMock.ViewColumn.Active);
    });

    it('reveals an already-visible file where it is instead of moving it', async () => {
      vscodeMock.window.visibleTextEditors = [
        { document: { uri: vscodeMock.Uri.file(resolvedPath) }, viewColumn: 3 },
      ];

      await executor.execute(createAction({ path: 'src/app.ts' }), createContext());

      expect(calls).to.have.lengthOf(1);
      expect(calls[0].options.viewColumn).to.equal(3);
    });

    it('moves it when the action names a specific column', async () => {
      vscodeMock.window.visibleTextEditors = [
        { document: { uri: vscodeMock.Uri.file(resolvedPath) }, viewColumn: 3 },
      ];

      await executor.execute(createAction({ path: 'src/app.ts', viewColumn: 1 }), createContext());

      expect(calls).to.have.lengthOf(1);
      expect(calls[0].options.viewColumn).to.equal(1);
    });

    it('replaces the slide view in a takeover demo', async () => {
      await executor.execute(createAction({ path: 'src/app.ts' }), createContext({ takeoverDemo: true }));

      expect(calls[0].options.viewColumn).to.equal(vscodeMock.ViewColumn.Active);
      expect(calls[0].options.preserveFocus).to.equal(false);
    });

    it('keeps auto-recording layout: beside the deck', async () => {
      await executor.execute(createAction({ path: 'src/app.ts' }), createContext({ autoPilotMode: true }));

      expect(calls[0].options.viewColumn).to.equal(vscodeMock.ViewColumn.Beside);
      expect(calls[0].options.preserveFocus).to.equal(true);
    });
  });

  // ── Focus ─────────────────────────────────────────────────────────────────────

  describe('focus', () => {
    it('leaves keyboard focus with the presentation by default', async () => {
      await executor.execute(createAction({ path: 'src/app.ts' }), createContext());

      expect(calls[0].options.preserveFocus).to.equal(true);
    });

    it('hands focus to the editor when asked', async () => {
      await executor.execute(createAction({ path: 'src/app.ts', preserveFocus: false }), createContext());

      expect(calls[0].options.preserveFocus).to.equal(false);
    });
  });

  // ── Preview ───────────────────────────────────────────────────────────────────

  describe('preview', () => {
    it('opens as a preview tab by default and honours the param', async () => {
      await executor.execute(createAction({ path: 'src/app.ts' }), createContext());
      await executor.execute(createAction({ path: 'src/app.ts', preview: false }), createContext());

      expect(calls[0].options.preview).to.equal(true);
      expect(calls[1].options.preview).to.equal(false);
    });
  });

  // ── Failure paths ─────────────────────────────────────────────────────────────

  describe('failures', () => {
    it('reports a missing file without touching the editor', async () => {
      vscodeMock.workspace.fs.stat = async () => {
        throw new Error('ENOENT');
      };

      const result = await executor.execute(createAction({ path: 'nope.ts' }), createContext());

      expect(result.success).to.equal(false);
      expect(result.error).to.contain('File not found');
      expect(calls).to.have.lengthOf(0);
    });

    it('rejects a non-boolean preserveFocus', async () => {
      const result = await executor.execute(
        createAction({ path: 'src/app.ts', preserveFocus: 'yes' }),
        createContext()
      );

      expect(result.success).to.equal(false);
      expect(result.error).to.contain('preserveFocus');
    });
  });
});
