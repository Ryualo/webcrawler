"""
Builds the four seated player characters from the CC0 MakeHuman base mesh.

    python3 tools/build_characters.py <makehuman/data dir> <output dir> [name ...]

Each GLB holds: skin (head + hands, with facial morph targets), eyes, hair, and three
outfits, skinned to a small skeleton whose bind pose is already the seated pose. All bind
rotations are identity, so runtime code rotates bones about world-aligned axes.
"""
import json
import os
import sys
import numpy as np
import trimesh
from PIL import Image
from scipy.ndimage import distance_transform_edt, gaussian_filter
from scipy.spatial import cKDTree
from scipy.spatial.transform import Rotation as R
from mh_common import (Glb, Noise, boundary_edges, catmull_clark, clip, compact, laplacian, load_obj,
                       load_target, normalize, quads_to_tris, vertex_normals)

DATA, OUT = sys.argv[1], sys.argv[2]
ONLY = sys.argv[3:]
BASE, VT, GROUPS = load_obj(f'{DATA}/3dobjs/base.obj')
N = len(BASE)
SKEL = json.load(open(f'{DATA}/rigs/default.mhskel'))
WJ = json.load(open(f'{DATA}/rigs/default_weights.mhw'))['weights']

BODIES = {
    'archivist': dict(gender='male', eth=dict(caucasian=.9, asian=.1), old=.5, muscle=-.1, weight=-.35, seed=3,
                      skin=(.70, .52, .43), hair='short', grey=.55, haircol=(.17, .145, .125), stubble=.55, iris=(.21, .27, .29), recede=.75,
                      extra={'nose/nose-hump-incr': .5, 'cheek/l-cheek-volume-decr': .7, 'cheek/r-cheek-volume-decr': .7,
                             'eyes/l-eye-bag-incr': .7, 'eyes/r-eye-bag-incr': .7, 'head/head-rectangular': .4, 'mouth/mouth-angles-down': .5}),
    'nurse': dict(scale=1.035, gender='female', eth=dict(caucasian=.75, african=.25), old=.18, muscle=-.1, weight=-.1, seed=11,
                  skin=(.74, .55, .46), hair='tied', grey=.0, haircol=(.12, .07, .045), stubble=0, iris=(.24, .17, .09), recede=0,
                  extra={'eyes/l-eye-bag-incr': .5, 'eyes/r-eye-bag-incr': .5, 'head/head-oval': .4, 'cheek/l-cheek-bones-incr': .4, 'cheek/r-cheek-bones-incr': .4}),
    'porter': dict(gender='male', eth=dict(african=.95, caucasian=.05), old=.2, muscle=.55, weight=.35, seed=23,
                   skin=(.36, .225, .16), hair='buzz', grey=.05, haircol=(.045, .035, .03), stubble=.95, iris=(.13, .08, .05), recede=.25,
                   extra={'head/head-square': .4, 'neck/neck-scale-horiz-incr': .3, 'eyebrows/eyebrows-angle-down': .4}),
    'translator': dict(scale=1.09, gender='female', eth=dict(asian=.95, caucasian=.05), old=.42, muscle=-.3, weight=-.3, seed=37,
                       skin=(.72, .545, .42), hair='bob', grey=.12, haircol=(.035, .03, .032), stubble=0, iris=(.12, .075, .05), recede=0,
                       extra={'cheek/l-cheek-volume-decr': .4, 'cheek/r-cheek-volume-decr': .4, 'chin/chin-triangle': .3, 'mouth/mouth-angles-down': .35}),
}
MORPHS = {
    'blink': {'eye-left-closure': 1, 'eye-right-closure': 1},
    'jaw': {'mouth-open': 1},
    'browUp': {'eyebrows-left-inner-up': 1, 'eyebrows-right-inner-up': 1},
    'browDown': {'eyebrows-left-down': 1, 'eyebrows-right-down': 1},
    'press': {'mouth-compression': 1},
    'wide': {'eye-left-opened-up': 1, 'eye-right-opened-up': 1},
    'grimace': {'mouth-retraction': .8, 'neck-platysma': 1, 'mouth-depression': .4},
}
RUNTIME = [('hips', None, 'root', ['root', 'pelvis', 'special0']), ('spine', 'hips', 'spine05', ['spine05', 'spine04']),
           ('chest', 'spine', 'spine03', ['spine03', 'spine02', 'spine01', 'breast']),
           ('neck', 'chest', 'neck01', ['neck0']), ('head', 'neck', 'head', None),
           ('eyeL', 'head', 'eye.L', ['eye.L']), ('eyeR', 'head', 'eye.R', ['eye.R'])]
for s in 'LR':
    RUNTIME += [(f'shoulder{s}', 'chest', f'clavicle.{s}', [f'clavicle.{s}', f'shoulder01.{s}']),
                (f'upperArm{s}', f'shoulder{s}', f'upperarm01.{s}', [f'upperarm01.{s}', f'upperarm02.{s}']),
                (f'foreArm{s}', f'upperArm{s}', f'lowerarm01.{s}', [f'lowerarm01.{s}', f'lowerarm02.{s}']),
                (f'hand{s}', f'foreArm{s}', f'wrist.{s}', [f'wrist.{s}'] + [f'metacarpal{i}.{s}' for i in range(1, 5)])]
    for i in range(1, 6):
        RUNTIME += [(f'finger{i}a{s}', f'hand{s}', f'finger{i}-1.{s}', [f'finger{i}-1.{s}']),
                    (f'finger{i}b{s}', f'finger{i}a{s}', f'finger{i}-2.{s}', [f'finger{i}-2.{s}', f'finger{i}-3.{s}'])]
    RUNTIME += [(f'thigh{s}', 'hips', f'upperleg01.{s}', [f'pelvis.{s}', f'upperleg01.{s}', f'upperleg02.{s}']),
                (f'shin{s}', f'thigh{s}', f'lowerleg01.{s}', [f'lowerleg01.{s}', f'lowerleg02.{s}']),
                (f'foot{s}', f'shin{s}', f'foot.{s}', [f'foot.{s}', 'toe@' + s])]
RB = [r[0] for r in RUNTIME]


def runtime_bone(name):
    for i, (_, _, _, pats) in enumerate(RUNTIME):
        for p in pats or []:
            if p.startswith('toe@'):
                if name.startswith('toe') and name.endswith(p[4:]):
                    return i
            elif name == p or (not p.endswith(('.L', '.R')) and name.startswith(p)):
                return i
    return RB.index('head')


BN = list(SKEL['bones'])
W = np.zeros((N, len(BN)))
for b, lst in WJ.items():
    for i, x in lst:
        W[i, BN.index(b)] += x
bare = W.sum(1) < .5
_, nn = cKDTree(BASE[:13380]).query(BASE[bare], k=6)
W[bare] = W[nn].mean(1)
W /= W.sum(1, keepdims=True)
TO_RT = np.zeros((len(BN), len(RB)))
for i, b in enumerate(BN):
    TO_RT[i, runtime_bone(b)] = 1


def morph_body(c):
    v = BASE.copy()
    ages = {'young': 1 - c['old'], 'old': c['old']}
    ms = {'averagemuscle': 1 - abs(c['muscle']), ('maxmuscle' if c['muscle'] > 0 else 'minmuscle'): abs(c['muscle'])}
    ws = {'averageweight': 1 - abs(c['weight']), ('maxweight' if c['weight'] > 0 else 'minweight'): abs(c['weight'])}
    T = f'{DATA}/targets'
    for a, wa in ages.items():
        for e, we in c['eth'].items():
            v += wa * we * load_target(f'{T}/macrodetails/{e}-{c["gender"]}-{a}.target', N)
        for m, wm in ms.items():
            for w, ww in ws.items():
                v += wa * wm * ww * load_target(f'{T}/macrodetails/universal-{c["gender"]}-{a}-{m}-{w}.target', N)
    for t, k in c['extra'].items():
        v += k * load_target(f'{T}/{t}.target', N)
    return v * .1 * c.get('scale', 1)


def frame(d, n):
    d = normalize(d); n = normalize(n - d * (n @ d))
    return np.stack([d, n, np.cross(d, n)], 1)


def solve_pose(v):
    J = {k: v[ids].mean(0) for k, ids in SKEL['joints'].items()}
    H = {b: J[SKEL['bones'][b]['head']] for b in BN}
    G, P = {}, {}
    ex = lambda d: R.from_euler('x', d, degrees=True).as_matrix()
    ident = {'spine05': 1, 'spine04': 4, 'spine03': 8, 'spine02': 12, 'spine01': 15, 'neck01': 17, 'neck02': 15, 'neck03': 11, 'head': 5}
    order = []

    def visit(b):
        order.append(b)
        for k in BN:
            if SKEL['bones'][k]['parent'] == b:
                visit(k)
    visit('root')

    def place(b):
        p = SKEL['bones'][b]['parent']
        P[b] = H[b] if p is None else P[p] + G[p] @ (H[b] - H[p])
        return p
    for b in order:
        p = place(b)
        s = b[-1]; sg = 1 if s == 'L' else -1
        G[b] = np.eye(3) if p is None else G[p]
        if b in ident:
            G[b] = ex(ident[b])
        elif b[:-2] in ('clavicle', 'shoulder01'):
            G[b] = ex(12) @ R.from_euler('z', -sg * 4, degrees=True).as_matrix()
        elif b.startswith('upperleg01'):
            G[b] = R.from_euler('y', sg * 5, degrees=True).as_matrix() @ ex(-86)
        elif b.startswith('lowerleg01'):
            G[b] = R.from_euler('y', sg * 7, degrees=True).as_matrix() @ ex(-4 if s == 'L' else 3)
        elif b.startswith('foot'):
            G[b] = R.from_euler('y', sg * 12, degrees=True).as_matrix()
        elif b.startswith('upperarm01'):
            S0, E0, W0 = H[b], H[f'lowerarm01.{s}'], H[f'wrist.{s}']
            hip = P['upperleg01.L'] * [0, 1, 1]
            tgt = np.array([sg * (.155 if s == 'L' else .19), hip[1] + .255, hip[2] + (.44 if s == 'L' else .40)])
            l1, l2 = np.linalg.norm(E0 - S0), np.linalg.norm(W0 - E0)
            d = tgt - P[b]; dist = min(np.linalg.norm(d), (l1 + l2) * .985); d = normalize(d)
            a = (l1 ** 2 - l2 ** 2 + dist ** 2) / (2 * dist); h = np.sqrt(max(l1 ** 2 - a ** 2, 1e-6))
            pole = np.array([sg * .75, -.8, -.25]); pole = normalize(pole - d * (pole @ d))
            elbow = P[b] + d * a + pole * h
            wrist = P[b] + d * dist
            n0 = np.cross(E0 - S0, W0 - E0); n1 = np.cross(elbow - P[b], wrist - elbow)
            G[b] = frame(elbow - P[b], n1) @ frame(E0 - S0, n0).T
            G[f'_fore{s}'] = frame(wrist - elbow, n1) @ frame(W0 - E0, n0).T
            K = lambda k: H[k + '.' + s]
            across = K('finger5-1') - K('finger2-1'); fwd = K('finger3-1') - K('wrist')
            f1 = normalize(np.array([-sg * (.42 if s == 'L' else .22), -.12, 1.0]))
            a1 = np.array([sg * 1.0, -.10 if s == 'L' else -.06, 0]); a1 = normalize(a1 - f1 * (a1 @ f1))
            G[f'_hand{s}'] = frame(f1, a1) @ frame(fwd, across).T
            G[f'_across{s}'] = a1
        elif b.startswith('lowerarm01'):
            G[b] = G[f'_fore{s}']
        elif b.startswith('lowerarm02'):
            rel = R.from_matrix(G[f'_hand{s}'] @ G[f'_fore{s}'].T).as_rotvec()
            G[b] = R.from_rotvec(rel * .5).as_matrix() @ G[f'_fore{s}']
        elif b.startswith('wrist'):
            G[b] = G[f'_hand{s}']
        elif b.startswith('finger') and not b.startswith('finger1'):
            i, k = int(b[6]), int(b[8])
            curl = ([4, 14, 10] if s == 'L' else [15, 26, 16])[k - 1] + (i - 2) * (1.5 if s == 'L' else 3)
            G[b] = R.from_rotvec(-G[f'_across{s}'] * np.radians(-curl) * sg).as_matrix() @ G[p]
        elif b.startswith('finger1') and b[8] != '1':
            G[b] = R.from_rotvec(G[f'_across{s}'] * np.radians(8) * sg).as_matrix() @ G[p]
    mats = np.array([G[b] for b in BN]); heads = np.array([H[b] for b in BN]); posed = np.array([P[b] for b in BN])
    return mats, posed - np.einsum('nij,nj->ni', mats, heads), dict(zip(BN, posed))


def skin_pts(v, w, M, t):
    return np.einsum('nb,bij,nj->ni', w, M, v, optimize=True) + w @ t


def rasterize(uv, tris, attrs, size):
    """Interpolate vertex attrs into a uv atlas; returns (image, mask)."""
    img, mask = np.zeros((size, size, attrs.shape[1]), np.float32), np.zeros((size, size), bool)
    P = np.stack([uv[:, 0] * size - .5, (1 - uv[:, 1]) * size - .5], 1)
    for t in tris:
        a, b, c = P[t]
        x0, x1 = int(max(np.floor(min(a[0], b[0], c[0])), 0)), int(min(np.ceil(max(a[0], b[0], c[0])), size - 1))
        y0, y1 = int(max(np.floor(min(a[1], b[1], c[1])), 0)), int(min(np.ceil(max(a[1], b[1], c[1])), size - 1))
        d = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])
        if abs(d) < 1e-9 or x1 < x0 or y1 < y0:
            continue
        X, Y = np.meshgrid(np.arange(x0, x1 + 1), np.arange(y0, y1 + 1))
        w1 = ((X - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (Y - a[1])) / d
        w2 = ((b[0] - a[0]) * (Y - a[1]) - (X - a[0]) * (b[1] - a[1])) / d
        m = (w1 >= -.01) & (w2 >= -.01) & (w1 + w2 <= 1.01)
        if m.any():
            w = np.stack([1 - w1 - w2, w1, w2], -1)[m]
            img[Y[m], X[m]] = w @ attrs[t]
            mask[Y[m], X[m]] = True
    idx = distance_transform_edt(~mask, return_distances=False, return_indices=True)
    return img[idx[0], idx[1]], mask


def blob(p, c, r):
    return np.exp(-((((p - c) / r) ** 2).sum(-1)))


def paint_skin(c, rest, uv, tris, lipw, L, size=1024):
    n = Noise(c['seed'])
    nrm = vertex_normals(rest, tris)
    img, _ = rasterize(uv, tris, np.concatenate([rest, nrm, lipw[:, None]], 1), size)
    p, nm, lip = img[..., :3].reshape(-1, 3), img[..., 3:6].reshape(-1, 3), np.clip(img[..., 6].reshape(-1), 0, 1)
    base = np.array(c['skin'])
    dark = base.mean() < .35
    col = np.tile(base, (len(p), 1))
    big, mid, fine = n(p + 9, 38, 3), n(p + 3, 130, 3), n(p, 900, 2)
    col *= (1 + .07 * big + .07 * mid + .05 * fine)[:, None]
    red = sum(blob(p, L['eye' + s] + [(.012 if s == 'L' else -.012), -.045, 0], [.024, .02, .05]) for s in 'LR') * .8
    red += blob(p, L['nose'], [.018, .016, .025]) * .9 + blob(p, L['chin'], [.02, .015, .03]) * .3
    hand = p[:, 1] < .42
    red += hand * (.35 + .3 * mid)
    red = np.clip(red * (1 + .5 * mid), 0, 1.2)[:, None]
    col *= 1 + red * (np.array([.03, -.12, -.11]) if not dark else np.array([.10, -.03, -.05]))
    # tired sockets
    sock = np.clip(sum(blob(p, L['eye' + s] + [0, -.011, .012], [.021, .013, .03]) for s in 'LR'), 0, 1)[:, None]
    col *= 1 - sock * np.array([.24, .33, .27])
    lash = np.zeros(len(p))
    for s in 'LR':
        d = p - L['eye' + s]
        lash += np.exp(-((np.hypot(d[:, 0] / 1.32, d[:, 1] * 1.55) - .0118) / .0021) ** 2) * (d[:, 2] > .004) * (np.where(d[:, 1] > 0, .75, .38))
    # lips
    lipc = base * (np.array([.80, .47, .46]) if not dark else np.array([.95, .70, .70]))
    lm = np.clip((lip - .28) / .3, 0, 1)[:, None] * .75
    col = col * (1 - lm) + lipc * (1 + .12 * n(p, 400, 2))[:, None] * lm
    # freckles, moles, wrinkles
    col *= (1 - .16 * np.clip(n(p + 21, 330, 1) - .55, 0, 1) * 2 * (1 - lm[:, 0]))[:, None]
    face = nm[:, 2] > .2
    fy = p[:, 1] - L['eyeL'][1]
    wr = np.zeros(len(p))
    for k, y in enumerate([.036, .046, .056]):
        wr += np.exp(-((fy - y - .003 * n(p * [1, 0, 0] + k, 40, 2)) / .0011) ** 2) * (np.abs(p[:, 0]) < .042)
    wr *= face * (c['old'] * .9)
    col *= (1 - .16 * wr)[:, None]
    # brows: tapered arcs of short strokes
    brow = np.zeros(len(p))
    for sg, s in ((1, 'L'), (-1, 'R')):
        t = (sg * p[:, 0] - (abs(L['eyeL'][0]) - .0185)) / .044
        cy = L['eyeL'][1] + .0195 + .0095 * np.sin(np.clip(t, 0, 1) * np.pi * .62) - .0055 * np.clip(t - .55, 0, 1)
        hw = .0046 * np.clip(np.minimum(t * 7 + .35, (1.03 - t) * 2.4), 0, 1) * (1.15 if c['gender'] == 'male' else .78)
        stroke = n(np.stack([p[:, 0] * 900 - sg * p[:, 1] * 700, p[:, 1] * 130, p[:, 2] * 0], 1), 1, 2) * .5 + .5
        m = np.clip(1.25 - np.abs(p[:, 1] - cy) / np.maximum(hw, 1e-5), 0, 1) * (t > -.06) * (t < 1.03) * (p[:, 2] > L['eyeL'][2] - .015)
        brow += m * np.clip(.35 + stroke * .95, 0, 1)
    hc = np.array(c['haircol']) * .75 + c['grey'] * .13
    brow = np.clip(brow, 0, .9)[:, None]
    col = col * (1 - brow) + hc * brow
    # scalp shadow and stubble
    if c['stubble']:
        jaw = np.clip((L['nose'][1] - .006 - p[:, 1] - .10 * np.clip(np.abs(p[:, 0]) - .035, 0, 1) * -6) / .012, 0, 1)
        jaw *= np.clip((p[:, 1] - (L['chin'][1] - .055)) / .03, 0, 1) * np.clip((p[:, 2] - (L['ear'][2] - .004)) / .02, 0, 1)
        jaw *= 1 - np.clip(lip * 2.2, 0, 1)
        jaw *= 1 - .75 * blob(p, L['lip'] + [0, -.016, 0], [.02, .005, .1])
        jaw *= np.clip(1 - 1.0 * sum(blob(p, L['eye' + s] + [0, -.04, 0], [.028, .027, .06]) for s in 'LR'), 0, 1)
        dots = np.clip(n(p, 1500, 1) * .8 + .62, 0, 1) if c['stubble'] < .8 else np.clip(n(p * [1, .5, 1], 1100, 2) * .9 + .85, 0, 1)
        sm = (jaw * c['stubble'] * dots * (.42 if c['stubble'] < .8 else .90))[:, None]
        col = col * (1 - sm) + (np.array(c['haircol']) + c['grey'] * .22) * sm
    fr = np.clip((p[:, 2] - L['ear'][2]) / .075, -1, 1)
    hl = L['eyeL'][1] + .058 + .020 * c['recede'] * np.clip((np.abs(p[:, 0]) - .010) / .026, 0, 1) ** 1.4
    yl = np.where(fr > .55, hl, np.where(fr > -.1, L['eyeL'][1] - .012 + (hl - L['eyeL'][1] + .012) * np.clip((fr - .32) / .23, 0, 1) ** .7, L['eyeL'][1] - .07))
    earish = np.clip((np.abs(p[:, 0]) - .069) / .004, 0, 1) * (p[:, 1] < L['eyeL'][1] + .02)
    sc = np.clip((p[:, 1] - yl) / .012 + .3 + .5 * n(p, 300, 2), 0, 1) * (1 - earish) * (p[:, 1] > L['eyeL'][1] - .09)
    sm = (sc * .72)[:, None]
    col = col * (1 - sm) + (np.array(c['haircol']) + c['grey'] * .16) * sm
    sm = np.clip(lash, 0, .85)[:, None]
    col = col * (1 - sm) + np.array([.05, .03, .028]) * sm
    # nails
    # roughness: oily T-zone and lips
    rough = .62 - .16 * blob(p, L['nose'], [.02, .035, .04]) - .1 * blob(p, L['eyeL'] * [0, 1, 1] + [0, .045, 0], [.05, .02, .05]) - .18 * lm[:, 0] + .07 * mid + .35 * brow[:, 0]
    h = (fine * .6 + n(p, 1700, 1) * .55 + mid * .8 - wr * 2.6 - brow[:, 0] * .4 + n(p * [1.6, .45, 1.6], 700, 2) * lm[:, 0] * 1.4).reshape(size, size)
    gy, gx = np.gradient(gaussian_filter(h, .6))
    nn = normalize(np.stack([-gx * .5, gy * .5, np.ones_like(gx)], -1))
    srgb = np.clip(col, 0, 1).reshape(size, size, 3)
    return srgb, nn, np.clip(rough, .3, .9).reshape(size, size)


def save_tex(a, path, size=None, **kw):
    im = Image.fromarray((np.clip(a, 0, 1) * 255 + .5).astype(np.uint8))
    if size:
        im = im.resize((size, size), Image.LANCZOS)
    im.save(path, **({'quality': 88, 'method': 6} | kw))


def eye_texture(c, path):
    s = 256
    y, x = np.mgrid[0:s, 0:s] / s * 2 - 1
    r, a = np.hypot(x, y), np.arctan2(y, x)
    n = Noise(c['seed'] + 5)
    q = np.stack([np.cos(a) * 5 + 9, np.sin(a) * 5 + 9, r * 1.2], -1).reshape(-1, 3)
    fib = n(q, 2.4, 3).reshape(s, s)
    sclera = np.array([.70, .655, .62]) * (1 - .25 * np.clip(r - .5, 0, 1))[..., None]
    vein = np.clip(1 - np.abs(n(np.stack([x * 6 + 5, y * 6 + 5, x * 0], -1).reshape(-1, 3), 1.3, 3).reshape(s, s)) * 14, 0, 1) * np.clip(r - .45, 0, 1)
    sclera = sclera * (1 - vein[..., None] * np.array([.15, .75, .75]))
    ri = .365
    iris = np.array(c['iris']) * (1 + .75 * fib + .5 * np.exp(-((r - ri * .5) / .07) ** 2))[..., None]
    iris *= np.clip(1.25 - np.clip((r - ri * .78) / (ri * .22), 0, 1), .22, 1)[..., None]
    m = np.clip((ri - r) / .03, 0, 1)[..., None]
    col = sclera * (1 - m) + iris * m
    col *= np.clip((r - ri * .42) / .025, .02, 1)[..., None]
    save_tex(col, path)


def polar_surface(mesh, origins, dirs):
    """Farthest hit from inside a mesh along each ray."""
    d = np.zeros(len(dirs))
    loc, ri, _ = mesh.ray.intersects_location(origins, dirs, multiple_hits=True)
    np.maximum.at(d, ri, np.linalg.norm(loc - origins[ri], axis=1))
    return d


def grid_mesh(P, closed_u=True, uvrep=(1, 1)):
    """P: (rows, cols, 3). When closed_u the caller must repeat the first column as the last."""
    r, c = P.shape[:2]
    i = np.arange(r * c).reshape(r, c)
    a, b, d, e = i[:-1, :-1].ravel(), i[:-1, 1:].ravel(), i[1:, 1:].ravel(), i[1:, :-1].ravel()
    tris = np.concatenate([np.stack([a, b, d], 1), np.stack([a, d, e], 1)])
    U, V = np.meshgrid(np.linspace(0, uvrep[0], c), np.linspace(0, uvrep[1], r))
    return tris, P.reshape(-1, 3), np.stack([U.ravel(), V.ravel()], 1)


def build(name, c):
    out = f'{OUT}/{name}'
    os.makedirs(out, exist_ok=True)
    v = morph_body(c)
    M, t, posed = solve_pose(v)
    noise = Noise(c['seed'] + 100)
    body = GROUPS['body']
    btris = quads_to_tris(body[..., 0])
    bw = W
    head_i, hands = RB.index('head'), None
    rw = W @ TO_RT
    # --- skin: head+neck and hands, repacked atlas
    ctr = v[body[..., 0]].mean(1)
    uvc = VT[body[..., 1]].mean(1)
    neck_y = v[SKEL['joints'][SKEL['bones']['neck01']['head']]].mean(0)[1]
    is_head = (uvc[:, 0] > .635) & (uvc[:, 1] > .145) & (ctr[:, 1] > neck_y - .06) & (np.abs(ctr[:, 0]) < .13)
    is_mouth = (uvc[:, 0] > .75) & (uvc[:, 1] < .14)
    is_sock = (uvc[:, 0] < .155) & (uvc[:, 1] > .54) & (uvc[:, 1] < .64)
    is_hand = (uvc[:, 0] > .355) & (uvc[:, 0] < .75) & (uvc[:, 1] < .2)
    neck_y = v[SKEL['joints'][SKEL['bones']['neck01']['head']]].mean(0)[1]
    neckpart = (ctr[:, 1] > neck_y - .055) & (np.abs(ctr[:, 0]) < .13) & ~is_head & ~is_mouth & ~is_sock
    fsel = is_head | is_mouth | is_sock | is_hand | neckpart
    sq = body[fsel]
    uv = VT[sq[..., 1]].copy()
    h, ha = (is_head | is_mouth)[fsel], is_hand[fsel]
    so, nk = is_sock[fsel], neckpart[fsel]
    mo = is_mouth[fsel]
    hd = is_head[fsel]
    uv[hd] = (uv[hd] - [.6400, .148]) * [1.42, 1.42] + [.002, .004]
    uv[mo] = (uv[mo] - [.755, .01]) * .55 + [.56, .02]
    uv[so] = (uv[so] - [.01, .54]) * .6 + [.70, .02]
    uv[ha] = (uv[ha] - [.36, .005]) * [1.05, 1.05] + [.56, .20]
    uv[nk] = (uv[nk] - [.17, .84]) * [.95, .95] + [.56, .55]
    corner = np.concatenate([sq[..., 0].reshape(-1, 1).astype(float), uv.reshape(-1, 2).round(5)], 1)
    uq, inv = np.unique(corner, axis=0, return_inverse=True)
    inv = inv.reshape(-1, 4)
    src, suv = uq[:, 0].astype(int), uq[:, 1:]
    stris = quads_to_tris(inv)
    ulip = load_target(f'{DATA}/targets/mouth/mouth-lowerlip-volume-incr.target', N)
    up = f'{DATA}/targets/mouth/mouth-upperlip-volume-incr.target'
    if os.path.exists(up):
        ulip += load_target(up, N)
    lipw = np.linalg.norm(ulip, axis=1); lipw = lipw / lipw.max() * 1.6
    J = lambda b: v[SKEL['joints'][SKEL['bones'][b]['head']]].mean(0)
    hv = v[np.unique(body[is_head][..., 0])]
    mid = hv[np.abs(hv[:, 0]) < .006]
    eyeL, eyeR = v[14598:14670].mean(0), v[14670:14742].mean(0)
    nb = mid[(mid[:, 1] < eyeL[1] - .02) & (mid[:, 1] > eyeL[1] - .07)]
    L = dict(eyeL=eyeL, eyeR=eyeR, nose=nb[np.argmax(nb[:, 2])],
             lip=(v * lipw[:, None]).sum(0) / lipw.sum() + [0, 0, .01], ear=hv[np.argmax(hv[:, 0])])
    cb = mid[mid[:, 1] < L['lip'][1] - .02]
    L['chin'] = cb[np.argmax(cb[:, 2] + cb[:, 1] * .0)]
    print(name, {k: np.round(x, 3).tolist() for k, x in L.items()})
    rgb, nrm, rough = paint_skin(c, v[src], suv, stris, lipw[src], L)
    # mouth interior and sockets go dark and wet
    save_tex(rgb, f'{out}/skin.webp')
    save_tex(nrm * .5 + .5, f'{out}/skin_n.webp', quality=84)
    save_tex(rough, f'{out}/skin_r.webp', 512, quality=70)
    eye_texture(c, f'{out}/eye.webp')

    parts = []  # dict(node, material, pos, nrm, uv, w(runtime), tris, col, morphs)
    pv = skin_pts(v, W, M, t)
    floor = pv[:13380, 1].min()
    hipz = (posed['upperleg01.L'][2] + posed['upperleg01.R'][2]) / 2
    off = np.array([0, -floor + .012, -hipz])
    spos = pv[src]
    # welded normals so uv seams do not show
    bn = vertex_normals(pv, btris)
    tint = np.ones((len(src), 3))
    inner = np.zeros(len(src), bool)
    inner[np.unique(inv[mo | so])] = True
    tint[inner] = [.16, .06, .055]
    mor = {}
    for k, d in MORPHS.items():
        dv = sum(x * load_target(f'{DATA}/targets/expression/units/caucasian/{f}.target', N) for f, x in d.items()) * .1
        mor[k] = np.einsum('nb,bij,nj->ni', W[src], M, dv[src], optimize=True)
    parts.append(dict(node='skin', mat='skin', pos=spos, nrm=bn[src], uv=suv, w=rw[src], tris=stris, col=tint, morphs=mor))
    # --- eyes: clean spheres on the eye bones
    for s, e0 in (('L', eyeL), ('R', eyeR)):
        ev = v[14598:14670] if s == 'L' else v[14670:14742]
        rad = (ev.max(0) - ev.min(0))[:2].max() / 2
        th, ph = np.meshgrid(np.linspace(0, np.pi * .62, 14), np.linspace(0, 2 * np.pi, 25), indexing='ij')
        d = np.stack([np.sin(th) * np.cos(ph), np.sin(th) * np.sin(ph), np.cos(th)], -1)
        bulge = 1 + .045 * np.exp(-(th / .42) ** 4)
        tr, p, _ = grid_mesh(e0 + d * rad * bulge[..., None] * .99)
        tr = tr[:, ::-1]
        q = (d[..., :2] * (th / np.maximum(np.sin(th), 1e-3))[..., None] / (np.pi / 2) * .82).reshape(-1, 2) * .5 + .5
        w = np.zeros((len(p), len(RB))); w[:, RB.index('eye' + s)] = 1
        hb = BN.index('head')
        pp = p @ M[hb].T + t[hb]
        parts.append(dict(node='eyes', mat='eye', pos=pp, nrm=vertex_normals(pp, tr), uv=q, w=w, tris=tr, col=np.ones((len(p), 3))))

    # --- clothing, grown from the "tights" helper shell
    tq = GROUPS['helper-tights']
    fq, ids = compact(tq[..., 0])
    attrs = np.concatenate([v[ids], W[ids]], 1)
    cuv = (VT[tq[..., 1]] - [.81, .88]) * 9
    q2, a2, uv2 = catmull_clark(fq, attrs, cuv)
    r0, w0 = a2[:, :3], a2[:, 3:]
    w0 = np.clip(w0, 0, None); w0 /= w0.sum(1, keepdims=True)
    T0 = quads_to_tris(q2)
    n0 = vertex_normals(r0, T0)
    corner_uv = quads_to_tris(np.arange(len(q2) * 4).reshape(-1, 4))
    flatuv = uv2.reshape(-1, 2)
    waist = J('spine05')[1]; neck = J('neck01')
    shoulder = J('upperarm01.L'); elbow = J('lowerarm01.L'); wrist = J('wrist.L')
    ax = np.abs(r0[:, 0])
    arm = np.clip((ax - shoulder[0] * .92) / .05, 0, 1)
    m0 = r0 * [np.sign(1), 1, 1]; m0 = np.stack([ax, r0[:, 1], r0[:, 2]], 1)
    e1, e2 = normalize(elbow - shoulder), normalize(wrist - elbow)
    s1, s2 = (m0 - shoulder) @ e1, (m0 - elbow) @ e2
    along = np.where(s1 < np.linalg.norm(elbow - shoulder), s1, np.linalg.norm(elbow - shoulder) + s2)
    Lu, Lt = np.linalg.norm(elbow - shoulder), np.linalg.norm(elbow - shoulder) + np.linalg.norm(wrist - elbow)

    def wrinkle(amp):
        sideways = noise(r0 * [1, .35, 1], 16, 2)
        fold_arm = np.sin(along * 95 + 5.5 * noise(r0, 13, 2) + r0[:, 2] * 22) * (.35 + np.exp(-((along - Lu) / .075) ** 2) + .8 * np.exp(-((along - Lt + .03) / .06) ** 2) + .5 * np.exp(-((along - .03) / .06) ** 2))
        drape = np.sin(r0[:, 1] * 70 + ax * 38 + 5 * noise(r0, 11, 2)) * np.exp(-((r0[:, 1] - waist - .05) / .12) ** 2)
        pull = np.sin((ax * .8 - r0[:, 1]) * 80 + 4 * noise(r0, 9, 2)) * np.exp(-(np.hypot(ax - shoulder[0] + .03, r0[:, 1] - shoulder[1] + .06) / .075) ** 2)
        return amp * (arm * fold_arm + (1 - arm) * (drape * .9 + pull * .8) + .8 * sideways)

    def garment(offset, amp, clips, smooth=3, rim=.006, extra=None):
        """Offset shell in rest pose -> seated pose -> relax -> wrinkle -> clip -> rim."""
        r = r0 + n0 * offset[:, None]
        p = skin_pts(r, w0, M, t)
        p = laplacian(p, T0, smooth)
        nn_ = vertex_normals(p, T0)
        p = p + nn_ * wrinkle(amp)[:, None]
        nn_ = vertex_normals(p, T0)
        keyed = np.concatenate([p, nn_, r0, w0, np.zeros((len(p), 2))], 1)
        # unweld by uv corner
        k = np.concatenate([q2.reshape(-1, 1), flatuv.round(5)], 1)
        uk, ui = np.unique(k, axis=0, return_inverse=True)
        a = keyed[uk[:, 0].astype(int)]; a[:, -2:] = uk[:, 1:]
        tr = quads_to_tris(ui.reshape(-1, 4))
        for f in clips:
            tr, a = clip(tr, a, f(a[:, 6:9]))
        tr, ids_ = compact(tr); a = a[ids_]
        if rim:
            # weld by position to find true borders
            _, wi = np.unique(a[:, :3].round(6), axis=0, return_inverse=True)
            wt = wi.reshape(-1)[tr]
            e = np.concatenate([tr[:, [0, 1]], tr[:, [1, 2]], tr[:, [2, 0]]])
            we = np.concatenate([wt[:, [0, 1]], wt[:, [1, 2]], wt[:, [2, 0]]])
            _, i2, c2 = np.unique(np.sort(we, 1), axis=0, return_inverse=True, return_counts=True)
            be = e[c2[i2.reshape(-1)] == 1]
            A, B = a[be[:, 0]], a[be[:, 1]]
            A2, B2 = A.copy(), B.copy()
            A2[:, :3] -= A[:, 3:6] * rim * 2; B2[:, :3] -= B[:, 3:6] * rim * 2
            fnr = normalize(np.cross(B2[:, :3] - A[:, :3], A2[:, :3] - B[:, :3]))
            for X in (A, B, A2, B2):
                X[:, 3:6] = fnr
            nb0 = len(a); m_ = len(be)
            a = np.concatenate([a, A, B, A2, B2])
            i = np.arange(m_) + nb0
            tr = np.concatenate([tr, np.stack([i, i + 2 * m_, i + m_], 1), np.stack([i + m_, i + 2 * m_, i + 3 * m_], 1)])
        return tr, a

    def add_garment(node, mat, g, col=(1, 1, 1)):
        tr, a = g
        w = np.clip(a[:, 9:-2], 0, None); w /= w.sum(1, keepdims=True)
        parts.append(dict(node=node, mat=mat, pos=a[:, :3], nrm=a[:, 3:6], uv=a[:, -2:], w=w @ TO_RT, tris=tr, col=np.tile(np.array(col, float), (len(a), 1))))

    female = c['gender'] == 'female'
    ones = np.ones(len(r0))
    cuffline = lambda k: (lambda r: k - np.where(np.abs(r[:, 0]) > shoulder[0], (np.stack([np.abs(r[:, 0]), r[:, 1], r[:, 2]], 1) - elbow) @ e2, -1))
    Lf = np.linalg.norm(wrist - elbow)
    above = lambda y: (lambda r: r[:, 1] - y)
    neckcut = lambda y, slope: (lambda r: y - r[:, 1] + slope * (r[:, 2] - neck[2]) * -1)
    leg_low = (r0[:, 1] < J('foot.L')[1] + .035)
    # trousers + shoes shared by all outfits
    tro = garment(np.where(leg_low, .012, .012 + .012 * np.clip((J('lowerleg01.L')[1] + .15 - r0[:, 1]) / .3, 0, 1)), .002, [lambda r: waist + .06 - r[:, 1], lambda r: r[:, 1] - J('foot.L')[1] - .02], smooth=4)
    add_garment('legs', 'trousers', tro)
    sh = garment(np.full(len(r0), .013), 0, [lambda r: J('foot.L')[1] + .045 - r[:, 1]], smooth=9)
    add_garment('legs', 'shoe', sh)

    bodymesh = trimesh.Trimesh(v[:13380], btris, process=False)
    nk0 = J('neck01'); nk1 = J('head')

    def neck_tube(profile, node, mat, front=None, cols=48, open_front=0.0, lean=.0):
        """profile: list of (height fraction, offset). Builds a collar that follows the neck."""
        a = np.linspace(open_front, 2 * np.pi - open_front, cols + 1) + np.pi / 2
        rows = []
        for hfrac, o in profile:
            o0 = nk0 * (1 - hfrac) + nk1 * hfrac
            org = np.stack([np.zeros_like(a), np.full_like(a, o0[1]), np.full_like(a, o0[2])], 1)
            org[:, 1] -= lean * np.sin(a)
            d = np.stack([np.cos(a), np.zeros_like(a), np.sin(a)], 1)
            rad = polar_surface(bodymesh, org, d)
            med = np.median(rad)
            rad = np.clip(rad, med * .75, med * 1.45)
            if not open_front:
                rad = gaussian_filter(np.r_[rad[:-1]], 1.5, mode='wrap'); rad = np.r_[rad, rad[:1]]
            ofs = o + (front(a) if front else 0)
            rows.append(org + d * (rad + ofs)[:, None])
        tr, p, uv_ = grid_mesh(np.array(rows)[:, ::-1], uvrep=(6, 1))
        _, ni = cKDTree(v[:13380]).query(p, k=6)
        w = W[ni].mean(1)
        # collars belong to the chest more than to the neck
        w = w * .45; w[:, BN.index('spine01')] += .55
        pp = skin_pts(p, w, M, t)
        nt = vertex_normals(pp, tr).reshape(len(profile), -1, 3)
        k_ = int(np.argmax([o for _, o in profile]))
        axis = pp.reshape(len(profile), -1, 3)[k_].mean(0)
        if ((pp.reshape(len(profile), -1, 3)[k_] - axis) * nt[k_]).sum() < 0:
            tr = tr[:, ::-1]
        parts.append(dict(node=node, mat=mat, pos=pp, nrm=vertex_normals(pp, tr), uv=uv_ * [1, .6], w=w @ TO_RT, tris=tr, col=np.ones((len(p), 3)), collar=True))

    # outfit A: heavy roll-neck knit
    kn = garment(.013 + .004 * arm, .0036, [above(waist - .10), cuffline(Lf - .008)], smooth=4)
    add_garment('knit', 'main', kn)
    prof = [(-.55, .016), (-.2, .016), (.1, .015), (.42, .013), (.58, .014), (.62, .019), (.5, .024), (.15, .027), (-.15, .028), (-.3, .024)]
    neck_tube(prof, 'knit', 'main')

    # outfit B: worn suit, shirt, tie
    vtop, vbot, vw = neck[1] + .03, waist + (.20 if not female else .19), .078
    vcurve = lambda r: vw * np.clip((r[:, 1] - vbot) / (vtop - vbot), 0, 1.3) ** .85
    shirt = garment(.007 * ones, .0012, [above(waist + .02), neckcut(neck[1] + .012, .4), lambda r: .15 - np.abs(r[:, 0])], smooth=3, rim=0)
    add_garment('suit', 'shirt', shirt)
    neck_tube([(-.25, .009), (.10, .008), (.33, .008), (.36, .012), (.1, .017), (-.22, .023)], 'suit', 'shirt', open_front=.10, lean=.012)
    tie = garment(.0125 * ones, 0, [lambda r: r[:, 2] - neck[2] * .5, lambda r: .010 + .024 * np.clip((neck[1] - .015 - r[:, 1]) / .22, 0, 1) - np.abs(r[:, 0]), above(waist + .06), lambda r: neck[1] - .012 - r[:, 1]], smooth=4, rim=.002)
    add_garment('suit', 'tie', tie)
    jk = garment(.017 + .007 * arm + .006 * np.exp(-((ax - shoulder[0]) / .04) ** 2) * (r0[:, 1] > shoulder[1]), .0030,
                 [above(waist - .13), neckcut(neck[1] + .008, .75), cuffline(Lf - .022), lambda r: np.where(r[:, 2] > neck[2] - .02, np.abs(r[:, 0]) - vcurve(r) + .0, 1)], smooth=5)
    add_garment('suit', 'main', jk)
    notch = lambda r: np.abs(r[:, 1] - (neck[1] - .075 + .35 * (np.abs(r[:, 0]) - .07))) - .004 + 10 * np.clip(.062 - np.abs(r[:, 0]) + 0, 0, 1)
    lw = lambda r: .052 * np.clip((r[:, 1] - vbot) / .13, 0, 1) * np.clip((neck[1] + .05 - r[:, 1]) / .07, 0, 1)
    lap = garment(.024 * ones, .0012, [lambda r: np.where(r[:, 2] > neck[2] - .01, np.abs(r[:, 0]) - vcurve(r) + .004, -1), lambda r: vcurve(r) + lw(r) - np.abs(r[:, 0]), above(vbot), notch], smooth=5, rim=.003)
    add_garment('suit', 'main', lap, (.86, .86, .86))

    # outfit C: hooded coat
    ct = garment(.026 + .010 * arm, .0062, [above(waist - .16), neckcut(neck[1] + .012, .5), cuffline(Lf + .012)], smooth=7)
    add_garment('hood', 'main', ct)
    headmesh = trimesh.Trimesh(v[:13380], quads_to_tris(body[is_head][..., 0]), process=False)
    hc = (eyeL + eyeR) / 2 * [0, 1, 1] + [0, .012, -.075]
    U = np.linspace(0, 1, 41); Vv = np.linspace(0, 1, 22)
    # sweep an arch from the brow back over the head to the nape
    rows = []
    for vv in Vv:
        z = hc[2] + .118 - .250 * np.sin(vv * np.pi / 2) ** .9
        k = np.cos(np.clip((vv - .42) / .58, 0, 1) * np.pi / 2) ** .62
        a = U * np.pi
        half_w = (.104 + .014 * np.sin(vv * 3)) * (.03 + .97 * k)
        top = hc[1] + .128 * k - .016 * (1 - vv) + (.012 * np.exp(-(vv / .1) ** 2))
        bot = neck[1] - .012 + (.035 * (1 - vv) ** 2) * 0
        x = np.cos(a) * half_w * (1 + .10 * np.sin(a * 2) ** 2)
        y = hc[1] - .02 + np.sin(a) ** .8 * (top - hc[1] + .02)
        P_ = np.stack([x, y, np.full_like(x, z) - .03 * (1 - np.sin(a)) * (1 - vv)], 1)
        # extend the sides down to the shoulders
        dn = np.linspace(1, 0, 9)[:-1, None]
        z_low = neck[2] + (.085 - .185 * vv)
        w_low = .085 + .022 * np.sin(vv * np.pi)
        w_low = w_low * (1 if vv < .7 else np.sqrt(max(1 - ((vv - .7) / .3) ** 2, .0)) * .98 + .02)
        left = P_[0] * (1 - dn) + np.array([w_low, bot, z_low]) * dn
        right = P_[-1] * (1 - dn[::-1]) + np.array([-w_low, bot, z_low]) * dn[::-1]
        rows.append(np.concatenate([left, P_, right]))
    HP = np.array(rows)
    HP = np.stack([gaussian_filter(HP[..., k], (1.1, 1.2), mode='nearest') for k in range(3)], -1)
    HP += .004 * noise(HP.reshape(-1, 3), 24, 2).reshape(HP.shape[:2])[..., None] * normalize(HP - hc)
    front = HP[0]; roll = [front + (hc - front) * .06 + [0, 0, .006], front + (hc - front) * .10 - [0, 0, .010], front + (hc - front) * .10 - [0, 0, .05]]
    HP = np.concatenate([np.array(roll)[::-1], HP])
    tr, p, uv_ = grid_mesh(HP, uvrep=(5, 4))
    hb, sb, nb_ = BN.index('head'), BN.index('spine01'), BN.index('neck02')
    k = np.clip((p[:, 1] - neck[1]) / (hc[1] - .02 - neck[1]), 0, 1)[:, None]
    w = np.zeros((len(p), len(BN))); w[:, hb] = (k ** 1.2)[:, 0] * .92; w[:, sb] = 1 - w[:, hb]
    pp = skin_pts(p, w, M, t)
    nh = vertex_normals(pp, tr)
    if (nh * (pp - pp.mean(0))).sum() < 0:
        tr = tr[:, ::-1]; nh = -nh
    parts.append(dict(node='hood', mat='main', pos=pp, nrm=nh, uv=uv_, w=w @ TO_RT, tris=tr, col=np.ones((len(p), 3)), double=True))
    neck_tube([(-.7, .03), (-.2, .034), (.15, .03), (.22, .022), (-.1, .016)], 'hood', 'main')

    # --- hair: layered shells over the skull
    hverts = np.unique(body[is_head][..., 0])
    hn = vertex_normals(v, btris)[hverts]
    skull = v[hverts]
    hc2 = np.array([0, eyeL[1] + .028, L['ear'][2] + .004])
    dv = normalize(skull - hc2)
    ear = (np.abs(skull[:, 0]) > np.percentile(np.abs(skull[:, 0]), 90)) & (skull[:, 1] < eyeL[1] + .02)
    good = ((dv * hn).sum(1) > .45) & ~ear
    tree = cKDTree(dv[good]); rad0 = np.linalg.norm(skull - hc2, axis=1)[good]
    cols, rowsn = 72, 34
    phi = np.linspace(0, 2 * np.pi, cols + 1)  # 0 = back, pi = front
    style = c['hair']
    maxth = {'short': 1.95, 'buzz': 1.95, 'tied': 2.0, 'bob': 2.05}[style]
    th = np.linspace(0.0, maxth, rowsn)
    TH, PH = np.meshgrid(th, phi, indexing='ij')
    tilt = R.from_euler('x', -22, degrees=True).as_matrix()  # crown sits towards the back
    D = np.stack([np.sin(TH) * np.sin(PH), np.cos(TH), -np.sin(TH) * np.cos(PH)], -1) @ tilt.T
    dist, ni = tree.query(D.reshape(-1, 3), k=6)
    ww = 1 / (dist + .01); rad = ((rad0[ni] * ww).sum(1) / ww.sum(1)).reshape(TH.shape)
    rr = gaussian_filter(rad[:, :-1], (1.2, 1.2), mode=('nearest', 'wrap')); rad = np.c_[rr, rr[:, :1]]
    S = hc2 + D * rad[..., None]
    fr = np.clip((S[..., 2] - hc2[2]) / .075, -1, 1)          # 1 at the forehead
    hairline_y = eyeL[1] + .058 + .020 * c['recede'] * np.clip((np.abs(S[..., 0]) - .010) / .026, 0, 1) ** 1.4 + .006 * c['recede']
    side_y = eyeL[1] - .012; nape_y = eyeL[1] - .078
    yl = np.where(fr > .55, hairline_y, np.where(fr > -.1, side_y + (hairline_y - side_y) * np.clip((fr - .32) / .23, 0, 1) ** .7, nape_y + (side_y - nape_y) * np.clip((fr + .75) / .65, 0, 1)))
    cover = np.clip((S[..., 1] - yl) / .016 + .5 + .35 * noise(S.reshape(-1, 3), 160, 2).reshape(TH.shape), 0, 1)
    strand = lambda k: noise(np.stack([np.sin(PH) * 60 + 70, np.cos(PH) * 60 + 70, TH * 1.5 + k], -1).reshape(-1, 3), 1, 2).reshape(TH.shape)
    thick, layers = {'short': (.017, 5), 'buzz': (.0042, 3), 'tied': (.013, 3), 'bob': (.021, 3)}[style]
    hairw = np.zeros((1, len(BN))); hairw[0, BN.index('head')] = 1
    hv_, ht_, huv, hcol = [], [], [], []
    for l in range(layers):
        f = (l + 1) / layers
        o = thick * f * cover ** .5 * (1 + .30 * strand(l * .3) + (.35 * np.clip(1 - TH / 1.0, 0, 1) if style == 'short' else 0))
        P_ = S + D * (o + .0006)[..., None]
        if style == 'bob':
            # hang the lower part straight down as a curtain, open at the face
            tt = np.clip((TH - 1.30) / (maxth - 1.30), 0, 1)
            hang = tt * (np.clip((.62 - fr) / .25, 0, 1))
            ref = S[:, :, :] * 1.0
            i0 = int(np.argmin(np.abs(th - 1.30)))
            edge = P_[i0][None]
            drop = edge + np.stack([np.sin(PH) * .006, -tt * .155, np.zeros_like(tt) - .004 * tt], -1)
            P_ = P_ * (1 - (hang > 0)[..., None]) + drop * (hang > 0)[..., None]
            cov = np.where(hang > 0, 1 - np.clip((tt - .86) / .14, 0, 1) * (.6 + .5 * strand(l)), cover)
        else:
            cov = cover
        if style == 'tied':
            P_ = P_ + D * (.0016 * np.sin(PH * 34 + TH * 1.2))[..., None] * cover[..., None]
        tr, p, _ = grid_mesh(P_[:, ::-1])
        u = np.stack([PH[:, ::-1] / (2 * np.pi) * 6 + l * .37, TH / 1.4 + l * .13], -1).reshape(-1, 2)
        a = (cov * (1.0 if l == 0 else 1.05 - .55 * f))[:, ::-1].reshape(-1)
        ht_.append(tr + sum(len(x) for x in hv_)); hv_.append(p); huv.append(u)
        g = c['grey'] * np.clip(.6 + .9 * noise(p, 60, 2), 0, 1)
        side_grey = np.clip(1 - (p[:, 1] - eyeL[1]) / .07, .25, 1) * g
        cc = np.array(c['haircol'])[None] * (1 - side_grey[:, None]) + np.array([.40, .39, .37]) * side_grey[:, None]
        cc = cc ** 2.2 * (.4 + .6 * f)
        hcol.append(np.c_[cc, a])
    if style == 'tied':
        bc = hc2 + np.array([0, .015, -.128])
        a_, b_ = np.meshgrid(np.linspace(0, np.pi, 14), np.linspace(0, 2 * np.pi, 25), indexing='ij')
        d = np.stack([np.sin(a_) * np.cos(b_), np.sin(a_) * np.sin(b_), -np.cos(a_)], -1)
        P_ = bc + d * [.036, .034, .028] * (1 + .06 * np.sin(b_ * 3 + a_ * 7))[..., None]
        tr, p, u = grid_mesh(P_, uvrep=(4, 1))
        if (vertex_normals(p, tr) * (p - bc)).sum() < 0:
            tr = tr[:, ::-1]
        ht_.append(tr + sum(len(x) for x in hv_)); hv_.append(p); huv.append(u); hcol.append(np.c_[np.tile(np.array(c['haircol']) ** 2.2, (len(p), 1)), np.ones(len(p))])
    p, tr = np.concatenate(hv_), np.concatenate(ht_)
    col = np.concatenate(hcol)
    tr = tr[(col[:, 3][tr] > .02).any(1)]
    w = np.repeat(hairw, len(p), 0)
    pp = skin_pts(p, w, M, t)
    nh = vertex_normals(pp, tr)
    ctr2 = M[BN.index('head')] @ hc2 + t[BN.index('head')]
    if (nh * (pp - ctr2)).sum() < 0:
        tr = tr[:, ::-1]; nh = -nh
    parts.append(dict(node='hair', mat='hair', pos=pp, nrm=nh, uv=np.concatenate(huv), w=w @ TO_RT, tris=tr, col=col))

    # --- ambient occlusion per vertex (each outfit is occluded only by what is worn with it)
    rng = np.random.default_rng(1)
    outfits = ('knit', 'suit', 'hood')

    def ao(targets, occluders, rays=72, maxd=.30):
        occ = trimesh.util.concatenate([trimesh.Trimesh(q['pos'], q['tris'], process=False) for q in occluders if not q.get('collar')])
        for q in targets:
            n_ = q['nrm']; u = normalize(np.cross(n_, [.31, .8, .52])); b = np.cross(n_, u)
            acc = np.zeros(len(n_))
            for _ in range(rays):
                r1, r2 = rng.random(len(n_)), rng.random(len(n_)) * 2 * np.pi
                d = n_ * np.sqrt(1 - r1)[:, None] + (u * np.cos(r2)[:, None] + b * np.sin(r2)[:, None]) * np.sqrt(r1)[:, None]
                o = q['pos'] + n_ * .0035
                loc, ri, _ = occ.ray.intersects_location(o, d, multiple_hits=False)
                h_ = np.zeros(len(n_)); h_[ri] = np.clip(1 - np.linalg.norm(loc - o[ri], axis=1) / maxd, 0, 1) ** .6
                acc += h_
            q['ao'] = 1 - acc / rays
    base = [q for q in parts if q['node'] in ('skin', 'legs')]
    ao([q for q in parts if q['node'] in ('skin', 'eyes', 'legs')], base + [q for q in parts if q['node'] == 'knit'])
    for o in outfits:
        mine = [q for q in parts if q['node'] == o]
        ao(mine, base + mine)
    for q in parts:
        a = q.get('ao')
        if a is None:
            continue
        a = np.clip(a, 0, 1) ** (1.15 if q['node'] != 'skin' else .8)
        if q['node'] == 'skin':
            q['col'] = q['col'] * np.stack([a ** .75, a ** 1.05, a ** 1.05], 1)
        elif q['node'] == 'eyes':
            q['col'] = q['col'] * np.clip(a * .55 + .52, 0, 1)[:, None]
        else:
            q['col'] = q['col'] * (.28 + .72 * a)[:, None]

    # --- write
    g = Glb()
    joints = []
    rp = {n_: posed[h_] + off for n_, _, h_, _ in RUNTIME}
    for n_, par, h_, _ in RUNTIME:
        joints.append(g.node(name=n_, translation=(rp[n_] - (rp[par] if par else 0)).tolist()))
        if par:
            g.j['nodes'][RB.index(par)].setdefault('children', []).append(joints[-1])
    ibm = np.tile(np.eye(4), (len(RB), 1, 1))
    for i, n_ in enumerate(RB):
        ibm[i, 3, :3] = -rp[n_]     # column-major translation
    g.j['skins'] = [{'joints': joints, 'inverseBindMatrices': g.acc(ibm.reshape(-1, 16), 'MAT4', 5126), 'skeleton': 0}]
    roots = [0]
    tot = 0
    for nd in dict.fromkeys(q['node'] for q in parts):
        prims = []
        mats = dict.fromkeys((q['mat']) for q in parts if q['node'] == nd)
        for mt in mats:
            qs = [q for q in parts if q['node'] == nd and q['mat'] == mt]
            n_ = np.cumsum([0] + [len(q['pos']) for q in qs])
            cat = lambda k: np.concatenate([q[k] for q in qs])
            w = cat('w'); idx = np.argsort(-w, 1)[:, :4]; wt = np.take_along_axis(w, idx, 1); wt /= wt.sum(1, keepdims=True)
            col = cat('col')
            at = {'POSITION': g.acc(cat('pos') + off, 'VEC3', 5126, True), 'NORMAL': g.acc(cat('nrm'), 'VEC3', 5126),
                  'TEXCOORD_0': g.acc(np.c_[cat('uv')[:, 0], 1 - cat('uv')[:, 1]], 'VEC2', 5126),
                  'JOINTS_0': g.acc(idx, 'VEC4', 5121), 'WEIGHTS_0': g.acc(wt, 'VEC4', 5126),
                  'COLOR_0': g.acc(col, 'VEC4' if col.shape[1] == 4 else 'VEC3', 5126)}
            tr = np.concatenate([q['tris'] + a for q, a in zip(qs, n_)])
            tot += len(tr)
            pr = {'attributes': at, 'indices': g.acc(tr.reshape(-1, 1), 'SCALAR', 5125), 'material': g.material(mt)}
            if 'morphs' in qs[0]:
                pr['targets'] = [{'POSITION': g.acc(m_, 'VEC3', 5126, True)} for m_ in qs[0]['morphs'].values()]
            prims.append(pr)
        mesh = {'name': nd, 'primitives': prims}
        if nd == 'skin':
            mesh['extras'] = {'targetNames': list(MORPHS)}; mesh['weights'] = [0] * len(MORPHS)
        g.j['meshes'].append(mesh)
        roots.append(g.node(name=nd, mesh=len(g.j['meshes']) - 1, skin=0))
    g.j['scenes'][0]['nodes'] = roots
    g.save(f'{out}/{name}.glb')
    eye = (rp['eyeL'] + rp['eyeR']) / 2
    print(f'  tris {tot}  eye {eye.round(3).tolist()}  wristL {rp["handL"].round(3).tolist()} wristR {rp["handR"].round(3).tolist()} hip {rp["thighL"].round(3).tolist()}')


def hair_texture(path, size=512):
    """Tileable strand streaks: rgb = tone, alpha = strand coverage."""
    rng = np.random.default_rng(4)
    tone, al = np.zeros((size, size)), np.zeros((size, size))
    for freq, amp in ((1, .45), (3, .3), (8, .25)):
        rows = np.linspace(0, 1, size)[:, None]
        a = gaussian_filter(rng.random((8, size)), (0, 1.6 / freq ** .5), mode='wrap')
        a = (a - a.min()) / (a.max() - a.min())
        i = rows[:, 0] * 8
        i0, f = i.astype(int) % 8, (i % 1)[:, None]
        f = f * f * (3 - 2 * f)
        tone += amp * (a[i0] * (1 - f) + a[(i0 + 1) % 8] * f)
        al += amp * (a[(i0 + 3) % 8] * (1 - f) + a[(i0 + 4) % 8] * f)
    tone = np.clip((tone - .5) * 2.2 + .62, .12, 1); al = np.clip((al - .5) * 2.0 + .72, 0, 1)
    save_tex(np.dstack([tone, tone, tone, al]), path, quality=80)


os.makedirs(OUT, exist_ok=True)
hair_texture(f'{OUT}/hair.webp')
for n_, c_ in BODIES.items():
    if not ONLY or n_ in ONLY:
        build(n_, c_)
