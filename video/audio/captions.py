"""timing.json -> intro.vtt"""
import json, os, sys, textwrap
h = os.path.dirname(os.path.abspath(__file__)); f = lambda s: f"{int(s // 60):02}:{s % 60:06.3f}"
out = ['WEBVTT', '']
for l in json.load(open(h + '/timing.json'))['lines']:
    parts = textwrap.wrap(l['text'].replace('What did I miss finds', '“What did I miss?” finds').replace('heat map', 'heatmap'), 78); n = sum(map(len, parts)); t = l['at']
    for p in parts: d = (l['end'] - l['at']) * len(p) / n; out += [f"{f(t)} --> {f(t + d)}", p, '']; t += d
open(sys.argv[1], 'w').write('\n'.join(out))
