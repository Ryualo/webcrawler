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
              offscreen.js ── camera, face model, embedding model, language model
```

| Folder | Responsibility |
|---|---|
| `src/core` | Settings and migration, IndexedDB, typed messages (`api.ts` is the whole contract), wiring (`services.ts`) |
| `src/ai` | `providers`: one adapter per API. `orchestrator`: model choice, fallback, retries, timeouts, token budget, usage. `tasks`: prompts and answer checks. `onDevice`: sentence selection without a model. `reword`: has a small model put one passage at a time in simple words, and checks each sentence. `grounding`: checks a small model's names and figures against its source |
| `src/device` | Free models on this computer: the list with hashes, the downloader (`fetcher`, a worker), the runner (`engine`) |
| `src/page` | Reads a page into blocks with ids, kinds and sections. `keypoints`: which sentences matter. `context`: which passages answer a question |
| `src/memory` | `graph`: similarity, links, conflicts, freshness. `service`: storage, search, merging |
| `src/spider` | `body`: legs and gait. `behavior`: 13 states. `navigator`: where to stand. `renderer`: SVG. `actor`: ties them to a page |
| `src/gaze` | `features`, `calibration`: face to screen point. `rough`: the same without calibration, corrected by clicks. `attention`: point to reading estimate. `coverage`: time on screen to read, skimmed or not read; works without the camera. `reader`: which word is being read, from gaze, word positions and the pattern of reading, and how far to trust that. `autoscroll`: how fast the page moves, by eye or at reading pace |
| `src/research` | Crawl rules, robots.txt, HTML extraction, change detection, reports |
| `src/companion` | One controller per page, and its view |
| `src/ui` | Shared parts. `heat`: the heatmap drawing, used on pages and in the app. On a page it is a small canvas laid into the page and stretched, so scrolling runs no script |
| `src/app` | The full-page app and popup. `Intro`: the introduction film |
| `src/media` | The film, its poster and captions. Made in `video/` |

## Decisions

- **The service worker holds the keys.** Content scripts may call only the methods in `PAGE_METHODS`. Everything else needs a SPIDAR page.
- **The panel's shadow tree is closed**, because it can show memory from other sites.
- **Presses inside the panel cannot be recognised by `composedPath()`** from window listeners, for the same reason. Compare positions.
- **The worker can stop at any time.** Research saves after each page and an alarm resumes it. Settings and memory are read from storage, never assumed to be in memory.
- **The camera lives in an offscreen document** that exists only while it or the embedding model is in use. It closes after a minute without work.
- **Every AI answer is checked before use.** Quotes that are not in the source are dropped. If no model answers, the error is shown; nothing is substituted in the model's name.
- **Language models run in the offscreen document** with threads, which needs the two cross-origin headers in the manifest. Extensions may not start workers from `blob:` addresses, so the build writes the library's workers to files. The model is unloaded after four idle minutes.
- **A small model only does what it is good at**: answering from, or rewording, a few chosen passages. Everything around it, choosing, citing and checking, is ordinary code.
- **The spider keeps to the margins.** It walks around text, marks a sentence from beside it, and moves only for a reason: a task, or keeping level with the reader.
- **Memory links have a reason**: measured similarity, a conflicting figure, a model's judgement, or yours.
- **The web preview runs the same services in the page**, without camera and on-device embeddings.
