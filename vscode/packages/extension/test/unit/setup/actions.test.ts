import type { FeatureState, SetupCatalogue } from '@acadus/core';
import { describe, expect, it } from 'vitest';
import features from '../../../../core/resources/setup/features.json' with { type: 'json' };
import { featureAction } from '../../../src/setup/actions';

const catalogue = features as SetupCatalogue;
const feature = (id: string) => catalogue.features.find((each) => each.id === id)!;
const needs = (fact: keyof SetupCatalogue['needs']): FeatureState => ({
  kind: 'needs',
  fact,
  need: catalogue.needs[fact]!,
});

describe('featureAction', () => {
  it('starts a feature that is ready and opens one that is in use', () => {
    expect(featureAction(feature('papers'), { kind: 'ready' })?.command).toBe(
      'acadus.knowledgeBase.setUp',
    );
    expect(featureAction(feature('papers'), { kind: 'in_use' })?.command).toBe(
      'acadus.knowledgeBase.open',
    );
  });

  it('gets what is missing, or nothing when only the person can add it', () => {
    expect(featureAction(feature('rules'), needs('project'))?.command).toBe(
      'acadus.initializeProject',
    );
    // The feature offers to install its own tool.
    expect(featureAction(feature('experiments'), needs('acadus-exp'))?.command).toBe(
      'acadus.setup.experiments',
    );
    expect(featureAction(feature('references'), needs('bibliography'))).toBeUndefined();
  });
});
