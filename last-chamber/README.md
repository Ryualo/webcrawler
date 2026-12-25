# LAST CHAMBER

*Two enter. One leaves the table.*

A first-person psychological horror game for exactly two people, in the browser. You sit across a table from someone else in an underground concrete room. Between you is the Vessel, a ring of sealed omens. You are both told how many are marked. Nobody is told which.

There are no weapons and no gore. It is a game about odds, nerve, and whether you believe what the other person just said.

- Real-time 3D room, seen from your own chair; the other player is a seated, animated person who looks where they look and moves their mouth when they talk
- Live voice (WebRTC, push-to-talk by default) heard from across the table, with a relay when no direct route exists
- Private text chat and gestures
- Every result drawn on the server with secure randomness
- Pause, reconnect and resume after a refresh or a lost connection
- Desktop and mobile, four graphics presets, automatic quality

## Run it

Needs Node.js 22.18 or newer.

```bash
npm install
```

```bash
npm run dev
```

Open <http://localhost:5173> in two browser windows, or open the "Network" address from a phone. No accounts or keys are needed: the Worker, Durable Objects and D1 all run locally. Microphones need HTTPS or `localhost`; see [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) for testing voice on a phone.

## The rules

Each player has four candles. On your turn, choose:

| | |
|---|---|
| **Face it** | Open the next seal on yourself. Hollow: you gain one nerve (two at most). Marked: you lose a candle. |
| **Turn it** | Open the next seal on your opponent. Marked: they lose one candle, plus one per nerve you hold. Your nerve is spent either way. |
| **Listen** | Once a round, privately learn the seal *after* the next one, which is the one your opponent will have to decide about. Tell them, or lie. |

The turn passes after every seal. You have 45 seconds; run out and you face it. A round ends when no marked seals are left, and the next one has worse odds. The last candle never goes out together with others: it has to be taken alone. Lose it and you stay.

## Controls

| | Desktop | Phone and tablet |
|---|---|---|
| Look | Click the room and move the mouse, or drag | Drag |
| Choose | Buttons, or `1` `2` `3`, then `Enter` | Buttons |
| Talk | Hold `V` (can be changed) | Hold the talk button |
| Chat | `T` | Chat button |

## Documentation

- [Development](docs/DEVELOPMENT.md): local setup, configuration, tests
- [Deployment](docs/DEPLOYMENT.md): Cloudflare, TURN, hosting the client separately
- [Architecture](docs/ARCHITECTURE.md): how the parts fit, protocol, security
- [Assets](docs/ASSETS.md): where the models, textures and sounds come from
