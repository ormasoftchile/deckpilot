/**
 * Headless validation API tests — `@cristianormazabal/deckpilot-cli`'s `validateDeckText()`
 * returns exactly the diagnostics of `Deckpilot: Validate Deck` with
 * file:line locations, for authoring agents and CI.
 *
 * Runs the acceptance scenario end-to-end at the API level.
 */

import { expect } from 'chai';
import {
  validateDeckText,
  formatDiagnostic,
  hasErrors,
  documentFromText,
} from '@cristianormazabal/deckpilot-cli';
import { getDiagnostics } from '@cristianormazabal/deckpilot-language';

const MISTAKE_DECK = [
  '# Test Deck',
  '',
  '---',
  '',
  '## Slide One',
  '',
  'Some prose.',
  '',
  '```action',
  'type: vscode.command',
  'command: workbench.action.splitEditor',
  'label: Split editor',
  '```',
  '',
].join('\n');

const VALID_DECK = MISTAKE_DECK.replace('command: workbench.action.splitEditor', 'id: workbench.action.splitEditor');

describe('validateDeckText — the acceptance scenario', () => {
  it('flags the vscode.command mistake with file:line and exits non-zero semantics', async () => {
    const diagnostics = await validateDeckText(MISTAKE_DECK, '/tmp/mistake.deck.md', { preflight: false });

    expect(hasErrors(diagnostics)).to.equal(true);

    const unknown = diagnostics.find((d) => d.code === 'action-unknown-param');
    expect(unknown, 'expected an unknown-parameter diagnostic').to.not.equal(undefined);
    expect(unknown!.message).to.equal(
      "unknown parameter 'command' for vscode.command — did you mean 'id'? accepted parameters: id, args, label, showCommand",
    );
    expect(unknown!.file).to.equal('/tmp/mistake.deck.md');
    expect(unknown!.line).to.equal(11); // the `command:` line (1-based)
    expect(unknown!.column).to.equal(1);

    const missing = diagnostics.find((d) => d.message.includes('Missing required'));
    expect(missing).to.not.equal(undefined);
    expect(missing!.line).to.equal(9); // the ```action fence line
  });

  it('formats diagnostics as file:line:col: severity: message', async () => {
    const diagnostics = await validateDeckText(MISTAKE_DECK, '/tmp/mistake.deck.md', { preflight: false });
    const first = diagnostics[0];
    expect(formatDiagnostic(first)).to.equal(
      `${first.file}:${first.line}:${first.column}: ${first.severity}: ${first.message}`,
    );
  });

  it('reports zero errors for a valid deck', async () => {
    const diagnostics = await validateDeckText(VALID_DECK, '/tmp/valid.deck.md', { preflight: false });
    expect(diagnostics.filter((d) => d.severity === 'error')).to.deep.equal([]);
    expect(hasErrors(diagnostics)).to.equal(false);
  });

  it('returns diagnostics sorted by location', async () => {
    const diagnostics = await validateDeckText(MISTAKE_DECK, '/tmp/mistake.deck.md', { preflight: false });
    for (let i = 1; i < diagnostics.length; i++) {
      expect(diagnostics[i].line).to.be.at.least(diagnostics[i - 1].line);
    }
  });

  it('reports fatal parse errors as diagnostics', async () => {
    const diagnostics = await validateDeckText('content: \x00', '/tmp/broken.deck.yaml', { preflight: false });
    // Whatever the parser rejects, it must surface as a diagnostic (not a throw)
    expect(diagnostics.every((d) => typeof d.line === 'number' && d.line >= 1)).to.be.true;
  });
});

describe('documentFromText + getDiagnostics — docs mode parity', () => {
  it('validates action blocks in plain markdown without preflight', () => {
    const doc = documentFromText('# Docs\n\n```action\ntype: vscode.command\ncommand: x\n```\n');
    const diags = getDiagnostics(doc);
    expect(diags.some((d) => d.code === 'action-unknown-param')).to.equal(true);
  });
});
