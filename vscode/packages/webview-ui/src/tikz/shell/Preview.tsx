import { useEffect, useState } from 'preact/hooks';
import { lineAt } from '../model/source';
import type { ExportFormat, PreviewResult } from '../protocol';
import type { Store } from '../store';

/** The compiled picture, shown as an image so that nothing in it can run. */
function Picture(props: { svg: string; actual: boolean }) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    const next = URL.createObjectURL(new Blob([props.svg], { type: 'image/svg+xml' }));
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [props.svg]);
  return url ? (
    <img
      class={props.actual ? 'tz-preview__image tz-preview__image--actual' : 'tz-preview__image'}
      src={url}
      alt="The picture as TeX draws it"
    />
  ) : null;
}

function Problems(props: { store: Store; result: Extract<PreviewResult, { ok: false }> }) {
  const { store, result } = props;
  if (result.kind === 'no-tex') {
    return (
      <div class="tz-empty">
        <h2>TeX is not installed</h2>
        <p>
          The preview compiles the picture with latexmk and dvisvgm. Install TeX Live or MacTeX and
          update the preview. Editing on the canvas works without it.
        </p>
      </div>
    );
  }
  return (
    <div class="tz-problems" role="alert">
      <h2>TeX could not compile the picture</h2>
      <ul>
        {result.problems.map((problem) => (
          <li>
            <span>{problem.message}</span>
            {problem.line !== undefined ? (
              <button
                type="button"
                class="acadus-link"
                onClick={() => store.openSource(lineAt(store.source, problem.line!))}
              >
                Line {problem.line}
              </button>
            ) : null}
          </li>
        ))}
      </ul>
      {result.log ? (
        <details>
          <summary>Log</summary>
          <pre>{result.log}</pre>
        </details>
      ) : null}
    </div>
  );
}

export function Preview(props: { store: Store }) {
  const { store } = props;
  const { preview, previewRunning, settings } = store.state;
  const [actual, setActual] = useState(false);
  const result = preview?.result;
  return (
    <section class="tz-preview" aria-label="TeX preview">
      <div class="tz-preview__bar">
        <button
          type="button"
          class="tz-text-button"
          disabled={previewRunning}
          onClick={() => void store.renderPreview()}
        >
          {previewRunning ? 'Compiling' : 'Update'}
        </button>
        <label>
          <input
            type="checkbox"
            checked={settings.autoPreview}
            onChange={(e) => store.setSettings({ autoPreview: e.currentTarget.checked })}
          />
          Automatic
        </label>
        <label>
          <input
            type="checkbox"
            checked={actual}
            onChange={(e) => setActual(e.currentTarget.checked)}
          />
          Actual size
        </label>
        <span class="tz-preview__state" role="status">
          {preview?.outdated ? 'The source has changed since.' : ''}
        </span>
        <select
          aria-label="Export"
          value=""
          onChange={(e) => {
            const format = e.currentTarget.value as ExportFormat;
            e.currentTarget.value = '';
            void store.exportPicture(format);
          }}
        >
          <option value="" disabled>
            Export
          </option>
          <option value="pdf">PDF</option>
          <option value="svg">SVG</option>
          <option value="png">PNG</option>
          <option value="tex">Standalone TeX</option>
        </select>
      </div>
      <div
        class={
          preview?.outdated ? 'tz-preview__page tz-preview__page--outdated' : 'tz-preview__page'
        }
      >
        {result?.ok ? (
          <Picture svg={result.svg} actual={actual} />
        ) : result ? (
          <Problems store={store} result={result} />
        ) : (
          <div class="tz-empty">
            <p>
              {previewRunning
                ? 'Compiling the picture with TeX.'
                : 'Update to see the picture as TeX draws it.'}
            </p>
          </div>
        )}
      </div>
    </section>
  );
}
