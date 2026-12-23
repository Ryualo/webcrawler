/**
 * Films the real extension for the intro. Every still and clip is what SPIDAR
 * itself showed; the AI answers come from the free 2B model on this computer.
 *   node video/set/shoot.mjs <profile with the model> <output folder> [parts]
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { command, launch, until, wait } from '../../tests/browser/lib.mjs';
import { site } from './site.mjs';

const [profile, out, only] = process.argv.slice(2), web = await site(), want = (p) => !only || only.split(',').includes(p);
fs.mkdirSync(out, { recursive: true });
const x = await launch({ profile, scale: 2, args: [`--host-resolver-rules=MAP fieldnotes.example 127.0.0.1:${web.port}`, '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--window-size=1280,720', ...(process.env.FACE ? [`--use-file-for-fake-video-capture=${process.env.FACE}`] : [])] });
const still = (p, n) => p.screenshot({ path: path.join(out, `${n}.png`) }).then(() => console.log('still', n));
/** Records what the page shows, with true timing, at 30 frames a second. */
async function clip(p, name, act) {
  const dir = path.join(out, `.${name}`), cdp = await x.ctx.newCDPSession(p), t = [];
  fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir);
  let on = true;
  cdp.on('Page.screencastFrame', (f) => { if (!on) return; const i = t.length; t.push(f.metadata.timestamp); fs.writeFileSync(path.join(dir, `${i}.jpg`), Buffer.from(f.data, 'base64')); void cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => 0); });
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 92 });
  try { await act(); } finally { on = false; await cdp.send('Page.stopScreencast'); await cdp.detach(); }
  fs.writeFileSync(path.join(dir, 'l.txt'), t.map((s, i) => `file ${i}.jpg\nduration ${Math.max(0.001, (t[i + 1] ?? s + 0.1) - s).toFixed(4)}`).join('\n'));
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'concat', '-i', path.join(dir, 'l.txt'), '-vf', 'fps=30,scale=1920:1080:flags=lanczos', '-c:v', 'libx264', '-crf', '14', '-preset', 'fast', '-pix_fmt', 'yuv420p', path.join(out, `${name}.mp4`)]);
  fs.rmSync(dir, { recursive: true });
  console.log('clip', name, (t.at(-1) - t[0]).toFixed(1) + ' s', t.length, 'frames');
}
const part = async (n, f) => { if (!want(n)) return; try { await f(); } catch (e) { console.log('FAILED', n, e.message.slice(0, 300)); } };
const open = async (u) => { const p = await x.ctx.newPage(); await p.setViewportSize({ width: 1280, height: 720 }); await p.goto(web.url + u); await p.locator('.spider-hit').waitFor({ state: 'attached' }); await wait(900); return p; };
const slow = async (p, to, ms) => p.evaluate(([to, ms]) => new Promise((ok) => { const a = scrollY, t0 = performance.now(), f = (t) => { const k = Math.min(1, (t - t0) / ms), e = k * k * (3 - 2 * k); scrollTo(0, a + (to - a) * e); k < 1 ? requestAnimationFrame(f) : ok(); }; requestAnimationFrame(f); }), [to, ms]);
const answered = (p, ms = 170_000) => until('answer', async () => /on this device|Put in simple words by/.test(await p.locator('.panel').innerText()) && !(await p.getByLabel('Stop answer').count()), ms);
await x.app.setViewportSize({ width: 1280, height: 720 });
console.log((await x.rpc('device.status')).models.map((m) => `${m.id}:${m.state || m.status}`).join(' '));

await part('walk', async () => {
  const p = await open('/orb-webs');
  await still(p, 'page');
  await clip(p, 'menu', async () => { await wait(500); await p.locator('.spider-hit').click({ force: true }); await wait(1800); });
  await still(p, 'menu');
  await p.keyboard.press('Escape'); await p.mouse.click(1200, 400); await wait(300);
  await clip(p, 'walk', async () => { await command(x.app, p, 'read'); await wait(13_000); });
  await still(p, 'walk');
  await p.getByRole('button', { name: 'Show summary' }).click({ timeout: 4000 }).catch(() => 0);
  await clip(p, 'summary', async () => { await until('summary', async () => (await p.getByRole('button', { name: 'Read again' }).count()) && /Put in simple words by/.test(await p.locator('.panel').innerText()), 200_000); await wait(800); });
  await still(p, 'summary'); console.log((await p.locator('.panel').innerText()).slice(0, 1500));
  await p.close();
});
await part('explain', async () => {
  const p = await open('/orb-webs'), panel = p.locator('.panel');
  await p.evaluate(() => { const e = [...document.querySelectorAll('p')].find((x) => /tensile strength/.test(x.textContent)); scrollTo(0, e.getBoundingClientRect().top + scrollY - 260); const r = document.createRange(); r.selectNodeContents(e); getSelection().removeAllRanges(); getSelection().addRange(r); document.dispatchEvent(new Event('selectionchange')); e.dispatchEvent(new PointerEvent('pointerup', { bubbles: true })); });
  await p.locator('.selbar').waitFor(); await wait(400); await still(p, 'selection');
  await p.locator('.selbar').getByRole('button', { name: 'Explain' }).click();
  for (const l of ['Simple', 'Detailed', 'Technical', 'Steps', 'Example']) {
    await panel.getByRole('button', { name: l, exact: true }).click(); await wait(500);
    await until(l, async () => new RegExp(`${l}\\. .*on this device`).test(await panel.locator('article').first().innerText()) && !(await p.getByLabel('Stop answer').count()), 120_000);
    await wait(300); await panel.evaluate((e) => e.querySelectorAll('*').forEach((n) => (n.scrollTop = 0))); await still(p, 'explain-' + l.toLowerCase()); console.log(l, (await panel.locator('article').first().innerText()).slice(0, 700));
  }
  await p.close();
});
await part('ask', async () => {
  const p = await open('/orb-webs'), panel = p.locator('.panel');
  await command(x.app, p, 'open', 'ask'); const box = panel.getByRole('textbox', { name: 'Question' }); await wait(600);
  await clip(p, 'ask', async () => { await wait(300); await box.pressSequentially('Why does a spider eat its own web?', { delay: 45 }); await wait(250); await box.press('Enter'); await answered(p); await wait(700); });
  await still(p, 'ask'); console.log((await panel.innerText()).slice(0, 900));
  const b = panel.getByRole('button', { name: 'How a spider builds its web' }).last();
  await clip(p, 'cite', async () => { await wait(300); await b.click({ timeout: 3000 }).catch((e) => console.log('no cite', e.message.slice(0, 80))); await wait(5000); });
  await still(p, 'cite');
  await p.close();
});
await part('missed', async () => {
  const p = await open('/orb-webs');
  await wait(9000); await slow(p, 3200, 2600); await wait(600);
  await command(x.app, p, 'missed').catch(() => 0);
  if (!(await p.locator('.panel').count())) { await p.locator('.spider-hit').click({ force: true }); await wait(500); await p.getByText('What did I miss?').click(); }
  await wait(1200); await still(p, 'missed-panel'); console.log((await p.locator('.panel').innerText()).slice(0, 900));
  await clip(p, 'missed', async () => { await p.getByRole('button', { name: /Take me/ }).click(); await wait(9000); });
  await still(p, 'missed');
  await p.close();
});
await part('follow', async () => {
  const p = await open('/orb-webs');
  await p.locator('.spider-hit').click({ force: true }); await wait(400); await p.getByText('Follow along').click();
  await clip(p, 'follow', async () => { await wait(500); await slow(p, 700, 3500); await wait(1500); await slow(p, 1300, 3000); await wait(2500); });
  await p.close();
});
await part('memory', async () => {
  await x.rpc('memory.clear');
  // Saves the articles' own passages the way the Save button does.
  for (const u of ['/orb-webs', '/silk', '/bark-spider', '/vibration', '/skylab']) {
    const p = await open(u), n = await p.locator('main p:not(.by)').count();
    for (let i = 0; i < n; i++) {
      await p.evaluate((i) => { const e = document.querySelectorAll('main p:not(.by)')[i]; e.scrollIntoView({ block: 'center' }); const r = document.createRange(); r.selectNodeContents(e); getSelection().removeAllRanges(); getSelection().addRange(r); e.dispatchEvent(new PointerEvent('pointerup', { bubbles: true })); }, i);
      await p.locator('.selbar').getByRole('button', { name: 'Save' }).click({ timeout: 4000 }).catch((e) => console.log('save', u, i, e.message.slice(0, 60)));
      await wait(500);
      if (u === '/silk' && i === 2) await still(p, 'saved');
      if (/conflict/i.test(await p.locator('.toast').innerText({ timeout: 300 }).catch(() => ''))) { await still(p, 'conflict'); console.log('conflict:', await p.locator('.toast').innerText()); }
    }
    if (u === '/bark-spider') { await wait(2500); await still(p, 'nudge'); await command(x.app, p, 'open', 'notes'); await wait(1500); await still(p, 'suggestions'); }
    await p.close();
  }
  await x.app.bringToFront(); await x.app.goto(x.app.url().split('#')[0] + '#notes'); await wait(500);
  const v = await x.rpc('memory.view'); console.log('neurons', v.neurons.length, 'edges', v.neurons.reduce((n, a) => n + (a.synapseEdges?.length || 0), 0));
  await clip(x.app, 'memory', async () => { await x.app.goto(x.app.url().split('#')[0] + '#memory'); await wait(5500); });
  await still(x.app, 'memory');
  const pair = v.neurons.find((n) => n.synapseEdges?.some((e) => e.relation === 'contradicts')); console.log('contradiction', pair?.title);
});
await part('research', async () => {
  for (const j of await x.rpc('research.list')) await x.rpc('research.delete', { id: j.id });
  await x.app.bringToFront(); await x.app.goto(x.app.url().split('#')[0] + '#research'); await wait(700);
  const nb = x.app.getByRole('button', { name: /New/ }); if (await nb.count()) await nb.first().click();
  await clip(x.app, 'research-start', async () => { await x.app.locator('textarea').first().pressSequentially('How long does an orb weaver need to build a new web?', { delay: 40 }); await x.app.locator('textarea').nth(1).fill(web.url + '/orb-webs'); await wait(700); await x.app.getByRole('button', { name: 'Start research' }).click(); await wait(7000); });
  await until('done', async () => /Done/.test(await x.app.locator('.content').innerText()), 200_000); await wait(800);
  await still(x.app, 'research'); await x.app.screenshot({ path: path.join(out, 'research-full.png'), fullPage: true }); console.log((await x.app.locator('.content').innerText()).slice(0, 2600));
  await x.app.getByRole('button', { name: 'Save to notes' }).click(); await wait(500);
  await x.app.getByRole('button', { name: 'Sources', exact: true }).click(); await wait(400); await still(x.app, 'research-sources');
  await x.app.getByRole('button', { name: 'Insights', exact: true }).click(); await wait(400); await still(x.app, 'research-insights');
});
await part('app', async () => {
  await x.app.bringToFront(); const base = x.app.url().split('#')[0];
  for (const v of ['read', 'notes', 'chats', 'outline', 'attention', 'camera', 'settings']) { await x.app.goto(`${base}#${v}`); await wait(900); await still(x.app, 'app-' + v); }
  await x.app.locator('#models').scrollIntoViewIfNeeded(); await x.app.evaluate(() => document.querySelector('#models').scrollIntoView()); await wait(300); await still(x.app, 'app-providers');
  const o = await x.ctx.newPage(); await o.setViewportSize({ width: 360, height: 480 }); await o.goto(base.replace('index', 'popup')); await wait(800); await still(o, 'popup'); await o.close();
});
await part('pages', async () => {
  for (const u of ['silk', 'bark-spider', 'vibration', 'skylab']) { const p = await open('/' + u); await still(p, 'page-' + u); await p.close(); }
  const p = await open('/orb-webs'); await p.screenshot({ path: path.join(out, 'page-tall.png'), fullPage: true, style: '#spidar-v2-root{display:none}' }); await p.close();
});
await part('camera', async () => {
  await x.app.bringToFront(); await x.app.goto(x.app.url().split('#')[0] + '#camera'); await wait(600);
  await x.app.getByRole('button', { name: /Turn on|Start/ }).first().click(); await wait(5000);
// The browser's recorder distorts full-screen pages, so this one is taken picture by picture.
  await x.app.getByRole('button', { name: /Calibrate|Train/ }).click(); await wait(900); // past the camera picture, which is never filmed
  const dir = path.join(out, '.calibrate'), t = []; fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir);
  for (const end = Date.now() + 16_000; Date.now() < end;) { t.push(Date.now() / 1000); await x.app.screenshot({ path: path.join(dir, `${t.length - 1}.jpg`), type: 'jpeg', quality: 92 }); }
  fs.writeFileSync(path.join(dir, 'l.txt'), t.map((v, i) => `file ${i}.jpg\nduration ${((t[i + 1] ?? v + 0.1) - v).toFixed(4)}`).join('\n'));
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'concat', '-i', path.join(dir, 'l.txt'), '-vf', 'fps=30,scale=1920:1080:flags=lanczos', '-c:v', 'libx264', '-crf', '14', '-pix_fmt', 'yuv420p', path.join(out, 'calibrate.mp4')]); console.log('calibrate', t.length, 'pictures');
  await still(x.app, 'calibrate'); await x.app.keyboard.press('Escape');
  await x.rpc('gaze.stop').catch(() => 0);
});
console.log('page errors', x.errors.slice(0, 5));
await x.close(); web.close();
