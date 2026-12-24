import { restrictedConfigurationKeys, toConfigurationProperties } from '@acadus/core';
import { COMMANDS } from './commands';
import { type Fragment, mergeFragments } from './fragments';
import { KEYBINDINGS } from './keybindings';
import { MENUS, SUBMENUS } from './menus';
import { VIEW_CONTAINER_ID, VIEWS, VIEWS_WELCOME } from './views';
import { WALKTHROUGH_ID, WALKTHROUGH_STEPS } from './walkthrough';

type Json = Record<string, unknown>;

/** Order and titles of the settings sections in the Settings editor (parity item SET-25). */
const CONFIGURATION_SECTIONS: readonly { title: string; prefix: string; order: number }[] = [
  { title: 'Manuscript', prefix: 'acadus.manuscript.', order: 1 },
  { title: 'Runner', prefix: 'acadus.runner.', order: 2 },
  { title: 'Execution', prefix: 'acadus.execution.', order: 3 },
  { title: 'Execution', prefix: 'acadus.autoRegen.', order: 3 },
  { title: 'LaTeX', prefix: 'acadus.latex.', order: 4 },
  { title: 'AI Rewrite', prefix: 'acadus.ai.', order: 5 },
  { title: 'Text Rules', prefix: 'acadus.rules.', order: 5 },
  { title: 'Agents', prefix: 'acadus.agents.', order: 6 },
  { title: 'Implementation', prefix: 'acadus.implementation.', order: 7 },
  { title: 'Languages', prefix: 'acadus.languages.', order: 8 },
  { title: 'Overleaf Sync', prefix: 'acadus.overleaf.', order: 9 },
  { title: 'Zotero Library', prefix: 'acadus.zotero.', order: 10 },
  { title: 'Literature Knowledge Base', prefix: 'acadus.knowledgeBase.', order: 11 },
  { title: 'Agent Tools', prefix: 'acadus.mcp.', order: 12 },
];

/**
 * One configuration section per settings group. The order is the Kotlin settings page's, except that the
 * settings most projects need (runner, execution, LaTeX) come before the agent implementation jobs.
 */
function configuration(): Json[] {
  const properties = toConfigurationProperties();
  const sections = new Map<string, { title: string; order: number; properties: Json }>();
  for (const [key, property] of Object.entries(properties)) {
    const group = CONFIGURATION_SECTIONS.find((section) => key.startsWith(section.prefix));
    if (!group) throw new Error(`Setting ${key} belongs to no settings section.`);
    const section = sections.get(group.title) ?? {
      title: group.title,
      order: group.order,
      properties: {},
    };
    section.properties[key] = property;
    sections.set(group.title, section);
  }
  return [...sections.values()]
    .sort((a, b) => a.order - b.order)
    .map((section) => ({
      id: `acadus.${section.title.toLowerCase().replaceAll(' ', '-')}`,
      title: section.title,
      order: section.order,
      properties: section.properties,
    }));
}

function menus(): Json {
  const out: Json = {};
  for (const [menu, items] of Object.entries(MENUS)) {
    out[menu] = items.map((item) => ({
      ...(item.command ? { command: item.command } : {}),
      ...(item.submenu ? { submenu: item.submenu } : {}),
      ...(item.when ? { when: item.when } : {}),
      ...(item.group ? { group: item.group } : {}),
    }));
  }
  return out;
}

/** Everything under `contributes` in package.json. */
export function generateContributes(): Json {
  return {
    configuration: configuration(),
    commands: COMMANDS.map((spec) => ({
      command: spec.id,
      title: spec.title,
      category: 'Acadus',
      ...(spec.icon ? { icon: spec.icon } : {}),
    })),
    submenus: SUBMENUS.map((submenu) => ({ id: submenu.id, label: submenu.label })),
    menus: menus(),
    keybindings: KEYBINDINGS.map((binding) => ({
      command: binding.command,
      key: binding.key,
      mac: binding.mac,
      when: binding.when,
    })),
    viewsContainers: {
      activitybar: [{ id: VIEW_CONTAINER_ID, title: 'Acadus', icon: 'media/acadus.svg' }],
    },
    views: {
      [VIEW_CONTAINER_ID]: VIEWS.map((view) => ({
        id: view.id,
        name: view.name,
        ...(view.type ? { type: view.type } : {}),
        ...(view.when ? { when: view.when } : {}),
        ...(view.visibility ? { visibility: view.visibility } : {}),
        ...(view.initialSize ? { initialSize: view.initialSize } : {}),
      })),
    },
    viewsWelcome: VIEWS_WELCOME.map((welcome) => ({
      view: welcome.view,
      contents: welcome.contents,
      when: welcome.when,
    })),
    walkthroughs: [
      {
        id: WALKTHROUGH_ID,
        title: 'Get started with Acadus',
        description: 'Set up a project, bind a result to the manuscript and keep the PDF honest.',
        steps: WALKTHROUGH_STEPS.map((step) => ({
          id: step.id,
          title: step.title,
          description: step.description,
          media: { markdown: step.markdown },
          completionEvents: [...step.completionEvents],
        })),
      },
    ],
  };
}

/** The `capabilities.untrustedWorkspaces` block: limited support, with the executable settings restricted. */
export function generateUntrustedWorkspaces(): Json {
  return {
    supported: 'limited',
    description:
      'In a workspace you have not trusted, Acadus reads the project but starts no programs, and it ignores the settings that choose which programs to run.',
    restrictedConfigurations: restrictedConfigurationKeys(),
  };
}

/**
 * `pkg` with the generated parts replaced: the E1 data plus the fragments of the other workstreams
 * (`contributions/<area>.json`). Everything else in package.json is written by hand.
 */
export function applyGenerated(pkg: Json, fragments: readonly Fragment[] = []): Json {
  const capabilities = { ...(pkg['capabilities'] as Json | undefined) };
  capabilities['untrustedWorkspaces'] = generateUntrustedWorkspaces();
  return {
    ...pkg,
    capabilities,
    contributes: mergeFragments(generateContributes(), fragments),
  };
}
