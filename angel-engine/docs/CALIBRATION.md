# How the levels were calibrated

## Levels

Neighbouring levels played each other with the same code the app uses: named openings, colours
swapped, personality balanced, no adaptation. The settings were adjusted until the gaps were even.
Results are from the stronger side's view, ranges are 95%.

| Levels | Games | Result | Elo difference |
|---|---|---|---|
| 1 and 2 | 100 | +86 =8 −6 | 382 ± 100 |
| 2 and 3 | 100 | +84 =9 −7 | 354 ± 94 |
| 3 and 4 | 100 | +80 =5 −15 | 269 ± 86 |
| 4 and 5 | 100 | +86 =0 −14 | 315 ± 98 |
| 5 and 6 | 100 | +87 =5 −8 | 372 ± 103 |
| 6 and 7 | 100 | +80 =7 −13 | 282 ± 86 |
| 7 and 8 | 80 | +70 =4 −6 | 382 ± 118 |
| 8 and 9 | 70 | +58 =10 −2 | 382 ± 105 |
| 9 and 10 | 29 | +22 =5 −2 | 294 ± 143 |
| 10 and 11 | 7 | +6 =1 −0 | 446 ± 339 |

The gaps are even within the margin of error. The last pairing has few games and only shows that
level 11 is stronger. Level 12 has no fixed budget, uses the full time per move and was not
measured; its rating is a guess.

Games between versions of one engine exaggerate differences. The app therefore shows a step of 200
per level, starting at 500, instead of the raw numbers. **Both are conventions.** Nobody has
compared this scale with FIDE or online ratings.

Repeat a pairing with:

```bash
npm run calibrate -- a=4 b=5 games=100 seconds=130 review=6
```

## Personalities do not change the strength

Each personality played the balanced one at the same level.

| Level | Personality | Result | Elo difference |
|---|---|---|---|
| 5 | Aggressive | +38 =6 −30 | +38 ± 76 |
| 5 | Defensive | +26 =6 −39 | −64 ± 79 |
| 8 | Aggressive | +17 =11 −14 | +25 ± 90 |
| 8 | Defensive | +14 =12 −19 | −39 ± 87 |
| 8 | Tactical | +11 =13 −19 | −65 ± 88 |
| 8 | Positional | +13 =13 −15 | −17 ± 88 |

No difference is larger than the margin of error, but samples this small could hide one of up to
about 100 Elo, a third of a level. From level 8 on, a personality gets extra search budget, because
it has to examine several lines where the balanced engine searches one.

## Playing strength from move quality

Some of these games were reviewed to see how much win probability each level gives away per move.
The strength estimate uses the curve fitted to these averages:

`rating = 400 + 2200 · e^(−loss / 2.5)`

| Level | Rating | Reviewed games | Loss per move | Curve gives |
|---|---|---|---|---|
| 1 | 500 | 6 | 4.10 | 827 |
| 2 | 700 | 12 | 4.46 | 769 |
| 3 | 900 | 11 | 4.11 | 825 |
| 4 | 1100 | 11 | 3.27 | 995 |
| 5 | 1300 | 12 | 2.32 | 1271 |
| 6 | 1500 | 12 | 1.66 | 1533 |
| 7 | 1700 | 10 | 1.58 | 1570 |
| 8 | 1900 | 8 | 0.68 | 2077 |
| 9 | 2100 | 8 | 0.49 | 2205 |
| 10 | 2300 | 8 | 0.57 | 2150 |
| 11 | 2500 | 4 | 0.30 | 2355 |

Limits worth knowing:

- Single games scatter widely, so the app waits for three games and always shows a range.
- Levels 1 to 3 give away about the same per move. Below roughly 1000 the estimate is coarse.
- The curve was fitted to engine play. People make different mistakes, so treat the estimate as a
  way to follow your own progress, not as a rating.
- Against Angel, 35% of the estimate for a game comes from its result and 65% from move quality.
