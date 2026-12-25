# Angel Engine

A chess engine written from scratch, an opponent that adapts to you, and a coach that explains your
games. It runs entirely in the browser. Nothing you play leaves your device.

Angel does not contain, wrap or call Stockfish, Leela or any other engine. The Rust core has no
dependencies. The interface uses chess.js for board rules and notation only; every evaluation,
move choice and explanation comes from Angel.

## Run it

Needs Node 22 or newer. The compiled engine is included, so Rust is only needed to change it.

```bash
cd angel-engine
npm install
npm run build
npm run preview
```

`npm run dev` starts the development server.

**Hosting.** `dist/` is a static site and works from any folder. Send these two headers if you can;
they let a running search stop instantly. Without them the app still works, but restarts a worker
whenever it interrupts a search.

```
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

## Change the engine

```bash
rustup target add wasm32-unknown-unknown
npm run build:wasm
```

The native binary is a UCI engine for any chess program, and also holds the training tools:

```bash
cargo build --release --manifest-path engine-native/Cargo.toml
./engine-native/target/release/angel bench
```

## Tests

| Command | What it covers |
|---|---|
| `npm run test:engine` | Rust: perft against published counts, rules, search, evaluation, tuning, UCI |
| `npm test` | WASM engine, worker lifecycle, coach, profile, adaptation, exercises, PGN, IndexedDB |
| `npm run build && npm run test:e2e` | The production build in Chromium, desktop and phone (needs Playwright) |

## What is measured and what is estimated

- Move grades, accuracy, tactics found and results are **measured** from your reviewed games.
- Playing strength and style are **estimates** and marked as such. The strength scale is Angel's
  own: games between the levels showed that they are evenly spaced, but the starting point and the
  step of 200 are conventions. It is not a FIDE or online rating.
- Conclusions wait for a minimum sample. Until then the app says so.
- The opening reference has names and moves only, so the app shows no popularity or win rates
  except your own.

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [docs/TRAINING.md](docs/TRAINING.md) and
[docs/CALIBRATION.md](docs/CALIBRATION.md).

## Not included

- **No neural network.** The evaluation is a tuned linear model. The code leaves room for an NNUE.
- **No clocks.** Games are untimed; the UCI engine does support time controls.
- **No endgame tablebases** beyond king and pawn against king.
- Search uses one thread per engine.
- Browser tests run in Chromium only. Firefox and Safari are untested.

## Credits

Opening names come from the [Lichess opening tables](https://github.com/lichess-org/chess-openings)
(CC0). Fonts are Marcellus and Hanken Grotesk (SIL OFL). Pieces, board and icons were drawn for
this project.
