"""Shared helpers for the character pipeline: mesh IO, noise, subdivision, clipping, GLB writing."""
import json
import struct
import numpy as np
from scipy.ndimage import map_coordinates


def load_obj(path):
    v, vt, groups, g = [], [], {}, None
    for l in open(path):
        if l.startswith('v '):
            v.append([float(x) for x in l.split()[1:4]])
        elif l.startswith('vt '):
            vt.append([float(x) for x in l.split()[1:3]])
        elif l.startswith('g '):
            g = l.split()[1]
        elif l.startswith('f '):
            groups.setdefault(g, []).append([[int(y) - 1 for y in x.split('/')[:2]] for x in l.split()[1:]])
    return np.array(v), np.array(vt), {k: np.array(f) for k, f in groups.items() if len({len(q) for q in f}) == 1}


def load_target(path, n):
    d = np.zeros((n, 3))
    for l in open(path):
        if l[0] in '#\n':
            continue
        p = l.split()
        if len(p) == 4:
            d[int(p[0])] = [float(x) for x in p[1:]]
    return d


class Noise:
    """Tileable-free 3D value noise with octaves."""
    def __init__(self, seed, n=48):
        self.g = np.random.default_rng(seed).random((n, n, n)) * 2 - 1
        self.n = n

    def __call__(self, p, freq=1.0, octaves=1, gain=0.5):
        out, a, tot = 0.0, 1.0, 0.0
        for _ in range(octaves):
            q = (np.asarray(p) * freq) % self.n
            out = out + a * map_coordinates(self.g, q.T, order=1, mode='grid-wrap')
            tot += a
            a *= gain
            freq *= 2.03
        return out / tot


def normalize(a):
    return a / np.maximum(np.linalg.norm(a, axis=-1, keepdims=True), 1e-9)


def vertex_normals(v, tris):
    n = np.zeros_like(v)
    fn = np.cross(v[tris[:, 1]] - v[tris[:, 0]], v[tris[:, 2]] - v[tris[:, 0]])
    for k in range(3):
        np.add.at(n, tris[:, k], fn)
    return normalize(n)


def quads_to_tris(q):
    return np.concatenate([q[:, [0, 1, 2]], q[:, [0, 2, 3]]])


def compact(faces, *arrays):
    ids, inv = np.unique(faces, return_inverse=True)
    return (inv.reshape(faces.shape), ids) + tuple(a[ids] for a in arrays)


def catmull_clark(quads, attrs, corner_uv):
    """One subdivision step. attrs: (n,k) smooth per-vertex data. corner_uv: (m,4,2) linear per-corner data."""
    n, m = len(attrs), len(quads)
    fpt = attrs[quads].mean(1)
    e = np.stack([quads, np.roll(quads, -1, 1)], -1).reshape(-1, 2)
    es = np.sort(e, 1)
    uniq, inv, cnt = np.unique(es, axis=0, return_inverse=True, return_counts=True)
    inv = inv.reshape(-1)
    fidx = np.repeat(np.arange(m), 4)
    ef = np.zeros((len(uniq), attrs.shape[1]))
    np.add.at(ef, inv, fpt[fidx])
    mid = attrs[uniq].mean(1)
    ept = np.where((cnt == 2)[:, None], (mid * 2 + ef) / 4, mid)
    val = np.bincount(quads.ravel(), minlength=n)[:, None]
    favg = np.zeros_like(attrs)
    np.add.at(favg, quads.ravel(), np.repeat(fpt, 4, 0))
    ravg, rc = np.zeros_like(attrs), np.zeros((n, 1))
    for k in range(2):
        np.add.at(ravg, uniq[:, k], mid)
        np.add.at(rc, uniq[:, k], 1)
    val = np.maximum(val, 1)
    new = (favg / val + 2 * ravg / np.maximum(rc, 1) + (val - 3) * attrs) / val
    b = cnt == 1
    bsum, bc = np.zeros_like(attrs), np.zeros((n, 1))
    for k in range(2):
        np.add.at(bsum, uniq[b, k], mid[b])
        np.add.at(bc, uniq[b, k], 1)
    isb = bc[:, 0] > 0
    new[isb] = (bsum[isb] / bc[isb] + attrs[isb]) / 2
    out = np.concatenate([new, ept, fpt])
    ei = inv.reshape(m, 4) + n
    fi = np.arange(m) + n + len(uniq)
    q = np.concatenate([np.stack([quads[:, k], ei[:, k], fi, ei[:, k - 1]], 1) for k in range(4)])
    um = (corner_uv + np.roll(corner_uv, -1, 1)) / 2
    uc = corner_uv.mean(1)
    uv = np.concatenate([np.stack([corner_uv[:, k], um[:, k], uc, um[:, k - 1]], 1) for k in range(4)])
    return q, out, uv


def clip(tris, attrs, f):
    """Keep the part of a triangle soup where f > 0; attrs interpolated along cut edges."""
    s = f[tris] > 0
    keep = [tris[s.all(1)]]
    extra, cache, base = [], {}, len(attrs)

    def cut(a, b):
        k = (min(a, b), max(a, b))
        if k not in cache:
            t = f[a] / (f[a] - f[b])
            cache[k] = base + len(extra)
            extra.append(attrs[a] * (1 - t) + attrs[b] * t)
        return cache[k]
    new = []
    for tri, si in zip(tris[s.any(1) & ~s.all(1)], s[s.any(1) & ~s.all(1)]):
        if si.sum() == 1:
            i = int(np.argmax(si)); a, b, c = tri[i], tri[(i + 1) % 3], tri[(i + 2) % 3]
            new.append([a, cut(a, b), cut(a, c)])
        else:
            i = int(np.argmin(si)); a, b, c = tri[i], tri[(i + 1) % 3], tri[(i + 2) % 3]
            p, q = cut(a, b), cut(a, c)
            new += [[p, b, c], [p, c, q]]
    if new:
        keep.append(np.array(new))
    return np.concatenate(keep), np.concatenate([attrs, np.array(extra)]) if extra else attrs


def boundary_edges(tris):
    e = np.concatenate([tris[:, [0, 1]], tris[:, [1, 2]], tris[:, [2, 0]]])
    _, inv, c = np.unique(np.sort(e, 1), axis=0, return_inverse=True, return_counts=True)
    return e[c[inv.reshape(-1)] == 1]


def laplacian(v, tris, it, lam=0.5, fixed=None):
    e = np.unique(np.sort(np.concatenate([tris[:, [0, 1]], tris[:, [1, 2]], tris[:, [2, 0]]]), 1), axis=0)
    deg = np.bincount(e.ravel(), minlength=len(v))[:, None]
    v = v.copy()
    for _ in range(it):
        s = np.zeros_like(v)
        np.add.at(s, e[:, 0], v[e[:, 1]])
        np.add.at(s, e[:, 1], v[e[:, 0]])
        t = v + lam * (s / np.maximum(deg, 1) - v)
        v = np.where(fixed[:, None], v, t) if fixed is not None else t
    return v


class Glb:
    def __init__(self):
        self.bin = bytearray()
        self.j = {'asset': {'version': '2.0', 'generator': 'last-chamber tools'}, 'scene': 0, 'scenes': [{'nodes': []}],
                  'nodes': [], 'meshes': [], 'accessors': [], 'bufferViews': [], 'buffers': [], 'materials': []}

    def acc(self, a, typ, ctype, mm=False):
        fmt = {5126: np.float32, 5123: np.uint16, 5125: np.uint32, 5121: np.uint8}[ctype]
        a = np.ascontiguousarray(a, dtype=fmt)
        while len(self.bin) % 4:
            self.bin.append(0)
        self.j['bufferViews'].append({'buffer': 0, 'byteOffset': len(self.bin), 'byteLength': a.nbytes})
        self.bin += a.tobytes()
        d = {'bufferView': len(self.j['bufferViews']) - 1, 'componentType': ctype, 'count': len(a), 'type': typ}
        if mm:
            d['min'], d['max'] = a.min(0).tolist(), a.max(0).tolist()
        self.j['accessors'].append(d)
        return len(self.j['accessors']) - 1

    def material(self, name):
        for i, m in enumerate(self.j['materials']):
            if m['name'] == name:
                return i
        self.j['materials'].append({'name': name})
        return len(self.j['materials']) - 1

    def node(self, **k):
        self.j['nodes'].append(k)
        return len(self.j['nodes']) - 1

    def save(self, path):
        while len(self.bin) % 4:
            self.bin.append(0)
        self.j['buffers'] = [{'byteLength': len(self.bin)}]
        js = json.dumps(self.j, separators=(',', ':')).encode()
        js += b' ' * (-len(js) % 4)
        with open(path, 'wb') as f:
            f.write(struct.pack('<III', 0x46546C67, 2, 28 + len(js) + len(self.bin)))
            f.write(struct.pack('<II', len(js), 0x4E4F534A) + js)
            f.write(struct.pack('<II', len(self.bin), 0x004E4942) + self.bin)
