//! Endgame knowledge that is exact or that a linear evaluation cannot express.
use crate::bitboard::*;
use crate::position::Position;
use crate::types::*;
use std::sync::OnceLock;

/// How winnable the endgame is for `strong`, out of 64.
pub fn scale(p: &Position, strong: Color) -> i32 {
    let weak = strong ^ 1;
    let pawns = p.bb(strong, PAWN).count_ones() as i32;
    let value = |c: Color| {
        3 * p.bb(c, KNIGHT).count_ones() as i32
            + 3 * p.bb(c, BISHOP).count_ones() as i32
            + 5 * p.bb(c, ROOK).count_ones() as i32
            + 9 * p.bb(c, QUEEN).count_ones() as i32
    };
    let (vs, vw) = (value(strong), value(weak));
    if pawns == 0 {
        // Without pawns a side needs clearly more than a minor piece to win.
        if vs < 5 {
            return 0;
        }
        if vs == 6 && p.bb(strong, KNIGHT).count_ones() == 2 {
            return 0;
        }
        if vs - vw <= 3 {
            return 8;
        }
        return 64;
    }
    let (bs, bw) = (p.bb(strong, BISHOP), p.bb(weak, BISHOP));
    if bs.count_ones() == 1 && bw.count_ones() == 1 && (bs & DARK != 0) != (bw & DARK != 0) {
        // Opposite-coloured bishops.
        return if vs == 3 && vw == 3 { 28 } else { 48 };
    }
    // Wrong-coloured bishop with rook pawns only.
    if vs == 3 && bs != 0 && vw == 0 {
        for file in [FILE_A, FILE_H] {
            if p.bb(strong, PAWN) & !file == 0 {
                let corner = relative(strong, 56 + if file == FILE_A { 0 } else { 7 });
                let corner_dark = DARK >> corner & 1 != 0;
                if (bs & DARK != 0) != corner_dark && distance(p.king(weak), corner) <= 1 {
                    return 0;
                }
            }
        }
    }
    (44 + 6 * pawns).min(64)
}

/// Gradient that drives a bare king to the edge (or the right corner for bishop and knight).
pub fn mop_up(p: &Position) -> i32 {
    for strong in 0..2 {
        let weak = strong ^ 1;
        if p.colors[weak].count_ones() != 1 || p.types[PAWN] != 0 {
            continue;
        }
        let (ks, kw) = (p.king(strong), p.king(weak));
        let (n, b) = (p.bb(strong, KNIGHT).count_ones(), p.bb(strong, BISHOP).count_ones());
        let heavy = p.bb(strong, ROOK) | p.bb(strong, QUEEN) != 0;
        let mating = heavy || (b >= 1 && n >= 1) || (b >= 2 && p.bb(strong, BISHOP) & DARK != 0 && p.bb(strong, BISHOP) & !DARK != 0) || n >= 3;
        if !mating {
            continue;
        }
        let edge = |s: Square| {
            let f = file_of(s) as i32;
            let r = rank_of(s) as i32;
            f.min(7 - f) + r.min(7 - r)
        };
        let mut v = 300 + 20 * (6 - edge(kw)) + 8 * (7 - distance(ks, kw) as i32);
        if !heavy && b == 1 && n == 1 {
            let dark = p.bb(strong, BISHOP) & DARK != 0;
            let corners = if dark { [0, 63] } else { [7, 56] };
            let d = corners.iter().map(|&c| {
                (file_of(c).abs_diff(file_of(kw)) + rank_of(c).abs_diff(rank_of(kw))) as i32
            }).min().unwrap();
            v += 30 * (14 - d);
        }
        return if strong == WHITE { v } else { -v };
    }
    0
}

/// Exact verdicts (White-relative) for endings that are solved here.
pub fn known(p: &Position) -> Option<i32> {
    if p.occ().count_ones() == 3 && p.types[PAWN] != 0 {
        let strong = (p.bb(BLACK, PAWN) != 0) as usize;
        let pawn = p.types[PAWN].trailing_zeros() as usize;
        let win = kpk_win(strong, p.king(strong), p.king(strong ^ 1), pawn, p.stm);
        if !win {
            return Some(0);
        }
        let v = 700 + 20 * rank_of(relative(strong, pawn)) as i32 - 4 * distance(p.king(strong), pawn) as i32;
        return Some(if strong == WHITE { v } else { -v });
    }
    None
}

// King and pawn versus king, solved by retrograde iteration on first use.
// Index: stm(1) | weak king(6) | strong king(6) | pawn file a-d (2) and rank 2-7 (3).
static KPK: OnceLock<Vec<u64>> = OnceLock::new();

fn kpk_index(stm: usize, wk: Square, bk: Square, pawn: Square) -> usize {
    stm | bk << 1 | wk << 7 | file_of(pawn) << 13 | (rank_of(pawn) - 1) << 15
}

/// Is king+pawn (strong side) winning? `stm` is the actual side to move.
pub fn kpk_win(strong: Color, sk: Square, wk: Square, pawn: Square, stm: Color) -> bool {
    let (mut k, mut e, mut pn) = (relative(strong, sk), relative(strong, wk), relative(strong, pawn));
    if file_of(pn) > 3 {
        k ^= 7;
        e ^= 7;
        pn ^= 7;
    }
    let i = kpk_index((stm != strong) as usize, k, e, pn);
    KPK.get_or_init(kpk_build)[i / 64] >> (i % 64) & 1 != 0
}

fn kpk_build() -> Vec<u64> {
    init();
    const UNKNOWN: u8 = 0;
    const WIN: u8 = 1;
    const DRAW: u8 = 2;
    const INVALID: u8 = 3;
    let size = 6 << 15;
    let mut r = vec![UNKNOWN; size];
    let split = |i: usize| {
        let pawn = (i >> 13 & 3) + 8 * ((i >> 15) + 1);
        (i & 1, i >> 7 & 63, i >> 1 & 63, pawn)
    };
    for (i, v) in r.iter_mut().enumerate() {
        let (stm, wk, bk, pawn) = split(i);
        let pa = pawn_attacks(WHITE, pawn);
        if distance(wk, bk) <= 1 || wk == pawn || bk == pawn || (stm == 0 && pa >> bk & 1 != 0) {
            *v = INVALID;
        } else if stm == 0 && rank_of(pawn) == 6 {
            let q = pawn + 8;
            // Promotion that is not immediately captured wins (stalemate cases resolve as draws
            // only when the queen would be lost, which this test already excludes).
            if q != wk && q != bk && (distance(bk, q) > 1 || distance(wk, q) == 1) {
                *v = WIN;
            }
        } else if stm == 1 {
            let covered = king_attacks(wk) | pa;
            let moves = king_attacks(bk) & !covered;
            let takes = king_attacks(bk) >> pawn & 1 != 0 && king_attacks(wk) >> pawn & 1 == 0;
            if takes || (moves & !(1 << pawn) == 0 && pa >> bk & 1 == 0 && king_attacks(bk) & !covered & (1 << pawn) == 0) {
                *v = DRAW; // pawn lost, or stalemate
            }
        }
    }
    loop {
        let mut changed = false;
        for i in 0..size {
            if r[i] != UNKNOWN {
                continue;
            }
            let (stm, wk, bk, pawn) = split(i);
            let (mut any_win, mut any_unknown, mut any_draw) = (false, false, false);
            let mut see = |v: u8| match v {
                WIN => any_win = true,
                DRAW => any_draw = true,
                UNKNOWN => any_unknown = true,
                _ => {}
            };
            if stm == 0 {
                for t in Bits(king_attacks(wk) & !(1 << pawn)) {
                    see(r[kpk_index(1, t, bk, pawn)]);
                }
                let one = pawn + 8;
                if rank_of(pawn) < 6 && one != wk && one != bk {
                    see(r[kpk_index(1, wk, bk, one)]);
                    if rank_of(pawn) == 1 && one + 8 != wk && one + 8 != bk {
                        see(r[kpk_index(1, wk, bk, one + 8)]);
                    }
                }
                let v = if any_win { WIN } else if any_unknown { UNKNOWN } else { DRAW };
                changed |= v != UNKNOWN;
                r[i] = v;
            } else {
                for t in Bits(king_attacks(bk) & !(1 << pawn)) {
                    see(r[kpk_index(0, wk, t, pawn)]);
                }
                let v = if any_draw { DRAW } else if any_unknown { UNKNOWN } else { WIN };
                changed |= v != UNKNOWN;
                r[i] = v;
            }
        }
        if !changed {
            break;
        }
    }
    let mut bits = vec![0u64; size / 64];
    for (i, v) in r.iter().enumerate() {
        if *v == WIN {
            bits[i / 64] |= 1 << (i % 64);
        }
    }
    bits
}
