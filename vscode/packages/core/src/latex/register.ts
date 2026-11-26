import { LatexRewriteProtectorKey, type ServiceRegistration } from '../contracts';
import { ManuscriptLatexKey } from '../references/ManuscriptLatex';
import { LaTeXBindingParser } from './LaTeXBindingParser';
import { LaTeXBindingParserKey } from './BindingParser';
import { LaTeXCompilationService, LaTeXCompilationServiceKey } from './LaTeXCompilationService';
import { LatexManuscript } from './LatexManuscript';
import { LaTeXPdfSyncService, LaTeXPdfSyncServiceKey } from './LaTeXPdfSyncService';
import { LaTeXPdfViewStateService, LaTeXPdfViewStateServiceKey } from './LaTeXPdfViewStateService';
import { LaTeXProjectService, LaTeXProjectServiceKey } from './LaTeXProjectService';
import { LaTeXRewriteProtector } from './LaTeXRewriteProtector';
import { SyncTeXService, SyncTeXServiceKey } from './SyncTeXService';
import { TexFiles, TexFilesKey } from './TexFiles';

/** Registers the LaTeX services: file discovery, bindings, root document, compile, PDF state, SyncTeX. */
export const registerLatexServices: ServiceRegistration = (registry) => {
  registry.register(TexFilesKey, (workspace) => new TexFiles(workspace));
  registry.register(LaTeXBindingParserKey, (workspace) => new LaTeXBindingParser(workspace));
  registry.register(LaTeXProjectServiceKey, (workspace) => new LaTeXProjectService(workspace));
  registry.register(
    LaTeXCompilationServiceKey,
    (workspace) => new LaTeXCompilationService(workspace),
  );
  registry.register(LaTeXPdfSyncServiceKey, (workspace) => new LaTeXPdfSyncService(workspace));
  registry.register(LaTeXPdfViewStateServiceKey, () => new LaTeXPdfViewStateService());
  registry.register(ManuscriptLatexKey, (workspace) => new LatexManuscript(workspace));
  registry.register(LatexRewriteProtectorKey, () => LaTeXRewriteProtector);
  registry.register(SyncTeXServiceKey, (workspace) => new SyncTeXService(workspace));
};
