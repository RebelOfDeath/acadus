import type { EditAction } from '@acadus/tikz-engine';
import { PALETTES, keptStyles, paletteOf, recolored } from '../blocks';
import type { Palette } from '../blocks';
import type { Editor, EditorState } from '../editor';
import type { EngineModule } from '../engine';
import { loadedLibraries } from '../model/source';
import { colorHex } from './colors';
import { Choice, ColorField, NumberField } from './controls';
import { PT_PER_CM, boundsOf } from './geometry';
import { formatNumber } from './units';

type Snapshot = NonNullable<EditorState['snapshot']>;

export interface StyleDefinition {
  name: string;
  /** Option values written in the definition. */
  options: ReadonlyMap<string, string>;
  targetId?: string;
}

interface Entry {
  kind: string;
  key?: string;
  valueRaw?: string;
  span: { from: number; to: number };
}

const DEFINITION = /^(.*?)\s*\/\.(?:append )?style$/;

/** The named styles of the picture: those of its options and those its elements use. */
export function styleDefinitions(engine: EngineModule, snapshot: Snapshot): StyleDefinition[] {
  const out = new Map<string, StyleDefinition>();
  const editable = (span: { from: number; to: number } | undefined) =>
    span && span.from >= snapshot.contextLength
      ? { targetId: engine.makeStyleSourceTargetId(span) }
      : {};
  const read = (entries: readonly Entry[]) =>
    new Map(
      entries.flatMap((entry) =>
        entry.key === undefined
          ? []
          : [[entry.key, (entry.valueRaw ?? '').replace(/^\{(.*)\}$/s, '$1')] as const],
      ),
    );
  for (const element of snapshot.semantic.scene.elements) {
    for (const layer of element.styleChain) {
      if (layer.kind !== 'named-style' || out.has(layer.styleName)) continue;
      out.set(layer.styleName, {
        name: layer.styleName,
        options: read(layer.rawOptions.flatMap((list) => list.entries)),
        ...editable(layer.sourceRef?.sourceSpan),
      });
    }
  }
  for (const entry of snapshot.parse.figure.options?.entries ?? []) {
    if (entry.kind !== 'kv') continue;
    const match = DEFINITION.exec(entry.key);
    if (!match || out.has(match[1]!)) continue;
    const inner = entry.valueRaw.replace(/^\{(.*)\}$/s, '$1');
    const options = new Map(
      inner.split(/,(?![^{}]*\})/).map((part) => {
        const [key, ...value] = part.split('=');
        return [key!.trim(), value.join('=').trim()] as const;
      }),
    );
    out.set(match[1]!, { name: match[1]!, options, ...editable(entry.span) });
  }
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** The `name/.style` entries of the picture's own options, which a palette can rewrite. */
function ownStyles(snapshot: Snapshot): Map<string, string> {
  const out = new Map<string, string>();
  for (const entry of snapshot.parse.figure.options?.entries ?? []) {
    if (entry.kind !== 'kv' || entry.span.from < snapshot.contextLength) continue;
    const match = DEFINITION.exec(entry.key);
    if (match) out.set(match[1]!, entry.valueRaw);
  }
  return out;
}

/** Gives the block styles of the picture the colors of `palette`, as one change. */
export function paletteAction(
  engine: EngineModule,
  snapshot: Snapshot,
  palette: Palette,
): EditAction | undefined {
  const actions = [...ownStyles(snapshot)].flatMap(([name, definition]) => {
    const value = recolored(name, definition, palette);
    return value === undefined
      ? []
      : [
          {
            kind: 'setProperty' as const,
            elementId: engine.TIKZPICTURE_GLOBAL_TARGET_ID,
            level: 'command' as const,
            key: `${name}/.style`,
            value,
          },
        ];
  });
  return actions.length > 0 ? { kind: 'setProperties', actions } : undefined;
}

function PaletteChoice(props: { editor: Editor; engine: EngineModule; snapshot: Snapshot }) {
  const { editor, engine, snapshot } = props;
  const own = ownStyles(snapshot);
  const kept = keptStyles(own);
  const note = kept.length
    ? `Kept as they are, since they were not written by a block: ${kept.join(', ')}.`
    : 'Recolors the styles of the blocks.';
  if (!PALETTES.some((palette) => paletteAction(engine, snapshot, palette))) {
    return kept.length ? <p class="tikz-fact">{note}</p> : null;
  }
  return (
    <Choice
      label="Palette"
      value={paletteOf(own).id}
      options={PALETTES.map((palette) => ({ value: palette.id, label: palette.name }))}
      note={note}
      onChange={(id) => {
        const palette = PALETTES.find((candidate) => candidate.id === id)!;
        const action = paletteAction(engine, snapshot, palette);
        if (!action) return;
        void editor.run(action, 'Change the palette').then((done) => {
          if (done && kept.length) editor.notify(`Left unchanged: ${kept.join(', ')}.`);
        });
      }}
    />
  );
}

function styleAction(targetId: string, key: string, value: string): EditAction {
  return { kind: 'setProperty', elementId: targetId, level: 'named-style', key, value };
}

export function PictureInspector(props: {
  editor: Editor;
  engine: EngineModule;
  snapshot: Snapshot;
}) {
  const { editor, engine, snapshot } = props;
  const colors = snapshot.semantic.colorAliases;
  const frame = boundsOf(snapshot, snapshot.bounds.keys());
  const width = frame ? frame.maxX - frame.minX : 0;
  const height = frame ? frame.maxY - frame.minY : 0;
  const scaleEntry = snapshot.parse.figure.options?.entries.find(
    (entry) => entry.kind === 'kv' && entry.key === 'scale',
  );
  const scale = scaleEntry?.kind === 'kv' ? Number(scaleEntry.valueRaw) : 1;
  const text = `${snapshot.parse.source.slice(0, snapshot.contextLength)}\n${snapshot.source}`;
  const libraries = [...loadedLibraries(text)].sort();
  const styles = styleDefinitions(engine, snapshot);
  const scaleAction = (value: number) =>
    setOption(engine.TIKZPICTURE_GLOBAL_TARGET_ID, 'scale', formatNumber(value, 3));

  return (
    <div class="tikz-inspector__body">
      <details class="tikz-section" open>
        <summary>Figure size</summary>
        <p class="tikz-fact">
          {formatNumber(width / PT_PER_CM, 1)} by {formatNumber(height / PT_PER_CM, 1)} cm, as drawn
          here
        </p>
        <ul class="tikz-list">
          {(editor.state.open?.paperWidths ?? []).map((paper) => {
            const share = Math.round((width / paper.widthPt) * 100);
            return (
              <li key={paper.label} class={share > 100 ? 'tikz-warning' : undefined}>
                {share}% of {paper.label.toLowerCase()} (
                {formatNumber(paper.widthPt / PT_PER_CM, 1)} cm){share > 100 ? ', too wide' : ''}
              </li>
            );
          })}
        </ul>
        <NumberField
          label="Scale"
          value={Number.isFinite(scale) ? scale : ''}
          step={0.05}
          min={0.05}
          note="Scales positions. Text keeps its size."
          onCommit={(value) => void editor.run(scaleAction(value), 'Scale the picture')}
          onPreview={(value) => editor.preview(value === null ? null : scaleAction(value))}
        />
      </details>
      <details class="tikz-section" open>
        <summary>Styles</summary>
        <PaletteChoice editor={editor} engine={engine} snapshot={snapshot} />
        {styles.length === 0 ? (
          <p class="tikz-fact">This picture has no named styles.</p>
        ) : (
          styles.map((style) => (
            <details key={style.name} class="tikz-style">
              <summary>
                <span
                  class="tikz-swatch"
                  style={{
                    background: colorHex(style.options.get('fill') ?? '', colors) ?? 'transparent',
                    borderColor: colorHex(style.options.get('draw') ?? '', colors),
                  }}
                  aria-hidden="true"
                />
                {style.name}
              </summary>
              {style.targetId ? (
                <>
                  {(
                    [
                      ['fill', 'Fill'],
                      ['draw', 'Stroke'],
                      ['text', 'Text color'],
                    ] as const
                  ).map(([key, label]) => (
                    <ColorField
                      key={key}
                      label={label}
                      value={style.options.get(key) ?? ''}
                      documentColors={colors}
                      onCommit={(value) =>
                        void editor.run(
                          styleAction(style.targetId!, key, value),
                          `Change style ${style.name}`,
                        )
                      }
                      onPreview={(value) =>
                        editor.preview(
                          value === null ? null : styleAction(style.targetId!, key, value),
                        )
                      }
                    />
                  ))}
                  <NumberField
                    label="Line width"
                    value={lineWidth(style.options.get('line width'))}
                    unit="pt"
                    step={0.1}
                    min={0}
                    onCommit={(value) =>
                      void editor.run(
                        styleAction(style.targetId!, 'line width', `${formatNumber(value)}pt`),
                        `Change style ${style.name}`,
                      )
                    }
                  />
                </>
              ) : (
                <p class="tikz-fact">
                  Defined in the preamble of the paper. Edit it in its own file.
                </p>
              )}
            </details>
          ))
        )}
      </details>
      <details class="tikz-section">
        <summary>Colors</summary>
        {colors.size === 0 ? (
          <p class="tikz-fact">No colors are defined here.</p>
        ) : (
          <ul class="tikz-list">
            {[...colors].map(([name, hex]) => (
              <li key={name}>
                <span class="tikz-swatch" style={{ background: hex }} aria-hidden="true" /> {name}
              </li>
            ))}
          </ul>
        )}
        <p class="tikz-fact">Define colors in the source with definecolor or colorlet.</p>
      </details>
      <details class="tikz-section">
        <summary>TikZ libraries</summary>
        <p class="tikz-fact">{libraries.length ? libraries.join(', ') : 'None are loaded here.'}</p>
      </details>
    </div>
  );
}

function setOption(elementId: string, key: string, value: string): EditAction {
  return { kind: 'setProperty', elementId, level: 'command', key, value };
}

function lineWidth(written: string | undefined): number | '' {
  const match = /^([\d.]+)\s*pt$/.exec(written ?? '');
  return match ? Number(match[1]) : '';
}
