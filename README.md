# SPIDAR 3.5

A Chrome extension: a spider that reads pages with you. It summarizes and explains, keeps a memory with sources, researches a question across pages, and can estimate from your webcam which parts of a page you looked at.

## Install

1. Open `chrome://extensions` (Chrome, Edge or Brave, version 116 or later).
2. Turn on Developer mode.
3. Choose **Load unpacked** and select this folder. The built extension is committed here, so no build is needed.

Updating: pull or replace the folder, press **Reload** on the extension card, then reload open pages. Settings, keys and memory are kept.

The first time, a 96-second film shows what SPIDAR does. You can skip it, and watch it again from **Settings → Introduction**. How it was made is in [video/README.md](video/README.md).

## Set up AI

Without AI, SPIDAR quotes the page's key sentences, says so, and still shows what you may have missed. For summaries in simple words, explanations and answers there are three ways:

1. **Free, on your computer.** Open **Summary**, **Explain** or **Ask** on any page and press **Download**. The model needs no account or key, and nothing you read leaves the computer. A waiting question is answered when the download ends.

   | Model | Download | |
   |---|---|---|
   | Qwen 3.5 2B | 1.3 GB | Better answers. Wants about 4 GB of free memory |
   | Qwen 3.5 0.8B | 533 MB | Faster, wrong more often |

   They come from Docker Hub, are checked against a fixed SHA-256, and can be paused or deleted in Settings.
2. **Chrome's built-in AI**, where the browser offers it. SPIDAR uses it by itself if it is already there.
3. **Your own provider.** Open **Settings → AI providers**, add one, paste a key, load its model list and choose models. Outlines, research reports and image descriptions need this.

| Provider | Needs |
|---|---|
| Anthropic, OpenAI, Google Gemini, OpenRouter | API key |
| Local server (Ollama, LM Studio) | The address. Ollama also needs `OLLAMA_ORIGINS=chrome-extension://*` |
| Any OpenAI-compatible address, Azure included | Address, and a key if it asks for one |
| Pollinations | Nothing. Third party, so page text goes to it |

Each kind of task has its own list of models, tried in order.

## See what you missed

Open the spider's menu and choose **What did I miss?** SPIDAR compares how long each passage was on screen with how long it takes to read, and lists the sections that went by too quickly, the most important first. **Take me through it** lets the spider walk you to each one; **Mark it on the page** draws a bar beside every passage. This needs no AI, no camera and no calibration.

## See where you looked

Open the spider's menu, choose **Attention** and press **Start camera**. It works right away, roughly; calibrating takes about half a minute and lets it tell paragraphs apart. **Train more** adds another half minute to what it already learned and looks at new places. Clicks teach it too.

**It marks the words you are reading.** A webcam alone misses by several lines. SPIDAR also knows where every word is and how reading moves, left to right and line by line, at your speed. Put together, that usually gives away the place. A firm mark means it is fairly sure of the words, a faint wider one means it knows the neighbourhood, and no mark means it does not know. Each firm match also trains the eye tracking while you read, and is remembered.

**Auto-scroll** (the spider's menu, or Alt+A) moves the page with your eyes: the line you are reading stays a little above the middle, and the page rests when you look up or away. Your own scrolling, typing and selecting come first. Esc stops it. Without a camera, choose **No camera** and it goes at a steady reading pace.

Under **Show on the page** choose **Heatmap** (red where your gaze rested longest, down to blue) or **Path** (with numbered stops in order). Sessions are kept: the app's **Attention** page draws them on a miniature of the page, or over the real page again.

## Privacy

- Keys, memory, notes and reading sessions stay in the extension's own storage. Web pages cannot read them. Keys are not encrypted on disk.
- Page text goes only to the provider you set up, and only when you use a feature that needs it.
- Camera frames are analysed on the device and discarded. None are stored or sent. The camera is off until you start it.
- Time per passage is counted in the open tab and forgotten when you leave the page. It is saved only as part of a camera session. Pausing SPIDAR on a site stops it.
- "Suggest sources" sends your question to Wikipedia and Crossref.
- Version 2 copied keys and memory into the storage of every site you visited. Version 3 deletes those copies when you visit a site again. **If you used 2.x with an API key, replace that key.**

## Included software

[wllama](https://github.com/ngxson/wllama) and llama.cpp (MIT) run the language models. The Qwen models (Apache-2.0) are downloaded on request and not part of this repository. MediaPipe (Apache-2.0) finds the face and compares texts.

## Develop

```
npm install
npm run build          # dist/, and the copy in this folder
npm run dev            # web preview on http://localhost:3000
npm run lint           # types
npm test               # unit and integration tests
npm run test:browser   # the built extension in Chromium
```

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [docs/TESTING.md](docs/TESTING.md) and [docs/LIMITATIONS.md](docs/LIMITATIONS.md).
