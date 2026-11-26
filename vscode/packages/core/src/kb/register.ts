import type { ServiceRegistration } from '../contracts';
import { CliKbFeedbackClient, KbFeedbackClientKey } from './KbFeedbackClient';
import { KbServerAccounts, KbServerAccountsKey } from './KbServerAccounts';
import { KbServerClient } from './KbServerClient';
import { KbServerSession, KbServerSessionKey } from './KbServerSession';
import { KbProjectConfigKey, defaultKbProjectConfig } from './KbProjectConfig';
import { KnowledgeBaseServiceKey } from './KnowledgeBaseService';
import { KnowledgeBaseServiceImpl } from './KnowledgeBaseServiceImpl';

/**
 * Registers the knowledge base services of workstream C6: the sign-in helpers (tokens and the signed-in
 * list, `/api/me`), the project config reader for `acadus.knowledge-base.path`, and the knowledge base
 * service. Register a `KbProjectConfigKey` of your own before this to replace the stand-in config reader.
 */
export const registerKbServices: ServiceRegistration = (registry) => {
  registry.register(KbServerAccountsKey, (ws) => {
    const p = ws.platform;
    return new KbServerAccounts(p.secrets, p.state, p.clock);
  });
  registry.register(
    KbServerSessionKey,
    (ws) => new KbServerSession(new KbServerClient(), ws.get(KbServerAccountsKey)),
  );
  registry.register(KbProjectConfigKey, (ws) => defaultKbProjectConfig(ws));
  registry.register(
    KnowledgeBaseServiceKey,
    (ws) =>
      new KnowledgeBaseServiceImpl(ws, {
        config: ws.get(KbProjectConfigKey),
        accounts: ws.get(KbServerAccountsKey),
        session: ws.get(KbServerSessionKey),
      }),
  );
  registry.register(
    KbFeedbackClientKey,
    (ws) => new CliKbFeedbackClient(ws.get(KnowledgeBaseServiceKey)),
  );
};
