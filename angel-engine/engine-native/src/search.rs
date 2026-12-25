//! Angel's search: iterative-deepening principal variation search on a negamax framework with
//! quiescence, a transposition table, selective pruning, reductions and extensions.
use crate::clock;
use crate::eval::{evaluate, PawnCache};
use crate::position::{Position, SEE_VALUE};
use crate::tt::*;
use crate::types::*;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

#[derive(Clone, Debug, Default)]
pub struct Limits {
    pub depth: Option<i32>,
    pub nodes: Option<u64>,
    /// Fixed time per move in ms.
    pub movetime: Option<f64>,
    /// Remaining time and increment for both sides.
    pub time: [Option<f64>; 2],
    pub inc: [f64; 2],
    pub movestogo: Option<u32>,
    pub mate: Option<i32>,
    pub searchmoves: Vec<Move>,
    pub multipv: usize,
}

#[derive(Clone, Debug)]
pub struct RootLine {
    pub score: i32,
    pub depth: i32,
    pub seldepth: usize,
    pub pv: Vec<Move>,
}

#[derive(Clone, Debug)]
pub struct Report<'a> {
    pub depth: i32,
    pub multipv: usize,
    pub line: &'a RootLine,
    pub nodes: u64,
    pub ms: f64,
    pub hashfull: usize,
}

#[derive(Clone, Copy, Default)]
struct Frame {
    eval: i32,
    mv: Move,
    piece: usize,
    killers: [Move; 2],
    excluded: Move,
}

const HIST_MAX: i32 = 16384;
type PieceTo = [[i16; 64]; 12];

pub struct Searcher {
    pub tt: Table,
    pawns: PawnCache,
    pub nodes: u64,
    pub stop: Arc<AtomicBool>,
    stopped: bool,
    /// False during the first iteration, which must complete so there is always a move.
    may_stop: bool,
    start: f64,
    soft: f64,
    hard: f64,
    node_limit: u64,
    seldepth: usize,
    /// When off, move ordering uses only the hash move and generation order (for tests).
    pub ordering: bool,
    history: Box<[[[i16; 64]; 64]; 2]>,
    captures: Box<[[[i16; 6]; 64]; 12]>,
    counter: Box<[[Move; 64]; 12]>,
    cont: Box<[[PieceTo; 64]; 12]>,
    corr: Box<[[i32; 4096]; 2]>,
    lmr: Box<[[i32; 64]; 64]>,
    frames: Box<[Frame; MAX_PLY + 8]>,
    pv: Box<[[Move; MAX_PLY + 1]; MAX_PLY + 1]>,
    pv_len: [usize; MAX_PLY + 1],
    root_skip: Vec<Move>,
    root_only: Vec<Move>,
    root_ply_limit: i32,
}

fn boxed<T: Clone, const N: usize>(v: T) -> Box<[T; N]> {
    vec![v; N].into_boxed_slice().try_into().ok().unwrap()
}

impl Searcher {
    pub fn new(hash_mb: usize) -> Searcher {
        let mut lmr = boxed([0; 64]);
        for d in 1..64usize {
            for m in 1..64usize {
                lmr[d][m] = (0.8 + (d as f64).ln() * (m as f64).ln() / 2.2) as i32;
            }
        }
        Searcher {
            tt: Table::new(hash_mb),
            pawns: PawnCache::new(),
            nodes: 0,
            stop: Arc::new(AtomicBool::new(false)),
            stopped: false,
            may_stop: true,
            start: 0.0,
            soft: f64::MAX,
            hard: f64::MAX,
            node_limit: u64::MAX,
            seldepth: 0,
            ordering: true,
            history: boxed([[0; 64]; 64]),
            captures: boxed([[0; 6]; 64]),
            counter: boxed([Move::NONE; 64]),
            cont: boxed([[[0; 64]; 12]; 64]),
            corr: boxed([0; 4096]),
            lmr,
            frames: boxed(Frame::default()),
            pv: boxed([Move::NONE; MAX_PLY + 1]),
            pv_len: [0; MAX_PLY + 1],
            root_skip: vec![],
            root_only: vec![],
            root_ply_limit: 0,
        }
    }

    pub fn set_hash(&mut self, mb: usize) {
        self.tt = Table::new(mb);
    }
    pub fn clear(&mut self) {
        self.tt.clear();
        self.pawns.clear();
        self.clear_heuristics();
    }
    /// Evaluation weights changed: cached scores no longer apply.
    pub fn weights_changed(&mut self) {
        self.clear();
    }
    fn clear_heuristics(&mut self) {
        self.history.iter_mut().flatten().flatten().for_each(|v| *v = 0);
        self.captures.iter_mut().flatten().flatten().for_each(|v| *v = 0);
        self.counter.iter_mut().flatten().for_each(|v| *v = Move::NONE);
        self.cont.iter_mut().flatten().flatten().flatten().for_each(|v| *v = 0);
        self.corr.iter_mut().flatten().for_each(|v| *v = 0);
    }
    pub fn elapsed(&self) -> f64 {
        clock::now_ms() - self.start
    }

    fn plan_time(&mut self, p: &Position, l: &Limits) {
        self.soft = f64::MAX;
        self.hard = f64::MAX;
        if let Some(t) = l.movetime {
            self.soft = t;
            self.hard = t;
        } else if let Some(t) = l.time[p.stm] {
            let inc = l.inc[p.stm];
            let usable = (t - 30.0).max(1.0);
            let mtg = l.movestogo.unwrap_or(28).clamp(1, 40) as f64;
            let base = (usable / mtg + inc * 0.75).min(usable * 0.5);
            self.soft = base * 0.7;
            self.hard = (base * 3.0).min(usable * 0.6);
        }
        self.node_limit = l.nodes.unwrap_or(u64::MAX);
    }

    #[inline(always)]
    fn check_stop(&mut self) {
        if !self.may_stop {
            return;
        }
        if self.nodes >= self.node_limit {
            self.stopped = true;
        } else if self.nodes & 1023 == 0
            && (self.stop.load(Ordering::Relaxed) || clock::host_stop() || self.elapsed() >= self.hard)
        {
            self.stopped = true;
        }
    }

    /// Runs a search and returns the best `limits.multipv` lines, best first. Depth 1 always
    /// completes, so a legal position always yields at least one line.
    pub fn search(&mut self, pos: &Position, limits: &Limits, report: &mut dyn FnMut(&Report)) -> Vec<RootLine> {
        self.start = clock::now_ms();
        self.nodes = 0;
        self.stopped = false;
        self.plan_time(pos, limits);
        self.tt.new_search();
        self.frames.iter_mut().for_each(|f| *f = Frame::default());
        let mut p = pos.clone();
        let legal = p.legal_moves();
        self.root_only = limits.searchmoves.iter().copied().filter(|m| legal.as_slice().contains(m)).collect();
        let n_root = if self.root_only.is_empty() { legal.len } else { self.root_only.len() };
        if n_root == 0 {
            return vec![];
        }
        let multipv = limits.multipv.clamp(1, n_root);
        let max_depth = limits.depth.unwrap_or(MAX_PLY as i32 - 8).clamp(1, MAX_PLY as i32 - 8);
        let mut lines: Vec<RootLine> = vec![];
        let mut stable = 0;
        let mut prev_best = Move::NONE;
        for depth in 1..=max_depth {
            self.may_stop = depth > 1;
            self.root_ply_limit = 2 * depth + 10;
            let mut found: Vec<RootLine> = vec![];
            for i in 0..multipv {
                self.root_skip = found.iter().map(|l| l.pv[0]).collect();
                self.seldepth = 0;
                let guess = lines.get(i).map(|l| l.score);
                let Some(line) = self.aspirate(&mut p, depth, guess) else { break };
                found.push(line);
                if self.stopped {
                    break;
                }
            }
            if self.stopped && depth > 1 {
                // Use a partially searched iteration only for its first line, and only when that
                // line is a completed root move (aspirate returns None otherwise).
                if let Some(l) = found.into_iter().next() {
                    if let Some(i) = lines.iter().position(|x| x.pv[0] == l.pv[0]) {
                        lines.remove(i);
                    } else if lines.len() == multipv {
                        lines.pop();
                    }
                    lines.insert(0, l);
                    // Its score may have dropped below a line from the previous iteration.
                    lines.sort_by_key(|l| -l.score);
                    let (ms, hashfull) = (self.elapsed(), self.tt.hashfull());
                    for (i, l) in lines.iter().enumerate() {
                        report(&Report { depth: l.depth, multipv: i + 1, line: l, nodes: self.nodes, ms, hashfull });
                    }
                }
                break;
            }
            found.sort_by_key(|l| -l.score);
            lines = found;
            let ms = self.elapsed();
            let hashfull = self.tt.hashfull();
            for (i, l) in lines.iter().enumerate() {
                report(&Report { depth, multipv: i + 1, line: l, nodes: self.nodes, ms, hashfull });
            }
            if self.stopped {
                break;
            }
            let best = lines[0].pv[0];
            stable = if best == prev_best { stable + 1 } else { 0 };
            prev_best = best;
            if limits.movetime.is_none() {
                let f = [1.6, 1.2, 1.0, 0.85, 0.75][stable.min(4)];
                if ms >= self.soft * f {
                    break;
                }
                if self.soft < f64::MAX && n_root == 1 && depth >= 6 {
                    break;
                }
            }
            if let Some(m) = limits.mate {
                if lines[0].score >= MATE - 2 * m {
                    break;
                }
            }
            // A proven mate cannot improve once searched beyond its length.
            if limits.depth.is_none() && lines.iter().all(|l| l.score.abs() >= MATE_BOUND && depth > 2 * (MATE - l.score.abs()) + 2) {
                break;
            }
        }
        self.root_skip.clear();
        lines
    }

    fn aspirate(&mut self, p: &mut Position, depth: i32, guess: Option<i32>) -> Option<RootLine> {
        let mut delta = 14;
        let (mut a, mut b) = (-INF, INF);
        if let (Some(g), true) = (guess, depth >= 5) {
            if g.abs() < MATE_BOUND {
                a = (g - delta).max(-INF);
                b = (g + delta).min(INF);
            }
        }
        let mut reduce = 0;
        loop {
            self.pv_len[0] = 0;
            let s = self.negamax::<true>(p, a, b, (depth - reduce).max(1), 0, false);
            if self.stopped {
                // The root PV is only written when a root move finished above alpha.
                if self.pv_len[0] > 0 && s > a && s < b {
                    return Some(self.root_line(s, depth));
                }
                return None;
            }
            if s <= a && a > -INF {
                b = (a + b) / 2;
                a = (s - delta).max(-INF);
                reduce = 0;
            } else if s >= b && b < INF {
                b = (s + delta).min(INF);
                reduce = (reduce + 1).min(2);
            } else {
                return Some(self.root_line(s, depth));
            }
            delta += delta;
            if delta > 700 {
                a = -INF;
                b = INF;
            }
        }
    }
    fn root_line(&self, score: i32, depth: i32) -> RootLine {
        RootLine { score, depth, seldepth: self.seldepth, pv: self.pv[0][..self.pv_len[0]].to_vec() }
    }

    fn corrected(&self, p: &Position, raw: i32) -> i32 {
        let c = self.corr[p.stm][p.pawn_key as usize & 4095] / 256;
        (raw + c).clamp(-MATE_BOUND + 1, MATE_BOUND - 1)
    }

    #[inline]
    fn set_pv(&mut self, ply: usize, m: Move) {
        let n = self.pv_len[ply + 1];
        let (head, tail) = self.pv.split_at_mut(ply + 1);
        head[ply][0] = m;
        head[ply][1..=n].copy_from_slice(&tail[0][..n]);
        self.pv_len[ply] = n + 1;
    }

    fn negamax<const PV: bool>(&mut self, p: &mut Position, mut alpha: i32, mut beta: i32, mut depth: i32, ply: usize, cut: bool) -> i32 {
        let root = ply == 0;
        self.pv_len[ply] = 0;
        let in_check = p.in_check();
        if in_check && !root && (ply as i32) < self.root_ply_limit {
            depth += 1; // check extension
        }
        if depth <= 0 {
            return self.qsearch::<PV>(p, alpha, beta, ply, 0);
        }
        self.nodes += 1;
        self.check_stop();
        if self.stopped && !root {
            return 0;
        }
        self.seldepth = self.seldepth.max(ply);
        let excluded = self.frames[ply].excluded;
        if !root {
            if p.is_search_draw(ply) {
                return 0;
            }
            if ply >= MAX_PLY - 2 {
                return if in_check { 0 } else { evaluate(p, &mut self.pawns) };
            }
            // Mate distance pruning.
            alpha = alpha.max(-MATE + ply as i32);
            beta = beta.min(MATE - ply as i32 - 1);
            if alpha >= beta {
                return alpha;
            }
        }

        let hit = if excluded == Move::NONE { self.tt.probe(p.key, ply) } else { None };
        let mut tt_move = hit.map_or(Move::NONE, |h| h.mv);
        if let Some(h) = hit {
            if !PV && h.depth >= depth && p.half < 90 {
                let ok = match h.bound {
                    BOUND_EXACT => true,
                    BOUND_LOWER => h.score >= beta,
                    _ => h.score <= alpha,
                };
                if ok {
                    return h.score;
                }
            }
        }
        if root && !self.root_skip.is_empty() {
            tt_move = Move::NONE;
        }

        let raw = if in_check {
            -INF
        } else if excluded != Move::NONE {
            self.frames[ply].eval
        } else if let Some(h) = hit.filter(|h| h.eval > -INF) {
            h.eval
        } else {
            evaluate(p, &mut self.pawns)
        };
        let mut eval = if in_check { -INF } else if excluded != Move::NONE { raw } else { self.corrected(p, raw) };
        self.frames[ply].eval = eval;
        let static_eval = eval;
        if let Some(h) = hit {
            // A search result is a better estimate than the static evaluation.
            if !in_check && (h.bound == BOUND_EXACT || h.bound == BOUND_LOWER && h.score > eval || h.bound == BOUND_UPPER && h.score < eval) {
                eval = h.score;
            }
        }
        let improving = !in_check && ply >= 2 && self.frames[ply - 2].eval != -INF && static_eval > self.frames[ply - 2].eval;
        self.frames[ply + 1].killers = [Move::NONE; 2];
        self.frames[ply + 1].excluded = Move::NONE;

        if !PV && !in_check && excluded == Move::NONE {
            // Reverse futility: far above beta, a quiet position will not fall below it.
            if depth <= 7 && eval - 75 * (depth - improving as i32) >= beta && eval < MATE_BOUND && beta > -MATE_BOUND {
                return (eval + beta) / 2;
            }
            // Razoring: hopeless at low depth, confirm with quiescence.
            if depth <= 3 && eval + 220 * depth < alpha {
                let s = self.qsearch::<false>(p, alpha, alpha + 1, ply, 0);
                if s <= alpha {
                    return s;
                }
            }
            // Null move: if passing still holds beta, a real move will too. Skipped without
            // pieces because of zugzwang.
            if depth >= 3 && eval >= beta && static_eval + 20 * depth >= beta + 60 && p.has_pieces(p.stm) && self.frames[ply.saturating_sub(1)].mv != Move::NONE && beta > -MATE_BOUND {
                let r = 3 + depth / 4 + ((eval - beta) / 180).min(3);
                self.frames[ply].mv = Move::NONE;
                p.make_null();
                let s = -self.negamax::<false>(p, -beta, -beta + 1, depth - r, ply + 1, !cut);
                p.unmake_null();
                if self.stopped {
                    return 0;
                }
                if s >= beta {
                    return if s >= MATE_BOUND { beta } else { s };
                }
            }
        }
        // Without a hash move, a shallower search is worth more than a badly ordered deep one.
        if tt_move == Move::NONE && depth >= 5 && (PV || cut) && excluded == Move::NONE && !root {
            depth -= 1;
        }

        let list = p.legal_moves();
        if list.len == 0 {
            return if in_check { -MATE + ply as i32 } else { 0 };
        }
        let mut scores = [0i32; 256];
        self.score_moves(p, &list, tt_move, ply, &mut scores);
        let mut moves = list.m;
        let n = list.len;

        let prev = if ply > 0 { self.frames[ply - 1] } else { Frame::default() };
        let (old_alpha, us) = (alpha, p.stm);
        let (mut best, mut best_move) = (-INF, Move::NONE);
        let mut searched = 0;
        let mut quiets: [Move; 64] = [Move::NONE; 64];
        let mut nq = 0;
        let mut caps: [Move; 32] = [Move::NONE; 32];
        let mut nc = 0;
        let mut skip_quiets = false;
        let checks = p.check_map();

        for i in 0..n {
            // Selection sort step: most nodes cut off after a few moves.
            let mut b = i;
            for j in i + 1..n {
                if scores[j] > scores[b] {
                    b = j;
                }
            }
            moves.swap(i, b);
            scores.swap(i, b);
            let m = moves[i];
            if m == excluded {
                continue;
            }
            if root && (self.root_skip.contains(&m) || !self.root_only.is_empty() && !self.root_only.contains(&m)) {
                continue;
            }
            let quiet = m.is_quiet();
            let pc = p.board[m.from()] as usize;
            let gives_check = p.gives_check(m, &checks);
            let hist = if quiet { self.quiet_history(p, m, ply) } else { 0 };

            // Shallow pruning, never while being mated.
            if !root && best > -MATE_BOUND && p.has_pieces(us) {
                let lmr_d = (depth - self.lmr[depth.min(63) as usize][(searched as usize).min(63)]).max(0);
                if quiet {
                    if skip_quiets && !gives_check {
                        continue;
                    }
                    if !in_check && !gives_check && depth <= 8 && searched >= (3 + depth * depth) / (2 - improving as i32) {
                        skip_quiets = true;
                        continue;
                    }
                    if !in_check && !gives_check && lmr_d <= 7 && static_eval + 90 + 90 * lmr_d + hist / 128 <= alpha {
                        skip_quiets = true;
                        continue;
                    }
                    if !gives_check && lmr_d <= 4 && hist < -4000 * (lmr_d + 1) {
                        continue;
                    }
                    if lmr_d <= 8 && !p.see_ge(m, -22 * lmr_d * lmr_d) {
                        continue;
                    }
                } else if depth <= 7 && scores[i] < GOOD_CAPTURE && !p.see_ge(m, -95 * depth) {
                    continue;
                }
            }

            // Singular extension: a hash move that is much better than every alternative.
            let mut ext = 0;
            if !root && depth >= 7 && m == tt_move && excluded == Move::NONE && (ply as i32) < self.root_ply_limit {
                if let Some(h) = hit {
                    if h.depth >= depth - 3 && h.bound & BOUND_LOWER != 0 && h.score.abs() < MATE_BOUND {
                        let sb = h.score - 2 * depth;
                        self.frames[ply].excluded = m;
                        let s = self.negamax::<false>(p, sb - 1, sb, (depth - 1) / 2, ply, cut);
                        self.frames[ply].excluded = Move::NONE;
                        self.frames[ply].eval = static_eval;
                        if self.stopped {
                            return 0;
                        }
                        if s < sb {
                            ext = 1;
                        } else if sb >= beta {
                            return sb; // several moves beat beta
                        } else if h.score >= beta {
                            ext = -1;
                        }
                    }
                }
            }

            self.frames[ply].mv = m;
            self.frames[ply].piece = pc;
            p.make(m);
            searched += 1;
            let nd = depth - 1 + ext;
            let mut s;
            if searched == 1 {
                s = if PV {
                    -self.negamax::<true>(p, -beta, -alpha, nd, ply + 1, false)
                } else {
                    -self.negamax::<false>(p, -beta, -alpha, nd, ply + 1, !cut)
                };
            } else {
                // Late move reductions, then re-search on success.
                let mut r = 0;
                if depth >= 3 && searched > 1 + PV as i32 {
                    if quiet {
                        r = self.lmr[depth.min(63) as usize][searched.min(63) as usize];
                        r += !PV as i32 + cut as i32 - improving as i32;
                        r -= gives_check as i32;
                        r -= (hist / 6000).clamp(-2, 2);
                        if m == self.frames[ply].killers[0] || m == self.frames[ply].killers[1] {
                            r -= 1;
                        }
                    } else if scores[i] < GOOD_CAPTURE {
                        r = 1 + cut as i32;
                    }
                    r = r.clamp(0, nd - 1);
                }
                s = -self.negamax::<false>(p, -alpha - 1, -alpha, nd - r, ply + 1, true);
                if s > alpha && r > 0 && !self.stopped {
                    s = -self.negamax::<false>(p, -alpha - 1, -alpha, nd, ply + 1, !cut);
                }
                if PV && s > alpha && s < beta && !self.stopped {
                    s = -self.negamax::<true>(p, -beta, -alpha, nd, ply + 1, false);
                }
            }
            p.unmake();
            if self.stopped {
                // At the root keep what completed moves have established.
                if root && best_move != Move::NONE {
                    return best;
                }
                return if root { -INF } else { 0 };
            }

            if s > best {
                best = s;
                if s > alpha {
                    best_move = m;
                    if PV {
                        self.set_pv(ply, m);
                    }
                    if s >= beta {
                        break;
                    }
                    alpha = s;
                }
            }
            if quiet && nq < 64 {
                quiets[nq] = m;
                nq += 1;
            } else if !quiet && nc < 32 {
                caps[nc] = m;
                nc += 1;
            }
        }
        if searched == 0 {
            // Only possible when the single legal move is the excluded one.
            return if excluded != Move::NONE { alpha } else { best.max(-MATE + ply as i32) };
        }

        if best >= beta {
            self.reward(p, best_move, depth, ply, prev, &quiets[..nq], &caps[..nc]);
        }
        if excluded == Move::NONE && !(root && !self.root_skip.is_empty()) {
            let bound = if best >= beta { BOUND_LOWER } else if best > old_alpha { BOUND_EXACT } else { BOUND_UPPER };
            self.tt.store(p.key, best_move, best, raw, depth, bound, ply);
            // Learn how far the static evaluation is off for this pawn structure.
            if !in_check && !best_move.is_capture() && !(bound == BOUND_LOWER && best <= static_eval) && !(bound == BOUND_UPPER && best >= static_eval) && best.abs() < MATE_BOUND {
                let e = &mut self.corr[us][p.pawn_key as usize & 4095];
                let wgt = (depth + 1).min(16);
                let diff = ((best - raw) * 256).clamp(-256 * 64 * 4, 256 * 64 * 4);
                *e = ((*e * (256 - wgt) + diff * wgt) / 256).clamp(-256 * 60, 256 * 60);
            }
        }
        best
    }

    fn quiet_history(&self, p: &Position, m: Move, ply: usize) -> i32 {
        let pc = p.board[m.from()] as usize;
        let mut h = self.history[p.stm][m.from()][m.to()] as i32;
        for back in [1, 2] {
            if ply >= back {
                let f = &self.frames[ply - back];
                if f.mv != Move::NONE {
                    h += self.cont[f.piece][f.mv.to()][pc][m.to()] as i32;
                }
            }
        }
        h
    }

    fn score_moves(&self, p: &Position, l: &MoveList, tt: Move, ply: usize, out: &mut [i32; 256]) {
        let f = self.frames[ply];
        let counter = if ply > 0 && self.frames[ply - 1].mv != Move::NONE {
            self.counter[self.frames[ply - 1].piece][self.frames[ply - 1].mv.to()]
        } else {
            Move::NONE
        };
        for (i, &m) in l.as_slice().iter().enumerate() {
            out[i] = if m == tt {
                i32::MAX
            } else if !self.ordering {
                -(i as i32)
            } else if m.is_capture() || m.is_promo() {
                let victim = if m.is_capture() { p.captured_type(m) } else { PAWN };
                let h = self.captures[p.board[m.from()] as usize][m.to()][victim] as i32;
                let v = SEE_VALUE[victim] * 16 + h / 4 + if m.is_promo() { SEE_VALUE[m.promo()] * 16 } else { 0 };
                if p.see_ge(m, -20) && (!m.is_promo() || m.promo() == QUEEN) { GOOD_CAPTURE + v } else { -GOOD_CAPTURE + v }
            } else if m == f.killers[0] {
                GOOD_CAPTURE - 10
            } else if m == f.killers[1] {
                GOOD_CAPTURE - 20
            } else if m == counter {
                GOOD_CAPTURE - 30
            } else {
                self.quiet_history(p, m, ply)
            };
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn reward(&mut self, p: &Position, best: Move, depth: i32, ply: usize, prev: Frame, quiets: &[Move], caps: &[Move]) {
        let bonus = (16 * depth * depth + 32 * depth).min(1800);
        fn upd(v: &mut i16, b: i32) {
            *v += (b - *v as i32 * b.abs() / HIST_MAX) as i16;
        }
        let victim = |m: Move| if m.is_capture() { p.captured_type(m) } else { PAWN };
        if best.is_quiet() {
            let f = &mut self.frames[ply];
            if f.killers[0] != best {
                f.killers = [best, f.killers[0]];
            }
            if prev.mv != Move::NONE {
                self.counter[prev.piece][prev.mv.to()] = best;
            }
            for (m, b) in std::iter::once((best, bonus)).chain(quiets.iter().map(|&m| (m, -bonus))) {
                upd(&mut self.history[p.stm][m.from()][m.to()], b);
                let pc = p.board[m.from()] as usize;
                for back in [1, 2] {
                    if ply >= back {
                        let f = self.frames[ply - back];
                        if f.mv != Move::NONE {
                            upd(&mut self.cont[f.piece][f.mv.to()][pc][m.to()], b);
                        }
                    }
                }
            }
        } else {
            upd(&mut self.captures[p.board[best.from()] as usize][best.to()][victim(best)], bonus);
        }
        for &m in caps {
            upd(&mut self.captures[p.board[m.from()] as usize][m.to()][victim(m)], -bonus);
        }
    }

    /// Quiescence: resolves captures (and check evasions) so that static evaluation is only
    /// applied to quiet positions.
    fn qsearch<const PV: bool>(&mut self, p: &mut Position, mut alpha: i32, beta: i32, ply: usize, qd: i32) -> i32 {
        self.nodes += 1;
        self.check_stop();
        self.pv_len[ply] = 0;
        if self.stopped {
            return 0;
        }
        self.seldepth = self.seldepth.max(ply);
        if p.is_search_draw(ply) {
            return 0;
        }
        let in_check = p.in_check();
        if ply >= MAX_PLY - 2 {
            return if in_check { 0 } else { evaluate(p, &mut self.pawns) };
        }
        let hit = self.tt.probe(p.key, ply);
        if let Some(h) = hit {
            if !PV && (h.bound == BOUND_EXACT || h.bound == BOUND_LOWER && h.score >= beta || h.bound == BOUND_UPPER && h.score <= alpha) {
                return h.score;
            }
        }
        let old_alpha = alpha;
        let mut raw = -INF;
        let mut best = -INF;
        if !in_check {
            raw = hit.filter(|h| h.eval > -INF).map_or_else(|| evaluate(p, &mut self.pawns), |h| h.eval);
            best = self.corrected(p, raw);
            if let Some(h) = hit {
                if h.bound == BOUND_LOWER && h.score > best || h.bound == BOUND_UPPER && h.score < best {
                    best = h.score;
                }
            }
            if best >= beta {
                return best;
            }
            alpha = alpha.max(best);
        }
        let stand = best;
        let mut list = if in_check { p.legal_moves() } else { p.tactical_moves() };
        if qd == 0 && !in_check && stand + 200 > alpha {
            p.quiet_checks(&mut list);
        }
        if in_check && list.len == 0 {
            return -MATE + ply as i32;
        }
        let mut scores = [0i32; 256];
        self.score_moves(p, &list, hit.map_or(Move::NONE, |h| h.mv), ply, &mut scores);
        let mut moves = list.m;
        let mut best_move = Move::NONE;
        for i in 0..list.len {
            let mut b = i;
            for j in i + 1..list.len {
                if scores[j] > scores[b] {
                    b = j;
                }
            }
            moves.swap(i, b);
            scores.swap(i, b);
            let m = moves[i];
            if best > -MATE_BOUND {
                if in_check {
                    if m.is_quiet() && qd < -1 {
                        continue;
                    }
                } else {
                    // Delta pruning, then discard captures that lose material.
                    let gain = SEE_VALUE[if m.is_capture() { p.captured_type(m) } else { PAWN }] + if m.is_promo() { 800 } else { 0 };
                    if !m.is_quiet() && stand + gain + 180 <= alpha {
                        best = best.max(stand + gain + 180);
                        continue;
                    }
                    if !p.see_ge(m, 0) {
                        continue;
                    }
                }
            }
            self.frames[ply].mv = m;
            self.frames[ply].piece = p.board[m.from()] as usize;
            p.make(m);
            let s = -self.qsearch::<PV>(p, -beta, -alpha, ply + 1, qd - 1);
            p.unmake();
            if self.stopped {
                return 0;
            }
            if s > best {
                best = s;
                if s > alpha {
                    best_move = m;
                    if PV {
                        self.set_pv(ply, m);
                    }
                    if s >= beta {
                        break;
                    }
                    alpha = s;
                }
            }
        }
        let bound = if best >= beta { BOUND_LOWER } else if PV && best > old_alpha { BOUND_EXACT } else { BOUND_UPPER };
        self.tt.store(p.key, best_move, best, raw, 0, bound, ply);
        best
    }

    /// Quiescence score of a position, used for dataset filtering and tactical volatility.
    pub fn quiet_score(&mut self, p: &mut Position) -> i32 {
        self.stopped = false;
        self.may_stop = false;
        self.start = clock::now_ms();
        self.hard = f64::MAX;
        self.node_limit = u64::MAX;
        self.frames[0] = Frame::default();
        self.qsearch::<true>(p, -INF, INF, 0, 0)
    }
}

const GOOD_CAPTURE: i32 = 1_000_000;

/// "cp 34" or "mate -3" as UCI expects.
pub fn score_text(s: i32) -> String {
    if s >= MATE_BOUND {
        format!("mate {}", (MATE - s + 1) / 2)
    } else if s <= -MATE_BOUND {
        format!("mate {}", -(MATE + s) / 2)
    } else {
        format!("cp {s}")
    }
}
