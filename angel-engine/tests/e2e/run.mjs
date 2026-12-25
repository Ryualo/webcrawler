/**
 * Browser tests against the production build in dist/ (run `npm run build` first).
 *   npm run test:e2e                    all scenarios
 *   npm run test:e2e -- coach phone     only scenarios whose name contains one of the words
 * Needs Playwright with Chromium: `npm i --no-save playwright && npx playwright install chromium`.
 */
import { createReadStream, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { extname, join, normalize } from 'node:path'

const { chromium } = createRequire(import.meta.url)('playwright')
const shots = process.env.SHOTS
if (shots) mkdirSync(shots, { recursive: true })
if (!existsSync('dist/index.html')) throw new Error('dist/ is missing: run npm run build first')

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.woff': 'font/woff' }
/** Static hosting with or without the cross-origin isolation headers. */
const serve = (isolated) => new Promise((ok) => {
  const s = createServer((q, r) => {
    const f = join('dist', normalize(decodeURIComponent(q.url.split('?')[0])).replace(/^(\.\.[/\\])+/, '').replace(/\/$/, '/index.html'))
    if (!existsSync(f) || !statSync(f).isFile()) return r.writeHead(404).end()
    r.writeHead(200, { 'Content-Type': TYPES[extname(f)] ?? 'application/octet-stream', ...(isolated ? { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' } : {}) })
    createReadStream(f).pipe(r)
  }).listen(0, '127.0.0.1', () => ok({ url: `http://127.0.0.1:${s.address().port}/`, close: () => s.close() }))
})

const eq = (a, b, what) => { if (a !== b) throw new Error(`${what}: expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`) }
const ok = (v, what) => { if (!v) throw new Error(what) }
const wait = async (f, what, ms = 30_000) => {
  const end = Date.now() + ms
  for (;;) {
    const v = await f()
    if (v) return v
    if (Date.now() > end) throw new Error(`timed out: ${what}`)
    await new Promise((r) => setTimeout(r, 60))
  }
}
const at = (p, page) => p.goto(p.base + '#/' + page).then(() => p.waitForSelector('h1'))
const sq = (p, s) => p.locator(`.board [data-sq="${s}"]`).first()
const click = async (p, uci) => {
  await sq(p, uci.slice(0, 2)).click({ force: true })
  await sq(p, uci.slice(2, 4)).click({ force: true })
}
const drag = async (p, uci) => {
  const c = async (s) => { const b = await sq(p, s).boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2] }
  await p.mouse.move(...(await c(uci.slice(0, 2))))
  await p.mouse.down()
  await p.mouse.move(...(await c(uci.slice(2, 4))), { steps: 6 })
  await p.mouse.up()
}
const fen = (p) => p.locator('.board').first().getAttribute('data-fen')
const turn = async (p) => (await fen(p)).split(' ')[1]
const store = (p, name) => p.evaluate((n) => new Promise((ok, no) => {
  const o = indexedDB.open('angel-engine')
  o.onerror = () => no(o.error)
  o.onsuccess = () => { const q = o.result.transaction(n).objectStore(n).getAll(); q.onsuccess = () => { o.result.close(); ok(q.result) } }
}), name)
const button = (p, name) => p.getByRole('button', { name, exact: true })
const shot = (p, name) => shots && p.screenshot({ path: `${shots}/${name}.png`, fullPage: true })
const setLevel = (p, n) => p.locator('#level').fill(String(n))
const startFrom = async (p, position) => {
  await p.getByText('Search limits and start position').click()
  await p.locator('#fen').fill(position)
}
const noOverflow = async (p, what) => ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${what} scrolls sideways`)

const PGN = `[White "Paul Morphy"]\n[Black "Duke Karl / Count Isouard"]\n[Result "1-0"]\n[Date "1858.??.??"]\n\n1. e4 e5 2. Nf3 d6 3. d4 Bg4 4. dxe5 Bxf3 5. Qxf3 dxe5 6. Bc4 Nf6 7. Qb3 Qe7 8. Nc3 c6 9. Bg5 b5 10. Nxb5 cxb5 11. Bxb5+ Nbd7 12. O-O-O Rd8 13. Rxd7 Rxd7 14. Rd1 Qe6 15. Bxd7+ Nxd7 16. Qb8+ Nxb8 17. Rd8# 1-0`
const PAGES = ['dashboard', 'challenge', 'coach', 'analysis', 'training', 'openings', 'development', 'development/angel', 'settings']

const scenarios = {
  async 'every page opens'(p) {
    for (const r of PAGES) {
      await at(p, r)
      await noOverflow(p, r)
    }
    await at(p, 'dashboard')
    await p.getByRole('link', { name: 'Openings', exact: true }).click()
    await wait(async () => (await p.locator('h1').textContent()) === 'Openings', 'navigation')
  },
  async 'challenge: play, refresh, take back, finish, review'(p) {
    await at(p, 'challenge')
    await setLevel(p, 2)
    await button(p, 'Start game').click()
    await click(p, 'e2e4')
    await wait(async () => (await turn(p)) === 'w' && !(await fen(p)).endsWith('0 1'), 'the first reply')
    // Not every square is free after the reply, but these two moves are always possible or harmless.
    await drag(p, 'd2d4')
    await wait(async () => (await turn(p)) === 'w' && Number((await fen(p)).split(' ')[5]) === 3, 'the second reply')
    const before = await fen(p)
    // Illegal and out-of-reach moves change nothing.
    await click(p, 'a1a5')
    eq(await fen(p), before, 'position after an illegal move')
    await p.reload()
    await p.waitForSelector('.board')
    await wait(async () => (await fen(p)) === before, 'the game after a refresh')
    await button(p, 'Take back').click()
    await wait(async () => Number((await fen(p)).split(' ')[5]) === 2, 'take back')
    await shot(p, 'challenge-game')
    await button(p, 'Resign').click()
    await button(p, 'Resign this game').click()
    await p.getByText('You lost').waitFor()
    await wait(async () => (await store(p, 'games'))[0]?.reviews, 'the automatic review', 60_000)
    const g = (await store(p, 'games'))[0]
    eq(g.reviews.length, g.moves.length, 'reviewed moves')
    ok(g.opening?.name, 'the opening was named')
    await at(p, 'dashboard')
    await p.getByText('Lost against Angel').waitFor()
    await at(p, 'development')
    await p.getByRole('heading', { name: 'Accuracy by game' }).waitFor()
  },
  async 'challenge: play as Black, checkmate, promotion'(p) {
    await at(p, 'challenge')
    await button(p, 'Black').click()
    await setLevel(p, 1)
    await button(p, 'Start game').click()
    await wait(async () => (await turn(p)) === 'b', "White's first move")
    const a8 = await sq(p, 'h1').boundingBox()
    const h1 = await sq(p, 'a8').boundingBox()
    ok(a8.y < h1.y, 'the board is turned for Black')
    await button(p, 'Resign').click()
    await button(p, 'Resign this game').click()
    await button(p, 'New game').click()
    await startFrom(p, '8/P6k/8/8/8/8/5q2/K7 w - - 0 1')
    await button(p, 'Start game').click()
    await click(p, 'a7a8')
    await p.getByRole('dialog', { name: 'Choose promotion piece' }).waitFor()
    await shot(p, 'promotion')
    await button(p, 'knight').click()
    ok((await fen(p)).startsWith('N7'), 'promoted to a knight')
    await button(p, 'Resign').click()
    await button(p, 'Resign this game').click()
    await button(p, 'New game').click()
    await startFrom(p, '6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1')
    await button(p, 'Start game').click()
    await click(p, 'a1a8')
    await p.getByText('You won').waitFor()
    await p.getByText('By checkmate').waitFor()
  },
  async 'coach: judges, explains, asks'(p) {
    await at(p, 'coach')
    await setLevel(p, 3)
    await startFrom(p, 'r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 0 4')
    await button(p, 'Start coached game').click()
    await wait(() => button(p, 'Check my thinking').isEnabled(), 'the position study')
    await p.locator('#q-candidates').fill('O-O, Nxe5, d3')
    await p.locator('#q-threat').fill('nothing')
    await button(p, 'Check my thinking').click()
    await p.getByText(/Nxe5 (gives something away|is a serious mistake)/).waitFor({ timeout: 30_000 })
    await shot(p, 'coach-thinking')
    await click(p, 'f3e5')
    await p.locator('.verdict').waitFor({ timeout: 30_000 })
    const v = await p.locator('.verdict').textContent()
    ok(/Mistake|Blunder|Inaccuracy/.test(v), `Nxe5 was judged "${v}"`)
    await shot(p, 'coach-paused')
    // A refresh keeps the coach waiting at the same place.
    await p.waitForTimeout(200)
    await p.reload()
    await button(p, 'Show the answer').click()
    await p.getByText('Angel would play').waitFor()
    await button(p, 'Try another move').click()
    await click(p, 'e1g1')
    await wait(async () => /Best|Excellent|Good/.test((await p.locator('.verdict').textContent().catch(() => '')) ?? ''), 'praise for castling')
    await wait(async () => (await turn(p)) === 'w', "Angel's reply")
  },
  async 'analysis: import, explore, review, export'(p) {
    await at(p, 'analysis')
    await button(p, 'Import').click()
    await p.locator('#imp').fill('1. e4 e5 2. Ke3')
    await button(p, 'Import').last().click()
    await p.getByText(/not a legal move/).waitFor()
    await p.locator('#imp').fill(PGN)
    await button(p, 'Import').last().click()
    await p.getByText('Paul Morphy against').waitFor()
    await p.locator('.lines li').nth(2).waitFor()
    await button(p, 'End').click()
    await p.getByText('Checkmate.').waitFor()
    for (let i = 0; i < 3; i++) await button(p, 'Back').click()
    await wait(async () => /#2/.test((await p.locator('.lines').textContent().catch(() => '')) ?? ''), 'mate in two in the engine lines')
    await click(p, 'b3b7')
    await button(p, 'Undo change').click()
    await button(p, 'Redo change').click()
    await button(p, 'Undo change').click()
    await button(p, 'Flip board').click()
    await button(p, 'Flip board').click()
    await button(p, 'Review main line').click()
    await p.getByText(/Accuracy: White/).waitFor({ timeout: 90_000 })
    await button(p, 'Write review into notes').click()
    await shot(p, 'analysis')
    await button(p, 'I played White').click()
    await wait(async () => (await store(p, 'games')).length === 1, 'the adopted game')
    await button(p, 'Export').click()
    const pgn = await p.locator('#expgn').inputValue()
    ok(pgn.includes('Rd8#') && /\{/.test(pgn), 'the export has moves and notes')
    await button(p, 'Close').click()
    await button(p, 'Import').click()
    await p.locator('#imp').fill('4k3/8/8/8/8/8/4P3/4K3 w - - 0 1')
    await button(p, 'Import').last().click()
    await wait(async () => (await fen(p)).startsWith('4k3/8'), 'the FEN position')
  },
  async 'training: solve, miss, repeat'(p) {
    await at(p, 'training')
    const all = await store(p, 'exercises')
    ok(all.length >= 40, `${all.length} starter exercises`)
    const current = async () => { const f = await fen(p); return all.find((e) => e.fen.split(' ').slice(0, 4).join(' ') === f.split(' ').slice(0, 4).join(' ')) }
    let e = await current()
    await button(p, 'Hint').click()
    await p.getByText(e.hints[0]).waitFor()
    for (let i = 0; i < e.depth; i++) {
      await wait(async () => (await turn(p)) === e.fen.split(' ')[1], 'the next step')
      await click(p, i ? e.line[i * 2] : e.accept[0])
      if (e.accept[0][4] && !i) await button(p, { q: 'queen', r: 'rook', b: 'bishop', n: 'knight' }[e.accept[0][4]]).click()
    }
    await p.getByText('Correct.').waitFor()
    await shot(p, 'training')
    await button(p, 'Next exercise').click()
    e = await current()
    await button(p, 'Show solution').click()
    await p.getByText('Solution:').waitFor()
    const tries = await wait(async () => { const a = await store(p, 'attempts'); return a.length === 2 && a }, 'two attempts')
    eq(tries.map((t) => t.correct).join(), 'true,false', 'recorded results')
    for (const t of await p.locator('.seg[aria-label=Theme] button').all()) {
      await t.click()
      await p.locator('.board').waitFor({ timeout: 3000 })
    }
  },
  async 'openings: explore, search, save'(p) {
    await at(p, 'openings')
    await p.getByRole('button', { name: 'e4', exact: true }).click()
    await p.getByRole('button', { name: 'c5', exact: true }).click()
    await p.getByRole('heading', { name: 'Sicilian Defense' }).waitFor()
    await p.locator('#find').fill('najdorf english')
    await p.getByRole('button', { name: /Najdorf.*English/ }).first().click()
    await p.getByRole('heading', { name: /Najdorf/ }).waitFor()
    await button(p, 'Add to repertoire').click()
    await wait(async () => (await store(p, 'repertoire')).length === 1, 'the saved line')
    await p.waitForTimeout(800)
    await shot(p, 'openings')
    await p.locator('#find').fill('ruy lopez')
    await p.getByRole('button', { name: 'Ruy Lopez', exact: true }).click()
    await p.getByRole('heading', { name: 'Ruy Lopez', exact: true }).waitFor()
    await button(p, 'Add to repertoire').click()
    await p.locator('li').filter({ hasText: 'Bb5' }).getByRole('button', { name: 'Practise' }).click()
    await click(p, 'd2d4')
    await p.getByText('Your line continues e4.').waitFor()
    for (const [m, n] of [['e2e4', 2], ['g1f3', 3], ['f1b5', 0]]) {
      await click(p, m)
      if (n) await wait(async () => { const f = (await fen(p)).split(' '); return f[1] === 'w' && Number(f[5]) === n }, `the reply to ${m}`)
    }
    await p.getByText('You missed 1 of 3 moves.').waitFor()
  },
  async 'settings: themes, export, reset, import'(p) {
    await at(p, 'settings')
    await button(p, 'Walnut').click()
    await p.locator('.board.theme-walnut').waitFor()
    await p.reload()
    await p.locator('.board.theme-walnut').waitFor()
    const [d] = await Promise.all([p.waitForEvent('download'), button(p, 'Export profile').click()])
    const file = await d.path()
    eq(JSON.parse(readFileSync(file, 'utf8')).format, 'angel-profile', 'export format')
    await button(p, 'Delete all data').click()
    await button(p, 'Delete everything').click()
    await p.locator('.board.theme-patina').waitFor()
    await p.locator('#imp').setInputFiles({ name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from('{"format":"x"}') })
    await button(p, 'Replace my data').click()
    await p.getByText('not an Angel profile').waitFor()
    await p.locator('#imp').setInputFiles({ name: 'good.json', mimeType: 'application/json', buffer: readFileSync(file) })
    await button(p, 'Replace my data').click()
    await p.locator('.board.theme-walnut').waitFor()
    for (const t of ['Low', 'High', 'Automatic']) await button(p, t).click()
  },
  async 'engine lab: self-play, tuning, weights'(p) {
    await at(p, 'development/angel')
    await p.locator('#lg').fill('40')
    await p.locator('#ln').fill('300')
    await p.locator('#lp').fill('5')
    await button(p, 'Start training').click()
    // Either outcome is legitimate; what matters is that the run finishes and says which it was.
    await p.getByText(/left unchanged|measurably stronger|are weaker|margin of error/).waitFor({ timeout: 90_000 })
    await shot(p, 'engine-lab')
    if (await button(p, 'Save these weights').isVisible()) {
      await button(p, 'Save these weights').click()
      eq((await wait(async () => { const w = await store(p, 'weights'); return w.length && w }, 'saved weights'))[0].games, 10, 'match games')
    }
    const file = { mimeType: 'text/plain', name: 'mine.weights' }
    await p.locator('#wfile').setInputFiles({ ...file, buffer: Buffer.from('not weights') })
    await p.locator('.t-blunder').waitFor()
    await p.locator('#wfile').setInputFiles({ ...file, buffer: readFileSync('engine-native/src/eval/shipped.weights') })
    const mine = p.locator('li').filter({ hasText: 'Loaded from a file' })
    await mine.getByRole('button', { name: 'Use' }).click()
    await mine.getByRole('button', { name: 'In use' }).waitFor()
    await at(p, 'analysis')
    await p.locator('.lines li').first().waitFor()
  },
  async 'phone: layout and touch'(p) {
    await p.setViewportSize({ width: 375, height: 740 })
    for (const r of PAGES) {
      await at(p, r)
      await p.waitForTimeout(150)
      await noOverflow(p, r)
      await shot(p, `phone-${r.replace('/', '-')}`)
    }
    await at(p, 'challenge')
    await setLevel(p, 1)
    await button(p, 'Start game').click()
    const c = async (s) => { const b = await sq(p, s).boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2] }
    await p.touchscreen.tap(...(await c('g1')))
    await p.touchscreen.tap(...(await c('f3')))
    await wait(async () => Number((await fen(p)).split(' ')[5]) === 2, 'a reply on the phone')
    await shot(p, 'phone-game')
  },
  async 'plain hosting: no shared memory'(p) {
    eq(await p.evaluate(() => crossOriginIsolated), false, 'isolation')
    await at(p, 'analysis')
    await p.locator('.lines li').first().waitFor()
    // Moving on has to interrupt the running analysis every time.
    for (const m of ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1b5']) {
      await click(p, m)
      await wait(async () => (await p.locator('.lines li').count()) > 0, `analysis after ${m}`, 10_000)
    }
    await at(p, 'challenge')
    await button(p, 'Start game').click()
    await click(p, 'd2d4')
    await wait(async () => Number((await fen(p)).split(' ')[5]) === 2, 'a reply')
  },
}

const only = process.argv.slice(2)
const names = Object.keys(scenarios).filter((n) => !only.length || only.some((o) => n.includes(o)))
const [iso, plain] = await Promise.all([serve(true), serve(false)])
const browser = await chromium.launch()
let failed = 0
for (const name of names) {
  // A fresh context per scenario: empty database, nothing shared.
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 }, hasTouch: name.startsWith('phone') })
  const p = await ctx.newPage()
  p.setDefaultTimeout(15_000)
  const problems = []
  p.on('console', (m) => m.type() === 'error' && problems.push(m.text()))
  p.on('pageerror', (e) => problems.push(e.message))
  p.base = (name.startsWith('plain') ? plain : iso).url
  const t = Date.now()
  try {
    await p.goto(p.base)
    await p.waitForSelector('h1')
    await scenarios[name](p)
    if (problems.length) throw new Error(`errors in the console: ${problems.join(' | ')}`)
    console.log(`ok    ${name} (${((Date.now() - t) / 1000).toFixed(1)} s)`)
  } catch (e) {
    failed++
    console.log(`FAIL  ${name}\n      ${String(e.message ?? e).split('\n').slice(0, 6).join('\n      ')}${problems.length ? `\n      console: ${problems.join(' | ')}` : ''}`)
    await shot(p, `fail-${name.replace(/\W+/g, '-')}`).catch?.(() => {})
  }
  await ctx.close()
}
await browser.close()
iso.close()
plain.close()
console.log(`${names.length - failed} of ${names.length} scenarios passed`)
process.exit(failed ? 1 : 0)
