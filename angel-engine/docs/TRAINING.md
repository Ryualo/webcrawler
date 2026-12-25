# How the evaluation was trained

Angel's evaluation is linear in about 600 named weights, each with a middlegame and an endgame
value. It started from values written by hand and was then tuned on games Angel played against
itself. No games, evaluations or weights from other engines or players were used. It is not a neural
network.

## Method

1. **Self-play.** Random but balanced openings (checked by a short search), then a fixed number of
   searched positions per move. Quiet positions are stored as `FEN|search score|result`.
2. **Tuning.** Every position is reduced to how often each weight was used. Adam minimises the squared
   error between the predicted win probability and a target: 60% game result, 40% search score.
   The last tenth of the games is held back; the weights with the lowest error there are kept, and
   if nothing beats the starting weights, those are returned.
3. **Match.** New weights play the old ones, each opening twice with colours swapped. Only this match
   decides, because a lower error does not have to mean stronger play.

## Results

| Round | Training data | Error on held-back data | Match against the previous weights |
|---|---|---|---|
| 1 | 14,000 games, 1.08 million positions, 2,500 searched per move | 0.04604 → 0.04383 | +681 =246 −273, **+123 ± 18 Elo** |
| 2 | Round 1 plus 6,300 games by the new weights at 3,500 per move, 1.6 million positions | 0.04251 → 0.04209 | +666 =385 −549, **+25 ± 15 Elo** |

Matches used 5,000 searched positions per move; ranges are 95%. The error columns use different
data and scaling, so compare them within a row only.

Round 2 produced two candidates. One, trained on the new games alone, scored +5 ± 27 in 500 games
and was dropped. The other scored +17 ± 27, which proves nothing, so it played a fresh match of
1,600 games; that is the result in the table. Round 2's weights are the shipped ones.

Elo differences come from self-play at a small fixed budget. They compare versions of Angel and
exaggerate the gain against other opponents.

One correction was made along the way. In round 1 single positions were held back, not whole
games, so its held-back error was measured on positions similar to the training set. The match
result does not depend on that. Later runs hold back whole games. That showed small samples
overfit, so the pull toward the starting weights now grows as the sample shrinks.

## Repeat it

```bash
cd angel-engine/engine-native
cargo build --release
./target/release/angel selfplay out=new.data games=10000 nodes=3500 threads=4 weights=shipped
./target/release/angel tune data=new.data out=new.weights from=shipped epochs=40
./target/release/angel match a=new.weights b=shipped games=1200 nodes=5000 threads=4
```

To ship new weights, copy them to `src/eval/shipped.weights` and run `npm run build:wasm`.

The same three steps run in the browser under Development → Angel. Runs there are short and usually
too small to beat the shipped weights; the app then says so.
