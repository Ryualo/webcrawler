//! Angel's evaluation: a tapered sum of named, trainable terms.
//!
//! The same code path serves play and training. `evaluate_with` is generic over a `Trace`; the
//! engine uses the no-op trace, the tuner records how often each weight was used.
pub mod endgame;
pub mod params;

use crate::bitboard::*;
use crate::position::Position;
use crate::types::*;
use params::*;
use std::ops::*;

/// Middlegame and endgame scores packed into one integer.
#[derive(Clone, Copy, PartialEq, Eq, Debug, Default)]
pub struct S(pub i32);
impl S {
    #[inline(always)]
    pub const fn new(mg: i32, eg: i32) -> S {
        S((eg << 16) + mg)
    }
    #[inline(always)]
    pub fn mg(self) -> i32 {
        self.0 as i16 as i32
    }
    #[inline(always)]
    pub fn eg(self) -> i32 {
        ((self.0 + 0x8000) >> 16) as i16 as i32
    }
}
impl Add for S {
    type Output = S;
    #[inline(always)]
    fn add(self, o: S) -> S {
        S(self.0.wrapping_add(o.0))
    }
}
impl Sub for S {
    type Output = S;
    #[inline(always)]
    fn sub(self, o: S) -> S {
        S(self.0.wrapping_sub(o.0))
    }
}
impl Neg for S {
    type Output = S;
    #[inline(always)]
    fn neg(self) -> S {
        S(self.0.wrapping_neg())
    }
}
impl Mul<i32> for S {
    type Output = S;
    #[inline(always)]
    fn mul(self, o: i32) -> S {
        S(self.0.wrapping_mul(o))
    }
}
impl AddAssign for S {
    #[inline(always)]
    fn add_assign(&mut self, o: S) {
        *self = *self + o;
    }
}
impl SubAssign for S {
    #[inline(always)]
    fn sub_assign(&mut self, o: S) {
        *self = *self - o;
    }
}

pub trait Trace {
    const ON: bool;
    fn add(&mut self, idx: usize, count: i32);
}
pub struct NoTrace;
impl Trace for NoTrace {
    const ON: bool = false;
    #[inline(always)]
    fn add(&mut self, _: usize, _: i32) {}
}
pub struct Coefs(pub Vec<i16>);
impl Trace for Coefs {
    const ON: bool = true;
    fn add(&mut self, idx: usize, count: i32) {
        self.0[idx] += count as i16;
    }
}

#[derive(Clone, Copy, Default)]
struct PawnEntry {
    key: u64,
    score: S,
    passed: [u64; 2],
}
/// Cache of pawn-structure scores; pawn structure changes rarely during search.
pub struct PawnCache(Vec<PawnEntry>);
impl PawnCache {
    pub fn new() -> Self {
        PawnCache(vec![PawnEntry::default(); 1 << 13])
    }
    pub fn clear(&mut self) {
        self.0.fill(PawnEntry::default());
    }
}
impl Default for PawnCache {
    fn default() -> Self {
        Self::new()
    }
}

pub const MAX_PHASE: i32 = 24;
const CENTER: u64 = 0x0000_0018_1800_0000;

#[inline(always)]
fn sgn(c: Color) -> i32 {
    1 - 2 * c as i32
}

/// Static evaluation in centipawns from the side to move's point of view.
pub fn evaluate(p: &Position, cache: &mut PawnCache) -> i32 {
    let v = evaluate_with(p, Some(cache), &mut NoTrace).0;
    if p.stm == WHITE { v } else { -v }
}

/// White-relative score, its tapered components and the endgame scale (out of 64).
pub fn evaluate_with<T: Trace>(p: &Position, cache: Option<&mut PawnCache>, t: &mut T) -> (i32, S, i32) {
    let w = &p.params.w;
    let mut score = p.psq;
    macro_rules! add {
        ($c:expr, $idx:expr, $n:expr) => {{
            let i: usize = $idx;
            let n: i32 = $n * sgn($c);
            score += w[i] * n;
            t.add(i, n);
        }};
    }
    if T::ON {
        for s in Bits(p.occ()) {
            let pc = p.board[s];
            let (c, pt) = (piece_color(pc), piece_type(pc));
            if pt < KING {
                t.add(MATERIAL + pt, sgn(c));
            }
            t.add(PST + pt * 64 + relative(c, s), sgn(c));
        }
    }

    // Pawn structure, cached by pawn+king hash.
    let mut entry = PawnEntry::default();
    let mut hit = false;
    let mut slot = None;
    if !T::ON {
        if let Some(c) = cache {
            let i = p.pawn_key as usize & (c.0.len() - 1);
            entry = c.0[i];
            hit = entry.key == p.pawn_key && p.pawn_key != 0;
            slot = Some(&mut c.0[i]);
        }
    }
    if !hit {
        let (s, passed) = pawn_structure(p, t);
        entry = PawnEntry { key: p.pawn_key, score: s, passed };
        if let Some(e) = slot {
            *e = entry;
        }
    }
    score += entry.score;

    let occ = p.occ();
    let pawns = [p.bb(WHITE, PAWN), p.bb(BLACK, PAWN)];
    let pawn_att = [pawns_attack(WHITE, pawns[0]), pawns_attack(BLACK, pawns[1])];
    let kings = [p.king(WHITE), p.king(BLACK)];
    let mut att_by = [[0u64; 6]; 2];
    let mut att_all = [0u64; 2];
    let mut att_two = [0u64; 2];
    // Danger units collected against the king of each colour.
    let mut danger = [0i32; 2];
    let mut attackers = [0i32; 2];

    for c in 0..2 {
        att_by[c][PAWN] = pawn_att[c];
        att_by[c][KING] = king_attacks(kings[c]);
        att_all[c] = pawn_att[c] | att_by[c][KING];
        att_two[c] = pawn_att[c] & att_by[c][KING];
    }
    for c in 0..2 {
        let e = c ^ 1;
        let zone = t_ring(kings[e], e);
        // Squares worth having mobility on: not own king/blocked pawns, not hit by enemy pawns.
        let area = !(pawn_att[e] | pawns[c] & forward(e, occ) | 1 << kings[c]);
        let outposts = outpost_squares(c, pawn_att[c], pawns[e]);
        for pt in KNIGHT..=QUEEN {
            for s in Bits(p.bb(c, pt)) {
                let a = match pt {
                    BISHOP => bishop_attacks(s, occ ^ p.bb(c, QUEEN)),
                    ROOK => rook_attacks(s, occ ^ p.bb(c, QUEEN) ^ p.bb(c, ROOK)),
                    _ => piece_attacks(pt, s, occ),
                };
                att_two[c] |= att_all[c] & a;
                att_all[c] |= a;
                att_by[c][pt] |= a;
                let mob = (a & area).count_ones() as usize;
                let base = [0, MOB_KNIGHT, MOB_BISHOP, MOB_ROOK, MOB_QUEEN][pt];
                add!(c, base + mob, 1);
                let hits = (a & zone).count_ones() as i32;
                if hits > 0 {
                    attackers[e] += 1;
                    danger[e] += [0, 2, 2, 3, 4][pt] + hits;
                }
                let bit = 1u64 << s;
                match pt {
                    KNIGHT => {
                        if bit & outposts != 0 {
                            add!(c, KNIGHT_OUTPOST, 1);
                        } else if a & outposts & !p.colors[c] != 0 {
                            add!(c, OUTPOST_REACH, 1);
                        }
                    }
                    BISHOP => {
                        if bit & outposts != 0 {
                            add!(c, BISHOP_OUTPOST, 1);
                        }
                        let shade = if bit & DARK != 0 { DARK } else { !DARK };
                        add!(c, BAD_BISHOP, (pawns[c] & shade).count_ones() as i32);
                    }
                    ROOK => {
                        let file = FILE_A << file_of(s);
                        if file & pawns[c] == 0 {
                            add!(c, if file & pawns[e] == 0 { ROOK_OPEN } else { ROOK_SEMI }, 1);
                        }
                        if rank_of(relative(c, s)) == 6 {
                            add!(c, ROOK_SEVENTH, 1);
                        }
                        let ahead = t_passed_file(c, s);
                        if ahead & entry.passed[c] != 0 {
                            add!(c, ROOK_BEHIND_PASSER, 1);
                        }
                    }
                    _ => {}
                }
                if (pt == KNIGHT || pt == BISHOP) && forward(c, bit) & pawns[c] != 0 {
                    add!(c, MINOR_BEHIND_PAWN, 1);
                }
            }
        }
        if p.bb(c, BISHOP) & DARK != 0 && p.bb(c, BISHOP) & !DARK != 0 {
            add!(c, BISHOP_PAIR, 1);
        }
    }

    for c in 0..2 {
        let e = c ^ 1;
        // Threats against enemy pieces.
        let minors = att_by[c][KNIGHT] | att_by[c][BISHOP];
        let weak = p.colors[e] & !att_all[e] & att_all[c];
        for pt in PAWN..=QUEEN {
            let v = p.bb(e, pt);
            add!(c, THREAT_PAWN + pt, (v & pawn_att[c]).count_ones() as i32);
            let undefended = if pt == PAWN { v & !pawn_att[e] } else { v };
            add!(c, THREAT_MINOR + pt, (undefended & minors).count_ones() as i32);
            add!(c, THREAT_ROOK + pt, (undefended & att_by[c][ROOK]).count_ones() as i32);
        }
        add!(c, HANGING, (weak & !p.types[KING]).count_ones() as i32);
        let push = forward(c, pawns[c]) & !occ & !(pawn_att[e]) & (!att_all[e] | att_all[c]);
        let hit = pawns_attack(c, push) & p.colors[e] & !p.types[PAWN] & !pawn_att[c];
        add!(c, PAWN_PUSH_THREAT, hit.count_ones() as i32);

        // King danger: attackers near the king, safe checks and undefended ring squares.
        let k = kings[c];
        if attackers[c] > 1 || attackers[c] == 1 && p.bb(e, QUEEN) != 0 {
            let safe = !p.colors[e] & (!att_all[c] | att_two[e] & !att_two[c] & !pawn_att[c]);
            let (ra, ba) = (rook_attacks(k, occ), bishop_attacks(k, occ));
            let mut u = danger[c];
            u += 3 * (knight_attacks(k) & att_by[e][KNIGHT] & safe != 0) as i32;
            u += 2 * (ba & att_by[e][BISHOP] & safe != 0) as i32;
            u += 4 * (ra & att_by[e][ROOK] & safe != 0) as i32;
            u += 3 * ((ra | ba) & att_by[e][QUEEN] & safe != 0) as i32;
            let ring = king_attacks(k);
            u += 2 * (ring & att_all[e] & !(att_all[c] & !att_by[c][KING] | att_by[c][QUEEN])).count_ones() as i32;
            if p.bb(e, QUEEN) == 0 {
                u = u / 2;
            }
            add!(c, KING_DANGER + u.clamp(0, 39) as usize, 1);
        }

        // Passed pawns: dynamic part.
        for s in Bits(entry.passed[c]) {
            let r = rank_of(relative(c, s));
            let stop = if c == WHITE { s + 8 } else { s - 8 };
            if occ >> stop & 1 == 0 {
                add!(c, PASSED_FREE + r, 1);
                if att_all[e] >> stop & 1 == 0 || att_all[c] >> stop & 1 != 0 && att_two[e] >> stop & 1 == 0 {
                    add!(c, PASSED_SAFE + r, 1);
                }
            }
            if r >= 3 {
                add!(c, PASSED_KING_OWN + distance(kings[c], stop), 1);
                add!(c, PASSED_KING_ENEMY + distance(kings[e], stop), 1);
            }
        }

        // Coordination: minor and major pieces protected by another piece of their side.
        let pieces = p.colors[c] & !p.types[PAWN] & !p.types[KING];
        add!(c, COORDINATION, (pieces & att_all[c]).count_ones() as i32);
        // Central control and space behind the own pawn front.
        add!(c, CENTER_PAWN, (pawns[c] & CENTER).count_ones() as i32);
        let ctl = (pawn_att[c] & CENTER).count_ones() + (minors & CENTER).count_ones();
        add!(c, CENTER_CONTROL, ctl as i32);
        let camp = if c == WHITE { 0x0000_0000_3C3C_3C00u64 } else { 0x003C_3C3C_0000_0000 };
        let front = if c == WHITE {
            let mut b = pawns[c] >> 8;
            b |= b >> 8;
            b | b >> 16
        } else {
            let mut b = pawns[c] << 8;
            b |= b << 8;
            b | b << 16
        };
        let sp = camp & !pawns[c] & !pawn_att[e];
        let n = sp.count_ones() + (sp & front & !att_all[e]).count_ones();
        add!(c, SPACE, n as i32);
    }
    add!(p.stm, TEMPO, 1);

    let raw_eg = score.eg();
    let strong = if raw_eg > 0 { WHITE } else { BLACK };
    let scale = endgame::scale(p, strong);
    let ph = p.phase.min(MAX_PHASE);
    let mut v = (score.mg() * ph + raw_eg * (MAX_PHASE - ph) * scale / 64) / MAX_PHASE;
    if !T::ON {
        v += endgame::mop_up(p);
        if let Some(k) = endgame::known(p) {
            v = k;
        }
    }
    (v, score, scale)
}

#[inline(always)]
fn t_ring(k: Square, c: Color) -> u64 {
    // The ring plus the three squares in front of it (toward the attacker).
    let r = crate::bitboard::t().ring[k];
    r | forward(c, r)
}
#[inline(always)]
fn t_passed_file(c: Color, s: Square) -> u64 {
    crate::bitboard::t().passed[c][s] & (FILE_A << file_of(s))
}

/// Squares in enemy territory, defended by an own pawn, that no enemy pawn can ever challenge.
pub fn outpost_squares(c: Color, own_pawn_att: u64, enemy_pawns: u64) -> u64 {
    let ranks: u64 = if c == WHITE { 0x0000_FFFF_FF00_0000 } else { 0x0000_00FF_FFFF_0000 };
    let mut out = 0;
    for s in Bits(ranks & own_pawn_att) {
        let tb = crate::bitboard::t();
        let span = tb.passed[c][s] & tb.adjacent[file_of(s)];
        if span & enemy_pawns == 0 {
            out |= 1 << s;
        }
    }
    out
}

/// Pawn structure and king shelter. Depends only on pawns and kings, hence cacheable.
fn pawn_structure<T: Trace>(p: &Position, t: &mut T) -> (S, [u64; 2]) {
    let w = &p.params.w;
    let tb = crate::bitboard::t();
    let mut score = S(0);
    let mut passed = [0u64; 2];
    macro_rules! add {
        ($c:expr, $idx:expr, $n:expr) => {{
            let i: usize = $idx;
            let n: i32 = $n * sgn($c);
            score += w[i] * n;
            t.add(i, n);
        }};
    }
    for c in 0..2 {
        let e = c ^ 1;
        let (own, opp) = (p.bb(c, PAWN), p.bb(e, PAWN));
        let own_att = pawns_attack(c, own);
        let opp_att = pawns_attack(e, opp);
        for s in Bits(own) {
            let f = file_of(s);
            let r = rank_of(relative(c, s));
            let bit = 1u64 << s;
            let file = FILE_A << f;
            let ahead = tb.passed[c][s];
            let neighbours = tb.adjacent[f] & own;
            let blocked_by_own = ahead & file & own != 0;
            if blocked_by_own {
                add!(c, DOUBLED, 1);
            }
            let side_by_side = ((bit & !FILE_A) >> 1 | (bit & !FILE_H) << 1) & own;
            let supported = own_att & bit != 0;
            if side_by_side != 0 || supported {
                add!(c, CONNECTED + r, 1);
            }
            let open = file & opp == 0;
            if neighbours == 0 {
                add!(c, ISOLATED, 1);
                if open {
                    add!(c, ISOLATED_OPEN, 1);
                }
            } else {
                // Backward: no neighbour level or behind, and the stop square is pawn-controlled.
                let behind = neighbours & !tb.passed[c][s];
                let stop = forward(c, bit);
                if behind == 0 && stop & opp_att != 0 {
                    add!(c, BACKWARD, 1);
                }
            }
            if ahead & opp == 0 && !blocked_by_own {
                passed[c] |= bit;
                add!(c, PASSED + r, 1);
            } else if open && !blocked_by_own {
                let guards = (ahead & opp & tb.adjacent[f]).count_ones();
                let helpers = (neighbours & !(ahead & !forward(c, bit))).count_ones();
                if helpers >= guards {
                    add!(c, CANDIDATE + r, 1);
                }
            }
        }
        // King shelter on the king's file and its neighbours.
        let k = p.king(c);
        let kf = file_of(k).clamp(1, 6);
        let kr = rank_of(relative(c, k));
        let kr_abs = 8 * rank_of(k) as u32;
        let ahead_or_level = if c == WHITE { !0u64 << kr_abs } else { !0u64 >> (56 - kr_abs) };
        for f in kf - 1..=kf + 1 {
            let file = FILE_A << f;
            let mine = file & ahead_or_level & own;
            let d = if mine == 0 {
                0
            } else {
                let s = if c == WHITE { mine.trailing_zeros() } else { 63 - mine.leading_zeros() } as usize;
                (rank_of(relative(c, s)) as i32 - kr as i32).clamp(1, 3) as usize
            };
            add!(c, SHIELD + d, 1);
            let theirs = file & opp;
            if theirs != 0 {
                let s = if c == WHITE { theirs.trailing_zeros() } else { 63 - theirs.leading_zeros() } as usize;
                add!(c, STORM + 7 - rank_of(relative(c, s)), 1);
            }
            if file & own == 0 {
                add!(c, if file & opp == 0 { KING_OPEN_FILE } else { KING_SEMI_FILE }, 1);
            }
        }
    }
    (score, passed)
}

/// The evaluation split into the concepts of `GROUPS`, tapered, from White's point of view.
/// Returned per group so that the coach can say which part of a position changed.
pub fn breakdown(p: &Position) -> ([i32; GROUPS.len()], i32) {
    let mut c = Coefs(vec![0; COUNT]);
    let (total, _, scale) = evaluate_with(p, None, &mut c);
    let ph = p.phase.min(MAX_PHASE);
    let mut g = [0i32; GROUPS.len()];
    for (i, &n) in c.0.iter().enumerate() {
        if n != 0 {
            let s = p.params.w[i];
            g[group_of(i)] += n as i32 * (s.mg() * ph + s.eg() * (MAX_PHASE - ph) * scale / 64);
        }
    }
    (g.map(|v| v / MAX_PHASE), total)
}
