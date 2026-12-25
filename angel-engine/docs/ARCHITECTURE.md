# Architecture

```
React UI (src/pages, src/components)
   │ zustand stores (src/app)                IndexedDB (src/persistence)
   ▼
coach · training · player · adaptive · analysis    pure TypeScript, no UI, tested on Node
   │ EngineClient (src/engine/client.ts): job queue, cancellation, crash recovery
   ▼
Web Worker ── angel.wasm                          Rust core (engine-native), no dependencies
```

## The engine (`engine-native/`)

| File | What it does |
|---|---|
| `position.rs`, `bitboard.rs`, `magics.rs` | Bitboards, magic attack tables, Zobrist hashing, make/unmake, FEN, SEE, draw rules |
| `movegen.rs` | Strictly legal move generation, SAN, perft |
| `eval/params.rs` | About 1,200 numbers (600 middlegame/endgame pairs) as one flat vector with names |
| `eval/mod.rs`, `eval/endgame.rs` | Tapered evaluation; scale factors, mop-up, a KPK bitbase |
| `search.rs`, `tt.rs`, `clock.rs` | Principal variation search, transposition table, time control |
| `insight.rs` | Facts the coach uses: hanging pieces, pins, structure, king pressure, move motifs |
| `learning/` | Self-play and the gradient tuner |
| `uci.rs` | UCI, plus the `angel …` commands the app uses |
| `wasm.rs` | The same command interface through a small C ABI |

**Search.** Iterative deepening with aspiration windows; null move, late move reductions and pruning,
futility, singular extensions, check extensions, quiescence with SEE; move ordering from the hash
move, SEE, killers, history and continuation history; correction history for the static evaluation;
MultiPV by excluding root moves already found.

**One protocol.** The browser app speaks the same text protocol as a chess GUI. Extra commands start
with `angel` (`insight`, `motifs`, `weights`, `train`) and answer in JSON. The native `angel` binary
is a normal UCI engine.

**Room for a neural network.** Search asks for a score through `eval::evaluate(position, …)` only.
Weights travel as an opaque named vector, and self-play data is stored as `FEN|score|result`, the
form an NNUE trainer needs. No network has been trained; the evaluation is a tuned linear model.

## Workers and cancellation

Play, analysis, review and the training laboratory each get their own worker, so background review
never blocks a game. On weak devices they share one worker (`src/app/resources.ts`).

A running WASM search cannot receive messages. With cross-origin isolation, a shared flag stops it
within a few thousand nodes. Without it, `EngineClient` terminates the worker, keeps the best line
received so far, and starts a new one with the same configuration. Both paths are tested.

## From games to adaptation

1. `coach/review.ts` searches every position once and grades each move by the win probability it
   gave away. `coach/explain.ts` turns engine facts into reasons. Each reason carries the engine
   line or term it rests on.
2. `player/profile.ts` is a pure function of stored games and training attempts. Every value has a
   sample size and a `reliable` flag; conclusions are drawn only above the thresholds in `MIN`.
3. `engine/adaptive/style.ts` maps the kinds of position where this user loses the most to traits
   the opponent should steer toward. The current game's own observations are folded in.
4. `engine/adaptive/choose.ts` picks a move: the engine proposes candidates, the level blurs their
   scores, and style decides among those within 0.30 pawns. Style can never buy a worse move than
   that, and it never touches the strength settings.

## Storage

IndexedDB, version 2 (`persistence/db.ts`). `MIGRATIONS[n]` upgrades version n to n + 1; released
steps are never edited. Games in progress are saved after every move. Import validates the whole
file first and replaces everything in one transaction.
