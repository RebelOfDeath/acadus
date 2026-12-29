import * as drawing from '@acadus/tikz-engine/icons';
import { useMemo } from 'preact/hooks';
import type { IconSource } from '../../tikz/editor';
import { IconSearch } from '../../tikz/panels/IconSearch';
import * as commands from '../commands';
import { DialogBox } from '../shell/Dialog';
import type { Store } from '../store';

/** The icon library of the diagram editor, for a slide. */
export function IconsDialog(props: { store: Store; replace?: string; onClose: () => void }) {
  const { store, replace, onClose } = props;
  const icons = useMemo<IconSource>(
    () => ({
      status: () => store.client.request('iconStatus', {}),
      search: (query) => store.client.request('searchIcons', { query }),
      setOnline: (online) => store.client.request('setOnlineIcons', { online }),
      changePack: (id, installed) => store.client.request('changeIconPack', { id, installed }),
    }),
    [store],
  );
  return (
    <DialogBox
      title={replace === undefined ? 'Icons' : 'Replace with an icon'}
      wide
      onClose={onClose}
    >
      <IconSearch
        icons={icons}
        drawing={drawing}
        editable={store.editable}
        focus
        verb={replace === undefined ? 'Insert' : 'Use'}
        onChoose={(icon) => {
          onClose();
          void (replace === undefined
            ? commands.insertIcon(store, icon)
            : commands.replaceWithIcon(store, replace, icon));
        }}
      />
    </DialogBox>
  );
}
