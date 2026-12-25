//! Rules, evaluation, search, learning and UCI behaviour.
use angel::eval::params::{Params, COUNT};
use angel::eval::{breakdown, evaluate_with, Coefs, NoTrace, MAX_PHASE};
use angel::insight::motifs;
use angel::learning::selfplay::{self, Tally};
use angel::learning::tuner::{Dataset, TuneConfig};
use angel::position::Position;
use angel::search::{Limits, Searcher};
use angel::types::*;
use angel::uci::{Uci, BENCH};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

fn params() -> Arc<Params> {
    Arc::new(Params::shipped())
}
fn pos(fen: &str) -> Position {
    Position::from_fen(fen, &params()).unwrap()
}
fn play(p: &mut Position, moves: &str) {
    for m in moves.split_whitespace() {
        let m = p.parse_move(m).unwrap_or_else(|| panic!("illegal {m}"));
        p.make(m);
    }
}
fn best(fen: &str, l: Limits) -> (String, i32) {
    let p = pos(fen);
    let r = Searcher::new(8).search(&p, &l, &mut |_| {});
    (p.san(r[0].pv[0]), r[0].score)
}
fn depth(d: i32) -> Limits {
    Limits { depth: Some(d), multipv: 1, ..Default::default() }
}

#[test]
fn checkmate_stalemate_and_material() {
    let p = pos("rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3");
    assert!(p.in_check() && !p.has_legal_move());
    let p = pos("7k/5Q2/6K1/8/8/8/8/8 b - - 0 1");
    assert!(!p.in_check() && !p.has_legal_move());
    for (f, dead) in [
        ("8/8/4k3/8/8/3K4/8/8 w - - 0 1", true),
        ("8/8/4k3/8/8/3KN3/8/8 w - - 0 1", true),
        ("8/8/4kb2/8/8/3K4/8/2B5 w - - 0 1", true),
        ("8/8/4k3/5b2/8/3K4/8/2B5 w - - 0 1", false),
        ("8/8/4k3/8/8/3KNN2/8/8 w - - 0 1", false),
        ("8/8/4k3/8/8/3KP3/8/8 w - - 0 1", false),
    ] {
        assert_eq!(pos(f).insufficient_material(), dead, "{f}");
    }
}

#[test]
fn repetition_and_fifty_moves() {
    let mut p = Position::start(&params());
    play(&mut p, "g1f3 g8f6 f3g1 f6g8");
    assert_eq!(p.repetitions(), 1);
    play(&mut p, "g1f3 g8f6 f3g1 f6g8");
    assert_eq!(p.repetitions(), 2);
    // Losing castling rights makes the diagram different.
    let mut p = pos("r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1");
    play(&mut p, "h1h2 h8h7 h2h1 h7h8");
    assert_eq!(p.repetitions(), 0);
    let mut p = pos("8/8/4k3/8/8/3KR3/8/8 b - - 99 80");
    let m = p.legal_moves().m[0];
    p.make(m);
    assert_eq!(p.half, 100);
    assert!(p.is_search_draw(1));
}

#[test]
fn castling_and_en_passant_rules() {
    let has = |f: &str, m: &str| pos(f).parse_move(m).is_some();
    assert!(has("r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1", "e1g1"));
    assert!(!has("r3k2r/8/8/8/8/5r2/8/R3K2R w KQkq - 0 1", "e1g1"), "through check");
    assert!(!has("r3k2r/8/8/8/4r3/8/8/R3K2R w KQkq - 0 1", "e1c1"), "out of check");
    assert!(has("r3k2r/8/8/8/8/8/1r6/R3K2R w KQkq - 0 1", "e1c1"), "b-file may be attacked");
    assert!(has("8/8/8/2pP4/8/8/8/K6k w - c6 0 1", "d5c6"));
    assert!(!has("8/8/8/K1pP3r/8/8/8/7k w - c6 0 1", "d5c6"), "would expose the king");
}

#[test]
fn bad_fens_are_rejected() {
    for f in ["", "8/8/8/8/8/8/8/8 w - - 0 1", "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP w KQkq - 0 1",
              "4k3/8/8/8/8/8/8/P3K3 w - - 0 1", "4k3/4R3/8/8/8/8/8/4K3 w - - 0 1", "9/8/8/8/8/8/8/8 w - - 0 1"] {
        assert!(Position::from_fen(f, &params()).is_err(), "{f:?}");
    }
}

fn mirror(fen: &str) -> String {
    let f: Vec<&str> = fen.split(' ').collect();
    let swap = |s: &str| s.chars().map(|c| if c.is_uppercase() { c.to_ascii_lowercase() } else { c.to_ascii_uppercase() }).collect::<String>();
    let rows: Vec<String> = f[0].split('/').rev().map(swap).collect();
    let ep = if f[3] == "-" { "-".into() } else { format!("{}{}", &f[3][..1], if &f[3][1..] == "3" { 6 } else { 3 }) };
    format!("{} {} {} {ep} 0 1", rows.join("/"), if f[1] == "w" { "b" } else { "w" }, swap(f[2]))
}

/// Random reachable positions for property tests.
fn random_positions(n: usize) -> Vec<Position> {
    let mut rng = Rng::new(9);
    let p0 = params();
    let mut out = vec![];
    while out.len() < n {
        let mut p = Position::start(&p0);
        for _ in 0..rng.below(120) {
            let l = p.legal_moves();
            if l.len == 0 {
                break;
            }
            p.make(l.m[rng.below(l.len)]);
        }
        out.push(p);
    }
    out
}

#[test]
fn evaluation_is_colour_symmetric() {
    for p in random_positions(500) {
        let a = evaluate_with(&p, None, &mut NoTrace).0;
        let b = evaluate_with(&pos(&mirror(&p.fen())), None, &mut NoTrace).0;
        assert_eq!(a, -b, "{}", p.fen());
    }
}

/// The training trace must reproduce exactly what the engine computes.
#[test]
fn trace_reconstructs_the_evaluation() {
    for p in random_positions(500) {
        let mut c = Coefs(vec![0; COUNT]);
        let (_, s, scale) = evaluate_with(&p, None, &mut c);
        let (mut mg, mut eg) = (0, 0);
        for (i, &n) in c.0.iter().enumerate() {
            mg += p.params.w[i].mg() * n as i32;
            eg += p.params.w[i].eg() * n as i32;
        }
        assert_eq!((mg, eg), (s.mg(), s.eg()), "{}", p.fen());
        assert!((0..=64).contains(&scale));
        let (groups, total) = breakdown(&p);
        if angel::eval::endgame::mop_up(&p) == 0 && angel::eval::endgame::known(&p).is_none() {
            assert!((groups.iter().sum::<i32>() - total).abs() <= 12, "{}", p.fen());
        }
        let _ = MAX_PHASE;
    }
}

#[test]
fn evaluation_prefers_the_obvious() {
    let e = |f: &str| evaluate_with(&pos(f), None, &mut NoTrace).0;
    assert!(e("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1").abs() < 60);
    assert!(e("rnb1kbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1") > 600);
    assert!(e("r3k3/8/3P4/8/8/8/8/R3K3 w - - 0 1") > e("r3k3/8/8/8/8/3P4/8/R3K3 w - - 0 1"));
}

#[test]
fn king_and_pawn_endings_are_exact() {
    let v = |f: &str| evaluate_with(&pos(f), None, &mut NoTrace).0;
    assert!(v("4k3/8/4K3/4P3/8/8/8/8 w - - 0 1") > 500);
    assert!(v("4k3/8/4K3/4P3/8/8/8/8 b - - 0 1") > 500, "king on the sixth wins with either side to move");
    assert_eq!(v("8/4k3/8/4K3/4P3/8/8/8 w - - 0 1"), 0, "defender has the opposition");
    assert!(v("8/4k3/8/4K3/4P3/8/8/8 b - - 0 1") > 500);
    assert_eq!(v("k7/8/K7/P7/8/8/8/8 w - - 0 1"), 0, "rook pawn");
    assert!(v("8/8/8/4p3/4k3/8/8/4K3 b - - 0 1") <= 0);
}

#[test]
fn finds_forced_mates() {
    assert_eq!(best("6k1/5ppp/8/8/8/8/8/K2R4 w - - 0 1", depth(4)), ("Rd8#".into(), MATE - 1));
    // Legal's-type mate in two and a classic smothered mate.
    let (_, s) = best("r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 0 1", depth(3));
    assert_eq!(s, MATE - 1);
    let (m, s) = best("5r1k/6pp/7N/8/8/1Q6/8/K7 w - - 0 1", depth(8));
    assert_eq!((m.as_str(), s), ("Qg8+", MATE - 3));
    // Being mated is reported as such.
    let (_, s) = best("7k/8/5KR1/8/8/8/8/8 b - - 0 1", depth(6));
    assert!(s <= -MATE_BOUND);
}

#[test]
fn solves_tactics() {
    for (f, m) in [
        ("2rr3k/pp3pp1/1nnqbN1p/3pN3/2pP4/2P3Q1/PPB4P/R4RK1 w - - 0 1", "Qg6"), // WAC 1
        ("5rk1/1ppb3p/p1pb4/6q1/3P1p1r/2P1R2P/PP1BQ1P1/5RKN w - - 0 1", "Rg3"), // WAC 3
        ("r1bq2rk/pp3pbp/2p1p1pQ/7P/3P4/2PB1N2/PP3PPR/2KR4 w - - 0 1", "Qxh7+"), // WAC 4
        ("5k2/6pp/p1qN4/1p1p4/3P4/2PKP2Q/PP3r2/3R4 b - - 0 1", "Qc4+"),         // WAC 5
    ] {
        let l = Limits { nodes: Some(1_500_000), multipv: 1, ..Default::default() };
        assert_eq!(best(f, l).0, m, "{f}");
    }
}

/// WAC 2: a rook sacrifice for connected passed pawns that only pays off many moves later.
#[test]
fn finds_a_deep_sacrifice() {
    let l = Limits { nodes: Some(25_000_000), multipv: 1, ..Default::default() };
    // Millions of positions need a table that can hold them; the small one used elsewhere forgets.
    let p = pos("8/7p/5k2/5p2/p1p2P2/Pr1pPK2/1P1R3P/8 b - - 0 1");
    let r = Searcher::new(64).search(&p, &l, &mut |_| {});
    assert_eq!(p.san(r[0].pv[0]), "Rxb2");
}

#[test]
fn converts_basic_mates() {
    // The search must actually deliver mate against itself, not just show a large score.
    for f in ["8/8/8/4k3/8/8/8/3QK3 w - - 0 1", "8/8/8/4k3/8/8/8/R3K3 w - - 0 1", "8/8/3k4/8/8/8/8/2B1KB2 w - - 0 1", "8/8/3k4/8/8/8/8/2B1KN2 w - - 0 1"] {
        let mut p = pos(f);
        let mut s = Searcher::new(8);
        while p.has_legal_move() {
            assert!(p.half < 100, "{f}: no mate within fifty moves");
            let r = s.search(&p, &Limits { nodes: Some(60_000), multipv: 1, ..Default::default() }, &mut |_| {});
            p.make(r[0].pv[0]);
        }
        assert!(p.in_check(), "{f}: stalemate");
    }
}

#[test]
fn move_ordering_and_tt_save_work() {
    let run = |ordering: bool, hash_entries: bool| {
        let mut n = 0;
        for f in &BENCH[1..5] {
            let mut s = Searcher::new(8);
            s.ordering = ordering;
            let p = pos(f);
            if hash_entries {
                s.search(&p, &depth(9), &mut |_| {});
            }
            s.search(&p, &depth(9), &mut |_| {});
            n += s.nodes;
        }
        n
    };
    let (ordered, unordered, warm) = (run(true, false), run(false, false), run(true, true));
    println!("nodes: ordered {ordered}, unordered {unordered}, warm {warm}");
    assert!(ordered * 3 < unordered * 2, "ordering: {ordered} vs {unordered}");
    assert!(warm < ordered, "warm table: {warm} vs {ordered}");
}

#[test]
fn multipv_lines_are_distinct_sorted_and_legal() {
    for f in BENCH {
        let p = pos(f);
        let r = Searcher::new(8).search(&p, &Limits { depth: Some(7), multipv: 4, ..Default::default() }, &mut |_| {});
        assert_eq!(r.len(), 4.min(p.legal_moves().len));
        for (i, l) in r.iter().enumerate() {
            assert!(i == 0 || r[i - 1].score >= l.score);
            assert!(r[..i].iter().all(|x| x.pv[0] != l.pv[0]));
            let mut q = p.clone();
            for &m in &l.pv {
                assert!(q.is_legal(m), "{f}: illegal pv move {}", m.uci());
                q.make(m);
            }
        }
    }
}

#[test]
fn respects_limits_and_searchmoves() {
    let p = pos(BENCH[1]);
    let mut s = Searcher::new(8);
    s.search(&p, &Limits { nodes: Some(20_000), multipv: 1, ..Default::default() }, &mut |_| {});
    assert!(s.nodes <= 20_100, "{}", s.nodes);
    let t = Instant::now();
    s.search(&p, &Limits { movetime: Some(150.0), multipv: 1, ..Default::default() }, &mut |_| {});
    assert!(t.elapsed() < Duration::from_millis(400));
    let m = p.parse_move("a2a3").unwrap();
    let r = s.search(&p, &Limits { depth: Some(6), searchmoves: vec![m], multipv: 3, ..Default::default() }, &mut |_| {});
    assert_eq!((r.len(), r[0].pv[0]), (1, m));
}

fn see(f: &str, m: &str) -> i32 {
    let p = pos(f);
    angel::insight::see_value(&p, p.parse_move(m).unwrap())
}
#[test]
fn static_exchange() {
    assert_eq!(see("1k1r4/1pp4p/p7/4p3/8/P5P1/1PP4P/2K1R3 w - - 0 1", "e1e5"), 100);
    assert_eq!(see("1k1r3q/1ppn3p/p4b2/4p3/8/P2N2P1/1PP1R1BP/2K1Q3 w - - 0 1", "d3e5"), 100 - 320);
    assert_eq!(see("4k3/8/3p4/4p3/8/8/4R3/4K3 w - - 0 1", "e2e5"), 100 - 510);
}

fn kinds(f: &str, m: &str) -> Vec<&'static str> {
    let p = pos(f);
    motifs(&p, p.parse_move(m).unwrap()).into_iter().map(|x| x.0).collect()
}
#[test]
fn motif_detection() {
    assert!(kinds("r3k3/8/8/1N6/8/8/8/4K3 w - - 0 1", "b5c7").contains(&"fork"));
    assert!(!kinds("r2qk3/8/8/1N6/8/8/8/4K3 w - - 0 1", "b5c7").contains(&"fork"), "the knight is simply taken");
    assert!(kinds("4k3/4r3/8/8/8/8/8/R4KB1 w - - 0 1", "g1d4").is_empty());
    assert!(kinds("4k3/8/2n5/8/8/8/8/4KB2 w - - 0 1", "f1b5").contains(&"pin"));
    assert!(kinds("4k2r/8/8/8/8/8/8/R3K3 w - - 0 1", "a1a8").contains(&"skewer"));
    assert!(kinds("4k3/8/8/8/4N3/8/8/K3R3 w - - 0 1", "e4c5").contains(&"discovered_check"));
    let m = kinds("6k1/5ppp/8/8/8/8/8/K2R4 w - - 0 1", "d1d8");
    assert!(m.contains(&"mate") && m.contains(&"back_rank"));
    assert!(kinds("4k3/8/8/3q4/8/8/8/3RK3 w - - 0 1", "d1d5").contains(&"hanging"));
    assert!(kinds(angel::position::START_FEN, "e2e4").is_empty());
}

#[test]
fn weights_round_trip_and_reject_garbage() {
    let p = Params::handwritten();
    let q = Params::from_text(&p.to_text()).unwrap();
    assert!(p.w == q.w);
    for t in ["", "MATERIAL[0] 1", "NOPE[0] 1:1", "MATERIAL[4] 1:1 2:2", "MATERIAL[0] 99999:0"] {
        assert!(Params::from_text(t).is_err(), "{t:?}");
    }
}

/// Tuning must recover signal: start from weights with badly wrong piece values and check that
/// training on real self-play positions repairs them and lowers the held-out error.
#[test]
fn tuning_learns_from_games() {
    let good = params();
    let mut w = good.w.clone();
    let half = angel::eval::S::new(150, 150);
    (w[1], w[2]) = (half, half); // knight and bishop
    let bad = Arc::new(Params::from_weights(w));
    let mut d = Dataset::default();
    let (mut a, mut b) = (Searcher::new(2), Searcher::new(2));
    for i in 0..240 {
        let start = selfplay::opening(&mut Rng::new(i), &mut a, &good);
        let g = selfplay::play(&start, [&mut a, &mut b], [&good, &good], 400);
        assert!([0.0, 0.5, 1.0].contains(&g.result) && !g.reason.is_empty());
        for s in &g.samples {
            d.push(&s.fen, s.score, g.result, &bad);
        }
    }
    assert!(d.len() > 1000);
    let r = d.tune(&bad, TuneConfig { epochs: 30, ..Default::default() }, 1, &mut |e, a, b| println!("{e} {a:.5} {b:.5}"));
    println!("{} rows, k {}, knight {}", r.rows, r.k, r.params.w[1].mg());
    assert!(r.holdout.1 < r.holdout.0, "{:?}", r.holdout);
    assert!(r.params.w[1].mg() > 160 && r.params.w[2].mg() > 160, "minor pieces stayed at {}", r.params.w[1].mg());
}

#[test]
fn elo_arithmetic() {
    let t = Tally { win: 60, draw: 80, loss: 60 };
    assert!(t.elo().0.abs() < 1e-6);
    let t = Tally { win: 100, draw: 100, loss: 0 };
    assert!((t.elo().0 - 190.8).abs() < 0.5);
}

struct Session {
    u: Uci,
    log: Arc<Mutex<Vec<String>>>,
}
impl Session {
    fn new() -> Session {
        let log = Arc::new(Mutex::new(vec![]));
        let l = log.clone();
        Session { u: Uci::new(Arc::new(move |s: &str| l.lock().unwrap().push(s.to_string()))), log }
    }
    fn wait(&self, pat: &str) -> String {
        let t = Instant::now();
        loop {
            if let Some(l) = self.log.lock().unwrap().iter().find(|l| l.contains(pat)) {
                return l.clone();
            }
            assert!(t.elapsed() < Duration::from_secs(20), "timed out waiting for {pat}");
            std::thread::sleep(Duration::from_millis(2));
        }
    }
}

#[test]
fn uci_session() {
    let mut s = Session::new();
    for c in ["uci", "isready", "setoption name Hash value 8", "setoption name MultiPV value 2", "ucinewgame",
              "position startpos moves e2e4 e7e5", "go depth 6"] {
        assert!(s.u.command(c));
    }
    s.wait("uciok");
    s.wait("readyok");
    let b = s.wait("bestmove");
    assert_eq!(b.split(' ').nth(1).unwrap().len(), 4);
    assert!(s.wait("multipv 2").contains(" pv "));
    s.u.command("position startpos moves e2e5");
    s.wait("illegal move e2e5");
    s.u.command("angel insight");
    assert!(s.wait("angel insight").contains("\"groups\""));
    assert!(!s.u.command("quit"));
}

#[test]
fn search_is_cancelled_promptly() {
    let mut s = Session::new();
    s.u.command("position startpos");
    s.u.command("go infinite");
    std::thread::sleep(Duration::from_millis(120));
    assert!(!s.log.lock().unwrap().iter().any(|l| l.contains("bestmove")), "infinite search ended early");
    let t = Instant::now();
    s.u.command("stop");
    assert!(t.elapsed() < Duration::from_millis(200));
    s.wait("bestmove");
}

#[test]
fn mated_position_yields_null_bestmove() {
    let mut s = Session::new();
    s.u.command("position fen 7k/5Q2/6K1/8/8/8/8/8 b - - 0 1");
    s.u.command("go depth 3");
    assert_eq!(s.wait("bestmove"), "bestmove 0000");
}
