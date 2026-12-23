# Limitations

**AI**
- Quality depends on the model you choose. Without one there are no summaries in other words, no outlines and no image descriptions, and explanations are limited to shortening long sentences and naming terms.
- **The free on-device models are small.** They get facts wrong, the 0.8B one often. SPIDAR gives them the passages that matter, names those passages, and warns when an answer has figures the passages lack or does not come from the page. It cannot catch every mistake.
- They are not used for outlines, research reports or image descriptions, which are too hard for them.
- **Summaries by these models are rewritten one passage at a time**, because they mix facts up when they condense a whole page. Each sentence is checked for names, figures and comparisons the passage lacks, then read back against the passage by the model itself. After two failed tries the page's own sentence is shown in quotation marks. In a trial of six claims each model judged five correctly, so a wrong sentence can still get through. The 0.8B model gets things wrong noticeably more often than the 2B one. Press a point to see the passage behind it. Without a graphics card a summary took between one and four minutes on four server cores; its points appear one by one.
- **Speed depends on the computer.** On four server cores without a graphics card, the 2B model took 36 seconds to begin an answer about a long article and 74 to finish it. With WebGPU it should be much faster; that has not been measured.
- Chrome's built-in AI is supported as documented, but has not been tested here.
- Prices and context sizes are shown only when the provider reports them. Token use is estimated when it is not reported.

**Memory**
- The on-device embedding model is small and works best in English. Links by similarity will sometimes be wrong or missing. An embedding model from a provider does better.
- Contradictions are found by differing figures in similar sentences. Contradictions in words need "Name relationships with AI".

**What you may have missed**
- It is worked out from time on screen and a typical reading speed (about 240 words a minute). Someone who reads fast will see passages listed that they did read; **I know this** removes them.
- Without the camera it cannot tell reading from looking away, except that it stops counting after a minute without any input.
- Counting starts a few seconds after a page opens and starts over when you leave or reload it.
- "Most important" is judged by where a sentence stands and which words it shares with the page, not by understanding it.

**Camera Mode**
- A webcam gives a rough estimate, often off by 100 pixels or more. By itself it can suggest which section you looked at, not which word.
- **Without calibration it is a guess** from the turn of head and eyes, centred on your own average. It tells the upper part of a page from the lower, and improves as you click, because people look at what they click. It is labelled rough everywhere, and what you may have missed then rests mainly on time on screen.
- **The marked word is an estimate**, worked out from your eyes, the words' positions and the usual pattern of reading. In simulated reading with a camera that is off by 80 to 160 px, a firm mark was within three words in more than 9 of 10 moments. It was shown about 40% of the time at 80 px, 20% at 120 px and 7% at 160 px, and hardly ever beyond 200 px. No real reader has been measured. It takes some seconds of steady reading to appear; skimming, jumping about and very short texts give it little to go on. It needs a calibration.
- **What it learns from reading is weaker than a click**, because the match itself can be wrong. It counts for a quarter of a click and never changes the error that is reported.
- **Auto-scroll with the eyes only moves down.** Without calibration it only reacts when you look clearly low on the page.
- Calibration errors are measured on the calibration dots. Real reading is usually somewhat worse.
- The heatmap is smoothed to the size of the error. A red spot means "somewhere around here".
- More training helps up to a point. In a simulation a second round cut the error from about 64 to 54 pixels; real gains depend on the camera, the light and the reader, and have not been measured. What clicks and reading taught it is kept on this computer until you delete the calibration.
- Glasses, low light, head movement, a second monitor or changing seat make it worse. Recalibrate after a change.
- "Estimated reading" is time on a passage compared with a typical reading speed. It says nothing about understanding, which is recorded only when you answer.
- The heatmap follows the page's own scrolling. It is less exact in pages that scroll inside a box, and shifts if the page has changed since a saved session.

**Research**
- It reads HTML as sent by the server. Pages that need scripts, a login or a subscription are reported and skipped.
- There is no web search engine behind it. Give it starting pages, or take suggestions from Wikipedia and Crossref.

**Browser**
- Extensions cannot run on browser pages, the Chrome Web Store or the built-in PDF viewer. Frames inside a page are not read.
- On very long pages the spider visits headings and main passages, not every line. The summary still uses the whole page up to the model's limit.

**The introduction film**
- It is about a minute and a half and in English, with a synthetic voice and English captions.
- Chrome may hold back sound until you click, so a play button waits instead. With "reduce motion" on, it never starts by itself.
- It needs H.264, which Chrome and Edge have. A plain Chromium build may not; it says so and you carry on without it.
- The eye and the scroll-with-your-gaze scene are illustrations, and say so. The other SPIDAR screens were filmed from the extension, with waiting times cut.

**Changed from 2.x**
- The Cloud Run server, and the Google search grounding that ran on it, are gone, because keys and page text passed through it. Research replaces the search.
- IQ, retention and learning-level figures were invented numbers and have been removed.
- The names "Qwen Free Cloud" and "local model" stood for sentence selection. It is now called what it is.
