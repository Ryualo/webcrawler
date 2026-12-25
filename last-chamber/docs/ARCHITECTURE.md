# Architecture

```
browser A ──WebSocket──┐                      ┌──WebSocket── browser B
                       Worker ─ Room (Durable Object) ─ D1
browser A ═════════════ WebRTC audio ══════════════════════ browser B
```

| Path | Holds |
|---|---|
| `shared/` | Rules, protocol types, wardrobe, room measurements, and the deterministic mood timeline. Used by both sides |
| `server/game-engine/` | The match as a pure state machine, and secure randomness |
| `server/rooms/` | The Room object: seats, sockets, timers, persistence |
| `server/security/` | Tokens, message validation, rate limits |
| `server/signaling/` | ICE server list and TURN credentials |
| `server/history/` | D1 match records |
| `src/networking/` | HTTP, the socket and its reconnection, the clock, gaze sharing |
| `src/stores/` | React state (`game`, `ui`) and per-frame values that bypass React (`live`) |
| `src/scenes/` | Canvas, cameras, lights, post-processing, adaptive resolution |
| `src/environments/` | The room and everything that can go wrong with it |
| `src/characters/` | Materials, rig with arm IK, animation |
| `src/gameplay/` | The Vessel, candles, and the reading of the room's mood |
| `src/voice/` | Microphone, peer connection, relay, spatial chain, controller |
| `src/audio/` | Audio graph, synthesised sounds, and the director that decides when to play them |
| `src/ui/` | Menu, waiting room, HUD, settings |

## Who decides what

The server owns the match. Clients send intentions (`act`, `listen`, `ready`); the Room checks whose turn it is, applies the rules, and broadcasts a new view. The order of the seals exists only inside the Room. The public view has counts and opened seals; what a player hears by listening goes to that player's socket alone. Seals are shuffled, and the starting player picked, with `crypto.getRandomValues` and rejection sampling.

Every action carries the turn number it was meant for, so a repeat or a late one is refused instead of counted twice.

## One room, two screens

Lamp flicker, blackouts, distant noises, the clock and the anomalies are functions of a seed and server time (`shared/timeline.ts`). Nothing about them is sent per event, and both players still see the same bulb fail at the same moment. The clock is estimated from ping round trips.

## Connections

- A seat is a random 256-bit token; the server keeps its hash. The browser keeps it in `sessionStorage`, so a refresh returns to the same chair, and in `localStorage`, so a closed tab can be offered its chair back from the menu.
- A connection that goes silent is asked if it is there after 10 seconds and dropped after 20. The match pauses with its timers stopped.
- The seat is kept. After a minute the other player may end the match. In the waiting room an empty seat is freed after 90 seconds, and an abandoned room is deleted after 30 minutes.
- State is written to storage at each change, so a match survives the Room being moved or restarted.

## Voice

The player in seat 0 always makes the offer. Signals carry a generation number so messages from an earlier attempt cannot disturb a later one. If no route is found in 12 seconds, audio switches to the relay (16 kHz mu-law over the room's WebSocket) while peer attempts continue in the background.

The microphone is opened only when the player presses talk or allows it from a button, and the track is disabled whenever they are not transmitting. Open-microphone mode has to be switched on by hand in each session. Nothing is recorded or stored on either side.

## Security

- Room codes come from a 31-character alphabet, giving about 890 million; creating, joining and looking up are rate limited by address
- Messages are parsed against a whitelist, clamped, and rate limited per type; a flooding client is cut off
- Browser origins are checked on HTTP and WebSocket requests
- Chat is rendered as text, limited to 280 characters, and deleted when either player leaves the room for good
- Match records hold names, results and a hash of a random key kept in the browser. There are no accounts

## Performance

Light on the walls is baked into one texture with separate channels for lamp and candles, so flicker is a multiplication. Static props are merged. Candles, flames, seals and tokens are instanced. Characters have two levels of detail. The render scale follows the frame rate, and Auto also steps down through the presets. A lost WebGL context is replaced with a new one, and assets that fail to load are retried.
