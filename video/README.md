# The introduction film

96 seconds, 1920×1080, 30 frames a second, H.264 with AAC sound: [`src/media/intro.mp4`](../src/media/intro.mp4). It is rendered from code, so any change can be made and rendered again. Rendering also makes `intro-master.mp4`, a higher-quality copy for sharing.

## What is real and what is drawn

**Real.** Every SPIDAR screen was filmed from the built extension. It worked on a small sample site with articles written for the film. Answers and explanations come from the free Qwen 3.5 2B model on the computer that filmed it; only the waiting was cut. The memory map, the conflict it noticed and the research report are what SPIDAR produced. The heatmap is a reader's own session on Wikipedia's article on Thailand. It was taken apart into layers for depth, and starts in grey before its colours appear.

**Drawn.** The 3D spider, web, eye and network, and the scene of a page scrolling with the gaze. The eye and the scrolling say "illustration" on screen.

## Folders

| | |
|---|---|
| `set/` | `site.mjs`: the sample site. `shoot.mjs`: films the extension |
| `assets/supplied/` | The supplied screenshot |
| `assets/stills/`, `assets/clips/` | What was filmed, and the layers made from the screenshot |
| `film/` | `kit.js`: the 3D pieces. `film.js`: the scenes. `layers.py`: cuts the screenshot apart. `render.mjs`: frames, then MP4 |
| `audio/` | `script.json`: the words. `narrate.py`: speaks them. `score.py` with `sfx.json`: music, effects and the mix. `captions.py`: subtitles |

## Render it again

Needs Node, ffmpeg, Python with `numpy scipy soundfile pillow kokoro-onnx`, Playwright's Chromium, and `npm i --no-save three`. `W` is any empty folder.

```
python video/audio/narrate.py <voice folder> $W      # voice.wav, timing.json
python video/audio/score.py $W                       # mix.wav
THREE=node_modules node video/film/render.mjs $W stills 9 34 61   # look at a few moments
THREE=node_modules node video/film/render.mjs $W film              # intro-master.mp4 and a lighter intro.mp4, about 8 minutes on 4 cores
python video/audio/captions.py src/media/intro.vtt
cp $W/intro.mp4 src/media/ && npm run build
```

The voice folder holds the Kokoro model and a small `say.py` that loads it as `k`. To film the screens again: `npm run build -- --test`, then `node video/set/shoot.mjs <browser profile with the 2B model> <folder>`.

## Rights

- Music and effects are synthesised by `score.py`. No samples.
- Voice: Kokoro-82M, voice `af_heart` (Apache-2.0). It is a synthetic voice.
- Typeface: Instrument Sans (OFL). 3D: three.js (MIT).
- The heatmap scene shows text and pictures from Wikipedia, "Thailand" (CC BY-SA 4.0).

## With a video-generation service

None was used: they need a paid key and would invent screens SPIDAR does not have. To add such a shot, for example from Runway, Veo or Sora, put the MP4 in `assets/clips/` and show it in a scene with `clips.<name>.show(seconds)`, as the filmed clips are.
