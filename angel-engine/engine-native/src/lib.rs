//! Angel Engine core. See `docs/ARCHITECTURE.md` for an overview.
#![allow(clippy::needless_range_loop)]
pub mod bitboard;
pub mod clock;
pub mod eval;
pub mod insight;
pub mod learning;
pub mod magics;
pub mod movegen;
pub mod position;
pub mod search;
pub mod tt;
pub mod types;
pub mod uci;
#[cfg(target_arch = "wasm32")]
pub mod wasm;
