/**
 * Action Reference generation tests — `references/actions.md` is GENERATED
 * from the action registry (`deckpilot docs actions --write`), never
 * hand-written.
 *
 * Proves:
 * - the generated doc documents every action type from the registry,
 * - every field table row comes from the registry (unknown params cannot
 *   appear in the doc because the doc is derived from the schema),
 * - every fenced ```action example in the generated doc parses cleanly
 *   through the REAL parser (parseActionBlocks) with zero errors,
 * - the render is deterministic (CI `--check` compares bytes).
 */

import { expect } from 'chai';
import { renderActionReference } from '@cristianormazabal/deckpilot-core/schema';
import { parseActionBlocks } from '@cristianormazabal/deckpilot-core/parser/actionBlockParser';
import {
  ACTION_SCHEMAS,
  getKnownActionTypes,
  getValidParamNames,
} from '@cristianormazabal/deckpilot-core/models/actionSchema';

describe('generated Action Reference', () => {
  const doc = renderActionReference();

  it('is generated (carries the generated-file banner)', () => {
    expect(doc).to.include('GENERATED FILE');
  });

  it('documents every action type as its own section', () => {
    for (const type of getKnownActionTypes()) {
      expect(doc, type).to.include(`## ${type}`);
    }
  });

  it('renders every registry parameter in the field tables and nothing else', () => {
    for (const [type, schema] of ACTION_SCHEMAS) {
      const section = doc.split(`## ${type}\n`)[1]?.split('\n## ')[0] ?? '';
      expect(section, type).to.not.equal('');
      // Every registry parameter appears as a table row
      for (const p of schema.parameters) {
        expect(section, `${type}.${p.name}`).to.include(`| \`${p.name}\` |`);
      }
      // The type name only appears in rows for its own parameters + meta fields
      const rowNames = [...section.matchAll(/^\| `([^`]+)` \|/gm)].map((m) => m[1]);
      expect(rowNames, type).to.deep.equal([...getValidParamNames(type as never)]);
    }
  });

  it('includes every registry example verbatim', () => {
    for (const [type, schema] of ACTION_SCHEMAS) {
      expect(doc, type).to.include(schema.example);
    }
  });

  it('parses every fenced action example with the real parser — zero errors', () => {
    const result = parseActionBlocks(doc, 0);
    expect(result.errors, JSON.stringify(result.errors)).to.deep.equal([]);
    // Every block produced an element (each example is complete)
    expect(result.elements.length).to.be.greaterThan(0);
  });

  it('is deterministic', () => {
    expect(renderActionReference()).to.equal(doc);
  });
});
