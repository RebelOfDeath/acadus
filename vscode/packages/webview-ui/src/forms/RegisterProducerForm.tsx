import { useState } from 'preact/hooks';
import { valueOf, checkedOf, FormShell, TextField } from './widgets';
import type {
  ArtifactKindName,
  DeclaredArtifactValues,
  RegisterProducerData,
  RegisterProducerValues,
} from './types';

interface Row {
  selected: boolean;
  id: string;
  kind: ArtifactKindName;
  path: string;
  selector: string;
  format: string;
}

/** The producer id the plugin suggests: the file name without `.py`. */
export function defaultProducerId(scriptPath: string): string {
  const name = scriptPath.slice(scriptPath.lastIndexOf('/') + 1);
  return name.endsWith('.py') ? name.slice(0, -3) : name;
}

/** The artifacts of the checked rows, trimmed, a blank selector or format becoming absent (RegisterProducerDialog). */
export function selectedArtifacts(rows: readonly Row[]): DeclaredArtifactValues[] {
  return rows
    .filter((row) => row.selected)
    .map((row) => ({
      id: row.id.trim(),
      kind: row.kind,
      path: row.path.trim(),
      selector: row.selector.trim() === '' ? null : row.selector.trim(),
      format: row.format.trim() === '' ? null : row.format.trim(),
    }));
}

interface Props {
  data: RegisterProducerData;
  onSubmit: (values: RegisterProducerValues) => void;
  onCancel: () => void;
}

export function RegisterProducerForm({ data, onSubmit, onCancel }: Props) {
  const [producerId, setProducerId] = useState(defaultProducerId(data.scriptPath));
  const [rows, setRows] = useState<Row[]>(
    data.candidates.map((c) => ({
      selected: true,
      id: c.suggestedId,
      kind: c.kind,
      path: c.path,
      selector: '',
      format: '',
    })),
  );
  const update = (index: number, patch: Partial<Row>): void =>
    setRows((current) => current.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  const checked = rows.filter((row) => row.selected).length;

  return (
    <FormShell
      title="Register Script as Producer"
      subtitle={
        <>
          Declares the artifacts that <code>{data.scriptPath}</code> writes. Check the artifacts to
          declare. Edit ids, selectors, and formats inline.
        </>
      }
      width="wide"
      actions={
        <>
          <span class="footer-note">
            {checked} of {rows.length} selected
          </span>
          <vscode-button secondary onClick={onCancel}>
            Cancel
          </vscode-button>
          <vscode-button
            onClick={() =>
              onSubmit({ producerId: producerId.trim(), artifacts: selectedArtifacts(rows) })
            }
          >
            Register Producer
          </vscode-button>
        </>
      }
    >
      <TextField id="producer-id" label="Producer id" value={producerId} onValue={setProducerId} />
      <div class="table-wrap">
        <table class="grid-table">
          <thead>
            <tr>
              <th scope="col" class="col-include">
                Include
              </th>
              <th scope="col">Artifact id</th>
              <th scope="col" class="col-kind">
                Kind
              </th>
              <th scope="col">Path</th>
              <th scope="col">Selector</th>
              <th scope="col">Format</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => (
              <tr key={index} class={row.selected ? '' : 'off'}>
                <td class="col-include">
                  <vscode-checkbox
                    aria-label={`Include ${row.id}`}
                    checked={row.selected}
                    onChange={(event: Event) => update(index, { selected: checkedOf(event) })}
                  />
                </td>
                <td>
                  <vscode-textfield
                    aria-label={`Artifact id of row ${index + 1}`}
                    value={row.id}
                    onInput={(event: Event) => update(index, { id: valueOf(event) })}
                  />
                </td>
                <td class="col-kind">
                  <vscode-single-select
                    aria-label={`Kind of row ${index + 1}`}
                    value={row.kind}
                    onChange={(event: Event) =>
                      update(index, { kind: valueOf(event) === 'figure' ? 'figure' : 'value' })
                    }
                  >
                    <vscode-option
                      value="figure"
                      selected={row.kind === 'figure' ? true : undefined}
                    >
                      figure
                    </vscode-option>
                    <vscode-option value="value" selected={row.kind === 'value' ? true : undefined}>
                      value
                    </vscode-option>
                  </vscode-single-select>
                </td>
                <td>
                  <vscode-textfield
                    aria-label={`Path of row ${index + 1}`}
                    value={row.path}
                    onInput={(event: Event) => update(index, { path: valueOf(event) })}
                  />
                </td>
                <td>
                  <vscode-textfield
                    aria-label={`Selector of row ${index + 1}`}
                    value={row.selector}
                    placeholder="$.accuracy"
                    onInput={(event: Event) => update(index, { selector: valueOf(event) })}
                  />
                </td>
                <td>
                  <vscode-textfield
                    aria-label={`Format of row ${index + 1}`}
                    value={row.format}
                    placeholder=".2%"
                    onInput={(event: Event) => update(index, { format: valueOf(event) })}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </FormShell>
  );
}
