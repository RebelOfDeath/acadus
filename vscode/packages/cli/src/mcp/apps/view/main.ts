/**
 * The two MCP Apps cards of `acadus mcp`, in one bundle: the status card and the rewrite review card. The
 * HTML of each resource sets `data-card` on the body, and this script renders that card from the tool
 * result the host sends, then calls the server's tools when the person clicks a button.
 */
import {
  cardCalls,
  decisionMessage,
  explainLines,
  type FreshnessReport,
  groupStale,
  isRegeneration,
  isStatus,
  location,
  parseToolResult,
  pdfLine,
  plural,
  projectName,
  projectPathOf,
  regenerationSummary,
  type Rewrite,
  type RewriteDecision,
  rewritesOf,
  sentenceDiff,
  statusHeadline,
  type StatusResult,
  type ToolResultLike,
} from '../logic';
import { applyHostContext, Bridge } from './bridge';

type Card = 'status' | 'rewrites';

interface State {
  card: Card;
  /** Set once the first tool result arrived. */
  loaded: boolean;
  error: string | null;
  status: StatusResult | null;
  rewrites: Rewrite[] | null;
  runSummary: string | null;
  explanations: Map<string, string[] | string>;
  open: Set<string>;
  busy: boolean;
  message: string;
}

const card: Card = document.body.dataset['card'] === 'rewrites' ? 'rewrites' : 'status';
const state: State = {
  card,
  loaded: false,
  error: null,
  status: null,
  rewrites: null,
  runSummary: null,
  explanations: new Map(),
  open: new Set(),
  busy: false,
  message: '',
};
let project: string | undefined;

const bridge = new Bridge(card === 'status' ? 'acadus-status-card' : 'acadus-rewrite-card', {
  onToolInput: (args) => {
    project = projectPathOf(args);
  },
  onToolResult: (result) => {
    showResult(result);
  },
  onToolCancelled: () => {
    state.loaded = true;
    state.error = 'The tool call was cancelled.';
    render();
  },
  onHostContext: (context) => applyHostContext(context),
});

// ---------------------------------------------------------------------------------------------------------
// Data

function showResult(result: ToolResultLike): void {
  state.loaded = true;
  const parsed = parseToolResult(result);
  if (!parsed.ok) {
    state.error = parsed.message;
    render();
    return;
  }
  state.error = null;
  const value = parsed.value;
  if (isStatus(value)) {
    state.status = value;
    if (value.pendingRewrites === 0) state.rewrites = null;
  }
  if (isRegeneration(value)) state.runSummary = regenerationSummary(value);
  const rewrites = rewritesOf(value);
  if (rewrites !== null) state.rewrites = rewrites;
  render();
  if (
    state.card === 'status' &&
    state.status !== null &&
    state.status.pendingRewrites > 0 &&
    state.rewrites === null &&
    bridge.canCallTools()
  ) {
    void loadRewrites();
  }
}

async function call(nameAndArgs: {
  name: string;
  arguments: Record<string, unknown>;
}): Promise<{ ok: true; value: Record<string, unknown> } | { ok: false; message: string }> {
  try {
    return parseToolResult(await bridge.callTool(nameAndArgs));
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : String(error) };
  }
}

async function loadRewrites(): Promise<void> {
  const result = await call(cardCalls.listRewrites(project));
  state.rewrites = result.ok ? (rewritesOf(result.value) ?? []) : [];
  render();
}

/** Run one action: the buttons ignore clicks while it runs, and the live region says what happened. */
async function act(busyMessage: string, action: () => Promise<string>): Promise<void> {
  if (state.busy) return;
  state.busy = true;
  state.message = busyMessage;
  render();
  try {
    state.message = await action();
  } catch (error) {
    state.message = error instanceof Error ? error.message : String(error);
  } finally {
    state.busy = false;
    render();
  }
}

async function refresh(): Promise<void> {
  if (state.card === 'status') {
    const status = await call(cardCalls.status(project));
    if (status.ok && isStatus(status.value)) {
      state.status = status.value;
      state.explanations.clear();
      state.open.clear();
      if (status.value.pendingRewrites > 0) await loadRewrites();
      else state.rewrites = null;
    }
  } else {
    await loadRewrites();
  }
}

function regenerate(producerId: string | null): void {
  void act(
    producerId === null ? 'Regenerating the stale results.' : `Regenerating ${producerId}.`,
    async () => {
      const result = await call(
        producerId === null
          ? cardCalls.regenerateAll(project)
          : cardCalls.regenerate(producerId, project),
      );
      if (!result.ok) return result.message;
      const summary = isRegeneration(result.value) ? regenerationSummary(result.value) : 'Done.';
      await bridge.updateModelContext(
        `In the Acadus status card the user regenerated ${producerId ?? 'all stale results'}. ${summary}`,
      );
      await refresh();
      return summary;
    },
  );
}

function explain(producerId: string): void {
  if (state.open.has(producerId)) {
    state.open.delete(producerId);
    render();
    return;
  }
  state.open.add(producerId);
  if (state.explanations.has(producerId)) {
    render();
    return;
  }
  void act(`Explaining ${producerId}.`, async () => {
    const result = await call(cardCalls.explain(producerId, project));
    state.explanations.set(
      producerId,
      result.ok ? explainLines(result.value as unknown as FreshnessReport) : result.message,
    );
    return `Explained ${producerId}.`;
  });
}

function decide(rewrite: Rewrite, approve: boolean): void {
  void act(
    approve ? `Applying the rewrite in ${location(rewrite)}.` : 'Rejecting the rewrite.',
    async () => {
      const result = await call(
        approve
          ? cardCalls.approve(rewrite.rewriteId, project)
          : cardCalls.reject(rewrite.rewriteId, project),
      );
      if (!result.ok) return result.message;
      const message = decisionMessage(result.value as unknown as RewriteDecision, rewrite, approve);
      await bridge.updateModelContext(
        `In the Acadus rewrite card the user ${approve ? 'approved' : 'rejected'} rewrite ${rewrite.rewriteId} (${location(rewrite)}). ${message}`,
      );
      focusAfter = rewrite.rewriteId;
      await refresh();
      return message;
    },
  );
}

// ---------------------------------------------------------------------------------------------------------
// Rendering

type Child = Node | string | null | undefined | false;

function h(
  tag: string,
  attributes: Record<string, string | boolean | ((event: Event) => void)> = {},
  ...children: (Child | Child[])[]
): HTMLElement {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) {
    if (typeof value === 'function') element.addEventListener(name, value);
    else if (value === true) element.setAttribute(name, '');
    else if (value !== false) element.setAttribute(name, value);
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    element.append(child);
  }
  return element;
}

function button(
  label: string,
  key: string,
  onClick: () => void,
  options: {
    primary?: boolean;
    describedBy?: string;
    expanded?: boolean;
    controls?: string;
    name?: string;
  } = {},
): HTMLElement {
  return h(
    'button',
    {
      type: 'button',
      class: options.primary === true ? 'button primary' : 'button',
      'data-key': key,
      'aria-disabled': state.busy ? 'true' : 'false',
      ...(options.name === undefined ? {} : { 'aria-label': options.name }),
      ...(options.describedBy === undefined ? {} : { 'aria-describedby': options.describedBy }),
      ...(options.expanded === undefined ? {} : { 'aria-expanded': String(options.expanded) }),
      ...(options.controls === undefined ? {} : { 'aria-controls': options.controls }),
      click: () => {
        if (!state.busy) onClick();
      },
    },
    label,
  );
}

/** Rewrite id whose card should hand the focus on after a decision. */
let focusAfter: string | null = null;

const root = document.getElementById('app')!;
const live = document.getElementById('live')!;

function render(): void {
  const active = document.activeElement as HTMLElement | null;
  const activeKey = active?.dataset['key'];
  const order = (state.rewrites ?? []).map((r) => r.rewriteId);
  const decidedIndex = focusAfter === null ? -1 : order.indexOf(focusAfter);

  root.replaceChildren(...(state.card === 'status' ? statusView() : rewriteView()));
  root.setAttribute('aria-busy', String(state.busy));
  if (live.textContent !== state.message) live.textContent = state.message;

  if (focusAfter !== null && !state.busy) {
    // The decided rewrite is gone: focus the next one, or the heading of the list.
    const next = state.rewrites?.[Math.max(0, decidedIndex)];
    const target =
      (next && root.querySelector<HTMLElement>(`[data-key="approve-${next.rewriteId}"]`)) ??
      root.querySelector<HTMLElement>('[data-focus="rewrites"]');
    focusAfter = null;
    target?.focus();
  } else if (activeKey !== undefined) {
    root.querySelector<HTMLElement>(`[data-key="${CSS.escape(activeKey)}"]`)?.focus();
  }
}

function header(title: string): HTMLElement {
  return h('header', { class: 'head' }, h('p', { class: 'eyebrow' }, 'Acadus'), h('h1', {}, title));
}

function noTools(): HTMLElement | null {
  return !bridge.connected || bridge.canCallTools()
    ? null
    : h(
        'p',
        { class: 'note' },
        'This host shows the card without tool calls. Ask the agent to run the actions.',
      );
}

function statusView(): Node[] {
  const status = state.status;
  if (status === null) {
    return [header('Status'), h('p', { class: 'headline' }, waitingText())];
  }
  const groups = groupStale(status.staleArtifacts);
  const stale = groups.length > 0;
  const tools = bridge.canCallTools();
  const pdf = pdfLine(status);
  const nodes: Node[] = [
    header(projectName(status.projectDir)),
    h(
      'p',
      { class: stale ? 'headline stale' : 'headline' },
      stale ? h('span', { class: 'mark', 'aria-hidden': 'true' }) : null,
      statusHeadline(status),
    ),
  ];
  if (pdf !== null) nodes.push(h('p', { class: 'meta' }, pdf));
  if (status.problems.length > 0) {
    nodes.push(
      h(
        'div',
        { class: 'problems' },
        h('h2', {}, 'Problems'),
        h(
          'ul',
          {},
          status.problems.map((p) => h('li', {}, p)),
        ),
      ),
    );
  }
  if (stale) {
    if (tools) {
      nodes.push(
        h(
          'div',
          { class: 'actions' },
          button('Regenerate stale', 'regenerate-all', () => regenerate(null), { primary: true }),
        ),
      );
    }
    nodes.push(
      h(
        'ul',
        { class: 'groups', 'aria-label': 'Stale results by producer' },
        groups.map((group) => {
          const id = group.producerId;
          const panel = `explain-${id ?? 'none'}`;
          const explanation = id === null ? undefined : state.explanations.get(id);
          const open = id !== null && state.open.has(id);
          return h(
            'li',
            { class: 'group' },
            h(
              'div',
              { class: 'group-head' },
              h('h2', {}, id ?? 'No producer'),
              tools && id !== null
                ? h(
                    'span',
                    { class: 'buttons' },
                    button('Regenerate', `regenerate-${id}`, () => regenerate(id), {
                      name: `Regenerate ${id}`,
                    }),
                    button('Explain', `explain-${id}`, () => explain(id), {
                      name: `Explain why ${id} is stale`,
                      expanded: open,
                      controls: panel,
                    }),
                  )
                : null,
            ),
            h(
              'ul',
              { class: 'artifacts' },
              group.artifacts.map((a) =>
                h('li', {}, h('code', {}, a.artifactId), h('span', { class: 'reason' }, a.label)),
              ),
            ),
            open && explanation !== undefined
              ? h(
                  'div',
                  { class: 'explain', id: panel },
                  typeof explanation === 'string'
                    ? h('p', {}, explanation)
                    : explanation.map((line) => h('p', {}, line)),
                )
              : null,
          );
        }),
      ),
    );
  }
  if (status.pendingRewrites > 0) {
    nodes.push(
      h(
        'section',
        { class: 'review', 'aria-labelledby': 'review-title' },
        h(
          'h2',
          { id: 'review-title', tabindex: '-1', 'data-focus': 'rewrites' },
          'Proposed rewrites',
        ),
        state.rewrites === null
          ? h(
              'p',
              { class: 'meta' },
              `${plural(status.pendingRewrites, 'rewrite')} wait for review.`,
            )
          : rewriteList(state.rewrites),
      ),
    );
  }
  const note = noTools();
  if (note !== null) nodes.push(note);
  return nodes;
}

function rewriteView(): Node[] {
  const nodes: Node[] = [header('Proposed rewrites')];
  if (state.error !== null) {
    nodes.push(h('p', { class: 'error' }, state.error));
    return nodes;
  }
  if (state.rewrites === null) {
    nodes.push(h('p', { class: 'headline' }, waitingText()));
    return nodes;
  }
  if (state.runSummary !== null) nodes.push(h('p', { class: 'meta' }, state.runSummary));
  nodes.push(
    h(
      'p',
      { class: 'headline', tabindex: '-1', 'data-focus': 'rewrites' },
      state.rewrites.length === 0
        ? 'No proposed rewrites wait for review.'
        : `${plural(state.rewrites.length, 'rewrite')} ${state.rewrites.length === 1 ? 'waits' : 'wait'} for your review. Nothing changes until you approve.`,
    ),
  );
  if (state.rewrites.length > 0) nodes.push(rewriteList(state.rewrites));
  const note = noTools();
  if (note !== null) nodes.push(note);
  return nodes;
}

function rewriteList(rewrites: readonly Rewrite[]): HTMLElement {
  if (rewrites.length === 0)
    return h('p', { class: 'meta' }, 'No proposed rewrites wait for review.');
  const tools = bridge.canCallTools();
  return h(
    'ol',
    { class: 'rewrites' },
    rewrites.map((rewrite) => {
      const where = `where-${rewrite.rewriteId}`;
      const diff = sentenceDiff(rewrite.original, rewrite.proposed);
      return h(
        'li',
        { class: 'rewrite' },
        h(
          'p',
          { class: 'where', id: where },
          h('code', {}, location(rewrite)),
          h('span', { class: 'artifact' }, `value ${rewrite.artifactId}`),
        ),
        h(
          'dl',
          { class: 'pair' },
          h('dt', {}, 'Now'),
          h(
            'dd',
            { class: 'sentence' },
            diff.before.map((s) => (s.changed ? h('del', {}, s.text) : s.text)),
          ),
          h('dt', {}, 'Proposed'),
          h(
            'dd',
            { class: 'sentence' },
            diff.after.map((s) => (s.changed ? h('ins', {}, s.text) : s.text)),
          ),
        ),
        tools
          ? h(
              'div',
              { class: 'buttons' },
              button('Approve', `approve-${rewrite.rewriteId}`, () => decide(rewrite, true), {
                primary: true,
                describedBy: where,
              }),
              button('Reject', `reject-${rewrite.rewriteId}`, () => decide(rewrite, false), {
                describedBy: where,
              }),
            )
          : null,
      );
    }),
  );
}

function waitingText(): string {
  if (state.error !== null) return state.error;
  return state.loaded ? 'The tool returned no data for this card.' : 'Waiting for the tool result.';
}

// ---------------------------------------------------------------------------------------------------------

render();
bridge
  .connect()
  .then((context) => {
    applyHostContext(context);
    render();
  })
  .catch(() => {
    state.message = 'The card could not connect to the host.';
    render();
  });
