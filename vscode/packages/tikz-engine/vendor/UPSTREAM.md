# Vendored: TikZ Editor

The folders `core`, `lezer-tex` and `lezer-tikz` are copies of `packages/core`, `packages/lezer-tex` and
`packages/lezer-tikz` of [TikZ Editor](https://github.com/DominikPeters/tikz-editor) by Dominik Peters, MIT License
(see [LICENSE](LICENSE)).

- Version 1.4.1, commit `1a95ec11aeeb0ff05c24f3bdf4963415bb424a12`, copied on 2026-12-23.
- Keep changes rare: put Acadus code in `../src`, so a newer version can be copied over this one. List any change that
  cannot be avoided here, and offer it upstream. Changed so far:
  - `core/src/semantic/path/evaluate.ts`: a `.. controls ..` curve starts and ends at the border of a node named
    without an anchor.
  - `lezer-tikz/src/grammar/tikz.grammar`: `;` is allowed inside the braces of `\tikzset`, for colors such as
    `{rgb,255:red,51;green,136;blue,187}`. The parser is generated again with `@lezer/generator` 1.8.0, which gives
    the same file as upstream's for upstream's grammar.
- Notices and names, without a change in behavior: the files that follow PGF start with a notice (the list is in
  `../notices/pgf.txt`), and the AMS and RSFS outlines in `core/src/text/tex/fonts/data/outlines` have names of their
  own (`../notices/fonts-renamed.txt`). Do both again after copying a newer version.
- The parsers in `lezer-*/src/grammar/*-parser*.ts` are generated from the `.grammar` files by upstream's build. They
  are included so that building Acadus does not need the generator.
- Expansion is bounded, so that input TeX would stop on ends in a diagnostic and the canvas does not hang. The
  limits are in `core/src/utils/expansion-limits.ts` (ours) and every use is marked "Acadus:": macro expansion
  and macro statements, `\foreach` lists, plot samples, grid lines and styles that multiply. `concatMappedText`
  no longer spreads arrays into `push`, which overflowed the stack on long expansions.
- Half-typed input ends in a diagnostic: `decorate` operations are only followed to a fixed depth
  (`core/src/semantic/path/evaluate.ts`), and `z` in an `svg` path no longer stays the active command, which used
  memory without end before a following number (`core/src/semantic/path/svg.ts`).

## To update

Clone upstream, run `npm ci --ignore-scripts && npm run build` there, copy the `src` folders and `package.json` files
of the three packages here, update the commit above, and run `npm run types`, `npm run typecheck` and
`npx vitest run --project tikz-engine`.

Parts of it come from other work under their own licenses. The repository's `NOTICE` lists them.
