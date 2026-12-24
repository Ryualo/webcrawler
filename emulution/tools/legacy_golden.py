"""Runs the original numpy brains from the original vault on fixed inputs, for tests/brain.test.ts."""
import json, pathlib, numpy as np
root = pathlib.Path(__file__).resolve().parent.parent
hist = json.load(open(root / "legacy/evolution_vault/generation_history.json"))
rng = np.random.default_rng(4); cases = []
for gen in hist.values():
    for kind in ("pred", "prey"):
        for c in gen[kind]:
            for _ in range(3):
                x = np.round(np.concatenate([rng.random(11), rng.random(1) * 2 - 1]), 4)
                h = np.tanh(np.tanh(x @ np.array(c["w1"])) @ np.array(c["w2"]))
                cases.append({"x": x.tolist(), "y": np.tanh(h @ np.array(c["w3"])).round(6).tolist()})
json.dump(cases, open(root / "tests/fixtures/legacy_golden.json", "w"))
print(len(cases))
