/** Worked examples, software engineering parts, and places for the icons and images of the paper. */
import { block } from './define';
import type { Block } from './types';

export const SOFTWARE: readonly Block[] = [
  block(
    'code-card',
    'Code card with diff',
    'Software and examples',
    'listing,source code,diff,patch,highlight',
    String.raw`
\node[codeline] at (0,1.08) {def area(r):};
\node[codeline, removed] at (0,0.72) {- \ \ return 3 * r * r};
\node[codeline, added] at (0,0.36) {+ \ \ return pi * r * r};
\node[codeline] at (0,0) {print(area(2))};
\draw[codebox] (0,-0.28) rectangle (3.72,1.36);
`,
  ),
  block(
    'marked-code',
    'Code card with a marked line',
    'Software and examples',
    'listing,source code,highlight,bug location',
    String.raw`
\node[codeline] at (0,0.72) {for i in range(n):};
\node[codeline, marked] at (0,0.36) {\ \ total += a[i + 1]};
\node[codeline] at (0,0) {return total};
\draw[codebox] (0,-0.28) rectangle (3.72,1);
`,
  ),
  block(
    'prompt-card',
    'Prompt card',
    'Software and examples',
    'message,instruction,query,llm,text box',
    String.raw`
\node[card, anchor=north west, text width=4cm] (prompt) at (0,0) {Fix the failing test.\\Change only the file that holds the bug.};
\node[roletag, anchor=west] at (0.2,0) {User};
`,
  ),
  block(
    'messages',
    'Message exchange',
    'Software and examples',
    'chat,conversation,user,assistant,turns',
    String.raw`
\node[card, anchor=north west, text width=3.6cm] at (0,0) {Why does the build fail?};
\node[roletag, anchor=west] at (0.2,0) {User};
\node[card, anchor=north west, text width=3.6cm] at (0.5,-1.2) {A dependency is missing from the lock file.};
\node[roletag, anchor=west] at (0.7,-1.2) {Assistant};
`,
  ),
  block(
    'screenshot',
    'Screenshot with highlight',
    'Software and examples',
    'screen,window,ui,red box,image slot',
    String.raw`
\draw[codebox] (0,0) rectangle (3.6,2.4);
\draw[codebox] (0,2.05) -- (3.6,2.05);
\path[glyph] (0.2,2.22) circle (0.06) (0.42,2.22) circle (0.06) (0.64,2.22) circle (0.06);
\node[note] at (1.8,1.3) {Screenshot};
\draw[focus] (2.1,0.3) rectangle (3.3,0.8);
`,
  ),
  block(
    'agent-loop',
    'Agent loop with tools',
    'Software and examples',
    'llm,agent,environment,feedback,tool call',
    String.raw`
\node[agent] (model) at (0,1.8) {Agent};
\node[artifact] (tools) at (3.6,1.8) {Tools};
\node[artifact] (repo) at (3.6,0) {Repository};
\draw[flow] (model) -- node[edgelabel, above] {call} (tools);
\draw[flow] (tools) -- node[edgelabel, right] {run} (repo);
\draw[skip] (repo) -| (model);
\node[edgelabel, anchor=south] at (1.2,0) {observation};
`,
  ),
  block(
    'study-flow',
    'Study flow with counts',
    'Software and examples',
    'filter,selection,protocol,funnel,empirical',
    String.raw`
\node[artifact] (mined) at (0,0) {Issues mined\\$n = 1{,}240$};
\node[artifact] (filtered) at (3,0) {With a fix\\$n = 412$};
\node[artifact] (sampled) at (6,0) {Labelled\\$n = 200$};
\draw[flow] (mined) -- (filtered);
\draw[flow] (filtered) -- (sampled);
`,
  ),
];

export const IMAGES: readonly Block[] = [
  block(
    'image-frame',
    'Thumbnail',
    'Icons and images',
    'picture,photo,frame,input image,placeholder',
    String.raw`
\node[image] (img) at (0,0) {};
\path[glyph] (-0.95,-0.65) -- (-0.4,0.1) -- (-0.02,-0.35) -- (0.3,-0.05) -- (0.85,-0.65) -- cycle;
\path[glyph] (0.6,0.45) circle (0.17);
\node[note] at (0,-1.15) {Image};
`,
  ),
  block(
    'icon-slot',
    'Icon with a label',
    'Icons and images',
    'logo,image slot,symbol,model,placeholder',
    String.raw`
\node[slot] (icon) at (0,0) {icon};
\node[note] at (0,-0.7) {Model};
`,
  ),
  block(
    'logo-row',
    'Logo row',
    'Icons and images',
    'logos,image slots,projects,languages',
    String.raw`
\node[slot] at (0,0) {logo};
\node[slot] at (1.1,0) {logo};
\node[slot] at (2.2,0) {logo};
\node[note] at (1.1,-0.7) {Subject projects};
`,
  ),
  block(
    'icon-document',
    'Document icon',
    'Icons and images',
    'file,paper,report',
    String.raw`
\draw[ink] (0,0) -- (0,0.55) -- (0.28,0.55) -- (0.42,0.41) -- (0.42,0) -- cycle;
\draw[ink] (0.28,0.55) -- (0.28,0.41) -- (0.42,0.41);
\draw[ink] (0.09,0.26) -- (0.33,0.26) (0.09,0.13) -- (0.33,0.13);
`,
  ),
  block(
    'icon-database',
    'Database icon',
    'Icons and images',
    'storage,memory,index',
    String.raw`
\draw[ink] (0.23,0.46) ellipse (0.23 and 0.08);
\draw[ink] (0,0.46) -- (0,0.08) arc (180:360:0.23 and 0.08) -- (0.46,0.46);
\draw[ink] (0,0.27) arc (180:360:0.23 and 0.08);
`,
  ),
  block(
    'icon-gear',
    'Gear icon',
    'Icons and images',
    'settings,tool,configuration,engine',
    String.raw`
\draw[ink] (0.28,0.28) circle (0.17);
\draw[ink] (0.28,0.28) circle (0.06);
\draw[ink] (0.45,0.28) -- (0.55,0.28) (0.4,0.4) -- (0.47,0.47) (0.28,0.45) -- (0.28,0.55) (0.16,0.4) -- (0.09,0.47);
\draw[ink] (0.11,0.28) -- (0.01,0.28) (0.16,0.16) -- (0.09,0.09) (0.28,0.11) -- (0.28,0.01) (0.4,0.16) -- (0.47,0.09);
`,
  ),
  block(
    'icon-user',
    'Person icon',
    'Icons and images',
    'user,developer,human',
    String.raw`
\draw[ink] (0.23,0.42) circle (0.12);
\draw[ink] (0,0) -- (0,0.04) arc (180:0:0.23 and 0.2) -- (0.46,0) -- cycle;
`,
  ),
  block(
    'icon-terminal',
    'Terminal icon',
    'Icons and images',
    'shell,console,command line',
    String.raw`
\draw[ink] (0,0) rectangle (0.6,0.45);
\draw[ink] (0.1,0.31) -- (0.2,0.23) -- (0.1,0.15);
\draw[ink] (0.27,0.13) -- (0.45,0.13);
`,
  ),
  block(
    'icon-magnifier',
    'Magnifier icon',
    'Icons and images',
    'search,retrieval,analysis,inspect',
    String.raw`
\draw[ink] (0.2,0.34) circle (0.18);
\draw[ink] (0.33,0.21) -- (0.52,0.02);
`,
  ),
];
