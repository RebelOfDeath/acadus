import type { ComponentChildren } from 'preact';
import { Codicon } from '../shared/Codicon';
import { changedSpans, pairLines, type Span } from './intraline';
import type { Cursor } from './model';
import type { DiffBlock, FileState, LineView, ReviewFileView, ReviewLayout } from './protocol';

type ChangeBlock = Extract<DiffBlock, { kind: 'change' }>;

export interface DiffHandlers {
  onSetHunk: (file: number, hunk: number, accepted: boolean) => void;
  onSetWhole: (file: number, accepted: boolean) => void;
  onFocusStop: (stop: Cursor) => void;
  onExpand: (file: ReviewFileView, block: Extract<DiffBlock, { kind: 'hidden' }>) => void;
  onExpandChange: (file: ReviewFileView, hunk: number) => void;
  onExpandWhole: (file: ReviewFileView) => void;
}

interface DiffViewProps {
  file: ReviewFileView;
  state: FileState | undefined;
  layout: ReviewLayout;
  readOnly: boolean;
  cursor: Cursor | undefined;
  handlers: DiffHandlers;
}

/** The body of one file: its hunks with their controls, or the notice that explains why there are none. */
export function DiffView({ file, state, layout, readOnly, cursor, handlers }: DiffViewProps) {
  switch (file.kind) {
    case 'binary':
      return (
        <Notice icon="file-binary" title="Binary file">
          This file is not reviewable here. It keeps its current state.
        </Notice>
      );
    case 'identical':
      return (
        <Notice icon="check" title="No differences">
          The current and the incoming content are the same.
        </Notice>
      );
    case 'added':
    case 'removed':
      return (
        <WholeFileView
          file={file}
          checked={state?.whole === true}
          readOnly={readOnly}
          focused={cursor?.file === file.id}
          handlers={handlers}
        />
      );
    case 'modified':
      return (
        <div class={`diff ${layout}`} data-testid="diff">
          {file.coarse && (
            <div class="note" role="note">
              <Codicon name="info" />
              <span>
                This change is too large to split into small hunks. It is offered as one hunk.
              </span>
            </div>
          )}
          {file.blocks.map((block, i) => (
            <BlockView
              key={`${block.kind}-${block.currentStart}-${i}`}
              block={block}
              file={file}
              layout={layout}
              readOnly={readOnly}
              accepted={block.kind === 'change' ? state?.hunks[block.hunk] === true : false}
              focused={
                block.kind === 'change' && cursor?.file === file.id && cursor.hunk === block.hunk
              }
              handlers={handlers}
            />
          ))}
        </div>
      );
  }
}

function Notice({
  icon,
  title,
  children,
}: {
  icon: string;
  title: string;
  children: ComponentChildren;
}) {
  return (
    <div class="notice">
      <Codicon name={icon} />
      <div class="notice-title">{title}</div>
      <div class="notice-text">{children}</div>
    </div>
  );
}

interface BlockProps {
  block: DiffBlock;
  file: ReviewFileView;
  layout: ReviewLayout;
  readOnly: boolean;
  accepted: boolean;
  focused: boolean;
  handlers: DiffHandlers;
}

function BlockView({ block, file, layout, readOnly, accepted, focused, handlers }: BlockProps) {
  if (block.kind === 'hidden') {
    return (
      <div class="hidden-run">
        <button type="button" onClick={() => handlers.onExpand(file, block)}>
          <Codicon name="unfold" />
          <span>
            {block.count} unchanged {block.count === 1 ? 'line' : 'lines'}
          </span>
        </button>
      </div>
    );
  }
  if (block.kind === 'equal') {
    return (
      <div class={`block equal ${layout}`}>
        {block.lines.map((line, i) =>
          layout === 'inline' ? (
            <InlineRow
              key={i}
              current={block.currentStart + i}
              incoming={block.incomingStart + i}
              sign=" "
              line={line}
            />
          ) : (
            <SideRow
              key={i}
              left={{ n: block.currentStart + i, line }}
              right={{ n: block.incomingStart + i, line }}
            />
          ),
        )}
      </div>
    );
  }
  return (
    <ChangeView
      block={block}
      file={file}
      layout={layout}
      readOnly={readOnly}
      accepted={accepted}
      focused={focused}
      handlers={handlers}
    />
  );
}

function rangeText(start: number, count: number): string {
  if (count === 0) return 'no lines';
  if (count === 1) return `line ${start}`;
  return `lines ${start} to ${start + count - 1}`;
}

interface ChangeProps {
  block: ChangeBlock;
  file: ReviewFileView;
  layout: ReviewLayout;
  readOnly: boolean;
  accepted: boolean;
  focused: boolean;
  handlers: DiffHandlers;
}

function ChangeView({ block, file, layout, readOnly, accepted, focused, handlers }: ChangeProps) {
  const currentCount = block.current.length + block.moreCurrent;
  const incomingCount = block.incoming.length + block.moreIncoming;
  const highlights = pairLines(block.current, block.incoming).map(([a, b]) => ({
    a,
    b,
    spans: changedSpans(block.current[a]?.t ?? '', block.incoming[b]?.t ?? ''),
  }));
  const currentSpans = new Map<number, Span>();
  const incomingSpans = new Map<number, Span>();
  for (const pair of highlights) {
    if (pair.spans) {
      currentSpans.set(pair.a, pair.spans.a);
      incomingSpans.set(pair.b, pair.spans.b);
    }
  }
  const stop: Cursor = { file: file.id, hunk: block.hunk };
  const state = readOnly ? 'readonly' : accepted ? 'accepted' : 'rejected';
  const rows = Math.max(block.current.length, block.incoming.length);

  return (
    <section
      class={`block change ${layout} ${state}${focused ? ' focused' : ''}`}
      data-hunk={block.hunk}
      aria-label={`Change ${block.hunk + 1} of ${file.hunkCount}`}
      onMouseDown={() => handlers.onFocusStop(stop)}
    >
      <header class="hunk-bar">
        <span class="hunk-title">
          Change {block.hunk + 1} of {file.hunkCount}
        </span>
        <span class="hunk-range">
          Current: {rangeText(block.currentStart, currentCount)}. Incoming:{' '}
          {rangeText(block.incomingStart, incomingCount)}
        </span>
        {block.eolOnly && <span class="tag">Line endings only</span>}
        {!readOnly && (
          <div class="seg" role="group" aria-label={`Decision for change ${block.hunk + 1}`}>
            <button
              type="button"
              class="seg-btn reject"
              aria-pressed={!accepted}
              title="Keep the current text (R)"
              onClick={() => handlers.onSetHunk(file.id, block.hunk, false)}
            >
              <Codicon name="close" />
              Reject
            </button>
            <button
              type="button"
              class="seg-btn accept"
              aria-pressed={accepted}
              title="Take the incoming text (A)"
              onClick={() => handlers.onSetHunk(file.id, block.hunk, true)}
            >
              <Codicon name="check" />
              Accept
            </button>
          </div>
        )}
      </header>
      <div class="rows">
        {layout === 'side-by-side'
          ? Array.from({ length: rows }, (_, i) => (
              <SideRow
                key={i}
                left={
                  block.current[i]
                    ? {
                        n: block.currentStart + i,
                        line: block.current[i],
                        span: currentSpans.get(i),
                        kind: 'removed',
                      }
                    : undefined
                }
                right={
                  block.incoming[i]
                    ? {
                        n: block.incomingStart + i,
                        line: block.incoming[i],
                        span: incomingSpans.get(i),
                        kind: 'added',
                      }
                    : undefined
                }
              />
            ))
          : [
              ...block.current.map((line, i) => (
                <InlineRow
                  key={`c${i}`}
                  current={block.currentStart + i}
                  sign="-"
                  line={line}
                  span={currentSpans.get(i)}
                  kind="removed"
                />
              )),
              ...block.incoming.map((line, i) => (
                <InlineRow
                  key={`i${i}`}
                  incoming={block.incomingStart + i}
                  sign="+"
                  line={line}
                  span={incomingSpans.get(i)}
                  kind="added"
                />
              )),
            ]}
        {(block.moreCurrent > 0 || block.moreIncoming > 0) && (
          <div class="more-lines">
            <button type="button" onClick={() => handlers.onExpandChange(file, block.hunk)}>
              <Codicon name="unfold" />
              Show {block.moreCurrent + block.moreIncoming} more lines of this change
            </button>
          </div>
        )}
      </div>
    </section>
  );
}

interface SideCell {
  n: number;
  line: LineView;
  span?: Span | undefined;
  kind?: 'added' | 'removed';
}

function SideRow({ left, right }: { left: SideCell | undefined; right: SideCell | undefined }) {
  return (
    <div class="row side">
      <Cell cell={left} side="current" />
      <Cell cell={right} side="incoming" />
    </div>
  );
}

function Cell({ cell, side }: { cell: SideCell | undefined; side: 'current' | 'incoming' }) {
  if (!cell) {
    return (
      <div class={`cell ${side} filler`}>
        <span class="num" />
        <span class="text" />
      </div>
    );
  }
  return (
    <div class={`cell ${side}${cell.kind ? ` ${cell.kind}` : ''}`}>
      <span class="num" aria-hidden="true">
        {cell.n}
      </span>
      <LineText line={cell.line} span={cell.span} kind={cell.kind} />
    </div>
  );
}

interface InlineRowProps {
  current?: number;
  incoming?: number;
  sign: string;
  line: LineView;
  span?: Span | undefined;
  kind?: 'added' | 'removed';
}

function InlineRow({ current, incoming, sign, line, span, kind }: InlineRowProps) {
  return (
    <div class={`row inline${kind ? ` ${kind}` : ''}`}>
      <span class="num" aria-hidden="true">
        {current ?? ''}
      </span>
      <span class="num" aria-hidden="true">
        {incoming ?? ''}
      </span>
      <span class="sign" aria-hidden="true">
        {sign}
      </span>
      <LineText line={line} span={span} kind={kind} />
    </div>
  );
}

const ENDING_LABEL: Record<string, string> = {
  CRLF: 'CRLF',
  CR: 'CR',
  LF: 'LF',
  none: 'No newline at end of file',
};

function LineText({
  line,
  span,
  kind,
}: {
  line: LineView;
  span?: Span | undefined;
  kind?: 'added' | 'removed' | undefined;
}) {
  const text = line.t;
  const content =
    span && span.to > span.from ? (
      <>
        {text.slice(0, span.from)}
        <mark class={kind}>{text.slice(span.from, span.to)}</mark>
        {text.slice(span.to)}
      </>
    ) : (
      text
    );
  return (
    <span class="text">
      {text.length === 0 && !line.e ? '​' : content}
      {line.e && <span class="eol">{ENDING_LABEL[line.e]}</span>}
    </span>
  );
}

function WholeFileView({
  file,
  checked,
  readOnly,
  focused,
  handlers,
}: {
  file: ReviewFileView;
  checked: boolean;
  readOnly: boolean;
  focused: boolean;
  handlers: DiffHandlers;
}) {
  const whole = file.whole;
  if (!whole) return null;
  const adding = file.kind === 'added';
  return (
    <section
      class={`block whole ${adding ? 'added' : 'removed'}${checked ? ' accepted' : ' rejected'}${focused ? ' focused' : ''}`}
      data-hunk={0}
    >
      <header class="hunk-bar">
        <span class="hunk-title">{adding ? 'New file' : 'File removed by the offer'}</span>
        <span class="hunk-range">
          {adding ? file.incomingLineCount : file.currentLineCount}{' '}
          {(adding ? file.incomingLineCount : file.currentLineCount) === 1 ? 'line' : 'lines'}
        </span>
        {!readOnly && (
          <label class="whole-check">
            <input
              type="checkbox"
              checked={checked}
              onChange={(event) => handlers.onSetWhole(file.id, event.currentTarget.checked)}
            />
            <span>{whole.label}</span>
          </label>
        )}
      </header>
      <div class="rows">
        {whole.lines.map((line, i) => (
          <div key={i} class={`row inline ${adding ? 'added' : 'removed'}`}>
            <span class="num" aria-hidden="true">
              {i + 1}
            </span>
            <span class="sign" aria-hidden="true">
              {adding ? '+' : '-'}
            </span>
            <LineText line={line} kind={adding ? 'added' : 'removed'} />
          </div>
        ))}
        {whole.lines.length === 0 && <div class="empty-file">The file is empty.</div>}
        {whole.more > 0 && (
          <div class="more-lines">
            <button type="button" onClick={() => handlers.onExpandWhole(file)}>
              <Codicon name="unfold" />
              Show {whole.more} more lines
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
