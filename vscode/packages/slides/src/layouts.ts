/** What a new slide can start from. */
export interface SlideLayout {
  id: string;
  name: string;
  /** One frame, without a line break at its end. */
  source: string;
}

const frame = (title: string | undefined, ...lines: string[]): string =>
  [`\\begin{frame}${title === undefined ? '' : `{${title}}`}`, ...lines, '\\end{frame}'].join('\n');

const COLUMNS = (left: string[], right: string[]): string[] => [
  '  \\begin{columns}[T]',
  '    \\begin{column}{0.48\\textwidth}',
  ...left.map((line) => `      ${line}`),
  '    \\end{column}',
  '    \\begin{column}{0.48\\textwidth}',
  ...right.map((line) => `      ${line}`),
  '    \\end{column}',
  '  \\end{columns}',
];

const LIST = [
  '\\begin{itemize}',
  '  \\item First point',
  '  \\item Second point',
  '\\end{itemize}',
];
const PICTURE = '\\includegraphics[width=\\textwidth]{example-image}';

export const LAYOUTS: readonly SlideLayout[] = [
  { id: 'title', name: 'Title', source: frame(undefined, '  \\titlepage') },
  {
    id: 'content',
    name: 'Title and content',
    source: frame('Title', ...LIST.map((line) => `  ${line}`)),
  },
  { id: 'two-columns', name: 'Two columns', source: frame('Title', ...COLUMNS(LIST, LIST)) },
  {
    id: 'picture-text',
    name: 'Picture and text',
    source: frame('Title', ...COLUMNS([PICTURE], LIST)),
  },
  {
    id: 'section',
    name: 'Section',
    source: frame(
      undefined,
      '  \\centering',
      '  {\\usebeamerfont{title}\\usebeamercolor[fg]{structure}Section title\\par}',
    ),
  },
  {
    id: 'comparison',
    name: 'Comparison',
    source: frame(
      'Title',
      ...COLUMNS(
        ['\\begin{block}{First}', '  What speaks for it', '\\end{block}'],
        ['\\begin{block}{Second}', '  What speaks for it', '\\end{block}'],
      ),
    ),
  },
  {
    id: 'quote',
    name: 'Quote',
    source: frame(
      undefined,
      '  \\begin{center}',
      '    {\\Large\\itshape The text of the quote\\par}',
      '',
      '    Who said it',
      '  \\end{center}',
    ),
  },
  {
    id: 'table',
    name: 'Table',
    source: frame(
      'Title',
      '  \\begin{center}',
      '    \\begin{tabular}{lrr}',
      '      \\toprule',
      '      Name & First & Second \\\\',
      '      \\midrule',
      '      Row one & 1 & 2 \\\\',
      '      Row two & 3 & 4 \\\\',
      '      \\bottomrule',
      '    \\end{tabular}',
      '  \\end{center}',
    ),
  },
  {
    id: 'diagram',
    name: 'Diagram',
    source: frame(
      'Title',
      '  \\begin{center}',
      '    \\begin{tikzpicture}',
      '      \\node[draw, rounded corners, minimum width=2.4cm, minimum height=1cm] (first) at (0,0) {First};',
      '      \\node[draw, rounded corners, minimum width=2.4cm, minimum height=1cm] (second) at (4,0) {Second};',
      '      \\draw[->] (first) -- (second);',
      '    \\end{tikzpicture}',
      '  \\end{center}',
    ),
  },
  { id: 'blank', name: 'Blank', source: frame(undefined, '') },
];
