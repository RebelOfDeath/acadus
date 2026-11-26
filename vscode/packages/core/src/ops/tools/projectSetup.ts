import { bool, str, strList } from '../args';
import { ProjectSetupOps } from '../ProjectSetupOps';
import type { ToolContext, ToolHandlers } from '../ToolContext';

function ops(context: ToolContext): ProjectSetupOps {
  return new ProjectSetupOps(context.workspace, context.session);
}

/** Handlers of the project setup toolset (7 tools). Kotlin: `AcadusProjectSetupToolset`. */
export const projectSetupTools: ToolHandlers = {
  acadus_list_templates: (context) => ops(context).templates(),

  acadus_initialize_project: (context, args) =>
    ops(context).initialize(
      str(args, 'manuscriptRoot'),
      str(args, 'template'),
      {
        createExampleProducer: bool(args, 'createExampleProducer'),
        initGit: bool(args, 'initGit'),
        appendRequirements: bool(args, 'appendRequirements'),
        gitignoreArtifacts: bool(args, 'gitignoreArtifacts'),
      },
      bool(args, 'dryRun'),
    ),

  async acadus_prepare_template_migration(context, args) {
    const toTemplate = str(args, 'toTemplate');
    const setup = ops(context);
    // Refuse what cannot run before the user is asked (Kotlin asks first and fails afterwards).
    await setup.checkCanPrepare(toTemplate);
    await context.confirm(
      'Acadus: change paper template',
      `An AI agent wants to migrate the manuscript to the '${toTemplate}' template using Claude Code.`,
    );
    return await context.task('Acadus: preparing template migration', (operation) =>
      setup.prepareMigration(toTemplate, bool(args, 'allowUncommittedChanges'), operation),
    );
  },

  acadus_apply_template_migration: (context, args) =>
    ops(context).applyMigration(
      bool(args, 'acceptAll'),
      strList(args, 'acceptPaths'),
      strList(args, 'rejectPaths'),
    ),

  acadus_discard_template_migration: (context) => ops(context).discardMigration(),

  acadus_list_skills: (context) => ops(context).skills(),

  acadus_install_skill: (context, args) =>
    ops(context).installSkill(str(args, 'skillId'), bool(args, 'install')),
};
