import { useEffect, useState } from 'preact/hooks';
import { BLOCKS, type Block, insertBlock, searchBlocks } from '../blocks';
import { blockPicture } from '../blocks/preview';
import { BLOCK_DRAG_TYPE, type Editor } from '../editor';
import type { EngineModule } from '../engine';
import { useEngine } from './engine';

/** Pictures of the blocks, drawn once for the life of the page. */
const drawn = new Map<string, string>();
let queue: Promise<unknown> = Promise.resolve();

export function blockPreview(engine: EngineModule, block: Block): Promise<string> {
  const known = drawn.get(block.id);
  if (known !== undefined) return Promise.resolve(known);
  const next = queue.then(async () => {
    const snapshot = await new engine.TikzSession().update({ source: blockPicture(block) });
    const url = `data:image/svg+xml,${encodeURIComponent(snapshot.svg)}`;
    drawn.set(block.id, url);
    // A macrotask between pictures keeps the page responsive while the palette fills.
    await new Promise((resolve) => setTimeout(resolve));
    return url;
  });
  queue = next.catch(() => undefined);
  return next;
}

function BlockButton(props: { editor: Editor; engine: EngineModule | undefined; block: Block }) {
  const { editor, engine, block } = props;
  const [url, setUrl] = useState(() => drawn.get(block.id));
  useEffect(() => {
    if (url !== undefined || !engine) return;
    let current = true;
    blockPreview(engine, block).then(
      (next) => current && setUrl(next),
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [engine, block, url]);
  const editable = editor.state.open?.editable !== false;
  return (
    <li>
      <button
        type="button"
        class="tikz-block"
        title={`Insert ${block.name.toLowerCase()}`}
        draggable={editable}
        disabled={!editable}
        onClick={() => void insertBlock(editor, block.id)}
        onDragStart={(event) => {
          event.dataTransfer?.setData(BLOCK_DRAG_TYPE, block.id);
          if (event.dataTransfer) event.dataTransfer.effectAllowed = 'copy';
        }}
      >
        <span class="tikz-block__picture">{url ? <img src={url} alt="" /> : null}</span>
        <span class="tikz-block__name">{block.name}</span>
      </button>
    </li>
  );
}

/** The blocks to build a figure from: click to insert in the middle of the view, or drag to a place. */
export function Palette({ editor }: { editor: Editor }) {
  const engine = useEngine(editor);
  const [query, setQuery] = useState('');
  const found = searchBlocks(query);
  const categories = [...new Set(BLOCKS.map((block) => block.category))];
  return (
    <div class="tikz-palette" role="region" aria-label="Blocks">
      <input
        type="search"
        class="tikz-input"
        aria-label="Search blocks"
        placeholder="Search blocks"
        value={query}
        onInput={(event) => setQuery(event.currentTarget.value)}
      />
      {found.length === 0 ? <p class="tikz-fact">No block matches.</p> : null}
      {categories.map((category) => {
        const members = found.filter((block) => block.category === category);
        return members.length === 0 ? null : (
          <details key={category} class="tikz-section" open>
            <summary>{category}</summary>
            <ul class="tikz-palette__grid">
              {members.map((block) => (
                <BlockButton key={block.id} editor={editor} engine={engine} block={block} />
              ))}
            </ul>
          </details>
        );
      })}
    </div>
  );
}
