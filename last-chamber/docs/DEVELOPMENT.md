# Development

## Setup

```bash
npm install
```

```bash
npm run dev
```

This creates the local D1 tables, then starts the Worker on port 8787 and Vite on 5173. Vite forwards `/api`, WebSockets included. Local data lives in `.wrangler/`; delete it to start clean.

To run exactly what gets deployed, with the built client served by the Worker on <http://localhost:8787>:

```bash
npm run preview
```

Two windows of the same browser can play each other, because the seat is kept per tab. History is kept per browser, so use two profiles to see both sides.

### Voice on a real phone

Browsers only allow the microphone on HTTPS or `localhost`. Over a plain `http://192.168.x.x` address the game works and voice says the browser cannot use a microphone here. Either deploy, or put a tunnel in front of the local Worker (after `npm run preview`):

```bash
npx cloudflared tunnel --url http://localhost:8787
```

## Configuration

Nothing is required. Worker variables go in `.dev.vars` locally (copy `.dev.vars.example`) and in `vars` or secrets when deployed.

| Worker variable | Meaning |
|---|---|
| `STUN_URLS` | Comma separated. Default: Cloudflare and Google public STUN |
| `TURN_KEY_ID`, `TURN_KEY_API_TOKEN` | Cloudflare Realtime TURN; credentials are minted per player |
| `TURN_URLS` + `TURN_SECRET` | coturn with `use-auth-secret`; short-lived credentials |
| `TURN_URLS` + `TURN_USERNAME` + `TURN_CREDENTIAL` | Static TURN credentials |
| `AUDIO_RELAY` | `off` disables the WebSocket audio fallback |
| `ALLOWED_ORIGINS` | Other origins that may use the API, comma separated |
| `PACE` | Multiplies all phase lengths, turn timer included. For tests |
| `RATE_SCALE` | Multiplies HTTP rate limits. For tests |

| Client build variable | Meaning |
|---|---|
| `VITE_API_BASE` | Worker origin, when the client is hosted somewhere else |

## Scripts

| | |
|---|---|
| `npm run dev` | Worker and client with hot reload |
| `npm run preview` | Production build served by the local Worker |
| `npm run build` | Type-check and build to `dist/` |
| `npm run typecheck` | Client and server |
| `npm test` | Rules engine and shared logic |
| `npm run test:network` | Real WebSocket clients against the real Worker in workerd |
| `npm run test:e2e` | Two separate Chromium sessions against the real Worker |
| `npm run test:all` | All of the above |
| `npm run assets -- <makehuman data>` | Regenerate models, textures and baked light |

## Tests

The network and browser tests start their own Worker with a temporary database, on ports 8791 and 8801 to 8804.

Browser tests need Chromium once:

```bash
npx playwright install chromium
```

Run some of the suites with `npm run test:e2e -- match voice` (`menu`, `match`, `voice`, `rooms`). Set `CHROMIUM_PATH` to use another Chromium. They use a fake microphone that beeps, and check that the beeps arrive as sound at the other browser. Without a GPU the 3D scene is drawn in software, so a full run takes several minutes. Screenshots go to `test-results/`.

## Diagnostics

In a browser console, `lastChamber.voice()` shows the voice route and levels, `lastChamber.perf` the frame rate and GPU memory, and `lastChamber.room()` the state this player was sent.
