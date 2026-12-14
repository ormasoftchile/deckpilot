/**
 * ActionDiagnosticProvider — provides real-time diagnostics for action blocks in .deck.md files.
 * Per spec US4 and T039.
 *
 * Validates action blocks in real time:
 * - Unknown action type → Error (with "did you mean" suggestion)
 * - Missing required parameters → Error
 * - Unknown parameter keys → Error (with "did you mean" suggestion and
 *   accepted-parameter list; a rename quick-fix is available, see codeActions.ts)
 * - Invalid YAML syntax → Error
 *
 * Also validates inline `[label](action:type?...)` links against the same
 * schema registry, so the mistake is impossible to make in either form.
 *
 * Uses findActionBlocks() for block detection and ACTION_SCHEMAS for validation.
 *
 * Framework-neutral: operates on the `TextDocument` duck type and returns plain
 * `DiagnosticResult[]`. Validation-rule NAME checks use the pure `isValidRule`
 * (backed by core's VALIDATION_RULES). On-disk / environment EXISTENCE checks are
 * delegated to an optional host-injected `EnvExistenceChecker` (see below).
 */

import * as yaml from 'js-yaml';
import { findLegacyDirectiveDiagnostics } from './legacyDirectiveLint';
import {
  findActionBlocks,
  ACTION_SCHEMAS,
  ActionBlockRange,
  suggestParamName,
  suggestActionTypeName,
  formatUnknownTypeMessage,
  formatUnknownParameterMessage,
  ACTION_META_FIELD_NAMES,
  AUTO_RECORD_OPTIONS,
} from '@cristianormazabal/deckpilot-core/models/actionSchema';
import { ActionType } from '@cristianormazabal/deckpilot-core/models/action';
import { findActionLinks, ActionLinkMatch } from '@cristianormazabal/deckpilot-core/parser/actionLinkParser';
import { isValidRule } from './validationRules';
import type { EnvExistenceChecker } from './envExistenceChecker';
import type { TextDocument } from './textDocument';

/**
 * Diagnostic severity (mirrors vscode.DiagnosticSeverity values).
 */
export enum DiagnosticSeverity {
  Error = 0,
  Warning = 1,
  Information = 2,
  Hint = 3,
}

/**
 * Stable diagnostic codes (mirrored by quick-fix matching in codeActions.ts).
 */
export type DiagnosticCode =
  | 'action-invalid-yaml'
  | 'action-missing-type'
  | 'action-unknown-type'
  | 'action-missing-param'
  | 'action-unknown-param'
  | 'env-undeclared-ref'
  | 'env-invalid-name'
  | 'env-duplicate-name'
  | 'env-invalid-rule';

/**
 * Structured payload attached to schema diagnostics. Carries everything a
 * quick-fix needs to correct (not just reject) the mistake.
 */
export interface DiagnosticData {
  /** Context in which the problem was found */
  context: 'block' | 'step' | 'link';
  /** Action type the parameter belongs to */
  actionType?: string;
  /** The offending key as written */
  key?: string;
  /** The accepted parameter the author probably meant, if any */
  suggestion?: string;
  /** Index of the step within a sequence (0-based), for context: 'step' */
  stepIndex?: number;
}

/**
 * Diagnostic result (compatible with vscode.Diagnostic).
 */
export interface DiagnosticResult {
  range: {
    start: { line: number; character: number };
    end: { line: number; character: number };
  };
  message: string;
  severity: DiagnosticSeverity;
  source: string;
  /** Stable diagnostic code (optional; present on schema diagnostics) */
  code?: DiagnosticCode | string;
  /** Structured payload for quick-fixes (optional) */
  data?: DiagnosticData;
}

/**
 * ActionDiagnosticProvider for deck-markdown documents.
 */
export class ActionDiagnosticProvider {
  private readonly _source = 'Deckpilot';
  private _disposed = false;

  /**
   * Optional host-injected checker for env EXISTENCE validation (fs/PATH/etc.).
   *
   * RESERVED SEAM (Phase 1): the authoring diagnostics below validate env rule
   * *names* via the pure `isValidRule` but perform NO on-disk existence checks.
   * The extension still injects a real checker (backed by its `EnvRuleValidator`)
   * so a future LSP / preflight can perform real existence validation here
   * without the framework-neutral package touching `fs`/`child_process`.
   * It is intentionally unexercised today — see the Phase-1 decision note.
   */
  private readonly _existenceChecker?: EnvExistenceChecker;

  constructor(existenceChecker?: EnvExistenceChecker) {
    this._existenceChecker = existenceChecker;
  }

  /**
   * The host-injected env EXISTENCE checker, if one was provided.
   *
   * Exposed for the reserved seam: a future LSP / preflight step can retrieve
   * the checker to perform real on-disk existence validation. The Phase-1
   * authoring diagnostics do not call it. Returns `undefined` when the provider
   * was constructed without a checker (e.g. web editor / unit tests).
   */
  get existenceChecker(): EnvExistenceChecker | undefined {
    return this._existenceChecker;
  }

  /**
   * Compute diagnostics for all action blocks and inline action links in the
   * document.
   */
  computeDiagnostics(
    document: TextDocument,
  ): DiagnosticResult[] {
    if (this._disposed) {
      return [];
    }

    const blocks = findActionBlocks(document);
    const diagnostics: DiagnosticResult[] = [];

    // Collect declared env variable names from frontmatter
    const declaredEnvNames = this.extractDeclaredEnvNames(document);

    for (const block of blocks) {
      this.validateBlock(block, diagnostics);
      this.validateEnvReferences(block, declaredEnvNames, diagnostics);
    }

    // Validate inline [label](action:type?...) links against the same registry
    this.validateActionLinks(this.getDocumentText(document), diagnostics);

    // Validate env: frontmatter block
    this.validateEnvFrontmatter(document, diagnostics);

    // Dead :::directive syntax (replaced by <!-- comment --> layout markers)
    diagnostics.push(...findLegacyDirectiveDiagnostics(document));

    return diagnostics;
  }

  /**
   * Validate a single action block and push diagnostics.
   */
  private validateBlock(block: ActionBlockRange, diagnostics: DiagnosticResult[]): void {
    const content = block.content;

    // Try parsing YAML
    let parsed: Record<string, unknown>;
    try {
      const result = yaml.load(content);
      if (typeof result !== 'object' || result === null) {
        diagnostics.push(this.createDiagnostic(
          block.startLine,
          0,
          block.endLine,
          0,
          'Action block must contain valid YAML object',
          DiagnosticSeverity.Error,
          'action-invalid-yaml',
        ));
        return;
      }
      parsed = result as Record<string, unknown>;
    } catch {
      // YAML parse error
      diagnostics.push(this.createDiagnostic(
        block.startLine,
        0,
        block.endLine,
        0,
        'Invalid YAML syntax in action block',
        DiagnosticSeverity.Error,
        'action-invalid-yaml',
      ));
      return;
    }

    // Check type field
    const actionType = parsed['type'] as string | undefined;
    if (!actionType) {
      diagnostics.push(this.createDiagnostic(
        block.startLine,
        0,
        block.endLine,
        0,
        'Action block is missing required "type" field',
        DiagnosticSeverity.Error,
        'action-missing-type',
      ));
      return;
    }

    // Validate action type exists
    const schema = ACTION_SCHEMAS.get(actionType as ActionType);
    if (!schema) {
      // Find the type line for precise range
      const typeLine = this.findLineInBlock(block, /^\s*type:/);
      const line = typeLine >= 0 ? typeLine : block.startLine;
      const suggestion = suggestActionTypeName(actionType);
      diagnostics.push(this.createDiagnostic(
        line,
        0,
        line,
        100,
        formatUnknownTypeMessage(actionType, suggestion),
        DiagnosticSeverity.Error,
        'action-unknown-type',
        { context: 'block', actionType, suggestion },
      ));
      return;
    }

    // Check required parameters
    for (const param of schema.parameters) {
      if (param.required && !(param.name in parsed)) {
        diagnostics.push(this.createDiagnostic(
          block.startLine,
          0,
          block.endLine,
          0,
          `Missing required parameter: "${param.name}"`,
          DiagnosticSeverity.Error,
          'action-missing-param',
          { context: 'block', actionType },
        ));
      }
    }

    // Check unknown parameters
    // The universal meta-fields (type, label, fragment, showCommand,
    // autoRecord) are valid on all action blocks.
    const knownKeys = new Set([...ACTION_META_FIELD_NAMES, ...schema.parameters.map((p) => p.name)]);
    for (const key of Object.keys(parsed)) {
      if (!knownKeys.has(key)) {
        const keyLine = this.findLineInBlock(block, new RegExp(`^\\s*${this.escapeRegex(key)}:`));
        const line = keyLine >= 0 ? keyLine : block.startLine;
        const keyRange = this.findKeyRangeInBlock(block, key) ?? {
          start: { line, character: 0 },
          end: { line, character: 100 },
        };
        const suggestion = suggestParamName(actionType as ActionType, key);
        diagnostics.push(this.createDiagnostic(
          keyRange.start.line,
          keyRange.start.character,
          keyRange.end.line,
          keyRange.end.character,
          formatUnknownParameterMessage(actionType as ActionType, key),
          DiagnosticSeverity.Error,
          'action-unknown-param',
          { context: 'block', actionType, key, suggestion },
        ));
      }
    }

    // Validate autoRecord recording-metadata options
    this.validateAutoRecordOptions(
      parsed,
      actionType,
      'block',
      this.findLineInBlock(block, /^\s*autoRecord:/),
      block.startLine,
      diagnostics,
    );

    // Validate steps for sequence actions
    if (actionType === 'sequence' && Array.isArray(parsed['steps'])) {
      this.validateSteps(block, parsed['steps'] as unknown[], diagnostics);
    }
  }

  /**
   * Validate individual step entries inside a sequence's steps: array.
   */
  private validateSteps(
    block: ActionBlockRange,
    steps: unknown[],
    diagnostics: DiagnosticResult[],
  ): void {
    for (let i = 0; i < steps.length; i++) {
      const step = steps[i];
      if (typeof step !== 'object' || step === null) {
        continue;
      }

      const stepObj = step as Record<string, unknown>;
      const stepType = stepObj['type'] as string | undefined;

      // Each step must have a type
      if (!stepType) {
        const stepLine = this.findNthStepLine(block, i);
        const line = stepLine >= 0 ? stepLine : block.startLine;
        diagnostics.push(this.createDiagnostic(
          line, 0, line, 100,
          `Step ${i + 1}: missing required "type" field`,
          DiagnosticSeverity.Error,
        ));
        continue;
      }

      // Validate step type
      const stepSchema = ACTION_SCHEMAS.get(stepType as ActionType);
      if (!stepSchema) {
        const stepLine = this.findStepTypeLine(block, i, stepType);
        const line = stepLine >= 0 ? stepLine : block.startLine;
        const suggestion = suggestActionTypeName(stepType);
        diagnostics.push(this.createDiagnostic(
          line, 0, line, 100,
          `Step ${i + 1}: ${formatUnknownTypeMessage(stepType, suggestion)}`,
          DiagnosticSeverity.Error,
          'action-unknown-type',
          { context: 'step', actionType: stepType, suggestion, stepIndex: i },
        ));
        continue;
      }

      // Check required params for this step
      for (const param of stepSchema.parameters) {
        if (param.required && !(param.name in stepObj)) {
          const stepLine = this.findNthStepLine(block, i);
          const line = stepLine >= 0 ? stepLine : block.startLine;
          diagnostics.push(this.createDiagnostic(
            line, 0, line, 100,
            `Step ${i + 1} (${stepType}): missing required parameter "${param.name}"`,
            DiagnosticSeverity.Error,
            'action-missing-param',
            { context: 'step', actionType: stepType, stepIndex: i },
          ));
        }
      }

      // Check unknown params in this step
      const stepKnownKeys = new Set([...ACTION_META_FIELD_NAMES, ...stepSchema.parameters.map(p => p.name)]);
      for (const key of Object.keys(stepObj)) {
        if (!stepKnownKeys.has(key)) {
          // Find the line with this key inside the step
          const keyLine = this.findStepKeyLine(block, i, key);
          const line = keyLine >= 0 ? keyLine : block.startLine;
          const suggestion = suggestParamName(stepType as ActionType, key);
          diagnostics.push(this.createDiagnostic(
            line, 0, line, 100,
            `Step ${i + 1} (${stepType}): ${formatUnknownParameterMessage(stepType as ActionType, key)}`,
            DiagnosticSeverity.Error,
            'action-unknown-param',
            { context: 'step', actionType: stepType, key, suggestion, stepIndex: i },
          ));
        }
      }

      // Validate autoRecord recording-metadata options on this step
      this.validateAutoRecordOptions(
        stepObj,
        stepType,
        'step',
        this.findStepKeyLine(block, i, 'autoRecord'),
        block.startLine,
        diagnostics,
        i,
      );
    }
  }

  /**
   * Validate the `autoRecord` recording-metadata object (skip / returnToDeck /
   * viewMs / cue). Unknown options and non-mapping values are errors.
   */
  private validateAutoRecordOptions(
    obj: Record<string, unknown>,
    actionType: string,
    context: DiagnosticData['context'],
    keyLine: number,
    fallbackLine: number,
    diagnostics: DiagnosticResult[],
    stepIndex?: number,
  ): void {
    if (!('autoRecord' in obj)) {
      return;
    }
    const line = keyLine >= 0 ? keyLine : fallbackLine;
    const value = obj['autoRecord'];
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      diagnostics.push(this.createDiagnostic(
        line, 0, line, 100,
        `autoRecord must be a mapping of options (e.g. autoRecord: {skip: true})`,
        DiagnosticSeverity.Error,
        'action-unknown-param',
        { context, actionType, key: 'autoRecord', stepIndex },
      ));
      return;
    }
    const accepted = AUTO_RECORD_OPTIONS.map((o) => o.name).join(', ');
    for (const key of Object.keys(value)) {
      if (!AUTO_RECORD_OPTIONS.some((o) => o.name === key)) {
        diagnostics.push(this.createDiagnostic(
          line, 0, line, 100,
          `unknown autoRecord option '${key}' — accepted options: ${accepted}`,
          DiagnosticSeverity.Error,
          'action-unknown-param',
          { context, actionType, key, stepIndex },
        ));
      }
    }
  }

  /**
   * Find the document line of the nth step's "- type:" entry.
   */
  private findNthStepLine(block: ActionBlockRange, stepIndex: number): number {
    const lines = block.content.split('\n');
    let count = -1;
    for (let i = 0; i < lines.length; i++) {
      if (/^\s+-\s/.test(lines[i])) {
        count++;
        if (count === stepIndex) {
          return block.startLine + 1 + i;
        }
      }
    }
    return -1;
  }

  /**
   * Find the document line of a step's "type: value" within the nth step.
   */
  private findStepTypeLine(block: ActionBlockRange, stepIndex: number, typeValue: string): number {
    const lines = block.content.split('\n');
    let count = -1;
    let inTargetStep = false;
    for (let i = 0; i < lines.length; i++) {
      if (/^\s+-\s/.test(lines[i])) {
        count++;
        inTargetStep = count === stepIndex;
      }
      if (inTargetStep) {
        // Match "type: value" or "- type: value" 
        if (new RegExp(`^\\s*-?\\s*type:\\s*${this.escapeRegex(typeValue)}`).test(lines[i])) {
          return block.startLine + 1 + i;
        }
      }
      if (count > stepIndex) {
        break;
      }
    }
    return -1;
  }

  /**
   * Find the document line of a specific key inside the nth step.
   */
  private findStepKeyLine(block: ActionBlockRange, stepIndex: number, key: string): number {
    const lines = block.content.split('\n');
    let count = -1;
    let inTargetStep = false;
    for (let i = 0; i < lines.length; i++) {
      if (/^\s+-\s/.test(lines[i])) {
        count++;
        inTargetStep = count === stepIndex;
      }
      if (inTargetStep) {
        if (new RegExp(`^\\s*-?\\s*${this.escapeRegex(key)}:`).test(lines[i])) {
          return block.startLine + 1 + i;
        }
      }
      if (count > stepIndex) {
        break;
      }
    }
    return -1;
  }

  /**
   * Find the line number of a pattern within a block's content range.
   */
  private findLineInBlock(block: ActionBlockRange, pattern: RegExp): number {
    const lines = block.content.split('\n');
    for (let i = 0; i < lines.length; i++) {
      if (pattern.test(lines[i])) {
        // startLine is the ```action line, content starts at startLine + 1
        return block.startLine + 1 + i;
      }
    }
    return -1;
  }

  /**
   * Find the precise range of a top-level key token within a block.
   * Returns undefined when the key line cannot be located.
   */
  private findKeyRangeInBlock(
    block: ActionBlockRange,
    key: string,
  ): { start: { line: number; character: number }; end: { line: number; character: number } } | undefined {
    const lines = block.content.split('\n');
    const keyPattern = new RegExp(`^(\\s*)${this.escapeRegex(key)}\\s*:`);
    for (let i = 0; i < lines.length; i++) {
      const match = keyPattern.exec(lines[i]);
      if (match) {
        const line = block.startLine + 1 + i;
        const startChar = match[1].length;
        return {
          start: { line, character: startChar },
          end: { line, character: startChar + key.length },
        };
      }
    }
    return undefined;
  }

  /**
   * Validate inline [label](action:type?...) links against the schema registry.
   * Same strictness as action blocks: unknown types, missing required params
   * and unknown params (with "did you mean" corrections) are errors.
   */
  private validateActionLinks(text: string, diagnostics: DiagnosticResult[]): void {
    for (const link of findActionLinks(text)) {
      this.validateActionLink(text, link, diagnostics);
    }
  }

  /**
   * Validate a single action link and push diagnostics.
   */
  private validateActionLink(
    text: string,
    link: ActionLinkMatch,
    diagnostics: DiagnosticResult[],
  ): void {
    const linkRange = {
      start: this.offsetToPosition(text, link.start),
      end: this.offsetToPosition(text, link.end),
    };
    const actionType = link.type;

    const schema = ACTION_SCHEMAS.get(actionType as ActionType);
    if (!schema) {
      const suggestion = suggestActionTypeName(actionType);
      diagnostics.push(this.createDiagnostic(
        linkRange.start.line,
        linkRange.start.character,
        linkRange.end.line,
        linkRange.end.character,
        formatUnknownTypeMessage(actionType, suggestion),
        DiagnosticSeverity.Error,
        'action-unknown-type',
        { context: 'link', actionType, suggestion },
      ));
      return;
    }

    const presentKeys = new Set(link.params.map((p) => decodeURIComponent(p.key)));

    // Missing required parameters
    for (const param of schema.parameters) {
      if (param.required && !presentKeys.has(param.name)) {
        diagnostics.push(this.createDiagnostic(
          linkRange.start.line,
          linkRange.start.character,
          linkRange.end.line,
          linkRange.end.character,
          `Missing required parameter: "${param.name}"`,
          DiagnosticSeverity.Error,
          'action-missing-param',
          { context: 'link', actionType },
        ));
      }
    }

    // Unknown parameters (meta-fields are not valid in link query strings)
    const knownKeys = new Set(schema.parameters.map((p) => p.name));
    for (const pair of link.params) {
      const key = decodeURIComponent(pair.key);
      if (!knownKeys.has(key)) {
        const suggestion = suggestParamName(actionType as ActionType, key);
        diagnostics.push(this.createDiagnostic(
          ...this.rangeFromOffsets(text, pair.keyStart, pair.keyEnd),
          formatUnknownParameterMessage(actionType as ActionType, key),
          DiagnosticSeverity.Error,
          'action-unknown-param',
          { context: 'link', actionType, key, suggestion },
        ));
      }
    }
  }

  /**
   * Convert an absolute character offset into a zero-based document position.
   */
  private offsetToPosition(text: string, offset: number): { line: number; character: number } {
    let line = 0;
    let lineStart = 0;
    for (let i = 0; i < offset && i < text.length; i++) {
      if (text[i] === '\n') {
        line++;
        lineStart = i + 1;
      }
    }
    return { line, character: offset - lineStart };
  }

  /**
   * Convert absolute character offsets into a diagnostic range
   * (startLine, startChar, endLine, endChar) for createDiagnostic.
   */
  private rangeFromOffsets(text: string, start: number, end: number): [number, number, number, number] {
    const startPos = this.offsetToPosition(text, start);
    const endPos = this.offsetToPosition(text, end);
    return [startPos.line, startPos.character, endPos.line, endPos.character];
  }

  /**
   * Create a diagnostic result.
   */
  private createDiagnostic(
    startLine: number,
    startChar: number,
    endLine: number,
    endChar: number,
    message: string,
    severity: DiagnosticSeverity,
    code?: DiagnosticCode | string,
    data?: DiagnosticData,
  ): DiagnosticResult {
    const result: DiagnosticResult = {
      range: {
        start: { line: startLine, character: startChar },
        end: { line: endLine, character: endChar },
      },
      message,
      severity,
      source: this._source,
    };
    if (code !== undefined) {
      result.code = code;
    }
    if (data !== undefined) {
      result.data = data;
    }
    return result;
  }

  /**
   * Extract declared env variable names from YAML frontmatter env: block.
   */
  private extractDeclaredEnvNames(
    document: TextDocument,
  ): Set<string> {
    const names = new Set<string>();
    const text = this.getDocumentText(document);

    // Quick check: does it have frontmatter?
    const fmMatch = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
    if (!fmMatch) {
      return names;
    }

    try {
      const fm = yaml.load(fmMatch[1]) as Record<string, unknown>;
      if (fm && Array.isArray(fm['env'])) {
        for (const entry of fm['env']) {
          if (typeof entry === 'object' && entry !== null && typeof (entry as Record<string, unknown>)['name'] === 'string') {
            names.add((entry as Record<string, unknown>)['name'] as string);
          }
        }
      }
    } catch {
      // Ignore frontmatter parse errors — not our responsibility here
    }

    return names;
  }

  /**
   * Check {{VAR}} references in action block params for undeclared env variables.
   * Diagnostic code: env-undeclared-ref (Warning)
   */
  private validateEnvReferences(
    block: ActionBlockRange,
    declaredNames: Set<string>,
    diagnostics: DiagnosticResult[],
  ): void {
    // If no env declarations at all, skip (no env: block means {{VAR}} is just literal text)
    if (declaredNames.size === 0) {
      return;
    }

    const lines = block.content.split('\n');
    const varRefPattern = /\{\{([A-Za-z_][A-Za-z0-9_]*)\}\}/g;

    for (let i = 0; i < lines.length; i++) {
      let match: RegExpExecArray | null;
      varRefPattern.lastIndex = 0;
      while ((match = varRefPattern.exec(lines[i])) !== null) {
        const varName = match[1];
        if (!declaredNames.has(varName)) {
          const docLine = block.startLine + 1 + i;
          diagnostics.push(this.createDiagnostic(
            docLine,
            match.index,
            docLine,
            match.index + match[0].length,
            `Environment variable '${varName}' referenced but not declared in frontmatter`,
            DiagnosticSeverity.Warning,
          ));
        }
      }
    }
  }

  /**
   * Validate the env: block in YAML frontmatter for structural issues.
   * Diagnostic codes: env-duplicate-name, env-invalid-name, env-invalid-rule
   */
  private validateEnvFrontmatter(
    document: TextDocument,
    diagnostics: DiagnosticResult[],
  ): void {
    const text = this.getDocumentText(document);
    const fmMatch = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
    if (!fmMatch) {
      return;
    }

    let fm: Record<string, unknown>;
    try {
      const parsed = yaml.load(fmMatch[1]);
      if (typeof parsed !== 'object' || parsed === null) {
        return;
      }
      fm = parsed as Record<string, unknown>;
    } catch {
      return;
    }

    if (!Array.isArray(fm['env'])) {
      return;
    }

    // Find the line where env: starts in the document (for diagnostic ranges)
    let envBlockStartLine = -1;
    for (let i = 0; i < document.lineCount; i++) {
      if (/^\s*env:\s*$/.test(document.lineAt(i).text)) {
        envBlockStartLine = i;
        break;
      }
    }

    const namePattern = /^[A-Za-z_][A-Za-z0-9_]*$/;
    const seenNames = new Set<string>();

    for (let idx = 0; idx < (fm['env'] as unknown[]).length; idx++) {
      const entry = (fm['env'] as unknown[])[idx];
      if (typeof entry !== 'object' || entry === null) {
        continue;
      }
      const obj = entry as Record<string, unknown>;
      const name = obj['name'] as string | undefined;
      const validate = obj['validate'] as string | undefined;

      // Find the line for this entry's "- name:" in the document
      const entryLine = this.findEnvEntryLine(document, envBlockStartLine, idx);

      // env-invalid-name
      if (typeof name === 'string' && !namePattern.test(name)) {
        const line = entryLine >= 0 ? entryLine : (envBlockStartLine >= 0 ? envBlockStartLine : 0);
        diagnostics.push(this.createDiagnostic(
          line, 0, line, 100,
          `Invalid variable name: '${name}' (must match [A-Za-z_][A-Za-z0-9_]*)`,
          DiagnosticSeverity.Error,
        ));
      }

      // env-duplicate-name
      if (typeof name === 'string' && seenNames.has(name)) {
        const line = entryLine >= 0 ? entryLine : (envBlockStartLine >= 0 ? envBlockStartLine : 0);
        diagnostics.push(this.createDiagnostic(
          line, 0, line, 100,
          `Duplicate environment variable name: '${name}'`,
          DiagnosticSeverity.Error,
        ));
      }
      if (typeof name === 'string') {
        seenNames.add(name);
      }

      // env-invalid-rule
      if (typeof validate === 'string' && !isValidRule(validate)) {
        const ruleLine = this.findEnvPropertyLine(document, envBlockStartLine, idx, 'validate');
        const line = ruleLine >= 0 ? ruleLine : (entryLine >= 0 ? entryLine : 0);
        diagnostics.push(this.createDiagnostic(
          line, 0, line, 100,
          `Unknown validation rule: '${validate}'`,
          DiagnosticSeverity.Error,
        ));
      }
    }
  }

  /**
   * Find the document line for the nth env entry's "- name:" line.
   */
  private findEnvEntryLine(
    document: TextDocument,
    envBlockStart: number,
    entryIndex: number,
  ): number {
    if (envBlockStart < 0) {
      return -1;
    }
    let count = -1;
    for (let i = envBlockStart + 1; i < document.lineCount; i++) {
      const text = document.lineAt(i).text;
      // End of frontmatter
      if (/^---/.test(text)) {
        break;
      }
      // Entry start: "  - name:" pattern
      if (/^\s+-\s/.test(text)) {
        count++;
        if (count === entryIndex) {
          return i;
        }
      }
    }
    return -1;
  }

  /**
   * Find the document line for a specific property within the nth env entry.
   */
  private findEnvPropertyLine(
    document: TextDocument,
    envBlockStart: number,
    entryIndex: number,
    property: string,
  ): number {
    if (envBlockStart < 0) {
      return -1;
    }
    let count = -1;
    let inTargetEntry = false;
    for (let i = envBlockStart + 1; i < document.lineCount; i++) {
      const text = document.lineAt(i).text;
      if (/^---/.test(text)) {
        break;
      }
      if (/^\s+-\s/.test(text)) {
        count++;
        inTargetEntry = count === entryIndex;
      }
      if (inTargetEntry && count > entryIndex) {
        break;
      }
      if (inTargetEntry) {
        const propPattern = new RegExp(`^\\s*${this.escapeRegex(property)}:`);
        if (propPattern.test(text)) {
          return i;
        }
      }
    }
    return -1;
  }

  /**
   * Get full text from document.
   */
  private getDocumentText(
    document: TextDocument,
  ): string {
    const lines: string[] = [];
    for (let i = 0; i < document.lineCount; i++) {
      lines.push(document.lineAt(i).text);
    }
    return lines.join('\n');
  }

  /**
   * Escape special regex characters.
   */
  private escapeRegex(str: string): string {
    return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  /**
   * Dispose the provider.
   */
  dispose(): void {
    this._disposed = true;
  }
}

/**
 * Facade: compute diagnostics for a document without managing a provider
 * instance. Behavior is identical to
 * `new ActionDiagnosticProvider(existenceChecker).computeDiagnostics(document)`.
 */
export function getDiagnostics(
  document: TextDocument,
  existenceChecker?: EnvExistenceChecker,
): DiagnosticResult[] {
  return new ActionDiagnosticProvider(existenceChecker).computeDiagnostics(document);
}
