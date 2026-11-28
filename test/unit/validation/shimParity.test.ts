/**
 * Preflight move parity — the preflight validators were moved from
 * `packages/extension/src/validation` into `@deckpilot/core/validation` so the
 * VS Code `Deckpilot: Validate Deck` command and the headless
 * `deckpilot validate` CLI run the EXACT same checks. The historical import
 * paths remain as one-line re-export shims (same pattern as the
 * `@deckpilot/language` extraction); these tests prove the shims cannot drift
 * from the implementations.
 */

import { expect } from 'chai';

import * as coreValidation from '@deckpilot/core/validation';
import * as corePreflight from '@deckpilot/core/validation/preflightValidator';
import * as coreTypes from '@deckpilot/core/validation/types';
import * as coreEnvRule from '@deckpilot/core/validation/envRuleValidator';
import * as corePlatform from '@deckpilot/core/actions/platformResolver';

import * as shimValidation from '../../../packages/extension/src/validation';
import * as shimPreflight from '../../../packages/extension/src/validation/preflightValidator';
import * as shimTypes from '../../../packages/extension/src/validation/types';
import * as shimEnvRule from '../../../packages/extension/src/validation/envRuleValidator';
import * as shimPlatform from '../../../packages/extension/src/actions/platformResolver';

describe('preflight move — extension shims re-export core implementations', () => {
  it('PreflightValidator is the same class through both paths', () => {
    expect(shimPreflight.PreflightValidator).to.equal(corePreflight.PreflightValidator);
    expect(shimValidation.PreflightValidator).to.equal(coreValidation.PreflightValidator);
  });

  it('EnvRuleValidator is the same class through both paths', () => {
    expect(shimEnvRule.EnvRuleValidator).to.equal(coreEnvRule.EnvRuleValidator);
  });

  it('PlatformResolver is the same class through both paths', () => {
    expect(shimPlatform.PlatformResolver).to.equal(corePlatform.PlatformResolver);
    expect(shimPlatform.isPlatformCommandMap).to.equal(corePlatform.isPlatformCommandMap);
  });

  it('the shared line resolver is exported from core', () => {
    expect(coreValidation.resolveIssueLine).to.be.a('function');
  });

  it('type modules re-export the same surface', () => {
    expect(Object.keys(shimTypes).sort()).to.deep.equal(Object.keys(coreTypes).sort());
    expect(Object.keys(shimValidation).sort()).to.deep.equal(Object.keys(coreValidation).sort());
  });
});
