# Limitations

**AI**
- Quality depends on the model you choose. Without one there are no explanations, outlines or image descriptions.
- **The free on-device models are small.** They get facts wrong, the 0.8B one often. SPIDAR gives them the passages that matter, names those passages, and warns when an answer has figures the passages lack or does not come from the page. It cannot catch every mistake.
- They are not used for outlines, research reports or image descriptions, which are too hard for them. Page summaries stay in the page's own sentences, because in tests the 2B model mixed up facts when it condensed a page.
- **Speed depends on the computer.** On four server cores without a graphics card, the 2B model took 36 seconds to begin an answer about a long article and 74 to finish it. With WebGPU it should be much faster; that has not been measured.
- Chrome's built-in AI is supported as documented, but has not been tested here.
- Prices and context sizes are shown only when the provider reports them. Token use is estimated when it is not reported.

**Memory**
- The on-device embedding model is small and works best in English. Links by similarity will sometimes be wrong or missing. An embedding model from a provider does better.
- Contradictions are found by differing figures in similar sentences. Contradictions in words need "Name relationships with AI".

**Camera Mode**
- A webcam gives a rough estimate, often off by 100 pixels or more. It can suggest which section you looked at, not which word.
- **Without calibration it is a guess** from the turn of head and eyes, centred on your own average. It tells the upper part of a page from the lower, and improves as you click, because people look at what they click. It is labelled rough everywhere and never names skipped sections.
- Calibration errors are measured on the calibration dots. Real reading is usually somewhat worse.
- The heatmap is smoothed to the size of the error. A red spot means "somewhere around here".
- Glasses, low light, head movement, a second monitor or changing seat make it worse. Recalibrate after a change.
- "Estimated reading" is time on a passage compared with a typical reading speed. It says nothing about understanding, which is recorded only when you answer.
- The heatmap follows the page's own scrolling. It is less exact in pages that scroll inside a box, and shifts if the page has changed since a saved session.

**Research**
- It reads HTML as sent by the server. Pages that need scripts, a login or a subscription are reported and skipped.
- There is no web search engine behind it. Give it starting pages, or take suggestions from Wikipedia and Crossref.

**Browser**
- Extensions cannot run on browser pages, the Chrome Web Store or the built-in PDF viewer. Frames inside a page are not read.
- On very long pages the spider visits headings and main passages, not every line. The summary still uses the whole page up to the model's limit.

**Changed from 2.x**
- The Cloud Run server, and the Google search grounding that ran on it, are gone, because keys and page text passed through it. Research replaces the search.
- IQ, retention and learning-level figures were invented numbers and have been removed.
- The names "Qwen Free Cloud" and "local model" stood for sentence selection. It is now called what it is.
