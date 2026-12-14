/**
 * Machine-readable exports of the action schema registry.
 *
 * `ACTION_SCHEMAS` (models/actionSchema.ts) is the single source of truth for
 * every action type: field names, types, required/optional, defaults and trust
 * level. This module renders that registry into two stable, machine-readable
 * shapes:
 *
 * - `buildActionRegistryJson()` — the registry itself as plain JSON
 *   (consumed by `deckpilot schema actions --json` and checked in at
 *   `schemas/action-registry.json`).
 * - `buildActionJsonSchema()` — a JSON Schema (draft-07) document describing a
 *   single action mapping (consumed by editors via YAML language-server schema
 *   injection and checked in at `schemas/action.schema.json`).
 *
 * Both are deterministic: same registry → byte-identical output.
 */

import {
  ACTION_SCHEMAS,
  COMMON_ACTION_FIELDS,
  AUTO_RECORD_OPTIONS,
  ActionParameterSchema,
} from '../models/actionSchema';

/** JSON-serializable registry shape (mirrors ActionSchema). */
export interface ActionRegistryJson {
  /** Registry format version (bumped when the export shape changes). */
  formatVersion: number;
  /** Source-of-truth module, for provenance. */
  source: string;
  actions: Array<{
    type: string;
    description: string;
    requiresTrust: boolean;
    parameters: Array<{
      name: string;
      type: string;
      required: boolean;
      default?: string | number | boolean;
      enum?: string[];
      description: string;
    }>;
    example: string;
  }>;
}

/** JSON Schema (draft-07) node. */
export interface JsonSchemaNode {
  [key: string]: unknown;
}

function parameterJson(p: ActionParameterSchema): ActionRegistryJson['actions'][number]['parameters'][number] {
  const out: ActionRegistryJson['actions'][number]['parameters'][number] = {
    name: p.name,
    type: p.type,
    required: p.required,
    description: p.description,
  };
  if (p.default !== undefined) {
    out.default = p.default;
  }
  if (p.enum !== undefined) {
    out.enum = [...p.enum];
  }
  return out;
}

/**
 * Render the action registry as plain JSON data.
 * This is what `deckpilot schema actions --json` prints.
 */
export function buildActionRegistryJson(): ActionRegistryJson {
  return {
    formatVersion: 1,
    source: 'packages/core/src/models/actionSchema.ts',
    actions: Array.from(ACTION_SCHEMAS.values()).map((schema) => ({
      type: schema.type,
      description: schema.description,
      requiresTrust: schema.requiresTrust,
      parameters: schema.parameters.map(parameterJson),
      example: schema.example,
    })),
  };
}

function parameterJsonSchema(p: ActionParameterSchema): JsonSchemaNode {
  const node: JsonSchemaNode = {
    description: p.description,
  };
  switch (p.type) {
    case 'string':
      node.type = 'string';
      break;
    case 'number':
      node.type = 'number';
      break;
    case 'boolean':
      node.type = 'boolean';
      break;
    case 'array':
      node.type = 'array';
      break;
    case 'object':
      node.type = 'object';
      break;
  }
  if (p.enum) {
    node.enum = [...p.enum];
  }
  if (p.default !== undefined) {
    node.default = p.default;
  }
  if (p.name === 'autoRecord' && p.type === 'object') {
    // Recording-metadata object: validate its options strictly too.
    node.properties = Object.fromEntries(
      AUTO_RECORD_OPTIONS.map((o) => [o.name, parameterJsonSchema({ ...o, required: false })]),
    );
    node.additionalProperties = false;
  }
  return node;
}

/**
 * Render a JSON Schema (draft-07) document for a single action mapping.
 *
 * The schema is a `oneOf` over the per-type object schemas. Each variant sets
 * `additionalProperties: false`, so the schema rejects parameters the parser
 * does not accept — the same strictness the diagnostics enforce.
 */
export function buildActionJsonSchema(): JsonSchemaNode {
  const commonProperties: Record<string, JsonSchemaNode> = {};
  for (const field of COMMON_ACTION_FIELDS) {
    commonProperties[field.name] = parameterJsonSchema({
      ...field,
      required: false,
    });
  }

  const variants: JsonSchemaNode[] = Array.from(ACTION_SCHEMAS.values()).map((schema) => {
    const properties: Record<string, JsonSchemaNode> = {
      type: {
        type: 'string',
        const: schema.type,
        description: `Action type: ${schema.type}.`,
      },
    };
    for (const p of schema.parameters) {
      properties[p.name] = parameterJsonSchema(p);
    }
    Object.assign(properties, commonProperties);

    const required = ['type', ...schema.parameters.filter((p) => p.required).map((p) => p.name)];

    return {
      type: 'object',
      title: schema.type,
      description: `${schema.description}${schema.requiresTrust ? ' Requires Workspace Trust.' : ''}`,
      properties,
      required,
      additionalProperties: false,
    };
  });

  return {
    $schema: 'http://json-schema.org/draft-07/schema#',
    $id: 'https://deckpilot.dev/schemas/action.schema.json',
    title: 'Deckpilot action',
    description:
      'A single Deckpilot action mapping as it appears inside a fenced ```action block ' +
      'or a sequence step. Generated from the @cristianormazabal/deckpilot-core action registry — ' +
      'do not edit by hand; run `deckpilot schema actions --write`.',
    oneOf: variants,
  };
}
