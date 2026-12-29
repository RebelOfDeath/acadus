import { useEffect, useRef, useState } from 'preact/hooks';
import * as commands from '../commands';
import { openDeckPdf } from '../pdf';
import type { Dialog as DialogState, Store } from '../store';
import { DialogBox } from '../shell/Dialog';

const STARTERS = [
  ['Fraction', '\\frac{a}{b}'],
  ['Root', '\\sqrt{x}'],
  ['Power', 'x^{2}'],
  ['Index', 'x_{i}'],
  ['Sum', '\\sum_{i=1}^{n} x_i'],
  ['Integral', '\\int_{a}^{b} f(x)\\,dx'],
  ['Limit', '\\lim_{x \\to 0}'],
  ['Matrix', '\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}'],
  ['Cases', '\\begin{cases} a & x > 0 \\\\ b & x \\le 0 \\end{cases}'],
  ['Vector', '\\vec{v}'],
  ['Mean', '\\bar{x}'],
  ['Greek', '\\alpha\\beta\\gamma'],
] as const;

/** Splits a formula from what makes it one, so that the field shows only the formula. */
export function splitFormula(source: string): { open: string; body: string; close: string } {
  const match =
    /^(\$\$|\$|\\\[|\\\(|\\begin\{[a-z]+\*?\}(?:\{\d+\})?)([\s\S]*?)(\$\$|\$|\\\]|\\\)|\\end\{[a-z]+\*?\})$/.exec(
      source.trim(),
    );
  if (!match || source.trim() === '$$') return { open: '$', body: '', close: '$' };
  return { open: match[1]!, body: match[2]!.trim(), close: match[3]! };
}

export const joinFormula = (parts: { open: string; close: string }, body: string): string =>
  /^\$\$?$|^\\\($/.test(parts.open)
    ? `${parts.open}${body.trim()}${parts.close}`
    : `${parts.open}\n  ${body.trim()}\n${parts.close}`;

const PREVIEW_MS = 500;

export function FormulaDialog(props: {
  store: Store;
  dialog: Extract<DialogState, { kind: 'formula' }>;
  onClose: () => void;
}) {
  const { store, dialog, onClose } = props;
  const [parts] = useState(() => {
    if (dialog.token) return splitFormula(dialog.token.source);
    const element = store.element(dialog.id);
    return element
      ? splitFormula(store.source.slice(element.innerRange.from, element.innerRange.to))
      : { open: '\\[', body: '', close: '\\]' };
  });
  const [body, setBody] = useState(parts.body);
  const [problem, setProblem] = useState('');
  const field = useRef<HTMLTextAreaElement>(null);
  const picture = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (body.trim() === '' || store.state.views.noTex) {
      picture.current?.replaceChildren();
      setProblem('');
      return;
    }
    let wanted = true;
    const show = async () => {
      const result = await preview(store, body).catch((error: Error) => error.message);
      if (!wanted) return;
      if (typeof result === 'string') setProblem(result);
      else {
        setProblem('');
        picture.current?.replaceChildren(result);
        const [r, g, b] = result.getContext('2d')?.getImageData(0, 0, 1, 1).data ?? [];
        if (picture.current?.parentElement)
          picture.current.parentElement.style.background = `rgb(${r}, ${g}, ${b})`;
      }
    };
    const timer = setTimeout(() => void show(), PREVIEW_MS);
    return () => {
      wanted = false;
      clearTimeout(timer);
    };
  }, [body]);

  const insert = (text: string) => {
    const area = field.current!;
    const { selectionStart: from, selectionEnd: to } = area;
    const next = body.slice(0, from) + text + body.slice(to);
    setBody(next);
    requestAnimationFrame(() => {
      area.focus();
      const empty = text.search(/\{[ab]?\}/);
      const at = from + (empty < 0 ? text.length : empty + 1);
      area.setSelectionRange(at, empty < 0 ? at : from + text.indexOf('}', empty));
    });
  };
  const save = () => {
    if (body.trim() === '') return onClose();
    const source = joinFormula(parts, body);
    onClose();
    if (dialog.token) dialog.token.save(source);
    else if (dialog.id) commands.replaceInner(store, dialog.id, source, 'Edit formula');
    else commands.insertSource(store, 'math', source, 'Insert formula');
  };
  return (
    <DialogBox
      title={parts.body === '' ? 'Insert a formula' : 'Edit the formula'}
      onClose={onClose}
      footer={
        <>
          <button type="button" class="tz-text-button" onClick={onClose}>
            Cancel
          </button>
          <button type="button" class="tz-text-button sl-primary" onClick={save}>
            {parts.body === '' ? 'Insert' : 'Save'}
          </button>
        </>
      }
    >
      <div class="sl-formulas" role="group" aria-label="Parts of a formula">
        {STARTERS.map(([label, source]) => (
          <button key={label} type="button" class="tz-text-button" onClick={() => insert(source)}>
            {label}
          </button>
        ))}
      </div>
      <textarea
        ref={field}
        data-first
        class="tikz-input sl-code"
        rows={4}
        aria-label="Formula in LaTeX"
        placeholder="E = mc^2"
        spellcheck={false}
        value={body}
        onInput={(event) => setBody(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) save();
        }}
      />
      <div class="sl-preview" aria-live="polite">
        <div ref={picture} />
        {problem ? <p class="sl-job--failed">{problem}</p> : null}
      </div>
    </DialogBox>
  );
}

/** Draws the formula with the preamble of the deck, on a slide that is in no document. */
async function preview(store: Store, body: string): Promise<HTMLCanvasElement | string> {
  const { text } = store.state;
  const display = /\\begin\{(align|gather|equation|multline)/.test(body) ? body : `\\[${body}\\]`;
  const source = `${text!.preamble}\\begin{document}\n\\begin{frame}[plain]\n${display}\n\\end{frame}\n\\end{document}\n`;
  const deck = store.engine.parseDeck(source);
  const result = await store.client.request('compile', {
    source: store.engine.markSource(source, deck),
    scope: 'layer',
    lane: 'formula',
  });
  if (!result.ok) return result.problems[0]?.message ?? 'TeX could not draw the formula.';
  const pdf = await openDeckPdf(result.pdfBase64);
  try {
    const measured = store.engine.parseMarks(result.marks, deck);
    const box = Object.values(measured.pages[0]?.boxes ?? {})[0];
    const pad = 0.3;
    // A short formula is shown larger than on the slide, but not huge.
    const width = box && Math.min(measured.widthCm, Math.max(8, box.width + 2 * pad));
    const canvas = await pdf.draw(
      0,
      1600,
      box
        ? {
            box: {
              x: Math.max(
                0,
                Math.min(measured.widthCm - width!, box.x + box.width / 2 - width! / 2),
              ),
              y: Math.max(0, box.y - pad),
              width: width!,
              height: Math.min(measured.heightCm, box.height + 2 * pad),
            },
          }
        : {},
    );
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', 'Preview of the formula');
    return canvas;
  } finally {
    pdf.destroy();
  }
}
