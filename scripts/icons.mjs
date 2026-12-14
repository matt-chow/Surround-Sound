// Renders the PWA PNG icons from the SVG sources with Playwright's Chromium. Run: node scripts/icons.mjs
import { chromium } from "@playwright/test";
import { readFileSync, rmSync } from "node:fs";

const icon = readFileSync("public/icons/icon.svg", "utf8");
const maskable = icon.replace('rx="112" ', "").replace('r="150"', 'r="118"').replace('stroke-width="32"', 'stroke-width="26"').replace('r="54"', 'r="42"');
const browser = await chromium.launch();
const page = await browser.newPage();
for (const [svg, size, out] of [[icon, 192, "icon-192.png"], [icon, 512, "icon-512.png"], [maskable, 512, "icon-maskable-512.png"]]) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<body style="margin:0;background:transparent">${svg.replace("<svg ", `<svg width="${size}" height="${size}" `)}</body>`);
  await page.screenshot({ path: `public/icons/${out}`, omitBackground: true });
}
await browser.close();
rmSync("public/icons/maskable.svg.tmp", { force: true });
