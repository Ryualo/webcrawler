/** The sample site SPIDAR is filmed on. The articles were written for the film. */
import http from 'node:http';
import fs from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const font = (p) => fs.readFileSync(require.resolve(p));
const sans = font('@fontsource-variable/instrument-sans/files/instrument-sans-latin-wght-normal.woff2');
const css = `@font-face{font-family:S;src:url(/sans.woff2);font-weight:400 700}body{margin:0;background:#fbfaf7;color:#23272b;font:18.5px/1.68 Georgia,'Liberation Serif',serif}header{position:sticky;top:0;background:#fbfaf7ee;border-bottom:1px solid #e4e0d6;font:600 14px S;padding:15px 40px;display:flex;gap:26px;z-index:5}header a{color:#5c646b;text-decoration:none;font-weight:500}header b{margin-right:auto;letter-spacing:.01em}main{max-width:680px;margin:0 auto;padding:46px 20px 46vh}h1{font:700 44px/1.12 S;letter-spacing:-.02em;margin:0 0 10px}h2{font:650 24px/1.3 S;margin:38px 0 8px;letter-spacing:-.01em}p{margin:0 0 17px}.by{font:14px S;color:#7b838a;margin-bottom:26px}main a{color:#1f6f9c}`;
const PAGES = {
  '/orb-webs': ['How a spider builds its web', 'An orb web looks finished in an instant. It is really an hour of careful engineering.', [
    ['', 'Most orb weavers build a new web every night, and the whole job takes between thirty minutes and an hour. By morning the old web has lost its stickiness, so the spider eats it and recycles the protein into fresh silk.'],
    ['The bridge line', 'The first thread is the hardest. The spider lets out a fine line and waits for the wind to carry it across the gap. When the far end catches, it walks over the bridge and strengthens it with more silk.', 'From the middle of the bridge it drops down to make a letter Y. The centre of that Y becomes the hub of the web, and every other thread is measured from it.'],
    ['Spokes and spirals', 'Next come the radial threads, which run from the hub to the frame like the spokes of a wheel. They are not sticky, so the spider can use them as safe paths. It checks the gaps with its front legs and fills any space that is too wide.', 'A temporary spiral then holds the spokes in place. The spider works back along it, removes it, and lays the sticky capture spiral in its stead. Each droplet of glue on that spiral stretches with a struggling insect instead of snapping.'],
    ['Why the silk is so tough', 'Dragline silk has a tensile strength of about 1.1 gigapascals, close to that of good steel at roughly one sixth of the density. What makes it special is toughness: its folded protein chains unfold under load and soak up energy before anything breaks.', 'Read more about <a href="/silk">what silk is made of</a> or <a href="/bark-spider">the toughest silk of all</a>.'],
    ['Listening through the web', 'An orb weaver has poor eyesight. It feels its world through the threads instead. Small slits in its legs detect vibrations, and the spider can tell a trapped fly from a falling leaf by the rhythm alone. See <a href="/vibration">how spiders listen</a>.'],
    ['Webs in space', 'In 1973 two garden spiders named Arabella and Anita were taken to the Skylab space station. Their first webs were untidy, but within days Arabella built nearly normal ones. The thread was finer than on Earth, and its thickness varied more. More in <a href="/skylab">spiders on Skylab</a>.']
  ]],
  '/silk': ['What silk is made of', 'Spider silk starts as a liquid and becomes a solid in a fraction of a second.', [
    ['', 'Spider silk is a protein. It is stored as a liquid in glands and turns solid as the spider pulls it out through its spinnerets.', 'One spider can make up to seven kinds of silk. Dragline silk forms the frame and spokes of the web, while stretchy flagelliform silk forms the capture spiral.', 'An orb weaver needs about 50 minutes to build a new web and lay its sticky capture spiral.'],
    ['Strength', 'Dragline spider silk reaches a tensile strength of about 1.1 gigapascals in dry air. In humid air it shrinks by up to half its length, which engineers call supercontraction.', 'Spider silk is tough because its protein chains unfold under load and absorb energy.']]],
  '/bark-spider': ['The toughest silk of all', 'A small spider in Madagascar spans whole rivers.', [
    ['', 'Darwin’s bark spider builds webs across rivers in Madagascar, with bridge lines up to 25 metres long.', 'Dragline silk has a tensile strength of about 1.6 gigapascals here, far beyond that of good steel at roughly one sixth of the density. It is about twice as tough as the silk of other orb weavers.'],
    ['How it builds', 'The spider releases silk into the breeze until it catches on the far bank, then reinforces the bridge line for days before it hangs a web from it.']]],
  '/vibration': ['How spiders listen', 'A web is also an instrument.', [
    ['', 'Spiders sense vibrations of the web through slit organs in their legs. The radial threads carry the signal to the hub, where the spider waits.', 'An orb weaver needs about 30 minutes to build a new web and lay its sticky spiral, and it tests every thread on the way.', 'By plucking a thread and feeling the echo, an orb weaver can find a broken spoke or a trapped insect in the dark.'],
    ['Tuning', 'A spider can change the tension of its web, which changes how vibrations travel. A tighter web reacts to smaller prey.']]],
  '/skylab': ['Spiders on Skylab', 'Two garden spiders went to orbit in 1973.', [
    ['', 'Arabella and Anita flew to Skylab in July 1973 to test whether spiders can build webs without gravity. The idea came from a high school student, Judith Miles.', 'Arabella’s first web was untidy. After a few days her webs looked almost normal, although the silk was thinner than on Earth.']]]
};
const page = ([t, sub, secs], path) => `<!doctype html><html lang="en"><meta charset="utf-8"><title>${t}</title><style>${css}</style><header><b>Field Notes</b><a href="/orb-webs">Webs</a><a href="/silk">Silk</a><a href="/vibration">Senses</a></header><main><article><h1>${t}</h1><p class="by">${sub}</p>${secs.map(([h, ...p]) => (h ? `<h2>${h}</h2>` : '') + p.map((x) => `<p>${x}</p>`).join('')).join('')}</article></main></html>`;
export async function site() {
  const s = http.createServer((q, r) => {
    const p = new URL(q.url, 'http://x').pathname;
    if (p === '/sans.woff2') return r.end(sans);
    if (p === '/robots.txt') return r.end('User-agent: *\nAllow: /');
    if (!PAGES[p]) return (r.statusCode = 404), r.end();
    r.setHeader('content-type', 'text/html; charset=utf-8');
    r.end(page(PAGES[p], p));
  });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  return { port: s.address().port, url: 'http://fieldnotes.example', close: () => (s.closeAllConnections(), s.close()) };
}
