//! Transposition table: 64-byte buckets of five entries with depth/age replacement.
use crate::types::*;

pub const BOUND_UPPER: u8 = 1;
pub const BOUND_LOWER: u8 = 2;
pub const BOUND_EXACT: u8 = 3;

#[derive(Clone, Copy, Default)]
#[repr(C)]
struct Entry {
    key: u32,
    mv: u16,
    score: i16,
    eval: i16,
    depth: u8,
    /// generation (6 bits) << 2 | bound (2 bits)
    gen_bound: u8,
}
#[derive(Clone, Copy, Default)]
#[repr(C, align(64))]
struct Bucket {
    e: [Entry; 5],
}

#[derive(Clone, Copy, Debug)]
pub struct Hit {
    pub mv: Move,
    pub score: i32,
    pub eval: i32,
    pub depth: i32,
    pub bound: u8,
}

pub struct Table {
    b: Vec<Bucket>,
    gen: u8,
}

/// Mate scores are stored relative to the node, not the root.
fn to_tt(s: i32, ply: usize) -> i32 {
    if s >= MATE_BOUND {
        s + ply as i32
    } else if s <= -MATE_BOUND {
        s - ply as i32
    } else {
        s
    }
}
fn from_tt(s: i32, ply: usize) -> i32 {
    if s >= MATE_BOUND {
        s - ply as i32
    } else if s <= -MATE_BOUND {
        s + ply as i32
    } else {
        s
    }
}

impl Table {
    pub fn new(mb: usize) -> Table {
        let n = (mb.max(1) << 20) / std::mem::size_of::<Bucket>();
        Table { b: vec![Bucket::default(); n], gen: 0 }
    }
    pub fn clear(&mut self) {
        self.b.fill(Bucket::default());
        self.gen = 0;
    }
    pub fn new_search(&mut self) {
        self.gen = (self.gen + 1) & 63;
    }
    #[inline(always)]
    fn index(&self, key: u64) -> usize {
        ((key as u32 as u64 * self.b.len() as u64) >> 32) as usize
    }
    #[inline(always)]
    pub fn probe(&self, key: u64, ply: usize) -> Option<Hit> {
        let k = (key >> 32) as u32;
        for e in &self.b[self.index(key)].e {
            if e.key == k && e.gen_bound & 3 != 0 {
                return Some(Hit {
                    mv: Move(e.mv),
                    score: from_tt(e.score as i32, ply),
                    eval: e.eval as i32,
                    depth: e.depth as i32,
                    bound: e.gen_bound & 3,
                });
            }
        }
        None
    }
    #[allow(clippy::too_many_arguments)]
    pub fn store(&mut self, key: u64, mv: Move, score: i32, eval: i32, depth: i32, bound: u8, ply: usize) {
        let k = (key >> 32) as u32;
        let gen = self.gen;
        let i = self.index(key);
        let bucket = &mut self.b[i].e;
        let mut slot = 0;
        let mut worst = i32::MAX;
        for (j, e) in bucket.iter().enumerate() {
            if e.key == k || e.gen_bound & 3 == 0 {
                slot = j;
                break;
            }
            let age = (gen.wrapping_sub(e.gen_bound >> 2) & 63) as i32;
            let q = e.depth as i32 - 8 * age;
            if q < worst {
                worst = q;
                slot = j;
            }
        }
        let e = &mut bucket[slot];
        let same = e.key == k && e.gen_bound & 3 != 0;
        // Keep a clearly deeper result for the same position unless the new one is exact.
        if same && bound != BOUND_EXACT && depth + 4 < e.depth as i32 && e.gen_bound >> 2 == gen {
            return;
        }
        *e = Entry {
            key: k,
            mv: if mv == Move::NONE && same { e.mv } else { mv.0 },
            score: to_tt(score, ply) as i16,
            eval: eval as i16,
            depth: depth.clamp(0, 255) as u8,
            gen_bound: gen << 2 | bound,
        };
    }
    /// Permille of sampled entries written by the current search.
    pub fn hashfull(&self) -> usize {
        let n = self.b.len().min(200);
        let used: usize = self.b[..n]
            .iter()
            .map(|b| b.e.iter().filter(|e| e.gen_bound & 3 != 0 && e.gen_bound >> 2 == self.gen).count())
            .sum();
        used * 1000 / (n * 5)
    }
}
