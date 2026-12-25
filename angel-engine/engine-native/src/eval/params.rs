//! Every evaluation weight lives in one flat, named vector so it can be trained, saved, loaded
//! and compared. Each weight has a middlegame and an endgame value in centipawns.
use super::S;
use crate::types::*;

macro_rules! layout {
    ($($name:ident : $len:expr),* $(,)?) => {
        layout!(@go 0usize; $($name : $len,)*);
        /// (name, first index, length) for every block, in order.
        pub const BLOCKS: &[(&str, usize, usize)] = &[$((stringify!($name), $name, $len)),*];
    };
    (@go $off:expr; $name:ident : $len:expr, $($rest:tt)*) => {
        pub const $name: usize = $off;
        layout!(@go $off + $len; $($rest)*);
    };
    (@go $off:expr;) => { pub const COUNT: usize = $off; };
}

layout! {
    MATERIAL: 5,
    PST: 384,
    MOB_KNIGHT: 9,
    MOB_BISHOP: 14,
    MOB_ROOK: 15,
    MOB_QUEEN: 28,
    PASSED: 8,
    PASSED_FREE: 8,
    PASSED_SAFE: 8,
    PASSED_KING_OWN: 8,
    PASSED_KING_ENEMY: 8,
    CANDIDATE: 8,
    CONNECTED: 8,
    DOUBLED: 1,
    ISOLATED: 1,
    ISOLATED_OPEN: 1,
    BACKWARD: 1,
    SHIELD: 4,
    STORM: 8,
    KING_OPEN_FILE: 1,
    KING_SEMI_FILE: 1,
    KING_DANGER: 40,
    THREAT_PAWN: 5,
    THREAT_MINOR: 5,
    THREAT_ROOK: 5,
    HANGING: 1,
    PAWN_PUSH_THREAT: 1,
    BISHOP_PAIR: 1,
    BAD_BISHOP: 1,
    ROOK_OPEN: 1,
    ROOK_SEMI: 1,
    ROOK_SEVENTH: 1,
    ROOK_BEHIND_PASSER: 1,
    KNIGHT_OUTPOST: 1,
    BISHOP_OUTPOST: 1,
    OUTPOST_REACH: 1,
    MINOR_BEHIND_PAWN: 1,
    COORDINATION: 1,
    CENTER_PAWN: 1,
    CENTER_CONTROL: 1,
    SPACE: 1,
    TEMPO: 1,
}

/// The evaluation concepts shown to the user, each covering a range of weights.
pub const GROUPS: [&str; 9] =
    ["material", "placement", "mobility", "passed", "pawns", "king", "threats", "pieces", "space"];
pub fn group_of(i: usize) -> usize {
    match i {
        _ if i < PST => 0,
        _ if i < MOB_KNIGHT => 1,
        _ if i < PASSED => 2,
        _ if i < CONNECTED => 3,
        _ if i < SHIELD => 4,
        _ if i < THREAT_PAWN => 5,
        _ if i < BISHOP_PAIR => 6,
        _ if i < CENTER_PAWN => 7,
        _ => 8,
    }
}

pub struct Params {
    pub w: Vec<S>,
    /// Material + PST by piece code, signed from White's point of view.
    pub psq: Box<[[S; 64]; 13]>,
}

impl Params {
    pub fn from_weights(w: Vec<S>) -> Params {
        assert_eq!(w.len(), COUNT);
        let mut psq = Box::new([[S(0); 64]; 13]);
        for pt in 0..6 {
            for s in 0..64 {
                let mat = if pt < 5 { w[MATERIAL + pt] } else { S(0) };
                let v = mat + w[PST + pt * 64 + s];
                psq[pt][s] = v;
                psq[pt + 6][s ^ 56] = -v;
            }
        }
        Params { w, psq }
    }

    /// The weights shipped with the engine (see docs/TRAINING.md for how they were produced).
    pub fn shipped() -> Params {
        let mut p = Params::handwritten().w;
        apply_text(&mut p, include_str!("shipped.weights")).expect("shipped weights are valid");
        Params::from_weights(p)
    }

    /// Hand-written starting point: simple formulas, before any training.
    pub fn handwritten() -> Params {
        let mut w = vec![S(0); COUNT];
        let mut set = |i: usize, mg: i32, eg: i32| w[i] = S::new(mg, eg);
        for (i, (m, e)) in [(82, 110), (325, 300), (340, 315), (480, 540), (980, 980)].iter().enumerate() {
            set(MATERIAL + i, *m, *e);
        }
        for s in 0..64usize {
            let (f, r) = (file_of(s) as i32, rank_of(s) as i32);
            let cf = 3 - (2 * f - 7).abs() / 2; // 0 on the edge files .. 3 on d/e
            let cr = 3 - (2 * r - 7).abs() / 2;
            let c = cf + cr;
            if (1..7).contains(&r) {
                let adv = r - 1;
                let mid = if cf == 3 { [0, 4, 18, 22, 26, 30][adv as usize] } else { cf * adv };
                set(PST + s, mid - if cf == 3 && r == 1 { 14 } else { 0 }, adv * adv * 2 - 4);
            }
            set(PST + 64 + s, c * 8 - 26 - if r == 0 { 8 } else { 0 }, c * 6 - 20);
            set(PST + 128 + s, c * 4 - 10 - if r == 0 { 8 } else { 0 }, c * 3 - 9);
            set(PST + 192 + s, cf * 3 - 4 + if r == 6 { 8 } else { 0 }, if r >= 4 { 4 } else { 0 });
            set(PST + 256 + s, c * 2 - 6 - if r > 3 { 2 } else { 0 }, c * 5 - 14);
            let home = if r == 0 { [16, 26, 6, -8, -4, -4, 28, 18][f as usize] } else { -14 * r.min(4) - 4 * cf };
            set(PST + 320 + s, home, c * 9 - 28);
        }
        for (b, n, per) in [(MOB_KNIGHT, 9, 5), (MOB_BISHOP, 14, 5), (MOB_ROOK, 15, 3), (MOB_QUEEN, 28, 2)] {
            for i in 0..n {
                let x = i as i32 - n as i32 * 2 / 5;
                set(b + i, x * per - if i == 0 { 8 } else { 0 }, x * (per + 1) - if i == 0 { 10 } else { 0 });
            }
        }
        for r in 1..7usize {
            let q = (r - 1) as i32;
            set(PASSED + r, q * q * 3, 8 + q * q * 5);
            set(PASSED_FREE + r, q, q * q);
            set(PASSED_SAFE + r, 2 * q, q * q);
            set(CANDIDATE + r, 2 * q, 4 * q);
            set(CONNECTED + r, 5 + q * q * 2, 2 + q * q);
        }
        for d in 0..8usize {
            set(PASSED_KING_OWN + d, 0, 18 - 5 * d as i32);
            set(PASSED_KING_ENEMY + d, 0, 6 * d as i32 - 18);
            set(STORM + d, [0, 0, 0, -6, -14, -26, -6, 0][d], 0);
        }
        for d in 0..4usize {
            set(SHIELD + d, [-16, 14, 6, 0][d], 0);
        }
        for d in 0..40usize {
            let x = d as i32;
            set(KING_DANGER + d, -(x * x * 2 / 5).min(450), -(x * 2));
        }
        set(DOUBLED, -8, -20);
        set(ISOLATED, -9, -12);
        set(ISOLATED_OPEN, -8, -4);
        set(BACKWARD, -8, -9);
        set(KING_OPEN_FILE, -28, 0);
        set(KING_SEMI_FILE, -12, 0);
        for (i, v) in [0, 50, 50, 70, 60].iter().enumerate() {
            set(THREAT_PAWN + i, *v, *v / 2 + 10);
        }
        for (i, v) in [4, 18, 22, 40, 36].iter().enumerate() {
            set(THREAT_MINOR + i, *v, *v);
        }
        for (i, v) in [2, 14, 14, 6, 40].iter().enumerate() {
            set(THREAT_ROOK + i, *v, *v);
        }
        set(HANGING, 22, 14);
        set(PAWN_PUSH_THREAT, 14, 10);
        set(BISHOP_PAIR, 26, 48);
        set(BAD_BISHOP, -3, -5);
        set(ROOK_OPEN, 30, 10);
        set(ROOK_SEMI, 14, 6);
        set(ROOK_SEVENTH, 10, 22);
        set(ROOK_BEHIND_PASSER, 4, 18);
        set(KNIGHT_OUTPOST, 26, 18);
        set(BISHOP_OUTPOST, 16, 8);
        set(OUTPOST_REACH, 8, 4);
        set(MINOR_BEHIND_PAWN, 5, 2);
        set(COORDINATION, 3, 3);
        set(CENTER_PAWN, 8, 0);
        set(CENTER_CONTROL, 3, 1);
        set(SPACE, 2, 0);
        set(TEMPO, 18, 14);
        Params::from_weights(w)
    }

    pub fn to_text(&self) -> String {
        let mut o = String::from("# Angel Engine evaluation weights: name mg:eg ...\n");
        for &(name, off, len) in BLOCKS {
            for (row, chunk) in self.w[off..off + len].chunks(8).enumerate() {
                o.push_str(&format!("{name}[{}]", row * 8));
                for v in chunk {
                    o.push_str(&format!(" {}:{}", v.mg(), v.eg()));
                }
                o.push('\n');
            }
        }
        o
    }
    /// Parses `to_text` output. Rows that are absent keep the shipped values.
    pub fn from_text(t: &str) -> Result<Params, String> {
        let mut w = Params::shipped().w;
        if apply_text(&mut w, t)? == 0 {
            return Err("no weights found".into());
        }
        Ok(Params::from_weights(w))
    }
}

fn apply_text(w: &mut [S], t: &str) -> Result<usize, String> {
    let mut rows = 0;
    for l in t.lines().map(str::trim).filter(|l| !l.is_empty() && !l.starts_with('#')) {
        let mut it = l.split_whitespace();
        let head = it.next().unwrap();
        let bad = || format!("bad weight row: {head}");
        let (name, idx) = head.strip_suffix(']').and_then(|h| h.split_once('[')).ok_or_else(bad)?;
        let idx: usize = idx.parse().map_err(|_| bad())?;
        let &(_, off, len) = BLOCKS.iter().find(|b| b.0 == name).ok_or_else(bad)?;
        for (i, v) in it.enumerate() {
            let (m, e) = v.split_once(':').ok_or_else(bad)?;
            let (m, e): (i32, i32) = (m.parse().map_err(|_| bad())?, e.parse().map_err(|_| bad())?);
            if idx + i >= len || m.abs() > 4000 || e.abs() > 4000 {
                return Err(bad());
            }
            w[off + idx + i] = S::new(m, e);
        }
        rows += 1;
    }
    Ok(rows)
}
