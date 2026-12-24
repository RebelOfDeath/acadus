/** Data and results as small drawings. The shapes are schematic: none of them has a scale or a real value. */
import { block } from './define';
import type { Block } from './types';

export const DATA: readonly Block[] = [
  block(
    'data-table',
    'Data table',
    'Data and results',
    'rows,columns,features,records,csv,samples',
    String.raw`
\node[tablehead] at (0,1.2) {$x_1$};
\node[tablehead] at (0.8,1.2) {$x_2$};
\node[tablehead] at (1.6,1.2) {$y$};
\node[tablecell] at (0,0.8) {};
\node[tablecell] at (0.8,0.8) {};
\node[tablecell] at (1.6,0.8) {};
\node[tablecell] at (0,0.4) {};
\node[tablecell] at (0.8,0.4) {};
\node[tablecell] at (1.6,0.4) {};
\node[tablecell] at (0,0) {};
\node[tablecell] at (0.8,0) {};
\node[tablecell] at (1.6,0) {};
`,
  ),
  block(
    'data-split',
    'Data split',
    'Data and results',
    'train,test,validation,holdout,partition,bar',
    String.raw`
\draw[bar] (0,0) rectangle (2.8,0.55);
\draw[barother] (2.8,0) rectangle (4,0.55);
\node[note] at (1.4,0.275) {Train};
\node[note] at (3.4,0.275) {Test};
`,
  ),
  block(
    'scatter',
    'Points in classes',
    'Data and results',
    'scatter plot,clusters,classification,embedding space,decision boundary',
    String.raw`
\draw[axis] (0,0) -- (2.5,0);
\draw[axis] (0,0) -- (0,2);
\node[point] at (0.4,1.45) {};
\node[point] at (0.7,1.7) {};
\node[point] at (0.85,1.3) {};
\node[point] at (0.5,1.05) {};
\node[pointother] at (1.45,0.75) {};
\node[pointother] at (1.75,0.45) {};
\node[pointother] at (2.05,0.8) {};
\node[pointother] at (1.8,1.05) {};
\draw[divider] (0.35,0.25) -- (2.05,1.85);
`,
  ),
  block(
    'bar-chart',
    'Bar chart',
    'Data and results',
    'plot,results,comparison,metrics,scores',
    String.raw`
\draw[bar] (0.3,0) rectangle (0.7,0.8);
\draw[bar] (0.95,0) rectangle (1.35,1.15);
\draw[barother] (1.6,0) rectangle (2,1.6);
\draw[axis] (0,0) -- (2.4,0);
\draw[axis] (0,0) -- (0,2);
`,
  ),
  block(
    'training-curve',
    'Training curve',
    'Data and results',
    'plot,line chart,loss curve,epochs,convergence',
    String.raw`
\draw[axis] (0,0) -- (2.6,0);
\draw[axis] (0,0) -- (0,1.9);
\draw[curve] (0.15,1.6) .. controls (0.45,0.5) and (1,0.35) .. (2.3,0.25);
\draw[curveother] (0.15,1.7) .. controls (0.5,0.8) and (1.1,0.6) .. (2.3,0.65);
\node[note] at (1.3,-0.25) {Epoch};
\node[note, rotate=90] at (-0.25,0.95) {Loss};
`,
  ),
  block(
    'search-grid',
    'Search grid with the chosen cell',
    'Data and results',
    'grid search,hyperparameters,heatmap,sweep,best',
    String.raw`
\node[heatlow] at (0,0.8) {};
\node[heatmid] at (0.4,0.8) {};
\node[heatlow] at (0.8,0.8) {};
\node[heatmid] at (0,0.4) {};
\node[heathigh] at (0.4,0.4) {};
\node[heatmid] at (0.8,0.4) {};
\node[heatlow] at (0,0) {};
\node[heatmid] at (0.4,0) {};
\node[heatlow] at (0.8,0) {};
\draw[focus] (0.2,0.2) rectangle (0.6,0.6);
\node[note] at (0.4,-0.45) {Learning rate};
\node[note, rotate=90] at (-0.45,0.4) {Width};
`,
  ),
  block(
    'confusion-matrix',
    'Confusion matrix',
    'Data and results',
    'classification,errors,heatmap,evaluation',
    String.raw`
\node[heathigh] at (0,0.8) {};
\node[heatlow] at (0.4,0.8) {};
\node[heatlow] at (0.8,0.8) {};
\node[heatlow] at (0,0.4) {};
\node[heathigh] at (0.4,0.4) {};
\node[heatmid] at (0.8,0.4) {};
\node[heatlow] at (0,0) {};
\node[heatmid] at (0.4,0) {};
\node[heathigh] at (0.8,0) {};
\node[note] at (0.4,-0.4) {Predicted};
\node[note, rotate=90] at (-0.4,0.4) {True};
`,
  ),
  block(
    'distribution',
    'Distribution',
    'Data and results',
    'gaussian,density,normal,probability,normalize',
    String.raw`
\draw[axis] (0,0) -- (2.6,0);
\draw[curve] (0.15,0.05) .. controls (0.9,0.05) and (0.85,1.4) .. (1.25,1.4) .. controls (1.65,1.4) and (1.6,0.05) .. (2.35,0.05);
\draw[divider] (1.25,0) -- (1.25,1.4);
`,
  ),
  block(
    'small-network',
    'Small neural network',
    'Machine learning',
    'mlp,model,compact,neurons,icon',
    String.raw`
\node[unit] (a1) at (0,0.8) {};
\node[unit] (a2) at (0,0.4) {};
\node[unit] (b1) at (0.7,1) {};
\node[unit] (b2) at (0.7,0.6) {};
\node[unit] (b3) at (0.7,0.2) {};
\node[unit] (c1) at (1.4,0.8) {};
\node[unit] (c2) at (1.4,0.4) {};
\path[link] (a1) edge (b1) edge (b2) edge (b3);
\path[link] (a2) edge (b1) edge (b2) edge (b3);
\path[link] (c1) edge (b1) edge (b2) edge (b3);
\path[link] (c2) edge (b1) edge (b2) edge (b3);
`,
  ),
  block(
    'icon-model',
    'Language model icon',
    'Icons and images',
    'robot,llm,agent,assistant,bot',
    String.raw`
\draw[ink, fill=white] (0,0) rectangle (0.8,0.6);
\draw[ink] (0.4,0.6) -- (0.4,0.8);
\fill[glyph] (0.4,0.85) circle (0.06);
\fill[glyph] (0.24,0.36) circle (0.06);
\fill[glyph] (0.56,0.36) circle (0.06);
\draw[ink] (0.26,0.15) -- (0.54,0.15);
`,
  ),
  block(
    'icon-repository',
    'Repository icon',
    'Icons and images',
    'git,branch,version control,codebase,commits',
    String.raw`
\draw[ink] (0,0) -- (0,0.9);
\draw[ink] (0,0.25) .. controls (0,0.5) and (0.5,0.4) .. (0.5,0.7);
\draw[ink, fill=white] (0,0) circle (0.09);
\draw[ink, fill=white] (0,0.9) circle (0.09);
\draw[ink, fill=white] (0.5,0.75) circle (0.09);
`,
  ),
];
