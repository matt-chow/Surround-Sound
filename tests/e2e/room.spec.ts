import { expect, test, type Browser, type Page } from "@playwright/test";

/** A short mono WAV tone, so the shared file decodes everywhere without network media. */
function wav(seconds: number, hz = 440, rate = 8000) {
  const n = seconds * rate;
  const buf = Buffer.alloc(44 + n * 2);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + n * 2, 4);
  buf.write("WAVEfmt ", 8);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(rate, 24);
  buf.writeUInt32LE(rate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(Math.sin((2 * Math.PI * hz * i) / rate) * 8000), 44 + i * 2);
  return buf;
}

async function device(browser: Browser) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  return { page, errors };
}

async function createRoom(page: Page, name: string) {
  await page.goto("/");
  await page.getByLabel("Your device name").fill(name);
  await page.getByRole("button", { name: "Create room" }).click();
  await page.waitForURL(/\/r\/[A-Z0-9]{6}$/);
  await expect(page.locator(".deck")).toBeVisible();
  return page.url().split("/r/")[1];
}

async function joinRoom(page: Page, code: string, name: string) {
  await page.goto(`/r/${code}`);
  await page.getByLabel("Your device name").fill(name);
  await page.getByRole("button", { name: "Join room" }).click();
  await expect(page.locator(".deck")).toBeVisible();
}

test("ten devices fill a room and the eleventh is turned away", async ({ browser }) => {
  const host = await device(browser);
  const code = await createRoom(host.page, "Host");
  const others = [];
  for (let i = 1; i < 10; i++) {
    const d = await device(browser);
    await joinRoom(d.page, code, `Speaker ${i}`);
    others.push(d);
  }
  await expect(host.page.locator(".devices .panel-head")).toContainText("10 / 10");
  await expect(others[8].page.locator(".devices .panel-head")).toContainText("10 / 10");

  const late = await device(browser);
  await late.page.goto(`/r/${code}`);
  await late.page.getByRole("button", { name: "Join room" }).click();
  await expect(late.page.getByRole("alert")).toContainText(/already has 10 devices/);

  // Listeners can't drive the transport; the host can hand over ownership.
  await expect(others[0].page.getByRole("button", { name: "Play" })).toHaveCount(0);
  await host.page.getByRole("button", { name: "Options for Speaker 1" }).click();
  await host.page.getByRole("button", { name: "Make host" }).click();
  await expect(others[0].page.getByRole("group", { name: "Transport" })).toBeVisible();
  await expect(host.page.getByRole("group", { name: "Transport" })).toHaveCount(0);

  for (const d of [host, ...others]) expect(d.errors).toEqual([]);
});

test("a local file is shared peer-to-peer and plays in step on both devices", async ({ browser }) => {
  const host = await device(browser);
  const code = await createRoom(host.page, "Host");
  const lis = await device(browser);
  await joinRoom(lis.page, code, "Kitchen");

  await host.page.locator('input[type="file"]').setInputFiles({ name: "tone.wav", mimeType: "audio/wav", buffer: wav(20) });
  await expect(host.page.locator(".track")).toHaveCount(1);
  await expect(lis.page.locator(".track-title")).toHaveText("tone");

  await host.page.getByRole("button", { name: "Play" }).click();
  for (const p of [host.page, lis.page]) {
    await expect(p.locator(".lamp").first()).toHaveText(/In step|Correcting/, { timeout: 30_000 });
    await expect(p.locator(".now-meta")).toContainText("decoded audio");
  }
  // Drift settles inside the same-room threshold (15 ms) on both.
  for (const p of [host.page, lis.page]) await expect(p.locator(".lamp").first()).toHaveText("In step", { timeout: 20_000 });

  // The two position counters agree to the second.
  const [a, b] = await Promise.all([host.page.locator(".counter span").first().textContent(), lis.page.locator(".counter span").first().textContent()]);
  expect(Math.abs(toSec(a!) - toSec(b!))).toBeLessThanOrEqual(1);

  await host.page.getByRole("button", { name: "Pause" }).click();
  await expect(lis.page.locator(".lamp").first()).toHaveText("Paused");

  // A pause long enough for the idle room to stop measuring clocks (30 s): resuming re-measures, then plays in step.
  await host.page.waitForTimeout(31_000);
  await host.page.getByRole("button", { name: "Play" }).click();
  for (const p of [host.page, lis.page]) await expect(p.locator(".lamp").first()).toHaveText("In step", { timeout: 20_000 });
  const [c, d] = await Promise.all([host.page.locator(".counter span").first().textContent(), lis.page.locator(".counter span").first().textContent()]);
  expect(Math.abs(toSec(c!) - toSec(d!))).toBeLessThanOrEqual(1);
  expect(host.errors).toEqual([]);
  expect(lis.errors).toEqual([]);
});

test("listener controls its own speaker; the host needs permission", async ({ browser }) => {
  const host = await device(browser);
  const code = await createRoom(host.page, "Host");
  const lis = await device(browser);
  await joinRoom(lis.page, code, "Den");

  const vol = lis.page.getByRole("slider", { name: "Volume" });
  await vol.focus();
  await lis.page.keyboard.press("End");
  await expect(vol).toHaveAttribute("aria-valuenow", "100");

  await host.page.getByRole("button", { name: "Options for Den" }).click();
  await expect(host.page.getByLabel("Channel for Den")).toBeDisabled();
  // Listeners get one panel, no tabs; permissions and the rest sit under "More settings".
  await expect(lis.page.getByRole("tab")).toHaveCount(0);
  await lis.page.getByText("More settings").click();
  await lis.page.getByText("Let the host adjust this speaker").click();
  await expect(host.page.getByLabel("Channel for Den")).toBeEnabled();
  await host.page.getByLabel("Channel for Den").selectOption("L");
  await expect(lis.page.getByLabel("Channel", { exact: true })).toHaveValue("L");
});

const toSec = (s: string) => s.split(":").reduce((a, x) => a * 60 + Number(x), 0);

test("speakers report diagnostics as soon as the host opens the table", async ({ browser }) => {
  const host = await device(browser);
  const code = await createRoom(host.page, "Host");
  const lis = await device(browser);
  await joinRoom(lis.page, code, "Den");
  await host.page.getByRole("tab", { name: "Tune" }).click();
  await host.page.getByText("Diagnostics", { exact: true }).click();
  // Under the 5 s report interval: the listener answered the host opening the table.
  await expect(host.page.locator("details table.diag tr", { hasText: "Den" })).toContainText(/\d+ ms/, { timeout: 3000 });
});
