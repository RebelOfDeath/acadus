import { CommentService, CommentServiceKey } from '../comments/CommentService';
import type { ServiceRegistration } from '../contracts';
import { TextRuleService, TextRuleServiceKey } from '../rules/TextRuleService';
import { TextCheckService, TextCheckServiceKey } from '../rules/TextCheckService';
import { WordingService, WordingServiceKey } from '../rules/WordingService';
import { ClaimGroundingService, ClaimGroundingServiceKey } from './ClaimGroundingService';

/** The services that compare the manuscript with the results: the values it shows, the rules it states
 * and the comments on it. */
export const registerGroundingServices: ServiceRegistration = (registry) => {
  registry.register(CommentServiceKey, (workspace) => new CommentService(workspace));
  registry.register(ClaimGroundingServiceKey, (workspace) => new ClaimGroundingService(workspace));
  registry.register(TextRuleServiceKey, (workspace) => new TextRuleService(workspace));
  registry.register(TextCheckServiceKey, (workspace) => new TextCheckService(workspace));
  registry.register(WordingServiceKey, (workspace) => new WordingService(workspace));
};
