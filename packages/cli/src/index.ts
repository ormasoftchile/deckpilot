/**
 * @cristianormazabal/deckpilot-cli — headless Deckpilot tooling.
 *
 * Programmatic entry: `validateDeckText()` returns exactly the diagnostics of
 * the VS Code `Deckpilot: Validate Deck` command with file:line locations.
 * The `deckpilot` binary (bin/deckpilot.js) wraps `run()` from ./cli.
 */

export {
  validateDeckText,
  documentFromText,
  formatDiagnostic,
  hasErrors,
  type DeckDiagnostic,
  type DiagnosticSeverityName,
  type ValidateDeckOptions,
} from './validate';

export { run } from './cli';
