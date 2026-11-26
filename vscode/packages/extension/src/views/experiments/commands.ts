import * as vscode from 'vscode';
import { experimentIdFrom, runIdFrom, stringArgument } from '../arguments';
import type { CommandContext } from '../commands';
import { openRunLogs } from '../commands';
import { openProjectFile } from '../files';
import type { PromoteRequest } from '../ports';
import { formatNumber } from './format';

type Handler = (...args: unknown[]) => unknown;

const NOTICE_TITLE = 'Experiments';

/** The notifications of the Experiments view carry the title as a prefix, since VS Code messages have none. */
function say(level: 'info' | 'warning' | 'error', text: string): void {
  const message = `${NOTICE_TITLE}: ${text}`;
  if (level === 'error') void vscode.window.showErrorMessage(message);
  else if (level === 'warning') void vscode.window.showWarningMessage(message);
  else void vscode.window.showInformationMessage(message);
}

function announce(context: CommandContext, experimentId: string): void {
  context.hub.workspace?.platform.events.emit('experimentsChanged', { experimentId });
}

/** The experiment an argument names, or one the user picks when a palette command runs without one. */
async function resolveId(context: CommandContext, argument: unknown): Promise<string | undefined> {
  const given = experimentIdFrom(argument);
  if (given) return given;
  const view = context.hub.context;
  if (!view) return undefined;
  const listed = await view.ports.experiments.list();
  if (listed.entries.length === 0) {
    say('info', listed.error ?? 'No experiments.');
    return undefined;
  }
  return await view.workspace.platform.prompts.pick(
    listed.entries.map((entry) => ({
      value: entry.id,
      label: entry.id,
      description: entry.producer ?? '',
    })),
    { title: 'Choose an experiment' },
  );
}

const STATISTICS = ['mean', 'std', 'min', 'max'] as const;

/** The commands of the Experiments view (parity items IDX-04, IDX-09, XC-20). */
export function experimentsHandlers(context: CommandContext): Record<string, Handler> {
  const ports = () => context.hub.context?.ports.experiments;
  return {
    'acadus.experiments.refresh': () => {
      const workspace = context.hub.workspace;
      workspace?.platform.events.emit('experimentsChanged', {});
    },
    'acadus.experiments.run': async (argument) => {
      const id = await resolveId(context, argument);
      const port = ports();
      if (!id || !port) return;
      const result = await vscode.window.withProgress(
        { location: vscode.ProgressLocation.Window, title: `Starting experiment ${id}` },
        () => port.run(id),
      );
      if (!result.ok)
        say('error', `Experiment ${id} did not start: ${result.message ?? 'unknown error'}`);
      announce(context, id);
    },
    'acadus.experiments.cancel': async (argument) => {
      const id = await resolveId(context, argument);
      const port = ports();
      if (!id || !port) return;
      const result = await vscode.window.withProgress(
        { location: vscode.ProgressLocation.Window, title: `Cancelling experiment ${id}` },
        () => port.cancel(id),
      );
      say(
        result.ok ? 'info' : 'error',
        result.ok
          ? `Experiment ${id} cancelled.`
          : `Cancelling ${id} failed: ${result.message ?? 'unknown error'}`,
      );
      announce(context, id);
    },
    'acadus.experiments.aggregate': async (argument) => {
      const id = await resolveId(context, argument);
      const port = ports();
      if (!id || !port) return;
      const result = await vscode.window.withProgress(
        { location: vscode.ProgressLocation.Window, title: `Aggregating experiment ${id}` },
        () => port.aggregate(id),
      );
      if (result.ok) {
        say(
          'info',
          `Aggregated ${result.runs} runs of ${id} into ${result.configurations} configurations (${result.path})${result.unchanged ? ', unchanged' : ''}`,
        );
      } else {
        say('error', `Aggregating ${id} failed: ${result.message}`);
      }
      announce(context, id);
    },
    'acadus.experiments.openFile': async (argument) => {
      const id = await resolveId(context, argument);
      const view = context.hub.context;
      if (!id || !view) return;
      const path = await view.ports.experiments.filePath(id);
      const target = path ?? `.acadus/experiments/${id}.yaml`;
      if (!path || !(await openProjectFile(view.workspace, { path: target }, { preview: false }))) {
        say('warning', `${target} was not found.`);
      }
    },
    'acadus.experiments.openLogs': async (argument) => {
      const runId = runIdFrom(argument);
      if (!runId) return;
      if (!(await openRunLogs(context, runId))) say('info', `Run ${runId} has no log files yet.`);
    },
    'acadus.experiments.recordResult': async (argument) => {
      const id = await resolveId(context, argument);
      const port = ports();
      if (!id || !port) return;
      const result = await port.recordResult(id);
      say(
        result.ok ? 'info' : 'warning',
        result.message ?? (result.ok ? 'The result was recorded.' : 'Recording failed.'),
      );
    },
    'acadus.experiments.promote': (argument) => promote(context, argument),
  };
}

/** Choose the statistic and format, declare the value, and insert its macro into the open `.tex` file or the clipboard. */
async function promote(context: CommandContext, argument: unknown): Promise<void> {
  const view = context.hub.context;
  if (!view) return;
  const experimentId = await resolveId(context, argument);
  if (!experimentId) return;
  const bag =
    typeof argument === 'object' && argument !== null ? (argument as Record<string, unknown>) : {};
  let metric = stringArgument(bag, 'metric');
  const configId = stringArgument(bag, 'configId');
  const runId = stringArgument(bag, 'runId');
  const prompts = view.workspace.platform.prompts;

  if (metric === undefined && runId !== undefined) {
    const compared = await view.ports.experiments.compare(experimentId);
    const metrics = 'comparison' in compared ? compared.comparison.metrics : [];
    if (metrics.length === 0) {
      say('warning', 'The value could not be promoted.');
      return;
    }
    metric =
      metrics.length === 1
        ? metrics[0]
        : await prompts.pick(
            metrics.map((m) => ({ value: m, label: m })),
            { title: 'Which metric?' },
          );
    if (metric === undefined) return;
  }
  if (metric === undefined) return;

  let statistic: string | undefined;
  if (configId !== undefined) {
    statistic = await prompts.pick(
      STATISTICS.map((s) => ({ value: s, label: s })),
      { title: `Which statistic of ${metric}?` },
    );
    if (statistic === undefined) return;
  }
  const format = await prompts.input({
    title: 'Number format',
    prompt: 'A format such as %.3f, or leave empty for the default.',
    placeholder: formatNumber(0.6154321),
  });
  if (format === undefined) return;

  const request: PromoteRequest = {
    experimentId,
    metric,
    ...(configId !== undefined ? { configId } : {}),
    ...(runId !== undefined ? { runId } : {}),
    ...(statistic !== undefined ? { statistic } : {}),
    ...(format.trim() !== '' ? { format: format.trim() } : {}),
  };
  const result = await view.ports.experiments.promote(request);
  if (!result.ok) {
    say('warning', result.message || 'The value could not be promoted.');
    return;
  }
  const editor = vscode.window.visibleTextEditors.find(
    (e) => e.document.languageId === 'latex' || e.document.fileName.endsWith('.tex'),
  );
  if (editor) {
    await editor.edit((edit) => edit.insert(editor.selection.active, result.snippet));
    say('info', `Inserted ${result.snippet}.`);
  } else {
    await vscode.env.clipboard.writeText(result.snippet);
    say(
      'info',
      `Declared ${result.artifactId}. No .tex file was open, so ${result.snippet} is on the clipboard: paste it where the number belongs.`,
    );
  }
}
