# Vendored: TikZ Editor

The folders `core`, `lezer-tex` and `lezer-tikz` are copies of `packages/core`, `packages/lezer-tex` and
`packages/lezer-tikz` of [TikZ Editor](https://github.com/DominikPeters/tikz-editor) by Dominik Peters, MIT License
(see [LICENSE](LICENSE)).

- Version 1.4.1, commit `1a95ec11aeeb0ff05c24f3bdf4963415bb424a12`, copied on 2026-12-23.
- Keep changes rare: put Acadus code in `../src`, so a newer version can be copied over this one. List any change that
  cannot be avoided here, and offer it upstream. Changed so far:
  - `core/src/semantic/path/evaluate.ts`: a `.. controls ..` curve starts and ends at the border of a node named
    without an anchor.
- The parsers in `lezer-*/src/grammar/*-parser*.ts` are generated from the `.grammar` files by upstream's build. They
  are included so that building Acadus does not need the generator.

## To update

Clone upstream, run `npm ci --ignore-scripts && npm run build` there, copy the `src` folders and `package.json` files
of the three packages here, update the commit above, and run `npm run types`, `npm run typecheck` and
`npx vitest run --project tikz-engine`.

Parts of it come from other work under their own licenses. The repository's `NOTICE` lists them.
