import type { IconSource } from '../../src/tikz/editor';
import type { FoundIcon, IconStatus } from '../../src/tikz/protocol';

const line = (d: string) =>
  `<path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" d="${d}"/>`;

const icon = (id: string, body: string): FoundIcon => ({
  id,
  set: 'Lucide',
  license: 'ISC',
  offline: false,
  shape: { body, width: 24, height: 24 },
});

export const ICONS: FoundIcon[] = [
  icon('lucide:server', line('M4 4h16v6H4zM4 14h16v6H4zM7 7h1M7 17h1')),
  icon('lucide:mail', line('M3 5h18v14H3zM3 7l9 6l9-6')),
  // Not drawable as TikZ, so the page leaves it out.
  icon('logos:gradient', '<path fill="url(#a)" d="M0 0h24v24H0z"/>'),
];

/** Icon search of a host, without a network. Off until it is turned on. */
export function fakeIcons(found = ICONS): IconSource & { searches: string[] } {
  let online = false;
  const installed = new Set<string>();
  const searches: string[] = [];
  const status = (): Promise<IconStatus> =>
    Promise.resolve({
      online,
      packs: [
        {
          id: 'essentials',
          name: 'Essentials',
          description: 'Line icons for any figure',
          icons: 9200,
          sizeMb: 3,
          installed: installed.has('essentials'),
        },
        {
          id: 'medicine',
          name: 'Medicine and health',
          description: 'People, organs, devices and care',
          icons: 2200,
          sizeMb: 3,
          installed: installed.has('medicine'),
        },
      ],
    });
  return {
    searches,
    status,
    search: (query) => {
      searches.push(query);
      return Promise.resolve({ icons: query === 'nothing' ? [] : found });
    },
    setOnline: (on) => {
      online = on;
      return status();
    },
    changePack: (id, on) => {
      if (id === 'medicine') return Promise.reject(new Error('There is no connection.'));
      if (on) installed.add(id);
      else installed.delete(id);
      return status();
    },
  };
}
