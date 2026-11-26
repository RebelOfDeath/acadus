import { useEffect, useRef, useState } from 'preact/hooks';
import '@vscode-elements/elements/dist/vscode-textarea/index.js';
import { Button } from '../kit/components/Button';
import { Checkbox } from '../kit/components/Checkbox';
import { announce } from '../kit/components/LiveRegion';
import { TextField } from '../kit/components/TextField';
import { useClient, useHostEvent } from '../kit/host';
import { draftHeading, filedCount, initialEdits, statementLabel } from './model';
import type { FeedbackEdit, FeedbackProtocol } from './protocol';

type TextAreaElement = HTMLElement & { value: string };

function TextArea(props: {
  label: string;
  value: string;
  rows: number;
  onInput: (value: string) => void;
}) {
  const ref = useRef<TextAreaElement>(null);
  useEffect(() => {
    const element = ref.current;
    if (element && element.value !== props.value) element.value = props.value;
  }, [props.value]);
  return (
    <vscode-textarea
      ref={ref}
      aria-label={props.label}
      rows={props.rows}
      resize="vertical"
      value={props.value}
      onInput={(event: Event) => props.onInput((event.currentTarget as TextAreaElement).value)}
    />
  );
}

/**
 * The form after an implementation (parity items IMP-17 and ACT-97): the proposals drafted from what the agent
 * learned, each with a checkbox, an editable title, statement and reason. Nothing is filed before the button.
 */
export function FeedbackApp() {
  const state = useHostEvent<FeedbackProtocol, 'state'>('state');
  const client = useClient<FeedbackProtocol>();
  const [edits, setEdits] = useState<FeedbackEdit[] | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (state) setEdits(initialEdits(state.drafts));
  }, [state]);
  if (!state || !edits) return null;

  const change = (index: number, patch: Partial<FeedbackEdit>) =>
    setEdits(edits.map((edit) => (edit.index === index ? { ...edit, ...patch } : edit)));
  const finish = (work: Promise<unknown>) => {
    setBusy(true);
    work.catch((error: unknown) => {
      setBusy(false);
      announce(error instanceof Error ? error.message : String(error));
    });
  };
  const count = filedCount(edits);

  return (
    <div class="feedback">
      <div class="feedback__scroll">
        <h1 class="feedback__title">Feed what was learned back to the idea</h1>
        <p class="acadus-muted">
          These go to acadus-kb as proposals. A person accepts or drops each one there; nothing
          changes the idea until then.
        </p>
        {state.drafts.map((draft) => {
          const edit = edits.find((candidate) => candidate.index === draft.index);
          if (!edit) return null;
          return (
            <section
              class={`feedback__draft${edit.use ? '' : ' feedback__draft--off'}`}
              key={draft.index}
            >
              <Checkbox
                label={draftHeading(draft)}
                checked={edit.use}
                onChange={(use) => change(draft.index, { use })}
              />
              {draft.kind === 'ideation-suggest' ? (
                <label class="feedback__field">
                  <span>Title</span>
                  <TextField
                    label="Title"
                    value={edit.label}
                    disabled={!edit.use}
                    onInput={(label) => change(draft.index, { label })}
                  />
                </label>
              ) : null}
              <div class="feedback__field">
                <span>{statementLabel(draft.kind)}</span>
                <TextArea
                  label={statementLabel(draft.kind)}
                  rows={3}
                  value={edit.statement}
                  onInput={(statement) => change(draft.index, { statement })}
                />
              </div>
              <div class="feedback__field">
                <span>Why</span>
                <TextArea
                  label="Why"
                  rows={2}
                  value={edit.rationale}
                  onInput={(rationale) => change(draft.index, { rationale })}
                />
              </div>
            </section>
          );
        })}
      </div>
      <footer class="feedback__actions">
        <Button
          disabled={busy || count === 0}
          onClick={() => finish(client.request('submit', { edits }))}
        >
          File selected
        </Button>
        <Button secondary disabled={busy} onClick={() => finish(client.request('cancel'))}>
          Cancel
        </Button>
        <span class="acadus-muted">
          {count === 0
            ? 'Nothing is selected.'
            : `${count} proposal${count === 1 ? '' : 's'} to file.`}
        </span>
      </footer>
    </div>
  );
}
