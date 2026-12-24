import { useEffect, useRef, useState } from 'preact/hooks';
import type { Editor } from '../editor';
import type { EngineModule } from '../engine';
import type { FoundIcon, IconStatus } from '../protocol';
import { useEngine } from './engine';

const SEARCH_DELAY_MS = 350;

interface Shown {
  icon: FoundIcon;
  url: string;
}

/** The icons that can be drawn as TikZ, with a picture of each. */
function drawable(engine: EngineModule, icons: readonly FoundIcon[]): Shown[] {
  return icons.flatMap((icon) => {
    try {
      engine.iconToTikz(icon.shape);
      return [{ icon, url: engine.iconPreview(icon.shape, '#000000') }];
    } catch {
      return [];
    }
  });
}

/** The picture sets its own x or y unit, so an icon has to say that it is drawn in cm. */
const OWN_UNITS = /^\\begin\s*\{tikzpicture\}\s*\[(?:[^\]]*,)?\s*[xy]\s*=/;

function pictureText({ state: { snapshot } }: Editor): string {
  const range = snapshot?.figures[snapshot.figureIndex]?.range;
  return range ? snapshot.source.slice(range.from, range.to) : '';
}

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** Search open icon sets and insert an icon as TikZ paths. Packs make a field's icons available offline. */
export function Icons({ editor }: { editor: Editor }) {
  const engine = useEngine(editor);
  const [status, setStatus] = useState<IconStatus>();
  const [query, setQuery] = useState('');
  const [shown, setShown] = useState<Shown[]>();
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState<string>();
  const searches = useRef(0);
  const editable = editor.state.open?.editable !== false;
  const installed = status?.packs.filter((pack) => pack.installed) ?? [];
  const usable = status !== undefined && (status.online || installed.length > 0);
  const sources = `${status?.online}${installed.map((pack) => pack.id).join()}`;

  useEffect(() => {
    editor.icons.status().then(setStatus, (error: unknown) => setProblem(messageOf(error)));
  }, [editor]);

  useEffect(() => {
    const search = ++searches.current;
    if (!engine || !usable || query.trim() === '') {
      setShown(undefined);
      return;
    }
    const timer = setTimeout(() => {
      editor.icons.search(query).then(
        (result) => {
          if (search !== searches.current) return;
          setShown(drawable(engine, result.icons));
          setProblem(result.problem);
        },
        (error: unknown) => search === searches.current && setProblem(messageOf(error)),
      );
    }, SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [editor, engine, query, usable, sources]);

  const change = async (what: string, next: () => Promise<IconStatus>) => {
    setBusy(what);
    setProblem(undefined);
    try {
      setStatus(await next());
    } catch (error) {
      setProblem(messageOf(error));
    }
    setBusy(undefined);
  };

  const insert = async (icon: FoundIcon) => {
    if (!engine) return;
    const name = icon.id.split(':')[1]!;
    const statements = engine.iconToTikz(icon.shape, {
      name,
      ownUnits: OWN_UNITS.test(pictureText(editor)),
      comment: `Icon ${icon.id} (${icon.set}, ${icon.license} license)`,
    });
    await editor.insert({ statements }, `Insert ${name} icon`);
  };

  return (
    <div class="tikz-palette" role="region" aria-label="Icons">
      <input
        type="search"
        class="tikz-input"
        aria-label="Search icons"
        placeholder="Search icons and logos"
        value={query}
        disabled={!usable}
        onInput={(event) => setQuery(event.currentTarget.value)}
      />
      {problem ? (
        <p class="tikz-fact tikz-warning" role="alert">
          {problem}
        </p>
      ) : null}
      {status && !status.online ? (
        <div class="tikz-icons__offer">
          <p class="tikz-fact">
            Search more than 75,000 open icons and logos online. Your search words are sent to
            api.iconify.design, and nothing else is.
          </p>
          <button
            type="button"
            class="tikz-button"
            disabled={busy !== undefined}
            onClick={() => void change('online', () => editor.icons.setOnline(true))}
          >
            Turn on online search
          </button>
        </div>
      ) : null}
      {shown ? (
        shown.length === 0 && !problem ? (
          <p class="tikz-fact">No icon matches. Try one common word, such as "robot".</p>
        ) : (
          <ul class="tikz-icons__grid" aria-label="Icons found">
            {shown.map(({ icon, url }) => (
              <li key={icon.id}>
                <button
                  type="button"
                  class="tikz-icons__icon"
                  title={`${icon.id} (${icon.set}, ${icon.license})`}
                  aria-label={`Insert ${icon.id}`}
                  disabled={!editable}
                  onClick={() => void insert(icon)}
                >
                  <img src={url} alt="" />
                </button>
              </li>
            ))}
          </ul>
        )
      ) : null}
      {status ? (
        <details class="tikz-section" open={!usable || installed.length > 0}>
          <summary>Offline packs</summary>
          <ul class="tikz-icons__packs">
            {status.packs.map((pack) => (
              <li key={pack.id}>
                <span>
                  {pack.name}
                  <span class="tikz-fact">
                    {pack.description}. About {pack.icons.toLocaleString('en')} icons, {pack.sizeMb}{' '}
                    MB.
                  </span>
                </span>
                <button
                  type="button"
                  class="tikz-button"
                  disabled={busy !== undefined}
                  aria-label={`${pack.installed ? 'Delete' : 'Download'} ${pack.name}`}
                  onClick={() =>
                    void change(pack.id, () => editor.icons.changePack(pack.id, !pack.installed))
                  }
                >
                  {busy === pack.id ? 'Working' : pack.installed ? 'Delete' : 'Download'}
                </button>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      {status?.online ? (
        <p class="tikz-fact">
          Icons by Iconify.{' '}
          <button
            type="button"
            class="acadus-link"
            disabled={busy !== undefined}
            onClick={() => void change('online', () => editor.icons.setOnline(false))}
          >
            Turn off online search
          </button>
        </p>
      ) : null}
      {shown && shown.length > 0 ? (
        <p class="tikz-fact">Logos can be trademarks of their owners.</p>
      ) : null}
    </div>
  );
}
