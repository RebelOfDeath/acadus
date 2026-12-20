import * as vscode from 'vscode';
import { type EditorEnv, isTexDocument } from './env';
import { type HoverModel, hoverFor } from './model';
import { bindingAt } from './scan';
import { staleReasonLabel } from '@acadus/core';

/** A code span for `text`, fenced so that backticks inside it do not end it. */
export function codeSpan(text: string): string {
  const single = text.replace(/\s+/g, ' ');
  const longest = Math.max(0, ...(single.match(/`+/g) ?? []).map((run) => run.length));
  const fence = '`'.repeat(longest + 1);
  return `${fence}${single.startsWith('`') || single.endsWith('`') ? ` ${single} ` : single}${fence}`;
}

/** A markdown command link with its arguments. */
export function commandLink(title: string, command: string, ...args: unknown[]): string {
  const query = args.length > 0 ? `?${encodeURIComponent(JSON.stringify(args))}` : '';
  return `[${title}](command:${command}${query})`;
}

const LINK_COMMANDS = [
  'acadus.editor.regenerate',
  'acadus.explainFreshness',
  'acadus.goToProducer',
  'acadus.propagateFromOutputs',
  'acadus.updateToLatestResult',
];

/** The markdown parts of a hover (MAN-21, MAN-22, MAN-23 in one provider), as plain strings. */
export function hoverMarkdown(
  model: HoverModel,
  artifactId: string,
  uri: vscode.Uri,
): { parts: string[]; commands: string[] } {
  const parts: string[] = [];
  switch (model.headline.type) {
    case 'value':
      parts.push(`**${model.id}** = ${codeSpan(model.headline.value)}`);
      break;
    case 'pending':
      parts.push(`**${model.id}**: value not yet computed.`);
      break;
    case 'figure':
      parts.push(`**${model.id}**`);
      break;
    case 'unknown':
      parts.push(`**${model.id}**`);
      break;
  }
  parts.push(model.content);
  // The provenance block starts with `id = value` and a blank line, which the headline already shows.
  const provenance =
    model.headline.type === 'value' ? model.provenance.slice(2) : [...model.provenance];
  const details = provenance.filter((line) => line !== '');
  const reason = model.reason === 'NONE' ? undefined : staleReasonLabel(model.reason);
  const body =
    reason === undefined ? details : details.filter((line, index) => index < details.length - 1);
  if (body.length > 0) parts.push(body.join('  \n'));
  if (reason !== undefined) parts.push(`$(warning) **${reason}**`);
  if (model.superseded !== undefined) parts.push(`$(history) ${model.superseded}`);

  const links: string[] = [];
  if (model.producerId !== undefined) {
    if (model.reason !== 'NONE') {
      links.push(
        commandLink(
          'Regenerate and Propagate',
          'acadus.editor.regenerate',
          uri.toString(),
          artifactId,
        ),
      );
    }
    if (model.reason === 'OUTPUT_DRIFTED') {
      links.push(
        commandLink('Use current outputs', 'acadus.propagateFromOutputs', model.producerId),
      );
    }
    if (model.superseded !== undefined) {
      links.push(
        commandLink('Update to the latest result', 'acadus.updateToLatestResult', artifactId),
      );
    }
    links.push(commandLink('Explain Freshness', 'acadus.explainFreshness', model.producerId));
    links.push(commandLink('Go to Producer', 'acadus.goToProducer', artifactId, uri.toString()));
  }
  if (links.length > 0) parts.push(links.join(' &nbsp;|&nbsp; '));
  return { parts, commands: LINK_COMMANDS };
}

/**
 * One hover for a binding: the value and the file it comes from, the provenance of the artifact, why it is
 * stale, and links to the actions. It works without any LaTeX extension (MAN-32).
 */
export class BindingHoverProvider implements vscode.HoverProvider {
  constructor(private readonly env: EditorEnv) {}

  provideHover(document: vscode.TextDocument, position: vscode.Position): vscode.Hover | undefined {
    if (!isTexDocument(document)) return undefined;
    const snapshot = this.env.snapshotOf(document);
    if (!snapshot) return undefined;
    const span = bindingAt(this.env.spansOf(document), document.offsetAt(position));
    if (!span) return undefined;
    const model = hoverFor(span, snapshot);
    if (!model) return undefined;
    const { parts, commands } = hoverMarkdown(model, span.id, document.uri);
    const markdown = parts.map((part) => {
      const md = new vscode.MarkdownString(part, true);
      md.isTrusted = { enabledCommands: commands };
      md.supportHtml = true;
      return md;
    });
    return new vscode.Hover(markdown, this.env.rangeOf(document, span));
  }
}
