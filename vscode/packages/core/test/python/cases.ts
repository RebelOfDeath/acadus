import type { ArtifactCandidateKind } from '../../src/python';

/** A candidate without its range (the table checks kind, path, id and line; ranges have their own tests). */
export interface ExpectedCandidate {
  kind: ArtifactCandidateKind;
  path: string;
  suggestedId: string;
  line: number;
}

/**
 * Copied from `spikes/python-parse/test/cases.ts` (68 cases). Cases for the artifact heuristics. `expected` is what PythonArtifactHeuristics.candidatesInFile
 * returns for the source, worked out by reading the Kotlin (there is no Kotlin test for it).
 * `note` says why a case exists. `psiAssumption` marks expectations that depend on PSI behaviour
 * that was read from the code but not run.
 */
export interface Case {
  name: string;
  source: string;
  expected: ExpectedCandidate[];
  note?: string;
  psiAssumption?: boolean;
  group: 'rules' | 'strings' | 'syntax' | 'paths' | 'quirks' | 'structure';
}

const fig = (path: string, id: string, line: number): ExpectedCandidate => ({
  kind: 'figure',
  path,
  suggestedId: id,
  line,
});
const val = (path: string, id: string, line: number): ExpectedCandidate => ({
  kind: 'value',
  path,
  suggestedId: id,
  line,
});

export const CASES: Case[] = [
  // Plugin rules
  {
    group: 'rules',
    name: 'savefig with a figure path',
    source: 'plt.savefig("figures/loss.png")\n',
    expected: [fig('figures/loss.png', 'fig_loss', 1)],
  },
  {
    group: 'rules',
    name: 'savefig with single quotes and keywords after the path',
    source: "fig.savefig('out/a.svg', dpi=300)\n",
    expected: [fig('out/a.svg', 'fig_a', 1)],
  },
  {
    group: 'rules',
    name: 'write_image, imsave, imwrite, save are figure callees',
    source:
      'f.write_image("a.png")\nplt.imsave("b.jpg", x)\ncv2.imwrite("c.jpeg", y)\nimg.save("d.pdf")\n',
    expected: [
      fig('a.png', 'fig_a', 1),
      fig('b.jpg', 'fig_b', 2),
      fig('c.jpeg', 'fig_c', 3),
      fig('d.pdf', 'fig_d', 4),
    ],
  },
  {
    group: 'rules',
    name: 'to_csv and to_json are value callees',
    source: 'df.to_csv("results/metrics.csv", index=False)\ndf.to_json("results/m.json")\n',
    expected: [val('results/metrics.csv', 'metrics', 1), val('results/m.json', 'm', 2)],
  },
  {
    group: 'rules',
    name: 'savetxt and write_text',
    source: 'np.savetxt("r/x.tsv", a)\nsome.write_text("r/y.txt")\n',
    expected: [val('r/x.tsv', 'x', 1), val('r/y.txt', 'y', 2)],
  },
  {
    group: 'rules',
    name: 'json.dump with a path inside open() reports the open call once',
    source: 'json.dump(data, open("out/m.json", "w"))\n',
    expected: [val('out/m.json', 'm', 1)],
  },
  {
    group: 'rules',
    name: 'with open(..., "w") block',
    source: 'with open("results/summary.txt", "w") as f:\n    f.write("done")\n',
    expected: [val('results/summary.txt', 'summary', 1)],
  },
  {
    group: 'rules',
    name: 'open with a variable path and mode literal finds nothing',
    source: 'with open(path, "w") as f:\n    f.write("ok")\n',
    expected: [],
  },
  {
    group: 'rules',
    name: 'figure callee with a value extension takes its kind from the extension',
    source: 'plt.savefig("a.csv")\n',
    expected: [val('a.csv', 'a', 1)],
  },
  {
    group: 'rules',
    name: 'value callee with a figure extension takes its kind from the extension',
    source: 'df.to_csv("a.png")\n',
    expected: [fig('a.png', 'fig_a', 1)],
  },
  {
    group: 'rules',
    name: 'extension match is case insensitive and the path is kept as written',
    source: 'plt.savefig("Fig.PNG")\n',
    expected: [fig('Fig.PNG', 'fig_Fig', 1)],
  },
  {
    group: 'rules',
    name: 'unknown or missing extension',
    source: 'np.save("a.npy", x)\nplt.savefig("fig")\nplt.savefig("dir/")\nx("file.")\n',
    expected: [],
  },
  {
    group: 'rules',
    name: 'absolute and parent-relative paths are skipped, dot-relative kept',
    source: 'plt.savefig("/tmp/a.png")\nplt.savefig("../a.png")\nplt.savefig("./figs/a.png")\n',
    expected: [fig('./figs/a.png', 'fig_a', 3)],
  },
  {
    group: 'rules',
    name: 'dots in the stem and in a directory name',
    source: 'plt.savefig("a.b.png")\nplt.savefig("data.v2/out")\n',
    expected: [fig('a.b.png', 'fig_a.b', 1)],
  },
  {
    group: 'rules',
    name: 'aliased module import',
    source: 'import matplotlib.pyplot as plt\nplt.savefig("figures/a.png")\n',
    expected: [fig('figures/a.png', 'fig_a', 2)],
  },
  {
    group: 'rules',
    name: 'aliased function import falls back to the extension',
    source: 'from matplotlib.pyplot import savefig as sf\nsf("a.png")\n',
    expected: [fig('a.png', 'fig_a', 2)],
  },
  {
    group: 'rules',
    name: 'bare callee',
    source: 'savefig("a.png")\n',
    expected: [fig('a.png', 'fig_a', 1)],
  },
  {
    group: 'rules',
    name: 'duplicates are all returned (the MCP tool dedups by path later)',
    source: 'plt.savefig("a.png")\nplt.savefig("a.png")\n',
    expected: [fig('a.png', 'fig_a', 1), fig('a.png', 'fig_a', 2)],
  },

  // Strings
  {
    group: 'strings',
    name: 'f-string keeps its replacement field text',
    source: 'plt.savefig(f"figures/{name}.png")\n',
    expected: [fig('figures/{name}.png', 'fig_{name}', 1)],
    psiAssumption: true,
    note: 'The Kotlin takes stringValue of a PSI literal; for f-strings the replacement field text is assumed to stay in the value.',
  },
  {
    group: 'strings',
    name: 'f-string with a directory variable',
    source: 'df.to_csv(f"{out}/m.csv")\n',
    expected: [val('{out}/m.csv', 'm', 1)],
    psiAssumption: true,
  },
  {
    group: 'strings',
    name: 'f-string with nested same-type quotes (Python 3.12)',
    source: 'plt.savefig(f"{cfg["dir"]}/a.png")\n',
    expected: [fig('{cfg["dir"]}/a.png', 'fig_a', 1)],
    psiAssumption: true,
  },
  {
    group: 'strings',
    name: 'triple-quoted path',
    source: 'plt.savefig("""a.png""")\n',
    expected: [fig('a.png', 'fig_a', 1)],
  },
  {
    group: 'strings',
    name: 'string prefixes u and r',
    source: 'plt.savefig(u"a.png")\nplt.savefig(R\'b.png\')\n',
    expected: [fig('a.png', 'fig_a', 1), fig('b.png', 'fig_b', 2)],
  },
  {
    group: 'strings',
    name: 'adjacent literals are one string',
    source: 'plt.savefig("figures/" "a.png")\n',
    expected: [fig('figures/a.png', 'fig_a', 1)],
  },
  {
    group: 'strings',
    name: 'concatenation with + is not a literal',
    source: 'plt.savefig("figures/" + "a.png")\n',
    expected: [],
  },
  {
    group: 'strings',
    name: 'percent formatting and str.format are not literals',
    source: 'plt.savefig("a_%d.png" % i)\nplt.savefig("a_{}.png".format(i))\n',
    expected: [],
  },
  {
    group: 'strings',
    name: 'conditional expression is not a literal',
    source: 'plt.savefig("a.png" if x else "b.png")\n',
    expected: [],
  },
  {
    group: 'strings',
    name: 'parenthesised literal is not a literal expression',
    source: 'plt.savefig(("a.png"))\n',
    expected: [],
  },
  {
    group: 'strings',
    name: 'keyword argument paths are not matched',
    source:
      'df.to_csv(path_or_buf="a.csv")\nplt.savefig(fname="a.png")\nopen("out.txt", mode="w")\n',
    expected: [val('out.txt', 'out', 3)],
  },
  {
    group: 'strings',
    name: 'path literal after a variable argument',
    source: 'shutil.copy(src, "out/copy.csv")\n',
    expected: [val('out/copy.csv', 'copy', 1)],
  },
  {
    group: 'strings',
    name: 'unicode path',
    source: 'plt.savefig("figures/größe.png")\n',
    expected: [fig('figures/größe.png', 'fig_größe', 1)],
  },
  {
    group: 'strings',
    name: 'escaped quote earlier on the line',
    source: "title = 'it\\'s'; plt.savefig(\"a.png\")\n",
    expected: [fig('a.png', 'fig_a', 1)],
  },
  {
    group: 'strings',
    name: 'hash inside a string is not a comment',
    source: 'plt.savefig("figures/a#b.png")\nx = "#"; plt.savefig("c.png")\n',
    expected: [fig('figures/a#b.png', 'fig_a#b', 1), fig('c.png', 'fig_c', 2)],
  },
  {
    group: 'strings',
    name: 'escape decoding in a non-raw string',
    source: 'plt.savefig("figures\\\\a.png")\n',
    expected: [fig('figures\\a.png', 'fig_figures\\a', 1)],
    note: 'Only "/" splits the stem, so a Windows separator stays in the id (Kotlin behaviour).',
  },
  {
    group: 'strings',
    name: 'raw string keeps backslashes',
    source: 'plt.savefig(r"figures\\a.png")\n',
    expected: [fig('figures\\a.png', 'fig_figures\\a', 1)],
  },

  // Comments and strings that contain code, layout
  {
    group: 'syntax',
    name: 'call inside a comment',
    source: '# plt.savefig("figures/commented.png")\nx = 1  # df.to_csv("c.csv")\n',
    expected: [],
  },
  {
    group: 'syntax',
    name: 'call inside a string',
    source: 's = \'plt.savefig("x.png")\'\nt = "df.to_csv(\'y.csv\')"\n',
    expected: [],
  },
  {
    group: 'syntax',
    name: 'call inside a docstring',
    source:
      'def f():\n    """Example:\n\n    plt.savefig("figures/doc.png")\n    """\n    return 1\n',
    expected: [],
  },
  {
    group: 'syntax',
    name: 'call inside a triple-quoted string assigned to a name',
    source: "SNIPPET = '''\ndf.to_csv(\"r.csv\")\n'''\n",
    expected: [],
  },
  {
    group: 'syntax',
    name: 'multi-line call',
    source: 'plt.savefig(\n    "figures/a.png",\n    dpi=300,\n)\n',
    expected: [fig('figures/a.png', 'fig_a', 1)],
  },
  {
    group: 'syntax',
    name: 'multi-line call with a comment between arguments',
    source: 'plt.savefig(\n    # where it goes\n    "figures/a.png",  # a, b\n    dpi=300,\n)\n',
    expected: [fig('figures/a.png', 'fig_a', 1)],
  },
  {
    group: 'syntax',
    name: 'method chain over several lines starts at the first name',
    source: 'x = (df\n    .to_csv("a.csv"))\n',
    expected: [val('a.csv', 'a', 1)],
  },
  {
    group: 'syntax',
    name: 'a syntax error elsewhere does not hide a valid call',
    source: 'def broken(:\n    pass\n\nplt.savefig("a.png")\n',
    expected: [fig('a.png', 'fig_a', 4)],
  },
  {
    group: 'syntax',
    name: 'CRLF line endings',
    source: 'x = 1\r\nplt.savefig(\r\n    "a.png",\r\n)\r\ndf.to_csv("b.csv")\r\n',
    expected: [fig('a.png', 'fig_a', 2), val('b.csv', 'b', 5)],
  },
  { group: 'syntax', name: 'empty file', source: '', expected: [] },
  { group: 'syntax', name: 'blank file with whitespace', source: '  \n\n\t\n', expected: [] },
  {
    group: 'syntax',
    name: 'definition is not a call',
    source: 'def savefig(path="a.png"):\n    pass\nclass Saver("b.png"):\n    pass\n',
    expected: [],
  },

  {
    group: 'syntax',
    name: 'decorator call with a literal path',
    source: '@register("results/x.json")\ndef run():\n    pass\n',
    expected: [val('results/x.json', 'x', 1)],
    psiAssumption: true,
    note: 'PyDecorator is a PyCallExpression in PSI, so findChildrenOfType returns it.',
  },
  {
    group: 'syntax',
    name: 'generator and unpacking arguments are not literals',
    source: 'f("a.png" for x in y)\ng(*["b.png"])\n',
    expected: [],
  },
  {
    group: 'syntax',
    name: 'dict argument before the path literal',
    source: 'save_all({"k": "x.png", "j": 1}, "b.png")\n',
    expected: [fig('b.png', 'fig_b', 1)],
  },
  {
    group: 'syntax',
    name: 'triple quote inside a comment',
    source: '# """\nplt.savefig("a.png")\n',
    expected: [fig('a.png', 'fig_a', 2)],
  },
  {
    group: 'syntax',
    name: 'unterminated triple-quoted string at the end',
    source: 'plt.savefig("a.png")\ns = """oops\n',
    expected: [fig('a.png', 'fig_a', 1)],
  },
  {
    group: 'syntax',
    name: 'parentheses and commas inside the path literal',
    source: 'plt.savefig("fig (1), final.png")\n',
    expected: [fig('fig (1), final.png', 'fig_fig (1), final', 1)],
  },

  // Paths built in code
  {
    group: 'paths',
    name: 'pathlib call with a literal path',
    source: 'Path("results/m.json").write_text(s)\n',
    expected: [val('results/m.json', 'm', 1)],
    note: 'Found through the Path(...) call and the extension fallback.',
  },
  {
    group: 'paths',
    name: 'pathlib join with / finds nothing',
    source:
      'p = Path("results") / "m.json"\np.write_text(s)\n(Path("results") / "n.json").write_text(s)\n',
    expected: [],
  },
  {
    group: 'paths',
    name: 'os.path.join with a bare file name',
    source: 'plt.savefig(os.path.join(OUT, "a.png"))\n',
    expected: [fig('a.png', 'fig_a', 1)],
    note: 'The outer call has no literal; the inner join call matches by extension.',
  },
  {
    group: 'paths',
    name: 'os.path.join with a directory literal first finds nothing',
    source: 'plt.savefig(os.path.join("results", "a.png"))\n',
    expected: [],
  },
  {
    group: 'paths',
    name: 'Path with a directory variable and a file literal',
    source: 'plt.savefig(Path(OUT, "a.png"))\n',
    expected: [fig('a.png', 'fig_a', 1)],
  },
  {
    group: 'paths',
    name: 'variable holding a path finds nothing',
    source: 'out = "figures/a.png"\nplt.savefig(out)\n',
    expected: [],
  },
  {
    group: 'paths',
    name: 'module constant path in a call elsewhere finds nothing',
    source: 'FIG = "figures/a.png"\ndef run():\n    plt.savefig(FIG)\n',
    expected: [],
  },

  // Behaviour that looks wrong in the Kotlin and is ported as it is
  {
    group: 'quirks',
    name: 'reading a file is reported as an artifact',
    source: 'df = pd.read_csv("data/in.csv")\nopen("data/raw.txt")\n',
    expected: [val('data/in.csv', 'in', 1), val('data/raw.txt', 'raw', 2)],
    note: 'No write-mode check in the Kotlin.',
  },
  {
    group: 'quirks',
    name: 'any call whose first literal ends in a known extension matches',
    source: 'print("Saved to out.png")\nlogger.info("wrote results.csv")\n',
    expected: [
      fig('Saved to out.png', 'fig_Saved to out', 1),
      val('wrote results.csv', 'wrote results', 2),
    ],
    note: 'The extension fallback has no check that the literal looks like a path.',
  },
  {
    group: 'quirks',
    name: 'a call that is not a name or attribute is ignored',
    source: 'handlers["save"]("a.png")\nmake()("b.png")\n',
    expected: [],
  },
  {
    group: 'quirks',
    name: 'attribute on a subscript or call still counts',
    source: 'figs[0].savefig("a.png")\nget().to_csv("b.csv")\n',
    expected: [fig('a.png', 'fig_a', 1), val('b.csv', 'b', 2)],
  },

  // Where a call sits
  {
    group: 'structure',
    name: 'calls inside function, class, comprehension, lambda and main guard',
    source:
      'class A:\n    def m(self):\n        fig.savefig("a.png")\n\nxs = [fig.savefig("b.png") for _ in range(2)]\nf = lambda: df.to_csv("c.csv")\nif __name__ == "__main__":\n    plt.savefig("d.png")\n',
    expected: [
      fig('a.png', 'fig_a', 3),
      fig('b.png', 'fig_b', 5),
      val('c.csv', 'c', 6),
      fig('d.png', 'fig_d', 8),
    ],
  },
  {
    group: 'structure',
    name: 'nested calls: outer before inner',
    source: 'save("a.png", other("b.csv"))\n',
    expected: [fig('a.png', 'fig_a', 1), val('b.csv', 'b', 1)],
  },
  {
    group: 'structure',
    name: 'two calls on one line',
    source: 'plt.savefig("a.png"); df.to_csv("b.csv")\n',
    expected: [fig('a.png', 'fig_a', 1), val('b.csv', 'b', 1)],
  },
  {
    group: 'structure',
    name: 'tab indentation and a backslash continuation',
    source: 'if True:\n\tplt.savefig(\\\n\t\t"a.png")\n',
    expected: [fig('a.png', 'fig_a', 2)],
  },
];
