/** A synthetic but realistic analysis script, repeated until it has about [lines] lines. */
const BLOCK = `
def run_experiment_{i}(df, cfg, out):
    """Train and evaluate model {i}.

    Example:
        plt.savefig("figures/doc_{i}.png")
    """
    # plt.savefig("figures/commented_{i}.png")
    scores = {{}}
    for name, model in cfg["models"].items():
        model.fit(df[cfg["features"]], df["label"])
        scores[name] = model.score(df[cfg["features"]], df["label"])
        print(f"model {{name}} scored {{scores[name]:.3f}}")
    fig, ax = plt.subplots(figsize=(6, 4))
    ax.plot(list(scores.values()), label="accuracy")
    ax.set_title("Scores for experiment {i}")
    fig.savefig(
        "figures/scores_{i}.png",
        dpi=300,
    )
    with open("results/summary_{i}.txt", "w") as f:
        f.write(f"best={{max(scores, key=scores.get)}}\\n")
    pd.DataFrame(scores, index=[0]).to_csv("results/scores_{i}.csv", index=False)
    json.dump(scores, open(os.path.join(out, "scores_{i}.json"), "w"))
    return scores

`;

export function makeLargeSource(targetLines: number): string {
  let s = 'import json\nimport os\nimport matplotlib.pyplot as plt\nimport pandas as pd\n';
  for (let i = 0; s.split('\n').length < targetLines; i++) s += BLOCK.replaceAll('{i}', String(i)).replaceAll('{{', '{').replaceAll('}}', '}');
  return s;
}
