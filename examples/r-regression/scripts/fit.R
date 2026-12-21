# Fits yield ~ nitrogen + rainfall by least squares and writes the metrics and a figure.
d <- read.csv("data/yield.csv")
fit <- lm(yield ~ nitrogen + rainfall, data = d)
s <- summary(fit)

dir.create("results", showWarnings = FALSE)
dir.create("figures", showWarnings = FALSE)

json <- sprintf(
  '{"n": %d, "r_squared": %.4f, "slope_nitrogen": %.4f, "rmse": %.4f}\n',
  nrow(d), s$r.squared, coef(fit)[["nitrogen"]], sqrt(mean(residuals(fit)^2))
)
writeLines(json, "results/metrics.json", sep = "")

pdf("figures/fit.pdf", width = 4.5, height = 3.6)
plot(fitted(fit), d$yield, xlab = "Fitted yield (t/ha)", ylab = "Observed yield (t/ha)", pch = 19, cex = 0.7)
abline(0, 1, lty = 2)
dev.off()
