/**
 * PlatformResolver — re-export shim.
 *
 * The implementation now lives in `@deckpilot/core/actions/platformResolver`
 * so preflight validation (in core) and the action executors share ONE
 * resolver. This file preserves the historical import path used by the
 * executors and unit tests. No behavior changes — the class is identical.
 */

export * from '@deckpilot/core/actions/platformResolver';
