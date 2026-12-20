// Renders every image in design/social/social.html to brand/social/<type>.jpg.
// Usage: node design/social/render.mjs [type ...]
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

// Uses the local or global Playwright install (npm i -g playwright).
const { chromium } = createRequire(import.meta.url)("playwright");

const here = dirname(fileURLToPath(import.meta.url));
const out = resolve(here, "../../brand/social");
mkdirSync(out, { recursive: true });
const src = `file://${resolve(here, "social.html")}`;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 2560, height: 1920 } });
await page.goto(src);
const sizes = await page.evaluate(() => window.SIZES);
const types = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(sizes);

for (const t of types) {
  const [width, height] = sizes[t];
  await page.goto(`${src}?t=${t}`, { waitUntil: "networkidle" });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: `${out}/${t}.jpg`, type: "jpeg", quality: 92, clip: { x: 0, y: 0, width, height } });
  console.log("rendered", t, `${width}x${height}`);
}
await browser.close();
