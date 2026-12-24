import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { defineConfig, type Plugin } from "vite";

/** Writes sw.js with the list of every built file, so the whole game is stored on the first visit and runs offline. */
const offline = (): Plugin => ({
  name: "offline", apply: "build", enforce: "post",
  generateBundle: { order: "post", handler(_, bundle) {
    const pub = readdirSync("public"), hash = createHash("sha256");
    for (const f of pub) hash.update(readFileSync(join("public", f)));
    for (const [n, b] of Object.entries(bundle)) hash.update(n).update(b.type === "chunk" ? b.code : b.source);
    // only the latin fonts are needed for the interface; the others are cached if they are ever used
    const files = ["./", ...pub, ...Object.keys(bundle).filter((f) => !f.endsWith(".map") && f !== "index.html" && !/-(latin-ext|cyrillic|vietnamese|greek|math|symbols)[^/]*\.woff2$/.test(f))];
    this.emitFile({ type: "asset", fileName: "sw.js", source: readFileSync("src/persist/sw.js", "utf8").replace("__VERSION__", hash.digest("hex").slice(0, 12)).replace("[/*FILES*/]", JSON.stringify(files)) });
  } },
});

export default defineConfig({
  base: "./",
  plugins: [offline()],
  worker: { format: "es" },
  build: { target: "es2022", chunkSizeWarningLimit: 800, modulePreload: { polyfill: false } },
});
