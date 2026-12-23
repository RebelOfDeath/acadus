/** Line icons for the drawing tools, which the codicon font does not have. */
const PATHS = {
  select: 'M4 2.5l10 7-4.4.7 2.6 5-2.2 1.1-2.5-5L4 14.5z',
  pan: 'M6 9V4.5a1 1 0 012 0V8m0-4.8a1 1 0 012 0V8m0-4a1 1 0 012 0v4.5m0-2.700a1 1 0 012 0V11c0 3-2 4.500-4.500 4.500S6 14.500 4.500 12L2.800 9.400a1.100 1.100 0 011.800-1.200L6 10',
  rectangle: 'M3 4.5h12v9H3z',
  ellipse: 'M9 4c3.6 0 6.500 2.2 6.500 5s-2.9 5-6.500 5-6.500-2.2-6.500-5S5.400 4 9 4z',
  text: 'M4 5V3.500h10V5M9 3.500v11M6.500 14.500h5',
  line: 'M3.500 14.500l11-11',
  arrow: 'M3.500 14.500l11-11M7.500 3.500h7v7',
  connect: 'M2.500 11.500h4v4h-4zM11.500 2.500h4v4h-4zM6.500 13.500H9c2 0 2-2 2-3V6.500',
  path: 'M2.500 14.500C4 6 8 5 9 9s5 3 6.500-5.500M1.500 13.500h2v2h-2zM14.500 2.500h2v2h-2z',
  freehand: 'M3 15l1-3.500L12.500 3a1.400 1.400 0 012 2L6 13.500 3 15zM11 4.500l2 2',
  image: 'M2.500 3.500h13v11h-13zM2.500 12l4-4 3.500 3.500 2-2 3.500 3.500M11.500 6.500h.01',
  grid: 'M2.500 2.500h13v13h-13zM7 2.500v13M11 2.500v13M2.500 7h13M2.500 11h13',
  snap: 'M4 3v6a5 5 0 0010 0V3h-3v6a2 2 0 01-4 0V3zM4 6h3M11 6h3',
  undo: 'M6.500 4L3 7.500 6.500 11M3 7.500h7.500a4 4 0 010 8H8',
  redo: 'M11.500 4L15 7.500 11.500 11M15 7.500H7.500a4 4 0 000 8H10',
  'align-left': 'M2.500 2v14M5 5h10v3H5zM5 10.500h6v3H5z',
  'align-center': 'M9 2v3m0 3v2.500m0 3V16M4 5h10v3H4zM6 10.500h6v3H6z',
  'align-right': 'M15.500 2v14M3 5h10v3H3zM7 10.500h6v3H7z',
  'align-top': 'M2 2.500h14M5 5v10h3V5zM10.500 5v6h3V5z',
  'align-middle': 'M2 9h3m3 0h2.500m3 0H16M5 4v10h3V4zM10.500 6v6h3V6z',
  'align-bottom': 'M2 15.500h14M5 3v10h3V3zM10.500 7v6h3V7z',
  'distribute-horizontal': 'M2.500 2v14M15.500 2v14M7 5h4v8H7z',
  'distribute-vertical': 'M2 2.500h14M2 15.500h14M5 7h8v4H5z',
  minus: 'M4 9h10',
  plus: 'M4 9h10M9 4v10',
  panel: 'M2.500 3.500h13v11h-13zM11 3.500v11',
  fit: 'M3 6.500V3h3.500M11.500 3H15v3.500M15 11.500V15h-3.500M6.500 15H3v-3.500',
} as const;

export type IconName = keyof typeof PATHS;

export function Glyph(props: { name: IconName }) {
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
  shortcut?: string;
  pressed?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      class="tz-button"
      aria-label={props.label}
      title={props.shortcut ? `${props.label} (${props.shortcut})` : props.label}
      aria-pressed={props.pressed}
      aria-keyshortcuts={props.shortcut?.length === 1 ? props.shortcut : undefined}
      disabled={props.disabled}
      onClick={props.onClick}
    >
      <Glyph name={props.icon} />
    </button>
  );
}
