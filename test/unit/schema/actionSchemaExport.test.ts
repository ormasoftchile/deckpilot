/**
 * Action schema export tests — the machine-readable registry is the SINGLE
 * source of truth (`deckpilot schema actions --json`, checked-in JSON Schema).
 *
 * Proves:
 * - the registry JSON mirrors ACTION_SCHEMAS exactly (names, types, required,
 *   defaults, trust level, examples),
 * - the JSON Schema rejects unknown parameters (additionalProperties: false)
 *   and requires the same fields the parser requires,
 * - both exports are deterministic.
 */

import { expect } from 'chai';
import {
  buildActionRegistryJson,
  buildActionJsonSchema,
} from '@cristianormazabal/deckpilot-core/schema';
import {
  ACTION_SCHEMAS,
  getKnownActionTypes,
  getAcceptedParamNames,
} from '@cristianormazabal/deckpilot-core/models/actionSchema';

describe('action schema export — registry JSON', () => {
  it('contains exactly the action types of the registry', () => {
    const json = buildActionRegistryJson();
    expect(json.actions.map((a) => a.type)).to.deep.equal(getKnownActionTypes());
  });

  it('mirrors every parameter definition (name, type, required, default)', () => {
    const json = buildActionRegistryJson();
    for (const action of json.actions) {
      const schema = ACTION_SCHEMAS.get(action.type as never);
      expect(schema, action.type).to.not.equal(undefined);
      expect(action.parameters.map((p) => p.name)).to.deep.equal(
        schema!.parameters.map((p) => p.name),
      );
      for (let i = 0; i < action.parameters.length; i++) {
        const exported = action.parameters[i];
        const source = schema!.parameters[i];
        expect(exported.type, `${action.type}.${exported.name}.type`).to.equal(source.type);
        expect(exported.required, `${action.type}.${exported.name}.required`).to.equal(source.required);
        expect(exported.default, `${action.type}.${exported.name}.default`).to.equal(source.default);
        expect(exported.description, `${action.type}.${exported.name}.description`).to.equal(source.description);
      }
      expect(action.requiresTrust).to.equal(schema!.requiresTrust);
    }
  });

  it('carries a minimal example for every action type', () => {
    for (const action of buildActionRegistryJson().actions) {
      expect(action.example, action.type).to.be.a('string').and.not.be.empty;
      expect(action.example, action.type).to.include(`type: ${action.type}`);
    }
  });

  it('is deterministic', () => {
    expect(buildActionRegistryJson()).to.deep.equal(buildActionRegistryJson());
  });
});

describe('action schema export — JSON Schema', () => {
  it('defines one object variant per action type', () => {
    const schema = buildActionJsonSchema() as { oneOf: Array<{ title: string }> };
    expect(schema.oneOf.map((v) => v.title)).to.deep.equal(getKnownActionTypes());
  });

  it('rejects unknown parameters in every variant (additionalProperties: false)', () => {
    const schema = buildActionJsonSchema() as {
      oneOf: Array<{ properties: Record<string, unknown>; additionalProperties: boolean }>;
    };
    for (const variant of schema.oneOf) {
      expect(variant.additionalProperties).to.equal(false);
    }
  });

  it('requires type plus the required parameters for vscode.command', () => {
    const schema = buildActionJsonSchema() as {
      oneOf: Array<{
        title: string;
        properties: Record<string, { const?: string; type?: string }>;
        required: string[];
      }>;
    };
    const variant = schema.oneOf.find((v) => v.title === 'vscode.command');
    expect(variant).to.not.equal(undefined);
    expect(variant!.required).to.deep.equal(['type', 'id']);
    expect(variant!.properties['id'].type).to.equal('string');
    expect(variant!.properties['command']).to.equal(undefined);
    expect(variant!.properties['type'].const).to.equal('vscode.command');
  });

  it('exposes defaults in the JSON Schema properties', () => {
    const schema = buildActionJsonSchema() as {
      oneOf: Array<{ title: string; properties: Record<string, { default?: unknown }> }>;
    };
    const variant = schema.oneOf.find((v) => v.title === 'terminal.run');
    expect(variant!.properties['timeout'].default).to.equal(30000);
  });

  it('describes the autoRecord options strictly on every variant', () => {
    const schema = buildActionJsonSchema() as {
      oneOf: Array<{
        properties: Record<string, {
          type?: string;
          properties?: Record<string, unknown>;
          additionalProperties?: boolean;
        }>;
      }>;
    };
    for (const variant of schema.oneOf) {
      const autoRecord = variant.properties['autoRecord'];
      expect(autoRecord, 'autoRecord accepted everywhere').to.not.equal(undefined);
      expect(autoRecord.type).to.equal('object');
      expect(autoRecord.additionalProperties).to.equal(false);
      expect(Object.keys(autoRecord.properties ?? {})).to.deep.equal(['skip', 'returnToDeck', 'viewMs', 'cue']);
    }
  });

  it('is deterministic', () => {
    expect(buildActionJsonSchema()).to.deep.equal(buildActionJsonSchema());
  });
});

describe('accepted parameter names', () => {
  it('lists schema parameters plus the universal label/showCommand fields', () => {
    expect(getAcceptedParamNames('vscode.command' as never)).to.deep.equal([
      'id',
      'args',
      'label',
      'showCommand',
    ]);
  });
});
