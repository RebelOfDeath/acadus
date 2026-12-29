import { Glyph as DiagramGlyph, type IconName as DiagramIcon } from '../../tikz/shell/icons';

/** Line icons of the slide editor, in the style of the diagram editor, whose icons it shares. */
const PATHS = {
  'new-slide': 'M2.5 4.500h13v9h-13zM9 6.500v5M6.500 9h5',
  list: 'M6.500 5h9M6.500 9h9M6.500 13h9M3 5h.01M3 9h.01M3 13h.01',
  numbers:
    'M7.500 5h8M7.500 9h8M7.500 13h8M2.800 3.800L4 3.200V7M2.700 10.600c1.600-1 2.300.300 1.400 1.300L2.700 13.500h2',
  diagram: 'M2.500 3.500h5v4h-5zM10.500 10.500h5v4h-5zM5 7.500v5h5.500M7.500 5.500h5.500v5',
  formula: 'M14 4.500V3H4l5.500 6L4 15h10v-1.500',
  icons:
    'M9 2.500l2 4.200l4.500 .6l-3.300 3.200l.8 4.500l-4 -2.200l-4 2.200l.8 -4.500l-3.300 -3.200l4.500 -.6z',
  components: 'M3 3h5v5H3zM10 3h5v5h-5zM3 10h5v5H3zM12.500 10v5M10 12.500h5',
  table: 'M2.500 3.500h13v11h-13zM2.500 7.500h13M2.500 11h13M7 7.500v7M11.500 7.500v7',
  shapes: 'M2.500 9.500h6v6h-6zM15.500 5.500a3 3 0 11-6 0 3 3 0 016 0zM12.500 11l3 4.500h-6z',
  block: 'M2.500 3.500h13v11h-13zM2.500 7h13',
  code: 'M6 5.500L2.500 9 6 12.500M12 5.500L15.500 9 12 12.500M10.200 4L7.800 14',
  columns: 'M2.500 3.500h5.500v11H2.500zM10 3.500h5.500v11H10z',
  value:
    'M4.500 3.500C3 3.500 3.700 8 2.200 9c1.500 1 .8 5.500 2.300 5.500M13.500 3.500C15 3.500 14.300 8 15.800 9c-1.500 1-.8 5.500-2.300 5.500M7 7.500h4M7 10.500h4',
  bold: 'M5 3.500h5a2.700 2.700 0 010 5.500H5zM5 9h5.800a2.800 2.800 0 010 5.500H5z',
  italic: 'M8 3.500h6M4 14.500h6M11 3.500L7 14.500',
  link: 'M7.500 10.500a3 3 0 004.200 0l2.500-2.500a3 3 0 00-4.200-4.200L9 4.800M10.500 7.500a3 3 0 00-4.200 0L3.800 10a3 3 0 004.200 4.200l1-1',
  indent: 'M2.500 4h13M8 8h7.500M8 11h7.500M2.500 14.500h13M2.500 7.500L5 9.500l-2.500 2',
  outdent: 'M2.500 4h13M8 8h7.500M8 11h7.500M2.500 14.500h13M5 7.500L2.500 9.500 5 11.500',
  source: 'M7 3.500L4 14.500M11 5.500L14.500 9 11 12.500',
  notes: 'M3.500 3h11v8.500L11 15H3.500zM11 15v-3.500h3.500M6 6.500h6M6 9h4',
  play: 'M5 3.500l9.500 5.500L5 14.500z',
  export: 'M9 11V2.500M5.500 6L9 2.500 12.500 6M3 11v4h12v-4',
  theme:
    'M9 2.500a6.500 6.500 0 100 13c1.500 0 1.700-1 1.200-1.900-.6-1.100.1-2.100 1.300-2.100h1.800c1.500 0 2.200-1 2.200-2.500 0-3.600-2.900-6.500-6.500-6.500zM5.700 9h.01M7 5.900h.01M10.500 5.200h.01M13 7.500h.01',
  more: 'M4 9h.01M9 9h.01M14 9h.01',
  chevron: 'M5.500 7.500L9 11l3.500-3.500',
  duplicate: 'M6 6h9v9H6zM12 6V3H3v9h3',
  trash: 'M3.500 5h11M7 5V3h4v2M5 5l.7 10h6.600L13 5M7.800 7.500v5M10.200 7.500v5',
  up: 'M9 14V4M5 8l4-4 4 4',
  down: 'M9 4v10M5 10l4 4 4-4',
  front: 'M7 7h8v8H7zM3 3h8v2.500M3 3v8h2.500',
  back: 'M3 3h8v8H3zM13 7h2v8H7v-2',
  rounded: 'M6 4.5h6a3 3 0 013 3v3a3 3 0 01-3 3H6a3 3 0 01-3-3v-3a3 3 0 013-3z',
  close: 'M4.500 4.500l9 9M13.500 4.500l-9 9',
  warning: 'M9 3L2 15h14zM9 7.500v3.500M9 13h.01',
  edit: 'M3 15l1-3.500L12.500 3a1.400 1.400 0 012 2L6 13.500 3 15zM11 4.500l2 2',
} as const;

type OwnIcon = keyof typeof PATHS;
export type IconName = OwnIcon | DiagramIcon;

const isOwn = (name: IconName): name is OwnIcon => name in PATHS;

export function Glyph(props: { name: IconName }) {
  if (!isOwn(props.name)) return <DiagramGlyph name={props.name} />;
  return (
    <svg
      class="tz-glyph"
      viewBox="0 0 18 18"
      width="18"
      height="18"
      fill="none"
      stroke="currentColor"
      stroke-width="1.3"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path d={PATHS[props.name]} />
    </svg>
  );
}

export function ToolButton(props: {
  icon: IconName;
  label: string;
  /** Text beside the icon. */
  text?: string;
  shortcut?: string;
  pressed?: boolean;
  disabled?: boolean;
  /** Opens a menu. */
  menu?: boolean;
  expanded?: boolean;
  onClick: (event: MouseEvent) => void;
}) {
  return (
    <button
      type="button"
      class={props.text || props.menu ? 'tz-button sl-button--wide' : 'tz-button'}
      aria-label={props.label}
      title={props.shortcut ? `${props.label} (${props.shortcut})` : props.label}
      aria-pressed={props.pressed}
      aria-haspopup={props.menu ? 'menu' : undefined}
      aria-expanded={props.menu ? (props.expanded ?? false) : undefined}
      disabled={props.disabled}
      // The text that is being edited keeps its selection.
      onPointerDown={(event) => event.preventDefault()}
      onClick={props.onClick}
    >
      <Glyph name={props.icon} />
      {props.text ? <span>{props.text}</span> : null}
      {props.menu ? <Glyph name="chevron" /> : null}
    </button>
  );
}
