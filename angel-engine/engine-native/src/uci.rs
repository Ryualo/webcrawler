//! Universal Chess Interface plus a small `angel ...` command set for analysis and learning.
//! The browser worker and the native binary drive the engine through this same text protocol.
use crate::eval::evaluate_with;
use crate::eval::params::Params;
use crate::eval::NoTrace;
use crate::insight;
use crate::learning::selfplay::{self, Tally};
use crate::learning::tuner::{Dataset, TuneConfig};
use crate::movegen::perft;
use crate::position::Position;
use crate::search::*;
use crate::types::*;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

pub type Output = Arc<dyn Fn(&str) + Send + Sync>;

pub struct Uci {
    out: Output,
    pos: Position,
    params: Arc<Params>,
    /// None while a native search thread owns it.
    searcher: Option<Box<Searcher>>,
    stop: Arc<AtomicBool>,
    #[cfg(not(target_arch = "wasm32"))]
    worker: Option<std::thread::JoinHandle<Box<Searcher>>>,
    multipv: usize,
    hash: usize,
    data: Dataset,
    candidate: Option<Arc<Params>>,
    tally: Tally,
}

impl Uci {
    pub fn new(out: Output) -> Uci {
        let params = Arc::new(Params::shipped());
        let s = Box::new(Searcher::new(16));
        Uci {
            pos: Position::start(&params),
            stop: s.stop.clone(),
            searcher: Some(s),
            params,
            out,
            #[cfg(not(target_arch = "wasm32"))]
            worker: None,
            multipv: 1,
            hash: 16,
            data: Dataset::default(),
            candidate: None,
            tally: Tally::default(),
        }
    }
    fn say(&self, s: &str) {
        (self.out)(s)
    }
    /// Waits for a running native search and takes the searcher back.
    fn join(&mut self) {
        #[cfg(not(target_arch = "wasm32"))]
        if let Some(h) = self.worker.take() {
            self.searcher = Some(h.join().expect("search thread"));
        }
    }
    fn searcher(&mut self) -> &mut Searcher {
        self.join();
        self.searcher.as_mut().unwrap()
    }

    /// Handles one line; returns false on `quit`.
    pub fn command(&mut self, line: &str) -> bool {
        let line = line.trim();
        let (cmd, rest) = line.split_once(char::is_whitespace).unwrap_or((line, ""));
        let rest = rest.trim();
        match cmd {
            "" => {}
            "uci" => {
                self.say("id name Angel Engine 1.0");
                self.say("id author the Angel Engine project");
                self.say("option name Hash type spin default 16 min 1 max 2048");
                self.say("option name MultiPV type spin default 1 min 1 max 64");
                self.say("option name Clear Hash type button");
                self.say("option name EvalFile type string default <shipped>");
                self.say("uciok");
            }
            "isready" => self.say("readyok"),
            "ucinewgame" => {
                self.stop();
                self.searcher().clear();
                self.pos = Position::start(&self.params);
            }
            "setoption" => self.set_option(rest),
            "position" => {
                self.stop();
                if let Err(e) = self.position(rest) {
                    self.say(&format!("info string error: {e}"));
                }
            }
            "go" => self.go(rest),
            "stop" => self.stop(),
            "quit" => {
                self.stop();
                return false;
            }
            "d" => {
                let mut s = String::new();
                for r in (0..8).rev() {
                    for f in 0..8 {
                        s.push(b"PNBRQKpnbrqk."[self.pos.board[r * 8 + f] as usize] as char);
                        s.push(' ');
                    }
                    s.push('\n');
                }
                self.say(&format!("{s}Fen: {}\nKey: {:016x}", self.pos.fen(), self.pos.key));
            }
            "eval" => {
                let v = evaluate_with(&self.pos, None, &mut NoTrace).0;
                self.say(&format!("info string static eval {v} (White's view)"));
            }
            "bench" => {
                self.stop();
                self.bench(rest.parse().unwrap_or(11));
            }
            "angel" => {
                self.stop();
                self.join();
                if let Err(e) = self.angel(rest) {
                    self.say(&format!("angel error {e}"));
                }
            }
            _ => self.say(&format!("info string unknown command: {cmd}")),
        }
        true
    }

    fn stop(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
        self.join();
        self.stop.store(false, Ordering::Relaxed);
    }

    fn set_option(&mut self, rest: &str) {
        let body = rest.strip_prefix("name").unwrap_or(rest).trim();
        let (name, value) = body.split_once(" value ").unwrap_or((body, ""));
        self.stop();
        match name.trim().to_ascii_lowercase().as_str() {
            "hash" => {
                if let Ok(n) = value.trim().parse::<usize>() {
                    self.hash = n.clamp(1, 2048);
                    let h = self.hash;
                    self.searcher().set_hash(h);
                }
            }
            "multipv" => self.multipv = value.trim().parse().unwrap_or(1).clamp(1, 64),
            "clear hash" => self.searcher().clear(),
            #[cfg(not(target_arch = "wasm32"))]
            "evalfile" => {
                let r = if value.trim() == "<shipped>" {
                    Ok(Params::shipped())
                } else {
                    std::fs::read_to_string(value.trim()).map_err(|e| e.to_string()).and_then(|t| Params::from_text(&t))
                };
                match r {
                    Ok(p) => self.use_params(Arc::new(p)),
                    Err(e) => self.say(&format!("info string error: {e}")),
                }
            }
            _ => self.say(&format!("info string unknown option: {name}")),
        }
    }

    fn use_params(&mut self, p: Arc<Params>) {
        self.params = p;
        self.pos = Position::from_fen(&self.pos.fen(), &self.params).unwrap();
        self.searcher().weights_changed();
    }

    fn position(&mut self, rest: &str) -> Result<(), String> {
        let (setup, moves) = match rest.split_once("moves") {
            Some((a, b)) => (a.trim(), b),
            None => (rest, ""),
        };
        let mut p = if setup.starts_with("startpos") {
            Position::start(&self.params)
        } else if let Some(f) = setup.strip_prefix("fen") {
            Position::from_fen(f.trim(), &self.params)?
        } else {
            return Err("expected 'startpos' or 'fen'".into());
        };
        for t in moves.split_whitespace() {
            let m = p.parse_move(t).ok_or(format!("illegal move {t}"))?;
            p.make(m);
        }
        self.pos = p;
        Ok(())
    }

    fn go(&mut self, rest: &str) {
        self.stop();
        let mut l = Limits { multipv: self.multipv, ..Default::default() };
        let mut it = rest.split_whitespace().peekable();
        while let Some(k) = it.next() {
            macro_rules! num {
                () => {
                    it.next().and_then(|v| v.parse().ok())
                };
            }
            match k {
                "perft" => {
                    let d: usize = num!().unwrap_or(1);
                    let mut total = 0;
                    let list = self.pos.legal_moves();
                    for &m in list.as_slice() {
                        self.pos.make(m);
                        let n = perft(&mut self.pos, d.saturating_sub(1));
                        self.pos.unmake();
                        total += n;
                        self.say(&format!("{}: {n}", m.uci()));
                    }
                    self.say(&format!("Nodes searched: {total}"));
                    return;
                }
                "depth" => l.depth = num!(),
                "nodes" => l.nodes = num!(),
                "movetime" => l.movetime = num!(),
                "wtime" => l.time[0] = num!(),
                "btime" => l.time[1] = num!(),
                "winc" => l.inc[0] = num!().unwrap_or(0.0),
                "binc" => l.inc[1] = num!().unwrap_or(0.0),
                "movestogo" => l.movestogo = num!(),
                "mate" => l.mate = num!(),
                "searchmoves" => {
                    while let Some(m) = it.peek().and_then(|t| self.pos.parse_move(t)) {
                        l.searchmoves.push(m);
                        it.next();
                    }
                }
                _ => {}
            }
        }
        self.join();
        let mut s = self.searcher.take().unwrap();
        let (pos, out) = (self.pos.clone(), self.out.clone());
        #[allow(unused_mut)]
        let mut run = move || {
            let r = s.search(&pos, &l, &mut |r| out(&info_line(r)));
            let best = r.first().map_or(Move::NONE, |l| l.pv[0]);
            let ponder = r.first().and_then(|l| l.pv.get(1)).map_or(String::new(), |m| format!(" ponder {}", m.uci()));
            out(&format!("bestmove {}{ponder}", best.uci()));
            s
        };
        #[cfg(not(target_arch = "wasm32"))]
        {
            self.worker = Some(std::thread::Builder::new().stack_size(16 << 20).spawn(run).expect("spawn search"));
        }
        #[cfg(target_arch = "wasm32")]
        {
            self.searcher = Some(run());
        }
    }

    fn bench(&mut self, depth: i32) {
        let mut nodes = 0;
        let t = crate::clock::now_ms();
        let params = self.params.clone();
        let s = self.searcher();
        s.clear();
        for f in BENCH {
            let p = Position::from_fen(f, &params).unwrap();
            s.search(&p, &Limits { depth: Some(depth), multipv: 1, ..Default::default() }, &mut |_| {});
            nodes += s.nodes;
        }
        s.clear();
        let ms = crate::clock::now_ms() - t;
        self.say(&format!("bench {nodes} nodes {ms:.0} ms {:.0} nps", nodes as f64 / ms * 1000.0));
    }

    fn angel(&mut self, rest: &str) -> Result<(), String> {
        let (sub, arg) = rest.split_once(' ').unwrap_or((rest, ""));
        let opt = |name: &str, dflt: u64| {
            let mut it = arg.split_whitespace();
            it.find(|t| *t == name).and_then(|_| it.next()).and_then(|v| v.parse().ok()).unwrap_or(dflt)
        };
        match sub {
            "insight" => self.say(&format!("angel insight {}", insight::position_json(&self.pos))),
            "motifs" => {
                let m = self.pos.parse_move(arg.trim()).ok_or(format!("illegal move {arg}"))?;
                self.say(&format!("angel motifs {}", insight::move_json(&self.pos, m)));
            }
            "weights" => match arg.split_once(' ').unwrap_or((arg, "")) {
                ("get", _) => self.say(&format!("angel weights {}", self.params.to_text().replace('\n', ";"))),
                ("shipped", _) => {
                    self.use_params(Arc::new(Params::shipped()));
                    self.say("angel ok");
                }
                ("handwritten", _) => {
                    self.use_params(Arc::new(Params::handwritten()));
                    self.say("angel ok");
                }
                ("load", t) => {
                    self.use_params(Arc::new(Params::from_text(&t.replace(';', "\n"))?));
                    self.say("angel ok");
                }
                _ => return Err("weights: get | shipped | handwritten | load <rows>".into()),
            },
            "train" => match arg.split_whitespace().next().unwrap_or("") {
                "reset" => {
                    self.data = Dataset::default();
                    self.candidate = None;
                    self.tally = Tally::default();
                    self.say("angel ok");
                }
                "game" => {
                    let (nodes, seed) = (opt("nodes", 2000), opt("seed", 1));
                    let params = self.params.clone();
                    let mut other = Searcher::new(2);
                    let s = self.searcher();
                    let start = selfplay::opening(&mut Rng::new(seed), s, &params);
                    let g = selfplay::play(&start, [s, &mut other], [&params, &params], nodes);
                    for x in &g.samples {
                        self.data.push(&x.fen, x.score, g.result, &params);
                    }
                    let moves: Vec<String> = g.moves.iter().map(|m| m.uci()).collect();
                    self.say(&format!(
                        "angel game {{\"start\":\"{}\",\"moves\":\"{}\",\"result\":{},\"reason\":\"{}\",\"positions\":{}}}",
                        g.start, moves.join(" "), g.result, g.reason, self.data.len()
                    ));
                }
                "tune" => {
                    if self.data.len() < 200 {
                        return Err("need at least 200 training positions".into());
                    }
                    let cfg = TuneConfig { epochs: opt("epochs", 30) as usize, ..Default::default() };
                    let out = self.out.clone();
                    let r = self.data.tune(&self.params, cfg, 1, &mut |e, tr, ho| {
                        out(&format!("angel epoch {{\"epoch\":{e},\"train\":{tr:.6},\"holdout\":{ho:.6}}}"))
                    });
                    self.say(&format!(
                        "angel tuned {{\"rows\":{},\"k\":{:.5},\"trainBefore\":{:.6},\"trainAfter\":{:.6},\"holdoutBefore\":{:.6},\"holdoutAfter\":{:.6}}}",
                        r.rows, r.k, r.train.0, r.train.1, r.holdout.0, r.holdout.1
                    ));
                    self.candidate = Some(Arc::new(r.params));
                    self.tally = Tally::default();
                }
                "match" => {
                    let (nodes, seed) = (opt("nodes", 2000), opt("seed", 1));
                    let c = self.candidate.clone().ok_or("no candidate weights; tune first")?;
                    let params = self.params.clone();
                    let (mut sa, mut sb) = (Searcher::new(2), Searcher::new(2));
                    let t = selfplay::match_pair(&c, &params, &mut sa, &mut sb, nodes, seed ^ 0xBEEF);
                    self.tally.win += t.win;
                    self.tally.draw += t.draw;
                    self.tally.loss += t.loss;
                    let (e, m) = self.tally.elo();
                    let t = self.tally;
                    self.say(&format!(
                        "angel match {{\"win\":{},\"draw\":{},\"loss\":{},\"elo\":{e:.1},\"margin\":{m:.1}}}",
                        t.win, t.draw, t.loss
                    ));
                }
                "candidate" => {
                    let c = self.candidate.clone().ok_or("no candidate weights; tune first")?;
                    self.say(&format!("angel weights {}", c.to_text().replace('\n', ";")));
                }
                _ => return Err("train: reset | game | tune | match | candidate".into()),
            },
            _ => return Err(format!("unknown subcommand {sub}")),
        }
        Ok(())
    }
}

pub fn info_line(r: &Report) -> String {
    let pv: Vec<String> = r.line.pv.iter().map(|m| m.uci()).collect();
    format!(
        "info depth {} seldepth {} multipv {} score {} nodes {} nps {:.0} hashfull {} time {:.0} pv {}",
        r.depth,
        r.line.seldepth,
        r.multipv,
        score_text(r.line.score),
        r.nodes,
        r.nodes as f64 / r.ms.max(1.0) * 1000.0,
        r.hashfull,
        r.ms,
        pv.join(" ")
    )
}

pub const BENCH: &[&str] = &[
    "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
    "r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1",
    "8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1",
    "r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1",
    "rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8",
    "r4rk1/1pp1qppp/p1np1n2/2b1p1B1/2B1P1b1/P1NP1N2/1PP1QPPP/R4RK1 w - - 0 10",
    "r1bq1rk1/pp2bppp/2n1pn2/3p4/2PP4/2N2N2/PP2BPPP/R1BQ1RK1 w - - 0 9",
    "8/8/1p1k2p1/p1p2p2/P1P2P1p/1P1K3P/6P1/8 w - - 0 40",
    "2r3k1/pp3ppp/4p3/3pP3/3P4/1P3N2/P4PPP/2R3K1 b - - 0 25",
];
