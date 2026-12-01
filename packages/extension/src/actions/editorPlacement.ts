/**
 * Editor placement for actions that open a file (`file.open`, `editor.highlight`).
 *
 * While presenting, a result lands BESIDE the deck and keyboard focus stays with
 * the presentation: the slides keep driving. The exceptions are deliberate and
 * explicit —
 *   - `viewColumn: <n>` pins an editor group (`-1` Beside, `-2` Active);
 *   - `preserveFocus: false` hands the keyboard to the editor (typing demos);
 *   - an Auto-Pilot takeover demo (`autoRecord.returnToDeck`) replaces the slide
 *     view on purpose and returns to the deck when the hold expires.
 */

import * as vscode from 'vscode';
import { ExecutionContext } from './types';

/**
 * Map a numeric `viewColumn` param to a VS Code ViewColumn.
 *
 * Authoring convention shared by `file.open`, `editor.highlight` and
 * `browser.open`: 1, 2, 3… are editor groups, -1 is Beside, -2 is Active — note
 * the inverse of VS Code's own ViewColumn values. When the param is absent the
 * caller's fallback decides where the file lands.
 */
export function resolveViewColumn(
  column: number | undefined,
  fallback: vscode.ViewColumn
): vscode.ViewColumn {
  switch (column) {
    case undefined:
      return fallback;
    case -1:
      return vscode.ViewColumn.Beside;
    case -2:
      return vscode.ViewColumn.Active;
    default:
      return column as vscode.ViewColumn;
  }
}

/** The subset of action params that steer placement. */
export interface PlacementParams {
  /** Editor group to open in (`-1` Beside, `-2` Active). */
  viewColumn?: number;
  /** Hand the keyboard to the editor instead of leaving it with the deck. */
  preserveFocus?: boolean;
  /** Open as a preview tab, so the next open reuses it. */
  preview?: boolean;
}

/**
 * Show a document where the presentation expects it.
 *
 * Never moves a tab the presenter has placed: a document that is already on
 * screen is revealed in the group it already occupies. A takeover demo opts out
 * of that — it replaces the slide view on purpose.
 */
export async function openPlacedDocument(
  document: vscode.TextDocument,
  params: PlacementParams,
  context: ExecutionContext
): Promise<vscode.TextEditor> {
  const takeover = context.takeoverDemo === true;

  // Explicit beats default: when the deck names a column or hands over the
  // keyboard it means it, recording or not — a demo that lays the source out
  // left and the preview right has to be able to say so. Auto-Pilot's contract
  // (beside the deck, focus left alone) is what happens when the deck is quiet.
  const viewColumn = resolveViewColumn(
    params.viewColumn,
    takeover ? vscode.ViewColumn.Active : vscode.ViewColumn.Beside
  );

  // Auto-recording leaves the deck in control, a takeover demo gives the editor
  // the keyboard (it is what the audience is watching), and a live presentation
  // keeps it — the presenter must be able to keep advancing slides.
  const preserveFocus = params.preserveFocus ?? (context.autoPilotMode || !takeover);

  // A specific column is an order: the file ends up there even when it is
  // already open somewhere else. Beside (the default) is a polite preference —
  // it reveals a tab the presenter has placed instead of moving it.
  const requested = params.viewColumn;
  const polite = requested === undefined || requested === -1;
  const existing = takeover || !polite
    ? undefined
    : vscode.window.visibleTextEditors.find(
        (candidate) => candidate.document.uri.toString() === document.uri.toString()
      );

  return vscode.window.showTextDocument(document, {
    viewColumn: existing ? (existing.viewColumn ?? vscode.ViewColumn.Active) : viewColumn,
    preserveFocus,
    preview: params.preview ?? true,
  });
}
