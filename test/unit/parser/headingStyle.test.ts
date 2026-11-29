/**
 * Heading style — `heading:` frontmatter preferences → data attributes on
 * slide titles (h1/h2), resolved at parse time so every render stack shares
 * the same look.
 */

import { expect } from 'chai';
import {
  annotateHeadingStyle,
  resolveHeadingPreferences,
} from '../../../packages/core/src/parser/headingStyle';
import { parseDeck } from '../../../packages/core/src/parser/deckParser';

describe('annotateHeadingStyle', () => {
  it('is a no-op when nothing is set (base CSS look applies)', () => {
    const html = '<h2>Title</h2><p>Body</p>';
    expect(annotateHeadingStyle(html, {})).to.equal(html);
  });

  it('annotates h1 and h2 but never h3+ sub-headings', () => {
    const html = '<h1>One</h1><h2>Two</h2><h3>Three</h3>';
    const out = annotateHeadingStyle(html, { align: 'left', rule: false });
    expect(out).to.equal(
      '<h1 data-heading-align="left" data-heading-rule="off">One</h1>' +
      '<h2 data-heading-align="left" data-heading-rule="off">Two</h2>' +
      '<h3>Three</h3>',
    );
  });

  it('preserves existing heading attributes', () => {
    const html = '<h2 class="fragment" data-fragment="1">Two</h2>';
    const out = annotateHeadingStyle(html, { rule: true });
    expect(out).to.equal('<h2 class="fragment" data-fragment="1" data-heading-rule="on">Two</h2>');
  });

  it('emits only the set properties', () => {
    expect(annotateHeadingStyle('<h2>x</h2>', { align: 'center' })).to.equal(
      '<h2 data-heading-align="center">x</h2>',
    );
    expect(annotateHeadingStyle('<h2>x</h2>', { rule: false })).to.equal(
      '<h2 data-heading-rule="off">x</h2>',
    );
  });
});

describe('resolveHeadingPreferences', () => {
  it('slide wins over deck, per property', () => {
    expect(resolveHeadingPreferences({ align: 'left', rule: true }, { align: 'center' }))
      .to.deep.equal({ align: 'center', rule: true });
    expect(resolveHeadingPreferences(undefined, undefined)).to.deep.equal({});
    expect(resolveHeadingPreferences({ align: 'left' }, undefined)).to.deep.equal({ align: 'left' });
  });
});

describe('heading: frontmatter threading', () => {
  it('annotates slides from deck frontmatter', async () => {
    const result = await parseDeck(
      '---\nheading:\n  align: left\n  rule: false\n---\n# Title\n\nBody.\n',
      '/tmp/heading.deck.md',
    );
    expect(result.error).to.be.undefined;
    const html = result.deck!.slides[0].html;
    expect(html).to.include('data-heading-align="left"');
    expect(html).to.include('data-heading-rule="off"');
  });

  it('slide frontmatter overrides the deck', async () => {
    const result = await parseDeck(
      '---\nslideBreak: marker\nheading:\n  align: left\n---\n# First\n\nBody.\n' +
      '\n<!-- slide -->\n' +
      '---\nheading:\n  align: center\n---\n# Second\n\nBody.\n',
      '/tmp/heading2.deck.md',
    );
    expect(result.error).to.be.undefined;
    const slides = result.deck!.slides;
    expect(slides.length).to.be.at.least(2);
    expect(slides[0].html).to.include('data-heading-align="left"');
    expect(slides[slides.length - 1].html).to.include('data-heading-align="center"');
  });

  it('leaves headings unannotated without the property', async () => {
    const result = await parseDeck('# Plain\n\nBody.\n', '/tmp/heading3.deck.md');
    expect(result.deck!.slides[0].html).to.not.include('data-heading');
  });
});
