//! `angel`: a UCI engine when run without arguments, otherwise developer and training tools.
use angel::eval::params::Params;
use angel::learning::selfplay::{self, Tally};
use angel::learning::tuner::{Dataset, TuneConfig};
use angel::movegen::perft;
use angel::position::{Position, START_FEN};
use angel::search::Searcher;
use angel::types::Rng;
use angel::uci::Uci;
use std::io::{BufRead, Write};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

const HELP: &str = "angel                      UCI mode
angel bench [depth]        fixed-depth speed test
angel perft <depth> [fen]  move generation count
angel magics               regenerate magic constants
angel selfplay out=FILE [games=1000] [nodes=5000] [threads=4] [seed=1] [weights=W]
angel tune data=FILE[,FILE] out=W [from=W] [epochs=40] [share=60] [skip=0]
angel match a=W b=W [games=400] [nodes=8000] [threads=4] [seed=1]
Weights W: a file, or 'shipped' / 'handwritten'.";

fn weights(name: &str) -> Arc<Params> {
    Arc::new(match name {
        "shipped" => Params::shipped(),
        "handwritten" => Params::handwritten(),
        f => {
            let t = std::fs::read_to_string(f).unwrap_or_else(|e| die(&format!("{f}: {e}")));
            Params::from_text(&t).unwrap_or_else(|e| die(&e))
        }
    })
}
fn die(m: &str) -> ! {
    eprintln!("{m}");
    std::process::exit(2)
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let get = |k: &str| args.iter().find_map(|a| a.strip_prefix(k)?.strip_prefix('=')).map(str::to_string);
    let num = |k: &str, d: u64| get(k).map_or(d, |v| v.parse().unwrap_or_else(|_| die(&format!("bad number for {k}"))));
    let print: angel::uci::Output = Arc::new(|s: &str| {
        let mut o = std::io::stdout().lock();
        let _ = writeln!(o, "{s}");
        let _ = o.flush();
    });
    match args.first().map(String::as_str) {
        None => {
            let mut u = Uci::new(print);
            for l in std::io::stdin().lock().lines() {
                let Ok(l) = l else { break };
                if !u.command(&l) {
                    return;
                }
            }
            u.command("quit");
        }
        Some("bench") => {
            Uci::new(print).command(&format!("bench {}", args.get(1).map_or("13", |s| s)));
        }
        Some("perft") => {
            let d: usize = args.get(1).and_then(|s| s.parse().ok()).unwrap_or(5);
            let fen = if args.len() > 2 { args[2..].join(" ") } else { START_FEN.into() };
            let mut p = Position::from_fen(&fen, &weights("shipped")).unwrap_or_else(|e| die(&e));
            for i in 1..=d {
                let t = angel::clock::now_ms();
                let n = perft(&mut p, i);
                println!("perft {i}: {n} ({:.0} ms)", angel::clock::now_ms() - t);
            }
        }
        Some("magics") => {
            for (name, rook) in [("ROOK_MAGICS", true), ("BISHOP_MAGICS", false)] {
                println!("pub const {name}: [u64; 64] = [");
                for c in angel::bitboard::find_magics(rook).chunks(4) {
                    println!("    {},", c.iter().map(|m| format!("0x{m:016x}")).collect::<Vec<_>>().join(", "));
                }
                println!("];");
            }
        }
        Some("selfplay") => {
            let out = get("out").unwrap_or_else(|| die(HELP));
            let (games, nodes, seed) = (num("games", 1000), num("nodes", 5000), num("seed", 1));
            let params = weights(&get("weights").unwrap_or("shipped".into()));
            let file = Mutex::new(std::io::BufWriter::new(std::fs::File::create(&out).unwrap_or_else(|e| die(&e.to_string()))));
            let (next, positions) = (AtomicU64::new(0), AtomicU64::new(0));
            std::thread::scope(|s| {
                for _ in 0..num("threads", 4) {
                    s.spawn(|| {
                        let (mut a, mut b) = (Searcher::new(4), Searcher::new(4));
                        loop {
                            let i = next.fetch_add(1, Ordering::Relaxed);
                            if i >= games {
                                break;
                            }
                            let mut rng = Rng::new(seed.wrapping_mul(1_000_003).wrapping_add(i));
                            let start = selfplay::opening(&mut rng, &mut a, &params);
                            let g = selfplay::play(&start, [&mut a, &mut b], [&params, &params], nodes);
                            let mut f = file.lock().unwrap();
                            for x in &g.samples {
                                let _ = writeln!(f, "{}|{}|{}", x.fen, x.score, g.result);
                            }
                            let n = positions.fetch_add(g.samples.len() as u64, Ordering::Relaxed) + g.samples.len() as u64;
                            if (i + 1) % 1000 == 0 {
                                eprintln!("{} games, {n} positions", i + 1);
                            }
                        }
                    });
                }
            });
            println!("{games} games, {} positions -> {out}", positions.load(Ordering::Relaxed));
        }
        Some("tune") => {
            let (data, out) = (get("data").unwrap_or_else(|| die(HELP)), get("out").unwrap_or_else(|| die(HELP)));
            let base = weights(&get("from").unwrap_or("shipped".into()));
            let mut d = Dataset::default();
            for f in data.split(',') {
                let r = std::io::BufReader::new(std::fs::File::open(f).unwrap_or_else(|e| die(&format!("{f}: {e}"))));
                for l in r.lines().map_while(Result::ok) {
                    let mut p = l.split('|');
                    if let (Some(fen), Some(s), Some(r)) = (p.next(), p.next(), p.next()) {
                        if let (Ok(s), Ok(r)) = (s.parse(), r.parse()) {
                            d.push(fen, s, r, &base);
                        }
                    }
                }
            }
            println!("{} positions", d.len());
            let cfg = TuneConfig { epochs: num("epochs", 40) as usize, result_share: num("share", 60) as f32 / 100.0, rate: num("rate", 100) as f32 / 100.0, decay: num("prior", 50) as f32 / 100.0, ..Default::default() };
            let r = d.tune(&base, cfg, num("seed", 1), &mut |e, t, h| println!("epoch {e}: train {t:.6} holdout {h:.6}"));
            println!("k={:.5} train {:.6} -> {:.6}, holdout {:.6} -> {:.6}", r.k, r.train.0, r.train.1, r.holdout.0, r.holdout.1);
            std::fs::write(&out, r.params.to_text()).unwrap_or_else(|e| die(&e.to_string()));
        }
        Some("match") => {
            let (a, b) = (weights(&get("a").unwrap_or("shipped".into())), weights(&get("b").unwrap_or("handwritten".into())));
            let (pairs, nodes, seed) = (num("games", 400) / 2, num("nodes", 8000), num("seed", 1));
            let next = AtomicU64::new(0);
            let total = Mutex::new(Tally::default());
            std::thread::scope(|s| {
                for _ in 0..num("threads", 4) {
                    s.spawn(|| {
                        let (mut sa, mut sb) = (Searcher::new(4), Searcher::new(4));
                        loop {
                            let i = next.fetch_add(1, Ordering::Relaxed);
                            if i >= pairs {
                                break;
                            }
                            let t = selfplay::match_pair(&a, &b, &mut sa, &mut sb, nodes, seed.wrapping_mul(7_919).wrapping_add(i));
                            let mut g = total.lock().unwrap();
                            g.win += t.win;
                            g.draw += t.draw;
                            g.loss += t.loss;
                        }
                    });
                }
            });
            let t = *total.lock().unwrap();
            let (e, m) = t.elo();
            println!("+{} ={} -{}  score {:.1}%  Elo {e:+.1} +/- {m:.1}", t.win, t.draw, t.loss, t.score() * 100.0);
        }
        _ => println!("{HELP}"),
    }
}
