import type { CanvasController } from '../canvas/controller';
import type { Zoom } from '../canvas/Canvas';
import * as commands from '../commands';
import type { Store } from '../store';
import { isTextField } from '../../tikz/shell/keys';

/** cm for one press of an arrow key, and with Shift. */
const STEP = 0.1;
const BIG_STEP = 1;

export function installKeys(
  store: Store,
  canvas: CanvasController,
  zoom: { get(): number; set(zoom: Zoom): void },
): () => void {
  const onCanvas = (target: EventTarget | null) =>
    target === document.body || target === canvas.root;

  const down = (event: KeyboardEvent) => {
    const mod = event.ctrlKey || event.metaKey;
    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
    // The host saves the file: it has to have what is typed.
    if (mod && key === 's') return store.flush();
    // A VS Code webview cancels the browser's own undo, redo and select all before the page sees them.
    const cancelledByHost = mod && (key === 'z' || key === 'y' || key === 'a');
    if ((event.defaultPrevented && !cancelledByHost) || isTextField(event.target)) return;
    const target = event.target as HTMLElement;
    if (target.closest?.('[role="menu"], dialog')) return;
    const done = () => {
      event.preventDefault();
      event.stopPropagation();
    };
    if (mod) {
      if (key === 'z') {
        if (event.shiftKey) store.redo();
        else store.undo();
      } else if (key === 'y') store.redo();
      else if (key === 'a') commands.selectAll(store);
      else if (key === 'd') {
        if (store.state.selection.length > 0) commands.duplicateElements(store);
        else commands.duplicateSlides(store);
      } else if (key === 'm') commands.newSlide(store);
      else if (key === '0') zoom.set({ percent: undefined });
      else if (key === '=' || key === '+')
        zoom.set({ percent: Math.min(400, Math.round(zoom.get() * 1.25)) });
      else if (key === '-') zoom.set({ percent: Math.max(20, Math.round(zoom.get() * 0.8)) });
      else if (key === ']') commands.orderElements(store, event.shiftKey ? 'front' : 'forward');
      else if (key === '[') commands.orderElements(store, event.shiftKey ? 'back' : 'backward');
      else return; // Copy, cut and paste arrive as clipboard events; everything else is the host's.
      return done();
    }
    if (event.altKey) return;
    if (key === 'Escape') {
      if (!canvas.escape()) store.select([]);
      canvas.root.focus({ preventScroll: true });
      return done();
    }
    if (!onCanvas(target)) return;
    const { selection } = store.state;
    if (key.startsWith('Arrow')) {
      if (selection.length === 0) {
        const step = key === 'ArrowDown' || key === 'ArrowRight' ? 1 : -1;
        store.setSlide(store.state.slide + step);
        return done();
      }
      const step = event.shiftKey ? BIG_STEP : STEP;
      canvas.nudge(
        key === 'ArrowLeft' ? -step : key === 'ArrowRight' ? step : 0,
        key === 'ArrowUp' ? -step : key === 'ArrowDown' ? step : 0,
      );
      return done();
    }
    if (key === 'PageDown' || key === 'PageUp') {
      store.setSlide(store.state.slide + (key === 'PageDown' ? 1 : -1));
      return done();
    }
    if (key === 'Delete' || key === 'Backspace') {
      void commands.removeElements(store);
      return done();
    }
    if (key === 'Tab') {
      if (commands.selectNext(store, event.shiftKey ? -1 : 1)) done();
      return;
    }
    if ((key === 'Enter' || key === 'F2') && selection.length === 1) {
      commands.openEditor(store, canvas, selection[0]!);
      return done();
    }
  };

  const clipboard = (event: ClipboardEvent) => {
    if (event.defaultPrevented || isTextField(event.target) || !event.clipboardData) return;
    if ((event.target as HTMLElement).closest?.('dialog')) return;
    if (event.type === 'paste') {
      event.preventDefault();
      const files = [...event.clipboardData.files];
      if (files.length > 0) void commands.insertFiles(store, files);
      else commands.paste(store, event.clipboardData);
      return;
    }
    // Text selected in a panel or a log is copied as it is.
    if (document.getSelection()?.toString()) return;
    const inList = !!(event.target as HTMLElement).closest?.('.sl-list');
    if (commands.copy(store, event.clipboardData, inList)) {
      event.preventDefault();
      if (event.type === 'cut') {
        if (inList) commands.deleteSlides(store);
        else void commands.removeElements(store);
      }
    }
  };

  window.addEventListener('keydown', down);
  document.addEventListener('copy', clipboard);
  document.addEventListener('cut', clipboard);
  document.addEventListener('paste', clipboard);
  return () => {
    window.removeEventListener('keydown', down);
    document.removeEventListener('copy', clipboard);
    document.removeEventListener('cut', clipboard);
    document.removeEventListener('paste', clipboard);
  };
}
