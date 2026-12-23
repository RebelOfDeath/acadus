/** Machine learning: trapezia, attention, tensors and graphical models. */
import { block } from './define';
import type { Block } from './types';

export const MACHINE_LEARNING: readonly Block[] = [
  block(
    'encoder',
    'Encoder',
    'Machine learning',
    'trapezium,trapezoid,compress,backbone',
    String.raw`
\node[encoder] (enc) at (0,0) {Encoder};
`,
  ),
  block(
    'decoder',
    'Decoder',
    'Machine learning',
    'trapezium,trapezoid,expand,generator',
    String.raw`
\node[decoder] (dec) at (0,0) {Decoder};
`,
  ),
  block(
    'attention',
    'Attention block',
    'Machine learning',
    'multi-head,self-attention,cross-attention,query,key,value',
    String.raw`
\node[attention] (att) at (0,0) {Multi-head attention};
\node[token] (q) at (-0.9,-1.15) {$Q$};
\node[token] (k) at (0,-1.15) {$K$};
\node[token] (v) at (0.9,-1.15) {$V$};
\draw[flow] (q) -- (-0.9,-0.38);
\draw[flow] (k) -- (att);
\draw[flow] (v) -- (0.9,-0.38);
\draw[flow] (att) -- (0,0.95);
`,
  ),
  block(
    'transformer',
    'Transformer block',
    'Machine learning',
    'attention,feed-forward,residual,add and norm,encoder layer',
    String.raw`
\node[attention] (mha) at (0,0) {Multi-head attention};
\node[norm] (norm1) at (0,0.85) {Add \& norm};
\node[mlp] (ffn) at (0,2.1) {Feed-forward};
\node[norm] (norm2) at (0,2.95) {Add \& norm};
\draw[flow] (0,-1.15) -- (mha);
\draw[wire] (mha) -- (norm1);
\draw[flow] (norm1) -- (ffn);
\draw[wire] (ffn) -- (norm2);
\draw[flow] (norm2) -- (0,3.85);
\draw[skip] (0,-0.75) -- (-2.1,-0.75) |- (norm1.west);
\draw[skip] (0,1.35) -- (-2.1,1.35) |- (norm2.west);
\draw[phase] (-2.35,-0.95) rectangle (1.95,3.4);
\node[note, anchor=west] at (2.05,1.35) {$\times N$};
`,
  ),
  block(
    'mlp',
    'Neural network',
    'Machine learning',
    'mlp,neurons,perceptron,fully connected,dense',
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
    'convolution',
    'Convolution',
    'Machine learning',
    'cnn,conv,kernel,filter,receptive field',
    String.raw`
\draw[faceside] (0,1.8) -- ++(0.25,0.2) -- ++(1.8,0) -- ++(0,-1.8) -- ++(-0.25,-0.2) -- ++(0,1.8) -- cycle;
\draw[face] (0,0) rectangle (1.8,1.8);
\draw[kernel] (0.35,0.9) rectangle (0.85,1.4);
\draw[faceside] (3.2,1.5) -- ++(0.5,0.4) -- ++(1.2,0) -- ++(0,-1.2) -- ++(-0.5,-0.4) -- ++(0,1.2) -- cycle;
\draw[face] (3.2,0.3) rectangle (4.4,1.5);
\draw[kernel] (3.5,0.9) rectangle (3.7,1.1);
\draw[guide] (0.85,1.4) -- (3.5,1.1);
\draw[guide] (0.85,0.9) -- (3.5,0.9);
\node[note] at (0.9,-0.35) {Input};
\node[note] at (3.8,-0.35) {Feature maps};
`,
  ),
  block(
    'feature-maps',
    'Feature map stack',
    'Machine learning',
    'channels,activations,3d,cnn',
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
    'Machine learning',
    'cuboid,3d,volume,representation',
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
    'Machine learning',
    'embedding,token row,sequence,words,vectors',
    String.raw`
\node[token] (t1) at (0,0) {The};
\node[token] (t2) at (0.95,0) {cat};
\node[token] (t3) at (1.9,0) {sat};
\node[cell] (e1) at (0,1.05) {};
\node[cell] at (0,1.37) {};
\node[cell] at (0,1.69) {};
\node[cell] (e2) at (0.95,1.05) {};
\node[cell] at (0.95,1.37) {};
\node[cell] at (0.95,1.69) {};
\node[cell] (e3) at (1.9,1.05) {};
\node[cell] at (1.9,1.37) {};
\node[cell] at (1.9,1.69) {};
\draw[flow] (t1) -- (e1);
\draw[flow] (t2) -- (e2);
\draw[flow] (t3) -- (e3);
`,
  ),
  block('add', 'Add', 'Machine learning', 'plus,sum,merge,operator', operator('add', '+')),
  block(
    'multiply',
    'Multiply',
    'Machine learning',
    'times,product,gate,hadamard,operator',
    operator('times', '\\times'),
  ),
  block(
    'concatenate',
    'Concatenate',
    'Machine learning',
    'concat,join,merge,operator',
    operator('concat', '\\Vert'),
  ),
  block(
    'residual',
    'Residual connection',
    'Machine learning',
    'skip connection,shortcut,resnet',
    String.raw`
\node[mlp] (fn) at (0,0) {Layer $f$};
\node[op] (sum) at (0,1.15) {$+$};
\draw[flow] (0,-1.15) -- (fn);
\draw[flow] (fn) -- (sum);
\draw[flow] (sum) -- (0,1.95);
\draw[skip] (0,-0.75) -- (1.6,-0.75) |- (sum.east);
`,
  ),
  block(
    'loss',
    'Loss node',
    'Machine learning',
    'objective,error,criterion,training',
    String.raw`
\node[module] (pred) at (0,1.8) {Prediction};
\node[module] (target) at (0,0) {Target};
\node[loss] (objective) at (2.2,0.9) {$\mathcal{L}$};
\draw[flow] (pred.east) -| (objective);
\draw[flow] (target.east) -| (objective);
`,
  ),
  block(
    'plate',
    'Plate notation',
    'Machine learning',
    'graphical model,bayesian,random variable,observed,latent',
    String.raw`
\node[randomvar] (theta) at (0,0) {$\theta$};
\node[randomvar] (z) at (2,0) {$z_n$};
\node[observed] (x) at (3.6,0) {$x_n$};
\draw[flow] (theta) -- (z);
\draw[flow] (z) -- (x);
\draw[plate] (1.35,-0.85) rectangle (4.3,0.7);
\node[note] at (4.05,-0.65) {$N$};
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
