//! Fixed-node self-play. Games start from short random openings that the engine itself judges
//! balanced; the recorded scores and results are the training data.
use crate::eval::params::Params;
use crate::position::Position;
use crate::search::{Limits, Searcher};
use crate::types::*;
use std::sync::Arc;

pub struct Sample {
    pub fen: String,
    /// Search score, White-relative.
    pub score: i32,
}
pub struct Game {
    pub start: String,
    pub moves: Vec<Move>,
    pub samples: Vec<Sample>,
    /// 1.0 White win, 0.5 draw, 0.0 Black win.
    pub result: f32,
    pub reason: &'static str,
}

/// A random but playable opening position: `plies` random moves, then |score| below 120.
pub fn opening(rng: &mut Rng, s: &mut Searcher, params: &Arc<Params>) -> Position {
    loop {
        let mut p = Position::start(params);
        let plies = 6 + rng.below(4);
        for _ in 0..plies {
            let l = p.legal_moves();
            if l.len == 0 {
                break;
            }
            p.make(l.m[rng.below(l.len)]);
        }
        if !p.has_legal_move() {
            continue;
        }
        let r = s.search(&p, &Limits { nodes: Some(4000), multipv: 1, ..Default::default() }, &mut |_| {});
        if r[0].score.abs() <= 120 {
            // Forget the random moves so that they do not count toward repetition.
            return Position::from_fen(&p.fen(), params).unwrap();
        }
    }
}

/// Plays one game. `players[0]` has White; each side uses its own searcher and weights.
pub fn play(start: &Position, players: [&mut Searcher; 2], params: [&Arc<Params>; 2], nodes: u64) -> Game {
    let fen = start.fen();
    let mut pos = [Position::from_fen(&fen, params[0]).unwrap(), Position::from_fen(&fen, params[1]).unwrap()];
    let mut g = Game { start: fen, moves: vec![], samples: vec![], result: 0.5, reason: "" };
    let [a, b] = players;
    a.clear();
    b.clear();
    let ply = [a, b];
    let (mut won, mut flat) = (0i32, 0);
    loop {
        let us = pos[0].stm;
        let p = &pos[us];
        if !p.has_legal_move() {
            g.result = if !p.in_check() { 0.5 } else if us == WHITE { 0.0 } else { 1.0 };
            g.reason = if p.in_check() { "checkmate" } else { "stalemate" };
            break;
        }
        if p.half >= 100 || p.insufficient_material() || p.repetitions() >= 2 {
            g.reason = "draw by rule";
            break;
        }
        if g.moves.len() >= 400 {
            g.reason = "length";
            break;
        }
        let r = ply[us].search(p, &Limits { nodes: Some(nodes), multipv: 1, ..Default::default() }, &mut |_| {});
        let (m, s) = (r[0].pv[0], r[0].score);
        let white = if us == WHITE { s } else { -s };
        won = if white > 1000 { won.max(0) + 1 } else if white < -1000 { won.min(0) - 1 } else { 0 };
        flat = if g.moves.len() > 80 && s.abs() <= 6 { flat + 1 } else { 0 };
        if won.abs() >= 5 {
            g.result = if won > 0 { 1.0 } else { 0.0 };
            g.reason = "decisive score";
            break;
        }
        if flat >= 12 {
            g.reason = "level score";
            break;
        }
        if !p.in_check() && m.is_quiet() && s.abs() < 1500 {
            g.samples.push(Sample { fen: p.fen(), score: white });
        }
        pos[0].make(m);
        pos[1].make(m);
        g.moves.push(m);
    }
    g
}

#[derive(Default, Clone, Copy, Debug)]
pub struct Tally {
    pub win: u32,
    pub draw: u32,
    pub loss: u32,
}
impl Tally {
    pub fn games(&self) -> u32 {
        self.win + self.draw + self.loss
    }
    pub fn score(&self) -> f64 {
        (self.win as f64 + 0.5 * self.draw as f64) / self.games().max(1) as f64
    }
    /// Elo difference and its 95% margin.
    pub fn elo(&self) -> (f64, f64) {
        let n = self.games().max(1) as f64;
        let s = self.score();
        let var = (self.win as f64 * (1.0 - s).powi(2) + self.draw as f64 * (0.5 - s).powi(2) + self.loss as f64 * s * s) / n;
        let se = (var / n).sqrt();
        let e = |x: f64| -400.0 * (1.0 / x.clamp(0.001, 0.999) - 1.0).log10();
        (e(s), (e(s + 1.96 * se) - e(s - 1.96 * se)) / 2.0)
    }
}

/// One opening played twice with colours reversed; the tally is from `a`'s point of view.
pub fn match_pair(a: &Arc<Params>, b: &Arc<Params>, sa: &mut Searcher, sb: &mut Searcher, nodes: u64, seed: u64) -> Tally {
    let mut rng = Rng::new(seed);
    let start = opening(&mut rng, sa, b);
    let mut t = Tally::default();
    for a_white in [true, false] {
        let g = if a_white {
            play(&start, [&mut *sa, &mut *sb], [a, b], nodes)
        } else {
            play(&start, [&mut *sb, &mut *sa], [b, a], nodes)
        };
        let s = if a_white { g.result } else { 1.0 - g.result };
        if s > 0.75 {
            t.win += 1
        } else if s < 0.25 {
            t.loss += 1
        } else {
            t.draw += 1
        }
    }
    t
}
