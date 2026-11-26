import { bool, str } from '../args';
import { SettingsOps } from '../SettingsOps';
import type { ToolHandlers } from '../ToolContext';

/** Handlers of the settings toolset (4 tools). Kotlin: `AcadusSettingsToolset`. */
export const settingsTools: ToolHandlers = {
  acadus_get_settings: (context) => new SettingsOps(context.workspace).report(),

  async acadus_update_setting(context, args) {
    const key = str(args, 'key');
    const value = str(args, 'value');
    const ops = new SettingsOps(context.workspace);
    if (ops.setting(key).choosesExecutable) {
      await context.confirm(
        `Acadus: change ${key}`,
        `An AI agent wants to set the Acadus setting '${key}' to:\n${value}`,
      );
    }
    return await ops.update(key, value);
  },

  acadus_set_secret: (context, args) =>
    new SettingsOps(context.workspace).setSecret(str(args, 'name'), str(args, 'value')),

  acadus_check_environment: (context, args) =>
    context.task('Acadus: checking environment', (operation) =>
      new SettingsOps(context.workspace).checkEnvironment(
        bool(args, 'includeClaudeCli'),
        bool(args, 'includeZotero'),
        operation,
      ),
    ),
};
