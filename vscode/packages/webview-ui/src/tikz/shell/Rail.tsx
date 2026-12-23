import type { Tool } from '../editor';
import type { Store } from '../store';
import { type IconName, ToolButton } from './icons';

const GROUPS: [Tool, string, string][][] = [
  [
    ['select', 'Select', 'V'],
    ['pan', 'Pan', 'H'],
  ],
  [
    ['rectangle', 'Box', 'R'],
    ['ellipse', 'Ellipse', 'O'],
    ['text', 'Text', 'T'],
  ],
  [
    ['arrow', 'Arrow', 'A'],
    ['line', 'Line', 'L'],
    ['connect', 'Connect nodes', 'C'],
    ['path', 'Path', 'P'],
    ['freehand', 'Freehand', 'B'],
  ],
];

export function Rail(props: { store: Store }) {
  const { store } = props;
  const { tool, settings, open } = store.state;
  const locked = !open?.editable;
  return (
    <div class="tz-rail" role="toolbar" aria-label="Tools" aria-orientation="vertical">
      {GROUPS.map((group) => (
        <div class="tz-rail__group">
          {group.map(([id, label, key]) => (
            <ToolButton
              icon={id as IconName}
              label={label}
              shortcut={key}
              pressed={tool === id}
              disabled={locked && id !== 'select' && id !== 'pan'}
              onClick={() => store.setTool(id)}
            />
          ))}
        </div>
      ))}
      <div class="tz-rail__group">
        <ToolButton
          icon="image"
          label="Insert image"
          disabled={locked}
          onClick={() => void store.pickImages()}
        />
      </div>
      <div class="tz-rail__group tz-rail__end">
        <ToolButton
          icon="grid"
          label="Grid"
          pressed={settings.grid}
          onClick={() => store.setSettings({ grid: !settings.grid })}
        />
        <ToolButton
          icon="snap"
          label="Snap"
          pressed={settings.snap}
          onClick={() => store.setSettings({ snap: !settings.snap })}
        />
        <ToolButton icon="undo" label="Undo" disabled={locked} onClick={() => store.undo()} />
        <ToolButton icon="redo" label="Redo" disabled={locked} onClick={() => store.redo()} />
      </div>
    </div>
  );
}
