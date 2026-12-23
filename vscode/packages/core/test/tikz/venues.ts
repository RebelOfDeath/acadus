// The venue templates that Acadus ships and the common classes of TeX Live, each as a project whose paper inputs
// one small figure.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createWorkspace,
  DirectoryResources,
  FileDocuments,
  NodeEnvironment,
  NodeFileSystem,
  NodeProcessRunner,
  registerLatexServices,
  registerTikzServices,
  SystemClock,
  type PlatformServices,
} from '../../src';
import { createTestWorkspace } from '../../src/testing';

export const resources = fileURLToPath(new URL('../../resources', import.meta.url));

export const VENUE_FIGURE = `\\begin{tikzpicture}[box/.style={draw=ink, fill=ink!8, rounded corners=2pt,
    minimum width=2cm, minimum height=0.7cm, font=\\small}, >={Latex[length=4pt]}]
  \\node[box] (a) {\\textbf{Encoder} $f_\\theta$};
  \\node[box, right=0.5cm of a] (b) {Latent $z \\in \\mathbb{R}^{d}$};
  \\node[box, right=0.5cm of b, font=\\footnotesize, text=red!70!black] (c) {$\\sum_{i=1}^{n} \\ell_i$};
  \\node[font=\\footnotesize, below=0.3cm of b] (d) {a caption under the middle box};
  \\draw[->] (a) -- (b);
  \\draw[->, blue] (b) -- (c);
\\end{tikzpicture}
`;

const PACKAGES = `\\usepackage{amsfonts}
\\usepackage{tikz}
\\usetikzlibrary{positioning,arrows.meta}
\\definecolor{ink}{RGB}{40,60,110}
`;

const CLASSES: Record<string, string> = {
  article: '\\documentclass{article}\n',
  'article-12pt': '\\documentclass[12pt]{article}\n',
  IEEEtran: '\\documentclass[conference]{IEEEtran}\n',
  llncs: '\\documentclass{llncs}\n',
  acmart: '\\documentclass[sigconf,nonacm]{acmart}\n',
  beamer: '\\documentclass{beamer}\n',
};

/** The files of each project by name of the venue or class. `main.tex` is the paper, `fig.tex` the figure. */
export function venueProjects(): Record<string, Record<string, string>> {
  const projects: Record<string, Record<string, string>> = {};
  for (const [name, head] of Object.entries(CLASSES)) {
    const body =
      name === 'beamer' ? '\\begin{frame}\n\\input{fig}\n\\end{frame}\n' : '\\input{fig}\n';
    projects[name] = {
      'main.tex': `${head}${PACKAGES}\\begin{document}\n${body}\\end{document}\n`,
      'fig.tex': VENUE_FIGURE,
    };
  }
  const templates = path.join(resources, 'templates');
  for (const name of readdirSync(templates)) {
    const files: Record<string, string> = {};
    for (const entry of readdirSync(path.join(templates, name), { withFileTypes: true })) {
      if (!entry.isFile() || !/\.(tex|sty|cls|bst|bib)$/.test(entry.name)) continue;
      files[entry.name] = readFileSync(path.join(templates, name, entry.name), 'utf8');
    }
    files['acadus.sty'] = readFileSync(path.join(resources, 'latex', 'acadus.sty'), 'utf8');
    files['main.tex'] = (files['main.tex'] as string)
      .replace(/^\\begin\{document\}/m, `${PACKAGES}\\begin{document}`)
      .replace(/^\\end\{document\}/m, '\\input{fig}\n\\end{document}');
    files['fig.tex'] = VENUE_FIGURE;
    projects[`template ${name}`] = files;
  }
  return projects;
}

/** A workspace on the files of a project on disk, with the real file system and processes. */
export function venueWorkspace(root: string, cacheDir: string) {
  const fs = new NodeFileSystem();
  const env = new NodeEnvironment({
    homeDir: cacheDir,
    env: { ...process.env, XDG_CACHE_HOME: cacheDir },
  });
  const platform: PlatformServices = {
    ...createTestWorkspace().platform,
    fs,
    documents: new FileDocuments(fs),
    process: new NodeProcessRunner(env),
    env,
    clock: new SystemClock(),
    resources: new DirectoryResources(resources),
  };
  return createWorkspace({
    root,
    platform,
    registrations: [registerLatexServices, registerTikzServices],
  });
}
