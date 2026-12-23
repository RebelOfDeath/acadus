/**
 * Starter figures after the common layouts of the survey, drawn at their final size: a 13.9 cm text block
 * (NeurIPS, ICLR, FSE) or an 8.25 cm column (ICML, ICSE). Add further ones to this list.
 */
import { starter } from './define';
import type { Block } from './types';

export const STARTERS: readonly Block[] = [
  starter(
    'figure-stages',
    'Method overview in stages',
    'pipeline,system,full width,overview',
    13.9,
    String.raw`
% four stage bands
\draw[band] (0,0) rectangle (2.8,3.7);
\draw[band] (3.6,0) rectangle (6.4,3.7);
\draw[band] (7.2,0) rectangle (10,3.7);
\draw[band] (10.8,0) rectangle (13.6,3.7);
\node[title] at (1.4,3.35) {Data};
\node[title] at (5,3.35) {Encoding};
\node[title] at (8.6,3.35) {Generation};
\node[title] at (12.2,3.35) {Evaluation};
\node[dataset] (corpus) at (1.4,2.25) {Corpus};
\node[module] (prepare) at (1.4,0.75) {Preprocess};
\node[encoder] (enc) at (5,1.6) {Encoder};
\node[decoder] (dec) at (8.6,1.6) {Decoder};
\node[loss] (objective) at (12.2,2.25) {$\mathcal{L}$};
\node[module] (metrics) at (12.2,0.75) {Metrics};
\draw[flow] (corpus) -- (prepare);
\node[blockarrow] at (3.2,1.6) {};
\node[blockarrow] at (6.8,1.6) {};
\node[blockarrow] at (10.4,1.6) {};
`,
  ),
  starter(
    'figure-contrast',
    'Existing and proposed approach',
    'comparison,contrast,baseline,ours,rows',
    13.9,
    String.raw`
\node[title, anchor=west] at (0,1.7) {Existing};
\node[title, anchor=west] at (0,0) {Ours};
\draw[divider] (4.2,0.85) -- (13,0.85);
\node[module] (input) at (2.55,0.85) {Input};
\node[module] (retrieve1) at (5.7,1.7) {Retrieve};
\node[module] (answer1) at (8.8,1.7) {Generate};
\node[module] (output1) at (11.9,1.7) {Answer};
\node[module] (retrieve2) at (5.7,0) {Retrieve};
\node[attention] (verify) at (8.8,0) {Verify};
\node[module] (output2) at (11.9,0) {Answer};
\draw[wire] (input.east) -- (3.9,0.85);
\draw[skip] (3.9,0.85) |- (retrieve1.west);
\draw[skip] (3.9,0.85) |- (retrieve2.west);
\draw[flow] (retrieve1) -- (answer1);
\draw[flow] (answer1) -- (output1);
\draw[flow] (retrieve2) -- (verify);
\draw[flow] (verify) -- (output2);
\draw[yes] (13.15,0) -- (13.24,-0.09) -- (13.42,0.15);
\draw[no] (13.17,1.59) -- (13.39,1.81) (13.17,1.81) -- (13.39,1.59);
`,
  ),
  starter(
    'figure-zoom',
    'Overview with a zoomed module',
    'panels,encoder,decoder,autoencoder,detail',
    13.9,
    String.raw`
% (a) overview
\draw[frame] (0,0) rectangle (8,3.9);
\node[title, anchor=north west] at (0.15,3.8) {(a) Overview};
\node[latent] (input) at (0.75,1.7) {$x$};
\node[encoder] (enc) at (2.35,1.7) {Enc.};
\node[latent] (code) at (3.95,1.7) {$z$};
\node[decoder] (dec) at (5.55,1.7) {Dec.};
\node[latent] (output) at (7.15,1.7) {$\hat{x}$};
\draw[flow] (input) -- (enc);
\draw[flow] (enc) -- (code);
\draw[flow] (code) -- (dec);
\draw[flow] (dec) -- (output);
% (b) zoomed module
\draw[phase] (9,0) rectangle (13.8,3.9);
\node[title, anchor=north west] at (9.15,3.8) {(b) Encoder layer};
\node[attention] (att) at (11.4,0.85) {Self-attention};
\node[norm] (norm1) at (11.4,1.7) {Add \& norm};
\node[mlp] (ffn) at (11.4,2.55) {Feed-forward};
\draw[flow] (11.4,0.12) -- (att);
\draw[wire] (att) -- (norm1);
\draw[flow] (norm1) -- (ffn);
\draw[guide] (2.95,2.2) -- (9,3.75);
\draw[guide] (2.95,1.2) -- (9,0.15);
`,
  ),
  starter(
    'figure-loop',
    'Agent loop, one column',
    'agent,llm,environment,tools,feedback,narrow',
    8.25,
    String.raw`
\node[artifact] (task) at (0,4.3) {Task};
\node[agent] (model) at (0,2.6) {Agent};
\node[artifact] (tools) at (4.6,2.6) {Tools};
\node[artifact] (repo) at (4.6,0.6) {Repository};
\draw[flow] (task) -- node[edgelabel, right] {describe} (model);
\draw[flow] (model) -- node[edgelabel, above] {call} (tools);
\draw[flow] (tools) -- node[edgelabel, right] {run} (repo);
\draw[feedback] (repo) -| (model);
\node[edgelabel, anchor=south] at (1.7,0.6) {observation};
`,
  ),
  starter(
    'figure-protocol',
    'Study protocol',
    'empirical,method,data collection,phases,filtering',
    13.9,
    String.raw`
\node[title, anchor=west] at (0,2.8) {Collect};
\node[title, anchor=west] at (0,0.9) {Analyze};
\draw[divider] (0,1.85) -- (13.7,1.85);
\node[artifact] (search) at (3.3,2.8) {Search\\$n = 3{,}102$};
\node[artifact] (dedup) at (6.4,2.8) {Deduplicate\\$n = 2{,}480$};
\node[artifact] (filter) at (9.5,2.8) {Filter\\$n = 412$};
\node[artifact] (sample) at (12.6,2.8) {Sample\\$n = 200$};
\node[artifact] (label) at (3.3,0.9) {Label};
\node[artifact] (agree) at (6.4,0.9) {Agreement\\$\kappa = 0.81$};
\node[artifact] (themes) at (9.5,0.9) {Themes};
\node[artifact] (answers) at (12.6,0.9) {Answers};
\draw[flow] (search) -- (dedup);
\draw[flow] (dedup) -- (filter);
\draw[flow] (filter) -- (sample);
\draw[skip] (sample.south) -- (12.6,1.65) -| (label.north);
\draw[flow] (label) -- (agree);
\draw[flow] (agree) -- (themes);
\draw[flow] (themes) -- (answers);
\node[badge] at (2.25,3.22) {1};
\node[badge] at (2.25,1.32) {2};
`,
  ),
  starter(
    'figure-taxonomy',
    'Taxonomy in columns',
    'categories,classification,findings,shares',
    13.9,
    String.raw`
\path[header] (0,2.2) rectangle (3.3,3);
\path[header] (3.5,2.2) rectangle (6.8,3);
\path[header] (7,2.2) rectangle (10.3,3);
\path[header] (10.5,2.2) rectangle (13.8,3);
\node[title, align=center] at (1.65,2.6) {Logic\\41\%};
\node[title, align=center] at (5.15,2.6) {Interface\\27\%};
\node[title, align=center] at (8.65,2.6) {Data\\19\%};
\node[title, align=center] at (12.15,2.6) {Environment\\13\%};
\node[artifact, minimum width=3.3cm] at (1.65,1.72) {Wrong condition};
\node[artifact, minimum width=3.3cm] at (1.65,0.86) {Missing case};
\node[artifact, minimum width=3.3cm] at (1.65,0) {Wrong order};
\node[artifact, minimum width=3.3cm] at (5.15,1.72) {Wrong argument};
\node[artifact, minimum width=3.3cm] at (5.15,0.86) {Changed signature};
\node[artifact, minimum width=3.3cm] at (8.65,1.72) {Wrong type};
\node[artifact, minimum width=3.3cm] at (8.65,0.86) {Empty value};
\node[artifact, minimum width=3.3cm] at (12.15,1.72) {Version conflict};
`,
  ),
  starter(
    'figure-example',
    'Worked example in columns',
    'example,comparison,code,patch,baselines',
    13.9,
    String.raw`
\node[title] at (2.2,2.1) {Original};
\node[title] at (6.9,2.1) {Baseline};
\node[title] at (11.6,2.1) {Ours};
\node[codeline] at (0.34,1.44) {def head(xs):};
\node[codeline, marked] at (0.34,1.08) {\ \ return xs[0]};
\node[codeline] at (5.04,1.44) {def head(xs):};
\node[codeline, added] at (5.04,1.08) {+ \ return xs[:1]};
\node[codeline] at (9.74,1.44) {def head(xs):};
\node[codeline, added] at (9.74,1.08) {+ \ if not xs: return};
\node[codeline, added] at (9.74,0.72) {+ \ return xs[0]};
\draw[codebox] (0.34,0.44) rectangle (4.06,1.72);
\draw[codebox] (5.04,0.44) rectangle (8.76,1.72);
\draw[codebox] (9.74,0.44) rectangle (13.46,1.72);
\draw[no] (1.5,-0.11) -- (1.72,0.11) (1.5,0.11) -- (1.72,-0.11);
\node[note, anchor=west] at (1.9,0) {Crashes};
\draw[no] (6.2,-0.11) -- (6.42,0.11) (6.2,0.11) -- (6.42,-0.11);
\node[note, anchor=west] at (6.6,0) {Wrong type};
\draw[yes] (10.9,0) -- (10.99,-0.09) -- (11.17,0.15);
\node[note, anchor=west] at (11.3,0) {Passes};
`,
  ),
  starter(
    'figure-column',
    'Pipeline, one column',
    'vertical,stack,narrow,transformer,language model',
    8.25,
    String.raw`
\node[module, minimum width=4.5cm] (tokens) at (0,0) {Input tokens};
\node[embedding, minimum width=4.5cm] (embed) at (0,1.15) {Embedding};
\node[attention, minimum width=4.5cm] (att) at (0,2.3) {Masked attention};
\node[mlp, minimum width=4.5cm] (ffn) at (0,3.45) {Feed-forward};
\node[module, minimum width=4.5cm] (head) at (0,4.6) {Linear and softmax};
\node (next) at (0,5.6) {Next token};
\draw[flow] (tokens) -- (embed);
\draw[flow] (embed) -- (att);
\draw[flow] (att) -- (ffn);
\draw[flow] (ffn) -- (head);
\draw[flow] (head) -- (next);
\draw[phase] (-2.45,1.73) rectangle (2.45,4.02);
\node[note, anchor=west] at (2.6,2.875) {$\times N$};
`,
  ),
  starter(
    'figure-wide',
    'Input, approach and output, two columns',
    'full width,two column,figure*,icml,icse,repair,pipeline',
    17.1,
    String.raw`
% input
\draw[band] (0,0) rectangle (4.3,3.8);
\node[title] at (2.15,3.45) {Bug report};
\node[card, text width=3.2cm] at (2.15,2.35) {Summing an empty list raises an error.};
\node[codeline] at (0.29,1.11) {def total(xs):};
\node[codeline, marked] at (0.29,0.75) {\ \ return max(xs)};
\draw[codebox] (0.29,0.47) rectangle (4.01,1.39);
\node[blockarrow] at (4.7,1.7) {};
% approach
\draw[band] (5.1,0) rectangle (11.8,3.8);
\node[title] at (8.45,3.45) {Repair loop};
\node[artifact] (localize) at (6.7,2.35) {Localize};
\node[agent] (generate) at (10.2,2.35) {Generate};
\node[artifact] (validate) at (10.2,0.75) {Validate};
\node[artifact] (tests) at (6.7,0.75) {Test suite};
\draw[flow] (localize) -- (generate);
\draw[flow] (generate) -- node[edgelabel, left] {patch} (validate);
\draw[flow] (tests) -- node[edgelabel, above] {run} (validate);
\node[badge] at (5.65,2.725) {1};
\node[badge] at (9.15,2.725) {2};
\node[badge] at (9.15,1.125) {3};
\node[blockarrow] at (12.2,1.7) {};
% output
\draw[band] (12.6,0) rectangle (17.1,3.8);
\node[title] at (14.85,3.45) {Patch};
\node[codeline] at (12.99,2.71) {def total(xs):};
\node[codeline, removed] at (12.99,2.35) {- \ return max(xs)};
\node[codeline, added] at (12.99,1.99) {+ \ return sum(xs)};
\draw[codebox] (12.99,1.71) rectangle (16.71,2.99);
\draw[yes] (14,0.75) -- (14.09,0.66) -- (14.27,0.9);
\node[note, anchor=west] at (14.4,0.75) {Tests pass};
`,
  ),
];
