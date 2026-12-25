# Deployment

One Cloudflare Worker serves the client, the API and the WebSockets. Rooms are Durable Objects; match history is in D1. All of it fits the free plan for small use.

## First time

1. Log in.

   ```bash
   npx wrangler login
   ```

2. Create the database, and paste the `database_id` it prints into `wrangler.jsonc` in place of the zeros.

   ```bash
   npx wrangler d1 create last-chamber
   ```

3. Create its tables.

   ```bash
   npm run db:remote
   ```

4. Build and deploy.

   ```bash
   npm run deploy
   ```

Wrangler prints the address. Open it on two devices. For your own domain, add a route or custom domain to the Worker in the Cloudflare dashboard. After that, `npm run deploy` is all an update needs; players reconnect by themselves.

To do without match history, delete `d1_databases` from `wrangler.jsonc`. The game says history is not kept, and everything else works.

## Voice between strict networks (TURN)

STUN is set up already and is enough for most home connections. When two networks cannot reach each other, the game sends voice through the room's own WebSocket: this always works, at telephone quality and with more delay. For better sound in those cases, add a TURN server.

**Cloudflare Realtime.** Create a TURN key in the dashboard under Realtime, then:

```bash
npx wrangler secret put TURN_KEY_ID
```

```bash
npx wrangler secret put TURN_KEY_API_TOKEN
```

**Your own coturn.** Use `use-auth-secret` and `static-auth-secret` in `turnserver.conf`. Put `TURN_URLS` in `vars` in `wrangler.jsonc`, then:

```bash
npx wrangler secret put TURN_SECRET
```

Credentials are created on the server and only given to seated players. When a call goes through TURN, the voice status reads "Voice connected (relayed)"; through the WebSocket it reads "(fallback)".

## Client on Cloudflare Pages or another host

The Worker is the simplest home for the client, but the two can be split:

1. In `wrangler.jsonc`, set `"vars": { "ALLOWED_ORIGINS": "https://your-client.example" }` and deploy the Worker.
2. Build the client with the Worker's address and upload `dist/`.

   ```bash
   VITE_API_BASE=https://last-chamber.your-name.workers.dev npm run build
   ```

   ```bash
   npx wrangler pages deploy dist
   ```

`public/_headers` works on Pages as it is. On other hosts, copy its headers, and serve over HTTPS or the microphone will not open.

## Costs to know about

A room costs one Durable Object while people are connected. The audio fallback is the only heavy traffic: about 25 small messages a second in each direction, only while someone is talking. Set `AUDIO_RELAY` to `off` to rule it out.

## Checks after deploying

- `https://<address>/api/health` answers `{"ok":true}`
- Two devices on different networks can join, talk, and see "Voice connected"
- A third person with the link is told both chairs are taken
