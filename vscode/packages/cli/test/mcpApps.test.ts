import { readFile } from 'node:fs/promises';
import { PassThrough } from 'node:stream';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { RESOURCE_MIME_TYPE, RESOURCE_URI_META_KEY } from '@modelcontextprotocol/ext-apps/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { staleReasonLabel, type StaleReason } from '@acadus/core';
import type { TempProject } from '@acadus/core/testing';
import {
  CARD_MIME_TYPE,
  CARD_TOOLS,
  cardResources,
  readCard,
  REWRITE_CARD_URI,
  STATUS_CARD_URI,
} from '../src/mcp/apps/resources';
import {
  callArgs,
  cardCalls,
  decisionMessage,
  explainLines,
  groupStale,
  parseToolResult,
  pdfLine,
  projectName,
  projectPathOf,
  reasonLabel,
  regenerationSummary,
  rewritesOf,
  sentenceDiff,
  statusHeadline,
  type StatusResult,
  type ToolResultLike,
} from '../src/mcp/apps/logic';
import { runMcp } from '../src/mcp/run';
import { hasPython, makeHome, type Sandbox, tinyProject } from './helpers';

/** A tool result as a card reads it. */
function parsed(result: unknown) {
  return parseToolResult(result as ToolResultLike);
}

function status(over: Partial<StatusResult> = {}): StatusResult {
  return {
    acadusEnabled: true,
    projectDir: '/home/ada/papers/iris',
    producerCount: 2,
    artifactCount: 4,
    staleArtifacts: [],
    problems: [],
    pdfCurrent: null,
    pendingRewrites: 0,
    ...over,
  };
}

describe('the card resources', () => {
  it('use the MIME type and meta key of the MCP Apps SDK', () => {
    expect(CARD_MIME_TYPE).toBe(RESOURCE_MIME_TYPE);
    for (const resource of cardResources()) {
      expect(resource.uri).toMatch(/^ui:\/\//);
      expect(resource.mimeType).toBe(RESOURCE_MIME_TYPE);
    }
    expect(RESOURCE_URI_META_KEY).toBe('ui/resourceUri');
  });

  it('are self-contained HTML documents with the bundled script and styles', () => {
    for (const uri of [STATUS_CARD_URI, REWRITE_CARD_URI]) {
      const html = readCard(uri)!.contents[0]!.text;
      expect(html.startsWith('<!DOCTYPE html>')).toBe(true);
      expect(html).toMatch(/<script>[\s\S]{2000,}<\/script>/);
      expect(html).toMatch(/<style>[\s\S]{500,}<\/style>/);
      // Nothing to fetch: no URL, no external script, stylesheet, font or import.
      expect(html).not.toMatch(/https?:\/\//);
      expect(html).not.toMatch(/<script[^>]+src=|<link\b|@import|url\(/);
      // The bundle closes no element early.
      expect(html.match(/<\/script>/g)).toHaveLength(1);
    }
    expect(readCard(STATUS_CARD_URI)!.contents[0]!.text).toContain('data-card="status"');
    expect(readCard(REWRITE_CARD_URI)!.contents[0]!.text).toContain('data-card="rewrites"');
    expect(readCard('ui://acadus/nope.html')).toBeUndefined();
  });

  it('stay small', () => {
    const html = readCard(STATUS_CARD_URI)!.contents[0]!.text;
    expect(html.length).toBeLessThan(60_000);
  });
});

describe('the card logic', () => {
  it('reads JSON text results, structured content and errors', () => {
    expect(parseToolResult({ content: [{ type: 'text', text: '{"a":1}' }] })).toEqual({
      ok: true,
      value: { a: 1 },
    });
    expect(
      parseToolResult({ content: [{ type: 'text', text: 'x' }], structuredContent: { b: 2 } }),
    ).toEqual({ ok: true, value: { b: 2 } });
    expect(
      parseToolResult({ content: [{ type: 'text', text: 'No project' }], isError: true }),
    ).toEqual({ ok: false, message: 'No project' });
    expect(parseToolResult({ content: [{ type: 'text', text: 'plain' }] })).toEqual({
      ok: false,
      message: 'plain',
    });
  });

  it('labels every stale reason as core does', () => {
    const reasons: StaleReason[] = [
      'INPUT_CHANGED',
      'OUTPUT_MISSING',
      'NEVER_PRODUCED',
      'VALUE_MISMATCH',
      'OUTPUT_DRIFTED',
      'FINGERPRINT_VERSION',
    ];
    for (const reason of reasons) {
      expect(reasonLabel(reason.toLowerCase())).toBe(staleReasonLabel(reason));
    }
    expect(reasonLabel('something_new')).toBe('something new');
  });

  it('groups stale results by producer in the order they come', () => {
    const groups = groupStale([
      { artifactId: 'acc', producerId: 'train', reason: 'input_changed' },
      { artifactId: 'fig', producerId: 'plot', reason: 'output_missing' },
      { artifactId: 'loss', producerId: 'train', reason: 'input_changed' },
      { artifactId: 'orphan', producerId: null, reason: 'never_produced' },
    ]);
    expect(groups.map((g) => g.producerId)).toEqual(['train', 'plot', null]);
    expect(groups[0]!.artifacts).toEqual([
      { artifactId: 'acc', reason: 'input_changed', label: 'Input changed' },
      { artifactId: 'loss', reason: 'input_changed', label: 'Input changed' },
    ]);
  });

  it('says in one line whether the results are current', () => {
    expect(statusHeadline(status())).toBe('All 4 results are current.');
    expect(statusHeadline(status({ artifactCount: 1 }))).toBe('The one result is current.');
    expect(
      statusHeadline(
        status({
          staleArtifacts: [
            { artifactId: 'a', producerId: 'p', reason: 'input_changed' },
            { artifactId: 'b', producerId: 'q', reason: 'input_changed' },
          ],
        }),
      ),
    ).toBe('2 results out of date, from 2 producers.');
    expect(statusHeadline(status({ acadusEnabled: false }))).toBe(
      'This folder is not an Acadus project yet.',
    );
    expect(pdfLine(status())).toBeNull();
    expect(pdfLine(status({ pdfCurrent: false }))).toBe('The PDF is older than the manuscript.');
    expect(projectName('/home/ada/papers/iris/')).toBe('iris');
    expect(projectName('C:\\work\\paper')).toBe('paper');
  });

  it('highlights the changed numbers of a rewrite', () => {
    const diff = sentenceDiff(
      'The model reaches 91.20% accuracy on 150 samples.',
      'The model reaches 93.00% accuracy on 150 samples.',
    );
    expect(diff.before.filter((s) => s.changed).map((s) => s.text)).toEqual(['91.20%']);
    expect(diff.after.filter((s) => s.changed).map((s) => s.text)).toEqual(['93.00%']);
    expect(diff.after.map((s) => s.text).join('')).toBe(
      'The model reaches 93.00% accuracy on 150 samples.',
    );
  });

  it('joins neighbouring changes and leaves equal sentences unmarked', () => {
    const diff = sentenceDiff('from 3 to 7 runs', 'from 4 to 9 runs');
    expect(diff.after).toEqual([
      { text: 'from ', changed: false },
      { text: '4', changed: true },
      { text: ' to ', changed: false },
      { text: '9', changed: true },
      { text: ' runs', changed: false },
    ]);
    const same = sentenceDiff('No change here.', 'No change here.');
    expect(same.before).toEqual([{ text: 'No change here.', changed: false }]);
    const words = sentenceDiff('a b c', 'a x y c');
    expect(words.after.filter((s) => s.changed).map((s) => s.text)).toEqual(['x y']);
  });

  it('builds the tool calls with the project of the call that opened the card', () => {
    expect(projectPathOf({ projectPath: '/p' })).toBe('/p');
    expect(projectPathOf({ projectPath: '' })).toBeUndefined();
    expect(projectPathOf(undefined)).toBeUndefined();
    expect(callArgs(undefined, { a: 1 })).toEqual({ a: 1 });
    expect(cardCalls.approve('r1', '/p')).toEqual({
      name: 'acadus_apply_rewrite',
      arguments: { projectPath: '/p', rewriteId: 'r1' },
    });
    expect(cardCalls.reject('r1')).toEqual({
      name: 'acadus_discard_rewrite',
      arguments: { rewriteId: 'r1' },
    });
    expect(cardCalls.regenerate('train')).toEqual({
      name: 'acadus_regenerate',
      arguments: { producerId: 'train' },
    });
    expect(cardCalls.regenerateAll('/p')).toEqual({
      name: 'acadus_regenerate_all_stale',
      arguments: { projectPath: '/p' },
    });
    expect(cardCalls.explain('train').name).toBe('acadus_explain_freshness');
    expect(cardCalls.status().name).toBe('acadus_status');
    expect(cardCalls.listRewrites().name).toBe('acadus_list_pending_rewrites');
  });

  it('summarizes a regeneration, an explanation and a decision', () => {
    expect(
      regenerationSummary({
        runs: [
          { producerId: 'train', succeeded: true, notRunReason: null },
          { producerId: 'plot', succeeded: false, notRunReason: null },
          { producerId: 'skip', succeeded: false, notRunReason: 'upstream failed' },
        ],
        proposedRewrites: [],
        remainingStale: [{ artifactId: 'fig', producerId: 'plot', reason: 'input_changed' }],
        valueChanges: [{ artifactId: 'acc' }],
      }),
    ).toBe('Ran 2 producers, 1 failed: plot. 1 value changed. 1 result still out of date.');
    expect(
      explainLines({
        producerId: 'train',
        inputs: [
          { path: 'train.py', currentHash: 'abc' },
          { path: 'data.csv', currentHash: 'missing' },
        ],
        inputsHashMatches: false,
        artifacts: [],
        lastProduced: { commit: '0123456789', at: '2026-12-01T10:00:00Z', dirtyWorkingTree: true },
      }),
    ).toEqual([
      'Its inputs changed since the last run.',
      'Last run 2026-12-01T10:00:00Z at commit 0123456, with uncommitted changes.',
      'Missing inputs: data.csv.',
      'Inputs: train.py, data.csv.',
    ]);
    const where = { file: 'main.tex', line: 4 };
    expect(decisionMessage({ rewriteId: 'r', applied: true, reason: null }, where, true)).toBe(
      'Applied the rewrite in main.tex:4.',
    );
    expect(
      decisionMessage({ rewriteId: 'r', applied: false, reason: 'text changed' }, where, true),
    ).toBe('The rewrite in main.tex:4 was not applied: text changed.');
    expect(decisionMessage({ rewriteId: 'r', applied: false, reason: null }, where, false)).toBe(
      'Rejected the rewrite in main.tex:4.',
    );
    expect(rewritesOf({ rewrites: [] })).toEqual([]);
    expect(rewritesOf({ proposedRewrites: [] })).toEqual([]);
    expect(rewritesOf({ runs: [] })).toBeNull();
  });
});

describe('the cards over the MCP server', () => {
  let project: TempProject;
  let home: Sandbox;
  let client: Client;
  let finished: Promise<void>;

  beforeEach(async () => {
    project = await tinyProject();
    home = await makeHome();
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    finished = runMcp({
      projectDir: project.dir,
      env: { PATH: process.env['PATH'], ACADUS_RUNNER_DEFAULT: 'built-in' },
      stdin: new PassThrough(),
      stdout: new PassThrough(),
      stderr: new PassThrough(),
      homeDir: home.home,
      version: '9.9.9',
      transport: serverSide,
    });
    // A client that announces MCP Apps support, as a host that renders cards does.
    client = new Client(
      { name: 'apps-host', version: '1' },
      {
        capabilities: {
          extensions: { 'io.modelcontextprotocol/ui': { mimeTypes: [RESOURCE_MIME_TYPE] } },
        },
      },
    );
    await client.connect(clientSide);
  });

  afterEach(async () => {
    await client.close();
    await finished;
    await project.dispose();
    await home.dispose();
  });

  it('lists and reads the two cards', async () => {
    const { resources } = await client.listResources();
    expect(resources.map((r) => [r.uri, r.mimeType])).toEqual([
      [STATUS_CARD_URI, RESOURCE_MIME_TYPE],
      [REWRITE_CARD_URI, RESOURCE_MIME_TYPE],
    ]);
    const read = await client.readResource({ uri: STATUS_CARD_URI });
    const content = read.contents[0] as { mimeType: string; text: string; _meta?: unknown };
    expect(content.mimeType).toBe(RESOURCE_MIME_TYPE);
    expect(content.text).toContain('data-card="status"');
    expect(content._meta).toEqual({ ui: { prefersBorder: true } });
    await expect(client.readResource({ uri: 'ui://acadus/nope.html' })).rejects.toThrow(
      /Unknown resource/,
    );
  });

  it('names a card in the _meta of the status, rewrite and regeneration tools only', async () => {
    const { tools } = await client.listTools();
    const withCard = Object.fromEntries(
      tools
        .filter((t) => t._meta !== undefined)
        .map((t) => [t.name, (t._meta as { ui: { resourceUri: string } }).ui.resourceUri]),
    );
    expect(withCard).toEqual(CARD_TOOLS);
    const status = tools.find((t) => t.name === 'acadus_status')!;
    expect(status._meta).toEqual({
      ui: { resourceUri: STATUS_CARD_URI },
      [RESOURCE_URI_META_KEY]: STATUS_CARD_URI,
    });
    const urisRead = new Set(Object.values(CARD_TOOLS));
    for (const uri of urisRead) expect(readCard(uri)).toBeDefined();
  });

  it('keeps the text result of a tool with a card', async () => {
    const result = (await client.callTool({ name: 'acadus_status', arguments: {} })) as {
      content: { type: string; text: string }[];
      structuredContent?: unknown;
    };
    expect(result.structuredContent).toBeUndefined();
    expect(result.content).toHaveLength(1);
    const parsed = parseToolResult(result);
    expect(parsed.ok && statusHeadline(parsed.value as unknown as StatusResult)).toBe(
      '1 result out of date, from 1 producer.',
    );
  });

  it.skipIf(!hasPython())(
    'runs the calls the status card makes, and the card reads their results',
    async () => {
      const first = parsed(await client.callTool(cardCalls.status(project.dir)));
      expect(first.ok).toBe(true);
      const groups = groupStale(
        (first.ok ? (first.value as unknown as StatusResult) : status()).staleArtifacts,
      );
      expect(groups.map((g) => g.producerId)).toEqual(['summary']);

      const explained = parsed(await client.callTool(cardCalls.explain('summary', project.dir)));
      expect(explained.ok).toBe(true);

      const regenerated = parsed(await client.callTool(cardCalls.regenerateAll(project.dir)));
      expect(regenerated.ok).toBe(true);
      expect(
        regenerationSummary(regenerated.ok ? (regenerated.value as never) : (null as never)),
      ).toBe('Ran 1 producer. 1 value changed.');

      const after = parsed(await client.callTool(cardCalls.status(project.dir)));
      expect(after.ok && statusHeadline(after.value as unknown as StatusResult)).toBe(
        'The one result is current.',
      );
      const listed = parsed(await client.callTool(cardCalls.listRewrites(project.dir)));
      expect(listed.ok && rewritesOf(listed.value)).toEqual([]);
    },
  );

  /** Regenerate once, then quote the value in prose and change it, so a substitution rewrite is proposed. */
  async function proposeRewrite(): Promise<void> {
    const { writeFile } = await import('node:fs/promises');
    await client.callTool(cardCalls.regenerateAll());
    await writeFile(
      project.resolve('main.tex'),
      [
        '\\documentclass{article}',
        '\\newcommand{\\acadusvalue}[1]{#1}',
        '\\begin{document}',
        '',
        'Our model reaches \\acadusvalue{accuracy}, so 93.00% of the flowers are named right.',
        '',
        '\\end{document}',
        '',
      ].join('\n'),
    );
    await writeFile(
      project.resolve('scripts/summary.py'),
      'import json, pathlib\npathlib.Path("results").mkdir(exist_ok=True)\npathlib.Path("results/summary.json").write_text(json.dumps({"accuracy": 0.95}))\n',
    );
  }

  it.skipIf(!hasPython())(
    'shows the rewrite a regeneration proposes and applies it when the card approves',
    async () => {
      await proposeRewrite();
      const report = parsed(await client.callTool(cardCalls.regenerateAll()));
      const proposed = report.ok ? rewritesOf(report.value) : null;
      expect(proposed).toHaveLength(1);
      const rewrite = proposed![0]!;
      expect(rewrite).toMatchObject({ file: 'main.tex', line: 5 });
      const diff = sentenceDiff(rewrite.original, rewrite.proposed);
      expect(diff.before.filter((s) => s.changed).map((s) => s.text)).toEqual(['93.00%']);
      expect(diff.after.filter((s) => s.changed).map((s) => s.text)).toEqual(['95.00%']);

      const listed = parsed(await client.callTool(cardCalls.listRewrites()));
      expect(listed.ok && rewritesOf(listed.value)?.map((r) => r.rewriteId)).toEqual([
        rewrite.rewriteId,
      ]);
      // Nothing is written before the click.
      expect(await readFile(project.resolve('main.tex'), 'utf8')).toContain('so 93.00%');

      const decision = parsed(await client.callTool(cardCalls.approve(rewrite.rewriteId)));
      expect(decision.ok && decisionMessage(decision.value as never, rewrite, true)).toBe(
        'Applied the rewrite in main.tex:5.',
      );
      expect(await readFile(project.resolve('main.tex'), 'utf8')).toContain('so 95.00%');
      const after = parsed(await client.callTool(cardCalls.listRewrites()));
      expect(after.ok && rewritesOf(after.value)).toEqual([]);
    },
  );

  it.skipIf(!hasPython())('drops a rewrite the card rejects and leaves the text', async () => {
    await proposeRewrite();
    const report = parsed(await client.callTool(cardCalls.regenerateAll()));
    const rewrite = (report.ok ? rewritesOf(report.value) : null)![0]!;
    const decision = parsed(await client.callTool(cardCalls.reject(rewrite.rewriteId)));
    expect(decision.ok && decisionMessage(decision.value as never, rewrite, false)).toBe(
      'Rejected the rewrite in main.tex:5.',
    );
    expect(await readFile(project.resolve('main.tex'), 'utf8')).toContain('so 93.00%');
    const status = parsed(await client.callTool(cardCalls.status()));
    expect(status.ok && (status.value as unknown as StatusResult).pendingRewrites).toBe(0);
  });
});
