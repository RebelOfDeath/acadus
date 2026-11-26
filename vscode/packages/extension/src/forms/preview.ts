import type {
  InitializePreview,
  InitializePreviewReply,
  TemplateInfo,
} from '@acadus/webview-ui/src/forms/types';
import type { InitializePreviewSource } from './ports';
import { effectiveManuscriptRoot, parseInitializeValues } from './values';

const APPENDED = ' (appended)';

/**
 * Sort the paths a scaffold dry run reports by what the real folder already has (SUP-02, the plugin's
 * `InitializeProjectDialog.previewText`). An entry is a path, or a path followed by ` (appended)` when the
 * scaffold adds a section to a file instead of writing it. Paths that do not exist are created; an appended
 * path that exists gets a section; every other existing path is left as it is. A trailing `/` is ignored for
 * the existence check.
 */
export async function classifyPreview(
  entries: readonly string[],
  exists: (path: string) => Promise<boolean>,
): Promise<InitializePreview> {
  const create: string[] = [];
  const extend: string[] = [];
  const keep: string[] = [];
  for (const entry of new Set(entries)) {
    const appended = entry.endsWith(APPENDED);
    const path = appended ? entry.slice(0, -APPENDED.length) : entry;
    const present = await exists(path.endsWith('/') ? path.slice(0, -1) : path);
    if (!present) {
      if (!create.includes(path)) create.push(path);
    } else if (appended) {
      extend.push(path);
    } else {
      keep.push(path);
    }
  }
  return { create, extend, keep };
}

/** The preview as the plugin prints it, one group per heading with `+`, `~` and `=` marks. */
export function previewText(preview: InitializePreview): string {
  const lines: string[] = [];
  const group = (title: string, mark: string, paths: readonly string[]): void => {
    if (paths.length === 0) return;
    lines.push(`${title}:`);
    for (const path of paths) lines.push(`  ${mark} ${path}`);
  };
  group('Will create', '+', preview.create);
  group('Will add a section to', '~', preview.extend);
  group('Already there, left as it is', '=', preview.keep);
  return lines.join('\n');
}

/** Answers the Initialize form's `preview` request: the dry run of the scaffold sorted against the folder. */
export async function initializePreviewReply(
  source: InitializePreviewSource,
  args: unknown,
  templates: readonly TemplateInfo[],
): Promise<InitializePreviewReply> {
  const values = parseInitializeValues(
    args,
    templates.map((t) => t.id),
  );
  if (!values) return undefined;
  try {
    const entries = await source.entries({
      manuscriptRoot: effectiveManuscriptRoot(values.manuscriptRoot),
      paperTemplate: values.paperTemplate,
      createExampleProducer: values.createExampleProducer,
      initGit: values.initGit,
      appendRequirements: values.appendRequirements,
      gitignoreArtifacts: values.gitignoreArtifacts,
    });
    return await classifyPreview(entries, (path) => source.exists(path));
  } catch {
    return undefined;
  }
}
