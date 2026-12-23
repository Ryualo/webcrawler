"""The film's original score and sound design, synthesised from nothing but maths,
mixed under the narration. usage: score.py <folder with voice.wav>  ->  mix.wav"""
import sys, json, os, numpy as np, soundfile as sf
from scipy.signal import butter, sosfilt, fftconvolve, resample_poly
here = os.path.dirname(os.path.abspath(__file__)); d = sys.argv[1]
T = json.load(open(here + '/timing.json')); L = {l['id']: l for l in T['lines']}; sr = 48000; N = int(T['length'] * sr); rng = np.random.default_rng(7)
at = lambda i: L[i]['at'] - 0.4
filt = lambda x, f, kind='low', o=2: sosfilt(butter(o, np.array(f) / (sr / 2), kind, output='sos'), x, axis=0)
def put(bus, t, x, g=1.0, pan=0.0):
    i = int(t * sr); j = min(len(bus), i + len(x))
    if i < 0 or j <= i: return
    x = x[: j - i]; x = np.stack([x * np.cos((pan + 1) * np.pi / 4), x * np.sin((pan + 1) * np.pi / 4)], 1) * 1.2 if x.ndim == 1 else x
    bus[i:j] += x * g
tt = lambda s: np.arange(int(s * sr)) / sr
hz = lambda m: 440 * 2 ** ((m - 69) / 12)
env = lambda n, a, r: np.minimum(1, np.arange(n) / (a * sr)) * np.minimum(1, (n - np.arange(n)) / (r * sr))
# The grid starts where the name is spoken, so the title lands on a downbeat.
beat = 0.6; bar = beat * 4; zero = L['name']['at'] - 0.35
pads, arp, low, drums, fx = (np.zeros((N, 2)) for _ in range(5))
CH = [[50, 57, 62, 65, 69], [46, 58, 62, 65, 70], [41, 57, 60, 65, 69], [48, 55, 60, 64, 67]]  # Dm Bb F C
def saw(f, s, ph):
    t = tt(s); return 2 * ((t * f + ph) % 1) - 1
def pad(ch, s):
    o = np.zeros((int(s * sr), 2))
    for m in ch[1:]:
        for c in (0, 1):
            for det in (-0.07, 0.05): o[:, c] += saw(hz(m + det * (1 + c * 0.4)), s, rng.random())[: len(o)]
    return o * env(len(o), min(1.4, s / 3), min(1.6, s / 3))[:, None] * 0.06
def pluck(m, s=0.9):
    t = tt(s); f = hz(m); return (np.sin(2 * np.pi * f * t) + 0.35 * np.sin(4 * np.pi * f * t) * np.exp(-t * 9) + 0.15 * np.sin(6 * np.pi * f * t) * np.exp(-t * 16)) * np.exp(-t * 5.5) * env(len(t), 0.003, 0.05)
def bell(m, s=3.5):
    t = tt(s); f = hz(m); return np.sin(2 * np.pi * f * t + 1.6 * np.exp(-t * 3) * np.sin(2 * np.pi * f * 2.01 * t)) * np.exp(-t * 1.5) * env(len(t), 0.004, 0.2)
def kick():
    t = tt(0.42); return np.sin(2 * np.pi * (46 * t + 5.5 * (1 - np.exp(-t * 26)))) * np.exp(-t * 9)
noise = lambda s: rng.standard_normal(int(s * sr))
hat = lambda: filt(noise(0.07), 8000, 'high') * np.exp(-tt(0.07) * 70)
clap = lambda: filt(noise(0.3), [900, 4200], 'band') * np.exp(-tt(0.3) * 19)
# How much of each part plays, by scene: arp, bass, beat.
LEVEL = [('name', .5, .6, 0), ('companion', .7, .8, .35), ('read', .9, .9, .6), ('ai', .7, .7, .3), ('memory', .8, .8, .45), ('camera', .35, .55, 0), ('heat', .8, .9, .6), ('research', 1, 1, .9), ('all', 1.15, 1.1, 1.1), ('end', .35, .5, 0)]
def level(t, i):
    v = 0
    for l in LEVEL:
        if t >= at(l[0]) - 0.05: v = l[1 + i]
    return v
# Opening: a held fifth and a slow swell.
t0 = tt(zero + 1.5)
for m, g in ((38, .12), (45, .07), (50, .04)): put(pads, 0, np.sin(2 * np.pi * hz(m) * t0 + 0.5 * np.sin(2 * np.pi * 0.17 * t0)) * env(len(t0), 2.2, 1.4), g)
for t, m in ((0.5, 81), (2.0, 77), (3.3, 74), (4.7, 76), (5.6, 81)): put(arp, t, bell(m), .055, rng.uniform(-.6, .6))
n = 0
while zero + n * bar < T['length'] - 1:
    t = zero + n * bar; last = t >= at('end') - 1.3; ch = CH[0] if last else CH[n % 4]
    s = min(bar * (2.6 if last else 1.12), T['length'] - t)
    p = pad(ch, s); put(pads, t, p, 1.15 if not last else 1.3)
    for b in range(16):
        u = t + b * beat / 4; a = level(u, 0)
        if last and b > 7: break
        m = ch[1 + [0, 2, 3, 1, 2, 3, 1, 3][b % 8] % 4] + (12 if b % 8 in (2, 5, 7) else 0) + 12
        if a and not (a < .6 and b % 2): put(arp, u, pluck(m), .075 * a * (1 if b % 4 == 0 else .7), .55 * np.sin(b * 1.7 + n))
    for b in range(4):
        u = t + b * beat; k = level(u, 2); q = level(u, 1)
        for h in (0, .5):
            if q: x = tt(beat * .48); f = hz(ch[0] - 12 + (0 if ch[0] > 42 else 12)); put(low, u + h * beat, np.tanh(1.8 * np.sin(2 * np.pi * f * x)) * env(len(x), .008, .1), .17 * q)
        if k:
            put(drums, u, kick(), .55 * min(1, k + .2))
            if b % 2: put(drums, u, clap(), .11 * k, .1)
            for h in range(2 if k < .8 else 4): put(drums, u + h * beat / (2 if k < .8 else 4), hat(), .07 * k * (1 if h % 2 else .5), .3)
    n += 1
    if last: break
# A slow bell tune over memory, research and the finale.
for a0, tune in (('memory', [77, 76, 74, 69]), ('heat', [74, 77, 81]), ('research', [81, 79, 77, 76]), ('all', [81, 84, 86, 81]), ('end', [74, 81, 86])):
    b0 = zero + np.ceil((at(a0) - zero) / beat) * beat
    for i, m in enumerate(tune): put(arp, b0 + i * beat * (2 if a0 != 'end' else 1), bell(m), .075, (-1) ** i * .4)
# ── Sound effects ──
def whoosh(s=.9, up=True):
    x = noise(s); out = np.zeros_like(x); k = 24
    for i in range(k):  # a band of noise sweeping past
        c = i / (k - 1); f = 350 * (12 ** (c if up else 1 - c)); a, b = int(i * len(x) / k), int(min(len(x), (i + 2) * len(x) / k)); w = np.hanning(b - a); out[a:b] += filt(x[a:b], [f * .7, min(f * 1.5, 20000)], 'band') * w
    return out * np.sin(np.linspace(0, np.pi, len(x))) ** 1.4
def boom():
    t = tt(3.2); return np.sin(2 * np.pi * (34 * t + 9 * (1 - np.exp(-t * 7)))) * np.exp(-t * 1.7) + filt(noise(3.2), 240) * np.exp(-t * 3) * 1.6
def riser(s=2.2):
    t = tt(s); x = noise(s); return filt(x, 3000, 'high') * (t / s) ** 3 * .5 + np.sin(2 * np.pi * (110 * t + 160 * t ** 2 / s)) * (t / s) ** 2.5 * .3
click = lambda: np.concatenate([filt(noise(.012), 2500, 'high') * .8, np.zeros(400), filt(noise(.01), 1800, 'high') * .4])
tick = lambda m=96: np.sin(2 * np.pi * hz(m) * tt(.16)) * np.exp(-tt(.16) * 34)
def skitter(s): 
    x = np.zeros(int(s * sr)); u = 0
    while u < s - .03: i = int(u * sr); c = filt(noise(.014), [2200, 7000], 'band') * np.exp(-tt(.014) * 260); x[i:i + len(c)] += c * rng.uniform(.4, 1); u += rng.uniform(.035, .075)
    return x
for e in json.load(open(here + '/sfx.json')):
    t = (L[e['line']]['at'] if 'line' in e else 0) + e['off']; k = e['kind']; g = e.get('gain', 1); pan = e.get('pan', 0)
    if k == 'whoosh': put(fx, t - .45, whoosh(up=e.get('up', True)), .5 * g, pan)
    if k == 'boom': put(fx, t, boom(), .42 * g)
    if k == 'riser': put(fx, t - 2.2, riser(), .22 * g)
    if k == 'click': put(fx, t, click(), .3 * g, pan)
    if k == 'tick': put(fx, t, tick(e.get('note', 96)), .1 * g, pan)
    if k == 'skitter': put(fx, t, skitter(e.get('s', 1.2)), .12 * g, pan)
    if k == 'type':
        for i in range(e['n']): put(fx, t + i * e['every'] + rng.uniform(0, .015), click()[:500], .09 * g, rng.uniform(-.1, .1))
# ── Space and balance ──
ir = np.stack([filt(noise(2.8), 5200) for _ in (0, 1)], 1) * np.exp(-tt(2.8) * 2.6)[:, None]; ir /= np.sqrt((ir ** 2).sum(0))
wet = lambda x, g: x + g * fftconvolve(x, ir, axes=0)[:N]
swell = np.interp(np.arange(N) / sr, [0, 40, at('camera'), at('camera') + 3, at('all'), T['length']], [900, 1700, 1700, 800, 3200, 1500])
dark, bright = filt(pads, 850), filt(pads, 3000); mixk = ((swell - 800) / 2400).clip(0, 1)[:, None]; pads = dark * (1 - mixk) + bright * mixk
echo = arp.copy(); D = int(beat * .75 * sr)
for i in range(1, 4): echo[D * i:] += arp[:-D * i][:, ::(-1) ** i] * .42 ** i
music = wet(pads, .5) + wet(echo, .45) + low + wet(drums, .06)
v, vs = sf.read(d + '/voice.wav'); v = resample_poly(v, sr, vs)[:N]; v = np.pad(v, (0, N - len(v))); v = filt(v, 75, 'high'); v = v + .18 * filt(v, 3500, 'high')
e = np.sqrt(filt(v ** 2, 4).clip(0)); e = np.convolve(e, np.ones(9600) / 9600, 'same'); duck = 1 - .56 * (e / .05).clip(0, 1)
v2 = np.stack([v, v], 1); v2 = v2 + .035 * fftconvolve(v2, ir, axes=0)[:N]
music *= duck[:, None]; fx = wet(fx, .22) * (1 - .3 * (1 - duck) / .56)[:, None]
mix = music * .5 + fx * .75 + v2 * 1.35
fade = np.ones(N); fade[-int(2.2 * sr):] = np.linspace(1, 0, int(2.2 * sr)) ** 1.5; mix = np.tanh(mix * fade[:, None] * 1.1) / 1.1
r = lambda x: 20 * np.log10(np.sqrt(np.mean(x ** 2)) + 1e-9); a, b = (int(L['memory'][k] * sr) for k in ('at', 'end'))
print(f"under the voice: music {r((music * .5)[a:b]):.1f} dB, voice {r((v2 * 1.35)[a:b]):.1f} dB, peak {np.abs(mix).max():.2f}")
sf.write(d + '/mix.wav', mix, sr)
