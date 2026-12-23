/**
 * The free model, for real: downloads one (533 MB) and has it answer in the page.
 * Needs the network, so it only runs with DEVICE_MODEL=1.
 */
import { check, command, launch, report, shot, site, until, wait } from './lib.mjs';
if (!process.env.DEVICE_MODEL) { console.log('Skipped: set DEVICE_MODEL=1 to download and run a model (533 MB).'); process.exit(0); }
const web = await site(), x = await launch();
try {
  const p = await x.ctx.newPage();
  await p.goto(web.url + '/');
  await p.locator('.spider-hit').waitFor({ state: 'attached' });
  await command(x.app, p, 'open', 'ask');
  const panel = p.locator('.panel');
  await panel.getByRole('textbox', { name: 'Question' }).fill('How strong were the artificial fibres in 2023, and why?');
  await panel.getByRole('textbox', { name: 'Question' }).press('Enter');
  await until('quotes from the page come first', async () => /70 percent/.test(await panel.innerText()));
  check('without a model, the page itself answers in quotes', true);
  await panel.getByText('Get written answers, free').waitFor();
  await panel.locator('li', { hasText: '0.8B' }).scrollIntoViewIfNeeded();
  await shot(p, 'ask-setup');
  await panel.locator('li', { hasText: '0.8B' }).getByRole('button', { name: 'Download' }).click();
  await until('progress shows', () => panel.getByRole('progressbar').count());
  await wait(1500); await shot(p, 'ask-download');
  const t0 = Date.now();
  await until('the waiting question is answered by the model', async () => /on this device/.test(await panel.innerText()) && !(await panel.getByLabel('Stop answer').count()), 200_000);
  await shot(p, 'ask-answer');
  const text = await panel.innerText();
  check('the model answers the waiting question by itself', /70\s?(percent|%)/.test(text), `${Math.round((Date.now() - t0) / 1000)} s with download`);
  check('the first answer replaced the quotes', !/The page says/.test(text));
  check('the answer points to the page', (await panel.getByRole('button', { name: /passage|source|recombinant/i }).count()) > 0, text.slice(-420).replace(/\s+/g, ' '));
  const words = (text.match(/[^.!?]{20,}[.!?]/g) || []).map((s) => s.trim());
  check('no sentence is repeated', new Set(words).size === words.length, words.length);
  // Stopping an answer must leave the model usable.
  const box = panel.getByRole('textbox', { name: 'Question' });
  await box.fill('Tell me everything about humidity and silk.'); await box.press('Enter');
  await panel.getByLabel('Stop answer').waitFor(); await wait(2500); await panel.getByLabel('Stop answer').click();
  await until('it stops', async () => !(await panel.getByLabel('Stop answer').count()));
  await box.fill('What is supercontraction?'); await box.press('Enter');
  await until('it answers again after a stop', async () => (await panel.getByText('on this device', { exact: false }).count()) >= 2 && !(await panel.getByLabel('Stop answer').count()), 60_000);
  check('the model answers again after being stopped', /length/.test((await panel.innerText()).split('What is supercontraction?').pop()), (await panel.innerText()).split('What is supercontraction?').pop().slice(0, 200));
  check('nothing about the question went to a provider', web.ai.length === 0);
  check('no page errors', !x.errors.length, x.errors.slice(0, 4));
} catch (e) { check('ran to the end', false, e.message); console.log(x.errors.slice(0, 6)); }
report();
await x.close(); web.close();
