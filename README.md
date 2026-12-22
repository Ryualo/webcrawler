# SPIDAR 3.0

A Chrome extension: a spider that reads pages with you. It summarizes and explains, keeps a memory with sources, researches a question across pages, and can estimate from your webcam which parts of a page you looked at.

## Install

1. Open `chrome://extensions` (Chrome, Edge or Brave, version 116 or later).
2. Turn on Developer mode.
3. Choose **Load unpacked** and select this folder. The built extension is committed here, so no build is needed.

Updating from 2.x: pull, then press Reload on the extension card. Settings, keys and memory are moved over once.

## Set up AI

SPIDAR works without a model, but only by quoting sentences from the page, and it says so. For explanations, answers, outlines and written research, open **Settings → AI providers**, add one, paste a key, load its model list and choose models.

| Provider | Needs |
|---|---|
| Anthropic, OpenAI, Google Gemini, OpenRouter | API key |
| Local server (Ollama, LM Studio) | The address. Ollama also needs `OLLAMA_ORIGINS=chrome-extension://*` |
| Any OpenAI-compatible address, Azure included | Address, and a key if it asks for one |
| Pollinations | Nothing. Third party, so page text goes to it |

Each kind of task has its own list of models, tried in order. No model names are built in.

## Privacy

- Keys, memory, notes and reading sessions stay in the extension's own storage. Web pages cannot read them. Keys are not encrypted on disk.
- Page text goes only to the provider you set up, and only when you use a feature that needs it.
- Camera frames are analysed on the device and discarded. None are stored or sent. The camera is off until you start it.
- "Suggest sources" sends your question to Wikipedia and Crossref.
- Version 2 copied keys and memory into the storage of every site you visited. Version 3 deletes those copies when you visit a site again. **If you used 2.x with an API key, replace that key.**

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
