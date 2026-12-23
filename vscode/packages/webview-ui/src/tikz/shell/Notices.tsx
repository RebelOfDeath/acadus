import { useState } from 'preact/hooks';
import { missingLibraries } from '../model/source';
import type { Store } from '../store';

/** What the person should know about this picture: what is missing, and what the canvas cannot draw. */
export function Notices(props: { store: Store }) {
  const { store } = props;
  const { snapshot, open } = store.state;
  const [expanded, setExpanded] = useState(false);
  const [dismissed, setDismissed] = useState('');
  if (!snapshot || !open) return null;

  const libraries = missingLibraries(
    snapshot.semantic.scene.requiredTikzLibraries,
    `${store.context}\n${snapshot.source}`,
  );
  const messages = [
    ...new Set(snapshot.diagnostics.filter((d) => d.severity !== 'info').map((d) => d.message)),
  ];
  const images = snapshot.model.diagnostics.map((d) => d.message);
  const problems = [...new Set([...messages, ...images])];
  const key = problems.join('\n');
  const first = snapshot.diagnostics.find((d) => d.range)?.range;

  return (
    <div class="tz-notices">
      {!open.editable ? (
        <div class="tz-notice">This document cannot be edited. You can look at it here.</div>
      ) : null}
      {libraries.length > 0 && open.editable ? (
        <div class="tz-notice">
          <span>
            TeX needs the TikZ {libraries.length === 1 ? 'library' : 'libraries'}{' '}
            {libraries.join(', ')}.
          </span>
          <button
            type="button"
            class="tz-text-button"
            onClick={() => void store.addLibraries(libraries)}
          >
            Add to preamble
          </button>
        </div>
      ) : null}
      {problems.length > 0 && key !== dismissed ? (
        <div class="tz-notice tz-notice--list">
          <div class="tz-notice__head">
            <button
              type="button"
              class="acadus-link"
              aria-expanded={expanded}
              onClick={() => setExpanded(!expanded)}
            >
              The canvas cannot show everything in this picture ({problems.length})
            </button>
            {first ? (
              <button type="button" class="acadus-link" onClick={() => store.openSource(first)}>
                Show in source
              </button>
            ) : null}
            <button type="button" class="acadus-link" onClick={() => setDismissed(key)}>
              Hide
            </button>
          </div>
          {expanded ? (
            <ul>
              {problems.slice(0, 30).map((message) => (
                <li>{message}</li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
