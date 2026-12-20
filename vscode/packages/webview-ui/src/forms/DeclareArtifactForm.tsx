import { Button } from '../kit/components/Button';
import { useState } from 'preact/hooks';
import { defaultProducerId } from './RegisterProducerForm';
import type { ArtifactKindName, DeclareArtifactData, DeclareArtifactValues } from './types';
import { FormShell, SelectField, TextField } from './widgets';

/** The extra inputs as a list: split at commas, trimmed, blanks dropped (DeclareArtifactDialog). */
export function splitExtraInputs(text: string): string[] {
  return text
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part !== '');
}

interface Props {
  data: DeclareArtifactData;
  onSubmit: (values: DeclareArtifactValues) => void;
  onCancel: () => void;
}

export function DeclareArtifactForm({ data, onSubmit, onCancel }: Props) {
  const [producerId, setProducerId] = useState(defaultProducerId(data.scriptPath));
  const [artifactId, setArtifactId] = useState(data.candidate.suggestedId);
  const [kind, setKind] = useState<ArtifactKindName>(data.candidate.kind);
  const [path, setPath] = useState(data.candidate.path);
  const [selector, setSelector] = useState('');
  const [format, setFormat] = useState('');
  const [extraInputs, setExtraInputs] = useState('');

  const blankToNull = (text: string): string | null => (text.trim() === '' ? null : text.trim());

  return (
    <FormShell
      title="Declare Artifact"
      subtitle={
        <>
          Records that <code>{data.scriptPath}</code> writes this file, so Acadus can track it.
        </>
      }
      actions={
        <>
          <Button secondary onClick={onCancel}>
            Cancel
          </Button>
          <Button
            onClick={() =>
              onSubmit({
                producerId: producerId.trim(),
                artifact: {
                  id: artifactId.trim(),
                  kind,
                  path: path.trim(),
                  selector: blankToNull(selector),
                  format: blankToNull(format),
                },
                extraInputs: splitExtraInputs(extraInputs),
              })
            }
          >
            Declare Artifact
          </Button>
        </>
      }
    >
      <TextField id="producer-id" label="Producer id" value={producerId} onValue={setProducerId} />
      <TextField id="artifact-id" label="Artifact id" value={artifactId} onValue={setArtifactId} />
      <SelectField
        id="artifact-kind"
        label="Kind"
        value={kind}
        options={[
          { value: 'figure', label: 'figure' },
          { value: 'value', label: 'value' },
        ]}
        onValue={(v) => setKind(v === 'figure' ? 'figure' : 'value')}
      />
      <TextField id="artifact-path" label="Output path" value={path} onValue={setPath} />
      <TextField
        id="artifact-selector"
        label="Selector"
        value={selector}
        onValue={setSelector}
        helper="JSON path, e.g. $.accuracy. Leave blank for figure artifacts"
      />
      <TextField
        id="artifact-format"
        label="Format"
        value={format}
        onValue={setFormat}
        helper="Python format spec, e.g. .2%. Leave blank for figures"
      />
      <TextField
        id="artifact-extra-inputs"
        label="Extra inputs"
        value={extraInputs}
        onValue={setExtraInputs}
        helper="Comma-separated project-relative paths beyond the script itself"
      />
    </FormShell>
  );
}
