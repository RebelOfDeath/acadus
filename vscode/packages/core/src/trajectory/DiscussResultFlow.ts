import {
  type AcadusWorkspace,
  type NotifyLevel,
  type Operation,
  isCancellation,
} from '../contracts';
import {
  DiscussResultServiceKey,
  type DiscussResultInfo,
  type ResultFacts,
  discussConfirmationText,
} from './DiscussResult';

/** The label of the button that offers the discussion. */
export const DISCUSS_ACTION_TEXT = 'Discuss this result';
/** The id `Prompts.notify` resolves with when the person clicks it. */
export const DISCUSS_ACTION_ID = 'discuss';

/** What the editor does for the flow besides asking questions. */
export interface DiscussResultHooks {
  /** Opens a knowledge base page (the session) in its tab. */
  openRoute(route: string): void | Promise<void>;
}

/**
 * "Discuss this result": starts a session in the knowledge base about a result that was just recorded,
 * opens it in the knowledge base tab, and, only when the person says yes, sends the result as the first turn,
 * which calls a model. The yes is asked with `Prompts.confirm` at level `cost`, and the message names the
 * estimated amount. Nothing is sent without it. Kotlin: `DiscussResultFlow.discuss`.
 */
export async function discussResult(
  workspace: AcadusWorkspace,
  facts: ResultFacts,
  hooks: DiscussResultHooks,
): Promise<void> {
  const prompts = workspace.platform.prompts;
  const service = workspace.get(DiscussResultServiceKey);
  const notify = (message: string, level: NotifyLevel = 'info'): Promise<unknown> =>
    prompts.notify({ level, message: `Discuss a result: ${message}` });

  const problem = await service.problem();
  if (problem !== undefined) {
    await notify(problem, 'warning');
    return;
  }
  try {
    await prompts.withProgress(
      { title: `Starting a session about ${facts.resultId}`, cancellable: true },
      async (operation) => {
        let started: DiscussResultInfo;
        try {
          started = await service.start(facts, operation);
        } catch (error) {
          if (isCancellation(error)) throw error;
          await notify(error instanceof Error ? error.message : String(error), 'error');
          return;
        }
        const route = started.route;
        if (route !== undefined) await hooks.openRoute(route);
        if (started.seeded) {
          await notify(started.message);
          return;
        }
        await offerSeed(workspace, started, hooks, operation);
      },
    );
  } catch (error) {
    // Cancelling the progress shows nothing.
    if (!isCancellation(error)) throw error;
  }
}

async function offerSeed(
  workspace: AcadusWorkspace,
  started: DiscussResultInfo,
  hooks: DiscussResultHooks,
  operation: Operation,
): Promise<void> {
  const prompts = workspace.platform.prompts;
  const service = workspace.get(DiscussResultServiceKey);
  const notify = (message: string, level: NotifyLevel = 'info'): Promise<unknown> =>
    prompts.notify({ level, message: `Discuss a result: ${message}` });
  const session = started.sessionId;
  if (session === undefined) return;
  const estimate = await service.estimate(session, started.seedText, operation);
  const yes = await prompts.confirm({
    title: 'Send the result as a turn',
    message: discussConfirmationText(started.resultId, estimate),
    level: 'cost',
    confirmLabel: 'Send',
    cancelLabel: 'Not now',
  });
  if (!yes) {
    await notify(`Started session ${session} without the result in it. Nothing was sent.`);
    return;
  }
  let sent;
  try {
    sent = await service.sendSeed(session, started.seedText, operation);
  } catch (error) {
    if (isCancellation(error)) throw error;
    await notify(error instanceof Error ? error.message : String(error), 'error');
    return;
  }
  if (sent.ok) {
    await notify(`Sent the result as the first turn of ${session}.`);
    if (started.route !== undefined) await hooks.openRoute(started.route);
  } else {
    await notify(`The turn was not sent: ${sent.failureMessage()}`, 'error');
  }
}

/**
 * Tells the person a result was recorded and offers {@link DISCUSS_ACTION_TEXT} (not after an error). The
 * returned promise ends when the notification is gone; do not wait for it unless a test needs to.
 */
export function offerDiscussResult(
  workspace: AcadusWorkspace,
  message: string,
  facts: ResultFacts,
  hooks: DiscussResultHooks,
  level: NotifyLevel = 'info',
): Promise<void> {
  const prompts = workspace.platform.prompts;
  const text = `Result recorded: ${message}`;
  if (level === 'error') {
    return prompts.notify({ level, message: text }).then(() => undefined);
  }
  return prompts
    .notify({
      level,
      message: text,
      actions: [{ id: DISCUSS_ACTION_ID, label: DISCUSS_ACTION_TEXT }],
    })
    .then(async (clicked) => {
      if (clicked === DISCUSS_ACTION_ID) await discussResult(workspace, facts, hooks);
    });
}
