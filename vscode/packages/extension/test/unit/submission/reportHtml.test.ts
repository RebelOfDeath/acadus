import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseSubmissionReport } from '@acadus/core';
import { submissionHtml } from '../../../src/submission/reportHtml';

const fixture = path.join(__dirname, '../../../../test-fixtures/fixtures/submit-check/report.json');

describe('the submission report page', () => {
  it('links places and rules, and escapes what comes from the manuscript', () => {
    const report = parseSubmissionReport(
      JSON.parse(readFileSync(fixture, 'utf8')) as Record<string, never>,
    );
    if (report === undefined) throw new Error('not parsed');
    const findings = report.findings.map((f) => ({
      ...f,
      evidence: '<img src=x>',
      rule: { text: f.rule.text, url: 'javascript:alert(1)' },
    }));
    const html = submissionHtml({ ...report, findings }, 'n0nce');
    expect(html).not.toContain('<img');
    expect(html).not.toContain('javascript:');
    expect(html).toContain('&lt;img src=x&gt;');
    expect(html).toContain('<a href="#" data-open="1">main.tex:7</a>');
    expect(html).toContain('<h3>Looks wrong</h3>');
    expect(submissionHtml(report, 'n0nce')).toContain('>source</a>');
  });
});
