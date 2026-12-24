"""
Generates the chamber's textures and bakes its light.

    python3 tools/build_environment.py <raw characters dir> <public/textures> [textures|bake]

Everything here is synthesised; there are no third-party images. The bake writes one atlas:
  R = sqrt(irradiance from the fluorescent tube), G = sqrt(irradiance from the candles), B = grime.
At runtime the two light channels are scaled independently, so flicker costs nothing.
"""
import json
import os
import sys
import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter, gaussian_filter1d
from mh_common import Noise, normalize

RAW, OUT = sys.argv[1], sys.argv[2]
WHAT = sys.argv[3] if len(sys.argv) > 3 else 'all'
HERE = os.path.dirname(os.path.abspath(__file__))
LAY = json.load(open(f'{HERE}/../shared/room-layout.json'))
os.makedirs(OUT, exist_ok=True)


def save(a, name, q=86, size=None, lossless=False):
    im = Image.fromarray((np.clip(a, 0, 1) * 255 + .5).astype(np.uint8))
    if size:
        im = im.resize(size, Image.LANCZOS)
    im.save(f'{OUT}/{name}.webp', quality=q, method=6, lossless=lossless)


def pnoise(rng, shape, sigma):
    a = gaussian_filter(rng.standard_normal(shape), sigma, mode='wrap')
    return a / a.std()


def fractal(rng, n, sigmas, amps):
    return sum(a * pnoise(rng, (n, n), s) for s, a in zip(sigmas, amps))


def normal_from(h, k):
    gx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) * k
    gy = (np.roll(h, -1, 0) - np.roll(h, 1, 0)) * k
    return normalize(np.stack([-gx, gy, np.ones_like(h)], -1)) * .5 + .5


def pores(rng, n, count, rmin, rmax):
    h = np.zeros((n, n))
    for _ in range(count):
        r = rng.uniform(rmin, rmax) * rng.random() ** 1.5 + rmin
        x, y = rng.integers(0, n, 2)
        k = int(r * 2) + 2
        yy, xx = np.mgrid[-k:k + 1, -k:k + 1]
        d = np.clip(1 - np.hypot(xx, yy * rng.uniform(.8, 1.3)) / r, 0, 1) ** .5
        iy, ix = (y + yy) % n, (x + xx) % n
        h[iy, ix] = np.maximum(h[iy, ix], d)
    return h


def cracks(rng, n, count, steps):
    h = np.zeros((n, n))
    for _ in range(count):
        p, a = rng.random(2) * n, rng.random() * 2 * np.pi
        w, a0 = rng.uniform(.6, 1.3), 0
        a0 = a
        for i in range(int(steps * rng.uniform(.4, 1))):
            a += rng.normal(0, .17) + (a0 - a) * .035
            p = (p + [np.cos(a), np.sin(a)]) % n
            h[int(p[1]), int(p[0])] = max(h[int(p[1]), int(p[0])], w)
            if rng.random() < .004:
                a0 += rng.choice([-1, 1]) * .6
    return np.clip(gaussian_filter(h, .7, mode='wrap') * 2.4, 0, 1)


def concrete_wall():
    n, rng = 1024, np.random.default_rng(7)
    base = fractal(rng, n, [90, 32, 9, 2.2, .7], [.5, .45, .35, .3, .22])
    # board-formed: eight horizontal boards with grain and raised seams
    y = np.arange(n)
    board = (y // 128)
    tone = rng.normal(0, 1, 8)[board][:, None]
    grain = gaussian_filter(rng.standard_normal((n, n)), (1.1, 60), mode='wrap'); grain /= grain.std()
    seam = np.exp(-((((y % 128) - 0.5 - 128 * ((y % 128) > 64)) / 2.2) ** 2))[:, None]
    seam = seam * (1 + .5 * gaussian_filter1d(rng.standard_normal((n, n)), 14, axis=1, mode='wrap') * 6)
    pr = pores(rng, n, 1500, 1.2, 6)
    cr = cracks(rng, n, 5, 700)
    ties = np.zeros((n, n))
    for cy in (192, 704):
        for cx in (256, 768):
            yy, xx = np.ogrid[:n, :n]
            d = np.hypot(yy - cy, xx - cx)
            ties = np.maximum(ties, np.clip((13 - d) / 3, 0, 1)); base += .5 * np.exp(-((d - 16) / 3) ** 2)
    alb = .50 + .040 * base + .030 * tone + .022 * grain - .10 * np.clip(seam, 0, 1) - .24 * pr - .30 * cr - .32 * ties
    h = .30 * base + .22 * grain + 1.3 * seam - 2.6 * pr - 2.2 * cr - 6 * ties
    save(alb, 'wall_a', 84); save(normal_from(h, .55), 'wall_n', 82)


def concrete_floor():
    n, rng = 1024, np.random.default_rng(19)
    base = fractal(rng, n, [120, 40, 12, 3, .8], [.7, .55, .4, .25, .2])
    pr = pores(rng, n, 500, 1, 4)
    cr = cracks(rng, n, 9, 1100)
    scr = np.zeros((n, n))
    for _ in range(150):
        p, a = rng.random(2) * n, rng.normal(.4, .7); L = rng.integers(30, 240); amp = rng.uniform(.2, 1)
        for i in range(L):
            q = (p + np.array([np.cos(a), np.sin(a)]) * i) % n
            scr[int(q[1]), int(q[0])] = amp
    scr = gaussian_filter(scr, .6, mode='wrap')
    alb = .40 + .055 * base - .22 * pr - .26 * cr + .10 * scr
    h = .35 * base - 2.2 * pr - 2.6 * cr - .8 * scr
    save(alb, 'floor_a', 84); save(normal_from(h, .5), 'floor_n', 82)


def wood():
    w, hgt, rng = 1024, 1024, np.random.default_rng(31)
    planks = 5
    alb, hh, rough = np.zeros((hgt, w, 3)), np.zeros((hgt, w)), np.zeros((hgt, w))
    N = Noise(8)
    pw = w / planks
    xs, ys = np.meshgrid(np.arange(w), np.arange(hgt))
    pi = np.minimum((xs / pw).astype(int), planks - 1)
    off = rng.random(planks) * 40
    u, v = (xs / pw - pi), ys / hgt
    P = np.stack([u * 2.2 + off[pi], v * 2.0 + off[pi] * .3, off[pi]], -1).reshape(-1, 3)
    warp = N(P * [1, 1.3, 1], 1, 3).reshape(hgt, w)
    ring = (u + off[pi] * 3 + warp * .55 + .25 * np.sin(v * 3 + off[pi])) * 11
    ring = .5 + .5 * np.sin(ring * 2 * np.pi)
    fib = N(np.stack([xs * .55, ys * .011, pi * 3.0], -1).reshape(-1, 3), 1, 3).reshape(hgt, w)
    gap = np.exp(-((np.minimum(u, 1 - u) * pw) / 1.7) ** 2)
    scr = np.zeros((hgt, w))
    for _ in range(260):
        p, a = rng.random(2) * [w, hgt], rng.normal(1.3, .8); L = int(rng.exponential(90)) + 12; k = rng.uniform(.2, 1)
        for i in range(L):
            q = p + np.array([np.cos(a + i * .001), np.sin(a + i * .001)]) * i
            if 0 <= q[0] < w and 0 <= q[1] < hgt:
                scr[int(q[1]), int(q[0])] = k
    scr = gaussian_filter(scr, .65)
    stain = np.zeros((hgt, w))
    for cx, cy, r in ((.3, .62, 52), (.72, .3, 47), (.36, .66, 50)):
        d = np.hypot(xs - cx * w, (ys - cy * hgt) * 1.0)
        stain += np.exp(-((d - r) / 2.6) ** 2) * np.clip(.6 + N(np.stack([xs / 40, ys / 40, xs * 0 + cx * 9], -1).reshape(-1, 3), 1).reshape(hgt, w), 0, 1)
    dark, light = np.array([.125, .075, .045]), np.array([.36, .235, .145])
    t = np.clip(.45 + .30 * (ring - .5) + .35 * fib + rng.normal(0, .12, planks)[pi], 0, 1)
    wear = np.clip(gaussian_filter(rng.standard_normal((hgt, w)), 60) * 60 * .5 + .4, 0, 1)
    alb = dark + (light - dark) * t[..., None]
    alb *= (1 - .75 * gap - .30 * np.clip(stain, 0, 1))[..., None]
    alb += (scr * .16)[..., None] * np.array([1, .8, .6])
    hh = .8 * fib + .35 * ring - 7 * gap - 2.2 * scr
    rough = .52 + .18 * (1 - wear) - .10 * ring * .5 + .3 * scr + .3 * gap - .12 * np.clip(stain, 0, 1)
    save(alb, 'wood_a', 86); save(normal_from(hh, .38), 'wood_n', 82); save(rough, 'wood_r', 75, (512, 512))


def metal():
    n, rng = 512, np.random.default_rng(41)
    base = fractal(rng, n, [50, 14, 3, .8], [.7, .6, .35, .2])
    rust = np.clip(fractal(rng, n, [34, 9, 2], [.8, .5, .4]) - .75, 0, 1)
    scr = np.zeros((n, n))
    for _ in range(200):
        p, a = rng.random(2) * n, rng.random() * np.pi
        for i in range(rng.integers(8, 90)):
            q = (p + np.array([np.cos(a), np.sin(a)]) * i) % n
            scr[int(q[1]), int(q[0])] = 1
    scr = gaussian_filter(scr, .55, mode='wrap')
    alb = (.62 + .05 * base + .16 * scr)[..., None] * np.ones(3)
    alb = alb * (1 - rust[..., None]) + np.array([.34, .17, .09]) * rust[..., None]
    rough = .45 + .08 * base + .45 * rust - .12 * scr
    # glTF-style packing: G = roughness, B = metalness
    save(alb, 'metal_a', 84); save(np.stack([rough * 0 + 1, rough, 1 - rust * .9], -1), 'metal_rm', 82)
    save(normal_from(.5 * base + 1.6 * rust - 1.2 * scr, .3), 'metal_n', 82)


def fabrics():
    n = 256
    y, x = np.mgrid[0:n, 0:n] / n
    rng = np.random.default_rng(5)
    # knit: chevron stitches
    c, r = 10, 14
    u, v = (x * c) % 1, (y * r)
    side = np.abs(u - .5) * 2
    st = ((v + side * .9) % 1)
    knit = np.sin(st * np.pi) ** .7 * np.sin(np.clip(((u * 2) % 1), 0, 1) * np.pi) ** .6
    knit = knit + .08 * pnoise(rng, (n, n), 1)
    save(normal_from(gaussian_filter(knit, 1, mode='wrap'), 2.6), 'knit_n', 84)
    k = 32
    a, b = np.sin(x * k * 2 * np.pi) * .5 + .5, np.sin(y * k * 2 * np.pi) * .5 + .5
    tw = np.sin((x * k + y * k) * 2 * np.pi) * .5 + .5
    weave = tw * .7 + a * b * .5 + .10 * pnoise(rng, (n, n), .8) + .2 * pnoise(rng, (n, n), (1, 9))
    save(normal_from(weave, .8), 'weave_n', 84)


def bake():
    import trimesh
    import struct
    rng = np.random.default_rng(2)
    W, Ln, H = LAY['room']['w'], LAY['room']['l'], LAY['room']['h']
    hw, hl = W / 2, Ln / 2
    quads = []  # id, origin (corner), u axis, v axis, usize, vsize ; normal = u x v

    def q(o, u, v, us, vs, kind):
        quads.append(dict(o=np.array(o, float), u=np.array(u, float), v=np.array(v, float), us=us, vs=vs, kind=kind))
    q([-hw, 0, hl], [1, 0, 0], [0, 0, -1], W, Ln, 'floor')
    q([-hw, H, -hl], [1, 0, 0], [0, 0, 1], W, Ln, 'ceiling')
    q([-hw, 0, -hl], [1, 0, 0], [0, 1, 0], W, H, 'wall')
    q([hw, 0, hl], [-1, 0, 0], [0, 1, 0], W, H, 'wall')
    q([-hw, 0, hl], [0, 0, -1], [0, 1, 0], Ln, H, 'wall')
    q([hw, 0, -hl], [0, 0, 1], [0, 1, 0], Ln, H, 'wall')
    B = LAY['beams']
    for z in B['z']:
        y0 = H - B['d']; h2 = B['w'] / 2
        q([-hw, y0, z - h2], [1, 0, 0], [0, 0, 1], W, B['w'], 'ceiling')
        q([hw, y0, z - h2], [-1, 0, 0], [0, 1, 0], W, B['d'], 'ceiling')
        q([-hw, y0, z + h2], [1, 0, 0], [0, 1, 0], W, B['d'], 'ceiling')
    # shelf-pack atlas
    AW, AH, D = LAY['atlas']['w'], LAY['atlas']['h'], LAY['atlas']['density']
    pad, x, y, row = 3, 3, 3, 0
    for i in sorted(range(len(quads)), key=lambda i: -quads[i]['vs']):
        k = quads[i]; w_, h_ = int(round(k['us'] * D)), int(round(k['vs'] * D))
        if x + w_ + pad > AW:
            x, y, row = pad, y + row + 2 * pad, 0
        k['rect'] = (x, y, w_, h_); x += w_ + 2 * pad; row = max(row, h_)
        assert y + h_ + pad <= AH, 'atlas overflow'

    meshes = []
    box = lambda c, s, r=0: trimesh.creation.box(extents=s, transform=trimesh.transformations.translation_matrix(c) @ trimesh.transformations.rotation_matrix(r, [0, 1, 0]))
    t = LAY['table']
    meshes.append(box([0, t['top'] - t['thick'] / 2, 0], [t['w'], t['thick'], t['l']]))
    for sx in (-1, 1):
        for sz in (-1, 1):
            meshes.append(box([sx * (t['w'] / 2 - .06), t['top'] / 2 - .03, sz * (t['l'] / 2 - .07)], [.05, t['top'] - .06, .05]))

    def chair(x, z, r):
        T = trimesh.transformations.translation_matrix([x, 0, z]) @ trimesh.transformations.rotation_matrix(r, [0, 1, 0])
        ms = [box([0, .43, .03], [.42, .03, .42]), box([0, .80, -.20], [.40, .22, .025])]
        ms += [box([sx * .19, .21 if sz > 0 else .45, .03 + sz * .19 - (.04 if sz < 0 else 0)], [.03, .42 if sz > 0 else .9, .03]) for sx in (-1, 1) for sz in (-1, 1)]
        for m in ms:
            m.apply_transform(T)
        return ms
    sz = LAY['seatZ']
    meshes += chair(0, sz, np.pi) + chair(0, -sz, 0)
    e = LAY['emptyChair']; meshes += chair(e['x'], e['z'], e['rot'])
    v_ = LAY['vent']; meshes.append(box([v_['x'], v_['y'], v_['z']], [v_['w'], v_['h'], v_['l']]))
    s_ = LAY['shelf']
    for k in range(4):
        meshes.append(box([s_['x'], .12 + k * .56, s_['z']], [s_['w'], .03, s_['d']]))
    meshes.append(box([s_['x'] - .3, .86, s_['z']], [.5, .3, .3])); meshes.append(box([s_['x'] + .4, .28, s_['z']], [.45, .28, .3]))
    for sx in (-1, 1):
        meshes.append(box([s_['x'] + sx * s_['w'] / 2, s_['h'] / 2, s_['z']], [.03, s_['h'], s_['d']]))
    c = LAY['cabinet']; meshes.append(box([c['x'], c['y'] + c['h'] / 2, c['z']], [c['w'], c['h'], c['d']]))
    for c in LAY['crates']:
        meshes.append(box([c['x'], c.get('y', 0) + c['h'] / 2, c['z']], [c['w'], c['h'], c['d']], c['rot']))
    d = LAY['door']; meshes.append(box([d['x'], d['h'] / 2, d['z'] + .03], [d['w'], d['h'], .07]))
    # both seated players, from the raw glb
    g = trimesh.load(f'{RAW}/archivist/archivist.glb', process=False)
    for name, r, z in (('p0', np.pi, sz), ('p1', 0, -sz)):
        for gn, m in g.geometry.items():
            if any(k in gn for k in ('skin', 'knit', 'legs')):
                m2 = trimesh.Trimesh(m.vertices, m.faces, process=False)
                m2.apply_transform(trimesh.transformations.translation_matrix([0, 0, z]) @ trimesh.transformations.rotation_matrix(r, [0, 1, 0]))
                meshes.append(m2)
    lp = LAY['lamp']
    hood = box([0, lp['y'] + .05, 0], [lp['w'], .05, lp['l']])
    props = trimesh.util.concatenate(meshes)
    occl = trimesh.util.concatenate([props, hood] + [box([0, H - B['d'] / 2, z], [W, B['d'], B['w']]) for z in B['z']])
    ray = occl.ray

    P, N_, ids = [], [], []
    for i, k in enumerate(quads):
        w_, h_ = k['rect'][2:]
        U, V = np.meshgrid((np.arange(w_) + .5) / w_ * k['us'], (np.arange(h_) + .5) / h_ * k['vs'])
        P.append(k['o'] + U.reshape(-1, 1) * k['u'] + V.reshape(-1, 1) * k['v'])
        k['n'] = np.cross(k['u'], k['v']); N_.append(np.tile(k['n'], (w_ * h_, 1))); ids.append(np.full(w_ * h_, i))
    P, N_, ids = np.concatenate(P), np.concatenate(N_), np.concatenate(ids)
    print('texels', len(P), 'normals', [(k['kind'], k['n'].tolist()) for k in quads][:6])
    start = np.cumsum([0] + [k['rect'][2] * k['rect'][3] for k in quads])

    def visible(o, tgt):
        d_ = tgt - o; L = np.linalg.norm(d_, axis=1); d_ /= L[:, None]
        loc, ri, _ = ray.intersects_location(o + d_ * .004, d_, multiple_hits=False)
        t_ = np.full(len(o), np.inf); t_[ri] = np.linalg.norm(loc - o[ri], axis=1)
        return d_, L, t_ > L - .01

    def direct(p, n, fl_s=20, ca_s=6):
        fl, ca = np.zeros(len(p)), np.zeros(len(p))
        for i in range(fl_s):
            x = np.stack([(rng.random(len(p)) - .5) * lp['w'] * .8, np.full(len(p), lp['y'] - .005), (rng.random(len(p)) + i) / fl_s * lp['l'] - lp['l'] / 2], 1)
            d_, L, vis = visible(p, x)
            cs, cl = np.clip((d_ * n).sum(1), 0, 1), d_[:, 1]
            fl += vis * cs * np.where(cl > 0, .25 + .75 * np.clip(cl, 0, 1), 0) / L ** 2
        k = LAY['candles']
        for i in range(ca_s):
            s1 = 1 if i % 2 else -1
            x = np.array([-s1 * k['x'], k['y'], s1 * k['z']]) + (rng.random((len(p), 3)) - .5) * [.18, .03, .18]
            d_, L, vis = visible(p, x)
            ca += vis * np.clip((d_ * n).sum(1), 0, 1) / L ** 2
        return np.stack([fl / fl_s, ca / ca_s], 1)

    alb = np.array([{'floor': .30, 'ceiling': .42, 'wall': .42}[quads[i]['kind']] for i in range(len(quads))])
    # the tube also leaks a little light up through the slotted hood
    D0 = direct(P, N_)
    up = np.clip((np.array([0, lp['y'] + .1, 0]) - P), None, None); Lu = np.linalg.norm(up, axis=1)
    D0[:, 0] += .10 * np.clip((up / Lu[:, None] * N_).sum(1), 0, 1) / Lu ** 2 * (P[:, 1] > lp['y'] + .02)
    qo, qu, qv = (np.array([k[a] for k in quads]) for a in 'ouv')

    def lookup(rad, o, d_):
        """Radiosity seen from o along d_ for rays that reach the shell (analytic box hit)."""
        t_ = np.full((len(o), len(quads)), np.inf); uvs = []
        for i, k in enumerate(quads):
            dn = d_ @ k['n']; tt = ((k['o'] - o) @ k['n']) / np.where(np.abs(dn) < 1e-9, 1e-9, dn)
            h_ = o + d_ * tt[:, None] - k['o']; u, v = h_ @ k['u'] / k['us'], h_ @ k['v'] / k['vs']
            ok = (dn < 0) & (tt > 1e-3) & (u >= 0) & (u <= 1) & (v >= 0) & (v <= 1)
            t_[:, i] = np.where(ok, tt, np.inf); uvs.append((u, v))
        i = t_.argmin(1); tm = t_[np.arange(len(o)), i]
        u, v = (np.stack([x[j] for x in uvs], 1)[np.arange(len(o)), i] for j in (0, 1))
        ws, hs = np.array([k['rect'][2] for k in quads])[i], np.array([k['rect'][3] for k in quads])[i]
        tx = start[i] + np.clip((v * hs).astype(int), 0, hs - 1) * ws + np.clip((u * ws).astype(int), 0, ws - 1)
        return rad[tx] * alb[i][:, None], tm
    irr = D0.copy(); bounce = np.zeros_like(D0)
    for it, rays in enumerate((24, 40)):
        acc = np.zeros_like(D0)
        a_ = normalize(np.cross(N_, [.31, .8, .52])); b_ = np.cross(N_, a_)
        for r in range(rays):
            r1, r2 = (rng.random(len(P)) + r) / rays, rng.random(len(P)) * 2 * np.pi
            d_ = N_ * np.sqrt(1 - r1)[:, None] + (a_ * np.cos(r2)[:, None] + b_ * np.sin(r2)[:, None]) * np.sqrt(r1)[:, None]
            rad, tm = lookup(irr, P, d_)
            loc, ri, _ = ray.intersects_location(P + d_ * .004, d_, multiple_hits=False)
            tp = np.full(len(P), np.inf); tp[ri] = np.linalg.norm(loc - P[ri], axis=1)
            hit = tp < tm - .01
            # props return a dim average instead of a full shade
            rad[hit] = .10 * irr.mean(0)
            acc += rad
        bounce = acc / rays; irr = D0 + bounce
        print('bounce', it, irr.mean(0).round(3), irr.max(0).round(3))

    N3 = Noise(77)
    atlas = np.zeros((AH, AW, 3))
    out = []
    scale = np.array([np.percentile(irr[:, 0], 99.7), np.percentile(irr[:, 1], 99.5)])
    for i, k in enumerate(quads):
        x, y, w_, h_ = k['rect']; sl = slice(start[i], start[i + 1])
        L = irr[sl].reshape(h_, w_, 2)
        L = np.stack([gaussian_filter(L[..., c_], 1.15, mode='nearest') for c_ in (0, 1)], -1)
        p = P[sl]
        # grime: corner dirt, damp rising from the floor, streaks below the ceiling and vent
        def edge(a, b, r): return np.exp(-np.minimum(np.abs(p[:, a] - b), np.abs(p[:, a] + b)) / r)
        n1 = N3(p + 11, 1.1, 5)
        g_ = 1 - .10 * n1
        if k['kind'] == 'wall':
            streak = np.clip(N3(p * [7, .35, 7] + 3, 1, 3) * 1.3 - .1, 0, 1) * np.clip((p[:, 1] - .2) / 2.4, 0, 1)
            damp = np.clip(1 - (p[:, 1] + .22 * N3(p, 1.7, 4)) / .62, 0, 1)
            g_ = g_ - .30 * streak - .38 * damp ** .8 - .26 * np.exp(-(H - p[:, 1]) / .13)
            ax = 2 if abs(k['n'][0]) > .5 else 0
            g_ -= .28 * edge(ax, hl if ax == 2 else hw, .11)
        elif k['kind'] == 'floor':
            pud = np.clip((N3(p * [1, 0, 1] + 4, .85, 4) - .08) * 4, 0, 1)
            g_ = g_ - .30 * edge(0, hw, .16) - .30 * edge(2, hl, .16) - .34 * pud
        else:
            g_ = g_ - .30 * edge(0, hw, .16) - .30 * edge(2, hl, .16) - .22 * np.clip(N3(p + 31, .9, 4) * 2.2, 0, 1)
        img = np.dstack([np.sqrt(np.clip(L[..., 0] / scale[0], 0, 1)), np.sqrt(np.clip(L[..., 1] / scale[1], 0, 1)), np.clip(g_, 0, 1).reshape(h_, w_)])
        # row 0 of the image is v = 0; pad edges so bilinear and mips do not bleed
        atlas[y - pad:y + h_ + pad, x - pad:x + w_ + pad] = np.pad(img, ((pad, pad), (pad, pad), (0, 0)), mode='edge')
        out.append(dict(kind=k['kind'], o=k['o'].tolist(), u=k['u'].tolist(), v=k['v'].tolist(), us=k['us'], vs=k['vs'],
                        rect=[x / AW, y / AH, w_ / AW, h_ / AH]))
    save(atlas, 'lightmap', 100, lossless=True)
    json.dump(dict(scale=scale.round(4).tolist(), quads=out), open(f'{HERE}/../src/environments/lightmap.json', 'w'), indent=1)
    Image.fromarray((np.clip(atlas, 0, 1) * 255).astype(np.uint8)).save(os.environ.get('PREVIEW', '/dev/null'), 'PNG')


if WHAT in ('all', 'textures'):
    concrete_wall(); concrete_floor(); wood(); metal(); fabrics()
if WHAT in ('all', 'bake'):
    bake()
