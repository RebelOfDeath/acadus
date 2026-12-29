import type { ToolHandlers } from '../ToolContext';
import { agentsTools } from './agents';
import { commentsTools } from './comments';
import { experimentsTools } from './experiments';
import { ideationTools } from './ideation';
import { implementationTools } from './implementation';
import { knowledgeBaseTools } from './knowledgeBase';
import { manifestTools } from './manifest';
import { manuscriptTools } from './manuscript';
import { overleafTools } from './overleaf';
import { projectSetupTools } from './projectSetup';
import { provenanceTools } from './provenance';
import { referencesTools } from './references';
import { regenerationTools } from './regeneration';
import { runnerTools } from './runner';
import { settingsTools } from './settings';
import { slidesTools } from './slides';
import { tikzTools } from './tikz';
import { textRulesTools } from './textRules';
import { trajectoryTools } from './trajectory';

/**
 * Every tool handler, merged from the toolset modules in this folder. A name that has a spec in
 * `toolSpecs.ts` and no handler answers "not available in this build yet" (the experiment and runner tools
 * until workstream C5 lands).
 */
export const TOOL_HANDLERS: ToolHandlers = {
  ...provenanceTools,
  ...manifestTools,
  ...regenerationTools,
  ...runnerTools,
  ...manuscriptTools,
  ...settingsTools,
  ...overleafTools,
  ...referencesTools,
  ...projectSetupTools,
  ...knowledgeBaseTools,
  ...ideationTools,
  ...experimentsTools,
  ...agentsTools,
  ...implementationTools,
  ...trajectoryTools,
  ...textRulesTools,
  ...commentsTools,
  ...tikzTools,
  ...slidesTools,
};
