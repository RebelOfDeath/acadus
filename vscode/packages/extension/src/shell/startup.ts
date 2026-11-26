import {
  type AcadusWorkspace,
  type Disposable,
  GraphProblemAnnouncementsKey,
  LaTeXCompilationServiceKey,
  LaTeXPdfSyncServiceKey,
  OverleafAutoPullKey,
  resumeInFlightWork,
  RunMonitorKey,
  ProvenanceGraphServiceKey,
  StalenessDetectorKey,
} from '@acadus/core';
import { editorStartupTask } from '../editor/startupTask';
import { resumedRunOf } from '../exp/resumedRun';
import { maybeOfferPyCharmImport } from '../import';
import { shouldCompileAtStartup } from '../latex/startupCompile';
import { applyTexExclusions } from '../latex/texExclusions';
import { maybeHintMissingValuesFile } from '../notifications';
import type { AcadusShell } from './AcadusShell';
import { startChangeProcessing } from './changeProcessor';

/**
 * One step of the sequence that runs when a folder with a manifest is tracked (parity item XC-47). The
 * steps run in order, one folder at a time, off the activation path. A step that throws is logged and the
 * next one runs. Nothing here runs in a folder without a manifest (XC-37).
 */
export interface StartupTask {
  readonly name: string;
  run(shell: AcadusShell, workspace: AcadusWorkspace): Promise<void> | void;
}

/**
 * Rebuild the graph, then compute staleness, as the Kotlin activity does. Skipped silently while the
 * services are not registered. The log lines name the steps in their order, which the integration test and
 * a person reading the log can follow.
 */
const graphAndStaleness: StartupTask = {
  name: 'graph and staleness',
  async run(shell, workspace) {
    const graph = workspace.tryGet(ProvenanceGraphServiceKey);
    if (!graph) return;
    const built = await graph.rebuild();
    shell.log.info(
      `${workspace.name}: graph rebuilt, ${built.producers.length} producers and ${built.bindings.length} bindings.`,
    );
    const staleness = workspace.tryGet(StalenessDetectorKey);
    if (!staleness) return;
    await staleness.recomputeAll();
    shell.log.info(
      `${workspace.name}: staleness computed, ${staleness.lastKnownStale().length} not fresh.`,
    );
  },
};

/** Hide what `files.exclude` and `search.exclude` hide from the walk for `.tex` files, before the first walk. */
const texExclusions: StartupTask = {
  name: 'LaTeX file exclusions',
  run(shell, workspace) {
    shell.context.subscriptions.push(applyTexExclusions(workspace));
  },
};

/** Turn the problems that a graph rebuild announces into notifications (XC-04). */
const graphProblems: StartupTask = {
  name: 'graph problem notifications',
  run(shell, workspace) {
    shell.problemDiagnostics.attach(workspace);
    workspace.tryGet(GraphProblemAnnouncementsKey)?.onDidAnnounceProblems(({ all }) => {
      void shell.notifications.graphProblems(
        workspace.root,
        all.map((problem) => ({ message: problem.message, path: problem.path ?? null })),
      );
    });
  },
};

/** React to file changes: graph, staleness and the PDF sync (XC-71). */
const changeProcessing: StartupTask = {
  name: 'file change processing',
  run(shell, workspace) {
    shell.context.subscriptions.push(startChangeProcessing(workspace));
  },
};

/**
 * Pull from Overleaf every N minutes when `acadus.overleaf.autoPullMinutes` is above 0 (XC-50). The timer
 * also follows later changes of the setting, so it is started for every folder, connected or not; it stops
 * with the workspace.
 */
const overleafAutoPull: StartupTask = {
  name: 'Overleaf auto-pull',
  run(_shell, workspace) {
    workspace.tryGet(OverleafAutoPullKey)?.start();
  },
};

/** Compile in the background when the root document has no PDF (XC-51), silently. */
const compileIfPdfMissing: StartupTask = {
  name: 'compile when the PDF is missing',
  async run(shell, workspace) {
    const sync = workspace.tryGet(LaTeXPdfSyncServiceKey);
    const compilation = workspace.tryGet(LaTeXCompilationServiceKey);
    if (!sync || !compilation) return;
    const { settings } = workspace.platform;
    const mode = settings.get('acadus.latex.pdfSync');
    // Cheap checks first: the mode, then the PDF, and only then a probe of the engine.
    if (mode === 'off' || (await sync.hasCompiledPdf())) return;
    const decision = shouldCompileAtStartup({
      mode,
      hasCompiledPdf: false,
      engineAvailable: await compilation.engineAvailable(settings.get('acadus.latex.engine')),
    });
    if (!decision.compile) {
      shell.log.info(`${workspace.name}: no compile at startup, ${decision.reason}.`);
      return;
    }
    await sync.compileInBackground();
  },
};

/**
 * Follow the runs and experiments that were in flight when the window last closed (XC-49), and tell the user
 * when such a run ends (RUN-33): one notification by outcome, with Propagate from Current Outputs for a finished
 * run. The progress tasks are not awaited, so opening a folder never waits for acadus-exp.
 */
const resumeInFlight: StartupTask = {
  name: 'resume runs and experiments',
  run(shell, workspace) {
    const monitor = workspace.tryGet(RunMonitorKey);
    if (!monitor) return;
    shell.context.subscriptions.push(
      monitor.onResumedRunEnded((end) => {
        void shell.notifications.resumedRunEnded(resumedRunOf(end));
      }),
    );
    void resumeInFlightWork(workspace).catch((error: unknown) => {
      shell.log.warn(
        `${workspace.name}: resuming runs failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    });
  },
};

const hintMissingValues: StartupTask = {
  name: 'missing values file hint',
  async run(shell, workspace) {
    await maybeHintMissingValuesFile(workspace, shell.notifications);
  },
};

const offerPyCharmImport: StartupTask = {
  name: 'PyCharm settings import offer',
  async run(shell, workspace) {
    await maybeOfferPyCharmImport(shell, workspace);
  },
};

/**
 * The startup steps, in order. A core area that must start work for a tracked folder (resume of runs and
 * experiments, the Overleaf auto-pull timer, the compile when no PDF exists, the change processor) adds its
 * step here and starts the work in the step, never in a service constructor.
 */
export const STARTUP_TASKS: readonly StartupTask[] = [
  texExclusions,
  graphProblems,
  graphAndStaleness,
  changeProcessing,
  editorStartupTask,
  resumeInFlight,
  overleafAutoPull,
  compileIfPdfMissing,
  hintMissingValues,
  offerPyCharmImport,
];

/** Runs {@link STARTUP_TASKS} for every folder that gets tracked, now and later. */
export class StartupRunner implements Disposable {
  private readonly started = new Set<string>();
  private readonly subscription: { dispose(): unknown };
  private disposed = false;

  constructor(
    private readonly shell: AcadusShell,
    private readonly tasks: readonly StartupTask[] = STARTUP_TASKS,
  ) {
    this.subscription = shell.workspaces.onDidChange((change) => {
      for (const workspace of change.added) this.schedule(workspace);
    });
  }

  /** Run for the folders that are tracked now, after the current activation step finishes. */
  start(): void {
    for (const workspace of this.shell.workspaces.list()) this.schedule(workspace);
  }

  private schedule(workspace: AcadusWorkspace): void {
    if (this.started.has(workspace.root)) return;
    this.started.add(workspace.root);
    // A macrotask, so the startup sequence is never part of the time activate() measures.
    setTimeout(() => void this.runAll(workspace), 0);
  }

  private async runAll(workspace: AcadusWorkspace): Promise<void> {
    for (const task of this.tasks) {
      if (this.disposed || workspace.isDisposed) return;
      try {
        await task.run(this.shell, workspace);
      } catch (error) {
        this.shell.log.warn(
          `Startup step "${task.name}" failed for ${workspace.name}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
  }

  dispose(): void {
    this.disposed = true;
    this.subscription.dispose();
  }
}
