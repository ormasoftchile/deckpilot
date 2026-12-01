/**
 * Reference completeness — the deckpilot-authoring skill claims its
 * references are complete and forbids agents from reading the source.
 * This test makes that claim machine-checked: every authoring-surface field
 * declared in the core models must appear in the skill references, so an
 * undocumented feature (like `listFragmentMode` was) can never ship again.
 *
 * Source-derived: field names are extracted from the model interfaces at
 * test time — adding a field to DeckMetadata without documenting it fails CI.
 */

import { expect } from 'chai';
import * as fs from 'fs';
import * as path from 'path';
import { repoRoot } from '../helpers/repoRoot';

const REPO = repoRoot();
const MODELS = [
  'packages/core/src/models/deck.ts',
  'packages/core/src/models/slide.ts',
  'packages/core/src/models/sidecar.ts',
  'packages/core/src/models/deckItem.ts',
  'packages/core/src/models/env.ts',
];
const REFERENCES = [
  'resources/skills/deckpilot-authoring/references/format.md',
  'resources/skills/deckpilot-authoring/references/sidecar.md',
  'resources/skills/deckpilot-authoring/references/actions.md',
];

/** Property names declared in `export interface <name> { … }`. */
function interfaceFields(source: string, name: string): string[] {
  const match = new RegExp(`export interface ${name}\\s*\\{([\\s\\S]*?)\\n\\}`).exec(source);
  if (!match) {
    return [];
  }
  const fields: string[] = [];
  const propPattern = /^\s{2}([A-Za-z_][A-Za-z0-9_]*)\??\s*:/gm;
  let m: RegExpExecArray | null;
  while ((m = propPattern.exec(match[1])) !== null) {
    if (m[1] !== 'constructor') {
      fields.push(m[1]);
    }
  }
  return fields;
}

/** String-literal values of authoring-surface `export type X = 'a' | 'b';`
 *  unions (runtime unions like deck states are not documentation surface). */
const AUTHORING_UNIONS = ['ListFragmentMode', 'ToolbarButton', 'VideoAudioPolicy'];

function unionValues(source: string): string[] {
  const values: string[] = [];
  for (const name of AUTHORING_UNIONS) {
    const unionPattern = new RegExp(`export type ${name}\\s*=\\s*([^;]+);`, 'g');
    let m: RegExpExecArray | null;
    while ((m = unionPattern.exec(source)) !== null) {
      for (const lit of m[1].matchAll(/'([^']+)'/g)) {
        values.push(lit[1]);
      }
    }
  }
  return values;
}

const INTERFACES = [
  'DeckMetadata',
  'PresentationOptions',
  'SlideFrontmatter',
  'HeadingPreferences',
  'SidecarDeck',
  'SidecarSlide',
  'SidecarItem',
  'SidecarRecording',
  'SidecarCue',
  'VideoItemSpec',
  'EnvDeclaration',
];

describe('authoring references are complete (source-derived)', () => {
  const referencesText = REFERENCES
    .map((p) => fs.readFileSync(path.join(REPO, p), 'utf-8'))
    .join('\n');

  const documented = (name: string): boolean =>
    new RegExp(`\\b${name.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\$&')}\\b`).test(referencesText);

  for (const modelPath of MODELS) {
    const source = fs.readFileSync(path.join(REPO, modelPath), 'utf-8');
    const model = path.basename(modelPath, '.ts');

    for (const iface of INTERFACES) {
      const fields = interfaceFields(source, iface);
      if (fields.length === 0) {
        continue;
      }
      it(`${model}.${iface}: every field is documented in the references`, () => {
        const missing = fields.filter((f) => !documented(f));
        expect(missing, `undocumented fields of ${iface} — the authoring skill forbids reading the source, so agents cannot discover these`).to.deep.equal([]);
      });
    }

    const unions = unionValues(source);
    if (unions.length > 0) {
      it(`${model}: every string-union value is documented in the references`, () => {
        const missing = unions.filter((v) => !documented(v));
        expect(missing, `undocumented enum values in ${model}`).to.deep.equal([]);
      });
    }
  }
});
