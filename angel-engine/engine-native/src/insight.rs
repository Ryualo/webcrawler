//! Facts about positions and moves for the coach: everything here is computed from the board
//! with the engine's own attack tables and static exchange evaluation. Output is JSON.
use crate::bitboard::*;
use crate::eval::params::GROUPS;
use crate::eval::{breakdown, outpost_squares, MAX_PHASE};
use crate::position::{Position, SEE_VALUE};
use crate::types::*;

const LETTER: &[u8] = b"pnbrqk";

fn val(pt: PieceType) -> i32 {
    if pt == KING { 10_000 } else { SEE_VALUE[pt] }
}
fn list(b: u64) -> String {
    Bits(b).map(|s| format!("\"{}\"", sq_name(s))).collect::<Vec<_>>().join(",")
}
fn pair(b: [u64; 2]) -> String {
    format!("[[{}],[{}]]", list(b[0]), list(b[1]))
}

/// Largest threshold the exchange on the target square reaches.
pub fn see_value(p: &Position, m: Move) -> i32 {
    let (mut lo, mut hi) = (-1100i32, 2200i32);
    while lo < hi {
        let mid = (lo + hi + 1).div_euclid(2);
        if p.see_ge(m, mid) { lo = mid } else { hi = mid - 1 }
    }
    lo
}

/// The same position with the other side to move, if that is legal.
fn flipped(p: &Position) -> Option<Position> {
    if p.in_check() {
        return None;
    }
    let mut q = p.clone();
    q.make_null();
    Some(q)
}

/// Pieces of the side not to move that can be won by an immediate capture: (square, gain, by).
fn winnable(p: &Position) -> Vec<(Square, i32, Square)> {
    let mut out: Vec<(Square, i32, Square)> = vec![];
    for &m in p.tactical_moves().as_slice() {
        if !m.is_capture() || m.flag() == EP {
            continue;
        }
        let g = see_value(p, m);
        if g >= 60 {
            match out.iter_mut().find(|o| o.0 == m.to()) {
                Some(o) if o.1 < g => *o = (m.to(), g, m.from()),
                Some(_) => {}
                None => out.push((m.to(), g, m.from())),
            }
        }
    }
    out
}

fn attacked_by(p: &Position, c: Color) -> u64 {
    let occ = p.occ();
    let mut a = pawns_attack(c, p.bb(c, PAWN));
    for pt in KNIGHT..=KING {
        for s in Bits(p.bb(c, pt)) {
            a |= piece_attacks(pt, s, occ);
        }
    }
    a
}

/// Attack pressure on the king of `c`: enemy piece weight and hits on the king zone.
pub fn king_pressure(p: &Position, c: Color) -> i32 {
    let (k, e, occ) = (p.king(c), c ^ 1, p.occ());
    let zone = king_attacks(k) | forward(c, king_attacks(k)) | 1 << k;
    let mut u = 0;
    for pt in KNIGHT..=QUEEN {
        for s in Bits(p.bb(e, pt)) {
            let hits = (piece_attacks(pt, s, occ) & zone).count_ones() as i32;
            if hits > 0 {
                u += [0, 2, 2, 3, 4][pt] + hits;
            }
        }
    }
    u + 2 * (pawns_attack(e, p.bb(e, PAWN)) & king_attacks(k)).count_ones() as i32
}

struct Pin {
    pinned: Square,
    by: Square,
    behind: Square,
}
/// Lines where a slider of `c` holds an enemy piece in front of a more valuable one.
fn pins_by(p: &Position, c: Color) -> Vec<Pin> {
    let (occ, e) = (p.occ(), c ^ 1);
    let mut out = vec![];
    for pt in [BISHOP, ROOK, QUEEN] {
        for s in Bits(p.bb(c, pt)) {
            let dirs = |o: u64| match pt {
                BISHOP => bishop_attacks(s, o),
                ROOK => rook_attacks(s, o),
                _ => bishop_attacks(s, o) | rook_attacks(s, o),
            };
            for a in Bits(dirs(occ) & p.colors[e]) {
                let front = piece_type(p.board[a]);
                if front == PAWN || front == KING {
                    continue;
                }
                let behind = dirs(occ ^ 1 << a) & !dirs(occ) & line(s, a) & p.colors[e];
                for b in Bits(behind) {
                    let bt = piece_type(p.board[b]);
                    if val(bt) > val(front) && (bt == KING || val(bt) > val(pt)) {
                        out.push(Pin { pinned: a, by: s, behind: b });
                    }
                }
            }
        }
    }
    out
}

pub fn position_json(p: &Position) -> String {
    let (groups, total) = breakdown(p);
    let occ = p.occ();
    let att = [attacked_by(p, WHITE), attacked_by(p, BLACK)];
    let pawns = [p.bb(WHITE, PAWN), p.bb(BLACK, PAWN)];
    let tb = t();
    let (mut iso, mut dbl, mut passed, mut loose) = ([0u64; 2], [0u64; 2], [0u64; 2], [0u64; 2]);
    let (mut outposts, mut pressure, mut material, mut mobility) = ([0u64; 2], [0i32; 2], [0i32; 2], [0u32; 2]);
    for c in 0..2 {
        let e = c ^ 1;
        for s in Bits(pawns[c]) {
            if tb.adjacent[file_of(s)] & pawns[c] == 0 {
                iso[c] |= 1 << s;
            }
            if tb.passed[c][s] & (FILE_A << file_of(s)) & pawns[c] != 0 {
                dbl[c] |= 1 << s;
            } else if tb.passed[c][s] & pawns[e] == 0 {
                passed[c] |= 1 << s;
            }
        }
        for s in Bits(p.colors[c] & !p.types[PAWN] & !p.types[KING]) {
            // Undefended: nobody recaptures on this square.
            if p.attackers(s, occ) & p.colors[c] == 0 {
                loose[c] |= 1 << s;
            }
            mobility[c] += (piece_attacks(piece_type(p.board[s]), s, occ) & !p.colors[c]).count_ones();
        }
        outposts[c] = outpost_squares(c, pawns_attack(c, pawns[c]), pawns[e]) & p.colors[c] & (p.types[KNIGHT] | p.types[BISHOP]);
        pressure[c] = king_pressure(p, c);
        material[c] = (PAWN..=QUEEN).map(|pt| [1, 3, 3, 5, 9][pt] * p.bb(c, pt).count_ones() as i32).sum();
    }
    let mut hanging = vec![];
    let mut push = |q: &Position| {
        for (s, g, by) in winnable(q) {
            hanging.push(format!(
                "{{\"sq\":\"{}\",\"piece\":\"{}\",\"color\":{},\"gain\":{},\"by\":\"{}\"}}",
                sq_name(s), LETTER[piece_type(q.board[s])] as char, piece_color(q.board[s]), g, sq_name(by)
            ));
        }
    };
    push(p);
    if let Some(q) = flipped(p) {
        push(&q);
    }
    let pins: Vec<String> = (0..2)
        .flat_map(|c| pins_by(p, c).into_iter().map(move |x| (c, x)))
        .map(|(c, x)| {
            format!(
                "{{\"color\":{},\"sq\":\"{}\",\"by\":\"{}\",\"behind\":\"{}\",\"absolute\":{}}}",
                c ^ 1, sq_name(x.pinned), sq_name(x.by), sq_name(x.behind), piece_type(p.board[x.behind]) == KING
            )
        })
        .collect();
    let blocked = (forward(WHITE, pawns[0]) & pawns[1]).count_ones();
    let open = (0..8).filter(|f| (pawns[0] | pawns[1]) & (FILE_A << f) == 0).count();
    let tension = (pawns_attack(WHITE, pawns[0]) & pawns[1]).count_ones();
    let center: Vec<u32> = (0..2)
        .map(|c| (att[c] & 0x0000_0018_1800_0000).count_ones() + (pawns[c] & 0x0000_0018_1800_0000).count_ones())
        .collect();
    let l = p.legal_moves();
    let checks = l.as_slice().iter().filter(|&&m| {
        let mut q = p.clone();
        q.make(m);
        q.in_check()
    }).count();
    let g: Vec<String> = GROUPS.iter().zip(groups).map(|(n, v)| format!("\"{n}\":{v}")).collect();
    format!(
        "{{\"fen\":\"{}\",\"check\":{},\"phase\":{},\"eval\":{},\"groups\":{{{}}},\"hanging\":[{}],\"loose\":{},\"pins\":[{}],\"isolated\":{},\"doubled\":{},\"passed\":{},\"outposts\":{},\"pressure\":[{},{}],\"material\":[{},{}],\"mobility\":[{},{}],\"center\":[{},{}],\"blocked\":{},\"open\":{},\"tension\":{},\"legal\":{},\"captures\":{},\"checks\":{}}}",
        p.fen(), p.in_check(), p.phase.min(MAX_PHASE), total, g.join(","), hanging.join(","), pair(loose), pins.join(","),
        pair(iso), pair(dbl), pair(passed), pair(outposts), pressure[0], pressure[1], material[0], material[1],
        mobility[0], mobility[1], center[0], center[1], blocked, open, tension, l.len,
        l.as_slice().iter().filter(|m| m.is_capture()).count(), checks
    )
}

/// Tactical motifs created by playing `m`: (name, squares involved).
pub fn motifs(p: &Position, m: Move) -> Vec<(&'static str, Vec<Square>)> {
    let mut out: Vec<(&'static str, Vec<Square>)> = vec![];
    let (us, them) = (p.stm, p.stm ^ 1);
    let (from, to) = (m.from(), m.to());
    let mut q = p.clone();
    q.make(m);
    let pt = piece_type(q.board[to]);
    let ek = q.king(them);
    let before = winnable(p);

    if q.in_check() && !q.has_legal_move() {
        out.push(("mate", vec![ek]));
        let home = rank_of(relative(them, ek)) == 0;
        let checker = q.checkers.trailing_zeros() as usize;
        let heavy = matches!(piece_type(q.board[checker]), ROOK | QUEEN);
        if home && heavy && rank_of(checker) == rank_of(ek) {
            out.push(("back_rank", vec![checker, ek]));
        }
        return out;
    }
    if m.is_promo() {
        out.push(("promotion", vec![to]));
    }
    if m.is_capture() && m.flag() != EP {
        let undefended = p.attackers(to, p.occ() ^ 1 << from) & p.colors[them] == 0;
        if undefended && p.captured_type(m) != PAWN {
            out.push(("hanging", vec![to]));
        } else if see_value(p, m) >= 100 {
            out.push(("wins_exchange", vec![to]));
        }
    }
    if q.checkers.count_ones() > 1 {
        out.push(("double_check", Bits(q.checkers).collect()));
    }

    let occ = q.occ();
    // The moved piece must not simply be lost, unless the opponent has to answer a check first.
    let safe = !q.tactical_moves().as_slice().iter().any(|&r| r.to() == to && r.is_capture() && q.see_ge(r, 60));
    let defended = |s: Square| q.attackers(s, occ) & q.colors[them] != 0;
    let worth = |s: Square, attacker: PieceType| {
        let v = piece_type(q.board[s]);
        v == KING || val(v) > val(attacker) + 50 || (v != PAWN && !defended(s))
    };
    let att = if pt == PAWN { pawn_attacks(us, to) } else { piece_attacks(pt, to, occ) };
    let hit: Vec<Square> = Bits(att & q.colors[them]).filter(|&s| worth(s, pt)).collect();
    if hit.len() >= 2 && safe {
        out.push(("fork", hit.clone()));
    }

    if matches!(pt, BISHOP | ROOK | QUEEN) && safe {
        let old: Vec<(Square, Square)> = pins_by(p, us).iter().map(|x| (x.pinned, x.behind)).collect();
        for x in pins_by(&q, us) {
            if x.by == to && !old.contains(&(x.pinned, x.behind)) {
                out.push(("pin", vec![x.pinned, x.behind]));
            }
        }
        for a in Bits(att & q.colors[them]) {
            let front = piece_type(q.board[a]);
            if val(front) <= val(pt) + 50 && front != KING {
                continue;
            }
            let through = piece_attacks(pt, to, occ ^ 1 << a) & !att & line(to, a) & q.colors[them];
            for b in Bits(through) {
                let bt = piece_type(q.board[b]);
                if bt != PAWN && val(bt) <= val(front) && (val(bt) > val(pt) + 50 || !defended(b)) {
                    out.push(("skewer", vec![a, b]));
                }
            }
        }
    }
    for st in [BISHOP, ROOK, QUEEN] {
        for s in Bits(q.bb(us, st) & !(1 << to)) {
            let new = piece_attacks(st, s, occ) & !piece_attacks(st, s, p.occ()) & q.colors[them];
            for v in Bits(new) {
                if line(s, v) >> from & 1 != 0 && worth(v, st) {
                    out.push((if v == ek { "discovered_check" } else { "discovered_attack" }, vec![s, v]));
                }
            }
        }
    }
    if let Some(n) = flipped(&q) {
        let now = winnable(&n);
        let fresh: Vec<Square> = now.iter().filter(|w| !before.iter().any(|b| b.0 == w.0)).map(|w| w.0).collect();
        if m.is_capture() && m.flag() != EP {
            // Did the captured piece guard something that has now become winnable?
            let gone = p.captured_type(m);
            let guarded = if gone == PAWN { pawn_attacks(them, to) } else { piece_attacks(gone, to, p.occ()) };
            let left: Vec<Square> = fresh.iter().copied().filter(|&s| guarded >> s & 1 != 0).collect();
            if !left.is_empty() {
                out.push(("removes_defender", left));
            }
        }
        if fresh.len() >= 2 && !out.iter().any(|o| o.0 == "fork") && safe {
            out.push(("double_attack", fresh.clone()));
        }
        // Trapped: an attacked piece none of whose moves reaches safety.
        for s in fresh {
            let v = piece_type(q.board[s]);
            if v == PAWN || v == KING {
                continue;
            }
            let exits: Vec<Move> = q.legal_moves().as_slice().iter().copied().filter(|x| x.from() == s).collect();
            let lost = exits.iter().all(|&x| {
                let taken = if x.is_capture() { val(q.captured_type(x)) } else { 0 };
                let mut r = q.clone();
                r.make(x);
                r.tactical_moves().as_slice().iter().any(|&y| y.to() == x.to() && y.is_capture() && see_value(&r, y) - taken >= 100)
            });
            if lost {
                out.push(("trapped", vec![s]));
            }
        }
    }
    out
}

pub fn move_json(p: &Position, m: Move) -> String {
    let ms: Vec<String> = motifs(p, m)
        .iter()
        .map(|(k, s)| {
            let sq: Vec<String> = s.iter().map(|&x| format!("\"{}\"", sq_name(x))).collect();
            format!("{{\"kind\":\"{k}\",\"squares\":[{}]}}", sq.join(","))
        })
        .collect();
    let mut q = p.clone();
    q.make(m);
    format!(
        "{{\"move\":\"{}\",\"san\":\"{}\",\"see\":{},\"check\":{},\"capture\":{},\"motifs\":[{}]}}",
        m.uci(), p.san(m), see_value(p, m), q.in_check(), m.is_capture(), ms.join(",")
    )
}
