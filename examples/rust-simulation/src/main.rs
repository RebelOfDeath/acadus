//! Monte Carlo estimate of pi: sample points in the unit square and count how many fall
//! inside the quarter circle. The generator is SplitMix64 with a fixed seed, so every run
//! gives the same numbers.

use std::fs;

const SEED: u64 = 2026;
const SAMPLES: u64 = 2_000_000;

struct SplitMix64(u64);

impl SplitMix64 {
    fn next_u64(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }

    /// A uniform number in [0, 1) from the top 53 bits.
    fn next_f64(&mut self) -> f64 {
        (self.next_u64() >> 11) as f64 / (1u64 << 53) as f64
    }
}

fn main() {
    let mut rng = SplitMix64(SEED);
    let mut inside: u64 = 0;
    for _ in 0..SAMPLES {
        let x = rng.next_f64();
        let y = rng.next_f64();
        if x * x + y * y <= 1.0 {
            inside += 1;
        }
    }
    let p = inside as f64 / SAMPLES as f64;
    let pi_estimate = 4.0 * p;
    let std_error = 4.0 * (p * (1.0 - p) / SAMPLES as f64).sqrt();

    fs::create_dir_all("results").expect("cannot create results/");
    let json = format!(
        "{{\"seed\": {}, \"samples\": {}, \"pi_estimate\": {:.6}, \"std_error\": {:.6}}}\n",
        SEED, SAMPLES, pi_estimate, std_error
    );
    fs::write("results/sim.json", json).expect("cannot write results/sim.json");
}
