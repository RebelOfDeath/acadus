import * as vscode from 'vscode';
import { experimentIdFrom, runIdFrom, stringArgument } from '../arguments';
import type { CommandContext } from '../commands';
import { openProjectFile } from '../files';
import type { PromotionEditor, PromotionRequest } from '@acadus/core';
import { chooseTarget, pickRun } from '../commands';
import { confirmExperimentStart } from '../../forms/experimentConfirm';
import { askPromote } from '../../forms/promote';

type Handler = (...args: unknown[]) => unknown;

const NOTICE_TITLE = 'Experiments';

/** The notifications of the Experiments view carry the title as a prefix, since VS Code messages have none. */
function say(context: CommandContext, level: 'info' | 'warning' | 'error', text: string): void {
  void context.hub.workspace?.platform.prompts.notify({
    level,
    message: `${NOTICE_TITLE}: ${text}`,
  });
}

/** A progress display in the status bar around `work`, through the prompts seam. */
function working<T>(context: CommandContext, title: string, work: () => Promise<T>): Promise<T> {
  const prompts = context.hub.workspace?.platform.prompts;
  if (!prompts) return work();
  return prompts.withProgress({ title, location: 'window', cancellable: false }, work);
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
    say(context, 'info', listed.error ?? 'No experiments.');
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
      const view = context.hub.context;
      if (!id || !view) return;
      const port = view.ports.experiments;
      const listed = await port.list();
      const entry = listed.entries.find((e) => e.id === id);
      if (entry && !entry.valid) {
        say(
          context,
          'warning',
          `Experiment ${id} is invalid and cannot run: ${entry.problems.join('; ')}`,
        );
        return;
      }
      const choice = await chooseTarget(context, {
        producerId: entry?.producer ?? id,
        experimentTarget: entry?.target ?? null,
        title: `Run ${id} on a target`,
        always: false,
      });
      if (choice.cancelled) return;
      // The plan first, so a run that starts nothing new, or a lot, is seen before it starts.
      const planned = await port.dryRun(id, choice.target);
      if ('error' in planned) {
        say(context, 'error', `Experiment ${id} did not start: ${planned.error}`);
        return;
      }
      const { plan } = planned;
      const answer = await confirmExperimentStart(view.workspace.platform.prompts, {
        experimentId: id,
        plan: `${plan.runs} runs in ${plan.configurations} configurations: ${plan.toRun} to start, ${plan.skipped} already finished at this commit, ${plan.deferred} beyond the budget of one start.`,
        warnings: plan.warnings,
        everyRunFinished: plan.toRun === 0 && plan.skipped > 0,
      });
      if (!answer.start) return;
      const result = await working(context, `Starting experiment ${id}`, () =>
        port.run(id, choice.target, answer.rerun),
      );
      if (!result.ok)
        say(
          context,
          'error',
          `Experiment ${id} did not start: ${result.message ?? 'unknown error'}`,
        );
      announce(context, id);
    },
    'acadus.experiments.cancel': async (argument) => {
      const id = await resolveId(context, argument);
      const port = ports();
      if (!id || !port) return;
      const result = await working(context, `Cancelling experiment ${id}`, () => port.cancel(id));
      say(
        context,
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
      const result = await working(context, `Aggregating experiment ${id}`, () =>
        port.aggregate(id),
      );
      if (result.ok) {
        say(
          context,
          'info',
          `Aggregated ${result.runs} runs of ${id} into ${result.configurations} configurations (${result.path})${result.unchanged ? ', unchanged' : ''}`,
        );
      } else {
        say(context, 'error', `Aggregating ${id} failed: ${result.message}`);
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
        say(context, 'warning', `${target} was not found.`);
      }
    },
    /** Select an experiment in the Experiments view (a trajectory row). Resolves with `false` when it is not listed. */
    'acadus.experiments.reveal': async (argument) => {
      const id = experimentIdFrom(argument);
      const port = ports();
      if (!id || !port || !context.revealExperiment || !port.runnerIsExp()) return false;
      const listed = await port.list();
      if (!listed.entries.some((entry) => entry.id === id)) return false;
      return await context.revealExperiment(id);
    },
    'acadus.experiments.openLogs': async (argument) => {
      const runId = runIdFrom(argument) ?? (await pickRun(context));
      if (!runId) return;
      // The shell opens the log and says when there is none.
      await vscode.commands.executeCommand('acadus.openRunLogs', runId);
    },
    'acadus.experiments.recordResult': async (argument) => {
      const id = await resolveId(context, argument);
      const workspace = context.hub.workspace;
      if (!id || !workspace) return;
      if (!context.recordResult) {
        say(context, 'info', 'Recording a result is not available in this build yet.');
        return;
      }
      await context.recordResult(workspace, id);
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
  let configId = stringArgument(bag, 'configId');
  const runId = stringArgument(bag, 'runId');
  const prompts = view.workspace.platform.prompts;

  // From the Command Palette nothing is selected: ask for the metric, and for a configuration unless a run is given.
  if (metric === undefined || (configId === undefined && runId === undefined)) {
    const compared = await view.ports.experiments.compare(experimentId);
    if (!('comparison' in compared)) {
      say(context, 'warning', compared.error || 'The value could not be promoted.');
      return;
    }
    const { metrics, configurations } = compared.comparison;
    if (metric === undefined) {
      if (metrics.length === 0) {
        say(context, 'warning', 'The value could not be promoted.');
        return;
      }
      metric =
        metrics.length === 1
          ? metrics[0]
          : await prompts.pick(
              metrics.map((m) => ({ value: m, label: m })),
              { title: 'Promote to manuscript: Metric' },
            );
      if (metric === undefined) return;
    }
    if (configId === undefined && runId === undefined) {
      if (configurations.length === 0) {
        say(context, 'warning', 'The value could not be promoted.');
        return;
      }
      configId =
        configurations.length === 1
          ? configurations[0]?.id
          : await prompts.pick(
              configurations.map((c) => ({ value: c.id, label: c.key || c.id })),
              { title: `Promote to manuscript: Configuration for ${metric}` },
            );
      if (configId === undefined) return;
    }
  }
  if (metric === undefined) return;

  // The statistic (for a configuration) and the format, in the two steps of the Promote dialog (IDX-14).
  const editor = texEditor();
  const choice = await askPromote(prompts, {
    label: configId !== undefined ? `${metric} of ${configId}` : metric,
    withStat: configId !== undefined,
    hasTexFile: editor !== undefined,
  });
  if (choice === undefined) return;

  const request: PromotionRequest = {
    experimentId,
    metric,
    ...(configId !== undefined ? { configId, stat: choice.stat } : {}),
    ...(runId !== undefined ? { runId } : {}),
    ...(choice.format !== '' ? { format: choice.format } : {}),
  };
  const result = await view.ports.experiments.promote(request, editor);
  if ('error' in result) {
    say(context, 'warning', result.error || 'The value could not be promoted.');
    return;
  }
  for (const problem of result.problems) say(context, 'warning', problem);
  if (result.inserted) {
    say(context, 'info', `Inserted ${result.snippet}.`);
  } else {
    await vscode.env.clipboard.writeText(result.snippet);
    say(
      context,
      'info',
      `Declared ${result.artifactId}. No .tex file was open, so ${result.snippet} is on the clipboard: paste it where the number belongs.`,
    );
  }
}

/** The visible `.tex` editor, as the place the macro goes into. `undefined` when none is open. */
function texEditor(): PromotionEditor | undefined {
  const editor = vscode.window.visibleTextEditors.find(
    (e) => e.document.languageId === 'latex' || e.document.fileName.endsWith('.tex'),
  );
  if (!editor) return undefined;
  return {
    insertAtCaret: async (text) => {
      const done = await editor.edit((edit) => edit.insert(editor.selection.active, text));
      if (done) await editor.document.save();
      return done;
    },
  };
}
