import * as commands from '../commands';
import type { Store } from '../store';
import { Choice } from '../../tikz/panels/controls';
import { TextInput } from './fields';
import { Section } from './Inspector';

const THEMES = [
  'default',
  'AnnArbor',
  'Antibes',
  'Bergen',
  'Berkeley',
  'Berlin',
  'Boadilla',
  'CambridgeUS',
  'Copenhagen',
  'Darmstadt',
  'Dresden',
  'EastLansing',
  'Frankfurt',
  'Goettingen',
  'Hannover',
  'Ilmenau',
  'JuanLesPins',
  'Luebeck',
  'Madrid',
  'Malmoe',
  'Marburg',
  'Montpellier',
  'PaloAlto',
  'Pittsburgh',
  'Rochester',
  'Singapore',
  'Szeged',
  'Warsaw',
  'metropolis',
  'moloch',
  'focus',
];
const COLORS = [
  'default',
  'albatross',
  'beaver',
  'beetle',
  'crane',
  'dolphin',
  'dove',
  'fly',
  'lily',
  'monarca',
  'orchid',
  'rose',
  'seagull',
  'seahorse',
  'sidebartab',
  'spruce',
  'structure',
  'whale',
  'wolverine',
];
const ASPECTS = [
  { value: '169', label: 'Wide, 16 by 9' },
  { value: '1610', label: 'Wide, 16 by 10' },
  { value: '43', label: 'Classic, 4 by 3' },
  { value: '149', label: '14 by 9' },
  { value: '141', label: 'Paper, 1.41 by 1' },
  { value: '54', label: '5 by 4' },
  { value: '32', label: '3 by 2' },
];
const FIELDS = [
  ['title', 'Title'],
  ['subtitle', 'Subtitle'],
  ['author', 'Author'],
  ['institute', 'Institute'],
  ['date', 'Date'],
] as const;

export function MetadataFields(props: { store: Store; title: string }) {
  const { store, title } = props;
  return (
    <Section title={title}>
      {FIELDS.map(([name, label]) => (
        <TextInput
          key={name}
          store={store}
          label={label}
          value={store.deck?.metadata[name]?.text ?? ''}
          onCommit={(value) => commands.setMetadata(store, name, value)}
        />
      ))}
    </Section>
  );
}

const named = (known: readonly string[], value: string) =>
  (known.includes(value) ? known : [value, ...known]).map((name) => ({ value: name, label: name }));

export function DeckTab(props: { store: Store }) {
  const { store } = props;
  const { deck } = store;
  if (!deck) return null;
  if (deck.documentStart < 0)
    return (
      <p class="sl-empty">
        Another file inputs this one and has the title, the theme and the size of the slides.
      </p>
    );
  return (
    <>
      <MetadataFields store={store} title="Presentation" />
      <Section title="Look">
        <div class="sl-rows">
          <button
            type="button"
            class="tz-text-button"
            onClick={() => store.setDialog({ kind: 'templates' })}
          >
            Choose a template
          </button>
        </div>
        <Choice
          label="Theme"
          value={deck.theme.theme ?? 'default'}
          options={named(THEMES, deck.theme.theme ?? 'default')}
          onChange={(theme) => commands.setTheme(store, { theme })}
        />
        <Choice
          label="Colors"
          value={deck.theme.colorTheme ?? 'default'}
          options={named(COLORS, deck.theme.colorTheme ?? 'default')}
          onChange={(colorTheme) => commands.setTheme(store, { colorTheme })}
        />
        <Choice
          label="Size"
          value={commands.aspectOf(deck)}
          options={ASPECTS}
          onChange={(value) => commands.setAspect(store, value)}
        />
      </Section>
    </>
  );
}
