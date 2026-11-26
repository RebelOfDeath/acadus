import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  AgentServiceKey,
  ArsAdapterKey,
  ARS_REPORT_SCHEMA,
  BibSyncServiceKey,
  CancellationTokenSource,
  failedCitationReport,
  isCitationReportWarning,
  operation,
  parseArsJsonReport,
  parseArsLegacyOutput,
  registerReferencesServices,
  summarizeCitationReport,
} from '../../src';
import { createTestWorkspace, type FakeProcessRunner } from '../../src/testing';
import { useTempProjects } from '../../src/testing/vitest';
import { createRealWorkspace } from '../helpers/c7Workspace';
import { FakeAgentService } from '../helpers/fakeAgentService';

const projects = useTempProjects();

async function inMemory(mode: 'claude-cli' | 'local-scripts' | 'off' = 'claude-cli') {
  const agents = new FakeAgentService();
  const { workspace, platform } = createTestWorkspace({
    registrations: [
      registerReferencesServices,
      (registry) => registry.register(AgentServiceKey, () => agents),
    ],
  });
  await platform.settings.update('acadus.citations.mode', mode, 'user');
  await platform.settings.update(
    'acadus.citations.claudeExecutablePath',
    '/fake/ars-claude',
    'user',
  );
  await platform.settings.update('acadus.citations.arsCheckoutPath', '/fake/ars', 'user');
  const ars = workspace.get(ArsAdapterKey);
  return { workspace, platform, agents, ars, process: platform.process };
}

describe('ArsAdapter through Claude Code', () => {
  it('testCitationCheckSubmitsASkillsJobWithAStructuredOutputSchema', async () => {
    const t = await inMemory();
    t.agents.reply(
      '{"version":1,"checked":4,"unresolved":[{"key":"smith2020","reason":"no DOI"}],"warnings":["w"]}',
    );
    const report = await t.ars.checkCitations('references.bib');
    expect(report.failure).toBeUndefined();
    expect(report.checked).toBe(4);
    expect(report.unresolved).toEqual(['smith2020']);
    expect(report.unresolvedDetails).toEqual([{ key: 'smith2020', reason: 'no DOI' }]);
    expect(report.warnings).toEqual(['w']);
    const job = t.agents.jobs[0]!;
    expect(t.agents.jobs).toHaveLength(1);
    expect(job.role).toBe('citation-check');
    expect(job.kind).toBe('agentic');
    expect(job.needs).toEqual(['claude_code_skills']);
    expect(job.permissions?.profile).toBe('read-only');
    expect(job.workspace).toBe(t.workspace.root);
    expect(job.executable).toBe('/fake/ars-claude');
    expect(job.limits?.timeoutMs).toBe(120_000);
    expect(job.prompt).toBe(
      '/ars-citation-check\n\nCheck citations against the bibliography at references.bib. ' +
        'Reply with only a single JSON object matching ' +
        '{"version":1,"checked":<int>,"unresolved":[{"key":"...","reason":"..."}],"warnings":[...]}.',
    );
    expect(job.output).toEqual({ type: 'json-schema', schema: ARS_REPORT_SCHEMA });
    expect(JSON.parse(ARS_REPORT_SCHEMA)).toMatchObject({ required: ['checked', 'unresolved'] });
  });

  it('testCitationCheckAcceptsAFencedReply', async () => {
    const t = await inMemory();
    t.agents.reply('Here:\n```json\n{"checked":1,"unresolved":[]}\n```');
    const report = await t.ars.checkCitations('references.bib');
    expect(report.failure).toBeUndefined();
    expect(report.checked).toBe(1);
  });

  it('testCitationCheckReplyWithoutTheReportShapeIsAFailure', async () => {
    const t = await inMemory();
    t.agents.reply('All citations look fine to me.');
    const report = await t.ars.checkCitations('references.bib');
    expect(report.failure).toBe(
      'ARS replied without the expected JSON report:\nAll citations look fine to me.',
    );
    expect(report.checked).toBe(0);
  });

  it('keeps only the first 500 characters of a reply that is not the report', async () => {
    const t = await inMemory();
    t.agents.reply('x'.repeat(900));
    const report = await t.ars.checkCitations('references.bib');
    expect(report.failure).toBe(
      `ARS replied without the expected JSON report:\n${'x'.repeat(500)}`,
    );
  });

  it('testCitationCheckReplyThatMissesRequiredFieldsIsAFailure (the agent layer reports it as invalid output)', async () => {
    const t = await inMemory();
    t.agents.behavior = () => ({ status: 'invalid_output', text: '{"version":1}' });
    expect((await t.ars.checkCitations('references.bib')).failure).toBe(
      'ARS replied without the expected JSON report:\n{"version":1}',
    );
  });

  it('testCitationCheckOnAnEngineWithoutSkillsIsRefusedWithTheReason', async () => {
    const t = await inMemory();
    t.agents.behavior = () => ({
      status: 'failed',
      text: '',
      error: "Engine 'plain' lacks the capability claude code skills that this job needs.",
    });
    const report = await t.ars.checkCitations('references.bib');
    expect(report.failure).toBe(
      "ARS check failed: Engine 'plain' lacks the capability claude code skills that this job needs.",
    );
  });

  it('testCitationCheckTimeoutAndFailureMessages', async () => {
    const t = await inMemory();
    t.agents.behavior = () => ({ status: 'timed_out', text: '' });
    expect((await t.ars.checkCitations('references.bib')).failure).toBe(
      'ARS did not answer within 120 seconds.',
    );
    t.agents.behavior = () => ({ status: 'failed', text: '', error: 'exploded' });
    expect((await t.ars.checkCitations('references.bib')).failure).toBe(
      'ARS check failed: exploded',
    );
    t.agents.behavior = () => ({ status: 'cancelled', text: '' });
    expect((await t.ars.checkCitations('references.bib')).failure).toBe(
      'The citation check was cancelled.',
    );
  });

  it('a failure without an error text reads "null", as the Kotlin string template does', async () => {
    const t = await inMemory();
    t.agents.behavior = () => ({ status: 'failed', text: '' });
    expect((await t.ars.checkCitations('references.bib')).failure).toBe('ARS check failed: null');
  });

  it('an exception from the agent layer is a failure with its message', async () => {
    const t = await inMemory();
    t.agents.behavior = () => {
      throw new Error('no engine');
    };
    expect((await t.ars.checkCitations('references.bib')).failure).toBe(
      'ARS check failed: no engine',
    );
  });

  it('a cli that cannot start is a failure, never a report with zero unresolved', async () => {
    const t = await inMemory();
    t.agents.behavior = () => ({
      status: 'failed',
      text: '',
      error: 'spawn /nonexistent/acadus-test/claude ENOENT',
      engineUnavailable: true,
    });
    const report = await t.ars.checkCitations('references.bib');
    expect(report.failure).toBeTruthy();
    expect(report.checked).toBe(0);
  });

  it('shows the progress text', async () => {
    const t = await inMemory();
    t.agents.reply('{"checked":0,"unresolved":[]}');
    const messages: (string | undefined)[] = [];
    await t.ars.checkCitations(
      'x.bib',
      operation({ progress: { report: (s) => messages.push(s.message) } }),
    );
    expect(messages).toEqual(['Checking citations via ARS...']);
  });

  it('testOffModeIsAFailure', async () => {
    const t = await inMemory('off');
    expect((await t.ars.checkCitations('references.bib')).failure).toBe('ARS is not configured');
    expect(t.agents.jobs).toEqual([]);
  });
});

describe('isConfigured', () => {
  it('is false for off, and needs a non-blank path in the other modes', async () => {
    const t = await inMemory('off');
    expect(t.ars.isConfigured()).toBe(false);
    await t.platform.settings.update('acadus.citations.mode', 'claude-cli', 'user');
    expect(t.ars.isConfigured()).toBe(true);
    await t.platform.settings.update('acadus.citations.claudeExecutablePath', '  ', 'user');
    expect(t.ars.isConfigured()).toBe(false);
    await t.platform.settings.update('acadus.citations.mode', 'local-scripts', 'user');
    expect(t.ars.isConfigured()).toBe(true);
    await t.platform.settings.update('acadus.citations.arsCheckoutPath', '', 'user');
    expect(t.ars.isConfigured()).toBe(false);
  });
});

describe('ArsAdapter through local scripts', () => {
  const json = '{"version":1,"checked":3,"unresolved":[{"key":"foo"}],"warnings":[]}';

  it('takes the result of the first run when it prints the JSON report (one process start)', async () => {
    const t = await inMemory('local-scripts');
    t.process.when(
      ['python3', '/fake/ars/scripts/verify_passport.py', '--json', 'references.bib'],
      { stdout: json },
    );
    const report = await t.ars.checkCitations('references.bib');
    expect(report.checked).toBe(3);
    expect(report.unresolvedDetails).toEqual([{ key: 'foo', reason: 'not found' }]);
    expect(t.process.calls).toHaveLength(1);
    expect(t.process.calls[0]?.cwd).toBe(t.workspace.root);
    expect(t.process.calls[0]?.timeoutMs).toBe(120_000);
  });

  it('falls back to the line-based parse when no JSON is printed', async () => {
    const t = await inMemory('local-scripts');
    t.process.when(['python3', '*', '--json', '*'], { stdout: 'plain' });
    t.process.when(['python3', '/fake/ars/scripts/verify_passport.py', 'references.bib'], {
      stdout: 'UNRESOLVED foo\nok bar\n\n  not found: baz  \n',
      stderr: 'warn',
    });
    const report = await t.ars.checkCitations('references.bib');
    expect(report.checked).toBe(3);
    expect(report.unresolved).toEqual(['UNRESOLVED foo', 'not found: baz']);
    expect(report.raw).toBe('UNRESOLVED foo\nok bar\n\n  not found: baz  \n\n---\nwarn');
    expect(t.process.calls).toHaveLength(2);
  });

  it('reports a script that exits with an error, with stderr and then stdout, cut at 500 characters', async () => {
    const t = await inMemory('local-scripts');
    t.process.when(['python3', '*', '--json', '*'], { exitCode: 1 });
    t.process.when(['python3', '*', '*'], { exitCode: 1, stderr: 'E'.repeat(800), stdout: 'out' });
    expect((await t.ars.checkCitations('r.bib')).failure).toBe(
      `The ARS script exited with code 1:\n${'E'.repeat(500)}`,
    );
    const u = await inMemory('local-scripts');
    u.process.when(['python3', '*', '--json', '*'], { exitCode: 1 });
    u.process.when(['python3', '*', '*'], { exitCode: 2, stdout: 'only stdout' });
    expect((await u.ars.checkCitations('r.bib')).failure).toBe(
      'The ARS script exited with code 2:\nonly stdout',
    );
  });

  it('reports a timeout and a cancellation', async () => {
    const t = await inMemory('local-scripts');
    t.process.when(['python3', '*', '--json', '*'], { stdout: '' });
    t.process.when(['python3', '*', '*'], { hang: true });
    const source = new CancellationTokenSource();
    const pending = t.ars.checkCitations('r.bib', operation({ token: source.token }));
    await new Promise((resolve) => setTimeout(resolve, 20));
    source.cancel();
    expect((await pending).failure).toBe('The citation check was cancelled.');
  });

  it('reports a script that takes too long', async () => {
    const t = await inMemory('local-scripts');
    t.process.when(['python3', '*', '--json', '*'], { stdout: '' });
    t.process.when(['python3', '*', '*'], { hang: true });
    // The fake honours the spec's timeout in real time, so shorten it through a wrapper.
    const original = t.process.run.bind(t.process);
    t.process.run = (spec) => original({ ...spec, timeoutMs: 30 });
    expect((await t.ars.checkCitations('r.bib')).failure).toBe(
      'The ARS script did not finish within 120 seconds.',
    );
  });

  it('python3 missing from PATH is a failure', async () => {
    const t = await inMemory('local-scripts');
    const report = await t.ars.checkCitations('r.bib');
    expect(report.failure).toMatch(/^ARS check failed: /);
    expect(report.checked).toBe(0);
  });

  it('shows the progress text of the scripts', async () => {
    const t = await inMemory('local-scripts');
    t.process.when(['python3', '*', '--json', '*'], { stdout: json });
    const messages: (string | undefined)[] = [];
    await t.ars.checkCitations(
      'r.bib',
      operation({ progress: { report: (s) => messages.push(s.message) } }),
    );
    expect(messages).toEqual(['Checking citations via ARS scripts...']);
  });
});

describe('checkProjectCitations', () => {
  it('testMissingBibliographyIsAFailureBeforeArsRuns', async () => {
    const project = await projects.create();
    const agents = new FakeAgentService();
    const { workspace, platform } = createRealWorkspace(project.dir, {
      registrations: [registerReferencesServices, (r) => r.register(AgentServiceKey, () => agents)],
    });
    await platform.settings.update('acadus.citations.mode', 'claude-cli', 'user');
    const report = await workspace.get(ArsAdapterKey).checkProjectCitations();
    expect(report.failure).toContain('No bibliography found');
    expect(report.failure).toBe(
      'No bibliography found. Declare the .bib file with \\bibliography{} or \\addbibresource{} in the root document.',
    );
    expect(agents.jobs).toEqual([]);
  });

  it('is a failure when ARS is not configured, before looking for a bibliography', async () => {
    const t = await inMemory('off');
    expect((await t.ars.checkProjectCitations()).failure).toBe('ARS is not configured');
  });

  it('checks the first declared bibliography that exists, by its absolute path', async () => {
    const project = await projects.create(undefined, {
      files: {
        'paper/main.tex': '\\documentclass{article}\\bibliography{refs,extra}',
        'paper/extra.bib': '@misc{b, title={B}}',
        'paper/refs.bib': '@misc{a, title={A}}',
      },
    });
    const agents = new FakeAgentService().reply('{"checked":2,"unresolved":[]}');
    const { workspace, platform } = createRealWorkspace(project.dir, {
      registrations: [registerReferencesServices, (r) => r.register(AgentServiceKey, () => agents)],
    });
    await platform.settings.update('acadus.citations.mode', 'claude-cli', 'user');
    const report = await workspace.get(ArsAdapterKey).checkProjectCitations();
    expect(report.checked).toBe(2);
    expect(agents.jobs[0]?.prompt).toContain(`at ${path.join(project.dir, 'paper/refs.bib')}. `);
    expect(await workspace.get(BibSyncServiceKey).bibliographyFiles()).toHaveLength(2);
    await mkdir(path.join(project.dir, 'x'), { recursive: true });
    await writeFile(path.join(project.dir, 'x/keep'), '');
  });
});

describe('report parsing', () => {
  it('testTolerates a code fence and prose around the object', () => {
    const report = parseArsJsonReport('Sure! ```json\n{"checked": 2, "unresolved": []}\n``` done');
    expect(report).toMatchObject({
      checked: 2,
      unresolved: [],
      raw: '{"checked": 2, "unresolved": []}',
    });
  });

  it('returns undefined for no braces, a bad shape or malformed JSON', () => {
    expect(parseArsJsonReport('no json here')).toBeUndefined();
    expect(parseArsJsonReport('}{')).toBeUndefined();
    expect(parseArsJsonReport('{}')).toMatchObject({ checked: 0, unresolved: [] });
    expect(parseArsJsonReport('{"checked":"x"}')).toBeUndefined();
    expect(parseArsJsonReport('{"checked":1.5}')).toBeUndefined();
    expect(parseArsJsonReport('{"checked":1,"unresolved":{}}')).toBeUndefined();
    expect(parseArsJsonReport('{"checked":1,"unresolved":[{"reason":"x"}]}')).toBeUndefined();
    expect(
      parseArsJsonReport('{"checked":1,"unresolved":[{"key":"a","reason":5}]}'),
    ).toBeUndefined();
    expect(parseArsJsonReport('{"checked":1,"warnings":[1]}')).toBeUndefined();
    expect(parseArsJsonReport('{"version":"1"}')).toBeUndefined();
    expect(parseArsJsonReport('{"checked":1,')).toBeUndefined();
    // The text from the first { to the last } is what is parsed, so an array around it is skipped.
    expect(parseArsJsonReport('[{"checked":1}]')?.checked).toBe(1);
  });

  it('defaults a missing reason to "not found", ignores unknown fields and keeps unicode', () => {
    const report = parseArsJsonReport(
      '{"checked":1,"extra":true,"unresolved":[{"key":"müller2020 😀"}]}',
    );
    expect(report?.unresolvedDetails).toEqual([{ key: 'müller2020 😀', reason: 'not found' }]);
  });

  it('uses the first { and the last } even with braces in prose', () => {
    expect(parseArsJsonReport('see {note} then {"checked":1,"unresolved":[]}')).toBeUndefined();
  });

  it('legacy parsing counts non-blank lines and keeps stderr in raw', () => {
    const report =
      parseArsJsonReport('') ?? parseArsLegacyOutput('a\n\nUNRESOLVED b\r\nNOT FOUND c', '');
    expect(report.checked).toBe(3);
    expect(report.unresolved).toEqual(['UNRESOLVED b', 'NOT FOUND c']);
    expect(report.raw).toBe('a\n\nUNRESOLVED b\r\nNOT FOUND c');
  });
});

describe('summarizeCitationReport', () => {
  it('a failed check is reported as a failure, not as all citations resolved', () => {
    const message = summarizeCitationReport(
      failedCitationReport('ARS check failed: claude not found'),
    );
    expect(message).toBe(
      'The citation check did not complete.\n\nARS check failed: claude not found',
    );
    expect(isCitationReportWarning(failedCitationReport('x'))).toBe(true);
  });

  it('a check that looked at nothing says so', () => {
    const report = {
      checked: 0,
      unresolved: [],
      unresolvedDetails: [],
      warnings: ['w'],
      raw: '{}',
    };
    expect(summarizeCitationReport(report)).toBe(
      'ARS finished without checking any citations. Check that the manuscript cites entries from its bibliography.\n\nWarnings:\n  ! w',
    );
    expect(isCitationReportWarning(report)).toBe(true);
  });

  it('a clean check reports the count', () => {
    const report = { checked: 3, unresolved: [], unresolvedDetails: [], warnings: [], raw: '{}' };
    expect(summarizeCitationReport(report)).toBe('All 3 citations resolved successfully.');
    expect(isCitationReportWarning(report)).toBe(false);
  });

  it('lists unresolved keys with reasons and the warnings', () => {
    const report = {
      checked: 5,
      unresolved: ['a', 'b'],
      unresolvedDetails: [
        { key: 'a', reason: 'no DOI' },
        { key: 'b', reason: 'not found' },
      ],
      warnings: ['w1', 'w2'],
      raw: '',
    };
    expect(summarizeCitationReport(report)).toBe(
      'Checked 5 citations.\nUnresolved (2):\n  - a: no DOI\n  - b: not found\n\nWarnings:\n  ! w1\n  ! w2',
    );
  });

  it('lists bare keys when no details are known (the legacy scripts)', () => {
    const report = {
      checked: 2,
      unresolved: ['UNRESOLVED a'],
      unresolvedDetails: [],
      warnings: [],
      raw: '',
    };
    expect(summarizeCitationReport(report)).toBe(
      'Checked 2 citations.\nUnresolved (1):\n  - UNRESOLVED a',
    );
  });

  it('a report with unresolved keys but no checked count is not "nothing checked"', () => {
    const report = { checked: 0, unresolved: ['a'], unresolvedDetails: [], warnings: [], raw: '' };
    expect(summarizeCitationReport(report)).toContain('Unresolved (1)');
    expect(isCitationReportWarning(report)).toBe(true);
  });
});
