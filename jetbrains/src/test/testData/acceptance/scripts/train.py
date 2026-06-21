import json, os, random
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt

SEED = 0
EPOCHS = 20
LR = 0.05   # change this in the demo to trigger staleness

def main():
    random.seed(SEED)
    os.makedirs("figures", exist_ok=True)
    os.makedirs("results", exist_ok=True)
    loss = [1.0]
    for _ in range(EPOCHS):
        loss.append(max(0.05, loss[-1] * (1 - LR) + random.uniform(-0.01, 0.01)))
    plt.figure()
    plt.plot(loss)
    plt.xlabel("epoch"); plt.ylabel("loss")
    plt.savefig("figures/loss.png")
    accuracy = round(1 - loss[-1], 4)
    json.dump({"accuracy": accuracy}, open("results/metrics.json", "w"))

if __name__ == "__main__":
    main()
