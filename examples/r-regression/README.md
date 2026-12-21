# R regression: an Acadus example with an R producer

A linear model fitted in R, with two numbers and a figure in a short LaTeX paper.
It shows that a producer does not have to be a Python script.

| Part | Where it is here |
|---|---|
| An R producer | `.acadus/manifest.yaml`: `run: {kind: r, script: scripts/fit.R}` |
| Input | `data/yield.csv`, 60 rows of synthetic data (nitrogen applied, rainfall, crop yield) |
| Outputs | `results/metrics.json` (written by hand from base R, so no packages are needed) and `figures/fit.pdf` (base graphics `pdf()`) |
| Bindings | `paper/main.tex`: `\acadusvalue{r2}`, `\acadusvalue{slope_nitrogen}` and a figure binding |

The CSV is synthetic. `scripts/make_data.R` generates it with `set.seed(2026)` and is not a
producer. Run it only if you want to rebuild the file.

## What to install

- R 4.x with `Rscript` on your `PATH`. Nothing else: the script uses base R only.
- `acadus-exp` (`uv tool install acadus-exp`), which runs the producer and records the run.
- Optionally the `acadus` command (`npm install --global @acadus-io/cli`) for the commands below,
  or open the folder in VS Code or a JetBrains IDE with Acadus installed.

## Trying it

```sh
acadus status                      # three results are stale: never produced
acadus regenerate --all-stale      # runs scripts/fit.R through acadus-exp and fills acadus-values.tex
echo "120.0,300,3.1" >> data/yield.csv && acadus status    # input_changed: the results are stale again
```

Run `acadus regenerate --all-stale` once more and `r2` and `slope_nitrogen` take new values. Undo the
added row with `git checkout data/yield.csv`. Compile the paper with `latexmk -pdf main.tex` in `paper/`.
