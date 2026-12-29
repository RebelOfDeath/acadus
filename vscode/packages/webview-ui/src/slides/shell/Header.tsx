import type { CanvasController } from '../canvas/controller';
import * as commands from '../commands';
import type { Zoom } from '../canvas/Canvas';
import type { Store } from '../store';
import { ColorField } from '../../tikz/panels/controls';
import { deckColors, latexColor, specOf } from '../panels/colors';
import { ToolButton } from './icons';
import { type MenuEntry, MenuButton, MOD } from './Menu';

const ZOOMS = [50, 75, 100, 150, 200, 300];

export function Header(props: {
  store: Store;
  canvas: CanvasController;
  width: number;
  zoom: Zoom;
  percent: number;
  onZoom: (zoom: Zoom) => void;
  panel: boolean;
  onPanel: (open: boolean) => void;
}) {
  const { store, canvas, width } = props;
  const { open } = store.state;
  const editable = store.editable;
  const none = !store.slide;
  const wide = width >= 1120;
  const shapes = (): MenuEntry[] =>
    commands.SHAPES.map((shape) => ({
      label: shape.label,
      icon: shape.icon,
      run: () => commands.drawShape(store, canvas, shape),
    }));
  const first: MenuEntry[] = [
    {
      label: 'Components',
      icon: 'components',
      run: () => store.setDialog({ kind: 'components' }),
    },
    { label: 'Text', icon: 'text', run: () => commands.insertText(store) },
    { label: 'List', icon: 'list', run: () => commands.insertList(store) },
    { label: 'Picture', icon: 'image', run: () => void commands.pickImages(store) },
    { label: 'Icon', icon: 'icons', run: () => store.setDialog({ kind: 'icons' }) },
    { label: 'Diagram', icon: 'diagram', run: () => void commands.insertDiagram(store) },
    { label: 'Formula', icon: 'formula', run: () => store.setDialog({ kind: 'formula' }) },
    { label: 'Table', icon: 'table', run: () => store.setDialog({ kind: 'table' }) },
  ];
  const more: MenuEntry[] = [
    { label: 'Block', icon: 'block', run: () => commands.insertBlock(store) },
    { label: 'Code', icon: 'code', run: () => store.setDialog({ kind: 'code' }) },
    { label: 'Two columns', icon: 'columns', run: () => commands.insertColumns(store) },
    { label: 'Value', icon: 'value', run: () => commands.insertValue(store) },
  ];
  const field = canvas.field;

  return (
    <header class="tz-header sl-header">
      {width >= 760 ? (
        <span class="tz-header__name sl-header__name" title={open?.title}>
          {open?.title}
        </span>
      ) : null}
      <div class="tz-header__group" role="group" aria-label="History">
        <ToolButton
          icon="undo"
          label="Undo"
          shortcut={`${MOD} Z`}
          disabled={!editable}
          onClick={() => store.undo()}
        />
        <ToolButton
          icon="redo"
          label="Redo"
          shortcut={`${MOD} Shift Z`}
          disabled={!editable}
          onClick={() => store.redo()}
        />
      </div>
      <div class="tz-header__group" role="group" aria-label="Insert">
        {field && width < 1500 ? (
          <MenuButton
            icon="plus"
            label="Insert"
            entries={() => [...first, ...more, null, ...shapes()]}
          />
        ) : wide ? (
          <>
            {first.map((entry) => (
              <ToolButton
                key={entry.label}
                icon={entry.icon!}
                label={entry.label === 'Picture' ? 'Picture from a file' : entry.label}
                {...(width >= 1360 ? { text: entry.label } : {})}
                disabled={!editable || none}
                onClick={entry.run}
              />
            ))}
            <MenuButton
              icon="shapes"
              label="Shapes"
              {...(width >= 1360 ? { text: 'Shapes' } : {})}
              disabled={!editable || none}
              entries={shapes}
            />
            <MenuButton
              icon="more"
              label="More to insert"
              disabled={!editable || none}
              entries={() => more}
            />
          </>
        ) : (
          <MenuButton
            icon="plus"
            label="Insert"
            text="Insert"
            disabled={!editable || none}
            entries={() => [...first, ...more, null, ...shapes()]}
          />
        )}
      </div>
      <div class="tz-header__middle sl-header__middle">
        {field ? <TextTools store={store} canvas={canvas} /> : null}
      </div>
      <div class="tz-header__group" role="group" aria-label="Zoom">
        <MenuButton
          icon="fit"
          label={`Zoom, ${props.percent} percent`}
          {...(width >= 900 ? { text: `${props.percent}%` } : {})}
          entries={() => [
            {
              label: 'Fit the slide',
              shortcut: `${MOD} 0`,
              checked: props.zoom.percent === undefined,
              run: () => props.onZoom({ percent: undefined }),
            },
            null,
            ...ZOOMS.map((percent) => ({
              label: `${percent}%`,
              checked: props.zoom.percent === percent,
              run: () => props.onZoom({ percent }),
            })),
            null,
            {
              label: 'Snap to other elements',
              checked: store.state.settings.snap,
              run: () => store.setSettings({ snap: !store.state.settings.snap }),
            },
            {
              label: 'Show a grid',
              checked: store.state.settings.grid,
              run: () => store.setSettings({ grid: !store.state.settings.grid }),
            },
          ]}
        />
      </div>
      <div class="tz-header__group">
        <ToolButton
          icon="theme"
          label="Choose a template"
          {...(wide && !field ? { text: 'Template' } : {})}
          disabled={!editable}
          onClick={() => store.setDialog({ kind: 'templates' })}
        />
        <ToolButton
          icon="export"
          label="Export to PowerPoint or PDF"
          {...(wide && !field ? { text: 'Export' } : {})}
          disabled={none}
          onClick={() => store.setDialog({ kind: 'export' })}
        />
        <ToolButton
          icon="play"
          label="Present"
          {...(width >= 620 && !field ? { text: 'Present' } : {})}
          disabled={none}
          onClick={() => store.setDialog({ kind: 'present' })}
        />
        <ToolButton
          icon="panel"
          label="Properties"
          pressed={props.panel}
          onClick={() => props.onPanel(!props.panel)}
        />
      </div>
    </header>
  );
}

function TextTools(props: { store: Store; canvas: CanvasController }) {
  const { store, canvas } = props;
  const field = canvas.field!;
  const format = field.format();
  const line = field.doc.lines[field.selection.focus.line];
  const list = !line || line.level === 0 ? 'none' : line.ordered ? 'numbers' : 'bullets';
  const toggle = (name: 'bold' | 'italic', value: string) =>
    field.setFormat(name, format[name] === undefined ? value : undefined);
  return (
    <div class="tz-header__group sl-text-tools" role="toolbar" aria-label="Text" data-keeps-text>
      <ToolButton
        icon="bold"
        label="Bold"
        shortcut={`${MOD} B`}
        pressed={!!format.bold}
        onClick={() => toggle('bold', 'textbf')}
      />
      <ToolButton
        icon="italic"
        label="Italic"
        shortcut={`${MOD} I`}
        pressed={!!format.italic}
        onClick={() => toggle('italic', 'emph')}
      />
      <div class="sl-text-color">
        <ColorField
          label="Text color"
          value={specOf(format.color)}
          emptyLabel="Color"
          documentColors={deckColors(store)}
          onCommit={(spec) =>
            field.setFormat('color', spec === 'none' ? undefined : latexColor(spec))
          }
        />
      </div>
      <ToolButton
        icon="link"
        label="Link"
        pressed={!!format.link}
        onClick={() =>
          store.setDialog({
            kind: 'link',
            url: format.link ?? '',
            save: (url) => field.setFormat('link', url || undefined),
          })
        }
      />
      {canvas.fieldLists ? (
        <>
          <ToolButton
            icon="list"
            label="Bullets"
            pressed={list === 'bullets'}
            onClick={() => field.setList(list === 'bullets' ? 'none' : 'bullets')}
          />
          <ToolButton
            icon="numbers"
            label="Numbers"
            pressed={list === 'numbers'}
            onClick={() => field.setList(list === 'numbers' ? 'none' : 'numbers')}
          />
          <ToolButton
            icon="outdent"
            label="Less indent"
            shortcut="Shift Tab"
            disabled={list === 'none'}
            onClick={() => field.indent(-1)}
          />
          <ToolButton
            icon="indent"
            label="More indent"
            shortcut="Tab"
            disabled={list === 'none'}
            onClick={() => field.indent(1)}
          />
        </>
      ) : null}
      <ToolButton
        icon="value"
        label="Insert a value"
        onClick={() =>
          store.setDialog({
            kind: 'value',
            choose: (id) => field.insertLatex(`\\acadusvalue{${id}}`),
          })
        }
      />
      <ToolButton
        icon="formula"
        label="Insert a formula"
        onClick={() =>
          store.setDialog({
            kind: 'formula',
            token: { source: '$$', save: (source) => field.insertLatex(source) },
          })
        }
      />
    </div>
  );
}
