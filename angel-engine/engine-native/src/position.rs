//! Position state: bitboards, incremental hashes and scores, make/unmake, FEN and draw rules.
use crate::bitboard::*;
use crate::eval::params::Params;
use crate::eval::S;
use crate::types::*;
use std::sync::Arc;

pub struct Zobrist {
    piece: [[u64; 64]; 13],
    castle: [u64; 16],
    ep: [u64; 65],
    side: u64,
}
const fn zobrist() -> Zobrist {
    let mut z = Zobrist { piece: [[0; 64]; 13], castle: [0; 16], ep: [0; 65], side: 0 };
    let mut s = 0x1F2E_3D4C_5B6A_7988u64;
    let mut p = 0;
    while p < 12 {
        let mut q = 0;
        while q < 64 {
            let (n, o) = Rng::step(s);
            s = n;
            z.piece[p][q] = o;
            q += 1;
        }
        p += 1;
    }
    let mut i = 1;
    while i < 16 {
        let (n, o) = Rng::step(s);
        s = n;
        z.castle[i] = o;
        i += 1;
    }
    let mut f = 0;
    while f < 8 {
        let (n, o) = Rng::step(s);
        s = n;
        // One key per file, stored on both possible en-passant ranks.
        z.ep[16 + f] = o;
        z.ep[40 + f] = o;
        f += 1;
    }
    z.side = Rng::step(s).1;
    z
}
static Z: Zobrist = zobrist();

const fn castle_masks() -> [u8; 64] {
    let mut m = [15u8; 64];
    m[0] = 15 ^ WQ;
    m[7] = 15 ^ WK;
    m[4] = 15 ^ WK ^ WQ;
    m[56] = 15 ^ BQ;
    m[63] = 15 ^ BK;
    m[60] = 15 ^ BK ^ BQ;
    m
}
static CASTLE_MASK: [u8; 64] = castle_masks();

/// Everything `unmake` cannot recompute cheaply.
#[derive(Clone, Copy)]
pub struct Undo {
    pub mv: Move,
    captured: Piece,
    castling: u8,
    ep: u8,
    half: u16,
    pub key: u64,
    pawn_key: u64,
    psq: S,
    phase: i32,
    checkers: u64,
}

#[derive(Clone)]
pub struct Position {
    pub types: [u64; 6],
    pub colors: [u64; 2],
    pub board: [Piece; 64],
    pub stm: Color,
    pub castling: u8,
    pub ep: u8,
    pub half: u16,
    pub full: u16,
    pub key: u64,
    pub pawn_key: u64,
    /// Incrementally maintained material + piece-square score, White minus Black.
    pub psq: S,
    pub phase: i32,
    pub checkers: u64,
    pub hist: Vec<Undo>,
    pub params: Arc<Params>,
}

pub const PHASE_W: [i32; 6] = [0, 1, 1, 2, 4, 0];
pub const START_FEN: &str = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

impl Position {
    pub fn start(params: &Arc<Params>) -> Position {
        Position::from_fen(START_FEN, params).unwrap()
    }

    pub fn from_fen(fen: &str, params: &Arc<Params>) -> Result<Position, String> {
        init();
        let mut p = Position {
            types: [0; 6],
            colors: [0; 2],
            board: [EMPTY; 64],
            stm: WHITE,
            castling: 0,
            ep: NO_SQ,
            half: 0,
            full: 1,
            key: 0,
            pawn_key: 0,
            psq: S(0),
            phase: 0,
            checkers: 0,
            hist: Vec::with_capacity(256),
            params: params.clone(),
        };
        let mut it = fen.split_whitespace();
        let board = it.next().ok_or("empty FEN")?;
        let rows: Vec<&str> = board.split('/').collect();
        if rows.len() != 8 {
            return Err("FEN board must have 8 ranks".into());
        }
        for (i, row) in rows.iter().enumerate() {
            let r = 7 - i;
            let mut f = 0usize;
            for ch in row.chars() {
                if let Some(d) = ch.to_digit(10) {
                    if d == 0 || d > 8 {
                        return Err("bad digit in FEN".into());
                    }
                    f += d as usize;
                } else {
                    let pc = "PNBRQKpnbrqk".find(ch).ok_or(format!("bad piece '{ch}' in FEN"))?;
                    if f > 7 {
                        return Err("FEN rank too long".into());
                    }
                    p.put(pc as Piece, r * 8 + f);
                    f += 1;
                }
            }
            if f != 8 {
                return Err("FEN rank has wrong length".into());
            }
        }
        for c in 0..2 {
            if p.bb(c, KING).count_ones() != 1 {
                return Err("each side needs exactly one king".into());
            }
        }
        if p.types[PAWN] & (RANK_1 | RANK_1 << 56) != 0 {
            return Err("pawn on first or last rank".into());
        }
        match it.next().unwrap_or("w") {
            "w" => {}
            "b" => {
                p.stm = BLACK;
                p.key ^= Z.side;
            }
            _ => return Err("bad side to move".into()),
        }
        for ch in it.next().unwrap_or("-").chars() {
            // Rights are only kept when king and rook really stand on their home squares.
            let (bit, k, r, c) = match ch {
                'K' => (WK, 4, 7, WHITE),
                'Q' => (WQ, 4, 0, WHITE),
                'k' => (BK, 60, 63, BLACK),
                'q' => (BQ, 60, 56, BLACK),
                '-' => continue,
                _ => return Err("bad castling field".into()),
            };
            if p.board[k] == make_piece(c, KING) && p.board[r] == make_piece(c, ROOK) {
                p.castling |= bit;
            }
        }
        p.key ^= Z.castle[p.castling as usize];
        p.checkers = p.attackers(p.king(p.stm), p.occ()) & p.colors[p.stm ^ 1];
        let ep = it.next().unwrap_or("-");
        if ep != "-" {
            let s = parse_sq(ep).ok_or("bad en passant square")?;
            if rank_of(s) == if p.stm == WHITE { 5 } else { 2 } {
                let pushed = if p.stm == WHITE { s - 8 } else { s + 8 };
                if p.board[pushed] == make_piece(p.stm ^ 1, PAWN) && p.board[s] == EMPTY {
                    p.set_ep_if_legal(s);
                }
            }
        }
        p.half = it.next().unwrap_or("0").parse().unwrap_or(0);
        p.full = it.next().unwrap_or("1").parse::<u16>().unwrap_or(1).max(1);
        if p.attackers(p.king(p.stm ^ 1), p.occ()) & p.colors[p.stm] != 0 {
            return Err("side not to move is in check".into());
        }
        Ok(p)
    }

    pub fn fen(&self) -> String {
        let mut o = String::new();
        for r in (0..8).rev() {
            let mut e = 0;
            for f in 0..8 {
                let pc = self.board[r * 8 + f];
                if pc == EMPTY {
                    e += 1;
                } else {
                    if e > 0 {
                        o.push_str(&e.to_string());
                        e = 0;
                    }
                    o.push(b"PNBRQKpnbrqk"[pc as usize] as char);
                }
            }
            if e > 0 {
                o.push_str(&e.to_string());
            }
            if r > 0 {
                o.push('/');
            }
        }
        o.push_str(if self.stm == WHITE { " w " } else { " b " });
        if self.castling == 0 {
            o.push('-');
        }
        for (b, c) in [(WK, 'K'), (WQ, 'Q'), (BK, 'k'), (BQ, 'q')] {
            if self.castling & b != 0 {
                o.push(c);
            }
        }
        o.push(' ');
        o.push_str(&if self.ep == NO_SQ { "-".into() } else { sq_name(self.ep as usize) });
        o.push_str(&format!(" {} {}", self.half, self.full));
        o
    }

    #[inline(always)]
    pub fn bb(&self, c: Color, pt: PieceType) -> u64 {
        self.types[pt] & self.colors[c]
    }
    #[inline(always)]
    pub fn occ(&self) -> u64 {
        self.colors[0] | self.colors[1]
    }
    #[inline(always)]
    pub fn king(&self, c: Color) -> Square {
        self.bb(c, KING).trailing_zeros() as usize
    }
    #[inline(always)]
    pub fn in_check(&self) -> bool {
        self.checkers != 0
    }
    #[inline(always)]
    pub fn has_pieces(&self, c: Color) -> bool {
        self.colors[c] & !(self.types[PAWN] | self.types[KING]) != 0
    }
    #[inline(always)]
    pub fn moved_type(&self, m: Move) -> PieceType {
        piece_type(self.board[m.from()])
    }
    #[inline(always)]
    pub fn captured_type(&self, m: Move) -> PieceType {
        if m.flag() == EP { PAWN } else { piece_type(self.board[m.to()]) }
    }

    #[inline(always)]
    fn put(&mut self, pc: Piece, s: Square) {
        let (c, pt) = (piece_color(pc), piece_type(pc));
        self.board[s] = pc;
        self.types[pt] |= 1 << s;
        self.colors[c] |= 1 << s;
        self.key ^= Z.piece[pc as usize][s];
        if pt == PAWN || pt == KING {
            self.pawn_key ^= Z.piece[pc as usize][s];
        }
        self.psq += self.params.psq[pc as usize][s];
        self.phase += PHASE_W[pt];
    }
    #[inline(always)]
    fn take(&mut self, s: Square) -> Piece {
        let pc = self.board[s];
        let (c, pt) = (piece_color(pc), piece_type(pc));
        self.board[s] = EMPTY;
        self.types[pt] ^= 1 << s;
        self.colors[c] ^= 1 << s;
        self.key ^= Z.piece[pc as usize][s];
        if pt == PAWN || pt == KING {
            self.pawn_key ^= Z.piece[pc as usize][s];
        }
        self.psq -= self.params.psq[pc as usize][s];
        self.phase -= PHASE_W[pt];
        pc
    }
    /// Board-only placement used by `unmake`, where hashes and scores come from the undo record.
    #[inline(always)]
    fn raw_put(&mut self, pc: Piece, s: Square) {
        self.board[s] = pc;
        self.types[piece_type(pc)] |= 1 << s;
        self.colors[piece_color(pc)] |= 1 << s;
    }
    #[inline(always)]
    fn raw_take(&mut self, s: Square) -> Piece {
        let pc = self.board[s];
        self.board[s] = EMPTY;
        self.types[piece_type(pc)] ^= 1 << s;
        self.colors[piece_color(pc)] ^= 1 << s;
        pc
    }

    /// Every piece of either colour attacking `s` given occupancy `occ`.
    #[inline(always)]
    pub fn attackers(&self, s: Square, occ: u64) -> u64 {
        pawn_attacks(BLACK, s) & self.bb(WHITE, PAWN)
            | pawn_attacks(WHITE, s) & self.bb(BLACK, PAWN)
            | knight_attacks(s) & self.types[KNIGHT]
            | king_attacks(s) & self.types[KING]
            | bishop_attacks(s, occ) & (self.types[BISHOP] | self.types[QUEEN])
            | rook_attacks(s, occ) & (self.types[ROOK] | self.types[QUEEN])
    }

    /// Records an en-passant square only when a legal en-passant capture exists, so that two
    /// positions with identical legal moves always share a hash (required for repetition).
    fn set_ep_if_legal(&mut self, s: Square) {
        let us = self.stm;
        let mut cands = pawn_attacks(us ^ 1, s) & self.bb(us, PAWN);
        while cands != 0 {
            let f = pop(&mut cands);
            if self.ep_is_legal(f, s) {
                self.ep = s as u8;
                self.key ^= Z.ep[s];
                return;
            }
        }
    }
    pub(crate) fn ep_is_legal(&self, from: Square, to: Square) -> bool {
        let us = self.stm;
        let cap = if us == WHITE { to - 8 } else { to + 8 };
        let occ = (self.occ() ^ 1 << from ^ 1 << cap) | 1 << to;
        self.attackers(self.king(us), occ) & self.colors[us ^ 1] & !(1 << cap) == 0
    }

    pub fn make(&mut self, m: Move) {
        let mut u = Undo {
            mv: m,
            captured: EMPTY,
            castling: self.castling,
            ep: self.ep,
            half: self.half,
            key: self.key,
            pawn_key: self.pawn_key,
            psq: self.psq,
            phase: self.phase,
            checkers: self.checkers,
        };
        let (us, from, to, flag) = (self.stm, m.from(), m.to(), m.flag());
        if self.ep != NO_SQ {
            self.key ^= Z.ep[self.ep as usize];
            self.ep = NO_SQ;
        }
        self.half += 1;
        if m.is_capture() {
            let cs = if flag == EP { to ^ 8 } else { to };
            u.captured = self.take(cs);
            self.half = 0;
        }
        let pc = self.take(from);
        if piece_type(pc) == PAWN {
            self.half = 0;
        }
        self.put(if m.is_promo() { make_piece(us, m.promo()) } else { pc }, to);
        if m.is_castle() {
            let (rf, rt) = if flag == CASTLE_K { (to + 1, to - 1) } else { (to - 2, to + 1) };
            let r = self.take(rf);
            self.put(r, rt);
        }
        let nc = self.castling & CASTLE_MASK[from] & CASTLE_MASK[to];
        if nc != self.castling {
            self.key ^= Z.castle[self.castling as usize] ^ Z.castle[nc as usize];
            self.castling = nc;
        }
        self.full += us as u16;
        self.stm ^= 1;
        self.key ^= Z.side;
        self.checkers = self.attackers(self.king(us ^ 1), self.occ()) & self.colors[us];
        if flag == DOUBLE {
            self.set_ep_if_legal(to ^ 8);
        }
        self.hist.push(u);
    }

    pub fn unmake(&mut self) {
        let u = self.hist.pop().expect("unmake without make");
        self.stm ^= 1;
        self.restore(&u);
        let us = self.stm;
        self.full -= us as u16;
        let (from, to, flag) = (u.mv.from(), u.mv.to(), u.mv.flag());
        if u.mv.is_castle() {
            let (rf, rt) = if flag == CASTLE_K { (to + 1, to - 1) } else { (to - 2, to + 1) };
            let r = self.raw_take(rt);
            self.raw_put(r, rf);
        }
        let pc = self.raw_take(to);
        self.raw_put(if u.mv.is_promo() { make_piece(us, PAWN) } else { pc }, from);
        if u.captured != EMPTY {
            self.raw_put(u.captured, if flag == EP { to ^ 8 } else { to });
        }
    }

    pub fn make_null(&mut self) {
        self.hist.push(Undo {
            mv: Move::NONE,
            captured: EMPTY,
            castling: self.castling,
            ep: self.ep,
            half: self.half,
            key: self.key,
            pawn_key: self.pawn_key,
            psq: self.psq,
            phase: self.phase,
            checkers: self.checkers,
        });
        if self.ep != NO_SQ {
            self.key ^= Z.ep[self.ep as usize];
            self.ep = NO_SQ;
        }
        // A null move breaks every repetition chain.
        self.half = 0;
        self.stm ^= 1;
        self.key ^= Z.side;
        self.checkers = 0;
    }
    pub fn unmake_null(&mut self) {
        let u = self.hist.pop().expect("unmake_null without make_null");
        self.stm ^= 1;
        self.restore(&u);
    }
    #[inline(always)]
    fn restore(&mut self, u: &Undo) {
        self.castling = u.castling;
        self.ep = u.ep;
        self.half = u.half;
        self.key = u.key;
        self.pawn_key = u.pawn_key;
        self.psq = u.psq;
        self.phase = u.phase;
        self.checkers = u.checkers;
    }

    /// How many earlier positions equal this one (same hash, reachable since the last
    /// irreversible move).
    pub fn repetitions(&self) -> usize {
        let n = self.hist.len();
        let lim = (self.half as usize).min(n);
        let mut c = 0;
        let mut i = 4;
        while i <= lim {
            c += (self.hist[n - i].key == self.key) as usize;
            i += 2;
        }
        c
    }
    /// Draw test for use inside search: one repetition inside the tree is already treated as a
    /// draw, a position from the game needs to have occurred twice before.
    pub fn is_search_draw(&self, ply: usize) -> bool {
        if self.half >= 100 {
            return !self.in_check() || self.has_legal_move();
        }
        if self.insufficient_material() {
            return true;
        }
        let n = self.hist.len();
        let lim = (self.half as usize).min(n);
        let (mut seen, mut i) = (0, 4);
        while i <= lim {
            if self.hist[n - i].key == self.key {
                if i <= ply {
                    return true;
                }
                seen += 1;
                if seen == 2 {
                    return true;
                }
            }
            i += 2;
        }
        false
    }
    /// Positions in which no sequence of legal moves can give mate: bare kings, one minor piece,
    /// or only bishops that all travel on the same colour.
    pub fn insufficient_material(&self) -> bool {
        if self.types[PAWN] | self.types[ROOK] | self.types[QUEEN] != 0 {
            return false;
        }
        let (n, b) = (self.types[KNIGHT], self.types[BISHOP]);
        if (n | b).count_ones() <= 1 {
            return true;
        }
        n == 0 && (b & DARK == 0 || b & !DARK == 0)
    }

    /// Static exchange evaluation: does `m` win at least `threshold` centipawns on its target
    /// square after best play by both sides on that square?
    pub fn see_ge(&self, m: Move, threshold: i32) -> bool {
        if m.is_castle() {
            return threshold <= 0;
        }
        let v = &SEE_VALUE;
        let (from, to) = (m.from(), m.to());
        let mut next = if m.is_promo() { m.promo() } else { piece_type(self.board[from]) };
        let mut bal = -threshold;
        if m.is_capture() {
            bal += v[self.captured_type(m)];
        }
        if m.is_promo() {
            bal += v[m.promo()] - v[PAWN];
        }
        if bal < 0 {
            return false;
        }
        bal -= v[next];
        if bal >= 0 {
            return true;
        }
        let mut occ = (self.occ() ^ 1 << from) | 1 << to;
        if m.flag() == EP {
            occ ^= 1 << (to ^ 8);
        }
        let diag = self.types[BISHOP] | self.types[QUEEN];
        let orth = self.types[ROOK] | self.types[QUEEN];
        let mut att = self.attackers(to, occ) & occ;
        let mut side = self.stm ^ 1;
        loop {
            let mine = att & self.colors[side];
            if mine == 0 {
                break;
            }
            next = PAWN;
            while mine & self.types[next] == 0 {
                next += 1;
            }
            let s = (mine & self.types[next]).trailing_zeros();
            occ ^= 1 << s;
            if next == PAWN || next == BISHOP || next == QUEEN {
                att |= bishop_attacks(to, occ) & diag;
            }
            if next == ROOK || next == QUEEN {
                att |= rook_attacks(to, occ) & orth;
            }
            att &= occ;
            side ^= 1;
            bal = -bal - 1 - v[next];
            if bal >= 0 {
                // A king may not capture into a square that is still defended.
                if next == KING && att & self.colors[side] != 0 {
                    side ^= 1;
                }
                break;
            }
        }
        self.stm != side
    }

    /// Recomputes every incremental field from scratch; used by tests to verify `make`/`unmake`.
    pub fn verify(&self) -> Result<(), String> {
        let q = Position::from_fen(&self.fen(), &self.params)?;
        let chk = |n: &str, ok: bool| if ok { Ok(()) } else { Err(format!("{n} differs at {}", self.fen())) };
        chk("key", q.key == self.key)?;
        chk("pawn key", q.pawn_key == self.pawn_key)?;
        chk("psq", q.psq == self.psq)?;
        chk("phase", q.phase == self.phase)?;
        chk("checkers", q.checkers == self.checkers)?;
        chk("board", q.board == self.board && q.types == self.types && q.colors == self.colors)
    }
}

pub static SEE_VALUE: [i32; 6] = [100, 320, 335, 510, 980, 0];
