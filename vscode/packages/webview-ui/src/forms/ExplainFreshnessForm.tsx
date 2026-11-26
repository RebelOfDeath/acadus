import { useState } from 'preact/hooks';
import type { FormRpc } from './rpc';
import type { ExplainFreshnessData } from './types';
import { FormShell } from './widgets';

interface Props {
  data: ExplainFreshnessData;
  rpc: FormRpc;
  onCancel: () => void;
}

export function ExplainFreshnessForm({ data: initial, rpc, onCancel }: Props) {
  const [data, setData] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | undefined>();

  const refresh = (): void => {
    setBusy(true);
    setFailure(undefined);
    rpc
      .request<ExplainFreshnessData>('refresh')
      .then((next) => setData(next))
      .catch((error: unknown) => setFailure(error instanceof Error ? error.message : String(error)))
      .finally(() => setBusy(false));
  };

  return (
    <FormShell
      title={`Freshness for '${data.producerId}'`}
      subtitle="The state of each artifact, and whether the inputs still match what was recorded."
      width="wide"
      actions={
        <>
          {data.offerRegenerate && (
            <vscode-button
              secondary
              disabled={busy}
              onClick={() => {
                setBusy(true);
                rpc
                  .request('regenerate')
                  .then(() => refresh())
                  .catch((error: unknown) => {
                    setBusy(false);
                    setFailure(error instanceof Error ? error.message : String(error));
                  });
              }}
            >
              Regenerate
            </vscode-button>
          )}
          <vscode-button secondary disabled={busy} onClick={refresh}>
            Refresh
          </vscode-button>
          <vscode-button onClick={onCancel}>Close</vscode-button>
        </>
      }
    >
      {failure && (
        <p class="field-error" role="alert">
          {failure}
        </p>
      )}
      <pre class="freshness-text" data-testid="freshness-text">
        {data.text}
      </pre>
      <div class="table-wrap">
        <table class="grid-table">
          <thead>
            <tr>
              <th scope="col">Input path</th>
              <th scope="col">Current hash (prefix)</th>
            </tr>
          </thead>
          <tbody>
            {data.inputs.map((input) => (
              <tr key={input.path}>
                <td>
                  <code>{input.path}</code>
                </td>
                <td class={input.hash === 'missing' ? 'missing' : ''}>
                  <code>{input.hash}</code>
                </td>
              </tr>
            ))}
            {data.inputs.length === 0 && (
              <tr>
                <td colSpan={2} class="muted">
                  This producer has no inputs.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </FormShell>
  );
}
