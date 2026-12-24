import {
  SUBMISSION_LABELS,
  type SubmissionLabel,
  type SubmissionReport,
  submissionPlace,
  summarizeSubmission,
} from '@acadus/core';

const HEADINGS: Record<SubmissionLabel, string> = {
  wrong: 'Wrong',
  looks_wrong: 'Looks wrong',
  could_not_verify: 'Could not be verified',
};

const escape = (text: string): string =>
  text.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string,
  );

/**
 * The report as a webview page. A place posts `{ open: index }`; a rule links to its page. Everything that
 * comes from the manuscript or its PDF is escaped, and only `https` and `http` rule links become links.
 */
export function submissionHtml(report: SubmissionReport, nonce: string): string {
  const parts = [
    '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}';">`,
    `<style nonce="${nonce}">body{font-family:var(--vscode-font-family);max-width:52rem;padding:0 1rem}`,
    'code{display:block;white-space:pre-wrap;margin:.2rem 0}.rule{opacity:.8}</style></head><body>',
    `<h2>${escape(report.venueName)}</h2>`,
    `<p>${escape(summarizeSubmission(report))} Rules read ${escape(report.read)}.</p>`,
    ...report.warnings.map((w) => `<p><strong>${escape(w)}</strong></p>`),
  ];
  for (const label of SUBMISSION_LABELS) {
    const rows = report.findings.flatMap((f, index) => (f.label === label ? [{ f, index }] : []));
    if (rows.length === 0) continue;
    parts.push(`<h3>${HEADINGS[label]}</h3>`);
    for (const { f, index } of rows) {
      const place = submissionPlace(f);
      const link = place === '' ? '' : `<a href="#" data-open="${index}">${escape(place)}</a> `;
      const evidence = f.evidence === null ? '' : `<code>${escape(f.evidence)}</code>`;
      const source = /^https?:\/\//.test(f.rule.url)
        ? ` <a href="${escape(f.rule.url)}">source</a>`
        : '';
      parts.push(
        `<p>${link}${escape(f.message)}${evidence}<br><span class="rule">Rule: ${escape(f.rule.text)}${source}</span></p>`,
      );
    }
  }
  if (report.notes.length > 0) {
    parts.push(
      `<h3>Notes</h3><ul>${report.notes.map((n) => `<li>${escape(n)}</li>`).join('')}</ul>`,
    );
  }
  parts.push(
    `<p><em>Not checked:</em> ${escape(report.notChecked.join('; '))}</p>`,
    `<script nonce="${nonce}">const api = acquireVsCodeApi();`,
    "document.addEventListener('click', (e) => { const a = e.target.closest('[data-open]');",
    'if (a) { e.preventDefault(); api.postMessage({ open: Number(a.dataset.open) }); } });</script></body></html>',
  );
  return parts.join('');
}
