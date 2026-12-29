import { useState } from 'preact/hooks';
import type { TextRange } from '../engine';
import type { Store } from '../store';

export function lineRange(source: string, line: number): TextRange {
  let from = 0;
  for (let i = 1; i < line; i++) {
    const next = source.indexOf('\n', from);
    if (next < 0) break;
    from = next + 1;
  }
  const end = source.indexOf('\n', from);
  return { from, to: end < 0 ? source.length : end };
}

/** What keeps the slide from being drawn as it is written. The last good page stays below. */
export function Notices(props: { store: Store }) {
  const { store } = props;
  const { views, open } = store.state;
  const [log, setLog] = useState(false);
  const [hidden, setHidden] = useState('');
  if (!open) return null;
  const problems = views.problems.slice(0, 5);
  const key = problems.map((p) => `${p.line} ${p.message}`).join('\n');
  return (
    <div class="tz-notices" role="status">
      {!open.editable ? (
        <div class="tz-notice">This document cannot be edited. You can look at it here.</div>
      ) : null}
      {views.noTex ? (
        <div class="tz-notice">
          No TeX program was found, so the slides are drawn roughly. You can edit structure and
          text. Install TeX to see the real slides, to export and to present.
        </div>
      ) : null}
      {problems.length > 0 && key !== hidden ? (
        <div class="tz-notice tz-notice--list">
          <ul class="sl-problems">
            {problems.map((problem, i) => (
              <li key={i}>
                {problem.line !== undefined ? `Line ${problem.line}: ` : ''}
                {problem.message}{' '}
                {problem.line !== undefined ? (
                  <button
                    type="button"
                    class="acadus-link"
                    onClick={() => store.openSource(lineRange(store.source, problem.line!))}
                  >
                    Show in source
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
          <div class="sl-notice-actions">
            {views.log ? (
              <button
                type="button"
                class="acadus-link"
                aria-expanded={log}
                onClick={() => setLog(!log)}
              >
                {log ? 'Hide the TeX log' : 'Show the TeX log'}
              </button>
            ) : null}
            <button type="button" class="acadus-link" onClick={() => setHidden(key)}>
              Hide
            </button>
          </div>
          {log && views.log ? <pre class="sl-log">{views.log.slice(-6000)}</pre> : null}
        </div>
      ) : null}
    </div>
  );
}
