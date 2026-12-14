/**
 * Correcting diagnostics — the acceptance scenario.
 *
 * Replaying the mistake: a `vscode.command` action written with `command:`
 * (as the OLD hand-written docs taught). The diagnostic must name the
 * expected parameter ("did you mean 'id'?"), list what IS accepted, and the
 * quick-fix must rename the key in one click.
 */

import { expect } from 'chai';
import {
  getDiagnostics,
  getCodeActions,
  DiagnosticSeverity,
} from '@cristianormazabal/deckpilot-language';
import {
  suggestParamName,
  suggestActionTypeName,
  formatUnknownParameterMessage,
} from '@cristianormazabal/deckpilot-core/models/actionSchema';
import { parseActionBlocks } from '@cristianormazabal/deckpilot-core/parser/actionBlockParser';

function mockDocument(lines: string[]) {
  return {
    lineCount: lines.length,
    lineAt(line: number) {
      return { text: lines[line] ?? '' };
    },
    getText() {
      return lines.join('\n');
    },
  };
}

const MISTAKE_BLOCK = [
  '```action',
  'type: vscode.command',
  'command: workbench.action.splitEditor',
  'label: Split editor',
  '```',
];

describe('diagnostics correct mistakes — vscode.command with command:', () => {
  const doc = mockDocument(MISTAKE_BLOCK);
  const diags = getDiagnostics(doc as never);

  it('produces the exact corrective diagnostic', () => {
    const unknown = diags.find((d) => d.code === 'action-unknown-param');
    expect(unknown, 'expected an unknown-parameter diagnostic').to.not.equal(undefined);
    expect(unknown!.message).to.equal(
      "unknown parameter 'command' for vscode.command — did you mean 'id'? accepted parameters: id, args, label, showCommand",
    );
  });

  it('is an Error located on the offending key', () => {
    const unknown = diags.find((d) => d.code === 'action-unknown-param')!;
    expect(unknown.severity).to.equal(DiagnosticSeverity.Error);
    expect(unknown.range.start.line).to.equal(2); // the `command:` line (0-based)
    expect(unknown.data?.key).to.equal('command');
    expect(unknown.data?.suggestion).to.equal('id');
  });

  it('also reports the missing required parameter', () => {
    const missing = diags.find((d) => d.message.includes('Missing required parameter'));
    expect(missing).to.not.equal(undefined);
    expect(missing!.message).to.include('"id"');
  });

  it('offers a one-click rename quick-fix', () => {
    const unknown = diags.find((d) => d.code === 'action-unknown-param')!;
    const actions = getCodeActions(doc as never, diags, unknown.range);
    expect(actions).to.have.length(1);
    expect(actions[0].title).to.equal("Rename 'command' → 'id'");
    expect(actions[0].kind).to.equal('quickfix');
    expect(actions[0].edit.edits).to.have.length(1);
    const edit = actions[0].edit.edits[0];
    expect(edit.newText).to.equal('id');
    // The edit replaces just the key token on the `command:` line
    expect(edit.range.start).to.deep.equal({ line: 2, character: 0 });
    expect(edit.range.end).to.deep.equal({ line: 2, character: 7 });
  });

  it('applying the fix makes the block valid', () => {
    const fixed = [...MISTAKE_BLOCK];
    fixed[2] = 'id: workbench.action.splitEditor';
    expect(getDiagnostics(mockDocument(fixed) as never)).to.deep.equal([]);
  });
});

describe('diagnostics correct mistakes — other shapes', () => {
  it("maps debug.start's old documented `name:` to `configName`", () => {
    const doc = mockDocument(['```action', 'type: debug.start', 'name: Launch', '```']);
    const unknown = getDiagnostics(doc as never).find((d) => d.code === 'action-unknown-param');
    expect(unknown).to.not.equal(undefined);
    expect(unknown!.data?.suggestion).to.equal('configName');
    expect(unknown!.message).to.include("did you mean 'configName'?");
  });

  it('flags unknown parameters in sequence steps with the same correction', () => {
    const doc = mockDocument([
      '```action',
      'type: sequence',
      'steps:',
      '  - type: file.open',
      '    pth: src/main.ts',
      '```',
    ]);
    const unknown = getDiagnostics(doc as never).find((d) => d.code === 'action-unknown-param');
    expect(unknown).to.not.equal(undefined);
    expect(unknown!.message).to.include("did you mean 'path'?");
    expect(unknown!.data?.stepIndex).to.equal(0);
  });

  it('flags unknown parameters in action: links with a rename quick-fix', () => {
    const doc = mockDocument(['Run it: [Split](action:vscode.command?command=workbench.action.splitEditor)']);
    const unknown = getDiagnostics(doc as never).find((d) => d.code === 'action-unknown-param');
    expect(unknown, 'expected a link parameter diagnostic').to.not.equal(undefined);
    expect(unknown!.data?.context).to.equal('link');
    expect(unknown!.data?.suggestion).to.equal('id');

    const actions = getCodeActions(doc as never, getDiagnostics(doc as never), unknown!.range);
    expect(actions).to.have.length(1);
    expect(actions[0].title).to.equal("Rename 'command' → 'id'");
    const edit = actions[0].edit.edits[0];
    const line = doc.lineAt(edit.range.start.line).text;
    expect(line.slice(edit.range.start.character, edit.range.end.character)).to.equal('command');
    expect(edit.newText).to.equal('id');
  });

  it('flags missing required parameters in action: links', () => {
    const doc = mockDocument(['[Split](action:vscode.command?label=Split)']);
    const missing = getDiagnostics(doc as never).find((d) => d.message.includes('Missing required'));
    expect(missing).to.not.equal(undefined);
    expect(missing!.message).to.include('"id"');
  });

  it('suggests near-miss action types', () => {
    const doc = mockDocument(['```action', 'type: vscode.commands', '```']);
    const unknown = getDiagnostics(doc as never).find((d) => d.code === 'action-unknown-type');
    expect(unknown).to.not.equal(undefined);
    expect(unknown!.message).to.include("did you mean 'vscode.command'?");
    expect(suggestActionTypeName('vscode.commands')).to.equal('vscode.command');
    expect(suggestActionTypeName('completely.bogus')).to.equal(undefined);
  });
});

describe('autoRecord recording metadata', () => {
  const AUTO_RECORD_BLOCK = [
    '```action',
    'type: sequence',
    'steps:',
    '  - type: file.open',
    '    path: src/main.ts',
    'autoRecord: {skip: true, returnToDeck: true, viewMs: 5000, cue: 1}',
    '```',
  ];

  it('is accepted by diagnostics and the strict parser (regression)', () => {
    // Strict parsing must NOT reject the documented autoRecord options —
    // they ride in the action params as recording metadata.
    expect(getDiagnostics(mockDocument(AUTO_RECORD_BLOCK) as never)).to.deep.equal([]);
    const result = parseActionBlocks(AUTO_RECORD_BLOCK.join('\n'), 0);
    expect(result.errors).to.deep.equal([]);
    expect((result.elements[0].action.params as Record<string, unknown>).autoRecord).to.deep.equal({
      skip: true,
      returnToDeck: true,
      viewMs: 5000,
      cue: 1,
    });
  });

  it('flags unknown autoRecord options', () => {
    const doc = mockDocument([
      '```action',
      'type: file.open',
      'path: src/main.ts',
      'autoRecord: {retunToDeck: true}',
      '```',
    ]);
    const unknown = getDiagnostics(doc as never).find((d) => d.message.includes('retunToDeck'));
    expect(unknown).to.not.equal(undefined);
    expect(unknown!.severity).to.equal(DiagnosticSeverity.Error);
    expect(unknown!.message).to.equal(
      "unknown autoRecord option 'retunToDeck' — accepted options: skip, returnToDeck, viewMs, cue",
    );
  });

  it('flags a non-mapping autoRecord value', () => {
    const doc = mockDocument(['```action', 'type: file.open', 'path: a.ts', 'autoRecord: true', '```']);
    const bad = getDiagnostics(doc as never).find((d) => d.message.includes('autoRecord must be a mapping'));
    expect(bad).to.not.equal(undefined);
    expect(bad!.severity).to.equal(DiagnosticSeverity.Error);
  });
});

describe('suggestion engine', () => {
  it('matches by edit distance, case, synonyms, and description keywords', () => {
    expect(suggestParamName('file.open' as never, 'pth')).to.equal('path');
    expect(suggestParamName('file.open' as never, 'Path')).to.equal('path');
    expect(suggestParamName('vscode.command' as never, 'command')).to.equal('id');
    expect(suggestParamName('terminal.run' as never, 'cmd')).to.equal('command');
    expect(suggestParamName('debug.start' as never, 'name')).to.equal('configName');
    expect(suggestParamName('file.open' as never, 'bogusKey')).to.equal(undefined);
  });

  it('formats the canonical message with and without a suggestion', () => {
    expect(formatUnknownParameterMessage('vscode.command' as never, 'command')).to.equal(
      "unknown parameter 'command' for vscode.command — did you mean 'id'? accepted parameters: id, args, label, showCommand",
    );
    expect(formatUnknownParameterMessage('vscode.command' as never, 'bogusKey')).to.equal(
      "unknown parameter 'bogusKey' for vscode.command — accepted parameters: id, args, label, showCommand",
    );
  });
});
