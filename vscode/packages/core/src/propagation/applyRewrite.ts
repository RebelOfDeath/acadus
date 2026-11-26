import type { AcadusWorkspace } from '../contracts';
import type { ProposedRewrite } from '../model/propagation';
import { resolveRelative } from '../latex/paths';

/**
 * Writes `replacement` (the proposed passage unless the caller edited it) over the original passage of a
 * rewrite, as one undoable edit, and saves the document. Returns `undefined` on success, else why the
 * rewrite was skipped. Shared by the rewrite review and the agent tool `acadus_apply_rewrite`.
 * Kotlin: `RewriteApprovalFlow.tryApplyRewrite`.
 *
 * With stored offsets (both not negative) the text at those offsets must still equal the original passage;
 * without them the first exact occurrence of the original passage is replaced. Offsets refer to the text
 * `Documents.readText` returns, so a CRLF file works unchanged (decision L10).
 */
export async function tryApplyRewrite(
  workspace: AcadusWorkspace,
  rewrite: ProposedRewrite,
  replacement: string = rewrite.proposedSentence,
): Promise<string | undefined> {
  const { documents, fs } = workspace.platform;
  const file = resolveRelative(workspace.root, rewrite.manuscriptPath);
  if (file === undefined || (await fs.stat(file).catch(() => undefined)) === undefined) {
    return `${rewrite.manuscriptPath} not found`;
  }
  let text: string;
  try {
    text = await documents.readText(file);
  } catch {
    return `${rewrite.manuscriptPath} is not a text file`;
  }

  let start: number;
  let end: number;
  if (rewrite.sentenceStartOffset >= 0 && rewrite.sentenceEndOffset >= 0) {
    start = rewrite.sentenceStartOffset;
    end = rewrite.sentenceEndOffset;
    if (end > text.length) return 'document changed since rewrite was proposed';
    if (text.slice(start, end) !== rewrite.originalSentence) {
      return 'sentence changed since rewrite was proposed';
    }
  } else {
    start = text.indexOf(rewrite.originalSentence);
    if (start < 0) return 'sentence not found in document';
    end = start + rewrite.originalSentence.length;
  }

  const applied = await documents.applyEdits(file, [{ start, end, newText: replacement }], {
    label: 'Acadus: apply rewrite',
    save: true,
    expectedText: text,
  });
  return applied ? undefined : 'document changed since rewrite was proposed';
}
