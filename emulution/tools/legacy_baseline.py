"""Headless measurements of the ORIGINAL simulator (legacy/), used as the baseline in docs/AUDIT.md.

persistent_evolution.py starts its game loop at import time, so this runs the source
up to its "MAIN" marker, against a dummy display and a throw-away copy of the vault.
Usage: python tools/legacy_baseline.py [section ...]   (sections are independent; run them in parallel)
"""
import collections, io, contextlib, json, os, pathlib, random, shutil, sys, tempfile, time

os.environ["SDL_VIDEODRIVER"] = "dummy"
os.environ["SDL_AUDIODRIVER"] = "dummy"
ROOT = pathlib.Path(__file__).resolve().parent.parent / "legacy"
sys.path.insert(0, str(ROOT))
sys.dont_write_bytecode = True
work = tempfile.mkdtemp()
shutil.copytree(ROOT / "evolution_vault", os.path.join(work, "evolution_vault"))
os.chdir(work)

src = (ROOT / "persistent_evolution.py").read_text(encoding="utf-8").split("# ================= MAIN =================")[0]
g = {"__name__": "legacy"}
exec(compile(src, "persistent_evolution.py", "exec"), g)
np, pygame = g["np"], g["pygame"]
clock_ms = [0.0]
pygame.time.get_ticks = lambda: int(clock_ms[0])   # simulated clock instead of wall clock


def fresh(seed):
    random.seed(seed); np.random.seed(seed)
    with contextlib.redirect_stdout(io.StringIO()):
        w = g["World"]()
    g["world"] = w
    return w


def run(w, seconds, dt, probe=None):
    n = 0
    while n * dt < seconds:
        clock_ms[0] += dt * 1000
        with contextlib.redirect_stdout(io.StringIO()):
            w.update(dt)
        if probe: probe(w)
        n += 1
    return n


out = {}
wanted = sys.argv[1:]

if not wanted or "perf" in wanted:
    # update cost
    w = fresh(1); t = time.perf_counter(); pops = []
    n = run(w, 6, 1 / 60, lambda w: pops.append(len(w.creatures)))
    out["update_ms_per_tick"] = round((time.perf_counter() - t) / n * 1000, 2)
    out["mean_population"] = round(sum(pops) / len(pops), 1)
    out["organism_updates_per_s"] = round(sum(pops) / (n * out["update_ms_per_tick"] / 1000))
    # draw cost
    surf = pygame.Surface((1920, 1080)); t = time.perf_counter()
    for _ in range(60):
        for i, c in enumerate(w.creatures): c.draw(surf, i == 0)
    out["draw_ms_per_frame"] = round((time.perf_counter() - t) / 60 * 1000, 2)

if not wanted or "brain" in wanted:
    # do predator brains matter? identical seeds, predator output weights zeroed in one run
    def track(zero):
        w = fresh(7)
        for c in w.creatures:
            if c.predator:
                c.exploration_noise = 0.3
                if zero: c.brain.w3[:] = 0
        preds = [c for c in w.creatures if c.predator]
        run(w, 5, 1 / 60)
        return np.array([c.pos for c in preds])
    out["max_predator_displacement_when_brain_is_deleted"] = float(np.abs(track(False) - track(True)).max())

if not wanted or "dna" in wanted:
    # DNA
    w = fresh(3); founders = {c.dna for c in w.creatures}; births = [0]; new = [0]; seen = {id(c) for c in w.creatures}
    keep = list(w.creatures)
    def dna(w):
        for c in w.creatures:
            if id(c) not in seen:
                seen.add(id(c)); keep.append(c); births[0] += 1; new[0] += c.dna not in founders
    gen0 = w.gen
    def until_gen(w): dna(w)
    for _ in range(60 * 12):
        clock_ms[0] += 1000 / 60
        with contextlib.redirect_stdout(io.StringIO()): w.update(1 / 60)
        if w.gen != gen0: break
        dna(w)
    out["births_observed"], out["births_with_mutated_dna"] = births[0], new[0]

if not wanted or "personality" in wanted:
    # personalities reachable from fresh brains
    C = g["Creature"]
    for pred in (True, False):
        cnt = collections.Counter(C(pred).personality for _ in range(2000))
        out["personalities_" + ("pred" if pred else "prey")] = {k: round(v / 2000, 3) for k, v in cnt.most_common()}
    # vault contents
    v = json.load(open(ROOT / "evolution_vault/generation_history.json"))
    out["vault_saved"] = {k: {"pred": len(x["pred"]), "prey": len(x["prey"])} for k, x in v.items()}

if not wanted or "hungry" in wanted:
    # hungry predators stop moving
    w = fresh(5); fr = [0, 0]
    def frozen(w):
        for c in w.creatures:
            if c.predator and c.energy < 40 and c.age > 2:
                fr[0] += 1; fr[1] += float(np.linalg.norm(c.vel)) < 0.5
    run(w, 15, 1 / 60, frozen)
    out["hungry_predator_time_motionless"] = round(fr[1] / max(1, fr[0]), 3)

if not wanted or "fps" in wanted:
    # frame-rate dependence: distance covered by one free predator in 3 s
    def travel(fps):
        w = fresh(11); p = next(c for c in w.creatures if c.predator); w.creatures = [p]; w.plant_system.plants.clear()
        p.energy = 100; d = 0.0; prev = p.pos.copy()
        for _ in range(3 * fps):
            clock_ms[0] += 1000 / fps; p.update(1 / fps, w.creatures)
            s = np.abs(p.pos - prev); s = np.minimum(s, 700 - s); d += float(np.hypot(*s)); prev = p.pos.copy()
        return round(d, 1)
    out["predator_distance_3s_at_fps"] = {f: travel(f) for f in (15, 30, 60, 120)}

if not wanted or "generations" in wanted:
    # generation length, prey rescue, vault contents
    w = fresh(2); w.gen; t = 0; lens = []; last = 0
    while t < 60:
        clock_ms[0] += 1000 / 30; t += 1 / 30; g0 = w.gen
        with contextlib.redirect_stdout(io.StringIO()): w.update(1 / 30)
        if w.gen != g0: lens.append(round(t - last, 1)); last = t
    out["generation_lengths_s"] = lens

print(json.dumps(out, indent=1))
