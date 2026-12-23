# Testing

| Command | What it proves |
|---|---|
| `npm test` | Logic: memory, gait, gaze maths, fixations, summaries, crawl rules, provider requests against a local stand-in server |
| `npm run test:browser` | The built extension in Chromium against a local site: eight parts, run in groups |
| `DEVICE_MODEL=1 npm run test:browser` | Also downloads the 0.8B model (533 MB) and has it answer, explain and summarize in the page |

`real` runs on `dist/`, exactly as installed, and presses everything by position. The other parts use `dist-test/`, where tests can see into the companion. That difference once hid a menu that could not be clicked, so test anything that listens for presses in `real` too.

The browser tests need Playwright with Chromium. `SHOTS=folder` saves screenshots.

The camera part needs a face video: `FACE_VIDEO=face.mjpeg`. Make one from any portrait you may use:

```
ffmpeg -loop 1 -i portrait.jpg -t 12 -r 12 -vf "scale=900:-1,crop=640:480:'(iw-640)/2+60*sin(2*PI*t/6)':'40+30*sin(2*PI*t/4)'" -pix_fmt yuvj420p -f mjpeg face.mjpeg
```

Face detection on that video is real. A recorded face cannot follow calibration dots, so the test checks that calibration reports poor quality, then uses a hand-made mapping to test everything after it.

`reader` simulates the eyes: they read a real page's words in the real extension while the camera is off by a set amount (`OFF=130`, in pixels). It tests the marking and the scrolling, not anyone's webcam.

The introduction is H.264. A Chromium built without that codec cannot play it, and the `app` part then checks the message instead of the film.

## Check by hand

These cannot be tested without the real thing:

1. **The free model on your computer**: how long an answer takes, with and without a graphics card. Chrome's built-in AI, if your Chrome has it.
2. **Gaze accuracy.** Calibrate with your webcam, then compare the ring with where you look. Try glasses and evening light.
3. **The marked words.** Read a long article at your normal pace after calibrating. Does the mark settle near the word you are on, and how often?
4. **Auto-scroll with your eyes** on the same article.
5. **Each AI provider** you use: load the list, press Test, then summarize, ask and explain.
6. **Unplugging the camera**, or opening it in another app, while Camera Mode runs.
7. **Battery and heat** on a slow laptop with the camera on.
8. **Two monitors and display scaling.**
