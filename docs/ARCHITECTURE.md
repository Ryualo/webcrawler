# Architecture

```
page ─ content.js ── companion/ ─ page/  (what is on the page)
                        │         spider/ (how the spider moves)
                        │         gaze/   (what attention means)
                        │ messages (core/rpc)
app, popup ─────────────┤
                        ▼
              background.js ── core/services ── ai/  memory/  research/
                        │
              offscreen.js ── camera, face model, embedding model
```

| Folder | Responsibility |
|---|---|
| `src/core` | Settings and migration, IndexedDB, typed messages (`api.ts` is the whole contract), wiring (`services.ts`) |
| `src/ai` | `providers`: one adapter per API. `orchestrator`: model choice, fallback, retries, timeouts, token budget, usage. `tasks`: prompts and answer checks. `onDevice`: sentence selection without a model |
| `src/page` | Reads a page into blocks with ids, kinds and sections |
| `src/memory` | `graph`: similarity, links, conflicts, freshness. `service`: storage, search, merging |
| `src/spider` | `body`: legs and gait. `behavior`: 13 states. `navigator`: where to stand. `renderer`: SVG. `actor`: ties them to a page |
| `src/gaze` | `features`, `calibration`: face to screen point. `attention`: point to reading estimate. `autoscroll`: whether the page may move |
| `src/research` | Crawl rules, robots.txt, HTML extraction, change detection, reports |
| `src/companion` | One controller per page, and its view |
| `src/app` | The full-page app and popup |

## Decisions

- **The service worker holds the keys.** Content scripts may call only the methods in `PAGE_METHODS`. Everything else needs a SPIDAR page.
- **The panel's shadow tree is closed**, because it can show memory from other sites.
- **The worker can stop at any time.** Research saves after each page and an alarm resumes it. Settings and memory are read from storage, never assumed to be in memory.
- **The camera lives in an offscreen document** that exists only while it or the embedding model is in use. It closes after a minute without work.
- **Every AI answer is checked before use.** Quotes that are not in the source are dropped. If no model answers, the error is shown; nothing is substituted in the model's name.
- **Memory links have a reason**: measured similarity, a conflicting figure, a model's judgement, or yours.
- **The web preview runs the same services in the page**, without camera and on-device embeddings.
