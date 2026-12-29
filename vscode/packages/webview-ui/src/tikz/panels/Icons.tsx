import type { Editor } from '../editor';
import type { FoundIcon } from '../protocol';
import { useEngine } from './engine';
import { IconSearch } from './IconSearch';

/** The picture sets its own x or y unit, so an icon has to say that it is drawn in cm. */
const OWN_UNITS = /^\\begin\s*\{tikzpicture\}\s*\[(?:[^\]]*,)?\s*[xy]\s*=/;

function pictureText({ state: { snapshot } }: Editor): string {
  const range = snapshot?.figures[snapshot.figureIndex]?.range;
  return range ? snapshot.source.slice(range.from, range.to) : '';
}

/** The Icons tab: a click inserts an icon as paths of the picture. */
export function Icons({ editor }: { editor: Editor }) {
  const engine = useEngine(editor);
  const insert = async (icon: FoundIcon) => {
    if (!engine) return;
    const name = icon.id.split(':')[1]!;
    const statements = engine.iconToTikz(icon.shape, {
      name,
      ownUnits: OWN_UNITS.test(pictureText(editor)),
      comment: `Icon ${icon.id} (${icon.set}, ${icon.license} license)`,
    });
    await editor.insert({ statements }, `Insert ${name} icon`);
  };
  return (
    <IconSearch
      icons={editor.icons}
      drawing={engine}
      editable={editor.state.open?.editable !== false}
      onChoose={(icon) => void insert(icon)}
    />
  );
}
