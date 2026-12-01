/**
 * Tests for slide `onEnter` actions (SlideFrontmatter.onEnter → Slide.onEnterActions).
 *
 * Covers the authoring shapes that must work — the flat ` ```action ` block shape
 * and the nested `params:` form — plus the recovery behaviour: a malformed entry
 * is skipped with a warning and never breaks the slide's other actions.
 */

import { expect } from 'chai';
import { buildOnEnterActions } from '../../../packages/core/src/parser/onEnterActions';
import {
  parseSlides,
  getLastParseWarnings,
} from '../../../packages/core/src/parser/slideParser';
import type { SlideFrontmatter } from '../../../packages/core/src/models/slide';

function frontmatter(onEnter: unknown): SlideFrontmatter {
  return { onEnter } as SlideFrontmatter;
}

describe('buildOnEnterActions', () => {
  it('accepts the flat action-block shape', () => {
    const { actions, warnings } = buildOnEnterActions(frontmatter([
      { type: 'editor.highlight', path: 'src/main.ts', lines: '10-20' },
    ]), 0);

    expect(warnings).to.have.length(0);
    expect(actions).to.have.length(1);
    expect(actions[0].type).to.equal('editor.highlight');
    expect(actions[0].params).to.deep.equal({ path: 'src/main.ts', lines: '10-20' });
  });

  it('accepts the nested params form', () => {
    const { actions } = buildOnEnterActions(frontmatter([
      { type: 'terminal.run', params: { command: 'npm test' } },
    ]), 2);

    expect(actions).to.have.length(1);
    expect(actions[0].params).to.deep.equal({ command: 'npm test' });
    expect(actions[0].slideIndex).to.equal(2);
    expect(actions[0].status).to.equal('pending');
    expect(actions[0].id).to.be.a('string').and.not.be.empty;
  });

  it('lets flat keys override nested params', () => {
    const { actions } = buildOnEnterActions(frontmatter([
      { type: 'file.open', params: { path: 'nested.ts' }, path: 'flat.ts' },
    ]), 0);

    expect(actions[0].params).to.deep.equal({ path: 'flat.ts' });
  });

  it('drops presentation-only keys but keeps recording metadata', () => {
    const { actions } = buildOnEnterActions(frontmatter([
      {
        type: 'file.open',
        path: 'src/main.ts',
        label: 'Open it',
        fragment: true,
        showCommand: true,
        autoRecord: { viewMs: 500 },
      },
    ]), 0);

    expect(actions[0].params).to.deep.equal({
      path: 'src/main.ts',
      autoRecord: { viewMs: 500 },
    });
  });

  it('skips unknown action types with a warning', () => {
    const { actions, warnings } = buildOnEnterActions(frontmatter([
      { type: 'not.a.real.action', path: 'src/main.ts' },
    ]), 0);

    expect(actions).to.have.length(0);
    expect(warnings).to.have.length(1);
    expect(warnings[0]).to.contain('onEnter');
  });

  it('skips malformed entries but keeps the valid ones', () => {
    const { actions, warnings } = buildOnEnterActions(frontmatter([
      'just a string',
      { path: 'src/main.ts' },
      { type: 'file.open', path: 'src/main.ts' },
      null,
    ]), 4);

    expect(actions).to.have.length(1);
    expect(actions[0].slideIndex).to.equal(4);
    expect(warnings).to.have.length(3);
  });

  it('returns nothing when onEnter is absent or not a list', () => {
    expect(buildOnEnterActions(undefined, 0)).to.deep.equal({ actions: [], warnings: [] });
    expect(buildOnEnterActions({}, 0)).to.deep.equal({ actions: [], warnings: [] });
    expect(buildOnEnterActions(frontmatter('oops'), 0)).to.deep.equal({ actions: [], warnings: [] });
    expect(buildOnEnterActions(frontmatter({ type: 'file.open' }), 0))
      .to.deep.equal({ actions: [], warnings: [] });
  });
});

describe('parseSlides — onEnter actions', () => {
  it('builds actions from a frontmatter-only block above a slide', () => {
    const deck = [
      '# Intro',
      'body',
      '---',
      'onEnter:',
      '  - type: editor.highlight',
      '    path: examples/demo.deck.md',
      '    lines: 22-46',
      '---',
      '',
      '# Target slide',
      'body',
    ].join('\n');

    const slides = parseSlides(deck);
    const target = slides.find((s) => s.content.includes('Target slide'));
    expect(target, 'target slide').to.exist;
    expect(target!.onEnterActions).to.have.length(1);
    expect(target!.onEnterActions[0].type).to.equal('editor.highlight');
    expect(target!.onEnterActions[0].params).to.deep.equal({
      path: 'examples/demo.deck.md',
      lines: '22-46',
    });
    expect(target!.onEnterActions[0].slideIndex).to.equal(target!.index);
  });

  it('builds actions from slide frontmatter and reports nothing for slides without it', () => {
    const deck = [
      '# One',
      'body',
      '<!-- slide -->',
      '---',
      'onEnter:',
      '  - type: vscode.command',
      '    id: deckPilot.chooseAppearance',
      '---',
      '# Two',
      'body',
    ].join('\n');

    const slides = parseSlides(deck);
    const withActions = slides.filter((s) => s.onEnterActions.length > 0);
    expect(withActions).to.have.length(1);
    expect(withActions[0].onEnterActions[0].params).to.deep.equal({
      id: 'deckPilot.chooseAppearance',
    });
  });

  it('surfaces a parse warning for unusable entries', () => {
    const deck = [
      '# One',
      '---',
      'onEnter:',
      '  - type: nope.nope',
      '---',
      'body',
    ].join('\n');

    const slides = parseSlides(deck);
    expect(slides.length).to.be.greaterThan(0);
    expect(slides.every((s) => s.onEnterActions.length === 0)).to.equal(true);
    expect(getLastParseWarnings().some((w) => w.includes('onEnter'))).to.equal(true);
  });
});
