import type { CanvasController } from '../canvas/controller';
import * as commands from '../commands';
import { PX_PER_PT } from '../model/geometry';
import type { Store } from '../store';
import { ToolButton } from './icons';

export type ViewMode = 'canvas' | 'split' | 'tex';

const ALIGN: [commands.AlignMode, string][] = [
  ['left', 'Align left'],
  ['center', 'Align horizontal centers'],
  ['right', 'Align right'],
  ['top', 'Align top'],
  ['middle', 'Align vertical centers'],
  ['bottom', 'Align bottom'],
];

export function Header(props: {
  store: Store;
  canvas: CanvasController | undefined;
  scale: number;
  view: ViewMode;
  onView(view: ViewMode): void;
  panel: boolean;
  onPanel(open: boolean): void;
  paper: string;
  onPaper(label: string): void;
}) {
  const { store, canvas } = props;
  const { open, snapshot, selection } = store.state;
  const figures = snapshot?.figures ?? [];
  const widths = open?.paperWidths ?? [];
  return (
    <header class="tz-header">
      <div class="tz-header__file">
        <span class="tz-header__name" title={open?.title}>
          {open?.title ?? 'Diagram'}
        </span>
        {figures.length > 1 ? (
          <select
            aria-label="Picture"
            value={snapshot!.figureIndex}
            onChange={(e) => store.setFigure(Number(e.currentTarget.value))}
          >
            {figures.map((figure) => (
              <option value={figure.index}>
                Picture {figure.index + 1}, line {figure.startLine}
              </option>
            ))}
          </select>
        ) : null}
      </div>
      <div class="tz-header__middle">
        {selection.length > 1 && open?.editable ? (
          <div class="tz-header__group" role="group" aria-label="Align and distribute">
            {ALIGN.map(([mode, label]) => (
              <ToolButton
                icon={`align-${mode}`}
                label={label}
                onClick={() => commands.align(store, mode)}
              />
            ))}
            <ToolButton
              icon="distribute-horizontal"
              label="Distribute horizontally"
              disabled={selection.length < 3}
              onClick={() => commands.distribute(store, 'horizontal')}
            />
            <ToolButton
              icon="distribute-vertical"
              label="Distribute vertically"
              disabled={selection.length < 3}
              onClick={() => commands.distribute(store, 'vertical')}
            />
          </div>
        ) : null}
      </div>
      <div class="tz-header__end">
        {widths.length > 0 ? (
          <select
            aria-label="Paper width guide"
            value={props.paper}
            onChange={(e) => props.onPaper(e.currentTarget.value)}
          >
            <option value="">No width guide</option>
            {widths.map((width) => (
              <option value={width.label}>{width.label}</option>
            ))}
          </select>
        ) : null}
        <div class="tz-header__group" role="group" aria-label="Zoom">
          <ToolButton icon="minus" label="Zoom out" onClick={() => canvas?.zoomBy(0.8)} />
          <button
            type="button"
            class="tz-zoom"
            title="Zoom to 100 percent"
            onClick={() => canvas?.zoomTo(100)}
          >
            {Math.round((props.scale / PX_PER_PT) * 100)}%
          </button>
          <ToolButton icon="plus" label="Zoom in" onClick={() => canvas?.zoomBy(1.25)} />
          <ToolButton
            icon="fit"
            label="Fit picture"
            shortcut="Shift 1"
            onClick={() => canvas?.fit()}
          />
        </div>
        <div class="tz-segments" role="group" aria-label="View">
          {(
            [
              ['canvas', 'Canvas'],
              ['split', 'Both'],
              ['tex', 'TeX'],
            ] as [ViewMode, string][]
          ).map(([mode, label]) => (
            <button
              type="button"
              aria-pressed={props.view === mode}
              onClick={() => props.onView(mode)}
            >
              {label}
            </button>
          ))}
        </div>
        <ToolButton
          icon="panel"
          label="Side panel"
          pressed={props.panel}
          onClick={() => props.onPanel(!props.panel)}
        />
      </div>
    </header>
  );
}
