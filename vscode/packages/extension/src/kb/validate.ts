import { type Settings, KbServers, parseCommandPrefix } from '@acadus/core';

/** The settings the knowledge base connection reads, as `Settings` gives them. */
type KbSettingsReader = Pick<Settings, 'get'>;

/**
 * What is wrong with the knowledge base settings, in the words of the Kotlin settings page (parity item KB-37).
 * VS Code has no apply hook, so this runs when a setting changes and before a command that needs the connection.
 * The first problem is the one to show; none means the settings are usable.
 */
export function kbSettingsProblems(settings: KbSettingsReader): string[] {
  const problems: string[] = [];
  const connection = settings.get('acadus.knowledgeBase.connection');
  const address = settings.get('acadus.knowledgeBase.serverUrl').trim();
  const slug = settings.get('acadus.knowledgeBase.serverSlug').trim();
  if (
    connection === 'command' &&
    parseCommandPrefix(settings.get('acadus.knowledgeBase.command')).length === 0
  ) {
    problems.push(
      'A command connection needs the command prefix, for example docker exec -i NAME.',
    );
  }
  // A non-blank address is checked whatever the connection, so a mistake shows before it is used.
  if (address !== '') {
    const problem = KbServers.problem(address);
    if (problem !== undefined) problems.push(problem);
  }
  if (connection === 'server') {
    if (address === '')
      problems.push("Enter the server's address, for example https://kb.example.org.");
    if (slug === '') problems.push("A server connection needs the knowledge base's slug.");
    else if (!/^[a-z0-9][a-z0-9-]*$/.test(slug)) {
      problems.push(
        `'${slug}' is not a knowledge base slug: use lower-case letters, digits and dashes.`,
      );
    }
  }
  if (!(settings.get('acadus.knowledgeBase.budgetUsd') > 0))
    problems.push('Enter an amount above 0.');
  return problems;
}
