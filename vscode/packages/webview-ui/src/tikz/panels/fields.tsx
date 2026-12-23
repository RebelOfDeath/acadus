import { useState } from 'preact/hooks';
import type { Editor } from '../editor';
import type { EngineModule } from '../engine';
import { Check, Choice, ColorField, NumberField } from './controls';
import { type Field, type FieldValue, fieldAction } from './model';

const FROM: Record<string, string> = {
  picture: 'From the picture options.',
  scope: 'From the group around it.',
  path: 'From the line it is on.',
  every: 'From an every node style.',
  preamble: 'From the preamble of the paper.',
};

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** One property, with where its value comes from and the choice to change the shared style instead. */
export function FieldRow(props: {
  editor: Editor;
  engine: EngineModule;
  field: Field;
  documentColors: ReadonlyMap<string, string>;
}) {
  const { editor, engine, field } = props;
  const [toStyle, setToStyle] = useState(false);
  const style = field.style;
  const shared = toStyle && style?.targetId !== undefined;
  const label = `Change ${field.label.toLowerCase()}`;
  const commit = (value: FieldValue) => {
    const action = fieldAction(engine, field, value, shared);
    if (action) void editor.run(action, label);
    else editor.notify('This value cannot be changed here.');
  };
  const preview = (value: FieldValue | null) =>
    editor.preview(value === null ? null : (fieldAction(engine, field, value, shared) ?? null));
  const disabled = field.readOnly !== undefined && !shared;
  const item = field.items[0]!;
  const property = item.property;

  let note = null;
  if (disabled) note = <span>{field.readOnly}</span>;
  else if (style) {
    note = (
      <>
        <span>
          From style {style.name}. {style.reason ?? ''}
        </span>
        {style.targetId ? (
          <span class="tikz-scope" role="group" aria-label={`What ${label.toLowerCase()} changes`}>
            <button type="button" aria-pressed={!shared} onClick={() => setToStyle(false)}>
              This element
            </button>
            <button type="button" aria-pressed={shared} onClick={() => setToStyle(true)}>
              Style {style.name}
            </button>
          </span>
        ) : null}
      </>
    );
  } else if (field.origin && FROM[field.origin.kind]) note = <span>{FROM[field.origin.kind]}</span>;
  if (!disabled && 'note' in property && property.note)
    note = (
      <>
        {note}
        <span>{property.note}</span>
      </>
    );

  const common = { label: field.label, mixed: field.mixed, disabled, note };
  const options = (list: readonly { value: string; label?: string }[]) =>
    list.map((option) => ({
      ...option,
      label: option.label ?? capital(option.value),
    }));

  switch (property.kind) {
    case 'color':
      return (
        <ColorField
          {...common}
          value={String(field.value ?? '')}
          documentColors={props.documentColors}
          onCommit={commit}
          onPreview={preview}
        />
      );
    case 'number':
    case 'length':
    case 'optionalLength':
    case 'lineWidth':
    case 'slider':
    case 'roundedCorners': {
      const unit =
        property.kind === 'roundedCorners' || property.kind === 'lineWidth'
          ? 'pt'
          : 'unit' in property
            ? (property.unit ?? '')
            : '';
      const min = 'min' in property ? property.min : undefined;
      const max = 'max' in property ? property.max : undefined;
      const step = 'step' in property ? property.step : 1;
      const radius = property.kind === 'roundedCorners';
      return (
        <NumberField
          {...common}
          label={radius ? 'Corner radius' : field.label}
          value={field.value === null || field.value === '' ? '' : Number(field.value)}
          unit={unit}
          step={step}
          {...(radius ? { min: 0 } : min === undefined ? {} : { min })}
          {...(max === undefined || radius ? {} : { max })}
          onCommit={commit}
          onPreview={preview}
        />
      );
    }
    case 'boolean':
      return <Check {...common} checked={field.value === true} onChange={commit} />;
    case 'nodeFont': {
      if (field.aspect === 'size') {
        const sizes = property.sizeOptions;
        return (
          <Choice
            {...common}
            value={typeof field.value === 'number' ? 'custom' : String(field.value)}
            options={options(sizes)}
            onChange={commit}
          />
        );
      }
      const choices =
        field.aspect === 'family'
          ? [
              { value: 'serif', label: 'Serif' },
              { value: 'sans', label: 'Sans serif' },
              { value: 'monospace', label: 'Typewriter' },
            ]
          : field.aspect === 'weight'
            ? options([{ value: 'normal' }, { value: 'bold' }])
            : options([{ value: 'normal' }, { value: 'italic' }]);
      return <Choice {...common} value={String(field.value)} options={choices} onChange={commit} />;
    }
    case 'nodeTextAlign':
      return (
        <Choice
          {...common}
          value={String(field.value)}
          options={[
            { value: 'unset', label: 'Automatic' },
            { value: 'left', label: 'Left' },
            { value: 'center', label: 'Center' },
            { value: 'right', label: 'Right' },
            { value: 'justify', label: 'Justified' },
          ]}
          onChange={commit}
        />
      );
    case 'text':
      return (
        <Choice
          {...common}
          value={String(field.value)}
          options={[{ value: String(field.value), label: String(field.value) }]}
          onChange={commit}
        />
      );
    default:
      return (
        <Choice
          {...common}
          value={String(field.value)}
          options={options('options' in property ? property.options : [])}
          onChange={commit}
        />
      );
  }
}
