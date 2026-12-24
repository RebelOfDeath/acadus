import path from 'node:path';
import {
  featureStateText,
  type FeatureStatus,
  type FoundManuscript,
  KnowledgeBaseServiceKey,
  MANIFEST_PATH,
  OverleafSyncServiceKey,
  ProjectScaffolderKey,
  SetupServiceKey,
} from '@acadus/core';
import { type CliHost, tikzEngine } from '../host';
import { type CommandIo, type CommandResult, UsageError } from './common';

export interface SetupOptions {
  /** The name of one feature; without it the list is printed. */
  feature: string | undefined;
  /** The Overleaf project's git link. */
  url: string | undefined;
  json: boolean;
}

/** What one feature's setup did. */
interface Outcome {
  /** One sentence per thing that was done or found. */
  readonly done: readonly string[];
  /** The one thing to do next. */
  readonly next?: string;
  /** Something is missing, so nothing was set up. */
  readonly missing?: boolean;
}

/** A feature as `--json` prints it. Agents read this, so the names stay. */
function row({ feature, state }: FeatureStatus): Record<string, unknown> {
  return {
    name: feature.id,
    group: feature.group,
    title: feature.title,
    summary: feature.summary,
    state: state.kind,
    ...(state.kind === 'needs'
      ? { needs: state.need.text, fix: state.need.fix?.cli ?? null }
      : { run: feature.cli }),
  };
}

async function setUpNumbers(host: CliHost): Promise<Outcome> {
  const workspace = host.defaultWorkspace();
  const found = await workspace.get(SetupServiceKey).findManuscript();
  const report = await workspace
    .get(ProjectScaffolderKey)
    .initializeProject(found ? { manuscriptRoot: found.root } : {});
  return {
    done: [
      ...(found ? [`Uses the manuscript ${found.document}.`] : []),
      ...report.created.map((item) => `Created ${item}`),
    ],
    next: 'List the scripts that write your results in .acadus/manifest.yaml, then run `acadus status`. Guide: https://acadus.io/docs/quickstart.html',
  };
}

async function setUpExperiments(host: CliHost): Promise<Outcome> {
  const workspace = host.defaultWorkspace();
  const done: string[] = [];
  if (
    (await workspace.platform.fs.stat(workspace.resolve(...MANIFEST_PATH.split('/')))) === undefined
  ) {
    const report = await workspace
      .get(ProjectScaffolderKey)
      .initializeProject({ manuscript: false });
    done.push(...report.created.map((item) => `Created ${item}`));
  }
  return {
    done,
    next: 'List a script in .acadus/manifest.yaml and declare a sweep in .acadus/experiments/<name>.yaml. Guide: https://acadus.io/docs/experiments.html',
  };
}

async function setUpPapers(host: CliHost): Promise<Outcome> {
  const workspace = host.defaultWorkspace();
  const root = await workspace.get(KnowledgeBaseServiceKey).create();
  const folder = path.relative(workspace.root, root).split(path.sep).join('/') || '.';
  return {
    done: [`Created a knowledge base in ${folder}/.`],
    next: `Add a paper: acadus-kb --kb ${folder} add <file.pdf>`,
  };
}

async function setUpOverleaf(
  host: CliHost,
  url: string | undefined,
  token: string | undefined,
  found: FoundManuscript | undefined,
): Promise<Outcome> {
  if (url === undefined || url.trim() === '') {
    return {
      done: [],
      missing: true,
      next: "Pass the project's git link (Overleaf menu, Git): acadus setup overleaf --url <link>",
    };
  }
  const workspace = host.defaultWorkspace();
  const { settings, fs } = workspace.platform;
  const done: string[] = [];
  const root = settings.get('acadus.manuscript.root').trim() || 'paper/';
  const exists =
    (await fs.stat(workspace.resolve(...root.split('/').filter((part) => part !== '')))) !==
    undefined;
  if (!exists && found) {
    if (found.root === '.') {
      return {
        done: [],
        missing: true,
        next: `${found.document} is in the project folder itself, so a push would send every file here to Overleaf. Move the manuscript into a folder, or set "acadus.manuscript.root" to "./" in .acadus/settings.json to sync everything.`,
      };
    }
    await settings.update('acadus.manuscript.root', `${found.root}/`, 'workspace');
    done.push(`Uses the manuscript folder ${found.root}/.`);
  }
  const connection = await workspace.get(OverleafSyncServiceKey).connect(url, token);
  done.push(`Connected to ${connection.remoteUrl}.`);
  return {
    done,
    next: connection.tokenStored
      ? 'Run `acadus tool overleaf_pull` to get the project.'
      : 'Overleaf asks for a git token (Overleaf menu, Git). Put it in the environment variable ACADUS_OVERLEAF_TOKEN and run this command again; it is then stored in ~/.acadus/secrets.json.',
  };
}

function setUpFigures(): Outcome {
  const engine = tikzEngine();
  return engine.available
    ? {
        done: ['The diagram tools are ready.'],
        next: 'Ask your coding agent to draw a figure, or open a .tex file in the visual editor of VS Code or a JetBrains IDE.',
      }
    : {
        done: [
          'The visual editor of VS Code and the JetBrains IDEs works as it is. Coding agents need one more package.',
        ],
        next: engine.reason,
      };
}

/**
 * `acadus setup`: without a name, what Acadus can do in this folder and the state of each part; with one, set up
 * that part and nothing else. Listing changes nothing. It asks no questions, so an agent can run it.
 */
export async function runSetup(
  host: CliHost,
  io: CommandIo,
  options: SetupOptions,
  overleafToken?: string,
): Promise<CommandResult> {
  const workspace = host.defaultWorkspace();
  const service = workspace.get(SetupServiceKey);
  const { catalogue, features } = await service.status();
  if (options.feature === undefined) {
    if (options.json) {
      io.out(
        JSON.stringify(
          { project: workspace.root, question: catalogue.question, features: features.map(row) },
          null,
          2,
        ),
      );
      return { code: 0 };
    }
    const width = Math.max(...features.map((each) => each.feature.id.length)) + 2;
    const titles = Math.max(...features.map((each) => each.feature.title.length)) + 2;
    const list = (group: 'job' | 'more'): void => {
      for (const { feature, state } of features)
        if (feature.group === group)
          io.out(
            `  ${feature.id.padEnd(width)}${feature.title.padEnd(titles)}${featureStateText(state)}`,
          );
    };
    io.out(catalogue.question);
    io.out('');
    list('job');
    io.out('');
    io.out(catalogue.alsoAvailable);
    io.out('');
    list('more');
    io.out('');
    io.out('Start one with `acadus setup <name>`. It sets up only what that part needs.');
    return { code: 0 };
  }

  const chosen = features.find((each) => each.feature.id === options.feature);
  if (!chosen) {
    throw new UsageError(
      `There is no feature '${options.feature}'. Choose one of: ${features.map((each) => each.feature.id).join(', ')}.`,
    );
  }
  const { feature, state } = chosen;
  let outcome: Outcome;
  if (state.kind === 'needs') {
    const fix = state.need.fix?.cli;
    outcome = {
      done: [],
      missing: true,
      next: `This needs ${state.need.text}.${fix === undefined ? '' : ` Run: ${fix}`}`,
    };
  } else if (state.kind === 'in_use' && !(feature.id === 'overleaf' && options.url !== undefined)) {
    outcome = { done: ['Already in use here.'] };
  } else {
    switch (feature.id) {
      case 'numbers':
        outcome = await setUpNumbers(host);
        break;
      case 'experiments':
        outcome = await setUpExperiments(host);
        break;
      case 'papers':
        outcome = await setUpPapers(host);
        break;
      case 'figures':
        outcome = setUpFigures();
        break;
      case 'overleaf':
        outcome = await setUpOverleaf(
          host,
          options.url,
          overleafToken,
          await service.findManuscript(),
        );
        break;
      case 'references':
        outcome = { done: ['Ready.'], next: 'Run: acadus tool check_citations' };
        break;
      default:
        outcome = { done: ['Ready.'], next: `Run: ${feature.cli}` };
    }
  }
  if (options.json) {
    io.out(
      JSON.stringify(
        {
          feature: feature.id,
          ok: outcome.missing !== true,
          done: outcome.done,
          next: outcome.next ?? null,
        },
        null,
        2,
      ),
    );
  } else {
    io.out(feature.title);
    for (const line of outcome.done) io.out(`  ${line}`);
    if (outcome.next !== undefined) io.out(`  ${outcome.next}`);
  }
  return { code: outcome.missing === true ? 1 : 0 };
}
