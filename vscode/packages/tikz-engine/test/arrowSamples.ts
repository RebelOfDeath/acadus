/** Arrow syntax, and whether TeX needs `\usetikzlibrary{arrows.meta}` to compile it. */
export const WITHOUT_LIBRARY = [
  '\\draw[->] (0,0) -- (1,0);',
  '\\draw[<->] (0,0) -- (1,0);',
  '\\draw[|->] (0,0) -- (1,0);',
  '\\draw[->>] (0,0) -- (1,0);',
  '\\draw[>=stealth, ->] (0,0) -- (1,0);',
  '\\draw[>=latex, ->] (0,0) -- (1,0);',
  '\\draw[-latex] (0,0) -- (1,0);',
  '\\draw[-stealth] (0,0) -- (1,0);',
  '\\draw[-{latex}{latex}] (0,0) -- (1,0);',
  '\\draw[-To] (0,0) -- (1,0);',
  '\\draw[-Bar] (0,0) -- (1,0);',
  '\\draw[arrows={->}] (0,0) -- (1,0);',
  '\\draw[->] (0,0) -- node[above] {Chi-Square [Latex]} (1,0);',
  '\\draw[->, rounded corners] (0,0) -- (1,0); % -Stealth',
];

export const WITH_LIBRARY = [
  '\\draw[>=Stealth, ->] (0,0) -- (1,0);',
  '\\draw[-Stealth] (0,0) -- (1,0);',
  '\\draw[-Latex] (0,0) -- (1,0);',
  '\\draw[-{Latex}] (0,0) -- (1,0);',
  '\\draw[Circle-] (0,0) -- (1,0);',
  '\\draw[-Triangle] (0,0) -- (1,0);',
  '\\draw[-{Straight Barb}] (0,0) -- (1,0);',
  '\\draw[-{Stealth[length=2mm]}] (0,0) -- (1,0);',
  '\\draw[-{latex[length=2mm]}] (0,0) -- (1,0);',
  '\\draw[-{>[length=2mm]}] (0,0) -- (1,0);',
  '\\draw[>={Stealth[round]}, ->] (0,0) -- (1,0);',
  '\\tikzset{flow/.style={-Stealth}} \\draw[flow] (0,0) -- (1,0);',
  '\\tikzset{>=Latex} \\draw[->] (0,0) -- (1,0);',
];
