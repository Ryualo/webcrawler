//! Move generation against published perft reference values.
use angel::eval::params::Params;
use angel::movegen::perft;
use angel::position::Position;
use angel::types::Rng;
use std::sync::Arc;

fn check(fen: &str, counts: &[u64]) {
    let mut p = Position::from_fen(fen, &Arc::new(Params::shipped())).unwrap();
    for (i, &n) in counts.iter().enumerate() {
        assert_eq!(perft(&mut p, i + 1), n, "perft {} of {fen}", i + 1);
    }
    p.verify().unwrap();
}
fn only(fen: &str, depth: usize, n: u64) {
    let mut p = Position::from_fen(fen, &Arc::new(Params::shipped())).unwrap();
    assert_eq!(perft(&mut p, depth), n, "perft {depth} of {fen}");
}

#[test]
fn start_position() {
    check("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1", &[20, 400, 8902, 197281, 4865609, 119060324]);
}
#[test]
fn kiwipete() {
    check("r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1", &[48, 2039, 97862, 4085603, 193690690]);
}
#[test]
fn rook_endgame() {
    check("8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1", &[14, 191, 2812, 43238, 674624, 11030083]);
}
#[test]
fn promotions_and_mirror() {
    let n = [6, 264, 9467, 422333, 15833292];
    check("r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1", &n);
    check("r2q1rk1/pP1p2pp/Q4n2/bbp1p3/Np6/1B3NBn/pPPP1PPP/R3K2R b KQ - 0 1", &n);
}
#[test]
fn position_five_and_six() {
    check("rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8", &[44, 1486, 62379, 2103487, 89941194]);
    check("r4rk1/1pp1qppp/p1np1n2/2b1p1B1/2B1P1b1/P1NP1N2/1PP1QPPP/R4RK1 w - - 0 10", &[46, 2079, 89890, 3894594]);
}
#[test]
fn special_cases() {
    // En passant that exposes or resolves checks, castling through and out of attack, promotion
    // with check, underpromotion, stalemate and double check.
    only("3k4/3p4/8/K1P4r/8/8/8/8 b - - 0 1", 6, 1134888);
    only("8/5bk1/8/2Pp4/8/1K6/8/8 w - d6 0 1", 6, 824064);
    only("8/8/1k6/8/2pP4/8/5BK1/8 b - d3 0 1", 6, 824064);
    only("8/8/1k6/2b5/2pP4/8/5K2/8 b - d3 0 1", 6, 1440467);
    only("5k2/8/8/8/8/8/8/4K2R w K - 0 1", 6, 661072);
    only("3k4/8/8/8/8/8/8/R3K3 w Q - 0 1", 6, 803711);
    only("r3k2r/1b4bq/8/8/8/8/7B/R3K2R w KQkq - 0 1", 4, 1274206);
    only("r3k2r/8/3Q4/8/8/5q2/8/R3K2R b KQkq - 0 1", 4, 1720476);
    only("2K2r2/4P3/8/8/8/8/8/3k4 w - - 0 1", 6, 3821001);
    only("8/8/1P2K3/8/2n5/1q6/8/5k2 b - - 0 1", 5, 1004658);
    only("4k3/1P6/8/8/8/8/K7/8 w - - 0 1", 6, 217342);
    only("8/P1k5/K7/8/8/8/8/8 w - - 0 1", 6, 92683);
    only("K1k5/8/P7/8/8/8/8/8 w - - 0 1", 6, 2217);
    only("8/k1P5/8/1K6/8/8/8/8 w - - 0 1", 7, 567584);
    only("8/8/2k5/5q2/5n2/8/5K2/8 b - - 0 1", 4, 23527);
}

/// Not published values: counts computed by chess.js, an unrelated implementation.
#[test]
fn agrees_with_chess_js() {
    only("8/8/4k3/8/2p5/8/B2P1K2/8 w - - 0 1", 6, 1038514);
    only("8/8/4k3/8/2p5/8/B2P1K2/8 b - - 0 1", 6, 1163804);
}

/// Random games: incremental state must match a rebuild, and unmake must restore exactly.
#[test]
fn make_unmake_round_trip() {
    let params = Arc::new(Params::shipped());
    let mut rng = Rng::new(42);
    for _ in 0..300 {
        let mut p = Position::start(&params);
        let mut fens = vec![];
        for _ in 0..200 {
            let l = p.legal_moves();
            if l.len == 0 {
                break;
            }
            for &m in p.tactical_moves().as_slice() {
                assert!(l.as_slice().contains(&m), "tactical move {} is not legal", m.uci());
            }
            fens.push((p.fen(), p.key, p.psq));
            p.make(l.m[rng.below(l.len)]);
            p.verify().unwrap();
        }
        while let Some((f, k, s)) = fens.pop() {
            p.unmake();
            assert_eq!((p.fen(), p.key, p.psq), (f, k, s));
        }
    }
}
