/**
 * Preflight validation — re-export shim.
 *
 * The implementation now lives in `@cristianormazabal/deckpilot-core/validation` so the VS Code
 * extension and the headless `deckpilot validate` CLI run the EXACT same
 * checks. This file preserves the historical import path
 * (`extension/src/validation`) that the extension and unit tests consume.
 * No behavior changes — the classes are identical.
 */

export * from '@cristianormazabal/deckpilot-core/validation';
