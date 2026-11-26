import type { ServiceRegistration } from '@acadus/core';

/**
 * Every service registration of the core areas, in one list. A workspace is built from this list, so a
 * service exists in every folder with Acadus as soon as its registration is here. Each core area exports one
 * `ServiceRegistration` from `packages/core/src/<area>/register.ts`; the lead (or the area's workstream, when
 * it lands) adds one import and one entry below, in this order:
 *
 *   C1 run format and records, C2 manifest and graph, C3 LaTeX and propagation, C4 agents and AI,
 *   C5 runners and experiments, C6 knowledge base, C7 references and Overleaf, C8 implementation.
 *
 * Factories run on the first `get` and must not start work, so a long list costs nothing at activation.
 */
export const CORE_REGISTRATIONS: readonly ServiceRegistration[] = [
  // import { registerRunFormatServices } from '@acadus/core';  -> registerRunFormatServices,
];
