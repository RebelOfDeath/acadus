import { ProjectScaffolderKey } from '@acadus/core';
import type { CliHost } from '../host';
import { type CommandIo, type CommandResult, UsageError } from './common';

export interface InitOptions {
  template: string | undefined;
  manuscriptRoot: string | undefined;
  exampleProducer: boolean;
  git: boolean;
  requirements: boolean;
  gitignoreArtifacts: boolean;
  dryRun: boolean;
  listTemplates: boolean;
}

/**
 * `acadus init`: scaffold an Acadus project in the project folder with the scaffolder of the IDEs. It creates
 * what is missing and leaves existing files alone. Unlike the IDE it does not start a LaTeX compile.
 */
export async function runInit(
  host: CliHost,
  io: CommandIo,
  options: InitOptions,
): Promise<CommandResult> {
  const workspace = host.defaultWorkspace();
  const scaffolder = workspace.get(ProjectScaffolderKey);
  if (options.listTemplates) {
    const list = await scaffolder.listTemplates();
    for (const template of list) {
      io.out(`${template.id.padEnd(12)} ${template.name}`);
    }
    return { code: 0 };
  }
  if (options.template !== undefined && options.template.trim() === '') {
    throw new UsageError('--template needs a name. `acadus init --list-templates` shows them.');
  }
  const report = await scaffolder.initializeProject({
    manuscriptRoot: options.manuscriptRoot ?? 'paper',
    template: options.template ?? 'plain',
    dryRun: options.dryRun,
    createExampleProducer: options.exampleProducer,
    initGitIfAbsent: options.git,
    appendRequirements: options.requirements,
    gitignoreArtifacts: options.gitignoreArtifacts,
  });
  io.out(
    report.dryRun
      ? `Would initialize ${workspace.root} (template ${report.template}, manuscript in ${report.manuscriptRoot}).`
      : `Initialized ${workspace.root} (template ${report.template}, manuscript in ${report.manuscriptRoot}).`,
  );
  const verb = report.dryRun ? 'Would create' : 'Created';
  for (const item of report.created) io.out(`  ${verb} ${item}`);
  for (const item of report.skipped) io.out(`  Kept    ${item} (already there)`);
  if (report.created.length === 0) io.out('  Nothing to create.');
  if (!report.dryRun) {
    io.out('');
    io.out('Next: list the scripts that write your results in .acadus/manifest.yaml, put');
    io.out(
      '\\acadusvalue{<id>} in the manuscript where a number belongs, and run `acadus status`.',
    );
    io.out('With Claude Code, the acadus plugin registers producers for you.');
    io.out('Guide: https://acadus.io/docs/quickstart.html');
  }
  return { code: 0 };
}
