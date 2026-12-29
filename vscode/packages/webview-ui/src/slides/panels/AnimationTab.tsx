import * as commands from '../commands';
import { plainText, type SlideElement, type StepRange } from '../engine';
import type { Store } from '../store';
import { Check, NumberField } from '../../tikz/panels/controls';
import { pickable } from '../canvas/controller';
import { kindName } from './DesignTab';
import { Section } from './Inspector';

/** `1` when it is there from the start. */
const appears = (steps: readonly StepRange[]) => steps[0]?.from ?? 1;
const leaves = (steps: readonly StepRange[]) => steps.at(-1)?.to;

const describe = (steps: readonly StepRange[]): string => {
  if (steps.length === 0) return 'Always';
  if (steps[0]!.from === 0) return 'Never';
  return steps
    .map(({ from, to }) =>
      to === undefined
        ? `From step ${from}`
        : to === from
          ? `Step ${from}`
          : `Steps ${from} to ${to}`,
    )
    .join(', ');
};

export function AnimationTab(props: { store: Store }) {
  const { store } = props;
  const { slide, selected } = store;
  if (!slide) return <p class="sl-empty">The deck has no slides yet.</p>;
  const element = selected.length === 1 ? selected[0] : undefined;
  const values = new Map([...store.state.values].map(([id, info]) => [id, info.value]));
  const summary = (e: SlideElement) =>
    e.kind === 'text' || e.kind === 'list'
      ? plainText(
          store.source.slice(
            e.items?.[0]?.textRange.from ?? e.innerRange.from,
            e.items?.[0]?.textRange.to ?? e.innerRange.to,
          ),
          values,
        ).slice(0, 60)
      : (e.block?.title ?? '');
  const elements = [...pickable(slide.elements)].reverse();
  return (
    <>
      {selected.length > 0 ? (
        <Section title={element ? kindName(element) : `${selected.length} elements`}>
          <Steps
            steps={selected[0]!.steps}
            onChange={(steps) =>
              commands.setSteps(
                store,
                selected.map((e) => e.id),
                steps,
              )
            }
          />
        </Section>
      ) : (
        <p class="sl-note sl-note--top">
          Select an element to choose the step on which it appears.
        </p>
      )}
      {element?.items && element.items.length > 0 ? (
        <Section title="Items">
          <Check
            label="One by one"
            checked={commands.isOneByOne(store.source, element)}
            onChange={(on) => commands.setOneByOne(store, element.id, on)}
          />
          {element.items.map((item, i) => (
            <div key={i} class="sl-item">
              <span class="sl-item__name" style={{ paddingLeft: `${item.level * 10}px` }}>
                {plainText(store.source.slice(item.textRange.from, item.textRange.to), values) ||
                  `Item ${i + 1}`}
              </span>
              <Steps
                steps={item.steps}
                compact
                name={`Item ${i + 1}`}
                onChange={(steps) => commands.setItemSteps(store, element.id, i, steps)}
              />
            </div>
          ))}
        </Section>
      ) : null}
      <Section title="On this slide">
        <ul class="sl-order">
          {elements.map((e) => (
            <li key={e.id}>
              <button
                type="button"
                aria-pressed={store.state.selection.includes(e.id)}
                onClick={() => store.select([e.id])}
              >
                <span class="sl-order__name">
                  {kindName(e)}
                  <span class="acadus-muted"> {summary(e)}</span>
                </span>
                <span class="acadus-muted">
                  {e.items && commands.isOneByOne(store.source, e)
                    ? 'One by one'
                    : describe(e.steps)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </Section>
    </>
  );
}

function Steps(props: {
  steps: readonly StepRange[];
  compact?: boolean;
  name?: string;
  onChange: (steps: StepRange[]) => void;
}) {
  const { steps, onChange } = props;
  if (steps.length > 1) return <p class="sl-note">{describe(steps)}. Change it in the source.</p>;
  const from = appears(steps);
  const to = leaves(steps);
  const write = (a: number, b: number | undefined) =>
    onChange(
      a <= 1 && b === undefined
        ? []
        : [b === undefined ? { from: a } : { from: a, to: Math.max(a, b) }],
    );
  const name = props.name ? `${props.name}, ` : '';
  if (props.compact)
    return (
      <span class="sl-item__steps">
        <input
          class="tikz-input"
          type="number"
          min="1"
          max="99"
          aria-label={`${name}appears on step`}
          title="Appears on step"
          value={from}
          onChange={(event) => write(Math.max(1, Number(event.currentTarget.value) || 1), to)}
        />
        <input
          class="tikz-input"
          type="number"
          min="1"
          max="99"
          aria-label={`${name}last step`}
          title="Last step. Empty: until the end."
          placeholder="end"
          value={to ?? ''}
          onChange={(event) =>
            write(
              from,
              event.currentTarget.value === '' ? undefined : Number(event.currentTarget.value),
            )
          }
        />
      </span>
    );
  return (
    <>
      <NumberField
        label="Appears on"
        value={from}
        min={1}
        max={99}
        onCommit={(value) => write(Math.round(value), to)}
        note="1 is the start of the slide"
      />
      <Check
        label="Stays"
        checked={to === undefined}
        onChange={(stays) => write(from, stays ? undefined : from)}
        note="Until the end of the slide"
      />
      {to !== undefined ? (
        <NumberField
          label="Last step"
          value={to}
          min={from}
          max={99}
          onCommit={(value) => write(from, Math.round(value))}
        />
      ) : null}
    </>
  );
}
