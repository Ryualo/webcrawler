//! Bitboard attack tables. Sliding attacks use magic multiplication; the magic constants in
//! `magics.rs` were found by this crate's own search (`angel magics`).
use crate::magics::{BISHOP_MAGICS, ROOK_MAGICS};
use crate::types::*;
use std::sync::Once;

pub const FILE_A: u64 = 0x0101_0101_0101_0101;
pub const FILE_H: u64 = FILE_A << 7;
pub const RANK_1: u64 = 0xFF;
pub const DARK: u64 = 0xAA55_AA55_AA55_AA55;

const ROOK_SIZE: usize = 102_400;
const BISHOP_SIZE: usize = 5_248;

#[derive(Clone, Copy)]
struct Magic {
    mask: u64,
    magic: u64,
    shift: u32,
    offset: u32,
}
const NO_MAGIC: Magic = Magic { mask: 0, magic: 0, shift: 0, offset: 0 };

pub struct Tables {
    pawn: [[u64; 64]; 2],
    knight: [u64; 64],
    king: [u64; 64],
    rook_m: [Magic; 64],
    bishop_m: [Magic; 64],
    rook: [u64; ROOK_SIZE],
    bishop: [u64; BISHOP_SIZE],
    between: [[u64; 64]; 64],
    line: [[u64; 64]; 64],
    pub passed: [[u64; 64]; 2],
    pub adjacent: [u64; 8],
    pub ring: [u64; 64],
}

static mut T: Tables = Tables {
    pawn: [[0; 64]; 2],
    knight: [0; 64],
    king: [0; 64],
    rook_m: [NO_MAGIC; 64],
    bishop_m: [NO_MAGIC; 64],
    rook: [0; ROOK_SIZE],
    bishop: [0; BISHOP_SIZE],
    between: [[0; 64]; 64],
    line: [[0; 64]; 64],
    passed: [[0; 64]; 2],
    adjacent: [0; 8],
    ring: [0; 64],
};
static INIT: Once = Once::new();

/// Read access to the tables. Sound because every `Position` constructor runs `init` first and
/// the tables are never written again.
#[inline(always)]
pub fn t() -> &'static Tables {
    unsafe { &*std::ptr::addr_of!(T) }
}

fn step(s: Square, df: i32, dr: i32) -> Option<Square> {
    let f = file_of(s) as i32 + df;
    let r = rank_of(s) as i32 + dr;
    ((0..8).contains(&f) && (0..8).contains(&r)).then(|| (r * 8 + f) as usize)
}

const ROOK_D: [(i32, i32); 4] = [(1, 0), (-1, 0), (0, 1), (0, -1)];
const BISHOP_D: [(i32, i32); 4] = [(1, 1), (-1, 1), (1, -1), (-1, -1)];

fn slow_slide(s: Square, occ: u64, dirs: &[(i32, i32)]) -> u64 {
    let mut a = 0;
    for &(df, dr) in dirs {
        let mut c = s;
        while let Some(n) = step(c, df, dr) {
            a |= 1 << n;
            if occ >> n & 1 != 0 {
                break;
            }
            c = n;
        }
    }
    a
}

fn mask_of(s: Square, dirs: &[(i32, i32)]) -> u64 {
    let mut a = 0;
    for &(df, dr) in dirs {
        let mut c = s;
        while let Some(n) = step(c, df, dr) {
            if step(n, df, dr).is_none() {
                break;
            }
            a |= 1 << n;
            c = n;
        }
    }
    a
}

/// Searches for collision-free magics; only used by the `angel magics` developer command.
pub fn find_magics(rook: bool) -> Vec<u64> {
    let dirs = if rook { &ROOK_D } else { &BISHOP_D };
    let mut rng = Rng::new(if rook { 7 } else { 11 });
    let mut out = vec![];
    for s in 0..64 {
        let mask = mask_of(s, dirs);
        let bits = mask.count_ones();
        let mut occs = vec![];
        let mut sub = 0u64;
        loop {
            occs.push((sub, slow_slide(s, sub, dirs)));
            sub = sub.wrapping_sub(mask) & mask;
            if sub == 0 {
                break;
            }
        }
        'seek: loop {
            let m = rng.next() & rng.next() & rng.next();
            if (mask.wrapping_mul(m) >> 56).count_ones() < 6 {
                continue;
            }
            let mut table = vec![u64::MAX; 1 << bits];
            for &(o, a) in &occs {
                let i = (o.wrapping_mul(m) >> (64 - bits)) as usize;
                if table[i] == u64::MAX {
                    table[i] = a;
                } else if table[i] != a {
                    continue 'seek;
                }
            }
            out.push(m);
            break;
        }
    }
    out
}

pub fn init() {
    INIT.call_once(|| unsafe {
        let t = &mut *std::ptr::addr_of_mut!(T);
        build(t);
    });
}

fn build(t: &mut Tables) {
    let (mut ro, mut bo) = (0u32, 0u32);
    for s in 0..64 {
        for (df, dr) in [(1, 2), (2, 1), (2, -1), (1, -2), (-1, -2), (-2, -1), (-2, 1), (-1, 2)] {
            if let Some(n) = step(s, df, dr) {
                t.knight[s] |= 1 << n;
            }
        }
        for df in -1..=1 {
            for dr in -1..=1 {
                if (df, dr) != (0, 0) {
                    if let Some(n) = step(s, df, dr) {
                        t.king[s] |= 1 << n;
                    }
                }
            }
            if df != 0 {
                if let Some(n) = step(s, df, 1) {
                    t.pawn[WHITE][s] |= 1 << n;
                }
                if let Some(n) = step(s, df, -1) {
                    t.pawn[BLACK][s] |= 1 << n;
                }
            }
        }
        for (rook, dirs) in [(true, &ROOK_D), (false, &BISHOP_D)] {
            let mask = mask_of(s, dirs);
            let bits = mask.count_ones();
            let off = if rook { ro } else { bo };
            let m = Magic {
                mask,
                magic: if rook { ROOK_MAGICS[s] } else { BISHOP_MAGICS[s] },
                shift: 64 - bits,
                offset: off,
            };
            let mut sub = 0u64;
            loop {
                let i = off as usize + (sub.wrapping_mul(m.magic) >> m.shift) as usize;
                let a = slow_slide(s, sub, dirs);
                if rook {
                    t.rook[i] = a;
                } else {
                    t.bishop[i] = a;
                }
                sub = sub.wrapping_sub(mask) & mask;
                if sub == 0 {
                    break;
                }
            }
            if rook {
                t.rook_m[s] = m;
                ro += 1 << bits;
            } else {
                t.bishop_m[s] = m;
                bo += 1 << bits;
            }
        }
        // The king zone: the king's neighbourhood plus one further rank toward the enemy is
        // handled in evaluation; here just the neighbourhood including the king itself.
        t.ring[s] = t.king[s] | 1 << s;
    }
    for f in 0..8 {
        if f > 0 {
            t.adjacent[f] |= FILE_A << (f - 1);
        }
        if f < 7 {
            t.adjacent[f] |= FILE_A << (f + 1);
        }
    }
    for s in 0..64 {
        let (f, r) = (file_of(s), rank_of(s));
        let files = FILE_A << f | t.adjacent[f];
        t.passed[WHITE][s] = if r == 7 { 0 } else { files & (!0u64 << (8 * (r + 1))) };
        t.passed[BLACK][s] = files & ((1u64 << (8 * r)) - 1);
        for dirs in [&ROOK_D, &BISHOP_D] {
            for &(df, dr) in dirs.iter() {
                let ray = |mut c: Square, df: i32, dr: i32| {
                    let mut a = 0u64;
                    while let Some(n) = step(c, df, dr) {
                        a |= 1 << n;
                        c = n;
                    }
                    a
                };
                let full = ray(s, df, dr) | ray(s, -df, -dr) | 1 << s;
                let mut seen = 0u64;
                let mut c = s;
                while let Some(n) = step(c, df, dr) {
                    t.line[s][n] = full;
                    t.between[s][n] = seen;
                    seen |= 1 << n;
                    c = n;
                }
            }
        }
    }
}

#[inline(always)]
pub fn knight_attacks(s: Square) -> u64 {
    t().knight[s & 63]
}
#[inline(always)]
pub fn king_attacks(s: Square) -> u64 {
    t().king[s & 63]
}
#[inline(always)]
pub fn pawn_attacks(c: Color, s: Square) -> u64 {
    t().pawn[c & 1][s & 63]
}
#[inline(always)]
pub fn rook_attacks(s: Square, occ: u64) -> u64 {
    let t = t();
    let m = &t.rook_m[s & 63];
    let i = m.offset as usize + ((occ & m.mask).wrapping_mul(m.magic) >> m.shift) as usize;
    debug_assert!(i < ROOK_SIZE);
    unsafe { *t.rook.get_unchecked(i) }
}
#[inline(always)]
pub fn bishop_attacks(s: Square, occ: u64) -> u64 {
    let t = t();
    let m = &t.bishop_m[s & 63];
    let i = m.offset as usize + ((occ & m.mask).wrapping_mul(m.magic) >> m.shift) as usize;
    debug_assert!(i < BISHOP_SIZE);
    unsafe { *t.bishop.get_unchecked(i) }
}
#[inline(always)]
pub fn piece_attacks(pt: PieceType, s: Square, occ: u64) -> u64 {
    match pt {
        KNIGHT => knight_attacks(s),
        BISHOP => bishop_attacks(s, occ),
        ROOK => rook_attacks(s, occ),
        QUEEN => rook_attacks(s, occ) | bishop_attacks(s, occ),
        KING => king_attacks(s),
        _ => 0,
    }
}
/// Squares strictly between two aligned squares (empty otherwise).
#[inline(always)]
pub fn between(a: Square, b: Square) -> u64 {
    t().between[a & 63][b & 63]
}
/// The full line through two aligned squares (empty otherwise).
#[inline(always)]
pub fn line(a: Square, b: Square) -> u64 {
    t().line[a & 63][b & 63]
}
#[inline(always)]
pub fn pop(b: &mut u64) -> Square {
    let s = b.trailing_zeros() as usize;
    *b &= *b - 1;
    s
}
pub struct Bits(pub u64);
impl Iterator for Bits {
    type Item = Square;
    #[inline(always)]
    fn next(&mut self) -> Option<Square> {
        if self.0 == 0 { None } else { Some(pop(&mut self.0)) }
    }
}
/// All squares attacked by the pawns `b` of colour `c`.
#[inline(always)]
pub fn pawns_attack(c: Color, b: u64) -> u64 {
    if c == WHITE {
        (b & !FILE_A) << 7 | (b & !FILE_H) << 9
    } else {
        (b & !FILE_A) >> 9 | (b & !FILE_H) >> 7
    }
}
#[inline(always)]
pub fn forward(c: Color, b: u64) -> u64 {
    if c == WHITE { b << 8 } else { b >> 8 }
}
#[inline(always)]
pub fn distance(a: Square, b: Square) -> usize {
    let df = file_of(a).abs_diff(file_of(b));
    let dr = rank_of(a).abs_diff(rank_of(b));
    df.max(dr)
}
