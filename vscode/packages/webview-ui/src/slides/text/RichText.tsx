import type { ComponentChildren } from 'preact';
import { useEffect, useLayoutEffect, useRef } from 'preact/hooks';
import {
  caret,
  clamped,
  contextOf,
  deleteBackward,
  deleteForward,
  type Edited,
  ends,
  everything,
  format,
  formatAt,
  indent,
  insertAtoms,
  insertText,
  isCollapsed,
  lengthOf,
  remove,
  type Selection,
  selectedText,
  selectedAtoms,
  setList,
  split,
  type TextDoc,
  type TextLine,
} from './doc';
import { caretOf, type LookContext, readSelection, renderDoc, showSelection } from './dom';
import {
  type Atom,
  charAtom,
  emit,
  type Format,
  type FormatName,
  isVisible,
  makeMark,
  parseInline,
  tokenAtom,
} from './inline';

/** What the toolbar can do with the text that is being edited. */
export interface TextField {
  readonly doc: TextDoc;
  readonly selection: Selection;
  format: () => Format;
  setFormat: (name: FormatName, value: string | undefined) => void;
  setList: (kind: 'none' | 'bullets' | 'numbers') => void;
  indent: (step: 1 | -1) => void;
  /** Puts LaTeX at the caret, in place of the selection. */
  insertLatex: (source: string) => void;
  replaceToken: (line: number, at: number, source: string) => void;
  focus: () => void;
  finish: (keep: boolean) => void;
}

export interface RichTextProps {
  doc: TextDoc;
  look: LookContext;
  label: string;
  /** Where the first click was, so that the caret starts there. */
  at?: { x: number; y: number } | undefined;
  /** One line only, as in a title: Enter finishes. */
  single?: boolean;
  /** Lists are possible here. */
  lists?: boolean;
  class?: string;
  onChange?: (field: TextField) => void;
  onReady?: (field: TextField | undefined) => void;
  /** Runs once, with the text as it is then. `keep` is false after Escape on an unchanged or dropped text. */
  onFinish: (doc: TextDoc, keep: boolean) => void;
  /** Tab outside a list, after the text is written. */
  onTab?: ((back: boolean) => void) | undefined;
  onToken?: (field: TextField, line: number, at: number, atom: Atom, element: HTMLElement) => void;
  children?: ComponentChildren;
}

interface Step {
  doc: TextDoc;
  selection: Selection;
  /** Typing in a row is one step. */
  kind: string;
}

/** Lines that did not change are shared between steps, so this costs little. */
const MAX_STEPS = 5000;

const MAC = /Mac/.test(globalThis.navigator?.platform ?? '');

/** The clipboard type of the page keeps formatting and tokens between fields. */
const CLIP = 'application/x-acadus-latex';

/**
 * A text field whose content is a `TextDoc`. The browser never changes the text itself, apart from composition by an
 * input method: each input event is turned into a change of the document, which is then drawn.
 */
export function RichText(props: RichTextProps) {
  const root = useRef<HTMLDivElement>(null);
  const latest = useRef(props);
  latest.current = props;
  const api = useRef<TextField | undefined>(undefined);

  useLayoutEffect(() => {
    const element = root.current!;
    let doc = props.doc;
    let selection: Selection = everything(doc);
    let drawn: readonly TextLine[] = [];
    let pending: { marks: Atom['marks']; inherited: Format } | undefined;
    let composing: { line: number; at: number; doc: TextDoc } | undefined;
    let done = false;
    let typedSpace = false;
    const past: Step[] = [];
    let future: Step[] = [];

    const draw = () => {
      renderDoc(element, doc, latest.current.look, drawn);
      drawn = doc.lines;
      showSelection(element, selection);
    };
    const changed = () => latest.current.onChange?.(field);
    const set = (next: Edited, kind: string) => {
      if (next.doc !== doc) {
        const last = past.at(-1);
        if (!(kind === 'type' && last?.kind === 'type')) past.push({ doc, selection, kind });
        else last.kind = 'type';
        if (past.length > MAX_STEPS) past.shift();
        future = [];
      }
      doc = next.doc;
      selection = clamped(doc, next.selection);
      draw();
      changed();
    };
    const travel = (from: Step[], to: Step[]) => {
      const step = from.pop();
      if (!step) return;
      to.push({ doc, selection, kind: 'undo' });
      ({ doc } = step);
      selection = clamped(doc, step.selection);
      draw();
      changed();
    };
    const undo = () => travel(past, future);
    const redo = () => travel(future, past);

    const type = (text: string) => {
      const context = pending;
      pending = undefined;
      const single = latest.current.single;
      // A word and the space before it are one step, so that undo never leaves the space behind.
      const last = past.at(-1);
      if (last?.kind === 'type' && /^\s/.test(text) && !typedSpace) last.kind = 'word';
      typedSpace = /\s$/.test(text);
      set(
        insertText(doc, selection, single ? text.replace(/\s*\n\s*/g, ' ') : text, context),
        'type',
      );
    };

    const field: TextField = {
      get doc() {
        return doc;
      },
      get selection() {
        return selection;
      },
      format: () =>
        pending
          ? (Object.assign({}, pending.inherited, ...pending.marks.map((m) => m.format)) as Format)
          : formatAt(doc, selection),
      setFormat(name, value) {
        if (isCollapsed(selection)) {
          const context = pending ?? contextOf(doc, selection);
          const marks = context.marks.filter((mark) => mark.format[name] === undefined);
          pending = {
            marks: value === undefined ? marks : [...marks, makeMark(name, value)],
            inherited: { ...context.inherited },
          };
          changed();
        } else set(format(doc, selection, name, value), 'format');
        element.focus();
        showSelection(element, selection);
      },
      setList(kind) {
        set(setList(doc, selection, kind), 'list');
        element.focus();
      },
      indent: (step) => set(indent(doc, selection, step), 'list'),
      insertLatex(source) {
        set(
          insertAtoms(doc, selection, parseInline(source).map(adopt(contextOf(doc, selection)))),
          'insert',
        );
        element.focus();
        showSelection(element, selection);
      },
      replaceToken(line, at, source) {
        const range = { anchor: { line, at }, focus: { line, at: at + 1 } };
        const old = doc.lines[line]?.atoms.filter(isVisible)[at];
        const cleared = remove(doc, range);
        set(
          source.trim() === ''
            ? cleared
            : insertAtoms(cleared.doc, cleared.selection, [tokenAtom(source, old)]),
          'insert',
        );
      },
      focus: () => {
        element.focus();
        showSelection(element, selection);
      },
      finish(keep) {
        if (done) return;
        done = true;
        latest.current.onFinish(doc, keep);
      },
    };
    api.current = field;

    const rangeOf = (event: InputEvent): Selection => {
      const range = event.getTargetRanges()[0];
      if (!range) return selection;
      const anchor = caretOf(element, range.startContainer, range.startOffset);
      const focus = caretOf(element, range.endContainer, range.endOffset);
      return anchor && focus ? { anchor, focus } : selection;
    };

    const beforeInput = (event: InputEvent) => {
      if (event.inputType === 'insertCompositionText') return;
      // The browser tells of a moved caret later, and a fast typist is ahead of that.
      select();
      event.preventDefault();
      const { single, lists } = latest.current;
      switch (event.inputType) {
        case 'insertText':
          return type(event.data ?? '');
        case 'insertReplacementText': {
          const text = event.dataTransfer?.getData('text/plain') ?? event.data ?? '';
          return set(insertText(doc, rangeOf(event), text), 'replace');
        }
        case 'insertParagraph': {
          if (single) return field.finish(true);
          const { line } = selection.focus;
          const current = doc.lines[line]!;
          // Enter on an empty item leads out of the list, one level at a time.
          if (lists && isCollapsed(selection) && current.level > 1 && lengthOf(current) === 0)
            return set(indent(doc, selection, -1), 'list');
          return set(split(doc, selection), 'split');
        }
        case 'insertLineBreak':
          if (single) return field.finish(true);
          return set(
            insertAtoms(doc, selection, [charAtom('\n', contextOf(doc, selection))]),
            'split',
          );
        case 'deleteContentBackward':
          return set(deleteBackward(doc, selection), 'delete');
        case 'deleteContentForward':
          return set(deleteForward(doc, selection), 'delete');
        case 'formatBold':
          return toggle('bold', 'textbf');
        case 'formatItalic':
          return toggle('italic', 'emph');
        case 'formatUnderline':
          return toggle('underline', 'underline');
        case 'historyUndo':
          return undo();
        case 'historyRedo':
          return redo();
        default:
          if (event.inputType.startsWith('delete')) {
            const range = rangeOf(event);
            set(
              isCollapsed(range)
                ? event.inputType.endsWith('Forward')
                  ? deleteForward(doc, range)
                  : deleteBackward(doc, range)
                : remove(doc, range),
              'delete',
            );
          }
      }
    };

    const toggle = (name: FormatName, value: string) =>
      field.setFormat(name, field.format()[name] === undefined ? value : undefined);

    const keydown = (event: KeyboardEvent) => {
      if (event.isComposing) return;
      select();
      const mod = MAC ? event.metaKey : event.ctrlKey;
      const key = event.key.toLowerCase();
      const handled = () => {
        event.preventDefault();
        event.stopPropagation();
      };
      if (event.key === 'Escape') {
        handled();
        field.finish(true);
      } else if (event.key === 'Tab') {
        handled();
        if (latest.current.lists && doc.lines[selection.focus.line]!.level > 0)
          field.indent(event.shiftKey ? -1 : 1);
        else {
          field.finish(true);
          latest.current.onTab?.(event.shiftKey);
        }
      } else if (event.key === 'Enter' && mod) {
        handled();
        field.finish(true);
      } else if (mod && key === 'z') {
        handled();
        if (event.shiftKey) redo();
        else undo();
      } else if (mod && key === 'y') {
        handled();
        redo();
      } else if (mod && key === 'a') {
        handled();
        selection = everything(doc);
        showSelection(element, selection);
        changed();
      } else if (mod && (key === 'b' || key === 'i' || key === 'u')) {
        handled();
        if (key === 'b') toggle('bold', 'textbf');
        else if (key === 'i') toggle('italic', 'emph');
        else toggle('underline', 'underline');
      } else if (!mod) event.stopPropagation(); // Save and other commands are the host's.
    };

    const select = () => {
      if (composing || document.activeElement !== element) return;
      const next = readSelection(element);
      if (!next) return;
      const same =
        next.anchor.line === selection.anchor.line &&
        next.anchor.at === selection.anchor.at &&
        next.focus.line === selection.focus.line &&
        next.focus.at === selection.focus.at;
      if (same) return;
      selection = next;
      pending = undefined;
      if (past.at(-1)?.kind === 'type') past.at(-1)!.kind = 'moved';
      changed();
    };

    const copy = (event: ClipboardEvent) => {
      if (!event.clipboardData || isCollapsed(selection)) return;
      event.preventDefault();
      event.stopPropagation();
      event.clipboardData.setData('text/plain', selectedText(doc, selection));
      event.clipboardData.setData(
        CLIP,
        JSON.stringify(selectedAtoms(doc, selection).map((atoms) => emit(atoms))),
      );
      if (event.type === 'cut') set(remove(doc, selection), 'delete');
    };

    const paste = (event: ClipboardEvent) => {
      if (!event.clipboardData) return;
      event.preventDefault();
      event.stopPropagation();
      const own = event.clipboardData.getData(CLIP);
      const lines = own ? readClip(own) : undefined;
      if (!lines) return type(event.clipboardData.getData('text/plain'));
      let state: Edited = { doc, selection };
      const context = contextOf(doc, selection);
      lines.forEach((line, i) => {
        if (i > 0 && !latest.current.single) state = split(state.doc, state.selection);
        state = insertAtoms(state.doc, state.selection, parseInline(line).map(adopt(context)));
      });
      set(state, 'paste');
    };

    const compositionStart = () => {
      if (!isCollapsed(selection)) set(remove(doc, selection), 'delete');
      composing = { ...ends(selection)[0], doc };
    };
    const compositionEnd = (event: CompositionEvent) => {
      const start = composing;
      composing = undefined;
      if (!start) return;
      // Draw the line again from the document, which does not have what the input method put into the page.
      drawn = drawn.map((line, i) => (i === start.line ? { ...line } : line));
      selection = caret(start.line, start.at);
      if (event.data) type(event.data);
      else draw();
    };

    const click = (event: MouseEvent) => {
      const token = (event.target as HTMLElement).closest<HTMLElement>('.sl-token');
      if (!token) return;
      const at = caretOf(
        element,
        token.parentNode!,
        [...token.parentNode!.childNodes].indexOf(token),
      );
      const atom = at && doc.lines[at.line]?.atoms.filter(isVisible)[at.at];
      if (!at || !atom) return;
      selection = { anchor: at, focus: { line: at.line, at: at.at + 1 } };
      showSelection(element, selection);
      changed();
      if (event.type === 'dblclick') latest.current.onToken?.(field, at.line, at.at, atom, token);
    };

    const events: [string, (event: never) => void][] = [
      ['beforeinput', beforeInput],
      ['keydown', keydown],
      ['copy', copy],
      ['cut', copy],
      ['paste', paste],
      ['compositionstart', compositionStart],
      ['compositionend', compositionEnd],
      ['click', click],
      ['dblclick', click],
    ];
    for (const [name, listener] of events)
      element.addEventListener(name, listener as EventListener);
    document.addEventListener('selectionchange', select);

    draw();
    element.focus({ preventScroll: true });
    const start = latest.current.at;
    const hit = start && document.caretRangeFromPoint?.(start.x, start.y);
    const placed = hit && caretOf(element, hit.startContainer, hit.startOffset);
    selection = placed ? { anchor: placed, focus: placed } : everything(doc);
    showSelection(element, selection);
    latest.current.onReady?.(field);
    changed();
    return () => {
      document.removeEventListener('selectionchange', select);
      latest.current.onReady?.(undefined);
    };
  }, []);

  // A value that changed while the text is open shows its new number.
  useEffect(() => {
    const element = root.current;
    const field = api.current;
    if (element && field) {
      renderDoc(element, field.doc, props.look, []);
      if (document.activeElement === element) showSelection(element, field.selection);
    }
  }, [props.look]);

  return (
    <div
      ref={root}
      class={props.class}
      contentEditable
      role="textbox"
      aria-multiline={!props.single}
      aria-label={props.label}
      spellcheck
    />
  );
}

const adopt =
  (context: Pick<Atom, 'marks' | 'inherited'>) =>
  (atom: Atom): Atom => ({
    ...atom,
    marks: [...context.marks, ...atom.marks],
    inherited: context.inherited,
  });

function readClip(text: string): string[] | undefined {
  try {
    const value: unknown = JSON.parse(text);
    return Array.isArray(value) && value.every((line) => typeof line === 'string')
      ? value
      : undefined;
  } catch {
    return undefined;
  }
}
