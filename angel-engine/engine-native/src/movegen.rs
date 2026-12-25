//! Strictly legal move generation using check masks and pin lines.
use crate::bitboard::*;
use crate::position::Position;
use crate::types::*;

/// Squares from which each piece type would check the enemy king, and own pieces that would
/// uncover a check by leaving their line.
pub struct CheckMap {
    from: [u64; 6],
    unveil: u64,
    king: Square,
}

impl Position {
    pub fn check_map(&self) -> CheckMap {
        let (us, them, occ) = (self.stm, self.stm ^ 1, self.occ());
        let k = self.king(them);
        let (b, r) = (bishop_attacks(k, occ), rook_attacks(k, occ));
        let own = self.colors[us];
        let mut snipers = (rook_attacks(k, 0) & (self.types[ROOK] | self.types[QUEEN])
            | bishop_attacks(k, 0) & (self.types[BISHOP] | self.types[QUEEN]))
            & own;
        let mut unveil = 0;
        while snipers != 0 {
            let s = pop(&mut snipers);
            let x = between(k, s) & occ;
            if x != 0 && x & (x - 1) == 0 {
                unveil |= x & own;
            }
        }
        CheckMap { from: [pawn_attacks(them, k), knight_attacks(k), b, r, b | r, 0], unveil, king: k }
    }
    /// Whether `m` checks the enemy king (castling, promotion and en-passant discoveries are
    /// not recognised; this only guides pruning).
    #[inline(always)]
    pub fn gives_check(&self, m: Move, c: &CheckMap) -> bool {
        c.from[self.moved_type(m)] >> m.to() & 1 != 0
            || c.unveil >> m.from() & 1 != 0 && line(c.king, m.from()) >> m.to() & 1 == 0
    }

    /// Quiet moves that give check, for the first ply of quiescence.
    pub fn quiet_checks(&self, l: &mut MoveList) {
        let c = self.check_map();
        for &m in self.legal_moves().as_slice() {
            if m.is_quiet() && self.gives_check(m, &c) {
                l.push(m);
            }
        }
    }

    /// Own pieces that shield the king of `c` from a slider.
    pub fn pinned(&self, c: Color) -> u64 {
        let k = self.king(c);
        let them = self.colors[c ^ 1];
        let mut snipers = rook_attacks(k, them) & (self.types[ROOK] | self.types[QUEEN]) & them
            | bishop_attacks(k, them) & (self.types[BISHOP] | self.types[QUEEN]) & them;
        let mut pins = 0;
        while snipers != 0 {
            let s = pop(&mut snipers);
            let b = between(k, s) & self.occ();
            if b & (b.wrapping_sub(1)) == 0 {
                pins |= b & self.colors[c];
            }
        }
        pins
    }

    pub fn legal_moves(&self) -> MoveList {
        let mut l = MoveList::new();
        self.generate::<false>(&mut l);
        l
    }
    /// Captures and queen promotions only.
    pub fn tactical_moves(&self) -> MoveList {
        let mut l = MoveList::new();
        self.generate::<true>(&mut l);
        l
    }
    pub fn has_legal_move(&self) -> bool {
        self.legal_moves().len > 0
    }

    fn generate<const NOISY: bool>(&self, l: &mut MoveList) {
        let (us, them) = (self.stm, self.stm ^ 1);
        let (own, enemy, occ) = (self.colors[us], self.colors[them], self.occ());
        let k = self.king(us);

        // King moves: test each target with the king lifted off the board.
        let no_king = occ ^ 1 << k;
        let mut kt = king_attacks(k) & !own;
        if NOISY {
            kt &= enemy;
        }
        while kt != 0 {
            let to = pop(&mut kt);
            if self.attackers(to, no_king) & enemy == 0 {
                l.push(Move::new(k, to, if enemy >> to & 1 != 0 { CAPTURE } else { QUIET }));
            }
        }
        if self.checkers & self.checkers.wrapping_sub(1) != 0 {
            return; // double check: only the king may move
        }
        // Squares that capture or block a single checker (everything when not in check).
        let evade = if self.checkers != 0 {
            self.checkers | between(k, self.checkers.trailing_zeros() as usize)
        } else {
            !0
        };
        let pins = self.pinned(us);
        let target = evade & if NOISY { enemy } else { !own };

        for pt in KNIGHT..=QUEEN {
            let mut b = self.bb(us, pt);
            if pt == KNIGHT {
                b &= !pins; // a pinned knight can never stay on its line
            }
            while b != 0 {
                let from = pop(&mut b);
                let mut a = piece_attacks(pt, from, occ) & target;
                if pins >> from & 1 != 0 {
                    a &= line(k, from);
                }
                while a != 0 {
                    let to = pop(&mut a);
                    l.push(Move::new(from, to, if enemy >> to & 1 != 0 { CAPTURE } else { QUIET }));
                }
            }
        }

        let last = if us == WHITE { RANK_1 << 56 } else { RANK_1 };
        let start = if us == WHITE { RANK_1 << 8 } else { RANK_1 << 48 };
        let mut pawns = self.bb(us, PAWN);
        while pawns != 0 {
            let from = pop(&mut pawns);
            let free = if pins >> from & 1 != 0 { line(k, from) } else { !0 };
            let mut caps = pawn_attacks(us, from) & enemy & evade & free;
            while caps != 0 {
                let to = pop(&mut caps);
                if last >> to & 1 != 0 {
                    let lo = if NOISY { 3 } else { 0 };
                    for pr in (lo..4).rev() {
                        l.push(Move::new(from, to, PROMO | CAPTURE | pr));
                    }
                } else {
                    l.push(Move::new(from, to, CAPTURE));
                }
            }
            let one = forward(us, 1 << from) & !occ;
            if one != 0 {
                let to = one.trailing_zeros() as usize;
                if one & last != 0 {
                    if one & evade & free != 0 {
                        let lo = if NOISY { 3 } else { 0 };
                        for pr in (lo..4).rev() {
                            l.push(Move::new(from, to, PROMO | pr));
                        }
                    }
                } else if !NOISY {
                    if one & evade & free != 0 {
                        l.push(Move::new(from, to, QUIET));
                    }
                    if start >> from & 1 != 0 {
                        let two = forward(us, one) & !occ & evade & free;
                        if two != 0 {
                            l.push(Move::new(from, two.trailing_zeros() as usize, DOUBLE));
                        }
                    }
                }
            }
        }
        if self.ep != NO_SQ {
            let to = self.ep as usize;
            let mut c = pawn_attacks(them, to) & self.bb(us, PAWN);
            while c != 0 {
                let from = pop(&mut c);
                if self.ep_is_legal(from, to) {
                    l.push(Move::new(from, to, EP));
                }
            }
        }

        if !NOISY && self.checkers == 0 {
            let (ks, qs) = if us == WHITE { (WK, WQ) } else { (BK, BQ) };
            let safe = |s: Square| self.attackers(s, occ) & enemy == 0;
            if self.castling & ks != 0 && occ & (3 << (k + 1)) == 0 && safe(k + 1) && safe(k + 2) {
                l.push(Move::new(k, k + 2, CASTLE_K));
            }
            if self.castling & qs != 0 && occ & (7 << (k - 3)) == 0 && safe(k - 1) && safe(k - 2) {
                l.push(Move::new(k, k - 2, CASTLE_Q));
            }
        }
    }

    /// Cheap validity test for hash and killer moves; exact because it checks membership.
    pub fn is_legal(&self, m: Move) -> bool {
        self.legal_moves().as_slice().contains(&m)
    }

    pub fn parse_move(&self, s: &str) -> Option<Move> {
        self.legal_moves().as_slice().iter().copied().find(|m| m.uci() == s)
    }

    /// Standard algebraic notation for a legal move.
    pub fn san(&self, m: Move) -> String {
        let mut o = String::new();
        if m.is_castle() {
            o.push_str(if m.flag() == CASTLE_K { "O-O" } else { "O-O-O" });
        } else {
            let pt = self.moved_type(m);
            if pt == PAWN {
                if m.is_capture() {
                    o.push((b'a' + file_of(m.from()) as u8) as char);
                }
            } else {
                o.push(b"PNBRQK"[pt] as char);
                let l = self.legal_moves();
                let rivals: Vec<Square> = l
                    .as_slice()
                    .iter()
                    .filter(|x| x.to() == m.to() && x.from() != m.from() && self.moved_type(**x) == pt)
                    .map(|x| x.from())
                    .collect();
                if !rivals.is_empty() {
                    let name = sq_name(m.from());
                    if rivals.iter().all(|&r| file_of(r) != file_of(m.from())) {
                        o.push_str(&name[..1]);
                    } else if rivals.iter().all(|&r| rank_of(r) != rank_of(m.from())) {
                        o.push_str(&name[1..]);
                    } else {
                        o.push_str(&name);
                    }
                }
            }
            if m.is_capture() {
                o.push('x');
            }
            o.push_str(&sq_name(m.to()));
            if m.is_promo() {
                o.push('=');
                o.push(b"NBRQ"[m.promo() - KNIGHT] as char);
            }
        }
        let mut q = self.clone();
        q.make(m);
        if q.in_check() {
            o.push(if q.has_legal_move() { '+' } else { '#' });
        }
        o
    }
}

pub fn perft(p: &mut Position, depth: usize) -> u64 {
    if depth == 0 {
        return 1;
    }
    let l = p.legal_moves();
    if depth == 1 {
        return l.len as u64;
    }
    let mut n = 0;
    for &m in l.as_slice() {
        p.make(m);
        n += perft(p, depth - 1);
        p.unmake();
    }
    n
}
