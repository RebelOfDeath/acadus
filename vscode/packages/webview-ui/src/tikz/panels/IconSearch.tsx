import type * as drawingModule from '@acadus/tikz-engine/icons';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { IconSource } from '../editor';
import type { FoundIcon, IconStatus } from '../protocol';

/** What turns an icon into TikZ and into a picture for the page. */
export type IconDrawing = Pick<typeof drawingModule, 'iconToTikz' | 'iconPreview'>;

const SEARCH_DELAY_MS = 350;

interface Shown {
  icon: FoundIcon;
  url: string;
}

/** The icons that can be drawn as TikZ, with a picture of each. */
function drawable(drawing: IconDrawing, icons: readonly FoundIcon[]): Shown[] {
  return icons.flatMap((icon) => {
    try {
      drawing.iconToTikz(icon.shape);
      return [{ icon, url: drawing.iconPreview(icon.shape, '#000000') }];
    } catch {
      return [];
    }
  });
}

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** Search open icon sets and insert an icon as TikZ paths. Packs make a field's icons available offline. */
export function IconSearch(props: {
  icons: IconSource;
  /** Undefined while it loads. */
  drawing: IconDrawing | undefined;
  editable: boolean;
  /** The verb on each icon, for a screen reader. */
  verb?: string;
  /** Put the cursor into the search field once it can be used. */
  focus?: boolean;
  onChoose: (icon: FoundIcon) => void;
}) {
  const { icons, drawing, editable } = props;
  const [status, setStatus] = useState<IconStatus>();
  const [query, setQuery] = useState('');
  const [shown, setShown] = useState<Shown[]>();
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState<string>();
  const searches = useRef(0);
  const field = useRef<HTMLInputElement>(null);
  const installed = status?.packs.filter((pack) => pack.installed) ?? [];
  const usable = status !== undefined && (status.online || installed.length > 0);
  const sources = `${status?.online}${installed.map((pack) => pack.id).join()}`;

  useEffect(() => {
    icons.status().then(setStatus, (error: unknown) => setProblem(messageOf(error)));
  }, [icons]);

  useEffect(() => {
    const search = ++searches.current;
    if (!drawing || !usable || query.trim() === '') {
      setShown(undefined);
      return;
    }
    const timer = setTimeout(() => {
      icons.search(query).then(
        (result) => {
          if (search !== searches.current) return;
          setShown(drawable(drawing, result.icons));
          setProblem(result.problem);
        },
        (error: unknown) => search === searches.current && setProblem(messageOf(error)),
      );
    }, SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [icons, drawing, query, usable, sources]);

  useEffect(() => {
    if (props.focus && usable) field.current?.focus();
  }, [props.focus, usable]);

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

  return (
    <div class="tikz-palette" role="region" aria-label="Icons">
      <input
        type="search"
        class="tikz-input"
        ref={field}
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
            onClick={() => void change('online', () => icons.setOnline(true))}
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
                  aria-label={`${props.verb ?? 'Insert'} ${icon.id}`}
                  disabled={!editable}
                  onClick={() => props.onChoose(icon)}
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
                    void change(pack.id, () => icons.changePack(pack.id, !pack.installed))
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
            onClick={() => void change('online', () => icons.setOnline(false))}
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
