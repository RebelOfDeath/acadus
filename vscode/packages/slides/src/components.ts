/** Ready-made parts of a talk, chosen from a count of what academic talks show. See docs/agents/slides/components.md. */

export type ComponentCategory =
  | 'Messages'
  | 'Comparisons'
  | 'Results'
  | 'Processes'
  | 'Structure'
  | 'Study and theory'
  | 'About the talk';

export interface SlideComponent {
  id: string;
  name: string;
  category: ComponentCategory;
  /** What else one may search for. */
  keywords: readonly string[];
  /** When to use it, in one sentence. */
  use: string;
  /** LaTeX of the body of a frame. Its colors are those of the theme. */
  source: string;
  /** The room it takes when it is placed freely, in cm. */
  width: number;
  height: number;
}

const lines = (...all: string[]): string => all.join('\n');
const indent = (text: string, by = '  '): string => text.replace(/^(?=.)/gm, by);
const environment = (name: string, body: string, args = ''): string =>
  lines(`\\begin{${name}}${args}`, indent(body), `\\end{${name}}`);
const center = (...body: string[]): string => environment('center', lines(...body));
const list = (...items: string[]): string =>
  environment('itemize', lines(...items.map((item) => `\\item ${item}`)));
const numbered = (...items: string[]): string =>
  environment('enumerate', lines(...items.map((item) => `\\item ${item}`)));
const block = (title: string, body: string, name = 'block'): string =>
  environment(name, body, `{${title}}`);
const columns = (width: number, bodies: string[], options = 'T'): string =>
  environment(
    'columns',
    lines(...bodies.map((body) => environment('column', body, `{${width}\\textwidth}`))),
    `[${options}]`,
  );
const table = (spec: string, ...rows: string[]): string =>
  center(environment('tabular', lines(...rows), `{${spec}}`));
const picture = (...body: string[]): string => center(environment('tikzpicture', lines(...body)));

const THEME = 'structure.fg';
const ALERT = 'alerted text.fg';
/** A box of a diagram, with its size in cm. */
const BOX = (width: number, height: number, fill = 12): string =>
  `draw=${THEME}, thick, fill=${THEME}!${fill}, rounded corners=2pt, minimum width=${width}cm, minimum height=${height}cm, text width=${Math.round((width - 0.25) * 100) / 100}cm, align=center, font=\\small`;
const ARROW = `->, thick, draw=${THEME}`;
const IMAGE = '\\includegraphics[width=\\textwidth]{example-image}';
const accent = (text: string, size: string): string =>
  `{\\color{structure}${size}\\bfseries ${text}\\par}`;

export const COMPONENTS: readonly SlideComponent[] = [
  {
    id: 'key-message',
    name: 'Key message',
    category: 'Messages',
    keywords: ['takeaway', 'take home', 'finding', 'conclusion', 'highlight', 'box'],
    use: 'The one sentence the audience should remember.',
    source: block('Key message', 'The one sentence to remember from this slide.', 'alertblock'),
    width: 12,
    height: 1.6,
  },
  {
    id: 'big-statement',
    name: 'Big statement',
    category: 'Messages',
    keywords: ['sentence', 'claim', 'question', 'large'],
    use: 'A claim or a question that fills the slide.',
    source: center(accent('One claim that fills the slide', '\\LARGE')),
    width: 13,
    height: 1.4,
  },
  {
    id: 'big-numbers',
    name: 'Three numbers',
    category: 'Messages',
    keywords: ['statistics', 'figures', 'metrics', 'kpi', 'big number'],
    use: 'Up to three numbers, each with what it counts.',
    source: columns(
      0.31,
      ['12', '340', '87\\%'].map((value, i) =>
        lines(
          '\\centering',
          accent(value, '\\Huge'),
          '',
          ['studies', 'participants', 'agreement'][i] as string,
        ),
      ),
    ),
    width: 13,
    height: 2,
  },
  {
    id: 'quote',
    name: 'Quote',
    category: 'Messages',
    keywords: ['citation', 'participant', 'interview', 'said'],
    use: 'The words of a participant or an author, with the source.',
    source: center(
      "{\\large\\itshape ``The words of a participant or an author.''\\par}",
      '',
      '{\\small Name, role or source}',
    ),
    width: 11,
    height: 1.6,
  },
  {
    id: 'three-cards',
    name: 'Three cards',
    category: 'Messages',
    keywords: ['boxes', 'columns', 'parallel', 'ideas', 'themes'],
    use: 'Three ideas of the same weight, side by side.',
    source: columns(
      0.31,
      ['First', 'Second', 'Third'].map((name) =>
        block(`${name} idea`, 'What it means, in a line.'),
      ),
    ),
    width: 14,
    height: 2.2,
  },
  {
    id: 'picture-cards',
    name: 'Picture cards',
    category: 'Messages',
    keywords: ['icons', 'icon list', 'three', 'columns', 'features'],
    use: 'Three points, each with a small picture or icon above it.',
    source: columns(
      0.31,
      ['First', 'Second', 'Third'].map((name) =>
        lines(
          '\\centering',
          '\\includegraphics[width=0.35\\textwidth]{example-image-1x1}',
          '',
          `\\textbf{${name} point}`,
          '',
          '{\\small What it means, in a line.}',
        ),
      ),
    ),
    width: 14,
    height: 3,
  },
  {
    id: 'two-sides',
    name: 'Two sides',
    category: 'Comparisons',
    keywords: ['versus', 'vs', 'compare', 'boxes', 'columns'],
    use: 'Two options against each other.',
    source: columns(
      0.48,
      ['Option A', 'Option B'].map((name) => block(name, list('How it works', 'What it costs'))),
    ),
    width: 14,
    height: 2.6,
  },
  {
    id: 'pros-cons',
    name: 'For and against',
    category: 'Comparisons',
    keywords: ['pros', 'cons', 'advantages', 'limitations', 'strengths', 'weaknesses'],
    use: 'What speaks for something and what speaks against it.',
    source: columns(0.48, [
      block('For', list('A reason for it', 'Another reason'), 'exampleblock'),
      block('Against', list('A reason against it', 'A limitation'), 'alertblock'),
    ]),
    width: 14,
    height: 2.6,
  },
  {
    id: 'before-after',
    name: 'Before and after',
    category: 'Comparisons',
    keywords: ['pictures', 'side by side', 'images', 'two figures'],
    use: 'Two pictures side by side, each with a name.',
    source: columns(
      0.46,
      ['Before', 'After'].map((name) => lines('\\centering', IMAGE, '', name)),
    ),
    width: 13,
    height: 5,
  },
  {
    id: 'feature-table',
    name: 'Feature comparison',
    category: 'Comparisons',
    keywords: ['table', 'check', 'cross', 'related work', 'matrix', 'checkmark'],
    use: 'Which approach can do what, with check marks. Suits related work.',
    source: table(
      'lccc',
      '\\toprule',
      'Approach & Fast & Open & Exact \\\\',
      '\\midrule',
      'Earlier work & $\\checkmark$ & $\\times$ & $\\times$ \\\\',
      'Common tool & $\\times$ & $\\checkmark$ & $\\times$ \\\\',
      '\\textbf{This work} & $\\checkmark$ & $\\checkmark$ & $\\checkmark$ \\\\',
      '\\bottomrule',
    ),
    width: 9,
    height: 2.4,
  },
  {
    id: 'figure-finding',
    name: 'Figure and finding',
    category: 'Results',
    keywords: ['plot', 'picture', 'text', 'result', 'chart', 'columns'],
    use: 'A plot with the sentence it supports beside it.',
    source: environment(
      'columns',
      lines(
        environment('column', IMAGE, '{0.58\\textwidth}'),
        environment(
          'column',
          lines(
            block('Finding', 'What the figure shows, in one sentence.'),
            list('What to look at', 'Why it matters'),
          ),
          '{0.38\\textwidth}',
        ),
      ),
      '[c]',
    ),
    width: 14,
    height: 5.8,
  },
  {
    id: 'figure-source',
    name: 'Figure with source',
    category: 'Results',
    keywords: ['picture', 'caption', 'credit', 'image', 'plot'],
    use: 'One large picture with a caption and where it comes from.',
    source: center(
      '\\includegraphics[height=0.5\\textheight]{example-image}',
      '',
      'What the figure shows',
      '',
      '{\\footnotesize Source: Author et al., 2026}',
    ),
    width: 8,
    height: 5.8,
  },
  {
    id: 'marked-figure',
    name: 'Marked figure',
    category: 'Results',
    keywords: ['callout', 'annotation', 'arrow', 'highlight', 'label', 'plot', 'screenshot'],
    use: 'A picture with a ring around the part that matters and a label that points to it.',
    source: picture(
      '\\node[inner sep=0pt] (figure) at (0,0) {\\includegraphics[width=6.6cm]{example-image}};',
      `\\draw[very thick, draw=${ALERT}] (1.6,0.9) ellipse (1 and 0.7);`,
      `\\node[draw=${ALERT}, thick, fill=${ALERT}!8, rounded corners=2pt, text width=2.6cm, align=center, font=\\small] (label) at (5.4,0.9) {What to look at};`,
      `\\draw[->, very thick, draw=${ALERT}] (label.west) -- (2.65,0.9);`,
    ),
    width: 10.1,
    height: 5,
  },
  {
    id: 'zoomed-detail',
    name: 'Zoomed detail',
    category: 'Results',
    keywords: ['inset', 'magnify', 'enlarge', 'crop', 'picture', 'close-up'],
    use: 'A picture with a part of it enlarged beside it.',
    source: picture(
      '\\node[inner sep=0pt] (whole) at (0,0) {\\includegraphics[width=5.4cm]{example-image}};',
      `\\node[inner sep=0pt, draw=${ALERT}, very thick] (detail) at (6.2,0) {\\includegraphics[width=3.6cm]{example-image-1x1}};`,
      `\\draw[very thick, draw=${ALERT}] (0.8,-0.5) rectangle (1.8,0.5);`,
      `\\draw[draw=${ALERT}] (1.8,0.5) -- (detail.north west);`,
      `\\draw[draw=${ALERT}] (1.8,-0.5) -- (detail.south west);`,
    ),
    width: 10.8,
    height: 4.1,
  },
  {
    id: 'picture-row',
    name: 'Row of pictures',
    category: 'Results',
    keywords: ['images', 'grid', 'three', 'figures', 'examples', 'gallery'],
    use: 'Three pictures in a row, each with a name.',
    source: columns(
      0.31,
      ['First', 'Second', 'Third'].map((name) => lines('\\centering', IMAGE, '', name)),
    ),
    width: 14,
    height: 4,
  },
  {
    id: 'results-table',
    name: 'Results table',
    category: 'Results',
    keywords: ['baseline', 'metrics', 'bold', 'best', 'highlight', 'evaluation'],
    use: 'A few methods and metrics, with the best values in bold.',
    source: table(
      'lrr',
      '\\toprule',
      'Method & Accuracy & Time (s) \\\\',
      '\\midrule',
      'Baseline & 71.2 & 14 \\\\',
      'Earlier work & 78.5 & 32 \\\\',
      '\\midrule',
      '\\textbf{This work} & \\textbf{84.1} & \\textbf{9} \\\\',
      '\\bottomrule',
    ),
    width: 8,
    height: 2.8,
  },
  {
    id: 'bar-chart',
    name: 'Bar chart',
    category: 'Results',
    keywords: ['plot', 'bars', 'values', 'graph', 'diagram'],
    use: 'A few values as bars, with one of them marked.',
    source: picture(
      ...[
        ['Baseline', 2.4, '40'],
        ['Earlier work', 3.6, '60'],
        ['This work', 5.1, '85'],
      ].flatMap(([name, width, value], i) => {
        const y = -i * 0.9;
        const color = i === 2 ? ALERT : `${THEME}!45`;
        return [
          `\\node[anchor=east, font=\\small] at (-0.15,${y}) {${name}};`,
          `\\fill[${color}] (0,${y - 0.28}) rectangle (${width},${Math.round((y + 0.28) * 100) / 100});`,
          `\\node[anchor=west, font=\\small] at (${Number(width) + 0.1},${y}) {${value}\\%};`,
        ];
      }),
      `\\draw[thick, draw=${THEME}] (0,-2.25) -- (0,0.45);`,
    ),
    width: 8.6,
    height: 2.8,
  },
  {
    id: 'pipeline',
    name: 'Pipeline',
    category: 'Processes',
    keywords: ['process', 'steps', 'method', 'workflow', 'approach', 'flow', 'arrows'],
    use: 'The steps of a method, from left to right.',
    source: picture(
      ...['Collect', 'Clean', 'Model', 'Evaluate'].map(
        (name, i) => `\\node[${BOX(2, 1)}] (step${i + 1}) at (${i * 2.85},0) {${name}};`,
      ),
      ...[1, 2, 3].map((i) => `\\draw[${ARROW}] (step${i}) -- (step${i + 1});`),
    ),
    width: 10.6,
    height: 1.1,
  },
  {
    id: 'flowchart',
    name: 'Decision',
    category: 'Processes',
    keywords: ['flowchart', 'branch', 'yes', 'no', 'condition', 'diamond'],
    use: 'A step whose answer leads two ways.',
    source: picture(
      `\\node[${BOX(2, 0.9)}] (start) at (0,0) {Input};`,
      `\\node[draw=${THEME}, thick, fill=${THEME}!12, diamond, aspect=1.8, align=center, font=\\small, inner sep=1pt] (test) at (3.7,0) {Good\\\\enough?};`,
      `\\node[${BOX(2, 0.9)}] (accept) at (7.8,0) {Accept};`,
      `\\node[${BOX(2, 0.9)}] (revise) at (3.7,-2.1) {Revise};`,
      `\\draw[${ARROW}] (start) -- (test);`,
      `\\draw[${ARROW}] (test) -- node[above, font=\\footnotesize] {yes} (accept);`,
      `\\draw[${ARROW}] (test) -- node[right, font=\\footnotesize] {no} (revise);`,
      `\\draw[${ARROW}] (revise) -| (start);`,
    ),
    width: 9.8,
    height: 3.6,
  },
  {
    id: 'cycle',
    name: 'Cycle',
    category: 'Processes',
    keywords: ['loop', 'iteration', 'circle', 'feedback', 'round'],
    use: 'Steps that repeat.',
    source: picture(
      `\\node[${BOX(2.2, 0.8)}] (plan) at (0,1.5) {Plan};`,
      `\\node[${BOX(2.2, 0.8)}] (act) at (2.9,0) {Build};`,
      `\\node[${BOX(2.2, 0.8)}] (check) at (0,-1.5) {Measure};`,
      `\\node[${BOX(2.2, 0.8)}] (learn) at (-2.9,0) {Learn};`,
      `\\draw[${ARROW}] (plan.east) to[bend left=30] (act.north);`,
      `\\draw[${ARROW}] (act.south) to[bend left=30] (check.east);`,
      `\\draw[${ARROW}] (check.west) to[bend left=30] (learn.south);`,
      `\\draw[${ARROW}] (learn.north) to[bend left=30] (plan.west);`,
    ),
    width: 8,
    height: 3.8,
  },
  {
    id: 'timeline',
    name: 'Timeline',
    category: 'Processes',
    keywords: [
      'history',
      'years',
      'plan',
      'schedule',
      'milestones',
      'dates',
      'roadmap',
      'future work',
    ],
    use: 'Events or milestones in order of time.',
    source: picture(
      `\\draw[->, very thick, draw=${THEME}] (-0.8,0) -- (9.3,0);`,
      ...['2020', '2022', '2024', '2026'].flatMap((year, i) => {
        const x = Math.round(i * 260) / 100;
        return [
          `\\fill[${i === 3 ? ALERT : THEME}] (${x},0) circle (0.11);`,
          `\\node[above, font=\\small\\bfseries] at (${x},0.15) {${year}};`,
          `\\node[below, text width=2.3cm, align=center, font=\\footnotesize] at (${x},-0.15) {${['First idea', 'Pilot study', 'Main study', 'This talk'][i]}};`,
        ];
      }),
    ),
    width: 10.6,
    height: 1.5,
  },
  {
    id: 'funnel',
    name: 'Selection',
    category: 'Processes',
    keywords: [
      'funnel',
      'filter',
      'prisma',
      'screening',
      'exclusion',
      'literature review',
      'dataset',
    ],
    use: 'How many items stay after each filter, as in a review or a data set.',
    source: picture(
      ...[
        ['1200 found', 7],
        ['310 screened', 5.4],
        ['48 included', 3.8],
      ].map(
        ([name, width], i) =>
          `\\node[${BOX(width as number, 0.75, 12 + i * 10)}] (stage${i + 1}) at (0,${-i * 1.3}) {${name}};`,
      ),
      `\\draw[${ARROW}] (stage1) -- node[right, font=\\footnotesize] {duplicates removed} (stage2);`,
      `\\draw[${ARROW}] (stage2) -- node[right, font=\\footnotesize] {not about the topic} (stage3);`,
    ),
    width: 7.2,
    height: 3.5,
  },
  {
    id: 'layers',
    name: 'Layers',
    category: 'Structure',
    keywords: ['stack', 'architecture', 'levels', 'system'],
    use: 'Levels that build on each other.',
    source: picture(
      ...['Application', 'Model', 'Data'].map(
        (name, i) => `\\node[${BOX(7, 0.8, 10 + i * 12)}] at (0,${-i * 0.95}) {${name}};`,
      ),
    ),
    width: 7.2,
    height: 2.8,
  },
  {
    id: 'tree',
    name: 'Tree',
    category: 'Structure',
    keywords: ['hierarchy', 'taxonomy', 'classification', 'organization', 'branches'],
    use: 'A classification or how something breaks down.',
    source: picture(
      `\\node[${BOX(2.6, 0.8, 24)}] (root) at (0,0) {Topic};`,
      ...['Branch A', 'Branch B', 'Branch C'].flatMap((name, i) => [
        `\\node[${BOX(2.6, 0.8)}] (branch${i + 1}) at (${Math.round((i - 1) * 320) / 100},-1.7) {${name}};`,
        `\\draw[thick, draw=${THEME}] (root.south) -- (branch${i + 1}.north);`,
      ]),
    ),
    width: 9.2,
    height: 2.6,
  },
  {
    id: 'hub',
    name: 'Hub',
    category: 'Structure',
    keywords: ['spokes', 'center', 'network', 'ecosystem', 'star', 'parts'],
    use: 'One thing in the middle and what belongs to it around it.',
    source: picture(
      `\\node[draw=${THEME}, thick, fill=${THEME}!30, circle, minimum size=1.8cm, align=center, font=\\small\\bfseries] (hub) at (0,0) {Main\\\\idea};`,
      ...(
        [
          ['one', 'Part one', -3.4, 1.1],
          ['two', 'Part two', 3.4, 1.1],
          ['three', 'Part three', 3.4, -1.1],
          ['four', 'Part four', -3.4, -1.1],
        ] as const
      ).flatMap(([id, name, x, y]) => [
        `\\node[${BOX(2.4, 0.8)}] (${id}) at (${x},${y}) {${name}};`,
        `\\draw[thick, draw=${THEME}] (hub) -- (${id}.${x < 0 ? 'east' : 'west'});`,
      ]),
    ),
    width: 9.3,
    height: 3.1,
  },
  {
    id: 'quadrants',
    name: 'Two by two',
    category: 'Structure',
    keywords: ['matrix', '2x2', 'quadrant', 'axes', 'design space', 'positioning'],
    use: 'Where things stand on two scales, such as the design space of related work.',
    source: picture(
      `\\fill[${THEME}!18] (2.6,1.7) rectangle (5.2,3.4);`,
      `\\draw[${ARROW}] (0,0) -- (5.5,0) node[below left, font=\\small] {Effort};`,
      `\\draw[${ARROW}] (0,0) -- (0,3.7) node[below left, font=\\small] {Value};`,
      `\\draw[dashed, draw=${THEME}!60] (2.6,0) -- (2.6,3.4);`,
      `\\draw[dashed, draw=${THEME}!60] (0,1.7) -- (5.2,1.7);`,
      ...[
        ['Quick wins', 1.3, 2.55],
        ['Big projects', 3.9, 2.55],
        ['Small tasks', 1.3, 0.85],
        ['Avoid', 3.9, 0.85],
      ].map(([name, x, y]) => `\\node[font=\\small] at (${x},${y}) {${name}};`),
    ),
    width: 6.8,
    height: 4.2,
  },
  {
    id: 'overlap',
    name: 'Overlap',
    category: 'Structure',
    keywords: ['venn', 'circles', 'intersection', 'fields', 'sets'],
    use: 'What two fields or groups share.',
    source: picture(
      `\\draw[thick, draw=${THEME}, fill=${THEME}, fill opacity=0.15] (0,0) circle (1.6);`,
      `\\draw[thick, draw=${ALERT}, fill=${ALERT}, fill opacity=0.15] (2,0) circle (1.6);`,
      '\\node[font=\\small, align=center] at (-0.65,0) {First\\\\field};',
      '\\node[font=\\small\\bfseries, align=center] at (1,0) {This\\\\work};',
      '\\node[font=\\small, align=center] at (2.65,0) {Second\\\\field};',
    ),
    width: 5.3,
    height: 3.3,
  },
  {
    id: 'research-questions',
    name: 'Research questions',
    category: 'Study and theory',
    keywords: ['rq', 'hypotheses', 'aims', 'goals', 'objectives'],
    use: 'The questions the talk answers, with their short names.',
    source: environment(
      'description',
      lines(
        ...[
          'What the first question asks?',
          'What the second question asks?',
          'What the third question asks?',
        ].map((text, i) => `\\item[RQ${i + 1}] ${text}`),
      ),
      '[RQ1]',
    ),
    width: 11,
    height: 2,
  },
  {
    id: 'contributions',
    name: 'Contributions',
    category: 'Study and theory',
    keywords: ['numbered', 'list', 'summary', 'claims', 'novelty'],
    use: 'What is new, as a numbered list.',
    source: block(
      'Contributions',
      numbered('A new method', 'A data set that is open to all', 'A study with users'),
    ),
    width: 12,
    height: 2.6,
  },
  {
    id: 'study-design',
    name: 'Study at a glance',
    category: 'Study and theory',
    keywords: ['participants', 'method', 'setup', 'experiment', 'design', 'data', 'dataset'],
    use: 'Who took part, what they did and what was measured.',
    source: table(
      'll',
      '\\textbf{Participants} & 24 developers \\\\[2pt]',
      '\\textbf{Design} & Within subjects, two conditions \\\\[2pt]',
      '\\textbf{Task} & Fix four bugs \\\\[2pt]',
      '\\textbf{Measures} & Time, correctness, trust \\\\',
    ),
    width: 9,
    height: 2.4,
  },
  {
    id: 'explained-equation',
    name: 'Explained formula',
    category: 'Study and theory',
    keywords: ['equation', 'math', 'underbrace', 'annotated', 'terms', 'loss'],
    use: 'A formula with the meaning of its parts below them.',
    source: lines(
      '\\[',
      '  L = \\underbrace{\\sum_i (y_i - \\hat{y}_i)^2}_{\\text{error}}',
      '    + \\underbrace{\\lambda \\lVert w \\rVert^2}_{\\text{penalty}}',
      '\\]',
    ),
    width: 8,
    height: 1.6,
  },
  {
    id: 'theorem',
    name: 'Theorem and proof idea',
    category: 'Study and theory',
    keywords: ['lemma', 'proposition', 'definition', 'math'],
    use: 'A statement with the idea of its proof.',
    source: lines(
      environment('theorem', 'What holds, and under which conditions.'),
      block('Idea of the proof', 'The step that makes it work.'),
    ),
    width: 12,
    height: 3.2,
  },
  {
    id: 'outline',
    name: 'Outline',
    category: 'About the talk',
    keywords: ['agenda', 'contents', 'sections', 'overview', 'table of contents'],
    use: 'The sections of the talk. It follows them when they change.',
    source: '\\tableofcontents',
    width: 11,
    height: 3,
  },
  {
    id: 'where-we-are',
    name: 'Where we are',
    category: 'About the talk',
    keywords: ['progress', 'agenda', 'current section', 'outline', 'navigation'],
    use: 'The outline with the present section marked, for the start of a section.',
    source: '\\tableofcontents[currentsection, hideallsubsections]',
    width: 11,
    height: 3,
  },
  {
    id: 'people',
    name: 'People',
    category: 'About the talk',
    keywords: ['team', 'authors', 'photos', 'collaborators', 'acknowledgements'],
    use: 'Photos and names of the people behind the work.',
    source: columns(
      0.22,
      ['Name One', 'Name Two', 'Name Three', 'Name Four'].map((name) =>
        lines(
          '\\centering',
          '\\includegraphics[width=0.7\\textwidth]{example-image-1x1}',
          '',
          `{\\small ${name}}`,
        ),
      ),
    ),
    width: 13,
    height: 3,
  },
  {
    id: 'logos',
    name: 'Logos',
    category: 'About the talk',
    keywords: ['institution', 'university', 'funding', 'sponsor', 'partners', 'acknowledgements'],
    use: 'The logos of the institutions and funders in a row.',
    source: columns(
      0.22,
      ['a', 'b', 'c', 'a'].map((name) =>
        lines('\\centering', `\\includegraphics[height=1.1cm]{example-image-${name}}`),
      ),
    ),
    width: 13,
    height: 1.2,
  },
  {
    id: 'source-line',
    name: 'Source line',
    category: 'About the talk',
    keywords: ['citation', 'reference', 'footnote', 'credit'],
    use: 'Where something on the slide comes from, in small type.',
    source: environment(
      'flushleft',
      '{\\footnotesize Source: Author et al., Title of the paper, 2026}',
    ),
    width: 9,
    height: 0.5,
  },
  {
    id: 'thanks',
    name: 'Thanks and contact',
    category: 'About the talk',
    keywords: ['questions', 'end', 'contact', 'email', 'last slide'],
    use: 'The last slide: the main point once more, and how to reach you.',
    source: center(
      accent('Thank you', '\\LARGE'),
      '',
      'The main point of the talk, once more.',
      '',
      '{\\small name@example.org}',
    ),
    width: 11,
    height: 2.6,
  },
];

/** The components whose name, category or keywords hold every word of `query`, in the order of the catalog. */
export function searchComponents(query: string): readonly SlideComponent[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return COMPONENTS;
  return COMPONENTS.filter(({ name, category, keywords, use }) => {
    const text = `${name} ${category} ${keywords.join(' ')} ${use}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
}
