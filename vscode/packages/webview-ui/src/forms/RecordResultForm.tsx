import { Button } from '../kit/components/Button';
import { useState } from 'preact/hooks';
import type { RecordResultData, RecordResultValues } from './types';
import { FormShell, SelectField, TextAreaField, TextField } from './widgets';

/** The message of the plugin's validation, or `undefined` when the statement is acceptable (RecordResultDialog.doValidate). */
export function validateStatement(statement: string): string | undefined {
  return statement.trim() === '' ? 'Write what the experiment showed.' : undefined;
}

interface Props {
  data: RecordResultData;
  onSubmit: (values: RecordResultValues) => void;
  onCancel: () => void;
}

export function RecordResultForm({ data, onSubmit, onCancel }: Props) {
  const [outcome, setOutcome] = useState(data.outcomes[0] ?? '');
  const [statement, setStatement] = useState('');
  const [tests, setTests] = useState('');
  const [tried, setTried] = useState(false);
  const error = tried ? validateStatement(statement) : undefined;

  const submit = (): void => {
    setTried(true);
    if (validateStatement(statement)) return;
    onSubmit({ outcome, statement: statement.trim(), tests: tests.trim() });
  };

  return (
    <FormShell
      title={`Record experiment ${data.experimentId} as a result`}
      subtitle={`Cites ${data.finished} finished of ${data.planned} planned runs; testing ${
        data.idea === '' ? 'the idea version in the experiment file (none is declared)' : data.idea
      }.`}
      actions={
        <>
          <Button secondary onClick={onCancel}>
            Cancel
          </Button>
          <Button onClick={submit}>Record result</Button>
        </>
      }
    >
      <SelectField
        id="outcome"
        label="Outcome"
        value={outcome}
        options={data.outcomes.map((o) => ({ value: o, label: o }))}
        onValue={setOutcome}
      />
      <TextAreaField
        id="statement"
        label="Statement"
        value={statement}
        rows={5}
        error={error}
        onValue={setStatement}
      />
      <TextField
        id="tests"
        label="Tests"
        value={tests}
        onValue={setTests}
        helper="Optional: <idea id>@<version> to override the experiment file."
      />
      <p class="field-helper">
        acadus-kb files a status proposal for you to decide; the idea's status is not changed.
      </p>
    </FormShell>
  );
}
