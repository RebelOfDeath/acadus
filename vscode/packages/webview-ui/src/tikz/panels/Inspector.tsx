import type { EditAction, SessionSnapshot } from '@acadus/tikz-engine';
import { useMemo, useState } from 'preact/hooks';
import type { Editor } from '../editor';
import type { EngineModule } from '../engine';
import { remapId } from '../model/remap';
import { SceneIndex } from '../model/scene';
import { ColorField, NumberField } from './controls';
import { useEditorState, useEngine } from './engine';
import { FieldRow } from './fields';
import { PT_PER_CM, boundsOf, moveAction, resizeAction } from './geometry';
import { type Section, type Target, originOf, paintAction, sectionsOf, targetsOf } from './model';
import { PictureInspector } from './picture';
import { drawnIds, findLayer, layerTree, type Layer } from './tree';

const IMAGE = /^\s*\\includegraphics\b/;

/** The text of a node as written, with the element it belongs to. */
export function nodeText(snapshot: SessionSnapshot, id: string): string | undefined {
  for (const element of snapshot.semantic.scene.elements) {
    if (element.sourceRef.sourceId !== id || element.adornment) continue;
    if (element.kind !== 'Text' || !element.textSourceSpan) continue;
    const { from, to } = element.textSourceSpan;
    return snapshot.parse.source.slice(from, to);
  }
  return undefined;
}

function TextEditor(props: {
  editor: Editor;
  snapshot: SessionSnapshot;
  id: string;
  text: string;
  readOnly?: string;
}) {
  const { editor, snapshot, id, text } = props;
  // Ids are positions, so a draft remembers the picture it was typed on to find its node again.
  const [typed, setTyped] = useState<{ value: string; on: SessionSnapshot; id: string }>();
  const draft = typed?.value;
  const [seen, setSeen] = useState(text);
  if (seen !== text) {
    setSeen(text);
    setTyped(undefined);
  }
  const setDraft = (value: string | undefined) =>
    setTyped(
      value === undefined ? undefined : { value, on: typed?.on ?? snapshot, id: typed?.id ?? id },
    );
  const commit = () => {
    if (!typed) return;
    const now = editor.state.snapshot ?? snapshot;
    const target =
      now === typed.on
        ? typed.id
        : remapId(new SceneIndex(typed.on), new SceneIndex(now), typed.id);
    if (target === undefined)
      editor.notify('The node changed in the source, so the text was not set.');
    else if (typed.value !== nodeText(now, target))
      void editor.run(
        { kind: 'updateNodeText', elementId: target, text: typed.value },
        'Change text',
      );
  };
  return (
    <details class="tikz-section" open>
      <summary>Text</summary>
      <textarea
        class="tikz-input tikz-text"
        aria-label="Text in TeX"
        rows={Math.min(8, Math.max(2, (draft ?? text).split('\n').length))}
        spellcheck={false}
        value={draft ?? text}
        disabled={props.readOnly !== undefined}
        onInput={(event) => setDraft(event.currentTarget.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) commit();
          else if (event.key === 'Escape') setDraft(undefined);
        }}
      />
      <p class="tikz-fact">
        {props.readOnly ??
          'TeX source. Start a new line with two backslashes and set an alignment.'}
      </p>
    </details>
  );
}

function ImageSection(props: { editor: Editor; engine: EngineModule; id: string; text: string }) {
  const { editor, engine, id, text } = props;
  const match = /\\includegraphics\s*(?:\[([^\]]*)\])?\s*\{([^}]*)\}/.exec(text);
  const width = /(?:^|,)\s*width\s*=\s*([\d.]+)\s*(cm|mm|pt|in)/.exec(match?.[1] ?? '');
  const scales: Record<string, number> = { cm: 1, mm: 0.1, in: 2.54, pt: 2.54 / 72.27 };
  const change = (cm: number): EditAction | null => {
    const result = engine.setIncludegraphicsOption(
      text,
      { from: 0, to: text.length },
      'width',
      `${Number(cm.toFixed(2))}cm`,
    );
    return result.kind === 'success'
      ? { kind: 'updateNodeText', elementId: id, text: result.newSource }
      : null;
  };
  return (
    <details class="tikz-section" open>
      <summary>Image</summary>
      <p class="tikz-fact">{match?.[2] ?? 'Image'}</p>
      <NumberField
        label="Image width"
        value={width ? Number(width[1]) * scales[width[2]!]! : ''}
        unit="cm"
        step={0.1}
        min={0.1}
        placeholder="Natural size"
        onCommit={(value) => {
          const action = change(value);
          if (action) void editor.run(action, 'Change image width');
          else editor.notify('The width of this image cannot be changed here.');
        }}
        onPreview={(value) => editor.preview(value === null ? null : change(value))}
      />
    </details>
  );
}

function Geometry(props: {
  editor: Editor;
  engine: EngineModule;
  snapshot: SessionSnapshot;
  selection: readonly string[];
  layers: readonly Layer[];
  targets: readonly Target[];
}) {
  const { editor, engine, snapshot, selection, layers, targets } = props;
  const frame = boundsOf(
    snapshot,
    selection.flatMap((id) => drawnIds(layers, id)),
  );
  if (!frame) return null;
  const single = selection.length === 1 ? targets[0] : undefined;
  const sizeProperty = single?.descriptor.sections
    .flatMap((section) => section.properties)
    .find((property) => property.id === 'node-minimum-width');
  const node =
    sizeProperty && 'write' in sizeProperty && sizeProperty.write?.writable
      ? { writeTargetId: sizeProperty.write.elementId }
      : undefined;
  const origin = single && sizeProperty && originOf(engine, snapshot, single, sizeProperty);
  const run = (action: EditAction | undefined, label: string) => {
    if (action) void editor.run(action, label);
  };
  const position = (axis: 'x' | 'y') => {
    const center = axis === 'x' ? frame.minX + frame.maxX : frame.minY + frame.maxY;
    const at = (value: number) => moveAction(engine, snapshot, selection, axis, value);
    // A move is measured from the document, which a scrub does not change.
    return (
      <NumberField
        label={axis.toUpperCase()}
        value={center / 2 / PT_PER_CM}
        unit="cm"
        step={0.1}
        onCommit={(value) => run(at(value), 'Move')}
        onPreview={(value) => editor.preview(value === null ? null : (at(value) ?? null))}
      />
    );
  };
  const size = (dimension: 'width' | 'height') => {
    const extent = dimension === 'width' ? frame.maxX - frame.minX : frame.maxY - frame.minY;
    const at = (value: number) =>
      resizeAction(engine, snapshot, single!.id, dimension, value, node);
    return (
      <NumberField
        label={dimension === 'width' ? 'Width' : 'Height'}
        value={extent / PT_PER_CM}
        unit="cm"
        step={0.1}
        min={0.01}
        disabled={!single}
        onCommit={(value) => run(at(value), 'Resize')}
        onPreview={(value) => editor.preview(value === null ? null : (at(value) ?? null))}
      />
    );
  };
  return (
    <details class="tikz-section" open>
      <summary>Position and size</summary>
      <div class="tikz-pair">
        {position('x')}
        {position('y')}
        {size('width')}
        {size('height')}
      </div>
      {node ? (
        <p class="tikz-fact">
          Width and height set the smallest size of the node.
          {origin?.kind === 'style'
            ? ` Style ${origin.name} sets one, and a size typed here applies to this element only.`
            : ''}
        </p>
      ) : null}
    </details>
  );
}

const ALIGN = [
  ['left', 'Left', 'Align left edges'],
  ['center', 'Center', 'Align horizontal centers'],
  ['right', 'Right', 'Align right edges'],
  ['top', 'Top', 'Align top edges'],
  ['middle', 'Middle', 'Align vertical centers'],
  ['bottom', 'Bottom', 'Align bottom edges'],
] as const;

function Arrange(props: { editor: Editor; selection: readonly string[] }) {
  const { editor, selection } = props;
  const ids = [...selection];
  const button = (text: string, label: string, action: EditAction) => (
    <button
      type="button"
      class="tikz-button"
      title={label}
      aria-label={label}
      onClick={() => void editor.run(action, label)}
    >
      {text}
    </button>
  );
  return (
    <details class="tikz-section" open>
      <summary>Arrange</summary>
      {ids.length > 1 ? (
        <div class="tikz-buttons" role="group" aria-label="Align">
          {ALIGN.map(([mode, text, label]) =>
            button(text, label, { kind: 'alignElements', elementIds: ids, mode }),
          )}
          {ids.length > 2 ? (
            <>
              {button('Spread across', 'Distribute horizontally', {
                kind: 'distributeElements',
                elementIds: ids,
                axis: 'horizontal',
              })}
              {button('Spread down', 'Distribute vertically', {
                kind: 'distributeElements',
                elementIds: ids,
                axis: 'vertical',
              })}
            </>
          ) : null}
        </div>
      ) : null}
      <div class="tikz-buttons" role="group" aria-label="Order">
        {(
          [
            ['sendToBack', 'To back', 'Send to back'],
            ['sendBackward', 'Backward', 'Send backward'],
            ['bringForward', 'Forward', 'Bring forward'],
            ['bringToFront', 'To front', 'Bring to front'],
          ] as const
        ).map(([direction, text, label]) =>
          button(text, label, { kind: 'reorderElements', elementIds: ids, direction }),
        )}
        {ids.length > 1
          ? button('Group', 'Group', { kind: 'groupElements', elementIds: ids })
          : null}
        {ids.some((id) => id.startsWith('scope:'))
          ? button('Ungroup', 'Ungroup', { kind: 'ungroupElements', elementIds: ids })
          : null}
      </div>
    </details>
  );
}

/** The options a group passes on to what it holds. */
function GroupStyle(props: { editor: Editor; snapshot: SessionSnapshot; id: string }) {
  const { editor, snapshot, id } = props;
  type Statement = SessionSnapshot['parse']['figure']['body'][number];
  const find = (body: readonly Statement[]): Statement | undefined => {
    for (const statement of body) {
      if (statement.id === id) return statement;
      const inner = statement.kind === 'Scope' ? find(statement.body) : undefined;
      if (inner) return inner;
    }
    return undefined;
  };
  const statement = find(snapshot.parse.figure.body);
  if (statement?.kind !== 'Scope') return null;
  const written = (key: string) => {
    const entry = statement.options?.entries.findLast((o) => o.kind === 'kv' && o.key === key);
    return entry?.kind === 'kv' ? entry.valueRaw : '';
  };
  const action = (key: string, value: string): EditAction => ({
    kind: 'setProperty',
    elementId: id,
    level: 'command',
    key,
    value,
  });
  return (
    <details class="tikz-section" open>
      <summary>Group options</summary>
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
          value={written(key)}
          documentColors={snapshot.semantic.colorAliases}
          onCommit={(value) => void editor.run(action(key, value), 'Change group')}
          onPreview={(value) => editor.preview(value === null ? null : action(key, value))}
        />
      ))}
      <p class="tikz-fact">Elements with their own value keep it.</p>
    </details>
  );
}

/** Width and height stand under Position and size, so the node's minimum sizes are not listed a second time. */
const SHOWN_AS_SIZE = new Set(['node-minimum-width', 'node-minimum-height']);

function Properties(props: {
  editor: Editor;
  engine: EngineModule;
  snapshot: SessionSnapshot;
  targets: readonly Target[];
  sections: readonly Section[];
  selectionKey: string;
}) {
  const { editor, engine, snapshot, targets } = props;
  const [toStyle, setToStyle] = useState(false);
  const names = new Set(
    props.sections.flatMap((section) =>
      section.fields.flatMap((field) => (field.style?.targetId ? [field.style.name] : [])),
    ),
  );
  return (
    <>
      {names.size > 0 ? (
        <div class="tikz-scope" role="group" aria-label="What a change to a styled value edits">
          <span>Edit</span>
          <button type="button" aria-pressed={!toStyle} onClick={() => setToStyle(false)}>
            {targets.length > 1 ? 'These elements' : 'This element'}
          </button>
          <button type="button" aria-pressed={toStyle} onClick={() => setToStyle(true)}>
            {names.size === 1 ? `Style ${[...names][0]!}` : 'Shared styles'}
          </button>
        </div>
      ) : null}
      {props.sections.map((section) => (
        <details key={section.id} class="tikz-section" open={section.id !== 'transform'}>
          <summary>{section.title}</summary>
          {section.paint ? (
            <label class="tikz-paint">
              <input
                type="checkbox"
                checked={section.paint.enabled}
                disabled={!section.paint.writable}
                onChange={(event) => {
                  const action = paintAction(targets, section.id, event.currentTarget.checked);
                  if (action) void editor.run(action, `Change ${section.id}`);
                }}
              />
              {section.paint.mixed ? `${section.title} (mixed)` : `Show ${section.id}`}
            </label>
          ) : null}
          {section.fields
            .filter((field) => !SHOWN_AS_SIZE.has(field.key))
            .map((field) => (
              <FieldRow
                key={`${props.selectionKey}:${field.key}`}
                editor={editor}
                engine={engine}
                field={field}
                documentColors={snapshot.semantic.colorAliases}
                toStyle={toStyle}
              />
            ))}
        </details>
      ))}
    </>
  );
}

function heading(layers: readonly Layer[], selection: readonly string[]): string {
  if (selection.length > 1) return `${selection.length} elements`;
  return findLayer(layers, selection[0]!)?.layer.name ?? 'Element';
}

/** Properties of the selection, or of the picture when nothing is selected. */
export function Inspector({ editor }: { editor: Editor }) {
  const state = useEditorState(editor);
  const engine = useEngine(editor);
  const { snapshot, selection } = state;
  const model = useMemo(() => {
    if (!engine || !snapshot) return undefined;
    const layers = layerTree(snapshot);
    const targets = targetsOf(engine, snapshot, selection);
    // A group, or a mix with one, shows no element properties: they would reach only part of the selection.
    const sections =
      targets.length === selection.length ? sectionsOf(engine, snapshot, targets) : [];
    return { layers, targets, sections };
  }, [engine, snapshot, selection]);

  if (!engine || !snapshot || !model) {
    return (
      <div class="tikz-inspector" role="region" aria-label="Inspector">
        <p class="tikz-fact">No picture is open.</p>
      </div>
    );
  }
  const { layers, targets, sections } = model;
  const editable = state.open?.editable !== false;
  const only = selection.length === 1 ? selection[0]! : undefined;
  const text = only === undefined ? undefined : nodeText(snapshot, only);
  const descriptor = targets[0]?.descriptor;
  return (
    <div class="tikz-inspector" role="region" aria-label="Inspector">
      {selection.length === 0 ? (
        <>
          <h2 class="tikz-heading">Picture</h2>
          <fieldset class="tikz-fields" disabled={!editable}>
            <PictureInspector editor={editor} engine={engine} snapshot={snapshot} />
          </fieldset>
        </>
      ) : (
        <>
          <h2 class="tikz-heading">{heading(layers, selection)}</h2>
          {only !== undefined && descriptor?.readOnlyReason ? (
            <p class="tikz-fact tikz-warning">{descriptor.readOnlyReason}</p>
          ) : null}
          {only !== undefined && descriptor?.infoNote ? (
            <p class="tikz-fact">{descriptor.infoNote}</p>
          ) : null}
          <fieldset class="tikz-fields" disabled={!editable}>
            {text !== undefined && only !== undefined ? (
              IMAGE.test(text) ? (
                <ImageSection key={only} editor={editor} engine={engine} id={only} text={text} />
              ) : (
                <TextEditor
                  key={only}
                  editor={editor}
                  snapshot={snapshot}
                  id={only}
                  text={text}
                  {...(only.startsWith('foreach:')
                    ? { readOnly: 'This text comes from a loop. Edit it in the source.' }
                    : {})}
                />
              )
            ) : null}
            <Geometry
              key={selection.join()}
              editor={editor}
              engine={engine}
              snapshot={snapshot}
              selection={selection}
              layers={layers}
              targets={targets}
            />
            {only?.startsWith('scope:') ? (
              <>
                <p class="tikz-fact">Double-click the group to edit what is inside it.</p>
                <GroupStyle editor={editor} snapshot={snapshot} id={only} />
              </>
            ) : null}
            {selection.length > 1 && selection.some((id) => id.startsWith('scope:')) ? (
              <p class="tikz-fact">
                The selection holds a group, so element properties are not shown. Select elements
                without the group, or double-click the group to edit what is inside it.
              </p>
            ) : null}
            <Properties
              editor={editor}
              engine={engine}
              snapshot={snapshot}
              targets={targets}
              sections={sections}
              selectionKey={selection.join()}
            />
            <Arrange editor={editor} selection={selection} />
          </fieldset>
        </>
      )}
    </div>
  );
}
