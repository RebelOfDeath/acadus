/** The commands the knowledge base handlers of `handlers.ts` answer. A test keeps this list and that table in step. */
export const KB_COMMAND_IDS: readonly string[] = [
  'acadus.knowledgeBase.open',
  'acadus.knowledgeBase.setUp',
  'acadus.knowledgeBase.openHosted',
  'acadus.knowledgeBase.sync',
  'acadus.knowledgeBase.pull',
  'acadus.knowledgeBase.connectAgents',
  'acadus.knowledgeBase.add',
  'acadus.knowledgeBase.reload',
  'acadus.knowledgeBase.openInBrowser',
  'acadus.knowledgeBase.signIn',
  'acadus.knowledgeBase.signOut',
  'acadus.knowledgeBase.manageSubscriptions',
  'acadus.trajectory.show',
  'acadus.trajectory.showForFile',
  'acadus.trajectory.openTarget',
  'acadus.trajectory.reload',
];

/**
 * Commands of this workstream that `package.json` gets from `contributions/kb.json` and not from the shell's own
 * list, so the activator registers them itself.
 */
export const KB_OWN_COMMAND_IDS: readonly string[] = [
  'acadus.discussResult',
  'acadus.knowledgeBase.testConnection',
  'acadus.knowledgeBase.refreshList',
];

/** The commands the implementation handlers answer. */
export const IMPLEMENTATION_COMMAND_IDS: readonly string[] = [
  'acadus.implementation.planFromIdea',
  'acadus.implementation.approvePlan',
  'acadus.implementation.implementPlan',
  'acadus.implementation.review',
  'acadus.implementation.markImplemented',
];
