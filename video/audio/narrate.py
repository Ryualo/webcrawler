"""Speaks script.json with Kokoro-82M (Apache-2.0) and writes voice.wav and timing.json.
usage: narrate.py <folder with say.py's model files> <output folder>"""
import sys, json, os, numpy as np, soundfile as sf
sys.path.insert(0, sys.argv[1])
from say import k
here = os.path.dirname(os.path.abspath(__file__)); out = sys.argv[2]
s = json.load(open(here + '/script.json')); sr = 24000
t = 1.6; parts = []; timing = []
for l in s['lines']:
    # The name is said SPY-dar; a dictionary would say "spidder".
    ph = k.tokenizer.phonemize(l['text'], 'en-us').replace('spˈɪdɑːɹ', 'spˈaɪdɑːɹ')
    a, _ = k.create(ph, voice=s['voice'], speed=s['speed'], is_phonemes=True)
    loud = np.where(np.abs(a) > 0.012)[0]; a = a[max(0, loud[0] - 480): loud[-1] + 1900].copy()
    a[:240] *= np.linspace(0, 1, 240); a[-1200:] *= np.linspace(1, 0, 1200)
    a *= 0.1 / np.sqrt(np.mean(a[np.abs(a) > 0.02] ** 2))
    timing.append({'id': l['id'], 'text': l['text'], 'at': round(t, 3), 'end': round(t + len(a) / sr, 3)}); parts.append((t, a)); t += len(a) / sr + l['gap']
v = np.zeros(int(t * sr) + sr)
for at, a in parts: v[int(at * sr): int(at * sr) + len(a)] += a
sf.write(out + '/voice.wav', v[: int(t * sr)], sr); json.dump({'length': round(t, 2), 'lines': timing}, open(here + '/timing.json', 'w'), indent=1)
print(t); [print(x['id'], x['at'], x['end']) for x in timing]
