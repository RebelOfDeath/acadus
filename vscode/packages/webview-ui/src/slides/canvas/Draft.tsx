import { useEffect, useMemo, useState } from 'preact/hooks';
import type { TextRun } from '../engine';
import { resolveColor } from '../engine';
import { draftPage } from '../model/draft';
import { CM_PER_PT } from '../model/units';
import type { Store } from '../store';
import { SIZE_FACTOR } from '../text/dom';

export function Runs(props: { runs: readonly TextRun[] }) {
  return (
    <>
      {props.runs.map((run, i) => {
        const color =
          run.color ??
          (run.colorName === 'alert' ? '#c00000' : run.colorName && resolveColor(run.colorName));
        return (
          <span
            key={i}
            style={{
              fontWeight: run.bold ? 700 : undefined,
              fontStyle: run.italic ? 'italic' : undefined,
              fontFamily: run.monospace
                ? 'var(--sl-mono)'
                : run.math
                  ? 'var(--sl-serif)'
                  : undefined,
              fontVariant: run.smallCaps ? 'small-caps' : undefined,
              textDecoration: run.underline ? 'underline' : run.strike ? 'line-through' : undefined,
              verticalAlign: run.vertical,
              fontSize: run.vertical
                ? '0.7em'
                : run.size
                  ? `${SIZE_FACTOR[run.size]}em`
                  : undefined,
              color,
            }}
          >
            {run.text}
          </span>
        );
      })}
    </>
  );
}

const pictures = new WeakMap<Store, Map<string, Promise<string | undefined>>>();

/** An included picture as a `data:` URL, read once. */
function pictureOf(store: Store, name: string): Promise<string | undefined> {
  let known = pictures.get(store);
  if (!known) pictures.set(store, (known = new Map<string, Promise<string | undefined>>()));
  let picture = known.get(name);
  if (!picture) {
    picture = store.client.request('readImage', { name }).then(
      (image) => image?.dataBase64 && `data:image/${image.type};base64,${image.dataBase64}`,
      () => undefined,
    );
    known.set(name, picture);
  }
  return picture;
}

function Picture(props: { store: Store; name: string }) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    let wanted = true;
    void pictureOf(props.store, props.name).then((found) => wanted && setUrl(found));
    return () => {
      wanted = false;
    };
  }, [props.store, props.name]);
  return url ? <img src={url} alt="" draggable={false} /> : <span>{props.name}</span>;
}

/** A slide drawn without TeX. Everything is in cm of the slide, scaled to `width` pixels. */
export function DraftSlide(props: { store: Store; index: number; width: number }) {
  const { store, index, width } = props;
  const { text, values } = store.state;
  const slide = text?.deck.slides[index];
  const draft = useMemo(
    () => (text && slide ? draftPage(slide, text.deck, text.source, values) : undefined),
    [text, slide, values],
  );
  if (!text || !draft) return null;
  const scale = width / text.deck.widthCm;
  const px = (cm: number) => `${cm * scale}px`;
  return (
    <div class="sl-draft" aria-hidden="true">
      {draft.items.map((item) => (
        <div
          key={item.id}
          class={`sl-draft__item sl-draft__item--${item.kind}`}
          style={{
            left: px(item.box.x),
            top: px(item.box.y),
            width: px(item.box.width),
            minHeight: px(item.box.height),
            fontSize: px(item.sizePt * CM_PER_PT),
            textAlign: item.align,
          }}
        >
          {item.heading ? (
            <div class="sl-draft__heading">
              <Runs runs={item.heading} />
            </div>
          ) : null}
          {item.paragraphs.map((paragraph, i) => (
            <p
              key={i}
              style={paragraph.level > 0 ? { marginLeft: `${paragraph.level * 1.6}em` } : undefined}
              data-marker={paragraph.marker}
            >
              <Runs runs={paragraph.runs} />
            </p>
          ))}
          {item.image ? (
            <Picture store={store} name={item.image} />
          ) : item.label ? (
            <span class="sl-draft__label">{item.label.slice(0, 400)}</span>
          ) : null}
        </div>
      ))}
    </div>
  );
}
