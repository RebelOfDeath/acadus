import type { CanvasController } from '../canvas/controller';
import * as commands from '../commands';
import type { Box, Slide, SlideElement } from '../engine';
import { everything, formatAt } from '../text/doc';
import type { FormatName } from '../text/inline';
import { SIZES } from '../text/inline';
import { readDoc } from '../text/write';
import type { Store } from '../store';
import { Check, Choice, ColorField, NumberField } from '../../tikz/panels/controls';
import { ToolButton } from '../shell/icons';
import { round } from '../model/geometry';
import { MetadataFields } from './DeckTab';
import { TextInput } from './fields';
import { Section } from './Inspector';
import { deckColors, specOf, latexColor } from './colors';

const KIND: Record<SlideElement['kind'], string> = {
  text: 'Text',
  list: 'List',
  image: 'Picture',
  tikz: 'Diagram',
  math: 'Formula',
  table: 'Table',
  code: 'Code',
  block: 'Block',
  columns: 'Columns',
  column: 'Column',
  titlepage: 'Title page',
  toc: 'Table of contents',
  raw: 'LaTeX',
};

export const kindName = (element: SlideElement): string =>
  element.kind === 'column' && !element.columnWidth ? 'Group' : KIND[element.kind];

export function DesignTab(props: { store: Store; canvas: CanvasController }) {
  const { store, canvas } = props;
  const { selected } = store;
  const { slide } = store;
  if (!slide) return <p class="sl-empty">The deck has no slides yet.</p>;
  if (selected.length === 0) return <SlideFields store={store} slide={slide} />;
  return (
    <>
      <Arrange store={store} canvas={canvas} elements={selected} />
      {selected.length === 1 ? <Details store={store} element={selected[0]!} /> : null}
    </>
  );
}

const TRANSITIONS = [
  { value: '', label: 'None' },
  { value: 'transfade', label: 'Fade' },
  { value: 'transdissolve', label: 'Dissolve' },
  { value: 'transwipe', label: 'Wipe' },
  { value: 'transpush', label: 'Push' },
  { value: 'transcover', label: 'Cover' },
  { value: 'transuncover', label: 'Uncover' },
  { value: 'transboxin', label: 'Box in' },
  { value: 'transboxout', label: 'Box out' },
  { value: 'transblindshorizontal', label: 'Horizontal blinds' },
  { value: 'transblindsvertical', label: 'Vertical blinds' },
  { value: 'transsplithorizontalout', label: 'Split horizontally' },
  { value: 'transsplitverticalout', label: 'Split vertically' },
];

const ALIGN = [
  { value: 'c', label: 'Middle' },
  { value: 't', label: 'Top' },
  { value: 'b', label: 'Bottom' },
];

export function SlideFields(props: { store: Store; slide: Slide }) {
  const { store, slide } = props;
  const has = (option: string) => slide.options.includes(option);
  const align = ['t', 'b', 'c'].find(has) ?? 'c';
  // The words of a title page are those of the presentation.
  if (slide.elements.some((element) => element.kind === 'titlepage'))
    return (
      <>
        <MetadataFields store={store} title={`Slide ${slide.index + 1}`} />
        <Transition store={store} slide={slide} />
      </>
    );
  return (
    <>
      <Section title={`Slide ${slide.index + 1}`}>
        <TextInput
          key={`t${slide.index}`}
          store={store}
          label="Title"
          value={slide.title?.text ?? ''}
          onCommit={(value) => commands.setTitle(store, 'title', value)}
        />
        <TextInput
          key={`s${slide.index}`}
          store={store}
          label="Subtitle"
          value={slide.subtitle?.text ?? ''}
          onCommit={(value) => commands.setTitle(store, 'subtitle', value)}
        />
        <Choice
          label="Content"
          value={align}
          options={ALIGN}
          onChange={(value) => commands.setSlideAlign(store, value as 't' | 'c' | 'b')}
        />
        <Check
          label="Plain"
          checked={has('plain')}
          onChange={(on) => commands.setSlideOption(store, 'plain', on)}
          note="No header and footer"
        />
      </Section>
      <Transition store={store} slide={slide} />
      <Section title="Layout">
        <button
          type="button"
          class="tz-text-button"
          onClick={() => store.setDialog({ kind: 'layout' })}
        >
          Add a slide with a layout
        </button>
      </Section>
    </>
  );
}

function Transition(props: { store: Store; slide: Slide }) {
  return (
    <Section title="Transition">
      <Choice
        label="Effect"
        value={props.slide.transition ?? ''}
        options={TRANSITIONS}
        onChange={(value) => commands.setTransition(props.store, value || undefined)}
      />
    </Section>
  );
}

function Arrange(props: {
  store: Store;
  canvas: CanvasController;
  elements: readonly SlideElement[];
}) {
  const { store, canvas, elements } = props;
  const single = elements.length === 1 ? elements[0]! : undefined;
  const box = single && canvas.boxOf(single.id);
  const set = (patch: Partial<Box>) => {
    if (!single || !box) return;
    const next = { ...box, ...patch };
    if (patch.width !== undefined || patch.height !== undefined)
      void commands.resizeElement(store, single.id, next, box, patch.height !== undefined);
    else void commands.moveElements(store, new Map([[single.id, next]]));
  };
  const picture = single?.kind === 'image' || single?.kind === 'tikz';
  const several = elements.length > 1;
  return (
    <Section title={single ? kindName(single) : `${elements.length} elements`}>
      {box ? (
        <div class="tikz-pair">
          <NumberField
            label="X"
            unit="cm"
            step={0.1}
            value={round(box.x)}
            onCommit={(x) => set({ x })}
          />
          <NumberField
            label="Y"
            unit="cm"
            step={0.1}
            value={round(box.y)}
            onCommit={(y) => set({ y })}
          />
          <NumberField
            label="W"
            unit="cm"
            step={0.1}
            min={0.3}
            value={round(box.width)}
            onCommit={(width) =>
              set(picture ? { width, height: (box.height * width) / box.width } : { width })
            }
          />
          <NumberField
            label="H"
            unit="cm"
            step={0.1}
            min={0.3}
            disabled={!picture}
            value={round(box.height)}
            onCommit={(height) => set({ height, width: (box.width * height) / box.height })}
          />
        </div>
      ) : null}
      <div class="sl-buttons" role="group" aria-label="Align">
        <ToolButton
          icon="align-left"
          label={several ? 'Align left edges' : 'Align with the left edge of the slide'}
          onClick={() => commands.alignElements(store, canvas, 'left')}
        />
        <ToolButton
          icon="align-center"
          label={several ? 'Align centers' : 'Center on the slide'}
          onClick={() => commands.alignElements(store, canvas, 'center')}
        />
        <ToolButton
          icon="align-right"
          label={several ? 'Align right edges' : 'Align with the right edge of the slide'}
          onClick={() => commands.alignElements(store, canvas, 'right')}
        />
        <ToolButton
          icon="align-top"
          label={several ? 'Align top edges' : 'Align with the top of the slide'}
          onClick={() => commands.alignElements(store, canvas, 'top')}
        />
        <ToolButton
          icon="align-middle"
          label={several ? 'Align middles' : 'Middle of the slide'}
          onClick={() => commands.alignElements(store, canvas, 'middle')}
        />
        <ToolButton
          icon="align-bottom"
          label={several ? 'Align bottom edges' : 'Align with the bottom of the slide'}
          onClick={() => commands.alignElements(store, canvas, 'bottom')}
        />
      </div>
      <div class="sl-buttons" role="group" aria-label="Order">
        <ToolButton
          icon="front"
          label="Bring to front"
          onClick={() => commands.orderElements(store, 'front')}
        />
        <ToolButton
          icon="back"
          label="Send to back"
          onClick={() => commands.orderElements(store, 'back')}
        />
        <ToolButton
          icon="up"
          label="Bring forward"
          onClick={() => commands.orderElements(store, 'forward')}
        />
        <ToolButton
          icon="down"
          label="Send backward"
          onClick={() => commands.orderElements(store, 'backward')}
        />
        {elements.length > 2 ? (
          <>
            <ToolButton
              icon="distribute-horizontal"
              label="Distribute horizontally"
              onClick={() => commands.distributeElements(store, canvas, 'x')}
            />
            <ToolButton
              icon="distribute-vertical"
              label="Distribute vertically"
              onClick={() => commands.distributeElements(store, canvas, 'y')}
            />
          </>
        ) : null}
      </div>
      {single && !single.placement ? (
        <p class="sl-note">
          TeX arranges this element. Dragging it places everything on the slide freely.
        </p>
      ) : single?.placement ? (
        <button
          type="button"
          class="tz-text-button"
          onClick={() => commands.releaseElements(store)}
        >
          Let TeX arrange it
        </button>
      ) : null}
    </Section>
  );
}

const SIZE_OPTIONS = [
  { value: '', label: 'As the theme' },
  ...SIZES.map((size) => ({ value: size, label: size })),
];

const BLOCKS = [
  { value: 'block', label: 'Block' },
  { value: 'alertblock', label: 'Alert' },
  { value: 'exampleblock', label: 'Example' },
];

function Details(props: { store: Store; element: SlideElement }) {
  const { store, element } = props;
  const { source } = store;
  if (element.kind === 'text' || element.kind === 'list') {
    const doc = readDoc(source, element);
    const format = formatAt(doc, everything(doc));
    const colors = deckColors(store);
    const set = (name: FormatName, value: string | undefined) =>
      commands.formatElement(store, element.id, name, value);
    const lists = doc.lines.map((line) =>
      line.level === 0 ? 'none' : line.ordered ? 'numbers' : 'bullets',
    );
    return (
      <Section title="Text">
        <Choice
          label="Size"
          value={format.size ?? ''}
          options={SIZE_OPTIONS}
          onChange={(value) => set('size', value || undefined)}
        />
        <ColorField
          label="Color"
          value={specOf(format.color)}
          emptyLabel="As the theme"
          documentColors={colors}
          onCommit={(spec) => set('color', spec === 'none' ? undefined : latexColor(spec))}
        />
        <Choice
          label="List"
          value={lists[0] ?? 'none'}
          mixed={new Set(lists).size > 1}
          options={[
            { value: 'none', label: 'No list' },
            { value: 'bullets', label: 'Bullets' },
            { value: 'numbers', label: 'Numbers' },
          ]}
          onChange={(value) =>
            commands.listElement(store, element.id, value as 'none' | 'bullets' | 'numbers')
          }
        />
        <div class="sl-buttons" role="group" aria-label="Text style">
          <ToolButton
            icon="bold"
            label="Bold"
            pressed={!!format.bold}
            onClick={() => set('bold', format.bold ? undefined : 'textbf')}
          />
          <ToolButton
            icon="italic"
            label="Italic"
            pressed={!!format.italic}
            onClick={() => set('italic', format.italic ? undefined : 'emph')}
          />
        </div>
      </Section>
    );
  }
  if (element.image)
    return (
      <Section title="Picture">
        <TextInput
          store={store}
          label="File"
          value={element.image.name}
          code
          onCommit={(name) => commands.setImage(store, element.id, { name })}
        />
        <TextInput
          store={store}
          label="Options"
          value={element.image.options}
          code
          placeholder="width=5cm"
          onCommit={(options) => commands.setImage(store, element.id, { options })}
        />
        <div class="sl-pair">
          <button
            type="button"
            class="tz-text-button"
            onClick={() => void commands.replaceImage(store, element.id)}
          >
            Replace picture
          </button>
          <button
            type="button"
            class="tz-text-button"
            onClick={() => store.setDialog({ kind: 'icons', replace: element.id })}
          >
            Use an icon
          </button>
        </div>
      </Section>
    );
  if (element.block)
    return (
      <Section title="Style">
        <Choice
          label="Style"
          value={element.block.style}
          options={BLOCKS}
          onChange={(style) => commands.setBlockStyle(store, element.id, style)}
        />
        <TextInput
          store={store}
          label="Title"
          value={element.block.title}
          onCommit={(title) => commands.setBlockTitle(store, element.id, title)}
        />
      </Section>
    );
  if (element.kind === 'table')
    return (
      <Section title="Rows and columns">
        <div class="sl-rows">
          <button
            type="button"
            class="tz-text-button"
            onClick={() => commands.changeTable(store, element.id, 'add-row')}
          >
            Add row
          </button>
          <button
            type="button"
            class="tz-text-button"
            onClick={() => commands.changeTable(store, element.id, 'add-column')}
          >
            Add column
          </button>
          <button
            type="button"
            class="tz-text-button"
            onClick={() => commands.changeTable(store, element.id, 'remove-row')}
          >
            Remove row
          </button>
          <button
            type="button"
            class="tz-text-button"
            onClick={() => commands.changeTable(store, element.id, 'remove-column')}
          >
            Remove column
          </button>
        </div>
        <p class="sl-note">
          Rows and columns are added after the last cell you edited, or at the end.
        </p>
      </Section>
    );
  if (element.kind === 'tikz' || element.kind === 'math' || element.kind === 'code')
    return (
      <Section title="Edit">
        <div class="sl-pair">
          <button
            type="button"
            class="tz-text-button"
            onClick={() => commands.openEditor(store, undefined, element.id)}
          >
            {element.kind === 'tikz'
              ? 'Open in the diagram editor'
              : element.kind === 'math'
                ? 'Edit formula'
                : 'Edit code'}
          </button>
          {commands.iconOf(store, element) ? (
            <button
              type="button"
              class="tz-text-button"
              onClick={() => store.setDialog({ kind: 'icons', replace: element.id })}
            >
              Choose another icon
            </button>
          ) : null}
        </div>
      </Section>
    );
  if (element.kind === 'column' && element.columnWidth !== undefined)
    return (
      <Section title="Column">
        <TextInput
          store={store}
          label="Width"
          value={element.columnWidth}
          code
          onCommit={(width) => commands.setColumnWidth(store, element.id, width)}
        />
      </Section>
    );
  if (element.kind === 'raw')
    return (
      <Section title="LaTeX">
        <p class="sl-note">
          This editor shows this part but does not know what it means. Change it in the source
          below.
        </p>
      </Section>
    );
  return null;
}
