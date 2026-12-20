"""
MLP-based Iris classification with hyperparameter search.

All tunable parameters are defined at the top. Changing any of them
triggers Acadus staleness detection on all downstream artifacts.
"""
import json
import os
import random
import itertools

import numpy as np

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.backends.backend_pdf import PdfPages

# ── Tunable hyperparameters (change these to trigger staleness) ────────
SEED = 7
TEST_SPLIT = 0.3
HIDDEN_LAYERS = [8, 16, 32]          # candidates for grid search
LEARNING_RATES = [0.001, 0.01, 0.05] # candidates for grid search
ALPHAS = [0.0001, 0.001, 0.01]       # L2 regularization candidates
MAX_EPOCHS = 200
# ───────────────────────────────────────────────────────────────────────


def load_data(path):
    features, labels = [], []
    label_map = {}
    with open(path) as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            parts = line.split(",")
            features.append([float(x) for x in parts[:4]])
            name = parts[4]
            if name not in label_map:
                label_map[name] = len(label_map)
            labels.append(label_map[name])
    return np.array(features), np.array(labels), {v: k for k, v in label_map.items()}


def train_test_split(X, y, test_ratio, seed):
    rng = np.random.RandomState(seed)
    idx = rng.permutation(len(X))
    n_test = int(len(X) * test_ratio)
    return X[idx[n_test:]], X[idx[:n_test]], y[idx[n_test:]], y[idx[:n_test]]


def normalize(X_train, X_test):
    mu, sigma = X_train.mean(axis=0), X_train.std(axis=0) + 1e-8
    return (X_train - mu) / sigma, (X_test - mu) / sigma


def one_hot(y, n_classes):
    oh = np.zeros((len(y), n_classes))
    oh[np.arange(len(y)), y] = 1
    return oh


def relu(z):
    return np.maximum(0, z)


def relu_deriv(z):
    return (z > 0).astype(float)


def softmax(z):
    e = np.exp(z - z.max(axis=1, keepdims=True))
    return e / e.sum(axis=1, keepdims=True)


def cross_entropy(probs, targets):
    return -np.mean(np.sum(targets * np.log(probs + 1e-12), axis=1))


class MLP:
    def __init__(self, input_dim, hidden_size, output_dim, lr, alpha, seed):
        rng = np.random.RandomState(seed)
        scale1 = np.sqrt(2.0 / input_dim)
        scale2 = np.sqrt(2.0 / hidden_size)
        self.W1 = rng.randn(input_dim, hidden_size) * scale1
        self.b1 = np.zeros(hidden_size)
        self.W2 = rng.randn(hidden_size, output_dim) * scale2
        self.b2 = np.zeros(output_dim)
        self.lr = lr
        self.alpha = alpha

    def forward(self, X):
        self.z1 = X @ self.W1 + self.b1
        self.a1 = relu(self.z1)
        self.z2 = self.a1 @ self.W2 + self.b2
        self.probs = softmax(self.z2)
        return self.probs

    def backward(self, X, targets):
        m = X.shape[0]
        dz2 = (self.probs - targets) / m
        dW2 = self.a1.T @ dz2 + self.alpha * self.W2
        db2 = dz2.sum(axis=0)
        da1 = dz2 @ self.W2.T
        dz1 = da1 * relu_deriv(self.z1)
        dW1 = X.T @ dz1 + self.alpha * self.W1
        db1 = dz1.sum(axis=0)
        self.W1 -= self.lr * dW1
        self.b1 -= self.lr * db1
        self.W2 -= self.lr * dW2
        self.b2 -= self.lr * db2

    def train_epoch(self, X, y_oh):
        probs = self.forward(X)
        loss = cross_entropy(probs, y_oh)
        self.backward(X, y_oh)
        return loss

    def predict(self, X):
        return self.forward(X).argmax(axis=1)


def evaluate(model, X, y):
    preds = model.predict(X)
    acc = (preds == y).mean()
    n_classes = len(set(y))
    precisions, recalls, f1s = [], [], []
    for c in range(n_classes):
        tp = ((preds == c) & (y == c)).sum()
        fp = ((preds == c) & (y != c)).sum()
        fn = ((preds != c) & (y == c)).sum()
        p = tp / (tp + fp) if (tp + fp) > 0 else 0
        r = tp / (tp + fn) if (tp + fn) > 0 else 0
        f = 2 * p * r / (p + r) if (p + r) > 0 else 0
        precisions.append(p)
        recalls.append(r)
        f1s.append(f)
    return {
        "accuracy": round(float(acc), 4),
        "precision_macro": round(float(np.mean(precisions)), 4),
        "recall_macro": round(float(np.mean(recalls)), 4),
        "f1_macro": round(float(np.mean(f1s)), 4),
    }


def grid_search(X_train, y_train, X_test, y_test, n_classes):
    best_score, best_params, best_model = 0, {}, None
    all_results = []

    for hidden, lr, alpha in itertools.product(HIDDEN_LAYERS, LEARNING_RATES, ALPHAS):
        model = MLP(X_train.shape[1], hidden, n_classes, lr, alpha, SEED)
        y_oh = one_hot(y_train, n_classes)
        for _ in range(MAX_EPOCHS):
            model.train_epoch(X_train, y_oh)
        metrics = evaluate(model, X_test, y_test)
        entry = {"hidden_size": hidden, "learning_rate": lr, "alpha": alpha, **metrics}
        all_results.append(entry)
        if metrics["accuracy"] > best_score:
            best_score = metrics["accuracy"]
            best_params = {"hidden_size": hidden, "learning_rate": lr, "alpha": alpha}
            best_model = model

    return best_model, best_params, all_results


def plot_training_loss(model_class, X_train, y_train, n_classes, params, path):
    model = MLP(X_train.shape[1], params["hidden_size"], n_classes,
                params["learning_rate"], params["alpha"], SEED)
    y_oh = one_hot(y_train, n_classes)
    losses = []
    for epoch in range(MAX_EPOCHS):
        loss = model.train_epoch(X_train, y_oh)
        losses.append(loss)

    fig, ax = plt.subplots(figsize=(6, 4))
    ax.plot(losses, linewidth=1.5, color="#2c7bb6")
    ax.set_xlabel("Epoch")
    ax.set_ylabel("Cross-entropy loss")
    ax.set_title("Training Loss Curve")
    ax.grid(True, alpha=0.3)
    fig.tight_layout()
    with PdfPages(path) as pdf:
        pdf.savefig(fig)
    plt.close(fig)


def plot_confusion_matrix(model, X_test, y_test, class_names, path):
    preds = model.predict(X_test)
    n = len(class_names)
    cm = np.zeros((n, n), dtype=int)
    for true, pred in zip(y_test, preds):
        cm[true][pred] += 1

    fig, ax = plt.subplots(figsize=(5, 4))
    im = ax.imshow(cm, cmap="Blues")
    ax.set_xticks(range(n))
    ax.set_yticks(range(n))
    short_names = [name.replace("Iris-", "") for name in class_names.values()]
    ax.set_xticklabels(short_names, rotation=45, ha="right")
    ax.set_yticklabels(short_names)
    ax.set_xlabel("Predicted")
    ax.set_ylabel("True")
    ax.set_title("Confusion Matrix")
    for i in range(n):
        for j in range(n):
            color = "white" if cm[i, j] > cm.max() / 2 else "black"
            ax.text(j, i, str(cm[i, j]), ha="center", va="center", color=color, fontsize=14)
    fig.colorbar(im)
    fig.tight_layout()
    with PdfPages(path) as pdf:
        pdf.savefig(fig)
    plt.close(fig)


def plot_hyperparameter_heatmap(all_results, path):
    fig, axes = plt.subplots(1, 3, figsize=(14, 4))

    for idx, alpha in enumerate(ALPHAS):
        subset = [r for r in all_results if r["alpha"] == alpha]
        h_vals = sorted(set(r["hidden_size"] for r in subset))
        lr_vals = sorted(set(r["learning_rate"] for r in subset))
        grid = np.zeros((len(lr_vals), len(h_vals)))
        for r in subset:
            i = lr_vals.index(r["learning_rate"])
            j = h_vals.index(r["hidden_size"])
            grid[i, j] = r["accuracy"]
        im = axes[idx].imshow(grid, cmap="YlOrRd", vmin=0.3, vmax=1.0, aspect="auto")
        axes[idx].set_xticks(range(len(h_vals)))
        axes[idx].set_xticklabels(h_vals)
        axes[idx].set_yticks(range(len(lr_vals)))
        axes[idx].set_yticklabels([f"{lr:.3f}" for lr in lr_vals])
        axes[idx].set_xlabel("Hidden size")
        axes[idx].set_ylabel("Learning rate")
        axes[idx].set_title(f"$\\alpha = {alpha}$")
        for i in range(len(lr_vals)):
            for j in range(len(h_vals)):
                axes[idx].text(j, i, f"{grid[i,j]:.2f}", ha="center", va="center", fontsize=8)

    fig.suptitle("Hyperparameter Search: Accuracy by Configuration", y=1.02)
    fig.tight_layout()
    with PdfPages(path) as pdf:
        pdf.savefig(fig)
    plt.close(fig)


def main():
    os.makedirs("figures", exist_ok=True)
    os.makedirs("results", exist_ok=True)

    X, y, class_names = load_data("data/iris.csv")
    X_train, X_test, y_train, y_test = train_test_split(X, y, TEST_SPLIT, SEED)
    X_train, X_test = normalize(X_train, X_test)
    n_classes = len(class_names)

    best_model, best_params, all_results = grid_search(
        X_train, y_train, X_test, y_test, n_classes
    )

    metrics = evaluate(best_model, X_test, y_test)
    metrics.update({
        "best_hidden_size": best_params["hidden_size"],
        "best_learning_rate": best_params["learning_rate"],
        "best_alpha": best_params["alpha"],
        "n_train": len(X_train),
        "n_test": len(X_test),
        "n_features": X_train.shape[1],
        "n_classes": n_classes,
        "n_configs_searched": len(all_results),
        "max_epochs": MAX_EPOCHS,
    })
    json.dump(metrics, open("results/metrics.json", "w"), indent=2)
    json.dump(all_results, open("results/hyperparameter_search.json", "w"), indent=2)

    plot_training_loss(MLP, X_train, y_train, n_classes, best_params, "figures/training_loss.pdf")
    plot_confusion_matrix(best_model, X_test, y_test, class_names, "figures/confusion_matrix.pdf")
    plot_hyperparameter_heatmap(all_results, "figures/hparam_search.pdf")

    print(f"Best params: hidden={best_params['hidden_size']}, "
          f"lr={best_params['learning_rate']}, alpha={best_params['alpha']}")
    print(f"Test accuracy: {metrics['accuracy']}")


if __name__ == "__main__":
    main()
