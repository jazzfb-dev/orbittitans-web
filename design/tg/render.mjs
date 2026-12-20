// Renders every banner in design/tg/banner.html to public/assets/tg/<type>.jpg.
// Usage: node design/tg/render.mjs [type ...]
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

// Uses the local or global Playwright install (npm i -g playwright).
const { chromium } = createRequire(import.meta.url)("playwright");

const here = dirname(fileURLToPath(import.meta.url));
const out = resolve(here, "../../public/assets/tg");
mkdirSync(out, { recursive: true });

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const src = `file://${resolve(here, "banner.html")}`;

await page.goto(`${src}?t=monday`);
const types = process.argv.slice(2).length ? process.argv.slice(2) : await page.evaluate(() => window.TYPES);

for (const t of types) {
  await page.goto(`${src}?t=${t}`, { waitUntil: "networkidle" });
  await page.evaluate(() => document.fonts.ready);
  const mini = t === "botintro";
  await page.screenshot({
    path: `${out}/${t}.jpg`,
    type: "jpeg",
    quality: 88,
    clip: { x: 0, y: 0, width: mini ? 640 : 1280, height: mini ? 360 : 720 },
  });
  console.log("rendered", t);
}
await browser.close();
