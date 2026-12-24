import type { SetupCatalogue, SetupFeature } from '@acadus/core';
import features from '../../../core/resources/setup/features.json' with { type: 'json' };

export interface WalkthroughStep {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  /** File under `media/walkthrough/`. */
  readonly markdown: string;
  readonly completionEvents: readonly string[];
}

export const WALKTHROUGH_ID = 'acadus.getStarted';

/** The list of features that every surface shows. */
const CATALOGUE = features as SetupCatalogue;

/** A link that starts `feature`, in a sentence, so VS Code draws a link and no button. */
function line(feature: SetupFeature): string {
  const args = encodeURIComponent(JSON.stringify([feature.id]));
  return `[${feature.title}](command:acadus.setup?${args}). ${feature.summary}`;
}

/** The lines of the features of `group`, in the order of the list. */
function lines(group: SetupFeature['group']): string {
  return CATALOGUE.features
    .filter((feature) => feature.group === group)
    .map(line)
    .join('\n');
}

/**
 * The Get Started walkthrough: the question of the Overview, then the other features. The steps only offer
 * choices, so there is nothing to finish, and a step is ticked once it was read. VS Code opens the walkthrough
 * after the extension was installed; the extension never opens it.
 */
export const WALKTHROUGH_STEPS: readonly WalkthroughStep[] = [
  {
    id: 'acadus.step.start',
    title: CATALOGUE.question,
    description: `${CATALOGUE.hint}\n${lines('job')}`,
    markdown: 'media/walkthrough/start.md',
    completionEvents: ['onStepSelected'],
  },
  {
    id: 'acadus.step.more',
    title: CATALOGUE.alsoAvailable,
    description: lines('more'),
    markdown: 'media/walkthrough/more.md',
    completionEvents: ['onStepSelected'],
  },
];
