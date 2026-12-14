/**
 * @cristianormazabal/deckpilot-language — framework-neutral Deckpilot language intelligence.
 *
 * Completion, hover, and diagnostics for `.deck.md` / `.deck.yaml` authoring.
 * Depends ONLY on `@cristianormazabal/deckpilot-core`; never touches `vscode`, `fs`, `path`, or
 * `child_process`. Host adapters (VS Code extension, web editor, future LSP)
 * map the returned plain data onto their own APIs.
 */

// Document abstraction
export type { TextDocument, TextLine, Position } from './textDocument';

// Host-injected existence-check seam
export type { EnvExistenceChecker } from './envExistenceChecker';

// Pure rule-name validation
export { isValidRule } from './validationRules';

// Completion
export { ActionCompletionProvider, getCompletions, CompletionKind } from './completion';
export type { CompletionItem } from './completion';

// Hover
export { ActionHoverProvider, getHover } from './hover';
export type { HoverResult } from './hover';

// Diagnostics
export { ActionDiagnosticProvider, getDiagnostics, DiagnosticSeverity } from './diagnostics';
export type { DiagnosticResult, DiagnosticCode, DiagnosticData } from './diagnostics';

// Legacy :::directive syntax lint
export { findLegacyDirectiveDiagnostics } from './legacyDirectiveLint';

// Quick-fix code actions (schema-driven corrections, e.g. rename a mistyped key)
export { getCodeActions } from './codeActions';
export type { QuickFixAction, TextEdit } from './codeActions';
