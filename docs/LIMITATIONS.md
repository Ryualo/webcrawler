# Limitations

**AI**
- Quality depends on the model you choose. Without one there are no explanations, outlines or image descriptions.
- Prices and context sizes are shown only when the provider reports them. Token use is estimated when it is not reported.

**Memory**
- The on-device embedding model is small and works best in English. Links by similarity will sometimes be wrong or missing. An embedding model from a provider does better.
- Contradictions are found by differing figures in similar sentences. Contradictions in words need "Name relationships with AI".

**Camera Mode**
- A webcam gives a rough estimate, often off by 100 pixels or more. It can suggest which section you looked at, not which word.
- Glasses, low light, head movement, a second monitor or changing seat make it worse. Recalibrate after a change.
- "Estimated reading" is time on a passage compared with a typical reading speed. It says nothing about understanding, which is recorded only when you answer.
- The heatmap follows the page's own scrolling. It is less exact in pages that scroll inside a box.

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
