# Writes data/yield.csv: synthetic data with a fixed seed. Run it only to rebuild the CSV.
set.seed(2026)
n <- 60
nitrogen <- round(runif(n, 20, 120), 1)
rainfall <- round(runif(n, 300, 700), 0)
yield <- round(1.5 + 0.035 * nitrogen + 0.004 * rainfall + rnorm(n, sd = 0.35), 2)
write.csv(data.frame(nitrogen, rainfall, yield), "data/yield.csv", row.names = FALSE, quote = FALSE)
