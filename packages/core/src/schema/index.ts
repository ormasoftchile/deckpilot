/**
 * Schema export module — machine-readable views of the action registry
 * and the generated Action Reference doc.
 */

export {
  buildActionRegistryJson,
  buildActionJsonSchema,
  type ActionRegistryJson,
  type JsonSchemaNode,
} from './jsonSchema';

export { renderActionReference, ACTION_REFERENCE_PATH } from './actionReference';
