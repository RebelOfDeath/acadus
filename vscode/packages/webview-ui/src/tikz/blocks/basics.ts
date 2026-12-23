/** Groups, connectors, marks and the plain boxes: what figures of every field are made of. */
import { block } from './define';
import type { Block } from './types';

export const GROUPS: readonly Block[] = [
  block(
    'group-frame',
    'Group, title inside',
    'Groups',
    'frame,panel,container,stage,titled',
    String.raw`
\draw[frame] (0,0) rectangle (5.4,2.2);
\node[title, anchor=north west] at (0.15,2.1) {Stage title};
\node[module] (first) at (1.35,0.75) {Module A};
\node[module] (second) at (4.05,0.75) {Module B};
\draw[flow] (first) -- (second);
`,
  ),
  block(
    'group-border',
    'Group, title on border',
    'Groups',
    'frame,panel,container,stage,titled,dashed',
    String.raw`
\draw[phase] (0,0) rectangle (5.4,1.8);
\node[bordertitle, anchor=west] at (0.3,1.8) {Optional stage};
\node[module] (first) at (1.35,0.85) {Module A};
\node[module] (second) at (4.05,0.85) {Module B};
\draw[flow] (first) -- (second);
`,
  ),
  block(
    'group-header',
    'Group with header bar',
    'Groups',
    'frame,panel,container,titled,column',
    String.raw`
\path[header] (0,1.9) rectangle (3,2.45);
\node[title] at (1.5,2.175) {Component};
\draw[frame, sharp corners] (0,0) rectangle (3,2.45);
\node[module] (first) at (1.5,1.4) {Module A};
\node[module] (second) at (1.5,0.5) {Module B};
`,
  ),
  block(
    'divider',
    'Dashed divider',
    'Groups',
    'separator,split,phase boundary,line',
    String.raw`
\draw[divider] (0,0) -- (6,0);
\node[note, anchor=south west] at (0,0.08) {Training};
\node[note, anchor=north west] at (0,-0.08) {Inference};
`,
  ),
  block(
    'brace',
    'Labelled brace',
    'Groups',
    'curly brace,span,bracket,range',
    String.raw`
\draw[brace] (0,0) -- (3,0);
\node[note, anchor=north] at (1.5,-0.22) {$N$ tokens};
`,
  ),
  block(
    'legend',
    'Legend',
    'Groups',
    'key,colors,explanation',
    String.raw`
\draw[legendbox] (0,0) rectangle (2.6,1.6);
\node[mlp, swatch] at (0.4,1.25) {};
\node[note, anchor=west] at (0.75,1.25) {Feed-forward};
\node[attention, swatch] at (0.4,0.8) {};
\node[note, anchor=west] at (0.75,0.8) {Attention};
\draw[feedback] (0.2,0.35) -- (0.65,0.35);
\node[note, anchor=west] at (0.75,0.35) {Training only};
`,
  ),
];

export const CONNECTORS: readonly Block[] = [
  block(
    'elbow',
    'Elbow connector',
    'Connectors and marks',
    'right angle,orthogonal,arrow',
    String.raw`
\node[module] (source) at (0,1.2) {Source};
\node[module] (sink) at (3,0) {Target};
\draw[skip] (source) -| (sink);
`,
  ),
  block(
    'dashed-arrow',
    'Dashed feedback arrow',
    'Connectors and marks',
    'feedback,optional,offline,return',
    String.raw`
\node[module] (first) at (0,0) {Module};
\node[module] (second) at (3.2,0) {Module};
\draw[flow] (first) -- (second);
\draw[feedback] (second.south) -- ++(0,-0.6) -| (first.south);
\node[note, anchor=north] at (1.6,-1.05) {Feedback};
`,
  ),
  block(
    'curved-arrow',
    'Curved connector',
    'Connectors and marks',
    'bent,loop,return',
    String.raw`
\node[module] (first) at (0,0) {State};
\node[module] (second) at (3.2,0) {Action};
\draw[flow] (first) to[bend left=30] (second);
\draw[flow] (second) to[bend left=30] (first);
`,
  ),
  block(
    'block-arrow',
    'Block arrow between stages',
    'Connectors and marks',
    'wide arrow,thick,step',
    String.raw`
\node[module] (first) at (0,0) {Stage 1};
\node[blockarrow] at (1.55,0) {};
\node[module] (second) at (3.1,0) {Stage 2};
`,
  ),
  block(
    'badge',
    'Numbered step badge',
    'Connectors and marks',
    'number,circle,order,step',
    String.raw`
\node[module] (first) at (0,0) {Retrieve};
\node[module] (second) at (3,0) {Verify};
\draw[flow] (first) -- (second);
\node[badge] at (-1.05,0.375) {1};
\node[badge] at (1.95,0.375) {2};
`,
  ),
  block(
    'tick',
    'Tick mark',
    'Connectors and marks',
    'check,pass,correct,yes,verdict',
    String.raw`
\draw[yes] (0,0.1) -- (0.09,0) -- (0.27,0.24);
\node[note, anchor=west] at (0.38,0.11) {Correct};
`,
  ),
  block(
    'cross',
    'Cross mark',
    'Connectors and marks',
    'fail,wrong,no,verdict',
    String.raw`
\draw[no] (0,0) -- (0.22,0.22) (0,0.22) -- (0.22,0);
\node[note, anchor=west] at (0.38,0.11) {Wrong};
`,
  ),
];

export const BOXES: readonly Block[] = [
  block(
    'process',
    'Process box',
    'Boxes and data',
    'module,step,rectangle,layer,function',
    String.raw`
\node[module] (step) at (0,0) {Module};
`,
  ),
  block(
    'stack',
    'Stack of layers',
    'Boxes and data',
    'sheets,copies,repeated,heads,experts',
    String.raw`
\node[back] at (0.2,0.2) {};
\node[back] at (0.1,0.1) {};
\node[front] (copies) at (0,0) {Experts};
`,
  ),
  block(
    'layer-stack',
    'Layers in sequence',
    'Boxes and data',
    'layers,depth,sequential,network',
    String.raw`
\node[module] (layer1) at (0,0) {Layer 1};
\node[module] (layer2) at (0,1.15) {Layer 2};
\node[inner sep=1pt] (dots) at (0,2.3) {$\vdots$};
\node[module] (layerL) at (0,3.45) {Layer $L$};
\draw[flow] (layer1) -- (layer2);
\draw[flow] (layer2) -- (dots);
\draw[flow] (dots) -- (layerL);
`,
  ),
  block(
    'dataset',
    'Dataset',
    'Boxes and data',
    'database,corpus,cylinder,storage',
    String.raw`
\node[dataset] (data) at (0,0) {Data};
`,
  ),
  block(
    'graph',
    'Node and edge graph',
    'Boxes and data',
    'network,tree,vertices,edges,knowledge graph',
    String.raw`
\node[chosen] (a) at (0,0.8) {a};
\node[vertex] (b) at (1,1.5) {b};
\node[vertex] (c) at (1,0.1) {c};
\node[chosen] (d) at (2.1,0.8) {d};
\draw[link] (a) -- (b) -- (d) -- (c) -- (a);
\draw[link] (b) -- (c);
`,
  ),
  block(
    'token-grid',
    'Token or cell grid',
    'Boxes and data',
    'matrix,cells,mask,heatmap,cache',
    String.raw`
\node[cell] at (0,0.64) {};
\node[cell] at (0.32,0.64) {};
\node[cell] at (0.64,0.64) {};
\node[emptycell] at (0.96,0.64) {};
\node[cell] at (0,0.32) {};
\node[cell] at (0.32,0.32) {};
\node[emptycell] at (0.64,0.32) {};
\node[emptycell] at (0.96,0.32) {};
\node[cell] at (0,0) {};
\node[emptycell] at (0.32,0) {};
\node[emptycell] at (0.64,0) {};
\node[emptycell] at (0.96,0) {};
\node[note] at (0.48,-0.45) {Attention mask};
`,
  ),
];
