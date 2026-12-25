//! Primitive chess types shared by the whole engine.

pub type Color = usize;
pub const WHITE: Color = 0;
pub const BLACK: Color = 1;

pub type PieceType = usize;
pub const PAWN: PieceType = 0;
pub const KNIGHT: PieceType = 1;
pub const BISHOP: PieceType = 2;
pub const ROOK: PieceType = 3;
pub const QUEEN: PieceType = 4;
pub const KING: PieceType = 5;

/// Piece code: `color * 6 + piece_type`; `EMPTY` marks an empty square.
pub type Piece = u8;
pub const EMPTY: Piece = 12;

#[inline(always)]
pub fn make_piece(c: Color, pt: PieceType) -> Piece {
    (c * 6 + pt) as Piece
}
#[inline(always)]
pub fn piece_type(p: Piece) -> PieceType {
    if p >= 6 { p as usize - 6 } else { p as usize }
}
#[inline(always)]
pub fn piece_color(p: Piece) -> Color {
    (p >= 6) as usize
}

/// Squares are 0..64 with a1 = 0, h1 = 7, a8 = 56.
pub type Square = usize;
pub const NO_SQ: u8 = 64;

#[inline(always)]
pub fn file_of(s: Square) -> usize {
    s & 7
}
#[inline(always)]
pub fn rank_of(s: Square) -> usize {
    s >> 3
}
/// Square seen from the side of `c` (rank 1 is always its own back rank).
#[inline(always)]
pub fn relative(c: Color, s: Square) -> Square {
    s ^ (56 * c)
}
pub fn sq_name(s: Square) -> String {
    let mut o = String::with_capacity(2);
    o.push((b'a' + file_of(s) as u8) as char);
    o.push((b'1' + rank_of(s) as u8) as char);
    o
}
pub fn parse_sq(t: &str) -> Option<Square> {
    let b = t.as_bytes();
    if b.len() != 2 || !(b'a'..=b'h').contains(&b[0]) || !(b'1'..=b'8').contains(&b[1]) {
        return None;
    }
    Some((b[0] - b'a') as usize + 8 * (b[1] - b'1') as usize)
}

pub const WK: u8 = 1;
pub const WQ: u8 = 2;
pub const BK: u8 = 4;
pub const BQ: u8 = 8;

/// 16-bit move: from (0-5), to (6-11), flag (12-15).
#[derive(Clone, Copy, PartialEq, Eq, Default, Debug, Hash)]
pub struct Move(pub u16);

pub const QUIET: u16 = 0;
pub const DOUBLE: u16 = 1;
pub const CASTLE_K: u16 = 2;
pub const CASTLE_Q: u16 = 3;
pub const CAPTURE: u16 = 4;
pub const EP: u16 = 5;
pub const PROMO: u16 = 8; // +0..3 = N,B,R,Q ; +4 when capturing

impl Move {
    pub const NONE: Move = Move(0);
    #[inline(always)]
    pub fn new(from: Square, to: Square, flag: u16) -> Move {
        Move(from as u16 | (to as u16) << 6 | flag << 12)
    }
    #[inline(always)]
    pub fn from(self) -> Square {
        (self.0 & 63) as usize
    }
    #[inline(always)]
    pub fn to(self) -> Square {
        (self.0 >> 6 & 63) as usize
    }
    #[inline(always)]
    pub fn flag(self) -> u16 {
        self.0 >> 12
    }
    #[inline(always)]
    pub fn is_capture(self) -> bool {
        self.flag() & 4 != 0
    }
    #[inline(always)]
    pub fn is_promo(self) -> bool {
        self.flag() & 8 != 0
    }
    #[inline(always)]
    pub fn promo(self) -> PieceType {
        (self.flag() & 3) as usize + KNIGHT
    }
    #[inline(always)]
    pub fn is_castle(self) -> bool {
        matches!(self.flag(), CASTLE_K | CASTLE_Q)
    }
    #[inline(always)]
    pub fn is_quiet(self) -> bool {
        self.flag() & 12 == 0
    }
    pub fn uci(self) -> String {
        if self == Move::NONE {
            return "0000".into();
        }
        let mut s = sq_name(self.from());
        s.push_str(&sq_name(self.to()));
        if self.is_promo() {
            s.push(b"nbrq"[self.promo() - KNIGHT] as char);
        }
        s
    }
}

pub struct MoveList {
    pub m: [Move; 256],
    pub len: usize,
}
impl MoveList {
    #[inline(always)]
    pub fn new() -> Self {
        MoveList { m: [Move::NONE; 256], len: 0 }
    }
    #[inline(always)]
    pub fn push(&mut self, mv: Move) {
        self.m[self.len] = mv;
        self.len += 1;
    }
    #[inline(always)]
    pub fn as_slice(&self) -> &[Move] {
        &self.m[..self.len]
    }
}
impl Default for MoveList {
    fn default() -> Self {
        Self::new()
    }
}

pub const MAX_PLY: usize = 128;
pub const INF: i32 = 32000;
pub const MATE: i32 = 31000;
pub const MATE_BOUND: i32 = MATE - 2 * MAX_PLY as i32;

/// Small deterministic generator (xorshift64*), used for hashing keys and self-play variety.
#[derive(Clone)]
pub struct Rng(pub u64);
impl Rng {
    pub fn new(seed: u64) -> Rng {
        Rng(seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) ^ 0xA5A5_1234_DEAD_BEEF)
    }
    pub const fn step(mut x: u64) -> (u64, u64) {
        x ^= x >> 12;
        x ^= x << 25;
        x ^= x >> 27;
        (x, x.wrapping_mul(0x2545_F491_4F6C_DD1D))
    }
    pub fn next(&mut self) -> u64 {
        let (s, o) = Rng::step(self.0);
        self.0 = s;
        o
    }
    pub fn below(&mut self, n: usize) -> usize {
        (self.next() >> 33) as usize % n
    }
}
