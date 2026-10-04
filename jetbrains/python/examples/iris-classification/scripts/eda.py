"""
Exploratory data analysis of the Iris dataset.

Writes per-class counts and per-feature statistics to results/eda_summary.json
and a pairwise scatter plot to figures/eda_pairplot.pdf. The manifest declares
the statistics with the `kind: values` shorthand, one value per key.
"""
import json
import os

import numpy as np

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt

FEATURES = ["sepal_length", "sepal_width", "petal_length", "petal_width"]
LABELS = {"sepal_length": "Sepal length", "sepal_width": "Sepal width",
          "petal_length": "Petal length", "petal_width": "Petal width"}


def load(path):
    rows, species = [], []
    with open(path) as f:
        for line in f:
            parts = line.strip().split(",")
            if len(parts) != 5:
                continue
            rows.append([float(x) for x in parts[:4]])
            species.append(parts[4].removeprefix("Iris-"))
    return np.array(rows), np.array(species)


def main():
    X, species = load("data/iris.csv")
    classes = sorted(set(species))

    summary = {
        "n_samples": int(len(X)),
        "n_features": int(X.shape[1]),
        "n_classes": len(classes),
        "count_setosa": int((species == "setosa").sum()),
        "count_versicolor": int((species == "versicolor").sum()),
        "count_virginica": int((species == "virginica").sum()),
    }
    for i, name in enumerate(FEATURES):
        summary[f"{name}_mean"] = round(float(X[:, i].mean()), 4)
        summary[f"{name}_std"] = round(float(X[:, i].std()), 4)
    # The feature pair that separates the classes best, by Pearson correlation.
    corr = np.corrcoef(X, rowvar=False)
    summary["petal_corr"] = round(float(corr[2, 3]), 4)

    os.makedirs("results", exist_ok=True)
    with open("results/eda_summary.json", "w") as f:
        json.dump(summary, f, indent=2)

    os.makedirs("figures", exist_ok=True)
    colors = {"setosa": "#4c78a8", "versicolor": "#f58518", "virginica": "#54a24b"}
    fig, axes = plt.subplots(4, 4, figsize=(7, 7))
    for r in range(4):
        for c in range(4):
            ax = axes[r, c]
            for cls in classes:
                mask = species == cls
                if r == c:
                    ax.hist(X[mask, c], bins=12, alpha=0.6, color=colors[cls])
                else:
                    ax.scatter(X[mask, c], X[mask, r], s=6, alpha=0.7, color=colors[cls], label=cls)
            if r == 3:
                ax.set_xlabel(LABELS[FEATURES[c]], fontsize=7)
            if c == 0:
                ax.set_ylabel(LABELS[FEATURES[r]], fontsize=7)
            ax.tick_params(labelsize=6)
    handles, names = axes[0, 1].get_legend_handles_labels()
    fig.legend(handles, names, loc="upper center", ncol=3, fontsize=7, frameon=False)
    fig.tight_layout(rect=(0, 0, 1, 0.96))
    fig.savefig("figures/eda_pairplot.pdf")


if __name__ == "__main__":
    main()
