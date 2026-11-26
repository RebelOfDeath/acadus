import { dollars, type KnowledgeBasePlan, type UpstreamPull } from '@acadus/core';

/** The title every knowledge base command reports under (parity item XC-19). */
export const KB_TITLE = 'Literature Knowledge Base';

export const OPEN_ACTION_LABEL = 'Open Knowledge Base';

/** The text of the confirmation before a paid run: what acadus-kb planned and what it may cost. */
export function planDetails(plan: KnowledgeBasePlan, budget: number): string {
  return [
    `Papers to add: ${plan.papers}`,
    `Cards to compute: ${plan.cards}`,
    `Estimated cost: ${dollars(plan.estimatedCostUsd)} (this run stops starting model calls at ${dollars(budget)})`,
  ].join('\n');
}

/** Nothing to do: no paper, no card and no cost. */
export function isEmptyPlan(plan: KnowledgeBasePlan): boolean {
  return plan.papers === 0 && plan.cards === 0 && plan.estimatedCostUsd === 0;
}

/** One line per subscription: `name: status (reason)`. */
export function pullSummary(pulls: readonly UpstreamPull[]): string {
  return pulls
    .map((pull) => `${pull.name}: ${pull.status}${pull.reason ? ` (${pull.reason})` : ''}`)
    .join('\n');
}

export const NO_SUBSCRIPTIONS_TEXT =
  'No shared knowledge bases are subscribed. Run Update Knowledge Base Subscriptions to subscribe.';

export function commandConnectionText(description: string): string {
  return (
    `This project reaches its knowledge base through a command (${description}). The editor tab needs a web server ` +
    'on this machine, which a command connection does not start. Sync, add, pull, and the agent tools work; to browse, ' +
    'open the web UI the container publishes in your browser, or switch to a local folder in Settings.'
  );
}

export const SET_UP_INTRO =
  'Start a knowledge base of the papers behind this project. acadus-kb turns them into a graph of concepts, claims, and open challenges that you can browse in an editor tab and that agents in this project can query.';

/** Files the Add command takes: local `.pdf` and `.bib` files, in any case. */
export function isKnowledgeBaseFile(fileName: string): boolean {
  return /\.(pdf|bib)$/i.test(fileName);
}

/** A hosted knowledge base row of the chooser. */
export function hostedLabel(name: string, url: string): string {
  return `${name} (${url})`;
}

/** The idea an acadus-kb route names: `x/ideation/idea/<id>`; nothing for any other route. */
export const IDEA_ID_PATTERN = /idea-[a-z0-9-]+-[a-z2-7]{6}/;

export function ideaIdOfHash(hash: string): string | undefined {
  const match = /#\/x\/ideation\/idea\/(idea-[a-z0-9-]+-[a-z2-7]{6})(?![a-z0-9-])/.exec(hash);
  return match?.[1];
}
