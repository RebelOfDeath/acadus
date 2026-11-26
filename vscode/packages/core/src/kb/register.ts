import { AcadusConfigKey } from '../config';
import type { ServiceRegistration } from '../contracts';
import { ImplementationKbKey } from '../implementation/seams';
import { KnowledgeBaseImplementationKb } from './ImplementationKbAdapter';
import { KbServerAccounts, KbServerAccountsKey } from './KbServerAccounts';
import { KbServerClient } from './KbServerClient';
import { KbServerSession, KbServerSessionKey } from './KbServerSession';
import { KnowledgeBaseServiceKey } from './KnowledgeBaseService';
import { KnowledgeBaseServiceImpl } from './KnowledgeBaseServiceImpl';

/**
 * Registers the knowledge base services of workstream C6: the sign-in helpers (tokens and the signed-in
 * list, `/api/me`), and the knowledge base service, and
 * the `ImplementationKbKey` view of it for the implementation flow of workstream C8. The service reads
 * `acadus.knowledge-base.path` from `AcadusConfig`, so compose `registerConfigServices` too.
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
  registry.register(
    KnowledgeBaseServiceKey,
    (ws) =>
      new KnowledgeBaseServiceImpl(ws, {
        config: ws.get(AcadusConfigKey),
        accounts: ws.get(KbServerAccountsKey),
        session: ws.get(KbServerSessionKey),
      }),
  );
  registry.register(
    ImplementationKbKey,
    (ws) => new KnowledgeBaseImplementationKb(ws.get(KnowledgeBaseServiceKey)),
  );
};
