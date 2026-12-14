/**
 * Action link parser tests — `[label](action:type?params)` links follow the
 * SAME schema registry as fenced blocks (single source of truth).
 */

import { expect } from 'chai';
import {
  parseActionLinks,
  parseActionUri,
  findActionLinks,
} from '@cristianormazabal/deckpilot-core/parser/actionLinkParser';

describe('findActionLinks', () => {
  it('locates links with line, column and per-key offsets', () => {
    const content = 'Intro\n[Open](action:file.open?path=src/main.ts&line=42)\nEnd';
    const links = findActionLinks(content);
    expect(links).to.have.length(1);
    const link = links[0];
    expect(link.label).to.equal('Open');
    expect(link.type).to.equal('file.open');
    expect(link.line).to.equal(2);
    expect(link.column).to.equal(1);
    expect(link.params.map((p) => p.key)).to.deep.equal(['path', 'line']);
    // Key offsets point at the raw keys in the content
    for (const p of link.params) {
      expect(content.slice(p.keyStart, p.keyEnd)).to.equal(p.key);
    }
  });
});

describe('parseActionLinks', () => {
  it('accepts every action type from the schema registry (including validate.*)', () => {
    // The old hard-coded type list silently dropped validate.* links.
    const content = [
      '[a](action:validate.fileExists?path=package.json)',
      '[b](action:validate.port?port=3000)',
      '[c](action:validate.command?command=docker)',
      '[d](action:wait.condition?condition=port.open&port=3000)',
    ].join('\n');
    const elements = parseActionLinks(content, 0);
    expect(elements.map((e) => e.action.type)).to.deep.equal([
      'validate.fileExists',
      'validate.port',
      'validate.command',
      'wait.condition',
    ]);
  });

  it('still drops unknown action types', () => {
    const elements = parseActionLinks('[x](action:bogus.action?path=a)', 0);
    expect(elements).to.have.length(0);
  });

  it('parses typed values from the query string', () => {
    const elements = parseActionLinks('[t](action:terminal.run?command=make&background=true&timeout=500)', 0);
    expect(elements).to.have.length(1);
    expect(elements[0].action.params.command).to.equal('make');
    expect(elements[0].action.params.background).to.equal(true);
    expect(elements[0].action.params.timeout).to.equal(500);
  });
});

describe('parseActionUri', () => {
  it('resolves registry types and rejects unknown ones', () => {
    expect(parseActionUri('action:file.open?path=a')?.type).to.equal('file.open');
    expect(parseActionUri('action:validate.port?port=1')).to.not.equal(null);
    expect(parseActionUri('action:nope.nope?a=1')).to.equal(null);
    expect(parseActionUri('not:an?action')).to.equal(null);
  });
});
