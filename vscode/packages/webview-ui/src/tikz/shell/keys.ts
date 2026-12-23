import type { CanvasController } from '../canvas/controller';
import * as commands from '../commands';
import type { Tool } from '../editor';
import { PT_PER_CM } from '../model/geometry';
import type { Store } from '../store';

export const TOOL_KEYS: Record<string, Tool> = {
  v: 'select',
  h: 'pan',
  r: 'rectangle',
  o: 'ellipse',
  t: 'text',
  l: 'line',
  a: 'arrow',
  c: 'connect',
  p: 'path',
  b: 'freehand',
};

/** A field that takes typing: no shortcut may take a key from it. */
export function isTextField(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  if (tag === 'TEXTAREA' || tag === 'SELECT' || tag.startsWith('VSCODE-')) return true;
  return (
    tag === 'INPUT' &&
    !['checkbox', 'radio', 'button', 'range'].includes((target as HTMLInputElement).type)
  );
}

export function installKeys(store: Store, canvas: CanvasController): () => void {
  const onCanvas = (target: EventTarget | null) =>
    target === document.body || target === canvas.root;

  const down = (event: KeyboardEvent) => {
    const mod = event.ctrlKey || event.metaKey;
    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
    // A VS Code webview cancels the browser's own undo, redo and select all before the page sees them.
    const cancelledByHost = mod && (key === 'z' || key === 'y' || key === 'a');
    if ((event.defaultPrevented && !cancelledByHost) || isTextField(event.target)) return;
    const target = event.target as HTMLElement;
    if (target.closest?.('[role="menu"]')) return;
    const done = () => {
      event.preventDefault();
      event.stopPropagation();
    };

    if (key === ' ' && !mod) {
      if (!onCanvas(target)) return;
      canvas.spaceHeld = true;
      canvas.root.dataset.space = 'true';
      return done();
    }
    if (key === 'Escape') {
      canvas.escape();
      canvas.root.focus();
      return done();
    }
    if (mod) {
      if (key === 'z') {
        if (event.shiftKey) store.redo();
        else store.undo();
      } else if (key === 'y') store.redo();
      else if (key === 'a') commands.selectAll(store, canvas);
      else if (key === 'd') commands.duplicate(store);
      else if (key === 'g') {
        if (event.shiftKey) commands.ungroup(store);
        else commands.group(store);
      } else if (key === '0') canvas.fit();
      else if (key === '1') canvas.zoomTo(100);
      else if (key === '=' || key === '+') canvas.zoomBy(1.25);
      else if (key === '-') canvas.zoomBy(0.8);
      else if (key === ']')
        commands.reorder(store, event.shiftKey ? 'bringToFront' : 'bringForward');
      else if (key === '[') commands.reorder(store, event.shiftKey ? 'sendToBack' : 'sendBackward');
      else return; // Copy, cut and paste arrive as clipboard events; everything else is the host's.
      return done();
    }
    if (event.altKey) return;
    if (key.startsWith('Arrow')) {
      if (!onCanvas(target) || store.state.selection.length === 0) return;
      const step = (event.shiftKey ? 1 : 0.1) * PT_PER_CM;
      const dx = key === 'ArrowLeft' ? -step : key === 'ArrowRight' ? step : 0;
      const dy = key === 'ArrowDown' ? -step : key === 'ArrowUp' ? step : 0;
      canvas.nudge(dx, dy);
      return done();
    }
    if (key === 'Delete' || key === 'Backspace') {
      commands.remove(store, canvas);
      return done();
    }
    if (key === 'Enter') {
      if (!onCanvas(target)) return;
      if (!canvas.finishPath() && store.state.selection.length === 1)
        canvas.editText(store.state.selection[0]);
      return done();
    }
    if (key === '!' || (event.shiftKey && event.code === 'Digit1')) {
      canvas.fit();
      return done();
    }
    if (key === '@' || (event.shiftKey && event.code === 'Digit2')) {
      canvas.fit(store.state.selection.length > 0);
      return done();
    }
    const tool = TOOL_KEYS[key];
    if (tool && !event.shiftKey) {
      store.setTool(tool);
      return done();
    }
  };

  const up = (event: KeyboardEvent) => {
    if (event.key === ' ') {
      canvas.spaceHeld = false;
      delete canvas.root.dataset.space;
    }
  };
  const blur = () => {
    canvas.spaceHeld = false;
    delete canvas.root.dataset.space;
  };

  const clipboard = (event: ClipboardEvent) => {
    if (isTextField(event.target) || !event.clipboardData) return;
    if (event.type === 'paste') {
      const files = [...event.clipboardData.files];
      event.preventDefault();
      if (files.length > 0) {
        const at = canvas.pointerWorld;
        void store.insertImages(files, at ? (at as never) : undefined);
      } else {
        const text = event.clipboardData.getData('text/plain');
        if (text) void commands.pasteText(store, text);
      }
      return;
    }
    // Text selected in a panel or a log is copied as it is.
    if (document.getSelection()?.toString()) return;
    const text = event.type === 'cut' ? commands.cut(store, canvas) : commands.copy(store);
    if (!text) return;
    event.clipboardData.setData('text/plain', text);
    event.preventDefault();
  };

  window.addEventListener('keydown', down);
  window.addEventListener('keyup', up);
  window.addEventListener('blur', blur);
  document.addEventListener('copy', clipboard);
  document.addEventListener('cut', clipboard);
  document.addEventListener('paste', clipboard);
  return () => {
    window.removeEventListener('keydown', down);
    window.removeEventListener('keyup', up);
    window.removeEventListener('blur', blur);
    document.removeEventListener('copy', clipboard);
    document.removeEventListener('cut', clipboard);
    document.removeEventListener('paste', clipboard);
  };
}
