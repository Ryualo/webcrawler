/** Serves the web preview (dist/). It has no API: the browser talks to your AI provider itself. */
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dist = path.join(path.dirname(fileURLToPath(import.meta.url)), 'dist');
const port = Number(process.env.PORT) || 3000;
express().use(express.static(dist)).listen(port, () => console.log(`SPIDAR preview on http://localhost:${port}`));
