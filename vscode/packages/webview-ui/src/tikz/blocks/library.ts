import { STYLES, type StyleName } from './styles';
import type { Block, BlockCategory } from './types';

function block(
  id: string,
  name: string,
  category: BlockCategory,
  keywords: string,
  libraries: readonly string[],
  styles: readonly StyleName[],
  statements: string,
): Block {
  return {
    id,
    name,
    category,
    keywords: keywords.split(','),
    libraries,
    styles: Object.fromEntries(styles.map((style) => [style, STYLES[style]])),
    statements: statements.replace(/^\n/, '').trimEnd(),
  };
}

const ARROWS = ['arrows.meta'];
const PLACED = ['arrows.meta', 'positioning'];

export const BLOCKS: readonly Block[] = [
  block(
    'process',
    'Process box',
    'Modules',
    'module,step,rectangle,layer,function',
    [],
    ['module'],
    String.raw`
\node[module] (step) at (0,0) {Module};
`,
  ),
  block(
    'encoder',
    'Encoder',
    'Modules',
    'trapezium,trapezoid,compress,backbone',
    ['shapes.geometric'],
    ['encoder'],
    String.raw`
\node[encoder] (enc) at (0,0) {Encoder};
`,
  ),
  block(
    'decoder',
    'Decoder',
    'Modules',
    'trapezium,trapezoid,expand,generator',
    ['shapes.geometric'],
    ['decoder'],
    String.raw`
\node[decoder] (dec) at (0,0) {Decoder};
`,
  ),
  block(
    'layer-stack',
    'Layer stack',
    'Modules',
    'layers,depth,sequential,network',
    PLACED,
    ['module', 'flow'],
    String.raw`
\node[module] (layer1) at (0,0) {Layer 1};
\node[module] (layer2) [above=4mm of layer1] {Layer 2};
\node[inner sep=1pt] (dots) [above=4mm of layer2] {$\vdots$};
\node[module] (layerL) [above=4mm of dots] {Layer $L$};
\draw[flow] (layer1) -- (layer2);
\draw[flow] (layer2) -- (dots);
\draw[flow] (dots) -- (layerL);
`,
  ),
  block(
    'convolution',
    'Convolution block',
    'Modules',
    'cnn,conv,kernel,filter,receptive field',
    [],
    ['face', 'faceside', 'kernel', 'note'],
    String.raw`
% input with the kernel on it
\draw[faceside] (0,1.8) -- ++(0.25,0.2) -- ++(1.8,0) -- ++(0,-1.8) -- ++(-0.25,-0.2) -- ++(0,1.8) -- cycle;
\draw[face] (0,0) rectangle (1.8,1.8);
\draw[kernel] (0.35,0.9) rectangle (0.85,1.4);
% output feature maps
\draw[faceside] (3.2,1.5) -- ++(0.5,0.4) -- ++(1.2,0) -- ++(0,-1.2) -- ++(-0.5,-0.4) -- ++(0,1.2) -- cycle;
\draw[face] (3.2,0.3) rectangle (4.4,1.5);
\draw[kernel] (3.5,0.9) rectangle (3.7,1.1);
\draw[densely dashed, draw=orange!60!black] (0.85,1.4) -- (3.5,1.1);
\draw[densely dashed, draw=orange!60!black] (0.85,0.9) -- (3.5,0.9);
\node[note] at (0.9,-0.35) {Input};
\node[note] at (3.8,-0.35) {Feature maps};
`,
  ),
  block(
    'attention',
    'Attention block',
    'Modules',
    'multi-head,self-attention,cross-attention,query,key,value',
    ['arrows.meta', 'calc'],
    ['attention', 'token', 'flow'],
    String.raw`
\node[attention] (att) at (0,0) {Multi-head attention};
\node[token] (q) at (-0.9,-1.1) {$Q$};
\node[token] (k) at (0,-1.1) {$K$};
\node[token] (v) at (0.9,-1.1) {$V$};
\draw[flow] (q) -- ($(att.south)+(-0.9,0)$);
\draw[flow] (k) -- (att);
\draw[flow] (v) -- ($(att.south)+(0.9,0)$);
\draw[flow] (att) -- (0,0.9);
`,
  ),
  block(
    'transformer',
    'Transformer block',
    'Modules',
    'attention,feed-forward,residual,add and norm,encoder layer',
    ['arrows.meta', 'positioning', 'calc', 'fit'],
    ['attention', 'mlp', 'norm', 'frame', 'note', 'flow', 'skip'],
    String.raw`
\node[attention] (mha) at (0,0) {Multi-head attention};
\node[norm] (norm1) [above=2mm of mha] {Add \& norm};
\node[mlp] (ffn) [above=7mm of norm1] {Feed-forward};
\node[norm] (norm2) [above=2mm of ffn] {Add \& norm};
\coordinate (in) at ($(mha.south)+(0,-0.7)$);
\coordinate (out) at ($(norm2.north)+(0,0.6)$);
\draw[flow] (in) -- (mha);
\draw (mha) -- (norm1);
\draw[flow] (norm1) -- (ffn);
\draw (ffn) -- (norm2);
\draw[flow] (norm2) -- (out);
% residual connections
\coordinate (tap1) at ($(in)!0.6!(mha.south)$);
\coordinate (tap2) at ($(norm1.north)!0.5!(ffn.south)$);
\draw[skip] (tap1) -- ++(-1.65,0) |- (norm1.west);
\draw[skip] (tap2) -- ++(-1.65,0) |- (norm2.west);
\coordinate (margin) at ($(tap1)+(-1.65,0)$);
\node[frame, fit=(margin) (tap1) (mha) (norm2)] (repeat) {};
\node[note, anchor=west] at ($(repeat.east)+(0.1,0)$) {$\times N$};
`,
  ),
  block(
    'mlp',
    'Neural network',
    'Diagrams',
    'mlp,neurons,perceptron,fully connected,dense',
    [],
    ['neuron', 'link', 'note'],
    String.raw`
\node[neuron] (x1) at (0,1.75) {};
\node[neuron] (x2) at (0,1.05) {};
\node[neuron] (x3) at (0,0.35) {};
\node[neuron] (h1) at (1.5,2.1) {};
\node[neuron] (h2) at (1.5,1.4) {};
\node[neuron] (h3) at (1.5,0.7) {};
\node[neuron] (h4) at (1.5,0) {};
\node[neuron] (y1) at (3,1.4) {};
\node[neuron] (y2) at (3,0.7) {};
\path[link] (x1) edge (h1) edge (h2) edge (h3) edge (h4);
\path[link] (x2) edge (h1) edge (h2) edge (h3) edge (h4);
\path[link] (x3) edge (h1) edge (h2) edge (h3) edge (h4);
\path[link] (y1) edge (h1) edge (h2) edge (h3) edge (h4);
\path[link] (y2) edge (h1) edge (h2) edge (h3) edge (h4);
\node[note] at (0,-0.55) {Input};
\node[note] at (1.5,-0.55) {Hidden};
\node[note] at (3,-0.55) {Output};
`,
  ),
  block(
    'feature-maps',
    'Feature map stack',
    'Data',
    'channels,activations,3d,cnn',
    [],
    ['face', 'note'],
    String.raw`
\draw[face] (0.54,0.54) rectangle ++(1.4,1.4);
\draw[face] (0.36,0.36) rectangle ++(1.4,1.4);
\draw[face] (0.18,0.18) rectangle ++(1.4,1.4);
\draw[face] (0,0) rectangle ++(1.4,1.4);
\node[note] at (0.97,-0.35) {$64\times32\times32$};
`,
  ),
  block(
    'tensor',
    'Tensor',
    'Data',
    'cuboid,3d,volume,representation',
    [],
    ['face', 'faceside', 'note'],
    String.raw`
\draw[face] (0,0) rectangle (0.8,1.8);
\draw[faceside] (0,1.8) -- ++(0.45,0.35) -- ++(0.8,0) -- ++(-0.45,-0.35) -- cycle;
\draw[faceside] (0.8,0) -- ++(0.45,0.35) -- ++(0,1.8) -- ++(-0.45,-0.35) -- cycle;
\node[note] at (0.6,-0.35) {$C\times H\times W$};
`,
  ),
  block(
    'tokens',
    'Token embeddings',
    'Data',
    'embedding,token row,sequence,words,vectors',
    ARROWS,
    ['token', 'cell', 'flow'],
    String.raw`
\node[token] (t1) at (0,0) {The};
\node[token] (t2) at (0.95,0) {cat};
\node[token] (t3) at (1.9,0) {sat};
\node[token] (t4) at (2.85,0) {down};
\draw[cell] (-0.15,0.8) rectangle ++(0.3,1.2) ++(-0.3,-0.3) -- ++(0.3,0) ++(-0.3,-0.3) -- ++(0.3,0) ++(-0.3,-0.3) -- ++(0.3,0);
\draw[cell] (0.8,0.8) rectangle ++(0.3,1.2) ++(-0.3,-0.3) -- ++(0.3,0) ++(-0.3,-0.3) -- ++(0.3,0) ++(-0.3,-0.3) -- ++(0.3,0);
\draw[cell] (1.75,0.8) rectangle ++(0.3,1.2) ++(-0.3,-0.3) -- ++(0.3,0) ++(-0.3,-0.3) -- ++(0.3,0) ++(-0.3,-0.3) -- ++(0.3,0);
\draw[cell] (2.7,0.8) rectangle ++(0.3,1.2) ++(-0.3,-0.3) -- ++(0.3,0) ++(-0.3,-0.3) -- ++(0.3,0) ++(-0.3,-0.3) -- ++(0.3,0);
\draw[flow] (t1) -- (0,0.8);
\draw[flow] (t2) -- (0.95,0.8);
\draw[flow] (t3) -- (1.9,0.8);
\draw[flow] (t4) -- (2.85,0.8);
`,
  ),
  block(
    'dataset',
    'Dataset',
    'Data',
    'database,corpus,cylinder,storage',
    ['shapes.geometric'],
    ['dataset'],
    String.raw`
\node[dataset] (data) at (0,0) {Data};
`,
  ),
  block(
    'image-frame',
    'Image placeholder',
    'Data',
    'picture,photo,frame,input image',
    [],
    ['image', 'note'],
    String.raw`
\node[image] (img) at (0,0) {};
\fill[black!30] (-0.95,-0.65) -- (-0.4,0.1) -- (-0.02,-0.35) -- (0.3,-0.05) -- (0.85,-0.65) -- cycle;
\fill[black!30] (0.6,0.45) circle (0.17);
\node[note, anchor=north] at (0,-1) {Image};
`,
  ),
  block('add', 'Add', 'Operators', 'plus,sum,merge', ARROWS, ['op', 'flow'], operator('add', '+')),
  block(
    'multiply',
    'Multiply',
    'Operators',
    'times,product,gate,hadamard',
    ARROWS,
    ['op', 'flow'],
    operator('times', '\\times'),
  ),
  block(
    'concatenate',
    'Concatenate',
    'Operators',
    'concat,join,merge',
    ARROWS,
    ['op', 'flow'],
    operator('concat', '\\Vert'),
  ),
  block(
    'residual',
    'Residual connection',
    'Operators',
    'skip connection,shortcut,resnet',
    ['arrows.meta', 'positioning', 'calc'],
    ['mlp', 'op', 'flow', 'skip'],
    String.raw`
\node[mlp] (fn) at (0,0) {Layer $f$};
\node[op] (sum) [above=4mm of fn] {$+$};
\coordinate (resin) at ($(fn.south)+(0,-0.7)$);
\coordinate (resout) at ($(sum.north)+(0,0.5)$);
\draw[flow] (resin) -- (fn);
\draw[flow] (fn) -- (sum);
\draw[flow] (sum) -- (resout);
\coordinate (branch) at ($(resin)!0.5!(fn.south)$);
\draw[skip] (branch) -- ++(1.7,0) |- (sum.east);
`,
  ),
  block(
    'loss',
    'Loss node',
    'Operators',
    'objective,error,criterion,training',
    ['arrows.meta', 'positioning', 'calc'],
    ['module', 'loss', 'flow'],
    String.raw`
\node[module] (pred) at (0,0) {Prediction};
\node[module] (target) [below=4mm of pred] {Target};
\node[loss] (objective) at ($(pred.east)!0.5!(target.east)+(1.2,0)$) {$\mathcal{L}$};
\draw[flow] (pred.east) -| (objective);
\draw[flow] (target.east) -| (objective);
`,
  ),
  block(
    'plate',
    'Plate notation',
    'Diagrams',
    'graphical model,bayesian,random variable,observed,latent',
    ['arrows.meta', 'positioning', 'fit'],
    ['randomvar', 'observed', 'plate', 'note', 'flow'],
    String.raw`
\node[randomvar] (theta) at (0,0) {$\theta$};
\node[randomvar] (z) [right=12mm of theta] {$z_n$};
\node[observed] (x) [right=9mm of z] {$x_n$};
\draw[flow] (theta) -- (z);
\draw[flow] (z) -- (x);
\node[plate, fit=(z) (x)] (nplate) {};
\node[note, anchor=south east] at (nplate.south east) {$N$};
`,
  ),
  block(
    'group-frame',
    'Group frame',
    'Annotation',
    'container,box around,title,stage,fit',
    ['arrows.meta', 'positioning', 'fit'],
    ['module', 'frame', 'title', 'flow'],
    String.raw`
\node[module] (first) at (0,0) {Module A};
\node[module] (second) [right=7mm of first] {Module B};
\draw[flow] (first) -- (second);
\node[frame, fit=(first) (second)] (group) {};
\node[title, anchor=south west] at (group.north west) {Stage title};
`,
  ),
  block(
    'legend',
    'Legend',
    'Annotation',
    'key,colors,explanation',
    ['positioning', 'fit'],
    ['mlp', 'attention', 'norm', 'note', 'swatch'],
    String.raw`
\node[mlp, swatch] (key1) at (0,0) {};
\node[attention, swatch] (key2) [below=2mm of key1] {};
\node[norm, swatch] (key3) [below=2mm of key2] {};
\node[note] (label1) [right=1.5mm of key1] {Feed-forward};
\node[note] (label2) [right=1.5mm of key2] {Attention};
\node[note] (label3) [right=1.5mm of key3] {Normalization};
\node[draw=black!35, line width=0.4pt, inner sep=2mm, fit=(key1) (key3) (label1) (label3)] (legend) {};
`,
  ),
  block(
    'brace',
    'Labelled brace',
    'Annotation',
    'curly brace,span,bracket,range',
    ['decorations.pathreplacing'],
    ['brace', 'note'],
    String.raw`
\draw[brace] (0,0) -- (3,0);
\node[note, anchor=north] at (1.5,-0.22) {$N$ tokens};
`,
  ),
  block(
    'figure-encoder-decoder',
    'Encoder and decoder figure',
    'Figures',
    'starter,autoencoder,template,latent',
    ['arrows.meta', 'positioning', 'shapes.geometric'],
    ['module', 'encoder', 'decoder', 'loss', 'flow', 'skip'],
    String.raw`
\node[module] (input) at (0,0) {Input $x$};
\node[encoder] (enc) [right=6mm of input] {Encoder\\$f_\theta$};
\node[module, minimum width=9mm] (latent) [right=6mm of enc] {$z$};
\node[decoder] (dec) [right=6mm of latent] {Decoder\\$g_\phi$};
\node[module] (output) [right=6mm of dec] {Output $\hat{x}$};
\draw[flow] (input) -- (enc);
\draw[flow] (enc) -- (latent);
\draw[flow] (latent) -- (dec);
\draw[flow] (dec) -- (output);
\node[loss] (recon) [below=10mm of latent] {$\mathcal{L}$};
\draw[skip, densely dashed] (input) |- (recon);
\draw[skip, densely dashed] (output) |- (recon);
`,
  ),
  block(
    'figure-transformer',
    'Transformer pipeline figure',
    'Figures',
    'starter,language model,llm,template',
    ['arrows.meta', 'positioning', 'calc', 'fit'],
    ['module', 'token', 'attention', 'mlp', 'norm', 'op', 'frame', 'note', 'flow', 'skip'],
    String.raw`
\node[module] (tokens) at (0,0) {Input tokens};
\node[token, minimum width=26mm] (embed) [above=5mm of tokens] {Embedding};
\node[op] (addpos) [above=4mm of embed] {$+$};
\node[note] (pos) [right=8mm of addpos] {Positions};
\node[attention] (mha) [above=9mm of addpos] {Masked attention};
\node[norm] (norm1) [above=2mm of mha] {Add \& norm};
\node[mlp] (ffn) [above=7mm of norm1] {Feed-forward};
\node[norm] (norm2) [above=2mm of ffn] {Add \& norm};
\node[module] (head) [above=9mm of norm2] {Linear and softmax};
\node (probs) [above=5mm of head] {Next token};
\draw[flow] (tokens) -- (embed);
\draw[flow] (embed) -- (addpos);
\draw[flow] (pos) -- (addpos);
\draw[flow] (addpos) -- (mha);
\draw (mha) -- (norm1);
\draw[flow] (norm1) -- (ffn);
\draw (ffn) -- (norm2);
\draw[flow] (norm2) -- (head);
\draw[flow] (head) -- (probs);
\coordinate (tap1) at ($(mha.south)+(0,-0.3)$);
\coordinate (tap2) at ($(norm1.north)!0.5!(ffn.south)$);
\draw[skip] (tap1) -- ++(-1.65,0) |- (norm1.west);
\draw[skip] (tap2) -- ++(-1.65,0) |- (norm2.west);
\coordinate (margin) at ($(tap1)+(-1.65,0)$);
\node[frame, fit=(margin) (tap1) (mha) (norm2)] (repeat) {};
\node[note, anchor=west] at ($(repeat.east)+(0.1,0)$) {$\times N$};
`,
  ),
  block(
    'figure-overview',
    'Method overview figure',
    'Figures',
    'starter,pipeline,two column,full width,system,template',
    ['arrows.meta', 'positioning', 'shapes.geometric', 'fit', 'calc', 'decorations.pathreplacing'],
    [
      'module',
      'encoder',
      'decoder',
      'attention',
      'dataset',
      'loss',
      'frame',
      'title',
      'note',
      'flow',
      'brace',
    ],
    String.raw`
% data
\node[dataset] (corpus) at (0,0.75) {Corpus};
\node[module] (prepare) at (0,-0.75) {Preprocess};
\draw[flow] (corpus) -- (prepare);
% model
\node[encoder] (enc) at (3.4,0) {Encoder};
\node[attention] (fusion) at (6.5,0) {Cross-attention};
\node[decoder] (dec) at (9.6,0) {Decoder};
\node[module] (query) at (6.5,-1.2) {Query};
\draw[flow] (enc) -- (fusion);
\draw[flow] (fusion) -- (dec);
\draw[flow] (query) -- (fusion);
% evaluation
\node[loss] (objective) at (12.9,0.75) {$\mathcal{L}$};
\node[module] (metrics) at (12.9,-0.75) {Metrics};
\draw[flow] (prepare.east) -- ++(0.5,0) |- (enc);
\draw[flow] (dec.east) -- ++(0.6,0) |- (objective);
\draw[flow] (dec.east) -- ++(0.6,0) |- (metrics);
% frames of equal height
\coordinate (datatop) at (0,1.6);
\coordinate (databottom) at (0,-1.6);
\coordinate (modeltop) at (6.5,1.6);
\coordinate (modelbottom) at (6.5,-1.6);
\coordinate (evaltop) at (12.9,1.6);
\coordinate (evalbottom) at (12.9,-1.6);
\node[frame, fit=(datatop) (databottom) (corpus) (prepare)] (dataframe) {};
\node[frame, fit=(modeltop) (modelbottom) (enc) (dec)] (modelframe) {};
\node[frame, fit=(evaltop) (evalbottom) (objective) (metrics)] (evalframe) {};
\node[title, anchor=south] at (dataframe.north) {Data};
\node[title, anchor=south] at (modelframe.north) {Model};
\node[title, anchor=south] at (evalframe.north) {Evaluation};
\draw[brace] ($(modelframe.south west)+(0,-0.1)$) -- ($(modelframe.south east)+(0,-0.1)$);
\node[note, anchor=north] at ($(modelframe.south)+(0,-0.32)$) {Trained end to end};
`,
  ),
];

/** An operator in a small circle with its two inputs and its output. */
function operator(name: string, symbol: string): string {
  return String.raw`
\node[op] (${name}) at (0,0) {$${symbol}$};
\draw[flow] (-1,0) -- (${name});
\draw[flow] (0,-1) -- (${name});
\draw[flow] (${name}) -- (1,0);
`;
}
