//! Gradient training of the evaluation weights.
//!
//! Every position is reduced to how often each weight was used (exact, because the evaluation is
//! linear in its weights once tapering is fixed). The predicted win probability is
//! sigmoid(k * eval); the target blends the game result with the search score.
use crate::eval::params::*;
use crate::eval::{evaluate_with, Coefs, MAX_PHASE, S};
use crate::position::Position;
use crate::types::*;
use std::sync::Arc;

struct Row {
    start: u32,
    len: u16,
    /// Middlegame share and scaled endgame share.
    mg: f32,
    eg: f32,
    score: f32,
    result: f32,
}
#[derive(Default)]
pub struct Dataset {
    rows: Vec<Row>,
    idx: Vec<u16>,
    cnt: Vec<i8>,
}

#[derive(Clone, Copy)]
pub struct TuneConfig {
    pub epochs: usize,
    pub rate: f32,
    /// Weight of the game result against the search score in the target.
    pub result_share: f32,
    /// Pull toward the starting weights, shared over all rows: strong for small samples, which
    /// would otherwise overfit, and negligible for a million positions.
    pub decay: f32,
}
impl Default for TuneConfig {
    fn default() -> Self {
        TuneConfig { epochs: 40, rate: 1.0, result_share: 0.6, decay: 0.5 }
    }
}
pub struct TuneReport {
    pub params: Params,
    pub k: f32,
    pub train: (f64, f64),
    pub holdout: (f64, f64),
    pub rows: usize,
}

fn sig(x: f32) -> f32 {
    1.0 / (1.0 + (-x).exp())
}

impl Dataset {
    pub fn len(&self) -> usize {
        self.rows.len()
    }
    pub fn is_empty(&self) -> bool {
        self.rows.is_empty()
    }
    /// Returns false for positions the static evaluation is not meant to judge.
    pub fn push(&mut self, fen: &str, score: i32, result: f32, base: &Arc<Params>) -> bool {
        let Ok(p) = Position::from_fen(fen, base) else { return false };
        if p.in_check() || crate::eval::endgame::known(&p).is_some() || crate::eval::endgame::mop_up(&p) != 0 {
            return false;
        }
        let mut c = Coefs(vec![0; COUNT]);
        let (_, _, scale) = evaluate_with(&p, None, &mut c);
        let start = self.idx.len() as u32;
        for (i, &n) in c.0.iter().enumerate() {
            if n != 0 {
                self.idx.push(i as u16);
                self.cnt.push(n.clamp(-127, 127) as i8);
            }
        }
        let ph = p.phase.min(MAX_PHASE) as f32 / MAX_PHASE as f32;
        self.rows.push(Row {
            start,
            len: (self.idx.len() as u32 - start) as u16,
            mg: ph,
            eg: (1.0 - ph) * scale as f32 / 64.0,
            score: score as f32,
            result,
        });
        true
    }

    fn eval(&self, r: &Row, w: &[[f32; 2]]) -> f32 {
        let (a, b) = (r.start as usize, r.start as usize + r.len as usize);
        let (mut mg, mut eg) = (0.0, 0.0);
        for (&i, &c) in self.idx[a..b].iter().zip(&self.cnt[a..b]) {
            let v = &w[i as usize];
            mg += v[0] * c as f32;
            eg += v[1] * c as f32;
        }
        mg * r.mg + eg * r.eg
    }

    fn loss(&self, order: &[u32], w: &[[f32; 2]], k: f32, share: f32) -> f64 {
        let mut e = 0.0f64;
        for &i in order {
            let r = &self.rows[i as usize];
            let t = share * r.result + (1.0 - share) * sig(k * r.score);
            e += (sig(k * self.eval(r, w)) - t).powi(2) as f64;
        }
        e / order.len().max(1) as f64
    }

    pub fn tune(&self, base: &Params, cfg: TuneConfig, seed: u64, log: &mut dyn FnMut(usize, f64, f64)) -> TuneReport {
        let init: Vec<[f32; 2]> = base.w.iter().map(|s| [s.mg() as f32, s.eg() as f32]).collect();
        let mut w = init.clone();
        let mut order: Vec<u32> = (0..self.rows.len() as u32).collect();
        let mut rng = Rng::new(seed);
        // Rows are stored game by game, so the tail is made of whole games. Splitting single
        // positions at random would leak near-identical neighbours into the held-back set.
        let hold = order.split_off(order.len() - order.len() / 10);
        for i in (1..order.len()).rev() {
            order.swap(i, rng.below(i + 1));
        }

        // k maps centipawns to win probability; fit it once to the results so that the scale of
        // the weights stays put during training.
        let probe = &order[..order.len().min(200_000)];
        let (mut lo, mut hi) = (0.0005f32, 0.02f32);
        for _ in 0..24 {
            let (a, b) = (lo + (hi - lo) * 0.382, lo + (hi - lo) * 0.618);
            if self.loss(probe, &init, a, 1.0) < self.loss(probe, &init, b, 1.0) { hi = b } else { lo = a }
        }
        let k = (lo + hi) / 2.0;
        let share = cfg.result_share;
        let before = (self.loss(&order, &w, k, share), self.loss(&hold, &w, k, share));

        // Adam on mini-batches.
        let decay = cfg.decay / order.len().max(1) as f32;
        let batch = (order.len() / 40).clamp(32, 16384);
        let mut m = vec![[0f32; 2]; COUNT];
        let mut v = vec![[0f32; 2]; COUNT];
        let mut step = 0i32;
        let (mut best, mut best_w) = (before.1, w.clone());
        for ep in 0..cfg.epochs {
            for i in (1..order.len()).rev() {
                order.swap(i, rng.below(i + 1));
            }
            let rate = cfg.rate * (1.0 - 0.9 * ep as f32 / cfg.epochs.max(1) as f32);
            for chunk in order.chunks(batch) {
                let mut g = vec![[0f32; 2]; COUNT];
                for &i in chunk {
                    let r = &self.rows[i as usize];
                    let t = share * r.result + (1.0 - share) * sig(k * r.score);
                    let s = sig(k * self.eval(r, &w));
                    let d = (s - t) * s * (1.0 - s);
                    let (a, b) = (r.start as usize, r.start as usize + r.len as usize);
                    for (&i, &c) in self.idx[a..b].iter().zip(&self.cnt[a..b]) {
                        g[i as usize][0] += d * c as f32 * r.mg;
                        g[i as usize][1] += d * c as f32 * r.eg;
                    }
                }
                step += 1;
                let (c1, c2) = (1.0 - 0.9f32.powi(step), 1.0 - 0.999f32.powi(step));
                for i in 0..COUNT {
                    for j in 0..2 {
                        let gr = g[i][j] / chunk.len() as f32 + decay * (w[i][j] - init[i][j]);
                        m[i][j] = 0.9 * m[i][j] + 0.1 * gr;
                        v[i][j] = 0.999 * v[i][j] + 0.001 * gr * gr;
                        w[i][j] -= rate * (m[i][j] / c1) / ((v[i][j] / c2).sqrt() + 1e-8);
                    }
                }
            }
            let (tr, ho) = (self.loss(probe_of(&order), &w, k, share), self.loss(&hold, &w, k, share));
            log(ep + 1, tr, ho);
            if ho < best || hold.is_empty() {
                best = ho;
                best_w = w.clone();
            }
        }
        let after = (self.loss(&order, &best_w, k, share), self.loss(&hold, &best_w, k, share));
        let out = best_w.iter().map(|x| S::new(clamp(x[0]), clamp(x[1]))).collect();
        TuneReport { params: Params::from_weights(out), k, train: (before.0, after.0), holdout: (before.1, after.1), rows: self.rows.len() }
    }
}
fn probe_of(o: &[u32]) -> &[u32] {
    &o[..o.len().min(100_000)]
}
fn clamp(x: f32) -> i32 {
    (x.round() as i32).clamp(-3000, 3000)
}
