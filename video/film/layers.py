"""Takes the supplied screenshot apart into depth layers (page, spider, key), and finds the training dot in the calibration clip.
usage: layers.py <assets> <film>"""
import sys, json, subprocess, numpy as np
from PIL import Image, ImageFilter
from scipy import ndimage as nd
a, film = sys.argv[1:3]
im = Image.open(a + '/supplied/thailand-heatmap.webp').convert('RGB'); px = np.asarray(im).astype(float)
def fill(img, mask):  # smooth page colour from around the hole
    o = img.copy(); w = (~mask).astype(float)
    acc = np.zeros_like(o); ws = np.zeros(mask.shape)
    for s in (6, 14, 30, 60, 120):
        ww = nd.gaussian_filter(w, s) + 1e-6; e = np.stack([nd.gaussian_filter(o[..., c] * w, s) / ww for c in range(3)], -1); k = np.clip(ww * 3, 0, 1) ** 2 * (1 - ws) ; acc += e * k[..., None]; ws += k
    r = acc / np.maximum(ws, 1e-6)[..., None]; o[mask] = r[mask]; return o
# Spider: what is darker or more saturated than the smooth light page behind it.
x, y, w, h = 0, 780, 220, 225; crop = px[y:y + h, x:x + w]
bgc = nd.median_filter(crop, (45, 45, 1)); bgc = np.maximum(bgc, nd.maximum_filter(crop, (25, 25, 1)) * .97)
diff = np.abs(crop - bgc).max(-1); core = diff > 38; core = nd.binary_closing(core, iterations=2); lab, n = nd.label(core, np.ones((3, 3))); sizes = nd.sum(core, lab, range(1, n + 1)); core = np.isin(lab, 1 + np.where(sizes > 60)[0])
soft = nd.gaussian_filter(nd.binary_dilation(core, iterations=1).astype(float), .8); rgba = np.dstack([crop, soft * 255]).clip(0, 255).astype('uint8'); Image.fromarray(rgba).save(a + '/stills/thailand-spider.png')
bg = px.copy(); m = np.zeros(px.shape[:2], bool); m[y:y + h, x:x + w] = nd.binary_dilation(core, iterations=9); bg = fill(bg, m)
kx, ky, kw, kh = 218, 943, 616, 52; m2 = np.zeros_like(m); m2[ky - 12:ky + kh + 10, kx - 8:kx + kw + 10] = True; bg = fill(bg, m2)
Image.fromarray(px[ky:ky + kh, kx:kx + kw].astype('uint8')).save(a + '/stills/thailand-key.png'); Image.fromarray(bg.clip(0, 255).astype('uint8')).save(a + '/stills/thailand-bg.webp', quality=92); im.save(a + '/stills/thailand.webp', quality=92)
raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', a + '/clips/calibrate.mp4', '-vf', 'scale=320:180,format=gray', '-f', 'rawvideo', '-'], capture_output=True).stdout; f = np.frombuffer(raw, 'uint8').reshape(-1, 180, 320).astype(float); f = f[:, :160].copy() if False else f.copy(); f[:, 165:] = 0
out = []
for g in f: v = g.max() > 90; j = nd.center_of_mass(np.where(g > 90, g, 0)) if v else (90, 160); out.append([round((j[1] + .5) / 320, 4), round((j[0] + .5) / 180, 4), int(v)])
json.dump(out, open(film + '/dots.json', 'w')); print(len(out), 'frames', out[::40])
