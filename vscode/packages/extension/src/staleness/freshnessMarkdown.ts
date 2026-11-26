import type { FreshnessReport } from '@acadus/core';

/**
 * The Explain Freshness report as Markdown (parity item PRV-33): the artifact lines, the state of the inputs
 * hash, the note for a fingerprint recorded elsewhere, and the table of inputs with the prefix of their
 * current hash. The text comes from core's report; this only lays it out.
 */
export function freshnessMarkdown(report: FreshnessReport): string {
  const lines: string[] = [`# ${report.title}`, ''];
  lines.push('## Artifacts', '');
  for (const artifact of report.artifacts)
    lines.push(`- \`${artifact.artifactId}\`: ${artifact.text}`);
  lines.push('', '## Inputs hash', '', '```text', report.inputsLine, '```');
  if (report.environmentNote) lines.push('', report.environmentNote);
  if (report.inputs.length > 0) {
    lines.push('', '## Inputs', '', '| Input path | Current hash (prefix) |', '| --- | --- |');
    for (const input of report.inputs) {
      lines.push(`| ${input.path.replaceAll('|', '\\|')} | ${input.hashPrefix} |`);
    }
  }
  if (report.offerRegenerate) {
    lines.push(
      '',
      'Run **Acadus: Regenerate All Stale Artifacts** to record a fingerprint that matches the current inputs.',
    );
  }
  return `${lines.join('\n')}\n`;
}

/** The file name of the virtual document for a producer; characters a name cannot hold become `_`. */
export function freshnessDocumentName(producerId: string): string {
  return `freshness-${producerId.replace(/[^\w.-]+/g, '_')}.md`;
}
