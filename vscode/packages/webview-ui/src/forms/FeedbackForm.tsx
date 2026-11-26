import { useState } from 'preact/hooks';
import type { FeedbackData, FeedbackValues } from './types';
import { CheckboxField, FormShell, TextAreaField, TextField } from './widgets';

interface Row {
  use: boolean;
  label: string;
  statement: string;
  rationale: string;
}

/** The drafts left checked with a non-blank statement, with the text as edited (FeedbackDialog.confirmed). */
export function confirmedDrafts(rows: readonly Row[]): FeedbackValues['drafts'] {
  return rows.flatMap((row, index) =>
    row.use && row.statement.trim() !== ''
      ? [
          {
            index,
            label: row.label.trim(),
            statement: row.statement.trim(),
            rationale: row.rationale.trim(),
          },
        ]
      : [],
  );
}

interface Props {
  data: FeedbackData;
  onSubmit: (values: FeedbackValues) => void;
  onCancel: () => void;
}

export function FeedbackForm({ data, onSubmit, onCancel }: Props) {
  const [rows, setRows] = useState<Row[]>(
    data.drafts.map((d) => ({
      use: true,
      label: d.label,
      statement: d.statement,
      rationale: d.rationale,
    })),
  );
  const update = (index: number, patch: Partial<Row>): void =>
    setRows((current) => current.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  const confirmed = confirmedDrafts(rows).length;

  return (
    <FormShell
      title="Feed what was learned back to the idea"
      subtitle="These go to acadus-kb as proposals. A person accepts or drops each one there; nothing changes the idea until then."
      width="wide"
      actions={
        <>
          <span class="footer-note">{confirmed} selected</span>
          <vscode-button secondary onClick={onCancel}>
            Cancel
          </vscode-button>
          <vscode-button onClick={() => onSubmit({ drafts: confirmedDrafts(rows) })}>
            File selected
          </vscode-button>
        </>
      }
    >
      {data.drafts.map((draft, index) => {
        const row = rows[index];
        if (!row) return null;
        return (
          <section class={`draft-card${row.use ? '' : ' off'}`} key={index}>
            <CheckboxField
              id={`use-${index}`}
              label={
                draft.kind === 'edit'
                  ? `Edit of ${draft.ideaId} (statement)`
                  : `Suggest a ${draft.type}`
              }
              checked={row.use}
              onChecked={(use) => update(index, { use })}
            />
            {draft.kind === 'suggest' && (
              <TextField
                id={`label-${index}`}
                label="Title"
                value={row.label}
                onValue={(label) => update(index, { label })}
              />
            )}
            <TextAreaField
              id={`statement-${index}`}
              label={draft.kind === 'edit' ? 'New statement' : 'Statement'}
              value={row.statement}
              rows={3}
              onValue={(statement) => update(index, { statement })}
            />
            <TextAreaField
              id={`why-${index}`}
              label="Why"
              value={row.rationale}
              rows={2}
              onValue={(rationale) => update(index, { rationale })}
            />
          </section>
        );
      })}
    </FormShell>
  );
}
