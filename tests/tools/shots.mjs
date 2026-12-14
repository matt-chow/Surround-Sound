import { chromium } from "@playwright/test";
const B = process.env.BASE ?? "http://localhost:8787";
const out = ".impeccable/review/";
const browser = await chromium.launch();
// Default autoplay policy keeps the AudioContext suspended until a tap, so "Tap to start sound" shows.
// Headless Chromium ignores --autoplay-policy, so emulate it: contexts start suspended and resume() needs a real activation.
const strict = browser;
const autoplayPolicy = () => {
  const Real = window.AudioContext;
  window.AudioContext = class extends Real {
    constructor(o) { super(o); if (!navigator.userActivation.hasBeenActive) void super.suspend(); }
    resume() { return navigator.userActivation.hasBeenActive ? super.resume() : Promise.resolve(); }
  };
};
const errors = [];
const mk = async (w, h, mobile, br = browser) => {
  const ctx = await br.newContext({ viewport: { width: w, height: h }, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: mobile ? 2 : 1 });
  const p = await ctx.newPage();
  p.on("pageerror", (e) => errors.push(e.message));
  p.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  return p;
};
const host = await mk(1440, 900, false);
await host.goto(B);
await host.screenshot({ path: out + "landing-desktop.png" });
const lm = await mk(390, 844, true);
await lm.goto(B);
await lm.screenshot({ path: out + "landing-mobile.png", fullPage: true });
await host.fill("input >> nth=0", "Living room TV");
await host.click("text=Create room");
await host.waitForURL(/\/r\//);
await host.waitForSelector(".deck");
const code = host.url().split("/r/")[1];
for (const u of ["https://www.youtube.com/watch?v=dQw4w9WgXcQ", "https://example.com/music/Side%20A%20-%20Morning.mp3"]) {
  await host.fill("#add-url", u);
  await host.click("button:has-text('Add')");
  await host.waitForTimeout(1500);
}
const lis = await mk(390, 844, true);
await lis.goto(`${B}/r/${code}`);
await lis.screenshot({ path: out + "join-mobile.png", fullPage: true });
await lis.click("button:has-text('Join room')");
await lis.waitForSelector(".deck", { timeout: 8000 }).catch(async () => { await lis.screenshot({ path: out + "listener-fail.png", fullPage: true }); console.log(await lis.locator("main").innerText()); console.log(JSON.stringify(errors)); process.exit(1); });
await lis.waitForTimeout(800);
await lis.screenshot({ path: out + "listener-mobile.png" });
await lis.screenshot({ path: out + "listener-mobile-full.png", fullPage: true });
await host.waitForTimeout(800);
await host.screenshot({ path: out + "host-desktop.png" });
await host.screenshot({ path: out + "host-desktop-full.png", fullPage: true });
await host.click("role=tab[name='Calibrate']");
await host.screenshot({ path: out + "host-calibrate.png", fullPage: true });
await host.click("role=tab[name='Diagnostics']");
await host.mouse.move(0, 0);
await host.evaluate(() => document.activeElement?.blur());
await host.waitForTimeout(300);
await host.screenshot({ path: out + "host-diag.png", fullPage: true });
const ls = await mk(390, 844, true);
await ls.addInitScript(autoplayPolicy);
await ls.goto(`${B}/r/${code}`);
await ls.click("button:has-text('Join room')");
await ls.waitForSelector(".deck");
await ls.reload(); // a reconnect with no tap leaves audio locked
await ls.waitForSelector(".start-sound");
await ls.waitForTimeout(600);
await ls.screenshot({ path: out + "listener-start.png" });
const hm = await mk(390, 844, true);
await hm.goto(B);
await hm.fill("input >> nth=0", "Phone host");
await hm.click("text=Create room");
await hm.waitForSelector(".deck");
await hm.fill("#add-url", "https://example.com/music/Side%20B%20-%20Evening.mp3");
await hm.click("button:has-text('Add')");
await hm.waitForSelector(".track");
await hm.waitForTimeout(800);
await hm.screenshot({ path: out + "host-mobile.png" });
await hm.screenshot({ path: out + "host-mobile-full.png", fullPage: true });

console.log("code", code, "errors", JSON.stringify(errors));
await browser.close();
